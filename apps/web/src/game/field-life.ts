// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Life in the fields — #3286: small herds of cows and sheep grazing on a
 * mapped `meadow`, `grassland` or (since #4366) `farmland`, and on the open
 * rural ground the land mask reads where no land use is mapped, and round
 * bales on mapped `farmland` in late summer and autumn. Until #3286 the
 * corridor's fields were ground with hedges, walls and fences round them and
 * nothing standing in them.
 *
 * ⚠️ **Scenery, never an obstacle.** Nothing here is read by a simulation, a
 * score or the trainer: a piece is a place, a heading, a pose and a level of
 * detail, handed to the view (`port.ts` §`SceneFrame.fieldLife`) and drawn in
 * ONE call of its own (`three-renderer.ts` §`FieldLifeBelt`).
 *
 * ## Where a piece stands — a mapped field, or inferred open ground
 *
 * The ground is cut into cells of a fixed size in the corridor's own metres
 * ({@link FIELD_HERD_CELL_METRES} for the herds, {@link FIELD_BALE_CELL_METRES}
 * for the bales), and each cell is hashed from the ride's seed and the cell:
 * whether it holds a herd (or a field of bales), where its middle is, which
 * animal, how many, and each one's place, heading and pose. So a place is the
 * same on every ask and every lap, whatever the window asked about.
 *
 * A cell's herd belongs to the mapped polygon its middle is in, and a member
 * stands only where all of these hold:
 *
 * - it and the four points {@link FIELD_LIFE_EDGE_METRES} from it along each
 *   axis are inside that same polygon — so it stands inside the field's
 *   boundary, never on the hedge or the wall that runs along its edge;
 * - the land mask says `farmland` there (`land-class.ts`), so a wood, a pond
 *   or a building mapped over the field outranks it;
 * - it is at least {@link FIELD_LIFE_ROAD_CLEAR_METRES} from the middle of
 *   any stretch of the ridden road, and {@link FIELD_LIFE_STREET_CLEAR_METRES}
 *   from every mapped street and path: never on a road or a verge;
 * - it is at least {@link FIELD_LIFE_BUILDING_CLEAR_METRES} from the box of
 *   every mapped footprint (#4366): never on a building or in its yard;
 * - it keeps {@link FIELD_LIFE_SPACING_METRES} from every other piece of its
 *   cell.
 *
 * ## Inferred open ground — #4366
 *
 * The project's survey of its own US archive (spike 0031) found no land-use
 * polygon at all on the rural corridors it sampled, so a herd that needs a
 * mapped meadow never stands on a US farm road. Where a herd cell's middle is
 * in no mapped grazing field, the herd may stand on the ground the mask reads
 * as open and rural instead, at {@link FIELD_HERD_INFERRED_SHARE} of the
 * cells. That ground is the herd's middle reading:
 *
 * - `other` in the mask: covered, and not built-up by inference from the
 *   streets (`land-class.ts` §`inferBuiltUp`) — so a gridded suburb with no
 *   land use has none;
 * - inside no mapped land-use polygon of any kind. The mask also reads
 *   `other` inside a polygon whose kind its class table does not name (a
 *   `stadium`, a `quarry`), and leaves the streets under one uninferred, so
 *   the mask alone would graze a street grid a polygon like that covers;
 * - at least {@link FIELD_INFERRED_TOWN_CLEAR_METRES} from built-up land,
 *   mapped or inferred ({@link LandClassMask.builtUpDistances});
 * - at most {@link FIELD_INFERRED_MOST_FOOTPRINTS} mapped footprints within
 *   {@link FIELD_INFERRED_FOOTPRINT_REACH_METRES} — a farmstead or two, never a
 *   street of houses, so a suburb mapped as footprints and nothing else (#2655)
 *   has none.
 *
 * Each member then stands where the mask says `other` at it and at the four
 * points {@link FIELD_LIFE_EDGE_METRES} from it — clear of the edge of a wood,
 * water, a park or built-up land — inside no mapped land-use polygon, and by
 * every other rule above: the road, the streets and paths, the buildings, the
 * spacing.
 *
 * A member of a herd also keeps {@link FIELD_LIFE_SPACING_METRES} from every
 * bale planned, laid or not in the season: since #4366 one `farmland` polygon
 * holds both, and nothing else keeps a cow off a bale.
 *
 * A corridor with no meadow, grassland or farmland and no open rural ground
 * has none, and a ride with no corridor is never asked: with no mask nothing
 * reads `other`.
 *
 * ## Placed still; moved by the view since #4388
 *
 * An animal is PLACED grazing (head down) or head up, chosen by its hash.
 * Since the owner's ruling of 2026-11-28 on #3384 the animals are models
 * (`field-life-shapes.ts`; since #4387 modelled by the asset pipeline); none
 * lies down. Since #4388 the view moves them as they idle
 * (`field-life-motion.ts`): the place, the heading and the pose here are
 * where each stands and how it mostly holds itself, and what this file adds
 * for that is each animal's own hash ({@link FieldLife.beat}) and how far it
 * may step ({@link FieldLife.stride}) without leaving the rules above. No
 * place moved for it: the same animals stand where they stood.
 *
 * ## The season is the view's
 *
 * Bales are planned whatever the date; the view draws them only while
 * {@link balesInSeason} says the route's own season (`season.ts`, told
 * through `port.ts` §`GameView.setSeason`) is late summer or autumn.
 */

import type {
  BuildingFeature,
  LandUseFeature,
  PathFeature,
  StreetFeature,
} from '@onyourleft/map-features';

import type { LandClassMask } from './land-class';
import type { Season } from './season';
import { mixInto, uniformFrom } from './seeded';
import type { Steps } from './steps';

/** What stands in a field. */
export type FieldLifeKind = 'cow' | 'sheep' | 'bale';

/** How a piece stands: an animal head down in the grass or head up; a bale is `lying`. */
export type FieldLifePose = 'grazing' | 'head-up' | 'lying';

/** Which of a piece's two shapes it is drawn as. A bale has one, at both. */
export type FieldLifeLevel = 'near' | 'far';

/** One piece of field life, in the corridor's local metres. */
export interface FieldLife {
  readonly kind: FieldLifeKind;
  readonly pose: FieldLifePose;
  readonly x: number;
  /** The drawn ground under its middle. */
  readonly y: number;
  readonly z: number;
  /** three's yaw: its nose points along `(sin heading, cos heading)` in `x, z`. */
  readonly heading: number;
  readonly level: FieldLifeLevel;
  /** Its hash: which coat it wears. @see fieldLifeLook */
  readonly look: number;
  /**
   * An animal's own hash — #4388: when it lifts its head, flicks an ear or
   * steps (`field-life-motion.ts`). A herd shares a {@link look}; no two of
   * its members share this. Absent on a bale, and an animal without one is
   * drawn still.
   */
  readonly beat?: number | undefined;
  /**
   * How far an animal may step forward along its heading and back, metres —
   * #4388: {@link FIELD_LIFE_STRIDE_METRES} where every point of that step
   * passes the rules its place passed, else nought, and then it only turns
   * where it stands. @see strideOf
   */
  readonly stride?: number | undefined;
  /**
   * How far the drawn ground at the end of its stride is above the ground
   * under it, metres (`scene.ts` §`fieldLife`). Absent, it steps level.
   */
  readonly rise?: number | undefined;
}

/** The field life a frame carries: the animals, nearest the rider first, then the bales. */
export interface FieldLifeInView {
  readonly pieces: readonly FieldLife[];
}

/** No field life: a corridor with no field in reach. */
export const NO_FIELD_LIFE: FieldLifeInView = Object.freeze({ pieces: Object.freeze([]) });

/**
 * The mapped kinds a herd grazes on: **`meadow`**, **`grassland`** and, since
 * #4366, **`farmland`** — US pasture is often tagged `landuse=farmland`.
 */
export const GRAZING_KINDS: ReadonlySet<string> = new Set(['meadow', 'grassland', 'farmland']);

/** The mapped kind bales lie on: **`farmland`**, the arable field. */
export const BALE_KINDS: ReadonlySet<string> = new Set(['farmland']);

/**
 * How near the middle of the ridden road no piece stands, in metres: **25** —
 * "well back from the road": the 3.5 m half-road, the verge, the roadside
 * hedge at 5.6 m (`settlements.ts` §`FIELD_EDGE_LATERAL_METRES`) and a
 * headland inside it.
 */
export const FIELD_LIFE_ROAD_CLEAR_METRES = 25;

/** How near a mapped street's or path's line no piece stands, in metres: **10**. */
export const FIELD_LIFE_STREET_CLEAR_METRES = 10;

/**
 * How far inside its field's mapped edge a piece stands at least, in metres:
 * **4** — clear of the hedge or wall on the edge, a cow's length.
 */
export const FIELD_LIFE_EDGE_METRES = 4;

/** How far apart two pieces of one cell stand at least, in metres: **2.5**. */
export const FIELD_LIFE_SPACING_METRES = 2.5;

/**
 * How far an animal steps when it steps, metres — #4388: a cow **1**, about
 * two of its paces, a sheep **0.6**. All of it or none: {@link strideOf}.
 */
export const FIELD_LIFE_STRIDE_METRES: Readonly<Record<'cow' | 'sheep', number>> = {
  cow: 1,
  sheep: 0.6,
};

/** How many points of a stride are asked about, evenly, its end among them: **4**. */
export const FIELD_LIFE_STRIDE_SAMPLES = 4;

/** The side of a herd's cell, metres: **60**. One herd a cell at most. */
export const FIELD_HERD_CELL_METRES = 60;

/** The share of grazing cells that hold a herd: **0.4**. */
export const FIELD_HERD_SHARE = 0.4;

/**
 * The share of cells on inferred open ground that hold a herd — #4366:
 * **0.12**, {@link FIELD_HERD_SHARE} times the 29 % of US land that is
 * grassland pasture and range (USDA ERS, *Major Land Uses*, 2017). A mapped
 * meadow is known to be grass; unmapped open ground is as likely to be a crop,
 * scrub or a lawn, so it is grazed only about as often as US land is.
 */
export const FIELD_HERD_INFERRED_SHARE = 0.12;

/**
 * How near the box of a mapped footprint no piece stands, in metres: **10** —
 * #4366, a farmyard's width round a house or a barn.
 */
export const FIELD_LIFE_BUILDING_CLEAR_METRES = 10;

/**
 * How far from built-up land, mapped or inferred, a herd's middle on inferred
 * ground stands at least, in metres: **100** — #4366. Inferred built-up land
 * reaches only 60 m from a street (`land-class.ts` §`INFERRED_REACH_METRES`),
 * so the backs of a town's lots past it still read `other`; 100 m keeps a
 * herd beyond them.
 */
export const FIELD_INFERRED_TOWN_CLEAR_METRES = 100;

/**
 * How far round a herd's middle on inferred ground its footprints are
 * counted, in metres: **200** — #4366. @see FIELD_INFERRED_MOST_FOOTPRINTS
 */
export const FIELD_INFERRED_FOOTPRINT_REACH_METRES = 200;

/**
 * The most mapped footprints within {@link FIELD_INFERRED_FOOTPRINT_REACH_METRES}
 * of a herd's middle on inferred ground: **12** — #4366. A farmstead's house,
 * barns and sheds, or two of them; a suburb's lots of about a tenth of a
 * hectare put a hundred houses in that 12.6 ha disc. Many US suburbs map
 * every footprint and no land use (#2655), and read `other` in the mask.
 */
export const FIELD_INFERRED_MOST_FOOTPRINTS = 12;

/** The side of a field of bales' cell, metres: **70**. */
export const FIELD_BALE_CELL_METRES = 70;

/** The share of arable cells whose field has been baled: **0.3**. */
export const FIELD_BALE_SHARE = 0.3;

/** The share of herds that are sheep rather than cows: **0.45**. */
export const SHEEP_SHARE = 0.45;

/** How many cows a herd is, and how far from its middle they spread, metres. */
const COW_HERD = { least: 3, most: 6, spread: 14 } as const;

/** How many sheep a flock is, and how far from its middle they spread, metres. */
const SHEEP_FLOCK = { least: 5, most: 10, spread: 11 } as const;

/** How many bales a baled field's cell holds, and how far from its middle they lie, metres. */
const BALE_FIELD = { least: 4, most: 9, spread: 24 } as const;

/** The share of animals grazing, head down; the rest stand with their heads up. */
const GRAZING_SHARE = 0.6;

/** How far round the place asked about a piece is planned, metres: **200**. */
export const FIELD_LIFE_REACH_METRES = 200;

/** How near the rider an animal is drawn at its near level at most, metres: **60**. */
export const FIELD_LIFE_NEAR_METRES = 60;

/**
 * How many animals a frame draws at their near level at most: **6**. The rest
 * of {@link FIELD_ANIMALS_MAX} are the far level, since #4387 the modelled
 * animal at 140 triangles (`field-life-shapes.ts`).
 */
export const FIELD_ANIMALS_NEAR_MAX = 6;

/** How many animals a frame carries at most: **30**, the nearest the place asked about. */
export const FIELD_ANIMALS_MAX = 30;

/** How many bales a frame carries at most: **18**, the nearest the place asked about. */
export const FIELD_BALES_MAX = 18;

/** How far up the road from the rider the place asked about is, metres: **40**. */
export const FIELD_LIFE_AHEAD_METRES = 40;

/** The cell the place asked about is held to between asks, metres: **16**. @see FIELD_LIFE_AHEAD_METRES */
export const FIELD_LIFE_CELL_METRES = 16;

/** The key field life is hashed under, outside anything else's. */
const FIELD_LIFE_KEY = 0x3286_0000;

/** What a member's hash is mixed with for its {@link FieldLife.beat}, apart from its place's streams. */
const FIELD_LIFE_BEAT_KEY = 0x4388;

/** What {@link fieldLifeAt} is planned from. */
export interface FieldLifeSite {
  readonly seed: number;
  /** The corridor's land use; only its grazing and arable kinds are read. */
  readonly landUse: readonly LandUseFeature[];
  /**
   * The land mask: a piece stands only where it says `farmland` in a mapped
   * field, and `other` on inferred ground, which also reads how far built-up
   * land is.
   */
  readonly land: Pick<LandClassMask, 'classAt' | 'builtUpDistances'>;
  /** Every mapped footprint, which no piece stands on or beside. */
  readonly buildings: readonly BuildingFeature[];
  /** Every mapped street and path, which no piece stands on. */
  readonly streets: readonly StreetFeature[];
  readonly paths: readonly PathFeature[];
  /**
   * How far `(x, z)` is from the middle of any stretch of the ridden road,
   * searching no further than `reach`; past it, anything at least `reach`.
   */
  readonly road: (x: number, z: number, reach: number) => number;
}

/** One field polygon and its box, for the first test. */
interface Field {
  readonly feature: LandUseFeature;
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
}

/** One line and its box. */
interface Line {
  readonly line: Float32Array;
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
}

/** The grazing and the arable fields of a corridor's land use, each with its box. */
const fieldsOf = new WeakMap<readonly LandUseFeature[], Fields>();

/**
 * A corridor's grazing and arable fields, and since #4366 every mapped
 * `landuse` polygon of any kind, which no member on inferred ground stands in.
 */
interface Fields {
  readonly grazing: readonly Field[];
  readonly arable: readonly Field[];
  readonly mapped: readonly Field[];
}

/** The boxes of a corridor's streets and paths. */
const linesOf = new WeakMap<readonly unknown[], readonly Line[]>();

function fieldsIn(landUse: readonly LandUseFeature[]): Fields {
  let held = fieldsOf.get(landUse);
  if (held === undefined) {
    const grazing: Field[] = [];
    const arable: Field[] = [];
    const mapped: Field[] = [];
    for (const feature of landUse) {
      // A water polygon reads `water` in the mask, which keeps a herd off it.
      if (feature.layer !== 'landuse') continue;
      const box = boxOf(feature.rings);
      if (box === undefined) continue;
      // #4366: mapped farmland is both, so one field object serves the lists.
      const field = { feature, ...box };
      mapped.push(field);
      if (GRAZING_KINDS.has(feature.kind)) grazing.push(field);
      if (BALE_KINDS.has(feature.kind)) arable.push(field);
    }
    held = { grazing, arable, mapped };
    fieldsOf.set(landUse, held);
  }
  return held;
}

/** The side of a cell of {@link Footprints}' grid, metres: **100**. */
const FOOTPRINT_CELL_METRES = 100;

/**
 * A corridor's footprints, bucketed by the grid cell of their box's middle —
 * #4366: the boxes, for the clearance, and how many `building`s (never a
 * `building_part`, which repeats its building) for the count.
 */
interface Footprints {
  readonly cells: ReadonlyMap<number, readonly FootprintBox[]>;
}

interface FootprintBox {
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
  readonly middleX: number;
  readonly middleZ: number;
  readonly counted: boolean;
}

/** The footprints of a corridor's buildings. */
const footprintsOf = new WeakMap<readonly BuildingFeature[], Footprints>();

/**
 * A grid cell's key: a small integer for any cell within 32 768 cells of the
 * origin — 3 276 km for a footprint's 100 m cell, and since #4366 2 293 km
 * for a bale's 70 m cell.
 */
function cellKey(cellX: number, cellZ: number): number {
  return (cellX + 32_768) * 65_536 + (cellZ + 32_768);
}

function footprintsIn(buildings: readonly BuildingFeature[]): Footprints {
  let held = footprintsOf.get(buildings);
  if (held === undefined) {
    const cells = new Map<number, FootprintBox[]>();
    for (const building of buildings) {
      const box = boxOf(building.rings);
      if (box === undefined) continue;
      const middleX = (box.minX + box.maxX) / 2;
      const middleZ = (box.minZ + box.maxZ) / 2;
      const key = cellKey(
        Math.floor(middleX / FOOTPRINT_CELL_METRES),
        Math.floor(middleZ / FOOTPRINT_CELL_METRES),
      );
      const into = cells.get(key) ?? [];
      into.push({ ...box, middleX, middleZ, counted: building.kind === 'building' });
      cells.set(key, into);
    }
    held = { cells };
    footprintsOf.set(buildings, held);
  }
  return held;
}

/** Every footprint whose middle's cell is within `reach` of `(x, z)`'s, to `visit` until it says stop. */
function eachFootprintNear(
  footprints: Footprints,
  x: number,
  z: number,
  reach: number,
  visit: (box: FootprintBox) => boolean,
): void {
  const cellX = Math.floor(x / FOOTPRINT_CELL_METRES);
  const cellZ = Math.floor(z / FOOTPRINT_CELL_METRES);
  const cells = Math.ceil(reach / FOOTPRINT_CELL_METRES);
  for (let dx = -cells; dx <= cells; dx += 1) {
    for (let dz = -cells; dz <= cells; dz += 1) {
      for (const box of footprints.cells.get(cellKey(cellX + dx, cellZ + dz)) ?? []) {
        if (!visit(box)) return;
      }
    }
  }
}

/**
 * Whether `(x, z)` is within {@link FIELD_LIFE_BUILDING_CLEAR_METRES} of a
 * footprint's box. Searched over the point's cell and its eight neighbours: a
 * box that comes that near from a middle further off is more than 180 m long,
 * a factory's, and is missed.
 */
function nearABuilding(
  footprints: Footprints,
  x: number,
  z: number,
  clear = FIELD_LIFE_BUILDING_CLEAR_METRES,
): boolean {
  let near = false;
  eachFootprintNear(footprints, x, z, FOOTPRINT_CELL_METRES, (box) => {
    const ox = Math.max(box.minX - x, 0, x - box.maxX);
    const oz = Math.max(box.minZ - z, 0, z - box.maxZ);
    near = ox * ox + oz * oz < clear * clear;
    return !near;
  });
  return near;
}

/** How many `building` footprints have their middle within `reach` of `(x, z)`, counting no further than `most + 1`. */
function footprintsWithin(
  footprints: Footprints,
  x: number,
  z: number,
  reach: number,
  most: number,
): number {
  let count = 0;
  eachFootprintNear(footprints, x, z, reach, (box) => {
    if (box.counted && Math.hypot(box.middleX - x, box.middleZ - z) <= reach) count += 1;
    return count <= most;
  });
  return count;
}

/** Scratch for {@link LandClassMask.builtUpDistances}: one point in, one distance out. */
const TOWN_POINT = new Float64Array(2);
const TOWN_DISTANCE = new Float64Array(1);

/**
 * Whether a herd may stand on inferred open ground about `(x, z)` — #4366,
 * the header's four rules for its middle.
 */
function openRuralGround(
  site: FieldLifeSite,
  mapped: readonly Field[],
  footprints: Footprints,
  x: number,
  z: number,
): boolean {
  if (site.land.classAt(x, z) !== 'other') return false;
  if (fieldAt(mapped, x, z) !== undefined) return false;
  TOWN_POINT[0] = x;
  TOWN_POINT[1] = z;
  site.land.builtUpDistances(TOWN_POINT, 1, TOWN_DISTANCE);
  if ((TOWN_DISTANCE[0] as number) < FIELD_INFERRED_TOWN_CLEAR_METRES) return false;
  return (
    footprintsWithin(
      footprints,
      x,
      z,
      FIELD_INFERRED_FOOTPRINT_REACH_METRES,
      FIELD_INFERRED_MOST_FOOTPRINTS,
    ) <= FIELD_INFERRED_MOST_FOOTPRINTS
  );
}

function linesIn(features: readonly { readonly line: Float32Array }[]): readonly Line[] {
  let held = linesOf.get(features);
  if (held === undefined) {
    held = features.flatMap(({ line }) => {
      const box = boxOf([line]);
      return box === undefined ? [] : [{ line, ...box }];
    });
    linesOf.set(features, held);
  }
  return held;
}

function boxOf(
  rings: readonly Float32Array[],
): { minX: number; maxX: number; minZ: number; maxZ: number } | undefined {
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minZ = Number.POSITIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;
  for (const ring of rings) {
    for (let at = 0; at + 1 < ring.length; at += 2) {
      const x = ring[at] as number;
      const z = ring[at + 1] as number;
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minZ = Math.min(minZ, z);
      maxZ = Math.max(maxZ, z);
    }
  }
  return minX <= maxX ? { minX, maxX, minZ, maxZ } : undefined;
}

/** Even-odd: inside the outer ring and outside every hole. */
function insideRings(rings: readonly Float32Array[], x: number, z: number): boolean {
  let inside = false;
  for (const ring of rings) {
    const count = ring.length / 2;
    for (let i = 0, j = count - 1; i < count; j = i, i += 1) {
      const xi = ring[i * 2] as number;
      const zi = ring[i * 2 + 1] as number;
      const xj = ring[j * 2] as number;
      const zj = ring[j * 2 + 1] as number;
      if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
    }
  }
  return inside;
}

/** Whether `(x, z)` and the four points `margin` from it along each axis are all inside `field`. */
function wellInside(field: Field, x: number, z: number, margin: number): boolean {
  if (
    x - margin < field.minX ||
    x + margin > field.maxX ||
    z - margin < field.minZ ||
    z + margin > field.maxZ
  ) {
    return false;
  }
  const rings = field.feature.rings;
  return (
    insideRings(rings, x, z) &&
    insideRings(rings, x - margin, z) &&
    insideRings(rings, x + margin, z) &&
    insideRings(rings, x, z - margin) &&
    insideRings(rings, x, z + margin)
  );
}

/**
 * Whether every point within `room` of `(x, z)`, a point INSIDE `field`, is
 * inside it too: no stretch of any ring comes that near. Then
 * {@link wellInside} holds of every point whose own margin is still within
 * `room` of `(x, z)`, which is what a stride asks of its samples at once.
 * Asked only of a member's own place, which {@link standsAt} found inside.
 */
function insideWithRoom(field: Field, x: number, z: number, room: number): boolean {
  const squared = room * room;
  for (const ring of field.feature.rings) {
    const count = ring.length / 2;
    for (let i = 0, j = count - 1; i < count; j = i, i += 1) {
      const ax = ring[j * 2] as number;
      const az = ring[j * 2 + 1] as number;
      const dx = (ring[i * 2] as number) - ax;
      const dz = (ring[i * 2 + 1] as number) - az;
      const length = dx * dx + dz * dz;
      const t =
        length === 0 ? 0 : Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / length));
      const ox = x - (ax + dx * t);
      const oz = z - (az + dz * t);
      if (ox * ox + oz * oz <= squared) return false;
    }
  }
  return true;
}

/** Whether `(x, z)` is within `clear` of any of `lines`. */
function nearALine(lines: readonly Line[], x: number, z: number, clear: number): boolean {
  const squared = clear * clear;
  for (const each of lines) {
    if (
      x < each.minX - clear ||
      x > each.maxX + clear ||
      z < each.minZ - clear ||
      z > each.maxZ + clear
    ) {
      continue;
    }
    const line = each.line;
    for (let at = 0; at + 3 < line.length; at += 2) {
      const ax = line[at] as number;
      const az = line[at + 1] as number;
      const dx = (line[at + 2] as number) - ax;
      const dz = (line[at + 3] as number) - az;
      const length = dx * dx + dz * dz;
      const t =
        length === 0 ? 0 : Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / length));
      const ox = x - (ax + dx * t);
      const oz = z - (az + dz * t);
      if (ox * ox + oz * oz < squared) return true;
    }
  }
  return false;
}

