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
import {
  activityId,
  lapId,
  recordingSessionId,
  workoutId,
  type AthleteRecord,
  type WorkoutRecord,
} from '@onyourleft/store';
import {
  ATHLETE_A,
  createStoreHarness,
  seedAthletes,
  type StoreHarness,
} from '@onyourleft/store/testing';
import type { JSX } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { PRIMARY_BUTTON_SELECTOR } from '../a11y/button-hierarchy';
import { stubAnalysis } from '../analysis/testing';
import { activateWithKeyboard, mount, queryAll, settle, type Mounted } from '../testing/mount';
import { RideView } from '../views/RideView';
import {
  announceChangedBySync,
  markChangedBySync,
  marksChangedBySync,
  SYNC_CHANGED_WORKOUTS_STORAGE_KEY,
  workoutsChangedBySync,
} from '../workouts/changed-by-sync';
import { changedBySyncSentence } from '../workouts/changed-by-sync-sentence';
import { STALE_LIST_WAIT_MS } from '../workouts/use-changed-by-sync';
import { workoutStub } from '../workouts/testing';
import { createRideController, type RideController, type RideSavePort } from './controller';
import { simulatedOpenTrainer } from './simulated-trainer-testing';
import { FROM_WORKOUTS, START, WORKOUT_TRAINER_PROMISE } from './WorkoutPanel';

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

/**
 * Long enough into {@link STEPS} for its hard step's target to be reached: a rise is sent in steps
 * the trainer confirms one by one (#4552), and this is 40 seconds into the 60-second step.
 */
const INTO_THE_HARD_STEP_SECONDS = 100;

/** A ride save that keeps nothing and answers saved — the result card's way in. */
let saves = 0;
const SAVES: RideSavePort = {
  // A new id for each ride, as production's are: which ride a card is for matters here.
  newActivityId: () => activityId(`ride-${String((saves += 1))}`),
  newLapId: () => lapId('the-last-lap'),
  timeZone: 'Europe/London',
  store: { putFinishedRide: async (ride) => Promise.resolve(ride.activity.id) },
};

/** What the Ride screen says over a ride that stopped and saved (`RideView.tsx` §`SaveNotice`). */
const SAVED_BANNER = 'The ride is stopped and saved to your activities.';
/** The result card's heading (`RideResultCard.tsx`). */
const RESULT_CARD = 'Ride saved';

/** The Ride screen over the real controller, with a paired trainer that has granted nothing. */
async function onTheScreen(
  options: {
    readonly refuseControl?: boolean;
    /** Ride this many seconds, stop and save BEFORE the screen opens — the tablet check of 2026-12-02. */
    readonly savedRideFirst?: number;
    /** The address's query, as the Workouts screen's *Ride it* sends it. */
    readonly query?: string;
    /** The rider's threshold; 250 W when absent. */
    readonly athlete?: Pick<AthleteRecord, 'thresholdPower'>;
    /** The least the trainer says it accepts, in watts. */
    readonly minTargetPower?: number;
    /** A ride being recorded when the screen opens, with no workout in it. */
    readonly recordingFirst?: boolean;
  } = {},
) {
  const { transport, bench } = createSimulator({
    devices: [
      ftmsTrainer({
        id: 'kickr',
        name: 'KICKR 1F2A',
        ...(options.minTargetPower === undefined
          ? {}
          : { minTargetPower: watts(options.minTargetPower) }),
      }),
    ],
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
    rideSave: SAVES,
  });
  await controller.pair('trainer');
  if (options.savedRideFirst !== undefined) {
    await controller.start();
    for (let second = 0; second < options.savedRideFirst; second += 1) {
      bench.advance(seconds(1));
      await controller.tick(bench.now);
    }
    controller.armStop();
    await controller.confirmStop();
    expect(controller.getSnapshot().saveState).toBe('saved');
  }
  if (options.recordingFirst === true) await controller.start();
  expect(controller.getSnapshot().trainer.hasControl).toBe(false);
  /** This device's saved workouts, the same store on every opening. */
  const workouts = workoutStub(ATHLETE_A, [STEPS]);
  const view = (query: string | undefined, athlete: typeof options.athlete): JSX.Element => (
    <RideView
      controller={controller}
      workouts={workouts}
      analysis={stubAnalysis(ATHLETE_A, [], {
        id: ATHLETE_A,
        displayName: 'A',
        createdAt: unixSeconds(1),
        thresholdPower: watts(250),
        ...athlete,
      })}
      query={query}
    />
  );
  /** The Ride screen mounted again at `query`, as Back or a link to it mounts it. */
  const open = async (query: string | undefined): Promise<void> => {
    mounted?.unmount();
    mounted = await mount(view(query, options.athlete));
    await settle();
  };
  /** The SAME screen, with another threshold read for the rider. */
  const withAthlete = async (
    athlete: typeof options.athlete,
    query: string | undefined,
  ): Promise<void> => {
    await mounted?.rerender(view(query, athlete));
    await settle();
  };
  await open(options.query);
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
  /** Every read of the saved workouts waits until the function this answers is called. */
  const holdLists = (): (() => void) => {
    const list = workouts.store.listWorkouts.bind(workouts.store);
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    workouts.store.listWorkouts = async (...args) => {
      await held;
      return list(...args);
    };
    return () => {
      workouts.store.listWorkouts = list;
      release();
    };
  };
  return { controller, written, ride, targets, open, withAthlete, workouts, holdLists };
}

