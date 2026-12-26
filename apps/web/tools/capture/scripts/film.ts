// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The demo film's shots — #4937, epic #4717: the examples the issue asks for.
 * Ten seconds of the park from a film camera, a feature scene on the real ride
 * screen, and the group ride and the pacer. The film's own list is #4940's.
 *
 * A shot with a {@link FilmScene.camera} is a **film shot**: the world alone,
 * from that camera, with the shutter's blur and the lens's focus. One without
 * is a **feature scene**: the ride screen whole, as the rider has it, or the
 * picker before it. Who rides is no field here: every shot has the film's own
 * rider (`film-args.ts` §`FILM_RIDER`).
 *
 * Where a camera is, is in metres (`src/game/capture-film.ts` §`FilmPlace`).
 * The render stops on a camera that is inside something, but whether a shot
 * is any good is for a person to look at: the plants were made to be seen
 * from the ride camera, and one that shows as flat is a camera to move.
 */

import type { FilmShot } from '../../../src/game/capture-film';
import type { RideLook } from '../../../src/game/ride-sky';

/** A shot of the film. */
export interface FilmScene {
  /** What is ridden: a name in `src/game/capture-scene.ts` §`CAPTURE_SCENES`. */
  readonly capture: string;
  /** The second of that ride it opens at, and how long it is, a whole number of seconds. */
  readonly from: number;
  readonly seconds: number;
  readonly camera?: Omit<FilmShot, 'from' | 'seconds'> | undefined;
  /**
   * The shot is of the picker, before the ride: what the scene has the rider
   * set there (`capture-scene.ts` §`CaptureScene.setup`), being set. It opens
   * at 0.
   */
  readonly picker?: true | undefined;
  /** The light and weather it is in, of the ones a rider is offered: absent, a clear day. */
  readonly sky?: RideLook | undefined;
}

export const FILM_SHOTS: Readonly<Record<string, FilmScene>> = {
  // Beside the rider on the descent, from the grass's side: it opens low at the
  // back wheel, and passes forward and up until the rider rides towards it.
  'park-beside': {
    capture: 'park',
    from: 24,
    seconds: 10,
    // Low, warm sun, let in to the camera a stop and a half more than to the
    // rider's eye, who is given a dusk to ride in and not one to film in.
    sky: 'dusk',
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
      stops: 1.5,
      behindMetres: 400,
    },
  },
  // The feature scene: the climb, with everything a rider sees over it.
  'climb-ride-screen': { capture: 'climb', from: 6, seconds: 6 },
  // The pace being chosen; then held, lost and caught again.
  'pacer-choose': { capture: 'pacer-gap', from: 0, seconds: 5, picker: true },
  'pacer-gap': { capture: 'pacer-gap', from: 14, seconds: 46 },
  // The draft strength being set; then up to the wheels, two joining, one pulling off.
  'group-strength': { capture: 'group-ride', from: 0, seconds: 5, picker: true },
  'group-ride': { capture: 'group-ride', from: 15, seconds: 42 },
};
