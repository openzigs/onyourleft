// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * A threshold test's estimate, offered after the ride and read back the next
 * day — #2307.
 *
 * The test is ridden as #2306 rides a built-in: from *Ride it*'s address,
 * through the real controller against the simulated trainer
 * (`simulated-trainer-testing.ts`), saved through the real store. The offer
 * is pressed on the real Ride screen, over an analysis port on that store.
 * Then the store is closed and opened again on a connection nothing wrote on,
 * and the answer is read back through the screens a rider would read it on —
 * the Analysis screen's threshold, and the watts in the next built-in's
 * preview — never from the object the offer wrote.
 */

import {
  BUILT_IN_WORKOUTS,
  RAMP_TEST,
  beatsPerMinute,
  seconds,
  unixSeconds,
  watts,
  type UnixSeconds,
  type Watts,
  type WorkoutTemplate,
} from '@onyourleft/domain';
import { createSimulator, ftmsTrainer } from '@onyourleft/sensors/simulator';
import {
  activityId,
  lapId,
  openActivityStore,
  recordingSessionId,
  type ActivityId,
  type ActivityStore,
} from '@onyourleft/store';
import {
  ATHLETE_A,
  createStoreHarness,
  seedAthletes,
  seedRecording,
  type StoreHarness,
} from '@onyourleft/store/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { PRIMARY_BUTTON_SELECTOR } from '../a11y/button-hierarchy';
import { matchHash } from '../shell/routes';
import {
  activateWithKeyboard,
  mount,
  queryAll,
  settle,
  typeInto,
  type Mounted,
} from '../testing/mount';
import { ActivityDetailView, READING_RIDE_TEXT } from '../views/ActivityDetailView';
import { AnalysisView } from '../views/AnalysisView';
import { RideView } from '../views/RideView';
import { WorkoutsView } from '../views/WorkoutsView';
import {
  builtInRideFromQuery,
  hrefForRidingBuiltIn,
  offeredWorkout,
} from '../workouts/built-in-ride';
import { EMPTY_TAILOR_DRAFT } from '../workouts/tailor';
import { NO_ESTIMATE_HEADING } from '../workouts/threshold-test-result';
import { createRideController, type RideController, type WorkoutChoices } from './controller';
import { simulatedOpenTrainer } from './simulated-trainer-testing';
import { THRESHOLD_OFFER_TEXT, ThresholdOffer } from './ThresholdOffer';
import { START } from './WorkoutPanel';

const THRESHOLD_NOW = 230;

let harness: StoreHarness;
let mounted: Mounted | undefined;
const opened: ActivityStore[] = [];

