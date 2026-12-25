// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A made-up route, its made-up map and a made-up composition — #4645. Every
 * test that places or draws a composition stands on these, never on a shipped
 * file (ADR 0112 D-6.4): the road is a straight line and the land is
 * rectangles beside it.
 *
 * ⚠️ A `-testing.ts` file, which `check-wiring.mjs` reads as test support.
 */

import type { RouteProfile } from '@onyourleft/domain';

import {
  buildingBeside,
  landBeside,
  rectangleBeside,
  ringBeside,
} from '../footprint-fixtures-testing';
import { northRoute } from '../route-fixtures-testing';
import { corridorOrigin, type CorridorOrigin } from '../terrain';
import type { WorldCorridor } from '../world-data/corridor';
import {
  COMPOSITION_FORMAT,
  COMPOSITION_LICENCE,
  COMPOSITION_VERSION,
  parseComposition,
} from './composition-file';
import type { Composition } from './composition-file';

export type RawRow = Record<string, unknown>;

/** A row of planes beside the whole of a 3 km road, changed as asked. */
export function fixtureRow(change: RawRow = {}): RawRow {
  return {
    name: 'avenue',
    rests: 'eye',
    from: 0,
    to: 3_000,
    side: 'both',
    near: 3,
    far: 5,
    every: 12,
    grow: { hornbeam: 1 },
    tall: [8, 10],
    seen: 200,
    ...change,
  };
}

/** A lamp post every 40 m. */
export function fixtureLamps(change: RawRow = {}): RawRow {
  return {
    name: 'lamps',
    rests: 'described',
    kind: 'lamp-post',
    from: 0,
    to: 3_000,
    side: 'right',
    near: 1.4,
    every: 40,
    ...change,
  };
}

/** The raw JSON of a composition file, as `JSON.parse` would hand it over. */
export function fixtureCompositionFile(change: RawRow = {}): RawRow {
  return {
    format: COMPOSITION_FORMAT,
    version: COMPOSITION_VERSION,
    route: 'fixture',
    lengthMetres: 3_000,
    licence: COMPOSITION_LICENCE,
    sources: [
      {
        id: 'described',
        what: 'A made-up description',
        url: 'https://example.com/',
        licence: 'CC0-1.0',
        read: '2026-12-24',
      },
    ],
    covers: [[0, 3_000]],
    plants: [fixtureRow()],
    furniture: [fixtureLamps()],
    ...change,
  };
}

export function fixtureComposition(change: RawRow = {}): Composition {
  return parseComposition(fixtureCompositionFile(change));
}

/**
 * A park on both sides of a straight road, but from 1 290 m to 1 420 m, where
 * the map says nothing. On the right of it, each 100 m long and from the
 * road's edge out: a lake from 500 m, a playground from 900 m, a pitch from
 * 1 100 m and a row of buildings from 1 300 m; and from 1 700 m to 2 000 m a
 * footway 6 m from the road's middle.
 */
export function fixtureParkland(): {
  readonly profile: RouteProfile;
  readonly origin: CorridorOrigin;
  readonly corridor: WorldCorridor;
} {
  const profile = northRoute(3_000, () => 10);
  const origin = corridorOrigin(profile);
  const land = (
    layer: 'landuse' | 'water',
    kind: string,
    from: number,
    to: number,
    near: number,
    far: number,
  ) => landBeside(profile, origin, layer, kind, from, to, near, far);
  const footway: (readonly [number, number])[] = [];
  for (let at = 1_700; at <= 2_000; at += 10) footway.push([at, 6]);
  return {
    profile,
    origin,
    corridor: {
      routeId: 'fixture',
      origin,
      covered: () => true,
      coveredBoxes: [{ minX: -1_000, maxX: 1_000, minZ: -500, maxZ: 3_500 }],
      landUse: [
        land('landuse', 'park', 1, 1_290, -200, 200),
        land('landuse', 'park', 1_420, 2_998, -200, 200),
        land('water', 'water', 500, 600, 4, 150),
        land('landuse', 'playground', 900, 1_000, 4, 150),
        land('landuse', 'pitch', 1_100, 1_200, 4, 150),
      ],
      buildings: Array.from({ length: 5 }, (_, at) =>
        buildingBeside(profile, origin, [rectangleBeside(1_310 + at * 20, 14, 19, 18)], 8),
      ),
      paths: [{ kind: 'path', kindDetail: 'footway', line: ringBeside(profile, origin, footway) }],
      streets: [],
    },
  };
}
