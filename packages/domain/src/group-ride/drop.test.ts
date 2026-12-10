// SPDX-License-Identifier: Apache-2.0

/**
 * #3420: a drop ride. The kinds (`drop.ts`), the warning and the `dropped`
 * standing a window at a time (`no-drop.ts` §6, on lines laid out by hand),
 * and the role through `stepGroupRide` on a stand-in physics. The criteria on
 * whole rides through the real physics are
 * `packages/physics/src/group-drop.test.ts`.
 */

import { describe, expect, it } from 'vitest';

import type { BotCapacity } from '../lap-race/wbal';
import { metres, metresPerSecond, watts } from '../quantities';
import {
  GROUP_DROP_WARNING_MS,
  GROUP_RIDE_DEFAULT_KIND,
  GROUP_RIDE_KINDS,
  isGroupRideKind,
} from './drop';
import { courseOf, FLAT_COURSE } from './fixtures/courses';
import {
  NO_DROP_GAPPED_METRES,
  NO_DROP_REACH_METRES,
  noDropRole,
  startNoDrop,
  stepNoDrop,
  type NoDropState,
  type NoDropStep,
} from './no-drop';
import type { GroupPlan } from './plan';
import { isLineRole, type LinePhase } from './roles';
import {
  ROTATION_WINDOW_MS,
  startRotation,
  type LineMember,
  type MemberView,
  type RotationState,
} from './rotation';
import { GROUP_BIKE_LENGTH_METRES, GROUP_LINE_SPACING_METRES } from './spacing';
import { startGroupRide, stepGroupRide, type GroupPhysics, type GroupRoad } from './step';

const PLAN_MPS = 8;
const FLAT = courseOf(FLAT_COURSE);

function bot(id: string): LineMember {
  const capacity: BotCapacity = {
    cpWatts: 300,
    wPrimeJoules: 20_000,
    peakWatts: 600,
    floorWatts: 0,
  };
  return { id, kind: 'bot', capacity };
}
const RIDER: LineMember = { id: 'you', kind: 'rider' };
const MEMBERS: readonly LineMember[] = [bot('b1'), bot('b2'), bot('b3'), RIDER];

function lineOf(
  order: readonly string[] = ['b1', 'b2', 'b3', 'you'],
  phase: LinePhase = 'steady',
  aside: string | null = null,
): RotationState {
  return { ...startRotation({ line: MEMBERS, seed: 1, atMs: 0 }), phase, order, aside };
}

/** The bots a wheel gap apart, the front at `frontM`, and the rider `behindM` behind b3. */
function membersAt(atMs: number, behindM: number): Readonly<Record<string, MemberView>> {
  const frontM = 500 + (PLAN_MPS * atMs) / 1_000;
  const at = (distanceM: number): MemberView => ({ distanceM, speedMps: PLAN_MPS });
  // The line at its real length (#3633): each a bike and a wheel gap behind
  // the one ahead, and the rider `behindM` of open road behind b3's back wheel.
  return {
    b1: at(frontM),
    b2: at(frontM - GROUP_LINE_SPACING_METRES),
    b3: at(frontM - 2 * GROUP_LINE_SPACING_METRES),
    you: at(frontM - 2 * GROUP_LINE_SPACING_METRES - GROUP_BIKE_LENGTH_METRES - behindM),
  };
}

/** One window of the rule at `atMs`, the rider `behindM` behind the line's last bot. */
function windowAt(
  state: NoDropState,
  rotation: RotationState,
  atMs: number,
  behindM: number,
  more: { readonly drop?: boolean; readonly riderStopped?: boolean } = { drop: true },
): NoDropStep {
  return stepNoDrop(state, {
    atMs,
    rotation,
    members: membersAt(atMs, behindM),
    groupSpeedMps: PLAN_MPS,
    riderPlanSpeedMps: PLAN_MPS,
    course: FLAT,
    riderStopped: more.riderStopped ?? false,
    ...(more.drop === undefined ? {} : { drop: more.drop }),
  });
}

