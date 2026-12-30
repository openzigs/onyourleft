// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * #1539 through the real game: the chosen route's corridor reaches what
 * `sceneFrame` is handed, and one that arrives during a ride changes nothing
 * that is drawn as it does (#4408; `realistic-corridor-wait.test.tsx` holds
 * what the ride is handed then).
 *
 * ⚠️ **Why this file exists.** `GamePort.loadWorldCorridor` is an optional
 * member threaded through JSX, which `check:wiring` cannot follow (§Limits):
 * a `main.tsx` that stopped supplying it would leave that gate green and the
 * realistic world quietly procedural for ever. So the real `GameView` is
 * rendered over the port `main.tsx` builds — `createWorldCorridorPort` over a
 * real store and the product's archive reader, with only the archive's bytes
 * faked — and the corridor is read back off the input the scene was built
 * from. The last case holds `main.tsx` to supplying the member at all.
 *
 * The only doubles are the archive's bytes, the GL context behind the
 * renderer, and the animation frame.
 */

import { Blob as NodeBlob } from 'node:buffer';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { watts } from '@onyourleft/domain';
import { corridorTileCover, NO_BUILDING_FIELDS } from '@onyourleft/map-features';
import { residentialBlockTile, sidewalkTile } from '@onyourleft/map-features/testing';
import { openActivityStore, type ActivityStore, type RouteRecord } from '@onyourleft/store';
import {
  ATHLETE_A,
  createStoreHarness,
  resetFixtureIds,
  routeFor,
  seedAthletes,
} from '@onyourleft/store/testing';

import { stripComments } from '../../units/no-inline-units';
import { buildArchive, countingSource } from '../../world-data/archive-testing';
import { createWorldCorridorPort } from '../../world-data/corridor-port';
import { createMapHosts } from '../../map/map-host';
import { corridorArchive, corridorArchiveFrom } from '../../world-data/corridor-source';
import { mount, queryAll, settle, type Mounted } from '../../testing/mount';
import { GameView, type GamePort, type RidableRoute } from '../GameView';
import type { GameRenderer, SceneFrame } from '../port';
import type { SceneInput } from '../scene';
import { CORRIDOR_HALF_WIDTH_METRES, type CorridorState, type WorldCorridor } from './corridor';

const inputs: SceneInput[] = [];
/** #1583: how many times `footprintPlansSteps` had run when each scene frame began. */
let planCalls = 0;
const planCallsAtFrame: number[] = [];
/**
 * #1583: how many rings planning simplified, counted where the planner crosses
 * into another module. `footprintPlansSteps`' counter above sees only callers that
 * import it: a call from inside `footprint-buildings.ts` goes through the local
 * binding and is never counted. Every kept footprint passes through
 * `simplifyRing`, and nothing else in the game calls it, so a frame that plans
 * by any route — however it reaches the planner — moves this count.
 */
let ringsSimplified = 0;
/** #1583: how many rings each scene frame simplified, start to finish. */
const ringsSimplifiedInFrame: number[] = [];

vi.mock('@onyourleft/map-features', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@onyourleft/map-features')>();
  return {
    ...actual,
    simplifyRing: (...args: Parameters<typeof actual.simplifyRing>) => {
      ringsSimplified += 1;
      return actual.simplifyRing(...args);
    },
  };
});

vi.mock('../footprint-buildings', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../footprint-buildings')>();
  return {
    ...actual,
    footprintPlansSteps: (...args: Parameters<typeof actual.footprintPlansSteps>) => {
      planCalls += 1;
      return actual.footprintPlansSteps(...args);
    },
  };
});

vi.mock('../scene', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../scene')>();
  return {
    ...actual,
    sceneFrame: (input: SceneInput) => {
      inputs.push(input);
      planCallsAtFrame.push(planCalls);
      const before = ringsSimplified;
      const frame = actual.sceneFrame(input);
      ringsSimplifiedInFrame.push(ringsSimplified - before);
      return frame;
    },
  };
});

