// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * #4645 through the real game: a realistic ride on a built-in route asks the
 * port for that route's composition, has it in its first frame and in every
 * one after, and rides on without it where it does not read; no other ride
 * asks; and `main.tsx` supplies it.
 *
 * ⚠️ A synthetic fixture preset, never a shipped one (ADR 0112 D-6.4). The
 * real `GameView`, chooser and simulation; the only doubles are the port, the
 * GL context and the animation frame.
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { kilograms, watts } from '@onyourleft/domain';

import type { RoomsPort } from '../../net/rooms-port';
import { mount, queryAll, settle, type Mounted } from '../../testing/mount';
import { stripComments } from '../../units/no-inline-units';
import { GameView, type GamePort, type RidableRoute } from '../GameView';
import type { GameRenderer } from '../port';
import { fixtureLoopFile } from '../presets/fixture-testing';
import { parsePresetFile } from '../presets/preset-file';
import { presetCards } from '../presets/presets';
import { northRoute } from '../route-fixtures-testing';
import type { SceneInput } from '../scene';
import { REALISTIC_WORLD_STORAGE_KEY, writeRealisticWorldChoice } from '../world-preference';
import type { Composition } from './composition-file';
import { fixtureComposition } from './fixture-testing';

const inputs: SceneInput[] = [];

vi.mock('../scene', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../scene')>();
  return {
    ...actual,
    sceneFrame: (input: SceneInput) => {
      inputs.push(input);
      return actual.sceneFrame(input);
    },
  };
});

let pending: FrameRequestCallback[] = [];
let nowMs = 0;
let mounted: Mounted | undefined;

beforeEach(() => {
  inputs.length = 0;
  pending = [];
  nowMs = 0;
  localStorage.removeItem(REALISTIC_WORLD_STORAGE_KEY);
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
});

const OWN: RidableRoute = {
  id: 'own-route',
  name: 'My own road',
  profile: northRoute(1_500, () => 10),
  attempts: 2,
};
const CARDS = presetCards(parsePresetFile(fixtureLoopFile('bbb-loop', 'Bbb Loop')));
const LOOP = CARDS[0]?.route as RidableRoute;
const COMPOSITION = fixtureComposition({ route: 'bbb-loop' });

function renderer(loaded: boolean): GameRenderer {
  return {
    loadRealisticWorld: () =>
      Promise.resolve(loaded ? { loaded } : { loaded, offline: false, detail: 'no files' }),
    create: () => ({
      hasContext: true,
      prepare: () => Promise.resolve(),
      render: () => undefined,
      setQuality: () => undefined,
      setRiderKit: () => undefined,
      setSeason: () => undefined,
      resize: () => undefined,
      destroy: () => undefined,
    }),
  };
}

const riding = (): boolean => mounted?.container.querySelector('.oyl-game--riding') !== null;

async function until(condition: () => boolean): Promise<void> {
  for (let tries = 0; tries < 200 && !condition(); tries += 1) await settle();
  expect(condition()).toBe(true);
}

async function press(label: string | RegExp): Promise<void> {
  const button = queryAll<HTMLButtonElement>(mounted?.container ?? document.body, 'button').find(
    (each) =>
      typeof label === 'string' ? each.textContent === label : label.test(each.textContent),
  );
  expect(button, String(label)).toBeDefined();
  await act(async () => {
    button?.click();
    await Promise.resolve();
  });
  await settle();
}

async function pump(count: number): Promise<void> {
  for (let index = 0; index < count; index += 1) {
    const next = pending.shift();
    if (next === undefined) return;
    nowMs += 250;
    await act(async () => {
      next(nowMs);
      await Promise.resolve();
    });
  }
}

/** The chooser open on `route`, and what the port was asked for a composition of. */
async function open(
  route: RidableRoute,
  composition: (routeId: string) => Promise<Composition | undefined>,
  extra: { readonly loaded?: boolean; readonly rooms?: RoomsPort } = {},
): Promise<readonly string[]> {
  const asked: string[] = [];
  const port: GamePort = {
    listRoutes: () => Promise.resolve(extra.rooms === undefined ? [OWN] : []),
    listPresets: () => Promise.resolve(CARDS),
    composition: (routeId) => {
      asked.push(routeId);
      return composition(routeId);
    },
    loadGhost: () => Promise.resolve(undefined),
    readSensors: () => ({
      rider: { power: watts(250), live: true, paired: true },
      cadence: { value: 90, live: true, paired: true },
      heartRate: { value: 140, live: true, paired: true },
    }),
  };
  mounted = await mount(
    <GameView
      port={port}
      renderer={() => Promise.resolve(renderer(extra.loaded ?? true))}
      now={() => nowMs}
      riderMass={kilograms(72)}
      {...(extra.rooms === undefined ? {} : { rooms: extra.rooms })}
    />,
  );
  await until(() => !(mounted?.container.textContent ?? '').includes('Loading your routes'));
  if (extra.rooms !== undefined) {
    await press('Make a room');
    return asked;
  }
  const radio = queryAll<HTMLInputElement>(mounted.container, 'input[type="radio"]').find(
    (input) => input.value === route.id,
  );
  await act(async () => {
    radio?.click();
    await Promise.resolve();
  });
  await settle();
  return asked;
}

