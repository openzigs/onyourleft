// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #4768: `landform.ts` §`groundTables` makes the four tables a reading of the
 * ground goes by once for each build of the ground, where every reading made
 * them again: a frame reads its one ground four to eight times.
 *
 * **Every reading must be the one it was, to the last bit.** A table that is
 * kept is the one that would have been made, so what is held here is when one
 * may be kept: for a ground whose lease is the last build's, and for no
 * other. The reading as it was is the same ground with its lease taken off,
 * whose tables are made at every reading as every ground's were.
 * `landform-rows.test.ts` holds the answers themselves to the reading before
 * #4709, and reads its grounds through the same three doors.
 *
 * What a reading costs is counted, not timed: the ground's vertices looked
 * up, through a `Proxy`. Making the tables looks up every vertex; a point
 * over no ground looks up none.
 */

import { describe, expect, it } from 'vitest';

import { NO_LAND_CLASS } from './land-class';
import {
  fannedPairs,
  groundHeightReader,
  groundHeightsUnder,
  standingOnGround,
  terrainCorridor,
  terrainMeshIsCurrent,
  TERRAIN_BANDS,
  type TerrainMesh,
} from './landform';
import { headedRoute } from './route-fixtures-testing';
import { scatterSeed } from './scatter';
import { corridorOrigin, roadCorridor } from './terrain';

/** A made-up road 20° east of north, over rolling ground: arithmetic, not a real place. */
const ROUTE = headedRoute(3_000, (along) => 10 + 8 * Math.sin(along / 90), 20);
const ORIGIN = corridorOrigin(ROUTE);

/** The frame's ground `odometer` metres along, as a frame is handed it: lent, with its build's lease. */
function built(odometer: number): TerrainMesh {
  return terrainCorridor(
    ROUTE,
    ORIGIN,
    roadCorridor(ROUTE, ORIGIN, odometer),
    scatterSeed(ROUTE),
    NO_LAND_CLASS,
  );
}

/** `mesh` as it was read before #4768: with no lease its tables are made at every reading. */
const eachTime = (mesh: TerrainMesh): TerrainMesh => ({ ...mesh, lease: undefined });

/** A point in the middle of every third quad of `mesh`, both sides: `x` then `z`, as `groundHeightsUnder` takes them. */
function over(mesh: TerrainMesh): number[] {
  const columns = TERRAIN_BANDS + 1;
  const { vertices, rows } = mesh;
  const points: number[] = [];
  for (let row = 0; row + 1 < rows; row += 3) {
    for (let side = 0; side < 2; side += 1) {
      for (let column = 0; column + 1 < columns; column += 3) {
        const a = ((row * 2 + side) * columns + column) * 3;
        const b = a + columns * 2 * 3;
        points.push(
          ((vertices[a] as number) +
            (vertices[a + 3] as number) +
            (vertices[b] as number) +
            (vertices[b + 3] as number)) /
            4,
          ((vertices[a + 2] as number) +
            (vertices[a + 5] as number) +
            (vertices[b + 2] as number) +
            (vertices[b + 5] as number)) /
            4,
        );
      }
    }
  }
  return points;
}

/** The ground's height under each of `points`, in storage of its own. */
const heights = (mesh: TerrainMesh, points: readonly number[]): Float64Array =>
  groundHeightsUnder(mesh, points, new Float64Array(points.length / 2));

/** How many of `read` are a height: the points that are over ground. */
const found = (read: Float64Array): number => read.filter((each) => !Number.isNaN(each)).length;

/** Whether two readings are the same to the last bit, a `NaN` being a `NaN`. */
function sameBits(a: Float64Array, b: Float64Array): boolean {
  return a.length === b.length && a.every((each, at) => Object.is(each, b[at]));
}

/** `mesh` with its vertices counting each one looked up, and the count so far. */
function watched(mesh: TerrainMesh): {
  readonly ground: TerrainMesh;
  readonly looked: () => number;
} {
  let looked = 0;
  const vertices = new Proxy(mesh.vertices, {
    get(numbers, key) {
      if (typeof key === 'string' && /^\d+$/.test(key)) looked += 1;
      return Reflect.get(numbers, key, numbers) as unknown;
    },
  });
  return { ground: { ...mesh, vertices }, looked: () => looked };
}

/** A point over no ground: a reading that has its tables looks up no vertex for it. */
const NOWHERE = [1e7, 1e7];

