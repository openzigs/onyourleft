// SPDX-License-Identifier: Apache-2.0

/**
 * #3301: the no-drop rule's own table, a window at a time, on lines laid out
 * by hand. What the bots then ride is `step.test.ts`; the issue's criteria on
 * whole rides through the real physics are
 * `packages/physics/src/group-no-drop.test.ts`.
 */

import { describe, expect, it } from 'vitest';

import type { BotCapacity } from '../lap-race/wbal';
import { pacerTerrainAt } from '../pacer/terrain-rule';
import { GroupRideError } from './errors';
import { courseOf, FLAT_COURSE } from './fixtures/courses';
import noDropSource from './no-drop.ts?raw';
import {
  NO_DROP_BREAK_AWAY_METRES,
  NO_DROP_BREAK_CLEAR_METRES,
  NO_DROP_BREAK_DWELL_MS,
  NO_DROP_BREAK_OPENING_MPS,
  NO_DROP_BREAK_SLOWING_MPS,
  NO_DROP_CARRIED_MOST_METRES,
  NO_DROP_LIFT_CARRIES_MS,
  NO_DROP_FULL_EASE_SECONDS,
  NO_DROP_CAUGHT_DWELL_MS,
  NO_DROP_CLIMB_RISE_METRES,
  NO_DROP_GAPPED_METRES,
  NO_DROP_PACE_CUT,
  NO_DROP_PACE_REAL_LOSS_MS,
  NO_DROP_PACE_REPEAT_MS,
  NO_DROP_PACE_RISE_PER_MINUTE,
  NO_DROP_PASS_METRES,
  NO_DROP_REACH_METRES,
  NO_DROP_RELEASE_MS,
  NO_DROP_SETTLE_MS,
  NO_DROP_SOFT_EASE_SHARE,
  NO_DROP_SOFT_RELEASE_MS,
  NO_DROP_WAIT_METRES,
  NO_DROP_WAIT_OPENING_MS,
  NO_DROP_WHEEL_HELD_MS,
  NO_DROP_SWEEP_TOW_REST_MS,
  NO_DROP_SWEEP_TOW_SHARE,
  NO_DROP_SET_OFF_BUILD_MS,
  NO_DROP_SET_OFF_OWN_SPEED_METRES,
  NO_DROP_SET_OFF_REACHED_MPS,
  NO_DROP_SET_OFF_WHEEL_METRES,
  noDropRole,
  noDropPacedToRider,
  noDropWaitingForRider,
  noDropWaitTold,
  RIDER_STANDINGS,
  startNoDrop,
  stepNoDrop,
  type NoDropState,
  type NoDropView,
} from './no-drop';
import { RIDER_ROLES, type LinePhase } from './roles';
import { GROUP_BIKE_LENGTH_METRES } from './spacing';
import {
  startRotation,
  type LineMember,
  type MemberView,
  type RotationPull,
  type RotationState,
} from './rotation';
import { GROUP_RIDE_CODE_VERSION } from './version';

const PLAN_MPS = 8;
const FLAT = courseOf(FLAT_COURSE);
/** Level, 400 m at 6 % from 1 000 m, level: the top is at 1 400 m. */
const CLIMB = courseOf([
  [1_000, 0],
  [400, 6],
  [2_000, 0],
]);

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

/** A steady line in `order`, with `aside` out of it. */
function lineOf(
  order: readonly string[] = ['b1', 'b2', 'b3', 'you'],
  phase: LinePhase = 'steady',
  aside: string | null = null,
): RotationState {
  return { ...startRotation({ line: MEMBERS, seed: 1, atMs: 0 }), phase, order, aside };
}

/** Odometers by id, every member at `speedMps` unless the rider's is named. */
/**
 * Under this, a rider no nearer the one ahead of them on the road counts as
 * behind that rider and not beside them, metres: **0.5**, under the 0.65 m
 * wheel gap these tests lay a line out at.
 */
const BESIDE_UNDER_METRES = 0.5;

/**
 * The line `at` at its real length (#3633). These tests lay a line out as
 * the open road ahead of each front wheel, as the rules read it: b2 0.65 m
 * behind b1 is on its wheel, the rider 12 m behind b3 is 12 m off it. On the
 * road each rider is also a bike length further back for every rider ahead of
 * them by {@link BESIDE_UNDER_METRES} or more; one nearer than that is beside
 * the rider ahead, and stays where it is written beside them.
 */
function atLength(at: Readonly<Record<string, number>>): Readonly<Record<string, number>> {
  const byRoad = Object.entries(at).sort(([, a], [, b]) => b - a);
  const laid: Record<string, number> = {};
  let back = 0;
  byRoad.forEach(([id, distanceM], index) => {
    const ahead = byRoad[index - 1];
    if (ahead !== undefined && ahead[1] - distanceM >= BESIDE_UNDER_METRES) {
      back += GROUP_BIKE_LENGTH_METRES;
    }
    laid[id] = distanceM - back;
  });
  return laid;
}

/** Every member at `at`, as written: front wheel to front wheel. */
function membersExactlyAt(
  at: Readonly<Record<string, number>>,
  riderSpeedMps = PLAN_MPS,
): Readonly<Record<string, MemberView>> {
  return Object.fromEntries(
    Object.entries(at).map(([id, distanceM]) => [
      id,
      { distanceM, speedMps: id === 'you' ? riderSpeedMps : PLAN_MPS },
    ]),
  );
}

/** Every member at the line `at` laid out at its real length ({@link atLength}). */
function membersAt(
  at: Readonly<Record<string, number>>,
  riderSpeedMps = PLAN_MPS,
): Readonly<Record<string, MemberView>> {
  return membersExactlyAt(atLength(at), riderSpeedMps);
}

/** The bots a wheel gap apart from `frontM` back, and the rider `behindM` behind b3. */
function riderBehind(behindM: number, riderSpeedMps = PLAN_MPS, frontM = 500) {
  return membersAt(
    { b1: frontM, b2: frontM - 0.65, b3: frontM - 1.3, you: frontM - 1.3 - behindM },
    riderSpeedMps,
  );
}

function viewOf(
  members: Readonly<Record<string, MemberView>>,
  more: Partial<NoDropView> = {},
): NoDropView {
  return {
    atMs: 0,
    rotation: lineOf(),
    members,
    groupSpeedMps: PLAN_MPS,
    riderPlanSpeedMps: more.groupSpeedMps ?? PLAN_MPS,
    course: FLAT,
    riderStopped: false,
    ...more,
  };
}

const START = startNoDrop(0);
const decide = (members: Readonly<Record<string, MemberView>>, more: Partial<NoDropView> = {}) =>
  stepNoDrop(START, viewOf(members, more));

describe('where the rider stands', () => {
  it('is with the line on a wheel: no sweep, no hold, and the line untouched', () => {
    const view = viewOf(riderBehind(0.65));
    const step = stepNoDrop(START, view);
    expect(step.state).toEqual({
      nextWindowAtMs: 1_000,
      hold: null,
      standing: 'with',
      sweep: null,
      easedSpeedMps: null,
      paceShare: null,
      climbShare: null,
      behindM: step.state.behindM,
      riderSpeedMps: PLAN_MPS,
      openingSinceMs: null,
      wheelSinceMs: 0,
      backSinceMs: null,
      steadySinceMs: null,
      holdSinceMs: null,
      waitEndedMs: null,
      lossCounts: false,
      lossRepeats: false,
      softWait: false,
      cutThisHold: false,
      restarting: false,
      setOffSinceMs: null,
      setOffRidden: false,
      told: false,
      insideSinceMs: null,
      overTheTop: false,
      warningEndsAtMs: null,
      clearSinceMs: null,
      clearFromM: 0,
      clearCarried: false,
      liftingSinceMs: null,
      liftedAtMs: null,
      caughtSinceMs: null,
      towing: false,
      towRestUntilMs: null,
    });
    expect(step.state.behindM).toBeCloseTo(0.65, 9);
    expect(step.rotation).toBe(view.rotation);
  });

  it('is gapped over 5 m off the wheel and off the back over the draft’s 30 m, and not at either', () => {
    expect(NO_DROP_GAPPED_METRES).toBe(5);
    expect(NO_DROP_REACH_METRES).toBe(30);
    expect(decide(riderBehind(5)).state.standing).toBe('with');
    expect(decide(riderBehind(5.01)).state.standing).toBe('gapped');
    expect(decide(riderBehind(30)).state.standing).toBe('gapped');
    expect(decide(riderBehind(30.01)).state.standing).toBe('off-the-back');
  });

  it('measures a rider in the middle of the line from the bot in the seat ahead, not from a bot behind them', () => {
    const rotation = lineOf(['b1', 'b2', 'you', 'b3']);
    // 6 m off b2's wheel, with b3 on their own.
    const members = membersAt({ b1: 500, b2: 499.35, you: 493.35, b3: 492.7 });
    const step = decide(members, { rotation });
    expect(step.state.standing).toBe('gapped');
    expect(step.state.sweep).toBe('b2');
    // They keep their seat: b3 stays on the rider's wheel.
    expect(step.rotation).toBe(rotation);
  });

  it('measures a rider who is aside after a pull from the line’s last wheel', () => {
    const rotation = lineOf(['b1', 'b2', 'b3'], 'latching', 'you');
    expect(decide(riderBehind(6), { rotation }).state).toMatchObject({
      standing: 'gapped',
      sweep: 'b3',
    });
    // Still drifting back beside the line: ahead of the last wheel, and with it.
    const beside = membersAt({ b1: 500, b2: 499.35, b3: 498.7, you: 500.4 });
    expect(
      decide(beside, { rotation: lineOf(['b1', 'b2', 'b3'], 'changing', 'you') }).state,
    ).toMatchObject({ standing: 'with', sweep: null });
  });

  it('has a rider on the front with the line, whatever is behind them', () => {
    const rotation = lineOf(['you', 'b1', 'b2', 'b3']);
    const members = membersAt({ you: 500, b1: 440, b2: 439, b3: 438 }, 3);
    expect(decide(members, { rotation }).state).toMatchObject({ standing: 'with', hold: null });
  });

  it('never holds a line with no rider in it', () => {
    const bots = [bot('b1'), bot('b2'), bot('b3')];
    const rotation: RotationState = {
      ...startRotation({ line: bots, seed: 1, atMs: 0 }),
      phase: 'steady',
    };
    const view = viewOf(membersAt({ b1: 500, b2: 460, b3: 400 }), { rotation });
    const step = stepNoDrop(START, view);
    expect(step.state).toEqual({ ...START, nextWindowAtMs: 1_000 });
    expect(step.rotation).toBe(rotation);
  });
});

