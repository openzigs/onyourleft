// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * `ride.html?corridor=archive` and `?corridor=none` — #1552: the ride harness's
 * route read through the product's own corridor port, so the ride screen
 * either has map data in its world or has not.
 *
 * `archive`: `world-data/corridor-port.ts` over this origin's real IndexedDB
 * and the product's archive reader (`world-data/corridor-source.ts`), reading
 * the synthetic archive `corridor-fixture.ts` emits (no OpenStreetMap data in
 * it) for the fixture's own route — `corridor-harness.ts`'s set-up, ridden.
 * `none`: the same port with no archive configured, which is a self-hoster's
 * build with none: the corridor is `off`, and the world is today's.
 * `late` — #4408, ADR 0116: `archive`'s read over five kilometres of road,
 * every tile of it held until the spec calls `window.__oylAnswerCorridor`, so
 * the ride starts with the read still running and takes the map up as it rides.
 *
 * All three answer as if the realistic world were chosen (`realisticOn`), which is
 * the only world a corridor is read for. ⚠️ The page's renderer is NOT
 * switched to the realistic world — the credit is keyed on the corridor the
 * ride was given, not on which world draws, and the realistic assets are
 * `realistic.browser.spec.ts`'s to load. So `none` is the issue's control:
 * the realistic world asked for, no map data, no credit.
 */

import { openActivityStore, routeId } from '@onyourleft/store';
import { unixSeconds, type RouteProfile } from '@onyourleft/domain';

import type { GamePort } from '../src/game/GameView';
import { ensureLocalAthlete, LOCAL_ATHLETE } from '../src/local-athlete';
import { createWorldCorridorPort, type WorldCorridorPort } from '../src/world-data/corridor-port';
import { corridorArchive } from '../src/world-data/corridor-source';

import {
  CORRIDOR_ARCHIVE_FILE,
  corridorFixtureRoute,
  LATE_CORRIDOR_ROUTE_METRES,
  LONG_CORRIDOR_ARCHIVE_FILE,
} from './corridor-fixture';

declare global {
  interface Window {
    /** `?corridor=late`: lets the archive answer the tiles it was asked for. */
    __oylAnswerCorridor?: () => void;
  }
}

export type CorridorRideKind = 'archive' | 'none' | 'late';

/** The query's kind, or `undefined` on every other ride harness page. */
export function corridorRideKind(search: string): CorridorRideKind | undefined {
  const kind = new URLSearchParams(search).get('corridor');
  return kind === 'archive' || kind === 'none' || kind === 'late' ? kind : undefined;
}

/** What the harness's game port takes from this: the route, and the read. */
export interface CorridorRide {
  readonly profile: RouteProfile;
  readonly loadWorldCorridor: NonNullable<GamePort['loadWorldCorridor']>;
  /** Whether the archive has been asked for a tile: the read is running. */
  readonly asked: () => boolean;
}

/**
 * `climbFrom` — #2593: the same road with an 800 m climb at 6 % from that
 * many metres along it, so a mapped ride's credit and the climb callout are
 * on the stage together. Only the heights change: the corridor is the road's.
 */
export function corridorRide(
  kind: CorridorRideKind,
  id: string,
  errors: string[],
  climbFrom?: number,
): CorridorRide {
  const profile = corridorFixtureRoute(
    kind === 'late' ? LATE_CORRIDOR_ROUTE_METRES : false,
    climbFrom === undefined
      ? undefined
      : (along) => 10 + Math.min(Math.max(along - climbFrom, 0), 800) * 0.06,
  );
  let asked = false;
  const answered =
    kind === 'late'
      ? new Promise<void>((resolve) => {
          window.__oylAnswerCorridor = resolve;
        })
      : Promise.resolve();
  let opened: Promise<WorldCorridorPort> | undefined;
  const port = (): Promise<WorldCorridorPort> => {
    opened ??= (async () => {
      const store = openActivityStore('oyl-ride-corridor');
      await ensureLocalAthlete(store, unixSeconds(Math.floor(Date.now() / 1000)));
      // The port keeps a corridor only for a route the athlete has.
      await store.putRoute({
        id: routeId(id),
        createdBy: LOCAL_ATHLETE,
        name: 'Ride harness corridor',
        profile,
        visibility: 'private',
        createdAt: unixSeconds(1_700_000_000),
        updatedAt: unixSeconds(1_700_000_000),
      });
      return createWorldCorridorPort({
        store,
        owner: LOCAL_ATHLETE,
        basemap: () =>
          kind === 'none'
            ? undefined
            : {
                archiveUrl: new URL(
                  `/${kind === 'late' ? LONG_CORRIDOR_ARCHIVE_FILE : CORRIDOR_ARCHIVE_FILE}`,
                  location.href,
                ).href,
                attribution: '',
              },
        archive: (config) => {
          const archive = corridorArchive(config);
          return {
            open: (signal) => archive.open(signal),
            tile: async (tile, signal) => {
              asked = true;
              await answered;
              // Abandoned while it was held: nothing is asked for, as nothing is
              // by a read that has stopped.
              signal.throwIfAborted();
              return archive.tile(tile, signal);
            },
          };
        },
        mapTilesOn: () => true,
        realisticOn: () => true,
        recording: () => false,
        now: () => new Date(),
        log: (line) => errors.push(line),
      });
    })();
    return opened;
  };
  return {
    profile,
    asked: () => asked,
    loadWorldCorridor: async (route, signal, progress) =>
      (await port()).load(route, signal, progress),
  };
}
