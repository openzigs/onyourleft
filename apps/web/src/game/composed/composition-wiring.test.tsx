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
import { NO_GAME_TRAINER, type GameTrainerPort } from '../trainer-port';
import { fixtureLoopFile } from '../presets/fixture-testing';
import { parsePresetFile } from '../presets/preset-file';
import { presetCards } from '../presets/presets';
import { NO_LAND_CLASS } from '../land-class';
import {
  REALISTIC_LOADING_TEXT,
  SIMPLE_WORLD_OFFERED_AFTER_MS,
  START_SIMPLE_TEXT,
} from '../realistic-start';
import { northRoute } from '../route-fixtures-testing';
import type { SceneInput } from '../scene';
import { corridorOrigin } from '../terrain';
import type { WorldCorridor } from '../world-data/corridor';
import { REALISTIC_WORLD_STORAGE_KEY, writeRealisticWorldChoice } from '../world-preference';
import type { ComposedGround } from './composed-scenery';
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

/** Each planting stood whole behind the loading screen, and how many frames were drawn before it. */
const stood: {
  readonly composition: Composition;
  readonly ground: ComposedGround;
  readonly frames: number;
}[] = [];

/** What is done once some of a planting is stood, on the loading screen: the rider's own doing. */
let whileStanding: (() => void) | undefined;

vi.mock('./composed-scenery', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./composed-scenery')>();
  return {
    ...actual,
    composedSteps: function* (composition: Composition, ground: ComposedGround) {
      for (const step of actual.composedSteps(composition, ground)) {
        yield step;
        whileStanding?.();
        whileStanding = undefined;
      }
      stood.push({ composition, ground, frames: inputs.length });
    },
  };
});

let pending: FrameRequestCallback[] = [];
let nowMs = 0;
let mounted: Mounted | undefined;

