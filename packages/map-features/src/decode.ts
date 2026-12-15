// SPDX-License-Identifier: Apache-2.0

import { DEFAULT_DECODE_LIMITS, type DecodeLimits } from './limits';
import {
  longitudeAtColumn,
  latitudeAtRow,
  METRES_PER_DEGREE_LATITUDE,
  TILES_AT_Z15,
} from './projection';
import {
  bytesEqualAscii,
  Malformed,
  ProtoReader,
  WIRE_BYTES,
  WIRE_FIXED32,
  WIRE_FIXED64,
  WIRE_VARINT,
} from './protobuf';
import {
  BUILDING_FIELD_NAMES,
  BUILDING_FIELD_RULES,
  BUILDING_KINDS,
  CLOSED_ACCESS_VALUES,
  COORDINATE_BUFFER_EXTENTS,
  EARTH_LAYER,
  FOOTWAY_KIND,
  FOOTWAY_KIND_DETAILS,
  KEY_ACCESS,
  KEY_HEIGHT,
  KEY_IS_BRIDGE,
  KEY_IS_LINK,
  KEY_NAME,
  KEY_IS_TUNNEL,
  KEY_KIND,
  KEY_KIND_DETAIL,
  KEY_MIN_HEIGHT,
  KEY_ONEWAY,
  KEY_POPULATION_RANK,
  KEY_SPORT,
  PITCH_KIND,
  PITCH_SPORTS,
  LAYER_GEOMETRY_TYPES,
  LAYER_KEPT_GEOMETRIES,
  MAX_EXTENT,
  MAX_HEIGHT_METRES,
  MAX_KIND_LENGTH,
  MAX_POPULATION_RANK,
  MIN_EXTENT,
  MIN_POPULATION_RANK,
  MVT_VERSION,
  NO_ROAD_FIELDS,
  ONEWAY_VALUES,
  OPEN_ACCESS_VALUES,
  OTHER_ROAD_KIND,
  OTHER_STREET_KIND_DETAILS,
  PLACE_KIND_DETAILS,
  PLACE_KINDS,
  POI_CLASS_OF_KIND,
  READ_LAYERS,
  RAIL_KIND,
  RAIL_KIND_DETAILS,
  SIGNAL_KINDS,
  STREET_KINDS,
  STREET_NAME_MAX_BYTES,
  STREET_NAME_MAX_CHARS,
  WATER_LINE_KINDS,
  GEOMETRY_LINE,
  type BuildingFieldRule,
  type ReadLayer,
} from './schema';
import { matchPoisToBuildings, type PoiPoint } from './poi-match';
import type {
  BuildingFeature,
  BuildingFields,
  CorridorFrame,
  DecodedPathFeature,
  DecodedStreetFeature,
  DecodedTile,
  DecodeOptions,
  DecodeRefusal,
  LandUseFeature,
  PitchSport,
  PlaceFeature,
  RailFeature,
  Ring,
  SignalFeature,
  StreetAccess,
  StreetGrade,
  StreetOneway,
  TileId,
  WaterLineFeature,
} from './types';

/**
 * Decodes one z15 Protomaps v4 vector tile into bounded, typed features in the
 * corridor frame's local metres (#1544).
 *
 * `bytes` is the tile **already decompressed**: this package names no
 * decompressor, as it names no network. The result is either the features or
 * a {@link DecodeRefusal} — **never a throw** for anything the bytes contain.
 * A hostile tile is refused, inside the bounds of `limits`:
 *
 * - its size, before anything is read;
 * - every read layer's feature count, before any feature is decoded — the
 *   layers are framed first and their features counted by skipping;
 * - vertices, a feature and the tile, by a counting pass over every read
 *   layer's geometry before any of it is decoded: each command's count is
 *   checked **before** its parameters are skipped, so a feature claiming a
 *   million `LineTo`s costs one comparison and the output is never larger
 *   than `maxVerticesPerTile` vertices;
 * - rings a polygon, as each ring closes.
 *
 * Only the layers {@link READ_LAYERS} names are decoded; every other layer is
 * skipped by its length after its name is compared. Of those, only `kind`,
 * `kind_detail`, `height`, `min_height`, `is_bridge` and `is_tunnel` are ever
 * looked at — in `places`, only `kind`, `kind_detail` and `population_rank`
 * (#1632, ADR 0055 D-3), so a place's name, `wikidata` or `population` is
 * never turned into a value (`schema.ts`); and in `buildings`, since #1789,
 * the twelve keys of `schema.ts` §`BUILDING_FIELD_RULES` too, each value
 * whitelisted or clamped, and `null` where it cannot be. A building field
 * never refuses a tile and never drops a footprint. In `roads`, since #2892
 * (ADR 0091 D-2), `oneway`, `access` and `is_link` too, each compared with
 * `schema.ts`' lists and kept on a street as a constant of the decoder's own;
 * a value the lists do not name is the field's default, counted in
 * `roadValuesDefaulted`, and never refuses a tile or drops a street. Since
 * #3052 (ADR 0096), and only when the caller passes `streetNames: true`, a
 * street's `name` too: strict UTF-8, bounded, cleaned of every control and
 * bidirectional character, and kept on the street alone.
 *
 * `places` is read up to `limits.maxPlacesPerTile` points and no further: the
 * decoder stops there rather than refusing the tile.
 *
 * `pois` (#2975, ADR 0054's entry of 2026-11-21) is looked up for `kind`
 * alone — never a name, a brand, `kind_detail` or an id — and a point whose
 * kind `schema.ts` §`POI_CLASS_OF_KIND` names is matched to the footprint it
 * falls in (`poi-match.ts`), up to `limits.maxPoisPerTile` points and no
 * further. The points themselves are not returned: a footprint's `poi` is all
 * that is kept of one.
 *
 * Since #4365 (ADR 0054's entry of 2026-12-14) a `pois` point whose `kind` is
 * one of `schema.ts` §`SIGNAL_KINDS` is the exception: it is returned, as its
 * kind and its point and nothing else, in `signals`, up to
 * `limits.maxSignalsPerTile` and no further — and only where the point lies in
 * the tile itself, not its buffer, so a signal near a tile's edge, which the
 * archive writes into both tiles, is kept once.
 *
 * The frame is the game's (`projection.ts`), and the output is `Float32Array`:
 * float32 spacing is about 4 mm at 50 km from the origin and about 3 cm at a few
 * hundred km, which a long corridor can reach. That is far finer than a drawn
 * edge, so it is harmless for drawing and not a survey-grade position.
 */
export function decodeTile(
  bytes: Uint8Array,
  tile: TileId,
  origin: CorridorFrame,
  limits: DecodeLimits = DEFAULT_DECODE_LIMITS,
  options: DecodeOptions = {},
): DecodedTile | DecodeRefusal {
  if (
    tile.z !== 15 ||
    !Number.isInteger(tile.x) ||
    !Number.isInteger(tile.y) ||
    tile.x < 0 ||
    tile.y < 0 ||
    tile.x >= TILES_AT_Z15 ||
    tile.y >= TILES_AT_Z15
  ) {
    // A caller's error, not the tile's: the id comes from `corridorTileCover`.
    // The message names the constraint and never the values (ADR 0004 D).
    throw new RangeError('decodeTile: the tile id is not a z15 tile');
  }
  if (bytes.length > limits.maxBytes) {
    return { reason: 'too-large', bytes: bytes.length, limit: limits.maxBytes };
  }
  const state: DecodeState = {
    scratch: new Int32Array(256),
    layer: null,
    tileVertices: 0,
    footwayGrades: options.footwayGrades === true,
  };
  try {
    return decodeChecked(bytes, tile, origin, limits, state, options.streetNames === true);
  } catch (error) {
    if (error instanceof Refused) return error.refusal;
    if (error instanceof Malformed) return { reason: 'malformed', layer: state.layer };
    throw error;
  }
}

