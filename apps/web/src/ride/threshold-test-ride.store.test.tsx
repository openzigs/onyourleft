// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * **A threshold test ridden through the real controller** — #3677.
 *
 * The ramp built-in from *Ride it*'s own address, the REAL controller against
 * the #44 simulator's trainer, the REAL Ride screen, and the ride saved
 * through the real store and read back from a store opened on a connection
 * nothing wrote on (`docs/agents/store-harness.md`). What is asserted is what
 * reached the trainer's control point, what the screen offers, and what the
 * saved ride says — never what a stub was handed.
 */

import {
  beatsPerMinute,
  BUILT_IN_WORKOUTS,
  RAMP_TEST,
  revolutionsPerMinute,
  seconds,
  TEST_OVER_REASON,
  unixSeconds,
  watts,
  type HeartRateHoldContext,
  type WorkoutTemplate,
} from '@onyourleft/domain';
import { deviceId } from '@onyourleft/sensors';
import { createSimulator, ftmsTrainer, type SimulatorBench } from '@onyourleft/sensors/simulator';
import {
  activityId,
  lapId,
  openActivityStore,
  recordingSessionId,
  type ActivityStore,
  type WorkoutRecord,
} from '@onyourleft/store';
import {
  ATHLETE_A,
  createStoreHarness,
  seedAthletes,
  type StoreHarness,
} from '@onyourleft/store/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { stubAnalysis } from '../analysis/testing';
import { ANNOUNCEMENTS_STORAGE_KEY, DEFAULT_ANNOUNCEMENTS } from '../game/hud/announce-preference';
import { matchHash } from '../shell/routes';
import { nowNext } from '../workout/now-next';
import {
  RIDE_THE_RAMP_INSTEAD,
  TWENTY_MINUTE_NEEDS_FREE_RIDE,
} from '../workout/test-protocol-text';
import { activateWithKeyboard, mount, queryAll, settle, type Mounted } from '../testing/mount';
import type { RecordingCheckpointStore } from '../recording/recorder';
import { RideView } from '../views/RideView';
import {
  builtInRideFromQuery,
  hrefForRidingBuiltIn,
  offeredWorkout,
} from '../workouts/built-in-ride';
import { EMPTY_TAILOR_DRAFT } from '../workouts/tailor';
import {
  estimateFromRide,
  estimateOfSavedTest,
  thresholdTestOf,
  type TestRideEstimate,
} from '../workouts/threshold-test-result';
import { workoutStub } from '../workouts/testing';
import { scriptedReplanPort, scriptedReplans } from '../workout/replan-testing';
import { createRideController, type RideController } from './controller';
import { createRememberedSensors } from './remembered-sensors';
import { simulatedOpenTrainer, type SimulatedTrainerOptions } from './simulated-trainer-testing';

const SET_TARGET_POWER = 0x05;
const THRESHOLD = 250;
const FLOOR = 50;
const OWN_HEART_RATE: HeartRateHoldContext = {
  thresholdHeartRate: beatsPerMinute(170),
  assumed: { power: false, heartRate: false },
};

/** The ramp's warm-up, and where its nth step (from 1) begins. */
const WARM_UP = 480;
const stepStarts = (n: number): number => WARM_UP + (n - 1) * 60;

let harness: StoreHarness;
let mounted: Mounted | undefined;
const opened: ActivityStore[] = [];

beforeEach(async () => {
  harness = createStoreHarness();
  await seedAthletes(harness);
});

