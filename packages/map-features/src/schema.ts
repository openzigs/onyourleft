// SPDX-License-Identifier: Apache-2.0

/**
 * What this package reads of a Protomaps Basemap v4 tile, and nothing else
 * (ADR 0054 D-2.2, as ADR 0055 D-1 supersedes it in part; #1538's P-4).
 *
 * Six layers and, of each, only the fields placement needs. `places` is read
 * since ADR 0055 (#1632) for its `kind`, `kind_detail` and `population_rank`
 * and its point, and for nothing else. `pois` is read since #2975 (ADR 0054's
 * entry of 2026-11-21) for its `kind` alone and its point, and only to tell a
 * footprint it falls in that it is a shop, a café or a fuel station
 * ({@link POI_CLASS_OF_KIND}): the world still names no place, so no POI's
 * name, brand, `kind_detail` or id is ever decoded, and its point is never
 * handed out.
 * `name`, every `name:*`, `pmap:*`, `wikidata`, `population`, `capital`,
 * `addr_housenumber`, `sort_rank`, `layer` and the feature `id` are **not
 * decoded at all**: the decoder looks a key up only to compare it with the
 * keys below — in `places`, with its three alone — so a value under any other
 * key is never turned into a string. That is what keeps an OSM id or a name out of
 * the store by construction rather than by a filter somebody might loosen —
 * ADR 0012 D-3's trap.
 *
 * Since #1789 (ADR 0054's entry of 2026-11-01), `buildings` is also looked up
 * for the twelve keys of {@link BUILDING_FIELD_RULES}, and in no other layer;
 * each value is whitelisted or clamped and kept as a constant or a number of
 * the decoder's own, never as the tile's string.
 *
 * Since #2659 (ADR 0054's entry of 2026-11-15), `water`'s lines are kept as
 * well as its polygons, a river's, a stream's or a canal's —
 * {@link WATER_LINE_KINDS} — by their `kind` alone.
 *
 * Since #4365 (ADR 0054's entry of 2026-12-14), a `pois` point whose `kind`
 * is one of {@link SIGNAL_KINDS} is kept as that kind and its point, and
 * nothing else of it is decoded.
 */

import type { BuildingFields, StreetRoadFields } from './types';

/**
 * The layers decoded, in the order their features are returned. `pois` comes
 * after `buildings`: its points are matched to the footprints already decoded
 * (#2975).
 */
export const READ_LAYERS = ['landuse', 'water', 'buildings', 'roads', 'places', 'pois'] as const;
export type ReadLayer = (typeof READ_LAYERS)[number];

/**
 * A layer read for presence only, as half of the schema check: every Protomaps
 * v4 tile covers land (`earth`) or water (`water`) or both. A tile with
 * neither is not a basemap tile. Its features are never decoded.
 */
export const EARTH_LAYER = 'earth';

/** The keys looked up. Every other key's value is never decoded. */
export const KEY_KIND = 'kind';
export const KEY_KIND_DETAIL = 'kind_detail';
export const KEY_HEIGHT = 'height';
export const KEY_MIN_HEIGHT = 'min_height';
/**
 * A `roads` feature's grade separation (#1565, read from
 * docs.protomaps.com/basemaps/layers on 2026-10-22: booleans). Read only as a
 * boolean, only for a street, into `StreetFeature.grade`.
 */
export const KEY_IS_BRIDGE = 'is_bridge';
export const KEY_IS_TUNNEL = 'is_tunnel';
/**
 * A `places` feature's size, in the archive's eighteen steps (ADR 0055 D-2.3).
 * The only key besides {@link KEY_KIND} and {@link KEY_KIND_DETAIL} looked up
 * in `places`, and looked up nowhere else.
 */
export const KEY_POPULATION_RANK = 'population_rank';
/**
 * A `landuse` pitch's sport (#2688, read from docs.protomaps.com/basemaps/layers
 * on 2026-11-19: "Which sports are played on a pitch", a string). Looked up
 * only in `landuse`, kept only on a {@link PITCH_KIND} polygon and only when
 * it is one of {@link PITCH_SPORTS}.
 */
