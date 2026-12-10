// SPDX-License-Identifier: Apache-2.0

/**
 * **A route's cells are made once** — #3424, the review of PR #4050. Taking a
 * re-plan's answer on the ride's frame (`groupPlanOf` for the road left) cost
 * about 11 ms on a 40 km route, nearly all of it walking `pacerTerrainAt` over
 * every cell of the whole route, which the ride's start had walked already.
 * This counts that walk through the real module, wrapped, so a plan that makes
 * the cells again for a route it has seen is a red test. Its own file: the
 * wrap counts every caller in the file.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { metresPerSecond, type MetresPerSecond } from '../quantities';
import { courseOf, FLAT_COURSE, HILLY_COURSE } from './fixtures/courses';
import { groupPlanOf, planGroupRide, solveGroupPlan, type GroupSpeedModel } from './plan';

/** How many times the terrain rule was asked, by any caller in this file. */
const walked = vi.hoisted(() => ({ count: 0 }));

vi.mock('../pacer/terrain-rule', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../pacer/terrain-rule')>();
  return {
    ...actual,
    pacerTerrainAt: (...args: Parameters<typeof actual.pacerTerrainAt>) => {
      walked.count += 1;
      return actual.pacerTerrainAt(...args);
    },
  };
});

/** A speed model of the shape physics' is: the Martin balance at 75 kg, bisected. */
const standInSpeed: GroupSpeedModel = (powerWatts, gradePercent) => {
  const rise = gradePercent / 100;
  const resisting = 75 * 9.81 * (0.005 + rise);
  const cost = (speed: number): number => speed * resisting + 0.5 * 1.2 * 0.3 * speed ** 3;
  let low = 0;
  let high = 60;
  for (let step = 0; step < 70; step += 1) {
    const middle = (low + high) / 2;
    if (cost(middle) < powerWatts) low = middle;
    else high = middle;
  }
  return (low + high) / 2;
};

const kmh = (value: number): MetresPerSecond => metresPerSecond(value / 3.6);

beforeEach(() => {
  walked.count = 0;
});

describe('a route’s cells, made once a route — #3424, the review of PR #4050', () => {
  it('walks the route once for its first plan, and never again for a plan of the road left on it', () => {
    const hilly = courseOf(HILLY_COURSE);
    const first = planGroupRide({ course: hilly, targetSpeed: kmh(28), frontSpeed: standInSpeed });
    if ('error' in first) throw first.error;
    const once = walked.count;
    expect(once).toBeGreaterThan(100);
    // A re-plan's solve, and its answer taken, as a press does mid-ride: no walk.
    const input = {
      course: hilly,
      targetSpeed: kmh(29),
      frontSpeed: standInSpeed,
      fromOdometer: 4_000,
    };
    const solution = solveGroupPlan(input);
    if ('error' in solution) throw solution.error;
    const plan = groupPlanOf(input, solution);
    expect(plan.plannedSecondsAt(4_000)).toBe(0);
    expect(walked.count).toBe(once);
  });

  it('walks another route of its own, even one drawn the same', () => {
    const flat = courseOf(FLAT_COURSE);
    const again = courseOf(FLAT_COURSE);
    expect(again).not.toBe(flat);
    planGroupRide({ course: flat, targetSpeed: kmh(30), frontSpeed: standInSpeed });
    const once = walked.count;
    expect(once).toBeGreaterThan(0);
    planGroupRide({ course: again, targetSpeed: kmh(30), frontSpeed: standInSpeed });
    expect(walked.count).toBe(2 * once);
  });
});
