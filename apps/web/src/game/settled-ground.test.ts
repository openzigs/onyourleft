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

import { beforeAll, describe, expect, it, vi } from 'vitest';

import { metres, type RouteProfile } from '@onyourleft/domain';
import type { LandUseFeature } from '@onyourleft/map-features';

import { parseComposition, type Composition } from './composed/composition-file';
import { fixtureComposition } from './composed/fixture-testing';
import { landBeside } from './footprint-fixtures-testing';
import {
  groundBuiltAside,
  groundHeightReader,
  terrainCorridor,
  terrainMeshIsCurrent,
} from './landform';
import { NO_LAND_CLASS, type LandClassMask } from './land-class';
import { lateScenerySteps, rideScenerySteps, type RideScenery } from './late-scenery';
import { drawnPastTheFinish } from './past-the-finish';
import { parsePresetFile } from './presets/preset-file';
import { presetCards } from './presets/presets';
import {
  northRoute,
  outAndBackRoute,
  reversalRoute,
  valleyRoute,
  windingRoute,
} from './route-fixtures-testing';
import { climbBendRoute, climbLoop, switchbacks } from './road-signs-fixtures-testing';
import { SCATTER_KINDS, scatterSeed, type SceneryKind } from './scatter';
import { anchorScenery } from './scenery-anchor';
import { sceneFrame } from './scene';
import { settledHeightAt, settleHousesAhead, settlePastTheFinish } from './settled-ground';
import { villageHousesAt } from './settlements';
import { atStartLine } from './simulation';
import { finished } from './steps';
import {
  corridorOrigin,
  drawnRoadPosition,
  roadCorridor,
  VIEW_AHEAD_METRES,
  VIEW_BEHIND_METRES,
} from './terrain';
import type { WorldCorridor } from './world-data/corridor';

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

