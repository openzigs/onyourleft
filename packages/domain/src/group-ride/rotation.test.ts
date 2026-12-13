// SPDX-License-Identifier: Apache-2.0

/**
 * #3299: the paceline rotation for one line, through whole scripted rides
 * (`line-testing.ts`) and single steps. Each `describe` below names the
 * criterion or the transition it holds.
 */

import { describe, expect, it } from 'vitest';

import type { BotCapacity } from '../lap-race/wbal';
import { GroupRideError } from './errors';
import { ROTATION_MAIN_LOGS, type MainLogEntry } from './fixtures/rotation-main';
import { frontSpells, rideLine, SCRIPT_GROUP_SPEED_MPS, type LineWindow } from './line-testing';
import rolesSource from './roles.ts?raw';
import { isLineRole, LINE_PHASES, RIDER_ROLES, type LinePhase, type RiderRole } from './roles';
import rotationSource from './rotation.ts?raw';
import {
  latchWheelOf,
  ROTATION_BOT_PULL_MS,
  ROTATION_CATCH_UP_SHARE,
  ROTATION_CLIMB_HOLD_METRES,
  ROTATION_EASE_SHARE,
  ROTATION_FADE_CLOSING_WITHIN_MS,
  ROTATION_FADE_DWELL_MS,
  ROTATION_FADE_MARGIN_MPS,
  ROTATION_FRONT_FOLLOW_MPS,
  ROTATION_FORMING_MOST_MS,
  ROTATION_RIDER_CHANGE_MOST_MS,
  ROTATION_RIDER_UNPASSED_MS,
  ROTATION_RIDER_UNPASSED_SHARE,
  ROTATION_RIDER_GRACE_MS,
  ROTATION_RIDER_PULL_MS,
  ROTATION_RIDER_THROUGH_MS,
  ROTATION_RIDER_WHEEL_BAND_METRES,
  ROTATION_SURGE_JUMP_SHARE,
  ROTATION_SURGE_MEAN_MS,
  ROTATION_WINDOW_MS,
  riderSurging,
  startRotation,
  stepRotation,
  type LineMember,
  type MemberView,
  type RotationPull,
  type RotationState,
  type RotationStep,
  type RotationView,
} from './rotation';
import { GROUP_BIKE_LENGTH_METRES, GROUP_LINE_SPACING_METRES } from './spacing';
import { GROUP_RIDE_CODE_VERSION } from './version';

/** A bot of critical power `cp` watts, with 18 kJ of W′. */
function bot(id: string, cp = 250): LineMember {
  const capacity: BotCapacity = {
    cpWatts: cp,
    wPrimeJoules: 18_000,
    peakWatts: 1.8 * cp,
    floorWatts: 0.8 * cp,
  };
  return { id, kind: 'bot', capacity };
}

const RIDER: LineMember = { id: 'you', kind: 'rider' };

/** Five bots and the rider third: the line of six the issue scripts. */
const SIX: readonly LineMember[] = [bot('b1'), bot('b2'), RIDER, bot('b3'), bot('b4'), bot('b5')];

const FIVE_BOTS: readonly LineMember[] = [bot('b1'), bot('b2'), bot('b3'), bot('b4'), bot('b5')];

/** The window at `atMs`. */
function windowAt(windows: readonly LineWindow[], atMs: number): LineWindow {
  return windows.find((window) => window.atMs === atMs) as LineWindow;
}

/** The windows in which a pull change started: the line went from `steady` to `changing`. */
function changes(windows: readonly LineWindow[]): readonly LineWindow[] {
  return windows.filter(
    (window, at) => at > 0 && window.phase === 'changing' && windows[at - 1]?.phase === 'steady',
  );
}

/** The thrown error's code, or `undefined` if nothing was thrown. */
function codeOf(run: () => unknown): string | undefined {
  try {
    run();
  } catch (error) {
    return error instanceof GroupRideError ? error.code : 'not a GroupRideError';
  }
  return undefined;
}

/** A view of `state`'s line, everyone on the wheel from 0 m, full reserves, a straight flat road. */
function viewOf(
  state: RotationState,
  atMs: number,
  change: Partial<RotationView> = {},
): RotationView {
  const members: Record<string, { distanceM: number; speedMps: number }> = {};
  const energy: Record<string, { wbalJoules: number; exhausted: boolean }> = {};
  state.line.forEach((member, at) => {
    members[member.id] = { distanceM: -at * 0.5, speedMps: SCRIPT_GROUP_SPEED_MPS };
    if (member.kind === 'bot') {
      energy[member.id] = { wbalJoules: member.capacity.wPrimeJoules, exhausted: false };
    }
  });
  return {
    atMs,
    groupSpeedMps: SCRIPT_GROUP_SPEED_MPS,
    members,
    energy,
    climbAheadM: null,
    bendRadiusM: null,
    riderSignal: false,
    riderSittingIn: false,
    ...change,
  };
}

describe('a full rotation: each member on the front once, in order, and the order restored', () => {
  it('a line of six with a rider who holds the wheel and signals on time', () => {
    const { windows } = rideLine({
      line: SIX,
      seed: 7,
      seconds: 400,
      rider: { signalAfterMs: ROTATION_RIDER_PULL_MS },
    });
    const before = SIX.map((member) => member.id);
    const spells = frontSpells(windows);
    // Six spells, one each, in the line's order; the seventh is the first again.
    expect(spells.slice(0, 6).map((spell) => spell.id)).toEqual(before);
    expect(spells[6]?.id).toBe('b1');
    // Every member came round, once each, and the line is back as it started.
    const backAt = windows.findIndex(
      (window, at) => at > 0 && window.order[0] === 'b1' && windows[at - 1]?.order[0] !== 'b1',
    );
    const settled = windows.slice(backAt).find((window) => window.phase === 'steady');
    expect(settled?.order).toEqual(before);
    // The rider was on the front, and pulled off by their press at the target.
    const riderSpell = spells.find((spell) => spell.id === 'you');
    expect(riderSpell?.windows).toBeGreaterThanOrEqual(ROTATION_RIDER_PULL_MS / ROTATION_WINDOW_MS);
    const riderRoles = new Set(windows.map((window) => window.roles['you']));
    expect(riderRoles).toEqual(
      new Set<RiderRole>([
        'in-line',
        'second-wheel',
        'on-front',
        'drifting-back',
        'latching',
        'last-wheel',
      ]),
    );
  });
});

describe('a bot arriving on the front does not lift', () => {
  it('its demand in its first window there is the group speed of the window before', () => {
    // The plan's speed creeps up, so the window before and the window of the change differ.
    const groupSpeed = (atMs: number): number => 8 + (0.002 * atMs) / ROTATION_WINDOW_MS;
    const { windows } = rideLine({ line: FIVE_BOTS, seed: 3, seconds: 200, groupSpeed });
    const arrivals = windows.filter(
      (window, at) => at > 0 && window.order[0] !== windows[at - 1]?.order[0],
    );
    expect(arrivals.length).toBeGreaterThanOrEqual(4);
    for (const arrival of arrivals) {
      const before = windows[windows.indexOf(arrival) - 1] as LineWindow;
      const front = arrival.order[0] as string;
      expect(arrival.demands[front]).toBe(before.view.groupSpeedMps);
      expect(arrival.demands[front]).not.toBe(arrival.view.groupSpeedMps);
      // The window after, it rides the group's speed now.
      const after = windows[windows.indexOf(arrival) + 1] as LineWindow;
      expect(after.demands[front]).toBe(after.view.groupSpeedMps);
    }
  });

  it('a bot aside eases by the share, and every bot in the line rides the line speed', () => {
    const { windows } = rideLine({ line: FIVE_BOTS, seed: 3, seconds: 120 });
    const drifting = windows.find((window) =>
      Object.values(window.roles).includes('drifting-back'),
    ) as LineWindow;
    for (const [id, role] of Object.entries(drifting.roles)) {
      const demand = drifting.demands[id] as number;
      expect(demand).toBeCloseTo(
        role === 'drifting-back'
          ? SCRIPT_GROUP_SPEED_MPS * (1 - ROTATION_EASE_SHARE)
          : SCRIPT_GROUP_SPEED_MPS,
        9,
      );
    }
  });
});

describe('a strong bot pulls longer than a weak one, at the same speed', () => {
  it('in the same seeded line', () => {
    const line = [bot('strong', 320), bot('mid1'), bot('weak', 180), bot('mid2'), bot('mid3')];
    const { windows } = rideLine({ line, seed: 11, seconds: 200 });
    const spells = frontSpells(windows);
    const strong = spells.find((spell) => spell.id === 'strong')?.windows as number;
    const weak = spells.find((spell) => spell.id === 'weak')?.windows as number;
    expect(strong).toBeGreaterThan(weak);
    // Strength scales the 30 s base both ways.
    expect(strong * ROTATION_WINDOW_MS).toBeGreaterThan(ROTATION_BOT_PULL_MS);
    expect(weak * ROTATION_WINDOW_MS).toBeLessThan(ROTATION_BOT_PULL_MS);
    // On the front, past their first window, each rode the group's speed and nothing else.
    for (const id of ['strong', 'weak']) {
      const onFront = windows.filter(
        (window, at) => window.order[0] === id && windows[at - 1]?.order[0] === id,
      );
      expect(onFront.length).toBeGreaterThan(5);
      for (const window of onFront) expect(window.demands[id]).toBe(window.view.groupSpeedMps);
    }
  });

  it('a bot with less of its reserve left pulls shorter than the same bot full', () => {
    const full = frontSpells(rideLine({ line: FIVE_BOTS, seed: 5, seconds: 60 }).windows);
    const half = frontSpells(
      rideLine({
        line: FIVE_BOTS,
        seed: 5,
        seconds: 60,
        energy: (id) => ({ wbalJoules: id === 'b1' ? 10_800 : 18_000, exhausted: false }),
      }).windows,
    );
    expect(full[0]?.id).toBe('b1');
    expect(half[0]?.windows).toBeLessThan(full[0]?.windows as number);
  });
});

