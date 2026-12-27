// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The demo film's shots — #4937, epic #4717: the opening in the park, plates
 * for somebody to be laid over (#4971), the bare trees of winter (#4962), a
 * feature scene on the real ride screen, and the group ride and the pacer. The
 * film's own list is #4940's.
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
import type { FilmSunPlace } from '../../../src/game/film-light';
import type { RideLook } from '../../../src/game/ride-sky';

/** A shot of the film. */
export interface FilmScene {
  /** What is ridden: a name in `src/game/capture-scene.ts` §`CAPTURE_SCENES`. */
  readonly capture: string;
  /** The second of that ride it opens at, and how long it is, a whole number of seconds. */
  readonly from: number;
  readonly seconds: number;
  readonly camera?: Omit<FilmShot, 'from' | 'seconds' | 'golden'> | undefined;
  /**
   * The shot is of the picker, before the ride: what the scene has the rider
   * set there (`capture-scene.ts` §`CaptureScene.setup`), being set. It opens
   * at 0.
   */
  readonly picker?: true | undefined;
  /**
   * The light and weather it is in: one a rider is offered, or a film shot's
   * own `golden` (`src/game/film-light.ts`), which no rider is, with where the
   * sun stands in this shot. Absent, a clear day.
   */
  readonly sky?: RideLook | { readonly golden: FilmSunPlace } | undefined;
  /**
   * The day it is ridden on, at the captures' own time of it: what the trees
   * have on them (`src/game/season.ts`). Absent, the captures' midsummer.
   */
  readonly on?: { readonly month: number; readonly day: number } | undefined;
}

/** In the park, the trees at the height of their colour, and before its autumn decorations go up. */
const AUTUMN = { month: 10, day: 21 } as const;
/** The last of winter: nothing on the trees, and hardly any snow under them. */
const BARE = { month: 3, day: 1 } as const;

/**
 * From the rider's right at the height of the wheels, going a little ahead of
 * them, the park behind and not the city: across the road from it, blocks
 * stood pale on the skyline (#4971).
 */
const BESIDE: NonNullable<FilmScene['camera']> = {
  keys: [
    {
      share: 0,
      eye: { from: 'rider', along: -0.2, across: 2.9, up: 0.5 },
      target: { from: 'rider', along: 0.05, across: 0, up: 0.88 },
    },
    {
      share: 1,
      eye: { from: 'rider', along: 0.4, across: 2.9, up: 0.5 },
      target: { from: 'rider', along: 0.1, across: 0, up: 0.88 },
    },
  ],
  ease: 'linear',
  millimetres: 28,
  aperture: 2.8,
  behindMetres: 400,
};

/** When `park-front` is, and its light: its plate's as well, or the two could not be one picture. */
const IN_FRONT = {
  capture: 'park',
  from: 18,
  seconds: 5,
  on: AUTUMN,
  sky: { golden: { elevationDegrees: 20, bearingDegrees: 94 } },
} as const satisfies FilmScene;
const IN_FRONT_LENS = {
  ease: 'linear',
  millimetres: 85,
  aperture: 2,
  // #4974: past the bend the road goes out of the picture at. At 400 m its end was in it, and trees left there.
  behindMetres: 500,
} as const;

export const FILM_SHOTS: Readonly<Record<string, FilmScene>> = {
  // #4962: the opening, three shots. Far down the road through a long lens,
  // the rider small in it and riding towards us round a bend with trees at its end.
  'park-wide': {
    capture: 'park',
    from: 33,
    seconds: 6,
    on: AUTUMN,
    sky: { golden: { elevationDegrees: 15, bearingDegrees: 100 } },
    camera: {
      keys: [
        {
          share: 0,
          eye: { from: 'road', along: 1125, across: -1.6, up: 1.6 },
          target: { from: 'rider', along: 0, across: 0, up: 2.3 },
        },
        {
          share: 1,
          eye: { from: 'road', along: 1125, across: -1.6, up: 1.6 },
          target: { from: 'rider', along: 0, across: 0, up: 1.7 },
        },
      ],
      ease: 'linear',
      millimetres: 110,
      aperture: 4,
      behindMetres: 400,
    },
  },
  // Close beside the wheels, the park going by behind them, the sun behind the camera's shoulder.
  'park-side': {
    capture: 'park',
    from: 18.4,
    seconds: 4,
    on: AUTUMN,
    sky: { golden: { elevationDegrees: 16, bearingDegrees: 30 } },
    camera: BESIDE,
  },
  // From in front, chest and face, in the sun as it opens, through a tree's shade and out of it.
  'park-front': {
    ...IN_FRONT,
    camera: {
      ...IN_FRONT_LENS,
      keys: [
        {
          share: 0,
          eye: { from: 'rider', along: 4.1, across: 2.85, up: 1.2 },
          target: { from: 'rider', along: 0, across: 0, up: 1.28 },
        },
        {
          share: 1,
          eye: { from: 'rider', along: 4.4, across: 3.2, up: 1.25 },
          target: { from: 'rider', along: 0, across: 0, up: 1.28 },
        },
      ],
    },
  },
  // #4971: the same with nobody in it, for a figure drawn elsewhere whose
  // helmet is 1.52 m up and not 1.76 m: a tenth nearer and 0.2 m lower, which
  // puts the top of that helmet where the app's own rider's is in the picture.
  'park-front-plate': {
    ...IN_FRONT,
    camera: {
      ...IN_FRONT_LENS,
      riderLeftOut: true,
      keys: [
        {
          share: 0,
          eye: { from: 'rider', along: 3.69, across: 2.57, up: 1 },
          target: { from: 'rider', along: 0, across: 0, up: 1.08 },
        },
        {
          share: 1,
          eye: { from: 'rider', along: 3.96, across: 2.88, up: 1.05 },
          target: { from: 'rider', along: 0, across: 0, up: 1.08 },
        },
      ],
    },
  },
  // A background for a presenter: nobody rides through it, and it is focused
  // where they will stand, two metres away, and so on nothing that is there.
  'park-plate': {
    capture: 'park',
    from: 3,
    seconds: 14,
    on: AUTUMN,
    sky: { golden: { elevationDegrees: 18, bearingDegrees: 100 } },
    camera: {
      keys: [
        {
          share: 0,
          eye: { from: 'road', along: 945, across: -5.2, up: 1.6 },
          target: { from: 'road', along: 943.662, across: -6.686, up: 1.6 },
        },
      ],
      ease: 'linear',
      millimetres: 50,
      aperture: 1.4,
      behindMetres: 400,
    },
  },
  // #4971: and one for a close-up, in the same place and light: the road, its
  // edge and the grass from the height of a wheel's hub, looking a little down.
  'park-plate-low': {
    capture: 'park',
    from: 3,
    seconds: 2,
    on: AUTUMN,
    sky: { golden: { elevationDegrees: 18, bearingDegrees: 100 } },
    camera: {
      keys: [
        {
          share: 0,
          eye: { from: 'road', along: 946, across: -0.6, up: 0.47 },
          target: { from: 'road', along: 944.6, across: -3.2, up: 0.1 },
        },
      ],
      ease: 'linear',
      millimetres: 35,
      aperture: 4,
      behindMetres: 400,
    },
  },
  // The same road with the trees bare.
  'park-bare': {
    capture: 'park',
    from: 18.4,
    seconds: 4,
    on: BARE,
    sky: { golden: { elevationDegrees: 14, bearingDegrees: 30 } },
    camera: BESIDE,
  },
  // The feature scene: the climb, with everything a rider sees over it.
  'climb-ride-screen': { capture: 'climb', from: 6, seconds: 6 },
  // Both in the park since #4962, and drawn as the app draws them: they are of
  // the app, so nothing in them is the film's own but the day of the year.
  // The pace being chosen; then held, lost and caught again.
  'pacer-choose': { capture: 'pacer-gap', from: 0, seconds: 5, picker: true, on: AUTUMN },
  'pacer-gap': { capture: 'pacer-gap', from: 14, seconds: 46, on: AUTUMN },
  // The draft strength being set; then up to the wheels, two joining, one pulling off.
  'group-strength': { capture: 'group-ride', from: 0, seconds: 5, picker: true, on: AUTUMN },
  'group-ride': { capture: 'group-ride', from: 15, seconds: 42, on: AUTUMN },
};
