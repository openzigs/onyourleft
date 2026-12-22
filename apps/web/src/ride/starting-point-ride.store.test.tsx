// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * **A threshold test ridden from a starting point, with no threshold set** —
 * #3682, ADR 0048's amendment of 2026-12-03 (#3676 Q5).
 *
 * The REAL Ride screen over the REAL controller and the #44 simulator's
 * trainer, the rider's thresholds read from the real store, and the address
 * built by *Ride it*'s own `hrefForRidingBuiltIn`. What is asserted is what
 * reached the trainer's control point, as `0x05` octets, what the screen
 * offers, and what a fresh store reads back — never what a stub was handed.
 */

import {
  BUILT_IN_WORKOUTS,
  beatsPerMinute,
  kilograms,
  lowerStartingPoint,
  seconds,
  watts,
  type Watts,
  type WorkoutTemplate,
} from '@onyourleft/domain';
import { createSimulator, ftmsTrainer, type SimulatorBench } from '@onyourleft/sensors/simulator';
import {
  activityId,
  lapId,
  openActivityStore,
  recordingSessionId,
  type ActivityStore,
} from '@onyourleft/store';
import {
  ATHLETE_A,
  createStoreHarness,
  seedAthletes,
  type StoreHarness,
} from '@onyourleft/store/testing';
import type { JSX } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { PRIMARY_BUTTON_SELECTOR } from '../a11y/button-hierarchy';
import { matchHash } from '../shell/routes';
import { useRoute } from '../shell/useRoute';
import { FindThresholdView } from '../views/FindThresholdView';
import { activateWithKeyboard, mount, queryAll, settle, type Mounted } from '../testing/mount';
import { RideView } from '../views/RideView';
import {
  hrefForRidingBuiltIn,
  rideFromAppStartingPoint,
  startingPointAboveCeiling,
  STARTING_POINT_NOT_A_TEST,
  STARTING_POINT_OUT_OF_RANGE,
  STARTING_POINT_THRESHOLD_UNREADABLE,
} from '../workouts/built-in-ride';
import {
  CAUTION,
  GO_TO_RIDE,
  NEXT_BEFORE_YOU_START,
  PACED_CHOICES,
  RIDING_CHOICES,
  STOP_LINE,
  TIME_CHOICES,
} from '../workouts/find-threshold/text';
import { EMPTY_TAILOR_DRAFT } from '../workouts/tailor';
import { workoutStub } from '../workouts/testing';
import { scriptedReplanPort, scriptedReplans } from '../workout/replan-testing';
import { REPLAN_SWITCH_LABEL } from '../workout/replan-disclosure';
import { createRideController, type RideController } from './controller';
import { simulatedOpenTrainer } from './simulated-trainer-testing';
import { START, START_AGAIN_LOWER } from './WorkoutPanel';

const SET_TARGET_POWER = 0x05;
/** The machine's own minimum: under the warm-up's first target, so the target is the workout's. */
const FLOOR = 50;
/** The ramp's warm-up, and where its kth step (from 0) begins. */
const WARM_UP = 480;

let harness: StoreHarness;
let mounted: Mounted | undefined;
const opened: ActivityStore[] = [];

beforeEach(async () => {
  harness = createStoreHarness();
  await seedAthletes(harness);
  globalThis.location.hash = '';
});

afterEach(async () => {
  mounted?.unmount();
  mounted = undefined;
  for (const store of opened.splice(0)) store.close();
  await harness.destroy();
});

/**
 * Take the Ride screen away, as leaving it does: the controller rides on. A
 * function, so the type checker does not narrow `mounted` to `undefined`
 * across the awaits that mount it again.
 */
function putAway(): void {
  mounted?.unmount();
  mounted = undefined;
}

function template(id: string): WorkoutTemplate {
  const found = BUILT_IN_WORKOUTS.find((each) => each.id === id);
  if (found === undefined) throw new Error(`no built-in ${id}`);
  return found;
}

/** A store on a connection of its own, as a page opens one. */
function freshStore(): ActivityStore {
  const store = openActivityStore(harness.databaseName);
  opened.push(store);
  return store;
}

function analysisFor(records: Records) {
  if (records === 'no store') return undefined;
  const store = freshStore();
  return {
    athleteId: ATHLETE_A,
    store:
      records === 'store'
        ? store
        : new Proxy(store, {
            get: (target, key, receiver): unknown =>
              key === 'getAthlete'
                ? () => Promise.reject(new Error('the store is closed'))
                : (Reflect.get(target, key, receiver) as unknown),
          }),
  };
}

