// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **No bridge's wall across the mouth of what joins the road** — #4821.
 *
 * The owner rode past a side street on 2026-12-24 with a bridge's stone wall
 * standing straight across its mouth. Every case here is a made-up road and
 * made-up streets, and every measure is read off the frame `sceneFrame` hands
 * the renderer: the walls' own boxes against the side roads' own triangles
 * (`parapet-mouths-testing.ts`).
 */

import {
  altitudeMetres,
  degreesLatitude,
  degreesLongitude,
  geographicPosition,
  metres,
  routeProfile,
  type GeographicPosition,
  type RouteProfile,
} from '@onyourleft/domain';
import {
  METRES_PER_DEGREE_LATITUDE,
  NO_ROAD_FIELDS,
  type PathFeature,
  type StreetGrade,
} from '@onyourleft/map-features';
import { describe, expect, it } from 'vitest';

import { footprintPlans } from './footprint-buildings';
import { besideRoad, houseStreetFixture, ringBeside } from './footprint-fixtures-testing';
import type { TurnedJunction } from './junction-surface';
import { landClassMask } from './land-class';
import { mappedBuildingsOf } from './mapped-buildings';
import {
  NO_WALL_GAPS,
  joined,
  outside,
  type WallGaps,
  type WallSide,
  type WallStretch,
} from './wall-gaps';
import { riddenSpanParts, routeBridgeSpans } from './mapped-spans';
import { MOUTH_CORNER_METRES, WALL_LEAST_METRES, wallGaps, type WallSite } from './parapet-mouths';
import { isWall, standingOnSideRoads } from './parapet-mouths-testing';
import type { SideRoad } from './cross-streets';
import type { SceneFrame } from './port';
import { nearestOnDrawnRoad } from './road-grid';
import { clearRunsUnderRiddenBridge } from './street-grades';
import {
  RAIL_DROP_METRES,
  roadsidePlacement,
  wallsOutside,
  type RoadsideSite,
} from './roadside-safety';
import {
  bentValleyRoute,
  circuitRoute,
  hillRoute,
  northRoute,
  valleyRoute,
} from './route-fixtures-testing';
import { scatterSeed } from './scatter';
import { sceneFrame, type SceneInput } from './scene';
import { atStartLine } from './simulation';
import { corridorOrigin, drawnRoadPosition, roadCorridor } from './terrain';
import { BridgeBelt } from './three-renderer';
import { CENSUS_RIDES } from './trees-on-surfaces-rides-testing';
import {
  COPING_DEPTH_METRES,
  COPING_OVERHANG_METRES,
  MAXIMUM_BRIDGE_PARTS,
  PARAPET_THICKNESS_METRES,
  WALL_SLIVER_METRES,
  bridgeParts,
  waterways,
  type BridgePart,
} from './waterways';
import { NO_LAND_CLASS } from './land-class';
import type { CorridorStreet, WorldCorridor } from './world-data/corridor';

type Place = readonly [along: number, lateral: number];

/** A mapped street through `places` beside the drawn road. */
function street(
  profile: RouteProfile,
  places: readonly Place[],
  grade: StreetGrade = 'ground',
  kindDetail = 'residential',
): CorridorStreet {
  const origin = corridorOrigin(profile);
  return {
    ...NO_ROAD_FIELDS,
    kind: 'minor_road',
    kindDetail,
    grade,
    line: Float32Array.from(
      places.flatMap(([along, lateral]) => besideRoad(profile, origin, along, lateral)),
    ),
  };
}

/** The ridden road's own street from `from` to `to`, a vertex every 10 m, `lateral` off it. */
function own(
  profile: RouteProfile,
  from: number,
  to: number,
  grade: StreetGrade,
  lateral = 0,
): CorridorStreet {
  const steps = Math.max(1, Math.round((to - from) / 10));
  const places = Array.from({ length: steps + 1 }, (_, step): Place => [
    from + ((to - from) * step) / steps,
    lateral,
  ]);
  return street(profile, places, grade);
}

/** A side street that ends on the road's middle at `along`: a T. */
const joining = (profile: RouteProfile, along: number, side: WallSide, lean = 0): CorridorStreet =>
  street(profile, [
    [along, 0],
    [along + lean, side * 90],
  ]);

function path(
  profile: RouteProfile,
  places: readonly Place[],
  kindDetail = 'footway',
): PathFeature {
  return { kind: 'path', kindDetail, line: street(profile, places).line };
}

function corridorOf(
  profile: RouteProfile,
  streets: readonly CorridorStreet[],
  more: Partial<WorldCorridor> = {},
): WorldCorridor {
  return {
    routeId: 'parapet-mouths-fixture',
    origin: corridorOrigin(profile),
    covered: () => true,
    coveredBoxes: [],
    landUse: [],
    buildings: [],
    paths: [],
    streets,
    ...more,
  };
}

function frameAt(
  profile: RouteProfile,
  distance: number,
  world: WorldCorridor | undefined,
  more: Partial<SceneInput> = {},
): SceneFrame {
  const start = atStartLine(profile);
  return sceneFrame({
    profile,
    origin: corridorOrigin(profile),
    state: { ...start, ride: { ...start.ride, distance: metres(distance) } },
    ...(world === undefined ? {} : { worldCorridor: world }),
    ...more,
  });
}

/** The stretches of the road, in route distance, `frame` has a wall along on `side`: walls and copings agree. */
function wallsOn(profile: RouteProfile, frame: SceneFrame, side: WallSide): readonly WallStretch[] {
  const origin = corridorOrigin(profile);
  const read = (coping: boolean): readonly WallStretch[] =>
    joined(
      frame.water.bridges
        .filter((part) => isWall(part) && (part.height === COPING_DEPTH_METRES) === coping)
        .flatMap((part) => {
          const ends = [-1, 1].map((end) => {
            const t = (end * part.length) / 2;
            return nearestOnDrawnRoad(
              profile,
              origin,
              part.x + part.axisX * t,
              part.z + part.axisZ * t,
              20,
            );
          });
          const [a, b] = ends;
          if (a === undefined || b === undefined) throw new Error('a wall off the road');
          if (Math.sign(a.lateral) !== side) return [];
          // A centimetre longer each way, so two pieces that meet are one wall.
          return [
            {
              from: Math.min(a.along, b.along) - 0.01,
              to: Math.max(a.along, b.along) + 0.01,
            },
          ];
        }),
    );
  const walls = read(false);
  const copings = read(true);
  expect(copings).toHaveLength(walls.length);
  walls.forEach((wall, index) => {
    expect(copings[index]?.from).toBeCloseTo(wall.from, 1);
    expect(copings[index]?.to).toBeCloseTo(wall.to, 1);
  });
  return walls;
}

/** Half a minor street's width and the corner: how far from its middle a wall ends. */
const MINOR_MOUTH = 5.5 / 2 + MOUTH_CORNER_METRES;

/** A level road due north, and a mapped bridge along it. */
const LEVEL = northRoute(3_000, () => 40);
const BRIDGE = { from: 1_000, to: 1_160 };
const RIDER = BRIDGE.from - 40;

/** {@link LEVEL}'s own street, on a bridge over {@link BRIDGE}. */
const RIDDEN: readonly CorridorStreet[] = [
  own(LEVEL, 0, BRIDGE.from, 'ground'),
  own(LEVEL, BRIDGE.from, BRIDGE.to, 'bridge'),
  own(LEVEL, BRIDGE.to, 2_980, 'ground'),
];

const onBridge = (
  streets: readonly CorridorStreet[],
  more: Partial<WorldCorridor> = {},
): WorldCorridor => corridorOf(LEVEL, [...RIDDEN, ...streets], more);

/** One wall the whole length of the bridge on `side`, to a sample of the road each end. */
function expectWhole(frame: SceneFrame, side: WallSide): void {
  const walls = wallsOn(LEVEL, frame, side);
  expect(walls).toHaveLength(1);
  expect(Math.abs((walls[0]?.from ?? 0) - BRIDGE.from)).toBeLessThan(5.1);
  expect(Math.abs((walls[0]?.to ?? 0) - BRIDGE.to)).toBeLessThan(5.1);
}

/** The one opening between two walls on `side`, `from` to `to`, each within `within` metres. */
function expectOpening(
  frame: SceneFrame,
  side: WallSide,
  from: number,
  to: number,
  within = 0.4,
): void {
  const walls = wallsOn(LEVEL, frame, side);
  expect(walls).toHaveLength(2);
  expect(Math.abs((walls[0]?.to ?? 0) - from)).toBeLessThan(within);
  expect(Math.abs((walls[1]?.from ?? 0) - to)).toBeLessThan(within);
}

const arms = (frame: SceneFrame): number =>
  frame.sideRoads.filter((road) => road.junction.source === 'mapped').length;

