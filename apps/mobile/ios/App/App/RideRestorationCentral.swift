// SPDX-License-Identifier: AGPL-3.0-or-later

// CoreBluetooth state restoration for a ride (#1763): the central manager
// with the restore identifier, and the `RideRestoration` plugin the web side
// asks to hold the ride's sensors.
//
// The owner's decision of 2026-12-01 on #1763: our own central, as spike
// #3602's probe did (a constant restore identifier, `willRestoreState`, and
// the manager re-created as the app launches), beside
// `@capacitor-community/bluetooth-le`, which keeps GATT and the samples. While
// a ride is active this central holds a connection request to each of the
// ride's sensors and subscribes to its ride-data measurement (never a control
// point, and it writes nothing), whose notifications are what lets iOS
// relaunch the app in the background after terminating it to reclaim memory
// (a held connection alone did not, on the owner's device, 2026-12-01);
// the web side then starts and reconnects through the plugin, as it does when
// the app opens (#2669), and, on that relaunch only, carries on recording the
// one recovered ride the hold named, with no press (the owner's ruling of
// 2026-12-01; the hold keeps the recording's id beside its sensors, the
// `relaunched` method below reports it, and `shell-ride-controller.ts`).
//
// ⚠️ Never after a force-quit: Apple's Core Bluetooth Background Processing
// guide says a user who swipes the app away has ended it, and iOS restores
// nothing. The rider-facing copy says so (`DevicesView.tsx`).
//
// The decisions are pure functions in the `RideRestoration` package, tested
// with XCTest in the simulator (`RideRestorationTests.swift`). Nothing here
// logs or formats a sensor's identifier.

import Capacitor
import CoreBluetooth
import Foundation
import RideRestorationCore
import UIKit

final class RideRestorationCentral: NSObject, CBCentralManagerDelegate, CBPeripheralDelegate {
    static let shared = RideRestorationCentral()

    private var manager: CBCentralManager?
    /// The sensors the ride holds, and the recording it names, as last
    /// written to disk.
    private var held: HeldRide = .nothing
    /// Strong references, which CoreBluetooth requires for a peripheral to stay connected.
    private var adopted: [UUID: CBPeripheral] = [:]
    /// Failed connects in a row, per sensor, for the back-off.
    private var failures: [UUID: Int] = [:]
    /// Sensors waiting out a failed connect's back-off, not asked again until it ends.
    private var waiting: Set<UUID> = []
    /// Whether iOS relaunched the app for this central with a ride holding
    /// sensors, and the recording that hold named: the web side carries on
    /// that recording only (owner, 2026-12-01), on each load of the web view
    /// while the hold still names it (#3630).
    private var relaunched = Relaunch(relaunched: false, session: nil)

    /// Where the held list survives the app being terminated: Application
    /// Support, which is not purged and not shown to the rider.
    private static var heldPath: String {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        return base.appendingPathComponent("ride-restoration-held").path
    }

    /// Called first thing in `didFinishLaunching`: Apple's guide requires the
    /// manager to be re-created there, with the same identifier, for its state
    /// to be restored.
    func startAtLaunch(_ launchOptions: [UIApplication.LaunchOptionsKey: Any]?) {
        let centrals = launchOptions?[.bluetoothCentrals] as? [String] ?? []
        let onDisk = RideRestoration.decodeHeld(FileManager.default.contents(atPath: Self.heldPath))
        held = RideRestoration.heldAtLaunch(held: onDisk, launchCentrals: centrals)
        if held != onDisk {
            // A hold nothing relaunched us for is stale: forget it on disk too,
            // so that no later launch can find it.
            persist()
        }
        relaunched = RideRestoration.relaunch(held: held, launchCentrals: centrals)
        if RideRestoration.startsAtLaunch(held: held.sensors, launchCentrals: centrals) {
            start()
        }
    }

