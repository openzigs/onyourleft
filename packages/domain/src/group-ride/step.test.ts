// SPDX-License-Identifier: Apache-2.0

/**
 * #3300: `stepGroupRide`, a tick at a time, on a stand-in physics that records
 * what it is asked. This package cannot import `@onyourleft/physics`: the
 * issue's criteria are held on the real draft model and the real `advance` in
 * `packages/physics/src/group-ride.test.ts`. Here are the facts of one tick:
 * what is read, what each bot is asked to ride, and what is refused.
 */

import { describe, expect, it } from 'vitest';

import * as domain from '../index';
import { BOT_TACTIC_WHEEL_GAP_METRES, botWheelWatts } from '../lap-race/tactics';
import type { BotCapacity } from '../lap-race/wbal';
import {
  altitudeMetres,
  degreesLatitude,
  degreesLongitude,
  geographicPosition,
  metres,
  metresPerSecond,
  watts,
} from '../quantities';
import { gradeAt, routeProfile } from '../route/profile';
import { lineClimbAheadM } from './climb-ahead';
import { GroupRideError } from './errors';
import { courseOf, FLAT_COURSE } from './fixtures/courses';
import { NO_DROP_SWEEP_TOW_SHARE, startNoDrop, type NoDropState } from './no-drop';
import type { GroupLedger, GroupPlan } from './plan';
import {
  riderComePastFromMs,
  ROTATION_RIDER_CHANGE_MOST_MS,
  ROTATION_RIDER_COME_PAST_LATEST_MS,
  ROTATION_CATCH_UP_SHARE,
  ROTATION_EASE_SHARE,
  type LineMember,
  type MemberView,
} from './rotation';
import { GROUP_BIKE_LENGTH_METRES, GROUP_LINE_SPACING_METRES, groupWheelGapM } from './spacing';
import stepSource from './step.ts?raw';
import {
  GROUP_COME_PAST_SHARE,
  GROUP_EASE_DOWN_PER_SECOND,
  GROUP_EASE_UP_PER_SECOND,
  GROUP_LEAST_ROLLING_MPS,
  GROUP_MAKEUP_OFF_SECONDS,
  GROUP_MAKEUP_ON_SECONDS,
  GROUP_PLAN_CARRY_LEAST_PER_SECOND,
  GROUP_REGAIN_MPS_PER_SECOND,
  GROUP_SET_OFF_MPS_PER_SECOND,
  groupFrontOdometer,
  retargetGroupRide,
  startGroupRide,
  stepGroupRide,
  type GroupPhysics,
  type GroupRideState,
  type GroupRoad,
} from './step';
import { GROUP_RIDE_CODE_VERSION } from './version';

const CP = 300;
const MASS = 75;
const GROUP_MPS = 8;

function bot(id: string, cp = CP, floorWatts = 0): LineMember {
  const capacity: BotCapacity = {
    cpWatts: cp,
    wPrimeJoules: 20_000,
    peakWatts: 2 * cp,
    floorWatts,
  };
  return { id, kind: 'bot', capacity };
}

const RIDER: LineMember = { id: 'you', kind: 'rider' };
const LINE: readonly LineMember[] = [bot('b1'), bot('b2'), RIDER, bot('b3')];

/** A plan that says what it was asked: 150 W on the front, a watt more for each second the group is late. */
const PLAN: GroupPlan = {
  basePower: watts(150),
  distance: metres(10_000),
  targetSpeed: metresPerSecond(GROUP_MPS),
  plannedSecondsAt: (odometer) => odometer / GROUP_MPS,
  powerAt: (odometer: number, ledger: GroupLedger) =>
    watts(150 + (ledger.ridingSeconds - odometer / GROUP_MPS)),
  speedNowAt: () => metresPerSecond(GROUP_MPS),
};

interface Advanced {
  readonly from: MemberView;
  readonly powerWatts: number;
  readonly gradePercent: number;
  readonly seconds: number;
  readonly dragFactor: number;
}

/** A physics simple enough to work out by hand, that keeps every call. */
function standIn(): GroupPhysics & {
  readonly drafted: (readonly number[])[];
  readonly advanced: Advanced[];
} {
  const drafted: (readonly number[])[] = [];
  const advanced: Advanced[] = [];
  const drag = (speed: number, k: number): number => 0.2 * k * speed * speed;
  return {
    drafted,
    advanced,
    massKilograms: MASS,
    // 0.6 behind anybody within 30 m, 1 in the open.
    draftFactors(distances) {
      drafted.push([...distances]);
      return distances.map((own) =>
        distances.some((other) => other - own >= 0.05 && other - own <= 30) ? 0.6 : 1,
      );
    },
    // A climb costs 5 W for each percent and each m/s, so a test can tell one road from another.
    holdWatts: (speed, grade, k) => drag(speed, k) * speed + 5 * grade * speed,
    advance(from, powerWatts, gradePercent, seconds, dragFactor) {
      advanced.push({ from, powerWatts, gradePercent, seconds, dragFactor });
      const force = powerWatts / Math.max(from.speedMps, 1) - drag(from.speedMps, dragFactor);
      const speedMps = Math.max(0, from.speedMps + (force / MASS) * seconds);
      return { distanceM: from.distanceM + speedMps * seconds, speedMps };
    },
  };
}

const COURSE = courseOf(FLAT_COURSE);
const roadOn = (physics: GroupPhysics): GroupRoad => ({ course: COURSE, plan: PLAN, physics });
const RIDER_AT: MemberView = { distanceM: 100, speedMps: GROUP_MPS };
const start = (line: readonly LineMember[] = LINE, rider = RIDER_AT): GroupRideState =>
  startGroupRide({ line, seed: 3, atMs: 0, rider });

/** What holds 8 m/s in shelter on the stand-in: 0.2 × 0.6 × 8³. */
const HOLD_SHELTERED = 0.2 * 0.6 * GROUP_MPS * GROUP_MPS * GROUP_MPS;

describe('startGroupRide', () => {
  it("forms the bots up around the rider, a bike and a wheel gap apart, at the rider's speed, with a full reserve", () => {
    const state = start();
    expect(GROUP_LINE_SPACING_METRES).toBe(GROUP_BIKE_LENGTH_METRES + BOT_TACTIC_WHEEL_GAP_METRES);
    expect(state.bots.b1?.distanceM).toBe(100 + 2 * GROUP_LINE_SPACING_METRES);
    expect(state.bots.b2?.distanceM).toBe(100 + GROUP_LINE_SPACING_METRES);
    expect(state.bots.b3?.distanceM).toBe(100 - GROUP_LINE_SPACING_METRES);
    for (const each of Object.values(state.bots)) {
      expect(each.speedMps).toBe(GROUP_MPS);
      expect(each.energy).toEqual({ wbalJoules: 20_000, exhausted: false });
      expect(each.powerWatts).toBeNull();
    }
    expect(Object.keys(state.bots)).toEqual(['b1', 'b2', 'b3']);
    expect(state.rotation.phase).toBe('forming');
    expect(state.ledger).toEqual({ ridingSeconds: 0 });
    expect(state.riderWas).toBeNull();
    expect(state.atMs).toBe(0);
  });

  it('refuses a line without a rider', () => {
    expect(() => start([bot('b1'), bot('b2')])).toThrowError(
      expect.objectContaining({ code: 'line-invalid' }) as GroupRideError,
    );
  });
});

describe('one tick', () => {
  it('makes one draft call over every member in line order, the rider included, and hands the factors back by id', () => {
    const physics = standIn();
    const state = start();
    const tick = stepGroupRide(state, { elapsedSeconds: 0.5, rider: RIDER_AT }, roadOn(physics));
    // Each at the open road behind the one ahead (#3633): the front where it is,
    // and every other a wheel gap back from it, not the 2.4 m their front wheels are.
    const front = state.bots.b1?.distanceM as number;
    const gap = BOT_TACTIC_WHEEL_GAP_METRES;
    expect(physics.drafted).toHaveLength(1);
    const [placed] = physics.drafted as [readonly number[]];
    [front, front - gap, front - 2 * gap, front - 3 * gap].forEach((each, at) => {
      expect(placed[at]).toBeCloseTo(each, 12);
    });
    expect(tick.draft).toEqual({ b1: 1, b2: 0.6, you: 0.6, b3: 0.6 });
  });

  it('rides every bot through the physics at its own draft factor, for the tick', () => {
    const physics = standIn();
    const state = start();
    const tick = stepGroupRide(state, { elapsedSeconds: 0.5, rider: RIDER_AT }, roadOn(physics));
    expect(physics.advanced.map((call) => call.dragFactor)).toEqual([1, 0.6, 0.6]);
    expect(physics.advanced.map((call) => call.seconds)).toEqual([0.5, 0.5, 0.5]);
    expect(physics.advanced.map((call) => call.gradePercent)).toEqual([0, 0, 0]);
    expect(physics.advanced.map((call) => call.from)).toEqual(
      ['b1', 'b2', 'b3'].map((id) => ({
        distanceM: state.bots[id]?.distanceM,
        speedMps: GROUP_MPS,
      })),
    );
    // What comes back is what the physics answered, and what was ridden.
    physics.advanced.forEach((call, index) => {
      const id = ['b1', 'b2', 'b3'][index] as string;
      expect(tick.state.bots[id]?.powerWatts).toBe(call.powerWatts);
      expect(tick.state.bots[id]?.dragFactor).toBe(call.dragFactor);
      expect(tick.state.bots[id]?.distanceM).toBeGreaterThan(call.from.distanceM);
    });
  });

  it("rides each bot on the grade under that bot, and reads a wheel's surplus on the road under the wheel", () => {
    // Level to 120 m and 6 % beyond: b1 (130 m) climbs while b2 (104 m), the rider (100 m) and b3 (90 m) do not.
    // The rider is on b2's wheel (inside `NO_DROP_GAPPED_METRES`), so b2 is nobody's sweep.
    const hill = courseOf([
      [120, 0],
      [9_880, 6],
    ]);
    const physics = standIn();
    const form: GroupRideState = start();
    const at = (distanceM: number, id: string) => ({
      ...(form.bots[id] as NonNullable<typeof form.bots.b1>),
      distanceM,
    });
    const b1 = { ...at(130, 'b1'), powerWatts: physics.holdWatts(GROUP_MPS, 6, 1) + 30 };
    const state: GroupRideState = {
      ...form,
      bots: { b1, b2: at(104, 'b2'), b3: at(90, 'b3') },
    };
    const tick = stepGroupRide(
      state,
      { elapsedSeconds: 0.5, rider: RIDER_AT },
      { course: hill, plan: PLAN, physics },
    );
    const grades = physics.advanced.map((call) => call.gradePercent);
    expect(grades[0]).toBeCloseTo(6, 6);
    expect(grades[1]).toBeCloseTo(0, 6);
    expect(grades[2]).toBeCloseTo(0, 6);
    // b2 holds b1 at the gap: what holds b1's speed on b2's road, and the 30 W b1 is putting into speeding up on its own.
    const expected = botWheelWatts({
      gapMetres: 26,
      closingMetresPerSecond: 0,
      holdWatts: physics.holdWatts(GROUP_MPS, 0, 0.6) + 30,
      cpWatts: CP,
    });
    expect(tick.state.bots.b2?.powerWatts).toBeCloseTo(expected, 9);
  });

  it("rides the front at the plan's power at its odometer, with the ledger's correction", () => {
    const physics = standIn();
    const state = start();
    const frontAt = state.bots.b1?.distanceM as number;
    const onTime = stepGroupRide(state, { elapsedSeconds: 0.5, rider: RIDER_AT }, roadOn(physics));
    expect(onTime.state.bots.b1?.powerWatts).toBe(150 + (0 - frontAt / GROUP_MPS));
    const late = stepGroupRide(
      { ...state, ledger: { ridingSeconds: 40 } },
      { elapsedSeconds: 0.5, rider: RIDER_AT },
      roadOn(physics),
    );
    expect(late.state.bots.b1?.powerWatts).toBe(150 + (40 - frontAt / GROUP_MPS));
  });

  it('books the tick as riding time, moves the clock on, and reports the group speed the plan asks under the front', () => {
    const tick = stepGroupRide(
      start(),
      { elapsedSeconds: 0.5, rider: RIDER_AT },
      roadOn(standIn()),
    );
    expect(tick.state.ledger).toEqual({ ridingSeconds: 0.5 });
    expect(tick.state.atMs).toBe(500);
    expect(tick.groupSpeedMps).toBe(GROUP_MPS);
    expect(tick.rotation.state).toBe(tick.state.rotation);
    // #3305: and hands back what the rotation read, for the cue selector: the
    // line as the tick began, at the group's speed now.
    expect(tick.line.atMs).toBe(0);
    expect(tick.line.groupSpeedMps).toBe(GROUP_MPS);
    expect(tick.line.members.you).toEqual(RIDER_AT);
    expect(Object.keys(tick.line.members).sort()).toEqual(['b1', 'b2', 'b3', 'you']);
    expect(tick.line.climbAheadM).toBeNull();
    expect(tick.rotation.roles).toEqual({
      b1: 'on-front',
      b2: 'second-wheel',
      you: 'in-line',
      b3: 'last-wheel',
    });
  });

  it("holds a bot on a wheel by the lap race's wheel rule, on the member ahead of it in the line", () => {
    const physics = standIn();
    // b3's wheel is the rider: 0.2 m further up the road than the gap, and 0.02 m/s slower than b3.
    // The gap is the open road between them (#3633): from the rider's back wheel to b3's front one.
    const rider: MemberView = { distanceM: 100.2, speedMps: GROUP_MPS - 0.02 };
    const tick = stepGroupRide(start(), { elapsedSeconds: 0.5, rider }, roadOn(physics));
    const expected = botWheelWatts({
      gapMetres: groupWheelGapM(100.2, 100 - GROUP_LINE_SPACING_METRES),
      closingMetresPerSecond: GROUP_MPS - (GROUP_MPS - 0.02),
      holdWatts: physics.holdWatts(GROUP_MPS - 0.02, 0, 0.6),
      cpWatts: CP,
    });
    expect(expected).toBeGreaterThan(HOLD_SHELTERED);
    expect(tick.state.bots.b3?.powerWatts).toBeCloseTo(expected, 9);
    // b2's wheel is b1, exactly on the gap at its own speed: the feed-forward alone.
    expect(tick.state.bots.b2?.powerWatts).toBeCloseTo(HOLD_SHELTERED, 9);
  });

  it('never rides a bot over what its reserve pays for, and spends the reserve it rides on', () => {
    const state = start();
    const empty: GroupRideState = {
      ...state,
      bots: {
        ...state.bots,
        b1: {
          ...(state.bots.b1 as NonNullable<typeof state.bots.b1>),
          energy: { wbalJoules: 0, exhausted: true },
        },
      },
    };
    const weak: LineMember[] = [bot('b1', 100), bot('b2'), RIDER, bot('b3')];
    const withWeak: GroupRideState = {
      ...empty,
      rotation: { ...empty.rotation, line: weak },
    };
    const capped = stepGroupRide(
      withWeak,
      { elapsedSeconds: 1, rider: RIDER_AT },
      roadOn(standIn()),
    );
    expect(capped.state.bots.b1?.powerWatts).toBe(100);

    const fresh = startGroupRide({ line: weak, seed: 3, atMs: 0, rider: RIDER_AT });
    const spent = stepGroupRide(fresh, { elapsedSeconds: 1, rider: RIDER_AT }, roadOn(standIn()));
    const rode = spent.state.bots.b1?.powerWatts as number;
    expect(rode).toBeGreaterThan(100);
    expect(spent.state.bots.b1?.energy.wbalJoules).toBeCloseTo(20_000 - (rode - 100), 9);
  });
});