/**
 * The ready-to-ride card's *Start* — D4, #3836: on the idle screen, the
 * workout the address loaded is started from there. Matched whole, so
 * *Start a new ride* and *Start recording* are never taken for it.
 */
function start(): HTMLButtonElement {
  const found = queryAll<HTMLButtonElement>(document, 'button').find(
    (each) => each.textContent === START,
  );
  if (found === undefined) throw new Error('no Start');
  return found;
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

  it('from a ride stopped and saved, one press starts a new recording and the workout, and clears the saved ride off the screen — the tablet check of 2026-12-02', async () => {
    const screen = await onTheScreen({ savedRideFirst: 5 });
    // Before: the saved ride's banner and result card, as the owner saw them.
    expect(document.body.textContent).toContain(SAVED_BANNER);
    expect(document.body.textContent).toContain(RESULT_CARD);

    await activateWithKeyboard(button('Ride Steps'));
    await until(
      () => screen.controller.getSnapshot().workout?.status === 'running',
      'the workout running',
    );
    await screen.ride(3);

    const text = document.body.textContent ?? '';
    // The workout's clock runs, as the rider reads it on the panel.
    const elapsed = /Riding — (\d+) s of/u.exec(text)?.[1];
    expect(Number(elapsed)).toBeGreaterThanOrEqual(2);
    // The first step's target reached the trainer.
    expect(screen.targets()[0]).toBe(100);
    // The last ride is gone from the screen: this is the workout's ride.
    expect(text).not.toContain(SAVED_BANNER);
    expect(text).not.toContain(RESULT_CARD);
    expect(screen.controller.getSnapshot().phase).toBe('recording');
  });

  it('opening a workout from Workouts over a saved ride shows the workout, not the last ride — the owner, 2026-12-02', async () => {
    // *Ride it* on the Workouts screen: the Ride screen opened with a built-in in its address.
    await onTheScreen({
      savedRideFirst: 5,
      query: 'workout=built-in%3Aendurance-gentle-surges',
    });
    const text = document.body.textContent ?? '';
    expect(text).not.toContain(SAVED_BANNER);
    expect(text).not.toContain(RESULT_CARD);
    // What the screen shows instead: the workout and where it may start.
    expect(start()).toBeDefined();
    expect(button('Skip warm-up')).toBeDefined();
    expect(text).toContain('Start later in it');
  });

  it('a workout opened from Workouts, ridden and stopped, keeps its own saved card on the screen', async () => {
    // Putting the last ride away is done once, on opening — never to the
    // ride the rider has just finished on this same screen.
    const screen = await onTheScreen({ query: 'workout=built-in%3Aendurance-gentle-surges' });
    await activateWithKeyboard(start());
    await until(
      () => screen.controller.getSnapshot().workout?.status === 'running',
      'the workout running',
    );
    await screen.ride(3);
    screen.controller.armStop();
    await screen.controller.confirmStop();
    await settle();
    expect(screen.controller.getSnapshot().saveState).toBe('saved');
    const text = document.body.textContent ?? '';
    expect(text).toContain(SAVED_BANNER);
    expect(text).toContain(RESULT_CARD);
  });

  it('Open this ride and Back to the same workout address keeps the card of the workout ridden there — #3626’s review', async () => {
    const screen = await onTheScreen({ query: 'workout=built-in%3Aendurance-gentle-surges' });
    await activateWithKeyboard(start());
    await until(
      () => screen.controller.getSnapshot().workout?.status === 'running',
      'the workout running',
    );
    await screen.ride(3);
    screen.controller.armStop();
    await screen.controller.confirmStop();
    // *Open this ride* leaves the screen; Back mounts it again at the same address.
    await screen.open('workout=built-in%3Aendurance-gentle-surges');

    expect(screen.controller.getSnapshot().phase).toBe('stopped');
    const text = document.body.textContent ?? '';
    expect(text).toContain(SAVED_BANNER);
    expect(text).toContain(RESULT_CARD);
  });

  it('a ride recorded since on the plain Ride screen is the previous ride again, and the workout address puts it away', async () => {
    const screen = await onTheScreen({ query: 'workout=built-in%3Aendurance-gentle-surges' });
    await activateWithKeyboard(start());
    await until(
      () => screen.controller.getSnapshot().workout?.status === 'running',
      'the workout running',
    );
    await screen.ride(2);
    screen.controller.armStop();
    await screen.controller.confirmStop();
    // A free ride on the Ride screen with no workout in its address.
    await screen.open(undefined);
    await activateWithKeyboard(button('Start a new ride'));
    await until(() => screen.controller.getSnapshot().phase === 'idle', 'the ride put away');
    await screen.controller.start();
    await screen.ride(2);
    screen.controller.armStop();
    await screen.controller.confirmStop();
    expect(screen.controller.getSnapshot().saveState).toBe('saved');

    await screen.open('workout=built-in%3Aendurance-gentle-surges');
    await until(() => screen.controller.getSnapshot().phase === 'idle', 'the free ride put away');
    const text = document.body.textContent ?? '';
    expect(text).not.toContain(SAVED_BANNER);
    expect(text).not.toContain(RESULT_CARD);
  });

  it('a workout ride carried on and stopped on the plain Ride screen was not stopped on the workout’s, and the workout address puts it away', async () => {
    const screen = await onTheScreen({ query: 'workout=built-in%3Aendurance-gentle-surges' });
    await activateWithKeyboard(start());
    await until(
      () => screen.controller.getSnapshot().workout?.status === 'running',
      'the workout running',
    );
    // Off to the plain Ride screen mid-ride, and stopped there.
    await screen.open(undefined);
    await screen.ride(2);
    screen.controller.armStop();
    await screen.controller.confirmStop();
    expect(screen.controller.getSnapshot().saveState).toBe('saved');

    await screen.open('workout=built-in%3Aendurance-gentle-surges');
    await until(() => screen.controller.getSnapshot().phase === 'idle', 'the ride put away');
    expect(document.body.textContent).not.toContain(RESULT_CARD);
  });

  it('a workout ride discarded leaves no mark: the next ride, saved on the game screen, is put away by the workout address — #3626’s re-review', async () => {
    const screen = await onTheScreen({ query: 'workout=built-in%3Aendurance-gentle-surges' });
    await activateWithKeyboard(start());
    await until(
      () => screen.controller.getSnapshot().workout?.status === 'running',
      'the workout running',
    );
    await screen.ride(2);
    screen.controller.armStop();
    screen.controller.armDiscard();
    expect(await screen.controller.confirmDiscard()).toBe(true);
    await settle();
    expect(screen.controller.getSnapshot().saveState).toBe('discarded');

    // The game screen: the Ride screen is not mounted while that ride is ridden.
    mounted?.unmount();
    mounted = undefined;
    expect(await screen.controller.startNewRide()).toBe(true);
    await screen.controller.start();
    await screen.ride(2);
    screen.controller.armStop();
    await screen.controller.confirmStop();
    expect(screen.controller.getSnapshot().saveState).toBe('saved');

    await screen.open('workout=built-in%3Aendurance-gentle-surges');
    await until(() => screen.controller.getSnapshot().phase === 'idle', 'the game ride put away');
    expect(document.body.textContent).not.toContain(RESULT_CARD);
  });
});

