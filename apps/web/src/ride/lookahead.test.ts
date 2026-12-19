// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The lookahead arithmetic — #398. Pure, so a plain `*.test.ts`; what the
 * rider is told through the region is `workout-lookahead.a11y.test.tsx`.
 */

import {
  expandWorkout,
  seconds,
  tailorWorkout,
  thresholdShare,
  TWENTY_MINUTE_TEST,
  type WorkoutBlock,
} from '@onyourleft/domain';
import { describe, expect, it } from 'vitest';

import { upcomingBlock } from './lookahead';

const blocks: readonly WorkoutBlock[] = [
  { kind: 'steady', seconds: seconds(600), target: thresholdShare(0.6) },
  { kind: 'steady', seconds: seconds(300), target: thresholdShare(0.95) },
  { kind: 'steady', seconds: seconds(300), target: thresholdShare(0.5) },
];
const TIMELINE = expandWorkout({ name: 'Test', blocks });
const LEAD = 10;

describe('the lookahead — #398', () => {
  it('says the next block at T − N, and not a moment before', () => {
    expect(upcomingBlock(TIMELINE, 600 - LEAD - 0.1, LEAD)).toBeUndefined();
    expect(upcomingBlock(TIMELINE, 600 - LEAD, LEAD)).toEqual({
      boundary: 600,
      sentence: 'In 10 seconds: harder — 5 minutes at 95 percent of your threshold.',
    });
  });

  it('tells a target going UP from one going DOWN, in different words', () => {
    const up = upcomingBlock(TIMELINE, 595, LEAD)?.sentence ?? '';
    const down = upcomingBlock(TIMELINE, 895, LEAD)?.sentence ?? '';
    expect(up).toContain('harder');
    expect(down).toContain('easier');
    expect(up.split(':')[1]?.split('—')[0]).not.toBe(down.split(':')[1]?.split('—')[0]);
  });

  it('announces the END at the last block, never a phantom next one', () => {
    const last = upcomingBlock(TIMELINE, 1200 - LEAD, LEAD);
    expect(last?.sentence).toBe('In 10 seconds, the workout ends.');
    expect(last?.sentence).not.toMatch(/percent|harder|easier/);
  });

  it('keys each change by its boundary, so a caller can say it once', () => {
    const early = upcomingBlock(TIMELINE, 591, LEAD);
    const late = upcomingBlock(TIMELINE, 598, LEAD);
    expect(early?.boundary).toBe(late?.boundary);
  });

  it('never speaks a watt figure — the next target has not been acknowledged', () => {
    for (const at of [595, 895, 1195]) {
      expect(upcomingBlock(TIMELINE, at, LEAD)?.sentence).not.toMatch(/\bW\b|watt/i);
    }
  });

  it('says nothing past the end', () => {
    expect(upcomingBlock(TIMELINE, 1200, LEAD)).toBeUndefined();
  });

  it('words a ramp, a free ride, an unchanged effort and a long block', () => {
    const shapes = expandWorkout({
      name: 'Shapes',
      blocks: [
        { kind: 'steady', seconds: seconds(60), target: thresholdShare(0.6) },
        {
          kind: 'ramp',
          seconds: seconds(3900),
          from: thresholdShare(0.6),
          to: thresholdShare(0.9),
        },
        { kind: 'steady', seconds: seconds(60), target: thresholdShare(0.9) },
        { kind: 'free-ride', seconds: seconds(1) },
        { kind: 'steady', seconds: seconds(60), target: thresholdShare(0.5) },
      ],
    });
    expect(upcomingBlock(shapes, 55, LEAD)?.sentence).toBe(
      'In 5 seconds: the same effort — 1 hour 5 minutes rising from 60 to 90 percent of your threshold.',
    );
    expect(upcomingBlock(shapes, 3955, LEAD)?.sentence).toBe(
      'In 5 seconds: the same effort — 1 minute at 90 percent of your threshold.',
    );
    expect(upcomingBlock(shapes, 4015, LEAD)?.sentence).toBe(
      'In 5 seconds: easing off — 1 second of free riding, with the trainer at its lightest.',
    );
    expect(upcomingBlock(shapes, 4020.5, LEAD)?.sentence).toBe(
      'In 1 second: harder — 1 minute at 50 percent of your threshold.',
    );
  });
});

