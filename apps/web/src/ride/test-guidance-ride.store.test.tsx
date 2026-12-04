// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * A threshold test's guidance, through the REAL controller and the #44
 * simulator's trainer — #3685.
 *
 * - The controller keeps the effort's power one reading a second, from its
 *   first second to its end, for the pace guide (`RideTestSnapshot.effort`).
 * - **The guidance sends nothing.** The same scripted ramp is ridden twice:
 *   once with the Ride screen showing every cue and the announcer ON, once
 *   with no screen at all. The trainer's control point must receive the same
 *   octets, in the same order, both times.
 */

import {
  BUILT_IN_WORKOUTS,
  revolutionsPerMinute,
  seconds,
  watts,
  type WorkoutTemplate,
} from '@onyourleft/domain';
import { createSimulator, ftmsTrainer, type SimulatorBench } from '@onyourleft/sensors/simulator';
import { recordingSessionId, type WorkoutRecord } from '@onyourleft/store';
import {
  ATHLETE_A,
  createStoreHarness,
  seedAthletes,
  type StoreHarness,
} from '@onyourleft/store/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { ANNOUNCEMENTS_STORAGE_KEY, DEFAULT_ANNOUNCEMENTS } from '../game/hud/announce-preference';
import { matchHash } from '../shell/routes';
import { mount, settle, type Mounted } from '../testing/mount';
import { RideView } from '../views/RideView';
import {
  builtInRideFromQuery,
  hrefForRidingBuiltIn,
  offeredWorkout,
} from '../workouts/built-in-ride';
import { EMPTY_TAILOR_DRAFT } from '../workouts/tailor';
import { workoutStub } from '../workouts/testing';
import { createRideController, type RideController } from './controller';
import { simulatedOpenTrainer } from './simulated-trainer-testing';

const THRESHOLD = 250;
const FLOOR = 50;
/** The ramp's warm-up, and where its nth step (from 1) begins. */
const WARM_UP = 480;
const stepStarts = (n: number): number => WARM_UP + (n - 1) * 60;

let harness: StoreHarness;
let mounted: Mounted | undefined;

beforeEach(async () => {
  harness = createStoreHarness();
  await seedAthletes(harness);
});

afterEach(async () => {
  mounted?.unmount();
  mounted = undefined;
  localStorage.clear();
  await harness.destroy();
});

function rampTest(): WorkoutRecord {
  const template: WorkoutTemplate | undefined = BUILT_IN_WORKOUTS.find(
    (each) => each.id === 'ramp-test',
  );
  if (template === undefined) throw new Error('no ramp test');
  const ride = builtInRideFromQuery(
    matchHash(hrefForRidingBuiltIn(template, EMPTY_TAILOR_DRAFT)).query,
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
}

async function rig(): Promise<Rig> {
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
    newSessionId: () => recordingSessionId('a-test'),
    now: () => bench.now,
    openTrainer: simulatedOpenTrainer(bench, { written }),
  });
  await controller.pair('trainer');
  await controller.requestTrainerControl();
  await controller.start();
  bench.rider.set({ cadence: revolutionsPerMinute(90) });
  return { controller, bench, written };
}

/**
 * Ride `count` seconds, a tick a second; with a screen, settled every five,
 * so each cue (on the screen for 10 s) is rendered and offered.
 */
async function ride(on: Rig, count: number, onEachSettle?: () => void): Promise<void> {
  for (let each = 1; each <= count; each += 1) {
    on.bench.advance(seconds(1));
    await on.controller.tick(on.bench.now);
    if (onEachSettle !== undefined && each % 5 === 0) {
      await settle();
      onEachSettle();
    }
  }
}

/** The scripted test: the ramp to step 3's second half, Stop the test, then 20 s of cool-down. */
/** The workout's own clock, in whole seconds. It is the ride's (#1319), so it starts ahead. */
const clock = (on: Rig): number =>
  Math.floor(on.controller.getSnapshot().workout?.elapsedSeconds ?? 0);

