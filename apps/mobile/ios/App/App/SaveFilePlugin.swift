// SPDX-License-Identifier: AGPL-3.0-or-later

// A file saved where the rider chooses (#5064), the iOS counterpart of
// Android's `SaveFilePlugin.java`. The web side is
// `apps/mobile/src/save-file/save-file.ts`.
//
// `save` writes the page's `data` (base64) to a file of the page's `name` in a
// temporary folder of its own, and offers it on the system's export screen,
// which copies it to the folder the rider chooses. It answers `saved: true`
// once they have, `saved: false` when they leave without choosing, and rejects
// when the file cannot be written. It answers no path, so a page learns only
// whether the file was saved. The temporary folder is removed whichever way it
// ends.

import Capacitor
import Foundation
import UIKit

@objc(SaveFilePlugin)
public class SaveFilePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "SaveFilePlugin"
    public let jsName = "SaveFile"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "save", returnType: CAPPluginReturnPromise),
    ]

    /// The save the export screen is open for, and the folder its copy is in.
    /// Read and set on the main thread.
    private var waiting: (call: CAPPluginCall, folder: URL)?

    @objc func save(_ call: CAPPluginCall) {
        guard let name = call.getString("name"),
              let encoded = call.getString("data"),
              let data = Data(base64Encoded: encoded)
        else {
            call.reject("No file")
            return
        }
        DispatchQueue.main.async {
            self.offer(data, named: name, for: call)
        }
    }

    private func offer(_ data: Data, named name: String, for call: CAPPluginCall) {
        guard waiting == nil else {
            call.reject("Another file is being saved")
            return
        }
        guard let screen = bridge?.viewController else {
            call.reject("No screen to save with")
            return
        }
        let folder = FileManager.default.temporaryDirectory
            .appendingPathComponent(UUID().uuidString, isDirectory: true)
        // The last component alone: a name is a name here, never a path.
        let file = folder.appendingPathComponent((name as NSString).lastPathComponent)
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            try data.write(to: file)
        } catch {
            try? FileManager.default.removeItem(at: folder)
            call.reject("The file could not be written")
            return
        }
        waiting = (call, folder)
        let picker = UIDocumentPickerViewController(forExporting: [file], asCopy: true)
        picker.delegate = self
        // A sheet swiped away is a rider leaving too.
        picker.presentationController?.delegate = self
        screen.present(picker, animated: true)
    }

    /// Answer the page once, whichever of the delegate's calls comes first.
    private func finish(saved: Bool) {
        guard let (call, folder) = waiting else { return }
        waiting = nil
        try? FileManager.default.removeItem(at: folder)
        call.resolve(["saved": saved])
    }
}

extension SaveFilePlugin: UIDocumentPickerDelegate {
    public func documentPicker(
        _ controller: UIDocumentPickerViewController,
        didPickDocumentsAt urls: [URL]
    ) {
        finish(saved: !urls.isEmpty)
    }

    public func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        finish(saved: false)
    }
}

extension SaveFilePlugin: UIAdaptivePresentationControllerDelegate {
    public func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
        finish(saved: false)
    }
}
