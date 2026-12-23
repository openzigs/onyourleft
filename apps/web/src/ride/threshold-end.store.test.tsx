// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * **One end action** — Owner decision D1, #3833.
 *
 * Built-ins from *Ride it*'s own address, the REAL controller against the #44
 * simulator's trainer, the ride saved through the real store, and the REAL
 * Ride screen pressed where a rider presses. What is asserted is what the
 * trainer was sent (the simulator's command list) and what a store opened on
 * a connection nothing wrote on reads back through `listActivitySummaries`,
 * the read the Activities screen lists rides with
 * (`docs/agents/store-harness.md`).
 */

import {
  BUILT_IN_WORKOUTS,
  revolutionsPerMinute,
  seconds,
  thresholdShare,
  unixSeconds,
  watts,
  type WorkoutTemplate,
} from '@onyourleft/domain';
import { createSimulator, ftmsTrainer, type SimulatorBench } from '@onyourleft/sensors/simulator';
import {
  activityId,
  lapId,
  openActivityStore,
  recordingSessionId,
  type ActivityStore,
  type ActivitySummary,
  workoutId,
  type WorkoutRecord,
} from '@onyourleft/store';
import {
  ATHLETE_A,
  createStoreHarness,
  seedAthletes,
  type StoreHarness,
} from '@onyourleft/store/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { PRIMARY_BUTTON_SELECTOR } from '../a11y/button-hierarchy';
import { stubAnalysis } from '../analysis/testing';
import { matchHash } from '../shell/routes';
import { tap } from '../design/touch-lock-testing';
import type { RecordingCheckpointStore } from '../recording/recorder';
import { activateWithKeyboard, mount, queryAll, settle, type Mounted } from '../testing/mount';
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
import { WORKOUT_COMPLETE } from '../workout/workout-done-text';
import { END_AND_SAVE, FINISH_AND_SAVE, KEEP_RIDING_WITHOUT } from './WorkoutPanel';

const SET_TARGET_POWER = 0x05;
const SET_SIMULATION = 0x11;
const REQUEST_CONTROL = 0x00;
const STOP = 0x08;
const THRESHOLD = 250;
const FLOOR = 50;

/** The ramp's warm-up, where its nth step (from 1) begins, and its cool-down. */
const WARM_UP = 480;
const stepStarts = (n: number): number => WARM_UP + (n - 1) * 60;
const COOL_DOWN = 600;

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
  /** Every command written to the trainer's control point, in order. */
  readonly written: number[][];
  /** Ride `count` more seconds at 90 rpm, ticking the controller each one. */
  readonly ride: (count: number) => Promise<void>;
}

/**
 * A recording whose checkpoints are kept nowhere: accepted and forgotten, as in
 * `threshold-test-ride.store.test.tsx`. The ride is still recorded in memory.
 */
const UNKEPT_CHECKPOINTS: RecordingCheckpointStore = {
  putRecordingSession: (record) => Promise.resolve(record.id),
  appendRecordingChunk: () => Promise.resolve(0),
  readRecordingSessions: () => Promise.resolve({ sessions: [], unreadable: [] }),
  recoverRecording: () => Promise.resolve(undefined),
  deleteRecordingSession: () => Promise.resolve(false),
};

/**
 * A paired trainer under control, a recording begun, and `id` started.
 *
 * `checkpoints: false` is for a long ride that reads no store back (#4583):
 * each 5 s of ride is otherwise two transactions in the fake IndexedDB, which
 * was over four fifths of the 58-minute case's time.
 */
async function riding(id: string, { checkpoints = true } = {}): Promise<Rig> {
  const { transport, bench } = createSimulator({
    devices: [ftmsTrainer({ id: 'kickr', name: 'KICKR 1F2A', minTargetPower: watts(FLOOR) })],
  });
  const written: number[][] = [];
  let saves = 0;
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
    newSessionId: () => recordingSessionId('a-ride'),
    now: () => bench.now,
    openTrainer: simulatedOpenTrainer(bench, { written }),
    rideSave: {
      // A new id for every save, so a second save is a second ride, never an overwrite.
      newActivityId: () => activityId(`ride-${String((saves += 1))}`),
      newLapId: () => lapId(`lap-${String(saves)}`),
      timeZone: 'Europe/London',
      store: {
        putFinishedRide: (saved) => harness.write(async (store) => store.putFinishedRide(saved)),
      },
    },
  });
  await controller.pair('trainer');
  await controller.requestTrainerControl();
  await controller.start();
  expect(controller.startWorkout(builtIn(id), watts(THRESHOLD))).toBe(true);
  const ride = async (count: number): Promise<void> => {
    for (let each = 0; each < count; each += 1) {
      bench.rider.set({ cadence: revolutionsPerMinute(90) });
      bench.advance(seconds(1));
      await controller.tick(bench.now);
    }
  };
  return { controller, bench, written, ride };
}

