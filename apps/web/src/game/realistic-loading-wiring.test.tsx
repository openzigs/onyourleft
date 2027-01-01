// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * #4362, the owner's ruling of 2026-12-14: **a realistic ride waits on a
 * loading screen until its world is ready, and starts nothing before.** Until
 * #4362 it started in the stylised world, with the clock, the recording and
 * the trainer running, and swapped to the realistic world seconds later
 * (#475), stalling while it was prepared (#2663).
 *
 * The real `GameView`, simulation, gradient session and trainer port. The
 * doubles are the store behind `GamePort`, the ride controller under the port
 * (it counts the recordings started, the laps begun and the grades written),
 * the clock, and the renderer: its `loadRealisticWorld` and every `prepare`
 * are promises the test settles, and its view writes down every call
 * `GameView` makes on it with the world a real view would be drawing then
 * (`three-renderer.ts` §`#applyWorld`).
 *
 * ⚠️ What this cannot say: how long a real `prepare` takes, or that the
 * first frame after it is cheap — the tablet's moving-ride frame check is
 * that, and #4362 keeps it as an owner's criterion.
 */

import { act, type ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  altitudeMetres,
  degreesLatitude,
  degreesLongitude,
  geographicPosition,
  kilograms,
  routeProfile,
  watts,
  type RoutePoint,
} from '@onyourleft/domain';
import type { SimulationParameters } from '@onyourleft/sensors/protocol';

import { rideLeave, RideLeaveContext, type RideLeave } from '../shell/ride-leave';
import { mount, queryAll, settle, type Mounted } from '../testing/mount';
import { roomPortOver } from '../net/room-port';
import { flush, ManualClock, ScriptedRoom } from '../net/testing';
import type { CourseLineEvent } from '../recording/laps';

import { GameView, type GamePort, type RidableRoute } from './GameView';
import type { GameRenderer } from './port';
import {
  REALISTIC_LADDER,
  REALISTIC_SETTLING_SAMPLES,
  SUSTAINED_SAMPLES,
  type QualitySettings,
} from './quality';
import {
  REALISTIC_WORLD_LEFT_NOTICE,
  realisticWorldNotice,
  type RealisticWorldOutcome,
} from './realistic-assets';
import {
  REALISTIC_LOADING_TEXT,
  SIMPLE_WORLD_OFFERED_AFTER_MS,
  START_SIMPLE_TEXT,
} from './realistic-start';
import { GameSimulation } from './simulation';
import { gameTrainerPortOver, type GameTrainerPort, type GradientTrainer } from './trainer-port';
import { writeRealisticWorldChoice } from './world-preference';

/** A climb of about 1 km at 5 %, so every grade the trainer is sent is not nought. */
function hillRoute(): RidableRoute {
  const points: RoutePoint[] = [];
  for (let index = 0; index <= 100; index += 1) {
    points.push({
      position: geographicPosition(
        degreesLatitude(51.5 + (index * 10) / 111_320),
        degreesLongitude(-0.12),
      ),
      elevation: altitudeMetres(10 + index * 0.5),
    });
  }
  return { id: 'route-hill', name: 'Hill', profile: routeProfile(points), attempts: 0 };
}

const PORT: GamePort = {
  listRoutes: () => Promise.resolve([hillRoute()]),
  loadGhost: () => Promise.resolve(undefined),
  readSensors: () => ({
    rider: { power: watts(220), live: true, paired: true },
    cadence: { value: 88, live: true, paired: true },
    heartRate: { value: 140, live: true, paired: true },
  }),
};

type World = QualitySettings['world'];

/** One call `GameView` made on the renderer or its view, with the world drawn then. */
type Call =
  | { readonly kind: 'create'; readonly world: World }
  | { readonly kind: 'prepare'; readonly world: World }
  | { readonly kind: 'render'; readonly world: World }
  | { readonly kind: 'setQuality'; readonly world: World };

/** What reached the ride controller under the trainer port. */
interface Controller {
  readonly written: SimulationParameters[];
  readonly laps: CourseLineEvent[];
  recordings: number;
}

let calls: Call[] = [];
let asked = 0;
/** The signal each ask handed the renderer's load — #4375. */
let signals: (AbortSignal | undefined)[] = [];
let answer: (outcome: RealisticWorldOutcome) => void = () => undefined;
let refuse: (error: unknown) => void = () => undefined;
let prepares: (() => void)[] = [];
/**
 * Whether the view has a context to draw with. A ride is handed no frame for one
 * that has none (#2524), and everything else of it goes on: the ladder too.
 */
let hasContext = true;
let controller: Controller = { written: [], laps: [], recordings: 0 };
let pending: FrameRequestCallback[] = [];
let mounted: Mounted | undefined;
let roomClock = new ManualClock();
let nowMs = 0;
/** The loading screen's offer, caught rather than waited twenty seconds for. */
let offers: { readonly run: () => void; readonly delay: number | undefined }[] = [];

/** A renderer whose world and every `prepare` settle when the test says. */
function renderer(): GameRenderer {
  let loaded = false;
  return {
    loadRealisticWorld: (signal) => {
      asked += 1;
      signals.push(signal);
      return new Promise<RealisticWorldOutcome>((resolve, reject) => {
        answer = (outcome) => {
          loaded = outcome.loaded;
          resolve(outcome);
        };
        refuse = reject;
      });
    },
    create: (_canvas, settings) => {
      let wanted = settings.world;
      const drawing = (): World => (loaded && wanted === 'realistic' ? 'realistic' : 'stylised');
      calls.push({ kind: 'create', world: drawing() });
      return {
        get hasContext() {
          return hasContext;
        },
        prepare: () => {
          calls.push({ kind: 'prepare', world: drawing() });
          return new Promise<void>((resolve) => {
            prepares.push(resolve);
          });
        },
        render: () => {
          calls.push({ kind: 'render', world: drawing() });
        },
        setQuality: (next: QualitySettings) => {
          wanted = next.world;
          calls.push({ kind: 'setQuality', world: drawing() });
        },
        setRiderKit: () => undefined,
        setSeason: () => undefined,
        resize: () => undefined,
        destroy: () => undefined,
      };
    },
  };
}

/**
 * A trainer that has granted control and can simulate, over a controller that
 * records — or, `refused`, one that never grants control, so the ride has a
 * road notice to say on its first frame (#445).
 */
function trainer(recording?: Promise<boolean>, refused = false): GameTrainerPort {
  const control: GradientTrainer = {
    setSimulationParameters: async (parameters) => {
      controller.written.push(parameters);
      return Promise.resolve();
    },
    letGo: async () => Promise.resolve({ kind: 'stopped' as const }),
  };
  return gameTrainerPortOver({
    getSnapshot: () => ({
      trainer: { paired: true, controllable: true, canSimulate: true, hasControl: !refused },
      workout: undefined,
    }),
    simulationControl: () => control,
    requestTrainerControl: async () => Promise.resolve(),
    noteGameRideEnded: () => undefined,
    subscribe: () => () => undefined,
    recordForRoom: async () => {
      controller.recordings += 1;
      return recording ?? Promise.resolve(true);
    },
    noteCourseLine: (event) => {
      controller.laps.push(event);
      return undefined;
    },
  });
}

beforeEach(() => {
  calls = [];
  asked = 0;
  signals = [];
  answer = () => undefined;
  refuse = () => undefined;
  prepares = [];
  hasContext = true;
  controller = { written: [], laps: [], recordings: 0 };
  pending = [];
  offers = [];
  nowMs = 1_000_000;
  roomClock = new ManualClock();
  localStorage.clear();
  writeRealisticWorldChoice(localStorage, true);
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    pending.push(callback);
    return pending.length;
  });
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
  // The offer's timer is caught, and run when the test says; every other
  // timer — `settle`'s among them — runs as it would.
  const realSetTimeout = window.setTimeout.bind(window);
  vi.spyOn(window, 'setTimeout').mockImplementation(((
    handler: TimerHandler,
    delay?: number,
    ...rest: unknown[]
  ) => {
    if (delay === SIMPLE_WORLD_OFFERED_AFTER_MS && typeof handler === 'function') {
      offers.push({ run: handler as () => void, delay });
      return 4362;
    }
    return realSetTimeout(handler, delay, ...rest);
  }) as typeof window.setTimeout);
});

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

