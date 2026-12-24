// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  GRASS_TONE_SCALES,
  GRASS_TONE_SHARES,
  TARMAC_TONE_SCALES,
  TARMAC_TONE_SHARES,
} from './realistic-look';

/**
 * The noise the realistic road and ground are varied with, read off a table
 * instead of worked out at every pixel — #4688.
 *
 * The tarmac's tone, the grass's tone, the worn verge, the road's worn edge,
 * the ground's mottle and the fading of the paint all read one function,
 * `oylNoise`: a value noise, whose numbers stand at the corners of a grid one
 * unit apart and are blended between them. Worked out in the shader it hashes
 * four corners a read, and a pixel of ground beside the road made seven reads.
 * One {@link SURFACE_NOISE_CELLS}² texture holds, a byte each:
 *
 * | Channel | What | Read by |
 * | --- | --- | --- |
 * | red | the corners' own numbers, one cell of the noise a texel | `oylNoise` |
 * | green | the grass's tone, its two scales already summed, {@link GRASS_TONE_TEXELS} texels a patch | `oylGrassMacro` |
 * | blue | the tarmac's, {@link TARMAC_TONE_TEXELS} texels a patch | `oylRoadMacro` |
 *
 * **Red is the noise it was.** The texture unit does the blend: the place
 * asked for is moved within its cell by the noise's own ease (`3f² − 2f³`),
 * so one linearly filtered read IS the eased blend of the four corners. It
 * holds the shader's own hash, worked out in the shader's 32 bits, of the
 * corners from −{@link SURFACE_NOISE_CELLS}/2 up to it; past them it repeats.
 * What the hash gave further out was never one picture: at a large corner
 * number its last bits decide it, and those are the graphics chip's.
 *
 * **Green and blue are one read where there were two, of four hashes each.** They
 * are drawn on every pixel of grass and tarmac near the camera, so theirs is
 * the read worth having whole. Each is the same sum of the same two scales
 * over other corners, so its patches are of the same kind in other places.
 *
 * **No repeat is seen**: the grass's tone comes round every 711 m and fades
 * out by 300 m, the tarmac's every 582 m and fades out by 160 m. Of the
 * reads off red the finest, the ragged line of the road's worn edge, comes
 * round every 83 m, in a band 1.4 m wide that has faded out by 90 m.
 *
 * Why not at the ground's vertices, which #4688 asked first: they stand 9 m
 * apart at 18 m from the road, 20 m at 40 m, 45 m at 90 m and 100 m at 200 m
 * (`landform.ts` §`TERRAIN_COLUMN_OFFSETS`), and a patch 22 m across needs a
 * vertex every 5 m or so. `surface-noise.test.ts` holds the arithmetic.
 *
 * Pure: no three, no DOM. `three-renderer.ts` §`withSurfaceNoise` draws it.
 */

/** The table's width and height in texels, and in the noise's cells: a power of two, so that it wraps exactly. */
export const SURFACE_NOISE_CELLS = 256;

/** What the table holds on the GPU, in bytes: four a texel and no mipmap, since every reader fades by hand. */
export const SURFACE_NOISE_BYTES = SURFACE_NOISE_CELLS * SURFACE_NOISE_CELLS * 4;

/**
 * How many texels one of the nearer patches of a tone is drawn over. Between
 * them the read is a straight line where the noise is a curve: at 8 it is
 * never 1 % of a patch's range off it, and at 4, for a tone of 3 %, never 5 %.
 */
export const GRASS_TONE_TEXELS = 8;
export const TARMAC_TONE_TEXELS = 4;

/** `three-renderer.ts` §`DETAIL_HASH`'s `oylHash`, at 32 bits as the shader works it out. */
function hash(x: number, y: number): number {
  const f = Math.fround;
  const fract = (value: number): number => f(value - Math.floor(value));
  const a = fract(f(x * f(123.34)));
  const b = fract(f(y * f(456.21)));
  const add = f(45.32);
  const d = f(f(a * f(a + add)) + f(b * f(b + add)));
  return fract(f(f(a + d) * f(b + d)));
}

