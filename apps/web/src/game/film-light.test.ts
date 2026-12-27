// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #4962: the light a film shot is taken in, as numbers. That its programs
 * link, and that the shade they draw lies away from the sun, is
 * `film.browser.spec.ts`'s; how it looks is for a person.
 */

import { describe, expect, it } from 'vitest';

import {
  FILM_SHADE,
  FILM_SHADE_TEXELS,
  FILM_SHADOW_PARS,
  GOLDEN_BUSHES,
  GOLDEN_SIDE_ROAD_METRES,
  filmLeafGlsl,
  filmShadeShare,
  filmShadowed,
  filmSunSpread,
  filmSunToward,
  goldenCloud,
  goldenSideRoads,
  goldenSkyTexel,
  goldenWorld,
} from './film-light';
import type { WorldStyle } from './world';

const SUN = (15 * Math.PI) / 180;
/** The golden sky `round` degrees from the sun's bearing and `up` degrees high. */
const sky = (round: number, up: number): readonly [number, number, number] =>
  goldenSkyTexel((up * Math.PI) / 180, (round * Math.PI) / 180, 1, SUN);
const cloudAt = (round: number, up: number) =>
  goldenCloud((up * Math.PI) / 180, (round * Math.PI) / 180, SUN);

describe('where a shot’s sun is — #4962', () => {
  it('is up, and round from north by the compass, in a world whose x runs west', () => {
    const west = filmSunToward({ elevationDegrees: 0, bearingDegrees: 270 });
    expect([west.x, west.y, west.z]).toEqual([1, 0, expect.closeTo(0, 12)]);
    const north = filmSunToward({ elevationDegrees: 0, bearingDegrees: 0 });
    expect(north.z).toBeCloseTo(1, 12);
    const { x, y, z } = filmSunToward({ elevationDegrees: 30, bearingDegrees: 90 });
    expect(x).toBeLessThan(0);
    expect(y).toBeCloseTo(0.5, 12);
    expect(Math.hypot(x, y, z)).toBeCloseTo(1, 12);
  });

  it('takes the place of the world’s own, and keeps how strong that is', () => {
    const world = {
      skyColour: 1,
      horizonColour: 2,
      fogDensity: 0.01,
      sun: { x: 0, y: 1, z: 0, ambient: 0.4, direct: 0.6 },
    } as unknown as WorldStyle;
    const golden = goldenWorld(world, { elevationDegrees: 15, bearingDegrees: 270 });
    expect(golden.sun).toMatchObject({ ambient: 0.4, direct: 0.6 });
    expect(golden.sun.y).toBeCloseTo(Math.sin(SUN), 12);
    // Haze, and a light one: a little more than the ride's own.
    expect(golden.fogDensity).toBeGreaterThan(world.fogDensity);
    expect(golden.fogDensity).toBeLessThan(1.5 * world.fogDensity);
    expect(world.sun.y).toBe(1);
  });
});

describe('what golden light would show up — #4971', () => {
  it('takes a bush that keeps its leaves down by its green more than its red, and leaves it a colour', () => {
    const [red, green, blue] = GOLDEN_BUSHES;
    expect(green).toBeLessThan(0.75 * red);
    expect(blue).toBeLessThanOrEqual(green);
    expect(red).toBeLessThanOrEqual(1);
    expect(blue).toBeGreaterThan(0.2);
  });

  it('draws a side road that comes near the camera, whole, and none that is all of it far off', () => {
    const eye = { x: 1_000, z: -500 };
    const road = (...ends: number[]) => ({ segments: Float32Array.from(ends) });
    const far = GOLDEN_SIDE_ROAD_METRES + 1;
    const near = road(1_000 + far + 200, -500, 1_010, -500);
    // As far to one side as the last is up the road, and only its middle near.
    const past = road(1_000, -500 - far, 1_000, -510, 1_000, -510, 1_000, -500 + far);
    const off = road(1_000 + far, -500, 1_000 + far, -400);
    const behind = road(1_000, -500 - far, 1_100, -500 - far);
    expect(goldenSideRoads([near, off, past, behind], eye)).toEqual([near, past]);
  });
});

