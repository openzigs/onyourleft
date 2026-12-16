// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **A course ride's turn at a mapped junction is drawn as roads meeting, not
 * as the road curving** — #4364, the owner's report of 2026-12-14.
 *
 * #3133 drew a junction turned through as the streets meeting there
 * (`junction-surface.ts`), but only on an open-world ride, whose road
 * follower was the one supplier of `scene.ts` §`SceneInput.junctionsTurned`.
 * These read the junction surfaces back off the scene frame a course ride
 * draws — `sceneFrame` handed a course's profile and its corridor, as
 * `GameView` hands them — at a mapped T and at a crossroads, and find none at
 * a curve with no junction. The streets are fixtures written here, round a
 * synthetic corner: no map data, no place.
 */

import { describe, expect, it } from 'vitest';

import {
  altitudeMetres,
  degreesLatitude,
  degreesLongitude,
  geographicPosition,
  metres,
  positionAt,
  routeProfile,
  type RoutePoint,
  type RouteProfile,
} from '@onyourleft/domain';
import type { StreetFeature } from '@onyourleft/map-features';

import { COURSE_JUNCTION_MATCH_METRES, courseJunctionsTurned } from './course-junctions';
import { linearColour, SIDE_ROAD_WIDTHS, type SideRoad } from './cross-streets';
import type { SceneFrame } from './port';
import { nearestOnDrawnRoad, passesOnDrawnRoad } from './road-grid';
import {
  FIXTURE_LATITUDE,
  jitteredJunctionRoute,
  northRoute,
  plannerCornerRoute,
} from './route-fixtures-testing';
import { sceneFrame } from './scene';
import { atStartLine } from './simulation';
import {
  corridorOrigin,
  localGroundPosition,
  MARKING_COLOUR,
  ROAD_WIDTH_METRES,
  type CorridorOrigin,
} from './terrain';
import type { WorldCorridor } from './world-data/corridor';

/** Where the corner of {@link plannerCornerRoute} is, metres along it. */
const CORNER = 1_500;

const ROAD_HALF = ROAD_WIDTH_METRES / 2;

interface Point {
  readonly x: number;
  readonly z: number;
}

/** The corner of `profile` at `along`, and the unit headings of its streets, in local metres. */
function cornerOf(
  profile: RouteProfile,
  along = CORNER,
): {
  readonly origin: CorridorOrigin;
  readonly node: Point;
  readonly south: Point;
  readonly east: Point;
} {
  const origin = corridorOrigin(profile);
  const local = (at: number): Point => localGroundPosition(origin, positionAt(profile, at));
  const node = local(along);
  const unit = (to: Point): Point => {
    const length = Math.hypot(to.x - node.x, to.z - node.z);
    return { x: (to.x - node.x) / length, z: (to.z - node.z) / length };
  };
  return { origin, node, south: unit(local(along - 300)), east: unit(local(along + 300)) };
}

/** A street through `points`. */
function street(
  points: readonly Point[],
  kind = 'minor_road',
  kindDetail = 'residential',
): StreetFeature {
  return {
    kind,
    kindDetail,
    grade: 'ground',
    line: Float32Array.from(points.flatMap((point) => [point.x, point.z])),
  };
}

/** `from` moved `length` metres along `heading`. */
function out(from: Point, heading: Point, length: number): Point {
  return { x: from.x + heading.x * length, z: from.z + heading.z * length };
}

/** The opposite heading. */
function back(heading: Point): Point {
  return { x: -heading.x, z: -heading.z };
}

/** A course corridor of `streets`, all of it read. */
function corridorOf(streets: readonly StreetFeature[], origin: CorridorOrigin): WorldCorridor {
  return {
    routeId: 'course-junctions-fixture',
    origin,
    covered: () => true,
    coveredBoxes: [],
    landUse: [],
    buildings: [],
    paths: [],
    streets,
  };
}

/**
 * The streets of a junction at `node`: the street the route comes in by
 * (from the south) ending there, the street it turns into running on east,
 * and a street on west as a T's top. `crossroads` adds a service road north.
 * `shift` moves the whole junction, as a track wandering off its streets is.
 */
