// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Whether this device rides in the realistic world — #475, #3523,
 * [ADR 0026](../../../../docs/adr/0026-realistic-game-world.md) D-3 and D-12,
 * and [ADR 0108](../../../../docs/adr/0108-new-installs-start-in-the-realistic-world.md).
 *
 * ## On by default, and a stored "off" is the rider's own choice
 *
 * Until #3523 nothing stored meant the stylised world (ADR 0026 D-3). The
 * owner's ruling of 2026-11-29 made the realistic world the default, and ADR
 * 0108 records it: **only a stored `'off'` is "no"**. That value has only ever
 * been written by the Settings switch turned off, so it is always a choice a
 * rider made and is kept; nothing stored — a new install, or an existing one
 * whose rider never touched the switch — is the new default. There is no
 * migration and no second key: the `v1` value already told the two apart.
 *
 * Where the realistic world cannot be had — offline in a browser, a failed
 * load, a device too slow for its lowest rung — the ride falls back to the
 * stylised world and says so (`realistic-assets.ts` §`realisticWorldNotice`,
 * §`REALISTIC_WORLD_LEFT_NOTICE`). That is the ride's decision, not this
 * module's: this one says only what the device asked for.
 *
 * ## On the DEVICE, like the shadow map and the sounds
 *
 * Whether a GPU can hold a world is a property of the machine, not of the
 * athlete — `quality.ts` §`RIDER_SHADOW_MAP_STORAGE_KEY` and
 * `cue-preference.ts` take the same position. `localStorage`, wrapped: a
 * private window or blocked site data reads as the default rather than taking
 * a screen down.
 *
 * ⚠️ **A module of its own rather than a line in `quality.ts`**, because the
 * Settings screen writes it and `quality.ts` imports the scenery, the landform
 * and the settlements for its constants — none of which the Settings screen's
 * chunk has any business carrying.
 */

import type { PreferenceStorage } from './hud/announce-preference';

/** Namespaced, because the origin is shared. The `v1` is the value's. */
export const REALISTIC_WORLD_STORAGE_KEY = 'oyl.game.realisticWorld.v1';

/** The value stored for the realistic world. */
const CHOSEN = 'on';

/** The value stored for the stylised world: the one stored value that means "no". */
const DECLINED = 'off';

/**
 * Whether this device rides in the realistic world. Never throws. Only a
 * stored {@link DECLINED} is "no"; nothing stored, or a store that cannot be
 * read, is the default, which is "yes" since #3523.
 */
export function readRealisticWorldChoice(storage: PreferenceStorage | undefined): boolean {
  try {
    return storage?.getItem(REALISTIC_WORLD_STORAGE_KEY) !== DECLINED;
  } catch {
    return true;
  }
}

/**
 * Keep it. `false` when the device refused — a full or blocked store — so the
 * screen can say the choice will not survive a reload rather than pretend.
 */
export function writeRealisticWorldChoice(
  storage: PreferenceStorage | undefined,
  chosen: boolean,
): boolean {
  if (storage === undefined) return false;
  try {
    storage.setItem(REALISTIC_WORLD_STORAGE_KEY, chosen ? CHOSEN : DECLINED);
    return true;
  } catch {
    return false;
  }
}