describe('a side street joins the road on its mapped bridge — #4821', () => {
  it('leaves its mouth open on its own side, and the wall whole on the other', () => {
    for (const side of [1, -1] as const) {
      const frame = frameAt(LEVEL, RIDER, onBridge([joining(LEVEL, 1_080, side)]));
      expect(arms(frame)).toBe(1);
      expect(standingOnSideRoads(frame)).toStrictEqual([]);
      expectOpening(frame, side, 1_080 - MINOR_MOUTH, 1_080 + MINOR_MOUTH);
      expectWhole(frame, side === 1 ? -1 : 1);
    }
    // Control: with no side street, both walls are whole.
    const plain = frameAt(LEVEL, RIDER, onBridge([]));
    expectWhole(plain, 1);
    expectWhole(plain, -1);
  });

  it('opens it clear of both corners where the street leaves at a slant', () => {
    const world = onBridge([joining(LEVEL, 1_080, 1, 90)]);
    const frame = frameAt(LEVEL, RIDER, world);
    expect(arms(frame)).toBe(1);
    expect(standingOnSideRoads(frame)).toStrictEqual([]);
    const [before, after] = wallsOn(LEVEL, frame, 1);
    // 45°: the street is √2 as wide along the road's edge as square across it, and half a
    // metre further on at the coping's outer edge than at the wall's road face.
    expect((after?.from ?? 0) - (before?.to ?? 0)).toBeGreaterThan(
      5.5 * Math.SQRT2 + 2 * MOUTH_CORNER_METRES + 0.5,
    );
    expect((after?.from ?? 0) - (before?.to ?? 0)).toBeLessThan(16);
  });

  it('opens it at the bridge’s very end and just past it, with no stub left', () => {
    for (const along of [BRIDGE.to, BRIDGE.to + 3, BRIDGE.to - 7, BRIDGE.from, BRIDGE.from + 6]) {
      const frame = frameAt(LEVEL, RIDER, onBridge([joining(LEVEL, along, 1)]));
      expect(arms(frame)).toBe(1);
      expect(standingOnSideRoads(frame)).toStrictEqual([]);
      const walls = wallsOn(LEVEL, frame, 1);
      expect(walls).toHaveLength(1);
      const atEnd = along > 1_080;
      const wall = walls[0] as WallStretch;
      // The bridge's other end is where it was, and this one stops before the mouth.
      if (atEnd) expect(wall.to).toBeLessThan(along - MINOR_MOUTH + 0.4);
      else expect(wall.from).toBeGreaterThan(along + MINOR_MOUTH - 0.4);
      expect(wall.to - wall.from).toBeGreaterThan(130);
      expectWhole(frame, -1);
    }
    // Control: a street well past the end touches nothing.
    expectWhole(frameAt(LEVEL, RIDER, onBridge([joining(LEVEL, BRIDGE.to + 20, 1)])), 1);
  });

  it('leaves no short stub between two mouths, and a wall that is long enough', () => {
    // 14 m apart: 14 − 2 × 3.75 = 6.5 m of wall, which stands; 10 m apart: 2.5 m, which does not.
    const walled = (apart: number): readonly WallStretch[] => {
      const world = onBridge([joining(LEVEL, 1_060, 1), joining(LEVEL, 1_060 + apart, 1)]);
      const frame = frameAt(LEVEL, RIDER, world);
      expect(standingOnSideRoads(frame)).toStrictEqual([]);
      return wallsOn(LEVEL, frame, 1);
    };
    const long = walled(14);
    expect(long).toHaveLength(3);
    expect((long[1]?.to ?? 0) - (long[1]?.from ?? 0)).toBeGreaterThan(WALL_LEAST_METRES);
    expect(walled(10.5)).toHaveLength(2);
  });

  it('opens a driveway’s mouth at a driveway’s width', () => {
    const drive = street(
      LEVEL,
      [
        [1_080, 0],
        [1_080, 60],
      ],
      'ground',
      'driveway',
    );
    const frame = frameAt(LEVEL, RIDER, onBridge([drive]));
    expect(arms(frame)).toBe(1);
    expect(standingOnSideRoads(frame)).toStrictEqual([]);
    expectOpening(frame, 1, 1_080 - 2.75, 1_080 + 2.75);
  });

  it('opens a farm track’s', () => {
    const track = path(
      LEVEL,
      [
        [1_080, 0],
        [1_080, -90],
      ],
      'track',
    );
    const frame = frameAt(LEVEL, RIDER, onBridge([], { paths: [track] }));
    expect(frame.sideRoads.some((road) => road.junction.source === 'unpaved')).toBe(true);
    expect(standingOnSideRoads(frame)).toStrictEqual([]);
    expect(wallsOn(LEVEL, frame, -1)).toHaveLength(2);
    expectWhole(frame, 1);
  });

  it('keeps the opening where it is as the rider comes up to it, inside the belt’s boxes', () => {
    const world = onBridge([joining(LEVEL, 1_080, 1), joining(LEVEL, 1_120, -1)]);
    const belt = new BridgeBelt();
    try {
      const first = wallsOn(LEVEL, frameAt(LEVEL, RIDER, world), 1);
      for (const rider of [RIDER + 30, 1_010, 1_060, 1_079]) {
        const frame = frameAt(LEVEL, rider, world);
        expect(standingOnSideRoads(frame)).toStrictEqual([]);
        const walls = wallsOn(LEVEL, frame, 1);
        expect(walls).toHaveLength(2);
        expect(walls[0]?.to).toBeCloseTo(first[0]?.to ?? 0, 6);
        expect(walls[1]?.from).toBeCloseTo(first[1]?.from ?? 0, 6);
        belt.update(frame.water.bridges);
        expect(belt.mesh.count).toBe(frame.water.bridges.length);
        expect(belt.overpassMesh.visible).toBe(false);
      }
      // A bridge longer than the belt has boxes for, a street every 40 m of it.
      const many = corridorOf(LEVEL, [
        own(LEVEL, 600, 1_800, 'bridge'),
        ...Array.from({ length: 28 }, (_, index) =>
          joining(LEVEL, 640 + index * 40, index % 2 === 0 ? 1 : -1),
        ),
      ]);
      for (const rider of [620, 900, 1_210]) {
        const frame = frameAt(LEVEL, rider, many);
        expect(frame.water.bridges.length).toBeLessThanOrEqual(MAXIMUM_BRIDGE_PARTS);
        expect(frame.water.bridges.length).toBeGreaterThan(MAXIMUM_BRIDGE_PARTS - 16);
        expect(standingOnSideRoads(frame)).toStrictEqual([]);
      }
    } finally {
      belt.dispose();
    }
  });

  it('opens it on a loop’s second lap, and round a bend', () => {
    const loop = circuitRoute(60, () => 12);
    const total: number = loop.totalDistance;
    const world = corridorOf(loop, [
      own(loop, 60, 160, 'bridge'),
      joining(loop, 110, -1),
      // And one across the start line, where a mouth is on two laps at once.
      own(loop, total - 30, total + 30, 'bridge'),
      joining(loop, 0.5, -1),
    ]);
    for (const rider of [40, total + 40, total - 45, 2 * total - 45]) {
      const frame = frameAt(loop, rider, world);
      expect(frame.water.bridges.filter(isWall).length).toBeGreaterThan(8);
      expect(arms(frame)).toBeGreaterThan(0);
      expect(standingOnSideRoads(frame)).toStrictEqual([]);
    }
  });
});

describe('a short budget on a bend — #4821', () => {
  it('runs no wall on to a piece there is no room for', () => {
    const loop = circuitRoute(60, () => 12);
    const origin = corridorOrigin(loop);
    const world = corridorOf(loop, [own(loop, 20, 180, 'bridge')]);
    // This lap's: they are found for every lap of the block of road asked for.
    const spans = routeBridgeSpans(world, loop, origin, 0, 200).filter(
      (span) => span.from > 0 && span.to < 200,
    );
    expect(spans).toHaveLength(1);
    const ways = waterways(loop, scatterSeed(loop), NO_LAND_CLASS);
    const corridor = roadCorridor(loop, origin, 60);
    const gaps: WallGaps = { right: [{ from: 70, to: 78 }], left: [{ from: 70, to: 78 }] };
    const laid = (room: number): readonly BridgePart[] =>
      riddenSpanParts(loop, origin, corridor, spans, ways, 20, room, gaps);
    const every = laid(MAXIMUM_BRIDGE_PARTS);
    let shorter = 0;
    for (let room = 4; room < every.length; room += 4) {
      const some = laid(room);
      expect(some.length).toBeLessThanOrEqual(room);
      // Nearest first, so what is drawn is what the whole draws, but for the
      // last piece's own end, which has nothing to run on to and is shorter.
      const last = some.slice(-4).map((part) => part.length);
      const whole = every.slice(some.length - 4, some.length).map((part) => part.length);
      last.forEach((length, index) => {
        expect(length).toBeLessThanOrEqual((whole[index] as number) + 1e-9);
        if (length < (whole[index] as number) - 1e-3) shorter += 1;
      });
    }
    expect(shorter).toBeGreaterThan(4);
  });
});

