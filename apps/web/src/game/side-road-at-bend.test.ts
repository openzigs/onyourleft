// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A side road on the outside of a bend meets the road — #4592. On the owner's
 * ride a side road ahead, where the route bent away from it, was drawn as a
 * straight strip that stopped short of the route's road, grass between its
 * end and the bend.
 *
 * The street there is the route's own street carried straight on where the
 * route turns off it. Where it leaves the route (the last point within
 * `cross-streets.ts` §`JUNCTION_TOLERANCE_METRES` of the drawn road) the road
 * has turned only part of its way, so against the road's heading THERE the
 * street leaves at under §`JUNCTION_MIN_ANGLE_DEGREES`: a fork, no junction,
 * no stub, and `nearby-streets.ts` drew it as a street that never touches the
 * route, kept off the main road's verge by its own half-width.
 *
 * Read back through `sceneFrame` and each side road's own drawn triangles,
 * which is what the rider sees.
 */

import { describe, expect, it } from 'vitest';

import { distanceOnRoute, elevationAt, metres, type RouteProfile } from '@onyourleft/domain';
import {
  NO_BUILDING_FIELDS,
  type BuildingFeature,
  type RailFeature,
  type StreetFeature,
} from '@onyourleft/map-features';

import {
  BEND_ARM_LEAST_DEGREES,
  levelCrossings,
  mappedJunctions,
  mappedTracks,
  SERVICE_FOOTPRINT_MARGIN_METRES,
  SIDE_ROAD_WIDTHS,
  type Junction,
  type SideRoad,
} from './cross-streets';
import { ROAD_CLEARANCE_METRES } from './landform';
import { NEARBY_STREET_HANDOVER_METRES } from './nearby-streets';
import { distanceToDrawnRoad, nearestOnDrawnRoad } from './road-grid';
import { northRoute, sampledCornerRoute } from './route-fixtures-testing';
import { scatterSeed } from './scatter';
import { sceneFrame } from './scene';
import { atStartLine } from './simulation';
import { streetsAt, type PavementMesh } from './streets';
import { corridorOrigin, drawnRoadFrame, ROAD_WIDTH_METRES } from './terrain';
import type { WorldCorridor } from './world-data/corridor';

/** Where every `sampledCornerRoute` starts to bend, in metres along it. */
const BEND_STARTS = 1_500;

/** Half the main carriageway, in metres. */
const ROAD_HALF = ROAD_WIDTH_METRES / 2;

function corridorOf(
  profile: RouteProfile,
  streets: readonly StreetFeature[],
  buildings: readonly BuildingFeature[] = [],
): WorldCorridor {
  return {
    routeId: 'side-road-at-bend-fixture',
    origin: corridorOrigin(profile),
    covered: () => true,
    coveredBoxes: [],
    landUse: [],
    buildings,
    paths: [],
    streets,
  };
}

/** The road's frame at `along`, with its forward direction. */
function frameAt(profile: RouteProfile, along: number) {
  const here = drawnRoadFrame(profile, corridorOrigin(profile), along);
  if (here === undefined) throw new Error(`no road at ${String(along)}`);
  return { ...here, forwardX: here.normalZ, forwardZ: -here.normalX };
}

/** A straight street from `(x, z)` along `(dx, dz)` for `length` metres. */
function street(
  x: number,
  z: number,
  dx: number,
  dz: number,
  length: number,
  kindDetail = 'residential',
): StreetFeature {
  return {
    kind: 'minor_road',
    kindDetail,
    grade: 'ground',
    line: Float32Array.from([x, z, x + dx * length, z + dz * length]),
  };
}

/**
 * The route's own street, mapped along the leg before the bend from 100 m
 * before it, and carried straight on past where the route bends off it, for
 * 300 m — `offset` metres to the outside of the bend (the left of a right-hand
 * bend), 0 for the street the route rides.
 */
function straightOn(profile: RouteProfile, offset = 0, kindDetail = 'residential'): StreetFeature {
  const here = frameAt(profile, BEND_STARTS - 100);
  return street(
    here.x - here.normalX * offset,
    here.z - here.normalZ * offset,
    here.forwardX,
    here.forwardZ,
    300,
    kindDetail,
  );
}

