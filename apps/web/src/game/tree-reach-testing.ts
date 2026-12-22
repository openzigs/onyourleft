// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **How far a tree's or a shrub's foliage reaches from its trunk below head
 * height**, read off the shapes themselves — #4631's "low branches do not
 * fill the ridden road or the pavement at head height".
 *
 * A kind's box (`near-field.ts` §`sceneryReach`) says how far ANY of it
 * reaches, which for a broadleaf is its crown's widest branch, well over a
 * rider's head. This reads every shape a kind is drawn as, in each world,
 * fitted as the renderer fits it (`near-field-testing.ts`, and
 * `grown-trees.ts` for the species grown in code), and keeps for each height
 * the furthest any corner at or below it stands from the trunk in plan. So
 * {@link reachBelow} at `walked-ground.ts` §`HEAD_HEIGHT_METRES` is how far out a rider or a
 * walker could meet a branch: a bush's whole width, a fir's skirt, and of a
 * broadleaf only what hangs under its crown.
 *
 * The realistic world's is the species the plan names for the item's slot
 * (`scenery-plan.ts` §`shapeNameFor`). ⚠️ The stylised world's is **the
 * widest of every shape of the kind**, not the one an item's variant wears:
 * which shape a slot is drawn as there turns on the rung (`quality.ts`
 * §`sceneryVariants`), as `near-field.test.ts` says of its own shapes. So
 * what the census counts in the stylised world is an upper bound.
 *
 * A **`-testing.ts`**: test support (`check-wiring.mjs` §`isTestSupport`).
 */

import { join } from 'node:path';

import { GROWN_SPECIES, growTree } from './grown-trees';
import type { DrawnWorld } from './near-field';
import { fittedRealistic, fittedStylised, modelTriangles } from './near-field-testing';
import { REALISTIC_VEGETATION } from './realistic-assets';
import type { SceneryKind } from './scatter';
import { SCENERY_MODELS, STYLISED_FOLD_MODELS } from './scenery-models';
import { shapeNameFor, type PlannedKind, type ScenerySetting } from './scenery-plan';
import { sceneryFitMetres } from './three-renderer';
import { HEAD_HEIGHT_METRES } from './walked-ground';

/** The step {@link reachBelow}'s heights are kept at, in metres. */
const STEP_METRES = 0.1;

/** The tallest height kept, in metres: over any shape's top. */
const TOP_METRES = 16;

// By `import.meta.dirname`, not a `URL`: under jsdom the global `URL` is the page's.
const STYLISED_MODELS = join(import.meta.dirname, 'models/');
const REALISTIC_MODELS = join(import.meta.dirname, '../../public/realistic/');

/** The furthest reach at or below each step of height, for one shape or one kind. */
const profiles = new Map<string, Float64Array>();

/** `corners` (`x, y, z` each) folded into `profile`: the furthest reach at each height's step. */
function fold(profile: Float64Array, corners: ArrayLike<number>, factor = 1): void {
  for (let at = 0; at + 2 < corners.length; at += 3) {
    const y = (corners[at + 1] as number) * factor;
    const reach = Math.hypot(corners[at] as number, corners[at + 2] as number) * factor;
    const step = Math.min(profile.length - 1, Math.max(0, Math.ceil(y / STEP_METRES)));
    if (reach > (profile[step] as number)) profile[step] = reach;
  }
}

/** A profile filled by `fill`, then made "at or BELOW each height": the running greatest. */
function profileUnder(key: string, fill: (profile: Float64Array) => void): Float64Array {
  const known = profiles.get(key);
  if (known !== undefined) return known;
  const profile = new Float64Array(Math.ceil(TOP_METRES / STEP_METRES) + 1);
  fill(profile);
  for (let step = 1; step < profile.length; step += 1) {
    if ((profile[step - 1] as number) > (profile[step] as number)) {
      profile[step] = profile[step - 1] as number;
    }
  }
  profiles.set(key, profile);
  return profile;
}

/** Every shape the stylised world draws a `kind` as, together: which one a slot wears turns on the rung. */
function stylisedProfile(kind: SceneryKind): Float64Array {
  return profileUnder(`stylised:${kind}`, (profile) => {
    const fit = sceneryFitMetres(kind);
    for (const model of [
      ...(SCENERY_MODELS[kind] ?? []),
      ...(STYLISED_FOLD_MODELS[kind] ?? []).flat(),
    ]) {
      fold(
        profile,
        fittedStylised(modelTriangles(`${STYLISED_MODELS}${model.name}.glb`).triangles, fit),
      );
    }
  });
}

