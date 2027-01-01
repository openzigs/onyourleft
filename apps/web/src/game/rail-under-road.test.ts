// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A railway and the route crossing on a bridge — #4593. Read back through
 * `sceneFrame`, the path a ride's frames take, and the side roads' meshes it
 * hands `three-renderer.ts` §`SideRoadBelt`: where the route's own street is
 * mapped on a bridge over a line at grade, or the line is mapped on a bridge
 * over the route, the road is ONE surface at the crossing — nothing of the
 * track is laid on it — and no crossbuck stands; a crossing at grade keeps its
 * surface and its signs. Every corridor here is arithmetic beside a synthetic
 * road: no place.
 */

import { describe, expect, it } from 'vitest';

import { elevationAt, metres } from '@onyourleft/domain';
import type { RouteProfile } from '@onyourleft/domain';
import type { RailFeature, StreetFeature, StreetGrade } from '@onyourleft/map-features';

import { BALLAST, levelCrossings, routeBridges } from './cross-streets';
import { ringBeside } from './footprint-fixtures-testing';
import {
  CROSSBUCK_WHITE,
  CROSSING_PANEL,
  DECK_CLEARANCE_METRES,
  DECK_GIRDER,
  DECK_GIRDER_METRES,
  DECK_KERB_METRES,
  RAIL_TRACK_STEP_METRES,
} from './rail-track';
import { nearestOnDrawnRoad } from './road-grid';
import { circuitRoute, northRoute, outAndBackRoute } from './route-fixtures-testing';
import { scatterSeed } from './scatter';
import { sceneFrame } from './scene';
import { atStartLine } from './simulation';
import { corridorOrigin, ROAD_WIDTH_METRES } from './terrain';
import type { WorldCorridor } from './world-data/corridor';

/** Where the crossings are, metres along the route. */
const AT = 3_000;
/** Six kilometres due north, level but for the road climbing 6 m over the crossing and down again. */
const HUMP = northRoute(6_000, (along) => 40 + 6 * Math.max(0, 1 - Math.abs(along - AT) / 120));
const ORIGIN = corridorOrigin(HUMP);
const SEED = scatterSeed(HUMP);
const HALF = ROAD_WIDTH_METRES / 2;

type Pairs = readonly (readonly [number, number])[];

function rail(pairs: Pairs, grade: StreetGrade = 'ground'): RailFeature {
  return { kindDetail: 'rail', grade, line: ringBeside(HUMP, ORIGIN, pairs) };
}

function street(pairs: Pairs, grade: StreetGrade, kind = 'minor_road'): StreetFeature {
  return { kind, kindDetail: '', grade, line: ringBeside(HUMP, ORIGIN, pairs) };
}

function corridorOf(rails: readonly RailFeature[], streets: readonly StreetFeature[] = []) {
  const corridor: WorldCorridor = {
    routeId: 'rail-under-road-fixture',
    origin: ORIGIN,
    covered: () => true,
    coveredBoxes: [],
    landUse: [],
    buildings: [],
    paths: [],
    streets,
    rails,
  };
  return corridor;
}

/** The route's own street, mapped as a real map cuts it: on a bridge for 80 m over the crossing. */
const ROUTE_ON_A_BRIDGE = [
  street(
    [
      [AT - 400, 0],
      [AT - 40, 0],
    ],
    'ground',
  ),
  street(
    [
      [AT - 40, 0],
      [AT + 40, 0],
    ],
    'bridge',
  ),
  street(
    [
      [AT + 40, 0],
      [AT + 400, 0],
    ],
    'ground',
  ),
];

/** The same street with no bridge on it. */
const ROUTE_AT_GRADE = [
  street(
    [
      [AT - 400, 0],
      [AT + 400, 0],
    ],
    'ground',
  ),
];

/** A line at grade across the route at `at`, square, or leaning `skew` metres along it each 200 m out. */
const lineAcross = (skew = 0, at = AT) =>
  rail([
    [at - skew, -200],
    [at + skew, 200],
  ]);