export const KEY_SPORT = 'sport';

/** The `landuse.kind` a {@link KEY_SPORT} is kept on (#2688). */
export const PITCH_KIND = 'pitch';

/**
 * The sports a pitch's {@link KEY_SPORT} is kept as (#2688): the ones the
 * world draws a goal, a net, a hoop or a backstop for. Any other value —
 * another sport, several joined by `;` (which is not a kind's shape), or
 * none — is not kept, and the pitch is drawn with its lines alone.
 */
export const PITCH_SPORTS = [
  'soccer',
  'american_football',
  'rugby_union',
  'rugby_league',
  'baseball',
  'softball',
  'tennis',
  'basketball',
] as const;

/*
 * ## The road fields (#2892, ADR 0091 D-2)
 *
 * Three keys of a `roads` feature that the open-world street graph reads, and
 * nothing else new: `oneway`, `access` and `is_link`. Protomaps writes them
 * at z15 in our archive (spike 0040 §1). They are looked up **in `roads`
 * alone**, as the building fields are in `buildings` alone, and kept only on
 * a street. No string from the tile is kept: a value is compared byte for
 * byte with the lists below and what is kept is a constant of the decoder's
 * own. A value the lists do not name — another string, a number where a
 * string belongs, a string where a boolean belongs — is read as the field's
 * default (`NO_ROAD_FIELDS`) and counted in `DecodedTile.roadValuesDefaulted`,
 * never thrown and never refused. `ref`, `network*`, `shield_text*`,
 * `service` and `min_zoom` stay unread (D-2), and so does `name` unless the
 * caller asks for it (#3052, ADR 0096: {@link KEY_NAME}).
 */

/** A street's one-way flag: an OSM `oneway` string. */
export const KEY_ONEWAY = 'oneway';
/** A street's access: an OSM `access` string, read only to tell `no` or `private` from open. */
export const KEY_ACCESS = 'access';
/** Whether a street is a `*_link`: a boolean. */
export const KEY_IS_LINK = 'is_link';

/**
 * A street's name — #3052, ADR 0096: the OSM `name`, read in `roads` alone,
 * only when the caller asks for it (`decodeTile`'s `streetNames`), and kept
 * only on a street. No `name:*`, `ref` or any other label key is read.
 */
export const KEY_NAME = 'name';

/**
 * The most characters of a street's name that are kept: **48**. A longer
 * value is cut at the last whole word inside it; no mapped US street name is
 * near it, and a hostile tile's megabyte string costs one bounded read.
 */
export const STREET_NAME_MAX_CHARS = 48;

/** The most UTF-8 bytes of a name value that are read at all: four a character of {@link STREET_NAME_MAX_CHARS}, and a margin. */
export const STREET_NAME_MAX_BYTES = 256;

/**
 * The `oneway` strings the decoder recognises (ADR 0091 D-2): `yes` runs along
 * the line's vertex order, `-1` against it, and `no` is the default. Any other
 * value is the default and counted.
 */
export const ONEWAY_VALUES = ['yes', '-1', 'no'] as const;

/** The `access` strings that close a street to a rider (ADR 0091 D-3). */
export const CLOSED_ACCESS_VALUES = ['no', 'private'] as const;

/**
 * The `access` strings recognised as open: the four spike 0040 §1 saw at z15
 * besides the two closed ones. Any other string, or a value of another type,
 * is open too, as ADR 0091 D-2 says, and counted.
 */
export const OPEN_ACCESS_VALUES = ['yes', 'permissive', 'destination', 'customers'] as const;

/** MVT geometry types (spec 2.1 §4.3.4). */
export const GEOMETRY_POINT = 1;
export const GEOMETRY_LINE = 2;
export const GEOMETRY_POLYGON = 3;