/** Ride until the workout's clock reads `at`. */
async function rideTo(on: Rig, at: number): Promise<void> {
  for (let guard = 0; (on.controller.getSnapshot().workout?.elapsedSeconds ?? 0) < at;) {
    if ((guard += 1) > at * 3) throw new Error('the workout did not move on');
    await on.ride(1);
  }
}

/** Every ride the Activities screen would list, read from a fresh connection. */
async function activitiesReadBack(): Promise<ActivitySummary[]> {
  await harness.discard();
  const store = openActivityStore(harness.databaseName);
  opened.push(store);
  return store.listActivitySummaries(ATHLETE_A);
}

/** The Ride screen over the ride. */
async function rideScreen(on: Rig): Promise<void> {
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
}

function button(name: string): HTMLButtonElement {
  const found = queryAll<HTMLButtonElement>(document, 'button').find(
    (each) => each.textContent === name,
  );
  if (found === undefined) throw new Error(`no “${name}” on the screen`);
  return found;
}

/**
 * Until the press's save or discard has landed: the screen hands the
 * controller's promise to nobody, so this waits on what it publishes.
 */
async function landed(on: Rig): Promise<void> {
  for (let turn = 0; ; turn += 1) {
    const now = on.controller.getSnapshot();
    if (now.phase === 'stopped' && !now.stopping && now.saveState !== 'unavailable') return;
    if (turn > 500) throw new Error('the press never landed');
    await settle();
  }
}

/** Whether the ride's end question (#2349) is open, at either step. */
const asked = (): boolean => document.querySelector('[data-oyl-end-ride]') !== null;

/**
 * Every state of the document that says {@link WORKOUT_COMPLETE}, on the card or
 * in a live region, from now on: one that is drawn while the trainer is let go
 * is gone again by the time the ride is saved.
 */
function completions(): { readonly seen: string[]; readonly stop: () => void } {
  const seen: string[] = [];
  const look = (): void => {
    const text = document.body.textContent;
    if (text.includes(WORKOUT_COMPLETE)) seen.push(text);
  };
  const observer = new MutationObserver(look);
  observer.observe(document.body, { childList: true, characterData: true, subtree: true });
  return {
    seen,
    stop: () => {
      look();
      observer.disconnect();
    },
  };
}

/** Whether `octets` is a target the trainer must hold: ERG above its floor. */
const aboveTheFloor = (octets: readonly number[]): boolean =>
  octets[0] === SET_TARGET_POWER && (octets[1] ?? 0) + ((octets[2] ?? 0) << 8) > FLOOR;

describe('the effort ends: the trainer is released at once — D1, #3833', () => {
  it('the ramp: the next write after Stop the test is the release, with no press, and nothing above the floor after', async () => {
    const on = await riding('ramp-test');
    await rideTo(on, stepStarts(6) + 20);
    const mark = on.written.length;
    on.controller.finishTestEffort();
    await on.ride(1);
    // The flat road the cool-down's free ride is ridden on (#3619): grade 0.
    expect(on.written[mark]?.[0]).toBe(SET_SIMULATION);
    await on.ride(COOL_DOWN - 60);
    expect(on.written.slice(mark).filter(aboveTheFloor)).toEqual([]);
    on.controller.dispose();
  });

  it('the 20-minute test: the effort ridden in full, then no target at all', async () => {
    const on = await riding('twenty-minute-test', { checkpoints: false });
    // #3686: the warm-up, the openers, easy, five hard minutes and easy again.
    const effortEndsAt = 600 + 360 + 300 + 300 + 600 + 1200;
    await rideTo(on, effortEndsAt - 5);
    const mark = on.written.length;
    await rideTo(on, effortEndsAt + 120);
    expect(on.controller.getSnapshot().workout?.test?.stage).toBe('cool-down');
    expect(on.written.slice(mark).filter((octets) => octets[0] === SET_TARGET_POWER)).toEqual([]);
    on.controller.dispose();
  });
});