describe('the front, with somebody ahead of it on the road', () => {
  /** One tick with the rider `ahead` metres up the road from b1, the front, which rides at `frontSpeed`. */
  const tickWithRiderAhead = (frontSpeed: number, frontCp = CP) => {
    const physics = standIn();
    const state = start([bot('b1', frontCp), bot('b2'), RIDER, bot('b3')]);
    const b1 = { ...(state.bots.b1 as NonNullable<typeof state.bots.b1>), speedMps: frontSpeed };
    const rider: MemberView = { distanceM: b1.distanceM + 2, speedMps: GROUP_MPS };
    const tick = stepGroupRide(
      { ...state, bots: { ...state.bots, b1 } },
      { elapsedSeconds: 0.5, rider },
      roadOn(physics),
    );
    return { tick, call: physics.advanced[0] as Advanced };
  };

  it('rides no more than what holds the speed the rotation asks of it: it does not lift in the shelter', () => {
    const { tick, call } = tickWithRiderAhead(GROUP_MPS);
    expect(tick.draft.b1).toBe(0.6);
    expect(tick.rotation.demands.b1).toBe(GROUP_MPS);
    expect(call.powerWatts).toBeCloseTo(HOLD_SHELTERED, 9);
    expect(call.powerWatts).toBeLessThan(140);
    // A touch under it: what that speed costs, not its own, and 2 × CP for each m/s it is short.
    const under = tickWithRiderAhead(GROUP_MPS - 0.02).call;
    expect(under.powerWatts).toBeCloseTo(HOLD_SHELTERED + 2 * 0.02 * CP, 9);
  });

  it("still rides the plan's power where that is less", () => {
    // A strong bot half a metre a second under the speed it is asked: holding
    // it would take the rule's whole surge, 90 W over the feed-forward.
    const { call } = tickWithRiderAhead(GROUP_MPS - 0.5, 600);
    const planned = 150 - call.from.distanceM / GROUP_MPS;
    expect(HOLD_SHELTERED + 0.15 * 600).toBeGreaterThan(planned);
    expect(call.powerWatts).toBe(planned);
  });

  it('eases to nothing when it is over that speed, and does not sit up for it', () => {
    const { call } = tickWithRiderAhead(GROUP_MPS + 1);
    expect(call.powerWatts).toBe(0);
    expect(call.dragFactor).toBe(0.6);
  });
});

describe('the member aside', () => {
  /**
   * One tick inside a decision window, b1 aside in `role` and `ahead` metres
   * up the road from b3, the last wheel, riding the speed it was asked.
   */
  const tickAside = (role: 'drifting-back' | 'latching', ahead: number) => {
    const physics = standIn();
    const state = start();
    const asked = GROUP_MPS * 0.88;
    const b1 = {
      ...(state.bots.b1 as NonNullable<typeof state.bots.b1>),
      distanceM: (state.bots.b3?.distanceM as number) + ahead,
      speedMps: asked,
    };
    const tick = stepGroupRide(
      {
        ...state,
        bots: { ...state.bots, b1 },
        rotation: {
          ...state.rotation,
          phase: role === 'latching' ? 'latching' : 'changing',
          order: ['b2', 'you', 'b3'],
          aside: 'b1',
          nextWindowAtMs: 1_000,
          roles: { b1: role, b2: 'on-front', you: 'second-wheel', b3: 'last-wheel' },
          demands: { b1: asked, b2: GROUP_MPS, b3: GROUP_MPS },
        },
      },
      { elapsedSeconds: 0.5, rider: RIDER_AT },
      roadOn(physics),
    );
    expect(tick.rotation.roles.b1).toBe(role);
    return { asked, physics, call: physics.advanced[0] as Advanced };
  };

  it('drifting back a long way ahead of the last wheel, eases no more than the rotation asks', () => {
    // 8 m up the road the wheel rule would have it give up half its CP; the speed it is asked is held.
    const { asked, physics, call } = tickAside('drifting-back', 8);
    expect(call.dragFactor).toBe(1);
    expect(call.powerWatts).toBeCloseTo(physics.holdWatts(asked, 0, 1), 9);
  });

  it('drifting back close to the last wheel, comes onto it by the wheel rule: harder than its asked speed costs', () => {
    // Half a metre up the road from the last wheel, losing 0.96 m/s to it: the rule damps the approach.
    const { asked, physics, call } = tickAside('drifting-back', 0.5);
    expect(call.powerWatts).toBeGreaterThan(physics.holdWatts(asked, 0, 1) + 20);
  });

  it('latching, holds the last wheel by the wheel rule alone', () => {
    const { call } = tickAside('latching', 8);
    expect(call.powerWatts).toBe(0);
  });
});

describe("the wheel's surplus in the feed-forward", () => {
  it('adds what a bot ahead puts into speeding up, and nothing before its first tick', () => {
    const state = start();
    const withPower = (powerWatts: number | null): number => {
      const b1 = { ...(state.bots.b1 as NonNullable<typeof state.bots.b1>), powerWatts };
      const tick = stepGroupRide(
        { ...state, bots: { ...state.bots, b1 } },
        { elapsedSeconds: 0.5, rider: RIDER_AT },
        roadOn(standIn()),
      );
      return tick.state.bots.b2?.powerWatts as number;
    };
    // b1 rode at drag factor 1 before the first tick: 0.2 × 8³ holds its speed.
    const holding = 0.2 * GROUP_MPS * GROUP_MPS * GROUP_MPS;
    expect(withPower(null)).toBeCloseTo(HOLD_SHELTERED, 9);
    expect(withPower(holding)).toBeCloseTo(HOLD_SHELTERED, 9);
    expect(withPower(holding + 30)).toBeCloseTo(HOLD_SHELTERED + 30, 9);
    expect(withPower(holding - 30)).toBeCloseTo(HOLD_SHELTERED - 30, 9);
  });

  it("reads the rider's off their speed alone: what the change over the last tick is worth at a bot's mass", () => {
    const state = start();
    const behindTheRider = (riderWas: GroupRideState['riderWas']): number => {
      const tick = stepGroupRide(
        { ...state, riderWas },
        { elapsedSeconds: 0.5, rider: RIDER_AT },
        roadOn(standIn()),
      );
      return tick.state.bots.b3?.powerWatts as number;
    };
    expect(behindTheRider(null)).toBeCloseTo(HOLD_SHELTERED, 9);
    expect(behindTheRider({ speedMps: GROUP_MPS, elapsedSeconds: 0.5 })).toBeCloseTo(
      HOLD_SHELTERED,
      9,
    );
    // 0.1 m/s gained in half a second: 0.2 m/s² × 75 kg × 8 m/s = 120 W; held to the rule's surge over CP.
    expect(behindTheRider({ speedMps: GROUP_MPS - 0.01, elapsedSeconds: 0.5 })).toBeCloseTo(
      HOLD_SHELTERED + MASS * 0.02 * GROUP_MPS,
      9,
    );
    expect(behindTheRider({ speedMps: GROUP_MPS + 0.01, elapsedSeconds: 0.25 })).toBeCloseTo(
      HOLD_SHELTERED - MASS * 0.04 * GROUP_MPS,
      9,
    );
  });

  it("remembers the rider's speed and the tick's length for the next tick, and nothing else of them", () => {
    const rider: MemberView = Object.freeze({ distanceM: 100, speedMps: 7.5 });
    const tick = stepGroupRide(start(), { elapsedSeconds: 0.25, rider }, roadOn(standIn()));
    expect(tick.state.riderWas).toEqual({ speedMps: 7.5, elapsedSeconds: 0.25 });
    expect(Object.keys(tick.state.bots)).toEqual(['b1', 'b2', 'b3']);
    expect(rider).toEqual({ distanceM: 100, speedMps: 7.5 });
  });
});