/**
 * The geometry types each layer carries in Protomaps v4, measured on the 200
 * densest z15 tiles of the published archive: `landuse` polygons; `water`
 * polygons, lines (rivers, streams) and label points; `buildings` polygons and
 * address points; `roads` lines. A feature of a type its layer never carries
 * means the tile is not this schema, and it is refused as `wrong-schema`.
 *
 * `places` is points in the archive (ADR 0055 D-2.4), but a line or a polygon
 * there **drops the feature** rather than refusing the tile (#1632): the
 * place prior is worth less than the tile's footprints, so every type is
 * admitted and only the point is kept.
 */
export const LAYER_GEOMETRY_TYPES: Readonly<Record<ReadLayer, readonly number[]>> = {
  landuse: [GEOMETRY_POLYGON],
  water: [GEOMETRY_POINT, GEOMETRY_LINE, GEOMETRY_POLYGON],
  buildings: [GEOMETRY_POINT, GEOMETRY_POLYGON],
  roads: [GEOMETRY_LINE],
  places: [GEOMETRY_POINT, GEOMETRY_LINE, GEOMETRY_POLYGON],
  pois: [GEOMETRY_POINT, GEOMETRY_LINE, GEOMETRY_POLYGON],
};

/**
 * The geometry types kept from each layer; the others are skipped unread. One
 * a layer, but `water`, whose lines are kept since #2659 (ADR 0054's entry of
 * 2026-11-15): a stream, a river or a canal, by {@link WATER_LINE_KINDS}.
 */
export const LAYER_KEPT_GEOMETRIES: Readonly<Record<ReadLayer, readonly number[]>> = {
  landuse: [GEOMETRY_POLYGON],
  water: [GEOMETRY_POLYGON, GEOMETRY_LINE],
  buildings: [GEOMETRY_POLYGON],
  roads: [GEOMETRY_LINE],
  places: [GEOMETRY_POINT],
  pois: [GEOMETRY_POINT],
};

/**
 * The `water` line `kind`s kept — #2659, and since #2974 all five. Protomaps
 * v4 writes a waterway line with its `waterway` tag as its `kind` and no
 * `kind_detail` (protomaps/basemaps `Water.java`, read 2026-11-15 and again
 * 2026-11-21): `river`, `stream`, `canal`, `ditch` and `drain`. Until #2974 a
 * ditch and a drain were dropped here, because a road crosses one in a
 * culvert and the archive marks no culvert on a line; now they are kept for
 * where one runs BESIDE the road, and `apps/web/src/game/waterways.ts`
 * bridges only {@link BRIDGED_WATER_LINE_KINDS}. Any other `kind`, or none,
 * drops the line unread.
 */
export const WATER_LINE_KINDS = ['river', 'stream', 'canal', 'ditch', 'drain'] as const;

/**
 * The water line `kind`s a road crosses on a bridge — #2659. A ditch or a
 * drain passes under it in a culvert, which is invisible from a bicycle
 * (`apps/web/src/game/waterways.ts` §"What there is not"), so one bridged
 * would be a bridge over every roadside drain.
 */
export const BRIDGED_WATER_LINE_KINDS = ['river', 'stream', 'canal'] as const;

/** The `buildings.kind` values kept. Address points and anything else are dropped. */
export const BUILDING_KINDS = ['building', 'building_part'] as const;

/** The `roads.kind` that is a footway in Protomaps v4. */
export const FOOTWAY_KIND = 'path';

/**
 * The footway set: a `roads` feature is kept when its `kind` is
 * {@link FOOTWAY_KIND} or its `kind_detail` is one of these (#1551, read from
 * docs.protomaps.com/basemaps/layers on 2026-10-21). `track`, `bridleway` and
 * `corridor` are not in it.
 */
export const FOOTWAY_KIND_DETAILS = [
  'sidewalk',
  'footway',
  'crossing',
  'path',
  'pedestrian',
  'steps',
  'cycleway',
] as const;

/**
 * The `roads.kind` values that are streets a rider sees from the route (#1565,
 * read from docs.protomaps.com/basemaps/layers on 2026-10-22): kept whatever
 * their `kind_detail`, unless that makes them a footway, which
 * {@link FOOTWAY_KIND_DETAILS} decides first. `rail`, `ferry`, `aerialway`,
 * `pier` and `aeroway` are not streets and are dropped.
 */
