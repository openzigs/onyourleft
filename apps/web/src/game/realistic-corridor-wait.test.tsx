// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * #4367: **a realistic ride's loading screen waits for the route's map data
 * too.** A ride starts with what is ready (ADR 0054 D-2.4), so until #4367 a
 * ride pressed before the chooser's corridor read had answered had no corridor
 * for its whole length: no mapped buildings, no cars, no field animals, no
 * side streets. Now stage 1 of #4362's wait (`realistic-start.ts`) ends once
 * the world's files **and** that read have answered — or at once, as before,
 * when the files fail, and at once when the read answers with no corridor.
 *
 * The real `GameView` and simulation. The doubles are the store behind
 * `GamePort`, whose `loadWorldCorridor` answers when the test says; the
 * renderer, whose `loadRealisticWorld` does too; the animation frame; and
 * `sceneFrame`, wrapped so the corridor is read back off the input every frame
 * of the ride is built from — the path a real frame takes to the renderer.
 *
 * #4408, ADR 0116: and a ride started before the read answered takes its
 * corridor up while it rides, which the last describe here holds.
 *
 * ⚠️ What this cannot say: how long a real corridor read takes on the tablet,
 * or whether a rider sees the cars and animals it carries — the owner's
 * moving-ride frame check is that.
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

import { NO_BUILDING_FIELDS, type BuildingFeature } from '@onyourleft/map-features';

import { OSM_ATTRIBUTION } from '../map/basemap';
import { mount, queryAll, settle, settledWhen, type Mounted } from '../testing/mount';

import { endRideAnswer } from './end-ride-testing';

import { GameView, type GamePort, type RidableRoute } from './GameView';
import { HOUSES_NOT_READY_TEXT } from './hud/delivery-announce';
import type { GameRenderer } from './port';
import type { RealisticWorldOutcome } from './realistic-assets';
import {
  REALISTIC_LOADING_TEXT,
  SIMPLE_WORLD_OFFERED_AFTER_MS,
  START_SIMPLE_TEXT,
  START_WITHOUT_SCENERY_TEXT,
} from './realistic-start';
import type { SceneInput } from './scene';
import type { CorridorState, WorldCorridor } from './world-data/corridor';
import { writeRealisticWorldChoice } from './world-preference';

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

/** Each index the street map's render asked for: of which corridor, and how often it read {@link counting}'s streets. */
let indexed: { corridor: WorldCorridor; read: number }[] = [];
let streetReads = 0;

vi.mock('./hud/street-map', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./hud/street-map')>();
  return {
    ...actual,
    streetMapIndex: (...asked: Parameters<typeof actual.streetMapIndex>) => {
      const before = streetReads;
      const index = actual.streetMapIndex(...asked);
      indexed.push({ corridor: asked[0], read: streetReads - before });
      return index;
    },
  };
});

/** `corridor`, counting how often its streets are read. */
function counting(corridor: WorldCorridor): WorldCorridor {
  return Object.defineProperty({ ...corridor }, 'streets', {
    enumerable: true,
    get: () => {
      streetReads += 1;
      return corridor.streets;
    },
  });
}

const ROUTE_ID = 'route-4367';

/** How long the route is, in 10 m steps. */
let routeSteps = 100;

