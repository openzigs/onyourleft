// SPDX-License-Identifier: Apache-2.0

/**
 * The heights a route file may carry — #4284.
 *
 * `altitudeMetres` admits any finite number, and a GPX `<ele>` of ±1e308 is
 * one. Two of them a point apart overflow the profile's interpolation to NaN,
 * which `altitudeMetres` then refuses with a `UnitError` no importer catches;
 * ±1e300 does not overflow and gives an ascent and a grade nobody rides — and a
 * grade is what the trainer is told to apply. So each importer refuses such a
 * file whole, with a {@link RouteError} the import screen already reports.
 *
 * ⚠️ **Here, and not in `routeProfile`.** These bounds judge a *file*. A
 * profile built from the program's own terrain lookup is not a file, and its
 * heights have their own source and their own checks.
 */

import type { RoutePoint } from '@onyourleft/domain';
import { RouteError } from '@onyourleft/domain';

/** The lowest height a road is at: below the Dead Sea shore, about −430 m. */
export const LOWEST_ROUTE_ELEVATION_METRES = -500;

/** The highest: above the highest roads, under 6 000 m, and Everest, 8 849 m. */
export const HIGHEST_ROUTE_ELEVATION_METRES = 9000;

/**
 * Refuse the route if any point's height is outside the plausible range.
 *
 * ⚠️ ADR 0004 decision D: an elevation beside a coordinate is a coordinate, so
 * the message names the field, the range and how many points broke it — never
 * a height the file holds.
 *
 * @param document How the message names the file: `'GPX'`, `'TCX'`, `'FIT file'`.
 * @throws {RouteError} with code `implausible-elevation`.
 */
export function refuseImplausibleElevations(points: readonly RoutePoint[], document: string): void {
  let outside = 0;
  for (const { elevation } of points) {
    if (elevation === undefined) continue;
    // Written as "not inside" so that a NaN, which is inside nothing, is out.
    const inside =
      elevation >= LOWEST_ROUTE_ELEVATION_METRES && elevation <= HIGHEST_ROUTE_ELEVATION_METRES;
    if (!inside) outside += 1;
  }
  if (outside === 0) return;
  throw new RouteError(
    'implausible-elevation',
    `this ${document} has ${String(outside)} route ${outside === 1 ? 'point' : 'points'} with an ` +
      `elevation outside ${String(LOWEST_ROUTE_ELEVATION_METRES)} m to ` +
      `${String(HIGHEST_ROUTE_ELEVATION_METRES)} m, the range a road can be at, so its heights ` +
      'cannot be trusted to set a gradient',
  );
}
