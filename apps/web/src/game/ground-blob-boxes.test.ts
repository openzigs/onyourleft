// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The whole-mesh search of `ground-blob.ts` §`sheetUnder` skips the rows a
 * point cannot be over — #4638.
 *
 * Two things are held, because the change is meant to move no blob:
 *
 * 1. **The saving.** A caster with no ground under it anywhere used to read
 *    every triangle of the frame's ground, twice, every frame, and find
 *    nothing. The vertices are read through a counting proxy here, so the
 *    test fails if those rows are read again.
 * 2. **The answer.** A point whose ground is far from the rows nearest it —
 *    the case the whole search exists for — is still found, at its own
 *    height, on one mesh after another.
 */

import { describe, expect, it } from 'vitest';

import {
  groundUnderBlob,
  rowBoxes,
  type BlobCaster,
  type GroundBlob,
  type GroundPoint,
} from './ground-blob';
import { NO_LAND_CLASS } from './land-class';
import { TERRAIN_COLUMN_OFFSETS, terrainCorridor, type TerrainMesh } from './landform';
import { hairpinRoute, hillRoute } from './route-fixtures-testing';
import { scatterSeed } from './scatter';
import { corridorOrigin, roadCorridor, type CorridorPoint } from './terrain';

const COLUMNS = TERRAIN_COLUMN_OFFSETS.length;

function groundOn(
  profile: ReturnType<typeof hillRoute>,
  along: number,
): { mesh: TerrainMesh; centre: readonly CorridorPoint[] } {
  const origin = corridorOrigin(profile);
  const corridor = roadCorridor(profile, origin, along);
  const mesh = terrainCorridor(profile, origin, corridor, scatterSeed(profile), NO_LAND_CLASS);
  return { mesh, centre: corridor.centre };
}

function casterAt(x: number, z: number, y: number): BlobCaster {
  return {
    x,
    y,
    z,
    yaw: 0,
    round: true,
    halfAlong: 3,
    halfAcross: 3,
    centreAlong: 0,
    height: 9,
    strength: 1,
  };
}

const blobAt = (x: number, z: number): GroundBlob => ({
  x,
  z,
  yaw: 0,
  halfAlong: 3,
  halfAcross: 3,
});
const ground = (): GroundPoint => ({ y: 0, nx: 0, ny: 1, nz: 0 });

/** `mesh` as a new object whose vertex reads are counted. */
function counted(mesh: TerrainMesh): { mesh: TerrainMesh; reads: () => number } {
  let reads = 0;
  const vertices = new Proxy(mesh.vertices, {
    get(target, key) {
      if (typeof key === 'string' && /^\d+$/.test(key)) reads += 1;
      const value: unknown = Reflect.get(target, key, target);
      return typeof value === 'function'
        ? (value as (...args: unknown[]) => unknown).bind(target)
        : value;
    },
  });
  return { mesh: { ...mesh, vertices }, reads: () => reads };
}

