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
import type { StreetFeature } from '@onyourleft/map-features';

import {
  BEND_ARM_REACH_METRES,
  mappedJunctions,
  SIDE_ROAD_WIDTHS,
  type SideRoad,
} from './cross-streets';
import { ROAD_CLEARANCE_METRES } from './landform';
import { NEARBY_STREET_HANDOVER_METRES } from './nearby-streets';
import { distanceToDrawnRoad, nearestOnDrawnRoad } from './road-grid';
import { sampledCornerRoute } from './route-fixtures-testing';
import { scatterSeed } from './scatter';
import { sceneFrame } from './scene';
import { atStartLine } from './simulation';
import { corridorOrigin, drawnRoadFrame, ROAD_WIDTH_METRES } from './terrain';
import type { WorldCorridor } from './world-data/corridor';

/** Where every `sampledCornerRoute` starts to bend, in metres along it. */
const BEND_STARTS = 1_500;

function corridorOf(profile: RouteProfile, streets: readonly StreetFeature[]): WorldCorridor {
  return {
    routeId: 'side-road-at-bend-fixture',
    origin: corridorOrigin(profile),
    covered: () => true,
    coveredBoxes: [],
    landUse: [],
    buildings: [],
    paths: [],
    streets,
  };
}

/**
 * The route's own street, mapped along the leg before the bend from 100 m
 * before it, and carried straight on past where the route bends off it, for
 * 200 m — `offset` metres to the outside of the bend (the left of a right-hand
 * bend), 0 for the street the route rides.
 */
function straightOn(profile: RouteProfile, offset = 0): StreetFeature {
  const here = drawnRoadFrame(profile, corridorOrigin(profile), BEND_STARTS - 100);
  if (here === undefined) throw new Error('no road before the bend');
  const forwardX = here.normalZ;
  const forwardZ = -here.normalX;
  const x = here.x - here.normalX * offset;
  const z = here.z - here.normalZ * offset;
  return {
    kind: 'minor_road',
    kindDetail: 'residential',
    grade: 'ground',
    line: Float32Array.from([x, z, x + forwardX * 300, z + forwardZ * 300]),
  };
}

