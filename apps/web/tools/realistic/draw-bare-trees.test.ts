// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The broadleaves' distant picture with their leaves down — #4860
 * (`draw-bare-trees.ts`): the pixels are what the committed trees and twigs
 * draw today, and they are a bare tree's.
 */

import { beforeAll, describe, expect, it } from 'vitest';

import { BARE_ATLAS, BARE_SPECIES, type BareSpecies } from '../../src/game/bare-trees';
import { rgbaDigest, type Rgba } from '../brand/game-wordmark';

import { BARE_ROW_DIGESTS, bareTreesDigest, drawBareRow } from './draw-bare-trees';
import { loadEzTree, type EzTreeModule } from './ez-tree';

let generator: EzTreeModule;

beforeAll(async () => {
  generator = await loadEzTree();
});

const drawn = new Map<BareSpecies, Rgba>();
function rowOf(id: BareSpecies): Rgba {
  const row = drawn.get(id) ?? drawBareRow(generator, id);
  drawn.set(id, row);
  return row;
}

/** How much of a cell is covered between two heights, 0 its top and 1 its foot, as a mean share. */
function covered({ width, pixels }: Rgba, view: number, from: number, to: number): number {
  const side = BARE_ATLAS.cellPixels;
  let [sum, count] = [0, 0];
  for (let row = Math.floor(from * side); row < Math.floor(to * side); row += 1) {
    for (let column = 0; column < side; column += 1) {
      sum += (pixels[(row * width + view * side + column) * 4 + 3] as number) / 255;
      count += 1;
    }
  }
  return sum / count;
}

describe.each(BARE_SPECIES)('the bare %s’s distant picture — #4860', (id) => {
  it('is drawn today as its committed digest says', () => {
    expect(rgbaDigest(rowOf(id))).toBe(BARE_ROW_DIGESTS[id]);
  });

  it('is a crown seen through, over a trunk that is not', () => {
    const row = rowOf(id);
    const side = BARE_ATLAS.cellPixels;
    for (let view = 0; view < BARE_ATLAS.views; view += 1) {
      const crown = covered(row, view, 0.15, 0.5);
      expect(crown).toBeGreaterThan(0.05);
      // A leafy crown of the same tree fills far more of its cell than this.
      expect(crown).toBeLessThan(0.6);
      // The lowest thing in the cell is solid wood.
      const strongest = (line: number): number => {
        const start = (line * row.width + view * side) * 4;
        return Math.max(
          ...row.pixels.subarray(start, start + side * 4).filter((_, at) => at % 4 === 3),
        );
      };
      let foot = side - 1;
      while (strongest(foot) < 128) foot -= 1;
      const trunk = strongest(foot - 3);
      expect(foot).toBeGreaterThan(side * 0.7);
      expect(trunk).toBe(255);
    }
  });
});

it('records the rows in their own order', () => {
  const rows = BARE_SPECIES.map((id) => BARE_ROW_DIGESTS[id]);
  expect(bareTreesDigest()).toBe(bareTreesDigest(rows));
  expect(bareTreesDigest(rows.toReversed())).not.toBe(bareTreesDigest());
});