function flatRoute(): RidableRoute {
  const points: RoutePoint[] = [];
  for (let index = 0; index <= routeSteps; index += 1) {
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

/** The route's map data: a corridor built by hand, as the archive's reader would hand it. */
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

/** One call of the port's `loadWorldCorridor`, answered when the test says. */
interface Read {
  readonly signal: AbortSignal;
  readonly answer: (state: CorridorState) => void;
}

let reads: Read[] = [];
let world: ((outcome: RealisticWorldOutcome) => void) | undefined;
let created = 0;
/** The world each view was built to draw, as the renderer was asked. */
let builtFor: string[] = [];
let pending: FrameRequestCallback[] = [];
let nowMs = 0;
let mounted: Mounted | undefined;
let offers: (() => void)[] = [];
/** Whether each view's `prepare` never answers, so stage 2 stays up for the test to look at. */
let prepareHeld = false;

function port(): GamePort {
  return {
    listRoutes: () => Promise.resolve([flatRoute()]),
    loadGhost: () => Promise.resolve(undefined),
    readSensors: () => ({
      rider: { power: watts(220), live: true, paired: true },
      cadence: { value: 88, live: true, paired: true },
      heartRate: { value: 140, live: true, paired: true },
    }),
    loadWorldCorridor: (_route, signal, progress) => {
      progress({ kind: 'reading', done: 1, of: 40 });
      return new Promise<CorridorState>((resolve) => {
        reads.push({ signal, answer: resolve });
      });
    },
  };
}

/** A renderer whose realistic world arrives when the test says, and whose every `prepare` is quick. */
function renderer(): GameRenderer {
  return {
    loadRealisticWorld: () =>
      new Promise<RealisticWorldOutcome>((resolve) => {
        world = resolve;
      }),
    create: (_canvas, settings) => {
      created += 1;
      builtFor.push(settings.world);
      return {
        hasContext: true,
        prepare: () => (prepareHeld ? new Promise<void>(() => undefined) : Promise.resolve()),
        render: () => undefined,
        setQuality: () => undefined,
        setRiderKit: () => undefined,
        setSeason: () => undefined,
        resize: () => undefined,
        destroy: () => undefined,
      };
    },
  };
}

beforeEach(() => {
  inputs.length = 0;
  indexed = [];
  streetReads = 0;
  routeSteps = 100;
  reads = [];
  world = undefined;
  created = 0;
  builtFor = [];
  pending = [];
  nowMs = 1_000_000;
  offers = [];
  prepareHeld = false;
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
      return 4367;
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

async function pressRide(delivery = false): Promise<void> {
  mounted = await mount(
    <GameView
      port={port()}
      renderer={() => Promise.resolve(renderer())}
      now={() => nowMs}
      delivery={delivery}
    />,
  );
  await settle();
  expect(reads).toHaveLength(1);
  const ride = queryAll<HTMLButtonElement>(mounted.container, 'button').find((button) =>
    (button.textContent ?? '').startsWith('Ride '),
  );
  expect(ride).toBeDefined();
  await act(async () => {
    ride?.click();
    await Promise.resolve();
  });
  await settle();
}

function rideButton(): HTMLButtonElement | undefined {
  return queryAll<HTMLButtonElement>(mounted?.container ?? document, 'button').find((button) =>
    (button.textContent ?? '').startsWith('Ride '),
  );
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

describe('a realistic ride waits for its map data on the loading screen — #4367', () => {
  it('pressed before the corridor arrives, starts once it has, and every frame carries it from the first', async () => {
    await pressRide();
    await actAndSettle(() => world?.({ loaded: true }));
    await pump(4);
    // The world has loaded and the map data has not: still on stage 1, with
    // nothing built and no frame asked for.
    expect(loadingShown()).toBe(true);
    expect(created).toBe(0);
    expect(inputs).toEqual([]);
    // The read runs on under the screen.
    expect(reads[0]?.signal.aborted).toBe(false);
    await actAndSettle(() => reads[0]?.answer({ kind: 'ready', corridor: CORRIDOR }));
    // #4709: the town is planned on the loading screen a slice a task.
    await settledWhen(() => pending.length > 0, 'the ride asking for its first frame');
    await pump(10);
    expect(created).toBe(1);
    expect(loadingShown()).toBe(false);
    expect(inputs.length).toBeGreaterThan(3);
    // Read back off the input the ride's frames are built from, the first included.
    expect(inputs[0]?.worldCorridor).toBe(CORRIDOR);
    for (const input of inputs) expect(input.worldCorridor).toBe(CORRIDOR);
  });

  it('starts at once without it when the read answers offline, with no wait beyond the world', async () => {
    await pressRide();
    await actAndSettle(() => world?.({ loaded: true }));
    await pump(2);
    expect(created).toBe(0);
    await actAndSettle(() => reads[0]?.answer({ kind: 'unavailable', why: 'offline' }));
    await pump(10);
    expect(created).toBe(1);
    expect(loadingShown()).toBe(false);
    expect(inputs.length).toBeGreaterThan(3);
    for (const input of inputs) expect(input.worldCorridor).toBeUndefined();
  });

  it('waits for nothing more once the read has already failed: it starts as the world arrives', async () => {
    mounted = await mount(
      <GameView port={port()} renderer={() => Promise.resolve(renderer())} now={() => nowMs} />,
    );
    await settle();
    await actAndSettle(() => reads[0]?.answer({ kind: 'unavailable', why: 'offline' }));
    const ride = queryAll<HTMLButtonElement>(mounted.container, 'button').find((button) =>
      (button.textContent ?? '').startsWith('Ride '),
    );
    await actAndSettle(() => ride?.click());
    expect(loadingShown()).toBe(true);
    await actAndSettle(() => world?.({ loaded: true }));
    await pump(10);
    expect(created).toBe(1);
    expect(loadingShown()).toBe(false);
    for (const input of inputs) expect(input.worldCorridor).toBeUndefined();
  });

  it('does not wait for the read when the world fails: the stylised fallback starts at once, as it did', async () => {
    await pressRide();
    await actAndSettle(() => world?.({ loaded: false, offline: true, detail: 'offline' }));
    await pump(10);
    expect(created).toBe(1);
    expect(loadingShown()).toBe(false);
    expect(inputs.length).toBeGreaterThan(3);
  });

  it('starts in the simple world at the rider’s press while the read is still running', async () => {
    await pressRide();
    await actAndSettle(() => world?.({ loaded: true }));
    await actAndSettle(() => offers.shift()?.());
    const simple = queryAll<HTMLButtonElement>(mounted?.container ?? document, 'button').find(
      (button) => button.textContent === START_SIMPLE_TEXT,
    );
    expect(simple).toBeDefined();
    expect(created).toBe(0);
    await actAndSettle(() => simple?.click());
    await pump(10);
    expect(created).toBe(1);
    expect(loadingShown()).toBe(false);
  });

  it('waits on the read that replaced an abandoned one, and rides what it answers', async () => {
    await pressRide();
    await actAndSettle(() => world?.({ loaded: true }));
    // A new port: the chooser's read is abandoned and asked again, under the screen.
    await mounted?.rerender(
      <GameView port={port()} renderer={() => Promise.resolve(renderer())} now={() => nowMs} />,
    );
    await settle();
    // Asked again, and only the last ask is still running.
    expect(reads.length).toBeGreaterThan(1);
    const last = reads.at(-1);
    for (const read of reads.slice(0, -1)) expect(read.signal.aborted).toBe(true);
    expect(last?.signal.aborted).toBe(false);
    await pump(4);
    expect(created).toBe(0);
    expect(loadingShown()).toBe(true);
    await actAndSettle(() => last?.answer({ kind: 'ready', corridor: CORRIDOR }));
    await settledWhen(() => pending.length > 0, 'the ride asking for its first frame');
    await pump(10);
    expect(created).toBe(1);
    expect(inputs[0]?.worldCorridor).toBe(CORRIDOR);
  });

  it('cancels the read when the loading screen is left, and starts nothing', async () => {
    await pressRide();
    await actAndSettle(() => world?.({ loaded: true }));
    expect(loadingShown()).toBe(true);
    const read = reads[0];
    expect(read?.signal.aborted).toBe(false);
    mounted?.unmount();
    mounted = undefined;
    expect(read?.signal.aborted).toBe(true);
    // A read that answers anyway starts nothing.
    await act(async () => {
      read?.answer({ kind: 'ready', corridor: CORRIDOR });
      await Promise.resolve();
    });
    expect(created).toBe(0);
    expect(inputs).toEqual([]);
  });
});

describe('Start without scenery — the owner’s ruling of 2026-12-14 on PR #4402', () => {
  it('is offered at twenty seconds beside the simple world, with the world loaded and the read running', async () => {
    await pressRide();
    await actAndSettle(() => world?.({ loaded: true }));
    expect(buttonNamed(START_WITHOUT_SCENERY_TEXT)).toBeUndefined();
    await actAndSettle(() => offers.shift()?.());
    expect(buttonNamed(START_SIMPLE_TEXT)).toBeDefined();
    expect(buttonNamed(START_WITHOUT_SCENERY_TEXT)).toBeDefined();
  });

  it('is not offered while the world has not loaded, and is once it has', async () => {
    await pressRide();
    await actAndSettle(() => offers.shift()?.());
    expect(buttonNamed(START_SIMPLE_TEXT)).toBeDefined();
    expect(buttonNamed(START_WITHOUT_SCENERY_TEXT)).toBeUndefined();
    await actAndSettle(() => world?.({ loaded: true }));
    expect(buttonNamed(START_WITHOUT_SCENERY_TEXT)).toBeDefined();
  });

  it('is not offered when the world failed: the stylised fallback has started', async () => {
    await pressRide();
    await actAndSettle(() => offers.shift()?.());
    await actAndSettle(() => world?.({ loaded: false, offline: true, detail: 'offline' }));
    expect(buttonNamed(START_WITHOUT_SCENERY_TEXT)).toBeUndefined();
  });

  it('goes when the read answers: stage 2 offers only the simple world', async () => {
    await pressRide();
    await actAndSettle(() => world?.({ loaded: true }));
    await actAndSettle(() => offers.shift()?.());
    expect(buttonNamed(START_WITHOUT_SCENERY_TEXT)).toBeDefined();
    await actAndSettle(() => reads[0]?.answer({ kind: 'ready', corridor: CORRIDOR }));
    // No frame yet: the screen is up, waiting on the first frame's prepare.
    expect(loadingShown()).toBe(true);
    expect(buttonNamed(START_SIMPLE_TEXT)).toBeDefined();
    expect(buttonNamed(START_WITHOUT_SCENERY_TEXT)).toBeUndefined();
  });

  it('starts the ride at once in the realistic world, with no corridor', async () => {
    await pressRide();
    await actAndSettle(() => world?.({ loaded: true }));
    await actAndSettle(() => offers.shift()?.());
    expect(created).toBe(0);
    await actAndSettle(() => buttonNamed(START_WITHOUT_SCENERY_TEXT)?.click());
    await pump(10);
    expect(created).toBe(1);
    expect(builtFor).toEqual(['realistic']);
    expect(loadingShown()).toBe(false);
    expect(inputs.length).toBeGreaterThan(3);
    for (const input of inputs) expect(input.worldCorridor).toBeUndefined();
  });

  // PR #4402's review, from here on.
  it('ends no later wait when pressed in the render between the read answering and the button going', async () => {
    prepareHeld = true;
    await pressRide();
    await actAndSettle(() => world?.({ loaded: true }));
    await actAndSettle(() => offers.shift()?.());
    const scenery = buttonNamed(START_WITHOUT_SCENERY_TEXT);
    expect(scenery).toBeDefined();
    await act(async () => {
      reads[0]?.answer({ kind: 'ready', corridor: CORRIDOR });
      // Long enough for stage 1 to end on the answer and stage 2 to begin,
      // inside one act, so nothing has been drawn again yet.
      for (let tick = 0; tick < 50; tick += 1) await Promise.resolve();
      expect(scenery?.isConnected).toBe(true);
      scenery?.click();
    });
    await settle();
    await settledWhen(() => pending.length > 0, 'the ride asking for its first frame');
    await pump(10);
    // Stage 2 began on the corridor, and the press did not end it: the first
    // frame is not prepared, so the ride has not started.
    expect(created).toBe(1);
    expect(inputs.length).toBeGreaterThan(0);
    for (const input of inputs) expect(input.worldCorridor).toBe(CORRIDOR);
    expect(loadingShown()).toBe(true);
    expect(buttonNamed(START_SIMPLE_TEXT)).toBeDefined();
  });

  it('hands its focus to the simple world as it goes with the screen still up (WCAG 2.4.3)', async () => {
    prepareHeld = true;
    await pressRide();
    await actAndSettle(() => world?.({ loaded: true }));
    await actAndSettle(() => offers.shift()?.());
    const scenery = buttonNamed(START_WITHOUT_SCENERY_TEXT);
    scenery?.focus();
    expect(document.activeElement).toBe(scenery);
    await actAndSettle(() => reads[0]?.answer({ kind: 'ready', corridor: CORRIDOR }));
    await pump(4);
    expect(loadingShown()).toBe(true);
    expect(buttonNamed(START_WITHOUT_SCENERY_TEXT)).toBeUndefined();
    const simple = buttonNamed(START_SIMPLE_TEXT);
    expect(simple).toBeDefined();
    expect(document.activeElement).toBe(simple);
  });

  // The review of 18d956482, from here on.
  it('moves no focus the rider left elsewhere when the read answers', async () => {
    prepareHeld = true;
    await pressRide();
    await actAndSettle(() => world?.({ loaded: true }));
    await actAndSettle(() => offers.shift()?.());
    expect(buttonNamed(START_WITHOUT_SCENERY_TEXT)).toBeDefined();
    (document.activeElement as HTMLElement | null)?.blur();
    expect(document.activeElement).toBe(document.body);
    await actAndSettle(() => reads[0]?.answer({ kind: 'ready', corridor: CORRIDOR }));
    await pump(4);
    expect(loadingShown()).toBe(true);
    expect(buttonNamed(START_SIMPLE_TEXT)).toBeDefined();
    expect(document.activeElement).toBe(document.body);
  });

  it('puts focus on the screen’s sentence when pressed, on no button and not on the page', async () => {
    prepareHeld = true;
    await pressRide();
    await actAndSettle(() => world?.({ loaded: true }));
    await actAndSettle(() => offers.shift()?.());
    const scenery = buttonNamed(START_WITHOUT_SCENERY_TEXT);
    scenery?.focus();
    expect(document.activeElement).toBe(scenery);
    await actAndSettle(() => scenery?.click());
    await pump(4);
    // Stage 2 waits on the first frame, with the simple world still offered.
    expect(loadingShown()).toBe(true);
    expect(buttonNamed(START_SIMPLE_TEXT)).toBeDefined();
    const focused = document.activeElement;
    expect(focused?.tagName).not.toBe('BUTTON');
    expect(focused).not.toBe(document.body);
    expect(focused?.getAttribute('role')).toBe('status');
    expect(focused?.textContent).toBe(REALISTIC_LOADING_TEXT);
  });

  it('is not undone by a held Enter’s repeat: pressing what has focus again keeps the realistic world', async () => {
    prepareHeld = true;
    await pressRide();
    await actAndSettle(() => world?.({ loaded: true }));
    await actAndSettle(() => offers.shift()?.());
    const scenery = buttonNamed(START_WITHOUT_SCENERY_TEXT);
    scenery?.focus();
    await actAndSettle(() => scenery?.click());
    await pump(2);
    expect(builtFor).toEqual(['realistic']);
    // A key's repeat activates whatever now has focus.
    await actAndSettle(() => (document.activeElement as HTMLElement | null)?.click());
    await pump(6);
    expect(builtFor).toEqual(['realistic']);
    expect(loadingShown()).toBe(true);
  });

  it('is not offered on a later ride by an earlier ride’s world arriving late', async () => {
    await pressRide();
    // Ride 1 leaves for the simple world before its realistic world arrives.
    const first = world;
    await actAndSettle(() => offers.shift()?.());
    await actAndSettle(() => buttonNamed(START_SIMPLE_TEXT)?.click());
    await pump(6);
    expect(loadingShown()).toBe(false);
    await actAndSettle(() => buttonNamed('End ride')?.click());
    await actAndSettle(() => endRideAnswer(document, 'End ride').click());
    // Ride 2: its own world has not arrived.
    await actAndSettle(() => rideButton()?.click());
    expect(loadingShown()).toBe(true);
    expect(world).not.toBe(first);
    // Ride 1's world arrives now, and ride 2's twenty seconds pass.
    await actAndSettle(() => first?.({ loaded: true }));
    await actAndSettle(() => offers.shift()?.());
    expect(buttonNamed(START_SIMPLE_TEXT)).toBeDefined();
    expect(buttonNamed(START_WITHOUT_SCENERY_TEXT)).toBeUndefined();
  });
});

describe('a corridor that arrives once the ride has started — #4408, ADR 0116', () => {
  /** A house `off` metres off the road, `along` metres up it. */
  const house = (along: number, off = 15): BuildingFeature => ({
    kind: 'building',
    heightMetres: 6,
    minHeightMetres: null,
    ...NO_BUILDING_FIELDS,
    rings: [Float32Array.of(off, along, off + 9, along, off + 9, along + 9, off, along + 9)],
  });
  /** Six kilometres of mapped road: a house at 400 m and one at 5 km, and the road's own name. */
  const LONG: WorldCorridor = {
    routeId: ROUTE_ID,
    origin: { latitude: 51.5, longitude: -0.12, elevation: 10 },
    covered: () => true,
    coveredBoxes: [{ minX: -600, maxX: 600, minZ: -600, maxZ: 6_600 }],
    landUse: [],
    buildings: [house(400), house(5_000)],
    paths: [],
    streets: [
      {
        kind: 'minor_road',
        kindDetail: 'residential',
        grade: 'ground',
        line: Float32Array.of(0, 0, 0, 5_990),
        name: 'Placeholder Road',
      },
    ],
  };

  beforeEach(() => {
    routeSteps = 600;
  });

  /** Presses *Ride*, waits out the loading screen, and starts with the read still running. */
  async function startWithout(button: string, delivery = false): Promise<void> {
    await pressRide(delivery);
    await actAndSettle(() => world?.({ loaded: true }));
    await actAndSettle(() => offers.shift()?.());
    await actAndSettle(() => buttonNamed(button)?.click());
    await pump(4);
    expect(created).toBe(1);
    expect(loadingShown()).toBe(false);
  }

  /** Frames until the ride's newest one has a corridor, at most `most` of them. */
  async function pumpUntilTakenUp(most = 50): Promise<void> {
    for (let frame = 0; frame < most && inputs.at(-1)?.worldCorridor === undefined; frame += 1) {
      await pump(1);
    }
  }

  const creditShown = (): boolean => text().includes(OSM_ATTRIBUTION);
  const streetMapShown = (): boolean =>
    mounted?.container.querySelector('.oyl-hud__street-map') != null;

  for (const button of [START_WITHOUT_SCENERY_TEXT, START_SIMPLE_TEXT]) {
    it(`is taken up once, past what the rider can see, after “${button}”`, async () => {
      await startWithout(button);
      // The read is the ride's now, and runs on under it.
      expect(reads).toHaveLength(1);
      expect(reads[0]?.signal.aborted).toBe(false);
      const without = inputs.length;
      expect(without).toBeGreaterThan(0);
      expect(creditShown()).toBe(false);
      expect(streetMapShown()).toBe(false);

      await actAndSettle(() => reads[0]?.answer({ kind: 'ready', corridor: LONG }));
      await pumpUntilTakenUp();
      await pump(10);

      const first = inputs.findIndex((input) => input.worldCorridor !== undefined);
      expect(first).toBeGreaterThanOrEqual(without);
      for (const input of inputs.slice(0, first)) {
        expect(input.landClass).toBeUndefined();
        expect(input.mappedBuildings).toBeUndefined();
        expect(input.mappedTown).toBeUndefined();
        // Named from the first frame, so the view prepares for what may come.
        expect(input.streetNames).toEqual([]);
      }
      // One world from there on, all of it from the one corridor.
      const taken = inputs[first];
      for (const input of inputs.slice(first)) {
        expect(input.worldCorridor).toBe(taken?.worldCorridor);
        expect(input.landClass).toBe(taken?.landClass);
        expect(input.mappedBuildings).toBe(taken?.mappedBuildings);
        expect(input.mappedTown).toBe(taken?.mappedTown);
      }
      // The near house is under the rider's nose and is not in it; the far one is.
      expect(taken?.worldCorridor?.buildings).toEqual([LONG.buildings[1]]);
      expect(taken?.mappedBuildings?.plans).toHaveLength(1);
      expect(taken?.streetNames?.length).toBeGreaterThan(0);
      expect(taken?.landClass?.covered(0, 400)).toBe(false);
      expect(taken?.landClass?.covered(0, 5_000)).toBe(true);
      // The credit is owed from then on, and the plan view draws the streets.
      expect(creditShown()).toBe(true);
      expect(streetMapShown()).toBe(true);
    });
  }

  it('files the street map before the render that first shows it', async () => {
    await startWithout(START_WITHOUT_SCENERY_TEXT);
    const corridor = counting(LONG);
    await actAndSettle(() => reads[0]?.answer({ kind: 'ready', corridor }));
    await pumpUntilTakenUp();
    await pump(2);
    expect(streetMapShown()).toBe(true);
    expect(streetReads).toBeGreaterThan(0);
    expect(indexed.length).toBeGreaterThan(0);
    for (const each of indexed) {
      // The whole corridor: a map, not scenery, so no box is left out of it (ADR 0116 D-4).
      expect(each.corridor).toBe(corridor);
      expect(each.read).toBe(0);
    }
  });

  it('rides on without scenery when the planning fails, and logs the error’s class alone', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await startWithout(START_WITHOUT_SCENERY_TEXT);
    const broken = Object.defineProperty({ ...LONG }, 'streets', {
      enumerable: true,
      get: () => {
        throw new RangeError('Placeholder Road at 51.501364');
      },
    });
    await actAndSettle(() => reads[0]?.answer({ kind: 'ready', corridor: broken }));
    await pump(10);
    expect(logged.mock.calls).toEqual([
      ['On Your Left: a fault in planning the scenery (RangeError); the ride goes on without it.'],
    ]);
    const frames = inputs.length;
    await pump(5);
    expect(inputs.length).toBeGreaterThan(frames);
    for (const input of inputs) expect(input.worldCorridor).toBeUndefined();
    expect(creditShown()).toBe(false);
  });

  it('changes nothing, and says nothing, when the read ends with none', async () => {
    await startWithout(START_WITHOUT_SCENERY_TEXT);
    const before = text();
    await actAndSettle(() => reads[0]?.answer({ kind: 'unavailable', why: 'offline' }));
    await pump(20);
    for (const input of inputs) expect(input.worldCorridor).toBeUndefined();
    expect(creditShown()).toBe(false);
    expect(before).not.toBe('');
    expect(text()).not.toMatch(/map data|scenery/i);
  });

  it('changes nothing on a road the rider can see all of', async () => {
    routeSteps = 150;
    await startWithout(START_WITHOUT_SCENERY_TEXT);
    await actAndSettle(() => reads[0]?.answer({ kind: 'ready', corridor: LONG }));
    await pump(30);
    for (const input of inputs) expect(input.worldCorridor).toBeUndefined();
    // No map data is drawn, so none is credited.
    expect(creditShown()).toBe(false);
    expect(streetMapShown()).toBe(false);
  });

  it('begins no Delivery round: the ride rides on as an ordinary one, with the scenery', async () => {
    await startWithout(START_WITHOUT_SCENERY_TEXT, true);
    expect(text()).toContain(HOUSES_NOT_READY_TEXT);
    // Houses enough past the box, and near enough to the road, for a round to begin from them.
    const buildings = Array.from({ length: 120 }, (_, index) => house(2_600 + index * 25, 9));
    await actAndSettle(() => reads[0]?.answer({ kind: 'ready', corridor: { ...LONG, buildings } }));
    await pumpUntilTakenUp();
    await pump(4);
    expect(inputs.at(-1)?.mappedBuildings?.plans.length).toBeGreaterThan(50);
    // A round's parked cars are its obstacles, so a ride on one draws none (#3278).
    expect(inputs.at(-1)?.parkedCars).toBe(true);
    expect(text()).not.toMatch(/Score/);
  });

  it('stops the read when the ride ends, and a late answer reaches no later ride', async () => {
    await startWithout(START_WITHOUT_SCENERY_TEXT);
    const [first] = reads;
    await actAndSettle(() => buttonNamed('End ride')?.click());
    await actAndSettle(() => endRideAnswer(document, 'End ride').click());
    expect(first?.signal.aborted).toBe(true);
    // Back on the picker, which reads for itself.
    expect(reads.length).toBeGreaterThan(1);
    expect(reads.at(-1)?.signal.aborted).toBe(false);
    const frames = inputs.length;
    await actAndSettle(() => reads.at(-1)?.answer({ kind: 'unavailable', why: 'offline' }));
    await actAndSettle(() => rideButton()?.click());
    await actAndSettle(() => world?.({ loaded: true }));
    await actAndSettle(() => first?.answer({ kind: 'ready', corridor: LONG }));
    await pump(30);
    expect(inputs.length).toBeGreaterThan(frames);
    for (const input of inputs) expect(input.worldCorridor).toBeUndefined();
  });

  it('stops planning an answer when the ride ends under it', async () => {
    await startWithout(START_WITHOUT_SCENERY_TEXT);
    await actAndSettle(() => reads[0]?.answer({ kind: 'ready', corridor: LONG }));
    await actAndSettle(() => buttonNamed('End ride')?.click());
    await actAndSettle(() => endRideAnswer(document, 'End ride').click());
    await actAndSettle(() => reads.at(-1)?.answer({ kind: 'unavailable', why: 'offline' }));
    await actAndSettle(() => rideButton()?.click());
    await actAndSettle(() => world?.({ loaded: true }));
    await pump(30);
    for (const input of inputs) expect(input.worldCorridor).toBeUndefined();
    expect(creditShown()).toBe(false);
  });

  it('stops the read when the screen is left', async () => {
    await startWithout(START_WITHOUT_SCENERY_TEXT);
    mounted?.unmount();
    mounted = undefined;
    expect(reads[0]?.signal.aborted).toBe(true);
  });
});
