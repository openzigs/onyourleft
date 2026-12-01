// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Street trees along a town's pavement — #3319, under epic #3249.
 *
 * ## What was missing
 *
 * `scatter.ts` grows nothing on mapped built-up land (#1546), so a town's
 * only trees were its parks' and gardens'. A pavement tree needs a placer of
 * its own, and this is it: it reads the pavements `streets.ts` §`streetsAt`
 * has already laid, and nothing else.
 *
 * ## Which pavements
 *
 * **A city centre's** (#1637's street pieces, {@link VillageStreet.wrappedSite}
 * below nought): the one pavement laid on mapped built-up land. A procedural
 * village's pavement has none yet. Planting there would put a new tree
 * species (`grown_lime`) into the browser gate's village hold, whose draw
 * calls are held exactly (`realistic-budget.ts`
 * §`REALISTIC_VILLAGE_DRAW_CALLS`, `DELIVERY_VILLAGE_DRAW_CALLS`). It is left
 * for a ruling on those figures.
 *
 * ## Where along one
 *
 * Along each unbroken run of pavement ({@link VillageStreet.walks}), every
 * {@link STREET_TREE_SPACING_METRES} from the run's start: half-way between
 * two of a city's lamp posts, which stand half a spacing in from a run's ends
 * and a spacing apart (`streets.ts` §`furnish`). A tree stands only where a
 * lamp post stands either side of it, so none is nearer either end of a run
 * than a spacing. A run ends at a side road's mouth, so no tree stands in
 * one.
 *
 * Its trunk is {@link STREET_TREE_BACK_METRES} in from the pavement's back
 * edge, among the lamp posts and the benches, and clear of the line a person
 * walks ({@link WALK_FROM_KERB_METRES} out from the kerb). A tree is not planted:
 *
 * - within {@link STREET_TREE_FURNITURE_METRES} of any piece of the street's
 *   furniture, which is where a city's bench and its bin stand;
 * - within {@link STREET_TREE_ROAD_METRES} of ANY stretch of the drawn
 *   carriageway (`road-grid.ts` §`distanceToDrawnRoad`), which a hairpin's
 *   other leg can bring near.
 *
 * `scene.ts` then clears each tree as it clears the natural scenery: off every
 * side road's mouth, every mapped building and its driveway, each by the
 * tree's own drawn reach (`scene.ts` §`sideRoadNaturalMargin`), and off every
 * structure and billboard.
 *
 * ## What it is
 *
 * A `tree-broadleaf` in the `street` setting (`scenery-plan.ts`
 * §`SCENERY_PLAN`): the lime, the avenue tree, and a hornbeam among them, at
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

import { distanceToDrawnRoad } from './road-grid';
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

/** How far in from the pavement's back edge a trunk stands, in metres: **1**. */
export const STREET_TREE_BACK_METRES = 1;

/** How near any piece of street furniture a trunk may stand, in metres: **3**. */
export const STREET_TREE_FURNITURE_METRES = 3;

/**
 * How near the drawn carriageway's edge a trunk may stand, in metres: **2** —
 * a city's pavement puts its trees 2.5 m from the kerb, so only another
 * stretch of road can bring one nearer.
 */
export const STREET_TREE_ROAD_METRES = 2;

/** A street tree's scale, of its kind's fitted size: **0.8**. Planted young, and kept in bounds. */
export const STREET_TREE_SCALE = 0.8;

/** The seed of this file's hashes, its own as `scenery-plan.ts`' are. */
const STREET_TREE_SEED = 0x3319_57ee;

/** Where a tree stands, to a sixteenth of a metre: `scenery-plan.ts`' key. */
const KEY_STEPS_PER_METRE = 16;

const STREAM_VARIANT = 0;
const STREAM_TURN = 1;

/** Whether a street is planted. @see the header's "Which pavements" */
function plantedStreet(street: VillageStreet): boolean {
  return street.wrappedSite < 0;
}

