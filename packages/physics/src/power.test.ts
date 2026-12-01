// SPDX-License-Identifier: Apache-2.0

/**
 * The inputs `powerRequired` and `steadyStateSpeedMetresPerSecond` refuse.
 *
 * Every one of these is individually valid — a `Seconds` of zero is a duration,
 * a power of zero is a power, a power of ten megawatts is a number — and jointly
 * impossible with the rest of the call. They are the paths where returning a
 * plausible-looking number would be worse than throwing, and they are here as
 * their own file because `martin-1998.test.ts` is about the paper and should
 * stay that way.
 *
 * The zero-duration case is the one that matters most. It is a division by zero
 * that produces `Infinity` or `NaN` rather than an exception, and a `NaN` watt
 * figure propagates: every comparison against it is false, so a downstream
 * bounds check passes it, and it surfaces as an absence rather than as an error.
 */

import { describe, expect, it } from 'vitest';

import {
  gradePercent,
  kilograms,
  metresPerSecond,
  seconds,
  type GradePercent,
} from '@onyourleft/domain';

import {
  PhysicsError,
  powerRequired,
  steadyStateSpeedMetresPerSecond,
  withDragArea,
} from './index';

const road = {
  totalMass: kilograms(82),
  grade: gradePercent(0),
  airDensityKilogramsPerCubicMetre: 1.2234,
  coefficients: withDragArea(0.264),
} as const;

describe('powerRequired', () => {
  it('refuses a velocity change over zero seconds rather than dividing by it', () => {
    expect(() =>
      powerRequired({
        ...road,
        groundSpeed: metresPerSecond(10),
        velocityChange: {
          initialSpeed: metresPerSecond(9),
          finalSpeed: metresPerSecond(11),
          duration: seconds(0),
        },
      }),
    ).toThrow(PhysicsError);
  });

  it('treats an absent velocity change as no acceleration, not as an error', () => {
    // The far commoner case, and the one Equation 13 reduces to for a steady
    // speed. If this threw, every steady-state call in the package would.
    const steady = powerRequired({ ...road, groundSpeed: metresPerSecond(10) });
    expect(steady.kineticEnergyWatts).toBe(0);
    expect(Number.isFinite(steady.totalWatts)).toBe(true);
  });

  it('returns a negative total on a descent, which is why it is not a Watts', () => {
    // `packages/domain`'s `watts()` rejects a negative, so a branded return type
    // would throw here — on an entirely ordinary input. Freewheeling down a 6 %
    // hill at 10 m/s takes power out of the rider, not into them.
    const descending = powerRequired({
      ...road,
      grade: gradePercent(-6),
      groundSpeed: metresPerSecond(10),
    });
    expect(descending.totalWatts).toBeLessThan(0);
    expect(descending.potentialEnergyWatts).toBeLessThan(0);
  });
});

