// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * #4362: a realistic ride held on its loading screen has not started, so the
 * frames the loop draws for it say nothing to the recording under the ride.
 * `realistic-loading-wiring.test.tsx` holds the clock, the recording, the lap
 * and the trainer; this file holds the rest of what `rideFrame(held)` leaves
 * out, on the two kinds of ride that reach it with something to say: a solo
 * ride behind the pacer, whose draft state exists from its first frame, and an
 * open-world ride, whose follower names a street from its first frame.
 *
 * Each case rides the real `GameView`, simulation and trainer port, and reads
 * back what the recording under the ride was handed, through the port's own
 * methods — while the world is held, and again once the ride has started, so
 * a guard that holds back for ever is as red as one that is missing.
 */

import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  RollingRoute,
  altitudeMetres,
  degreesLatitude,
  degreesLongitude,
  geographicPosition,
  routeProfile,
  watts,
  type RollingEdge,
  type RoutePoint,
} from '@onyourleft/domain';
import { gridGraph, roughGround } from '@onyourleft/domain/rolling-testing';

import { mount, queryAll, settle, type Mounted } from '../testing/mount';
import { GameView, linkedRouteId, type GamePort, type RidableRoute } from './GameView';
import type { GameRenderer } from './port';
import { fixtureStart, START_COLUMN, START_ROW } from './open-world/fixture-testing';
import { OPEN_WORLD_ROUTE_ID, type OpenWorldSessions } from './open-world/ride';
import { OpenWorldRoad } from './open-world/road';
import type { RealisticWorldOutcome } from './realistic-assets';
import { REALISTIC_LOADING_TEXT } from './realistic-start';
import type { SoloDraftState } from './solo-draft';
import { NO_GAME_TRAINER, type GameTrainerPort } from './trainer-port';
import { writeRealisticWorldChoice } from './world-preference';

/** Five level kilometres. */
function levelRoute(): RidableRoute {
  const points: RoutePoint[] = [];
  for (let index = 0; index <= 500; index += 1) {
    points.push({
      position: geographicPosition(
        degreesLatitude(51.5 + (index * 10) / 111_320),
        degreesLongitude(-0.12),
      ),
      elevation: altitudeMetres(10),
    });
  }
  return { id: 'route-level', name: 'Level', profile: routeProfile(points), attempts: 0 };
}

/** A grid of streets, ridden east from its corner along row 3. */
function road(): OpenWorldRoad {
  const { graph, edges } = gridGraph(
    [0, 180, 410, 600, 870, 1_050, 1_330, 1_520, 1_790, 2_000, 2_260, 2_450],
    [0, 230, 400, 650, 820, 1_090, 1_280, 1_510],
    roughGround,
    3,
  );
  return new OpenWorldRoad(
    new RollingRoute(graph, edges.find((edge) => edge.id === 'h0,3') as RollingEdge),
  );
}

function openWorldSessions(): OpenWorldSessions {
  let start = fixtureStart(START_COLUMN, START_ROW) as ReturnType<typeof fixtureStart> | undefined;
  return {
    take: () => {
      const taken = start;
      start = undefined;
      return taken;
    },
    open: () => ({
      ready: Promise.resolve({
        kind: 'ready' as const,
        route: {
          id: OPEN_WORLD_ROUTE_ID,
          name: 'Open world',
          profile: road().view.profile,
          attempts: 0,
        },
        road,
      }),
      stop: () => undefined,
    }),
  };
}

function port(open: boolean): GamePort {
  return {
    listRoutes: () => Promise.resolve(open ? [] : [levelRoute()]),
    loadGhost: () => Promise.resolve(undefined),
    readSensors: () => ({
      rider: { power: watts(220), live: true, paired: true },
      cadence: { value: 90, live: true, paired: true },
      heartRate: { value: 140, live: true, paired: true },
    }),
    ...(open ? { openWorld: openWorldSessions() } : {}),
  };
}

/** What the recording under the ride was told. */
let told = { drafts: [] as SoloDraftState[], opened: 0, places: 0, routes: [] as string[] };
let answer: (outcome: RealisticWorldOutcome) => void = () => undefined;
let prepares: (() => void)[] = [];
let pending: FrameRequestCallback[] = [];
let mounted: Mounted | undefined;
let nowMs = 0;

const renderer: GameRenderer = {
  loadRealisticWorld: () =>
    new Promise<RealisticWorldOutcome>((resolve) => {
      answer = resolve;
    }),
  create: () => ({
    hasContext: true,
    prepare: () =>
      new Promise<void>((resolve) => {
        prepares.push(resolve);
      }),
    render: () => undefined,
    setQuality: () => undefined,
    setRiderKit: () => undefined,
    setSeason: () => undefined,
    resize: () => undefined,
    destroy: () => undefined,
  }),
};