describe('the lookahead on a test ridden from a starting point — #3682', () => {
  it('says "your starting point", never a threshold the rider does not have', () => {
    const sentence = upcomingBlock(TIMELINE, 600 - LEAD, LEAD, 'starting-point')?.sentence;
    expect(sentence).toBe(
      'In 10 seconds: harder — 5 minutes at 95 percent of your starting point.',
    );
    expect(sentence).not.toMatch(/threshold/);
  });
});

describe('after a test’s effort ends, nothing of the effort is said ahead — #3832', () => {
  // A miniature ramp: steps at 0.6 and 0.7, then a free-ride cool-down at 1200 s.
  const RAMP = expandWorkout({
    name: 'Ramp',
    blocks: [
      { kind: 'steady', seconds: seconds(600), target: thresholdShare(0.6) },
      { kind: 'steady', seconds: seconds(600), target: thresholdShare(0.7) },
      { kind: 'free-ride', seconds: seconds(300) },
    ],
  });
  const ended = { stage: 'cool-down', effort: { endsAt: 400 }, coolDownStartsAt: 1200 } as const;

  it('ten seconds before the written step change: silent in the cool-down', () => {
    // The control: the same second, with no stage, says the next step.
    expect(upcomingBlock(RAMP, 590, LEAD)?.sentence).toContain('70 percent');
    expect(upcomingBlock(RAMP, 590, LEAD, 'own', ended)).toBeUndefined();
  });

  it('the cool-down’s end is said where the cool-down ends, as the workout ending', () => {
    // 300 s of cool-down from 300 s: it ends at 600 s on the ride's clock.
    expect(upcomingBlock(RAMP, 590, LEAD, 'own', { ...ended, effort: { endsAt: 300 } })).toEqual({
      boundary: 1500,
      sentence: 'In 10 seconds, the workout ends.',
    });
  });

  it('in the effort the lookahead is as it was', () => {
    expect(upcomingBlock(RAMP, 590, LEAD, 'own', { ...ended, stage: 'effort' })).toEqual(
      upcomingBlock(RAMP, 590, LEAD),
    );
  });
});

describe('what the trainer will do at each change of mode — #3686', () => {
  const twenty = expandWorkout(tailorWorkout(TWENTY_MINUTE_TEST.template, {}));
  const flat = { flatRoad: true } as const;

  it('before the five hard minutes: the trainer will stop holding a target', () => {
    expect(upcomingBlock(twenty, 1260 - LEAD, LEAD, 'own', undefined, flat)?.sentence).toBe(
      'In 10 seconds: the trainer will stop holding a target — 5 minutes of free riding, at ' +
        'your own effort.',
    );
  });

  it('before the easy block after them: it will hold a target again, the one the plan names', () => {
    expect(upcomingBlock(twenty, 1560 - LEAD, LEAD, 'own', undefined, flat)?.sentence).toBe(
      'In 10 seconds: the trainer will hold a target again — 10 minutes at 50 percent of your ' +
        'threshold.',
    );
  });

  it('before the twenty and the cool-down, as the plan has them', () => {
    expect(upcomingBlock(twenty, 2160 - LEAD, LEAD, 'own', undefined, flat)?.sentence).toBe(
      'In 10 seconds: the trainer will stop holding a target — 20 minutes of free riding, at ' +
        'your own effort.',
    );
    // From one free ride to another, nothing changes for the trainer.
    expect(upcomingBlock(twenty, 3360 - LEAD, LEAD, 'own', undefined, flat)?.sentence).toBe(
      'In 10 seconds: easing off — 10 minutes of free riding, at your own effort.',
    );
  });

  it('on a trainer with no flat road, and with ERG switched off, as before', () => {
    const before = upcomingBlock(twenty, 1260 - LEAD, LEAD);
    expect(before?.sentence).toBe(
      'In 10 seconds: easing off — 5 minutes of free riding, with the trainer at its lightest.',
    );
    expect(upcomingBlock(twenty, 1560 - LEAD, LEAD)?.sentence).toBe(
      'In 10 seconds: harder — 10 minutes at 50 percent of your threshold.',
    );
    // ERG off: no block holds a target, so no change of mode is said.
    expect(
      upcomingBlock(twenty, 1560 - LEAD, LEAD, 'own', undefined, { flatRoad: true, ergOff: true })
        ?.sentence,
    ).toBe('In 10 seconds: harder — 10 minutes at 50 percent of your threshold.');
  });

  it('names no watt figure in either sentence', () => {
    for (const at of [1260, 1560, 2160]) {
      expect(upcomingBlock(twenty, at - LEAD, LEAD, 'own', undefined, flat)?.sentence).not.toMatch(
        /\bW\b|watt/i,
      );
    }
  });
});
