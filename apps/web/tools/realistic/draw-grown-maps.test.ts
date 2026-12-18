// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The maps the species grown in code wear, drawn — #3322
 * (`draw-grown-maps.ts`): the same pixels every time, a sprig in each cell
 * `grown-maps.ts` names and nothing in the others, cut so that it survives
 * its mipmaps, and a bark that repeats without a seam.
 */

import { describe, expect, it } from 'vitest';

import {
  GROWN_BARK_NAMES,
  GROWN_BARK_PIXELS,
  GROWN_LEAF_ATLAS,
  GROWN_LEAF_CELLS,
  GROWN_LEAF_NAMES,
  GROWN_WEAR,
} from '../../src/game/grown-maps';
import { GROWN_SPECIES } from '../../src/game/grown-trees';

import {
  ALPHA_GAIN,
  SPRIG_MARGIN,
  drawGrownMap,
  grownMapDigest,
  type GrownPicture,
} from './draw-grown-maps';

const { columns, rows, cellPixels, normalCellPixels } = GROWN_LEAF_ATLAS;
const colour = drawGrownMap('leaves', 'colour');
const normal = drawGrownMap('leaves', 'normal');

/**
 * The average colour of each host tree's own leaf card over the texels its
 * cut keeps, in sRGB bytes — measured on 2026-12-18 from the committed files'
 * embedded `leaves` image (`ktx extract`, alpha of 128 or more). A host's
 * impostor is baked from this card. Measure again if a host's card is remade.
 */
const HOST_CARD_MEANS: Readonly<Record<string, readonly [number, number, number]>> = {
  generated_hornbeam_a: [88.3, 124.0, 39.5],
  generated_oak_a: [91.7, 129.0, 37.4],
  generated_hornbeam_c: [88.3, 124.0, 39.5],
  generated_fir_a: [72.6, 86.9, 42.7],
};

/** The renderer's cut: `three-renderer.ts` §`REALISTIC_ALPHA_CUTOFF`, as a byte. */
const CUT = 128;

/** One channel of a square cell of a picture, row by row. */
function channelOf(
  picture: GrownPicture,
  column: number,
  row: number,
  side: number,
  channel: number,
): number[] {
  const out: number[] = [];
  for (let y = row * side; y < (row + 1) * side; y += 1) {
    for (let x = column * side; x < (column + 1) * side; x += 1) {
      out.push(picture.pixels[(y * picture.width + x) * 4 + channel] as number);
    }
  }
  return out;
}

const alphaOf = (column: number, row: number): number[] =>
  channelOf(colour, column, row, cellPixels, 3);

/** A square of values averaged two by two, as a mipmap level is. */
function halved(values: readonly number[]): number[] {
  const side = Math.sqrt(values.length);
  const out: number[] = [];
  for (let y = 0; y < side; y += 2) {
    for (let x = 0; x < side; x += 2) {
      const at = (dx: number, dy: number): number => values[(y + dy) * side + x + dx] as number;
      out.push((at(0, 0) + at(1, 0) + at(0, 1) + at(1, 1)) / 4);
    }
  }
  return out;
}

const kept = (alpha: readonly number[]): number =>
  alpha.filter((each) => each >= CUT).length / alpha.length;

const SPRIGS = GROWN_LEAF_NAMES.map((leaf) => ({ leaf, ...GROWN_LEAF_CELLS[leaf] }));

