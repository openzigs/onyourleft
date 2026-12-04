// SPDX-License-Identifier: AGPL-3.0-or-later

import { seconds, thresholdShare, type Workout } from '@onyourleft/domain';
import { describe, expect, it } from 'vitest';

import { skipWarmUpAt, startAtMinutes, startSteps } from './start-at';

const withWarmUp: Workout = {
  name: 'Openers',
  blocks: [
    {
      kind: 'ramp',
      seconds: seconds(600),
      from: thresholdShare(0.45),
      to: thresholdShare(0.7),
      label: 'Warm-up',
    },
    {
      kind: 'intervals',
      repeats: 2,
      hardSeconds: seconds(30),
      hardTarget: thresholdShare(1.05),
      easySeconds: seconds(90),
      easyTarget: thresholdShare(0.55),
    },
    { kind: 'steady', seconds: seconds(300), target: thresholdShare(0.5), label: 'Cool-down' },
  ],
};

const noWarmUp: Workout = {
  name: 'Steady',
  blocks: [
    { kind: 'steady', seconds: seconds(600), target: thresholdShare(0.6), label: 'Endurance' },
    { kind: 'steady', seconds: seconds(600), target: thresholdShare(0.7) },
  ],
};

describe('the steps a workout may be started at — #3616', () => {
  it('lists every step after the first, where it starts, by its label or what it rides', () => {
    expect(startSteps(withWarmUp)).toEqual([
      { number: 2, at: 600, text: 'Step 2: 2 × 30 s at 105%, 2 min at 55%, 10:00 in' },
      { number: 3, at: 840, text: 'Step 3: Cool-down, 14:00 in' },
    ]);
  });

  it('has no step to offer for a workout of one block', () => {
    expect(startSteps({ name: 'One', blocks: [noWarmUp.blocks[0]!] })).toEqual([]);
  });
});

describe('Skip warm-up — #3616', () => {
  it('starts at the second step when the first is labelled a warm-up', () => {
    expect(skipWarmUpAt(withWarmUp)).toBe(600);
    for (const label of ['Warm up', 'warmup', ' WARM-UP ']) {
      const relabelled: Workout = {
        ...withWarmUp,
        blocks: [{ ...withWarmUp.blocks[0]!, label }, ...withWarmUp.blocks.slice(1)],
      };
      expect(skipWarmUpAt(relabelled), label).toBe(600);
    }
  });

  it('is not offered when the first step is not a warm-up, or is all there is', () => {
    expect(skipWarmUpAt(noWarmUp)).toBeUndefined();
    expect(skipWarmUpAt({ name: 'W', blocks: [withWarmUp.blocks[0]!] })).toBeUndefined();
    const unlabelled: Workout = {
      ...withWarmUp,
      blocks: [{ kind: 'steady', seconds: seconds(60), target: thresholdShare(0.5) }],
    };
    expect(skipWarmUpAt(unlabelled)).toBeUndefined();
  });
});

describe('a time into the workout — #3616', () => {
  it('reads whole minutes from nought up to before the end', () => {
    expect(startAtMinutes('0', withWarmUp)).toBe(0);
    expect(startAtMinutes(' 12 ', withWarmUp)).toBe(720);
    // 19 min long: the 19th minute is its end, not a start.
    expect(startAtMinutes('18', withWarmUp)).toBe(1080);
    expect(startAtMinutes('19', withWarmUp)).toBeUndefined();
  });

  it('refuses anything that is not a whole number of minutes', () => {
    for (const typed of ['', '-1', '1.5', 'ten', '1e3', 'Infinity']) {
      expect(startAtMinutes(typed, withWarmUp), typed).toBeUndefined();
    }
  });
});