describe('the golden sky — #4962', () => {
  /** Every whole degree round, at each of `heights`, with what is there. */
  const over = (heights: readonly number[]) =>
    heights.flatMap((up) =>
      Array.from({ length: 360 }, (_, round) => ({
        round: round - 180,
        up,
        ...cloudAt(round - 180, up),
      })),
    );

  it('is blue in the clear away from the sun, down to where a long lens sees it, and warm at the sun', () => {
    const clear = over([2, 6, 12, 25, 60]).filter(
      ({ cover, round }) => cover === 0 && Math.abs(round) > 75,
    );
    expect(clear.length).toBeGreaterThan(300);
    for (const { round, up } of clear) {
      const [red, green, blue] = sky(round, up);
      expect(blue).toBeGreaterThan(1.8 * red);
      expect(blue).toBeGreaterThan(1.3 * green);
      // Darker than the sky's mean: any brighter and the tone mapping makes the blue a cream.
      expect(0.2126 * red + 0.7152 * green + 0.0722 * blue).toBeLessThan(0.7);
    }
    const [r, , b] = sky(0, 15);
    expect(r).toBeGreaterThan(1.5 * b);
  });

  it('has clouds in it low down, some and not all of it, lit from the sun’s side and grey on the other', () => {
    const low = over([4, 6, 9, 14, 20]);
    const clouds = low.filter(({ cover }) => cover > 0.8);
    expect(clouds.length / low.length).toBeGreaterThan(0.1);
    expect(clouds.length / low.length).toBeLessThan(0.5);
    expect(clouds.some(({ lit }) => lit > 0.8)).toBe(true);
    expect(clouds.some(({ lit }) => lit < 0.3)).toBe(true);
    // Fewer of them overhead, and none on the horizon, where the ground ends.
    const share = (of: typeof low): number =>
      of.filter(({ cover }) => cover > 0.5).length / of.length;
    expect(share(over([60, 70]))).toBeLessThan(0.6 * share(low));
    expect(share(over([0]))).toBe(0);
    // A lit one stands out white against the blue away from the sun.
    const lit = clouds.find(({ lit: how, round }) => how > 0.8 && Math.abs(round) > 90);
    if (lit === undefined) throw new Error('no lit cloud away from the sun');
    const [red, , blue] = sky(lit.round, lit.up);
    expect(red).toBeGreaterThan(blue);
  });

  it('joins itself where the picture ends, and goes on under the horizon as it was at it', () => {
    for (const up of [3, 11, 24, 50]) {
      expect(sky(-180, up)).toEqual(sky(180, up).map((each) => expect.closeTo(each, 9) as number));
    }
    expect(sky(140, -8)).toEqual(sky(140, 0));
  });
});

describe('a film shot’s shadow map — #4962', () => {
  it('is centimetres a texel over all the shot sees, and millimetres at what it is of', () => {
    expect((2 * FILM_SHADE.wideMetres) / FILM_SHADE.wideTexels).toBeLessThan(0.05);
    expect((2 * FILM_SHADE.fineMetres) / FILM_SHADE.fineTexels).toBeLessThan(0.005);
    // The whole of a twenty-metre tree's shade, from a sun as low as a shot may have.
    expect(FILM_SHADE.wideMetres).toBeGreaterThan(20 / Math.tan((12 * Math.PI) / 180));
  });

  it('is as large as the machine can hold, halved until it can', () => {
    expect(filmShadeShare(16_384)).toBe(1);
    expect(filmShadeShare(FILM_SHADE_TEXELS.width)).toBe(1);
    expect(filmShadeShare(8192)).toBe(0.5);
    expect(filmShadeShare(4096)).toBe(0.25);
  });

  it('is of a sun with a width, seen from other places on it, the same ones each time', () => {
    const places = Array.from({ length: 16 }, (_, moment) => filmSunSpread(moment));
    for (const { right, up } of places) {
      // Under a degree off its middle.
      expect(Math.hypot(right, up)).toBeLessThan(Math.PI / 180);
      expect(Math.hypot(right, up)).toBeGreaterThan(0);
    }
    expect(new Set(places.map(({ right }) => right.toFixed(9))).size).toBe(16);
    expect(filmSunSpread(5)).toEqual(places[5]);
    // And as many to one side as to the other, so no shade is moved by it.
    const sum = (of: (place: (typeof places)[number]) => number): number =>
      places.reduce((total, place) => total + of(place), 0) / places.length;
    expect(
      Math.hypot(
        sum(({ right }) => right),
        sum(({ up }) => up),
      ),
    ).toBeLessThan(0.003);
  });

  it('is read once for the sun’s light and once more for a leaf’s, in place of three’s own read', () => {
    const chunk =
      'a = ( b ) ? getShadow( directionalShadowMap[ i ], x.shadowMapSize, vDirectionalShadowCoord[ i ] ) : 1.0;';
    const ours = filmShadowed(chunk);
    expect(ours).toBe('a = ( b ) ? ( oylFilmLit = oylFilmShadow() ) : 1.0;');
    // Handed its own work, it leaves it.
    expect(filmShadowed(ours)).toBe(ours);
    expect(() => filmShadowed('no light here')).toThrow(/no longer reads/u);
    expect(FILM_SHADOW_PARS).toContain('float oylFilmLit = 1.0;');
    expect(filmLeafGlsl('leafy')).toContain('if ( leafy )');
    expect(filmLeafGlsl('leafy')).toContain('oylFilmLit');
  });
});