/** A cell's hash: the ride's seed, which grid, and the cell. */
function cellHash(seed: number, grid: number, cellX: number, cellZ: number): number {
  return mixInto(mixInto(mixInto(seed ^ FIELD_LIFE_KEY, grid), cellX), cellZ);
}

/** A piece before it is stood on the ground or given its level. */
interface Candidate {
  readonly kind: FieldLifeKind;
  readonly pose: FieldLifePose;
  readonly x: number;
  readonly z: number;
  readonly heading: number;
  readonly look: number;
  readonly beat?: number;
  /** An animal's herd, which says how far it may step: asked only of an animal that is drawn. */
  readonly herd?: Herd;
}

/**
 * A herd's strides — #4388: how far each member may step, worked out for the
 * whole herd the first time any member is asked and kept. A member's stride
 * depends on its herd's other members and on the strides granted before its
 * own, so it is the herd's to decide; and most herds a window plans put no
 * member among the animals it draws, so most are never asked.
 */
interface Herd {
  readonly stride: (member: Candidate) => number;
}

/** Whether `(x, z)` and the four points `margin` from it along each axis all read `other` — #4366. */
function wellInsideOpenGround(site: FieldLifeSite, x: number, z: number, margin: number): boolean {
  const { land } = site;
  return (
    land.classAt(x, z) === 'other' &&
    land.classAt(x - margin, z) === 'other' &&
    land.classAt(x + margin, z) === 'other' &&
    land.classAt(x, z - margin) === 'other' &&
    land.classAt(x, z + margin) === 'other'
  );
}