interface Face {
  readonly colour: readonly [number, number, number];
  readonly corners: readonly { along: number; lateral: number; y: number }[];
}

/** Every quad of every side road a frame 30 m short of the crossing at `at` hands the renderer. */
function facesOf(corridor: WorldCorridor, at = AT): Face[] {
  const start = atStartLine(HUMP);
  const frame = sceneFrame({
    profile: HUMP,
    origin: ORIGIN,
    state: { ...start, ride: { ...start.ride, distance: metres(at - 30) } },
    worldCorridor: corridor,
  });
  const faces: Face[] = [];
  for (const { mesh } of frame.sideRoads) {
    for (let at = 0; at + 5 < mesh.indices.length; at += 6) {
      const corners = [0, 1, 2]
        .map((k) => mesh.indices[at + k] as number)
        .map((vertex) => {
          const x = mesh.positions[vertex * 3] as number;
          const z = mesh.positions[vertex * 3 + 2] as number;
          const near = nearestOnDrawnRoad(HUMP, ORIGIN, x, z, 1_000);
          if (near === undefined) throw new Error('a vertex off the fixture');
          return {
            along: near.along,
            lateral: near.lateral,
            y: mesh.positions[vertex * 3 + 1] as number,
          };
        });
      const first = mesh.indices[at] as number;
      faces.push({
        colour: [
          mesh.colours[first * 3] as number,
          mesh.colours[first * 3 + 1] as number,
          mesh.colours[first * 3 + 2] as number,
        ],
        corners,
      });
    }
  }
  return faces;
}

function is(colour: readonly number[]): (face: Face) => boolean {
  return (face) =>
    face.colour.every((channel, at) => channel === Math.fround(colour[at] as number));
}

function roadAt(along: number): number {
  return elevationAt(HUMP, metres(along)) - ORIGIN.elevation;
}

/** A face over the carriageway within 20 m of the crossing at `at`: its centre on the road's width. */
function onTheRoad(face: Face, at = AT): boolean {
  const mean = (pick: (corner: Face['corners'][number]) => number) =>
    face.corners.reduce((sum, corner) => sum + pick(corner), 0) / face.corners.length;
  return Math.abs(mean((c) => c.lateral)) < HALF && Math.abs(mean((c) => c.along) - at) < 20;
}

/**
 * A face laid ON the road: over the carriageway, and not under its surface. A
 * corner of the bed that a skew crossing brings a few centimetres under the
 * road's edge is beneath the road, as the track is, and is not a second surface.
 */
function laidOnTheRoad(face: Face, at = AT): boolean {
  return onTheRoad(face, at) && face.corners.some((corner) => corner.y > roadAt(corner.along));
}

