// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #3593, the sample rides of 2026-12-01 and the owner's decision on them: the
 * speed asked changes smoothly over a change of grade, the front stays under
 * the target and 5.5 % after the rider's pull, and a drop ride leaves with
 * the rider. The rides and the measures are `sample-rides.ts`; each number
 * here is one the code before it fails.
 *
 * Each ride is ridden a part at a time, as `marked-rides-testing.ts` rides
 * the pass marks, so no case runs long under the coverage run.
 */

import { describe, expect, it } from 'vitest';

import { PART_SECONDS } from './marked-rides-testing';
import {
  measureSample,
  rideSampleOn,
  SAMPLE_DROP,
  SAMPLE_FLAT_MOST_MPH,
  SAMPLE_SURGE,
  SAMPLE_TURN_ON_THE_FRONT,
  sampleSteady,
  startSampleRide,
  type SampleRide,
  type SampleScript,
} from './sample-rides';

/** A ride of `script` for `seconds`, ridden in parts by `it.each`, then read whole. */
function ridden(script: SampleScript, seconds: number): () => SampleRide {
  let ride: SampleRide | undefined;
  const riding = (): SampleRide => (ride ??= startSampleRide(script));
  const parts = Array.from(
    { length: Math.ceil(seconds / PART_SECONDS) },
    (_, index) => (index + 1) * PART_SECONDS,
  );
  it.each(parts)('rides to %i s', (until) => {
    rideSampleOn(riding(), Math.min(until, seconds));
    expect(riding().step).toBeGreaterThan(0);
  });
  return () => {
    const going = riding();
    rideSampleOn(going, seconds);
    return going;
  };
}

describe.each([180, 200])('a steady %i W over the rollers, 15 minutes — #3593', (watts) => {
  const ride = ridden(sampleSteady(watts), 900);

  it('is never counted ahead of the line, nor told they are past the front: they made no break', () => {
    // Before: 19 s *Ahead* at 180 W and 73 s at 200 W, each with the cue, as the line
    // braked to the speed of the climb at its foot and the rider rolled past it.
    const measured = measureSample(ride());
    expect(measured.aheadSeconds).toBe(0);
    expect(measured.pastFrontCuesClear).toBe(0);
  });

  it('has the line lose its speed to a hill as a rider does: no more than 8 mph in any 10 s', () => {
    // Before: 9.4 and 9.3 mph. What is left is the hill's: 22.6 mph of level road is
    // 15 mph on 3 %, and a rider at the plan's power loses about 7 mph of it in 10 s.
    expect(measureSample(ride()).mostChangeIn10sMph).toBeLessThanOrEqual(8);
  });

  it('keeps the front under the target and 5.5 % on level road, and does not swing there', () => {
    // Before, at 200 W: 23.9 mph, for 7 to 10 s after each of the rider's pulls.
    const measured = measureSample(ride());
    expect(measured.flatMostMph).toBeLessThanOrEqual(SAMPLE_FLAT_MOST_MPH);
    // At 180 W a pull that sags for half a minute on level road still has the line come back
    // 2.2 mph in 10 s behind the next front, as it did before (2.19): the pull that does not
    // end there is the sample rides' own finding, left to its follow-up. It is held here so
    // that it gets no worse.
    expect(measured.flatMostChangeIn10sMph).toBeLessThanOrEqual(watts === 200 ? 2 : 2.3);
  });
});

describe('a turn on the front at 200 W, pressing when the pull is up — #3593', () => {
  const ride = ridden(SAMPLE_TURN_ON_THE_FRONT, 900);

  it('keeps the front under the target and 5.5 % on level road, the rider never ahead', () => {
    const measured = measureSample(ride());
    expect(measured.flatMostMph).toBeLessThanOrEqual(SAMPLE_FLAT_MOST_MPH);
    expect(measured.flatMostChangeIn10sMph).toBeLessThanOrEqual(2);
    expect(measured.aheadSeconds).toBe(0);
    expect(measured.pastFrontCuesClear).toBe(0);
  });
});

describe('a real break: 400 W for 20 s from five minutes — #3593', () => {
  const ride = ridden(SAMPLE_SURGE, 420);

  it('is still counted ahead, from the attack and not before it, and told so', () => {
    const measured = measureSample(ride());
    expect(measured.aheadFromSeconds).toBeGreaterThanOrEqual(300);
    expect(measured.aheadFromSeconds).toBeLessThanOrEqual(325);
    expect(measured.aheadSeconds).toBeGreaterThan(20);
    expect(measured.pastFrontCuesClear).toBeGreaterThanOrEqual(1);
  });
});

describe('a drop ride from rest at a steady 180 W — #3593', () => {
  const ride = ridden(SAMPLE_DROP, 60);

  it('leaves with the rider: on a wheel at 30 s, where the line had left them 43 m back', () => {
    const at30 = ride().rows.find((row) => row.seconds === 30);
    expect(at30?.behindM).toBeLessThanOrEqual(5);
    expect(['last-wheel', 'in-line', 'second-wheel', 'on-front']).toContain(at30?.role);
    // And nothing of a drop ride's own was said in the set-off.
    expect(ride().cues.filter((cue) => cue.seconds <= 30 && cue.kind.startsWith('drop'))).toEqual(
      [],
    );
  });
});
