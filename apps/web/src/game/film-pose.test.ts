// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #4962: the film's rider's smile, as what it does to a point of her face.
 * That it is the woman's own mouth it moves, and in no build but the film's,
 * is `realistic-textures.test.ts`'s, off the committed model.
 */

import { describe, expect, it } from 'vitest';

import { FILM_GAZE_RADIANS, FILM_MOUTH_CORNER, filmSmile, type FacePoint } from './film-pose';

const [X, Y, Z] = FILM_MOUTH_CORNER;
const AHEAD: FacePoint = [0, 0, 1];

describe('the film rider’s face — #4962', () => {
  it('looks up, and by no more than a neck bends', () => {
    expect(FILM_GAZE_RADIANS).toBeLessThan(-0.3);
    expect(FILM_GAZE_RADIANS).toBeGreaterThan(-0.7);
  });

  it('draws both corners of the mouth up and out alike, and the middle of the lips hardly at all', () => {
    const left = filmSmile([X, Y, Z], AHEAD).point;
    const right = filmSmile([-X, Y, Z], AHEAD).point;
    expect(left[0]).toBeGreaterThan(X + 0.003);
    expect(left[1]).toBeGreaterThan(Y + 0.005);
    expect(right).toEqual([expect.closeTo(-left[0], 12), left[1], left[2]]);
    const middle = filmSmile([0, Y, Z + 0.006], AHEAD).point;
    expect(middle[0]).toBeCloseTo(0, 12);
    expect(middle[1] - Y).toBeLessThan(0.002);
  });

  it('leaves the rest of her as she is, and every normal a unit one that turns with the skin', () => {
    const shoulder: FacePoint = [0.15, 0.45, 0];
    expect(filmSmile(shoulder, AHEAD)).toEqual({ point: shoulder, normal: AHEAD });
    const { normal } = filmSmile([X + 0.004, Y, Z], AHEAD);
    expect(Math.hypot(...normal)).toBeCloseTo(1, 12);
    // The push there is inwards, and least further out: the skin turns back towards the mouth.
    expect(normal[0]).toBeLessThan(0);
  });
});