/** The Ride screen's query for built-in `id`, from `from` when given. */
const queryFor = (id: string, from?: number): string =>
  matchHash(
    hrefForRidingBuiltIn(
      template(id),
      EMPTY_TAILOR_DRAFT,
      from === undefined ? undefined : watts(from),
    ),
  ).query ?? '';

interface Screen {
  readonly controller: RideController;
  readonly bench: SimulatorBench;
  readonly written: number[][];
  readonly targets: (from?: number) => number[];
  readonly ride: (count: number) => Promise<void>;
  readonly open: (query: string) => Promise<void>;
  readonly replanCalls: () => number;
}

/** The rider's record: from the store, no store at all, or a store whose read fails. */
type Records = 'store' | 'no store' | 'unreadable';

/** The real controller over the #44 simulator's trainer, paired. */
async function pairedController() {
  const { transport, bench } = createSimulator({
    devices: [ftmsTrainer({ id: 'kickr', name: 'KICKR 1F2A', minTargetPower: watts(FLOOR) })],
  });
  const written: number[][] = [];
  const { port, calls } = scriptedReplanPort(scriptedReplans());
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
    newSessionId: () => recordingSessionId('from-a-starting-point'),
    now: () => bench.now,
    openTrainer: simulatedOpenTrainer(bench, { written }),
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
  return { controller, bench, written, calls };
}

async function onTheScreen(query: string, records: Records = 'store'): Promise<Screen> {
  const { controller, bench, written, calls } = await pairedController();
  const open = async (at: string): Promise<void> => {
    putAway();
    mounted = await mount(
      <RideView
        controller={controller}
        workouts={workoutStub(ATHLETE_A, [])}
        analysis={analysisFor(records)}
        query={at}
      />,
    );
    // The rider's thresholds are read from the store after the first render.
    for (let turn = 0; turn < 20; turn += 1) await settle();
  };
  await open(query);
  return {
    controller,
    bench,
    written,
    targets: (from = 0) =>
      written
        .slice(from)
        .filter((octets) => octets[0] === SET_TARGET_POWER)
        .map((octets) => (octets[1] ?? 0) + ((octets[2] ?? 0) << 8)),
    ride: async (count) => {
      for (let each = 0; each < count; each += 1) {
        bench.advance(seconds(1));
        await controller.tick(bench.now);
      }
      await settle();
    },
    open,
    replanCalls: () => calls.replanGoals + calls.replanLibrary + calls.replanSession,
  };
}

function buttonSaying(text: string): HTMLButtonElement | undefined {
  return queryAll<HTMLButtonElement>(document, 'button').find((each) => each.textContent === text);
}

/**
 * Every control that starts a workout: a row's *Ride*, and (D4, #3836) the
 * ready-to-ride card's *Start*, which is the test's press on the idle screen.
 */
const rides = (): HTMLButtonElement[] =>
  queryAll<HTMLButtonElement>(document, 'button').filter(
    (each) => (each.textContent ?? '').startsWith('Ride ') || each.textContent === START,
  );

async function until(done: () => boolean, what: string): Promise<void> {
  for (let turn = 0; !done(); turn += 1) {
    if (turn > 100) throw new Error(`never: ${what}`);
    await settle();
  }
}

/** Press the test's *Ride* and wait for the workout to run. */
async function pressRide(screen: Screen): Promise<void> {
  const ride = buttonSaying(START);
  if (ride === undefined) throw new Error('no Ride for the ramp test');
  await activateWithKeyboard(ride);
  await until(
    () => screen.controller.getSnapshot().workout?.status === 'running',
    'the workout running',
  );
}

/**
 * Ride until the workout's clock reads `at`: a tick a second, with the screen
 * settled once a minute at most, so a whole ramp stays well inside the
 * default case time under a loaded run.
 */
async function rideTo(screen: Screen, at: number): Promise<void> {
  for (let guard = 0; ;) {
    const elapsed = screen.controller.getSnapshot().workout?.elapsedSeconds ?? 0;
    if (elapsed >= at) return;
    if ((guard += 1) > at * 3) throw new Error('the workout did not move on');
    await screen.ride(Math.max(1, Math.min(60, Math.ceil(at - elapsed))));
  }
}

const setThreshold = async (power: Watts | undefined, heartRate?: number): Promise<void> => {
  await harness.write((store) =>
    store.setAthleteThresholds(ATHLETE_A, {
      thresholdPower: power,
      thresholdHeartRate: heartRate === undefined ? undefined : beatsPerMinute(heartRate),
    }),
  );
};

