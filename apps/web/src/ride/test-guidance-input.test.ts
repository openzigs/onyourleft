// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The adapter from the ride's workout snapshot to the guidance's input —
 * #3685. The one decision in it that no pure test can see: a test ridden from
 * a starting point is not judged for a fast start (#3682).
 */

import { expandWorkout, tailorWorkout, TWENTY_MINUTE_TEST } from '@onyourleft/domain';
import { describe, expect, it } from 'vitest';

import type { RideWorkoutSnapshot } from './controller';
import { testGuidanceInputOf } from './test-guidance-input';

const workout = tailorWorkout(TWENTY_MINUTE_TEST.template, {});
const timeline = expandWorkout(workout);

function snapshot(against: 'own' | 'starting-point' | undefined): RideWorkoutSnapshot {
  return {
    name: workout.name,
    status: 'running',
    elapsedSeconds: 400,
    totalSeconds: timeline.totalSeconds,
    holdingWatts: undefined,
    nowRiding: '20 min free ride',
    fault: undefined,
    rescue: undefined,
    timeline,
    thresholdWatts: 250,
    against,
    test: {
      kind: 'twenty-minute',
      stage: 'effort',
      endedBy: undefined,
      over: undefined,
      effort: { startsAt: 300, endsAt: 1500, power: [] },
    },
  };
}

describe('the guidance input of a ride’s test — #3685', () => {
  it('does not judge a fast start in a test ridden from a starting point', () => {
    expect(testGuidanceInputOf(snapshot('starting-point'))?.judgeStart).toBe(false);
  });

  it('judges it in a test ridden against the rider’s own number', () => {
    expect(testGuidanceInputOf(snapshot('own'))?.judgeStart).toBe(true);
    expect(testGuidanceInputOf(snapshot(undefined))?.judgeStart).toBe(true);
  });
});