describe('steady → changing', () => {
  it('a bot’s pull timer ends', () => {
    const { windows } = rideLine({ line: FIVE_BOTS, seed: 2, seconds: 60 });
    const first = changes(windows)[0] as LineWindow;
    expect(first.order[0]).toBe('b2');
    expect(first.roles['b1']).toBe('drifting-back');
    // Within the seeded variation of the base, and never before it could have ended.
    expect(first.atMs).toBeGreaterThanOrEqual(0.9 * ROTATION_BOT_PULL_MS);
    expect(first.atMs).toBeLessThanOrEqual(1.1 * ROTATION_BOT_PULL_MS + ROTATION_WINDOW_MS);
  });

  it('a bot on the front is tired: under a quarter of its W′, it pulls off early', () => {
    const { windows } = rideLine({
      line: FIVE_BOTS,
      seed: 2,
      seconds: 60,
      energy: (id, atMs) => ({
        wbalJoules: id === 'b1' && atMs >= 10_000 ? 4_000 : 18_000,
        exhausted: false,
      }),
    });
    expect(changes(windows)[0]?.atMs).toBe(10_000);
  });

  it('a bot on the front is exhausted', () => {
    const { windows } = rideLine({
      line: FIVE_BOTS,
      seed: 2,
      seconds: 60,
      energy: (id, atMs) => ({ wbalJoules: 18_000, exhausted: id === 'b1' && atMs >= 8_000 }),
    });
    expect(changes(windows)[0]?.atMs).toBe(8_000);
  });

  it('the rider signals at 5 s: the window it arrives in is `changing`', () => {
    const line = [RIDER, bot('b1'), bot('b2'), bot('b3'), bot('b4'), bot('b5')];
    const { windows } = rideLine({ line, seed: 1, seconds: 20, rider: { signalAfterMs: 5_000 } });
    expect(windowAt(windows, 0).phase).toBe('steady');
    expect(windowAt(windows, 4_000).phase).toBe('steady');
    expect(windowAt(windows, 4_000).roles['you']).toBe('on-front');
    expect(windowAt(windows, 5_000).view.riderSignal).toBe(true);
    expect(windowAt(windows, 5_000).phase).toBe('changing');
    expect(windowAt(windows, 5_000).roles['you']).toBe('drifting-back');
  });

  it('the rider fades on the front and never signals: the line comes round anyway', () => {
    const line = [RIDER, bot('b1'), bot('b2'), bot('b3'), bot('b4'), bot('b5')];
    const { windows } = rideLine({
      line,
      seed: 1,
      seconds: 120,
      rider: { fade: { afterMs: 35_000, underMps: 1 } },
    });
    expect(windows.some((window) => window.view.riderSignal)).toBe(false);
    const change = changes(windows)[0] as LineWindow;
    expect(change.atMs).toBe(35_000 + ROTATION_WINDOW_MS + ROTATION_FADE_DWELL_MS);
    expect(change.roles['you']).toBe('drifting-back');
    // One window short of the dwell, still on the front.
    expect(windowAt(windows, change.atMs - ROTATION_WINDOW_MS).roles['you']).toBe('on-front');
  });

  describe('over a crest, where the group’s speed steps up faster than anyone can follow (#3410)', () => {
    /** The rider on the front from 0; the plan's speed steps from 20 to 30 km/h at 10 s, as it does over a crest. */
    const line = [RIDER, bot('b1'), bot('b2'), bot('b3')];
    const crestMs = 10_000;
    const groupSpeed = (atMs: number): number => (atMs < crestMs ? 20 / 3.6 : 30 / 3.6);
    const perWindow = (mps2: number): number => (mps2 * ROTATION_WINDOW_MS) / 1_000;
    const speedOf = (window: LineWindow): number => window.view.members['you']?.speedMps as number;
    /** Whether at the rate gained over the dwell ending at `window` the rider would be on the group's speed in time. */
    const closingAt = (windows: readonly LineWindow[], window: LineWindow): boolean => {
      const from = windowAt(windows, window.atMs - ROTATION_FADE_DWELL_MS);
      const rate = (speedOf(window) - speedOf(from)) / ROTATION_FADE_DWELL_MS;
      return (
        (window.view.groupSpeedMps - speedOf(window)) / rate <= ROTATION_FADE_CLOSING_WITHIN_MS
      );
    };

    it('a rider closing on it is not fading: the pull runs to its target and their press ends it', () => {
      expect(ROTATION_FADE_CLOSING_WITHIN_MS).toBe(2 * ROTATION_FADE_DWELL_MS);
      // It changes what the line decides: a ride kept under 18 is not replayed under it.
      expect(GROUP_RIDE_CODE_VERSION).toBeGreaterThanOrEqual(19);
      const { windows } = rideLine({
        line,
        seed: 1,
        seconds: 60,
        groupSpeed,
        // 0.3 m/s², about 1 km/h a second: on the group's speed some 9 s after the crest.
        rider: { signalAfterMs: ROTATION_RIDER_PULL_MS, gainMpsPerWindow: perWindow(0.3) },
      });
      // Under the group's speed by more than the fade's margin for the whole dwell after the
      // crest: the rule before #3410 brought them round at its end.
      const dwellEnd = windowAt(windows, crestMs + ROTATION_FADE_DWELL_MS);
      const under = windows.filter(
        (window) =>
          window.atMs >= crestMs &&
          window.atMs <= dwellEnd.atMs &&
          speedOf(window) < window.view.groupSpeedMps - ROTATION_FADE_MARGIN_MPS,
      );
      expect(under).toHaveLength(ROTATION_FADE_DWELL_MS / ROTATION_WINDOW_MS + 1);
      expect(closingAt(windows, dwellEnd)).toBe(true);
      const change = changes(windows)[0] as LineWindow;
      expect(change.atMs).toBe(ROTATION_RIDER_PULL_MS);
      expect(change.view.riderSignal).toBe(true);
      expect(windowAt(windows, ROTATION_RIDER_PULL_MS - ROTATION_WINDOW_MS).roles['you']).toBe(
        'on-front',
      );
    });

    it('a rider gaining on it too slowly to be on it within the closing time is fading, and is brought round (#3593)', () => {
      const { windows } = rideLine({
        line,
        seed: 1,
        seconds: 60,
        groupSpeed,
        // 0.1 m/s²: twice the least rate of gain the rule first had, and some 20 s from the group's speed.
        rider: { signalAfterMs: ROTATION_RIDER_PULL_MS, gainMpsPerWindow: perWindow(0.1) },
      });
      const change = changes(windows)[0] as LineWindow;
      expect(change.view.riderSignal).toBe(false);
      expect(change.atMs).toBe(crestMs + ROTATION_FADE_DWELL_MS);
      expect(change.roles['you']).toBe('drifting-back');
      expect(speedOf(change)).toBeGreaterThan(
        speedOf(windowAt(windows, change.atMs - ROTATION_FADE_DWELL_MS)),
      );
      expect(closingAt(windows, change)).toBe(false);
    });

    it('a rider who stops gaining while still under it is brought round at the end of the dwell that shows it', () => {
      const { windows } = rideLine({
        line,
        seed: 1,
        seconds: 60,
        groupSpeed,
        rider: {
          gainMpsPerWindow: perWindow(0.3),
          // From 14 s they ride 1.5 m/s under the group's speed: about 24.6 km/h, which they hold.
          fade: { afterMs: 14_000, underMps: 1.5 },
        },
      });
      const speedAt = (atMs: number): number => speedOf(windowAt(windows, atMs));
      // The first window after the crest that the rider did not gain in.
      const level = windows.find(
        (window) =>
          window.atMs > crestMs &&
          speedAt(window.atMs) <= speedAt(window.atMs - ROTATION_WINDOW_MS),
      ) as LineWindow;
      // They gained through the first dwell, and were closing at its end.
      expect(level.atMs).toBeGreaterThanOrEqual(crestMs + ROTATION_FADE_DWELL_MS);
      expect(closingAt(windows, windowAt(windows, crestMs + ROTATION_FADE_DWELL_MS))).toBe(true);
      expect(speedAt(level.atMs)).toBeLessThan(groupSpeed(level.atMs) - ROTATION_FADE_MARGIN_MPS);
      const change = changes(windows)[0] as LineWindow;
      expect(change.view.riderSignal).toBe(false);
      // Closing, it was kept on past the first dwell; level, it is brought round within one more.
      expect(change.atMs).toBeGreaterThan(crestMs + ROTATION_FADE_DWELL_MS);
      expect(change.atMs).toBeLessThanOrEqual(level.atMs + 2 * ROTATION_FADE_DWELL_MS);
      expect(speedAt(change.atMs)).toBe(speedAt(change.atMs - ROTATION_FADE_DWELL_MS));
    });

    it('a rider who keeps closing and never presses is brought round by the pull, its grace and one dwell (#4053)', () => {
      // The group’s speed steps up 0.8 m/s at 1 s and then climbs at 0.095 m/s²; the rider gains
      // 0.1 m/s² on it. They are under it by more than the margin for the whole ride, and at
      // the end of every dwell under 9 s from it at that rate: closing, every time.
      const base = SCRIPT_GROUP_SPEED_MPS;
      const climbing = (atMs: number): number =>
        atMs < 1_000 ? base : base + 0.8 + (0.095 * atMs) / 1_000;
      const { windows } = rideLine({
        line,
        seed: 1,
        seconds: 90,
        groupSpeed: climbing,
        rider: { gainMpsPerWindow: perWindow(0.1) },
      });
      // The first window the rider is off the front: how long their turn was.
      const off = windows.find(
        (window) => window.atMs > 0 && window.roles['you'] !== 'on-front',
      ) as LineWindow;
      const turn = windows.filter(
        (window) => window.atMs >= ROTATION_WINDOW_MS && window.atMs < off.atMs,
      );
      expect(
        turn.every(
          (window) => speedOf(window) < window.view.groupSpeedMps - ROTATION_FADE_MARGIN_MPS,
        ),
      ).toBe(true);
      // Closing was read through the grace: kept on past the pull and its grace.
      expect(closingAt(windows, windowAt(windows, ROTATION_RIDER_PULL_MS))).toBe(true);
      expect(off.atMs).toBeGreaterThan(ROTATION_RIDER_PULL_MS + ROTATION_RIDER_GRACE_MS);
      // And never past the pull, its grace and one dwell: the harness's 45 s. Brought round as
      // fading, not passed by the next rider coming through at 55 s.
      expect(off.atMs).toBeLessThanOrEqual(
        ROTATION_RIDER_PULL_MS + ROTATION_RIDER_GRACE_MS + ROTATION_FADE_DWELL_MS,
      );
      expect(off.view.riderSignal).toBe(false);
      expect(off.requests.some((request) => request.kind === 'coming-through')).toBe(false);
      expect(off.roles['you']).toBe('drifting-back');
    });

    it('a speed that wavers is read over the dwell, not taken for closing window by window', () => {
      const front = [RIDER, bot('b1'), bot('b2')];
      let state = startRotation({ line: front, seed: 1, atMs: 0 });
      state = stepRotation(state, viewOf(state, 0)).state;
      expect(state.phase).toBe('steady');
      let changedAt: number | null = null;
      for (let window = 1; window <= 20 && changedAt === null; window += 1) {
        const atMs = window * ROTATION_WINDOW_MS;
        const view = viewOf(state, atMs);
        // 3 km/h under the group's speed, and up by 0.5 km/h in every other window: a gain in one
        // window over a closing rider's, and under it over the dwell.
        const wavering = SCRIPT_GROUP_SPEED_MPS - 3 / 3.6 + (window % 2 === 0 ? 0.5 / 3.6 : 0);
        const you = { ...(view.members['you'] as { distanceM: number }), speedMps: wavering };
        state = stepRotation(state, { ...view, members: { ...view.members, you } }).state;
        if (state.phase === 'changing') changedAt = atMs;
      }
      expect(changedAt).toBe(ROTATION_WINDOW_MS + ROTATION_FADE_DWELL_MS);
    });
  });

  it('a rider who rides the group’s speed on the front is not brought round by a change: never put aside', () => {
    const line = [RIDER, bot('b1'), bot('b2')];
    const { windows } = rideLine({ line, seed: 1, seconds: 300 });
    // The bots rotate among themselves after the next rider comes through (#3499); the rider is never the one aside.
    expect(changes(windows).filter((window) => window.step.state.aside === 'you')).toEqual([]);
  });

  it('#3499: asked twice and still on the front, the rider is passed by the next rider 15 s later and drops in behind it', () => {
    expect(ROTATION_RIDER_THROUGH_MS).toBe(15_000);
    const line = [RIDER, bot('b1'), bot('b2')];
    const { windows } = rideLine({ line, seed: 1, seconds: 120 });
    const through = windows.find((window) =>
      window.requests.some((request) => request.kind === 'coming-through'),
    ) as LineWindow;
    const at = ROTATION_RIDER_PULL_MS + ROTATION_RIDER_GRACE_MS + ROTATION_RIDER_THROUGH_MS;
    expect(through.atMs).toBe(at);
    // Not a change with the rider aside: the bot on their wheel has the front, the rider the seat behind it.
    expect(through.phase).toBe('steady');
    expect(through.order).toEqual(['b1', 'you', 'b2']);
    expect(through.roles['you']).toBe('second-wheel');
    expect(through.step.state.pull?.by).toBe('b1');
    // The window before, the rider was still on the front.
    const before = windows[windows.indexOf(through) - 1] as LineWindow;
    expect(before.order[0]).toBe('you');
    expect(before.atMs).toBe(at - ROTATION_WINDOW_MS);
  });

  it('#3499: a bend under the line in the hand-over window defers the next rider coming through until the road clears', () => {
    const line = [RIDER, bot('b1'), bot('b2')];
    const at = ROTATION_RIDER_PULL_MS + ROTATION_RIDER_GRACE_MS + ROTATION_RIDER_THROUGH_MS;
    // Flat to 430 m: both asks are made on it (the front is near 250 m and 330 m), then a tight bend to 560 m,
    // which is under the line when the hand-over is due (the front is near 460 m).
    const bendRadiusM = (frontM: number): number | null =>
      frontM >= 430 && frontM < 560 ? 20 : null;
    const { windows } = rideLine({ line, seed: 1, seconds: 120, bendRadiusM });
    const asks = windows.filter((window) =>
      window.requests.some((request) => request.kind === 'pull-off-repeat'),
    );
    expect(asks).toHaveLength(1);
    // Both asks were made on the flat; the bend is under the line when the hand-over is due.
    expect(windowAt(windows, at).view.bendRadiusM).toBe(20);
    expect(windowAt(windows, at).order[0]).toBe('you');
    const through = windows.find((window) =>
      window.requests.some((request) => request.kind === 'coming-through'),
    ) as LineWindow;
    expect(through.atMs).toBeGreaterThan(at);
    expect(through.view.bendRadiusM).toBeNull();
    expect(through.order).toEqual(['b1', 'you', 'b2']);
  });

  it('#3499: a climb ahead in the hand-over window defers the next rider coming through until the crest', () => {
    const line = [RIDER, bot('b1'), bot('b2')];
    const at = ROTATION_RIDER_PULL_MS + ROTATION_RIDER_GRACE_MS + ROTATION_RIDER_THROUGH_MS;
    // Flat to 430 m; the climb is under the line from there and crests at 560 m.
    const climbAheadM = (frontM: number): number | null =>
      frontM < 430 ? null : frontM < 560 ? 0 : null;
    const { windows } = rideLine({ line, seed: 1, seconds: 120, climbAheadM });
    expect(windowAt(windows, at).view.climbAheadM).toBe(0);
    const through = windows.find((window) =>
      window.requests.some((request) => request.kind === 'coming-through'),
    ) as LineWindow;
    expect(through.atMs).toBeGreaterThan(at);
    expect(through.view.climbAheadM).toBeNull();
  });
});