const text = (): string => mounted?.container.textContent ?? '';
const loadingShown = (): boolean => text().includes(REALISTIC_LOADING_TEXT);
const simpleButton = (): HTMLButtonElement | undefined =>
  queryAll<HTMLButtonElement>(mounted?.container ?? document, 'button').find(
    (button) => button.textContent === START_SIMPLE_TEXT,
  );

/** The HUD, built beneath the loading screen in stage 2. */
const hud = (): HTMLElement | null =>
  (mounted?.container ?? document).querySelector<HTMLElement>('[aria-label="Ride metrics"]');
/** What the HUD's one region has said. */
const said = (): string =>
  (mounted?.container ?? document).querySelector('[data-oyl-announcer="hud"]')?.textContent ?? '';
/** The picker's *Ride* button, which is on no screen once a ride has been pressed. */
const rideButton = (): HTMLButtonElement | undefined =>
  queryAll<HTMLButtonElement>(mounted?.container ?? document, 'button').find((button) =>
    (button.textContent ?? '').startsWith('Ride '),
  );

/** Opens the game with a trainer and a renderer, and presses *Ride*. */
async function pressRide(
  props: {
    readonly renderer?: GameRenderer | undefined;
    /** The shell's own, where a case reads what it does on the shell's side. */
    readonly leave?: RideLeave;
    readonly onImmersive?: (immersive: boolean) => void;
    /** A recording that answers when the test says, for a case that leaves while it starts. */
    readonly recording?: Promise<boolean>;
    /** The room the shell names (#785): a room ride records once the room lets the rider in. */
    readonly room?: ScriptedRoom;
    /** A trainer that never grants control, so the ride has a road notice to say. */
    readonly refused?: boolean;
  } = {},
): Promise<void> {
  const loaded = 'renderer' in props ? props.renderer : renderer();
  const tray = trainer(props.recording, props.refused);
  const game = (): ReactElement => {
    const screen = (
      <GameView
        port={PORT}
        trainer={tray}
        {...(props.room === undefined
          ? {}
          : {
              room: roomPortOver((mass) => (props.room as ScriptedRoom).link(mass), {
                timers: roomClock,
                now: () => nowMs,
              }),
              roomId: 'room-4362',
              riderMass: kilograms(73),
            })}
        {...(loaded === undefined ? {} : { renderer: () => Promise.resolve(loaded) })}
        now={() => nowMs}
        onImmersive={props.onImmersive}
      />
    );
    return props.leave === undefined ? (
      screen
    ) : (
      <RideLeaveContext value={props.leave}>{screen}</RideLeaveContext>
    );
  };
  mounted = await mount(game());
  await settle();
  const ride = queryAll<HTMLButtonElement>(mounted.container, 'button').find((button) =>
    (button.textContent ?? '').startsWith('Ride '),
  );
  await act(async () => {
    ride?.click();
    await Promise.resolve();
  });
  await settle();
}