const trainer: GameTrainerPort = {
  readTrainer: () => NO_GAME_TRAINER,
  askForControlOnRide: () => Promise.resolve(),
  workoutRescue: () => undefined,
  recordingMayStop: () => false,
  gameRideEnded: () => undefined,
  soloDraftStepped: (draft) => {
    told.drafts.push(draft);
  },
  rodeOpenWorld: () => {
    told.opened += 1;
  },
  rodeRoute: (id) => {
    told.routes.push(id);
  },
  rodeAt: () => {
    told.places += 1;
  },
  rideMovingSeconds: () => undefined,
  watchRide: () => () => undefined,
};

beforeEach(() => {
  told = { drafts: [], opened: 0, places: 0, routes: [] };
  answer = () => undefined;
  prepares = [];
  pending = [];
  nowMs = 1_000_000;
  localStorage.clear();
  writeRealisticWorldChoice(localStorage, true);
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    pending.push(callback);
    return pending.length;
  });
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
});

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  vi.unstubAllGlobals();
  localStorage.clear();
});

const loadingShown = (): boolean =>
  (mounted?.container.textContent ?? '').includes(REALISTIC_LOADING_TEXT);

async function click(element: HTMLElement | undefined): Promise<void> {
  expect(element).toBeDefined();
  await act(async () => {
    element?.click();
    await Promise.resolve();
  });
  await settle();
}

async function pump(count: number): Promise<void> {
  for (let frame = 0; frame < count; frame += 1) {
    const next = pending.shift();
    if (next === undefined) return;
    nowMs += 250;
    await act(async () => {
      next(nowMs);
      await Promise.resolve();
      await Promise.resolve();
    });
  }
  await settle();
}

/** Presses *Ride*, lets the world arrive, and holds the ride on the prepare of its first frame. */
async function holdTheRide(open: boolean, beforeRide?: () => Promise<void>): Promise<void> {
  mounted = await mount(
    <GameView
      port={port(open)}
      trainer={trainer}
      renderer={() => Promise.resolve(renderer)}
      now={() => nowMs}
    />,
  );
  await settle();
  for (let tries = 0; tries < 50 && !open; tries += 1) await settle();
  await beforeRide?.();
  await click(
    queryAll<HTMLButtonElement>(mounted.container, 'button').find((button) =>
      (button.textContent ?? '').startsWith('Ride '),
    ),
  );
  await act(async () => {
    answer({ loaded: true });
    await Promise.resolve();
  });
  await settle();
  await pump(8);
  expect(prepares).toHaveLength(1);
  expect(loadingShown()).toBe(true);
}

async function startTheRide(): Promise<void> {
  await act(async () => {
    prepares.shift()?.();
    await Promise.resolve();
  });
  await settle();
  await pump(6);
  expect(loadingShown()).toBe(false);
}

describe('a ride held for its realistic world tells the recording nothing — #4362', () => {
  it('hands no solo draft to the recording until the ride has started', async () => {
    await holdTheRide(false, async () => {
      const pacer = queryAll<HTMLInputElement>(
        mounted?.container ?? document,
        'input[type="checkbox"]',
      ).find((input) => (input.closest('label')?.textContent ?? '').includes('pacer'));
      await click(pacer);
    });
    expect(told.drafts).toEqual([]);
    await startTheRide();
    expect(told.drafts.length).toBeGreaterThan(0);
  });

  it('marks no open-world ride and no street ridden until the ride has started', async () => {
    await holdTheRide(true);
    expect(told.opened).toBe(0);
    expect(told.places).toBe(0);
    await startTheRide();
    expect(told.opened).toBeGreaterThan(0);
    expect(told.places).toBeGreaterThan(0);
    // #4351: the open world's card is not a route, and links the recording to none.
    expect(told.routes).toEqual([]);
  });

  it('links the recording to no route until the ride has started, and then to the route ridden — #4351', async () => {
    await holdTheRide(false);
    expect(told.routes).toEqual([]);
    await startTheRide();
    expect(told.routes.length).toBeGreaterThan(0);
    expect(new Set(told.routes)).toStrictEqual(new Set([levelRoute().id]));
  });
});

describe('the route a ride is linked to — #4351', () => {
  it('is the card id for a route, and none for the open world or a room road', () => {
    expect(linkedRouteId('level:round', false)).toBe('level:round');
    expect(linkedRouteId('r-1', false)).toBe('r-1');
    expect(linkedRouteId('r-1', true)).toBeUndefined();
    expect(linkedRouteId('room:abc123', false)).toBeUndefined();
  });
});