/**
 * A refusal raised from deep inside the walk, caught by {@link decodeTile}.
 * Plain fields here and in {@link Projector}, not parameter properties:
 * `demo:bake` runs this file under Node's type stripping, which refuses
 * syntax that emits code (#1931).
 */
class Refused extends Error {
  readonly refusal: DecodeRefusal;

  constructor(refusal: DecodeRefusal) {
    super(refusal.reason);
    this.refusal = refusal;
  }
}

interface DecodeState {
  /** One scratch buffer for the part being read, shared by every feature; grown by doubling. */
  scratch: Int32Array;
  /** The read layer being decoded, for a `malformed` refusal. Only ever a {@link ReadLayer}. */
  layer: ReadLayer | null;
  tileVertices: number;
  /** #4343: whether each footway carries its grade (`DecodeOptions.footwayGrades`). */
  readonly footwayGrades: boolean;
}

/** A read layer, framed: where its parts are, before any feature is decoded. */
interface FramedLayer {
  readonly name: ReadLayer;
  readonly extent: number;
  readonly features: Uint32Array; // start, end pairs
  readonly values: Uint32Array; // start, end pairs
  readonly keyCount: number;
  readonly keys: {
    kind: number;
    kindDetail: number;
    height: number;
    minHeight: number;
    isBridge: number;
    isTunnel: number;
    populationRank: number;
    /** #2688: `sport`'s key index, in `landuse` only; `-1` for none. */
    sport: number;
    /** #1789: the key index of each building field, in `BUILDING_FIELD_NAMES` order; `-1` for none. */
    fields: Int32Array;
    /** #2892: the road fields' key indices, matched in `roads` alone; `-1` for none. */
    oneway: number;
    access: number;
    isLink: number;
    /** #3052: `name`'s key index, in `roads` and only when names were asked for; `-1` for none. */
    name: number;
  };
  /** Decoded values by index, filled as features ask for them. */
  readonly identifiers: Map<number, string | null>;
  readonly heights: Map<number, number | null>;
  readonly flags: Map<number, boolean>;
  readonly ranks: Map<number, number | null>;
  /** #1789: building field values, keyed `index · FIELD_SLOTS + slot`. */
  readonly fieldValues: Map<number, string | number | null>;
  /** #2892: road field values, keyed `index · ROAD_SLOTS + slot`. */
  readonly roadValues: Map<number, RoadReading>;
  /** #3052: street names by value index. */
  readonly names: Map<number, string | null>;
}

/** The road fields' slots (#2892), for {@link FramedLayer.roadValues}' key. */
const ROAD_SLOT_ONEWAY = 0;
const ROAD_SLOT_ACCESS = 1;
const ROAD_SLOT_IS_LINK = 2;
const ROAD_SLOTS = 3;

/**
 * One road field's value as read (#2892): the value, or the field's default,
 * and whether the tile's value was one the lists name. A value of
 * `undefined` is never one: it is always a constant of the decoder's own.
 */
interface RoadReading {
  readonly value: StreetOneway | StreetAccess | boolean;
  readonly recognised: boolean;
}

/** The building fields' slots: one per name in `BUILDING_FIELD_NAMES`. */
const FIELD_SLOTS = BUILDING_FIELD_NAMES.length;

function decodeChecked(
  bytes: Uint8Array,
  tile: TileId,
  origin: CorridorFrame,
  limits: DecodeLimits,
  state: DecodeState,
  streetNames: boolean,
): DecodedTile | DecodeRefusal {
  // 1. Frame the tile: the layers, by name, with no layer's body decoded.
  const reader = new ProtoReader(bytes, 0, bytes.length);
  const found = new Map<ReadLayer, { start: number; end: number }>();
  let sawEarth = false;
  while (!reader.atEnd()) {
    const tag = reader.uint32();
    if (tag >>> 3 === 3) {
      if ((tag & 7) !== WIRE_BYTES) throw new Malformed();
      const range = reader.bytes();
      const name = layerName(bytes, range.start, range.end);
      if (name === EARTH_LAYER) sawEarth = true;
      else if (name !== null) {
        if (found.has(name)) {
          state.layer = name;
          throw new Malformed();
        }
        found.set(name, range);
      }
    } else {
      reader.skip(tag & 7);
    }
  }
  if (!sawEarth && !found.has('water')) return { reason: 'wrong-schema' };

  // 2. Frame every read layer and count its features: the feature limit is
  // held for all six before any feature of any of them is decoded.
  const framed: FramedLayer[] = [];
  for (const name of READ_LAYERS) {
    const range = found.get(name);
    if (range === undefined) continue;
    state.layer = name;
    framed.push(frameLayer(bytes, name, range.start, range.end, limits, streetNames));
  }

  // 3. Count every read layer's vertices, before any feature is decoded or
  // anything is allocated for one.
  for (const layer of framed) {
    state.layer = layer.name;
    countVertices(bytes, layer, limits, state);
  }

  // 4. Decode. Every count the walk meets has already been admitted.
  const landUse: LandUseFeature[] = [];
  const buildings: BuildingFeature[] = [];
  const paths: DecodedPathFeature[] = [];
  const streets: DecodedStreetFeature[] = [];
  const places: PlaceFeature[] = [];
  const waterLines: WaterLineFeature[] = [];
  const rails: RailFeature[] = [];
  const pois: PoiPoint[] = [];
  const signals: SignalFeature[] = [];
  const counts = { roadValuesDefaulted: 0 };
  for (const layer of framed) {
    state.layer = layer.name;
    const project = new Projector(tile, origin, layer.extent);
    for (let f = 0; f < layer.features.length; f += 2) {
      // ADR 0055 D-2.5: the decoder stops at the bound, and the rest of the
      // layer is never decoded.
      if (layer.name === 'places' && places.length >= limits.maxPlacesPerTile) break;
      // #2975: and at its own bound for POIs, never refusing the tile — #4365:
      // once the signals' bound is reached too, since both are read from `pois`.
      if (
        layer.name === 'pois' &&
        pois.length >= limits.maxPoisPerTile &&
        signals.length >= limits.maxSignalsPerTile
      ) {
        break;
      }
      decodeFeature(
        bytes,
        layer,
        layer.features[f] as number,
        layer.features[f + 1] as number,
        project,
        limits,
        state,
        { landUse, buildings, paths, streets, places, waterLines, rails, pois, signals },
        counts,
      );
    }
  }
  state.layer = null;
  return {
    tile,
    landUse,
    buildings: matchPoisToBuildings(buildings, pois, limits.maxPoiMatchWork),
    paths,
    streets,
    places,
    waterLines,
    rails,
    signals,
    roadValuesDefaulted: counts.roadValuesDefaulted,
  };
}