/** The rule over whole windows from 0 s, the rider `behindAt(atMs)` behind the line. */
function windows(
  behindAt: (atMs: number) => number,
  seconds: number,
  rotation: RotationState = lineOf(),
  more?: { readonly drop?: boolean; readonly riderStopped?: boolean },
): readonly NoDropStep[] {
  let state = startNoDrop(0);
  let line = rotation;
  const steps: NoDropStep[] = [];
  for (let atMs = 0; atMs < seconds * 1_000; atMs += ROTATION_WINDOW_MS) {
    const step = windowAt(state, line, atMs, behindAt(atMs), more);
    steps.push(step);
    state = step.state;
    line = step.rotation;
  }
  return steps;
}

const BEYOND = NO_DROP_REACH_METRES + 10;

describe('the kinds of ride', () => {
  it('is a closed list, no-drop first and the default', () => {
    expect(GROUP_RIDE_KINDS).toEqual(['no-drop', 'drop', 'soft-drop']);
    expect(GROUP_RIDE_DEFAULT_KIND).toBe('no-drop');
  });

  it('reads a kind from the list and nothing else', () => {
    expect(isGroupRideKind('drop')).toBe(true);
    expect(isGroupRideKind('no-drop')).toBe(true);
    expect(isGroupRideKind('soft-drop')).toBe(true);
    for (const odd of ['Drop', 'soft drop', '', 1, null, undefined, {}, ['drop']]) {
      expect(isGroupRideKind(odd)).toBe(false);
    }
  });

  it('warns for 10 s: a feel parameter', () => {
    expect(GROUP_DROP_WARNING_MS).toBe(10_000);
  });
});

describe('the warning — #3420 requirement 3', () => {
  it('starts the window the rider is beyond the reach, with the line neither held nor swept nor eased', () => {
    const [step] = windows(() => BEYOND, 1);
    expect(step?.state.standing).toBe('off-the-back');
    expect(step?.state.warningEndsAtMs).toBe(GROUP_DROP_WARNING_MS);
    expect(step?.state.hold).toBeNull();
    expect(step?.state.sweep).toBeNull();
    expect(step?.state.easedSpeedMps).toBeNull();
    expect(step?.state.paceShare).toBeNull();
    expect(step?.rotation.order).toEqual(['b1', 'b2', 'b3', 'you']);
  });

  it('keeps one countdown for the whole departure, and drops the rider at its end, not a window before', () => {
    const steps = windows(() => BEYOND, 15);
    const last = GROUP_DROP_WARNING_MS / ROTATION_WINDOW_MS;
    for (const step of steps.slice(0, last)) {
      expect(step.state.standing).toBe('off-the-back');
      expect(step.state.warningEndsAtMs).toBe(GROUP_DROP_WARNING_MS);
    }
    const dropped = steps[last] as NoDropStep;
    expect(dropped.state.standing).toBe('dropped');
    expect(dropped.state.warningEndsAtMs).toBeNull();
    // Out of the order: the line rides on its own wheels.
    expect(dropped.rotation.order).toEqual(['b1', 'b2', 'b3']);
    for (const step of steps.slice(last)) {
      expect(step.state.standing).toBe('dropped');
      expect(step.state.hold).toBeNull();
      expect(step.rotation.order).not.toContain('you');
    }
  });

  it('cancels the countdown, with the rider never dropped, back inside the reach a window before its end', () => {
    const back = GROUP_DROP_WARNING_MS - ROTATION_WINDOW_MS;
    const steps = windows((atMs) => (atMs < back ? BEYOND : NO_DROP_REACH_METRES - 1), 40);
    expect(steps.every((step) => step.state.standing !== 'dropped')).toBe(true);
    expect(steps[back / ROTATION_WINDOW_MS]?.state.standing).toBe('gapped');
    expect(steps[back / ROTATION_WINDOW_MS]?.state.warningEndsAtMs).toBeNull();
    expect(steps.at(-1)?.rotation.order).toEqual(['b1', 'b2', 'b3', 'you']);
  });

  it('starts a new countdown for a second departure', () => {
    const steps = windows((atMs) => (atMs < 5_000 || atMs >= 8_000 ? BEYOND : 1), 12);
    expect(steps[0]?.state.warningEndsAtMs).toBe(GROUP_DROP_WARNING_MS);
    expect(steps[6]?.state.warningEndsAtMs).toBeNull();
    expect(steps[8]?.state.warningEndsAtMs).toBe(8_000 + GROUP_DROP_WARNING_MS);
    expect(steps.every((step) => step.state.standing !== 'dropped')).toBe(true);
  });

  it('gives no warning on a no-drop ride: the line waits', () => {
    const steps = windows(() => BEYOND, 15, lineOf(), {});
    expect(steps.every((step) => step.state.warningEndsAtMs === null)).toBe(true);
    expect(steps.every((step) => step.state.standing === 'off-the-back')).toBe(true);
    expect(steps.every((step) => step.state.hold === 'waiting')).toBe(true);
  });

  it('does not wait for a rider who stops on a drop ride', () => {
    const steps = windows(() => 0.65, 5, lineOf(), { drop: true, riderStopped: true });
    expect(steps.every((step) => step.state.hold === null)).toBe(true);
    expect(steps.every((step) => step.rotation.phase === 'steady')).toBe(true);
  });
});

