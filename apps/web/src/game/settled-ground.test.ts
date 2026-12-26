// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * One height for a plant, whatever stretch of road a frame draws — #4907.
 *
 * What is read back is what the renderer draws: `sceneFrame(...).scatter`, and
 * the ground of the same frame. The loop is Central Park's own files, ridden
 * where the map says nothing, so no network is asked; its other roads are
 * arithmetic (`route-fixtures-testing.ts`), and no real place.
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it, vi } from 'vitest';

import { metres, type RouteProfile } from '@onyourleft/domain';

import { parseComposition, type Composition } from './composed/composition-file';
import {
  groundBuiltAside,
  groundHeightReader,
  terrainCorridor,
  terrainMeshIsCurrent,
} from './landform';
import { NO_LAND_CLASS, type LandClassMask } from './land-class';
import { drawnPastTheFinish } from './past-the-finish';
import { parsePresetFile } from './presets/preset-file';
import { presetCards } from './presets/presets';
import { northRoute, outAndBackRoute, reversalRoute, windingRoute } from './route-fixtures-testing';
import { climbLoop, switchbacks } from './road-signs-fixtures-testing';
import { SCATTER_KINDS, scatterSeed, type SceneryKind } from './scatter';
import { anchorScenery } from './scenery-anchor';
import { sceneFrame } from './scene';
import { settledHeightAt } from './settled-ground';
import { atStartLine } from './simulation';
import { corridorOrigin, drawnRoadPosition, roadCorridor } from './terrain';

vi.mock('./landform', async (original) => {
  const own = await original<typeof import('./landform')>();
  return { ...own, groundBuiltAside: vi.fn(own.groundBuiltAside) };
});

type Frame = ReturnType<typeof sceneFrame>;

const HERE = dirname(fileURLToPath(import.meta.url));
const read = (path: string): unknown => JSON.parse(readFileSync(join(HERE, path), 'utf8'));

/** The Central Park loop, as the chooser rides it, and what its file plants beside it. */
const LOOP = presetCards(parsePresetFile(read('presets/data/central-park.json'), 'central-park'))[0]
  ?.route.profile as RouteProfile;
const PLANTED = parseComposition(read('composed/data/central-park.json'), 'central-park');

function frameAt(profile: RouteProfile, along: number, composition?: Composition): Frame {
  const start = atStartLine(profile);
  return sceneFrame({
    profile,
    origin: corridorOrigin(profile),
    state: { ...start, ride: { ...start.ride, distance: metres(along) } },
    scatterItems: 960,
    structureItems: 0,
    ...(composition === undefined ? {} : { composition }),
  });
}

const LEVEL = (): number => 0;
const PLANTS: readonly SceneryKind[] = SCATTER_KINDS;

/** One plant in one frame. */
interface Seen {
  /** Where the rider was. */
  readonly rider: number;
  readonly y: number;
  /** The ground this frame draws under it. */
  readonly ground: number;
  /** How far the rider was from it, and whether it was ahead of them. */
  readonly far: number;
  readonly ahead: boolean;
}

/** Every plant that the frames at `riders` draw, by its place. */
function ridden(
  profile: RouteProfile,
  riders: readonly number[],
  composition?: Composition,
): ReadonlyMap<string, readonly Seen[]> {
  const origin = corridorOrigin(profile);
  const plants = new Map<string, Seen[]>();
  for (const rider of riders) {
    const { scatter, terrain, camera } = frameAt(profile, rider, composition);
    const top = groundHeightReader(terrain.mesh);
    const at = drawnRoadPosition(profile, origin, rider);
    for (const { kind, x, y, z } of scatter) {
      if (!PLANTS.includes(kind)) continue;
      const key = `${x.toFixed(2)},${z.toFixed(2)}`;
      const seen = plants.get(key) ?? [];
      plants.set(key, seen);
      seen.push({
        rider,
        y,
        ground: top(x, z),
        far: Math.hypot(x - at.x, z - at.z),
        ahead: (x - at.x) * camera.headingX + (z - at.z) * camera.headingZ > 0,
      });
    }
  }
  return plants;
}