afterEach(async () => {
  mounted?.unmount();
  mounted = undefined;
  for (const store of opened.splice(0)) store.close();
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
  /** Ride `count` more seconds, setting the rider's cadence for each from `cadence`. */
  readonly ride: (count: number, cadence?: (second: number) => number) => Promise<void>;
  /** Every Set Target Power since `from`, in watts. */
  readonly targets: (from?: number) => number[];
  readonly replanCalls: () => number;
}

/**
 * #3686: a recording whose checkpoints are kept nowhere — accepted and
 * forgotten. The ride is still recorded in memory and saved at its end.
 */
const UNKEPT_CHECKPOINTS: RecordingCheckpointStore = {
  putRecordingSession: (record) => Promise.resolve(record.id),
  appendRecordingChunk: () => Promise.resolve(0),
  readRecordingSessions: () => Promise.resolve({ sessions: [], unreadable: [] }),
  recoverRecording: () => Promise.resolve(undefined),
  deleteRecordingSession: () => Promise.resolve(false),
};

async function rig(
  trainer: Pick<
    SimulatedTrainerOptions,
    'refuseTargetsBelow' | 'canSimulate' | 'refuseSimulation'
  > = {},
  {
    checkpoints = true,
    reconnects = false,
  }: {
    /**
     * #3686: `false` keeps the recording's checkpoints nowhere
     * ({@link UNKEPT_CHECKPOINTS}). A checkpointed second costs about a
     * millisecond in the fake IndexedDB, so a 66-minute test checkpointed
     * runs past the case time. The ride is still recorded and saved.
     */
    readonly checkpoints?: boolean;
    /** #3686: the trainer's link may come back by itself, as a scripted disconnect needs. */
    readonly reconnects?: boolean;
  } = {},
): Promise<Rig> {
  const { transport, bench } = createSimulator({
    devices: [ftmsTrainer({ id: 'kickr', name: 'KICKR 1F2A', minTargetPower: watts(FLOOR) })],
    ...(reconnects ? { traits: { canReconnectWithoutUserGesture: true } } : {}),
  });
  const written: number[][] = [];
  const { port, calls } = scriptedReplanPort(scriptedReplans());
  const controller = createRideController({
    transport,
    store: checkpoints
      ? {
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
        }
      : UNKEPT_CHECKPOINTS,
    athleteId: ATHLETE_A,
    // #2669: a dropped link is got back with no chooser, for a remembered trainer.
    ...(reconnects ? { remembered: createRememberedSensors(undefined) } : {}),
    newSessionId: () => recordingSessionId('a-test'),
    now: () => bench.now,
    openTrainer: simulatedOpenTrainer(bench, { written, ...trainer }),
    replan: port,
    rideSave: {
      newActivityId: () => activityId('the-ramp'),
      newLapId: () => lapId('the-lap'),
      timeZone: 'Europe/London',
      store: {
        putFinishedRide: (saved) => harness.write(async (store) => store.putFinishedRide(saved)),
      },
    },
  });
  await controller.pair('trainer');
  await controller.requestTrainerControl();
  await controller.start();
  let second = 0;
  return {
    controller,
    bench,
    written,
    ride: async (count, cadence = () => 90) => {
      for (let each = 0; each < count; each += 1) {
        bench.rider.set({ cadence: revolutionsPerMinute(cadence(second)) });
        bench.advance(seconds(1));
        await controller.tick(bench.now);
        second += 1;
      }
    },
    targets: (from = 0) =>
      written
        .slice(from)
        .filter((octets) => octets[0] === SET_TARGET_POWER)
        .map((octets) => (octets[1] ?? 0) + ((octets[2] ?? 0) << 8)),
    replanCalls: () => calls.replanGoals + calls.replanLibrary + calls.replanSession,
  };
}

/** The workout's own clock, in whole seconds. */
const elapsed = (controller: RideController): number =>
  controller.getSnapshot().workout?.elapsedSeconds ?? 0;

/** Ride until the workout's clock reads `at`. */
async function rideTo(on: Rig, at: number, cadence?: (second: number) => number): Promise<void> {
  for (let guard = 0; elapsed(on.controller) < at; guard += 1) {
    if (guard > at * 3) throw new Error('the workout did not move on');
    await on.ride(1, cadence);
  }
}

describe('a threshold test refuses what it is not — #3677', () => {
  it('a start part way in: refused before anything is begun or written', async () => {
    const on = await rig();
    const before = on.written.length;
    expect(
      on.controller.startWorkout(builtIn('ramp-test'), watts(THRESHOLD), undefined, {
        startAt: seconds(WARM_UP),
      }),
    ).toBe(false);
    expect(on.controller.getSnapshot().workout).toBeUndefined();
    await on.ride(3);
    expect(on.targets(before)).toEqual([]);
    // The control: an ordinary workout may start part way in.
    expect(
      on.controller.startWorkout(builtIn('sweet-spot-3x12'), watts(THRESHOLD), undefined, {
        startAt: seconds(60),
      }),
    ).toBe(true);
    on.controller.dispose();
  });

  it('a heart-rate hold and a re-plan: neither is begun, though both were asked for', async () => {
    const on = await rig();
    expect(
      on.controller.startWorkout(builtIn('ramp-test'), watts(THRESHOLD), OWN_HEART_RATE, {
        replans: true,
      }),
    ).toBe(true);
    await on.ride(70);
    expect(on.replanCalls()).toBe(0);
    expect(on.controller.getSnapshot().workout?.replan).toBeUndefined();
    expect(on.controller.getSnapshot().workout?.hold).toBeUndefined();
    on.controller.dispose();

    // The control: the same asks on an ordinary workout begin a re-plan.
    const other = await rig();
    other.controller.startWorkout(builtIn('sweet-spot-3x12'), watts(THRESHOLD), OWN_HEART_RATE, {
      replans: true,
    });
    await other.ride(70);
    expect(other.replanCalls()).toBeGreaterThan(0);
    other.controller.dispose();
  });
});

describe('Stop the test through the controller — #3677', () => {
  it('in the ramp’s effort: released to the floor, nothing above it after, and the screen says so once', async () => {
    const on = await rig();
    on.controller.startWorkout(builtIn('ramp-test'), watts(THRESHOLD));
    await rideTo(on, stepStarts(7) + 20);
    expect(on.controller.getSnapshot().workout?.test).toMatchObject({
      kind: 'ramp',
      stage: 'effort',
      endedBy: undefined,
      over: undefined,
    });
    mounted = await mount(
      <RideView
        controller={on.controller}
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
    const stop = queryAll<HTMLButtonElement>(document, 'button').find(
      (each) => each.textContent === 'Stop the test',
    );
    if (stop === undefined) throw new Error('no Stop the test');
    expect(
      queryAll(document, 'button').some((each) => each.textContent === 'End workout and save'),
    ).toBe(false);

    const mark = on.written.length;
    await activateWithKeyboard(stop);
    await on.ride(1);
    expect(on.controller.getSnapshot().workout?.test).toMatchObject({
      stage: 'cool-down',
      endedBy: 'done',
    });
    // The rest is the trainer's: the screen is put away, as leaving the Ride
    // screen does, so twenty minutes of ticks do not each re-render it. With
    // it up, this case ran past the 5 s case time on a loaded CI shard.
    mounted.unmount();
    mounted = undefined;
    await on.ride(60 * 20);
    await settle();

    const after = on.targets(mark);
    expect(after[0]).toBe(FLOOR);
    expect(after.filter((target) => target > FLOOR)).toEqual([]);
    // D1, #3833: the cool-down ran out, and the ride saved itself.
    expect(on.controller.getSnapshot()).toMatchObject({ phase: 'stopped', workout: undefined });
    on.controller.dispose();
  });

  it('outside the effort, and on a workout that is not a test, it writes nothing', async () => {
    const on = await rig();
    on.controller.startWorkout(builtIn('ramp-test'), watts(THRESHOLD));
    await rideTo(on, 60);
    let mark = on.written.length;
    on.controller.finishTestEffort();
    await on.ride(1);
    expect(on.targets(mark).filter((target) => target === FLOOR)).toEqual([]);
    expect(on.controller.getSnapshot().workout?.test?.endedBy).toBeUndefined();
    on.controller.dispose();

    const other = await rig();
    other.controller.startWorkout(builtIn('sweet-spot-3x12'), watts(THRESHOLD));
    await rideTo(other, 120);
    mark = other.written.length;
    other.controller.finishTestEffort();
    await other.ride(1);
    expect(other.targets(mark)).toEqual([]);
    expect(other.controller.getSnapshot().workout?.status).toBe('running');
    other.controller.dispose();
  });
});

/** A store on a connection of its own, as a page opens one. */
function freshStore(): ActivityStore {
  const store = openActivityStore(harness.databaseName);
  opened.push(store);
  return store;
}

/**
 * The estimate read back from a fresh store: the saved ride's blocks and
 * power, through the same `estimateFromRide` the Ride result uses.
 */
async function estimateReadBack(): Promise<number | undefined> {
  await harness.discard();
  const store = freshStore();
  const activity = await store.getActivity(ATHLETE_A, activityId('the-ramp'));
  const streams = await store.getStreamSet(ATHLETE_A, activityId('the-ramp'));
  const test = thresholdTestOf('built-in:ramp-test');
  if (activity === undefined || streams === undefined || test === undefined) {
    throw new Error('the ride was not saved');
  }
  const estimate = estimateFromRide(test, {
    blocks: activity.rideFacts?.workoutBlocks,
    firstBlock: 0,
    startedAt: streams.startedAt,
    sampleInterval: streams.sampleInterval,
    power: streams.channels.power,
    thresholdWatts: THRESHOLD,
  }).estimate;
  return estimate.kind === 'estimate' ? estimate.thresholdPower : undefined;
}

/**
 * After the effort, the trainer let go and the rider goes hard: power the
 * estimate must not read. The trainer holds its floor in the cool-down's free
 * ride (#441), so the hard minutes are ridden after the workout ends, still
 * inside the recording.
 */
async function aHardFinish(on: Rig): Promise<void> {
  on.controller.endWorkout();
  on.bench.rider.set({ power: watts(600) });
  await on.ride(90);
  on.controller.armStop();
  await on.controller.confirmStop();
}

describe('the estimate of a ramp ended early reads back — #3677', () => {
  /** 0.75 × a minute inside the effort: between steps 8 (255 W) and 9 (270 W). */
  const insideTheEffort = (estimate: number | undefined): void => {
    expect(estimate).toBeGreaterThanOrEqual(Math.floor(0.75 * 255));
    expect(estimate).toBeLessThanOrEqual(Math.ceil(0.75 * 270));
  };

  it('ended by Stop the test on step 9', async () => {
    const on = await rig();
    on.controller.startWorkout(builtIn('ramp-test'), watts(THRESHOLD));
    await rideTo(on, stepStarts(9) + 30);
    on.controller.finishTestEffort();
    await on.ride(120);
    await aHardFinish(on);

    const offer = on.controller.getSnapshot().savedRide?.thresholdTest;
    if (offer?.estimate.kind !== 'estimate') throw new Error('no estimate was made');
    insideTheEffort(offer.estimate.thresholdPower);
    on.controller.dispose();
    expect(await estimateReadBack()).toBe(offer.estimate.thresholdPower);
  });

  it('ended by a stall on step 9', async () => {
    const on = await rig();
    on.controller.startWorkout(builtIn('ramp-test'), watts(THRESHOLD));
    await rideTo(on, stepStarts(9) + 15);
    const from = elapsed(on.controller);
    const fall = [80, 70, 60, 52, 46, 42];
    await on.ride(30, (second) => fall[second - from] ?? 40);
    expect(on.controller.getSnapshot().workout?.test?.endedBy).toBe('stalled');
    await on.ride(120);
    await aHardFinish(on);

    const offer = on.controller.getSnapshot().savedRide?.thresholdTest;
    if (offer?.estimate.kind !== 'estimate') throw new Error('no estimate was made');
    insideTheEffort(offer.estimate.thresholdPower);
    on.controller.dispose();
    expect(await estimateReadBack()).toBe(offer.estimate.thresholdPower);
  });
});

describe('the trainer is said to be released only where it is — #3677', () => {
  it('the ramp: Stop the test says so', async () => {
    const on = await rig();
    on.controller.startWorkout(builtIn('ramp-test'), watts(THRESHOLD));
    await rideTo(on, stepStarts(5));
    on.controller.finishTestEffort();
    await on.ride(2);
    expect(on.controller.getSnapshot().workout?.test?.over).toBe(TEST_OVER_REASON);
    on.controller.dispose();
  });

  it('the 20-minute test: its cool-down is a free ride too since D1, so Stop the test says so — #3833', async () => {
    const on = await rig();
    on.controller.startWorkout(builtIn('twenty-minute-test'), watts(THRESHOLD));
    await rideTo(on, 2160 + 120);
    on.controller.finishTestEffort();
    await on.ride(3);
    expect(on.controller.getSnapshot().workout?.test).toMatchObject({
      stage: 'cool-down',
      endedBy: 'done',
      over: TEST_OVER_REASON,
    });
    on.controller.dispose();
  });
});

describe('the end is said once — #3677', () => {
  it('the test-over sentence is on the screen in the rescue notice’s place', async () => {
    const on = await rig();
    on.controller.startWorkout(builtIn('ramp-test'), watts(THRESHOLD));
    await rideTo(on, stepStarts(5));
    on.controller.finishTestEffort();
    await on.ride(2);
    mounted = await mount(
      <RideView controller={on.controller} workouts={workoutStub(ATHLETE_A, [])} />,
    );
    await settle();
    const group = document.querySelector('.oyl-ride__group--trainer')?.textContent ?? '';
    expect(group.split(TEST_OVER_REASON)).toHaveLength(2);
    on.controller.dispose();
  });
});

/**
 * #3832: after the effort, the screen says one true thing. Every sentence the
 * Ride screen has about the trainer's target, so that a count of them is a
 * count of what the rider is told the trainer is doing.
 */
const TARGET_SENTENCE =
  /Holding \d+ W\.|has eased off|has been released|riding a flat road|may still be holding|Asked for \d+ W|No target set|eased off to its lowest setting|was last set to \d+ W|has not confirmed a target/g;

const targetSentences = (): string[] =>
  [...(document.body.textContent ?? '').matchAll(TARGET_SENTENCE)].map((match) => match[0]);

/** The Now card's *Next* line, as it is read. */
const nextLine = (): string =>
  document.querySelector('.oyl-workout-now__next')?.textContent ?? '<no Next line>';

/** The ride's one announcer region. */
const region = (): string =>
  document.querySelector('[data-oyl-announcer="ride"]')?.textContent ?? '<no region>';

/** Ride the ramp to a stall on step 9, as `ended by a stall on step 9` above does. */
async function stallOnStepNine(on: Rig): Promise<void> {
  await rideTo(on, stepStarts(9) + 15);
  const from = elapsed(on.controller);
  const fall = [80, 70, 60, 52, 46, 42];
  await on.ride(30, (second) => fall[second - from] ?? 40);
  expect(on.controller.getSnapshot().workout?.test).toMatchObject({
    stage: 'cool-down',
    endedBy: 'stalled',
  });
}

const rideView = (on: Rig) => (
  <RideView controller={on.controller} workouts={workoutStub(ATHLETE_A, [])} />
);

describe('after the effort, Now/Next and the cues follow the real stage — #3832', () => {
  afterEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('a stall on step 9: no Next from the ramp, in the model or on the screen', async () => {
    const on = await rig();
    on.controller.startWorkout(builtIn('ramp-test'), watts(THRESHOLD));
    await stallOnStepNine(on);
    await on.ride(5);

    const workout = on.controller.getSnapshot().workout;
    if (workout === undefined) throw new Error('no workout');
    const step = nowNext(workout);
    // The cool-down is the block being ridden, and after it the end.
    expect(step.current).toMatchObject({ kind: 'free-ride', label: 'Cool-down, at your own pace' });
    expect(step.next).toBeUndefined();
    expect(step.current?.number).toBe(step.current?.of);

    mounted = await mount(rideView(on));
    await settle();
    expect(nextLine()).toBe('Next: the workout ends');
    // Anywhere on the screen, not only the Now card: no line that opens with
    // "Next" names a share.
    const nextLines = queryAll(document, 'p, li, span, strong')
      .map((element) => element.textContent ?? '')
      .filter((text) => /^Next\b/.test(text));
    expect(nextLines.length).toBeGreaterThan(0);
    expect(nextLines.filter((text) => /Next .*%|Next\W+.*\d+%/.test(text))).toEqual([]);
    on.controller.dispose();
  });

  it('Stop the test: no ramp step is announced or shown in the next 60 s', async () => {
    localStorage.setItem(
      ANNOUNCEMENTS_STORAGE_KEY,
      JSON.stringify({ ...DEFAULT_ANNOUNCEMENTS, enabled: true, intervalLeadSeconds: 10 }),
    );
    const on = await rig();
    // The region's throttle is on the page's clock (`RideAnnouncer.tsx`
    // §`wallSeconds`); here it is the bench's, so that a minute of riding
    // is a minute to the region too, and nothing is held back for the window.
    vi.spyOn(performance, 'now').mockImplementation(() => on.bench.now * 1000);
    on.controller.startWorkout(builtIn('ramp-test'), watts(THRESHOLD));
    await rideTo(on, stepStarts(7) + 20);
    mounted = await mount(rideView(on));
    await settle();
    on.controller.finishTestEffort();

    const heard: string[] = [];
    const shown: string[] = [];
    for (let second = 0; second < 60; second += 1) {
      await on.ride(1);
      await settle();
      heard.push(region());
      shown.push(nextLine());
    }
    // A ramp step said ahead is "… percent of your threshold"; shown, a share.
    expect(heard.filter((said) => /percent of your/.test(said))).toEqual([]);
    expect(shown.filter((line) => line.includes('%'))).toEqual([]);
    expect(new Set(shown)).toEqual(new Set(['Next: the workout ends']));
    on.controller.dispose();
  });
});

describe('after the effort, the trainer is described one way only — #3832', () => {
  // Since #3619 a free stretch is ridden as a flat road where the machine
  // takes one (the rig's trainer does, by default), and eased to its floor
  // where it does not (#441). Either is the trainer easing off, and each is
  // said only once the trainer confirmed it.
  it('the ramp, its flat road confirmed: one sentence, and it says eased off', async () => {
    const on = await rig();
    on.controller.startWorkout(builtIn('ramp-test'), watts(THRESHOLD));
    await rideTo(on, stepStarts(5));
    on.controller.finishTestEffort();
    await on.ride(3);
    mounted = await mount(rideView(on));
    await settle();
    expect(on.controller.getSnapshot().workout?.flatRoad).toBe(true);
    expect(on.controller.getSnapshot().workout?.test?.over).toBe(TEST_OVER_REASON);
    expect(targetSentences()).toEqual(['has eased off']);
    expect(document.body.textContent?.split(TEST_OVER_REASON)).toHaveLength(2);
    on.controller.dispose();
  });

  it('the ramp on a trainer with no flat road, its floor confirmed: one sentence, and it says eased off', async () => {
    const on = await rig({ canSimulate: false });
    on.controller.startWorkout(builtIn('ramp-test'), watts(THRESHOLD));
    await rideTo(on, stepStarts(5));
    on.controller.finishTestEffort();
    await on.ride(3);
    mounted = await mount(rideView(on));
    await settle();
    expect(on.controller.getSnapshot().trainer.target).toEqual({
      kind: 'confirmed',
      target: FLOOR,
    });
    expect(targetSentences()).toEqual(['has eased off']);
    expect(document.body.textContent?.split(TEST_OVER_REASON)).toHaveLength(2);
    on.controller.dispose();
  });

  it('the ramp, its release confirmed and then control taken away: no longer "eased off"', async () => {
    const on = await rig();
    on.controller.startWorkout(builtIn('ramp-test'), watts(THRESHOLD));
    await rideTo(on, stepStarts(5));
    on.controller.finishTestEffort();
    await on.ride(3);
    mounted = await mount(rideView(on));
    await settle();
    expect(on.controller.getSnapshot().workout?.test?.over).toBe(TEST_OVER_REASON);
    // The machine takes control away (0xFF). The session's flat road outlives
    // it; only the control client's own word has changed.
    on.bench.device(deviceId('kickr')).script({ kind: 'control-permission-lost' });
    on.bench.advance(seconds(1));
    await settle();
    expect(on.controller.getSnapshot().trainer.hasControl).toBe(false);
    expect(on.controller.getSnapshot().workout?.test?.over).toBeUndefined();
    // The card says what is true now: this app has no control. No sentence
    // about a target, and not the one about a release.
    expect(document.body.textContent).toContain('This app does not have control of the trainer.');
    expect(targetSentences()).not.toContain('has eased off');
    expect(document.body.textContent).not.toContain(TEST_OVER_REASON);
    on.controller.dispose();
  });

  it('the ramp, its flat road and its floor both refused: never "eased off", and one sentence', async () => {
    const on = await rig({ refuseTargetsBelow: FLOOR + 1, refuseSimulation: true });
    on.controller.startWorkout(builtIn('ramp-test'), watts(THRESHOLD));
    await rideTo(on, stepStarts(5));
    on.controller.finishTestEffort();
    await on.ride(3);
    mounted = await mount(rideView(on));
    await settle();
    // A refused write leaves the control client unsure what the trainer
    // holds, and the card says so: the one true sentence here is its doubt.
    expect(on.controller.getSnapshot().trainer.target.kind).toBe('unknown');
    expect(on.controller.getSnapshot().workout?.flatRoad).toBe(false);
    expect(on.controller.getSnapshot().workout?.test?.over).toBeUndefined();
    expect(targetSentences()).toEqual(['may still be holding']);
    expect(document.body.textContent).not.toContain('released');
    expect(document.body.textContent).not.toContain(TEST_OVER_REASON);
    on.controller.dispose();
  });

  it('the ramp on a trainer with no flat road, its floor refused: never "eased off", and one sentence', async () => {
    const on = await rig({ refuseTargetsBelow: FLOOR + 1, canSimulate: false });
    on.controller.startWorkout(builtIn('ramp-test'), watts(THRESHOLD));
    await rideTo(on, stepStarts(5));
    on.controller.finishTestEffort();
    await on.ride(3);
    mounted = await mount(rideView(on));
    await settle();
    expect(on.controller.getSnapshot().trainer.target.kind).toBe('confirmed');
    expect(on.controller.getSnapshot().workout?.test?.over).toBeUndefined();
    const said = targetSentences();
    expect(said).toHaveLength(1);
    expect(said[0]).toMatch(/^Holding \d+ W\.$/);
    expect(document.body.textContent).not.toContain('released');
    expect(document.body.textContent).not.toContain(TEST_OVER_REASON);
    on.controller.dispose();
  });

  it('the 20-minute test, whose cool-down is a free ride since D1: one sentence, that it eased off — #3833', async () => {
    const on = await rig();
    on.controller.startWorkout(builtIn('twenty-minute-test'), watts(THRESHOLD));
    await rideTo(on, 2160 + 120);
    on.controller.finishTestEffort();
    await on.ride(5);
    mounted = await mount(rideView(on));
    await settle();
    expect(on.controller.getSnapshot().workout?.test?.stage).toBe('cool-down');
    expect(targetSentences()).toEqual(['has eased off']);
    expect(document.body.textContent).not.toMatch(/Holding \d+ W\./);
    on.controller.dispose();
  });
});

describe('after the effort, the workout graph is in the cool-down — #3845', () => {
  /** The Ride screen's graph: its plan lane's numbers, its now line and what is said under it. */
  const graph = () => {
    const panel = document.querySelector('[data-oyl-workout-graph="panel"]');
    if (panel === null) throw new Error('no workout graph on the Ride screen');
    return {
      reading:
        panel.querySelector('[data-oyl-lane="plan"] .oyl-workout-graph__reading')?.textContent ??
        '<no reading>',
      now: Number(panel.querySelector('.oyl-workout-graph__now')?.getAttribute('data-fraction')),
      key: panel.querySelector('.oyl-workout-graph__key')?.textContent ?? '',
      name: panel.querySelector('[role="img"]')?.getAttribute('aria-label') ?? '',
    };
  };

  it('a stall on step 9: the caption names the cool-down block, and the line stands in it', async () => {
    const on = await rig();
    on.controller.startWorkout(builtIn('ramp-test'), watts(THRESHOLD));
    await stallOnStepNine(on);
    await on.ride(5);
    mounted = await mount(rideView(on));
    await settle();

    const workout = on.controller.getSnapshot().workout;
    const coolDownStartsAt = workout?.test?.coolDownStartsAt;
    const endsAt = workout?.test?.effort?.endsAt;
    if (workout === undefined || coolDownStartsAt === undefined || endsAt === undefined) {
      throw new Error('no test stage on the snapshot');
    }
    const { segments, totalSeconds } = workout.timeline;
    // The effort ended well before its written end, so there is something to skip.
    expect(coolDownStartsAt - endsAt).toBeGreaterThan(60);
    const shown = graph();
    // The cool-down is the last block of the ramp.
    expect(shown.reading).toMatch(
      new RegExp(`block ${String(segments.length)} of ${String(segments.length)}$`),
    );
    expect(shown.name).toContain(
      `Riding block ${String(segments.length)} of ${String(segments.length)}.`,
    );
    // The line is past the cool-down's written start, not on a ramp step.
    expect(shown.now).toBeGreaterThanOrEqual(coolDownStartsAt / totalSeconds - 1e-4);
    // And the graph says why it jumped.
    expect(shown.key).toContain('The steps written after it are not ridden');
    on.controller.dispose();
  });
});

describe('what reaches the trainer is unchanged — #3832', () => {
  /** The warm-up's ramp from 0.45 to 0.6 of 250 W, then steps 1 to 9. */
  const warmUpAndSteps = (): number[] => {
    const warmUp = Array.from({ length: 150 - 113 + 1 }, (_, index) => 113 + index);
    const steps = [150, 165, 180, 195, 210, 225, 240, 255, 270];
    return [...warmUp.slice(0, -1), ...steps];
  };

  // ⚠️ Both recorded from `main` at 8fa3e6e89 before this change, and typed
  // out rather than computed: #3832 changes what is SAID, and nothing
  // written. (The first was recorded at e2bb46dfe with a FLOOR at its end;
  // #3619 has since ridden the cool-down's free ride as a flat road on a
  // trainer that takes one, so main itself writes a `0x11` there now.)
  it('a ramp ridden to a stall writes the same targets as on main', async () => {
    const on = await rig();
    on.controller.startWorkout(builtIn('ramp-test'), watts(THRESHOLD));
    await stallOnStepNine(on);
    await on.ride(120);
    // The steps, then the flat road (grade 0) the cool-down rides, and no
    // target after it.
    expect(on.targets()).toEqual(warmUpAndSteps());
    expect(on.written.at(-1)).toEqual([0x11, 0, 0, 0, 0, 40, 51]);
    on.controller.dispose();
  });

  it('on a trainer with no flat road, the same targets as on main', async () => {
    const on = await rig({ canSimulate: false });
    on.controller.startWorkout(builtIn('ramp-test'), watts(THRESHOLD));
    await stallOnStepNine(on);
    await on.ride(120);
    // The steps, then the floor the stall's release eases to, and nothing after it.
    expect(on.targets()).toEqual([...warmUpAndSteps(), FLOOR]);
    on.controller.dispose();
  });
});

/**
 * #3686: the 20-minute test, self-paced on the trainer. Its parts on its own
 * clock: a 600 s warm-up, the openers to 960 s, easy to 1260 s, five hard
 * minutes to 1560 s, easy to 2160 s, the effort to 3360 s and the cool-down
 * to 3960 s.
 */
const TWENTY = { hardFive: 1260, easyAgain: 1560, effort: 2160, coolDown: 3360, end: 3960 };

/** The flat road a free ride is ridden as (#3619): Set Indoor Bike Simulation Parameters, grade 0. */
const FLAT_ROAD = [0x11, 0, 0, 0, 0, 40, 51];
/** A Stop, and a Set Target Power to the trainer's floor: the end's one release. */
const RELEASE = [
  [SET_TARGET_POWER, FLOOR, 0],
  [0x08, 0x01],
];

/** Every command written while the workout's clock goes from `from` to just before `to`. */
async function commandsFrom(on: Rig, from: number, to: number): Promise<number[][]> {
  await rideTo(on, from - 1);
  const mark = on.written.length;
  await rideTo(on, to - 1);
  return on.written.slice(mark);
}

/**
 * Ride the workout to its end, the rider making `power(label)` watts in the
 * block whose label that is: what the trainer reads where it holds no target,
 * as the simulator has it (`ftms.ts` §`effectivePower`). By the block and not
 * the clock, so the rider rides each part as it is written wherever it is.
 */
async function rideToTheEnd(on: Rig, power: (label: string | undefined) => number): Promise<void> {
  for (let guard = 0; on.controller.getSnapshot().workout !== undefined; guard += 1) {
    if (guard > TWENTY.end * 2) throw new Error('the workout did not end');
    const workout = on.controller.getSnapshot().workout;
    const label = workout === undefined ? undefined : nowNext(workout).current?.label;
    on.bench.rider.set({ power: watts(power(label)) });
    await on.ride(1);
  }
}

/** The 20-minute test from an address with a starting point, as *Ride it* makes it. */
function fromStartingPoint(from: number): WorkoutRecord {
  const template = BUILT_IN_WORKOUTS.find((each) => each.id === 'twenty-minute-test');
  if (template === undefined) throw new Error('no 20-minute test');
  const ride = builtInRideFromQuery(
    matchHash(hrefForRidingBuiltIn(template, EMPTY_TAILOR_DRAFT, watts(from))).query,
  );
  if (ride === undefined) throw new Error('the address asks for no built-in');
  const offered = offeredWorkout(ride, ATHLETE_A, undefined, 1_800_000_000, undefined);
  if (offered.status !== 'offered' || offered.startingPoint !== from) {
    throw new Error('the starting point was not offered');
  }
  return offered.record;
}

/** The saved test ride's estimate, read on a fresh connection, by the Ride result's own read. */
async function savedTestReadBack(): Promise<TestRideEstimate> {
  await harness.discard();
  const store = freshStore();
  const activity = await store.getActivity(ATHLETE_A, activityId('the-ramp'));
  const streams = await store.getStreamSet(ATHLETE_A, activityId('the-ramp'));
  const fact = activity?.rideFacts?.thresholdTest;
  if (streams === undefined || fact === undefined) throw new Error('the test ride was not saved');
  return estimateOfSavedTest(fact, {
    blocks: activity?.rideFacts?.workoutBlocks,
    startedAt: streams.startedAt,
    sampleInterval: streams.sampleInterval,
    power: streams.channels.power,
  });
}

describe('the 20-minute test on the trainer: no target in its efforts — #3686', () => {
  it('the 1200 s effort: one flat road at its start, and no other command to its end', async () => {
    const on = await rig({}, { checkpoints: false });
    on.controller.startWorkout(builtIn('twenty-minute-test'), watts(THRESHOLD));
    expect(await commandsFrom(on, TWENTY.effort, TWENTY.coolDown)).toEqual([FLAT_ROAD]);
    expect(on.controller.getSnapshot().workout?.test?.stage).toBe('effort');
    on.controller.dispose();
  });

  it('the five hard minutes: the same, and the easy block after them holds its target again', async () => {
    const on = await rig({}, { checkpoints: false });
    on.controller.startWorkout(builtIn('twenty-minute-test'), watts(THRESHOLD));
    expect(await commandsFrom(on, TWENTY.hardFive, TWENTY.easyAgain)).toEqual([FLAT_ROAD]);
    const mark = on.written.length;
    await rideTo(on, TWENTY.effort - 1);
    // Half of 250 W, written again, and nothing above it.
    const easy = on.targets(mark);
    expect(easy.at(-1)).toBe(125);
    expect(easy.filter((target) => target > 125)).toEqual([]);
    on.controller.dispose();
  });

  it('the cool-down: no target to the end, and the end is the one release', async () => {
    const on = await rig({}, { checkpoints: false });
    on.controller.startWorkout(builtIn('twenty-minute-test'), watts(THRESHOLD));
    await rideTo(on, TWENTY.coolDown - 1);
    const mark = on.written.length;
    await on.ride(TWENTY.end - TWENTY.coolDown + 5);
    // The release's own step down to the floor, then its Stop (#372, #4424):
    // no target of the cool-down's before it.
    expect(on.written.slice(mark)).toEqual(RELEASE);
    expect(on.controller.getSnapshot()).toMatchObject({ phase: 'stopped', saveState: 'saved' });
    on.controller.dispose();
  });

  it('Stop the test at minute 12: nothing written by the press, the cool-down, and no estimate', async () => {
    const on = await rig({}, { checkpoints: false });
    on.controller.startWorkout(builtIn('twenty-minute-test'), watts(THRESHOLD));
    await rideTo(on, TWENTY.effort + 720);
    const mark = on.written.length;
    on.controller.finishTestEffort();
    await on.ride(1);
    // The trainer was already holding nothing: the press has nothing to write.
    expect(on.written.slice(mark)).toEqual([]);
    expect(on.controller.getSnapshot().workout?.test).toMatchObject({
      stage: 'cool-down',
      endedBy: 'done',
    });
    await on.ride(600 + 5);
    expect(on.written.slice(mark)).toEqual(RELEASE);
    const estimate = on.controller.getSnapshot().savedRide?.thresholdTest?.estimate;
    if (estimate?.kind !== 'refused') throw new Error('an estimate was made');
    expect(estimate.why).toBe('effort-too-short');
    // Twelve minutes, as the recording's block rows count them: the press's
    // own second is in the effort's last row.
    expect(estimate.riddenSeconds).toBeGreaterThanOrEqual(720);
    expect(estimate.riddenSeconds).toBeLessThanOrEqual(721);
    on.controller.dispose();
  });

  it('from a starting point: no target above 0.65 of it, anywhere in the test', async () => {
    const from = 180;
    const record = fromStartingPoint(from);
    // The offer is the self-paced variant: its openers are a free ride.
    expect(record.workout.blocks[1]).toMatchObject({ kind: 'free-ride', seconds: 360 });
    const on = await rig({}, { checkpoints: false });
    expect(
      on.controller.startWorkout(record, watts(from), undefined, { against: 'starting-point' }),
    ).toBe(true);
    await on.ride(TWENTY.end + 5);
    const targets = on.targets();
    // The warm-up's ramp to 0.65 and the two easy blocks at 0.5: some targets.
    expect(targets.length).toBeGreaterThan(30);
    expect(targets.filter((target) => target > Math.round(0.65 * from))).toEqual([]);
    expect(on.controller.getSnapshot().phase).toBe('stopped');
    on.controller.dispose();
  });

  it('against the rider’s own threshold, the openers are still held in ERG (the control)', async () => {
    const on = await rig({}, { checkpoints: false });
    on.controller.startWorkout(builtIn('twenty-minute-test'), watts(THRESHOLD));
    await rideTo(on, TWENTY.hardFive);
    expect(Math.max(...on.targets())).toBe(Math.round(1.05 * THRESHOLD));
    on.controller.dispose();
  });

  it('the trainer’s link lost in the effort, then carried on: the flat road once more, and no target', async () => {
    const on = await rig({}, { checkpoints: false, reconnects: true });
    on.controller.startWorkout(builtIn('twenty-minute-test'), watts(THRESHOLD));
    await rideTo(on, TWENTY.effort + 60);
    const mark = on.written.length;
    on.bench.device(deviceId('kickr')).script({ kind: 'disconnect' });
    for (let guard = 0; on.controller.getSnapshot().workout?.carryOn !== 'resumed'; guard += 1) {
      if (guard > 30) throw new Error('the workout was not carried on');
      await on.ride(1);
    }
    await on.ride(30);
    expect(on.controller.getSnapshot().workout?.test?.stage).toBe('effort');
    // Control asked for again, then the one flat road: no power target.
    expect(on.written.slice(mark)).toEqual([[0x00], FLAT_ROAD]);
    on.controller.dispose();
  });
});

describe('the 20-minute test said ahead: what the trainer will do — #3686', () => {
  afterEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('10 s before the easy block after the five hard minutes, the region says it holds a target again', async () => {
    localStorage.setItem(
      ANNOUNCEMENTS_STORAGE_KEY,
      JSON.stringify({ ...DEFAULT_ANNOUNCEMENTS, enabled: true, intervalLeadSeconds: 10 }),
    );
    const on = await rig({}, { checkpoints: false });
    vi.spyOn(performance, 'now').mockImplementation(() => on.bench.now * 1000);
    on.controller.startWorkout(builtIn('twenty-minute-test'), watts(THRESHOLD));
    await rideTo(on, TWENTY.easyAgain - 20);
    mounted = await mount(rideView(on));
    await settle();
    const heard: string[] = [];
    for (let second = 0; second < 15; second += 1) {
      await on.ride(1);
      await settle();
      heard.push(region());
    }
    expect(heard).toContain(
      'In 10 seconds: the trainer will hold a target again — 10 minutes at 50 percent of your ' +
        'threshold.',
    );
    on.controller.dispose();
  });
});

describe('the 20-minute test is not offered on a trainer that cannot hold no target — #3686', () => {
  it('no Ride, the reason where it would be, the ramp after it, and nothing written', async () => {
    const on = await rig({ canSimulate: false }, { checkpoints: false });
    expect(on.controller.getSnapshot().trainer).toMatchObject({
      controllable: true,
      canSimulate: false,
    });
    const rides = vi.spyOn(on.controller, 'rideWorkout');
    const starts = vi.spyOn(on.controller, 'startWorkout');
    const mark = on.written.length;
    const template = BUILT_IN_WORKOUTS.find((each) => each.id === 'twenty-minute-test');
    if (template === undefined) throw new Error('no 20-minute test');
    mounted = await mount(
      <RideView
        controller={on.controller}
        workouts={workoutStub(ATHLETE_A, [])}
        analysis={stubAnalysis(ATHLETE_A, [], {
          id: ATHLETE_A,
          displayName: 'A',
          createdAt: unixSeconds(1),
          thresholdPower: watts(THRESHOLD),
        })}
        query={matchHash(hrefForRidingBuiltIn(template, EMPTY_TAILOR_DRAFT)).query}
      />,
    );
    for (let turn = 0; turn < 20; turn += 1) await settle();
    const group = document.querySelector<HTMLElement>('.oyl-ride__group--trainer');
    const reason = group?.querySelector('[data-oyl-not-offered]');
    expect(reason?.textContent).toBe(TWENTY_MINUTE_NEEDS_FREE_RIDE);
    expect(reason?.hasAttribute('data-oyl-kept-visible')).toBe(true);
    // The ramp, in the reading order straight after the reason.
    const link = reason?.nextElementSibling;
    expect(link?.tagName).toBe('A');
    expect(link?.textContent).toBe(RIDE_THE_RAMP_INSTEAD);
    expect(link?.getAttribute('href')).toBe(
      hrefForRidingBuiltIn(RAMP_TEST.template, EMPTY_TAILOR_DRAFT),
    );
    // No control that would start it, by any name.
    const buttons = queryAll<HTMLButtonElement>(group ?? document, 'button').map(
      (each) => each.textContent ?? '',
    );
    expect(buttons.filter((text) => /^(Start|Ride)\b/.test(text))).toEqual([]);
    expect(rides).not.toHaveBeenCalled();
    expect(starts).not.toHaveBeenCalled();
    await on.ride(5);
    expect(on.written.slice(mark)).toEqual([]);
    on.controller.dispose();
  });
});

describe('the 20-minute test’s estimate, read back from a fresh store — #3686', () => {
  /** 250 W through the effort, 60 W more through the five hard minutes, 150 W elsewhere. */
  const ridden = (label: string | undefined): number =>
    label === 'Twenty minutes, as hard as you can'
      ? 250
      : label === 'Five minutes hard'
        ? 310
        : 150;

  /**
   * 0.95 of 250 W is 237.5. The reading a second behind the rider makes the
   * effort's first second read the easy block's 150 W, so 237 or 238. With
   * the five hard minutes in it, 0.95 of a 262 W average: 249.
   */
  const effortOnly = (estimate: number): void => {
    expect(estimate).toBeGreaterThanOrEqual(237);
    expect(estimate).toBeLessThanOrEqual(238);
  };

  it('is 0.95 of the effort’s average, and the five hard minutes are not in it', async () => {
    const on = await rig({}, { checkpoints: false });
    on.controller.startWorkout(builtIn('twenty-minute-test'), watts(THRESHOLD));
    await rideToTheEnd(on, ridden);
    expect(on.controller.getSnapshot().saveState).toBe('saved');
    const offered = on.controller.getSnapshot().savedRide?.thresholdTest?.estimate;
    on.controller.dispose();
    const read = (await savedTestReadBack()).estimate;
    if (read.kind !== 'estimate') throw new Error(`no estimate: ${JSON.stringify(read)}`);
    effortOnly(read.thresholdPower);
    expect(offered).toEqual(read);
  });

  it('is the same for the self-paced variant, ridden from a starting point', async () => {
    const on = await rig({}, { checkpoints: false });
    on.controller.startWorkout(fromStartingPoint(180), watts(180), undefined, {
      against: 'starting-point',
    });
    await rideToTheEnd(on, ridden);
    on.controller.dispose();
    const read = (await savedTestReadBack()).estimate;
    if (read.kind !== 'estimate') throw new Error(`no estimate: ${JSON.stringify(read)}`);
    effortOnly(read.thresholdPower);
  });
});
