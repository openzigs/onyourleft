// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **A workout's clock stops while the app is suspended** — #3842.
 *
 * ⚠️ Trainer control is a safety class (CLAUDE.md §6). Found while building
 * #3830: a suspended WebView runs no tick, so nothing is written and the
 * trainer holds the last target (the owner's tablet ride of 2026-12-06,
 * #3827). The workout's clock ran on through that, so the first tick back
 * wrote the step the clock had reached: 180 W to 225 W up the ramp test, three
 * steps at once, under a rider with no warning. The owner's ruling on #3827:
 * "the workout clock should not have run on while no target was written, and
 * the next target must not jump several steps at once."
 *
 * The REAL controller against the #44 simulator's trainer, the ramp built-in
 * made from *Ride it*'s own address. What is asserted is what reached the
 * trainer's control point and what the simulated trainer holds, and the
 * workout's clock as the Ride screen reads it (`getSnapshot`).
 */

import {
  BUILT_IN_WORKOUTS,
  rampInWatts,
  revolutionsPerMinute,
  seconds,
  watts,
  type WorkoutTemplate,
} from '@onyourleft/domain';
import { deviceId } from '@onyourleft/sensors';
import { createSimulator, ftmsTrainer, type SimulatorBench } from '@onyourleft/sensors/simulator';
import { activityId, lapId, recordingSessionId, type WorkoutRecord } from '@onyourleft/store';
import {
  ATHLETE_A,
  createStoreHarness,
  seedAthletes,
  type StoreHarness,
} from '@onyourleft/store/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { matchHash } from '../shell/routes';
import {
  builtInRideFromQuery,
  hrefForRidingBuiltIn,
  offeredWorkout,
} from '../workouts/built-in-ride';
import { EMPTY_TAILOR_DRAFT } from '../workouts/tailor';
import { createRideController, WORKOUT_TICK_GAP_SECONDS, type RideController } from './controller';
import { simulatedOpenTrainer } from './simulated-trainer-testing';

const SET_TARGET_POWER = 0x05;
const THRESHOLD = 250;
const FLOOR = 50;

/** The ramp's warm-up, and where its nth step (from 1) begins. */
const WARM_UP = 480;
const stepStarts = (n: number): number => WARM_UP + (n - 1) * 60;

const ramp = rampInWatts(watts(THRESHOLD));
/** The ramp's nth step, from 1: 150, 165, 180, 195 W … against 250 W. */
const targetOfStep = (n: number): number => ramp.startWatts + (n - 1) * ramp.stepWatts;

let harness: StoreHarness;

beforeEach(async () => {
  harness = createStoreHarness();
  await seedAthletes(harness);
});

afterEach(async () => {
  await harness.destroy();
});

function template(id: string): WorkoutTemplate {
  const found = BUILT_IN_WORKOUTS.find((each) => each.id === id);
  if (found === undefined) throw new Error(`no built-in ${id}`);
  return found;
}

/** Built-in `id`, made from *Ride it*'s address as the Ride screen makes it. */
function builtIn(id: string): WorkoutRecord {
  const ride = builtInRideFromQuery(
    matchHash(hrefForRidingBuiltIn(template(id), EMPTY_TAILOR_DRAFT)).query,
  );
  if (ride === undefined) throw new Error('the address asks for no built-in');
  const offered = offeredWorkout(ride, ATHLETE_A, undefined, 1_800_000_000, undefined);
  if (offered.status !== 'offered') throw new Error(offered.message);
  return offered.record;
}

interface Rig {
  readonly controller: RideController;
  readonly bench: SimulatorBench;
  readonly written: number[][];
  /** Ride `count` more seconds at 90 rpm, ticking the controller each one. */
  readonly ride: (count: number) => Promise<void>;
  /** Every Set Target Power since `from`, in watts. */
  readonly targets: (from?: number) => number[];
  /** What the simulated trainer holds now. */
  readonly holding: () => number | undefined;
}

/** A paired trainer under control, a recording begun, and the ramp test started. */
async function rampUnderWay(): Promise<Rig> {
  const { transport, bench } = createSimulator({
    devices: [ftmsTrainer({ id: 'kickr', name: 'KICKR 1F2A', minTargetPower: watts(FLOOR) })],
  });
  const written: number[][] = [];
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
    newSessionId: () => recordingSessionId('the-ride'),
    now: () => bench.now,
    openTrainer: simulatedOpenTrainer(bench, { written }),
    rideSave: {
      newActivityId: () => activityId('the-saved-ride'),
      newLapId: () => lapId('the-lap'),
      timeZone: 'Europe/London',
      store: {
        putFinishedRide: async (saved) =>
          harness.write(async (store) => store.putFinishedRide(saved)),
      },
    },
  });
  await controller.pair('trainer');
  await controller.requestTrainerControl();
  await controller.start();
  expect(controller.startWorkout(builtIn('ramp-test'), watts(THRESHOLD))).toBe(true);
  return {
    controller,
    bench,
    written,
    ride: async (count) => {
      for (let each = 0; each < count; each += 1) {
        bench.rider.set({ cadence: revolutionsPerMinute(90) });
        bench.advance(seconds(1));
        await controller.tick(bench.now);
      }
    },
    targets: (from = 0) =>
      written
        .slice(from)
        .filter((octets) => octets[0] === SET_TARGET_POWER)
        .map((octets) => (octets[1] ?? 0) + ((octets[2] ?? 0) << 8)),
    holding: () => bench.device(deviceId('kickr')).inspect().ftms?.targetPower,
  };
}