function junctionStreets(
  corner: ReturnType<typeof cornerOf>,
  crossroads: boolean,
  shift: Point = { x: 0, z: 0 },
): StreetFeature[] {
  const node = { x: corner.node.x + shift.x, z: corner.node.z + shift.z };
  const streets = [
    street([out(node, corner.south, 300), node]),
    street([out(node, back(corner.east), 300), node, out(node, corner.east, 300)], 'minor_road'),
  ];
  if (crossroads) {
    streets.push(street([node, out(node, back(corner.south), 300)], 'minor_road', 'service'));
  }
  return streets;
}

/** The frame a course ride on `profile` draws `distance` metres along it, with `corridor` if given. */
function frameAt(profile: RouteProfile, distance: number, corridor?: WorldCorridor): SceneFrame {
  const start = atStartLine(profile);
  return sceneFrame({
    profile,
    origin: corridorOrigin(profile),
    state: { ...start, ride: { ...start.ride, distance: metres(distance) } },
    ...(corridor === undefined ? {} : { worldCorridor: corridor }),
  });
}

/** The junction surfaces of `frame`: a fan about its node, in the road's tarmac, with no arms of its own. */
function surfacesIn(frame: SceneFrame): readonly SideRoad[] {
  return frame.sideRoads.filter(
    (road) =>
      road.junction.source === 'street' &&
      road.junction.arms.length === 0 &&
      road.mesh.indices.length > 0 &&
      road.mesh.indices.every((index, at) => at % 3 !== 0 || index === 0),
  );
}

/** The surface of `frame` about `node`, if one. */
function surfaceAt(frame: SceneFrame, node: Point): SideRoad | undefined {
  return surfacesIn(frame).find(
    (road) =>
      Math.abs((road.mesh.positions[0] as number) - node.x) < 1e-2 &&
      Math.abs((road.mesh.positions[2] as number) - node.z) < 1e-2,
  );
}

/**
 * How many of the road's painted triangles — an edge line's, a centre-line
 * mark's — have a corner within `reach` of `node`. A triangle folded to
 * nothing is the paint left undrawn (`terrain.ts` §`roadCorridor`'s
 * `unpainted`), and is not counted.
 */
function paintNear(frame: SceneFrame, node: Point, reach: number): number {
  const paint = linearColour(MARKING_COLOUR);
  const { vertices, colours, indices } = frame.corridor;
  const painted = (vertex: number): boolean =>
    [0, 1, 2].every(
      (channel) =>
        Math.abs((colours[vertex * 3 + channel] as number) - (paint[channel] as number)) < 1e-4,
    );
  const near = (vertex: number): boolean =>
    Math.hypot(
      (vertices[vertex * 3] as number) - node.x,
      (vertices[vertex * 3 + 2] as number) - node.z,
    ) < reach;
  let count = 0;
  for (let at = 0; at + 2 < indices.length; at += 3) {
    const corners = [indices[at], indices[at + 1], indices[at + 2]] as [number, number, number];
    if (!corners.some(painted) || !corners.some(near)) continue;
    const [a, b, c] = corners.map((vertex) => [
      vertices[vertex * 3] as number,
      vertices[vertex * 3 + 2] as number,
    ]) as [[number, number], [number, number], [number, number]];
    const area = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])) / 2;
    if (area > 1e-6) count += 1;
  }
  return count;
}

/** The half-widths of a surface's arms: the way in, the way taken, then each way not taken. */
function armHalves(surface: SideRoad): number[] {
  return [...surface.halfWidths].filter((half) => half > 0);
}

