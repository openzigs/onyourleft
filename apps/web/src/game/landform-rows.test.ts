// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * `landform.ts` §`groundTop` finds the rows a point lies between by halving the
 * ground's rows (#4709), where it went through every run of them. **Its answer
 * must be the one it gave, to the last bit**, so this file keeps the reading as
 * it was before the change (§`before`) and holds the product to it: on roads
 * that run every way, bends, fans, hairpins and roads ridden out and back; at
 * the triangles' corners and edges, on every row's cross-section and a hair
 * either side of it, at the ground's ends and beyond them; and on grounds no
 * corridor draws, with corners that are not numbers, rows out of order, pairs
 * left out and vertices anywhere, where a search that assumed a tidy road
 * would lose a triangle.
 *
 * It also holds what the change is for: a reading looks up about as many
 * numbers for a point whichever way the road runs (§`numbersRead`), where on a
 * road that runs neither north nor east it measured the point against every row.
 *
 * Since #4749 a pair of rows is asked for the triangles of the side the point
 * is on, by a box for each side (`landform.ts` §`blockBounds`). **The answer
 * is still the one it gave**, held by the same comparison: the reading before
 * is not copied again, because no answer was changed on purpose. What that
 * change is for is held by the count of the ground's vertices looked up
 * (§`VERTICES_SHARE`), and what a road's end costs is held beside it.
 *
 * ⚠️ **#4863 changed one answer on purpose**: a point on the very line the
 * ground ends on is on the ground. §`before` has the same rule, written out
 * again, so everything else is still held to the bit. That holds where another
 * stretch's ground is under that line too: the higher of the two is the answer.
 */

import { describe, expect, it, vi } from 'vitest';

import type { RouteProfile } from '@onyourleft/domain';

import { NO_LAND_CLASS } from './land-class';
import {
  fannedPairs,
  groundHeightReader,
  groundHeightsUnder,
  standingOnGround,
  terrainCorridor,
  TERRAIN_BANDS,
  TERRAIN_COLUMN_OFFSETS,
  type GroundedFootprint,
  type TerrainMesh,
} from './landform';
import {
  bentValleyRoute,
  cornerRoute,
  crossingRoute,
  doubledBackDescentRoute,
  hairpinRoute,
  levelHairpinRoute,
  lollipopRoute,
  northRoute,
  outAndBackRoute,
  plannerRoute,
  reversalRoute,
  sampledCornerRoute,
  sBendRoute,
  stadiumRoute,
  windingRoute,
} from './route-fixtures-testing';
import { scatterSeed } from './scatter';
import { corridorOrigin, roadCorridor } from './terrain';

// ---------------------------------------------------------------------------
// The reading as it was before #4709, copied from `landform.ts` at 6e3fde396:
// `rowCrossings`, `blockBounds`, `groundTop`, `topOfRowPair` and `heightIn`,
// with their constants. Only the storage differs: each ground has its own
// here, where the product lends one. `fannedPairs` is the product's, which
// the change did not touch.
//
// `topOfRowPairBefore` and `heightInBefore` are the triangle reading, which
// #4709 did not change either: they are copied only so the comparison can be
// exact. When the triangle reading is changed on purpose (`heightIn`'s
// tolerance, `QUAD_SLACK_METRES`), copy those two and their constants from the
// product again; the cases here that turn red for that are not a fault in the
// row search.
// ---------------------------------------------------------------------------

const COLUMNS = TERRAIN_COLUMN_OFFSETS.length;
const LEFT_OUT = 1;
const CROSSING_SLACK_METRES = 1e-2;
const BLOCK_PAIRS_BEFORE = 8;
const BLOCK_SLACK_METRES = 1;
const QUAD_SLACK_METRES = 1e-2;

function crossingsBefore(mesh: TerrainMesh): Float64Array {
  const { vertices, rows } = mesh;
  const crossings = new Float64Array(rows * 4);
  for (let row = 0; row < rows; row += 1) {
    const right = row * COLUMNS * 2 * 3;
    const out = right + 3;
    const rx = vertices[right] as number;
    const rz = vertices[right + 2] as number;
    const nx = (vertices[out] as number) - rx;
    const nz = (vertices[out + 2] as number) - rz;
    const length = Math.sqrt(nx * nx + nz * nz);
    crossings[row * 4] = rx;
    crossings[row * 4 + 1] = rz;
    crossings[row * 4 + 2] = length > 0 ? nz / length : 0;
    crossings[row * 4 + 3] = length > 0 ? -nx / length : 0;
  }
  return crossings;
}

function boundsBefore(mesh: TerrainMesh): Float64Array {
  const { vertices, rows } = mesh;
  const pairs = Math.max(0, rows - 1);
  const count = Math.ceil(pairs / BLOCK_PAIRS_BEFORE);
  const blocks = new Float64Array((count + pairs) * 4);
  for (let block = 0; block < count; block += 1) {
    blocks[block * 4] = Number.POSITIVE_INFINITY;
    blocks[block * 4 + 1] = Number.NEGATIVE_INFINITY;
    blocks[block * 4 + 2] = Number.POSITIVE_INFINITY;
    blocks[block * 4 + 3] = Number.NEGATIVE_INFINITY;
  }
  const perRow = COLUMNS * 2 * 3;
  let lastLeastX = Number.NaN;
  let lastMostX = Number.NaN;
  let lastLeastZ = Number.NaN;
  let lastMostZ = Number.NaN;
  for (let row = 0; row < rows; row += 1) {
    let leastX = Number.POSITIVE_INFINITY;
    let mostX = Number.NEGATIVE_INFINITY;
    let leastZ = Number.POSITIVE_INFINITY;
    let mostZ = Number.NEGATIVE_INFINITY;
    for (let at = row * perRow; at < (row + 1) * perRow; at += 3) {
      const x = vertices[at] as number;
      const z = vertices[at + 2] as number;
      leastX = Math.min(leastX, x);
      mostX = Math.max(mostX, x);
      leastZ = Math.min(leastZ, z);
      mostZ = Math.max(mostZ, z);
    }
    leastX -= BLOCK_SLACK_METRES;
    mostX += BLOCK_SLACK_METRES;
    leastZ -= BLOCK_SLACK_METRES;
    mostZ += BLOCK_SLACK_METRES;
    if (row > 0) {
      const pair = (count + row - 1) * 4;
      const block = Math.floor((row - 1) / BLOCK_PAIRS_BEFORE) * 4;
      blocks[pair] = Math.min(lastLeastX, leastX);
      blocks[pair + 1] = Math.max(lastMostX, mostX);
      blocks[pair + 2] = Math.min(lastLeastZ, leastZ);
      blocks[pair + 3] = Math.max(lastMostZ, mostZ);
      blocks[block] = Math.min(blocks[block] as number, blocks[pair]);
      blocks[block + 1] = Math.max(blocks[block + 1] as number, blocks[pair + 1] as number);
      blocks[block + 2] = Math.min(blocks[block + 2] as number, blocks[pair + 2] as number);
      blocks[block + 3] = Math.max(blocks[block + 3] as number, blocks[pair + 3] as number);
    }
    lastLeastX = leastX;
    lastMostX = mostX;
    lastLeastZ = leastZ;
    lastMostZ = mostZ;
  }
  return blocks;
}

