// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #4937: when a film render stops. What one writes was read back with
 * `ffprobe` on the pull request, as a capture's is.
 */

import { describe, expect, it } from 'vitest';

import { LAUNCH_ARGS } from '../../playwright.config';
import type { CaptureSnapshot } from '../../src/game/capture-scene';
import { filmLaunchArgs, filmProblem } from './render-film';

const drawn = (film?: CaptureSnapshot['film']): CaptureSnapshot => ({
  drawn: 8,
  distance: 5,
  elapsed: 1,
  world: 'realistic',
  film,
});

describe('a film render stops — #4937', () => {
  it('on a moment no film camera drew, or drew from where none may be', () => {
    expect(filmProblem(3, 1, 7, drawn({ fault: undefined, cut: 0 }))).toBeUndefined();
    expect(filmProblem(3, 1, 7, drawn())).toMatch(/frame 3: no film camera/u);
    expect(filmProblem(3, 1, 7, drawn({ fault: 'the camera is in the ground', cut: 0 }))).toBe(
      'film: frame 3: the camera is in the ground',
    );
    expect(filmProblem(3, 1, 7, drawn({ fault: undefined, cut: 1 }))).toMatch(/inside a plant/u);
  });

  it('on whatever stops a capture: a moment drawn twice, or not in the realistic world', () => {
    const film = { fault: undefined, cut: 0 };
    expect(filmProblem(3, 1, 6, drawn(film))).toBeDefined();
    expect(filmProblem(3, 0, 7, drawn(film))).toBeDefined();
    expect(filmProblem(3, 1, 7, { ...drawn(film), world: 'stylised' })).toBeDefined();
    expect(filmProblem(3, 1, 7, undefined)).toBeDefined();
  });

  it('is drawn by a Mac’s GPU, and elsewhere as every capture is', () => {
    expect(filmLaunchArgs('darwin')).toContain('--use-angle=metal');
    expect(filmLaunchArgs('linux')).toBe(LAUNCH_ARGS);
  });

  it('has the browser draw the ride screen the same way every time', () => {
    // Read back by rendering, not here: without these no two runs' corners matched.
    expect(filmLaunchArgs('darwin')).toEqual(
      expect.arrayContaining([
        '--disable-gpu-rasterization',
        '--run-all-compositor-stages-before-draw',
        '--disable-threaded-animation',
        '--disable-partial-raster',
      ]),
    );
  });
});
