// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #4870: a tall building stands on ground that falls further under it than a
 * house's may, as a ride's own planner draws it. Every building here is made
 * up, beside a fixture's road.
 */

import type { RouteProfile } from '@onyourleft/domain';
import type { BuildingFeature } from '@onyourleft/map-features';
import { describe, expect, it } from 'vitest';

import { FOUNDATION_METRES, PLINTH_TOP_METRES } from './buildings';
import {
  FACADE_OFFSET,
  FOOTPRINT_VERTEX_FLOATS,
  footprintPlans,
  type FootprintPlan,
  type FootprintRole,
} from './footprint-buildings';
import {
  besideRoad,
  buildingBeside,
  footprintFixture,
  planFingerprint,
  rectangleBeside,
} from './footprint-fixtures-testing';
import { landClassMask, type LandClassMask } from './land-class';
import { FAR_ROLES, mappedBuildingsOf } from './mapped-buildings';
import { terrainHeightAt } from './landform';
import { REALISTIC_SKYLINE_TRIANGLES } from './realistic-budget';
import { nearestOnRoadSegments, roadSegmentsNear, type BesideTheRoad } from './road-grid';
import { northRoute } from './route-fixtures-testing';
import { scatterSeed } from './scatter';
import { SkylineShapes } from './skyline';
import { corridorOrigin, type CorridorOrigin } from './terrain';

const fixture = footprintFixture();
const { profile, origin } = fixture;
const land = landClassMask(fixture.corridor);

// Halfway up the fixture's 8 % climb.
const ON_THE_CLIMB = [2_000, 30] as const;

/** A building, or a part of one from `from` up, centred at `along` and `lateral`. */
function block(
  [along, lateral]: readonly [number, number],
  [long, deep]: readonly [number, number],
  height: number | null,
  from?: number,
): BuildingFeature {
  return buildingBeside(
    profile,
    origin,
    [rectangleBeside(along, lateral, long, deep)],
    height,
    from === undefined ? undefined : { minHeightMetres: from },
  );
}

const planned = (...buildings: readonly BuildingFeature[]): ReturnType<typeof footprintPlans> =>
  footprintPlans({ ...fixture.corridor, buildings }, land, profile, origin);
const only = (...buildings: readonly BuildingFeature[]): FootprintPlan => {
  const { plans, verdicts } = planned(...buildings);
  expect(verdicts).toMatchObject({ kept: 1 });
  return plans[0] as FootprintPlan;
};

/** The drawn ground under `(x, z)`, by the stretch of road it is nearest. */
function groundOf(
  route: RouteProfile,
  from: CorridorOrigin,
  mask: LandClassMask,
  x: number,
  z: number,
): number {
  const segments: number[] = [];
  const road = roadSegmentsNear(route, from, x, z, 600, segments);
  const beside: BesideTheRoad = { along: 0, lateral: 0, distance: 0 };
  if (!nearestOnRoadSegments(road, segments, x, z, beside)) throw new Error('no road near');
  return terrainHeightAt(route, from, scatterSeed(route), beside.along, beside.lateral, mask);
}
const groundAt = (x: number, z: number): number => groundOf(profile, origin, land, x, z);

/** Every point a metre apart along a plan's outline. */
function* outlineOf({ footprint }: FootprintPlan): Generator<readonly [number, number]> {
  for (let to = 0, from = footprint.length - 2; to < footprint.length; from = to, to += 2) {
    const [ax, az] = footprint.subarray(from, from + 2) as unknown as [number, number];
    const [bx, bz] = footprint.subarray(to, to + 2) as unknown as [number, number];
    const steps = Math.ceil(Math.hypot(bx - ax, bz - az));
    for (let step = 0; step < steps; step += 1) {
      yield [ax + ((bx - ax) * step) / steps, az + ((bz - az) * step) / steps];
    }
  }
}

/** The ground under a plan's corners and its middle, which is where a plan reads it. */
function groundUnder({ footprint, centroid }: FootprintPlan): number[] {
  const corners = Array.from({ length: footprint.length / 2 }, (_, corner) =>
    groundAt(footprint[corner * 2] as number, footprint[corner * 2 + 1] as number),
  );
  return [...corners, groundAt(centroid.x, centroid.z)];
}

interface Wall {
  /** Its lowest and highest, and the storeys the facade counts there, off what the GPU is handed. */
  readonly foot: number;
  readonly head: number;
  readonly from: number;
  readonly to: number;
  /** The storeys its windows stop at, and the bay its door has. */
  readonly eaves: number;
  readonly door: number;
}

