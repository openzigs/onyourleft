// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The shapes of field life — #3286 (`field-life.ts`), since the owner's ruling
 * of 2026-11-28 on pull request #3384 the cow and the sheep of Quaternius's
 * CC0 **Farm Animal Pack** (ADR 0099 D-1), each held still in two poses at two
 * levels of detail, and a round bale. They replace the boxes this module built
 * in code until then, which the owner judged blocky.
 *
 * `tools/realistic/blender/process_field_life.py` makes every shape into ONE
 * GLB, `realistic-assets.ts` §`REALISTIC_FIELD_LIFE`, a node a shape named by
 * {@link fieldLifeNodeName}, each one primitive of positions, normals and a
 * colour a corner, and no material, texture coordinate or picture. The view
 * reads them once when the realistic world loads (`three-renderer.ts`
 * §`fieldLifeShapesOf`) and bakes the frame's pieces into one mesh
 * (§`FieldLifeBelt`).
 *
 * An animal faces `+z` in its own frame, standing on `y = 0`, and is still: a
 * pose moves its neck and its head, never a leg in a stride.
 *
 * | Shape | Near | Far |
 * |---|--:|--:|
 * | A cow, a coat of {@link FIELD_LIFE_COATS}, grazing or head up | at most 560 triangles | at most 56 |
 * | A sheep, grazing or head up | at most 560 | at most 56 |
 * | A round bale | at most 60, the same at both |
 *
 * `realistic-budget.ts` §`REALISTIC_TRIANGLES`' `animal`, `animal-far` and
 * `bale` are the ceilings these are held to, off the committed bytes.
 *
 * ⚠️ **No pack has a round bale.** None of the CC0 sources ADR 0099 admits
 * that were read on 2026-11-28 publishes one (`tools/realistic/sources.ts`
 * §`FIELD_LIFE_SOURCE` lists them), so the bale is made by the pipeline
 * script, and so it is this repository's own work.
 */

import {
  fieldLifeLook,
  type FieldLife,
  type FieldLifeKind,
  type FieldLifeLevel,
  type FieldLifePose,
} from './field-life';

/** One shape, in its own frame: its triangles, unindexed, each corner with its own linear colour. */
export interface FieldLifeShape {
  readonly position: Float32Array;
  readonly normal: Float32Array;
  /** Each corner's colour, linear RGB, three floats a corner. */
  readonly colour: Float32Array;
  readonly triangles: number;
}

/** Every shape, by its node's name. @see fieldLifeNodeName */
export type FieldLifeShapes = ReadonlyMap<string, FieldLifeShape>;

/**
 * The coats each animal wears, the order a herd's hash picks one in
 * (`field-life.ts` §`fieldLifeLook`): a cow is black and white or brown, a
 * sheep its fleece. A herd wears one coat. Each is a set of colours for the
 * pack's materials, `process_field_life.py` §`COATS`.
 */
export const FIELD_LIFE_COATS: Readonly<Record<'cow' | 'sheep', readonly string[]>> = {
  cow: ['holstein', 'brown'],
  sheep: ['fleece'],
};

/** The poses an animal is held in: head down in the grass, or head up. */
export const FIELD_LIFE_ANIMAL_POSES: readonly Exclude<FieldLifePose, 'lying'>[] = [
  'grazing',
  'head-up',
];

/** The levels of detail, near first. */
export const FIELD_LIFE_LEVELS: readonly FieldLifeLevel[] = ['near', 'far'];

/**
 * A round bale's diameter and its width along its axis, metres: 1.5 m across, 1.2 m wide.
 *
 * @unwired the asset pipeline's (`tools/realistic/sources.ts`), which makes the bale to it; the view draws the made shape
 */
export const BALE_SIZE = { diameter: 1.5, width: 1.2 } as const;

/**
 * How long each animal is drawn, nose to rump, metres.
 *
 * @unwired the asset pipeline's (`tools/realistic/sources.ts`), which scales the pack's models to it; the view draws the made shapes
 */
export const FIELD_LIFE_LENGTH_METRES: Readonly<Record<'cow' | 'sheep', number>> = {
  cow: 2.4,
  sheep: 1.3,
};

/**
 * The most triangles each shape is cut to: inside `animal` (600), `animal-far` (60) and `bale` (60).
 *
 * @unwired the asset pipeline's (`tools/realistic/sources.ts`), which cuts the pack's models to it; `realistic-budget.test.ts` holds the made file
 */
export const FIELD_LIFE_SHAPE_TRIANGLES = { near: 560, far: 56, bale: 60 } as const;

/** The node a shape is named by in the GLB: `cow-holstein-grazing-near`, and `bale`. */
export function fieldLifeNodeName(
  kind: FieldLifeKind,
  coat: string,
  pose: FieldLifePose,
  level: FieldLifeLevel,
): string {
  return kind === 'bale' ? 'bale' : `${kind}-${coat}-${pose}-${level}`;
}

/** One shape the GLB carries: its node's name, and what it is. */
export interface FieldLifeNode {
  readonly name: string;
  readonly kind: FieldLifeKind;
  readonly coat: string;
  readonly pose: FieldLifePose;
  readonly level: FieldLifeLevel;
}

/** Every shape the GLB carries, in the order the pipeline makes them. */
export const FIELD_LIFE_NODES: readonly FieldLifeNode[] = [
  ...(['cow', 'sheep'] as const).flatMap((kind) =>
    FIELD_LIFE_COATS[kind].flatMap((coat) =>
      FIELD_LIFE_ANIMAL_POSES.flatMap((pose) =>
        FIELD_LIFE_LEVELS.map((level) => ({
          name: fieldLifeNodeName(kind, coat, pose, level),
          kind,
          coat,
          pose,
          level,
        })),
      ),
    ),
  ),
  { name: 'bale', kind: 'bale', coat: '-', pose: 'lying', level: 'near' },
];

/**
 * The node `piece` is drawn as: its kind's coat by its hash, its pose and its
 * level. A bale has one shape at both levels.
 */
export function fieldLifeNodeOf(
  piece: Pick<FieldLife, 'kind' | 'pose' | 'level' | 'look'>,
): string {
  if (piece.kind === 'bale') return 'bale';
  const coats = FIELD_LIFE_COATS[piece.kind];
  const coat = coats[fieldLifeLook(piece, coats.length)] as string;
  // An animal is never lying since the pack's shapes (`field-life.ts`); one
  // that said so would be drawn with its head up.
  const pose = piece.pose === 'lying' ? 'head-up' : piece.pose;
  return fieldLifeNodeName(piece.kind, coat, pose, piece.level);
}
