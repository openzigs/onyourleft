// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * #1906's wiring: a solo lap race against bots run inside a real game ride,
 * and **the trainer sent exactly what the same ride without it is sent** —
 * the behavioural half of ADR 0060 D-2.1, which
 * `lap-race/lap-race-cannot-reach-trainer.test.ts` (#1898) says no import walk
 * can see, in the shape `delivery-wiring.test.tsx` gave Delivery's DL5.
 *
 * The real `GameView`, picker, `GameSimulation`, gradient driver and writer,
 * race, bots, items, HUD and announcer; what is read is what a **trainer** was
 * handed, what the **store** kept, what the **frames** carried and what the
 * HUD **said**. The only doubles are the store behind `GamePort`, the GL
 * context, the clock and the platform's random source, which is stubbed so
 * the race's seed is known.
 *
 * ## The scripted ride
 *
 * One power trace, a function of the ride's clock alone, ridden as an
 * ordinary ride, as a lap race with items off and as one with items on in
 * which the rider is hit more than once. The rider's lane and item presses
 * are scripted ({@link PRESSES}) against a **shadow**: a `GameSimulation`
 * built as `GameView` builds one, advanced on the same clock with the same
 * power, and the same pure race (`lap-race/ride-race.ts`) stepped on it. The
 * seed is the first whose shadow race hits the rider twice and finishes in
 * the trace. The real ride is held to what the shadow predicts: its finish
 * sentence, and where each frame drew the rider across the road.
 *
 * Every shared ride runs with every network primitive replaced by a refusal
 * that counts its calls (ADR 0060 D-7.3, CLAUDE.md §1).
 *
 * ## The countdown, and the ordinary ride's twin (#2546)
 *
 * A race holds the rider on its line for {@link COUNTDOWN_FRAMES} frames
 * before Go, pedalling the trace all the while. So the ordinary ride every
 * race is held equal to is the same ride for a rider who stood still on the
 * line for those seconds — sent 0 W until Go ({@link standingAt}) and the same
 * trace after it — and the shadow is held on the line for them too. The
 * comparisons themselves are as #1906 wrote them.
 *
 * ## The draft switch (#2461, ADR 0067 D-3.4 and D-3.6)
 *
 * Every ride here runs with ADR 0066 D-6's draft switch **off** unless it asks
 * for the device's default, which is on: off, no racer drafts and a race is
 * the race before #2461 to the bit, which is what D-3.6 keeps the D-2.1 case
 * for, unchanged. The cases that ride with it on record the rider's draft
 * multiplier `k` at each `advanceTo` (the simulation below is the real one,
 * watched) and replay that trace onto an ordinary ride, `draftWith` before each
 * `advanceTo`, so the race is held to an ordinary ride ridden at its `k`.
 */

import { act } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  BOT_PLAN_SURGE_CEILING,
  BOT_TIER_WATTS_PER_KILOGRAM,
  botFieldPaces,
  seconds,
  watts,
} from '@onyourleft/domain';
import type { SimulationParameters } from '@onyourleft/sensors/protocol';
import { createSimulator, ftmsTrainer } from '@onyourleft/sensors/simulator';
import { activityId, lapId, recordingSessionId } from '@onyourleft/store';
import { ATHLETE_A, createStoreHarness, seedAthletes } from '@onyourleft/store/testing';

import type { BotEffort, LapRaceModelRecord } from '@onyourleft/domain';

import { riderMassFor } from '../athlete/mass';
import { createRideController } from '../ride/controller';
import { simulatedOpenTrainer } from '../ride/simulated-trainer-testing';
import { roomPortOver } from '../net/room-port';
import { ManualClock, ScriptedRoom } from '../net/testing';
import { mount, queryAll, settle, type Mounted } from '../testing/mount';

import { GameView, type GamePort, type RidableRoute } from './GameView';
import type { ModelTacticsPort } from './lap-race/model-tactics-port';
import { ANNOUNCEMENTS_STORAGE_KEY, DEFAULT_ANNOUNCEMENTS } from './hud/announce-preference';
import { botName, LAP_RACE_TEXT } from './hud/lap-race-hud';
import type { SteerIntent } from './lanes';
import { LAP_RACE_ASSIST_STORAGE_KEY } from './lap-race/assist-preference';
import { HIT_GLOW_MEAN } from './lap-race/in-view';
import {
  askRaceItem,
  askRaceLane,
  LAP_RACE_COUNTDOWN_MS,
  LAP_RACE_RIDER_ID,
  LAP_RACE_TICK_SECONDS,
  lapRaceBotConditions,
  startLapRaceRide,
  stepLapRaceRide,
  type LapRaceRide,
} from './lap-race/ride-race';
import { LAP_RACE_MOST_BOTS, type LapRaceChoice } from './lap-race/choice';
import { PACER_STORAGE_KEY } from './pacer-preference';
import type { GameRenderer, SceneFrame } from './port';
import { lineOffsetAt, racingLine } from './racing-line';
import {
  LAP_RACE_SCENE_DRAW_CALLS,
  STYLISED_SCENE_DRAW_CALLS,
  stylisedSceneDrawCallCeiling,
} from './realistic-budget';
import { DEFAULT_RIDING_POSITION, rideConditionsFor } from './rider';
import { circuitRoute, northRoute } from './route-fixtures-testing';
import { GameSimulation, SIMULATION_STEP_SECONDS, type RiderInput } from './simulation';
import { SOLO_DRAFT_STORAGE_KEY } from './solo-draft-preference';
import { gameTrainerPortOver, type GameTrainerPort, type GradientTrainer } from './trainer-port';
import { writeRealisticWorldChoice } from './world-preference';
import { endRideAnswer } from './end-ride-testing';

/** Every sentence the real announcer said, in order. */
const said = vi.hoisted((): string[] => []);
vi.mock('./hud/announce', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./hud/announce')>();
  return {
    ...actual,
    announce: (...args: Parameters<typeof actual.announce>) => {
      const heard = actual.announce(...args);
      if (heard.sentence !== undefined) said.push(heard.sentence);
      return heard;
    },
  };
});

/**
 * The rider's draft multiplier `k` at each `advanceTo` of a ride (#2461):
 * `recorded` is filled while set, and `replay`, while set, is ridden by
 * `draftWith` before each call, by the call's index.
 */
