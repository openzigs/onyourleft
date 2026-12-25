// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **What a route's stored light says stood there when it was worked out** —
 * #4845, ADR 0118: enough for a ride to notice that something else stands
 * there now, and no more than that. Pure: no `three`, no fetch and no clock.
 * `tools/light/pack.ts` writes both marks and `stored-light.ts` reads them,
 * by the functions here, so that one scene has one mark.
 *
 * ## Two marks, because a ride knows two kinds of thing
 *
 * - **What a frame places as it goes**, plants and the houses of a lot or a
 *   village: {@link standingMark}, a number in the two metre cell each stands
 *   in. A ride only knows those near it, so they are compared near it.
 * - **The buildings of the map**, which are all planned before the ride
 *   begins: {@link buildingsMark}, one number a SQUARE, of every building near
 *   and tall enough to shade it. ⚠️ Read off the plan and never off what a
 *   frame draws: a building that is not drawn yet, or is drawn in its far
 *   form, is the same building, and has the same mark.
 *
 * Neither says where a mapped building is. A square's number is the sum of
 * its buildings' sixteen-bit hashes: the same for the same buildings, and
 * nothing that an outline, a height or a count can be read back from.
 *
 * ⚠️ Walls, hedges, fences and signposts are in neither. They stand at most
 * waist high, and their shade does not leave their foot.
 */

import { isBuiltKind } from './buildings';
import { LIGHT_SQUARE_METRES } from './light-file';
import type { MappedBuildings } from './mapped-buildings';
import type { ScatterItem } from './scatter';
import { mixInto } from './seeded';

/** The mark of a plant: that one stood there, and not which. */
export const PLANT_MARK = 1;

/** The first mark that is a house's: {@link standingMark} is this or more. */
export const FIRST_HOUSE_MARK = 2;

/** How many marks a house may have: the rest of a byte. */
const HOUSE_MARKS = 0x100 - FIRST_HOUSE_MARK;

/**
 * How finely a building's outline and height are read, metres: each to the
 * NEAREST of these. So a change of less may go unseen, and leave its shade a
 * step out; and beside a rounding edge a centimetre is another mark, and the
 * device's light for nothing.
 */
const MARK_STEP_METRES = 0.5;

/**
 * The mark of a house a frame places — which it is, how big and which way it
 * faces — or `undefined` for anything that is not a building. Of the ITEM, so
 * that a house is one mark whether its model or its kind is drawn.
 */
export function standingMark(item: ScatterItem): number | undefined {
  if (!isBuiltKind(item.kind)) return undefined;
  let hash = mixInto(0, item.house ?? -1);
  for (const letter of item.kind) hash = mixInto(hash, letter.charCodeAt(0));
  hash = mixInto(hash, item.variant);
  hash = mixInto(hash, Math.round(item.scale * 100));
  // Which way it faces, to about a degree, and a whole turn is none.
  hash = mixInto(hash, Math.round(Math.cos(item.rotation) * 50));
  hash = mixInto(hash, Math.round(Math.sin(item.rotation) * 50));
  return FIRST_HOUSE_MARK + (hash % HOUSE_MARKS);
}

/**
 * The mark of the mapped buildings that shade the square `(ix, iz)`, 0 to
 * 65 535 and 0 for none: those no further from it than their own shadow is
 * long under `sun`, whichever way the shadow falls, since a wall also hides
 * the sky.
 *
 * One pass over the plans, a distance each; only a building that counts is
 * read further. Allocates nothing.
 */
export function buildingsMark(
  { plans, radii }: Pick<MappedBuildings, 'plans' | 'radii'>,
  sun: { readonly x: number; readonly y: number; readonly z: number },
  ix: number,
  iz: number,
): number {
  const thrown = Math.hypot(sun.x, sun.z) / sun.y;
  const [left, near] = [ix * LIGHT_SQUARE_METRES, iz * LIGHT_SQUARE_METRES];
  let mark = 0;
  for (let at = 0; at < plans.length; at += 1) {
    const { centroid, footprint, base, ground, eaves } = plans[at] as (typeof plans)[number];
    const reach = (radii[at] as number) + (eaves - ground) * thrown;
    const across = Math.max(left - centroid.x, 0, centroid.x - left - LIGHT_SQUARE_METRES);
    const along = Math.max(near - centroid.z, 0, centroid.z - near - LIGHT_SQUARE_METRES);
    if (across * across + along * along > reach * reach) continue;
    // Its corners added up, so that a ring begun at another corner is the same ring.
    let corners = 0;
    for (let corner = 0; corner + 1 < footprint.length; corner += 2) {
      corners += mixInto(
        steps(footprint[corner] as number),
        steps(footprint[corner + 1] as number),
      );
    }
    mark += mixInto(mixInto(corners, steps(eaves - ground)), steps(base - ground)) & 0xffff;
  }
  return mark & 0xffff;
}

const steps = (metres: number): number => Math.round(metres / MARK_STEP_METRES);
