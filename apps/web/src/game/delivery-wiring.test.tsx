// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * #1816's wiring: a Delivery round run inside a real game ride, and **the
 * trainer sent exactly what the same ride without it is sent** — the
 * behavioural half of the owner's ruling DL5 (ADR 0059 D-2), which
 * `delivery/delivery-cannot-reach-trainer.test.ts` (#1807) says no import walk
 * can see.
 *
 * Built in the style of `trainer-wiring.test.tsx` (#362): the real
 * `GameView`, the real picker, the real `GameSimulation`, the real gradient
 * driver and writer, the real round, throw, obstacles, HUD and announcer, and
 * what is read is what a **trainer** was handed, what the **store** kept and
 * what the **device** kept. The only doubles are the store behind
 * `GamePort`, the GL context, the clock and the platform's random source,
 * which is stubbed so the round's seed is known.
 *
 * ## The scripted ride
 *
 * One power trace, a function of the ride's clock alone, ridden twice: once
 * as an ordinary ride and once with a round on. The round's throws are
 * scripted against a **shadow** of the ride — a `GameSimulation` built as
 * `GameView` builds one and advanced on the same clock with the same power —
 * so the test knows where the rider is on each frame and presses a throw key
 * where a parcel lands on a doorstep. One house is passed with no throw, so it
 * is missed, and the seed is the first whose obstacles the rider rides into,
 * so there is a crash. The shadow runs the same pure round
 * (`delivery/ride-round.ts`), and the HUD of the real ride is held to what it
 * predicts: a wiring that dropped a step, a throw or a crash is red there.
 *
 * Since #1853 the script also presses the lane keys ({@link STEERS}), so every
 * case that rides it — DL5's writes and the stored ride among them — rides
 * with steering in it, and each drawn frame's `steeredLateral` is read back
 * off the input `sceneFrame` was handed and held to the shadow's.
 *
 * ## Offered in the chooser — #1818
 *
 * The last block mounts the game with no `delivery` prop, as a rider reaches
 * it, chooses *Ride a Delivery round* in the real chooser with the realistic
 * world chosen, and reads what the ride did from the rendered HUD and the
 * device's storage: a round where the town holds one; where it has too few
 * houses, or none in reach, or no corridor at all, a notice in words, an
 * ordinary ride and the week as it was; and the assist setting reaching it.
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { act } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it as vitestIt, vi } from 'vitest';

import { buildGhostTrack, seconds, watts, type GhostTrack } from '@onyourleft/domain';
import { openSimulatedController } from '@onyourleft/sensors/protocol/testing';
import { createOpenBikeControlClient } from '@onyourleft/sensors/web-bluetooth';
import { bluetoothOverSimulatedController } from '@onyourleft/sensors/web-bluetooth/testing';
import type { SimulationParameters } from '@onyourleft/sensors/protocol';
import {
  createSimulator,
  ftmsTrainer,
  steeringController,
  type ControllerStep,
} from '@onyourleft/sensors/simulator';
import { activityId, lapId, levelRouteId, recordingSessionId } from '@onyourleft/store';
import { ATHLETE_A, createStoreHarness, seedAthletes } from '@onyourleft/store/testing';

import { riderMassFor } from '../athlete/mass';
import { roomPortOver } from '../net/room-port';
import { ManualClock, ScriptedRoom } from '../net/testing';
import { createRideController } from '../ride/controller';
import { createSteeringController, STEERING_CONTROLLER_BUTTONS } from '../ride/steering-controller';
import { simulatedOpenTrainer } from '../ride/simulated-trainer-testing';
import { mount, queryAll, settle, settledWhen, type Mounted } from '../testing/mount';
import type { GameEffectName } from './audio-port';
import { recordingOutput, type RecordingOutput } from './audio-testing';
import { writeMasterMuted } from './audio-mix';
import { CUES_STORAGE_KEY, DEFAULT_CUES, writeCuePreference } from './cue-preference';
import { GAME_EFFECT_LEVEL } from './game-effects';

import { DELIVERY_ASSIST_STORAGE_KEY, type DeliveryAssist } from './delivery/assist-preference';
import type { ControllerPort } from './delivery/controller-port';
import { DELIVERY_PROGRESS_STORAGE_KEY, readDeliveryProgress } from './delivery/delivery-progress';
import { deliveryTown } from './delivery/delivery-town-testing';
import { parseLevelFile, type LevelFile } from './delivery/levels/level-file';
import {
  AVOIDABLE_FASTEST_METRES_PER_SECOND,
  MOVING_HAZARD_KINDS,
  OBSTACLE_KINDS,
  ONCOMING_PASSING_GAP_METRES,
  ONCOMING_SWERVE_SECONDS,
  RIDER_AHEAD_METRES,
  RIDER_BEHIND_METRES,
  RIDER_HALF_WIDTH_METRES,
  type ObstacleKind,
} from './delivery/obstacles';
import { levelCorridor, levelRoute } from './delivery/levels/levels';
import { SHIPPED_LEVELS } from './shipped-levels';
import { pickRoundTargets } from './delivery/targets';
import {
  CRASH_OFFSET_BOUND_METRES,
  CRASH_PAYOUT_SHARE,
  CRASH_STOP_SECONDS,
  payoutSpeed,
  startDeliveryRide,
  stepDeliveryRide,
  type DeliveryRide,
  type ParcelLanded,
} from './delivery/ride-round';
import { FEWEST_DELIVERY_HOUSES, roundTally, type WeekProgress } from './delivery/round';
import { LANE_OFFSETS_METRES, startSteer, steerToward, type SteerIntent } from './delivery/steer';
import {
  CARRIAGEWAY_HALF_WIDTH_METRES,
  PARCEL_THROW_SPEED_METRES_PER_SECOND,
  THROW_WINDOW_BEFORE_METRES,
  type ThrowSide,
} from './delivery/throw';
import { FOOTPRINT_MAX_VERTICES, footprintPlans } from './footprint-buildings';
import type { PadSnapshot } from './gamepad-port';
import { GameView, type GamePort, type RidableRoute } from './GameView';
import { ANNOUNCEMENTS_STORAGE_KEY, DEFAULT_ANNOUNCEMENTS } from './hud/announce-preference';
import { HOUSES_NOT_READY_TEXT, TOO_FEW_HOUSES_TEXT } from './hud/delivery-announce';
import { NEXT_HOUSE_TEXT } from './hud/fields';
import { landClassMask } from './land-class';
import { mappedBuildingsOf } from './mapped-buildings';
import type { GameRenderer, RiderMarker, SceneFrame } from './port';
import { CRASH_SECONDS } from './delivery/crash-look';
import { LINE_LIMIT_METRES, lineOffsetAt, racingLine } from './racing-line';
import { DELIVERY_VILLAGE_DRAW_CALLS, villageDrawCallCeiling } from './realistic-budget';
import { SCENERY_STOPS_AT } from './quality';
import { DEFAULT_RIDING_POSITION, rideConditionsFor } from './rider';
import { modeEndedText } from './ride-fault';
import { GameSimulation, type RiderInput } from './simulation';
import { corridorOrigin } from './terrain';
import { DELIVERY_CHOICE_TEXT } from './StageChooser';
import { gameTrainerPortOver, type GameTrainerPort, type GradientTrainer } from './trainer-port';
import { urbanClassMap } from './urban-class';
import type { CorridorState, WorldCorridor } from './world-data/corridor';
import { REALISTIC_WORLD_STORAGE_KEY, writeRealisticWorldChoice } from './world-preference';
import { REALISTIC_LOADING_TEXT } from './realistic-start';
import { endRideAnswer } from './end-ride-testing';

/**
 * What `GameView` offered the announcer, kind by kind — `trainer-wiring.test.tsx`'s
 * seam — and every sentence the real announcer said, in order.
 */
const offered = vi.hoisted((): string[] => []);
const said = vi.hoisted((): string[] => []);
vi.mock('./hud/announce', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./hud/announce')>();
  return {
    ...actual,
    announce: (...args: Parameters<typeof actual.announce>) => {
      for (const event of args[1].events ?? []) offered.push(event.kind);
      const heard = actual.announce(...args);
      if (heard.sentence !== undefined) said.push(heard.sentence);
      return heard;
    },
  };
});

/** Set by one case: the round's step then faults, as a RangeError guard in it would. */
const roundFaults = vi.hoisted(() => ({ on: false }));
/** Every round `GameView` started, as `startDeliveryRide` returned it (#1853). */
const startedRounds = vi.hoisted((): unknown[] => []);
/** Where the rider was after each round step `GameView` ran, metres along (#2513). */
const steppedAlong = vi.hoisted((): number[] => []);

/** #2365: parcels a house that must not get one caught, over every step `GameView` ran. */
const noDeliveries = vi.hoisted(() => ({ count: 0 }));
/**
 * #4554: every step of a round `GameView` ran, whole, where a case asks for
 * them: the round, its score and outcome, what landed and what was crashed into.
 */
const roundSteps = vi.hoisted(() => ({
  kept: undefined as { readonly state: string; readonly steered: number }[] | undefined,
}));
/**
 * #4554: which cars a round's traffic is planned from. The fixture's own road
 * is a country lane whose first car is past the end of these rides, so a case
 * that needs cars asks for a main road's; `bare` is a main road's in a round
 * that placed nothing to rule one out, and `none` the same ride without any.
 */
const trafficPlan = vi.hoisted((): { roads: 'own' | 'main' | 'bare' | 'none' } => ({
  roads: 'own',
}));
/**
 * #4554: the rung a case holds the quality ladder at, where it holds one. A
 * scripted frame is 200 ms, which the ladder reads as a struggling tablet.
 */
const ladder = vi.hoisted(() => ({ held: undefined as 0 | 3 | undefined }));
vi.mock('./quality', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./quality')>();
  return {
    ...actual,
    nextWorldQuality: (...args: Parameters<typeof actual.nextWorldQuality>) =>
      ladder.held === undefined
        ? actual.nextWorldQuality(...args)
        : { ...args[0], quality: { ...args[0].quality, level: ladder.held } },
  };
});
vi.mock('./delivery/traffic', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./delivery/traffic')>();
  return {
    ...actual,
    deliveryTraffic: (...[road, round]: Parameters<typeof actual.deliveryTraffic>) => {
      if (trafficPlan.roads === 'none') return { oncomingAt: () => [], crossingAt: () => [] };
      return actual.deliveryTraffic(
        trafficPlan.roads === 'own' ? road : { ...road, setting: () => 'major' as const },
        trafficPlan.roads === 'bare'
          ? { ...round, obstacles: [], targets: [], noDeliveryTargets: [] }
          : round,
      );
    },
  };
});
vi.mock('./delivery/ride-round', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./delivery/ride-round')>();
  return {
    ...actual,
    startDeliveryRide: (...args: Parameters<typeof actual.startDeliveryRide>) => {
      const started = actual.startDeliveryRide(...args);
      startedRounds.push(started);
      return started;
    },
    stepDeliveryRide: (...args: Parameters<typeof actual.stepDeliveryRide>) => {
      if (roundFaults.on) throw new RangeError('the round faulted');
      const stepped = actual.stepDeliveryRide(...args);
      if (roundSteps.kept !== undefined) {
        roundSteps.kept.push({
          state: JSON.stringify(stepped),
          steered: stepped.ride.steer.offset,
        });
      }
      steppedAlong.push(stepped.ride.along);
      noDeliveries.count += stepped.noDeliveries;
      return stepped;
    },
  };
});

/**
 * The `steeredLateral` of every input `GameView` built a frame from, in order
 * — #1853. `scene.ts` §`SceneInput.steeredLateral` is optional the unsafe way
 * round, so it is read back off the input the drawn frame was made from.
 */
const steeredInputs = vi.hoisted((): (number | undefined)[] => []);
/**
 * The `cameraLateral` of every input `GameView` built a frame from, in order
 * — #2396, read back for `steeredLateral`'s reason: `scene.ts`
 * §`SceneInput.cameraLateral` is optional the unsafe way round too.
 */
const cameraInputs = vi.hoisted((): (number | undefined)[] => []);
/**
 * The `steeredSway` of every input `GameView` built a frame from, in order —
 * #2456, read back for `steeredLateral`'s reason: `scene.ts`
 * §`SceneInput.steeredSway` is optional the unsafe way round too, and a ride
 * that forgot it draws a lane change as a slide.
 */
const swayInputs = vi.hoisted((): (number | undefined)[] => []);
/** #2494: the rider's drawn steer on every frame `sceneFrame` made, in order. */
const steerOutputs = vi.hoisted((): (number | undefined)[] => []);
/**
 * #3021, ADR 0094: the distance `GameView` handed `sceneFrame` to draw the
 * rider, and point the camera, at on every frame, in order. `scene.ts`
 * §`SceneInput.riderDistance` is optional the unsafe way round (it falls back
 * to the odometer), so it is read back off the input the frame was made from.
 */
const drawnAlongInputs = vi.hoisted((): (number | undefined)[] => []);
/** #2969: whether each frame asked for people on the verges, which only a level's round does. */
const vergeInputs = vi.hoisted((): (boolean | undefined)[] => []);
/**
 * #3278: the `parkedCars` of every input `GameView` built a frame from, in
 * order. `scene.ts` §`SceneInput.parkedCars` says whether a ride may stand
 * scenery cars; a Delivery round's parked cars are its own obstacles.
 */
const parkedInputs = vi.hoisted((): (boolean | undefined)[] => []);
/** #3283: the `movingCars` of every input, in order: a round has its own car, never scenery traffic. */
const movingInputs = vi.hoisted((): (boolean | undefined)[] => []);
/**
 * #5187: on for a ride whose case reads what each frame was ASKED for and
 * nothing of the frame that came back. The ride then asks for every frame as it
 * always does, its input is read off as it always is, and the last frame that
 * was built is handed back instead of a new one: building them was most of such
 * a ride's time under coverage.
 */
const framesUnread = vi.hoisted(() => ({ on: false }));
vi.mock('./scene', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./scene')>();
  let built: SceneFrame | undefined;
  return {
    ...actual,
    sceneFrame: (...args: Parameters<typeof actual.sceneFrame>) => {
      steeredInputs.push(args[0].steeredLateral);
      cameraInputs.push(args[0].cameraLateral);
      swayInputs.push(args[0].steeredSway);
      drawnAlongInputs.push(args[0].riderDistance);
      vergeInputs.push(args[0].vergeWalkers);
      parkedInputs.push(args[0].parkedCars);
      movingInputs.push(args[0].movingCars);
      const frame = framesUnread.on && built !== undefined ? built : actual.sceneFrame(...args);
      built = frame;
      steerOutputs.push(frame.markers.find((marker) => marker.kind === 'rider')?.steer);
      return frame;
    },
  };
});

const town = deliveryTown('delivery-wiring');
const ROUTE: RidableRoute = {
  id: 'delivery-wiring',
  name: 'Delivery town',
  profile: town.profile,
  attempts: 0,
};

/** A short week's round, so a test rides it whole: three houses, on day 2. */
const WEEK: WeekProgress = { day: 2, houses: 3, score: 4 };

/**
 * How much wall clock one pumped frame covers: four simulation steps, which
 * is a slow frame on the tablet, so every frame here runs `ride-round.ts`'
 * several-steps path. Four rather than one keeps the ride's cost down: a
 * frame is a React render.
 */
const FRAME_MS = 200;
const START_MS = 1_000_000;

/** The scripted power trace: a function of the ride's clock alone, the same in every ride. */
function powerAt(nowMs: number): number {
  return 290 + 70 * Math.sin((nowMs - START_MS) / 6_000);
}

let nowMs = START_MS;
let pending: FrameRequestCallback[] = [];
let mounted: Mounted | undefined;

function port(): GamePort {
  return portWith(town.corridor);
}

/** The game's port over `corridor` for {@link ROUTE}'s road; `undefined` reads no corridor at all. */
function portWith(corridor: WorldCorridor | undefined): GamePort {
  return {
    listRoutes: () => Promise.resolve([ROUTE]),
    loadGhost: () => Promise.resolve(undefined),
    ...(corridor === undefined
      ? {}
      : { loadWorldCorridor: () => Promise.resolve({ kind: 'ready' as const, corridor }) }),
    readSensors: () => ({
      rider: { power: watts(powerAt(nowMs)), live: true, paired: true },
      cadence: { value: 88, live: true, paired: true },
      heartRate: { value: 142, live: true, paired: true },
    }),
  };
}

function capturingRenderer(frames: SceneFrame[], blind = false): GameRenderer {
  return {
    loadRealisticWorld: () => Promise.reject(new Error('no realistic world was chosen')),
    create: () => ({
      hasContext: !blind,
      prepare: () => Promise.resolve(),
      render: (frame: SceneFrame) => {
        frames.push(frame);
      },
      setQuality: () => undefined,
      setRiderKit: () => undefined,
      setSeason: () => undefined,
      resize: () => undefined,
      destroy: () => undefined,
    }),
  };
}

/** One write a trainer was handed, and when. */
interface Write {
  readonly parameters: SimulationParameters;
  readonly atMs: number;
}

/** A ready trainer, through the real `gameTrainerPortOver`, that records every write and its time. */
function trainerPort(written: Write[]): GameTrainerPort {
  const control: GradientTrainer = {
    setSimulationParameters: async (parameters) => {
      written.push({ parameters, atMs: nowMs });
      return Promise.resolve();
    },
    letGo: async () => Promise.resolve({ kind: 'stopped' as const }),
  };
  return gameTrainerPortOver({
    getSnapshot: () => ({
      trainer: { paired: true, controllable: true, canSimulate: true, hasControl: true },
      workout: undefined,
    }),
    simulationControl: () => control,
    requestTrainerControl: async () => Promise.resolve(),
    noteGameRideEnded: () => undefined,
    subscribe: () => () => undefined,
  });
}

/**
 * #4468: **a case that times out does not take the next case with it.** A
 * timeout ends a case in the middle of a ride, and the ride runs on: its
 * frames ran the next case's callbacks, and a shared ride it was riding
 * ({@link withRound}) failed when the teardown unmounted it, so every case
 * that read it after failed at once. Under load on 2026-12-16, two cases
 * timed out at 5 s and most of the eleven after them failed in 0 to 3 ms.
 *
 * As `model-pacer-wiring.test.tsx` (#4257) and `group-ride-wiring.test.tsx`
 * (#4432) have it, in three parts:
 *
 * - **the case's own body is kept** ({@link it}), and the teardown waits for
 *   it ({@link leaveCase}), so the next case starts only once it has stopped;
 * - **it stops at its next step**: once its teardown has begun
 *   ({@link caseOver}), {@link pump} and {@link clickThrough} throw rather
 *   than ride on to its end;
 * - **a shared ride that stopped so is ridden again** by the next case that
 *   asks for it ({@link sharedRide}), not handed to it failed.
 *
 * `caseOver` is one flag for the file and needs no more: the next case cannot
 * begin, and clear it, until the body before it has finished.
 */
let caseOver = false;
/** The body of the case that is running, or of the last one that ran. */
let caseBody: Promise<unknown> = Promise.resolve();

/** Throws in a case whose teardown has begun: before each step, and after each frame. */
function stillRiding(): void {
  if (caseOver) throw new Error('the case that took this step has ended');
}

/** A case's body, kept as it runs so that its teardown can wait for it (#4468). */
function kept<A extends unknown[]>(
  body: (...args: A) => void | Promise<void>,
): (...args: A) => Promise<void> {
  return (...args) => {
    const running = (async () => {
      await body(...args);
    })();
    caseBody = running.catch(() => undefined);
    return running;
  };
}

/** Vitest's `it` and `it.each`, each case's body {@link kept} (#4468). */
const it = Object.assign(
  (name: string, body: () => void | Promise<void>): void => {
    vitestIt(name, kept(body));
  },
  {
    each:
      <T,>(cases: readonly T[]) =>
      (name: string, body: (row: T) => void | Promise<void>): void => {
        vitestIt.each(cases)(name, kept(body));
      },
  },
);

beforeEach(() => {
  caseOver = false;
  pending = [];
  nowMs = START_MS;
  offered.length = 0;
  said.length = 0;
  localStorage.clear();
  localStorage.setItem(
    ANNOUNCEMENTS_STORAGE_KEY,
    JSON.stringify({ ...DEFAULT_ANNOUNCEMENTS, enabled: true }),
  );
  localStorage.setItem(DELIVERY_PROGRESS_STORAGE_KEY, JSON.stringify(WEEK));
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    pending.push(callback);
    return pending.length;
  });
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
});

/** Leave a case's ride: unmounted, and nothing it kept on the device or stubbed. */
function leaveScreen(): void {
  caseOver = true;
  framesUnread.on = false;
  mounted?.unmount();
  mounted = undefined;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
}

/**
 * Leave the case: at once, so the teardown is never left undone, then wait
 * for a body a timeout left running, and leave again whatever it did on its
 * way to its next step (#4468).
 */
async function leaveCase(): Promise<void> {
  leaveScreen();
  await caseBody;
  leaveScreen();
}

afterEach(leaveCase);

/** The round's seed, as `drawRoundSeed` will draw it. */
function stubSeed(seed: number): void {
  vi.spyOn(globalThis.crypto, 'getRandomValues').mockImplementation(
    <T extends ArrayBufferView>(array: T): T => {
      (array as unknown as Uint32Array)[0] = seed;
      return array;
    },
  );
}

async function clickThrough(element: HTMLElement | undefined): Promise<void> {
  stillRiding();
  await act(async () => {
    element?.click();
    await Promise.resolve();
  });
  await settle();
}

function buttonStarting(words: string): HTMLButtonElement | undefined {
  return queryAll<HTMLButtonElement>(mounted?.container ?? document, 'button').find((button) =>
    (button.textContent ?? '').startsWith(words),
  );
}

/**
 * One animation frame, as a browser runs it: every callback asked for before
 * the frame runs in it, with the one timestamp, and a callback asked for
 * during it waits for the next. The clock moves once a frame, not once a
 * callback, so another `requestAnimationFrame` consumer (the HUD's gamepad
 * poll, #1821) cannot spend one of the ride's frames.
 */
async function pump(ms = FRAME_MS): Promise<void> {
  stillRiding();
  const due = pending;
  if (due.length === 0) throw new Error('the ride asked for no frame');
  pending = [];
  nowMs += ms;
  await act(async () => {
    for (const callback of due) callback(nowMs);
    await Promise.resolve();
    await Promise.resolve();
  });
  stillRiding();
}

/** The key the HUD's throw control maps to a side (`throw-input.ts` §`THROW_KEYS`). */
async function pressThrow(side: ThrowSide): Promise<void> {
  await act(async () => {
    window.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: side === 'left' ? 'ArrowLeft' : 'ArrowRight',
        cancelable: true,
      }),
    );
    await Promise.resolve();
  });
}

/** The key the HUD's lane keys map to a lane change (`steer.ts` §`STEER_KEYS`). */
async function pressSteer(intent: SteerIntent): Promise<void> {
  await act(async () => {
    window.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: intent === 'lane-left' ? 'a' : 'd',
        code: intent === 'lane-left' ? 'KeyA' : 'KeyD',
        cancelable: true,
      }),
    );
    await Promise.resolve();
  });
}

