// SPDX-License-Identifier: Apache-2.0

/**
 * The group plan — #3298. Each `describe` is one of the issue's acceptance
 * criteria. The group is ridden headless: a fixed tick, the front's power from
 * the plan, its speed from a stand-in speed model, its odometer moved by it.
 * `packages/physics/src/group-plan.test.ts` rides the same plan on physics'
 * own steady-state solver.
 */

import { describe, expect, it } from 'vitest';

import * as domain from '../index';
import { metresPerSecond, watts, type MetresPerSecond } from '../quantities';
import { gradeAt, type RouteProfile } from '../route/profile';
import { GroupRideError } from './errors';
import {
  courseOf,
  FLAT_COURSE,
  HILLY_COURSE,
  stretchBounds,
  type Stretch,
} from './fixtures/courses';
import planSource from './plan.ts?raw';
import errorsSource from './errors.ts?raw';
import {
  GROUP_LEDGER_START,
  GROUP_MAKEUP_BAND,
  GROUP_MAKEUP_FULL_SECONDS,
  GROUP_MAKEUP_GRADE_PERCENT,
  GROUP_PLAN_LEAST_BASE_WATTS,
  groupGradeFactor,
  groupPlanOf,
  planGroupRide,
  solveGroupPlan,
  stepGroupLedger,
  type GroupLedger,
  type GroupPlan,
  type GroupPlanRefusal,
  type GroupPlanSolution,
  type GroupSpeedModel,
} from './plan';

/**
 * A stand-in for physics' steady-state solver: the Martin balance at a fixed
 * 75 kg with the slope taken through `sqrt` only, bisected in a fixed count.
 * Not physics' numbers; a speed model of the same shape.
 */