describe('what passes under or over the bridge is no junction — #4821', () => {
  const through = (along: number, lean = 0): CorridorStreet =>
    street(LEVEL, [
      [along - lean, -90],
      [along + lean, 90],
    ]);

  it('leaves the wall unbroken over a street that passes under it, and draws no junction there', () => {
    const frame = frameAt(LEVEL, RIDER, onBridge([through(1_085)]));
    expectWhole(frame, 1);
    expectWhole(frame, -1);
    expect(arms(frame)).toBe(0);
    // The street is still drawn, up to the verge on each side, and not from a stub's end.
    const nearby = frame.sideRoads.filter((road) => road.junction.source === 'street');
    const laterals = nearby.flatMap((road) =>
      Array.from({ length: road.segments.length / 2 }, (_, index) => {
        const near = nearestOnDrawnRoad(
          LEVEL,
          corridorOrigin(LEVEL),
          road.segments[index * 2] as number,
          road.segments[index * 2 + 1] as number,
          200,
        );
        return near !== undefined && Math.abs(near.along - 1_085) < 5 ? near.lateral : Infinity;
      }),
    );
    expect(Math.min(...laterals.filter((lateral) => lateral > 0))).toBeLessThan(15);
    expect(Math.max(...laterals.filter((lateral) => lateral < 0))).toBeGreaterThan(-15);
  });

  it('takes it for a crossroads where the two share a vertex, or cross at the bridge’s end', () => {
    const node = street(LEVEL, [
      [1_080, -90],
      [1_080, 0],
      [1_080, 90],
    ]);
    for (const crossing of [
      node,
      through(BRIDGE.to),
      through(BRIDGE.to - 2),
      through(BRIDGE.from),
    ]) {
      const frame = frameAt(LEVEL, RIDER, onBridge([crossing]));
      expect(arms(frame)).toBe(1);
      expect(standingOnSideRoads(frame)).toStrictEqual([]);
    }
    const frame = frameAt(LEVEL, RIDER, onBridge([node]));
    expectOpening(frame, 1, 1_080 - MINOR_MOUTH, 1_080 + MINOR_MOUTH);
    expectOpening(frame, -1, 1_080 - MINOR_MOUTH, 1_080 + MINOR_MOUTH);
    // Control: the same street across the road on the ground is a crossroads, as it was.
    expect(arms(frameAt(LEVEL, RIDER, corridorOf(LEVEL, [through(1_085)])))).toBe(1);
  });

  it('takes it for a crossroads where the map kept the vertex on one of the two lines only', () => {
    // A straight bridge comes out of the tiles as its two ends, and the
    // junction's vertex is gone from it (ADR 0091, spike 0040 §3).
    const straight = street(
      LEVEL,
      [
        [BRIDGE.from, 0],
        [BRIDGE.to, 0],
      ],
      'bridge',
    );
    const world = (bridge: CorridorStreet, crossing: CorridorStreet): WorldCorridor =>
      corridorOf(LEVEL, [
        RIDDEN[0] as CorridorStreet,
        bridge,
        RIDDEN[2] as CorridorStreet,
        crossing,
      ]);
    const kept = (lean: number): CorridorStreet =>
      street(LEVEL, [
        [1_080, -90],
        [1_080, 0],
        [1_080 + lean, 90],
      ]);
    for (const [bridge, crossing] of [
      // The street's own vertex, straight through it and bending at it.
      [straight, kept(0)],
      [straight, kept(30)],
      // And the bridge's alone, which has one every 10 m.
      [RIDDEN[1] as CorridorStreet, through(1_080)],
    ] as const) {
      const frame = frameAt(LEVEL, RIDER, world(bridge, crossing));
      expect(arms(frame)).toBe(1);
      expect(standingOnSideRoads(frame)).toStrictEqual([]);
      expect(wallsOn(LEVEL, frame, 1)).toHaveLength(2);
      expectOpening(frame, -1, 1_080 - MINOR_MOUTH, 1_080 + MINOR_MOUTH);
    }
    // ⚠️ What the map cannot tell apart: with the vertex gone from both, or the
    // street's nearest one off the bridge, it passes under.
    const beside = street(LEVEL, [
      [1_080, -90],
      [1_080, 2],
      [1_080, 90],
    ]);
    for (const crossing of [through(1_080), beside]) {
      const under = frameAt(LEVEL, RIDER, world(straight, crossing));
      expect(arms(under)).toBe(0);
      expectWhole(under, 1);
      expectWhole(under, -1);
    }
  });

  it('leaves it unbroken over a railway under the road, and under an overpass', () => {
    const rail = {
      kindDetail: 'rail' as const,
      grade: 'ground' as const,
      line: through(1_085).line,
    };
    const under = frameAt(LEVEL, RIDER, onBridge([], { rails: [rail] }));
    expect(under.sideRoads.some((road) => road.junction.source === 'rail')).toBe(true);
    expectWhole(under, 1);
    expectWhole(under, -1);
    // A railway on a bridge over the road, and another that does cross at grade, at the bridge's end.
    const level = { ...rail, line: through(BRIDGE.to + 0.5).line };
    const both = [{ ...rail, grade: 'bridge' as const }, level];
    for (const rails of [both.slice(0, 1), both]) {
      const above = frameAt(LEVEL, RIDER, onBridge([], { rails }));
      for (const side of [1, -1] as const) expect(wallsOn(LEVEL, above, side)).toHaveLength(1);
    }
    const over = frameAt(
      LEVEL,
      RIDER,
      onBridge([
        street(
          LEVEL,
          [
            [1_085, -60],
            [1_085, 60],
          ],
          'bridge',
        ),
      ]),
    );
    expect(over.water.bridges.some((part) => part.finish !== undefined)).toBe(true);
    expect(
      wallsOn(
        LEVEL,
        {
          ...over,
          water: {
            ...over.water,
            bridges: over.water.bridges.filter((part) => part.finish === undefined),
          },
        },
        1,
      ),
    ).toHaveLength(1);
  });
});

/** {@link LEVEL}'s street with its bridge as the tiles leave a straight one: its two ends (spike 0040 §3). */
const STRAIGHT: readonly CorridorStreet[] = [
  RIDDEN[0] as CorridorStreet,
  street(
    LEVEL,
    [
      [BRIDGE.from, 0],
      [BRIDGE.to, 0],
    ],
    'bridge',
  ),
  RIDDEN[2] as CorridorStreet,
];

const onStraightBridge = (
  streets: readonly CorridorStreet[],
  more: Partial<WorldCorridor> = {},
): WorldCorridor => corridorOf(LEVEL, [...STRAIGHT, ...streets], more);

/** Nothing joins the road on the bridge: no arm, and both walls whole. */
function expectUnder(world: WorldCorridor): void {
  const frame = frameAt(LEVEL, RIDER, world);
  expect(frame.sideRoads.filter((road) => road.junction.source !== 'street')).toHaveLength(0);
  expectWhole(frame, 1);
  expectWhole(frame, -1);
}

describe('a crossroads on the bridge that lost its vertex from both lines — #4832', () => {
  const crossing = street(LEVEL, [
    [1_080, -90],
    [1_080, 90],
  ]);
  const signalAt = (along: number, lateral: number) => {
    const [x, z] = besideRoad(LEVEL, corridorOrigin(LEVEL), along, lateral);
    return { signals: [{ kind: 'traffic_signals' as const, x, z }] };
  };

  it('is one where a mapped traffic signal stands on both lines', () => {
    for (const [along, lateral] of [
      [1_080, 0],
      // The most a tile's grid and its simplifying leave the node off a line.
      [1_080.6, -0.6],
    ] as const) {
      const frame = frameAt(LEVEL, RIDER, onStraightBridge([crossing], signalAt(along, lateral)));
      expect(arms(frame)).toBe(1);
      expect(standingOnSideRoads(frame)).toStrictEqual([]);
      expectOpening(frame, 1, 1_080 - MINOR_MOUTH, 1_080 + MINOR_MOUTH);
      expectOpening(frame, -1, 1_080 - MINOR_MOUTH, 1_080 + MINOR_MOUTH);
    }
  });

  it('passes under with no signal, or one on the street or the bridge alone', () => {
    expectUnder(onStraightBridge([crossing]));
    // A stop line on the street below, and a signal along the bridge.
    expectUnder(onStraightBridge([crossing], signalAt(1_080, 5)));
    expectUnder(onStraightBridge([crossing], signalAt(1_085, 0)));
  });

  it('is one where a street stops at the bridge on both sides', () => {
    // End to end on the bridge's own line, whose vertex is gone; and each
    // short of it, with nothing between that carries the one on to the other.
    for (const short of [0, 0.6, 3.5]) {
      const halves = [-1, 1].map((side) =>
        street(LEVEL, [
          [1_080, side * 90],
          [1_080, side * short],
        ]),
      );
      const frame = frameAt(LEVEL, RIDER, onStraightBridge(halves));
      expect(arms(frame)).toBe(1);
      expect(standingOnSideRoads(frame)).toStrictEqual([]);
      expect(wallsOn(LEVEL, frame, 1)).toHaveLength(2);
      expect(wallsOn(LEVEL, frame, -1)).toHaveLength(2);
    }
  });
});

