// SPDX-License-Identifier: AGPL-3.0-or-later

// A file saved where the rider chooses (#5068), the iOS counterpart of
// Android's `SaveFilePlugin.java`. The web side is
// `apps/mobile/src/save-file/save-file.ts`.
//
// The page hands a file over in parts, so that it never holds a whole one:
// `begin` names it and answers an `id`, `append` adds base64 `data`, and
// `finish` offers it on the system's export screen, which moves it to the
// folder the rider chooses. It answers `saved: true` once the system has
// taken it, `saved: false` when they leave without choosing, and rejects when
// the file cannot be written. `discard` forgets a file the page gave up on. It
// answers no path, so a page learns only whether the file was saved.
//
// ⚠️ Moved, not copied, because that leaves proof. When a rider replaces a file
// the system now and then says that they cancelled, after it has replaced it:
// about once in thirty on the simulator, and with no word of a pick then or
// later. A file that is no longer in this app's folder was saved, whatever the
// screen said, and one that is still there was not.
//
// Until it is saved a file is in a temporary folder of its own, removed
// whichever way the save ends. `load` removes any the app was closed in the
// middle of.
//
// ⚠️ Nothing slow here runs on Capacitor's queue, which carries every plugin's
// calls: a trainer's stop and its next target wait behind whatever is on it,
// with a person on the pedals. A method only passes its call to `files`, this
// plugin's own queue.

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

    /// The save the export screen is open for, and the file it takes.
    private final class Waiting {
        let call: CAPPluginCall
        let part: Part
        let size: Int
        let picker: UIViewController
        /// Whether the screen appeared at all.
        var shown = false

        init(_ call: CAPPluginCall, _ part: Part, _ size: Int, _ picker: UIViewController) {
            self.call = call
            self.part = part
            self.size = size
            self.picker = picker
        }
    }

    /// Everything slow, in the order it was asked for.
    private let files = DispatchQueue(label: "dev.openzigs.onyourleft.save-file")

    /// By the id the page was given. Read and set on `files` alone.
    private var open: [String: Part] = [:]

    /// Read and set on the main thread.
    private var waiting: Waiting?

    /// How long a screen has to appear, and how long one that has gone has to
    /// say that a file was picked on it.
    private static let grace: TimeInterval = 2

    /// How long the app's copy outlives a screen that was left. The system may
    /// still be reading it, and is never told that nobody waits.
    private static let kept: TimeInterval = 120

    /// The system took the file, and nobody saw it at its full size where it went.
    private static let unchecked = ["saved": true, "unchecked": true]

    private static let folder = FileManager.default.temporaryDirectory
        .appendingPathComponent("save-file", isDirectory: true)

    override public func load() {
        files.async { try? FileManager.default.removeItem(at: Self.folder) }
    }

    @objc func begin(_ call: CAPPluginCall) {
        files.async { self.start(call) }
    }

    @objc func append(_ call: CAPPluginCall) {
        files.async { self.add(call) }
    }

    @objc func discard(_ call: CAPPluginCall) {
        files.async { self.forget(call) }
    }

    @objc func finish(_ call: CAPPluginCall) {
        files.async { self.close(call) }
    }

    private func start(_ call: CAPPluginCall) {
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

    private func add(_ call: CAPPluginCall) {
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

    private func forget(_ call: CAPPluginCall) {
        if let part = open.removeValue(forKey: call.getString("id") ?? "") {
            try? part.out.close()
            try? FileManager.default.removeItem(at: part.folder)
        }
        call.resolve()
    }

    private func close(_ call: CAPPluginCall) {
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
        // The page counts what it sent: a copy short of that is no file to offer.
        guard let size = call.getInt("size"), Self.size(of: part.file) == size else {
            try? FileManager.default.removeItem(at: part.folder)
            call.reject("The file could not be written")
            return
        }
        DispatchQueue.main.async {
            self.offer(part, of: size, for: call)
        }
    }

    private func offer(_ part: Part, of size: Int, for call: CAPPluginCall) {
        guard waiting == nil else {
            remove(part)
            call.reject("Another file is being saved")
            return
        }
        guard var screen = bridge?.viewController else {
            remove(part)
            call.reject("No screen to save with")
            return
        }
        // A screen already showing another shows no second one, and says nothing.
        while let shown = screen.presentedViewController, !shown.isBeingDismissed { screen = shown }
        let picker = UIDocumentPickerViewController(forExporting: [part.file], asCopy: false)
        picker.delegate = self
        // A sheet swiped away is a rider leaving too.
        picker.presentationController?.delegate = self
        let asked = Waiting(call, part, size, picker)
        waiting = asked
        screen.present(picker, animated: true) { asked.shown = true }
        // The system refuses a screen without a word, and every later save would
        // wait for this one.
        DispatchQueue.main.asyncAfter(deadline: .now() + Self.grace) {
            guard self.waiting === asked, !asked.shown, picker.presentingViewController == nil
            else { return }
            self.waiting = nil
            self.remove(part)
            call.reject("No screen to save with")
        }
    }

    private func remove(_ part: Part, after delay: TimeInterval = 0) {
        files.asyncAfter(deadline: .now() + delay) {
            try? FileManager.default.removeItem(at: part.folder)
        }
    }

    /// The system put the file here, or named no place.
    private func picked(_ place: URL?, on screen: UIViewController) {
        guard let asked = waiting, asked.picker === screen else { return }
        waiting = nil
        files.async {
            try? FileManager.default.removeItem(at: asked.part.folder)
            guard let place else {
                asked.call.reject("The file could not be written")
                return
            }
            // Saved is a file seen there at its full size. One that a cloud app says
            // nothing of was taken, and that is all that is known.
            let scoped = place.startAccessingSecurityScopedResource()
            defer { if scoped { place.stopAccessingSecurityScopedResource() } }
            guard let written = Self.size(of: place) else {
                asked.call.resolve(Self.unchecked)
                return
            }
            if written != asked.size {
                asked.call.reject("The file could not be written")
                return
            }
            asked.call.resolve(["saved": true])
        }
    }

    /// The screen has gone. ⚠️ That is not yet a rider who left. A pick that is
    /// still to come wins. And a file that the system has taken is not one that was
    /// left, nor one seen where it went.
    private func gone(_ screen: UIViewController) {
        guard let asked = waiting, asked.picker === screen else { return }
        DispatchQueue.main.asyncAfter(deadline: .now() + Self.grace) {
            guard self.waiting === asked else { return }
            self.waiting = nil
            self.files.async {
                let taken = !FileManager.default.fileExists(atPath: asked.part.file.path)
                self.remove(asked.part, after: Self.kept)
                asked.call.resolve(taken ? Self.unchecked : ["saved": false])
            }
        }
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
        picked(urls.first, on: controller)
    }

    public func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        gone(controller)
    }
}

extension SaveFilePlugin: UIAdaptivePresentationControllerDelegate {
    public func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
        gone(presentationController.presentedViewController)
    }
}
