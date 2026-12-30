// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A route's corridor of map features, read once from the configured basemap
 * archive — #1539, ADR 0054 D-2.
 *
 * ⚠️ **This file names no network primitive, and neither does anything else
 * under `game/`** (ADR 0054 D-1.1). The read is planned and decoded here; the
 * bytes arrive through a {@link CorridorArchive}, which the one module outside
 * `game/` that may ask for them — `world-data/corridor-source.ts` — implements
 * with its own single `fetch`. A test's archive is a fake that counts.
 *
 * What a read does, in order:
 *
 * 1. **Plans** the tiles: `corridorTileCover` (#1544) at z15, ±250 m, capped at
 *    {@link CORRIDOR_MAX_TILES}; less every tile that comes within a privacy
 *    zone's widened radius (ADR 0054 D-6.3), marked `privacy-zone` and never
 *    requested. A plan with nothing left to request makes **no request at
 *    all** — not even for the archive's header.
 * 2. **Opens** the archive: its header bounds (a tile outside them is
 *    `outside-archive` and never requested) and its identity.
 * 3. **Reads** at most {@link CORRIDOR_CONCURRENCY} tiles at a time, each
 *    aborted after {@link TILE_TIMEOUT_MS} and the whole after
 *    {@link READ_TIMEOUT_MS}, yielding to the idle callback between tiles.
 *    A tile that is refused (a `DecodeRefusal`, an HTTP error, an abort) is
 *    `refused`: its area is procedural and the rest stands.
 *
 * ⚠️ **Location data** (ADR 0054 D-6.6, ADR 0004 D): every failure is put
 * into words by {@link describeCorridorFailure} alone, which names what failed
 * and never a coordinate or a tile's `x`/`y`.
 */

import type { GeographicPosition } from '@onyourleft/domain';
import {
  BUILDING_FIELD_NAMES,
  BUILDING_FIELD_RULES,
  corridorTileCover,
  decodeTile,
  describeRefusal,
  PITCH_KIND,
  PITCH_SPORTS,
  RAIL_KIND_DETAILS,
  streetNameOf,
  tileBounds,
  tileBox,
  POI_CLASSES,
  SIGNAL_KINDS,
  WATER_LINE_KINDS,
  type Box,
  type BuildingFeature,
  type BuildingFieldName,
  type BuildingFields,
  type CorridorFrame,
  type DecodedStreetFeature,
  type DecodedTile,
  type DecodeRefusal,
  type LandUseFeature,
  type PathFeature,
  type PitchSport,
  type PlaceFeature,
  type RailFeature,
  type SignalFeature,
  type StreetFeature,
  type StreetGrade,
  type TileId,
  type WaterLineFeature,
} from '@onyourleft/map-features';
import type { PrivacyZoneRecord, WorldCorridorTileState } from '@onyourleft/store';

import { TRIM_JITTER_FRACTION } from '../../detail/privacy';
import { paintable } from '../street-names';
import type { CorridorOrigin } from '../terrain';
import { withoutTileCopies } from './tile-copies';

/**
 * How far either side of the route's line the corridor reaches: **250 m**,
 * #1538's P-3, inside ADR 0054 D-2.3's 300 m ceiling.
 */
export const CORRIDOR_HALF_WIDTH_METRES = 250;

/** The most tiles one route's corridor asks for: **600** (P-3). Past it, the world is procedural. */
export const CORRIDOR_MAX_TILES = 600;

/** Tiles in flight at once. */
export const CORRIDOR_CONCURRENCY = 4;

/** A tile that has not arrived in this long is aborted and `refused`. */
export const TILE_TIMEOUT_MS = 15_000;

/** The whole read is abandoned after this long. */
export const READ_TIMEOUT_MS = 120_000;

/**
 * Bumped when the decode, or the fields this keeps, change — so a record kept
 * by an older reader is read again rather than trusted (`records.ts`
 * §`WorldCorridorRecord.readerVersion`). **2** since #1565, which keeps the
 * streets a version-1 record never decoded; **3** since #1632 (ADR 0055
 * D-6.2), which keeps the place points a version-2 record never decoded;
 * **4** since #1789 (ADR 0054's entry of 2026-11-01), which keeps the twelve
 * building fields a version-3 record never decoded; **5** since #2659 (ADR
 * 0054's entry of 2026-11-15), which keeps the water lines a version-4 record
 * never decoded; **6** since #2660, which keeps the railway lines a version-5
 * record never decoded; **7** since #2974 (ADR 0054's entry of 2026-11-21),
 * which keeps the ditches and drains a version-6 record dropped at decode;
 * **8** since #2975 (ADR 0054's entry of 2026-11-21), which keeps each
 * footprint's POI class a version-7 record never decoded; **9** since #2688,
 * which keeps a pitch's sport a version-8 record never decoded. The port
 * trusts a record only at exactly this version, so a version-8 row is read
 * again here, and a version-9 row met by version-8 code is read again there,
 * never decoded as its own: that is #1789's rollback, and #2659's, #2660's,
 * #2974's, #2975's and #2688's, and there is no Dexie schema change. #2974
 * changed no packed field, so the packed version stayed 6 at reader 7; #2975
 * adds one, so it is 7 at reader 8; #2688 adds another, so it is 8 at reader 9.
 * **10** since #3245 (ADR 0100), which keeps a street's name a
 * version-9 record never decoded, so a route kept before it gains its names on
 * its next read; the packed version is 9 at reader 10. **11** since #4365
 * (ADR 0054's entry of 2026-12-14), which keeps the traffic signals a
 * version-10 record never decoded; the packed version is 10 at reader 11.
 */
export const CORRIDOR_READER_VERSION = 11;

/** What the chooser says about the corridor, and what a ride starts from. */
export type CorridorState =
  | {
      readonly kind: 'off';
      readonly why: 'stylised-world' | 'map-tiles-off' | 'no-archive' | 'wrong-schema';
    }
  | { readonly kind: 'reading'; readonly done: number; readonly of: number }
  | {
      readonly kind: 'ready';
      readonly corridor: WorldCorridor;
      /** Some of its tiles could not be loaded (#5076): ridden, not kept, and read again. */
      readonly partial?: true;
    }
  | {
      readonly kind: 'unavailable';
      /**
       * `offline`: nothing came from the host, which refused or did not answer.
       * `partial`: what arrived holds no map, and some of its tiles could not be loaded (#5076). */
      readonly why: 'offline' | 'outside-coverage' | 'refused' | 'partial';
    };

/**
 * A corridor's street — #3245, ADR 0100: a {@link StreetFeature}
 * and, where the tile named it and the glyph atlas can paint it
 * (`street-names.ts` §`paintable`), its mapped `name`. What a route ride
 * paints along the street the route is on (`route-street-names.ts`). Absent
 * otherwise, never `''`. Never logged, sent or exported (ADR 0054 D-3.5).
 */
export interface CorridorStreet extends StreetFeature {
  readonly name?: string;
}

/** One route's map features, in the corridor frame the world is drawn in. */
export interface WorldCorridor {
  readonly routeId: string;
  /** `terrain.ts`' — the route's first point. */
  readonly origin: CorridorOrigin;
  /** Whether map data was read at `(x, z)` in local metres. O(1) and allocation-free. */
  readonly covered: (x: number, z: number) => boolean;
  /**
   * Every covered tile's box in local metres, in route order — what
   * `land-class.ts` §`landClassMask` builds its chunks over (#1546). A z15
   * tile is an exact axis-aligned rectangle in this frame: `x` reads the
   * longitude alone and `z` the latitude alone.
   */
  readonly coveredBoxes: readonly Box[];
  /**
   * #4408: the box a ride that took this corridor up while it was riding keeps
   * out of it (`corridor-outside.ts`, ADR 0116 D-2). Nothing in it is
   * {@link covered}, so most rules need not know: read by `moving-cars.ts`,
   * whose cars are placed wherever a corridor is given, covered or not, and by
   * `settled-ground.ts`, whose ground in it is the ground it was (#4919).
   */
  readonly keptOut?: Box;
  readonly landUse: readonly LandUseFeature[];
  readonly buildings: readonly BuildingFeature[];
  readonly paths: readonly PathFeature[];
  /**
   * #1565: the streets the cross streets are found from (`cross-streets.ts`).
   * #3245: and the names a route ride paints, where a street carries one.
   */
  readonly streets: readonly CorridorStreet[];
  /**
   * #1632: the place points, read only by `urban-class.ts` as a prior
   * (ADR 0055 D-5). Never shown, and never named: a point holds a kind, a
   * detail and a rank. Optional so that a corridor built by hand — a test's,
   * a harness's — needs no edit: absent is none, as an empty list is. Every
   * corridor the product builds ({@link worldCorridorOf}) carries it.
   */
  readonly places?: readonly PlaceFeature[];
  /**
   * #2659: the rivers, streams and canals, read by `land-class.ts` into the
   * ride's mask and by `waterways.ts` from it, for where they cross the route.
   * Optional for {@link places}' reason: absent is none.
   */
  readonly waterLines?: readonly WaterLineFeature[];
  /**
   * #2660: the railway lines, read by `level-crossings.ts` for where one
   * crosses the route at grade. Optional for {@link places}' reason: absent is none.
   */
  readonly rails?: readonly RailFeature[];
  /**
   * #3253: what protects a level crossing, where the map says: lights, gates
   * or both, at a point in local metres. Read by `rail-track.ts`, which
   * stands a crossbuck at every level crossing and adds these only at a
   * crossing a tag is on. Optional for {@link places}' reason: absent is none.
   *
   * ⚠️ **No decoder fills it yet.** `@onyourleft/map-features` keeps a
   * railway's line, detail and grade and no point of it, so every corridor
   * the product builds ({@link worldCorridorOf}) has none and every crossing
   * on a real map is a crossbuck alone. A corridor built by hand, a test's or
   * a harness's, may carry them.
   */
  readonly railCrossings?: readonly RailCrossingTag[];
  /**
   * #4365: the mapped traffic signals, each a kind and a point. Read by
   * `traffic-lights.ts` alone, which stands a light at the roadside where one
   * is near the route — **scenery only**: no simulation, score, announcer or
   * trainer reads them (`traffic-lights.test.ts`). Optional for
   * {@link places}' reason: absent is none.
   */
  readonly signals?: readonly SignalFeature[];
}

/** A level crossing's protection as the map tags it — #3253. A point and two flags, never a name. */
export interface RailCrossingTag {
  readonly x: number;
  readonly z: number;
  /** Flashing lights at the crossing. */
  readonly lights: boolean;
  /** A gate or a barrier across the road. */
  readonly gates: boolean;
}

/** One tile of a corridor, and why it holds what it holds. */
export interface CorridorTile {
  readonly x: number;
  readonly y: number;
  readonly state: WorldCorridorTileState;
}

/** The archive's bounds in degrees, from its header. */
export interface ArchiveBounds {
  readonly west: number;
  readonly south: number;
  readonly east: number;
  readonly north: number;
}

/** What opening the archive found. */
export type ArchiveOpening =
  | {
      readonly kind: 'open';
      /** Its header etag, or a digest of the header when the host sends none. */
      readonly identity: string;
      readonly bounds: ArchiveBounds;
    }
  /** Its metadata does not declare the Protomaps basemap v4 schema: nothing is read. */
  | { readonly kind: 'wrong-schema' };

/**
 * The archive, as the read sees it — implemented by `world-data/corridor-source.ts`
 * and nowhere else in the product.
 *
 * Both methods **throw** for a network failure, an HTTP error, an abort or an
 * over-large decompression, with a {@link CorridorFailure} as the error's
 * `cause` where one is known.
 */
export interface CorridorArchive {
  open(signal: AbortSignal): Promise<ArchiveOpening>;
  /** The tile, decompressed, or `undefined` when the archive holds none. */
  tile(tile: TileId, signal: AbortSignal): Promise<Uint8Array | undefined>;
}

/** Why something in a read failed, without a location in it. */
export type CorridorFailure =
  | { readonly kind: 'refusal'; readonly refusal: DecodeRefusal }
  | { readonly kind: 'http'; readonly status: number }
  | { readonly kind: 'not-a-range' }
  | { readonly kind: 'changed' }
  | { readonly kind: 'too-large'; readonly limit: number }
  | { readonly kind: 'compression' }
  | { readonly kind: 'timeout' }
  | { readonly kind: 'aborted' }
  | { readonly kind: 'network' }
  /** Not asked: the map host refused a little while ago (`map/map-host.ts`). */
  | { readonly kind: 'paused' }
  | { readonly kind: 'store'; readonly name: string };

/**
 * A failure in words, for a log line. ⚠️ **The one formatter** (ADR 0004 D):
 * it is handed no location and so can print none; `corridor.test.ts` walks
 * every variant for the fixture's coordinates and tile ids.
 */
export function describeCorridorFailure(failure: CorridorFailure): string {
  switch (failure.kind) {
    case 'refusal':
      return `Towns from map data: ${describeRefusal(failure.refusal)}`;
    case 'http':
      return `Towns from map data: the archive answered HTTP ${String(failure.status)} for a range.`;
    case 'not-a-range':
      return 'Towns from map data: the archive did not answer with the byte range asked for.';
    case 'changed':
      return 'Towns from map data: the archive changed during the read.';
    case 'too-large':
      return `Towns from map data: a part of the archive is larger than the limit of ${String(failure.limit)} bytes.`;
    case 'compression':
      return 'Towns from map data: a part of the archive uses a compression this does not read.';
    case 'timeout':
      return 'Towns from map data: a part of the archive did not arrive in time.';
    case 'aborted':
      return 'Towns from map data: the read was stopped.';
    case 'network':
      return 'Towns from map data: the archive could not be reached.';
    case 'paused':
      return 'Towns from map data: the archive’s host refused earlier and is not being asked for now.';
    case 'store':
      return `Towns from map data: the corridor could not be kept (${failure.name}).`;
  }
}

/** The {@link CorridorFailure} an error carries, or `network` for one that carries none. */
export function failureOf(error: unknown): CorridorFailure {
  const cause = error instanceof Error ? (error.cause as CorridorFailure | undefined) : undefined;
  if (cause !== undefined && typeof cause === 'object' && 'kind' in cause) return cause;
  if (error instanceof Error && error.name === 'AbortError') return { kind: 'aborted' };
  return { kind: 'network' };
}

/** Whether the host said no, now or a little while ago, rather than not answering. */
function turnedAway(failure: CorridorFailure): boolean {
  return failure.kind === 'http' || failure.kind === 'paused';
}

/**
 * Whether a tile is missing for the moment's sake, and not for what the archive
 * holds there: asked for again, it may come (#5060).
 */
function mayComeYet(failure: CorridorFailure): boolean {
  switch (failure.kind) {
    case 'http':
    case 'paused':
    case 'network':
    case 'timeout':
    case 'changed':
    case 'not-a-range':
      return true;
    default:
      return false;
  }
}

/** An `Error` carrying a {@link CorridorFailure} — what a {@link CorridorArchive} throws. */
export function corridorError(failure: CorridorFailure): Error {
  return new Error(describeCorridorFailure(failure), { cause: failure });
}

// --- The chooser's line ---------------------------------------------------

const PARTLY_LOADED_TEXT = 'Towns from map data: some of the map could not be loaded';

/** The one line the stage chooser shows. It names no place (#1539 behaviour 5). */
export function corridorStateText(state: CorridorState): string {
  switch (state.kind) {
    case 'ready':
      return state.partial === true ? PARTLY_LOADED_TEXT : 'Towns from map data: ready';
    case 'reading':
      return `Towns from map data: reading (${String(state.done)} of ${String(state.of)})`;
    case 'unavailable':
      if (state.why === 'partial') return PARTLY_LOADED_TEXT;
      // #5059: nothing came from the host, which may be limiting this visitor.
      return state.why === 'offline'
        ? 'Towns from map data: the map could not be loaded, so this ride is without them'
        : 'Towns from map data: not available for this route';
    case 'off':
      switch (state.why) {
        case 'map-tiles-off':
          return 'Towns from map data: off, because map tiles are off in Settings';
        case 'stylised-world':
          return 'Towns from map data: off, because the standard world is chosen in Settings';
        case 'no-archive':
          return 'Towns from map data: off, because this build has no map archive';
        case 'wrong-schema':
          return 'Towns from map data: off, because this build’s map archive is not one this reads';
      }
  }
}

// --- Planning -------------------------------------------------------------

/** The corridor frame for a route: its first position, as `terrain.ts` §`corridorOrigin`. */
function frameOf(positions: readonly GeographicPosition[]): CorridorFrame | undefined {
  const first = positions[0];
  return first === undefined ? undefined : { latitude: first.latitude, longitude: first.longitude };
}

/**
 * How far from a zone's centre a tile is skipped: the zone's radius widened
 * by the trim's whole jitter (ADR 0004 B, `detail/privacy.ts`
 * §`TRIM_JITTER_FRACTION`), and by 1% more for the gap between this flat
 * measure and the great-circle one `privacy/boundaries.ts` checks it with.
 */
export function zoneReachMetres(zone: PrivacyZoneRecord): number {
  return zone.radius * (1 + TRIM_JITTER_FRACTION) * 1.01;
}

/**
 * Whether a tile comes within any zone's widened radius. Measured in a frame
 * centred on each zone, so the distance is exact to the projection's error
 * at the zone rather than at the route's start, which may be far away.
 */
export function tileTouchesZone(tile: TileId, zones: readonly PrivacyZoneRecord[]): boolean {
  for (const zone of zones) {
    const frame = { latitude: zone.centre.latitude, longitude: zone.centre.longitude };
    const box = tileBox(frame, tile);
    const dx = Math.max(box.minX, 0, -box.maxX);
    const dz = Math.max(box.minZ, 0, -box.maxZ);
    if (Math.hypot(dx, dz) < zoneReachMetres(zone)) return true;
  }
  return false;
}

/** The tiles a read would ask for, before the archive is opened. */
export interface CorridorPlan {
  readonly frame: CorridorFrame;
  /** Every tile in the cover, in route order, with the ones never to be requested marked. */
  readonly tiles: readonly CorridorTile[];
  /** The ones still to request: `privacy-zone` and `over-cap` are not among them. */
  readonly requestable: readonly TileId[];
}

/**
 * The tile plan for a route — no request is made here.
 *
 * The cover is asked for one tile past the cap, so a route whose corridor is
 * longer than {@link CORRIDOR_MAX_TILES} says so (`over-cap`) rather than
 * silently stopping. A privacy-zone tile counts against the cap: the cap is on
 * the corridor, and a zone does not lengthen it.
 */
export function planCorridor(
  positions: readonly GeographicPosition[],
  zones: readonly PrivacyZoneRecord[],
): CorridorPlan | undefined {
  const frame = frameOf(positions);
  if (frame === undefined) return undefined;
  const cover = corridorTileCover(positions, CORRIDOR_HALF_WIDTH_METRES, CORRIDOR_MAX_TILES + 1);
  const tiles: CorridorTile[] = [];
  const requestable: TileId[] = [];
  cover.forEach((tile, index) => {
    if (index >= CORRIDOR_MAX_TILES) {
      tiles.push({ x: tile.x, y: tile.y, state: 'over-cap' });
    } else if (tileTouchesZone(tile, zones)) {
      tiles.push({ x: tile.x, y: tile.y, state: 'privacy-zone' });
    } else {
      // Provisional: the read decides `covered`, `refused` or `outside-archive`.
      tiles.push({ x: tile.x, y: tile.y, state: 'covered' });
      requestable.push(tile);
    }
  });
  return { frame, tiles, requestable };
}

/** Whether any of a tile lies inside the archive's header bounds. */
export function insideBounds(tile: TileId, bounds: ArchiveBounds): boolean {
  const edges = tileBounds(tile);
  return (
    edges.east > bounds.west &&
    edges.west < bounds.east &&
    edges.north > bounds.south &&
    edges.south < bounds.north
  );
}

// --- Reading --------------------------------------------------------------

/** The features a read decoded, before they are packed. */
export interface CorridorFeatures {
  readonly landUse: readonly LandUseFeature[];
  readonly buildings: readonly BuildingFeature[];
  readonly paths: readonly PathFeature[];
  readonly streets: readonly CorridorStreet[];
  readonly places: readonly PlaceFeature[];
  /**
   * #2659: the rivers, streams and canals. Optional, so that features built by
   * hand — a test's, a level's — need no edit: absent is none. Every read sets it.
   */
  readonly waterLines?: readonly WaterLineFeature[];
  /** #2660: the railway lines. Optional for {@link waterLines}' reason. Every read sets it. */
  readonly rails?: readonly RailFeature[];
  /** #4365: the traffic signals. Optional for {@link waterLines}' reason. Every read sets it. */
  readonly signals?: readonly SignalFeature[];
}

/**
 * One decoded tile's streets, with their road fields — #2896: the open-world
 * street graph is built a tile at a time (`StreetGraph.addTile`), and clips
 * each tile's streets to that tile's own box, so it needs them per tile and
 * not joined as {@link CorridorFeatures.streets} are. The same objects as
 * those, so holding both costs the arrays and nothing more.
 */
export interface TileStreets {
  readonly tile: TileId;
  readonly streets: readonly DecodedStreetFeature[];
}

/**
 * Two reads' features as one, `first`'s before `second`'s in each kind: a
 * block read again for the tiles it missed keeps what it had and gains what
 * the second read brought (`area.ts`, #2990). Here because this module packs
 * and hands over the place points (`places-never-shown.test.ts`).
 */
export function joinCorridorFeatures(
  first: CorridorFeatures,
  second: CorridorFeatures,
): CorridorFeatures {
  return {
    landUse: [...first.landUse, ...second.landUse],
    buildings: [...first.buildings, ...second.buildings],
    paths: [...first.paths, ...second.paths],
    streets: [...first.streets, ...second.streets],
    places: [...first.places, ...second.places],
    waterLines: [...(first.waterLines ?? []), ...(second.waterLines ?? [])],
    rails: [...(first.rails ?? []), ...(second.rails ?? [])],
    signals: [...(first.signals ?? []), ...(second.signals ?? [])],
  };
}

/**
 * A read's features in another frame — #2891: the ridden-block cache keeps a
 * block about its own corner and hands it to a ride drawn about its start
 * (`area.ts` §`reframer`, which makes `to`). Every ring, line and point moves;
 * nothing else changes. Here, as {@link joinCorridorFeatures} is, because this
 * module packs and hands over the place points (`places-never-shown.test.ts`).
 */
export function reframeCorridorFeatures(
  features: CorridorFeatures,
  to: {
    readonly point: (x: number, z: number) => { readonly x: number; readonly z: number };
    readonly line: (line: Float32Array) => Float32Array;
  },
): CorridorFeatures {
  const move = to.line;
  return {
    landUse: features.landUse.map((f) => ({ ...f, rings: f.rings.map(move) })),
    buildings: features.buildings.map((f) => ({ ...f, rings: f.rings.map(move) })),
    paths: features.paths.map((f) => ({ ...f, line: move(f.line) })),
    streets: features.streets.map((f) => ({ ...f, line: move(f.line) })),
    places: features.places.map((f) => ({ ...f, ...to.point(f.x, f.z) })),
    waterLines: (features.waterLines ?? []).map((f) => ({ ...f, line: move(f.line) })),
    rails: (features.rails ?? []).map((f) => ({ ...f, line: move(f.line) })),
    signals: (features.signals ?? []).map((f) => ({ ...f, ...to.point(f.x, f.z) })),
  };
}

/** What {@link readCorridorTiles} came to. */
export type CorridorRead =
  | {
      readonly kind: 'read';
      readonly identity: string;
      readonly tiles: readonly CorridorTile[];
      readonly features: CorridorFeatures;
      /** Every decoded tile's streets, in the plan's order (#2896). */
      readonly tileStreets: readonly TileStreets[];
      /**
       * Whether a tile is missing because the host refused it, could not be
       * reached, was too slow with it or gave something else (#5060), and not
       * for what it held: such a read is ridden, and is not the last word on
       * the route.
       */
      readonly cutShort: boolean;
    }
  | { readonly kind: 'wrong-schema' }
  /** The host refused, so not one tile came back: nothing to keep (#5060). */
  | { readonly kind: 'turned-away' }
  /** The archive could not be opened, or not one tile came back: nothing to keep. */
  | { readonly kind: 'offline' }
  | { readonly kind: 'aborted' };

export interface CorridorReadOptions {
  readonly plan: CorridorPlan;
  readonly archive: CorridorArchive;
  readonly signal: AbortSignal;
  readonly progress: (done: number, of: number) => void;
  /** Between tiles, so decoding never holds the main thread for long. */
  readonly yieldToIdle?: (() => Promise<void>) | undefined;
  /** Where failures are said, in {@link describeCorridorFailure}'s words only. */
  readonly log?: ((line: string) => void) | undefined;
  /**
   * Checked before each request: `true` abandons the read. What a save's
   * background read stops by while a ride records (ADR 0054 D-2.4); a chosen
   * route's read has none (ADR 0116 D-3).
   */
  readonly mustStop?: (() => boolean) | undefined;
  /**
   * #3052, ADR 0096: decode each street's mapped name onto it. The open
   * world's area reader asks for it, and since #3245 (ADR 0100) a
   * route's corridor read (`world-data/corridor-port.ts`). The demo's bake
   * does not, so the published bundle carries no name.
   */
  readonly streetNames?: boolean | undefined;
  /** Test seams for the two timeouts. */
  readonly tileTimeoutMs?: number | undefined;
  readonly readTimeoutMs?: number | undefined;
}

/** A child signal that aborts with its parent or after `ms`. */
function linkedSignal(parent: AbortSignal, ms: number): { signal: AbortSignal; done: () => void } {
  const controller = new AbortController();
  const abort = (): void => {
    controller.abort();
  };
  if (parent.aborted) abort();
  parent.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, ms);
  return {
    signal: controller.signal,
    done: () => {
      clearTimeout(timer);
      parent.removeEventListener('abort', abort);
    },
  };
}

