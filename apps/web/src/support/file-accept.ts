// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **What a file input that wants a file accepts in the iOS app** — App Review's
 * rejection of 2026-12-08, guideline 2.1(a).
 *
 * ## What went wrong
 *
 * An `<input type="file">` with no `accept` attribute is, to iOS's WebKit, an
 * input that accepts pictures and films too, so tapping it opens a menu of
 * *Photo Library*, *Take Photo or Video* and *Choose Files* rather than the
 * Files picker. *Take Photo or Video* runs the system camera in this app's own
 * process, and filming with sound asks for the microphone, which the app has no
 * usage description for: iOS ends the app on the spot (a `TCC` abort). App
 * Review did exactly that from More → Files → Import.
 *
 * ## What WebKit reads
 *
 * `WKFileUploadPanel.mm` (`presentWithParameters:`) turns the `accept` list
 * into type identifiers. An extension only counts if WebKit's own MIME table
 * knows it, and it does not know `.fit` or `.tcx`; `*` + `/` + `*` counts as
 * nothing at all. **An empty set is read as "pictures and films too"**, which is
 * the menu. A set holding a type that is neither an image nor a movie opens the
 * Files picker directly, limited to that type.
 *
 * `application/octet-stream` is `public.data`, the type every ordinary file
 * conforms to — a FIT, GPX, TCX, ZIP or GZ file and anything else an export
 * holds — and is neither an image nor a movie. So the iOS app gets the Files
 * picker alone, with every file in it still selectable, which keeps #51's
 * criterion (every file of a bulk export can be chosen, and each one is
 * reported) true on iOS as well.
 *
 * ## Why only in the iOS app
 *
 * In a browser and in the Android shell, `accept="application/octet-stream"`
 * is a filter: Chromium's picker would grey out every file it does not label
 * that way, which is most of them. Those platforms keep the input with no
 * `accept` at all, as #51 asked; {@link fileOnlyAccept} answers `undefined`
 * there and React writes no attribute.
 *
 * `support/file-accept.test.ts` holds every `<input type="file">` in this
 * client to an `accept` that opens the Files picker alone in the iOS app.
 */

import type { ShellKind } from './capacitor';

/**
 * The `accept` the iOS app gives a file input with no type of its own:
 * `public.data`, every file and no camera.
 */
export const IOS_FILE_ACCEPT = 'application/octet-stream';

/**
 * The `accept` attribute for a file input that takes any file, in the shell
 * `kind`: {@link IOS_FILE_ACCEPT} in the iOS app, and none anywhere else.
 */
export function fileOnlyAccept(kind: ShellKind | undefined): string | undefined {
  return kind === 'ios' ? IOS_FILE_ACCEPT : undefined;
}