describe('the sweep', () => {
  it('is the last bot of the line ahead of a rider who is gapped or off the back, and nobody otherwise', () => {
    expect(decide(riderBehind(0.65)).state.sweep).toBeNull();
    expect(decide(riderBehind(12)).state.sweep).toBe('b3');
    expect(decide(riderBehind(45)).state.sweep).toBe('b3');
  });

  it('is nobody where only one bot is ahead of the rider: that bot is the line', () => {
    const rotation = lineOf(['b1', 'you', 'b2', 'b3']);
    const members = membersAt({ b1: 500, you: 488, b2: 487.35, b3: 486.7 });
    expect(decide(members, { rotation }).state).toMatchObject({ standing: 'gapped', sweep: null });
  });

  it('is not counted once it is back with the rider: the gap is to the bot ahead of it', () => {
    // b3 has dropped back to sit a wheel gap ahead of the rider, 12 m behind b2.
    const members = membersAt({ b1: 500, b2: 499.35, b3: 487.35, you: 486.7 });
    const sweeping: NoDropState = { ...START, standing: 'gapped', sweep: 'b3' };
    expect(stepNoDrop(sweeping, viewOf(members)).state).toMatchObject({
      standing: 'gapped',
      sweep: 'b3',
    });
    // A bot that is not the sweep, in the same place, is a wheel the rider is on.
    expect(stepNoDrop(START, viewOf(members)).state).toMatchObject({
      standing: 'with',
      sweep: null,
    });
    // Back within 5 m of b2 behind their sweep, the rider is with the line and nobody sweeps.
    // b3 2 m behind b2, the rider on its wheel 4.4 m behind b2: a bike's length and two gaps.
    const back = membersExactlyAt({ b1: 500, b2: 497.6, b3: 493.85, you: 491.45 });
    expect(stepNoDrop(sweeping, viewOf(back)).state).toMatchObject({
      standing: 'with',
      sweep: null,
    });
  });

  it('let go while still up the road of the bot ahead of it, is not the tail: no flip back to off the back (#3543)', () => {
    // The screen rider's hilly ride: b3, the sweep, left 60 m up the road of
    // the line, which the rider has caught; they are on b2's wheel.
    const members = membersAt({ b1: 500, b2: 499.35, b3: 560, you: 498.7 });
    const sweeping: NoDropState = { ...START, standing: 'gapped', sweep: 'b3' };
    const released = stepNoDrop(sweeping, viewOf(members)).state;
    expect(released).toMatchObject({ standing: 'with', sweep: null });
    // The window after the release, with nobody sweeping, they are still with it.
    const after = stepNoDrop(released, viewOf(members, { atMs: released.nextWindowAtMs })).state;
    expect(after).toMatchObject({ standing: 'with', sweep: null });
    expect(after.behindM).toBeCloseTo(0.65, 6);
    // Past b2, the rider is measured from b1, the nearest of the line still ahead of them (#4059).
    const through = membersAt({ b1: 500, b2: 499.35, b3: 503, you: 499.5 });
    const past = stepNoDrop(START, viewOf(through)).state;
    expect(past).toMatchObject({ standing: 'with', sweep: null });
    expect(past.behindM).toBeCloseTo(0.5, 6);
    // A bot in its seat behind the one ahead of it is still the tail: 12 m back from b3 is gapped.
    const gapped = membersAt({ b1: 500, b2: 499.35, b3: 498.7, you: 486.7 });
    expect(stepNoDrop(START, viewOf(gapped)).state).toMatchObject({
      standing: 'gapped',
      sweep: 'b3',
    });
  });

  it('let go 60 m up the road, does not flip a rider just past the bot ahead of it, window after window (#4059)', () => {
    // 10 cm past b2, b1 0.55 m ahead: on the line, whatever b3 does.
    const members = membersAt({ b1: 500, b2: 499.35, b3: 560, you: 499.45 });
    let state: NoDropState = START;
    for (let window = 0; window < 6; window += 1) {
      state = stepNoDrop(state, viewOf(members, { atMs: state.nextWindowAtMs })).state;
      expect(state, `window ${String(window)}`).toMatchObject({ standing: 'with', sweep: null });
      expect(state.behindM).toBeCloseTo(0.55, 6);
    }
  });

  it('let go 60 m up the road, does not flip a rider past the whole line, window after window (#4061)', () => {
    // It changes what the line decides: a ride kept under 22 is not replayed under it.
    expect(GROUP_RIDE_CODE_VERSION).toBeGreaterThanOrEqual(23);
    // 0.5 m past b1, the front: every bot of the line is behind the rider but
    // b3, which is up the road of the line and not its tail. With the line.
    const members = membersAt({ b1: 500, b2: 499.35, b3: 560, you: 500.5 });
    let state: NoDropState = START;
    for (let window = 0; window < 6; window += 1) {
      state = stepNoDrop(state, viewOf(members, { atMs: state.nextWindowAtMs })).state;
      expect(state, `window ${String(window)}`).toMatchObject({ standing: 'with', sweep: null });
      expect(state.behindM).toBe(0);
    }
    // Past the rest but on b3's wheel, as after a regroup: from b3, the gap they have to it.
    const onIt = stepNoDrop(
      START,
      viewOf(membersAt({ b1: 500, b2: 499.35, b3: 503, you: 501.25 })),
    );
    expect(onIt.state).toMatchObject({ standing: 'with', sweep: null });
    expect(onIt.state.behindM).toBeCloseTo(1.75, 6);
    // Past b2 with b1 still up the road, they have not passed the line: from b3, the nearer.
    const strung = membersAt({ b1: 520, b2: 499.35, b3: 510, you: 500 });
    const gapped = stepNoDrop(START, viewOf(strung)).state;
    expect(gapped.standing).toBe('gapped');
    expect(gapped.behindM).toBeCloseTo(10, 6);
  });

  it('measures from the nearer of any tail out of road order, not only a released sweep, on purpose (#3543)', () => {
    // b3 in its seat, 10 cm up the road of b2, nobody ever swept: the rider is
    // 4.95 m off b2 and 5.05 m off b3. From the nearer, they are with the line.
    const members = membersAt({ b1: 500, b2: 499.35, b3: 499.45, you: 494.4 });
    const state = stepNoDrop(START, viewOf(members)).state;
    expect(state).toMatchObject({ standing: 'with', sweep: null });
    expect(state.behindM).toBeCloseTo(4.95, 6);
  });
});

describe('the seat follows the road (#3498, the owner’s ruling of 2026-11-29)', () => {
  it('gives a rider in the line the seat of each member they ride past, and the front past the front', () => {
    const rotation = lineOf(['b1', 'b2', 'b3', 'you']);
    const twoUp = decide(membersAt({ b1: 500, b2: 499.35, you: 499.4, b3: 498.7 }), { rotation });
    expect(twoUp.rotation.order).toEqual(['b1', 'b2', 'you', 'b3']);
    expect(twoUp.state.standing).toBe('with');
    const front = decide(membersAt({ you: 500.1, b1: 500, b2: 499.35, b3: 498.7 }), { rotation });
    expect(front.rotation.order).toEqual(['you', 'b1', 'b2', 'b3']);
    expect(front.state.standing).toBe('with');
  });

  it('leaves a rider level with the member ahead in their seat: past it is more than the draft’s level', () => {
    const rotation = lineOf(['b1', 'you', 'b2', 'b3']);
    expect(NO_DROP_PASS_METRES).toBe(0.05);
    const level = decide(membersAt({ you: 500.05, b1: 500, b2: 499.35, b3: 498.7 }), { rotation });
    expect(level.rotation).toBe(rotation);
    const past = decide(membersAt({ you: 500.06, b1: 500, b2: 499.35, b3: 498.7 }), { rotation });
    expect(past.rotation.order).toEqual(['you', 'b1', 'b2', 'b3']);
  });

  it('gives no seat to a rider the line holds for, nor to one off the wheel at the last window', () => {
    const members = membersAt({ b1: 500, b2: 499.35, you: 499.4, b3: 498.7 });
    const held = lineOf(['b1', 'b2', 'b3', 'you'], 'waiting');
    const waited = stepNoDrop({ ...START, hold: 'waiting' }, viewOf(members, { rotation: held }));
    expect(waited.rotation.order).toEqual(['b1', 'b2', 'b3', 'you']);
    const rotation = lineOf(['b1', 'b2', 'b3', 'you']);
    const offTheWheel = stepNoDrop({ ...START, behindM: 1.01 }, viewOf(members, { rotation }));
    expect(offTheWheel.rotation).toBe(rotation);
  });
});

describe('a rider off the front: a real break, once (#3498)', () => {
  /** The rider `leadM` clear of b1 at the front, front wheel to front wheel, the line 2.4 m apart, riding `speedMps` to the bots’ 8. */
  const clearBy = (leadM: number, speedMps: number) =>
    membersExactlyAt({ you: 500 + leadM, b1: 500, b2: 497.6, b3: 495.2 }, speedMps);
  /** `state` stepped on a window a second, the rider gaining `gainM` a window from `fromM` clear. */
  function ride(
    state: NoDropState,
    rotation: RotationState,
    windows: number,
    fromM: number,
    gainM: number,
    speedMps: number,
  ) {
    let step = { state, rotation };
    const seen: { standing: string; order: readonly string[] }[] = [];
    for (let at = 0; at < windows; at += 1) {
      step = stepNoDrop(
        step.state,
        viewOf(clearBy(fromM + gainM * at, speedMps), {
          atMs: at * 1_000,
          rotation: step.rotation,
        }),
      );
      seen.push({ standing: step.state.standing, order: step.rotation.order });
    }
    return { step, seen };
  }

  it('is clear only past the line’s 2.4 m and the wheel band, and a break only after the dwell, further clear and riding away', () => {
    expect(NO_DROP_BREAK_CLEAR_METRES).toBeCloseTo(3.4, 12);
    expect(NO_DROP_BREAK_DWELL_MS).toBe(3_000);
    expect(NO_DROP_BREAK_AWAY_METRES).toBe(1);
    expect(NO_DROP_BREAK_OPENING_MPS).toBeCloseTo(2 / 3.6, 12);
    // In the middle of the line, 3.45 m clear of the front and riding away from it at 11 m/s.
    const rotation = lineOf(['b1', 'you', 'b2', 'b3']);
    const { seen } = ride(START, rotation, 5, 3.45, 3, 11);
    // Clear from the first window and not yet a break: their seat, and with the line.
    expect(seen.slice(0, 3).map((each) => each.standing)).toEqual(['with', 'with', 'with']);
    expect(seen[0]?.order).toEqual(['b1', 'you', 'b2', 'b3']);
    // 3 s on, further clear and riding away: off the front, and to the back of the order.
    expect(seen[3]).toEqual({ standing: 'off-the-front', order: ['b1', 'b2', 'b3', 'you'] });
    expect(seen[4]).toEqual({ standing: 'off-the-front', order: ['b1', 'b2', 'b3', 'you'] });
  });

  it('is not off the front at 3.4 m, however long', () => {
    const rotation = lineOf(['b1', 'you', 'b2', 'b3']);
    const { seen } = ride(START, rotation, 6, 3.4, 0, 11);
    expect(seen.every((each) => each.standing === 'with')).toBe(true);
  });

  it('is not a break for a rider who rolled through to the front and is not riding away from the wheel behind them', () => {
    // On the front 3.45 m clear of the bot on their wheel, as the 180 W rider of the harness is,
    // and under 2 km/h faster than it: a bot closing on a rider’s wheel is not a break.
    const rotation = lineOf(['you', 'b1', 'b2', 'b3']);
    const slow = ride(START, rotation, 6, 3.45, 0.15, PLAN_MPS + 0.5);
    expect(slow.seen.every((each) => each.standing === 'with')).toBe(true);
    expect(slow.step.rotation.order).toEqual(['you', 'b1', 'b2', 'b3']);
    // Riding away, but not 1 m further clear in the 3 s: not yet.
    const near = ride(START, rotation, 4, 3.45, 0.3, 11);
    expect(near.seen.every((each) => each.standing === 'with')).toBe(true);
  });

  it('gives the front to a rider who is clear for the dwell and not riding away: they are the front, not ahead of it', () => {
    const rotation = lineOf(['b1', 'b2', 'b3', 'you']);
    const { seen } = ride(START, rotation, 4, 3.65, 0, PLAN_MPS);
    expect(seen[2]?.order).toEqual(['b1', 'b2', 'b3', 'you']);
    expect(seen[3]).toEqual({ standing: 'with', order: ['you', 'b1', 'b2', 'b3'] });
  });

  it('stays off the front, and takes no seat, until they are behind the line’s last bot, then is in their seat at its back', () => {
    const rotation = lineOf(['b1', 'b2', 'b3', 'you']);
    const away: NoDropState = { ...START, standing: 'off-the-front' };
    // Level with b1, and just ahead of b3: still away, and the order is untouched.
    for (const riderM of [500, 498.71]) {
      const step = decide(membersAt({ you: riderM, b1: 500, b2: 499.35, b3: 498.7 }), {
        rotation,
      });
      const held = stepNoDrop(away, viewOf(members(riderM), { rotation }));
      expect(held.state.standing).toBe('off-the-front');
      expect(held.rotation).toBe(rotation);
      expect(step.state.standing).toBe('with');
    }
    const back = stepNoDrop(away, viewOf(members(498.05), { rotation }));
    expect(back.state.standing).toBe('with');
    expect(back.rotation).toBe(rotation);
    function members(riderM: number) {
      return membersAt({ you: riderM, b1: 500, b2: 499.35, b3: 498.7 });
    }
  });

  it('has them back once they have been behind the line’s front bot for 5 s, and then gives them the seat the road does (#3593)', () => {
    expect(NO_DROP_CAUGHT_DWELL_MS).toBe(5_000);
    const rotation = lineOf(['b1', 'b2', 'b3', 'you']);
    // Between b1 and b2: the line has caught them, and a bot is still behind them.
    const inTheLine = membersAt({ b1: 500, you: 499.6, b2: 499.35, b3: 498.7 });
    let state: NoDropState = { ...START, standing: 'off-the-front' };
    for (let atMs = 0; atMs < NO_DROP_CAUGHT_DWELL_MS; atMs += 1_000) {
      const step = stepNoDrop(state, viewOf(inTheLine, { atMs, rotation }));
      expect(step.state).toMatchObject({ standing: 'off-the-front', caughtSinceMs: 0 });
      expect(step.rotation).toBe(rotation);
      state = step.state;
    }
    const back = stepNoDrop(state, viewOf(inTheLine, { atMs: NO_DROP_CAUGHT_DWELL_MS, rotation }));
    expect(back.state.standing).toBe('with');
    // The next window, the seat follows the road: behind b1, ahead of b2.
    const seated = stepNoDrop(back.state, viewOf(inTheLine, { atMs: 6_000, rotation }));
    expect(seated.rotation.order).toEqual(['b1', 'you', 'b2', 'b3']);
    expect(seated.state).toMatchObject({ standing: 'with', caughtSinceMs: null });
  });

  it('starts the 5 s again for a rider who rides back ahead of the front bot', () => {
    const rotation = lineOf(['b1', 'b2', 'b3', 'you']);
    const behind = membersAt({ b1: 500, you: 499.6, b2: 499.35, b3: 498.7 });
    const ahead = membersAt({ you: 501, b1: 500, b2: 499.35, b3: 498.7 });
    const away: NoDropState = { ...START, standing: 'off-the-front' };
    const caught = stepNoDrop(away, viewOf(behind, { atMs: 0, rotation })).state;
    const clear = stepNoDrop(caught, viewOf(ahead, { atMs: 4_000, rotation })).state;
    expect(clear).toMatchObject({ standing: 'off-the-front', caughtSinceMs: null });
    const again = stepNoDrop(clear, viewOf(behind, { atMs: 5_000, rotation })).state;
    expect(again).toMatchObject({ standing: 'off-the-front', caughtSinceMs: 5_000 });
  });

  it('is re-seated once a break: a rider who stays away is never moved again', () => {
    const rotation = lineOf(['b1', 'you', 'b2', 'b3']);
    const { seen } = ride(START, rotation, 10, 3.45, 3, 11);
    const spells = seen.filter(
      (each, at) => each.standing === 'off-the-front' && seen[at - 1]?.standing !== 'off-the-front',
    );
    expect(spells).toHaveLength(1);
    expect(seen.slice(3).every((each) => each.order.at(-1) === 'you')).toBe(true);
  });

  it('takes a rider aside after a pull who rides away out of the place aside, to the back of the line', () => {
    const rotation = lineOf(['b1', 'b2', 'b3'], 'changing', 'you');
    const { step } = ride(START, rotation, 4, 3.45, 3, 11);
    expect(step.state.standing).toBe('off-the-front');
    expect(step.rotation).toMatchObject({
      order: ['b1', 'b2', 'b3', 'you'],
      aside: null,
      phase: 'steady',
    });
  });

  it('is not a rider who has just pulled off and is still ahead of the new front', () => {
    const rotation = lineOf(['b1', 'b2', 'b3'], 'changing', 'you');
    const members = membersAt({ you: 500.65, b1: 500, b2: 499.35, b3: 498.7 });
    expect(decide(members, { rotation }).state.standing).toBe('with');
  });

  it('is never chased nor waited for off the front, a stopped rider included', () => {
    const rotation = lineOf(['b1', 'b2', 'b3', 'you']);
    const away: NoDropState = { ...START, standing: 'off-the-front' };
    const members = membersAt({ you: 512, b1: 500, b2: 499.35, b3: 498.7 }, 11);
    const step = stepNoDrop(away, viewOf(members, { rotation, riderStopped: true }));
    expect(step.rotation.phase).toBe('steady');
    expect(step.state).toMatchObject({
      standing: 'off-the-front',
      sweep: null,
      hold: null,
      easedSpeedMps: null,
    });
  });
});