/** The default yield: the next idle period, or the next task where there is no idle callback. */
export function idleYield(): Promise<void> {
  return new Promise((resolve) => {
    const idle = (
      globalThis as {
        requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => void;
      }
    ).requestIdleCallback;
    if (idle === undefined) setTimeout(resolve, 0);
    else idle(() => resolve(), { timeout: 50 });
  });
}

/**
 * Reads a planned corridor through `archive`. Never throws for anything the
 * archive does: each tile's outcome is in its state.
 */
export async function readCorridorTiles(options: CorridorReadOptions): Promise<CorridorRead> {
  const { plan, archive } = options;
  const log = options.log ?? ((): void => undefined);
  const yieldToIdle = options.yieldToIdle ?? idleYield;
  const whole = linkedSignal(options.signal, options.readTimeoutMs ?? READ_TIMEOUT_MS);
  try {
    if (plan.requestable.length === 0) return { kind: 'offline' };
    if (options.mustStop?.() === true) return { kind: 'aborted' };
    let opening: ArchiveOpening;
    try {
      opening = await archive.open(whole.signal);
    } catch (error) {
      const failure = failureOf(error);
      log(describeCorridorFailure(failure));
      if (whole.signal.aborted) return { kind: 'aborted' };
      return { kind: turnedAway(failure) ? 'turned-away' : 'offline' };
    }
    if (opening.kind === 'wrong-schema') return { kind: 'wrong-schema' };

    const states = new Map<number, WorldCorridorTileState>();
    const key = (tile: { x: number; y: number }): number => tile.y * 2 ** 15 + tile.x;
    const queue: TileId[] = [];
    for (const tile of plan.requestable) {
      if (insideBounds(tile, opening.bounds)) queue.push(tile);
      else states.set(key(tile), 'outside-archive');
    }
    // #1651: each tile's features are kept in its own slot and joined in the
    // queue's order at the end, so the features' order is the plan's and not
    // the order the tiles happened to arrive in. Two reads of one archive then
    // pack to the same bytes, which the demo's bake is checked against.
    const decodedTiles: (DecodedTile | undefined)[] = [];
    let done = 0;
    let arrived = 0;
    let refusedByHost = false;
    let cutShort = false;
    const of = queue.length;
    options.progress(done, of);

    const one = async (tile: TileId, index: number): Promise<void> => {
      const own = linkedSignal(whole.signal, options.tileTimeoutMs ?? TILE_TIMEOUT_MS);
      try {
        const bytes = await archive.tile(tile, own.signal);
        arrived += 1;
        if (bytes === undefined) {
          states.set(key(tile), 'outside-archive');
          return;
        }
        await yieldToIdle();
        const decoded = decodeTile(bytes, tile, plan.frame, undefined, {
          streetNames: options.streetNames === true,
        });
        if ('reason' in decoded) {
          states.set(key(tile), 'refused');
          log(describeCorridorFailure({ kind: 'refusal', refusal: decoded }));
          return;
        }
        states.set(key(tile), 'covered');
        decodedTiles[index] = decoded;
      } catch (error) {
        states.set(key(tile), 'refused');
        const failure =
          own.signal.aborted && !whole.signal.aborted
            ? { kind: 'timeout' as const }
            : failureOf(error);
        refusedByHost ||= turnedAway(failure);
        cutShort ||= mayComeYet(failure);
        log(describeCorridorFailure(failure));
      } finally {
        own.done();
        done += 1;
        if (!whole.signal.aborted) options.progress(done, of);
      }
    };

    let next = 0;
    const worker = async (): Promise<void> => {
      while (next < queue.length) {
        if (whole.signal.aborted || options.mustStop?.() === true) return;
        const index = next;
        const tile = queue[index] as TileId;
        next += 1;
        await one(tile, index);
      }
    };
    await Promise.all(Array.from({ length: Math.min(CORRIDOR_CONCURRENCY, of) }, worker));
    if (whole.signal.aborted || options.mustStop?.() === true) return { kind: 'aborted' };
    // Not one tile arrived, and some were asked for: the network is not there,
    // and an all-refused corridor is not worth keeping over a later read.
    if (of > 0 && arrived === 0) return { kind: refusedByHost ? 'turned-away' : 'offline' };

    const landUse: LandUseFeature[] = [];
    const buildings: BuildingFeature[] = [];
    const paths: PathFeature[] = [];
    const streets: CorridorStreet[] = [];
    const places: PlaceFeature[] = [];
    const waterLines: WaterLineFeature[] = [];
    const rails: RailFeature[] = [];
    const signals: SignalFeature[] = [];
    for (const decoded of decodedTiles) {
      if (decoded === undefined) continue;
      for (const feature of decoded.landUse) landUse.push(feature);
      for (const feature of decoded.buildings) buildings.push(feature);
      for (const feature of decoded.paths) paths.push(feature);
      for (const feature of decoded.streets) streets.push(feature);
      for (const feature of decoded.places) places.push(feature);
      for (const feature of decoded.waterLines ?? []) waterLines.push(feature);
      for (const feature of decoded.rails ?? []) rails.push(feature);
      for (const feature of decoded.signals ?? []) signals.push(feature);
    }
    const tiles = plan.tiles.map((tile) => {
      const state = states.get(key(tile));
      return state === undefined ? tile : { x: tile.x, y: tile.y, state };
    });
    const tileStreets: TileStreets[] = [];
    for (const decoded of decodedTiles) {
      if (decoded !== undefined) tileStreets.push({ tile: decoded.tile, streets: decoded.streets });
    }
    return {
      kind: 'read',
      identity: opening.identity,
      tiles,
      features: { landUse, buildings, paths, streets, places, waterLines, rails, signals },
      tileStreets,
      cutShort,
    };
  } finally {
    whole.done();
  }
}

