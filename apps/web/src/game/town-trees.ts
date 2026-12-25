// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Trees on a mapped town's residential land — the owner's ruling of
 * 2026-12-02 on PR #3578 (#3319, option B).
 *
 * ## What was missing
 *
 * On the owner's tablet ride the route passed mapped houses beside the road,
 * with lawns and no pavements, and not one tree. `scatter.ts` grows nothing
 * on mapped built-up land (#1546), and `street-trees.ts` plants only along
 * the pavements `streets.ts` lays: a procedural village's and a city
 * centre's. A mapped suburb has neither, so it had no tree at all.
 *
 * ## What is planted
 *
 * - **Verge trees** ({@link vergeTreesOf}): along the route's own road, where
 *   it runs through mapped built-up land with a mapped house within
 *   {@link VERGE_HOUSE_METRES} and no pavement. A slot every
 *   {@link VERGE_TREE_SPACING_METRES} of the odometer each side, a street
 *   tree's spacing, of which a hashed {@link VERGE_TREE_SHARE} is planted, so
 *   the row is broken as a suburb's is. Each trunk stands where a village's
 *   verge tree does ({@link VERGE_TREE_FROM_KERB_METRES} out from the
 *   carriageway's edge) and is refused within the street trees'
 *   `STREET_TREE_ROAD_METRES` of ANY stretch of the carriageway. "No
 *   pavement": on mapped land `streets.ts` lays a pavement only where the
 *   ride's urban class is `city-centre` (a village never stands on mapped
 *   land, `settlements.ts` §`siteOnMappedLand`), and there `street-trees.ts`
 *   plants it, so no verge tree is planted there. A city centre whose
 *   sidewalk is mapped on one side only (#1551) is left bare on the other:
 *   #3638.
 * - **Garden trees** ({@link gardenTreesOf}): round each mapped house — a plan
 *   with a front door, `FootprintPlan.frontStep`, which only a residential
 *   footprint with no shop has — standing within {@link GARDEN_REACH_METRES}
 *   of the road. {@link GARDEN_SPOTS} places a house may have a tree, two in
 *   its back garden and one each side of its front, each kept by a hashed
 *   {@link GARDEN_TREE_SHARE}: sparser than the countryside, so a town reads
 *   as a town with trees and not as a wood (#1534's intent). Each stands
 *   {@link GARDEN_WALL_METRES} or more from its own house's walls, and is
 *   refused on any mapped building's ground (`mapped-buildings.ts`
 *   §`onMappedGround`: a footprint and #1534's margin, a driveway, an apron),
 *   within `STREET_TREE_ROAD_METRES` of the carriageway, or within
 *   {@link GARDEN_TREE_SEPARATION_METRES} of another house's garden tree
 *   that outranks it by a hash (§`outranked`), whichever stretch of road
 *   that house is planted for.
 * - **Garden shrubs** (#4385, {@link gardenTreesOf} too): at
 *   {@link GARDEN_SHRUB_SPOTS}, either side of the front door and either side
 *   toward the back, each kept by a hashed {@link GARDEN_SHRUB_SHARE} and
 *   refused by the garden trees' rules — and within
 *   {@link GARDEN_SHRUB_SEPARATION_METRES} of any house's garden tree spot or
 *   of another house's shrub that outranks it (§`shrubOutranked`). A garden
 *   bush, a laurel or a thorn, at a hashed scale in {@link GARDEN_SHRUB_SCALE}.
 *   The owner's ride of 2026-12-14 found residential streets bare: a house had
 *   less than one tree on the average and no shrub at all.
 *
 * Both are only on mapped `built-up` land, where nothing else grows, and
 * never in water (`waterways.ts` §`inWater`). Both are broadleaves of shapes
 * the realistic world already draws: a verge tree in `street`, a lime or a
 * hornbeam as a street tree is; a garden tree in `garden`, a maple, a lime, a
 * hornbeam or an oak (`scenery-plan.ts` §`SCENERY_PLAN`). No new model.
 *
 * ## What the frame does with them
 *
 * `scene.ts` hands them to its scenery with the street trees, and they go
 * through every one of the street trees' rules there: off every side road and
 * every mapped building's ground and driveway by their own drawn reach, off
 * every structure and billboard, inside the scatter budget with the nearest
 * first, and stood on the frame's drawn ground (#2099). Two differences, both
 * PR #3578's review's: they are cleared off every way out of a junction too
 * (`way-roads.ts`), which a village's street trees are not, since a verge
 * tree stands along the route's road and knows nothing of a way's mouth; and
 * the natural scenery keeps up to half the budget ahead of them
 * (`scatter.ts` §`NATURAL_SCATTER_SHARE`), so a low rung at a town's edge does
 * not strip the countryside round the rider for the town's trees ahead.
 *
 * Only the route's own road is planted. After an open-world junction press
 * the new road's verge trees, and the garden trees of houses nearest it,
 * appear: in the same places (a garden's are hashed from its house), but not
 * drawn before the press.
 *
 * ## Cost
 *
 * Built once per {@link TOWN_TREE_CHUNK_METRES} of the route, on first ask,
 * and kept with the route profile — keyed on the frame of reference by its
 * value, which a saved route makes afresh each frame; a frame concatenates
 * its chunks, and is handed the same array again, allocating nothing, while
 * the chunks it spans are the same.
 *
 * Pure, and names no rendering library. Formats no coordinate into a string.
 */

import { distanceOnRoute, type RouteProfile } from '@onyourleft/domain';

import type { LandClassMask } from './land-class';
import { terrainHeightAt } from './landform';
import {
  insideRing,
  onMappedGround,
  plansNear,
  squaredToRing,
  type MappedBuildings,
} from './mapped-buildings';
import { distanceToDrawnRoad, nearestOnDrawnRoad } from './road-grid';
import {
  sameOrigin,
  SCATTER_BAND_METRES,
  SCATTER_BANDS_PER_SIDE,
  SCATTER_VERGE_METRES,
  type ScatterItem,
} from './scatter';
import { mixInto, uniformFrom } from './seeded';
import { SETTLEMENT_MARGIN_METRES } from './settlements';
import {
  plantedTree,
  STREET_TREE_ROAD_METRES,
  STREET_TREE_SCALE,
  STREET_TREE_SEED,
  STREET_TREE_SPACING_METRES,
  streetTreeStand,
} from './street-trees';
import { KERB_LATERAL_METRES, PAVEMENT_WIDTH_METRES } from './streets';
import { drawnRoadFrame, type CorridorOrigin } from './terrain';
import type { UrbanClassMap } from './urban-class';
import { inWater, waterways } from './waterways';

/** How long a stretch of route the trees are built for at once, metres: **100**. */
export const TOWN_TREE_CHUNK_METRES = 100;

/** How far apart a verge's tree slots stand along the odometer, metres: **16**, a street tree's spacing. */
export const VERGE_TREE_SPACING_METRES = STREET_TREE_SPACING_METRES;

/** The share of verge slots planted: **0.5**, so the row is broken as a suburb's is. */
export const VERGE_TREE_SHARE = 0.5;

/**
 * How far out from the carriageway's edge a verge tree's trunk stands,
 * metres: **3** — where a village's verge tree stands behind its 2 m
 * pavement (`street-trees.ts` §`streetTreeStand`), with no pavement in front.
 */
export const VERGE_TREE_FROM_KERB_METRES = streetTreeStand(PAVEMENT_WIDTH_METRES).fromKerb;

/** How near a mapped house must stand for a verge to be a residential street's, metres: **40**. */
export const VERGE_HOUSE_METRES = 40;

/**
 * How far from the road's centreline a house's garden is planted, metres:
 * the scatter's own reach (`scatter.ts`: the verge and its five bands), about
 * **81.5**.
 */
export const GARDEN_REACH_METRES =
  KERB_LATERAL_METRES + SCATTER_VERGE_METRES + SCATTER_BANDS_PER_SIDE * SCATTER_BAND_METRES;

/**
 * Where round a house a garden tree may stand, radians from the way its front
 * door faces: two in the back garden, either side of straight behind, and one
 * each side of the front.
 */
export const GARDEN_SPOTS: readonly number[] = [Math.PI - 0.6, Math.PI + 0.6, 1.1, -1.1];

/** The share of {@link GARDEN_SPOTS} planted: **0.4**, before anything refuses one. */
export const GARDEN_TREE_SHARE = 0.4;

/**
 * The least a garden tree stands from its own house's walls, metres: #1534's
 * 6 m margin (`settlements.ts` §`SETTLEMENT_MARGIN_METRES`, which the frame
 * clears every mapped building by) and half a metre more, plus up to
 * {@link GARDEN_WALL_SPREAD_METRES} hashed.
 */
export const GARDEN_WALL_METRES = SETTLEMENT_MARGIN_METRES + 0.5;

/** How much further than {@link GARDEN_WALL_METRES} a garden tree may stand, metres: **2.5**. */
export const GARDEN_WALL_SPREAD_METRES = 2.5;

/** How near another garden tree of the same stretch a garden tree may stand, metres: **5**. */
export const GARDEN_TREE_SEPARATION_METRES = 5;

/** A garden tree's scale, of its kind's fitted size: **0.85**. */
export const GARDEN_TREE_SCALE = 0.85;

/**
 * #4385: where round a house a garden shrub may stand, radians from the way
 * its front door faces: either side of the front, nearer the door than
 * {@link GARDEN_SPOTS}' front trees, and either side toward the back, between
 * them and the back garden's.
 */
export const GARDEN_SHRUB_SPOTS: readonly number[] = [0.45, -0.45, 1.95, -1.95];

/** #4385: the share of {@link GARDEN_SHRUB_SPOTS} planted: **0.5**, before anything refuses one. */
export const GARDEN_SHRUB_SHARE = 0.5;

/** #4385: how much further than {@link GARDEN_WALL_METRES} a garden shrub may stand, metres: **1.5**. */
export const GARDEN_SHRUB_SPREAD_METRES = 1.5;

/** #4385: how near a garden tree's spot, or another shrub's, a garden shrub may stand, metres: **3**. */
export const GARDEN_SHRUB_SEPARATION_METRES = 3;

/**
 * #4385: a garden shrub's scale, of its kind's fitted size: **0.9** to
 * **1.45**, hashed. A grown laurel or thorn is fitted 1.6 m across and about
 * 1 m tall (`grown-trees.ts`, `three-renderer.ts` §`sceneryFitMetres`), so a
 * garden's bush stands 0.9 to 1.45 m tall and 1.45 to 2.3 m across before its
 * own build: from knee-high beside a rider to shoulder-high, and no two a
 * size. At 0.75 to 1.05 every one was under 1.1 m, and beside a house 7 m to
 * its ridge and 15 m off the road it read as a weed on the lawn.
 */
export const GARDEN_SHRUB_SCALE = [0.9, 1.45] as const;

/** The seeds of this file's hashes, each its own. */
const VERGE_SEED = 0x3578_7e26;
const GARDEN_SEED = 0x3578_6a2d;

/** The step a garden tree's place is walked out from its house by, metres. */
const WALK_OUT_STEP_METRES = 0.25;

/** The trees of each chunk of a route, and what they were built from. */
interface Built {
  readonly origin: CorridorOrigin;
  readonly seed: number;
  readonly land: LandClassMask;
  readonly buildings: MappedBuildings;
  readonly urban: UrbanClassMap | undefined;
  readonly chunks: Map<number, readonly ScatterItem[]>;
  /** Each house's garden spots, by its plan's index. @see spotsOf */
  readonly spots: Map<number, readonly Spot[]>;
  /** #4385: each house's garden shrub spots, by its plan's index. @see shrubSpotsOf */
  readonly shrubSpots: Map<number, readonly Spot[]>;
  /**
   * The last span's first and last chunk and whether it reached all of them,
   * which say which chunks it reached, and the array a frame was handed for
   * them: a frame over the same chunks is handed it again, allocating nothing.
   */
  lastFirst: number;
  lastLast: number;
  lastWhole: boolean;
  last: readonly ScatterItem[];
}

const built = new WeakMap<RouteProfile, Built>();

const NONE: readonly ScatterItem[] = Object.freeze([]);

/**
 * Every verge and garden tree of the chunks the odometer span
 * `[fromMetres, toMetres]` reaches — unwrapped readings, as a frame's are.
 * None where the ride has no mapped building.
 * @see the header
 */
export function townTreesAt(
  profile: RouteProfile,
  origin: CorridorOrigin,
  seed: number,
  land: LandClassMask,
  buildings: MappedBuildings | undefined,
  urban: UrbanClassMap | undefined,
  fromMetres: number,
  toMetres: number,
): readonly ScatterItem[] {
  if (buildings === undefined || buildings.plans.length === 0 || !(toMetres > fromMetres)) {
    return NONE;
  }
  let entry = built.get(profile);
  if (
    entry === undefined ||
    // By value: a saved route's frame of reference is made afresh each frame
    // (`terrain.ts` §`corridorOrigin`), and is the same one — PR #3578's review.
    !sameOrigin(entry.origin, origin) ||
    entry.seed !== seed ||
    entry.land !== land ||
    entry.buildings !== buildings ||
    entry.urban !== urban
  ) {
    entry = {
      origin,
      seed,
      land,
      buildings,
      urban,
      chunks: new Map(),
      spots: new Map(),
      shrubSpots: new Map(),
      lastFirst: -1,
      lastLast: -1,
      lastWhole: false,
      last: NONE,
    };
    built.set(profile, entry);
  }
  const first = chunkOf(profile, fromMetres);
  const last = chunkOf(profile, toMetres);
  const whole = reachesAll(profile, fromMetres, toMetres);
  if (first === entry.lastFirst && last === entry.lastLast && whole === entry.lastWhole) {
    return entry.last;
  }
  const found: ScatterItem[] = [];
  for (const chunk of chunksOver(chunkCount(profile), first, last, whole)) {
    let trees = entry.chunks.get(chunk);
    if (trees === undefined) {
      trees = chunkTrees(profile, entry, chunk);
      entry.chunks.set(chunk, trees);
    }
    for (const tree of trees) found.push(tree);
  }
  entry.lastFirst = first;
  entry.lastLast = last;
  entry.lastWhole = whole;
  entry.last = found;
  return found;
}

/** How many chunks a lap has. The last is short wherever the route is not a multiple of a chunk long. */
function chunkCount(profile: RouteProfile): number {
  return Math.max(1, Math.ceil(profile.totalDistance / TOWN_TREE_CHUNK_METRES));
}

/** The chunk of the first lap `metres` of the odometer is in. */
function chunkOf(profile: RouteProfile, metres: number): number {
  return Math.min(
    chunkCount(profile) - 1,
    Math.floor(distanceOnRoute(profile, metres) / TOWN_TREE_CHUNK_METRES),
  );
}

/**
 * Whether the span reaches every chunk of a loop: a whole lap of it, or so
 * nearly one that it ends back in the chunk it began in, behind its start.
 */
function reachesAll(profile: RouteProfile, fromMetres: number, toMetres: number): boolean {
  if (!profile.loop) return false;
  if (toMetres - fromMetres >= profile.totalDistance) return true;
  return (
    chunkOf(profile, fromMetres) === chunkOf(profile, toMetres) &&
    distanceOnRoute(profile, toMetres) < distanceOnRoute(profile, fromMetres)
  );
}

/**
 * The chunks of the first lap from `first` on to `last`, round a loop's start
 * line where `last` is before it, or all `count` of them: each once, in order.
 *
 * ⚠️ Walked by number, not by metres along the road (#4859): a loop's last
 * chunk is short, and a stride of a whole chunk stepped over it, so its trees
 * came and went as the rider moved.
 */
function chunksOver(count: number, first: number, last: number, whole: boolean): number[] {
  if (whole) return Array.from({ length: count }, (_, chunk) => chunk);
  const reached = ((last - first + count) % count) + 1;
  return Array.from({ length: reached }, (_, step) => (first + step) % count);
}

/** One chunk's trees: its verges', then its gardens'. */
function chunkTrees(profile: RouteProfile, entry: Built, chunk: number): readonly ScatterItem[] {
  const from = chunk * TOWN_TREE_CHUNK_METRES;
  const to = Math.min(from + TOWN_TREE_CHUNK_METRES, profile.totalDistance);
  const trees = [
    ...vergeTreesOf(profile, entry, from, to),
    ...gardenTreesOf(profile, entry, from, to),
  ];
  return trees.length === 0 ? NONE : trees;
}

/**
 * The verge trees of the route's first-lap odometer `[from, to)`.
 * @see the header's "What is planted"
 */
function vergeTreesOf(
  profile: RouteProfile,
  { origin, seed, land, buildings, urban }: Built,
  from: number,
  to: number,
): ScatterItem[] {
  const trees: ScatterItem[] = [];
  const ways = waterways(profile, seed, land);
  const lateral = KERB_LATERAL_METRES + VERGE_TREE_FROM_KERB_METRES;
  const clear = KERB_LATERAL_METRES + STREET_TREE_ROAD_METRES;
  for (
    let slot = Math.ceil(from / VERGE_TREE_SPACING_METRES);
    slot * VERGE_TREE_SPACING_METRES < to;
    slot += 1
  ) {
    const along = slot * VERGE_TREE_SPACING_METRES;
    if (urban?.classAt(along) === 'city-centre') continue;
    const frame = drawnRoadFrame(profile, origin, along);
    if (frame === undefined) continue;
    for (const side of [1, -1]) {
      const key = mixInto(mixInto(mixInto(VERGE_SEED, seed), slot), side);
      if (uniformFrom(key, 0) >= VERGE_TREE_SHARE) continue;
      const x = frame.x + frame.normalX * lateral * side;
      const z = frame.z + frame.normalZ * lateral * side;
      if (land.classAt(x, z) !== 'built-up') continue;
      if (distanceToDrawnRoad(profile, origin, x, z, clear) < clear) continue;
      if (inWater(ways, profile, along, lateral * side)) continue;
      if (!houseWithin(buildings, x, z, VERGE_HOUSE_METRES)) continue;
      const y = terrainHeightAt(profile, origin, seed, along, lateral * side, land);
      trees.push(plantedTree(x, y, z, STREET_TREE_SCALE, 'street', STREET_TREE_SEED));
    }
  }
  return trees;
}

/** Whether a mapped house's centroid stands within `reach` of `(x, z)`. */
function houseWithin(buildings: MappedBuildings, x: number, z: number, reach: number): boolean {
  let found = false;
  plansNear(buildings, x, z, reach, (index) => {
    if (found) return;
    const plan = buildings.plans[index];
    if (plan?.frontStep === undefined) return;
    found = Math.hypot(plan.centroid.x - x, plan.centroid.z - z) <= reach;
  });
  return found;
}

/** A garden tree a house may have, before any other house's is weighed against it. */
interface Spot {
  readonly x: number;
  readonly z: number;
  /** Which of two spots nearer each other than the separation is planted: the lower. */
  readonly rank: number;
  /** #4385: where in its range a shrub's scale is, 0 to 1. A tree's is fixed. */
  readonly scale: number;
}

/**
 * The garden trees of every house nearest the route's first-lap odometer
 * `[from, to)`, each house's spots in {@link GARDEN_SPOTS}' order and the
 * houses in index order. @see the header's "What is planted"
 */
function gardenTreesOf(
  profile: RouteProfile,
  entry: Built,
  from: number,
  to: number,
): ScatterItem[] {
  const { origin, seed, land, buildings } = entry;
  // Every house beside this stretch: listed in the cells within reach of the
  // road at every street tree's spacing along it.
  const seen = new Set<number>();
  const step = VERGE_TREE_SPACING_METRES;
  const look = GARDEN_REACH_METRES + step;
  for (let along = from; along < to + step; along += step) {
    const frame = drawnRoadFrame(profile, origin, Math.min(along, to));
    if (frame === undefined) continue;
    plansNear(buildings, frame.x, frame.z, look, (index) => seen.add(index));
  }
  const houses = [...seen].sort((a, b) => a - b);
  const trees: ScatterItem[] = [];
  const ways = waterways(profile, seed, land);
  for (const index of houses) {
    const plan = buildings.plans[index];
    // A plan that is not a house has no spot: `spotsOf` asks.
    if (plan === undefined) continue;
    const home = nearestOnDrawnRoad(
      profile,
      origin,
      plan.centroid.x,
      plan.centroid.z,
      GARDEN_REACH_METRES,
    );
    // Each house is this chunk's only where the road nearest it is.
    if (home === undefined || home.along < from || home.along >= to) continue;
    for (const spot of spotsOf(profile, entry, index)) {
      if (outranked(profile, entry, index, spot)) continue;
      const near = nearestOnDrawnRoad(profile, origin, spot.x, spot.z, GARDEN_REACH_METRES * 2);
      if (near === undefined || inWater(ways, profile, near.along, near.lateral)) continue;
      const y = terrainHeightAt(profile, origin, seed, near.along, near.lateral, land);
      trees.push(plantedTree(spot.x, y, spot.z, GARDEN_TREE_SCALE, 'garden', GARDEN_SEED));
    }
    // #4385: and its shrubs, clear of every garden tree's spot.
    for (const spot of shrubSpotsOf(profile, entry, index)) {
      if (shrubOutranked(profile, entry, index, spot)) continue;
      const near = nearestOnDrawnRoad(profile, origin, spot.x, spot.z, GARDEN_REACH_METRES * 2);
      if (near === undefined || inWater(ways, profile, near.along, near.lateral)) continue;
      const y = terrainHeightAt(profile, origin, seed, near.along, near.lateral, land);
      const scale =
        GARDEN_SHRUB_SCALE[0] + spot.scale * (GARDEN_SHRUB_SCALE[1] - GARDEN_SHRUB_SCALE[0]);
      trees.push(plantedTree(spot.x, y, spot.z, scale, 'garden', GARDEN_SEED, 'shrub'));
    }
  }
  return trees;
}

/**
 * #4385: whether a garden shrub's spot gives way — to any house's garden tree
 * spot within {@link GARDEN_SHRUB_SEPARATION_METRES}, its own house's
 * included, or to another house's shrub spot as near that ranks lower — so
 * that of two too near each other the same one is planted whichever chunk is
 * built first, and a shrub never stands in a tree's crown.
 */
function shrubOutranked(profile: RouteProfile, entry: Built, own: number, spot: Spot): boolean {
  let beaten = false;
  const reach = GARDEN_SHRUB_SEPARATION_METRES + GARDEN_WALL_METRES + GARDEN_WALL_SPREAD_METRES + 1;
  const near = (other: Spot): boolean =>
    Math.hypot(other.x - spot.x, other.z - spot.z) < GARDEN_SHRUB_SEPARATION_METRES;
  const visit = (index: number): void => {
    if (beaten) return;
    for (const tree of spotsOf(profile, entry, index)) {
      if (near(tree)) {
        beaten = true;
        return;
      }
    }
    if (index === own) return;
    for (const other of shrubSpotsOf(profile, entry, index)) {
      if (near(other) && (other.rank < spot.rank || (other.rank === spot.rank && index < own))) {
        beaten = true;
        return;
      }
    }
  };
  visit(own);
  plansNear(entry.buildings, spot.x, spot.z, reach, visit);
  return beaten;
}

/**
 * Whether a spot of another house — any house, in this chunk or not — that
 * ranks lower stands within {@link GARDEN_TREE_SEPARATION_METRES} of `spot`,
 * so that of two trunks too near each other the same one is planted whichever
 * chunk is built first.
 */
function outranked(profile: RouteProfile, entry: Built, own: number, spot: Spot): boolean {
  let beaten = false;
  const reach = GARDEN_TREE_SEPARATION_METRES + GARDEN_WALL_METRES + GARDEN_WALL_SPREAD_METRES + 1;
  plansNear(entry.buildings, spot.x, spot.z, reach, (index) => {
    if (beaten || index === own) return;
    for (const other of spotsOf(profile, entry, index)) {
      if (
        Math.hypot(other.x - spot.x, other.z - spot.z) < GARDEN_TREE_SEPARATION_METRES &&
        (other.rank < spot.rank || (other.rank === spot.rank && index < own))
      ) {
        beaten = true;
        return;
      }
    }
  });
  return beaten;
}

/**
 * The spots round the plan at `index` a garden tree may stand on, each kept by
 * its hashed share and refused on every mapped building's ground, in the
 * road's clearance and off built-up land — none where the plan is not a
 * house. Built once a plan, and kept.
 */
function spotsOf(profile: RouteProfile, entry: Built, index: number): readonly Spot[] {
  const known = entry.spots.get(index);
  if (known !== undefined) return known;
  const spots = spotsAround(
    profile,
    entry,
    index,
    GARDEN_SPOTS,
    0,
    GARDEN_TREE_SHARE,
    GARDEN_WALL_SPREAD_METRES,
  );
  entry.spots.set(index, spots);
  return spots;
}

/**
 * #4385: the spots round the plan at `index` a garden shrub may stand on, by
 * {@link spotsOf}'s rules, at {@link GARDEN_SHRUB_SPOTS}. Built once a plan,
 * and kept.
 */
function shrubSpotsOf(profile: RouteProfile, entry: Built, index: number): readonly Spot[] {
  const known = entry.shrubSpots.get(index);
  if (known !== undefined) return known;
  const spots = spotsAround(
    profile,
    entry,
    index,
    GARDEN_SHRUB_SPOTS,
    GARDEN_SPOTS.length,
    GARDEN_SHRUB_SHARE,
    GARDEN_SHRUB_SPREAD_METRES,
  );
  entry.shrubSpots.set(index, spots);
  return spots;
}

/**
 * The spots at `turns` round the plan at `index`, the first hashed as spot
 * `first`: {@link spotsOf}'s rules, each `spread` beyond
 * {@link GARDEN_WALL_METRES} at most.
 */
function spotsAround(
  profile: RouteProfile,
  entry: Built,
  index: number,
  turns: readonly number[],
  first: number,
  share: number,
  spread: number,
): Spot[] {
  const { origin, seed, land, buildings } = entry;
  const plan = buildings.plans[index];
  const front = plan?.frontStep;
  const spots: Spot[] = [];
  if (plan !== undefined && front !== undefined) {
    const radius = buildings.radii[index] ?? 0;
    const clear = KERB_LATERAL_METRES + STREET_TREE_ROAD_METRES;
    turns.forEach((turn, place) => {
      const at = first + place;
      const key = mixInto(
        mixInto(mixInto(GARDEN_SEED, seed), Math.round(plan.centroid.x * 16)),
        mixInto(Math.round(plan.centroid.z * 16), at),
      );
      if (uniformFrom(key, 0) >= share) return;
      const heading = front.yaw + turn + (uniformFrom(key, 1) - 0.5) * 0.4;
      const dx = Math.sin(heading);
      const dz = Math.cos(heading);
      const wall = GARDEN_WALL_METRES + uniformFrom(key, 2) * spread;
      // Out from the centroid until the walls are `wall` behind it.
      const most = radius + wall + WALK_OUT_STEP_METRES;
      let out = 0;
      let x = plan.centroid.x;
      let z = plan.centroid.z;
      while (
        out <= most &&
        (insideRing(plan.footprint, x, z) || squaredToRing(plan.footprint, x, z) < wall * wall)
      ) {
        out += WALK_OUT_STEP_METRES;
        x = plan.centroid.x + dx * out;
        z = plan.centroid.z + dz * out;
      }
      if (out > most) return;
      if (land.classAt(x, z) !== 'built-up') return;
      if (onMappedGround(buildings, x, z)) return;
      if (distanceToDrawnRoad(profile, origin, x, z, clear) < clear) return;
      spots.push({ x, z, rank: uniformFrom(key, 3), scale: uniformFrom(key, 4) });
    });
  }
  return spots;
}
