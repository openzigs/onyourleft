// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The rider's current riding streak, for a ride notice — #2388
 * (`hud/ride-notice.ts`): the weeks in a row this device has rides in, as Home
 * counts them (`progress/progress.ts` §`deriveProgress`, #947).
 *
 * `main.tsx` §`buildGamePort` hands this to `GameView` as
 * `GamePort.rideStreak`. A module of its own for `own-threshold.ts`'s reason:
 * an optional member of a port declared in `GameView.tsx` is one `WIRE003`
 * does not look at, so `ride-streak.test.ts` reads it through a real store and
 * `main.tsx` not importing it is a red `check:wiring` (WIRE001).
 *
 * ⚠️ **The local athlete's rides, and only theirs** — the athlete is not a
 * parameter. ⚠️ **Read from this device only**: nothing here asks an instance.
 *
 * ⚠️ **A bounded read, so a lower bound**: the newest {@link STREAK_READ_LIMIT}
 * recordings. A current streak is about now, so the newest rides are the ones
 * that decide it; a rider with more rides than that in an unbroken run is told
 * a streak no longer than those rides reach, never a longer one.
 */

import { unixSeconds, type UnixSeconds } from '@onyourleft/domain';
import type { ActivityStore } from '@onyourleft/store';

import { LOCAL_ATHLETE } from '../local-athlete';
import { deriveProgress } from '../progress/progress';

/** The most recordings read for the streak. Chosen: years of weekly riding. */
export const STREAK_READ_LIMIT = 400;

/** `GamePort.rideStreak` over a store: the current streak, in weeks, as of `now`. */
export function rideStreakFrom(
  store: Pick<ActivityStore, 'listActivitySummaries'>,
  now: () => UnixSeconds = () => unixSeconds(Math.floor(Date.now() / 1000)),
): () => Promise<number> {
  return async () => {
    const summaries = await store.listActivitySummaries(LOCAL_ATHLETE, {
      orderBy: 'startedAt',
      direction: 'descending',
      limit: STREAK_READ_LIMIT,
    });
    return deriveProgress(summaries, now()).streak.current;
  };
}
