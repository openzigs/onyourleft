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
  advanceGroupPlanSolve,
  GROUP_LEDGER_START,
  GROUP_PLAN_LEAST_BASE_WATTS,
  groupGradeFactor,
  planGroupRide,
  startGroupPlanSolve,
  stepGroupLedger,
  type GroupLedger,
  type GroupPlan,
  type GroupPlanInput,
  type GroupPlanRefusal,
  type GroupPlanSolving,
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

describe('a target changed during the ride is the average from the press — #3424', () => {
  /** The front ridden on the ledger from `from` to `to`, a tick at a time: its seconds and power on every tick. */
  function rideStretch(
    plan: GroupPlan,
    course: RouteProfile,
    from: number,
    to: number,
    ledgerAtStart: GroupLedger,
  ): { readonly seconds: number; readonly powers: readonly number[] } {
    let odometer = from;
    let seconds = 0;
    let ledger = ledgerAtStart;
    const powers: number[] = [];
    for (;;) {
      const power = plan.powerAt(odometer, ledger) as number;
      powers.push(power);
      const speed = standInSpeed(power, gradeAt(course, odometer));
      if (odometer + speed * TICK_SECONDS >= to) {
        return { seconds: seconds + (to - odometer) / speed, powers };
      }
      odometer += speed * TICK_SECONDS;
      seconds += TICK_SECONDS;
      ledger = stepGroupLedger(ledger, TICK_SECONDS, false);
    }
  }

  /** The plan for the rest of `course` from `from`, at `target`. */
  function replanned(course: RouteProfile, from: number, target: MetresPerSecond): GroupPlan {
    const result = planGroupRide({
      course,
      targetSpeed: target,
      frontSpeed: standInSpeed,
      fromOdometer: from,
    });
    if ('error' in result) throw result.error;
    return result;
  }

  /** The ledger restarted at the press: on time at `odometer` on `plan` (`step.ts` §`retargetGroupRide`). */
  const onTime = (plan: GroupPlan, odometer: number): GroupLedger => ({
    ridingSeconds: plan.plannedSecondsAt(odometer),
  });

  it('on the flat course, a press at half distance: the second half’s mean is the new target, the first half’s unchanged', () => {
    const plan = planned(flat);
    const unpressed = ride(plan, flat);
    const firstHalf = rideStretch(plan, flat, 0, 5_000, GROUP_LEDGER_START);
    // Before the press it is the unpressed ride, tick for tick.
    expect(firstHalf.powers).toStrictEqual(unpressed.powers.slice(0, firstHalf.powers.length));
    expect(Math.abs(5_000 / firstHalf.seconds - TARGET) / TARGET).toBeLessThan(0.005);

    const faster = kmh(33);
    const after = replanned(flat, 5_000, faster);
    const secondHalf = rideStretch(after, flat, 5_000, 10_000, onTime(after, 5_000));
    expect(Math.abs(5_000 / secondHalf.seconds - faster) / faster).toBeLessThan(0.005);
    // Inside the ledger's band of the new base power on every tick.
    const base = after.basePower as number;
    expect(base).toBeGreaterThan(plan.basePower);
    for (const power of secondHalf.powers) {
      expect(Math.abs(power / base - 1)).toBeLessThanOrEqual(0.05 + 1e-12);
    }
  });

  it('on the hilly course, solves for the road left, not the whole route', () => {
    const slower = kmh(25);
    const after = replanned(hilly, 3_000, slower);
    expect(after.distance as number).toBe(7_000);
    const rest = rideStretch(after, hilly, 3_000, 10_000, onTime(after, 3_000));
    expect(Math.abs(7_000 / rest.seconds - slower) / slower).toBeLessThan(0.005);
    // The whole route's plan at the same target is solved with a level 3 km
    // the rider has already ridden, and asks a different power of the road left.
    const whole = planned(hilly, slower);
    expect(Math.abs((whole.basePower as number) / (after.basePower as number) - 1)).toBeGreaterThan(
      0.01,
    );
  });

  it('books no planned time before the press, and reads the road there as where the plan starts', () => {
    const after = replanned(hilly, 3_000, kmh(25));
    expect(after.plannedSecondsAt(2_000)).toBe(0);
    expect(after.plannedSecondsAt(3_000)).toBe(0);
    expect(after.plannedSecondsAt(10_000)).toBeCloseTo(7_000 / kmh(25), 6);
    expect(after.speedNowAt(2_000)).toBe(after.speedNowAt(3_000));
  });

  it('refuses a target the group cannot make on the road left, naming what it can make there', () => {
    const most = refused(hilly, kmh(60)).reachableAverageMetresPerSecond as number;
    const result = planGroupRide({
      course: hilly,
      targetSpeed: metresPerSecond(most * 0.999),
      frontSpeed: standInSpeed,
      fromOdometer: 3_000,
    });
    // With the climb in it and less level road, the road left cannot be ridden as fast.
    expect('error' in result && result.error.code).toBe('target-unreachable');
    expect(
      ('error' in result && result.error.reachableAverageMetresPerSecond) as number,
    ).toBeLessThan(most);
  });

  it('on a loop, is the lap’s plan at the new target from wherever it is pressed', () => {
    const loop: RouteProfile = { ...hilly, loop: true };
    const lap = planned(loop, kmh(27));
    for (const from of [2_500, 16_000]) {
      const after = replanned(loop, from, kmh(27));
      expect(after.basePower).toBe(lap.basePower);
      expect(after.distance as number).toBe(10_000);
    }
  });

  it('refuses a starting odometer that is not a number, or at or past a finish', () => {
    for (const fromOdometer of [Number.NaN, Number.NEGATIVE_INFINITY]) {
      expect(() =>
        planGroupRide({
          course: flat,
          targetSpeed: TARGET,
          frontSpeed: standInSpeed,
          fromOdometer,
        }),
      ).toThrow(expect.objectContaining({ code: 'odometer-not-finite' }));
    }
    for (const fromOdometer of [10_000, 12_000]) {
      expect(() =>
        planGroupRide({
          course: flat,
          targetSpeed: TARGET,
          frontSpeed: standInSpeed,
          fromOdometer,
        }),
      ).toThrow(expect.objectContaining({ code: 'odometer-past-finish' }));
    }
    // Behind the start is the whole route.
    expect(replanned(flat, -40, TARGET).basePower).toBe(planned(flat).basePower);
  });
});

