// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * No ground is drawn over the road being ridden — #4970: `landform.ts`
 * §`sinkUnderRoads`. On a tight winding road the ground beside one part of it
 * reaches over another, and lay on it like a hill, up to 15 m over the rider.
 *
 * What is read back is what the renderer draws, `sceneFrame(...)`: the ground's
 * triangles as its index list has them, against the road's own two edges and
 * the lines between them, off the road's own vertices. Every road is
 * arithmetic, and no real place.
 */

import { describe, expect, it } from 'vitest';

import {
  altitudeMetres,
  metres,
  routeProfile,
  type RouteProfile,
  type RoutePoint,
} from '@onyourleft/domain';

import { NO_LAND_CLASS } from './land-class';
import { terrainCorridor, VERGE_DROP_METRES, type TerrainMesh } from './landform';
import { hairpinRoute, reversalRoute, windingRoute } from './route-fixtures-testing';
import { scatterSeed } from './scatter';
import { anchorScenery } from './scenery-anchor';
import { sceneFrame } from './scene';
import { atStartLine } from './simulation';
import { corridorOrigin, ROAD_COLUMNS, roadCorridor } from './terrain';

type Vector = [number, number, number];
type Frame = ReturnType<typeof sceneFrame>;

/** How far ahead of the rider the road is asked about, metres: the issue's. */
const AHEAD_METRES = 100;

function frameAt(profile: RouteProfile, along: number): Frame {
  const start = atStartLine(profile);
  return sceneFrame({
    profile,
    origin: corridorOrigin(profile),
    state: { ...start, ride: { ...start.ride, distance: metres(along) } },
    scatterItems: 0,
  });
}

/** `profile` as a view of an open-world ride. */
function asView(profile: RouteProfile): RouteProfile {
  anchorScenery(profile, { seed: scatterSeed(profile), origin: 0 });
  return profile;
}

/** `profile` climbing `grade` metres a metre all the way, or falling, so that two parts of it that pass each other are not at one height. */
function climbing(profile: RouteProfile, grade: number): RouteProfile {
  let along = 0;
  return routeProfile(
    profile.positions.map((position): RoutePoint => {
      const point = { position, elevation: altitudeMetres(10 + along * grade) };
      along += profile.resolution;
      return point;
    }),
  );
}

/**
 * How far the ground stands over the road within {@link AHEAD_METRES} ahead of
 * `along`, at most, in metres: under nought where it is all below it, and
 * `-Infinity` where none reaches it. Asked at nine places across the drawn
 * road, twice a row.
 */
function groundOverRoad({ corridor, terrain }: Frame, along: number): number {
  const { centre, vertices: road, retraced } = corridor;
  const [xs, ys, zs]: [number[], number[], number[]] = [[], [], []];
  for (let row = 0; row + 1 < centre.length; row += 1) {
    const at = centre[row]?.along ?? Number.NaN;
    if (!(at >= along - 2 && at <= along + AHEAD_METRES)) continue;
    if (retraced[row] === 1 || retraced[row + 1] === 1) continue;
    for (const on of [0, 0.5]) {
      for (let place = 0; place <= 8; place += 1) {
        const across = 0.01 + (0.98 * place) / 8;
        const [x, y, z] = [0, 1, 2].map((k) => {
          const edge = (r: number, column: number): number =>
            road[(r * ROAD_COLUMNS + column) * 3 + k] as number;
          const over = (r: number): number =>
            edge(r, 0) * (1 - across) + edge(r, ROAD_COLUMNS - 1) * across;
          return over(row) * (1 - on) + over(row + 1) * on;
        }) as [number, number, number];
        xs.push(x);
        ys.push(y);
        zs.push(z);
      }
    }
  }
  const [lowX, highX] = [Math.min(...xs), Math.max(...xs)];
  const [lowZ, highZ] = [Math.min(...zs), Math.max(...zs)];
  const { vertices, indices } = terrain.mesh;
  let most = Number.NEGATIVE_INFINITY;
  for (let at = 0; at < indices.length; at += 3) {
    const [a, b, c] = [at, at + 1, at + 2].map((index) => (indices[index] as number) * 3) as [
      number,
      number,
      number,
    ];
    const [ax, bx, cx] = [vertices[a], vertices[b], vertices[c]] as [number, number, number];
    const left = Math.max(lowX, Math.min(ax, bx, cx));
    const right = Math.min(highX, Math.max(ax, bx, cx));
    if (left > right) continue;
    const [az, bz, cz] = [vertices[a + 2], vertices[b + 2], vertices[c + 2]] as [
      number,
      number,
      number,
    ];
    const near = Math.max(lowZ, Math.min(az, bz, cz));
    const far = Math.min(highZ, Math.max(az, bz, cz));
    if (near > far) continue;
    const area = (bx - ax) * (cz - az) - (cx - ax) * (bz - az);
    if (Math.abs(area) < 1e-9) continue;
    for (let place = 0; place < xs.length; place += 1) {
      const [x, z] = [xs[place] as number, zs[place] as number];
      if (x < left || x > right || z < near || z > far) continue;
      const u = ((bx - x) * (cz - z) - (cx - x) * (bz - z)) / area;
      const v = ((cx - x) * (az - z) - (ax - x) * (cz - z)) / area;
      if (u < 0 || v < 0 || u + v > 1) continue;
      const height =
        u * (vertices[a + 1] as number) +
        v * (vertices[b + 1] as number) +
        (1 - u - v) * (vertices[c + 1] as number);
      most = Math.max(most, height - (ys[place] as number));
    }
  }
  return most;
}

