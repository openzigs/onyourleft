// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Saving a file through each system's own save screen —
 * [#5064](https://github.com/openzigs/onyourleft/issues/5064).
 *
 * A page saves a file by clicking a `download` anchor
 * (`apps/web/src/transfer/browser.ts` §`saveWithAnchor`). Neither shell's
 * WebView does anything with one: Capacitor 8.5 sets no `DownloadListener` on
 * Android and answers no download on iOS, so the press does nothing and says
 * nothing. This is the bridge to the save screen each system has:
 *
 * - **Android**: `SaveFilePlugin.java`, the Storage Access Framework's *create a
 *   document*. It needs no permission on any Android this app runs on, and
 *   reaches only the one document the rider names.
 * - **iOS**: `SaveFilePlugin.swift`, `UIDocumentPickerViewController` exporting
 *   a copy.
 *
 * The rider chooses the folder in both, and may leave without choosing one.
 *
 * Like `sensitive-clipboard/`, this does not implement a web interface by name:
 * `apps/web` depends on this package, and an import back would be a cycle.
 *
 * ⚠️ **It says whether the file was saved and never where.** The plugin answers
 * one boolean, so a page learns no path and no folder's name.
 *
 * ## What is NOT verified here
 *
 * CI does not build Android, and the `ios` shard compiles the Swift but calls no
 * plugin. What is tested is this mapping against a scripted plugin and, by
 * reading the native sources (`android/save-file-source.test.ts`,
 * `ios/save-file-source.test.ts`), what each writes. Saving a file on a real
 * device is the owner's device check.
 */

import { registerPlugin } from '@capacitor/core';

/** The one call this project makes of the plugin. */
export interface SaveFilePlugin {
  /**
   * Offer `name` to be saved and, once a place is chosen, write `data` (base64)
   * there. `saved` is false when the rider left without choosing one; a file
   * that could not be written is a rejection.
   */
  save(options: {
    readonly name: string;
    readonly data: string;
  }): Promise<{ readonly saved: boolean }>;
}

/**
 * The real plugin, registered under the name both native plugins declare.
 * Constructed rather than exported as a constant, for `ble-client.ts`'s
 * reason: importing this module must have no side effect on the web build.
 */
export function capacitorSaveFilePlugin(): SaveFilePlugin {
  return registerPlugin<SaveFilePlugin>('SaveFile');
}

/**
 * How many bytes are turned into a string at a time: `String.fromCharCode` takes
 * them as arguments, and a whole ride's file is more than an engine allows.
 */
const CHUNK_BYTES = 0x8000;

function base64Of(bytes: Uint8Array): string {
  let binary = '';
  for (let at = 0; at < bytes.length; at += CHUNK_BYTES) {
    binary += String.fromCharCode(...bytes.subarray(at, at + CHUNK_BYTES));
  }
  return btoa(binary);
}

/**
 * Ask the rider where to save `bytes` as `name`, and whether they did. A
 * rejection (the write failed, or the plugin is missing from the shell's
 * registration) is passed on, so the page can say the file was not saved.
 */
export async function saveFileInShell(
  plugin: SaveFilePlugin,
  name: string,
  bytes: Uint8Array,
): Promise<boolean> {
  const answer = await plugin.save({ name, data: base64Of(bytes) });
  return answer.saved === true;
}