describe('a ground’s tables are made once a build — #4768', () => {
  it('whichever of the three readings is first, the ones after it make none', () => {
    const { ground, looked } = watched(built(1_000));
    const into = new Float64Array(1);
    groundHeightsUnder(ground, NOWHERE, into);
    const once = looked();
    // Making them looks up every vertex's place in plan, two numbers of its three.
    expect(once).toBeGreaterThanOrEqual((ground.vertices.length / 3) * 2);
    groundHeightsUnder(ground, NOWHERE, into);
    expect(standingOnGround([{ x: 1e7, y: 0, z: 1e7 }], ground)).toEqual([]);
    expect(groundHeightReader(ground)(1e7, 1e7)).toBeNaN();
    expect(looked()).toBe(once);

    // And from each of the other two doors first.
    const stood = watched(built(1_010));
    standingOnGround([{ x: 1e7, y: 0, z: 1e7 }], stood.ground);
    expect(stood.looked()).toBe(once);
    groundHeightsUnder(stood.ground, NOWHERE, into);
    expect(stood.looked()).toBe(once);
    const read = watched(built(1_020));
    groundHeightReader(read.ground);
    expect(read.looked()).toBe(once);
    standingOnGround([{ x: 1e7, y: 0, z: 1e7 }], read.ground);
    expect(read.looked()).toBe(once);
  });

  it('and every reading is the one it was, the first and the ones that find the tables made', () => {
    const mesh = built(1_000);
    const points = over(mesh);
    const was = heights(eachTime(mesh), points);
    // Nearly every point is over the ground it was taken from, so the comparison is of heights.
    expect(points.length / 2).toBeGreaterThan(300);
    expect(found(was)).toBeGreaterThan((points.length / 2) * 0.9);

    const first = heights(mesh, points);
    const second = heights(mesh, points);
    expect(sameBits(first, was)).toBe(true);
    expect(sameBits(second, was)).toBe(true);
    const reader = groundHeightReader(mesh);
    const one = Float64Array.from(was, (_unused, at) =>
      reader(points[at * 2] as number, points[at * 2 + 1] as number),
    );
    expect(sameBits(one, was)).toBe(true);
    const items = Array.from(was, (_unused, at) => ({
      x: points[at * 2] as number,
      y: 0,
      z: points[at * 2 + 1] as number,
    }));
    expect(standingOnGround(items, mesh).map((item) => item.y)).toEqual(
      [...was].filter((each) => !Number.isNaN(each)),
    );
  });
});

describe('and for no ground but the last build’s — #4768', () => {
  it('the next build’s ground has tables of its own, though it is in the same storage', () => {
    const before = built(1_000);
    heights(before, over(before));
    const next = built(1_600);
    // The same lent vertices, written again 600 m further on.
    expect(next.vertices).toBe(before.vertices);
    expect(next).not.toBe(before);
    const points = over(next);
    const read = heights(next, points);
    expect(found(read)).toBeGreaterThan((points.length / 2) * 0.9);
    expect(sameBits(read, heights(eachTime(next), points))).toBe(true);
  });

  it('a ground held across another build is read as the newer build’s, as it was', () => {
    const held = built(1_000);
    heights(held, over(held));
    const next = built(1_600);
    expect(terrainMeshIsCurrent(held)).toBe(false);
    // Nothing has read `next`: the tables last made are `held`'s, of the ground 600 m back.
    const points = over(next);
    const read = heights(held, points);
    expect(found(read)).toBeGreaterThan((points.length / 2) * 0.9);
    expect(sameBits(read, heights(eachTime(held), points))).toBe(true);
    // And they are made at each reading of it: it is not the last build's.
    const stale = watched(held);
    groundHeightsUnder(stale.ground, NOWHERE, new Float64Array(1));
    const once = stale.looked();
    groundHeightsUnder(stale.ground, NOWHERE, new Float64Array(1));
    expect(once).toBeGreaterThan(0);
    expect(stale.looked()).toBe(once * 2);
  });

  it('a mesh with no lease is somebody’s own: written between two readings, it is read as written', () => {
    const lent = built(1_000);
    const own: TerrainMesh = {
      ...lent,
      lease: undefined,
      vertices: Float32Array.from(lent.vertices),
    };
    const points = over(own);
    expect(found(heights(own, points))).toBeGreaterThan((points.length / 2) * 0.9);
    // The whole ground moved 5 km east, in place: further than it is wide.
    for (let at = 0; at < own.vertices.length; at += 3) {
      own.vertices[at] = (own.vertices[at] as number) + 5_000;
    }
    const moved = over(own);
    const read = heights(own, moved);
    expect(found(read)).toBeGreaterThan((moved.length / 2) * 0.9);
    expect(sameBits(read, heights({ ...own }, moved))).toBe(true);
    // Where it was, there is none now.
    expect(found(heights(own, points))).toBe(0);
  });

  it('a copy that still carries the build’s lease is another ground, with vertices of its own', () => {
    const lent = built(1_000);
    heights(lent, over(lent));
    // As `landform-rows.test.ts` §`groundOf` copies one: the lease comes with the rest.
    const copy: TerrainMesh = { ...lent, vertices: Float32Array.from(lent.vertices) };
    expect(copy.lease).toBe(lent.lease);
    for (let at = 0; at < copy.vertices.length; at += 3) {
      copy.vertices[at] = (copy.vertices[at] as number) + 5_000;
    }
    const points = over(copy);
    const read = heights(copy, points);
    expect(found(read)).toBeGreaterThan((points.length / 2) * 0.9);
    expect(sameBits(read, heights(eachTime(copy), points))).toBe(true);
    // And the lent ground is read as itself after it.
    const back = over(lent);
    expect(sameBits(heights(lent, back), heights(eachTime(lent), back))).toBe(true);
  });

  it('nor once a table has been made for another ground by anybody', () => {
    const lent = built(1_000);
    const { ground, looked } = watched(lent);
    const into = new Float64Array(1);
    groundHeightsUnder(ground, NOWHERE, into);
    const once = looked();
    groundHeightsUnder(ground, NOWHERE, into);
    expect(looked()).toBe(once);
    // `fannedPairs` is asked from outside this module (`landform-passes.test.ts`), and its
    // table is lent: here for a ground of two rows, which leaves a table of two.
    expect(fannedPairs({ ...lent, rows: 2 })).toHaveLength(2);
    expect(terrainMeshIsCurrent(ground)).toBe(true);
    groundHeightsUnder(ground, NOWHERE, into);
    expect(looked()).toBe(once * 2);
  });
});