/** Ride, five seconds at a time, until the workout's clock reads `at`. */
async function rideUntil(on: Rig, at: number, onEachSettle?: () => void): Promise<void> {
  for (let guard = 0; clock(on) < at; guard += 1) {
    if (guard > at) throw new Error('the workout did not move on');
    await ride(on, 5, onEachSettle);
  }
}

async function scripted(
  on: Rig,
  screen?: { readonly show: () => Promise<void>; readonly read: () => void },
): Promise<readonly number[][]> {
  expect(on.controller.startWorkout(rampTest(), watts(THRESHOLD))).toBe(true);
  // The warm-up has no guidance: the screen comes up 10 s before the effort,
  // so its renders are the effort's and the case stays well inside its time.
  await rideUntil(on, WARM_UP - 10);
  await screen?.show();
  await rideUntil(on, stepStarts(3) + 40, screen?.read);
  on.controller.finishTestEffort();
  await ride(on, 20, screen?.read);
  await settle();
  // Before `dispose`, whose own release is not this comparison's.
  return on.written.map((octets) => [...octets]);
}

describe('the effort’s power, for the pace guide — #3685', () => {
  it('is one reading a second from the effort’s first second, and stops where the effort ends', async () => {
    const on = await rig();
    expect(on.controller.startWorkout(rampTest(), watts(THRESHOLD))).toBe(true);
    await ride(on, stepStarts(3) + 30);
    const workout = on.controller.getSnapshot().workout;
    const effort = workout?.test?.effort;
    expect(effort?.startsAt).toBe(WARM_UP);
    // One a second, from the effort's second 0 to the second the clock is in.
    const covered = effort?.power.length ?? 0;
    expect(covered).toBe(Math.floor((workout?.elapsedSeconds ?? 0) - WARM_UP) + 1);
    expect(covered).toBeGreaterThan(60);
    expect((effort?.power ?? []).every((each) => each !== undefined && each > 0)).toBe(true);

    on.controller.finishTestEffort();
    await ride(on, 30);
    const after = on.controller.getSnapshot().workout?.test;
    expect(after?.stage).toBe('cool-down');
    // The cool-down adds nothing to the effort.
    expect(after?.effort?.power.length).toBe(covered);
    on.controller.dispose();
  });
});

describe('the guidance sends nothing — #3685', () => {
  it('writes the same commands to the trainer with the screen and its cues on, and with no screen', async () => {
    // With no screen at all.
    const bare = await rig();
    const bareWritten = await scripted(bare);
    bare.controller.dispose();

    // With the Ride screen, every cue rendered and the announcer ON.
    localStorage.setItem(
      ANNOUNCEMENTS_STORAGE_KEY,
      JSON.stringify({ ...DEFAULT_ANNOUNCEMENTS, enabled: true }),
    );
    const guided = await rig();
    const shown = new Set<string>();
    const guidedWritten = await scripted(guided, {
      show: async () => {
        mounted = await mount(
          <RideView controller={guided.controller} workouts={workoutStub(ATHLETE_A, [])} />,
        );
        await settle();
      },
      read: () => {
        const cue = document.querySelector('[data-oyl-test-cue-text]')?.textContent ?? '';
        if (cue !== '') shown.add(cue);
      },
    });
    guided.controller.dispose();

    // The guidance was really on: the ramp's start and its end were on the screen and
    // offered to the announcer. (What the region then says is on the wall
    // clock, which this test does not move: `test-cue-announce.a11y.test.tsx`.)
    expect([...shown]).toEqual(
      expect.arrayContaining(['The ramp starts now.', 'The test is over.']),
    );
    // …and the trainer was told exactly the same.
    expect(guidedWritten.length).toBeGreaterThan(20);
    expect(guidedWritten).toEqual(bareWritten);
  });
});