describe('no threshold, a starting point of 150 W, the ramp test — #3682', () => {
  it('is offered alone, says the number above its Ride, and rides shares of it and nothing over 297 W', async () => {
    const screen = await onTheScreen(queryFor('ramp-test', 150));
    expect(rides().map((each) => each.textContent)).toEqual([START]);
    const line = document.querySelector('[data-oyl-starting-point]');
    expect(line?.textContent).toBe(
      'This test will be ridden from a starting point of 150 W, which you chose. ' +
        'It sizes the warm-up and the steps. It is not saved as your threshold.',
    );

    await pressRide(screen);
    expect(screen.controller.getSnapshot().workout?.against).toBe('starting-point');
    await screen.ride(2);
    // The warm-up's first target: round(0.45 × 150).
    expect(screen.targets()[0]).toBe(Math.max(FLOOR, Math.round(0.45 * 150)));

    // The rest is the trainer's: the screen is put away, as leaving the Ride
    // screen does, so twenty-odd minutes of ticks do not each re-render it.
    putAway();
    await rideTo(screen, WARM_UP + 24 * 60 + 5);
    const all = screen.targets();
    expect(Math.max(...all)).toBeLessThanOrEqual(Math.round(1.98 * 150));
    // Every step written is a share of 150, the player's rounding.
    const steps = Array.from({ length: 24 }, (_, k) => Math.round(150 * (0.6 + 0.06 * k)));
    for (const step of steps) expect(all).toContain(step);
    screen.controller.dispose();
  });

  it('writes nothing to the athlete: a fresh store has no threshold after the ride is saved', async () => {
    const screen = await onTheScreen(queryFor('ramp-test', 150));
    await pressRide(screen);
    putAway();
    await rideTo(screen, WARM_UP + 3 * 60);
    screen.controller.endWorkout();
    screen.controller.armStop();
    await screen.controller.confirmStop();
    expect(screen.controller.getSnapshot().saveState).toBe('saved');
    screen.controller.dispose();
    putAway();

    await harness.discard();
    const athlete = await freshStore().getAthlete(ATHLETE_A);
    expect(athlete).toBeDefined();
    expect(athlete?.thresholdPower).toBeUndefined();
  });

  it('is the state of the address: opened again before Ride, the same test at the same point', async () => {
    const screen = await onTheScreen(queryFor('ramp-test', 150));
    await screen.open(queryFor('ramp-test', 150));
    expect(rides().map((each) => each.textContent)).toEqual([START]);
    expect(document.querySelector('[data-oyl-starting-point]')?.textContent).toContain('150 W');
    expect(screen.targets()).toEqual([]);
    screen.controller.dispose();
  });
});

describe('what stays refused — #3682', () => {
  it('no threshold and no starting point: no Ride, and nothing is written', async () => {
    const screen = await onTheScreen(queryFor('ramp-test'));
    expect(rides()).toEqual([]);
    expect(document.body.textContent).toContain(
      'Set your threshold power on the Analysis screen first',
    );
    const link = queryAll<HTMLAnchorElement>(document, 'a').find(
      (each) => each.textContent === 'or find it with a test',
    );
    expect(link?.getAttribute('href')).toContain('category=test');
    await screen.ride(5);
    expect(screen.controller.getSnapshot().workout).toBeUndefined();
    expect(screen.targets()).toEqual([]);
    screen.controller.dispose();
  });

  it('a starting point on a workout that is not a test is refused, and nothing is written', async () => {
    const screen = await onTheScreen('workout=built-in%3Asweet-spot-3x12&from=150');
    expect(rides()).toEqual([]);
    expect(document.body.textContent).toContain(STARTING_POINT_NOT_A_TEST);
    await screen.ride(5);
    expect(screen.targets()).toEqual([]);
    screen.controller.dispose();
  });

  it('a starting point out of range or not whole is refused, and nothing is written', async () => {
    for (const from of ['49', '501', 'abc', '150.5']) {
      const screen = await onTheScreen(`workout=built-in%3Aramp-test&from=${from}`);
      expect(rides(), `from=${from}`).toEqual([]);
      expect(document.body.textContent).toContain(STARTING_POINT_OUT_OF_RANGE);
      await screen.ride(2);
      expect(screen.targets()).toEqual([]);
      screen.controller.dispose();
    }
  });
});

/** Ride on the screen at `query` for a while, and say what reached the trainer. */
async function refusedOn(
  query: string,
  sentence: string,
  records: Records = 'store',
): Promise<void> {
  const screen = await onTheScreen(query, records);
  expect(rides(), query).toEqual([]);
  expect(document.body.textContent).toContain(sentence);
  await screen.ride(30);
  expect(screen.controller.getSnapshot().workout).toBeUndefined();
  expect(screen.targets(), query).toEqual([]);
  screen.controller.dispose();
  putAway();
}

