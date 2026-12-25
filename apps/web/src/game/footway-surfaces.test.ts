// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #2972: the mapped footways drawn. Read back through the path a consumer
 * uses — `sceneFrame`'s `footways`, which the renderer's `FootwayBelt` draws —
 * and, for the belt, off the buffers it uploads.
 */

import { describe, expect, it } from 'vitest';

import { metres } from '@onyourleft/domain';
import type { PathFeature } from '@onyourleft/map-features';

import { linearColour } from './cross-streets';
import { FOOTWAYS_FIXTURE_CROSSING, footwaysFixture } from './footprint-fixtures-testing';
import {
  FOOTWAY_DRAW_METRES,
  FOOTWAY_FRAME_TRIANGLES,
  FOOTWAY_GROUND_HOLD_METRES,
  FOOTWAY_LIFT_METRES,
  FOOTWAY_SURFACE_COLOURS,
  FOOTWAY_SURFACE_WIDTHS,
  FOOTWAY_WEAR_METRES,
  FOOTWAY_WORN_COLOUR,
  footwaysInView,
  footwaySurfacesSteps,
  footwayTriangles,
  NO_FOOTWAYS,
  ROAD_HALF_WIDTH_METRES,
  STEP_SHADE_COLOUR,
  surfaceKindOf,
  ZEBRA_LENGTH_METRES,
  ZEBRA_STRIPES,
  zebraAlongs,
  type FootwayPiece,
  type FootwaySurfaceKind,
} from './footway-surfaces';
import { landClassMask, NO_LAND_CLASS, type LandClassMask } from './land-class';
import { standingOnGround, terrainCorridor } from './landform';
import { onPavement, pavementBands } from './people';
import { distanceToDrawnRoad, nearestOnDrawnRoad } from './road-grid';
import {
  DOUBLED_BACK_LEGS_APART_METRES,
  DOUBLED_BACK_TURN_METRES,
  doubledBackDescentRoute,
  northRoute,
} from './route-fixtures-testing';
import { scatterSeed } from './scatter';
import { sceneFrame } from './scene';
import { siteAt, siteSpacing, type Site } from './settlements';
import { atStartLine } from './simulation';
import { corridorOrigin, drawnRoadFrame, roadCorridor } from './terrain';
import { FootwayBelt } from './three-renderer';
import type { WorldCorridor } from './world-data/corridor';

const TOWN = footwaysFixture();
const LAND = landClassMask(TOWN.corridor);

function frameAt(distance: number, extra: Record<string, unknown> = {}) {
  const start = atStartLine(TOWN.profile);
  return sceneFrame({
    profile: TOWN.profile,
    origin: TOWN.origin,
    state: { ...start, ride: { ...start.ride, distance: metres(distance) } },
    worldCorridor: TOWN.corridor,
    landClass: LAND,
    ...extra,
  });
}

function ofKind(pieces: readonly FootwayPiece[], kind: FootwaySurfaceKind): FootwayPiece[] {
  return pieces.filter((piece) => piece.kind === kind);
}

/** Every vertex of `pieces` as `{ x, y, z }`. */
function verticesOf(pieces: readonly FootwayPiece[]): { x: number; y: number; z: number }[] {
  const out: { x: number; y: number; z: number }[] = [];
  for (const piece of pieces) {
    for (let at = 0; at + 2 < piece.positions.length; at += 3) {
      out.push({
        x: piece.positions[at] as number,
        y: piece.positions[at + 1] as number,
        z: piece.positions[at + 2] as number,
      });
    }
  }
  return out;
}

/** Each triangle's middle in plan, and the `y` of its face normal (positive faces up). */
function trianglesOf(piece: FootwayPiece): { x: number; z: number; up: number }[] {
  const p = piece.positions;
  const out: { x: number; z: number; up: number }[] = [];
  for (let at = 0; at + 2 < piece.indices.length; at += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => (piece.indices[at + k] as number) * 3) as [
      number,
      number,
      number,
    ];
    const e1x = (p[b] as number) - (p[a] as number);
    const e1z = (p[b + 2] as number) - (p[a + 2] as number);
    const e2x = (p[c] as number) - (p[a] as number);
    const e2z = (p[c + 2] as number) - (p[a + 2] as number);
    out.push({
      x: ((p[a] as number) + (p[b] as number) + (p[c] as number)) / 3,
      z: ((p[a + 2] as number) + (p[b + 2] as number) + (p[c + 2] as number)) / 3,
      up: e1z * e2x - e1x * e2z,
    });
  }
  return out;
}

function hasColour(piece: FootwayPiece, packed: number): boolean {
  const [r, g, b] = linearColour(packed);
  for (let at = 0; at + 2 < piece.colours.length; at += 3) {
    if (
      Math.abs((piece.colours[at] as number) - r) < 1e-6 &&
      Math.abs((piece.colours[at + 1] as number) - g) < 1e-6 &&
      Math.abs((piece.colours[at + 2] as number) - b) < 1e-6
    )
      return true;
  }
  return false;
}

describe('what a footway is drawn as — #2972', () => {
  const at = (kind: ReturnType<typeof LAND.classAt>): LandClassMask => ({
    ...NO_LAND_CLASS,
    classAt: () => kind,
  });

  it('draws steps and cycleways by their tags, sidewalks paved, and a path by the land it crosses', () => {
    expect(surfaceKindOf('steps', at('park'), 0, 0)).toBe('steps');
    expect(surfaceKindOf('cycleway', at('built-up'), 0, 0)).toBe('cycleway');
    expect(surfaceKindOf('sidewalk', at('park'), 0, 0)).toBe('footway');
    expect(surfaceKindOf('pedestrian', at('farmland'), 0, 0)).toBe('footway');
    expect(surfaceKindOf('footway', at('built-up'), 0, 0)).toBe('footway');
    expect(surfaceKindOf('footway', at('park'), 0, 0)).toBe('park-path');
    expect(surfaceKindOf('footway', at('wood'), 0, 0)).toBe('park-path');
    expect(surfaceKindOf('', at('farmland'), 0, 0)).toBe('park-path');
    expect(surfaceKindOf('path', at('park'), 0, 0)).toBe('park-path');
    expect(surfaceKindOf('path', at('built-up'), 0, 0)).toBe('footway');
  });
});