export const STREET_KINDS = ['highway', 'major_road', 'minor_road'] as const;

/** The `roads.kind` of a railway line in Protomaps v4 (#2660). */
export const RAIL_KIND = 'rail';

/**
 * The `kind_detail` values that make a {@link RAIL_KIND} line a railway kept
 * as track — #2660, read from docs.protomaps.com/basemaps/layers on
 * 2026-11-19, where a line's `kind_detail` is its OSM `railway` value: a main
 * line (`rail`), light rail, narrow gauge, a preserved line and a disused one,
 * which keeps its rails. **Not** a `subway`, which runs underground, a
 * `monorail` or a `funicular`, which are not ballasted track, a `tram`, which
 * runs in a street rather than across it, or a `miniature` park railway. Any
 * other detail, or none, drops the line unread.
 */
export const RAIL_KIND_DETAILS = [
  'rail',
  'light_rail',
  'narrow_gauge',
  'preserved',
  'disused',
] as const;

/** The `roads.kind` kept only where its `kind_detail` says it is a street (#1565). */
export const OTHER_ROAD_KIND = 'other';

/** The `kind_detail` values that make an {@link OTHER_ROAD_KIND} road a street (#1565). */
export const OTHER_STREET_KIND_DETAILS = [
  'residential',
  'unclassified',
  'road',
  'living_street',
  'service',
  'alley',
] as const;

/**
 * The `places.kind` values kept (ADR 0055 D-2.1). Any other — `country`,
 * `region`, anything new — drops the point.
 */
export const PLACE_KINDS = ['locality', 'neighbourhood', 'macrohood'] as const;

/**
 * The `places.kind_detail` values kept (ADR 0055 D-2.2): the OSM `place`
 * value. Any other — `neighbourhood`, `isolated_dwelling`, anything new — or
 * none drops the point.
 */
export const PLACE_KIND_DETAILS = [
  'city',
  'town',
  'village',
  'hamlet',
  'suburb',
  'quarter',
] as const;

/**
 * `population_rank`'s range, inclusive (ADR 0055 D-2.3): the archive writes
 * `i + 1` for the highest of eighteen population breaks reached. A value
 * absent, not an integer, or outside it drops the point.
 */
export const MIN_POPULATION_RANK = 1;
export const MAX_POPULATION_RANK = 18;

/*
 * ## The POI classes (#2975, ADR 0054's entry of 2026-11-21)
 *
 * A `pois` point is read for its `kind` alone — Protomaps v4 writes an OSM
 * `amenity`, `shop` or `tourism` value there as it is (`Pois.java`) — and
 * only to give the footprint it stands in one of three looks. Every POI is
 * written at z15 (`setZoomRange(min(minZoom, 15), 15)`), so the corridor's
 * z15 tiles hold them all. A named polygon (a shop mapped on its building, a
 * fuel station's forecourt) is written as a point on its surface; an unnamed
 * one is not written at all.
 *
 * Measured on 2026-11-21 on nine z15 tiles of `basemap-us-oyl-20261031`:
 * every feature of the layer was a point, and the densest tile (midtown
 * Manhattan) held 2,584, of which most are trees, crossings and street
 * furniture and 754 are of a class below. The keys besides the names were `kind`, `kind_detail`,
 * `min_zoom`, `elevation`, `iata` and `script2`; only `kind` is looked up.
 */

/** What a POI makes of the footprint it falls in: its three looks. */
export const POI_CLASSES = ['shop', 'cafe', 'fuel'] as const;
export type PoiClass = (typeof POI_CLASSES)[number];

/**
 * Which `kind`s are which class. A shop: a `shop` value whose premises have a
 * shop window on the street. A café: somewhere to eat or drink, which gets an
 * awning. A fuel station: `fuel`. Any other kind — a tree, a crossing, a bus
 * stop, a hotel, a car dealer — drops the point unread. A `Map`, not an
 * object, so a kind such as `constructor` is never found on a prototype.
 */