/** The walls a role is drawn as, a quad each. */
function wallsOf(plan: FootprintPlan, role: FootprintRole = 'wall'): Wall[] {
  const floats = plan.triangles[role];
  const quad = FOOTPRINT_VERTEX_FLOATS * 6;
  return Array.from({ length: floats.length / quad }, (_, index) => {
    const at = floats.slice(index * quad, (index + 1) * quad);
    const each = (offset: number): number[] =>
      Array.from({ length: 6 }, (_, v) => at[v * FOOTPRINT_VERTEX_FLOATS + offset] as number);
    return {
      foot: Math.min(...each(1)),
      head: Math.max(...each(1)),
      from: Math.min(...each(FACADE_OFFSET + 1)),
      to: Math.max(...each(FACADE_OFFSET + 1)),
      eaves: Math.max(...each(FACADE_OFFSET + 2)),
      door: Math.max(...each(FACADE_OFFSET + 3)),
    };
  });
}

/** More ground under it than a house's 2.5 m, and less than a tenth of its height. */
const TOWER_METRES = 200;
const tower = only(block(ON_THE_CLIMB, [110, 24], TOWER_METRES));

describe('how far the ground may fall under a building — #4870', () => {
  /** The most the ground varies by at a building's corners and its middle, metres. */
  const rangeOf = ([along, lateral]: readonly [number, number], long: number, deep: number) => {
    const heights = [[along, lateral] as const, ...rectangleBeside(along, lateral, long, deep)].map(
      (at) => groundAt(...besideRoad(profile, origin, ...at)),
    );
    return Math.max(...heights) - Math.min(...heights);
  };
  const verdictOf = (at: readonly [number, number], long: number, height: number | null) => {
    const { verdicts } = planned(block(at, [long, 12], height));
    return verdicts.kept === 1 ? 'kept' : verdicts['too-steep'] === 1 ? 'too-steep' : 'other';
  };

  it('is a tenth of a tall one’s height', () => {
    const seen = new Set<string>();
    for (const lateral of [30, 60, 90]) {
      for (const long of [34, 46, 58, 70]) {
        const range = rangeOf([2_000, lateral], long, 12);
        expect(range).toBeGreaterThan(2.5);
        for (const [share, verdict] of [
          [0.98, 'too-steep'],
          [1.02, 'kept'],
        ] as const) {
          const height = range * 10 * share;
          expect(verdictOf([2_000, lateral], long, height), `${String(range)} m`).toBe(verdict);
          seen.add(verdict);
        }
      }
    }
    expect(seen.size).toBe(2);
  });

  it('is 2.5 m for every building of 25 m and less, as it was', () => {
    const seen = { kept: 0, 'too-steep': 0, other: 0 };
    for (let long = 10; long <= 60; long += 2) {
      const expected = rangeOf(ON_THE_CLIMB, long, 12) <= 2.5 ? 'kept' : 'too-steep';
      for (const height of [null, 6, 20, 25]) {
        const verdict = verdictOf(ON_THE_CLIMB, long, height);
        expect(verdict, `${String(long)} m long, ${String(height)} m high`).toBe(expected);
        seen[verdict] += 1;
      }
    }
    expect(seen.kept).toBeGreaterThan(10);
    expect(seen['too-steep']).toBeGreaterThan(10);
  });

  it('goes by the mapped storeys where the map gives no height', () => {
    const storeyed = { ...block(ON_THE_CLIMB, [50, 24], null), levels: 30 };
    expect(planned(storeyed).verdicts.kept).toBe(1);
    expect(planned({ ...storeyed, levels: 10 }).verdicts['too-steep']).toBe(1);
  });

  it('is a house’s for a church, whose height is its spire’s', () => {
    const church = { ...block(ON_THE_CLIMB, [50, 24], 90), buildingType: 'cathedral' as const };
    expect(planned(church).verdicts['too-steep']).toBe(1);
  });
});