describe('the hand-over and the rider’s own surge (#3498, with #3499)', () => {
  /** b1's pull as the rotation starts it, by `by`, from `fromMs`. */
  const pullOf = (by: string, more: Partial<RotationPull> = {}): RotationPull => ({
    by,
    fromMs: 0,
    endsAtMs: 30_000,
    asked: 0,
    fadingSinceMs: null,
    fadingFromMps: null,
    surgingSinceMs: null,
    ...more,
  });

  it('does not give the rider back the front a member coming through is still coming past', () => {
    // b1 came through (#3499) and is still 0.3 m behind the rider on the seat behind it.
    const members = membersAt({ you: 500.3, b1: 500, b2: 499.35, b3: 498.7 });
    const coming = {
      ...lineOf(['b1', 'you', 'b2', 'b3']),
      pull: pullOf('b1', { comingPast: 'you' }),
    };
    expect(decide(members, { rotation: coming }).rotation.order).toEqual(['b1', 'you', 'b2', 'b3']);
    // The same pull with no member coming past: the seat follows the road.
    const plain = { ...coming, pull: pullOf('b1') };
    expect(decide(members, { rotation: plain }).rotation.order).toEqual(['you', 'b1', 'b2', 'b3']);
  });

  /** The rider 5 m clear of b1, riding away, on the front of their own pull, clear since 3 s ago. */
  function surging(surgingSinceMs: number) {
    const rotation = {
      ...lineOf(['you', 'b1', 'b2', 'b3']),
      pull: pullOf('you', { fromMs: 0, surgingSinceMs }),
    };
    const primed: NoDropState = { ...START, clearSinceMs: 2_000, clearFromM: 2.8 };
    return stepNoDrop(
      primed,
      viewOf(membersAt({ you: 505, b1: 500, b2: 499.35, b3: 498.7 }, 11), {
        atMs: 5_000,
        rotation,
      }),
    );
  }

  it('is no break for a rider who lifts on their own pull: they gap off the front on it', () => {
    const lifted = surging(2_000);
    expect(lifted.state.standing).toBe('with');
    expect(lifted.state.clearSinceMs).toBeNull();
    expect(lifted.rotation.order[0]).toBe('you');
  });

  it('is a break for a rider who reached the front already surging, in the first window of their pull', () => {
    const attacked = surging(1_000);
    expect(attacked.state.standing).toBe('off-the-front');
    expect(attacked.rotation.order).toEqual(['b1', 'b2', 'b3', 'you']);
  });
});

describe('the sweep’s tow (#3498, the owner’s ruling of 2026-11-30)', () => {
  /** b3, the sweep, `gapM` of open road ahead of the rider 12 m behind b2, the rider at `riderMps`, b3 at `sweepMps`. */
  function sweepAt(gapM: number, riderMps: number, sweepMps = riderMps) {
    const riderM = 497.6 - GROUP_BIKE_LENGTH_METRES - 12;
    const sweepM = riderM + GROUP_BIKE_LENGTH_METRES + gapM;
    const members = {
      ...membersExactlyAt({ b1: 500, b2: 497.6, b3: sweepM, you: riderM }, riderMps),
      b3: { distanceM: sweepM, speedMps: sweepMps },
    };
    return viewOf(members);
  }
  const sweeping: NoDropState = { ...START, standing: 'gapped', sweep: 'b3' };

  it('is offered to a rider on its wheel, keeping up, and within the tow’s share of the line’s speed', () => {
    expect(NO_DROP_SWEEP_TOW_SHARE).toBe(0.05);
    expect(stepNoDrop(sweeping, sweepAt(0.65, 7.8)).state).toMatchObject({
      sweep: 'b3',
      towing: true,
    });
    // Outside the wheel band, slower than the sweep, or more than the share under the line's 8 m/s.
    expect(stepNoDrop(sweeping, sweepAt(1.1, 7.8)).state.towing).toBe(false);
    expect(stepNoDrop(sweeping, sweepAt(0.65, 7.8, 7.81)).state.towing).toBe(false);
    expect(stepNoDrop(sweeping, sweepAt(0.65, 7.5)).state.towing).toBe(false);
    // Nor while the line holds for them.
    expect(stepNoDrop({ ...sweeping, hold: 'waiting' }, sweepAt(0.65, 7.8)).state.towing).toBe(
      false,
    );
  });

  it('holds the tow while they stay on its wheel, and offers none for the rest after one they drop out of', () => {
    const towing: NoDropState = { ...sweeping, towing: true };
    // Slower than the sweep now, but on its wheel: the tow holds.
    expect(stepNoDrop(towing, sweepAt(0.9, 7.8, 8.2)).state.towing).toBe(true);
    // Out of the band: it ends, and rests.
    const dropped = stepNoDrop(towing, sweepAt(1.2, 7.8, 8.2)).state;
    expect(dropped).toMatchObject({ towing: false, towRestUntilMs: NO_DROP_SWEEP_TOW_REST_MS });
    expect(NO_DROP_SWEEP_TOW_REST_MS).toBe(60_000);
    // Back on its wheel inside the rest: no tow; after it, one again.
    const back = sweepAt(0.65, 7.8);
    const inside = { ...back, atMs: NO_DROP_SWEEP_TOW_REST_MS - 1_000 };
    expect(stepNoDrop({ ...dropped, nextWindowAtMs: 0 }, inside).state.towing).toBe(false);
    const after = { ...back, atMs: NO_DROP_SWEEP_TOW_REST_MS };
    expect(stepNoDrop({ ...dropped, nextWindowAtMs: 0 }, after).state).toMatchObject({
      towing: true,
      towRestUntilMs: null,
    });
  });

  it('rests only after a tow the rider dropped out of: not one that brought them back, nor one a hold ended', () => {
    const towing: NoDropState = { ...sweeping, towing: true };
    // Towed back to the line: on b2's wheel through b3, so there is no sweep and no rest.
    const rejoined = stepNoDrop(
      towing,
      viewOf(membersAt({ b1: 500, b2: 499.35, b3: 498.7, you: 498.05 }, 7.8)),
    ).state;
    expect(rejoined).toMatchObject({ standing: 'with', sweep: null, towing: false });
    expect(rejoined.towRestUntilMs).toBeNull();
    // The line begins to hold while they are still on the sweep's wheel: the tow
    // gives way to the hold, and they did not leave the wheel, so no rest.
    const held = stepNoDrop({ ...towing, hold: 'waiting' }, sweepAt(0.65, 7.8)).state;
    expect(held).toMatchObject({ sweep: 'b3', towing: false });
    expect(held.towRestUntilMs).toBeNull();
  });
});