describe('the rider’s pull asks for the pull-off once, and once more, and never again', () => {
  it('at the target and after the grace', () => {
    const line = [RIDER, bot('b1'), bot('b2')];
    const { windows } = rideLine({ line, seed: 1, seconds: 300 });
    const asked = windows.flatMap((window) =>
      window.requests.map((request) => [window.atMs, request.kind]),
    );
    // Then, from #3499, the next rider comes through: the first pull's asks are these two.
    expect(asked.slice(0, 3)).toEqual([
      [ROTATION_RIDER_PULL_MS, 'pull-off-due'],
      [ROTATION_RIDER_PULL_MS + ROTATION_RIDER_GRACE_MS, 'pull-off-repeat'],
      [
        ROTATION_RIDER_PULL_MS + ROTATION_RIDER_GRACE_MS + ROTATION_RIDER_THROUGH_MS,
        'coming-through',
      ],
    ]);
  });

  it('#3443: on a climb too, at the target and after the grace; only the hand-over waits for the crest', () => {
    const line = [RIDER, bot('b1'), bot('b2')];
    // The climb starts 300 m in and crests at 900 m; the front is at 250 m at 30 s.
    const { windows } = rideLine({
      line,
      seed: 1,
      seconds: 120,
      climbAheadM: (frontM) => (frontM < 300 ? 300 - frontM : frontM < 900 ? 0 : null),
    });
    const asked = windows.flatMap((window) =>
      window.requests.map((request) => [window.atMs, request.kind, window.view.climbAheadM]),
    );
    const through = ROTATION_RIDER_PULL_MS + ROTATION_RIDER_GRACE_MS + ROTATION_RIDER_THROUGH_MS;
    // Both asks inside the hold (the front 50 m before the climb, then on it), as on the level.
    expect(asked.slice(0, 2).map(([at, ask]) => [at, ask])).toEqual([
      [ROTATION_RIDER_PULL_MS, 'pull-off-due'],
      [ROTATION_RIDER_PULL_MS + ROTATION_RIDER_GRACE_MS, 'pull-off-repeat'],
    ]);
    expect(asked[0]?.[2]).toBeCloseTo(50, 6);
    expect(asked[1]?.[2]).toBe(0);
    // The next rider coming through is a change the line starts: it waits for the crest.
    const [atMs, kind, climb] = asked[2] as [number, string, number | null];
    expect(kind).toBe('coming-through');
    expect(atMs).toBeGreaterThan(through);
    expect(climb).toBeNull();
  });
});

describe('a rider who sits in is never on the front, and the line still rotates', () => {
  it('across three full rotations', () => {
    const line = [bot('b1'), RIDER, bot('b2'), bot('b3'), bot('b4'), bot('b5')];
    const { windows } = rideLine({ line, seed: 9, seconds: 700, rider: { sittingInFromMs: 0 } });
    expect(windows.some((window) => window.roles['you'] === 'on-front')).toBe(false);
    expect(windows.some((window) => window.order[0] === 'you')).toBe(false);
    const fronts = frontSpells(windows).map((spell) => spell.id);
    expect(fronts.slice(0, 15)).toEqual([
      'b1',
      'b2',
      'b3',
      'b4',
      'b5',
      'b1',
      'b2',
      'b3',
      'b4',
      'b5',
      'b1',
      'b2',
      'b3',
      'b4',
      'b5',
    ]);
    expect(windows.every((window) => window.roles['you'] === 'sitting-in')).toBe(true);
  });

  it('a rider on the front who sits in hands it to the bot behind, who starts a pull', () => {
    const line = [RIDER, bot('b1'), bot('b2'), bot('b3')];
    const { windows } = rideLine({
      line,
      seed: 9,
      seconds: 60,
      rider: { sittingInFromMs: 10_000 },
    });
    expect(windowAt(windows, 9_000).order[0]).toBe('you');
    const handed = windowAt(windows, 10_000);
    expect(handed.phase).toBe('steady');
    expect(handed.order.slice(0, 2)).toEqual(['b1', 'you']);
    expect(handed.roles['you']).toBe('sitting-in');
    // b1's pull is its own, from 10 s: no change before 10 s plus 90 % of the base.
    expect(changes(windows)[0]?.atMs).toBeGreaterThanOrEqual(10_000 + 0.9 * ROTATION_BOT_PULL_MS);
  });

  it('a sitting-in rider at the front of a forming line is seated behind the bot', () => {
    const line = [RIDER, bot('b1'), bot('b2')];
    const { windows } = rideLine({ line, seed: 9, seconds: 2, rider: { sittingInFromMs: 0 } });
    expect(windowAt(windows, 0).order).toEqual(['b1', 'you', 'b2']);
  });

  it('a line whose only other member sits in does not rotate', () => {
    const { windows } = rideLine({
      line: [bot('b1'), RIDER],
      seed: 9,
      seconds: 120,
      rider: { sittingInFromMs: 0 },
    });
    expect(changes(windows)).toEqual([]);
    expect(windows.every((window) => window.order[0] === 'b1')).toBe(true);
  });
});

