// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #4349: the side streets, and what stands on them, on the ground the frame
 * DRAWS — not on `landform.ts` §`terrainHeightAt` beside the nearest stretch
 * of the whole route (`nearby-streets.ts` §`routeGround`), which on a route
 * that passes the same fields twice may be a pass the frame does not draw, at
 * another height altogether. Read back through the paths a ride takes: the
 * frame `sceneFrame` builds and the side roads' belt that uploads it.
 *
 * The fixture is #4350's doubled-back 11 % descent
 * (`route-fixtures-testing.ts` §`doubledBackDescentRoute`): on the way back
 * the leg ridden before it runs 150 m off on the rider's right, 90 m and more
 * higher. Residential streets lie in the fields between the two legs.
 */

import { describe, expect, it, vi } from 'vitest';

import { metres, metresPerSecond, seconds } from '@onyourleft/domain';
import type { StreetFeature } from '@onyourleft/map-features';

import type { SideRoad } from './cross-streets';
import { footprintPlans } from './footprint-buildings';
import { buildingBeside, rectangleBeside, ringBeside } from './footprint-fixtures-testing';
import { landClassMask, NO_LAND_CLASS } from './land-class';
import {
  groundEdgeHeightNear,
  groundHeightReader,
  groundHeightsUnder,
  terrainCorridor,
  type TerrainMesh,
} from './landform';
import { mappedBuildingsOf } from './mapped-buildings';
import {
  drawnStreetGround,
  layOnDrawnGround,
  NEARBY_STREET_GROUND_HOLD_METRES,
  NEARBY_STREET_LIFT_METRES,
  nearbyStreetLift,
  nearbyStreets,
  nearbyStreetsAt,
  routeGround,
} from './nearby-streets';
import { PEOPLE_NEAR_MAX } from './people';
import { nearestOnDrawnRoad } from './road-grid';
import {
  DOUBLED_BACK_LEGS_APART_METRES,
  DOUBLED_BACK_TURN_METRES,
  doubledBackDescentRoute,
  northRoute,
  windingRoute,
} from './route-fixtures-testing';
import { scatterSeed } from './scatter';
import {
  drawnRiderDistance,
  placedMovingCars,
  placedRiders,
  sceneFrame,
  type SceneInput,
} from './scene';
import { anchorScenery } from './scenery-anchor';
import { NO_MAPPED_TOWN } from './settlements';
import { atStartLine } from './simulation';
import { STREET_NAME_LIFT_METRES, streetNameLabels } from './street-names';
import { corridorOrigin, drawnRoadFrame, roadCorridor } from './terrain';
import { PavementBelt, SideRoadBelt } from './three-renderer';
import type { WorldCorridor } from './world-data/corridor';

const DESCENT = doubledBackDescentRoute();
const ORIGIN = corridorOrigin(DESCENT);
const SEED = scatterSeed(DESCENT);
/** Where the way back starts, in metres along the route: the turn's end. */
const BACK = DOUBLED_BACK_TURN_METRES + (Math.PI * DOUBLED_BACK_LEGS_APART_METRES) / 2;

/** The point `out` metres right of the way back, `back` metres along it. */
function besideWayBack(back: number, out: number): [number, number] {
  const road = drawnRoadFrame(DESCENT, ORIGIN, BACK + back);
  if (road === undefined) throw new Error('no road');
  return [road.x + road.normalX * out, road.z + road.normalZ * out];
}

function residential(points: readonly [number, number][], name?: string): StreetFeature {
  return {
    kind: 'minor_road',
    kindDetail: 'residential',
    grade: 'ground',
    line: Float32Array.from(points.flat()),
    ...(name === undefined ? {} : { name }),
  };
}

/**
 * A street 110 m out, parallel to the way back — nearer the earlier leg, 40 m
 * off, than the one ridden — and a cross street every 100 m from 20 m to
 * 130 m out, touching neither leg.
 */
const PARALLEL: [number, number][] = [];
for (let back = 150; back <= 1_250; back += 50) PARALLEL.push(besideWayBack(back, 110));
const STREETS: StreetFeature[] = [residential(PARALLEL, 'Testa Way')];
for (let back = 200; back <= 1_200; back += 100) {
  STREETS.push(residential([besideWayBack(back, 20), besideWayBack(back, 130)]));
}

const FIELDS: WorldCorridor = {
  routeId: 'doubled-back-streets',
  origin: ORIGIN,
  covered: () => true,
  coveredBoxes: [{ minX: -1_000, maxX: 1_000, minZ: -1_000, maxZ: 2_000 }],
  landUse: [],
  buildings: [],
  paths: [],
  streets: STREETS,
};
const LAND = landClassMask(FIELDS);

