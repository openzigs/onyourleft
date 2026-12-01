// SPDX-License-Identifier: AGPL-3.0-or-later

// Spike #3602's probe. THROWAWAY: this file lives on the branch
// `spike/issue-3602-ask-probe` and is never merged. The protocol it serves is
// `docs/spikes/0045-*.md` §3.
//
// It does three things and nothing else:
//
// 1. Shows AccessorySetupKit's picker for the four profiles the app reads
//    (FTMS, Heart Rate, Cycling Power, CSC) and reports what came back (row 1).
// 2. Keeps a plain-text log in Application Support, appended line by line, so
//    a relaunch that runs no JavaScript still leaves a trace (row 3).
// 3. Owns a SECOND central manager, created with a restore identifier, that
//    connects to one ASK accessory and subscribes to Heart Rate Measurement
//    (0x2A37) natively, so a relaunch can be seen to restore the link and the
//    notifications to resume with no web view at all (row 3).
//
// It never writes to a trainer. The one trainer write in the spike is the
// FTMS Request Control in `apps/web/src/spike-ask/probe.ts`, run by hand at
// the bike (row 2), and it sets no resistance and no target.

import AccessorySetupKit
import Capacitor
import CoreBluetooth
import Foundation
import UIKit

// MARK: - The log

enum ProbeLog {
    private static let queue = DispatchQueue(label: "oyl.ask-probe.log")

    static var url: URL {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        return base.appendingPathComponent("oyl-ask-probe.log")
    }

    private static let stamp: ISO8601DateFormatter = {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter
    }()

    static func append(_ line: String) {
        let text = "\(stamp.string(from: Date())) \(line)\n"
        queue.async {
            let fm = FileManager.default
            try? fm.createDirectory(
                at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
            if let handle = try? FileHandle(forWritingTo: url) {
                handle.seekToEndOfFile()
                handle.write(Data(text.utf8))
                try? handle.close()
            } else {
                try? Data(text.utf8).write(to: url)
            }
        }
    }

    static func read() -> String {
        queue.sync { (try? String(contentsOf: url, encoding: .utf8)) ?? "" }
    }

    static func clear() {
        queue.sync { try? FileManager.default.removeItem(at: url) }
    }
}

// MARK: - The restoring central (row 3)

/// A central manager created with a constant restore identifier. TN3115 relaunches
/// an app only for a pending request of a manager that has one, and DTS warns that
/// a non-constant identifier restores nothing.
final class RestoringCentral: NSObject, CBCentralManagerDelegate, CBPeripheralDelegate {
    static let restoreIdentifier = "dev.openzigs.onyourleft.ask-probe"
    static let shared = RestoringCentral()

    private static var armedURL: URL {
        ProbeLog.url.deletingLastPathComponent().appendingPathComponent("oyl-ask-probe.armed")
    }

    private static let heartRateService = CBUUID(string: "180D")
    private static let heartRateMeasurement = CBUUID(string: "2A37")

    private var manager: CBCentralManager?
    private var peripheral: CBPeripheral?
    private var notifications = 0

    /// The peripheral the probe was armed with, kept across launches.
    static var armedIdentifier: UUID? {
        guard let text = try? String(contentsOf: armedURL, encoding: .utf8) else { return nil }
        return UUID(uuidString: text.trimmingCharacters(in: .whitespacesAndNewlines))
    }

    /// Called from `didFinishLaunching` when armed: Apple's guide says the manager
    /// must be re-created with the same identifier at relaunch.
    func start(reason: String) {
        guard manager == nil else { return }
        ProbeLog.append("central start reason=\(reason)")
        manager = CBCentralManager(
            delegate: self, queue: DispatchQueue.main,
            options: [CBCentralManagerOptionRestoreIdentifierKey: RestoringCentral.restoreIdentifier])
    }

