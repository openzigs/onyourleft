// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * `landform.ts` §`groundHeightsUnder` skips the runs of rows, the pairs and the
 * quads whose box in plan a point is outside (#1688, #4701), so that a frame
 * under coverage costs a fraction of what it did. **Skipping must not change
 * an answer**, so every height here is held to a walk over every triangle the
 * renderer is handed: on a straight road, a bend, a hairpin
 * and a road ridden out and back, at the corners of the triangles, on their
 * edges, a hair outside them and in their middles, where a box a little too
 * small would lose one.
 */

import { describe, expect, it } from 'vitest';

import type { RouteProfile } from '@onyourleft/domain';

import { NO_LAND_CLASS } from './land-class';
import { groundHeightsUnder, terrainCorridor, type TerrainMesh } from './landform';
import {
  hairpinRoute,
  northRoute,
  outAndBackRoute,
  sampledCornerRoute,
} from './route-fixtures-testing';
import { scatterSeed } from './scatter';
import { corridorOrigin, roadCorridor } from './terrain';

function groundOf(profile: RouteProfile, odometer: number): TerrainMesh {
  const origin = corridorOrigin(profile);
  return terrainCorridor(
    profile,
    origin,
    roadCorridor(profile, origin, odometer),
    scatterSeed(profile),
    NO_LAND_CLASS,
  );
}

/** The highest of every triangle of `mesh` over a point, as `heightIn` reads one; `NaN` over none. */
function walked(mesh: TerrainMesh, x: number, z: number): number {
  const { vertices, indices } = mesh;
  let top = Number.NaN;
  for (let at = 0; at + 2 < indices.length; at += 3) {
    const a = (indices[at] as number) * 3;
    const b = (indices[at + 1] as number) * 3;
    const c = (indices[at + 2] as number) * 3;
    const ax = vertices[a] as number;
    const az = vertices[a + 2] as number;
    const bx = vertices[b] as number;
    const bz = vertices[b + 2] as number;
    const cx = vertices[c] as number;
    const cz = vertices[c + 2] as number;
    const area = (bx - ax) * (cz - az) - (cx - ax) * (bz - az);
    if (!(Math.abs(area) > 1e-9)) continue;
    const u = ((bx - x) * (cz - z) - (cx - x) * (bz - z)) / area;
    const v = ((cx - x) * (az - z) - (ax - x) * (cz - z)) / area;
    const w = 1 - u - v;
    if (!(u >= -1e-6 && v >= -1e-6 && w >= -1e-6)) continue;
    const height =
      u * (vertices[a + 1] as number) +
      v * (vertices[b + 1] as number) +
      w * (vertices[c + 1] as number);
    if (Number.isNaN(top) || height > top) top = height;
  }
  return top;
}

/**
 * Points of every `every`th triangle of `mesh`: its corners, the middles of its
 * edges, half a millionth of its size outside each edge, and its middle.
 */
function pointsOf(mesh: TerrainMesh, every: number): number[] {
  const { vertices, indices } = mesh;
  const points: number[] = [];
  for (let at = 0; at + 2 < indices.length; at += 3 * every) {
    const xs = [0, 1, 2].map((k) => vertices[(indices[at + k] as number) * 3] as number);
    const zs = [0, 1, 2].map((k) => vertices[(indices[at + k] as number) * 3 + 2] as number);
    const share = (weights: readonly number[]): void => {
      const over = (values: readonly number[]): number =>
        weights.reduce((sum, weight, k) => sum + weight * (values[k] as number), 0);
      points.push(over(xs), over(zs));
    };
    const outside = -5e-7;
    for (const weights of [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
      [0.5, 0.5, 0],
      [0, 0.5, 0.5],
      [0.5, 0, 0.5],
      [0.5, 0.5 - outside, outside],
      [outside, 0.5, 0.5 - outside],
      [0.5 - outside, outside, 0.5],
      [1 / 3, 1 / 3, 1 / 3],
    ]) {
      share(weights);
    }
  }
  return points;
}

const GROUNDS: readonly (readonly [string, () => TerrainMesh])[] = [
  [
    'a straight road',
    () =>
      groundOf(
        northRoute(2_000, () => 0),
        800,
      ),
  ],
  [
    'a sharp bend sampled every 10 m',
    () => groundOf(sampledCornerRoute(143, 'left', 10, 0.1), 1_440),
  ],
  ['a hairpin', () => groundOf(hairpinRoute(20), 400)],
  ['a road ridden out and back', () => groundOf(outAndBackRoute(), 900)],
];

/** One height, but for the last bits: the walk reads a triangle's corners in another order. */
const same = (height: number, expected: number): boolean =>
  Number.isNaN(expected) ? Number.isNaN(height) : Math.abs(height - expected) < 1e-6;

/** Holds the heights under `points` to the walk, and hands back how many are over a triangle. */
function expectTheWalk(mesh: TerrainMesh, points: readonly number[]): number {
  const count = points.length / 2;
  const heights = groundHeightsUnder(mesh, points, new Float64Array(count));
  const wrong: string[] = [];
  let under = 0;
  for (let point = 0; point < count; point += 1) {
    const [x, z] = [points[point * 2] as number, points[point * 2 + 1] as number];
    const expected = walked(mesh, x, z);
    if (!Number.isNaN(expected)) under += 1;
    if (!same(heights[point] as number, expected)) {
      wrong.push(`${String(x)}, ${String(z)}: ${String(heights[point])}, not ${String(expected)}`);
    }
  }
  expect(wrong.slice(0, 5)).toEqual([]);
  return under;
}

describe('the ground under a point is the highest triangle of all of them — #4701', () => {
  it.each(GROUNDS)('at, on, beside and inside the triangles of %s', (_name, ground) => {
    const mesh = ground();
    // Non-vacuity: over a thousand points are over a triangle.
    expect(expectTheWalk(mesh, pointsOf(mesh, 19))).toBeGreaterThan(1_000);
  });

  it('beside a corner that is not a number, which leaves out its own triangles alone', () => {
    const mesh = groundOf(
      northRoute(2_000, () => 0),
      800,
    );
    const points = pointsOf(mesh, 19);
    const whole = expectTheWalk(mesh, points);
    // The outermost corner of every fifth row, on its left and its right.
    const vertices = Float32Array.from(mesh.vertices);
    const perRow = vertices.length / 3 / mesh.rows;
    for (let row = 0; row < mesh.rows; row += 5) {
      for (const corner of [perRow / 2 - 1, perRow - 1]) {
        vertices[(row * perRow + corner) * 3] = Number.NaN;
      }
    }
    const broken = expectTheWalk({ ...mesh, vertices }, points);
    expect(broken).toBeGreaterThan(1_000);
    // And it did leave some out.
    expect(broken).toBeLessThan(whole);
  });
});