describe('the footways through sceneFrame — #2972', () => {
  it('draws the suburb’s sidewalks and cycleway, each in its own colour, round the camera', () => {
    const footways = frameAt(1_250).footways;
    const paved = ofKind(footways, 'footway');
    const cycleways = ofKind(footways, 'cycleway');
    expect(paved.length).toBeGreaterThan(4);
    expect(cycleways.length).toBeGreaterThan(1);
    expect(paved.every((piece) => hasColour(piece, FOOTWAY_SURFACE_COLOURS.footway))).toBe(true);
    expect(cycleways.every((piece) => hasColour(piece, FOOTWAY_SURFACE_COLOURS.cycleway))).toBe(
      true,
    );
    // Both sides of the road: some paved vertices right of it, some left.
    const laterals = verticesOf(paved).map(
      (v) => nearestOnDrawnRoad(TOWN.profile, TOWN.origin, v.x, v.z, 20)?.lateral ?? 0,
    );
    expect(laterals.some((lateral) => lateral > 4)).toBe(true);
    expect(laterals.some((lateral) => lateral < -4)).toBe(true);
    // Each as wide as its kind: a sidewalk 6 m out spans 5 to 7 m.
    expect(Math.max(...laterals.map(Math.abs))).toBeCloseTo(
      6 + FOOTWAY_SURFACE_WIDTHS.footway / 2,
      1,
    );
  });

  it('draws the park’s path, its footway as a park path and its steps in alternating treads', () => {
    const footways = frameAt(1_900).footways;
    const park = ofKind(footways, 'park-path');
    const steps = ofKind(footways, 'steps');
    expect(park.length).toBeGreaterThan(2);
    expect(steps.length).toBe(1);
    expect(park.every((piece) => hasColour(piece, FOOTWAY_SURFACE_COLOURS['park-path']))).toBe(
      true,
    );
    const flight = steps[0] as FootwayPiece;
    expect(hasColour(flight, FOOTWAY_SURFACE_COLOURS.steps)).toBe(true);
    expect(hasColour(flight, STEP_SHADE_COLOUR)).toBe(true);
    // Treads every half metre: many more triangles than a 2 m ribbon's two a segment.
    expect(flight.indices.length / 3).toBeGreaterThan(8);
  });

  it('lies on the ground the frame draws, faces up, and never over the carriageway', () => {
    for (const distance of [1_250, 1_900]) {
      const frame = frameAt(distance);
      const ribbons = frame.footways.filter((piece) => piece.kind !== 'crossing');
      const vertices = verticesOf(ribbons);
      expect(vertices.length).toBeGreaterThan(100);
      const stood = standingOnGround(vertices, frame.terrain.mesh);
      let compared = 0;
      for (const v of stood) {
        const drawn = vertices.find((w) => w.x === v.x && w.z === v.z);
        if (drawn === undefined) continue;
        compared += 1;
        // Its lift over the drawn ground, to a centimetre either way.
        expect(drawn.y - v.y).toBeGreaterThan(FOOTWAY_LIFT_METRES - 0.01);
        expect(drawn.y - v.y).toBeLessThan(FOOTWAY_LIFT_METRES + 0.01);
      }
      expect(compared).toBeGreaterThan(vertices.length / 2);
      for (const v of vertices) {
        expect(distanceToDrawnRoad(TOWN.profile, TOWN.origin, v.x, v.z, 10)).toBeGreaterThanOrEqual(
          ROAD_HALF_WIDTH_METRES - 1e-3,
        );
      }
      for (const piece of ribbons) {
        for (const triangle of trianglesOf(piece)) expect(triangle.up).toBeGreaterThan(0);
      }
    }
  });

  it('draws one zebra where the mapped crossing crosses the road, across the carriageway', () => {
    const footways = frameAt(1_250).footways;
    const zebras = ofKind(footways, 'crossing');
    expect(zebras).toHaveLength(1);
    const zebra = zebras[0] as FootwayPiece;
    expect(zebra.indices.length / 3).toBe(ZEBRA_STRIPES * 2);
    expect(hasColour(zebra, FOOTWAY_SURFACE_COLOURS.crossing)).toBe(true);
    for (const v of verticesOf([zebra])) {
      const near = nearestOnDrawnRoad(TOWN.profile, TOWN.origin, v.x, v.z, 10);
      expect(near).toBeDefined();
      expect(Math.abs(near?.lateral ?? 99)).toBeLessThanOrEqual(ROAD_HALF_WIDTH_METRES);
      expect(Math.abs((near?.along ?? 0) - FOOTWAYS_FIXTURE_CROSSING)).toBeLessThanOrEqual(
        ZEBRA_LENGTH_METRES / 2 + 0.01,
      );
    }
    for (const triangle of trianglesOf(zebra)) expect(triangle.up).toBeGreaterThan(0);
    // And the side street's crossing, which never meets the route, has none.
    expect(zebraAlongs(TOWN.corridor.paths, TOWN.profile, TOWN.origin)).toHaveLength(1);
  });

  it('draws nothing beyond its reach, and nothing at all with the lever off or no corridor', () => {
    // 2 900 m: the nearest footway is the park's, 750 m back.
    expect(frameAt(2_900).footways).toBe(NO_FOOTWAYS);
    expect(frameAt(1_250, { footwaysOff: true }).footways).toBe(NO_FOOTWAYS);
    expect(frameAt(1_250, { worldCorridor: undefined, landClass: undefined }).footways).toBe(
      NO_FOOTWAYS,
    );
    const frame = frameAt(1_250);
    for (const v of verticesOf(frame.footways)) {
      // A chunk is in reach by its box: a vertex at most a chunk's length past it.
      expect(Math.hypot(v.x - frame.camera.x, v.z - frame.camera.z)).toBeLessThan(
        FOOTWAY_DRAW_METRES + 70,
      );
    }
  });

  it('hands over the same pieces while the same are in reach, so the belt does not re-upload', () => {
    const first = frameAt(1_250).footways;
    const second = frameAt(1_250).footways;
    expect(second).toHaveLength(first.length);
    second.forEach((piece, index) => expect(piece).toBe(first[index]));
  });
});

/** A level road due north, a corridor with `paths` and covered everywhere. */
const FARMLAND = northRoute(6_000, () => 40);
const ORIGIN = corridorOrigin(FARMLAND);
const SEED = scatterSeed(FARMLAND);

function corridorWith(paths: PathFeature[], landUse: WorldCorridor['landUse'] = []): WorldCorridor {
  return {
    routeId: 'footway-surfaces',
    origin: ORIGIN,
    covered: () => true,
    coveredBoxes: [{ minX: -1_000, maxX: 1_000, minZ: -500, maxZ: 6_500 }],
    landUse,
    buildings: [],
    paths,
    streets: [],
  };
}