describe('a bot asked for less than nothing', () => {
  /** One tick for b3, whose wheel is the rider, at these speeds, the rider at `riderAt` metres. */
  const tickWithRider = (riderSpeed: number, botSpeed = GROUP_MPS, riderAt = 100) => {
    const physics = standIn();
    const state = start();
    const b3 = { ...(state.bots.b3 as NonNullable<typeof state.bots.b3>), speedMps: botSpeed };
    const tick = stepGroupRide(
      { ...state, bots: { ...state.bots, b3 } },
      { elapsedSeconds: 0.5, rider: { distanceM: riderAt, speedMps: riderSpeed } },
      roadOn(physics),
    );
    return { tick, call: physics.advanced[2] as Advanced };
  };

  it('pedals nothing and sits up, by the share of the open air the missing watts are', () => {
    // Closing at 0.1 m/s: the rule asks 0.2 × CP under the feed-forward, 60 W under 61.4… less the rest.
    const { tick, call } = tickWithRider(GROUP_MPS - 0.1);
    const holdWatts = 0.2 * 0.6 * (GROUP_MPS - 0.1) ** 3;
    const wanted = holdWatts - 0.2 * CP;
    expect(wanted).toBeLessThan(0);
    const open = 0.2 * (1 - 0.6) * GROUP_MPS ** 3;
    expect(call.powerWatts).toBe(0);
    expect(call.dragFactor).toBeCloseTo(0.6 + 0.4 * (-wanted / open), 9);
    expect(tick.state.bots.b3?.dragFactor).toBe(call.dragFactor);
    expect(tick.draft.b3).toBe(0.6);
  });

  it("eases under its capacity floor on a wheel: the floor is a lap race bot's own, not a wheel's", () => {
    // A floor of 100 W is what a lap race plan gives a bot; a bot in the shelter of a wheel ahead may ride under it.
    const physics = standIn();
    const state = start([bot('b1'), bot('b2'), RIDER, bot('b3', CP, 100)]);
    const tick = stepGroupRide(
      state,
      { elapsedSeconds: 0.5, rider: { distanceM: 100, speedMps: GROUP_MPS - 2 } },
      roadOn(physics),
    );
    expect(tick.state.bots.b3?.powerWatts).toBe(0);
  });

  it('never takes more wind than the open air', () => {
    const { call } = tickWithRider(GROUP_MPS - 2);
    expect(call.powerWatts).toBe(0);
    expect(call.dragFactor).toBe(1);
  });

  it('keeps its draft factor at a standstill, where there is no wind to take', () => {
    // Its wheel is half a metre nearer than the gap is right, not yet overlapping
    // it: the rule asks for less than nothing.
    const { call, tick } = tickWithRider(0, 0, 99.5);
    expect(call.powerWatts).toBe(0);
    expect(call.dragFactor).toBe(0.6);
    expect(Number.isFinite(tick.state.bots.b3?.distanceM)).toBe(true);
  });

  it('rides at its draft factor whenever it pedals', () => {
    const { call } = tickWithRider(GROUP_MPS);
    expect(call.powerWatts).toBeGreaterThan(0);
    expect(call.dragFactor).toBe(0.6);
  });
});

describe('a held line down a descent brakes (#3406)', () => {
  /** −5 % all the way. */
  const DOWN = courseOf([[10_000, -5]]);
  /** The stand-in with gravity: a bot that pedals nothing on a descent speeds up. */
  const rolling = (): ReturnType<typeof standIn> => {
    const base = standIn();
    return {
      ...base,
      advance(from, powerWatts, gradePercent, seconds, dragFactor) {
        const plain = base.advance(from, powerWatts, gradePercent, seconds, dragFactor);
        const speedMps = Math.max(0, plain.speedMps - 0.0981 * gradePercent * seconds);
        return { distanceM: from.distanceM + speedMps * seconds, speedMps };
      },
    };
  };
  /** One tick of the line as `start()` forms it, every bot at `botSpeed`, the rider at 100 m. */
  const tickOn = (
    course: GroupRoad['course'],
    rider: MemberView,
    riderStopped: boolean,
    botSpeed = GROUP_MPS,
    physics = standIn(),
  ) => {
    const state = start();
    const bots = Object.fromEntries(
      Object.entries(state.bots).map(([id, each]) => [id, { ...each, speedMps: botSpeed }]),
    );
    const tick = stepGroupRide(
      { ...state, bots },
      { elapsedSeconds: 0.5, rider, riderStopped },
      { course, plan: PLAN, physics },
    );
    return { tick, physics };
  };
  const STOPPED: MemberView = { distanceM: 100, speedMps: 0 };
  /** What the physics gave `call` before any brake. */
  const unbraked = (call: Advanced): MemberView =>
    standIn().advance(call.from, call.powerWatts, call.gradePercent, call.seconds, call.dragFactor);

  it('waits for the stopped rider, and the front brakes off all it is asked to lose: it has no shelter to give up', () => {
    const { tick, physics } = tickOn(DOWN, STOPPED, true);
    expect(tick.state.noDrop.hold).toBe('waiting');
    expect(tick.groupSpeedMps).toBe(0);
    const call = physics.advanced[0] as Advanced;
    expect(call.dragFactor).toBe(1);
    // What holds nothing, closing at 8 m/s: the wheel rule's answer, under zero.
    const wanted = botWheelWatts({
      gapMetres: BOT_TACTIC_WHEEL_GAP_METRES,
      closingMetresPerSecond: GROUP_MPS,
      holdWatts: physics.holdWatts(0, -5, 1),
      cpWatts: CP,
    });
    expect(wanted).toBeLessThan(0);
    const free = unbraked(call);
    expect(tick.state.bots.b1?.distanceM).toBe(free.distanceM);
    expect(tick.state.bots.b1?.speedMps).toBeCloseTo(
      Math.max(0, free.speedMps + (wanted / (MASS * GROUP_MPS)) * 0.5),
      9,
    );
    expect(tick.state.bots.b1?.speedMps as number).toBeLessThan(free.speedMps);
  });

  it('sits up first, and brakes off only what sitting up cannot take', () => {
    const { tick, physics } = tickOn(DOWN, STOPPED, true);
    // b2 on b1's wheel at the gap, both at 8 m/s: what holds 8 m/s down the 5 % in its shelter.
    const wanted = botWheelWatts({
      gapMetres: BOT_TACTIC_WHEEL_GAP_METRES,
      closingMetresPerSecond: 0,
      holdWatts: physics.holdWatts(GROUP_MPS, -5, 0.6),
      cpWatts: CP,
    });
    const open = physics.holdWatts(GROUP_MPS, -5, 1) - physics.holdWatts(GROUP_MPS, -5, 0.6);
    expect(-wanted).toBeGreaterThan(open);
    const call = physics.advanced[1] as Advanced;
    expect(call.dragFactor).toBe(1);
    expect(tick.state.bots.b2?.speedMps).toBeCloseTo(
      unbraked(call).speedMps - ((-wanted - open) / (MASS * GROUP_MPS)) * 0.5,
      9,
    );
  });

  it('stands at rest on the descent while the line holds, where it would roll on: the brake holds the slope', () => {
    const { tick, physics } = tickOn(DOWN, STOPPED, true, 0, rolling());
    const before = start().bots;
    for (const [index, id] of ['b1', 'b2', 'b3'].entries()) {
      // Ridden as on the level: only what it pedals moves it, and here that is next to nothing.
      expect(physics.advanced[index]?.gradePercent).toBe(0);
      expect(tick.state.bots[id]?.speedMps).toBeCloseTo(0, 9);
      expect(tick.state.bots[id]?.distanceM).toBeCloseTo(before[id]?.distanceM as number, 9);
    }
    // Not held, the same bots roll: the brake is the held line's alone.
    const free = tickOn(DOWN, { distanceM: 100, speedMps: 0 }, false, 0, rolling()).tick;
    expect(free.state.noDrop.hold).toBeNull();
    expect(free.state.bots.b1?.speedMps as number).toBeGreaterThan(0);
  });

  it('does not brake down a descent in a line that waits for a rider who is riding: the brake is a stop’s alone', () => {
    // Since #3593 the line waits for any rider past 15 m, and riders follow it
    // there: braked for them down every descent, it fell far under the plan.
    // The line ahead of the rider, that is: b3, behind them, brakes for them (#4114, below).
    const behind: MemberView = { distanceM: 50, speedMps: GROUP_MPS };
    const riding = tickOn(DOWN, behind, false);
    expect(riding.tick.state.noDrop.hold).toBe('waiting');
    expect(riding.tick.state.noDrop.restarting).toBe(false);
    for (const [index, id] of ['b1', 'b2'].entries()) {
      const free = unbraked(riding.physics.advanced[index] as Advanced);
      expect(riding.tick.state.bots[id]).toMatchObject(free);
    }
    // The same rider stopped there: the line brakes.
    const stopped = tickOn(DOWN, { ...behind, speedMps: 0 }, true);
    expect(stopped.tick.state.bots.b1?.speedMps as number).toBeLessThan(
      unbraked(stopped.physics.advanced[0] as Advanced).speedMps,
    );
  });

  it('does not brake on the level, nor down a descent in a line that is not held', () => {
    // Ahead of the rider: b3, behind them, brakes for them on any road (#4114, below).
    const level = tickOn(COURSE, STOPPED, true);
    expect(level.tick.state.noDrop.hold).toBe('waiting');
    // Moving: ridden exactly as the physics gave it.
    for (const [index, id] of ['b1', 'b2'].entries()) {
      const free = unbraked(level.physics.advanced[index] as Advanced);
      expect(level.tick.state.bots[id]).toMatchObject(free);
    }
    // Riding on the wheel down the descent: nothing held, and nothing braked, though b2 is asked for less than nothing.
    const riding = tickOn(DOWN, RIDER_AT, false);
    expect(riding.tick.state.noDrop.hold).toBeNull();
    for (const [index, id] of ['b1', 'b2'].entries()) {
      const free = unbraked(riding.physics.advanced[index] as Advanced);
      expect(riding.tick.state.bots[id]).toMatchObject(free);
    }
    expect(riding.physics.advanced[1]?.powerWatts).toBe(0);
  });
});

