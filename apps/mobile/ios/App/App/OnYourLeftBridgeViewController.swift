// SPDX-License-Identifier: AGPL-3.0-or-later

// The app's bridge view controller: Capacitor's own, plus the plugins this
// repository writes in Swift. Since Capacitor 6 a plugin compiled into the app
// target is not discovered by `cap sync` (which lists only npm plugins in
// `capacitor.config.json`'s `packageClassList`), so each is registered here,
// as Capacitor's documentation for local plugins says. `SceneDelegate` makes
// this the root view controller.
//
// `src/ios/ride-keep-alive-source.test.ts` reads that every plugin the web side
// registers by name is registered here.

import Capacitor
import UIKit

class OnYourLeftBridgeViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        // #1765: the ride keep-alive, `RideKeepAlive` to the web side.
        bridge?.registerPluginInstance(RideKeepAlivePlugin())
        // #3604: Apple's accessory sheet, `AccessorySetup` to the web side. Off since
        // #5031 (ADR 0120): it answers that there is no sheet.
        bridge?.registerPluginInstance(AccessorySetupPlugin())
        // #1763: CoreBluetooth state restoration, `RideRestoration` to the web side.
        bridge?.registerPluginInstance(RideRestorationPlugin())
        // #3788: the recovery codes' copy, marked sensitive, `SensitiveClipboard` to the web side.
        bridge?.registerPluginInstance(SensitiveClipboardPlugin())
        // #5064: the system's save screen, `SaveFile` to the web side.
        bridge?.registerPluginInstance(SaveFilePlugin())
    }
}