/** A line `offset` metres along the drawn road's normal, from `from` to `to`, every `step`. */
function besideRoad(from: number, to: number, offset: number, step = 2): Float32Array {
  const points: number[] = [];
  for (let at = from; at <= to; at += step) {
    const road = drawnRoadFrame(FARMLAND, ORIGIN, at);
    if (road === undefined) continue;
    points.push(road.x + road.normalX * offset, road.z + road.normalZ * offset);
  }
  return Float32Array.from(points);
}

/**
 * The ground a frame draws about `along` on {@link FARMLAND}, 300 m either
 * way. Lent storage (`landform.ts` §`terrainCorridor`): built for each call
 * that reads it, never held across a frame.
 */
function groundAround(along: number, land: LandClassMask = NO_LAND_CLASS) {
  return terrainCorridor(
    FARMLAND,
    ORIGIN,
    roadCorridor(FARMLAND, ORIGIN, along, { behindMetres: 300, aheadMetres: 300 }),
    SEED,
    land,
  );
}

function cameraAt(along: number): NonNullable<ReturnType<typeof drawnRoadFrame>> {
  const road = drawnRoadFrame(FARMLAND, ORIGIN, along);
  if (road === undefined) throw new Error('no road');
  return road;
}

describe('a zebra only where a crossing crosses the road — #2972', () => {
  it('draws none for a crossing mapped along the kerb, and one for each crossing of the road, two ways of one merged', () => {
    const along: PathFeature = {
      kind: 'path',
      kindDetail: 'crossing',
      line: besideRoad(500, 540, 3),
    };
    expect(zebraAlongs([along], FARMLAND, ORIGIN)).toEqual([]);
    const across = (at: number, from: number, to: number): PathFeature => {
      const road = cameraAt(at);
      return {
        kind: 'path',
        kindDetail: 'crossing',
        line: Float32Array.from([
          road.x + road.normalX * from,
          road.z + road.normalZ * from,
          road.x + road.normalX * to,
          road.z + road.normalZ * to,
        ]),
      };
    };
    const zebras = zebraAlongs(
      [across(800, -6, 6), across(802, 6, -6), across(1_400, 6, -6)],
      FARMLAND,
      ORIGIN,
    );
    expect(zebras).toHaveLength(2);
    expect(zebras[0]).toBeCloseTo(800, 0);
    expect(zebras[1]).toBeCloseTo(1_400, 0);
    // A "crossing" longer than any carriageway is not read, a hostile tile's bound.
    expect(zebraAlongs([across(800, -60, 60)], FARMLAND, ORIGIN)).toEqual([]);
    expect(zebraAlongs([across(800, -40, 40)], FARMLAND, ORIGIN)).toHaveLength(1);
    // A footway that is not a crossing makes no zebra, whatever it crosses.
    expect(
      zebraAlongs([{ ...across(800, -6, 6), kindDetail: 'footway' }], FARMLAND, ORIGIN),
    ).toEqual([]);
  });
});

