// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **A route ride over a mapped bridge draws its parapets** — #4451.
 *
 * Until then `scene.ts` handed the mapped spans to the bridge belt on an
 * open-world view only, so a circuit, a preset or an imported route crossed a
 * mapped bridge as plain road on the ground. `open-world/real-water.test.ts`
 * rides the open world's own fixture as a route; this file rides routes built
 * as routes are: a line longer than a whole-view reading reaches, a loop on
 * its second lap, a bend, a sag, and a road with nothing mapped as a bridge.
 *
 * Every measure is read off the frame `sceneFrame` hands the renderer, and the
 * belt's own draw is read off `three-renderer.ts` §`BridgeBelt`.
 */

import { elevationAt, metres, type RouteProfile } from '@onyourleft/domain';
import { NO_ROAD_FIELDS, type StreetGrade } from '@onyourleft/map-features';
import { describe, expect, it } from 'vitest';

import { NO_LAND_CLASS } from './land-class';
import {
  ROUTE_SPAN_BLOCK_STEPS,
  SPAN_BOW_METRES,
  SPAN_FOOT_METRES,
  SPAN_SAMPLE_METRES,
  riddenSpans,
  routeBridgeSpans,
  withSpanParapets,
} from './mapped-spans';
import type { SceneFrame } from './port';
import { nearestOnDrawnRoad } from './road-grid';
import {
  RAIL_DROP_METRES,
  roadsidePlacement,
  type ParapetSpan,
  type RoadsideSite,
} from './roadside-safety';
import { circuitRoute, longRollingRoute, northRoute } from './route-fixtures-testing';
import { scatterSeed } from './scatter';
import { sceneFrame } from './scene';
import { atStartLine } from './simulation';
import {
  ROAD_WIDTH_METRES,
  corridorOrigin,
  drawnRoadPosition,
  type CorridorOrigin,
} from './terrain';
import { BridgeBelt } from './three-renderer';
import {
  BRIDGE_HALF_SPAN_METRES,
  COPING_DEPTH_METRES,
  MAXIMUM_BRIDGE_PARTS,
  PARAPET_HEIGHT_METRES,
  PARAPET_THICKNESS_METRES,
  bridgeParts,
  waterways,
  type BridgePart,
} from './waterways';
import type { CorridorStreet, WorldCorridor } from './world-data/corridor';

/** A mapped street along `profile`'s own drawn road from `from` to `to`, a vertex every 10 m. */
function streetAlong(
  profile: RouteProfile,
  from: number,
  to: number,
  grade: StreetGrade,
): CorridorStreet {
  const origin = corridorOrigin(profile);
  const line: number[] = [];
  const steps = Math.max(1, Math.round((to - from) / 10));
  for (let step = 0; step <= steps; step += 1) {
    const at = drawnRoadPosition(profile, origin, from + ((to - from) * step) / steps);
    line.push(at.x, at.z);
  }
  return {
    ...NO_ROAD_FIELDS,
    kind: 'minor_road',
    kindDetail: 'residential',
    grade,
    line: Float32Array.from(line),
  };
}

function corridorOf(profile: RouteProfile, streets: readonly CorridorStreet[]): WorldCorridor {
  return {
    routeId: 'mapped-spans-route-fixture',
    origin: corridorOrigin(profile),
    covered: () => true,
    coveredBoxes: [],
    landUse: [],
    buildings: [],
    paths: [],
    streets,
  };
}

function frameAt(profile: RouteProfile, distance: number, world?: WorldCorridor): SceneFrame {
  const start = atStartLine(profile);
  return sceneFrame({
    profile,
    origin: corridorOrigin(profile),
    state: { ...start, ride: { ...start.ride, distance: metres(distance) } },
    ...(world === undefined ? {} : { worldCorridor: world }),
  });
}

/** A span's parapet walls: the thickness of a wall, and carried into the ground. */
const spanWalls = (parts: readonly BridgePart[]): BridgePart[] =>
  parts.filter(
    (part) =>
      part.finish === undefined &&
      part.width === PARAPET_THICKNESS_METRES &&
      Math.abs(part.height - (PARAPET_HEIGHT_METRES + 0.1 + SPAN_FOOT_METRES)) < 1e-9,
  );