    func arm(_ identifier: UUID) {
        try? identifier.uuidString.write(to: RestoringCentral.armedURL, atomically: true, encoding: .utf8)
        ProbeLog.append("armed id=\(identifier.uuidString)")
        if let manager, manager.state == .poweredOn {
            connectArmed(manager)
        } else {
            start(reason: "arm")
        }
    }

    func disarm() {
        try? FileManager.default.removeItem(at: RestoringCentral.armedURL)
        if let manager, let peripheral {
            manager.cancelPeripheralConnection(peripheral)
        }
        peripheral = nil
        ProbeLog.append("disarmed")
    }

    private func connectArmed(_ central: CBCentralManager) {
        guard let id = RestoringCentral.armedIdentifier else { return }
        guard let found = central.retrievePeripherals(withIdentifiers: [id]).first else {
            ProbeLog.append("central retrieve id=\(id.uuidString) found=none")
            return
        }
        peripheral = found
        found.delegate = self
        ProbeLog.append("central connect id=\(id.uuidString) state=\(found.state.rawValue)")
        central.connect(found, options: nil)
    }

    func centralManagerDidUpdateState(_ central: CBCentralManager) {
        ProbeLog.append(
            "central state=\(central.state.rawValue) auth=\(CBManager.authorization.rawValue)")
        if central.state == .poweredOn, peripheral == nil {
            connectArmed(central)
        }
    }

    func centralManager(_ central: CBCentralManager, willRestoreState dict: [String: Any]) {
        let restored = dict[CBCentralManagerRestoredStatePeripheralsKey] as? [CBPeripheral] ?? []
        ProbeLog.append(
            "willRestoreState peripherals=\(restored.count) states=\(restored.map { $0.state.rawValue })")
        if let first = restored.first {
            peripheral = first
            first.delegate = self
        }
    }

    func centralManager(_ central: CBCentralManager, didConnect peripheral: CBPeripheral) {
        ProbeLog.append("didConnect")
        peripheral.discoverServices([RestoringCentral.heartRateService])
    }

    func centralManager(
        _ central: CBCentralManager, didFailToConnect peripheral: CBPeripheral, error: Error?
    ) {
        ProbeLog.append("didFailToConnect error=\(error.map { "\($0)" } ?? "none")")
    }

    func centralManager(
        _ central: CBCentralManager, didDisconnectPeripheral peripheral: CBPeripheral, error: Error?
    ) {
        ProbeLog.append("didDisconnect error=\(error.map { "\($0)" } ?? "none") — reconnecting")
        // A pending connect never times out on iOS: it is the request TN3115 relaunches for.
        if RestoringCentral.armedIdentifier != nil {
            central.connect(peripheral, options: nil)
        }
    }

    func peripheral(_ peripheral: CBPeripheral, didDiscoverServices error: Error?) {
        for service in peripheral.services ?? [] where service.uuid == RestoringCentral.heartRateService {
            peripheral.discoverCharacteristics([RestoringCentral.heartRateMeasurement], for: service)
        }
    }

    func peripheral(
        _ peripheral: CBPeripheral, didDiscoverCharacteristicsFor service: CBService, error: Error?
    ) {
        for characteristic in service.characteristics ?? []
        where characteristic.uuid == RestoringCentral.heartRateMeasurement {
            peripheral.setNotifyValue(true, for: characteristic)
            ProbeLog.append("subscribe 2A37")
        }
    }

