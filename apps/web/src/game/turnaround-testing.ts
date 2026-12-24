// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What the turnaround's tests measure a frame with — #4796. Test support,
 * never shipped: a `-testing.ts`, which `check-wiring.mjs` §`isTestSupport`
 * reads by the suffix.
 *
 * Everything is read off what a frame hands the renderer: the road's own
 * vertices and triangles (`RoadCorridor.vertices`), a side road's
 * (`SideRoad.mesh`), the riders' markers. Nothing is asked of the code that
 * built them.
 */

import { metres, type RouteProfile } from '@onyourleft/domain';
import type { StreetFeature } from '@onyourleft/map-features';

import { BICYCLE_FRONT_METRES, BICYCLE_LENGTH_METRES, RIDER_HALF_WIDTH_METRES } from './bicycle';
import type { SideRoad } from './cross-streets';
import type { RiderMarker } from './port';
import { sceneFrame, type SceneInput } from './scene';
import { atStartLine } from './simulation';
import { corridorOrigin, ROAD_COLUMNS, type CorridorOrigin, type RoadCorridor } from './terrain';
import { routeTurnarounds, type Turnaround } from './turnarounds';
import type { WorldCorridor } from './world-data/corridor';

/** A route, its origin and its one turnaround. */
export interface TurnedRoute {
  readonly profile: RouteProfile;
  readonly origin: CorridorOrigin;
  readonly turn: Turnaround;
}

/** `profile` with the one turnaround it is expected to have. */
export function turnedRoute(profile: RouteProfile): TurnedRoute {
  const origin = corridorOrigin(profile);
  const turns = routeTurnarounds(profile, origin);
  if (turns.length !== 1) {
    throw new Error(`the fixture route has ${String(turns.length)} turnarounds, not one`);
  }
  return { profile, origin, turn: turns[0] as Turnaround };
}

/** The scene input of a ride `distance` along `route`. */
export function inputAt(
  route: TurnedRoute,
  distance: number,
  extra: Partial<SceneInput> = {},
): SceneInput {
  const start = atStartLine(route.profile);
  return {
    profile: route.profile,
    origin: route.origin,
    state: { ...start, ride: { ...start.ride, distance: metres(distance) } },
    ...extra,
  };
}

/** The frame `sceneFrame` draws `distance` along `route`. */
export function frameAt(
  route: TurnedRoute,
  distance: number,
  extra: Partial<SceneInput> = {},
): ReturnType<typeof sceneFrame> {
  return sceneFrame(inputAt(route, distance, extra));
}

/** A corridor of mapped streets and nothing else, covered everywhere a fixture reaches. */
export function corridorOfStreets(
  origin: CorridorOrigin,
  streets: readonly StreetFeature[],
): WorldCorridor {
  return {
    routeId: 'turnaround-fixture',
    origin,
    covered: () => true,
    coveredBoxes: [{ minX: -40_000, maxX: 40_000, minZ: -40_000, maxZ: 40_000 }],
    landUse: [],
    buildings: [],
    paths: [],
    streets,
  };
}

/**
 * A place by the end of the road: `ahead` metres past the tip of the fold the
 * way the road arrives, and `across` metres to the right of it.
 */
export function pastTheTip(
  turn: Turnaround,
  ahead: number,
  across: number,
): { readonly x: number; readonly z: number } {
  return {
    x: turn.tipX + turn.inX * ahead - turn.inZ * across,
    z: turn.tipZ + turn.inZ * ahead + turn.inX * across,
  };
}

/**
 * A mapped street in a straight line along the way in: from `from` metres
 * before the tip to `to` metres past it, `across` metres to the right of the
 * tip. The route's own street, mapped on where the route turns back.
 */
export function streetPast(
  turn: Turnaround,
  across: number,
  kind: 'major_road' | 'minor_road' = 'major_road',
  from = 200,
  to = 600,
): StreetFeature {
  const start = pastTheTip(turn, -from, across);
  const end = pastTheTip(turn, to, across);
  return {
    kind,
    kindDetail: kind === 'major_road' ? 'primary' : 'residential',
    grade: 'ground',
    line: Float32Array.from([start.x, start.z, end.x, end.z]),
  };
}

type Point = readonly [number, number, number];

/** The share of `(x, z)` on each corner of a triangle in plan, or `undefined` outside it. */
function inPlan(
  a: Point,
  b: Point,
  c: Point,
  x: number,
  z: number,
): readonly [number, number, number] | undefined {
  const det = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2]);
  if (Math.abs(det) < 1e-9) return undefined;
  const u = ((b[2] - c[2]) * (x - c[0]) + (c[0] - b[0]) * (z - c[2])) / det;
  const v = ((c[2] - a[2]) * (x - c[0]) + (a[0] - c[0]) * (z - c[2])) / det;
  const w = 1 - u - v;
  const slack = -1e-6;
  return u < slack || v < slack || w < slack ? undefined : [u, v, w];
}

