// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The numbers at the corners of the realistic surfaces' noise: what
 * `surface-noise.ts` draws its table's red channel from and the ground's
 * program reads, and what `snow-patches.ts` works the same noise out from for
 * the plants beside the road — #4759.
 *
 * ⚠️ **One function for the two, and they are not to part.** The table holds
 * {@link SURFACE_NOISE_CELLS} corners a side and then repeats. Until #4759's
 * review the plants were told by the hash alone, which does not, and from
 * 1.2 km down a route they stood in the snow and were buried in the bare
 * places, half of them by 20 km.
 *
 * A module of its own, and it imports nothing, because the plants are planned
 * where a recording may not be reached from (#1808) and `surface-noise.ts`
 * reads `realistic-look.ts`, which can reach one.
 */

/** The table's width and height in texels, and in the noise's cells: a power of two, so that it wraps exactly. */
export const SURFACE_NOISE_CELLS = 256;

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

/** A corner as the table holds it: −{@link SURFACE_NOISE_CELLS}/2 up to it, and round again past either. */
function wrapped(corner: number): number {
  const half = SURFACE_NOISE_CELLS / 2;
  const from = (corner + half) % SURFACE_NOISE_CELLS;
  return (from < 0 ? from + SURFACE_NOISE_CELLS : from) - half;
}

/** The number at the corner `(x, y)`, two whole numbers, 0 to 1. */
export function noiseCorner(x: number, y: number): number {
  return hash(wrapped(x), wrapped(y));
}

/** {@link noiseCorner} as the byte the table's red channel keeps of it. */
export function noiseCornerByte(x: number, y: number): number {
  return Math.round(noiseCorner(x, y) * 255);
}