/**
 * The leg after the bend's own street, mapped from 100 m along that leg back
 * past where the route joins it, for 300 m: the same side road met from the
 * other end, leaning back from the rider where it leaves.
 */
function straightBack(profile: RouteProfile, degrees: number, radius: number): StreetFeature {
  const here = frameAt(profile, BEND_STARTS + (radius * degrees * Math.PI) / 180 + 100);
  return street(here.x, here.z, -here.forwardX, -here.forwardZ, 300);
}

/** A 12 m square house centred at `(cx, cz)`, its sides along and across the heading `dx, dz`. */
function houseAt(cx: number, cz: number, dx: number, dz: number): BuildingFeature {
  return {
    kind: 'building',
    heightMetres: 6,
    minHeightMetres: null,
    ...NO_BUILDING_FIELDS,
    rings: [
      Float32Array.from(
        [
          [-6, -6],
          [6, -6],
          [6, 6],
          [-6, 6],
        ].flatMap(([along, across]) => [
          cx + dx * (along as number) + dz * (across as number),
          cz + dz * (along as number) - dx * (across as number),
        ]),
      ),
    ],
  };
}

/**
 * {@link straightOn}'s street, `offset` metres outside the bend, turned
 * `turn` degrees further to the outside `kink` metres past where it leaves
 * the route (its first point more than 8 m off the road), on for 100 m: a
 * street that is not straight where it leaves. Its turned leg's start and
 * heading are handed back with it.
 */
function kinkedOn(
  profile: RouteProfile,
  offset: number,
  kink: number,
  turn: number,
  kindDetail: string,
): { line: StreetFeature; kx: number; kz: number; dx: number; dz: number } {
  const origin = corridorOrigin(profile);
  const here = frameAt(profile, BEND_STARTS - 100);
  const x = here.x - here.normalX * offset;
  const z = here.z - here.normalZ * offset;
  let leaves = 20;
  while (
    leaves < 300 &&
    distanceToDrawnRoad(
      profile,
      origin,
      x + here.forwardX * leaves,
      z + here.forwardZ * leaves,
      50,
    ) <= 8
  ) {
    leaves += 0.5;
  }
  const kx = x + here.forwardX * (leaves + kink);
  const kz = z + here.forwardZ * (leaves + kink);
  const radians = (turn * Math.PI) / 180;
  const dx = here.forwardX * Math.cos(radians) - here.normalX * Math.sin(radians);
  const dz = here.forwardZ * Math.cos(radians) - here.normalZ * Math.sin(radians);
  return {
    line: {
      kind: 'minor_road',
      kindDetail,
      grade: 'ground',
      line: Float32Array.from([x, z, kx, kz, kx + dx * 100, kz + dz * 100]),
    },
    kx,
    kz,
    dx,
    dz,
  };
}

/** A street leaving the road's centreline at `along`, `angle` degrees from forward, on `side`. */
function fork(profile: RouteProfile, along: number, angle: number, side: 1 | -1): StreetFeature {
  const here = frameAt(profile, along);
  const radians = (angle * Math.PI) / 180;
  return street(
    here.x,
    here.z,
    here.forwardX * Math.cos(radians) + here.normalX * side * Math.sin(radians),
    here.forwardZ * Math.cos(radians) + here.normalZ * side * Math.sin(radians),
    150,
  );
}

function sideRoadsOf(
  profile: RouteProfile,
  corridor: WorldCorridor,
  rider = BEND_STARTS - 120,
): readonly SideRoad[] {
  const start = atStartLine(profile);
  return sceneFrame({
    profile,
    origin: corridorOrigin(profile),
    state: { ...start, ride: { ...start.ride, distance: metres(rider) } },
    worldCorridor: corridor,
  }).sideRoads;
}

function junctionsOf(profile: RouteProfile, corridor: WorldCorridor) {
  return mappedJunctions(corridor, profile, corridorOrigin(profile), scatterSeed(profile));
}

function toSegment(x: number, z: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax;
  const dz = bz - az;
  const span = dx * dx + dz * dz;
  const t = span > 0 ? Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / span)) : 0;
  return Math.hypot(x - ax - dx * t, z - az - dz * t);
}