export const POI_CLASS_OF_KIND: ReadonlyMap<string, PoiClass> = new Map<string, PoiClass>([
  ...(
    [
      'alcohol',
      'bakery',
      'bank',
      'beauty',
      'beverages',
      'bicycle',
      'books',
      'butcher',
      'charity',
      'cheese',
      'chemist',
      'chocolate',
      'clothes',
      'coffee',
      'computer',
      'confectionery',
      'convenience',
      'copyshop',
      'cosmetics',
      'deli',
      'department_store',
      'doityourself',
      'dry_cleaning',
      'electronics',
      'fabric',
      'fashion',
      'florist',
      'furniture',
      'gift',
      'greengrocer',
      'grocery',
      'hairdresser',
      'hardware',
      'hifi',
      'jewelry',
      'laundry',
      'mobile_phone',
      'music',
      'newsagent',
      'optician',
      'outdoor',
      'pastry',
      'perfumery',
      'pet',
      'pharmacy',
      'photo',
      'post_office',
      'retail',
      'second_hand',
      'shoes',
      'sports',
      'stationery',
      'supermarket',
      'tea',
      'tobacco',
      'toys',
      'travel_agency',
      'variety_store',
      'video_games',
      'wine',
    ] as const
  ).map((kind) => [kind, 'shop'] as const),
  ...(
    [
      'bar',
      'biergarten',
      'cafe',
      'fast_food',
      'food_court',
      'ice_cream',
      'pub',
      'restaurant',
    ] as const
  ).map((kind) => [kind, 'cafe'] as const),
  ['fuel', 'fuel'],
]);

/**
 * When two POIs fall in one footprint, the class it takes: a fuel station's
 * over a café's over a shop's, so a forecourt shop is still a fuel station
 * and a strip with one café gets the café's awning.
 */
export const POI_CLASS_RANK: Readonly<Record<PoiClass, number>> = { shop: 0, cafe: 1, fuel: 2 };

/**
 * How far outside a footprint's outer ring a POI may stand and still be its,
 * metres, where no footprint holds it. A shop or a café is mapped as a node
 * inside its building or at its door, so **3** m. A fuel station is mapped as
 * its forecourt, which Protomaps writes as a point on the forecourt's surface
 * — under the canopy or on the tarmac between it and the kiosk — so **30** m,
 * to the nearest footprint.
 */
export const POI_REACH_METRES: Readonly<Record<PoiClass, number>> = {
  shop: 3,
  cafe: 3,
  fuel: 30,
};

/*
 * ## The traffic signals (#4365, ADR 0054's entry of 2026-12-14)
 *
 * A `pois` point whose `kind` is `traffic_signals` is an OSM
 * `highway=traffic_signals` node: Protomaps v4's `Pois.java` writes any
 * `highway` value as the kind (its rule `with("highway")` →
 * `fromTag("highway")`), and every point at z15. Measured on 2026-12-14 on
 * four downtown z15 tiles of `basemap-us-oyl-20261031` (midtown Manhattan,
 * the Chicago Loop, downtown Seattle and Center City Philadelphia): 61, 94,
 * 31 and 92 `traffic_signals` points, every one a point. The tile build is
 * unchanged.
 *
 * Kept as its kind and its point and nothing else: no name, `kind_detail` or
 * id is ever decoded, as no POI's is. **Scenery only** — what
 * `apps/web/src/game/traffic-lights.ts` stands at the roadside, and nothing a
 * rider is ever asked to stop for.
 *
 * `stop` (OSM `highway=stop`) is in the same layer, but a stop sign needs a
 * plate the sign atlas does not draw, so it is not kept: a point nothing
 * draws is not held (#4365's "only if they come at no extra cost").
 */

/** The `pois` kinds kept as a {@link SignalFeature}: the traffic signals alone. */
export const SIGNAL_KINDS = ['traffic_signals'] as const;

/** The MVT layer version this decoder reads (spec 2.1). */
export const MVT_VERSION = 2;