describe('a rider who never signals and holds a wheel stays in the group with no fault state', () => {
  it('a whole hour: only the line’s own roles, and at most the one repeat ask', () => {
    const { windows } = rideLine({ line: SIX, seed: 4, seconds: 3_600 });
    for (const window of windows) {
      expect(isLineRole(window.roles['you'] as RiderRole)).toBe(true);
      expect(['forming', 'steady', 'changing', 'latching']).toContain(window.phase);
    }
    const asked = windows.flatMap((window) => window.requests.map((request) => request.kind));
    // Each of the rider's pulls asks once, and once more, and then the next
    // rider comes through (#3499): never a third ask, and nobody kept there.
    const count = (kind: string): number => asked.filter((each) => each === kind).length;
    expect(count('pull-off-due')).toBeGreaterThan(1);
    expect(count('pull-off-due') - count('pull-off-repeat')).toBeLessThanOrEqual(1);
    expect(count('pull-off-repeat') - count('coming-through')).toBeLessThanOrEqual(1);
    expect(asked.join(' ')).not.toMatch(/pull-off-repeat pull-off-repeat/u);
  });
});

describe('no pull change on a climb’s approach or a tight bend: deferred, not dropped', () => {
  // The fixture course: a climb from 400 m to 1 000 m. The first pull is due at
  // about 30 s, when the front is about 250 m in, inside the hold.
  const climbAheadM = (frontM: number): number | null =>
    frontM < 400 ? 400 - frontM : frontM < 1_000 ? 0 : null;

  it('the change waits for the crest, and happens in the first window after it', () => {
    const { windows } = rideLine({ line: FIVE_BOTS, seed: 2, seconds: 200, climbAheadM });
    for (const change of changes(windows)) {
      const ahead = change.view.climbAheadM;
      expect(ahead === null || ahead > ROTATION_CLIMB_HOLD_METRES).toBe(true);
    }
    const first = changes(windows)[0] as LineWindow;
    expect(first.order[0]).toBe('b2');
    expect(first.view.climbAheadM).toBeNull();
    expect(windows[windows.indexOf(first) - 1]?.view.climbAheadM).toBe(0);
    // With no climb, the same line changes at about 30 s: the deferral is real.
    const flat = changes(
      rideLine({ line: FIVE_BOTS, seed: 2, seconds: 200 }).windows,
    )[0] as LineWindow;
    expect(flat.atMs).toBeLessThan(first.atMs);
  });

  it('a change due 300 m before the climb is held; one due 310 m before is not', () => {
    const at = (metres: number) =>
      rideLine({
        line: FIVE_BOTS,
        seed: 2,
        seconds: 200,
        climbAheadM: () => metres,
      }).windows;
    expect(changes(at(ROTATION_CLIMB_HOLD_METRES))).toEqual([]);
    expect(changes(at(ROTATION_CLIMB_HOLD_METRES + 10)).length).toBeGreaterThan(0);
  });

  it('a bend tighter than the threshold holds it until the road straightens', () => {
    const { windows } = rideLine({
      line: FIVE_BOTS,
      seed: 2,
      seconds: 200,
      bendRadiusM: (frontM) => (frontM < 800 ? 15 : null),
    });
    const first = changes(windows)[0] as LineWindow;
    expect(first.view.bendRadiusM).toBeNull();
    expect(windows[windows.indexOf(first) - 1]?.view.bendRadiusM).toBe(15);
    // A gentle bend holds nothing.
    const gentle = rideLine({ line: FIVE_BOTS, seed: 2, seconds: 60, bendRadiusM: () => 40 });
    expect(changes(gentle.windows).length).toBe(1);
  });

  it('the rider’s press is never held: nobody is kept on the front', () => {
    const line = [RIDER, bot('b1'), bot('b2')];
    const { windows } = rideLine({
      line,
      seed: 1,
      seconds: 20,
      rider: { signalAfterMs: 5_000 },
      climbAheadM: () => 0,
    });
    expect(changes(windows)[0]?.atMs).toBe(5_000);
  });
});

describe('forming → steady', () => {
  it('every gap is inside the wheel band: steady in the first window', () => {
    const { windows } = rideLine({ line: FIVE_BOTS, seed: 1, seconds: 3 });
    expect(windowAt(windows, 0).phase).toBe('steady');
  });

  it('a gap is open: forming until 60 s have passed, then steady', () => {
    let state = startRotation({ line: FIVE_BOTS, seed: 1, atMs: 0 });
    const open = (atMs: number): RotationView => {
      const view = viewOf(state, atMs);
      return { ...view, members: { ...view.members, b5: { distanceM: -20, speedMps: 8 } } };
    };
    for (let atMs = 0; atMs < ROTATION_FORMING_MOST_MS; atMs += ROTATION_WINDOW_MS) {
      state = stepRotation(state, open(atMs)).state;
      expect(state.phase, String(atMs)).toBe('forming');
    }
    const step = stepRotation(state, open(ROTATION_FORMING_MOST_MS));
    expect(step.state.phase).toBe('steady');
    expect(step.roles['b1']).toBe('on-front');
  });
});

describe('changing → latching → steady', () => {
  it('the old front goes behind the last wheel, then closes onto it and is the last wheel', () => {
    const { windows } = rideLine({ line: FIVE_BOTS, seed: 2, seconds: 60 });
    const first = windows.findIndex((window) => window.phase === 'latching');
    const latching = windows[first] as LineWindow;
    const before = windows[first - 1] as LineWindow;
    expect(before.phase).toBe('changing');
    // Latching starts the first window the old front is behind the last wheel.
    const last = latching.order[latching.order.length - 1] as string;
    expect(latching.view.members['b1']?.distanceM).toBeLessThan(
      latching.view.members[last]?.distanceM as number,
    );
    expect(before.view.members['b1']?.distanceM).toBeGreaterThanOrEqual(
      before.view.members[last]?.distanceM as number,
    );
    expect(latching.roles['b1']).toBe('latching');
    const steady = windows[first + 1] as LineWindow;
    expect(steady.phase).toBe('steady');
    expect(steady.order).toEqual(['b2', 'b3', 'b4', 'b5', 'b1']);
    expect(steady.roles['b1']).toBe('last-wheel');
  });

  it('latching holds while the gap to the last wheel is outside the band', () => {
    // Ride to a latching window, then hold the old front 3 m of open road off, then 0.9 m,
    // then overlapping the last wheel: beside it, not yet on it (#3633).
    const ride = rideLine({ line: FIVE_BOTS, seed: 2, seconds: 200 });
    const at = ride.windows.findIndex((window) => window.phase === 'latching');
    const latching = rideLine({ line: FIVE_BOTS, seed: 2, seconds: at + 1 }).state;
    expect(latching.phase).toBe('latching');
    const view = viewOf(latching, (at + 1) * ROTATION_WINDOW_MS);
    const lastM = view.members['b5']?.distanceM as number;
    const far = {
      ...view,
      members: {
        ...view.members,
        b1: { distanceM: lastM - GROUP_BIKE_LENGTH_METRES - 3, speedMps: 8 },
      },
    };
    expect(stepRotation(latching, far).state.phase).toBe('latching');
    const near = {
      ...view,
      members: {
        ...view.members,
        b1: { distanceM: lastM - GROUP_BIKE_LENGTH_METRES - 0.9, speedMps: 8 },
      },
    };
    expect(stepRotation(latching, near).state.phase).toBe('steady');
    const beside = {
      ...view,
      members: { ...view.members, b1: { distanceM: lastM - 0.9, speedMps: 8 } },
    };
    expect(stepRotation(latching, beside).state.phase).toBe('latching');
  });
});

describe('a rider who rides on beside the last wheel is not held aside for ever (#3633)', () => {
  it('latching holds them beside it, and seats them behind it once the change has had its most', () => {
    const line = [RIDER, bot('b1'), bot('b2'), bot('b3')];
    const changing = rideLine({ line, seed: 1, seconds: 6, rider: { signalAfterMs: 5_000 } }).state;
    expect(changing.phase).toBe('changing');
    const latching: RotationState = { ...changing, phase: 'latching' };
    const fromMs = (latching.pull as { fromMs: number }).fromMs;
    const beside = (atMs: number): RotationView => {
      const view = viewOf(latching, atMs);
      const lastM = view.members['b3']?.distanceM as number;
      return {
        ...view,
        members: { ...view.members, you: { distanceM: lastM - 0.9, speedMps: 8 } },
      };
    };
    const early = fromMs + ROTATION_RIDER_CHANGE_MOST_MS - ROTATION_WINDOW_MS;
    expect(stepRotation(latching, beside(early)).state.phase).toBe('latching');
    const late = stepRotation(latching, beside(fromMs + ROTATION_RIDER_CHANGE_MOST_MS)).state;
    expect(late.phase).toBe('steady');
    expect(late.order[late.order.length - 1]).toBe('you');
  });
});