function frameAt(back: number, extra: Partial<SceneInput> = {}): ReturnType<typeof sceneFrame> {
  const start = atStartLine(DESCENT);
  return sceneFrame({
    profile: DESCENT,
    origin: ORIGIN,
    state: { ...start, ride: { ...start.ride, distance: metres(BACK + back) } },
    worldCorridor: FIELDS,
    landClass: LAND,
    ...extra,
  });
}

/** A frame's side streets: its side roads that are no junction's. */
function streetsOf(frame: ReturnType<typeof sceneFrame>): readonly SideRoad[] {
  return frame.sideRoads.filter((road) => road.junction.source === 'street');
}

/** The drawn ground under every vertex of `road`, `NaN` where there is none. */
function groundUnder(road: SideRoad, ground: TerrainMesh): Float64Array {
  const p = road.mesh.positions;
  const points = new Float64Array((p.length / 3) * 2);
  for (let vertex = 0; vertex < p.length / 3; vertex += 1) {
    points[vertex * 2] = p[vertex * 3] as number;
    points[vertex * 2 + 1] = p[vertex * 3 + 2] as number;
  }
  return groundHeightsUnder(ground, points, new Float64Array(p.length / 3));
}

/** The highest side road surface drawn over `(x, z)`, or `undefined` where none is. */
function surfaceUnder(roads: readonly SideRoad[], x: number, z: number): number | undefined {
  let top: number | undefined;
  for (const { mesh } of roads) {
    const p = mesh.positions;
    for (let at = 0; at + 2 < mesh.indices.length; at += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => (mesh.indices[at + k] as number) * 3) as [
        number,
        number,
        number,
      ];
      const ax = p[a] as number;
      const az = p[a + 2] as number;
      const bx = (p[b] as number) - ax;
      const bz = (p[b + 2] as number) - az;
      const cx = (p[c] as number) - ax;
      const cz = (p[c + 2] as number) - az;
      const det = bx * cz - bz * cx;
      if (Math.abs(det) < 1e-9) continue;
      const u = ((x - ax) * cz - (z - az) * cx) / det;
      const v = ((z - az) * bx - (x - ax) * bz) / det;
      if (u < -1e-6 || v < -1e-6 || u + v > 1 + 1e-6) continue;
      const y =
        (p[a + 1] as number) +
        ((p[b + 1] as number) - (p[a + 1] as number)) * u +
        ((p[c + 1] as number) - (p[a + 1] as number)) * v;
      top = top === undefined ? y : Math.max(top, y);
    }
  }
  return top;
}

/** The frame's ground about `back` metres along the way back, raised `by` everywhere: a copy. */
function groundAbout(back: number, by = 0): TerrainMesh {
  const lent = terrainCorridor(
    DESCENT,
    ORIGIN,
    roadCorridor(DESCENT, ORIGIN, BACK + back),
    SEED,
    LAND,
  );
  return {
    ...lent,
    vertices: lent.vertices.map((value, index) => (index % 3 === 1 ? value + by : value)),
  };
}