/** The layer's name if it is one this package reads or checks for, else `null`. Never decodes it. */
function layerName(bytes: Uint8Array, start: number, end: number): ReadLayer | 'earth' | null {
  const reader = new ProtoReader(bytes, start, end);
  let name: ReadLayer | 'earth' | null = null;
  let named = false;
  while (!reader.atEnd()) {
    const tag = reader.uint32();
    if (tag >>> 3 === 1) {
      if ((tag & 7) !== WIRE_BYTES || named) throw new Malformed();
      named = true;
      const range = reader.bytes();
      if (bytesEqualAscii(bytes, range.start, range.end, EARTH_LAYER)) name = 'earth';
      for (const candidate of READ_LAYERS) {
        if (bytesEqualAscii(bytes, range.start, range.end, candidate)) name = candidate;
      }
    } else {
      reader.skip(tag & 7);
    }
  }
  if (!named) throw new Malformed();
  return name;
}

function frameLayer(
  bytes: Uint8Array,
  name: ReadLayer,
  start: number,
  end: number,
  limits: DecodeLimits,
  streetNames = false,
): FramedLayer {
  // First pass: count, so nothing is allocated for a layer over its limit.
  let featureCount = 0;
  let valueCount = 0;
  let version: number | null = null;
  let extent = 4096;
  const counter = new ProtoReader(bytes, start, end);
  while (!counter.atEnd()) {
    const tag = counter.uint32();
    const field = tag >>> 3;
    const wire = tag & 7;
    if (field === 2 || field === 3 || field === 4) {
      if (wire !== WIRE_BYTES) throw new Malformed();
      counter.bytes();
      if (field === 2) featureCount++;
      if (field === 4) valueCount++;
    } else if (field === 15 || field === 5) {
      if (wire !== WIRE_VARINT) throw new Malformed();
      const value = counter.uint32();
      if (field === 15) version = value;
      else extent = value;
    } else {
      counter.skip(wire);
    }
  }
  if (version !== MVT_VERSION) throw new Refused({ reason: 'wrong-schema' });
  if (extent < MIN_EXTENT || extent > MAX_EXTENT) throw new Malformed();
  if (featureCount > limits.maxFeaturesPerLayer) {
    throw new Refused({
      reason: 'too-many-features',
      layer: name,
      count: featureCount,
      limit: limits.maxFeaturesPerLayer,
    });
  }

  // Second pass: where each feature and value is, and which key index is which.
  const features = new Uint32Array(featureCount * 2);
  // No values-per-layer limit: each value is at least two bytes of the tile, so
  // `maxBytes` bounds this table (about 4x the tile's size in memory).
  const values = new Uint32Array(valueCount * 2);
  const keys = {
    kind: -1,
    kindDetail: -1,
    height: -1,
    minHeight: -1,
    isBridge: -1,
    isTunnel: -1,
    populationRank: -1,
    sport: -1,
    fields: new Int32Array(FIELD_SLOTS).fill(-1),
    oneway: -1,
    access: -1,
    isLink: -1,
    name: -1,
  };
  // ADR 0055 D-3: in `places`, only its three keys are ever matched, so no
  // other key of a place - a height, a flag, its name - has a value decoded.
  const isPlaces = name === 'places';
  // #2975: in `pois`, only `kind` is ever matched - not even `kind_detail`.
  const isPois = name === 'pois';
  // #1789: the building fields are matched in `buildings` and nowhere else.
  const isBuildings = name === 'buildings';
  // #2688: a pitch's sport is matched in `landuse` and nowhere else.
  const isLandUse = name === 'landuse';
  // #2892: the road fields are matched in `roads` and nowhere else.
  const isRoads = name === 'roads';
  let f = 0;
  let v = 0;
  let k = 0;
  const reader = new ProtoReader(bytes, start, end);
  while (!reader.atEnd()) {
    const tag = reader.uint32();
    const field = tag >>> 3;
    if (field === 2 || field === 3 || field === 4) {
      const range = reader.bytes();
      if (field === 2) {
        features[f++] = range.start;
        features[f++] = range.end;
      } else if (field === 4) {
        values[v++] = range.start;
        values[v++] = range.end;
      } else {
        if (bytesEqualAscii(bytes, range.start, range.end, KEY_KIND)) keys.kind = k;
        else if (isPois) {
          // Nothing else of a POI is looked up.
        } else if (bytesEqualAscii(bytes, range.start, range.end, KEY_KIND_DETAIL))
          keys.kindDetail = k;
        else if (isPlaces) {
          if (bytesEqualAscii(bytes, range.start, range.end, KEY_POPULATION_RANK))
            keys.populationRank = k;
        } else if (bytesEqualAscii(bytes, range.start, range.end, KEY_HEIGHT)) keys.height = k;
        else if (bytesEqualAscii(bytes, range.start, range.end, KEY_MIN_HEIGHT)) keys.minHeight = k;
        else if (bytesEqualAscii(bytes, range.start, range.end, KEY_IS_BRIDGE)) keys.isBridge = k;
        else if (bytesEqualAscii(bytes, range.start, range.end, KEY_IS_TUNNEL)) keys.isTunnel = k;
        else if (isLandUse) {
          if (bytesEqualAscii(bytes, range.start, range.end, KEY_SPORT)) keys.sport = k;
        } else if (isRoads) {
          if (bytesEqualAscii(bytes, range.start, range.end, KEY_ONEWAY)) keys.oneway = k;
          else if (bytesEqualAscii(bytes, range.start, range.end, KEY_ACCESS)) keys.access = k;
          else if (bytesEqualAscii(bytes, range.start, range.end, KEY_IS_LINK)) keys.isLink = k;
          // #3052, ADR 0096: a street's name, and only when the caller asked.
          else if (streetNames && bytesEqualAscii(bytes, range.start, range.end, KEY_NAME)) {
            keys.name = k;
          }
        } else if (isBuildings) {
          for (let slot = 0; slot < FIELD_SLOTS; slot++) {
            const field = BUILDING_FIELD_NAMES[slot] as keyof typeof BUILDING_FIELD_RULES;
            if (bytesEqualAscii(bytes, range.start, range.end, BUILDING_FIELD_RULES[field].key)) {
              keys.fields[slot] = k;
            }
          }
        }
        k++;
      }
    } else {
      reader.skip(tag & 7);
    }
  }
  return {
    name,
    extent,
    features,
    values,
    keyCount: k,
    keys,
    identifiers: new Map(),
    heights: new Map(),
    flags: new Map(),
    ranks: new Map(),
    fieldValues: new Map(),
    roadValues: new Map(),
    names: new Map(),
  };
}

/**
 * Tile pixels to local metres, in the frame of `projection.ts`. `x` is linear
 * in the pixel column, so it is one multiply-add; `z` is Web Mercator in the
 * pixel row, so each row's value is computed once and cached: a tile has at
 * most three extents of rows, and its vertices share them.
 */
class Projector {
  private readonly xAtZero: number;
  private readonly xPerPixel: number;
  private readonly low: number;
  private readonly rows: Float64Array;
  private readonly tile: TileId;
  private readonly origin: CorridorFrame;
  private readonly extent: number;

  constructor(tile: TileId, origin: CorridorFrame, extent: number) {
    this.tile = tile;
    this.origin = origin;
    this.extent = extent;
    const metresPerDegreeLongitude =
      METRES_PER_DEGREE_LATITUDE * Math.cos((origin.latitude * Math.PI) / 180);
    const west = longitudeAtColumn(tile.x);
    const degreesPerTile = longitudeAtColumn(tile.x + 1) - west;
    this.xAtZero = (origin.longitude - west) * metresPerDegreeLongitude;
    this.xPerPixel = -(degreesPerTile / extent) * metresPerDegreeLongitude;
    this.low = -COORDINATE_BUFFER_EXTENTS * extent;
    this.rows = new Float64Array((2 * COORDINATE_BUFFER_EXTENTS + 1) * extent + 1).fill(Number.NaN);
  }