/**
 * Whether a member may stand at `(x, z)`, by the rules in the header: in its
 * mapped `field`, or on inferred open ground where it has none (#4366).
 */
function standsAt(
  site: FieldLifeSite,
  field: Field | undefined,
  plan: Plan,
  placed: readonly Candidate[],
  x: number,
  z: number,
): boolean {
  const { lines, footprints } = plan;
  if (field === undefined) {
    if (!wellInsideOpenGround(site, x, z, FIELD_LIFE_EDGE_METRES)) return false;
    if (fieldAt(plan.mapped, x, z) !== undefined) return false;
  } else {
    if (!wellInside(field, x, z, FIELD_LIFE_EDGE_METRES)) return false;
    if (site.land.classAt(x, z) !== 'farmland') return false;
  }
  if (site.road(x, z, FIELD_LIFE_ROAD_CLEAR_METRES) < FIELD_LIFE_ROAD_CLEAR_METRES) return false;
  if (nearALine(lines, x, z, FIELD_LIFE_STREET_CLEAR_METRES)) return false;
  if (nearABuilding(footprints, x, z)) return false;
  for (const other of placed) {
    if (Math.hypot(other.x - x, other.z - z) < FIELD_LIFE_SPACING_METRES) return false;
  }
  return plan.apart(x, z);
}