const FRAME_MS = 250;

let pending: FrameRequestCallback[] = [];
let nowMs = 0;
let mounted: Mounted | undefined;
let harness: ReturnType<typeof createStoreHarness>;
let stores: ActivityStore[];

beforeEach(async () => {
  inputs.length = 0;
  planCalls = 0;
  planCallsAtFrame.length = 0;
  ringsSimplified = 0;
  ringsSimplifiedInFrame.length = 0;
  pending = [];
  nowMs = 0;
  resetFixtureIds();
  harness = createStoreHarness();
  stores = [];
  await seedAthletes(harness, [ATHLETE_A]);
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    pending.push(callback);
    return pending.length;
  });
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
  // #4408: a late corridor is planned in the browser's idle time, which jsdom
  // has none of. Given as each await ends, so no frame below is spent on it.
  vi.stubGlobal('requestIdleCallback', (callback: () => void) => {
    queueMicrotask(callback);
    return 0;
  });
  // jsdom's `Blob` has no `stream()`; the browser's and Node's do, and the
  // corridor's packing uses it. Node's is the one the store's own suite
  // keeps corridors in, so it is the honest stand-in here.
  vi.stubGlobal('Blob', NodeBlob);
});

afterEach(async () => {
  mounted?.unmount();
  mounted = undefined;
  vi.unstubAllGlobals();
  for (const store of stores) store.close();
  await harness.destroy();
});

async function pump(count: number): Promise<void> {
  for (let index = 0; index < count; index += 1) {
    const next = pending.shift();
    if (next === undefined) return;
    nowMs += FRAME_MS;
    await act(async () => {
      next(nowMs);
      await Promise.resolve();
    });
  }
}

function capturingRenderer(frames: SceneFrame[]): GameRenderer {
  return {
    loadRealisticWorld: () => Promise.reject(new Error('no realistic world was chosen')),
    create: () => ({
      hasContext: true,
      prepare: () => Promise.resolve(),
      render: (frame: SceneFrame) => {
        frames.push(frame);
      },
      setQuality: () => undefined,
      setRiderKit: () => undefined,
      setSeason: () => undefined,
      resize: () => undefined,
      destroy: () => undefined,
    }),
  };
}

function pedalling(route: RidableRoute, corridor?: GamePort['loadWorldCorridor']): GamePort {
  return {
    listRoutes: () => Promise.resolve([route]),
    loadGhost: () => Promise.resolve(undefined),
    readSensors: () => ({
      rider: { power: watts(250), live: true, paired: true },
      cadence: { value: 90, live: true, paired: true },
      heartRate: { value: 140, live: true, paired: true },
    }),
    ...(corridor === undefined ? {} : { loadWorldCorridor: corridor }),
  };
}

const text = (): string => mounted?.container.textContent ?? '';

async function until(condition: () => boolean, tries = 200): Promise<void> {
  for (let i = 0; i < tries && !condition(); i++) await settle();
  expect(condition()).toBe(true);
}

async function pressRide(): Promise<void> {
  const ride = queryAll<HTMLButtonElement>(mounted?.container ?? document, 'button').find(
    (button) => (button.textContent ?? '').startsWith('Ride '),
  );
  expect(ride).toBeDefined();
  await act(async () => {
    ride?.click();
    await Promise.resolve();
  });
  await settle();
}

async function savedRoute(): Promise<RouteRecord> {
  const route = routeFor(ATHLETE_A, { sideMetres: 1_500 });
  await harness.write((store) => store.putRoute(route));
  return route;
}

const ridable = (route: RouteRecord): RidableRoute => ({
  id: route.id,
  name: route.name,
  profile: route.profile,
  attempts: 0,
});