describe('the bots behind the rider never ride through them, nor stop in the road for them (#4114)', () => {
  /** −5 % all the way, and +4 % all the way. */
  const DOWN = courseOf([[10_000, -5]]);
  const UP = courseOf([[10_000, 4]]);
  /**
   * The stand-in with the gravity its own `holdWatts` prices, 5 N a per cent: a bot that pedals
   * nothing speeds up down a descent and stops on a climb.
   */
  const rolling = (): ReturnType<typeof standIn> => {
    const base = standIn();
    return {
      ...base,
      advance(from, powerWatts, gradePercent, seconds, dragFactor) {
        const plain = base.advance(from, powerWatts, gradePercent, seconds, dragFactor);
        const speedMps = Math.max(0, plain.speedMps - ((5 * gradePercent) / MASS) * seconds);
        return { distanceM: from.distanceM + speedMps * seconds, speedMps };
      },
    };
  };
  /** What the physics gave `call` before any brake. */
  const unbraked = (call: Advanced): MemberView =>
    standIn().advance(call.from, call.powerWatts, call.gradePercent, call.seconds, call.dragFactor);

  it.each([
    ['down a descent', DOWN],
    ['on the level', COURSE],
  ])(
    'brakes off what sitting up cannot, %s, closing on a rider who is riding slower: the line ahead does not',
    (_road, course) => {
      const physics = standIn();
      // The rider brakes to 4 m/s in a line riding 8: b3, a place behind them and 10 cm inside its
      // wheel gap, is closing at 4 m/s.
      const rider: MemberView = { distanceM: 99.9, speedMps: GROUP_MPS / 2 };
      const tick = stepGroupRide(
        start(),
        { elapsedSeconds: 0.5, rider },
        { course, plan: PLAN, physics },
      );
      expect(tick.state.noDrop.hold).toBeNull();
      const call = physics.advanced[2] as Advanced;
      // Asked for less than nothing, and sitting up all it can.
      expect(call.powerWatts).toBe(0);
      expect(call.dragFactor).toBe(1);
      expect(tick.state.bots.b3?.speedMps as number).toBeLessThan(unbraked(call).speedMps);
      // b1 and b2, ahead of the rider, are ridden as the physics gave them.
      for (const [index, id] of ['b1', 'b2'].entries()) {
        expect(tick.state.bots[id]).toMatchObject(unbraked(physics.advanced[index] as Advanced));
      }
    },
  );

  it('keeps a bot seated behind a rider who brakes down a descent behind them, tick after tick', () => {
    // The screen rider's rolling ride (#4114): the rider brakes to hold 8 m/s down a 5 %
    // descent, where a bot that pedals nothing speeds up. Unbraked, the bot behind them rolled
    // past them and on.
    const physics = rolling();
    const road: GroupRoad = { course: DOWN, plan: PLAN, physics };
    let state = start();
    let rider: MemberView = RIDER_AT;
    for (let each = 0; each < 60; each += 1) {
      state = stepGroupRide(state, { elapsedSeconds: 0.5, rider }, road).state;
      rider = { distanceM: rider.distanceM + GROUP_MPS * 0.5, speedMps: GROUP_MPS };
      expect(state.rotation.order.indexOf('b3')).toBeGreaterThan(
        state.rotation.order.indexOf('you'),
      );
      expect(state.bots.b3?.distanceM as number).toBeLessThan(rider.distanceM);
    }
  });

  it('eases back to the wheel it has rolled past, up a climb, and never stops in the road for it', () => {
    // b3 is seated behind the rider and 100 m up the road of them, past the reach, on a 4 % climb: the split
    // line of #4114. The rider holds b2's wheel. On the wheel rule alone b3 was asked what holds
    // the rider's speed less half its CP, nothing, and stood in the road for a wheel 100 m back.
    const physics = rolling();
    const road: GroupRoad = { course: UP, plan: PLAN, physics };
    const formed = start();
    let state: GroupRideState = {
      ...formed,
      bots: {
        ...formed.bots,
        b3: { ...(formed.bots.b3 as NonNullable<typeof formed.bots.b3>), distanceM: 200 },
      },
    };
    const slowest: number[] = [];
    const gaps: number[] = [];
    for (let each = 0; each < 120; each += 1) {
      const wheel = state.bots.b2 as NonNullable<typeof state.bots.b2>;
      const rider: MemberView = {
        distanceM: wheel.distanceM - GROUP_LINE_SPACING_METRES,
        speedMps: wheel.speedMps,
      };
      state = stepGroupRide(state, { elapsedSeconds: 0.5, rider }, road).state;
      expect(state.rotation.order.indexOf('b3')).toBeGreaterThan(
        state.rotation.order.indexOf('you'),
      );
      slowest.push(state.bots.b3?.speedMps as number);
      gaps.push((state.bots.b3?.distanceM as number) - rider.distanceM);
    }
    // Still up the road of the rider after a minute, and moving the whole time.
    expect(Math.min(...slowest)).toBeGreaterThan(1);
    // And easing back to its wheel, not riding on up the road: the gap shrinks.
    expect(gaps.at(-1) as number).toBeLessThan((gaps[0] as number) - 10);
  });

  it('far up the road of its wheel on the level, sits up and lets the line come to it, and is not held at the drift speed', () => {
    // The sweep-wheel riders' hilly ride (#4116's cycle 3 review): b3, seated behind the
    // rider, rolled 1.3 km up the road of them down a descent while they stood. On the level
    // after it, held at the speed a bot aside drifts back at, the line closed on it at the ease
    // share of its speed, 1 m/s, and the rider finished 700 m behind it. Off a climb, a bot that
    // sits up rolls on and does not stop in the road: the line comes up to it.
    const LEVEL = courseOf([[10_000, 0]]);
    const physics = rolling();
    const road: GroupRoad = { course: LEVEL, plan: PLAN, physics };
    const formed = start();
    let state: GroupRideState = {
      ...formed,
      bots: {
        ...formed.bots,
        b3: { ...(formed.bots.b3 as NonNullable<typeof formed.bots.b3>), distanceM: 1_100 },
      },
    };
    const gaps: number[] = [];
    for (let each = 0; each < 120; each += 1) {
      const wheel = state.bots.b2 as NonNullable<typeof state.bots.b2>;
      const rider: MemberView = {
        distanceM: wheel.distanceM - GROUP_LINE_SPACING_METRES,
        speedMps: wheel.speedMps,
      };
      state = stepGroupRide(state, { elapsedSeconds: 0.5, rider }, road).state;
      expect(state.rotation.order.indexOf('b3')).toBeGreaterThan(
        state.rotation.order.indexOf('you'),
      );
      gaps.push((state.bots.b3?.distanceM as number) - rider.distanceM);
    }
    // Over the minute the line closed on it faster than on a bot drifting back at the ease
    // share of the line's speed, and it was still rolling at the end of it.
    expect((gaps[0] as number) - (gaps.at(-1) as number)).toBeGreaterThan(
      2 * ROTATION_EASE_SHARE * GROUP_MPS * 60,
    );
    expect(state.bots.b3?.speedMps as number).toBeGreaterThan(0);
  });

  it.each([
    ['on the level', 0, 1.5],
    ['on a false flat', -0.3, 1.5],
    ['on the level, behind a wheel slower than walking pace', 0, 0.5],
  ])(
    'past the crest of a climb its wheel is crawling up, %s, rolls on and does not stand in the road for it',
    (_road, grade, crawlMps) => {
      // #4116's cycle 4 review: the rider crawls up a 6 % climb (1.5 m/s in the review), and b3, seated behind
      // them, is 300 m up the road past the crest. Its own road is not a climb, so the ease-back
      // floor was off; behind a crawling wheel the wheel rule asked for nothing, and rolling
      // resistance stood it in the road until the rider came. A stand-in with 3 N of rolling
      // resistance, more than the false flat's 1.5 N of gravity, so a bot that pedals nothing stops.
      const RESISTANCE_NEWTONS = 3;
      const base = rolling();
      const physics: GroupPhysics = {
        ...base,
        holdWatts: (speed, gradePercent, k) =>
          base.holdWatts(speed, gradePercent, k) + RESISTANCE_NEWTONS * speed,
        advance(from, powerWatts, gradePercent, seconds, dragFactor) {
          const plain = base.advance(from, powerWatts, gradePercent, seconds, dragFactor);
          const speedMps = Math.max(0, plain.speedMps - (RESISTANCE_NEWTONS / MASS) * seconds);
          return { distanceM: from.distanceM + speedMps * seconds, speedMps };
        },
      };
      const road: GroupRoad = {
        course: courseOf([
          [400, 6],
          [10_000, grade],
        ]),
        plan: PLAN,
        physics,
      };
      let rider: MemberView = { distanceM: 100, speedMps: crawlMps };
      const formed = start(LINE, rider);
      let state: GroupRideState = {
        ...formed,
        bots: {
          ...formed.bots,
          b3: { ...(formed.bots.b3 as NonNullable<typeof formed.bots.b3>), distanceM: 700 },
        },
      };
      const slowest: number[] = [];
      const gaps: number[] = [];
      for (let each = 0; each < 480; each += 1) {
        state = stepGroupRide(state, { elapsedSeconds: 0.25, rider }, road).state;
        rider = { distanceM: rider.distanceM + crawlMps * 0.25, speedMps: crawlMps };
        expect(state.rotation.order.indexOf('b3')).toBeGreaterThan(
          state.rotation.order.indexOf('you'),
        );
        slowest.push(state.bots.b3?.speedMps as number);
        gaps.push((state.bots.b3?.distanceM as number) - rider.distanceM);
      }
      // Rolling the whole two minutes, at walking pace or the wheel's crawl, the lower...
      expect(Math.min(...slowest)).toBeGreaterThan(Math.min(GROUP_LEAST_ROLLING_MPS, crawlMps) / 2);
      // ...and no faster than the rider crawling up to it: it does not roll away from them.
      expect(gaps.at(-1) as number).toBeLessThan((gaps[0] as number) + 1);
    },
  );

  it('does not brake behind a rider on the front, who sets the line’s pace', () => {
    // The rider is on the front and brakes to 4 m/s; b1, on their wheel and 10 cm inside its
    // wheel gap, is closing at 4 m/s. Braking there held the line behind a rider pulling away
    // from rest (`group-no-drop.test.ts`, the five-minute stop): it sits up and no more.
    const physics = standIn();
    const formed = start();
    const state: GroupRideState = {
      ...formed,
      rotation: {
        ...formed.rotation,
        order: ['you', ...formed.rotation.order.filter((id) => id !== 'you')],
      },
    };
    const b1 = state.bots.b1 as NonNullable<typeof state.bots.b1>;
    const rider: MemberView = {
      distanceM: b1.distanceM + GROUP_BIKE_LENGTH_METRES + BOT_TACTIC_WHEEL_GAP_METRES - 0.1,
      speedMps: GROUP_MPS / 2,
    };
    const tick = stepGroupRide(state, { elapsedSeconds: 0.5, rider }, roadOn(physics));
    expect(tick.state.rotation.order[0]).toBe('you');
    expect(tick.state.rotation.order[1]).toBe('b1');
    const call = physics.advanced[0] as Advanced;
    expect(call.powerWatts).toBe(0);
    expect(tick.state.bots.b1).toMatchObject(unbraked(call));
  });
});