/**
 * What one grid's cells are planned against: the corridor's streets and
 * paths, its footprints, the mapped polygons near the window (#4366), and
 * whether a point is clear of the pieces of another grid (#4366, a herd's
 * member of the bales).
 */
interface Plan {
  readonly lines: readonly Line[];
  readonly footprints: Footprints;
  readonly mapped: readonly Field[];
  readonly apart: (x: number, z: number, spare?: number) => boolean;
}

/**
 * How far `member` may step forward along its heading — #4388: its kind's
 * {@link FIELD_LIFE_STRIDE_METRES} where each of {@link FIELD_LIFE_STRIDE_SAMPLES}
 * points along that step, its end the last, passes every rule its place
 * passed, else nought.
 *
 * The rules are {@link standsAt}'s, each with half the gap between two
 * samples to spare, so that the stretch between two samples that pass is
 * clear too: further inside the field's edge, further from the road and from
 * every street and path. And it keeps {@link FIELD_LIFE_SPACING_METRES}, and
 * a whole gap more, from where every other member of its cell stands and from
 * every point of a stride already granted to one (`taken`, an `x` and a `z`
 * a point) — so two animals stepping at once are never nearer than two
 * standing still may be.
 *
 * ⚠️ **Each rule is asked ONCE first, of the animal's own place with the
 * whole stride added to its clearance**, and of each sample only where that
 * fails. Every sample is within a stride of the place, so a place that far
 * clear of the road, a street, a footprint, a bale or its field's edge has
 * every sample clear of it by the sample's own rule: the answer is the one
 * the samples would give. It is what makes a stride cost about what a place
 * does — most animals stand nowhere near any of them. The mask is the one
 * rule with no distance to ask, and is read at every sample. ⚠️ A footprint
 * is searched for from the animal's own cell, as its place's is
 * ({@link nearABuilding}): one that search misses is missed for its stride.
 */