describe('a line that ends near the bridge and goes on as another — #4832', () => {
  /** Pieces of one straight street across the road at 1 085 m, each `from` to `to` metres off it. */
  const pieces = (
    ...cuts: readonly (readonly [from: number, to: number, grade?: StreetGrade])[]
  ): readonly CorridorStreet[] =>
    cuts.map(([from, to, grade]) =>
      street(
        LEVEL,
        [
          [1_085, from],
          [1_085, to],
        ],
        grade,
      ),
    );

  it.each<readonly [string, readonly CorridorStreet[]]>([
    ['its tags change short of the bridge', pieces([-90, -5], [-5, 90])],
    [
      'its tags change a metre and a half past it, drawn the other way',
      pieces([90, 1.5], [1.5, -90]),
    ],
    ['a tile’s edge runs over a tile’s edge', pieces([-90, 4.6], [-24, 90])],
    ['both tiles’ lines end within the road’s reach', pieces([-90, 3], [-3, 90])],
    ['a piece is shorter than the road is wide', pieces([-90, -5], [-5, 4], [4, 90])],
    ['it is mapped in a tunnel under the bridge', pieces([-90, -6], [-6, 6, 'tunnel'], [6, 90])],
  ])('passes under where %s', (_, streets) => {
    expectUnder(onStraightBridge(streets));
    expectUnder(onBridge(streets));
  });

  it('and so does a farm track or a footway', () => {
    for (const detail of ['track', 'footway']) {
      const cut = [
        [-60, -5],
        [-5, 60],
      ].map(([from, to]) =>
        path(
          LEVEL,
          [
            [1_085, from as number],
            [1_085, to as number],
          ],
          detail,
        ),
      );
      expectUnder(onStraightBridge([], { paths: cut }));
      // Control: the one half alone joins the road.
      const joins = frameAt(LEVEL, RIDER, onStraightBridge([], { paths: cut.slice(1) }));
      expect(wallsOn(LEVEL, joins, 1)).toHaveLength(2);
    }
  });

  it.each<readonly [string, readonly CorridorStreet[]]>([
    ['for as wide as the road', pieces([-90, -6], [-6, 6, 'bridge'], [6, 90])],
    ['from one side of it on', pieces([-90, -5], [-5, 90, 'bridge'])],
  ])('and joins nothing where it goes on on a bridge of its own, %s — #4841', (_, streets) => {
    for (const world of [onStraightBridge(streets), onBridge(streets)]) {
      const frame = frameAt(LEVEL, RIDER, world);
      // Its own deck is drawn as an overpass's is: a road with no arm, and walls that are
      // not the ridden bridge's.
      expect(frame.sideRoads.flatMap(({ junction }) => junction.arms)).toStrictEqual([]);
      const { bridges } = frame.water;
      const ridden = {
        ...frame,
        water: { ...frame.water, bridges: bridges.filter((part) => part.finish === undefined) },
      };
      expectWhole(ridden, 1);
      expectWhole(ridden, -1);
    }
  });

  it('and is a crossroads where the line it goes on as meets the bridge — #4841', () => {
    const [near] = pieces([-90, -5]) as [CorridorStreet];
    const goesOn = (grade: StreetGrade, ...places: readonly Place[]): CorridorStreet =>
      street(LEVEL, [[1_085, -5], ...places, [1_085, 90]], grade);
    const [x, z] = besideRoad(LEVEL, corridorOrigin(LEVEL), 1_085, 0);
    const signals = { signals: [{ kind: 'traffic_signals' as const, x, z }] };
    for (const world of [
      // Its vertex on the bridge, on the ground or on a bridge of its own.
      onStraightBridge([near, goesOn('ground', [1_085, 0])]),
      onStraightBridge([near, goesOn('bridge', [1_085, 0])]),
      // No vertex, and the junction's own signal.
      onStraightBridge([near, goesOn('ground')], signals),
    ]) {
      const frame = frameAt(LEVEL, RIDER, world);
      expect(arms(frame)).toBeGreaterThan(0);
      expect(standingOnSideRoads(frame)).toStrictEqual([]);
      expect(wallsOn(LEVEL, frame, -1)).toHaveLength(2);
    }
    // Both of its walls, where the line that goes on is drawn from the road too.
    const both = frameAt(LEVEL, RIDER, onStraightBridge([near, goesOn('ground', [1_085, 0])]));
    expect(wallsOn(LEVEL, both, 1)).toHaveLength(2);
    // Control: with neither, it passes under.
    expectUnder(onStraightBridge([near, goesOn('ground')]));
  });

  it('and a mapped pedestrian crossing of the road carries nothing on: it lies on it — #4841', () => {
    const halves = pieces([-90, -5], [5, 90]);
    const between = (kindDetail: string): Partial<WorldCorridor> => ({
      paths: [
        path(
          LEVEL,
          [
            [1_085, -5],
            [1_085, 5],
          ],
          kindDetail,
        ),
      ],
    });
    const frame = frameAt(LEVEL, RIDER, onStraightBridge(halves, between('crossing')));
    expect(arms(frame)).toBe(1);
    expect(standingOnSideRoads(frame)).toStrictEqual([]);
    for (const side of [1, -1] as const) expect(wallsOn(LEVEL, frame, side)).toHaveLength(2);
    // Control: a footway there does, and the three pass under.
    expectUnder(onStraightBridge(halves, between('footway')));
    // Mapped as two, by an island in the road, it is still one.
    for (const island of [0, 2]) {
      const two = [
        [-5, island],
        [island, 5],
      ].map(([from, to]) =>
        path(
          LEVEL,
          [
            [1_085, from as number],
            [1_085, to as number],
          ],
          'crossing',
        ),
      );
      expect(arms(frameAt(LEVEL, RIDER, onStraightBridge(halves, { paths: two })))).toBe(1);
    }
    // And so does the street itself, whole, with the crossing drawn over it.
    const whole = onStraightBridge(pieces([-90, -5], [-5, 90]), between('crossing'));
    expect(arms(frameAt(LEVEL, RIDER, whole))).toBe(0);
  });

  it('and one beside the road carries a way on under it, a footway or a street — #4841', () => {
    const across = (from: number, to: number, kindDetail?: string): PathFeature =>
      path(
        LEVEL,
        [
          [1_085, from],
          [1_085, to],
        ],
        kindDetail,
      );
    for (const side of [1, -1]) {
      const crossing = across(side * -6, side * -14, 'crossing');
      const beyond = across(side * -14, side * -60);
      const footway = across(side * 60, side * -6);
      expectUnder(onStraightBridge([], { paths: [footway, crossing, beyond] }));
      expectUnder(onStraightBridge(pieces([side * 60, side * -6]), { paths: [crossing, beyond] }));
      // Control: without it the footway joins the road.
      const cut = frameAt(LEVEL, RIDER, onStraightBridge([], { paths: [footway, beyond] }));
      expect(wallsOn(LEVEL, cut, 1)).toHaveLength(2);
    }
  });

  it('and so does one too long to be a crossing, whatever it is mapped as — #4841', () => {
    const long = path(
      LEVEL,
      [
        [1_085, -5],
        [1_085, 200],
      ],
      'crossing',
    );
    expectUnder(onStraightBridge(pieces([-90, -5]), { paths: [long] }));
  });

  it('and one between two passes of the road, which crosses neither — #4841', () => {
    // North over the bridge, round, and north again 14 m to its right.
    const profile = routeProfile(
      (
        [
          [900, 0],
          [1_250, 0],
          [1_250, 150],
          [850, 150],
          [850, 14],
          [1_200, 14],
        ] as const
      ).map(([along, lateral]) => ({
        position: placeBeside(along, lateral),
        elevation: altitudeMetres(40),
      })),
      { loop: false },
    );
    const origin = corridorOrigin(profile);
    const across = (from: number, to: number, kindDetail?: string): PathFeature =>
      path(
        profile,
        [
          [185, from],
          [185, to],
        ],
        kindDetail,
      );
    const footway = across(-60, 5);
    const points = Array.from({ length: 27 }, (_, index) =>
      besideRoad(profile, origin, 185, -60 + index * 2.5),
    );
    const isUnder = (...paths: readonly PathFeature[]): boolean => {
      const world = corridorOf(profile, [own(profile, 100, 260, 'bridge')], { paths });
      const on = Uint8Array.from(points, ([x, z]) =>
        nearestOnDrawnRoad(profile, origin, x, z, 8) === undefined ? 0 : 1,
      );
      clearRunsUnderRiddenBridge(world, profile, origin, footway.line, points.flat(), on, 8);
      return !on.includes(1);
    };
    expect(isUnder(footway, across(5, 9, 'crossing'), across(9, 60))).toBe(true);
    // Control: a footway that stops there joins the road.
    expect(isUnder(footway)).toBe(false);
  });

  it('is followed over the straightest of the lines that go on from there', () => {
    const slip = street(LEVEL, [
      [1_085, -5],
      [1_088, -1.5],
    ]);
    expectUnder(onStraightBridge([...pieces([-90, -5], [-5, 90]), slip]));
    expectUnder(onStraightBridge([slip, ...pieces([-90, -5], [-5, 90])]));
  });

  it('wherever on the map the bridge is, and not only beside the start', () => {
    // The road 26 m off the map's middle line: an end 7 m from it is in the
    // next of the 32 m cells the streets are filed in, where no bridge is.
    const places: readonly Place[] = [
      [900, 0],
      [910, 13],
      [930, 26],
      ...Array.from({ length: 60 }, (_, index): Place => [940 + index * 10, 26]),
    ];
    for (const side of [1, -1]) {
      const profile = routeProfile(
        places.map(([along, lateral]) => ({
          position: placeBeside(along, side * lateral),
          elevation: altitudeMetres(40),
        })),
        { loop: false },
      );
      const bridge = { from: 150, to: 310 };
      const cut = [-90, 7, 90, -7, -90].slice(side === 1 ? 0 : 2);
      const halves = [
        [cut[0], cut[1]],
        [cut[1], cut[2]],
      ].map(([from, to]) =>
        street(profile, [
          [235, from as number],
          [235, to as number],
        ]),
      );
      const world = corridorOf(profile, [
        street(
          profile,
          [
            [bridge.from, 0],
            [bridge.to, 0],
          ],
          'bridge',
        ),
        ...halves,
      ]);
      expect(arms(frameAt(profile, 100, world))).toBe(0);
      // Control: the longer half alone joins the road.
      const joins = corridorOf(profile, [
        world.streets[0] as CorridorStreet,
        halves[1] as CorridorStreet,
      ]);
      expect(arms(frameAt(profile, 100, joins))).toBe(1);
    }
  });

  it('at a slant too, over one long line, whichever way that is drawn — #4841', () => {
    // 45°, so it runs through several of the 32 m cells the ways are filed in.
    for (const lean of [1, -1]) {
      for (let along = 1_050; along <= 1_110; along += 10) {
        const at = (lateral: number): Place => [along + lean * lateral, lateral];
        const near = street(LEVEL, [at(-90), at(-5)]);
        const whole = [at(-100), at(100)];
        for (const far of [whole, [...whole].reverse()]) {
          const frame = frameAt(LEVEL, RIDER, onStraightBridge([near, street(LEVEL, far)]));
          expect(arms(frame), `${String(along)} m, ${String(lean)}`).toBe(0);
        }
        // Control: the near one alone joins the road.
        expect(arms(frameAt(LEVEL, RIDER, onStraightBridge([near])))).toBe(1);
      }
    }
  });

  it('joins the road where nothing carries it straight on across the bridge', () => {
    const [near] = pieces([-90, -5]) as [CorridorStreet];
    const turning = street(LEVEL, [
      [1_085, -5],
      [1_100, -3],
      [1_100, 90],
    ]);
    const stops = pieces([-5, -2]);
    for (const others of [[], [turning], stops]) {
      const frame = frameAt(LEVEL, RIDER, onStraightBridge([near, ...others]));
      expect(arms(frame)).toBeGreaterThan(0);
      expect(standingOnSideRoads(frame)).toStrictEqual([]);
      expect(wallsOn(LEVEL, frame, -1)).toHaveLength(2);
    }
  });
});

