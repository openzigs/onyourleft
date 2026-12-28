// SPDX-License-Identifier: AGPL-3.0-or-later

// Apple's accessory sheet (AccessorySetupKit) on iOS and iPadOS 18 and later —
// #3604, ADR 0111. The web side is `apps/mobile/src/ble/accessory-setup.ts`,
// which says when the sheet is opened and when the plugin's own list is.
//
// ⚠️ Switched off since #5031 (ADR 0120): `Info.plist` declares none of the
// AccessorySetupKit keys, so `activate` answers that there is no sheet on every
// iOS and the app pairs from the plugin's list. ADR 0120 says what is measured on
// real devices before the keys come back.
//
// It sets accessories up and lets them go, and nothing else: the CoreBluetooth
// identifier of an accessory is handed to `@capacitor-community/bluetooth-le`,
// which does every GATT call, as on iOS 17 and Android. Nothing here connects,
// reads or writes, so nothing here can reach a trainer's control point.
//
// ⚠️ On iOS 17 every method answers that there is no sheet, and no
// AccessorySetupKit symbol is touched: the framework is weak-linked (spike 0045
// §2.1 S6) and every use is behind `#available(iOS 18.0, *)`.
//
// ⚠️ The foreground rule: no sheet is shown while the app is not active. iOS
// refuses one asked for in the background with ASErrorDomain 550
// (`pickerRestricted`), which the spike saw twice; the web side also waits for
// the app to come back before it asks again.

import AccessorySetupKit
import Capacitor
import CoreBluetooth
import Foundation
import UIKit