// --- Packing: the store's `features` blob ---------------------------------

/** Centimetres: far finer than a drawn edge, and half the bytes of float32 text. */
const PACK_SCALE = 100;

/**
 * The packed format's version: 2 since #1565 added the streets, 3 since #1632
 * added the places, 4 since #1789 added the building fields, 5 since #2659
 * added the water lines, 6 since #2660 added the railway lines, 7 since #2975
 * added a footprint's POI class, 8 since #2688 added a pitch's sport, 9 since
 * #3245 added a street's name, 10 since #4365 added the traffic signals.
 */
const PACKED_VERSION = 10;

/**
 * #1789: each building field's name in the packed format, short because a
 * corridor holds thousands of footprints. A building packs a `b` object of the
 * fields that are not `null` and no `b` at all when every one is, so a corridor
 * read from an archive that carries none (Protomaps' own build) packs as it
 * did at version 3 but for its `v`.
 */
const PACKED_BUILDING_FIELDS: Readonly<Record<BuildingFieldName, string>> = {
  buildingType: 't',
  levels: 'l',
  roofLevels: 'rl',
  roofShape: 'rs',
  roofOrientation: 'ro',
  roofDirectionDegrees: 'rd',
  wallColour: 'wc',
  roofColour: 'rc',
  wallMaterial: 'wm',
  roofMaterial: 'rm',
  startYear: 'y',
  landmark: 'lm',
};