describe('dropped, and back on — #3420 requirement 4', () => {
  const dropAt = GROUP_DROP_WARNING_MS / ROTATION_WINDOW_MS;

  it('stays dropped inside the reach but off the wheel, and is back on the end of the order on the last wheel', () => {
    const steps = windows(
      (atMs) =>
        atMs < 15_000 ? BEYOND : atMs < 20_000 ? NO_DROP_GAPPED_METRES + 2 : NO_DROP_GAPPED_METRES,
      25,
    );
    expect(steps[dropAt]?.state.standing).toBe('dropped');
    for (const step of steps.slice(15, 20)) {
      expect(step.state.standing).toBe('dropped');
      expect(step.rotation.order).toEqual(['b1', 'b2', 'b3']);
    }
    expect(steps[20]?.state.standing).toBe('with');
    expect(steps[20]?.rotation.order).toEqual(['b1', 'b2', 'b3', 'you']);
    expect(steps[24]?.rotation.order).toEqual(['b1', 'b2', 'b3', 'you']);
  });

  it('takes a rider dropped while aside out of the aside seat, and the line out of its change', () => {
    for (const phase of ['changing', 'latching'] as const) {
      const steps = windows(() => BEYOND, 12, lineOf(['b1', 'b2', 'b3'], phase, 'you'));
      const dropped = steps[dropAt] as NoDropStep;
      expect(dropped.state.standing).toBe('dropped');
      expect(dropped.rotation.aside).toBeNull();
      expect(dropped.rotation.phase).toBe('steady');
      expect(dropped.rotation.order).toEqual(['b1', 'b2', 'b3']);
    }
  });

  it('gives up the seat of a rider off the wheel in the middle of the line, so the bot behind goes round', () => {
    const middle = lineOf(['b1', 'b2', 'you', 'b3']);
    // Gapped: to the back of the order, behind b3, and not yet warned.
    const [gapped] = windows(() => NO_DROP_GAPPED_METRES + 2, 1, middle);
    expect(gapped?.state.standing).toBe('gapped');
    expect(gapped?.rotation.order).toEqual(['b1', 'b2', 'b3', 'you']);
    expect(gapped?.state.warningEndsAtMs).toBeNull();
    // On a no-drop ride the seat is kept, and b3 stays on the rider's wheel.
    const [kept] = windows(() => NO_DROP_GAPPED_METRES + 2, 1, middle, {});
    expect(kept?.rotation.order).toEqual(['b1', 'b2', 'you', 'b3']);
    // Beyond the reach: warned, then out of the order altogether.
    const steps = windows(() => BEYOND, 12, middle);
    expect(steps[0]?.state.warningEndsAtMs).toBe(GROUP_DROP_WARNING_MS);
    expect(steps[0]?.rotation.order).toEqual(['b1', 'b2', 'b3', 'you']);
    expect(steps[dropAt]?.rotation.order).toEqual(['b1', 'b2', 'b3']);
  });

  it('measures a rider off the wheel from the bots still up the road, not one behind them going round', () => {
    // At the back of the order after giving up their seat, b3 still 1 m behind them.
    const atMs = 0;
    const members = membersAt(atMs, NO_DROP_GAPPED_METRES + 2);
    const you = members.you as MemberView;
    const step = stepNoDrop(startNoDrop(0), {
      atMs,
      rotation: lineOf(['b1', 'b2', 'b3', 'you']),
      members: { ...members, b3: { ...you, distanceM: you.distanceM - 1 } },
      groupSpeedMps: PLAN_MPS,
      riderPlanSpeedMps: PLAN_MPS,
      course: FLAT,
      riderStopped: false,
      drop: true,
    });
    expect(step.state.standing).toBe('gapped');
    // From b2: b3's bike and its wheel gap more.
    expect(step.state.behindM).toBeCloseTo(
      NO_DROP_GAPPED_METRES + 2 + GROUP_LINE_SPACING_METRES,
      9,
    );
  });

  it('joins behind a bot that has pulled off and is up the road from them, once it has latched', () => {
    let state = startNoDrop(0);
    let line = lineOf();
    for (let atMs = 0; atMs <= GROUP_DROP_WARNING_MS; atMs += ROTATION_WINDOW_MS) {
      const step = windowAt(state, line, atMs, BEYOND);
      state = step.state;
      line = step.rotation;
    }
    expect(state.standing).toBe('dropped');
    // b1 has pulled off and is latching onto b3; the rider is 2 m behind b3, b1 ahead of them.
    const atMs = GROUP_DROP_WARNING_MS + ROTATION_WINDOW_MS;
    const members = membersAt(atMs, 2);
    const b3 = members.b3 as MemberView;
    const latching = { ...line, order: ['b2', 'b3'], aside: 'b1', phase: 'latching' as const };
    const view = {
      atMs,
      rotation: latching,
      members: { ...members, b1: { ...b3, distanceM: b3.distanceM - 0.8 } },
      groupSpeedMps: PLAN_MPS,
      riderPlanSpeedMps: PLAN_MPS,
      course: FLAT,
      riderStopped: false,
      drop: true,
    };
    const waiting = stepNoDrop(state, view);
    expect(waiting.state.standing).toBe('dropped');
    expect(waiting.rotation.order).toEqual(['b2', 'b3']);
    // Latched: b1 on the end of the order, and the rider joins behind it.
    const latched = stepNoDrop(waiting.state, {
      ...view,
      atMs: atMs + ROTATION_WINDOW_MS,
      rotation: { ...latching, order: ['b2', 'b3', 'b1'], aside: null, phase: 'steady' },
    });
    expect(latched.state.standing).toBe('with');
    expect(latched.rotation.order).toEqual(['b2', 'b3', 'b1', 'you']);
  });

  it('is measured from the line that holds together, not from a bot left on their own wheel', () => {
    let state = startNoDrop(0);
    let line = lineOf();
    for (let atMs = 0; atMs <= GROUP_DROP_WARNING_MS; atMs += ROTATION_WINDOW_MS) {
      const step = windowAt(state, line, atMs, BEYOND);
      state = step.state;
      line = step.rotation;
    }
    expect(state.standing).toBe('dropped');
    // b3 was on the rider's wheel and is with them, 60 m behind b2: the line is b1 and b2.
    const atMs = GROUP_DROP_WARNING_MS + ROTATION_WINDOW_MS;
    const members = membersAt(atMs, 0);
    const riderM = (members.b2 as MemberView).distanceM - 61;
    const split = {
      ...members,
      b3: { ...(members.b3 as MemberView), distanceM: riderM + 1 },
      you: { ...(members.you as MemberView), distanceM: riderM },
    };
    const step = stepNoDrop(state, {
      atMs,
      rotation: line,
      members: split,
      groupSpeedMps: PLAN_MPS,
      riderPlanSpeedMps: PLAN_MPS,
      course: FLAT,
      riderStopped: false,
      drop: true,
    });
    expect(step.state.standing).toBe('dropped');
    expect(step.rotation.order).toEqual(['b1', 'b2', 'b3']);
  });

  it('is a role out of the line, which no seat in it reads', () => {
    expect(noDropRole('dropped', undefined)).toBe('dropped');
    expect(noDropRole('dropped', 'on-front')).toBe('dropped');
    expect(isLineRole('dropped')).toBe(false);
  });
});

