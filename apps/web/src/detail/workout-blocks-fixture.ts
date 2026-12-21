// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A synthetic workout's saved blocks — #3670. Made up for the tests: no real
 * ride is in it. Seven blocks: a steady warm-up ridden, a ramp ridden, an
 * intervals block ridden, a steady block cut short and eased, a heart-rate
 * hold ridden, a steady block skipped and a free ride skipped. Planned
 * lengths 600, 300, 600, 600, 600, 300 and 300 seconds, 3,300 in all.
 */

import {
  beatsPerMinute,
  seconds,
  thresholdShare,
  unixSeconds,
  watts,
  type WorkoutBlock,
} from '@onyourleft/domain';
import type { WorkoutBlockFact } from '@onyourleft/store';

const steady = (length: number, share: number): WorkoutBlock => ({
  kind: 'steady',
  seconds: seconds(length),
  target: thresholdShare(share),
});

/** The threshold the fixture ride's workout was ridden against. */
export const FIXTURE_WORKOUT_THRESHOLD = watts(250);

const START = 1_700_000_000;

export const SEVEN_BLOCKS: readonly WorkoutBlockFact[] = [
  {
    outcome: 'ridden',
    block: steady(600, 0.6),
    startedAt: unixSeconds(START),
    elapsedTime: seconds(600),
    movingTime: seconds(600),
    averagePower: watts(150),
    maxPower: watts(180),
  },
  {
    outcome: 'ridden',
    block: {
      kind: 'ramp',
      seconds: seconds(300),
      from: thresholdShare(0.6),
      to: thresholdShare(0.9),
    },
    startedAt: unixSeconds(START + 600),
    elapsedTime: seconds(300),
    movingTime: seconds(300),
    averagePower: watts(190),
  },
  {
    outcome: 'ridden',
    block: {
      kind: 'intervals',
      repeats: 3,
      hardSeconds: seconds(100),
      hardTarget: thresholdShare(1.1),
      easySeconds: seconds(100),
      easyTarget: thresholdShare(0.5),
    },
    startedAt: unixSeconds(START + 900),
    elapsedTime: seconds(600),
    movingTime: seconds(600),
    averagePower: watts(200),
  },
  {
    outcome: 'cut-short',
    block: steady(600, 1.0),
    eased: true,
    startedAt: unixSeconds(START + 1500),
    elapsedTime: seconds(320),
    movingTime: seconds(300),
    averagePower: watts(240),
  },
  {
    outcome: 'ridden',
    block: {
      kind: 'heart-rate-hold',
      seconds: seconds(600),
      range: { low: beatsPerMinute(130), high: beatsPerMinute(140) },
      startShare: thresholdShare(0.65),
      ceilingShare: thresholdShare(0.8),
    },
    startedAt: unixSeconds(START + 1820),
    elapsedTime: seconds(600),
    movingTime: seconds(600),
    averagePower: watts(170),
  },
  { outcome: 'skipped', block: steady(300, 0.7) },
  { outcome: 'skipped', block: { kind: 'free-ride', seconds: seconds(300) } },
];
