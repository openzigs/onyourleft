// SPDX-License-Identifier: AGPL-3.0-or-later

// A file saved where the rider chooses (#5064, #5068), the iOS counterpart of
// Android's `SaveFilePlugin.java`. The web side is
// `apps/mobile/src/save-file/save-file.ts`.
//
// The page hands a file over in parts, so that it never holds a whole one:
// `begin` names it and answers an `id`, `append` adds base64 `data`, and
// `finish` offers it on the system's export screen, which copies it to the
// folder the rider chooses. It answers `saved: true` once the system has
// copied it, `saved: false` when they leave without choosing, and rejects when
// the file cannot be written. `discard` forgets a file the page gave up on. It
// answers no path, so a page learns only whether the file was saved.
//
// Until it is saved a file is in a temporary folder of its own, removed
// whichever way the save ends. `load` removes any the app was closed in the
// middle of.

import Capacitor
import Foundation
import UIKit

@objc(SaveFilePlugin)
public class SaveFilePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "SaveFilePlugin"
    public let jsName = "SaveFile"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "begin", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "append", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "finish", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "discard", returnType: CAPPluginReturnPromise),
    ]

    /// A file the page is still handing over, in a folder of its own.
    private struct Part {
        let file: URL
        let out: FileHandle

        var folder: URL { file.deletingLastPathComponent() }
    }

    /// By the id the page was given. Capacitor calls every plugin method on one
    /// serial queue, and nothing else reads this.
    private var open: [String: Part] = [:]

    /// The save the export screen is open for, and the file it copies.
    /// Read and set on the main thread.
    private var waiting: (call: CAPPluginCall, file: URL)?

    private static let folder = FileManager.default.temporaryDirectory
        .appendingPathComponent("save-file", isDirectory: true)

    override public func load() {
        try? FileManager.default.removeItem(at: Self.folder)
    }

    @objc func begin(_ call: CAPPluginCall) {
        guard let name = call.getString("name") else {
            call.reject("No file")
            return
        }
        let id = UUID().uuidString
        let folder = Self.folder.appendingPathComponent(id, isDirectory: true)
        // The last component alone: a name is a name here, never a path.
        let file = folder.appendingPathComponent((name as NSString).lastPathComponent)
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            try Data().write(to: file)
            open[id] = Part(file: file, out: try FileHandle(forWritingTo: file))
        } catch {
            try? FileManager.default.removeItem(at: folder)
            call.reject("The file could not be written")
            return
        }
        call.resolve(["id": id])
    }

    @objc func append(_ call: CAPPluginCall) {
        guard let part = open[call.getString("id") ?? ""],
              let encoded = call.getString("data"),
              let data = Data(base64Encoded: encoded)
        else {
            call.reject("No file")
            return
        }
        do {
            try part.out.write(contentsOf: data)
        } catch {
            call.reject("The file could not be written")
            return
        }
        call.resolve()
    }

    @objc func discard(_ call: CAPPluginCall) {
        if let part = open.removeValue(forKey: call.getString("id") ?? "") {
            try? part.out.close()
            try? FileManager.default.removeItem(at: part.folder)
        }
        call.resolve()
    }

    @objc func finish(_ call: CAPPluginCall) {
        guard let part = open.removeValue(forKey: call.getString("id") ?? "") else {
            call.reject("No file")
            return
        }
        do {
            try part.out.close()
        } catch {
            try? FileManager.default.removeItem(at: part.folder)
            call.reject("The file could not be written")
            return
        }
        DispatchQueue.main.async {
            self.offer(part, for: call)
        }
    }

    private func offer(_ part: Part, for call: CAPPluginCall) {
        guard waiting == nil else {
            try? FileManager.default.removeItem(at: part.folder)
            call.reject("Another file is being saved")
            return
        }
        guard var screen = bridge?.viewController else {
            try? FileManager.default.removeItem(at: part.folder)
            call.reject("No screen to save with")
            return
        }
        // A screen already showing another shows no second one, and says nothing.
        while let shown = screen.presentedViewController { screen = shown }
        waiting = (call, part.file)
        let picker = UIDocumentPickerViewController(forExporting: [part.file], asCopy: true)
        picker.delegate = self
        // A sheet swiped away is a rider leaving too.
        picker.presentationController?.delegate = self
        screen.present(picker, animated: true)
    }

    /// Answer the page once, whichever of the delegate's calls comes first.
    /// `copy` is the file the system made, or `nil` for a rider who left.
    private func finish(copy: URL?) {
        guard let (call, file) = waiting else { return }
        waiting = nil
        let expected = Self.size(of: file)
        try? FileManager.default.removeItem(at: file.deletingLastPathComponent())
        guard let copy else {
            call.resolve(["saved": false])
            return
        }
        // The system answers once it has copied the file. A copy that can be
        // read and is not the whole file is not a saved one.
        let scoped = copy.startAccessingSecurityScopedResource()
        defer { if scoped { copy.stopAccessingSecurityScopedResource() } }
        if let written = Self.size(of: copy), written != expected {
            call.reject("The file could not be written")
            return
        }
        call.resolve(["saved": true])
    }

    private static func size(of file: URL) -> Int? {
        try? file.resourceValues(forKeys: [.fileSizeKey]).fileSize
    }
}

extension SaveFilePlugin: UIDocumentPickerDelegate {
    public func documentPicker(
        _ controller: UIDocumentPickerViewController,
        didPickDocumentsAt urls: [URL]
    ) {
        finish(copy: urls.first)
    }

    public func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        finish(copy: nil)
    }
}

extension SaveFilePlugin: UIAdaptivePresentationControllerDelegate {
    public func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
        finish(copy: nil)
    }
}