describe('the chosen route’s corridor reaches the scene — #1539', () => {
  it('is read on the picker, said in one line, and handed to every frame of the ride', async () => {
    const route = await savedRoute();
    const tiles = corridorTileCover(
      route.profile.positions,
      CORRIDOR_HALF_WIDTH_METRES + 500,
      2_000,
    ).map((tile, index) => ({
      x: tile.x,
      y: tile.y,
      bytes: index % 2 === 0 ? residentialBlockTile() : sidewalkTile(),
    }));
    const source = countingSource(await buildArchive({ tiles }));
    const store = openActivityStore(harness.databaseName);
    stores.push(store);
    const corridors = createWorldCorridorPort({
      store,
      owner: ATHLETE_A,
      basemap: () => ({ archiveUrl: 'https://tiles.example.org/a.pmtiles', attribution: '' }),
      archive: () => corridorArchiveFrom(source),
      mapTilesOn: () => true,
      realisticOn: () => true,
      recording: () => false,
      now: () => new Date('2026-10-21T00:00:00Z'),
      yieldToIdle: () => Promise.resolve(),
    });
    const frames: SceneFrame[] = [];
    mounted = await mount(
      <GameView
        port={pedalling(ridable(route), (r, signal, progress) =>
          corridors.load(r, signal, progress),
        )}
        renderer={() => Promise.resolve(capturingRenderer(frames))}
        now={() => nowMs}
      />,
    );
    await until(() => text().includes('Towns from map data: ready'));
    // Said once, in a polite status region, and never as a count.
    const status = queryAll(mounted.container, '[role="status"]').find((node) =>
      (node.textContent ?? '').startsWith('Towns from map data'),
    );
    expect(status?.textContent).toBe('Towns from map data: ready');

    await pressRide();
    await pump(10);
    const ride = inputs.filter((input) => input.state.ride.distance >= 0);
    expect(ride.length).toBeGreaterThan(3);
    const kept = await harness.read((fresh) => fresh.getWorldCorridor(ATHLETE_A, route.id));
    expect(kept).toBeDefined();
    for (const input of ride) {
      expect(input.worldCorridor?.routeId).toBe(route.id);
      expect(input.worldCorridor?.buildings.length).toBeGreaterThan(0);
    }
    // #1546: the land-class mask, built from that corridor ONCE, at the press —
    // one object on every frame — and covering where the ride starts.
    const masks = new Set(ride.map((input) => input.landClass));
    expect(masks.size).toBe(1);
    const [mask] = [...masks];
    expect(mask?.bytes).toBeGreaterThan(0);
    expect(mask?.covered(0, 0)).toBe(true);
    // #1549: the footprints planned from that corridor and mask ONCE, at the
    // press — one index on every frame — and carried on to the renderer.
    const towns = new Set(ride.map((input) => input.mappedBuildings));
    expect(towns.size).toBe(1);
    const [town] = [...towns];
    expect(town?.plans.length).toBeGreaterThan(0);
    const carried = frames.filter((each) => each.mappedBuildings !== undefined);
    expect(carried.length).toBeGreaterThan(0);
    for (const frame of carried) expect(frame.mappedBuildings?.buildings).toBe(town);
    // #1583: the lots' town is built at the press too, from the same plans, and
    // is one object on every frame. Planning ran exactly once, at the press:
    // no scene frame — the first one included — plans.
    const lots = new Set(ride.map((input) => input.mappedTown));
    expect(lots.size).toBe(1);
    expect([...lots][0]).toBeDefined();
    // #1637: carrying the urban class the press built, which the lots and a
    // city centre's streets read off it.
    expect(typeof [...lots][0]?.urban?.classAt).toBe('function');
    expect(planCalls).toBe(1);
    expect(new Set(planCallsAtFrame)).toStrictEqual(new Set([1]));
    // ...and by any route, not only through `footprintPlans`' export: the
    // press simplified rings, and no scene frame simplified one.
    expect(ringsSimplified).toBeGreaterThan(0);
    expect(ringsSimplifiedInFrame.length).toBe(inputs.length);
    expect(new Set(ringsSimplifiedInFrame)).toStrictEqual(new Set([0]));
  });

  it('says so when the map host refuses part way, keeps none of it, and rides what arrived — #5076', async () => {
    const route = await savedRoute();
    const bytes = await buildArchive({
      tiles: corridorTileCover(
        route.profile.positions,
        CORRIDOR_HALF_WIDTH_METRES + 500,
        2_000,
      ).map((tile) => ({ x: tile.x, y: tile.y, bytes: residentialBlockTile() })),
    });
    let requests = 0;
    let refused = 0;
    vi.stubGlobal('fetch', (_: string, init: RequestInit) => {
      requests += 1;
      // The header, the metadata and the first tiles, and then the day's limit.
      if (requests > 4) {
        refused += 1;
        return Promise.resolve(new Response(null, { status: 429 }));
      }
      const range = new Headers(init.headers).get('range') ?? '';
      const [from, to] = range.replace('bytes=', '').split('-').map(Number) as [number, number];
      const body = bytes.slice(from, to + 1);
      return Promise.resolve(
        new Response(body as BodyInit, { status: 206, headers: { etag: '"a1"' } }),
      );
    });
    const store = openActivityStore(harness.databaseName);
    stores.push(store);
    const corridors = createWorldCorridorPort({
      store,
      owner: ATHLETE_A,
      basemap: () => ({ archiveUrl: 'https://tiles.example.org/a.pmtiles', attribution: '' }),
      archive: (config) => corridorArchive(config, createMapHosts({ online: () => true })),
      mapTilesOn: () => true,
      realisticOn: () => true,
      recording: () => false,
      now: () => new Date('2026-10-21T00:00:00Z'),
      yieldToIdle: () => Promise.resolve(),
    });
    mounted = await mount(
      <GameView
        port={pedalling(ridable(route), (r, signal, progress) =>
          corridors.load(r, signal, progress),
        )}
        renderer={() => Promise.resolve(capturingRenderer([]))}
        now={() => nowMs}
      />,
    );
    await until(() => text().includes('some of the map could not be loaded'));
    expect(refused).toBeGreaterThan(0);
    expect(text()).not.toContain('Towns from map data: ready');
    expect(
      await harness.read((fresh) => fresh.getWorldCorridor(ATHLETE_A, route.id)),
    ).toBeUndefined();

    await pressRide();
    await pump(4);
    const ride = inputs.filter((input) => input.state.ride.distance >= 0);
    expect(ride.length).toBeGreaterThan(0);
    expect(ride.at(-1)?.worldCorridor?.buildings.length).toBeGreaterThan(0);
  });

  it('hands no corridor to the scene with no port method — today’s game', async () => {
    const route = await savedRoute();
    const frames: SceneFrame[] = [];
    mounted = await mount(
      <GameView
        port={pedalling(ridable(route))}
        renderer={() => Promise.resolve(capturingRenderer(frames))}
        now={() => nowMs}
      />,
    );
    await settle();
    expect(text()).not.toContain('Towns from map data');
    await pressRide();
    await pump(10);
    expect(inputs.length).toBeGreaterThan(3);
    for (const input of inputs) {
      expect(input.worldCorridor).toBeUndefined();
      // #1546: and no land-class mask, so the scene takes `NO_LAND_CLASS`.
      expect(input.landClass).toBeUndefined();
      // #1549: and no mapped buildings.
      expect(input.mappedBuildings).toBeUndefined();
      expect(input.mappedTown).toBeUndefined();
    }
  });
});