beforeEach(() => {
  inputs.length = 0;
  stood.length = 0;
  whileStanding = undefined;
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

function renderer(
  loaded: boolean,
  files: Promise<unknown>,
  prepared: Promise<unknown>,
): GameRenderer {
  return {
    loadRealisticWorld: () =>
      files.then(() => (loaded ? { loaded } : { loaded, offline: false, detail: 'no files' })),
    create: () => ({
      hasContext: true,
      prepare: () => prepared.then(() => undefined),
      render: () => undefined,
      setQuality: () => undefined,
      setRiderKit: () => undefined,
      setSeason: () => undefined,
      resize: () => undefined,
      destroy: () => undefined,
    }),
  };
}

const loading = (): boolean =>
  (mounted?.container.textContent ?? '').includes(REALISTIC_LOADING_TEXT);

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
  extra: {
    readonly loaded?: boolean;
    readonly rooms?: RoomsPort;
    /** The route's map data, ready before the press. */
    readonly corridor?: WorldCorridor;
    /** Settles when the realistic world's files are in. */
    readonly files?: Promise<unknown>;
    /** Settles when the view is ready to draw its first frame. */
    readonly prepared?: Promise<unknown>;
    readonly trainer?: GameTrainerPort;
  } = {},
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
    ...(extra.corridor === undefined
      ? {}
      : {
          loadWorldCorridor: () =>
            Promise.resolve({ kind: 'ready' as const, corridor: extra.corridor as WorldCorridor }),
        }),
    readSensors: () => ({
      rider: { power: watts(250), live: true, paired: true },
      cadence: { value: 90, live: true, paired: true },
      heartRate: { value: 140, live: true, paired: true },
    }),
  };
  mounted = await mount(
    <GameView
      port={port}
      renderer={() =>
        Promise.resolve(
          renderer(
            extra.loaded ?? true,
            extra.files ?? Promise.resolve(),
            extra.prepared ?? Promise.resolve(),
          ),
        )
      }
      now={() => nowMs}
      riderMass={kilograms(72)}
      {...(extra.rooms === undefined ? {} : { rooms: extra.rooms })}
      {...(extra.trainer === undefined ? {} : { trainer: extra.trainer })}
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

  it('stands the whole of it behind the loading screen on a ride with no map, on the ground its frames read', async () => {
    writeRealisticWorldChoice(localStorage, true);
    await open(LOOP, () => Promise.resolve(COMPOSITION));
    await press(/^Ride /);
    await until(() => pending.length > 0);
    await pump(5);
    expect(stood).toHaveLength(1);
    expect(stood[0]).toMatchObject({ frames: 0, composition: COMPOSITION });
    expect(stood[0]?.ground.land).toBe(NO_LAND_CLASS);
    expect(stood[0]?.ground.profile).toBe(inputs[0]?.profile);
    expect(inputs[0]?.landClass).toBeUndefined();
  });

  it('begins no ride where the rider leaves while it is stood', async () => {
    writeRealisticWorldChoice(localStorage, true);
    const said: string[] = [];
    const trainer: GameTrainerPort = {
      readTrainer: () => NO_GAME_TRAINER,
      askForControlOnRide: () => Promise.resolve(),
      workoutRescue: () => undefined,
      recordingMayStop: () => false,
      gameRideBegan: () => {
        said.push('began');
      },
      gameRideEnded: () => {
        said.push('ended');
      },
      rideMovingSeconds: () => undefined,
      watchRide: () => () => undefined,
    };
    await open(LOOP, () => Promise.resolve(COMPOSITION), { trainer });
    let left = false;
    whileStanding = () => {
      left = true;
      mounted?.unmount();
      mounted = undefined;
    };
    await press(/^Ride /);
    await until(() => left);
    for (let tries = 0; tries < 20; tries += 1) await settle();
    // One begun now would never be ended: the ride controller would hold it open.
    expect(said).toStrictEqual([]);
    expect(inputs).toHaveLength(0);
    // The same ride, stayed for, is begun.
    await open(LOOP, () => Promise.resolve(COMPOSITION), { trainer });
    await press(/^Ride /);
    await until(riding);
    expect(said).toStrictEqual(['began']);
  });

  it('begins no ride where the rider leaves while its file is still loading, with no map — #4876', async () => {
    writeRealisticWorldChoice(localStorage, true);
    const said: string[] = [];
    const trainer: GameTrainerPort = {
      readTrainer: () => NO_GAME_TRAINER,
      askForControlOnRide: () => Promise.resolve(),
      workoutRescue: () => undefined,
      recordingMayStop: () => false,
      gameRideBegan: () => {
        said.push('began');
      },
      gameRideEnded: () => {
        said.push('ended');
      },
      rideMovingSeconds: () => undefined,
      watchRide: () => () => undefined,
    };
    let arrive: (read: Composition) => void = () => undefined;
    const asked = await open(LOOP, () => new Promise((resolve) => (arrive = resolve)), {
      trainer,
    });
    await press(/^Ride /);
    for (let tries = 0; tries < 20; tries += 1) await settle();
    // Waiting for the file, and for nothing else: the world's own files are in.
    expect(asked).toStrictEqual([LOOP.id]);
    expect(loading()).toBe(true);
    mounted?.unmount();
    mounted = undefined;
    for (let tries = 0; tries < 20; tries += 1) await settle();
    arrive(COMPOSITION);
    for (let tries = 0; tries < 20; tries += 1) await settle();
    expect(said).toStrictEqual([]);
    expect(stood).toHaveLength(0);
    expect(inputs).toHaveLength(0);
  });

  describe('where a rider or a world does without it', () => {
    const never = (): Promise<undefined> => new Promise(() => undefined);
    /** The loading screen's offer, caught rather than waited twenty seconds for. */
    let offer: (() => void) | undefined;

    beforeEach(() => {
      offer = undefined;
      const real = window.setTimeout.bind(window);
      vi.spyOn(window, 'setTimeout').mockImplementation(((run: () => void, delay?: number) => {
        if (delay !== SIMPLE_WORLD_OFFERED_AFTER_MS) return real(run, delay);
        offer = run;
        return 4645;
      }) as typeof window.setTimeout);
      writeRealisticWorldChoice(localStorage, true);
    });

    afterEach(() => {
      vi.restoreAllMocks();
    });

    async function takeTheOffer(): Promise<void> {
      for (let tries = 0; tries < 20; tries += 1) await settle();
      await act(async () => {
        offer?.();
        await Promise.resolve();
      });
      await press(START_SIMPLE_TEXT);
      await until(() => pending.length > 0);
      inputs.length = 0;
      await pump(5);
      await until(() => !loading());
      expect(inputs.length).toBeGreaterThan(0);
      expect(handed()).toStrictEqual([undefined]);
    }

    it('starts at once in the simple world, the world’s files still to come', async () => {
      await open(LOOP, never, { files: never() });
      await press(/^Ride /);
      for (let tries = 0; tries < 20; tries += 1) await settle();
      expect(inputs).toHaveLength(0);
      await takeTheOffer();
    });

    it('starts at once in the simple world, the world’s files already here', async () => {
      await open(LOOP, never);
      await press(/^Ride /);
      for (let tries = 0; tries < 20; tries += 1) await settle();
      expect(inputs).toHaveLength(0);
      await takeTheOffer();
    });

    it('draws none in the simple world, chosen once the ride was built with it', async () => {
      await open(LOOP, () => Promise.resolve(COMPOSITION), { prepared: never() });
      await press(/^Ride /);
      await until(() => pending.length > 0);
      await pump(3);
      expect(handed()).toStrictEqual([COMPOSITION]);
      await takeTheOffer();
    });

    it('starts at once where the world did not load', async () => {
      await open(LOOP, never, { loaded: false });
      await press(/^Ride /);
      await until(riding);
      await pump(5);
      expect(inputs.length).toBeGreaterThan(0);
      expect(handed()).toStrictEqual([undefined]);
    });
  });

  it('is in the plan begun beside the file load, which waits for one that is slower than the map', async () => {
    writeRealisticWorldChoice(localStorage, true);
    let arrive: (read: Composition) => void = () => undefined;
    let filesIn: () => void = () => undefined;
    await open(LOOP, () => new Promise((resolve) => (arrive = resolve)), {
      corridor: {
        routeId: LOOP.id,
        origin: corridorOrigin(LOOP.profile),
        covered: () => true,
        coveredBoxes: [],
        landUse: [],
        buildings: [],
        paths: [],
        streets: [],
      },
      files: new Promise<void>((resolve) => (filesIn = resolve)),
    });
    await press(/^Ride /);
    for (let tries = 0; tries < 20; tries += 1) await settle();
    expect(stood).toHaveLength(0);
    arrive(COMPOSITION);
    // While the files still load.
    await until(() => stood.length === 1);
    await act(async () => {
      filesIn();
      await Promise.resolve();
    });
    await until(() => pending.length > 0);
    await pump(5);
    expect(stood).toHaveLength(1);
    expect(stood[0]).toMatchObject({ frames: 0, composition: COMPOSITION });
    expect(inputs[0]?.landClass).toBeDefined();
    expect(stood[0]?.ground.land).toBe(inputs[0]?.landClass);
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