describe('a tower on a slope — #4870', () => {
  it('has its walls down in the ground all the way round, and no plinth', () => {
    expect(tower.triangles.plinth).toHaveLength(0);
    const walls = wallsOf(tower);
    expect(walls).toHaveLength(4);
    for (const { foot, head } of walls) {
      expect(foot).toBeCloseTo(tower.base, 3);
      expect(head).toBeCloseTo(tower.eaves, 3);
    }
    let lowest = Number.POSITIVE_INFINITY;
    for (const [x, z] of outlineOf(tower)) lowest = Math.min(lowest, groundAt(x, z));
    expect(tower.base).toBeLessThanOrEqual(lowest - FOUNDATION_METRES + 0.05);
  });

  it('has its foot under a dip between its corners and its middle', () => {
    // A road down 8 % to 2,000 m and up again, and a building across the bottom of it.
    const valley = northRoute(3_000, (along) => 40 + Math.abs(along - 2_000) * 0.08);
    const at = corridorOrigin(valley);
    const across = buildingBeside(valley, at, [rectangleBeside(2_020, 24, 90, 12)], 200);
    const { plans, verdicts } = footprintPlans(
      { ...fixture.corridor, origin: at, buildings: [across] },
      land,
      valley,
      at,
    );
    expect(verdicts).toMatchObject({ kept: 1 });
    const { base } = plans[0] as FootprintPlan;
    const lowestOf = (points: Iterable<readonly [number, number]>): number =>
      Math.min(...Array.from(points, ([x, z]) => groundOf(valley, at, land, x, z)));
    const along = lowestOf(outlineOf(plans[0] as FootprintPlan));
    expect(base).toBeLessThan(along);
    // Control: its corners and its middle are all well over the lowest ground along it.
    const corners = [[2_020, 24] as const, ...rectangleBeside(2_020, 24, 90, 12)];
    const there = lowestOf(corners.map((corner) => besideRoad(valley, at, ...corner)));
    expect(there - along).toBeGreaterThan(FOUNDATION_METRES);
  });

  it('is as tall as the map says over the ground before its door', () => {
    const [x, z] = besideRoad(profile, origin, 2_000, 30 - 12);
    expect(tower.eaves - TOWER_METRES).toBeCloseTo(groundAt(x, z) + PLINTH_TOP_METRES, 1);
  });

  it('has windows on each whole storey over the ground on its downhill side', () => {
    const [front, ...others] = wallsOf(tower).sort((a, b) => b.door - a.door);
    const floor = tower.eaves - TOWER_METRES;
    const storey =
      ((front?.head ?? 0) - (front?.foot ?? 0)) / ((front?.to ?? 0) - (front?.from ?? 0));
    // The door's wall counts from the ground floor.
    expect((front?.foot ?? 0) - (front?.from ?? 0) * storey).toBeCloseTo(floor, 3);
    let lowest = Number.POSITIVE_INFINITY;
    for (const [x, z] of outlineOf(tower)) lowest = Math.min(lowest, groundAt(x, z));
    expect(others).toHaveLength(3);
    for (const wall of others) {
      const first = wall.foot - wall.from * storey;
      // Whole storeys down from it, as many as there is ground for.
      expect((floor - first) / storey).toBeCloseTo(Math.round((floor - first) / storey), 3);
      expect(floor - first).toBeGreaterThan(storey - 1e-3);
      expect(first).toBeGreaterThanOrEqual(lowest - 1e-3);
      expect(first).toBeLessThan(lowest + storey);
      // And up to the same eaves.
      const { eaves = 0, from = 0, foot = 0 } = front ?? {};
      expect(wall.foot + (wall.eaves - wall.from) * storey).toBeCloseTo(
        foot + (eaves - from) * storey,
        3,
      );
    }
  });

  it('keeps the crown the map draws on it, with no gap between', () => {
    const shaft = { ...block(ON_THE_CLIMB, [50, 24], 90), kind: 'building_part' as const };
    // At the downhill end, the crown's own ground is lowest; at the uphill end, highest.
    for (const along of [1_980, 2_000, 2_020]) {
      const { plans, verdicts } = planned(shaft, block([along, 30], [8, 8], 98, 90));
      expect(verdicts, String(along)).toMatchObject({ kept: 2, 'in-the-air': 0 });
      const [stood, crown] = plans as [FootprintPlan, FootprintPlan];
      expect(crown.on, String(along)).toBe(stood.own);
      expect(crown.base, String(along)).toBeLessThanOrEqual(stood.eaves + 1e-3);
      expect(crown.eaves - stood.eaves, String(along)).toBeGreaterThan(8 - 1);
    }
  });

  it('leaves a crown on a gentle slope counted from its own ground, as a house’s is (#4881)', () => {
    const shaft = { ...block(ON_THE_CLIMB, [12, 10], 90), kind: 'building_part' as const };
    for (const along of [1_997, 2_003]) {
      const { plans, verdicts } = planned(shaft, block([along, 30], [6, 6], 98, 90));
      expect(verdicts, String(along)).toMatchObject({ kept: 2 });
      const [stood, crown] = plans as [FootprintPlan, FootprintPlan];
      const under = groundUnder(stood);
      expect(Math.max(...under) - Math.min(...under)).toBeGreaterThan(1);
      expect(Math.max(...under) - Math.min(...under)).toBeLessThan(2);
      expect(crown.on, String(along)).toBe(stood.own);
      const own = Math.min(...groundUnder(crown));
      expect(crown.base, String(along)).toBeCloseTo(own + 90, 2);
      // Control: the shaft's floor is further off than that.
      expect(Math.abs(stood.eaves - PLINTH_TOP_METRES - crown.base)).toBeGreaterThan(0.2);
    }
  });

  it('counts a part on a slope from the floor of the shaft it is on, though that is on none (#4881)', () => {
    const shaft = { ...block(ON_THE_CLIMB, [12, 10], 90), kind: 'building_part' as const };
    // Wider than its shaft, and 4 m of ground under it.
    const { plans, verdicts } = planned(shaft, block(ON_THE_CLIMB, [40, 12], 98, 90));
    expect(verdicts).toMatchObject({ kept: 2, 'in-the-air': 0 });
    const [stood, top] = plans as [FootprintPlan, FootprintPlan];
    expect(stood.triangles.plinth.length, 'on no slope').toBeGreaterThan(0);
    expect(top.on).toBe(stood.own);
    expect(top.base).toBeCloseTo(stood.eaves - PLINTH_TOP_METRES, 3);
    expect(top.base - 90 - Math.min(...groundUnder(top)), 'control').toBeGreaterThan(1);
  });

  it('is drawn whole beside a lower one, which the distance may not draw', () => {
    // Wall to wall along the road.
    const beside = block([2_000 - 29, 30], [8, 12], 24);
    const { plans, verdicts } = planned(block(ON_THE_CLIMB, [50, 24], 90), beside);
    expect(verdicts).toMatchObject({ kept: 2 });
    const [tall, low] = plans as [FootprintPlan, FootprintPlan];
    expect(wallsOf(tall).map(({ foot }) => foot.toFixed(3))).toEqual(
      Array.from({ length: 4 }, () => tall.base.toFixed(3)),
    );
    // And the lower one is as it is with no tower there.
    expect(planFingerprint([low])).toBe(planFingerprint([only(beside)]));
  });

  it('has its ground read a bounded number of times, however long the map draws it', () => {
    let reads = 0;
    const counting = new Proxy(land, {
      get(mask, key) {
        if (key === 'levellingBytes') reads += 1;
        return Reflect.get(mask, key, mask) as unknown;
      },
    });
    const readsOf = (long: number): number => {
      reads = 0;
      const buildings = [block([2_250, 300], [long, 12], 1_000)];
      const { verdicts } = footprintPlans(
        { ...fixture.corridor, buildings },
        counting,
        profile,
        origin,
      );
      expect(verdicts.kept).toBe(1);
      return reads;
    };
    const short = readsOf(500);
    expect(short).toBeGreaterThan(100);
    expect(readsOf(1_100)).toBeLessThan(short * 1.2);
  });
});