/** A HUD field's value and the phrase under it, by its key's label. */
function field(label: string): { readonly value: string; readonly detail: string } | undefined {
  const items = queryAll<HTMLElement>(mounted?.container ?? document, '.oyl-hud__field--delivery');
  const found = items.find((each) => (each.textContent ?? '').startsWith(label));
  if (found === undefined) return undefined;
  return {
    // The value is the `dd`'s own text, before its unit and its phrase.
    value: found.querySelector('.oyl-hud__value')?.firstChild?.textContent ?? '',
    detail: (found.querySelector('.oyl-hud__detail')?.textContent ?? '').trim(),
  };
}

// ---------------------------------------------------------------------------
// The shadow of the ride, and the script.
// ---------------------------------------------------------------------------

/** Where the shadow ride was after each frame's tick, as `GameView`'s own simulation is. */
interface ShadowFrame {
  readonly steps: number;
  readonly along: number;
  readonly speed: number;
}

/** A frame of the shadow ride, and the frame index it ends on (#4468: a coarse frame is several). */
interface TraceShadow extends ShadowFrame {
  readonly index: number;
}

/** #1688, #4468: how many frames' time one coarse frame of {@link frameSteps} is: a second. */
const COARSE_FRAMES = 5;

/**
 * #1688: the frames a ride pumps, each in frames of `FRAME_MS`: all of them
 * one at a time, or with `fine`, {@link COARSE_FRAMES} at once wherever none
 * of those is in it.
 */
function frameSteps(fine: ReadonlySet<number> | undefined, frames = FRAMES): readonly number[] {
  const steps: number[] = [];
  for (let index = 0; index < frames;) {
    const step =
      fine !== undefined &&
      index + COARSE_FRAMES <= frames &&
      Array.from({ length: COARSE_FRAMES }, (_, each) => index + each).every(
        (each) => !fine.has(each),
      )
        ? COARSE_FRAMES
        : 1;
    steps.push(step);
    index += step;
  }
  return steps;
}

/**
 * The scripted ride's frames, advanced as `GameView`'s tick advances its
 * simulation: one a step of `steps`, each that many frames of `FRAME_MS`.
 * The power is read once a frame, as `GameView` reads it, so a ride is
 * scripted on the shadow pumped as it is itself pumped (#4468).
 */
function shadowRide(steps: readonly number[]): TraceShadow[] {
  const simulation = new GameSimulation({
    profile: town.profile,
    conditions: rideConditionsFor(riderMassFor(undefined).mass, DEFAULT_RIDING_POSITION),
  });
  const out: TraceShadow[] = [];
  let index = -1;
  for (const step of steps) {
    index += step;
    const at = START_MS + (index + 1) * FRAME_MS;
    const input: RiderInput = { power: watts(powerAt(at)), live: true };
    const advanced = simulation.advanceTo(at, input);
    out.push({
      index,
      steps: advanced.steps,
      along: simulation.state.ride.distance,
      speed: simulation.state.ride.speed,
    });
  }
  return out;
}

/** `GameView`'s own plans of the town, as it makes them at the press. */
const BUILDINGS = (() => {
  const mask = landClassMask(town.corridor);
  const urban = urbanClassMap(town.corridor, mask, town.profile);
  const { plans } = footprintPlans(
    town.corridor,
    mask,
    town.profile,
    corridorOrigin(town.profile),
    FOOTPRINT_MAX_VERTICES,
    urban,
  );
  return mappedBuildingsOf(plans);
})();

/** The house passed with no throw, so it is missed. */
const SKIPPED = 1;

/**
 * The frame after which a parcel is thrown short of every house, so it comes
 * down where none catches it (#4054): a couple of metres in, where the first
 * house's window (about 50 m in, from 20 m before it) is far ahead.
 */
const WASTED = 10;

/**
 * The ride's frames, 66 s of it: through the round's last house, and on long
 * enough for every owed sentence to be said, one each `announce.ts`
 * §`ANNOUNCE_WINDOW_SECONDS`.
 */
const FRAMES = 330;

/**
 * The most frames #2513's case rides to the first house's window: the
 * default town's first house stands about 50 m in, and a frame here rides
 * about a metre. The loop stops at the window, so it rides fewer.
 */
const THROW_NOW_FRAMES = 120;

/**
 * The lane keys pressed after each frame's tick, by frame index — #1853: from
 * the lane the line starts in, two to the left, then back across the road and
 * once past its edge, so the ride is steered into every lane and through the
 * moves between them, and DL5's case rides with steering presses in it.
 */
const STEERS: ReadonlyMap<number, SteerIntent> = new Map([
  [30, 'lane-left'],
  [31, 'lane-left'],
  [100, 'lane-right'],
  [170, 'lane-right'],
  [171, 'lane-right'],
  [172, 'lane-right'],
  [240, 'lane-left'],
]);

interface Script {
  readonly seed: number;
  /** The throw pressed after each frame's tick, by frame index. */
  readonly throws: ReadonlyMap<number, ThrowSide>;
  /** What the shadow round came to. */
  readonly ride: DeliveryRide;
  readonly crashes: number;
  /**
   * Where the shadow round had steered the rider after each frame's tick, by
   * frame index: none for a frame inside a coarse one (#4468).
   */
  readonly steered: readonly (number | undefined)[];
  /** What each parcel came down as, by the frame index it came down on (#4054). */
  readonly landed: ReadonlyMap<number, readonly ParcelLanded['kind'][]>;
  /**
   * #4468: the frames on which the round did anything a case reads frame by
   * frame: a throw, a landing, a house settled, a crash, its stop and its
   * payout.
   */
  readonly busy: ReadonlySet<number>;
}

/**
 * Ride the shadow's round under `seed`: a throw after the frame on which the
 * rider is nearest the place a parcel lands on each house from, but the
 * {@link SKIPPED} one.
 */
function scriptFor(seed: number, shadow: readonly TraceShadow[]): Script | undefined {
  stubSeed(seed);
  const store = new Map([[DELIVERY_PROGRESS_STORAGE_KEY, JSON.stringify(WEEK)]]);
  let ride = startDeliveryRide({
    buildings: BUILDINGS,
    profile: town.profile,
    origin: corridorOrigin(town.profile),
    riderDistance: 0,
    lineOffset: lineOffsetAt(racingLine(town.profile), 0),
    storage: { getItem: (key) => store.get(key) ?? null, setItem: () => undefined },
  });
  vi.restoreAllMocks();
  if (ride === undefined) return undefined;
  const throws = new Map<number, ThrowSide>();
  const aimedAt = new Set<number>();
  const steered: (number | undefined)[] = [];
  const landed = new Map<number, ParcelLanded['kind'][]>();
  const busy = new Set<number>();
  let crashes = 0;
  let asked: ThrowSide | undefined;
  shadow.forEach((frame, at) => {
    if (ride === undefined) return;
    const { index } = frame;
    if (frame.steps > 0) {
      const settled = JSON.stringify(roundTally(ride.round));
      const stepped = stepDeliveryRide(ride, {
        ticks: frame.steps,
        along: frame.along,
        speed: frame.speed,
        throwTo: asked,
        // #3076: the crash clock, as `GameView` hands it: every frame's wall clock.
        clockMs: (index + 1) * FRAME_MS,
      });
      asked = undefined;
      ride = stepped.ride;
      crashes += stepped.crashes;
      if (stepped.landed.length > 0) {
        landed.set(
          index,
          stepped.landed.map((each) => each.kind),
        );
      }
      if (
        stepped.landed.length > 0 ||
        stepped.crashes > 0 ||
        ride.stopSeconds > 0 ||
        ride.crashOffset < 0 ||
        JSON.stringify(roundTally(ride.round)) !== settled
      ) {
        busy.add(index);
      }
    }
    steered[index] = ride.steer.offset;
    // The lane key pressed after this frame, as `GameView`'s port takes it.
    const intent = STEERS.get(index);
    if (intent !== undefined) ride = { ...ride, steer: steerToward(ride.steer, intent) };
    // #3021, ADR 0094: aimed from where the round DRAWS the rider, which a
    // crash holds back and pays out, and never while they are down, when a
    // throw is refused.
    if (ride.stopSeconds > 0) return;
    if (index === WASTED) {
      throws.set(index, 'left');
      asked = 'left';
      return;
    }
    const paying = ride.crashOffset < 0;
    const here = ride.along;
    const ahead = (shadow[at + 1]?.along ?? Infinity) - frame.along;
    const next = here + (paying ? ahead * (1 + CRASH_PAYOUT_SHARE) : ahead);
    const speed = paying ? payoutSpeed(frame.speed) : frame.speed;
    // One throw at each house but the skipped one, from where its parcel lands on the step.
    for (const target of ride.throwTargets) {
      if (target.position === SKIPPED || aimedAt.has(target.position)) continue;
      const across = CARRIAGEWAY_HALF_WIDTH_METRES + target.clear;
      const from = target.along - speed * (across / PARCEL_THROW_SPEED_METRES_PER_SECOND);
      // This frame, unless the next is nearer the place: a frame is metres of road.
      if (here < from && next - from <= from - here) continue;
      aimedAt.add(target.position);
      throws.set(index, target.side);
      asked = target.side;
      break;
    }
  });
  for (const index of throws.keys()) busy.add(index);
  return { seed, throws, ride, crashes, steered, landed, busy };
}

let script: Script;

/**
 * #4468: the frames {@link rideTheTrace} pumps, in order: the frame index each
 * ends on, and its length. One a frame where any case reads frame by frame,
 * and a second ({@link COARSE_FRAMES} frames) at once on the stretches between,
 * where none does: a ride of the whole trace was 330 frames, each a React
 * render, and under a parallel run of `src/game` on 2026-12-16 the cases that
 * rode one first timed out at 5 s. The simulation and the round step in
 * fixed ticks whatever the frame (`simulation.ts`
 * §`SIMULATION_STEP_SECONDS`), so a coarse frame rides the same time in one
 * render. It is not quite the same road: the power is read once a frame, and
 * the round places the rider along a frame in a straight line. So the script
 * is made on a shadow pumped the same way, and kept only if everything a case
 * reads frame by frame still falls on a fine frame (the `beforeAll` below).
 */
let TRACE: readonly { readonly index: number; readonly ms: number }[] = [];

/** #4468: the whole seconds a ride of the trace has ridden by the end of frame `index`. */
function secondsBy(index: number): number {
  return Math.floor(((index + 1) * FRAME_MS) / 1_000);
}

/**
 * #4468: the frames at the trace's start kept fine whatever the script: the
 * cases that ride part of it count its frames (the room's 40, DL9).
 */
const FINE_START = 45;

/**
 * #4468: how many frames either side of a busy one ({@link Script.busy}), a
 * lane press or the wasted throw are kept fine: a second, so that the frames
 * a case reads around each are ridden one at a time.
 */
const FINE_BESIDE = 5;

/** #4468: the frames to keep fine for `found`, the script made on a ride pumped a frame at a time. */
function fineFrames(found: Script): ReadonlySet<number> {
  const fine = new Set<number>();
  for (let index = 0; index < FINE_START; index += 1) fine.add(index);
  for (const at of [...found.busy, ...STEERS.keys(), WASTED]) {
    for (let index = at - FINE_BESIDE; index <= at + FINE_BESIDE; index += 1) fine.add(index);
  }
  return fine;
}

/** Whether `found` rides what the cases read: a delivery, a miss, a parcel no house caught and a crash. */
function scripted(found: Script): boolean {
  const tally = roundTally(found.ride.round);
  const wasted = [...found.landed.values()].some((kinds) => kinds.includes('missed'));
  return (
    found.crashes > 0 && tally.delivered > 0 && tally.missed > 0 && tally.expecting === 0 && wasted
  );
}

/**
 * Every name a parcel's landing has been heard by: #3012's two on the game bus
 * and #2577's former pair on the cue bus, which the owner's ruling of
 * 2026-12-09 dropped (#4038). Strings, so a cue named either way is caught.
 */
const LANDING_SOUNDS: readonly string[] = [
  'delivery-delivered',
  'delivery-missed',
  'delivered',
  'missed',
];

beforeAll(() => {
  const shadow = shadowRide(frameSteps(undefined));
  for (let seed = 1; seed < 400; seed += 1) {
    const first = scriptFor(seed, shadow);
    if (first === undefined || !scripted(first)) continue;
    // #4468: scripted again on the ride pumped as `rideTheTrace` pumps it,
    // which keeps it only if everything a case reads is still on a fine frame.
    const fine = fineFrames(first);
    const steps = frameSteps(fine);
    const found = scriptFor(seed, shadowRide(steps));
    if (found === undefined || !scripted(found)) continue;
    if ([...found.busy].some((index) => !fine.has(index))) continue;
    script = found;
    let index = -1;
    TRACE = steps.map((step) => {
      index += step;
      return { index, ms: step * FRAME_MS };
    });
    return;
  }
  throw new Error(
    'no seed gave the scripted ride a delivery, a miss, a parcel no house caught and a crash',
  );
});

/** Mount the game, press Ride, and ride the scripted trace; throw as the script says when `delivery`. */
async function rideTheTrace(options: {
  readonly delivery: boolean;
  readonly trainer?: GameTrainerPort | undefined;
  readonly drawn?: SceneFrame[] | undefined;
  readonly onFrame?: ((index: number) => Promise<void>) | undefined;
  readonly room?: Pick<Parameters<typeof GameView>[0], 'room' | 'roomId'> | undefined;
  /** How many frames to ride: the whole trace unless given. */
  readonly frames?: number | undefined;
  /** Filled with the `steeredLateral` each drawn frame's input carried, by frame index. */
  readonly steered?: Map<number, number | undefined> | undefined;
  /** A paired steering controller (#1827). */
  readonly controller?: ControllerPort | undefined;
  /** Filled with the distance each frame's input drew the rider at, by frame index (#3021). */
  readonly drawnAlong?: Map<number, number | undefined> | undefined;
  /** The ride's sounds, a recording double (#2577). The platform's own unless given. */
  readonly sounds?: RecordingOutput | undefined;
  /** The game's port: {@link port}'s unless given (#4084's review). */
  readonly port?: GamePort | undefined;
  /** A view with no drawing context, so no frame is built: for a case that reads none (#2524). */
  readonly blind?: boolean | undefined;
  /**
   * Which frames the case reads, by frame index: every one unless given. Another
   * is asked for, not built, and not in `drawn` ({@link framesUnread}).
   */
  readonly reads?: ((index: number) => boolean) | undefined;
}): Promise<void> {
  stubSeed(script.seed);
  mounted = await mount(
    <GameView
      port={options.port ?? port()}
      {...(options.trainer === undefined ? {} : { trainer: options.trainer })}
      {...(options.controller === undefined ? {} : { controller: options.controller })}
      {...(options.sounds === undefined ? {} : { sounds: options.sounds })}
      renderer={() => Promise.resolve(capturingRenderer(options.drawn ?? [], options.blind))}
      now={() => nowMs}
      delivery={options.delivery}
      {...(options.sounds === undefined ? {} : { sounds: options.sounds })}
      {...(options.room ?? {})}
    />,
  );
  await settle();
  await clickThrough(buttonStarting('Ride '));
  for (const { index, ms } of TRACE) {
    if (index >= (options.frames ?? FRAMES)) break;
    const built = steeredInputs.length;
    const drawn = options.drawn?.length ?? 0;
    const unread = options.reads !== undefined && !options.reads(index);
    if (options.reads !== undefined) framesUnread.on = unread;
    await pump(ms);
    if (unread && options.drawn !== undefined) options.drawn.length = drawn;
    if (steeredInputs.length > built) options.steered?.set(index, steeredInputs.at(-1));
    if (steeredInputs.length > built) options.drawnAlong?.set(index, drawnAlongInputs.at(-1));
    await options.onFrame?.(index);
    const side = options.delivery ? script.throws.get(index) : undefined;
    if (side !== undefined) await pressThrow(side);
    const intent = options.delivery ? STEERS.get(index) : undefined;
    if (intent !== undefined) await pressSteer(intent);
  }
  await settle();
}

// ---------------------------------------------------------------------------

/** What one scripted ride left: what the trainer, the frames, the HUD, the announcer and the device were handed. */
interface RideResult {
  readonly writes: readonly Write[];
  readonly drawn: readonly SceneFrame[];
  readonly houses: ReturnType<typeof field>;
  readonly score: ReturnType<typeof field>;
  readonly throwControl: boolean;
  readonly offered: readonly string[];
  readonly said: readonly string[];
  /** The week the device kept with the ride still going, and after *End ride*. */
  readonly keptRiding: WeekProgress;
  readonly keptEnded: WeekProgress;
  readonly storedKeys: readonly string[];
  /** The `steeredLateral` each drawn frame's input carried, by frame index (#1853). */
  readonly steered: ReadonlyMap<number, number | undefined>;
  /** Every round `GameView` started on the ride. */
  readonly started: readonly unknown[];
  /** The Score field's phrase after each frame, in order (#2454: "Crashed" while a crash is drawn). */
  readonly scoreDetails: readonly (string | undefined)[];
  /** The distance each frame's input drew the rider at, by frame index (#3021). */
  readonly drawnAlong: ReadonlyMap<number, number | undefined>;
  /** The Next house field's value after each frame, in order (#3021: held while the rider is). */
  readonly nextHouses: readonly (string | undefined)[];
  /** Every short sound the ride played, in order (#2577), with the rider's sounds on. */
  readonly cues: readonly string[];
  /** The short sounds played since the frame before, after each frame, in order (#4038). */
  readonly cuesByFrame: readonly (readonly string[])[];
  /** The Houses field's phrase after each frame, in order (#4038). */
  readonly housesDetails: readonly (string | undefined)[];
  /**
   * #4468: the frame index each of the four reads above was taken after, in
   * order: a coarse frame is several frames' time ({@link TRACE}).
   */
  readonly indexes: readonly number[];
}

/** The scripted ride, start to *End ride*, read and unmounted. */
async function rideOnce(
  delivery: boolean,
  reads?: (index: number) => boolean,
): Promise<RideResult> {
  pending = [];
  nowMs = START_MS;
  offered.length = 0;
  said.length = 0;
  localStorage.setItem(DELIVERY_PROGRESS_STORAGE_KEY, JSON.stringify(WEEK));
  const writes: Write[] = [];
  const drawn: SceneFrame[] = [];
  const steered = new Map<number, number | undefined>();
  startedRounds.length = 0;
  const scoreDetails: (string | undefined)[] = [];
  const drawnAlong = new Map<number, number | undefined>();
  const nextHouses: (string | undefined)[] = [];
  const cuesByFrame: string[][] = [];
  const housesDetails: (string | undefined)[] = [];
  const indexes: number[] = [];
  // #2577: the rider's sounds on, into a recording double.
  localStorage.setItem(CUES_STORAGE_KEY, JSON.stringify({ ...DEFAULT_CUES, enabled: true }));
  const sounds = recordingOutput();
  let heard = 0;
  await rideTheTrace({
    delivery,
    sounds,
    trainer: trainerPort(writes),
    drawn,
    reads,
    steered,
    drawnAlong,
    onFrame: (index) => {
      indexes.push(index);
      scoreDetails.push(field('Score')?.detail);
      nextHouses.push(field('Next house')?.value);
      housesDetails.push(field('Houses')?.detail);
      cuesByFrame.push(
        sounds.calls.slice(heard).flatMap((call) => (call.kind === 'playCue' ? [call.cue] : [])),
      );
      heard = sounds.calls.length;
      return Promise.resolve();
    },
  });
  const read = {
    steered,
    cues: sounds.calls.flatMap((call) => (call.kind === 'playCue' ? [call.cue] : [])),
    scoreDetails,
    drawnAlong,
    nextHouses,
    cuesByFrame,
    housesDetails,
    indexes,
    started: [...startedRounds],
    houses: field('Houses'),
    score: field('Score'),
    throwControl: mounted?.container.querySelector('[aria-label="Throw a parcel"]') !== null,
    offered: [...offered],
    said: [...said],
    keptRiding: readDeliveryProgress(localStorage),
  };
  await clickThrough(buttonStarting('End ride'));
  await clickThrough(endRideAnswer(document, 'End ride'));
  const stored = JSON.parse(localStorage.getItem(DELIVERY_PROGRESS_STORAGE_KEY) ?? '{}') as object;
  const result: RideResult = {
    ...read,
    writes,
    drawn,
    keptEnded: readDeliveryProgress(localStorage),
    storedKeys: Object.keys(stored),
  };
  mounted?.unmount();
  mounted = undefined;
  return result;
}

/**
 * A ride several cases read, ridden once, by the first case that asks. If
 * that case timed out mid-ride, the ride stopped with it (#4468), and the
 * next case that asks rides it again rather than failing on a ride it did not
 * take.
 */
function sharedRide<T>(ride: () => Promise<T>): () => Promise<T> {
  let riding: Promise<T> | undefined;
  return () => {
    if (riding === undefined) {
      const started = ride();
      riding = started;
      started.catch(() => {
        if (riding === started) riding = undefined;
      });
    }
    return riding;
  };
}

/**
 * The two scripted rides several cases read — with a round and without —
 * each ridden once, by the first case that asks, so the file pays for two
 * rides rather than one a case.
 */
const withRound = sharedRide(() => rideOnce(true));
/**
 * #5187: the plain one in two rides of the same trace, each building half of its
 * frames, and a case for each: with every frame built it was 3.5 s of a case's 5
 * under coverage on the nightly runner. Each rides the whole trace, and the
 * frames of the two together are every frame of it.
 */
const withoutFirstHalf = sharedRide(() => rideOnce(false, (index) => index < FRAMES / 2));
const without = sharedRide(async () => {
  const first = await withoutFirstHalf();
  const second = await rideOnce(false, (index) => index >= FRAMES / 2);
  return { ...second, drawn: [...first.drawn, ...second.drawn] };
});

/*
 * #2528, #1688's ruling: no case in this file carries a limit of its own; a slow one is
 * made cheaper. The cases that ride the two shared rides above each pay for
 * at most one, the first to ask: on this Mac, Node 26, at a load average near
 * 2, the round's ride (the first case) 591 ms without coverage and 1 365 ms
 * with `--coverage`, and the plain one (the DL5 case) 656 ms and 1 353 ms;
 * every other such case 1 450 ms or less with `--coverage`. They carried a 16 s per-case limit; the
 * removal changes nothing they run. A filtered run of one case rides both.
 */

