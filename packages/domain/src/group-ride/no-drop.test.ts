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
  NO_DROP_FULL_EASE_SECONDS,
  NO_DROP_GAPPED_METRES,
  NO_DROP_PACE_AT_PLAN,
  NO_DROP_PACE_MEMORY_SECONDS,
  NO_DROP_PACE_SECONDS,
  NO_DROP_REACH_METRES,
  NO_DROP_SETTLE_MS,
  noDropRole,
  RIDER_STANDINGS,
  startNoDrop,
  stepNoDrop,
  type NoDropState,
  type NoDropView,
} from './no-drop';
import { RIDER_ROLES, type LinePhase } from './roles';
import {
  ROTATION_RIDER_GRACE_MS,
  startRotation,
  type LineMember,
  type MemberView,
  type RotationState,
} from './rotation';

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
function membersAt(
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
      behindM: step.state.behindM,
      shortGapM: step.state.shortGapM,
      longGapM: step.state.longGapM,
      restarting: false,
      insideSinceMs: null,
      overTheTop: false,
      warningEndsAtMs: null,
      asideLeadM: null,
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
    const back = membersAt({ b1: 500, b2: 499.35, b3: 495.4, you: 494.75 });
    expect(stepNoDrop(sweeping, viewOf(back)).state).toMatchObject({
      standing: 'with',
      sweep: null,
    });
  });
});

describe('a rider off the front', () => {
  it('gives up a seat in the middle of the line: no bot follows them up the road', () => {
    const rotation = lineOf(['b1', 'b2', 'you', 'b3']);
    const members = membersAt({ you: 512, b1: 500, b2: 499.35, b3: 498 }, 11);
    const step = decide(members, { rotation, riderStopped: true });
    expect(step.rotation.order).toEqual(['b1', 'b2', 'b3', 'you']);
    expect(step.rotation.phase).toBe('steady');
    // Not chased and not waited for, a stopped rider included: the line rides up to them.
    expect(step.state).toMatchObject({
      standing: 'off-the-front',
      sweep: null,
      hold: null,
      easedSpeedMps: null,
    });
  });

  it('leaves a rider who only overlaps the front their seat: off the front is more than the wheel band past it', () => {
    const rotation = lineOf(['b1', 'you', 'b2', 'b3']);
    // Second wheel, a centimetre past the front, then a metre past it: still in their seat.
    for (const riderM of [500.01, 501]) {
      const step = decide(membersAt({ you: riderM, b1: 500, b2: 498.7, b3: 498.05 }), { rotation });
      expect(step.state.standing).toBe('with');
      expect(step.rotation).toBe(rotation);
    }
    // More than the 1 m band past it, the seat goes.
    const gone = decide(membersAt({ you: 501.01, b1: 500, b2: 499.35, b3: 498.7 }), { rotation });
    expect(gone.state.standing).toBe('off-the-front');
    expect(gone.rotation.order).toEqual(['b1', 'b2', 'b3', 'you']);
  });

  it('keeps the order where the rider is already at the back of it', () => {
    const rotation = lineOf();
    const members = membersAt({ you: 512, b1: 500, b2: 499.35, b3: 498.7 }, 11);
    const step = decide(members, { rotation });
    expect(step.state.standing).toBe('off-the-front');
    expect(step.rotation).toBe(rotation);
  });

  it('is not a rider who has just pulled off and is still ahead of the new front', () => {
    const rotation = lineOf(['b1', 'b2', 'b3'], 'changing', 'you');
    const members = membersAt({ you: 500.65, b1: 500, b2: 499.35, b3: 498.7 });
    expect(decide(members, { rotation }).state.standing).toBe('with');
  });
});