describe('the cool-down: one press saves, and running out saves too — D1, #3833', () => {
  it('runs out with no press: the ride is in Activities, its whole length', async () => {
    const on = await riding('ramp-test');
    await rideTo(on, stepStarts(6) + 20);
    on.controller.finishTestEffort();
    const effortEndedAt = on.controller.getSnapshot().workout?.elapsedSeconds ?? 0;
    await on.ride(COOL_DOWN + 5);
    expect(on.controller.getSnapshot()).toMatchObject({
      phase: 'stopped',
      workout: undefined,
      saveState: 'saved',
    });
    on.controller.dispose();

    const listed = await activitiesReadBack();
    expect(listed).toHaveLength(1);
    // The warm-up, the effort and the whole cool-down, to the second it ran out.
    expect(listed[0]?.elapsedTime).toBeGreaterThanOrEqual(effortEndedAt + COOL_DOWN);
    expect(listed[0]?.elapsedTime).toBeLessThanOrEqual(effortEndedAt + COOL_DOWN + 2);
  });

  it('runs out: one Stop, and no Request Control — the end of the ride owes nothing here (#4297)', async () => {
    // A regression pin, not an owed-Stop case: control lost pauses the
    // workout, so a cool-down can only run out while this app holds the
    // trainer. The save comes a tick later; a loss between the cool-down
    // running out and that tick would end the ride on the owed-Stop path,
    // which is right, and is not what this rides. Here the end of the ride
    // falls through to the ordinary release.
    const on = await riding('ramp-test');
    await rideTo(on, stepStarts(6) + 20);
    on.controller.finishTestEffort();
    const mark = on.written.length;
    await on.ride(COOL_DOWN + 5);
    expect(on.controller.getSnapshot()).toMatchObject({ phase: 'stopped', saveState: 'saved' });
    // Long after the save, so a Stop sent late or on every tick is counted too.
    await on.ride(10);
    const opcodes = on.written.slice(mark).map((octets) => octets[0]);
    expect(opcodes.filter((opcode) => opcode === STOP)).toHaveLength(1);
    expect(opcodes).not.toContain(REQUEST_CONTROL);
    expect(opcodes.at(-1)).toBe(STOP);
    on.controller.dispose();
  });

  it('Finish and save ride, pressed once: one ride, no question, and no second copy when the cool-down would have run out', async () => {
    const on = await riding('ramp-test');
    await rideTo(on, stepStarts(6) + 20);
    on.controller.finishTestEffort();
    await on.ride(30);
    await rideScreen(on);

    // The cool-down screen: one primary, and it is this.
    const primaries = queryAll<HTMLElement>(document, PRIMARY_BUTTON_SELECTOR);
    expect(primaries.map((each) => each.textContent)).toEqual([FINISH_AND_SAVE]);
    expect(button(FINISH_AND_SAVE).getAttribute('type')).toBe('button');

    await activateWithKeyboard(button(FINISH_AND_SAVE));
    await landed(on);
    expect(asked()).toBe(false);
    expect(on.controller.getSnapshot()).toMatchObject({ phase: 'stopped', saveState: 'saved' });
    mounted?.unmount();
    mounted = undefined;
    // Long past where the cool-down would have run out.
    await on.ride(COOL_DOWN + 60);
    on.controller.dispose();
    expect(await activitiesReadBack()).toHaveLength(1);
  });

  it('Discard ride asks once more, and only its second press deletes', async () => {
    const on = await riding('ramp-test');
    await rideTo(on, stepStarts(6) + 20);
    on.controller.finishTestEffort();
    await on.ride(30);
    await rideScreen(on);

    await activateWithKeyboard(button('Discard ride'));
    await settle();
    expect(asked()).toBe(true);
    expect(on.controller.getSnapshot().phase).toBe('recording');
    // While it asks, its *Keep riding* is the one primary.
    expect(
      queryAll<HTMLElement>(document, PRIMARY_BUTTON_SELECTOR).map((each) => each.textContent),
    ).toEqual(['Keep riding']);
    const confirm = queryAll<HTMLButtonElement>(
      document.querySelector('[data-oyl-end-ride]') ?? document,
      'button',
    ).find((each) => each.textContent === 'Discard ride');
    if (confirm === undefined) throw new Error('no second Discard ride');
    await activateWithKeyboard(confirm);
    await landed(on);
    expect(on.controller.getSnapshot().saveState).toBe('discarded');
    on.controller.dispose();
    expect(await activitiesReadBack()).toEqual([]);
  });
});