describe('a link’s starting point over the ceiling is refused — the owner’s trainer-safety ruling of 2026-12-04', () => {
  it('with a threshold of 200 W: 221 W is refused and nothing is written; 220 W is offered', async () => {
    await setThreshold(watts(200));
    await refusedOn(queryFor('ramp-test', 221), startingPointAboveCeiling(200));
    expect(startingPointAboveCeiling(200)).toContain('at most 220 W');

    // The control: at the ceiling itself the test is offered, and rides from it.
    const screen = await onTheScreen(queryFor('ramp-test', 220));
    await pressRide(screen);
    await screen.ride(2);
    expect(screen.targets()[0]).toBe(Math.round(0.45 * 220));
    expect(screen.controller.getSnapshot().workout?.thresholdWatts).toBe(220);
    screen.controller.dispose();
  });

  it('with a threshold of 150 W, 190 W is never offered, not even before the threshold is read', async () => {
    await setThreshold(watts(150));
    // Every node the screen ever adds, from its first render on: an offer
    // drawn for one render and gone by the next is still an offer.
    const offeredAtSomePoint: string[] = [];
    const watch = new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (!(node instanceof Element)) continue;
          const found = [node, ...node.querySelectorAll('button, [data-oyl-starting-point]')];
          for (const each of found) {
            if (each.matches('[data-oyl-starting-point]') || each.textContent === START) {
              offeredAtSomePoint.push(each.textContent ?? '');
            }
          }
        }
      }
    });
    watch.observe(document.body, { childList: true, subtree: true });
    try {
      const screen = await onTheScreen(queryFor('ramp-test', 190));
      watch.takeRecords();
      expect(offeredAtSomePoint).toEqual([]);
      // Once read, the rider's own ceiling refuses it: 110 % of 150 W is 165 W.
      expect(rides()).toEqual([]);
      expect(document.body.textContent).toContain(startingPointAboveCeiling(150));
      await screen.ride(30);
      expect(screen.controller.getSnapshot().workout).toBeUndefined();
      expect(screen.targets()).toEqual([]);
      screen.controller.dispose();
    } finally {
      watch.disconnect();
    }
  });

  it('is offered once there is nothing to wait for: no store', async () => {
    const screen = await onTheScreen(queryFor('ramp-test', 150), 'no store');
    expect(rides().map((each) => each.textContent)).toEqual([START]);
    screen.controller.dispose();
  });

  it('is refused while the rider’s record cannot be read, and nothing is written — #3746', async () => {
    // A rider whose threshold is 120 W: their own ceiling is 132 W. With the
    // record unreadable the threshold is unknown, not absent, so the 200 W
    // ceiling for a rider with none must not apply. 150 W is under it.
    await setThreshold(watts(120));
    await refusedOn(queryFor('ramp-test', 150), STARTING_POINT_THRESHOLD_UNREADABLE, 'unreadable');
    // The lowest starting point there is: refused all the same.
    await refusedOn(queryFor('ramp-test', 60), STARTING_POINT_THRESHOLD_UNREADABLE, 'unreadable');
  });

  it('a threshold re-read after the port changes: the old ceiling is never offered — #3746', async () => {
    // No threshold when the screen opens: 200 W is offered, under the 200 W
    // ceiling. Then the rider's threshold becomes 150 W elsewhere, and the
    // screen is handed a new port, whose read the test holds.
    const screen = await onTheScreen(queryFor('ramp-test', 200));
    expect(rides().map((each) => each.textContent)).toEqual([START]);
    await setThreshold(watts(150));
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const store = freshStore();
    const reread = {
      athleteId: ATHLETE_A,
      store: new Proxy(store, {
        get: (target, key, receiver): unknown =>
          key === 'getAthlete'
            ? async (id: typeof ATHLETE_A) => {
                await held;
                return target.getAthlete(id);
              }
            : (Reflect.get(target, key, receiver) as unknown),
      }),
    };
    await mounted?.rerender(
      <RideView
        controller={screen.controller}
        workouts={workoutStub(ATHLETE_A, [])}
        analysis={reread}
        query={queryFor('ramp-test', 200)}
      />,
    );
    for (let turn = 0; turn < 20; turn += 1) await settle();
    // While the new read is held, the 200 W ceiling read for the old port is
    // not applied: nothing is offered, and nothing reaches the trainer.
    expect(rides()).toEqual([]);
    expect(document.querySelector('[data-oyl-starting-point]')).toBeNull();
    await screen.ride(10);
    expect(screen.targets()).toEqual([]);
    // Once read, the rider's new ceiling refuses it: 110 % of 150 W is 165 W.
    release();
    for (let turn = 0; turn < 20; turn += 1) await settle();
    expect(rides()).toEqual([]);
    expect(document.body.textContent).toContain(startingPointAboveCeiling(150));
    await screen.ride(30);
    expect(screen.controller.getSnapshot().workout).toBeUndefined();
    expect(screen.targets()).toEqual([]);
    screen.controller.dispose();
  });

  it('with no threshold: 201 W is refused and nothing is written; 200 W is offered', async () => {
    await refusedOn(queryFor('ramp-test', 201), startingPointAboveCeiling(undefined));

    const screen = await onTheScreen(queryFor('ramp-test', 200));
    await pressRide(screen);
    await screen.ride(2);
    expect(screen.targets()[0]).toBe(Math.round(0.45 * 200));
    screen.controller.dispose();
  });
});