/** The corners' numbers, 0 to 1: the corner `(x, y)` is at `x` and `y` modulo the table's width. */
function corners(): Float32Array {
  const cells = SURFACE_NOISE_CELLS;
  const held = new Float32Array(cells * cells);
  for (let row = 0; row < cells; row += 1) {
    for (let column = 0; column < cells; column += 1) {
      const x = column < cells / 2 ? column : column - cells;
      const y = row < cells / 2 ? row : row - cells;
      held[row * cells + column] = hash(x, y);
    }
  }
  return held;
}

/** One axis of a tone's scale: for each texel, the two corners it lies between and its eased share of the second. */
function axis(period: number, from: number): readonly (readonly [number, number, number])[] {
  return Array.from({ length: SURFACE_NOISE_CELLS }, (_, texel) => {
    // A texel's number is the tone's at the texel's MIDDLE, where the texture unit reads it.
    const at = ((texel + 0.5) * period) / SURFACE_NOISE_CELLS;
    const first = Math.floor(at);
    const f = at - first;
    return [from + first, from + ((first + 1) % period), f * f * (3 - 2 * f)];
  });
}

/**
 * How many patches of `scale`, in cycles a metre, one table holds where
 * `nearer` has `texels` a patch: a whole number, or the table would not join
 * its own repeat. `realistic-look.ts` chooses the scales so that it is one.
 */
export function tonePeriod(scale: number, nearer: number, texels: number): number {
  return Math.round((SURFACE_NOISE_CELLS / texels / nearer) * scale);
}

/** The table: {@link SURFACE_NOISE_BYTES} bytes, red, green, blue and an unused 255, row by row. */
export function surfaceNoiseTable(): Uint8Array<ArrayBuffer> {
  const cells = SURFACE_NOISE_CELLS;
  const held = corners();
  const table = new Uint8Array(SURFACE_NOISE_BYTES).fill(255);
  for (let at = 0; at < held.length; at += 1) {
    table[at * 4] = Math.round((held[at] as number) * 255);
  }
  [
    { scales: GRASS_TONE_SCALES, shares: GRASS_TONE_SHARES, texels: GRASS_TONE_TEXELS },
    { scales: TARMAC_TONE_SCALES, shares: TARMAC_TONE_SHARES, texels: TARMAC_TONE_TEXELS },
  ].forEach(({ scales, shares, texels }, tone) => {
    const sums = new Float32Array(held.length);
    scales.forEach((scale, octave) => {
      // Each scale over a block of corners of its own, so that the two do not lie on each other.
      const along = axis(tonePeriod(scale, scales[0], texels), octave * 64);
      const share = shares[octave] as number;
      along.forEach(([top, bottom, v], row) => {
        along.forEach(([left, right, u], column) => {
          const corner = (line: number, x: number): number => held[line * cells + x] as number;
          const above = corner(top, left) * (1 - u) + corner(top, right) * u;
          const below = corner(bottom, left) * (1 - u) + corner(bottom, right) * u;
          sums[row * cells + column] =
            (sums[row * cells + column] as number) + share * (above * (1 - v) + below * v);
        });
      });
    });
    sums.forEach((sum, at) => {
      table[at * 4 + 1 + tone] = Math.round(sum * 255);
    });
  });
  return table;
}

/** A number as a GLSL float. */
const glsl = (value: number): string =>
  Number.isInteger(value) ? value.toFixed(1) : String(value);

/**
 * The three reads, in GLSL. `textureLod`, because they stand inside branches,
 * where a derivative is undefined, and there is one level.
 */
export const SURFACE_NOISE_GLSL = /* glsl */ `
uniform sampler2D oylNoiseTable;
float oylNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = p - i;
  vec2 u = f * f * (3.0 - 2.0 * f);
  return textureLod(oylNoiseTable, (i + u + 0.5) / ${glsl(SURFACE_NOISE_CELLS)}, 0.0).r;
}
float oylGrassMacro(vec2 metres) {
  return textureLod(oylNoiseTable, metres * ${glsl((GRASS_TONE_SCALES[0] * GRASS_TONE_TEXELS) / SURFACE_NOISE_CELLS)}, 0.0).g;
}
float oylRoadMacro(vec2 metres) {
  return textureLod(oylNoiseTable, metres * ${glsl((TARMAC_TONE_SCALES[0] * TARMAC_TONE_TEXELS) / SURFACE_NOISE_CELLS)}, 0.0).b;
}
`;
