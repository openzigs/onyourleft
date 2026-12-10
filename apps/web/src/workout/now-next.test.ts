// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The step being ridden and what comes next, in one place — #3657. Each of
 * the issue's six rules, and the agreement of the two callers that already
 * said the time left in a block (`leftInBlock` and the target band).
 */

import {
  beatsPerMinute,
  expandWorkout,
  seconds,
  thresholdShare,
  type WorkoutBlock,
  type WorkoutTimeline,
} from '@onyourleft/domain';
import { describe, expect, it } from 'vitest';

import { formatDuration } from '../format';

import {
  nowNext,
  plannedElapsed,
  stepSentence,
  type NowNextInput,
  type StepView,
} from './now-next';
import { targetBand } from './target-band';
import { leftInBlock } from './workout-graph';

const steady = (length: number, share: number, label?: string): WorkoutBlock => ({
  kind: 'steady',
  seconds: seconds(length),
  target: thresholdShare(share),
  ...(label === undefined ? {} : { label }),
});

/**
 * Five steps: a 300 s warm-up at 50 %, then two repeats of 120 s at 105 %
 * and 60 s at 50 % — one intervals block, so steps 2 to 5 share a block.
 */
const FIVE_STEPS: WorkoutTimeline = expandWorkout({
  name: 'five steps',
  blocks: [
    steady(300, 0.5, 'Warm up'),
    {
      kind: 'intervals',
      repeats: 2,
      hardSeconds: seconds(120),
      hardTarget: thresholdShare(1.05),
      easySeconds: seconds(60),
      easyTarget: thresholdShare(0.5),
    },
  ],
});

const input = (overrides: Partial<NowNextInput> = {}): NowNextInput => ({
  elapsedSeconds: 0,
  status: 'running',
  holdingWatts: 125,
  hasControl: true,
  targetConfirmed: true,
  thresholdWatts: 250,
  timeline: FIVE_STEPS,
  ...overrides,
});

const at = (elapsedSeconds: number, overrides: Partial<NowNextInput> = {}) =>
  nowNext(input({ elapsedSeconds, ...overrides }));

describe('the step being ridden and the next — #3657', () => {
  it('at the start: step 1 of 5, all of it left, step 2 next', () => {
    const now = at(0);
    expect(now.current).toMatchObject({ number: 1, of: 5, lengthSeconds: 300, label: 'Warm up' });
    expect(now.leftInStepSeconds).toBe(300);
    expect(now.leftInWorkoutSeconds).toBe(660);
    expect(now.next).toMatchObject({ number: 2, of: 5, lengthSeconds: 120, fromShare: 1.05 });
  });

  it('mid-step: the time left is the step’s end less elapsed, rounded up', () => {
    const now = at(350.2);
    expect(now.current).toMatchObject({ number: 2, kind: 'steady', fromShare: 1.05 });
    expect(now.leftInStepSeconds).toBe(70);
    expect(now.leftInWorkoutSeconds).toBe(310);
    // The next step is the next SEGMENT, inside the same intervals block.
    expect(now.next).toMatchObject({ number: 3, fromShare: 0.5, lengthSeconds: 60 });
  });

  it('0.4 s before a boundary there is still 1 s left, never 0', () => {
    const now = at(299.6);
    expect(now.current?.number).toBe(1);
    expect(now.leftInStepSeconds).toBe(1);
    expect(now.next?.number).toBe(2);
  });

  it('at a boundary the new step has begun: a step does not own its end', () => {
    const now = at(300);
    expect(now.current?.number).toBe(2);
    expect(now.leftInStepSeconds).toBe(120);
    expect(now.next?.number).toBe(3);
  });

  it('in the last step there is no next', () => {
    const now = at(630);
    expect(now.current).toMatchObject({ number: 5, of: 5 });
    expect(now.leftInStepSeconds).toBe(30);
    expect(now.next).toBeUndefined();
  });
});

