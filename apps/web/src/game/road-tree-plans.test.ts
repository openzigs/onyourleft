// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment node

/**
 * #4932: a ride's scenery planned with the road searched by its tree
 * (`road-grid.ts` §`nearestInRoadSquare`) is the one planned with the road's
 * cells listed and walked, as every search of it was before: building by
 * building to the last triangle, and plant by plant.
 *
 * The cells' search is written out here and stood in for the tree's, under
 * the real planners.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { altitudeMetres, routeProfile, type RouteProfile } from '@onyourleft/domain';
import { NO_BUILDING_FIELDS, type BuildingFeature } from '@onyourleft/map-features';

import { composedInView } from './composed/composed-scenery';
import { fixtureComposition, fixtureLamps, fixtureRow } from './composed/fixture-testing';
import { footwayGround } from './footway-surfaces';
import { rideScenerySteps, type RideScenery } from './late-scenery';
import type * as RoadGrid from './road-grid';
import { circuitRoute, hairpinRoute, northRoute, outAndBackRoute } from './route-fixtures-testing';
import { scatterSeed } from './scatter';
import { finished } from './steps';
import { corridorOrigin } from './terrain';
import type { WorldCorridor } from './world-data/corridor';

/** The road's tree, as the product asks it; its cells instead; or its tree with no square to stop at. */
type Search = 'tree' | 'cells' | 'whole road';

const search = vi.hoisted(() => ({ by: 'tree', asked: 0 }));

vi.mock('./road-grid', async (importOriginal) => {
  const actual = await importOriginal<typeof RoadGrid>();
  const roads = new WeakMap<object, Parameters<typeof actual.drawnRoadPoints>>();
  const squares = new WeakMap<object, Parameters<typeof actual.roadSquareNear>>();
  /** The answer from the cells: {@link actual.nearestOnRoadSegments} of a list, less a stretch of it. */
  const byCells = (
    [profile, origin, atX, atZ, reach]: Parameters<typeof actual.roadSquareNear>,
    x: number,
    z: number,
    into: RoadGrid.BesideTheRoad,
    but?: RoadGrid.RoadStretch,
  ): boolean => {
    const list: number[] = [];
    const road = actual.roadSegmentsNear(profile, origin, atX, atZ, reach, list);
    const left = list.filter(
      (segment) =>
        but === undefined ||
        Math.abs(Math.min(road.total, (segment + 0.5) * road.step) - but.along) > but.by,
    );
    return actual.nearestOnRoadSegments(road, left, x, z, into);
  };
  return {
    ...actual,
    drawnRoadPoints: (...asked: Parameters<typeof actual.drawnRoadPoints>) => {
      const road = actual.drawnRoadPoints(...asked);
      roads.set(road, asked);
      return road;
    },
    roadSquareNear: (...asked: Parameters<typeof actual.roadSquareNear>) => {
      const square = actual.roadSquareNear(...asked);
      squares.set(square, asked);
      return square;
    },
    nearestInRoadSquare: (...asked: Parameters<typeof actual.nearestInRoadSquare>) => {
      const [square, x, z, into, but] = asked;
      search.asked += 1;
      if (search.by === 'tree') return actual.nearestInRoadSquare(...asked);
      const from = squares.get(square);
      if (from === undefined) throw new Error('a square nobody asked for');
      if (search.by === 'cells') return byCells(from, x, z, into, but);
      const [profile, origin] = from;
      return actual.nearestInRoadSquare(
        actual.roadSquareNear(profile, origin, x, z, 5_000),
        x,
        z,
        into,
        but,
      );
    },
    nearestOnWholeRoad: (...asked: Parameters<typeof actual.nearestOnWholeRoad>) => {
      const [road, x, z, reach, into] = asked;
      if (search.by !== 'cells') return actual.nearestOnWholeRoad(...asked);
      const [profile, origin] = roads.get(road) ?? [];
      if (profile === undefined || origin === undefined) throw new Error('a road nobody drew');
      const found = { along: 0, lateral: 0, distance: 0 };
      if (!byCells([profile, origin, x, z, reach], x, z, found) || found.distance >= reach) {
        return false;
      }
      Object.assign(into, found);
      return true;
    },
  };
});

const TALL = [4, 6, 9, 14, 22, 48, null] as const;

