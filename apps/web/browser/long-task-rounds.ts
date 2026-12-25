// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Whether the HUD strip costs a frame, decided over rounds and not over one
 * pair of runs — #4904.
 *
 * `ride-workout.browser.spec.ts` §"what the HUD strip costs a frame" rides a
 * ROUND at a time: a turn with no workout drawn, then a turn with the strip
 * ticking, and counts the long tasks (over 50 ms) that began in each.
 *
 * ⚠️ **It compared two single rides of twenty seconds until #4904**, and read
 * 0 against 0 on nearly every runner. So one stall of the runner, 51 ms long
 * and in the strip's ride by chance, was 1 against 0 and took a pull request
 * that touched nothing here out of the merge queue (run 51863431743).
 *
 * What tells the two apart is that the strip's work comes back: it draws once
 * a second, so what it costs is in round after round. A stall is in one. So a
 * round is counted once however many long tasks it holds, and the strip costs
 * a frame when it is the worse half of
 *
 * - at least {@link ROUNDS_THAT_RECUR} rounds, and
 * - more rounds than the ride without it is, which is what keeps a runner that
 *   stalls all the time from being read as the strip.
 *
 * ⚠️ One stall cannot be in two of the strip's turns: a turn of the other ride
 * is always between them. ⚠️ What this cannot see is a cost that falls in only
 * one round of the ride, which is a stall as far as anything here can tell.
 */

/** The long tasks that began in one round's two turns. */
export interface LongTaskRound {
  /** With no workout drawn. */
  readonly control: number;
  /** With the strip ticking. */
  readonly strip: number;
}

/** The fewest rounds a cost must be in to be the strip's: **2**, one more than a stall can reach. */
export const ROUNDS_THAT_RECUR = 2;

/** How many rounds each ride was the worse half of. */
export function worseRounds(rounds: readonly LongTaskRound[]): LongTaskRound {
  return {
    control: rounds.filter((round) => round.control > round.strip).length,
    strip: rounds.filter((round) => round.strip > round.control).length,
  };
}

/** Whether the strip's long tasks recur, and in more rounds than the other ride's do. */
export function stripCostsAFrame(rounds: readonly LongTaskRound[]): boolean {
  if (rounds.length < ROUNDS_THAT_RECUR) {
    throw new RangeError(`no cost can recur in ${String(rounds.length)} round(s)`);
  }
  const { control, strip } = worseRounds(rounds);
  return strip >= ROUNDS_THAT_RECUR && strip > control;
}
