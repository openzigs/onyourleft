// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Street trees along a town's pavement — #3319, under epic #3249.
 *
 * ## What was missing
 *
 * `scatter.ts` grows nothing on mapped built-up land (#1546), so a town's
 * only trees were its parks' and gardens'. A pavement tree needs a placer of
 * its own, and this is it: it reads the pavements `streets.ts` §`streetsAt`
 * has already laid, and nothing else. A mapped suburb has no pavement:
 * its verge and garden trees are `town-trees.ts`' (the owner's ruling of
 * 2026-12-02).
 *
 * ## Which pavements
 *
 * **Every street's**: a city centre's (#1637's street pieces) and, by the
 * owner's ruling of 2026-12-01 on PR #3578, a procedural village's too. That
 * ruling moved the browser gate's village hold, whose draw calls are held
 * exactly (`realistic-budget.ts` §`REALISTIC_VILLAGE_DRAW_CALLS`): the lime
 * and the hornbeam were shapes that frame did not draw before. Since #4640
 * a street's tree is the plane, in its three shapes (`scenery-plan.ts`).
 *
 * ## Where along one
 *
 * Along each unbroken run of pavement ({@link VillageStreet.walks}), every
 * {@link STREET_TREE_SPACING_METRES} from the run's start: half-way between
 * two of a city's lamp posts, which stand half a spacing in from a run's ends
 * and a spacing apart (`streets.ts` §`furnish`). ⚠️ **By the road's odometer
 * ({@link VillageStreet.walkAlongs}), as the lamp posts are, not by the walk's
 * own length**, which a bend makes longer on its outside and shorter on its
 * inside: measured along the walk, a bend's trees drift off the lamp posts'
 * midpoints, and the furniture rule below takes those that drift near one. A tree stands only where a
 * lamp post stands either side of it on a city's pavement, so none is nearer
 * either end of a run than a spacing. A run ends at a side road's mouth, so no
 * tree stands in one.
 *
 * Its trunk is {@link STREET_TREE_BACK_METRES} in from the pavement's back
 * edge, among the lamp posts and the benches, and clear of the line a person
 * walks ({@link WALK_FROM_KERB_METRES} out from the kerb), where that keeps it
 * {@link STREET_TREE_ROAD_METRES} from the carriageway, as a city's 3.5 m
 * pavement does (2.5 m from the kerb). ⚠️ **A village's 2 m pavement cannot**:
 * a metre in from its back is a metre from the kerb, a tenth of a metre from
 * the walk and inside the carriageway's clearance. There the trunk stands the
 * same {@link STREET_TREE_BACK_METRES} out past the back edge instead, in the
 * verge, 3 m from the kerb ({@link streetTreeStand}), and on the ground there
 * (`landform.ts` §`terrainHeightAt`), not on the pavement's top.
 *
 * ⚠️ **Which of the two a frame keeps: {@link standsOnPavement}.** `scene.ts`
 * stands its scenery on the ground it draws (`landform.ts`
 * §`standingOnGround`), which under a pavement is the terrain the pavement is
 * laid over, 0.37 m below its top on a level road. A verge tree is re-stood
 * there, as the natural scenery is; a pavement tree keeps the pavement's top
 * it was placed at, where the lamp posts beside it stand.
 *
 * A tree is not planted:
 *
 * - within {@link STREET_TREE_FURNITURE_METRES} of any piece of the street's
 *   furniture, which is where a city's bench and its bin stand;
 * - within {@link STREET_TREE_DOOR_PATH_METRES} of the middle of any path from
 *   the pavement to a front door (`streets.ts` §`DoorPath`), which a village's
 *   verge tree would otherwise stand across;
 * - within {@link STREET_TREE_ROAD_METRES} of ANY stretch of the drawn
 *   carriageway (`road-grid.ts` §`distanceToDrawnRoad`), which a hairpin's
 *   other leg can bring near.
 *
 * Each street is planted against its own road: `scene.ts` hands a village's
 * street along a way out (#3095) its way's profile, not the route's.
 *
 * `scene.ts` then clears each tree as it clears the natural scenery: off every
 * side road's mouth, every mapped building and its driveway, each by the
 * tree's own drawn reach (`scene.ts` §`sideRoadNaturalMargin`), and off every
 * structure (a village's houses among them) and billboard.
 *
 * ## What it is
 *
 * A `tree-broadleaf` in the `street` setting (`scenery-plan.ts`
 * §`SCENERY_PLAN`): since #4640 the plane, the tall narrow street tree, in
 * its three shapes (the lime, and a hornbeam among them, until then), at
 * {@link STREET_TREE_SCALE} and its age there (`scenery-plan.ts`
 * §`AGE_SCALE`). Its variant and turn are hashed from where it stands, on
 * streams of their own, so it is the same tree on every frame and every lap.
 * Its trees draw through the vegetation belt, whose level slots bound their
 * triangles and calls whatever their number (`tree-levels.ts`).
 *
 * Pure, and names no rendering library. Each street's trees are built once,
 * on first ask, and kept with the street.
 */

import type { RouteProfile } from '@onyourleft/domain';

import type { LandClassMask } from './land-class';
import { terrainHeightAt } from './landform';
import { distanceToDrawnRoad, nearestOnDrawnRoad } from './road-grid';
import { SCATTER_VARIANT_SLOTS, type ScatterItem } from './scatter';
import { mixInto, uniformFrom } from './seeded';
import {
  CITY_LAMP_SPACING_METRES,
  KERB_LATERAL_METRES,
  WALK_FROM_KERB_METRES,
  type VillageStreet,
} from './streets';
import type { CorridorOrigin } from './terrain';

/**
 * How far apart street trees stand along a run, in metres: **16**, a city's
 * lamp spacing (`streets.ts` §`CITY_LAMP_SPACING_METRES`), so each stands
 * half-way between two lamp posts.
 */
export const STREET_TREE_SPACING_METRES = CITY_LAMP_SPACING_METRES;

/** How far in from the pavement's back edge a trunk stands, in metres: **1** — or out past it, in a village. */
export const STREET_TREE_BACK_METRES = 1;

/** How near any piece of street furniture a trunk may stand, in metres: **3**. */
export const STREET_TREE_FURNITURE_METRES = 3;

/**
 * How near the middle of a path to a front door a trunk may stand, in metres:
 * **2** — the path's half-width (`streets.ts` §`DOOR_PATH_WIDTH_METRES`, 1.2)
 * and more than a metre past its edge.
 */
export const STREET_TREE_DOOR_PATH_METRES = 2;

/**
 * How near the drawn carriageway's edge a trunk may stand, in metres: **2** —
 * a city's pavement puts its trees 2.5 m from the kerb and a village's verge
 * 3 m, so only another stretch of road can bring one nearer.
 */
export const STREET_TREE_ROAD_METRES = 2;

/** A street tree's scale, of its kind's fitted size: **0.8**. Planted young, and kept in bounds. */
export const STREET_TREE_SCALE = 0.8;

/** The seed of this file's hashes, its own as `scenery-plan.ts`' are. */
export const STREET_TREE_SEED = 0x3319_57ee;

/** Where a tree stands, to a sixteenth of a metre: `scenery-plan.ts`' key. */
const KEY_STEPS_PER_METRE = 16;

const STREAM_VARIANT = 0;
const STREAM_TURN = 1;

/**
 * Where a trunk stands beside a pavement `width` wide, kerb included: how far
 * out from the kerb's face, and whether that is past the pavement's back, in
 * the verge. @see the header's "Where along one"
 */
export function streetTreeStand(width: number): {
  readonly fromKerb: number;
  readonly inVerge: boolean;
} {
  const inside = width - STREET_TREE_BACK_METRES;
  return inside >= STREET_TREE_ROAD_METRES
    ? { fromKerb: inside, inVerge: false }
    : { fromKerb: width + STREET_TREE_BACK_METRES, inVerge: true };
}

/** What a street's trees are placed against: its own road, and the ground beside it. */
interface Ground {
  readonly profile: RouteProfile;
  readonly origin: CorridorOrigin;
  readonly seed: number;
  readonly land: LandClassMask;
}

/** Each street's trees, built on first ask. Keyed by the street object, which `streetsAt` keeps. */
const planted = new WeakMap<VillageStreet, readonly ScatterItem[]>();

/** The odometer reading each street tree was planted at. */
const plantedAt = new WeakMap<ScatterItem, number>();

/**
 * Where along its road a street tree of {@link streetTreesAt}'s stands, on the
 * odometer its street was laid on — #4833; `undefined` for any other item.
 */
export function streetTreeAlong(tree: ScatterItem): number | undefined {
  return plantedAt.get(tree);
}

/** The trees {@link treesOf} stood on a pavement's top rather than in a verge. */
const onPavements = new WeakSet<ScatterItem>();

/**
 * Whether `item` is a street tree this placer stood on a pavement's top — a
 * city's — rather than on the ground of a verge, so a frame that stands its
 * scenery on the drawn ground must leave its height as it is.
 * @see the header's "Where along one"
 */
export function standsOnPavement(item: ScatterItem): boolean {
  return onPavements.has(item);
}

/**
 * Every street tree of `streets`, each street's in its runs' order —
 * `streets` all laid along `profile`, with the ride's scatter `seed` and
 * land-class mask, which a verge tree's ground reads.
 * @see the header
 */
export function streetTreesAt(
  streets: readonly VillageStreet[],
  profile: RouteProfile,
  origin: CorridorOrigin,
  seed: number,
  land: LandClassMask,
): readonly ScatterItem[] {
  const found: ScatterItem[] = [];
  const ground: Ground = { profile, origin, seed, land };
  for (const street of streets) {
    let trees = planted.get(street);
    if (trees === undefined) {
      trees = treesOf(street, ground);
      planted.set(street, trees);
    }
    for (const tree of trees) found.push(tree);
  }
  return found;
}

/** One street's trees. */
function treesOf(street: VillageStreet, ground: Ground): readonly ScatterItem[] {
  const trees: ScatterItem[] = [];
  street.walks.forEach((walk, run) => {
    const stand = streetTreeStand(street.walkWidths[run] ?? 0);
    // From the walk, out to the trunk: the walk is this far out from the kerb's face.
    const out = stand.fromKerb - WALK_FROM_KERB_METRES;
    const points = walk.length / 3;
    // The odometer at each of the walk's points: the lamp posts' measure.
    const alongs = street.walkAlongs[run];
    if (alongs === undefined || alongs.length !== points || points < 2 || out <= 0) return;
    const start = alongs[0] as number;
    const end = alongs[points - 1] as number;
    let at = 1;
    for (
      let along = start + STREET_TREE_SPACING_METRES;
      along <= end - STREET_TREE_SPACING_METRES + 1e-9;
      along += STREET_TREE_SPACING_METRES
    ) {
      // The two points either side of `along`, as `streets.ts` §`furnish` finds a lamp post's.
      while (at + 1 < points && (alongs[at] as number) < along) at += 1;
      const a = alongs[at - 1] as number;
      const b = alongs[at] as number;
      const t = b === a ? 0 : Math.min(1, Math.max(0, (along - a) / (b - a)));
      const tree = treeAt(walk, at, t, out, stand.inVerge, ground);
      if (tree !== undefined && clearOfFurniture(street, tree) && clearOfDoorPaths(street, tree)) {
        trees.push(tree);
        plantedAt.set(tree, along);
        if (!stand.inVerge) onPavements.add(tree);
      }
    }
  });
  return trees;
}

/**
 * The tree a share `t` of the way from the walk's point `at − 1` to `at`,
 * `out` metres further from the road, or none where it would stand too near
 * the carriageway. One `inVerge` stands on the ground there, not on the
 * pavement's top.
 */
function treeAt(
  walk: Float32Array,
  at: number,
  t: number,
  out: number,
  inVerge: boolean,
  { profile, origin, seed, land }: Ground,
): ScatterItem | undefined {
  const ax = walk[at * 3 - 3] as number;
  const az = walk[at * 3 - 1] as number;
  const bx = walk[at * 3] as number;
  const bz = walk[at * 3 + 2] as number;
  const x = ax + (bx - ax) * t;
  const z = az + (bz - az) * t;
  const top =
    (walk[at * 3 - 2] as number) +
    ((walk[at * 3 + 1] as number) - (walk[at * 3 - 2] as number)) * t;
  const along = Math.hypot(bx - ax, bz - az) || 1;
  // Square to the walk: whichever way is further from the road is out.
  let nx = (bz - az) / along;
  let nz = -(bx - ax) / along;
  const reach = KERB_LATERAL_METRES + 2 * out + STREET_TREE_ROAD_METRES + 1;
  if (
    distanceToDrawnRoad(profile, origin, x + nx, z + nz, reach) <
    distanceToDrawnRoad(profile, origin, x - nx, z - nz, reach)
  ) {
    nx = -nx;
    nz = -nz;
  }
  const tx = x + nx * out;
  const tz = z + nz * out;
  // ⚠️ Measured from the centreline: the carriageway's edge is half a road out.
  const clear = KERB_LATERAL_METRES + STREET_TREE_ROAD_METRES;
  if (distanceToDrawnRoad(profile, origin, tx, tz, clear) < clear) return undefined;
  let y = top;
  if (inVerge) {
    const near = nearestOnDrawnRoad(profile, origin, tx, tz, reach);
    if (near === undefined) return undefined;
    y = terrainHeightAt(profile, origin, seed, near.along, near.lateral, land);
  }
  return plantedTree(tx, y, tz, STREET_TREE_SCALE, 'street', STREET_TREE_SEED);
}

/**
 * A planted broadleaf standing at `(x, y, z)` in `setting`, at `scale` — a
 * street tree, and since the owner's ruling of 2026-12-02 a town's verge and
 * garden trees (`town-trees.ts`). Its variant and turn are hashed from where
 * it stands under `hashSeed`, so it is the same tree on every frame and lap.
 * Since #4385 a garden's shrub too, `kind` `shrub` (`town-trees.ts`,
 * `lot-gardens.ts`): planted, placed and hashed alike.
 */
export function plantedTree(
  x: number,
  y: number,
  z: number,
  scale: number,
  setting: 'street' | 'garden',
  hashSeed: number,
  kind: 'tree-broadleaf' | 'shrub' = 'tree-broadleaf',
): ScatterItem {
  const key = mixInto(
    mixInto(hashSeed, Math.round(x * KEY_STEPS_PER_METRE)),
    Math.round(z * KEY_STEPS_PER_METRE),
  );
  return {
    kind,
    x,
    y,
    z,
    rotation: uniformFrom(key, STREAM_TURN) * Math.PI * 2,
    scale,
    variant: Math.floor(uniformFrom(key, STREAM_VARIANT) * SCATTER_VARIANT_SLOTS),
    // ⚠️ The fields in `scatter.ts`' natural item's order, `setting` last, so
    // a planted tree is the same shape of object as any natural item to the
    // engine: a per-frame loop over the scatter that met one shape more read
    // its numbers boxed, allocating every frame (`mapped-blobs.test.ts`).
    // `exposure` (#3321) follows it, unset: a planted tree is not wind-cut.
    // And `carried` (#4833), as unset here as on most of the natural ones.
    setting,
    exposure: undefined,
    carried: undefined,
  };
}

/** Whether `tree` stands {@link STREET_TREE_FURNITURE_METRES} or more from every piece of `street`'s furniture. */
function clearOfFurniture(street: VillageStreet, tree: ScatterItem): boolean {
  return street.furniture.every(
    (piece) => Math.hypot(piece.x - tree.x, piece.z - tree.z) >= STREET_TREE_FURNITURE_METRES,
  );
}

/** Whether `tree` stands {@link STREET_TREE_DOOR_PATH_METRES} or more from the middle of each of `street`'s door paths. */
function clearOfDoorPaths(street: VillageStreet, tree: ScatterItem): boolean {
  for (const { walk } of street.doorPaths) {
    const points = walk.length / 3;
    for (let at = 0; at < points; at += 1) {
      const from = Math.max(0, at - 1) * 3;
      const gap = toSegment(
        tree.x,
        tree.z,
        walk[from] as number,
        walk[from + 2] as number,
        walk[at * 3] as number,
        walk[at * 3 + 2] as number,
      );
      if (gap < STREET_TREE_DOOR_PATH_METRES) return false;
    }
  }
  return true;
}

/** How far `(x, z)` is from the segment `(ax, az)`–`(bx, bz)`, in plan. */
function toSegment(x: number, z: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax;
  const dz = bz - az;
  const span = dx * dx + dz * dz;
  const t = span === 0 ? 0 : Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / span));
  return Math.hypot(x - (ax + dx * t), z - (az + dz * t));
}