describe('a member who pulls off latches onto the last bot of the line, never through a rider (#3498)', () => {
  const at = (
    positions: Readonly<Record<string, number>>,
  ): Readonly<Record<string, { distanceM: number; speedMps: number }>> =>
    Object.fromEntries(
      Object.entries(positions).map(([id, distanceM]) => [id, { distanceM, speedMps: 8 }]),
    );

  it('is the rider on the last wheel, as it always was', () => {
    const order = ['b2', 'b3', 'you'];
    // The line at its real length (#3633): 2.4 m front wheel to front wheel.
    expect(latchWheelOf(order, at({ b2: 100, b3: 97.6, you: 95.2 }), 'you')).toBe('you');
    // 5 m of open road off the last bot is still their wheel: the rider's own band.
    expect(latchWheelOf(order, at({ b2: 100, b3: 97.6, you: 90.85 }), 'you')).toBe('you');
  });

  it('is the bot ahead of a rider up the road of it by more than the wheel band, not the rider', () => {
    const order = ['b2', 'b3', 'you'];
    // Up the road is front wheel to front wheel.
    expect(latchWheelOf(order, at({ b2: 100, b3: 97.6, you: 98.6 }), 'you')).toBe('you');
    expect(latchWheelOf(order, at({ b2: 100, b3: 97.6, you: 98.61 }), 'you')).toBe('b3');
  });

  it('is the last bot of the line that holds together: not a rider off its back, nor the sweep with them', () => {
    // b4 has gone back to sweep for a rider 9 m of open road behind the line, a wheel gap ahead of them.
    const order = ['b2', 'b3', 'b4', 'you'];
    expect(latchWheelOf(order, at({ b2: 100, b3: 97.6, b4: 89.25, you: 86.85 }), 'you')).toBe('b3');
    // 5.35 m of open road off b3: past the rider's band.
    expect(latchWheelOf(['b2', 'b3', 'you'], at({ b2: 100, b3: 97.6, you: 90.5 }), 'you')).toBe(
      'b3',
    );
  });

  it('is the last of the order where no rider is in the line', () => {
    expect(latchWheelOf(['b2', 'b3'], at({ b2: 100, b3: 99.35 }), null)).toBe('b3');
    expect(latchWheelOf(['b2'], at({ b2: 100 }), 'you')).toBe('b2');
  });

  it('seats the member who latched behind that wheel: ahead of a rider who is not on it', () => {
    const line: readonly LineMember[] = [bot('b1'), bot('b2'), bot('b3'), RIDER];
    const state: RotationState = {
      ...startRotation({ line, seed: 1, atMs: 0 }),
      phase: 'latching',
      order: ['b2', 'b3', 'you'],
      aside: 'b1',
      nextWindowAtMs: 0,
    };
    // The rider 9 m off the back; b1 drifting back is on b3's wheel.
    const view = viewOf(state, 0, {
      members: at({ b2: 100, b3: 97.6, b1: 95.2, you: 84.1 }),
    });
    const step = stepRotation(state, view);
    expect(step.state.phase).toBe('steady');
    expect(step.state.order).toEqual(['b2', 'b3', 'b1', 'you']);
    // On the rider's wheel: behind them, as it always was.
    const behind = stepRotation(state, {
      ...view,
      members: at({ b2: 100, b3: 97.6, you: 95.2, b1: 92.8 }),
    });
    expect(behind.state.order).toEqual(['b2', 'b3', 'you', 'b1']);
  });
});

describe('a latching member is asked to close up, and the line does not freeze', () => {
  it('a latching bot is asked for more than the line speed, an easing one for less', () => {
    const { windows } = rideLine({ line: FIVE_BOTS, seed: 2, seconds: 60 });
    const latching = windows.find((window) => window.phase === 'latching') as LineWindow;
    const group = latching.view.groupSpeedMps;
    expect(latching.demands['b1']).toBeCloseTo(group * (1 + ROTATION_CATCH_UP_SHARE), 9);
    const easing = windows.find((window) => window.roles['b1'] === 'drifting-back') as LineWindow;
    expect(easing.demands['b1']).toBeCloseTo(group * (1 - ROTATION_EASE_SHARE), 9);
  });

  it.each([30, 40, 45])('bots riding what they are asked keep rotating at %i km/h', (kmh) => {
    const { windows } = rideLine({
      line: FIVE_BOTS,
      seed: 3,
      seconds: 600,
      groupSpeed: () => kmh / 3.6,
    });
    expect(changes(windows).length).toBeGreaterThanOrEqual(10);
    const latched = windows.filter((window) => window.phase === 'latching').length;
    expect(latched).toBeLessThan(windows.length / 4);
  });

  it('a rider aside, who cannot be asked to close up, is on the wheel inside the wider band', () => {
    const line = [RIDER, bot('b1'), bot('b2'), bot('b3')];
    const { windows } = rideLine({ line, seed: 1, seconds: 60, rider: { signalAfterMs: 5_000 } });
    const at = windows.findIndex((window) => window.phase === 'latching');
    const latching = rideLine({
      line,
      seed: 1,
      seconds: at + 1,
      rider: { signalAfterMs: 5_000 },
    }).state;
    expect(latching.aside).toBe('you');
    const view = viewOf(latching, (at + 1) * ROTATION_WINDOW_MS);
    const lastM = view.members['b3']?.distanceM as number;
    const back = (metres: number): RotationView => ({
      ...view,
      members: {
        ...view.members,
        you: { distanceM: lastM - GROUP_BIKE_LENGTH_METRES - metres, speedMps: 8 },
      },
    });
    expect(stepRotation(latching, back(ROTATION_RIDER_WHEEL_BAND_METRES + 0.5)).state.phase).toBe(
      'latching',
    );
    expect(stepRotation(latching, back(ROTATION_RIDER_WHEEL_BAND_METRES - 0.5)).state.phase).toBe(
      'steady',
    );
  });
});

describe('waiting and regrouping: declared here, moved by #3301, held by this step', () => {
  it.each(['waiting', 'regrouping'] as const)('%s holds', (phase) => {
    const steady = stepRotation(
      startRotation({ line: FIVE_BOTS, seed: 1, atMs: 0 }),
      viewOf(startRotation({ line: FIVE_BOTS, seed: 1, atMs: 0 }), 0),
    ).state;
    const held: RotationState = { ...steady, phase };
    const step = stepRotation(held, viewOf(held, 60_000, { riderSignal: true }));
    expect(step.state.phase).toBe(phase);
    expect(step.state.order).toEqual(steady.order);
    expect(step.roles['b1']).toBe('on-front');
  });
});

describe('an unknown phase or role is a compile error, and refused at run time', () => {
  it('a phase from outside the list throws, never defaults', () => {
    const start = startRotation({ line: FIVE_BOTS, seed: 1, atMs: 0 });
    const odd = { ...start, phase: 'dropped' as LinePhase };
    expect(codeOf(() => stepRotation(odd, viewOf(odd, 0)))).toBe('unknown-value');
  });

  it('a role from outside the list throws, never defaults', () => {
    expect(codeOf(() => isLineRole('abandoned' as RiderRole))).toBe('unknown-value');
    // @ts-expect-error -- 'abandoned' is no role.
    expect(codeOf(() => isLineRole('abandoned'))).toBe('unknown-value');
  });

  it('a dropped rider (#3420) is out of the line', () => {
    expect(isLineRole('dropped')).toBe(false);
  });

  it('every listed role and phase is handled', () => {
    expect(RIDER_ROLES.filter((role) => isLineRole(role))).toEqual([
      'on-front',
      'second-wheel',
      'in-line',
      'last-wheel',
      'drifting-back',
      'latching',
      'sitting-in',
    ]);
    expect(LINE_PHASES).toEqual([
      'forming',
      'steady',
      'changing',
      'latching',
      'waiting',
      'regrouping',
    ]);
  });
});

describe('a rider aside who does not come back is seated last (#3500)', () => {
  const line = [RIDER, bot('b1'), bot('b2')];
  const changing = (): RotationStep => {
    const start = startRotation({ line, seed: 1, atMs: 0 });
    const first = stepRotation(start, viewOf(start, 0));
    const held = stepRotation(first.state, viewOf(first.state, 400, { riderSignal: true }));
    return stepRotation(held.state, viewOf(held.state, ROTATION_WINDOW_MS));
  };

  /** The view at `atMs` with the rider `share` under the bots' speed: 4 % unless named. */
  const slower = (state: RotationState, atMs: number, share = 0.04): RotationView => {
    const view = viewOf(state, atMs);
    const you = view.members['you'] as MemberView;
    return {
      ...view,
      members: { ...view.members, you: { ...you, speedMps: you.speedMps * (1 - share) } },
    };
  };

  it('is seated 5 s after their grace where the front is not passing them: within 3 % of its speed (#3593)', () => {
    expect(ROTATION_RIDER_UNPASSED_MS).toBe(5_000);
    expect(ROTATION_RIDER_UNPASSED_SHARE).toBe(0.03);
    const began = changing();
    const from = (began.state.pull as RotationPull).fromMs;
    const due = from + ROTATION_RIDER_GRACE_MS + ROTATION_RIDER_UNPASSED_MS;
    // At the front's own speed, just inside the time: still aside.
    const inside = stepRotation(began.state, viewOf(began.state, due - 1_000));
    expect(inside.state).toMatchObject({ phase: 'changing', aside: 'you' });
    // At it: counted off, last in the order, the new front on the front.
    const at = stepRotation(inside.state, viewOf(inside.state, due));
    expect(at.state).toMatchObject({ phase: 'steady', aside: null });
    expect(at.state.order).toEqual(['b1', 'b2', 'you']);
    // So is one 2 % under it, whom the come-past's margin would take half a minute to pass.
    const held = stepRotation(inside.state, slower(inside.state, due, 0.02));
    expect(held.state).toMatchObject({ phase: 'steady', aside: null });
    // 4 % under it, they are being passed, and are left to it.
    const passed = stepRotation(inside.state, slower(inside.state, due));
    expect(passed.state).toMatchObject({ phase: 'changing', aside: 'you' });
  });

  it('stays changing just inside the bound and is steady, the rider last, at it', () => {
    const began = changing();
    expect(began.state.phase).toBe('changing');
    expect(began.state.aside).toBe('you');
    const from = (began.state.pull as RotationPull).fromMs;
    // The rider is ahead of the last wheel throughout (the view's default), and
    // 4 % slower than the front: it is passing them, however slowly.
    const inside = stepRotation(
      began.state,
      slower(began.state, from + ROTATION_RIDER_CHANGE_MOST_MS - 1_000),
    );
    expect(inside.state.phase).toBe('changing');
    expect(inside.state.aside).toBe('you');
    const at = stepRotation(
      inside.state,
      slower(inside.state, from + ROTATION_RIDER_CHANGE_MOST_MS),
    );
    expect(at.state.phase).toBe('steady');
    expect(at.state.aside).toBeNull();
    expect(at.state.order).toEqual(['b1', 'b2', 'you']);
    expect(at.roles['you']).toBe('last-wheel');
  });
});

