// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { AA_LARGE_TEXT_OR_NON_TEXT, relativeLuminance } from '../design/contrast';
import {
  AGX_WHITE_INPUT,
  directionalFogColour,
  drawnHorizonColour,
  DUSK_CLOUD_KNEE,
  DUSK_SKY_FIELD,
  DUSK_SKY_HORIZON,
  DUSK_SKY_RECOLOUR,
  DUSK_SKY_TOP_DEGREES,
  DUSK_SKY_ZENITH,
  duskSkyAt,
  duskSkyTexel,
  RAIN_SKY_GREY_TINT,
  RAIN_SKY_GREYING,
  rainSkyTexel,
  REALISTIC_DUSK_EXPOSURE_SHARE,
  REALISTIC_OVERCAST_EXPOSURE_SHARE,
  REALISTIC_OVERCAST_SKY_SHARE,
  REALISTIC_RAIN_EXPOSURE_SHARE,
  REALISTIC_RAIN_SKY_SHARE,
  realisticExposureShareIn,
  realisticSkyShareIn,
  environmentIntensity,
  flattenedTable,
  halfToFloat,
  HORIZON_AZIMUTH_BINS,
  PHOTOGRAPHIC_ROAD_GRAIN,
  REALISTIC_FOG_DIRECTION_SHARE,
  REALISTIC_HORIZON_BAND,
  REALISTIC_SKYLINE_DEGREES,
  REALISTIC_VALLEY_DEPTH_METRES,
  REALISTIC_VALLEY_HAZE,
  reflectedSkyColour,
  skyBandRadiance,
  skyHorizonTable,
  ridgeLift,
  skylineCrestFloor,
  skyRotation,
  skySunU,
  tableColourAt,
  valleyHazeFactor,
  WATER_HORIZON_BAND,
  WATER_ZENITH_BAND,
  upwardRadiance,
  type SkyPixels,
} from './realistic-light';
import { GRADIENT_TINT_FULL_SCALE_PERCENT, MINIMUM_TINT_CONTRAST_RATIO, roadTint } from './terrain';
import { PEAK_IRRADIANCE, SUN_AMBIENT_SHARE, worldStyle } from './world';
import {
  altitudeMetres,
  degreesLatitude,
  degreesLongitude,
  geographicPosition,
  routeProfile,
} from '@onyourleft/domain';

/** A short level route at the fixtures' latitude: what `world.ts` needs to put a sun somewhere. */
function harnessRoute(): ReturnType<typeof routeProfile> {
  return routeProfile(
    Array.from({ length: 20 }, (_, step) => ({
      position: geographicPosition(
        degreesLatitude(51.5 + (step * 10) / 111_320),
        degreesLongitude(-0.12),
      ),
      elevation: altitudeMetres(10),
    })),
  );
}

/** A sky of `width` × `height` texels, each `radiance(row, column)`. */
function sky(
  width: number,
  height: number,
  radiance: (row: number, column: number) => number,
): SkyPixels {
  return {
    width,
    height,
    channel: (index) => {
      const texel = Math.floor(index / 4);
      return radiance(Math.floor(texel / width), texel % width);
    },
  };
}

function hex(colour: number): string {
  return `#${colour.toString(16).padStart(6, '0')}`;
}