describe('the round’s game sounds — #3012, on by default (the owner’s ruling of 2026-11-29)', () => {
  /** The game sounds the ride asked the port for, in order. */
  const effectsOf = (calls: RecordingOutput['calls']): readonly GameEffectName[] =>
    calls.flatMap((call) =>
      call.kind === 'playCue' && GAME_EFFECTS.includes(call.cue)
        ? [call.cue as GameEffectName]
        : [],
    );
  const GAME_EFFECTS: readonly string[] = [
    'delivery-throw',
    'delivery-delivered',
    'delivery-missed',
    'delivery-crash',
    'hazard-dog',
    'hazard-car',
    'hazard-rider',
    'car-engine',
  ];

  it('plays a throw, a delivery, a miss and a crash by default, with Menu sounds and the ride’s cues off', async () => {
    // Nothing stored: Settings' *Menu sounds* and the ride's own sounds are both off.
    const sounds = recordingOutput();
    await rideTheTrace({ delivery: true, sounds, blind: true });
    const played = effectsOf(sounds.calls);
    for (const name of [
      'delivery-throw',
      'delivery-delivered',
      'delivery-missed',
      'delivery-crash',
    ] as const) {
      expect(played, name).toContain(name);
    }
    // At one level, times the ride's Sound volume, which is at its default.
    for (const call of sounds.calls) {
      if (call.kind === 'playCue' && GAME_EFFECTS.includes(call.cue)) {
        expect(call.gain).toBeCloseTo(GAME_EFFECT_LEVEL * DEFAULT_CUES.volume, 10);
      }
    }
  });

  it('is muted mid-ride by the ride’s Mute sounds, with the ride’s sounds on', async () => {
    writeCuePreference(localStorage, { ...DEFAULT_CUES, enabled: true });
    const sounds = recordingOutput();
    let mutedAt: number | undefined;
    let heardBefore = 0;
    await rideTheTrace({
      delivery: true,
      sounds,
      blind: true,
      onFrame: async () => {
        if (mutedAt !== undefined) return;
        heardBefore = effectsOf(sounds.calls).length;
        if (heardBefore === 0) return;
        const mute = buttonStarting('Mute');
        expect(mute?.getAttribute('aria-pressed')).toBe('false');
        await clickThrough(mute);
        mutedAt = sounds.calls.length;
      },
    });
    expect(mutedAt).toBeDefined();
    expect(heardBefore).toBeGreaterThan(0);
    expect(buttonStarting('Mute')?.getAttribute('aria-pressed')).toBe('true');
    expect(effectsOf(sounds.calls.slice(mutedAt))).toEqual([]);
  });

  it('plays none of them where Mute sounds was left pressed', async () => {
    writeCuePreference(localStorage, { ...DEFAULT_CUES, muted: true });
    const muted = recordingOutput();
    await rideTheTrace({ delivery: true, sounds: muted, blind: true });
    expect(effectsOf(muted.calls)).toEqual([]);
    expect(muted.count('resume')).toBe(0);
  });

  it('plays none of them under the header’s Mute all sound', async () => {
    writeMasterMuted(localStorage, true);
    const muted = recordingOutput();
    await rideTheTrace({ delivery: true, sounds: muted, blind: true });
    expect(effectsOf(muted.calls)).toEqual([]);
  });

  it('wakes the audio for them at the press, and lets it go at End ride (#447’s reason)', async () => {
    const sounds = recordingOutput();
    await rideTheTrace({ delivery: true, sounds, frames: 20 });
    // The ride's own cues are off by default: the one resume is the game sounds'.
    expect(sounds.count('resume')).toBe(1);
    expect(sounds.calls[0]?.kind).toBe('resume');
    expect(sounds.count('suspend')).toBe(0);
    await clickThrough(buttonStarting('End ride'));
    await clickThrough(endRideAnswer(document, 'End ride'));
    expect(sounds.count('suspend')).toBe(1);
  });

  it('plays none of them, and wakes no audio for them, on a ride with no round', async () => {
    const plain = recordingOutput();
    await rideTheTrace({ delivery: false, sounds: plain, frames: 60 });
    expect(effectsOf(plain.calls)).toEqual([]);
    // And wakes no audio for them: the ride's own cues are off by default too.
    expect(plain.count('resume')).toBe(0);
  });
});

describe('a Delivery round inside a game ride — #1816', () => {
  it('runs the round the script predicts: every house settled, a delivery, a miss and a crash', async () => {
    const ride = await withRound();
    const tally = roundTally(script.ride.round);
    // The real ride's HUD shows what the shadow's pure round came to.
    expect(ride.houses).toEqual({
      value: '0',
      detail: `${String(tally.delivered)}\u00a0delivered, ${String(tally.missed)}\u00a0missed`,
    });
    expect(ride.score).toEqual({
      value: String(script.ride.score),
      detail: `Day ${String(WEEK.day)} of 7`,
    });
    // The crash is in the score: fewer points than deliveries.
    expect(script.crashes).toBeGreaterThan(0);
    expect(script.ride.score).toBeLessThan(tally.delivered);
    // The throw control is on the HUD, and the round was said through the one region.
    expect(ride.throwControl).toBe(true);
    for (const kind of [
      'delivery-delivered',
      'delivery-missed',
      'delivery-crash',
      'delivery-round-over',
    ]) {
      expect(ride.offered, kind).toContain(kind);
    }
    // Each said once, never again (#647's owed rule, `hud/delivery-announce.ts`).
    const round = ride.said.filter((text) => /^(Delivered|Missed|Crashed|Round over)/.test(text));
    expect(round.some((text) => text.startsWith('Delivered to the 1st house'))).toBe(true);
    expect(round.some((text) => text.startsWith('Crashed into'))).toBe(true);
    expect(round.filter((text) => text.includes('Round over'))).toHaveLength(1);
    expect(new Set(round).size).toBe(round.length);
    // Every frame drawn carried the round, and so was held to Delivery's ceiling (DL6b).
    expect(ride.drawn.length).toBeGreaterThan(100);
    for (const frame of ride.drawn) {
      expect(frame.delivery).toBeDefined();
      expect(villageDrawCallCeiling(frame)).toBe(DELIVERY_VILLAGE_DRAW_CALLS);
    }
    // Markers stood on the houses at the start, and were gone once each was settled.
    expect(ride.drawn[0]?.delivery?.markers.length).toBeGreaterThan(0);
    expect(ride.drawn.at(-1)?.delivery?.markers).toEqual([]);
    expect(ride.drawn.some((frame) => (frame.delivery?.parcels.length ?? 0) > 0)).toBe(true);
    expect(ride.drawn.some((frame) => (frame.delivery?.obstacles.length ?? 0) > 0)).toBe(true);
    // #2969: a rider's own route walks its streets and footways only, never the verges.
    expect(vergeInputs.length).toBeGreaterThan(100);
    expect(vergeInputs.filter((asked) => asked !== false)).toEqual([]);
  });

  // Cases of their own, for time (#5187): the next one paid for the plain ride.
  it('rides the same trace with no round, the first half of its frames drawn, for the cases below that compare the two', async () => {
    const plain = await withoutFirstHalf();
    expect(plain.houses).toBeUndefined();
    expect(plain.drawn.length).toBeGreaterThan(50);
    expect(plain.writes.length).toBeGreaterThan(20);
  });

  it('and again, the other half drawn: the same ride, and every frame of it', async () => {
    const first = await withoutFirstHalf();
    const plain = await without();
    // As many as a ride with every frame built draws: one is asked for and not drawn.
    expect(plain.steered.size).toBe(TRACE.length);
    expect(plain.drawn).toHaveLength(TRACE.length - 1);
    expect(plain.writes).toStrictEqual(first.writes);
  });

  it('shows each parcel’s landing under the score with its point, says it, and plays a hit’s sound for it — #2577', async () => {
    const ride = await withRound();
    const plain = await without();
    const tally = roundTally(script.ride.round);
    // A hit: the Score field said it, with the point it earned, for a while after each delivery.
    expect(ride.scoreDetails).toContain('Delivered +1');
    expect(ride.said.some((text) => /^Delivered to the 1st house: 1 point\./.test(text))).toBe(
      true,
    );
    // Heard: #3012's game sound, one a delivered parcel, at least one landed on each house delivered.
    const hits = ride.cues.filter((cue) => cue === 'delivery-delivered').length;
    expect(hits).toBeGreaterThanOrEqual(1);
    expect(hits).toBeLessThanOrEqual(tally.delivered);
    // The frames marked it at the house, the mark gone again by the ride's end.
    expect(
      ride.drawn.some((frame) => frame.delivery?.markers.some((each) => each.kind === 'delivered')),
    ).toBe(true);
    expect(ride.drawn.at(-1)?.delivery?.markers).toEqual([]);
    // An ordinary ride throws nothing, so it plays no landing sound and draws no mark.
    expect(plain.cues.filter((cue) => LANDING_SOUNDS.includes(cue))).toEqual([]);
  });

  it('plays exactly one landing sound for a parcel that lands, on a house or on none, with the ride’s sounds on — the owner’s rulings of 2026-12-09 and 2026-12-10', async () => {
    const ride = await withRound();
    // The frames on which the Houses field's delivered count went up: a parcel landed on a house.
    const deliveredOf = (detail: string | undefined): number =>
      Number(/^(\d+)\u00a0delivered/.exec(detail ?? '')?.[1] ?? 0);
    const landings = ride.housesDetails.flatMap((detail, index) =>
      deliveredOf(detail) > deliveredOf(ride.housesDetails[index - 1]) ? [index] : [],
    );
    // Non-vacuity: the ride delivered.
    expect(landings.length).toBeGreaterThan(0);
    for (const index of landings) {
      const heard = (ride.cuesByFrame[index] ?? []).filter((cue) => LANDING_SOUNDS.includes(cue));
      // #3012's game sound, once, and #2577's cue-bus pair never beside it.
      expect(heard, `frame ${String(index)}`).toEqual(['delivery-delivered']);
    }
    // #4054, the owner's ruling of 2026-12-10: a parcel no house caught is
    // heard on its landing frame too, as the miss and as nothing else.
    const wasted = [...script.landed].flatMap(([index, kinds]) =>
      kinds.every((kind) => kind !== 'delivered') ? [index] : [],
    );
    // Non-vacuity: the script threw one short of every house.
    expect(wasted.length).toBeGreaterThan(0);
    for (const index of wasted) {
      // Read back where the rider sees it: the Score field says the miss on that frame.
      const read = ride.indexes.indexOf(index);
      expect(ride.scoreDetails[read], `frame ${String(index)}`).toBe('Missed');
      const heard = (ride.cuesByFrame[read] ?? []).filter((cue) => LANDING_SOUNDS.includes(cue));
      expect(heard, `frame ${String(index)}`).toEqual(['delivery-missed']);
    }
    // And no frame plays a landing sound twice, whichever it is.
    for (const [index, cues] of ride.cuesByFrame.entries()) {
      const heard = cues.filter((cue) => LANDING_SOUNDS.includes(cue));
      expect(new Set(heard).size, `frame ${String(index)}`).toBe(heard.length);
    }
  });

  it('sends the trainer the same writes, each grade at the same time, with the round as without it (DL5)', async () => {
    const plain = await without();
    const round = await withRound();
    // Non-vacuity: the round really ran, with a crash, and the road climbs and falls.
    expect(round.houses?.value).toBe('0');
    expect(script.crashes).toBeGreaterThan(0);
    expect(plain.writes.length).toBeGreaterThan(20);
    const grades = plain.writes.map((each) => each.parameters.grade);
    expect(Math.max(...grades)).toBeGreaterThan(1);
    expect(round.writes).toStrictEqual(plain.writes);
  });

  it('sends the grade the plain ride sends on a frame, even when the round’s step faults on it (DL5)', async () => {
    // A frame the plain ride writes on, after the first (which writes on the press).
    const plain = (await without()).writes;
    const second = plain[1];
    if (second === undefined) throw new Error('the plain ride wrote once or never');
    const frame = (second.atMs - START_MS) / FRAME_MS;
    expect(Number.isInteger(frame)).toBe(true);
    pending = [];
    nowMs = START_MS;
    stubSeed(script.seed);
    const writes: Write[] = [];
    mounted = await mount(
      <GameView
        port={port()}
        trainer={trainerPort(writes)}
        renderer={() => Promise.resolve(capturingRenderer([]))}
        now={() => nowMs}
        delivery
      />,
    );
    await settle();
    await clickThrough(buttonStarting('Ride '));
    // #4468: in the frames the plain ride was pumped in, to the one it wrote on.
    const fault = TRACE.findIndex(({ index }) => index === frame - 1);
    expect(fault).toBeGreaterThan(0);
    for (const { ms } of TRACE.slice(0, fault)) await pump(ms);
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    roundFaults.on = true;
    try {
      // #3404: the fault is the frame's to contain, and no longer escapes it.
      await pump(TRACE[fault]?.ms);
    } finally {
      roundFaults.on = false;
    }
    await settle();
    // This frame's write went out before the round's step ran.
    expect(writes).toStrictEqual(plain.slice(0, 2));
    // #3404: the round ended, and the ride went on. Its step is never run
    // again, the rider is told, and the trainer is sent what the plain ride
    // sent, write for write, through ten more seconds.
    const stepsAtTheFault = steppedAlong.length;
    for (const { ms } of TRACE.slice(fault + 1, fault + 41)) await pump(ms);
    await settle();
    expect(steppedAlong).toHaveLength(stepsAtTheFault);
    expect(mounted?.container.textContent).toContain(modeEndedText(['delivery']));
    const sentBy = plain.filter((each) => each.atMs <= nowMs);
    expect(sentBy.length).toBeGreaterThan(2);
    expect(writes).toStrictEqual(sentBy);
    expect(logged.mock.calls.map((call) => String(call[0]))).toContain(
      "On Your Left: a fault in the ride's frame (RangeError) ended the Delivery round; the ride goes on.",
    );
    logged.mockRestore();
  });

  it('keeps the week’s counts when the round ends: a fresh reader returns the next day', async () => {
    const ride = await withRound();
    const tally = roundTally(script.ride.round);
    const next = {
      day: WEEK.day + 1,
      houses: WEEK.houses - tally.missed,
      score: WEEK.score + tally.delivered,
    };
    // Kept the moment the round ended, with the ride still going, and as it was after End ride.
    expect(ride.keptRiding).toEqual(next);
    expect(ride.keptEnded).toEqual(next);
    // Counts only (DL11): the stored value is the three numbers.
    expect(ride.storedKeys).toEqual(['day', 'houses', 'score']);
  });

  it('runs nothing of Delivery without the option: no round, no field, no throw, no frame, nothing kept', async () => {
    const ride = await without();
    expect(ride.drawn.length).toBeGreaterThan(100);
    expect(ride.drawn.every((frame) => frame.delivery === undefined)).toBe(true);
    expect(ride.houses).toBeUndefined();
    expect(ride.throwControl).toBe(false);
    expect(ride.offered.filter((kind) => kind.startsWith('delivery-'))).toEqual([]);
    expect(ride.keptEnded).toEqual(WEEK);
  });

  it('keeps the week as it was when End ride comes before any house is reached (#1857)', async () => {
    stubSeed(script.seed);
    mounted = await mount(
      <GameView
        port={port()}
        renderer={() => Promise.resolve(capturingRenderer([]))}
        now={() => nowMs}
        delivery
      />,
    );
    await settle();
    await clickThrough(buttonStarting('Ride '));
    for (let index = 0; index < 20; index += 1) await pump();
    expect(field('Houses')?.value).toBe(String(WEEK.houses));
    expect(readDeliveryProgress(localStorage)).toEqual(WEEK);
    await clickThrough(buttonStarting('End ride'));
    await clickThrough(endRideAnswer(document, 'End ride'));
    // No house passed, so none is delivered or missed, and a mis-pressed End
    // ride does not reset the week to a fresh one (`round.ts` §`endRound`).
    expect(readDeliveryProgress(localStorage)).toEqual(WEEK);
  });

  it('keeps the week with the houses passed counted missed when End ride comes mid-round (#1857)', async () => {
    stubSeed(script.seed);
    mounted = await mount(
      <GameView
        port={port()}
        renderer={() => Promise.resolve(capturingRenderer([]))}
        now={() => nowMs}
        delivery
      />,
    );
    await settle();
    await clickThrough(buttonStarting('Ride '));
    // Ride on without a throw until the first house's window has closed behind the rider.
    for (let index = 0; index < FRAMES; index += 1) {
      await pump();
      if (field('Houses')?.detail.includes('1\u00a0missed')) break;
    }
    const houses = field('Houses');
    expect(houses?.detail).toBe('0\u00a0delivered, 1\u00a0missed');
    // The round is still going: houses are still to come, and nothing is kept yet.
    expect(Number(houses?.value)).toBeGreaterThan(0);
    expect(readDeliveryProgress(localStorage)).toEqual(WEEK);
    await clickThrough(buttonStarting('End ride'));
    await clickThrough(endRideAnswer(document, 'End ride'));
    // The week the device keeps differs from the one it held: the passed house is missed.
    expect(readDeliveryProgress(localStorage)).toEqual({
      day: WEEK.day + 1,
      houses: WEEK.houses - 1,
      score: WEEK.score,
    });
  });

  it('runs no round on a ride in a room, which is solo’s alone, and never steers (DL9)', async () => {
    const clock = new ManualClock();
    const room = new ScriptedRoom();
    const drawn: SceneFrame[] = [];
    const steered = new Map<number, number | undefined>();
    startedRounds.length = 0;
    await rideTheTrace({
      delivery: true,
      drawn,
      // Past the script's first two lane presses, which `rideTheTrace` makes.
      frames: 40,
      steered,
      room: {
        room: roomPortOver(() => room.link(), { timers: clock, now: () => nowMs }),
        roomId: 'room-1',
      },
    });
    expect(drawn.length).toBeGreaterThan(30);
    expect(drawn.every((frame) => frame.delivery === undefined)).toBe(true);
    // #1853: no round was started, and no frame was handed a steered offset.
    expect(startedRounds).toEqual([]);
    // One more than were rendered: the first frame is the one the view is prepared with.
    expect(steered.size).toBe(drawn.length + 1);
    expect([...steered.values()].every((each) => each === undefined)).toBe(true);
    expect(field('Houses')).toBeUndefined();
    expect(mounted?.container.querySelector('[aria-label="Throw a parcel"]')).toBeNull();
    // DL9: a ride in a room says nothing of Delivery, not even a no-round notice.
    for (const text of [TOO_FEW_HOUSES_TEXT, HOUSES_NOT_READY_TEXT]) {
      expect(
        mounted?.container.querySelector('.oyl-hud__notices')?.textContent ?? '',
      ).not.toContain(text);
      expect(said).not.toContain(text);
    }
    await clickThrough(buttonStarting('End ride'));
    await clickThrough(endRideAnswer(document, 'End ride'));
    expect(localStorage.getItem(DELIVERY_PROGRESS_STORAGE_KEY)).toBe(JSON.stringify(WEEK));
  });

  it('takes no throw while the ride is paused, and the next one once it rides again', async () => {
    stubSeed(script.seed);
    const drawn: SceneFrame[] = [];
    mounted = await mount(
      <GameView
        port={port()}
        renderer={() => Promise.resolve(capturingRenderer(drawn))}
        now={() => nowMs}
        delivery
      />,
    );
    await settle();
    await clickThrough(buttonStarting('Ride '));
    for (let index = 0; index < 20; index += 1) await pump();
    await clickThrough(buttonStarting('Pause'));
    await pressThrow('left');
    await pressThrow('right');
    await clickThrough(buttonStarting('Resume'));
    for (let index = 0; index < 30; index += 1) await pump();
    // No parcel was drawn in the air after the pause: neither throw was taken.
    expect(drawn.length).toBeGreaterThan(30);
    expect(drawn.every((frame) => frame.delivery?.parcels.length === 0)).toBe(true);
    // The control: the same key, riding, throws.
    await pressThrow('left');
    for (let index = 0; index < 3; index += 1) await pump();
    expect(drawn.at(-1)?.delivery?.parcels).toHaveLength(1);
  });
});

