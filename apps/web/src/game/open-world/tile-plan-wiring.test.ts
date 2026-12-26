// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **The tile planner's worker is made by the app's own session** — #2901.
 *
 * ⚠️ **Why this file exists.** `tile-plan-worker.ts` is a second entry point
 * that `check:wiring` cannot reach (its `@unwired`), and the planner is made
 * by the session only once a block is held, which no gate follows. So this
 * rides the real session (`session.ts` §`createOpenWorldSession`, the one
 * `session-lazy.ts` opens for `main.tsx`, which `session-wiring.test.ts`
 * holds) over the synthetic fixture archive, with the platform's `Worker`
 * stood in by one that runs each worker's own handler, and reads back which
 * workers were made and what they were asked. A session that stopped making
 * the planner, a road that stopped asking it, or a planner that stopped making
 * its worker, is red here.
 */

import { columnAtLongitude, rowAtLatitude, type TileId } from '@onyourleft/map-features';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { corridorArchiveFrom } from '../../world-data/corridor-source';
import { sceneryAnchor } from '../scenery-anchor';
import { countingSource, type CountingSource } from '../../world-data/archive-testing';
import {
  fixtureStart,
  OPEN_WORLD_FIXTURE_STREETS,
  OPEN_WORLD_NEW_AREA_HOUSES,
  OPEN_WORLD_NEW_AREA_STREETS,
  openWorldFixtureArchive,
  START_COLUMN,
  START_ROW,
} from './fixture-testing';
import { graphWorkerCore } from './graph-build';
import { createOpenWorldSession, TILE_ASK_METRES } from './session';
import { openWorldStreetCorridor } from './street-corridor';
import { planTile, type TileBlockFeatures, type TilePlan } from './tile-plan';
import {
  createTilePlanner,
  describeTilePlanFailure,
  tilePlanWorkerCore,
  type TilePlanner,
  type TilePlanRequest,
} from './tile-planner';

// #2903: counted, so a test can tell a reused street corridor from a rebuilt one.
vi.mock('./street-corridor', async (actual) => {
  const real = await actual<typeof import('./street-corridor')>();
  return { openWorldStreetCorridor: vi.fn(real.openWorldStreetCorridor) };
});

afterEach(() => {
  vi.unstubAllGlobals();
});

interface Made {
  readonly url: string;
  readonly name: unknown;
  readonly asked: unknown[];
}