/** A plan of 150 W on the front, at 8 m/s everywhere. */
const PLAN: GroupPlan = {
  basePower: watts(150),
  distance: metres(10_000),
  targetSpeed: metresPerSecond(PLAN_MPS),
  plannedSecondsAt: (odometer) => odometer / PLAN_MPS,
  powerAt: () => watts(150),
  speedNowAt: () => metresPerSecond(PLAN_MPS),
};

/** The stand-in physics of `step.test.ts`: 0.6 behind anybody within 30 m, 1 in the open. */
function standIn(): GroupPhysics {
  const drag = (speed: number, k: number): number => 0.2 * k * speed * speed;
  return {
    massKilograms: 75,
    draftFactors: (distances) =>
      distances.map((own) =>
        distances.some((other) => other - own >= 0.05 && other - own <= 30) ? 0.6 : 1,
      ),
    holdWatts: (speed, grade, k) => drag(speed, k) * speed + 5 * grade * speed,
    advance(from, powerWatts, _grade, seconds, dragFactor) {
      const force = powerWatts / Math.max(from.speedMps, 1) - drag(from.speedMps, dragFactor);
      const speedMps = Math.max(0, from.speedMps + (force / 75) * seconds);
      return { distanceM: from.distanceM + speedMps * seconds, speedMps };
    },
  };
}