describe('a hostile map’s bridge costs no more than it must — #4832', () => {
  const origin = corridorOrigin(LEVEL);
  /** What {@link clearRunsUnderRiddenBridge} makes of `line`, whose points are its own 2 m apart: whether it is under. */
  const isUnder = (
    world: WorldCorridor,
    line: ArrayLike<number>,
    from: number,
    to: number,
    along = 1_085,
  ): boolean => {
    const points = Array.from({ length: Math.round((to - from) / 2) + 1 }, (_, index) =>
      besideRoad(LEVEL, origin, along, from + index * 2),
    );
    const on = Uint8Array.from(points, ([x, z]) =>
      nearestOnDrawnRoad(LEVEL, origin, x, z, 8) === undefined ? 0 : 1,
    );
    expect(on).toContain(1);
    clearRunsUnderRiddenBridge(world, LEVEL, origin, line, points.flat(), on, 8);
    return !on.includes(1);
  };

  it('reads the street once, however many segments the bridge has', () => {
    const readsBeside = (vertices: number): number => {
      const bridge = street(
        LEVEL,
        Array.from({ length: vertices }, (_, index): Place => [
          BRIDGE.from + ((BRIDGE.to - BRIDGE.from) * index) / (vertices - 1),
          0,
        ]),
        'bridge',
      );
      // No vertex of the bridge's is on it: 1 085 m is halfway between two.
      const { line } = street(LEVEL, [
        [1_085, -90],
        [1_085, 90],
      ]);
      let reads = 0;
      const counted = new Proxy(line, {
        get: (target, key) => {
          if (typeof key === 'string' && /^\d+$/.test(key)) reads += 1;
          return Reflect.get(target, key) as unknown;
        },
      });
      isUnder(corridorOf(LEVEL, [bridge]), counted, -90, 90);
      return reads;
    };
    expect(readsBeside(2)).toBeGreaterThan(0);
    expect(readsBeside(3_000)).toBe(readsBeside(2));
  });

  it('stops following a street that wanders under the bridge without crossing it', () => {
    const wanders = (metresAlong: number): WorldCorridor =>
      onStraightBridge([
        street(LEVEL, [
          [1_010, -90],
          [1_010, -5],
        ]),
        street(LEVEL, [
          [1_010, -5],
          [1_010, -2],
          [1_010 + metresAlong, -2],
          [1_010 + metresAlong, 90],
        ]),
      ]);
    expectUnder(wanders(60));
    expect(arms(frameAt(LEVEL, RIDER, wanders(140)))).toBeGreaterThan(0);
  });

  /** One street across the road at 1 085 m in two lines, and `before` it in the map's order: is the first under? */
  const cutIsUnder = (...before: readonly CorridorStreet[]): boolean => {
    const [near, far] = [
      [-91, -5],
      [-5, 90],
    ].map(([from, to]) =>
      street(LEVEL, [
        [1_085, from as number],
        [1_085, to as number],
      ]),
    ) as [CorridorStreet, CorridorStreet];
    return isUnder(onStraightBridge([...before, near, far]), near.line, -91, -5);
  };
  /**
   * A street `along` the road that stops `short` of its middle and that nothing carries on, after
   * `before` in the map's order: is it taken to go under? A T, where the map was all read.
   */
  const stopIsUnder = (
    before: readonly CorridorStreet[],
    { along = 1_085, short = 5 }: { readonly along?: number; readonly short?: number } = {},
  ): boolean => {
    const stops = street(LEVEL, [
      [along, -86 - short],
      [along, -short],
    ]);
    const world = onStraightBridge([...before, stops]);
    return isUnder(world, stops.line, -86 - short, -short, along);
  };
  /** A line of `segments` pieces from side to side of the map's middle line, `across` metres each, from `z` to `z`. */
  const zigzag = (segments: number, fromZ: number, toZ: number, across = 10): CorridorStreet => ({
    ...(STRAIGHT[0] as CorridorStreet),
    line: Float32Array.from({ length: (segments + 1) * 2 }, (_, index) =>
      index % 2 === 0
        ? (Math.floor(index / 2) % 2) * across
        : fromZ + ((toZ - fromZ) * Math.floor(index / 2)) / segments,
    ),
  });
  /** A second bridge from `(x, z)`, so the box the ways are read in runs that far. */
  const farBridge = (x: number, z: number): CorridorStreet => ({
    ...(STRAIGHT[1] as CorridorStreet),
    line: Float32Array.of(x, z, x + 10, z),
  });

  it('is not spent by the streets between two bridges, near neither — #4841', () => {
    // More short segments than it may file, all in the box round the two and none beside either.
    const between = [farBridge(0, 2_800), zigzag(120_000, 1_300, 2_600)];
    expect(cutIsUnder(...between)).toBe(true);
    expect(stopIsUnder(between)).toBe(false);
    // Control: as many beside the bridge are each filed, and the street that comes after is not.
    expect(stopIsUnder([zigzag(120_000, 1_010, 1_070)])).toBe(true);
  });

  it('leaves the wall whole at an end it could not read on from — #4863', () => {
    // The issue's own map: a million short segments between two bridges 1.8 km apart.
    const million = [farBridge(0, 2_800), zigzag(1_000_000, 1_300, 2_600)];
    const beside = [zigzag(120_000, 1_010, 1_070)];
    for (const crowd of [million, beside]) {
      expect(cutIsUnder(...crowd)).toBe(true);
      expect(stopIsUnder(crowd)).toBe(true);
      // And no more than the wall: an end on the bridge's own line is a T whatever else was read,
      // and so is one that joins the road on the ground, past the bridge.
      expect(stopIsUnder(crowd, { short: 0.5 })).toBe(false);
      expect(stopIsUnder(crowd, { along: BRIDGE.to + 12 })).toBe(false);
    }
  });

  it('takes a street that comes up to the bridge and turns back for one that meets it', () => {
    const places: readonly Place[] = [
      ...Array.from({ length: 13 }, (_, index): Place => [1_085, -30 + index * 2]),
      ...Array.from({ length: 5 }, (_, index): Place => [1_087 + index * 2, -6]),
      ...Array.from({ length: 12 }, (_, index): Place => [1_095, -8 - index * 2]),
    ];
    const turns = street(LEVEL, places);
    const points = places.flatMap(([along, lateral]) => besideRoad(LEVEL, origin, along, lateral));
    const on = Uint8Array.from(places, ([, lateral]) => (lateral >= -8 ? 1 : 0));
    const was = [...on];
    clearRunsUnderRiddenBridge(onStraightBridge([turns]), LEVEL, origin, turns.line, points, on, 8);
    expect([...on]).toStrictEqual(was);
  });

  it('looks in so many cells and no more, though the lines there file nothing — #4841', () => {
    // As a decoded tile may hold them: 8 192 vertices a line, each segment from side to side of a
    // z15 tile. Up the map past the bridge's own cells, and across it.
    const TILE_METRES = 1_200;
    const lines = (count: number, up: boolean): readonly CorridorStreet[] => {
      const line = Float32Array.from({ length: 8_192 * 2 }, (_, index) =>
        (index % 2 === 1) === up
          ? 1_300 + (Math.floor(index / 2) % 2) * TILE_METRES
          : up
            ? 0
            : 1_300,
      );
      return Array.from({ length: count }, () => ({ ...(STRAIGHT[0] as CorridorStreet), line }));
    };
    for (const up of [true, false]) {
      const far = up ? farBridge(0, 2_800) : farBridge(2_800, 2_800);
      expect(stopIsUnder([far, ...lines(2, up)])).toBe(false);
      // Not all read, and the wall is left (#4863).
      expect(stopIsUnder([far, ...lines(48, up)])).toBe(true);
    }
  });

  it('gives up joining ends once it has read as many segments as it may, and leaves the wall', () => {
    const half = (from: number, to: number): CorridorStreet =>
      street(LEVEL, [
        [1_085, from],
        [1_085, to],
      ]);
    const near = half(-91, -5);
    // None of them carries it on: a T, until there is no more to be read (#4863).
    const crowd = Array.from({ length: 1_000 }, () => half(-5, -6));
    const world = onStraightBridge([near, ...crowd]);
    expect(isUnder(world, near.line, -91, -5)).toBe(false);
    let calls = 1;
    while (!isUnder(world, near.line, -91, -5) && calls < 2_000) calls += 1;
    expect(calls).toBeGreaterThan(100);
    expect(calls).toBeLessThan(1_000);
    // And reading whether a crossing crosses the road is some of that: a crowd of them runs out sooner.
    const crossings = Array.from({ length: 1_000 }, (): PathFeature => {
      return { kind: 'path', kindDetail: 'crossing', line: half(-5, 5).line };
    });
    const crossed = onStraightBridge([near], { paths: crossings });
    let fewer = 0;
    while (!isUnder(crossed, near.line, -91, -5) && fewer < 2_000) fewer += 1;
    expect(fewer).toBeGreaterThan(5);
    expect(fewer).toBeLessThan(calls / 2);
  });
});

describe('the ridden road has walls only where it is on the bridge itself — #4821', () => {
  const walled = (streets: readonly CorridorStreet[]): number =>
    frameAt(LEVEL, RIDER, corridorOf(LEVEL, streets)).water.bridges.filter(isWall).length;

  it('takes none from a parallel bridge while its own street is on the ground', () => {
    const beside = own(LEVEL, BRIDGE.from, BRIDGE.to, 'bridge', 3.5);
    expect(walled([own(LEVEL, 0, 2_980, 'ground'), beside])).toBe(0);
    // Its own street mapped a metre off the drawn road, still the nearer.
    expect(walled([own(LEVEL, 0, 2_980, 'ground', -1), beside])).toBe(0);
    // ⚠️ What the map cannot tell apart: with its own street not mapped, the bridge is all there is.
    expect(walled([beside])).toBeGreaterThan(0);
  });

  it('keeps its own beside a parallel street on the ground', () => {
    const service = own(LEVEL, 900, 1_300, 'ground', 3.5);
    const frame = frameAt(LEVEL, RIDER, onBridge([service]));
    expectWhole(frame, 1);
    expectWhole(frame, -1);
  });
});

