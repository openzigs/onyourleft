// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A clipboard copy marked sensitive, through each shell's own plugin —
 * [#3788](https://github.com/openzigs/onyourleft/issues/3788).
 *
 * The recovery codes panel's **Copy** (`apps/web/src/views/RecoveryCodes.tsx`
 * §`browserCodesOut`) writes all ten codes to the clipboard. A browser's
 * `navigator.clipboard.writeText` cannot say the text is a secret, so a
 * clipboard history, a synced clipboard or a keyboard's suggestions keep it.
 * The two shells can say so, and this is the bridge to them:
 *
 * - **Android**: `SensitiveClipboardPlugin.java` puts the text on the
 *   clipboard with `ClipDescription.EXTRA_IS_SENSITIVE` in the clip's extras
 *   (the same string, `android.content.extra.IS_SENSITIVE`, before Android
 *   13, which some keyboards read). The system then hides the preview and
 *   keeps the text out of suggestions.
 * - **iOS**: `SensitiveClipboardPlugin.swift` sets the pasteboard's items with
 *   `.localOnly` (no Universal Clipboard) and an `.expirationDate`.
 *
 * Like `secure-window/`, this does not implement a web interface by name:
 * `apps/web` depends on this package, and an import back would be a cycle.
 *
 * ⚠️ **It writes and never reads.** The plugin takes only `text` and answers
 * nothing, and {@link copySensitive} returns nothing whatever the plugin
 * answers, so a page cannot use it to read the clipboard.
 *
 * ## What is NOT verified here
 *
 * The two plugins run only on a device. CI does not build Android, and the
 * `ios` shard compiles the Swift but calls no plugin; what is tested is this
 * mapping against a scripted plugin and, by reading the native sources
 * (`android/sensitive-clipboard-source.test.ts`,
 * `ios/sensitive-clipboard-source.test.ts`), that each marks the copy and is
 * registered. Whether a keyboard shows no preview, or Universal Clipboard
 * stays off, is the owner's device check.
 */

import { registerPlugin } from '@capacitor/core';

/** The one call this project makes of the plugin. */
export interface SensitiveClipboardPlugin {
  /** Put `text` on the clipboard, marked sensitive. Resolves with nothing. */
  copy(options: { readonly text: string }): Promise<void>;
}

/**
 * The real plugin, registered under the name both native plugins declare.
 * Constructed rather than exported as a constant, for `ble-client.ts`'s
 * reason: importing this module must have no side effect on the web build.
 */
export function capacitorSensitiveClipboardPlugin(): SensitiveClipboardPlugin {
  return registerPlugin<SensitiveClipboardPlugin>('SensitiveClipboard');
}

/**
 * Copy `text`, marked sensitive. A rejection (a plugin missing from the
 * shell's registration answers "not implemented") is passed on, so the panel
 * says it did not copy rather than falling back to an unmarked copy.
 */
export async function copySensitive(plugin: SensitiveClipboardPlugin, text: string): Promise<void> {
  await plugin.copy({ text });
}
