// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The demo film's shots — #4937, epic #4717. Two for now, the examples the
 * issue asks for: ten seconds of the park from a film camera, and a feature
 * scene on the real ride screen. The film's own list is #4940's.
 *
 * A shot with a {@link FilmScene.camera} is a **film shot**: the world alone,
 * from that camera, with the shutter's blur and the lens's focus. One without
 * is a **feature scene**: the ride screen whole, as the rider has it.
 *
 * Where a camera is, is in metres (`src/game/capture-film.ts` §`FilmPlace`).
 * The render stops on a camera that is inside something, but whether a shot
 * is any good is for a person to look at: the plants were made to be seen
 * from the ride camera, and one that shows as flat is a camera to move.
 */

import type { FilmShot } from '../../../src/game/capture-film';

/** A shot of the film. */
export interface FilmScene {
  /** What is ridden: a name in `src/game/capture-scene.ts` §`CAPTURE_SCENES`. */
  readonly capture: string;
  /** The second of that ride it opens at, and how long it is, a whole number of seconds. */
  readonly from: number;
  readonly seconds: number;
  readonly camera?: Omit<FilmShot, 'from' | 'seconds'> | undefined;
}

export const FILM_SHOTS: Readonly<Record<string, FilmScene>> = {
  // Beside the rider on the descent, from the grass's side: it opens low at the
  // back wheel, and passes forward and up until the rider rides towards it.
  'park-beside': {
    capture: 'park',
    from: 24,
    seconds: 10,
    camera: {
      keys: [
        {
          share: 0,
          eye: { from: 'rider', along: -2.6, across: 2.1, up: 0.6 },
          target: { from: 'rider', along: 0.4, across: 0, up: 0.85 },
        },
        {
          share: 0.55,
          eye: { from: 'rider', along: 0.7, across: 3.1, up: 1.05 },
          target: { from: 'rider', along: 0.25, across: 0, up: 0.95 },
        },
        {
          share: 1,
          eye: { from: 'rider', along: 4.6, across: 2.2, up: 1.35 },
          target: { from: 'rider', along: 0, across: 0, up: 1.05 },
        },
      ],
      ease: 'in-out',
      millimetres: 28,
      aperture: 2,
      behindMetres: 400,
    },
  },
  // The feature scene: the climb, with everything a rider sees over it.
  'climb-ride-screen': { capture: 'climb', from: 6, seconds: 6 },
};