@objc(AccessorySetupPlugin)
public class AccessorySetupPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "AccessorySetupPlugin"
    public let jsName = "AccessorySetup"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "activate", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "showPicker", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "accessories", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "remove", returnType: CAPPluginReturnPromise),
    ]

    /// One per kind the web side names: its service, which `Info.plist` must
    /// declare in `NSAccessorySetupBluetoothServices` when the sheet is on (one it
    /// does not declare crashes the app), the name the sheet shows and the picture beside it.
    private static let kinds: [String: (service: String, name: String, symbol: String)] = [
        "fitness-machine": ("1826", "Smart trainer", "bicycle"),
        "heart-rate": ("180D", "Heart rate strap", "heart.fill"),
        "cycling-power": ("1818", "Power meter", "bolt.fill"),
        "cycling-speed-cadence": ("1816", "Speed or cadence sensor", "speedometer"),
    ]

    /// Whether this build declares AccessorySetupKit. Activating a session in a
    /// build that does not is a fatal error (spike 0045 §2.1 S1).
    private static var declared: Bool {
        Bundle.main.object(forInfoDictionaryKey: "NSAccessorySetupKitSupports") != nil
    }

    /// `ASAccessorySession` is iOS 18+; held as `AnyObject` so this class loads on 17.
    private var sessionBox: AnyObject?
    /// `nil` until the session reports activated or invalidated.
    private var activated: Bool?
    /// `activate` calls waiting for that answer.
    private var activating: [CAPPluginCall] = []
    /// The `showPicker` call the sheet that is up will answer.
    private var pickerCall: CAPPluginCall?
    /// The accessory the sheet that is up has set up, if it has.
    private var added: [String: Any]?

    @available(iOS 18.0, *)
    private var session: ASAccessorySession? { sessionBox as? ASAccessorySession }

    /// Answers `available`: true once the session is activated; false on iOS 17,
    /// with no AccessorySetupKit keys, or once iOS invalidates the session.
    @objc func activate(_ call: CAPPluginCall) {
        guard #available(iOS 18.0, *), AccessorySetupPlugin.declared else {
            call.resolve(["available": false])
            return
        }
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            if let activated = self.activated {
                call.resolve(["available": activated])
                return
            }
            self.activating.append(call)
            if self.sessionBox == nil {
                let session = ASAccessorySession()
                self.sessionBox = session
                session.activate(on: DispatchQueue.main) { [weak self] event in
                    self?.handle(event)
                }
            }
        }
    }

    @available(iOS 18.0, *)
    private func handle(_ event: ASAccessoryEvent) {
        switch event.eventType {
        case .activated:
            settleActivation(true)
        case .invalidated:
            sessionBox = nil
            settleActivation(false)
            finishPicker(error: nil)
        case .accessoryAdded:
            if let accessory = event.accessory, let described = describe(accessory) {
                added = described
            }
        case .pickerDidDismiss:
            finishPicker(error: nil)
        default:
            break
        }
    }

    private func settleActivation(_ available: Bool) {
        activated = available
        let waiting = activating
        activating = []
        for call in waiting {
            call.resolve(["available": available])
        }
    }

    @available(iOS 18.0, *)
    private func describe(_ accessory: ASAccessory) -> [String: Any]? {
        guard let id = accessory.bluetoothIdentifier?.uuidString else { return nil }
        return ["id": id, "name": accessory.displayName]
    }

    /// A bitmap, not a symbol image: the sheet is drawn in another process.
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

    /// Options: `kinds`, each a key of `kinds` above. Answers once the sheet is
    /// dismissed, with `accessory` when one was set up.
    @objc func showPicker(_ call: CAPPluginCall) {
        guard #available(iOS 18.0, *) else {
            call.unavailable("The accessory sheet needs iOS 18.")
            return
        }
        let wanted = call.getArray("kinds", String.self) ?? []
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            guard let session = self.session, self.activated == true else {
                call.reject("The accessory session is not active.", "inactive")
                return
            }
            // ⚠️ The foreground rule (#3604).
            guard UIApplication.shared.applicationState == .active else {
                call.reject("The accessory sheet opens only in the foreground.", "restricted")
                return
            }
            guard self.pickerCall == nil else {
                call.reject("The accessory sheet is already open.", "busy")
                return
            }
            let items: [ASPickerDisplayItem] = wanted.compactMap { AccessorySetupPlugin.kinds[$0] }
                .map { kind in
                    let descriptor = ASDiscoveryDescriptor()
                    descriptor.bluetoothServiceUUID = CBUUID(string: kind.service)
                    return ASPickerDisplayItem(
                        name: kind.name, productImage: AccessorySetupPlugin.image(kind.symbol),
                        descriptor: descriptor)
                }
            guard !items.isEmpty else {
                call.reject("No kind of sensor the accessory sheet lists.", "invalid")
                return
            }
            self.pickerCall = call
            self.added = nil
            session.showPicker(for: items) { [weak self] error in
                guard let self, let error else { return }
                self.finishPicker(error: error)
            }
        }
    }

    /// Answer the `showPicker` call, once: with the accessory set up if there
    /// is one, else with nothing for a cancel, else with the refusal.
    private func finishPicker(error: Error?) {
        guard let call = pickerCall else { return }
        pickerCall = nil
        if let accessory = added {
            added = nil
            call.resolve(["accessory": accessory])
            return
        }
        guard let error else {
            call.resolve([:])
            return
        }
        if #available(iOS 18.0, *), let refusal = error as? ASError {
            switch refusal.code {
            case .userCancelled:
                call.resolve([:])
                return
            case .pickerRestricted:
                call.reject("The accessory sheet was refused in the background.", "restricted")
                return
            case .pickerAlreadyActive:
                call.reject("The accessory sheet is already open.", "busy")
                return
            default:
                break
            }
        }
        call.reject("The accessory sheet set nothing up.", "failed")
    }

    /// Answers `accessories`: each set up, by its CoreBluetooth identifier.
    @objc func accessories(_ call: CAPPluginCall) {
        guard #available(iOS 18.0, *) else {
            call.resolve(["accessories": []])
            return
        }
        DispatchQueue.main.async {
            let list = (self.session?.accessories ?? []).compactMap { self.describe($0) }
            call.resolve(["accessories": list])
        }
    }

    /// Options: `id`, a CoreBluetooth identifier. An unknown one is not an error.
    @objc func remove(_ call: CAPPluginCall) {
        guard #available(iOS 18.0, *) else {
            call.resolve()
            return
        }
        let id = call.getString("id") ?? ""
        DispatchQueue.main.async {
            guard let session = self.session,
                let accessory = session.accessories.first(where: {
                    $0.bluetoothIdentifier?.uuidString == id
                })
            else {
                call.resolve()
                return
            }
            session.removeAccessory(accessory) { error in
                if error != nil {
                    call.reject("The accessory was not removed.", "failed")
                } else {
                    call.resolve()
                }
            }
        }
    }
}