describe('a course ride’s turn at a mapped junction is drawn as roads meeting — #4364', () => {
  const profile = plannerCornerRoute(90, 'right');
  const corner = cornerOf(profile);

  it('draws a right turn at a T as the streets meeting, the way not taken at its own width, with no line painted across it', () => {
    const corridor = corridorOf(junctionStreets(corner, false), corner.origin);
    const frame = frameAt(profile, CORNER - 20, corridor);
    const surface = surfaceAt(frame, corner.node);
    expect(surface, 'the junction surface').toBeDefined();
    // The way in and the way taken at the road's width, the way on west at a minor street's.
    expect(armHalves(surface as SideRoad)).toEqual([
      ROAD_HALF,
      ROAD_HALF,
      SIDE_ROAD_WIDTHS.minor / 2,
    ]);
    // The lines stop at the mouth: none painted about the node, where the
    // same corner with no map data paints its bend through it.
    expect(paintNear(frame, corner.node, 6)).toBe(0);
    expect(paintNear(frameAt(profile, CORNER - 20), corner.node, 6)).toBeGreaterThan(0);
  });

  it('draws a right turn at a crossroads with all four arms, each way not taken at its own width', () => {
    const corridor = corridorOf(junctionStreets(corner, true), corner.origin);
    const frame = frameAt(profile, CORNER + 20, corridor);
    const surface = surfaceAt(frame, corner.node);
    expect(surface, 'the junction surface').toBeDefined();
    const halves = armHalves(surface as SideRoad);
    expect(halves.slice(0, 2)).toEqual([ROAD_HALF, ROAD_HALF]);
    expect([...halves.slice(2)].sort()).toEqual(
      [SIDE_ROAD_WIDTHS.service / 2, SIDE_ROAD_WIDTHS.minor / 2].sort(),
    );
    expect(paintNear(frame, corner.node, 6)).toBe(0);
  });

  it('keeps a curve with no mapped junction a smooth bend: two streets meeting end to end are no junction', () => {
    const streets = [
      street([out(corner.node, corner.south, 300), corner.node]),
      street([corner.node, out(corner.node, corner.east, 300)]),
    ];
    const frame = frameAt(profile, CORNER - 20, corridorOf(streets, corner.origin));
    expect(surfacesIn(frame)).toEqual([]);
    expect(paintNear(frame, corner.node, 6)).toBeGreaterThan(0);
    // And with no streets mapped at all.
    expect(surfacesIn(frameAt(profile, CORNER - 20, corridorOf([], corner.origin)))).toEqual([]);
  });

  it('counts a street mapped twice, as two tiles’ overlapping copies are, as one way', () => {
    // A bend: the two streets meet end to end, each read twice, one copy cut a metre short of the node's next vertex.
    const streets = [
      street([out(corner.node, corner.south, 300), corner.node]),
      street([
        out(corner.node, corner.south, 120),
        out(corner.node, corner.south, 40),
        corner.node,
      ]),
      street([corner.node, out(corner.node, corner.east, 300)]),
      street([corner.node, out(corner.node, corner.east, 7), out(corner.node, corner.east, 90)]),
    ];
    const corridor = corridorOf(streets, corner.origin);
    expect(courseJunctionsTurned(corridor, profile, corner.origin, 0, 3_000)).toEqual([]);
  });

  it('draws one junction where two nodes of it are found within a few metres, the nearer the route’s', () => {
    // The crossroads mapped again three metres off, as a second tile's copy quantized apart.
    const streets = [
      ...junctionStreets(corner, true),
      ...junctionStreets(corner, true, { x: 2, z: 2 }),
    ];
    const corridor = corridorOf(streets, corner.origin);
    const found = courseJunctionsTurned(corridor, profile, corner.origin, 0, 3_000);
    expect(found).toHaveLength(1);
    const node = localGroundPosition(corner.origin, (found[0] as (typeof found)[number]).position);
    const near = (at: Point): number =>
      nearestOnDrawnRoad(profile, corner.origin, at.x, at.z, 50)?.distance ?? 50;
    const other = { x: corner.node.x + 2, z: corner.node.z + 2 };
    const nearer = near(corner.node) <= near(other) ? corner.node : other;
    expect(node.x).toBeCloseTo(nearer.x, 2);
    expect(node.z).toBeCloseTo(nearer.z, 2);
  });

  it('draws no surface where the route rides straight through a crossroads', () => {
    const straight = northRoute(3_000, () => 0);
    const origin = corridorOrigin(straight);
    const node = localGroundPosition(origin, positionAt(straight, CORNER));
    const south = cornerOf(straight).south;
    const east = { x: -south.z, z: south.x };
    const streets = [
      street([out(node, south, 300), node, out(node, back(south), 300)]),
      street([out(node, back(east), 300), node, out(node, east, 300)]),
    ];
    const corridor = corridorOf(streets, origin);
    expect(courseJunctionsTurned(corridor, straight, origin, 0, 3_000)).toEqual([]);
    expect(surfacesIn(frameAt(straight, CORNER - 20, corridor))).toEqual([]);
  });

  it('hands the scene the junction at its node, its way taken and its ways not taken', () => {
    const corridor = corridorOf(junctionStreets(corner, true), corner.origin);
    const found = courseJunctionsTurned(corridor, profile, corner.origin, 0, 3_000);
    expect(found).toHaveLength(1);
    const [junction] = found as [(typeof found)[number]];
    expect(junction.junction).toBeGreaterThan(CORNER - 5);
    expect(junction.junction).toBeLessThan(CORNER + 5);
    const node = localGroundPosition(corner.origin, junction.position);
    expect(node.x).toBeCloseTo(corner.node.x, 2);
    expect(node.z).toBeCloseTo(corner.node.z, 2);
    const heading = (toward: (typeof junction.taken)['toward']): Point => {
      const there = localGroundPosition(corner.origin, toward);
      return { x: (there.x - node.x) / 15, z: (there.z - node.z) / 15 };
    };
    const taken = heading(junction.taken.toward);
    expect(taken.x).toBeCloseTo(corner.east.x, 2);
    expect(taken.z).toBeCloseTo(corner.east.z, 2);
    const ways = junction.ways.map((way) => heading(way.toward));
    expect(ways).toHaveLength(2);
    for (const way of ways) expect(Math.hypot(way.x, way.z)).toBeCloseTo(1, 2);
    // West and north: neither the way in nor the way taken.
    expect(ways.some((way) => way.x * corner.east.x + way.z * corner.east.z < -0.99)).toBe(true);
    expect(ways.some((way) => way.x * corner.south.x + way.z * corner.south.z < -0.99)).toBe(true);
    // The same array every call, though the ride builds its origin afresh each frame.
    expect(courseJunctionsTurned(corridor, profile, corridorOrigin(profile), 0, 3_000)).toBe(found);
    expect(courseJunctionsTurned(corridor, profile, corridorOrigin(profile), 0, 3_000)).toBe(found);
  });
});