describe('no-drop (#3301)', () => {
  /** The bots as `start()` forms them up: b1 104.8 m, b2 102.4 m, b3 97.6 m, all at 8 m/s. */
  const FRONT_M = 100 + 2 * GROUP_LINE_SPACING_METRES;
  const tick = (
    rider: MemberView,
    state: GroupRideState = start(),
    more: Partial<GroupRoad> & { readonly riderStopped?: boolean } = {},
  ) => {
    const physics = standIn();
    const { riderStopped, ...road } = more;
    const answer = stepGroupRide(
      state,
      { elapsedSeconds: 0.5, rider, ...(riderStopped === undefined ? {} : { riderStopped }) },
      { ...roadOn(physics), ...road },
    );
    return { answer, physics };
  };
  const withBot = (state: GroupRideState, id: string, at: Partial<MemberView>): GroupRideState => ({
    ...state,
    bots: {
      ...state.bots,
      [id]: { ...(state.bots[id] as NonNullable<typeof state.bots.b1>), ...at },
    },
  });

  it('starts with the rule before its first window, and nothing held', () => {
    const state = start();
    // A ride begins as a stop ends: setting off (#3593).
    expect(state.noDrop).toEqual(startNoDrop(0, true));
    expect(state.noDrop.setOffSinceMs).toBe(0);
    expect(startNoDrop(0).setOffSinceMs).toBeNull();
    expect(state.heldFromM).toBeNull();
  });

  it('rides the sweep to a wheel gap ahead of the rider at the rider’s speed, not on the wheel ahead of it', () => {
    // The rider 11 m off b1 with b2, their sweep, half a metre of open road ahead of them,
    // b2 at 7.01 m/s to their 7: inside the wheel band but not keeping up with
    // it, so not towed (#3498).
    const sweeping: NoDropState = { ...startNoDrop(0), standing: 'gapped', sweep: 'b2' };
    const state = withBot({ ...start(), noDrop: sweeping }, 'b2', {
      distanceM: 94.25,
      speedMps: 7.01,
    });
    const { answer, physics } = tick({ distanceM: 92, speedMps: 7 }, state);
    expect(answer.state.noDrop).toMatchObject({ standing: 'gapped', sweep: 'b2', hold: null });
    expect(answer.rotation.roles.you).toBe('gapped');
    // The wheel rule on a place two of the line's places up the road from the rider: 0.8 m ahead of b2.
    const expected = botWheelWatts({
      gapMetres: groupWheelGapM(92 + 2 * GROUP_LINE_SPACING_METRES, 94.25),
      closingMetresPerSecond: 0.01,
      holdWatts: physics.holdWatts(7, 0, 0.6),
      cpWatts: CP,
    });
    expect(expected).toBeGreaterThan(0);
    expect(answer.state.bots.b2?.powerWatts).toBeCloseTo(expected, 9);
    // On b1's wheel, 8.8 m and 1 m/s up the road, it would ride the rule's whole surge.
    expect(expected).toBeLessThan(physics.holdWatts(GROUP_MPS, 0, 0.6));
    // The rest of the line does not ease: the plan's speed, and the plan's power on the front.
    expect(answer.groupSpeedMps).toBe(GROUP_MPS);
    expect(answer.state.bots.b1?.powerWatts).toBe(150 - FRONT_M / GROUP_MPS);
    expect(answer.state.ledger).toEqual({ ridingSeconds: 0.5 });
  });

  it('reads the sweep the rider’s change of speed, as any bot on their wheel does', () => {
    // b2 at 7.01 m/s to the rider's 7: not keeping up with it, so not towed (#3498).
    const sweeping: NoDropState = { ...startNoDrop(0), standing: 'gapped', sweep: 'b2' };
    const state = withBot(
      { ...start(), noDrop: sweeping, riderWas: { speedMps: 6.9, elapsedSeconds: 0.5 } },
      'b2',
      { distanceM: 94.25, speedMps: 7.01 },
    );
    const { answer, physics } = tick({ distanceM: 92, speedMps: 7 }, state);
    const expected = botWheelWatts({
      gapMetres: 0.8,
      closingMetresPerSecond: 0.01,
      // 0.1 m/s gained in half a second, at a bot's mass and their 7 m/s.
      holdWatts: physics.holdWatts(7, 0, 0.6) + MASS * 0.2 * 7,
      cpWatts: CP,
    });
    expect(answer.state.bots.b2?.powerWatts).toBeCloseTo(expected, 9);
  });

  it('#3498: tows a rider who keeps up on its wheel back to the line, over their speed by the tow share, never past the wheel ahead', () => {
    // The rider half a metre behind b2, their sweep, at its 7.8 m/s: on its
    // wheel, keeping up, and within the tow's share of the line's 8 m/s.
    const v = 7.8;
    const sweeping: NoDropState = { ...startNoDrop(0), standing: 'gapped', sweep: 'b2' };
    const state = withBot({ ...start(), noDrop: sweeping }, 'b2', {
      distanceM: 94.25,
      speedMps: v,
    });
    const towed = tick({ distanceM: 92, speedMps: v }, state);
    expect(towed.answer.state.noDrop).toMatchObject({ sweep: 'b2', towing: true });
    const { physics } = towed;
    const towMps = v * (1 + NO_DROP_SWEEP_TOW_SHARE);
    const tow = botWheelWatts({
      gapMetres: BOT_TACTIC_WHEEL_GAP_METRES,
      closingMetresPerSecond: v - towMps,
      holdWatts: physics.holdWatts(towMps, 0, 0.6),
      cpWatts: CP,
    });
    const sitting = botWheelWatts({
      gapMetres: groupWheelGapM(92 + 2 * GROUP_LINE_SPACING_METRES, 94.25),
      closingMetresPerSecond: 0,
      holdWatts: physics.holdWatts(v, 0, 0.6),
      cpWatts: CP,
    });
    // Over what sits at their speed, and under the tow: the wheel rule toward
    // b1, 8.8 m up the road, caps it, as it never takes them past that wheel.
    const ridden = towed.answer.state.bots.b2?.powerWatts as number;
    expect(ridden).toBeGreaterThan(sitting + 25);
    expect(ridden).toBeLessThan(tow - 1);
    // Behind the band, a metre and a half back, it sits for them at their speed as before.
    const behind = tick({ distanceM: 91, speedMps: v }, state).answer;
    expect(behind.state.noDrop.towing).toBe(false);
    // Slower than the line by more than the tow's share: no tow is offered.
    const slow = withBot(state, 'b2', { speedMps: 7 });
    expect(tick({ distanceM: 92, speedMps: 7 }, slow).answer.state.noDrop.towing).toBe(false);
  });

  it('holds the line for a rider off the back: the eased speed is the group’s speed now, and what the bots are asked', () => {
    // 30.65 m behind b2 at 8 m/s: 3.83 s of the 10 s at which the ease is whole.
    // The line already eased down to it (#3593): how it gets there is below.
    const eased = GROUP_MPS * (1 - 30.65 / 80);
    const { answer } = tick(
      { distanceM: 70, speedMps: GROUP_MPS },
      { ...start(), easeShare: 1 - 30.65 / 80 },
    );
    expect(answer.state.rotation.phase).toBe('waiting');
    expect(answer.rotation.roles.you).toBe('off-the-back');
    expect(answer.groupSpeedMps).toBeCloseTo(eased, 9);
    expect(answer.rotation.demands.b1).toBe(answer.groupSpeedMps);
    expect(answer.state.noDrop).toMatchObject({ hold: 'waiting', sweep: 'b2' });
    // Over that speed, the front pedals nothing.
    expect(answer.state.bots.b1?.powerWatts).toBe(0);
  });

  it('rides the front of a held line at what holds the eased speed, and never over the plan’s power', () => {
    const eased = GROUP_MPS * (1 - 30.65 / 80);
    const rider = { distanceM: 70, speedMps: GROUP_MPS };
    // At the eased speed already: the feed-forward and no correction.
    const { answer, physics } = tick(
      rider,
      withBot({ ...start(), easeShare: 1 - 30.65 / 80 }, 'b1', { speedMps: eased }),
    );
    const held = physics.holdWatts(eased, 0, 1);
    expect(held).toBeLessThan(150 - FRONT_M / GROUP_MPS);
    expect(answer.state.bots.b1?.powerWatts).toBeCloseTo(held, 9);
    // A rider coming back at 16 m/s: the line is held at the plan's 8 m/s, no faster. A front
    // a long way under that would surge by the wheel rule: the plan's power is the most it rides.
    const slow = tick({ distanceM: 70, speedMps: 16 }, withBot(start(), 'b1', { speedMps: 1 }));
    expect(slow.answer.groupSpeedMps).toBe(GROUP_MPS);
    expect(physics.holdWatts(GROUP_MPS, 0, 1) + 0.15 * CP).toBeGreaterThan(
      150 - FRONT_M / GROUP_MPS,
    );
    expect(slow.answer.state.bots.b1?.powerWatts).toBe(150 - FRONT_M / GROUP_MPS);
  });

  it('waits for a rider who has stopped though they are on a wheel', () => {
    const riding = tick({ distanceM: 100, speedMps: 5 });
    expect(riding.answer.state.rotation.phase).toBe('steady');
    const stopped = tick({ distanceM: 100, speedMps: 5 }, start(), { riderStopped: true });
    expect(stopped.answer.state.rotation.phase).toBe('waiting');
    expect(stopped.answer.groupSpeedMps).toBeCloseTo(5 * (1 - 0.65 / 50), 9);
    expect(stopped.answer.rotation.roles.you).toBe('in-line');
  });

  it('books a tick held for a stopped rider as paused, and the road covered in it at the plan’s own time', () => {
    const off = { distanceM: 70, speedMps: GROUP_MPS };
    const first = tick(off, start(), { riderStopped: true }).answer;
    expect(first.state.ledger).toEqual({ ridingSeconds: 0 });
    expect(first.state.heldFromM).toBe(FRONT_M);
    // Half a second on, inside the window: still held. The first tick's road is booked now.
    const frontNow = first.state.bots.b1?.distanceM as number;
    const second = tick(off, first.state, { riderStopped: true }).answer;
    expect(second.state.ledger.ridingSeconds).toBeCloseTo((frontNow - FRONT_M) / GROUP_MPS, 12);
    expect(second.state.ledger.ridingSeconds).toBeLessThan(0.5);
    expect(second.state.heldFromM).toBe(frontNow);
  });

  it('books a tick the line waits for a riding rider as riding time: the group is late by the wait (#3593)', () => {
    // A minute of waiting for a rider who is riding, and still 10 s and more behind.
    const off = { distanceM: 0, speedMps: GROUP_MPS };
    let state = start();
    for (let at = 0; at < 120; at += 1) {
      const { answer } = tick(off, state);
      expect(answer.state.noDrop.hold).toBe('waiting');
      expect(answer.state.heldFromM).toBeNull();
      state = answer.state;
    }
    expect(state.ledger).toEqual({ ridingSeconds: 60 });
    // Late by the minute less the plan's time for the road the front covered in it.
    const frontM = state.bots.b1?.distanceM as number;
    const late = state.ledger.ridingSeconds - PLAN.plannedSecondsAt(frontM);
    // The stand-in bots coast down slowly, so most of the minute is road covered.
    expect(late).toBeGreaterThan(5);
    expect(late).toBeCloseTo(60 - frontM / GROUP_MPS, 9);
  });

  it('rides the plan’s un-chased power after a stop: the group is as late as it was before it', () => {
    const off = { distanceM: 70, speedMps: GROUP_MPS };
    // Every bot at 2 m/s as the wait begins, so the second it waits is mostly lost.
    const slow = ['b1', 'b2', 'b3'].reduce(
      (state, id) => withBot(state, id, { speedMps: 2 }),
      start(),
    );
    const first = tick(off, slow, { riderStopped: true }).answer;
    const second = tick(off, first.state, { riderStopped: true }).answer;
    // The rider is back on b2's wheel at the next window, and has been for the release time:
    // the line is released.
    const b2 = second.state.bots.b2 as NonNullable<typeof second.state.bots.b2>;
    const frontAfter = second.state.bots.b1?.distanceM as number;
    // A line that stopped with the rider sets off with them: the tick the stop's hold
    // ends it is asked the plan's speed again, not 2 % a second up from where it stood.
    expect(second.state.easeShare).toBeLessThan(0.7);
    expect(second.state.noDrop.restarting).toBe(true);
    const third = tick(
      { distanceM: b2.distanceM - 0.65, speedMps: GROUP_MPS },
      { ...second.state, noDrop: { ...second.state.noDrop, backSinceMs: -3_000 } },
    );
    expect(third.answer.state.noDrop.hold).toBeNull();
    expect(third.answer.groupSpeedMps).toBe(GROUP_MPS);
    expect(third.answer.state.easeShare).toBe(1);
    // #3298's plan, read back: 150 W and a watt for each second late. A second of
    // stopping changed nothing: it is as late as on the start line, −FRONT_M / 8 s.
    expect(third.answer.state.bots.b1?.powerWatts).toBeCloseTo(150 - FRONT_M / GROUP_MPS, 9);
    // Chased, it would ride a watt more for each second the stop cost: the second
    // it took, less the plan's time for the road the line rolled over in it.
    const chased = 150 + (1 - frontAfter / GROUP_MPS);
    expect(chased - (150 - FRONT_M / GROUP_MPS)).toBeGreaterThan(0.5);
    // Still getting back up to speed, at 2 m/s of the plan's 8: that is not riding time either.
    expect(third.answer.state.ledger.ridingSeconds).toBeCloseTo(
      (frontAfter - FRONT_M) / GROUP_MPS,
      12,
    );
    expect(third.answer.state.heldFromM).toBe(frontAfter);
    // Back at 98 % of the plan's speed, the tick is booked whole on top of the road so far.
    const upToSpeed = withBot(third.answer.state, 'b1', { speedMps: 0.98 * GROUP_MPS });
    const frontNow = upToSpeed.bots.b1?.distanceM as number;
    const fourth = tick({ distanceM: b2.distanceM - 0.65, speedMps: GROUP_MPS }, upToSpeed);
    expect(fourth.answer.state.heldFromM).toBeNull();
    expect(fourth.answer.state.ledger.ridingSeconds).toBeCloseTo(
      (frontNow - FRONT_M) / GROUP_MPS + 0.5,
      12,
    );
    // A touch under it, not yet.
    const nearly = withBot(third.answer.state, 'b1', { speedMps: 0.979 * GROUP_MPS });
    expect(
      tick({ distanceM: b2.distanceM - 0.65, speedMps: GROUP_MPS }, nearly).answer.state.heldFromM,
    ).toBe(frontNow);
  });

  it('rides the line at its cruise share once one is cut: the plan’s speed by it, an eased speed, and not booked', () => {
    // Three quarters of the plan's speed, the line already down to it, the rider on b2's wheel.
    const paced: NoDropState = { ...startNoDrop(0), paceShare: 0.75 };
    const { answer } = tick(
      { distanceM: 100, speedMps: 6 },
      { ...start(), noDrop: paced, easeShare: 0.75 },
    );
    expect(answer.state.noDrop.hold).toBeNull();
    expect(answer.state.rotation.phase).toBe('steady');
    expect(answer.groupSpeedMps).toBeCloseTo(GROUP_MPS * 0.75, 9);
    expect(answer.rotation.demands.b1).toBe(answer.groupSpeedMps);
    // At the plan's 8 m/s the front is over that: it pedals nothing.
    expect(answer.state.bots.b1?.powerWatts).toBe(0);
    // A pace cut for the rider is the rider's ride: not riding time for the plan.
    expect(answer.state.ledger).toEqual({ ridingSeconds: 0 });
    expect(answer.state.heldFromM).toBe(FRONT_M);
  });

  describe('the speed asked changes slowly (#3593, the owner’s ruling of 2026-12-01)', () => {
    it('falls by no more than 3 % of the plan’s speed a second when a hold begins, down to the held speed', () => {
      expect(GROUP_EASE_DOWN_PER_SECOND).toBe(0.03);
      const off = { distanceM: 70, speedMps: GROUP_MPS };
      const first = tick(off).answer;
      expect(first.state.noDrop.hold).toBe('waiting');
      // What no-drop asks is 30.65 m of the 80 m under the rider's speed: 4.9 m/s, at once.
      expect(first.state.noDrop.easedSpeedMps).toBeCloseTo(GROUP_MPS * (1 - 30.65 / 80), 9);
      // What the bots are asked is half a second's 3 % under the plan's.
      expect(first.groupSpeedMps).toBeCloseTo(GROUP_MPS * (1 - 0.03 * 0.5), 12);
      expect(first.rotation.demands.b1).toBe(first.groupSpeedMps);
      let state = first.state;
      let last = first.groupSpeedMps;
      for (let at = 1; at < 60; at += 1) {
        // The rider keeps their distance behind the front, so the held speed stays.
        const frontM = state.bots.b1?.distanceM as number;
        const { answer } = tick({ distanceM: frontM - 31.3, speedMps: GROUP_MPS }, state);
        expect(last - answer.groupSpeedMps).toBeLessThanOrEqual(GROUP_MPS * 0.03 * 0.5 + 1e-12);
        last = answer.groupSpeedMps;
        state = answer.state;
      }
      expect(last).toBeLessThan(0.7 * GROUP_MPS);
      expect(last).toBeCloseTo(state.noDrop.easedSpeedMps as number, 9);
    });

    it('rises by no more than 2 % a second once the line is released or its pace comes back', () => {
      expect(GROUP_EASE_UP_PER_SECOND).toBe(0.02);
      const { answer } = tick(RIDER_AT, { ...start(), easeShare: 0.5 });
      expect(answer.state.noDrop.hold).toBeNull();
      expect(answer.state.noDrop.easedSpeedMps).toBeNull();
      expect(answer.groupSpeedMps).toBeCloseTo(GROUP_MPS * (0.5 + 0.02 * 0.5), 12);
      expect(answer.state.easeShare).toBeCloseTo(0.51, 12);
      // Still eased, so the front rides what holds that speed and not the plan's power.
      expect(answer.state.bots.b1?.powerWatts).toBe(0);
      // And at the plan's speed again it is not eased at all.
      const whole = tick(RIDER_AT, { ...start(), easeShare: 0.995 }).answer;
      expect(whole.groupSpeedMps).toBe(GROUP_MPS);
      expect(whole.state.easeShare).toBe(1);
    });

    it('follows the held speed up at once while the line holds for a rider coming back', () => {
      // A line nearly stopped, and the rider 30.65 m back at the plan's speed.
      const { answer } = tick(
        { distanceM: 70, speedMps: GROUP_MPS },
        { ...start(), easeShare: 0.1 },
      );
      expect(answer.state.noDrop).toMatchObject({ hold: 'waiting', softWait: false });
      expect(answer.groupSpeedMps).toBeCloseTo(GROUP_MPS * (1 - 30.65 / 80), 9);
    });

    it('has the line at a stopped rider’s speed at once: a stop is not a swing', () => {
      const stopped = tick({ distanceM: 100, speedMps: 2 }, start(), { riderStopped: true });
      expect(stopped.answer.groupSpeedMps).toBeCloseTo(2 * (1 - 0.65 / 20), 9);
      expect(stopped.answer.state.easeShare).toBeCloseTo((2 * (1 - 0.65 / 20)) / GROUP_MPS, 12);
    });
  });

  describe('the make-up (#3593, the owner’s ruling of 2026-12-01)', () => {
    /** A plan whose front power says how much of the make-up it was asked: 150 W and 100 W for the whole of it. */
    const asking: GroupPlan = {
      ...PLAN,
      powerAt: (_odometer: number, _ledger: GroupLedger, makeUp = 0) => watts(150 + 100 * makeUp),
    };
    const share = (state: GroupRideState): number =>
      ((state.bots.b1?.powerWatts as number) - 150) / 100;

    it('comes on over 20 s for a rider on a wheel at the plan’s pace, and is whole from then on', () => {
      expect(GROUP_MAKEUP_ON_SECONDS).toBe(20);
      let state = start();
      for (let at = 1; at <= 50; at += 1) {
        const frontM = state.bots.b1?.distanceM as number;
        const rider = { distanceM: frontM - 1.3, speedMps: GROUP_MPS };
        state = tick(rider, state, { plan: asking }).answer.state;
        const expected = Math.min(1, (at * 0.5) / GROUP_MAKEUP_ON_SECONDS);
        expect(state.makeUpShare).toBeCloseTo(expected, 9);
        expect(share(state)).toBeCloseTo(expected, 9);
      }
      expect(state.makeUpShare).toBe(1);
    });

    it('goes in 5 s once the rider is off the wheel, held for, at a cut pace or on the front', () => {
      expect(GROUP_MAKEUP_OFF_SECONDS).toBe(5);
      const whole = { ...start(), makeUpShare: 1 };
      // Gapped: 10 m behind b2.
      const gapped = tick({ distanceM: 90.65, speedMps: GROUP_MPS }, whole, { plan: asking });
      expect(gapped.answer.state.noDrop.standing).toBe('gapped');
      expect(gapped.answer.state.makeUpShare).toBeCloseTo(0.9, 12);
      expect(share(gapped.answer.state)).toBeCloseTo(0.9, 9);
      // Held for: stopped in their seat.
      const held = tick(RIDER_AT, whole, { plan: asking, riderStopped: true });
      expect(held.answer.state.makeUpShare).toBeCloseTo(0.9, 12);
      // A cut pace.
      const cut = tick(
        RIDER_AT,
        { ...whole, noDrop: { ...startNoDrop(0), paceShare: 0.96 }, easeShare: 0.96 },
        { plan: asking },
      );
      expect(cut.answer.state.makeUpShare).toBeCloseTo(0.9, 12);
      // The line still coming back up to its pace.
      const rising = tick(RIDER_AT, { ...whole, easeShare: 0.9 }, { plan: asking });
      expect(rising.answer.state.makeUpShare).toBeCloseTo(0.9, 12);
      // On the front: no wheel.
      const riderFirst = [RIDER, bot('b1'), bot('b2'), bot('b3')];
      const front = tick(RIDER_AT, { ...start(riderFirst), makeUpShare: 1 }, { plan: asking });
      expect(front.answer.state.makeUpShare).toBeCloseTo(0.9, 12);
      // And never on a drop ride, which holds its plan.
      const drop = tick(RIDER_AT, whole, { plan: asking, kind: 'drop' });
      expect(drop.answer.state.makeUpShare).toBeCloseTo(0.9, 12);
    });
  });

  it('does not book a rider’s own pull under the group’s speed, and books one at it', () => {
    const riderFirst = [RIDER, bot('b1'), bot('b2'), bot('b3')];
    const under = tick(
      { distanceM: 100, speedMps: 0.979 * GROUP_MPS },
      start(riderFirst, { distanceM: 100, speedMps: 0.979 * GROUP_MPS }),
    ).answer;
    expect(under.rotation.roles.you).toBe('on-front');
    expect(under.state.ledger).toEqual({ ridingSeconds: 0 });
    expect(under.state.heldFromM).toBe(100);
    const at = tick(
      { distanceM: 100, speedMps: 0.98 * GROUP_MPS },
      start(riderFirst, { distanceM: 100, speedMps: 0.98 * GROUP_MPS }),
    ).answer;
    expect(at.state.ledger).toEqual({ ridingSeconds: 0.5 });
    expect(at.state.heldFromM).toBeNull();
    // With the rule left out every tick is booked, as before #3301.
    const left = tick(
      { distanceM: 100, speedMps: 4 },
      start(riderFirst, { distanceM: 100, speedMps: 4 }),
      { noDrop: false },
    ).answer;
    expect(left.state.ledger).toEqual({ ridingSeconds: 0.5 });
  });

  /**
   * `state` with the rider clear of the line since 3 s ago, 3.45 m clear then:
   * on a real break at this tick if they are a metre further clear and riding
   * away (#3498, `no-drop.ts`).
   */
  const breaking = (state: GroupRideState): GroupRideState => ({
    ...state,
    noDrop: { ...state.noDrop, clearSinceMs: state.atMs - 3_000, clearFromM: 3.45 },
  });

  it('names a rider off the front, moves them out of the line, and has the bot that was behind them hold a bot’s wheel', () => {
    const { answer, physics } = tick({ distanceM: FRONT_M + 4.5, speedMps: 11 }, breaking(start()));
    expect(answer.rotation.roles.you).toBe('off-the-front');
    expect(answer.state.rotation.order).toEqual(['b1', 'b2', 'b3', 'you']);
    expect(answer.state.rotation.phase).toBe('forming');
    // b3 on b2's wheel, 3.05 m of open road up the road at its own speed: not after the rider at 11 m/s.
    const expected = botWheelWatts({
      gapMetres: 2 * GROUP_LINE_SPACING_METRES - GROUP_BIKE_LENGTH_METRES,
      closingMetresPerSecond: 0,
      holdWatts: physics.holdWatts(GROUP_MPS, 0, 0.6),
      cpWatts: CP,
    });
    expect(answer.state.bots.b3?.powerWatts).toBeCloseTo(expected, 9);
  });

  it('does not chase a rider beyond the draft’s reach up the road: the front rides the plan’s power to the watt', () => {
    // Half a metre a second under its speed: in the rider's shelter it would be held to that speed.
    const state = breaking(withBot(start(), 'b1', { speedMps: GROUP_MPS + 0.5 }));
    const beyond = tick(
      { distanceM: FRONT_M + GROUP_BIKE_LENGTH_METRES + 30.5, speedMps: 11 },
      state,
    );
    expect(beyond.answer.rotation.roles.you).toBe('off-the-front');
    expect(beyond.answer.state.bots.b1?.powerWatts).toBe(150 - FRONT_M / GROUP_MPS);
    const inside = tick(
      { distanceM: FRONT_M + GROUP_BIKE_LENGTH_METRES + 29.5, speedMps: 11 },
      state,
    );
    expect(inside.answer.state.bots.b1?.powerWatts).toBe(0);
  });

  it('#3499: the front comes past the rider on the seat behind it at the catch-up margin, but not past one off the front, whom the line does not chase', () => {
    const pair = [bot('b1'), RIDER];
    const state = start(pair);
    const group = GROUP_MPS;
    const hold = (speedMps: number): number =>
      botWheelWatts({
        gapMetres: BOT_TACTIC_WHEEL_GAP_METRES,
        closingMetresPerSecond: group - speedMps,
        holdWatts: standIn().holdWatts(speedMps, 0, 0.6),
        cpWatts: CP,
      });
    const frontM = state.bots.b1?.distanceM as number;
    // Just up the road of the front, half a metre of open road ahead of its wheel, inside the
    // wheel band: with the line, on the seat behind the front.
    const near = tick(
      { distanceM: frontM + GROUP_BIKE_LENGTH_METRES + 0.5, speedMps: group },
      state,
    );
    expect(near.answer.rotation.roles.you).not.toBe('off-the-front');
    expect(near.answer.state.bots.b1?.powerWatts).toBeCloseTo(
      hold(group * (1 + ROTATION_CATCH_UP_SHARE)),
      9,
    );
    // Off the front yet inside the draft's reach: the line holds its pace and
    // does not chase. Since #3498 off the front is a real break: clear of the
    // line for the dwell and still riding away from it.
    const off = tick({ distanceM: frontM + 20, speedMps: group + 1 }, breaking(state));
    expect(off.answer.rotation.roles.you).toBe('off-the-front');
    expect(off.answer.state.bots.b1?.powerWatts).toBeCloseTo(hold(group), 9);
  });

  it('leaves a gapped rider who is aside after a pull their latching role', () => {
    const state = start();
    const { answer } = tick(
      { distanceM: 89, speedMps: GROUP_MPS },
      {
        ...state,
        rotation: { ...state.rotation, phase: 'latching', order: ['b1', 'b2', 'b3'], aside: 'you' },
      },
    );
    expect(answer.state.noDrop).toMatchObject({ standing: 'gapped', sweep: 'b3' });
    expect(answer.rotation.roles.you).toBe('latching');
  });

  it('with the rule left out, rides on: no hold, no sweep, every tick booked, the rider’s role the line’s', () => {
    const state = start();
    const { answer } = tick({ distanceM: 70, speedMps: GROUP_MPS }, state, { noDrop: false });
    expect(answer.state.noDrop).toBe(state.noDrop);
    expect(answer.state.rotation.phase).toBe('forming');
    expect(answer.rotation.roles.you).toBe('in-line');
    expect(answer.groupSpeedMps).toBe(GROUP_MPS);
    expect(answer.state.ledger).toEqual({ ridingSeconds: 0.5 });
    expect(answer.state.heldFromM).toBeNull();
    expect(answer.state.bots.b1?.powerWatts).toBe(150 - FRONT_M / GROUP_MPS);
  });

  it('has a bot aside drift back by its share of the front’s own speed where the line is slower than it is asked', () => {
    // b1 aside, 8 m up the road from the last wheel at the 7.04 m/s the rotation asked of it.
    const asideTick = (frontSpeed: number) => {
      const state = start();
      const asked = GROUP_MPS * 0.88;
      const physics = standIn();
      stepGroupRide(
        {
          ...withBot(
            withBot(state, 'b1', {
              distanceM: (state.bots.b3?.distanceM as number) + 8,
              speedMps: asked,
            }),
            'b2',
            { speedMps: frontSpeed },
          ),
          noDrop: { ...state.noDrop, nextWindowAtMs: 1_000 },
          rotation: {
            ...state.rotation,
            phase: 'changing',
            order: ['b2', 'you', 'b3'],
            aside: 'b1',
            nextWindowAtMs: 1_000,
            roles: { b1: 'drifting-back', b2: 'on-front', you: 'second-wheel', b3: 'last-wheel' },
            demands: { b1: asked, b2: GROUP_MPS, b3: GROUP_MPS },
          },
        },
        { elapsedSeconds: 0.5, rider: RIDER_AT },
        roadOn(physics),
      );
      return { asked, physics, call: physics.advanced[0] as Advanced };
    };
    // The front at the group's speed: the speed the rotation asked, as before.
    const level = asideTick(GROUP_MPS);
    expect(level.call.powerWatts).toBeCloseTo(level.physics.holdWatts(level.asked, 0, 1), 9);
    // The front at 5 m/s: 4.4 m/s is its share under that, and at 7.04 m/s it pedals nothing.
    expect(asideTick(5).call.powerWatts).toBe(0);
    // At 7.9 m/s: 6.952 m/s, a touch under what it rides.
    const slower = asideTick(7.9);
    expect(slower.call.powerWatts).toBeLessThan(level.call.powerWatts - 20);
    expect(slower.call.powerWatts).toBeGreaterThan(0);
  });
});