/** `count` animation frames, half a second of wall clock apart. */
async function pump(count = 1): Promise<void> {
  for (let frame = 0; frame < count; frame += 1) {
    const due = pending;
    pending = [];
    nowMs += 500;
    await act(async () => {
      for (const callback of due) callback(nowMs);
      await Promise.resolve();
      await Promise.resolve();
    });
  }
  await settle();
}

async function arrive(outcome: RealisticWorldOutcome): Promise<void> {
  await act(async () => {
    answer(outcome);
    await Promise.resolve();
  });
  await settle();
}

async function settlePrepare(): Promise<void> {
  const resolve = prepares.shift();
  if (resolve === undefined) throw new Error('no prepare is in flight');
  await act(async () => {
    resolve();
    await Promise.resolve();
  });
  await settle();
}

async function offerSimple(): Promise<void> {
  const offer = offers.shift();
  if (offer === undefined) throw new Error('the simple world was never offered');
  await act(async () => {
    offer.run();
    await Promise.resolve();
  });
  await settle();
}

async function press(button: HTMLButtonElement | undefined): Promise<void> {
  if (button === undefined) throw new Error('no such button');
  await act(async () => {
    button.click();
    await Promise.resolve();
  });
  await settle();
}

describe('a realistic ride waits for its world on a loading screen — #4362', () => {
  it('builds, records and writes nothing while the files arrive, and says so in a live region', async () => {
    const steps = vi.spyOn(GameSimulation.prototype, 'advanceTo');
    await pressRide();
    expect(asked).toBe(1);
    // The loading screen, announced, with a bar, and no way off it yet.
    const status = queryAll(mounted?.container ?? document, '[role="status"]').find(
      (each) => each.textContent === REALISTIC_LOADING_TEXT,
    );
    expect(status).toBeDefined();
    expect(queryAll(mounted?.container ?? document, 'progress')).toHaveLength(1);
    expect(simpleButton()).toBeUndefined();
    // No world, no loop, no ride: nothing built, recorded, begun or written.
    expect(calls).toEqual([]);
    expect(pending).toHaveLength(0);
    expect(steps).not.toHaveBeenCalled();
    expect(controller.recordings).toBe(0);
    expect(controller.laps).toEqual([]);
    expect(controller.written).toEqual([]);
  });

  it('draws no stylised frame: the view is built holding the realistic world, and prepared with it first', async () => {
    await pressRide();
    await arrive({ loaded: true });
    await pump(3);
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.filter((call) => call.kind === 'create')).toHaveLength(1);
    // Every call on the view is about the realistic world, from the first.
    expect(calls.every((call) => call.kind === 'create' || call.world === 'realistic')).toBe(true);
    expect(calls.find((call) => call.kind === 'prepare')).toEqual({
      kind: 'prepare',
      world: 'realistic',
    });
    // And nothing is drawn while that prepare runs.
    expect(calls.filter((call) => call.kind === 'render')).toEqual([]);
    expect(loadingShown()).toBe(true);
    // Asked once a ride: the loop does not load the world again.
    expect(asked).toBe(1);
  });

  it('starts the clock, the recording, the lap and the trainer only once the view is prepared', async () => {
    const steps = vi.spyOn(GameSimulation.prototype, 'advanceTo');
    await pressRide();
    await arrive({ loaded: true });
    // Ten seconds of frames while the prepare runs: held, every one of them.
    await pump(20);
    expect(prepares).toHaveLength(1);
    expect(steps).not.toHaveBeenCalled();
    expect(controller.recordings).toBe(0);
    expect(controller.laps).toEqual([]);
    expect(controller.written).toEqual([]);
    expect(loadingShown()).toBe(true);
    await settlePrepare();
    await pump(1);
    // The ride has started: recorded, its lap begun, the screen gone.
    expect(controller.recordings).toBe(1);
    expect(controller.laps).toEqual([{ kind: 'started' }]);
    expect(loadingShown()).toBe(false);
    await pump(6);
    expect(steps).toHaveBeenCalled();
    expect(controller.written.length).toBeGreaterThan(0);
    // Drawn, and only ever in the realistic world.
    const drawn = calls.filter((call) => call.kind === 'render');
    expect(drawn.length).toBeGreaterThan(0);
    expect(drawn.every((call) => call.world === 'realistic')).toBe(true);
    // ⚠️ The held seconds are no part of the ride: three seconds of riding
    // after ten held is a clock of about three seconds, not thirteen.
    const ridden = steps.mock.contexts.at(-1) as GameSimulation | undefined;
    const elapsed = ridden?.state.elapsed as number | undefined;
    expect(elapsed).toBeDefined();
    expect(elapsed ?? Infinity).toBeLessThan(4);
  });

  it('offers the simple world after twenty seconds and starts in it at the press, with no notice', async () => {
    // The owner's figure.
    expect(SIMPLE_WORLD_OFFERED_AFTER_MS).toBe(20_000);
    await pressRide();
    expect(offers).toHaveLength(1);
    expect(offers[0]?.delay).toBe(SIMPLE_WORLD_OFFERED_AFTER_MS);
    expect(simpleButton()).toBeUndefined();
    await offerSimple();
    // Offered, and still waiting behind it.
    expect(loadingShown()).toBe(true);
    expect(controller.recordings).toBe(0);
    await press(simpleButton());
    await pump(3);
    expect(loadingShown()).toBe(false);
    expect(controller.recordings).toBe(1);
    expect(calls.filter((call) => call.kind === 'create')).toEqual([
      { kind: 'create', world: 'stylised' },
    ]);
    // The rider's own choice is not news to them: D-7's sentence is not said.
    expect(text()).not.toContain('standard world');
    // A load that lands afterwards changes nothing this ride draws.
    const before = calls.filter((call) => call.kind !== 'render').length;
    await arrive({ loaded: true });
    await pump(3);
    expect(calls.filter((call) => call.kind !== 'render')).toHaveLength(before);
    expect(calls.every((call) => call.world === 'stylised')).toBe(true);
  });

  it('starts in the simple world from a prepare that never settles, at the press', async () => {
    await pressRide();
    await arrive({ loaded: true });
    await pump(3);
    expect(prepares).toHaveLength(1);
    await offerSimple();
    await press(simpleButton());
    await pump(3);
    expect(loadingShown()).toBe(false);
    expect(controller.recordings).toBe(1);
    expect(controller.written.length).toBeGreaterThan(0);
    // The view is handed the stylised world, and prepared with it before it is drawn.
    expect(calls.filter((call) => call.kind === 'setQuality').at(-1)).toEqual({
      kind: 'setQuality',
      world: 'stylised',
    });
    expect(calls.filter((call) => call.kind === 'prepare').at(-1)).toEqual({
      kind: 'prepare',
      world: 'stylised',
    });
    // And the ride stays there: the ladder steps the stylised world's rungs on
    // these slow frames, never a realistic one the view still holds — so it
    // never tells a rider who chose the simple world that it left realism.
    const pressedAt = calls.length;
    while (prepares.length > 0) await settlePrepare();
    // Enough slow frames for a realistic ladder to step down every rung and
    // leave, with what the screen said read on each (a notice shows a while).
    // Drawn for the first few and handed no frame after them: the ladder reads
    // how long a frame took, and nothing here what was in it (#5187).
    let saidLeft = false;
    const frames = REALISTIC_SETTLING_SAMPLES + (REALISTIC_LADDER.length + 2) * SUSTAINED_SAMPLES;
    for (let frame = 0; frame < frames; frame += 1) {
      hasContext = frame < 5;
      await pump();
      saidLeft ||= text().includes(REALISTIC_WORLD_LEFT_NOTICE);
    }
    const since = calls.slice(pressedAt).filter((call) => call.kind === 'setQuality');
    expect(since.length).toBeGreaterThan(1);
    expect(since.every((call) => call.world === 'stylised')).toBe(true);
    expect(saidLeft).toBe(false);
    expect(calls.slice(pressedAt).filter((call) => call.kind === 'render').length).toBeGreaterThan(
      0,
    );
  });

  it('starts at once in the stylised world with D-7’s notice when the load fails, without waiting for the offer', async () => {
    const offline: RealisticWorldOutcome = { loaded: false, offline: true, detail: 'offline' };
    await pressRide();
    await arrive(offline);
    await pump(3);
    expect(loadingShown()).toBe(false);
    expect(controller.recordings).toBe(1);
    expect(calls.filter((call) => call.kind === 'create')).toEqual([
      { kind: 'create', world: 'stylised' },
    ]);
    expect(text()).toContain(realisticWorldNotice(offline, false));
    // The offer is withdrawn with the screen: it never appears over the ride.
    expect(simpleButton()).toBeUndefined();
    expect(asked).toBe(1);
  });

  it('starts at once in the stylised world with D-7’s notice when the load rejects', async () => {
    await pressRide();
    await act(async () => {
      refuse(new Error('chunk failed'));
      await Promise.resolve();
    });
    await settle();
    await pump(3);
    expect(loadingShown()).toBe(false);
    expect(controller.recordings).toBe(1);
    expect(calls.filter((call) => call.kind === 'create')).toEqual([
      { kind: 'create', world: 'stylised' },
    ]);
    expect(text()).toContain(
      realisticWorldNotice({ loaded: false, offline: false, detail: '' }, false),
    );
  });

  it('starts nothing when the screen is left while the files arrive', async () => {
    await pressRide();
    mounted?.unmount();
    mounted = undefined;
    await arrive({ loaded: true });
    await pump(3);
    expect(calls).toEqual([]);
    expect(controller.recordings).toBe(0);
    expect(controller.laps).toEqual([]);
    expect(controller.written).toEqual([]);
  });

  it('aborts the world’s load when the screen is left while the files arrive — #4375', async () => {
    await pressRide();
    expect(asked).toBe(1);
    expect(signals[0]?.aborted).toBe(false);
    mounted?.unmount();
    mounted = undefined;
    expect(signals[0]?.aborted).toBe(true);
  });

  it('does not abort the load for *Start in the simple world*, nor when that ride is left — #4375', async () => {
    await pressRide();
    await offerSimple();
    await press(simpleButton());
    await pump(3);
    expect(signals[0]?.aborted).toBe(false);
    mounted?.unmount();
    mounted = undefined;
    expect(signals[0]?.aborted).toBe(false);
  });

  it('aborts nothing once the files have arrived and the first frame is prepared — #4375', async () => {
    await pressRide();
    await arrive({ loaded: true });
    await pump(3);
    mounted?.unmount();
    mounted = undefined;
    expect(signals[0]?.aborted).toBe(false);
  });

  it('starts nothing when the screen is left while the first frame is prepared', async () => {
    await pressRide();
    await arrive({ loaded: true });
    await pump(3);
    expect(prepares).toHaveLength(1);
    mounted?.unmount();
    mounted = undefined;
    await settlePrepare();
    await pump(3);
    expect(controller.recordings).toBe(0);
    expect(controller.laps).toEqual([]);
    expect(controller.written).toEqual([]);
    expect(calls.filter((call) => call.kind === 'render')).toEqual([]);
  });

  it('starts no recording for a room ride while the world loads: the room records once the ride has started', async () => {
    const room = new ScriptedRoom();
    await pressRide({ room });
    await arrive({ loaded: true });
    // The room lets the rider in while the view is still being prepared.
    room.accept();
    room.welcome(0);
    await flush();
    await pump(6);
    expect(prepares).toHaveLength(1);
    expect(loadingShown()).toBe(true);
    expect(controller.recordings).toBe(0);
    await settlePrepare();
    await pump(3);
    expect(loadingShown()).toBe(false);
    // Once, by the room's way: the ride's own way is not taken in a room.
    expect(controller.recordings).toBe(1);
  });

  it('starts no lap when the ride ends while the recording starts', async () => {
    let recorded: (started: boolean) => void = () => undefined;
    const recording = new Promise<boolean>((resolve) => {
      recorded = resolve;
    });
    await pressRide({ recording });
    await arrive({ loaded: true });
    await pump(3);
    await settlePrepare();
    await pump(1);
    // The ride is starting: its recording has been asked for, and not answered.
    expect(controller.recordings).toBe(1);
    expect(controller.laps).toEqual([]);
    // The ride is ended from its own screen, which stays up: *End ride*.
    const endRide = (): HTMLButtonElement | undefined =>
      queryAll<HTMLButtonElement>(mounted?.container ?? document, 'button').find(
        (button) => button.textContent === 'End ride',
      );
    await press(endRide());
    await press(endRide());
    await act(async () => {
      recorded(true);
      await Promise.resolve();
    });
    await settle();
    // A lap begun now would be one on a ride that has ended.
    expect(controller.laps).toEqual([]);
  });

  it('has the screen while it waits, and lets the shell leave without asking to end a ride that has not started', async () => {
    const leave = rideLeave();
    const heard: boolean[] = [];
    await pressRide({ leave, onImmersive: (on) => heard.push(on) });
    // Stage 1: the files arrive with the shell's header and navigation hidden.
    expect(loadingShown()).toBe(true);
    expect(heard).toEqual([true]);
    expect(leave.attempt()).toBe(false);
    await arrive({ loaded: true });
    await pump(3);
    // Stage 2: the stage is up beneath the screen, and still nothing asks.
    expect(loadingShown()).toBe(true);
    expect(heard).toEqual([true]);
    expect(leave.attempt()).toBe(false);
    expect(text()).not.toContain('End this ride?');
    // Once the ride has started, leaving asks, as it always has.
    await settlePrepare();
    await pump(3);
    expect(loadingShown()).toBe(false);
    expect(leave.attempt()).toBe(true);
  });
});