describe('reading an HDR sky — ADR 0026 D-9', () => {
  it('decodes half-precision floats as IEEE 754 binary16 defines them', () => {
    expect(halfToFloat(0x3c00)).toBe(1);
    expect(halfToFloat(0x4000)).toBe(2);
    expect(halfToFloat(0x3800)).toBe(0.5);
    expect(halfToFloat(0xc000)).toBe(-2);
    expect(halfToFloat(0x0000)).toBe(0);
    expect(halfToFloat(0x0001)).toBeCloseTo(2 ** -24, 30);
    expect(halfToFloat(0x7c00)).toBe(Infinity);
  });

  it('answers a uniform sky’s own radiance, whatever its size or sampling step', () => {
    expect(upwardRadiance(sky(64, 32, () => 2.5))).toBeCloseTo(2.5, 10);
    expect(
      upwardRadiance(
        sky(128, 64, () => 0.4),
        1,
      ),
    ).toBeCloseTo(0.4, 10);
  });

  it('reads only the upper hemisphere — the ground under a horizon lights no horizontal surface', () => {
    const lowerIsBright = sky(64, 32, (row) => (row < 16 ? 1 : 1000));
    expect(upwardRadiance(lowerIsBright, 1)).toBeCloseTo(1, 10);
  });

  it('weights a band by how much of a horizontal surface’s view it fills', () => {
    // Solid angle grows toward the horizon and the cosine toward the zenith,
    // so their product peaks at 45°: a bright band there counts for more than
    // one of the same height at the horizon.
    const middle = upwardRadiance(
      sky(64, 64, (row) => (row >= 12 && row < 20 ? 10 : 1)),
      1,
    );
    const horizon = upwardRadiance(
      sky(64, 64, (row) => (row >= 24 && row < 32 ? 10 : 1)),
      1,
    );
    expect(middle).toBeGreaterThan(horizon);
  });

  it('finds the sun as the brightest texel of the upper hemisphere', () => {
    const sunny = sky(64, 32, (row, column) => (row === 4 && column === 40 ? 500 : 1));
    expect(skySunU(sunny, 1)).toBeCloseTo((40 + 0.5) / 64, 10);
    // A brighter texel BELOW the horizon is a reflection or a lamp, not the sun.
    const reflected = sky(64, 32, (row, column) =>
      row === 4 && column === 40 ? 500 : row === 20 && column === 3 ? 9000 : 1,
    );
    expect(skySunU(reflected, 1)).toBeCloseTo((40 + 0.5) / 64, 10);
  });
});

describe('one sky and one sun — ADR 0026 D-9', () => {
  it('turns the sky so its sun stands at the world sun’s azimuth, by three’s own convention', () => {
    // three samples the picture at Rᵀ·d, and a picture column u is the azimuth
    // (u − 0.5)·2π from +X towards +Z. So after turning by θ, the world
    // direction toward the sun must sample the picture's sun column.
    const sun = worldStyle(harnessRoute()).sun;
    for (const sunU of [0.1, 0.37, 0.5, 0.83]) {
      const turn = skyRotation(sunU, sun.x, sun.z);
      const worldAzimuth = Math.atan2(sun.z, sun.x);
      const sampledU = ((((worldAzimuth + turn) / (2 * Math.PI) + 0.5) % 1) + 1) % 1;
      expect(sampledU).toBeCloseTo(sunU, 10);
    }
  });

  it('scales the environment to give a horizontal surface exactly the ambient share', () => {
    // The environment replaces the ambient lamp, so albedo · I · C must be
    // albedo · SUN_AMBIENT_SHARE for a sky whose cosine-convolved radiance is C.
    for (const upward of [0.2, 1, 3.7]) {
      expect(environmentIntensity(SUN_AMBIENT_SHARE, upward) * upward).toBeCloseTo(
        SUN_AMBIENT_SHARE,
        12,
      );
    }
    expect(() => environmentIntensity(SUN_AMBIENT_SHARE, 0)).toThrow(/no light/);
  });
});

describe('what the realistic path can clip — ADR 0026 D-10', () => {
  it('puts AgX’s white point where three 0.185.1’s shader does', () => {
    // log2(pow(2, 6.5) * 0.18)
    expect(Math.log2(AGX_WHITE_INPUT)).toBeCloseTo(Math.log2(2 ** 6.5 * 0.18), 5);
  });

  it('keeps every lit surface an order of magnitude under the white point', () => {
    // An albedo cannot be over 1, and `world.ts` allows no irradiance over its
    // peak; the brightest a lit surface can be handed is the product, and a
    // physically based surface's specular lobe at the roughness this path uses
    // adds a few per cent to it. Ten times that is still under white.
    const brightestSurface = 1 * PEAK_IRRADIANCE * 1.1;
    expect(brightestSurface * 10).toBeLessThan(AGX_WHITE_INPUT);
  });
});