describe('the grown species’ leaf atlas — #3322', () => {
  it('is 1024 by 512 in colour and half that in its normals', () => {
    expect([colour.width, colour.height]).toEqual([columns * cellPixels, rows * cellPixels]);
    expect([colour.width, colour.height]).toEqual([1024, 512]);
    expect([normal.width, normal.height]).toEqual([512, 256]);
    expect(colour.pixels.length).toBe(1024 * 512 * 4);
    expect(normal.pixels.length).toBe(512 * 256 * 4);
    // That the pixels are the same on every machine is `provenance.test.ts`':
    // it compares their digest with the one `ASSETS.toml` recorded.
    expect(grownMapDigest(colour)).not.toBe(grownMapDigest(normal));
  });

  it('gives every sprig a cell of its own', () => {
    const cells = SPRIGS.map((each) => `${String(each.column)},${String(each.row)}`);
    expect(new Set(cells).size).toBe(GROWN_LEAF_NAMES.length);
    for (const each of SPRIGS) {
      expect(each.column).toBeLessThan(columns);
      expect(each.row).toBeLessThan(rows);
    }
  });

  it.each(SPRIGS)(
    '$leaf: fills a quarter to a half of its cell, as a host’s leaf card does',
    (cell) => {
      // A committed generated tree's own card keeps 0.23 to 0.40 of its
      // texels. Thinner and a crown is see-through; fuller and a card is a board.
      const share = kept(alphaOf(cell.column, cell.row));
      expect(share).toBeGreaterThan(0.24);
      expect(share).toBeLessThan(0.5);
    },
  );

  it.each(SPRIGS)('$leaf: still covers what it covered three mipmaps down', (cell) => {
    // A 256 px cell is drawn 32 texels across on a card a few metres off. A
    // cut-out whose alpha is plain coverage thins there, and the canopy with
    // it: ALPHA_GAIN is what keeps this.
    const full = alphaOf(cell.column, cell.row);
    const far = halved(halved(halved(full)));
    expect(far).toHaveLength(32 * 32);
    expect(kept(far)).toBeGreaterThan(0.85 * kept(full));
    expect(ALPHA_GAIN).toBeGreaterThan(1);
  });

  it.each(SPRIGS)('$leaf: keeps its cell’s top and sides clear, and stands on its foot', (cell) => {
    const alpha = alphaOf(cell.column, cell.row);
    const margin = Math.floor(SPRIG_MARGIN * cellPixels);
    expect(margin).toBeGreaterThanOrEqual(4);
    let foot = 0;
    for (let y = 0; y < cellPixels; y += 1) {
      for (let x = 0; x < cellPixels; x += 1) {
        const value = alpha[y * cellPixels + x] as number;
        const edge = y < margin || x < margin || x >= cellPixels - margin;
        if (edge) expect(value, `${String(x)},${String(y)}`).toBe(0);
        // The card's root is the middle of the bottom edge: the twig starts there.
        if (y >= cellPixels - 8 && Math.abs(x - cellPixels / 2) <= 6 && value >= CUT) foot += 1;
      }
    }
    expect(foot).toBeGreaterThan(0);
  });

  it.each(SPRIGS)('$leaf: is green, and carries its colour past its edge', (cell) => {
    const [red, green, blue, alpha] = [0, 1, 2, 3].map((channel) =>
      channelOf(colour, cell.column, cell.row, cellPixels, channel),
    ) as [number[], number[], number[], number[]];
    let covered = 0;
    const sum = [0, 0, 0];
    alpha.forEach((value, at) => {
      // An empty texel that is black darkens every filtered edge it touches.
      if (value === 0) expect((red[at] as number) + (green[at] as number)).toBeGreaterThan(60);
      if (value < CUT) return;
      covered += 1;
      sum[0] = (sum[0] as number) + (red[at] as number);
      sum[1] = (sum[1] as number) + (green[at] as number);
      sum[2] = (sum[2] as number) + (blue[at] as number);
    });
    const mean = sum.map((each) => each / covered) as [number, number, number];
    expect(mean[1]).toBeGreaterThan(mean[0]);
    expect(mean[0]).toBeGreaterThan(mean[2]);
    expect(mean[1]).toBeGreaterThan(70);
    expect(mean[1]).toBeLessThan(140);
  });

  it.each(GROWN_SPECIES.filter((species) => species.kind !== 'shrub'))(
    '$id: its sprig’s average colour is its host’s leaf card’s, to three levels a channel',
    (species) => {
      // A grown tree's far band is its host's impostor, a picture of the
      // host's own leaf card in the same light. A sprig of another average
      // colour is a step in colour where the tree hands over to it.
      const host = HOST_CARD_MEANS[species.host];
      const leaf = GROWN_WEAR[species.id]?.leaf;
      if (host === undefined || leaf === undefined) throw new Error(`${species.id}: no host card`);
      const cell = GROWN_LEAF_CELLS[leaf];
      const channels = [0, 1, 2, 3].map((channel) =>
        channelOf(colour, cell.column, cell.row, cellPixels, channel),
      ) as [number[], number[], number[], number[]];
      const sum = [0, 0, 0];
      let covered = 0;
      channels[3].forEach((alpha, at) => {
        if (alpha < CUT) return;
        covered += 1;
        for (const channel of [0, 1, 2] as const) {
          sum[channel] = (sum[channel] as number) + (channels[channel][at] as number);
        }
      });
      for (const channel of [0, 1, 2] as const) {
        expect(
          Math.abs((sum[channel] as number) / covered - host[channel]),
          `${species.id} channel ${String(channel)}`,
        ).toBeLessThanOrEqual(3);
      }
    },
  );

  it('measures a host card for every grown tree', () => {
    const hosts = GROWN_SPECIES.filter((species) => species.kind !== 'shrub').map(
      (species) => species.host,
    );
    expect(hosts).toHaveLength(4);
    for (const host of hosts) expect(HOST_CARD_MEANS[host], host).toBeDefined();
  });

  it('draws nothing in the two cells no species reads', () => {
    const named = new Set(SPRIGS.map((each) => each.row * columns + each.column));
    let empty = 0;
    for (let row = 0; row < rows; row += 1) {
      for (let column = 0; column < columns; column += 1) {
        if (named.has(row * columns + column)) continue;
        empty += 1;
        expect(Math.max(...alphaOf(column, row))).toBe(0);
      }
    }
    expect(empty).toBe(2);
  });

  it('gives each sprig a different picture', () => {
    const digests = SPRIGS.map((cell) => alphaOf(cell.column, cell.row).join(','));
    expect(new Set(digests).size).toBe(SPRIGS.length);
  });
});