describe('what a tick refuses', () => {
  it.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY])(
    'a tick of %s seconds',
    (elapsedSeconds) => {
      expect(() =>
        stepGroupRide(start(), { elapsedSeconds, rider: RIDER_AT }, roadOn(standIn())),
      ).toThrowError(expect.objectContaining({ code: 'view-out-of-range' }) as GroupRideError);
    },
  );

  it('not a stored route under a metre long: it holds nothing (#3362)', () => {
    // Two made-up points 2 m apart on the equator from 0° 0°: no place is real. Then made
    // 0.5 m long, as a profile stored before routeProfile refused so short a line could be.
    const built = routeProfile([
      {
        position: geographicPosition(degreesLatitude(0), degreesLongitude(0)),
        elevation: altitudeMetres(100),
      },
      {
        position: geographicPosition(degreesLatitude(0), degreesLongitude(2 / 111_194.9)),
        elevation: altitudeMetres(100.1),
      },
    ]);
    const tiny = { ...built, resolution: metres(0.5), totalDistance: metres(0.5) };
    const road: GroupRoad = { course: tiny, plan: PLAN, physics: standIn() };
    const rider = { distanceM: 0, speedMps: GROUP_MPS };
    let state = startGroupRide({ line: LINE, seed: 3, atMs: 0, rider });
    for (let tick = 0; tick < 4; tick += 1) {
      state = stepGroupRide(state, { elapsedSeconds: 0.5, rider }, road).state;
    }
    for (const at of [0, 0.25, 0.49]) expect([at, lineClimbAheadM(tiny, at)]).toEqual([at, null]);
  });

  it('a rider who is nowhere finite, before any physics is asked', () => {
    const physics = standIn();
    expect(() =>
      stepGroupRide(
        start(),
        { elapsedSeconds: 1, rider: { distanceM: Number.NaN, speedMps: 8 } },
        roadOn(physics),
      ),
    ).toThrowError(GroupRideError);
    expect(physics.drafted).toEqual([]);
  });
});