beforeEach(async () => {
  harness = createStoreHarness();
  await seedAthletes(harness);
  await harness.write((store) =>
    store.setAthleteThresholds(ATHLETE_A, {
      thresholdPower: watts(THRESHOLD_NOW),
      thresholdHeartRate: beatsPerMinute(170),
    }),
  );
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

/** A store on a connection of its own, as a page opens one. */
function freshStore(): ActivityStore {
  const store = openActivityStore(harness.databaseName);
  opened.push(store);
  return store;
}

/**
 * Rides saved so far in this file: every rig's ids are new, so two rides on
 * one store are two rows (#3834 opens two test rides' pages side by side).
 */
let rides = 0;

/** The controller over the simulated trainer, saving through the real store. */
function rig(): { readonly controller: RideController; readonly advance: () => Promise<void> } {
  const { transport, bench } = createSimulator({
    devices: [ftmsTrainer({ id: 'kickr', name: 'KICKR 1F2A' })],
  });
  let laps = 0;
  const controller = createRideController({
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
    newSessionId: () => recordingSessionId('test-session'),
    now: () => bench.now,
    openTrainer: simulatedOpenTrainer(bench, { written: [] }),
    rideSave: {
      // A new id for each ride, as production's are (#3626: which ride an offer is for matters).
      newActivityId: () => activityId(`the-test-${String((rides += 1))}`),
      newLapId: () => lapId(`lap-${String((laps += 1))}`),
      timeZone: 'Europe/London',
      store: {
        putFinishedRide: (ride) => harness.write(async (store) => store.putFinishedRide(ride)),
      },
    },
  });
  return {
    controller,
    advance: async () => {
      bench.advance(seconds(1));
      await controller.tick(bench.now);
    },
  };
}

/** One more second of the last {@link rideBuiltIn}'s ride, after it — #3626. */
let rideOn: () => Promise<void> = () => Promise.reject(new Error('no ride yet'));

/**
 * Ride a built-in from *Ride it*'s address for `forSeconds` of its workout,
 * then end the workout and the ride and save it.
 */
async function rideBuiltIn(
  id: string,
  forSeconds: number,
  choices?: WorkoutChoices,
): Promise<RideController> {
  const ride = builtInRideFromQuery(
    matchHash(hrefForRidingBuiltIn(template(id), EMPTY_TAILOR_DRAFT)).query,
  );
  if (ride === undefined) throw new Error('the address asks for no built-in');
  const offered = offeredWorkout(ride, ATHLETE_A, undefined, 1_800_000_000, undefined);
  if (offered.status !== 'offered') throw new Error(offered.message);
  const { controller, advance } = rig();
  rideOn = advance;
  await controller.pair('trainer');
  await controller.requestTrainerControl();
  await controller.start();
  expect(controller.startWorkout(offered.record, watts(THRESHOLD_NOW), undefined, choices)).toBe(
    true,
  );
  for (let guard = 0; (controller.getSnapshot().workout?.elapsedSeconds ?? 0) < forSeconds;) {
    if ((guard += 1) > forSeconds * 3) throw new Error('the workout did not move on');
    await advance();
  }
  controller.endWorkout();
  await advance();
  controller.armStop();
  await controller.confirmStop();
  return controller;
}

/** The Ride screen after the ride, over an analysis port on a store of its own. */
async function rideScreen(controller: RideController): Promise<void> {
  mounted = await mount(
    <RideView controller={controller} analysis={{ athleteId: ATHLETE_A, store: freshStore() }} />,
  );
  // The offer, and the rider's threshold now, which is read after it appears.
  await untilSettled(() =>
    (document.body.textContent ?? '').includes(`it is ${String(THRESHOLD_NOW)} W now`),
  );
}

async function untilSettled(done: () => boolean): Promise<void> {
  for (let turn = 0; !done(); turn += 1) {
    if (turn > 200) throw new Error('the screen never settled');
    await settle();
  }
}

function buttonSaying(text: string): HTMLButtonElement {
  const found = queryAll<HTMLButtonElement>(document, 'button').find(
    (each) => each.textContent === text,
  );
  if (found === undefined) throw new Error(`no button “${text}”`);
  return found;
}

/** Close everything, as a reload does, and open the Analysis screen on a fresh store. */
async function analysisThresholdAfterReload(): Promise<string> {
  mounted?.unmount();
  for (const store of opened.splice(0)) store.close();
  await harness.discard();
  mounted = await mount(<AnalysisView port={{ athleteId: ATHLETE_A, store: freshStore() }} />);
  const field = (): HTMLInputElement | null =>
    document.querySelector<HTMLInputElement>('#oyl-threshold-power');
  await untilSettled(() => (field()?.value ?? '') !== '');
  return field()?.value ?? '';
}

/** The next built-in's preview, on a fresh store: the watts line. */
async function previewWattsLine(): Promise<string> {
  mounted?.unmount();
  mounted = await mount(
    <WorkoutsView
      port={{ athleteId: ATHLETE_A, store: freshStore() }}
      analysis={{ athleteId: ATHLETE_A, store: freshStore() }}
      selected="built-in:sweet-spot-3x12"
    />,
  );
  await untilSettled(() => (document.body.textContent ?? '').includes('In watts from'));
  const line = queryAll(document, '[data-oyl-tailor-preview] p').find((each) =>
    (each.textContent ?? '').startsWith('In watts from'),
  );
  return line?.textContent ?? '';
}

/**
 * Close everything, as a reload does, and open the Analysis screen on a fresh
 * store with the clock at `now`: what it says under the threshold power —
 * #3689.
 */
async function analysisSetByAfterReload(now: UnixSeconds): Promise<string> {
  mounted?.unmount();
  for (const store of opened.splice(0)) store.close();
  await harness.discard();
  mounted = await mount(
    <AnalysisView port={{ athleteId: ATHLETE_A, store: freshStore(), now: () => now }} />,
  );
  const line = (): Element | null => document.querySelector('[data-oyl-threshold-set-by]');
  await untilSettled(() => line() !== null);
  return line()?.textContent ?? '';
}

/** 3 December 2026, midday UTC: the day the threshold is set on (#3689). */
const SET_AT = unixSeconds(1_796_299_200);
const DAY = 24 * 60 * 60;

describe('the Analysis screen says how and when the threshold was set — #3689', () => {
  it('after Set on a ramp’s result: "Set from a ramp test on" the clock’s day, read from a fresh store', async () => {
    const controller = await rideBuiltIn('ramp-test', 480 + 600);
    const offer = controller.getSnapshot().savedRide?.thresholdTest;
    if (offer?.estimate.kind !== 'estimate') throw new Error('no estimate was made');
    const estimate = offer.estimate.thresholdPower;
    mounted = await mount(
      <RideView
        controller={controller}
        analysis={{ athleteId: ATHLETE_A, store: freshStore(), now: () => SET_AT }}
      />,
    );
    await untilSettled(() =>
      (document.body.textContent ?? '').includes(`it is ${String(THRESHOLD_NOW)} W now`),
    );
    await activateWithKeyboard(buttonSaying(THRESHOLD_OFFER_TEXT.accept(estimate)));
    await untilSettled(() =>
      (document.body.textContent ?? '').includes(THRESHOLD_OFFER_TEXT.accepted(estimate)),
    );
    controller.dispose();

    expect(await analysisSetByAfterReload(unixSeconds(SET_AT + DAY))).toBe(
      'Set from a ramp test on 3 December 2026.',
    );
  });

  it('after a number typed on the Analysis form and saved: "Typed in on" the clock’s day', async () => {
    mounted = await mount(
      <AnalysisView port={{ athleteId: ATHLETE_A, store: freshStore(), now: () => SET_AT }} />,
    );
    const field = (): HTMLInputElement | null =>
      document.querySelector<HTMLInputElement>('#oyl-threshold-power');
    // No ride on this device, so the box is not seeded; the stored power is read for the save.
    await untilSettled(() => field() !== null);
    for (let turn = 0; turn < 5; turn += 1) await settle();
    const power = field();
    if (power === null) throw new Error('no threshold power field');
    await typeInto(power, '262');
    await activateWithKeyboard(buttonSaying('Save thresholds'));
    await untilSettled(() => (document.body.textContent ?? '').includes('Saved.'));

    expect(await analysisSetByAfterReload(unixSeconds(SET_AT + 57 * DAY))).toBe(
      'Typed in on 3 December 2026. That was 8 weeks ago. A fresh test keeps workout targets ' +
        'right for you.',
    );
  });
});

describe('a test ridden from a starting point offers itself again from it — #3687', () => {
  it('a ramp stopped in its warm-up, begun against a starting point, links on with that number', async () => {
    const controller = await rideBuiltIn('ramp-test', 120, { against: 'starting-point' });
    const offer = controller.getSnapshot().savedRide?.thresholdTest;
    expect(offer?.estimate.kind).toBe('refused');
    mounted = await mount(
      <RideView controller={controller} analysis={{ athleteId: ATHLETE_A, store: freshStore() }} />,
    );
    await untilSettled(() => (document.body.textContent ?? '').includes(NO_ESTIMATE_HEADING));
    const href = document.querySelector('[data-oyl-threshold-offer] a')?.getAttribute('href');
    expect(href).toContain(`from=${String(THRESHOLD_NOW)}`);
    controller.dispose();
  });
});

describe('after a ramp test, the estimate is offered — #2307', () => {
  it('Accept: the Analysis screen and the next built-in’s preview read it from a fresh store, and heart rate is kept', async () => {
    // The warm-up and ten one-minute steps.
    const controller = await rideBuiltIn('ramp-test', 480 + 600);
    const offer = controller.getSnapshot().savedRide?.thresholdTest;
    if (offer?.estimate.kind !== 'estimate') throw new Error('no estimate was made');
    const estimate = offer.estimate.thresholdPower;
    expect(estimate).toBeGreaterThan(0);
    expect(estimate).not.toBe(THRESHOLD_NOW);

    await rideScreen(controller);
    const said = document.querySelector('[data-oyl-threshold-offer]')?.textContent ?? '';
    expect(said).toContain(
      `Your ramp test suggests a threshold of about ${String(estimate)} W (it is ${String(THRESHOLD_NOW)} W now).`,
    );
    expect(said).toContain('75 % of your best minute');
    await activateWithKeyboard(buttonSaying(THRESHOLD_OFFER_TEXT.accept(estimate)));
    await untilSettled(() =>
      (document.body.textContent ?? '').includes(THRESHOLD_OFFER_TEXT.accepted(estimate)),
    );
    controller.dispose();

    expect(await analysisThresholdAfterReload()).toBe(String(estimate));
    expect(await previewWattsLine()).toBe(
      `In watts from your threshold power of ${String(estimate)} W.`,
    );
    // Only the power changed: the threshold heart rate is the one set before.
    const athlete = await harness.read((store) => store.getAthlete(ATHLETE_A));
    expect(athlete?.thresholdHeartRate).toBe(170);
  });

  it('Accept: the same Ride screen reads the new threshold at once, for the next workout', async () => {
    // The rider has no threshold power yet, so the workout panel cannot start anything.
    await harness.write((store) =>
      store.setAthleteThresholds(ATHLETE_A, {
        thresholdPower: undefined,
        thresholdHeartRate: beatsPerMinute(170),
      }),
    );
    const controller = await rideBuiltIn('ramp-test', 480 + 600);
    const offer = controller.getSnapshot().savedRide?.thresholdTest;
    if (offer?.estimate.kind !== 'estimate') throw new Error('no estimate was made');
    const estimate = offer.estimate.thresholdPower;
    mounted = await mount(
      <RideView controller={controller} analysis={{ athleteId: ATHLETE_A, store: freshStore() }} />,
    );
    const said = (): string => document.body.textContent ?? '';
    await untilSettled(() => said().includes('Set your threshold power on the Analysis screen'));

    await activateWithKeyboard(buttonSaying(THRESHOLD_OFFER_TEXT.accept(estimate)));
    await untilSettled(() => said().includes(THRESHOLD_OFFER_TEXT.accepted(estimate)));
    // Without leaving the screen: the workout panel now has a threshold to ride at.
    await untilSettled(() => !said().includes('Set your threshold power on the Analysis screen'));
    expect(said()).toContain('No workouts saved on this device yet');
    controller.dispose();
  });

  it('Keep: the threshold is unchanged after a reload, read the same way', async () => {
    const controller = await rideBuiltIn('ramp-test', 480 + 600);
    await rideScreen(controller);
    await activateWithKeyboard(buttonSaying(THRESHOLD_OFFER_TEXT.keep(watts(THRESHOLD_NOW))));
    await settle();
    expect(document.body.textContent).toContain(THRESHOLD_OFFER_TEXT.kept);
    // The owner's ruling of 2026-11-07 (b): no "Done:" before the answer.
    expect(document.body.textContent).not.toContain(`Done: ${THRESHOLD_OFFER_TEXT.kept}`);
    controller.dispose();

    expect(await analysisThresholdAfterReload()).toBe(String(THRESHOLD_NOW));
    expect(await previewWattsLine()).toBe(
      `In watts from your threshold power of ${String(THRESHOLD_NOW)} W.`,
    );
  });

  it('sizes the ramp’s steps from the threshold it was ridden against — #3679', async () => {
    // Three and a half steps against 230 W: a best minute near 0.72 × 230 W,
    // an estimate near 124 W, and steps of round(230 × 0.06) = 14 W, over 8 %
    // of it. The controller is what hands the domain that 230 W.
    const controller = await rideBuiltIn('ramp-test', 480 + 210);
    const offer = controller.getSnapshot().savedRide?.thresholdTest;
    if (offer?.estimate.kind !== 'estimate') throw new Error('no estimate was made');
    expect(offer.estimate.caveats).toEqual(['steps-large']);
    controller.dispose();
  });

  it('a ramp given up in its warm-up says why, and offers nothing to accept', async () => {
    const controller = await rideBuiltIn('ramp-test', 120);
    const offer = controller.getSnapshot().savedRide?.thresholdTest;
    expect(offer?.estimate.kind).toBe('refused');
    mounted = await mount(
      <RideView controller={controller} analysis={{ athleteId: ATHLETE_A, store: freshStore() }} />,
    );
    await untilSettled(() => (document.body.textContent ?? '').includes('No estimate this time'));
    const shown = document.querySelector('[data-oyl-threshold-offer]');
    expect(shown?.textContent).toContain(
      'The test was stopped during its warm-up, before the part that makes an estimate.',
    );
    expect(shown?.querySelectorAll('button')).toHaveLength(0);
    controller.dispose();
  });
});

describe('a ride that was not a test shows no estimate — #2307', () => {
  it('saves no threshold test, and the Ride screen offers none', async () => {
    const controller = await rideBuiltIn('recovery-easy-spin', 120);
    expect(controller.getSnapshot().savedRide).toBeDefined();
    expect(controller.getSnapshot().savedRide?.thresholdTest).toBeUndefined();
    mounted = await mount(
      <RideView controller={controller} analysis={{ athleteId: ATHLETE_A, store: freshStore() }} />,
    );
    await settle();
    expect(document.querySelector('[data-oyl-threshold-offer]')).toBeNull();
    expect(document.body.textContent).not.toContain('threshold estimate');
    controller.dispose();
  });
});

/**
 * A workout opened or pressed over a saved test whose estimate is not
 * answered — the owner's ruling of 2026-12-02 on #3626: no offer is lost.
 * Opening a workout leaves the card and the offer; pressing its *Ride*
 * starts a new recording and draws the offer beside it until it is answered.
 */
describe('a workout over an unanswered estimate — #3626', () => {
  const WORKOUT_ADDRESS = 'workout=built-in%3Aendurance-gentle-surges';
  const RIDE_IT = 'Ride Endurance with gentle surges';
  const said = (): string => document.body.textContent ?? '';
  const offerShown = (): boolean => document.querySelector('[data-oyl-threshold-offer]') !== null;

  function estimateOf(controller: RideController): Watts {
    const offer = controller.getSnapshot().savedRide?.thresholdTest;
    if (offer?.estimate.kind !== 'estimate') throw new Error('no estimate was made');
    return offer.estimate.thresholdPower;
  }

  /** The Ride screen opened from *Ride it*: a workout in its address. */
  async function workoutScreen(controller: RideController): Promise<void> {
    mounted?.unmount();
    mounted = await mount(
      <RideView
        controller={controller}
        analysis={{ athleteId: ATHLETE_A, store: freshStore() }}
        query={WORKOUT_ADDRESS}
      />,
    );
    // A row's *Ride* over a saved card, or (D4, #3836) the ready-to-ride
    // card's line once the screen is idle.
    await untilSettled(() =>
      queryAll(document, 'button').some(
        (each) => each.textContent === RIDE_IT || each.textContent === START,
      ),
    );
  }

  async function pressRide(controller: RideController): Promise<void> {
    await activateWithKeyboard(buttonSaying(RIDE_IT));
    await untilSettled(() => controller.getSnapshot().workout?.status === 'running');
  }

  it('opening the workout leaves the saved test’s card and its offer; once answered, opening it again puts them away', async () => {
    const controller = await rideBuiltIn('ramp-test', 480 + 600);
    await workoutScreen(controller);
    await untilSettled(() => said().includes(`it is ${String(THRESHOLD_NOW)} W now`));

    expect(controller.getSnapshot().phase).toBe('stopped');
    expect(said()).toContain('Ride saved');
    // One estimate, under its card — never drawn a second time beside it.
    expect(document.querySelectorAll('[data-oyl-threshold-offer]')).toHaveLength(1);

    await activateWithKeyboard(buttonSaying(THRESHOLD_OFFER_TEXT.keep(watts(THRESHOLD_NOW))));
    await settle();
    expect(controller.getSnapshot().thresholdOffer?.answered).toBe(true);
    // Away and back to the same address: the answered offer holds nothing back.
    await workoutScreen(controller);
    await untilSettled(() => controller.getSnapshot().phase === 'idle');
    expect(said()).not.toContain('Ride saved');
    expect(offerShown()).toBe(false);
    controller.dispose();
  });

  it('pressing Ride starts a new recording and the offer comes beside it; Set there writes the threshold', async () => {
    const controller = await rideBuiltIn('ramp-test', 480 + 600);
    const estimate = estimateOf(controller);
    await workoutScreen(controller);

    await pressRide(controller);
    expect(controller.getSnapshot().phase).toBe('recording');
    expect(controller.getSnapshot().savedRide).toBeUndefined();
    expect(said()).not.toContain('Ride saved');
    // The offer, beside the new ride.
    expect(offerShown()).toBe(true);
    // D2, #3834: beside a ride in progress *Set* is not the primary (#668).
    expect(
      queryAll(document, `[data-oyl-threshold-offer] ${PRIMARY_BUTTON_SELECTOR}`),
    ).toHaveLength(0);
    await activateWithKeyboard(buttonSaying(THRESHOLD_OFFER_TEXT.accept(estimate)));
    await untilSettled(() => said().includes(THRESHOLD_OFFER_TEXT.accepted(estimate)));
    // The answer stays where it was given.
    expect(offerShown()).toBe(true);
    controller.dispose();

    expect(await analysisThresholdAfterReload()).toBe(String(estimate));
  });

  it('answered under the card, the offer is not drawn again beside the new ride', async () => {
    const controller = await rideBuiltIn('ramp-test', 480 + 600);
    await workoutScreen(controller);
    await untilSettled(() => said().includes(`it is ${String(THRESHOLD_NOW)} W now`));
    await activateWithKeyboard(buttonSaying(THRESHOLD_OFFER_TEXT.keep(watts(THRESHOLD_NOW))));
    await settle();

    await pressRide(controller);
    expect(controller.getSnapshot().phase).toBe('recording');
    expect(offerShown()).toBe(false);
    controller.dispose();
  });

  it('Done puts the offer away with the card: Ride pressed afterwards draws no offer', async () => {
    const controller = await rideBuiltIn('ramp-test', 480 + 600);
    await workoutScreen(controller);
    await untilSettled(() => said().includes(`it is ${String(THRESHOLD_NOW)} W now`));
    await activateWithKeyboard(buttonSaying('Done'));
    await settle();
    expect(controller.getSnapshot().thresholdOffer).toBeUndefined();

    await pressRide(controller);
    expect(controller.getSnapshot().phase).toBe('recording');
    expect(offerShown()).toBe(false);
    controller.dispose();
  });

  it('an answer for another ride marks nothing — #3626’s re-review', async () => {
    const controller = await rideBuiltIn('ramp-test', 480 + 600);
    const held = controller.getSnapshot().thresholdOffer;
    expect(held?.answered).toBe(false);
    controller.noteThresholdOfferAnswered(activityId('another-ride'));
    expect(controller.getSnapshot().thresholdOffer?.answered).toBe(false);
    controller.noteThresholdOfferAnswered(held!.activityId);
    expect(controller.getSnapshot().thresholdOffer?.answered).toBe(true);
    controller.dispose();
  });

  it('Done on a later ride’s card leaves the earlier ride’s offer beside the screen — #3626’s re-review', async () => {
    const controller = await rideBuiltIn('ramp-test', 480 + 600);
    const test = controller.getSnapshot().savedRide?.activityId;
    await workoutScreen(controller);
    await pressRide(controller);
    // The workout ridden and saved: a card of its own, with no estimate.
    for (let second = 0; second < 3; second += 1) {
      await rideOn();
    }
    controller.armStop();
    await controller.confirmStop();
    await untilSettled(() => said().includes('Ride saved'));
    const later = controller.getSnapshot().savedRide?.activityId;
    expect(later).toBeDefined();
    expect(later).not.toBe(test);
    expect(offerShown()).toBe(true);

    await activateWithKeyboard(buttonSaying('Done'));
    await settle();
    expect(said()).not.toContain('Ride saved');
    // The test's estimate is still there to answer.
    expect(controller.getSnapshot().thresholdOffer?.activityId).toBe(test);
    expect(offerShown()).toBe(true);
    controller.dispose();
  });

  it('Not now, beside the new ride, puts the offer away for good and writes nothing — #3626’s re-review', async () => {
    const controller = await rideBuiltIn('ramp-test', 480 + 600);
    await workoutScreen(controller);
    await pressRide(controller);
    expect(offerShown()).toBe(true);
    // Not under the card: the card has *Done*.
    await activateWithKeyboard(
      buttonSaying(`${THRESHOLD_OFFER_TEXT.notNow}: ${THRESHOLD_OFFER_TEXT.heading}`),
    );
    await settle();
    expect(offerShown()).toBe(false);
    // Focus is not dropped to the page (WCAG 2.2 SC 2.4.3): with nothing to
    // recover on this device, it is the trainer group's heading — never a
    // ride control.
    expect(document.activeElement?.tagName).toBe('H2');
    expect(document.activeElement?.textContent).toBe('Trainer');
    expect(controller.getSnapshot().thresholdOffer?.answered).toBe(true);
    // Not drawn again on a screen mounted again, the workout still riding.
    mounted?.unmount();
    mounted = await mount(
      <RideView
        controller={controller}
        analysis={{ athleteId: ATHLETE_A, store: freshStore() }}
        query={WORKOUT_ADDRESS}
      />,
    );
    await untilSettled(() => said().includes('Workout: '));
    expect(offerShown()).toBe(false);
    controller.dispose();

    expect(await analysisThresholdAfterReload()).toBe(String(THRESHOLD_NOW));
  });

  it('Not now mid-ride hands focus to the Trainer heading: the rides still on this device are not offered mid-ride — #3626’s re-review, D4 (#3837)', async () => {
    const controller = await rideBuiltIn('ramp-test', 480 + 600);
    // An older ride left on this device. Until D4 it was offered back beside
    // the new ride, and *Not now* handed focus to its heading.
    await seedRecording(harness, ATHLETE_A, { state: 'stopped' });
    await workoutScreen(controller);
    await pressRide(controller);
    await untilSettled(() => controller.getSnapshot().recoverable.length > 0);
    // D4, #3837: never mid-ride.
    expect(said()).not.toContain('Rides still on this device');
    await activateWithKeyboard(
      buttonSaying(`${THRESHOLD_OFFER_TEXT.notNow}: ${THRESHOLD_OFFER_TEXT.heading}`),
    );
    await settle();
    expect(offerShown()).toBe(false);
    expect(document.activeElement?.textContent).toBe('Trainer');
    controller.dispose();
  });
});

describe('nothing is written except by Set — #3687', () => {
  /** The athlete row's threshold fields, read on a store nothing else wrote on, as JSON. */
  async function thresholdFields(): Promise<string> {
    mounted?.unmount();
    mounted = undefined;
    for (const store of opened.splice(0)) store.close();
    await harness.discard();
    const athlete = await freshStore().getAthlete(ATHLETE_A);
    return JSON.stringify({
      thresholdPower: athlete?.thresholdPower,
      thresholdHeartRate: athlete?.thresholdHeartRate,
    });
  }

  /**
   * The saved ride's row as it is ON DISK, read behind the store's back: the
   * store maps a row field by field both ways, so a field it does not know
   * would be invisible to `getActivity` and still be written.
   */
  async function rawActivityRow(id: string): Promise<unknown> {
    await harness.discard();
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(harness.databaseName);
      request.onsuccess = () => {
        resolve(request.result);
      };
      request.onerror = () => {
        reject(request.error ?? new Error('the database did not open'));
      };
    });
    try {
      const rows = await new Promise<unknown[]>((resolve, reject) => {
        const read = database.transaction('activities').objectStore('activities').getAll();
        read.onsuccess = () => {
          resolve(read.result as unknown[]);
        };
        read.onerror = () => {
          reject(read.error ?? new Error('the activities were not read'));
        };
      });
      return rows.find((row) => (row as { readonly id?: unknown }).id === id);
    } finally {
      database.close();
    }
  }

  /**
   * Every key of a saved ride, its facts' too, that could hold an estimate.
   *
   * `ridAgainst` is the athlete's threshold before the ride. #3670 keeps the
   * threshold a workout was ridden against on the ride (`workoutThreshold`),
   * which is that threshold as it was and not an estimate, so it is let pass
   * only while it equals it, and only at `rideFacts.workoutThreshold`: an
   * estimate written there, or a key of that name anywhere else, is still caught.
   * The comparison holds because these cases ride the workout against the same
   * threshold the athlete row holds (`rideBuiltIn` passes `THRESHOLD_NOW` to
   * `startWorkout`); a case that rides against another value goes red here, which
   * is the safe way round.
   */
  function estimateKeys(record: unknown, ridAgainst: number | undefined): string[] {
    const keys: string[] = [];
    const walk = (value: unknown, path: string): void => {
      if (typeof value !== 'object' || value === null) return;
      for (const [key, inner] of Object.entries(value)) {
        // `calories.basis` is how the calorie figure was made (#2433), not a test.
        const asRidden =
          path === 'rideFacts.' && key === 'workoutThreshold' && inner === ridAgainst;
        if (/estimate|basis|threshold(?!Share)/i.test(key) && path !== 'calories.' && !asRidden) {
          keys.push(`${path}${key}`);
        }
        walk(inner, `${path}${key}.`);
      }
    };
    walk(record, '');
    return keys;
  }

  it.each([
    ['ramp-test', 120, 'effort-not-reached'],
    ['ramp-test', 480 + 100, 'effort-too-short'],
    ['twenty-minute-test', 2160 + 300, 'effort-too-short'],
  ] as const)(
    'a stopped %s (%i s, %s): no Set, the athlete row as before, no estimate on the ride',
    async (id, forSeconds, why) => {
      const before = await thresholdFields();
      const controller = await rideBuiltIn(id, forSeconds);
      const saved = controller.getSnapshot().savedRide;
      const offer = saved?.thresholdTest;
      if (offer?.estimate.kind !== 'refused') throw new Error('an estimate was made');
      expect(offer.estimate.why).toBe(why);
      // Nothing to hold apart, either: a refusal is never offered beside a new ride.
      expect(controller.getSnapshot().thresholdOffer).toBeUndefined();
      mounted = await mount(
        <RideView
          controller={controller}
          analysis={{ athleteId: ATHLETE_A, store: freshStore() }}
        />,
      );
      await untilSettled(() => (document.body.textContent ?? '').includes(NO_ESTIMATE_HEADING));
      const shown = document.querySelector('[data-oyl-threshold-offer]');
      expect(shown?.querySelectorAll('button')).toHaveLength(0);
      expect(shown?.querySelectorAll('a').length).toBeGreaterThan(0);
      if (id === 'ramp-test' && why === 'effort-too-short') {
        // Lower than the 230 W it was ridden against, as the controller handed it on.
        expect(shown?.querySelector('a')?.getAttribute('href')).toContain('from=175');
      }
      controller.dispose();

      expect(await thresholdFields()).toBe(before);
      const ridAgainst = (JSON.parse(before) as { readonly thresholdPower?: number })
        .thresholdPower;
      expect(ridAgainst).toBeDefined();
      const activity = await freshStore().getActivity(ATHLETE_A, saved?.activityId as never);
      expect(activity).toBeDefined();
      expect(estimateKeys(activity, ridAgainst)).toEqual([]);
      const row = await rawActivityRow(String(saved?.activityId));
      expect(row).toBeDefined();
      expect(estimateKeys(row, ridAgainst)).toEqual([]);
    },
  );

  it.each(['power-dropout', 'no-power'] as const)(
    'a test refused for %s: the athlete row as before',
    async (why) => {
      // The simulated trainer always reports power, so these two are the
      // domain's refusals handed to the screen over the real store.
      const before = await thresholdFields();
      mounted = await mount(
        <ThresholdOffer
          offer={{
            test: 'ramp',
            estimate: { kind: 'refused', why, riddenSeconds: 400, reason: 'No power.' },
          }}
          current={watts(THRESHOLD_NOW)}
          analysis={{ athleteId: ATHLETE_A, store: freshStore() }}
          onAccepted={() => undefined}
        />,
      );
      await settle();
      expect(document.querySelectorAll('[data-oyl-threshold-offer] button')).toHaveLength(0);
      expect(await thresholdFields()).toBe(before);
    },
  );

  it('a ramp ridden to its top: "at least" is held as an offer, Set writes the floor', async () => {
    // The warm-up, every step, and a little of the cool-down.
    const steps = RAMP_TEST.template.mainSet.blocks.length * 60;
    const controller = await rideBuiltIn('ramp-test', 480 + steps + 30);
    const offer = controller.getSnapshot().savedRide?.thresholdTest;
    if (offer?.estimate.kind !== 'at-least') throw new Error('not an "at least"');
    const floor = offer.estimate.thresholdPower;
    // #3626's offer beside a new ride holds it too, as it holds an estimate.
    expect(controller.getSnapshot().thresholdOffer?.offer).toEqual(offer);
    mounted = await mount(
      <RideView controller={controller} analysis={{ athleteId: ATHLETE_A, store: freshStore() }} />,
    );
    // The offer, and the threshold now read after it: a block at 90 % of 230 W.
    await untilSettled(() => (document.body.textContent ?? '').includes('(it is 207 W now)'));
    expect(document.body.textContent).toContain(`Your threshold is at least ${String(floor)} W.`);
    await activateWithKeyboard(buttonSaying(THRESHOLD_OFFER_TEXT.accept(floor)));
    await untilSettled(() =>
      (document.body.textContent ?? '').includes(THRESHOLD_OFFER_TEXT.accepted(floor)),
    );
    controller.dispose();
    expect(await analysisThresholdAfterReload()).toBe(String(floor));
  });

  it('pressing nothing and leaving: the threshold is as it was on a fresh store', async () => {
    const controller = await rideBuiltIn('ramp-test', 480 + 600);
    await rideScreen(controller);
    controller.dispose();
    expect(await analysisThresholdAfterReload()).toBe(String(THRESHOLD_NOW));
  });
});