describe('the route on its own mapped bridge over a railway — #4593', () => {
  for (const [name, line] of [
    ['square', lineAcross()],
    ['at a skew', lineAcross(80)],
    ['at 45 degrees', lineAcross(200)],
  ] as const) {
    describe(name, () => {
      const corridor = corridorOf([line], ROUTE_ON_A_BRIDGE);
      const faces = facesOf(corridor);

      it('is no level crossing: no crossbuck stands', () => {
        expect(levelCrossings(corridor, HUMP, ORIGIN, SEED)).toEqual([]);
        expect(faces.filter(is(CROSSBUCK_WHITE))).toEqual([]);
      });

      it('is ONE road surface at the crossing: nothing of the track is laid on the road', () => {
        expect(faces.filter(is(CROSSING_PANEL))).toEqual([]);
        expect(faces.filter((face) => laidOnTheRoad(face))).toEqual([]);
      });

      it('still draws the track each side, to a step short of the road it passes under', () => {
        const bed = faces.filter(is(BALLAST)).flatMap((face) => face.corners);
        for (const side of [-1, 1]) {
          const nearest = Math.min(
            ...bed
              .filter((corner) => Math.sign(corner.lateral) === side)
              .map((corner) => Math.abs(corner.lateral)),
          );
          expect(nearest).toBeGreaterThan(HALF);
          expect(nearest).toBeLessThan(HALF + RAIL_TRACK_STEP_METRES + 2);
        }
      });
    });
  }

  it('keeps the scenery off the track’s line up to the road, where it is not drawn on it', () => {
    const start = atStartLine(HUMP);
    const frame = sceneFrame({
      profile: HUMP,
      origin: ORIGIN,
      state: { ...start, ride: { ...start.ride, distance: metres(AT - 30) } },
      worldCorridor: corridorOf([lineAcross()], ROUTE_ON_A_BRIDGE),
    });
    const ends = frame.sideRoads
      .filter((road) => road.junction.source === 'rail')
      .flatMap((road) =>
        Array.from({ length: road.segments.length / 2 }, (_, at) => {
          const near = nearestOnDrawnRoad(
            HUMP,
            ORIGIN,
            road.segments[at * 2] as number,
            road.segments[at * 2 + 1] as number,
            1_000,
          );
          return near === undefined || Math.abs(near.along - AT) > 10 ? Infinity : near.lateral;
        }),
      );
    for (const side of [-1, 1]) {
      const nearest = Math.min(
        ...ends.filter((lateral) => Math.sign(lateral) === side).map(Math.abs),
      );
      // To the carriageway's last row, a step nearer than the drawn track's end.
      expect(nearest).toBeLessThan(HALF + 1);
    }
  });

  it('reads the route’s bridge from the street that runs WITH the route, and only there', () => {
    const spans = routeBridges(corridorOf([], ROUTE_ON_A_BRIDGE), HUMP, ORIGIN);
    expect(spans).toHaveLength(1);
    const [from, to] = spans[0] as readonly [number, number];
    expect(from).toBeCloseTo(AT - 40, 0);
    expect(to).toBeCloseTo(AT + 40, 0);
    expect(routeBridges(corridorOf([], ROUTE_AT_GRADE), HUMP, ORIGIN)).toEqual([]);
  });
});

describe('a railway on its own mapped bridge over the route — #4593', () => {
  // As a real map cuts it: the bridge a line of its own, a line at grade each side.
  const corridor = corridorOf([
    rail([
      [AT, -200],
      [AT, -12],
    ]),
    rail(
      [
        [AT, -12],
        [AT, 12],
      ],
      'bridge',
    ),
    rail([
      [AT, 12],
      [AT, 200],
    ]),
  ]);
  const faces = facesOf(corridor);

  it('is no level crossing: no crossbuck stands and no crossing surface is laid', () => {
    expect(levelCrossings(corridor, HUMP, ORIGIN, SEED)).toEqual([]);
    expect(faces.filter(is(CROSSBUCK_WHITE))).toEqual([]);
    expect(faces.filter(is(CROSSING_PANEL))).toEqual([]);
  });

  it('is one deck at the bridge’s height: nothing of it within the clearance over the road', () => {
    const girders = faces.filter(is(DECK_GIRDER)).filter((face) => onTheRoad(face));
    expect(girders.length).toBeGreaterThan(0);
    const clear = DECK_CLEARANCE_METRES - DECK_KERB_METRES - DECK_GIRDER_METRES;
    for (const face of faces.filter((face) => onTheRoad(face))) {
      for (const corner of face.corners) {
        expect(corner.y - roadAt(corner.along)).toBeGreaterThan(clear - 0.01);
      }
    }
  });
});

