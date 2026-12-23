// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #4709: the ground's height under a point, read through each quad's box
 * (`landform.ts` §`quadBoxes`), is the height it was read at before the
 * boxes — every triangle between the rows a point lies between, measured.
 *
 * The oracle below is that reading written out again: no block, no box, all
 * 48 triangles of a pair of rows. It was held against `main`'s own
 * `groundHeightsUnder` before the boxes went in (the pull request says how),
 * so "the same as the oracle" is "the same as before". The points are the
 * ones a box could lose: every vertex of the ground, a hair either side of
 * it — nearer than `heightIn` forgives, and farther — and points anywhere.
 *
 * Read back through the paths a frame takes: `groundHeightsUnder` (the side
 * streets, the footways), `standingOnGround` (the scenery) and
 * `groundHeightReader` (the parked cars, the street names).
 */

import { describe, expect, it } from 'vitest';

import type { RouteProfile } from '@onyourleft/domain';

import { NO_LAND_CLASS } from './land-class';
import {
  fannedPairs,
  groundHeightReader,
  groundHeightsUnder,
  standingOnGround,
  TERRAIN_BANDS,
  terrainCorridor,
  type TerrainMesh,
} from './landform';
import {
  DOUBLED_BACK_TURN_METRES,
  doubledBackDescentRoute,
  hairpinRoute,
  outAndBackRoute,
  plannerCornerRoute,
  sBendRoute,
  windingRoute,
} from './route-fixtures-testing';
import { scatterSeed } from './scatter';
import { slotHash, uniformFrom } from './seeded';
import { corridorOrigin, roadCorridor } from './terrain';

const COLUMNS = TERRAIN_BANDS + 1;

/** A frame's ground `at` metres along `route`, copied out of the storage `terrainCorridor` lends. */
function groundAt(route: RouteProfile, at: number): TerrainMesh {
  const origin = corridorOrigin(route);
  const lent = terrainCorridor(
    route,
    origin,
    roadCorridor(route, origin, at),
    scatterSeed(route),
    NO_LAND_CLASS,
  );
  return {
    ...lent,
    vertices: Float32Array.from(lent.vertices),
    ...(lent.undrawn === undefined ? {} : { undrawn: Uint8Array.from(lent.undrawn) }),
  };
}

/** The higher of `top` and a triangle's height over a point: `landform.ts` §`heightIn`, written out. */
function heightIn(
  vertices: Float32Array,
  a: number,
  b: number,
  c: number,
  x: number,
  z: number,
  top: number,
): number {
  const ax = vertices[a * 3] as number;
  const az = vertices[a * 3 + 2] as number;
  const bx = vertices[b * 3] as number;
  const bz = vertices[b * 3 + 2] as number;
  const cx = vertices[c * 3] as number;
  const cz = vertices[c * 3 + 2] as number;
  const area = (bx - ax) * (cz - az) - (cx - ax) * (bz - az);
  if (!(Math.abs(area) > 1e-9)) return top;
  const u = ((bx - x) * (cz - z) - (cx - x) * (bz - z)) / area;
  const v = ((cx - x) * (az - z) - (ax - x) * (cz - z)) / area;
  const w = 1 - u - v;
  if (u < -1e-6 || v < -1e-6 || w < -1e-6) return top;
  const height =
    u * (vertices[a * 3 + 1] as number) +
    v * (vertices[b * 3 + 1] as number) +
    w * (vertices[c * 3 + 1] as number);
  return Number.isNaN(top) || height > top ? height : top;
}

/**
 * The ground's height under each point as it was read before #4709: every
 * triangle of every pair of rows whose cross-sections the point lies between
 * (or a fan's), with nothing passed over by a box.
 */