describe('the photograph is a grain on the road’s gradient tint, never its colour — #242, #425', () => {
  it('bounds the photograph exactly as the procedural grain is bounded', () => {
    expect(PHOTOGRAPHIC_ROAD_GRAIN).toBeGreaterThan(0);
    expect(PHOTOGRAPHIC_ROAD_GRAIN).toBeLessThanOrEqual(0.2);
  });

  it('still separates the steepest climb from the steepest descent with the grain at its worst', () => {
    // The worst case for the cue before any light: the descent darkened by the
    // whole grain and the climb lightened by it. What light and AgX then do is
    // read off a real drawing buffer by `game.browser.spec.ts`.
    const climb = relativeLuminance(hex(roadTint(GRADIENT_TINT_FULL_SCALE_PERCENT)));
    const descent = relativeLuminance(hex(roadTint(-GRADIENT_TINT_FULL_SCALE_PERCENT)));
    const worst =
      (descent * (1 - PHOTOGRAPHIC_ROAD_GRAIN) + 0.05) /
      (climb * (1 + PHOTOGRAPHIC_ROAD_GRAIN) + 0.05);
    expect(worst).toBeGreaterThanOrEqual(MINIMUM_TINT_CONTRAST_RATIO);
    expect(MINIMUM_TINT_CONTRAST_RATIO).toBe(AA_LARGE_TEXT_OR_NON_TEXT);
  });
});

/** A sky whose three channels differ, so a hue is something to get wrong. */
function coloured(
  width: number,
  height: number,
  colour: (row: number) => readonly [number, number, number],
): SkyPixels {
  return {
    width,
    height,
    channel: (index) => {
      const texel = Math.floor(index / 4);
      const channel = index % 4;
      return channel === 3 ? 1 : (colour(Math.floor(texel / width))[channel] ?? 0);
    },
  };
}

describe('what the realistic water reflects — #475', () => {
  it('averages only the rows inside the band, as the rows of the picture they are', () => {
    // 180 rows: a degree each. Above 30° is blue, below it is orange.
    const picture = coloured(8, 180, (row) => (90 - (row + 0.5) > 30 ? [0, 0, 1] : [1, 0.5, 0]));
    expect(skyBandRadiance(picture, WATER_ZENITH_BAND[0], WATER_ZENITH_BAND[1])).toEqual([0, 0, 1]);
    expect(skyBandRadiance(picture, WATER_HORIZON_BAND[0], WATER_HORIZON_BAND[1])).toEqual([
      1, 0.5, 0,
    ]);
  });

  it('weights a row by the sky it covers, which shrinks towards the zenith', () => {
    // Half the band bright and half dark: the lower, wider rows win.
    const picture = coloured(4, 180, (row) => (90 - (row + 0.5) > 60 ? [1, 1, 1] : [0, 0, 0]));
    const [r] = skyBandRadiance(picture, 30, 90);
    expect(r).toBeLessThan(0.5);
    expect(r).toBeGreaterThan(0.2);
  });

  it('reads a sky too coarse to have a row in the band at the nearest row', () => {
    const picture = coloured(4, 8, (row) => [row, row, row]);
    // 0° to 10°: no row centre falls inside 8 rows' 22.5° spacing; row 3 (11.25°) is nearest.
    expect(skyBandRadiance(picture, 0, 10)).toEqual([3, 3, 3]);
  });

  it('refuses a band with nothing finite in it', () => {
    const picture = coloured(4, 180, () => [Number.NaN, 0, 0]);
    expect(() => skyBandRadiance(picture, 0, 10)).toThrow(/no texel/);
  });

  it('keeps the band’s hue and takes the brightness it is asked for', () => {
    const [r, g, b] = reflectedSkyColour([4, 2, 1], 0.3);
    expect(0.2126 * r + 0.7152 * g + 0.0722 * b).toBeCloseTo(0.3, 10);
    expect(r / g).toBeCloseTo(2, 10);
    expect(g / b).toBeCloseTo(2, 10);
    expect(reflectedSkyColour([0, 0, 0], 0.3)).toEqual([0, 0, 0]);
  });
});