/** A `Worker` that runs the handler of the worker its URL names, a microtask later. */
function stubWorkers(options: { tileWorkerErrors?: boolean; withoutFar?: boolean } = {}): Made[] {
  const made: Made[] = [];
  vi.stubGlobal(
    'Worker',
    class {
      onmessage: ((event: { data: unknown }) => void) | null = null;
      onerror: ((event: unknown) => void) | null = null;
      readonly #made: Made;
      readonly #handle: (data: unknown) => unknown;
      constructor(url: URL | string, init?: { name?: string }) {
        this.#made = { url: String(url), name: init?.name, asked: [] };
        made.push(this.#made);
        if (/graph-worker\.ts$/.test(String(url))) {
          const core = graphWorkerCore();
          this.#handle = (data) => core.handle(data);
        } else {
          const core = tilePlanWorkerCore();
          this.#handle = (data) => core.handle(data)?.reply;
        }
      }
      postMessage(message: unknown): void {
        this.#made.asked.push(message);
        queueMicrotask(() => {
          if (options.tileWorkerErrors === true && (message as TilePlanRequest).kind === 'plan') {
            this.onerror?.({});
            return;
          }
          // #4829: as before there was a distance to plan: no more of it, ever.
          if (options.withoutFar === true && (message as TilePlanRequest).kind === 'far') return;
          const reply = this.#handle(structuredClone(message));
          if (reply !== undefined) this.onmessage?.({ data: structuredClone(reply) });
        });
      }
      terminate(): void {}
    },
  );
  return made;
}

async function openRide(
  log?: (line: string) => void,
  held?: ReadonlyMap<string, TileBlockFeatures>[],
  wrap?: (planner: TilePlanner) => TilePlanner,
  /** #3105: plans the planner holds beside its own, as if a tile of the map had held them. */
  beside?: () => readonly TilePlan[],
  source?: CountingSource,
) {
  const archive = corridorArchiveFrom(source ?? countingSource(await openWorldFixtureArchive()));
  const session = createOpenWorldSession({
    start: fixtureStart(START_COLUMN, START_ROW),
    archive,
    mapTilesOn: () => true,
    yieldToIdle: () => Promise.resolve(),
    random: () => 0,
    log,
    // The real planner, with what each `hold` was handed recorded, and
    // wrapped where a case asks.
    tilePlanner: (options) => {
      const planner = createTilePlanner(options);
      const hold = planner.hold.bind(planner);
      planner.hold = (blocks) => {
        held?.push(blocks);
        hold(blocks);
      };
      if (beside !== undefined) {
        const plans = planner.plans.bind(planner);
        planner.plans = () => [...plans(), ...beside()][Symbol.iterator]();
      }
      return wrap === undefined ? planner : wrap(planner);
    },
  });
  const ready = await session.ready;
  if (ready.kind !== 'ready') throw new Error(`no ride: ${ready.kind}`);
  return { session, road: ready.road() };
}

const settle = async (): Promise<void> => {
  for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
};

describe('the open-world session makes the tile planner’s worker — #2901', () => {
  it('makes it once a block is held, and the road asks it to plan the rider’s tiles', async () => {
    const made = stubWorkers();
    const { session, road } = await openRide();
    const tiles = made.filter((each) => /tile-plan-worker\.ts$/.test(each.url));
    expect(tiles).toHaveLength(1);
    expect(tiles[0]?.name).toBe('oyl-tile-plans');
    // Before the ride moves, the blocks are held and nothing is planned.
    const before = tiles[0]?.asked.map((each) => (each as TilePlanRequest).kind);
    expect(before?.[0]).toBe('frame');
    expect(before).toContain('hold');
    expect(before).not.toContain('plan');
    road.follow(0);
    await settle();
    const plans = (tiles[0]?.asked ?? []).filter(
      (each) => (each as TilePlanRequest).kind === 'plan',
    );
    expect(plans.length).toBeGreaterThan(0);
    // #2902: once tiles are planned, the buildings round the rider are, and
    // the road hands them on (the fixture's block has no footprints) — at a
    // standing start, with the rider not yet moved.
    expect(road.buildings()).toBeUndefined();
    road.follow(0);
    await settle();
    const asked = (tiles[0]?.asked ?? []).map((each) => (each as TilePlanRequest).kind);
    expect(asked).toContain('buildings');
    expect(road.buildings()?.plans).toStrictEqual([]);
    // #3094: each handing the worker what the road keyed the view on, so the
    // worker's copy of it stands the plans on the ground the scene draws.
    const anchor = sceneryAnchor(road.view.profile);
    expect(anchor).toBeDefined();
    const requests = (tiles[0]?.asked ?? []).filter(
      (each): each is Extract<TilePlanRequest, { kind: 'buildings' }> =>
        (each as TilePlanRequest).kind === 'buildings',
    );
    expect(requests.length).toBeGreaterThan(0);
    for (const { request } of requests) {
      expect(request.scenery).toStrictEqual({
        seed: anchor?.seed,
        origin: sceneryAnchor(request.profile)?.origin,
      });
    }
    // #2903: and every held street, for the scene to draw: the fixture's three, in each tile it crosses.
    // Each tile carries its own cut of a street it crosses, as a route's corridor does.
    expect(road.streets()?.streets.length).toBeGreaterThanOrEqual(
      OPEN_WORLD_FIXTURE_STREETS.length,
    );
    session.stop();
  });

  it('builds the street corridor again only when the held blocks change — #2903', async () => {
    stubWorkers();
    const built = vi.mocked(openWorldStreetCorridor);
    built.mockClear();
    const held: ReadonlyMap<string, TileBlockFeatures>[] = [];
    const { session, road } = await openRide(undefined, held);
    road.follow(0);
    await settle();
    const same = (
      a: ReadonlyMap<string, TileBlockFeatures>,
      b: ReadonlyMap<string, TileBlockFeatures>,
    ) => a.size === b.size && [...a].every(([key, features]) => b.get(key) === features);
    const changes = held.filter((blocks, at) => at === 0 || !same(blocks, held[at - 1] as never));
    // Control: the session did hand the planner the same blocks more than once.
    expect(held.length).toBeGreaterThan(changes.length);
    // One corridor per change of what is held, and the road hands on the last.
    expect(built).toHaveBeenCalledTimes(changes.length);
    expect(road.streets()).toBe(built.mock.results.at(-1)?.value);
    session.stop();
  });

  it('hands the road the planned tiles’ real water as one land mask — #3105', async () => {
    stubWorkers();
    // A tile of the session's own frame with a pond 100 m across on the start.
    const start = fixtureStart(START_COLUMN, START_ROW).position;
    const frame = { latitude: start.latitude, longitude: start.longitude };
    const tile = {
      z: 15 as const,
      x: Math.floor(columnAtLongitude(start.longitude)),
      y: Math.floor(rowAtLatitude(start.latitude)),
    };
    const pond = planTile(
      frame,
      {
        buildings: [],
        landUse: [
          {
            layer: 'water',
            kind: 'pond',
            rings: [Float32Array.from([-50, -50, 50, -50, 50, 50, -50, 50])],
          },
        ],
        tiles: [{ tile, streets: [] }],
      },
      tile,
      'reduced',
    );
    let beside: TilePlan[] = [];
    const held: ReadonlyMap<string, TileBlockFeatures>[] = [];
    const { session, road } = await openRide(undefined, held, undefined, () => beside);
    // Every block is held with its water lines, which each tile plans its own of
    // (`real-water.test.ts`); the fixture's map has none, and says so as a list.
    expect(held.length).toBeGreaterThan(0);
    for (const blocks of held) {
      for (const features of blocks.values()) expect(features.waterLines).toStrictEqual([]);
    }
    // Before any tile is planned there is no water, and the road says so.
    expect(road.water()).toBeUndefined();
    beside = [pond];
    road.follow(0);
    await settle();
    const mask = road.water();
    expect(mask?.classAt(0, 0)).toBe('water');
    expect(mask?.covered(0, 150)).toBe(true);
    // The same object frame after frame, and after more tiles with no water are planned.
    expect(road.water()).toBe(mask);
    road.follow(30);
    await settle();
    expect(road.water()).toBe(mask);
    session.stop();
  });

  it('hands the road no water mask where no tile planned holds water — #3105', async () => {
    stubWorkers();
    const { session, road } = await openRide();
    road.follow(0);
    await settle();
    // Control: tiles were planned, and the fixture's map has no water on it.
    expect(road.buildings()).toBeUndefined();
    road.follow(30);
    await settle();
    expect(road.buildings()).toBeDefined();
    expect(road.water()).toBeUndefined();
    session.stop();
  });

  it('asks again once the rider has ridden on, so the tiles past the start are planned', async () => {
    stubWorkers();
    const wants: (readonly TileId[])[] = [];
    const { session, road } = await openRide(undefined, undefined, (planner) => ({
      ...planner,
      want: (tiles) => {
        wants.push(tiles);
        planner.want(tiles);
      },
    }));
    road.follow(0);
    expect(wants).toHaveLength(1);
    // Within TILE_ASK_METRES on the same view: the same answer, not asked again.
    road.follow(TILE_ASK_METRES / 2);
    expect(wants).toHaveLength(1);
    road.follow(TILE_ASK_METRES * 2);
    expect(wants).toHaveLength(2);
    session.stop();
  });

  it('plans the town further out from the blocks held, and asks the archive for nothing more — #4829', async () => {
    const bytes = await openWorldFixtureArchive(
      OPEN_WORLD_NEW_AREA_STREETS,
      2,
      OPEN_WORLD_NEW_AREA_HOUSES,
    );
    const ridden = async (withoutFar: boolean) => {
      vi.unstubAllGlobals();
      const made = stubWorkers({ withoutFar });
      const source = countingSource(bytes);
      const { session, road } = await openRide(undefined, undefined, undefined, undefined, source);
      const farthest: number[] = [];
      for (let rider = 0; rider <= 1_800; rider += 300) {
        road.follow(rider);
        await settle();
        road.follow(rider);
        await settle();
        const far = road.buildings()?.far;
        // The ride is east along the street, which is `x` less and less.
        farthest.push(-Math.min(0, ...Array.from(far?.x.subarray(0, far.count) ?? [])) - rider);
      }
      session.stop();
      const kinds = made.flatMap(({ asked }) =>
        asked.map((each) => (each as TilePlanRequest).kind),
      );
      return { calls: source.calls, farthest, asked: kinds.filter((kind) => kind === 'far') };
    };
    const before = await ridden(true);
    const after = await ridden(false);
    // Control: the one ride planned nothing past the rider's own street, and the other did.
    expect(Math.max(...before.farthest)).toBeLessThan(600);
    expect(Math.max(...after.farthest)).toBeGreaterThan(1_300);
    expect(after.asked.length).toBeGreaterThan(5);
    // The same bytes, in the same order.
    expect(before.calls.length).toBeGreaterThan(5);
    expect(after.calls).toEqual(before.calls);
  });

  it('says a failed worker in words with no coordinate or tile, and the ride rides on', async () => {
    stubWorkers({ tileWorkerErrors: true });
    const lines: string[] = [];
    const { session, road } = await openRide((line) => lines.push(line));
    road.follow(0);
    await settle();
    expect(lines).toContain(describeTilePlanFailure());
    expect(lines.filter((line) => /\d/.test(line))).toStrictEqual([]);
    // The ride goes on along its road after the failure.
    for (let rider = 0; rider <= 400; rider += 50) road.follow(rider);
    expect(road.view.profile.totalDistance as number).toBeGreaterThan(0);
    session.stop();
  });
});
