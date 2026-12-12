// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The mark the realistic rider's jersey wears, cut from the owner's committed
 * brand art — #968.
 *
 * Owner ruling, 2026-12-10 (#968): the jersey moves to the new mark, the
 * shield with the rider and the arrow, replacing the two chevrons
 * `tools/icons/generate-icons.ts` drew for it (#623).
 *
 * ## The source
 *
 * {@link JERSEY_MARK_SOURCE}: the largest of the pictures `derive_brand.py`
 * makes of the mark alone on a transparent layer (family `icon`, kind
 * `splash`, 1152 px), committed with its own `ASSETS.toml` row as the owner's
 * CC-BY-4.0 art (#965). It is read rather than cut again from the owner's
 * sheet, so the jersey wears exactly the mark the launch splash shows, and
 * this needs neither the brand pipeline's pinned Python nor a second keying.
 *
 * ## What is done to it, in order
 *
 * 1. **Decoded** by `png-testing.ts`, the brand gate's own reader.
 * 2. **Cropped** to the pixels with any alpha at all: the mark, its white
 *    sticker outline included, and nothing of the empty layer round it.
 * 3. **Resampled** by area, in premultiplied colour, so the crop's longer side
 *    fills the side asked for (`sources.ts` §`RIDER_MARK_PIXELS`), centred. A
 *    square, because `process_rider.py` lays the picture on a square of the
 *    upper back.
 * 4. **Returned** with straight alpha; a fully transparent pixel is black.
 *
 * Authoring-time code: never in the product. `realistic/process-assets.ts`
 * hands its pixels to the rider's Blender run, and `jersey-mark.test.ts` holds
 * the result to the source.
 */

import { readFileSync } from 'node:fs';

import { REPOSITORY, type Rgba } from './game-wordmark';
import { decodePng, type DecodedPng } from './png-testing';

/** The committed source, repository-relative: the brand pipeline's 1152 px splash mark. */
export const JERSEY_MARK_SOURCE =
  'apps/mobile/android/app/src/main/res/drawable-xxxhdpi/oyl_splash_mark.png';

/**
 * Who a map that carries the mark credits, and the link: the owner, by the
 * name and the brand directory `brand.json` gives (CC BY 4.0 §3(a)(1)(A)).
 */
export const JERSEY_MARK_CREATOR = 'Matthew Cronin';
export const JERSEY_MARK_URL =
  'https://github.com/openzigs/onyourleft/tree/main/apps/web/tools/brand';

/** The mark, as a row that carries it names it in its `source`. */
export const JERSEY_MARK_SOURCE_WORDS = `the owner's shield mark (#965's brand art, generated with Google Gemini and licensed by the owner as CC-BY-4.0), from ${JERSEY_MARK_SOURCE}, cut and resampled by apps/web/tools/brand/jersey-mark.ts (#968)`;

/** The bounds of the pixels with any alpha, as `[left, top, right, bottom)`. */
export function opaqueBounds(source: DecodedPng): readonly [number, number, number, number] {
  let left = source.width;
  let top = source.height;
  let right = 0;
  let bottom = 0;
  for (let y = 0; y < source.height; y += 1) {
    for (let x = 0; x < source.width; x += 1) {
      if ((source.rgba[(y * source.width + x) * 4 + 3] ?? 0) === 0) continue;
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x + 1);
      bottom = Math.max(bottom, y + 1);
    }
  }
  if (right <= left || bottom <= top) throw new Error('the mark has no opaque pixel');
  return [left, top, right, bottom];
}

/**
 * The mark, cropped and resampled into a `size` square, from the decoded
 * source. Pure: the decoded picture in, the picture's pixels out.
 */
export function jerseyMarkFrom(source: DecodedPng, size: number): Rgba {
  const [left, top, right, bottom] = opaqueBounds(source);
  const cropWidth = right - left;
  const cropHeight = bottom - top;
  // One output pixel's side, in source pixels, and where the crop sits in the square.
  const scale = Math.max(cropWidth, cropHeight) / size;
  const boxLeft = (size - cropWidth / scale) / 2;
  const boxTop = (size - cropHeight / scale) / 2;
  const pixels = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    const y0 = (y - boxTop) * scale;
    const y1 = (y + 1 - boxTop) * scale;
    for (let x = 0; x < size; x += 1) {
      const x0 = (x - boxLeft) * scale;
      const x1 = (x + 1 - boxLeft) * scale;
      const area = (x1 - x0) * (y1 - y0);
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (
        let sy = Math.max(0, Math.floor(y0));
        sy < Math.min(cropHeight, Math.ceil(y1));
        sy += 1
      ) {
        const wy = Math.min(y1, sy + 1) - Math.max(y0, sy);
        for (
          let sx = Math.max(0, Math.floor(x0));
          sx < Math.min(cropWidth, Math.ceil(x1));
          sx += 1
        ) {
          const weight = (wy * (Math.min(x1, sx + 1) - Math.max(x0, sx))) / area;
          const at = ((top + sy) * source.width + left + sx) * 4;
          const alpha = ((source.rgba[at + 3] ?? 0) / 255) * weight;
          r += (source.rgba[at] ?? 0) * alpha;
          g += (source.rgba[at + 1] ?? 0) * alpha;
          b += (source.rgba[at + 2] ?? 0) * alpha;
          a += alpha;
        }
      }
      const out = (y * size + x) * 4;
      const alpha = Math.round(a * 255);
      if (alpha === 0) continue;
      pixels[out] = byte(r / a);
      pixels[out + 1] = byte(g / a);
      pixels[out + 2] = byte(b / a);
      pixels[out + 3] = alpha;
    }
  }
  return { width: size, height: size, pixels };
}

function byte(value: number): number {
  return Math.min(255, Math.max(0, Math.round(value)));
}

/** The jersey's mark from the committed source. */
export function committedJerseyMark(size: number): Rgba {
  return jerseyMarkFrom(
    decodePng(new Uint8Array(readFileSync(`${REPOSITORY}${JERSEY_MARK_SOURCE}`))),
    size,
  );
}