function oracle(mesh: TerrainMesh, points: ArrayLike<number>): Float64Array {
  const { vertices, rows, undrawn } = mesh;
  const perRow = COLUMNS * 2;
  const fanned = Uint8Array.from(fannedPairs(mesh));
  // Each row's cross-section: the road's right edge, and the heading there.
  const across = new Float64Array(rows * 4);
  for (let row = 0; row < rows; row += 1) {
    const right = row * perRow * 3;
    const rx = vertices[right] as number;
    const rz = vertices[right + 2] as number;
    const nx = (vertices[right + 3] as number) - rx;
    const nz = (vertices[right + 5] as number) - rz;
    const length = Math.sqrt(nx * nx + nz * nz);
    across.set([rx, rz, length > 0 ? nz / length : 0, length > 0 ? -nx / length : 0], row * 4);
  }
  const past = (row: number, x: number, z: number): number =>
    (x - (across[row * 4] as number)) * (across[row * 4 + 2] as number) +
    (z - (across[row * 4 + 1] as number)) * (across[row * 4 + 3] as number);
  const heights = new Float64Array(Math.floor(points.length / 2));
  for (let point = 0; point < heights.length; point += 1) {
    const x = points[point * 2] as number;
    const z = points[point * 2 + 1] as number;
    let top = Number.NaN;
    for (let row = 0; row + 1 < rows; row += 1) {
      if (undrawn?.[row] === 1) continue;
      if (!((past(row, x, z) >= -1e-2 && past(row + 1, x, z) <= 1e-2) || fanned[row] === 1)) {
        continue;
      }
      for (let side = 0; side < 2; side += 1) {
        for (let band = 0; band < TERRAIN_BANDS; band += 1) {
          const a = row * perRow + side * COLUMNS + band;
          top = heightIn(vertices, a, a + 1, a + perRow, x, z, top);
          top = heightIn(vertices, a + 1, a + perRow + 1, a + perRow, x, z, top);
        }
      }
    }
    heights[point] = top;
  }
  return heights;
}

/**
 * The points a box could lose, `x` then `z`: every `stride`th vertex of
 * `mesh`, the same a hair off it each way along `x` and along `z` — a
 * micrometre, which `heightIn` forgives a triangle of a metre, and half a
 * millimetre and three centimetres, which it does not — and `scattered`
 * points anywhere in the ground's box and a little past it.
 */
function probes(mesh: TerrainMesh, stride: number, scattered: number): Float64Array {
  const { vertices } = mesh;
  const points: number[] = [];
  let leastX = Number.POSITIVE_INFINITY;
  let mostX = Number.NEGATIVE_INFINITY;
  let leastZ = Number.POSITIVE_INFINITY;
  let mostZ = Number.NEGATIVE_INFINITY;
  for (let vertex = 0; vertex * 3 < vertices.length; vertex += 1) {
    const x = vertices[vertex * 3] as number;
    const z = vertices[vertex * 3 + 2] as number;
    leastX = Math.min(leastX, x);
    mostX = Math.max(mostX, x);
    leastZ = Math.min(leastZ, z);
    mostZ = Math.max(mostZ, z);
    if (vertex % stride !== 0) continue;
    points.push(x, z);
    for (const off of [1e-6, 5e-4, 3e-2]) {
      points.push(x + off, z, x - off, z, x, z + off, x, z - off);
    }
  }
  for (let index = 0; index < scattered; index += 1) {
    points.push(
      leastX - 5 + uniformFrom(slotHash(4_709, index, 1), 0) * (mostX - leastX + 10),
      leastZ - 5 + uniformFrom(slotHash(4_709, index, 2), 0) * (mostZ - leastZ + 10),
    );
  }
  return Float64Array.from(points);
}

/** How many of `read` are not the very number `expected` holds, `NaN` for `NaN`. */
function differing(read: Float64Array, expected: Float64Array): number {
  let count = 0;
  for (let index = 0; index < expected.length; index += 1) {
    if (!Object.is(read[index], expected[index])) count += 1;
  }
  return count + Math.abs(read.length - expected.length);
}

