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

import { endRideAnswer } from './end-ride-testing';

import { GameView, type GamePort, type RidableRoute } from './GameView';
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

  it('keeps the world fixed at the start: a corridor answered after it changes no frame (ADR 0054 D-2.4)', async () => {
    await pressRide();
    await actAndSettle(() => world?.({ loaded: true }));
    await actAndSettle(() => offers.shift()?.());
    await actAndSettle(() => buttonNamed(START_WITHOUT_SCENERY_TEXT)?.click());
    await pump(4);
    expect(created).toBe(1);
    // The ride left the chooser, so its read was abandoned (D-2.4: no read
    // while a ride records) …
    expect(reads[0]?.signal.aborted).toBe(true);
    // … and one that answers anyway reaches no frame of this ride.
    const before = inputs.length;
    await actAndSettle(() => reads[0]?.answer({ kind: 'ready', corridor: CORRIDOR }));
    await pump(6);
    expect(inputs.length).toBeGreaterThan(before);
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