  /** Projects `part[0, length)` (tile pixels, `x, y` pairs) into a new ring of local metres. */
  project(part: Int32Array, length: number): Float32Array {
    const out = new Float32Array(length);
    for (let i = 0; i < length; i += 2) {
      out[i] = this.xAtZero + (part[i] as number) * this.xPerPixel;
      const py = part[i + 1] as number;
      let z = this.rows[py - this.low] as number;
      if (Number.isNaN(z)) {
        const latitude = latitudeAtRow(this.tile.y + py / this.extent);
        z = (latitude - this.origin.latitude) * METRES_PER_DEGREE_LATITUDE;
        this.rows[py - this.low] = z;
      }
      out[i + 1] = z;
    }
    return out;
  }
}

interface Sinks {
  readonly landUse: LandUseFeature[];
  readonly buildings: BuildingFeature[];
  readonly paths: DecodedPathFeature[];
  readonly streets: DecodedStreetFeature[];
  readonly places: PlaceFeature[];
  readonly waterLines: WaterLineFeature[];
  readonly rails: RailFeature[];
  readonly pois: PoiPoint[];
  readonly signals: SignalFeature[];
}

/**
 * Which sink a `roads` feature goes to (#1565): a footway first - #1551's
 * set, unchanged - then a street, then (#2660) a railway kept as track, else
 * none, and its geometry is never read.
 */
function roadSink(kind: string | null, kindDetail: string): 'paths' | 'streets' | 'rails' | null {
  if (kind === FOOTWAY_KIND || (FOOTWAY_KIND_DETAILS as readonly string[]).includes(kindDetail)) {
    return 'paths';
  }
  if ((STREET_KINDS as readonly (string | null)[]).includes(kind)) return 'streets';
  if (
    kind === OTHER_ROAD_KIND &&
    (OTHER_STREET_KIND_DETAILS as readonly string[]).includes(kindDetail)
  ) {
    return 'streets';
  }
  if (kind === RAIL_KIND && (RAIL_KIND_DETAILS as readonly string[]).includes(kindDetail)) {
    return 'rails';
  }
  return null;
}

function decodeFeature(
  bytes: Uint8Array,
  layer: FramedLayer,
  start: number,
  end: number,
  project: Projector,
  limits: DecodeLimits,
  state: DecodeState,
  sinks: Sinks,
  counts: { roadValuesDefaulted: number },
): void {
  const reader = new ProtoReader(bytes, start, end);
  let type = 0;
  let tags: { start: number; end: number } | null = null;
  let geometry: { start: number; end: number } | null = null;
  while (!reader.atEnd()) {
    const tag = reader.uint32();
    const field = tag >>> 3;
    const wire = tag & 7;
    if (field === 3) {
      if (wire !== WIRE_VARINT) throw new Malformed();
      type = reader.uint32();
    } else if (field === 2 || field === 4) {
      if (wire !== WIRE_BYTES) throw new Malformed();
      const range = reader.bytes();
      if (field === 2) tags = range;
      else geometry = range;
    } else {
      // Field 1 is the feature's id: skipped by its wire type and never read.
      reader.skip(wire);
    }
  }
  if (type === 0) return; // UNKNOWN: the spec lets a decoder ignore it.
  if (!LAYER_GEOMETRY_TYPES[layer.name].includes(type))
    throw new Refused({ reason: 'wrong-schema' });
  if (!LAYER_KEPT_GEOMETRIES[layer.name].includes(type)) return;

  const attributes = readTags(bytes, layer, tags);
  if (layer.name === 'places') {
    const place = placeOf(attributes);
    if (place === null) return;
    if (geometry === null) throw new Malformed();
    const point = decodePoint(bytes, geometry, layer, project);
    if (point !== null) sinks.places.push({ ...place, x: point.x, z: point.z });
    return;
  }
  if (layer.name === 'pois') {
    // #4365: a traffic signal is kept as its kind and its point, where the
    // point is this tile's own and the bound is not reached.
    const signal = SIGNAL_KINDS.find((kind) => kind === attributes.kind);
    if (signal !== undefined) {
      if (sinks.signals.length >= limits.maxSignalsPerTile) return;
      if (geometry === null) throw new Malformed();
      const point = decodePoint(bytes, geometry, layer, project);
      if (point?.own === true) sinks.signals.push({ kind: signal, x: point.x, z: point.z });
      return;
    }
    // #2975: a kind the classes do not name drops the point unread.
    const poi = attributes.kind === null ? undefined : POI_CLASS_OF_KIND.get(attributes.kind);
    if (poi === undefined || sinks.pois.length >= limits.maxPoisPerTile) return;
    if (geometry === null) throw new Malformed();
    const point = decodePoint(bytes, geometry, layer, project);
    if (point !== null) sinks.pois.push({ poi, x: point.x, z: point.z });
    return;
  }
  const kind = attributes.kind;
  // #2659, #2974: a water line is a river, a stream, a canal, a ditch or a
  // drain, or it is not read.
  const waterLine = layer.name === 'water' && type === GEOMETRY_LINE;
  if (waterLine && !(WATER_LINE_KINDS as readonly (string | null)[]).includes(kind)) return;
  if (kind === null && layer.name !== 'water') return;
  if (layer.name === 'buildings' && !(BUILDING_KINDS as readonly string[]).includes(kind ?? '')) {
    return;
  }
  const kindDetail = attributes.kindDetail ?? '';
  const road = layer.name === 'roads' ? roadSink(kind, kindDetail) : null;
  if (layer.name === 'roads' && road === null) return;
  if (geometry === null) throw new Malformed();
  const parts = decodeGeometry(bytes, geometry, type, layer, project, limits, state);
  switch (layer.name) {
    case 'water':
      if (waterLine) {
        for (const line of parts as Float32Array[]) {
          sinks.waterLines.push({ kind: kind as WaterLineFeature['kind'], line });
        }
        return;
      }
      for (const rings of parts as Ring[][]) {
        sinks.landUse.push({ layer: layer.name, kind: kind ?? '', rings });
      }
      return;
    case 'landuse': {
      // #2688: a pitch keeps its sport, where it is one the world draws.
      const sport =
        kind === PITCH_KIND &&
        (PITCH_SPORTS as readonly (string | null)[]).includes(attributes.sport)
          ? (attributes.sport as PitchSport)
          : undefined;
      for (const rings of parts as Ring[][]) {
        sinks.landUse.push({
          layer: layer.name,
          kind: kind ?? '',
          rings,
          ...(sport === undefined ? {} : { sport }),
        });
      }
      return;
    }
    case 'buildings':
      for (const rings of parts as Ring[][]) {
        sinks.buildings.push({
          kind: kind as BuildingFeature['kind'],
          heightMetres: attributes.height,
          minHeightMetres: attributes.minHeight,
          ...buildingFieldsOf(attributes.fields),
          rings,
        });
      }
      return;
    case 'roads':
      if (road === 'streets') {
        // #2892: counted once a street, however many lines it is.
        counts.roadValuesDefaulted += attributes.roadDefaulted;
      }
      for (const line of parts as Float32Array[]) {
        if (road === 'paths') {
          sinks.paths.push({
            kind: kind as string,
            kindDetail,
            ...(state.footwayGrades ? { grade: gradeOf(attributes) } : {}),
            line,
          });
        } else if (road === 'rails') {
          sinks.rails.push({
            kindDetail: kindDetail as RailFeature['kindDetail'],
            grade: gradeOf(attributes),
            line,
          });
        } else
          sinks.streets.push({
            kind: kind as string,
            kindDetail,
            grade: gradeOf(attributes),
            oneway: attributes.oneway,
            access: attributes.access,
            isLink: attributes.isLink,
            line,
            ...(attributes.name === null ? {} : { name: attributes.name }),
          });
      }
      return;
  }
}