/**
 * Owner decision D2, #3834, on the Ride screen: the estimate is the largest
 * number in the result — the metric cards' size, where the card's readings
 * are a menu fact's — *Set my threshold to N W* is the screen's one primary,
 * and *Keep N W* names the threshold now. Once answered, *Done* leads again.
 */
describe('the result with the number — D2, #3834', () => {
  const primaries = (): string[] =>
    queryAll(document, PRIMARY_BUTTON_SELECTOR).map((each) => each.textContent ?? '');

  async function rideScreenAfterRamp(): Promise<{ controller: RideController; estimate: Watts }> {
    const controller = await rideBuiltIn('ramp-test', 480 + 600);
    const offer = controller.getSnapshot().savedRide?.thresholdTest;
    if (offer?.estimate.kind !== 'estimate') throw new Error('no estimate was made');
    await rideScreen(controller);
    return { controller, estimate: offer.estimate.thresholdPower };
  }

  it('the estimate is the one metric-size reading, Set the only primary, Keep names the threshold now', async () => {
    const { controller, estimate } = await rideScreenAfterRamp();
    const result = document.querySelectorAll('[data-oyl-result-card] .oyl-reading');
    expect(result.length).toBeGreaterThan(0);
    for (const reading of result) expect(reading.classList).not.toContain('oyl-reading--metric');
    // The result is the card and its offer; the live readings above them are not.
    const big = document.querySelectorAll(
      '[data-oyl-result-card] .oyl-reading--metric, [data-oyl-threshold-offer] .oyl-reading--metric',
    );
    expect(big).toHaveLength(1);
    expect(big[0]?.closest('[data-oyl-threshold-reading]')).not.toBeNull();
    expect(big[0]?.textContent).toBe(`${String(estimate)} W`);
    expect(primaries()).toEqual([THRESHOLD_OFFER_TEXT.accept(estimate)]);
    expect(buttonSaying('Done').classList).toContain('oyl-button--secondary');
    expect(buttonSaying(`Keep ${String(THRESHOLD_NOW)} W`)).toBeDefined();
    controller.dispose();
  });

  it('answered with Keep, Done is the one primary again and nothing was written', async () => {
    const { controller } = await rideScreenAfterRamp();
    await activateWithKeyboard(buttonSaying(THRESHOLD_OFFER_TEXT.keep(watts(THRESHOLD_NOW))));
    await untilSettled(() => primaries().join() === 'Done');
    controller.dispose();
    expect(await analysisThresholdAfterReload()).toBe(String(THRESHOLD_NOW));
  });

  it('answered with Set, Done is the one primary again', async () => {
    const { controller, estimate } = await rideScreenAfterRamp();
    await activateWithKeyboard(buttonSaying(THRESHOLD_OFFER_TEXT.accept(estimate)));
    await untilSettled(() =>
      (document.body.textContent ?? '').includes(THRESHOLD_OFFER_TEXT.accepted(estimate)),
    );
    expect(primaries()).toEqual(['Done']);
    controller.dispose();
  });

  it('with no threshold set, the second answer says it stays unset', async () => {
    await harness.write((store) =>
      store.setAthleteThresholds(ATHLETE_A, {
        thresholdPower: undefined,
        thresholdHeartRate: beatsPerMinute(170),
      }),
    );
    const controller = await rideBuiltIn('ramp-test', 480 + 600);
    mounted = await mount(
      <RideView controller={controller} analysis={{ athleteId: ATHLETE_A, store: freshStore() }} />,
    );
    await untilSettled(() => (document.body.textContent ?? '').includes('you have none set now'));
    expect(buttonSaying(THRESHOLD_OFFER_TEXT.keep(undefined)).textContent).toBe(
      'Leave my threshold unset',
    );
    controller.dispose();
  });
});

