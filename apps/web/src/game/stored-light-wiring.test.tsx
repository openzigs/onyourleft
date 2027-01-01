// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * #4641 through the real game: a ride on a built-in route asks its port for
 * the route's stored light and hands it to the renderer in every frame after
 * it comes; no other ride asks, one begun without its map among them; a port
 * that fails costs nothing; and `main.tsx` supplies it.
 *
 * ⚠️ Synthetic fixture presets, never a shipped one (ADR 0112 D-6.4).
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { kilograms, watts } from '@onyourleft/domain';

import { mount, queryAll, settle, type Mounted } from '../testing/mount';
import { stripComments } from '../units/no-inline-units';
import { GameView, type GamePort, type RidableRoute } from './GameView';
import type { StoredIndex } from './light-file';
import type { GameRenderer, SceneFrame } from './port';
import { fixtureLoopFile } from './presets/fixture-testing';
import { parsePresetFile } from './presets/preset-file';
import { presetCards } from './presets/presets';
import { northRoute } from './route-fixtures-testing';
import { storedIndex } from './stored-light-testing';
import { natureOn, type CalendarDay, type Nature } from './season';
import { routeHemisphere, routeLatitudeMagnitude } from './world';
import type { CorridorState, WorldCorridor } from './world-data/corridor';
import { REALISTIC_WORLD_STORAGE_KEY, writeRealisticWorldChoice } from './world-preference';

const INDEX = storedIndex([0, 0]);
const PRESET = presetCards(parsePresetFile(fixtureLoopFile('bbb-loop', 'Bbb Loop')));
const OWN: RidableRoute = {
  id: 'own-route',
  name: 'My own road',
  profile: northRoute(1_500, () => 10),
  attempts: 2,
};

let frames: SceneFrame[] = [];
let pending: FrameRequestCallback[] = [];
let nowMs = 0;
let mounted: Mounted | undefined;

beforeEach(() => {
  frames = [];
  pending = [];
  nowMs = 0;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    pending.push(callback);
    return pending.length;
  });
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
});

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  localStorage.removeItem(REALISTIC_WORLD_STORAGE_KEY);
  vi.unstubAllGlobals();
});

const RENDERER: GameRenderer = {
  loadRealisticWorld: () => Promise.resolve({ loaded: true }),
  create: () => ({
    hasContext: true,
    prepare: () => Promise.resolve(),
    render: (frame) => {
      frames.push(frame);
    },
    setQuality: () => undefined,
    setRiderKit: () => undefined,
    setSeason: () => undefined,
    resize: () => undefined,
    destroy: () => undefined,
  }),
};

type Asks = (routeId: string, nature: Nature) => Promise<StoredIndex | undefined>;

const SUMMER: CalendarDay = { year: 2026, month: 7, day: 1 };

/** A map with nothing on it, which is a map: the ride plans its world from it. */
const mapped = (route: RidableRoute): Promise<CorridorState> => {
  const corridor: WorldCorridor = {
    routeId: route.id,
    origin: { latitude: 51.5, longitude: -0.12, elevation: 0 },
    covered: () => true,
    coveredBoxes: [],
    landUse: [],
    buildings: [],
    paths: [],
    streets: [],
  };
  return Promise.resolve({ kind: 'ready', corridor });
};

async function ride(
  route: RidableRoute,
  storedShade: Asks,
  realistic = true,
  loadWorldCorridor: NonNullable<GamePort['loadWorldCorridor']> = mapped,
  today = SUMMER,
): Promise<void> {
  writeRealisticWorldChoice(localStorage, realistic);
  const port: GamePort = {
    listRoutes: () => Promise.resolve([OWN]),
    listPresets: () => Promise.resolve(PRESET),
    loadGhost: () => Promise.resolve(undefined),
    readSensors: () => ({
      rider: { power: watts(250), live: true, paired: true },
      cadence: { value: 90, live: true, paired: true },
      heartRate: { value: 140, live: true, paired: true },
    }),
    storedShade,
    loadWorldCorridor,
  };
  mounted = await mount(
    <GameView
      port={port}
      renderer={() => Promise.resolve(RENDERER)}
      now={() => nowMs}
      riderMass={kilograms(72)}
      today={() => today}
    />,
  );
  const container = mounted.container;
  const radio = (): HTMLInputElement | undefined =>
    queryAll<HTMLInputElement>(container, 'input[type="radio"]').find(
      (input) => input.value === route.id,
    );
  for (let turn = 0; turn < 200 && radio() === undefined; turn += 1) await settle();
  await act(async () => {
    radio()?.click();
    await Promise.resolve();
  });
  await settle();
  await act(async () => {
    queryAll<HTMLButtonElement>(container, 'button')
      .find((button) => (button.textContent ?? '').startsWith('Ride '))
      ?.click();
    await Promise.resolve();
  });
  for (
    let turn = 0;
    turn < 200 && container.querySelector('.oyl-game--riding') === null;
    turn += 1
  ) {
    await settle();
  }
  // The first frame waits on the ride's planning and the view's preparing,
  // which no count of frames measures on a busy machine (#4572).
  const before = frames.length;
  for (let turn = 0; turn < 400 && frames.length === before; turn += 1) {
    await act(() => new Promise<void>((resolve) => void setTimeout(resolve, 10)));
    await pump(1);
  }
  await pump(3);
}