/** How far `(x, z)` is in plan from the nearest drawn side road's triangles: 0 on one. */
function toTarmac(roads: readonly SideRoad[], x: number, z: number): number {
  let nearest = Number.POSITIVE_INFINITY;
  for (const road of roads) {
    const { positions, indices } = road.mesh;
    for (let at = 0; at + 2 < indices.length; at += 3) {
      const p: number[] = [];
      for (let corner = 0; corner < 3; corner += 1) {
        const vertex = indices[at + corner] as number;
        p.push(positions[vertex * 3] as number, positions[vertex * 3 + 2] as number);
      }
      const [ax, az, bx, bz, cx, cz] = p as [number, number, number, number, number, number];
      const d1 = (x - bx) * (az - bz) - (ax - bx) * (z - bz);
      const d2 = (x - cx) * (bz - cz) - (bx - cx) * (z - cz);
      const d3 = (x - ax) * (cz - az) - (cx - ax) * (z - az);
      if (!((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0))) return 0;
      nearest = Math.min(
        nearest,
        toSegment(x, z, ax, az, bx, bz),
        toSegment(x, z, bx, bz, cx, cz),
        toSegment(x, z, cx, cz, ax, az),
      );
    }
  }
  return nearest;
}

/** Points along a street's line every half metre: how far along it, and off the drawn road. */
function alongStreet(
  profile: RouteProfile,
  line: StreetFeature,
): { x: number; z: number; at: number; off: number }[] {
  const origin = corridorOrigin(profile);
  const out: { x: number; z: number; at: number; off: number }[] = [];
  const points = line.line;
  let travelled = 0;
  for (let index = 0; index + 3 < points.length; index += 2) {
    const ax = points[index] as number;
    const az = points[index + 1] as number;
    const bx = points[index + 2] as number;
    const bz = points[index + 3] as number;
    const length = Math.hypot(bx - ax, bz - az);
    for (let at = 0; at < length; at += 0.5) {
      const x = ax + ((bx - ax) * at) / length;
      const z = az + ((bz - az) * at) / length;
      out.push({ x, z, at: travelled + at, off: distanceToDrawnRoad(profile, origin, x, z, 400) });
    }
    travelled += length;
  }
  return out;
}

/** The first point of the street, past one on the carriageway, that is off it: its mouth. */
function mouthOf(points: readonly { off: number }[]): number {
  return points.findIndex((point, index) => {
    const previous = points[index - 1];
    return previous !== undefined && previous.off < ROAD_HALF && point.off >= ROAD_HALF;
  });
}

/**
 * Every drawn side road's highest vertex at each place in plan — so a skirt's
 * foot under it is not read — that is within `reach` of the drawn road.
 */
function surfaceNearRoad(
  profile: RouteProfile,
  roads: readonly SideRoad[],
  reach: number,
): { x: number; y: number; z: number; off: number; along: number }[] {
  const origin = corridorOrigin(profile);
  const highest = new Map<string, { x: number; y: number; z: number }>();
  for (const road of roads) {
    const p = road.mesh.positions;
    for (let at = 0; at < p.length; at += 3) {
      const x = p[at] as number;
      const y = p[at + 1] as number;
      const z = p[at + 2] as number;
      const key = `${x.toFixed(3)},${z.toFixed(3)}`;
      if (y > (highest.get(key)?.y ?? Number.NEGATIVE_INFINITY)) highest.set(key, { x, y, z });
    }
  }
  const out: { x: number; y: number; z: number; off: number; along: number }[] = [];
  for (const { x, y, z } of highest.values()) {
    const near = nearestOnDrawnRoad(profile, origin, x, z, reach);
    if (near !== undefined && near.distance <= reach) {
      out.push({ x, y, z, off: near.distance, along: near.along });
    }
  }
  return out;
}

/**
 * The side road the street draws meets the road: from where it leaves the
 * carriageway out to 100 m off the road every point of it is on drawn tarmac,
 * the drawn surface on the road's edge is at the road's own height, and its
 * nearby piece runs on from its stub, from the hand-over out.
 */
