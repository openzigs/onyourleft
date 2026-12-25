// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Where a route's named places are, along its own line — #4645: the first
 * step of composing one, so a row can say "the meadow is on the left from
 * here to here" of what a written description says is there.
 *
 * The places are a table of `itemLabel`, `lat` and `lon`, as Wikidata's query
 * service hands one (CC0-1.0). What comes out is a distance along the line and
 * off it and a side, never a coordinate.
 *
 * ⚠️ Never a table taken from OpenStreetMap: no place the map has is written
 * into a composition file (`composition-file.ts` §"What a file must never say").
 */

import type { GeographicPosition, RouteProfile } from '@onyourleft/domain';

import { nearestOnDrawnRoad } from '../../src/game/road-grid';
import { corridorOrigin, localGroundPosition } from '../../src/game/terrain';

/** Further off than this a place is not beside the route, metres. */
const BESIDE_METRES = 400;

export interface Placed {
  readonly name: string;
  readonly along: number;
  readonly off: number;
  readonly side: 'left' | 'right';
}

/** The table's places within reach of the route, in the order it comes to them. */
export function placesAlong(profile: RouteProfile, table: string): readonly Placed[] {
  const origin = corridorOrigin(profile);
  const [head = '', ...rows] = table.split(/\r?\n/).filter((row) => row !== '');
  const columns = cells(head);
  const [name, lat, lon] = ['itemLabel', 'lat', 'lon'].map((column) => columns.indexOf(column));
  if (name === undefined || lat === undefined || lon === undefined || Math.min(name, lat, lon) < 0)
    throw new Error('the table of places needs the columns itemLabel, lat and lon');
  const placed = rows.flatMap((row): Placed[] => {
    const cell = cells(row);
    const { x, z } = localGroundPosition(origin, {
      latitude: Number(cell[lat]),
      longitude: Number(cell[lon]),
    } as GeographicPosition);
    const near = nearestOnDrawnRoad(profile, origin, x, z, BESIDE_METRES);
    if (near === undefined) return [];
    return [
      {
        name: cell[name] ?? '',
        along: Math.round(near.along),
        off: Math.round(near.distance),
        side: near.lateral < 0 ? 'left' : 'right',
      },
    ];
  });
  return placed.sort((a, b) => a.along - b.along);
}

/** One row of comma-separated cells, a quoted one with its quotes off. */
function cells(row: string): string[] {
  return [...row.matchAll(/(?:^|,)(?:"((?:[^"]|"")*)"|([^,]*))/g)].map(
    ([, quoted, plain]) => quoted?.replaceAll('""', '"') ?? plain ?? '',
  );
}