describe('a railway crossing the route at grade keeps its crossing — the control, #4593', () => {
  it('with the route’s street mapped at grade: a crossbuck each way and the road’s surface over the track', () => {
    const corridor = corridorOf([lineAcross()], ROUTE_AT_GRADE);
    expect(levelCrossings(corridor, HUMP, ORIGIN, SEED)).toHaveLength(1);
    const faces = facesOf(corridor);
    expect(faces.filter(is(CROSSBUCK_WHITE))).toHaveLength(4);
    expect(
      faces.filter(is(CROSSING_PANEL)).filter((face) => laidOnTheRoad(face)).length,
    ).toBeGreaterThan(0);
  });

  it('beside a street that crosses OVER the route on a bridge: an overpass is not the route’s bridge', () => {
    const overpass = street(
      [
        [AT + 6, -120],
        [AT + 6, 120],
      ],
      'bridge',
    );
    // With no street of the route's mapped, nothing at grade is nearer: its heading alone rules it out.
    expect(routeBridges(corridorOf([], [overpass]), HUMP, ORIGIN)).toEqual([]);
    const corridor = corridorOf([lineAcross()], [...ROUTE_AT_GRADE, overpass]);
    expect(routeBridges(corridor, HUMP, ORIGIN)).toEqual([]);
    expect(levelCrossings(corridor, HUMP, ORIGIN, SEED)).toHaveLength(1);
    expect(facesOf(corridor).filter(is(CROSSBUCK_WHITE))).toHaveLength(4);
  });
});