function sideRoadsOf(
  profile: RouteProfile,
  streets: readonly StreetFeature[],
): readonly SideRoad[] {
  const start = atStartLine(profile);
  return sceneFrame({
    profile,
    origin: corridorOrigin(profile),
    state: { ...start, ride: { ...start.ride, distance: metres(BEND_STARTS - 120) } },
    worldCorridor: corridorOf(profile, streets),
  }).sideRoads;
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

/** Points along `street`'s line every half metre, each with its distance to the drawn road. */
function alongStreet(
  profile: RouteProfile,
  street: StreetFeature,
): { x: number; z: number; off: number }[] {
  const origin = corridorOrigin(profile);
  const [ax, az, bx, bz] = street.line as unknown as [number, number, number, number];
  const length = Math.hypot(bx - ax, bz - az);
  const out: { x: number; z: number; off: number }[] = [];
  for (let at = 0; at <= length; at += 0.5) {
    const x = ax + ((bx - ax) * at) / length;
    const z = az + ((bz - az) * at) / length;
    out.push({ x, z, off: distanceToDrawnRoad(profile, origin, x, z, 400) });
  }
  return out;
}

/**
 * The bends: a square one climbing to it at 4 %, so the street leaves the road
 * on a hillside, and a gentler level one; each wide enough that the street
 * leaves it as a fork.
 */
const BENDS = [
  { degrees: 90, radius: 60, grade: 0.04 },
  { degrees: 60, radius: 80, grade: 0 },
] as const;

describe('a side road on the outside of a bend meets the road — #4592', () => {
  it("reaches the nearby streets' hand-over before its stub fades", () => {
    expect(BEND_ARM_REACH_METRES).toBe(NEARBY_STREET_HANDOVER_METRES);
  });

  for (const { degrees, radius, grade } of BENDS) {
    it(`the street carried straight on past a ${String(degrees)}° bend of ${String(radius)} m is drawn from the road's edge, with no gap`, () => {
      const profile = sampledCornerRoute(degrees, 'right', radius, grade);
      const street = straightOn(profile);
      const roads = sideRoadsOf(profile, [street]);
      const points = alongStreet(profile, street);
      // Where the street's centreline leaves the drawn road's carriageway, past the bend's start.
      const mouth = points.findIndex((point, index) => {
        const previous = points[index - 1];
        return (
          previous !== undefined &&
          previous.off < ROAD_WIDTH_METRES / 2 &&
          point.off >= ROAD_WIDTH_METRES / 2
        );
      });
      expect(mouth).toBeGreaterThan(0);
      // From there out to 40 m beyond the stub's fade, every point of the street is on drawn tarmac.
      const gaps = points
        .slice(mouth)
        .filter((point) => point.off <= 100)
        .map((point) => toTarmac(roads, point.x, point.z));
      expect(gaps.length).toBeGreaterThan(100);
      expect(Math.max(...gaps)).toBeLessThan(0.05);
      // And at the road's own height there: the drawn surface on the road's edge is on the
      // road's. The highest vertex at each place, so a skirt's foot under it is not read.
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
      let onEdge = 0;
      for (const { x, y, z } of highest.values()) {
        const near = nearestOnDrawnRoad(profile, origin, x, z, 10);
        if (near === undefined || near.distance > ROAD_WIDTH_METRES / 2 + 0.25) continue;
        onEdge += 1;
        const surface =
          elevationAt(profile, distanceOnRoute(profile, near.along)) - origin.elevation;
        expect(Math.abs(y - surface)).toBeLessThan(0.1);
      }
      expect(onEdge).toBeGreaterThanOrEqual(2);
      // Its nearby piece runs on from the stub, from the hand-over out, and does not double it.
      const pieces = roads.filter((road) => road.junction.source === 'street');
      expect(roads.filter((road) => road.junction.source === 'mapped')).toHaveLength(1);
      expect(pieces.length).toBeGreaterThan(0);
      for (const piece of pieces) {
        const p = piece.mesh.positions;
        for (let at = 0; at < p.length; at += 3) {
          expect(
            distanceToDrawnRoad(profile, origin, p[at] as number, p[at + 2] as number, 400),
          ).toBeGreaterThan(NEARBY_STREET_HANDOVER_METRES - SIDE_ROAD_WIDTHS.minor / 2 - 0.1);
        }
      }
    });

    it(`the route's own street, mapped round a ${String(degrees)}° bend wider than the road is drawn, is no side road`, () => {
      const profile = sampledCornerRoute(degrees, 'right', radius, grade);
      const origin = corridorOrigin(profile);
      // The two legs' lines produced to where they meet, outside the drawn bend.
      const before = drawnRoadFrame(profile, origin, BEND_STARTS - 100);
      const after = drawnRoadFrame(profile, origin, BEND_STARTS + radius * Math.PI + 200);
      if (before === undefined || after === undefined) throw new Error('no road');
      const tangent = radius * Math.tan((degrees * Math.PI) / 360);
      const cornerX = before.x + before.normalZ * (100 + tangent);
      const cornerZ = before.z - before.normalX * (100 + tangent);
      const street: StreetFeature = {
        kind: 'minor_road',
        kindDetail: 'residential',
        grade: 'ground',
        line: Float32Array.from([
          before.x,
          before.z,
          cornerX,
          cornerZ,
          cornerX + after.normalZ * 200,
          cornerZ - after.normalX * 200,
        ]),
      };
      // Its corner is off the drawn road by more than a junction's tolerance.
      expect(distanceToDrawnRoad(profile, origin, cornerX, cornerZ, 400)).toBeGreaterThan(8);
      expect(
        mappedJunctions(corridorOf(profile, [street]), profile, origin, scatterSeed(profile)),
      ).toHaveLength(0);
    });

    it(`a street beside it that never meets the route keeps its gap at a ${String(degrees)}° bend`, () => {
      const profile = sampledCornerRoute(degrees, 'right', radius, grade);
      // 12 m to the outside: never within a junction's tolerance of the road, so never a side road.
      const street = straightOn(profile, 12);
      const roads = sideRoadsOf(profile, [street]);
      const origin = corridorOrigin(profile);
      expect(
        mappedJunctions(corridorOf(profile, [street]), profile, origin, scatterSeed(profile)),
      ).toHaveLength(0);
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
      expect(SIDE_ROAD_WIDTHS.minor / 2 + ROAD_CLEARANCE_METRES).toBeLessThan(12);
    });
  }
});