const draftTrace = vi.hoisted(() => ({
  recorded: undefined as number[] | undefined,
  replay: undefined as readonly number[] | undefined,
}));
vi.mock('./simulation', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./simulation')>();
  class TracedSimulation extends actual.GameSimulation {
    #calls = 0;
    override advanceTo(
      ...args: Parameters<InstanceType<typeof actual.GameSimulation>['advanceTo']>
    ): ReturnType<InstanceType<typeof actual.GameSimulation>['advanceTo']> {
      const replay = draftTrace.replay;
      if (replay !== undefined) this.draftWith(replay[this.#calls] ?? 1);
      draftTrace.recorded?.push(this.draftFactor);
      this.#calls += 1;
      return super.advanceTo(...args);
    }
  }
  return { ...actual, GameSimulation: TracedSimulation };
});

/**
 * #2710, **AI bots in the shipped path** (ADR 0071 D-8.2, moved from #2616's
 * spike): while `on`, the race is chosen with AI bots and `GameView` is handed
 * a tactics port whose instance offers them, holds the rider's consent, and
 * answers every ask at once. Since #2836 (ADR 0081) an ask is about one bot,
 * and the answer sends it on a move off the menu the device offered it, never
 * sitting in: attacks held on and on, flyers on the first lap, chases and
 * follows, which ADR 0071 D-3.6 refused and ADR 0073 D-3 rides. The real race
 * asks, logs and rides each answer under ADR 0081's strategy; the real
 * `stepBotRace` rides the moves. What the race kept with the ride is read
 * back off the trainer port's `lapRaceEnded`.
 */
const modelMode = {
  on: false,
  decided: 0,
  kept: [] as LapRaceModelRecord[],
  /** The effort every bot is asked to ride its move at, or none (ADR 0073 D-2.5). */
  effort: undefined as BotEffort | undefined,
};

const ATTACKING: ModelTacticsPort = {
  tacticsStatus: () =>
    Promise.resolve({
      kind: 'offered',
      instance: 'https://ride.example',
      modelAddress: 'http://127.0.0.1:11434/v1',
      consented: true,
    }),
  recordTacticsConsent: () => Promise.resolve({ kind: 'unreachable' }),
  withdrawTacticsConsent: () => Promise.resolve({ kind: 'unreachable' }),
  startTacticsRace: () => Promise.resolve({ kind: 'answer', body: { warming: true } }),
  decideTactics: (input) => {
    modelMode.decided += 1;
    // A move off this bot's menu, a different one from ask to ask, never sitting in (always last).
    const moves = input.you.menu.slice(0, -1);
    return Promise.resolve({
      kind: 'answer',
      body: {
        reason: 'my-terrain',
        move: moves[modelMode.decided % moves.length]?.move,
        ...(modelMode.effort === undefined ? {} : { effort: modelMode.effort }),
      },
    });
  },
  endTacticsRace: () => Promise.resolve(),
};

/** Ride `ride` with AI bots, every bot told a free move in every window. */
async function inModelMode<T>(ride: () => Promise<T>): Promise<T> {
  modelMode.on = true;
  modelMode.decided = 0;
  modelMode.kept = [];
  try {
    return await ride();
  } finally {
    modelMode.on = false;
  }
}

/** How many of the kept log's windows rode a decision: each decision holds five windows. */
function decisionsKept(): number {
  return modelMode.kept.flatMap((race) => race.log).filter((entry) => entry.outcome === 'decision')
    .length;
}

/** What each drawn frame's input said of the rider and the race, in order. */
interface DrawnInput {
  readonly riderDistance: number;
  readonly odometer: number;
  readonly steeredLateral: number | undefined;
  /** #2456: optional the unsafe way round, as `steeredLateral` is. */
  readonly steeredSway: number | undefined;
  /** #2494: the rider's drawn steer on the frame made from it. */
  readonly steer: number | undefined;
  readonly bots: number | undefined;
  readonly pacer: number | undefined;
}
const inputs = vi.hoisted((): DrawnInput[] => []);
vi.mock('./scene', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./scene')>();
  return {
    ...actual,
    sceneFrame: (...args: Parameters<typeof actual.sceneFrame>) => {
      const input = args[0];
      const frame = actual.sceneFrame(...args);
      inputs.push({
        riderDistance: input.riderDistance ?? Number.NaN,
        odometer: input.state.ride.distance,
        steeredLateral: input.steeredLateral,
        steeredSway: input.steeredSway,
        steer: frame.markers.find((marker) => marker.kind === 'rider')?.steer,
        bots: input.raceBots?.length,
        pacer: input.botDistance,
      });
      return frame;
    },
  };
});

/** A loop of about 250 m that climbs and falls, so its grades are worth writing. */
const RADIUS = 40;
const CIRCUIT = circuitRoute(
  RADIUS,
  (along) => 2.5 * Math.sin((along / (2 * Math.PI * RADIUS)) * 2 * Math.PI),
);
const ROUTE: RidableRoute = { id: 'lap-race', name: 'Race loop', profile: CIRCUIT, attempts: 0 };

/** Two laps against seven bots of about the rider's pace. */
const RACE: LapRaceChoice = { laps: 2, bots: 7, tier: 'hard', itemsOn: true };
const ITEMS_OFF: LapRaceChoice = { ...RACE, itemsOn: false };

/** Ten simulation steps a frame: a slow frame, so every frame runs the several-steps path. */
const FRAME_MS = 500;
const START_MS = 1_000_000;
/** The frames a race's countdown holds the rider on the line for (#2546): Go is the last of them. */
const COUNTDOWN_FRAMES = LAP_RACE_COUNTDOWN_MS / FRAME_MS;
/** 70 s of race after the countdown: two laps, and long enough after the line for the finish to be said. */
const FRAMES = COUNTDOWN_FRAMES + 140;
/** The frame a ride several cases read stops at between two of them. @see sharedRide */
const HALF_WAY = Math.round(FRAMES / 2);

/** The scripted power trace: a function of the ride's clock alone, the same in every ride. */
function powerAt(nowMs: number): number {
  return 290 + 70 * Math.sin((nowMs - START_MS) / 6_000);
}

/**
 * The ordinary ride's twin of a race (#2546): the trace, but 0 W through the
 * countdown, Go's own frame included, so the rider stands still on the line
 * as the race's rider is held there.
 */
function standingAt(nowMs: number): number {
  return nowMs - START_MS <= LAP_RACE_COUNTDOWN_MS ? 0 : powerAt(nowMs);
}

/** The rider's presses after each frame's tick, by frame index: lanes, and the item key often. */
const PRESSES: ReadonlyMap<number, SteerIntent | 'item'> = new Map<number, SteerIntent | 'item'>(
  [
    [6, 'lane-left'],
    [30, 'lane-right'],
    [31, 'lane-right'],
    [70, 'lane-left'],
    ...Array.from({ length: 13 }, (_, index): [number, 'item'] => [12 + index * 9, 'item']),
  ].map(([frame, what]): [number, SteerIntent | 'item'] => [
    (frame as number) + COUNTDOWN_FRAMES,
    what as SteerIntent | 'item',
  ]),
);

let nowMs = START_MS;
let pending: FrameRequestCallback[] = [];
let mounted: Mounted | undefined;

function port(route: RidableRoute = ROUTE, power: (at: number) => number = powerAt): GamePort {
  return {
    listRoutes: () => Promise.resolve([route]),
    loadGhost: () => Promise.resolve(undefined),
    readSensors: () => ({
      rider: { power: watts(power(nowMs)), live: true, paired: true },
      cadence: { value: 88, live: true, paired: true },
      heartRate: { value: 142, live: true, paired: true },
    }),
  };
}

/**
 * A view that keeps every frame it is handed. `blind` makes it a view with no
 * drawing context, which `GameView` prepares with one frame and hands no more
 * (#2524): for a ride whose case reads no frame and no frame's input.
 */
function capturingRenderer(
  frames: SceneFrame[],
  realistic?: { asked: number },
  blind = false,
): GameRenderer {
  return {
    loadRealisticWorld: () => {
      if (realistic !== undefined) realistic.asked += 1;
      return Promise.resolve({ loaded: false, offline: false, detail: 'no realistic world here' });
    },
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
    noteLapRace: (race) => {
      modelMode.kept.push(race);
    },
    subscribe: () => () => undefined,
  });
}

/** Every network call the ride attempted, by primitive: each is refused, and the count must stay nought. */
const reached: string[] = [];

/** Every way this client could reach the network, each replaced by a refusal that counts. */
function forbidTheNetwork(): void {
  const refuse = (name: string) => (): never => {
    reached.push(name);
    throw new Error(`a solo lap race must not reach the network: it called ${name}`);
  };
  vi.stubGlobal('fetch', refuse('fetch'));
  vi.stubGlobal('XMLHttpRequest', refuse('XMLHttpRequest'));
  vi.stubGlobal('WebSocket', refuse('WebSocket'));
  vi.stubGlobal('EventSource', refuse('EventSource'));
  vi.stubGlobal('RTCPeerConnection', refuse('RTCPeerConnection'));
  vi.stubGlobal('Image', refuse('Image'));
  vi.stubGlobal('navigator', { ...navigator, sendBeacon: refuse('navigator.sendBeacon') });
}

/** What the case that rides a shared ride's first half is named. @see sharedRide */
const HALF_WAY_CASE = 'rides to half way:';

/** The shared ride stopped half way, if one is: called, it rides on to its end. */
let stopped: (() => Promise<RideResult>) | undefined;

beforeEach(async ({ task }) => {
  if (stopped !== undefined) {
    const cases = task.suite?.tasks ?? [];
    // The next case reads the ride and rides it on. Any other (a run of some
    // cases alone) starts from nothing, once the ride is over.
    if (cases[cases.indexOf(task) - 1]?.name.startsWith(HALF_WAY_CASE) === true) return;
    await stopped();
  }
  pending = [];
  nowMs = START_MS;
  said.length = 0;
  inputs.length = 0;
  localStorage.clear();
  localStorage.setItem(
    ANNOUNCEMENTS_STORAGE_KEY,
    JSON.stringify({ ...DEFAULT_ANNOUNCEMENTS, enabled: true }),
  );
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    pending.push(callback);
    return pending.length;
  });
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
});