describe('a crash drawn inside a game ride — #2454', () => {
  // #2528: the cases here that carried a 16 s per-case limit carry none; the
  // removal changes nothing they run. On this Mac, Node 26, at a load average
  // near 3, each case takes at most 360 ms without coverage and 1 150 ms with
  // `--coverage`.
  const DEGREE = Math.PI / 180;
  /** The rider's drawn lean on each frame, in degrees either way. */
  const riderLeans = (drawn: readonly SceneFrame[]): number[] =>
    drawn.map(
      (frame) =>
        Math.abs(frame.markers.find((marker) => marker.kind === 'rider')?.lean ?? Number.NaN) /
        DEGREE,
    );
  /** Each frame drawn on a pump, by its rider's lean, with the Score field's phrase after it. */
  interface Sight {
    readonly lean: number;
    readonly detail: string | undefined;
  }
  /** An `onFrame` that records a {@link Sight} for every pump that drew a frame into `drawn`. */
  const watching = (
    drawn: readonly SceneFrame[],
    sights: Sight[],
    then?: (index: number) => Promise<void>,
  ): ((index: number) => Promise<void>) => {
    let seen = drawn.length;
    return async (index) => {
      if (drawn.length > seen) {
        sights.push({
          lean: riderLeans(drawn.slice(-1))[0] ?? Number.NaN,
          detail: field('Score')?.detail,
        });
      }
      seen = drawn.length;
      await then?.(index);
    };
  };
  /** How many times the Score field's phrase turned to "Crashed". */
  const crashesShown = (details: readonly (string | undefined)[]): number =>
    details.filter((detail, index) => detail === 'Crashed' && details[index - 1] !== 'Crashed')
      .length;

  it('draws the rider going down and back up on the bike, and says “Crashed” on the HUD once a crash', async () => {
    const round = await withRound();
    const plain = await without();
    const leans = riderLeans(round.drawn);
    // Down: the bicycle on its side (75°), which no ride's own lean comes near (38.7° at most).
    expect(Math.max(...leans)).toBeGreaterThan(70);
    // Falling, not cut to the ground: a frame between upright and down.
    expect(leans.some((lean) => lean > 45 && lean < 70)).toBe(true);
    // Back up on the bike by the end of the ride, and never down on a ride with no round.
    expect(leans.at(-1)).toBeLessThan(45);
    expect(Math.max(...riderLeans(plain.drawn))).toBeLessThan(45);
    // "Crashed" under the score, at least once and never more often than there were crashes.
    expect(crashesShown(round.scoreDetails)).toBeGreaterThan(0);
    expect(crashesShown(round.scoreDetails)).toBeLessThanOrEqual(script.crashes);
    expect(round.scoreDetails.at(-1)).toMatch(/^Day \d of 7$/u);
    expect(plain.scoreDetails.every((detail) => detail === undefined)).toBe(true);
    // #2493: every frame drawn down hands the realistic rider its place in
    // the crash clip, in the seconds since the crash (#3022: the clip is made
    // on them), and its side, inside the crash's CRASH_SECONDS (3 s); a ride
    // with no round never does.
    const rider = (frame: SceneFrame): RiderMarker | undefined =>
      frame.markers.find((marker) => marker.kind === 'rider');
    const timed = round.drawn.flatMap((frame) => rider(frame)?.crash ?? []);
    expect(timed.length).toBeGreaterThan(0);
    for (const crash of timed) {
      expect(crash.seconds).toBeGreaterThanOrEqual(0);
      expect(crash.seconds).toBeLessThan(CRASH_SECONDS);
      expect(Math.abs(crash.side)).toBe(1);
    }
    for (const frame of round.drawn) {
      if (Math.abs(rider(frame)?.lean ?? 0) > 70 * DEGREE)
        expect(rider(frame)?.crash).toBeDefined();
    }
    expect(plain.drawn.every((frame) => rider(frame)?.crash === undefined)).toBe(true);
  });

  it('draws a still crash pose under reduced motion: down or up, never falling between', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(prefers-reduced-motion: reduce)',
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
    const drawn: SceneFrame[] = [];
    const sights: Sight[] = [];
    await rideTheTrace({ delivery: true, drawn, onFrame: watching(drawn, sights) });
    const leans = riderLeans(drawn);
    expect(Math.max(...leans)).toBeGreaterThan(74.9);
    expect(leans.every((lean) => lean < 45 || lean > 74.9)).toBe(true);
    // #2493: and no crash clip — #2475's still pose, unchanged.
    expect(
      drawn.every(
        (frame) => frame.markers.find((marker) => marker.kind === 'rider')?.crash === undefined,
      ),
    ).toBe(true);
    // #2454's review: "Crashed" for exactly as long as the rider is drawn down — never upright.
    expect(sights.some((sight) => sight.detail === 'Crashed')).toBe(true);
    for (const sight of sights) expect(sight.detail === 'Crashed').toBe(sight.lean > 74.9);
  });

  /** A scripted ride paused for `pauseMs` on the first frame drawn down, and resumed. */
  async function pausedWhileDown(pauseMs: number): Promise<{
    readonly sights: readonly Sight[];
    /** #3076: where each sight drew the rider along the road, by the sight's index. */
    readonly alongs: readonly (number | undefined)[];
    /** The index of the first sight after the pause. */
    readonly resumedAt: number;
    /** How many sights after the pause still said "Crashed". */
    readonly up: number;
  }> {
    const drawn: SceneFrame[] = [];
    const sights: Sight[] = [];
    const alongs: (number | undefined)[] = [];
    let resumedAt: number | undefined;
    await rideTheTrace({
      delivery: true,
      drawn,
      onFrame: watching(drawn, sights, async () => {
        alongs[sights.length - 1] = drawnAlongInputs.at(-1);
        const down = sights.at(-1);
        if (resumedAt !== undefined || down === undefined || down.lean < 70) return;
        // Down: pause, and ride on.
        await clickThrough(buttonStarting('Pause'));
        // The paused loop's frame, cancelled: this file's `cancelAnimationFrame` is a no-op.
        pending = [];
        nowMs += pauseMs;
        await clickThrough(buttonStarting('Resume'));
        resumedAt = sights.length;
      }),
    });
    expect(resumedAt).toBeDefined();
    const at = resumedAt ?? 0;
    const up = sights.slice(at).findIndex((sight) => sight.detail !== 'Crashed');
    return { sights, alongs, resumedAt: at, up };
  }

  it('spends none of a crash on the frames a rider stands under the recorder’s auto-pause (#4084’s review)', async () => {
    // The recorder's auto-pause, which holds a solo ride's rider producing no
    // power (#3693): the trainer reads them stopped while it lasts.
    let autoPaused = false;
    const trainer: GameTrainerPort = {
      ...trainerPort([]),
      recordingPaused: () => autoPaused,
      recordingPausedByRider: () => false,
    };
    const pedalled = port();
    const drawn: SceneFrame[] = [];
    const sights: Sight[] = [];
    /** The crash clip's seconds each sight drew the rider at, by the sight's index. */
    const clips: (number | undefined)[] = [];
    /** Ten frames, two seconds: longer than a whole crash's CRASH_SECONDS. */
    const STAND = 10;
    let stoodAt: number | undefined;
    await rideTheTrace({
      delivery: true,
      trainer,
      drawn,
      port: {
        ...pedalled,
        readSensors: () =>
          autoPaused
            ? {
                rider: { power: watts(0), live: true, paired: true },
                cadence: { value: 0, live: true, paired: true },
                heartRate: { value: 142, live: true, paired: true },
              }
            : pedalled.readSensors(),
      },
      onFrame: watching(drawn, sights, () => {
        clips[sights.length - 1] = drawn.at(-1)?.markers.find((marker) => marker.kind === 'rider')
          ?.crash?.seconds;
        const down = sights.at(-1);
        if (stoodAt === undefined && down !== undefined && down.lean >= 70) {
          stoodAt = sights.length;
          autoPaused = true;
        } else if (stoodAt !== undefined && sights.length === stoodAt + STAND) {
          autoPaused = false;
        }
        return Promise.resolve();
      }),
    });
    expect(stoodAt).toBeDefined();
    const at = stoodAt ?? 0;
    const downAt = clips[at - 1];
    expect(downAt).toBeDefined();
    // Every frame stood: still down, at the clip's instant it stood at, "Crashed" on the HUD.
    for (let index = at; index < at + STAND; index += 1) {
      expect(clips[index], `stood frame ${String(index - at)}`).toBeCloseTo(
        downAt ?? Number.NaN,
        9,
      );
      expect(sights[index]?.detail).toBe('Crashed');
    }
    // And the crash runs on once the rider rides again, and is over by its own clock.
    const up = sights.slice(at + STAND).findIndex((sight) => sight.detail !== 'Crashed');
    expect(up).toBeGreaterThan(0);
    expect(up).toBeLessThanOrEqual(Math.ceil((CRASH_SECONDS * 1_000) / FRAME_MS));
  });

  it('keeps a rider who paused while down still down on resume, and gets them back up after', async () => {
    // A pause longer than a whole crash.
    const { sights, alongs, resumedAt, up } = await pausedWhileDown(4_000);
    const after = sights.slice(resumedAt);
    // Still down on the first frame after the pause, and "Crashed" says so…
    expect(after[0]?.lean).toBeGreaterThan(70);
    expect(after[0]?.detail).toBe('Crashed');
    // …then on the way up, still "Crashed", and back on the bike within the
    // crash's CRASH_SECONDS (3 s since #3022: STOP_FRAMES), with "Crashed" gone.
    expect(up).toBeGreaterThan(1);
    expect(up).toBeLessThanOrEqual(STOP_FRAMES);
    expect(after.slice(1, up).some((sight) => sight.lean < 70)).toBe(true);
    expect(after[up]?.lean).toBeLessThan(45);
    expect(after[up]?.detail).toMatch(/^Day \d of 7$/u);
    // #3076: held where they lay on the resume frame, whose catch-up burst
    // went to the offset and not the stop. Here the burst takes the offset to
    // the bound a frame later, which ends the stop there (D-3.2).
    expect(alongs[resumedAt]).toBeCloseTo(alongs[resumedAt - 1] ?? Number.NaN, 2);
  });

  it('holds a rider who paused while down where they lay until they are back up, the resume frame’s catch-up spending none of the stop (#3076, D-3.4)', async () => {
    // A pause whose catch-up, with the rest of the stop, keeps inside the 40 m bound.
    const { sights, alongs, resumedAt, up } = await pausedWhileDown(1_000);
    const heldAt = alongs[resumedAt - 1];
    expect(heldAt).toBeDefined();
    expect(sights[resumedAt]?.lean).toBeGreaterThan(70);
    // Down for the rest of the crash on its own clock: more than a third of its 15 frames.
    expect(up).toBeGreaterThan(4);
    const whileDown = alongs.slice(resumedAt, resumedAt + up);
    expect(whileDown).toHaveLength(up);
    for (const along of whileDown) expect(along).toBeCloseTo(heldAt ?? Number.NaN, 2);
    // Up, they ride on from there.
    expect(alongs[resumedAt + up + 1]).toBeGreaterThan((heldAt ?? Infinity) + 1);
  });

  it('starts the next ride upright, with no “Crashed”, after a ride ended while down', async () => {
    const drawn: SceneFrame[] = [];
    const sights: Sight[] = [];
    stubSeed(script.seed);
    mounted = await mount(
      <GameView
        port={port()}
        renderer={() => Promise.resolve(capturingRenderer(drawn))}
        now={() => nowMs}
        delivery
      />,
    );
    await settle();
    await clickThrough(buttonStarting('Ride '));
    const watch = watching(drawn, sights);
    for (const { index, ms } of TRACE) {
      await pump(ms);
      await watch(index);
      if ((sights.at(-1)?.lean ?? 0) > 70) break;
      const side = script.throws.get(index);
      if (side !== undefined) await pressThrow(side);
      const intent = STEERS.get(index);
      if (intent !== undefined) await pressSteer(intent);
    }
    // Down, and the ride ended there.
    expect(sights.at(-1)?.lean).toBeGreaterThan(70);
    expect(sights.at(-1)?.detail).toBe('Crashed');
    await clickThrough(buttonStarting('End ride'));
    await clickThrough(endRideAnswer(document, 'End ride'));
    // The ended loop's frame, cancelled: this file's `cancelAnimationFrame` is a no-op.
    pending = [];
    nowMs += 60_000;
    stubSeed(script.seed);
    await clickThrough(buttonStarting('Ride '));
    const next: Sight[] = [];
    const watchNext = watching(drawn, next);
    for (let index = 0; index < 5; index += 1) {
      await pump();
      await watchNext(index);
    }
    expect(next.length).toBeGreaterThan(2);
    for (const sight of next) {
      expect(sight.lean).toBeLessThan(45);
      expect(sight.detail).not.toBe('Crashed');
    }
  });

  it('says “Crashed” on the HUD while the world is still being prepared, and stops once it is over', async () => {
    const details: (string | undefined)[] = [];
    stubSeed(script.seed);
    mounted = await mount(
      <GameView
        port={port()}
        renderer={() => {
          const plain = capturingRenderer([]);
          return Promise.resolve({
            ...plain,
            create: (canvas, settings) => ({
              ...plain.create(canvas, settings),
              // A view that never finishes preparing: the world is never drawn.
              prepare: () => new Promise<void>(() => undefined),
            }),
          });
        }}
        now={() => nowMs}
        delivery
      />,
    );
    await settle();
    await clickThrough(buttonStarting('Ride '));
    for (const { index, ms } of TRACE) {
      await pump(ms);
      details.push(field('Score')?.detail);
      const side = script.throws.get(index);
      if (side !== undefined) await pressThrow(side);
      const intent = STEERS.get(index);
      if (intent !== undefined) await pressSteer(intent);
    }
    expect(crashesShown(details)).toBeGreaterThan(0);
    expect(details.at(-1)).toMatch(/^Day \d of 7$/u);
  });
});

/**
 * How far the drawn rider moved on each frame, metres, by frame index: from
 * the distance each frame's input drew them at. Nought on the first frame.
 */
function movedOn(drawnAlong: ReadonlyMap<number, number | undefined>): Map<number, number> {
  const moved = new Map<number, number>();
  for (const [index, along] of drawnAlong) {
    const before = drawnAlong.get(index - 1);
    if (along !== undefined && before !== undefined) moved.set(index, along - before);
  }
  return moved;
}

/** Less than this a frame, metres, is a drawn rider held still: a ride's frame here is over a metre. */
const HELD_METRES = 0.005;

/** The frames of the stop: the longest run of frames on which the drawn rider did not move. */
function stopFrames(drawnAlong: ReadonlyMap<number, number | undefined>): number[] {
  let longest: number[] = [];
  let run: number[] = [];
  for (const [index, moved] of movedOn(drawnAlong)) {
    if (Math.abs(moved) < HELD_METRES && run.at(-1) === index - 1) run.push(index);
    else run = Math.abs(moved) < HELD_METRES ? [index] : [];
    if (run.length > longest.length) longest = run;
  }
  return longest;
}

/** The stop's length in this file's frames: 15, 3 s of 200 ms frames (#3022). */
const STOP_FRAMES = Math.round((CRASH_STOP_SECONDS * 1_000) / FRAME_MS);

/**
 * How far the round drew the rider behind the plain ride on each frame: the
 * crash offset, read off two real rides of the same trace (DL5 holds their
 * simulations equal, so the difference is the round's alone).
 */
function offsetsOf(
  round: ReadonlyMap<number, number | undefined>,
  plain: ReadonlyMap<number, number | undefined>,
): Map<number, number> {
  const offsets = new Map<number, number>();
  for (const [index, along] of round) {
    const ridden = plain.get(index);
    if (along !== undefined && ridden !== undefined) offsets.set(index, along - ridden);
  }
  return offsets;
}

describe('a crash stops the drawn rider, who gets back on and rides on — #3021, ADR 0094', () => {
  it('holds the drawn rider where they crashed for the stop while the ride rides on, “Crashed” and the next house held with them (D-3.1, D-6.3)', async () => {
    const round = await withRound();
    const plain = await without();
    const stop = stopFrames(round.drawnAlong);
    // 3 s of 200 ms frames: fifteen, give or take the frame the crash fell in.
    expect(stop.length).toBeGreaterThanOrEqual(STOP_FRAMES - 1);
    expect(stop.length).toBeLessThanOrEqual(STOP_FRAMES);
    // The ride itself rode on through it, over a metre a frame (DL5's simulation).
    const ridden = movedOn(plain.drawnAlong);
    for (const index of stop) expect(ridden.get(index)).toBeGreaterThan(1);
    // A plain ride has no stop at all.
    expect(stopFrames(plain.drawnAlong).length).toBeLessThan(3);
    // It is the crash's: "Crashed" from the frame the stop starts on, or the one before.
    const first = stop[0] as number;
    const crashedFrom =
      round.indexes[round.scoreDetails.findIndex((detail) => detail === 'Crashed')];
    expect(crashedFrom).toBeGreaterThanOrEqual(first - 2);
    expect(crashedFrom).toBeLessThanOrEqual(first);
    // D-6.3: the next house's countdown reads the drawn distance, so it holds
    // too. It reads the newest step, a step ahead of the drawing's blend, so
    // it moves on the stop's last frame, as the rider does on the next.
    const counted = stop
      .slice(0, -1)
      .map((index) => round.nextHouses[round.indexes.indexOf(index)]);
    expect(counted.length).toBeGreaterThanOrEqual(STOP_FRAMES - 2);
    expect(Number(counted[0])).toBeGreaterThan(0);
    expect(new Set(counted).size).toBe(1);
  });

  it('draws the rider and points the camera where the round holds them: neither moves through the stop (D-6.1)', async () => {
    const round = await withRound();
    const rider = (frame: SceneFrame): RiderMarker | undefined =>
      frame.markers.find((marker) => marker.kind === 'rider');
    // The rendered frames on which the rider marker stood still.
    let held = 0;
    let longest = 0;
    let cameraMoved = 0;
    round.drawn.forEach((frame, index) => {
      const before = round.drawn[index - 1];
      const now = rider(frame);
      const then = before === undefined ? undefined : rider(before);
      if (before === undefined || now === undefined || then === undefined) return;
      const still = Math.hypot(now.x - then.x, now.z - then.z) < HELD_METRES;
      held = still ? held + 1 : 0;
      longest = Math.max(longest, held);
      if (still) {
        cameraMoved = Math.max(
          cameraMoved,
          Math.hypot(frame.camera.x - before.camera.x, frame.camera.z - before.camera.z),
        );
      }
    });
    expect(longest).toBeGreaterThanOrEqual(STOP_FRAMES - 1);
    // The camera follows the drawn rider, never the odometer, which moved over a metre a frame.
    expect(cameraMoved).toBeLessThan(0.05);
  });

  it('pays the banked distance out a quarter faster than the ride, never past 12 m/s, and ends level with the ride (D-4)', async () => {
    const round = await withRound();
    const plain = await without();
    const offsets = offsetsOf(round.drawnAlong, plain.drawnAlong);
    const stop = stopFrames(round.drawnAlong);
    const last = stop.at(-1) as number;
    const banked = offsets.get(last) ?? 0;
    // Banked: more than a metre behind, and never past the bound (D-2.2, D-2.5).
    expect(banked).toBeLessThan(-1);
    expect(CRASH_OFFSET_BOUND_METRES).toBe(40);
    expect(Math.min(...offsets.values())).toBeGreaterThanOrEqual(-CRASH_OFFSET_BOUND_METRES);
    const moved = movedOn(round.drawnAlong);
    const ridden = movedOn(plain.drawnAlong);
    let paidBy: number | undefined;
    for (let index = last + 2; index <= FRAMES; index += 1) {
      const offset = offsets.get(index);
      if (offset === undefined) break;
      if (Math.abs(offset) < 1e-6) {
        paidBy = index;
        break;
      }
      // Faster than the ride by P = 25 %, capped at the fastest avoidable speed.
      const each = moved.get(index) ?? Number.NaN;
      const rode = ridden.get(index) ?? Number.NaN;
      const expected = Math.min(
        (1 + CRASH_PAYOUT_SHARE) * rode,
        (AVOIDABLE_FASTEST_METRES_PER_SECOND * FRAME_MS) / 1_000,
      );
      expect(each).toBeGreaterThan(rode);
      expect(each).toBeCloseTo(expected, 1);
      expect(each).toBeLessThanOrEqual((AVOIDABLE_FASTEST_METRES_PER_SECOND * FRAME_MS) / 1_000);
    }
    // Paid out in about CRASH_STOP_SECONDS / P, 12 s since #3022, as the speed varies.
    expect(paidBy).toBeDefined();
    const seconds = (((paidBy ?? 0) - last) * FRAME_MS) / 1_000;
    expect(seconds).toBeGreaterThan(10);
    expect(seconds).toBeLessThan(14);
    // And level with the ride from there to the end: the round and the ride finish together.
    // (#3022: the 12 s payout ends 8 frames before the trace does, not 10 and more.)
    const after = [...offsets].filter(([index]) => index >= (paidBy ?? Infinity));
    expect(after.length).toBeGreaterThan(5);
    for (const [, offset] of after) expect(Math.abs(offset)).toBeLessThan(1e-6);
  });

  it('takes no throw while the rider is down, and the next one once they are back up (D-3.3)', async () => {
    stubSeed(script.seed);
    const drawn: SceneFrame[] = [];
    mounted = await mount(
      <GameView
        port={port()}
        renderer={() => Promise.resolve(capturingRenderer(drawn))}
        now={() => nowMs}
        delivery
      />,
    );
    await settle();
    await clickThrough(buttonStarting('Ride '));
    for (const { index, ms } of TRACE) {
      await pump(ms);
      if (field('Score')?.detail === 'Crashed') break;
      const side = script.throws.get(index);
      if (side !== undefined) await pressThrow(side);
      const intent = STEERS.get(index);
      if (intent !== undefined) await pressSteer(intent);
    }
    expect(field('Score')?.detail).toBe('Crashed');
    const parcels = (): number => drawn.at(-1)?.delivery?.parcels.length ?? 0;
    const inAir = parcels();
    const heldAt = drawnAlongInputs.at(-1);
    // Down: pressed, and nothing is thrown over the frames that follow.
    await pressThrow('left');
    for (let frame = 0; frame < 4; frame += 1) {
      await pump();
      expect(parcels()).toBeLessThanOrEqual(inAir);
    }
    expect(drawnAlongInputs.at(-1)).toBeCloseTo(heldAt ?? Number.NaN, 2);
    // Back up: the control, the same key throws.
    for (let frame = 0; frame < STOP_FRAMES; frame += 1) await pump();
    expect(field('Score')?.detail).not.toBe('Crashed');
    const before = parcels();
    await pressThrow('left');
    for (let frame = 0; frame < 2; frame += 1) await pump();
    expect(parcels()).toBeGreaterThan(before);
  });

  it('stops the rider under reduced motion too, and pays the distance out (D-7)', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(prefers-reduced-motion: reduce)',
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
    const drawnAlong = new Map<number, number | undefined>();
    await rideTheTrace({ delivery: true, drawnAlong });
    expect(stopFrames(drawnAlong).length).toBeGreaterThanOrEqual(STOP_FRAMES - 1);
    const offsets = offsetsOf(drawnAlong, (await without()).drawnAlong);
    expect(Math.min(...offsets.values())).toBeLessThan(-1);
    expect(Math.abs(offsets.get(FRAMES - 1) ?? Number.NaN)).toBeLessThan(1e-6);
  });

  it('stops the rider with the assisted setting on too (D-8)', async () => {
    localStorage.setItem(
      DELIVERY_ASSIST_STORAGE_KEY,
      JSON.stringify({
        widerWindows: true,
        obstacles: 'normal',
        noFail: true,
      } satisfies DeliveryAssist),
    );
    const drawnAlong = new Map<number, number | undefined>();
    await rideTheTrace({ delivery: true, drawnAlong });
    expect(offered).toContain('delivery-crash');
    expect(stopFrames(drawnAlong).length).toBeGreaterThanOrEqual(STOP_FRAMES - 1);
    const offsets = offsetsOf(drawnAlong, (await without()).drawnAlong);
    expect(Math.abs(offsets.get(FRAMES - 1) ?? Number.NaN)).toBeLessThan(1e-6);
  });

  it('sends byte-identical writes at identical times through a crash, its stop and its payout as with Delivery off, the road climbing or falling under the stop (D-5.3)', async () => {
    const plain = await without();
    const round = await withRound();
    // Non-vacuity: a stop happened, the drawn rider fell more than a metre
    // behind the ride and came back to it.
    const stop = stopFrames(round.drawnAlong);
    expect(stop.length).toBeGreaterThanOrEqual(STOP_FRAMES - 1);
    const offsets = offsetsOf(round.drawnAlong, plain.drawnAlong);
    expect(Math.min(...offsets.values())).toBeLessThan(-1);
    expect(Math.abs(offsets.get(FRAMES - 1) ?? Number.NaN)).toBeLessThan(1e-6);
    // …and the road under the stop is not flat: the grades the plain ride
    // sent from the stop's start to a second past its end change, so a grade
    // read at the held distance instead would have differed.
    const from = START_MS + ((stop[0] as number) - 1) * FRAME_MS;
    const to = START_MS + ((stop.at(-1) as number) + 5) * FRAME_MS;
    const under = plain.writes.filter((each) => each.atMs >= from && each.atMs <= to);
    expect(under.length).toBeGreaterThan(0);
    expect(under.some((each) => Math.abs(each.parameters.grade) > 0.2)).toBe(true);
    // The trainer was sent exactly what the plain ride sent, when it sent it.
    expect(round.writes).toStrictEqual(plain.writes);
  });
});

