// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Which of the app's *Advanced* disclosures a rider left open — #3641.
 *
 * `AdvancedOptions.tsx` is the disclosure: a page's rarely changed options
 * behind one row, closed by default. A rider who opens it once and keeps
 * using what is inside should not have to open it again on every visit, so
 * whether it is open is kept on this device, under one key, as a JSON object
 * of id to `true`. Only the open ones are written: a closed disclosure is the
 * absence of its id, which is also what a device that never opened one holds.
 *
 * ⚠️ **Nothing here leaves the device.** No count, no log, no event: which
 * option a rider opened is kept in `localStorage` and read back by the same
 * screen, and `privacy/no-network.test.ts` admits no module for it.
 *
 * Never throws: a store that cannot be read is every disclosure closed, and a
 * write that is refused says so, as every preference here does
 * (`game/hud/hud-layout-preference.ts` is the shape followed).
 */

import type { PreferenceStorage } from '../game/hud/announce-preference';

/** Where the open disclosures are remembered: a JSON object of id to true. */
export const ADVANCED_OPEN_STORAGE_KEY = 'oyl.advancedOpen.v1';

/**
 * Every *Advanced* disclosure there is. The whole list: a caller cannot invent
 * an id, so two screens cannot share one by accident, and a screen that wants
 * one is a change to this union.
 */
export type AdvancedId =
  | 'settings-ride-screen'
  | 'settings-look-and-sound'
  | 'pre-ride'
  // #3684: Find your threshold's *Before you start*, the starting point.
  | 'find-threshold-starting-point';

/** What is stored, or an empty object for anything that is not a plain object. */
function storedObject(storage: PreferenceStorage): Record<string, unknown> {
  const text = storage.getItem(ADVANCED_OPEN_STORAGE_KEY);
  if (text === null) return {};
  const raw = JSON.parse(text) as unknown;
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {};
  return raw as Record<string, unknown>;
}

/**
 * Whether this device left the disclosure open. A missing key, unparseable
 * JSON, a value that is not an object, or an entry that is not `true` reads as
 * closed. Never throws.
 */
export function readAdvancedOpen(storage: PreferenceStorage | undefined, id: AdvancedId): boolean {
  if (storage === undefined) return false;
  try {
    return storedObject(storage)[id] === true;
  } catch {
    return false;
  }
}

/**
 * Keep whether the disclosure is open. Closing removes the id rather than
 * storing `false`. `false` when nothing was kept — no storage, or a device
 * that refused the write (a full store, a hardened browser) — and the
 * disclosure still opens and closes for this visit.
 */
export function writeAdvancedOpen(
  storage: PreferenceStorage | undefined,
  id: AdvancedId,
  open: boolean,
): boolean {
  if (storage === undefined) return false;
  try {
    let kept: Record<string, unknown>;
    try {
      kept = { ...storedObject(storage) };
    } catch {
      // Unparseable: start again rather than refuse, so the choice is kept.
      kept = {};
    }
    if (open) {
      kept[id] = true;
    } else {
      delete kept[id];
    }
    storage.setItem(ADVANCED_OPEN_STORAGE_KEY, JSON.stringify(kept));
    return true;
  } catch {
    return false;
  }
}
