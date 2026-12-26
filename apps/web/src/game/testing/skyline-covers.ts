// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * How much of each building's shape is drawn in a frame, off what the skyline
 * hands the GPU — #4643's rides, which ask it for every metre of a town.
 */

import { skylineArrived, skylineCover, skylineRise, type SkylineShapes } from '../skyline';

/** A building by where it stands, as the skyline's own vertices say it. */
export function skylinePlace(x: number, z: number): number {
  return Math.fround(x) * 1e6 + Math.fround(z);
}

/** The cover of each building drawn for an eye at `(x, z)`, by {@link skylinePlace}. */
export function skylineCovers(shapes: SkylineShapes, x: number, z: number): Map<number, number> {
  const covers = new Map<number, number>();
  const { place, seed, coming } = shapes;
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
      ) * skylineArrived(shapes.ridden - (coming[vertex * 3] as number)),
    );
  }
  return covers;
}

/** The ground each building drawn is drawn standing on, by {@link skylinePlace} — #4829. */
export function skylineStands(shapes: SkylineShapes): Map<number, number> {
  const stands = new Map<number, number>();
  const { place, coming } = shapes;
  for (let vertex = 0; vertex < shapes.vertices; vertex += 3) {
    const key = skylinePlace(place[vertex * 4] as number, place[vertex * 4 + 2] as number);
    const left = skylineRise(
      coming[vertex * 3 + 1] as number,
      shapes.ridden - (coming[vertex * 3 + 2] as number),
    );
    stands.set(key, (place[vertex * 4 + 1] as number) + left);
  }
  return stands;
}