describe('lane steering inside a game ride — #1853', () => {
  // #2528: the cases here that carried a 16 s per-case limit carry none; the
  // removal changes nothing they run. On this Mac, Node 26, at a load average
  // near 3, each case takes at most 132 ms without coverage and 364 ms with
  // `--coverage`.
  it('hands every frame of the round the offset the shadow round steered to, on the steps that ran', async () => {
    const ride = await withRound();
    // One more than were rendered: the first frame is the one the view is prepared with.
    expect(ride.steered.size).toBe(ride.drawn.length + 1);
    expect(ride.steered.size).toBeGreaterThan(100);
    for (const [index, offset] of ride.steered) {
      expect(offset, `frame ${String(index)}`).toBe(script.steered[index]);
    }
    // Non-vacuity: the ride was drawn in every lane, and part-way between them.
    const drawnAt = new Set(ride.steered.values());
    for (const lane of LANE_OFFSETS_METRES) expect(drawnAt).toContain(lane);
    expect(
      [...drawnAt].some((offset) => offset !== undefined && !LANE_OFFSETS_METRES.includes(offset)),
    ).toBe(true);
  });

  it('starts the round with obstacles placed for a rider who can steer: some stand in a lane', async () => {
    const ride = await withRound();
    expect(ride.started).toHaveLength(1);
    const [started] = ride.started as DeliveryRide[];
    expect(started?.obstacles.some((obstacle) => obstacle.stands !== undefined)).toBe(true);
    // And from the racing line at the press, as the shadow round was.
    expect(started?.steer).toEqual(startSteer(lineOffsetAt(racingLine(town.profile), 0)));
  });

  it('hands no steered offset to any frame of a ride with no round', async () => {
    const ride = await without();
    expect(ride.steered.size).toBeGreaterThan(100);
    expect([...ride.steered.values()].every((each) => each === undefined)).toBe(true);
  });

  it('takes no lane press while the ride is paused, and the next one once it rides again', async () => {
    stubSeed(script.seed);
    mounted = await mount(
      <GameView
        port={port()}
        renderer={() => Promise.resolve(capturingRenderer([]))}
        now={() => nowMs}
        delivery
      />,
    );
    await settle();
    await clickThrough(buttonStarting('Ride '));
    for (let index = 0; index < 20; index += 1) await pump();
    const before = steeredInputs.at(-1);
    expect(before).toBeDefined();
    await clickThrough(buttonStarting('Pause'));
    await pressSteer('lane-left');
    await pressSteer('lane-left');
    await clickThrough(buttonStarting('Resume'));
    const resumed = steeredInputs.length;
    for (let index = 0; index < 30; index += 1) await pump();
    // Every frame after the pause was drawn where the rider was before it.
    expect(steeredInputs.length - resumed).toBeGreaterThan(10);
    expect(steeredInputs.slice(resumed).every((each) => each === before)).toBe(true);
    // The control: the same key, riding, steers.
    await pressSteer('lane-left');
    for (let index = 0; index < 5; index += 1) await pump();
    expect(steeredInputs.at(-1)).toBeLessThan(before as number);
  });

  it('draws a lane change swaying toward the move, and still again once the rider is in the lane (#2456)', async () => {
    stubSeed(script.seed);
    mounted = await mount(
      <GameView
        port={port()}
        renderer={() => Promise.resolve(capturingRenderer([]))}
        now={() => nowMs}
        delivery
      />,
    );
    await settle();
    await clickThrough(buttonStarting('Ride '));
    for (let index = 0; index < 20; index += 1) await pump();
    // In a lane, nothing sways.
    expect(swayInputs.at(-1)).toBe(0);
    const before = steeredInputs.at(-1) as number;
    // Toward the middle, from whichever lane the round started in.
    const intent: SteerIntent = before > 0 ? 'lane-left' : 'lane-right';
    const side = intent === 'lane-left' ? -1 : 1;
    await pressSteer(intent);
    const pressed = swayInputs.length;
    // A 60 Hz screen, a second of it: the move, and the sway settling after it.
    for (let index = 0; index < 60; index += 1) await pump(1000 / 60);
    const swayed = swayInputs.slice(pressed).map((each) => (each ?? Number.NaN) * side);
    expect(Math.max(...swayed)).toBeGreaterThan(1);
    expect(Math.min(...swayed)).toBeGreaterThanOrEqual(0);
    expect(swayInputs.at(-1)).toBe(0);
    expect(steeredInputs.at(-1)).toBe(LANE_OFFSETS_METRES[1]);
    // #2494: the bars turned into the move and back out of it, then straight.
    const steers = steerOutputs.slice(pressed).map((each) => (each ?? 0) * side);
    expect(Math.max(...steers)).toBeGreaterThan(0.1);
    expect(Math.min(...steers)).toBeLessThan(-0.1);
    // Into the move first: the first turn of the bars after the press has the
    // move's own sign, not the opposite (the max and min above are symmetric).
    const first = steers.find((each) => Math.abs(each) > 0.1);
    expect(first).toBeGreaterThan(0);
    expect(steerOutputs.at(-1)).toBeUndefined();
  });
});

/**
 * A gamepad inside a game ride — #1821, read through the ride a rider rides:
 * the real `GameView` hands the HUD its throw and steer ports, the HUD's
 * `GamepadIntents` polls `navigator.getGamepads()` on the same animation
 * frames as the ride, and what is read back is where each drawn frame put the
 * rider and which parcels it drew in the air. `hud/HudPanel.gamepad.test.tsx`
 * holds the HUD to stand-in ports; this holds the ports to the round.
 */
describe('a gamepad inside a game ride — #1821', () => {
  /** What `navigator.getGamepads()` lists now. */
  let pads: (PadSnapshot | null)[] = [];

  beforeEach(() => {
    pads = [];
    Object.defineProperty(window.navigator, 'getGamepads', {
      configurable: true,
      value: () => pads,
    });
  });

  afterEach(() => {
    Reflect.deleteProperty(window.navigator, 'getGamepads');
  });

  /** A pad in the W3C standard mapping, holding `down` by button index. */
  function standardPad(down: readonly number[], connected = true): PadSnapshot {
    return {
      connected,
      mapping: 'standard',
      axes: [0, 0, 0, 0],
      buttons: Array.from({ length: 17 }, (_, index) => ({ pressed: down.includes(index) })),
    };
  }

  async function padEvent(type: 'gamepadconnected' | 'gamepaddisconnected'): Promise<void> {
    await act(async () => {
      window.dispatchEvent(new Event(type));
      await Promise.resolve();
    });
  }

  async function frames(count: number): Promise<void> {
    for (let index = 0; index < count; index += 1) await pump();
  }

  /** Mount the game with a round on, press Ride, and ride 20 frames with no pad. */
  async function rideARound(drawn: SceneFrame[]): Promise<void> {
    stubSeed(script.seed);
    mounted = await mount(
      <GameView
        port={port()}
        renderer={() => Promise.resolve(capturingRenderer(drawn))}
        now={() => nowMs}
        delivery
      />,
    );
    await settle();
    await clickThrough(buttonStarting('Ride '));
    await frames(20);
  }

  /** The most parcels any of `drawn` showed in the air. */
  const mostInTheAir = (drawn: readonly SceneFrame[]): number =>
    Math.max(0, ...drawn.map((frame) => frame.delivery?.parcels.length ?? 0));

  it('changes lane once for a d-pad held over many frames, and again for the next press', async () => {
    await rideARound([]);
    const start = startSteer(lineOffsetAt(racingLine(town.profile), 0));
    // Fixture: a lane with two more beside it, so a second press has somewhere to go.
    expect(start.lane === 0 || start.lane === LANE_OFFSETS_METRES.length - 1).toBe(true);
    const toward = start.lane === 0 ? 1 : -1;
    const button = toward < 0 ? 14 : 15;
    const laneAt = (steps: number): number =>
      LANE_OFFSETS_METRES[start.lane + toward * steps] as number;
    expect(steeredInputs.at(-1)).toBe(laneAt(0));

    // Held across 15 frames, 3 s — seven lane changes' worth: one lane.
    pads = [standardPad([button])];
    await padEvent('gamepadconnected');
    await frames(15);
    expect(steeredInputs.at(-1)).toBe(laneAt(1));

    // Let go, then pressed again: the next lane.
    pads = [standardPad([])];
    await frames(3);
    expect(steeredInputs.at(-1)).toBe(laneAt(1));
    pads = [standardPad([button])];
    await frames(10);
    expect(steeredInputs.at(-1)).toBe(laneAt(2));
  });

  it('throws one parcel for a face button held over many frames, and another for the next press', async () => {
    const drawn: SceneFrame[] = [];
    await rideARound(drawn);
    expect(mostInTheAir(drawn)).toBe(0);

    // X, held 1 s: past the throw's 0.5 s cooldown, inside a parcel's 1.2 s
    // flight, so a second throw from the same press would be two in the air.
    pads = [standardPad([2])];
    await padEvent('gamepadconnected');
    const held = drawn.length;
    await frames(5);
    expect(mostInTheAir(drawn.slice(held))).toBe(1);

    // Let go until it has landed, then pressed again: a parcel in the air again.
    pads = [standardPad([])];
    await frames(10);
    expect(drawn.at(-1)?.delivery?.parcels).toHaveLength(0);
    pads = [standardPad([2])];
    await frames(2);
    expect(drawn.at(-1)?.delivery?.parcels).toHaveLength(1);
  });

  it('asks nothing of the round once its pad goes, and the round goes on: its keys still throw', async () => {
    const drawn: SceneFrame[] = [];
    await rideARound(drawn);
    pads = [standardPad([])];
    await padEvent('gamepadconnected');
    await frames(2);

    // The pad goes mid-round: first listed as no longer connected, its X still
    // reading down, then not listed at all.
    pads = [standardPad([2], false)];
    await padEvent('gamepaddisconnected');
    const gone = drawn.length;
    await frames(5);
    pads = [null];
    await frames(10);
    expect(drawn.length - gone).toBe(15);
    expect(mostInTheAir(drawn.slice(gone))).toBe(0);

    // The round went on: the key throws, as it did before any pad.
    await pressThrow('left');
    await frames(2);
    expect(drawn.at(-1)?.delivery?.parcels).toHaveLength(1);
  });
});

/**
 * A steering controller inside a game ride — #1827, read through the ride a
 * rider rides: the simulated controller (#1823) paired by the real Web
 * Bluetooth client (#1824) and held by the Devices screen's controller
 * (#1826), handed to the real `GameView` as its controller port, and its
 * scripted presses, angles and throws read back off the drawn frames. The
 * simulated controller's clock is advanced by hand between frames.
 */
describe('a steering controller inside a game ride — #1827', () => {
  // #2528: the cases here that carried a 16 s per-case limit carry none; the
  // removal changes nothing they run. On this Mac, Node 26, at a load average
  // near 3, each case takes at most 657 ms without coverage and 1 087 ms with
  // `--coverage`.
  /** The simulated controller, playing `steps`, paired; and its clock. */
  async function paired(steps: readonly ControllerStep[]) {
    const rig = openSimulatedController({ spec: steeringController({ script: steps }) });
    const steering = createSteeringController(
      createOpenBikeControlClient({
        bluetooth: bluetoothOverSimulatedController(rig.gatt),
        buttons: STEERING_CONTROLLER_BUTTONS,
      }),
    );
    await steering.pair();
    expect(steering.state.kind).toBe('connected');
    return { ...rig, steering };
  }

  async function frames(count: number): Promise<void> {
    for (let index = 0; index < count; index += 1) await pump();
  }

  /** Mount the game with a round on and `controller`, press Ride, and ride 20 frames. */
  async function rideARound(drawn: SceneFrame[], controller: ControllerPort): Promise<void> {
    stubSeed(script.seed);
    mounted = await mount(
      <GameView
        port={port()}
        renderer={() => Promise.resolve(capturingRenderer(drawn))}
        now={() => nowMs}
        delivery
        controller={controller}
      />,
    );
    await settle();
    await clickThrough(buttonStarting('Ride '));
    await frames(20);
  }

  /** The lane the round starts in, and the way two more lanes lie from it. */
  function startLane(): { readonly lane: number; readonly toward: 1 | -1 } {
    const start = startSteer(lineOffsetAt(racingLine(town.profile), 0));
    expect(start.lane === 0 || start.lane === LANE_OFFSETS_METRES.length - 1).toBe(true);
    return { lane: start.lane, toward: start.lane === 0 ? 1 : -1 };
  }

  const at = (second: number) => seconds(second);

  it('moves one lane for each steer press, and none for a release', async () => {
    const { lane, toward } = startLane();
    const button = toward < 0 ? 0x18 : 0x19;
    const rig = await paired([
      { at: at(1), kind: 'changes', changes: [{ kind: 'press', button }] },
      { at: at(2), kind: 'changes', changes: [{ kind: 'release', button }] },
      { at: at(3), kind: 'changes', changes: [{ kind: 'press', button }] },
    ]);
    await rideARound([], rig.steering);
    expect(steeredInputs.at(-1)).toBe(LANE_OFFSETS_METRES[lane]);
    rig.bench.advance(seconds(1));
    await frames(10);
    expect(steeredInputs.at(-1)).toBe(LANE_OFFSETS_METRES[lane + toward]);
    rig.bench.advance(seconds(1));
    await frames(10);
    expect(steeredInputs.at(-1)).toBe(LANE_OFFSETS_METRES[lane + toward]);
    rig.bench.advance(seconds(1));
    await frames(10);
    expect(steeredInputs.at(-1)).toBe(LANE_OFFSETS_METRES[lane + 2 * toward]);
  });

  it('steers to the lane the bars point at, at the angle’s extremes and straight ahead', async () => {
    const { lane, toward } = startLane();
    // Full lock away from the start lane, then straight ahead, then full lock back.
    const rig = await paired([
      { at: at(1), kind: 'changes', changes: [{ kind: 'angle', degrees: 63 * toward }] },
      { at: at(2), kind: 'changes', changes: [{ kind: 'angle', degrees: 0 }] },
      { at: at(3), kind: 'changes', changes: [{ kind: 'angle', degrees: -63 * toward }] },
    ]);
    await rideARound([], rig.steering);
    rig.bench.advance(seconds(1));
    await frames(10);
    expect(steeredInputs.at(-1)).toBe(LANE_OFFSETS_METRES[lane + 2 * toward]);
    rig.bench.advance(seconds(1));
    await frames(10);
    expect(steeredInputs.at(-1)).toBe(LANE_OFFSETS_METRES[1]);
    rig.bench.advance(seconds(1));
    await frames(10);
    expect(steeredInputs.at(-1)).toBe(LANE_OFFSETS_METRES[lane]);
    // Never past the outer lanes, so never past the line's limit.
    for (const offset of steeredInputs) {
      if (offset !== undefined) expect(Math.abs(offset)).toBeLessThanOrEqual(LINE_LIMIT_METRES);
    }
  });

  it('moves the rider by the angle alone when a steer is sent beside it', async () => {
    const { lane, toward } = startLane();
    // A steer press back toward the start, with the bars at full lock the other way.
    const button = toward < 0 ? 0x19 : 0x18;
    const rig = await paired([
      {
        at: at(1),
        kind: 'changes',
        changes: [
          { kind: 'press', button },
          { kind: 'angle', degrees: 63 * toward },
        ],
      },
      { at: at(2), kind: 'changes', changes: [{ kind: 'press', button }] },
    ]);
    await rideARound([], rig.steering);
    rig.bench.advance(seconds(2));
    await frames(15);
    expect(steeredInputs.at(-1)).toBe(LANE_OFFSETS_METRES[lane + 2 * toward]);
  });

  it('throws from Power-up 1 and Power-up 2, once a press', async () => {
    const drawn: SceneFrame[] = [];
    const rig = await paired([
      { at: at(1), kind: 'changes', changes: [{ kind: 'press', button: 0x50 }] },
      { at: at(4), kind: 'changes', changes: [{ kind: 'press', button: 0x51 }] },
    ]);
    await rideARound(drawn, rig.steering);
    expect(drawn.every((frame) => frame.delivery?.parcels.length === 0)).toBe(true);
    rig.bench.advance(seconds(1));
    await frames(2);
    expect(drawn.at(-1)?.delivery?.parcels).toHaveLength(1);
    await frames(10);
    expect(drawn.at(-1)?.delivery?.parcels).toHaveLength(0);
    rig.bench.advance(seconds(3));
    await frames(2);
    expect(drawn.at(-1)?.delivery?.parcels).toHaveLength(1);
  });

  it('sends the trainer the same writes as the plain ride, driven by presses, angles and a malformed burst (DL5)', async () => {
    const plain = await without();
    const burst: ControllerStep[] = Array.from({ length: 40 }, () => ({
      at: at(6),
      kind: 'malformed',
      shape: 'odd-length',
    }));
    const rig = await paired([
      { at: at(2), kind: 'changes', changes: [{ kind: 'press', button: 0x18 }] },
      { at: at(3), kind: 'changes', changes: [{ kind: 'angle', degrees: 40 }] },
      { at: at(4), kind: 'changes', changes: [{ kind: 'press', button: 0x50 }] },
      { at: at(5), kind: 'changes', changes: [{ kind: 'angle', degrees: -40 }] },
      ...burst,
      { at: at(7), kind: 'changes', changes: [{ kind: 'angle-unavailable' }] },
      { at: at(8), kind: 'changes', changes: [{ kind: 'press', button: 0x19 }] },
      { at: at(9), kind: 'changes', changes: [{ kind: 'press', button: 0x51 }] },
    ]);
    pending = [];
    nowMs = START_MS;
    localStorage.setItem(DELIVERY_PROGRESS_STORAGE_KEY, JSON.stringify(WEEK));
    const writes: Write[] = [];
    const steered = new Map<number, number | undefined>();
    let clocked = 0;
    await rideTheTrace({
      delivery: true,
      trainer: trainerPort(writes),
      steered,
      controller: rig.steering,
      // The controller's clock: a second every five frames, a frame being 0.2 s.
      onFrame: (index) => {
        for (; clocked < secondsBy(index); clocked += 1) rig.bench.advance(seconds(1));
        return Promise.resolve();
      },
    });
    await clickThrough(buttonStarting('End ride'));
    await clickThrough(endRideAnswer(document, 'End ride'));
    // Non-vacuity: the whole script played, its burst included, and the
    // controller moved the rider off the shadow's lanes.
    expect(rig.controller.sent()).toHaveLength(47);
    expect([...steered].some(([index, offset]) => offset !== script.steered[index])).toBe(true);
    expect(plain.writes.length).toBeGreaterThan(20);
    expect(writes).toStrictEqual(plain.writes);
  });

  it('ignores the controller on a ride in a room, where no round runs (DL9)', async () => {
    const clock = new ManualClock();
    const room = new ScriptedRoom();
    let listening = 0;
    const handed: ControllerPort = {
      onControllerEvents: () => {
        listening += 1;
        return () => {
          listening -= 1;
        };
      },
    };
    const steered = new Map<number, number | undefined>();
    await rideTheTrace({
      delivery: true,
      frames: 40,
      steered,
      controller: handed,
      room: {
        room: roomPortOver(() => room.link(), { timers: clock, now: () => nowMs }),
        roomId: 'room-1',
      },
    });
    expect(steered.size).toBeGreaterThan(30);
    expect([...steered.values()].every((each) => each === undefined)).toBe(true);
    expect(listening).toBe(0);
  });

  it('listens to the controller on a solo round, and lets it go when the ride ends', async () => {
    let listening = 0;
    const handed: ControllerPort = {
      onControllerEvents: () => {
        listening += 1;
        return () => {
          listening -= 1;
        };
      },
    };
    await rideARound([], handed);
    expect(listening).toBe(1);
    await clickThrough(buttonStarting('End ride'));
    await clickThrough(endRideAnswer(document, 'End ride'));
    expect(listening).toBe(0);
  });
});

/** The ride's stored channels, read back from the store on a fresh connection. */
interface Recorded {
  readonly power: readonly (number | undefined)[];
  readonly cadence: readonly (number | undefined)[];
  readonly heartRate: readonly (number | undefined)[];
  /** The speed channel, which the distance is the sum of. */
  readonly speed: readonly (number | undefined)[];
  readonly distance: number;
  readonly movingSeconds: number;
}

describe('the recorded ride is unchanged by a Delivery round — #1816', () => {
  /** The scripted ride, recorded by the real ride controller against the #44 simulator, and saved. */
  async function recordedRide(delivery: boolean): Promise<{
    readonly recorded: Recorded;
    readonly houses: string | undefined;
    /** Every field name of the stored activity and its streams. */
    readonly names: readonly string[];
    /** How many distinct steered offsets the ride's frames were handed. */
    readonly steered: number;
    /** #3021: how many frames the drawn rider was held still for at a crash. */
    readonly stopped: number;
  }> {
    pending = [];
    nowMs = START_MS;
    const harness = createStoreHarness();
    await seedAthletes(harness);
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
      newSessionId: () => recordingSessionId('ride-1'),
      now: () => bench.now,
      openTrainer: simulatedOpenTrainer(bench, { written: [], refuseControl: false }),
      rideSave: {
        newActivityId: () => activityId('the-ride'),
        newLapId: () => lapId(`lap-${String((laps += 1))}`),
        timeZone: 'Europe/London',
        store: {
          putFinishedRide: (ride) => harness.write(async (store) => store.putFinishedRide(ride)),
        },
      },
    });
    await controller.pair('trainer');
    await controller.start();
    const steered = new Map<number, number | undefined>();
    const drawnAlong = new Map<number, number | undefined>();
    // #5187: what is read below is what the frames were asked for, and the store.
    framesUnread.on = true;
    let ticked = 0;
    await rideTheTrace({
      delivery,
      steered,
      drawnAlong,
      trainer: gameTrainerPortOver(controller),
      // The bench keeps whole seconds; five of the game's frames are one.
      onFrame: async (index) => {
        for (; ticked < secondsBy(index); ticked += 1) {
          await act(async () => {
            bench.advance(seconds(1));
            await controller.tick(bench.now);
          });
        }
      },
    });
    const houses = field('Houses')?.detail;
    await act(async () => {
      controller.armStop();
      await controller.confirmStop();
    });
    for (let index = 0; index < 10; index += 1) await settle();
    expect(controller.getSnapshot().saveState).toBe('saved');
    const [activity, streams] = await harness.read(async (store) => [
      await store.getActivity(ATHLETE_A, activityId('the-ride')),
      await store.getStreamSet(ATHLETE_A, activityId('the-ride')),
    ]);
    controller.dispose();
    await harness.destroy();
    mounted?.unmount();
    mounted = undefined;
    if (activity === undefined || streams === undefined) throw new Error('the ride was not saved');
    const { channels } = streams;
    // Every field name the store gave back, at any depth: what a stored ride carries.
    const names: string[] = [];
    const walk = (value: unknown): void => {
      if (value === null || typeof value !== 'object' || ArrayBuffer.isView(value)) return;
      if (Array.isArray(value)) {
        for (const each of value) walk(each);
        return;
      }
      for (const [name, inner] of Object.entries(value)) {
        names.push(name);
        walk(inner);
      }
    };
    walk(activity);
    walk(streams);
    return {
      names,
      steered: new Set(steered.values()).size,
      stopped: stopFrames(drawnAlong).length,
      recorded: {
        power: [...(channels.power ?? [])],
        cadence: [...(channels.cadence ?? [])],
        heartRate: [...(channels.heartRate ?? [])],
        speed: [...(channels.speed ?? [])],
        distance: activity.distance,
        movingSeconds: activity.movingTime,
      },
      houses,
    };
  }

  // #2528, #1688's ruling: cheaper, never a longer limit. The two recorded
  // rides were one case: 5 393 ms under coverage on the nightly runner, and on
  // this Mac, Node 26, 982 ms without coverage and 2 523 ms with it; now
  // 569–590 ms and 430–434 ms without, 1 426–1 597 ms and 1 141–1 198 ms with
  // `--coverage`, at a load average near 3. Each
  // ride is now its own case's, shared as `withRound` and `without` are, so
  // each case pays for one ride and asserts the same: the plain ride's
  // non-vacuity in the first, the comparison in the second. A filtered run of
  // the second alone rides both.
  const plainRecorded = sharedRide(() => recordedRide(false));
  const roundRecorded = sharedRide(() => recordedRide(true));

  it('records the plain ride: power, distance and moving time, and no round', async () => {
    const without = await plainRecorded();
    // Non-vacuity: a ride was recorded, with power and distance in it.
    expect(without.recorded.power.length).toBeGreaterThan(20);
    expect(without.recorded.distance).toBeGreaterThan(0);
    expect(without.recorded.movingSeconds).toBeGreaterThan(20);
    expect(without.houses).toBeUndefined();
  });

  it('stores the same power, cadence, heart rate, distance and moving time with the round as without it', async () => {
    const without = await plainRecorded();
    const withRound = await roundRecorded();
    // Non-vacuity: the plain ride was recorded (the case above), and this
    // one ran its round to the end while it was.
    expect(without.recorded.power.length).toBeGreaterThan(20);
    const tally = roundTally(script.ride.round);
    expect(withRound.houses).toBe(
      `${String(tally.delivered)}\u00a0delivered, ${String(tally.missed)}\u00a0missed`,
    );
    // #3021, ADR 0094 D-5.3: and a crash stopped the drawn rider on it, which
    // the stored ride, read at the odometer, does not see.
    expect(withRound.stopped).toBeGreaterThanOrEqual(STOP_FRAMES - 1);
    expect(without.stopped).toBeLessThan(3);
    expect(withRound.recorded).toStrictEqual(without.recorded);
    // #1853, not recorded: the round was steered across the road, and the
    // stored ride has no field for where across it the rider was.
    expect(withRound.steered).toBeGreaterThan(3);
    expect(withRound.names.length).toBeGreaterThan(10);
    expect(withRound.names.filter((name) => /lateral|lane|steer|across/i.test(name))).toEqual([]);
    expect([...withRound.names].sort()).toEqual([...without.names].sort());
  });
});