describe('the surface is the same object frame to frame — #4364', () => {
  it('hands the renderer the same junction surface on two consecutive frames', () => {
    const corner = cornerOf(plannerCornerRoute(90, 'right'));
    const corridor = corridorOf(junctionStreets(corner, true), corner.origin);
    const profile = plannerCornerRoute(90, 'right');
    const first = surfacesIn(frameAt(profile, CORNER - 20, corridor));
    const second = surfacesIn(frameAt(profile, CORNER - 20, corridor));
    expect(first).toHaveLength(1);
    expect(second[0]).toBe(first[0]);
  });
});

describe('a recorded course’s track wanders off its streets — #4364', () => {
  it('still matches the junction from a track jittered round the corner', () => {
    const jittered = jitteredJunctionRoute(90, 'right', 6);
    const corner = cornerOf(plannerCornerRoute(90, 'right'));
    // The jittered route starts where the planner's does: one frame for both.
    expect(corridorOrigin(jittered)).toEqual(corner.origin);
    const corridor = corridorOf(junctionStreets(corner, false), corner.origin);
    expect(surfaceAt(frameAt(jittered, CORNER - 20, corridor), corner.node)).toBeDefined();
  });

  it('matches a node off the route inside the matching distance, and not one outside it', () => {
    const profile = plannerCornerRoute(90, 'right');
    const corner = cornerOf(profile);
    // Off the corner diagonally outwards: north and east of it.
    const outward = { x: corner.east.x - corner.south.x, z: corner.east.z - corner.south.z };
    const length = Math.hypot(outward.x, outward.z);
    const shifted = (metresOff: number): { node: Point; corridor: WorldCorridor } => {
      const shift = {
        x: (outward.x / length) * metresOff,
        z: (outward.z / length) * metresOff,
      };
      return {
        node: { x: corner.node.x + shift.x, z: corner.node.z + shift.z },
        corridor: corridorOf(junctionStreets(corner, true, shift), corner.origin),
      };
    };
    // How far each shift puts the node from the road drawn, which cuts the corner.
    const offRoad = (metresOff: number): number => {
      const { node } = shifted(metresOff);
      return nearestOnDrawnRoad(profile, corner.origin, node.x, node.z, 100)?.distance ?? 100;
    };
    let insideShift = 0;
    while (offRoad(insideShift + 0.5) < COURSE_JUNCTION_MATCH_METRES - 0.5) insideShift += 0.5;
    let outsideShift = insideShift;
    while (offRoad(outsideShift) <= COURSE_JUNCTION_MATCH_METRES + 0.5) outsideShift += 0.5;
    const inside = shifted(insideShift);
    const outside = shifted(outsideShift);
    // Not vacuous: the node inside is well off the route, as a wandering track leaves it.
    expect(offRoad(insideShift)).toBeGreaterThan(COURSE_JUNCTION_MATCH_METRES - 1);
    expect(surfaceAt(frameAt(profile, CORNER - 20, inside.corridor), inside.node)).toBeDefined();
    expect(surfacesIn(frameAt(profile, CORNER - 20, outside.corridor))).toEqual([]);
  });
});

