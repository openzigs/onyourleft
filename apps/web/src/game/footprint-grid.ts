// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **A corridor's mapped footprints in a grid, for a service road's
 * clearance** — moved here from `nearby-streets.ts` by #3089, so that a
 * junction's stub (`cross-streets.ts`) stops short of a house as a nearby
 * street's piece does, against the same footprints by the same test.
 *
 * ⚠️ A driveway ends AT the house, so a service road gives way to a building
 * where a street does not: it stops short of the wall, and the house is kept
 * (`nearby-streets.ts` header).
 *
 * Pure, and names no rendering library.
 */

import type { BuildingFeature } from '@onyourleft/map-features';

/** The grid's cell, in metres: **32**. */
const CELL_METRES = 32;

/** One cell's key: column and row packed, each offset to stay positive. */
function cellKey(column: number, row: number): number {
  return (column + 32_768) * 65_536 + (row + 32_768);
}

function squaredToSegment(
  x: number,
  z: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
): number {
  const dx = bx - ax;
  const dz = bz - az;
  const span = dx * dx + dz * dz;
  const t = span > 0 ? Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / span)) : 0;
  const ox = x - (ax + dx * t);
  const oz = z - (az + dz * t);
  return ox * ox + oz * oz;
}

/** Whether `(x, z)` is inside a ring of `x, z` pairs, by crossings. */
export function insideRing(ring: ArrayLike<number>, x: number, z: number): boolean {
  const n = Math.floor(ring.length / 2);
  let inside = false;
  for (let i = 0, j = n - 1; i < n; j = i, i += 1) {
    const xi = ring[i * 2] as number;
    const zi = ring[i * 2 + 1] as number;
    const xj = ring[j * 2] as number;
    const zj = ring[j * 2 + 1] as number;
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

/** The squared distance from `(x, z)` to a ring's nearest edge. */
function squaredToRing(ring: ArrayLike<number>, x: number, z: number): number {
  const n = Math.floor(ring.length / 2);
  let least = Number.POSITIVE_INFINITY;
  for (let i = 0, j = n - 1; i < n; j = i, i += 1) {
    least = Math.min(
      least,
      squaredToSegment(
        x,
        z,
        ring[j * 2] as number,
        ring[j * 2 + 1] as number,
        ring[i * 2] as number,
        ring[i * 2 + 1] as number,
      ),
    );
  }
  return least;
}

/** The footprints' outer rings in a grid. */
export class FootprintGrid {
  readonly #cells = new Map<number, number[]>();
  readonly #rings: readonly Float32Array[];

  constructor(buildings: readonly BuildingFeature[]) {
    this.#rings = buildings.map((building) => building.rings[0] ?? new Float32Array(0));
    for (const [index, ring] of this.#rings.entries()) {
      if (ring.length < 6) continue;
      let minX = Number.POSITIVE_INFINITY;
      let maxX = Number.NEGATIVE_INFINITY;
      let minZ = Number.POSITIVE_INFINITY;
      let maxZ = Number.NEGATIVE_INFINITY;
      for (let at = 0; at + 1 < ring.length; at += 2) {
        minX = Math.min(minX, ring[at] as number);
        maxX = Math.max(maxX, ring[at] as number);
        minZ = Math.min(minZ, ring[at + 1] as number);
        maxZ = Math.max(maxZ, ring[at + 1] as number);
      }
      if (![minX, maxX, minZ, maxZ].every(Number.isFinite)) continue;
      for (
        let column = Math.floor(minX / CELL_METRES);
        column <= Math.floor(maxX / CELL_METRES);
        column += 1
      ) {
        for (
          let row = Math.floor(minZ / CELL_METRES);
          row <= Math.floor(maxZ / CELL_METRES);
          row += 1
        ) {
          const key = cellKey(column, row);
          const cell = this.#cells.get(key);
          if (cell === undefined) this.#cells.set(key, [index]);
          else cell.push(index);
        }
      }
    }
  }

  /** Whether `(x, z)` is inside a footprint or within `clear` of one. */
  near(x: number, z: number, clear: number): boolean {
    const seen = new Set<number>();
    for (
      let column = Math.floor((x - clear) / CELL_METRES);
      column <= Math.floor((x + clear) / CELL_METRES);
      column += 1
    ) {
      for (
        let row = Math.floor((z - clear) / CELL_METRES);
        row <= Math.floor((z + clear) / CELL_METRES);
        row += 1
      ) {
        for (const index of this.#cells.get(cellKey(column, row)) ?? []) {
          if (seen.has(index)) continue;
          seen.add(index);
          const ring = this.#rings[index] as Float32Array;
          if (insideRing(ring, x, z) || squaredToRing(ring, x, z) < clear * clear) return true;
        }
      }
    }
    return false;
  }
}

/** Each corridor's footprints' grid, built once for its buildings. */
const grids = new WeakMap<readonly BuildingFeature[], FootprintGrid>();

/** The grid of `buildings`, built once for the array. */
export function footprintGridOf(buildings: readonly BuildingFeature[]): FootprintGrid {
  let grid = grids.get(buildings);
  if (grid === undefined) {
    grid = new FootprintGrid(buildings);
    grids.set(buildings, grid);
  }
  return grid;
}
