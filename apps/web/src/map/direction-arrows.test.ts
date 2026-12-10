// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import {
  DIRECTION_ARROW_IMAGE,
  DIRECTION_ARROW_LAYER_ID,
  DIRECTION_ARROW_OFFSET,
  DIRECTION_ARROW_SIZE,
  directionArrowImage,
  directionArrowLayer,
} from './direction-arrows';

/** The alpha at one pixel of the image. */
function alphaAt(column: number, row: number): number {
  const image = directionArrowImage();
  return image.data[(row * image.width + column) * 4 + 3]!;
}

/** MapLibre's edge for an SDF icon: alpha 192 is the outline. */
const EDGE = 192;

describe('the direction chevron — #3183', () => {
  it('is a square RGBA image, white, with its shape in the alpha channel', () => {
    const image = directionArrowImage();
    expect(image.width).toBe(DIRECTION_ARROW_SIZE);
    expect(image.height).toBe(DIRECTION_ARROW_SIZE);
    expect(image.data).toHaveLength(DIRECTION_ARROW_SIZE * DIRECTION_ARROW_SIZE * 4);
    for (let index = 0; index < image.data.length; index += 4) {
      expect([...image.data.slice(index, index + 3)]).toEqual([255, 255, 255]);
    }
  });

  it('points along +x: its tip is drawn, and the open side behind it is not', () => {
    // The tip, on the middle row near the right.
    expect(alphaAt(14, 12)).toBeGreaterThanOrEqual(EDGE);
    // The two ends of the strokes, top left and bottom left.
    expect(alphaAt(8, 5)).toBeGreaterThanOrEqual(EDGE);
    expect(alphaAt(8, 18)).toBeGreaterThanOrEqual(EDGE);
    // Inside the open side of the chevron, and the far corners: outside it.
    expect(alphaAt(8, 12)).toBeLessThan(EDGE);
    expect(alphaAt(0, 0)).toBe(0);
    expect(alphaAt(DIRECTION_ARROW_SIZE - 1, DIRECTION_ARROW_SIZE - 1)).toBe(0);
  });

  it('is a line symbol in the line’s colour, beside the line on the right of the way it runs', () => {
    const layer = directionArrowLayer('the-track', '#123456') as {
      id: string;
      type: string;
      source: string;
      layout: Record<string, unknown>;
      paint: Record<string, unknown>;
    };
    expect(layer.id).toBe(DIRECTION_ARROW_LAYER_ID);
    expect(layer.type).toBe('symbol');
    expect(layer.source).toBe('the-track');
    expect(layer.layout['symbol-placement']).toBe('line');
    expect(layer.layout['icon-image']).toBe(DIRECTION_ARROW_IMAGE);
    expect(layer.layout['icon-rotation-alignment']).toBe('map');
    // +y is the right of the way the line runs, so a leg back over the same
    // road has its chevrons on the other side.
    expect(layer.layout['icon-offset']).toEqual([0, DIRECTION_ARROW_OFFSET]);
    expect(DIRECTION_ARROW_OFFSET).toBeGreaterThan(0);
    expect(layer.layout['icon-allow-overlap']).toBe(true);
    expect(layer.paint['icon-color']).toBe('#123456');
  });
});