interface Attributes {
  kind: string | null;
  kindDetail: string | null;
  height: number | null;
  minHeight: number | null;
  isBridge: boolean;
  isTunnel: boolean;
  populationRank: number | null;
  /** #2688: a `landuse` feature's `sport`, as an identifier; `null` for none or another shape. */
  sport: string | null;
  /** #1789: each building field's value, in `BUILDING_FIELD_NAMES` order; `null` for none. */
  fields: (string | number | null)[];
  /** #2892: the road fields, each its default unless the tile carried a value the lists name. */
  oneway: StreetOneway;
  access: StreetAccess;
  isLink: boolean;
  /** #2892: how many of the three were present and not recognised. */
  roadDefaulted: number;
  /** #3052: a street's name, when asked for and well formed; `null` otherwise. */
  name: string | null;
}

/**
 * A footprint's building fields, from what {@link readTags} read. Each value
 * has already passed its rule, so this only names it: an enum value is the
 * schema's own constant and a number is inside its range.
 */
function buildingFieldsOf(values: readonly (string | number | null)[]): BuildingFields {
  const out: Record<string, string | number | null> = {};
  BUILDING_FIELD_NAMES.forEach((name, slot) => {
    out[name] = values[slot] ?? null;
  });
  return out as unknown as BuildingFields;
}

/** A place's three fields, or `null` when any is outside ADR 0055 D-2's lists. */
function placeOf(
  attributes: Attributes,
): Pick<PlaceFeature, 'kind' | 'kindDetail' | 'populationRank'> | null {
  const { kind, kindDetail, populationRank } = attributes;
  if (!(PLACE_KINDS as readonly (string | null)[]).includes(kind)) return null;
  if (!(PLACE_KIND_DETAILS as readonly (string | null)[]).includes(kindDetail)) return null;
  if (populationRank === null) return null;
  return {
    kind: kind as PlaceFeature['kind'],
    kindDetail: kindDetail as PlaceFeature['kindDetail'],
    populationRank,
  };
}

/** A street's grade separation: a bridge over anything a tunnel is not, either way not at grade. */
function gradeOf(attributes: Attributes): StreetGrade {
  if (attributes.isBridge) return 'bridge';
  if (attributes.isTunnel) return 'tunnel';
  return 'ground';
}

/**
 * Reads the values of the keys `frameLayer` matched: six, `places`' three, or
 * in `buildings` the six and the building fields. Every other key's value is
 * skipped without being decoded.
 */
function readTags(
  bytes: Uint8Array,
  layer: FramedLayer,
  tags: { start: number; end: number } | null,
): Attributes {
  const out: Attributes = {
    kind: null,
    kindDetail: null,
    height: null,
    minHeight: null,
    isBridge: false,
    isTunnel: false,
    populationRank: null,
    sport: null,
    fields: new Array<string | number | null>(FIELD_SLOTS).fill(null),
    ...NO_ROAD_FIELDS,
    roadDefaulted: 0,
    name: null,
  };
  if (tags === null) return out;
  // #2892: whether each road field's last value was unrecognised. A key the
  // tile repeats is read for its last value, as every other key is.
  let onewayDefaulted = false;
  let accessDefaulted = false;
  let isLinkDefaulted = false;
  const reader = new ProtoReader(bytes, tags.start, tags.end);
  const valueCount = layer.values.length / 2;
  while (!reader.atEnd()) {
    const key = reader.uint32();
    if (reader.atEnd()) throw new Malformed(); // an odd number of tag integers
    const value = reader.uint32();
    if (key >= layer.keyCount || value >= valueCount) throw new Malformed();
    if (key === layer.keys.kind) out.kind = cachedIdentifier(bytes, layer, value);
    else if (key === layer.keys.kindDetail) out.kindDetail = cachedIdentifier(bytes, layer, value);
    else if (key === layer.keys.height) out.height = cachedHeight(bytes, layer, value);
    else if (key === layer.keys.minHeight) out.minHeight = cachedHeight(bytes, layer, value);
    else if (key === layer.keys.isBridge) out.isBridge = cachedFlag(bytes, layer, value);
    else if (key === layer.keys.isTunnel) out.isTunnel = cachedFlag(bytes, layer, value);
    else if (key === layer.keys.populationRank) {
      out.populationRank = cachedRank(bytes, layer, value);
    } else if (key === layer.keys.sport) out.sport = cachedIdentifier(bytes, layer, value);
    else if (key === layer.keys.oneway) {
      const reading = cachedRoadValue(bytes, layer, ROAD_SLOT_ONEWAY, value);
      out.oneway = reading.value as StreetOneway;
      onewayDefaulted = !reading.recognised;
    } else if (key === layer.keys.access) {
      const reading = cachedRoadValue(bytes, layer, ROAD_SLOT_ACCESS, value);
      out.access = reading.value as StreetAccess;
      accessDefaulted = !reading.recognised;
    } else if (key === layer.keys.isLink) {
      const reading = cachedRoadValue(bytes, layer, ROAD_SLOT_IS_LINK, value);
      out.isLink = reading.value as boolean;
      isLinkDefaulted = !reading.recognised;
    } else if (key === layer.keys.name) {
      out.name = cachedName(bytes, layer, value);
    } else {
      const slot = layer.keys.fields.indexOf(key);
      if (slot >= 0) out.fields[slot] = cachedField(bytes, layer, slot, value);
    }
  }
  out.roadDefaulted = Number(onewayDefaulted) + Number(accessDefaulted) + Number(isLinkDefaulted);
  return out;
}

function cachedRoadValue(
  bytes: Uint8Array,
  layer: FramedLayer,
  slot: number,
  index: number,
): RoadReading {
  const cacheKey = index * ROAD_SLOTS + slot;
  let reading = layer.roadValues.get(cacheKey);
  if (reading === undefined) {
    reading = roadValue(bytes, layer, slot, index);
    layer.roadValues.set(cacheKey, reading);
  }
  return reading;
}

/**
 * One road field's value (#2892, ADR 0091 D-2), or its default and
 * `recognised: false`. A string is compared byte for byte with `schema.ts`'
 * lists and never turned into a string of its own; a boolean is a boolean.
 */
