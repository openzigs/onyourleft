// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The shapes of field life — #3286 (`field-life.ts`): since #4387 a cow and a
 * sheep MODELLED by the asset pipeline from numbers committed in its script,
 * each held still in two poses at two levels of detail, and a round bale.
 * From the owner's ruling of 2026-11-28 on pull request #3384 until #4387 they
 * were the cow and the sheep of Quaternius's CC0 Farm Animal Pack (ADR 0099
 * D-1), cut to 560 triangles; on 2026-12-14 the owner judged those
 * unrealistic — cows like folded paper on spike legs, far sheep like grey
 * rocks — and asked for real animals: a body, a head, ears and legs, a
 * Holstein's black and white, a sheep's fleece with a dark face and legs.
 *
 * `tools/realistic/blender/process_field_life.py` makes every shape into ONE
 * GLB, `realistic-assets.ts` §`REALISTIC_FIELD_LIFE`, a node a shape named by
 * {@link fieldLifeNodeName}, each one primitive of positions, normals and a
 * colour a corner, and no material, texture coordinate or picture. Each
 * animal is lofted part by part (body, neck, head, legs, and near: ears, tail
 * and udder) and shaded smooth. The view reads them once when the realistic
 * world loads (`three-renderer.ts` §`fieldLifeShapesOf`) and bakes the
 * frame's pieces into one mesh (§`FieldLifeBelt`).
 *
 * An animal faces `+z` in its own frame, standing on `y = 0`, and each shape
 * is still: a pose moves its neck and its head, never a leg in a stride.
 * Since #4388 the view moves a near animal by its parts
 * (`field-life-motion.ts`): the near, head-up shapes carry which part each
 * corner is (the fourth channel of its colour) and where the parts turn
 * (the node's `extras.rig`). No shape's corners, normals or colours moved for
 * it.
 *
 * | Shape | Near | Far |
 * |---|--:|--:|
 * | A cow, a coat of {@link FIELD_LIFE_COATS}, grazing or head up | at most 1 200 triangles | at most 150 |
 * | A sheep, grazing or head up | at most 1 200 | at most 150 |
 * | A round bale | at most 60, the same at both |
 *
 * `realistic-budget.ts` §`REALISTIC_TRIANGLES`' `animal`, `animal-far` and
 * `bale` are the ceilings these are held to, off the committed bytes.
 *
 * ⚠️ **No pack has a round bale.** None of the CC0 sources ADR 0099 admits
 * that were read on 2026-11-28 publishes one (`tools/realistic/sources.ts`
 * §`FIELD_LIFE_MODELLED_ON` lists them), so the bale is made by the pipeline
 * script, and so it is this repository's own work, as the animals are.
 */

import type { FieldAnimalRig } from './field-life-motion';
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
  /**
   * Where its parts turn — #4388 (`field-life-motion.ts`): on the near,
   * head-up animals only, and with it {@link part}.
   */
  readonly rig?: FieldAnimalRig;
  /** Each corner's part, a number of `field-life-motion.ts` §`FIELD_ANIMAL_PARTS`. */
  readonly part?: Uint8Array;
}

/** Every shape, by its node's name. @see fieldLifeNodeName */
export type FieldLifeShapes = ReadonlyMap<string, FieldLifeShape>;

/**
 * The coats each animal wears, the order a herd's hash picks one in
 * (`field-life.ts` §`fieldLifeLook`): a cow is black and white or brown, a
 * sheep its fleece. A herd wears one coat. Each is a set of colours for the
 * regions of the modelled animal, `process_field_life.py` §`COATS`.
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
 * @unwired the asset pipeline's (`tools/realistic/sources.ts`), which scales the modelled animals to it; the view draws the made shapes
 */
export const FIELD_LIFE_LENGTH_METRES: Readonly<Record<'cow' | 'sheep', number>> = {
  cow: 2.4,
  sheep: 1.3,
};

/**
 * The most triangles each shape may be: `animal` (1 200), `animal-far` (150)
 * and `bale` (60). The modelling script stops rather than cut a shape over
 * it: nothing is decimated, so a shape's count is its model's own.
 *
 * @unwired the asset pipeline's (`tools/realistic/sources.ts`), which holds the modelled animals to it; `realistic-budget.test.ts` holds the made file
 */
export const FIELD_LIFE_SHAPE_TRIANGLES = { near: 1200, far: 150, bale: 60 } as const;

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
  // An animal is never lying since #3384's shapes (`field-life.ts`); one
  // that said so would be drawn with its head up.
  const pose = piece.pose === 'lying' ? 'head-up' : piece.pose;
  return fieldLifeNodeName(piece.kind, coat, pose, piece.level);
}