describe('where a ribbon ends — #4876', () => {
  /** A line across the road's own normal at `at`, from `from` to `to` metres off the centreline, drifting `drift` along. */
  const across = (at: number, from: number, to: number, drift = 0): Float32Array => {
    const [a, b] = [cameraAt(at), cameraAt(at + drift)];
    return Float32Array.from([
      a.x + a.normalX * from,
      a.z + a.normalZ * from,
      b.x + b.normalX * to,
      b.z + b.normalZ * to,
    ]);
  };
  const path = (kindDetail: string, line: Float32Array): PathFeature => ({
    kind: 'path',
    kindDetail,
    line,
  });
  /** Every ribbon vertex a frame at 800 m draws of `paths`, by where it is to the road. */
  function drawnOf(paths: PathFeature[], streets: WorldCorridor['streets'] = []) {
    const camera = cameraAt(800);
    const pieces = footwaysInView(
      { ...corridorWith(paths), streets },
      FARMLAND,
      ORIGIN,
      SEED,
      NO_LAND_CLASS,
      camera.x,
      camera.z,
      [],
      groundAround(800),
    ).filter(({ kind }) => kind !== 'crossing');
    const vertices = verticesOf(pieces).map(({ x, z }) => {
      const near = nearestOnDrawnRoad(FARMLAND, ORIGIN, x, z, 80);
      if (near === undefined) throw new Error('a vertex off the road');
      return near;
    });
    return { pieces, vertices };
  }
  const nearest = (vertices: readonly { readonly distance: number }[]): number =>
    Math.min(...vertices.map(({ distance }) => distance));
  /** How wide the ribbon is `out` metres from the road, for one that runs straight out of it. */
  const widthAt = (vertices: ReturnType<typeof drawnOf>['vertices'], out: number): number => {
    const row = vertices.filter(({ lateral }) => Math.abs(lateral - out) < 0.02);
    return Math.max(...row.map(({ along }) => along)) - Math.min(...row.map(({ along }) => along));
  };

  it('draws a path to the road’s edge along the crossing that carries it over, and no further', () => {
    // As the map has it: a footway to 6.4 m, and a crossing from there to the other side.
    const footway = path('footway', across(800, 30, 6.4));
    const crossing = path('crossing', across(800, 6.4, -5.4));
    const { pieces, vertices } = drawnOf([footway, crossing]);
    expect(pieces.length).toBeGreaterThan(1);
    const right = vertices.filter(({ lateral }) => lateral > 0);
    const left = vertices.filter(({ lateral }) => lateral < 0);
    for (const side of [right, left]) {
      expect(nearest(side)).toBeGreaterThanOrEqual(ROAD_HALF_WIDTH_METRES);
      expect(nearest(side)).toBeLessThan(ROAD_HALF_WIDTH_METRES + 0.1);
    }
    // Both corners are at the edge, a footway's whole width apart.
    expect(widthAt(right, ROAD_HALF_WIDTH_METRES + 0.02)).toBeCloseTo(
      FOOTWAY_SURFACE_WIDTHS.footway,
      1,
    );
    // Where what it carries on is a worn path, the crossing is drawn as that path.
    const worn = drawnOf([path('path', across(800, 30, 6.4)), crossing]);
    const beyond = worn.vertices.filter(({ lateral }) => lateral > 0);
    expect(nearest(beyond)).toBeLessThan(ROAD_HALF_WIDTH_METRES + 0.1);
    expect(widthAt(beyond, ROAD_HALF_WIDTH_METRES + 0.02)).toBeCloseTo(
      FOOTWAY_SURFACE_WIDTHS['park-path'],
      1,
    );
    // And no part of a crossing of any other street is drawn.
    const elsewhere = drawnOf([path('crossing', across(800, 40, 48))]);
    expect(elsewhere.vertices).toEqual([]);
  });

  it('cuts a path that comes in at a slant along the road’s edge, both its corners on it', () => {
    // Mapped to the road's middle, as a path that joins it is; 45 degrees to it.
    const { vertices } = drawnOf([path('footway', across(780, 30, 0, 30))]);
    const atEdge = vertices.filter(({ distance }) => distance < ROAD_HALF_WIDTH_METRES + 0.1);
    expect(nearest(vertices)).toBeGreaterThanOrEqual(ROAD_HALF_WIDTH_METRES);
    const alongs = atEdge.map(({ along }) => along);
    expect(Math.max(...alongs) - Math.min(...alongs)).toBeCloseTo(
      FOOTWAY_SURFACE_WIDTHS.footway * Math.SQRT2,
      0,
    );
  });

  it('wears a path away over its last metres where the map holds no more of it', () => {
    const { pieces, vertices } = drawnOf([path('footway', across(800, 0, 30))]);
    const full = FOOTWAY_SURFACE_WIDTHS.footway;
    expect(widthAt(vertices, 30 - FOOTWAY_WEAR_METRES)).toBeGreaterThan(full * 0.85);
    expect(widthAt(vertices, 30)).toBeLessThan(full * 0.25);
    expect(widthAt(vertices, 30)).toBeGreaterThan(0);
    // Trodden grass at its end, its own surface where it is whole.
    expect(pieces.some((piece) => hasColour(piece, FOOTWAY_WORN_COLOUR))).toBe(true);
    expect(pieces.some((piece) => hasColour(piece, FOOTWAY_SURFACE_COLOURS.footway))).toBe(true);
  });

  it('leaves whole an end another path, a street or a crossing goes on from, and every flight of steps', () => {
    const footway = path('footway', across(800, 8, 30));
    const street = { kind: 'street', kindDetail: 'residential', line: besideRoad(740, 860, 31) };
    const wholeAt = (drawn: ReturnType<typeof drawnOf>): void => {
      expect(widthAt(drawn.vertices, 30)).toBeGreaterThan(FOOTWAY_SURFACE_WIDTHS.footway - 0.05);
      expect(drawn.pieces.some((piece) => hasColour(piece, FOOTWAY_WORN_COLOUR))).toBe(false);
    };
    const inner = path('footway', besideRoad(740, 860, 8));
    const outer = path('footway', besideRoad(700, 900, 31.5));
    // The ends of the paths it meets are out of this frame's reach of the check: only colours near 30 m count.
    const ends = drawnOf([footway, inner, outer]);
    expect(widthAt(ends.vertices, 30)).toBeGreaterThan(FOOTWAY_SURFACE_WIDTHS.footway - 0.05);
    wholeAt(drawnOf([path('footway', across(800, 0, 30))], [street as never]));
    wholeAt(drawnOf([path('footway', across(800, 0, 30)), path('crossing', across(800, 30, 40))]));
    const steps = drawnOf([path('steps', across(800, 0, 30))]);
    expect(widthAt(steps.vertices, 30)).toBeCloseTo(FOOTWAY_SURFACE_WIDTHS.steps, 1);
  });

  it.each([1, -1])(
    'finds the street each of many ends runs into, over the edge of a cell too, and wears the rest away: side %i',
    (side) => {
      // Twenty paths ending 31 m out and a street 33 m out, which are in two cells
      // of the ends' 16 m; the street is mapped every 2 m, beside the first ten only.
      const paths = Array.from({ length: 20 }, (_, index) =>
        path('footway', across(710 + index * 10, 8 * side, 31 * side)),
      );
      const line = besideRoad(700, 803, 33 * side);
      const { vertices } = drawnOf(paths, [
        { kind: 'street', kindDetail: 'residential', line } as never,
      ]);
      const ends = vertices.filter(({ lateral }) => Math.abs(lateral - 31 * side) < 0.02);
      const width = (index: number): number => {
        const alongs = ends
          .map(({ along }) => along - 710 - index * 10)
          .filter((off) => Math.abs(off) < 3);
        return Math.max(...alongs) - Math.min(...alongs);
      };
      const full = FOOTWAY_SURFACE_WIDTHS.footway;
      for (let index = 0; index < 10; index += 1) expect(width(index)).toBeGreaterThan(full - 0.05);
      for (let index = 10; index < 20; index += 1) expect(width(index)).toBeLessThan(full * 0.25);
    },
  );

  it('reads each street against the ends near it, and can be put down between lines', () => {
    /** The steps `count` loose paths and `streets` streets are planned in, and the distances taken. */
    const planned = (count: number, streets: number): { steps: number; distances: number } => {
      const corridor = {
        ...corridorWith(
          Array.from({ length: count }, (_, index) =>
            path('footway', across(500 + index * 20, 12, 30)),
          ),
        ),
        // Each 20 m long and 10 m past the paths' ends: near a few, and met by none.
        streets: Array.from({ length: streets }, (_, index) => ({
          kind: 'street',
          kindDetail: 'residential',
          line: besideRoad(500 + index * 20, 520 + index * 20, 40),
        })) as never,
      };
      const { hypot } = Math;
      let distances = 0;
      Math.hypot = (...of) => {
        distances += 1;
        return hypot(...of);
      };
      try {
        const steps = [...footwaySurfacesSteps(corridor, FARMLAND, ORIGIN, SEED, NO_LAND_CLASS)];
        return { steps: steps.length, distances };
      } finally {
        Math.hypot = hypot;
      }
    };
    const [paths, streets] = [100, 100];
    const both = planned(paths, streets);
    // What the two cost together over what each costs alone: every end asked of
    // every street's ten segments would be 200,000.
    const together = both.distances - planned(paths, 0).distances - planned(1, streets).distances;
    expect(together).toBeLessThan((paths * 2 * streets * 10) / 20);
    // Between the paths as their lines are read, filed, asked and cut, and between the streets.
    expect(both.steps).toBeGreaterThanOrEqual(paths * 4 + streets);
  });
});

