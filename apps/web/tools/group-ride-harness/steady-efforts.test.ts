// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #3498, the owner's ride of 2026-11-29: in 47 minutes the rider never had
 * the front, and was flipped `off-the-front` and back dozens of times. A
 * steady 180 W and a steady 200 W, never pressing, ride 15 minutes of level
 * road with seven bots on the harness's seed, at the game's tick and with its
 * drawing (`ride.ts`): each has the front, holds it for the pull with no bot
 * past them, and is never `off-the-front`. The `breaks-away` rider really
 * goes up the road, and is re-seated once.
 *
 * Each ride is ridden a part at a time, as `marked-rides-testing.ts` rides
 * the pass marks, so no case runs long under the coverage run.
 */

import { describe, expect, it } from 'vitest';

import { courseOf } from '@onyourleft/domain/group-ride-testing';
import { ROTATION_RIDER_PULL_MS } from '@onyourleft/domain';

import type { HarnessCourse } from './courses';
import { PART_SECONDS } from './marked-rides-testing';
import { HARNESS_TARGET_KMH, recordOf, rideOn, startRide, type RideInProgress } from './ride';
import type { ScriptedRider } from './riders';
import { scoreRide } from './score';

/** Level road for 15 minutes at the harness's 30 km/h: 7.5 km. */
const FIFTEEN_MINUTES: HarnessCourse = {
  name: 'flat',
  profile: courseOf([[(HARNESS_TARGET_KMH / 3.6) * 15 * 60, 0]]),
};

/** The parts of a ride, a case each, up to twice the plan's 15 minutes. */
const PARTS = Array.from(
  { length: Math.ceil((2 * 15 * 60) / PART_SECONDS) },
  (_, index) => (index + 1) * PART_SECONDS,
);

/** A ride of `rider` over the 15 minutes, ridden in parts by `it.each(PARTS)`, then read whole. */
function ridden(rider: ScriptedRider): () => ReturnType<typeof scoreRide> {
  let ride: RideInProgress | undefined;
  const riding = (): RideInProgress => (ride ??= startRide({ rider, course: FIFTEEN_MINUTES }));
  it.each(PARTS)('rides to %i s', (until) => {
    rideOn(riding(), until);
    expect(riding().step).toBeGreaterThan(0);
  });
  return () => {
    const going = riding();
    rideOn(going, Number.POSITIVE_INFINITY);
    return scoreRide(recordOf(going));
  };
}

describe.each(['effort-180', 'effort-200'] as const)(
  'a steady effort that never presses, 15 minutes on the level — #3498: %s',
  (rider) => {
    const score = ridden(rider);

    it('has the front, and holds it for the pull with no bot past them, and is never off the front', () => {
      const scored = score();
      expect(scored.finished).toBe(true);
      expect(scored.riderPulls).toBeGreaterThanOrEqual(1);
      expect(scored.riderLongestPullSeconds).toBeGreaterThanOrEqual(ROTATION_RIDER_PULL_MS / 1_000);
      expect(scored.passesThrough).toBe(0);
      expect(scored.offFrontSeconds).toBe(0);
      expect(scored.offFrontSpells).toBe(0);
      expect(scored.roleFlipsPerMinute).toBe(0);
      // Nobody passed over for the front: every bot new to it was on the old front's wheel.
      expect(scored.turnsOutOfOrder).toBe(0);
    });
  },
);

describe('a rider who really rides off the front — #3498', () => {
  const score = ridden('breaks-away');

  it('is off the front once, re-seated once, and never flickered', () => {
    const scored = score();
    expect(scored.offFrontSpells).toBe(1);
    expect(scored.offFrontSeconds).toBeGreaterThan(20);
    expect(scored.roleFlipsPerMinute).toBe(0);
  });
});
