// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The layout of the maps the species grown in code wear — #3322
 * (`grown-maps.ts`), held to the pixels `tools/realistic/draw-grown-maps.ts`
 * draws: a cell read through {@link leafCellTransform} is the cell its sprig
 * was drawn in.
 */

import { describe, expect, it } from 'vitest';

import { drawGrownMap } from '../../tools/realistic/draw-grown-maps';

import {
  GROWN_BARK_NAMES,
  GROWN_LEAF_ATLAS,
  GROWN_LEAF_CELLS,
  GROWN_LEAF_NAMES,
  GROWN_WEAR,
  leafCellTransform,
} from './grown-maps';
import { GROWN_SPECIES, growTree, type GrownLevel } from './grown-trees';

const atlas = drawGrownMap('leaves', 'colour');

/** The atlas's alpha where a card's `(u, v)` lands, read as the GPU reads it: row 0 at v = 0. */
function alphaAt(uv: readonly [number, number]): number {
  const x = Math.min(atlas.width - 1, Math.floor(uv[0] * atlas.width));
  const y = Math.min(atlas.height - 1, Math.floor(uv[1] * atlas.height));
  return atlas.pixels[(y * atlas.width + x) * 4 + 3] as number;
}

describe('the grown species’ leaf atlas, as a card reads it — #3322', () => {
  it('is four cells by two of 256 texels, with a normal map at half that', () => {
    expect(GROWN_LEAF_ATLAS).toEqual({
      columns: 4,
      rows: 2,
      cellPixels: 256,
      normalCellPixels: 128,
    });
    expect(GROWN_LEAF_NAMES).toHaveLength(6);
    expect(Object.keys(GROWN_LEAF_CELLS).sort()).toEqual([...GROWN_LEAF_NAMES].sort());
  });

  it('reads a quarter of the width and half the height, rows from the top', () => {
    expect(leafCellTransform('lime')).toEqual({ offset: [0, 0], repeat: [0.25, 0.5] });
    expect(leafCellTransform('spruce')).toEqual({ offset: [0.75, 0], repeat: [0.25, 0.5] });
    expect(leafCellTransform('thorn')).toEqual({ offset: [0, 0.5], repeat: [0.25, 0.5] });
    expect(leafCellTransform('laurel')).toEqual({ offset: [0.25, 0.5], repeat: [0.25, 0.5] });
  });

  it.each(GROWN_LEAF_NAMES)(
    '%s: a card’s root, the foot of its picture, lands on the sprig’s twig',
    (leaf) => {
      // A card's root is (u, v) = (0.5, 1) (`grown-trees.ts` §`levelOf`). Read
      // a row from the bottom instead, or a column over, and it lands on
      // nothing: the thorn's foot would be an empty cell's.
      const { offset, repeat } = leafCellTransform(leaf);
      // The twig stands on the foot; a few texels up it has left the margin.
      const foot: [number, number] = [offset[0] + 0.5 * repeat[0], offset[1] + 0.95 * repeat[1]];
      const top: [number, number] = [offset[0] + 0.5 * repeat[0], offset[1] + 0.005 * repeat[1]];
      const twig = [-2, -1, 0, 1, 2].map((texel) =>
        alphaAt([foot[0] + texel / atlas.width, foot[1]]),
      );
      expect(Math.max(...twig)).toBeGreaterThanOrEqual(128);
      expect(alphaAt(top)).toBe(0);
    },
  );

  it('lands on nothing at the foot of a cell no species reads', () => {
    // The two empty cells are the bottom row's last two.
    for (const column of [2, 3]) {
      const twig = [-2, -1, 0, 1, 2].map((texel) =>
        alphaAt([column / 4 + 0.125 + texel / atlas.width, 0.5 + 0.95 * 0.5]),
      );
      expect(Math.max(...twig)).toBe(0);
    }
  });
});

describe('what each grown species wears — #3322', () => {
  it('is a sprig of its own for every species, and a bark of its own for every tree', () => {
    expect(Object.keys(GROWN_WEAR).sort()).toEqual(GROWN_SPECIES.map((each) => each.id).sort());
    const leaves = GROWN_SPECIES.map((species) => GROWN_WEAR[species.id]?.leaf);
    expect(new Set(leaves).size).toBe(GROWN_SPECIES.length);
    const barks = GROWN_SPECIES.filter((species) => species.kind !== 'shrub').map(
      (species) => GROWN_WEAR[species.id]?.bark,
    );
    expect([...barks].sort()).toEqual([...GROWN_BARK_NAMES].sort());
    for (const species of GROWN_SPECIES.filter((each) => each.kind === 'shrub')) {
      expect(GROWN_WEAR[species.id]?.bark, species.id).toBeUndefined();
    }
  });
});

/**
 * How much taller than wide a tile of bark is drawn on each face of a level's
 * wood, read off the mesh: metres a tile along the branch over metres a tile
 * round it. `[least, most]` over every face.
 */
function tileAspect(level: GrownLevel, uvs: Float32Array): [number, number] {
  const { positions, indices } = level.bark;
  const apart = (a: number, b: number): number =>
    Math.hypot(
      (positions[a * 3] as number) - (positions[b * 3] as number),
      (positions[a * 3 + 1] as number) - (positions[b * 3 + 1] as number),
      (positions[a * 3 + 2] as number) - (positions[b * 3 + 2] as number),
    );
  let [least, most] = [Infinity, 0];
  // Two triangles a face, as `levelOf` winds them: a, a + 1, b; a + 1, b + 1, b.
  for (let face = 0; face < indices.length; face += 6) {
    const [a0, a1, b0, b1] = [0, 1, 2, 4].map((at) => indices[face + at] as number) as [
      number,
      number,
      number,
      number,
    ];
    const round = (apart(a0, a1) + apart(b0, b1)) / 2;
    const along = (apart(a0, b0) + apart(a1, b1)) / 2;
    const tilesRound = (uvs[a1 * 2] as number) - (uvs[a0 * 2] as number);
    const tilesAlong = (uvs[b0 * 2 + 1] as number) - (uvs[a0 * 2 + 1] as number);
    const aspect = along / tilesAlong / (round / tilesRound);
    least = Math.min(least, aspect);
    most = Math.max(most, aspect);
  }
  return [least, most];
}

describe('a bark of its own is not stretched — #3322', () => {
  const trees = GROWN_SPECIES.filter((species) => GROWN_WEAR[species.id]?.bark !== undefined).map(
    (species) => ({ id: species.id, tree: growTree(species) }),
  );

  it('is every grown tree', () => {
    expect(trees).toHaveLength(4);
  });

  it.each(trees)('$id: a tile is as tall as it is wide, to a fifth, on every face', ({ tree }) => {
    for (const level of [tree.full, tree.middle]) {
      if (level === undefined) throw new Error('a tree has a middle level');
      expect(level.barkTiled).toHaveLength(level.bark.uvs.length);
      const [least, most] = tileAspect(level, level.barkTiled);
      expect(least).toBeGreaterThan(1 / 1.2);
      expect(most).toBeLessThan(1.2);
    }
  });

  it.each(trees)('$id: one tile a ring, as its host’s bark is read, is not', ({ tree }) => {
    // The control: the same measure on the coordinates a host's bark reads
    // finds the stretch the review of this change saw on the trunks.
    const [, most] = tileAspect(tree.full, tree.full.bark.uvs);
    expect(most).toBeGreaterThan(1.2);
  });
});