/** A box of a building, `turn` radians round, with a wing on every third. */
function building(x: number, z: number, index: number): BuildingFeature {
  const turn = index * 0.7;
  const half = 4 + (index % 5) * 2;
  const deep = 4 + (index % 3) * 3;
  const corners =
    index % 3 === 0
      ? [-half, -deep, half, -deep, half, deep, 0, deep, 0, deep + 6, -half, deep + 6]
      : [-half, -deep, half, -deep, half, deep, -half, deep];
  const ring = new Float32Array(corners.length);
  for (let at = 0; at < corners.length; at += 2) {
    const east = corners[at] as number;
    const north = corners[at + 1] as number;
    ring[at] = x + east * Math.cos(turn) - north * Math.sin(turn);
    ring[at + 1] = z + east * Math.sin(turn) + north * Math.cos(turn);
  }
  return {
    ...NO_BUILDING_FIELDS,
    kind: 'building',
    rings: [ring],
    heightMetres: TALL[index % TALL.length] ?? null,
    minHeightMetres: null,
  };
}

const box = (minX: number, minZ: number, maxX: number, maxZ: number): Float32Array =>
  new Float32Array([minX, minZ, maxX, minZ, maxX, maxZ, minX, maxZ]);

/** A town over a square of ground 1 200 m a side about `(middleX, middleZ)`: a park its first third, then streets, houses and a lake. */
function town(profile: RouteProfile, middleX: number, middleZ: number): WorldCorridor {
  const buildings: BuildingFeature[] = [];
  const streets: WorldCorridor['streets'][number][] = [];
  const paths: WorldCorridor['paths'][number][] = [];
  const [west, south] = [middleX - 600, middleZ - 600];
  for (let row = 0; row < 24; row += 1) {
    for (let column = 0; column < 24; column += 1) {
      const index = row * 24 + column;
      if (row < 8) continue;
      buildings.push(
        building(
          west + 25 + column * 50 + (index % 7) * 2,
          south + 25 + row * 50 - (index % 4) * 3,
          index,
        ),
      );
    }
    const z = south + row * 50;
    if (row % 2 === 0) {
      streets.push({
        kind: 'minor_road',
        kindDetail: row % 4 === 0 ? 'residential' : 'tertiary',
        grade: 'ground',
        line: new Float32Array([west, z, west + 600, z + 3, west + 1_200, z]),
      });
    }
    paths.push({
      kind: 'path',
      kindDetail: 'sidewalk',
      line: new Float32Array([west, z + 6, west + 700, z + 9, west + 1_200, z + 6]),
    });
  }
  return {
    routeId: 'town',
    origin: corridorOrigin(profile),
    covered: () => true,
    coveredBoxes: [
      { minX: west - 200, maxX: west + 1_400, minZ: south - 200, maxZ: south + 1_400 },
    ],
    landUse: [
      { layer: 'landuse', kind: 'park', rings: [box(west, south, west + 1_200, south + 400)] },
      {
        layer: 'landuse',
        kind: 'residential',
        rings: [box(west, south + 400, west + 700, south + 1_200)],
      },
      {
        layer: 'landuse',
        kind: 'commercial',
        rings: [box(west + 700, south + 400, west + 1_200, south + 1_200)],
      },
      {
        layer: 'water',
        kind: 'lake',
        rings: [box(west + 305, south + 600, west + 420, south + 820)],
      },
    ] as WorldCorridor['landUse'],
    buildings,
    streets,
    paths,
  };
}

/** Where `a` and `b` first differ, functions aside, and how many values were compared to say so. */
function compared(a: unknown, b: unknown): { readonly differs: string | undefined; count: number } {
  let count = 0;
  const differsAt = (one: unknown, other: unknown, at: string): string | undefined => {
    if (typeof one === 'function' && typeof other === 'function') return undefined;
    if (typeof one !== 'object' || one === null || typeof other !== 'object' || other === null) {
      count += 1;
      return Object.is(one, other) ? undefined : at;
    }
    if (one instanceof Map && other instanceof Map) return differsAt([...one], [...other], at);
    if (ArrayBuffer.isView(one) && ArrayBuffer.isView(other)) {
      const [values, others] = [one, other] as unknown as [Float32Array, Float32Array];
      if (values.length !== others.length) return `${at}.length`;
      count += values.length;
      for (let index = 0; index < values.length; index += 1) {
        if (!Object.is(values[index], others[index])) return `${at}[${String(index)}]`;
      }
      return undefined;
    }
    const names = Object.keys(one);
    if (names.length !== Object.keys(other).length) return `${at}'s own names`;
    for (const name of names) {
      const [here, there] = [one, other].map((each) => (each as Record<string, unknown>)[name]);
      const found = differsAt(here, there, `${at}.${name}`);
      if (found !== undefined) return found;
    }
    return undefined;
  };
  return { differs: differsAt(a, b, ''), count };
}