describe('waiting (the owner’s rulings of 2026-12-01, #3593)', () => {
  /** The rule a window at a time from `state`, the rider at each of `gaps` behind b3 in turn. */
  const through = (state: NoDropState, gaps: readonly number[], riderSpeedMps = PLAN_MPS) => {
    const seen: NoDropState[] = [];
    let now = state;
    gaps.forEach((behindM, index) => {
      const step = stepNoDrop(
        now,
        viewOf(riderBehind(behindM, riderSpeedMps), {
          atMs: index * 1_000,
          rotation: lineOf(undefined, now.hold ?? 'steady'),
        }),
      );
      now = step.state;
      seen.push(now);
    });
    return seen;
  };

  it('does not hold the line for a rider off the wheel inside 15 m', () => {
    expect(NO_DROP_WAIT_METRES).toBe(15);
    const view = viewOf(riderBehind(15));
    const step = stepNoDrop(START, view);
    expect(step.state).toMatchObject({ standing: 'gapped', hold: null, easedSpeedMps: null });
    expect(step.rotation).toBe(view.rotation);
  });

  it('waits at once for a rider more than 15 m off the wheel, long before the reach', () => {
    const step = decide(riderBehind(16));
    expect(step.state).toMatchObject({ standing: 'gapped', hold: 'waiting', softWait: false });
    expect(step.rotation.phase).toBe('waiting');
    // Under their own speed by their gap: 16 m of the 80 m that 10 s is at 8 m/s.
    expect(step.state.easedSpeedMps).toBeCloseTo(8 * (1 - 16 / 80), 9);
  });

  it('leaves the pace alone for a rider 8 m off the wheel for 4 s who comes back', () => {
    // Opening for four windows, then back on the wheel: never five.
    const seen = through(START, [0.65, 8, 8.5, 9, 9.5, 4, 0.65]);
    expect(seen.map((each) => each.hold)).toEqual(seen.map(() => null));
    expect(seen.map((each) => each.easedSpeedMps)).toEqual(seen.map(() => null));
    expect(seen.map((each) => each.paceShare)).toEqual(seen.map(() => null));
  });

  it('eases for a gap that has kept opening for 5 s: on the fifth window, not the fourth, and by no more than 8 %', () => {
    expect(NO_DROP_WAIT_OPENING_MS).toBe(5_000);
    expect(NO_DROP_SOFT_EASE_SHARE).toBe(0.08);
    // At 7 of the plan's 8 m/s, the gap opening a metre a window.
    const seen = through(START, [0.65, 6, 7, 8, 9, 10], 7);
    expect(seen.map((each) => each.hold)).toEqual([null, null, null, null, null, 'waiting']);
    expect(seen[4]?.easedSpeedMps).toBeNull();
    expect(seen[5]).toMatchObject({ softWait: true, standing: 'gapped' });
    // Their own speed less their gap would be 6 m/s: a soft wait asks 92 % of the pace.
    expect(seen[5]?.easedSpeedMps).toBeCloseTo(PLAN_MPS * (1 - NO_DROP_SOFT_EASE_SHARE), 12);
  });

  it('never eases for a steady gap inside 15 m, nor for one that is closing', () => {
    const steady = through(START, [0.65, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6]);
    expect(steady.every((each) => each.hold === null && each.easedSpeedMps === null)).toBe(true);
    const closing = through(START, [0.65, 12, 11.7, 11.4, 11.1, 10.8, 10.5, 10.2, 9.9]);
    expect(closing.every((each) => each.hold === null && each.easedSpeedMps === null)).toBe(true);
    // One window in which it does not open starts the 5 s again.
    const broken = through(START, [0.65, 6, 7, 8, 8, 9, 10, 11, 12, 13]);
    expect(broken.map((each) => each.hold)).toEqual([
      ...broken.slice(0, 9).map(() => null),
      'waiting',
    ]);
  });

  it('ends a soft wait once the gap has not opened for 10 s, and makes it a wait like any other past 15 m', () => {
    expect(NO_DROP_SOFT_RELEASE_MS).toBe(10_000);
    const opened = [0.65, 6, 7, 8, 9, 10];
    // Settled at 10 m: eleven windows not opening, the first at the wait's own.
    const settled = through(START, [...opened, ...Array.from({ length: 11 }, () => 10)], 7);
    expect(settled.slice(5, 16).map((each) => each.hold)).toEqual(
      Array.from({ length: 11 }, () => 'waiting'),
    );
    expect(settled[16]).toMatchObject({ hold: null, easedSpeedMps: null });
    // Still opening: past 15 m it is no longer soft, and rides under their speed by their gap.
    // From b2 once b3 is their sweep: 12.5 m behind b3 is 14.9 m behind b2, past b3's bike and gap.
    const lost = through(START, [...opened, 12, 12.5, 16], 7);
    expect(lost[7]).toMatchObject({ hold: 'waiting', softWait: true });
    expect(lost[8]).toMatchObject({ hold: 'waiting', softWait: false });
    // Measured from b2 now: b3 is their sweep, a bike and a wheel gap further up the road.
    expect(lost[8]?.easedSpeedMps).toBeCloseTo(7 * (1 - 18.4 / 70), 9);
    // And it is not soft again when they are back inside 15 m.
    const inside = stepNoDrop(
      lost[8] as NoDropState,
      viewOf(riderBehind(12, 7), { atMs: 9_000, rotation: lineOf(undefined, 'waiting') }),
    ).state;
    expect(inside).toMatchObject({ hold: 'waiting', softWait: false });
    expect(inside.easedSpeedMps).toBeCloseTo(7 * (1 - 14.4 / 70), 9);
  });

  it.each(['forming', 'steady', 'changing', 'latching'] as const)(
    'holds a %s line for a rider off the back, and leaves its order and whoever is aside alone',
    (phase) => {
      const aside = phase === 'changing' || phase === 'latching' ? 'b1' : null;
      const order = aside === null ? ['b1', 'b2', 'b3', 'you'] : ['b2', 'b3', 'you'];
      const rotation = lineOf(order, phase, aside);
      const members = membersAt({ b1: 499, b2: 500, b3: 499.35, you: 460 });
      const step = decide(members, { rotation });
      expect(step.state).toMatchObject({ standing: 'off-the-back', hold: 'waiting' });
      expect(step.rotation).toEqual({ ...rotation, phase: 'waiting' });
    },
  );

  const waiting: NoDropState = { ...START, hold: 'waiting', standing: 'off-the-back', sweep: 'b3' };

  it('keeps waiting while the rider is inside the reach and not yet on a wheel', () => {
    // 20 m behind b2, their sweep b3 a wheel gap ahead of them.
    const members = membersAt({ b1: 500, b2: 499.35, b3: 480, you: 479.35 });
    const step = stepNoDrop(waiting, viewOf(members, { rotation: lineOf(undefined, 'waiting') }));
    expect(step.state).toMatchObject({ standing: 'gapped', hold: 'waiting', sweep: 'b3' });
    expect(step.rotation.phase).toBe('waiting');
  });

  it('keeps waiting inside 15 m too, until they are back inside the wheel band', () => {
    const members = membersAt({ b1: 500, b2: 499.35, b3: 492, you: 491.35 });
    const step = stepNoDrop(waiting, viewOf(members, { rotation: lineOf(undefined, 'waiting') }));
    expect(step.state).toMatchObject({ standing: 'gapped', hold: 'waiting', backSinceMs: null });
  });

  it('releases the line to steady once the rider has been back on a wheel for 3 s, and not before', () => {
    expect(NO_DROP_RELEASE_MS).toBe(3_000);
    const members = membersExactlyAt({ b1: 500, b2: 497.6, b3: 493.85, you: 491.45 });
    let state = waiting;
    for (let atMs = 0; atMs < NO_DROP_RELEASE_MS; atMs += 1_000) {
      const step = stepNoDrop(
        state,
        viewOf(members, { atMs, rotation: lineOf(undefined, 'waiting') }),
      );
      expect(step.state).toMatchObject({ standing: 'with', hold: 'waiting', backSinceMs: 0 });
      state = step.state;
    }
    const step = stepNoDrop(
      state,
      viewOf(members, { atMs: NO_DROP_RELEASE_MS, rotation: lineOf(undefined, 'waiting') }),
    );
    expect(step.state).toMatchObject({ standing: 'with', hold: null, easedSpeedMps: null });
    expect(step.rotation.phase).toBe('steady');
  });

  it('starts the 3 s again for a rider who comes off the wheel during them', () => {
    const on = membersExactlyAt({ b1: 500, b2: 497.6, b3: 493.85, you: 491.45 });
    const off = membersExactlyAt({ b1: 500, b2: 497.6, b3: 493.85, you: 485.5 });
    const rotation = lineOf(undefined, 'waiting');
    const first = stepNoDrop(waiting, viewOf(on, { atMs: 0, rotation })).state;
    const slipped = stepNoDrop(first, viewOf(off, { atMs: 2_000, rotation })).state;
    expect(slipped).toMatchObject({ hold: 'waiting', backSinceMs: null });
    const again = stepNoDrop(slipped, viewOf(on, { atMs: 3_000, rotation })).state;
    expect(again).toMatchObject({ hold: 'waiting', backSinceMs: 3_000 });
  });

  it('releases a line that was changing to changing: whoever was aside finishes coming round', () => {
    const rotation = lineOf(['b2', 'b3', 'you'], 'waiting', 'b1');
    const members = membersAt({ b1: 497, b2: 500, b3: 499.35, you: 498.7 });
    const step = stepNoDrop(
      { ...waiting, sweep: null, backSinceMs: -NO_DROP_RELEASE_MS },
      viewOf(members, { rotation }),
    );
    expect(step.state.hold).toBeNull();
    expect(step.rotation).toEqual({ ...rotation, phase: 'changing' });
  });

  it('waits for a rider who has stopped, wherever they are in the line, until they ride again', () => {
    const rotation = lineOf(['b1', 'b2', 'you', 'b3']);
    const members = membersAt({ b1: 500, b2: 499.35, you: 498.7, b3: 498.05 }, 6);
    const stopped = decide(members, { rotation, riderStopped: true });
    expect(stopped.state).toMatchObject({ standing: 'with', hold: 'waiting', sweep: null });
    expect(stopped.rotation.phase).toBe('waiting');
    // Their speed, less the wheel gap they are behind b2: 0.65 m of the 60 m that 10 s is at 6 m/s.
    expect(stopped.state.easedSpeedMps).toBeCloseTo(6 * (1 - 0.65 / 60), 9);
    // Still stopped, in their seat: the time on the wheel counts through the stop.
    const still = stepNoDrop(
      stopped.state,
      viewOf(members, { atMs: 1_000, rotation: stopped.rotation, riderStopped: true }),
    );
    expect(still.state).toMatchObject({ hold: 'waiting', backSinceMs: 1_000 });
    const sooner = stepNoDrop(
      still.state,
      viewOf(members, { atMs: 3_000, rotation: still.rotation }),
    );
    expect(sooner.state.hold).toBe('waiting');
    const riding = stepNoDrop(
      sooner.state,
      viewOf(members, { atMs: 4_000, rotation: sooner.rotation }),
    );
    expect(riding.state.hold).toBeNull();
    expect(riding.rotation.phase).toBe('steady');
  });
});

describe('how fast a held line rides', () => {
  const eased = (behindM: number, riderSpeedMps: number, planMps = PLAN_MPS) =>
    decide(riderBehind(behindM, riderSpeedMps), { groupSpeedMps: planMps }).state.easedSpeedMps;

  it('rides under the rider’s own speed by the share their time gap is of 10 s', () => {
    expect(NO_DROP_FULL_EASE_SECONDS).toBe(10);
    // 40 m at 8 m/s is 5 s: half.
    expect(eased(40, 8)).toBe(4);
    // 60 m at 8 m/s is 7.5 s: three quarters off.
    expect(eased(60, 8)).toBe(2);
  });

  it('never rides above the plan’s speed', () => {
    // A rider coming back fast: 12 × (1 − 36/120) is 8.4.
    expect(eased(36, 12)).toBe(PLAN_MPS);
    expect(eased(36, 12, 9)).toBeCloseTo(8.4, 9);
  });

  it('has no floor: far under the pacer’s 20 %, a crawl for a crawling rider, and nothing at 10 s or for a stopped one', () => {
    expect(eased(40, 8) as number).toBeLessThan(0.8 * PLAN_MPS);
    // 31 m behind at 3.5 m/s: 8.86 s.
    expect(eased(31, 3.5)).toBeCloseTo(3.5 * (1 - 31 / 35), 9);
    expect(eased(31, 3.5) as number).toBeLessThan(0.5);
    expect(eased(80, 8)).toBe(0);
    expect(eased(500, 8)).toBe(0);
    expect(eased(31, 0)).toBe(0);
  });

  it('stands still with a rider who has stopped in the line', () => {
    const members = membersAt({ b1: 500, b2: 499.35, b3: 498.7, you: 498.05 }, 0);
    expect(decide(members, { riderStopped: true }).state).toMatchObject({
      hold: 'waiting',
      easedSpeedMps: 0,
    });
  });
});