describe('a rider aside after a pull, up the road of the whole line — #3442', () => {
  /** The line changing behind the rider, b1's pull (the change) begun at 0. */
  const changing: RotationState = {
    ...lineOf(['b1', 'b2', 'b3'], 'changing', 'you'),
    pull: {
      by: 'b1',
      fromMs: 0,
      endsAtMs: 30_000,
      asked: 0,
      fadingSinceMs: null,
      surgingSinceMs: null,
    },
  };
  /** The rider `leadM` up the road of b1, the furthest bot. */
  const leading = (leadM: number) =>
    membersAt({ you: 500 + leadM, b1: 500, b2: 499.35, b3: 498.7 });
  /** One window at `atMs` from `state`, the rider `leadM` up the road. */
  const windowAt = (state: NoDropState, atMs: number, leadM: number, rotation = changing) =>
    stepNoDrop({ ...state, nextWindowAtMs: atMs }, viewOf(leading(leadM), { atMs, rotation }))
      .state;

  it('is with the line inside the grace, however far up the road: the line has yet to come by', () => {
    expect(ROTATION_RIDER_GRACE_MS).toBe(10_000);
    let state = START;
    for (let atMs = 0; atMs < ROTATION_RIDER_GRACE_MS; atMs += 1_000) {
      state = windowAt(state, atMs, 2 + atMs / 1_000);
      expect(state).toMatchObject({ standing: 'with', asideLeadM: null });
    }
  });

  it('is off the front past the grace once they are more than the wheel band further up the road than at it', () => {
    // At the grace, 3 m up the road: the lead the rest is measured from.
    const atGrace = windowAt(START, 10_000, 3);
    expect(atGrace).toMatchObject({ standing: 'with', asideLeadM: 3 });
    // A metre further on is inside the band: still with the line.
    const inBand = windowAt(atGrace, 11_000, 4);
    expect(inBand).toMatchObject({ standing: 'with', asideLeadM: 3 });
    // Past it: off the front, and the line is not eased for them.
    const away = windowAt(inBand, 12_000, 4.01);
    expect(away).toMatchObject({ standing: 'off-the-front', asideLeadM: 3, easedSpeedMps: null });
    // Their role says so, in place of drifting back.
    expect(noDropRole(away.standing, 'drifting-back')).toBe('off-the-front');
  });

  it('is with the line while it comes by them, ahead or not: the gap closes and they are drifting back', () => {
    let state = windowAt(START, 10_000, 6);
    for (const [atMs, leadM] of [
      [11_000, 5],
      [12_000, 6.9],
      [13_000, 3],
    ] as const) {
      state = windowAt(state, atMs, leadM);
      expect(state.standing).toBe('with');
    }
  });

  it('stays off the front while they are up the road of every bot, and is with the line once they are not', () => {
    const away = windowAt(windowAt(START, 10_000, 3), 11_000, 5);
    expect(away.standing).toBe('off-the-front');
    // The line closes to 1.5 m: still more than the band up the road of every bot.
    const closing = windowAt(away, 12_000, 1.5);
    expect(closing).toMatchObject({ standing: 'off-the-front', asideLeadM: 3 });
    // Inside the band of the furthest bot: the line has them, and the lead is forgotten.
    const caught = windowAt(closing, 13_000, 0.5);
    expect(caught).toMatchObject({ standing: 'with', asideLeadM: null });
    // Up the road again, it is measured afresh from that window.
    expect(windowAt(caught, 14_000, 3)).toMatchObject({ standing: 'with', asideLeadM: 3 });
  });

  it('is only a rider aside: the same lead with the rider in a seat, or a bot aside, is the in-line rule’s', () => {
    // A bot aside, the rider on the last wheel and up the road of every bot: the in-line rule.
    const botAside: RotationState = { ...changing, order: ['b2', 'b3', 'you'], aside: 'b1' };
    const seated = stepNoDrop(
      { ...START, nextWindowAtMs: 12_000 },
      viewOf(leading(5), { atMs: 12_000, rotation: botAside }),
    ).state;
    expect(seated.asideLeadM).toBeNull();
  });
});

