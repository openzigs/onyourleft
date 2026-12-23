// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * #4709: **the loading screen does not freeze while a realistic ride is made
 * ready.** Until #4709 three long tasks ran behind it with no frame between
 * them, seconds long on a tablet. Two of them are `GameView`'s to break up,
 * and this file holds both:
 *
 * - **the town's plan** ran in the task that ended the file load. It is now
 *   planned on the loading screen, a slice a task (`steps.ts` §`inTasks`);
 * - **the view** was built in one task. A held ride's is now asked for a part
 *   a task (`port.ts` §`GameRenderer.createInParts`), and no frame is built
 *   until it is whole.
 *
 * The real `GameView` and simulation. The doubles are the store behind
 * `GamePort`, whose corridor is ready when the test says; the renderer, whose
 * world, view and `prepare` arrive when the test says; the animation frame;
 * `rideScenerySteps`, with {@link PLAN_STEPS} counted steps put before the
 * real plan; and `inTasks`' slice, set to nothing so that every step is a
 * task of its own whatever the runner's speed.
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

import { GameView, type GamePort, type RidableRoute } from './GameView';
import type { GameRenderer, GameView as RendererView } from './port';
import type { QualitySettings } from './quality';
import type { RealisticWorldOutcome } from './realistic-assets';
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

vi.mock('./late-scenery', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./late-scenery')>();
  return {
    ...actual,
    rideScenerySteps: function* (...asked: Parameters<typeof actual.rideScenerySteps>) {
      plans += 1;
      for (let step = 0; step < PLAN_STEPS; step += 1) {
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

vi.mock('./scene', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./scene')>();
  return {
    ...actual,
    sceneFrame: (input: SceneInput) => {
      inputs.push(input);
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
      ? { loadWorldCorridor: () => Promise.resolve({ kind: 'ready' as const, corridor: CORRIDOR }) }
      : {}),
  };
}

/** What `GameView` did with one view, in order. */
type ViewCall =
  | { readonly kind: 'setQuality'; readonly world: QualitySettings['world'] }
  | { readonly kind: 'prepare' }
  | { readonly kind: 'render' }
  | { readonly kind: 'destroy' };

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
    destroy: () => {
      calls.push({ kind: 'destroy' });
    },
  };
}

/** One ask for a view built in parts, handed over or refused when the test says. */
interface Build {
  readonly world: QualitySettings['world'];
  readonly stopped: () => boolean;
  readonly hand: (view: RendererView | undefined) => void;
  readonly fail: (error: unknown) => void;
}

let world: ((outcome: RealisticWorldOutcome) => void) | undefined;
/** The world each view built in one go was asked to draw. */
let created: QualitySettings['world'][] = [];
let builds: Build[] = [];
/** What was done with the view built in one go. */
let createdCalls: ViewCall[] = [];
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
      return recordingView(createdCalls);
    },
    ...(parts
      ? {
          createInParts: (_canvas, settings, stopped) =>
            new Promise<RendererView | undefined>((resolve, reject) => {
              builds.push({ world: settings.world, stopped, hand: resolve, fail: reject });
            }),
        }
      : {}),
  };
}

beforeEach(() => {
  plans = 0;
  planSteps = 0;
  inputs.length = 0;
  mapped = true;
  world = undefined;
  created = [];
  builds = [];
  createdCalls = [];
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
  if (mapped) {
    for (let turn = 0; turn < 200 && !text().includes('Towns from map data: ready'); turn += 1) {
      await settle();
    }
    expect(text()).toContain('Towns from map data: ready');
  } else {
    await settle();
  }
  const ride = queryAll<HTMLButtonElement>(mounted.container, 'button').find((button) =>
    (button.textContent ?? '').startsWith('Ride '),
  );
  expect(ride).toBeDefined();
  await actAndSettle(() => ride?.click());
}

/** The world's files arrive, and the ride gets as far as asking for its first frame. */
async function worldLoaded(): Promise<void> {
  await actAndSettle(() => world?.({ loaded: true }));
  await settledWhen(() => pending.length > 0, 'the ride asking for its first frame');
}

describe('the town is planned on the loading screen, a slice a task — #4709', () => {
  it('plans nothing in the task that ends the file load, and all of it before the ride’s first frame', async () => {
    await pressRide();
    expect(loadingShown()).toBe(true);
    let inTheLoadsTask = -1;
    await act(async () => {
      world?.({ loaded: true });
      // Everything the load's end runs with no task between: the thread is
      // handed back before the plan's first step.
      await microtasks();
      inTheLoadsTask = planSteps;
    });
    expect(inTheLoadsTask).toBe(0);
    await settledWhen(() => pending.length > 0, 'the ride asking for its first frame');
    expect(planSteps).toBe(PLAN_STEPS);
    // Planned once: the ride draws what its loading screen planned.
    expect(plans).toBe(1);
    await pump(10);
    expect(created).toEqual(['realistic']);
    expect(loadingShown()).toBe(false);
    expect(inputs.length).toBeGreaterThan(3);
    for (const input of inputs) expect(input.worldCorridor).toBe(CORRIDOR);
    expect(inputs[0]?.mappedBuildings).toBeDefined();
  });

  it('takes its steps up in tasks of their own: a rider who leaves between two stops the rest', async () => {
    await pressRide();
    await act(async () => {
      world?.({ loaded: true });
      await Promise.resolve();
    });
    // A task at a time, until the plan has begun. It runs one step a task
    // here, so it cannot have run on to its end.
    while (planSteps === 0) await nextTask();
    const before = planSteps;
    expect(before).toBeLessThan(PLAN_STEPS);
    mounted?.unmount();
    mounted = undefined;
    for (let turn = 0; turn < 5; turn += 1) await settle();
    // Nothing more was planned, and nothing was started.
    expect(planSteps).toBe(before);
    expect(created).toEqual([]);
    expect(inputs).toEqual([]);
  });

  it('finishes the plan when the rider starts in the simple world meanwhile, and starts there', async () => {
    await pressRide();
    await actAndSettle(() => offers[0]?.());
    await act(async () => {
      world?.({ loaded: true });
      await Promise.resolve();
    });
    while (planSteps === 0) await nextTask();
    expect(planSteps).toBeLessThan(PLAN_STEPS);
    await act(async () => {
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

  it('plans a ride that is not held in one go, at its press — the control', async () => {
    writeRealisticWorldChoice(localStorage, false);
    await pressRide();
    // No loading screen, and the plan whole by the time the press has settled.
    expect(loadingShown()).toBe(false);
    expect(planSteps).toBe(PLAN_STEPS);
    expect(plans).toBe(1);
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
    expect(created).toEqual(['realistic']);
    expect(loadingShown()).toBe(false);
    expect(createdCalls.map((call) => call.kind)).toContain('render');
  });
});
