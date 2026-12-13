// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * **A threshold test with a gap, through the real controller** — Owner
 * decision D3, #3835.
 *
 * The ramp built-in from *Ride it*'s own address, the REAL controller against
 * the #44 simulator's trainer, the ride saved through the real store, and the
 * REAL Ride screen drawing its result. Thirty seconds of power go missing at
 * the end of the effort, three ways:
 *
 * - the page hidden while the ride ticks on (the screen off, the app in the
 *   background): **the app was paused**;
 * - no tick at all for 30 s, with no word from the page (a suspended WebView,
 *   #3842's gap): **the app was paused**;
 * - the page on screen and the trainer's notifications stopped: **the sensor
 *   went quiet**.
 *
 * What is asserted is what the saved ride's result says and what the screen
 * draws: the gap's kind in words, the threshold as it stands, a probably-low
 * figure outside the reading, and one primary.
 */

import {
  BUILT_IN_WORKOUTS,
  revolutionsPerMinute,
  seconds,
  unixSeconds,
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

import { PRIMARY_BUTTON_SELECTOR } from '../a11y/button-hierarchy';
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
import { RIDE_AGAIN_TEXT, type TestRideEstimate } from '../workouts/threshold-test-result';
import { createRideController, type RideController } from './controller';
import { simulatedOpenTrainer } from './simulated-trainer-testing';

const THRESHOLD = 250;
const FLOOR = 50;
const GAP = 30;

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
  await harness.destroy();
});

/** A page whose visibility a test sets, as the screen going off and on would. */
class TestPage extends EventTarget {
  visibilityState: DocumentVisibilityState = 'visible';
  set(state: DocumentVisibilityState): void {
    this.visibilityState = state;
    this.dispatchEvent(new Event('visibilitychange'));
  }
}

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
  readonly page: TestPage;
  /** Ride `count` more seconds at 90 rpm, ticking the controller each one. */
  readonly ride: (count: number) => Promise<void>;
}

/** A paired trainer under control, a recording begun, and the ramp test started. */
async function rampUnderWay(beforeStart?: (page: TestPage) => void): Promise<Rig> {
  const { transport, bench } = createSimulator({
    devices: [ftmsTrainer({ id: 'kickr', name: 'KICKR 1F2A', minTargetPower: watts(FLOOR) })],
  });
  const page = new TestPage();
  let rides = 0;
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
    newSessionId: () => recordingSessionId(`a-test-${String((rides += 1))}`),
    now: () => bench.now,
    // The test page stands in for `document`, as `main.tsx` hands it in.
    page,
    openTrainer: simulatedOpenTrainer(bench, { written: [] }),
    rideSave: {
      newActivityId: () => activityId(`the-ramp-${String(rides)}`),
      newLapId: () => lapId('the-lap'),
      timeZone: 'Europe/London',
      store: {
        putFinishedRide: (saved) => harness.write(async (store) => store.putFinishedRide(saved)),
      },
    },
  });
  await controller.pair('trainer');
  await controller.requestTrainerControl();
  beforeStart?.(page);
  await controller.start();
  expect(controller.startWorkout(builtIn('ramp-test'), watts(THRESHOLD))).toBe(true);
  const ride = async (count: number): Promise<void> => {
    for (let each = 0; each < count; each += 1) {
      bench.rider.set({ cadence: revolutionsPerMinute(90) });
      bench.advance(seconds(1));
      await controller.tick(bench.now);
    }
  };
  const rig = { controller, bench, page, ride };
  await intoTheRamp(rig);
  return rig;
}

/** Into the ramp: step 5 and twenty seconds, so a whole minute is behind it. */
async function intoTheRamp(on: Rig): Promise<void> {
  for (
    let guard = 0;
    (on.controller.getSnapshot().workout?.elapsedSeconds ?? 0) < stepStarts(5) + 20;
  ) {
    guard += 1;
    if (guard > 3000) throw new Error('the workout did not move on');
    await on.ride(1);
  }
}

/** The trainer sends nothing for {@link GAP} seconds. */
function trainerQuiet(on: Rig): void {
  on.bench
    .device(deviceId('kickr'))
    .script({ kind: 'notification-dropout', duration: seconds(GAP) });
}

/** The rider stops the test straight after the gap, rides the cool-down a little, and stops. */
async function stopTheTestAndSave(on: Rig): Promise<TestRideEstimate> {
  on.controller.finishTestEffort();
  await on.ride(60);
  on.controller.endWorkout();
  await on.ride(5);
  on.controller.armStop();
  await on.controller.confirmStop();
  const offer = on.controller.getSnapshot().savedRide?.thresholdTest;
  if (offer === undefined) throw new Error('the ride was not saved with a test result');
  return offer;
}

/** The Ride screen over the stopped ride, its result card up. */
async function theResultScreen(on: Rig): Promise<HTMLElement> {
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
  const section = document.querySelector<HTMLElement>('[data-oyl-no-estimate]');
  if (section === null) throw new Error('no no-estimate section on the screen');
  return section;
}