describe('a rider with their own threshold and a starting point — #3682', () => {
  it('rides the test from the starting point, and offers no re-plan and no hold', async () => {
    await setThreshold(watts(240), 170);
    const screen = await onTheScreen(queryFor('ramp-test', 180));
    // Their own threshold heart rate and an instance (re-plans available) —
    // yet no switch: a starting point is an assumed threshold.
    expect(document.body.textContent).not.toContain(REPLAN_SWITCH_LABEL);
    await pressRide(screen);
    await screen.ride(70);
    expect(screen.targets()[0]).toBe(Math.round(0.45 * 180));
    expect(screen.controller.getSnapshot().workout?.thresholdWatts).toBe(180);
    expect(screen.controller.getSnapshot().workout?.hold).toBeUndefined();
    expect(screen.replanCalls()).toBe(0);
    screen.controller.dispose();
  });
});

describe('a starting point the app worked out is not held back as a link’s — #3746', () => {
  /** The query of the address the app has just gone to. */
  const here = (): string => matchHash(globalThis.location.hash).query ?? '';

  it('with no threshold: the app’s 300 W is offered and ridden; the same address as a link is refused', async () => {
    rideFromAppStartingPoint(template('ramp-test'), EMPTY_TAILOR_DRAFT, watts(300));
    const query = here();
    expect(query).toBe(queryFor('ramp-test', 300));
    const app = await onTheScreen(query);
    expect(rides().map((each) => each.textContent)).toEqual([START]);
    await pressRide(app);
    await app.ride(2);
    expect(app.targets()[0]).toBe(Math.round(0.45 * 300));
    expect(app.controller.getSnapshot().workout?.thresholdWatts).toBe(300);
    app.controller.dispose();
    putAway();

    // The very same address, followed as a link: a new history entry, which
    // carries nothing the app marked. The 200 W ceiling refuses it.
    globalThis.location.hash = '#/';
    globalThis.location.hash = hrefForRidingBuiltIn(
      template('ramp-test'),
      EMPTY_TAILOR_DRAFT,
      watts(300),
    );
    expect(here()).toBe(query);
    await refusedOn(query, startingPointAboveCeiling(undefined));
  });

  it('the app’s mark is for its own test and number only: a link to another number is a link', async () => {
    rideFromAppStartingPoint(template('ramp-test'), EMPTY_TAILOR_DRAFT, watts(250));
    // The screen opened on the app's entry, at an address it did not make.
    await refusedOn(queryFor('ramp-test', 300), startingPointAboveCeiling(undefined));
    await refusedOn(queryFor('ramp-test', 201), startingPointAboveCeiling(undefined));
  });

  it('is offered while the rider’s record cannot be read', async () => {
    await setThreshold(watts(120));
    rideFromAppStartingPoint(template('ramp-test'), EMPTY_TAILOR_DRAFT, watts(150));
    const screen = await onTheScreen(here(), 'unreadable');
    expect(rides().map((each) => each.textContent)).toEqual([START]);
    expect(document.body.textContent).not.toContain(STARTING_POINT_THRESHOLD_UNREADABLE);
    screen.controller.dispose();
  });

  it('the app’s mark is for its own test only: the same number on another test is a link — #3771’s review', async () => {
    rideFromAppStartingPoint(template('ramp-test'), EMPTY_TAILOR_DRAFT, watts(300));
    await refusedOn(queryFor('twenty-minute-test', 300), startingPointAboveCeiling(undefined));
  });

  it('once the rider has a threshold, the mark is held to a link’s ceiling — #3771’s review', async () => {
    // The app chose 300 W for a rider with none; since then they set 150 W.
    // Back to, or a reload of, that entry: 110 % of 150 W is 165 W.
    await setThreshold(watts(150));
    rideFromAppStartingPoint(template('ramp-test'), EMPTY_TAILOR_DRAFT, watts(300));
    await refusedOn(here(), startingPointAboveCeiling(150));
  });

  it('is still refused out of range, or on a workout that is not a test', async () => {
    rideFromAppStartingPoint(template('ramp-test'), EMPTY_TAILOR_DRAFT, watts(501));
    await refusedOn(here(), STARTING_POINT_OUT_OF_RANGE);
    rideFromAppStartingPoint(template('sweet-spot-3x12'), EMPTY_TAILOR_DRAFT, watts(150));
    await refusedOn(here(), STARTING_POINT_NOT_A_TEST);
  });
});