describe('the line’s pace: a cruise share, moved in steps (#3593)', () => {
  /** The rule after `state`, the rider `behindM` behind b3 at `speed`. */
  const next = (state: NoDropState, atMs: number, behindM: number, speed: number, more = {}) =>
    stepNoDrop(
      state,
      viewOf(riderBehind(behindM, speed), {
        atMs,
        rotation: lineOf(undefined, state.hold ?? 'steady'),
        ...more,
      }),
    );
  /** A rider who has been in a seat behind a wheel for long enough to have had it. */
  const SETTLED: NoDropState = { ...START, wheelSinceMs: -NO_DROP_WHEEL_HELD_MS };
  /** A line with no hold and a cruise share of `share`. */
  const paced = (share: number): NoDropState => ({ ...SETTLED, paceShare: share });

  it('is the plan’s own speed before any loss: a gapped rider leaves the line alone', () => {
    expect(next(START, 0, 12, 6).state).toMatchObject({ paceShare: null, easedSpeedMps: null });
  });

  it('is cut by 4 % at a real loss on level road, once a hold: a wait past 15 m for a rider who had the wheel', () => {
    expect(NO_DROP_PACE_CUT).toBe(0.04);
    const lost = next(SETTLED, 0, 16, 7.6).state;
    expect(lost).toMatchObject({ hold: 'waiting', cutThisHold: true });
    expect(lost.paceShare).toBeCloseTo(0.96, 12);
    // The wait that cut it is ridden as a wait, at the share remembered before it.
    expect(lost.easedSpeedMps).toBeCloseTo(7.6 * (1 - 16 / 76), 9);
    // Not again in the same hold, however long it runs.
    let state = lost;
    for (let atMs = 1_000; atMs <= 30_000; atMs += 1_000) state = next(state, atMs, 16, 7.6).state;
    expect(state.hold).toBe('waiting');
    expect(state.paceShare).toBeCloseTo(0.96, 12);
    // A second loss cuts the share by 4 % of itself.
    const again = next({ ...SETTLED, paceShare: 0.96 }, 0, 16, 7.6).state;
    expect(again.paceShare).toBeCloseTo(0.96 * 0.96, 12);
  });

  it('is cut by the 4 % whatever the rider’s own speed: that is not read on level road', () => {
    for (const speed of [7.6, 4, 1]) {
      expect(next(SETTLED, 0, 16, speed).state.paceShare).toBeCloseTo(0.96, 12);
    }
  });

  /**
   * Opening for 5 s, then a soft wait that keeps opening, inside 15 m: the
   * state in each window. Out to 12 m behind b3, which is 14.4 m behind b2
   * once b3 is their sweep.
   */
  const slipping = (from: NoDropState): NoDropState[] => {
    let state = from;
    return [0.65, 6, 6.4, 6.8, 7.2, 7.6, 8, 8.4, 8.8, 9.2, 9.6, 10, 10.4, 10.8, 11.2, 11.6, 12].map(
      (behindM, index) => {
        state = next(state, index * 1_000, behindM, 7).state;
        return state;
      },
    );
  };

  it('is not cut by a first soft wait, however long: a rider drifts off a wheel now and then', () => {
    const seen = slipping(SETTLED);
    // The wait begins on the sixth window (5 s), and counts as a loss, which the next reads.
    expect(seen[5]).toMatchObject({ hold: 'waiting', softWait: true, lossCounts: true });
    expect(seen[5]?.lossRepeats).toBe(false);
    expect(seen.map((each) => each.paceShare)).toEqual(seen.map(() => null));
  });

  it('is cut by a soft wait that repeats a loss and has run 10 s: begun within 30 s of the last one’s end, and no lower than 92 %', () => {
    expect(NO_DROP_PACE_REPEAT_MS).toBe(30_000);
    const again = slipping({ ...SETTLED, waitEndedMs: 5_000 - NO_DROP_PACE_REPEAT_MS });
    expect(NO_DROP_PACE_REAL_LOSS_MS).toBe(10_000);
    expect(again[5]).toMatchObject({ hold: 'waiting', lossCounts: true, lossRepeats: true });
    // Once it has run 10 s, on the sixteenth window, and not before.
    expect(again.slice(0, 15).map((each) => each.paceShare)).toEqual(
      Array.from({ length: 15 }, () => null),
    );
    expect(again[15]?.paceShare).toBeCloseTo(0.96, 12);
    expect(again[16]?.paceShare).toBeCloseTo(0.96, 12);
    // A second over that, it does not repeat it.
    const later = slipping({ ...SETTLED, waitEndedMs: 4_000 - NO_DROP_PACE_REPEAT_MS });
    expect(later.map((each) => each.paceShare)).toEqual(later.map(() => null));
    // A wait that has stayed soft cuts no lower than it slows the line itself.
    const low = slipping({ ...SETTLED, paceShare: 0.93, waitEndedMs: 0 });
    expect(low[15]?.paceShare).toBeCloseTo(1 - NO_DROP_SOFT_EASE_SHARE, 12);
    const least = slipping({ ...SETTLED, paceShare: 0.9, waitEndedMs: 0 });
    expect(least[15]?.paceShare).toBeCloseTo(0.9 + 0.01 / 60, 12);
  });

  it('remembers when a loss ended, and not a hold that was none', () => {
    const lost = next(SETTLED, 0, 16, 7.6).state;
    expect(lost).toMatchObject({ hold: 'waiting', lossCounts: true, waitEndedMs: null });
    // Back on the wheel for the release time: the hold ends, and its end is remembered.
    let state = lost;
    for (let atMs = 1_000; atMs <= 4_000; atMs += 1_000) state = next(state, atMs, 0.65, 8).state;
    expect(state).toMatchObject({ hold: null, waitEndedMs: 4_000, lossCounts: false });
    // Off the wheel again 20 s on, past 15 m at once: no wheel held for 10 s, but it repeats.
    const again = next({ ...state, wheelSinceMs: 20_000 }, 24_000, 16, 7.6).state;
    expect(again).toMatchObject({ hold: 'waiting', lossCounts: true, lossRepeats: true });
    expect(again.paceShare).toBeCloseTo(0.96 * 0.96, 3);
    // A wait for a rider with no wheel held, and none before it, is not remembered when it ends.
    let fresh = next({ ...START, wheelSinceMs: -9_000 }, 0, 16, 7.6).state;
    expect(fresh.lossCounts).toBe(false);
    for (let atMs = 1_000; atMs <= 4_000; atMs += 1_000) fresh = next(fresh, atMs, 0.65, 8).state;
    expect(fresh).toMatchObject({ hold: null, waitEndedMs: null });
  });

  it('is not cut for a rider who had no wheel to lose: one the line has just come past', () => {
    expect(NO_DROP_WHEEL_HELD_MS).toBe(10_000);
    // In a seat behind a wheel for 9 s only.
    const fresh: NoDropState = { ...START, wheelSinceMs: -9_000 };
    const lost = next(fresh, 0, 16, 7).state;
    expect(lost).toMatchObject({ hold: 'waiting', paceShare: null, lossCounts: false });
    // Nor later in that hold.
    expect(next(lost, 20_000, 16, 7).state.paceShare).toBeNull();
  });

  it('counts the time on a wheel through a spell off it, and not the front, the place aside or a hold', () => {
    const on = next(START, 0, 0.65, 8).state;
    expect(on.wheelSinceMs).toBe(0);
    expect(next(on, 1_000, 9, 8).state.wheelSinceMs).toBe(0);
    const front = stepNoDrop(
      on,
      viewOf(membersAt({ you: 500, b1: 499.35, b2: 498.7, b3: 498.05 }), {
        atMs: 1_000,
        rotation: lineOf(['you', 'b1', 'b2', 'b3']),
      }),
    ).state;
    expect(front.wheelSinceMs).toBeNull();
    const aside = stepNoDrop(
      on,
      viewOf(membersAt({ you: 499, b1: 500, b2: 499.35, b3: 498.7 }), {
        atMs: 1_000,
        rotation: lineOf(['b1', 'b2', 'b3'], 'changing', 'you'),
      }),
    ).state;
    expect(aside.wheelSinceMs).toBeNull();
    expect(next(on, 1_000, 16, 8).state).toMatchObject({ hold: 'waiting', wheelSinceMs: null });
  });

  it('is cut only where the road is level from 300 m behind the rider to the front', () => {
    // The climb's course is level from 1 400 m. 250 m past its top, the climb is behind the rider.
    const near = stepNoDrop(SETTLED, viewOf(riderBehind(16, 7.6, 1_670), { course: CLIMB })).state;
    expect(near).toMatchObject({ hold: 'waiting', paceShare: null, cutThisHold: true });
    // And not once the hold has ridden on to level road: one judgement a hold.
    const on = stepNoDrop(
      near,
      viewOf(riderBehind(16, 7.6, 1_900), { atMs: 30_000, course: CLIMB }),
    );
    expect(on.state).toMatchObject({ hold: 'waiting', paceShare: null });
    // 350 m past it, the road behind them is level.
    const far = stepNoDrop(SETTLED, viewOf(riderBehind(16, 7.6, 1_770), { course: CLIMB })).state;
    expect(far.paceShare).toBeCloseTo(0.96, 12);
  });

  it('asks the plan’s speed by the share and nothing else: no speed is given back for the gap', () => {
    // 12 m off the wheel and steady, at any speed of their own.
    for (const speed of [8, 6, 2]) {
      const step = next(paced(0.9), 0, 12, speed).state;
      expect(step.hold).toBeNull();
      expect(step.easedSpeedMps).toBeCloseTo(0.9 * PLAN_MPS, 12);
    }
    // On the wheel too, and at a whole share the line is not eased at all.
    expect(next(paced(0.9), 0, 0.65, 8).state.easedSpeedMps).toBeCloseTo(0.9 * PLAN_MPS, 12);
    expect(next(paced(1), 0, 12, 8).state.easedSpeedMps).toBeNull();
  });

  it('holds a waiting line under the cut pace too, and a soft wait 8 % under it', () => {
    // 16 m back at 12 m/s: their speed less their gap is over the pace of 7.2 m/s.
    expect(next(paced(0.9), 0, 16, 12).state.easedSpeedMps).toBeCloseTo(0.9 * PLAN_MPS, 12);
    const soft = (share: number): NoDropState => ({
      ...paced(share),
      hold: 'waiting',
      softWait: true,
      holdSinceMs: 0,
      behindM: 9,
    });
    // Their own speed less their gap would be 5 m/s.
    for (const share of [0.96, 0.9]) {
      expect(next(soft(share), 1_000, 10, 6).state.easedSpeedMps).toBeCloseTo(
        share * PLAN_MPS * (1 - NO_DROP_SOFT_EASE_SHARE),
        12,
      );
    }
  });

  it('comes back by 1 % a minute with the line at its pace, to 1 and no further', () => {
    expect(NO_DROP_PACE_RISE_PER_MINUTE).toBe(0.01);
    let state = paced(0.96);
    for (let atMs = 0; atMs < 60_000; atMs += 1_000) state = next(state, atMs, 0.65, 8).state;
    expect(state.paceShare).toBeCloseTo(0.97, 9);
    for (let atMs = 60_000; atMs < 300_000; atMs += 1_000) {
      state = next(state, atMs, 0.65, 8).state;
    }
    expect(state.paceShare).toBe(1);
    expect(state.easedSpeedMps).toBeNull();
    // Not while the line holds, nor for a rider off the wheel.
    const held: NoDropState = {
      ...paced(0.96),
      hold: 'waiting',
      holdSinceMs: 0,
      cutThisHold: true,
    };
    expect(next(held, 1_000, 12, 6).state.paceShare).toBe(0.96);
    expect(next(paced(0.96), 0, 12, 8).state.paceShare).toBe(0.96);
  });

  it('takes no share of a plan that asks no speed: nothing is cut, and nothing is not a number', () => {
    const lost = next(SETTLED, 0, 40, 6, { groupSpeedMps: 0 }).state;
    expect(lost).toMatchObject({ hold: 'waiting', paceShare: null, easedSpeedMps: 0 });
  });

  it('is not cut by a rider who has stopped, nor by the standing start after it (#3405)', () => {
    const stopped = next(SETTLED, 0, 16, 0, { riderStopped: true }).state;
    expect(stopped).toMatchObject({ hold: 'waiting', restarting: true, paceShare: null });
    // Riding again, at a crawl and still off the wheel: the same hold, and no cut.
    const setting = next(stopped, 20_000, 16, 0.5).state;
    expect(setting).toMatchObject({ hold: 'waiting', restarting: true, paceShare: null });
    // Nor does a stop move a share already cut.
    const kept = next(paced(0.9), 0, 0.65, 0, { riderStopped: true }).state;
    expect(kept).toMatchObject({ hold: 'waiting', paceShare: 0.9 });
  });

  it('keeps the stop through a regroup over the top: the hold it began is the same hold', () => {
    const stopped: NoDropState = {
      ...START,
      hold: 'regrouping',
      restarting: true,
      insideSinceMs: 0,
    };
    const step = next(stopped, 1_000, 12, 2).state;
    expect(step).toMatchObject({ hold: 'regrouping', restarting: true, paceShare: null });
  });

  it('never slows the line for a rider who is off the front', () => {
    const ahead = stepNoDrop(
      { ...paced(0.75), standing: 'off-the-front' },
      viewOf(membersAt({ you: 512, b1: 500, b2: 499.35, b3: 498.7 }, 6), { atMs: 1_000 }),
    );
    expect(ahead.state).toMatchObject({ standing: 'off-the-front', easedSpeedMps: null });
  });

  it('with the line bunched at a crawl, is clear only of every bot, not of the front alone', () => {
    // b2 has rolled a metre past b1, the front: 2.8 m past b1 is not clear of b2.
    const crawl = (riderM: number) =>
      Object.fromEntries(
        Object.entries({ b2: 501, b1: 500, b3: 499, you: riderM }).map(([id, distanceM]) => [
          id,
          { distanceM, speedMps: id === 'you' ? 2 : 1 },
        ]),
      );
    const primed: NoDropState = { ...START, clearSinceMs: -3_000, clearFromM: 2.76 };
    const rotation = lineOf(['b1', 'b2', 'you', 'b3']);
    expect(stepNoDrop(primed, viewOf(crawl(502.8), { rotation })).state.standing).toBe('with');
    const past = stepNoDrop(primed, viewOf(crawl(504.8), { rotation }));
    expect(past.state.standing).toBe('off-the-front');
  });
});

