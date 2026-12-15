// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * #4367: **a realistic ride's loading screen waits for the route's map data
 * too.** The world is fixed at the start (ADR 0054 D-2.4), so until #4367 a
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

import { mount, queryAll, settle, type Mounted } from '../testing/mount';

import { GameView, type GamePort, type RidableRoute } from './GameView';
import type { GameRenderer } from './port';
import type { RealisticWorldOutcome } from './realistic-assets';
import {
  REALISTIC_LOADING_TEXT,
  SIMPLE_WORLD_OFFERED_AFTER_MS,
  START_SIMPLE_TEXT,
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

const ROUTE_ID = 'route-4367';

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
let pending: FrameRequestCallback[] = [];
let nowMs = 0;
let mounted: Mounted | undefined;
let offers: (() => void)[] = [];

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
    create: () => {
      created += 1;
      return {
        hasContext: true,
        prepare: () => Promise.resolve(),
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
  reads = [];
  world = undefined;
  created = 0;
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

async function pressRide(): Promise<void> {
  mounted = await mount(
    <GameView port={port()} renderer={() => Promise.resolve(renderer())} now={() => nowMs} />,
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

async function act4367(step: () => void): Promise<void> {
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
    await act4367(() => world?.({ loaded: true }));
    await pump(4);
    // The world has loaded and the map data has not: still on stage 1, with
    // nothing built and no frame asked for.
    expect(loadingShown()).toBe(true);
    expect(created).toBe(0);
    expect(inputs).toEqual([]);
    // The read runs on under the screen.
    expect(reads[0]?.signal.aborted).toBe(false);
    await act4367(() => reads[0]?.answer({ kind: 'ready', corridor: CORRIDOR }));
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
    await act4367(() => world?.({ loaded: true }));
    await pump(2);
    expect(created).toBe(0);
    await act4367(() => reads[0]?.answer({ kind: 'unavailable', why: 'offline' }));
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
    await act4367(() => reads[0]?.answer({ kind: 'unavailable', why: 'offline' }));
    const ride = queryAll<HTMLButtonElement>(mounted.container, 'button').find((button) =>
      (button.textContent ?? '').startsWith('Ride '),
    );
    await act4367(() => ride?.click());
    expect(loadingShown()).toBe(true);
    await act4367(() => world?.({ loaded: true }));
    await pump(10);
    expect(created).toBe(1);
    expect(loadingShown()).toBe(false);
    for (const input of inputs) expect(input.worldCorridor).toBeUndefined();
  });

  it('does not wait for the read when the world fails: the stylised fallback starts at once, as it did', async () => {
    await pressRide();
    await act4367(() => world?.({ loaded: false, offline: true, detail: 'offline' }));
    await pump(10);
    expect(created).toBe(1);
    expect(loadingShown()).toBe(false);
    expect(inputs.length).toBeGreaterThan(3);
  });

  it('starts in the simple world at the rider’s press while the read is still running', async () => {
    await pressRide();
    await act4367(() => world?.({ loaded: true }));
    await act4367(() => offers.shift()?.());
    const simple = queryAll<HTMLButtonElement>(mounted?.container ?? document, 'button').find(
      (button) => button.textContent === START_SIMPLE_TEXT,
    );
    expect(simple).toBeDefined();
    expect(created).toBe(0);
    await act4367(() => simple?.click());
    await pump(10);
    expect(created).toBe(1);
    expect(loadingShown()).toBe(false);
  });

  it('waits on the read that replaced an abandoned one, and rides what it answers', async () => {
    await pressRide();
    await act4367(() => world?.({ loaded: true }));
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
    await act4367(() => last?.answer({ kind: 'ready', corridor: CORRIDOR }));
    await pump(10);
    expect(created).toBe(1);
    expect(inputs[0]?.worldCorridor).toBe(CORRIDOR);
  });

  it('cancels the read when the loading screen is left, and starts nothing', async () => {
    await pressRide();
    await act4367(() => world?.({ loaded: true }));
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