describe('a blob with no ground under it does not search the whole frame for some — #4638', () => {
  it('reads a fraction of the ground’s triangles for casters beyond its last column', () => {
    const { mesh, centre } = groundOn(hillRoute(), 900);
    const probe = counted(mesh);
    // Past the landform's outermost column, where a mapped building or a park
    // tree stands and no ground is drawn.
    const beyond = (TERRAIN_COLUMN_OFFSETS[COLUMNS - 1] as number) + 60;
    let asked = 0;
    for (let row = 10; row + 10 < centre.length; row += 5) {
      const point = centre[row] as CorridorPoint;
      const next = centre[row + 1] as CorridorPoint;
      const length = Math.hypot(next.x - point.x, next.z - point.z);
      const x = point.x - ((next.z - point.z) / length) * beyond;
      const z = point.z + ((next.x - point.x) / length) * beyond;
      // Non-vacuity: there is no ground there, so both searches go the whole way.
      expect(groundUnderBlob(probe.mesh, centre, blobAt(x, z), casterAt(x, z, 0), ground())).toBe(
        false,
      );
      asked += 1;
    }
    expect(asked).toBeGreaterThanOrEqual(15);
    // One search of every triangle: two a quad, nine numbers a triangle.
    const wholeSearch = (mesh.rows - 1) * 2 * (COLUMNS - 1) * 2 * 9;
    // Before #4638 each caster made two of them. A quarter of that leaves room
    // for the rows near each point and the boxes a point is inside.
    expect(probe.reads()).toBeLessThan((asked * 2 * wholeSearch) / 4);
    expect(probe.reads()).toBeGreaterThan(0);
  });

  it('still finds ground that is far from the rows nearest a point, on one mesh after another', () => {
    let judged = 0;
    // ⚠️ Built one at a time: a mesh's storage is lent (`landform.ts`), so
    // the next one built overwrites it.
    for (const build of [
      () => groundOn(hillRoute(), 200),
      () => groundOn(hairpinRoute(10), 400 + (Math.PI * 10) / 2),
      () => groundOn(hillRoute(), 900),
    ]) {
      const { mesh, centre } = build();
      // The cross-sections in the wrong order: the rows "near" a point are
      // then the wrong end of the mesh, as on the inside of a hairpin, and
      // only the whole search can find its triangle.
      const reversed = [...centre].reverse();
      const perRow = COLUMNS * 2;
      const { vertices, rows } = mesh;
      for (let row = 0; row + 1 < rows; row += 3) {
        for (let side = 0; side < 2; side += 1) {
          for (let column = 1; column + 1 < COLUMNS; column += 2) {
            const a = (row * perRow + side * COLUMNS + column) * 3;
            const b = a + 3;
            const c = a + perRow * 3;
            const x =
              ((vertices[a] as number) + (vertices[b] as number) + (vertices[c] as number)) / 3;
            const y =
              ((vertices[a + 1] as number) +
                (vertices[b + 1] as number) +
                (vertices[c + 1] as number)) /
              3;
            const z =
              ((vertices[a + 2] as number) +
                (vertices[b + 2] as number) +
                (vertices[c + 2] as number)) /
              3;
            const area =
              ((vertices[b] as number) - (vertices[a] as number)) *
                ((vertices[c + 2] as number) - (vertices[a + 2] as number)) -
              ((vertices[c] as number) - (vertices[a] as number)) *
                ((vertices[b + 2] as number) - (vertices[a + 2] as number));
            // A folded row's triangle covers nothing.
            if (!(Math.abs(area) > 1e-3) || !Number.isFinite(y)) continue;
            let nearest = 0;
            let best = Number.POSITIVE_INFINITY;
            reversed.forEach((point, index) => {
              const distance = (point.x - x) ** 2 + (point.z - z) ** 2;
              if (distance < best) {
                best = distance;
                nearest = index;
              }
            });
            // Only a triangle the near rows cannot hold is a test of the whole search.
            if (Math.abs(nearest - row) < 12) continue;
            const into = ground();
            expect(groundUnderBlob(mesh, reversed, blobAt(x, z), casterAt(x, z, y), into)).toBe(
              true,
            );
            // The sheet at the height sought: this triangle, or one level with it.
            expect(Math.abs(into.y - y)).toBeLessThan(0.06);
            judged += 1;
          }
        }
      }
    }
    expect(judged).toBeGreaterThan(300);
  });

  it('measures each mesh into the one array, so a frame’s new mesh allocates nothing', () => {
    // Measured before the next mesh is built: a mesh's storage is lent.
    const first = groundOn(hillRoute(), 200).mesh;
    const boxes = rowBoxes(first);
    const before = Array.from(boxes);
    const second = groundOn(hillRoute(), 900).mesh;
    expect(second.rows).toBe(first.rows);
    expect(rowBoxes(second)).toBe(boxes);
    // Non-vacuity: the second mesh was measured, and it lies somewhere else.
    expect(Array.from(boxes)).not.toEqual(before);
  });
});