/** A building's non-`null` fields, by their packed names; `undefined` when there are none. */
function packedBuildingFields(
  building: BuildingFields,
): Readonly<Record<string, string | number>> | undefined {
  let out: Record<string, string | number> | undefined;
  for (const name of BUILDING_FIELD_NAMES) {
    const value = building[name];
    if (value === null) continue;
    out ??= {};
    out[PACKED_BUILDING_FIELDS[name]] = value;
  }
  return out;
}

/**
 * A building's fields from its packed `b`. Each value is held to its rule
 * again — an enum to the decoder's own list, a number to a finite number —
 * and anything else is `null`, so a blob edited on the device cannot put a
 * string into the plan.
 */
function buildingFieldsOfPacked(
  packed: Readonly<Record<string, unknown>> | undefined,
): BuildingFields {
  const out: Record<string, string | number | null> = {};
  for (const name of BUILDING_FIELD_NAMES) {
    const value = packed?.[PACKED_BUILDING_FIELDS[name]];
    const rule = BUILDING_FIELD_RULES[name];
    out[name] =
      rule.kind === 'enum'
        ? (rule.values as readonly unknown[]).includes(value)
          ? (value as string)
          : null
        : typeof value === 'number' && Number.isFinite(value)
          ? value
          : null;
  }
  return out as unknown as BuildingFields;
}

