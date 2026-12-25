// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * How much of each building's shape is drawn in a frame, off what the skyline
 * hands the GPU — #4643's rides, which ask it for every metre of a town.
 */

import { skylineCover, type SkylineShapes } from '../skyline';

/** A building by where it stands, as the skyline's own vertices say it. */
export function skylinePlace(x: number, z: number): number {
  return Math.fround(x) * 1e6 + Math.fround(z);
}

/** The cover of each building drawn for an eye at `(x, z)`, by {@link skylinePlace}. */
export function skylineCovers(shapes: SkylineShapes, x: number, z: number): Map<number, number> {
  const covers = new Map<number, number>();
  const { place, seed } = shapes;
  let last = Number.NaN;
  // Once a building: its triangles are written one after another.
  for (let vertex = 0; vertex < shapes.vertices; vertex += 3) {
    const px = place[vertex * 4] as number;
    const pz = place[vertex * 4 + 2] as number;
    const key = skylinePlace(px, pz);
    if (key === last) continue;
    last = key;
    const tallness = place[vertex * 4 + 3] as number;
    covers.set(
      key,
      skylineCover(
        Math.hypot(px - x, pz - z),
        Math.abs(tallness),
        shapes.reach,
        shapes.furthest,
        tallness < 0,
        shapes.ridden - (seed[vertex * 2 + 1] as number),
      ),
    );
  }
  return covers;
}
