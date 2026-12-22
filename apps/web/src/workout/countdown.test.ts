// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #3664 — the last ten seconds of a block: when the countdown is shown, what
 * it says, and that the module cannot reach a trainer.
 */

import { readFileSync } from 'node:fs';

import {
  expandWorkout,
  seconds,
  thresholdShare,
  type WorkoutBlock,
  type WorkoutTimeline,
} from '@onyourleft/domain';
import { describe, expect, it } from 'vitest';

import {
  countdown,
  COUNTDOWN_MINIMUM_BLOCK_SECONDS,
  COUNTDOWN_NOTES,
  COUNTDOWN_SHOWN_SECONDS,
} from './countdown';
import type { NowNextInput } from './now-next';

const steady = (length: number, share: number): WorkoutBlock => ({
  kind: 'steady',
  seconds: seconds(length),
  target: thresholdShare(share),
});

/** 2 min at 100 %, a 15 s burst at 150 %, then 2 min at 55 %: 255 s. */
const PLAN: WorkoutTimeline = expandWorkout({
  name: 'countdown',
  blocks: [steady(120, 1), steady(15, 1.5), steady(120, 0.55)],
});

const input = (elapsedSeconds: number, overrides: Partial<NowNextInput> = {}): NowNextInput => ({
  elapsedSeconds,
  status: 'running',
  holdingWatts: 250,
  hasControl: true,
  thresholdWatts: 250,
  timeline: PLAN,
  ...overrides,
});

describe('the countdown to a block change — #3664', () => {
  it('is shown for the last ten seconds of a block: at 10, 7 and 1 s left', () => {
    expect(COUNTDOWN_SHOWN_SECONDS).toBe(10);
    expect(countdown(input(110))).toEqual({
      secondsLeft: 10,
      boundary: 120,
      next: '15 s at 150%',
    });
    expect(countdown(input(113))?.secondsLeft).toBe(7);
    expect(countdown(input(119))?.secondsLeft).toBe(1);
    // Rounded up, as the card's "Left in this block" is: 0.4 s left is 1.
    expect(countdown(input(119.6))?.secondsLeft).toBe(1);
  });

  it('is not shown at 11 s left, nor at the change itself', () => {
    expect(countdown(input(109))).toBeUndefined();
    // At 120 the next block has started, 15 s long: no countdown there.
    expect(countdown(input(120))).toBeUndefined();
  });

  it('keys every snapshot of one block on the same boundary, in the player’s seconds', () => {
    const boundaries = [110, 112.3, 115.9, 118, 119.99].map((at) => countdown(input(at))?.boundary);
    expect(new Set(boundaries)).toEqual(new Set([120]));
    expect(countdown(input(250))?.boundary).toBe(255);
  });

  it('is not shown while paused, finished, idle or with no status', () => {
    expect(countdown(input(113, { status: 'paused' }))).toBeUndefined();
    expect(countdown(input(113, { status: 'finished' }))).toBeUndefined();
    expect(countdown(input(113, { status: 'idle' }))).toBeUndefined();
    expect(countdown(input(113, { status: undefined }))).toBeUndefined();
  });

  it('is not shown in a block shorter than 20 s: it would be nothing but notes', () => {
    expect(COUNTDOWN_MINIMUM_BLOCK_SECONDS).toBe(20);
    // 128 is 7 s before the end of the 15 s burst.
    expect(countdown(input(128))).toBeUndefined();
    // A 20 s block has one.
    const twenty = expandWorkout({ name: 'twenty', blocks: [steady(20, 1), steady(60, 0.5)] });
    expect(countdown(input(13, { timeline: twenty }))?.secondsLeft).toBe(7);
  });

  it('counts down to the end of the workout too, with nothing next', () => {
    expect(countdown(input(248))).toEqual({ secondsLeft: 7, boundary: 255, next: undefined });
    expect(countdown(input(255))).toBeUndefined();
  });

  it('sounds its notes at 3, 2 and 1 s left', () => {
    expect([...COUNTDOWN_NOTES]).toEqual([3, 2, 1]);
  });
});

describe('the countdown cannot reach a trainer — #3664', () => {
  const source = readFileSync(new URL('./countdown.ts', import.meta.url), 'utf8');
  const imports = [...source.matchAll(/^import[\s\S]*?from\s+'([^']+)';/gm)].map(
    ([, from]) => from,
  );

  it('reads its import list', () => {
    // A control on the reader: it finds what the module does import.
    expect(imports).toEqual(['@onyourleft/domain', './now-next']);
  });

  it('imports nothing from the controller, the trainer port or the sensors package', () => {
    for (const from of imports) {
      expect(from).not.toMatch(/controller|trainer-port|@onyourleft\/sensors|session/);
    }
    expect(source).not.toMatch(/RideController|TrainerPort|setTarget|sendTarget/);
  });
});