const copings = (parts: readonly BridgePart[]): BridgePart[] =>
  parts.filter((part) => part.finish === undefined && part.height === COPING_DEPTH_METRES);

interface Station {
  /** Where along the route, on the stretch nearest the wall. */
  readonly along: number;
  /** How far the wall's road face is from the road's middle. */
  readonly face: number;
  /** Which side of the road: 1 its right. */
  readonly side: number;
  /** The wall's foot and top over the road there. */
  readonly foot: number;
  readonly top: number;
}

/** A wall read every half metre along it, against the road it stands beside. */
function stationsOf(profile: RouteProfile, origin: CorridorOrigin, wall: BridgePart): Station[] {
  const stations: Station[] = [];
  const flat = Math.hypot(wall.axisX, wall.axisZ);
  for (let t = -wall.length / 2; t <= wall.length / 2 + 1e-9; t += 0.5) {
    const x = wall.x + wall.axisX * t;
    const z = wall.z + wall.axisZ * t;
    const y = wall.y + wall.axisY * t;
    const near = nearestOnDrawnRoad(profile, origin, x, z, 20);
    if (near === undefined) throw new Error('a wall off the road');
    const road = elevationAt(profile, metres(near.along)) - origin.elevation;
    // The box's height stands square to its axis: plumb, it is 1/flat as tall.
    const half = wall.height / 2 / flat;
    stations.push({
      along: near.along,
      face: Math.abs(near.lateral) - wall.width / 2,
      side: Math.sign(near.lateral),
      foot: y - half - road,
      top: y + half - road,
    });
  }
  return stations;
}

/** Each place, every 2 m from `from` to `to`, that no wall on `side` stands beside. */
function bare(stations: readonly Station[], side: number, from: number, to: number): number[] {
  const open: number[] = [];
  for (let along = from; along <= to; along += 2) {
    if (!stations.some((at) => at.side === side && Math.abs(at.along - along) <= 0.6)) {
      open.push(along);
    }
  }
  return open;
}

/** A level road due north with a dip in it: 3 m down over 20 m to 1 080 m, and up again. */
const ROLLING = northRoute(
  3_000,
  (along) => 40 - 3 * Math.max(0, 1 - Math.abs(along - 1_080) / 20),
);
const BRIDGE = { from: 1_000, to: 1_160 };
const TUNNEL = { from: 1_500, to: 1_580 };

