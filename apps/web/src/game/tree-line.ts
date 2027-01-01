// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The height the trees stop at, by how far north a place is and how far the
 * sea is — #5214.
 *
 * `world.ts` §`treeLineMetres` is one straight line by latitude, from 3 900 m
 * at the equator to the sea at 70°. Near a cool sea it is close. Inland it is
 * far too low: 1 690 m in the Front Range of Colorado, where trees grow to
 * 3 500, so a climb through forest was drawn as open rock. This is the line
 * trees are planted by instead.
 *
 * ## The rule, and where it comes from
 *
 * 1. **By latitude**, the mean of many places (C. Körner, *A re-assessment of
 *    high elevation treeline positions and their explanation*, Oecologia 115,
 *    1998; Wikipedia, "Tree line"): 75 m higher for each degree from 70° N to
 *    50° N, 130 m from 50° N to 30° N, and 3 500 to 4 000 m from there to
 *    20° S.
 * 2. **By the distance to the nearest coast**: 554 m higher for each ten times
 *    as far (Kienle et al., *Mass elevation effect and continentality have a
 *    stronger impact on global treelines than spatial isolation*, Global
 *    Ecology and Biogeography 32, 2023, fig. 3c; 628 places). They give the
 *    slope of what latitude leaves over, and not where it crosses nought:
 *    {@link MEAN_COAST_KILOMETRES} is **this repository's own**, set so that
 *    the published lines `tree-line.test.ts` lists come out within 200 m.
 * 3. **In the east of North America**, a line of its own: 1 480 m at 44° and
 *    550 m at 55° (C. V. Cogbill and P. S. White, *The latitude-elevation
 *    relationship for spruce-fir forest and treeline along the Appalachian
 *    mountain chain*, Vegetatio 94, 1991). Small mountains beside a cold
 *    current: the first two put it 600 m too high there. It gives way to them
 *    over a few degrees at its edges, which are on the Plains, the Gulf coast
 *    and the tundra, where no mountain stands.
 * 4. **South of 20° S, and on an island far out at sea, the old line**
 *    (`world.ts` §`treeLineMetres`), eased into over {@link SOUTHERN_EASE}. The
 *    sources above are the north's: in the south the sea is near everywhere
 *    and trees stop far lower, and no continent's height warms an island. On
 *    the ten places south of 20° S in Wikipedia's table the old line is 267 m
 *    out on average and the northern one 1 157.
 *
 * ## ⚠️ What still goes by the other line
 *
 * The bare ground's colour and the snow (`world.ts`), and where there are
 * houses and walls (`settlements.ts`). None of them is about where trees stop,
 * each was set by eye against the old number, and #5026's snow is right by it:
 * snow begins far under the trees' own line for most of a winter.
 *
 * Pure: no clock and no network. The coast is a few hundred rounded
 * points in this file.
 */

import { treeLineMetres } from './world';

/** A place on the ground, in degrees. */
export interface TreeLinePlace {
  readonly latitude: number;
  readonly longitude: number;
}

/** The highest the line is anywhere: the top of Körner's band for the tropics. */
export const TREE_LINE_MOST_METRES = 4000;

/** How much higher it is for each ten times as far from the coast. @see the header's rule 2 */
const METRES_A_TENFOLD = 554;

/** The distance at which the latitude's mean holds: **100 km**. @see the header's rule 2 */
const MEAN_COAST_KILOMETRES = 100;

/** The least a place is taken to be from the sea: **50 km**, which is what {@link COASTS} can tell. */
const LEAST_COAST_KILOMETRES = 50;

/** Over how many degrees short of 70° rule 2 fades out, so that no trees are left at 70°. This repository's own. */
const POLAR_FADE_DEGREES = 10;

/** Rule 3's country: from the Gulf coast north, and from the Plains, which reach no tree line, east. */
const EASTERN_AMERICA = { south: 30, north: 62, west: -95, east: -50 } as const;

/** Over how many degrees beyond its south, north and west edges rule 3 gives way to the first two. */
const EASTERN_EASE_DEGREES = 6;

/** The degrees south over which rule 4 takes over: the published line is level to the first. */
const SOUTHERN_EASE = [20, 25] as const;

/**
 * The height trees stop at, in metres above the sea, at `latitude` degrees
 * either side of the equator, on a route from `place`. Never under 0.
 *
 * ⚠️ The distance to the sea is the ROUTE'S, off its first place, and not each
 * tree's: so the ground and the trees on it read one line, whichever of them
 * asks, and a ride asks for it once.
 */