/** Layer extents admitted. 0 would divide by zero; Protomaps writes 4096. */
export const MIN_EXTENT = 1;
export const MAX_EXTENT = 2 ** 16;

/**
 * How far outside the tile a coordinate may lie, in extents. The published
 * archive's tiles reach about half an extent past each edge (−2,027 to 6,140
 * at extent 4,096 on the densest 200); one full extent either side is
 * admitted and anything further is malformed.
 */
export const COORDINATE_BUFFER_EXTENTS = 1;

/**
 * A `kind` is lower-case ASCII letters, digits and `_`, at most this long. A
 * value of any other shape is not a Protomaps kind, and is never turned into a
 * string: the feature is dropped.
 */
export const MAX_KIND_LENGTH = 64;

/**
 * A height above this many metres is dropped to `null`. The tallest building
 * in the world is 828 m; a larger value is an error or an attack, and would
 * only make the renderer draw a spike.
 */
export const MAX_HEIGHT_METRES = 1_000;

/*
 * ## The building fields (#1789, ADR 0054's entry of 2026-11-01)
 *
 * Twelve keys this project's archive writes on the z15 `buildings` features
 * (#1557's profile, `apps/web/tools/basemap/`), and Protomaps' published build
 * does not. They are looked up **in `buildings` alone**, and each value is
 * whitelisted or clamped again here, at read: an archive a self-hoster
 * configures was not built by that profile, and a value can be any length or
 * shape. A value the rule cannot bring within it, and an absent one, is
 * `null`.
 *
 * No string from a tile is kept: an enum value is compared byte for byte with
 * the lists below, and what is kept is the list's own constant. A number is
 * clamped, a palette index is kept only inside the palette, and a string where
 * a number belongs is `null` — the decoder never parses a tile's string into a
 * number. `apps/web/tools/basemap/building-fields.test.ts` holds these lists
 * equal to the profile's.
 */

/** `building_type`: the profile's 29 building types. `yes`, and every other value, is `null`. */
export const BUILDING_TYPES = [
  'house',
  'detached',
  'semidetached_house',
  'terrace',
  'bungalow',
  'farm',
  'apartments',
  'residential',
  'garage',
  'garages',
  'carport',
  'shed',
  'barn',
  'farm_auxiliary',
  'cowshed',
  'stable',
  'commercial',
  'retail',
  'office',
  'supermarket',
  'industrial',
  'warehouse',
  'church',
  'chapel',
  'cathedral',
  'school',
  'civic',
  'government',
  'townhall',
] as const;

/** `roof_shape`: #1557's 2026-10-24 table, plus `saltbox`. */
export const ROOF_SHAPES = [
  'flat',
  'gabled',
  'hipped',
  'pyramidal',
  'skillion',
  'half-hipped',
  'gambrel',
  'side_hipped',
  'mansard',
  'saltbox',
] as const;

export const ROOF_ORIENTATIONS = ['along', 'across'] as const;

export const WALL_MATERIALS = [
  'brick',
  'wood',
  'stone',
  'concrete',
  'glass',
  'metal',
  'plaster',
] as const;

export const ROOF_MATERIALS = ['roof_tiles', 'slate', 'metal', 'asphalt', 'concrete'] as const;

/** `landmark`: a kind of building, never a name (ADR 0054 D-5.7). */
export const LANDMARKS = ['worship', 'townhall', 'school'] as const;

/** The profile's palette (`BuildingPalette.ENTRIES`): a colour is an index below this, else `null`. */
export const BUILDING_PALETTE_SIZE = 20;

/** `roof_direction`'s step: a direction is kept as a multiple of it in `[0, 360)`. */
export const ROOF_DIRECTION_STEP_DEGREES = 15;

/**
 * `start_year`'s read-time bounds, two constants of the decoder's own (ADR
 * 0054's entry of 2026-11-01, the revision of 2026-11-01 on #1789). The
 * profile writes no year past its build year, but that bound is in the
 * build's record and in no tile, so it cannot be applied here.
 */
