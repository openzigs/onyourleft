// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What divides one field from the next, by where in the world it is — #5242.
 *
 * `settlements.ts` bounds the fields with hedges low down and dry stone walls
 * higher up or on a slope: the English countryside, drawn on every road in the
 * world. In North America it is wrong nearly everywhere, and this says what
 * stands there instead.
 *
 * ## The rule, and where it comes from
 *
 * *Statistics of Fences in the United States*, Report of the Commissioner of
 * Agriculture for the Year 1871 (Washington, 1872), pages 497 to 505, which
 * asked 846 counties what their fields were bounded by:
 *
 * 1. **Stone walls are New England's**, and the Hudson valley's and the
 *    Catskills': a fifth of the fences in Maine, a quarter in Vermont, a third
 *    in Connecticut, nearly half in Massachusetts, most in Rhode Island, and
 *    half or more in the six counties of New York it names there.
 *    {@link STONE_WALL_SHARE} is the third.
 * 2. **Everywhere else they are wood**: nineteen in twenty are rails in
 *    Tennessee and Georgia, and California's are boards, posts and rails, and
 *    brush, with no stone named. The app's field fence, of posts and rails, is
 *    the nearest it has.
 * 3. **Hedges are rare**, but for Osage orange on the prairie, which has since
 *    nearly all given way to wire. None is planted here.
 * 4. **Ground nobody farms has no fields to divide.** A road steeper than
 *    `settlements.ts` §`WALL_GRADE_PERCENT` is a mountain road through forest
 *    or open range, and so is one that climbs 3 % over a kilometre, and high
 *    ground in New England
 *    ({@link NEW_ENGLAND_FARMS_TOP_METRES}). Both of these are **this
 *    repository's own**, for pictures to settle.
 *
 * ⚠️ **What the map marks wins.** Ground mapped as farmland is bounded
 * whatever rule 4 says, and a mapped garden's hedge (`chain-link.ts`
 * §`CLIPPED_HEDGE_KINDS`) is not asked about here.
 *
 * ⚠️ **Outside North America nothing is changed**, which is not to say that
 * it is right: wire divides the fields of Australia too. This source does not
 * say so, and no built-in route is there.
 *
 * Pure: no `three`, no clock, no network, and nothing allocated.
 */

/** What a field's boundary is made of. */
export type FieldDivider = 'wall' | 'hedge' | 'fence';

/** From the Arctic to the Mexican plateau, and from the Aleutians to Newfoundland. */
const NORTH_AMERICA = { south: 15, north: 75, west: -170, east: -52 } as const;

/**
 * Rule 1's country, as boxes of south, north, west and east: the Catskills and
 * the Hudson valley to Cape Cod, Vermont to the coast of Maine, and the north
 * of Maine.
 */
const STONE_WALL_COUNTRY = [
  [41, 42.7, -75.5, -69.9],
  [42.7, 45.05, -73.45, -66.9],
  [45.05, 47.5, -71, -66.9],
] as const;

/** The share of the fields in {@link STONE_WALL_COUNTRY} that are walled: **a third**. @see the header's rule 1 */
export const STONE_WALL_SHARE = 1 / 3;

/** How high New England was farmed, in metres: **300**, and forest above. @see the header's rule 4 */
export const NEW_ENGLAND_FARMS_TOP_METRES = 300;

/** Whether `settlements.ts`'s own hedges and walls are not what stands at a place. */
export function inNorthAmerica(latitude: number, longitude: number): boolean {
  const { south, north, west, east } = NORTH_AMERICA;
  return latitude > south && latitude < north && longitude > west && longitude < east;
}

/**
 * What bounds a North American field that is mapped as one, `chance` being the
 * field's own number from 0 to 1.
 */
export function americanDivider(
  latitude: number,
  longitude: number,
  chance: number,
): 'wall' | 'fence' {
  if (chance >= STONE_WALL_SHARE) return 'fence';
  for (const [south, north, west, east] of STONE_WALL_COUNTRY) {
    if (latitude > south && latitude < north && longitude > west && longitude < east) return 'wall';
  }
  return 'fence';
}

/**
 * Whether there are fields beside a North American road where no map says so:
 * not on a mountain road, and not on New England's high ground.
 *
 * @see the header's rule 4
 */
export function americanFields(
  latitude: number,
  longitude: number,
  altitude: number,
  mountainRoad: boolean,
): boolean {
  if (mountainRoad) return false;
  return (
    altitude <= NEW_ENGLAND_FARMS_TOP_METRES || americanDivider(latitude, longitude, 0) === 'fence'
  );
}