describe('kept off what is already there — #2972', () => {
  it('keeps a ribbon’s edge off the carriageway: a sidewalk mapped too near the road is not drawn', () => {
    // 4 m out: its middle is off the road, but a 2 m ribbon's inner edge would be 0.5 m onto it.
    const near = corridorWith([
      { kind: 'path', kindDetail: 'sidewalk', line: besideRoad(500, 700, 4) },
    ]);
    const camera = cameraAt(600);
    expect(
      footwaysInView(
        near,
        FARMLAND,
        ORIGIN,
        SEED,
        NO_LAND_CLASS,
        camera.x,
        camera.z,
        [],
        groundAround(600),
      ),
    ).toEqual([]);
    // The control: 5 m out, it is drawn.
    const clear = corridorWith([
      { kind: 'path', kindDetail: 'sidewalk', line: besideRoad(500, 700, 5) },
    ]);
    expect(
      footwayTriangles(
        footwaysInView(
          clear,
          FARMLAND,
          ORIGIN,
          SEED,
          NO_LAND_CLASS,
          camera.x,
          camera.z,
          [],
          groundAround(600),
        ),
      ),
    ).toBeGreaterThan(150);
  });

  it('draws no footway over mapped water', () => {
    const path = { kind: 'path', kindDetail: 'footway', line: besideRoad(500, 700, 20) };
    const water = landClassMask(
      corridorWith(
        [path],
        [
          {
            layer: 'water',
            kind: 'water',
            rings: [
              Float32Array.from([
                ...[550, 650].flatMap((along) => {
                  const road = cameraAt(along);
                  return [road.x + road.normalX * 10, road.z + road.normalZ * 10];
                }),
                ...[650, 550].flatMap((along) => {
                  const road = cameraAt(along);
                  return [road.x + road.normalX * 30, road.z + road.normalZ * 30];
                }),
              ]),
            ],
          },
        ],
      ),
    );
    const camera = cameraAt(600);
    const dry = footwayTriangles(
      footwaysInView(
        corridorWith([path]),
        FARMLAND,
        ORIGIN,
        SEED,
        NO_LAND_CLASS,
        camera.x,
        camera.z,
        [],
        groundAround(600),
      ),
    );
    const wet = footwaysInView(
      corridorWith([path]),
      FARMLAND,
      ORIGIN,
      SEED,
      water,
      camera.x,
      camera.z,
      [],
      groundAround(600, water),
    );
    expect(dry).toBeGreaterThan(150);
    // The 100 m over the water are gone; the 100 m either side of it are not.
    expect(footwayTriangles(wet)).toBeLessThan(dry * 0.6);
    expect(footwayTriangles(wet)).toBeGreaterThan(dry * 0.35);
    for (const v of verticesOf(wet)) {
      const near = nearestOnDrawnRoad(FARMLAND, ORIGIN, v.x, v.z, 40);
      const inside = near !== undefined && near.along > 552 && near.along < 648;
      expect(inside).toBe(false);
    }
  });

  it('holds the frame to its triangles, nearest first', () => {
    // Forty parallel footways 2.5 m apart, from 8 m to 108 m out on the right, 600 m long.
    const paths = Array.from({ length: 40 }, (_, index) => ({
      kind: 'path',
      kindDetail: 'footway',
      line: besideRoad(300, 900, 8 + index * 2.5),
    }));
    const camera = cameraAt(600);
    const pieces = footwaysInView(
      corridorWith(paths),
      FARMLAND,
      ORIGIN,
      SEED,
      NO_LAND_CLASS,
      camera.x,
      camera.z,
      [],
      groundAround(600),
    );
    const triangles = footwayTriangles(pieces);
    expect(triangles).toBeLessThanOrEqual(FOOTWAY_FRAME_TRIANGLES);
    expect(triangles).toBeGreaterThan(FOOTWAY_FRAME_TRIANGLES * 0.8);
    // What was left out is the farthest: the nearest line is drawn, and nothing
    // drawn is as far from the camera as the reach the cap cut short.
    const laterals = verticesOf(pieces).map(
      (v) => nearestOnDrawnRoad(FARMLAND, ORIGIN, v.x, v.z, 200)?.lateral ?? 0,
    );
    expect(Math.min(...laterals)).toBeLessThan(10);
    const farthest = Math.max(
      ...verticesOf(pieces).map((v) => Math.hypot(v.x - camera.x, v.z - camera.z)),
    );
    expect(farthest).toBeLessThan(FOOTWAY_DRAW_METRES - 40);
  });
});