/**
 * The most characters of a street's name that are kept: **48**, the decoder's
 * own bound (`@onyourleft/map-features` §`STREET_NAME_MAX_CHARS`).
 */
const STREET_NAME_KEPT_CHARS = 48;

/**
 * #3245, ADR 0100: a street's name as packed and as read back — a string the
 * glyph atlas can paint whole (`street-names.ts` §`paintable`, which holds no
 * control, bidirectional or zero-width character) of 1 to
 * {@link STREET_NAME_KEPT_CHARS} characters, trimmed — or nothing. A name the
 * atlas cannot paint is never drawn on a route ride, so it is not kept.
 */
function keptStreetName<Key extends 'n' | 'name'>(
  key: Key,
  name: unknown,
): Partial<Record<Key, string>> {
  if (typeof name !== 'string') return {};
  const text = name.trim();
  const length = Array.from(text).length;
  if (length === 0 || length > STREET_NAME_KEPT_CHARS || !paintable(text)) return {};
  return { [key]: text } as Partial<Record<Key, string>>;
}

/**
 * #2975: a footprint's POI class from its packed `p`, as the decoder's own
 * constant, or nothing — so a blob edited on the device cannot put another
 * string into the plan.
 */
function poiOfPacked(packed: unknown): Pick<BuildingFeature, 'poi'> {
  const poi = POI_CLASSES.find((each) => each === packed);
  return poi === undefined ? {} : { poi };
}