describe('steadyStateSpeedMetresPerSecond', () => {
  it('refuses a power of zero or less, where the root is not unique', () => {
    // On a descent the cost curve dips below zero and comes back, so "the speed
    // at which a rider needs 0 W" has two answers and one of them is standing
    // still. That question belongs to `advance`, which integrates rather than
    // solves.
    for (const powerWatts of [0, -50]) {
      expect(() => steadyStateSpeedMetresPerSecond({ ...road, powerWatts })).toThrow(PhysicsError);
    }
    expect(() => steadyStateSpeedMetresPerSecond({ ...road, powerWatts: Number.NaN })).toThrow(
      PhysicsError,
    );
  });

  it('refuses a power no speed below the search ceiling could absorb', () => {
    // The bracket search doubles until the cost exceeds the target, and it has
    // to stop somewhere: without the ceiling this is an infinite loop rather
    // than an error, which is the worst of the three possible outcomes.
    expect(() => steadyStateSpeedMetresPerSecond({ ...road, powerWatts: 1e12 })).toThrow(
      PhysicsError,
    );

    // #164: and the ceiling it names is the one it actually tried. The bracket
    // used to double 1, 2, 4 … 128, 256 and refuse once `high` passed 200, so
    // the real limit was 128 while the message said 200. A target that needs a
    // speed between those two therefore threw a sentence that was not true of
    // it. Both halves are asserted, because correcting only the message would
    // have satisfied the first and left the search short.
    const beyondTheOldLimit = steadyStateSpeedMetresPerSecond({ ...road, powerWatts: 600_000 });
    expect(beyondTheOldLimit).toBeGreaterThan(128);
    expect(beyondTheOldLimit).toBeLessThan(200);
    expect(() => steadyStateSpeedMetresPerSecond({ ...road, powerWatts: 1e12 })).toThrow(
      /no speed below 200 m\/s/,
    );
  });

  it('answers what bisecting on powerRequired answers, to the bit (#3424)', () => {
    // The solver works the terms that do not depend on the speed out once. It
    // must still be the inverse of `powerRequired`, exactly: the group plan and
    // a replay of a kept ride read its answers as they are. So this is the
    // search as it was written over `powerRequired`, and every answer is held
    // to it with `toBe`. A drift in any term, or a reordered sum, is a
    // different last bit somewhere in the sweep.
    const byPowerRequired = (input: Parameters<typeof steadyStateSpeedMetresPerSecond>[0]) => {
      const costAt = (speed: number): number =>
        powerRequired({
          groundSpeed: metresPerSecond(speed),
          headwindMetresPerSecond: input.headwindMetresPerSecond,
          totalMass: input.totalMass,
          grade: input.grade,
          airDensityKilogramsPerCubicMetre: input.airDensityKilogramsPerCubicMetre,
          coefficients: input.coefficients,
        }).totalWatts;
      let low = 0;
      let high = 1;
      if (!(input.powerWatts > 0)) throw new PhysicsError('not strictly positive');
      while (costAt(high) < input.powerWatts) {
        if (high >= 200) throw new PhysicsError('no speed below 200 m/s');
        high = Math.min(high * 2, 200);
      }
      for (let step = 0; step < 80; step += 1) {
        const middle = (low + high) / 2;
        if (costAt(middle) < input.powerWatts) low = middle;
        else high = middle;
      }
      return (low + high) / 2;
    };
    const roads = [
      road,
      { ...road, coefficients: undefined },
      { ...road, totalMass: kilograms(63.7), airDensityKilogramsPerCubicMetre: 1.1 },
      {
        ...road,
        coefficients: { ...withDragArea(0.31), bearingFrictionConstantNewtons: 0.3 },
        headwindMetresPerSecond: 3.3,
      },
      { ...road, headwindMetresPerSecond: -4.1 },
      {
        ...road,
        coefficients: {
          ...withDragArea(0.28),
          drivetrainLossFraction: 0.05,
          rollingResistanceCoefficient: 0.0061,
        },
      },
    ];
    let compared = 0;
    for (const each of roads) {
      for (const grade of [-12, -6.35, -2, -0.05, 0, 0.7, 3.141, 8, 15.5]) {
        for (const powerWatts of [1, 37.5, 99.9, 180, 263.25, 412, 525, 1_100]) {
          const input = { ...each, grade: gradePercent(grade), powerWatts };
          expect(steadyStateSpeedMetresPerSecond(input)).toBe(byPowerRequired(input));
          compared += 1;
        }
      }
    }
    expect(compared).toBe(roads.length * 9 * 8);

    // Off the sweep: what neither can answer is refused by both, and what is
    // not a number is answered alike, compared with `Object.is`.
    const outcome = (solve: () => number): unknown => {
      try {
        return solve();
      } catch (error) {
        return error instanceof PhysicsError ? 'refused' : error;
      }
    };
    for (const odd of [
      { grade: Number.NaN, powerWatts: 250 },
      { grade: 3, powerWatts: Number.POSITIVE_INFINITY },
      { grade: 0, powerWatts: 1e12 },
      { grade: 0, powerWatts: -5 },
      { grade: Number.NEGATIVE_INFINITY, powerWatts: 250 },
    ]) {
      // Past `gradePercent`'s own check, as an unchecked caller would hand it in.
      const input = { ...road, grade: odd.grade as GradePercent, powerWatts: odd.powerWatts };
      expect(
        Object.is(
          outcome(() => steadyStateSpeedMetresPerSecond(input)),
          outcome(() => byPowerRequired(input)),
        ),
      ).toBe(true);
    }
    expect(outcome(() => steadyStateSpeedMetresPerSecond({ ...road, powerWatts: 1e12 }))).toBe(
      'refused',
    );
  });

  it('solves a power that sits exactly on the first bracket, without doubling', () => {
    // The loop's other edge: a target so small that `costAt(1)` already exceeds
    // it, so the bracket is never widened. A guard written as `while` rather
    // than `do…while` is the difference between this working and it returning
    // the ceiling.
    const crawling = steadyStateSpeedMetresPerSecond({ ...road, powerWatts: 1 });
    expect(crawling).toBeGreaterThan(0);
    expect(crawling).toBeLessThan(1);
  });
});