export const MIN_START_YEAR = 1600;
export const MAX_START_YEAR = 2100;

/**
 * How one building field is read.
 *
 * - `enum`: an MVT string equal, byte for byte, to one of `values`; kept as
 *   that list's constant. Anything else — another string, a number, a bool —
 *   is `null`.
 * - `clamped`: an MVT number, finite; at or below `min` it is `min`, at or
 *   above `max` it is `max`, else rounded down (the profile's own rule). A
 *   string, a bool, `NaN` or an infinity is `null`.
 * - `index`: an MVT number that is a whole number in `[0, size)`; anything
 *   else is `null`. Not clamped: the next index is another colour.
 * - `direction`: an MVT number, finite, rounded to the nearest `step` and
 *   wrapped into `[0, 360)`, as the profile quantises it.
 */
export type BuildingFieldRule =
  | { readonly key: string; readonly kind: 'enum'; readonly values: readonly string[] }
  | { readonly key: string; readonly kind: 'clamped'; readonly min: number; readonly max: number }
  | { readonly key: string; readonly kind: 'index'; readonly size: number }
  | { readonly key: string; readonly kind: 'direction'; readonly step: number };

/**
 * Every building field `BuildingFeature` carries beyond `kind`, `height` and
 * `min_height`, by its name there, with the tile key it is read from and its
 * rule. The one list: the decoder reads these, the corridor packs these, and
 * the tests enumerate these, so a field added anywhere else is a red test.
 */
export const BUILDING_FIELD_RULES = {
  buildingType: { key: 'building_type', kind: 'enum', values: BUILDING_TYPES },
  levels: { key: 'levels', kind: 'clamped', min: 1, max: 100 },
  roofLevels: { key: 'roof_levels', kind: 'clamped', min: 0, max: 5 },
  roofShape: { key: 'roof_shape', kind: 'enum', values: ROOF_SHAPES },
  roofOrientation: { key: 'roof_orientation', kind: 'enum', values: ROOF_ORIENTATIONS },
  roofDirectionDegrees: {
    key: 'roof_direction',
    kind: 'direction',
    step: ROOF_DIRECTION_STEP_DEGREES,
  },
  wallColour: { key: 'wall_colour', kind: 'index', size: BUILDING_PALETTE_SIZE },
  roofColour: { key: 'roof_colour', kind: 'index', size: BUILDING_PALETTE_SIZE },
  wallMaterial: { key: 'wall_material', kind: 'enum', values: WALL_MATERIALS },
  roofMaterial: { key: 'roof_material', kind: 'enum', values: ROOF_MATERIALS },
  startYear: { key: 'start_year', kind: 'clamped', min: MIN_START_YEAR, max: MAX_START_YEAR },
  landmark: { key: 'landmark', kind: 'enum', values: LANDMARKS },
} as const satisfies Readonly<Record<string, BuildingFieldRule>>;

/** A building field's name in `BuildingFeature`. */
export type BuildingFieldName = keyof typeof BUILDING_FIELD_RULES;

/** {@link BUILDING_FIELD_RULES}' names, in its order: the order the decoder matches keys in. */
export const BUILDING_FIELD_NAMES = Object.keys(
  BUILDING_FIELD_RULES,
) as readonly BuildingFieldName[];

/** Every building field `null`: a footprint from a tile that carries none of them. */
export const NO_BUILDING_FIELDS: BuildingFields = {
  buildingType: null,
  levels: null,
  roofLevels: null,
  roofShape: null,
  roofOrientation: null,
  roofDirectionDegrees: null,
  wallColour: null,
  roofColour: null,
  wallMaterial: null,
  roofMaterial: null,
  startYear: null,
  landmark: null,
};

/**
 * Every road field at its default (#2892): not one-way, open, not a link. What
 * a street gets for a field the tile does not carry, or carries a value the
 * lists above do not name.
 */
export const NO_ROAD_FIELDS: StreetRoadFields = {
  oneway: 'no',
  access: 'open',
  isLink: false,
};