/** The workout's own clock, as the Ride screen reads it. */
const elapsed = (controller: RideController): number =>
  controller.getSnapshot().workout?.elapsedSeconds ?? 0;

/** Ride until the workout's clock reads `at`. */
async function rideTo(on: Rig, at: number): Promise<void> {
  for (let guard = 0; elapsed(on.controller) < at; guard += 1) {
    if (guard > at * 3) throw new Error('the workout did not move on');
    await on.ride(1);
  }
}

/** The app is suspended for `gap` seconds: the trainer goes on, nothing in the page runs. */
function suspend(on: Rig, gap: number): void {
  on.bench.rider.set({ cadence: revolutionsPerMinute(90) });
  on.bench.advance(seconds(gap));
}

/** The page comes back: one tick, and the writes it begins allowed to land. */
async function oneTickBack(on: Rig): Promise<void> {
  await on.controller.tick(on.bench.now);
  for (let flush = 0; flush < 20; flush += 1) await Promise.resolve();
}

describe('a ramp resumed after the app was suspended does not jump — #3842', () => {
  it('stops the clock at the last tick, so the next target is one step above the last', async () => {
    expect(ramp.exact).toBe(true);
    const on = await rampUnderWay();
    await rideTo(on, stepStarts(3) + 30);
    expect(elapsed(on.controller)).toBe(630);
    const lastBefore = on.targets().at(-1);
    expect(lastBefore).toBe(targetOfStep(3));

    // Three minutes with no tick, as in a suspended WebView.
    const mark = on.written.length;
    suspend(on, 180);
    expect(on.written.length).toBe(mark);
    // What the trainer holds while suspended: the last target written, 180 W.
    expect(on.holding()).toBe(targetOfStep(3));

    await oneTickBack(on);
    // The workout's clock after the gap: 630 s, where the last tick left it.
    // It did not run on to 810 s (step 6, 225 W) through the suspension.
    expect(elapsed(on.controller)).toBe(630);
    // Nothing written on the way back: the trainer already holds this step.
    expect(on.targets(mark)).toEqual([]);
    expect(on.holding()).toBe(targetOfStep(3));

    // The clock runs on from there: step 4 at 660 s, one step up.
    await rideTo(on, stepStarts(4));
    expect(elapsed(on.controller)).toBe(stepStarts(4));
    for (let flush = 0; flush < 20; flush += 1) await Promise.resolve();
    const after = on.targets(mark);
    expect(after[0]).toBe(targetOfStep(4));
    expect((after[0] ?? Infinity) - (lastBefore ?? 0)).toBeLessThanOrEqual(ramp.stepWatts);
    expect(after.every((target) => target === targetOfStep(4))).toBe(true);
    expect(on.holding()).toBe(targetOfStep(4));
    on.controller.dispose();
  });

  it('runs the clock on through a gap no longer than a slow tick', async () => {
    const on = await rampUnderWay();
    await rideTo(on, stepStarts(3) + 30);
    expect(elapsed(on.controller)).toBe(630);
    suspend(on, WORKOUT_TICK_GAP_SECONDS);
    await oneTickBack(on);
    expect(elapsed(on.controller)).toBe(630 + WORKOUT_TICK_GAP_SECONDS);
    on.controller.dispose();
  });

  it('a ride paused across the gap resumes where it paused, never wound back', async () => {
    const on = await rampUnderWay();
    await rideTo(on, stepStarts(3) + 30);
    await on.controller.pause();
    // The paused ride's tick pauses the workout's clock at 631 s.
    await on.ride(1);
    expect(on.controller.getSnapshot().workout?.status).toBe('paused');
    const paused = elapsed(on.controller);
    expect(paused).toBe(631);

    suspend(on, 180);
    await on.controller.resume();
    const resumedAt = on.bench.now;
    await oneTickBack(on);
    // Resumed at this tick, so none of the gap is taken off a clock that was
    // already stopped for it.
    expect(on.controller.getSnapshot().workout?.status).toBe('running');
    expect(elapsed(on.controller)).toBe(paused);
    await on.ride(10);
    // And it runs on with the ride's own clock from the resume.
    expect(elapsed(on.controller)).toBe(paused + (on.bench.now - resumedAt));
    on.controller.dispose();
  });
});