    func peripheral(
        _ peripheral: CBPeripheral, didUpdateValueFor characteristic: CBCharacteristic, error: Error?
    ) {
        notifications += 1
        // The first after every launch, then one line in 30: a count, never a value.
        if notifications == 1 || notifications % 30 == 0 {
            let state = UIApplication.shared.applicationState.rawValue
            ProbeLog.append("hr n=\(notifications) appState=\(state)")
        }
    }
}

// MARK: - The plugin

@objc(AccessorySetupProbePlugin)
public class AccessorySetupProbePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "AccessorySetupProbePlugin"
    public let jsName = "AccessorySetupProbe"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "status", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "showPicker", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "remove", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "arm", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "disarm", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "log", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "note", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clearLog", returnType: CAPPluginReturnPromise),
    ]

    /// `ASAccessorySession` is iOS 18+; held as `AnyObject` so this class loads on 17.
    private var sessionBox: AnyObject?
    private var activated = false

    override public func load() {
        // The control build (§3.2) carries no ASK keys, and activating a session without
        // them is a fatal error (measured in the simulator, §5.1), so it is not activated.
        let declared = Bundle.main.object(forInfoDictionaryKey: "NSAccessorySetupKitSupports") != nil
        ProbeLog.append("plugin load os=\(UIDevice.current.systemVersion) askDeclared=\(declared)")
        if #available(iOS 18.0, *), declared {
            let session = ASAccessorySession()
            sessionBox = session
            session.activate(on: DispatchQueue.main) { [weak self] event in
                self?.handle(event)
            }
        }
    }

    @available(iOS 18.0, *)
    private var session: ASAccessorySession? { sessionBox as? ASAccessorySession }

    @available(iOS 18.0, *)
    private func handle(_ event: ASAccessoryEvent) {
        if event.eventType == .activated { activated = true }
        if #available(iOS 26.1, *), event.eventType == .accessoryDiscovered,
            let found = event.accessory as? ASDiscoveredAccessory
        {
            // Filtered mode: show every discovery under the name it advertises.
            let advertised = found.bluetoothAdvertisementData?[CBAdvertisementDataLocalNameKey] as? String
            let item = ASDiscoveredDisplayItem(
                name: advertised ?? found.displayName,
                productImage: AccessorySetupProbePlugin.image("sensor.fill"), accessory: found)
            session?.updatePicker(showing: [item]) { error in
                ProbeLog.append("updatePicker error=\(error.map { "\($0)" } ?? "none")")
            }
        }
        let accessory = event.accessory.map { describe($0) } ?? [:]
        ProbeLog.append(
            "ask event=\(event.eventType.rawValue) error=\(event.error.map { "\($0)" } ?? "none") "
                + "accessory=\(accessory)")
        notifyListeners(
            "askEvent",
            data: [
                "type": event.eventType.rawValue,
                "accessory": accessory,
                "error": event.error.map { "\($0)" } ?? NSNull(),
            ])
    }

    @available(iOS 18.0, *)
    private func describe(_ accessory: ASAccessory) -> [String: Any] {
        [
            "displayName": accessory.displayName,
            "bluetoothIdentifier": accessory.bluetoothIdentifier?.uuidString ?? NSNull(),
            "state": accessory.state.rawValue,
            "service": accessory.descriptor.bluetoothServiceUUID?.uuidString ?? NSNull(),
        ]
    }

    @objc func status(_ call: CAPPluginCall) {
        var result: [String: Any] = [
            "os": UIDevice.current.systemVersion,
            "askAvailable": false,
            "cbAuthorization": CBManager.authorization.rawValue,
            "armed": RestoringCentral.armedIdentifier?.uuidString ?? NSNull(),
        ]
        if #available(iOS 18.0, *) {
            result["askAvailable"] = true
            result["activated"] = activated
            result["accessories"] = (session?.accessories ?? []).map { describe($0) }
        }
        call.resolve(result)
    }

    /// The four profiles of the issue, keyed as the probe's JS names them.
    private static let profiles: [(key: String, service: String, name: String, symbol: String)] = [
        ("ftms", "1826", "Smart trainer", "bicycle"),
        ("hr", "180D", "Heart-rate sensor", "heart.fill"),
        ("power", "1818", "Power meter", "bolt.fill"),
        ("csc", "1816", "Speed or cadence sensor", "speedometer"),
    ]

    /// A bitmap, not a symbol image: the picker runs in another process.
    private static func image(_ symbol: String) -> UIImage {
        let size = CGSize(width: 180, height: 120)
        let config = UIImage.SymbolConfiguration(pointSize: 72, weight: .regular)
        let glyph = UIImage(systemName: symbol, withConfiguration: config) ?? UIImage()
        return UIGraphicsImageRenderer(size: size).image { _ in
            let origin = CGPoint(
                x: (size.width - glyph.size.width) / 2, y: (size.height - glyph.size.height) / 2)
            glyph.withTintColor(.label).draw(at: origin)
        }
    }

    /// Options: `kinds` (subset of ftms, hr, power, csc; default all), `filter`
    /// (iOS 26.1: `filterDiscoveryResults`, every discovery shown under its own
    /// advertised name), `immediate` (`bluetoothRange = .immediate`).
    @objc func showPicker(_ call: CAPPluginCall) {
        guard #available(iOS 18.0, *) else {
            call.unavailable("AccessorySetupKit needs iOS 18")
            return
        }
        let kinds = call.getArray("kinds", String.self) ?? AccessorySetupProbePlugin.profiles.map { $0.key }
        let filter = call.getBool("filter") ?? false
        let immediate = call.getBool("immediate") ?? false
        DispatchQueue.main.async {
            guard let session = self.session else {
                call.reject("no session")
                return
            }
            let items: [ASPickerDisplayItem] = AccessorySetupProbePlugin.profiles
                .filter { kinds.contains($0.key) }
                .map { profile in
                    let descriptor = ASDiscoveryDescriptor()
                    descriptor.bluetoothServiceUUID = CBUUID(string: profile.service)
                    if immediate { descriptor.bluetoothRange = .immediate }
                    return ASPickerDisplayItem(
                        name: profile.name, productImage: AccessorySetupProbePlugin.image(profile.symbol),
                        descriptor: descriptor)
                }
            if #available(iOS 26.1, *), filter {
                let settings = ASPickerDisplaySettings.default
                settings.options.insert(.filterDiscoveryResults)
                session.pickerDisplaySettings = settings
            }
            ProbeLog.append("showPicker kinds=\(kinds) filter=\(filter) immediate=\(immediate)")
            session.showPicker(for: items) { error in
                ProbeLog.append("showPicker done error=\(error.map { "\($0)" } ?? "none")")
                if let error {
                    call.reject("\(error)")
                } else {
                    call.resolve(["accessories": session.accessories.map { self.describe($0) }])
                }
            }
        }
    }

    @objc func remove(_ call: CAPPluginCall) {
        guard #available(iOS 18.0, *) else {
            call.unavailable("AccessorySetupKit needs iOS 18")
            return
        }
        let id = call.getString("bluetoothIdentifier") ?? ""
        DispatchQueue.main.async {
            guard let session = self.session,
                let accessory = session.accessories.first(where: { $0.bluetoothIdentifier?.uuidString == id })
            else {
                call.reject("no such accessory")
                return
            }
            session.removeAccessory(accessory) { error in
                if let error { call.reject("\(error)") } else { call.resolve() }
            }
        }
    }

    @objc func arm(_ call: CAPPluginCall) {
        guard let id = UUID(uuidString: call.getString("bluetoothIdentifier") ?? "") else {
            call.reject("bluetoothIdentifier must be a UUID")
            return
        }
        DispatchQueue.main.async {
            RestoringCentral.shared.arm(id)
            call.resolve()
        }
    }

    @objc func disarm(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            RestoringCentral.shared.disarm()
            call.resolve()
        }
    }

    @objc func log(_ call: CAPPluginCall) {
        call.resolve(["text": ProbeLog.read()])
    }

    /// A line from JavaScript, so the log shows when the web view ran.
    @objc func note(_ call: CAPPluginCall) {
        ProbeLog.append("js \(call.getString("text") ?? "")")
        call.resolve()
    }

    @objc func clearLog(_ call: CAPPluginCall) {
        ProbeLog.clear()
        call.resolve()
    }
}

// MARK: - Registration

/// The scene's root view controller, so the probe plugin is registered with the bridge.
class ProbeBridgeViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(AccessorySetupProbePlugin())
    }
}