describe('the plan’s watts and the trainer’s', () => {
  it('planWatts is the plan’s share of threshold, in whole watts, at the step’s start', () => {
    expect(at(0).current?.planWatts).toBe(125);
    expect(at(0).next?.planWatts).toBe(263);
  });

  it('planWatts is undefined without a threshold', () => {
    const now = at(0, { thresholdWatts: undefined });
    expect(now.current?.planWatts).toBeUndefined();
    expect(now.next?.planWatts).toBeUndefined();
  });

  it('heldWatts is the acknowledged target while this app has control', () => {
    expect(at(10, { holdingWatts: 124 }).heldWatts).toBe(124);
  });

  it('heldWatts is undefined once control is lost, although holdingWatts is still set', () => {
    const now = at(10, { holdingWatts: 124, hasControl: false });
    expect(now.heldWatts).toBeUndefined();
    // The plan's number is still there, and is not passed off as held.
    expect(now.current?.planWatts).toBe(125);
  });

  it('heldWatts is undefined while the control client does not vouch for it', () => {
    expect(at(10, { holdingWatts: 124, targetConfirmed: false }).heldWatts).toBeUndefined();
  });
});

describe('paused, finished, empty, and an elapsed that is not a time', () => {
  it('paused: every field keeps its value', () => {
    expect(at(350.2, { status: 'paused' })).toEqual(at(350.2));
  });

  it('finished: no step, no next, nothing left — even with the clock stopped mid-step', () => {
    const stopped = at(350, { status: 'finished' });
    expect(stopped).toEqual({
      current: undefined,
      leftInStepSeconds: undefined,
      leftInWorkoutSeconds: 0,
      heldWatts: 125,
      next: undefined,
    });
  });

  it('past the end: no step, and nothing left of the workout', () => {
    const over = at(660);
    expect(over.current).toBeUndefined();
    expect(over.next).toBeUndefined();
    expect(over.leftInStepSeconds).toBeUndefined();
    expect(over.leftInWorkoutSeconds).toBe(0);
    expect(at(700).leftInWorkoutSeconds).toBe(0);
  });

  it('a timeline with no segments is all undefined and does not throw', () => {
    const empty = nowNext(
      input({ timeline: { segments: [], totalSeconds: 0 }, holdingWatts: undefined }),
    );
    expect(empty).toEqual({
      current: undefined,
      leftInStepSeconds: undefined,
      leftInWorkoutSeconds: 0,
      heldWatts: undefined,
      next: undefined,
    });
  });

  it.each([Number.NaN, Number.POSITIVE_INFINITY, -5])('reads an elapsed of %s as 0', (elapsed) => {
    expect(at(elapsed)).toEqual(at(0));
  });
});

describe('a step’s kind and its sentence', () => {
  const OTHERS = expandWorkout({
    name: 'others',
    blocks: [
      {
        kind: 'ramp',
        seconds: seconds(300),
        from: thresholdShare(0.5),
        to: thresholdShare(0.75),
      },
      { kind: 'free-ride', seconds: seconds(600), label: 'Spin' },
      {
        kind: 'heart-rate-hold',
        seconds: seconds(1800),
        range: { low: beatsPerMinute(130), high: beatsPerMinute(140) },
        startShare: thresholdShare(0.6),
        ceilingShare: thresholdShare(0.75),
      },
    ],
  });
  const step = (elapsed: number): StepView => {
    const current = at(elapsed, { timeline: OTHERS }).current;
    if (current === undefined) throw new Error('no step');
    return current;
  };

  it('a steady step: "2 min at 105%"', () => {
    const hard = at(300).current;
    expect(hard?.kind).toBe('steady');
    expect(hard === undefined ? '' : stepSentence(hard)).toBe('2 min at 105%');
  });

  it('a ramp is a ramp, from one share to the other', () => {
    expect(step(0)).toMatchObject({ kind: 'ramp', fromShare: 0.5, toShare: 0.75, planWatts: 125 });
    expect(stepSentence(step(0))).toBe('5 min ramping 50% to 75%');
  });

  it('a free ride has no share and no plan watts', () => {
    expect(step(300)).toMatchObject({
      kind: 'free-ride',
      fromShare: undefined,
      toShare: undefined,
      planWatts: undefined,
      label: 'Spin',
    });
    expect(stepSentence(step(300))).toBe('10 min free riding');
  });

  it('a heart-rate hold says its range, never a target', () => {
    expect(step(900)).toMatchObject({ kind: 'heart-rate-hold', range: { low: 130, high: 140 } });
    expect(stepSentence(step(900))).toBe('30 min holding 130–140 bpm');
  });

  it('no sentence names a watt figure', () => {
    const sentences = [0, 300, 900].map((elapsed) => stepSentence(step(elapsed)));
    for (const sentence of sentences) {
      expect(sentence).not.toMatch(/\bW\b/);
    }
  });
});