describe('Too hard already? Start again lower — #3682', () => {
  it('in the warm-up: the release endWorkout writes, nothing after it, and the test offered again at 115 W', async () => {
    // The control: what `endWorkout()` writes at the same point, on its own.
    const control = await onTheScreen(queryFor('ramp-test', 150));
    await pressRide(control);
    await rideTo(control, 60);
    const controlMark = control.written.length;
    control.controller.endWorkout();
    await control.ride(5);
    const release = control.written.slice(controlMark);
    control.controller.dispose();
    putAway();

    const screen = await onTheScreen(queryFor('ramp-test', 150));
    await pressRide(screen);
    await rideTo(screen, 60);
    const lower = buttonSaying(START_AGAIN_LOWER);
    if (lower === undefined) throw new Error('no Start again lower in the warm-up');
    const mark = screen.written.length;
    await activateWithKeyboard(lower);
    await screen.ride(5);
    expect(screen.written.slice(mark)).toEqual(release);
    expect(screen.controller.getSnapshot().workout).toBeUndefined();
    await screen.ride(30);
    expect(screen.targets(mark + release.length)).toEqual([]);

    // The address now offers the same test lower; nothing has started.
    expect(globalThis.location.hash).toContain('from=115');
    expect(lowerStartingPoint(watts(150))).toBe(115);
    await screen.open(matchHash(globalThis.location.hash).query ?? '');
    // Ended mid-ride, the recording goes on, so the test is a row's *Ride* again
    // and not the idle screen's card (D4, #3836).
    expect(rides().map((each) => each.textContent)).toEqual(['Ride Ramp test']);
    expect(document.querySelector('[data-oyl-starting-point]')?.textContent).toContain('115 W');
    expect(screen.controller.getSnapshot().workout).toBeUndefined();
    screen.controller.dispose();
  });

  it('is not offered at the floor, where a lower starting point is the same number', async () => {
    // `lowerStartingPoint` returns 80 W for 80 W (and 60 W for 60 W): the
    // press would end the test and offer it again at the same number.
    for (const from of [80, 60]) {
      expect(lowerStartingPoint(watts(from))).toBe(from);
      const screen = await onTheScreen(queryFor('ramp-test', from));
      await pressRide(screen);
      await rideTo(screen, 60);
      expect(screen.controller.getSnapshot().workout?.test?.stage).toBe('warm-up');
      expect(buttonSaying(START_AGAIN_LOWER), `from=${String(from)}`).toBeUndefined();
      screen.controller.dispose();
      putAway();
    }
  });

  it('is not offered after the warm-up, nor for a test ridden from the rider’s own threshold', async () => {
    const screen = await onTheScreen(queryFor('ramp-test', 150));
    await pressRide(screen);
    // Shown in the warm-up, so its absence after is the warm-up's end.
    expect(buttonSaying(START_AGAIN_LOWER)).toBeDefined();
    putAway();
    await rideTo(screen, WARM_UP + 30);
    // Back on the Ride screen, at the same address, in the ramp's first step.
    await screen.open(queryFor('ramp-test', 150));
    expect(screen.controller.getSnapshot().workout?.test?.stage).toBe('effort');
    expect(buttonSaying(START_AGAIN_LOWER)).toBeUndefined();
    screen.controller.dispose();
    putAway();

    await setThreshold(watts(240));
    const own = await onTheScreen(queryFor('ramp-test'));
    await pressRide(own);
    await rideTo(own, 60);
    expect(buttonSaying(START_AGAIN_LOWER)).toBeUndefined();
    own.controller.dispose();
  });
});

/**
 * #3771's trainer-safety review: the Find your threshold screen's answers are
 * its address, and the `riding` answer scales the starting point it works
 * out (up to 3.0 W/kg). The REAL screen and the REAL Ride screen, drawn from
 * the address by the router as the shell draws them, over the store and the
 * simulator's trainer.
 */
