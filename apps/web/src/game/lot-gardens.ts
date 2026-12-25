// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Garden trees and shrubs round a mapped town's procedural houses — #4385.
 *
 * ## What was missing
 *
 * On the owner's tablet ride of 2026-12-14 a residential street at a small
 * town's edge was five or six detached houses each on open mown grass, with
 * no garden tree and no shrub. Where the map marks a town's land as
 * residential but marks no house, `settlements.ts` §`lotsAt` (#1550) builds
 * procedural houses along the road. Nothing grew round them:
 *
 * - `scatter.ts` grows nothing on mapped built-up land (#1546), which is
 *   where every lot stands;
 * - `town-trees.ts` (#3319) plants a garden only round a MAPPED house, a
 *   `FootprintPlan` with a front step, which a lot is not;
 * - `street-trees.ts` plants only along a village's or a city centre's
 *   pavement, which a lot's street has none of.
 *
 * So a street of lots was the bare street the owner saw, and this file is
 * its gardens.
 *
 * ## What is planted
 *
 * Round each lot's house — a `building` structure standing on mapped
 * built-up land, which only a lot is (a procedural village or farmstead is
 * never built on mapped land, `settlements.ts` §`siteOnMappedLand`) — in its
 * own frame, by the way its front faces the road:
 *
 * - **Trees** at {@link LOT_TREE_SPOTS}: two in the back garden, either side
 *   of straight behind, {@link LOT_TREE_REACH_METRES} from the house's
 *   middle, each kept by a hashed {@link LOT_TREE_SHARE}. A garden broadleaf,
 *   as a mapped house's is (`scenery-plan.ts` §`SCENERY_PLAN`'s `garden`: a
 *   maple, a lime, a hornbeam or an oak), at `town-trees.ts`'
 *   `GARDEN_TREE_SCALE`.
 * - **A front tree** at {@link LOT_FRONT_TREE_SPOT}: one front corner of the
 *   plot, {@link LOT_FRONT_TREE_REACH_METRES} out, kept by a hashed
 *   {@link LOT_FRONT_TREE_SHARE}. A garden tree is two thirds of a house's
 *   height, so the two behind the house are hidden by it from the road, and
 *   a street planted only there still read as houses on open grass: the
 *   front tree is the one a rider sees. ⚠️ **One corner only, the same one
 *   for every lot**: a street's lots all face the road, so one lot's corner
 *   is never its neighbour's, and two front trees never stand side by side
 *   on a shared boundary.
 * - **Shrubs** at {@link LOT_SHRUB_SPOTS}: one at each front corner of the
 *   plot and each back corner, {@link LOT_SHRUB_REACH_METRES} out, each kept
 *   by a hashed {@link LOT_SHRUB_SHARE}. A garden bush, a laurel or a thorn,
 *   at a mapped garden's shrub's hashed scale (`town-trees.ts`
 *   §`GARDEN_SHRUB_SCALE`). None within `town-trees.ts`'
 *   `GARDEN_SHRUB_SEPARATION_METRES` of a tree of its own garden, as a
 *   mapped garden's shrub keeps off a tree's spot: the front tree takes its
 *   corner from the shrub. A NEIGHBOUR'S corner shrub may stand at its foot,
 *   which reads as one planted corner.
 *
 * Each spot turns and reaches by its own hash, so no two gardens are the
 * same and no street is one tree stamped beside every house. Every one is
 * the house's own: a lot's plot is `settlements.ts` §`PLOT_METRES` (18 m)
 * along the road, and the furthest any spot reaches along it is under 9 m.
 *
 * A spot is refused — never moved — where:
 *
 * - the land under it is not built-up (a lot at the town's edge has
 *   farmland behind it: that ground is the natural scenery's);
 * - it is within `town-trees.ts`' road clearance (`KERB_LATERAL_METRES` and
 *   `street-trees.ts` §`STREET_TREE_ROAD_METRES`) of any stretch of the
 *   route's drawn road;
 * - it is in water (`waterways.ts` §`inWater`).
 *
 * And each frame, where its crown at the size it is drawn reaches the
 * outline of any building the frame holds, or its frontage
 * (§`reachesABuilding`): a row of shops on commercial land is 20.4 m long,
 * and a neighbour's corner is in front of its wall.
 *
 * Every reach is at least {@link LOT_GARDEN_LEAST_REACH_METRES} from the
 * house's middle, so each spot clears `settlements.ts`
 * §`BUILDING_CLEARANCE_METRES`, which the frame holds every planted tree off
 * every building by.
 *
 * ## What the frame does with them
 *
 * `scene.ts` plants them with a mapped town's trees, through every one of
 * their rules: off every side road and the ways out, off every mapped
 * building's ground and driveway by their own drawn reach, off every
 * structure (#1534's 9 m round every building, its neighbours' included)
 * and billboard, and inside the scatter budget with the nearest first and
 * the natural scenery's share kept (`scatter.ts` §`NATURAL_SCATTER_SHARE`). So
 * the quality ladder's scatter rung thins them as it thins every tree, and
 * a frame carries no more scenery than it did: a garden takes a slot the
 * budget already had. Of the gardens' shrubs a frame carries only
 * `scene.ts` §`GARDEN_SHRUBS_CARRIED`, the nearest not behind the rider: the
 * realistic world draws eight shrubs as meshes and no other at all, so one
 * beyond those took a slot from a tree and was never shown. The whole
 * scatter is stood on the frame's drawn ground last, so the height each is
 * built with is only a first guess.
 *
 * ## Cost
 *
 * A lot's garden is built on its first ask and kept with the route profile,
 * keyed on the frame of reference by value, the seed and the land, and by
 * where the house stands: a frame that sees the same lots allocates only the
 * array it hands back. Pure, and names no rendering library. Formats no
 * coordinate into a string.
 */

import type { RouteProfile } from '@onyourleft/domain';

import type { LandClassMask } from './land-class';
import { sceneryReach, type Reach } from './near-field';
import { nearestOnDrawnRoad } from './road-grid';
import { sameOrigin, type ScatterItem } from './scatter';
import { drawnScale } from './scenery-plan';
import { mixInto, uniformFrom } from './seeded';
import { BUILDING_CLEARANCE_METRES } from './settlements';
import { plantedTree, STREET_TREE_ROAD_METRES } from './street-trees';
import { KERB_LATERAL_METRES } from './streets';
import type { CorridorOrigin } from './terrain';
import {
  GARDEN_SHRUB_SCALE,
  GARDEN_SHRUB_SEPARATION_METRES,
  GARDEN_TREE_SCALE,
} from './town-trees';
import { inWater, waterways } from './waterways';

/**
 * Where round a lot's house a garden tree may stand, radians from the way its
 * front faces: two in the back garden, either side of straight behind.
 */
export const LOT_TREE_SPOTS: readonly number[] = [Math.PI - 0.35, Math.PI + 0.35];

/**
 * Where round a lot's house its front tree may stand, radians from the way
 * its front faces: **0.95**, one front corner of the plot. @see the header
 */
export const LOT_FRONT_TREE_SPOT = 0.95;

/** The share of lots with a front tree: **0.55**, the back trees' share, before anything refuses one. */
export const LOT_FRONT_TREE_SHARE = 0.55;

/**
 * How far from its house's middle a lot's front tree stands, metres: **10**
 * to **11.2**. Turned by its hash as every spot is, that is 5 to 7.4 m in
 * front of the house's middle — 7.6 m or more from the road's centreline on
 * `settlements.ts` §`SETBACK_METRES`, past the road's clearance — and 7.5 to
 * 9.7 m along the road from it, so on a plot of `settlements.ts`
 * §`PLOT_METRES` it is almost 10 m from the next house's middle too, past
 * the frame's `BUILDING_CLEARANCE_METRES`.
 */
export const LOT_FRONT_TREE_REACH_METRES = [10, 11.2] as const;

/**
 * Where round a lot's house a garden shrub may stand, radians from the way its
 * front faces: a front corner of the plot either side, and a back corner.
 */
export const LOT_SHRUB_SPOTS: readonly number[] = [0.95, -0.95, 2.3, -2.3];

/** The share of {@link LOT_TREE_SPOTS} planted: **0.55**, before anything refuses one. */
export const LOT_TREE_SHARE = 0.55;

/** The share of {@link LOT_SHRUB_SPOTS} planted: **0.5**, before anything refuses one. */
export const LOT_SHRUB_SHARE = 0.5;

/**
 * The least a garden tree or shrub stands from its house's middle, metres:
 * `settlements.ts` §`BUILDING_CLEARANCE_METRES` (9) and half a metre more, so
 * the frame's clearance off every building never takes its own garden away.
 */
export const LOT_GARDEN_LEAST_REACH_METRES = BUILDING_CLEARANCE_METRES + 0.5;

/** How far from its house's middle a lot's garden tree stands, metres: **11** to **14**. */
export const LOT_TREE_REACH_METRES = [11, 14] as const;

/** How far from its house's middle a lot's garden shrub stands, metres: **9.5** to **10.5**. */
export const LOT_SHRUB_REACH_METRES = [LOT_GARDEN_LEAST_REACH_METRES, 10.5] as const;

/** How far either way a spot's bearing is turned by its hash, radians: **0.1**. */
const SPOT_TURN = 0.1;

/** The front tree's place in a garden's hashes: after the two back trees' and the four shrubs'. */
const FRONT_TREE_HASH = LOT_TREE_SPOTS.length + LOT_SHRUB_SPOTS.length;

/** The seed of this file's hashes, its own. */
const LOT_GARDEN_SEED = 0x4385_9a7d;

/** The hash seed a garden item's variant and turn are drawn under — #4385's own. */
const PLANT_SEED = 0x4385_51ab;

/** How far a spot looks for the route's drawn road, metres: past the deepest garden. */
const ROAD_LOOK_METRES = 60;

/** Where a house stands, to a sixteenth of a metre, as one safe integer: its garden's key. */
const KEY_STEPS_PER_METRE = 16;
const KEY_OFFSET = 2 ** 22;
const KEY_ROW = 2 ** 23;

/** A ride's lot gardens, and what they were built from. */
interface Built {
  readonly origin: CorridorOrigin;
  readonly seed: number;
  readonly land: LandClassMask;
  /** Each lot's garden, keyed by where its house stands. @see gardenKey */
  readonly gardens: Map<number, readonly ScatterItem[]>;
}

const built = new WeakMap<RouteProfile, Built>();

const NONE: readonly ScatterItem[] = Object.freeze([]);

/**
 * Every garden tree and shrub round the lots among `structures` — a frame's
 * built structures, the lots of a mapped town among them. None where none of
 * them is a lot. @see the header
 */
export function lotGardensOf(
  structures: readonly ScatterItem[],
  profile: RouteProfile,
  origin: CorridorOrigin,
  seed: number,
  land: LandClassMask,
): readonly ScatterItem[] {
  if (land.bytes === 0) return NONE;
  let entry = built.get(profile);
  if (
    entry === undefined ||
    !sameOrigin(entry.origin, origin) ||
    entry.seed !== seed ||
    entry.land !== land
  ) {
    entry = { origin, seed, land, gardens: new Map() };
    built.set(profile, entry);
  }
  let found: ScatterItem[] | undefined;
  for (const house of structures) {
    if (house.kind !== 'building' || land.classAt(house.x, house.z) !== 'built-up') continue;
    const key = gardenKey(house.x, house.z);
    let garden = entry.gardens.get(key);
    if (garden === undefined) {
      garden = gardenOf(profile, entry, house);
      entry.gardens.set(key, garden);
    }
    if (garden.length === 0) continue;
    for (const item of garden) {
      if (reachesABuilding(item, structures)) continue;
      found ??= [];
      found.push(item);
    }
  }
  return found ?? NONE;
}

/**
 * How far a garden's tree or bush reaches from where it stands at a drawn
 * scale of 1, metres: a broadleaf is fitted 4.4 m across at its widest and a
 * bush is inside `near-field.ts`' 1.1 m (`three-renderer.ts`
 * §`sceneryFitMetres`, `near-field.ts` §`NATURAL_REACH`).
 */
export const GARDEN_REACH_AT_SCALE_ONE = { 'tree-broadleaf': 2.2, shrub: 1.1 } as const;

/**
 * How far in front of a building's front wall, and behind its back one, a
 * garden's crown is kept, metres: **2** — a door opens there, and a shop's
 * window is looked into.
 */
export const GARDEN_FRONTAGE_METRES = 2;

/**
 * The outline a garden's crown is kept off, by kind: every building a lot's
 * street has, each read ONCE from `near-field.ts` §`sceneryReach` — which
 * makes a new box on every ask of a structure's kind — so the check below
 * makes none per frame. A kind with no entry is not a building.
 */
const WALLED: ReadonlyMap<string, Reach> = new Map(
  (['building', 'barn', 'church', 'shop-row', 'shed'] as const).map((kind) => [
    kind,
    sceneryReach(kind, 'realistic'),
  ]),
);

/** No footprint reaches further from its middle than this, metres: a row of shops' corner. */
const FOOTPRINT_REACH_METRES = 12;

/**
 * Whether a garden item's crown — its reach at the size it is DRAWN, its age
 * and its build too (`scenery-plan.ts` §`drawnScale`) — reaches the outline
 * of any building among `structures`: its own house's, a neighbour's, a row
 * of shops' — or stands before its front wall or behind its back one with
 * less than {@link GARDEN_FRONTAGE_METRES} between them.
 *
 * ⚠️ **By outline, not by middle.** The frame's own clearance holds a tree
 * `BUILDING_CLEARANCE_METRES` from a building's MIDDLE, and every reach here
 * is reasoned against a 9 m house. On commercial land every fifth plot is a
 * row of shops 20.4 m long: a neighbour's front tree stood 10 m from its
 * middle and 1.7 m in front of its wall, its crown through the shop front.
 *
 * Asked each frame of the frame's own structures and never kept with the
 * garden, which is built once: a neighbour the frame does not hold is not
 * drawn, so nothing stands in it. Allocates nothing: each kind's outline is
 * {@link WALLED}'s, built once.
 */
function reachesABuilding(item: ScatterItem, structures: readonly ScatterItem[]): boolean {
  let crown = -1;
  for (const building of structures) {
    const box = WALLED.get(building.kind);
    if (box === undefined) continue;
    const dx = item.x - building.x;
    const dz = item.z - building.z;
    if (Math.abs(dx) > FOOTPRINT_REACH_METRES + 4 || Math.abs(dz) > FOOTPRINT_REACH_METRES + 4) {
      continue;
    }
    if (crown < 0) {
      const kind = item.kind === 'shrub' ? 'shrub' : 'tree-broadleaf';
      crown = GARDEN_REACH_AT_SCALE_ONE[kind] * drawnScale(item).across;
    }
    // Into the building's own frame: its front faces `rotation`, as a lot's house does.
    const sin = Math.sin(building.rotation);
    const cos = Math.cos(building.rotation);
    const ahead = dx * sin + dz * cos;
    const across = dx * cos - dz * sin;
    const beside = Math.max(0, Math.abs(across) - box.x);
    const before = Math.max(0, box.back - ahead, ahead - box.front);
    if (beside < crown && before < crown + GARDEN_FRONTAGE_METRES) return true;
  }
  return false;
}

/** Where a house stands as one integer, to a sixteenth of a metre. */
function gardenKey(x: number, z: number): number {
  return (
    (Math.round(x * KEY_STEPS_PER_METRE) + KEY_OFFSET) * KEY_ROW +
    (Math.round(z * KEY_STEPS_PER_METRE) + KEY_OFFSET)
  );
}

/** One lot's garden: its trees, then its shrubs clear of them. */
function gardenOf(profile: RouteProfile, entry: Built, house: ScatterItem): readonly ScatterItem[] {
  const { origin, seed, land } = entry;
  const ways = waterways(profile, seed, land);
  const clear = KERB_LATERAL_METRES + STREET_TREE_ROAD_METRES;
  const base = mixInto(
    mixInto(mixInto(LOT_GARDEN_SEED, seed), Math.round(house.x * KEY_STEPS_PER_METRE)),
    Math.round(house.z * KEY_STEPS_PER_METRE),
  );
  const garden: ScatterItem[] = [];
  const plant = (
    spots: readonly number[],
    share: number,
    reach: readonly [number, number],
    kind: 'tree-broadleaf' | 'shrub',
    from: number,
  ): void => {
    spots.forEach((turn, at) => {
      const key = mixInto(base, from + at);
      if (uniformFrom(key, 0) >= share) return;
      const bearing = house.rotation + turn + (uniformFrom(key, 1) - 0.5) * 2 * SPOT_TURN;
      const out = reach[0] + uniformFrom(key, 2) * (reach[1] - reach[0]);
      const x = house.x + Math.sin(bearing) * out;
      const z = house.z + Math.cos(bearing) * out;
      if (land.classAt(x, z) !== 'built-up') return;
      const near = nearestOnDrawnRoad(profile, origin, x, z, ROAD_LOOK_METRES);
      if (near === undefined || near.distance < clear) return;
      if (inWater(ways, profile, near.along, near.lateral)) return;
      // A shrub gives way to a tree of its own garden: every item so far is one.
      if (
        kind === 'shrub' &&
        garden.some(
          (tree) =>
            tree.kind !== 'shrub' &&
            Math.hypot(tree.x - x, tree.z - z) < GARDEN_SHRUB_SEPARATION_METRES,
        )
      ) {
        return;
      }
      const scale =
        kind === 'shrub'
          ? GARDEN_SHRUB_SCALE[0] +
            uniformFrom(key, 3) * (GARDEN_SHRUB_SCALE[1] - GARDEN_SHRUB_SCALE[0])
          : GARDEN_TREE_SCALE;
      garden.push(plantedTree(x, house.y, z, scale, 'garden', PLANT_SEED, kind));
    });
  };
  plant(LOT_TREE_SPOTS, LOT_TREE_SHARE, LOT_TREE_REACH_METRES, 'tree-broadleaf', 0);
  plant(
    [LOT_FRONT_TREE_SPOT],
    LOT_FRONT_TREE_SHARE,
    LOT_FRONT_TREE_REACH_METRES,
    'tree-broadleaf',
    FRONT_TREE_HASH,
  );
  plant(LOT_SHRUB_SPOTS, LOT_SHRUB_SHARE, LOT_SHRUB_REACH_METRES, 'shrub', LOT_TREE_SPOTS.length);
  return garden.length === 0 ? NONE : garden;
}