describe('a route ride over a mapped bridge draws its parapets — #4451', () => {
  const origin = corridorOrigin(ROLLING);
  const world = corridorOf(ROLLING, [
    streetAlong(ROLLING, 0, BRIDGE.from, 'ground'),
    streetAlong(ROLLING, BRIDGE.from, BRIDGE.to, 'bridge'),
    streetAlong(ROLLING, BRIDGE.to, TUNNEL.from, 'ground'),
    streetAlong(ROLLING, TUNNEL.from, TUNNEL.to, 'tunnel'),
  ]);
  /** The same map with nothing on a bridge: the tunnel alone. */
  const noBridge = corridorOf(ROLLING, [
    streetAlong(ROLLING, 0, TUNNEL.from, 'ground'),
    streetAlong(ROLLING, TUNNEL.from, TUNNEL.to, 'tunnel'),
  ]);

  it('stands a wall and its coping along both edges of the ridden deck, on the route’s own heights', () => {
    // Non-vacuity: this route has no stream of its own near the bridge.
    const ways = waterways(ROLLING, scatterSeed(ROLLING), NO_LAND_CLASS);
    expect(
      ways.crossings.filter(
        (crossing) => crossing.distance > BRIDGE.from - 50 && crossing.distance < BRIDGE.to + 50,
      ),
    ).toStrictEqual([]);
    const bridges = frameAt(ROLLING, BRIDGE.from - 40, world).water.bridges;
    const walls = spanWalls(bridges);
    const stations = walls.flatMap((wall) => stationsOf(ROLLING, origin, wall));
    for (const side of [1, -1]) {
      expect(
        bare(stations, side, BRIDGE.from + SPAN_SAMPLE_METRES, BRIDGE.to - SPAN_SAMPLE_METRES),
      ).toStrictEqual([]);
    }
    for (const station of stations) {
      // On the ridden deck: no further along the road than the mapped bridge runs.
      expect(station.along).toBeGreaterThanOrEqual(BRIDGE.from - SPAN_SAMPLE_METRES - 0.5);
      expect(station.along).toBeLessThanOrEqual(BRIDGE.to + SPAN_SAMPLE_METRES + 0.5);
      // Beside the carriageway, at its edge.
      expect(station.face).toBeGreaterThan(ROAD_WIDTH_METRES / 2 - 0.01);
      expect(station.face).toBeLessThan(ROAD_WIDTH_METRES / 2 + 0.05);
      // At the road's own height there: about a parapet's height over it.
      expect(station.top).toBeGreaterThan(PARAPET_HEIGHT_METRES - 0.25);
      expect(station.top).toBeLessThan(PARAPET_HEIGHT_METRES + 0.25);
    }
    // A coping on every wall, and nothing in the overpasses' concrete.
    expect(copings(bridges)).toHaveLength(walls.length);
    expect(bridges.filter((part) => part.finish !== undefined)).toStrictEqual([]);
    // Control: the same ride with no corridor draws none of it.
    expect(spanWalls(frameAt(ROLLING, BRIDGE.from - 40).water.bridges)).toStrictEqual([]);
  });

  it('carries each wall into the ground, so none stands clear of a road that sags under it', () => {
    const walls = spanWalls(frameAt(ROLLING, BRIDGE.from - 40, world).water.bridges);
    const stations = walls.flatMap((wall) => stationsOf(ROLLING, origin, wall));
    expect(stations.length).toBeGreaterThan(100);
    for (const station of stations) expect(station.foot).toBeLessThan(0);
    // Non-vacuity: at the sag the road is further under the wall's chord than
    // the 10 cm a stream bridge's wall is sunk, so without the foot it stood clear.
    const clear = Math.max(...stations.map((station) => station.foot + SPAN_FOOT_METRES));
    expect(clear).toBeGreaterThan(0.02);
  });

  it('leaves the ride’s height and the route’s elevation as they were', () => {
    const readings = (): number[] => {
      const heights: number[] = [];
      for (let along = BRIDGE.from - 100; along <= BRIDGE.to + 100; along += 5) {
        heights.push(elevationAt(ROLLING, metres(along)));
      }
      return heights;
    };
    const before = readings();
    for (const rider of [BRIDGE.from - 40, BRIDGE.from + 30, BRIDGE.to - 10]) {
      const drawn = frameAt(ROLLING, rider, world);
      const plain = frameAt(ROLLING, rider, noBridge);
      // Non-vacuity: the two frames differ by the parapets.
      expect(spanWalls(drawn.water.bridges).length).toBeGreaterThan(0);
      expect(spanWalls(plain.water.bridges)).toStrictEqual([]);
      expect(drawn.markers).toStrictEqual(plain.markers);
      expect(drawn.camera).toStrictEqual(plain.camera);
      expect(drawn.corridor.centre).toStrictEqual(plain.corridor.centre);
      // The rider is on the road, at the route's height.
      const marker = drawn.markers[0];
      expect(marker?.y).toBeCloseTo(elevationAt(ROLLING, metres(rider)) - origin.elevation, 6);
    }
    expect(readings()).toStrictEqual(before);
  });

  it('draws exactly what it drew where the route has no mapped bridge: no portal at a mapped tunnel', () => {
    for (const rider of [BRIDGE.from - 40, TUNNEL.from - 60, TUNNEL.from + 20]) {
      const seen = frameAt(ROLLING, rider, noBridge);
      // What the belt was handed before #4451: the streams' own bridges alone.
      const ways = waterways(ROLLING, scatterSeed(ROLLING), NO_LAND_CLASS);
      expect(seen.water.bridges).toStrictEqual(bridgeParts(ROLLING, origin, seen.corridor, ways));
      const bareMap = frameAt(ROLLING, rider, corridorOf(ROLLING, []));
      expect(seen.guardRails).toStrictEqual(bareMap.guardRails);
      expect(seen.markerPosts).toStrictEqual(bareMap.markerPosts);
    }
    expect(
      routeBridgeSpans(noBridge, ROLLING, origin, TUNNEL.from - 100, TUNNEL.to + 100),
    ).toStrictEqual([]);
  });

  it('stands no marker post and no guard rail along a mapped span, and takes no tunnel for a parapet', () => {
    const within = (frame: SceneFrame): number =>
      [...(frame.markerPosts ?? []), ...(frame.guardRails ?? [])].filter((post) => {
        const near = nearestOnDrawnRoad(ROLLING, origin, post.x, post.z, 20);
        return near !== undefined && near.along > BRIDGE.from + 6 && near.along < BRIDGE.to - 6;
      }).length;
    expect(within(frameAt(ROLLING, BRIDGE.from - 40, world))).toBe(0);
    // Control: with the same stretch mapped on the ground, posts stand along it.
    expect(within(frameAt(ROLLING, BRIDGE.from - 40, noBridge))).toBeGreaterThan(0);
    const decks = [{ from: 10, to: 34 }];
    expect(withSpanParapets(decks, [{ from: 500, to: 580, grade: 'tunnel' }])).toBe(decks);
    expect(
      withSpanParapets(decks, [
        { from: 500, to: 580, grade: 'tunnel' },
        { from: 700, to: 760, grade: 'bridge' },
      ]),
    ).toStrictEqual([
      { from: 10, to: 34 },
      { from: 700, to: 760, level: true },
    ]);
  });

  it('stands no rail on the approach to a mapped span, and ends a rail of the road’s own at its parapet', () => {
    const site = (bridges: readonly ParapetSpan[], falls: boolean): RoadsideSite => ({
      from: 0,
      to: 400,
      dropAt: (along) => (falls && along <= 150 ? RAIL_DROP_METRES + 1 : 0),
      curvatureAt: () => 0,
      clearAt: () => true,
      kerbedAt: () => false,
      bridges,
    });
    const span = withSpanParapets([], [{ from: 151, to: 250, grade: 'bridge' }]);
    // Level ground all the way: no rail anywhere, where a stream's bridge has one each way.
    expect(roadsidePlacement(site(span, false)).rails).toStrictEqual([]);
    expect(
      roadsidePlacement(site([{ from: 151, to: 250 }], false)).rails.length,
    ).toBeGreaterThanOrEqual(2);
    // A fall beside the road up to the span: the rail runs to the parapet's end and no further.
    const rails = roadsidePlacement(site(span, true)).rails;
    expect(rails.length).toBeGreaterThan(0);
    for (const rail of rails) {
      expect(rail.to).toBe(151);
      expect(rail.parapetTo).toBe(true);
    }
  });

  it('draws the whole bridge from one instanced box, inside the belt’s boxes', () => {
    const long = corridorOf(ROLLING, [streetAlong(ROLLING, 600, 1_400, 'bridge')]);
    const belt = new BridgeBelt();
    try {
      for (const rider of [560, 800, 1_000, 1_380]) {
        const bridges = frameAt(ROLLING, rider, long).water.bridges;
        expect(spanWalls(bridges).length).toBeGreaterThan(0);
        expect(bridges.length).toBeLessThanOrEqual(MAXIMUM_BRIDGE_PARTS);
        belt.update(bridges);
        // One draw for every part: the stone box's, and nothing in the other.
        expect(belt.mesh.count).toBe(bridges.length);
        expect(belt.mesh.visible).toBe(true);
        expect(belt.overpassMesh.count).toBe(0);
        expect(belt.overpassMesh.visible).toBe(false);
      }
      // The parapets nearest the rider are the ones the boxes are spent on.
      const walls = spanWalls(frameAt(ROLLING, 1_000, long).water.bridges);
      const alongs = walls.flatMap((wall) =>
        stationsOf(ROLLING, origin, wall).map((station) => station.along),
      );
      expect(Math.min(...alongs)).toBeLessThan(1_000);
      expect(Math.max(...alongs)).toBeGreaterThan(1_100);
    } finally {
      belt.dispose();
    }
  });
});

