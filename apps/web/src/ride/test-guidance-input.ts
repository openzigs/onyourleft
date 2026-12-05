// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A threshold test being ridden, as `workout/test-guidance.ts` reads it —
 * #3685. One place turns the Ride screen's snapshot into the guidance's
 * input, so the panel that SHOWS a cue and the announcer that OFFERS it
 * cannot read the test two ways.
 *
 * ⚠️ **`judgeStart` is `false` for every starting point.** #3685 says the fast
 * start is not judged when the starting point came from the rider's answers
 * alone. The Ride screen's address carries the number and not where it came
 * from (#3682), so a starting point of unknown source is treated as the
 * roughest kind. Once #3683's screen passes the source, this is the line to
 * change.
 */

import type { RideWorkoutSnapshot } from './controller';
import { rampStepAt, type TestGuidanceInput } from '../workout/test-guidance';

/** The guidance's input for the workout being ridden, or `undefined` when it is not a test. */
export function testGuidanceInputOf(
  workout: RideWorkoutSnapshot | undefined,
): TestGuidanceInput | undefined {
  const test = workout?.test;
  const effort = test?.effort;
  const against = workout?.thresholdWatts;
  if (
    workout === undefined ||
    test === undefined ||
    effort === undefined ||
    against === undefined
  ) {
    return undefined;
  }
  const elapsed = workout.elapsedSeconds;
  const effortElapsedSeconds = test.stage === 'effort' ? Math.max(0, elapsed - effort.startsAt) : 0;
  return {
    test: test.kind,
    stage: test.stage,
    effortElapsedSeconds,
    effortLengthSeconds: Math.max(0, effort.endsAt - effort.startsAt),
    against,
    effortPower: effort.power,
    rampStep:
      test.kind === 'ramp' && test.stage === 'effort'
        ? rampStepAt(effortElapsedSeconds)
        : undefined,
    coolDownElapsedSeconds:
      test.stage === 'cool-down' ? Math.max(0, elapsed - effort.endsAt) : undefined,
    judgeStart: workout.against !== 'starting-point',
  };
}