describe('room-portable and seeded', () => {
  it('names no clock, no random draw, no platform API and no arithmetic beyond + − × ÷, min, max and sqrt', () => {
    const code = stepSource.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
    for (const banned of [
      /Math\.random\b/,
      /\bDate\b/,
      /performance\./,
      /\*\*/,
      /\bdocument\b/,
      /\bwindow\./,
    ]) {
      expect(code).not.toMatch(banned);
    }
    const maths = [...code.matchAll(/Math\.(\w+)/g)].map((match) => match[1]);
    expect(maths.length).toBeGreaterThan(0);
    expect(maths.every((name) => name === 'min' || name === 'max' || name === 'sqrt')).toBe(true);
  });

  it('is a pure function of its inputs: the same tick twice is the same answer', () => {
    const state = start();
    const input = { elapsedSeconds: 0.5, rider: RIDER_AT };
    const once = stepGroupRide(state, input, roadOn(standIn()));
    const again = stepGroupRide(state, input, roadOn(standIn()));
    expect(again.state).toEqual(once.state);
    expect(again.draft).toEqual(once.draft);
  });
});

describe('smooth over a change of grade, a start and a pull — #3593, the sample rides of 2026-12-01', () => {
  /** Level to 100 m and 4 % beyond: b1, the front at 104.8 m, is on the climb. */
  const FOOT = courseOf([
    [100, 0],
    [2_000, 4],
  ]);
  /** 10 m/s on the level and 6 m/s on the climb, at 150 W: a step at its foot. */
  const stepped: GroupPlan = {
    ...PLAN,
    powerAt: () => watts(150),
    speedNowAt: (odometer) => metresPerSecond(odometer < 101 ? 10 : 6),
  };
  /** One half-second tick of `state` on the climb's foot, the rider on b2's wheel at 8 m/s. */
  const atTheFoot = (state: GroupRideState, plan: GroupPlan = stepped) => {
    const physics = standIn();
    const answer = stepGroupRide(
      state,
      { elapsedSeconds: 0.5, rider: RIDER_AT },
      { course: FOOT, plan, physics },
    );
    return { answer, physics };
  };
  /** A ride past its set-off, the plan's speed last asked at `planSpeedMps`. */
  const carrying = (planSpeedMps: number | null, more: Partial<GroupRideState> = {}) => ({
    ...start(),
    noDrop: startNoDrop(0),
    planSpeedMps,
    ...more,
  });

  describe('the plan’s speed is carried into a slower road', () => {
    it('falls as a rider at the plan’s power loses it to the hill, not at once', () => {
      expect(start().planSpeedMps).toBeNull();
      const { answer, physics } = atTheFoot(carrying(10));
      const grade: number = gradeAt(FOOT, 104.8);
      expect(grade).toBeGreaterThan(1);
      // 150 W against what holds 10 m/s there in the wind, at the bots' 75 kg, for half a second.
      const lost = ((physics.holdWatts(10, grade, 1) - 150) / (MASS * 10)) * 0.5;
      expect(lost).toBeGreaterThan(0.05);
      expect(answer.groupSpeedMps).toBeCloseTo(10 - lost, 12);
      expect(answer.state.planSpeedMps).toBeCloseTo(10 - lost, 12);
      // And it asks the physics nothing more than the three bots' ticks.
      expect(physics.advanced).toHaveLength(3);
    });

    it('falls by 1 % of the plan’s speed a second at least, and never under that speed', () => {
      expect(GROUP_PLAN_CARRY_LEAST_PER_SECOND).toBe(0.01);
      const grade: number = gradeAt(FOOT, 104.8);
      // A plan whose power holds 10 m/s on the climb: the hill takes nothing.
      const holding: GroupPlan = {
        ...stepped,
        powerAt: () => watts(standIn().holdWatts(10, grade, 1)),
      };
      expect(atTheFoot(carrying(10), holding).answer.groupSpeedMps).toBeCloseTo(
        10 - 0.01 * 6 * 0.5,
        12,
      );
      expect(atTheFoot(carrying(6.01)).answer.groupSpeedMps).toBe(6);
    });

    it('is the plan’s own speed before the first tick, on a road with no change, and where it rises', () => {
      expect(atTheFoot(carrying(null)).answer.groupSpeedMps).toBe(6);
      expect(atTheFoot(carrying(6)).answer.groupSpeedMps).toBe(6);
      // Over a crest the plan's speed is asked at once: a front under it rides the plan's power.
      expect(atTheFoot(carrying(4)).answer.groupSpeedMps).toBe(6);
    });

    it('does not add the ease of a pace cut for the rider to the hill’s fall: the greater of the two', () => {
      const paced = carrying(10, { noDrop: { ...startNoDrop(0), climbShare: 0.5 } });
      const { answer, physics } = atTheFoot(paced);
      const grade: number = gradeAt(FOOT, 104.8);
      const lost = ((physics.holdWatts(10, grade, 1) - 150) / (MASS * 10)) * 0.5;
      // Asked half the plan's speed on the climb, and the hill's fall is the greater this tick.
      expect(answer.state.noDrop.easedSpeedMps).toBeCloseTo((10 - lost) / 2, 12);
      expect(lost).toBeGreaterThan(GROUP_EASE_DOWN_PER_SECOND * (10 - lost) * 0.5);
      expect(answer.groupSpeedMps).toBeCloseTo(10 - lost, 12);
      expect(answer.state.easeShare).toBe(1);
      // With the plan's speed steady there, the ease is the fall: 3 % of it a second.
      const steady = atTheFoot(carrying(6, { noDrop: paced.noDrop })).answer;
      expect(steady.groupSpeedMps).toBeCloseTo(6 * (1 - GROUP_EASE_DOWN_PER_SECOND * 0.5), 12);
      // And a line that holds for a rider behind it eases on top of the hill: it is waited for.
      const behind = stepGroupRide(
        paced,
        { elapsedSeconds: 0.5, rider: { distanceM: 70, speedMps: 4 } },
        { course: FOOT, plan: stepped, physics: standIn() },
      );
      expect(behind.state.noDrop.hold).toBe('waiting');
      expect(behind.groupSpeedMps).toBeCloseTo(
        (10 - lost) * (1 - GROUP_EASE_DOWN_PER_SECOND * 0.5),
        12,
      );
    });
  });

  describe('a set-off has its own bounded ramp', () => {
    /** One half-second tick of a ride setting off, the rider 4.5 m behind b2 at 2 m/s: asked their own speed. */
    const settingOff = (state: GroupRideState) =>
      stepGroupRide(
        state,
        { elapsedSeconds: 0.5, rider: { distanceM: 96.15, speedMps: 2 } },
        roadOn(standIn()),
      );
    const withFront = (state: GroupRideState, speedMps: number): GroupRideState => ({
      ...state,
      bots: {
        ...state.bots,
        b1: { ...(state.bots.b1 as NonNullable<typeof state.bots.b1>), speedMps },
      },
    });

    it('falls toward what keeps the line on the rider by 2.5 m/s a second at most, and not at once', () => {
      expect(GROUP_SET_OFF_MPS_PER_SECOND).toBe(2.5);
      const first = settingOff(start());
      expect(first.state.noDrop.setOffSinceMs).toBe(0);
      expect(first.state.noDrop.easedSpeedMps).toBeCloseTo(2, 12);
      // From the 8 m/s it was asked and rides: 1.25 m/s in the half second.
      expect(first.groupSpeedMps).toBeCloseTo(GROUP_MPS - 1.25, 12);
      expect(first.groupSpeedMps).toBeGreaterThan(2);
    });

    it('measures a fall from the speed the front rides where the line is asked more than that', () => {
      // Asked its whole pace while it builds, at 3 m/s: the ease is from 3 m/s, and reaches the rider's 2.
      expect(settingOff(withFront(start(), 3)).groupSpeedMps).toBeCloseTo(2, 12);
      expect(settingOff(withFront(start(), 5)).groupSpeedMps).toBeCloseTo(5 - 1.25, 12);
    });

    it('asks a rise at once: the front gains no faster than the plan’s power gives it', () => {
      // On the wheel again at 2 m/s, the line asked 2 m/s and riding 2: its pace is wanted.
      const onTheWheel = (state: GroupRideState) =>
        stepGroupRide(
          state,
          { elapsedSeconds: 0.5, rider: { distanceM: 100, speedMps: 2 } },
          roadOn(standIn()),
        );
      const eased = { ...withFront(start(), 2), easeShare: 0.25 };
      const rising = onTheWheel(eased);
      expect(rising.state.noDrop.easedSpeedMps).toBeNull();
      expect(rising.groupSpeedMps).toBe(GROUP_MPS);
      // Under the speed asked, the front rides the plan's power and no more.
      expect(rising.state.bots.b1?.powerWatts).toBeLessThanOrEqual(150);
      expect(rising.state.bots.b1?.powerWatts).toBeGreaterThan(100);
    });
  });

  describe('the front after the rider’s pull', () => {
    /** The rider aside `sinceMs` into b1's pull, level with the line and ahead of its last wheel. */
    const aside = (sinceMs: number, frontSpeed = GROUP_MPS): GroupRideState => {
      const formed = start();
      return {
        ...formed,
        atMs: 20_000,
        noDrop: startNoDrop(20_000),
        rotation: {
          ...formed.rotation,
          phase: 'changing',
          order: ['b1', 'b2', 'b3'],
          aside: 'you',
          nextWindowAtMs: 20_000,
          pull: {
            by: 'b1',
            fromMs: 20_000 - sinceMs,
            endsAtMs: 60_000,
            asked: 0,
            fadingSinceMs: null,
            fadingFromMps: null,
            surgingSinceMs: null,
          },
        },
        bots: {
          ...formed.bots,
          b1: { ...(formed.bots.b1 as NonNullable<typeof formed.bots.b1>), speedMps: frontSpeed },
        },
      };
    };
    /** What the wheel rule asks of b1, in the wind at `own`, to hold `speedMps`. */
    const hold = (speedMps: number, own = GROUP_MPS): number =>
      botWheelWatts({
        gapMetres: BOT_TACTIC_WHEEL_GAP_METRES,
        closingMetresPerSecond: own - speedMps,
        holdWatts: standIn().holdWatts(speedMps, 0, 1),
        cpWatts: CP,
      });
    const ridden = (state: GroupRideState, plan: GroupPlan = PLAN, rider = RIDER_AT) =>
      stepGroupRide(state, { elapsedSeconds: 0.5, rider }, { ...roadOn(standIn()), plan });

    it('starts to come past well before the rider is counted off, for a full line and on a climb (#3633)', () => {
      // 7 bots at 30 km/h would be 33.6 s, and 3 at 2 m/s 90 s: past the 30 s the rider is counted off at.
      for (const [members, mps] of [
        [7, 30 / 3.6],
        [3, 2],
        [7, 2],
      ] as const) {
        const from = riderComePastFromMs(members, mps);
        expect(from).toBeLessThanOrEqual(ROTATION_RIDER_COME_PAST_LATEST_MS);
        expect(ROTATION_RIDER_CHANGE_MOST_MS - from).toBeGreaterThanOrEqual(5_000);
      }
      expect(ROTATION_RIDER_COME_PAST_LATEST_MS).toBe(25_000);
    });

    it('comes past a rider who has not eased at 2 % over the speed asked, where it rode 12 %', () => {
      expect(GROUP_COME_PAST_SHARE).toBe(0.02);
      // Not before a rider who eased as asked would be behind the three bots (#3633):
      // 3 × 2.4 m at half the 12 % ease of 8 m/s, 15 s. Past the grace, 11 s, it does not.
      // A rider easing too little, 5 % under the front: one at its speed is seated at 15 s.
      expect(riderComePastFromMs(3, GROUP_MPS)).toBeCloseTo(15_000, 9);
      const easing: MemberView = { ...RIDER_AT, speedMps: GROUP_MPS * 0.95 };
      const early = ridden(aside(11_000), PLAN, easing).state.bots.b1?.powerWatts as number;
      expect(early).not.toBeCloseTo(hold(GROUP_MPS * 1.02), 3);
      const past = ridden(aside(15_000), PLAN, easing);
      expect(past.state.rotation).toMatchObject({ phase: 'changing', aside: 'you' });
      expect(past.state.bots.b1?.powerWatts).toBeCloseTo(hold(GROUP_MPS * 1.02), 9);
      expect(hold(GROUP_MPS * 1.02)).toBeLessThan(hold(GROUP_MPS * (1 + ROTATION_CATCH_UP_SHARE)));
    });

    it('rides up to the speed asked when the rider’s pull left it under: 0.08 m/s a second at most, and never over', () => {
      expect(GROUP_REGAIN_MPS_PER_SECOND).toBe(0.08);
      /** A plan whose power is far under what gets a line at 7 m/s back to its 8. */
      const gentle: GroupPlan = { ...PLAN, powerAt: () => watts(50) };
      const regain = standIn().holdWatts(7, 0, 1) + MASS * GROUP_REGAIN_MPS_PER_SECOND * 7;
      expect(regain).toBeLessThan(hold(GROUP_MPS, 7));
      expect(ridden(aside(1_000, 7), gentle).state.bots.b1?.powerWatts).toBeCloseTo(regain, 9);
      // Over the speed asked it rides the plan's power, as ever: nothing lifts it there.
      expect(ridden(aside(1_000, 8.5), gentle).state.bots.b1?.powerWatts).toBe(50);
      // And where the plan's own power gains more, that is what it rides.
      expect(ridden(aside(1_000, 7)).state.bots.b1?.powerWatts).toBeGreaterThan(regain);
      // With a bot aside, not the rider, the front rides the plan's power under its pace too.
      const botAside = aside(1_000, 7);
      const other = ridden(
        {
          ...botAside,
          rotation: { ...botAside.rotation, order: ['b1', 'b2', 'you'], aside: 'b3' },
        },
        gentle,
      );
      expect(other.state.bots.b1?.powerWatts).toBe(50);
    });
  });

  describe('a break is read from the rider’s power where there is one', () => {
    /** Clear of the line for the dwell, carried there so far, and riding away from it at 11 m/s. */
    const carried = (): GroupRideState => {
      const formed = start();
      return {
        ...formed,
        noDrop: {
          ...startNoDrop(0),
          clearSinceMs: -3_000,
          clearFromM: 3.45,
          clearCarried: true,
          // Lifting at the last window too: a lift is one held from a window to the next.
          liftingSinceMs: -1_000,
        },
      };
    };
    const away = (riderPowerWatts: number | null) =>
      stepGroupRide(
        carried(),
        { elapsedSeconds: 0.5, rider: { distanceM: 109.3, speedMps: 11 }, riderPowerWatts },
        roadOn(standIn()),
      );

    it('leaves a rider at about the front’s own power in the line, and has one a fifth over it off the front', () => {
      // The plan has a front on its time at 150 W: a fifth over it is 180 W.
      // (The line is still forming here, so the road does not seat them yet.)
      expect(away(179).rotation.roles.you).toBe('in-line');
      expect(away(179).state.noDrop.clearCarried).toBe(true);
      expect(away(180).rotation.roles.you).toBe('off-the-front');
      // With no reading the speed alone is read: over the pace and not slowing, a break.
      expect(away(null).rotation.roles.you).toBe('off-the-front');
    });

    it('reads a jump over the rider’s own recent average as a lift, as the rotation reads a surge', () => {
      const state = carried();
      const averaged = { ...state, rotation: { ...state.rotation, riderPowerMeanWatts: 100 } };
      const at = (riderPowerWatts: number) =>
        stepGroupRide(
          averaged,
          { elapsedSeconds: 0.5, rider: { distanceM: 109.3, speedMps: 11 }, riderPowerWatts },
          roadOn(standIn()),
        ).rotation.roles.you;
      expect(at(119)).toBe('in-line');
      expect(at(120)).toBe('off-the-front');
    });
  });
});

