// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The sentence the Ride screen shows on a saved workout a sync changed, and
 * the number in it. Which workouts those are is `changed-by-sync.ts`.
 */

import { targetWattsOf, type Watts, type Workout } from '@onyourleft/domain';

import { hardestShare } from './library';

/**
 * The hardest target the trainer is sent for `workout`, in watts at
 * `thresholdPower` — the player's own rounding — or `undefined` for a workout
 * with no target. `trainerMinimum` is the least the connected trainer says
 * it accepts: a target under it is written AS that minimum
 * (`workout/session.ts` §`write-target`, #1297), so the number here is the
 * minimum then, and never reads lower than what is sent.
 */
export function hardestTargetWatts(
  workout: Workout,
  thresholdPower: Watts,
  trainerMinimum?: Watts,
): Watts | undefined {
  const share = hardestShare(workout);
  if (share === undefined) return undefined;
  const asked = targetWattsOf(thresholdPower, share);
  return trainerMinimum !== undefined && asked < trainerMinimum ? trainerMinimum : asked;
}

/** The sentence on a marked workout's row, above its *Ride*. */
export function changedBySyncSentence(hardest: Watts | undefined): string {
  return hardest === undefined
    ? 'A sync changed this workout: it now sets no power target.'
    : `A sync changed this workout: its hardest target is now ${String(Math.round(hardest))} W.`;
}