/** The road and the ground beside it, as one frame's builder has them, `along` a route. */
function groundAt(profile: RouteProfile, along: number) {
  const origin = corridorOrigin(profile);
  const corridor = roadCorridor(profile, origin, along);
  const road = [...corridor.vertices];
  const mesh = terrainCorridor(profile, origin, corridor, scatterSeed(profile), NO_LAND_CLASS);
  return { corridor, road, mesh };
}

/** How upright the least level triangle of the ground within `reach` of `rider` stands: 1 is level, 0 a wall. */
function steepest(
  { vertices, indices }: TerrainMesh,
  rider: { readonly x: number; readonly z: number },
  reach: number,
): number {
  let least = 1;
  const corner = (at: number): Vector => {
    const from = (indices[at] as number) * 3;
    return [0, 1, 2].map((k) => vertices[from + k] as number) as Vector;
  };
  for (let at = 0; at < indices.length; at += 3) {
    const [a, b, c] = [corner(at), corner(at + 1), corner(at + 2)];
    const [x, z] = [(a[0] + b[0] + c[0]) / 3 - rider.x, (a[2] + b[2] + c[2]) / 3 - rider.z];
    if (Math.hypot(x, z) > reach) continue;
    const [p, q] = [b, c].map((to) => to.map((each, k) => each - (a[k] as number))) as [
      Vector,
      Vector,
    ];
    const [nx, ny, nz] = [
      p[1] * q[2] - p[2] * q[1],
      p[2] * q[0] - p[0] * q[2],
      p[0] * q[1] - p[1] * q[0],
    ];
    // Under a quarter of a square metre is nothing a rider sees.
    if (Math.hypot(nx, ny, nz) > 0.5)
      least = Math.min(least, Math.abs(ny) / Math.hypot(nx, ny, nz));
  }
  return least;
}

/** Where the rider is on each road: where ground lay over it, on the two where it did. */
const ROADS = [
  ['bends of 14 m', () => windingRoute(1_500, 60, 160), [963, 970, 976, 1_100, 1_698, 2_302]],
  [
    'bends that come back nearer',
    () => windingRoute(1_500, 80, 200),
    [118, 507, 895, 1_069, 2_041],
  ],
  ['bends of 11 m', () => windingRoute(1_500, 70, 160), [400, 970, 1_600]],
  ['wide bends', () => windingRoute(1_500, 45, 160), [400, 970, 1_600]],
  ['a hairpin of 40 m', () => hairpinRoute(40), [200, 300, 400]],
  [
    'bends of 14 m, climbing at 10 %',
    () => climbing(windingRoute(1_500, 60, 160), 0.1),
    [30, 560, 963, 1_700],
  ],
  [
    'bends of 14 m, climbing at 15 %',
    () => climbing(windingRoute(1_500, 60, 160), 0.15),
    [30, 405, 960, 1_400],
  ],
  ['bends of 14 m, down at 10 %', () => climbing(windingRoute(1_500, 60, 160), -0.1), [480, 510]],
] as const satisfies readonly (readonly [string, () => RouteProfile, readonly number[]])[];