function expectMeetsTheRoad(profile: RouteProfile, line: StreetFeature, tolerance = 0.05): void {
  const corridor = corridorOf(profile, [line]);
  expect(junctionsOf(profile, corridor)).toHaveLength(1);
  const roads = sideRoadsOf(profile, corridor);
  const points = alongStreet(profile, line);
  const mouth = mouthOf(points);
  expect(mouth).toBeGreaterThan(0);
  const gaps = points
    .slice(mouth)
    .filter((point) => point.off <= 100)
    .map((point) => ({ ...point, gap: toTarmac(roads, point.x, point.z) }));
  expect(gaps.length).toBeGreaterThan(100);
  const worst = gaps.reduce((a, b) => (b.gap > a.gap ? b : a));
  expect(
    worst.gap,
    `at ${worst.at.toFixed(1)} m along, ${worst.off.toFixed(1)} m off`,
  ).toBeLessThan(tolerance);
  const origin = corridorOrigin(profile);
  const onEdge = surfaceNearRoad(profile, roads, ROAD_HALF + 0.25);
  expect(onEdge.length).toBeGreaterThanOrEqual(2);
  for (const { y, along } of onEdge) {
    const surface = elevationAt(profile, distanceOnRoute(profile, along)) - origin.elevation;
    expect(Math.abs(y - surface)).toBeLessThan(0.1);
  }
  const pieces = roads.filter((road) => road.junction.source === 'street');
  expect(pieces.length).toBeGreaterThan(0);
  for (const piece of pieces) {
    const p = piece.mesh.positions;
    for (let at = 0; at < p.length; at += 3) {
      expect(
        distanceToDrawnRoad(profile, origin, p[at] as number, p[at + 2] as number, 400),
      ).toBeGreaterThan(NEARBY_STREET_HANDOVER_METRES - SIDE_ROAD_WIDTHS.minor / 2 - 0.1);
    }
  }
}

/**
 * The bends a street is carried straight on past: a square one climbing to it
 * at 4 %, so the street leaves the road on a hillside, a gentler level one,
 * and two wider square ones, where the road has turned its 30° from the
 * street only 30 m (R 120) and 45 m (R 150) along from where the street
 * leaves it.
 */
const BENDS = [
  { degrees: 90, radius: 60, grade: 0.04 },
  { degrees: 60, radius: 80, grade: 0 },
  { degrees: 90, radius: 120, grade: 0 },
  { degrees: 90, radius: 150, grade: 0 },
] as const;