describe('the ready-to-ride card’s Start — D4, #3836', () => {
  it('one press starts the recording AND the workout, read back from the controller', async () => {
    const screen = await onTheScreen({ query: 'workout=built-in%3Aendurance-gentle-surges' });
    expect(screen.controller.getSnapshot().phase).toBe('idle');
    // The one primary is Start; a plain recording is not offered beside it.
    expect(
      queryAll<HTMLButtonElement>(document, 'button').filter(
        (each) => each.textContent === 'Start recording',
      ),
    ).toEqual([]);

    await activateWithKeyboard(start());
    await until(
      () => screen.controller.getSnapshot().workout?.status === 'running',
      'the workout running',
    );
    const snapshot = screen.controller.getSnapshot();
    // Both halves of the one press: the recording, and the workout on it.
    expect(snapshot.phase).toBe('recording');
    expect(snapshot.workout?.status).toBe('running');
    expect(snapshot.workout?.name).toBe('Endurance with gentle surges');
    expect(snapshot.trainer.hasControl).toBe(true);
    await screen.ride(2);
    expect(screen.targets().length).toBeGreaterThan(0);
  });

  it('with no workout in the address, Start recording is the primary and starts a ride with no workout', async () => {
    const screen = await onTheScreen();
    expect(document.querySelector('[data-oyl-ready-to-ride]')).toBeNull();
    const plain = button('Start recording');
    expect(plain.matches(PRIMARY_BUTTON_SELECTOR)).toBe(true);
    await activateWithKeyboard(plain);
    await until(() => screen.controller.getSnapshot().phase === 'recording', 'recording');
    expect(screen.controller.getSnapshot().workout).toBeUndefined();
  });
});

describe('a saved workout sent from Workouts — #3667', () => {
  const ADDRESS = 'workout=saved-w-steps';

  it('arriving writes nothing to the trainer and starts nothing; one Start press rides it', async () => {
    const screen = await onTheScreen({ query: ADDRESS });
    // Offered, and time passes on the screen without a press.
    await until(() => document.querySelector('[data-oyl-ready-to-ride]') !== null, 'the card');
    await screen.ride(5);
    expect(screen.written).toEqual([]);
    expect(screen.controller.getSnapshot().phase).toBe('idle');
    expect(screen.controller.getSnapshot().workout).toBeUndefined();
    expect(screen.controller.getSnapshot().trainer.hasControl).toBe(false);

    await activateWithKeyboard(start());
    await until(
      () => screen.controller.getSnapshot().workout?.status === 'running',
      'the workout running',
    );
    await screen.ride(2);
    expect(screen.controller.getSnapshot().workout?.name).toBe('Steps');
    const opcodes = screen.written.map((octets) => octets[0]);
    expect(opcodes.filter((opcode) => opcode === REQUEST_CONTROL)).toHaveLength(1);
    expect(opcodes[0]).toBe(REQUEST_CONTROL);
    // The warm-up's 0.4 of 250 W.
    expect(screen.targets().at(-1)).toBe(100);
  });

  it('puts the last ride’s card away on opening, and keeps the card of the workout ridden there', async () => {
    const screen = await onTheScreen({ savedRideFirst: 5, query: ADDRESS });
    await until(() => screen.controller.getSnapshot().phase === 'idle', 'the last ride put away');
    expect(document.body.textContent).not.toContain(RESULT_CARD);
    await activateWithKeyboard(start());
    await until(
      () => screen.controller.getSnapshot().workout?.status === 'running',
      'the workout running',
    );
    await screen.ride(3);
    screen.controller.armStop();
    await screen.controller.confirmStop();
    // *Open this ride*, and Back to the same address.
    await screen.open(ADDRESS);
    await settle();
    expect(screen.controller.getSnapshot().phase).toBe('stopped');
    expect(document.body.textContent).toContain(RESULT_CARD);
  });
});

