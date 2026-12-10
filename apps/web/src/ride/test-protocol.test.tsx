// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * **What a threshold test asks, said on the Ride screen while it is ridden**
 * — #3681.
 *
 * Driven through the REAL controller against the #44 simulator's trainer, the
 * built-in made from *Ride it*'s own address, and read off the REAL Ride
 * screen: the stage the sentence is chosen by is the controller's, from the
 * block being ridden, never a fixture's.
 */

import {
  BUILT_IN_WORKOUTS,
  rampInWatts,
  seconds,
  unixSeconds,
  watts,
  type WorkoutTemplate,
} from '@onyourleft/domain';
import { createSimulator, ftmsTrainer } from '@onyourleft/sensors/simulator';
import { activityId, lapId, recordingSessionId } from '@onyourleft/store';
import {
  ATHLETE_A,
  createStoreHarness,
  seedAthletes,
  type StoreHarness,
} from '@onyourleft/store/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { stubAnalysis } from '../analysis/testing';
import { matchHash } from '../shell/routes';
import { mount, queryAll, settle, type Mounted } from '../testing/mount';
import { RideView } from '../views/RideView';
import {
  builtInRideFromQuery,
  hrefForRidingBuiltIn,
  offeredWorkout,
} from '../workouts/built-in-ride';
import { EMPTY_TAILOR_DRAFT } from '../workouts/tailor';
import { workoutStub } from '../workouts/testing';
import { protocolSentence } from '../workout/test-protocol-text';
import { createRideController, type RideController } from './controller';
import { simulatedOpenTrainer } from './simulated-trainer-testing';

const THRESHOLD = 250;

let harness: StoreHarness;
let mounted: Mounted | undefined;

beforeEach(async () => {
  harness = createStoreHarness();
  await seedAthletes(harness);
});

afterEach(async () => {
  mounted?.unmount();
  mounted = undefined;
  await harness.destroy();
});

function template(id: string): WorkoutTemplate {
  const found = BUILT_IN_WORKOUTS.find((each) => each.id === id);
  if (found === undefined) throw new Error(`no built-in ${id}`);
  return found;
}

/** Ride built-in `id` from *Ride it*'s address for `forSeconds`, and open the Ride screen on it. */
async function riding(
  id: string,
  forSeconds: number,
  between?: (controller: RideController, tickOnce: () => Promise<void>) => Promise<void>,
  untilFinished = false,
): Promise<RideController> {
  const ride = builtInRideFromQuery(
    matchHash(hrefForRidingBuiltIn(template(id), EMPTY_TAILOR_DRAFT)).query,
  );
  if (ride === undefined) throw new Error('the address asks for no built-in');
  const offered = offeredWorkout(ride, ATHLETE_A, undefined, 1_800_000_000, undefined);
  if (offered.status !== 'offered') throw new Error(offered.message);
  const { transport, bench } = createSimulator({
    devices: [ftmsTrainer({ id: 'kickr', name: 'KICKR 1F2A' })],
  });
  const controller = createRideController({
    transport,
    store: {
      putRecordingSession: async (record) =>
        harness.write(async (store) => store.putRecordingSession(record)),
      appendRecordingChunk: async (chunk) =>
        harness.write(async (store) => store.appendRecordingChunk(chunk)),
      readRecordingSessions: async (owner) =>
        harness.write(async (store) => store.readRecordingSessions(owner)),
      recoverRecording: async (owner, recording) =>
        harness.write(async (store) => store.recoverRecording(owner, recording)),
      deleteRecordingSession: async (owner, recording) =>
        harness.write(async (store) => store.deleteRecordingSession(owner, recording)),
    },
    athleteId: ATHLETE_A,
    newSessionId: () => recordingSessionId('protocol'),
    now: () => bench.now,
    openTrainer: simulatedOpenTrainer(bench, { written: [] }),
    rideSave: {
      newActivityId: () => activityId('protocol-ride'),
      newLapId: () => lapId('protocol-lap'),
      timeZone: 'Europe/London',
      store: { putFinishedRide: async (saved) => Promise.resolve(saved.activity.id) },
    },
  });
  await controller.pair('trainer');
  await controller.requestTrainerControl();
  await controller.start();
  expect(controller.startWorkout(offered.record, watts(THRESHOLD))).toBe(true);
  const done = (): boolean => {
    const ridden = controller.getSnapshot().workout;
    // D1, #3833: a test ridden to its end stops and saves itself.
    return untilFinished
      ? ridden?.status === 'finished' || controller.getSnapshot().phase === 'stopped'
      : (ridden?.elapsedSeconds ?? 0) >= forSeconds;
  };
  for (let guard = 0; !done();) {
    if ((guard += 1) > 4000) throw new Error('the workout did not move on');
    bench.advance(seconds(1));
    await controller.tick(bench.now);
  }
  await between?.(controller, async () => {
    bench.advance(seconds(1));
    await controller.tick(bench.now);
  });
  mounted = await mount(
    <RideView
      controller={controller}
      workouts={workoutStub(ATHLETE_A, [])}
      analysis={stubAnalysis(ATHLETE_A, [], {
        id: ATHLETE_A,
        displayName: 'A',
        createdAt: unixSeconds(1),
        thresholdPower: watts(THRESHOLD),
      })}
    />,
  );
  await settle();
  return controller;
}