    /// Whether this launch is iOS bringing back a ride it ended, and which
    /// recording. Told to every load of the web view while the hold still
    /// names that recording (#3630): a web view whose content process ended
    /// in the background is loaded again, and that load must carry the ride
    /// on too, not offer it back. `hold` and `release` end it
    /// (`RideRestoration.relaunch(_:after:)`).
    func currentRelaunch() -> Relaunch {
        relaunched
    }

    /// A ride is active: hold exactly these sensors, for this recording (none
    /// for a joined room with no ride). Also how the web side lets go of one
    /// the rider forgets mid-ride: it holds again without it, and `reconcile`
    /// cancels it, so the link is not asked for again.
    func hold(_ identifiers: [UUID], session: String?) {
        held = HeldRide(sensors: identifiers, session: session)
        persist()
        relaunched = RideRestoration.relaunch(relaunched, after: held)
        // A ride with no sensors holds nothing, and creating the manager is
        // what raises iOS's Bluetooth permission prompt before the rider has
        // been asked (#3239).
        if !held.sensors.isEmpty {
            start()
        }
        reconcile()
    }

    /// The ride has ended, or the rider erased the device: hold nothing, name
    /// no recording, and let go of every request.
    func release() {
        held = .nothing
        persist()
        relaunched = RideRestoration.relaunch(relaunched, after: held)
        reconcile()
    }

    private func start() {
        guard manager == nil else { return }
        manager = CBCentralManager(
            delegate: self, queue: DispatchQueue.main,
            options: [
                CBCentralManagerOptionRestoreIdentifierKey: RideRestoration.restoreIdentifier,
                // Never a system alert from this central: the plugin's own
                // central is the one the rider was asked about.
                CBCentralManagerOptionShowPowerAlertKey: false,
            ])
    }

    private func persist() {
        let fileManager = FileManager.default
        let path = Self.heldPath
        if held.sensors.isEmpty {
            try? fileManager.removeItem(atPath: path)
            return
        }
        try? fileManager.createDirectory(
            atPath: (path as NSString).deletingLastPathComponent, withIntermediateDirectories: true)
        fileManager.createFile(atPath: path, contents: RideRestoration.encodeHeld(held))
    }

    /// Make the central hold exactly `held`: ask to connect to each held
    /// sensor it does not hold, cancel each it holds that the ride does not,
    /// and ask again for a held one that dropped. A connection request never
    /// times out, so a sensor out of range is reached when it comes back.
    private func reconcile() {
        guard let manager, manager.state == .poweredOn else { return }
        let plan = RideRestoration.plan(held: held.sensors, adopted: Array(adopted.keys))
        for identifier in plan.cancel {
            failures[identifier] = nil
            waiting.remove(identifier)
            if let peripheral = adopted.removeValue(forKey: identifier) {
                manager.cancelPeripheralConnection(peripheral)
            }
        }
        for peripheral in manager.retrievePeripherals(withIdentifiers: plan.connect) {
            peripheral.delegate = self
            adopted[peripheral.identifier] = peripheral
        }
        let disconnected = adopted.values.filter { $0.state == .disconnected }.map(\.identifier)
        for identifier in RideRestoration.connectNow(disconnected: disconnected, waiting: waiting) {
            if let peripheral = adopted[identifier] {
                manager.connect(peripheral, options: nil)
            }
        }
    }

    // MARK: CBCentralManagerDelegate

    func centralManager(_ central: CBCentralManager, willRestoreState dict: [String: Any]) {
        for peripheral in RideRestoration.peripheralsToAdopt(from: dict, as: CBPeripheral.self) {
            peripheral.delegate = self
            adopted[peripheral.identifier] = peripheral
        }
    }

    func centralManagerDidUpdateState(_ central: CBCentralManager) {
        reconcile()
        // A peripheral restored connected gets no `didConnect`: subscribe to
        // it here, which asks for nothing already notifying.
        guard central.state == .poweredOn else { return }
        for peripheral in adopted.values where peripheral.state == .connected {
            subscribeToRideData(peripheral)
        }
    }