describe('a route’s mapped bridges are found wherever on it they are — #4451', () => {
  it('finds a bridge 45 km along a route, where a whole-view reading finds none', () => {
    const long = longRollingRoute(48_000);
    const origin = corridorOrigin(long);
    const world = corridorOf(long, [
      streetAlong(long, 45_000, 45_100, 'bridge'),
      streetAlong(long, 46_000, 46_080, 'tunnel'),
    ]);
    // Control: 4 096 steps of a 48 km route are 11.7 m apart, further than two
    // steps of one span may be, so the open world's reading finds nothing.
    expect(riddenSpans(world, long, origin)).toStrictEqual([]);
    const spans = routeBridgeSpans(world, long, origin, 44_900, 46_200);
    expect(spans).toHaveLength(1);
    const [span] = spans;
    expect(span?.grade).toBe('bridge');
    expect(Math.abs((span?.from ?? 0) - 45_000)).toBeLessThanOrEqual(SPAN_SAMPLE_METRES);
    expect(Math.abs((span?.to ?? 0) - 45_100)).toBeLessThanOrEqual(SPAN_SAMPLE_METRES);
    // And the frame there has its parapets.
    expect(spanWalls(frameAt(long, 44_980, world).water.bridges).length).toBeGreaterThan(0);
  });

  it('answers the same spans until the view passes into another block, and finds a span whole from either side', () => {
    const origin = corridorOrigin(ROLLING);
    const world = corridorOf(ROLLING, [streetAlong(ROLLING, BRIDGE.from, BRIDGE.to, 'bridge')]);
    const block = ROUTE_SPAN_BLOCK_STEPS * SPAN_SAMPLE_METRES;
    const first = routeBridgeSpans(world, ROLLING, origin, 10, 400);
    expect(routeBridgeSpans(world, ROLLING, origin, 60, 450)).toBe(first);
    const next = routeBridgeSpans(world, ROLLING, origin, 10 + block, 400 + block);
    expect(next).not.toBe(first);
    // The bridge is found whole from a view that ends before it and one inside it.
    for (const spans of [first, next, routeBridgeSpans(world, ROLLING, origin, 1_050, 1_100)]) {
      expect(spans).toHaveLength(1);
      expect(Math.abs((spans[0]?.from ?? 0) - BRIDGE.from)).toBeLessThanOrEqual(SPAN_SAMPLE_METRES);
      expect(Math.abs((spans[0]?.to ?? 0) - BRIDGE.to)).toBeLessThanOrEqual(SPAN_SAMPLE_METRES);
      // The same span each time, to the step: its pieces are counted from its ends.
      expect(spans).toStrictEqual(first);
    }
    // No span from a stretch shorter than a span's least length, nor from a
    // bridge that crosses the road.
    const stray = corridorOf(ROLLING, [streetAlong(ROLLING, 2_001, 2_002, 'bridge')]);
    expect(routeBridgeSpans(stray, ROLLING, origin, 1_900, 2_100)).toStrictEqual([]);
    const across = drawnRoadPosition(ROLLING, origin, 2_200);
    const over = corridorOf(ROLLING, [
      {
        ...streetAlong(ROLLING, 0, 10, 'bridge'),
        line: Float32Array.from([across.x - 40, across.z, across.x + 40, across.z]),
      },
    ]);
    expect(routeBridgeSpans(over, ROLLING, origin, 2_100, 2_300)).toStrictEqual([]);
  });

  it('answers a loop’s bridge on the lap asked for, and one across the loop’s start as one span', () => {
    const loop = circuitRoute(300, () => 12);
    const origin = corridorOrigin(loop);
    const total: number = loop.totalDistance;
    // 40 m before the start line to 60 m past it.
    const world = corridorOf(loop, [streetAlong(loop, total - 40, total + 60, 'bridge')]);
    for (const lap of [1, 2, 5]) {
      const spans = routeBridgeSpans(
        world,
        loop,
        origin,
        lap * total - 150,
        lap * total + 150,
      ).filter((span) => span.to > lap * total - 150 && span.from < lap * total + 150);
      expect(spans).toHaveLength(1);
      expect(Math.abs((spans[0]?.from ?? 0) - (lap * total - 40))).toBeLessThanOrEqual(
        SPAN_SAMPLE_METRES,
      );
      expect(Math.abs((spans[0]?.to ?? 0) - (lap * total + 60))).toBeLessThanOrEqual(
        SPAN_SAMPLE_METRES,
      );
    }
    // And the frame on the second lap stands its walls across the start line.
    const walls = spanWalls(frameAt(loop, 2 * total - 70, world).water.bridges);
    const alongs = walls.flatMap((wall) =>
      stationsOf(loop, origin, wall).map((station) => station.along),
    );
    expect(alongs.some((along) => along > total - 35)).toBe(true);
    expect(alongs.some((along) => along < 50)).toBe(true);
  });

  it('cuts a loop’s span at a stream’s own bridge on the second lap too', () => {
    // A circuit with one valley floor, half way round: the stream's bridge stands there.
    const loop = circuitRoute(300, (along) => 40 + 25 * Math.cos(along / 300));
    const origin = corridorOrigin(loop);
    const total: number = loop.totalDistance;
    const ways = waterways(loop, scatterSeed(loop), NO_LAND_CLASS);
    const stream = ways.crossings[0]?.distance ?? Number.NaN;
    expect(stream).toBeGreaterThan(200);
    expect(stream).toBeLessThan(total - 200);
    const world = corridorOf(loop, [streetAlong(loop, stream - 80, stream + 80, 'bridge')]);
    for (const lap of [0, 1]) {
      const bridges = frameAt(loop, lap * total + stream - 110, world).water.bridges;
      const walls = spanWalls(bridges);
      // Non-vacuity: the span's walls are drawn either side of the stream's bridge.
      expect(walls.length).toBeGreaterThanOrEqual(8);
      const deck = BRIDGE_HALF_SPAN_METRES - 1;
      for (const wall of walls) {
        for (const station of stationsOf(loop, origin, wall)) {
          expect(Math.abs(station.along - stream)).toBeGreaterThan(deck);
        }
      }
    }
  });
});

