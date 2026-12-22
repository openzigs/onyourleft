// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Spike #4618 only, never merged: the Central Park preset as a "town" of the
 * owner's realistic page — the built-in route's own line (`presets/data/
 * central-park.json`, ridden as a loop as `presets.ts` §`presetCards` rides
 * it) and the map data a ride on it reads, baked by
 * `tools/spike-4618/bake-map.ts` into `public/spike-4618/`.
 */

import {
  altitudeMetres,
  degreesLatitude,
  degreesLongitude,
  geographicPosition,
  routeProfile,
  type RouteProfile,
} from '@onyourleft/domain';

import { corridorOrigin, type CorridorOrigin } from '../../src/game/terrain';
import {
  planCorridor,
  worldCorridorOf,
  type CorridorTile,
  type WorldCorridor,
} from '../../src/game/world-data/corridor';
import { readRouteBundle } from '../../tools/demo/route-bundle';

/** The stretch the spike rides: the loop's first 2 km, north along the park's east side. */
export const SPIKE_FROM_METRES = 0;
export const SPIKE_METRES = 2_000;

export async function spikeTown(route: string): Promise<{
  readonly profile: RouteProfile;
  readonly origin: CorridorOrigin;
  readonly corridor: WorldCorridor;
}> {
  const [response, about] = await Promise.all([
    fetch(`/spike-4618/${route}.bin`),
    fetch(`/spike-4618/${route}.route.json`),
  ]);
  if (!response.ok || !about.ok) {
    throw new Error(
      `spike-4618: no baked map data for ${route}; run tools/spike-4618/bake-map.ts ${route}`,
    );
  }
  const { loop } = (await about.json()) as { loop: boolean };
  const { bundle, features } = await readRouteBundle(new Uint8Array(await response.arrayBuffer()));
  const profile = routeProfile(
    bundle.route.points.map(([latitude, longitude, elevation]) => ({
      position: geographicPosition(degreesLatitude(latitude), degreesLongitude(longitude)),
      elevation: elevation === null ? undefined : altitudeMetres(elevation),
    })),
    { loop },
  );
  const origin = corridorOrigin(profile);
  const plan = planCorridor(profile.positions, []);
  if (plan === undefined) throw new Error('spike-4618: the line plans no corridor');
  const uncovered = new Map(bundle.tiles.uncovered.map((tile) => [tile.index, tile.state]));
  const tiles: CorridorTile[] = plan.tiles.map((tile, index) => ({
    ...tile,
    state: uncovered.get(index) ?? tile.state,
  }));
  return { profile, origin, corridor: worldCorridorOf(route, origin, tiles, features) };
}