const COMPOSITION = fixtureComposition({
  lengthMetres: 1_800,
  covers: [[0, 1_800]],
  plants: [
    fixtureRow({ to: 1_800, every: 9, near: 4, far: 18 }),
    fixtureRow({ name: 'close', to: 1_800, every: 6, near: 3, far: 24 }),
  ],
  furniture: [fixtureLamps({ to: 1_800 })],
});

interface Planned {
  readonly scenery: RideScenery;
  readonly plants: unknown;
}

function planned(route: () => RouteProfile, x: number, z: number, by: Search): Planned {
  search.by = by;
  // Made afresh, as every cache of a plan's own is kept against the route or the corridor.
  const profile = route();
  const corridor = town(profile, x, z);
  const composition = { ...COMPOSITION, length: profile.totalDistance };
  const choice = { facadeKit: true, streetNames: true, composition };
  const scenery = finished(rideScenerySteps(corridor, profile, choice));
  const origin = corridorOrigin(profile);
  const seed = scatterSeed(profile);
  const { land, buildings } = scenery;
  const footways = footwayGround(corridor, profile, origin, seed, land);
  const ground = { profile, origin, seed, land, footways, buildings };
  const plants: unknown[] = [];
  for (let rider = 0; rider < profile.totalDistance; rider += 100) {
    plants.push(composedInView(composition, ground, rider, rider, rider + 400));
  }
  return { scenery, plants };
}

beforeEach(() => {
  search.asked = 0;
});

describe('a ride planned from the road’s tree — #4932', () => {
  it.each([
    ['a loop through a town', () => circuitRoute(280), -280, 0],
    ['a road that comes back beside itself', () => hairpinRoute(60), 60, 500],
    ['a straight road', () => northRoute(1_600, (along) => 10 + along / 80), 0, 800],
    ['a road ridden out and back', () => outAndBackRoute({ offset: 6 }), 0, 800],
  ] as const)(
    'is the one planned from its cells, on %s: every building and every plant',
    (_, route, x, z) => {
      const tree = planned(route, x, z, 'tree');
      expect(search.asked).toBeGreaterThan(2_000);
      const cells = planned(route, x, z, 'cells');
      expect(tree.scenery.buildings.plans.length).toBeGreaterThan(250);
      const buildings = compared(tree.scenery.buildings, cells.scenery.buildings);
      expect(buildings.differs).toBeUndefined();
      expect(buildings.count).toBeGreaterThan(300_000);
      const plants = compared(tree.plants, cells.plants);
      expect(plants.differs).toBeUndefined();
      expect(plants.count).toBeGreaterThan(200);
      expect(compared(tree.scenery.town, cells.scenery.town).differs).toBeUndefined();
      expect(compared(tree.scenery.streetNames, cells.scenery.streetNames).differs).toBeUndefined();
    },
  );

  it.each([
    ['a loop through a town', () => circuitRoute(280), -280, 0],
    ['a road ridden out and back', () => outAndBackRoute({ offset: 6 }), 0, 800],
  ] as const)(
    'misses no road its squares leave out, on %s: every building is the one planned from all of it',
    (_, route, x, z) => {
      const tree = planned(route, x, z, 'tree');
      const whole = planned(route, x, z, 'whole road');
      const buildings = compared(tree.scenery.buildings, whole.scenery.buildings);
      expect(buildings.differs).toBeUndefined();
      expect(buildings.count).toBeGreaterThan(300_000);
    },
  );

  it('reads the ground of the other pass, where a road is ridden back higher than it was ridden out', () => {
    // 1 in 50 the whole way: the way back is 30 m over the way out at the start, and level with it at the turn.
    const climbing = (route: RouteProfile): RouteProfile =>
      routeProfile(
        route.positions.map((position, index) => ({
          position,
          elevation: altitudeMetres(10 + index / 5),
        })),
      );
    const houses = (route: RouteProfile): number => {
      const { plans } = planned(() => route, 0, 700, 'tree').scenery.buildings;
      return plans.filter(({ centroid }) => centroid.z < 800 && Math.abs(centroid.x) < 60).length;
    };
    expect(houses(climbing(outAndBackRoute({ oneWay: true })))).toBeGreaterThan(5);
    // No house stands on ground that is metres apart as the rider goes out and comes back.
    expect(houses(climbing(outAndBackRoute()))).toBe(0);
  });
});
