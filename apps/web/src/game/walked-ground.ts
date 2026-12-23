// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **Nothing grows on what a person walks, rides or drives on** — #4631.
 *
 * The owner, 2026-12-22: trees are sometimes drawn standing in walkways or in
 * roads. Trees and shrubs are placed by four modules that know nothing of one
 * another (`scatter.ts`, `street-trees.ts`, `town-trees.ts`,
 * `lot-gardens.ts`), and each had been taught the surfaces it was written
 * beside: the carriageway by all four, a side road and a driveway by
 * `scene.ts` for all four at once (#1565, #2428). None knew a mapped footway.
 * Measured before this file, on `footprint-fixtures-testing.ts`
 * §`footwaysFixture` — a suburb with a sidewalk each side of the road and a
 * cycleway — 37 of the town's 140 planted trees and shrubs stood ON a
 * sidewalk or the cycleway: a mapped sidewalk runs 5 to 7 m from the road's
 * middle, which is where `town-trees.ts` stands a verge tree (6.5 m).
 *
 * ## One check, asked by the scene of everything it is about to draw
 *
 * {@link clearOfWalkedGround} is that check, and `scene.ts` §`scenery` puts
 * every tree, shrub and rock of every source through it before anything else
 * is asked of them. It keeps each one off:
 *
 * | ground | read from |
 * |---|---|
 * | the ridden road, EVERY pass of it | `road-grid.ts` §`distanceToDrawnRoad`, the whole drawn route |
 * | every mapped footway, sidewalk, cycleway, park path and flight of steps | `footway-surfaces.ts` §`footwayGround`, the whole corridor's |
 * | every pavement in view, and every path from one to a front door | `SceneFrame.streets` |
 *
 * Side roads, junction mouths, nearby streets, ways out, railway track,
 * driveways and shop aprons are `cross-streets.ts` §`clearOfSideRoads`' and
 * `mapped-buildings.ts` §`clearOfMappedBuildings`', which `scene.ts` already
 * asks of every source, each item by its whole drawn reach.
 * `trees-on-surfaces.test.ts` counts all of them together, on every tree a
 * frame carries whoever placed it.
 *
 * ## By how much
 *
 * By everything of it a walker or a rider could meet: what it reaches **at
 * or below head height** ({@link HEAD_HEIGHT_METRES}), as it is drawn
 * ({@link lowFoliageReach}, from {@link LOW_REACH_METRES}, each shape's own
 * measured outline), and never less than a trunk's
 * {@link TRUNK_CLEAR_METRES}. A bush, a fir and a young oak are in leaf from
 * the ground, and keep their whole width off; a lime drawn tall carries its
 * crown overhead, and its trunk may stand beside a path as an avenue's does.
 * Off a footway, a pavement and a door path the foliage's sway is added
 * ({@link walkedGroundMargin}).
 *
 * - **The ridden road** is what every placer already keeps well off
 *   (`scatter.ts` §`SCATTER_VERGE_METRES`, 3 m; `street-trees.ts`
 *   §`STREET_TREE_ROAD_METRES`, 2 m), so this is the net under them: a placer
 *   that forgot the road would lose its trees here and not draw them in it.
 *   What it takes today is the big oak or fir whose lowest boughs are wider
 *   than that verge — one to three trees in 3 km, measured, by 6 cm.
 * - **A street's own tree is held off a pavement by its trunk alone**:
 *   `street-trees.ts` stands a village's a metre behind its pavement's back
 *   edge, in the verge, where its crown is the pavement's shade and about
 *   1.5 m of the pavement's 2 m stays clear under it (0.2 m to 0.5 m of
 *   crown over its back edge, measured).
 *
 * ## Moved where it can be, dropped where it cannot
 *
 * A PLANTED tree or shrub — a street's, a verge's, a garden's — standing on a
 * footway is moved straight back from the road, a step at a time, to the
 * first spot clear of every footway and still on the land it was planted on
 * and out of the water, up to {@link PLANTED_SHIFT_MOST_METRES}; so a street
 * with a mapped sidewalk keeps its row of trees, behind the sidewalk where a
 * front garden's stand. One that finds no such spot, and anything natural, is
 * dropped: a wood has more trees than a frame draws.
 *
 * ⚠️ **Where a tree stands turns on the map and never on the view.** The
 * footways asked are the corridor's, not the pieces a frame has in reach
 * (`footway-surfaces.ts` §`FootwayGround`), and a move is a function of where
 * the tree was planted. So a tree is moved or dropped before it is ever
 * drawn, and none appears or goes as the rider nears. A pavement is asked of
 * the streets in view; a street comes into view at the far end of the drawn
 * road, where the scenery begins.
 *
 * ⚠️ **Not a city's street tree on its own pavement**
 * (`street-trees.ts` §`standsOnPavement`): it is planted there by its own
 * rules, a metre in from the back edge with 2.5 m clear to the kerb, off the
 * road, the furniture and the door paths, and it is asked nothing here. A
 * mapped sidewalk under a drawn pavement IS that pavement (#1620's rule:
 * `footway-surfaces.ts` draws no second surface there).
 *
 * Pure, and names no rendering library.
 */

