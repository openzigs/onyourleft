// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The maps the trees and bushes grown in code wear, as a layout — #3322.
 * Split from `grown-trees.ts` so that `tools/realistic/draw-grown-maps.ts`,
 * which draws the maps to this layout under plain Node, imports these numbers
 * and nothing of the world's.
 *
 * ## What there is
 *
 * - **One leaf atlas**, colour with its cut-out and a normal map: four cells
 *   by two, rows from the top, a species' sprig in each of six
 *   ({@link GROWN_LEAF_CELLS}). A grown leaf card reads the whole of its
 *   picture, foot at the card's root (`grown-trees.ts` §`levelOf`), so a
 *   species reads its cell through {@link leafCellTransform}.
 * - **A bark of its own for each grown TREE**, colour and normal, each a
 *   tile that repeats round a stem and along it ({@link GROWN_BARK_NAMES}).
 *   The two bushes keep their host's bark: a bush's stem is 5 cm thick and
 *   stands behind its leaves.
 *
 * {@link GROWN_WEAR} says which a species wears. Its far band is still its
 * host's impostor (`grown-trees.ts` §"Three levels, kept"), so each sprig is
 * drawn in its host's greens.
 *
 * Pure, imports nothing.
 */

/** The sprigs the leaf atlas holds, one a grown species. */
export const GROWN_LEAF_NAMES = [
  'lime',
  'field-maple',
  'poplar',
  'spruce',
  'thorn',
  'laurel',
] as const;

export type GrownLeaf = (typeof GROWN_LEAF_NAMES)[number];

/**
 * The leaf atlas: **four cells by two**, each **256** texels square in the
 * colour map (1024 × 512) and **128** in the normal map (512 × 256) — the
 * sizes a committed generated tree's own leaf card and its normal map have.
 * Two cells are empty.
 */
export const GROWN_LEAF_ATLAS = {
  columns: 4,
  rows: 2,
  cellPixels: 256,
  normalCellPixels: 128,
} as const;

/** Where each sprig's cell is: its column and its row, rows from the top. */
export const GROWN_LEAF_CELLS: Readonly<
  Record<GrownLeaf, { readonly column: number; readonly row: number }>
> = {
  lime: { column: 0, row: 0 },
  'field-maple': { column: 1, row: 0 },
  poplar: { column: 2, row: 0 },
  spruce: { column: 3, row: 0 },
  thorn: { column: 0, row: 1 },
  laurel: { column: 1, row: 1 },
};

/** The barks drawn: one a grown tree. */
export const GROWN_BARK_NAMES = ['lime', 'field-maple', 'poplar', 'spruce'] as const;

export type GrownBark = (typeof GROWN_BARK_NAMES)[number];

/**
 * A bark tile's side, in texels: **256**, colour and normal alike.
 *
 * @test-facing the product repeats a bark whatever its size; the pipeline's
 * `tools/realistic/draw-grown-maps.ts` draws to this, and
 * `provenance.test.ts` and `realistic-textures.test.ts` hold the committed
 * files and the loaded textures to it
 */
export const GROWN_BARK_PIXELS = 256;

/** What one grown species wears of its own. No `bark` is its host's bark. */
export interface GrownWear {
  readonly leaf: GrownLeaf;
  readonly bark?: GrownBark;
}

/** Each grown species' own maps, by its id in `grown-trees.ts` §`GROWN_SPECIES`. */
export const GROWN_WEAR: Readonly<Record<string, GrownWear>> = {
  grown_lime: { leaf: 'lime', bark: 'lime' },
  grown_field_maple: { leaf: 'field-maple', bark: 'field-maple' },
  grown_poplar: { leaf: 'poplar', bark: 'poplar' },
  grown_spruce: { leaf: 'spruce', bark: 'spruce' },
  grown_thorn: { leaf: 'thorn' },
  grown_laurel: { leaf: 'laurel' },
};

/**
 * How a card's `(u, v)` in 0 to 1 reads one sprig's cell: `offset + uv ×
 * repeat`, with `v` from the atlas's TOP row — a KTX2 is never flipped on
 * load, and the atlas is drawn top row first.
 */
export function leafCellTransform(leaf: GrownLeaf): {
  readonly offset: readonly [number, number];
  readonly repeat: readonly [number, number];
} {
  const cell = GROWN_LEAF_CELLS[leaf];
  return {
    offset: [cell.column / GROWN_LEAF_ATLAS.columns, cell.row / GROWN_LEAF_ATLAS.rows],
    repeat: [1 / GROWN_LEAF_ATLAS.columns, 1 / GROWN_LEAF_ATLAS.rows],
  };
}