/**
 * Owner decision D2, #3834, on the SAVED ride's page: a rider who left the
 * Ride screen can still act on the estimate. Rides ridden through the real
 * controller and saved through the real store; each page opened on a store
 * of its own, as a reload does; *Set* there read back through the path the
 * Analysis screen reads (`analysis/store-port.ts`) on a fresh connection.
 */
describe('the saved ride’s page shows its own estimate — D2, #3834', () => {
  const offerSection = (): Element | null => document.querySelector('[data-oyl-threshold-offer]');

  function savedOf(controller: RideController): { id: ActivityId; estimate: Watts } {
    const saved = controller.getSnapshot().savedRide;
    const offer = saved?.thresholdTest;
    if (saved === undefined || offer?.estimate.kind !== 'estimate') {
      throw new Error('no estimate was made');
    }
    return { id: saved.activityId, estimate: offer.estimate.thresholdPower };
  }

  /** The ride's page, on stores nothing else opened, once its overview is read. */
  async function ridePage(id: ActivityId): Promise<void> {
    mounted?.unmount();
    mounted = await mount(
      <ActivityDetailView
        port={{ athleteId: ATHLETE_A, store: freshStore() }}
        analysis={{ athleteId: ATHLETE_A, store: freshStore() }}
        activityId={String(id)}
      />,
    );
    await untilSettled(() => {
      const text = document.body.textContent ?? '';
      return text.includes('Traces') && !text.includes(READING_RIDE_TEXT);
    });
  }

  /** The page of a test ride, once its offer is drawn. */
  async function testRidePage(id: ActivityId): Promise<Element> {
    await ridePage(id);
    await untilSettled(() => offerSection() !== null);
    const section = offerSection();
    if (section === null) throw new Error('no offer');
    return section;
  }

  /** A page that should have no offer: read through, then a few more turns for a late one. */
  async function settledPage(id: ActivityId): Promise<void> {
    await ridePage(id);
    for (let turn = 0; turn < 20; turn += 1) await settle();
  }

  it('two test rides: each page shows its own number, the same offer the Ride screen made', async () => {
    const first = await rideBuiltIn('ramp-test', 480 + 600);
    const one = savedOf(first);
    await rideScreen(first);
    const onRideScreen = offerSection()?.textContent ?? '';
    first.dispose();
    const second = await rideBuiltIn('ramp-test', 480 + 300);
    const two = savedOf(second);
    second.dispose();
    expect(two.id).not.toBe(one.id);
    expect(two.estimate).not.toBe(one.estimate);

    for (const [ride, other] of [
      [one, two],
      [two, one],
    ] as const) {
      const section = await testRidePage(ride.id);
      const reading = section.querySelector('.oyl-reading--metric');
      expect(reading?.textContent).toBe(`${String(ride.estimate)} W`);
      expect(section.textContent).not.toContain(`about ${String(other.estimate)} W`);
      expect(queryAll(document, PRIMARY_BUTTON_SELECTOR).map((each) => each.textContent)).toEqual([
        THRESHOLD_OFFER_TEXT.accept(ride.estimate),
      ]);
      expect(buttonSaying(THRESHOLD_OFFER_TEXT.keep(watts(THRESHOLD_NOW)))).toBeDefined();
    }
    // The first ride's page says, word for word, what the Ride screen offered.
    expect((await testRidePage(one.id)).textContent).toBe(onRideScreen);
  });

  it('Set on the page writes through the one writer: the Analysis screen reads it from a fresh store, heart rate kept', async () => {
    const controller = await rideBuiltIn('ramp-test', 480 + 600);
    const { id, estimate } = savedOf(controller);
    controller.dispose();
    await testRidePage(id);
    await activateWithKeyboard(buttonSaying(THRESHOLD_OFFER_TEXT.accept(estimate)));
    await untilSettled(() =>
      (document.body.textContent ?? '').includes(THRESHOLD_OFFER_TEXT.accepted(estimate)),
    );
    expect(await analysisThresholdAfterReload()).toBe(String(estimate));
    const athlete = await harness.read((store) => store.getAthlete(ATHLETE_A));
    expect(athlete?.thresholdHeartRate).toBe(170);
  });

  it('Keep on the page, or opening it and leaving: the threshold is as it was', async () => {
    const controller = await rideBuiltIn('ramp-test', 480 + 600);
    const { id } = savedOf(controller);
    controller.dispose();
    await testRidePage(id);
    expect(await analysisThresholdAfterReload()).toBe(String(THRESHOLD_NOW));
    await testRidePage(id);
    await activateWithKeyboard(buttonSaying(THRESHOLD_OFFER_TEXT.keep(watts(THRESHOLD_NOW))));
    await settle();
    expect(document.body.textContent).toContain(THRESHOLD_OFFER_TEXT.kept);
    expect(await analysisThresholdAfterReload()).toBe(String(THRESHOLD_NOW));
  });

  it('a ride that was not a test: no estimate and no Set on its page', async () => {
    const controller = await rideBuiltIn('recovery-easy-spin', 120);
    const saved = controller.getSnapshot().savedRide;
    if (saved === undefined) throw new Error('the ride was not saved');
    controller.dispose();
    const row = await freshStore().getActivity(ATHLETE_A, saved.activityId);
    expect(row?.rideFacts?.workoutBlocks?.length).toBeGreaterThan(0);
    expect(row?.rideFacts?.thresholdTest).toBeUndefined();
    await settledPage(saved.activityId);
    expect(offerSection()).toBeNull();
    expect(document.body.textContent).not.toContain('Set my threshold');
  });

  it('a test that made no estimate keeps no record of it, and its page offers nothing', async () => {
    const controller = await rideBuiltIn('ramp-test', 120);
    const saved = controller.getSnapshot().savedRide;
    if (saved === undefined) throw new Error('the ride was not saved');
    expect(saved.thresholdTest?.estimate.kind).toBe('refused');
    controller.dispose();
    await settledPage(saved.activityId);
    expect(offerSection()).toBeNull();
    expect(document.body.textContent).not.toContain('Set my threshold');
  });
});