import type { RouteProfile } from '@onyourleft/domain';

import { FOLIAGE_SWAY_METRES } from './foliage-light';
import type { FootwayGround } from './footway-surfaces';
import type { LandClassMask } from './land-class';
import { pavementBands } from './people';
import { distanceToDrawnRoad, nearestOnDrawnRoad } from './road-grid';
import type { ScatterItem } from './scatter';
import { drawnScale, leanShift, shapeNameFor, type PlannedKind } from './scenery-plan';
import { SETTLEMENT_CLEARED_KINDS } from './settlements';
import { standsOnPavement, STREET_TREE_ROAD_METRES } from './street-trees';
import { DOOR_PATH_WIDTH_METRES, type VillageStreet } from './streets';
import { drawnRoadFrame, ROAD_WIDTH_METRES, type CorridorOrigin } from './terrain';
import { inWater, waterways } from './waterways';

/**
 * How far off the edge of anything walked, ridden or driven on a trunk
 * stands, in metres: **0.75** — a trunk (a tenth of a metre from its middle
 * at a scale of 1: {@link LOW_REACH_METRES}' first column for a clear-stemmed
 * tree) and over half a metre of clear ground beside it.
 */
export const TRUNK_CLEAR_METRES = 0.75;

/**
 * Head height, in metres: **2.5** — a rider's helmet is about 1.8 m over the
 * road and a tall walker's head 2 m over the pavement, and a branch a hand's
 * width over either reads as one in the way.
 */
export const HEAD_HEIGHT_METRES = 2.5;

/**
 * The heights {@link LOW_REACH_METRES} is tabulated at, in metres up a shape
 * at a scale of 1; the last is "however tall", a shape's whole width.
 */
export const LOW_REACH_HEIGHTS: readonly number[] = [
  0.5,
  1,
  1.5,
  2,
  2.5,
  3,
  4,
  Number.POSITIVE_INFINITY,
];

/**
 * How far from its trunk each shape reaches AT OR BELOW each of
 * {@link LOW_REACH_HEIGHTS}, in metres at a scale of 1, fitted as its world
 * draws it: every shape `scenery-plan.ts` §`SCENERY_PLAN` names for the
 * realistic world, and for the stylised world the widest of each kind's
 * (which of them a slot wears turns on the rung, `quality.ts`
 * §`sceneryVariants`).
 *
 * Read down a row: a street tree (the plane) is a clear stem to 1.5 m and its
 * crown from 2 m, a pine is bare to 2.5 m, an oak is in leaf from the ground
 * and a fir from half a metre, a bush is as wide at a walker's knee as
 * anywhere. #4640 measured every tree's row again: each was made again.
 *
 * ⚠️ **Measured, and held to the models**: `walked-ground.test.ts` reads
 * every shape's own corners (`tree-reach-testing.ts` §`reachBelow`) and holds
 * each figure here to no less than it and no more than 5 cm over. A new
 * shape, or one regenerated wider, fails there until its row is right.
 */