describe('what the realistic world’s far end converges on — #544', () => {
  it('is the sky as DRAWN: the photograph’s radiance times the background’s intensity', () => {
    // Every channel scaled by the same factor three multiplies a background
    // texel by, and nothing re-scaled to the stylised world's brightness — the
    // difference from the water's `reflectedSkyColour`, which is the point.
    expect(drawnHorizonColour([0.9, 0.95, 1.1], 0.4)).toEqual([0.9 * 0.4, 0.95 * 0.4, 1.1 * 0.4]);
    expect(drawnHorizonColour([0.9, 0.95, 1.1], 0)).toEqual([0, 0, 0]);
    expect(() => drawnHorizonColour([1, 1, 1], Number.NaN)).toThrow(/intensity/);
    expect(() => drawnHorizonColour([1, 1, 1], -1)).toThrow(/intensity/);
    expect(() => drawnHorizonColour([1, 1, 1], Number.POSITIVE_INFINITY)).toThrow(/intensity/);
  });

  it('reads the sky above the photograph’s own skyline, not the field below it', () => {
    // A photograph like the committed one: a dark field and treeline up to the
    // skyline, and sky above it. One row a degree.
    const picture = coloured(4, 180, (row) =>
      90 - (row + 0.5) < REALISTIC_SKYLINE_DEGREES ? [0.1, 0.1, 0.05] : [0.9, 0.95, 1],
    );
    const band = skyBandRadiance(picture, REALISTIC_HORIZON_BAND[0], REALISTIC_HORIZON_BAND[1]);
    [0.9, 0.95, 1].forEach((channel, index) => expect(band[index]).toBeCloseTo(channel, 12));
    // The water's band starts at the horizon and so averages the field in —
    // which drew the hills darker than the sky behind them.
    const [water] = skyBandRadiance(picture, WATER_HORIZON_BAND[0], WATER_HORIZON_BAND[1]);
    expect(water).toBeLessThan(0.6);
  });

  it('keeps every crest at or above the photograph’s skyline, from wherever the eye is', () => {
    for (const eye of [0, 12, 480]) {
      const floor = skylineCrestFloor(eye, 1_100);
      expect((Math.atan2(floor - eye, 1_100) * 180) / Math.PI).toBeCloseTo(
        REALISTIC_SKYLINE_DEGREES,
        10,
      );
    }
    expect(skylineCrestFloor(0, 1_100, 0)).toBeCloseTo(0, 10);
  });

  it('lifts the whole ridge by the gap between its LOWEST crest and the floor, or not at all', () => {
    expect(ridgeLift([40, 10, 90], 60)).toBe(50);
    expect(ridgeLift([40, 10, 90], 10)).toBe(0);
    expect(ridgeLift([40, 10, 90], 5)).toBe(0);
    expect(ridgeLift([40, 10, 90], Number.NEGATIVE_INFINITY)).toBe(0);
    expect(ridgeLift([], 60)).toBe(0);
  });
});