describe('offered in the chooser, with the short round and the no-round fallback — #1818', () => {
  // #2528: the cases here that carried a 16 s per-case limit carry none; the
  // removal changes nothing they run. On this Mac, Node 26, at a load average
  // near 3, each case takes at most 592 ms without coverage and 1 450 ms with
  // `--coverage`.
  /** A renderer for a ride that chose the realistic world, which does not load here. */
  function realisticNotLoaded(): GameRenderer {
    return {
      ...capturingRenderer([]),
      loadRealisticWorld: () =>
        Promise.resolve({ loaded: false, offline: false, detail: 'no realistic world here' }),
    };
  }

  it('fixture: the short towns have houses to pick, one fewer than the fewest and one as many', () => {
    const pickIn = (lastAlong: number, houses: number) =>
      pickRoundTargets(
        { ...deliveryTown(ROUTE.id, { lastAlong }), riderDistance: 0, houses },
        script.seed,
      );
    const two = pickIn(220, WEEK.houses);
    expect(two.targets.length).toBeGreaterThan(0);
    expect(two.targets.length).toBeLessThan(FEWEST_DELIVERY_HOUSES);
    expect(pickIn(300, 8).targets).toHaveLength(FEWEST_DELIVERY_HOUSES);
  });

  /** The chooser's switch, by its label. */
  function deliverySwitch(): HTMLInputElement | undefined {
    return queryAll<HTMLInputElement>(mounted?.container ?? document, 'input[role="switch"]').find(
      (box) => (box.closest('label')?.textContent ?? '').includes(DELIVERY_CHOICE_TEXT.label),
    );
  }

  /** The HUD's notices, as text. */
  function notices(): string {
    return mounted?.container.querySelector('.oyl-hud__notices')?.textContent ?? '';
  }

  /**
   * #4468: the frame a ride of the whole trace no case reads frame by frame is
   * ridden in, ms: a second, {@link COARSE_FRAMES} of `FRAME_MS`. The three
   * such rides here read only where the ride ends (the houses passed, what was
   * said, the week kept), and were 330 frames each, among the file's slowest
   * cases under load. The round steps in ticks whatever the frame.
   */
  const WHOLE_RIDE_FRAME_MS = COARSE_FRAMES * FRAME_MS;

  /**
   * Mount the game as a rider reaches it — no `delivery` prop — with the
   * realistic world chosen unless `world` is false, switch the round on when
   * `choose`, press *Ride* and ride `frames` frames with no throw. Returns the
   * chooser's progress line as the rider read it, before the press (#1878).
   */
  async function chooseAndRide(options: {
    readonly corridor?: WorldCorridor | undefined;
    /** The corridor's read as the port gives it, in place of `corridor`'s. */
    readonly load?: GamePort['loadWorldCorridor'];
    readonly choose: boolean;
    readonly frames: number;
    /**
     * #4468: each frame's length; the ride is the same `frames` in fewer,
     * longer ones. A case that reads only where the ride ends rides in frames
     * of a second, {@link WHOLE_RIDE_FRAME_MS}.
     */
    readonly frameMs?: number | undefined;
  }): Promise<string> {
    writeRealisticWorldChoice(localStorage, true);
    stubSeed(script.seed);
    const base = portWith('corridor' in options ? options.corridor : town.corridor);
    mounted = await mount(
      <GameView
        port={options.load === undefined ? base : { ...base, loadWorldCorridor: options.load }}
        renderer={() => Promise.resolve(realisticNotLoaded())}
        now={() => nowMs}
      />,
    );
    await settle();
    // The line the rider read in the chooser, before they pressed Ride.
    const chooserLine = document.getElementById('oyl-game-delivery-week')?.textContent ?? '';
    if (options.choose) await clickThrough(deliverySwitch());
    await clickThrough(buttonStarting('Ride '));
    const frameMs = options.frameMs ?? FRAME_MS;
    for (let index = 0; index < (options.frames * FRAME_MS) / frameMs; index += 1) {
      await pump(frameMs);
    }
    await settle();
    return chooserLine;
  }

  it('offers the round only with the realistic world chosen, the week’s progress beside it', async () => {
    // #3523: the stylised world is a stored choice since the realistic one became the default.
    writeRealisticWorldChoice(localStorage, false);
    mounted = await mount(
      <GameView port={port()} renderer={() => Promise.resolve(capturingRenderer([]))} />,
    );
    await settle();
    expect(deliverySwitch()).toBeUndefined();
    mounted.unmount();
    writeRealisticWorldChoice(localStorage, true);
    mounted = await mount(
      <GameView port={port()} renderer={() => Promise.resolve(capturingRenderer([]))} />,
    );
    await settle();
    expect(deliverySwitch()?.checked).toBe(false);
    // The week the device kept, read through the real reader.
    expect(mounted.container.textContent).toContain('Day 2 of 7 · up to 3 houses on the round');
    // #3523: and a device that stored no world at all is offered it too.
    mounted.unmount();
    localStorage.removeItem(REALISTIC_WORLD_STORAGE_KEY);
    mounted = await mount(
      <GameView port={port()} renderer={() => Promise.resolve(capturingRenderer([]))} />,
    );
    await settle();
    expect(deliverySwitch()?.checked).toBe(false);
  });

  it('starts a ride with the round on once it is chosen: its houses on the HUD', async () => {
    startedRounds.length = 0;
    await chooseAndRide({ choose: true, frames: 5 });
    expect(field('Houses')).toEqual({ value: '3', detail: '0\u00a0delivered, 0\u00a0missed' });
    // #2453: and where the first house is \u2014 its side, and the road to it, fewer
    // metres than it stood from the press now that the rider has moved off.
    const first = (startedRounds[0] as DeliveryRide | undefined)?.targets[0];
    if (first === undefined) throw new Error('the ride started no round');
    const next = field('Next house');
    expect(next?.detail).toBe(first.side === 1 ? 'on the right' : 'on the left');
    expect(Number(next?.value)).toBeGreaterThan(0);
    expect(Number(next?.value)).toBeLessThanOrEqual(Math.round(first.distance));
    expect(field('Score')?.detail).toBe(`Day ${String(WEEK.day)} of 7`);
    expect(mounted?.container.querySelector('[aria-label="Throw a parcel"]')).not.toBeNull();
    for (const text of [TOO_FEW_HOUSES_TEXT, HOUSES_NOT_READY_TEXT]) {
      expect(notices()).not.toContain(text);
    }
  });

  it('counts the next house down to its throw point, then says “Throw now” on its side — #2513', async () => {
    startedRounds.length = 0;
    steppedAlong.length = 0;
    await chooseAndRide({ choose: true, frames: 1 });
    const first = (startedRounds[0] as DeliveryRide | undefined)?.targets[0];
    if (first === undefined) throw new Error('the ride started no round');
    const side = first.side === 1 ? 'on the right' : 'on the left';
    // Where the first house's window opens: the throw point the HUD counts to.
    const opens = first.distance - THROW_WINDOW_BEFORE_METRES;
    const seen: { readonly along: number; readonly value: string; readonly detail: string }[] = [];
    for (let frame = 0; frame < THROW_NOW_FRAMES; frame += 1) {
      const next = field('Next house');
      const along = steppedAlong.at(-1);
      if (next !== undefined && along !== undefined) seen.push({ along, ...next });
      if (next?.value === NEXT_HOUSE_TEXT.throwNow) break;
      await pump();
    }
    const counted = seen.filter((each) => each.value !== NEXT_HOUSE_TEXT.throwNow);
    const throwNow = seen.at(-1);
    // Not vacuous: it counted down on the way, and reached the window.
    expect(counted.length).toBeGreaterThan(1);
    expect(throwNow?.value).toBe(NEXT_HOUSE_TEXT.throwNow);
    // Every count was short of the window, to the throw point, never to the house.
    for (const each of counted) {
      expect(each.along).toBeLessThan(opens);
      expect(each.detail).toBe(side);
      expect(Number(each.value)).toBe(Math.round(opens - each.along));
    }
    // "Throw now," on the house's side, once the rider is inside its window, and the house still ahead.
    expect(throwNow?.along).toBeGreaterThanOrEqual(opens);
    expect(throwNow?.along).toBeLessThan(first.distance);
    expect(throwNow?.detail).toBe(side);
  });

  it('starts an ordinary ride, saying nothing of Delivery, when it is not chosen', async () => {
    await chooseAndRide({ choose: false, frames: 5 });
    expect(field('Houses')).toBeUndefined();
    expect(mounted?.container.querySelector('[aria-label="Throw a parcel"]')).toBeNull();
    for (const text of [TOO_FEW_HOUSES_TEXT, HOUSES_NOT_READY_TEXT]) {
      expect(notices()).not.toContain(text);
      expect(said).not.toContain(text);
    }
  });

  it('rides a shorter round on a route with fewer houses than the day’s, and keeps the day’s count', async () => {
    // A week of eight, and a route with three houses in reach: a round of three.
    const eight: WeekProgress = { day: 2, houses: 8, score: 4 };
    localStorage.setItem(DELIVERY_PROGRESS_STORAGE_KEY, JSON.stringify(eight));
    await chooseAndRide({
      corridor: deliveryTown(ROUTE.id, { lastAlong: 300 }).corridor,
      choose: true,
      frames: FRAMES,
      frameMs: WHOLE_RIDE_FRAME_MS,
    });
    for (const text of [TOO_FEW_HOUSES_TEXT, HOUSES_NOT_READY_TEXT]) {
      expect(said).not.toContain(text);
    }
    // Every house passed with no throw, so each of the three missed, as the HUD says.
    expect(field('Houses')).toEqual({ value: '0', detail: '0\u00a0delivered, 3\u00a0missed' });
    await clickThrough(buttonStarting('End ride'));
    await clickThrough(endRideAnswer(document, 'End ride'));
    // Tomorrow: the day's eight less the three missed, not the round's three less three,
    // which would have left none and ended the week. Read back by the real reader.
    expect(readDeliveryProgress(localStorage)).toEqual({ day: 3, houses: 5, score: 4 });
  });

  it.each([
    // #1878: three houses in reach of a week of eight, so the HUD shows 3.
    { cause: 'a route with fewer houses than the day’s', lastAlong: 300, houses: 8 },
    // A route that holds the day's whole round: the line and the HUD give one number.
    { cause: 'a route that holds the day’s whole round', lastAlong: undefined, houses: 3 },
  ])(
    'the chooser’s line and the HUD’s Houses agree, or the line says the round may be shorter: $cause',
    async ({ lastAlong, houses }) => {
      localStorage.setItem(
        DELIVERY_PROGRESS_STORAGE_KEY,
        JSON.stringify({ day: 2, houses, score: 4 } satisfies WeekProgress),
      );
      const line = await chooseAndRide({
        corridor: deliveryTown(ROUTE.id, lastAlong === undefined ? {} : { lastAlong }).corridor,
        choose: true,
        frames: 5,
      });
      const hud = field('Houses')?.value;
      expect(hud).toBe('3');
      // The line states a count: read it back, as a rider does, from the words.
      const stated = /(\d+) houses? on the round/.exec(line)?.[1];
      expect(stated).toBe(String(houses));
      // The HUD never shows more than the line allows ...
      expect(Number(hud)).toBeLessThanOrEqual(Number(stated));
      // ... and where it shows fewer, the line has said the round may be shorter.
      if (Number(hud) !== Number(stated)) expect(line).toContain('up to');
    },
  );

  describe('the course count is abandoned (#2294)', () => {
    /** A read that never answers, keeping each call's signal. */
    function hangingReads(): {
      readonly signals: AbortSignal[];
      readonly load: GamePort['loadWorldCorridor'];
    } {
      const signals: AbortSignal[] = [];
      return {
        signals,
        load: (_route, signal) => {
          signals.push(signal);
          return new Promise<CorridorState>(() => undefined);
        },
      };
    }

    async function mountChoosing(load: GamePort['loadWorldCorridor']): Promise<void> {
      writeRealisticWorldChoice(localStorage, true);
      mounted = await mount(
        <GameView
          port={{ ...portWith(town.corridor), loadWorldCorridor: load }}
          renderer={() => Promise.resolve(realisticNotLoaded())}
          now={() => nowMs}
        />,
      );
      await settle();
    }

    it('abandons the walk when the round is switched off', async () => {
      const reads = hangingReads();
      await mountChoosing(reads.load);
      const before = reads.signals.length;
      await clickThrough(deliverySwitch());
      const walk = reads.signals.slice(before);
      expect(walk.some((signal) => !signal.aborted)).toBe(true);
      await clickThrough(deliverySwitch());
      expect(walk.every((signal) => signal.aborted)).toBe(true);
    });

    it('abandons the walk when a ride starts', async () => {
      const reads = hangingReads();
      await mountChoosing(reads.load);
      const chosen = reads.signals.slice();
      await clickThrough(deliverySwitch());
      const walk = reads.signals.slice(chosen.length);
      expect(walk.some((signal) => !signal.aborted)).toBe(true);
      await clickThrough(buttonStarting('Ride '));
      expect(walk.every((signal) => signal.aborted)).toBe(true);
      // #4408, ADR 0116 D-3: the ridden route's own read is the ride's now.
      expect(chosen.map((signal) => signal.aborted)).toEqual([false]);
    });
  });

  /** A corridor read that has told the chooser `state` and goes no further. */
  const stopsAt =
    (state: CorridorState): GamePort['loadWorldCorridor'] =>
    (_route, _signal, shown) => {
      shown?.(state);
      return new Promise<CorridorState>(() => undefined);
    };

  it.each([
    // Houses for the first 220 m only: two to pick, fewer than FEWEST_DELIVERY_HOUSES.
    // Ridden past them, so a round would have missed them and moved the week.
    {
      cause: 'two houses in reach, fewer than the fewest',
      corridor: deliveryTown(ROUTE.id, { lastAlong: 220 }).corridor,
      frames: FRAMES,
      frameMs: WHOLE_RIDE_FRAME_MS,
      text: TOO_FEW_HOUSES_TEXT,
    },
    // #1856: every front step past a parcel's reach, so the pick finds none.
    {
      cause: 'no house in reach',
      corridor: deliveryTown(ROUTE.id, { lateral: 30 }).corridor,
      frames: 20,
      text: TOO_FEW_HOUSES_TEXT,
    },
    // No houses read at all, so none counted: never "too few".
    {
      cause: 'no corridor to read',
      corridor: undefined,
      frames: 20,
      text: HOUSES_NOT_READY_TEXT,
    },
    {
      cause: 'the map still being read at the press',
      load: stopsAt({ kind: 'reading', done: 1, of: 4 }),
      frames: 20,
      text: HOUSES_NOT_READY_TEXT,
    },
    {
      cause: 'the device offline',
      load: stopsAt({ kind: 'unavailable', why: 'offline' }),
      frames: 20,
      text: HOUSES_NOT_READY_TEXT,
    },
    {
      cause: 'the map tiles off',
      load: stopsAt({ kind: 'off', why: 'map-tiles-off' }),
      frames: 20,
      text: HOUSES_NOT_READY_TEXT,
    },
    {
      cause: 'a read the map refused',
      load: () => Promise.resolve<CorridorState>({ kind: 'unavailable', why: 'refused' }),
      frames: 20,
      text: HOUSES_NOT_READY_TEXT,
    },
  ])(
    'says so in words with $cause, rides an ordinary ride, and keeps the week',
    async ({ frames, text, ...source }) => {
      await chooseAndRide({ ...source, choose: true, frames });
      // An ordinary ride: no field, no throw control.
      expect(field('Houses')).toBeUndefined();
      expect(mounted?.container.querySelector('[aria-label="Throw a parcel"]')).toBeNull();
      // Told in words: on the HUD's notices only while it stands, and said once through the region.
      if (frames <= 20) expect(notices()).toContain(text);
      expect(said.filter((each) => each === text)).toHaveLength(1);
      // And never the other cause's sentence.
      const other = text === TOO_FEW_HOUSES_TEXT ? HOUSES_NOT_READY_TEXT : TOO_FEW_HOUSES_TEXT;
      expect(notices()).not.toContain(other);
      expect(said).not.toContain(other);
      await clickThrough(buttonStarting('End ride'));
      await clickThrough(endRideAnswer(document, 'End ride'));
      // The week as it was, read back from the device by the real reader.
      expect(readDeliveryProgress(localStorage)).toEqual(WEEK);
    },
  );

  it('takes the notice down once it has stood its time', async () => {
    await chooseAndRide({ corridor: undefined, choose: true, frames: 20 });
    expect(notices()).toContain(HOUSES_NOT_READY_TEXT);
    // 15 s of ride, at four steps a frame: 75 frames, and a few over.
    for (let index = 0; index < 80; index += 1) await pump();
    await settle();
    expect(notices()).not.toContain(HOUSES_NOT_READY_TEXT);
  });

  it('carries the assist setting into the ride: a round of misses keeps its count (#1813)', async () => {
    const assist: DeliveryAssist = { widerWindows: false, obstacles: 'none', noFail: true };
    localStorage.setItem(DELIVERY_ASSIST_STORAGE_KEY, JSON.stringify(assist));
    await chooseAndRide({ choose: true, frames: FRAMES, frameMs: WHOLE_RIDE_FRAME_MS });
    // Every house passed with no throw, so every one missed, as the HUD says.
    expect(field('Houses')).toEqual({
      value: '0',
      detail: `0\u00a0delivered, ${String(WEEK.houses)}\u00a0missed`,
    });
    await clickThrough(buttonStarting('End ride'));
    await clickThrough(endRideAnswer(document, 'End ride'));
    // No fail: tomorrow's round keeps all three houses. Without the assist,
    // three misses of three would leave none, and end the week.
    expect(readDeliveryProgress(localStorage)).toEqual({
      day: WEEK.day + 1,
      houses: WEEK.houses,
      score: WEEK.score,
    });
  });
});

describe('the course picker: which saved routes can hold a round — #2294', () => {
  // #2528: the cases here that carried a 16 s per-case limit carry none; the
  // removal changes nothing they run. On this Mac, Node 26, at a load average
  // near 3, each case takes at most 163 ms without coverage and 301 ms with
  // `--coverage`.
  /** A renderer for a ride that chose the realistic world, which does not load here. */
  function realisticNotLoaded(): GameRenderer {
    return {
      ...capturingRenderer([]),
      loadRealisticWorld: () =>
        Promise.resolve({ loaded: false, offline: false, detail: 'no realistic world here' }),
    };
  }

  /** Two more saved routes beside {@link ROUTE}: one with two houses in reach, one with the tiles off. */
  const short = deliveryTown('short-town', { lastAlong: 220 });
  const SHORT: RidableRoute = {
    id: 'short-town',
    name: 'Short town',
    profile: short.profile,
    attempts: 0,
  };
  const UNREAD: RidableRoute = {
    id: 'tiles-off-town',
    name: 'Tiles-off town',
    profile: deliveryTown('tiles-off-town').profile,
    attempts: 0,
  };

  const CORRIDORS: ReadonlyMap<string, CorridorState> = new Map<string, CorridorState>([
    [ROUTE.id, { kind: 'ready', corridor: town.corridor }],
    [SHORT.id, { kind: 'ready', corridor: short.corridor }],
    [UNREAD.id, { kind: 'off', why: 'map-tiles-off' }],
  ]);

  /** The game's port over the three routes, each read through its own corridor. */
  function threeRoutes(asked: string[]): GamePort {
    return {
      ...portWith(undefined),
      listRoutes: () => Promise.resolve([ROUTE, SHORT, UNREAD]),
      loadWorldCorridor: (route) => {
        asked.push(route.id);
        return Promise.resolve(
          CORRIDORS.get(route.id) ?? { kind: 'unavailable', why: 'outside-coverage' },
        );
      },
    };
  }

  /** The chooser's switch, by its label. */
  function deliverySwitch(): HTMLInputElement | undefined {
    return queryAll<HTMLInputElement>(mounted?.container ?? document, 'input[role="switch"]').find(
      (box) => (box.closest('label')?.textContent ?? '').includes(DELIVERY_CHOICE_TEXT.label),
    );
  }

  interface Card {
    /** What the card's radio is described by after its facts, read as a screen reader reads it. */
    readonly course: string | undefined;
    readonly greyed: boolean;
    readonly radio: HTMLInputElement;
  }

  /** Each route card, by its route's name. */
  function cards(): Map<string, Card> {
    const found = new Map<string, Card>();
    for (const card of queryAll<HTMLElement>(
      mounted?.container ?? document,
      '.oyl-chooser__card',
    )) {
      const radio = card.querySelector<HTMLInputElement>('input[type="radio"]');
      if (radio === null) continue;
      const described = (radio.getAttribute('aria-describedby') ?? '')
        .split(' ')
        .map((id) => document.getElementById(id)?.textContent ?? '');
      found.set(card.querySelector('label')?.textContent ?? '', {
        course: described[1],
        greyed: card.classList.contains('oyl-chooser__card--no-round'),
        radio,
      });
    }
    return found;
  }

  function courseLines(): (string | undefined)[] {
    return [...cards().values()].map((card) => card.course);
  }

  /** The summary over the cards, as it is announced. */
  function summary(): string {
    return (
      mounted?.container.querySelector('.oyl-chooser__courses [role="status"]')?.textContent ?? ''
    );
  }

  /** Settle until every card is counted; the expectations say so if it never is. */
  async function counted(): Promise<void> {
    for (let turn = 0; turn < 20 && summary() === ''; turn += 1) await settle();
  }

  async function mountThree(asked: string[] = []): Promise<void> {
    writeRealisticWorldChoice(localStorage, true);
    stubSeed(script.seed);
    mounted = await mount(
      <GameView
        port={threeRoutes(asked)}
        renderer={() => Promise.resolve(realisticNotLoaded())}
        now={() => nowMs}
      />,
    );
    await settle();
  }

  it('counts nothing and draws no line until the round is chosen', async () => {
    const asked: string[] = [];
    await mountThree(asked);
    // The chosen route's corridor is read for the world, as before; no other.
    expect(asked).toEqual([ROUTE.id]);
    expect(courseLines()).toEqual([undefined, undefined, undefined]);
    expect(mounted?.container.querySelector('.oyl-chooser__courses')).toBeNull();
  });

  it('lists every saved route with its houses once the round is chosen, greying with the reason those that cannot hold one', async () => {
    const asked: string[] = [];
    await mountThree(asked);
    await clickThrough(deliverySwitch());
    await counted();
    // Every saved route read through the corridor port, after the chosen one's own read.
    expect(asked.slice(1)).toEqual([ROUTE.id, SHORT.id, UNREAD.id]);
    const shown = cards();
    expect(shown.get(ROUTE.name)).toMatchObject({
      course: 'Delivery: up to 3 houses on the round',
      greyed: false,
    });
    expect(shown.get(SHORT.name)).toMatchObject({
      course: 'No Delivery round on this route: 2 mapped houses in reach, and a round needs 3',
      greyed: true,
    });
    expect(shown.get(UNREAD.name)).toMatchObject({
      course: 'No Delivery round on this route: map tiles are off in Settings',
      greyed: true,
    });
    expect(summary()).toBe('1 of your 3 routes can hold today’s Delivery round.');
    // Switched off, the lines go.
    await clickThrough(deliverySwitch());
    expect(courseLines()).toEqual([undefined, undefined, undefined]);
  });

  it('says beside the switch, before the press, that a greyed route rides an ordinary ride, and it does', async () => {
    await mountThree();
    await clickThrough(deliverySwitch());
    await counted();
    expect(document.getElementById('oyl-game-delivery-course')).toBeNull();
    await clickThrough(cards().get(SHORT.name)?.radio);
    expect(document.getElementById('oyl-game-delivery-course')?.textContent).toBe(
      'No Delivery round on this route: 2 mapped houses in reach, and a round needs 3. ' +
        'Ridden with the round on, it is an ordinary ride.',
    );
    expect(deliverySwitch()?.getAttribute('aria-describedby')?.split(' ')).toContain(
      'oyl-game-delivery-course',
    );
    await clickThrough(buttonStarting('Ride '));
    for (let index = 0; index < 20; index += 1) await pump();
    await settle();
    // What the card said is what the ride did: no round, in the HUD's own words.
    expect(field('Houses')).toBeUndefined();
    expect(said.filter((each) => each === TOO_FEW_HOUSES_TEXT)).toHaveLength(1);
  });

  it.each([
    // The day's three on a town of many: the line's count and the HUD's are one.
    { cause: 'the day’s three on a town of many', week: WEEK, line: 3 },
    // A week of eight on the same town: up to eight, and eight on the HUD.
    { cause: 'a day of eight on the same town', week: { day: 2, houses: 8, score: 4 }, line: 8 },
  ])('states the round the press then rides: $cause', async ({ week, line }) => {
    localStorage.setItem(DELIVERY_PROGRESS_STORAGE_KEY, JSON.stringify(week));
    await mountThree();
    await clickThrough(deliverySwitch());
    await counted();
    expect(cards().get(ROUTE.name)?.course).toBe(
      `Delivery: up to ${String(line)} houses on the round`,
    );
    await clickThrough(buttonStarting('Ride '));
    for (let index = 0; index < 5; index += 1) await pump();
    await settle();
    expect(field('Houses')?.value).toBe(String(line));
  });

  it('draws no line where the game has no corridor port: nothing could be counted', async () => {
    writeRealisticWorldChoice(localStorage, true);
    mounted = await mount(
      <GameView
        port={{ ...portWith(undefined), listRoutes: () => Promise.resolve([ROUTE, SHORT]) }}
        renderer={() => Promise.resolve(realisticNotLoaded())}
        now={() => nowMs}
      />,
    );
    await settle();
    await clickThrough(deliverySwitch());
    expect(deliverySwitch()?.checked).toBe(true);
    expect(courseLines()).toEqual([undefined, undefined]);
    expect(mounted.container.querySelector('.oyl-chooser__courses')).toBeNull();
  });
});

