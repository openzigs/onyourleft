// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Test support for #3309: **the pass marks, held in `pnpm run test`**. Each
 * `marks.<course>.test.ts` calls {@link holdMarksOn} for its course, so the
 * three courses run in parallel; each rider with a mark there is ridden
 * exactly as the command rides it (`main.ts` §`runHarness`), and its last
 * case goes red when a mark is broken.
 *
 * **A ride is ridden a part at a time** (#3502): {@link PART_SECONDS} of ride
 * time a case, carried from one case to the next, because a ride at the
 * game's tick with the drawing costs about five times what the rules alone
 * at a quarter of a second did, and one case a ride ran past a case's time
 * under the nightly coverage run. A part past the ride's finish costs nothing.
 *
 * **A ride written red is held red** (`marks.ts` §`WRITTEN_RED`): it goes red
 * here the day it holds, so the pull request that fixes it takes its entry
 * off and makes it a gate, rather than leaving it awaiting for good.
 */

import { describe, expect, it } from 'vitest';

import { HARNESS_COURSES } from './courses';
import { markLine } from './main';
import { belowGate, marksFor, markRide, type CourseName } from './marks';
import { HARNESS_TICK_SECONDS, recordOf, rideOn, startRide, type RideInProgress } from './ride';
import { SCRIPTED_RIDERS } from './riders';
import { scoreRide } from './score';

/**
 * How much ride time one case rides, seconds: **two minutes**, under a second
 * of a case under coverage on a laptop at the deepest line's cost.
 */
export const PART_SECONDS = 120;

/** One case for each part of each marked rider's ride on `course`, then one holding every mark it has there. */
export function holdMarksOn(course: CourseName): void {
  const fixture = HARNESS_COURSES.find((each) => each.name === course);
  if (fixture === undefined) throw new Error('no such course');
  const marked = SCRIPTED_RIDERS.filter((rider) => marksFor(rider, course).length > 0);
  // Every part up to the ride's cut, `ride.ts` §`MOST_PLAN_TIMES` the plan's time.
  const cut = startRide({ rider: 'steady', course: fixture }).mostTicks * HARNESS_TICK_SECONDS;
  const parts = Array.from(
    { length: Math.ceil(cut / PART_SECONDS) },
    (_, index) => (index + 1) * PART_SECONDS,
  );
  describe.each(marked)(`the pass marks on the ${course} course: %s`, (rider) => {
    let ride: RideInProgress | undefined;
    const riding = (): RideInProgress => (ride ??= startRide({ rider, course: fixture }));

    it.each(parts)('rides to %i s', (until) => {
      rideOn(riding(), until);
      expect(riding().step).toBeGreaterThan(0);
    });

    it('holds every mark it has, and every ride written red is still below', () => {
      const going = riding();
      rideOn(going, Number.POSITIVE_INFINITY);
      const results = markRide(rider, course, scoreRide(recordOf(going)));
      expect(results.length).toBeGreaterThan(0);
      // The lines the command prints, so a red case says which mark and why.
      expect(results.filter(belowGate).map(markLine)).toEqual([]);
      expect(
        results
          .filter((each) => each.awaits !== null && each.passed)
          .map((each) => `${markLine(each)}: it holds, so take it off WRITTEN_RED`),
      ).toEqual([]);
    });
  });
}