describe('on the ground the frame draws, along its whole length — #4333', () => {
  // The owner's ride of 2026-12-13: on a descent, a path across the fields to
  // the right rose off the ground in a straight line into the sky. Here a
  // path runs from 12 m to 138 m out on the right of the way back, toward
  // the leg ridden before it, 150 m off and 90 m higher. Past halfway the
  // nearest stretch of the route is that leg, which this frame does not draw.
  const DESCENT = doubledBackDescentRoute();
  const DESCENT_ORIGIN = corridorOrigin(DESCENT);
  const BACK = DOUBLED_BACK_TURN_METRES + (Math.PI * DOUBLED_BACK_LEGS_APART_METRES) / 2 + 400;
  const across = (() => {
    const road = drawnRoadFrame(DESCENT, DESCENT_ORIGIN, BACK);
    if (road === undefined) throw new Error('no road');
    const points: number[] = [];
    for (let out = 12; out <= DOUBLED_BACK_LEGS_APART_METRES - 12; out += 2) {
      points.push(road.x + road.normalX * out, road.z + road.normalZ * out);
    }
    return Float32Array.from(points);
  })();
  const FIELDS: WorldCorridor = {
    routeId: 'doubled-back-descent',
    origin: DESCENT_ORIGIN,
    covered: () => true,
    coveredBoxes: [{ minX: -1_000, maxX: 1_000, minZ: -1_000, maxZ: 2_000 }],
    landUse: [],
    buildings: [],
    paths: [{ kind: 'path', kindDetail: 'path', line: across }],
    streets: [],
  };
  const FIELDS_LAND = landClassMask(FIELDS);

  function descentFrame(distance: number) {
    const start = atStartLine(DESCENT);
    return sceneFrame({
      profile: DESCENT,
      origin: DESCENT_ORIGIN,
      state: { ...start, ride: { ...start.ride, distance: metres(distance) } },
      worldCorridor: FIELDS,
      landClass: FIELDS_LAND,
    });
  }

  it('reproduces the fault: past halfway the path is nearest a pass 90 m higher', () => {
    const passes = [];
    for (let at = 0; at + 1 < across.length; at += 2) {
      const near = nearestOnDrawnRoad(
        DESCENT,
        DESCENT_ORIGIN,
        across[at] as number,
        across[at + 1] as number,
        DOUBLED_BACK_LEGS_APART_METRES,
      );
      if (near !== undefined) passes.push(near.along);
    }
    const earlier = passes.filter((along) => along < DOUBLED_BACK_TURN_METRES);
    expect(earlier.length).toBeGreaterThan(passes.length / 3);
    // 11 % of the route between the two passes beside the path.
    expect((BACK - Math.max(...earlier)) * 0.11).toBeGreaterThan(80);
  });

  it('lies its lift over the drawn ground at every vertex, frame after frame, and climbs no wall', () => {
    // From 190 m short of it, where it is first in reach over the coarser
    // ground far ahead (`terrain.ts` §`CORRIDOR_DENSE_AHEAD_METRES`), to 20 m.
    for (const distance of [BACK - 190, BACK - 100, BACK - 99, BACK - 60, BACK - 20]) {
      const frame = descentFrame(distance);
      const vertices = verticesOf(frame.footways);
      // The first two chunks of the path, and the whole of it once its third
      // is in reach: 63 segments, the two at either end cut in four where the
      // path wears away (#4876), four vertices each.
      expect(vertices.length).toBe(distance < BACK - 100 ? 2 * 32 * 4 : (63 + 4 * 3) * 4);
      const stood = standingOnGround(vertices, frame.terrain.mesh);
      // Every vertex is over the frame's ground mesh …
      expect(stood).toHaveLength(vertices.length);
      stood.forEach((ground, index) => {
        const drawn = vertices[index] as { y: number };
        // … and lies FOOTWAY_LIFT_METRES over it, give or take the hold: 2 to 6 cm.
        expect(drawn.y - ground.y).toBeGreaterThanOrEqual(
          FOOTWAY_LIFT_METRES - FOOTWAY_GROUND_HOLD_METRES - 1e-3,
        );
        expect(drawn.y - ground.y).toBeLessThanOrEqual(
          FOOTWAY_LIFT_METRES + FOOTWAY_GROUND_HOLD_METRES + 1e-3,
        );
      });
      // And no wall: no 2 m segment of it rises as much as it runs. The
      // fields between the legs rise toward the earlier one by 0.7 m at most.
      for (const piece of frame.footways) {
        const p = piece.positions;
        for (let at = 0; at + 11 < p.length; at += 12) {
          const rise = Math.abs((p[at + 7] as number) - (p[at + 1] as number));
          expect(rise).toBeLessThan(2);
        }
      }
    }
  });

  it('hands over the same pieces from frame to frame while the ground under them holds', () => {
    const first = descentFrame(BACK - 100).footways;
    const next = descentFrame(BACK - 99.5).footways;
    expect(first.length).toBeGreaterThan(0);
    expect(next).toHaveLength(first.length);
    next.forEach((piece, index) => expect(piece).toBe(first[index]));
  });

  it('rewrites a piece in place once the ground under it moves past the hold, and not before', () => {
    const corridor = corridorWith([
      { kind: 'path', kindDetail: 'footway', line: besideRoad(560, 700, 20) },
    ]);
    const camera = cameraAt(600);
    const lent = groundAround(600);
    // Copies, the ground raised by `by` everywhere: the lent mesh is rewritten by the next build.
    const raised = (by: number) => ({
      ...lent,
      vertices: lent.vertices.map((value, index) => (index % 3 === 1 ? value + by : value)),
    });
    const [level, within, past] = [
      raised(0),
      raised(FOOTWAY_GROUND_HOLD_METRES / 2),
      raised(FOOTWAY_GROUND_HOLD_METRES * 2),
    ];
    const draw = (ground: typeof level) =>
      footwaysInView(
        corridor,
        FARMLAND,
        ORIGIN,
        SEED,
        NO_LAND_CLASS,
        camera.x,
        camera.z,
        [],
        ground,
      );
    const first = draw(level);
    expect(first.length).toBeGreaterThan(0);
    const before = first.map((piece) => Float32Array.from(piece.positions));
    // Within the hold: the same pieces, untouched, so the belt uploads nothing.
    const held = draw(within);
    held.forEach((piece, index) => {
      expect(piece).toBe(first[index]);
      expect(piece.revision).toBe(0);
      expect(Array.from(piece.positions)).toEqual(Array.from(before[index] as Float32Array));
    });
    // Past it: the same pieces — the belt must not merge and upload them anew —
    // their heights laid on the ground as it now is, and nothing else moved.
    const moved = draw(past);
    expect(moved).toHaveLength(first.length);
    moved.forEach((piece, index) => {
      expect(piece).toBe(first[index]);
      expect(piece.revision).toBe(1);
      const was = before[index] as Float32Array;
      for (let at = 0; at < piece.positions.length; at += 3) {
        expect(piece.positions[at]).toBe(was[at]);
        expect((piece.positions[at + 1] as number) - (was[at + 1] as number)).toBeCloseTo(
          FOOTWAY_GROUND_HOLD_METRES * 2,
          4,
        );
        expect(piece.positions[at + 2]).toBe(was[at + 2]);
      }
    });
  });

  it.each([
    ['first', 0],
    ['second', 250],
  ] as const)(
    'keeps its lift over the ground along a whole ride’s %s half, and builds a new piece only where the cover changes',
    (_half, first) => {
      // 12 paths along 500 m of the descent, ridden in 1 m steps (250 frames a
      // half, #4701; coarse so the case stays quick; the drift is the same in kind): its ground
      // curves and its rows slide with the rider, so the ground under a fixed
      // point drifts past the hold in most frames. Each is a rewrite in place,
      // not a new piece for the belt to merge and upload again.
      const paths = Array.from({ length: 12 }, (_, index) => {
        const road = drawnRoadFrame(DESCENT, DESCENT_ORIGIN, BACK - 300 + 50 * index);
        if (road === undefined) throw new Error('no road');
        const line: number[] = [];
        for (let out = 12; out <= DOUBLED_BACK_LEGS_APART_METRES - 12; out += 2) {
          line.push(road.x + road.normalX * out, road.z + road.normalZ * out);
        }
        return { kind: 'path' as const, kindDetail: 'path', line: Float32Array.from(line) };
      });
      const corridor: WorldCorridor = { ...FIELDS, paths };
      const land = landClassMask(corridor);
      const start = atStartLine(DESCENT);
      const FRAMES = 250;
      const belt = new FootwayBelt();
      let geometry = belt.mesh.geometry;
      let geometryReplaced = 0;
      let held: readonly FootwayPiece[] = [];
      let objectsChanged = 0;
      let revisionsRaised = 0;
      let lastRevisions = new Map<FootwayPiece, number>();
      for (let frame = 0; frame < FRAMES; frame += 1) {
        const scene = sceneFrame({
          profile: DESCENT,
          origin: DESCENT_ORIGIN,
          state: {
            ...start,
            ride: { ...start.ride, distance: metres(BACK - 200 + first + frame * 1) },
          },
          worldCorridor: corridor,
          landClass: land,
        });
        const pieces = scene.footways;
        belt.update(pieces);
        if (belt.mesh.geometry !== geometry) {
          geometryReplaced += 1;
          geometry = belt.mesh.geometry;
        }
        if (!(pieces.length === held.length && pieces.every((piece, i) => piece === held[i]))) {
          objectsChanged += 1;
        }
        const revisions = new Map(pieces.map((piece) => [piece, piece.revision]));
        if (
          pieces.some((piece) => piece.revision !== (lastRevisions.get(piece) ?? piece.revision))
        ) {
          revisionsRaised += 1;
        }
        held = pieces;
        lastRevisions = revisions;
        if (frame % 25 === 0) {
          // The belt's own buffer carries the heights as they are now, rewrites and all.
          const uploaded = belt.mesh.geometry.getAttribute('position').array as Float32Array;
          let at = 0;
          for (const piece of pieces) {
            expect(Array.from(uploaded.subarray(at, at + piece.positions.length))).toEqual(
              Array.from(piece.positions),
            );
            at += piece.positions.length;
          }
          const vertices = verticesOf(pieces);
          const stood = standingOnGround(vertices, scene.terrain.mesh);
          expect(stood).toHaveLength(vertices.length);
          stood.forEach((ground, index) => {
            const drawn = (vertices[index] as { y: number }).y - ground.y;
            expect(drawn).toBeGreaterThanOrEqual(
              FOOTWAY_LIFT_METRES - FOOTWAY_GROUND_HOLD_METRES - 1e-3,
            );
            expect(drawn).toBeLessThanOrEqual(
              FOOTWAY_LIFT_METRES + FOOTWAY_GROUND_HOLD_METRES + 1e-3,
            );
          });
        }
      }
      // The belt replaces its geometry (a merge and a whole upload) only where the
      // set of pieces changes: 15 and 7 of the 250 frames here. A drift past the
      // hold built as a new piece (the hold before the rewrite in place) replaced
      // it in 335 of the 500.
      expect(geometryReplaced).toBeLessThanOrEqual(20);
      // A new set of pieces is a chunk entering or leaving reach.
      expect(objectsChanged).toBeLessThan(50);
      // And the ground does drift past the hold, so this ride would have re-merged the belt in most frames.
      expect(revisionsRaised).toBeGreaterThan(FRAMES / 4);
      belt.dispose();
    },
  );

  it('draws no vertex where the frame draws no ground', () => {
    // 600 m of path 20 m out, the camera at 600 m: the ground drawn reaches
    // 60 m behind the rider, and the path's first 250 m are behind that.
    const corridor = corridorWith([
      { kind: 'path', kindDetail: 'footway', line: besideRoad(300, 900, 20) },
    ]);
    const start = atStartLine(FARMLAND);
    const frame = sceneFrame({
      profile: FARMLAND,
      origin: ORIGIN,
      state: { ...start, ride: { ...start.ride, distance: metres(600) } },
      worldCorridor: corridor,
    });
    const vertices = verticesOf(frame.footways);
    expect(vertices.length).toBeGreaterThan(100);
    expect(vertices.every((v) => Number.isFinite(v.y))).toBe(true);
    expect(standingOnGround(vertices, frame.terrain.mesh)).toHaveLength(vertices.length);
    const alongs = vertices.map(
      (v) => nearestOnDrawnRoad(FARMLAND, ORIGIN, v.x, v.z, 30)?.along ?? Number.NaN,
    );
    // Behind the drawn ground, in reach of the camera: not drawn.
    expect(Math.min(...alongs)).toBeGreaterThan(500);
    // And drawn there once the ground is: the chunk from 428 m to 492 m,
    // read over no ground in that frame, is built again on the ground drawn
    // from 450 m, not handed over as it was.
    const back = sceneFrame({
      profile: FARMLAND,
      origin: ORIGIN,
      state: { ...start, ride: { ...start.ride, distance: metres(450) } },
      worldCorridor: corridor,
    });
    const behind = verticesOf(back.footways).map(
      (v) => nearestOnDrawnRoad(FARMLAND, ORIGIN, v.x, v.z, 30)?.along ?? Number.NaN,
    );
    expect(behind.filter((along) => along > 430 && along < 490).length).toBeGreaterThan(100);
  });
});

