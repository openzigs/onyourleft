// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The route planner's place search — #4014: a name typed, matched against
 * the places the map has already loaded.
 *
 * ## Why the map's own tiles, and not a geocoder
 *
 * #4014's criterion: *"no third-party request the privacy pages don't name;
 * reuse what the app already uses."* The basemap archive the map already
 * draws carries a `places` layer, the one its labels are drawn from
 * (`basemap.ts` §`basemapStyle`), and MapLibre holds every tile it has
 * loaded. So a search here is a read of memory the device already has: it
 * sends the typed name nowhere, and no host learns what was searched for. A
 * geocoder that knows every town is #2749's, through the rider's instance,
 * and is not this.
 *
 * The cost of that is stated where the rider reads it
 * (`views/RouteBuilderView.tsx` §`NO_PLACES_FOUND_TEXT`): the map loads a
 * town's name only once it has drawn a view near it, so a search finds the
 * places near what the map has shown, and the larger ones further away.
 *
 * ## One result per name, the nearest
 *
 * A place is in every tile of every zoom the map loaded it at, so the same
 * town arrives many times; and two towns can share a name. Each name is kept
 * once, at the copy nearest the map's centre, which is the one a rider
 * looking at that part of the map means.
 */

import type { GeographicPosition } from '@onyourleft/domain';

import type { MapPlace } from './port';

/** At most this many results, so the list stays a short choice and not a page. */
export const PLACE_RESULTS = 8;

/** A name as it is compared: no accents, one case, single spaces. */
function folded(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLocaleLowerCase('en')
    .replace(/\s+/g, ' ')
    .trim();
}

/** How well a name answers the query: lower is better, `undefined` is not at all. */
function rankOf(name: string, wanted: string): number | undefined {
  if (name === wanted) return 0;
  if (name.startsWith(wanted)) return 1;
  if (name.split(/[\s-]/).some((word) => word.startsWith(wanted))) return 2;
  if (name.includes(wanted)) return 3;
  return undefined;
}

/** A distance good enough to order places by, in squared degrees with longitude narrowed by latitude. */
function nearness(place: GeographicPosition, near: GeographicPosition): number {
  const across = (place.longitude - near.longitude) * Math.cos((near.latitude * Math.PI) / 180);
  const along = place.latitude - near.latitude;
  return across * across + along * along;
}

/**
 * The places whose names answer `query`: the exact name first, then names
 * that start with it, then names with a word that starts with it, then names
 * that hold it; nearer `near` first within each. Empty for a blank query.
 */
export function findPlaces(
  places: readonly MapPlace[],
  query: string,
  near: GeographicPosition,
  limit: number = PLACE_RESULTS,
): readonly MapPlace[] {
  const wanted = folded(query);
  if (wanted === '') return [];
  const best = new Map<
    string,
    { readonly place: MapPlace; readonly rank: number; readonly distance: number }
  >();
  for (const place of places) {
    const name = folded(place.name);
    const rank = rankOf(name, wanted);
    if (rank === undefined) continue;
    const distance = nearness(place.position, near);
    const kept = best.get(name);
    if (kept === undefined || distance < kept.distance) best.set(name, { place, rank, distance });
  }
  return [...best.values()]
    .sort((a, b) => a.rank - b.rank || a.distance - b.distance)
    .slice(0, limit)
    .map((entry) => entry.place);
}