function strideOf(
  site: FieldLifeSite,
  field: Field | undefined,
  plan: Plan,
  placed: readonly Candidate[],
  taken: readonly number[],
  member: Candidate,
): number {
  if (member.kind === 'bale') return 0;
  const length = FIELD_LIFE_STRIDE_METRES[member.kind];
  const gap = length / FIELD_LIFE_STRIDE_SAMPLES;
  const spare = gap / 2;
  const { x, z } = member;
  const edge = FIELD_LIFE_EDGE_METRES + spare;
  const road = FIELD_LIFE_ROAD_CLEAR_METRES + spare;
  const street = FIELD_LIFE_STREET_CLEAR_METRES + spare;
  const building = FIELD_LIFE_BUILDING_CLEAR_METRES + spare;
  // The whole stride clear at once, a rule each: see the header.
  const insideClear = field !== undefined && insideWithRoom(field, x, z, edge + length);
  const roadClear = site.road(x, z, road + length) >= road + length;
  const streetsClear = !nearALine(plan.lines, x, z, street + length);
  const buildingsClear = !nearABuilding(plan.footprints, x, z, building + length);
  const balesClear = plan.apart(x, z, spare + length);
  const apart = (FIELD_LIFE_SPACING_METRES + gap) ** 2;
  const sin = Math.sin(member.heading);
  const cos = Math.cos(member.heading);
  for (let sample = 1; sample <= FIELD_LIFE_STRIDE_SAMPLES; sample += 1) {
    const sx = x + sin * gap * sample;
    const sz = z + cos * gap * sample;
    if (field === undefined) {
      if (!wellInsideOpenGround(site, sx, sz, edge)) return 0;
      if (fieldAt(plan.mapped, sx, sz) !== undefined) return 0;
    } else {
      if (!insideClear && !wellInside(field, sx, sz, edge)) return 0;
      if (site.land.classAt(sx, sz) !== 'farmland') return 0;
    }
    if (!roadClear && site.road(sx, sz, road) < road) return 0;
    if (!streetsClear && nearALine(plan.lines, sx, sz, street)) return 0;
    if (!buildingsClear && nearABuilding(plan.footprints, sx, sz, building)) return 0;
    if (!balesClear && !plan.apart(sx, sz, spare)) return 0;
    for (const other of placed) {
      if (other === member) continue;
      if ((other.x - sx) ** 2 + (other.z - sz) ** 2 < apart) return 0;
    }
    for (let at = 0; at < taken.length; at += 2) {
      const dx = (taken[at] as number) - sx;
      const dz = (taken[at + 1] as number) - sz;
      if (dx * dx + dz * dz < apart) return 0;
    }
  }
  return length;
}

