// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * `GamePort.rideStreak` as `main.tsx` §`buildGamePort` supplies it — #2388.
 *
 * Over the REAL store, through the #28 harness: rides are written on one
 * connection and the streak read through the function `main.tsx` hands
 * `GameView`, on another. Another athlete's rides sit in the weeks either side
 * of the local rider's (CLAUDE.md §6, cross-athlete exposure): a read that
 * dropped the owner would count them into the streak.
 */

import { unixSeconds } from '@onyourleft/domain';
import { activityId } from '@onyourleft/store';
import {
  ATHLETE_B,
  createStoreHarness,
  rideFor,
  seedAthletes,
  type StoreHarness,
} from '@onyourleft/store/testing';
import { afterEach, describe, expect, it } from 'vitest';

import { ensureLocalAthlete, LOCAL_ATHLETE } from '../local-athlete';
import { rideStreakFrom } from './ride-streak';

/** A Friday morning, UTC. */
const NOW = unixSeconds(1_800_000_000);
const WEEK = 7 * 86_400;

let harness: StoreHarness | undefined;

afterEach(async () => {
  await harness?.destroy();
  harness = undefined;
});

describe('rideStreakFrom — #2388', () => {
  it('counts the weeks in a row the local rider has rides in, and only theirs', async () => {
    harness = createStoreHarness();
    await seedAthletes(harness);
    const weeks = await harness.roundTrip(
      async (store) => {
        await ensureLocalAthlete(store, NOW);
        // The local rider: this week and the two before it.
        for (const back of [0, 1, 2]) {
          await store.putActivity(
            rideFor(LOCAL_ATHLETE, {
              id: activityId(`local-${String(back)}`),
              startedAt: unixSeconds(NOW - back * WEEK - 3600),
              startedAtTimeZone: 'UTC',
            }),
          );
        }
        // Another athlete: the three weeks before that, which would join the run.
        for (const back of [3, 4, 5]) {
          await store.putActivity(
            rideFor(ATHLETE_B, {
              id: activityId(`other-${String(back)}`),
              startedAt: unixSeconds(NOW - back * WEEK - 3600),
              startedAtTimeZone: 'UTC',
            }),
          );
        }
      },
      async (store) => rideStreakFrom(store, () => NOW)(),
    );

    expect(weeks).toBe(3);
  });

  it('is nought with no rides on this device', async () => {
    harness = createStoreHarness();
    const weeks = await harness.roundTrip(
      async (store) => {
        await ensureLocalAthlete(store, NOW);
      },
      async (store) => rideStreakFrom(store, () => NOW)(),
    );

    expect(weeks).toBe(0);
  });
});
