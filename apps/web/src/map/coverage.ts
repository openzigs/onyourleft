// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Whether a map's view shows any of the ground its basemap archive has
 * streets for — #4014.
 *
 * The published archive holds tiles in the United States only
 * (`basemap.ts` §`PUBLISHED_BASEMAP_URL`), so a view anywhere else is the
 * style's background and nothing on it: the "empty square" the pre-beta
 * walkthrough found on the route planner and on a saved route's page.
 * `MapPanel.tsx` asks this at the end of every move and says so in words,
 * on the map, instead.
 *
 * The coverage is boxes (`game/open-world/start.ts` §`US_BASEMAP_COVERAGE`),
 * read with no request: whether a view is covered is a question about
 * numbers the client already holds, not about the archive's header.
 *
 * ⚠️ **Boxes, so the answer errs towards "covered"**: a view just over a
 * border overlaps a box and is not called empty, and the rider sees the edge
 * of the streets. What this refuses to call covered is a view with no box in
 * it at all, which is a view with no street in it.
 */

import type { TrackBounds } from './track';

/**
 * The view as boxes inside −180°..180°: MapLibre reports a view that has
 * been panned across the antimeridian, or zoomed out past the whole world,
 * with longitudes outside that range.
 */
function wrapped(view: TrackBounds): readonly TrackBounds[] {
  const { south, north } = view;
  if (view.east - view.west >= 360) return [{ west: -180, south, east: 180, north }];
  const shift = Math.floor((view.west + 180) / 360) * 360;
  const west = view.west - shift;
  const east = view.east - shift;
  if (east <= 180) return [{ west, south, east, north }];
  return [
    { west, south, east: 180, north },
    { west: -180, south, east: east - 360, north },
  ];
}

function overlaps(a: TrackBounds, b: TrackBounds): boolean {
  return a.west <= b.east && a.east >= b.west && a.south <= b.north && a.north >= b.south;
}

/** Whether any part of `view` lies in any box of `coverage`. */
export function viewHasCoverage(view: TrackBounds, coverage: readonly TrackBounds[]): boolean {
  return wrapped(view).some((part) => coverage.some((box) => overlaps(part, box)));
}