export const LOW_REACH_METRES: Readonly<Record<string, readonly number[]>> = {
  'stylised:tree-broadleaf': [0.75, 1.15, 1.15, 1.45, 1.45, 1.45, 1.45, 1.45],
  'stylised:tree-conifer': [0.85, 1.8, 1.85, 1.85, 1.85, 1.85, 1.85, 1.85],
  'stylised:shrub': [1, 1, 1, 1, 1, 1, 1, 1],
  'stylised:rock': [1.1, 1.1, 1.1, 1.1, 1.1, 1.1, 1.1, 1.1],
  generated_oak_a: [1.95, 2.25, 2.25, 2.25, 2.25, 2.25, 2.25, 2.25],
  generated_oak_b: [1.5, 2.1, 2.25, 2.25, 2.25, 2.25, 2.25, 2.25],
  generated_oak_c: [1.8, 2.15, 2.15, 2.25, 2.25, 2.25, 2.25, 2.25],
  generated_hornbeam_a: [0.1, 1.3, 1.55, 1.6, 1.6, 1.6, 1.6, 1.6],
  generated_hornbeam_b: [0.1, 1.05, 1.25, 1.3, 1.35, 1.35, 1.4, 1.4],
  generated_hornbeam_c: [0.1, 0.2, 1.15, 1.5, 1.55, 1.55, 1.55, 1.55],
  generated_maple_a: [0.15, 1.65, 2.1, 2.25, 2.25, 2.25, 2.25, 2.25],
  generated_maple_b: [0.15, 2, 2.05, 2.25, 2.25, 2.25, 2.25, 2.25],
  generated_maple_c: [1.05, 1.55, 2.1, 2.1, 2.25, 2.25, 2.25, 2.25],
  generated_birch_a: [0.1, 0.1, 1.55, 1.75, 2, 2.05, 2.05, 2.05],
  generated_birch_b: [0.1, 0.1, 1.4, 1.7, 1.8, 1.9, 2, 2],
  generated_birch_c: [0.1, 1.55, 1.6, 1.9, 1.95, 1.95, 1.95, 1.95],
  generated_plane_a: [0.1, 0.1, 0.25, 1.35, 1.4, 1.4, 1.4, 1.4],
  generated_plane_b: [0.1, 0.1, 0.15, 0.95, 1.2, 1.25, 1.25, 1.25],
  generated_plane_c: [0.1, 0.1, 0.15, 1, 1.1, 1.1, 1.1, 1.1],
  generated_fir_a: [0.15, 2.05, 2.05, 2.05, 2.05, 2.05, 2.05, 2.05],
  generated_fir_b: [0.15, 1.9, 1.95, 1.95, 1.95, 1.95, 1.95, 1.95],
  generated_fir_c: [0.15, 2, 2, 2, 2, 2, 2, 2],
  generated_pine_a: [0.15, 0.15, 0.15, 0.15, 0.15, 1.4, 1.65, 1.65],
  generated_pine_b: [0.15, 0.15, 0.15, 0.15, 0.15, 0.75, 1.55, 1.55],
  generated_pine_c: [0.15, 0.15, 0.15, 0.15, 0.15, 1.3, 1.55, 1.55],
  shrub_02_a: [0.75, 0.9, 0.9, 0.9, 0.9, 0.9, 0.9, 0.9],
  shrub_02_c: [0.9, 0.9, 0.9, 0.9, 0.9, 0.9, 0.9, 0.9],
  grown_thorn: [0.8, 0.8, 0.8, 0.8, 0.8, 0.8, 0.8, 0.8],
  grown_laurel: [0.8, 0.8, 0.8, 0.8, 0.8, 0.8, 0.8, 0.8],
  boulder_01: [1, 1, 1, 1, 1, 1, 1, 1],
  // #4669: the four scanned bushes and the five scanned rocks.
  othonna_cerarioides_g: [0.8, 0.95, 0.95, 0.95, 0.95, 0.95, 0.95, 0.95],
  othonna_cerarioides_d: [0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5],
  fern_02_b: [1.1, 1.1, 1.1, 1.1, 1.1, 1.1, 1.1, 1.1],
  didelta_spinosa_small: [0.55, 0.9, 0.9, 0.9, 0.9, 0.9, 0.9, 0.9],
  rock_moss_slab: [1.05, 1.05, 1.05, 1.05, 1.05, 1.05, 1.05, 1.05],
  rock_moss_block: [1.1, 1.1, 1.1, 1.1, 1.1, 1.1, 1.1, 1.1],
  rock_field_low: [0.95, 0.95, 0.95, 0.95, 0.95, 0.95, 0.95, 0.95],
  rock_field_block: [1.05, 1.05, 1.05, 1.05, 1.05, 1.05, 1.05, 1.05],
  rock_stone_group: [1.05, 1.05, 1.05, 1.05, 1.05, 1.05, 1.05, 1.05],
};