describe('a stream’s own deck with something beside it — #4821', () => {
  /** Each valley's stream, where the route's own heights put it. */
  const deckOf = (profile: RouteProfile): number => {
    const [crossing] = waterways(profile, scatterSeed(profile), NO_LAND_CLASS).crossings;
    if (crossing === undefined) throw new Error('the valley has no stream');
    return crossing.distance;
  };

  it('cuts the deck’s walls and copings square at a gap, round a bend too, and keeps the slab', () => {
    for (const profile of [valleyRoute(), bentValleyRoute(45), bentValleyRoute(90)]) {
      const stream = deckOf(profile);
      const origin = corridorOrigin(profile);
      const ways = waterways(profile, scatterSeed(profile), NO_LAND_CLASS);
      const corridor = roadCorridor(profile, origin, stream - 40);
      const plain = bridgeParts(profile, origin, corridor, ways);
      // Every half metre along it: gaps that begin and end on a piece, at a join and just past one.
      const others = (parts: readonly BridgePart[]): readonly BridgePart[] =>
        parts.filter((part) => !isWall(part));
      const whole = frameAt(profile, stream - 40, undefined);
      const frame = (parts: readonly BridgePart[]): SceneFrame => ({
        ...whole,
        water: { ...whole.water, bridges: parts },
      });
      for (const side of [1, -1] as const) {
        const across = side === 1 ? -1 : 1;
        for (let from = stream - 7; from <= stream; from += 0.5) {
          const gap = { from, to: from + 7.5 };
          const gaps: WallGaps =
            side === 1 ? { right: [gap], left: [] } : { right: [], left: [gap] };
          const cut = bridgeParts(profile, origin, corridor, ways, gaps);
          expect(others(cut)).toStrictEqual(others(plain));
          expect(wallsOn(profile, frame(cut), side)).toHaveLength(2);
          expect(wallsOn(profile, frame(cut), across)).toStrictEqual(
            wallsOn(profile, frame(plain), across),
          );
          // Each edge of the gap on the wall's own line, and the nearest end of a wall to it.
          const ends = cut
            .filter((part) => part.width === PARAPET_THICKNESS_METRES)
            .flatMap((part) =>
              [-1, 1].map((end) => [
                part.x + (part.axisX * end * part.length) / 2,
                part.z + (part.axisZ * end * part.length) / 2,
              ]),
            );
          for (const edge of [gap.from, gap.to]) {
            const [x, z] = besideRoad(profile, origin, edge, side * 3.65);
            const [ix, iz] = besideRoad(profile, origin, edge + (edge === gap.from ? 1 : -1), 0);
            const [ox, oz] = besideRoad(profile, origin, edge, 0);
            const near = ends
              .map(([ex, ez]) => [(ex as number) - x, (ez as number) - z] as const)
              .filter(([dx, dz]) => Math.hypot(dx, dz) < 2);
            // One ends there, and none is past it into the gap by a third of the corner left clear.
            expect(near.length).toBeGreaterThan(0);
            for (const [dx, dz] of near) {
              expect(dx * (ix - ox) + dz * (iz - oz)).toBeLessThan(MOUTH_CORNER_METRES / 3);
            }
          }
        }
      }
    }
  });

  it('opens a footway’s mouth in it, and has no street in its channel to open for', () => {
    const profile = valleyRoute();
    const stream = deckOf(profile);
    const length = (frame: SceneFrame): number =>
      frame.water.bridges.filter(isWall).reduce((sum, part) => sum + part.length, 0);
    const plain = frameAt(profile, stream - 40, corridorOf(profile, []));
    const footway = path(profile, [
      [stream + 1, 0],
      [stream + 1, 60],
    ]);
    const walked = frameAt(profile, stream - 40, corridorOf(profile, [], { paths: [footway] }));
    expect(length(walked)).toBeLessThan(length(plain) - 8);
    expect(wallsOn(profile, walked, -1)).toStrictEqual(wallsOn(profile, plain, -1));
    // `cross-streets.ts` draws no arm in a stream's channel, 22 m of bank and all.
    for (const side of [1, -1] as const) {
      for (const off of [-30, -24, -12, 0, 9, 24, 40]) {
        const world = corridorOf(profile, [joining(profile, stream + off, side)]);
        const frame = frameAt(profile, stream - 40, world);
        expect(standingOnSideRoads(frame)).toStrictEqual([]);
      }
    }
  });

  it('opens an underpass’s wall for a railway’s level crossing beside it', () => {
    const under = street(
      LEVEL,
      [
        [1_080, -25],
        [1_080, 25],
      ],
      'tunnel',
    );
    const line = street(LEVEL, [
      [1_085, -90],
      [1_085, 90],
    ]).line;
    const rails = [{ kindDetail: 'rail' as const, grade: 'ground' as const, line }];
    const frame = frameAt(LEVEL, RIDER, corridorOf(LEVEL, [under], { rails }));
    const plain = frameAt(LEVEL, RIDER, corridorOf(LEVEL, [under]));
    const track = frame.sideRoads.filter((road) => road.junction.source === 'rail');
    expect(track.length).toBeGreaterThan(0);
    expect(standingOnSideRoads(plain, track)).not.toStrictEqual([]);
    expect(standingOnSideRoads(frame, track)).toStrictEqual([]);
    expect(frame.water.bridges.filter(isWall).length).toBeGreaterThan(0);
  });

  it('opens an underpass’s wall for the street beside it', () => {
    const world = corridorOf(LEVEL, [
      street(
        LEVEL,
        [
          [1_080, -25],
          [1_080, 25],
        ],
        'tunnel',
      ),
      joining(LEVEL, 1_084, 1),
    ]);
    const frame = frameAt(LEVEL, RIDER, world);
    expect(arms(frame)).toBe(1);
    expect(standingOnSideRoads(frame)).toStrictEqual([]);
    expect(frame.water.bridges.filter(isWall).length).toBeGreaterThan(0);
    // The other side's is as long as it was.
    const alone = frameAt(LEVEL, RIDER, corridorOf(LEVEL, [world.streets[0] as CorridorStreet]));
    expect(wallsOn(LEVEL, frame, -1)).toStrictEqual(wallsOn(LEVEL, alone, -1));
    expect(wallsOn(LEVEL, frame, 1)).not.toStrictEqual(wallsOn(LEVEL, alone, 1));
  });
});

describe('a path or a driveway joins the road on the bridge — #4821', () => {
  const walls = (paths: readonly PathFeature[]): SceneFrame =>
    frameAt(LEVEL, RIDER, onBridge([], { paths }));

  it('opens the wall where a footway comes to the road, and at a mapped crossing', () => {
    const joins = walls([
      path(LEVEL, [
        [1_080, 0],
        [1_080, 60],
      ]),
    ]);
    // 2.5 m, the widest footway, and the corner.
    expectOpening(joins, 1, 1_080 - 2.25, 1_080 + 2.25);
    expectWhole(joins, -1);
    const zebra = walls([
      path(
        LEVEL,
        [
          [1_080, -5],
          [1_080, 5],
        ],
        'crossing',
      ),
    ]);
    expectOpening(zebra, 1, 1_080 - 2.5, 1_080 + 2.5);
    expectOpening(zebra, -1, 1_080 - 2.5, 1_080 + 2.5);
  });

  it('leaves it whole beside a sidewalk along the bridge, and over a path under it', () => {
    const beside = [-1, 1].map((side) =>
      path(
        LEVEL,
        Array.from({ length: 60 }, (_, index): Place => [
          900 + index * 6,
          // It wanders across the line the wall stands on, as a mapped one does.
          side * (3.8 + 0.4 * Math.sin(index)),
        ]),
        'sidewalk',
      ),
    );
    const under = path(LEVEL, [
      [1_085, -60],
      [1_085, 60],
    ]);
    for (const paths of [beside, [under]]) {
      const frame = walls(paths);
      expectWhole(frame, 1);
      expectWhole(frame, -1);
    }
  });

  it('opens it at a mapped house’s driveway', () => {
    const { profile, origin, corridor } = houseStreetFixture();
    const land = landClassMask(corridor);
    const { plans } = footprintPlans(corridor, land, profile, origin);
    const buildings = mappedBuildingsOf(plans);
    const drives = plans.filter((plan) => plan.driveway.length > 0);
    expect(drives.length).toBeGreaterThan(0);
    const total: number = profile.totalDistance;
    const site: WallSite = { profile, origin, sideRoads: [], buildings };
    const gaps = wallGaps([{ from: 1, to: total - 1 }], { from: 0, to: total }, site);
    for (const plan of drives) {
      // The end of the paving nearest the road.
      let nearest: { along: number; lateral: number; distance: number } | undefined;
      for (let at = 0; at + 1 < plan.driveway.length; at += 2) {
        const near = nearestOnDrawnRoad(
          profile,
          origin,
          plan.driveway[at] as number,
          plan.driveway[at + 1] as number,
          60,
        );
        if (near !== undefined && near.distance < (nearest?.distance ?? Infinity)) nearest = near;
      }
      if (nearest === undefined || nearest.distance > 4) continue;
      const { along, lateral } = nearest;
      const open = lateral > 0 ? gaps.right : gaps.left;
      expect(open.some((gap) => gap.from <= along && gap.to >= along)).toBe(true);
    }
    // Control: with no buildings, nothing is open.
    expect(
      wallGaps(
        [{ from: 1, to: total - 1 }],
        { from: 0, to: total },
        { profile, origin, sideRoads: [] },
      ),
    ).toBe(NO_WALL_GAPS);
  });
});