/** A name, and the ground of a frame there: bends, a hairpin, a fan, a turning point, two passes. */
const GROUNDS: readonly (readonly [string, () => TerrainMesh])[] = [
  ['a winding road', () => groundAt(windingRoute(3_000), 1_200)],
  ['a hairpin of 12 m, at the bend', () => groundAt(hairpinRoute(12), 380)],
  ['a hairpin of 12 m, past it', () => groundAt(hairpinRoute(12), 440)],
  ['an S-bend of 30 m', () => groundAt(sBendRoute(30), 360)],
  [
    'a planner’s 140° corner on a 6 % climb',
    () => groundAt(plannerCornerRoute(140, 'right', 0.06), 1_460),
  ],
  ['the turning point of an out-and-back', () => groundAt(outAndBackRoute(), 1_990)],
  [
    'a doubled-back descent, on the way back',
    () => groundAt(doubledBackDescentRoute(), DOUBLED_BACK_TURN_METRES + 600),
  ],
];

describe('the ground under a point, read through the quads’ boxes — #4709', () => {
  it.each(GROUNDS)('reads %s as every triangle measured reads it', (_name, ground) => {
    const mesh = ground();
    const points = probes(mesh, 3, 4_000);
    const expected = oracle(mesh, points);
    const read = groundHeightsUnder(mesh, points, new Float64Array(points.length / 2));
    // Non-vacuity: thousands of the points are over ground, and some are not.
    const over = expected.filter((height) => !Number.isNaN(height)).length;
    expect(over).toBeGreaterThan(5_000);
    expect(over).toBeLessThan(expected.length);
    expect(differing(read, expected)).toBe(0);
  });

  it('reads a point that is not a number as no ground, as it did', () => {
    const mesh = groundAt(windingRoute(3_000), 1_200);
    const points = Float64Array.from([Number.NaN, 0, 0, Number.NaN, Number.NaN, Number.NaN]);
    expect(
      differing(groundHeightsUnder(mesh, points, new Float64Array(3)), oracle(mesh, points)),
    ).toBe(0);
  });

  it('stands the scenery, and a building’s foot, where every triangle measured stands them', () => {
    const mesh = groundAt(plannerCornerRoute(140, 'right', 0.06), 1_460);
    const points = probes(mesh, 7, 1_500);
    const items = Array.from({ length: points.length / 2 }, (_, index) => ({
      x: points[index * 2] as number,
      y: 0,
      z: points[index * 2 + 1] as number,
      rotation: index * 0.37,
    }));
    const expected = oracle(mesh, points);
    const stood = standingOnGround(items, mesh);
    const kept = items.filter((_, index) => !Number.isNaN(expected[index]));
    expect(stood.map((item) => [item.x, item.z])).toEqual(kept.map((item) => [item.x, item.z]));
    expect(stood.length).toBeGreaterThan(1_000);
    expect(stood.map((item) => item.y)).toEqual(
      Array.from(expected).filter((height) => !Number.isNaN(height)),
    );
    // A building, by its four corners: lowered to the lowest ground under them, or dropped.
    const footprint = { x: 6, back: -5, front: 5, depth: 1.5 };
    const built = standingOnGround(items, mesh, () => footprint);
    let lowered = 0;
    let at = 0;
    items.forEach((item, index) => {
      const y = expected[index] as number;
      if (Number.isNaN(y)) return;
      const cos = Math.cos(item.rotation);
      const sin = Math.sin(item.rotation);
      const corners: number[] = [];
      for (const ahead of [footprint.back, footprint.front]) {
        for (const sideways of [-footprint.x, footprint.x]) {
          corners.push(
            item.x + sideways * cos + ahead * sin,
            item.z - sideways * sin + ahead * cos,
          );
        }
      }
      const lowest = Math.min(
        Number.POSITIVE_INFINITY,
        ...Array.from(oracle(mesh, corners)).filter((height) => !Number.isNaN(height)),
      );
      const fall = y - footprint.depth - lowest;
      if (fall > footprint.depth) return;
      const stands = built[at] as (typeof items)[number];
      at += 1;
      expect(stands.x).toBe(item.x);
      expect(stands.y).toBe(fall > 0 ? y - fall : y);
      if (fall > 0) lowered += 1;
    });
    expect(at).toBe(built.length);
    expect(lowered).toBeGreaterThan(50);
  });

  it('boxes a pair of rows again for a reading that another has boxed it for since', () => {
    // Two grounds of one row count, far apart in plan: a box of one holds no point of the other.
    const here = groundAt(windingRoute(3_000), 1_200);
    const there: TerrainMesh = {
      ...here,
      vertices: here.vertices.map((value, index) => (index % 3 === 0 ? value + 2_000 : value)),
    };
    const points = probes(here, 5, 500);
    const moved = points.map((value, index) => (index % 2 === 0 ? value + 2_000 : value));
    const expected = oracle(here, points);
    const reader = groundHeightReader(here);
    const read = (): Float64Array =>
      Float64Array.from({ length: points.length / 2 }, (_, index) =>
        reader(points[index * 2] as number, points[index * 2 + 1] as number),
      );
    expect(differing(read(), expected)).toBe(0);
    // Another reading boxes the same pairs of rows for the other ground …
    expect(
      differing(
        groundHeightsUnder(there, moved, new Float64Array(moved.length / 2)),
        oracle(there, moved),
      ),
    ).toBe(0);
    // … and the first reads its own ground still, in between and after.
    expect(differing(read(), expected)).toBe(0);
    // Two readers kept through one frame, asked in turn: each its own ground's.
    const other = groundHeightReader(there);
    const elsewhere = oracle(there, moved);
    let wrong = 0;
    for (let index = 0; index < points.length / 2; index += 1) {
      const x = points[index * 2] as number;
      const z = points[index * 2 + 1] as number;
      if (!Object.is(other(moved[index * 2] as number, z), elsewhere[index])) wrong += 1;
      if (!Object.is(reader(x, z), expected[index])) wrong += 1;
    }
    expect(wrong).toBe(0);
    // Non-vacuity: the two grounds answer differently where both have ground.
    expect(differing(elsewhere, expected)).toBeGreaterThan(100);
  });

  it('measures the triangles of the quads a point can be in, not all 48 of its pair of rows', () => {
    const mesh = groundAt(windingRoute(3_000), 1_200);
    // Fifty points between two rows 100 m ahead, on the right, 30 m to 80 m out.
    const row = Math.floor(mesh.rows / 2);
    const at = (r: number, column: number): readonly [number, number] => {
      const vertex = (r * 2 * COLUMNS + column) * 3;
      return [mesh.vertices[vertex] as number, mesh.vertices[vertex + 2] as number];
    };
    const points: number[] = [];
    for (let index = 0; index < 50; index += 1) {
      const column = 4 + (index % 3);
      const [ax, az] = at(row, column);
      const [bx, bz] = at(row + 1, column + 1);
      const share = 0.2 + (index / 50) * 0.6;
      points.push(ax + (bx - ax) * share, az + (bz - az) * share);
    }
    const expected = oracle(mesh, points);
    expect(expected.every((height) => !Number.isNaN(height))).toBe(true);
    let reads = 0;
    const counted: TerrainMesh = {
      ...mesh,
      vertices: new Proxy(mesh.vertices, {
        get(target, key) {
          if (typeof key === 'string' && key.charCodeAt(0) >= 48 && key.charCodeAt(0) <= 57) {
            reads += 1;
          }
          const value: unknown = Reflect.get(target, key);
          // A typed array's methods refuse a proxy as `this`.
          return typeof value === 'function'
            ? (value as (...args: unknown[]) => unknown).bind(target)
            : value;
        },
      }),
    };
    // What reading the ground costs before any point is asked: the rows' cross-sections and boxes.
    groundHeightsUnder(counted, [], new Float64Array(0));
    const setUp = reads;
    reads = 0;
    const read = groundHeightsUnder(counted, points, new Float64Array(points.length / 2));
    expect(differing(read, expected)).toBe(0);
    // All 48 triangles of a pair are 144 corners, two numbers each: 288 reads
    // a point, 14 400 for these fifty. Boxed, the pair is boxed once (24
    // quads of four corners), each pair it lies between on a bend, and only
    // the triangles of the quads whose boxes hold it are measured.
    expect(reads - setUp).toBeLessThan(50 * 100);
  });
});