describe('deterministic, and decided per window, not per tick (ADR 0067 D-6)', () => {
  it('the same seed and inputs give identical output', () => {
    const one = rideLine({ line: SIX, seed: 21, seconds: 400, rider: { signalAfterMs: 20_000 } });
    const two = rideLine({ line: SIX, seed: 21, seconds: 400, rider: { signalAfterMs: 20_000 } });
    expect(two).toEqual(one);
    const other = rideLine({ line: SIX, seed: 22, seconds: 400, rider: { signalAfterMs: 20_000 } });
    expect(frontSpells(other.windows)).not.toEqual(frontSpells(one.windows));
  });

  it('twenty steps a window decide exactly what one step a window does', () => {
    const script = { line: SIX, seed: 21, seconds: 400, rider: { signalAfterMs: 20_000 } };
    const once = rideLine(script);
    const often = rideLine({ ...script, ticksPerWindow: 20 });
    expect(often.windows).toEqual(once.windows);
  });

  it('a step inside a window changes nothing, and a press there waits for the next window', () => {
    const line = [RIDER, bot('b1'), bot('b2')];
    const start = startRotation({ line, seed: 1, atMs: 0 });
    const first = stepRotation(start, viewOf(start, 0));
    expect(first.state.phase).toBe('steady');
    const inside = stepRotation(
      first.state,
      viewOf(first.state, 400, { riderSignal: true, groupSpeedMps: 3 }),
    );
    expect(inside.state.phase).toBe('steady');
    expect(inside.roles).toBe(first.roles);
    expect(inside.demands).toBe(first.demands);
    expect(inside.requests).toEqual([]);
    expect(inside.state.signalPending).toBe(true);
    const next = stepRotation(inside.state, viewOf(inside.state, ROTATION_WINDOW_MS));
    expect(next.state.phase).toBe('changing');
    expect(next.roles['you']).toBe('drifting-back');
    expect(next.state.signalPending).toBe(false);
  });

  it('a press made before the line is steady again waits for it', () => {
    const line = [bot('b1'), RIDER, bot('b2'), bot('b3')];
    const ride = rideLine({ line, seed: 1, seconds: 200 });
    const at = ride.windows.findIndex(
      (window) => window.phase === 'changing' && window.order[0] === 'you',
    );
    const changing = rideLine({ line, seed: 1, seconds: at + 1 }).state;
    expect(changing.phase).toBe('changing');
    const pressed = stepRotation(changing, {
      ...viewOf(changing, (at + 1) * ROTATION_WINDOW_MS),
      riderSignal: true,
    });
    expect(pressed.state.signalPending).toBe(true);
    // The old front latches on and the line is steady: the held press brings it round then.
    let state = pressed.state;
    const windows: LinePhase[] = [];
    for (let window = at + 2; window < at + 12 && state.aside !== 'you'; window += 1) {
      const view = viewOf(state, window * ROTATION_WINDOW_MS);
      const aside = state.aside;
      // The one aside on the last wheel of the line, a bike and a wheel gap behind it.
      const lastM = Math.min(
        ...Object.entries(view.members)
          .filter(([id]) => id !== aside)
          .map(([, member]) => member.distanceM),
      );
      const behind =
        aside === null
          ? view
          : {
              ...view,
              members: {
                ...view.members,
                [aside]: { distanceM: lastM - GROUP_LINE_SPACING_METRES, speedMps: 8 },
              },
            };
      state = stepRotation(state, behind).state;
      windows.push(state.phase);
    }
    expect(windows).toEqual(['latching', 'steady', 'changing']);
    expect(state.aside).toBe('you');
  });

  it('a step after a skipped stretch decides at once and keeps its windows a second apart', () => {
    const start = startRotation({ line: FIVE_BOTS, seed: 1, atMs: 0 });
    const first = stepRotation(start, viewOf(start, 0)).state;
    const late = stepRotation(first, viewOf(first, 7_500)).state;
    expect(late.decidedAtMs).toBe(7_500);
    expect(late.nextWindowAtMs).toBe(8_500);
    const regular = stepRotation(late, viewOf(late, 8_500)).state;
    expect(regular.nextWindowAtMs).toBe(9_500);
  });
});

describe('a line and a view are refused unless they are a ride’s', () => {
  it.each<[string, readonly LineMember[]]>([
    ['one member', [bot('b1')]],
    ['nine members', Array.from({ length: 9 }, (_, at) => bot(`b${String(at)}`))],
    ['a name twice', [bot('b1'), bot('b1')]],
    ['an empty name', [bot(''), bot('b1')]],
    ['two riders', [RIDER, { id: 'me', kind: 'rider' }, bot('b1')]],
    ['a bot of no power', [bot('b1', 0), bot('b2')]],
    [
      'a bot of no W′',
      [
        {
          id: 'b1',
          kind: 'bot',
          capacity: { cpWatts: 200, wPrimeJoules: 0, peakWatts: 300, floorWatts: 100 },
        },
        bot('b2'),
      ],
    ],
  ])('a line with %s', (_, line) => {
    expect(codeOf(() => startRotation({ line, seed: 1, atMs: 0 }))).toBe('line-invalid');
  });

  it('a seed that is not whole, and a start that is not finite', () => {
    expect(codeOf(() => startRotation({ line: FIVE_BOTS, seed: 1.5, atMs: 0 }))).toBe(
      'seed-not-integer',
    );
    expect(codeOf(() => startRotation({ line: FIVE_BOTS, seed: 1, atMs: Number.NaN }))).toBe(
      'view-out-of-range',
    );
  });

  const state = startRotation({ line: [RIDER, bot('b1'), bot('b2')], seed: 1, atMs: 0 });
  const base = viewOf(state, 0);
  it.each<[string, Partial<RotationView>]>([
    ['a time that is not finite', { atMs: Number.POSITIVE_INFINITY }],
    ['a group speed below zero', { groupSpeedMps: -1 }],
    ['a group speed that is not a number', { groupSpeedMps: Number.NaN }],
    [
      'a member missing',
      { members: { you: { distanceM: 0, speedMps: 8 }, b1: { distanceM: 0, speedMps: 8 } } },
    ],
    [
      'an odometer that is not finite',
      { members: { ...base.members, b1: { distanceM: Number.NaN, speedMps: 8 } } },
    ],
    ['a speed below zero', { members: { ...base.members, you: { distanceM: 0, speedMps: -1 } } }],
    ['a bot with no reserve', { energy: { b1: { wbalJoules: 1, exhausted: false } } }],
    [
      'a reserve over W′',
      { energy: { ...base.energy, b2: { wbalJoules: 18_001, exhausted: false } } },
    ],
    [
      'a reserve below zero',
      { energy: { ...base.energy, b2: { wbalJoules: -1, exhausted: false } } },
    ],
    ['a climb behind', { climbAheadM: -1 }],
    ['a bend of no radius', { bendRadiusM: 0 }],
  ])('a view with %s', (_, change) => {
    expect(codeOf(() => stepRotation(state, { ...base, ...change }))).toBe('view-out-of-range');
  });

  it('a view before the last decision', () => {
    const decided = stepRotation(state, viewOf(state, 5_000)).state;
    expect(codeOf(() => stepRotation(decided, viewOf(decided, 4_999)))).toBe(
      'instant-out-of-order',
    );
    expect(codeOf(() => stepRotation(decided, viewOf(decided, 5_000)))).toBeUndefined();
  });
});

describe('platform-free, and only + − × ÷ min max sqrt (ADR 0067 D-5.2)', () => {
  it.each([
    ['rotation.ts', rotationSource],
    ['roles.ts', rolesSource],
  ])('%s reads no clock, draws no random number and calls no other Math', (_, source) => {
    const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    expect(code.length).toBeGreaterThan(500);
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
    expect(maths.every((name) => name === 'min' || name === 'max' || name === 'sqrt')).toBe(true);
  });
});

describe("a rider's pull of the line's own — #3425", () => {
  /** The walkthrough's line: three bots and the rider on the last wheel, as `fixtures/rotation-main.ts` rode it. */
  const LINE_OF_FOUR: readonly LineMember[] = [
    bot('b1', 240),
    bot('b2', 260),
    bot('b3', 250),
    RIDER,
  ];
  /** The three scripts `fixtures/rotation-main.ts` was generated with, on `main`. */
  const SCRIPTS = {
    pressed: { line: LINE_OF_FOUR, seed: 3425, seconds: 400, rider: { signalAfterMs: 30_000 } },
    faded: {
      line: LINE_OF_FOUR,
      seed: 77,
      seconds: 400,
      rider: { fade: { afterMs: 32_000, underMps: 1 } },
    },
    sitting: { line: LINE_OF_FOUR, seed: 5, seconds: 300, rider: { sittingInFromMs: 120_000 } },
  } as const;

  /** A ride's windows as the fixture logs them: an entry each time anything but the instant changed. */
  function logOf(windows: readonly LineWindow[]): readonly MainLogEntry[] {
    const log: MainLogEntry[] = [];
    let last = '';
    for (const window of windows) {
      const pull = window.step.state.pull;
      const requests = window.requests.map((request) => request.kind);
      const key = JSON.stringify({
        phase: window.phase,
        order: window.order,
        roles: window.roles,
        requests,
        pull,
      });
      if (key !== last) {
        log.push([
          window.atMs,
          window.phase,
          window.order.join('/'),
          window.roles.you as string,
          requests.join(','),
          pull === null ? null : `${pull.by}@${String(pull.fromMs)}-${String(pull.endsAtMs)}`,
        ]);
      }
      last = key;
    }
    return log;
  }

  it.each(Object.keys(SCRIPTS) as (keyof typeof SCRIPTS)[])(
    'absent, the %s ride is main’s, window for window',
    (name) => {
      const { windows } = rideLine(SCRIPTS[name]);
      expect(logOf(windows)).toStrictEqual(ROTATION_MAIN_LOGS[name]);
    },
  );

  it('absent, the line holds no field for it at all', () => {
    expect('riderPullMs' in startRotation({ line: LINE_OF_FOUR, seed: 1, atMs: 0 })).toBe(false);
  });

  it('a 15 s pull asks the rider to pull off 15 s after they reach the front, and changes no bot’s pull', () => {
    const short = rideLine({ ...SCRIPTS.faded, riderPullMs: 15_000 }).windows;
    const asked = short.filter((window) =>
      window.requests.some((request) => request.kind === 'pull-off-due'),
    );
    const reached = short.find((window) => window.roles.you === 'on-front');
    expect(reached).toBeDefined();
    expect(asked[0]?.atMs).toBe((reached?.atMs ?? Number.NaN) + 15_000);
    expect(reached?.step.state.pull?.endsAtMs).toBe((reached?.atMs ?? Number.NaN) + 15_000);
    // Up to the rider's first pull the two lines are one: only the rider's pull differs.
    const before = (windows: readonly LineWindow[]): readonly MainLogEntry[] =>
      logOf(windows.filter((window) => window.atMs < (reached?.atMs ?? 0)));
    expect(before(short)).toStrictEqual(before(rideLine(SCRIPTS.faded).windows));
  });

  it.each([
    ['not a number', Number.NaN],
    ['nought', 0],
    ['under a window', ROTATION_WINDOW_MS - 1],
    ['for ever', Number.POSITIVE_INFINITY],
  ])('refuses a pull that is %s', (_, riderPullMs) => {
    expect(codeOf(() => startRotation({ line: LINE_OF_FOUR, seed: 1, atMs: 0, riderPullMs }))).toBe(
      'view-out-of-range',
    );
    expect(
      codeOf(() =>
        startRotation({ line: LINE_OF_FOUR, seed: 1, atMs: 0, riderPullMs: ROTATION_WINDOW_MS }),
      ),
    ).toBeUndefined();
  });
});