describe('the last ride’s card, over an address with no workout to offer — #4663', () => {
  it.each([
    ['names no saved workout', 'workout=saved-gone', 'was not found among your saved workouts'],
    [
      'asks for a built-in it cannot be',
      'workout=built-in%3Asweet-spot-3x12&intensity=40',
      'cannot be ridden as it was asked for',
    ],
  ])('stays where the address %s', async (_, query, warning) => {
    const screen = await onTheScreen({ savedRideFirst: 5, query });
    await until(() => (document.body.textContent ?? '').includes(warning), 'the warning');
    await screen.ride(0);
    expect(screen.controller.getSnapshot().phase).toBe('stopped');
    expect(document.body.textContent).toContain(RESULT_CARD);
  });

  it('stays when a threshold set since turns the refused built-in into an offered one', async () => {
    const query = 'workout=built-in%3Aramp-test&from=190';
    const screen = await onTheScreen({
      savedRideFirst: 5,
      query,
      athlete: { thresholdPower: watts(150) },
    });
    await until(
      () => (document.body.textContent ?? '').includes('cannot be ridden as it was asked for'),
      'the refusal',
    );
    // The same screen, not a new one: only the rider's threshold is another.
    await screen.withAthlete({ thresholdPower: watts(250) }, query);
    await until(
      () => !(document.body.textContent ?? '').includes('cannot be ridden as it was asked for'),
      'the workout offered',
    );
    expect(screen.controller.getSnapshot().phase).toBe('stopped');
    expect(document.body.textContent).toContain(RESULT_CARD);
  });

  it('stays for a workout that a sync took away while it was ridden, once it is back', async () => {
    const ADDRESS = 'workout=saved-w-steps';
    const screen = await onTheScreen({ query: ADDRESS });
    await activateWithKeyboard(start());
    await until(
      () => screen.controller.getSnapshot().workout?.status === 'running',
      'the workout running',
    );
    await screen.workouts.store.deleteWorkout(ATHLETE_A, STEPS.id);
    announceChangedBySync();
    // The rider keeps riding without it, so the panel says what became of it.
    screen.controller.endWorkout();
    await until(
      () => (document.body.textContent ?? '').includes('was not found among your saved workouts'),
      'the warning',
    );
    await screen.ride(3);
    screen.controller.armStop();
    await screen.controller.confirmStop();
    await screen.workouts.store.putWorkout(STEPS);
    // *Open this ride*, and Back to the same address.
    await screen.open(ADDRESS);
    await settle();
    expect(screen.controller.getSnapshot().phase).toBe('stopped');
    expect(document.body.textContent).toContain(RESULT_CARD);
  });

  it('is put away each time the same screen comes back to the workout’s address — #4699', async () => {
    const ADDRESS = 'workout=saved-w-steps';
    const screen = await onTheScreen({ query: ADDRESS });
    await until(() => document.querySelector('[data-oyl-ready-to-ride]') !== null, 'the card');
    // The SAME screen, never mounted again: the address without the workout, a
    // ride there, and the workout's address again.
    await screen.withAthlete(undefined, undefined);
    await activateWithKeyboard(button('Start recording'));
    await until(() => screen.controller.getSnapshot().phase === 'recording', 'recording');
    await screen.ride(3);
    screen.controller.armStop();
    await screen.controller.confirmStop();
    await settle();
    expect(document.body.textContent).toContain(RESULT_CARD);
    await screen.withAthlete(undefined, ADDRESS);
    await until(() => screen.controller.getSnapshot().phase === 'idle', 'that ride put away');
    expect(document.body.textContent).not.toContain(RESULT_CARD);
  });

  it('a ride ridden there is an ordinary one: the next workout’s address puts its card away', async () => {
    const screen = await onTheScreen({ query: 'workout=saved-gone' });
    await activateWithKeyboard(button('Start recording'));
    await until(() => screen.controller.getSnapshot().phase === 'recording', 'recording');
    await screen.ride(3);
    screen.controller.armStop();
    await screen.controller.confirmStop();
    await screen.open('workout=saved-w-steps');
    await until(() => screen.controller.getSnapshot().phase === 'idle', 'that ride put away');
    expect(document.body.textContent).not.toContain(RESULT_CARD);
  });
});