/** A normal map's texels as vectors: the shortest, the longest, the least outward, and how many lean. */
function normalsOf(picture: GrownPicture): {
  shortest: number;
  longest: number;
  leastOut: number;
  leaning: number;
  texels: number;
} {
  const out = { shortest: Infinity, longest: 0, leastOut: Infinity, leaning: 0, texels: 0 };
  for (let at = 0; at < picture.pixels.length; at += 4) {
    const x = ((picture.pixels[at] as number) / 255) * 2 - 1;
    const y = ((picture.pixels[at + 1] as number) / 255) * 2 - 1;
    const z = ((picture.pixels[at + 2] as number) / 255) * 2 - 1;
    const length = Math.sqrt(x * x + y * y + z * z);
    out.shortest = Math.min(out.shortest, length);
    out.longest = Math.max(out.longest, length);
    out.leastOut = Math.min(out.leastOut, z);
    if (z < 0.98) out.leaning += 1;
    out.texels += 1;
  }
  return out;
}

describe('the grown species’ normal maps — #3322', () => {
  it.each(['leaves', ...GROWN_BARK_NAMES] as const)(
    '%s: every texel is a unit normal that faces out',
    (subject) => {
      const normals = normalsOf(drawGrownMap(subject, 'normal'));
      expect(normals.shortest).toBeGreaterThan(0.98);
      expect(normals.longest).toBeLessThan(1.02);
      expect(normals.leastOut).toBeGreaterThan(0.3);
      // …and it is not flat: something is modelled.
      expect(normals.leaning).toBeGreaterThan(normals.texels / 50);
    },
  );

  it('is flat where the leaf atlas is empty, and shaped where a sprig is', () => {
    const cell = GROWN_LEAF_CELLS.lime;
    const flat = [0, 1, 2].map((channel) => normal.pixels[channel] as number);
    expect(flat).toEqual([128, 128, 255]);
    const red = channelOf(normal, cell.column, cell.row, normalCellPixels, 0);
    const green = channelOf(normal, cell.column, cell.row, normalCellPixels, 1);
    const leaning = red.filter(
      (each, at) => Math.abs(each - 128) > 8 || Math.abs((green[at] as number) - 128) > 8,
    );
    expect(leaning.length).toBeGreaterThan(red.length / 10);
  });
});

describe('the grown trees’ barks — #3322', () => {
  const barks = GROWN_BARK_NAMES.map((bark) => ({
    bark,
    colour: drawGrownMap(bark, 'colour'),
    normal: drawGrownMap(bark, 'normal'),
  }));

  it.each(barks)('$bark: is a 256 px square with no hole in it', ({ colour: picture }) => {
    expect([picture.width, picture.height]).toEqual([GROWN_BARK_PIXELS, GROWN_BARK_PIXELS]);
    expect(GROWN_BARK_PIXELS).toBe(256);
    expect(Math.min(...channelOf(picture, 0, 0, GROWN_BARK_PIXELS, 3))).toBe(255);
  });

  it.each(
    barks.flatMap((each) =>
      [each.colour, each.normal].map((picture) => [each.bark, picture] as const),
    ),
  )('%s: repeats round a stem and along it without a seam', (_bark, picture) => {
    // A seam is a step across the wrap that no step inside the tile matches.
    const side = GROWN_BARK_PIXELS;
    const step = (ax: number, ay: number, bx: number, by: number): number => {
      let sum = 0;
      for (let channel = 0; channel < 3; channel += 1) {
        sum += Math.abs(
          (picture.pixels[(ay * side + ax) * 4 + channel] as number) -
            (picture.pixels[(by * side + bx) * 4 + channel] as number),
        );
      }
      return sum;
    };
    let inside = 0;
    let across = 0;
    for (let a = 0; a < side; a += 1) {
      for (let b = 0; b < side - 1; b += 1) {
        inside = Math.max(inside, step(b, a, b + 1, a), step(a, b, a, b + 1));
      }
      across = Math.max(across, step(side - 1, a, 0, a), step(a, side - 1, a, 0));
    }
    expect(inside).toBeGreaterThan(0);
    expect(across).toBeLessThanOrEqual(inside);
  });

  it('gives each tree a bark of its own', () => {
    expect(new Set(barks.map((each) => grownMapDigest(each.colour))).size).toBe(barks.length);
    expect(new Set(barks.map((each) => grownMapDigest(each.normal))).size).toBe(barks.length);
  });
});
