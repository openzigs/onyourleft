// SPDX-License-Identifier: Apache-2.0

/**
 * A threshold starting point from the rider's own recent rides — #3680,
 * under the epic #3675.
 *
 * **0.95 of the rider's best 20 minutes in the last six weeks**, with the ride
 * it came from. It is **offered, never applied**: a screen shows it (#3683),
 * and a threshold test can be sized from it (#3678's `fromHistory`). Nothing
 * here writes a threshold.
 *
 * ## Why this rule, and what it cannot say
 *
 * It is the 20-minute test's own arithmetic (`threshold-estimate.ts`), read
 * from {@link THRESHOLD_TEST_RULES} so the two cannot disagree, applied to
 * whatever the rider rode. That is its weakness: it only moves when the rider
 * rode a near-maximal 20 minutes. An easy month gives a number that is too
 * low. So the result is a **floor with a condition** — worded "if that was
 * close to all you had" — and a starting point, not an estimate.
 *
 * `critical-power.ts` §`fitCriticalPower` is **not** used. It refuses with
 * fewer than three efforts between 2 and 20 minutes, and most riders' recent
 * rides do not hold three near-maximal efforts: a refusal most of the time is
 * not a feature.
 *
 * ## A gap is never zero
 *
 * Each ride's best 20 minutes comes from `power-duration.ts` §`bestMeanPower`
 * (the caller's job, {@link RideBest}), whose gap rule is that a window not
 * wholly covered by real samples yields no effort. A ride with a dropout in
 * every 20 minutes has no best, not a low one.
 *
 * ## Naming
 *
 * A **starting point** for **threshold power** (ADR 0048 D-12). It uses none
 * of the load-metric marks (`docs/agents/scope-and-ip.md` §6).
 */

import { watts, type UnixSeconds, type Watts } from '../quantities';

import { THRESHOLD_TEST_RULES } from './threshold-estimate';

/** How far back the rides are read: six weeks. */
export const HISTORY_WINDOW_DAYS = 42;

/** The window each ride's best average is over: the 20-minute test's, 1200 s. */
export const HISTORY_WINDOW_SECONDS = THRESHOLD_TEST_RULES['twenty-minute'].windowSeconds;

/** The share of that best the starting point is: the 20-minute test's, 0.95. */
export const HISTORY_MULTIPLIER = THRESHOLD_TEST_RULES['twenty-minute'].multiplier;

const SECONDS_PER_DAY = 86_400;

/** One ride, as the starting point reads it. */
export interface RideBest {
  readonly activityId: string;
  /** When the ride started. */
  readonly startedAt: UnixSeconds;
  /** `bestMeanPower(power, 1200)` of that ride; undefined when it has no covered 20 minutes. */
  readonly bestTwentyMinutes: Watts | undefined;
}

export type HistoryThreshold =
  | {
      readonly kind: 'starting-point';
      /** `round(basis × 0.95)`, in whole watts. */
      readonly thresholdPower: Watts;
      /** The best 20 minutes. */
      readonly basis: Watts;
      /** The ride it came from. */
      readonly activityId: string;
      readonly startedAt: UnixSeconds;
      /** Rides in the window with any 20-minute best. */
      readonly ridesRead: number;
    }
  | {
      readonly kind: 'refused';
      readonly why: 'no-rides' | 'no-twenty-minutes';
      readonly reason: string;
    };

/**
 * The starting point from `rides`, as of `now`.
 *
 * Only rides with `now − 42 days <= startedAt <= now` count. The best
 * `bestTwentyMinutes` among them wins, and on a tie the more recent ride. A
 * best that is not a finite number above zero counts as none: 0 W is not a
 * starting point. Total: it never throws.
 */
export function historyThreshold(rides: readonly RideBest[], now: UnixSeconds): HistoryThreshold {
  const from = now - HISTORY_WINDOW_DAYS * SECONDS_PER_DAY;
  const inWindow = rides.filter((ride) => ride.startedAt >= from && ride.startedAt <= now);
  if (inWindow.length === 0) {
    return {
      kind: 'refused',
      why: 'no-rides',
      reason: 'There are no rides in the window to work from.',
    };
  }

  let best: (RideBest & { readonly bestTwentyMinutes: Watts }) | undefined;
  let read = 0;
  for (const ride of inWindow) {
    const power = ride.bestTwentyMinutes;
    if (power === undefined || !Number.isFinite(power) || power <= 0) {
      continue;
    }
    read += 1;
    if (
      best === undefined ||
      power > best.bestTwentyMinutes ||
      (power === best.bestTwentyMinutes && ride.startedAt > best.startedAt)
    ) {
      best = { ...ride, bestTwentyMinutes: power };
    }
  }
  if (best === undefined) {
    return {
      kind: 'refused',
      why: 'no-twenty-minutes',
      reason: 'No ride in the window has 20 minutes of power without a gap.',
    };
  }

  return {
    kind: 'starting-point',
    thresholdPower: watts(Math.round(best.bestTwentyMinutes * HISTORY_MULTIPLIER)),
    basis: best.bestTwentyMinutes,
    activityId: best.activityId,
    startedAt: best.startedAt,
    ridesRead: read,
  };
}