function roadValue(
  bytes: Uint8Array,
  layer: FramedLayer,
  slot: number,
  index: number,
): RoadReading {
  switch (slot) {
    case ROAD_SLOT_ONEWAY: {
      const value = enumValue(bytes, layer, index, ONEWAY_VALUES);
      if (value === 'yes') return { value: 'with-line', recognised: true };
      if (value === '-1') return { value: 'against-line', recognised: true };
      return { value: NO_ROAD_FIELDS.oneway, recognised: value === 'no' };
    }
    case ROAD_SLOT_ACCESS: {
      const closed = enumValue(bytes, layer, index, CLOSED_ACCESS_VALUES);
      if (closed !== null) return { value: closed as StreetAccess, recognised: true };
      const open = enumValue(bytes, layer, index, OPEN_ACCESS_VALUES);
      return { value: NO_ROAD_FIELDS.access, recognised: open !== null };
    }
    default: {
      const value = booleanValue(bytes, layer, index);
      return { value: value ?? NO_ROAD_FIELDS.isLink, recognised: value !== null };
    }
  }
}

/** A boolean value, else `null`: a string, a number or nothing is not one (#2892). */
function booleanValue(bytes: Uint8Array, layer: FramedLayer, index: number): boolean | null {
  const reader = new ProtoReader(
    bytes,
    layer.values[index * 2] as number,
    layer.values[index * 2 + 1] as number,
  );
  let result: boolean | null = null;
  while (!reader.atEnd()) {
    const tag = reader.uint32();
    if (tag >>> 3 === 7 && (tag & 7) === WIRE_VARINT) result = reader.uint64() !== 0;
    else {
      reader.skip(tag & 7);
      result = null;
    }
  }
  return result;
}

function cachedField(
  bytes: Uint8Array,
  layer: FramedLayer,
  slot: number,
  index: number,
): string | number | null {
  const cacheKey = index * FIELD_SLOTS + slot;
  let value = layer.fieldValues.get(cacheKey);
  if (value === undefined) {
    const name = BUILDING_FIELD_NAMES[slot] as keyof typeof BUILDING_FIELD_RULES;
    value = fieldValue(bytes, layer, index, BUILDING_FIELD_RULES[name]);
    layer.fieldValues.set(cacheKey, value);
  }
  return value;
}

/**
 * One building field's value by its rule (`schema.ts` §`BuildingFieldRule`),
 * else `null` (#1789). An enum is the rule's own constant, never the tile's
 * string, and a number is never parsed out of a string.
 */
function fieldValue(
  bytes: Uint8Array,
  layer: FramedLayer,
  index: number,
  rule: BuildingFieldRule,
): string | number | null {
  if (rule.kind === 'enum') return enumValue(bytes, layer, index, rule.values);
  const value = numericValue(bytes, layer, index);
  if (value === null || !Number.isFinite(value)) return null;
  switch (rule.kind) {
    case 'clamped':
      if (value <= rule.min) return rule.min;
      if (value >= rule.max) return rule.max;
      return Math.floor(value);
    case 'index':
      return Number.isInteger(value) && value >= 0 && value < rule.size ? value : null;
    case 'direction': {
      const turn = 360 / rule.step;
      // Wrapped in whole steps, so a direction is a multiple of the step
      // however large the number: 400 is 45, and -15 is 345.
      const steps = Math.round(value / rule.step) % turn;
      return ((steps + turn) % turn) * rule.step;
    }
  }
}

/**
 * The constant in `values` that a string value equals byte for byte, else
 * `null`. A value of another type, or a string of any other bytes — however
 * long — is `null`, and is never turned into a string.
 */
function enumValue(
  bytes: Uint8Array,
  layer: FramedLayer,
  index: number,
  values: readonly string[],
): string | null {
  const reader = new ProtoReader(
    bytes,
    layer.values[index * 2] as number,
    layer.values[index * 2 + 1] as number,
  );
  let result: string | null = null;
  while (!reader.atEnd()) {
    const tag = reader.uint32();
    if (tag >>> 3 === 1 && (tag & 7) === WIRE_BYTES) {
      const range = reader.bytes();
      result =
        values.find((value) => bytesEqualAscii(bytes, range.start, range.end, value)) ?? null;
    } else {
      reader.skip(tag & 7);
      result = null;
    }
  }
  return result;
}

function cachedRank(bytes: Uint8Array, layer: FramedLayer, index: number): number | null {
  let value = layer.ranks.get(index);
  if (value === undefined) {
    value = rankValue(bytes, layer, index);
    layer.ranks.set(index, value);
  }
  return value;
}

/**
 * A numeric value that is an integer in `[MIN_POPULATION_RANK,
 * MAX_POPULATION_RANK]`, else `null` (ADR 0055 D-2.3). A string, a boolean, a
 * fraction, a negative, 0 or 19 is `null`, and the point is dropped.
 */
function rankValue(bytes: Uint8Array, layer: FramedLayer, index: number): number | null {
  const value = numericValue(bytes, layer, index);
  if (
    value === null ||
    !Number.isInteger(value) ||
    value < MIN_POPULATION_RANK ||
    value > MAX_POPULATION_RANK
  ) {
    return null;
  }
  return value;
}

function cachedFlag(bytes: Uint8Array, layer: FramedLayer, index: number): boolean {
  let value = layer.flags.get(index);
  if (value === undefined) {
    value = flagValue(bytes, layer, index);
    layer.flags.set(index, value);
  }
  return value;
}

/** A boolean value that is `true`; anything else — `false`, a string, a number — is `false`. */
function flagValue(bytes: Uint8Array, layer: FramedLayer, index: number): boolean {
  const reader = new ProtoReader(
    bytes,
    layer.values[index * 2] as number,
    layer.values[index * 2 + 1] as number,
  );
  let result = false;
  while (!reader.atEnd()) {
    const tag = reader.uint32();
    if (tag >>> 3 === 7 && (tag & 7) === WIRE_VARINT) result = reader.uint64() !== 0;
    else {
      reader.skip(tag & 7);
      result = false;
    }
  }
  return result;
}

/**
 * Values are shared between features — a downtown tile's 13,000 footprints
 * carry one `building` value — so each is decoded once a layer.
 */
function cachedIdentifier(bytes: Uint8Array, layer: FramedLayer, index: number): string | null {
  let value = layer.identifiers.get(index);
  if (value === undefined) {
    value = identifierValue(bytes, layer, index);
    layer.identifiers.set(index, value);
  }
  return value;
}

function cachedName(bytes: Uint8Array, layer: FramedLayer, index: number): string | null {
  let value = layer.names.get(index);
  if (value === undefined) {
    value = nameValue(bytes, layer, index);
    layer.names.set(index, value);
  }
  return value;
}

/**
 * `bytes[start, end)` as strict UTF-8, or `null` where it is not: an overlong
 * form, a surrogate, a code point past U+10FFFF or a cut sequence is no name,
 * never U+FFFD in the world. By hand, because this package names no platform
 * (`TextDecoder` is the DOM's and Node's, not the language's).
 */
function strictUtf8(bytes: Uint8Array, start: number, end: number): string | null {
  let text = '';
  let at = start;
  while (at < end) {
    const first = bytes[at] as number;
    let need: number;
    let point: number;
    let least: number;
    if (first < 0x80) {
      text += String.fromCharCode(first);
      at += 1;
      continue;
    } else if (first >= 0xc2 && first <= 0xdf) {
      need = 1;
      point = first & 0x1f;
      least = 0x80;
    } else if (first >= 0xe0 && first <= 0xef) {
      need = 2;
      point = first & 0x0f;
      least = 0x800;
    } else if (first >= 0xf0 && first <= 0xf4) {
      need = 3;
      point = first & 0x07;
      least = 0x10000;
    } else {
      return null;
    }
    if (at + need >= end) return null;
    for (let next = 1; next <= need; next += 1) {
      const byte = bytes[at + next];
      if (byte === undefined || at + next >= end || (byte & 0xc0) !== 0x80) return null;
      point = (point << 6) | (byte & 0x3f);
    }
    if (point < least || point > 0x10ffff || (point >= 0xd800 && point <= 0xdfff)) return null;
    text += String.fromCodePoint(point);
    at += need + 1;
  }
  return text;
}