describe('waiting', () => {
  it('does not hold the line for a gapped rider', () => {
    const view = viewOf(riderBehind(25));
    const step = stepNoDrop(START, view);
    expect(step.state).toMatchObject({ standing: 'gapped', hold: null, easedSpeedMps: null });
    expect(step.rotation).toBe(view.rotation);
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

  it('releases the line to steady when the rider is back on a wheel', () => {
    const members = membersAt({ b1: 500, b2: 499.35, b3: 495.6, you: 494.95 });
    const step = stepNoDrop(waiting, viewOf(members, { rotation: lineOf(undefined, 'waiting') }));
    expect(step.state).toMatchObject({ standing: 'with', hold: null, easedSpeedMps: null });
    expect(step.rotation.phase).toBe('steady');
  });

  it('releases a line that was changing to changing: whoever was aside finishes coming round', () => {
    const rotation = lineOf(['b2', 'b3', 'you'], 'waiting', 'b1');
    const members = membersAt({ b1: 497, b2: 500, b3: 499.35, you: 498.7 });
    const step = stepNoDrop({ ...waiting, sweep: null }, viewOf(members, { rotation }));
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
    const riding = stepNoDrop(
      stopped.state,
      viewOf(members, { atMs: 1_000, rotation: stopped.rotation }),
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

describe('the rider’s pace, remembered from the first wait (the owner’s ruling of 2026-11-27)', () => {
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
  /** A line that has waited once for a rider at 6 of the plan's 8 m/s, 40 m back. */
  const waited = next(START, 0, 40, 6).state;
  /** That line released, its sweep back in the line: the rider is measured from b3. */
  const released: NoDropState = { ...waited, hold: null, sweep: null };

  it('is not remembered before a wait: a gapped rider leaves the line at the plan’s speed', () => {
    expect(next(START, 0, 25, 6).state).toMatchObject({ paceShare: null, easedSpeedMps: null });
  });

  it('is seeded by the first wait with the rider’s share of the plan’s speed, and that wait is ridden as a wait', () => {
    expect(waited.hold).toBe('waiting');
    expect(waited.paceShare).toBe(0.75);
    // 40 m at 6 m/s is 6.67 s of the 10 s: the hold's own ease, not the pace's.
    expect(waited.easedSpeedMps).toBeCloseTo(6 * (1 - 40 / 60), 9);
  });

  it('is at most the plan’s speed, and is not seeded by a rider who has stopped', () => {
    expect(next(START, 0, 40, 12).state.paceShare).toBe(1);
    const stopped = next(START, 0, 40, 0, { riderStopped: true }).state;
    expect(stopped).toMatchObject({ hold: 'waiting', paceShare: null });
  });

  it('is not seeded by a regroup while the rider is with the line: setting off on a wheel is not a pace', () => {
    // A regroup settling, the rider back on b3's wheel at 2 m/s after a stop.
    const settling: NoDropState = { ...START, hold: 'regrouping', insideSinceMs: 0 };
    const step = next(settling, 1_000, 0.65, 2).state;
    expect(step).toMatchObject({ hold: 'regrouping', standing: 'with', paceShare: null });
  });

  it('paces the released line: a 5 % margin over the remembered pace, not the plan’s speed', () => {
    // Back on b3's wheel at the next window.
    const back = next({ ...waited, sweep: null }, 1_000, 0.65, 6);
    expect(back.state).toMatchObject({ standing: 'with', hold: null });
    expect(back.rotation.phase).toBe('steady');
    expect(back.state.easedSpeedMps).toBeCloseTo(PLAN_MPS * 0.75 * 1.05, 9);
    expect(back.state.easedSpeedMps as number).toBeLessThan(PLAN_MPS);
  });

  it('gives the speed back as the rider comes off the wheel: whole at 2 s of their speed, and never nearer than 5 m', () => {
    const asked = (behindM: number, speed: number) =>
      next(released, 1_000, behindM, speed).state.easedSpeedMps;
    // 3.65 m behind at 6 m/s: 3 m off the wheel, of the 12 m that 2 s is.
    expect(asked(3.65, 6)).toBeCloseTo(PLAN_MPS * 0.75 * 1.05 * (1 - 3 / 12), 9);
    // At a crawl, 1 m/s: 2 s is 2 m, and the give is whole at 5 m off the wheel instead.
    expect(asked(3.65, 1)).toBeCloseTo(PLAN_MPS * 0.75 * 1.05 * (1 - 3 / 5), 9);
    // Gapped by more than that: the line gives it all back, with no floor, and does not wait.
    const far = next(released, 1_000, 20, 6).state;
    expect(far).toMatchObject({ standing: 'gapped', hold: null, easedSpeedMps: 0 });
  });

  it('rides every later window of a wait as a wait, not at the give: a riding rider’s line never stands still (#3415)', () => {
    // A second into the seeding wait. The sweep, b3, is back with the rider,
    // so they are measured from b2: 30.65 m at 6 m/s, 5.1 s of the 10 s.
    const later = next(waited, 1_000, 30, 6).state;
    expect(later).toMatchObject({ hold: 'waiting', standing: 'off-the-back', sweep: 'b3' });
    expect(later.easedSpeedMps).toBeCloseTo(6 * (1 - 30.65 / 60), 9);
    // Inside the reach and still waiting: 10.65 m, 1.8 s. The give would be whole here.
    const inside = next(later, 2_000, 10, 6).state;
    expect(inside).toMatchObject({ hold: 'waiting', standing: 'gapped' });
    expect(inside.easedSpeedMps).toBeCloseTo(6 * (1 - 10.65 / 60), 9);
    // A regroup over the top is a hold too: 15.65 m at 5 m/s, 3.1 s of the 10 s.
    const regroup = next({ ...waited, hold: 'regrouping', insideSinceMs: 1_000 }, 1_000, 15, 5);
    expect(regroup.state.hold).toBe('regrouping');
    expect(regroup.state.easedSpeedMps).toBeCloseTo(5 * (1 - 15.65 / 50), 9);
  });

  it('holds a waiting line under the pace’s margin, for a rider coming back faster than they can hold', () => {
    // 12 m/s, 30.65 m back: the hold's own ease is 8.9 m/s, over the plan's 8;
    // the pace's margin, 8 × 0.75 × 1.05, is under both.
    const coming = next(waited, 1_000, 30, 12).state;
    expect(coming.hold).toBe('waiting');
    expect(coming.easedSpeedMps).toBeCloseTo(PLAN_MPS * 0.75 * 1.05, 9);
  });

  /** The released line, eased, with the rider `wasM` behind b3 at the last window. */
  const paced = (wasM: number): NoDropState => ({
    ...released,
    behindM: wasM,
    shortGapM: wasM,
    longGapM: wasM,
  });
  const UP = 1 + 0.05 / 20;
  const DOWN = 1 - (1.5 * 0.05) / 20;

  it('rises by its margin over 20 s while the rider keeps their gap, whatever speed the line has them at', () => {
    // 2 m behind the wheel, as a second ago: a rider who follows at a human distance.
    for (const speed of [2, 4, 8]) {
      expect(next(paced(2), 1_000, 2, speed).state.paceShare).toBeCloseTo(0.75 * UP, 12);
    }
    // Closing counts, and so does a gap that grew in one window, by a centimetre or by nearly 3 m.
    for (const gap of [1.2, 2.01, 3, 4.9]) {
      expect(next(paced(2), 1_000, gap, 4).state.paceShare).toBeCloseTo(0.75 * UP, 12);
    }
    // Inside a window nothing moves.
    const moved = next(paced(2), 1_000, 2, 4).state;
    expect(next(moved, 1_500, 4, 4).state).toBe(moved);
  });

  it('comes down half as fast again while the rider loses ground inside the wheel band', () => {
    // 2.6 m over the last 20 s, where it was 2 m over the last two minutes: a sustained loss.
    const slipping = next({ ...paced(2.6), longGapM: 2 }, 1_000, 2.6, 8).state;
    expect(slipping.standing).toBe('with');
    expect(slipping.paceShare).toBeCloseTo(0.75 * DOWN, 12);
  });

  it('reads losing ground from the gap’s 20 s mean against its two-minute mean, not from the last window', () => {
    // 2.3 m over 20 s, 2 m over two minutes: 2.9 m grew by 0.6 m in a window, and is a wander.
    const wandering: NoDropState = { ...paced(2.3), longGapM: 2 };
    expect(next(wandering, 1_000, 2.9, 4).state.paceShare).toBeCloseTo(0.75 * UP, 12);
    // Either side of the half metre: 2.48 m over 20 s keeps the gap, 2.52 m loses ground.
    const at = (shortM: number) =>
      next({ ...paced(shortM), longGapM: 2 }, 1_000, shortM, 4).state.paceShare;
    expect(at(2.48)).toBeCloseTo(0.75 * UP, 12);
    expect(at(2.52)).toBeCloseTo(0.75 * DOWN, 12);
  });

  it('moves each mean a window’s share of the way to the gap, off the wheel too, and a held line makes each the gap', () => {
    const out = next(paced(2), 1_000, 3, 4).state;
    expect(out.shortGapM).toBeCloseTo(2 + 1 / NO_DROP_PACE_SECONDS, 12);
    expect(out.longGapM).toBeCloseTo(2 + 1 / NO_DROP_PACE_MEMORY_SECONDS, 12);
    // Gapped, 12 m back, and nobody waiting: the means run on, so a rider
    // who keeps a distance there is read as keeping it (#3444).
    const gapped = next(paced(2), 1_000, 12, 4).state;
    expect(gapped.standing).toBe('gapped');
    expect(gapped.shortGapM).toBeCloseTo(2 + 10 / NO_DROP_PACE_SECONDS, 12);
    expect(gapped.longGapM).toBeCloseTo(2 + 10 / NO_DROP_PACE_MEMORY_SECONDS, 12);
    // A wait for a rider behind: each mean is the gap, so coming back on to 4 m is no loss.
    const held = next(paced(2), 1_000, 40, 4).state;
    expect(held).toMatchObject({ hold: 'waiting', shortGapM: 40, longGapM: 40 });
    const back = next({ ...held, hold: null, sweep: null, easedSpeedMps: 1 }, 2_000, 4, 4).state;
    expect(back.standing).toBe('with');
    expect(back.paceShare).toBeCloseTo((held.paceShare as number) * UP, 12);
  });

  it('gives no more than nothing back to a rider nearer than a wheel gap', () => {
    // 0.3 m behind b3, nearer than the line's own 0.65 m: the margin over the pace, and no more.
    const near = next(released, 1_000, 0.3, 6).state;
    expect(near.standing).toBe('with');
    expect(near.easedSpeedMps).toBeCloseTo(PLAN_MPS * 0.75 * 1.05, 9);
  });

  it('stays while the line is at the plan’s speed, and follows the speed of a rider who is off the wheel', () => {
    const atPlan: NoDropState = { ...paced(2), easedSpeedMps: null };
    expect(next(atPlan, 1_000, 2, 8).state.paceShare).toBe(0.75);
    expect(next(atPlan, 1_000, 3, 8).state.paceShare).toBe(0.75);
    // Gapped, 12 m back: what they are riding is what they can hold. A twentieth of the way to it.
    const slower = next(paced(2), 1_000, 12, 4).state;
    expect(slower.standing).toBe('gapped');
    expect(slower.paceShare).toBeCloseTo(0.75 + (0.5 - 0.75) / 20, 12);
    expect(next(paced(2), 1_000, 12, 8).state.paceShare).toBeCloseTo(0.75 + (1 - 0.75) / 20, 12);
    // Riding back on faster than the plan: no more than the plan's speed is what they can hold.
    expect(next(paced(2), 1_000, 12, 12).state.paceShare).toBeCloseTo(0.75 + (1 - 0.75) / 20, 12);
  });

  it('does not feed on the line’s own speed: a rider who follows 2 m back at whatever the line rides has it at the plan’s again', () => {
    let state = paced(2);
    let speed = 6;
    let atPlanFrom: number | null = null;
    for (let second = 1; second <= 240; second += 1) {
      const before = state.paceShare as number;
      state = next(state, second * 1_000, 2, speed).state;
      // The rider rides what the line was asked: the pace never falls for it.
      expect(state.paceShare as number).toBeGreaterThanOrEqual(before);
      speed = state.easedSpeedMps ?? PLAN_MPS;
      if (state.easedSpeedMps === null) atPlanFrom ??= second;
      else expect(atPlanFrom).toBeNull();
    }
    // From 0.75 to the 1.04 at which the margin, less what 2 m gives back, reaches the plan.
    expect(atPlanFrom as number).toBeGreaterThan(100);
    expect(atPlanFrom as number).toBeLessThan(160);
    expect(state.paceShare as number).toBeGreaterThan(1);
  });

  it('is at most twice the plan’s speed', () => {
    const most = next({ ...paced(2), paceShare: 1.999 }, 1_000, 2, 8).state;
    expect(most.paceShare).toBe(2);
  });

  it('takes no share of a plan that asks no speed: nothing is seeded or moved, and nothing is not a number', () => {
    const seeded = next(START, 0, 40, 6, { groupSpeedMps: 0 }).state;
    expect(seeded).toMatchObject({ hold: 'waiting', paceShare: null, easedSpeedMps: 0 });
    const kept = next(paced(2), 1_000, 12, 6, { groupSpeedMps: 0 }).state;
    expect(kept.paceShare).toBe(0.75);
    expect(kept.easedSpeedMps).toBeNull();
  });

  it('is not moved by a rider who has stopped: a stop is not a pace', () => {
    const stopped = next(released, 1_000, 0.65, 0, { riderStopped: true }).state;
    expect(stopped.paceShare).toBe(0.75);
    expect(stopped.hold).toBe('waiting');
  });

  it('is not seeded by a standing start: the wait a stop began seeds nothing while the rider sets off from rest (#3405)', () => {
    // Stopped 6 m off b3's wheel, at rest: the line waits, and knows the rider stopped in it.
    const stopped = next(START, 0, 6, 0, { riderStopped: true }).state;
    expect(stopped).toMatchObject({ hold: 'waiting', standing: 'gapped', restarting: true });
    // Riding again, at a crawl and still off the wheel: a wait with the rider behind, and no pace.
    const setting = next(stopped, 1_000, 6, 0.5).state;
    expect(setting).toMatchObject({ hold: 'waiting', standing: 'gapped', restarting: true });
    expect(setting.paceShare).toBeNull();
    // Back on the wheel and riding: the hold ends, and the line rides the plan's speed.
    const back = next(setting, 2_000, 0.65, 3).state;
    expect(back).toMatchObject({ hold: null, restarting: false, paceShare: null });
    expect(back.easedSpeedMps).toBeNull();
  });

  it('is not moved by a standing start either: a remembered pace stays while the rider sets off from a stop', () => {
    const stopped = next(released, 1_000, 6, 0, { riderStopped: true }).state;
    expect(stopped).toMatchObject({ hold: 'waiting', restarting: true, paceShare: 0.75 });
    // Off the wheel at 1 of the plan's 8 m/s: a rider who was riding would move the pace.
    expect(next(stopped, 2_000, 6, 1).state.paceShare).toBe(0.75);
    // A rider who comes off the wheel without stopping first still moves it: back from
    // the wait at a distance of their own and keeping it, it rises as on a wheel (#3444).
    expect(next(released, 2_000, 6, 1).state.paceShare).toBeCloseTo(0.75 * UP, 12);
  });

  it('seeds the pace from a later wait the rider was riding through, once the stop’s hold has ended', () => {
    const stopped = next(START, 0, 6, 0, { riderStopped: true }).state;
    const back = next(stopped, 1_000, 0.65, 3).state;
    expect(back).toMatchObject({ hold: null, restarting: false });
    // Off the back 40 m at 6 m/s: a wait begun by riding, which is a pace.
    const dropped = next(back, 2_000, 40, 6).state;
    expect(dropped).toMatchObject({ hold: 'waiting', restarting: false, paceShare: 0.75 });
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
      released,
      viewOf(membersAt({ you: 512, b1: 500, b2: 499.35, b3: 498.7 }, 6), { atMs: 1_000 }),
    );
    expect(ahead.state).toMatchObject({ standing: 'off-the-front', easedSpeedMps: null });
  });

  it('with the line bunched at a crawl, is off the front only past every bot, not past the front alone', () => {
    // b2 has rolled a metre past b1, the front; the rider is between them.
    const bunched = membersAt({ b2: 501, you: 500.5, b1: 500, b3: 499 }, 1);
    expect(decide(bunched).state.standing).toBe('with');
    const past = membersAt({ you: 502.5, b2: 501, b1: 500, b3: 499 }, 1);
    expect(decide(past).state.standing).toBe('off-the-front');
  });
});

describe('a rider who follows at a distance of their own past the wheel band (#3444)', () => {
  const next = (state: NoDropState, atMs: number, behindM: number, speed: number, more = {}) =>
    stepNoDrop(
      state,
      viewOf(riderBehind(behindM, speed), {
        atMs,
        rotation: lineOf(undefined, state.hold ?? 'steady'),
        ...more,
      }),
    );
  /** A paced line, eased at a pace of `pace`, with the rider's gap kept at `keptM` for minutes. */
  const following = (keptM: number, pace = 0.75): NoDropState => ({
    ...startNoDrop(0),
    nextWindowAtMs: 1_000,
    standing: 'gapped',
    easedSpeedMps: 5,
    paceShare: pace,
    behindM: keptM,
    shortGapM: keptM,
    longGapM: keptM,
  });
  const UP = 1 + 0.05 / 20;
  const DOWN = 1 - (1.5 * 0.05) / 20;

  it('is a distance of their own once the gap’s two-minute mean is past the 5 m band, and not before', () => {
    expect(NO_DROP_PACE_AT_PLAN).toBeCloseTo(1 / 1.05, 15);
    // 12 m back at 4 m/s, half the plan's 8: kept there, the pace rises as on a wheel.
    expect(next(following(12), 1_000, 12, 4).state.paceShare).toBeCloseTo(0.75 * UP, 12);
    // At 6 m the same; the line's speed is the rider's, and the pace does not follow it down.
    expect(next(following(6), 1_000, 6, 4).state.paceShare).toBeCloseTo(0.75 * UP, 12);
    // A rider gapped at 12 m whose gap has been 4.9 m: not their own. What they ride is what they can hold.
    const slipped = next(following(4.9), 1_000, 12, 4).state;
    expect(slipped.paceShare).toBeCloseTo(0.75 + (0.5 - 0.75) / 20, 12);
  });

  it('does not follow the line’s own speed to a standstill: 12 m back at whatever the line asks, it rides the plan again', () => {
    let state = following(12);
    let speed = 5;
    for (let second = 1; second <= 300; second += 1) {
      const before = state.paceShare as number;
      state = next(state, second * 1_000, 12, speed).state;
      expect(state.paceShare as number).toBeGreaterThanOrEqual(before);
      speed = state.easedSpeedMps ?? PLAN_MPS;
    }
    expect(state.easedSpeedMps).toBeNull();
    expect(state.paceShare as number).toBeGreaterThanOrEqual(NO_DROP_PACE_AT_PLAN);
  });

  it('comes down as on a wheel while they lose ground there, no lower than the plan’s pace they have shown', () => {
    // 12 m over 20 s against 10 m over two minutes: a sustained loss.
    const losing = (pace: number) =>
      next({ ...following(12, pace), longGapM: 10 }, 1_000, 12, 4).state.paceShare as number;
    expect(losing(1)).toBeCloseTo(DOWN, 12);
    expect(losing(NO_DROP_PACE_AT_PLAN + 1e-4)).toBe(NO_DROP_PACE_AT_PLAN);
    // Under the plan's pace, a rider losing ground still has the pace follow what they ride (ruling 3).
    expect(losing(0.75)).toBeCloseTo(0.75 + (0.5 - 0.75) / 20, 12);
  });

  it('gives speed back for how far they are behind their own distance once their pace has the plan’s, not for the distance', () => {
    // At their 12 m with the plan's pace: nothing given back, the plan's speed.
    expect(next(following(12, 1), 1_000, 12, 8).state.easedSpeedMps).toBeNull();
    // 2 m behind it at 8 m/s: 2 m less the mean's step, of the 16 m that 2 s is.
    const behindOwn = 14 - (12 + 2 / NO_DROP_PACE_MEMORY_SECONDS);
    expect(next(following(12, 1), 1_000, 14, 8).state.easedSpeedMps).toBeCloseTo(
      PLAN_MPS * 1.05 * (1 - behindOwn / 16),
      9,
    );
    // Under the plan's pace it is still given for the gap past the wheel, as before #3444.
    expect(next(following(12, 0.9), 1_000, 12, 8).state.easedSpeedMps).toBeCloseTo(
      PLAN_MPS * 0.9 * 1.05 * (1 - 11.35 / 16),
      9,
    );
  });

  it('never gives it all back nearer than their own distance again: at a crawl, 8 m past it, the line still rides', () => {
    // 1 m/s, 20 m back, their distance 12 m: 2 s is 2 m and the band 5 m, but 12 m is the whole.
    const kept = 12 + 8 / NO_DROP_PACE_MEMORY_SECONDS;
    const crawl = next(following(12, 1), 1_000, 20, 1).state;
    expect(crawl.easedSpeedMps).toBeCloseTo(PLAN_MPS * 1.05 * (1 - (20 - kept) / kept), 9);
    expect(crawl.easedSpeedMps as number).toBeGreaterThan(0);
  });

  it('leaves the pace as it is while the line holds: the rider rides back to a line set under their speed', () => {
    const waiting: NoDropState = { ...following(12), hold: 'waiting', standing: 'off-the-back' };
    for (const speed of [2, 6, 12]) {
      const held = next(waiting, 1_000, 40, speed).state;
      expect(held.hold).toBe('waiting');
      expect(held.paceShare).toBe(0.75);
    }
  });

  it('is seeded against the plan’s speed where the rider is, not where the front is', () => {
    // 6 m/s where the plan asks 6 there and 8 at the front, over the top.
    const seeded = next(startNoDrop(0), 0, 40, 6, { riderPlanSpeedMps: 6 }).state;
    expect(seeded).toMatchObject({ hold: 'waiting', paceShare: 1 });
    expect(next(startNoDrop(0), 0, 40, 6, { riderPlanSpeedMps: 0 }).state.paceShare).toBeNull();
  });

  it('holds its means still while the rider has no wheel ahead: on the front there is no gap to read', () => {
    const state: NoDropState = { ...following(12), standing: 'with', shortGapM: 2, longGapM: 3 };
    const onFront = stepNoDrop(
      state,
      viewOf(membersAt({ you: 500, b1: 499.35, b2: 498.7, b3: 498.05 }), {
        atMs: 1_000,
        rotation: lineOf(['you', 'b1', 'b2', 'b3']),
      }),
    ).state;
    expect(onFront).toMatchObject({ standing: 'with', behindM: 0, shortGapM: 2, longGapM: 3 });
  });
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
    // Eased though the rider is inside the reach: 12.65 m behind b2, their sweep b3 not counted.
    expect(over.state.easedSpeedMps).toBeCloseTo(4 * (1 - 12.65 / 40), 9);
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

  it('is not seeded by a rider keeping a distance of their own, and is by one who is losing ground (#3444)', () => {
    // 12 m back for minutes: the regroup holds, and their speed, the line's own, is no pace.
    const keptThere: NoDropState = { ...START, standing: 'gapped', shortGapM: 12, longGapM: 12 };
    const kept = at(at(keptThere, 0, 1_390, 12).state, 1_000, 1_410, 12).state;
    expect(kept).toMatchObject({ hold: 'regrouping', paceShare: null });
    // On a wheel for a moment while it regroups, their distance is left
    // alone: the means are the gap only for a rider coming back.
    const onAWheel = at(kept, 2_000, 1_415, 1).state;
    expect(onAWheel).toMatchObject({ hold: 'regrouping', standing: 'with' });
    expect(onAWheel.longGapM).toBeGreaterThan(11.8);
    // The same gap opened over the last 20 s against 2 m over two minutes: seeded.
    const opening: NoDropState = { ...keptThere, shortGapM: 10, longGapM: 2 };
    const opened = at(at(opening, 0, 1_390, 12).state, 1_000, 1_410, 12).state;
    expect(opened.hold).toBe('regrouping');
    expect(opened.paceShare).toBe(0.5);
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
    const inside = at(outside, 32_000, 1_420, 29).state;
    expect(inside).toMatchObject({ hold: 'regrouping', insideSinceMs: 32_000 });
    const nearly = at(inside, 41_000, 1_430, 8).state;
    expect(nearly.hold).toBe('regrouping');
    expect(at(nearly, 42_000, 1_430, 8).state.hold).toBeNull();
  });

  it('starts the settle time again for a rider who falls out of the reach during it', () => {
    const over = at(climbing(12), 1_000, 1_410, 12).state;
    const out = at(over, 6_000, 1_420, 40).state;
    expect(out).toMatchObject({ hold: 'regrouping', insideSinceMs: null });
    const back = at(out, 9_000, 1_420, 20).state;
    expect(back.insideSinceMs).toBe(9_000);
    expect(at(back, 18_000, 1_430, 20).state.hold).toBe('regrouping');
    expect(at(back, 19_000, 1_430, 20).state.hold).toBeNull();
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
      over,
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
