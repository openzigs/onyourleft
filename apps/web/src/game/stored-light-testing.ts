// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **Stored light made up for a test** — #4641. Test support, never shipped
 * (the `-testing.ts` suffix). Of no place: every square is made here.
 */

import { gzipSync } from 'node:zlib';

import type { FootprintPlan } from './footprint-buildings';
import {
  encodeStoredBlock,
  LIGHT_FLOOR_SIDE,
  LIGHT_PLANE_NAMES,
  LIGHT_PLANES,
  StoredBlock,
  type StoredPlaneName,
  type StoredSquare,
} from './light-file';
import type { StoredIndex } from './light-file';

/**
 * A square whose planes are each one level throughout, 0 unless `levels` says;
 * its ground at `floor` steps, and `buildings` the mark of the ones that shade it.
 */
export function storedSquare(
  ix: number,
  iz: number,
  levels: Partial<Record<StoredPlaneName, number>> = {},
  floor = 0,
  buildings = 0,
): StoredSquare {
  const planes = {} as Record<StoredPlaneName, Uint8Array>;
  for (const name of LIGHT_PLANE_NAMES) {
    planes[name] = new Uint8Array(LIGHT_PLANES[name].side ** 2).fill(levels[name] ?? 0);
  }
  return { ix, iz, buildings, planes, floor: new Int16Array(LIGHT_FLOOR_SIDE ** 2).fill(floor) };
}

/**
 * A building of a ride's plan, square and flat, `tall` metres high and `wide`
 * across, its middle at `(x, z)`: what `mapped-buildings.ts` indexes of one and
 * what `light-witness.ts` marks it by, and none of what it is drawn from.
 */
export function standingPlan(x: number, z: number, tall = 10, wide = 10): FootprintPlan {
  const half = wide / 2;
  const plan: Partial<FootprintPlan> = {
    centroid: { x, z },
    footprint: Float32Array.of(
      ...[x - half, z - half],
      ...[x + half, z - half],
      ...[x + half, z + half],
      ...[x - half, z + half],
    ),
    driveway: new Float32Array(0),
    apron: new Float32Array(0),
    base: 100,
    ground: 100,
    eaves: 100 + tall,
  };
  return plan as FootprintPlan;
}

/** A block let out of its own bytes, as a ride gets one. */
export function storedBlock(bx: number, bz: number, squares: readonly StoredSquare[]): StoredBlock {
  const block = StoredBlock.of(encodeStoredBlock(bx, bz, squares));
  if (block === undefined) throw new Error('storedBlock: not a block');
  return block;
}

/** A block's file, squeezed. */
export function storedFile(
  bx: number,
  bz: number,
  squares: readonly StoredSquare[],
): Uint8Array<ArrayBuffer> {
  return new Uint8Array(gzipSync(encodeStoredBlock(bx, bz, squares)));
}

/** The sun the made-up light is worked out for. */
export const STORED_SUN = { x: 0.6, y: 0.8, z: 0 } as const;

/** An index of `blocks`, by place. */
export function storedIndex(...blocks: readonly (readonly [number, number])[]): StoredIndex {
  return {
    route: 'somewhere',
    trees: 'leaf',
    sun: STORED_SUN,
    blocks: blocks.map(([bx, bz]) => ({ bx, bz, bytes: 1, digest: '0123456789ab' })),
  };
}