/**
 * A character a street's painted name never carries: a C0 or C1 control,
 * a bidirectional embedding, override or isolate, or a zero-width or
 * line/paragraph separator — what could reorder, hide or break the text
 * drawn beside it (#3052's hostile-tile row). Tab and newline are dropped
 * with the rest, so a name is one line.
 */
function unshown(point: number): boolean {
  return (
    point <= 0x1f ||
    (point >= 0x7f && point <= 0x9f) ||
    (point >= 0x200b && point <= 0x200f) ||
    (point >= 0x2028 && point <= 0x202e) ||
    (point >= 0x2060 && point <= 0x206f) ||
    point === 0xfeff
  );
}

/**
 * A string value as a street's name (#3052, ADR 0096), else `null`: strict
 * UTF-8 of at most `STREET_NAME_MAX_BYTES` bytes, with every
 * {@link unshown} character dropped, runs of space made one, trimmed, and
 * cut to `STREET_NAME_MAX_CHARS` characters at the last whole word. A value
 * that is not a string, too long to read, malformed, or empty after that
 * is no name.
 */
function nameValue(bytes: Uint8Array, layer: FramedLayer, index: number): string | null {
  const reader = new ProtoReader(
    bytes,
    layer.values[index * 2] as number,
    layer.values[index * 2 + 1] as number,
  );
  let result: string | null = null;
  while (!reader.atEnd()) {
    const tag = reader.uint32();
    if (tag >>> 3 === 1 && (tag & 7) === WIRE_BYTES) {
      const range = reader.bytes();
      result = streetName(bytes, range.start, range.end);
    } else {
      reader.skip(tag & 7);
      result = null;
    }
  }
  return result;
}

function streetName(bytes: Uint8Array, start: number, end: number): string | null {
  if (end - start < 1 || end - start > STREET_NAME_MAX_BYTES) return null;
  const text = strictUtf8(bytes, start, end);
  if (text === null) return null;
  return shownStreetName(text);
}

/**
 * A lone UTF-16 surrogate: what a string holds that no strict UTF-8 could
 * decode to. With `u`, a well-formed pair is one code point and never matches.
 */
const LONE_SURROGATE = /[\uD800-\uDFFF]/u;

/**
 * A street's name as the decoder would hand it out, from a value that did not
 * come from a tile — #2891, ADR 0098: a name kept in the ridden-block cache,
 * read back from the device. The same rules as a tile's (#3052, ADR 0096
 * D-1.3): a string that is well formed and at most `STREET_NAME_MAX_BYTES`
 * bytes of UTF-8, then {@link shownStreetName}'s cleaning. Anything else, or
 * nothing left after it, is no name: `undefined`, never `''`.
 */
export function streetNameOf(value: unknown): string | undefined {
  if (typeof value !== 'string' || LONE_SURROGATE.test(value)) return undefined;
  // Its UTF-8 length, counted from its code points: this package names no
  // platform encoder, and a string with no lone surrogate encodes exactly so.
  let bytes = 0;
  for (const character of value) {
    const point = character.codePointAt(0) as number;
    bytes += point < 0x80 ? 1 : point < 0x800 ? 2 : point < 0x10000 ? 3 : 4;
  }
  if (bytes < 1 || bytes > STREET_NAME_MAX_BYTES) return undefined;
  return shownStreetName(value) ?? undefined;
}

/** A decoded string as a name: every {@link unshown} character dropped, spaces made one, trimmed and cut. */
function shownStreetName(text: string): string | null {
  const shown = Array.from(text)
    .filter((character) => !unshown(character.codePointAt(0) as number))
    .join('');
  const clean = shown.replace(/\s+/gu, ' ').trim();
  const characters = Array.from(clean);
  if (characters.length === 0) return null;
  if (characters.length <= STREET_NAME_MAX_CHARS) return clean;
  const cut = characters.slice(0, STREET_NAME_MAX_CHARS).join('');
  const space = cut.lastIndexOf(' ');
  return (space > 0 ? cut.slice(0, space) : cut).trim();
}

function cachedHeight(bytes: Uint8Array, layer: FramedLayer, index: number): number | null {
  let value = layer.heights.get(index);
  if (value === undefined) {
    value = heightValue(bytes, layer, index);
    layer.heights.set(index, value);
  }
  return value;
}

/** A string value that is a Protomaps identifier (`[a-z0-9_]{1,64}`), else `null`. */
function identifierValue(bytes: Uint8Array, layer: FramedLayer, index: number): string | null {
  const reader = new ProtoReader(
    bytes,
    layer.values[index * 2] as number,
    layer.values[index * 2 + 1] as number,
  );
  let result: string | null = null;
  while (!reader.atEnd()) {
    const tag = reader.uint32();
    if (tag >>> 3 === 1 && (tag & 7) === WIRE_BYTES) {
      const range = reader.bytes();
      result = asciiIdentifier(bytes, range.start, range.end);
    } else {
      reader.skip(tag & 7);
      result = null;
    }
  }
  return result;
}

function asciiIdentifier(bytes: Uint8Array, start: number, end: number): string | null {
  const length = end - start;
  if (length < 1 || length > MAX_KIND_LENGTH) return null;
  let text = '';
  for (let i = start; i < end; i++) {
    const byte = bytes[i] as number;
    const ok = (byte >= 0x61 && byte <= 0x7a) || (byte >= 0x30 && byte <= 0x39) || byte === 0x5f;
    if (!ok) return null;
    text += String.fromCharCode(byte);
  }
  return text;
}

/** A numeric value in `[0, MAX_HEIGHT_METRES]`, else `null`. */
function heightValue(bytes: Uint8Array, layer: FramedLayer, index: number): number | null {
  const result = numericValue(bytes, layer, index);
  if (result === null || !Number.isFinite(result) || result < 0 || result > MAX_HEIGHT_METRES) {
    return null;
  }
  return result;
}

/** A value of any of the MVT's numeric types, else `null`. */
function numericValue(bytes: Uint8Array, layer: FramedLayer, index: number): number | null {
  const reader = new ProtoReader(
    bytes,
    layer.values[index * 2] as number,
    layer.values[index * 2 + 1] as number,
  );
  let result: number | null = null;
  while (!reader.atEnd()) {
    const tag = reader.uint32();
    const field = tag >>> 3;
    const wire = tag & 7;
    if (field === 2 && wire === WIRE_FIXED32) result = reader.fixed32Float();
    else if (field === 3 && wire === WIRE_FIXED64) result = reader.fixed64Double();
    else if (field === 4 && wire === WIRE_VARINT) result = reader.int64();
    else if (field === 5 && wire === WIRE_VARINT) result = reader.uint64();
    else if (field === 6 && wire === WIRE_VARINT) result = reader.sint64();
    else {
      reader.skip(wire);
      result = null;
    }
  }
  return result;
}