/**
 * The herd of `placed`, whose strides are worked out when the first is asked
 * for: in the order the members were placed, each against the strides
 * granted before it.
 */
function herdOf(
  site: FieldLifeSite,
  field: Field | undefined,
  plan: Plan,
  placed: readonly Candidate[],
): Herd {
  let strides: Map<Candidate, number> | undefined;
  return {
    stride: (member) => {
      if (strides === undefined) {
        strides = new Map();
        const taken: number[] = [];
        for (const each of placed) {
          const stride = strideOf(site, field, plan, placed, taken, each);
          strides.set(each, stride);
          if (stride <= 0) continue;
          const gap = stride / FIELD_LIFE_STRIDE_SAMPLES;
          for (let sample = 1; sample <= FIELD_LIFE_STRIDE_SAMPLES; sample += 1) {
            taken.push(
              each.x + Math.sin(each.heading) * gap * sample,
              each.z + Math.cos(each.heading) * gap * sample,
            );
          }
        }
      }
      return strides.get(member) ?? 0;
    },
  };
}

/** The first of `fields` whose polygon holds `(x, z)`, in the corridor's order. */
function fieldAt(fields: readonly Field[], x: number, z: number): Field | undefined {
  for (const field of fields) {
    if (x < field.minX || x > field.maxX || z < field.minZ || z > field.maxZ) continue;
    if (insideRings(field.feature.rings, x, z)) return field;
  }
  return undefined;
}