describe('the screen while a workout runs, on the real controller — D4, #3837', () => {
  /** Whether each thing D4 puts away is on the screen, by role and name. */
  const shown = (): Record<'ergForm' | 'lap' | 'sensors', boolean> => {
    const names = queryAll<HTMLButtonElement>(document, 'button').map((each) => each.textContent);
    return {
      ergForm: names.includes('Set target') || names.includes('End ERG'),
      lap: names.includes('Lap'),
      sensors: queryAll(document, 'h2').some((each) => each.textContent === 'Sensors'),
    };
  };

  it('puts the ERG form, Lap and Sensors away while the workout runs, and Keep riding without it brings them back', async () => {
    const screen = await onTheScreen({ query: 'workout=built-in%3Aendurance-gentle-surges' });
    await activateWithKeyboard(start());
    await until(
      () => screen.controller.getSnapshot().workout?.status === 'running',
      'the workout running',
    );
    await screen.ride(2);
    expect(shown()).toEqual({ ergForm: false, lap: false, sensors: false });
    expect(document.querySelector('[data-oyl-workout-control]')).not.toBeNull();

    const more = document.querySelector<HTMLDetailsElement>('[data-oyl-workout-more]');
    if (more === null) throw new Error('no More');
    more.open = true;
    more.dispatchEvent(new Event('toggle'));
    await settle();
    await activateWithKeyboard(button('Keep riding without the workout'));
    await until(() => screen.controller.getSnapshot().workout === undefined, 'the workout ended');
    await screen.ride(1);
    // The ride records on, with the trainer still this app's.
    expect(screen.controller.getSnapshot().phase).toBe('recording');
    expect(screen.controller.getSnapshot().trainer.hasControl).toBe(true);
    expect(shown()).toEqual({ ergForm: true, lap: true, sensors: true });
    expect(document.querySelector('[data-oyl-workout-control]')).toBeNull();
  });

  it('hiding and showing the ERG form writes nothing to the trainer', async () => {
    const screen = await onTheScreen({ query: 'workout=built-in%3Aendurance-gentle-surges' });
    await activateWithKeyboard(start());
    await until(
      () => screen.controller.getSnapshot().workout?.status === 'running',
      'the workout running',
    );
    await screen.ride(2);
    // The screen opened again mid-workout, the form hidden: no write.
    const before = screen.written.length;
    await screen.open('workout=built-in%3Aendurance-gentle-surges');
    expect(shown().ergForm).toBe(false);
    expect(screen.written.length).toBe(before);

    // The workout ended — its own release is the end's write, not the form's.
    screen.controller.endWorkout();
    await settle();
    await until(() => shown().ergForm, 'the ERG form back');
    const released = screen.written.length;
    // The screen opened again with the form shown: still no write.
    await screen.open('workout=built-in%3Aendurance-gentle-surges');
    expect(shown().ergForm).toBe(true);
    await settle();
    expect(screen.written.length).toBe(released);
  });
});