/**
 * `shape`'s reach at or below `height` up it, at a scale of 1: the row's
 * first height not under it. Every shape the plan names has a row
 * (`walked-ground.test.ts`).
 */
function reachUnder(shape: string, height: number): number {
  let column = 0;
  while (column + 1 < LOW_REACH_HEIGHTS.length && (LOW_REACH_HEIGHTS[column] as number) < height) {
    column += 1;
  }
  return (LOW_REACH_METRES[shape] as readonly number[])[column] as number;
}

/**
 * How far from where it stands `item` reaches at or below
 * {@link HEAD_HEIGHT_METRES}, in metres, as it is DRAWN
 * (`scenery-plan.ts` §`drawnScale`): the larger of the two worlds', since one
 * arrangement draws both (ADR 0026 D-3). A tree drawn tall carries its crown
 * over a walker's head, and reaches no further than its trunk; one drawn
 * small is in leaf at head height.
 *
 * #4669: and how far its lean carries what is at head height
 * (`scenery-plan.ts` §`leanShift`) — 13 cm for a tree tipped its whole 3°,
 * nothing for one on a street or in a garden, which stands plumb.
 */
export function lowFoliageReach(item: ScatterItem): number {
  const drawn = drawnScale(item);
  // Both read before anything else asks `drawnScale`, which hands back ONE object.
  const across = drawn.across;
  const height = HEAD_HEIGHT_METRES / drawn.up;
  const kind = item.kind as PlannedKind;
  return (
    across *
      Math.max(
        reachUnder(shapeNameFor(kind, item.setting, item.variant), height),
        reachUnder(`stylised:${item.kind}`, height),
      ) +
    leanShift(item, HEAD_HEIGHT_METRES)
  );
}

/** How far each step of a planted tree's move is, in metres: **0.5**. */
export const PLANTED_SHIFT_STEP_METRES = 0.5;

/**
 * The furthest a planted tree is moved off a footway, in metres: **6** — past
 * a sidewalk and a cycleway side by side, which is 5 m of the measured
 * suburb's verge. Further and it is no longer the tree that was planted there.
 */
export const PLANTED_SHIFT_MOST_METRES = 6;

/**
 * How far off a footway's, a pavement's or a door path's edge `item` stands,
 * in metres: everything of it at or below head height
 * ({@link lowFoliageReach}), with the foliage's sway, and never less than a
 * trunk's {@link TRUNK_CLEAR_METRES}. @see the header's "By how much"
 */
export function walkedGroundMargin(item: ScatterItem): number {
  const sway = item.kind === 'rock' ? 0 : FOLIAGE_SWAY_METRES;
  return Math.max(TRUNK_CLEAR_METRES, lowFoliageReach(item) + sway);
}

/** What a frame's scenery keeps off: the ride's road and footways, and the streets in view. */
export interface WalkedGround {
  readonly profile: RouteProfile;
  readonly origin: CorridorOrigin;
  readonly seed: number;
  readonly land: LandClassMask;
  /** The corridor's footways (`footway-surfaces.ts` §`footwayGround`), or none. */
  readonly footways: FootwayGround;
  /** The streets this frame draws: their pavements and door paths. */
  readonly streets: readonly VillageStreet[];
}

/** A street's door paths as segments, five floats each (`ax, az, bx, bz`, half-width), and their box. */
interface DoorPathLines {
  readonly segments: Float32Array;
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
}

const doorPathsOf = new WeakMap<VillageStreet, DoorPathLines>();

function doorPathLines(street: VillageStreet): DoorPathLines {
  const known = doorPathsOf.get(street);
  if (known !== undefined) return known;
  const half = DOOR_PATH_WIDTH_METRES / 2;
  const segments: number[] = [];
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minZ = Number.POSITIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;
  for (const path of street.doorPaths) {
    const walk = path.walk;
    for (let at = 0; at + 5 < walk.length; at += 3) {
      const ax = walk[at] as number;
      const az = walk[at + 2] as number;
      const bx = walk[at + 3] as number;
      const bz = walk[at + 5] as number;
      segments.push(ax, az, bx, bz, half);
      minX = Math.min(minX, ax - half, bx - half);
      maxX = Math.max(maxX, ax + half, bx + half);
      minZ = Math.min(minZ, az - half, bz - half);
      maxZ = Math.max(maxZ, az + half, bz + half);
    }
  }
  const lines = { segments: Float32Array.from(segments), minX, maxX, minZ, maxZ };
  doorPathsOf.set(street, lines);
  return lines;
}