const handed = (): readonly (Composition | undefined)[] => [
  ...new Set(inputs.map((input) => input.composition)),
];

describe('a ride on a composed built-in route — #4645', () => {
  it('has the route’s own composition in its first frame and in every one after', async () => {
    writeRealisticWorldChoice(localStorage, true);
    const asked = await open(LOOP, () => Promise.resolve(COMPOSITION));
    expect(asked).toStrictEqual([]);
    await press(/^Ride /);
    await until(riding);
    await pump(20);
    expect(asked).toStrictEqual([LOOP.id]);
    expect(inputs.length).toBeGreaterThan(10);
    expect(handed()).toStrictEqual([COMPOSITION]);
  });

  it('waits on the loading screen for one that is slow, so nothing is planted under a rider', async () => {
    writeRealisticWorldChoice(localStorage, true);
    let arrive: (read: Composition) => void = () => undefined;
    await open(LOOP, () => new Promise((resolve) => (arrive = resolve)));
    await press(/^Ride /);
    for (let tries = 0; tries < 20; tries += 1) await settle();
    await pump(5);
    expect(inputs).toHaveLength(0);
    arrive(COMPOSITION);
    await until(() => pending.length > 0);
    await pump(5);
    expect(handed()).toStrictEqual([COMPOSITION]);
  });

  it('rides without one that does not read', async () => {
    writeRealisticWorldChoice(localStorage, true);
    await open(LOOP, () => Promise.reject(new Error('composition file: format')));
    await press(/^Ride /);
    await until(riding);
    await pump(5);
    expect(inputs.length).toBeGreaterThan(0);
    expect(handed()).toStrictEqual([undefined]);
  });

  it('has none in the stylised world, chosen or fallen back to', async () => {
    writeRealisticWorldChoice(localStorage, false);
    const asked = await open(LOOP, () => Promise.resolve(COMPOSITION));
    await press(/^Ride /);
    await until(riding);
    await pump(5);
    expect(asked).toStrictEqual([]);
    expect(handed()).toStrictEqual([undefined]);
    mounted?.unmount();
    inputs.length = 0;
    writeRealisticWorldChoice(localStorage, true);
    await open(LOOP, () => Promise.resolve(COMPOSITION), { loaded: false });
    await press(/^Ride /);
    await until(riding);
    await pump(5);
    expect(inputs.length).toBeGreaterThan(0);
    expect(handed()).toStrictEqual([undefined]);
  });

  it('is not asked for on the rider’s own route', async () => {
    writeRealisticWorldChoice(localStorage, true);
    const asked = await open(OWN, () => Promise.resolve(COMPOSITION));
    await press(/^Ride /);
    await until(riding);
    await pump(5);
    expect(asked).toStrictEqual([]);
    expect(handed()).toStrictEqual([undefined]);
  });

  it('is the built-in route’s in a room on it, whose road has the room’s own id', async () => {
    writeRealisticWorldChoice(localStorage, true);
    const rooms: RoomsPort = {
      create: (request) =>
        Promise.resolve({
          kind: 'created',
          room: {
            roomId: 'room-1',
            kind: request.kind,
            ridingPosition: request.ridingPosition,
            drafting: request.drafting,
            code: 'ABCDE-FGHJK-MNPQR',
            madeIt: true,
            profile: request.route.profile,
            routeSha256: 'a'.repeat(64),
            builtInCourse: request.route.id,
          },
        }),
      join: () => Promise.resolve({ kind: 'refused', reason: 'no-such-room' }),
      listPublic: () => Promise.resolve({ kind: 'refused', reason: 'no-public-rooms' }),
      joinPublic: () => Promise.resolve({ kind: 'refused', reason: 'no-such-room' }),
      start: () => Promise.resolve({ kind: 'started' }),
      results: () => Promise.resolve({ kind: 'unreachable' }),
      blockRider: () => Promise.resolve({ kind: 'unreachable' }),
      noticePage: () => undefined,
    };
    const asked = await open(LOOP, () => Promise.resolve(COMPOSITION), { rooms });
    await press('Ride in the room');
    await until(riding);
    await pump(5);
    expect(asked).toStrictEqual([LOOP.id]);
    expect(handed()).toStrictEqual([COMPOSITION]);
  });
});

describe('the shell — #4645', () => {
  it('builds the game port with the shipped compositions', () => {
    const source = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'main.tsx');
    const main = stripComments(readFileSync(source, 'utf8'));
    const gamePort = main.slice(
      main.indexOf('function buildGamePort('),
      main.indexOf('function buildGameTrainerPort('),
    );
    expect(gamePort).toMatch(
      /composition: async \(routeId\) =>\s*\(await import\('\.\/game\/composed\/compositions'\)\)\.compositionFor\(routeId\)/,
    );
  });
});