describe('a re-solve carried on a slice at a time is the plan solved at once — #3424', () => {
  /** Every number a plan answers, every 10 m of `course`, as its bytes. */
  function bytesOf(plan: GroupPlan, course: RouteProfile): string {
    const rows: number[] = [plan.basePower, plan.distance];
    for (let at = 0; at <= (course.totalDistance as number); at += 10) {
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

  /** `input` solved `cells` cells at a time, and how many slices it took. */
  function sliced(
    input: GroupPlanInput,
    cells: number,
  ): { readonly result: GroupPlan | GroupPlanRefusal; readonly slices: number } {
    let solving: GroupPlanSolving | GroupPlan | GroupPlanRefusal = startGroupPlanSolve(input);
    let slices = 0;
    while ('setup' in solving) {
      solving = advanceGroupPlanSolve(solving, cells);
      slices += 1;
    }
    return { result: solving, slices };
  }

  const inputs: readonly GroupPlanInput[] = [
    { course: hilly, targetSpeed: kmh(27), frontSpeed: standInSpeed },
    { course: hilly, targetSpeed: kmh(25), frontSpeed: standInSpeed, fromOdometer: 3_005 },
    { course: flat, targetSpeed: kmh(33), frontSpeed: standInSpeed, fromOdometer: 5_000 },
    {
      course: { ...hilly, loop: true },
      targetSpeed: kmh(29),
      frontSpeed: standInSpeed,
      fromOdometer: 16_000,
    },
  ];

  it('gives the same plan, to the bit, whatever the size of the slices', () => {
    for (const input of inputs) {
      const atOnce = planGroupRide(input);
      if ('error' in atOnce) throw atOnce.error;
      const cells = input.course.grades.length - 1;
      for (const size of [1, 7, 333, cells, cells + 1, 50 * cells]) {
        const { result } = sliced(input, size);
        if ('error' in result) throw result.error;
        expect(bytesOf(result, input.course)).toBe(bytesOf(atOnce, input.course));
      }
    }
  });

  it('does no more than the slice asks: a solve of the road takes many slices of a few cells', () => {
    const input = inputs[1] as GroupPlanInput;
    // The road left is 700 cells, ridden at least four times: the bracket's
    // two ends, a step of the search and the plan's speeds.
    expect(sliced(input, 100).slices).toBeGreaterThanOrEqual(28);
    expect(sliced(input, Infinity).slices).toBe(1);
    // A slice of nought carries nothing on.
    const start = startGroupPlanSolve(input);
    const still = advanceGroupPlanSolve(start, 0) as GroupPlanSolving;
    expect(still.pass.index).toBe(0);
    expect(still.stage).toStrictEqual(start.stage);
  });

  it('refuses, sliced, as it refuses at once, with the same reason and reach', () => {
    for (const target of [kmh(60), kmh(4)]) {
      const input: GroupPlanInput = {
        course: hilly,
        targetSpeed: target,
        frontSpeed: standInSpeed,
        fromOdometer: 2_000,
      };
      const atOnce = planGroupRide(input) as GroupPlanRefusal;
      const { result } = sliced(input, 13);
      expect('error' in result).toBe(true);
      const { error } = result as GroupPlanRefusal;
      expect(error.code).toBe(atOnce.error.code);
      expect(error.reachableAverageMetresPerSecond).toBe(
        atOnce.error.reachableAverageMetresPerSecond,
      );
    }
  });

  it('carried on twice from the same point, answers the same both times', () => {
    const input = inputs[0] as GroupPlanInput;
    const halfway = advanceGroupPlanSolve(startGroupPlanSolve(input), 5_000) as GroupPlanSolving;
    const once = advanceGroupPlanSolve(halfway, Infinity) as GroupPlan;
    const twice = advanceGroupPlanSolve(halfway, Infinity) as GroupPlan;
    expect(bytesOf(twice, input.course)).toBe(bytesOf(once, input.course));
  });

  it('moves a target out of reach to the one `reachable` names, at the cost of a fresh solve for it', () => {
    const atMost = refused(hilly, kmh(60)).reachableAverageMetresPerSecond as number;
    const most = (
      planGroupRide({
        course: hilly,
        targetSpeed: metresPerSecond(atMost),
        frontSpeed: standInSpeed,
        fromOdometer: 3_000,
      }) as GroupPlanRefusal
    ).error.reachableAverageMetresPerSecond as number;
    const least = (
      planGroupRide({
        course: hilly,
        targetSpeed: kmh(3),
        frontSpeed: standInSpeed,
        fromOdometer: 3_000,
      }) as GroupPlanRefusal
    ).error.reachableAverageMetresPerSecond as number;
    for (const [asked, moved, code] of [
      [kmh(60), most * 0.99, 'target-unreachable'],
      [kmh(3), least * 1.01, 'target-too-slow'],
    ] as const) {
      const heard: [string, number][] = [];
      const input: GroupPlanInput = {
        course: hilly,
        targetSpeed: asked,
        frontSpeed: standInSpeed,
        fromOdometer: 3_000,
        reachable: (why, average) => {
          heard.push([why, average]);
          return moved;
        },
      };
      const fresh: GroupPlanInput = { ...input, targetSpeed: metresPerSecond(moved) };
      delete (fresh as { reachable?: unknown }).reachable;
      const { result, slices } = sliced(input, 97);
      if ('error' in result) throw result.error;
      expect(heard).toStrictEqual([[code, code === 'target-unreachable' ? most : least]]);
      expect(result.targetSpeed).toBe(moved);
      const again = sliced(fresh, 97);
      if ('error' in again.result) throw again.result.error;
      expect(bytesOf(result, hilly)).toBe(bytesOf(again.result, hilly));
      // The same work, slice for slice: a replay of the moved target lands on the same step.
      expect(slices).toBe(again.slices);
    }
  });

  it('refuses as before where `reachable` names nothing, or a target still out of reach', () => {
    for (const answer of [undefined, kmh(70), Number.NaN, -1]) {
      const result = planGroupRide({
        course: hilly,
        targetSpeed: kmh(60),
        frontSpeed: standInSpeed,
        fromOdometer: 3_000,
        reachable: () => answer,
      });
      expect('error' in result && result.error.code).toBe('target-unreachable');
      expect('error' in result && result.error.message).toContain('60.0 km/h');
    }
  });

  it('refuses at the start what the plan refuses', () => {
    expect(() =>
      startGroupPlanSolve({
        course: flat,
        targetSpeed: TARGET,
        frontSpeed: standInSpeed,
        fromOdometer: 10_000,
      }),
    ).toThrow(expect.objectContaining({ code: 'odometer-past-finish' }));
  });

  it('is exported from the package', () => {
    expect(domain.startGroupPlanSolve).toBe(startGroupPlanSolve);
    expect(domain.advanceGroupPlanSolve).toBe(advanceGroupPlanSolve);
  });
});