describe('the air leans towards the sky in the direction looked — #622', () => {
  /** A picture whose band is a colour a column, from `colour(column)`, and black elsewhere. */
  const banded = (
    width: number,
    colour: (column: number) => readonly [number, number, number],
  ): SkyPixels => {
    const height = 180;
    return {
      width,
      height,
      channel: (index) => {
        const texel = Math.floor(index / 4);
        const row = Math.floor(texel / width);
        const elevation = 90 - (row + 0.5);
        const inBand =
          elevation >= REALISTIC_HORIZON_BAND[0] && elevation <= REALISTIC_HORIZON_BAND[1];
        const channel = index % 4;
        if (channel === 3) return 1;
        return inBand ? (colour(texel % width)[channel] as number) : 0;
      },
    };
  };
  const band = REALISTIC_HORIZON_BAND;

  it('reads the band in sixteen directions, each the mean of its own columns', () => {
    expect(HORIZON_AZIMUTH_BINS).toBe(16);
    // 64 columns: four a bin. Column c is red c, so bin i is the mean of 4i…4i+3.
    const table = skyHorizonTable(
      banded(64, (column) => [column, 0, 1]),
      band[0],
      band[1],
      16,
      1,
    );
    expect(table).toHaveLength(16);
    table.forEach(([r, g, b], bin) => {
      expect(r).toBeCloseTo(4 * bin + 1.5, 10);
      expect(g).toBe(0);
      expect(b).toBeCloseTo(1, 10);
    });
  });

  it('reads only the band, so the field below the skyline and the sky above it are not in it', () => {
    const picture = coloured(64, 180, (row) => {
      const elevation = 90 - (row + 0.5);
      return elevation < band[0] ? [0, 0, 0] : elevation > band[1] ? [9, 9, 9] : [1, 2, 3];
    });
    for (const each of skyHorizonTable(picture, band[0], band[1], 16, 1)) {
      each.forEach((channel, index) => expect(channel).toBeCloseTo([1, 2, 3][index] ?? 0, 10));
    }
  });

  it('has as its mean the ONE colour the fog had before #622, so flattening it is the fog as it was', () => {
    const picture = banded(128, (column) => [
      1 + Math.sin(column / 9),
      0.5 + column / 200,
      2 - column / 128,
    ]);
    const table = skyHorizonTable(picture, band[0], band[1]);
    const one = skyBandRadiance(picture, band[0], band[1]);
    for (const each of flattenedTable(table)) {
      each.forEach((channel, index) => expect(channel).toBeCloseTo(one[index] ?? 0, 10));
    }
  });

  it('refuses a direction with nothing finite in it', () => {
    const picture = banded(64, (column) => (column < 4 ? [Number.NaN, 0, 0] : [1, 1, 1]));
    expect(() => skyHorizonTable(picture, band[0], band[1], 16, 1)).toThrow(/direction 0 of 16/);
  });

  it('reads a bin exactly at its centre, and between two centres linearly', () => {
    const table = Array.from({ length: 16 }, (_, bin) => [bin, 2 * bin, 0] as const);
    const centre = (bin: number): number => ((bin + 0.5) / 16 - 0.5) * 2 * Math.PI;
    for (const bin of [0, 3, 15]) {
      expect(tableColourAt(table, centre(bin))[0]).toBeCloseTo(bin, 10);
    }
    const between = (centre(6) + centre(7)) / 2;
    expect(tableColourAt(table, between)[0]).toBeCloseTo(6.5, 10);
    expect(tableColourAt(table, between)[1]).toBeCloseTo(13, 10);
    expect(tableColourAt(table, centre(6) + (centre(7) - centre(6)) / 4)[0]).toBeCloseTo(6.25, 10);
  });

  it('wraps from the last direction to the first, at both ends of the picture', () => {
    const table = Array.from({ length: 16 }, (_, bin) => [bin === 15 ? 10 : 0, 0, 0] as const);
    // The picture's edge, u = 0 = 1, is half-way between bin 15 and bin 0.
    expect(tableColourAt(table, -Math.PI)[0]).toBeCloseTo(5, 10);
    expect(tableColourAt(table, Math.PI)[0]).toBeCloseTo(5, 10);
    // And a whole turn either way is the same direction.
    for (const turns of [-2, -1, 1, 3]) {
      expect(tableColourAt(table, 0.3 + turns * 2 * Math.PI)[0]).toBeCloseTo(
        tableColourAt(table, 0.3)[0],
        9,
      );
    }
  });

  it('blends from the one colour by the share, and a flat table changes nothing', () => {
    const table = Array.from({ length: 16 }, (_, bin) => [bin, 1, 0] as const);
    const base = [2, 1, 0.5] as const;
    expect(directionalFogColour(base, table, 0, 1.2, 0.4)).toEqual([2, 1, 0.5]);
    const full = directionalFogColour(base, table, 1, 1.2, 0.4);
    expect(full).toEqual(tableColourAt(table, 1.6));
    const half = directionalFogColour(base, table, 0.5, 1.2, 0.4);
    half.forEach((channel, index) =>
      expect(channel).toBeCloseTo(((base[index] ?? 0) + (full[index] ?? 0)) / 2, 12),
    );
    const flat = flattenedTable(table);
    const mean = flat[0] as readonly [number, number, number];
    for (const azimuth of [-3, -1, 0, 2, 3]) {
      expect(directionalFogColour(mean, flat, REALISTIC_FOG_DIRECTION_SHARE, azimuth, 0.7)).toEqual(
        mean,
      );
    }
  });

  it('leans towards the SUN’s column looking along the world sun, through skyRotation’s turn', () => {
    // A band bright and warm in one column range, dim and blue opposite: the
    // world direction toward `world.ts`'s sun must read the bright side.
    const sun = worldStyle(harnessRoute()).sun;
    for (const sunColumn of [5, 40, 100]) {
      const picture = banded(128, (column) => {
        const off = Math.abs(((column - sunColumn + 64 + 128) % 128) - 64);
        return off < 16 ? [3, 2, 1] : [0.5, 0.6, 1];
      });
      const table = skyHorizonTable(picture, band[0], band[1]);
      const turn = skyRotation((sunColumn + 0.5) / 128, sun.x, sun.z);
      const toward = Math.atan2(sun.z, sun.x);
      const [sunR, , sunB] = directionalFogColour([1, 1, 1], table, 1, toward, turn);
      const [awayR, , awayB] = directionalFogColour([1, 1, 1], table, 1, toward + Math.PI, turn);
      expect(sunR).toBeGreaterThan(2);
      expect(sunR / sunB).toBeGreaterThan(2);
      expect(awayR).toBeCloseTo(0.5, 10);
      expect(awayB).toBeCloseTo(1, 10);
    }
  });

  it('thickens the fog below the middle of the route, deepening across a valley and no further', () => {
    expect(REALISTIC_VALLEY_HAZE).toBeGreaterThan(1);
    expect(valleyHazeFactor(120, 100)).toBe(1);
    expect(valleyHazeFactor(100, 100)).toBe(1);
    expect(valleyHazeFactor(100 - REALISTIC_VALLEY_DEPTH_METRES / 2, 100)).toBeCloseTo(
      1 + (REALISTIC_VALLEY_HAZE - 1) / 2,
      12,
    );
    expect(valleyHazeFactor(100 - REALISTIC_VALLEY_DEPTH_METRES, 100)).toBeCloseTo(
      REALISTIC_VALLEY_HAZE,
      12,
    );
    expect(valleyHazeFactor(-400, 100)).toBeCloseTo(REALISTIC_VALLEY_HAZE, 12);
    expect(valleyHazeFactor(0, 100, 2, 200)).toBeCloseTo(1.5, 12);
  });
});