describe('carried clear of the line is no break (#3593, the sample rides of 2026-12-01)', () => {
  /** b1 the front at 500 m, the bots at 6 m/s, the rider `leadM` clear of it at `speed`, in the third seat. */
  const clearBy = (leadM: number, speed: number) =>
    Object.fromEntries(
      Object.entries({ b1: 500, b2: 497.6, you: 500 + leadM, b3: 495.2 }).map(([id, distanceM]) => [
        id,
        { distanceM, speedMps: id === 'you' ? speed : 6 },
      ]),
    );
  const rotation = lineOf(['b1', 'b2', 'you', 'b3']);
  /** Clear for the dwell already, 3.45 m clear when first so. */
  const timed = (more: Partial<NoDropState> = {}): NoDropState => ({
    ...START,
    clearSinceMs: -NO_DROP_BREAK_DWELL_MS,
    clearFromM: 3.45,
    ...more,
  });
  const step = (state: NoDropState, speed: number, more: Partial<NoDropView> = {}) =>
    stepNoDrop(state, viewOf(clearBy(5.45, speed), { rotation, ...more }));

  it('with no power reading, a rider under the line’s pace since they were clear has the front by the road', () => {
    // The line is under its pace of 8 m/s, and the rider passes it at 7: 1 m/s faster than it.
    const first = stepNoDrop(START, viewOf(clearBy(3.65, 7), { rotation }));
    expect(first.state).toMatchObject({ clearSinceMs: 0, clearCarried: true, standing: 'with' });
    const carried = step(timed({ clearCarried: true }), 7);
    expect(carried.state.standing).toBe('with');
    expect(carried.state.clearCarried).toBe(true);
    expect(carried.rotation.order).toEqual(['you', 'b1', 'b2', 'b3']);
    // Not carried (they were over the pace when first clear), the same window is a break.
    const away = step(timed(), 7);
    expect(away.state.standing).toBe('off-the-front');
    expect(away.rotation.order).toEqual(['b1', 'b2', 'b3', 'you']);
  });

  it('with no power reading, a rider over the pace is carried only while they lose speed', () => {
    expect(NO_DROP_BREAK_SLOWING_MPS).toBe(0.05);
    // 9 m/s, over the pace: losing 0.2 m/s a window, the hill's doing.
    const slowing = step(timed({ clearCarried: true, riderSpeedMps: 9.2 }), 9);
    expect(slowing.state).toMatchObject({ standing: 'with', clearCarried: true });
    // Holding 9 m/s they are riding away, and from then on they are not carried.
    const holding = step(timed({ clearCarried: true, riderSpeedMps: 9.04 }), 9);
    expect(holding.state).toMatchObject({ standing: 'off-the-front', clearCarried: false });
    expect(holding.state.riderSpeedMps).toBe(9);
  });

  it('with a power reading, a break is a lift in the rider’s power, then or in the 10 s before', () => {
    expect(NO_DROP_LIFT_CARRIES_MS).toBe(10_000);
    const read = { riderPowerRead: true };
    // Over the pace and gaining speed, at a power that has not lifted: rolled off the front.
    const rolled = step(timed({ clearCarried: true, riderSpeedMps: 8.8 }), 9, read);
    expect(rolled.state).toMatchObject({ standing: 'with', clearCarried: true, liftedAtMs: null });
    expect(rolled.rotation.order[0]).toBe('you');
    // Under the pace and losing speed, having lifted: a sprint past the line, rolling on.
    const sprint = { ...read, riderLifting: true };
    const lifting = timed({ clearCarried: true, riderSpeedMps: 7.5, liftingSinceMs: -1_000 });
    const lifted = step(lifting, 7, sprint);
    expect(lifted.state).toMatchObject({ standing: 'off-the-front', liftedAtMs: 0 });
    // One high reading is no lift: it is one held from a window to the next.
    const once = step(timed({ clearCarried: true, riderSpeedMps: 7.5 }), 7, sprint);
    expect(once.state).toMatchObject({
      standing: 'with',
      clearCarried: true,
      liftingSinceMs: 0,
      liftedAtMs: null,
    });
    expect(step(once.state, 7, { ...read, atMs: 1_000 }).state.liftingSinceMs).toBeNull();
    const justNow = timed({ clearCarried: true, liftedAtMs: -NO_DROP_LIFT_CARRIES_MS });
    expect(step(justNow, 7, read).state.standing).toBe('off-the-front');
    const longAgo = timed({ clearCarried: true, liftedAtMs: -NO_DROP_LIFT_CARRIES_MS - 1_000 });
    expect(step(longAgo, 7, read).state.standing).toBe('with');
  });
});

describe('carried clear only so far: a rider who keeps gaining on the line is away (#3593, the review)', () => {
  const rotation = lineOf(['b1', 'b2', 'you', 'b3']);
  /** The bots at 6 m/s from 500 m, a second a window, and the rider `leadM` clear of b1 at `speed`. */
  const window = (
    state: NoDropState,
    index: number,
    leadM: number,
    speed: number,
    lifting = false,
  ) =>
    stepNoDrop(
      state,
      viewOf(
        Object.fromEntries(
          Object.entries({ b1: 0, b2: -2.4, you: leadM, b3: -4.8 }).map(([id, offsetM]) => [
            id,
            { distanceM: 500 + 6 * index + offsetM, speedMps: id === 'you' ? speed : 6 },
          ]),
        ),
        {
          atMs: index * 1_000,
          rotation,
          riderPowerRead: true,
          riderLifting: lifting,
        },
      ),
    );

  it('counts a rider at a steady power who goes on riding away, once they are 15 m further clear', () => {
    expect(NO_DROP_CARRIED_MOST_METRES).toBe(15);
    // 9 m/s against the line's 6, with a power reading and no lift: 3.65 m clear, and 3 m more a window.
    let state = START;
    const standings: string[] = [];
    for (let index = 0; index < 60; index += 1) {
      state = window(state, index, 3.65 + 3 * index, 9).state;
      standings.push(state.standing);
    }
    // Carried for the first 15 m gained (windows 0 to 5), and away from the next.
    expect(standings.slice(0, 6)).toEqual(Array.from({ length: 6 }, () => 'with'));
    expect(standings.slice(6)).toEqual(Array.from({ length: 54 }, () => 'off-the-front'));
    expect(state.clearCarried).toBe(false);
  });

  it('counts a rider whose power rises too slowly to be a lift, and a light one who out-climbs the line', () => {
    // Neither is ever lifting. One draws away faster and faster, one at a steady 1 m/s.
    let ramped = START;
    let light = START;
    let rampedLeadM = 3.65;
    for (let index = 0; index < 40; index += 1) {
      const speed = 6 + 0.1 * index;
      rampedLeadM += speed - 6;
      ramped = window(ramped, index, rampedLeadM, speed).state;
      light = window(light, index, 3.65 + index, 7).state;
    }
    expect(ramped.standing).toBe('off-the-front');
    expect(light.standing).toBe('off-the-front');
  });

  it('still has a rider who is carried a few metres clear and comes back the front, never away', () => {
    // Out to 10.65 m clear and back, as the sample rides' riders were at the foot of a climb.
    let state = START;
    const leads = [3.65, 5.65, 7.65, 9.65, 10.65, 10.65, 9.65, 7.65, 5.65, 3.65];
    leads.forEach((leadM, index) => {
      const speed = 6 + (index === 0 ? 2 : leadM - (leads[index - 1] as number));
      state = window(state, index, leadM, speed).state;
      expect(state.standing).toBe('with');
    });
    expect(state.clearCarried).toBe(true);
  });
});

describe('the climbing share (#3593)', () => {
  /** The line with its front at `frontM` on the climb's course, the rider `behindM` behind b3. */
  const at = (state: NoDropState, atMs: number, frontM: number, behindM: number, speed = 4) =>
    stepNoDrop(
      state,
      viewOf(riderBehind(behindM, speed, frontM), {
        atMs,
        course: CLIMB,
        rotation: lineOf(undefined, state.hold ?? 'steady'),
      }),
    );

  it('goes at the rate it comes back for a rider gapped on the climb, and only a share already read', () => {
    const paced: NoDropState = { ...START, climbShare: 0.5 };
    const perWindow = NO_DROP_PACE_RISE_PER_MINUTE / 60;
    // 8 m behind b3 on the climb, no hold: gapped, and the line a little over what they hold.
    const gapped = at(paced, 0, 1_200, 8).state;
    expect(gapped).toMatchObject({ standing: 'gapped', hold: null });
    expect(gapped.climbShare).toBeCloseTo(0.5 - perWindow, 12);
    // No lower than the soft ease under the rider's own speed over the plan's: 4 of 8 m/s, less 8 %.
    const floor = 0.5 * (1 - NO_DROP_SOFT_EASE_SHARE);
    const nearly: NoDropState = { ...START, climbShare: floor + perWindow / 2 };
    expect(at(nearly, 0, 1_200, 8).state.climbShare).toBeCloseTo(floor, 12);
    expect(at({ ...START, climbShare: floor }, 0, 1_200, 8).state.climbShare).toBe(floor);
    // And a share already under that is left where it is.
    expect(at({ ...START, climbShare: 0.3 }, 0, 1_200, 8).state.climbShare).toBe(0.3);
    // On the wheel it does not go, and a share never read is the plan's own.
    expect(at(paced, 0, 1_200, 3).state.climbShare).toBe(0.5);
    expect(at(START, 0, 1_200, 8).state.climbShare).toBeNull();
    // Nor on level road, where the cruise share rides.
    expect(at(paced, 0, 500, 8).state.climbShare).toBe(0.5);
  });

  it('is read from the rider’s own speed once a wait on a climb has run 10 s, and leaves the cruise share alone', () => {
    // No wheel held is needed on a climb: what they ride there is what they hold.
    let state = at(START, 0, 1_200, 16).state;
    expect(state).toMatchObject({ hold: 'waiting', climbShare: null, cutThisHold: false });
    expect(state.lossCounts).toBe(false);
    for (let atMs = 1_000; atMs < NO_DROP_PACE_REAL_LOSS_MS; atMs += 1_000) {
      state = at(state, atMs, 1_200, 16).state;
      expect(state.climbShare).toBeNull();
    }
    state = at(state, NO_DROP_PACE_REAL_LOSS_MS, 1_200, 16).state;
    // 4 of the plan's 8 m/s.
    expect(state.climbShare).toBe(0.5);
    expect(state).toMatchObject({ paceShare: null, cutThisHold: true });
    // A later, slower moment of the same hold does not lower it.
    expect(at(state, 20_000, 1_200, 16, 2).state.climbShare).toBe(0.5);
  });

  it('rides where the front climbs, and the cruise share where it does not', () => {
    const both: NoDropState = { ...START, climbShare: 0.6, paceShare: 0.9 };
    expect(at(both, 0, 1_200, 0.65, 8).state.easedSpeedMps).toBeCloseTo(0.6 * PLAN_MPS, 12);
    expect(at(both, 0, 500, 0.65, 8).state.easedSpeedMps).toBeCloseTo(0.9 * PLAN_MPS, 12);
    expect(at(both, 0, 2_000, 0.65, 8).state.easedSpeedMps).toBeCloseTo(0.9 * PLAN_MPS, 12);
  });

  it('comes back by 1 % a minute for a rider with the line on the climb, and only there', () => {
    const both: NoDropState = { ...START, climbShare: 0.6, paceShare: 0.9 };
    const climbing = at(both, 0, 1_200, 0.65, 8).state;
    expect(climbing.climbShare).toBeCloseTo(0.6 + 0.01 / 60, 12);
    expect(climbing.paceShare).toBe(0.9);
    // Three metres back on the climb, still with the line: it stays.
    expect(NO_DROP_CLIMB_RISE_METRES).toBe(2);
    expect(at(both, 0, 1_200, 3, 8).state).toMatchObject({ standing: 'with', climbShare: 0.6 });
    const level = at(both, 0, 500, 0.65, 8).state;
    expect(level.climbShare).toBe(0.6);
    expect(level.paceShare).toBeCloseTo(0.9 + 0.01 / 60, 12);
  });
});

describe('a rider who follows at a distance of their own past the wheel band (#3444)', () => {
  it.each([6, 12])(
    'leaves the line at the plan’s speed for one who keeps %i m, for as long as they keep it',
    (behindM) => {
      let state = START;
      for (let atMs = 0; atMs < 600_000; atMs += 1_000) {
        // Wandering half a metre either way, never opening for 5 s on end.
        const gap = behindM + ((atMs / 1_000) % 4 < 2 ? 0.5 : -0.5);
        state = stepNoDrop(state, viewOf(riderBehind(gap), { atMs })).state;
        expect(state.hold).toBeNull();
        expect(state.easedSpeedMps).toBeNull();
      }
      expect(state.paceShare).toBeNull();
    },
  );
});