describe('the side streets on the ground the frame draws — #4349', () => {
  it('reproduces the fault: the nearest stretch of the route is the earlier leg, tens of metres off the drawn ground', () => {
    const frame = frameAt(600);
    const old = routeGround(DESCENT, ORIGIN, SEED, LAND);
    let earlier = 0;
    let worst = 0;
    for (const road of streetsOf(frame)) {
      const ground = groundUnder(road, frame.terrain.mesh);
      const p = road.mesh.positions;
      for (let vertex = 0; vertex < ground.length; vertex += 1) {
        const x = p[vertex * 3] as number;
        const z = p[vertex * 3 + 2] as number;
        const near = nearestOnDrawnRoad(DESCENT, ORIGIN, x, z, DOUBLED_BACK_LEGS_APART_METRES);
        if (near !== undefined && near.along < DOUBLED_BACK_TURN_METRES) earlier += 1;
        const height = old.about(x, z)?.(x, z);
        if (height !== undefined && !Number.isNaN(ground[vertex])) {
          worst = Math.max(worst, Math.abs(height - (ground[vertex] as number)));
        }
      }
    }
    expect(earlier).toBeGreaterThan(100);
    expect(worst).toBeGreaterThan(80);
  });

  it('lays every vertex of every side street its lift over the drawn ground, give or take the hold, frame after frame', () => {
    let checked = 0;
    for (const back of [300, 600, 600.5, 601, 640, 900]) {
      const frame = frameAt(back);
      const streets = streetsOf(frame);
      expect(streets.length).toBeGreaterThan(10);
      for (const road of streets) {
        const laid = road.laid;
        expect(laid).toBeDefined();
        if (laid === undefined) continue;
        // A vertex with no ground under it keeps a height: never NaN.
        expect(road.mesh.positions.every(Number.isFinite)).toBe(true);
        const ground = groundUnder(road, frame.terrain.mesh);
        ground.forEach((under, vertex) => {
          if (Number.isNaN(under)) return;
          const lift = laid.lifts[vertex] as number;
          // The lift is a nearby street's: 5 cm, and a little more the farther from the road.
          expect(lift).toBeGreaterThanOrEqual(NEARBY_STREET_LIFT_METRES);
          expect(lift).toBeLessThanOrEqual(nearbyStreetLift(420));
          const over = (road.mesh.positions[vertex * 3 + 1] as number) - under;
          expect(over).toBeGreaterThanOrEqual(lift - NEARBY_STREET_GROUND_HOLD_METRES - 1e-3);
          expect(over).toBeLessThanOrEqual(lift + NEARBY_STREET_GROUND_HOLD_METRES + 1e-3);
          checked += 1;
        });
      }
    }
    // Non-vacuity: every frame has hundreds of vertices over drawn ground.
    expect(checked).toBeGreaterThan(2_000);
  });

  it('carries a street on off the drawn ground at the ground’s height, never at another pass’s — #4355’s review', () => {
    // Riding 500 to 560 m along the way back, the parallel street crosses the
    // ground's far end about 400 m ahead, and cross streets lie wholly past it
    // and wholly behind the ground's near end.
    let off = 0;
    let wholly = 0;
    let steepest = 0;
    let farthest = 0;
    for (let back = 500; back <= 560; back += 4) {
      const frame = frameAt(back);
      const mesh = frame.terrain.mesh;
      for (const road of streetsOf(frame)) {
        const p = road.mesh.positions;
        const ground = groundUnder(road, mesh);
        const bare = ground.filter(Number.isNaN).length;
        if (bare === ground.length) wholly += 1;
        // No step between two vertices of one of its triangles: the fault was
        // a 240 m one where the street crossed the ground's far end.
        for (let at = 0; at + 2 < road.mesh.indices.length; at += 3) {
          for (const [a, b] of [
            [0, 1],
            [1, 2],
            [2, 0],
          ] as const) {
            const from = road.mesh.indices[at + a] as number;
            const to = road.mesh.indices[at + b] as number;
            steepest = Math.max(
              steepest,
              Math.abs((p[from * 3 + 1] as number) - (p[to * 3 + 1] as number)),
            );
          }
        }
        // And every vertex with no ground under it near the ground's own edge.
        ground.forEach((under, vertex) => {
          if (!Number.isNaN(under)) return;
          off += 1;
          const edge = groundEdgeHeightNear(
            mesh,
            p[vertex * 3] as number,
            p[vertex * 3 + 2] as number,
          );
          farthest = Math.max(farthest, Math.abs((p[vertex * 3 + 1] as number) - edge));
        });
      }
    }
    // Non-vacuity: hundreds of vertices off the ground, and streets wholly off it.
    expect(off).toBeGreaterThan(1_000);
    expect(wholly).toBeGreaterThan(20);
    // The ground's own relief, 4 m a row: under 3 m between grounded rows on this fixture.
    expect(steepest).toBeLessThan(5);
    expect(farthest).toBeLessThan(20);
  });

  it('stands its parked cars on the street as it is drawn', () => {
    // A house every 60 m beyond the parallel street: a kerb car stands only on a street with one.
    const houses = [];
    for (let back = 400; back <= 1_000; back += 60) {
      houses.push(buildingBeside(DESCENT, ORIGIN, [rectangleBeside(BACK + back, 125, 10, 8)], 6));
    }
    const housed: WorldCorridor = { ...FIELDS, buildings: houses };
    const land = landClassMask(housed);
    const mappedBuildings = mappedBuildingsOf(footprintPlans(housed, land, DESCENT, ORIGIN).plans);
    let checked = 0;
    let off = 0;
    for (const back of [500, 700, 900]) {
      const frame = frameAt(back, {
        parkedCars: true,
        worldCorridor: housed,
        landClass: land,
        mappedBuildings,
      });
      const cars = frame.parkedCars?.cars ?? [];
      const drawn = groundHeightReader(frame.terrain.mesh);
      for (const car of cars) {
        const surface = surfaceUnder(streetsOf(frame), car.x, car.z);
        if (surface === undefined) continue;
        if (Number.isNaN(drawn(car.x, car.z))) {
          // #4355's review: behind the ground's near end, where no ground is
          // drawn, on its edge, as the street there carries it on — within a
          // few metres of it, never the other pass's height.
          expect(Math.abs(car.y - surface)).toBeLessThan(6);
          off += 1;
          continue;
        }
        // Its wheels' mean on the street's slope: within the hold and a little for the slope.
        expect(Math.abs(car.y - surface)).toBeLessThan(NEARBY_STREET_GROUND_HOLD_METRES + 0.05);
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThan(5);
    expect(off).toBeGreaterThan(0);
  });

  it('paints its street names on the street as it is drawn', () => {
    const labels = streetNameLabels([
      { id: 'testa-way', line: PARALLEL.flat(), name: 'Testa Way' },
    ]);
    let checked = 0;
    for (const back of [500, 700, 900]) {
      const frame = frameAt(back, { streetNames: labels });
      const corners = frame.streetNames?.corners ?? new Float32Array(0);
      for (let at = 0; at + 2 < corners.length; at += 3) {
        const x = corners[at] as number;
        const z = corners[at + 2] as number;
        const surface = surfaceUnder(streetsOf(frame), x, z);
        if (surface === undefined) continue;
        const over = (corners[at + 1] as number) - surface;
        expect(Math.abs(over - STREET_NAME_LIFT_METRES)).toBeLessThan(
          NEARBY_STREET_GROUND_HOLD_METRES + 0.05,
        );
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThan(20);
  });

  it('stands what reads the street ground on the ground handed it, at the street’s lift', () => {
    const frame = frameAt(600);
    const [x, z] = besideWayBack(700, 110);
    const base = routeGround(DESCENT, ORIGIN, SEED, LAND);
    const lift = base.about(x, z)?.lift;
    expect(lift).toBeDefined();
    const level = groundAbout(600);
    const raised = groundAbout(600, 7);
    const on = (mesh: TerrainMesh): number | undefined =>
      drawnStreetGround(base, mesh).about(x, z)?.(x, z);
    const under = groundHeightsUnder(level, [x, z], new Float64Array(1))[0] as number;
    expect(Number.isNaN(under)).toBe(false);
    expect(on(level)).toBeCloseTo(under + (lift as number), 6);
    expect((on(raised) as number) - (on(level) as number)).toBeCloseTo(7, 4);
    // #4355's review: where the frame draws no ground (far behind the rider),
    // its nearest edge and the street's lift, and not the street's own
    // reading, which beside the earlier leg is that pass's.
    const [bx, bz] = besideWayBack(-400, 110);
    const behind = base.about(bx, bz);
    const edge = groundEdgeHeightNear(frame.terrain.mesh, bx, bz);
    expect(Number.isNaN(edge)).toBe(false);
    expect(drawnStreetGround(base, frame.terrain.mesh).about(bx, bz)?.(bx, bz)).toBeCloseTo(
      edge + (behind?.lift as number),
      6,
    );
    // Non-vacuity: the street's own reading there is tens of metres off it.
    expect(Math.abs((behind?.(bx, bz) as number) - edge)).toBeGreaterThan(20);
  });
});

describe('the pavements on the way back — #4355’s review', () => {
  it('stands a city centre’s pavements at their kerb over the drawn ground, nearer the earlier leg or not', () => {
    // Measured, not changed: a pavement stands on its own road's height (its
    // kerb's foot, `streets.ts`), and the frame draws the ground along the
    // stretch it draws that road on, so the earlier leg never enters it. The
    // kerb's top is 0.37 m over the verge's foot and the back face 0.2 m under.
    const town = { ...NO_MAPPED_TOWN, urban: { classAt: () => 'city-centre' as const } };
    let checked = 0;
    for (let back = 0; back <= 1_400; back += 100) {
      const frame = frameAt(back, { mappedTown: town });
      const streets = frame.streets ?? [];
      expect(streets.length).toBeGreaterThan(0);
      for (const street of streets) {
        const p = street.pavement.positions;
        const points = new Float64Array((p.length / 3) * 2);
        for (let vertex = 0; vertex < p.length / 3; vertex += 1) {
          points[vertex * 2] = p[vertex * 3] as number;
          points[vertex * 2 + 1] = p[vertex * 3 + 2] as number;
        }
        const ground = groundHeightsUnder(
          frame.terrain.mesh,
          points,
          new Float64Array(p.length / 3),
        );
        ground.forEach((under, vertex) => {
          if (Number.isNaN(under)) return;
          const over = (p[vertex * 3 + 1] as number) - under;
          expect(over).toBeGreaterThan(-0.25);
          expect(over).toBeLessThan(0.4);
          checked += 1;
        });
      }
    }
    expect(checked).toBeGreaterThan(50_000);
  });
});

describe('one ground reader a frame — #4355’s review', () => {
  it('builds one reader a ground mesh, and none for a street ground never asked', () => {
    const level = groundAbout(600);
    expect(groundHeightReader(level)).toBe(groundHeightReader(level));
    expect(groundHeightReader(groundAbout(600))).not.toBe(groundHeightReader(level));
    // A mesh whose vertices may not be read yet: handing it over reads nothing.
    let armed = false;
    const trap: TerrainMesh = {
      ...level,
      get vertices(): Float32Array {
        if (!armed) throw new Error('read before it was asked');
        return level.vertices;
      },
    };
    const ground = drawnStreetGround(routeGround(DESCENT, ORIGIN, SEED, LAND), trap);
    armed = true;
    const [x, z] = besideWayBack(700, 110);
    expect(ground.about(x, z)?.(x, z)).toBeCloseTo(
      drawnStreetGround(routeGround(DESCENT, ORIGIN, SEED, LAND), level).about(x, z)?.(
        x,
        z,
      ) as number,
      6,
    );
  });
});

describe('a crossing car on the street as it is drawn — #4349', () => {
  it('stands each crossing car on the ground handed it, at its street’s lift', () => {
    // `moving-cars-scene.test.ts`' road: a main road's traffic, and a cross street every 300 m.
    const profile = windingRoute(4_000);
    const origin = corridorOrigin(profile);
    const main: [number, number][] = [];
    for (let at = 0; at < profile.totalDistance - 5; at += 10) main.push([at, 0]);
    const streets: StreetFeature[] = [
      {
        kind: 'major_road',
        kindDetail: 'primary',
        grade: 'ground',
        line: ringBeside(profile, origin, main),
      },
    ];
    for (let at = 300; at < 3_800; at += 300) {
      streets.push({
        kind: 'minor_road',
        kindDetail: 'residential',
        grade: 'ground',
        line: ringBeside(profile, origin, [
          [at, -60],
          [at, 0],
          [at, 60],
        ]),
      });
    }
    const corridor: WorldCorridor = {
      ...FIELDS,
      routeId: 'crossing-cars',
      origin,
      coveredBoxes: [{ minX: -1_000, maxX: 1_000, minZ: -500, maxZ: 4_500 }],
      streets,
    };
    const land = landClassMask(corridor);
    const seed = scatterSeed(profile);
    let rose = 0;
    let onRoad = 0;
    for (let distance = 50; distance < 3_950 && onRoad === 0; distance += 2) {
      const start = atStartLine(profile);
      const input: SceneInput = {
        profile,
        origin,
        // Riding at 8 m/s, as `moving-cars-scene.test.ts` rides: the crossing cars run on its clock.
        state: {
          ...start,
          ride: { speed: metresPerSecond(8), distance: metres(distance) },
          ridden: seconds(distance / 8),
        },
        worldCorridor: corridor,
        landClass: land,
        // The moving cars come with the people's rung.
        people: PEOPLE_NEAR_MAX,
        movingCars: true,
      };
      const road = roadCorridor(profile, origin, drawnRiderDistance(input));
      const riders = placedRiders(input, road);
      const lent = terrainCorridor(profile, origin, road, seed, land);
      const level = { ...lent, vertices: Float32Array.from(lent.vertices) };
      const raised = { ...lent, vertices: lent.vertices.map((v, i) => (i % 3 === 1 ? v + 7 : v)) };
      const crossingOf = (ground: TerrainMesh) =>
        placedMovingCars(input, road, riders, ground).filter((car) => car.kind === 'crossing');
      const low = crossingOf(level);
      const high = crossingOf(raised);
      expect(high.length).toBe(low.length);
      const own = routeGround(profile, origin, seed, land);
      const drawn = groundHeightReader(level);
      low.forEach((car, index) => {
        const up = (high[index] as (typeof high)[number]).y - car.y;
        // Over drawn ground the car rises with it; over the carriageway, where
        // none is drawn, with the ground's edge beside it (#4355's review).
        expect(up).toBeCloseTo(7, 3);
        rose += 1;
        // And beside the road it is ridden on, the street's own reading is
        // that pass's: the car stands there, within the ground's relief.
        expect(Math.abs(car.y - (own.about(car.x, car.z)?.(car.x, car.z) as number))).toBeLessThan(
          0.5,
        );
        if (Number.isNaN(drawn(car.x, car.z))) onRoad += 1;
      });
    }
    expect(rose).toBeGreaterThan(0);
    // Non-vacuity: a car on the carriageway, where no ground is drawn.
    expect(onRoad).toBeGreaterThan(0);
  });
});

describe('a side street follows the ground in place — #4349', () => {
  it('rewrites a street once the ground under it moves past the hold, and not before, and the belt uploads it', () => {
    const frame = frameAt(600);
    const roads = frame.sideRoads;
    // Laid exactly on the frame-600 ground first, whatever laid these cached
    // streets before (#4355's review: an earlier test within the hold of it
    // left some vertices where the hold would not move them).
    layOnDrawnGround(roads, groundAbout(600, 10));
    layOnDrawnGround(roads, groundAbout(600));
    const laid = roads.filter((road) => road.laid !== undefined);
    expect(laid.length).toBeGreaterThan(10);
    const belt = new SideRoadBelt(aMaterial());
    belt.update(roads);
    const geometry = belt.mesh.geometry;
    const revisions = laid.map((road) => road.mesh.revision ?? 0);
    const before = laid.map((road) => Float32Array.from(road.mesh.positions));
    // Within the hold: nothing rewritten.
    layOnDrawnGround(roads, groundAbout(600, NEARBY_STREET_GROUND_HOLD_METRES / 2));
    laid.forEach((road, index) => {
      expect(road.mesh.revision ?? 0).toBe(revisions[index]);
      expect(road.mesh.positions).toEqual(before[index]);
    });
    // Past it: every vertex over ground raised the same, in place.
    layOnDrawnGround(roads, groundAbout(600, 3));
    let raised = 0;
    laid.forEach((road, index) => {
      const was = before[index] as Float32Array;
      for (let at = 1; at < was.length; at += 3) {
        const moved = (road.mesh.positions[at] as number) - (was[at] as number);
        if (Math.abs(moved) > 1e-3) {
          expect(moved).toBeCloseTo(3, 1);
          raised += 1;
        }
      }
    });
    expect(raised).toBeGreaterThan(300);
    belt.update(roads);
    // The same geometry, its positions the streets' new ones.
    expect(belt.mesh.geometry).toBe(geometry);
    const uploaded = belt.mesh.geometry.getAttribute('position').array as Float32Array;
    let offset = 0;
    for (const road of roads) {
      expect(uploaded.subarray(offset, offset + road.mesh.positions.length)).toEqual(
        road.mesh.positions,
      );
      offset += road.mesh.positions.length;
    }
    // Laid back on the frame's own ground, for the frames after this one.
    layOnDrawnGround(roads, groundAbout(600));
  });

  it('uploads only the streets that moved, and keeps the bounding sphere while it holds them — #4355’s review', () => {
    const frame = frameAt(600);
    const roads = frame.sideRoads;
    layOnDrawnGround(roads, groundAbout(600, 10));
    layOnDrawnGround(roads, groundAbout(600));
    const belt = new SideRoadBelt(aMaterial());
    belt.update(roads);
    const geometry = belt.mesh.geometry;
    const attribute = geometry.getAttribute('position') as PositionAttribute;
    const sphere = vi.spyOn(geometry, 'computeBoundingSphere');
    // One street moved 4 cm, past the hold: its range alone goes up.
    const moved = roads.findIndex((road) => road.laid !== undefined);
    const one = roads[moved] as SideRoad;
    layOnDrawnGround([one], groundAbout(600, 2 * NEARBY_STREET_GROUND_HOLD_METRES));
    attribute.clearUpdateRanges();
    belt.update(roads);
    let start = 0;
    for (const road of roads.slice(0, moved)) start += road.mesh.positions.length;
    expect(attribute.updateRanges).toEqual([{ start, count: one.mesh.positions.length }]);
    expect(attribute.array.subarray(start, start + one.mesh.positions.length)).toEqual(
      one.mesh.positions,
    );
    // Still inside the sphere: not computed again.
    expect(sphere).not.toHaveBeenCalled();
    // Every street moved 2 km up, out of it: one range a street, and the sphere computed again.
    layOnDrawnGround(roads, groundAbout(600, 2_000));
    attribute.clearUpdateRanges();
    belt.update(roads);
    const laid = roads.filter((road) => road.laid !== undefined).length;
    expect(attribute.updateRanges).toHaveLength(laid);
    expect(sphere).toHaveBeenCalledTimes(1);
    const { center, radius } = geometry.boundingSphere ?? { center: undefined, radius: 0 };
    for (const road of roads) {
      const p = road.mesh.positions;
      for (let at = 0; at < p.length; at += 3) {
        const gap = Math.hypot(
          (p[at] as number) - (center?.x ?? Number.NaN),
          (p[at + 1] as number) - (center?.y ?? Number.NaN),
          (p[at + 2] as number) - (center?.z ?? Number.NaN),
        );
        expect(gap).toBeLessThanOrEqual(radius + 1e-3);
      }
    }
    layOnDrawnGround(roads, groundAbout(600));
  });

  it('carries a vertex with no ground under it from the nearest vertex that has, not the one before — #4355’s review', () => {
    const real = streetsOf(frameAt(600)).find((road) => road.laid !== undefined);
    if (real === undefined) throw new Error('no laid street');
    // Two rows: the first on the ground beside the road, 600 m along the way
    // back; the second's left edge on the carriageway 100 m further down,
    // where nothing is drawn, and its right edge on the ground beside it.
    const points = [
      besideWayBack(600, 30),
      besideWayBack(600, 35),
      besideWayBack(700, 0),
      besideWayBack(700, 30),
    ];
    const positions = Float32Array.from(points.flatMap(([x, z]) => [x, 0, z]));
    const lift = NEARBY_STREET_LIFT_METRES;
    const road: SideRoad = {
      ...real,
      mesh: { ...real.mesh, positions, indices: Uint32Array.from([0, 1, 2, 1, 3, 2]) },
      laid: { lifts: new Float32Array(4).fill(lift), ground: new Float64Array(4).fill(Number.NaN) },
    };
    const ground = groundAbout(600);
    const under = groundUnder(road, ground);
    // The control: ground under all but the carriageway's vertex, and the two
    // rows' ground far enough apart that carrying the wrong one is plain.
    expect(Number.isNaN(under[2])).toBe(true);
    for (const vertex of [0, 1, 3]) expect(Number.isNaN(under[vertex])).toBe(false);
    expect(Math.abs((under[3] as number) - (under[1] as number))).toBeGreaterThan(1);
    layOnDrawnGround([road], ground);
    expect(positions[2 * 3 + 1] as number).toBeCloseTo((under[3] as number) + lift, 4);
  });

  it('carries it from the one listed after it where two are as near in plan — #4740', () => {
    const real = streetsOf(frameAt(600)).find((road) => road.laid !== undefined);
    if (real === undefined) throw new Error('no laid street');
    // On the carriageway 650 m along the way back, where nothing is drawn, and
    // the same step either way from it to the ground beside the road: 50 m
    // back and 30 m left, 50 m on and 30 m right. Quarter metres, which a
    // vertex keeps exactly, so the two are as near to the bit.
    const quarter = (value: number): number => Math.round(value * 4) / 4;
    const [cx, cz] = besideWayBack(650, 0).map(quarter) as [number, number];
    const [tx, tz] = besideWayBack(700, 30);
    const [dx, dz] = [quarter(tx - cx), quarter(tz - cz)];
    const positions = Float32Array.from([cx - dx, 0, cz - dz, cx, 0, cz, cx + dx, 0, cz + dz]);
    const lift = NEARBY_STREET_LIFT_METRES;
    const road: SideRoad = {
      ...real,
      mesh: { ...real.mesh, positions, indices: Uint32Array.from([0, 1, 2]) },
      laid: { lifts: new Float32Array(3).fill(lift), ground: new Float64Array(3).fill(Number.NaN) },
    };
    const ground = groundAbout(600);
    const under = groundUnder(road, ground);
    // The control: ground under the two ends and not the middle, far enough
    // apart that which was carried is plain.
    expect(Number.isNaN(under[1])).toBe(true);
    expect(Number.isNaN(under[0])).toBe(false);
    expect(Number.isNaN(under[2])).toBe(false);
    expect(Math.abs((under[2] as number) - (under[0] as number))).toBeGreaterThan(1);
    layOnDrawnGround([road], ground);
    expect(positions[1 * 3 + 1] as number).toBeCloseTo((under[2] as number) + lift, 4);
  });

  it.each([
    // Listed before it: 10 m to its side. Listed after: 40 m on down the road, 8 m out.
    ['the one before it', [650, 10], [690, 8], 0],
    // Listed before it: abreast of it, 40 m out. Listed after: 10 m on, 8 m out.
    ['the one after it', [652, 40], [660, 8], 2],
  ] as const)(
    'carries it from the nearer in plan, along the road and across it both: %s — #4740',
    (_name, before, after, nearer) => {
      const real = streetsOf(frameAt(600)).find((road) => road.laid !== undefined);
      if (real === undefined) throw new Error('no laid street');
      const points = [
        besideWayBack(before[0], before[1]),
        besideWayBack(650, 0),
        besideWayBack(after[0], after[1]),
      ];
      const positions = Float32Array.from(points.flatMap(([x, z]) => [x, 0, z]));
      const lift = NEARBY_STREET_LIFT_METRES;
      const road: SideRoad = {
        ...real,
        mesh: { ...real.mesh, positions, indices: Uint32Array.from([0, 1, 2]) },
        laid: {
          lifts: new Float32Array(3).fill(lift),
          ground: new Float64Array(3).fill(Number.NaN),
        },
      };
      const ground = groundAbout(600);
      const under = groundUnder(road, ground);
      // The control: none under the one on the carriageway, and the other
      // two's far enough apart that which was carried is plain.
      expect(Number.isNaN(under[1])).toBe(true);
      expect(Number.isNaN(under[0])).toBe(false);
      expect(Number.isNaN(under[2])).toBe(false);
      expect(Math.abs((under[2] as number) - (under[0] as number))).toBeGreaterThan(0.5);
      layOnDrawnGround([road], ground);
      expect(positions[1 * 3 + 1] as number).toBeCloseTo((under[nearer] as number) + lift, 4);
    },
  );

  it('leaves an overpass’s street and anything else not laid as it was built', () => {
    const bridge: StreetFeature = {
      kind: 'minor_road',
      kindDetail: 'residential',
      grade: 'bridge',
      line: Float32Array.from([...besideWayBack(500, -80), ...besideWayBack(500, 80)]),
    };
    const crossing: StreetFeature = residential([besideWayBack(560, -60), besideWayBack(560, 60)]);
    const corridor = { ...FIELDS, streets: [...STREETS, bridge, crossing] };
    const start = atStartLine(DESCENT);
    const frame = sceneFrame({
      profile: DESCENT,
      origin: ORIGIN,
      state: { ...start, ride: { ...start.ride, distance: metres(BACK + 450) } },
      worldCorridor: corridor,
      landClass: landClassMask(corridor),
    });
    const kept = frame.sideRoads.filter((road) => road.laid === undefined);
    // The overpass's street is in it. Since #4357 a junction's stub is laid,
    // a share of the ground at a time (`close-passes-ground.test.ts`).
    expect(kept.length).toBeGreaterThanOrEqual(1);
    expect(
      frame.sideRoads.some(
        (road) => road.junction.source === 'mapped' && road.laid?.shares !== undefined,
      ),
    ).toBe(true);
    const before = kept.map((road) => Float32Array.from(road.mesh.positions));
    layOnDrawnGround(frame.sideRoads, groundAbout(450, 5));
    kept.forEach((road, index) => expect(road.mesh.positions).toEqual(before[index]));
    layOnDrawnGround(frame.sideRoads, groundAbout(450));
  });
});

describe('a deck keeps its own level — #4349', () => {
  it('lays no deck on the ground: it stays at the road’s level, whatever the ground under it', () => {
    const profile = northRoute(2_000, (along) => 30 + along * 0.05);
    anchorScenery(profile, { seed: 4_349, origin: 0 });
    const origin = corridorOrigin(profile);
    const road = (along: number, out: number): [number, number] => {
      const at = drawnRoadFrame(profile, origin, along);
      if (at === undefined) throw new Error('no road');
      return [at.x + at.normalX * out, at.z + at.normalZ * out];
    };
    const deckStreet: StreetFeature = {
      kind: 'minor_road',
      kindDetail: 'residential',
      grade: 'bridge',
      line: Float32Array.from([...road(900, 60), ...road(1_000, 60)]),
    };
    const corridor: WorldCorridor = { ...FIELDS, routeId: 'deck', origin, streets: [deckStreet] };
    const roads = nearbyStreetsAt(
      nearbyStreets(corridor, profile, origin),
      profile,
      origin,
      scatterSeed(profile),
      950,
      NO_LAND_CLASS,
    );
    const decks = roads.filter((each) => each.deck === true);
    expect(decks.length).toBeGreaterThan(0);
    for (const deck of decks) expect(deck.laid).toBeUndefined();
    const before = decks.map((deck) => Float32Array.from(deck.mesh.positions));
    const ground = terrainCorridor(
      profile,
      origin,
      roadCorridor(profile, origin, 950),
      scatterSeed(profile),
      NO_LAND_CLASS,
    );
    layOnDrawnGround(roads, {
      ...ground,
      vertices: ground.vertices.map((v, i) => (i % 3 === 1 ? v + 9 : v)),
    });
    decks.forEach((deck, index) => expect(deck.mesh.positions).toEqual(before[index]));
  });
});

/** The belt's position attribute, whose update ranges a test reads: no `three` import here (`three-seam.test.ts`). */
type PositionAttribute = Extract<
  ReturnType<SideRoadBelt['mesh']['geometry']['getAttribute']>,
  { clearUpdateRanges(): void }
>;

/** A material for the belt: the pavements' own, as `overpasses.test.ts` takes one. */
function aMaterial(): ConstructorParameters<typeof SideRoadBelt>[0] {
  return new PavementBelt('stylised').mesh.material as ConstructorParameters<
    typeof SideRoadBelt
  >[0];
}