describe('the photographed sky at a Delivery level’s dusk — #2508', () => {
  const degrees = (value: number): number => (value * Math.PI) / 180;
  /** Rec. 709 luminance of linear light. */
  const light = ([r, g, b]: readonly number[]): number =>
    0.2126 * (r as number) + 0.7152 * (g as number) + 0.0722 * (b as number);
  /** A clear sky's blue, about the sky's mean, and a white cloud eight times as bright. */
  const UPWARD = 1;
  const BLUE = [0.55, 0.85, 1.6] as const;
  const CLOUD = [7.6, 7.8, 8.2] as const;

  it('pins the dusk’s exposure, its rain sky and its grade, for the owner’s approval', () => {
    expect(REALISTIC_DUSK_EXPOSURE_SHARE).toBe(0.85);
    // PR #3409's ruling: a darker, greyer sky under rain and an overcast.
    expect(REALISTIC_RAIN_SKY_SHARE).toBe(0.5);
    expect(REALISTIC_OVERCAST_SKY_SHARE).toBe(0.7);
    expect(REALISTIC_RAIN_EXPOSURE_SHARE).toBe(0.62);
    expect(REALISTIC_OVERCAST_EXPOSURE_SHARE).toBe(0.75);
    expect(DUSK_SKY_HORIZON).toEqual([2.6, 1.15, 0.62]);
    expect(RAIN_SKY_GREYING).toBe(0.92);
    expect(RAIN_SKY_GREY_TINT).toEqual([0.95, 1, 1.08]);
    expect(DUSK_SKY_ZENITH).toEqual([0.1, 0.15, 0.42]);
    expect(DUSK_SKY_FIELD).toEqual([0.42, 0.33, 0.27]);
    expect(DUSK_SKY_TOP_DEGREES).toBe(30);
    expect(DUSK_SKY_RECOLOUR).toBe(0.85);
    expect(DUSK_CLOUD_KNEE).toBe(1.5);
  });

  it('grades from an orange-pink horizon to a deep blue from 30° up, smoothly', () => {
    expect(duskSkyAt(0)).toEqual(DUSK_SKY_HORIZON);
    expect(duskSkyAt(degrees(30))).toEqual(DUSK_SKY_ZENITH);
    expect(duskSkyAt(degrees(80))).toEqual(DUSK_SKY_ZENITH);
    const middle = duskSkyAt(degrees(15));
    for (const channel of [0, 1, 2]) {
      expect(middle[channel]).toBeCloseTo(
        ((DUSK_SKY_HORIZON[channel] as number) + (DUSK_SKY_ZENITH[channel] as number)) / 2,
        12,
      );
    }
  });

  it('turns the blue sky warm at the horizon and deep blue overhead, darker overhead than at the horizon', () => {
    const horizon = duskSkyTexel(...BLUE, degrees(2), UPWARD);
    const overhead = duskSkyTexel(...BLUE, degrees(60), UPWARD);
    // The day's blue had more blue than red; at the dusk's horizon it has more red than blue.
    expect(BLUE[2]).toBeGreaterThan(BLUE[0]);
    expect(horizon[0]).toBeGreaterThan(horizon[2]);
    expect(overhead[2]).toBeGreaterThan(overhead[0]);
    expect(light(overhead)).toBeLessThan(light(horizon) / 3);
    // And both darker than the day's.
    expect(light(horizon)).toBeLessThan(light(BLUE));
  });

  it('presses a bright white cloud down toward the sky around it', () => {
    const at = degrees(20);
    const day = light(CLOUD) / light(BLUE);
    const dusk =
      light(duskSkyTexel(...CLOUD, at, UPWARD)) / light(duskSkyTexel(...BLUE, at, UPWARD));
    // By day the cloud is eight times the blue; at dusk under half that.
    expect(day).toBeGreaterThan(7);
    expect(dusk).toBeLessThan(day / 2);
    expect(dusk).toBeGreaterThan(1);
  });

  it('draws the photograph’s field below the horizon darker and warmer, its hue otherwise kept', () => {
    const field = [0.3, 0.32, 0.2] as const;
    const graded = duskSkyTexel(...field, degrees(-5), UPWARD);
    const pressed = 1 / (1 + light(field) / (DUSK_CLOUD_KNEE * UPWARD));
    graded.forEach((value, channel) =>
      expect(value).toBeCloseTo(
        (field[channel] as number) * pressed * (DUSK_SKY_FIELD[channel] as number),
        12,
      ),
    );
    expect(light(graded)).toBeLessThan(light(field) / 2);
  });
});