describe('the role through stepGroupRide — #3420', () => {
  const TICK = 0.25;

  /**
   * A ride of `seconds` on the stand-in, the rider placed each tick
   * `behindAt(atMs)` behind the last bot of the line as the tick began.
   */
  function ride(kind: GroupRoad['kind'], behindAt: (atMs: number) => number, seconds: number) {
    const road: GroupRoad = {
      course: FLAT,
      plan: PLAN,
      physics: standIn(),
      ...(kind === undefined ? {} : { kind }),
    };
    let state = startGroupRide({
      line: MEMBERS,
      seed: 3,
      atMs: 0,
      rider: { distanceM: 100, speedMps: PLAN_MPS },
    });
    const ticks = [];
    for (let tick = 0; tick < seconds / TICK; tick += 1) {
      const last = Math.min(...['b1', 'b2', 'b3'].map((id) => state.bots[id]?.distanceM ?? 0));
      // `behindAt` is the open road behind the last bot's back wheel (#3633).
      const rider: MemberView = {
        distanceM: last - GROUP_BIKE_LENGTH_METRES - behindAt(state.atMs),
        speedMps: PLAN_MPS,
      };
      const step = stepGroupRide(state, { elapsedSeconds: TICK, rider }, road);
      ticks.push({ atMs: state.atMs, step });
      state = step.state;
    }
    return ticks;
  }

  // On the wheel for 20 s, beyond the reach from 20 s to 40 s, back on the last wheel after.
  const behind = (atMs: number): number => (atMs < 20_000 ? 0.65 : atMs < 40_000 ? BEYOND : 0.65);

  it('is off the back with a countdown, then dropped, then on the last wheel again, through stepGroupRide', () => {
    const ticks = ride('drop', behind, 60);
    const roleAt = (atMs: number) =>
      ticks.find((each) => each.atMs === atMs)?.step.rotation.roles['you'];
    expect(roleAt(19_000)).toBe('last-wheel');
    expect(roleAt(21_000)).toBe('off-the-back');
    expect(ticks.find((each) => each.atMs === 21_000)?.step.warningEndsAtMs).toBe(
      21_000 + GROUP_DROP_WARNING_MS - 1_000,
    );
    expect(roleAt(31_000)).toBe('dropped');
    expect(roleAt(39_000)).toBe('dropped');
    expect(ticks.find((each) => each.atMs === 39_000)?.step.warningEndsAtMs).toBeNull();
    // Back on the last wheel, through the rotation's own roles, once the change
    // the line was making is over: at its real length the old front drifts back
    // beside the line, then behind its last wheel, before it is seated (#3633).
    expect(roleAt(42_000)).toBe('dropped');
    expect(roleAt(48_000)).toBe('last-wheel');
    // On the end of the order, behind the bots, whichever of them are in the line now.
    expect(ticks.at(-1)?.step.state.rotation.order.at(-1)).toBe('you');
  });

  it('never has the line wait, regroup or sweep, and books every tick of the ride as riding', () => {
    const ticks = ride('drop', behind, 60);
    for (const { step } of ticks) {
      expect(['waiting', 'regrouping']).not.toContain(step.rotation.state.phase);
      expect(step.state.noDrop.sweep).toBeNull();
      expect(step.groupSpeedMps).toBe(PLAN_MPS);
    }
    expect(ticks.at(-1)?.step.state.ledger.ridingSeconds).toBeCloseTo(60, 9);
  });

  it('books a rider’s own pull under the plan’s speed as riding on a drop ride, and not on a no-drop one', () => {
    /** Four seconds with the rider on the front at three quarters of the plan's speed: under the fade's dwell. */
    const pull = (kind: GroupRoad['kind']) => {
      const road: GroupRoad = {
        course: FLAT,
        plan: PLAN,
        physics: standIn(),
        ...(kind === undefined ? {} : { kind }),
      };
      const line: readonly LineMember[] = [RIDER, bot('b1'), bot('b2'), bot('b3')];
      let rider: MemberView = { distanceM: 100, speedMps: 0.75 * PLAN_MPS };
      // Past the set-off a ride begins with (#3593), which no kind of ride books.
      let state = { ...startGroupRide({ line, seed: 3, atMs: 0, rider }), noDrop: startNoDrop(0) };
      for (let tick = 0; tick < 4 / TICK; tick += 1) {
        state = stepGroupRide(state, { elapsedSeconds: TICK, rider }, road).state;
        rider = { ...rider, distanceM: rider.distanceM + rider.speedMps * TICK };
      }
      expect(state.rotation.order[0]).toBe('you');
      return state.ledger.ridingSeconds;
    };
    expect(pull('drop')).toBeCloseTo(4, 9);
    expect(pull(undefined)).toBeLessThan(3.5);
  });

  it('leaves with the rider: its set-off is asked what keeps it on them, and is not booked (#3593)', () => {
    const road: GroupRoad = { course: FLAT, plan: PLAN, physics: standIn(), kind: 'drop' };
    const line: readonly LineMember[] = [bot('b1'), bot('b2'), bot('b3'), RIDER];
    const formed = startGroupRide({
      line,
      seed: 3,
      atMs: 0,
      rider: { distanceM: 100, speedMps: PLAN_MPS },
    });
    // 4.5 m off the wheel at 2 m/s: the line is asked their speed, not its plan's.
    const rider: MemberView = { distanceM: 100 - 3.85, speedMps: 2 };
    const settingOff = stepGroupRide(formed, { elapsedSeconds: TICK, rider }, road);
    expect(settingOff.state.noDrop).toMatchObject({ hold: null, setOffSinceMs: 0 });
    expect(settingOff.state.noDrop.easedSpeedMps).toBeCloseTo(2, 9);
    expect(settingOff.groupSpeedMps).toBeLessThan(PLAN_MPS);
    expect(settingOff.state.ledger.ridingSeconds).toBe(0);
    // With the set-off over, the same rider is ridden away from, and every tick is booked.
    const ridden = stepGroupRide(
      { ...formed, noDrop: startNoDrop(0) },
      { elapsedSeconds: TICK, rider },
      road,
    );
    expect(ridden.state.noDrop).toMatchObject({ setOffSinceMs: null, easedSpeedMps: null });
    expect(ridden.groupSpeedMps).toBe(PLAN_MPS);
    expect(ridden.state.ledger.ridingSeconds).toBe(TICK);
  });

  it('waits on a no-drop ride for the same rider, and never names them dropped', () => {
    const ticks = ride(undefined, behind, 60);
    expect(ticks.some(({ step }) => step.rotation.state.phase === 'waiting')).toBe(true);
    expect(ticks.every(({ step }) => step.rotation.roles['you'] !== 'dropped')).toBe(true);
    expect(ticks.every(({ step }) => step.warningEndsAtMs === null)).toBe(true);
  });
});