describe('nothing reaches the rider from under the loading screen — #4362’s review', () => {
  it('holds the HUD inert while the screen covers it, and gives it back as the ride starts', async () => {
    await pressRide();
    await arrive({ loaded: true });
    await pump(3);
    // Stage 2: the HUD is built under the screen, out of Tab's reach and
    // out of the accessibility tree — its *Pause* with it.
    expect(loadingShown()).toBe(true);
    expect(hud()).not.toBeNull();
    expect(hud()?.hasAttribute('inert')).toBe(true);
    const pause = queryAll<HTMLButtonElement>(hud() ?? document, 'button').find(
      (button) => button.textContent === 'Pause',
    );
    expect(pause?.closest('[inert]')).toBe(hud());
    await settlePrepare();
    await pump(3);
    expect(loadingShown()).toBe(false);
    expect(hud()?.hasAttribute('inert')).toBe(false);
  });

  it('says the road notice when the ride appears, never beneath the screen', async () => {
    await pressRide({ refused: true });
    await arrive({ loaded: true });
    // Held frames, every one of them a frame the notice could be taken on.
    await pump(6);
    expect(loadingShown()).toBe(true);
    expect(said()).not.toContain('The road is not reaching your trainer');
    await settlePrepare();
    // Offered on the ride's first frame, so it is said once the ride is shown,
    // and said once: each time the region comes to hold it is one saying.
    const notice = 'The road is not reaching your trainer';
    let sayings = 0;
    let holding = said().includes(notice);
    for (let frame = 0; frame < 12; frame += 1) {
      await pump();
      const now = said();
      expect(now.split(notice).length).toBeLessThanOrEqual(2);
      if (now.includes(notice) && !holding) sayings += 1;
      holding = now.includes(notice);
    }
    expect(loadingShown()).toBe(false);
    expect(sayings).toBe(1);
  });

  it('keeps the screen up over D-7’s fallback until the stage is up: no picker, no header, between', async () => {
    let recorded: (started: boolean) => void = () => undefined;
    const recording = new Promise<boolean>((resolve) => {
      recorded = resolve;
    });
    const heard: boolean[] = [];
    await pressRide({ recording, onImmersive: (on) => heard.push(on) });
    await arrive({ loaded: false, offline: true, detail: 'offline' });
    // The recording is being started: the ride is not up yet, and the
    // loading screen is still what the rider sees — not the picker.
    expect(controller.recordings).toBe(1);
    expect(loadingShown()).toBe(true);
    expect(rideButton()).toBeUndefined();
    await act(async () => {
      recorded(true);
      await Promise.resolve();
    });
    await settle();
    await pump(3);
    expect(loadingShown()).toBe(false);
    expect(hud()).not.toBeNull();
    // The shell's header was hidden from the press to the ride, never shown between.
    expect(heard).toEqual([true]);
  });
});

