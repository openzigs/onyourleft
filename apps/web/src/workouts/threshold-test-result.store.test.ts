// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A ramp test's estimate from a ride read back from a REAL store — #3679.
 *
 * The ride is saved through the public path (`saveFinishedRide`), every
 * handle is closed, and the blocks and power the estimate reads come from a
 * fresh one (`@onyourleft/store/testing`), so a block row the save did not
 * keep cannot be answered by the object that was written.
 */

import {
  estimateThreshold,
  RAMP_STEP_SHARE,
  RAMP_TEST,
  seconds,
  unixSeconds,
  watts,
  type WorkoutBlock,
} from '@onyourleft/domain';
import { activityId, type RecordedWorkoutBlock, type WorkoutBlockFact } from '@onyourleft/store';
import { ATHLETE_A, createStoreHarness, seedAthletes } from '@onyourleft/store/testing';
import { describe, expect, it } from 'vitest';

import { rideToSave, saveFinishedRide } from '../recording/finish';

import { estimateFromRide, type TestRideEstimate } from './threshold-test-result';

const STARTED = 1_800_000_000;
const WARM_UP = 480;
const STEP = 60;
const COOL_DOWN = 120;
const STEPS = RAMP_TEST.template.mainSet.blocks as readonly WorkoutBlock[];

/**
 * Saves a ramp test ridden against `threshold` for `steps` of its steps and
 * reads it back through a fresh store, then estimates from what came back.
 * Each step is ridden at its own target; the cool-down at 100 W.
 */
async function rideAndEstimate(
  threshold: number,
  steps: number,
  options: { readonly easedLast?: boolean } = {},
): Promise<{ readonly result: TestRideEstimate; readonly power: readonly number[] }> {
  const harness = createStoreHarness();
  try {
    await seedAthletes(harness);
    const id = activityId(`ramp-${String(threshold)}-${String(steps)}`);
    const effort = steps * STEP;
    const total = WARM_UP + effort + COOL_DOWN;
    const power = Array.from({ length: total }, (_unused, second) => {
      if (second < WARM_UP) return 0.5 * threshold;
      const step = Math.floor((second - WARM_UP) / STEP);
      const block = STEPS[step];
      return step < steps && block?.kind === 'steady' ? Math.round(block.target * threshold) : 100;
    });
    const mark = (offset: number) => ({
      at: unixSeconds(STARTED + offset),
      movingTime: seconds(offset),
    });
    const warmUp = RAMP_TEST.template.warmUp[0] as WorkoutBlock;
    const coolDown = RAMP_TEST.template.coolDown[0] as WorkoutBlock;
    const ridden: RecordedWorkoutBlock[] = [
      { outcome: 'ridden', block: warmUp, from: mark(0), to: mark(WARM_UP) },
      ...STEPS.map((block, index): RecordedWorkoutBlock => {
        if (index >= steps) return { outcome: 'skipped', block };
        const from = WARM_UP + index * STEP;
        const last = index === steps - 1;
        return {
          // The step the ramp ended in, short of the top, is cut short.
          outcome: last && steps < STEPS.length ? 'cut-short' : 'ridden',
          block,
          ...(last && options.easedLast === true ? { eased: true } : {}),
          from: mark(from),
          to: mark(from + STEP),
        };
      }),
      ...(steps === STEPS.length
        ? [
            {
              outcome: 'ridden',
              block: coolDown,
              from: mark(WARM_UP + effort),
              to: mark(total),
            } as const,
          ]
        : []),
    ];
    const finished = rideToSave({
      id,
      athleteId: ATHLETE_A,
      series: {
        startedAt: unixSeconds(STARTED),
        sampleInterval: seconds(1),
        sampleCount: total,
        channels: { power: power.map((value) => watts(value)) },
        pauses: [],
      },
      elapsedTime: seconds(total),
      movingTime: seconds(total),
      timeZone: 'Europe/London',
      now: unixSeconds(STARTED + total + 10),
      workoutBlocks: ridden,
    });
    await harness.write(async (store) => saveFinishedRide(store, finished));

    const read = await harness.read(async (store) => ({
      activity: await store.getActivity(ATHLETE_A, id),
      streams: await store.getStreamSet(ATHLETE_A, id),
    }));
    const blocks: readonly WorkoutBlockFact[] | undefined = read.activity?.rideFacts?.workoutBlocks;
    if (blocks === undefined || read.streams === undefined) {
      throw new Error('the ride did not read back');
    }
    return {
      result: estimateFromRide(RAMP_TEST, {
        blocks,
        firstBlock: 0,
        startedAt: read.streams.startedAt,
        sampleInterval: read.streams.sampleInterval,
        power: read.streams.channels.power,
        thresholdWatts: threshold,
      }),
      power,
    };
  } finally {
    await harness.destroy();
  }
}

describe('a ramp test read back from the store — #3679', () => {
  it('ridden to its last step is at-least, with no high bound', async () => {
    const { result } = await rideAndEstimate(150, STEPS.length);
    expect(result.estimate).toMatchObject({
      kind: 'at-least',
      // The last step, 1.98 × 150 = 297 W, × 0.75.
      thresholdPower: 223,
      range: { low: 207, high: undefined },
    });
  });

  it('stopped at step 9 is an estimate, its steps sized from the threshold ridden against', async () => {
    const threshold = 150;
    const { result, power } = await rideAndEstimate(threshold, 9);
    const stepWatts = Math.round(threshold * RAMP_STEP_SHARE);
    expect(stepWatts).toBe(9);
    // As the domain says it, given the step size: nothing else was passed.
    expect(result.estimate).toEqual(
      estimateThreshold('ramp', {
        power: power.map((value) => watts(value)),
        effortStartsAt: WARM_UP,
        effortEndsAt: WARM_UP + 9 * STEP,
        reachedTop: false,
        stepWatts,
      }),
    );
    // Step 9 is 1.08 × 150 = 162 W: an estimate of 122 W, whose 9 W steps are
    // 7.4 % of it, inside the band.
    expect(result.estimate).toMatchObject({ kind: 'estimate', thresholdPower: 122, caveats: [] });
  });

  it('says the steps were small when the ramp was ridden against too low a number', async () => {
    // Against 100 W, a rider who stops at step 22 (1.86 × 100 = 186 W): an
    // estimate of 140 W, with 6 W steps, 4.3 % of it.
    const { result } = await rideAndEstimate(100, 22);
    expect(result.estimate).toMatchObject({
      kind: 'estimate',
      thresholdPower: 140,
      caveats: ['steps-small'],
    });
  });

  it('says the steps were large when the ramp was ridden against too high a number', async () => {
    // Against 300 W, a rider who stops at step 3 (0.72 × 300 = 216 W): an
    // estimate of 162 W, with 18 W steps, 11 % of it.
    const { result } = await rideAndEstimate(300, 3);
    expect(result.estimate).toMatchObject({
      kind: 'estimate',
      thresholdPower: 162,
      caveats: ['steps-large'],
    });
  });

  it('is not at-least when the last step was eased by the stall rescue', async () => {
    const { result } = await rideAndEstimate(150, STEPS.length, { easedLast: true });
    expect(result.estimate.kind).toBe('estimate');
  });
});