describe('nothing changes under the rider during a ride — ADR 0054 D-2.4, ADR 0116 D-2', () => {
  /** What a frame stands in the world, as one comparable string. */
  const structures = (frames: readonly SceneFrame[]): string =>
    JSON.stringify(
      frames.map((frame) => [frame.scatter, frame.billboards, frame.streets, frame.lines]),
    );

  async function rideFor(
    route: RouteRecord,
    corridor: GamePort['loadWorldCorridor'] | undefined,
    midRide?: () => void,
  ): Promise<SceneFrame[]> {
    const frames: SceneFrame[] = [];
    mounted = await mount(
      <GameView
        port={pedalling(ridable(route), corridor)}
        renderer={() => Promise.resolve(capturingRenderer(frames))}
        now={() => nowMs}
      />,
    );
    await settle();
    await pressRide();
    await pump(4);
    midRide?.();
    await settle();
    // 300 simulation steps: 15 s at the simulation's 20 Hz, in 250 ms frames.
    await pump(60);
    mounted.unmount();
    mounted = undefined;
    pending = [];
    nowMs = 0;
    return frames;
  }

  it('a read that finishes mid-ride is taken up, and every frame about the rider stays that of a ride with no corridor at all', async () => {
    const route = await savedRoute();
    const plain = await rideFor(route, undefined);
    inputs.length = 0;

    let finish: ((state: CorridorState) => void) | undefined;
    const late: WorldCorridor = {
      routeId: route.id,
      origin: { latitude: 51.5, longitude: -0.12, elevation: 0 },
      covered: () => true,
      coveredBoxes: [],
      landUse: [],
      buildings: [
        {
          kind: 'building',
          heightMetres: 9,
          minHeightMetres: 0,
          ...NO_BUILDING_FIELDS,
          rings: [Float32Array.of(0, 0, 10, 0, 10, 10)],
        },
      ],
      paths: [],
      streets: [],
    };
    const withLate = await rideFor(
      route,
      (_route, _signal, progress) => {
        // A port that ignores the abort and answers anyway, mid-ride.
        progress({ kind: 'reading', done: 1, of: 40 });
        return new Promise<CorridorState>((resolve) => {
          finish = resolve;
        });
      },
      () => {
        finish?.({ kind: 'ready', corridor: late });
      },
    );
    expect(finish).toBeDefined();
    expect(withLate.length).toBeGreaterThan(50);
    expect(structures(withLate)).toBe(structures(plain));
    // It was taken up well before the last of them, with nothing of it by the rider.
    const taken = inputs.findIndex((input) => input.worldCorridor !== undefined);
    expect(taken).toBeGreaterThan(0);
    expect(inputs.length - taken).toBeGreaterThan(20);
    expect(inputs.at(-1)?.worldCorridor?.buildings).toEqual([]);
  });
});