/** One cell's members, appended to `found`. */
function cellMembers(
  site: FieldLifeSite,
  fields: readonly Field[],
  plan: Plan,
  grid: 1 | 2,
  cellX: number,
  cellZ: number,
  found: Candidate[],
): void {
  const side = grid === 1 ? FIELD_HERD_CELL_METRES : FIELD_BALE_CELL_METRES;
  const hash = cellHash(site.seed, grid, cellX, cellZ);
  const roll = uniformFrom(hash, 0);
  if (roll >= (grid === 1 ? FIELD_HERD_SHARE : FIELD_BALE_SHARE)) return;
  const middleX = (cellX + uniformFrom(hash, 1)) * side;
  const middleZ = (cellZ + uniformFrom(hash, 2)) * side;
  const field = fieldAt(fields, middleX, middleZ);
  // #4366: a herd with no mapped field under its middle may stand on inferred
  // open ground, at its own share; bales lie only on a mapped field.
  if (
    field === undefined &&
    (grid === 2 ||
      roll >= FIELD_HERD_INFERRED_SHARE ||
      !openRuralGround(site, plan.mapped, plan.footprints, middleX, middleZ))
  ) {
    return;
  }
  const kind: FieldLifeKind =
    grid === 2 ? 'bale' : uniformFrom(hash, 3) < SHEEP_SHARE ? 'sheep' : 'cow';
  const group = kind === 'bale' ? BALE_FIELD : kind === 'sheep' ? SHEEP_FLOCK : COW_HERD;
  const count = group.least + Math.floor(uniformFrom(hash, 4) * (group.most - group.least + 1));
  // A herd wears one coat, as a farm's stock does.
  const look = Math.floor(uniformFrom(hash, 5) * 0x1_0000);
  const placed: Candidate[] = [];
  // #4388: how far each may step is the herd's to say, once every member has its place.
  const herd = kind === 'bale' ? undefined : herdOf(site, field, plan, placed);
  for (let member = 0; member < count; member += 1) {
    const each = mixInto(hash, member + 1);
    // Uniform over the disc about the middle.
    const reach = group.spread * Math.sqrt(uniformFrom(each, 0));
    const turn = uniformFrom(each, 1) * 2 * Math.PI;
    const x = middleX + reach * Math.cos(turn);
    const z = middleZ + reach * Math.sin(turn);
    if (!standsAt(site, field, plan, placed, x, z)) continue;
    const posed = uniformFrom(each, 3);
    placed.push({
      kind,
      pose: kind === 'bale' ? 'lying' : posed < GRAZING_SHARE ? 'grazing' : 'head-up',
      x,
      z,
      heading: uniformFrom(each, 2) * 2 * Math.PI,
      look,
      // #4388: an animal's own hash, which nothing above was drawn from.
      ...(herd === undefined ? {} : { beat: mixInto(each, FIELD_LIFE_BEAT_KEY), herd }),
    });
  }
  for (const each of placed) found.push(each);
}

/** The `fields` whose boxes come within `margin` of the window about `(x, z)`. */
function fieldsNear(
  fields: readonly Field[],
  x: number,
  z: number,
  margin: number,
): readonly Field[] {
  const reach = FIELD_LIFE_REACH_METRES + margin;
  return fields.filter(
    (field) =>
      field.maxX >= x - reach &&
      field.minX <= x + reach &&
      field.maxZ >= z - reach &&
      field.minZ <= z + reach,
  );
}

/**
 * Every candidate within the window about `(x, z)` that `cell` gives of the
 * cells of `side` whose members, `spread` at most from their middle, could
 * reach it — #4366: a cell just past the window's edge puts members in it.
 */
function windowCandidates(
  side: number,
  spread: number,
  x: number,
  z: number,
  cell: (cellX: number, cellZ: number, found: Candidate[]) => void,
): Candidate[] {
  const found: Candidate[] = [];
  const reach = FIELD_LIFE_REACH_METRES;
  const cells = reach + spread;
  for (
    let cellX = Math.floor((x - cells) / side);
    cellX <= Math.floor((x + cells) / side);
    cellX += 1
  ) {
    for (
      let cellZ = Math.floor((z - cells) / side);
      cellZ <= Math.floor((z + cells) / side);
      cellZ += 1
    ) {
      cell(cellX, cellZ, found);
    }
  }
  return found.filter((each) => Math.hypot(each.x - x, each.z - z) <= reach);
}

/**
 * How far past the window a herd that puts a member in it reaches, metres:
 * **28** — #4366. A member is at most a cow's spread from its middle, so such
 * a herd's middle is within a spread of the window and every member, whose
 * places one another's spacing decides, within two. Every mapped polygon
 * whose box holds any of those points is within this of the window, so the
 * field a drawn herd's middle takes and the polygons its members keep out of
 * are the corridor's, whatever the window. A herd further off draws nothing.
 */
const FIELD_HERD_PLAN_REACH_METRES = 2 * COW_HERD.spread;

/** Every herd's member within the window about `(x, z)`. */
function herdCandidates(
  site: FieldLifeSite,
  grazing: readonly Field[],
  plan: Plan,
  x: number,
  z: number,
): Candidate[] {
  const near = fieldsNear(grazing, x, z, FIELD_HERD_PLAN_REACH_METRES);
  const nearPlan: Plan = {
    ...plan,
    mapped: fieldsNear(plan.mapped, x, z, FIELD_HERD_PLAN_REACH_METRES),
  };
  return windowCandidates(FIELD_HERD_CELL_METRES, COW_HERD.spread, x, z, (cellX, cellZ, found) => {
    cellMembers(site, near, nearPlan, 1, cellX, cellZ, found);
  });
}

/**
 * Files a corridor's fields, lines and footprints as {@link fieldLifeAt}
 * reads them, put down between the lists — #4408. Each is kept for its list.
 */
export function* fieldLifeSiteSteps(
  site: Pick<FieldLifeSite, 'landUse' | 'streets' | 'paths' | 'buildings'>,
): Steps<void> {
  fieldsIn(site.landUse);
  yield undefined;
  linesIn(site.streets);
  yield undefined;
  linesIn(site.paths);
  yield undefined;
  footprintsIn(site.buildings);
  yield undefined;
}