/** Each street's trees, built on first ask. Keyed by the street object, which `streetsAt` keeps. */
const planted = new WeakMap<VillageStreet, readonly ScatterItem[]>();

/**
 * Every street tree of `streets`, each street's in its runs' order.
 * @see the header
 */
export function streetTreesAt(
  streets: readonly VillageStreet[],
  profile: RouteProfile,
  origin: CorridorOrigin,
): readonly ScatterItem[] {
  const found: ScatterItem[] = [];
  for (const street of streets) {
    let trees = planted.get(street);
    if (trees === undefined) {
      trees = plantedStreet(street) ? treesOf(street, profile, origin) : [];
      planted.set(street, trees);
    }
    for (const tree of trees) found.push(tree);
  }
  return found;
}

/** One street's trees. */
function treesOf(
  street: VillageStreet,
  profile: RouteProfile,
  origin: CorridorOrigin,
): readonly ScatterItem[] {
  const trees: ScatterItem[] = [];
  street.walks.forEach((walk, run) => {
    const width = street.walkWidths[run] ?? 0;
    // From the walk, out to the trunk: the walk is this far out from the kerb's face.
    const out = width - STREET_TREE_BACK_METRES - WALK_FROM_KERB_METRES;
    const points = walk.length / 3;
    if (points < 2 || out <= 0) return;
    let walked = 0;
    let next = STREET_TREE_SPACING_METRES;
    let length = 0;
    for (let at = 1; at < points; at += 1) length += stepOf(walk, at);
    for (let at = 1; at < points; at += 1) {
      const step = stepOf(walk, at);
      while (next <= walked + step && next <= length - STREET_TREE_SPACING_METRES + 1e-9) {
        const tree = treeAt(
          walk,
          at,
          step === 0 ? 0 : (next - walked) / step,
          out,
          profile,
          origin,
        );
        if (tree !== undefined && clearOfFurniture(street, tree)) trees.push(tree);
        next += STREET_TREE_SPACING_METRES;
      }
      walked += step;
    }
  });
  return trees;
}

/** How far the walk's point `at` is from the one before it, in plan. */
function stepOf(walk: Float32Array, at: number): number {
  return Math.hypot(
    (walk[at * 3] as number) - (walk[at * 3 - 3] as number),
    (walk[at * 3 + 2] as number) - (walk[at * 3 - 1] as number),
  );
}

/**
 * The tree a share `t` of the way from the walk's point `at − 1` to `at`,
 * `out` metres further from the road, or none where it would stand too near
 * the carriageway.
 */
function treeAt(
  walk: Float32Array,
  at: number,
  t: number,
  out: number,
  profile: RouteProfile,
  origin: CorridorOrigin,
): ScatterItem | undefined {
  const ax = walk[at * 3 - 3] as number;
  const az = walk[at * 3 - 1] as number;
  const bx = walk[at * 3] as number;
  const bz = walk[at * 3 + 2] as number;
  const x = ax + (bx - ax) * t;
  const z = az + (bz - az) * t;
  const y =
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
  const key = mixInto(
    mixInto(STREET_TREE_SEED, Math.round(tx * KEY_STEPS_PER_METRE)),
    Math.round(tz * KEY_STEPS_PER_METRE),
  );
  return {
    kind: 'tree-broadleaf',
    x: tx,
    y,
    z: tz,
    rotation: uniformFrom(key, STREAM_TURN) * Math.PI * 2,
    scale: STREET_TREE_SCALE,
    variant: Math.floor(uniformFrom(key, STREAM_VARIANT) * SCATTER_VARIANT_SLOTS),
    setting: 'street',
  };
}

/** Whether `tree` stands {@link STREET_TREE_FURNITURE_METRES} or more from every piece of `street`'s furniture. */
function clearOfFurniture(street: VillageStreet, tree: ScatterItem): boolean {
  return street.furniture.every(
    (piece) => Math.hypot(piece.x - tree.x, piece.z - tree.z) >= STREET_TREE_FURNITURE_METRES,
  );
}
