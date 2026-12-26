// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **A text the precache leaves out, kept on this device once it was read** —
 * #4777.
 *
 * `pose/` is not precached (`tools/precache/precache.ts`), and the pose
 * library's licence texts are there with the runtime they belong to. A rider
 * who has used the side camera must still be able to read them with the
 * network off, so `credits/notices-document.ts` keeps what it read here.
 *
 * ⚠️ **The page keeps it, not the worker.** ADR 0024 names a second cache
 * strategy in `sw.ts` as the sign that the hand-written worker has outgrown
 * itself, so the worker's one strategy is untouched and answers nothing out of
 * this cache. The name does not begin with `worker-core.ts` §`CACHE_PREFIX`,
 * so an update's tidy-up leaves it; it cannot grow, because a text is written
 * over the last one kept under its name.
 *
 * ⚠️ **Only where this origin has a worker registered.** Without one the app
 * itself does not open offline, so there is nobody to keep the text for; and
 * inside the Android and iOS apps, which register none (ADR 0024 D-4), every
 * file is already on the device.
 *
 * ⚠️ **Registered, and not in control of this page**, which it asked until
 * #4791. On a first visit the worker is registered, is still filling its
 * cache and controls nothing yet; a page reloaded past the cache is
 * controlled by none either. A side camera started then kept no copy, and
 * nothing asks a second time. The app opens offline on the next visit all
 * the same, so the copy is wanted. A text read before the registration has
 * been asked for, in a page's first moments, is still not kept.
 */
export const KEPT_TEXTS_CACHE = 'oyl-kept-texts';

/** Keep `text` under `name`. Never rejects: a device with no room for it has still shown it. */
export async function keepText(name: string, text: string): Promise<void> {
  try {
    if ((await navigator.serviceWorker.getRegistration()) !== undefined) {
      await (await caches.open(KEPT_TEXTS_CACHE)).put(name, new Response(text));
    }
  } catch {
    // No worker support here, or no room.
  }
}

/** What was last kept under `name`; `undefined` where nothing was, or nothing can be. */
export async function keptText(name: string): Promise<string | undefined> {
  try {
    return await (await (await caches.open(KEPT_TEXTS_CACHE)).match(name))?.text();
  } catch {
    return undefined;
  }
}