afterEach(() => {
  if (stopped !== undefined) return;
  mounted?.unmount();
  mounted = undefined;
  draftTrace.recorded = undefined;
  draftTrace.replay = undefined;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

/** The race's seed, as `ride-race.ts` will draw it. */
function stubSeed(seed: number): void {
  vi.spyOn(globalThis.crypto, 'getRandomValues').mockImplementation(
    <T extends ArrayBufferView>(array: T): T => {
      (array as unknown as Uint32Array)[0] = seed;
      return array;
    },
  );
}

async function clickThrough(element: HTMLElement | undefined): Promise<void> {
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

/** One animation frame, as `delivery-wiring.test.tsx` §`pump` runs one. */
async function pump(ms = FRAME_MS): Promise<void> {
  const due = pending;
  if (due.length === 0) throw new Error('the ride asked for no frame');
  pending = [];
  nowMs += ms;
  await act(async () => {
    for (const callback of due) callback(nowMs);
    await Promise.resolve();
    await Promise.resolve();
  });
}

/** The key the HUD maps to a lane change or the item (`lanes.ts`, `item-input.ts`). */
async function press(what: SteerIntent | 'item'): Promise<void> {
  const [key, code] =
    what === 'item' ? ['w', 'KeyW'] : what === 'lane-left' ? ['a', 'KeyA'] : ['d', 'KeyD'];
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key, code, cancelable: true }));
    await Promise.resolve();
  });
}

/** The lap race's HUD fields' text, in order: none on a ride with no race. */
function raceFields(): string[] {
  return queryAll<HTMLElement>(mounted?.container ?? document, '.oyl-hud__field--lap-race').map(
    (each) => (each.textContent ?? '').trim(),
  );
}

// ---------------------------------------------------------------------------
// The shadow of the ride, and the script.
// ---------------------------------------------------------------------------

interface ShadowFrame {
  readonly steps: number;
  readonly along: number;
  /** The rider's power on the frame, watts: what the bots read of the rider (#2463). */
  readonly power: number;
}

/**
 * `frames` frames of the scripted ride, advanced as `GameView`'s tick advances
 * its simulation: held on the line through the countdown (#2546), whose last
 * frame, Go's, ends exactly at Go and so runs no step.
 */
function shadowRide(frames: number): ShadowFrame[] {
  const simulation = new GameSimulation({
    profile: CIRCUIT,
    conditions: rideConditionsFor(riderMassFor(undefined).mass, DEFAULT_RIDING_POSITION),
  });
  const out: ShadowFrame[] = [];
  for (let frame = 1; frame <= frames; frame += 1) {
    const at = START_MS + frame * FRAME_MS;
    const input: RiderInput = { power: watts(powerAt(at)), live: true };
    if (frame <= COUNTDOWN_FRAMES) simulation.holdAt(at);
    const { steps } = frame <= COUNTDOWN_FRAMES ? { steps: 0 } : simulation.advanceTo(at, input);
    out.push({ steps, along: simulation.state.ride.distance, power: input.power });
  }
  return out;
}

interface Script {
  readonly seed: number;
  readonly ride: LapRaceRide;
  /** How many distinct hits moved the rider back. */
  readonly hits: number;
  /** Where the shadow race had steered the rider after each frame's tick, by frame index. */
  readonly steered: readonly number[];
  /** The rider's race offset after each frame's tick, by frame index. */
  readonly offsets: readonly number[];
  /** The frame the rider crossed the line on. */
  readonly finishedFrame: number | undefined;
}

/** The shadow's race under `seed`, with {@link PRESSES} taken as `GameView`'s ports take them. */
function scriptFor(seed: number, choice: LapRaceChoice, shadow: readonly ShadowFrame[]): Script {
  stubSeed(seed);
  const conditions = rideConditionsFor(riderMassFor(undefined).mass, DEFAULT_RIDING_POSITION);
  let ride = startLapRaceRide({
    choice,
    profile: CIRCUIT,
    conditions: lapRaceBotConditions(CIRCUIT, conditions),
    riderDistance: 0,
    lineOffset: lineOffsetAt(racingLine(CIRCUIT), 0),
    storage: undefined,
    riderMassKilograms: riderMassFor(undefined).mass,
  });
  vi.restoreAllMocks();
  if (ride === undefined) throw new Error('the circuit is a loop, so a race starts on it');
  const hits = new Set<string>();
  const steered: number[] = [];
  const offsets: number[] = [];
  let finishedFrame: number | undefined;
  shadow.forEach((frame, index) => {
    if (ride === undefined) return;
    if (frame.steps > 0) {
      ride = stepLapRaceRide(ride, {
        ticks: frame.steps,
        along: frame.along,
        riderWatts: frame.power,
      });
    }
    const me = ride.race.racers.find((entry) => entry.racer.id === LAP_RACE_RIDER_ID);
    for (const effect of me?.effects ?? []) {
      if (effect.rateMetresPerSecond < 0) hits.add(`${String(effect.fromMs)}`);
    }
    if (finishedFrame === undefined && me?.racer.finishedAtMs !== null) finishedFrame = index;
    steered.push(ride.input.steer.offset);
    offsets.push(me?.racer.raceOffset ?? 0);
    const asked = PRESSES.get(index);
    if (asked === 'item') ride = askRaceItem(ride);
    else if (asked !== undefined) ride = askRaceLane(ride, asked);
  });
  return { seed, ride, hits: hits.size, steered, offsets, finishedFrame };
}

let script: Script;

beforeAll(() => {
  const shadow = shadowRide(FRAMES);
  for (let seed = 1; seed < 200; seed += 1) {
    const found = scriptFor(seed, RACE, shadow);
    // #2665: and moved the rider off their effort distance, which the bots'
    // longer dwell and gust-only flight no longer do on every seed that hits twice.
    if (
      found.hits >= 2 &&
      found.finishedFrame !== undefined &&
      found.finishedFrame < FRAMES - 20 &&
      Math.min(...found.offsets) < -1
    ) {
      script = found;
      return;
    }
  }
  throw new Error('no seed hit the rider twice in a race finished inside the trace');
});

/** Mount the game, press Ride, and ride the scripted trace, pressing as the script says when racing. */
async function rideTheTrace(options: {
  readonly race: LapRaceChoice | undefined;
  readonly trainer?: GameTrainerPort | undefined;
  readonly drawn?: SceneFrame[] | undefined;
  readonly onFrame?: ((index: number) => Promise<void>) | undefined;
  readonly frames?: number | undefined;
  readonly route?: RidableRoute | undefined;
  readonly realistic?: { asked: number } | undefined;
  /** Filled with what each drawn frame's input said, by frame index. */
  readonly seen?: Map<number, DrawnInput> | undefined;
  readonly room?: Pick<Parameters<typeof GameView>[0], 'room' | 'roomId'> | undefined;
  readonly delivery?: boolean | undefined;
  /** The rider's power by the clock: {@link powerAt} unless given. */
  readonly power?: ((at: number) => number) | undefined;
  /** Tick *Pace me* and type this intensity on the chooser before the press (#1971). */
  readonly pacerIntensity?: string | undefined;
  /** The presses to make, {@link PRESSES} unless given. */
  readonly presses?: ReadonlyMap<number, SteerIntent | 'item'> | undefined;
  /** A view with no drawing context, so no frame is built: for a case that reads none (#2524). */
  readonly blind?: boolean | undefined;
  /** Leave the draft switch at the device's default, on (#2461); otherwise it is off. */
  readonly drafted?: boolean | undefined;
}): Promise<void> {
  stubSeed(script.seed);
  if (options.drafted !== true) localStorage.setItem(SOLO_DRAFT_STORAGE_KEY, 'off');
  mounted = await mount(
    <GameView
      port={port(options.route, options.power)}
      {...(options.trainer === undefined ? {} : { trainer: options.trainer })}
      renderer={() =>
        Promise.resolve(capturingRenderer(options.drawn ?? [], options.realistic, options.blind))
      }
      now={() => nowMs}
      {...(options.race === undefined
        ? {}
        : { lapRace: modelMode.on ? { ...options.race, aiBots: true } : options.race })}
      {...(modelMode.on ? { tactics: ATTACKING } : {})}
      {...(options.delivery === undefined ? {} : { delivery: options.delivery })}
      {...(options.room ?? {})}
    />,
  );
  await settle();
  if (options.pacerIntensity !== undefined) {
    const box = queryAll<HTMLInputElement>(mounted.container, 'input[type="checkbox"]').find(
      (input) => (input.closest('label')?.textContent ?? '').includes('pacer'),
    );
    expect(box).toBeDefined();
    await clickThrough(box);
    const field =
      mounted.container.querySelector<HTMLInputElement>('#oyl-game-pacer-intensity') ?? undefined;
    expect(field).toBeDefined();
    const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
    await act(async () => {
      descriptor?.set?.call(field, options.pacerIntensity);
      field?.dispatchEvent(new Event('input', { bubbles: true }));
      await Promise.resolve();
    });
  }
  await clickThrough(buttonStarting('Ride '));
  for (let index = 0; index < (options.frames ?? FRAMES); index += 1) {
    const built = inputs.length;
    await pump();
    const input = inputs.at(-1);
    if (inputs.length > built && input !== undefined) options.seen?.set(index, input);
    await options.onFrame?.(index);
    const asked = options.race === undefined ? undefined : (options.presses ?? PRESSES).get(index);
    if (asked !== undefined) await press(asked);
  }
  await settle();
}

