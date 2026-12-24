// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **The whole third-party notices document, read inside the app** — #664.
 *
 * The Credits screen used to link the document at
 * `notices.ts` §`THIRD_PARTY_NOTICES_URL` with `target="_blank"`. In a
 * browser that is a new tab. ⚠️ **Inside the Android shell it was a trap**,
 * read off Capacitor 8.5.2's own source: its WebView does not support a
 * second window (`Bridge.java` never turns on `setSupportMultipleWindows`
 * and implements no `onCreateWindow`), so the link loads the `.txt` over the
 * app in the ONE WebView; `Bridge.launchIntent` keeps a same-origin URL
 * there. The plain-text page has no `window.__oylAndroidBack`, so
 * `MainActivity`'s back callback reaches Android's default and the rider
 * leaves the app — and comes back to the text, with no way to the app's own
 * screens but closing it.
 *
 * So the screen renders the document itself, and this is how it reads it: a
 * dynamic `import()` of the committed file, so the bundler writes it into a
 * chunk of its own that is downloaded only when a rider asks for it, is
 * precached like every other chunk (`tools/precache/precache.ts`), and ships
 * inside the APK. Not a `fetch`: `privacy/no-network.test.ts` admits exactly
 * one module for that, and reading a file this app already carries is not a
 * reason for a second.
 *
 * ⚠️ **The file it imports is the one `check:notices` holds** — the same
 * committed `public/licences/third-party.txt` that is still served at
 * `notices.ts` §`THIRD_PARTY_NOTICES_URL` for a browser, the demo page and anybody
 * who wants the file — so there is one document, and nothing here can drift
 * from it. `notices-document.test.ts` reads both back and compares them.
 */

import { keepText, keptText } from '../offline/kept-text';

/** The document, verbatim, as the generator wrote it. */
export async function loadNoticesDocument(): Promise<string> {
  const module = await import('../../public/licences/third-party.txt?raw');
  return module.default;
}

/**
 * The in-browser routing engine's licence texts, verbatim, as the generator
 * wrote them beside the document (#2734): about 2.1 MB, which the document
 * names rather than carries, so a web rider's first visit does not precache
 * them with it.
 *
 * ⚠️ **Its chunk goes under `routing/`, with the engine** (`vite.config.ts`
 * §`chunkFileNames`, `tools/routing/runtime-assets.ts`), which the precache
 * leaves out: in a browser it is downloaded when a rider opens it, and
 * offline before then it cannot be read, which the screen says. The Android
 * app carries it like every other file.
 */
export async function loadRoutingNoticesDocument(): Promise<string> {
  const module = await import('../../public/routing/third-party.txt?raw');
  return module.default;
}

/**
 * The pose library's licence texts, verbatim, as the generator wrote them
 * beside the document (#4777): everything `@mediapipe/tasks-vision` ships as
 * its notice, which the document names rather than carries
 * (`third-party-notices.json` §`separateDocuments`). From 1.5.0 that is a
 * `NOTICE` of 1.4 MB, and in the precached document and its chunk it would be
 * about 2.7 MB of every web rider's first visit, for a side camera most riders
 * never pair.
 *
 * ⚠️ **Its chunk goes under `pose/`, with the runtime** (`vite.config.ts`
 * §`chunkFileNames`, `tools/routing/runtime-assets.ts`), which the precache
 * leaves out. So what is read is also kept (`offline/kept-text.ts`), and the
 * kept copy answers when the chunk cannot be fetched. `late-ports.ts` calls
 * this when the pose model starts, so a rider who has used the side camera can
 * read the texts offline without having opened them before. Offline on a
 * device that has done neither they cannot be read, which the screen says. The
 * Android and iOS apps carry the chunk like every other file.
 *
 * The kept copy is the version last read on this device, which it names in its
 * first lines; the chunk is asked first, so online it is always this build's.
 */
export async function loadPoseNoticesDocument(): Promise<string> {
  const name = 'pose/third-party.txt';
  try {
    const { default: text } = await import('../../public/pose/third-party.txt?raw');
    void keepText(name, text);
    return text;
  } catch (cause) {
    const kept = await keptText(name);
    if (kept === undefined) throw cause;
    return kept;
  }
}