describe('#3499: the surge read, for a rider on the front of a change still finishing', () => {
  const LINE: readonly LineMember[] = [bot('b1'), RIDER, bot('b2')];
  const SURGE_MPS = SCRIPT_GROUP_SPEED_MPS + ROTATION_FRONT_FOLLOW_MPS + 0.1;

  /** The rider on the front with `b1` aside in `phase`, the last wheel (b2) far ahead of `b1`. */
  function riderFrontOf(phase: 'changing' | 'latching'): RotationState {
    const first = stepRotation(
      startRotation({ line: LINE, seed: 1, atMs: 0 }),
      viewOf(startRotation({ line: LINE, seed: 1, atMs: 0 }), 0),
    ).state;
    return {
      ...first,
      phase,
      order: ['you', 'b2'],
      aside: 'b1',
      pull: {
        ...(first.pull as NonNullable<RotationState['pull']>),
        by: 'you',
        surgingSinceMs: null,
      },
    };
  }

  /** `state` stepped at its next window, the rider over the group's speed and `b1` still 20 m back. */
  function surgingStep(state: RotationState): RotationState {
    const view = viewOf(state, state.nextWindowAtMs);
    return stepRotation(state, {
      ...view,
      members: {
        you: { distanceM: 0, speedMps: SURGE_MPS },
        b2: { distanceM: -0.5, speedMps: SCRIPT_GROUP_SPEED_MPS },
        b1: { distanceM: -20, speedMps: SCRIPT_GROUP_SPEED_MPS },
      },
    }).state;
  }

  it('the rider is a surge only once over the group for the dwell, not on the first window', () => {
    let state = surgingStep(riderFrontOf('changing'));
    const since = state.pull?.surgingSinceMs as number;
    expect(since).toBe(state.decidedAtMs);
    expect(riderSurging(state, since)).toBe(false);
    expect(riderSurging(state, since + ROTATION_FADE_DWELL_MS - 1)).toBe(false);
    expect(riderSurging(state, since + ROTATION_FADE_DWELL_MS)).toBe(true);
    state = { ...state, pull: null };
    expect(riderSurging(state, since + ROTATION_FADE_DWELL_MS)).toBe(false);
  });

  it('a window in `latching` reads the rider’s surge as one in `changing` does', () => {
    const changing = surgingStep(riderFrontOf('changing'));
    const latching = surgingStep(riderFrontOf('latching'));
    expect(latching.phase).toBe('latching');
    expect(latching.pull?.surgingSinceMs).toBe(latching.decidedAtMs);
    expect(changing.pull?.surgingSinceMs).toBe(changing.decidedAtMs);
  });
});

describe('#3498: a surge is a jump in power, and a steady effort is followed (the owner’s ruling of 2026-11-30)', () => {
  const LINE: readonly LineMember[] = [RIDER, bot('b1'), bot('b2')];
  const OVER_MPS = SCRIPT_GROUP_SPEED_MPS + ROTATION_FRONT_FOLLOW_MPS + 0.1;

  /** The rider on the front from the first window, `windows` windows of `speed` and `watts`. */
  function front(
    windows: number,
    speed: (window: number) => number,
    watts: (window: number) => number | null,
  ): RotationState {
    let state = startRotation({ line: LINE, seed: 1, atMs: 0 });
    for (let window = 0; window < windows; window += 1) {
      const view = viewOf(state, window * ROTATION_WINDOW_MS);
      state = stepRotation(state, {
        ...view,
        members: {
          ...view.members,
          you: { distanceM: 0, speedMps: speed(window) },
        },
        riderPowerWatts: watts(window),
      }).state;
    }
    return state;
  }
  const surgingAt = (state: RotationState): boolean =>
    riderSurging(state, state.decidedAtMs as number);

  it('follows a rider at a steady 200 W over the group’s speed: no jump over their own average', () => {
    const steady = front(
      20,
      () => OVER_MPS,
      () => 200,
    );
    expect(steady.pull?.by).toBe('you');
    expect(steady.pull?.surgingSinceMs).toBeNull();
    expect(surgingAt(steady)).toBe(false);
    expect(steady.riderPowerMeanWatts).toBeCloseTo(200, 9);
  });

  it('does not follow a real jump: a fifth over their average, over the band, for the dwell', () => {
    expect(ROTATION_SURGE_JUMP_SHARE).toBe(0.2);
    expect(ROTATION_SURGE_MEAN_MS).toBe(30_000);
    const jumped = front(
      16,
      (window) => (window < 10 ? SCRIPT_GROUP_SPEED_MPS : OVER_MPS),
      (window) => (window < 10 ? 150 : 300),
    );
    expect(jumped.pull?.surgingSinceMs).toBe(10 * ROTATION_WINDOW_MS);
    expect(surgingAt(jumped)).toBe(true);
    // Under a fifth over the average it is no jump.
    const small = front(
      16,
      (window) => (window < 10 ? SCRIPT_GROUP_SPEED_MPS : OVER_MPS),
      (window) => (window < 10 ? 150 : 175),
    );
    expect(small.pull?.surgingSinceMs).toBeNull();
  });

  it('holds a surge past the dwell while the rider is over the band, as their average catches up', () => {
    const held = front(
      45,
      (window) => (window < 10 ? SCRIPT_GROUP_SPEED_MPS : OVER_MPS),
      (window) => (window < 10 ? 150 : 300),
    );
    // Their average is now within a fifth of what they ride: still a surge.
    expect(300).toBeLessThan(
      (held.riderPowerMeanWatts as number) * (1 + ROTATION_SURGE_JUMP_SHARE),
    );
    expect(surgingAt(held)).toBe(true);
  });

  it('is not a surge for a second’s spike: the jump must hold through the dwell', () => {
    const spike = front(
      16,
      (window) => (window < 10 ? SCRIPT_GROUP_SPEED_MPS : OVER_MPS),
      (window) => (window === 10 ? 300 : 150),
    );
    expect(spike.pull?.surgingSinceMs).toBeNull();
    expect(surgingAt(spike)).toBe(false);
  });

  it('reads speed alone with no power reading, as #3499 had it', () => {
    const unread = front(
      10,
      () => OVER_MPS,
      () => null,
    );
    expect(unread.riderPowerMeanWatts).toBeUndefined();
    expect(surgingAt(unread)).toBe(true);
  });

  // The rider's power is a public input of this package, read from a sensor:
  // one bad reading taken into the mean would hold it there for the ride.
  it.each([
    ['not a number', Number.NaN],
    ['infinite', Number.POSITIVE_INFINITY],
    ['negative', -5],
  ])(
    'takes a reading that is %s as no reading: the mean is unchanged and a later jump is a surge',
    (_, bad) => {
      const speed = (window: number): number => (window < 13 ? SCRIPT_GROUP_SPEED_MPS : OVER_MPS);
      const power = (window: number): number => (window < 10 ? 150 : window < 13 ? bad : 300);
      const after = front(13, speed, power);
      expect(after.riderPowerMeanWatts).toBe(150);
      const jumped = front(19, speed, power);
      expect(jumped.pull?.surgingSinceMs).toBe(13 * ROTATION_WINDOW_MS);
      expect(surgingAt(jumped)).toBe(true);
    },
  );
});

describe('#3498: a rider who takes the front in a change has their pull from then', () => {
  const LINE: readonly LineMember[] = [bot('b1'), RIDER, bot('b2')];

  it.each(['changing', 'latching'] as const)(
    'in `%s`, their pull starts at the window they have the front',
    (phase) => {
      const first = stepRotation(
        startRotation({ line: LINE, seed: 1, atMs: 0 }),
        viewOf(startRotation({ line: LINE, seed: 1, atMs: 0 }), 0),
      ).state;
      // The rider rode past b2, the new front, while b1 drifts back: the seat followed the road.
      const state: RotationState = {
        ...first,
        phase,
        order: ['you', 'b2'],
        aside: 'b1',
        pull: { ...(first.pull as RotationPull), by: 'b2', fromMs: 0 },
      };
      const atMs = state.nextWindowAtMs;
      const view = viewOf(state, atMs);
      const next = stepRotation(state, {
        ...view,
        members: {
          you: { distanceM: 0, speedMps: SCRIPT_GROUP_SPEED_MPS },
          b2: { distanceM: -0.5, speedMps: SCRIPT_GROUP_SPEED_MPS },
          b1: { distanceM: -20, speedMps: SCRIPT_GROUP_SPEED_MPS },
        },
      }).state;
      expect(next.pull).toMatchObject({ by: 'you', fromMs: atMs, asked: 0 });
      expect(next.pull?.endsAtMs).toBe(atMs + ROTATION_RIDER_PULL_MS);
    },
  );
});

describe('#3498: the member who comes through is marked coming past the rider until it is', () => {
  const LINE: readonly LineMember[] = [RIDER, bot('b1'), bot('b2')];

  it('marks the pull `coming-through` starts, and clears it once the member is up the road of the rider', () => {
    const first = stepRotation(
      startRotation({ line: LINE, seed: 1, atMs: 0 }),
      viewOf(startRotation({ line: LINE, seed: 1, atMs: 0 }), 0),
    ).state;
    // Asked twice, and the next rider's time is up.
    const overstayed: RotationState = {
      ...first,
      pull: { ...(first.pull as RotationPull), by: 'you', fromMs: 0, endsAtMs: 0, asked: 2 },
      nextWindowAtMs: ROTATION_RIDER_GRACE_MS + ROTATION_RIDER_THROUGH_MS,
    };
    const through = stepRotation(overstayed, viewOf(overstayed, overstayed.nextWindowAtMs));
    expect(through.requests).toEqual([{ kind: 'coming-through' }]);
    expect(through.state.order.slice(0, 2)).toEqual(['b1', 'you']);
    expect(through.state.pull).toMatchObject({ by: 'b1', comingPast: 'you' });
    // Still behind the rider: still coming past.
    const behind = stepRotation(through.state, viewOf(through.state, through.state.nextWindowAtMs));
    expect(behind.state.pull?.comingPast).toBe('you');
    // Up the road of them: past, and the mark is gone.
    const view = viewOf(behind.state, behind.state.nextWindowAtMs);
    const past = stepRotation(behind.state, {
      ...view,
      members: { ...view.members, b1: { distanceM: 0.3, speedMps: SCRIPT_GROUP_SPEED_MPS } },
    });
    expect(past.state.pull?.by).toBe('b1');
    expect(past.state.pull).not.toHaveProperty('comingPast');
  });
});