describe('the callers agree with it to the second', () => {
  /** A small seeded generator (mulberry32), so a failure names a reproducible time. */
  const seeded = (seed: number): (() => number) => {
    let state = seed >>> 0;
    return () => {
      state = (state + 0x6d2b79f5) >>> 0;
      let t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  };

  it('for 200 seeded times, leftInBlock and the band’s "left" are this module’s seconds', () => {
    const random = seeded(3657);
    // Every fifth draw paused and every seventh finished, so the callers
    // agree on a stopped workout too, not only on a running one.
    const statusOf = (draw: number): string =>
      draw % 7 === 0 ? 'finished' : draw % 5 === 0 ? 'paused' : 'running';
    let banded = 0;
    for (let draw = 0; draw < 200; draw += 1) {
      const elapsed = random() * 700;
      const each = input({ elapsedSeconds: elapsed, holdingWatts: 200, status: statusOf(draw) });
      const left = nowNext(each).leftInStepSeconds;
      const expected = left === undefined ? undefined : formatDuration(left);
      expect(leftInBlock(each), `leftInBlock at ${String(elapsed)}`).toBe(expected);
      const band = targetBand(each);
      if (band !== undefined) {
        banded += 1;
        expect(band.left, `the band at ${String(elapsed)}`).toBe(expected);
      }
    }
    // Not vacuous: most running draws fall inside the workout, where there is a band.
    expect(banded).toBeGreaterThan(100);
  });
});

/**
 * A test in miniature — #3832: a 300 s warm-up, a "ramp" of five 60 s
 * steps (blocks 1 to 5) and a 120 s free-ride cool-down written at 600 s.
 */
const MINI_TEST: WorkoutTimeline = expandWorkout({
  name: 'mini test',
  blocks: [
    steady(300, 0.5, 'Warm-up'),
    ...[0.6, 0.7, 0.8, 0.9, 1].map((share, step) => steady(60, share, `Step ${String(step + 1)}`)),
    { kind: 'free-ride', seconds: seconds(120), label: 'Cool-down' },
  ],
});

const coolDown = (endsAt: number) =>
  ({ stage: 'cool-down', effort: { endsAt }, coolDownStartsAt: 600 }) as const;

describe('after a test’s effort ends, the step follows the real stage — #3832', () => {
  it('ended on step 2: the cool-down is the step, and nothing comes after it', () => {
    // The effort ended at 390 s; 20 s later the written timeline is in step 2.
    const now = at(410, { timeline: MINI_TEST, test: coolDown(390) });
    expect(now.current).toMatchObject({ kind: 'free-ride', label: 'Cool-down', number: 7, of: 7 });
    expect(now.next).toBeUndefined();
    expect(now.leftInStepSeconds).toBe(100);
    expect(now.leftInWorkoutSeconds).toBe(100);
  });

  it('the control: the same second without the stage names step 2, then step 3', () => {
    const now = at(410, { timeline: MINI_TEST });
    expect(now.current).toMatchObject({ label: 'Step 2' });
    expect(now.next).toMatchObject({ label: 'Step 3', fromShare: 0.8 });
  });

  it('a test that ran its course is unchanged: its effort ended where it is written', () => {
    expect(at(610, { timeline: MINI_TEST, test: coolDown(600) })).toEqual(
      at(610, { timeline: MINI_TEST }),
    );
  });

  it('in the warm-up and the effort the clock is the ride’s', () => {
    for (const stage of ['warm-up', 'effort'] as const) {
      expect(plannedElapsed(410, { ...coolDown(390), stage })).toBe(410);
    }
  });

  it('a cool-down with no place to put it reads the clock as before', () => {
    expect(plannedElapsed(410, { stage: 'cool-down' })).toBe(410);
    expect(plannedElapsed(410, { stage: 'cool-down', effort: { endsAt: 390 } })).toBe(410);
    expect(plannedElapsed(410, { ...coolDown(Number.NaN) })).toBe(410);
    expect(plannedElapsed(410, undefined)).toBe(410);
  });

  it('never before the written cool-down, whatever the clock says', () => {
    expect(plannedElapsed(380, coolDown(390))).toBe(600);
  });

  it('leftInBlock and the band say the cool-down’s time left too', () => {
    const graph = { ...input({ elapsedSeconds: 410, timeline: MINI_TEST, test: coolDown(390) }) };
    expect(leftInBlock(graph)).toBe(formatDuration(100));
  });
});