/** What one scripted ride left. */
interface RideResult {
  readonly writes: readonly Write[];
  readonly drawn: readonly SceneFrame[];
  readonly inputs: ReadonlyMap<number, DrawnInput>;
  readonly said: readonly string[];
  readonly fields: readonly string[];
  readonly standings: string;
  readonly reached: readonly string[];
  /** The rider's draft `k` at each `advanceTo`, in order (#2461). */
  readonly trace: readonly number[];
}

/** How a ride is ridden beside its race: {@link rideTheTrace}'s options of the same names. */
interface RideOptions {
  readonly drafted?: boolean | undefined;
  /** A `k` trace to ride the rider at, one a call of `advanceTo`. */
  readonly replay?: readonly number[] | undefined;
  readonly frames?: number | undefined;
  /** A view with no drawing context, so no frame is built: for a case that reads none (#2524). */
  readonly blind?: boolean | undefined;
  /** Waited for half way through the ride. @see sharedRide */
  readonly halfWay?: (() => Promise<void>) | undefined;
}

/**
 * The scripted ride, start to *End ride*, with the network refused, read and
 * unmounted. With no race, the race's ordinary twin: standing on the line
 * through the countdown ({@link standingAt}).
 */
async function rideOnce(
  race: LapRaceChoice | undefined,
  options: RideOptions = {},
): Promise<RideResult> {
  pending = [];
  nowMs = START_MS;
  said.length = 0;
  inputs.length = 0;
  reached.length = 0;
  forbidTheNetwork();
  const trace: number[] = [];
  draftTrace.recorded = trace;
  draftTrace.replay = options.replay;
  const writes: Write[] = [];
  const drawn: SceneFrame[] = [];
  const seen = new Map<number, DrawnInput>();
  const standings = (): string =>
    mounted?.container.querySelector('.oyl-hud__standings')?.textContent ?? '';
  let midRace = '';
  await rideTheTrace({
    race,
    trainer: trainerPort(writes),
    drawn,
    seen,
    ...(race === undefined ? { power: standingAt } : {}),
    drafted: options.drafted,
    frames: options.frames,
    blind: options.blind,
    // Mid-race, half way round the first lap: every racer still riding.
    onFrame: (index) => {
      if (index === COUNTDOWN_FRAMES + 30) midRace = standings();
      return index === HALF_WAY ? (options.halfWay?.() ?? Promise.resolve()) : Promise.resolve();
    },
  });
  const read = { said: [...said], inputs: seen, fields: raceFields(), standings: midRace };
  await clickThrough(buttonStarting('End ride'));
  await clickThrough(endRideAnswer(document, 'End ride'));
  mounted?.unmount();
  mounted = undefined;
  draftTrace.recorded = undefined;
  draftTrace.replay = undefined;
  return { ...read, writes, drawn, reached: [...reached], trace };
}

/** How long the drafted rides of #2461 ride after the countdown: 40 s, a lap and a half of the loop. */
const DRAFTED_FRAMES = 80;

/**
 * How long D-3.6's draft-on case rides after the countdown (#2773): 20 s,
 * most of a lap, in which the grades written climb past 3 % and fall past
 * −5 %, as the whole trace's do. Profiled under --coverage at
 * {@link DRAFTED_FRAMES}, the case's drawn race took 1.1 s of its 1.8 s, the
 * blind race 0.45 s and the replay 0.19 s; at this, the drawn race 0.70 s of
 * 1.1 to 1.2 s. The rider sat in a bot's draft for 30 of its calls, and it
 * wrote the trainer 18 times.
 */
const DRAFT_ON_FRAMES = 40;

/**
 * A ride several cases read, ridden once: its first half by the case named
 * {@link HALF_WAY_CASE}, and the rest by the first case that reads it — #5173.
 * Whole, it was up to 4.7 s of one case's five under coverage on the CI runner.
 *
 * ⚠️ Half way it stops with its page mounted, so the hooks below leave
 * everything as it is from the one case to the next, and only then.
 */
function sharedRide(race: LapRaceChoice | undefined): {
  readonly toHalfWay: () => Promise<void>;
  readonly result: () => Promise<RideResult>;
} {
  let riding: Promise<RideResult> | undefined;
  let rideOn: (() => void) | undefined;
  let there: Promise<void> | undefined;
  const result = (): Promise<RideResult> => {
    riding ??= rideOnce(race);
    rideOn?.();
    if (stopped === result) stopped = undefined;
    return riding;
  };
  return {
    toHalfWay: async () => {
      there ??= new Promise<void>((arrived) => {
        const gate = new Promise<void>((open) => {
          rideOn = open;
        });
        riding = rideOnce(race, {
          halfWay: () => {
            stopped = result;
            arrived();
            return gate;
          },
        });
      });
      // A ride that fails before then fails this case, and never leaves it waiting.
      await Promise.race([there, riding]);
      expect(stopped).toBe(result);
    },
    result,
  };
}

/** The three shared rides. */
const plainRide = sharedRide(undefined);
const offRide = sharedRide(ITEMS_OFF);
const onRide = sharedRide(RACE);
const plain = plainRide.result;
const itemsOff = offRide.result;
const itemsOn = onRide.result;

/*
 * #2524, #1688's ruling (a slow case is made cheaper, never given a longer
 * timeout): the cases below are in the order that has each pay for at most
 * one of the shared rides. The ordinary ride's case comes first, so the
 * shadow's case rides only the race; the recorded rides are a case each.
 * Before, locally on an Apple M4 Pro at a load average of 13 to 23: the
 * shadow's case, paying for two rides, 2.2 s, and 3.7 s under --coverage;
 * the recorded pair 1.8 s, and 8.0 s under --coverage. After, at a load
 * average of 10 to 15: the ordinary ride's case 1.3 s, the shadow's 0.59 s,
 * D-2.1's 0.50 s and the recorded rides 0.68 s and 0.75 s; under --coverage
 * 2.1 s, 1.7 s, 1.5 s, 1.7 s and 1.7 s.
 */