describe('#3631: the rider changes their pull’s length while they ride', () => {
  /** The rider on the front from the first window, who never presses and holds the group's speed. */
  const FRONT: readonly LineMember[] = [RIDER, bot('b1'), bot('b2')];
  /** Every request of a ride, with its window. */
  const asksOf = (windows: readonly LineWindow[]): [number, string][] =>
    windows.flatMap((window) =>
      window.requests.map((request): [number, string] => [window.atMs, request.kind]),
    );
  /** A ride of `FRONT` with the rider's choice at each instant. */
  const chosen = (
    chosenPullMs: (atMs: number) => number | undefined,
    seconds = 120,
  ): readonly LineWindow[] => rideLine({ line: FRONT, seed: 1, seconds, chosenPullMs }).windows;
  const GRACE = ROTATION_RIDER_GRACE_MS;
  const THROUGH = ROTATION_RIDER_GRACE_MS + ROTATION_RIDER_THROUGH_MS;

  it('the length the line has, handed at every window, changes nothing at all', () => {
    const plain = rideLine({ line: SIX, seed: 7, seconds: 300, rider: { signalAfterMs: 31_000 } });
    const handed = rideLine({
      line: SIX,
      seed: 7,
      seconds: 300,
      rider: { signalAfterMs: 31_000 },
      chosenPullMs: () => ROTATION_RIDER_PULL_MS,
    });
    expect(handed.windows.map((window) => window.step)).toStrictEqual(
      plain.windows.map((window) => window.step),
    );
    expect('riderPullMs' in handed.state).toBe(false);
  });

  it('a longer pull chosen before the turn: the ask, its repeat and the come-through are from the new end', () => {
    const windows = chosen(() => 60_000);
    expect(windows[1]?.step.state.pull).toMatchObject({ by: 'you', fromMs: 0, endsAtMs: 60_000 });
    expect(asksOf(windows).slice(0, 3)).toEqual([
      [60_000, 'pull-off-due'],
      [60_000 + GRACE, 'pull-off-repeat'],
      [60_000 + THROUGH, 'coming-through'],
    ]);
  });

  it('lengthened during the pull: its end moves, and so do the ask, the grace and the come-through', () => {
    const windows = chosen((atMs) => (atMs >= 20_000 ? 50_000 : undefined));
    expect(windowAt(windows, 19_000).step.state.pull?.endsAtMs).toBe(ROTATION_RIDER_PULL_MS);
    expect(windowAt(windows, 20_000).step.state.pull).toMatchObject({
      by: 'you',
      fromMs: 0,
      endsAtMs: 50_000,
      asked: 0,
    });
    expect(asksOf(windows).slice(0, 3)).toEqual([
      [50_000, 'pull-off-due'],
      [50_000 + GRACE, 'pull-off-repeat'],
      [50_000 + THROUGH, 'coming-through'],
    ]);
  });

  it('shortened during the pull to an end still to come: asked there', () => {
    const windows = chosen((atMs) => (atMs >= 5_000 ? 20_000 : undefined));
    expect(windowAt(windows, 5_000).step.state.pull?.endsAtMs).toBe(20_000);
    expect(asksOf(windows).slice(0, 3)).toEqual([
      [20_000, 'pull-off-due'],
      [20_000 + GRACE, 'pull-off-repeat'],
      [20_000 + THROUGH, 'coming-through'],
    ]);
  });

  it('shortened to an end already past: the pull ends now, and the grace and the come-through are counted from now', () => {
    // 25 s into a 30 s pull, the rider chooses 10 s.
    const windows = chosen((atMs) => (atMs >= 25_000 ? 10_000 : undefined));
    expect(windowAt(windows, 25_000).step.state.pull).toMatchObject({ endsAtMs: 25_000, asked: 1 });
    // Not 26 s and 27 s, which an end at 10 s would have made the repeat and the hand-over.
    expect(asksOf(windows).slice(0, 3)).toEqual([
      [25_000, 'pull-off-due'],
      [25_000 + GRACE, 'pull-off-repeat'],
      [25_000 + THROUGH, 'coming-through'],
    ]);
  });

  it('lengthened after the ask: asked afresh at the new end, and not brought round at the old one', () => {
    // Asked at 30 s; at 35 s the rider chooses 60 s.
    const windows = chosen((atMs) => (atMs >= 35_000 ? 60_000 : undefined));
    expect(windowAt(windows, 34_000).step.state.pull?.asked).toBe(1);
    expect(windowAt(windows, 35_000).step.state.pull).toMatchObject({ endsAtMs: 60_000, asked: 0 });
    expect(asksOf(windows).slice(0, 4)).toEqual([
      [ROTATION_RIDER_PULL_MS, 'pull-off-due'],
      [60_000, 'pull-off-due'],
      [60_000 + GRACE, 'pull-off-repeat'],
      [60_000 + THROUGH, 'coming-through'],
    ]);
    // Still on the front where the old come-through would have been.
    expect(windowAt(windows, ROTATION_RIDER_PULL_MS + THROUGH).order[0]).toBe('you');
  });

  it('shortened after the ask: the pull is over already, and its asks run on as they were', () => {
    const windows = chosen((atMs) => (atMs >= 35_000 ? 10_000 : undefined));
    expect(windowAt(windows, 35_000).step.state.pull).toMatchObject({ endsAtMs: 30_000, asked: 1 });
    expect(asksOf(windows).slice(0, 3)).toEqual([
      [ROTATION_RIDER_PULL_MS, 'pull-off-due'],
      [ROTATION_RIDER_PULL_MS + GRACE, 'pull-off-repeat'],
      [ROTATION_RIDER_PULL_MS + THROUGH, 'coming-through'],
    ]);
    // And the choice is the line's from the rider's next pull.
    expect(windows.at(-1)?.step.state.riderPullMs).toBe(10_000);
  });

  it('chosen while on a wheel: from the next pull, and no bot’s pull is changed', () => {
    const script = { line: SIX, seed: 7, seconds: 400 } as const;
    const plain = rideLine(script).windows;
    const windows = rideLine({
      ...script,
      chosenPullMs: (atMs) => (atMs >= 10_000 ? 50_000 : undefined),
    }).windows;
    const turn = windows.find((window) => window.order[0] === 'you') as LineWindow;
    // Their turn comes when it did, and every window before it is the plain ride's but for the field.
    expect(turn.atMs).toBe(plain.find((window) => window.order[0] === 'you')?.atMs);
    const before = windows.findIndex((window) => window === turn);
    for (let at = 0; at < before; at += 1) {
      const { riderPullMs, ...state } = (windows[at] as LineWindow).step.state;
      expect(riderPullMs).toBe(at >= 10 ? 50_000 : undefined);
      expect(state).toStrictEqual((plain[at] as LineWindow).step.state);
    }
    // The rider's pull is the length chosen.
    const pull = turn.step.state.pull as RotationPull;
    expect(pull.by).toBe('you');
    expect(pull.endsAtMs - pull.fromMs).toBe(50_000);
    // Every bot's pull, in the order they took the front, is the length the plain ride drew.
    const botPulls = (ridden: readonly LineWindow[]): number[] => {
      const lengths: number[] = [];
      let last: RotationPull | null = null;
      for (const window of ridden) {
        const now = window.step.state.pull;
        if (now !== null && now.by !== 'you' && now.fromMs !== last?.fromMs) {
          lengths.push(now.endsAtMs - now.fromMs);
        }
        last = now;
      }
      return lengths;
    };
    const drawn = botPulls(windows);
    expect(drawn.length).toBeGreaterThanOrEqual(4);
    expect(drawn).toStrictEqual(botPulls(plain).slice(0, drawn.length));
  });

  it('a press still brings the rider round at once, whatever length they chose', () => {
    const windows = rideLine({
      line: FRONT,
      seed: 1,
      seconds: 60,
      rider: { signalAfterMs: 12_000 },
      chosenPullMs: () => 120_000,
    }).windows;
    expect(windowAt(windows, 12_000).phase).toBe('changing');
    expect(windowAt(windows, 12_000).order[0]).toBe('b1');
    expect(asksOf(windows)).toEqual([]);
  });

  it.each([
    ['not a number', Number.NaN],
    ['infinite', Number.POSITIVE_INFINITY],
    ['shorter than a window', ROTATION_WINDOW_MS - 1],
    ['below nought', -30_000],
  ])('refuses a chosen pull that is %s, inside a window too', (_, riderPullMs) => {
    const state = startRotation({ line: FRONT, seed: 1, atMs: 0 });
    expect(codeOf(() => stepRotation(state, viewOf(state, 0, { riderPullMs })))).toBe(
      'view-out-of-range',
    );
    const stepped = stepRotation(state, viewOf(state, 0)).state;
    expect(codeOf(() => stepRotation(stepped, viewOf(stepped, 500, { riderPullMs })))).toBe(
      'view-out-of-range',
    );
    expect(
      codeOf(() => stepRotation(state, viewOf(state, 0, { riderPullMs: ROTATION_WINDOW_MS }))),
    ).toBeUndefined();
  });

  it('a choice made inside a window is taken at the next one, and decides nothing before it', () => {
    const state = startRotation({ line: FRONT, seed: 1, atMs: 0 });
    const first = stepRotation(state, viewOf(state, 0)).state;
    const inside = stepRotation(first, viewOf(first, 400, { riderPullMs: 60_000 }));
    expect(inside.state).toBe(first);
    const next = stepRotation(inside.state, viewOf(first, 1_000, { riderPullMs: 60_000 }));
    expect(next.state.riderPullMs).toBe(60_000);
    expect(next.state.pull?.endsAtMs).toBe(60_000);
  });
});
