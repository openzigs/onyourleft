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
import { northRoute } from './route-fixtures-testing';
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

function street(pairs: Pairs, grade: StreetGrade): StreetFeature {
  return { kind: 'minor_road', kindDetail: '', grade, line: ringBeside(HUMP, ORIGIN, pairs) };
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

/** A line at grade across the route at `AT`, square, or leaning `skew` metres along it each 200 m out. */
const lineAcross = (skew = 0) =>
  rail([
    [AT - skew, -200],
    [AT + skew, 200],
  ]);

interface Face {
  readonly colour: readonly [number, number, number];
  readonly corners: readonly { along: number; lateral: number; y: number }[];
}

/** Every quad of every side road a frame 30 m short of the crossing hands the renderer. */
function facesOf(corridor: WorldCorridor): Face[] {
  const start = atStartLine(HUMP);
  const frame = sceneFrame({
    profile: HUMP,
    origin: ORIGIN,
    state: { ...start, ride: { ...start.ride, distance: metres(AT - 30) } },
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

/** A face over the carriageway within 20 m of the crossing: its centre on the road's width. */
function onTheRoad(face: Face): boolean {
  const mean = (pick: (corner: Face['corners'][number]) => number) =>
    face.corners.reduce((sum, corner) => sum + pick(corner), 0) / face.corners.length;
  return Math.abs(mean((c) => c.lateral)) < HALF && Math.abs(mean((c) => c.along) - AT) < 20;
}

/**
 * A face laid ON the road: over the carriageway, and not under its surface. A
 * corner of the bed that a skew crossing brings a few centimetres under the
 * road's edge is beneath the road, as the track is, and is not a second surface.
 */
function laidOnTheRoad(face: Face): boolean {
  return onTheRoad(face) && face.corners.some((corner) => corner.y > roadAt(corner.along));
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
        expect(faces.filter(laidOnTheRoad)).toEqual([]);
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
    const girders = faces.filter(is(DECK_GIRDER)).filter(onTheRoad);
    expect(girders.length).toBeGreaterThan(0);
    const clear = DECK_CLEARANCE_METRES - DECK_KERB_METRES - DECK_GIRDER_METRES;
    for (const face of faces.filter(onTheRoad)) {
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
    expect(faces.filter(is(CROSSING_PANEL)).filter(laidOnTheRoad).length).toBeGreaterThan(0);
  });

  it('beside a street that crosses OVER the route on a bridge: an overpass is not the route’s bridge', () => {
    const overpass = street(
      [
        [AT + 6, -120],
        [AT + 6, 120],
      ],
      'bridge',
    );
    const corridor = corridorOf([lineAcross()], [...ROUTE_AT_GRADE, overpass]);
    expect(routeBridges(corridor, HUMP, ORIGIN)).toEqual([]);
    expect(levelCrossings(corridor, HUMP, ORIGIN, SEED)).toHaveLength(1);
    expect(facesOf(corridor).filter(is(CROSSBUCK_WHITE))).toHaveLength(4);
  });
});