const every = (from: number, to: number, step: number): readonly number[] =>
  Array.from({ length: Math.floor((to - from) / step) + 1 }, (_, at) => from + at * step);

/** The most `seen` differ in height, metres. */
const spread = (seen: readonly Seen[], of: 'y' | 'ground' = 'y'): number =>
  Math.max(...seen.map((each) => each[of])) - Math.min(...seen.map((each) => each[of]));

describe('a plant beside the Central Park loop — #4907', () => {
  // The whole lap, and closer together where #4907 found the most of it.
  const lap = [
    ...every(0, 9_760, 40),
    ...every(1_188, 1_236, 4),
    ...every(1_560, 1_680, 10),
    ...every(6_450, 6_640, 5),
  ];
  const plants = ridden(LOOP, lap, PLANTED);

  it('has one height for a whole lap, though the ground drawn under some has not', () => {
    expect(plants.size).toBeGreaterThan(5_000);
    const all = [...plants.values()];
    expect(all.filter((seen) => spread(seen, 'ground') > 1).length).toBeGreaterThan(50);
    expect(all.filter((seen) => spread(seen) > 0)).toEqual([]);
  });

  it('stands on the ground that is drawn under it as the rider comes up to it', () => {
    const near = [...plants.values()].flat().filter(({ far, ahead }) => far < 50 && ahead);
    expect(near.length).toBeGreaterThan(3_000);
    expect(near.filter(({ y, ground }) => Math.abs(y - ground) > 1)).toEqual([]);
  });

  it('stands where it stood on the lap before', () => {
    const heights = (rider: number) =>
      new Map(
        frameAt(LOOP, rider, PLANTED)
          .scatter.filter(({ kind }) => PLANTS.includes(kind))
          .map(({ x, y, z }) => [`${x.toFixed(2)},${z.toFixed(2)}`, y]),
      );
    for (const rider of [0, 1_030, 1_212, 9_700]) {
      const [first, second] = [heights(rider), heights(rider + LOOP.totalDistance)];
      const both = [...first].filter(([key]) => second.has(key));
      expect(both.length).toBeGreaterThan(100);
      for (const [key, y] of both) expect(second.get(key)).toBe(y);
    }
  });
});

describe('a plant beside a road that comes back near itself — #4907', () => {
  it('stands on each leg’s ground as the rider climbs that leg of a switchback, and changes once between', () => {
    const profile = switchbacks();
    const plants = [...ridden(profile, every(0, profile.totalDistance, 6)).values()];
    const between = plants.filter((seen) => spread(seen, 'ground') > 5);
    expect(between.length).toBeGreaterThan(50);
    // No more heights than there are legs beside a plant.
    const heights = (seen: readonly Seen[]) =>
      seen.filter(({ y }, at) => at === 0 || y !== seen[at - 1]?.y).length;
    expect(Math.max(...plants.map(heights))).toBeLessThanOrEqual(3);
    // One height for the ride would leave a plant a whole leg's climb off its ground on one of them.
    const near = plants.flat().filter(({ far, ahead }) => far < 30 && ahead);
    const off = near.filter(({ y, ground }) => Math.abs(y - ground) > 2);
    expect(near.length).toBeGreaterThan(1_000);
    expect(off.length / near.length).toBeLessThan(0.02);
  });

  it('stands on the ground of either way of a road ridden out and back', () => {
    const profile = outAndBackRoute({ offset: 3 });
    const riders = [...every(600, 1_000, 10), ...every(2_000, 2_400, 10)];
    const near = [...ridden(profile, riders).values()].flat().filter(({ far }) => far < 50);
    expect(near.length).toBeGreaterThan(1_000);
    expect(near.filter(({ y, ground }) => Math.abs(y - ground) > 0.5)).toEqual([]);
  });

  it('is not stood by one frame that draws another leg’s ground there', () => {
    // As the rider comes up to this road's turning point, frames in between draw the other leg's.
    const plants = ridden(reversalRoute(160), every(780, 1_200, 3));
    const still = [...plants.values()]
      .map((seen) => seen.filter(({ far, ahead }) => far < 50 && ahead))
      .filter((seen) => seen.length > 0 && spread(seen, 'ground') < 0.5);
    expect(still.length).toBeGreaterThan(100);
    expect(still.flat().filter(({ y, ground }) => Math.abs(y - ground) > 1.5)).toEqual([]);
  });
});

