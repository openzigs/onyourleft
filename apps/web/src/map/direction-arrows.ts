// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Which way a drawn route runs — #3183.
 *
 * The UI evaluation of the route planner found that an out-and-back drew one
 * line in one colour with no direction marks, so the leg out and the leg back
 * could not be told apart. An editable map now draws a chevron every so often
 * along its line, pointing the way the line runs, and set beside the line on
 * the RIGHT of the way it runs: the leg out has its chevrons on one side and
 * the leg back, running the other way over the same road, has them on the
 * other. Two legs that overlap read as two rows of chevrons pointing apart.
 *
 * ## Why an image made from arithmetic
 *
 * A text arrow needs the basemap's glyphs, and a map with tiles turned off has
 * none; a sprite would be a fetched file. So the chevron is a signed distance
 * field computed here, handed to MapLibre on `styleimagemissing`, and tinted
 * by `icon-color` with the line's own colour, so it follows the palette with
 * no second image. Pure, with no MapLibre import, so `direction-arrows.test.ts`
 * reads it in jsdom; `maplibre.ts` adds the layer and the image.
 */

/** The image's name in the style. */
export const DIRECTION_ARROW_IMAGE = 'oyl-direction-arrow';

/** The layer's id. */
export const DIRECTION_ARROW_LAYER_ID = 'oyl-track-direction';

/** The image's side in pixels: a 16 px chevron with room for its distance field. */
export const DIRECTION_ARROW_SIZE = 24;

/**
 * How far the distance field reaches beyond the chevron's edge, in pixels.
 * MapLibre reads an SDF icon's edge at alpha 192 (0.75 of 255) — the cutoff
 * its own sprites are made with — and this is the fall-off from there.
 */
const SDF_RADIUS = 6;

/** The chevron's stroke width, in pixels of the image. */
const STROKE = 3.5;

/** The chevron: two strokes meeting at its tip, pointing along +x, which a line symbol turns to the line. */
const CHEVRON: readonly (readonly [number, number])[] = [
  [8, 5],
  [15, 12],
  [8, 19],
];

/** Pixels along the line between one chevron and the next. */
export const DIRECTION_ARROW_SPACING = 72;

/**
 * Pixels the chevron is set beside the line, to the right of the way it runs
 * (a symbol on a line is turned so +x runs along it, and +y on the screen is
 * its right). Clear of the 3 px line and of a second line drawn over it.
 */
export const DIRECTION_ARROW_OFFSET = 9;

/** The distance from `(x, y)` to the segment `a`–`b`. */
function toSegment(
  x: number,
  y: number,
  a: readonly [number, number],
  b: readonly [number, number],
): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const along = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(x - (a[0] + along * dx), y - (a[1] + along * dy));
}

/**
 * The chevron as MapLibre's `addImage` takes it: RGBA, white, its distance
 * field in the alpha channel, for `{ sdf: true }`.
 */
export function directionArrowImage(): {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
} {
  const size = DIRECTION_ARROW_SIZE;
  const data = new Uint8Array(size * size * 4);
  for (let row = 0; row < size; row += 1) {
    for (let column = 0; column < size; column += 1) {
      const x = column + 0.5;
      const y = row + 0.5;
      let nearest = Number.POSITIVE_INFINITY;
      for (let index = 1; index < CHEVRON.length; index += 1) {
        nearest = Math.min(nearest, toSegment(x, y, CHEVRON[index - 1]!, CHEVRON[index]!));
      }
      // Negative inside the stroke, positive outside it.
      const signed = nearest - STROKE / 2;
      const alpha = Math.round(192 - (signed / SDF_RADIUS) * 192);
      const at = (row * size + column) * 4;
      data[at] = 255;
      data[at + 1] = 255;
      data[at + 2] = 255;
      data[at + 3] = Math.max(0, Math.min(255, alpha));
    }
  }
  return { width: size, height: size, data };
}

/**
 * The layer that draws the chevrons along the line in `source`, in
 * `colour` — the line's own. Above the line, so a chevron is never under it.
 */
export function directionArrowLayer(source: string, colour: string): Record<string, unknown> {
  return {
    id: DIRECTION_ARROW_LAYER_ID,
    type: 'symbol',
    source,
    layout: {
      'symbol-placement': 'line',
      'symbol-spacing': DIRECTION_ARROW_SPACING,
      'icon-image': DIRECTION_ARROW_IMAGE,
      'icon-rotation-alignment': 'map',
      'icon-offset': [0, DIRECTION_ARROW_OFFSET],
      // Two legs over one road: both rows are drawn, which is the point.
      'icon-allow-overlap': true,
      'icon-ignore-placement': true,
    },
    paint: { 'icon-color': colour },
  };
}
