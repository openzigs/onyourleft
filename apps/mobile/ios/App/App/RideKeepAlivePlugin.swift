// SPDX-License-Identifier: AGPL-3.0-or-later

// The iOS app's ride keep-alive (#1765), the iOS counterpart of Android's
// `RecordingServicePlugin.java` (#524). The web side is
// `apps/mobile/src/recording/ride-keep-alive.ts`, which says why this is all
// there is.
//
// The mechanism is spike S1's V1 (#1753, ruled on #15 on 2026-11-30): the
// `bluetooth-central` background mode alone, declared in `Info.plist`. iOS
// keeps the app running for the Bluetooth links a ride holds; there is no
// service to start. So `start` answers with the background modes the running
// build declares, and the web side refuses a keep-alive the build cannot give.
// Nothing here starts a session, holds a background task or touches a link.

import Capacitor
import Foundation

@objc(RideKeepAlivePlugin)
public class RideKeepAlivePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "RideKeepAlivePlugin"
    public let jsName = "RideKeepAlive"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "start", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise),
    ]

    /// A ride is active. Answers with this build's own `UIBackgroundModes`.
    @objc func start(_ call: CAPPluginCall) {
        let modes = Bundle.main.object(forInfoDictionaryKey: "UIBackgroundModes") as? [String] ?? []
        call.resolve(["backgroundModes": modes])
    }

    /// The ride has stopped. Under V1 there is nothing held to let go.
    @objc func stop(_ call: CAPPluginCall) {
        call.resolve()
    }
}