describe('the screen over the fallback offers nothing it cannot do — #4370’s review', () => {
  /** A recording held open, so the loading screen stays up over its start. */
  function heldRecording(): {
    readonly recording: Promise<boolean>;
    readonly answer: () => Promise<void>;
  } {
    let recorded: (started: boolean) => void = () => undefined;
    const recording = new Promise<boolean>((resolve) => {
      recorded = resolve;
    });
    return {
      recording,
      answer: async () => {
        await act(async () => {
          recorded(true);
          await Promise.resolve();
        });
        await settle();
      },
    };
  }

  it('takes *Start in the simple world* away once pressed, while the recording starts', async () => {
    const held = heldRecording();
    await pressRide({ recording: held.recording });
    await offerSimple();
    await press(simpleButton());
    // The recording is being started: the screen stays up, its button gone.
    expect(controller.recordings).toBe(1);
    expect(loadingShown()).toBe(true);
    expect(simpleButton()).toBeUndefined();
    await held.answer();
    await pump(3);
    expect(loadingShown()).toBe(false);
  });

  it('takes it away when the load fails after it was offered, while the recording starts', async () => {
    const held = heldRecording();
    await pressRide({ recording: held.recording });
    await offerSimple();
    expect(simpleButton()).toBeDefined();
    await arrive({ loaded: false, offline: true, detail: 'offline' });
    expect(controller.recordings).toBe(1);
    expect(loadingShown()).toBe(true);
    expect(simpleButton()).toBeUndefined();
    await held.answer();
    await pump(3);
    expect(loadingShown()).toBe(false);
  });
});

describe('a ride with no realistic world to wait for starts as it did — #4362', () => {
  it('shows no loading screen to a device that chose the stylised world', async () => {
    writeRealisticWorldChoice(localStorage, false);
    await pressRide();
    expect(loadingShown()).toBe(false);
    expect(asked).toBe(0);
    expect(controller.recordings).toBe(1);
    await pump(3);
    expect(calls.filter((call) => call.kind === 'create')).toEqual([
      { kind: 'create', world: 'stylised' },
    ]);
  });

  it('shows no loading screen where nothing can draw the world', async () => {
    await pressRide({ renderer: undefined });
    expect(loadingShown()).toBe(false);
    expect(offers).toEqual([]);
    expect(controller.recordings).toBe(1);
  });
});