/** How far `(x, z)` is from the nearest of `lines`' bands, each its own half-width: under `reach`, or `Infinity`. */
function toBands(
  lines: {
    readonly segments: Float32Array;
    readonly minX: number;
    readonly maxX: number;
    readonly minZ: number;
    readonly maxZ: number;
  },
  x: number,
  z: number,
  reach: number,
): number {
  if (
    x < lines.minX - reach ||
    x > lines.maxX + reach ||
    z < lines.minZ - reach ||
    z > lines.maxZ + reach
  ) {
    return Number.POSITIVE_INFINITY;
  }
  const s = lines.segments;
  let least = Number.POSITIVE_INFINITY;
  for (let at = 0; at + 4 < s.length; at += 5) {
    const ax = s[at] as number;
    const az = s[at + 1] as number;
    const dx = (s[at + 2] as number) - ax;
    const dz = (s[at + 3] as number) - az;
    const span = dx * dx + dz * dz;
    const t = span > 0 ? Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / span)) : 0;
    const off = Math.hypot(x - (ax + dx * t), z - (az + dz * t)) - (s[at + 4] as number);
    if (off < least) least = off;
  }
  return least < reach ? least : Number.POSITIVE_INFINITY;
}

/**
 * How far `(x, z)` is from the edge of the nearest pavement or door path of
 * `streets`, in metres — 0 or less on one; exact under `reach`, and
 * `Infinity` where none is that near.
 */
export function distanceToStreetPaving(
  streets: readonly VillageStreet[],
  x: number,
  z: number,
  reach: number,
): number {
  let least = Number.POSITIVE_INFINITY;
  for (const street of streets) {
    const pavement = toBands(pavementBands(street), x, z, reach);
    if (pavement < least) least = pavement;
    if (street.doorPaths.length > 0) {
      const path = toBands(doorPathLines(street), x, z, reach);
      if (path < least) least = path;
    }
  }
  return least;
}

/** How far out the ridden road is looked for from a planted tree being moved, in metres: **120**. */
const MOVE_ROAD_REACH_METRES = 120;

/** Whether `(x, z)` is `margin` off the edge of EVERY pass of the ridden road. */
function offTheRoad(walked: WalkedGround, x: number, z: number, margin: number): boolean {
  const clear = ROAD_WIDTH_METRES / 2 + margin;
  return !(distanceToDrawnRoad(walked.profile, walked.origin, x, z, clear) < clear);
}

/** Whether `(x, z)` is `margin` off every footway of the corridor. */
function offTheFootways(walked: WalkedGround, x: number, z: number, margin: number): boolean {
  return !walked.footways.any || !(walked.footways.distance(x, z, margin) < margin);
}

/** Whether `item` is one a placer planted — a street's, a verge's or a garden's — and may be moved. */
function isPlanted(item: ScatterItem): boolean {
  return item.setting === 'street' || item.setting === 'garden';
}

/**
 * Where a planted `item` standing on a footway is moved to: straight back
 * from the road, the first step where it — as it is drawn THERE, since a
 * planted tree's size is hashed from where it stands — is clear of the road
 * and every footway, on the land it was planted on and out of the water; or
 * `null` where there is none within {@link PLANTED_SHIFT_MOST_METRES}.
 * @see the header
 */
function movedOffFootways(walked: WalkedGround, item: ScatterItem): ScatterItem | null {
  const { profile, origin, land } = walked;
  const near = nearestOnDrawnRoad(profile, origin, item.x, item.z, MOVE_ROAD_REACH_METRES);
  if (near === undefined || near.lateral === 0) return null;
  const frame = drawnRoadFrame(profile, origin, near.along);
  if (frame === undefined) return null;
  const side = Math.sign(near.lateral);
  const planted = land.classAt(item.x, item.z);
  const ways = waterways(profile, walked.seed, land);
  for (
    let shift = PLANTED_SHIFT_STEP_METRES;
    shift <= PLANTED_SHIFT_MOST_METRES + 1e-9;
    shift += PLANTED_SHIFT_STEP_METRES
  ) {
    const x = item.x + frame.normalX * side * shift;
    const z = item.z + frame.normalZ * side * shift;
    if (land.classAt(x, z) !== planted) continue;
    const moved: ScatterItem = { ...item, x, z };
    const low = Math.max(TRUNK_CLEAR_METRES, lowFoliageReach(moved));
    if (!offTheFootways(walked, x, z, low + FOLIAGE_SWAY_METRES)) continue;
    // Off every pass of the carriageway by a street tree's own verge at least.
    if (!offTheRoad(walked, x, z, Math.max(STREET_TREE_ROAD_METRES, low))) continue;
    const there = nearestOnDrawnRoad(profile, origin, x, z, MOVE_ROAD_REACH_METRES + shift);
    if (there === undefined || inWater(ways, profile, there.along, there.lateral)) continue;
    return moved;
  }
  return null;
}