interface PackedFeatures {
  readonly v: typeof PACKED_VERSION;
  /** `sp` is a pitch's sport (#2688), absent on every polygon with none. */
  readonly landUse: readonly {
    layer: 'landuse' | 'water';
    kind: string;
    sp?: PitchSport;
    rings: number[][];
  }[];
  readonly buildings: readonly {
    kind: 'building' | 'building_part';
    h: number | null;
    mh: number | null;
    /** #1789: the building fields that are not `null`, by their packed names. */
    b?: Readonly<Record<string, string | number>>;
    /**
     * #2975: its POI class. Absent where it has none, as `b` is, so a corridor
     * read where no POI is matched packs as it did at version 6 but for its `v`.
     */
    p?: string;
    rings: number[][];
  }[];
  readonly paths: readonly { kind: string; detail: string; line: number[] }[];
  /**
   * `g` is the street's grade (#1565); a record without one is read as at grade.
   * `n` is its name (#3245, ADR 0100), absent where it has none the atlas can
   * paint, so a corridor read with no names packs as it did at version 8 but
   * for its `v`.
   */
  readonly streets: readonly {
    kind: string;
    detail: string;
    g?: StreetGrade;
    n?: string;
    line: number[];
  }[];
  /** #1632: a place's kind, detail, rank and point (`x`, `z` in centimetres). */
  readonly places: readonly {
    kind: PlaceFeature['kind'];
    detail: PlaceFeature['kindDetail'];
    rank: number;
    x: number;
    z: number;
  }[];
  /**
   * #2659: a river's, a stream's or a canal's kind and line. Absent where a
   * corridor has none, as a building's `b` is, so a corridor with no water
   * lines packs as it did at version 4 but for its `v`.
   */
  readonly waterLines?: readonly { kind: WaterLineFeature['kind']; line: number[] }[];
  /**
   * #2660: a railway line's detail, grade and line. Absent where a corridor has
   * none, as {@link waterLines} are, so a corridor with no railway packs as it
   * did at version 5 but for its `v`.
   */
  readonly rails?: readonly { detail: RailFeature['kindDetail']; g: StreetGrade; line: number[] }[];
  /**
   * #4365: a traffic signal's kind and point (`x`, `z` in centimetres). Absent
   * where a corridor has none, as {@link rails} are, so a corridor with no
   * signal packs as it did at version 9 but for its `v`.
   */
  readonly signals?: readonly { kind: SignalFeature['kind']; x: number; z: number }[];
}

const toInts = (values: Float32Array): number[] =>
  Array.from(values, (value) => Math.round(value * PACK_SCALE));
const fromInts = (values: readonly number[]): Float32Array =>
  Float32Array.from(values, (value) => value / PACK_SCALE);

/**
 * Every byte a stream yields, in one array. Read here rather than through a
 * fetch-API body, so this module names no HTTP type
 * (`camera/analysis-boundary.test.ts`): it is not a transport.
 */
export async function streamBytes(
  stream: ReadableStream<Uint8Array>,
): Promise<Uint8Array<ArrayBuffer>> {
  const reader = stream.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    total += value.byteLength;
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.byteLength;
  }
  return out;
}