describe('regrouping over the top of a climb', () => {
  /** The line with its front at `frontM` on the climb's course and the rider `behindM` behind b3. */
  const at = (state: NoDropState, atMs: number, frontM: number, behindM: number, speed = 4) =>
    stepNoDrop(
      state,
      viewOf(riderBehind(behindM, speed, frontM), {
        atMs,
        course: CLIMB,
        rotation: lineOf(undefined, state.hold ?? 'steady'),
      }),
    );
  /** One window on the climb, 10 m under the top, with the rider `behindM` behind. */
  const climbing = (behindM: number): NoDropState => at(START, 0, 1_390, behindM).state;

  it('reads the top off the course: on the climb at 1 390 m, over the top at 1 410 m', () => {
    expect(pacerTerrainAt(CLIMB, 1_390)).toBe('none');
    expect(pacerTerrainAt(CLIMB, 1_410)).toBe('over-the-top');
  });

  it('begins when the front comes over the top with the rider gapped, and holds for the settle time', () => {
    const before = climbing(12);
    expect(before).toMatchObject({ standing: 'gapped', hold: null, overTheTop: false });
    const over = at(before, 1_000, 1_410, 12);
    expect(over.state).toMatchObject({
      hold: 'regrouping',
      insideSinceMs: 1_000,
      overTheTop: true,
    });
    expect(over.rotation.phase).toBe('regrouping');
    // Eased though the rider is inside the reach: 14.4 m behind b2, their sweep b3 not counted.
    expect(over.state.easedSpeedMps).toBeCloseTo(4 * (1 - 14.4 / 40), 9);
    let state = over.state;
    for (let atMs = 2_000; atMs < 1_000 + NO_DROP_SETTLE_MS; atMs += 1_000) {
      state = at(state, atMs, 1_410 + atMs / 250, 12).state;
      expect(state.hold).toBe('regrouping');
    }
    // Settled: the pace resumes, though the rider is still gapped. A wait is for a rider off the back.
    const settled = at(state, 1_000 + NO_DROP_SETTLE_MS, 1_460, 12);
    expect(settled.state).toMatchObject({ standing: 'gapped', hold: null, insideSinceMs: null });
    expect(settled.rotation.phase).toBe('steady');
  });

  it('cuts no share: losing the wheel on a climb says nothing of the level road (#3593)', () => {
    // A rider with the wheel held, off the back over the top at half the plan's speed.
    const settled: NoDropState = { ...START, wheelSinceMs: -NO_DROP_WHEEL_HELD_MS };
    const before = at(settled, 0, 1_390, 60).state;
    let state = at(before, 1_000, 1_410, 60).state;
    expect(state).toMatchObject({ hold: 'regrouping', cutThisHold: true });
    // Still 20 m back when it has settled, on the level road past the top: it
    // goes on to wait, in the same hold, and that wait cuts nothing either.
    for (let atMs = 2_000; atMs <= 60_000; atMs += 1_000) {
      state = at(state, atMs, 1_800, 20).state;
    }
    expect(state).toMatchObject({ hold: 'waiting', paceShare: null, climbShare: null });
  });

  it('with the rider 15 s behind, regroups until they are inside the reach and only then counts the settle time', () => {
    // 60 m at 4 m/s.
    const over = at(climbing(60), 1_000, 1_410, 60);
    expect(over.state).toMatchObject({
      standing: 'off-the-back',
      hold: 'regrouping',
      insideSinceMs: null,
    });
    expect(over.state.easedSpeedMps).toBe(0);
    // Half a minute beyond the reach: still regrouping, the settle not begun.
    const outside = at(over.state, 31_000, 1_420, 31).state;
    expect(outside).toMatchObject({ hold: 'regrouping', insideSinceMs: null });
    // 27 m behind b3 is 29.4 m behind b2, their sweep b3's bike and gap between.
    const inside = at(outside, 32_000, 1_420, 27).state;
    expect(inside).toMatchObject({ hold: 'regrouping', insideSinceMs: 32_000 });
    const nearly = at(inside, 41_000, 1_430, 8).state;
    expect(nearly.hold).toBe('regrouping');
    expect(at(nearly, 42_000, 1_430, 8).state.hold).toBeNull();
  });

  it('starts the settle time again for a rider who falls out of the reach during it', () => {
    const over = at(climbing(12), 1_000, 1_410, 12).state;
    const out = at(over, 6_000, 1_420, 40).state;
    expect(out).toMatchObject({ hold: 'regrouping', insideSinceMs: null });
    const back = at(out, 9_000, 1_420, 12).state;
    expect(back.insideSinceMs).toBe(9_000);
    expect(at(back, 18_000, 1_430, 12).state.hold).toBe('regrouping');
    expect(at(back, 19_000, 1_430, 12).state.hold).toBeNull();
    // More than 15 m back when it has settled, it goes on to wait (#3593).
    expect(at(back, 19_000, 1_430, 20).state.hold).toBe('waiting');
  });

  it('turns a line that was waiting on the climb into a regrouping one over the top', () => {
    const waiting = climbing(60);
    expect(waiting.hold).toBe('waiting');
    const over = at(waiting, 1_000, 1_410, 60);
    expect(over.state.hold).toBe('regrouping');
    expect(over.rotation.phase).toBe('regrouping');
  });

  it('does not begin with the rider on a wheel, nor later on the same top', () => {
    const over = at(climbing(0.65), 1_000, 1_410, 0.65).state;
    expect(over).toMatchObject({ hold: null, overTheTop: true });
    // Gapped 20 m further on: the front came over the top a while ago.
    expect(at(over, 2_000, 1_430, 12).state.hold).toBeNull();
  });

  it('does not ease a regrouping line for a rider who has ridden past its front', () => {
    const over = at(climbing(12), 1_000, 1_410, 12).state;
    // 6 m ahead of b1, at 4 m/s where the plan asks 8.
    const past = stepNoDrop(
      { ...over, standing: 'off-the-front' },
      viewOf(membersAt({ you: 1_426, b1: 1_420, b2: 1_419.35, b3: 1_418.7 }, 4), {
        atMs: 2_000,
        course: CLIMB,
        rotation: lineOf(undefined, 'regrouping'),
      }),
    );
    expect(past.state).toMatchObject({
      standing: 'off-the-front',
      hold: 'regrouping',
      easedSpeedMps: PLAN_MPS,
    });
  });

  it('goes on to wait, once settled, for a rider who has stopped', () => {
    const over = at(climbing(12), 1_000, 1_410, 12).state;
    const stopped = stepNoDrop(
      over,
      viewOf(riderBehind(12, 0, 1_420), {
        atMs: 11_000,
        course: CLIMB,
        rotation: lineOf(undefined, 'regrouping'),
        riderStopped: true,
      }),
    );
    expect(stopped.state.hold).toBe('waiting');
    expect(stopped.rotation.phase).toBe('waiting');
  });
});

describe('once per decision window', () => {
  it('returns the last decision and the line unchanged inside a window, and decides at the next', () => {
    const first = decide(riderBehind(12));
    expect(first.state.standing).toBe('gapped');
    // Half a second on and off the back: not yet.
    const view = viewOf(riderBehind(45), { atMs: 500 });
    const inside = stepNoDrop(first.state, view);
    expect(inside.state).toBe(first.state);
    expect(inside.rotation).toBe(view.rotation);
    const next = stepNoDrop(first.state, viewOf(riderBehind(45), { atMs: 1_000 }));
    expect(next.state).toMatchObject({ hold: 'waiting', nextWindowAtMs: 2_000 });
  });

  it('keeps to the second after a late step, and never decides twice in one', () => {
    expect(stepNoDrop(START, viewOf(riderBehind(1), { atMs: 250 })).state.nextWindowAtMs).toBe(
      1_000,
    );
    expect(stepNoDrop(START, viewOf(riderBehind(1), { atMs: 1_400 })).state.nextWindowAtMs).toBe(
      2_400,
    );
  });
});

describe('what it refuses', () => {
  it.each([
    ['an odometer', { distanceM: Number.NaN, speedMps: 8 }],
    ['a speed', { distanceM: 400, speedMps: Number.POSITIVE_INFINITY }],
    ['a speed of at least zero', { distanceM: 400, speedMps: -1 }],
  ])('a rider without %s that is finite, naming no value', (_what, rider) => {
    const members = { ...riderBehind(1), you: rider };
    let raised: unknown;
    try {
      stepNoDrop(START, viewOf(members));
    } catch (error) {
      raised = error;
    }
    expect(raised).toBeInstanceOf(GroupRideError);
    expect((raised as GroupRideError).code).toBe('view-out-of-range');
    expect((raised as GroupRideError).message).not.toMatch(/\d/);
  });
});

describe('the rider’s role with their standing', () => {
  it('names a rider off the back or off the front whatever their role, and a gapped one in place of a wheel’s', () => {
    for (const role of RIDER_ROLES) {
      expect(noDropRole('with', role)).toBe(role);
      expect(noDropRole('off-the-back', role)).toBe('off-the-back');
      expect(noDropRole('off-the-front', role)).toBe('off-the-front');
    }
    expect(noDropRole('gapped', 'last-wheel')).toBe('gapped');
    expect(noDropRole('gapped', 'in-line')).toBe('gapped');
    expect(noDropRole('gapped', 'sitting-in')).toBe('gapped');
  });

  it('leaves a gapped rider who is aside after a pull their drifting or latching role: the drift-back cues read it', () => {
    expect(noDropRole('gapped', 'drifting-back')).toBe('drifting-back');
    expect(noDropRole('gapped', 'latching')).toBe('latching');
  });

  it('refuses a standing it does not name', () => {
    expect(RIDER_STANDINGS).toEqual(['with', 'gapped', 'off-the-back', 'off-the-front', 'dropped']);
    expect(() => noDropRole('abandoned' as never, 'in-line')).toThrowError(GroupRideError);
  });
});

describe('room-portable and seeded', () => {
  it('names no clock, no random draw, no platform API and no arithmetic beyond + − × ÷, min and max', () => {
    const code = noDropSource.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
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
    expect(maths.every((name) => name === 'min' || name === 'max')).toBe(true);
  });

  it('is a pure function of its inputs, and makes no draw from the line’s seed', () => {
    const view = viewOf(riderBehind(45));
    const once = stepNoDrop(START, view);
    const again = stepNoDrop(START, view);
    expect(again).toEqual(once);
    expect(once.rotation.random).toBe(view.rotation.random);
  });
});

describe('a wait the rider is told of (the owner’s ruling of 2026-12-01, #3593)', () => {
  /** The rule a window at a time from `state`: the rider at each gap behind b3, at each speed. */
  const through = (
    state: NoDropState,
    windows: readonly {
      readonly behindM: number;
      readonly speed?: number;
      readonly stopped?: boolean;
    }[],
  ) => {
    const seen: NoDropState[] = [];
    let now = state;
    windows.forEach((window, index) => {
      now = stepNoDrop(
        now,
        viewOf(riderBehind(window.behindM, window.speed ?? 7), {
          atMs: index * 1_000,
          rotation: lineOf(undefined, now.hold ?? 'steady'),
          riderStopped: window.stopped ?? false,
        }),
      ).state;
      seen.push(now);
    });
    return seen;
  };
  const gaps = (...metres: number[]) => metres.map((behindM) => ({ behindM }));

  it('is not a soft wait: the line eases for a gap opening inside 15 m and says nothing', () => {
    // Out to 12 m behind b3: 14.4 m behind b2 once b3 is their sweep.
    const seen = through(START, gaps(0.65, 6, 7, 8, 9, 10, 10.5, 11, 11.5, 12));
    const soft = seen.slice(5);
    // The pacing is as it was: held, soft, 8 % under the pace.
    expect(soft.map((each) => each.hold)).toEqual(soft.map(() => 'waiting'));
    expect(soft.every((each) => each.softWait)).toBe(true);
    expect(soft[0]?.easedSpeedMps).toBeCloseTo(PLAN_MPS * (1 - NO_DROP_SOFT_EASE_SHARE), 12);
    expect(seen.map(noDropWaitTold)).toEqual(seen.map(() => false));
  });

  it('is a wait past 15 m, at once, and from the window a soft wait becomes one until it ends', () => {
    expect(noDropWaitTold(decide(riderBehind(16)).state)).toBe(true);
    // Soft from the sixth window, past 15 m in the ninth, then closing to the wheel.
    const seen = through(
      START,
      gaps(0.65, 6, 7, 8, 9, 10, 12, 12.5, 16, 12, 8, 2.5, 2, 0.65, 0.65),
    );
    expect(seen.map((each) => each.hold)).toEqual([
      ...[null, null, null, null, null],
      ...Array.from({ length: 9 }, () => 'waiting'),
      null,
    ]);
    // Told from 16 m; still told inside 15 m while the line comes back to them; not once it rides on.
    expect(seen.map(noDropWaitTold)).toEqual([
      ...Array.from({ length: 8 }, () => false),
      ...Array.from({ length: 6 }, () => true),
      false,
    ]);
  });

  it('#3632: is waiting for the rider only while they are off the wheel behind it, and paced to them once they are back', () => {
    // Soft from the sixth window, past 15 m in the ninth, then closing to the wheel.
    const seen = through(
      START,
      gaps(0.65, 6, 7, 8, 9, 10, 12, 12.5, 16, 12, 8, 2.5, 2, 0.65, 0.65),
    );
    // Told for six windows: at 16, 12 and 8 m they are off the wheel; at 2.5, 2 and 0.65 m on it,
    // inside 5 m of b2 with their sweep b3 between.
    expect(seen.map((each) => noDropWaitingForRider(each, false))).toEqual([
      ...Array.from({ length: 8 }, () => false),
      ...[true, true, true],
      ...[false, false, false],
      false,
    ]);
    expect(seen.map((each) => noDropPacedToRider(each, false))).toEqual([
      ...Array.from({ length: 8 }, () => false),
      ...[false, false, false],
      ...[true, true, true],
      false,
    ]);
    // The two are never both so, and neither is so outside a hold the rider is told of.
    for (const each of seen) {
      const both = noDropWaitingForRider(each, false) && noDropPacedToRider(each, false);
      expect(both).toBe(false);
      if (!noDropWaitTold(each)) {
        expect(noDropWaitingForRider(each, true)).toBe(false);
        expect(noDropPacedToRider(each, false)).toBe(false);
      }
    }
  });

  it('#3632: a rider who has stopped is waited for wherever they are, and one off the front is neither', () => {
    const onTheWheel = decide(riderBehind(0.65, 0), { riderStopped: true }).state;
    expect(onTheWheel.standing).toBe('with');
    expect(noDropWaitingForRider(onTheWheel, true)).toBe(true);
    expect(noDropPacedToRider(onTheWheel, true)).toBe(false);
    // The same state with the rider riding again: with the line, at their pace.
    expect(noDropWaitingForRider(onTheWheel, false)).toBe(false);
    expect(noDropPacedToRider(onTheWheel, false)).toBe(true);
    const ahead: NoDropState = { ...onTheWheel, standing: 'off-the-front' };
    expect(noDropWaitingForRider(ahead, false)).toBe(false);
    expect(noDropPacedToRider(ahead, false)).toBe(false);
    for (const standing of ['gapped', 'off-the-back', 'dropped'] as const) {
      expect(noDropWaitingForRider({ ...onTheWheel, standing }, false), standing).toBe(true);
      expect(noDropPacedToRider({ ...onTheWheel, standing }, false), standing).toBe(false);
    }
  });

  it('is a wait for a rider who has stopped, on the wheel or off it', () => {
    const onTheWheel = decide(riderBehind(0.65, 0), { riderStopped: true }).state;
    expect(onTheWheel).toMatchObject({ hold: 'waiting', softWait: false });
    expect(noDropWaitTold(onTheWheel)).toBe(true);
    expect(noDropWaitTold(decide(riderBehind(8, 0), { riderStopped: true }).state)).toBe(true);
  });

  it('is not the line setting off with a rider who rides again inside 15 m, and is one past it', () => {
    // Stopped 8 m off the wheel for two windows, then riding back onto it: the
    // hold runs on until they have been back for its 3 s release, untold.
    const seen = through(START, [
      ...[0, 0].map(() => ({ behindM: 8, speed: 0, stopped: true })),
      ...[8, 7, 6, 0.65, 0.65, 0.65, 0.65].map((behindM) => ({ behindM, speed: 3 })),
    ]);
    expect(seen.map((each) => each.hold)).toEqual([
      ...Array.from({ length: 8 }, () => 'waiting'),
      null,
    ]);
    expect(seen.map(noDropWaitTold)).toEqual([true, true, ...seen.slice(2).map(() => false)]);
    // Riding again but 16 m off the wheel: that is a wait, and told.
    const far = through(START, [
      { behindM: 0.65, speed: 0, stopped: true },
      { behindM: 16, speed: 2 },
    ]);
    expect(noDropWaitTold(far[1] as NoDropState)).toBe(true);
  });

  it('is a regroup over a crest', () => {
    const climbing = stepNoDrop(
      START,
      viewOf(riderBehind(12, 4, 1_390), { course: CLIMB, rotation: lineOf() }),
    ).state;
    const over = stepNoDrop(
      climbing,
      viewOf(riderBehind(12, 4, 1_410), { atMs: 1_000, course: CLIMB, rotation: lineOf() }),
    ).state;
    expect(over.hold).toBe('regrouping');
    expect(noDropWaitTold(over)).toBe(true);
    expect(noDropWaitTold(START)).toBe(false);
  });
});