describe('a tower on a slope, further off — #4870', () => {
  it('reaches as far down as near to', () => {
    const lowest = (roles: readonly FootprintRole[]): number =>
      Math.min(...roles.flatMap((role) => wallsOf(tower, role).map(({ foot }) => foot)));
    expect(lowest(FAR_ROLES)).toBeCloseTo(tower.base, 3);
  });

  it('is the same walls and windows on the skyline', () => {
    const shapes = new SkylineShapes(() => [1, 1, 1]);
    const [x, z] = besideRoad(profile, origin, 1_600, 0);
    shapes.choose(mappedBuildingsOf([tower]), new Set(), x, z, REALISTIC_SKYLINE_TRIANGLES);
    const wall = tower.triangles.wall;
    const vertices = wall.length / FOOTPRINT_VERTEX_FLOATS;
    expect(shapes.vertices).toBeGreaterThan(vertices);
    for (let v = 0; v < vertices; v += 1) {
      const from = v * FOOTPRINT_VERTEX_FLOATS;
      expect(shapes.position[v * 3 + 1]).toBeCloseTo(wall[from + 1] as number, 3);
      expect(shapes.windows[v * 3 + 1]).toBeCloseTo(wall[from + FACADE_OFFSET + 1] as number, 3);
      expect(shapes.windows[v * 3 + 2]).toBeCloseTo(wall[from + FACADE_OFFSET + 2] as number, 3);
    }
  });
});
