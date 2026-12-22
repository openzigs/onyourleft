// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The jersey's mark is the owner's shield, cut from the committed splash mark
 * — #968. `process-assets.ts` hands {@link committedJerseyMark}'s pixels to
 * the rider's Blender run, which never runs in CI, so this is what holds the
 * picture the committed kit maps were made from: a change to the source or to
 * the crop turns its digest test red until the maps are made again
 * (`realistic:process --only rider.glb`) and the digest re-taken.
 */

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { RIDER_MARK_PIXELS } from '../realistic/sources';

import { REPOSITORY } from './game-wordmark';
import {
  committedJerseyMark,
  JERSEY_MARK_SOURCE,
  jerseyMarkFrom,
  opaqueBounds,
} from './jersey-mark';
import { decodePng, type DecodedPng } from './png-testing';

/** A small transparent picture with an opaque rectangle of one colour in it. */
function rectangle(
  width: number,
  height: number,
  box: readonly [number, number, number, number],
  rgb: readonly [number, number, number],
): DecodedPng {
  const rgba = new Uint8Array(width * height * 4);
  const [left, top, right, bottom] = box;
  for (let y = top; y < bottom; y += 1) {
    for (let x = left; x < right; x += 1) {
      rgba.set([...rgb, 255], (y * width + x) * 4);
    }
  }
  return { width, height, rgba, hasAlpha: true };
}

describe('the jersey’s mark — #968', () => {
  const source = decodePng(new Uint8Array(readFileSync(`${REPOSITORY}${JERSEY_MARK_SOURCE}`)));

  it('is read from the brand pipeline’s splash mark, the owner’s CC-BY-4.0 art', () => {
    const brand = JSON.parse(
      readFileSync(`${REPOSITORY}apps/web/tools/brand/brand.json`, 'utf8'),
    ) as { outputs: { path: string; family: string; kind: string }[] };
    expect(brand.outputs.find((output) => output.path === JERSEY_MARK_SOURCE)).toMatchObject({
      family: 'icon',
      kind: 'splash',
    });
    // The mark alone on a transparent layer: its corners show nothing.
    expect(source.hasAlpha).toBe(true);
    expect(source.rgba[3]).toBe(0);
  });

  it('crops to the mark, so the mark fills the square across its longer side', () => {
    const mark = committedJerseyMark(RIDER_MARK_PIXELS);
    expect([mark.width, mark.height]).toEqual([RIDER_MARK_PIXELS, RIDER_MARK_PIXELS]);
    const [left, top, right, bottom] = opaqueBounds({
      width: mark.width,
      height: mark.height,
      rgba: mark.pixels,
      hasAlpha: true,
    });
    // The source's own margin is gone: one side spans the square, less an
    // edge pixel whose faint antialiasing rounds to no alpha at all.
    expect(Math.max(right - left, bottom - top)).toBeGreaterThanOrEqual(RIDER_MARK_PIXELS - 2);
    // And the other is centred in it, to the pixel.
    expect(Math.abs(left - (RIDER_MARK_PIXELS - right))).toBeLessThanOrEqual(1);
    expect(Math.abs(top - (RIDER_MARK_PIXELS - bottom))).toBeLessThanOrEqual(1);
  });

  it('keeps the mark’s colours: the shield’s blue is its commonest opaque colour', () => {
    const mark = committedJerseyMark(RIDER_MARK_PIXELS);
    let blue = 0;
    let opaque = 0;
    for (let at = 0; at < mark.pixels.length; at += 4) {
      if ((mark.pixels[at + 3] ?? 0) < 255) continue;
      opaque += 1;
      const [r, g, b] = [mark.pixels[at] ?? 0, mark.pixels[at + 1] ?? 0, mark.pixels[at + 2] ?? 0];
      if (b > r + 40 && b > g) blue += 1;
    }
    expect(opaque).toBeGreaterThan(RIDER_MARK_PIXELS * RIDER_MARK_PIXELS * 0.4);
    expect(blue / opaque).toBeGreaterThan(0.4);
  });

  it('is the picture the committed kit maps were made from', () => {
    // Re-take with `realistic:process` and the kit rows in the same commit if
    // this moves: a changed source or crop is a changed jersey.
    const mark = committedJerseyMark(RIDER_MARK_PIXELS);
    expect(
      createHash('sha256')
        .update(`${String(mark.width)}x${String(mark.height)}x4\n`)
        .update(mark.pixels)
        .digest('hex'),
    ).toBe(JERSEY_MARK_DIGEST);
  });

  it('centres a wide mark and leaves the rows above and below it transparent', () => {
    const picture = jerseyMarkFrom(rectangle(20, 20, [2, 8, 18, 12], [10, 20, 200]), 8);
    // A 16 × 4 rectangle in an 8 px square: 8 × 2, on rows 3 and 4.
    const alphaRow = (y: number): number[] =>
      Array.from({ length: 8 }, (_, x) => picture.pixels[(y * 8 + x) * 4 + 3] ?? -1);
    expect(alphaRow(2)).toEqual(Array(8).fill(0));
    expect(alphaRow(3)).toEqual(Array(8).fill(255));
    expect(alphaRow(4)).toEqual(Array(8).fill(255));
    expect(alphaRow(5)).toEqual(Array(8).fill(0));
    expect([...picture.pixels.subarray((3 * 8 + 4) * 4, (3 * 8 + 4) * 4 + 4)]).toEqual([
      10, 20, 200, 255,
    ]);
  });

  it('averages by area in premultiplied colour, so a half-covered pixel is not darkened', () => {
    // Two by two source pixels per output pixel; the second column is clear.
    const source = rectangle(4, 4, [0, 0, 4, 4], [200, 100, 50]);
    for (let y = 0; y < 4; y += 1) source.rgba[(y * 4 + 1) * 4 + 3] = 0;
    const picture = jerseyMarkFrom(source, 2);
    expect([...picture.pixels.subarray(0, 8)]).toEqual([200, 100, 50, 128, 200, 100, 50, 255]);
  });

  it('refuses a picture with nothing in it', () => {
    expect(() => jerseyMarkFrom(rectangle(4, 4, [0, 0, 0, 0], [0, 0, 0]), 4)).toThrow(
      'no opaque pixel',
    );
  });
});

/** {@link committedJerseyMark}'s pixels at `RIDER_MARK_PIXELS`, as the kit was made from them. */
const JERSEY_MARK_DIGEST = '7f3e24c14c44fc600f7094ac8d04b741dfb40c311d748cbcab294f026b0e5671';