describe('a side road on the outside of a bend meets the road — #4592', () => {
  for (const { degrees, radius, grade } of BENDS) {
    it(`the street carried straight on past a ${String(degrees)}° bend of ${String(radius)} m is drawn from the road's edge, with no gap`, () => {
      const profile = sampledCornerRoute(degrees, 'right', radius, grade);
      expectMeetsTheRoad(profile, straightOn(profile));
    });
  }

  it('so is one that is not straight: turning further away, or back toward the road, past where it leaves', () => {
    // #4592's re-review: every street above is straight, so the heading the
    // rule reads and the one its arm is built on are the same vector.
    const profile = sampledCornerRoute(90, 'right', 60);
    for (const [kink, turn] of [
      [5, 20],
      [10, 45],
      [12, -10],
    ] as const) {
      // A junction is produced back along the street's heading over its first
      // 15 m, which a turn inside them bends: its mouth is then a few
      // centimetres off where the bent line crosses the road's edge, as for an
      // arm of 30° or more found the same way. 0.25 m, against a 5.5 m mouth.
      expectMeetsTheRoad(profile, kinkedOn(profile, 0, kink, turn, 'residential').line, 0.25);
    }
  });

  it('so is the leg after the bend’s street, carried back past where the route joins it', () => {
    // It leans back from the rider where it leaves: the road it points along is the leg before.
    const profile = sampledCornerRoute(90, 'right', 60);
    expectMeetsTheRoad(profile, straightBack(profile, 90, 60));
  });

  it('and so is a fork 20 m before a bend that turns away from it', () => {
    const profile = sampledCornerRoute(60, 'right', 60);
    expectMeetsTheRoad(profile, fork(profile, BEND_STARTS - 20, 25, -1));
  });

  it('a fork on the straight after a bend is still a fork: the road it points along does not bend', () => {
    const profile = sampledCornerRoute(60, 'right', 60);
    const end = BEND_STARTS + (60 * Math.PI) / 3;
    for (const after of [20, 40]) {
      for (const angle of [25, 28]) {
        for (const side of [1, -1] as const) {
          const corridor = corridorOf(profile, [fork(profile, end + after, angle, side)]);
          expect(
            junctionsOf(profile, corridor),
            `${String(angle)}° ${String(after)} m after, side ${String(side)}`,
          ).toEqual([]);
        }
      }
    }
  });

  it('a street that stops within 40 m of where it leaves the bend is not taken on its rule: how far it reaches cannot be read', () => {
    const profile = sampledCornerRoute(90, 'right', 60);
    const whole = straightOn(profile);
    const points = alongStreet(profile, whole);
    const leaves = points.findIndex((point, index) => index > mouthOf(points) && point.off > 8);
    const [ax, az, bx, bz] = whole.line as unknown as [number, number, number, number];
    const length = Math.hypot(bx - ax, bz - az);
    // Ending 30 m past where it leaves: long enough for an arm, short of the stub's full width.
    const ends = (points[leaves] as { at: number }).at + 30;
    const short = street(ax, az, (bx - ax) / length, (bz - az) / length, ends);
    expect(junctionsOf(profile, corridorOf(profile, [short]))).toEqual([]);
    expect(junctionsOf(profile, corridorOf(profile, [whole]))).toHaveLength(1);
  });

  it('a street mapped a few metres outside a tight bend is never drawn onto the carriageway, nor left with a gap', () => {
    // #4592's review: produced back to the centreline, a shallow arm's junction
    // was found up to 298 m before the bend and its stub drawn 2.7 m onto the road.
    for (const radius of [10, 15, 20, 30, 40]) {
      const profile = sampledCornerRoute(90, 'right', radius);
      for (const offset of [5, 6, 6.5, 7, 7.5, 7.9]) {
        const line = straightOn(profile, offset);
        const label = `R ${String(radius)}, ${String(offset)} m outside`;
        const roads = sideRoadsOf(profile, corridorOf(profile, [line]));
        const stubs = roads.filter((road) => road.junction.source === 'mapped');
        for (const { off } of surfaceNearRoad(profile, stubs, ROAD_HALF)) {
          expect(off, label).toBeGreaterThan(ROAD_HALF - 0.05);
        }
        // Wherever the street is 8 m off the road, out to 100 m, it is drawn.
        const undrawn = alongStreet(profile, line).filter(
          (point) => point.off >= 8 && point.off <= 100 && toTarmac(roads, point.x, point.z) > 0.05,
        );
        expect(undrawn.length, label).toBe(0);
      }
    }
  });

  it('a kinked driveway outside a tight bend, its walk stopped by a house, is built on the heading its rule passed', () => {
    // #4592's re-review: the 15° floor was read on the street's first 15 m but
    // the arm built on the heading to where its own walk stopped at the house:
    // arms down to 6.7°, stubs 1.76 m inside the carriageway, junctions 69 m
    // before the bend. The bend fixed, then each shape that went wrong.
    const profile = sampledCornerRoute(90, 'right', 10);
    for (const [kink, turn, gap] of [
      [10, 30, 4],
      [10, 60, 4],
      [12, 30, 2],
      [12, 45, 4],
    ] as const) {
      const { line, kx, kz, dx, dz } = kinkedOn(profile, 6.9, kink, turn, 'driveway');
      const house = houseAt(kx + dx * (gap + 6), kz + dz * (gap + 6), dx, dz);
      const corridor = corridorOf(profile, [line], [house]);
      const label = `kink ${String(kink)} m, ${String(turn)}°, house ${String(gap)} m on`;
      const junctions = junctionsOf(profile, corridor);
      // The shape is one the bend rule takes: the junction is there to be checked.
      expect(junctions.length, label).toBe(1);
      for (const junction of junctions) {
        expect(junction.along, label).toBeGreaterThan(BEND_STARTS - 35);
        for (const arm of junction.arms) {
          expect(Math.min(arm.angleDegrees, 180 - arm.angleDegrees), label).toBeGreaterThanOrEqual(
            BEND_ARM_LEAST_DEGREES,
          );
        }
      }
      const stubs = sideRoadsOf(profile, corridor).filter(
        (road) => road.junction.source === 'mapped',
      );
      for (const { off } of surfaceNearRoad(profile, stubs, ROAD_HALF)) {
        expect(off, label).toBeGreaterThan(ROAD_HALF - 0.05);
      }
    }
  });

  it('a driveway whose walk a house stops short of an arm is drawn from the verge, as a fork is', () => {
    // #4592's re-review: no stub, so the nearby piece must not be drawn from
    // the hand-over alone either.
    for (const [radius, offset] of [
      [80, 3],
      [120, 0],
    ] as const) {
      const profile = sampledCornerRoute(90, 'right', radius);
      const label = `R ${String(radius)}, ${String(offset)} m outside`;
      const { line, kx, kz, dx, dz } = kinkedOn(profile, offset, 0, 0, 'driveway');
      // Beside the street on its far side from the road, not on it: its near
      // side 2.5 m off the line, 2 to 14 m past where the street leaves.
      const origin = corridorOrigin(profile);
      const away = [1, -1].find(
        (sign) =>
          distanceToDrawnRoad(profile, origin, kx - dz * sign, kz + dx * sign, 50) >
          distanceToDrawnRoad(profile, origin, kx, kz, 50),
      ) as number;
      const house = houseAt(kx + dx * 8 - dz * 8.5 * away, kz + dz * 8 + dx * 8.5 * away, dx, dz);
      const corridor = corridorOf(profile, [line], [house]);
      expect(junctionsOf(profile, corridor), label).toEqual([]);
      // Without the house it is a junction: the bend's rule takes it.
      expect(junctionsOf(profile, corridorOf(profile, [line])), label).toHaveLength(1);
      const roads = sideRoadsOf(profile, corridor);
      const [ax, az] = line.line as unknown as [number, number];
      const kinkAt = Math.hypot(kx - ax, kz - az);
      // Past the house, short of the hand-over: drawn from the verge, as a fork is.
      const checked = alongStreet(profile, line).filter(
        (point) =>
          point.at > kinkAt + 14 + 4 && point.off >= 8 && point.off < NEARBY_STREET_HANDOVER_METRES,
      );
      expect(checked.length, label).toBeGreaterThan(4);
      const undrawn = checked.filter((point) => toTarmac(roads, point.x, point.z) > 0.05);
      expect(undrawn.length, label).toBe(0);
    }
  });

  it('a driveway carried straight on to a house is drawn from the road to the house', () => {
    // #4592's review: the stub's walk stops at the house, and the street's own
    // points decide whether it is an arm, so `nearby-streets.ts` agrees with it.
    const profile = sampledCornerRoute(90, 'right', 60);
    const line = straightOn(profile, 0, 'driveway');
    const points = alongStreet(profile, line);
    const mouth = mouthOf(points);
    const leaves = points.findIndex((point, index) => index > mouth && point.off > 8);
    const leavesAt = (points[leaves] as { at: number }).at;
    for (const out of [25, 32, 38]) {
      // A 12 m house square across the driveway, its near wall `out` metres past where it leaves.
      const [ax, az, bx, bz] = line.line as unknown as [number, number, number, number];
      const length = Math.hypot(bx - ax, bz - az);
      const dx = (bx - ax) / length;
      const dz = (bz - az) / length;
      const centre = leavesAt + out + 6;
      const cx = ax + dx * centre;
      const cz = az + dz * centre;
      const house = houseAt(cx, cz, dx, dz);
      const roads = sideRoadsOf(profile, corridorOf(profile, [line], [house]));
      const short = SIDE_ROAD_WIDTHS.service / 2 + SERVICE_FOOTPRINT_MARGIN_METRES + 2.5;
      const undrawn = points
        .slice(mouth)
        .filter((point) => point.at <= leavesAt + out - short)
        .filter((point) => toTarmac(roads, point.x, point.z) > 0.05);
      expect(undrawn.length, `house ${String(out)} m out`).toBe(0);
    }
  });

  for (const { degrees, radius } of BENDS.slice(0, 2)) {
    it(`a street beside it that never meets the route keeps its gap at a ${String(degrees)}° bend`, () => {
      const profile = sampledCornerRoute(degrees, 'right', radius);
      // 12 m to the outside: never within a junction's tolerance of the road, so never a side road.
      const corridor = corridorOf(profile, [straightOn(profile, 12)]);
      expect(junctionsOf(profile, corridor)).toHaveLength(0);
      const roads = sideRoadsOf(profile, corridor);
      const origin = corridorOrigin(profile);
      let drawn = 0;
      let nearest = Number.POSITIVE_INFINITY;
      for (const road of roads) {
        const p = road.mesh.positions;
        for (let at = 0; at < p.length; at += 3) {
          drawn += 1;
          nearest = Math.min(
            nearest,
            distanceToDrawnRoad(profile, origin, p[at] as number, p[at + 2] as number, 400),
          );
        }
      }
      // It is drawn, and nowhere nearer the road than the verge.
      expect(drawn).toBeGreaterThan(0);
      expect(nearest).toBeGreaterThanOrEqual(ROAD_CLEARANCE_METRES - 0.01);
    });

    it(`the route's own street, mapped round a ${String(degrees)}° bend wider than the road is drawn, is no side road`, () => {
      const profile = sampledCornerRoute(degrees, 'right', radius);
      const origin = corridorOrigin(profile);
      // The two legs' lines produced to where they meet, outside the drawn bend.
      const before = frameAt(profile, BEND_STARTS - 100);
      const after = frameAt(profile, BEND_STARTS + radius * Math.PI + 200);
      const tangent = radius * Math.tan((degrees * Math.PI) / 360);
      const cornerX = before.x + before.forwardX * (100 + tangent);
      const cornerZ = before.z + before.forwardZ * (100 + tangent);
      const line: StreetFeature = {
        kind: 'minor_road',
        kindDetail: 'residential',
        grade: 'ground',
        line: Float32Array.from([
          before.x,
          before.z,
          cornerX,
          cornerZ,
          cornerX + after.forwardX * 200,
          cornerZ + after.forwardZ * 200,
        ]),
      };
      // Its corner is off the drawn road by more than a junction's tolerance.
      expect(distanceToDrawnRoad(profile, origin, cornerX, cornerZ, 400)).toBeGreaterThan(8);
      expect(junctionsOf(profile, corridorOf(profile, [line]))).toHaveLength(0);
    });
  }

  it('a farm track carried straight on past a bend is joined as a street is: the rule is kept for unpaved ways', () => {
    // #4592's third review asked whether it is wanted: a track is a way that
    // joins the road, so it is, where a railway beside the road is not.
    const profile = sampledCornerRoute(90, 'right', 60);
    const origin = corridorOrigin(profile);
    const track = { kind: 'path', kindDetail: 'track', line: straightOn(profile).line };
    const corridor = { ...corridorOf(profile, []), paths: [track] };
    const junctions = mappedTracks(corridor, profile, origin, scatterSeed(profile));
    expect(junctions).toHaveLength(1);
    expect(junctions[0]?.arms.map((arm) => arm.widthClass)).toEqual(['track']);
  });

  it('a railway beside the road outside a bend, never crossing it, is no level crossing', () => {
    // #4592's third review: the bend's rule made a line 5 to 6.5 m beside the
    // road a level crossing, signs and all, where the road bent away from it.
    for (const radius of [10, 20, 40, 60]) {
      const profile = sampledCornerRoute(90, 'right', radius);
      const origin = corridorOrigin(profile);
      for (const offset of [5, 5.5, 6, 6.5]) {
        const rail: RailFeature = {
          kindDetail: 'rail',
          grade: 'ground',
          line: straightOn(profile, offset).line,
        };
        // It never crosses the road: nowhere is it on the carriageway.
        for (const point of alongStreet(profile, straightOn(profile, offset))) {
          expect(point.off).toBeGreaterThan(ROAD_HALF);
        }
        const corridor = { ...corridorOf(profile, []), rails: [rail] };
        expect(
          levelCrossings(corridor, profile, origin, scatterSeed(profile)),
          `R ${String(radius)}, ${String(offset)} m outside`,
        ).toEqual([]);
      }
    }
  });

  it('a city centre’s pavement is broken across the whole mouth of an arm a bend takes under 30°', () => {
    // #4592's review: an arm's angle is what it is, and the pavement's break
    // read it clamped at 30°, as no arm was shallower before.
    const profile = northRoute(6_000, () => 40);
    const origin = corridorOrigin(profile);
    const angle = BEND_ARM_LEAST_DEGREES + 3;
    const junction: Junction = {
      along: 1_500,
      source: 'mapped',
      arms: [{ side: 1, angleDegrees: angle, widthClass: 'minor', line: new Float32Array(0) }],
    };
    const city = streetsAt(
      profile,
      origin,
      scatterSeed(profile),
      0,
      profile.totalDistance,
      undefined,
      undefined,
      { classAt: (along) => (along >= 1_000 && along < 2_000 ? 'city-centre' : 'unknown') },
      [junction],
    ).filter((each) => each.wrappedSite < 0);
    // Where the arm's edges cross the pavement's line, either side of the junction.
    const mouth = SIDE_ROAD_WIDTHS.minor / 2 / Math.sin((angle * Math.PI) / 180);
    expect(mouth).toBeGreaterThan(SIDE_ROAD_WIDTHS.minor / 2 / 0.5 + 2);
    const tops = city.flatMap((each) => topsOf(each.pavement));
    const onSide = tops
      .map(({ x, z }) => nearestOnDrawnRoad(profile, origin, x, z, 20))
      .filter((near) => near !== undefined && near.lateral > 0)
      .map((near) => (near as { along: number }).along);
    expect(onSide.length).toBeGreaterThan(0);
    expect(onSide.filter((along) => Math.abs(along - 1_500) < mouth)).toEqual([]);
  });

  it('a hand-built arm along the road breaks the pavement over a bend arm’s widest mouth, not all of it', () => {
    // #4592's third review: unclamped, 0° divides by nought and takes the
    // whole side's pavement. Nothing builds one but a test; floored at 15°.
    const profile = northRoute(6_000, () => 40);
    const origin = corridorOrigin(profile);
    for (const angle of [0, 180]) {
      const junction: Junction = {
        along: 1_500,
        source: 'mapped',
        arms: [{ side: 1, angleDegrees: angle, widthClass: 'minor', line: new Float32Array(0) }],
      };
      const city = streetsAt(
        profile,
        origin,
        scatterSeed(profile),
        0,
        profile.totalDistance,
        undefined,
        undefined,
        { classAt: (along) => (along >= 1_000 && along < 2_000 ? 'city-centre' : 'unknown') },
        [junction],
      ).filter((each) => each.wrappedSite < 0);
      const onSide = city
        .flatMap((each) => topsOf(each.pavement))
        .map(({ x, z }) => nearestOnDrawnRoad(profile, origin, x, z, 20))
        .filter((near) => near !== undefined && near.lateral > 0)
        .map((near) => (near as { along: number }).along);
      const widest =
        SIDE_ROAD_WIDTHS.minor / 2 / Math.sin((BEND_ARM_LEAST_DEGREES * Math.PI) / 180);
      // Pavement on that side within 10 m beyond the widest mouth, before and after.
      for (const sign of [-1, 1]) {
        expect(
          onSide.some((along) => {
            const out = (along - 1_500) * sign;
            return out > widest && out < widest + 10;
          }),
          `${String(angle)}°, ${sign < 0 ? 'before' : 'after'}`,
        ).toBe(true);
      }
    }
  });
});

/** The top of a pavement: the vertices whose normal is straight up. */
function topsOf(mesh: PavementMesh): { readonly x: number; readonly z: number }[] {
  const top = [];
  for (let at = 0; at < mesh.positions.length / 3; at += 1) {
    if ((mesh.normals[at * 3 + 1] as number) > 0.999) {
      top.push({ x: mesh.positions[at * 3] as number, z: mesh.positions[at * 3 + 2] as number });
    }
  }
  return top;
}