/** The height of the highest of `triangles` over `(x, z)`, `NaN` where none is. */
function highestOver(
  positions: ArrayLike<number>,
  triangles: Iterable<readonly [number, number, number]>,
  x: number,
  z: number,
): number {
  let best = Number.NaN;
  for (const corners of triangles) {
    const [a, b, c] = corners.map(
      (vertex) =>
        [
          positions[vertex * 3] as number,
          positions[vertex * 3 + 1] as number,
          positions[vertex * 3 + 2] as number,
        ] as const,
    ) as [Point, Point, Point];
    const shares = inPlan(a, b, c, x, z);
    if (shares === undefined) continue;
    const y = shares[0] * a[1] + shares[1] * b[1] + shares[2] * c[1];
    if (Number.isNaN(best) || y > best) best = y;
  }
  return best;
}

/** The triangles of the road's SURFACE: no centre-line mark, and none folded to nothing. */
export function roadSurface(
  corridor: RoadCorridor,
): readonly (readonly [number, number, number])[] {
  const { vertices, indices } = corridor;
  const surface = corridor.centre.length * ROAD_COLUMNS;
  const out: [number, number, number][] = [];
  for (let at = 0; at + 2 < indices.length; at += 3) {
    const a = indices[at] as number;
    const b = indices[at + 1] as number;
    const c = indices[at + 2] as number;
    if (a >= surface || b >= surface || c >= surface) continue;
    const area =
      ((vertices[b * 3] as number) - (vertices[a * 3] as number)) *
        ((vertices[c * 3 + 2] as number) - (vertices[a * 3 + 2] as number)) -
      ((vertices[c * 3] as number) - (vertices[a * 3] as number)) *
        ((vertices[b * 3 + 2] as number) - (vertices[a * 3 + 2] as number));
    if (Math.abs(area) > 2e-4) out.push([a, b, c]);
  }
  return out;
}

/** The drawn road's height at `(x, z)`: its highest surface there, `NaN` off it. */
export function roadHeightAt(corridor: RoadCorridor, x: number, z: number): number {
  return highestOver(corridor.vertices, roadSurface(corridor), x, z);
}

function* trianglesOf(road: SideRoad): Generator<readonly [number, number, number]> {
  const { indices } = road.mesh;
  for (let at = 0; at + 2 < indices.length; at += 3) {
    yield [indices[at] as number, indices[at + 1] as number, indices[at + 2] as number];
  }
}

/** The height of the highest of `roads`' surfaces over `(x, z)`, `NaN` where none is drawn. */
export function sideRoadHeightAt(roads: readonly SideRoad[], x: number, z: number): number {
  let best = Number.NaN;
  for (const road of roads) {
    const y = highestOver(road.mesh.positions, trianglesOf(road), x, z);
    if (!Number.isNaN(y) && (Number.isNaN(best) || y > best)) best = y;
  }
  return best;
}

/** The frame's turning places (`turning-place.ts`). */
export function turningPlacesOf(frame: ReturnType<typeof sceneFrame>): readonly SideRoad[] {
  return frame.sideRoads.filter((road) => road.junction.source === 'turning');
}

/** The frame's nearby streets: its side roads that are no junction and no turning place. */
export function streetsOf(frame: ReturnType<typeof sceneFrame>): readonly SideRoad[] {
  return frame.sideRoads.filter((road) => road.junction.source === 'street');
}

/**
 * The four corners of a drawn bicycle in plan, `x, z` each: from its back
 * tyre to its front one (`bicycle.ts` §`BICYCLE_LENGTH_METRES`) and as wide
 * as its bars (§`RIDER_HALF_WIDTH_METRES`), about the marker, which stands at
 * the bottom bracket facing along its heading.
 */
function bicycleCorners(marker: RiderMarker): readonly (readonly [number, number])[] {
  const back = BICYCLE_FRONT_METRES - BICYCLE_LENGTH_METRES;
  return (
    [
      [back, -RIDER_HALF_WIDTH_METRES],
      [BICYCLE_FRONT_METRES, -RIDER_HALF_WIDTH_METRES],
      [BICYCLE_FRONT_METRES, RIDER_HALF_WIDTH_METRES],
      [back, RIDER_HALF_WIDTH_METRES],
    ] as const
  ).map(([along, across]) => [
    marker.x + marker.headingX * along - marker.headingZ * across,
    marker.z + marker.headingZ * along + marker.headingX * across,
  ]);
}

/**
 * How far apart two drawn bicycles are in plan, metres, along the axis that
 * separates them best: positive is open road between them, and below nought
 * is how deep one stands in the other. The separating-axis test on the two
 * rectangles of {@link bicycleCorners}, which is exact for rectangles.
 */
export function bicyclesApart(one: RiderMarker, other: RiderMarker): number {
  const a = bicycleCorners(one);
  const b = bicycleCorners(other);
  let apart = Number.NEGATIVE_INFINITY;
  for (const marker of [one, other]) {
    for (const [axisX, axisZ] of [
      [marker.headingX, marker.headingZ],
      [-marker.headingZ, marker.headingX],
    ] as const) {
      const along = (corners: typeof a): readonly [number, number] => {
        const shadows = corners.map(([x, z]) => x * axisX + z * axisZ);
        return [Math.min(...shadows), Math.max(...shadows)];
      };
      const [lowA, highA] = along(a);
      const [lowB, highB] = along(b);
      apart = Math.max(apart, lowA - highB, lowB - highA);
    }
  }
  return apart;
}