function frameAt(
  profile: RouteProfile,
  along: number,
  composition?: Composition,
  scenery?: RideScenery,
  { plants = 960, structures = 0 }: { readonly plants?: number; readonly structures?: number } = {},
): Frame {
  const start = atStartLine(profile);
  return sceneFrame({
    profile,
    origin: corridorOrigin(profile),
    state: { ...start, ride: { ...start.ride, distance: metres(along) } },
    scatterItems: plants,
    structureItems: structures,
    ...(composition === undefined ? {} : { composition }),
    ...(scenery === undefined
      ? {}
      : {
          worldCorridor: scenery.corridor,
          landClass: scenery.land,
          mappedBuildings: scenery.buildings,
          mappedTown: scenery.town,
        }),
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

describe('how much ground one frame builds — #4919', () => {
  const built = vi.mocked(groundBuiltAside).mock.calls;
  /** The most one frame may, but a ride's first: a stretch and its two neighbours. */
  const MOST = 3;

  /** How many grounds the frame at each of `riders` built, in order; and the last frame. */
  function builds(riders: readonly number[], frame: (rider: number) => Frame) {
    // Another road first, so that the ride begins with nothing kept.
    frameAt(northRoute(500, LEVEL), 0);
    let last: Frame | undefined;
    const counts = riders.map((rider) => {
      built.length = 0;
      last = frame(rider);
      return built.length;
    });
    return { counts, last: last as Frame };
  }

  const heightsOf = ({ scatter }: Frame) =>
    new Map(
      scatter
        .filter(({ kind }) => PLANTS.includes(kind))
        .map(({ kind, x, y, z }) => [`${kind} ${x.toFixed(3)},${z.toFixed(3)}`, y]),
    );

  /** A town, a park and a water all along `profile`, on a map that reaches past every side of it. */
  function mapRound(profile: RouteProfile): WorldCorridor {
    const origin = corridorOrigin(profile);
    const landUse = every(20, profile.totalDistance - 200, 200).flatMap(
      (from): LandUseFeature[] => [
        landBeside(profile, origin, 'landuse', 'residential', from, from + 190, 10, 90),
        landBeside(profile, origin, 'landuse', 'park', from, from + 190, -10, -120),
        landBeside(profile, origin, 'water', 'water', from, from + 190, 200, 420),
      ],
    );
    return {
      routeId: 'late',
      origin,
      covered: () => true,
      coveredBoxes: [{ minX: -8_000, maxX: 8_000, minZ: -8_000, maxZ: 8_000 }],
      landUse,
      buildings: [],
      streets: [],
      paths: [],
    };
  }

  const HILLS = northRoute(6_000, (along) => 10 + 8 * Math.sin(along / 300));

  /**
   * A road a map comes late to, and how much of the road kept out is ridden by
   * then: 1 000 m is as far on as `prepareLateScenery` hands a map over.
   */
  const LATE_ROADS: readonly (readonly [
    string,
    RouteProfile,
    Composition | undefined,
    readonly number[],
  ])[] = [
    ['the Central Park loop', LOOP, PLANTED, [300, 1_000]],
    ['a winding road', windingRoute(4_000), undefined, [300, 1_000]],
    ['a road over hills', HILLS, undefined, [300, 850, 1_000]],
  ];

  describe.each(LATE_ROADS)('as the map comes late to %s', (_, profile, composition, taking) => {
    // Planned once for the road, as neither says how far on it is taken up: on
    // the loop that is as much work as the ride — #4945.
    let late: RideScenery;
    let whole: RideScenery;
    beforeAll(() => {
      const choice = {
        facadeKit: false,
        streetNames: false,
        ...(composition === undefined ? {} : { composition }),
      };
      const map = mapRound(profile);
      const taken = finished(lateScenerySteps(map, profile, choice, 300, 1_000));
      if (taken === undefined) throw new Error('nothing taken up');
      late = taken;
      whole = finished(rideScenerySteps(map, profile, choice));
    });

    it.each(taking)('is no view of it %i m on, and no plant moves', (ridden) => {
      const taken = 300 + ridden;
      // Ten metres a frame, and not the two nobody rides faster than (#4945): a
      // frame has the builds of five to do under the same bound, and never two
      // stretches to cross. But for the last frame before the map, 2 m short.
      const riders = [
        ...every(taken - 40, taken - 10, 10),
        taken - 2,
        ...every(taken, taken + 300, 10),
      ];
      const rideWith = (scenery: RideScenery, riders: readonly number[]) => {
        const frames: Frame[] = [];
        const { counts } = builds(riders, (rider) => {
          const frame = frameAt(profile, rider, composition, rider < taken ? undefined : scenery);
          if (rider === taken - 2 || rider === taken) frames.push(frame);
          return frame;
        });
        return { counts, frames };
      };
      const { counts, frames } = rideWith(late, riders);
      expect(counts[0]).toBeGreaterThan(10);
      expect(counts[riders.indexOf(taken)]).toBeLessThanOrEqual(MOST);
      // Riding on out of the box, one frame asks the first stretch of the new
      // land, three grounds, and may ask the next one of the old land too.
      expect(Math.max(...counts.slice(1))).toBeLessThanOrEqual(MOST + 1);

      const [before, after] = frames.map(heightsOf);
      const both = [...(before ?? [])].filter(([key]) => after?.has(key));
      expect(both.length).toBeGreaterThan(0.9 * (before?.size ?? 0));
      expect(both.length).toBeGreaterThan(40);
      for (const [key, y] of both) expect(after?.get(key)).toBe(y);
      // And what was kept is what the new land would have been asked for.
      frameAt(northRoute(500, LEVEL), 0);
      expect(heightsOf(frameAt(profile, taken, composition, late))).toEqual(after);

      // The control: the same map with nothing kept out of it is another ground.
      expect(rideWith(whole, [taken - 2, taken]).counts[1]).toBeGreaterThan(10);
    });
  });

  it.each([
    ['a road over hills', northRoute(1_500, (along) => 10 + 8 * Math.sin(along / 300)), undefined],
    ['a winding road', windingRoute(1_000), undefined],
    ['a road that comes home beside its start', outAndBackRoute({ offset: 3 }), undefined],
    [
      'a road with a planting of its own, and no map',
      northRoute(3_000, LEVEL),
      fixtureComposition(),
    ],
  ] as const)('is no view of it past the finish of %s', (_, profile, composition) => {
    const finish = profile.totalDistance;
    const riders = every(finish - 130.5, finish + 60, 1);
    const { counts, last } = builds(riders, (rider) => frameAt(profile, rider, composition));
    expect(counts[0]).toBeGreaterThan(5);
    expect(Math.max(...counts.slice(1))).toBeLessThanOrEqual(MOST);
    // The road past the finish was drawn, and has plants beside it.
    const on = drawnPastTheFinish(profile, finish + 1);
    const { x, z } = drawnRoadPosition(on, corridorOrigin(profile), finish + 200);
    const beside = last.scatter.filter((item) => Math.hypot(item.x - x, item.z - z) < 100);
    expect(beside.length).toBeGreaterThan(5);
  });

  it.each([
    ['as the ground past it is being built', 1_995, 2_905],
    ['in the last metres before it', 1_995, 2_995],
    ['and reaches the ground just past it', 1_550, 2_550],
  ])('is no view of it past a finish, where the map came late %s', (_, from, taken) => {
    const profile = northRoute(3_000, (along) => 10 + 8 * Math.sin(along / 300));
    const choice = { facadeKit: false, streetNames: false };
    const late = finished(lateScenerySteps(mapRound(profile), profile, choice, from, 1_000));
    if (late === undefined) throw new Error('nothing taken up');
    // A metre a frame from where the ground past the finish is begun, 100 m short
    // of it, and ten up to there: it is built a stretch a frame (#4945).
    const riders = [
      ...every(taken - 40, 2_870, 10),
      ...every(Math.max(taken - 40, 2_880), 3_060, 1),
    ];
    const { counts } = builds(riders, (rider) =>
      frameAt(profile, rider, undefined, rider < taken ? undefined : late),
    );
    expect(counts[0]).toBeGreaterThan(5);
    expect(Math.max(...counts.slice(1))).toBeLessThanOrEqual(MOST);
  });

  const ALL = 100_000;
  const VILLAGES = [
    // Each from well short of where one frame built 17, 17, 17 and 14 for the first house.
    ['valleyRoute', valleyRoute(), 1_330, 1_510],
    ['climbBendRoute', climbBendRoute(), 1_210, 1_390],
    ['outAndBackRoute', outAndBackRoute(), 2_000, 2_180],
    ['windingRoute(2_000, 60, 160)', windingRoute(2_000, 60, 160), 580, 760],
    // Where a frame for the first house of the next village built 14, and one 8.
    ['windingRoute(2_000, 60, 160)', windingRoute(2_000, 60, 160), 1_190, 1_360],
    ['windingRoute(2_000, 60, 160)', windingRoute(2_000, 60, 160), 2_800, 2_950],
    // Where the plants' own did not cover it: 8 with 400 of them.
    ['windingRoute(2_000, 70, 200)', windingRoute(2_000, 70, 200), 470, 650],
    // Where 10 m to begin in made it 3, and houses asked of one pass alone 2 and 4.
    ['windingRoute(3_000, 60, 120)', windingRoute(3_000, 60, 120), 1_080, 1_250],
  ] as const;
  const housesOf = ({ scatter }: Frame) =>
    scatter
      .filter(({ house }) => house !== undefined)
      .map(({ x, y, z }) => `${String(x)},${String(z)}: ${String(y)}`);
  it.each(
    VILLAGES.flatMap(([name, profile, from, to]) =>
      [0, 400].map(
        (plants) =>
          [
            `${name} at ${String(from)} m, with ${String(plants)} plants`,
            profile,
            from,
            to,
            plants,
          ] as const,
      ),
    ),
  )(
    'is no view of it as a village comes into view on %s — #4810',
    (_, profile, from, to, plants) => {
      const budget = { plants, structures: ALL };
      const { counts, last } = builds(every(from, to, 2), (rider) =>
        frameAt(profile, rider, undefined, undefined, budget),
      );
      // One a frame for the houses, and none in a frame that built for a plant.
      expect(Math.max(...counts.slice(1))).toBeLessThanOrEqual(plants === 0 ? 1 : MOST);
      // The control: houses are planned where only the frames after the first looked.
      const [origin, seed] = [corridorOrigin(profile), scatterSeed(profile)];
      const came = villageHousesAt(
        profile,
        origin,
        seed,
        from + VIEW_AHEAD_METRES + 126,
        to + VIEW_AHEAD_METRES,
        NO_LAND_CLASS,
      );
      expect(came.length).toBeGreaterThan(0);
      expect(counts.slice(1).reduce((sum, count) => sum + count)).toBeGreaterThan(5);
      // And each house stands where a ride begun there stands it.
      frameAt(northRoute(500, LEVEL), 0);
      expect(housesOf(frameAt(profile, to, undefined, undefined, budget))).toEqual(housesOf(last));
    },
  );

  it('is no view of it as the map comes late to a road with villages, whose houses stay — #4810', () => {
    const profile = windingRoute(2_000, 60, 160);
    const choice = { facadeKit: false, streetNames: false };
    const late = finished(lateScenerySteps(mapRound(profile), profile, choice, 300, 1_000));
    if (late === undefined) throw new Error('nothing taken up');
    const taken = 900;
    const frames: Frame[] = [];
    const { counts } = builds(every(taken - 40, taken + 160, 2), (rider) => {
      const scenery = rider < taken ? undefined : late;
      const frame = frameAt(profile, rider, undefined, scenery, { plants: 0, structures: ALL });
      if (rider === taken - 2 || rider === taken) frames.push(frame);
      return frame;
    });
    expect(Math.max(...counts.slice(1))).toBeLessThanOrEqual(MOST);
    const [before, after] = frames.map(housesOf);
    expect(before?.length).toBeGreaterThan(0);
    expect(after).toEqual(before);
  });

  it.each([
    // One frame built 9, 5 and 6: a village stands on the road drawn on.
    ['valleyRoute', valleyRoute(), 0],
    ['windingRoute(2_000, 70, 200)', windingRoute(2_000, 70, 200), 0],
    ['windingRoute(2_000, 70, 200)', windingRoute(2_000, 70, 200), 400],
    ['windingRoute(2_000, 100, 250)', windingRoute(2_000, 100, 250), 0],
    // Its houses are begun again as the road drawn on past the finish takes over.
    ['windingRoute(3_000, 90, 140)', windingRoute(3_000, 90, 140), 0],
  ] as const)('nor where a village stands past the finish of %s — #4810', (_, profile, plants) => {
    const finish = profile.totalDistance;
    const { counts, last } = builds(every(finish - 131, finish + 21, 2), (rider) =>
      frameAt(profile, rider, undefined, undefined, { plants, structures: ALL }),
    );
    expect(Math.max(...counts.slice(1))).toBeLessThanOrEqual(plants === 0 ? 1 : MOST);
    expect(last.scatter.some(({ house }) => house !== undefined)).toBe(true);
  });

  it('nor where a house is about to leave the view, and is asked of the way home — #4810', () => {
    const profile = outAndBackRoute({ offset: 3 });
    const [origin, seed] = [corridorOrigin(profile), scatterSeed(profile)];
    const [house] = villageHousesAt(profile, origin, seed, 0, 1_000, NO_LAND_CLASS);
    if (house === undefined) throw new Error('no house');
    // Its place on the way out is a few millimetres short of the house's own.
    const leaves = house.along + VIEW_BEHIND_METRES;
    const riders = [0, leaves - 1, leaves - 0.003];
    const budget = { plants: 0, structures: ALL };
    const { counts } = builds(riders, (rider) =>
      frameAt(profile, rider, undefined, undefined, budget),
    );
    expect(counts[0]).toBeGreaterThan(10);
    expect(Math.max(...counts.slice(1))).toBeLessThanOrEqual(1);
  });

  it('is none for a house to come in a frame that built one for a plant — #4810', () => {
    const profile = windingRoute(2_000, 60, 160);
    const ride = [profile, corridorOrigin(profile), scatterSeed(profile), NO_LAND_CLASS] as const;
    /** What each frame's step built, with a plant far on asked for before the one at `planted`. */
    const steps = (planted?: number): number[] => {
      settledHeightAt(northRoute(500, LEVEL), ride[1], ride[2], NO_LAND_CLASS, 0, 0, 0);
      return every(580, 760, 2).map((rider, frame) => {
        const { x, z } = drawnRoadPosition(profile, ride[1], 1_800);
        if (frame === planted) settledHeightAt(...ride, 1_800, x + 8, z);
        built.length = 0;
        settleHousesAhead(...ride, rider);
        return built.length;
      });
    };
    const alone = steps();
    const frame = alone.indexOf(1, 1);
    expect(frame).toBeGreaterThan(0);
    expect(steps(frame).slice(0, frame + 2)).toEqual([...alone.slice(0, frame), 0, 1]);
  });

  it('is none past the finish of a loop, or of a road still a way from it', () => {
    const kept = (profile: RouteProfile, rider: number): number => {
      const [origin, seed] = [corridorOrigin(profile), scatterSeed(profile)];
      settlePastTheFinish(northRoute(500, LEVEL), origin, seed, NO_LAND_CLASS, 0);
      built.length = 0;
      settlePastTheFinish(profile, origin, seed, NO_LAND_CLASS, rider);
      return built.length;
    };
    expect(kept(HILLS, 5_000)).toBe(0);
    expect(kept(HILLS, 5_950)).toBe(1);
    expect(kept(LOOP, LOOP.totalDistance - 10)).toBe(0);
    const open = northRoute(1_000, LEVEL);
    anchorScenery(open, { seed: 1, origin: 0 });
    expect(kept(open, 990)).toBe(0);
  });

  describe('of a new map', () => {
    const profile = northRoute(3_000, (along) => 10 + 8 * Math.sin(along / 300));
    const origin = corridorOrigin(profile);
    const seed = scatterSeed(profile);
    /** A town everywhere but in `keptOut`. */
    const townRound = (keptOut: NonNullable<LandClassMask['keptOut']>): LandClassMask => ({
      ...NO_LAND_CLASS,
      bytes: 1,
      levellingBytes: 1,
      keptOut,
      builtUpDistances: (points, count, out) => {
        for (let at = 0; at < count; at += 1) {
          const [x, z] = [points[at * 2] as number, points[at * 2 + 1] as number];
          const { minX, maxX, minZ, maxZ } = keptOut;
          const near = Math.max(0, Math.min(x - minX, maxX - x, z - minZ, maxZ - z));
          out[at] = near < 250 ? near : Number.POSITIVE_INFINITY;
        }
      },
    });
    const places = every(20, 1_000, 20).flatMap((along) => {
      const { x, z } = drawnRoadPosition(profile, origin, along);
      return [-390, -290, -120, 60, 200, 290, 390].map((dx) => ({ along, x: x + dx, z }));
    });
    const heights = (on: LandClassMask) =>
      places.map(({ along, x, z }) => settledHeightAt(profile, origin, seed, on, along, x, z));
    const afresh = (on: LandClassMask) => {
      frameAt(northRoute(500, LEVEL), 0);
      return heights(on);
    };
    const clear = { minX: -2_000, maxX: 2_000, minZ: -2_000, maxZ: 5_000 };
    let none: ReturnType<typeof heights>;
    beforeAll(() => {
      none = afresh(NO_LAND_CLASS);
    });

    // A side a case: all eight in one took a coverage run up to 7 s (#4945).
    it.each([
      ['over the road from one side of it', { minX: 100 }],
      ['over the road from the other', { maxX: -100 }],
      // Near enough to lie under its ground, and then only to level it: the far
      // side of a triangle whose near side is 290 m off the road.
      ['300 m off one side of it', { minX: -300 }],
      ['500 m off one side of it', { minX: -500 }],
      ['300 m off the other', { maxX: 300 }],
      ['500 m off the other', { maxX: 500 }],
      ['behind its start', { minZ: 0 }],
      ['across it', { maxZ: 800 }],
    ])('is asked again of a town %s', (_, side) => {
      const land = townRound({ ...clear, ...side });
      const mapped = afresh(land);
      expect(mapped).not.toEqual(none);
      expect(afresh(NO_LAND_CLASS)).toEqual(none);
      expect(heights(land)).toEqual(mapped);
    });

    // The control on the ones above.
    it('is kept, and no less of it, where that map reaches nowhere', () => {
      afresh(NO_LAND_CLASS);
      built.length = 0;
      expect(heights(townRound(clear))).toEqual(none);
      expect(built).toHaveLength(0);
    });

    it('is not kept of a ride that had a map already', () => {
      const town = townRound({ minX: 0, maxX: 0, minZ: 0, maxZ: 0 });
      expect(afresh(town)).not.toEqual(none);
      expect(heights(townRound(clear))).toEqual(none);
    });

    it('is asked again of water, though no town levels it', () => {
      const lake: LandClassMask = { ...NO_LAND_CLASS, bytes: 1, classAt: () => 'water' };
      const wet = afresh(lake);
      expect(wet).not.toEqual(none);
      afresh(NO_LAND_CLASS);
      expect(heights(lake)).toEqual(wet);
    });
  });
});