describe('a span’s parapet keeps off the carriageway round a bend — #4451', () => {
  it('cuts its pieces shorter where the road bows off their chord', () => {
    // A level circle of 30 m: a 12 m chord of it bows 0.6 m.
    const bend = circuitRoute(30, () => 12);
    const origin = corridorOrigin(bend);
    const world = corridorOf(bend, [streetAlong(bend, 40, 100, 'bridge')]);
    const walls = spanWalls(frameAt(bend, 30, world).water.bridges);
    expect(walls.length).toBeGreaterThan(0);
    let into = 0;
    for (const wall of walls) {
      // A piece of the bend is no longer than half the 12 m a straight one is.
      expect(wall.length).toBeLessThan(8);
      for (const station of stationsOf(bend, origin, wall)) {
        into = Math.max(into, ROAD_WIDTH_METRES / 2 - station.face);
      }
    }
    // No wall's road face further into the carriageway than the bow allowed.
    expect(into).toBeLessThanOrEqual(SPAN_BOW_METRES + 0.02);
    // Control: the straight bridge's pieces are not cut.
    const straight = corridorOf(ROLLING, [streetAlong(ROLLING, 1_200, 1_260, 'bridge')]);
    const whole = spanWalls(frameAt(ROLLING, 1_180, straight).water.bridges);
    expect(whole).toHaveLength(10);
    for (const wall of whole) expect(wall.length).toBeGreaterThan(11.9);
  });
});
