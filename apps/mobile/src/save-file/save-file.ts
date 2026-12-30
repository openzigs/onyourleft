// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Saving a file through each system's own save screen —
 * [#5068](https://github.com/openzigs/onyourleft/issues/5068).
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
 * - **iOS**: `SaveFilePlugin.swift`, `UIDocumentPickerViewController`, to which
 *   the app's own file is handed over.
 *
 * The rider chooses the folder in both, and may leave without choosing one.
 *
 * Like `sensitive-clipboard/`, this does not implement a web interface by name:
 * `apps/web` depends on this package, and an import back would be a cycle.
 *
 * ⚠️ **It says whether the file was saved and never where.** The plugin answers
 * in booleans, so a page learns no path and no folder's name.
 *
 * ## In parts
 *
 * A file goes over {@link PART_BYTES} at a time, each part answered before the
 * next is sent, and is put together in a private folder of the app's
 * ([#5068](https://github.com/openzigs/onyourleft/issues/5068)). So neither the
 * page nor the bridge holds a whole archive of a rider's history: its size is
 * the device's free space to answer for.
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

/** The calls this project makes of the plugin. */
export interface SaveFilePlugin {
  /** Start a file to be offered as `name`. */
  begin(options: { readonly name: string }): Promise<{ readonly id: string }>;
  /** Add `data` (base64) to its end. */
  append(options: { readonly id: string; readonly data: string }): Promise<void>;
  /**
   * Open the system's save screen and, once a place is chosen, write the file
   * there. `saved` is false when the rider left without choosing one; a file
   * that could not be written is a rejection, whose `code` is `OLDER_FILE` on
   * Android when a file the rider already had may be damaged. The app's own copy
   * is deleted after any answer.
   *
   * `size` is the whole file's, in bytes: a copy of the app's that is not that
   * long is a rejection, and no screen opens for it. `unchecked` goes with
   * `saved` on iOS, for a file that the system took and could not be seen at
   * that size where it went.
   */
  finish(options: {
    readonly id: string;
    readonly size: number;
  }): Promise<{ readonly saved: boolean; readonly unchecked?: boolean }>;
  /** Forget a file that is not to be saved. */
  discard(options: { readonly id: string }): Promise<void>;
}

/**
 * The real plugin, registered under the name both native plugins declare.
 * Constructed rather than exported as a constant, for `ble-client.ts`'s
 * reason: importing this module must have no side effect on the web build.
 */
export function capacitorSaveFilePlugin(): SaveFilePlugin {
  return registerPlugin<SaveFilePlugin>('SaveFile');
}

/** The most bytes handed over the bridge in one call. */
export const PART_BYTES = 512 * 1024;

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

/** How a save screen ended. `left`: the rider chose no place. */
export type ShellSaved = 'saved' | 'unchecked' | 'left';

/** A file being handed to the shell in parts. */
export interface ShellFile {
  append(bytes: Uint8Array): Promise<void>;
  /** Ask the rider where to save it, and whether they did. Nothing may follow. */
  finish(): Promise<ShellSaved>;
  /** Give it up unsaved. Never rejects: there is nobody to tell. */
  discard(): Promise<void>;
}

/** The save screens asked for so far. The systems show one at a time. */
let lastScreen: Promise<unknown> = Promise.resolve();

export async function openShellFile(plugin: SaveFilePlugin, name: string): Promise<ShellFile> {
  const { id } = await plugin.begin({ name });
  let size = 0;
  return {
    append: async (bytes) => {
      size += bytes.length;
      for (let at = 0; at < bytes.length; at += PART_BYTES) {
        await plugin.append({ id, data: base64Of(bytes.subarray(at, at + PART_BYTES)) });
      }
    },
    finish: async () => {
      // Another file's screen is waited for: the plugin would refuse this one,
      // and a whole archive would be thrown away for it.
      const answer = lastScreen.then(async () => plugin.finish({ id, size }));
      lastScreen = answer.catch(() => undefined);
      const { saved, unchecked } = await answer;
      if (saved !== true) return 'left';
      return unchecked === true ? 'unchecked' : 'saved';
    },
    discard: async () => {
      await plugin.discard({ id }).catch(() => undefined);
    },
  };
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
): Promise<ShellSaved> {
  const file = await openShellFile(plugin, name);
  try {
    await file.append(bytes);
  } catch (error) {
    await file.discard();
    throw error;
  }
  return file.finish();
}