describe('a starting point from Find your threshold — #3771’s review', () => {
  function Shell({
    controller,
    analysis,
  }: {
    readonly controller: RideController;
    readonly analysis: ReturnType<typeof analysisFor>;
  }): JSX.Element {
    const match = useRoute(undefined, 'synchronous');
    return match.route.id === 'ride' ? (
      <RideView
        controller={controller}
        workouts={workoutStub(ATHLETE_A, [])}
        analysis={analysis}
        query={match.query}
      />
    ) : (
      <FindThresholdView analysis={analysis} query={match.query} />
    );
  }

  const radio = (name: string, text: string): HTMLInputElement => {
    const found = queryAll<HTMLLabelElement>(
      document,
      `fieldset[data-oyl-question="${name}"] label`,
    )
      .find((each) => each.textContent === text)
      ?.querySelector('input');
    if (found === null || found === undefined) throw new Error(`no answer “${text}”`);
    return found;
  };
  const labelOf = <T extends string>(choices: readonly (readonly [T, string])[], key: T): string =>
    choices.find(([each]) => each === key)?.[1] ?? '';

  /**
   * Open Find your threshold at `address`, answer `trains-or-races` there
   * when `answered` is `'here'`, follow the primary, and say what the Ride
   * screen offers and what Ride writes.
   */
  async function follow(
    address: string,
    answered: 'here' | 'in the link' | 'time pressed',
    records: Records = 'store',
  ) {
    const { controller, bench, written } = await pairedController();
    // Every starting point the screens ever draw: one drawn for one render and
    // gone by the next is still offered.
    const drawn: string[] = [];
    const watch = new MutationObserver(() => {
      for (const line of document.querySelectorAll('[data-oyl-starting-point]')) {
        drawn.push(line.textContent ?? '');
      }
    });
    watch.observe(document.body, { childList: true, subtree: true, characterData: true });
    globalThis.location.hash = address;
    mounted = await mount(<Shell controller={controller} analysis={analysisFor(records)} />);
    for (let turn = 0; turn < 20; turn += 1) await settle();
    if (answered === 'time pressed') {
      await activateWithKeyboard(radio('time', labelOf(TIME_CHOICES, 'hour')));
      for (let turn = 0; turn < 3; turn += 1) await settle();
    }
    if (answered === 'here') {
      for (const [name, text] of [
        ['riding', labelOf(RIDING_CHOICES, 'trains-or-races')],
        ['paced', labelOf(PACED_CHOICES, 'well')],
        ['time', labelOf(TIME_CHOICES, 'hour')],
      ] as const) {
        await activateWithKeyboard(radio(name, text));
        for (let turn = 0; turn < 3; turn += 1) await settle();
      }
    }
    // The six weeks of rides are read before the primary is followed; where
    // the record cannot be read, nor can they.
    if (records !== 'unreadable') {
      await until(() => document.querySelector('[data-oyl-rides-read]') !== null, 'rides read');
    }
    for (let turn = 0; turn < 5; turn += 1) await settle();
    // #3684: through the Before you start step, by its own Next.
    const next = queryAll<HTMLAnchorElement>(document, 'a').find(
      (each) => each.textContent === NEXT_BEFORE_YOU_START,
    );
    if (next === undefined) throw new Error('no Next');
    await activateWithKeyboard(next);
    await until(
      () => document.querySelector('[data-oyl-before-you-start]') !== null,
      'the Before you start step',
    );
    for (let turn = 0; turn < 5; turn += 1) await settle();
    const go = queryAll<HTMLAnchorElement>(document, 'a').find(
      (each) => each.textContent === GO_TO_RIDE,
    );
    if (go === undefined) throw new Error('no Go to ride');
    await activateWithKeyboard(go);
    await until(() => matchHash(globalThis.location.hash).route.id === 'ride', 'the Ride screen');
    for (let turn = 0; turn < 20; turn += 1) await settle();
    const ride = buttonSaying(START);
    // D4, #3836: where the link landed, before anything is pressed — the
    // control holding focus, and the test's caution and stop line.
    const arrival = {
      focused: document.activeElement?.textContent ?? '',
      primaries: queryAll<HTMLElement>(document, PRIMARY_BUTTON_SELECTOR).map(
        (each) => each.textContent,
      ),
      caution: document.querySelector('[data-oyl-ready-caution]')?.textContent,
      stopLine: document.querySelector('[data-oyl-ready-stop-line]')?.textContent,
      describes: ride?.getAttribute('aria-describedby') ?? '',
    };
    if (ride !== undefined) {
      await activateWithKeyboard(ride);
      await until(() => controller.getSnapshot().workout !== undefined, 'the workout');
      for (let each = 0; each < 3; each += 1) {
        bench.advance(seconds(1));
        await controller.tick(bench.now);
      }
      await settle();
    }
    watch.disconnect();
    const targets = written
      .filter((octets) => octets[0] === SET_TARGET_POWER)
      .map((octets) => (octets[1] ?? 0) + ((octets[2] ?? 0) << 8));
    return { controller, drawn, targets, offered: ride !== undefined, arrival };
  }

  const ANSWERED_IN_A_LINK =
    '#/workouts/find-threshold?riding=trains-or-races&paced=well&time=hour';

  it('a crafted link’s answer, for a 100 kg rider with no threshold: never above 200 W offered or written', async () => {
    await harness.write((store) => store.setAthleteMass(ATHLETE_A, kilograms(100)));
    const { controller, drawn, targets, offered } = await follow(ANSWERED_IN_A_LINK, 'in the link');
    // 100 kg × 3.0 W/kg would be 300 W: dropped for the answer's own 200 W,
    // which the Ride screen holds to a link's ceiling.
    expect(globalThis.location.hash).toContain('from=200');
    expect(drawn.length).toBeGreaterThan(0);
    for (const line of drawn) expect(line).toContain('200 W');
    expect(offered).toBe(true);
    expect(controller.getSnapshot().workout?.thresholdWatts).toBe(200);
    expect(targets.length).toBeGreaterThan(0);
    expect(targets[0]).toBe(Math.round(0.45 * 200));
    expect(Math.max(...targets)).toBeLessThanOrEqual(200);
    controller.dispose();
  });

  it('a crafted link’s answer stays a link’s after another question is pressed: never above 200 W', async () => {
    // The link leaves `time` unanswered; the rider presses it. That press
    // must not make the link's `riding` answer theirs.
    await harness.write((store) => store.setAthleteMass(ATHLETE_A, kilograms(100)));
    const { controller, drawn, targets, offered } = await follow(
      '#/workouts/find-threshold?riding=trains-or-races&paced=well',
      'time pressed',
    );
    expect(globalThis.location.hash).toContain('from=200');
    expect(drawn.length).toBeGreaterThan(0);
    for (const line of drawn) expect(line).toContain('200 W');
    expect(offered).toBe(true);
    expect(controller.getSnapshot().workout?.thresholdWatts).toBe(200);
    expect(targets.length).toBeGreaterThan(0);
    expect(Math.max(...targets)).toBeLessThanOrEqual(200);
    controller.dispose();
  });

  it('Before you start’s link lands on the ready-to-ride card with Start focused and the caution kept — D4, #3836', async () => {
    const { controller, arrival, offered } = await follow('#/workouts/find-threshold', 'here');
    expect(offered).toBe(true);
    // The one primary, and the press the link was for, already focused.
    expect(arrival.primaries).toEqual([START]);
    expect(arrival.focused).toBe(START);
    // The owner's caution and stop line, word for word, and describing Start.
    expect(arrival.caution).toBe(CAUTION);
    expect(arrival.stopLine).toBe(STOP_LINE);
    expect(arrival.describes).toContain('oyl-ready-to-ride-caution');
    expect(arrival.describes).toContain('oyl-ready-to-ride-stop-line');
    // And Start rode the test.
    expect(controller.getSnapshot().workout?.test?.kind).toBe('ramp');
    controller.dispose();
  });

  it('the same answer pressed on the screen: the app’s own 300 W, as before', async () => {
    await harness.write((store) => store.setAthleteMass(ATHLETE_A, kilograms(100)));
    const { controller, targets, offered } = await follow('#/workouts/find-threshold', 'here');
    expect(globalThis.location.hash).toContain('from=300');
    expect(offered).toBe(true);
    expect(controller.getSnapshot().workout?.thresholdWatts).toBe(300);
    expect(targets[0]).toBe(Math.round(0.45 * 300));
    controller.dispose();
  });

  it('a record that cannot be read gives no number the Ride screen takes as the app’s', async () => {
    // Answered on the screen, but the rider's record cannot be read: their
    // threshold is unknown, not absent. The starting point goes as a link's,
    // and the Ride screen, whose read fails too, refuses it.
    await setThreshold(watts(120));
    const { controller, targets, offered } = await follow(
      '#/workouts/find-threshold',
      'here',
      'unreadable',
    );
    expect(globalThis.location.hash).toContain('from=200');
    expect(offered).toBe(false);
    expect(document.body.textContent).toContain(STARTING_POINT_THRESHOLD_UNREADABLE);
    expect(controller.getSnapshot().workout).toBeUndefined();
    expect(targets).toEqual([]);
    controller.dispose();
  });
});