describe('a footway drawn once, where a village pavement already lies — #2972, #1620', () => {
  const { sites } = siteSpacing(FARMLAND);
  const village = [...Array(sites).keys()]
    .map((index) => siteAt(FARMLAND, SEED, index))
    .find((site): site is Site => site?.kind === 'village') as Site;
  // A sidewalk mapped 4.6 m out on the right through the village and 150 m past
  // it either side: inside the 3.5 to 5.5 m its pavement is laid on there.
  const corridor = corridorWith([
    {
      kind: 'path',
      kindDetail: 'sidewalk',
      line: besideRoad(village.centre - 250, village.centre + 250, 4.6),
    },
  ]);

  function villageFrame(distance: number) {
    const start = atStartLine(FARMLAND);
    return sceneFrame({
      profile: FARMLAND,
      origin: ORIGIN,
      state: { ...start, ride: { ...start.ride, distance: metres(distance) } },
      worldCorridor: corridor,
    });
  }

  it('draws no triangle of it on the pavement, and draws it past the village', () => {
    const frame = villageFrame(village.centre);
    expect(frame.streets.length).toBeGreaterThan(0);
    const bands = frame.streets.map(pavementBands);
    const triangles = frame.footways.flatMap(trianglesOf);
    expect(triangles.length).toBeGreaterThan(20);
    const onIt = triangles.filter((t) => onPavement(bands, t.x, t.z));
    expect(onIt).toEqual([]);
    // The control: the same line with no streets to cut it lies on the pavement.
    const uncut = footwaysInView(
      corridor,
      FARMLAND,
      ORIGIN,
      SEED,
      NO_LAND_CLASS,
      frame.camera.x,
      frame.camera.z,
      [],
      frame.terrain.mesh,
    ).flatMap(trianglesOf);
    expect(uncut.filter((t) => onPavement(bands, t.x, t.z)).length).toBeGreaterThan(20);
  });
});