describe('a saved workout a sync changed since it was last started', () => {
  afterEach(() => {
    localStorage.removeItem(SYNC_CHANGED_WORKOUTS_STORAGE_KEY);
  });

  /** The sentence on the screen, or `undefined`. */
  const line = (): HTMLElement | undefined =>
    queryAll<HTMLElement>(document, '[data-oyl-changed-by-sync]')[0];

  /** One press on *Ride Steps*, ridden for five seconds: every octet the trainer was sent. */
  async function riddenFromOnePress(): Promise<number[][]> {
    const screen = await onTheScreen();
    await activateWithKeyboard(button('Ride Steps'));
    await until(
      () => screen.controller.getSnapshot().workout?.status === 'running',
      'the workout running',
    );
    await screen.ride(5);
    return screen.written.map((octets) => [...octets]);
  }

  it('says nothing on the row of a workout no sync changed', async () => {
    await onTheScreen();
    expect(line()).toBeUndefined();
    expect(document.body.textContent).not.toContain('A sync changed this workout');
  });

  it('says so on its row, with the hardest target it sets in watts, kept on the screen before any press', async () => {
    // Marked as the sync marks it, in this device's own storage.
    markChangedBySync(localStorage, STEPS.id, STEPS.updatedAt);
    await onTheScreen();
    // 0.8 of a 250 W threshold is the hardest of its two steps.
    expect(line()?.textContent).toBe(changedBySyncSentence(watts(200)));
    expect(line()?.textContent).toBe(
      'A sync changed this workout: its hardest target is now 200 W.',
    );
    expect(line()?.hasAttribute('data-oyl-kept-visible')).toBe(true);
    // And it is what the row's own Ride is described by.
    expect(button('Ride Steps').getAttribute('aria-describedby')).toBe(line()?.id);
  });

  it('sends the trainer the same octets whether the workout is marked or not', async () => {
    const unmarked = await riddenFromOnePress();
    mounted?.unmount();
    mounted = undefined;
    markChangedBySync(localStorage, STEPS.id, STEPS.updatedAt);
    const marked = await riddenFromOnePress();
    // Not vacuous: control was asked for and a target was set.
    expect(unmarked.map((octets) => octets[0])).toContain(SET_TARGET_POWER);
    expect(marked).toStrictEqual(unmarked);
  });

  it('keeps the mark until the workout is started, and the sentence is gone the next time the list is shown', async () => {
    markChangedBySync(localStorage, STEPS.id, STEPS.updatedAt);
    const screen = await onTheScreen();
    expect([...workoutsChangedBySync(localStorage)]).toStrictEqual([STEPS.id]);

    await activateWithKeyboard(button('Ride Steps'));
    await until(
      () => screen.controller.getSnapshot().workout?.status === 'running',
      'the workout running',
    );
    await screen.ride(1);
    // Read back from the storage a later screen reads, not from this one's state.
    expect([...workoutsChangedBySync(localStorage)]).toStrictEqual([]);
    // The hardest target the sentence named is the hardest this workout sets.
    await screen.ride(INTO_THE_HARD_STEP_SECONDS);
    expect(Math.max(...screen.targets())).toBe(200);
  });

  it('takes the sentence off the row in the same visit, once the workout it described has been started', async () => {
    markChangedBySync(localStorage, STEPS.id, STEPS.updatedAt);
    const screen = await onTheScreen();
    expect(line()).toBeDefined();
    await activateWithKeyboard(button('Ride Steps'));
    await until(
      () => screen.controller.getSnapshot().workout?.status === 'running',
      'the workout running',
    );
    screen.controller.endWorkout();
    await until(
      () =>
        queryAll<HTMLButtonElement>(document, 'button').some((each) =>
          (each.textContent ?? '').startsWith('Ride Steps'),
        ),
      'the list back',
    );
    // The same mount, listing again: the row no longer says it.
    expect(line()).toBeUndefined();
    expect(button('Ride Steps').hasAttribute('aria-describedby')).toBe(false);
  });

  it('keeps a mark made while the list was on screen, when the row pressed never showed it, and shows it on the next visit', async () => {
    const screen = await onTheScreen();
    expect(line()).toBeUndefined();
    // Marked as a sync marks it, with this list already on the screen and
    // not told: the row still shows no sentence.
    markChangedBySync(localStorage, STEPS.id, STEPS.updatedAt);
    await settle();
    expect(line()).toBeUndefined();

    await activateWithKeyboard(button('Ride Steps'));
    await until(
      () => screen.controller.getSnapshot().workout?.status === 'running',
      'the workout running',
    );
    await screen.ride(1);
    // Never shown, so not taken away: read back from the device's storage.
    expect([...workoutsChangedBySync(localStorage)]).toStrictEqual([STEPS.id]);

    screen.controller.endWorkout();
    await settle();
    await screen.open(undefined);
    expect(line()?.textContent).toBe(changedBySyncSentence(watts(200)));
    expect(button('Ride Steps').getAttribute('aria-describedby')).toBe(line()?.id);
  });

  /** *Steps* as a sync replaces it: a later version, whose hardest step is all of the threshold. */
  const REPLACED: WorkoutRecord = {
    ...STEPS,
    workout: { name: 'Steps', blocks: [step(60, 0.4, 'Warm-up'), step(60, 1)] },
    updatedAt: unixSeconds(STEPS.updatedAt + 1),
  };
  const running = (screen: Awaited<ReturnType<typeof onTheScreen>>) =>
    until(
      () => screen.controller.getSnapshot().workout?.status === 'running',
      'the workout running',
    );

  it('lists a workout again when a sync replaces it with the list on screen: its sentence, and the workout the press then rides', async () => {
    const screen = await onTheScreen();
    expect(line()).toBeUndefined();
    // What the sync does, in its order: the mark, the workout, the word.
    markChangedBySync(localStorage, STEPS.id, REPLACED.updatedAt);
    await screen.workouts.store.putWorkout(REPLACED);
    announceChangedBySync();
    await until(() => line() !== undefined, 'the sentence');
    // The number is the replaced workout's: all of a 250 W threshold.
    expect(line()?.textContent).toBe(changedBySyncSentence(watts(250)));

    await activateWithKeyboard(button('Ride Steps'));
    await running(screen);
    await screen.ride(INTO_THE_HARD_STEP_SECONDS);
    // The workout ridden is the one the sentence was worked out from.
    expect(Math.max(...screen.targets())).toBe(250);
    // Shown, then started: the mark is gone.
    expect([...workoutsChangedBySync(localStorage)]).toStrictEqual([]);
  });

  it('shows no sentence for a version the list does not hold yet, and a press in that gap keeps the mark', async () => {
    const screen = await onTheScreen();
    const release = screen.holdLists();
    // The sync has marked, written and said so; this list's read is not back.
    markChangedBySync(localStorage, STEPS.id, REPLACED.updatedAt);
    await screen.workouts.store.putWorkout(REPLACED);
    announceChangedBySync();
    await settle();
    // The row still holds the record listed before: not the version marked,
    // so no sentence, and never that record's number under the newer mark.
    expect(line()).toBeUndefined();
    expect(document.body.textContent).not.toContain('A sync changed this workout');

    await activateWithKeyboard(button('Ride Steps'));
    await running(screen);
    await screen.ride(INTO_THE_HARD_STEP_SECONDS);
    // The record listed is the one ridden: 0.8 of 250 W.
    expect(Math.max(...screen.targets())).toBe(200);
    // Its sentence was never shown, so the mark is still there, version and all.
    expect([...marksChangedBySync(localStorage)]).toStrictEqual([[STEPS.id, REPLACED.updatedAt]]);

    release();
    screen.controller.endWorkout();
    await until(() => line() !== undefined, 'the sentence, once the list is read');
    expect(line()?.textContent).toBe(changedBySyncSentence(watts(250)));
  });

  it('reads the list again by itself when the record listed is older than its mark', async () => {
    const screen = await onTheScreen();
    // Another tab's sync: the mark first, and this tab told of it at once,
    // before the workout it names has been written.
    markChangedBySync(localStorage, STEPS.id, REPLACED.updatedAt);
    window.dispatchEvent(new StorageEvent('storage', { key: SYNC_CHANGED_WORKOUTS_STORAGE_KEY }));
    await settle();
    expect(line()).toBeUndefined();
    // The write lands, and nothing more is said.
    await screen.workouts.store.putWorkout(REPLACED);
    await new Promise((resolve) => setTimeout(resolve, STALE_LIST_WAIT_MS + 50));
    await until(() => line() !== undefined, 'the sentence');
    expect(line()?.textContent).toBe(changedBySyncSentence(watts(250)));
  });

  it('keeps the mark of a version written since the sentence was shown, with nothing said of it', async () => {
    markChangedBySync(localStorage, STEPS.id, STEPS.updatedAt);
    const screen = await onTheScreen();
    expect(line()?.textContent).toBe(changedBySyncSentence(watts(200)));
    // Replaced again, as from another tab, and this list is told nothing:
    // the sentence on the screen is still the earlier version's.
    markChangedBySync(localStorage, STEPS.id, REPLACED.updatedAt);
    await screen.workouts.store.putWorkout(REPLACED);

    await activateWithKeyboard(button('Ride Steps'));
    await running(screen);
    await screen.ride(INTO_THE_HARD_STEP_SECONDS);
    // What was shown is what was ridden.
    expect(Math.max(...screen.targets())).toBe(200);
    // And the version never shown is still marked.
    expect([...marksChangedBySync(localStorage)]).toStrictEqual([[STEPS.id, REPLACED.updatedAt]]);
  });

  it('keeps the mark when a sync replaces the workout again between the press and its start', async () => {
    markChangedBySync(localStorage, STEPS.id, STEPS.updatedAt);
    const screen = await onTheScreen();
    expect(line()).toBeDefined();
    const pressed = activateWithKeyboard(button('Ride Steps'));
    // Before the trainer has answered: what the row showed is no longer
    // what the device holds.
    markChangedBySync(localStorage, STEPS.id, REPLACED.updatedAt);
    void screen.workouts.store.putWorkout(REPLACED);
    announceChangedBySync();
    await pressed;
    await running(screen);
    await screen.ride(1);
    expect([...marksChangedBySync(localStorage)]).toStrictEqual([[STEPS.id, REPLACED.updatedAt]]);
  });

  it('names the trainer’s minimum where that is above the hardest target, which is what the trainer is sent', async () => {
    markChangedBySync(localStorage, STEPS.id, STEPS.updatedAt);
    // 0.8 of 250 W is 200 W; this trainer accepts no less than 220 W.
    const screen = await onTheScreen({ minTargetPower: 220 });
    expect(line()?.textContent).toBe(
      'A sync changed this workout: its hardest target is now 220 W.',
    );
    await activateWithKeyboard(button('Skip warm-up'));
    await running(screen);
    await screen.ride(30);
    expect(Math.max(...screen.targets())).toBe(220);
  });

  it('stops listening when the screen goes: nothing is read for a sync or another tab after it', async () => {
    markChangedBySync(localStorage, STEPS.id, STEPS.updatedAt);
    await onTheScreen();
    mounted?.unmount();
    mounted = undefined;
    const read = vi.spyOn(Storage.prototype, 'getItem');
    try {
      announceChangedBySync();
      window.dispatchEvent(new StorageEvent('storage', { key: SYNC_CHANGED_WORKOUTS_STORAGE_KEY }));
      await settle();
      expect(
        read.mock.calls.filter(([key]) => key === SYNC_CHANGED_WORKOUTS_STORAGE_KEY),
      ).toStrictEqual([]);
    } finally {
      read.mockRestore();
    }
  });

  describe('sent from Workouts — #3667', () => {
    const ADDRESS = 'workout=saved-w-steps';
    const card = (): HTMLElement | null =>
      document.querySelector<HTMLElement>('[data-oyl-ready-to-ride]');
    const describedBy = (control: HTMLElement): string[] =>
      (control.getAttribute('aria-describedby') ?? '').split(' ');

    it('the ready card says so for the record it will ride, describes every start by it, and its Start takes the mark', async () => {
      markChangedBySync(localStorage, STEPS.id, STEPS.updatedAt);
      const screen = await onTheScreen({ query: ADDRESS });
      await until(() => card() !== null, 'the card');
      // On the card, and once on the screen: the workout is not a row too.
      expect(queryAll(document, '[data-oyl-changed-by-sync]')).toHaveLength(1);
      expect(card()?.contains(line() ?? null)).toBe(true);
      expect(line()?.textContent).toBe(changedBySyncSentence(watts(200)));
      expect(line()?.hasAttribute('data-oyl-kept-visible')).toBe(true);
      // In the place Start is docked from, so it is drawn wherever Start is.
      expect(line()?.closest('[data-oyl-dock-place]')).toBe(
        start().closest('[data-oyl-dock-place]'),
      );
      expect(start().closest('[data-oyl-dock-place]')).not.toBeNull();
      const id = line()?.id ?? 'no line';
      expect(describedBy(start())).toContain(id);
      expect(describedBy(button('Skip warm-up'))).toContain(id);
      const details = document.querySelector<HTMLDetailsElement>('[data-oyl-start-at]');
      await activateWithKeyboard(details?.querySelector('summary') as HTMLElement);
      await settle();
      expect(describedBy(button('Ride from'))).toContain(id);

      await activateWithKeyboard(start());
      await running(screen);
      await screen.ride(INTO_THE_HARD_STEP_SECONDS);
      expect(Math.max(...screen.targets())).toBe(200);
      expect([...workoutsChangedBySync(localStorage)]).toStrictEqual([]);
    });

    it('the ready card follows a sync: the record it offers and its sentence are the version written', async () => {
      const screen = await onTheScreen({ query: ADDRESS });
      await until(() => card() !== null, 'the card');
      expect(line()).toBeUndefined();
      markChangedBySync(localStorage, STEPS.id, REPLACED.updatedAt);
      await screen.workouts.store.putWorkout(REPLACED);
      announceChangedBySync();
      await until(() => line() !== undefined, 'the sentence');
      expect(card()?.contains(line() ?? null)).toBe(true);
      expect(line()?.textContent).toBe(changedBySyncSentence(watts(250)));

      await activateWithKeyboard(start());
      await running(screen);
      await screen.ride(INTO_THE_HARD_STEP_SECONDS);
      expect(Math.max(...screen.targets())).toBe(250);
      expect([...workoutsChangedBySync(localStorage)]).toStrictEqual([]);
    });

    it('the ready card shows no sentence, and its Start keeps the mark, while it holds a record older than the mark', async () => {
      const screen = await onTheScreen({ query: ADDRESS });
      await until(() => card() !== null, 'the card');
      const release = screen.holdLists();
      markChangedBySync(localStorage, STEPS.id, REPLACED.updatedAt);
      await screen.workouts.store.putWorkout(REPLACED);
      announceChangedBySync();
      await settle();
      expect(line()).toBeUndefined();
      await activateWithKeyboard(start());
      await running(screen);
      await screen.ride(INTO_THE_HARD_STEP_SECONDS);
      expect(Math.max(...screen.targets())).toBe(200);
      expect([...marksChangedBySync(localStorage)]).toStrictEqual([[STEPS.id, REPLACED.updatedAt]]);
      release();
    });

    it('the first row, marked From Workouts, says so too, and its Ride takes the mark', async () => {
      markChangedBySync(localStorage, STEPS.id, STEPS.updatedAt);
      const screen = await onTheScreen({ query: ADDRESS, recordingFirst: true });
      await until(() => line() !== undefined, 'the sentence');
      expect(card()).toBeNull();
      const row = line()?.closest('li');
      expect(row?.textContent).toContain(FROM_WORKOUTS);
      expect(queryAll(document, '[data-oyl-changed-by-sync]')).toHaveLength(1);
      expect(line()?.textContent).toBe(changedBySyncSentence(watts(200)));
      expect(button('Ride Steps').getAttribute('aria-describedby')).toBe(line()?.id);
      // In the place its Ride is docked from, so it is drawn wherever Ride is.
      expect(button('Ride Steps').closest('[data-oyl-dock-place]')).not.toBeNull();
      expect(line()?.closest('[data-oyl-dock-place]')).toBe(
        button('Ride Steps').closest('[data-oyl-dock-place]'),
      );

      await activateWithKeyboard(button('Ride Steps'));
      await running(screen);
      await screen.ride(1);
      expect([...workoutsChangedBySync(localStorage)]).toStrictEqual([]);
    });
  });

  it('describes a later start by the sentence too, and that start takes the mark with it', async () => {
    markChangedBySync(localStorage, STEPS.id, STEPS.updatedAt);
    const screen = await onTheScreen();
    const details = document.querySelector<HTMLDetailsElement>('[data-oyl-start-at]');
    await activateWithKeyboard(details?.querySelector('summary') as HTMLElement);
    await settle();
    const later = button('Ride from');
    expect(later.getAttribute('aria-describedby')).toBe(line()?.id);
    expect(button('Skip warm-up').getAttribute('aria-describedby')).toBe(line()?.id);
    await activateWithKeyboard(later);
    await until(
      () => screen.controller.getSnapshot().workout?.status === 'running',
      'the workout running',
    );
    await screen.ride(1);
    expect([...workoutsChangedBySync(localStorage)]).toStrictEqual([]);
  });

  it('keeps the mark and the sentence when the trainer refuses the press', async () => {
    markChangedBySync(localStorage, STEPS.id, STEPS.updatedAt);
    const screen = await onTheScreen({ refuseControl: true });
    await activateWithKeyboard(button('Ride Steps'));
    await until(() => screen.controller.getSnapshot().trainer.refusal !== undefined, 'the refusal');
    await screen.ride(2);
    expect(screen.targets()).toEqual([]);
    expect([...workoutsChangedBySync(localStorage)]).toStrictEqual([STEPS.id]);
    expect(line()?.textContent).toBe(changedBySyncSentence(watts(200)));
  });
});
