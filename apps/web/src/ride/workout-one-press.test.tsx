// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * **One *Ride* press on a workout** — #3616, the owner's rulings of
 * 2026-12-01: the press asks the trainer for control, starts the recording and
 * starts the workout, and the rider can start it after the warm-up.
 *
 * Driven through the REAL Ride screen and the REAL controller against the #44
 * simulator's trainer (`simulated-trainer-testing.ts`), and asserted on what
 * reached the trainer's control point, as octets, and what the screen then
 * says — never on what the press handed a stub.
 */

import { seconds, thresholdShare, unixSeconds, watts, type WorkoutBlock } from '@onyourleft/domain';
import { createSimulator, ftmsTrainer } from '@onyourleft/sensors/simulator';
import { recordingSessionId, workoutId, type WorkoutRecord } from '@onyourleft/store';
import {
  ATHLETE_A,
  createStoreHarness,
  seedAthletes,
  type StoreHarness,
} from '@onyourleft/store/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { stubAnalysis } from '../analysis/testing';
import { activateWithKeyboard, mount, queryAll, settle, type Mounted } from '../testing/mount';
import { RideView } from '../views/RideView';
import { workoutStub } from '../workouts/testing';
import { createRideController, type RideController } from './controller';
import { simulatedOpenTrainer } from './simulated-trainer-testing';
import { WORKOUT_TRAINER_PROMISE } from './WorkoutPanel';

const REQUEST_CONTROL = 0x00;
const SET_TARGET_POWER = 0x05;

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

const step = (length: number, share: number, label?: string): WorkoutBlock => ({
  kind: 'steady',
  seconds: seconds(length),
  target: thresholdShare(share),
  ...(label === undefined ? {} : { label }),
});

/** A warm-up at 100 W, then 200 W, a minute each, against a 250 W threshold. */
const STEPS: WorkoutRecord = {
  id: workoutId('w-steps'),
  createdBy: ATHLETE_A,
  name: 'Steps',
  workout: { name: 'Steps', blocks: [step(60, 0.4, 'Warm-up'), step(60, 0.8)] },
  createdAt: unixSeconds(1),
  updatedAt: unixSeconds(1),
};

/** The Ride screen over the real controller, with a paired trainer that has granted nothing. */
async function onTheScreen(options: { readonly refuseControl?: boolean } = {}) {
  const { transport, bench } = createSimulator({
    devices: [ftmsTrainer({ id: 'kickr', name: 'KICKR 1F2A' })],
  });
  const written: number[][] = [];
  const controller: RideController = createRideController({
    transport,
    store: {
      putRecordingSession: async (record) =>
        harness.write(async (store) => store.putRecordingSession(record)),
      appendRecordingChunk: async (chunk) =>
        harness.write(async (store) => store.appendRecordingChunk(chunk)),
      readRecordingSessions: async (owner) =>
        harness.write(async (store) => store.readRecordingSessions(owner)),
      recoverRecording: async (owner, id) =>
        harness.write(async (store) => store.recoverRecording(owner, id)),
      deleteRecordingSession: async (owner, id) =>
        harness.write(async (store) => store.deleteRecordingSession(owner, id)),
    },
    athleteId: ATHLETE_A,
    newSessionId: () => recordingSessionId('one-press'),
    now: () => bench.now,
    openTrainer: simulatedOpenTrainer(bench, {
      written,
      ...(options.refuseControl === true ? { refuseControl: true } : {}),
    }),
  });
  await controller.pair('trainer');
  expect(controller.getSnapshot().trainer.hasControl).toBe(false);
  mounted = await mount(
    <RideView
      controller={controller}
      workouts={workoutStub(ATHLETE_A, [STEPS])}
      analysis={stubAnalysis(ATHLETE_A, [], {
        id: ATHLETE_A,
        displayName: 'A',
        createdAt: unixSeconds(1),
        thresholdPower: watts(250),
      })}
    />,
  );
  await settle();
  const ride = async (forSeconds: number): Promise<void> => {
    for (let second = 0; second < forSeconds; second += 1) {
      bench.advance(seconds(1));
      await controller.tick(bench.now);
    }
    await settle();
  };
  /** Every Set Target Power the trainer was sent, in watts, in order. */
  const targets = (): number[] =>
    written
      .filter((octets) => octets[0] === SET_TARGET_POWER)
      .map((octets) => (octets[1] ?? 0) + ((octets[2] ?? 0) << 8));
  return { controller, written, ride, targets };
}

function button(starting: string): HTMLButtonElement {
  const found = queryAll<HTMLButtonElement>(document, 'button').find((each) =>
    (each.textContent ?? '').startsWith(starting),
  );
  if (found === undefined) throw new Error(`no button starting "${starting}"`);
  return found;
}

/** Settle until `done`, as a rider waits for the trainer to answer. */
async function until(done: () => boolean, what: string): Promise<void> {
  for (let turn = 0; !done(); turn += 1) {
    if (turn > 100) throw new Error(`never: ${what}`);
    await settle();
  }
}

describe('one Ride press on a workout — #3616', () => {
  it('asks the trainer for control, starts recording and the workout, and the first step’s target reaches the trainer', async () => {
    const screen = await onTheScreen();
    // What the press will do is said before it.
    expect(document.body.textContent).toContain(WORKOUT_TRAINER_PROMISE);

    await activateWithKeyboard(button('Ride Steps'));
    await until(
      () => screen.controller.getSnapshot().workout?.status === 'running',
      'the workout running',
    );

    const snapshot = screen.controller.getSnapshot();
    expect(snapshot.trainer.hasControl).toBe(true);
    expect(snapshot.phase).toBe('recording');
    await screen.ride(2);

    // Control first, then the target: the warm-up's 0.4 of 250 W.
    const opcodes = screen.written.map((octets) => octets[0]);
    expect(opcodes[0]).toBe(REQUEST_CONTROL);
    expect(opcodes.indexOf(SET_TARGET_POWER)).toBeGreaterThan(0);
    expect(screen.targets()[0]).toBe(100);
    // The screen shows the workout riding, not the chooser.
    expect(document.body.textContent).toContain('Workout: Steps');
  });

  it('Skip warm-up starts at the second step, whose target is the first written', async () => {
    const screen = await onTheScreen();
    await activateWithKeyboard(button('Skip warm-up'));
    await until(
      () => screen.controller.getSnapshot().workout?.status === 'running',
      'the workout running',
    );
    expect(screen.controller.getSnapshot().workout?.elapsedSeconds).toBe(60);
    await screen.ride(2);
    expect(screen.targets()).toEqual([200]);
  });

  it('a refused request starts nothing, writes no target, and the screen says the refusal', async () => {
    const screen = await onTheScreen({ refuseControl: true });
    await activateWithKeyboard(button('Ride Steps'));
    await until(() => screen.controller.getSnapshot().trainer.refusal !== undefined, 'the refusal');
    await screen.ride(3);

    const snapshot = screen.controller.getSnapshot();
    expect(snapshot.workout).toBeUndefined();
    expect(snapshot.phase).toBe('idle');
    expect(screen.targets()).toEqual([]);
    // The Ride screen's own words for it, where the trainer's state is said.
    expect(document.body.textContent).toContain(snapshot.trainer.refusal);
    // And the chooser is still there to press again.
    expect(button('Ride Steps')).toBeDefined();
  });
});