describe('no ground is drawn over the ridden road — #4970', () => {
  it.each(
    ROADS.flatMap(([name, road, at]) => [
      [name, 'a route ride', road, at] as const,
      [name, 'an open-world view', () => asView(road()), at] as const,
    ]),
  )('within 100 m ahead of the rider, on %s, as %s', (_name, _ride, road, places) => {
    const profile = road();
    for (const along of places) {
      const most = groundOverRoad(frameAt(profile, along), along);
      expect(most, `${String(along)} m`).toBeLessThan(0);
    }
  });

  it('and is seen where it is: this reader finds the same ground raised', () => {
    const frame = frameAt(windingRoute(1_500, 60, 160), 970);
    // The ground that was sunk is there still, under the road.
    const under = groundOverRoad(frame, 970);
    expect(under).toBeGreaterThan(-3);
    const { vertices } = frame.terrain.mesh;
    for (let at = 1; at < vertices.length; at += 3) vertices[at] = (vertices[at] as number) + 5;
    expect(groundOverRoad(frame, 970)).toBeCloseTo(under + 5, 3);
  });
});

describe('and the ground beside the road is as it was — #4970', () => {
  const winding = ROADS.filter((_, at) => at !== 4);

  it.each(winding)(
    'its edge on the road’s and the foot of its verge below it, on %s',
    (_name, road, places) => {
      const profile = road();
      for (const along of places) {
        const { corridor, mesh } = groundAt(profile, along);
        const perSide = mesh.vertices.length / 3 / mesh.rows / 2;
        corridor.centre.forEach(({ y }, row) => {
          for (const first of [row * 2 * perSide, (row * 2 + 1) * perSide]) {
            const where = `row ${String(row)} at ${String(along)} m`;
            expect(mesh.vertices[first * 3 + 1], where).toBeCloseTo(y, 3);
            expect(mesh.vertices[first * 3 + 4], where).toBeCloseTo(y - VERGE_DROP_METRES, 3);
          }
        });
      }
    },
  );

  it('and no wall stands near the rider where it was sunk', () => {
    const profile = ROADS[0][1]();
    let sunk = 0;
    for (let along = 40; along < 2_700; along += 60) {
      const { corridor, mesh } = groundAt(profile, along);
      if (mesh.sunken === true) sunk += 1;
      const rider = corridor.centre.find((point) => point.along >= along);
      if (rider === undefined) throw new Error('no road');
      // 60° is 0.5 (`landform.test.ts` §`GENTLE_STEEPEST`). The steepest here is
      // 0.498, a sliver 2 m tall on the bank a hill over the road became.
      expect(steepest(mesh, rider, AHEAD_METRES), `${String(along)} m`).toBeGreaterThan(0.49);
    }
    expect(sunk).toBeGreaterThan(20);
  });

  it.each([
    // A row that draws no ground is over nothing, whatever its points are over.
    ['a row that draws none', () => climbing(reversalRoute(170), 0.03), [650, 660, 670]],
    // The road back over itself is not drawn twice.
    ['a road that is not drawn', () => climbing(reversalRoute(165), 0.03), [990, 1_000, 1_010]],
    // Round a turn a row's own road bends under its verge.
    ['its own road', () => reversalRoute(172), [620]],
  ] as const)('and none is sunk for %s, about a turnaround', (_name, road, places) => {
    const profile = road();
    for (const along of places) {
      expect(groundAt(profile, along).mesh.sunken, `${String(along)} m`).toBeUndefined();
    }
  });

  it('and neither the road nor what it is built from is touched', () => {
    for (const along of [963, 1_698]) {
      const { corridor, road, mesh } = groundAt(windingRoute(1_500, 60, 160), along);
      expect(mesh.sunken).toBe(true);
      expect([...corridor.vertices]).toStrictEqual(road);
      const again = roadCorridor(
        windingRoute(1_500, 60, 160),
        corridorOrigin(windingRoute(1_500, 60, 160)),
        along,
      );
      expect(corridor.centre).toStrictEqual(again.centre);
    }
  });

  it('and one frame leaves nothing to the next', () => {
    const profile = windingRoute(1_500, 60, 160);
    const heights = (along: number): number[] => [...groundAt(profile, along).mesh.vertices];
    const first = heights(976);
    expect(heights(1_698)).not.toStrictEqual(first);
    // And a road none of whose ground is sunk, straight after one that is.
    expect(groundAt(windingRoute(1_500, 45, 160), 400).mesh.sunken).toBeUndefined();
    expect(heights(976)).toStrictEqual(first);
  });
});