/** The realistic shape `shape` of a `kind`: a committed file, or a species grown in code. */
function realisticProfile(kind: SceneryKind, shape: string): Float64Array {
  return profileUnder(`realistic:${kind}:${shape}`, (profile) => {
    const fit = sceneryFitMetres(kind);
    const models =
      (
        REALISTIC_VEGETATION as Readonly<
          Record<string, readonly { readonly name: string; readonly file: string }[]>
        >
      )[kind] ?? [];
    const model = models.find((each) => each.name === shape);
    if (model !== undefined) {
      const { triangles, extras } = modelTriangles(`${REALISTIC_MODELS}${model.file}`);
      fold(profile, fittedRealistic(triangles, extras, fit));
      return;
    }
    const species = GROWN_SPECIES.find((each) => each.id === shape);
    if (species === undefined) throw new Error(`no realistic shape is named ${shape}`);
    const grown = growTree(species);
    const factor = fit / Math.max(grown.heightMetres, grown.widthMetres);
    fold(profile, grown.full.bark.positions, factor);
    fold(profile, grown.full.leaves.positions, factor);
  });
}

function at(profile: Float64Array, height: number): number {
  const step = Math.min(profile.length - 1, Math.max(0, Math.floor(height / STEP_METRES + 1e-9)));
  return profile[step] as number;
}

/** What {@link lowReach} reads of a tree: what `scenery-plan.ts` §`drawnScale` and §`shapeNameFor` read. */
export interface ReachItem {
  readonly kind: string;
  readonly variant: number;
  readonly setting?: ScenerySetting;
}

/**
 * How far from its trunk, in plan, anything of `item` drawn in `world` at a
 * scale of 1 stands at or below `height` metres. The realistic world's is its
 * own species' (`scenery-plan.ts` §`shapeNameFor`); the stylised world's the
 * widest of its kind's shapes.
 */
export function reachBelow(item: ReachItem, world: DrawnWorld, height: number): number {
  const kind = item.kind as PlannedKind;
  return at(
    world === 'stylised'
      ? stylisedProfile(kind)
      : realisticProfile(kind, shapeNameFor(kind, item.setting, item.variant)),
    height,
  );
}

/**
 * How far from its trunk `item`, drawn `across` wide and `up` tall of its
 * fitted size, reaches at or below `walked-ground.ts` §`HEAD_HEIGHT_METRES`.
 */
export function lowReach(item: ReachItem, world: DrawnWorld, across: number, up: number): number {
  return across * reachBelow(item, world, HEAD_HEIGHT_METRES / (up > 0 ? up : 1));
}

/** What {@link lowBranchesOver} reads of a census's tree (`trees-on-surfaces-testing.ts` §`CensusTree`). */
interface LowTree {
  readonly item: ReachItem;
  readonly across: number;
  readonly up: number;
  readonly nearest: ReadonlyMap<string, number>;
}

/** How many trees reach over a surface below head height, and the furthest any does, metres. */
export interface LowBranches {
  readonly trees: number;
  readonly furthest: number;
}

/**
 * For each surface, the trees and shrubs of `census` — those `among` passes,
 * every one unless given — whose foliage at or below
 * `walked-ground.ts` §`HEAD_HEIGHT_METRES` reaches past the surface's edge in
 * `world`, and how far the furthest reaches.
 */
export function lowBranchesOver<Tree extends LowTree>(
  census: { readonly trees: ReadonlyMap<string, Tree> },
  world: DrawnWorld,
  among: (tree: Tree) => boolean = () => true,
): ReadonlyMap<string, LowBranches> {
  const found = new Map<string, { trees: number; furthest: number }>();
  for (const tree of census.trees.values()) {
    if (!among(tree)) continue;
    const reach = lowReach(tree.item, world, tree.across, tree.up);
    for (const [surface, distance] of tree.nearest) {
      const past = reach - distance;
      if (!(past > 0)) continue;
      const held = found.get(surface) ?? { trees: 0, furthest: 0 };
      held.trees += 1;
      if (past > held.furthest) held.furthest = past;
      found.set(surface, held);
    }
  }
  return found;
}
