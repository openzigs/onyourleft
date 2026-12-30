// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * When a route's corridor is read, and where it is kept — #1539, ADR 0054 D-2.4.
 *
 * `main.tsx` builds one of these and hands {@link WorldCorridorPort.load} to
 * the game (`GamePort.loadWorldCorridor`) and {@link WorldCorridorPort.afterSave}
 * to the two screens that save a route. Everything that decides whether a
 * request is made is here, in this order:
 *
 * 1. **The stylised world chosen** — nothing (`off: stylised-world`).
 * 2. **Map tiles off** in Settings (`map/tiles-preference.ts`) — nothing
 *    (`off: map-tiles-off`, ADR 0054 D-6.4: one switch for the map and the world).
 * 3. **No archive configured** (`map/basemap.ts` §`readBasemapConfig`) —
 *    nothing (`off: no-archive`): a self-hoster with none gets today's world.
 * 4. **A kept record** for this owner and route whose route digest, archive
 *    URL and reader version match — `ready`, and **no request**. Its archive
 *    identity is checked against the identity this device last saw the archive
 *    answer with; a device that has not opened the archive since it started
 *    trusts the record, which is what makes a stored corridor work offline.
 * 5. **A ride recording** — nothing is begun (ADR 0054 D-2.4). #4408, ADR
 *    0116 D-3: a chosen route's read that is already running when its ride
 *    starts to record runs on, for that ride, until it ends or the ride does;
 *    a save's background read stops as it did.
 * 6. Otherwise the read (`game/world-data/corridor.ts`), less the athlete's
 *    privacy zones, and the result kept with `putWorldCorridor`.
 *
 * ⚠️ **A save never waits on this and never fails because of it** (the
 * owner's ruling of 2026-10-21 on #1539): {@link WorldCorridorPort.afterSave}
 * is called after the route is stored, returns at once, and swallows
 * everything. A save with no network leaves the route saved and the corridor
 * read the next time the route is chosen.
 */

import type { GeographicPosition, RouteProfile } from '@onyourleft/domain';
import {
  CIRCUIT_ROUTE_PREFIX,
  circuitRouteId,
  isCircuitRouteId,
  isPresetRouteId,
  PRESET_ROUTE_PREFIX,
  presetRouteId,
  routeId,
  type AthleteId,
  type PrivacyZoneRecord,
  type WorldCorridorRecord,
} from '@onyourleft/store';

import {
  CORRIDOR_HALF_WIDTH_METRES,
  CORRIDOR_READER_VERSION,
  describeCorridorFailure,
  packCorridorFeatures,
  planCorridor,
  readCorridorTiles,
  tileTouchesZone,
  unpackCorridorFeatures,
  worldCorridorOf,
  type CorridorArchive,
  type CorridorState,
  type WorldCorridor,
} from '../game/world-data/corridor';
import { corridorOrigin } from '../game/terrain';
import type { BasemapConfig } from '../map/basemap';

/** The store reads and the write this needs, every one naming the owner. */
export interface CorridorStore {
  getWorldCorridor(
    owner: AthleteId,
    id: ReturnType<typeof routeId>,
  ): Promise<WorldCorridorRecord | undefined>;
  putWorldCorridor(record: WorldCorridorRecord): Promise<void>;
  listPrivacyZones(owner: AthleteId): Promise<PrivacyZoneRecord[]>;
}

/** A route as the read needs it: its id and its line. */
export interface CorridorRoute {
  readonly id: string;
  readonly profile: RouteProfile;
}

export interface WorldCorridorPortOptions {
  readonly store: CorridorStore;
  readonly owner: AthleteId;
  /** `readBasemapConfig`'s answer, read at each call so a test can change it. */
  readonly basemap: () => BasemapConfig | undefined;
  /** The archive for a configuration: `corridor-source.ts` §`corridorArchive` in the product. */
  readonly archive: (config: BasemapConfig) => CorridorArchive;
  readonly mapTilesOn: () => boolean;
  readonly realisticOn: () => boolean;
  /**
   * Whether a ride is recording: no read starts (ADR 0054 D-2.4), and a
   * save's running one stops. A chosen route's runs on (ADR 0116 D-3).
   */
  readonly recording: () => boolean;
  readonly now: () => Date;
  readonly log?: ((line: string) => void) | undefined;
  readonly yieldToIdle?: (() => Promise<void>) | undefined;
}

export interface WorldCorridorPort {
  /**
   * The corridor for a chosen route: from the store, or read. Never rejects.
   * Once its requests have begun a ride that starts to record does not stop
   * them: `signal` does, as another route is chosen or the ride ends.
   */
  load(
    route: CorridorRoute,
    signal: AbortSignal,
    progress: (state: CorridorState) => void,
  ): Promise<CorridorState>;
  /**
   * After a route is saved: read its corridor in the background. Returns the
   * outcome for a test to await; a caller does not, and it never rejects.
   */
  afterSave(route: CorridorRoute): Promise<CorridorState>;
}

/** SHA-256 of the route's positions as stored, hex — `WorldCorridorRecord.routeDigest`. */
export async function routeDigestOf(positions: readonly GeographicPosition[]): Promise<string> {
  const values = new Float64Array(positions.length * 2);
  positions.forEach((position, index) => {
    values[index * 2] = position.latitude;
    values[index * 2 + 1] = position.longitude;
  });
  const digest = await globalThis.crypto.subtle.digest('SHA-256', values);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * The store's key for a route's corridor — or, since #2293, a built-in
 * circuit's, whose id is in the `circuit:` namespace `routeId` refuses (ADR
 * 0064 D-2.2). A circuit has no route record; its corridor is kept under the
 * owner and that key all the same. Since #4335 a built-in preset's too, under
 * `preset:` (ADR 0112 D-2.2).
 */
function corridorKey(id: string): ReturnType<typeof routeId> {
  // #4335, ADR 0112 D-2.2: and a built-in preset's, in its own `preset:`
  // namespace, which `routeId` refuses too.
  if (isPresetRouteId(id)) return presetRouteId(id.slice(PRESET_ROUTE_PREFIX.length));
  return isCircuitRouteId(id) ? circuitRouteId(id.slice(CIRCUIT_ROUTE_PREFIX.length)) : routeId(id);
}

const NOTHING_FOR_THIS_ROUTE: CorridorState = { kind: 'unavailable', why: 'outside-coverage' };

export function createWorldCorridorPort(options: WorldCorridorPortOptions): WorldCorridorPort {
  const log = options.log ?? ((): void => undefined);
  /** The identity each archive URL last answered with on this device, since it started. */
  const seen = new Map<string, string>();
  /**
   * The corridor last made, and the record it was made of — #4932. While the
   * game still holds it, a route chosen again whose record is the same one is
   * answered with the same object, which is how a second ride of it knows its
   * scenery is planned already (`late-scenery.ts` §`sceneryAgain`). Held
   * weakly: this keeps no map in memory that nothing else does.
   */
  let last: { readonly record: string; readonly corridor: WeakRef<WorldCorridor> } | undefined;

  const fromRecord = async (
    route: CorridorRoute,
    record: Pick<
      WorldCorridorRecord,
      'routeDigest' | 'archive' | 'readerVersion' | 'readAt' | 'tiles' | 'features'
    >,
  ): Promise<CorridorState> => {
    const { routeDigest, archive, readerVersion, readAt, tiles } = record;
    if (!tiles.some((tile) => tile.state === 'covered')) return NOTHING_FOR_THIS_ROUTE;
    const named = JSON.stringify([route.id, routeDigest, archive, readerVersion, readAt]);
    const kept = last?.record === named ? last.corridor.deref() : undefined;
    if (kept !== undefined) return { kind: 'ready', corridor: kept };
    const features = await unpackCorridorFeatures(record.features);
    const corridor = worldCorridorOf(route.id, corridorOrigin(route.profile), tiles, features);
    last = { record: named, corridor: new WeakRef(corridor) };
    return { kind: 'ready', corridor };
  };

  const kept = async (route: CorridorRoute): Promise<WorldCorridorRecord | undefined> => {
    try {
      return await options.store.getWorldCorridor(options.owner, corridorKey(route.id));
    } catch (error) {
      log(describeCorridorFailure({ kind: 'store', name: nameOf(error) }));
      return undefined;
    }
  };

  const fromKept = async (
    route: CorridorRoute,
    record: WorldCorridorRecord,
  ): Promise<CorridorState | undefined> => {
    try {
      return await fromRecord(route, record);
    } catch (error) {
      log(describeCorridorFailure({ kind: 'store', name: nameOf(error) }));
      return undefined;
    }
  };

  const load = async (
    route: CorridorRoute,
    signal: AbortSignal,
    progress: (state: CorridorState) => void,
    mustStop?: () => boolean,
  ): Promise<CorridorState> => {
    if (!options.realisticOn()) return { kind: 'off', why: 'stylised-world' };
    if (!options.mapTilesOn()) return { kind: 'off', why: 'map-tiles-off' };
    const config = options.basemap();
    // No `crypto.subtle` (a page opened from the disk): no digest, so nothing
    // could be kept or matched. Today's world, as with no archive.
    if (config === undefined || globalThis.crypto?.subtle === undefined) {
      return { kind: 'off', why: 'no-archive' };
    }
    const positions = route.profile.positions;
    const digest = await routeDigestOf(positions);
    const record = await kept(route);
    // The zones are read before a kept record is trusted: a zone added after
    // the record was kept puts some of its tiles inside it (ADR 0054 D-4.1,
    // D-6.3), and their features cannot be cut out of a corridor kept whole.
    // Not knowing the zones is never a reason to use, or to ask for, tiles.
    let zones: readonly PrivacyZoneRecord[];
    try {
      zones = await options.store.listPrivacyZones(options.owner);
    } catch (error) {
      log(describeCorridorFailure({ kind: 'store', name: nameOf(error) }));
      return { kind: 'unavailable', why: 'refused' };
    }
    const matches =
      record !== undefined &&
      record.routeDigest === digest &&
      record.archive.url === config.archiveUrl &&
      record.readerVersion === CORRIDOR_READER_VERSION &&
      !record.tiles.some(
        (tile) =>
          tile.state === 'covered' && tileTouchesZone({ z: 15, x: tile.x, y: tile.y }, zones),
      );
    const identity = seen.get(config.archiveUrl);
    if (matches && (identity === undefined || identity === record.archive.identity)) {
      const state = await fromKept(route, record);
      if (state !== undefined) return state;
    }
    // ADR 0054 D-2.4: no read begins while a ride records.
    if (signal.aborted || options.recording()) return { kind: 'unavailable', why: 'refused' };

    const plan = planCorridor(positions, zones);
    if (plan === undefined || plan.requestable.length === 0) return NOTHING_FOR_THIS_ROUTE;

    const read = await readCorridorTiles({
      plan,
      archive: options.archive(config),
      signal,
      progress: (done, of) => {
        progress({ kind: 'reading', done, of });
      },
      log,
      mustStop,
      yieldToIdle: options.yieldToIdle,
      // #3245, ADR 0100: each street's name, kept with the corridor
      // on this device alone, for the name painted along the route's street.
      streetNames: true,
    });
    switch (read.kind) {
      case 'wrong-schema':
        return { kind: 'off', why: 'wrong-schema' };
      case 'aborted':
        return { kind: 'unavailable', why: 'refused' };
      case 'offline':
      case 'turned-away':
        if (matches) {
          // The record's archive moved on, and there is no network to read the
          // new one: the old features are still the best this device has.
          const state = await fromKept(route, record);
          if (state !== undefined) return state;
        }
        // One answer for a host that refuses and one that is silent (#5059): a
        // choice made while the gate pauses is `turned-away` whichever it was,
        // and what the rider is told must not change with it.
        return { kind: 'unavailable', why: 'offline' };
      case 'read':
        break;
    }
    seen.set(config.archiveUrl, read.identity);
    // Packed and read back before it is used, so the corridor this ride gets
    // is exactly the one the next ride will get from the store.
    const made: WorldCorridorRecord = {
      owner: options.owner,
      routeId: corridorKey(route.id),
      routeDigest: digest,
      archive: { url: config.archiveUrl, identity: read.identity },
      readerVersion: CORRIDOR_READER_VERSION,
      halfWidthMetres: CORRIDOR_HALF_WIDTH_METRES,
      readAt: options.now().toISOString(),
      tiles: read.tiles,
      features: await packCorridorFeatures(read.features),
      licence: 'ODbL-1.0',
    };
    // #5060: a read the map host cut short has holes that are not the map's. A
    // kept one is never read again, so it would leave them in this route for
    // good: this ride has what arrived, and the next choice reads the rest.
    if (read.cutShort) {
      const state = await fromRecord(route, made);
      return state.kind === 'ready'
        ? { ...state, partial: true }
        : { kind: 'unavailable', why: 'partial' };
    }
    try {
      await options.store.putWorldCorridor(made);
    } catch (error) {
      // A route deleted mid-read, or a corridor over the store's bound: this
      // ride may still use what was read; the next one reads again.
      log(describeCorridorFailure({ kind: 'store', name: nameOf(error) }));
    }
    return fromRecord(route, made);
  };

  return {
    load: async (route, signal, progress) => {
      try {
        return await load(route, signal, progress);
      } catch (error) {
        log(describeCorridorFailure({ kind: 'store', name: nameOf(error) }));
        return { kind: 'unavailable', why: 'refused' };
      }
    },
    afterSave: async (route) => {
      try {
        return await load(route, new AbortController().signal, () => undefined, options.recording);
      } catch (error) {
        log(describeCorridorFailure({ kind: 'store', name: nameOf(error) }));
        return { kind: 'unavailable', why: 'refused' };
      }
    },
  };
}

/** An error's class name, which says what failed and carries no value. */
function nameOf(error: unknown): string {
  return error instanceof Error ? error.name : 'unknown';
}