describe('the route’s bridge is a bridge on its own stretch of the route only — #4593', () => {
  it('a line at grade a few hundred metres on from the bridge keeps its crossing, signed and surfaced', () => {
    const on = AT + 400;
    const corridor = corridorOf(
      [lineAcross(), lineAcross(0, on)],
      [
        ...ROUTE_ON_A_BRIDGE,
        street(
          [
            [AT + 400, 0],
            [AT + 800, 0],
          ],
          'ground',
        ),
      ],
    );
    const crossings = levelCrossings(corridor, HUMP, ORIGIN, SEED);
    expect(crossings).toHaveLength(1);
    expect(crossings[0]?.along).toBeCloseTo(on, -1);
    const faces = facesOf(corridor, on);
    expect(faces.filter(is(CROSSBUCK_WHITE))).toHaveLength(4);
    expect(
      faces.filter((face) => is(CROSSING_PANEL)(face) && laidOnTheRoad(face, on)).length,
    ).toBeGreaterThan(0);
  });

  /** One route's fixture: its own lines and streets, read by `levelCrossings` and `routeBridges`. */
  function fixture(profile: RouteProfile) {
    const origin = corridorOrigin(profile);
    const seed = scatterSeed(profile);
    const total: number = profile.totalDistance;
    const wrap = (along: number) => (profile.loop ? ((along % total) + total) % total : along);
    /** A line at grade across the route at `at`, leaning `skew` metres along it each 50 m out. */
    const across = (at: number, skew = 0): RailFeature => ({
      kindDetail: 'rail',
      grade: 'ground',
      line: ringBeside(
        profile,
        origin,
        skew === 0
          ? [
              [at, -100],
              [at, 100],
            ]
          : [
              [wrap(at - skew), -50],
              [wrap(at + skew), 50],
            ],
      ),
    });
    const bridge = (pairs: Pairs): StreetFeature => ({
      kind: 'minor_road',
      kindDetail: '',
      grade: 'bridge',
      line: ringBeside(profile, origin, pairs),
    });
    const corridorOf = (
      rails: readonly RailFeature[],
      streets: readonly StreetFeature[],
    ): WorldCorridor => ({
      routeId: 'rail-under-road-passes',
      origin,
      covered: () => true,
      coveredBoxes: [],
      landUse: [],
      buildings: [],
      paths: [],
      streets,
      rails,
    });
    /** The faces laid on the road within 20 m of `at`, of a frame `rider` metres along. */
    const laid = (
      rails: readonly RailFeature[],
      streets: readonly StreetFeature[],
      rider: number,
      at: number,
    ): number => {
      const start = atStartLine(profile);
      const frame = sceneFrame({
        profile,
        origin,
        state: { ...start, ride: { ...start.ride, distance: metres(rider) } },
        worldCorridor: corridorOf(rails, streets),
      });
      let count = 0;
      for (const { mesh } of frame.sideRoads) {
        for (let index = 0; index + 5 < mesh.indices.length; index += 6) {
          const corners = [0, 1, 2].map((k) => {
            const vertex = mesh.indices[index + k] as number;
            const x = mesh.positions[vertex * 3] as number;
            const z = mesh.positions[vertex * 3 + 2] as number;
            const near = nearestOnDrawnRoad(profile, origin, x, z, 1_000);
            if (near === undefined) throw new Error('a vertex off the fixture');
            return { ...near, y: mesh.positions[vertex * 3 + 1] as number };
          });
          const lateral = corners.reduce((sum, corner) => sum + corner.lateral, 0) / 3;
          const gap = Math.abs((corners[0]?.along ?? 0) - at);
          const off = profile.loop ? Math.min(gap, total - gap) : gap;
          if (
            Math.abs(lateral) < HALF &&
            off < 20 &&
            corners.some(
              (corner) => corner.y > elevationAt(profile, metres(corner.along)) - origin.elevation,
            )
          ) {
            count += 1;
          }
        }
      }
      return count;
    };
    const crossings = (rails: readonly RailFeature[], streets: readonly StreetFeature[]) => {
      const corridor: WorldCorridor = {
        routeId: 'rail-under-road-passes',
        origin,
        covered: () => true,
        coveredBoxes: [],
        landUse: [],
        buildings: [],
        paths: [],
        streets,
        rails,
      };
      return {
        spans: routeBridges(corridor, profile, origin),
        alongs: levelCrossings(corridor, profile, origin, seed).map((junction) => junction.along),
      };
    };
    return { across, bridge, crossings, laid };
  }

  it('out and back: under the bridge on both passes, and a crossing away from it kept on both', () => {
    const route = outAndBackRoute();
    const total: number = route.totalDistance;
    const { across, bridge, crossings } = fixture(route);
    const rails = [across(300), across(530), across(900)];
    const without = crossings(rails, []).alongs;
    // Each line crossed out and back.
    expect(without).toHaveLength(6);
    const { spans, alongs } = crossings(rails, [
      bridge([
        [500, 0],
        [560, 0],
      ]),
    ]);
    // The bridge, once each way, and nothing ridden between.
    expect(spans).toHaveLength(2);
    for (const [from, to] of spans) expect(to - from).toBeLessThan(80);
    const near = (want: number) => alongs.some((along) => Math.abs(along - want) < 15);
    expect(near(530)).toBe(false);
    expect(near(total - 530)).toBe(false);
    for (const kept of [300, 900, total - 900, total - 300]) expect(near(kept)).toBe(true);
    expect(alongs).toHaveLength(4);
  });

  it('a loop with the bridge across its start line: the crossings round the lap are kept', () => {
    const route = circuitRoute(300);
    const total: number = route.totalDistance;
    const { across, bridge, crossings } = fixture(route);
    const quarter = total / 4;
    const { spans, alongs } = crossings(
      [across(quarter), across(2 * quarter), across(0)],
      [
        bridge([
          [total - 30, 0],
          [total - 15, 0],
          [total - 2, 0],
          [2, 0],
          [15, 0],
          [30, 0],
        ]),
      ],
    );
    // To the line's end and from its start, and no more.
    const covered = spans.reduce((sum, [from, to]) => sum + to - from, 0);
    expect(covered).toBeGreaterThan(40);
    expect(covered).toBeLessThan(80);
    const near = (want: number) => alongs.some((along) => Math.abs(along - want) < 15);
    expect(near(quarter)).toBe(true);
    expect(near(2 * quarter)).toBe(true);
    // The line across the start line itself, under both ends of the bridge.
    expect(near(0) || near(total)).toBe(false);
  });

  it.each([
    ['at it', 0, 0],
    ['a hair short of it', -0.2, 0],
    ['askew, 3 m short of it', -3, 20],
  ] as const)(
    'a loop’s start line: a line %s, laid on no road under the bridge across it',
    (_name, past, skew) => {
      const route = circuitRoute(300);
      const total: number = route.totalDistance;
      const { across, bridge, laid } = fixture(route);
      const over = bridge([
        [total - 30, 0],
        [total - 15, 0],
        [total - 2, 0],
        [2, 0],
        [15, 0],
        [30, 0],
      ]);
      const at = past === 0 ? 0 : total + past;
      // Non-vacuity: with no bridge the crossing is laid on the road.
      expect(laid([across(at, skew)], [], total - 30, at)).toBeGreaterThan(0);
      expect(laid([across(at, skew)], [over], total - 30, at)).toBe(0);
    },
  );

  it('a loop’s start line: a viaduct beside the route’s street at grade through it leaves its crossings alone', () => {
    const route = circuitRoute(300);
    const total: number = route.totalDistance;
    const origin = corridorOrigin(route);
    const { across, crossings } = fixture(route);
    /** A way through the start line, `lateral` off the road, its points `phase` metres on from even. */
    const through = (grade: StreetGrade, lateral: number, phase: number): StreetFeature => {
      const pairs: [number, number][] = [];
      for (let along = total - 60 + phase; along < total; along += 2) pairs.push([along, lateral]);
      for (let along = phase; along <= 60; along += 2) pairs.push([along, lateral]);
      return { kind: 'minor_road', kindDetail: '', grade, line: ringBeside(route, origin, pairs) };
    };
    // Phases put a viaduct point a hair either side of the start line, so a step astride it is split
    // into a long half and a sliver, or a half of no length.
    for (const [lateral, phase] of [
      [3, 0.37],
      [6, 0.37],
      [3, 0.1],
      [6, 0.24],
      [3, 1.63],
      [6, 1.9],
    ] as const) {
      const streets = [through('ground', 0, 0), through('bridge', lateral, phase)];
      expect(crossings([], streets).spans).toEqual([]);
      for (const at of [total - 1.5, total - 0.5, 0, 0.05, 0.5, 1.5]) {
        expect(crossings([across(at)], streets).alongs).toHaveLength(1);
      }
    }
  });

  it('out and back with the way back 6 m off the way out: under the bridge on both passes alike', () => {
    const route = outAndBackRoute({ offset: 6 });
    const { across, bridge, crossings } = fixture(route);
    const rails = [across(530)];
    expect(crossings(rails, []).alongs).toHaveLength(2);
    const { spans, alongs } = crossings(rails, [
      bridge([
        [500, 0],
        [560, 0],
      ]),
    ]);
    expect(spans).toHaveLength(2);
    expect(alongs).toEqual([]);
  });

  /** The route's own street as {@link ROUTE_ON_A_BRIDGE} maps it, `lateral` metres off the drawn road. */
  const routeStreetAt = (lateral: number): StreetFeature[] => [
    street(
      [
        [AT - 400, lateral],
        [AT - 40, lateral],
      ],
      'ground',
    ),
    street(
      [
        [AT - 40, lateral],
        [AT + 40, lateral],
      ],
      'bridge',
    ),
    street(
      [
        [AT + 40, lateral],
        [AT + 400, lateral],
      ],
      'ground',
    ),
  ];

  for (const lateral of [3, 4, 5, 6, 7.5]) {
    it(`the route’s own street mapped ${String(lateral)} m off the drawn road is still its bridge`, () => {
      const corridor = corridorOf([lineAcross()], routeStreetAt(lateral));
      expect(levelCrossings(corridor, HUMP, ORIGIN, SEED)).toEqual([]);
      const faces = facesOf(corridor);
      expect(faces.filter(is(CROSSBUCK_WHITE))).toEqual([]);
      expect(faces.filter((face) => laidOnTheRoad(face))).toEqual([]);
    });
  }

  for (const inside of [1, 2.5]) {
    it(`a line ${String(inside)} m inside a bridge’s end, the map wandering off the drawn road there, passes under`, () => {
      // The street at grade on the drawn road to the node; the bridge from it eases 0.3 m off.
      const wandering = [
        street(
          [
            [AT - 400, 0],
            [AT - 40, 0],
          ],
          'ground',
        ),
        street(
          [
            [AT - 40, 0],
            [AT - 36, 0.3],
            [AT + 36, 0.3],
            [AT + 40, 0],
          ],
          'bridge',
        ),
        street(
          [
            [AT + 40, 0],
            [AT + 400, 0],
          ],
          'ground',
        ),
      ];
      for (const at of [AT - 40 + inside, AT + 40 - inside]) {
        const corridor = corridorOf([lineAcross(0, at)], wandering);
        expect(levelCrossings(corridor, HUMP, ORIGIN, SEED)).toEqual([]);
      }
      const [span] = routeBridges(corridorOf([], wandering), HUMP, ORIGIN);
      expect(span?.[0]).toBeCloseTo(AT - 40, 0);
      expect(span?.[1]).toBeCloseTo(AT + 40, 0);
    });
  }

  for (const lateral of [5, 7]) {
    it(`a street at grade ${String(lateral)} m beside the route’s bridge the whole way is not nearer: the line passes under`, () => {
      const beside = street(
        [
          [AT - 400, lateral],
          [AT + 400, lateral],
        ],
        'ground',
      );
      const corridor = corridorOf([lineAcross()], [...ROUTE_ON_A_BRIDGE, beside]);
      expect(levelCrossings(corridor, HUMP, ORIGIN, SEED)).toEqual([]);
    });
  }

  it('a street in a tunnel along under the route’s bridge is not a street at grade nearer it', () => {
    const tunnel = street(
      [
        [AT - 60, 0],
        [AT + 60, 0],
      ],
      'tunnel',
    );
    const corridor = corridorOf([lineAcross()], [...routeStreetAt(3), tunnel]);
    expect(levelCrossings(corridor, HUMP, ORIGIN, SEED)).toEqual([]);
  });

  for (const lateral of [5, 6]) {
    it(`two one-way bridges ${String(lateral)} m either side of the drawn road carry it`, () => {
      const corridor = corridorOf(
        [lineAcross()],
        [...routeStreetAt(-lateral), ...routeStreetAt(lateral)],
      );
      expect(levelCrossings(corridor, HUMP, ORIGIN, SEED)).toEqual([]);
      expect(facesOf(corridor).filter((face) => laidOnTheRoad(face))).toEqual([]);
    });
  }

  for (const [name, skew] of [
    ['30 degrees', 350],
    ['18 degrees', 600],
  ] as const) {
    it(`a bridge mapped 12 m long under a line at ${name}: nothing of the track laid on the road`, () => {
      const corridor = corridorOf(
        [lineAcross(skew)],
        [
          street(
            [
              [AT - 400, 0],
              [AT - 6, 0],
            ],
            'ground',
          ),
          street(
            [
              [AT - 6, 0],
              [AT + 6, 0],
            ],
            'bridge',
          ),
          street(
            [
              [AT + 6, 0],
              [AT + 400, 0],
            ],
            'ground',
          ),
        ],
      );
      const faces = facesOf(corridor);
      expect(faces.filter(is(CROSSING_PANEL))).toEqual([]);
      expect(faces.filter((face) => laidOnTheRoad(face))).toEqual([]);
      expect(faces.filter(is(CROSSBUCK_WHITE))).toEqual([]);
    });
  }

  it('a bridge mapped beside the route, not carrying it, leaves the crossing alone', () => {
    for (const [lateral, kind] of [
      [6, 'highway'],
      [7.5, 'major_road'],
    ] as const) {
      const viaduct = street(
        [
          [AT - 300, lateral],
          [AT + 300, lateral],
        ],
        'bridge',
        kind,
      );
      const corridor = corridorOf([lineAcross()], [...ROUTE_AT_GRADE, viaduct]);
      expect(routeBridges(corridor, HUMP, ORIGIN)).toEqual([]);
      expect(levelCrossings(corridor, HUMP, ORIGIN, SEED)).toHaveLength(1);
    }
  });
});