describe('a solo lap race inside a game ride — #1906', () => {
  it('fixture: the shadow race hits the rider twice and finishes inside the trace', () => {
    expect(script.hits).toBeGreaterThanOrEqual(2);
    expect(script.finishedFrame).toBeLessThan(FRAMES - 20);
    // Items moved the rider off their effort distance, which is what D-2.1 is about.
    expect(Math.min(...script.offsets)).toBeLessThan(-1);
    expect(LAP_RACE_TICK_SECONDS).toBe(SIMULATION_STEP_SECONDS);
  });

  it(`${HALF_WAY_CASE} an ordinary ride`, async () => {
    await plainRide.toHalfWay();
  });

  it('runs nothing of a race without the option: no field, no bots, no pick-ups, nothing said', async () => {
    const ordinary = await plain();
    expect(ordinary.drawn.length).toBeGreaterThan(100);
    expect(ordinary.drawn.every((frame) => frame.lapRace === undefined)).toBe(true);
    // An ordinary ride's frame keeps the stylised world's own budget.
    for (const frame of ordinary.drawn) {
      expect(stylisedSceneDrawCallCeiling(frame)).toBe(STYLISED_SCENE_DRAW_CALLS);
    }
    expect([...ordinary.inputs.values()].every((input) => input.bots === undefined)).toBe(true);
    expect(ordinary.fields).toEqual([]);
    expect(ordinary.said.filter((text) => /^(Finished|Lap \d of \d done)/u.test(text))).toEqual([]);
  });

  it(`${HALF_WAY_CASE} the race`, async () => {
    await onRide.toHalfWay();
  });

  it('runs the race the shadow predicts: its finish said, its racers drawn, the rider drawn at the race position', async () => {
    const ride = await itemsOn();
    const ordinary = await plain();
    const me = script.ride.race.racers.find((entry) => entry.racer.id === LAP_RACE_RIDER_ID);
    if (me === undefined || me.racer.finishedAtMs === null)
      throw new Error('the shadow rider did not finish');
    // #2546: the race's clock started at Go, not at the press: its finish
    // time is the frame it was crossed on less the countdown.
    const finishedFrame = script.finishedFrame ?? Number.NaN;
    const raceClockThen = (finishedFrame + 1) * FRAME_MS - LAP_RACE_COUNTDOWN_MS;
    expect(me.racer.finishedAtMs).toBeLessThanOrEqual(raceClockThen);
    expect(me.racer.finishedAtMs).toBeGreaterThan(raceClockThen - FRAME_MS);
    // The finish the shadow predicts is the one the real ride says, once.
    const finishes = ride.said.filter((text) => text.startsWith('Finished, '));
    expect(script.ride.owed.finish).toMatch(/^Finished, \d of 8, in /u);
    expect(finishes).toEqual([script.ride.owed.finish]);
    // A hit and a lap were said through the one region.
    expect(
      ride.said.some((text) => /^(Hit by a crosswind gust|Rode through a puddle)/u.test(text)),
    ).toBe(true);
    expect(ride.said.some((text) => text.startsWith('Lap 1 of 2 done.'))).toBe(true);
    // The standings name the bots by pace (#2455) and give W/kg, the rider's own included, never watts.
    expect(ride.standings).toContain(
      botName(botFieldPaces(script.seed, RACE.bots)[0]?.style ?? 'even', 1),
    );
    const perKilogram = [...ride.standings.matchAll(/(\d+\.\d) W\/kg/gu)].map((each) =>
      Number(each[1]),
    );
    expect(perKilogram.length).toBeGreaterThan(1);
    // A W/kg a person or a bot of these tiers rides at, never a figure in watts.
    for (const value of perKilogram) expect(value).toBeGreaterThan(1);
    for (const value of perKilogram) expect(value).toBeLessThan(8);
    expect(ride.standings).not.toMatch(/\d W\b(?!\/)/u);
    // The HUD's place field says the rider is over the line.
    expect(ride.fields.some((text) => text.startsWith('Place') && text.includes('Finished'))).toBe(
      true,
    );
    // Every drawn frame carried the race and its seven bots' inputs.
    expect(ride.drawn.length).toBeGreaterThan(100);
    expect(ride.drawn.every((frame) => frame.lapRace !== undefined)).toBe(true);
    // So every frame of the race is held to its own ceiling (#1903, ADR 0060 D-10.2).
    for (const frame of ride.drawn) {
      expect(stylisedSceneDrawCallCeiling(frame)).toBe(LAP_RACE_SCENE_DRAW_CALLS);
    }
    const drawnInputs = [...ride.inputs.values()];
    expect(drawnInputs.every((input) => input.bots !== undefined)).toBe(true);
    expect(drawnInputs.some((input) => input.bots === 7)).toBe(true);
    expect(ride.drawn[0]?.lapRace?.pickUps.length).toBeGreaterThan(0);
    expect(ride.inputs.size).toBeGreaterThan(100);
    for (const [index, input] of ride.inputs) {
      // Steered as the shadow steered: each frame's lateral, from the race's own steering.
      expect(input.steeredLateral, `frame ${String(index)}`).toBe(script.steered[index]);
      // Drawn at effort distance plus race offset: where the ordinary ride
      // drew the rider, moved by the shadow's offset, on the same odometer.
      const was = ordinary.inputs.get(index);
      expect(input.odometer, `frame ${String(index)}`).toBe(was?.odometer);
      expect(input.riderDistance - (was?.riderDistance ?? Number.NaN)).toBeCloseTo(
        script.offsets[index] ?? Number.NaN,
        9,
      );
    }
    // The offset was not nought throughout: some frame drew the rider off their odometer.
    expect(script.offsets.some((offset) => Math.abs(offset) > 1)).toBe(true);
  });

  it(`${HALF_WAY_CASE} the race with items off`, async () => {
    await offRide.toHalfWay();
  });

  it('sends the trainer the same writes, each grade at the same time, as an ordinary ride, a race with items off and one with the rider hit (D-2.1)', async () => {
    const ordinary = await plain();
    const off = await itemsOff();
    const on = await itemsOn();
    // Non-vacuity: the road climbs and falls, the writes are many, and the
    // items-on race moved the rider off their effort distance.
    expect(ordinary.writes.length).toBeGreaterThan(30);
    const grades = ordinary.writes.map((each) => each.parameters.grade);
    expect(Math.max(...grades)).toBeGreaterThan(1);
    expect(Math.min(...grades)).toBeLessThan(-1);
    // #2546: and written both while the countdown held the rider on the
    // line, the line's grade, and after Go.
    const goAt = START_MS + LAP_RACE_COUNTDOWN_MS;
    expect(ordinary.writes.filter((each) => each.atMs <= goAt).length).toBeGreaterThan(0);
    expect(ordinary.writes.filter((each) => each.atMs > goAt).length).toBeGreaterThan(30);
    // The items-off race ran, and drew no pick-up point: nothing is picked up there.
    expect(off.drawn.every((frame) => frame.lapRace !== undefined)).toBe(true);
    expect(off.drawn.every((frame) => frame.lapRace?.pickUps.length === 0)).toBe(true);
    expect(on.drawn.some((frame) => (frame.lapRace?.pickUps.length ?? 0) > 0)).toBe(true);
    expect(script.hits).toBeGreaterThanOrEqual(2);
    expect(off.writes).toStrictEqual(ordinary.writes);
    expect(on.writes).toStrictEqual(ordinary.writes);
  });

  it('with the draft on, sends the trainer the same writes, each grade at the same time, as an ordinary ride ridden at the race’s k step for step, items off and on (ADR 0067 D-3.6)', async () => {
    // The device's default, the switch on: every racer drafts, the rider
    // included. Over the first twenty seconds after Go, which is cheaper than
    // the whole trace and still writes grades that climb and fall (#1688,
    // #2773: no timeout; DRAFT_ON_FRAMES says what it cost).
    // The items-off race draws; the items-on race and the replay ride blind,
    // as #2524 rides the cases that read no frame. The drawn ride is this draft
    // source's drawing-view check (`blind-view-wiring.test.tsx`'s header): a
    // frame-to-trainer coupling that exists only in a drafted lap race makes it
    // write other than the blind replay. Drawn, all three rides took 1.0 to
    // 2.4 s under coverage on CI, as #2534's review measured them.
    //
    // #2546: the race holds the rider on the line through the countdown, and
    // its simulation is first advanced on Go's own frame; the ordinary ride
    // stands still on the line at 0 W (`standingAt`) and is advanced on every
    // frame. So the replay rides alone (`k` 1) through the countdown's frames
    // before Go's, then the race's trace from Go's frame on, call for call.
    const frames = COUNTDOWN_FRAMES + DRAFT_ON_FRAMES;
    const off = await rideOnce(ITEMS_OFF, { drafted: true, frames });
    const on = await rideOnce(RACE, { drafted: true, frames, blind: true });
    // Items move race offsets and never effort distances, which is all the
    // draft reads (D-3.2): one `k` trace for both, so one ordinary ride.
    expect(on.trace).toStrictEqual(off.trace);
    expect(off.trace).toHaveLength(frames - (COUNTDOWN_FRAMES - 1));
    // The items-off race is the drawn ride the frame-leak check rests on, and
    // it drew past Go: a ride that stopped drawing would leave nothing to leak.
    expect(off.drawn.length).toBeGreaterThan(COUNTDOWN_FRAMES);
    const aligned = [...Array<number>(COUNTDOWN_FRAMES - 1).fill(1), ...off.trace];
    // An ordinary ride, no race, ridden at the races' `k` trace.
    const replay = await rideOnce(undefined, { replay: aligned, frames, blind: true });
    // Non-vacuity: the rider sat in a bot's draft for a good part of the race,
    // the replay rode at it, and the road's grades climb and fall.
    expect(off.trace.filter((k) => k < 0.9).length).toBeGreaterThan(20);
    expect(replay.trace).toStrictEqual(aligned);
    // A write about every 1.1 s ridden: 18 over DRAFT_ON_FRAMES.
    expect(off.writes.length).toBeGreaterThan(15);
    const grades = off.writes.map((each) => each.parameters.grade);
    expect(Math.max(...grades)).toBeGreaterThan(1);
    expect(Math.min(...grades)).toBeLessThan(-1);
    // Every grade written, and its time, is an ordinary ride's at that `k`.
    expect(off.writes).toStrictEqual(replay.writes);
    expect(on.writes).toStrictEqual(replay.writes);
  });

  it('with AI bots riding ADR 0073’s free moves, sends the trainer the same writes as an ordinary ride (D-2.1, ADR 0071 D-8.2)', async () => {
    const ordinary = await plain();
    // Blind, as #2524 rides a case that reads no frame.
    const model = await inModelMode(() => rideOnce(ITEMS_OFF, { blind: true }));
    // Non-vacuity: the instance was asked again and again, and the race kept
    // a log of decisions it rode, with the ride.
    expect(modelMode.decided).toBeGreaterThan(10);
    expect(modelMode.kept).toHaveLength(1);
    expect(decisionsKept()).toBe(modelMode.decided);
    expect(model.writes.length).toBeGreaterThan(30);
    expect(model.writes).toStrictEqual(ordinary.writes);
  });

  it.each(['easy', 'tempo', 'threshold', 'all-out'] as const)(
    'with AI bots told to ride every free move %s, sends the trainer the same writes as an ordinary ride (ADR 0073 D-2.5)',
    async (effort) => {
      const ordinary = await plain();
      modelMode.effort = effort;
      try {
        const model = await inModelMode(() => rideOnce(ITEMS_OFF, { blind: true }));
        expect(modelMode.decided).toBeGreaterThan(10);
        expect(modelMode.kept[0]?.log.some((e) => e.moves?.[0]?.effort === effort)).toBe(true);
        expect(model.writes.length).toBeGreaterThan(30);
        expect(model.writes).toStrictEqual(ordinary.writes);
      } finally {
        modelMode.effort = undefined;
      }
    },
  );

  it('with AI bots and the draft on, sends the trainer an ordinary ride’s writes at the race’s k, and the model moved the k (ADR 0067 D-3.6, ADR 0071 D-8.2)', async () => {
    const frames = COUNTDOWN_FRAMES + DRAFTED_FRAMES;
    const seeded = await rideOnce(ITEMS_OFF, { drafted: true, frames, blind: true });
    const model = await inModelMode(() =>
      rideOnce(ITEMS_OFF, { drafted: true, frames, blind: true }),
    );
    expect(modelMode.decided).toBeGreaterThan(5);
    expect(decisionsKept()).toBe(modelMode.decided);
    // Non-vacuity: the model's moves changed the draft the rider rode at,
    // which is the one way a bot reaches the rider's ride at all.
    expect(model.trace).not.toStrictEqual(seeded.trace);
    expect(model.trace.some((k) => k < 1)).toBe(true);
    const aligned = [...Array<number>(COUNTDOWN_FRAMES - 1).fill(1), ...model.trace];
    const replay = await rideOnce(undefined, { replay: aligned, frames, blind: true });
    expect(replay.trace).toStrictEqual(aligned);
    expect(model.writes.length).toBeGreaterThan(30);
    expect(model.writes).toStrictEqual(replay.writes);
  });

  it('runs a whole race with every network primitive refused, and reaches none (D-7.3)', async () => {
    const on = await itemsOn();
    const off = await itemsOff();
    expect(on.said.filter((text) => text.startsWith('Finished, '))).toHaveLength(1);
    expect(on.reached).toEqual([]);
    expect(off.reached).toEqual([]);
  });

  it('ends the race cleanly when End ride comes mid-race, and the next ride starts a fresh one', async () => {
    const rejected: unknown[] = [];
    const onRejection = (reason: unknown): void => {
      rejected.push(reason);
    };
    process.on('unhandledRejection', onRejection);
    try {
      // Past the first lap's line, on the last lap.
      await rideTheTrace({ race: RACE, frames: COUNTDOWN_FRAMES + 70, blind: true });
      expect(raceFields()[0]).toMatch(/Lap 2 of 2/u);
      await clickThrough(buttonStarting('End ride'));
      await clickThrough(endRideAnswer(document, 'End ride'));
      // Back on the picker: no race on the screen, and no frame asked for.
      expect(raceFields()).toEqual([]);
      expect(buttonStarting('Ride ')).toBeDefined();
      pending = [];
      for (let index = 0; index < 5; index += 1) await settle();
      expect(pending).toEqual([]);
      // A new ride is a new race, on its line: lap 1 again, nobody finished.
      stubSeed(script.seed);
      await clickThrough(buttonStarting('Ride '));
      await pump();
      await pump();
      const fields = raceFields();
      expect(fields).toHaveLength(2);
      expect(fields[0]).toMatch(/Lap 1 of 2/u);
      await clickThrough(buttonStarting('End ride'));
      await clickThrough(endRideAnswer(document, 'End ride'));
      for (let index = 0; index < 5; index += 1) await settle();
      expect(rejected).toEqual([]);
    } finally {
      process.off('unhandledRejection', onRejection);
    }
  });

  it('runs no race on a ride in a room, which is solo’s alone (D-7.3, D-8)', async () => {
    const clock = new ManualClock();
    const room = new ScriptedRoom();
    const drawn: SceneFrame[] = [];
    await rideTheTrace({
      race: RACE,
      drawn,
      frames: 8,
      room: {
        room: roomPortOver(() => room.link(), { timers: clock, now: () => nowMs }),
        roomId: 'room-1',
      },
    });
    expect(drawn.length).toBeGreaterThan(0);
    expect(drawn.every((frame) => frame.lapRace === undefined)).toBe(true);
    expect(raceFields()).toEqual([]);
  });

  it('runs no race on a ride running a Delivery round, one mode a ride', async () => {
    const drawn: SceneFrame[] = [];
    await rideTheTrace({ race: RACE, delivery: true, drawn, frames: 6 });
    expect(drawn.length).toBeGreaterThan(0);
    expect(drawn.every((frame) => frame.lapRace === undefined)).toBe(true);
    expect(raceFields()).toEqual([]);
  });

  it('starts the race with the device’s assisted setting: items off and gentler bots (#1905)', async () => {
    localStorage.setItem(
      LAP_RACE_ASSIST_STORAGE_KEY,
      JSON.stringify({ itemsOff: true, autoUse: false, noKnockBack: false, gentlerBots: true }),
    );
    // Past the countdown, so the bots are riding and have a figure each.
    await rideTheTrace({ race: RACE, frames: COUNTDOWN_FRAMES + 6, blind: true });
    // Items off: the place field and no item field.
    expect(raceFields()).toHaveLength(1);
    // One tier below the chosen 'hard', read off the bots' figures (#2455: a
    // bot is named by its pace, not its tier). Since #2458 a bot starts with
    // its whole W′ and goes harder up the opening climb, never over its
    // tier's surge ceiling and never under its −20 % floor: Brisk's figures
    // lie between 2.2 and 4.2 W/kg. On the climb they are on here, Hard bots
    // ride over 4.2, and a bot assisted two tiers down, to Steady, rides at
    // most 3.0; the field rides over 3.0, which rules Steady out.
    const figures = queryAll<HTMLElement>(
      mounted?.container ?? document,
      '.oyl-hud__standings-line:not(.oyl-hud__standings-line--you)',
    )
      .map((line) => /(\d+\.\d) W\/kg/u.exec(line.textContent ?? '')?.[1])
      .filter((figure): figure is string => figure !== undefined)
      .map(Number);
    expect(figures.length).toBeGreaterThanOrEqual(RACE.bots);
    expect(Math.max(...figures)).toBeLessThanOrEqual(
      BOT_TIER_WATTS_PER_KILOGRAM.brisk * BOT_PLAN_SURGE_CEILING + 1e-9,
    );
    expect(Math.max(...figures)).toBeGreaterThan(
      BOT_TIER_WATTS_PER_KILOGRAM.steady * BOT_PLAN_SURGE_CEILING,
    );
    // Brisk's own floor, the figure rounded to a tenth, rules out Steady.
    expect(Math.min(...figures)).toBeGreaterThanOrEqual(
      Math.floor(BOT_TIER_WATTS_PER_KILOGRAM.brisk * 0.8 * 10) / 10,
    );
  });

  it('names every bot of a full field in the standings, on every frame, the rider last on the line (#2328)', async () => {
    expect(RACE.bots).toBe(LAP_RACE_MOST_BOTS);
    // #2455: each bot named by the pace the race's seed dealt it.
    const bots = botFieldPaces(script.seed, RACE.bots).map((pace, index) =>
      botName(pace.style, index + 1),
    );
    /** The names on the standings' lines, as the rider reads them, frame by frame. */
    const read: string[][] = [];
    await rideTheTrace({
      race: RACE,
      frames: 40,
      blind: true,
      onFrame: () => {
        read.push(
          queryAll<HTMLElement>(
            mounted?.container ?? document,
            '.oyl-hud__standings .oyl-hud__standings-who',
          ).map((each) => each.textContent ?? ''),
        );
        return Promise.resolve();
      },
    });
    // On the line the rider is behind the whole field: #2328's screenshot.
    expect(read[0]?.at(-1)).toBe('You');
    expect(read).toHaveLength(40);
    read.forEach((names, frame) => {
      expect([...names].sort(), `frame ${String(frame)}`).toEqual([...bots, 'You'].sort());
    });
    const summary = mounted?.container.querySelector('.oyl-hud__standings-summary')?.textContent;
    expect(summary).toMatch(/^You are \d of 8\.$/u);
  });

  it('draws a hit steady under reduced motion (WCAG 2.3.1)', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(prefers-reduced-motion: reduce)',
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
    const drawn: SceneFrame[] = [];
    await rideTheTrace({ race: RACE, drawn, frames: COUNTDOWN_FRAMES + 80 });
    const hits = drawn.flatMap((frame) => frame.markers.flatMap((marker) => marker.hit ?? []));
    expect(hits.length).toBeGreaterThan(5);
    for (const hit of hits) expect(hit).toEqual({ glow: HIT_GLOW_MEAN, scale: 1, spin: 0 });
  });

  it('takes no lane or item press while the ride is paused, and the next ones once it rides again', async () => {
    await rideTheTrace({ race: RACE, frames: COUNTDOWN_FRAMES + 40, presses: new Map() });
    // The item held, without the warning under it (`LAP_RACE_TEXT.warning`),
    // which follows the other racers' puddles and changes while the rider waits.
    const item = (): string =>
      Object.values(LAP_RACE_TEXT.warning)
        .reduce((text, warning) => text.replace(warning, ''), raceFields()[1] ?? '')
        .trim();
    const lateral = (): number | undefined => inputs.at(-1)?.steeredLateral;
    const holding = item();
    // Past the first pick-up point, so the rider holds something to use.
    expect(holding).toMatch(/^Item(?!None)/u);
    const line = lateral();
    await clickThrough(buttonStarting('Pause'));
    await press('lane-left');
    await press('item');
    await clickThrough(buttonStarting('Resume'));
    for (let index = 0; index < 8; index += 1) await pump();
    // Neither was taken: the same item held, and the rider still on their line.
    expect(item()).toBe(holding);
    expect(lateral()).toBe(line);
    // Riding again, both are.
    await press('lane-left');
    await press('item');
    // Read as soon as it changes: a pick-up point a few frames on can hand the
    // rider the same kind again, which would read as never used.
    for (let index = 0; index < 8 && item() === holding; index += 1) await pump();
    expect(item()).not.toBe(holding);
    expect(lateral()).toBeLessThan((line ?? 0) - 1);
  });

  it('draws a lane change swaying toward the move, and still again once the rider is in the lane (#2456)', async () => {
    await rideTheTrace({ race: RACE, frames: 40, presses: new Map() });
    const sway = (): number | undefined => inputs.at(-1)?.steeredSway;
    // In a lane, nothing sways.
    expect(sway()).toBe(0);
    await press('lane-left');
    const pressed = inputs.length;
    // A 60 Hz screen, a second of it: the move, and the sway settling after it.
    for (let index = 0; index < 60; index += 1) await pump(1000 / 60);
    const swayed = inputs.slice(pressed).map((each) => each.steeredSway ?? Number.NaN);
    expect(Math.min(...swayed)).toBeLessThan(-1);
    expect(Math.max(...swayed)).toBeLessThanOrEqual(0);
    expect(sway()).toBe(0);
    // #2494: the bars turned left into the move and back out of it, then
    // only as far as the circuit's bend under the rider asks: a degree or two.
    const steers = inputs.slice(pressed).map((each) => each.steer ?? 0);
    expect(Math.min(...steers)).toBeLessThan(-0.1);
    expect(Math.max(...steers)).toBeGreaterThan(0.1);
    // Into the move first, left: the max and min above are symmetric, so a
    // sway rate of the wrong sign would pass them.
    expect(steers.find((each) => Math.abs(each) > 0.1)).toBeLessThan(0);
    expect(Math.abs(inputs.at(-1)?.steer ?? 0)).toBeLessThan(0.05);
  });

  it('runs no race on a route that is not a loop: an ordinary ride', async () => {
    const drawn: SceneFrame[] = [];
    const road: RidableRoute = { ...ROUTE, id: 'out', profile: northRoute(800, () => 0) };
    await rideTheTrace({ race: RACE, frames: 6, drawn, route: road });
    expect(drawn.length).toBeGreaterThan(0);
    expect(drawn.every((frame) => frame.lapRace === undefined)).toBe(true);
    expect(raceFields()).toEqual([]);
  });

  it('rides a race in the realistic world when Settings chose it, and in the stylised when not (#1971)', async () => {
    writeRealisticWorldChoice(localStorage, true);
    const realistic = { asked: 0 };
    const drawn: SceneFrame[] = [];
    await rideTheTrace({ race: RACE, frames: 4, drawn, realistic });
    expect(raceFields().length).toBe(2);
    expect(realistic.asked).toBe(1);
    // Still a race: its pieces are on the frames the realistic world is handed.
    expect(drawn.some((frame) => frame.lapRace !== undefined)).toBe(true);
    mounted?.unmount();
    mounted = undefined;
    // The control: the same race with the stylised world chosen asks for nothing.
    writeRealisticWorldChoice(localStorage, false);
    pending = [];
    nowMs = START_MS;
    const stylised = { asked: 0 };
    await rideTheTrace({ race: RACE, frames: 4, realistic: stylised });
    expect(raceFields().length).toBe(2);
    expect(stylised.asked).toBe(0);
  });

  it('drops the pacer from a race, so the frame is the one the ceiling was measured on (#1971)', async () => {
    writeRealisticWorldChoice(localStorage, true);
    const seen = new Map<number, DrawnInput>();
    const drawn: SceneFrame[] = [];
    await rideTheTrace({ race: RACE, frames: 4, drawn, seen, pacerIntensity: '2' });
    expect(drawn.some((frame) => frame.lapRace !== undefined)).toBe(true);
    expect([...seen.values()].every((input) => input.pacer === undefined)).toBe(true);
    mounted?.unmount();
    mounted = undefined;
    // The control: the same chooser, the same pacer, no race, and the pacer rides.
    // #5057: switched on afresh, as the first ride's was, and not as the device kept it.
    localStorage.removeItem(PACER_STORAGE_KEY);
    pending = [];
    nowMs = START_MS;
    inputs.length = 0;
    const ordinary = new Map<number, DrawnInput>();
    await rideTheTrace({ race: undefined, frames: 4, seen: ordinary, pacerIntensity: '2' });
    expect([...ordinary.values()].some((input) => input.pacer !== undefined)).toBe(true);
  });

  it('keeps the realistic world on a ride in a room, which runs no race (D-7.3, D-10)', async () => {
    writeRealisticWorldChoice(localStorage, true);
    const clock = new ManualClock();
    const room = new ScriptedRoom();
    const realistic = { asked: 0 };
    const drawn: SceneFrame[] = [];
    await rideTheTrace({
      race: RACE,
      frames: 4,
      drawn,
      realistic,
      room: {
        room: roomPortOver(() => room.link(), { timers: clock, now: () => nowMs }),
        roomId: 'room-1',
      },
    });
    expect(drawn.length).toBeGreaterThan(0);
    expect(drawn.every((frame) => frame.lapRace === undefined)).toBe(true);
    expect(realistic.asked).toBe(1);
  });

  it.each([
    ['no bots', { ...RACE, bots: 0 }],
    ['too many bots', { ...RACE, bots: LAP_RACE_MOST_BOTS + 1 }],
    ['part of a bot', { ...RACE, bots: 1.5 }],
    ['no laps', { ...RACE, laps: 0 }],
    ['part of a lap', { ...RACE, laps: 1.5 }],
  ])(
    'rides an ordinary ride for a choice that cannot be raced (%s), and throws nothing',
    async (_name, choice) => {
      const rejected: unknown[] = [];
      const onRejection = (reason: unknown): void => {
        rejected.push(reason);
      };
      process.on('unhandledRejection', onRejection);
      try {
        writeRealisticWorldChoice(localStorage, true);
        const realistic = { asked: 0 };
        const drawn: SceneFrame[] = [];
        const writes: Write[] = [];
        await rideTheTrace({
          race: choice,
          frames: 6,
          drawn,
          realistic,
          trainer: trainerPort(writes),
        });
        // The ride runs, as an ordinary one: drawn, on the rider's world, and
        // written to the trainer, with no race on the screen or in a frame.
        expect(drawn.length).toBeGreaterThan(0);
        expect(drawn.every((frame) => frame.lapRace === undefined)).toBe(true);
        expect(raceFields()).toEqual([]);
        expect(realistic.asked).toBe(1);
        expect(writes.length).toBeGreaterThan(0);
        expect(buttonStarting('End ride')).toBeDefined();
        for (let index = 0; index < 5; index += 1) await settle();
        expect(rejected).toEqual([]);
      } finally {
        process.off('unhandledRejection', onRejection);
      }
    },
  );
});

