// SPDX-License-Identifier: AGPL-3.0-or-later

// CoreBluetooth state restoration for a ride (#1763): the central manager
// with the restore identifier, and the `RideRestoration` plugin the web side
// asks to hold the ride's sensors.
//
// The owner's decision of 2026-12-01 on #1763: our own central, as spike
// #3602's probe did (a constant restore identifier, `willRestoreState`, and
// the manager re-created as the app launches), beside
// `@capacitor-community/bluetooth-le`, which keeps GATT and the samples. This
// central reads no characteristic. While a ride is active it holds a
// connection request to each of the ride's sensors, which is what lets iOS
// relaunch the app in the background after terminating it to reclaim memory;
// the web side then starts and reconnects through the plugin, as it does when
// the app opens (#2669).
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

final class RideRestorationCentral: NSObject, CBCentralManagerDelegate {
    static let shared = RideRestorationCentral()

    private var manager: CBCentralManager?
    /// The sensors the ride holds, as last written to disk.
    private var held: [UUID] = []
    /// Strong references, which CoreBluetooth requires for a peripheral to stay connected.
    private var adopted: [UUID: CBPeripheral] = [:]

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
        if RideRestoration.startsAtLaunch(held: held, launchCentrals: centrals) {
            start()
        }
    }

    /// A ride is active: hold exactly these sensors.
    func hold(_ identifiers: [UUID]) {
        held = identifiers
        persist()
        // A ride with no sensors holds nothing, and creating the manager is
        // what raises iOS's Bluetooth permission prompt before the rider has
        // been asked (#3239).
        if !held.isEmpty {
            start()
        }
        reconcile()
    }

    /// The ride has ended: hold nothing, and let go of every request.
    func release() {
        held = []
        persist()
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
        if held.isEmpty {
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
        let plan = RideRestoration.plan(held: held, adopted: Array(adopted.keys))
        for identifier in plan.cancel {
            if let peripheral = adopted.removeValue(forKey: identifier) {
                manager.cancelPeripheralConnection(peripheral)
            }
        }
        for peripheral in manager.retrievePeripherals(withIdentifiers: plan.connect) {
            adopted[peripheral.identifier] = peripheral
        }
        for peripheral in adopted.values where peripheral.state == .disconnected {
            manager.connect(peripheral, options: nil)
        }
    }

    // MARK: CBCentralManagerDelegate

    func centralManager(_ central: CBCentralManager, willRestoreState dict: [String: Any]) {
        for peripheral in RideRestoration.peripheralsToAdopt(from: dict, as: CBPeripheral.self) {
            adopted[peripheral.identifier] = peripheral
        }
    }

    func centralManagerDidUpdateState(_ central: CBCentralManager) {
        reconcile()
    }

    func centralManager(
        _ central: CBCentralManager, didDisconnectPeripheral peripheral: CBPeripheral, error: Error?
    ) {
        reconcile()
    }

    func centralManager(
        _ central: CBCentralManager, didFailToConnect peripheral: CBPeripheral, error: Error?
    ) {
        reconcile()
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
    ]

    /// Hold the sensors named by `ids`, CoreBluetooth identifiers as strings.
    /// One that is not a UUID is dropped, not refused.
    @objc func hold(_ call: CAPPluginCall) {
        let identifiers = RideRestoration.identifiers(from: call.getArray("ids") ?? [])
        DispatchQueue.main.async {
            RideRestorationCentral.shared.hold(identifiers)
            call.resolve()
        }
    }

    @objc func release(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            RideRestorationCentral.shared.release()
            call.resolve()
        }
    }
}