export function treesStopMetres(latitude: number, place: TreeLinePlace): number {
  const old = treeLineMetres(latitude);
  const away = coastKilometres(place);
  if (asked.island) return old;
  const mean = Math.min(70 - latitude, 20) * 75 + Math.max(0, Math.min(50 - latitude, 20)) * 130;
  const inland =
    METRES_A_TENFOLD * Math.log10(Math.max(LEAST_COAST_KILOMETRES, away) / MEAN_COAST_KILOMETRES);
  const fade = eased((70 - latitude) / POLAR_FADE_DEGREES);
  const world = Math.min(TREE_LINE_MOST_METRES, Math.max(0, mean + inland * fade));
  const southern = eased(
    (-place.latitude - SOUTHERN_EASE[0]) / (SOUTHERN_EASE[1] - SOUTHERN_EASE[0]),
  );
  const line = world + (old - world) * southern;
  const eastern = Math.max(0, 1480 - ((1480 - 550) / (55 - 44)) * (latitude - 44));
  return line + (eastern - line) * inEasternAmerica(place);
}

/** How far into rule 3's country a place is: 1 in it, 0 out of it, and between the two at its edges. */
function inEasternAmerica({ latitude, longitude }: TreeLinePlace): number {
  const { south, north, west, east } = EASTERN_AMERICA;
  if (longitude > east) return 0;
  const over = Math.max(0, south - latitude, latitude - north, west - longitude);
  return eased(1 - over / EASTERN_EASE_DEGREES);
}

/** `share`, no less than 0 and no more than 1. */
function eased(share: number): number {
  return Math.min(1, Math.max(0, share));
}

const KILOMETRES_A_DEGREE = 111.2;

/** The last place asked for, and its answer: a ride asks for one. */
let asked: TreeLinePlace & { readonly away: number; readonly island: boolean } = {
  latitude: Number.NaN,
  longitude: Number.NaN,
  away: 0,
  island: false,
};

/** How far the nearest coast is, of {@link COASTS} and {@link ISLANDS}, in kilometres. */
export function coastKilometres({ latitude, longitude }: TreeLinePlace): number {
  if (asked.latitude === latitude && asked.longitude === longitude) return asked.away;
  const shore = nearestOf(COASTS, { latitude, longitude });
  const island = nearestOf(ISLANDS, { latitude, longitude });
  const away = Math.min(shore, island) * KILOMETRES_A_DEGREE;
  asked = { latitude, longitude, away, island: island < shore };
  return away;
}

/** How far the nearest of `coasts` is, in degrees of latitude. */
function nearestOf(
  coasts: readonly (readonly number[])[],
  { latitude, longitude }: TreeLinePlace,
): number {
  const narrow = Math.cos((latitude * Math.PI) / 180);
  let least = Infinity;
  for (const coast of coasts) {
    for (let at = 0; at < coast.length; at += 2) {
      // Each leg of the line on a flat map about the place; a point alone is a leg to itself.
      const next = at + 2 < coast.length ? at + 2 : at;
      const ax = eastOf(longitude, coast[at] as number) * narrow;
      const ay = (coast[at + 1] as number) - latitude;
      const dx = eastOf(coast[at] as number, coast[next] as number) * narrow;
      const dy = (coast[next + 1] as number) - latitude - ay;
      const length = dx * dx + dy * dy;
      const share = length > 0 ? Math.min(1, Math.max(0, -(ax * dx + ay * dy) / length)) : 0;
      least = Math.min(least, Math.hypot(ax + dx * share, ay + dy * share));
    }
  }
  return least;
}

/** How many degrees `to` is east of `from`, the short way round. */
function eastOf(from: number, to: number): number {
  return ((((to - from + 180) % 360) + 360) % 360) - 180;
}

/**
 * The world's coasts, longitude then latitude, in order along each: this
 * project's own, written by hand to about half a degree, and straight across
 * every sound, inlet and lake. It is for telling a place beside the sea from
 * one 200 km or 1 500 km inland, and for nothing else.
 * `tree-line.test.ts` holds it to the published distances of the continents'
 * furthest places from the sea.
 */
