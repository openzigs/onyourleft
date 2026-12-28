// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { between, eased, FILLS_MOST, inPicture, lookBox, wholeView } from './tutorial-camera';

const VIEW = { width: 1280, height: 720 };

describe('where a tutorial’s picture looks — #5009', () => {
  it('goes as near as it is asked, round the middle of the control', () => {
    const shown = lookBox({ x: 600, y: 340, width: 80, height: 40 }, 2, VIEW);
    expect(shown).toEqual({ x: 320, y: 180, width: 640, height: 360 });
  });

  it('never shows past the page’s edge', () => {
    for (const control of [
      { x: 0, y: 0, width: 60, height: 40 },
      { x: 1220, y: 680, width: 60, height: 40 },
    ]) {
      const { x, y, width, height } = lookBox(control, 2, VIEW);
      expect(Math.min(x, y)).toBeGreaterThanOrEqual(0);
      expect(x + width).toBeLessThanOrEqual(VIEW.width);
      expect(y + height).toBeLessThanOrEqual(VIEW.height);
    }
  });

  it('stops short where the control would fill the picture, and never shows less than the page', () => {
    const wide = { x: 100, y: 300, width: 800, height: 40 };
    const shown = lookBox(wide, 3, VIEW);
    expect(inPicture(wide, shown, VIEW).width).toBeCloseTo(FILLS_MOST.width * VIEW.width, 6);
    expect(lookBox({ x: 0, y: 0, width: 1280, height: 700 }, 3, VIEW)).toEqual(wholeView(VIEW));
  });

  it('moves smoothly: from where it was, to where it is going, slowest at the ends', () => {
    const near = lookBox({ x: 600, y: 340, width: 80, height: 40 }, 2, VIEW);
    expect(between(wholeView(VIEW), near, eased(0))).toEqual(wholeView(VIEW));
    expect(between(wholeView(VIEW), near, eased(1.4))).toEqual(near);
    expect(eased(0.1)).toBeLessThan(0.1);
    expect(eased(0.9)).toBeGreaterThan(0.9);
  });

  it('keeps the picture’s own shape on the way, so nothing is stretched', () => {
    const near = lookBox({ x: 40, y: 600, width: 300, height: 90 }, 2.2, VIEW);
    for (const share of [0.2, 0.5, 0.9]) {
      const { width, height } = between(wholeView(VIEW), near, share);
      expect(width / height).toBeCloseTo(VIEW.width / VIEW.height, 9);
    }
  });
});