/** A square loop of `side` metres, clockwise from its first corner, sampled every 10 m. */
function squareLoop(side: number): RouteProfile {
  const metresPerDegreeLongitude = 111_320 * Math.cos((FIXTURE_LATITUDE * Math.PI) / 180);
  const points: RoutePoint[] = [];
  const legs = [
    [0, 1],
    [1, 0],
    [0, -1],
    [-1, 0],
  ] as const;
  let east = 0;
  let north = 0;
  for (const [stepEast, stepNorth] of legs) {
    for (let along = 0; along < side; along += 10) {
      points.push({
        position: geographicPosition(
          degreesLatitude(FIXTURE_LATITUDE + north / 111_320),
          degreesLongitude(-0.12 + east / metresPerDegreeLongitude),
        ),
        elevation: altitudeMetres(0),
      });
      east += stepEast * 10;
      north += stepNorth * 10;
    }
  }
  return routeProfile(points, { loop: true });
}

describe('a course lapping a loop — #4364', () => {
  it('draws the junction on every lap, at that lap’s odometer reading', () => {
    const loop = squareLoop(500);
    const total = loop.totalDistance as number;
    const corner = cornerOf(loop, 500);
    const corridor = corridorOf(junctionStreets(corner, false), corner.origin);
    const first = courseJunctionsTurned(corridor, loop, corner.origin, 0, 900);
    expect(first).toHaveLength(1);
    const lap = courseJunctionsTurned(corridor, loop, corner.origin, total, total + 900);
    expect(lap).toHaveLength(1);
    expect((lap[0]?.junction ?? 0) - (first[0]?.junction ?? 0)).toBeCloseTo(total, 6);
    // A view across the line reads both laps' junctions, each at its own reading.
    const across = courseJunctionsTurned(corridor, loop, corner.origin, total - 100, total + 900);
    expect(across.map((each) => each.junction)).toEqual([first[0]?.junction, lap[0]?.junction]);
    // The same objects each frame on that lap.
    expect(courseJunctionsTurned(corridor, loop, corner.origin, total, total + 900)).toBe(lap);
    const frame = frameAt(loop, total + 480, corridor);
    expect(surfaceAt(frame, corner.node), 'the second lap’s surface').toBeDefined();
    expect(paintNear(frame, corner.node, 6)).toBe(0);
  });
});

/**
 * {@link plannerCornerRoute}'s right turn ridden there and back — #4414: the
 * return is the outbound's own points in reverse, as a planner's out-and-back
 * is the same streets twice, so the route turns through the corner's junction
 * on both passes: in from the south and out east, then in from the east and
 * out south.
 */
function outAndBackCorner(): RouteProfile {
  const metresPerDegreeLongitude = 111_320 * Math.cos((FIXTURE_LATITUDE * Math.PI) / 180);
  const out: RoutePoint[] = [];
  for (let along = 0; along <= 3_000 + 1e-9; along += 25) {
    const past = Math.max(0, along - CORNER);
    out.push({
      position: geographicPosition(
        degreesLatitude(FIXTURE_LATITUDE + Math.min(along, CORNER) / 111_320),
        degreesLongitude(-0.12 + past / metresPerDegreeLongitude),
      ),
      elevation: altitudeMetres(0),
    });
  }
  return routeProfile([...out, ...out.slice(0, -1).reverse()], { loop: false });
}