describe('a built-in level’s parked cars change nothing the trainer is sent — #2362, ADR 0065 D-11', () => {
  // #2528: the cases here that carried a 16 s or 30 s per-case limit carry
  // none. Only the first changed (its note says how); on this Mac, Node 26, at
  // a load average near 3, each case takes at most 373 ms without coverage and
  // 1 096 ms with `--coverage`.
  /** The synthetic fixture level (D-7.5): never a shipped one, as a ride draws it. */
  const LEVEL = parseLevelFile(
    JSON.parse(
      readFileSync(
        join(
          dirname(fileURLToPath(import.meta.url)),
          'delivery/levels/fixtures/fixture-level.json',
        ),
        'utf8',
      ),
    ),
    'fixture-level',
  );
  const LEVEL_PROFILE = levelRoute(LEVEL).profile;
  const LEVEL_BUILDINGS = (() => {
    const corridor = levelCorridor(LEVEL);
    const mask = landClassMask(corridor);
    const urban = urbanClassMap(corridor, mask, LEVEL_PROFILE);
    const { plans } = footprintPlans(
      corridor,
      mask,
      LEVEL_PROFILE,
      corridorOrigin(LEVEL_PROFILE),
      FOOTPRINT_MAX_VERTICES,
      urban,
    );
    return mappedBuildingsOf(plans);
  })();

  /**
   * #2364: the fixture level with moving hazards in its round as well, as a
   * level that asks for them carries them. Read through the app's reader.
   */
  const MOVING_LEVEL = parseLevelFile(
    {
      ...JSON.parse(
        readFileSync(
          join(
            dirname(fileURLToPath(import.meta.url)),
            'delivery/levels/fixtures/fixture-level.json',
          ),
          'utf8',
        ),
      ),
      round: { ...LEVEL.round, hazardsPerKilometre: { static: 1, moving: 4 } },
    },
    'fixture-level',
  );

  /** The ride's frames, as the simulation steps the scripted power trace on the level. */
  const LEVEL_FRAMES = ((): readonly ShadowFrame[] => {
    const simulation = new GameSimulation({
      profile: LEVEL_PROFILE,
      conditions: rideConditionsFor(riderMassFor(undefined).mass, DEFAULT_RIDING_POSITION),
    });
    const frames: ShadowFrame[] = [];
    for (let frame = 1; frame <= FRAMES; frame += 1) {
      const at = START_MS + frame * FRAME_MS;
      const { steps } = simulation.advanceTo(at, { power: watts(powerAt(at)), live: true });
      frames.push({
        steps,
        along: simulation.state.ride.distance,
        speed: simulation.state.ride.speed,
      });
    }
    return frames;
  })();

  /**
   * How many frames past a crash a moving-hazards case rides — #2364: 4 s,
   * two of `announce.ts` §`ANNOUNCE_WINDOW_SECONDS`' windows, for the crash
   * to be said behind anything already owed.
   */
  const CRASH_SAID_FRAMES = 20;

  /**
   * Where each moving-hazards case starts {@link crashingRide}'s scan — #2364:
   * a seed whose crash into that kind comes early in the ride (about frame 70
   * to 80 of 330 when chosen), found once by scanning the first 120 seeds, so
   * the case rides about a third of a round. It is a starting point, not an
   * answer: if a change to the round stops that seed crashing, the scan goes
   * on to the next one that does, and the case only rides longer.
   */
  const EARLY_CRASH_SEEDS: Readonly<Partial<Record<ObstacleKind, number>>> = {
    dog: 110,
    'car-pulling-out': 102,
    'oncoming-rider': 55,
    'slow-car': 1,
  };

  /** The first seed whose round on `level` the unsteered rider crashes into a `kind` on. */
  function crashingSeed(level: LevelFile, kind: ObstacleKind): number {
    return crashingRide(level, kind).seed;
  }

  /**
   * The first seed from `from` whose round on `level` the unsteered rider
   * crashes into a `kind` on, and the frame of the ride on which they first
   * do, counted as {@link LEVEL_FRAMES} counts them (#2364: so a case may ride
   * only that far).
   */
  function crashingRide(
    level: LevelFile,
    kind: ObstacleKind,
    from = 1,
  ): { readonly seed: number; readonly frame: number } {
    for (let seed = from; seed < 600; seed += 1) {
      stubSeed(seed);
      let ride = startDeliveryRide({
        buildings: LEVEL_BUILDINGS,
        profile: LEVEL_PROFILE,
        origin: corridorOrigin(LEVEL_PROFILE),
        riderDistance: 0,
        lineOffset: lineOffsetAt(racingLine(LEVEL_PROFILE), 0),
        storage: undefined,
        level: { ...level.round, lengthMetres: level.lengthMetres, id: level.id },
      });
      vi.restoreAllMocks();
      if (ride === undefined) continue;
      if (!ride.obstacles.some((obstacle) => obstacle.kind === kind)) continue;
      let crashes = 0;
      let first: number | undefined;
      for (const [at, frame] of LEVEL_FRAMES.entries()) {
        if (frame.steps === 0) continue;
        const stepped = stepDeliveryRide(ride, {
          ticks: frame.steps,
          along: frame.along,
          speed: frame.speed,
        });
        const now = stepped.ride;
        ride = now;
        crashes += stepped.crashes;
        const intoKind = now.obstacles.some(
          (obstacle, index) => obstacle.kind === kind && now.obstacleState.crashed[index] === true,
        );
        if (first === undefined && intoKind) first = at + 1;
      }
      // A crash into a `kind` itself (#2362, round 2): for a parked car, so the
      // ride below also draws the rider moved clear of it.
      const into = ride.obstacles.some(
        (obstacle, index) => obstacle.kind === kind && ride.obstacleState.crashed[index] === true,
      );
      if (crashes > 0 && into && first !== undefined) return { seed, frame: first };
    }
    throw new Error(`no seed put the unsteered rider into a ${kind}`);
  }

  /** The first seed whose level round the unsteered rider crashes into a parked car on. */
  const CRASHING_SEED = crashingSeed(LEVEL, 'parked-car');

  /** #2366: the fixture level in rain and at dusk, read through the app's reader. */
  const WET_LEVEL = parseLevelFile(
    {
      ...JSON.parse(
        readFileSync(
          join(
            dirname(fileURLToPath(import.meta.url)),
            'delivery/levels/fixtures/fixture-level.json',
          ),
          'utf8',
        ),
      ),
      round: { ...LEVEL.round, weather: 'rain', light: 'dusk' },
    },
    'fixture-level',
  );

  /**
   * #2365: the fixture level with half its houses mailboxes and half to get
   * no parcel, and no hazard, read through the app's reader.
   */
  const SKIP_LEVEL = parseLevelFile(
    {
      ...JSON.parse(
        readFileSync(
          join(
            dirname(fileURLToPath(import.meta.url)),
            'delivery/levels/fixtures/fixture-level.json',
          ),
          'utf8',
        ),
      ),
      round: {
        ...LEVEL.round,
        hazardsPerKilometre: { static: 0, moving: 0 },
        mailboxShare: 0.5,
        noDeliveryShare: 0.5,
      },
    },
    'fixture-level',
  );

  /** #1688: how many frames either side of a throw {@link frameSteps} keeps fine. */
  const FINE_AROUND = 8;

  /**
   * #2365: after which frame to press a throw at each house on `SKIP_LEVEL`
   * that must not get a parcel, under the ride's seed: the frame a shadow of
   * the ride is nearest the place a parcel lands on it from. #1688: and the
   * frames to keep fine, those within {@link FINE_AROUND} of each; the press
   * is chosen on a shadow pumped as {@link frameSteps} pumps them, since the
   * power is read once a frame.
   */
  function skipThrowScript(seed: number): {
    readonly throws: ReadonlyMap<number, ThrowSide>;
    readonly fine: ReadonlySet<number>;
  } {
    stubSeed(seed);
    const round = startDeliveryRide({
      buildings: LEVEL_BUILDINGS,
      profile: LEVEL_PROFILE,
      origin: corridorOrigin(LEVEL_PROFILE),
      riderDistance: 0,
      lineOffset: lineOffsetAt(racingLine(LEVEL_PROFILE), 0),
      storage: undefined,
      level: { ...SKIP_LEVEL.round, lengthMetres: SKIP_LEVEL.lengthMetres, id: SKIP_LEVEL.id },
    });
    vi.restoreAllMocks();
    if (round === undefined) throw new Error('the level gave no round');
    const script = (fine: ReadonlySet<number> | undefined): Map<number, ThrowSide> => {
      const simulation = new GameSimulation({
        profile: LEVEL_PROFILE,
        conditions: rideConditionsFor(riderMassFor(undefined).mass, DEFAULT_RIDING_POSITION),
      });
      // The frame each press may follow, by its index, and where the shadow is after it.
      const shadow = new Map<number, { along: number; speed: number }>();
      let index = 0;
      for (const step of frameSteps(fine)) {
        index += step;
        const at = START_MS + index * FRAME_MS;
        simulation.advanceTo(at, { power: watts(powerAt(at)), live: true });
        const frame = { along: simulation.state.ride.distance, speed: simulation.state.ride.speed };
        if (step === 1) shadow.set(index - 1, frame);
      }
      const throws = new Map<number, ThrowSide>();
      for (const house of round.throwNoDelivery) {
        const across = CARRIAGEWAY_HALF_WIDTH_METRES + house.clear;
        let best = -1;
        let bestGap = Infinity;
        shadow.forEach((frame, at) => {
          const from = house.along - frame.speed * (across / PARCEL_THROW_SPEED_METRES_PER_SECOND);
          const gap = Math.abs(frame.along - from);
          if (gap < bestGap) {
            best = at;
            bestGap = gap;
          }
        });
        if (bestGap < 2) throws.set(best, house.side);
      }
      return throws;
    };
    const fine = new Set(
      [...script(undefined).keys()].flatMap((at) =>
        Array.from({ length: 2 * FINE_AROUND + 1 }, (_, each) => at - FINE_AROUND + each),
      ),
    );
    return { throws: script(fine), fine };
  }

  /** The scripted power trace on the fixture level, opened as the Delivery picker's link opens it. */
  async function rideLevel(
    obstacles: 'normal' | 'none',
    level: LevelFile = LEVEL,
    seed = CRASHING_SEED,
    frames = FRAMES,
    /** #1688: each frame's length; the ride is the same `frames` in fewer, longer ones. */
    frameMs = FRAME_MS,
    /** #2365: a throw pressed after each of these frames, on that side; frames of FRAME_MS only. */
    throwsAt: ReadonlyMap<number, ThrowSide> = new Map(),
    fine?: ReadonlySet<number>,
    /** Every frame the ride hands the view, for a case that reads what was drawn. */
    drawn: SceneFrame[] = [],
    /** #4554: a lane key pressed after each of these frames; frames of FRAME_MS only. */
    steersAt: ReadonlyMap<number, SteerIntent> = new Map(),
  ): Promise<{
    readonly writes: readonly Write[];
    readonly offered: readonly string[];
    readonly said: readonly string[];
    readonly started: readonly unknown[];
  }> {
    pending = [];
    nowMs = START_MS;
    offered.length = 0;
    said.length = 0;
    startedRounds.length = 0;
    writeRealisticWorldChoice(localStorage, true);
    localStorage.setItem(
      DELIVERY_ASSIST_STORAGE_KEY,
      JSON.stringify({ widerWindows: false, obstacles, noFail: false } satisfies DeliveryAssist),
    );
    globalThis.location.hash = `#/game?route=${levelRouteId(LEVEL.id)}&play=delivery`;
    const writes: Write[] = [];
    const levelPort: GamePort = {
      listRoutes: () => Promise.resolve([]),
      // The listing must name the level: an unlisted one is not read (#2363).
      listDeliveryLevels: () => Promise.resolve([{ ...SHIPPED_LEVELS.list()[0]!, id: level.id }]),
      loadDeliveryLevel: (id) => Promise.resolve(id === level.id ? level : undefined),
      loadGhost: () => Promise.resolve(undefined),
      readSensors: () => ({
        rider: { power: watts(powerAt(nowMs)), live: true, paired: true },
        cadence: { value: 88, live: true, paired: true },
        heartRate: { value: 142, live: true, paired: true },
      }),
    };
    stubSeed(seed);
    mounted = await mount(
      <GameView
        port={levelPort}
        trainer={trainerPort(writes)}
        renderer={() =>
          Promise.resolve({
            ...capturingRenderer(drawn),
            loadRealisticWorld: () => Promise.resolve({ loaded: true }),
          })
        }
        now={() => nowMs}
      />,
    );
    await settle();
    await clickThrough(buttonStarting('Ride '));
    // #4709: its town is planned on the loading screen a slice a task, so
    // the loop's first frame is asked for some tasks after the press.
    await settledWhen(() => pending.length > 0, 'the ride asking for its first frame');
    // #4362: the realistic ride waits for its first frame to be prepared, at
    // the press's instant, so the scripted frames below are the ride's own.
    for (
      let held = 0;
      held < 10 && document.body.textContent?.includes(REALISTIC_LOADING_TEXT);
      held += 1
    ) {
      await pump(0);
      await settle();
    }
    if (frameMs === FRAME_MS) {
      let index = 0;
      for (const step of frameSteps(fine, frames)) {
        if (index >= frames) break;
        await pump(step * FRAME_MS);
        index += step;
        const side = throwsAt.get(index - 1);
        if (side !== undefined) await pressThrow(side);
        const intent = steersAt.get(index - 1);
        if (intent !== undefined) await pressSteer(intent);
      }
    } else {
      for (let index = 0; index < (frames * FRAME_MS) / frameMs; index += 1) await pump(frameMs);
    }
    await settle();
    const ridden = { writes, offered: [...offered], said: [...said], started: [...startedRounds] };
    mounted.unmount();
    mounted = undefined;
    globalThis.location.hash = '';
    return ridden;
  }

  // #2528, #1688's ruling: cheaper, never a longer limit. Both rides are the
  // level's same 66 s in frames of 1 s, not 330 of 200 ms, as the #2366 case
  // below: the simulation's steps are fixed at 0.05 s whatever the frame, and
  // the unsteered rider still rides into the parked car. On this Mac, Node 26,
  // at a load average near 3: 762 ms → 212–216 ms without coverage, 2 191 ms →
  // 558–559 ms with `--coverage`.
  it('sends the same writes at the same times with the level’s parked cars as with none, a crash among them', async () => {
    const without = await rideLevel('none', LEVEL, CRASHING_SEED, FRAMES, 1_000);
    const withCars = await rideLevel('normal', LEVEL, CRASHING_SEED, FRAMES, 1_000);
    // Non-vacuity: both rode a round on the level, and only one of them had obstacles.
    const [round] = withCars.started as (DeliveryRide | undefined)[];
    const [bare] = without.started as (DeliveryRide | undefined)[];
    expect(round?.onLevel).toBe(true);
    expect(round?.obstacles.some((obstacle) => obstacle.kind === 'parked-car')).toBe(true);
    expect(bare?.onLevel).toBe(true);
    expect(bare?.obstacles).toEqual([]);
    // The rider rode into one, so a crash was counted and said.
    expect(withCars.offered).toContain('delivery-crash');
    expect(without.offered).not.toContain('delivery-crash');
    expect(without.writes.length).toBeGreaterThan(20);
    expect(withCars.writes).toStrictEqual(without.writes);
  });

  it.each(MOVING_HAZARD_KINDS)(
    'sends the same writes at the same times with a level’s moving hazards as with none, a crash into a %s among them — #2364',
    async (kind) => {
      // Ridden only to the crash and on far enough for it to be said, both
      // rides alike, not the whole round: two whole rounds a kind took about
      // 13 s, past the suite's per-case limit, and no timeout is raised (#1688).
      const { seed, frame } = crashingRide(MOVING_LEVEL, kind, EARLY_CRASH_SEEDS[kind] ?? 1);
      const frames = Math.min(FRAMES, frame + CRASH_SAID_FRAMES);
      const without = await rideLevel('none', MOVING_LEVEL, seed, frames);
      const withHazards = await rideLevel('normal', MOVING_LEVEL, seed, frames);
      const [round] = withHazards.started as (DeliveryRide | undefined)[];
      const [bare] = without.started as (DeliveryRide | undefined)[];
      expect(round?.onLevel).toBe(true);
      expect(round?.obstacles.some((obstacle) => obstacle.kind === kind)).toBe(true);
      expect(bare?.obstacles).toEqual([]);
      // The rider rode into one, so a crash was counted and said.
      expect(withHazards.offered).toContain('delivery-crash');
      expect(without.offered).not.toContain('delivery-crash');
      // Non-vacuity: the trainer was written to all along (about one write a
      // ten frames on this third of a round).
      expect(without.writes.length).toBeGreaterThan(5);
      expect(withHazards.writes).toStrictEqual(without.writes);
    },
  );

  // Ridden only to the crash, as the case above: two thirds of a round in all.
  it('hands the view a car pulling out DRIVING out, its indicator flashing, and lit steadily under reduced motion', async () => {
    const { seed, frame } = crashingRide(
      MOVING_LEVEL,
      'car-pulling-out',
      EARLY_CRASH_SEEDS['car-pulling-out'] ?? 1,
    );
    const cars = (frames: readonly SceneFrame[]) =>
      frames.flatMap((each) =>
        (each.delivery?.obstacles ?? []).filter((piece) => piece.kind === 'car-pulling-out'),
      );
    const moving: SceneFrame[] = [];
    await rideLevel('normal', MOVING_LEVEL, seed, frame, FRAME_MS, new Map(), undefined, moving);
    const drawn = cars(moving);
    expect(drawn.length).toBeGreaterThan(10);
    // Every one carries its motion: the wheels, the steer and the road-side indicator.
    expect(drawn.every((piece) => piece.car?.indicator !== undefined)).toBe(true);
    // It drove: its wheels rolled its whole way out, and it was drawn turned on the way.
    expect(Math.max(...drawn.map((piece) => piece.car?.travelledMetres ?? 0))).toBeCloseTo(8, 6);
    expect(drawn.some((piece) => (piece.car?.speedMetresPerSecond ?? 0) > 1)).toBe(true);
    expect(drawn.some((piece) => Math.abs(piece.car?.steerRadians ?? 0) > 0.1)).toBe(true);
    // And once set going its indicator flashes, on a clock that runs.
    const clocks = drawn.flatMap((piece) =>
      piece.car?.indicatorSeconds === undefined ? [] : [piece.car.indicatorSeconds],
    );
    expect(clocks.length).toBeGreaterThan(5);
    expect(Math.max(...clocks)).toBeGreaterThan(1);

    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(prefers-reduced-motion: reduce)',
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
    const still: SceneFrame[] = [];
    await rideLevel('normal', MOVING_LEVEL, seed, frame, FRAME_MS, new Map(), undefined, still);
    const steady = cars(still);
    expect(steady.length).toBe(drawn.length);
    // Lit, with no clock to flash on; the car itself drives out as it did.
    expect(steady.every((piece) => piece.car?.indicator !== undefined)).toBe(true);
    expect(steady.every((piece) => piece.car?.indicatorSeconds === undefined)).toBe(true);
    expect(Math.max(...steady.map((piece) => piece.car?.travelledMetres ?? 0))).toBeCloseTo(8, 6);
  });

  /** How far along the route `at` is, on the nearest stretch of the road a frame drew. */
  function alongRoad(
    centre: SceneFrame['corridor']['centre'],
    at: { readonly x: number; readonly z: number },
  ): number {
    let [nearest, along] = [Infinity, Number.NaN];
    for (let index = 1; index < centre.length; index += 1) {
      const from = centre[index - 1] as (typeof centre)[number];
      const to = centre[index] as (typeof centre)[number];
      const [dx, dz] = [to.x - from.x, to.z - from.z];
      const length = Math.hypot(dx, dz);
      if (length === 0) continue;
      const share = Math.min(
        1,
        Math.max(0, ((at.x - from.x) * dx + (at.z - from.z) * dz) / (length * length)),
      );
      const off = Math.hypot(at.x - from.x - share * dx, at.z - from.z - share * dz);
      if (off >= nearest) continue;
      [nearest, along] = [off, from.along + share * (to.along - from.along)];
    }
    return along;
  }

  // Ridden only to the crash and on past the car, as the cases above.
  it('hands the view a slow car ahead where the DRAWN rider puts it, its hazard lights on, held while a crash into it holds the rider — #4556', async () => {
    const { seed, frame } = crashingRide(
      MOVING_LEVEL,
      'slow-car',
      EARLY_CRASH_SEEDS['slow-car'] ?? 1,
    );
    const drawn: SceneFrame[] = [];
    const { started } = await rideLevel(
      'normal',
      MOVING_LEVEL,
      seed,
      frame + 25,
      FRAME_MS,
      new Map(),
      undefined,
      drawn,
    );
    const [round] = started as (DeliveryRide | undefined)[];
    let going = 0;
    let waiting = 0;
    let heldFrames = 0;
    let beside = 0;
    for (const [at, each] of drawn.entries()) {
      const rider = each.markers.find((marker) => marker.kind === 'rider');
      // The rider may pass one of the round's and ride into another.
      const car = each.delivery?.obstacles.find(
        (piece) => piece.kind === 'slow-car' && piece.car?.indicator !== undefined,
      );
      const index = car?.index ?? -1;
      const pace = round?.obstacles[index]?.pace;
      if (rider === undefined || car?.car === undefined || pace === undefined) {
        waiting += (each.delivery?.obstacles ?? []).filter(
          (piece) => piece.kind === 'slow-car' && piece.car?.travelledMetres === 0,
        ).length;
        continue;
      }
      going += 1;
      expect(car.car.indicator).toBe('both');
      const across = (car.x - rider.x) * rider.headingZ - (car.z - rider.z) * rider.headingX;
      const ahead = (car.x - rider.x) * rider.headingX + (car.z - rider.z) * rider.headingZ;
      const closed = car.car.travelledMetres * (1 / pace - 1);
      // Each on the frame's own road: the car 90 m less what the rider DRAWN has
      // closed of it. Moved by the round's newest step instead, up to 0.4 m out.
      const between = alongRoad(each.corridor.centre, car) - alongRoad(each.corridor.centre, rider);
      expect(Math.abs(between - (90 - closed))).toBeLessThan(0.1);
      // Drawn beside the car they hit as they ride on past it, never one inside the other.
      if (Math.abs(ahead) < 3) {
        beside += 1;
        expect(Math.abs(across)).toBeGreaterThan(
          OBSTACLE_KINDS['slow-car'].halfWidth + RIDER_HALF_WIDTH_METRES,
        );
      }
      if (rider.crash === undefined) continue;
      const before = drawn[at - 1]?.delivery?.obstacles.find((piece) => piece.index === index);
      const moved = car.car.travelledMetres - (before?.car?.travelledMetres ?? 0);
      // Within a centimetre, where a frame of riding moves it half a metre.
      if (Math.abs(moved) < 0.01) heldFrames += 1;
    }
    expect(waiting).toBeGreaterThan(5);
    expect(going).toBeGreaterThan(30);
    expect(heldFrames).toBeGreaterThan(5);
    expect(beside).toBeGreaterThan(0);
  });

  // Ridden only to the crash and through its stop, as the cases above.
  it('hands the view an oncoming rider steering round the rider a crash into it holds, never through them — #3077, ADR 0094 D-3.3', async () => {
    const { seed, frame } = crashingRide(
      MOVING_LEVEL,
      'oncoming-rider',
      EARLY_CRASH_SEEDS['oncoming-rider'] ?? 1,
    );
    const drawn: SceneFrame[] = [];
    await rideLevel(
      'normal',
      MOVING_LEVEL,
      seed,
      frame + 12,
      FRAME_MS,
      new Map(),
      undefined,
      drawn,
    );
    // Every frame drawn with the rider down past the swerve's first
    // ONCOMING_SWERVE_SECONDS (the rider they crashed into is level with them
    // by the contact): how far apart each oncoming rider is drawn from them
    // across the road, on the frames it is level with them along it.
    const { halfLength, halfWidth } = OBSTACLE_KINDS['oncoming-rider'];
    const acrossWhileLevel: number[] = [];
    for (const each of drawn) {
      const rider = each.markers.find((marker) => marker.kind === 'rider');
      if (rider?.crash === undefined || rider.crash.seconds < ONCOMING_SWERVE_SECONDS) continue;
      for (const piece of each.delivery?.obstacles ?? []) {
        if (piece.kind !== 'oncoming-rider') continue;
        // The road's heading where it is drawn: it faces back down the road.
        const roadX = Math.sin(piece.yaw);
        const roadZ = Math.cos(piece.yaw);
        const dx = piece.x - rider.x;
        const dz = piece.z - rider.z;
        const along = Math.abs(dx * roadX + dz * roadZ);
        if (along >= halfLength + (RIDER_AHEAD_METRES + RIDER_BEHIND_METRES) / 2) continue;
        acrossWhileLevel.push(Math.abs(dx * roadZ - dz * roadX));
      }
    }
    // Non-vacuity: the rider was drawn down with the rider they crashed into level with them.
    expect(acrossWhileLevel.length).toBeGreaterThan(0);
    // Never drawn through them: the two half widths and the gap apart, less
    // what the drawing's blend of a step can move either.
    for (const across of acrossWhileLevel) {
      expect(across).toBeGreaterThan(
        RIDER_HALF_WIDTH_METRES + halfWidth + ONCOMING_PASSING_GAP_METRES - 0.1,
      );
    }
  });

  // #1688's ruling: cheaper, never a longer timeout. Both rides are the
  // level's same 66 s in frames of 1 s, not 330 of 200 ms: the simulation's
  // steps are fixed at 0.05 s whatever the frame. On this Mac, Node 26, in
  // its block, two runs each at load averages of 16 to 28: 2.4–4.2 s →
  // 0.52–0.78 s without coverage, 4.5–5.1 s → 1.1–1.7 s with `--coverage`.
  it('sends the same writes at the same times, and says the same words in the same order, in rain and at dusk as in clear daylight — #2366', async () => {
    const clear = await rideLevel('normal', LEVEL, CRASHING_SEED, FRAMES, 1_000);
    const wet = await rideLevel('normal', WET_LEVEL, CRASHING_SEED, FRAMES, 1_000);
    // Not vacuous: the wet ride's round was in rain and at dusk, its markers hidden until nearer.
    const [round] = wet.started as (DeliveryRide | undefined)[];
    expect(round?.weather).toStrictEqual({ rain: true, dusk: true });
    expect(round?.revealMetres).toBeGreaterThan(0);
    const [clearRound] = clear.started as (DeliveryRide | undefined)[];
    expect(clearRound?.revealMetres).toBeUndefined();
    expect(clear.writes.length).toBeGreaterThan(20);
    expect(wet.writes).toStrictEqual(clear.writes);
    // The live region's words, text and order, are a clear round's.
    expect(clear.said.length).toBeGreaterThan(0);
    expect(wet.said).toStrictEqual(clear.said);
  });

  // #1688's ruling: cheaper, never a longer timeout. Both rides pump the same
  // frames (`frameSteps`): 1 s at once away from the throws, and frames of
  // 200 ms within 1.6 s of each, the presses chosen on a shadow pumped the
  // same way; about 107 frames a ride, not 330. On this Mac, Node 26, the
  // case in its block, four runs each at load averages of 15 to 35: 2.0–6.0 s
  // → 0.65–2.1 s without coverage, 4.3–20 s → 1.5–5.1 s with `--coverage`,
  // the new case's slowest reading at the load at which the old one took 20 s.
  // Two cases, for time (#5187): the ride with none thrown in the first, which
  // the second compares with. A filtered run of the second alone rides both.
  const noneThrown = sharedRide(async () => {
    const script = skipThrowScript(CRASHING_SEED);
    return {
      script,
      ridden: await rideLevel(
        'none',
        SKIP_LEVEL,
        CRASHING_SEED,
        FRAMES,
        FRAME_MS,
        new Map(),
        script.fine,
      ),
    };
  });

  it('rides a level with houses that must not get a parcel, with none thrown — #2365', async () => {
    const { script, ridden } = await noneThrown();
    expect(script.throws.size).toBeGreaterThan(0);
    expect(ridden.writes.length).toBeGreaterThan(20);
  });

  it('sends the same writes at the same times with parcels thrown at houses that must not get one as with none thrown — #2365', async () => {
    const {
      script: { throws: script, fine },
      ridden: without,
    } = await noneThrown();
    expect(script.size).toBeGreaterThan(0);
    noDeliveries.count = 0;
    const thrown = await rideLevel(
      'none',
      SKIP_LEVEL,
      CRASHING_SEED,
      FRAMES,
      FRAME_MS,
      script,
      fine,
    );
    // Non-vacuity: the round had such houses, and a parcel thrown came down on one.
    const [round] = thrown.started as (DeliveryRide | undefined)[];
    expect(round?.noDeliveryTargets.length).toBeGreaterThan(0);
    expect(noDeliveries.count).toBeGreaterThan(0);
    expect(without.writes.length).toBeGreaterThan(20);
    expect(thrown.writes).toStrictEqual(without.writes);
  });

  /**
   * #4468: the level ride the three cases below read, ridden once: what each
   * frame's input asked of the view, in order. Each case rode it itself, 330
   * frames, among the file's slowest under load; ridden once in those frames,
   * the one case that rode it took 2.3 to 3.5 s of its 5 s in a full parallel
   * run of `src/game`. So it is ridden as #1688's throw cases are: a frame at
   * a time from {@link FINE_AROUND} frames before the crash into the parked
   * car to the ride's end, and {@link COARSE_FRAMES} at once before that. The
   * eye is moved off the car on two frames only, as the rider passes it after
   * the stop (frames 322 and 323 of 330, the crash on 311, when measured).
   * Each case reads every frame built, however long. #3022: the 3 s stop
   * holds the rider six frames longer, past the 330th, so this ride runs on
   * {@link LEVEL_ROUND_FRAMES}.
   */
  const LEVEL_ROUND_FRAMES = FRAMES + 20;
  const levelRound = sharedRide(async () => {
    const crash = crashingRide(LEVEL, 'parked-car');
    const fine = new Set(
      Array.from({ length: LEVEL_ROUND_FRAMES }, (_, each) => each).filter(
        (each) => each >= crash.frame - FINE_AROUND,
      ),
    );
    steeredInputs.length = 0;
    cameraInputs.length = 0;
    parkedInputs.length = 0;
    movingInputs.length = 0;
    const ridden = await rideLevel(
      'normal',
      LEVEL,
      crash.seed,
      LEVEL_ROUND_FRAMES,
      FRAME_MS,
      new Map(),
      fine,
    );
    return {
      offered: ridden.offered,
      steered: [...steeredInputs],
      camera: [...cameraInputs],
      parked: [...parkedInputs],
      moving: [...movingInputs],
    };
  });

  it('builds every frame of the level round with the camera’s eye, moved off the parked car the rider rode into — #2396', async () => {
    const ridden = await levelRound();
    expect(ridden.offered).toContain('delivery-crash');
    // Every frame a round steered carried the eye too: none forgot it.
    const steered = ridden.steered.flatMap((lateral, index) =>
      lateral === undefined ? [] : [{ lateral, eye: ridden.camera[index] }],
    );
    expect(steered.length).toBeGreaterThan(20);
    for (const frame of steered) expect(typeof frame.eye).toBe('number');
    // And passing the car, the eye stood off it, toward the middle of the road.
    const movedOff = steered.filter(
      (frame) => frame.eye !== undefined && frame.lateral - frame.eye > 0.5,
    );
    expect(movedOff.length).toBeGreaterThan(0);
  });

  it('builds every frame of a round saying it may stand no scenery car: its parked cars are its obstacles — #3278', async () => {
    const ridden = await levelRound();
    // Every frame a round steered: none of them asked for scenery cars.
    const inRound = ridden.steered.flatMap((lateral, index) =>
      lateral === undefined ? [] : [ridden.parked[index]],
    );
    expect(inRound.length).toBeGreaterThan(20);
    expect(new Set(inRound)).toEqual(new Set([false]));
  });

  it('builds every frame of a round saying it may put moving cars on the road — #4554, ADR 0114', async () => {
    const ridden = await levelRound();
    const inRound = ridden.steered.flatMap((lateral, index) =>
      lateral === undefined ? [] : [ridden.moving[index]],
    );
    expect(inRound.length).toBeGreaterThan(20);
    expect(new Set(inRound)).toEqual(new Set([true]));
  });

  describe('a round’s moving cars change nothing but the picture — #4554, ADR 0114 D-3.6', () => {
    /** Into the left lane early, and there for the rest of it. */
    const LANES: ReadonlyMap<number, SteerIntent> = new Map([
      [20, 'lane-left'],
      [21, 'lane-left'],
    ]);
    const THROWS: ReadonlyMap<number, ThrowSide> = new Map([
      [60, 'left'],
      [140, 'right'],
      [200, 'left'],
      [260, 'right'],
    ]);
    /**
     * #1688: a frame at a time at each press and where a main road's car meets
     * the rider, and a second at a time between: a third of the renders.
     */
    const FINE: ReadonlySet<number> = new Set([
      ...LANES.keys(),
      ...THROWS.keys(),
      ...Array.from({ length: 14 }, (_, each) => 219 + each),
    ]);
    const LEFT = LANE_OFFSETS_METRES[0] as number;
    /** Past the first car of the delivery town's road, met about 6 s in. */
    const TOWN_FRAMES = 50;

    /** One ride of the fixture level's round with the traffic `roads` gives it. */
    async function driven(
      roads: 'main' | 'none',
      {
        rung = 0,
        lanes = LANES,
        frames: riding = FRAMES,
      }: {
        readonly rung?: 0 | 3;
        readonly lanes?: ReadonlyMap<number, SteerIntent>;
        readonly frames?: number;
      } = {},
    ) {
      trafficPlan.roads = roads;
      ladder.held = rung;
      roundSteps.kept = [];
      steeredInputs.length = 0;
      cameraInputs.length = 0;
      swayInputs.length = 0;
      const frames: SceneFrame[] = [];
      try {
        const ridden = await rideLevel(
          'normal',
          MOVING_LEVEL,
          EARLY_CRASH_SEEDS['oncoming-rider'],
          riding,
          FRAME_MS,
          THROWS,
          FINE,
          frames,
          lanes,
        );
        // From the first frame the rider was drawn in the left lane.
        const from = steeredInputs.indexOf(LEFT);
        // Which frame of the script each input is: the last ones built are the last pumped.
        let index = -1;
        const pumped = frameSteps(FINE, riding).map((step) => (index += step));
        return {
          ...ridden,
          indexes: pumped.slice(from - steeredInputs.length),
          frames,
          steps: roundSteps.kept,
          steered: steeredInputs.slice(from),
          camera: cameraInputs.slice(from),
          sway: swayInputs.slice(from),
        };
      } finally {
        trafficPlan.roads = 'own';
        ladder.held = undefined;
        roundSteps.kept = undefined;
      }
    }

    const withCars = sharedRide(() => driven('main'));

    it('hands the renderer the round’s oncoming cars, the rider drawn clear of each and the eye off it', async () => {
      const ride = await withCars();
      const carried = ride.frames.filter((frame) => frame.movingCars !== undefined);
      expect(carried.length).toBeGreaterThan(5);
      expect(carried.every((frame) => frame.delivery !== undefined)).toBe(true);
      expect(
        new Set(carried.flatMap((frame) => frame.movingCars?.map((car) => car.kind) ?? [])),
      ).toEqual(new Set(['oncoming']));
      // The round kept them in the left lane, and they were drawn there but for the car.
      expect(ride.steps.at(-1)?.steered).toBe(LEFT);
      expect(ride.steered.filter((lateral) => lateral === LEFT).length).toBeGreaterThan(20);
      expect(ride.steered).toContain(0);
      expect(ride.steered.at(-1)).toBe(LEFT);
      // And the eye went with them.
      ride.steered.forEach((lateral, index) => {
        if (lateral === 0) expect(ride.camera[index] ?? 0).toBeGreaterThanOrEqual(-0.05 - 1e-9);
      });
      // Held off the car a moment longer than the rider, whom it follows on every other frame.
      const heldOff = ride.steered.filter(
        (lateral, index) => (ride.camera[index] ?? 0) - (lateral ?? 0) > 0.05,
      );
      expect(heldOff.length).toBeGreaterThan(0);
      // They sway into the ease and out of it, as into a lane change (#2456), and are still after.
      const settled = ride.steered.indexOf(0);
      const sways = ride.sway
        .slice(Math.max(0, settled - 3), settled + 12)
        .map((sway) => sway ?? 0);
      expect(Math.max(...sways)).toBeGreaterThan(0.3);
      expect(Math.min(...sways)).toBeLessThan(-0.3);
      expect(Math.abs(ride.sway.at(-1) ?? 1)).toBeLessThan(0.05);
    });

    it('leans the bicycle into no lane change while a car holds the rider in the middle — #4554', async () => {
      // The same ride, but back in the middle before the car comes, and the left
      // lane asked for again as the hold begins.
      const eased = await withCars();
      const holds = eased.indexes[eased.steered.indexOf(0)] as number;
      const ride = await driven('main', {
        lanes: new Map<number, SteerIntent>([
          ...LANES,
          [holds - 7, 'lane-right'],
          [holds - 1, 'lane-left'],
        ]),
        frames: holds + 8,
      });
      const pressed = ride.indexes.indexOf(holds);
      const drawn = ride.steered.slice(pressed);
      const sways = ride.sway.slice(pressed);
      // The round is steering them across on the first of those frames, and has them there after.
      const steps = ride.steps.slice(pressed - ride.steered.length).map((step) => step.steered);
      expect(steps[0]).toBeLessThan(0);
      expect(steps[0]).toBeGreaterThan(LEFT);
      expect(steps.at(-1)).toBe(LEFT);
      // They are drawn in the middle while the car passes, upright, and the bars straight.
      const held = drawn.findIndex((lateral) => lateral !== 0);
      expect(held).toBeGreaterThan(0);
      for (const sway of sways.slice(0, held)) expect(sway).toBeCloseTo(0, 9);
      // And once it is past they do cross, and lean into that.
      expect(Math.min(...sways.map((sway) => sway ?? 0))).toBeLessThan(-0.3);
      expect(drawn.at(-1)).toBe(LEFT);
    });

    /**
     * One ride of a round on the rider's own route, in the realistic world and
     * steered to the left lane, on a main road whose cars nothing the round
     * placed rules out: past the first of them. A level offers no ghost.
     */
    async function townRide(ghost: GhostTrack | undefined) {
      pending = [];
      nowMs = START_MS;
      writeRealisticWorldChoice(localStorage, true);
      trafficPlan.roads = 'bare';
      ladder.held = 0;
      steeredInputs.length = 0;
      const drawn: SceneFrame[] = [];
      stubSeed(script.seed);
      try {
        mounted = await mount(
          <GameView
            port={{
              ...port(),
              listRoutes: () => Promise.resolve([{ ...ROUTE, attempts: 1 }]),
              loadGhost: () => Promise.resolve(ghost),
            }}
            renderer={() =>
              Promise.resolve({
                ...capturingRenderer(drawn),
                loadRealisticWorld: () => Promise.resolve({ loaded: true }),
              })
            }
            now={() => nowMs}
            delivery
          />,
        );
        await settle();
        if (ghost !== undefined) {
          const label = queryAll<HTMLLabelElement>(mounted.container, 'label').find((each) =>
            (each.textContent ?? '').includes('Race your own'),
          );
          await clickThrough(label?.querySelector('input') ?? undefined);
        }
        await clickThrough(buttonStarting('Ride '));
        // #4709: as in `rideLevel`: the town's plan takes some tasks.
        await settledWhen(() => pending.length > 0, 'the ride asking for its first frame');
        for (
          let held = 0;
          held < 10 && document.body.textContent?.includes(REALISTIC_LOADING_TEXT);
          held += 1
        ) {
          await pump(0);
          await settle();
        }
        await pressSteer('lane-left');
        await pressSteer('lane-left');
        for (let index = 0; index < TOWN_FRAMES; index += 1) await pump(FRAME_MS);
        return { drawn, steered: steeredInputs.slice(steeredInputs.indexOf(LEFT)) };
      } finally {
        trafficPlan.roads = 'own';
        ladder.held = undefined;
      }
    }

    it('draws the rider where they steered beside a ghost, whose ride draws no car, and carries none', async () => {
      const raced = await townRide(
        buildGhostTrack({ elapsedSeconds: [0, 1_000], distanceMetres: [0, 9_000] }),
      );
      const ghosts = raced.drawn.filter((frame) =>
        frame.markers.some((marker) => marker.kind === 'ghost'),
      );
      expect(ghosts.length).toBeGreaterThan(20);
      expect(raced.drawn.some((frame) => frame.movingCars !== undefined)).toBe(false);
      expect(new Set(raced.steered)).toEqual(new Set([LEFT]));
      mounted?.unmount();
      mounted = undefined;
      // The control: the same ride with nobody to race is eased for a car.
      const alone = await townRide(undefined);
      expect(alone.drawn.some((frame) => frame.movingCars !== undefined)).toBe(true);
      expect(alone.steered).toContain(0);
    });

    it('draws the rider where they steered on a rung that draws no car, and carries none', async () => {
      const ride = await driven('main', { rung: 3 });
      expect(ride.frames.some((frame) => frame.movingCars !== undefined)).toBe(false);
      // It draws people still, so the cars are what is gone, and every car's ease with them.
      expect(SCENERY_STOPS_AT.parkedCars).toBe(3);
      expect(ride.steered.length).toBeGreaterThan(50);
      expect(new Set(ride.steered)).toEqual(new Set([LEFT]));
    });

    it('runs the same round, step for step, and sends the trainer the same writes at the same times, with them as without', async () => {
      const ride = await withCars();
      const bare = await driven('none');
      expect(bare.frames.some((frame) => frame.movingCars !== undefined)).toBe(false);
      // Not vacuous: the round scored, was thrown at, and crashed into.
      expect(ride.offered).toContain('delivery-crash');
      expect(new Set(ride.steps.map((step) => step.state)).size).toBeGreaterThan(50);
      expect(ride.writes.length).toBeGreaterThan(20);
      expect(ride.steps).toStrictEqual(bare.steps);
      expect(ride.offered).toEqual(bare.offered);
      expect(ride.said).toEqual(bare.said);
      expect(ride.writes).toStrictEqual(bare.writes);
    });
  });
});