describe('a soft drop — #3421', () => {
  /** The rule's state with the rider dropped, a window after the countdown ended. */
  function droppedState(): { readonly state: NoDropState; readonly line: RotationState } {
    let state = startNoDrop(0);
    let line = lineOf();
    for (let atMs = 0; atMs <= GROUP_DROP_WARNING_MS; atMs += ROTATION_WINDOW_MS) {
      const step = windowAt(state, line, atMs, BEYOND);
      state = step.state;
      line = step.rotation;
    }
    expect(state.standing).toBe('dropped');
    return { state, line };
  }
  const NEXT = GROUP_DROP_WARNING_MS + ROTATION_WINDOW_MS;

  it('waits, and sends a sweep, for a rider still dropped on a window with the no-drop rules', () => {
    const { state, line } = droppedState();
    const step = windowAt(state, line, NEXT, BEYOND, {});
    expect(step.state.standing).toBe('dropped');
    expect(step.state.hold).toBe('waiting');
    expect(step.state.sweep).toBe('b3');
    expect(step.rotation.phase).toBe('waiting');
    // On a window with the drop rules, as on the climb, nobody waits.
    const climbing = windowAt(state, line, NEXT, BEYOND);
    expect(climbing.state.hold).toBeNull();
  });

  it('puts a dropped rider back on the end of the order inside the reach while the line regroups', () => {
    const { state, line } = droppedState();
    const regrouping = { ...state, hold: 'regrouping' as const };
    const held = { ...line, phase: 'regrouping' as const };
    const inside = NO_DROP_REACH_METRES - 5;
    const step = windowAt(regrouping, held, NEXT, inside, {});
    expect(step.state.standing).toBe('gapped');
    expect(step.rotation.order).toEqual(['b1', 'b2', 'b3', 'you']);
    // And the regroup runs on, its settle counted from now.
    expect(step.state.hold).toBe('regrouping');
    expect(step.state.insideSinceMs).toBe(NEXT);
    // Beyond the reach, still dropped, the settle not begun.
    const beyond = windowAt(regrouping, held, NEXT, BEYOND, {});
    expect(beyond.state.standing).toBe('dropped');
    expect(beyond.state.insideSinceMs).toBeNull();
    // Not while the line has no regroup: then the wheel band, as on a drop ride.
    const waiting = windowAt({ ...state, hold: 'waiting' }, line, NEXT, inside, {});
    expect(waiting.state.standing).toBe('dropped');
  });

  it('measures a dropped rider from the line, not from the sweep come back to them', () => {
    const { state, line } = droppedState();
    const swept = { ...state, sweep: 'b3' };
    const members = membersAt(NEXT, 0);
    // The rider 27 m behind b2, off its wheel; the sweep b3 come back to 2 m ahead of them.
    const riderM = (members.b2 as MemberView).distanceM - GROUP_BIKE_LENGTH_METRES - 27;
    const you = { ...(members.you as MemberView), distanceM: riderM };
    const step = stepNoDrop(swept, {
      atMs: NEXT,
      rotation: line,
      members: { ...members, you, b3: { ...you, distanceM: riderM + 2 } },
      groupSpeedMps: PLAN_MPS,
      riderPlanSpeedMps: PLAN_MPS,
      course: FLAT,
      riderStopped: false,
    });
    // On the sweep's wheel, but not on the line's: still dropped.
    expect(step.state.standing).toBe('dropped');
    expect(step.state.behindM).toBeCloseTo(27, 9);
    expect(step.rotation.order).toEqual(['b1', 'b2', 'b3']);
  });

  it('sees the top of a climb only on a window with the no-drop rules, and regroups on the first of them', () => {
    // A climb from 100 m to 490 m: at 500 m the front is just over its top.
    const crest = courseOf([
      [100, 0],
      [390, 6],
      [2_000, 0],
    ]);
    const { state, line } = droppedState();
    const view = {
      atMs: NEXT,
      rotation: line,
      members: membersAt(0, BEYOND),
      groupSpeedMps: PLAN_MPS,
      riderPlanSpeedMps: PLAN_MPS,
      course: crest,
      riderStopped: false,
    };
    // Read on the climb's last window with the drop rules: not seen, so not used up.
    const last = stepNoDrop({ ...state, overTheTop: false }, { ...view, drop: true });
    expect(last.state.overTheTop).toBe(false);
    expect(last.state.hold).toBeNull();
    // The next window, with the no-drop rules: over the top, and the line regroups.
    const over = stepNoDrop(last.state, { ...view, atMs: NEXT + ROTATION_WINDOW_MS });
    expect(over.state.overTheTop).toBe(true);
    expect(over.state.hold).toBe('regrouping');
  });

  it('rides the drop rules only with the front on a climb, through stepGroupRide', () => {
    /** The first tick of a soft drop with the rider beyond the reach of the line, on `course`. */
    const first = (course: GroupRoad['course']) => {
      const road: GroupRoad = { course, plan: PLAN, physics: standIn(), kind: 'soft-drop' };
      const state = startGroupRide({
        line: MEMBERS,
        seed: 3,
        atMs: 0,
        rider: { distanceM: 100, speedMps: PLAN_MPS },
      });
      const lastBot = Math.min(...['b1', 'b2', 'b3'].map((id) => state.bots[id]?.distanceM ?? 0));
      return stepGroupRide(
        state,
        { elapsedSeconds: 0.25, rider: { distanceM: lastBot - BEYOND, speedMps: PLAN_MPS } },
        road,
      );
    };
    // On a climb: warned, and nobody waits.
    const climbing = first(
      courseOf([
        [1_000, 6],
        [2_000, 0],
      ]),
    );
    expect(climbing.line.climbAheadM).toBe(0);
    expect(climbing.warningEndsAtMs).toBe(GROUP_DROP_WARNING_MS);
    expect(climbing.rotation.state.phase).not.toBe('waiting');
    // On the flat: no warning, and the line waits, as a no-drop line does.
    const flat = first(FLAT);
    expect(flat.warningEndsAtMs).toBeNull();
    expect(flat.rotation.state.phase).toBe('waiting');
  });

  describe('through stepGroupRide, a rider already dropped', () => {
    /** 200 m of flat, then a climb: the front at 100 m reads `before-climb`. */
    const BEFORE = courseOf([
      [300, 0],
      [1_000, 6],
      [2_000, 0],
    ]);
    const road = (course: GroupRoad['course'], kind: GroupRoad['kind']): GroupRoad => ({
      course,
      plan: PLAN,
      physics: standIn(),
      ...(kind === undefined ? {} : { kind }),
    });
    /** A line at 100 m with the rider dropped and the line waiting, the last window as given. */
    const waitingFor = (onDropRules: boolean) => {
      const state = startGroupRide({
        line: MEMBERS,
        seed: 3,
        atMs: 0,
        rider: { distanceM: 100, speedMps: PLAN_MPS },
      });
      return {
        ...state,
        onDropRules,
        noDrop: { ...state.noDrop, standing: 'dropped' as const, hold: 'waiting' as const },
      };
    };
    const tickFrom = (state: ReturnType<typeof waitingFor>, kind: GroupRoad['kind']) => {
      const lastBot = Math.min(...['b1', 'b2', 'b3'].map((id) => state.bots[id]?.distanceM ?? 0));
      return stepGroupRide(
        state,
        { elapsedSeconds: 0.25, rider: { distanceM: lastBot - BEYOND, speedMps: PLAN_MPS } },
        road(BEFORE, kind),
      );
    };

    it('keeps its wait over the road before the next climb, when the last window rode the no-drop rules', () => {
      const answer = tickFrom(waitingFor(false), 'soft-drop');
      expect(answer.line.climbAheadM).toBeGreaterThan(0);
      expect(answer.state.noDrop.hold).toBe('waiting');
      expect(answer.rotation.state.phase).toBe('waiting');
      expect(answer.state.onDropRules).toBe(false);
    });

    it('keeps the drop rules through an easing inside the climb, when the last window rode them', () => {
      const answer = tickFrom(waitingFor(true), 'soft-drop');
      expect(answer.state.noDrop.hold).toBeNull();
      expect(answer.rotation.state.phase).not.toBe('waiting');
      expect(answer.state.onDropRules).toBe(true);
    });

    it('books a soft drop on a climb as a no-drop ride is booked, not as a drop ride is', () => {
      const climbing = road(
        courseOf([
          [1_000, 6],
          [2_000, 0],
        ]),
        'soft-drop',
      );
      const start = startGroupRide({
        line: MEMBERS,
        seed: 3,
        atMs: 0,
        rider: { distanceM: 100, speedMps: PLAN_MPS },
      });
      // The line is held, and its front is well under the plan's speed.
      const slow = Object.fromEntries(
        Object.entries(start.bots).map(([id, bot]) => [id, { ...bot, speedMps: 0.5 }]),
      );
      const held = { ...start, heldFromM: 90, bots: slow };
      const rider = { distanceM: 100, speedMps: PLAN_MPS };
      // A drop ride's held window is booked as riding: nothing is held back.
      const dropRide = stepGroupRide(
        held,
        { elapsedSeconds: 0.25, rider },
        {
          ...climbing,
          kind: 'drop',
        },
      );
      expect(dropRide.state.heldFromM).toBeNull();
      // A soft drop on its climb is booked as a no-drop ride's: the held window stays unbooked.
      const soft = stepGroupRide(held, { elapsedSeconds: 0.25, rider }, climbing);
      expect(soft.line.climbAheadM).toBe(0);
      expect(soft.state.heldFromM).not.toBeNull();
    });
  });
});