describe('a junction turned through twice is drawn on both passes — #4414', () => {
  const profile = outAndBackCorner();
  const total = profile.totalDistance as number;
  /** Where the return pass turns through the corner, metres along. */
  const RETURN = total - CORNER;
  const corner = cornerOf(profile);
  const corridor = corridorOf(junctionStreets(corner, false), corner.origin);

  it('draws the junction surface on the way out and on the way back, each with its own ways', () => {
    // Not vacuous: both passes come through the node on the one drawn road.
    expect(RETURN - CORNER).toBeGreaterThan(2 * 400);
    const outbound = surfaceAt(frameAt(profile, CORNER - 20, corridor), corner.node);
    const inbound = surfaceAt(frameAt(profile, RETURN - 20, corridor), corner.node);
    expect(outbound, 'the way out’s surface').toBeDefined();
    expect(inbound, 'the way back’s surface').toBeDefined();
    expect(inbound).not.toBe(outbound);
    // Each pass: its way in and its way taken at the road's width, the T's west arm at a minor street's.
    const widths = [ROAD_HALF, ROAD_HALF, SIDE_ROAD_WIDTHS.minor / 2];
    expect(armHalves(outbound as SideRoad)).toEqual(widths);
    expect(armHalves(inbound as SideRoad)).toEqual(widths);
  });

  it('hands the scene one junction a pass, each taking its own way out', () => {
    const found = courseJunctionsTurned(corridor, profile, corner.origin, 0, total);
    expect(found).toHaveLength(2);
    const [out, back] = found as [(typeof found)[number], (typeof found)[number]];
    expect(Math.abs(out.junction - CORNER)).toBeLessThan(5);
    expect(Math.abs(back.junction - RETURN)).toBeLessThan(5);
    const taken = (junction: (typeof found)[number]): Point => {
      const there = localGroundPosition(corner.origin, junction.taken.toward);
      return { x: (there.x - corner.node.x) / 15, z: (there.z - corner.node.z) / 15 };
    };
    // Out east on the way out; out south, back the way the ride came, on the way back.
    expect(taken(out).x).toBeCloseTo(corner.east.x, 2);
    expect(taken(out).z).toBeCloseTo(corner.east.z, 2);
    expect(taken(back).x).toBeCloseTo(corner.south.x, 2);
    expect(taken(back).z).toBeCloseTo(corner.south.z, 2);
  });
});

describe('every pass of the drawn road near a point — #4414', () => {
  it('answers each pass of an out-and-back, in route order', () => {
    const profile = outAndBackCorner();
    const corner = cornerOf(profile);
    const passes = passesOnDrawnRoad(profile, corner.origin, corner.node.x, corner.node.z, 12);
    expect(passes).toHaveLength(2);
    expect(Math.abs((passes[0]?.along ?? 0) - CORNER)).toBeLessThan(5);
    expect(Math.abs((passes[1]?.along ?? 0) - (profile.totalDistance - CORNER))).toBeLessThan(5);
    // Each pass's answer is where that pass is nearest, the cut corner a few metres off the
    // node on each; the nearer of the two is the one nearestOnDrawnRoad gives.
    const nearest = nearestOnDrawnRoad(profile, corner.origin, corner.node.x, corner.node.z, 12);
    for (const pass of passes) expect(pass.distance).toBeCloseTo(nearest?.distance ?? -1, 1);
    expect(Math.min(...passes.map((pass) => pass.distance))).toBe(nearest?.distance);
  });

  it('answers a road passing once as nearestOnDrawnRoad does, and none out of reach', () => {
    const profile = plannerCornerRoute(90, 'right');
    const corner = cornerOf(profile);
    const at = { x: corner.node.x + 3, z: corner.node.z - 4 };
    expect(passesOnDrawnRoad(profile, corner.origin, at.x, at.z, 12)).toEqual([
      nearestOnDrawnRoad(profile, corner.origin, at.x, at.z, 12),
    ]);
    expect(
      passesOnDrawnRoad(profile, corner.origin, corner.node.x + 500, corner.node.z, 12),
    ).toEqual([]);
  });

  it('counts a loop’s line, where its last segment runs on into its first, as one pass', () => {
    const loop = squareLoop(500);
    const origin = corridorOrigin(loop);
    const start = localGroundPosition(origin, positionAt(loop, 0));
    const passes = passesOnDrawnRoad(loop, origin, start.x, start.z, 12);
    expect(passes).toHaveLength(1);
    // The drawn road cuts the square's corner a few metres inside it.
    expect(passes[0]?.distance).toBeLessThan(6);
  });
});
