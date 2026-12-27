// SPDX-License-Identifier: AGPL-3.0-or-later

/** #4976: a clear day's sky, clear all the way round, read off the committed photograph. */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { beforeAll, describe, expect, it } from 'vitest';

import { CAMERA_FIELD_OF_VIEW_DEGREES } from './camera';
import {
  CLEAR_STRETCH_COPIES,
  CLEAR_STRETCH_FADE,
  CLEAR_STRETCH_FROM,
  clearSkyOf,
  SUN_CORE,
  SUN_GLOW,
} from './clear-sky';
import { REALISTIC_SKY } from './realistic-assets';
import { hdrPixels } from './realistic-bytes-testing';
import {
  cutPhotographSkyline,
  photographSkyline,
  REALISTIC_HORIZON_BAND,
  REALISTIC_SKYLINE_DEGREES,
  skyHorizonTable,
  skyRowElevation,
  skySun,
  upwardRadiance,
  type LinearColour,
  type SkyPixels,
} from './realistic-light';

const light = ([r, g, b]: LinearColour): number => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/** `sky`'s texels, each worked out once and kept. */
function kept(sky: SkyPixels): SkyPixels {
  const texels = new Float32Array(sky.width * sky.height * 4);
  for (let index = 0; index < texels.length; index += 1) texels[index] = sky.channel(index);
  return { width: sky.width, height: sky.height, channel: (index) => texels[index] as number };
}

/**
 * The figures of #4976, for the owner to agree: over the sky a rider sees
 * ahead, 5° to 30° up, at eight bearings an eighth of a turn wide, no half of
 * the sky more than 15 % darker than the other and no bearing more than 30 %
 * darker than the brightest.
 */
const SEEN = [REALISTIC_SKYLINE_DEGREES, 30] as const;
const DARKER_HALF = 0.85;
const DARKER_BEARING = 0.7;

/** The sky at eight bearings between two elevations: each one's light, and its blue over its red. */
function bearings(sky: SkyPixels, from: number, to: number) {
  const table = skyHorizonTable(sky, from, to, 8, 1);
  const lights = table.map(light);
  const halves = lights.map((_, at) =>
    [0, 1, 2, 3].reduce((sum, on) => sum + (lights[(at + on) % 8] as number), 0),
  );
  return {
    /** The darkest bearing over the brightest. */
    darkest: Math.min(...lights) / Math.max(...lights),
    /** The darker half over the other, however the sky is halved. */
    half: Math.min(...halves.map((half, at) => half / (halves[(at + 4) % 8] as number))),
    /** The greyest bearing's blue over its red. */
    greyest: Math.min(...table.map(([red, , blue]) => blue / red)),
  };
}

describe('the committed photograph, clear all the way round — #4976', () => {
  let photograph: SkyPixels;
  let clear: SkyPixels;
  beforeAll(() => {
    const file = fileURLToPath(new URL(`../../public/realistic/${REALISTIC_SKY}`, import.meta.url));
    const { width, height, data } = hdrPixels(new Uint8Array(readFileSync(file)));
    photograph = { width, height, channel: (index) => data[index] as number };
    cutPhotographSkyline(photograph, (index, value) => {
      data[index] = value;
    });
    clear = kept(clearSkyOf(photograph));
  });

  it('has no dark half, and no dark or grey bearing, which the photograph has', () => {
    const was = bearings(photograph, ...SEEN);
    const now = bearings(clear, ...SEEN);
    expect(now.half).toBeGreaterThan(DARKER_HALF);
    expect(now.darkest).toBeGreaterThan(DARKER_BEARING);
    expect(now.greyest).toBeGreaterThan(1.15);
    // The control: the photograph fails each of the three.
    expect(was.half).toBeLessThan(DARKER_HALF);
    expect(was.darkest).toBeLessThan(DARKER_BEARING);
    expect(was.greyest).toBeLessThan(1.05);
  });

  it('is as even where the haze and the far hills meet it', () => {
    expect(bearings(photograph, ...REALISTIC_HORIZON_BAND).darkest).toBeLessThan(0.5);
    expect(bearings(clear, ...REALISTIC_HORIZON_BAND).darkest).toBeGreaterThan(0.85);
  });

  it('has its sun where the photograph has it, brighter round it than across from it', () => {
    const sun = skySun(photograph);
    expect(skySun(clear)).toEqual(sun);
    const row = Math.round((0.5 - sun.elevation / Math.PI) * clear.height - 0.5);
    /** The mean light 5° to 15° to either side of a column, in the sun's own row. */
    const beside = (column: number): number => {
      let sum = 0;
      let count = 0;
      for (let off = 28; off <= 85; off += 1) {
        for (const at of [column - off, column + off]) {
          const texel = (row * clear.width + ((at + clear.width) % clear.width)) * 4;
          sum += light([clear.channel(texel), clear.channel(texel + 1), clear.channel(texel + 2)]);
          count += 1;
        }
      }
      return sum / count;
    };
    const column = Math.floor(sun.u * clear.width);
    expect(beside(column)).toBeGreaterThan(1.8 * beside((column + clear.width / 2) % clear.width));
  });

  it('gives a level surface the light the photograph gave it', () => {
    expect(upwardRadiance(clear) / upwardRadiance(photograph)).toBeCloseTo(1, 5);
  });

  it('shows no join: no two columns side by side differ more than two of the photograph’s do', () => {
    /** The largest mean step from one column to the next, 5° to 40° up, which is under the sun's core. */
    const step = (sky: SkyPixels): number => {
      let largest = 0;
      for (let column = 0; column < sky.width; column += 1) {
        let sum = 0;
        let count = 0;
        for (let row = 0; row < sky.height / 2; row += 1) {
          const degrees = (skyRowElevation(row, sky.height) * 180) / Math.PI;
          if (degrees < 5 || degrees > 40) continue;
          for (let channel = 0; channel < 3; channel += 1) {
            const here = (row * sky.width + column) * 4 + channel;
            const next = (row * sky.width + ((column + 1) % sky.width)) * 4 + channel;
            sum += Math.abs(sky.channel(here) - sky.channel(next));
            count += 1;
          }
        }
        largest = Math.max(largest, sum / count);
      }
      return largest;
    };
    expect(step(clear)).toBeLessThan(step(photograph));
  });

  it('has none of the photograph’s own land over its skyline', () => {
    expect(photographSkyline(clear).every((top) => top === -1)).toBe(true);
  });

  it('is the photograph under the horizon, and in its fourth channel', () => {
    const horizon = (clear.width * 4 * clear.height) / 2;
    for (let index = horizon; index < horizon * 2; index += 997) {
      expect(clear.channel(index)).toBe(photograph.channel(index));
    }
    for (let index = 3; index < horizon; index += 4 * 997) {
      expect(clear.channel(index)).toBe(photograph.channel(index));
    }
  });
});

