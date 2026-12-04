// SPDX-License-Identifier: Apache-2.0

/**
 * #3655: how many riders pull before the rider does, and about how long they
 * take. Whole lines come from `line-testing.ts`, so the rotation's own state
 * is what is read.
 */

import { describe, expect, it } from 'vitest';

import type { BotCapacity, BotEnergy } from '../lap-race/wbal';
import { rideLine, type LineWindow } from './line-testing';
import {
  botPullPlannedMs,
  ROTATION_BOT_PULL_MS,
  ROTATION_PULL_VARIATION,
  ROTATION_WINDOW_MS,
  type LineMember,
  type RotationState,
} from './rotation';
import { riderTurnAhead, type TurnAhead } from './turn-ahead';
import turnAheadSource from './turn-ahead.ts?raw';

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

/** Five bots of one strength ahead of the rider, and one behind: every planned pull is 30 s. */
const SEVEN: readonly LineMember[] = [
  bot('b1'),
  bot('b2'),
  bot('b3'),
  bot('b4'),
  bot('b5'),
  RIDER,
  bot('b6'),
];

const CLEAN = { signalAfterMs: 31_000 };

/** The answer at each window of a ride, read as the HUD reads it: after the window's decision. */
function aheadOver(
  windows: readonly LineWindow[],
  sittingIn = false,
): readonly (TurnAhead | null)[] {
  return windows.map((window) =>
    riderTurnAhead(window.step.state, { atMs: window.atMs, sittingIn }),
  );
}

describe('the pulls ahead of the rider, counted and added up — #3655', () => {
  const { windows } = rideLine({ line: SEVEN, seed: 7, seconds: 400, rider: CLEAN });
  const ahead = aheadOver(windows);

  it('counts the members ahead of the rider in the line’s order', () => {
    windows.forEach((window, at) => {
      const seat = window.order.indexOf('you');
      if (seat > 0) expect(ahead[at]?.riders).toBe(seat);
    });
    expect(ahead[0]?.riders).toBe(5);
  });

  it('before any pull runs, it is every planned pull ahead: five bots of one strength, 150 s', () => {
    const forming = windows.find((window) => window.step.state.pull === null);
    // A line that closes up at once has its first pull from the first window: read the start.
    const state: RotationState = { ...(windows[0] as LineWindow).step.state, pull: null };
    expect(forming === undefined || forming.phase === 'forming').toBe(true);
    expect(riderTurnAhead(state, { atMs: 0, sittingIn: false })).toEqual({
      riders: 5,
      ms: 5 * ROTATION_BOT_PULL_MS,
    });
  });

  it('is what is left of the pull running and the planned pulls after it', () => {
    const window = windows[10] as LineWindow;
    const { pull, order, line } = window.step.state;
    expect(pull?.by).toBe(order[0]);
    const left = (pull?.endsAtMs as number) - window.atMs;
    expect(left).toBeGreaterThan(0);
    const planned = order
      .slice(1, order.indexOf('you'))
      .reduce((sum, id) => sum + botPullPlannedMs(line, id), 0);
    expect(planned).toBe(4 * ROTATION_BOT_PULL_MS);
    expect(ahead[10]).toEqual({ riders: 5, ms: left + planned });
  });

  it('counts down a second a window while nothing changes, and never under nought', () => {
    let fell = 0;
    windows.forEach((window, at) => {
      const now = ahead[at];
      const before = ahead[at - 1];
      if (now === null || now === undefined) return;
      expect(now.ms).toBeGreaterThanOrEqual(0);
      if (before === null || before === undefined || before.riders !== now.riders) return;
      if ((windows[at - 1] as LineWindow).step.state.pull !== window.step.state.pull) return;
      const left = (window.step.state.pull?.endsAtMs as number) - window.atMs;
      if (left <= 0) return;
      expect(before.ms - now.ms).toBeCloseTo(ROTATION_WINDOW_MS, 6);
      fell += 1;
    });
    expect(fell).toBeGreaterThan(100);
  });

  it('is within a pull’s variation of when the rider’s turn really came', () => {
    const turn = windows.find((window) => window.order[0] === 'you') as LineWindow;
    // Five pulls, each drawn within ±10 % of the 30 s planned, and a window each to change.
    const most = 5 * ROTATION_BOT_PULL_MS * ROTATION_PULL_VARIATION + 5 * ROTATION_WINDOW_MS;
    expect(Math.abs(turn.atMs - (ahead[0]?.ms as number))).toBeLessThanOrEqual(most);
    // And the nearer the turn, the nearer the estimate: with one rider ahead it is the pull's own end.
    const next = windows.findIndex((window) => window.order.indexOf('you') === 1);
    const atNext = windows[next] as LineWindow;
    expect(ahead[next]).toEqual({
      riders: 1,
      ms: (atNext.step.state.pull?.endsAtMs as number) - atNext.atMs,
    });
    expect(Math.abs(turn.atMs - atNext.atMs - (ahead[next]?.ms as number))).toBeLessThanOrEqual(
      ROTATION_WINDOW_MS,
    );
  });

  it('on the front there is no reading: the turn is now', () => {
    const fronts = windows.flatMap((window, at) => (window.order[0] === 'you' ? [ahead[at]] : []));
    expect(fronts.length).toBeGreaterThan(20);
    expect(fronts.every((each) => each === null)).toBe(true);
  });

  it('a rider who has pulled off is going to the back: every member of the line is ahead', () => {
    const at = windows.findIndex((window) => window.step.state.aside === 'you');
    const window = windows[at] as LineWindow;
    expect(window.order).not.toContain('you');
    expect(ahead[at]?.riders).toBe(6);
    const { pull, order, line } = window.step.state;
    const left = Math.max(0, (pull?.endsAtMs as number) - window.atMs);
    const planned = order.slice(1).reduce((sum, id) => sum + botPullPlannedMs(line, id), 0);
    expect(ahead[at]?.ms).toBe(left + planned);
  });
});