/**
 * The vertex limits, held over every feature of the layer whatever its type,
 * kind or fate — the measured figures in `limits.ts` were taken the same way.
 * Each command's count is checked **before** its parameters are skipped, and
 * the parameters are skipped, not decoded, so a feature claiming a million
 * `LineTo`s costs one comparison, and a tile over the limit is refused before
 * a single vertex has been projected or stored.
 */
function countVertices(
  bytes: Uint8Array,
  layer: FramedLayer,
  limits: DecodeLimits,
  state: DecodeState,
): void {
  for (let f = 0; f < layer.features.length; f += 2) {
    const feature = new ProtoReader(
      bytes,
      layer.features[f] as number,
      layer.features[f + 1] as number,
    );
    let geometry: { start: number; end: number } | null = null;
    while (!feature.atEnd()) {
      const tag = feature.uint32();
      if (tag >>> 3 === 4 && (tag & 7) === WIRE_BYTES) geometry = feature.bytes();
      else feature.skip(tag & 7);
    }
    if (geometry === null) continue;
    const reader = new ProtoReader(bytes, geometry.start, geometry.end);
    let featureVertices = 0;
    while (!reader.atEnd()) {
      const command = reader.uint32();
      const id = command & 7;
      const count = command >>> 3;
      if (id !== MOVE_TO && id !== LINE_TO) continue;
      if (featureVertices + count > limits.maxVerticesPerFeature) {
        throw new Refused({
          reason: 'too-many-vertices',
          layer: layer.name,
          limit: limits.maxVerticesPerFeature,
        });
      }
      if (state.tileVertices + featureVertices + count > limits.maxVerticesPerTile) {
        throw new Refused({
          reason: 'too-many-vertices',
          layer: layer.name,
          limit: limits.maxVerticesPerTile,
        });
      }
      featureVertices += count;
      reader.skipVarints(count * 2);
    }
    state.tileVertices += featureVertices;
  }
}

const MOVE_TO = 1;
const LINE_TO = 2;
const CLOSE_PATH = 7;

/**
 * Walks one feature's geometry commands (MVT spec 2.1 §4.3) and returns its
 * polygons (`[outer, ...holes]` each) or its lines, projected.
 *
 * Every count is checked against the limits before its parameters are read,
 * and every coordinate against the layer's extent and buffer, so the walk is
 * bounded by the limits whatever the bytes claim.
 */
function decodeGeometry(
  bytes: Uint8Array,
  range: { start: number; end: number },
  type: number,
  layer: FramedLayer,
  project: Projector,
  limits: DecodeLimits,
  state: DecodeState,
): Ring[][] | Float32Array[] {
  const reader = new ProtoReader(bytes, range.start, range.end);
  const low = -COORDINATE_BUFFER_EXTENTS * layer.extent;
  const high = (1 + COORDINATE_BUFFER_EXTENTS) * layer.extent;
  const isLine = type === GEOMETRY_LINE;
  let cx = 0;
  let cy = 0;
  /**
   * The part being read, in tile pixels, as `part[0, used)`. `open` is false
   * before the first MoveTo and after a ClosePath. The buffer grows by
   * doubling, and only as far as `countVertices` has already admitted.
   */
  let part = state.scratch;
  let used = 0;
  let open = false;
  const lines: Float32Array[] = [];
  const polygons: Ring[][] = [];
  let polygon: Ring[] | null = null;

  const finishLine = (): void => {
    if (!open) return;
    if (used < 4) throw new Malformed();
    lines.push(project.project(part, used));
    open = false;
  };

  while (!reader.atEnd()) {
    const command = reader.uint32();
    const id = command & 7;
    const count = command >>> 3;
    if (count === 0) throw new Malformed();
    if (id === MOVE_TO || id === LINE_TO) {
      if (id === MOVE_TO) {
        if (count !== 1) throw new Malformed();
        if (isLine) finishLine();
        else if (open) throw new Malformed(); // a ring left open
        open = true;
        used = 0;
      } else if (!open) {
        throw new Malformed(); // a LineTo with no MoveTo before it
      }
      if (used + count * 2 > part.length) {
        let size = part.length * 2;
        while (size < used + count * 2) size *= 2;
        const grown = new Int32Array(size);
        grown.set(part.subarray(0, used));
        part = grown;
        state.scratch = grown;
      }
      for (let i = 0; i < count; i++) {
        cx += zigzag(reader.uint32());
        cy += zigzag(reader.uint32());
        if (cx < low || cx > high || cy < low || cy > high) throw new Malformed();
        part[used++] = cx;
        part[used++] = cy;
      }
    } else if (id === CLOSE_PATH) {
      if (isLine || count !== 1 || !open || used < 6) throw new Malformed();
      const area = signedArea(part, used);
      if (area > 0) {
        polygon = [project.project(part, used)];
        polygons.push(polygon);
      } else if (area < 0) {
        if (polygon === null) throw new Malformed(); // a hole before any outer ring
        if (polygon.length + 1 > limits.maxRingsPerPolygon) {
          throw new Refused({
            reason: 'too-many-rings',
            layer: layer.name,
            limit: limits.maxRingsPerPolygon,
          });
        }
        polygon.push(project.project(part, used));
      }
      // A ring of zero area is dropped: it has no inside to place or draw.
      open = false;
    } else {
      throw new Malformed();
    }
  }
  if (isLine) finishLine();
  else if (open) throw new Malformed(); // the last ring never closed
  return isLine ? lines : polygons;
}

/**
 * A point feature's one point, projected (#1632). A `MoveTo` of one point is
 * all a place carries; a multipoint is `null` and its feature dropped, as
 * nothing in ADR 0055 says which of its points is the place. Anything else is
 * malformed, and so is a coordinate outside the layer's extent and buffer.
 * `own` (#4365) is whether the point lies in the tile itself, `[0, extent)`
 * on both axes, rather than in its buffer.
 */
function decodePoint(
  bytes: Uint8Array,
  range: { start: number; end: number },
  layer: FramedLayer,
  project: Projector,
): { x: number; z: number; own: boolean } | null {
  const reader = new ProtoReader(bytes, range.start, range.end);
  if (reader.atEnd()) throw new Malformed();
  const command = reader.uint32();
  const count = command >>> 3;
  if ((command & 7) !== MOVE_TO || count === 0) throw new Malformed();
  if (count !== 1) return null;
  const px = zigzag(reader.uint32());
  const py = zigzag(reader.uint32());
  if (!reader.atEnd()) throw new Malformed();
  const low = -COORDINATE_BUFFER_EXTENTS * layer.extent;
  const high = (1 + COORDINATE_BUFFER_EXTENTS) * layer.extent;
  if (px < low || px > high || py < low || py > high) throw new Malformed();
  const out = project.project(Int32Array.of(px, py), 2);
  const own = px >= 0 && px < layer.extent && py >= 0 && py < layer.extent;
  return { x: out[0] as number, z: out[1] as number, own };
}

function zigzag(value: number): number {
  return value % 2 === 0 ? value / 2 : -(value + 1) / 2;
}

/** The surveyor's formula in tile pixels (y down): positive is an outer ring (MVT spec 2.1 §4.3.4.4). */
function signedArea(part: Int32Array, used: number): number {
  let sum = 0;
  for (let i = 0; i < used; i += 2) {
    const j = (i + 2) % used;
    sum +=
      (part[i] as number) * (part[j + 1] as number) - (part[j] as number) * (part[i + 1] as number);
  }
  return sum / 2;
}