// ---------------------------------------------------------------------------

/** What the store gave back for a recorded ride. */
interface Recorded {
  readonly power: readonly (number | undefined)[];
  readonly cadence: readonly (number | undefined)[];
  readonly heartRate: readonly (number | undefined)[];
  readonly speed: readonly (number | undefined)[];
  readonly distance: number;
  readonly movingSeconds: number;
  readonly laps: readonly unknown[];
}

describe('the recorded ride is unchanged by a lap race — #1906 (D-2.4)', () => {
  /** The scripted ride, recorded by the real ride controller against the #44 simulator, and saved. */
  async function recordedRide(race: LapRaceChoice | undefined): Promise<{
    readonly recorded: Recorded;
    readonly fields: readonly string[];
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
    await rideTheTrace({
      race,
      trainer: gameTrainerPortOver(controller),
      // #2546: the race's ordinary twin stands on the line through the countdown.
      ...(race === undefined ? { power: standingAt } : {}),
      blind: true,
      // The bench keeps whole seconds, so it runs one a frame: twice the
      // game's clock, which both rides share, and fine enough that a lap line
      // crossed a frame later is a lap a second longer (the race offset's
      // mutation in the pull request).
      onFrame: async () => {
        await act(async () => {
          bench.advance(seconds(1));
          await controller.tick(bench.now);
        });
      },
    });
    const fields = raceFields();
    await act(async () => {
      controller.armStop();
      await controller.confirmStop();
    });
    for (let index = 0; index < 10; index += 1) await settle();
    expect(controller.getSnapshot().saveState).toBe('saved');
    const [activity, streams, lapRows] = await harness.read(async (store) => [
      await store.getActivity(ATHLETE_A, activityId('the-ride')),
      await store.getStreamSet(ATHLETE_A, activityId('the-ride')),
      await store.listLaps(ATHLETE_A, activityId('the-ride')),
    ]);
    controller.dispose();
    await harness.destroy();
    mounted?.unmount();
    mounted = undefined;
    if (activity === undefined || streams === undefined) throw new Error('the ride was not saved');
    const { channels } = streams;
    return {
      fields,
      recorded: {
        power: [...(channels.power ?? [])],
        cadence: [...(channels.cadence ?? [])],
        heartRate: [...(channels.heartRate ?? [])],
        speed: [...(channels.speed ?? [])],
        distance: activity.distance,
        movingSeconds: activity.movingTime,
        laps: lapRows,
      },
    };
  }

  /** Each recorded ride, ridden once by the first case that asks: a case pays for one. */
  let withoutRide: ReturnType<typeof recordedRide> | undefined;
  let racedRide: ReturnType<typeof recordedRide> | undefined;
  const recordedWithout = (): ReturnType<typeof recordedRide> =>
    (withoutRide ??= recordedRide(undefined));
  const recordedRaced = (): ReturnType<typeof recordedRide> => (racedRide ??= recordedRide(RACE));

  it('stores a ride with power, distance, moving time and both laps of the loop in it, with no race', async () => {
    const without = await recordedWithout();
    expect(without.recorded.power.length).toBeGreaterThan(30);
    expect(without.recorded.distance).toBeGreaterThan(0);
    expect(without.recorded.movingSeconds).toBeGreaterThan(30);
    expect(without.recorded.laps.length).toBeGreaterThanOrEqual(2);
    expect(without.fields).toEqual([]);
  });

  it('stores the same power, cadence, heart rate, speed, distance, moving time and laps with the race as without it', async () => {
    const without = await recordedWithout();
    const raced = await recordedRaced();
    // Non-vacuity: a ride was recorded with power, distance and both laps of
    // the loop in it, and the second ran its race to the line while it was.
    expect(without.recorded.power.length).toBeGreaterThan(30);
    expect(without.recorded.distance).toBeGreaterThan(0);
    expect(without.recorded.movingSeconds).toBeGreaterThan(30);
    expect(without.recorded.laps.length).toBeGreaterThanOrEqual(2);
    expect(without.fields).toEqual([]);
    expect(raced.fields.some((text) => text.includes('Finished'))).toBe(true);
    expect(raced.recorded).toStrictEqual(without.recorded);
    // #2546, the owner's ruling of 2026-11-12: the countdown's seconds are
    // in the recorded ride, as the trainer reported them. The bench keeps a
    // second a frame, so they are its first COUNTDOWN_FRAMES seconds: power
    // and speed in every one after the first sample, and every one of them
    // moving time — a rider pedalling a trainer on the line is moving on it.
    const countdown = raced.recorded.power.slice(1, COUNTDOWN_FRAMES + 1);
    expect(countdown).toHaveLength(COUNTDOWN_FRAMES);
    for (const power of countdown) expect(power).toBeGreaterThan(0);
    for (const speed of raced.recorded.speed.slice(1, COUNTDOWN_FRAMES + 1)) {
      expect(speed).toBeGreaterThan(0);
    }
    expect(raced.recorded.movingSeconds).toBe(raced.recorded.power.length - 1);
  });
});
