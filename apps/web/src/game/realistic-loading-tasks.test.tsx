// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * #4709: **the loading screen does not freeze while a realistic ride is made
 * ready.** Until #4709 three long tasks ran behind it with no frame between
 * them, seconds long on a tablet. Two of them are `GameView`'s to break up,
 * and this file holds both:
 *
 * - **the town's plan** ran in the task that ended the file load. It is now
 *   planned on the loading screen, a slice a task (`steps.ts` §`inTasks`),
 *   and begun beside the file load where the route's map data is here first;
 * - **the view** was built in one task. A held ride's is now asked for a part
 *   a task (`port.ts` §`GameRenderer.createInParts`), and no frame is built
 *   until it is whole;
 * - **the first frame** was built and staged in one task. A held ride's is
 *   now staged a task after it was built;
 * - and each part is timed where a browser's tools read it (`load-marks.ts`).
 *
 * #4736: and a view that cannot be built or taken leaves nothing behind it
 * and no rider on the loading screen; the builder is told the rung the ride
 * is on now, so the simple world does not wait for the realistic belts.
 *
 * The real `GameView` and simulation. The doubles are the store behind
 * `GamePort`, whose corridor is ready when the test says; the renderer, whose
 * world, view and `prepare` arrive when the test says; the animation frame;
 * `rideScenerySteps`, with {@link PLAN_STEPS} counted steps put before the
 * real plan, which wait where the test says ({@link holdPlanAt}); and
 * `inTasks`' slice, set to nothing so that every step is a task of its own
 * whatever the runner's speed.
 *
 * ⚠️ What this cannot say: how long a task is on a tablet, or that a browser
 * paints between two. The measurement on #4709's pull request is that, and
 * the tablet run is the owner's.
 */

import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  altitudeMetres,
  degreesLatitude,
  degreesLongitude,
  geographicPosition,
  routeProfile,
  watts,
  type RoutePoint,
} from '@onyourleft/domain';

import { mount, queryAll, settle, settledWhen, type Mounted } from '../testing/mount';

import { endRideAnswer } from './end-ride-testing';
import { GameView, type GamePort, type RidableRoute } from './GameView';
import type { GameRenderer, GameView as RendererView } from './port';
import type { QualitySettings } from './quality';
import type { RealisticWorldOutcome } from './realistic-assets';
import { LOAD_MARK_PREFIX } from './load-marks';
import {
  REALISTIC_LOADING_TEXT,
  SIMPLE_WORLD_OFFERED_AFTER_MS,
  START_SIMPLE_TEXT,
} from './realistic-start';
import type { SceneInput } from './scene';
import { nextTask } from './steps';
import type { WorldCorridor } from './world-data/corridor';
import { writeRealisticWorldChoice } from './world-preference';

/** How many counted steps stand before the real plan: far more than run before a case looks. */
const PLAN_STEPS = 40;

/** How many times a ride's scenery was planned, and how many of the counted steps have run. */
let plans = 0;
let planSteps = 0;
/**
 * The counted step every plan waits before, a task at a time, until the test
 * sets this back to `undefined`: a plan part made, on any runner.
 * ⚠️ Let go before anything plans in one go, which would wait for ever.
 */
let holdPlanAt: number | undefined;
/** Whether the first plan asked for throws before its first step. */
let firstPlanThrows = false;

vi.mock('./late-scenery', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./late-scenery')>();
  return {
    ...actual,
    rideScenerySteps: function* (...asked: Parameters<typeof actual.rideScenerySteps>) {
      plans += 1;
      if (firstPlanThrows && plans === 1) throw new Error('the plan could not be made');
      for (let step = 0; step < PLAN_STEPS; step += 1) {
        while (holdPlanAt !== undefined && step >= holdPlanAt) yield undefined;
        planSteps += 1;
        yield undefined;
      }
      return yield* actual.rideScenerySteps(...asked);
    },
  };
});

// A slice of nothing: one step a task, on any runner. The steps and the tasks
// are the product's own.
vi.mock('./steps', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./steps')>();
  return {
    ...actual,
    inTasks: <T,>(steps: Generator<undefined, T, undefined>, stopped: () => boolean) =>
      actual.inTasks(steps, stopped, 0),
  };
});

const inputs: SceneInput[] = [];
/** Called as the next frame's scene is built, once. */
let onFrame: (() => void) | undefined;

vi.mock('./scene', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./scene')>();
  return {
    ...actual,
    sceneFrame: (input: SceneInput) => {
      inputs.push(input);
      const built = onFrame;
      onFrame = undefined;
      built?.();
      return actual.sceneFrame(input);
    },
  };
});

const ROUTE_ID = 'route-4709';

function flatRoute(): RidableRoute {
  const points: RoutePoint[] = [];
  for (let index = 0; index <= 100; index += 1) {
    points.push({
      position: geographicPosition(
        degreesLatitude(51.5 + (index * 10) / 111_320),
        degreesLongitude(-0.12),
      ),
      elevation: altitudeMetres(10),
    });
  }
  return { id: ROUTE_ID, name: 'Flat', profile: routeProfile(points), attempts: 0 };
}

/** The route's map data: a made-up corridor with nothing in it, which is planned all the same. */
const CORRIDOR: WorldCorridor = {
  routeId: ROUTE_ID,
  origin: { latitude: 51.5, longitude: -0.12, elevation: 10 },
  covered: () => true,
  coveredBoxes: [],
  landUse: [],
  buildings: [],
  paths: [],
  streets: [],
};