describe('the photographed sky in a Delivery level’s rain — #2508', () => {
  const light = ([r, g, b]: readonly number[]): number =>
    0.2126 * (r as number) + 0.7152 * (g as number) + 0.0722 * (b as number);
  const spread = (colour: readonly number[]): number => Math.max(...colour) / Math.min(...colour);

  it('draws the blue toward a cool grey of its own brightness, so the sky reads overcast', () => {
    const blue = [0.55, 0.85, 1.6] as const;
    const grey = rainSkyTexel(...blue);
    expect(spread(grey)).toBeLessThan(spread(blue) / 1.8);
    expect(light(grey)).toBeCloseTo(light(blue), 1);
    // Still a little cool: blue above red.
    expect(grey[2]).toBeGreaterThan(grey[0]);
  });

  it('draws the frame and its sky darker under cloud, rain most, and a dusk under cloud no darker than the darker of the two — PR #3409', () => {
    expect(realisticExposureShareIn()).toBe(1);
    expect(realisticExposureShareIn({ rain: false, dusk: false })).toBe(1);
    expect(realisticExposureShareIn({ rain: false, dusk: true })).toBe(
      REALISTIC_DUSK_EXPOSURE_SHARE,
    );
    expect(realisticExposureShareIn({ rain: false, dusk: false, overcast: true })).toBe(
      REALISTIC_OVERCAST_EXPOSURE_SHARE,
    );
    expect(realisticExposureShareIn({ rain: true, dusk: false })).toBe(
      REALISTIC_RAIN_EXPOSURE_SHARE,
    );
    // #2508 found 0.45 too dark to ride: a rain dusk is the darker share, not the product.
    expect(realisticExposureShareIn({ rain: true, dusk: true })).toBe(
      Math.min(REALISTIC_DUSK_EXPOSURE_SHARE, REALISTIC_RAIN_EXPOSURE_SHARE),
    );
    expect(realisticExposureShareIn({ rain: true, dusk: true })).toBeGreaterThan(0.45);
    expect(REALISTIC_RAIN_EXPOSURE_SHARE).toBeLessThan(REALISTIC_OVERCAST_EXPOSURE_SHARE);
    expect(REALISTIC_OVERCAST_EXPOSURE_SHARE).toBeLessThan(1);
    expect(realisticSkyShareIn()).toBe(1);
    expect(realisticSkyShareIn({ rain: false, dusk: true })).toBe(1);
    expect(realisticSkyShareIn({ rain: false, dusk: false, overcast: true })).toBe(
      REALISTIC_OVERCAST_SKY_SHARE,
    );
    expect(realisticSkyShareIn({ rain: true, dusk: false, overcast: true })).toBe(
      REALISTIC_RAIN_SKY_SHARE,
    );
    expect(REALISTIC_RAIN_SKY_SHARE).toBeLessThan(REALISTIC_OVERCAST_SKY_SHARE);
  });

  it('leaves a grey texel grey, at its own brightness', () => {
    const cloud = rainSkyTexel(4, 4, 4);
    cloud.forEach((value, channel) =>
      expect(value).toBeCloseTo(
        4 * (1 - RAIN_SKY_GREYING) + 4 * RAIN_SKY_GREYING * (RAIN_SKY_GREY_TINT[channel] as number),
        12,
      ),
    );
  });
});