/**
 * Gzip, with the header's two machine-dependent fields fixed — #1651.
 *
 * RFC 1952 §2.3.1: bytes 4–7 are the modification time and byte 9 the
 * operating system that wrote the stream. `CompressionStream` writes a zero
 * time, but its OS byte is zlib's `OS_CODE` for the platform it was built on —
 * **19 on macOS, 3 on Linux** — so the same features packed on a laptop and on
 * a CI runner differed in one byte. Both are set here: the time to 0 ("none")
 * and the OS to 255 ("unknown"). Neither is covered by the CRC, which is over
 * the data, and no reader acts on either.
 */
export async function gzipBytes(bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  const out = await streamBytes(
    new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip')),
  );
  out.fill(0, 4, 8);
  out[9] = 0xff;
  return out;
}

/** The decompressed bytes of a gzip stream. */
export async function gunzipBytes(
  bytes: Uint8Array<ArrayBuffer>,
): Promise<Uint8Array<ArrayBuffer>> {
  return streamBytes(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')));
}

/** The JSON value of a corridor's features as they are packed: what the store's blob holds. */
export type PackedCorridorFeatures = PackedFeatures;

/** The features in their packed shape, before compression — the store's and the demo's (#1651). */
export function packedCorridorFeatures(features: CorridorFeatures): PackedCorridorFeatures {
  return {
    v: PACKED_VERSION,
    landUse: features.landUse.map((f) => ({
      layer: f.layer,
      kind: f.kind,
      ...(f.sport === undefined ? {} : { sp: f.sport }),
      rings: f.rings.map(toInts),
    })),
    buildings: features.buildings.map((f) => {
      const fields = packedBuildingFields(f);
      return {
        kind: f.kind,
        h: f.heightMetres,
        mh: f.minHeightMetres,
        ...(fields === undefined ? {} : { b: fields }),
        ...(f.poi === undefined ? {} : { p: f.poi }),
        rings: f.rings.map(toInts),
      };
    }),
    paths: features.paths.map((f) => ({
      kind: f.kind,
      detail: f.kindDetail,
      line: toInts(f.line),
    })),
    streets: features.streets.map((f) => ({
      kind: f.kind,
      detail: f.kindDetail,
      g: f.grade,
      ...keptStreetName('n', f.name),
      line: toInts(f.line),
    })),
    places: features.places.map((f) => ({
      kind: f.kind,
      detail: f.kindDetail,
      rank: f.populationRank,
      x: Math.round(f.x * PACK_SCALE),
      z: Math.round(f.z * PACK_SCALE),
    })),
    ...(features.waterLines === undefined || features.waterLines.length === 0
      ? {}
      : {
          waterLines: features.waterLines.map((f) => ({ kind: f.kind, line: toInts(f.line) })),
        }),
    ...(features.rails === undefined || features.rails.length === 0
      ? {}
      : {
          rails: features.rails.map((f) => ({
            detail: f.kindDetail,
            g: f.grade,
            line: toInts(f.line),
          })),
        }),
    ...(features.signals === undefined || features.signals.length === 0
      ? {}
      : {
          signals: features.signals.map((f) => ({
            kind: f.kind,
            x: Math.round(f.x * PACK_SCALE),
            z: Math.round(f.z * PACK_SCALE),
          })),
        }),
  };
}

/** The features as the store keeps them: gzip over JSON, coordinates in centimetres. */
export async function packCorridorFeatures(features: CorridorFeatures): Promise<Blob> {
  const json = new TextEncoder().encode(JSON.stringify(packedCorridorFeatures(features)));
  return new Blob([await gzipBytes(json)], { type: 'application/gzip' });
}

/** Reads back what {@link packCorridorFeatures} packed. Throws for a blob it did not write. */
export async function unpackCorridorFeatures(blob: Blob): Promise<CorridorFeatures> {
  const json = await gunzipBytes(new Uint8Array(await blob.arrayBuffer()));
  return corridorFeaturesOfPacked(
    JSON.parse(new TextDecoder().decode(json)) as PackedCorridorFeatures,
  );
}

/** The packed format of a ridden block's per-tile streets (#2891): its first version. */
const PACKED_STREETS_VERSION = 1;

/** What {@link packTileStreets} packs: each tile, and each of its streets with its road fields. */
interface PackedTileStreets {
  readonly v: typeof PACKED_STREETS_VERSION;
  readonly tiles: readonly {
    readonly x: number;
    readonly y: number;
    /**
     * `g` grade, `o` oneway, `a` access, `l` is-link, and `n` the street's
     * name, absent where it has none (ADR 0098).
     */
    readonly streets: readonly {
      kind: string;
      detail: string;
      g: StreetGrade;
      o: DecodedStreetFeature['oneway'];
      a: DecodedStreetFeature['access'];
      l: boolean;
      n?: string;
      line: number[];
    }[];
  }[];
}

/**
 * A block's per-tile streets as the ridden-block cache keeps them (#2891):
 * gzip over JSON, coordinates in centimetres, as {@link packCorridorFeatures}.
 * **With each street's name** (ADR 0098, the owner's ruling of 2026-11-25, in
 * part superseding ADR 0096 D-1.4), so a block read from the cache names its
 * streets on the road and in the junction prompt as a fresh read does. ⚠️ The
 * name is kept in this one store, on the device: it is never logged, never
 * sent to an instance, never exported, and it is erased with the athlete.
 */
export async function packTileStreets(streets: readonly TileStreets[]): Promise<Blob> {
  const packed: PackedTileStreets = {
    v: PACKED_STREETS_VERSION,
    tiles: streets.map((each) => ({
      x: each.tile.x,
      y: each.tile.y,
      streets: each.streets.map((f) => ({
        kind: f.kind,
        detail: f.kindDetail,
        g: f.grade,
        o: f.oneway,
        a: f.access,
        l: f.isLink,
        ...(f.name === undefined ? {} : { n: f.name }),
        line: toInts(f.line),
      })),
    })),
  };
  const json = new TextEncoder().encode(JSON.stringify(packed));
  return new Blob([await gzipBytes(json)], { type: 'application/gzip' });
}

/**
 * Reads back what {@link packTileStreets} packed, each road field held to the
 * decoder's own values again, and each name to the decoder's own rules
 * (`@onyourleft/map-features` §`streetNameOf`, ADR 0096 D-1.3), so a blob
 * edited on the device cannot put another string into the street graph, the
 * road or the prompt. Throws for a blob it did not write.
 */
export async function unpackTileStreets(blob: Blob): Promise<TileStreets[]> {
  const json = await gunzipBytes(new Uint8Array(await blob.arrayBuffer()));
  const packed = JSON.parse(new TextDecoder().decode(json)) as PackedTileStreets;
  if (packed.v !== PACKED_STREETS_VERSION || !Array.isArray(packed.tiles)) {
    throw new Error('riddenBlocks.streets: not a version this reads');
  }
  // \`Array.isArray\` narrows a readonly array to \`any[]\`: the type is said again.
  const tiles: PackedTileStreets['tiles'] = packed.tiles;
  return tiles.map((tile): TileStreets => {
    if (!Number.isSafeInteger(tile.x) || !Number.isSafeInteger(tile.y)) {
      throw new Error('riddenBlocks.streets: a tile that is not one');
    }
    return {
      tile: { z: 15, x: tile.x, y: tile.y },
      streets: tile.streets.map((f) => {
        const name = streetNameOf(f.n);
        return {
          kind: typeof f.kind === 'string' ? f.kind : '',
          kindDetail: typeof f.detail === 'string' ? f.detail : '',
          grade: f.g === 'bridge' || f.g === 'tunnel' ? f.g : 'ground',
          oneway: f.o === 'with-line' || f.o === 'against-line' ? f.o : 'no',
          access: f.a === 'no' || f.a === 'private' ? f.a : 'open',
          isLink: f.l === true,
          ...(name === undefined ? {} : { name }),
          line: fromInts(f.line),
        };
      }),
    };
  });
}

/** The features a packed value holds. Throws for one that is not a version this reads. */
export function corridorFeaturesOfPacked(packed: PackedCorridorFeatures): CorridorFeatures {
  if (packed.v !== PACKED_VERSION) {
    throw new Error('worldCorridors.features: not a version this reads');
  }
  return {
    landUse: packed.landUse.map((f) => ({
      layer: f.layer,
      kind: f.kind,
      // #2688: held to the decoder's rule again — a pitch's, and one of its sports.
      ...(f.layer === 'landuse' &&
      f.kind === PITCH_KIND &&
      (PITCH_SPORTS as readonly unknown[]).includes(f.sp)
        ? { sport: f.sp }
        : {}),
      rings: f.rings.map(fromInts),
    })),
    buildings: packed.buildings.map((f) => ({
      kind: f.kind,
      heightMetres: f.h,
      minHeightMetres: f.mh,
      ...buildingFieldsOfPacked(f.b),
      // #2975: held to the decoder's own classes again, as a building field is.
      ...poiOfPacked(f.p),
      rings: f.rings.map(fromInts),
    })),
    paths: packed.paths.map((f) => ({
      kind: f.kind,
      kindDetail: f.detail,
      line: fromInts(f.line),
    })),
    streets: packed.streets.map((f) => ({
      kind: f.kind,
      kindDetail: f.detail,
      grade: f.g === 'bridge' || f.g === 'tunnel' ? f.g : 'ground',
      // #3245: held to the packing rule again, so a blob edited on the device
      // cannot put another string on the road.
      ...keptStreetName('name', f.n),
      line: fromInts(f.line),
    })),
    places: packed.places.map((f) => ({
      kind: f.kind,
      kindDetail: f.detail,
      populationRank: f.rank,
      x: f.x / PACK_SCALE,
      z: f.z / PACK_SCALE,
    })),
    // Held to the decoder's own kinds again: a blob edited on the device
    // cannot put another string into the world.
    waterLines: (packed.waterLines ?? [])
      .filter((f) => (WATER_LINE_KINDS as readonly string[]).includes(f.kind))
      .map((f) => ({ kind: f.kind, line: fromInts(f.line) })),
    // #2660: held to the decoder's own details and grades again, as the water lines are.
    rails: (packed.rails ?? [])
      .filter((f) => (RAIL_KIND_DETAILS as readonly string[]).includes(f.detail))
      .map((f) => ({
        kindDetail: f.detail,
        grade: f.g === 'bridge' || f.g === 'tunnel' ? f.g : 'ground',
        line: fromInts(f.line),
      })),
    // #4365: held to the decoder's own kinds again, and to a finite point.
    signals: (packed.signals ?? [])
      .filter(
        (f) =>
          (SIGNAL_KINDS as readonly string[]).includes(f.kind) &&
          Number.isFinite(f.x) &&
          Number.isFinite(f.z),
      )
      .map((f) => ({ kind: f.kind, x: f.x / PACK_SCALE, z: f.z / PACK_SCALE })),
  };
}

// --- The corridor a ride is handed ----------------------------------------

const METRES_PER_DEGREE_LATITUDE = 111_320;
const TILES = 2 ** 15;

/**
 * Whether map data was read at a point: the point's z15 tile, looked up in a
 * set of numeric keys. No allocation per call — a `Set<number>` lookup boxes
 * nothing — and O(1).
 */
export function coveredLookup(
  origin: CorridorFrame,
  tiles: readonly CorridorTile[],
): (x: number, z: number) => boolean {
  const covered = new Set<number>();
  for (const tile of tiles) if (tile.state === 'covered') covered.add(tile.y * TILES + tile.x);
  const metresPerDegreeLongitude =
    METRES_PER_DEGREE_LATITUDE * Math.cos((origin.latitude * Math.PI) / 180);
  return (x, z) => {
    // The inverse of `projection.ts` §`localMetres`: x is metres WEST.
    const longitude = origin.longitude - x / metresPerDegreeLongitude;
    const latitude = origin.latitude + z / METRES_PER_DEGREE_LATITUDE;
    const column = Math.floor(((longitude + 180) / 360) * TILES);
    const radians = (latitude * Math.PI) / 180;
    const row = Math.floor(((1 - Math.asinh(Math.tan(radians)) / Math.PI) / 2) * TILES);
    return covered.has(row * TILES + column);
  };
}

/**
 * The corridor a ride is handed, from what was read or kept. #3047: with each
 * building two tiles' buffers both carry held once (`tile-copies.ts`), so a
 * corridor kept before the fix is mended as it is handed over.
 */
export function worldCorridorOf(
  routeId: string,
  origin: CorridorOrigin,
  tiles: readonly CorridorTile[],
  features: CorridorFeatures,
): WorldCorridor {
  return {
    routeId,
    origin,
    covered: coveredLookup(origin, tiles),
    coveredBoxes: tiles
      .filter((tile) => tile.state === 'covered')
      .map((tile) => tileBox(origin, { z: 15, x: tile.x, y: tile.y })),
    landUse: features.landUse,
    buildings: withoutTileCopies(features.buildings),
    paths: features.paths,
    streets: features.streets,
    places: features.places,
    waterLines: features.waterLines ?? [],
    rails: features.rails ?? [],
    signals: features.signals ?? [],
  };
}