describe('a bot pulling off early, a rider sitting in, and a pause — #3655', () => {
  it('a tired bot pulls off early, and the estimate falls by what was left of its pull', () => {
    // b1 is tired from 8 s in: under a quarter of its W′.
    const energy = (id: string, atMs: number): BotEnergy =>
      id === 'b1' && atMs >= 8_000
        ? { wbalJoules: 2_000, exhausted: false }
        : { wbalJoules: 18_000, exhausted: false };
    const { windows } = rideLine({ line: SEVEN, seed: 7, seconds: 60, rider: CLEAN, energy });
    const ahead = aheadOver(windows);
    const at = windows.findIndex((window) => window.order[0] !== 'b1');
    const early = windows[at] as LineWindow;
    const before = windows[at - 1] as LineWindow;
    // It pulled off with most of its pull still to run.
    const left = (before.step.state.pull?.endsAtMs as number) - before.atMs;
    expect(early.atMs).toBe(8_000);
    expect(left).toBeGreaterThan(15_000);
    expect(ahead[at - 1]?.riders).toBe(5);
    expect(ahead[at]?.riders).toBe(4);
    // What was left of b1's pull is gone from the answer; the new front's pull is as it was drawn.
    const drop = (ahead[at - 1]?.ms as number) - (ahead[at]?.ms as number);
    expect(drop).toBeGreaterThan(left - ROTATION_BOT_PULL_MS * ROTATION_PULL_VARIATION);
    expect(ahead[at]?.ms).toBe(
      (early.step.state.pull?.endsAtMs as number) - early.atMs + 3 * ROTATION_BOT_PULL_MS,
    );
  });

  it('a bot with half its reserve is planned a shorter pull, when its reserve is read', () => {
    const { windows } = rideLine({ line: SEVEN, seed: 7, seconds: 5, rider: CLEAN });
    const window = windows[2] as LineWindow;
    const full = riderTurnAhead(window.step.state, { atMs: window.atMs, sittingIn: false });
    const spent = riderTurnAhead(window.step.state, {
      atMs: window.atMs,
      sittingIn: false,
      energy: { b3: { wbalJoules: 9_000, exhausted: false } },
    });
    // Half a reserve is three quarters of the pull: 7.5 s less.
    expect((full?.ms as number) - (spent?.ms as number)).toBeCloseTo(7_500, 6);
    // The front's own pull is running: its end is fixed, whatever its reserve is now.
    const front = riderTurnAhead(window.step.state, {
      atMs: window.atMs,
      sittingIn: false,
      energy: { b1: { wbalJoules: 9_000, exhausted: false } },
    });
    expect(front).toEqual(full);
  });

  it('a bot that is tired already pulls off in its first window: its pull counts for nothing', () => {
    const { windows } = rideLine({ line: SEVEN, seed: 7, seconds: 5, rider: CLEAN });
    const window = windows[2] as LineWindow;
    const view = { atMs: window.atMs, sittingIn: false };
    const full = riderTurnAhead(window.step.state, view);
    // b3, to come: under a quarter of its 18 kJ, and exhausted with more than that left.
    for (const energy of [
      { wbalJoules: 0.2 * 18_000, exhausted: false },
      { wbalJoules: 9_000, exhausted: true },
    ]) {
      const tired = riderTurnAhead(window.step.state, { ...view, energy: { b3: energy } });
      expect(tired?.riders).toBe(5);
      expect((full?.ms as number) - (tired?.ms as number)).toBeCloseTo(ROTATION_BOT_PULL_MS, 6);
    }
    // At the threshold itself it is not tired, and is planned from its reserve.
    const at = riderTurnAhead(window.step.state, {
      ...view,
      energy: { b3: { wbalJoules: 0.25 * 18_000, exhausted: false } },
    });
    expect((full?.ms as number) - (at?.ms as number)).toBeCloseTo(
      ROTATION_BOT_PULL_MS * (1 - (0.5 + 0.5 * 0.25)),
      6,
    );
    // The front itself, tired: what is left of its pull is not waited for either.
    const left = (window.step.state.pull?.endsAtMs as number) - window.atMs;
    const front = riderTurnAhead(window.step.state, {
      ...view,
      energy: { b1: { wbalJoules: 1_000, exhausted: false } },
    });
    expect((full?.ms as number) - (front?.ms as number)).toBeCloseTo(left, 6);
  });

  it('a rider who sits in has no turn coming: no reading, wherever they are in the line', () => {
    const { windows } = rideLine({
      line: SEVEN,
      seed: 7,
      seconds: 200,
      rider: { sittingInFromMs: 0 },
    });
    expect(new Set(windows.map((window) => window.order.indexOf('you'))).size).toBeGreaterThan(2);
    expect(aheadOver(windows, true).every((each) => each === null)).toBe(true);
    // The same line read for a rider who does not sit in has one: it is the choice that hides it.
    expect(aheadOver(windows, false).some((each) => each !== null)).toBe(true);
  });

  it('a pause: with the clock stopped the answer does not move', () => {
    const { windows } = rideLine({ line: SEVEN, seed: 7, seconds: 20, rider: CLEAN });
    const window = windows[12] as LineWindow;
    const view = { atMs: window.atMs, sittingIn: false };
    const once = riderTurnAhead(window.step.state, view);
    expect(once).not.toBeNull();
    for (let frame = 0; frame < 5; frame += 1) {
      expect(riderTurnAhead(window.step.state, view)).toEqual(once);
    }
  });

  it('a line that waits past the pull’s end: the pull running has nothing left, never less', () => {
    const { windows } = rideLine({ line: SEVEN, seed: 7, seconds: 20, rider: CLEAN });
    const window = windows[12] as LineWindow;
    // The line is held, as no-drop holds it for the rider: its pull's end passes with no change.
    const waiting: RotationState = { ...window.step.state, phase: 'waiting' };
    const endsAtMs = waiting.pull?.endsAtMs as number;
    const late = riderTurnAhead(waiting, { atMs: endsAtMs + 45_000, sittingIn: false });
    expect(late).toEqual({ riders: 5, ms: 4 * ROTATION_BOT_PULL_MS });
    const justAfter = riderTurnAhead(waiting, { atMs: endsAtMs + 1, sittingIn: false });
    expect(justAfter).toEqual(late);
  });

  it('no rider in the line, or a rider out of its order who has not pulled off: no reading', () => {
    const bots = rideLine({ line: [bot('b1'), bot('b2'), bot('b3')], seed: 1, seconds: 5 });
    expect(riderTurnAhead(bots.state, { atMs: 5_000, sittingIn: false })).toBeNull();
    const { windows } = rideLine({ line: SEVEN, seed: 7, seconds: 5, rider: CLEAN });
    const state = (windows[2] as LineWindow).step.state;
    // Dropped (#3420): out of the order, and nobody is aside.
    const dropped: RotationState = {
      ...state,
      order: state.order.filter((id) => id !== 'you'),
    };
    expect(riderTurnAhead(dropped, { atMs: 2_000, sittingIn: false })).toBeNull();
  });
});