/** The ramp's warm-up, in seconds: the effort's first step starts there. */
const RAMP_WARM_UP = 480;

const protocolLines = (): readonly HTMLElement[] => queryAll(document, '[data-oyl-test-protocol]');

describe('the Ride screen says what a test asks, while it is ridden — #3681', () => {
  it('in the ramp’s fifth step: the effort sentence, once, kept visible, directly above “Now:”', async () => {
    const controller = await riding('ramp-test', RAMP_WARM_UP + 4 * 60 + 30);
    expect(controller.getSnapshot().workout?.test).toMatchObject({ kind: 'ramp', stage: 'effort' });

    const lines = protocolLines();
    expect(lines).toHaveLength(1);
    const [line] = lines;
    const expected = "Ramp: +15 W each minute. Ride until you can't hold it.";
    expect(line?.textContent).toBe(expected);
    expect(protocolSentence('ramp', 'effort', watts(THRESHOLD))).toBe(expected);
    expect(line?.hasAttribute('data-oyl-kept-visible')).toBe(true);
    // The step it names is the step the trainer is sent.
    expect(rampInWatts(watts(THRESHOLD)).stepWatts).toBe(15);
    // #3685: the test's cue line and the step come between, then "Now:".
    const now = [...document.querySelectorAll('p')].find((each) =>
      (each.textContent ?? '').startsWith('Now: '),
    );
    expect(line?.nextElementSibling?.hasAttribute('data-oyl-test-cue')).toBe(true);
    expect(now?.previousElementSibling?.hasAttribute('data-oyl-ramp-step')).toBe(true);
    expect(
      line !== undefined && now !== undefined
        ? line.compareDocumentPosition(now) & Node.DOCUMENT_POSITION_FOLLOWING
        : 0,
    ).toBeTruthy();
  });

  it('in the ramp’s warm-up, the whole rule, and in its cool-down, that it is over', async () => {
    const controller = await riding('ramp-test', 60);
    expect(controller.getSnapshot().workout?.test?.stage).toBe('warm-up');
    expect(protocolLines()[0]?.textContent).toBe(
      'Ramp test: after the warm-up the target goes up by 15 W each minute, from 150 W. ' +
        "Ride until you can't hold it, then press Stop the test.",
    );
    mounted?.unmount();

    const cooling = await riding('ramp-test', RAMP_WARM_UP + 24 * 60 + 30);
    expect(cooling.getSnapshot().workout?.test?.stage).toBe('cool-down');
    expect(protocolLines()[0]?.textContent).toBe('The ramp is over. Spin easy.');
  });

  it('keeps saying the effort while the ramp is paused in it — where a ramp ends', async () => {
    const controller = await riding(
      'ramp-test',
      RAMP_WARM_UP + 10 * 60 + 30,
      async (each, tickOnce) => {
        await each.pause();
        await tickOnce();
      },
    );
    const workout = controller.getSnapshot().workout;
    expect(workout?.status).toBe('paused');
    expect(workout?.test).toMatchObject({
      kind: 'ramp',
      stage: 'effort',
      endedBy: undefined,
      over: undefined,
    });
    expect(protocolLines()[0]?.textContent).toBe(
      "Ramp: +15 W each minute. Ride until you can't hold it.",
    );
  });

  it('keeps saying the warm-up while the ramp is paused in it', async () => {
    const controller = await riding('ramp-test', 60, async (each, tickOnce) => {
      await each.pause();
      await tickOnce();
    });
    expect(controller.getSnapshot().workout?.status).toBe('paused');
    expect(controller.getSnapshot().workout?.test?.stage).toBe('warm-up');
  });

  it('says nothing more once the ramp has run its course: the ride has saved itself — D1, #3833', async () => {
    const controller = await riding('ramp-test', 0, undefined, true);
    // Ridden to its end, not stopped: the cool-down running out is the end
    // of the ride, so there is no workout left to say anything about.
    expect(controller.getSnapshot()).toMatchObject({
      phase: 'stopped',
      workout: undefined,
      saveState: 'saved',
    });
    expect(protocolLines()).toHaveLength(0);
  });

  it('says nothing new for a workout that is not a test', async () => {
    const controller = await riding('sweet-spot-3x12', 120);
    expect(controller.getSnapshot().workout?.test).toBeUndefined();
    expect(protocolLines()).toHaveLength(0);
    expect(document.body.textContent).toContain('Now: ');
  });
});
