// SPDX-License-Identifier: AGPL-3.0-or-later

// A clipboard copy marked sensitive: the recovery codes' Copy (#3788), the iOS
// counterpart of Android's `SensitiveClipboardPlugin.java`. The web side is
// `apps/mobile/src/sensitive-clipboard/sensitive-clipboard.ts`.
//
// `copy` sets the general pasteboard's items with `.localOnly`, so Universal
// Clipboard does not hand the text to the rider's other devices, and an
// `.expirationDate`, so it does not stay on the pasteboard after the rider has
// pasted it where it is going. It reads `text` and nothing else, never reads
// the pasteboard, and answers nothing, so a page cannot use it to learn what
// is on the clipboard.

import Capacitor
import Foundation
import UIKit
import UniformTypeIdentifiers

@objc(SensitiveClipboardPlugin)
public class SensitiveClipboardPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "SensitiveClipboardPlugin"
    public let jsName = "SensitiveClipboard"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "copy", returnType: CAPPluginReturnPromise),
    ]

    /// How long the copied text stays on the pasteboard: long enough to switch
    /// to another app and paste it, and no longer.
    static let lifetime: TimeInterval = 120

    /// Put `text` on the pasteboard, local to this device and expiring.
    @objc func copy(_ call: CAPPluginCall) {
        guard let text = call.getString("text") else {
            call.reject("No text")
            return
        }
        DispatchQueue.main.async {
            UIPasteboard.general.setItems(
                [[UTType.utf8PlainText.identifier: text]],
                options: [
                    .localOnly: true,
                    .expirationDate: Date().addingTimeInterval(Self.lifetime),
                ]
            )
            call.resolve()
        }
    }
}