function groundTopBefore(
  mesh: TerrainMesh,
  across: Float64Array,
  fanned: Uint8Array,
  bounds: Float64Array,
  x: number,
  z: number,
): number {
  let top = Number.NaN;
  const { undrawn } = mesh;
  const pairs = mesh.rows - 1;
  const blockCount = Math.ceil(pairs / BLOCK_PAIRS_BEFORE);
  for (let first = 0; first < pairs; first += BLOCK_PAIRS_BEFORE) {
    const box = (first / BLOCK_PAIRS_BEFORE) * 4;
    const outside = Math.max(
      (bounds[box] as number) - x,
      x - (bounds[box + 1] as number),
      (bounds[box + 2] as number) - z,
      z - (bounds[box + 3] as number),
    );
    if (outside > 0) continue;
    const last = Math.min(pairs, first + BLOCK_PAIRS_BEFORE);
    let behind =
      (x - (across[first * 4] as number)) * (across[first * 4 + 2] as number) +
      (z - (across[first * 4 + 1] as number)) * (across[first * 4 + 3] as number);
    for (let row = first; row < last; row += 1) {
      const next = (row + 1) * 4;
      const ahead =
        (x - (across[next] as number)) * (across[next + 2] as number) +
        (z - (across[next + 1] as number)) * (across[next + 3] as number);
      if (
        undrawn?.[row] !== LEFT_OUT &&
        ((behind >= -CROSSING_SLACK_METRES && ahead <= CROSSING_SLACK_METRES) || fanned[row] === 1)
      ) {
        const pair = (blockCount + row) * 4;
        const beyond = Math.max(
          (bounds[pair] as number) - x,
          x - (bounds[pair + 1] as number),
          (bounds[pair + 2] as number) - z,
          z - (bounds[pair + 3] as number),
        );
        if (!(beyond > 0)) top = topOfRowPairBefore(mesh.vertices, row, x, z, top);
      }
      behind = ahead;
    }
  }
  return top;
}

function topOfRowPairBefore(
  vertices: Float32Array,
  row: number,
  x: number,
  z: number,
  top: number,
): number {
  const perRow = COLUMNS * 2;
  let highest = top;
  for (let side = 0; side < 2; side += 1) {
    const first = row * perRow + side * COLUMNS;
    let innerLeastX = Math.min(
      vertices[first * 3] as number,
      vertices[(first + perRow) * 3] as number,
    );
    let innerMostX = Math.max(
      vertices[first * 3] as number,
      vertices[(first + perRow) * 3] as number,
    );
    let innerLeastZ = Math.min(
      vertices[first * 3 + 2] as number,
      vertices[(first + perRow) * 3 + 2] as number,
    );
    let innerMostZ = Math.max(
      vertices[first * 3 + 2] as number,
      vertices[(first + perRow) * 3 + 2] as number,
    );
    for (let band = 0; band < TERRAIN_BANDS; band += 1) {
      const a = first + band;
      const b = a + 1;
      const c = a + perRow;
      const d = c + 1;
      const bx = vertices[b * 3] as number;
      const bz = vertices[b * 3 + 2] as number;
      const dx = vertices[d * 3] as number;
      const dz = vertices[d * 3 + 2] as number;
      const leastX = Math.min(bx, dx);
      const mostX = Math.max(bx, dx);
      const leastZ = Math.min(bz, dz);
      const mostZ = Math.max(bz, dz);
      const outside = Math.max(
        Math.min(innerLeastX, leastX) - x,
        x - Math.max(innerMostX, mostX),
        Math.min(innerLeastZ, leastZ) - z,
        z - Math.max(innerMostZ, mostZ),
      );
      innerLeastX = leastX;
      innerMostX = mostX;
      innerLeastZ = leastZ;
      innerMostZ = mostZ;
      if (outside > QUAD_SLACK_METRES) continue;
      highest = heightInBefore(vertices, a, b, c, x, z, highest);
      highest = heightInBefore(vertices, b, d, c, x, z, highest);
    }
  }
  return highest;
}