describe('the belt — #2972', () => {
  const pieces = frameAt(1_250).footways;

  it('draws every piece in ONE mesh, off the buffers it uploads, with the pieces’ own colours', () => {
    const belt = new FootwayBelt();
    belt.update(pieces);
    const geometry = belt.mesh.geometry;
    expect(belt.mesh.visible).toBe(true);
    expect((geometry.index?.count ?? 0) / 3).toBe(footwayTriangles(pieces));
    expect(geometry.getAttribute('position').count).toBe(
      pieces.reduce((sum, piece) => sum + piece.positions.length / 3, 0),
    );
    const colours = geometry.getAttribute('color').array as Float32Array;
    expect(Array.from(colours.subarray(0, pieces[0]?.colours.length))).toEqual(
      Array.from(pieces[0]?.colours ?? []),
    );
    expect(geometry.getAttribute('normal').getY(0)).toBe(1);
    belt.dispose();
  });

  it('carries a piece’s attributes while it holds no piece, so the program built before the ride is the one a footway is drawn with — #4721', () => {
    // What three keys a program on, of a geometry (`WebGLPrograms.js`): which
    // attributes it carries, and how many parts its colour has.
    const keyed = (belt: FootwayBelt): string[] => [
      ...Object.entries(belt.mesh.geometry.attributes)
        .map(([name, each]) => `${name}/${String(each.itemSize)}`)
        .sort(),
      belt.mesh.geometry.index === null ? 'unindexed' : 'indexed',
    ];
    const belt = new FootwayBelt();
    // As the view makes it, before any frame.
    const made = keyed(belt);
    // A ride's first frame with no footway in view, which `prepare` builds programs from.
    belt.update(NO_FOOTWAYS);
    const empty = keyed(belt);
    expect(belt.mesh.visible).toBe(false);
    expect(belt.mesh.geometry.getAttribute('position').count).toBe(0);
    // And the footways of a frame.
    belt.update(pieces);
    expect(belt.mesh.visible).toBe(true);
    expect(belt.mesh.geometry.getAttribute('position').count).toBeGreaterThan(0);
    const held = keyed(belt);
    expect(held).toEqual(['color/3', 'normal/3', 'position/3', 'indexed']);
    expect(made).toEqual(held);
    expect(empty).toEqual(held);
    belt.dispose();
  });

  it('uploads nothing when the set is the same, and draws nothing when there is none', () => {
    const belt = new FootwayBelt();
    belt.update(pieces);
    const uploaded = belt.mesh.geometry;
    belt.update([...pieces]);
    expect(belt.mesh.geometry).toBe(uploaded);
    belt.update(NO_FOOTWAYS);
    expect(belt.mesh.visible).toBe(false);
    belt.update(pieces);
    belt.setShown(false);
    expect(belt.mesh.visible).toBe(false);
    belt.dispose();
  });

  it('uploads only the heights of a piece laid again on the ground (#4333), in the buffer it has', () => {
    const own = pieces.map((piece) => ({
      ...piece,
      positions: Float32Array.from(piece.positions),
    }));
    const belt = new FootwayBelt();
    belt.update(own);
    const geometry = belt.mesh.geometry;
    const position = geometry.getAttribute('position') as unknown as {
      version: number;
      array: Float32Array;
      updateRanges: { start: number; count: number }[];
    };
    const version = position.version;
    const target = own[1] as { positions: Float32Array; revision: number };
    const offset = (own[0] as FootwayPiece).positions.length;
    for (let at = 1; at < target.positions.length; at += 3) {
      target.positions[at] = (target.positions[at] as number) + 0.5;
    }
    target.revision += 1;
    // Its neighbour too, so the two go up as one run; and the last piece, a run
    // of its own at the buffer's end.
    const neighbour = own[2] as { positions: Float32Array; revision: number };
    neighbour.revision += 1;
    const last = own[own.length - 1] as { positions: Float32Array; revision: number };
    const total = own.reduce((sum, piece) => sum + piece.positions.length, 0);
    last.revision += 1;
    belt.update(own);
    // The same geometry, its position buffer flagged for upload, and only that piece's heights moved.
    expect(belt.mesh.geometry).toBe(geometry);
    expect(position.version).toBeGreaterThan(version);
    const buffer = position.array;
    expect(Array.from(buffer.subarray(offset, offset + target.positions.length))).toEqual(
      Array.from(target.positions),
    );
    expect(Array.from(buffer.subarray(0, offset))).toEqual(Array.from(own[0]?.positions ?? []));
    // Only those pieces' runs of the buffer go up, not the whole buffer.
    expect(position.updateRanges).toEqual([
      { start: offset, count: target.positions.length + neighbour.positions.length },
      { start: total - last.positions.length, count: last.positions.length },
    ]);
    // Unchanged revisions upload nothing.
    const after = position.version;
    belt.update(own);
    expect(position.version).toBe(after);
    // Never uploaded (a culled belt), one piece rewritten a frame: its ranges do
    // not pile up past one a piece, and still cover every piece rewritten since.
    const starts = own.map((_, index) =>
      own.slice(0, index).reduce((sum, piece) => sum + piece.positions.length, 0),
    );
    const rewritten = new Set<number>([1, 2, own.length - 1]);
    for (let frame = 0; frame < 50; frame += 1) {
      const index = 1 + (frame % (own.length - 1));
      (own[index] as { revision: number }).revision += 1;
      rewritten.add(index);
      belt.update(own);
      expect(position.updateRanges.length).toBeLessThanOrEqual(own.length);
      const covered = new Uint8Array(total);
      for (const range of position.updateRanges) {
        covered.fill(1, range.start, range.start + range.count);
      }
      for (const piece of rewritten) {
        const from = starts[piece] as number;
        const length = (own[piece] as FootwayPiece).positions.length;
        expect(covered.subarray(from, from + length).indexOf(0)).toBe(-1);
      }
    }
    belt.dispose();
  });
});