describe('how the stretch is laid round — #4976', () => {
  const WIDTH = 2048;
  const HEIGHT = 64;
  const FROM = CLEAR_STRETCH_FROM * WIDTH;
  const FADE = CLEAR_STRETCH_FADE * WIDTH;
  /** A row 1.4° up, 48° and more from the sun below, which no glow of it reaches. */
  const ROW = 31;
  const starts = Array.from({ length: CLEAR_STRETCH_COPIES }, (_, copy) =>
    Math.round((copy * WIDTH) / CLEAR_STRETCH_COPIES),
  );

  /** A picture whose light is `value` of a column and whose sun stands in `sunColumn`, 49° up. */
  const picture = (value: (column: number) => number, sunColumn: number): SkyPixels => {
    const sunRow = 14;
    return {
      width: WIDTH,
      height: HEIGHT,
      channel: (index) => {
        const column = Math.floor(index / 4) % WIDTH;
        const row = Math.floor(index / 4 / WIDTH);
        return row === sunRow && column === sunColumn ? 1000 : value(column);
      },
    };
  };
  /** The clear sky's red in `ROW`, over its scale, which is read off a sky of one light. */
  const redOf = (value: (column: number) => number, sunColumn = 1236): number[] => {
    const clear = clearSkyOf(picture(value, sunColumn));
    return Array.from({ length: WIDTH }, (_, at) => clear.channel((ROW * WIDTH + at) * 4));
  };

  it('repeats the stretch unturned, a third of a turn apart, and fades each copy into the next', () => {
    // Each column's light is how far along the stretch it is: 1 where it starts, 2 where it has gone right round.
    const along = (column: number): number => 1 + ((column - FROM + WIDTH) % WIDTH) / WIDTH;
    const red = redOf(along);
    const scale = (red[(FROM + FADE) % WIDTH] as number) / (1 + FADE / WIDTH);
    starts.forEach((start, copy) => {
      const before = start - (starts[copy - 1] ?? (starts.at(-1) as number) - WIDTH);
      for (const on of [0, 25, 50, 99, 100, 101, 400, 680]) {
        const share = on < FADE ? ((on + 0.5) / FADE) ** 2 * (3 - (2 * (on + 0.5)) / FADE) : 1;
        const expected = 1 + (on + (1 - share) * before) / WIDTH;
        expect(
          (red[(FROM + start + on) % WIDTH] as number) / scale,
          `copy ${String(copy)}, column ${String(on)}`,
        ).toBeCloseTo(expected, 4);
      }
    });
  });

  it('takes nothing from the rest of the picture', () => {
    const last = FROM + (starts[1] as number) + FADE;
    const inStretch = (column: number): boolean => column >= FROM || column < last - WIDTH;
    const stormy = redOf((column) => (inStretch(column) ? 1 : 0.1));
    expect(Math.min(...stormy)).toBeCloseTo(Math.max(...stormy), 6);
    // The control: a stretch one column too long would have shown it.
    const nearly = redOf((column) => (inStretch(column) && column !== last - WIDTH - 1 ? 1 : 0.1));
    expect(Math.min(...nearly)).toBeLessThan(Math.max(...nearly) - 1e-6);
  });

  it('puts a sun back wherever the clouds taken away held one, and nothing past its glow', () => {
    for (const column of [500, 1236, 1700]) {
      const clear = clearSkyOf(picture(() => 1, column));
      expect(skySun(clear)).toEqual(skySun(picture(() => 1, column)));
      const lit = (at: number): number => clear.channel((14 * WIDTH + at) * 4);
      const across = lit((column + WIDTH / 2) % WIDTH);
      expect(lit(column) / across).toBeCloseTo(1 + SUN_CORE.radiance + SUN_GLOW.radiance, 3);
      // Its glow ends: at the sun's own height, 45° from it is 72° round.
      expect(lit((column + Math.round((73 / 360) * WIDTH)) % WIDTH)).toBe(across);
      expect(lit((column + Math.round((65 / 360) * WIDTH)) % WIDTH)).toBeGreaterThan(across);
    }
  });

  it('is wider than a screen up to 20:9 shows at once, so no picture there holds a cloud twice', () => {
    const across = (aspect: number): number =>
      (2 * Math.atan(aspect * Math.tan((CAMERA_FIELD_OF_VIEW_DEGREES * Math.PI) / 360)) * 180) /
      Math.PI;
    // The tablet's 16:10, and a phone on its side at 20:9.
    expect(across(16 / 10)).toBeLessThan(360 / CLEAR_STRETCH_COPIES);
    expect(across(20 / 9)).toBeLessThan(360 / CLEAR_STRETCH_COPIES);
  });
});