/**
 * The field life about `(x, z)` — #3286: the nearest {@link FIELD_ANIMALS_MAX}
 * animals and {@link FIELD_BALES_MAX} bales within {@link FIELD_LIFE_REACH_METRES}
 * of it, by the rules in this file's header. The animals come first; of them,
 * the {@link FIELD_ANIMALS_NEAR_MAX} nearest `(riderX, riderZ)` within
 * {@link FIELD_LIFE_NEAR_METRES} are `near` and the rest `far`. Every `y` is
 * nought: `scene.ts` stands each on the frame's drawn ground.
 */
export function fieldLifeAt(
  site: FieldLifeSite,
  x: number,
  z: number,
  riderX: number,
  riderZ: number,
): FieldLifeInView {
  const { grazing, arable, mapped } = fieldsIn(site.landUse);
  const lines = [...linesIn(site.streets), ...linesIn(site.paths)];
  const footprints = footprintsIn(site.buildings);
  const baleFree: Plan = { lines, footprints, mapped: [], apart: () => true };
  // #4366: one `farmland` polygon holds herds and bales, so a herd's member
  // keeps its spacing from every bale of the cells that could lie that near.
  // The bales drawn and the bales a herd is planned against are the same
  // cells' members, each planned once a call.
  const baleReach = BALE_FIELD.spread + FIELD_LIFE_SPACING_METRES;
  // The arable fields a bale that counts could lie in: one within a member's
  // spacing has its middle within a bale's reach of the member, and a member
  // of a herd that reaches the window stands at most
  // FIELD_HERD_PLAN_REACH_METRES past it; a drawn bale's middle is nearer.
  // Every field whose box holds such a middle is among them, so the field it
  // lies in is the corridor's, whatever the window. A cell further off may be
  // planned against fewer fields, but none of its bales is drawn or comes
  // within a member's spacing.
  // A member's stride (#4388) asks the same of points up to a stride further out.
  const nearArable = fieldsNear(
    arable,
    x,
    z,
    FIELD_HERD_PLAN_REACH_METRES + baleReach + 2 * FIELD_LIFE_STRIDE_METRES.cow,
  );
  const balesOfCell = new Map<number, readonly Candidate[]>();
  const balesIn = (cellX: number, cellZ: number): readonly Candidate[] => {
    const key = cellKey(cellX, cellZ);
    let held = balesOfCell.get(key);
    if (held === undefined) {
      const found: Candidate[] = [];
      cellMembers(site, nearArable, baleFree, 2, cellX, cellZ, found);
      held = found;
      balesOfCell.set(key, held);
    }
    return held;
  };
  const clearOfBales = (px: number, pz: number, spare = 0): boolean => {
    if (nearArable.length === 0) return true;
    const side = FIELD_BALE_CELL_METRES;
    // `spare` is a stride's half gap (#4388): the same bales, asked from a little further.
    const reach = baleReach + spare;
    for (let cx = Math.floor((px - reach) / side); cx <= Math.floor((px + reach) / side); cx += 1) {
      for (
        let cz = Math.floor((pz - reach) / side);
        cz <= Math.floor((pz + reach) / side);
        cz += 1
      ) {
        for (const bale of balesIn(cx, cz)) {
          if (Math.hypot(bale.x - px, bale.z - pz) < FIELD_LIFE_SPACING_METRES + spare) {
            return false;
          }
        }
      }
    }
    return true;
  };
  const off = (each: Candidate): number => Math.hypot(each.x - x, each.z - z);
  const nearest = (found: Candidate[], most: number): Candidate[] =>
    found
      .map((each) => ({ each, off: off(each) }))
      .sort((a, b) => a.off - b.off)
      .slice(0, most)
      .map(({ each }) => each);
  const animals = nearest(
    herdCandidates(site, grazing, { lines, footprints, mapped, apart: clearOfBales }, x, z),
    FIELD_ANIMALS_MAX,
  );
  // Bales need a mapped field; a herd may stand on inferred ground (#4366).
  const bales =
    nearArable.length === 0
      ? []
      : nearest(
          windowCandidates(
            FIELD_BALE_CELL_METRES,
            BALE_FIELD.spread,
            x,
            z,
            (cellX, cellZ, found) => {
              for (const bale of balesIn(cellX, cellZ)) found.push(bale);
            },
          ),
          FIELD_BALES_MAX,
        );
  if (animals.length === 0 && bales.length === 0) return NO_FIELD_LIFE;
  const fromRider = (each: Candidate): number => Math.hypot(each.x - riderX, each.z - riderZ);
  const nearOnes = new Set(
    animals
      .filter((each) => fromRider(each) <= FIELD_LIFE_NEAR_METRES)
      .sort((a, b) => fromRider(a) - fromRider(b))
      .slice(0, FIELD_ANIMALS_NEAR_MAX),
  );
  return {
    pieces: [
      // #4388: only an animal that is drawn asks its herd how far it may step.
      ...animals.map((animal) => {
        const { herd, ...each } = animal;
        return {
          ...each,
          stride: herd?.stride(animal) ?? 0,
          y: 0,
          level: nearOnes.has(animal) ? ('near' as const) : ('far' as const),
        };
      }),
      ...bales.map((each) => ({ ...each, y: 0, level: 'far' as const })),
    ],
  };
}

/**
 * Whether the route's season has bales in its fields — #3286: the season
 * clock's late summer and autumn (`season.ts` §`natureOn`), which is from the
 * last days of August, as its autumn first rises, until its winter starts in
 * mid-November. Never in winter, spring or high summer, and never where the
 * clock has no season at all — the tropics, a route with no hemisphere, or a
 * view not yet told one (`season.ts` §`NO_SEASON`).
 */
export function balesInSeason(season: Season): boolean {
  return season.nature.autumn > 0 && season.nature.winter === 0;
}

/** Which of `count` coats a piece wears, from its hash. */
export function fieldLifeLook(piece: Pick<FieldLife, 'look'>, count: number): number {
  return count <= 0 ? 0 : piece.look % count;
}