describe('a stronger bot is planned a longer pull — #3655', () => {
  it('by its strength over the bots’ mean, held to the rotation’s bounds', () => {
    const line = [bot('weak', 200), bot('strong', 300), RIDER];
    expect(botPullPlannedMs(line, 'weak')).toBeCloseTo(ROTATION_BOT_PULL_MS * 0.8, 6);
    expect(botPullPlannedMs(line, 'strong')).toBeCloseTo(ROTATION_BOT_PULL_MS * 1.2, 6);
    expect(botPullPlannedMs([bot('a', 100), bot('b', 900), RIDER], 'b')).toBe(
      ROTATION_BOT_PULL_MS * 1.5,
    );
    // The rider's pull is their own, and an id from outside the line has none.
    expect(botPullPlannedMs(line, 'you')).toBe(0);
    expect(botPullPlannedMs(line, 'nobody')).toBe(0);
  });
});

describe('platform-free and deterministic — ADR 0067 D-5.2', () => {
  it('reads no clock and draws nothing, and uses only + − × ÷, min and max', () => {
    const code = turnAheadSource.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    expect(code).not.toMatch(/Date|performance|Math\.random|setTimeout|setInterval/);
    const used = [...code.matchAll(/Math\.(\w+)/g)].map((match) => match[1]);
    expect(used.every((name) => name === 'min' || name === 'max')).toBe(true);
  });
});