    func centralManager(
        _ central: CBCentralManager, didDisconnectPeripheral peripheral: CBPeripheral, error: Error?
    ) {
        reconcile()
    }

    func centralManager(_ central: CBCentralManager, didConnect peripheral: CBPeripheral) {
        failures[peripheral.identifier] = nil
        subscribeToRideData(peripheral)
    }

    /// Subscribe this central to the sensor's ride-data measurements, which
    /// is what gives iOS an event to relaunch the app for after ending it
    /// (`RideRestoration.rideDataServices`, the owner's device check of
    /// 2026-12-01). The values themselves are not read here: the plugin's own
    /// subscription carries the ride's samples.
    private func subscribeToRideData(_ peripheral: CBPeripheral) {
        peripheral.delegate = self
        peripheral.discoverServices(RideRestoration.rideDataServices)
    }

    // MARK: CBPeripheralDelegate

    func peripheral(_ peripheral: CBPeripheral, didDiscoverServices error: Error?) {
        let wanted = Set(RideRestoration.rideDataServices)
        for service in peripheral.services ?? [] where wanted.contains(service.uuid) {
            peripheral.discoverCharacteristics(RideRestoration.rideDataCharacteristics, for: service)
        }
    }

    func peripheral(
        _ peripheral: CBPeripheral, didDiscoverCharacteristicsFor service: CBService, error: Error?
    ) {
        for characteristic in RideRestoration.characteristicsToSubscribe(service.characteristics ?? []) {
            peripheral.setNotifyValue(true, for: characteristic)
        }
    }

    /// Asked again after a back-off (`RideRestoration.retryDelay`), never at
    /// once: a sensor that refuses straight away would otherwise be a tight
    /// connect-and-fail loop on the main queue.
    func centralManager(
        _ central: CBCentralManager, didFailToConnect peripheral: CBPeripheral, error: Error?
    ) {
        let identifier = peripheral.identifier
        let count = (failures[identifier] ?? 0) + 1
        failures[identifier] = count
        waiting.insert(identifier)
        DispatchQueue.main.asyncAfter(deadline: .now() + RideRestoration.retryDelay(afterFailures: count)) {
            [weak self] in
            self?.waiting.remove(identifier)
            self?.reconcile()
        }
    }
}

/// `RideRestoration` to the web side: `apps/mobile/src/ble/restoration.ts`.
@objc(RideRestorationPlugin)
public class RideRestorationPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "RideRestorationPlugin"
    public let jsName = "RideRestoration"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "hold", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "release", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "relaunched", returnType: CAPPluginReturnPromise),
    ]

    /// Hold the sensors named by `ids`, CoreBluetooth identifiers as strings,
    /// for the recording `sessionId` names (absent for a joined room with no
    /// ride). An id that is not a UUID is dropped, and a `sessionId` that is
    /// not a recording id is none, rather than refused.
    @objc func hold(_ call: CAPPluginCall) {
        let identifiers = RideRestoration.identifiers(from: call.getArray("ids") ?? [])
        let session = RideRestoration.session(from: call.getString("sessionId"))
        DispatchQueue.main.async {
            RideRestorationCentral.shared.hold(identifiers, session: session)
            call.resolve()
        }
    }

    @objc func release(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            RideRestorationCentral.shared.release()
            call.resolve()
        }
    }

    /// Whether iOS relaunched the app to bring back a ride it ended, and the
    /// recording its hold named (no `sessionId` when it named none), while
    /// the hold still names it.
    @objc func relaunched(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            let relaunch = RideRestorationCentral.shared.currentRelaunch()
            var answer: [String: Any] = ["relaunched": relaunch.relaunched]
            if let session = relaunch.session {
                answer["sessionId"] = session
            }
            call.resolve(answer)
        }
    }
}