function heightInBefore(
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
 * The reading of `mesh` as it was before #4709, a point at a time. `table`
 * is handed each table of numbers the reading looks points up in, and what it
 * hands back is read in its place (§`numbersRead`).
 */
function before(
  mesh: TerrainMesh,
  table: (numbers: Float64Array) => Float64Array = (numbers) => numbers,
): (x: number, z: number) => number {
  const across = table(crossingsBefore(mesh));
  const fanned = Uint8Array.from(fannedPairs(mesh));
  const bounds = table(boundsBefore(mesh));
  return (x, z) => {
    const top = groundTopBefore(mesh, across, fanned, bounds, x, z);
    // #4863, the one answer changed on purpose: within a slack of the first row's
    // line or the last's, the ground two slacks in, where nothing else is over the
    // point or that is more than 3 cm above what is.
    let highest = top;
    for (const [row, inward] of [
      [0, 1],
      [mesh.rows - 1, -1],
    ] as const) {
      const [rx, rz, hx, hz] = [0, 1, 2, 3].map((k) => across[row * 4 + k] ?? Number.NaN) as [
        number,
        number,
        number,
        number,
      ];
      if (!(Math.abs((x - rx) * hx + (z - rz) * hz) <= CROSSING_SLACK_METRES)) continue;
      const by = 2 * inward * CROSSING_SLACK_METRES;
      const further = groundTopBefore(mesh, across, fanned, bounds, x + hx * by, z + hz * by);
      if (Number.isNaN(highest) || further - highest > 0.03) highest = further;
    }
    return highest;
  };
}

// ---------------------------------------------------------------------------
// Grounds and points.
// ---------------------------------------------------------------------------

/** A frame's ground at `odometer`, with storage of its own: `terrainCorridor`'s is lent. */
function groundOf(profile: RouteProfile, odometer: number): TerrainMesh {
  const origin = corridorOrigin(profile);
  const mesh = terrainCorridor(
    profile,
    origin,
    roadCorridor(profile, origin, odometer),
    scatterSeed(profile),
    NO_LAND_CLASS,
  );
  return {
    ...mesh,
    vertices: Float32Array.from(mesh.vertices),
    undrawn: mesh.undrawn === undefined ? undefined : Uint8Array.from(mesh.undrawn),
  };
}

/** A seeded stream of numbers from 0 up to 1 (mulberry32): the same points on every run. */
function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/**
 * Points of every `every`th triangle of `mesh`: its corners, the middles of its
 * edges, half a millionth of its size outside each edge, and its middle
 * (`landform-boxes.test.ts` §`pointsOf`'s).
 */
function trianglePoints(mesh: TerrainMesh, every: number): number[] {
  const { vertices, indices } = mesh;
  const points: number[] = [];
  const outside = -5e-7;
  const shares = [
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
  ];
  for (let at = 0; at + 2 < indices.length; at += 3 * every) {
    for (const weights of shares) {
      let x = 0;
      let z = 0;
      for (let corner = 0; corner < 3; corner += 1) {
        x +=
          (weights[corner] as number) * (vertices[(indices[at + corner] as number) * 3] as number);
        z +=
          (weights[corner] as number) *
          (vertices[(indices[at + corner] as number) * 3 + 2] as number);
      }
      points.push(x, z);
    }
  }
  return points;
}

/** How far along the road from a row's cross-section a seam point stands, metres, either way. */
const SEAM_STEPS: readonly number[] = [
  0,
  1e-9,
  CROSSING_SLACK_METRES - 1e-6,
  CROSSING_SLACK_METRES,
  CROSSING_SLACK_METRES + 1e-9,
  CROSSING_SLACK_METRES + 1e-6,
  CROSSING_SLACK_METRES + 3e-6,
  CROSSING_SLACK_METRES + 1e-4,
  0.04,
  0.3,
  2.5,
];

/** How far out along a row's cross-section a seam point stands, metres from the road's right edge. */
const SEAM_LATERALS: readonly number[] = [-380, -40, -3.5, 0, 6, 55, 300];

/**
 * Points on every row's cross-section and {@link SEAM_STEPS} before and after
 * it: where one pair of rows ends and the next begins, which is where a row
 * left out of the search would be missed. The first row's are the ground's own
 * end. Every row's, or every `every`th.
 */
function seamPoints(mesh: TerrainMesh, every = 1): number[] {
  const across = crossingsBefore(mesh);
  const points: number[] = [];
  for (let row = 0; row < mesh.rows; row += every) {
    const [rx, rz, hx, hz] = [0, 1, 2, 3].map((k) => across[row * 4 + k] as number) as [
      number,
      number,
      number,
      number,
    ];
    for (const lateral of SEAM_LATERALS) {
      for (const step of SEAM_STEPS) {
        for (const way of step === 0 ? [1] : [1, -1]) {
          // The normal is `(−z, x)` of the heading.
          points.push(rx - hz * lateral + hx * step * way, rz + hx * lateral + hz * step * way);
        }
      }
    }
  }
  return points;
}

/** `count` points anywhere in the box of `mesh`'s vertices and a tenth beyond it, and six that are not places. */
function scatteredPoints(mesh: TerrainMesh, count: number): number[] {
  let leastX = Number.POSITIVE_INFINITY;
  let mostX = Number.NEGATIVE_INFINITY;
  let leastZ = Number.POSITIVE_INFINITY;
  let mostZ = Number.NEGATIVE_INFINITY;
  for (let at = 0; at < mesh.rows * COLUMNS * 2 * 3; at += 3) {
    const x = mesh.vertices[at] as number;
    const z = mesh.vertices[at + 2] as number;
    if (Number.isFinite(x)) {
      leastX = Math.min(leastX, x);
      mostX = Math.max(mostX, x);
    }
    if (Number.isFinite(z)) {
      leastZ = Math.min(leastZ, z);
      mostZ = Math.max(mostZ, z);
    }
  }
  const random = seeded(4_709);
  const points: number[] = [];
  for (let point = 0; point < count; point += 1) {
    points.push(
      leastX + (random() * 1.2 - 0.1) * (mostX - leastX),
      leastZ + (random() * 1.2 - 0.1) * (mostZ - leastZ),
    );
  }
  const middleX = (leastX + mostX) / 2;
  const middleZ = (leastZ + mostZ) / 2;
  points.push(Number.NaN, middleZ, middleX, Number.NaN);
  points.push(Number.POSITIVE_INFINITY, middleZ, middleX, Number.NEGATIVE_INFINITY);
  points.push(1e300, middleZ, middleX, -1e300);
  return points;
}

function everyPoint(mesh: TerrainMesh): number[] {
  return [...trianglePoints(mesh, 7), ...seamPoints(mesh), ...scatteredPoints(mesh, 3_000)];
}

/**
 * A tenth of {@link everyPoint}'s, for a ground where every pair of rows is
 * asked about every point, which is what a broken one comes to: the reading
 * before costs a hundred times what it does on a road.
 */
function somePoints(mesh: TerrainMesh): number[] {
  return [...trianglePoints(mesh, 71), ...seamPoints(mesh, 9), ...scatteredPoints(mesh, 300)];
}

/**
 * Holds the product's heights under `points` to the reading before, bit for
 * bit, and hands back how many of the points are over a triangle.
 */
function expectTheReadingBefore(mesh: TerrainMesh, points: readonly number[]): number {
  const count = points.length / 2;
  const heights = groundHeightsUnder(mesh, points, new Float64Array(count));
  const read = before(mesh);
  const wrong: string[] = [];
  let under = 0;
  for (let point = 0; point < count; point += 1) {
    const [x, z] = [points[point * 2] as number, points[point * 2 + 1] as number];
    const expected = read(x, z);
    if (!Number.isNaN(expected)) under += 1;
    if (!Object.is(heights[point], expected) && wrong.length < 5) {
      wrong.push(`${String(x)}, ${String(z)}: ${String(heights[point])}, not ${String(expected)}`);
    }
  }
  expect(wrong).toEqual([]);
  return under;
}

/** Every made-up road the ground is drawn for here, and where along each it is drawn. */
const ROADS: readonly (readonly [string, () => RouteProfile, readonly number[]])[] = [
  ['a straight road north', () => northRoute(3_000, () => 10), [5, 800]],
  // North to 1 000 m and the given way after it: the corner, and the straight past it.
  ['a straight road 20° east of north', () => bentValleyRoute(20), [900, 1_800]],
  ['a straight road 45° east of north', () => bentValleyRoute(45), [980, 1_800, 2_600]],
  ['a straight road 70° east of north', () => bentValleyRoute(70), [1_020, 1_800]],
  ['a sharp bend sampled every 10 m', () => sampledCornerRoute(143, 'left', 10, 0.1), [1_440]],
  ['a right-angled corner', () => cornerRoute(15), [0.3, 0.5, 0.7]],
  ['a hairpin', () => hairpinRoute(20), [400, 0.5, 0.8]],
  ['a level hairpin', () => levelHairpinRoute(12, 400), [0.3, 0.5, 0.7]],
  ['a road ridden out and back', () => outAndBackRoute(), [900, 0.47, 0.5, 0.53]],
  ['a road that turns back on itself', () => reversalRoute(), [0.3, 0.5, 0.7]],
  ['a road that crosses itself', () => crossingRoute(), [0.2, 0.5, 0.8]],
  ['a lollipop', () => lollipopRoute(), [0.2, 0.5, 0.8]],
  ['a descent doubled back', () => doubledBackDescentRoute(), [0.3, 0.5, 0.7]],
  ['an S-bend', () => sBendRoute(20), [0.3, 0.5, 0.7]],
  ['a stadium', () => stadiumRoute(60), [300, 0.5]],
  ['a winding road', () => windingRoute(3_000), [1_000, 1_075]],
  ['a road from a planner', () => plannerRoute(), [0.1, 0.35, 0.6, 0.9]],
];

/** Each road of {@link ROADS} at each of its places, a case apiece. */
const PLACES: readonly (readonly [string, number, () => RouteProfile])[] = ROADS.flatMap(
  ([name, road, places]) => places.map((place) => [name, place, road] as const),
);

/** The ground of a road at `place`, which under 1 is a share of the road's length. */
function groundAt(road: () => RouteProfile, place: number): TerrainMesh {
  const profile = road();
  return groundOf(profile, place < 1 ? place * profile.totalDistance : place);
}

describe('the ground under a point is what it was before the rows were found by halving — #4709', () => {
  it.each(PLACES)('on %s, drawn at %d', (_name, place, road) => {
    const mesh = groundAt(road, place);
    // Non-vacuity: of some 31 000 points, most are over a triangle.
    expect(expectTheReadingBefore(mesh, everyPoint(mesh))).toBeGreaterThan(15_000);
  });

  it('in the last metres of a road, where the rows past its end lie on one another', () => {
    const mesh = groundOf(
      northRoute(3_000, () => 10),
      2_995,
    );
    // A tenth of the points: here the reading before costs ten times what it does mid-road.
    expect(expectTheReadingBefore(mesh, somePoints(mesh))).toBeGreaterThan(2_000);
  });

  it('asks the pairs in their order, which says whether two sheets at nought read 0 or −0', () => {
    // A hairpin's two legs lie over each other in plan. Every height is nought,
    // +0 in some runs of rows and −0 in others, so the higher of two sheets is
    // whichever was asked first.
    const mesh = groundOf(hairpinRoute(20), 400);
    const vertices = Float32Array.from(mesh.vertices);
    for (let row = 0; row < mesh.rows; row += 1) {
      for (let column = 0; column < COLUMNS * 2; column += 1) {
        vertices[(row * COLUMNS * 2 + column) * 3 + 1] = (row >> 3) % 2 === 0 ? 0 : -0;
      }
    }
    const flat = { ...mesh, vertices };
    const points = trianglePoints(flat, 3);
    expectTheReadingBefore(flat, points);
    const heights = groundHeightsUnder(flat, points, new Float64Array(points.length / 2));
    expect(heights.filter((height) => Object.is(height, 0)).length).toBeGreaterThan(1_000);
    expect(heights.filter((height) => Object.is(height, -0)).length).toBeGreaterThan(1_000);
  });
});

/** `mesh` with its vertices handed to `change`, and the rest as it was. */
function reshaped(mesh: TerrainMesh, change: (vertices: Float32Array) => void): TerrainMesh {
  const vertices = Float32Array.from(mesh.vertices);
  change(vertices);
  return { ...mesh, vertices };
}

/**
 * Grounds no corridor draws, each made from a real one: what a search must not
 * assume. The number is how many of {@link somePoints} are over a triangle of
 * it at the least; the last two have no triangle a point can be over, and are
 * here for a search that must still end and say so.
 */
const BROKEN: readonly (readonly [string, number, () => TerrainMesh])[] = [
  [
    'outermost corners that are not numbers',
    2_000,
    () =>
      reshaped(groundOf(bentValleyRoute(45), 1_800), (vertices) => {
        for (let row = 0; row < 135; row += 5) {
          vertices[(row * COLUMNS * 2 + COLUMNS - 1) * 3] = Number.NaN;
          vertices[(row * COLUMNS * 2 + COLUMNS * 2 - 1) * 3 + 2] = Number.NaN;
        }
      }),
  ],
  [
    'a road edge that is not a number, which leaves its row with no cross-section',
    2_000,
    () =>
      reshaped(groundOf(bentValleyRoute(45), 1_800), (vertices) => {
        for (const row of [0, 9, 40, 41, 77, 134]) vertices[row * COLUMNS * 2 * 3] = Number.NaN;
      }),
  ],
  [
    'corners at infinity',
    2_000,
    () =>
      reshaped(groundOf(windingRoute(3_000), 1_000), (vertices) => {
        vertices[(12 * COLUMNS * 2 + 5) * 3] = Number.POSITIVE_INFINITY;
        vertices[(60 * COLUMNS * 2 + COLUMNS + 7) * 3 + 2] = Number.NEGATIVE_INFINITY;
      }),
  ],
  [
    'pairs left out here and there',
    1_500,
    () => {
      const mesh = groundOf(windingRoute(3_000), 1_000);
      const random = seeded(11);
      // 1 is a pair left out; 2 and 3 are not (`landform.ts` §`undrawnPairs`).
      return { ...mesh, undrawn: Uint8Array.from({ length: mesh.rows }, () => random() * 4) };
    },
  ],
  [
    'rows shaken out of their order',
    2_000,
    () => {
      const random = seeded(12);
      return reshaped(groundOf(bentValleyRoute(20), 1_800), (vertices) => {
        for (let row = 0; row < vertices.length / 3 / (COLUMNS * 2); row += 1) {
          const [dx, dz] = [random() * 30 - 15, random() * 30 - 15];
          for (let column = 0; column < COLUMNS * 2; column += 1) {
            const at = (row * COLUMNS * 2 + column) * 3;
            vertices[at] = (vertices[at] as number) + dx;
            vertices[at + 2] = (vertices[at + 2] as number) + dz;
          }
        }
      });
    },
  ],
  [
    'rows turned every way',
    2_000,
    () => {
      const random = seeded(13);
      return reshaped(
        groundOf(
          northRoute(3_000, () => 10),
          800,
        ),
        (vertices) => {
          for (let row = 0; row < vertices.length / 3 / (COLUMNS * 2); row += 1) {
            const first = row * COLUMNS * 2 * 3;
            const [ox, oz] = [vertices[first] as number, vertices[first + 2] as number];
            const turn = (random() - 0.5) * 1.2;
            for (let column = 0; column < COLUMNS * 2; column += 1) {
              const at = first + column * 3;
              const [x, z] = [(vertices[at] as number) - ox, (vertices[at + 2] as number) - oz];
              vertices[at] = ox + x * Math.cos(turn) - z * Math.sin(turn);
              vertices[at + 2] = oz + x * Math.sin(turn) + z * Math.cos(turn);
            }
          }
        },
      );
    },
  ],
  [
    'its last row on the line its first is on, going the same way',
    2_000,
    () => {
      // #4863: what is on the edge of its one end is on the line of the other's too, and 2 cm
      // further in from that one is off it.
      const straight = groundOf(
        northRoute(3_000, () => 10),
        800,
      );
      return reshaped(straight, (vertices) => {
        const perRow = COLUMNS * 2 * 3;
        const last = (straight.rows - 1) * perRow;
        const back = (vertices[last + 2] as number) - (vertices[2] as number);
        for (let at = (straight.rows >> 1) * perRow; at < vertices.length; at += 3) {
          vertices[at] = (vertices[at] as number) + 1_500;
          vertices[at + 2] = (vertices[at + 2] as number) - back;
        }
      });
    },
  ],
  [
    'vertices anywhere',
    2_000,
    () => {
      const random = seeded(14);
      return reshaped(
        groundOf(
          northRoute(3_000, () => 10),
          800,
        ),
        (vertices) => {
          for (let at = 0; at < vertices.length; at += 3) {
            vertices[at] = random() * 400;
            vertices[at + 2] = random() * 400;
          }
        },
      );
    },
  ],
  [
    'a ground two thousand kilometres from where its route starts',
    2_000,
    () =>
      reshaped(groundOf(bentValleyRoute(45), 1_800), (vertices) => {
        for (let at = 0; at < vertices.length; at += 3) {
          vertices[at] = (vertices[at] as number) + 2e6;
          vertices[at + 2] = (vertices[at + 2] as number) - 2e6;
        }
      }),
  ],
  [
    'a ground a million times the size',
    2_000,
    () =>
      reshaped(groundOf(bentValleyRoute(45), 1_800), (vertices) => {
        for (let at = 0; at < vertices.length; at += 3) {
          vertices[at] = (vertices[at] as number) * 1e6;
          vertices[at + 2] = (vertices[at + 2] as number) * 1e6;
        }
      }),
  ],
  [
    'a ground a millionth of the size',
    50,
    () =>
      reshaped(groundOf(bentValleyRoute(45), 1_800), (vertices) => {
        for (let at = 0; at < vertices.length; at += 3) {
          vertices[at] = (vertices[at] as number) * 1e-6;
          vertices[at + 2] = (vertices[at + 2] as number) * 1e-6;
        }
      }),
  ],
  [
    'a ground too large for its numbers, every vertex at infinity',
    0,
    () =>
      reshaped(groundOf(bentValleyRoute(45), 1_800), (vertices) => {
        for (let at = 0; at < vertices.length; at += 3) {
          vertices[at] = (vertices[at] as number) * 1e36;
        }
      }),
  ],
  [
    'every row at one point',
    0,
    () => ({
      ...reshaped(
        groundOf(
          northRoute(3_000, () => 10),
          800,
        ),
        (vertices) => {
          for (let at = 0; at < vertices.length; at += 3) {
            vertices[at] = 3;
            vertices[at + 2] = 4;
          }
        },
      ),
      // Every pair is asked about every point: a third of the rows is plenty.
      rows: 45,
    }),
  ],
];

describe('and on a ground no corridor draws — #4709', () => {
  it.each(BROKEN)('with %s', (_name, atLeast, ground) => {
    const mesh = ground();
    expect(expectTheReadingBefore(mesh, somePoints(mesh))).toBeGreaterThanOrEqual(atLeast);
  });

  it.each([0, 1, 2, 3, 4, 5, 6, 9, 10])('with %i rows', (rows) => {
    const whole = groundOf(bentValleyRoute(45), 1_800);
    const mesh = { ...whole, rows };
    const under = expectTheReadingBefore(mesh, somePoints(whole));
    // A ground of one row or none has no triangle; any other has.
    expect(under > 0).toBe(rows > 1);
  });
});

describe('and by every way in — #4709', () => {
  const grounds = (): TerrainMesh[] => [
    groundOf(bentValleyRoute(45), 980),
    groundOf(sampledCornerRoute(143, 'left', 10, 0.1), 1_440),
    groundOf(outAndBackRoute(), 0.5 * outAndBackRoute().totalDistance),
  ];

  it('a point at a time, through a reader that outlives other readings', () => {
    const [first, second, third] = grounds() as [TerrainMesh, TerrainMesh, TerrainMesh];
    const reader = groundHeightReader(first);
    // The limits are lent: reading two other grounds writes over them.
    groundHeightsUnder(second, everyPoint(second), new Float64Array(8));
    standingOnGround([{ x: 0, y: 0, z: 0 }], third);
    const read = before(first);
    const points = everyPoint(first);
    const wrong: number[] = [];
    let under = 0;
    for (let point = 0; point < points.length; point += 2) {
      const [x, z] = [points[point] as number, points[point + 1] as number];
      if (!Number.isNaN(read(x, z))) under += 1;
      if (!Object.is(reader(x, z), read(x, z))) wrong.push(x, z);
    }
    expect(wrong.slice(0, 10)).toEqual([]);
    expect(under).toBeGreaterThan(5_000);
  });

  it('for what stands on the ground, a building on its four corners', () => {
    const footprint: GroundedFootprint = { x: 6, back: -5, front: 7, depth: 0.8 };
    let lowered = 0;
    let dropped = 0;
    for (const mesh of grounds()) {
      const points = [...trianglePoints(mesh, 9), ...scatteredPoints(mesh, 1_000)];
      const items: { x: number; y: number; z: number; rotation: number; built: boolean }[] = [];
      for (let point = 0; point < points.length; point += 2) {
        items.push({
          x: points[point] as number,
          y: 0,
          z: points[point + 1] as number,
          rotation: point * 0.37,
          built: point % 4 === 0,
        });
      }
      const footprintOf = (item: { built: boolean }): GroundedFootprint | undefined =>
        item.built ? footprint : undefined;
      // `standingOnGround` as it reads, with the reading before.
      const read = before(mesh);
      const expected: { x: number; y: number; z: number }[] = [];
      for (const item of items) {
        const y = read(item.x, item.z);
        if (Number.isNaN(y)) continue;
        let stands = y;
        if (item.built) {
          const cos = Math.cos(item.rotation);
          const sin = Math.sin(item.rotation);
          let lowest = Number.POSITIVE_INFINITY;
          for (const ahead of [footprint.back, footprint.front]) {
            for (const sideways of [-footprint.x, footprint.x]) {
              const ground = read(
                item.x + sideways * cos + ahead * sin,
                item.z - sideways * sin + ahead * cos,
              );
              if (ground < lowest) lowest = ground;
            }
          }
          const fall = y - footprint.depth - lowest;
          if (fall > footprint.depth) {
            dropped += 1;
            continue;
          }
          if (fall > 0) {
            stands = y - fall;
            lowered += 1;
          }
        }
        expected.push({ x: item.x, y: stands, z: item.z });
      }
      const kept = standingOnGround(items, mesh, footprintOf);
      expect(kept.length).toBe(expected.length);
      const wrong = kept.filter((item, at) => {
        const other = expected[at] as { x: number; y: number; z: number };
        return !(item.x === other.x && item.z === other.z && Object.is(item.y, other.y));
      });
      expect(wrong.slice(0, 5)).toEqual([]);
    }
    // Non-vacuity: buildings were lowered onto their corners, and dropped.
    expect(lowered).toBeGreaterThan(1_000);
    expect(dropped).toBeGreaterThan(1_000);
  });
});

/**
 * A ground whose rows all head the same way to the last bit, 1.25 m apart, one
 * at each of `stations` along a road that runs 3 east for every 4 north: every
 * coordinate is a whole number of sixty-fourths of a metre, which a vertex
 * holds exactly. From column 3 out, a row's vertices stand 0.31 m from its
 * cross-section, behind it where `lean` is −1 and ahead of it where it is 1,
 * so that a pair's triangles reach past the cross-section on that side, and a
 * point on the very edge of what counts as between the pair's rows is over
 * ground.
 */
function sameHeadingGround(stations: readonly number[], lean: 1 | -1): TerrainMesh {
  const rows = stations.length;
  const vertices = new Float32Array(rows * COLUMNS * 2 * 3);
  for (let row = 0; row < rows; row += 1) {
    const station = stations[row] as number;
    for (let side = 0; side < 2; side += 1) {
      for (let column = 0; column < COLUMNS; column += 1) {
        const offset = Math.round(((TERRAIN_COLUMN_OFFSETS[column] as number) / 5) * 64) / 64;
        const out = side === 0 ? offset : -offset;
        const along = station / 4 + (column < 3 ? 0 : lean / 16);
        const at = ((row * 2 + side) * COLUMNS + column) * 3;
        vertices[at] = 1_000 + 3 * along - 4 * out;
        vertices[at + 1] = row;
        vertices[at + 2] = 2_000 + 4 * along + 3 * out;
      }
    }
  }
  return {
    ...groundOf(
      northRoute(3_000, () => 10),
      800,
    ),
    vertices,
    rows,
    undrawn: undefined,
  };
}

/**
 * Points on the very edge of what counts as between `row` and the row beside
 * it: `lateral` metres out along `row`'s cross-section, at the last places
 * along the road that are still within the slack of it, found by halving, and
 * a few millionths of a millionth of a metre inside those. `way` is −1 for the
 * edge behind a pair's first row and 1 for the one past its second.
 */
function edgePoints(
  mesh: TerrainMesh,
  row: number,
  way: 1 | -1,
  laterals: readonly number[],
): number[] {
  const across = crossingsBefore(mesh);
  const [rx, rz, hx, hz] = [0, 1, 2, 3].map((k) => across[row * 4 + k] as number) as [
    number,
    number,
    number,
    number,
  ];
  const within = (x: number, z: number): boolean =>
    ((x - rx) * hx + (z - rz) * hz) * way <= CROSSING_SLACK_METRES;
  const points: number[] = [];
  for (const lateral of laterals) {
    const [x, z] = [rx - hz * lateral, rz + hx * lateral];
    let inside = CROSSING_SLACK_METRES - 1e-6;
    let outside = CROSSING_SLACK_METRES + 1e-6;
    for (let halving = 0; halving < 80; halving += 1) {
      const middle = (inside + outside) / 2;
      if (within(x + hx * middle * way, z + hz * middle * way)) inside = middle;
      else outside = middle;
    }
    for (const back of [0, 1e-13, 3e-13, 6e-13, 1e-12]) {
      points.push(x + hx * (inside - back) * way, z + hz * (inside - back) * way);
    }
  }
  return points;
}

describe('a limit is loosened by a margin, which keeps the points on the very edge of a pair — #4709', () => {
  // Forty-one rows in order but for two pairs. Rows 18 and 19 stand 60 m behind
  // their box's first row, and rows 26 and 27 50 m past their box's last, so
  // those two pairs are what set their boxes' limits; and every row heads the
  // same way to the last bit, so the limit is the very distance at which a
  // point is on the pair's edge, with nothing to spare but the margin.
  const stations = Array.from({ length: 41 }, (_unused, row) =>
    row === 18 || row === 19 ? row - 48 : row === 26 || row === 27 ? row + 44 : row,
  );

  it.each([
    ['behind its first row', 18, -1],
    ['past its second row', 27, 1],
  ] as const)('%s', (_name, row, way) => {
    const mesh = sameHeadingGround(stations, way);
    // From the third column out, 14 m, nearly to the last, 420 m.
    const laterals = Array.from({ length: 4_000 }, (_unused, point) => 14 + point * 0.09);
    const points = edgePoints(mesh, row, way, laterals);
    // Every one of them is over the pair's own ground: none may be lost.
    expect(expectTheReadingBefore(mesh, points)).toBe(points.length / 2);
  });
});

/** How many numbers a reading looked up for a point, on average ({@link numbersRead}). */
interface Looked {
  /**
   * In the tables it finds a point's rows with: the rows' cross-sections, the
   * boxes and the limits. Since #4749 the boxes' table also holds each pair's
   * two side boxes, which the triangle reading asks: 8 numbers for each pair
   * that is asked for its triangles.
   */
  readonly tables: number;
  /** Of the ground's own vertices: what the triangle reading costs. */
  readonly vertices: number;
}

/** `numbers`, counting each one that is looked up while `counted` says so. */
function counting<Numbers extends Float32Array | Float64Array>(
  numbers: Numbers,
  counted: () => boolean,
  count: () => void,
): Numbers {
  return new Proxy(numbers, {
    get(table, key) {
      if (counted() && typeof key === 'string' && /^\d+$/.test(key)) count();
      return Reflect.get(table, key, table) as unknown;
    },
  });
}

/**
 * How many numbers a reading looks up for each of `points`, on average.
 * `groundHeightReader` copies each table once with `Float64Array.from`, so
 * here that hands back a copy that counts what it is asked for, and the
 * ground's vertices are handed over counting too. It says how much work the
 * reading does and no clock is read.
 *
 * **Counted from after the reader is built** (#4749, from #4748's review), so
 * a bound holds the reading alone. Making a ground's tables looks up 5 900 to
 * 7 020 numbers of them and every vertex of the ground, once a reading of
 * however many points; counted, that was 7 to 9 a point here, and a bound
 * moved with how many points shared one ground. {@link numbersReadBefore}
 * counts none of its own set-up either.
 */
function numbersRead(mesh: TerrainMesh, points: readonly number[]): Looked {
  let tables = 0;
  let vertices = 0;
  let built = false;
  const copy = Float64Array.from.bind(Float64Array) as (source: ArrayLike<number>) => Float64Array;
  const from = vi.spyOn(Float64Array, 'from').mockImplementation(((source: ArrayLike<number>) =>
    counting(
      copy(source),
      () => built,
      () => (tables += 1),
    )) as typeof Float64Array.from);
  let reader: (x: number, z: number) => number;
  try {
    // A ground of its own: the product keeps one reader a ground.
    reader = groundHeightReader({
      ...mesh,
      vertices: counting(
        mesh.vertices,
        () => built,
        () => (vertices += 1),
      ),
    });
  } finally {
    from.mockRestore();
  }
  built = true;
  for (let point = 0; point < points.length; point += 2) {
    reader(points[point] as number, points[point + 1] as number);
  }
  return { tables: tables / (points.length / 2), vertices: vertices / (points.length / 2) };
}

/** {@link numbersRead}, of the reading before #4709 and #4749. */
function numbersReadBefore(mesh: TerrainMesh, points: readonly number[]): Looked {
  let tables = 0;
  let vertices = 0;
  const reader = before(
    {
      ...mesh,
      vertices: counting(
        mesh.vertices,
        () => true,
        () => (vertices += 1),
      ),
    },
    (numbers) =>
      counting(
        numbers,
        () => true,
        () => (tables += 1),
      ),
  );
  // Its tables are made, and the vertices they are made from are not counted.
  vertices = 0;
  for (let point = 0; point < points.length; point += 2) {
    reader(points[point] as number, points[point + 1] as number);
  }
  return { tables: tables / (points.length / 2), vertices: vertices / (points.length / 2) };
}

/** The middle of every `every`th triangle of `mesh` within `bands` of the road: where scenery and streets stand. */
function nearRoadPoints(mesh: TerrainMesh, bands: number, every: number): number[] {
  const { vertices } = mesh;
  const points: number[] = [];
  const perRow = COLUMNS * 2;
  let quad = 0;
  for (let row = 0; row + 1 < mesh.rows; row += 1) {
    for (let side = 0; side < 2; side += 1) {
      for (let band = 0; band < bands; band += 1) {
        quad += 1;
        if (quad % every !== 0) continue;
        const a = (row * perRow + side * COLUMNS + band) * 3;
        const b = a + 3;
        const c = a + perRow * 3;
        points.push(
          ((vertices[a] as number) + (vertices[b] as number) + (vertices[c] as number)) / 3,
          ((vertices[a + 2] as number) +
            (vertices[b + 2] as number) +
            (vertices[c + 2] as number)) /
            3,
        );
      }
    }
  }
  return points;
}

/**
 * The most numbers a reading may look up in its tables for a point beside a
 * straight road: **68**. It looks up 64: five cuts of the ground's 34 boxes,
 * then one box and its four pairs of rows, and the two side boxes of the pair
 * the point is between. Before #4709 it was 111 on a road running north, 518
 * on one turned 20° and 666 on one at 45°.
 */
const READ_ON_A_STRAIGHT = 68;

/**
 * The most of the ground's vertices' numbers a reading may look up for a
 * point, as a share of what it looked up before the side boxes (#4749):
 * **three fifths**. It is 0.45 to 0.58 on the grounds here: 71 where it was
 * 127 beside a straight road, which is one side's quads tested by their boxes
 * (56 numbers) where both were, and the triangles of the quad the point is
 * in (15). Without the side boxes it is 1.
 */
const VERTICES_SHARE = 0.6;

/** The ground of a road at `place`, which under 1 is a share of the road's length. */
const drawnAt =
  (road: () => RouteProfile, place: number): (() => TerrainMesh) =>
  () =>
    groundAt(road, place);

/**
 * Grounds of roads that are not straight, and the most numbers a reading may
 * look up in its tables for a point beside each: what it looks up now and a
 * twentieth more (176, 103, 127, 193, 154, 130 and 125, of which 8 for each
 * pair asked are its two side boxes). On a bend, at a fan and where two
 * passes of a route lie over each other a point may be between rows in more
 * than one place, and each is looked in. What keeps each count where it is:
 *
 * - **a limit either side of a cut.** Without either one a winding road is at
 *   436 or more, and a sharp bend at 261 or more.
 * - **the box of each half**, asked where neither limit says which half the
 *   point is in. Without the later half's a lollipop is at 178; without the
 *   earlier half's a road that crosses itself is at 215. A fan has no limit,
 *   and a road with square corners has a fan at each.
 * - **no limit from a pair with nothing drawn between its rows.** With one,
 *   the turn of a road ridden out and back is at 156: a sunk row has no
 *   cross-section, so no point is ever too far from it.
 * - **boxes of four pairs.** Of eight, a winding road is at 232; of two, the
 *   turn of a road ridden out and back is at 139.
 */
const BENDS: readonly (readonly [string, () => TerrainMesh, number])[] = [
  [
    'a sharp bend with its fans',
    drawnAt(() => sampledCornerRoute(143, 'left', 10, 0.1), 1_440),
    185,
  ],
  ['a hairpin', drawnAt(() => hairpinRoute(20), 400), 109],
  ['a stadium', drawnAt(() => stadiumRoute(60), 300), 134],
  ['a winding road', drawnAt(() => windingRoute(3_000), 1_000), 204],
  ['a road that crosses itself', drawnAt(crossingRoute, 0.5), 162],
  ['a lollipop', drawnAt(lollipopRoute, 0.5), 137],
  ['the turn of a road ridden out and back', drawnAt(outAndBackRoute, 0.47), 132],
];

/** Within 135 m of the road, as a town's streets and scenery are. */
const near = (mesh: TerrainMesh): number[] => nearRoadPoints(mesh, 9, 3);

describe('a reading looks up about as much whichever way the road runs — #4709', () => {
  it.each([
    [
      'north',
      () =>
        groundOf(
          northRoute(3_000, () => 10),
          800,
        ),
    ],
    ['20° east of north', () => groundOf(bentValleyRoute(20), 1_800)],
    ['45° east of north', () => groundOf(bentValleyRoute(45), 1_800)],
    ['70° east of north', () => groundOf(bentValleyRoute(70), 1_800)],
  ] as const)('on a straight road running %s', (_name, ground) => {
    const mesh = ground();
    expect(near(mesh).length).toBeGreaterThan(1_000);
    expect(numbersRead(mesh, near(mesh)).tables).toBeLessThan(READ_ON_A_STRAIGHT);
  });

  it.each(BENDS)('and no more than it does now on %s', (_name, ground, most) => {
    const mesh = ground();
    expect(near(mesh).length).toBeGreaterThan(1_000);
    expect(numbersRead(mesh, near(mesh)).tables).toBeLessThan(most);
  });

  it('and the turn is one with pairs of rows that have nothing drawn between them', () => {
    // Or its count would say nothing of them: the rows of the way back are sunk
    // to a point, which has no cross-section, and nothing is drawn to them.
    const mesh = (BENDS[BENDS.length - 1] as (typeof BENDS)[number])[1]();
    expect((mesh.undrawn ?? []).filter((byte) => byte === LEFT_OUT).length).toBeGreaterThan(20);
  });

  it('where before it measured a point against every row of a road that runs neither north nor east', () => {
    // The control: the count does count, and it is the cost #4709 measured.
    const north = groundOf(
      northRoute(3_000, () => 10),
      800,
    );
    const turned = groundOf(bentValleyRoute(45), 1_800);
    expect(numbersReadBefore(north, near(north)).tables).toBeLessThan(150);
    expect(numbersReadBefore(turned, near(turned)).tables).toBeGreaterThan(600);
  });
});

describe('a pair of rows is asked for the triangles of the side the point is on — #4749', () => {
  it.each([
    ['a straight road north', drawnAt(() => northRoute(3_000, () => 10), 800)],
    ['a straight road 45° east of north', drawnAt(() => bentValleyRoute(45), 1_800)],
    ...BENDS.map(([name, ground]) => [name, ground] as const),
  ] as const)('on %s', (_name, ground) => {
    const mesh = ground();
    const before = numbersReadBefore(mesh, near(mesh)).vertices;
    // The control: the count does count, both sides' quads and a quad's triangles.
    expect(before).toBeGreaterThan(120);
    expect(numbersRead(mesh, near(mesh)).vertices).toBeLessThan(before * VERTICES_SHARE);
  });

  it('and still where the point is outside the side’s box by less than a quad’s own slack', () => {
    // A ground a million times the size has triangles a hundred thousand
    // kilometres across, and `heightIn` takes a point a millionth of that
    // outside one. So 5 mm past the ground's outermost column, which is 5 mm
    // outside the side's box, is over ground, as it is 5 mm outside the quad's.
    const mesh = reshaped(
      groundOf(
        northRoute(3_000, () => 10),
        800,
      ),
      (vertices) => {
        for (let at = 0; at < vertices.length; at += 3) {
          vertices[at] = (vertices[at] as number) * 1e6;
          vertices[at + 2] = (vertices[at + 2] as number) * 1e6;
        }
      },
    );
    const points: number[] = [];
    for (let row = 0; row + 1 < mesh.rows; row += 1) {
      for (let side = 0; side < 2; side += 1) {
        const outer = ((row * 2 + side) * COLUMNS + COLUMNS - 1) * 3;
        const next = outer + COLUMNS * 2 * 3;
        const x = mesh.vertices[outer] as number;
        const z = ((mesh.vertices[outer + 2] as number) + (mesh.vertices[next + 2] as number)) / 2;
        points.push(x + (x > 0 ? 5e-3 : -5e-3), z);
      }
    }
    expect(points.length).toBeGreaterThan(500);
    // Every one of them is over ground: none may be lost.
    expect(expectTheReadingBefore(mesh, points)).toBe(points.length / 2);
  });
});

/**
 * The points of {@link near} at a road's end, apart: those within 2 cm of the
 * last row's cross-section, which is the road's end, and the rest.
 */
function atTheEnd(mesh: TerrainMesh): { readonly on: number[]; readonly off: number[] } {
  const across = crossingsBefore(mesh);
  const last = (mesh.rows - 1) * 4;
  const all = near(mesh);
  const on: number[] = [];
  const off: number[] = [];
  for (let point = 0; point < all.length; point += 2) {
    const [x, z] = [all[point] as number, all[point + 1] as number];
    const past =
      (x - (across[last] as number)) * (across[last + 2] as number) +
      (z - (across[last + 1] as number)) * (across[last + 3] as number);
    (Math.abs(past) > 0.02 ? off : on).push(x, z);
  }
  return { on, off };
}

describe('at a road’s end a reading costs what it does mid-road, but on the end’s own line — #4749', () => {
  // Past a road's end every row is the end's: here 104 of the ground's 135,
  // one on another. A point within the slack of that one cross-section, 1 cm,
  // is between every pair of them, and each is asked: what made #4748's test
  // points ten times slower here, most of those in reach of the road being
  // on that line. A frame's own points are not: riding to the end of the
  // made-up town (`pnpm run scene:profile -- --length 2200 --to end`), a frame
  // asked 0.08 to 1.0 pairs a point in its last 5 m, as it asks 0.68
  // mid-town, and its last 54 m cost half of what a frame mid-town does.
  const end = (): TerrainMesh =>
    groundOf(
      northRoute(3_000, () => 10),
      2_995,
    );

  it('off the line, no more than beside a straight road', () => {
    const mesh = end();
    const { off } = atTheEnd(mesh);
    expect(off.length / 2).toBeGreaterThan(150);
    const looked = numbersRead(mesh, off);
    expect(looked.tables).toBeLessThan(READ_ON_A_STRAIGHT);
    expect(looked.vertices).toBeLessThan(numbersReadBefore(mesh, off).vertices * VERTICES_SHARE);
  });

  it('on the line, every pair of the rows that lie on one another', () => {
    // The control: these are the points that cost, and the count says so.
    const mesh = end();
    const { on } = atTheEnd(mesh);
    expect(on.length / 2).toBeGreaterThan(500);
    expect(numbersRead(mesh, on).tables).toBeGreaterThan(READ_ON_A_STRAIGHT * 20);
  });
});

describe('the ground’s own edge is found with another stretch’s ground on its line — #4863', () => {
  // A road due north, so the line its ground ends on is an edge of a box, and the third of its
  // rows furthest from there turned about to run back over that line, 100 m below. A third, so
  // that the first cut's nearer half is all the edge's own. Asked 5 mm outside the box.
  it.each(['first', 'last'] as const)('at the %s row', (end) => {
    const straight = groundOf(
      northRoute(3_000, () => 10),
      800,
    );
    const perRow = COLUMNS * 2 * 3;
    const third = Math.round(straight.rows / 3);
    const zOf = (row: number): number => straight.vertices[row * perRow + 2] as number;
    const edge = zOf(end === 'first' ? 0 : straight.rows - 1);
    const outward = Math.sign(edge - zOf(straight.rows >> 1));
    const [from, to] = end === 'first' ? [straight.rows - third, straight.rows] : [0, third];
    // The middle of the third that is turned goes on the edge.
    const middle = (zOf(from) + zOf(to - 1)) / 2;
    const mesh = reshaped(straight, (vertices) => {
      for (let at = from * perRow; at < to * perRow; at += 3) {
        vertices[at] = -(vertices[at] as number);
        vertices[at + 1] = (vertices[at + 1] as number) - 100;
        vertices[at + 2] = edge + middle - (vertices[at + 2] as number);
      }
    });
    const [read, whole] = [groundHeightReader(mesh), groundHeightReader(straight)];
    let asked = 0;
    for (const x of [-60, -45, -30, -15, 15, 30, 45, 60]) {
      const ground = whole(x, edge - outward * 0.5);
      expect(read(x, edge + outward * 5e-3), `${String(x)} m across`).toBeCloseTo(ground, 0);
      // The control: past the slack it is the other ground, well below.
      expect(read(x, edge + outward * 0.05)).toBeLessThan(ground - 50);
      asked += 1;
    }
    expect(asked).toBe(8);
  });
});