/** The screen has exactly one primary, and it is a link that rides the test again. */
function onePrimaryRidesAgain(): void {
  const primaries = queryAll<HTMLElement>(document, PRIMARY_BUTTON_SELECTOR);
  expect(primaries.map((each) => each.textContent)).toEqual([RIDE_AGAIN_TEXT]);
  expect(primaries[0]?.tagName).toBe('A');
  expect(primaries[0]?.getAttribute('href')).toMatch(/^#\/ride\?/);
}

describe('a ramp with 30 s of power missing at its end — D3, #3835', () => {
  it('the page hidden: the app was paused, never the sensor or its battery', async () => {
    const on = await rampUnderWay();
    on.page.set('hidden');
    trainerQuiet(on);
    await on.ride(GAP);
    on.page.set('visible');
    const offer = await stopTheTestAndSave(on);
    expect(offer.gap).toBe('app-paused');
    expect(offer.estimate).toMatchObject({ kind: 'refused', why: 'power-dropout' });

    const section = await theResultScreen(on);
    const text = section.textContent ?? '';
    expect(text).toContain('The app was paused during the test');
    expect(text).not.toMatch(/sensor/i);
    expect(text).not.toMatch(/battery/i);
    expect(text).toContain(`Your threshold stays ${String(THRESHOLD)} W.`);
    onePrimaryRidesAgain();
    on.controller.dispose();
  });

  it('the page hidden and still hidden when the ride is saved: the pause is closed at the save', async () => {
    const on = await rampUnderWay();
    on.page.set('hidden');
    // Ten seconds of power first, so the gap is well clear of the pause's start.
    await on.ride(10);
    trainerQuiet(on);
    await on.ride(GAP);
    const offer = await stopTheTestAndSave(on);
    expect(offer.gap).toBe('app-paused');
    on.controller.dispose();
  });

  it('the page already hidden as the next ride starts: paused from the start', async () => {
    const on = await rampUnderWay();
    await stopTheTestAndSave(on);
    on.page.set('hidden');
    expect(await on.controller.startNewRide()).toBe(true);
    await on.controller.start();
    expect(on.controller.startWorkout(builtIn('ramp-test'), watts(THRESHOLD))).toBe(true);
    await intoTheRamp(on);
    trainerQuiet(on);
    await on.ride(GAP);
    const offer = await stopTheTestAndSave(on);
    expect(offer.gap).toBe('app-paused');
    on.controller.dispose();
  });

  it('a page hidden before any ride began is not a pause the ride saw', async () => {
    const on = await rampUnderWay((page) => {
      page.set('hidden');
    });
    trainerQuiet(on);
    await on.ride(GAP);
    const offer = await stopTheTestAndSave(on);
    expect(offer.gap).toBe('sensor-quiet');
    on.controller.dispose();
  });

  it('a disposed controller stops listening to the page', async () => {
    const on = await rampUnderWay();
    const removed: string[] = [];
    const remove = on.page.removeEventListener.bind(on.page);
    on.page.removeEventListener = (type: string, ...rest: [never, never?]) => {
      removed.push(type);
      remove(type, ...rest);
    };
    on.controller.dispose();
    expect(removed).toContain('visibilitychange');
  });

  it('no tick for 30 s and no word from the page: the app was paused', async () => {
    const on = await rampUnderWay();
    trainerQuiet(on);
    // A suspended WebView: the clock moves on and nothing in the page runs.
    on.bench.advance(seconds(GAP));
    await on.ride(1);
    const offer = await stopTheTestAndSave(on);
    expect(offer.gap).toBe('app-paused');
    on.controller.dispose();
  });

  it('the page on screen and no power arriving: the sensor went quiet', async () => {
    const on = await rampUnderWay();
    trainerQuiet(on);
    await on.ride(GAP);
    const offer = await stopTheTestAndSave(on);
    expect(offer.gap).toBe('sensor-quiet');

    const section = await theResultScreen(on);
    const text = section.textContent ?? '';
    expect(text).toContain(
      'Your power sensor went quiet during the test while the app was running',
    );
    expect(text).toContain(`Your threshold stays ${String(THRESHOLD)} W.`);
    on.controller.dispose();
  });

  it('a salvage from the best whole minute: probably low, outside the reading, and Ride the test again', async () => {
    const on = await rampUnderWay();
    trainerQuiet(on);
    await on.ride(GAP);
    const offer = await stopTheTestAndSave(on);
    const estimate = offer.estimate;
    if (estimate.kind !== 'refused') throw new Error('an estimate was made');
    // The minute before the gap was whole: step 4 and step 5, never the cool-down.
    expect(estimate.salvage?.thresholdPower).toBeGreaterThan(0);

    const section = await theResultScreen(on);
    const salvage = section.querySelector('[data-oyl-threshold-salvage]');
    expect(salvage?.textContent).toContain('probably low');
    expect(salvage?.textContent).toContain(`about ${String(estimate.salvage?.thresholdPower)} W`);
    // Never the big reading: there is none on a test that made no estimate.
    expect(document.querySelector('[data-oyl-threshold-reading]')).toBeNull();
    expect(section.querySelector('.oyl-reading')).toBeNull();
    onePrimaryRidesAgain();
    // The card's Done stepped down beside it, and is still there.
    const done = queryAll<HTMLButtonElement>(document, 'button').find(
      (each) => each.textContent === 'Done',
    );
    expect(done?.className).toContain('oyl-button--secondary');
    on.controller.dispose();
  });
});