/** The most moves {@link moves} remembers for one corridor's footways: **4 096**, then all are worked out again. */
export const MOVES_REMEMBERED = 4_096;

/**
 * What each planted item on a footway became — the item moved, or `null`
 * where it is left out — by the footways it was asked of and by WHERE IT WAS
 * PLANTED, to a sixteenth of a metre (`street-trees.ts` §`plantedTree`'s own
 * key). By its place and not by the object: `landform.ts`
 * §`standingOnGround` hands a frame a copy of any item it lifts onto the
 * drawn ground, so the same tree is a new object on most frames of a hill.
 * The footways and the road are the ride's, and do not change with the view.
 */
const moves = new WeakMap<FootwayGround, Map<number, ScatterItem | null>>();

/** Where an item stands, as one number: its `x` and `z` to a sixteenth of a metre. */
function placeKey(item: ScatterItem): number {
  return (
    (Math.round(item.x * 16) + 0x200_0000) * 0x400_0000 + (Math.round(item.z * 16) + 0x200_0000)
  );
}

/** A planted `item` on a footway, moved or left out: worked out once for where it was planted. */
function movedOnce(walked: WalkedGround, item: ScatterItem): ScatterItem | null {
  let known = moves.get(walked.footways);
  if (known === undefined) {
    known = new Map();
    moves.set(walked.footways, known);
  }
  const key = placeKey(item);
  let answer = known.get(key);
  if (answer === undefined) {
    if (known.size >= MOVES_REMEMBERED) known.clear();
    answer = movedOffFootways(walked, item);
    known.set(key, answer);
  }
  return answer;
}

/**
 * `items`, with every tree, shrub and rock (`settlements.ts`
 * §`SETTLEMENT_CLEARED_KINDS`) kept off what a person walks, rides or drives
 * on: left as it is, moved, or left out. Everything else — a wall, a house,
 * a post — is handed back untouched, and so is `items` itself where nothing
 * of it was moved or left out. @see the header
 */
export function clearOfWalkedGround(
  items: readonly ScatterItem[],
  walked: WalkedGround,
): readonly ScatterItem[] {
  const paved = walked.footways.any || walked.streets.length > 0;
  let kept: ScatterItem[] | undefined;
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index] as ScatterItem;
    let stands: ScatterItem | null = item;
    // A city's street tree on its own pavement is planted there (`street-trees.ts`).
    if (SETTLEMENT_CLEARED_KINDS.has(item.kind) && !standsOnPavement(item)) {
      // Over the road, what is in leaf at head height and no sway: the placers' own verge is 3 m.
      const low = Math.max(TRUNK_CLEAR_METRES, lowFoliageReach(item));
      if (!offTheRoad(walked, item.x, item.z, low)) {
        stands = null;
      } else if (paved) {
        let margin = low + (item.kind === 'rock' ? 0 : FOLIAGE_SWAY_METRES);
        if (!offTheFootways(walked, item.x, item.z, margin)) {
          stands = isPlanted(item) ? movedOnce(walked, item) : null;
          // As it is drawn where it was moved to.
          if (stands !== null) margin = walkedGroundMargin(stands);
        }
        if (stands !== null && walked.streets.length > 0) {
          // A street's own tree stands in its verge, by its trunk: its crown is the pavement's shade.
          const paving = item.setting === 'street' ? TRUNK_CLEAR_METRES : margin;
          if (distanceToStreetPaving(walked.streets, stands.x, stands.z, paving) < paving) {
            stands = null;
          }
        }
      }
    }
    if (stands === item) {
      kept?.push(item);
      continue;
    }
    kept ??= items.slice(0, index);
    if (stands !== null) kept.push(stands);
  }
  return kept ?? items;
}