describe('setting off: the line builds to its pace with the rider (#3593, the ride of 2026-12-01)', () => {
  const REST = startNoDrop(0, true);
  /** One window from `state` at `atMs`, the rider `behindM` behind b3 at `speed`. */
  const at = (
    state: NoDropState,
    atMs: number,
    behindM: number,
    speed: number,
    more: Partial<NoDropView> = {},
  ) =>
    stepNoDrop(
      state,
      viewOf(riderBehind(behindM, speed), {
        atMs,
        rotation: lineOf(undefined, state.hold ?? 'steady'),
        ...more,
      }),
    ).state;

  it('begins with the ride where the caller says so, and with a stop', () => {
    expect(REST.setOffSinceMs).toBe(0);
    expect(START.setOffSinceMs).toBeNull();
    // A rider at the pace has set off already; one who stops sets off from the stop.
    expect(at(START, 0, 0.65, PLAN_MPS).setOffSinceMs).toBeNull();
    expect(at(START, 7_000, 0.65, 0, { riderStopped: true }).setOffSinceMs).toBe(7_000);
  });

  it('asks the line its pace with the rider on the wheel, and less as they come off it, down to their own speed', () => {
    expect(NO_DROP_SET_OFF_WHEEL_METRES).toBe(1);
    expect(NO_DROP_SET_OFF_OWN_SPEED_METRES).toBe(4);
    // On the wheel at 2 m/s: the plan's 8, so nothing eased.
    expect(at(REST, 0, 0.65, 2)).toMatchObject({
      easedSpeedMps: null,
      setOffSinceMs: 0,
      hold: null,
    });
    // Half way from 1 m to 4 m: half way from the pace to their speed.
    expect(at(REST, 0, 2.5, 2).easedSpeedMps).toBeCloseTo(5, 12);
    // At 4 m, and past it inside the wait's distance: their own speed, and no hold.
    expect(at(REST, 0, 4, 2).easedSpeedMps).toBeCloseTo(2, 12);
    expect(at(REST, 0, 9, 2)).toMatchObject({ easedSpeedMps: 2, hold: null, standing: 'gapped' });
    // Without the set-off the same rider has the line at the plan's speed, riding away.
    expect(at(START, 0, 9, 2).easedSpeedMps).toBeNull();
  });

  it('asks at least the pace in proportion to the set-off’s time, so a rider who rides the line’s own speed is not stood still with', () => {
    expect(NO_DROP_SET_OFF_BUILD_MS).toBe(30_000);
    // 9 m off at 2 m/s, half way through: half the pace, not their 2 m/s.
    expect(at(REST, 15_000, 9, 2).easedSpeedMps).toBeCloseTo(PLAN_MPS / 2, 12);
    expect(at(REST, 22_500, 9, 2).easedSpeedMps).toBeCloseTo(PLAN_MPS * 0.75, 12);
  });

  it('is a drop ride’s too, from the ride’s start: it leaves with the rider, and waits for nobody after (#3593)', () => {
    // 3 m off the wheel at 2 m/s: two thirds of the way to their own speed, and no hold.
    const leaving = at(REST, 0, 3, 2, { drop: true });
    expect(leaving).toMatchObject({ setOffSinceMs: 0, hold: null, told: false });
    expect(leaving.easedSpeedMps).toBeCloseTo(PLAN_MPS - (PLAN_MPS - 2) * (2 / 3), 12);
    // It ends as any does: at the line's pace, and at its time.
    expect(at(REST, 0, 3, PLAN_MPS - 0.5, { drop: true })).toMatchObject({
      setOffSinceMs: null,
      easedSpeedMps: null,
    });
    expect(at(REST, NO_DROP_SET_OFF_BUILD_MS, 3, 2, { drop: true })).toMatchObject({
      setOffSinceMs: null,
      easedSpeedMps: null,
    });
    // A rider who has not started yet is stood with, and the set-off has not begun.
    const standing = at(REST, 5_000, 0.65, 0, { drop: true, riderStopped: true });
    expect(standing).toMatchObject({ setOffSinceMs: 5_000, hold: null, easedSpeedMps: 0 });
    // Once they have ridden in it, a stop ends it: the line is not stood with a second time.
    let ridden = REST;
    for (let atMs = 0; atMs <= 5_000; atMs += 1_000) {
      ridden = at(ridden, atMs, 3, 2, { drop: true });
      expect(ridden).toMatchObject({ setOffSinceMs: 0, setOffRidden: true });
    }
    for (let atMs = 6_000; atMs <= 600_000; atMs += 1_000) {
      ridden = at(ridden, atMs, 3, 0, { drop: true, riderStopped: true });
      expect(ridden).toMatchObject({ setOffSinceMs: null, setOffRidden: false, hold: null });
      expect(ridden.easedSpeedMps).toBeNull();
    }
    // Nor does riding again begin another.
    expect(at(ridden, 601_000, 3, 2, { drop: true })).toMatchObject({
      setOffSinceMs: null,
      easedSpeedMps: null,
    });
    // One who stops later is not waited for: no set-off begins on a drop ride after its first.
    expect(at(START, 7_000, 0.65, 0, { drop: true, riderStopped: true })).toMatchObject({
      setOffSinceMs: null,
      easedSpeedMps: null,
      hold: null,
    });
  });

  it('ends at the line’s pace, at its time, past 15 m, and for a rider aside', () => {
    expect(NO_DROP_SET_OFF_REACHED_MPS).toBe(0.5);
    expect(at(REST, 0, 3, PLAN_MPS - 0.6).setOffSinceMs).toBe(0);
    expect(at(REST, 0, 3, PLAN_MPS - 0.5)).toMatchObject({
      setOffSinceMs: null,
      easedSpeedMps: null,
    });
    expect(at(REST, NO_DROP_SET_OFF_BUILD_MS - 1_000, 3, 2).setOffSinceMs).toBe(0);
    expect(at(REST, NO_DROP_SET_OFF_BUILD_MS, 3, 2)).toMatchObject({
      setOffSinceMs: null,
      easedSpeedMps: null,
    });
    // Past the wait's distance it is a wait like any other: under their speed by their gap.
    const lost = at(REST, 0, 16, 2);
    expect(lost).toMatchObject({ setOffSinceMs: null, hold: 'waiting', told: true });
    expect(lost.easedSpeedMps).toBeCloseTo(2 * (1 - 16 / 20), 12);
    const aside = stepNoDrop(
      REST,
      viewOf(riderBehind(3, 2), { rotation: lineOf(['b1', 'b2', 'b3'], 'changing', 'you') }),
    ).state;
    expect(aside).toMatchObject({ setOffSinceMs: null, easedSpeedMps: null });
  });

  it('has the line come back to a rider it holds for off the wheel, and takes no cut for a hold that ran in it', () => {
    // A gap that opens for 5 s in the set-off: a soft wait, and the set-off's own.
    let state = REST;
    [0.65, 6, 7, 8, 9, 10].forEach((behindM, index) => {
      state = at(state, index * 1_000, behindM, 3);
    });
    expect(state).toMatchObject({ hold: 'waiting', softWait: true, restarting: true });
    // The same windows with no set-off are not a rider setting off.
    let riding = START;
    [0.65, 6, 7, 8, 9, 10].forEach((behindM, index) => {
      riding = at(riding, index * 1_000, behindM, 3);
    });
    expect(riding).toMatchObject({ hold: 'waiting', softWait: true, restarting: false });
    // Stopped, then riding 8 m off the wheel: held, and asked under their own speed by their
    // gap, 10.4 m to b2 with b3 their sweep: its bike and its wheel gap more.
    const stopped = at(START, 0, 8, 0, { riderStopped: true });
    const back = at(stopped, 1_000, 8, 4);
    expect(back).toMatchObject({ hold: 'waiting', setOffSinceMs: 0, sweep: 'b3' });
    expect(back.easedSpeedMps).toBeCloseTo(4 * (1 - 10.4 / 40), 12);
  });
});

describe('a rider on the front is never asked less than they ride (#3593, the ride of 2026-12-01)', () => {
  /** A climbing share of a half, remembered from an earlier climb. */
  const CUT: NoDropState = { ...START, climbShare: 0.5 };
  /** The rider on the front on the climb at `speed`, the bots a wheel gap apart behind them. */
  const onTheFront = (speed: number, riderStopped = false) =>
    stepNoDrop(
      CUT,
      viewOf(membersAt({ you: 1_200, b1: 1_199.35, b2: 1_198.7, b3: 1_198.05 }, speed), {
        course: CLIMB,
        rotation: lineOf(['you', 'b1', 'b2', 'b3']),
        riderStopped,
      }),
    ).state;

  it('asks the line the rider’s own speed where a cut share would ask less', () => {
    // Half the plan's 8 m/s is 4: at 7 m/s on the front they have the line at 7.
    expect(onTheFront(7)).toMatchObject({ standing: 'with', hold: null });
    expect(onTheFront(7).easedSpeedMps).toBe(7);
    // Never over the plan's speed: at 9 m/s, the plan's 8, which is nothing eased.
    expect(onTheFront(9).easedSpeedMps).toBeNull();
    // Held for them there (the caller's word that they have stopped, still rolling at 9): the plan's 8.
    expect(onTheFront(9, true)).toMatchObject({ hold: 'waiting', easedSpeedMps: PLAN_MPS });
    // Slower than the share, the share stands.
    expect(onTheFront(3).easedSpeedMps).toBe(4);
  });

  it('leaves the share as it was for a rider in a seat behind a wheel', () => {
    const inLine = stepNoDrop(
      CUT,
      viewOf(riderBehind(0.65, 7, 1_200), { course: CLIMB, rotation: lineOf() }),
    ).state;
    expect(inLine.easedSpeedMps).toBe(4);
  });
});