describe("the rider's pull, handed to the rotation — #3425", () => {
  it('a setup that names one hands it to the line, and one that names none hands nothing', () => {
    const named = startGroupRide({
      line: LINE,
      seed: 3,
      atMs: 0,
      rider: RIDER_AT,
      riderPullMs: 15_000,
    });
    expect(named.rotation.riderPullMs).toBe(15_000);
    expect('riderPullMs' in start().rotation).toBe(false);
  });
});

describe('the rules’ version', () => {
  it('is raised for the held line’s brake and the walkthrough’s end (#3406, #3542): 18, after #3655’s 17', () => {
    expect(GROUP_RIDE_CODE_VERSION).toBeGreaterThanOrEqual(18);
  });

  // Each of these changes what a ride replays, so reverting its raise must go red (#4063).
  it('is raised for the tail out of road order (#3543): 20, after #3410’s 19', () => {
    expect(GROUP_RIDE_CODE_VERSION).toBeGreaterThanOrEqual(20);
  });

  it('is raised for past-front said to a rider aside up the road (#3442): 21', () => {
    expect(GROUP_RIDE_CODE_VERSION).toBeGreaterThanOrEqual(21);
  });

  it('is raised for a change of the target while riding (#3424): 22', () => {
    expect(GROUP_RIDE_CODE_VERSION).toBeGreaterThanOrEqual(22);
  });
});

describe('a change of the target, taken on a new plan — #3424', () => {
  /** A plan for a new target that books its time from 4 000 m on, at 9 m/s. */
  const LATER: GroupPlan = {
    ...PLAN,
    targetSpeed: metresPerSecond(9),
    plannedSecondsAt: (odometer) => Math.max(0, odometer - 4_000) / 9,
  };

  /** A state some way into a ride, 12 s late on its ledger. */
  const ridden = (): GroupRideState => ({ ...start(), ledger: { ridingSeconds: 512 } });

  it('restarts the ledger at the press: on time at the front’s odometer on the new plan, plus what was ridden since', () => {
    const now = ridden();
    // Pressed at 4 090 m with 500 s booked; 12 s ridden since, while it was solved.
    const taken = retargetGroupRide(now, LATER, { frontM: 4_090, ridingSeconds: 500 });
    expect(taken.ledger.ridingSeconds).toBe(90 / 9 + 12);
  });

  it('changes nothing else of the state: the rotation, the bots and the speed asked are the same objects', () => {
    const now = ridden();
    const taken = retargetGroupRide(now, LATER, { frontM: 4_090, ridingSeconds: 512 });
    expect({ ...taken, ledger: now.ledger }).toStrictEqual(now);
    expect(taken.rotation).toBe(now.rotation);
    expect(taken.bots).toBe(now.bots);
  });

  it('never books riding time back: a ledger read after the press counts nothing ridden before it', () => {
    const taken = retargetGroupRide(ridden(), LATER, { frontM: 4_090, ridingSeconds: 600 });
    expect(taken.ledger.ridingSeconds).toBe(10);
  });

  it('reads the front as the first of the order: a bot’s odometer, or the rider’s on the front', () => {
    const state = start();
    const front = state.rotation.order[0] as string;
    expect(groupFrontOdometer(state, RIDER_AT)).toBe(state.bots[front]?.distanceM);
    const riderFirst: GroupRideState = {
      ...state,
      rotation: {
        ...state.rotation,
        order: ['you', ...state.rotation.order.filter((id) => id !== 'you')],
      },
    };
    expect(groupFrontOdometer(riderFirst, { distanceM: 777, speedMps: 8 })).toBe(777);
  });

  it('is exported from the package', () => {
    expect(domain.retargetGroupRide).toBe(retargetGroupRide);
    expect(domain.groupFrontOdometer).toBe(groupFrontOdometer);
  });
});