// prettier-ignore
const COASTS: readonly (readonly number[])[] = [
  // North America's west, from the Bering Strait to Panama, with the Gulf of California.
  [-168,65.5, -166,61.5, -162,59, -158,58, -163,55, -154,57, -150,59.5, -145,60, -139,59.5, -134,56, -131,54, -128,51, -124.7,48.4, -124,46, -124.4,43, -124.2,40.3, -122.5,37.5, -120.7,34.5, -118.4,33.8, -117.2,32.5, -115.8,30, -114.5,28, -112,25.5, -110,23, -109.5,24, -111.5,27, -114.7,31.5, -112.5,30.5, -109.5,26, -106.5,23.2, -105.5,20.5, -102,18, -96,15.7, -92,14.5, -87.5,13, -85.5,10, -83,8.3, -80.5,7.5, -78,7.5, -77.5,4],
  // South America, round from there to the Caribbean.
  [-77.5,4, -80,1, -81,-5, -78,-10, -76,-14, -70.5,-18.3, -70.4,-24, -71.6,-33, -73.5,-38, -74.5,-46, -74.5,-52, -68,-55.5, -65,-54.8, -69,-51, -65.8,-47, -65,-42, -62,-39, -57.5,-38, -57,-36, -53.5,-34, -48.7,-28, -46,-24, -41,-22.5, -39,-17, -38,-12.5, -35,-8, -35.3,-5.2, -40,-2.8, -44,-2.5, -48,-0.5, -51,3, -57,6, -61,9, -64,10.5, -71.5,12, -75.5,10.7, -77,8.5],
  // Central America's east, the Gulf, the Atlantic, Hudson Bay and the Arctic.
  [-77,8.5, -81,9, -83.5,11, -83.2,15, -88,16, -87.5,21, -90.5,21, -91.5,18.7, -95,18.5, -97.5,22, -97.3,27, -94,29.6, -89.5,29.2, -84,30, -82.7,28, -81.5,25.3, -80,26, -81.3,30.5, -79,33.5, -75.6,35.3, -74.2,39.6, -74,40.6, -70,41.7, -70.6,43, -67,44.6, -64,44.4, -60,46, -64.5,48, -66.5,50.2, -59,50.5, -55.7,52, -61,56.5, -65,60, -70,60.5, -78,62.3, -78.5,58, -79,54, -80,51.3, -85,55.3, -92.5,57, -94.5,60, -90,63.5, -86,67, -95,68, -110,68, -122,70, -135,69.3, -150,70.5, -162,69, -168,65.5],
  // Europe from the North Cape to the Bosporus.
  [31,70.3, 25,71, 18,69.5, 13,66, 10.5,63.8, 5,62, 5,59.5, 7.5,58, 10.5,59, 11.5,57.5, 12.7,55.6, 10.5,57.6, 8.2,56.5, 8.6,54, 5,53.2, 3.5,51.5, 1.6,50.7, 0,49.5, -1.5,49.6, -4.7,48.5, -1.5,46.5, -1.5,43.5, -8.5,43.5, -9,38.7, -8.8,37, -5.6,36, -2,36.8, 0,38.7, 0.5,40.6, 3.2,42, 3.3,43.3, 7,43.4, 9,44.4, 10.3,43, 12.3,41.7, 15.5,40, 16,38, 17,40, 18.5,40, 14,42.5, 12.4,44.8, 13.7,45.6, 16,43.5, 19.3,42, 19.5,40, 21.5,37, 23,36.5, 24,38, 23,40.3, 26,40.8, 29,41.2],
  // The Black Sea, and the Baltic.
  [29,41.2, 28.5,41.3, 27.8,42.8, 30.5,46, 33.5,45, 37,45, 41.5,42, 38,41, 33,42, 29,41.2],
  [10.5,54.5, 14.2,54, 19,54.4, 21,56.5, 24,59.3, 30,60, 22.5,60, 21.5,62.5, 25,65.3, 21.5,64.5, 17.3,61.5, 18.5,59.5, 16.5,57, 14.2,55.5, 12.7,55.6],
  // Asia Minor, the Levant, and Africa all the way round to the Red Sea.
  [29,41.2, 26.5,39.5, 27.5,37, 30.7,36.7, 36,36.6, 35,33, 34.2,31.3, 31,31.5, 25,31.7, 20,31, 15,32.3, 11,34, 10.5,37, 5,36.8, -2,35.2, -5.8,35.8, -9.8,31, -13,27.7, -17,21, -17.3,14.7, -13.3,8.7, -7.5,4.5, 2,6.2, 6,4.3, 9.5,4, 9.3,-1, 13,-7, 12,-17, 15,-27, 18.4,-34, 20,-34.8, 26,-34, 31,-29.8, 35,-24, 35.5,-21, 40.5,-15, 39.5,-7, 42,-1.5, 48,4.5, 51.2,11.8, 43.3,11.6, 39.5,15.5, 37,21, 32.8,29],
  // Arabia, and Asia round to the Arctic and back to the North Cape.
  [32.8,29, 35,29, 39,21.5, 43,13, 52,16, 58.5,20.5, 59.5,22.5, 56.3,26, 51.5,25.5, 48,30, 51,28, 57,27, 66.5,25, 70,21, 72.8,19, 76.3,9.8, 77.5,8, 80,13, 82.5,16.7, 87,21.3, 91.5,22.5, 94.3,16, 98,14, 98.5,8, 103.5,1.3, 103.5,5, 100.5,13.3, 105,8.7, 109.3,12.5, 106,19, 110,21, 114,22.3, 119,25.5, 122,30, 119.5,35, 122,37.3, 118,39, 121.5,40.7, 125,39.5, 126.5,34.5, 129.3,35.5, 128,39.5, 131,42.6, 140,50, 141,53, 137,54, 143,59.3, 155,59.3, 162,61, 157,57, 156.7,51, 162,56, 163.5,59.8, 170,60, 179,62.5, 185,64.5, 190,66, 180,69, 160,70, 140,72.5, 113,74, 80,73, 68,68.5, 54,68.5, 44,66.5, 40,64.7, 41,67, 31,70.3],
  // Great Britain, Ireland, Iceland, and the Mediterranean's large islands.
  [-5.5,50, 1.3,51.2, 1.7,52.6, -0.2,54, -2,56, -2,57.6, -3,58.6, -5.5,58, -6,56.5, -5,55, -3,54, -4.5,53, -5,51.8, -3,51.3, -5.5,50],
  [-6,52.3, -6,54, -7.5,55.3, -10,54, -10,52, -6,52.3],
  [-22.5,64, -14,64.7, -15,66.3, -22.5,66.3, -22.5,64],
  [12.5,38, 15.5,38.2, 15,36.7, 12.5,38],
  [9.4,43, 9.7,40, 9,39, 8.3,41, 9.4,43],
  // Japan, Taiwan, the Philippines, Indonesia and New Guinea.
  [130,31.3, 130,33.7, 136,35.7, 140,38, 141,43.2, 145,44, 143.3,42, 140.9,41.4, 142,39.5, 140.8,35.7, 139,34.8, 135.8,33.5, 130,31.3],
  [121.5,25.2, 121,22, 120.2,23.5, 121.5,25.2],
  [120.5,18.5, 122,17, 125.5,7, 120.5,14, 120.5,18.5],
  [95.3,5.5, 105.8,-5.8, 102,-4, 95.3,5.5],
  [105.5,-6.8, 114.5,-8.5, 112,-6.8, 105.5,-6.8],
  [109,1.5, 117,7, 118,1, 116,-4, 110,-3, 109,1.5],
  [119.5,-5, 120,0.5, 125,1.5, 121.5,-1, 122.5,-5, 119.5,-5], [115,-8.6, 125,-9],
  [131,-1, 141,-2.7, 147,-6, 150.5,-10.5, 146,-8.8, 142,-9, 138,-8, 131,-1],
  // Australia, Tasmania and New Zealand.
  [142.5,-11, 145.5,-15, 149,-20.5, 153.2,-25, 153.5,-29, 151.2,-34, 150,-37.5, 145,-38.5, 140,-37.8, 138.5,-35, 136,-34.8, 131,-31.5, 124,-33, 118,-35, 115,-34, 115.7,-32, 113.5,-25, 119,-20, 123,-16.5, 129,-15, 131,-12, 136,-12, 136,-15.5, 140.8,-17.5, 142.5,-11],
  [144.7,-40.7, 148.3,-41, 147,-43.6, 144.7,-40.7],
  [172.7,-34.5, 178.4,-37.7, 175.2,-41.6, 174,-39.3, 172.7,-34.5],
  [172.7,-40.6, 174.2,-41.7, 172.8,-43.7, 170.7,-46, 166.5,-46, 172.7,-40.6],
  // Madagascar, Sri Lanka, Newfoundland and Greenland.
  [49.3,-12, 50,-16, 47,-25, 43.5,-23, 44.5,-16, 49.3,-12],
  [80,9.5, 81.8,7, 80.3,6, 80,9.5],
  [-59,47.7, -53,47, -55.5,51.5, -59,47.7],
  [-45,60, -22,70, -20,80, -60,80, -54,70, -45,60],
];

/** The islands rule 4 is for, as {@link COASTS} is written: small ones, and one by itself is a point. */
// prettier-ignore
const ISLANDS: readonly (readonly number[])[] = [
  // Crete, Cyprus, Mallorca, the Caribbean and Hawaii.
  [23.5,35.3, 26.3,35.2], [32.4,35, 34.5,35.6], [2.9,39.6],
  [-84.5,21.9, -74.3,20.2], [-74,18.5, -68.5,18.5], [-67,18.2, -65.7,18.2], [-78,18.2, -76.3,18],
  [-159.5,22, -156,20, -155.5,19.3],
  // The Atlantic's, the Indian Ocean's and the Pacific's.
  [-27,38.5], [-17,32.7], [-16,28.3], [-24,15.5], [-64.8,32.3], [-7,62], [-59,-51.7], [-12.3,-37.1],
  [55.5,-21.1], [57.5,-20.3], [69.5,-49.3], [165.5,-21.3], [178,-17.8], [-172,-13.7], [-149.5,-17.7],
];