async function pump(count: number): Promise<void> {
  for (let index = 0; index < count; index += 1) {
    nowMs += 50;
    await act(async () => {
      pending.shift()?.(nowMs);
      await Promise.resolve();
    });
  }
  await settle();
}

const [BUILT_IN] = PRESET;
if (BUILT_IN === undefined) throw new Error('the fixture has no route');

describe('a ride on a built-in route draws with its stored light — #4641', () => {
  it('hands it to the renderer in every frame from when it comes, and none before', async () => {
    let come: (index: StoredIndex) => void = () => undefined;
    const asks = vi.fn<Asks>(() => new Promise((resolve) => (come = resolve)));
    await ride(BUILT_IN.route, asks);
    expect(asks.mock.calls).toEqual([[BUILT_IN.route.id, { autumn: 0, winter: 0, snowMelted: 1 }]]);
    // The ride did not wait for it.
    expect(frames.length).toBeGreaterThan(0);
    expect(frames.every((frame) => frame.storedShade === undefined)).toBe(true);
    come(INDEX);
    await settle();
    frames = [];
    await pump(3);
    expect(frames.length).toBeGreaterThan(0);
    expect(frames.every((frame) => frame.storedShade === INDEX)).toBe(true);
    expect(asks).toHaveBeenCalledTimes(1);
  });

  it('asks for the light of its trees as they stand on the day it starts, once — #4846', async () => {
    const asks = vi.fn<Asks>(() => Promise.resolve(INDEX));
    const deepest: CalendarDay = { year: 2026, month: 1, day: 20 };
    await ride(BUILT_IN.route, asks, true, mapped, deepest);
    await pump(3);
    const { profile } = BUILT_IN.route;
    const nature = natureOn(deepest, routeHemisphere(profile), routeLatitudeMagnitude(profile));
    expect(nature.winter).toBeGreaterThan(0.35);
    expect(asks.mock.calls).toEqual([[BUILT_IN.route.id, nature]]);
  });

  it('rides on where there is none, or asking fails', async () => {
    await ride(BUILT_IN.route, () => Promise.reject(new Error('no')));
    frames = [];
    await pump(3);
    expect(frames.length).toBeGreaterThan(0);
    expect(frames.every((frame) => frame.storedShade === undefined)).toBe(true);
    // And says nothing of it.
    expect(mounted?.container.textContent).not.toMatch(/light/i);
  });

  it('is asked for no route of the rider’s own, and not in the stylised world', async () => {
    const asks = vi.fn<Asks>(() => Promise.resolve(INDEX));
    await ride(OWN, asks);
    expect(frames.length).toBeGreaterThan(0);
    mounted?.unmount();
    await ride(BUILT_IN.route, asks, false);
    expect(asks).not.toHaveBeenCalled();
  });

  it('is not asked for by a ride begun without its map, whose buildings do not stand', async () => {
    const asks = vi.fn<Asks>(() => Promise.resolve(INDEX));
    await ride(BUILT_IN.route, asks, true, () =>
      Promise.resolve({ kind: 'unavailable', why: 'offline' }),
    );
    expect(frames.length).toBeGreaterThan(0);
    expect(frames.every((frame) => frame.mappedBuildings === undefined)).toBe(true);
    expect(asks).not.toHaveBeenCalled();
    mounted?.unmount();
    frames = [];
    await ride(BUILT_IN.route, asks);
    expect(frames.every((frame) => frame.mappedBuildings !== undefined)).toBe(true);
    expect(asks).toHaveBeenCalledTimes(1);
  });
});

describe('main.tsx supplies it to the game', () => {
  it('builds the game port with storedShade over the shipped indexes', () => {
    const source = join(dirname(fileURLToPath(import.meta.url)), '..', 'main.tsx');
    const main = stripComments(readFileSync(source, 'utf8'));
    const gamePort = main.slice(
      main.indexOf('function buildGamePort('),
      main.indexOf('function buildGameTrainerPort('),
    );
    expect(gamePort).toMatch(
      /storedShade: async \(routeId, nature\) =>\s*\(await import\('\.\/game\/light-index'\)\)\.storedIndexFor\(routeId, nature\)/,
    );
  });
});