/** The place on the map `lateral` metres off {@link LEVEL} at `along`: `terrain.ts` §`localGroundPosition`, inverted. */
function placeBeside(along: number, lateral: number): GeographicPosition {
  const origin = corridorOrigin(LEVEL);
  const [x, z] = besideRoad(LEVEL, origin, along, lateral);
  const perDegreeLongitude =
    METRES_PER_DEGREE_LATITUDE * Math.cos((origin.latitude * Math.PI) / 180);
  return geographicPosition(
    degreesLatitude(origin.latitude + z / METRES_PER_DEGREE_LATITUDE),
    // `x` is metres west.
    degreesLongitude(origin.longitude - x / perDegreeLongitude),
  );
}

/**
 * What `scene.ts` §`openAtMouths` hands on, read back out of whole frames: a
 * thing left out of its list opens nothing, whatever `wallGaps` makes of it.
 */
describe('a frame’s own walls are open for everything the frame draws joining the road — #4821', () => {
  it('for a mapped house’s driveway', () => {
    const { profile, origin, corridor } = houseStreetFixture();
    const { plans } = footprintPlans(corridor, landClassMask(corridor), profile, origin);
    const bridge = street(
      profile,
      [
        [1_000, 0],
        [1_200, 0],
      ],
      'bridge',
    );
    const world: WorldCorridor = { ...corridor, streets: [bridge] };
    const housed = frameAt(profile, 960, world, { mappedBuildings: mappedBuildingsOf(plans) });
    const plain = frameAt(profile, 960, world);
    let drives = 0;
    for (const { driveway } of plans) {
      const places = Array.from({ length: driveway.length / 2 }, (_, at) =>
        nearestOnDrawnRoad(
          profile,
          origin,
          driveway[at * 2] as number,
          driveway[at * 2 + 1] as number,
          60,
        ),
      ).filter((near) => near !== undefined);
      // The corners of the paving's end at the road.
      const ends = places.filter((near) => near.distance < 4);
      const along = ends.reduce((sum, near) => sum + near.along, 0) / ends.length;
      if (ends.length < 2 || along < 1_010 || along > 1_190) continue;
      drives += 1;
      const side = (ends[0]?.lateral ?? 0) > 0 ? 1 : -1;
      const walledAt = (frame: SceneFrame): boolean =>
        wallsOn(profile, frame, side).some((wall) => wall.from <= along && wall.to >= along);
      expect(walledAt(housed)).toBe(false);
      expect(walledAt(plain)).toBe(true);
    }
    expect(drives).toBeGreaterThan(3);
  });

  it('for a way out of an open-world junction', () => {
    const places: (readonly [number, number])[] = [];
    for (let along = 980; along < 1_080; along += 10) places.push([along, 0]);
    for (let out = 0; out <= 300; out += 10) places.push([1_080, out]);
    const profile = routeProfile(
      places.map(([along, lateral]) => ({
        position: placeBeside(along, lateral),
        elevation: altitudeMetres(40),
      })),
      { loop: false },
    );
    const frame = frameAt(LEVEL, RIDER, onBridge([]), {
      waysOut: [{ profile, fromMetres: 100 }],
    });
    // The way, and nothing else, is drawn off the road.
    const out = frame.sideRoads.filter((road) => road.junction.source === 'street');
    expect(out.length).toBeGreaterThan(0);
    expect(arms(frame)).toBe(0);
    expect(standingOnSideRoads(frame)).toStrictEqual([]);
    expect(wallsOn(LEVEL, frame, 1)).toHaveLength(2);
    expectWhole(frame, -1);
    // Control: the walls with no way there stand on it.
    const plain = frameAt(LEVEL, RIDER, onBridge([]));
    expect(standingOnSideRoads(plain, out)).not.toStrictEqual([]);
  });

  it('for the surface of a junction the route turns at', () => {
    const turned: TurnedJunction = {
      junction: 1_080,
      position: placeBeside(1_080, 0),
      taken: { toward: placeBeside(1_095, 0), width: 7 },
      ways: [{ toward: placeBeside(1_080, 15), width: 5.5 }],
    };
    const plain = frameAt(LEVEL, RIDER, onBridge([]));
    const frame = frameAt(LEVEL, RIDER, onBridge([]), { junctionsTurned: [turned] });
    expect(frame.sideRoads.length).toBe(plain.sideRoads.length + 1);
    expect(standingOnSideRoads(plain, frame.sideRoads)).not.toStrictEqual([]);
    expect(standingOnSideRoads(frame)).toStrictEqual([]);
    expect(wallsOn(LEVEL, frame, 1)).toHaveLength(2);
    expectWhole(frame, -1);
  });

  it('for a footway only while the frame draws footways', () => {
    const world = onBridge([], {
      paths: [
        path(LEVEL, [
          [1_080, 0],
          [1_080, 60],
        ]),
      ],
    });
    expect(wallsOn(LEVEL, frameAt(LEVEL, RIDER, world), 1)).toHaveLength(2);
    const off = frameAt(LEVEL, RIDER, world, { footwaysOff: true });
    expectWhole(off, 1);
    expectWhole(off, -1);
  });

  it('and its guard rail starts past the mouth, where the end of the wall is gone', () => {
    const profile = hillRoute();
    const bridge = street(
      profile,
      [
        [660, 0],
        [730, 0],
      ],
      'bridge',
    );
    const drive = street(
      profile,
      [
        [724, 0],
        [724, 60],
      ],
      'ground',
      'driveway',
    );
    /** Where the wall on the right ends, and the first rail after 700 m starts. */
    const read = (streets: readonly CorridorStreet[]): { wall: number; rail: number } => {
      const frame = frameAt(profile, 600, corridorOf(profile, streets));
      const starts = (frame.guardRails ?? []).flatMap((part) => {
        const half = part.length / 2;
        const near = nearestOnDrawnRoad(
          profile,
          corridorOrigin(profile),
          part.x - part.axisX * half,
          part.z - part.axisZ * half,
          20,
        );
        // A beam, and not a post.
        return near === undefined || part.length < 2 || near.along < 700 ? [] : [near.along];
      });
      expect(standingOnSideRoads(frame)).toStrictEqual([]);
      return {
        wall: Math.max(...wallsOn(profile, frame, 1).map((wall) => wall.to)),
        rail: Math.min(...starts),
      };
    };
    const whole = read([bridge]);
    // Control: with the wall whole, the rail runs on into its end.
    expect(whole.rail).toBeLessThan(whole.wall);
    const cut = read([bridge, drive]);
    expect(cut.wall).toBeLessThan(724 - 1.75);
    // Past the paving, and from the ground the end of the wall stood on.
    expect(cut.rail).toBeGreaterThan(724 + 1.75);
    expect(cut.rail).toBeLessThan(whole.rail - 0.5);
  });

  it('and never more boxes than the belt has, where a cut makes more of them', () => {
    const { profile: beside, origin, corridor } = houseStreetFixture();
    const plan = footprintPlans(corridor, landClassMask(corridor), beside, origin).plans[0];
    if (plan === undefined) throw new Error('the street has no house');
    // Two rivers' bridges are 84 boxes, and four streets under the road 44.
    const river = (along: number) => ({
      kind: 'river' as const,
      line: street(LEVEL, [
        [along, -300],
        [along, 300],
      ]).line,
    });
    const under = (along: number, kind: 'major_road' | 'minor_road', detail: string) => ({
      ...street(
        LEVEL,
        [
          [along, -30],
          [along, 30],
        ],
        'tunnel',
        detail,
      ),
      kind,
    });
    const world = corridorOf(
      LEVEL,
      [
        under(1_050, 'major_road', 'primary'),
        under(1_150, 'major_road', 'primary'),
        under(1_180, 'major_road', 'primary'),
        under(1_210, 'minor_road', 'service'),
      ],
      {
        coveredBoxes: [{ minX: -1_000, maxX: 1_000, minZ: -500, maxZ: 3_500 }],
        waterLines: [river(1_000), river(1_100)],
      },
    );
    // Paving whose corner only just reaches the wall over the first of them: an
    // opening narrower than a piece, which cuts that piece in two.
    const driveway = ringBeside(LEVEL, corridorOrigin(LEVEL), [
      [1_050, 4.4],
      [1_055, 12],
      [1_045, 12],
    ]);
    const landClass = landClassMask(world);
    const plain = frameAt(LEVEL, RIDER, world, { landClass });
    expect(plain.water.bridges).toHaveLength(MAXIMUM_BRIDGE_PARTS);
    const cut = frameAt(LEVEL, RIDER, world, {
      landClass,
      mappedBuildings: mappedBuildingsOf([{ ...plan, driveway }]),
    });
    expect(cut.water.bridges).not.toStrictEqual(plain.water.bridges);
    expect(cut.water.bridges).toHaveLength(MAXIMUM_BRIDGE_PARTS);
  });
});

