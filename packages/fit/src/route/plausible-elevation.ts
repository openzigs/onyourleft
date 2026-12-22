// SPDX-License-Identifier: Apache-2.0

/**
 * The heights a route file may carry — #4284.
 *
 * `altitudeMetres` admits any finite number, and a GPX `<ele>` of ±1e308 is
 * one. Two of them a point apart overflow the profile's interpolation to NaN,
 * which `altitudeMetres` then refuses with a `UnitError` no importer catches;
 * ±1e300 does not overflow and gives an ascent and a grade nobody rides — and a
 * grade is what the trainer is told to apply.
 *
 * **A height outside the range is treated as a missing one** (owner ruling of
 * 2026-12-11 on PR #4294). Each importer drops it, as it drops a height that is
 * not a number, and keeps the route; the profile then fills the gap from the
 * heights either side. Some elevation sources write −32768 or −9999 for "no
 * data", and one such point in a thousand good ones must not cost the rider the
 * route. Only a file with no plausible height left is refused, by the profile's
 * own `no-elevation` refusal.
 *
 * ⚠️ **Here, and not in `routeProfile`.** These bounds judge a *file*. A
 * profile built from the program's own terrain lookup is not a file, and its
 * heights have their own source and their own checks.
 *
 * ⚠️ ADR 0004 decision D: an elevation beside a coordinate is a coordinate, so
 * the fault each importer records names the field and the range, never a height
 * the file holds.
 */

/** The lowest height a road is at: below the Dead Sea shore, about −430 m. */
export const LOWEST_ROUTE_ELEVATION_METRES = -500;

/** The highest: above the highest roads, under 6 000 m, and Everest, 8 849 m. */
export const HIGHEST_ROUTE_ELEVATION_METRES = 9000;

/** The range as a fault states it: `-500 m to 9000 m`. */
export const ROUTE_ELEVATION_RANGE = `${String(LOWEST_ROUTE_ELEVATION_METRES)} m to ${String(HIGHEST_ROUTE_ELEVATION_METRES)} m`;

/**
 * Whether a route file's height is one a road can be at.
 *
 * Written as "inside the range", so that a NaN, which is inside nothing, is
 * not plausible, and neither is either infinity. No importer hands one over
 * today — the XML layer and the FIT converter refuse them first — but this is
 * what keeps one out of `altitudeMetres` if that ever changes.
 */
export function isPlausibleRouteElevation(elevation: number): boolean {
  return elevation >= LOWEST_ROUTE_ELEVATION_METRES && elevation <= HIGHEST_ROUTE_ELEVATION_METRES;
}
