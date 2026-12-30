// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The pacer's switch and its intensity, as this device last kept them — #5057.
 *
 * The chooser forgot both between visits while the group beside it was
 * remembered (`group-ride/choice.ts` §`readGroupRideKept`), so a rider who
 * always rides with a pacer set it up again every time. The shape is that
 * module's: a small JSON value on the device, where anything that does not read
 * is the default.
 *
 * ⚠️ **The AI pacer is not here, on purpose.** Its switch asks the rider's
 * instance for something (#2712), so it stays a choice made for each ride.
 */

import type { PreferenceStorage } from './hud/announce-preference';
import { DEFAULT_PACER_INTENSITY, pacerChoice } from './pacer-choice';

/** Namespaced, because the origin is shared. The `v1` is the value's. */
export const PACER_STORAGE_KEY = 'oyl.game.pacer.v1';

/** What the device remembers of the pacer. */
export interface PacerKept {
  /** Whether the switch was on. */
  readonly on: boolean;
  /** The box's text, always one `pacerChoice` makes a pacer from. */
  readonly intensity: string;
}

/** The pacer on a device that has kept none. */
const DEFAULT_PACER: PacerKept = { on: false, intensity: String(DEFAULT_PACER_INTENSITY) };

/** Whether a pacer can be made from `intensity`: the rule the ride itself uses. */
function rideable(intensity: string): boolean {
  return pacerChoice(true, intensity).plan !== undefined;
}

/** The pacer this device kept. Never throws; each part that does not read is the default's. */
export function readPacerKept(storage: PreferenceStorage | undefined): PacerKept {
  let raw: unknown;
  try {
    raw = JSON.parse(storage?.getItem(PACER_STORAGE_KEY) ?? 'null') as unknown;
  } catch {
    return DEFAULT_PACER;
  }
  if (typeof raw !== 'object' || raw === null) return DEFAULT_PACER;
  const { on, intensity } = raw as { on?: unknown; intensity?: unknown };
  return {
    on: on === true,
    intensity:
      typeof intensity === 'string' && rideable(intensity) ? intensity : DEFAULT_PACER.intensity,
  };
}

/**
 * Keep it. A number no pacer can be made from is not kept: the last one that
 * could be stays, so a slipped decimal point does not refuse the next visit's
 * *Ride*. `false` when the device refused, as `writeGroupRideKept` answers.
 */
export function writePacerKept(storage: PreferenceStorage | undefined, kept: PacerKept): boolean {
  if (storage === undefined) return false;
  const intensity = rideable(kept.intensity) ? kept.intensity : readPacerKept(storage).intensity;
  try {
    storage.setItem(PACER_STORAGE_KEY, JSON.stringify({ on: kept.on, intensity }));
    return true;
  } catch {
    return false;
  }
}

/**
 * Which of the two the chooser opens with. One or the other, never both: a
 * device can hold both on, because a pacer switched on while the group was not
 * offered leaves the group's setting alone (#3369). Then it is the group where
 * it is offered, and the pacer where it is not.
 */
export function companyKept(
  pacerOn: boolean,
  groupOn: boolean,
  groupOffered: boolean,
): 'pacer' | 'group' | undefined {
  if (groupOn && (groupOffered || !pacerOn)) return 'group';
  return pacerOn ? 'pacer' : undefined;
}