describe('a guard rail ends at the wall that is left — #4821', () => {
  const site = (bridges: RoadsideSite['bridges'], mouth: WallStretch): RoadsideSite => ({
    from: 0,
    to: 400,
    dropAt: () => RAIL_DROP_METRES + 1,
    curvatureAt: () => 0,
    // A street's mouth on the right, as `roadside-safety.ts` clears one: 2 m wider than it is.
    clearAt: (along, side) => side === -1 || along < mouth.from - 2 || along > mouth.to + 2,
    kerbedAt: () => false,
    bridges,
  });

  it('runs on to a mouth at the bridge’s end and not back across it, and up to the wall on the other side', () => {
    // The street's surface is 241–246, and the bridge ran to 251: with no stub
    // left past the mouth, its right wall is open from 240 on.
    const gaps: WallGaps = { right: [{ from: 240, to: 251 }], left: [] };
    const bridges = [{ from: 151, to: 251, level: true }];
    const mouth = { from: 241, to: 246 };
    const { rails } = roadsidePlacement(site(wallsOutside(bridges, gaps), mouth));
    const after = (side: WallSide): number =>
      Math.min(...rails.filter((rail) => rail.side === side && rail.from > 200).map((r) => r.from));
    // It begins past the mouth, where the wall that stood there is gone, and
    // on the other side at the wall's own end.
    expect(after(1)).toBeGreaterThanOrEqual(mouth.to);
    expect(after(1)).toBeLessThan(251);
    expect(after(-1)).toBe(251);
    // And only what still has a wall to meet runs on into one.
    const met = rails.filter((rail) => rail.parapetTo === true || rail.parapetFrom === true);
    expect(met.map((rail) => [rail.side, rail.parapetTo === true ? rail.to : rail.from])).toEqual([
      [1, 151],
      [-1, 151],
      [-1, 251],
    ]);
    expect(wallsOutside(bridges, NO_WALL_GAPS)).toBe(bridges);
  });

  it('and stands across no footway or crossing, by a stream’s wall or past it — #4832', () => {
    const profile = valleyRoute();
    const origin = corridorOrigin(profile);
    const [stream] = waterways(profile, scatterSeed(profile), NO_LAND_CLASS).crossings;
    if (stream === undefined) throw new Error('the valley has no stream');
    /** The stretches of the road a wall or a beam runs along on `side`: no post. */
    const runs = (parts: readonly Omit<BridgePart, 'finish'>[], side: WallSide) =>
      parts.flatMap((part): readonly WallStretch[] => {
        const [a, b] = [-1, 1].map((end) =>
          nearestOnDrawnRoad(
            profile,
            origin,
            part.x + (part.axisX * end * part.length) / 2,
            part.z + (part.axisZ * end * part.length) / 2,
            20,
          ),
        );
        if (a === undefined || b === undefined || part.length < 1) return [];
        if (Math.sign(a.lateral) !== side) return [];
        return [{ from: Math.min(a.along, b.along), to: Math.max(a.along, b.along) }];
      });
    const plain = frameAt(profile, stream.distance - 40, corridorOf(profile, []));
    const kept = runs(plain.guardRails ?? [], -1);
    expect(kept.length).toBeGreaterThan(0);
    let walled = 0;
    let railed = 0;
    // From the middle of the deck out past its end, along the rail on its approach.
    for (let off = 0; off <= 14; off += 0.5) {
      const at = stream.distance + off;
      const footway: readonly Place[] = [
        [at, 0],
        [at, 60],
      ];
      const crossing: readonly Place[] = [
        [at, -5],
        [at, 5],
      ];
      for (const [paths, sides, half] of [
        [[path(profile, footway)], [1], 1.25],
        [[path(profile, crossing, 'crossing')], [1, -1], 1.5],
      ] as const) {
        const frame = frameAt(profile, stream.distance - 40, corridorOf(profile, [], { paths }));
        // The rail on the side nothing joins is the rail it was.
        if (!sides.some((side) => side === -1)) {
          expect(runs(frame.guardRails ?? [], -1)).toStrictEqual(kept);
        }
        for (const side of sides) {
          const across = ({ from, to }: WallStretch): boolean => from < at + half && to > at - half;
          const walls = runs(frame.water.bridges.filter(isWall), side);
          const rails = runs(frame.guardRails ?? [], side);
          expect(walls.filter(across)).toStrictEqual([]);
          expect(rails.filter(across)).toStrictEqual([]);
          // What there would be to stand across it.
          if (walls.some(({ to }) => to > at)) walled += 1;
          if (rails.some(({ to }) => to > at)) railed += 1;
        }
      }
    }
    expect(walled).toBeGreaterThan(5);
    expect(railed).toBeGreaterThan(5);
  });

  it('stands neither rail nor post in a mouth on a stream’s bridge over a drop', () => {
    const profile = valleyRoute();
    const world = corridorOf(profile, [joining(profile, 1_012, 1), joining(profile, 990, -1)]);
    let rails = 0;
    for (let rider = 880; rider <= 1_020; rider += 20) {
      const frame = frameAt(profile, rider, world);
      rails += frame.guardRails?.length ?? 0;
      expect(standingOnSideRoads(frame)).toStrictEqual([]);
    }
    expect(rails).toBeGreaterThan(0);
  });
});

describe('a surface that reaches part of the way through a wall — #4832', () => {
  const OUTER = 3.5 + PARAPET_THICKNESS_METRES + COPING_OVERHANG_METRES;
  const middle = (3.5 + OUTER) / 2;

  /** A side road that is one flat quad beside {@link LEVEL}, 1 075 m to 1 085 m along it. */
  const quad = (from: number, to: number): SideRoad => {
    const corners = (
      [
        [1_075, from],
        [1_085, from],
        [1_085, to],
        [1_075, to],
      ] as const
    ).flatMap(([along, lateral]) => {
      const [x, z] = besideRoad(LEVEL, corridorOrigin(LEVEL), along, lateral);
      return [x, 0, z];
    });
    const [drawn] = frameAt(LEVEL, RIDER, onBridge([joining(LEVEL, 1_080, 1)])).sideRoads;
    if (drawn === undefined) throw new Error('no side road');
    return {
      ...drawn,
      mesh: {
        ...drawn.mesh,
        positions: Float32Array.from(corners),
        indices: Uint32Array.from([0, 1, 2, 0, 2, 3]),
      },
    };
  };

  const openings = (road: SideRoad): readonly WallStretch[] =>
    wallGaps(
      [BRIDGE],
      { from: 0, to: 2_000 },
      { profile: LEVEL, origin: corridorOrigin(LEVEL), sideRoads: [road] },
    ).right;

  it.each([
    ['from the road, short of its middle', 0, (3.5 + middle) / 2],
    ['from the road, short of its outer face', 0, (middle + OUTER) / 2],
    ['from outside, short of its road face', (3.5 + middle) / 2, 12],
    ['from outside, short of its middle', (middle + OUTER) / 2, 12],
    ['across its middle and neither face', middle - 0.05, middle + 0.05],
  ])('opens it %s', (_, from, to) => {
    const open = openings(quad(from, to));
    expect(open).toHaveLength(1);
    expect(Math.abs((open[0]?.from ?? 0) - (1_075 - MOUTH_CORNER_METRES))).toBeLessThan(0.6);
    expect(Math.abs((open[0]?.to ?? 0) - (1_085 + MOUTH_CORNER_METRES))).toBeLessThan(0.6);
  });

  it('leaves it whole where the surface only comes up to a face', () => {
    expect(openings(quad(0, 3.5))).toStrictEqual([]);
    expect(openings(quad(OUTER + 0.02, 12))).toStrictEqual([]);
  });
});

describe('the lengths of wall that are left', () => {
  it('cuts and joins stretches', () => {
    expect(
      joined([
        { from: 5, to: 9 },
        { from: 1, to: 3 },
        { from: 3, to: 4 },
        { from: 6, to: 7 },
      ]),
    ).toEqual([
      { from: 1, to: 4 },
      { from: 5, to: 9 },
    ]);
    const gaps = [
      { from: 1, to: 4 },
      { from: 5, to: 9 },
    ];
    expect(outside(gaps, 0, 10)).toEqual([
      { from: 0, to: 1 },
      { from: 4, to: 5 },
      { from: 9, to: 10 },
    ]);
    expect(outside(gaps, 2, 3)).toEqual([]);
    expect(outside(gaps, 10, 12)).toEqual([{ from: 10, to: 12 }]);
  });
});

/**
 * The project's own fixture rides (`trees-on-surfaces-rides-testing.ts`), as
 * they are and with the ridden road's whole length mapped as a bridge, so that
 * every junction of them has a wall to be cut.
 */
describe('nothing stands across a drawn side road on the fixture rides — #4821', () => {
  const STEP = 220;
  let opened = 0;
  let crossed = 0;
  let boundaries = 0;

  it.each(CENSUS_RIDES.map((ride) => [ride.name, ride] as const))('%s', (_, ride) => {
    const input = ride.input();
    const { profile, origin, worldCorridor } = input;
    const total: number = profile.totalDistance;
    const steps = Math.floor(total / 10);
    const bridge: CorridorStreet = {
      ...NO_ROAD_FIELDS,
      kind: 'minor_road',
      kindDetail: 'residential',
      grade: 'bridge',
      line: Float32Array.from(
        Array.from({ length: steps + 1 }, (_each, step) => {
          const at = drawnRoadPosition(profile, origin, (total * step) / steps);
          return [at.x, at.z];
        }).flat(),
      ),
    };
    const bridged: WorldCorridor =
      worldCorridor === undefined
        ? corridorOf(profile, [bridge])
        : { ...worldCorridor, streets: [...worldCorridor.streets, bridge] };
    for (let rider = ride.from ?? 0; rider <= (ride.to ?? total); rider += STEP) {
      for (const world of [worldCorridor, bridged]) {
        const frame = frameAt(profile, rider, world, input);
        // What passes over the road stands on nothing of it, and what passes
        // under is not drawn there: neither is a mouth.
        const roads = frame.sideRoads.filter((road) => road.junction.source !== 'rail');
        expect(standingOnSideRoads(frame, roads)).toStrictEqual([]);
        crossed += roads.length;
        boundaries += frame.scatter.filter((item) =>
          ['wall', 'hedge', 'fence'].includes(item.kind),
        ).length;
        opened += frame.water.bridges.filter(
          (part) => isWall(part) && part.length < 3.9 && part.length > WALL_SLIVER_METRES,
        ).length;
      }
    }
  });

  it('is not vacuous: side roads were drawn, and walls were cut for them, among boundaries', () => {
    expect(crossed).toBeGreaterThan(100);
    expect(opened).toBeGreaterThan(10);
    expect(boundaries).toBeGreaterThan(1_000);
  });
});