describe('main.tsx supplies the corridor to the game and to both route saves', () => {
  const SOURCE_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
  const main = stripComments(readFileSync(join(SOURCE_ROOT, 'main.tsx'), 'utf8'));
  const gamePort = main.slice(
    main.indexOf('function buildGamePort('),
    main.indexOf('function buildGameTrainerPort('),
  );

  it('builds the game port with loadWorldCorridor over the one corridor port', () => {
    expect(gamePort).toMatch(
      /loadWorldCorridor: \(route, signal, progress\) => corridors\.load\(route, signal, progress\)/,
    );
    expect(main).toMatch(
      /game=\{buildGamePort\(\s*rideController,\s*sealed\?\.ports\.ghosts,\s*sealed\?\.ports\.pacers,\s*worldCorridorPort,?\s*\)\}/,
    );
    expect(main).toMatch(/const worldCorridorPort = buildWorldCorridorPort\(rideController\);/);
  });

  it('wraps the routes screen’s and the files screen’s store so a save reads the corridor', () => {
    expect(main).toMatch(/routes=\{buildRoutePort\(worldCorridorPort\)\}/);
    expect(main).toMatch(
      /transfer=\{buildTransferPort\(worldCorridorPort, sideSnapshots, platform\.restorationHold\)\}/,
    );
    expect(main.match(/readingCorridorOnSave\(localStore\(\), corridors\)/g)).toHaveLength(2);
  });
});