describe('the cool-down runs out under an open question, or a locked tap — #4187', () => {
  it('the discard question open as it runs out: nothing saved, and the second Discard ride deletes', async () => {
    const on = await riding('ramp-test');
    await rideTo(on, stepStarts(6) + 20);
    on.controller.finishTestEffort();
    await on.ride(30);
    on.controller.armStop();
    on.controller.armDiscard();
    expect(on.controller.getSnapshot().discardArmed).toBe(true);

    // Long past where the cool-down runs out: the save waits for the answer.
    await on.ride(COOL_DOWN + 5);
    expect(on.controller.getSnapshot()).toMatchObject({ phase: 'recording', discardArmed: true });

    expect(await on.controller.confirmDiscard()).toBe(true);
    expect(on.controller.getSnapshot().saveState).toBe('discarded');
    on.controller.dispose();
    expect(await activitiesReadBack()).toEqual([]);
  });

  it('the Stop question open as it runs out: it waits, and Keep riding lets the next second save', async () => {
    const on = await riding('ramp-test');
    await rideTo(on, stepStarts(6) + 20);
    on.controller.finishTestEffort();
    await on.ride(30);
    on.controller.armStop();

    await on.ride(COOL_DOWN + 5);
    expect(on.controller.getSnapshot()).toMatchObject({ phase: 'recording', stopArmed: true });

    on.controller.cancelStop();
    await on.ride(1);
    expect(on.controller.getSnapshot()).toMatchObject({ phase: 'stopped', saveState: 'saved' });
    on.controller.dispose();
    expect(await activitiesReadBack()).toHaveLength(1);
  });

  it('under the touch lock, a tap on Finish and save ride does nothing, and the cool-down still ends and saves', async () => {
    const on = await riding('ramp-test');
    await rideTo(on, stepStarts(6) + 20);
    on.controller.finishTestEffort();
    await on.ride(30);
    on.controller.lockTouch();
    await rideScreen(on);

    tap(button(FINISH_AND_SAVE));
    await settle();
    // Not dropped: the workout, and the cool-down that ends the ride, ride on.
    expect(on.controller.getSnapshot()).toMatchObject({
      phase: 'recording',
      touchLocked: true,
      workout: { test: { stage: 'cool-down' } },
    });
    mounted?.unmount();
    mounted = undefined;

    await on.ride(COOL_DOWN);
    expect(on.controller.getSnapshot()).toMatchObject({ phase: 'stopped', saveState: 'saved' });
    on.controller.dispose();
    expect(await activitiesReadBack()).toHaveLength(1);
  });
});