/** Whether the port has a corridor for the route: ready before the press, or none. */
let mapped = true;
/** What each read of the route's map data answers with. */
let read = CORRIDOR;

/** Tells the game what the route's map data read has now: the port's own progress call. */
let tellCorridor: ((state: { kind: 'ready'; corridor: WorldCorridor }) => void) | undefined;

function port(): GamePort {
  return {
    listRoutes: () => Promise.resolve([flatRoute()]),
    loadGhost: () => Promise.resolve(undefined),
    readSensors: () => ({
      rider: { power: watts(220), live: true, paired: true },
      cadence: { value: 88, live: true, paired: true },
      heartRate: { value: 140, live: true, paired: true },
    }),
    ...(mapped
      ? {
          loadWorldCorridor: (_route, _signal, progress) => {
            tellCorridor = progress;
            return Promise.resolve({ kind: 'ready' as const, corridor: read });
          },
        }
      : {}),
  };
}

/** What `GameView` did with one view, in order. */
type ViewCall =
  | { readonly kind: 'setQuality'; readonly world: QualitySettings['world'] }
  | { readonly kind: 'prepare' }
  | { readonly kind: 'render' }
  | { readonly kind: 'destroy'; readonly context?: 'kept' };

/** A view that writes down what is done with it. */
function recordingView(calls: ViewCall[]): RendererView {
  return {
    hasContext: true,
    prepare: () => {
      calls.push({ kind: 'prepare' });
      return Promise.resolve();
    },
    render: () => {
      calls.push({ kind: 'render' });
    },
    setQuality: (settings) => {
      calls.push({ kind: 'setQuality', world: settings.world });
    },
    setRiderKit: () => undefined,
    setSeason: () => undefined,
    resize: () => undefined,
    destroy: (context) => {
      calls.push(context === undefined ? { kind: 'destroy' } : { kind: 'destroy', context });
      if (destroyThrows) throw new Error('the view could not be destroyed');
    },
  };
}

/** A whole view that throws as `GameView` dresses it — #4736. */
function undressable(calls: ViewCall[]): RendererView {
  return {
    ...recordingView(calls),
    setRiderKit: () => {
      throw new Error('the view could not be dressed');
    },
  };
}

/** One ask for a view built in parts, handed over or refused when the test says. */
interface Build {
  readonly world: QualitySettings['world'];
  readonly stopped: () => boolean;
  /** The rung the ride is on now, as `GameView` hands it to be asked between parts — #4736. */
  readonly wanted: (() => QualitySettings) | undefined;
  readonly hand: (view: RendererView | undefined) => void;
  readonly fail: (error: unknown) => void;
}

let world: ((outcome: RealisticWorldOutcome) => void) | undefined;
/** The world each view built in one go was asked to draw. */
let created: QualitySettings['world'][] = [];
let builds: Build[] = [];
/** What was done with the view built in one go. */
let createdCalls: ViewCall[] = [];
/** #4736: whether building a view in one go throws, or builds one that cannot be dressed. */
let inOneGo: 'builds' | 'throws' | 'undressable' = 'builds';
/** #4736: whether a view that is destroyed throws as it is. */
let destroyThrows = false;
let pending: FrameRequestCallback[] = [];
let nowMs = 0;
let mounted: Mounted | undefined;
let offers: (() => void)[] = [];
/** The port and the renderer the game was mounted with, for a case that renders it again. */
let given: { readonly port: GamePort; readonly renderer: () => Promise<GameRenderer> } | undefined;

/** A renderer whose world arrives when the test says. With `parts`, it offers a view built in parts. */
function renderer(parts: boolean): GameRenderer {
  return {
    loadRealisticWorld: () =>
      new Promise<RealisticWorldOutcome>((resolve) => {
        world = resolve;
      }),
    create: (_canvas, settings) => {
      created.push(settings.world);
      if (inOneGo === 'throws') throw new Error('no view could be built');
      return inOneGo === 'undressable' ? undressable(createdCalls) : recordingView(createdCalls);
    },
    ...(parts
      ? {
          createInParts: (_canvas, settings, stopped, wanted) =>
            new Promise<RendererView | undefined>((resolve, reject) => {
              builds.push({ world: settings.world, stopped, wanted, hand: resolve, fail: reject });
            }),
        }
      : {}),
  };
}