const standInSpeed: GroupSpeedModel = (powerWatts, gradePercent) => {
  const rise = gradePercent / 100;
  const hypotenuse = Math.sqrt(1 + rise * rise);
  const resisting = 75 * 9.81 * (0.005 / hypotenuse + rise / hypotenuse);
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
const TARGET = kmh(30);
const TICK_SECONDS = 0.5;

function planned(course: RouteProfile, target = TARGET, capacityWatts?: number): GroupPlan {
  const result = planGroupRide({
    course,
    targetSpeed: target,
    frontSpeed: standInSpeed,
    capacityWatts,
  });
  if ('error' in result) throw result.error;
  return result;
}

function refused(course: RouteProfile, target: MetresPerSecond): GroupRideError {
  const result = planGroupRide({ course, targetSpeed: target, frontSpeed: standInSpeed });
  expect('error' in result).toBe(true);
  return (result as GroupPlanRefusal).error;
}

interface RideOptions {
  /** Ride with the ledger always on the plan, so its correction is nought: the plan alone. */
  readonly onPlan?: boolean;
  /** A multiplier on the group's speed at an odometer: drift the plan does not know of. */
  readonly slow?: (odometer: number) => number;
  /** Stop the group this many seconds, booked as paused, at the first tick at or past `pauseAt`. */
  readonly pauseAt?: number;
  readonly pauseSeconds?: number;
}

interface Ridden {
  /** Wall time to the finish, seconds, waiting included. */
  readonly seconds: number;
  /** The front's power on every moving tick. */
  readonly powers: readonly number[];
  readonly odometers: readonly number[];
  /** What the ledger lifted or eased by, as a share of the base power, on every moving tick. */
  readonly corrections: readonly number[];
}

/** Ride the group over `course` on `plan`, a tick at a time. */
function ride(plan: GroupPlan, course: RouteProfile, options: RideOptions = {}): Ridden {
  const total = course.totalDistance as number;
  const base = plan.basePower as number;
  let odometer = 0;
  let seconds = 0;
  let ledger: GroupLedger = GROUP_LEDGER_START;
  let paused = options.pauseAt === undefined;
  const powers: number[] = [];
  const odometers: number[] = [];
  const corrections: number[] = [];
  for (;;) {
    if (!paused && odometer >= (options.pauseAt as number)) {
      paused = true;
      for (let waited = 0; waited < (options.pauseSeconds ?? 0); waited += TICK_SECONDS) {
        ledger = stepGroupLedger(ledger, TICK_SECONDS, true);
        seconds += TICK_SECONDS;
      }
    }
    const read: GroupLedger = options.onPlan
      ? { ridingSeconds: plan.plannedSecondsAt(odometer) }
      : ledger;
    const power = plan.powerAt(odometer, read) as number;
    const onPlan = plan.powerAt(odometer, { ridingSeconds: plan.plannedSecondsAt(odometer) });
    powers.push(power);
    odometers.push(odometer);
    corrections.push((power - (onPlan as number)) / base);
    const speed = standInSpeed(power, gradeAt(course, odometer)) * (options.slow?.(odometer) ?? 1);
    if (odometer + speed * TICK_SECONDS >= total) {
      return { seconds: seconds + (total - odometer) / speed, powers, odometers, corrections };
    }
    odometer += speed * TICK_SECONDS;
    seconds += TICK_SECONDS;
    ledger = stepGroupLedger(ledger, TICK_SECONDS, false);
  }
}

const goalOf = (course: RouteProfile, target = TARGET): number =>
  (course.totalDistance as number) / target;

/** The odometers every `step` metres strictly inside the stretch at `index` of `stretches`, `margin` in from each end. */
function inside(stretches: readonly Stretch[], index: number, margin = 250, step = 50): number[] {
  const [start, end] = stretchBounds(stretches)[index] as readonly [number, number];
  const at: number[] = [];
  for (let along = start + margin; along <= end - margin; along += step) at.push(along);
  return at;
}

const flat = courseOf(FLAT_COURSE);
const hilly = courseOf(HILLY_COURSE);

describe('on a flat course the average is the target', () => {
  it('rides the 10 km in distance ÷ target, within 0.5 %', () => {
    const plan = planned(flat);
    expect(plan.plannedSecondsAt(10_000)).toBeCloseTo(goalOf(flat), 6);
    const { seconds } = ride(plan, flat, { onPlan: true });
    expect(Math.abs(seconds - goalOf(flat)) / goalOf(flat)).toBeLessThan(0.005);
  });

  it('holds the target speed itself on a level road', () => {
    expect(planned(flat).speedNowAt(5_000) as number).toBeCloseTo(TARGET, 6);
  });
});

describe('on a hilly course the average is the target, faster on the flats and slower up the climb', () => {
  const plan = planned(hilly);

  it('rides the course in distance ÷ target, within 0.5 %', () => {
    const { seconds } = ride(plan, hilly, { onPlan: true });
    expect(Math.abs(seconds - goalOf(hilly)) / goalOf(hilly)).toBeLessThan(0.005);
  });

  it('is above the target on every flat and below it on the climb', () => {
    for (const index of [0, 2, 4]) {
      for (const at of inside(HILLY_COURSE, index)) {
        expect(plan.speedNowAt(at) as number, `flat at ${String(at)} m`).toBeGreaterThan(TARGET);
      }
    }
    for (const at of inside(HILLY_COURSE, 1)) {
      expect(plan.speedNowAt(at) as number, `climb at ${String(at)} m`).toBeLessThan(TARGET);
    }
  });

  it('is not the target held as a flat label: a base power that makes 30 km/h on the flat misses', () => {
    const flatPlan = planned(flat);
    const labelled = ride(
      {
        ...plan,
        powerAt: (odometer) =>
          watts((flatPlan.basePower as number) * groupGradeFactor(gradeAt(hilly, odometer))),
      },
      hilly,
    );
    expect(Math.abs(labelled.seconds - goalOf(hilly)) / goalOf(hilly)).toBeGreaterThan(0.005);
  });
});

describe('steadier on the climb: the front lifts no more than +5 %', () => {
  const plan = planned(hilly);
  const base = plan.basePower as number;

  it('stays at or under 1.05 × base on the +8 % section, on the plan and however late the group is', () => {
    for (const at of inside(HILLY_COURSE, 1, 30, 10)) {
      for (const ridingSeconds of [plan.plannedSecondsAt(at), plan.plannedSecondsAt(at) + 1_000]) {
        expect(plan.powerAt(at, { ridingSeconds }) as number).toBeLessThanOrEqual(
          base * 1.05 + 1e-9,
        );
      }
    }
  });

  it('does lift on the climb, to the cap at 8 %', () => {
    const at = 3_750;
    expect(plan.powerAt(at, { ridingSeconds: plan.plannedSecondsAt(at) }) as number).toBeCloseTo(
      base * 1.05,
      6,
    );
  });

  it('caps the uphill lift lower than the solo pacer’s, which is +10 % at 8 %', () => {
    expect(groupGradeFactor(8)).toBeCloseTo(1.05, 12);
    expect(groupGradeFactor(16)).toBeCloseTo(1.05, 12);
    expect(groupGradeFactor(4)).toBeCloseTo(1.025, 12);
    expect(domain.pacingFactor(8)).toBeCloseTo(1.1, 12);
    // Downhill it is the pacer's own rule.
    expect(groupGradeFactor(-3)).toBe(domain.pacingFactor(-3));
    expect(groupGradeFactor(Number.NaN)).toBe(1);
  });

  it('eases in the last 300 m before the climb and holds at least the flat effort over the top', () => {
    const onPlan = (at: number): number =>
      plan.powerAt(at, { ridingSeconds: plan.plannedSecondsAt(at) });
    expect(onPlan(2_850)).toBeCloseTo(base * 0.95, 6);
    expect(onPlan(1_500)).toBeCloseTo(base, 6);
    // 100 m past the crest, on the level: held at the flat effort, never eased.
    expect(onPlan(4_600)).toBeGreaterThanOrEqual(base - 1e-9);
    // 100 m before the descent's end is a descent, not over the top.
    expect(onPlan(6_900)).toBeCloseTo(base * 0.8, 6);
  });

  it('does not sit up at the crest: a gentle road down from the top is ridden at the flat effort for 200 m', () => {
    // −2 % is under a descent's 3 %, so past the crest it is "over the top" and then nothing.
    const crested = planned(
      courseOf([
        [1_000, 0],
        [500, 6],
        [2_000, -2],
      ]),
    );
    const at = (odometer: number): number =>
      crested.powerAt(odometer, { ridingSeconds: crested.plannedSecondsAt(odometer) });
    const flatBase = crested.basePower as number;
    expect(at(1_600)).toBeCloseTo(flatBase, 6);
    expect(at(1_800)).toBeCloseTo(flatBase * groupGradeFactor(-2), 6);
    expect(groupGradeFactor(-2)).toBeLessThan(1);
  });
});

describe('keeps pedalling downhill', () => {
  const plan = planned(hilly);
  const base = plan.basePower as number;

  it('never drops under −20 % of base, nor to zero, on the −8 % descent, however early the group is', () => {
    for (const at of inside(HILLY_COURSE, 3, 0, 10)) {
      for (const ridingSeconds of [plan.plannedSecondsAt(at), plan.plannedSecondsAt(at) - 1_000]) {
        const power = plan.powerAt(at, { ridingSeconds }) as number;
        expect(power).toBeGreaterThanOrEqual(base * 0.8 - 1e-9);
        expect(power).toBeGreaterThan(0);
      }
    }
  });

  it('solves for a base power of at least the gentlest pace, so the floor is never zero', () => {
    expect(GROUP_PLAN_LEAST_BASE_WATTS).toBe(37.5);
    expect(plan.basePower as number).toBeGreaterThan(GROUP_PLAN_LEAST_BASE_WATTS);
  });
});

describe('waiting is not chased back', () => {
  it('rides identically, sample for sample, after 120 s paused mid-ride as with no pause', () => {
    const plan = planned(hilly);
    const straight = ride(plan, hilly);
    const waited = ride(plan, hilly, { pauseAt: 5_000, pauseSeconds: 120 });
    expect(waited.powers.length).toBe(straight.powers.length);
    expect(waited.powers).toEqual(straight.powers);
    expect(waited.seconds - straight.seconds).toBeCloseTo(120, 6);
  });

  it('books nothing for a paused step and the whole step otherwise', () => {
    const ledger = stepGroupLedger({ ridingSeconds: 12.5 }, 3, true);
    expect(ledger.ridingSeconds).toBe(12.5);
    expect(stepGroupLedger(ledger, 3, false).ridingSeconds).toBe(15.5);
  });
});

describe('the ledger corrects drift inside its band', () => {
  const plan = planned(hilly);
  const slowKilometre = (odometer: number): number =>
    odometer >= 1_000 && odometer < 2_000 ? 0.98 : 1;
  const corrected = ride(plan, hilly, { slow: slowKilometre });
  const uncorrected = ride(plan, hilly, { slow: slowKilometre, onPlan: true });
  const goal = goalOf(hilly);

  it('lifts the power once the group has fallen behind', () => {
    expect(Math.max(...corrected.corrections)).toBeGreaterThan(0.001);
  });

  it('never moves the power by more than ±5 % of base', () => {
    for (const correction of corrected.corrections) {
      expect(Math.abs(correction)).toBeLessThanOrEqual(0.05 + 1e-12);
    }
    const late = planned(hilly);
    const base = late.basePower as number;
    expect(
      late.powerAt(1_500, { ridingSeconds: late.plannedSecondsAt(1_500) + 600 }) as number,
    ).toBeCloseTo(base * 1.05, 6);
    expect(
      late.powerAt(1_500, { ridingSeconds: late.plannedSecondsAt(1_500) - 600 }) as number,
    ).toBeCloseTo(base * 0.95, 6);
  });

  it('finishes within 0.5 % of distance ÷ target, nearer it than with no ledger', () => {
    expect(Math.abs(corrected.seconds - goal) / goal).toBeLessThan(0.005);
    // 2 % slow for a kilometre is about 2.2 s late; the ledger wins back a
    // third or more of it by the line, in proportion, never past its band.
    expect(Math.abs(corrected.seconds - goal)).toBeLessThan(
      Math.abs(uncorrected.seconds - goal) * 0.7,
    );
  });
});

describe('an unreachable target is refused, naming the highest reachable average', () => {
  it('refuses 60 km/h on the hilly course and names the most it can make, and no coordinate', () => {
    const error = refused(hilly, kmh(60));
    expect(error).toBeInstanceOf(GroupRideError);
    expect(error.code).toBe('target-unreachable');
    const most = error.reachableAverageMetresPerSecond as number;
    expect(error.message).toBe(
      `the group cannot average 60.0 km/h on this route; the most it can average here is ` +
        `${(most * 3.6).toFixed(1)} km/h`,
    );
    // The number named is the edge: a little under it plans, a little over it does not.
    expect(
      'error' in
        planGroupRide({
          course: hilly,
          targetSpeed: metresPerSecond(most * 0.999),
          frontSpeed: standInSpeed,
        }),
    ).toBe(false);
    expect(
      'error' in
        planGroupRide({
          course: hilly,
          targetSpeed: metresPerSecond(most * 1.001),
          frontSpeed: standInSpeed,
        }),
    ).toBe(true);
  });

  it('reads the capacity it is given', () => {
    const at525 = refused(hilly, kmh(60)).reachableAverageMetresPerSecond as number;
    const result = planGroupRide({
      course: hilly,
      targetSpeed: kmh(30),
      frontSpeed: standInSpeed,
      capacityWatts: 100,
    });
    expect('error' in result && result.error.code).toBe('target-unreachable');
    expect(
      ('error' in result && result.error.reachableAverageMetresPerSecond) as number,
    ).toBeLessThan(at525);
  });

  it('refuses a target under the gentlest pace, naming the least it can make', () => {
    const error = refused(hilly, kmh(3));
    expect(error.code).toBe('target-too-slow');
    const least = error.reachableAverageMetresPerSecond as number;
    expect(error.message).toBe(
      `the group cannot average as little as 3.0 km/h on this route; the least it can average ` +
        `here is ${(least * 3.6).toFixed(1)} km/h`,
    );
  });
});

describe('what it refuses as input', () => {
  it.each([Number.NaN, 0, -1, Number.POSITIVE_INFINITY])('a target of %s', (target) => {
    expect(() =>
      planGroupRide({
        course: flat,
        targetSpeed: target as MetresPerSecond,
        frontSpeed: standInSpeed,
      }),
    ).toThrow(expect.objectContaining({ code: 'target-out-of-range' }));
  });

  it('a capacity under the gentlest base power', () => {
    expect(() => planned(flat, TARGET, 30)).toThrow(
      expect.objectContaining({ code: 'capacity-out-of-range' }),
    );
  });

  it('a speed model that answers no speed', () => {
    expect(() =>
      planGroupRide({ course: flat, targetSpeed: TARGET, frontSpeed: () => Number.NaN }),
    ).toThrow(expect.objectContaining({ code: 'speed-out-of-range' }));
    expect(() => planGroupRide({ course: flat, targetSpeed: TARGET, frontSpeed: () => 0 })).toThrow(
      expect.objectContaining({ code: 'speed-out-of-range' }),
    );
  });

  it('an odometer that is not a number, and a ledger step that is not a time', () => {
    const plan = planned(flat);
    expect(() => plan.powerAt(Number.NaN, GROUP_LEDGER_START)).toThrow(
      expect.objectContaining({ code: 'odometer-not-finite' }),
    );
    expect(() => stepGroupLedger(GROUP_LEDGER_START, -1, false)).toThrow(
      expect.objectContaining({ code: 'ledger-step-out-of-range' }),
    );
    expect(() => stepGroupLedger(GROUP_LEDGER_START, Number.NaN, true)).toThrow(
      expect.objectContaining({ code: 'ledger-step-out-of-range' }),
    );
  });

  it('clamps an odometer to the route', () => {
    const plan = planned(flat);
    expect(plan.plannedSecondsAt(-50)).toBe(0);
    expect(plan.plannedSecondsAt(12_000)).toBe(plan.plannedSecondsAt(10_000));
  });
});

describe('on a loop the plan is ridden lap after lap — #3369', () => {
  /** The hilly course as a loop: it ends at the height it starts, so its end joins its start. */
  const loop: RouteProfile = { ...hilly, loop: true };
  const plan = planned(loop);
  const lap = loop.totalDistance as number;
  /** Five points of one lap: the first flat, the climb, the middle flat, the descent, the last flat. */
  const points = [1_500, 3_750, 5_000, 6_000, 8_500];

  /** Ride `laps` laps of the loop on the ledger, a tick at a time: each tick's odometer and correction. */
  function rideLaps(laps: number): {
    readonly seconds: number;
    readonly odometers: readonly number[];
    readonly corrections: readonly number[];
  } {
    const base = plan.basePower as number;
    let odometer = 0;
    let seconds = 0;
    let ledger: GroupLedger = GROUP_LEDGER_START;
    const odometers: number[] = [];
    const corrections: number[] = [];
    while (odometer < laps * lap) {
      const power = plan.powerAt(odometer, ledger) as number;
      const onPlan = plan.powerAt(odometer, { ridingSeconds: plan.plannedSecondsAt(odometer) });
      odometers.push(odometer);
      corrections.push((power - (onPlan as number)) / base);
      odometer += standInSpeed(power, gradeAt(loop, odometer)) * TICK_SECONDS;
      seconds += TICK_SECONDS;
      ledger = stepGroupLedger(ledger, TICK_SECONDS, false);
    }
    return { seconds, odometers, corrections };
  }

  it("reads lap 2's speed and power from the road, as lap 1's are", () => {
    const first = points.map((at) => plan.speedNowAt(at) as number);
    const second = points.map((at) => plan.speedNowAt(lap + at) as number);
    // Lap 1 follows the road: slower up the climb, faster down the descent, than on the flats.
    const [flatOne, climb, flatTwo, descent, flatThree] = first as [
      number,
      number,
      number,
      number,
      number,
    ];
    expect(climb).toBeLessThan(flatOne);
    expect(descent).toBeGreaterThan(flatTwo);
    expect(new Set([flatOne, flatTwo, flatThree]).size).toBe(1);
    // Lap 2 rides the same road at the same speeds, and so does lap 7.
    expect(second).toStrictEqual(first);
    expect(points.map((at) => plan.speedNowAt(6 * lap + at) as number)).toStrictEqual(first);
    for (const at of points) {
      const onPlan = (odometer: number): number =>
        plan.powerAt(odometer, { ridingSeconds: plan.plannedSecondsAt(odometer) });
      expect(onPlan(lap + at)).toBeCloseTo(onPlan(at), 9);
    }
  });

  it('keeps the planned time advancing, a whole lap’s planned time for each lap before', () => {
    const goal = goalOf(loop);
    expect(plan.plannedSecondsAt(lap)).toBeCloseTo(goal, 6);
    for (const at of points) {
      expect(plan.plannedSecondsAt(lap + at)).toBeCloseTo(goal + plan.plannedSecondsAt(at), 6);
      expect(plan.plannedSecondsAt(2 * lap + at)).toBeCloseTo(
        2 * goal + plan.plannedSecondsAt(at),
        6,
      );
    }
    // Lap 2's own points are later and later, as lap 1's are: never frozen at the lap's end.
    const second = points.map((at) => plan.plannedSecondsAt(lap + at));
    for (let index = 1; index < second.length; index += 1) {
      expect(second[index] as number).toBeGreaterThan(second[index - 1] as number);
    }
  });

  it('rides two laps in twice distance ÷ target on the ledger, which stays near nought on lap 2', () => {
    const { seconds, odometers, corrections } = rideLaps(2);
    expect(Math.abs(seconds - 2 * goalOf(loop)) / (2 * goalOf(loop))).toBeLessThan(0.005);
    const secondLap = corrections.filter((_, index) => (odometers[index] as number) >= lap);
    expect(secondLap.length).toBeGreaterThan(100);
    // A frozen ledger would read the group later and later: its full +5 % band by lap 2's end.
    for (const correction of secondLap) expect(Math.abs(correction)).toBeLessThan(0.01);
  });

  it('reads an odometer behind the start at the end of the lap, the road behind it', () => {
    expect(plan.speedNowAt(-50) as number).toBe(plan.speedNowAt(lap - 50));
    expect(plan.plannedSecondsAt(-50)).toBeCloseTo(
      plan.plannedSecondsAt(lap - 50) - goalOf(loop),
      6,
    );
    expect(() => plan.speedNowAt(Number.NaN)).toThrow(
      expect.objectContaining({ code: 'odometer-not-finite' }),
    );
  });
});

describe('deterministic and room-portable', () => {
  /** Every output of a plan on the hilly course, every 10 m. */
  function everything(): string {
    const plan = planned(hilly);
    const rows: number[] = [plan.basePower];
    for (let at = 0; at <= 10_000; at += 10) {
      rows.push(
        plan.plannedSecondsAt(at),
        plan.speedNowAt(at),
        plan.powerAt(at, { ridingSeconds: at / 8 }),
      );
    }
    return JSON.stringify(
      rows.map((value) => [...new Uint8Array(new Float64Array([value]).buffer)]),
    );
  }

  it('gives byte-identical output for the same course across two runs', () => {
    expect(everything()).toBe(everything());
  });

  it('names no clock, no random draw and no Math member but min, max and sqrt (ADR 0067 D-5.2)', () => {
    for (const source of [planSource, errorsSource]) {
      const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
      expect(code).not.toMatch(/\bDate\b|performance\.|\*\*|setTimeout|setInterval/);
      const members = [...code.matchAll(/Math\.(\w+)/g)].map((match) => match[1]);
      for (const member of members) expect(['min', 'max', 'sqrt']).toContain(member);
    }
    expect(planSource).toContain('Math.min');
  });

  it('imports only the pacer’s rules, the route and the quantities: no recorded ride', () => {
    const specifiers = [...planSource.matchAll(/from '([^']+)'/g)].map((match) => match[1]);
    expect(specifiers.sort()).toEqual([
      '../pacer/pacing',
      '../pacer/terrain-rule',
      '../quantities',
      '../route/profile',
      './errors',
    ]);
  });

  it('is exported from the package', () => {
    expect(domain.planGroupRide).toBe(planGroupRide);
    expect(domain.stepGroupLedger).toBe(stepGroupLedger);
    expect(domain.GroupRideError).toBe(GroupRideError);
  });
});

describe('the solve apart from the plan made of it — #3614', () => {
  /** Every number a plan answers, at each of the route's ten metres and past its end. */
  const read = (plan: GroupPlan, course: RouteProfile): number[] => {
    const numbers: number[] = [plan.basePower, plan.distance, plan.targetSpeed];
    const total = course.totalDistance as number;
    for (let odometer = -10; odometer <= total + 20; odometer += 10) {
      const planned = plan.plannedSecondsAt(odometer);
      numbers.push(
        planned,
        plan.speedNowAt(odometer),
        plan.powerAt(odometer, { ridingSeconds: planned + 7 }),
      );
    }
    return numbers;
  };

  it.each([
    ['a route with a finish', false],
    ['a loop', true],
  ] as const)(
    'makes the same plan, to the bit, from a solution copied as plain data, on %s',
    (_, loop) => {
      const course: RouteProfile = { ...courseOf(HILLY_COURSE), loop };
      const solved = solveGroupPlan({ course, targetSpeed: TARGET, frontSpeed: standInSpeed });
      if ('error' in solved) throw solved.error;
      // As a message between threads would carry it: numbers only, with no function in it.
      const carried = JSON.parse(JSON.stringify(solved)) as GroupPlanSolution;
      const made = groupPlanOf({ course, targetSpeed: TARGET }, carried);
      expect(read(made, course)).toStrictEqual(read(planned(course), course));
    },
  );

  it('asks the speed model nothing to make the plan from a solution', () => {
    const course = courseOf(HILLY_COURSE);
    let asked = 0;
    const counted: GroupSpeedModel = (power, grade) => {
      asked += 1;
      return standInSpeed(power, grade);
    };
    const solved = solveGroupPlan({ course, targetSpeed: TARGET, frontSpeed: counted });
    if ('error' in solved) throw solved.error;
    expect(asked).toBeGreaterThan(0);
    const solving = asked;
    const plan = groupPlanOf({ course, targetSpeed: TARGET }, solved);
    plan.powerAt(1_500, GROUP_LEDGER_START);
    expect(asked).toBe(solving);
  });

  it('refuses as the plan does, with the same reachable average', () => {
    const course = courseOf(HILLY_COURSE);
    const solved = solveGroupPlan({ course, targetSpeed: kmh(90), frontSpeed: standInSpeed });
    if (!('error' in solved)) throw new Error('a 90 km/h average was solved');
    const whole = refused(course, kmh(90));
    expect(solved.error.code).toBe('target-unreachable');
    expect(solved.error.reachableAverageMetresPerSecond).toBe(
      whole.reachableAverageMetresPerSecond,
    );
  });

  it('refuses a solution that is not this course’s: another length, or a speed that is no speed', () => {
    const course = courseOf(HILLY_COURSE);
    const solved = solveGroupPlan({ course, targetSpeed: TARGET, frontSpeed: standInSpeed });
    if ('error' in solved) throw solved.error;
    const codeOf = (solution: typeof solved, on: RouteProfile = course): string | undefined => {
      try {
        groupPlanOf({ course: on, targetSpeed: TARGET }, solution);
        return undefined;
      } catch (error) {
        if (!(error instanceof GroupRideError)) throw error;
        return error.code;
      }
    };
    expect(codeOf(solved)).toBeUndefined();
    expect(codeOf(solved, courseOf([[5_000, 0]]))).toBe('solution-invalid');
    expect(codeOf({ ...solved, speeds: solved.speeds.slice(1) })).toBe('solution-invalid');
    expect(codeOf({ ...solved, speeds: solved.speeds.map(() => 0) })).toBe('solution-invalid');
    expect(codeOf({ ...solved, basePower: Number.NaN })).toBe('solution-invalid');
  });

  it('is exported from the package', () => {
    expect(domain.solveGroupPlan).toBe(solveGroupPlan);
    expect(domain.groupPlanOf).toBe(groupPlanOf);
  });
});

describe('the make-up on level road (#3593, the owner’s ruling of 2026-12-01)', () => {
  /** Level, 2 km at 3 %, level, 2 km at 0.9 %, level, 2 km at −0.9 %, 2 km at −3 %, level. */
  const course = courseOf([
    [2_000, 0],
    [2_000, 3],
    [2_000, 0],
    [2_000, 0.9],
    [2_000, 0],
    [2_000, -0.9],
    [2_000, -3],
    [2_000, 0],
  ]);
  const plan = planned(course);
  const base = plan.basePower as number;
  /** The front's power at `at`, `late` seconds behind the plan, as a share of the base power. */
  const share = (at: number, late: number, makeUp?: number): number =>
    (plan.powerAt(at, { ridingSeconds: plan.plannedSecondsAt(at) + late }, makeUp) as number) /
    base;

  it('names its figures', () => {
    expect(GROUP_MAKEUP_BAND).toBe(0.18);
    expect(GROUP_MAKEUP_FULL_SECONDS).toBe(60);
    expect(GROUP_MAKEUP_GRADE_PERCENT).toBe(1);
  });

  it('lifts a group 60 s late to 1.18 of the base power on level road, in proportion under that, and no further over it', () => {
    expect(share(1_000, 60, 1)).toBeCloseTo(1.18, 9);
    expect(share(1_000, 30, 1)).toBeCloseTo(1.09, 9);
    expect(share(1_000, 600, 1)).toBeCloseTo(1.18, 9);
  });

  it('lifts by the share of it asked, and by rule 5’s band alone where none is', () => {
    expect(share(1_000, 60, 0.5)).toBeCloseTo(1.09, 9);
    // None asked, or the argument left out: ±5 % at 20 s, as before.
    expect(share(1_000, 60, 0)).toBeCloseTo(1.05, 9);
    expect(share(1_000, 60)).toBeCloseTo(1.05, 9);
    // A small share of it never takes the front under rule 5's own lift.
    expect(share(1_000, 60, 0.1)).toBeCloseTo(1.05, 9);
    // More than the whole of it is the whole of it.
    expect(share(1_000, 60, 3)).toBeCloseTo(1.18, 9);
  });

  it('stays at most 1.05 of the base power on a 3 % climb, however late, and under it down a 3 % descent', () => {
    expect(share(3_000, 60, 1)).toBeLessThanOrEqual(1.05 + 1e-12);
    expect(share(3_000, 600, 1)).toBeLessThanOrEqual(1.05 + 1e-12);
    expect(share(3_000, 60, 1)).toBe(share(3_000, 60, 0));
    expect(share(13_000, 60, 1)).toBe(share(13_000, 60, 0));
    expect(share(13_000, 60, 1)).toBeLessThan(1);
  });

  it('reads level as flatter than 1 % either way', () => {
    // 0.9 % up: the grade's own lift and the band over it, to the make-up's ceiling.
    expect(groupGradeFactor(0.9)).toBeGreaterThan(1);
    expect(share(7_000, 60, 1)).toBeCloseTo(1.18, 9);
    expect(share(7_000, 30, 1)).toBeCloseTo(groupGradeFactor(0.9) + 0.09, 9);
    expect(share(11_000, 60, 1)).toBeCloseTo(groupGradeFactor(-0.9) + 0.18, 9);
    expect(share(11_000, 60, 1)).toBeGreaterThan(1.1);
  });

  it('never eases an early group by more than rule 5’s band, and lifts nothing on time', () => {
    expect(share(1_000, -600, 1)).toBeCloseTo(0.95, 9);
    expect(share(1_000, 0, 1)).toBeCloseTo(1, 9);
  });
});

describe('the plan for the road left, from a change of the target — #3424', () => {
  /** The plan for the road from `from` at `target`, refused or not. */
  const fromHere = (
    course: RouteProfile,
    from: number,
    target: MetresPerSecond,
  ): GroupPlan | GroupPlanRefusal =>
    planGroupRide({ course, targetSpeed: target, frontSpeed: standInSpeed, fromOdometer: from });
  const leftPlan = (course: RouteProfile, from: number, target: MetresPerSecond): GroupPlan => {
    const made = fromHere(course, from, target);
    if ('error' in made) throw made.error;
    return made;
  };

  interface Changed {
    /** The odometer the plan changed at. */
    readonly pressedAt: number;
    /** Seconds from the start to the change, and from it to the finish. */
    readonly before: number;
    readonly after: number;
    /** Every tick's odometer and power, the change included. */
    readonly odometers: readonly number[];
    readonly powers: readonly number[];
    /** What the ledger moved the power by after the change, as a share of the new base power. */
    readonly corrections: readonly number[];
  }

  /**
   * Ride `first` on the ledger, as `ride` does, and at the first tick at or
   * past `at` change to `second(odometer)` with the ledger restarted there, on
   * time (`step.ts` §`retargetGroupRide`, the press at the front's odometer
   * with nothing ridden since).
   */
  function rideChanged(
    first: GroupPlan,
    course: RouteProfile,
    at: number,
    second: (odometer: number) => GroupPlan,
  ): Changed {
    const total = course.totalDistance as number;
    let plan = first;
    let odometer = 0;
    let seconds = 0;
    let ledger: GroupLedger = GROUP_LEDGER_START;
    let pressedAt: number | undefined;
    let before = 0;
    const odometers: number[] = [];
    const powers: number[] = [];
    const corrections: number[] = [];
    for (;;) {
      if (pressedAt === undefined && odometer >= at) {
        pressedAt = odometer;
        before = seconds;
        plan = second(odometer);
        ledger = { ridingSeconds: plan.plannedSecondsAt(odometer) };
      }
      const power = plan.powerAt(odometer, ledger) as number;
      odometers.push(odometer);
      powers.push(power);
      if (pressedAt !== undefined) {
        const onPlan = plan.powerAt(odometer, { ridingSeconds: plan.plannedSecondsAt(odometer) });
        corrections.push((power - (onPlan as number)) / (plan.basePower as number));
      }
      const speed = standInSpeed(power, gradeAt(course, odometer));
      if (odometer + speed * TICK_SECONDS >= total) {
        const end = seconds + (total - odometer) / speed;
        return {
          pressedAt: pressedAt ?? total,
          before,
          after: end - before,
          odometers,
          powers,
          corrections,
        };
      }
      odometer += speed * TICK_SECONDS;
      seconds += TICK_SECONDS;
      ledger = stepGroupLedger(ledger, TICK_SECONDS, false);
    }
  }

  it('on the flat course, a press at half distance to 33 km/h averages 33 km/h over the road left, inside the ledger’s band, and leaves the first half as it was', () => {
    const first = planned(flat);
    const changed = rideChanged(first, flat, 5_000, (from) => leftPlan(flat, from, kmh(33)));
    const unchanged = ride(first, flat);
    // The road left, at the new target, within 0.5 %.
    const left = (10_000 - changed.pressedAt) / changed.after;
    expect(Math.abs(left - kmh(33)) / kmh(33)).toBeLessThan(0.005);
    // Every tick after the press inside the ledger's ±5 % of the new base power.
    for (const correction of changed.corrections) {
      expect(Math.abs(correction)).toBeLessThanOrEqual(0.05 + 1e-12);
    }
    // The first half is the unpressed ride, tick for tick, and its mean is 30 km/h.
    const ticks = changed.odometers.findIndex((odometer) => odometer >= 5_000);
    expect(changed.odometers.slice(0, ticks)).toStrictEqual(unchanged.odometers.slice(0, ticks));
    expect(changed.powers.slice(0, ticks)).toStrictEqual(unchanged.powers.slice(0, ticks));
    expect(Math.abs(changed.pressedAt / changed.before - TARGET) / TARGET).toBeLessThan(0.005);
  });

  it('on the hilly course, solves for the road left and not the whole route: no time before the point, the road left’s length, and the target over it', () => {
    const target = kmh(28);
    const plan = leftPlan(hilly, 3_500, target);
    expect(plan.distance as number).toBe(6_500);
    expect(plan.targetSpeed).toBe(target);
    expect(plan.plannedSecondsAt(0)).toBe(0);
    expect(plan.plannedSecondsAt(3_500)).toBe(0);
    expect(plan.plannedSecondsAt(10_000)).toBeCloseTo(6_500 / target, 6);
    // Ridden from the point on, on the ledger, it makes the target over the road left.
    const changed = rideChanged(planned(hilly), hilly, 3_500, (from) =>
      leftPlan(hilly, from, target),
    );
    const left = (10_000 - changed.pressedAt) / changed.after;
    expect(Math.abs(left - target) / target).toBeLessThan(0.005);
    // The whole route's plan at the same target is another base power.
    expect(plan.basePower).not.toBe(planned(hilly, target).basePower);
  });

  it('keeps the whole route’s shaping on the road left: each point’s share of the base power is the whole route plan’s', () => {
    // From inside the 300 m eased before the climb, so the ease is read from the road before the point.
    const left = leftPlan(hilly, 2_850, TARGET);
    const whole = planned(hilly);
    const share = (plan: GroupPlan, odometer: number): number =>
      (plan.powerAt(odometer, { ridingSeconds: plan.plannedSecondsAt(odometer) }) as number) /
      (plan.basePower as number);
    for (const odometer of [2_860, 2_990, 3_100, 4_400, 4_550, 5_000, 6_100, 7_000, 9_000]) {
      expect(share(left, odometer)).toBeCloseTo(share(whole, odometer), 12);
    }
  });

  it('cuts the cell the point falls in at the point', () => {
    const plan = leftPlan(flat, 5_004, TARGET);
    expect(plan.distance as number).toBe(4_996);
    expect(plan.plannedSecondsAt(5_010)).toBeCloseTo(6 / (plan.speedNowAt(5_010) as number), 9);
  });

  it('refuses a target the road left cannot make, naming what it can, where the whole route could', () => {
    const climbToFinish = courseOf([
      [3_000, 0],
      [1_500, 8],
    ]);
    const climb = fromHere(climbToFinish, 3_000, kmh(80));
    const most = (climb as GroupPlanRefusal).error.reachableAverageMetresPerSecond as number;
    const over = metresPerSecond(most * 1.05);
    expect('error' in fromHere(climbToFinish, 0, over)).toBe(false);
    const made = fromHere(climbToFinish, 3_000, over);
    expect('error' in made).toBe(true);
    const error = (made as GroupPlanRefusal).error;
    expect(error.code).toBe('target-unreachable');
    expect(error.reachableAverageMetresPerSecond).toBe(most);
  });

  it('reads no point on a loop: a lap begun anywhere is the lap', () => {
    const loop: RouteProfile = { ...hilly, loop: true };
    const from = leftPlan(loop, 4_321, kmh(31));
    expect(from.basePower).toBe(planned(loop, kmh(31)).basePower);
    expect(from.distance).toBe(loop.totalDistance);
  });

  it('reads a point behind the start as the start', () => {
    expect(leftPlan(hilly, -50, TARGET).basePower).toBe(planned(hilly).basePower);
  });

  it('refuses a point that is not a number, or at or past the finish', () => {
    expect(() => fromHere(hilly, Number.NaN, TARGET)).toThrow(
      expect.objectContaining({ code: 'odometer-not-finite' }),
    );
    expect(() => fromHere(hilly, 10_000, TARGET)).toThrow(
      expect.objectContaining({ code: 'odometer-past-finish' }),
    );
    expect(() => fromHere(hilly, 12_000, TARGET)).toThrow(
      expect.objectContaining({ code: 'odometer-past-finish' }),
    );
  });

  it('makes the same plan from a carried solution for the same point, and refuses the whole route’s solution for it', () => {
    const solved = solveGroupPlan({
      course: hilly,
      targetSpeed: TARGET,
      frontSpeed: standInSpeed,
      fromOdometer: 4_000,
    });
    if ('error' in solved) throw solved.error;
    const carried = JSON.parse(JSON.stringify(solved)) as GroupPlanSolution;
    const made = groupPlanOf({ course: hilly, targetSpeed: TARGET, fromOdometer: 4_000 }, carried);
    const direct = leftPlan(hilly, 4_000, TARGET);
    for (const odometer of [3_000, 4_000, 4_005, 6_000, 10_000]) {
      expect(made.plannedSecondsAt(odometer)).toBe(direct.plannedSecondsAt(odometer));
      expect(made.speedNowAt(odometer)).toBe(direct.speedNowAt(odometer));
    }
    expect(() => groupPlanOf({ course: hilly, targetSpeed: TARGET }, carried)).toThrow(
      expect.objectContaining({ code: 'solution-invalid' }),
    );
  });
});