describe('an ordinary workout: End workout and save — D1, #3833', () => {
  it('one press: the trainer released, the ride in Activities, and no question asked', async () => {
    const on = await riding('sweet-spot-3x12');
    await rideTo(on, 300);
    await rideScreen(on);
    const mark = on.written.length;

    await activateWithKeyboard(button(END_AND_SAVE));
    await landed(on);
    expect(asked()).toBe(false);
    expect(on.controller.getSnapshot()).toMatchObject({
      phase: 'stopped',
      workout: undefined,
      saveState: 'saved',
    });
    // Released: something was sent, and none of it is a target to hold.
    const after = on.written.slice(mark);
    expect(after.length).toBeGreaterThan(0);
    expect(after.filter(aboveTheFloor)).toEqual([]);
    on.controller.dispose();

    const listed = await activitiesReadBack();
    expect(listed).toHaveLength(1);
    expect(listed[0]?.elapsedTime).toBeGreaterThanOrEqual(300);
  });

  it('Keep riding without the workout, under More: the ride records on, and nothing is saved', async () => {
    const on = await riding('sweet-spot-3x12');
    await rideTo(on, 300);
    await rideScreen(on);

    const more = document.querySelector<HTMLDetailsElement>('[data-oyl-workout-more]');
    if (more === null) throw new Error('no More');
    // Closed, its control is not in the document (`WorkoutPanel` §`KeepRidingWithout`).
    expect(() => button(KEEP_RIDING_WITHOUT)).toThrow();
    more.open = true;
    more.dispatchEvent(new Event('toggle'));
    await settle();
    await activateWithKeyboard(button(KEEP_RIDING_WITHOUT));
    await settle();
    expect(asked()).toBe(false);
    expect(on.controller.getSnapshot()).toMatchObject({ phase: 'recording', workout: undefined });
    await on.ride(5);
    expect(on.controller.getSnapshot().phase).toBe('recording');
    on.controller.dispose();
    expect(await activitiesReadBack()).toEqual([]);
  });

  it('run to its end, it saves nothing by itself: only a test’s cool-down does', async () => {
    const on = await riding('sweet-spot-3x12');
    const short: WorkoutRecord = {
      id: workoutId('three-minutes'),
      createdBy: ATHLETE_A,
      name: 'Three minutes',
      workout: {
        name: 'Three minutes',
        blocks: [{ kind: 'steady', seconds: seconds(180), target: thresholdShare(0.6) }],
      },
      createdAt: unixSeconds(1),
      updatedAt: unixSeconds(1),
    };
    on.controller.endWorkout();
    expect(on.controller.startWorkout(short, watts(THRESHOLD))).toBe(true);
    await on.ride(200);
    expect(on.controller.getSnapshot()).toMatchObject({
      phase: 'recording',
      workout: { status: 'finished' },
    });
    on.controller.dispose();
    expect(await activitiesReadBack()).toEqual([]);
  });

  it('a ride with no workout keeps Stop and its question', async () => {
    const on = await riding('sweet-spot-3x12');
    await rideTo(on, 60);
    on.controller.endWorkout();
    await on.ride(1);
    await rideScreen(on);
    expect(() => button(END_AND_SAVE)).toThrow();
    await activateWithKeyboard(button('Stop'));
    await settle();
    expect(asked()).toBe(true);
    expect(on.controller.getSnapshot().phase).toBe('recording');
    // And the controller's one-press save is refused without a workout.
    await on.controller.finishAndSave();
    expect(on.controller.getSnapshot().phase).toBe('recording');
    on.controller.dispose();
  });
});

describe('only a workout ridden to its end is complete — #3669', () => {
  /** Press `name` in the ride's end question, which has buttons the page also has. */
  const answer = async (name: string): Promise<void> => {
    const found = queryAll<HTMLButtonElement>(
      document.querySelector('[data-oyl-end-ride]') ?? document,
      'button',
    ).find((each) => each.textContent === name);
    if (found === undefined) throw new Error(`the question has no “${name}”`);
    await activateWithKeyboard(found);
  };

  it.each([
    ['End workout and save', async () => activateWithKeyboard(button(END_AND_SAVE))],
    [
      'Stop, then Save ride',
      async () => {
        await activateWithKeyboard(button('Stop'));
        await settle();
        await answer('Save ride');
      },
    ],
  ])('%s, part way through: never drawn or said as complete', async (_name, press) => {
    const on = await riding('sweet-spot-3x12');
    await rideTo(on, 30);
    await rideScreen(on);
    const watched = completions();
    await press();
    await landed(on);
    await settle();
    watched.stop();
    expect(watched.seen).toEqual([]);
    expect(on.controller.getSnapshot()).toMatchObject({ phase: 'stopped', saveState: 'saved' });
    on.controller.dispose();
  });

  it('ridden to its last second on the same screen, it is both drawn and said', async () => {
    const on = await riding('sweet-spot-3x12', { checkpoints: false });
    const total = on.controller.getSnapshot().workout?.totalSeconds ?? 0;
    await rideTo(on, total - 2);
    await rideScreen(on);
    const watched = completions();
    await on.ride(4);
    await settle();
    watched.stop();
    expect(watched.seen.length).toBeGreaterThan(0);
    expect(document.querySelector('[data-oyl-announcer="ride"]')?.textContent).toContain(
      WORKOUT_COMPLETE,
    );
    on.controller.dispose();
  });
});