beforeEach(() => {
  plans = 0;
  planSteps = 0;
  holdPlanAt = undefined;
  firstPlanThrows = false;
  inputs.length = 0;
  onFrame = undefined;
  mapped = true;
  read = CORRIDOR;
  tellCorridor = undefined;
  performance.clearMeasures();
  world = undefined;
  created = [];
  builds = [];
  createdCalls = [];
  inOneGo = 'builds';
  destroyThrows = false;
  pending = [];
  nowMs = 1_000_000;
  offers = [];
  localStorage.clear();
  writeRealisticWorldChoice(localStorage, true);
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    pending.push(callback);
    return pending.length;
  });
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
  // The loading screen's twenty-second offer, run when the test says.
  const realSetTimeout = window.setTimeout.bind(window);
  vi.spyOn(window, 'setTimeout').mockImplementation(((
    handler: TimerHandler,
    delay?: number,
    ...rest: unknown[]
  ) => {
    if (delay === SIMPLE_WORLD_OFFERED_AFTER_MS && typeof handler === 'function') {
      offers.push(handler as () => void);
      return 4709;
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
/**
 * What a rider whose realistic view could not be built is told — #4736: the
 * sentence a world that did not load is said with (`realistic-assets.ts`
 * §`realisticWorldNotice`), written out as the rider reads it.
 */
const STEPPED_DOWN_TEXT =
  'The realistic world could not be loaded, so this ride is in the standard world.';
const buttonNamed = (name: string): HTMLButtonElement | undefined =>
  queryAll<HTMLButtonElement>(mounted?.container ?? document, 'button').find(
    (button) => button.textContent === name,
  );

/** Every microtask queued so far, and those they queue, with no task between. */
async function microtasks(): Promise<void> {
  for (let turn = 0; turn < 50; turn += 1) await Promise.resolve();
}

async function actAndSettle(step: () => void): Promise<void> {
  await act(async () => {
    step();
    await Promise.resolve();
  });
  await settle();
}

/** `count` animation frames, half a second of wall clock apart. */
async function pump(count: number): Promise<void> {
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

/** Mounts the game, lets the picker read the route and its corridor, and presses Ride. */
async function pressRide(parts = false): Promise<void> {
  const offered = renderer(parts);
  given = { port: port(), renderer: () => Promise.resolve(offered) };
  mounted = await mount(<GameView port={given.port} renderer={given.renderer} now={() => nowMs} />);
  await pressRideAgain();
}

/** From the picker, once the route's map data has been read: presses Ride. */
async function pressRideAgain(): Promise<void> {
  if (mapped) {
    for (let turn = 0; turn < 200 && !text().includes('Towns from map data: ready'); turn += 1) {
      await settle();
    }
    expect(text()).toContain('Towns from map data: ready');
  } else {
    await settle();
  }
  const ride = queryAll<HTMLButtonElement>(mounted?.container ?? document, 'button').find(
    (button) => (button.textContent ?? '').startsWith('Ride '),
  );
  expect(ride).toBeDefined();
  await actAndSettle(() => ride?.click());
}

/** The world's files arrive, and the ride gets as far as asking for its first frame. */
async function worldLoaded(): Promise<void> {
  await actAndSettle(() => world?.({ loaded: true }));
  await settledWhen(() => pending.length > 0, 'the ride asking for its first frame');
}

/** The names of the load's parts timed so far, in the order they began. @see load-marks.ts */
function partsTimed(): string[] {
  return performance
    .getEntriesByType('measure')
    .filter((each) => each.name.startsWith(LOAD_MARK_PREFIX))
    .sort((a, b) => a.startTime - b.startTime)
    .map((each) => each.name.slice(LOAD_MARK_PREFIX.length));
}

describe('the town is planned on the loading screen, a slice a task — #4709', () => {
  it('begins the plan beside the file load where the map data is here at the press, and plans nothing again', async () => {
    await pressRide();
    expect(loadingShown()).toBe(true);
    // The files have not arrived, and the town is planned meanwhile.
    await settledWhen(() => planSteps === PLAN_STEPS, 'the plan made while the files load');
    expect(created).toEqual([]);
    expect(inputs).toEqual([]);
    expect(loadingShown()).toBe(true);
    await worldLoaded();
    // Planned once: the ride draws what was planned beside its files.
    expect(plans).toBe(1);
    expect(planSteps).toBe(PLAN_STEPS);
    await pump(10);
    expect(created).toEqual(['realistic']);
    expect(loadingShown()).toBe(false);
    expect(inputs.length).toBeGreaterThan(3);
    for (const input of inputs) expect(input.worldCorridor).toBe(CORRIDOR);
    expect(inputs[0]?.mappedBuildings).toBeDefined();
  });

  it('waits for a plan the files overtook, with no step in the task that ends the file load, and takes it', async () => {
    holdPlanAt = 5;
    await pressRide();
    await settledWhen(() => planSteps === 5, 'the plan part made');
    let inTheLoadsTask = -1;
    await act(async () => {
      holdPlanAt = undefined;
      world?.({ loaded: true });
      // Everything the load's end runs with no task between: the thread is
      // handed back before the plan's next step.
      await microtasks();
      inTheLoadsTask = planSteps - 5;
    });
    expect(inTheLoadsTask).toBe(0);
    await settledWhen(() => pending.length > 0, 'the ride asking for its first frame');
    expect(planSteps).toBe(PLAN_STEPS);
    expect(plans).toBe(1);
    await pump(10);
    expect(loadingShown()).toBe(false);
    for (const input of inputs) expect(input.worldCorridor).toBe(CORRIDOR);
    expect(inputs[0]?.mappedBuildings).toBeDefined();
  });

  it('stops the plan when the rider leaves while the files load', async () => {
    holdPlanAt = 5;
    await pressRide();
    await settledWhen(() => planSteps === 5, 'the plan part made');
    mounted?.unmount();
    mounted = undefined;
    holdPlanAt = undefined;
    for (let turn = 0; turn < 5; turn += 1) await settle();
    // Nothing more was planned, and nothing was started.
    expect(planSteps).toBe(5);
    expect(created).toEqual([]);
    expect(inputs).toEqual([]);
  });

  it('stops the plan when the rider leaves after the files have arrived', async () => {
    holdPlanAt = 5;
    await pressRide();
    await settledWhen(() => planSteps === 5, 'the plan part made');
    await act(async () => {
      world?.({ loaded: true });
      await Promise.resolve();
    });
    for (let turn = 0; turn < 3; turn += 1) await nextTask();
    mounted?.unmount();
    mounted = undefined;
    holdPlanAt = undefined;
    for (let turn = 0; turn < 5; turn += 1) await settle();
    expect(planSteps).toBe(5);
    expect(created).toEqual([]);
    expect(inputs).toEqual([]);
  });

  it('stops the plan when the rider starts in the simple world while the files load, and plans that ride in one go', async () => {
    holdPlanAt = 5;
    await pressRide();
    await actAndSettle(() => offers[0]?.());
    await settledWhen(() => planSteps === 5, 'the plan part made');
    await act(async () => {
      holdPlanAt = undefined;
      buttonNamed(START_SIMPLE_TEXT)?.click();
      await Promise.resolve();
    });
    await settledWhen(() => pending.length > 0, 'the ride asking for its first frame');
    await pump(10);
    expect(created).toEqual(['stylised']);
    expect(loadingShown()).toBe(false);
    // The realistic ride's plan went no further; the simple world's is whole.
    expect(plans).toBe(2);
    expect(planSteps).toBe(5 + PLAN_STEPS);
    for (const input of inputs) expect(input.worldCorridor).toBe(CORRIDOR);
  });

  it('stops the plan when the files do not load', async () => {
    holdPlanAt = 5;
    await pressRide();
    await settledWhen(() => planSteps === 5, 'the plan part made');
    await act(async () => {
      holdPlanAt = undefined;
      world?.({ loaded: false, offline: false, detail: 'the files did not load' });
      await Promise.resolve();
    });
    await settledWhen(() => pending.length > 0, 'the ride asking for its first frame');
    await pump(10);
    expect(created).toEqual(['stylised']);
    expect(plans).toBe(2);
    expect(planSteps).toBe(5 + PLAN_STEPS);
  });

  it('finishes the plan when the rider starts in the simple world after the files have arrived, and starts there', async () => {
    holdPlanAt = 5;
    await pressRide();
    await actAndSettle(() => offers[0]?.());
    await settledWhen(() => planSteps === 5, 'the plan part made');
    await act(async () => {
      world?.({ loaded: true });
      await Promise.resolve();
    });
    for (let turn = 0; turn < 3; turn += 1) await nextTask();
    expect(planSteps).toBe(5);
    await act(async () => {
      holdPlanAt = undefined;
      buttonNamed(START_SIMPLE_TEXT)?.click();
      await Promise.resolve();
    });
    await settledWhen(() => pending.length > 0, 'the ride asking for its first frame');
    await pump(10);
    expect(planSteps).toBe(PLAN_STEPS);
    expect(plans).toBe(1);
    expect(loadingShown()).toBe(false);
    expect(created).toEqual(['stylised']);
    for (const input of inputs) expect(input.worldCorridor).toBe(CORRIDOR);
  });

  it('plans the town again on the loading screen where the plan beside the files failed', async () => {
    firstPlanThrows = true;
    await pressRide();
    await settledWhen(() => plans === 1, 'the plan beginning beside the file load');
    await worldLoaded();
    // A second plan, whole before the first frame is asked for.
    expect(plans).toBe(2);
    expect(planSteps).toBe(PLAN_STEPS);
    // Both were timed: the one that failed, and the one the ride draws.
    expect(partsTimed().filter((part) => part === 'plan')).toHaveLength(2);
    await pump(10);
    expect(created).toEqual(['realistic']);
    expect(loadingShown()).toBe(false);
    expect(inputs[0]?.mappedBuildings).toBeDefined();
  });

  it('plans again on the loading screen for map data that replaced what the plan beside the files was made from — #4761', async () => {
    await pressRide();
    await settledWhen(() => planSteps === PLAN_STEPS, 'the plan made while the files load');
    expect(plans).toBe(1);
    // The route's map data is read again while the files load: another corridor.
    const newer: WorldCorridor = { ...CORRIDOR };
    await actAndSettle(() => tellCorridor?.({ kind: 'ready', corridor: newer }));
    await worldLoaded();
    // Planned again, for the map data the ride is given, and here: the plan
    // on the loading screen is the one that is timed and made a slice a
    // task. Taken as it was, the plan begun beside the files is for map data
    // the ride does not draw, and the ride plans in one go in the task it
    // starts in, which nothing times.
    expect(plans).toBe(2);
    expect(planSteps).toBe(2 * PLAN_STEPS);
    expect(partsTimed().filter((part) => part === 'plan')).toHaveLength(2);
    await pump(10);
    expect(loadingShown()).toBe(false);
    expect(plans).toBe(2);
    expect(inputs.length).toBeGreaterThan(3);
    for (const input of inputs) expect(input.worldCorridor).toBe(newer);
    expect(inputs[0]?.mappedBuildings).toBeDefined();
  });

  it('plans a ride that is not held in one go, at its press — the control', async () => {
    writeRealisticWorldChoice(localStorage, false);
    await pressRide();
    // No loading screen, and the plan whole by the time the press has settled.
    expect(loadingShown()).toBe(false);
    expect(planSteps).toBe(PLAN_STEPS);
    expect(plans).toBe(1);
  });
});

describe('a second ride of the same route is not planned again — #4932', () => {
  /** A whole ride from the picker and back to it, and what its frames were handed. */
  async function ride(press: () => Promise<void>): Promise<SceneInput> {
    inputs.length = 0;
    await press();
    await worldLoaded();
    await pump(10);
    expect(loadingShown()).toBe(false);
    const first = inputs[0];
    if (first === undefined) throw new Error('no frame was built');
    for (const each of inputs) expect(each.mappedBuildings).toBe(first.mappedBuildings);
    await endRide();
    return first;
  }

  /** Ends the ride and goes back to the picker. */
  async function endRide(): Promise<void> {
    await actAndSettle(() => buttonNamed('End ride')?.click());
    await actAndSettle(() => endRideAnswer(document, 'End ride').click());
    pending = [];
  }

  it('draws what the first ride planned, and times no plan', async () => {
    const first = await ride(pressRide);
    expect(partsTimed()).toContain('plan');
    const second = await ride(pressRideAgain);
    expect(plans).toBe(1);
    expect(partsTimed()).toContain('whole');
    expect(partsTimed()).not.toContain('plan');
    expect(first.mappedBuildings).toBeDefined();
    expect(second.worldCorridor).toBe(CORRIDOR);
    expect(second.mappedBuildings).toBe(first.mappedBuildings);
    expect(second.landClass).toBe(first.landClass);
    expect(second.mappedTown).toBe(first.mappedTown);
    // And a third, which the second must not have let go.
    await ride(pressRideAgain);
    expect(plans).toBe(1);
  });

  it('plans again from map data that was read afresh, and draws that', async () => {
    const first = await ride(async () => {
      await pressRide();
      // The picker's next read, which begins as this ride ends.
      read = { ...CORRIDOR };
    });
    const second = await ride(pressRideAgain);
    expect(plans).toBe(2);
    expect(second.worldCorridor).toBe(read);
    expect(second.mappedBuildings).toBeDefined();
    expect(second.mappedBuildings).not.toBe(first.mappedBuildings);
  });

  it('plans again on the loading screen where the map data changed while the files loaded', async () => {
    await ride(pressRide);
    const newer: WorldCorridor = { ...CORRIDOR };
    const second = await ride(async () => {
      await pressRideAgain();
      // Read again while the files load, as #4761's case has it.
      await actAndSettle(() => tellCorridor?.({ kind: 'ready', corridor: newer }));
    });
    expect(second.worldCorridor).toBe(newer);
    expect(plans).toBe(2);
    // Timed, so made a slice a task: the plan of the task a ride starts in is not.
    expect(partsTimed()).toContain('plan');
  });

  it('plans again for a ride in the simple world, which asks for other buildings', async () => {
    await ride(pressRide);
    writeRealisticWorldChoice(localStorage, false);
    await pressRideAgain();
    expect(plans).toBe(2);
  });

  it('plans a ride in the simple world once, and again for the realistic world, which draws more', async () => {
    writeRealisticWorldChoice(localStorage, false);
    await pressRide();
    expect(plans).toBe(1);
    await endRide();
    // Planned at the press, with no loading screen: the last plan serves here too.
    await pressRideAgain();
    expect(plans).toBe(1);
    await endRide();
    // Remembered as the simple world's, so not handed to a ride that has a facade kit to draw.
    writeRealisticWorldChoice(localStorage, true);
    await pressRideAgain();
    await worldLoaded();
    await pump(10);
    expect(loadingShown()).toBe(false);
    expect(plans).toBe(2);
  });
});

describe('a held ride’s first frame is staged a task after it was built — #4709', () => {
  beforeEach(() => {
    mapped = false;
  });

  /** Whether `calls` held a `prepare` by the end of the task the next frame's scene is built in. */
  function stagedInTheFramesTask(calls: ViewCall[]): () => boolean | undefined {
    let staged: boolean | undefined;
    onFrame = () => {
      void microtasks().then(() => {
        staged = calls.some((call) => call.kind === 'prepare');
      });
    };
    return () => staged;
  }

  it('builds the frame’s scene in one task and stages it in a later one', async () => {
    await pressRide(true);
    await worldLoaded();
    await pump(2);
    const calls: ViewCall[] = [];
    const staged = stagedInTheFramesTask(calls);
    await actAndSettle(() => builds[0]?.hand(recordingView(calls)));
    await pump(10);
    expect(staged()).toBe(false);
    // Staged all the same, once, and the ride started.
    expect(calls.filter((call) => call.kind === 'prepare')).toHaveLength(1);
    expect(calls.map((call) => call.kind)).toContain('render');
    expect(loadingShown()).toBe(false);
  });

  it('stages a ride that is not held in the frame’s own task — the control', async () => {
    writeRealisticWorldChoice(localStorage, false);
    const staged = stagedInTheFramesTask(createdCalls);
    await pressRide(true);
    await pump(6);
    expect(created).toEqual(['stylised']);
    expect(staged()).toBe(true);
  });

  it('stages nothing with a frame the rider’s leaving overtook', async () => {
    await pressRide(true);
    await worldLoaded();
    await pump(2);
    const calls: ViewCall[] = [];
    onFrame = () => {
      // Between the frame's task and the one it would be staged in.
      queueMicrotask(() => {
        mounted?.unmount();
        mounted = undefined;
      });
    };
    await actAndSettle(() => builds[0]?.hand(recordingView(calls)));
    await pump(4);
    expect(inputs).toHaveLength(1);
    // Told its rung when it was taken, destroyed when the rider left, and
    // handed no frame after that.
    const kinds = calls.map((call) => call.kind);
    expect(kinds).not.toContain('prepare');
    expect(kinds.at(-1)).toBe('destroy');
  });

  it('stages nothing with a frame the rider’s choice of the simple world overtook, and stages the next', async () => {
    await pressRide(true);
    await actAndSettle(() => offers[0]?.());
    await worldLoaded();
    await pump(2);
    const calls: ViewCall[] = [];
    onFrame = () => {
      queueMicrotask(() => {
        buttonNamed(START_SIMPLE_TEXT)?.click();
      });
    };
    await actAndSettle(() => builds[0]?.hand(recordingView(calls)));
    await pump(10);
    expect(loadingShown()).toBe(false);
    // One frame staged: the simple world's, after the view was told its rung.
    const kinds = calls.map((call) => call.kind);
    expect(kinds.filter((kind) => kind === 'prepare')).toHaveLength(1);
    expect(kinds.indexOf('setQuality')).toBeGreaterThanOrEqual(0);
    expect(kinds.indexOf('prepare')).toBeGreaterThan(kinds.indexOf('setQuality'));
    expect(kinds).toContain('render');
  });
});

describe('each part of a held ride’s load is timed — #4709', () => {
  it('times the files, the plan, the view, the first frame and the whole, and none of the host’s parts for a ride that is not held', async () => {
    await pressRide(true);
    await settledWhen(() => planSteps === PLAN_STEPS, 'the plan made while the files load');
    await worldLoaded();
    await pump(2);
    // The whole is not timed until the loading screen has gone.
    expect(partsTimed()).toEqual(['files', 'plan']);
    await actAndSettle(() => builds[0]?.hand(recordingView([])));
    await pump(10);
    expect(loadingShown()).toBe(false);
    expect(partsTimed().sort()).toEqual(['files', 'first-frame', 'plan', 'view', 'whole']);

    // The control: a ride that is not held times none of the host's parts,
    // which are these five. The renderer's own (`prepare`'s, `staging` to
    // `gpu`) are written at every warm-up of every ride (`load-marks.ts`);
    // the view here is a double and writes none. ⚠️ The measures of the load
    // before are cleared by this test, so that what is read is this ride's:
    // that a press forgets them is the case 'forgets the load before at the
    // press', not this one.
    mounted?.unmount();
    mounted = undefined;
    writeRealisticWorldChoice(localStorage, false);
    performance.clearMeasures();
    await pressRide(true);
    await pump(6);
    expect(created).toEqual(['stylised']);
    expect(partsTimed()).toEqual([]);
  });

  it('ends the files’ part as they arrive, before the plan they overtook is waited for', async () => {
    holdPlanAt = 5;
    await pressRide(true);
    await settledWhen(() => planSteps === 5, 'the plan part made');
    expect(partsTimed()).toEqual([]);
    await act(async () => {
      world?.({ loaded: true });
      await Promise.resolve();
    });
    for (let turn = 0; turn < 3; turn += 1) await nextTask();
    // The loading screen's second stage has begun, and waits on the plan.
    expect(planSteps).toBe(5);
    expect(partsTimed()).toEqual(['files']);
    holdPlanAt = undefined;
    await settledWhen(() => pending.length > 0, 'the ride asking for its first frame');
    expect(partsTimed()).toEqual(['files', 'plan']);
  });

  it('times the files of a load that failed', async () => {
    await pressRide(true);
    await actAndSettle(() => world?.({ loaded: false, offline: false, detail: 'no files' }));
    expect(partsTimed()).toContain('files');
  });

  it('builds the first frame’s scene inside the part named for it', async () => {
    mapped = false;
    await pressRide(true);
    await worldLoaded();
    await pump(2);
    let builtAt = -1;
    let timedByThen: string[] = [];
    onFrame = () => {
      builtAt = performance.now();
      timedByThen = partsTimed();
    };
    await actAndSettle(() => builds[0]?.hand(recordingView([])));
    await pump(10);
    const part = performance.getEntriesByName(`${LOAD_MARK_PREFIX}first-frame`)[0];
    if (part === undefined) throw new Error('the first frame was not timed');
    expect(part.startTime).toBeLessThanOrEqual(builtAt);
    // Still being timed as the scene was built, whatever the clock's step.
    expect(timedByThen).toContain('view');
    expect(timedByThen).not.toContain('first-frame');
  });

  it('forgets the load before at the press', async () => {
    performance.measure(`${LOAD_MARK_PREFIX}gpu`, { start: 1, end: 2 });
    await pressRide(true);
    expect(partsTimed()).not.toContain('gpu');
  });
});

describe('a held ride’s view is built a part a task — #4709', () => {
  beforeEach(() => {
    // No corridor: the view's own wait, with no plan in front of it.
    mapped = false;
  });

  it('asks for it in parts, builds no frame until it is whole, then prepares it and starts', async () => {
    await pressRide(true);
    await worldLoaded();
    await pump(6);
    expect(builds.map((each) => each.world)).toEqual(['realistic']);
    expect(created).toEqual([]);
    // Still being built: the screen stays, and the loop has built no frame.
    expect(loadingShown()).toBe(true);
    expect(inputs).toEqual([]);
    expect(builds[0]?.stopped()).toBe(false);
    const calls: ViewCall[] = [];
    await actAndSettle(() => builds[0]?.hand(recordingView(calls)));
    await pump(10);
    expect(loadingShown()).toBe(false);
    // One view, asked for once, however many frames the loop ran meanwhile.
    expect(builds).toHaveLength(1);
    expect(created).toEqual([]);
    const kinds = calls.map((call) => call.kind);
    expect(kinds.indexOf('prepare')).toBeGreaterThanOrEqual(0);
    expect(kinds.indexOf('render')).toBeGreaterThan(kinds.indexOf('prepare'));
    expect(kinds).not.toContain('destroy');
  });

  it('asks for one view, however often the loop is set up again while it is built', async () => {
    await pressRide(true);
    await worldLoaded();
    await pump(2);
    expect(builds).toHaveLength(1);
    // The screen above renders the game again with a clock of its own: the
    // loop's effect is torn down and set up afresh, with the view half built.
    if (given === undefined) throw new Error('the game was not mounted');
    await mounted?.rerender(
      <GameView port={given.port} renderer={given.renderer} now={() => nowMs} />,
    );
    await settledWhen(() => pending.length > 0, 'the loop asking for a frame again');
    await pump(4);
    expect(builds).toHaveLength(1);
    expect(created).toEqual([]);
    // And the view asked for by the first run is the ride's.
    const calls: ViewCall[] = [];
    await actAndSettle(() => builds[0]?.hand(recordingView(calls)));
    await pump(10);
    expect(loadingShown()).toBe(false);
    expect(calls.map((call) => call.kind)).toContain('render');
    expect(calls.map((call) => call.kind)).not.toContain('destroy');
  });

  it('builds a ride that is not held in one go — the control', async () => {
    writeRealisticWorldChoice(localStorage, false);
    await pressRide(true);
    await pump(6);
    expect(builds).toEqual([]);
    expect(created).toEqual(['stylised']);
  });

  it('builds a renderer’s view in one go where it offers no parts', async () => {
    await pressRide(false);
    await worldLoaded();
    await pump(6);
    expect(created).toEqual(['realistic']);
    expect(loadingShown()).toBe(false);
  });

  it('stops the build when the rider leaves, and destroys a view that arrives after', async () => {
    await pressRide(true);
    await worldLoaded();
    await pump(2);
    expect(builds).toHaveLength(1);
    mounted?.unmount();
    mounted = undefined;
    expect(builds[0]?.stopped()).toBe(true);
    const calls: ViewCall[] = [];
    builds[0]?.hand(recordingView(calls));
    for (let turn = 0; turn < 3; turn += 1) await settle();
    expect(calls).toEqual([{ kind: 'destroy' }]);
  });

  it('puts a view on the simple world’s rung when the rider chose it while the view was built', async () => {
    await pressRide(true);
    await actAndSettle(() => offers[0]?.());
    await worldLoaded();
    await pump(2);
    expect(builds.map((each) => each.world)).toEqual(['realistic']);
    await actAndSettle(() => buttonNamed(START_SIMPLE_TEXT)?.click());
    await pump(2);
    const calls: ViewCall[] = [];
    await actAndSettle(() => builds[0]?.hand(recordingView(calls)));
    await pump(10);
    expect(loadingShown()).toBe(false);
    // Told the rung it is on now before anything is drawn with it.
    expect(calls[0]).toEqual({ kind: 'setQuality', world: 'stylised' });
    expect(calls.map((call) => call.kind)).toContain('render');
    expect(calls.some((call) => call.kind === 'setQuality' && call.world === 'realistic')).toBe(
      false,
    );
  });

  it('builds the view in one go when building it in parts fails', async () => {
    await pressRide(true);
    await worldLoaded();
    await pump(2);
    await actAndSettle(() => builds[0]?.fail(new Error('a part could not be built')));
    await pump(10);
    // #4736: the simple world's, and the rider is told which world this is.
    expect(created).toEqual(['stylised']);
    expect(loadingShown()).toBe(false);
    expect(createdCalls.map((call) => call.kind)).toContain('render');
    expect(text()).toContain(STEPPED_DOWN_TEXT);
    // The ride itself is on the simple world's rung from here, as one whose
    // rider pressed *Start in the simple world* is: the view is told so.
    expect(createdCalls).toContainEqual({ kind: 'setQuality', world: 'stylised' });
    expect(createdCalls).not.toContainEqual({ kind: 'setQuality', world: 'realistic' });
  });

  it('builds no view when the build fails after the rider has left — #4736', async () => {
    await pressRide(true);
    await worldLoaded();
    await pump(2);
    mounted?.unmount();
    mounted = undefined;
    expect(builds[0]?.stopped()).toBe(true);
    builds[0]?.fail(new Error('a part could not be built'));
    for (let turn = 0; turn < 3; turn += 1) await settle();
    // The stage is gone: a view made now would hold a context on a canvas nothing destroys.
    expect(created).toEqual([]);
  });
});

describe('a view that cannot be built leaves none behind, and no rider on the loading screen — #4736', () => {
  beforeEach(() => {
    mapped = false;
  });

  const kinds = (calls: ViewCall[]): string[] => calls.map((call) => call.kind);

  /** The ride's clock as the HUD shows it. */
  const rideClock = (): string | undefined => /Ride(\d+:\d\d:\d\d)/.exec(text())?.[1];

  /** A ride with no view builds no scene: that it runs is read off its HUD, where the rider reads it. */
  async function expectTheRideToRun(): Promise<void> {
    const before = rideClock();
    expect(before).toBeDefined();
    await pump(6);
    expect(rideClock()).not.toBe(before);
  }

  it('destroys a whole view that cannot be put on the simple world’s rung, and builds the ride’s in one go', async () => {
    await pressRide(true);
    await actAndSettle(() => offers[0]?.());
    await worldLoaded();
    await pump(2);
    await actAndSettle(() => buttonNamed(START_SIMPLE_TEXT)?.click());
    await pump(2);
    const calls: ViewCall[] = [];
    const broken: RendererView = {
      ...recordingView(calls),
      setQuality: (settings) => {
        calls.push({ kind: 'setQuality', world: settings.world });
        throw new Error('the rung could not be applied');
      },
    };
    await actAndSettle(() => builds[0]?.hand(broken));
    await pump(10);
    // Neither the ride's nor left on the canvas: destroyed, and handed no
    // frame. Its canvas's context is kept for the view built in its place.
    expect(calls).toEqual([
      { kind: 'setQuality', world: 'stylised' },
      { kind: 'destroy', context: 'kept' },
    ]);
    // One view built in its place, after it, which the ride draws.
    expect(created).toEqual(['stylised']);
    expect(kinds(createdCalls)).toContain('render');
    expect(kinds(createdCalls)).not.toContain('destroy');
    expect(loadingShown()).toBe(false);
    // The rider chose the simple world: it is not news to them.
    expect(text()).not.toContain(STEPPED_DOWN_TEXT);
  });

  it('destroys a whole view that cannot be dressed, and builds the ride’s in one go', async () => {
    await pressRide(true);
    await worldLoaded();
    await pump(2);
    const calls: ViewCall[] = [];
    await actAndSettle(() => builds[0]?.hand(undressable(calls)));
    await pump(10);
    // It was the ride's for an instant, as it was dressed: not any more.
    // Its canvas's context is kept for the view built in its place.
    expect(calls).toEqual([{ kind: 'destroy', context: 'kept' }]);
    // The simple world's, never put on a realistic rung, and said.
    expect(created).toEqual(['stylised']);
    expect(kinds(createdCalls).indexOf('prepare')).toBeGreaterThanOrEqual(0);
    expect(kinds(createdCalls)).toContain('render');
    expect(kinds(createdCalls)).not.toContain('destroy');
    expect(createdCalls).not.toContainEqual({ kind: 'setQuality', world: 'realistic' });
    expect(loadingShown()).toBe(false);
    expect(text()).toContain(STEPPED_DOWN_TEXT);
  });

  it('builds the simple world’s view in place of a whole view that can be neither dressed nor destroyed', async () => {
    destroyThrows = true;
    await pressRide(true);
    await worldLoaded();
    await pump(2);
    const calls: ViewCall[] = [];
    await actAndSettle(() => builds[0]?.hand(undressable(calls)));
    destroyThrows = false;
    await pump(10);
    expect(calls).toEqual([{ kind: 'destroy', context: 'kept' }]);
    expect(created).toEqual(['stylised']);
    expect(kinds(createdCalls)).toContain('render');
    expect(loadingShown()).toBe(false);
  });

  it('starts the ride on its HUD when no view can be built in parts or in one go', async () => {
    inOneGo = 'throws';
    await pressRide(true);
    await worldLoaded();
    await pump(2);
    expect(loadingShown()).toBe(true);
    await actAndSettle(() => builds[0]?.fail(new Error('a part could not be built')));
    await pump(10);
    // Asked for once more, in one go, and no third time.
    expect(builds).toHaveLength(1);
    expect(created).toEqual(['stylised']);
    // The loading screen is down and the ride runs, with no view to draw it.
    expect(loadingShown()).toBe(false);
    await expectTheRideToRun();
  });

  it('destroys a view built in one go that cannot be dressed, and starts the ride on its HUD', async () => {
    inOneGo = 'undressable';
    await pressRide(true);
    await worldLoaded();
    await pump(2);
    await actAndSettle(() => builds[0]?.fail(new Error('a part could not be built')));
    await pump(10);
    expect(created).toEqual(['stylised']);
    // Nothing is built on its canvas after it: its context goes with it.
    expect(createdCalls).toEqual([{ kind: 'destroy' }]);
    expect(loadingShown()).toBe(false);
    await expectTheRideToRun();
  });

  it('starts the ride on its HUD when the view built in one go can be neither dressed nor destroyed', async () => {
    inOneGo = 'undressable';
    destroyThrows = true;
    await pressRide(true);
    await worldLoaded();
    await pump(2);
    await actAndSettle(() => builds[0]?.fail(new Error('a part could not be built')));
    await pump(10);
    expect(createdCalls).toEqual([{ kind: 'destroy' }]);
    expect(loadingShown()).toBe(false);
    await expectTheRideToRun();
  });

  it('tells the builder the rung the ride is on now, so the simple world’s view does not wait for the realistic belts', async () => {
    await pressRide(true);
    await actAndSettle(() => offers[0]?.());
    await worldLoaded();
    await pump(2);
    expect(builds[0]?.wanted?.().world).toBe('realistic');
    await actAndSettle(() => buttonNamed(START_SIMPLE_TEXT)?.click());
    await pump(2);
    // The same view is still the ride's: told the new rung, and not stopped.
    expect(builds[0]?.wanted?.().world).toBe('stylised');
    expect(builds[0]?.stopped()).toBe(false);
  });
});