describe('what the height is asked of — #4907', () => {
  const heightOf = (
    profile: RouteProfile,
    rider: number,
    x: number,
    z: number,
    { origin = corridorOrigin(profile), seed = scatterSeed(profile), land = NO_LAND_CLASS } = {},
  ) => settledHeightAt(profile, origin, seed, land, rider, x, z);
  /** So that the next height is asked with nothing kept. */
  const afresh = (): void => {
    heightOf(northRoute(500, LEVEL), 0, 15, 0);
  };

  it('leaves the frame that asks as it was: its ground, and everything it stands', () => {
    // Another road first, so that every height of the first frame is built in the middle of it.
    const frame = () => {
      const { scatter, terrain } = frameAt(LOOP, 1_212, PLANTED);
      return { scatter, vertices: terrain.mesh.vertices.slice(), rows: terrain.mesh.rows };
    };
    afresh();
    const { mesh } = frameAt(LOOP, 1_212, PLANTED).terrain;
    expect(terrainMeshIsCurrent(mesh)).toBe(true);
    afresh();
    const cold = frame();
    expect(frame()).toEqual(cold);
    const profile = LOOP;
    const own = terrainCorridor(
      profile,
      corridorOrigin(profile),
      roadCorridor(profile, corridorOrigin(profile), 1_212),
      scatterSeed(profile),
      NO_LAND_CLASS,
    );
    expect(own.vertices).toEqual(cold.vertices);
  });

  it('reads each ground it keeps as the frame there draws it, however many are built after', () => {
    // Up to its turning point, where a frame draws no ground between some rows.
    const profile = outAndBackRoute();
    const origin = corridorOrigin(profile);
    const seed = scatterSeed(profile);
    const riders = every(1_160, 1_500, 20);
    const corridors = riders.map((rider) => roadCorridor(profile, origin, rider));
    const kept = corridors.map((corridor) =>
      groundBuiltAside(profile, origin, corridor, seed, NO_LAND_CLASS),
    );
    let gaps = 0;
    riders.forEach((rider, at) => {
      const corridor = corridors[at] as (typeof corridors)[number];
      const drawn = groundHeightReader(
        terrainCorridor(profile, origin, corridor, seed, NO_LAND_CLASS),
      );
      const { x, z } = drawnRoadPosition(profile, origin, rider);
      for (const dx of every(-120, 120, 12)) {
        for (const dz of every(-120, 120, 12)) {
          const height = drawn(x + dx, z + dz);
          if (Number.isNaN(height)) gaps += 1;
          expect(kept[at]?.(x + dx, z + dz)).toBe(height);
        }
      }
    });
    expect(gaps).toBeGreaterThan(0);
  });

  it('is asked again for another seed, another origin and another land', () => {
    const profile = windingRoute(2_000);
    const origin = corridorOrigin(profile);
    // A town everywhere, which levels the ground it stands on.
    const land: LandClassMask = {
      ...NO_LAND_CLASS,
      levellingBytes: 1,
      builtUpDistances: (_, count, out) => {
        out.fill(0, 0, count);
      },
    };
    const at = every(100, 1_900, 100).flatMap((along) => {
      const { x, z } = drawnRoadPosition(profile, origin, along);
      return every(-150, 150, 60).map((dx) => ({ along, x: x + dx, z }));
    });
    const heights = (change: Parameters<typeof heightOf>[4]) =>
      at.map(({ along, x, z }) => heightOf(profile, along, x, z, change));
    const plain = heights({});
    const others = [
      { seed: 7 },
      { origin: { ...origin, elevation: origin.elevation + 10 } },
      { land },
    ];
    for (const change of others) {
      heights({});
      const changed = heights(change);
      afresh();
      expect(changed).toEqual(heights(change));
      expect(changed).not.toEqual(plain);
    }
  });

  it('is the next pass’s on every lap of a loop whose two legs are at two heights', () => {
    const profile = climbLoop();
    const at = drawnRoadPosition(profile, corridorOrigin(profile), 300);
    // Half way between the legs, the way out climbing and the way home level at its top.
    const [up, home] = [250, 1_050].map((rider) => heightOf(profile, rider, at.x - 30, at.z));
    expect(Math.abs((up as number) - (home as number))).toBeGreaterThan(10);
    const lap = profile.totalDistance;
    for (const n of [1, 2]) {
      expect(heightOf(profile, 250 + n * lap, at.x - 30, at.z)).toBe(up);
      expect(heightOf(profile, 1_050 + n * lap, at.x - 30, at.z)).toBe(home);
    }
  });

  it('is the ground of the pass after it where the next pass draws none there', () => {
    // On the first straight, in the frame the ride starts with, over ground
    // that only the second straight ever draws.
    const profile = switchbacks();
    const height = heightOf(profile, 10, -8.704713288048053, 59.80480039687902);
    expect(height).toBeDefined();
    expect(heightOf(profile, 300, -8.704713288048053, 59.80480039687902)).toBe(height);
  });

  it('builds the ground of the pass it is on, and the other’s only as the rider comes to it', () => {
    // Every pass at once, a tree of a forty-lap ride was forty times the ground.
    const profile = outAndBackRoute();
    const { x, z } = drawnRoadPosition(profile, corridorOrigin(profile), 300);
    const built = vi.mocked(groundBuiltAside).mock.calls;
    built.length = 0;
    expect(heightOf(profile, 280, x + 15, z)).toBeDefined();
    expect(built).toHaveLength(3);
    heightOf(profile, 290, x + 15, z);
    expect(built).toHaveLength(3);
    expect(heightOf(profile, profile.totalDistance - 320, x + 15, z)).toBeDefined();
    expect(built).toHaveLength(6);
  });

  it('is the same before the finish and after it, and has an answer past it', () => {
    const route = northRoute(1_000, (along) => along * 0.05);
    const drawnOn = drawnPastTheFinish(route, 1_010);
    expect(drawnOn).not.toBe(route);
    const beside = every(700, 990, 10).flatMap((along) => {
      const { x, z } = drawnRoadPosition(route, corridorOrigin(route), along);
      return [-160, -100, -40, -15, 15, 40, 100, 160].map((dx) => ({ x: x + dx, z }));
    });
    const heights = (profile: RouteProfile) =>
      beside.map(({ x, z }) => heightOf(profile, 1_010, x, z));
    const before = heights(route);
    expect(before).not.toContain(undefined);
    expect(heights(drawnOn)).toEqual(before);
    afresh();
    expect(heights(drawnOn)).toEqual(before);
    const on = drawnRoadPosition(drawnOn, corridorOrigin(route), 1_200);
    const drawn = groundHeightReader(frameAt(drawnOn, 1_180).terrain.mesh)(on.x + 15, on.z);
    expect(heightOf(drawnOn, 1_180, on.x + 15, on.z)).toBeCloseTo(drawn, 1);
  });

  it('has none for the open world, whose road ahead is the rider’s to choose', () => {
    const profile = northRoute(1_000, LEVEL);
    const { x, z } = drawnRoadPosition(profile, corridorOrigin(profile), 500);
    expect(heightOf(profile, 480, x + 15, z)).toBeDefined();
    const open = northRoute(1_000, LEVEL);
    anchorScenery(open, { seed: 1, origin: 0 });
    expect(heightOf(open, 480, x + 15, z)).toBeUndefined();
  });

  it('has none where no ground is ever drawn', () => {
    const profile = northRoute(1_000, LEVEL);
    const { x, z } = drawnRoadPosition(profile, corridorOrigin(profile), 500);
    expect(heightOf(profile, 480, x + 5_000, z)).toBeUndefined();
  });
});
