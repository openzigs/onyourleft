// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What light reaches a rider and what they do with it — #4644: the arithmetic
 * of `rider-light.ts`, and the GLSL three is handed held to it. That every part
 * of a rider is taught it is `realistic-textures.test.ts`'s, and what the GPU
 * then draws `game.browser.spec.ts`'s.
 */

import { describe, expect, it } from 'vitest';

import { ASPHALT_MEAN } from '../../browser/realistic-surfaces-fixture';
import { glslFunction } from './glsl-testing';
import { REALISTIC_EXPOSURE, realisticExposureShareIn } from './realistic-light';
import { agxToneMapped, realisticSharesIn } from './realistic-look';
import {
  BOUNCE_ROAD_SHARE,
  bounceShare,
  CLOTH_LEAST_ROUGHNESS,
  CLOTH_NAP,
  clothNap,
  clothRoughness,
  CONTACT_GLSL,
  contactOcclusion,
  creasedNormals,
  FOLD_SLOPE,
  foldSlope,
  groundBounce,
  HELMET_CREASE_RADIANS,
  RIDER_CLOTH_GLSL,
  RIDER_EDGE_GLSL,
  riderEdge,
  RIDER_FLECK,
  RIDER_LIGHT_FRAGMENT,
  RIDER_LIGHT_GLSL,
  RIDER_LIGHT_VERTEX,
  ROAD_UNDER_RIDER,
  shadowAlpha,
  shadowDarkness,
  SKIN_WRAP,
  skinBleed,
} from './rider-light';
import { shadeEdge, SHADE_FLECK_FLOOR, SHADE_RECEIVER_GLSL, shadeLit } from './shade-window';
import { shadowShareIn, weatheredWorld } from './weather-look';
import { SUN_AMBIENT_SHARE, type WorldStyle } from './world';

/** A clear day's light on a horizontal surface, and what it is drawn at. */
const OPEN = { sky: 0.312, sun: 0.9 };
const EXPOSURE = 1.06;
const ROAD = ROAD_UNDER_RIDER[1];

const luminance = ([r, g, b]: readonly [number, number, number]): number =>
  0.2126 * r + 0.7152 * g + 0.0722 * b;

describe('the light off the ground — #4644', () => {
  it('gives back the road’s and the ground’s own colours, in proportion to the light on them', () => {
    const got = [0, 0, 0];
    const into = {
      set: (x: number, y: number, z: number): void => {
        got.splice(0, 3, x, y, z);
      },
    };
    const road = { r: 0.1, g: 0.1, b: 0.08 };
    const snow = { r: 0.8, g: 0.8, b: 0.9 };
    const white = { r: 1, g: 1, b: 1 };
    groundBounce(road, snow, white, 1, into);
    expect(got[0]).toBeCloseTo(0.1 * BOUNCE_ROAD_SHARE + 0.8 * (1 - BOUNCE_ROAD_SHARE), 12);
    expect(got[2]).toBeCloseTo(0.08 * BOUNCE_ROAD_SHARE + 0.9 * (1 - BOUNCE_ROAD_SHARE), 12);
    const [once] = got;
    groundBounce(road, snow, { r: 0.5, g: 1, b: 1 }, 2, into);
    expect(got[0]).toBeCloseTo(once ?? 0, 12);
    groundBounce(road, snow, white, 0, into);
    expect(got).toEqual([0, 0, 0]);
  });

  it('reaches a face turned down whole, one on its side half, and one turned up not at all', () => {
    const drawn = glslFunction(RIDER_LIGHT_GLSL, 'oylBounceShare');
    expect(bounceShare(-1)).toBe(1);
    expect(bounceShare(0)).toBe(0.5);
    expect(bounceShare(1)).toBe(0);
    for (const up of [-1, -0.4, 0, 0.3, 1]) expect(drawn(up)).toBeCloseTo(bounceShare(up), 12);
  });

  it('knows the road under a rider as the photograph’s hue at the level road’s luminance', () => {
    // `terrain.ts` §`ROAD_COLOUR`, 0x3f4a5a, linear.
    expect(luminance(ROAD_UNDER_RIDER)).toBeCloseTo(
      0.2126 * 0.0497 + 0.7152 * 0.0685 + 0.0722 * 0.1022,
      6,
    );
    expect(ROAD_UNDER_RIDER[0] / ROAD_UNDER_RIDER[2]).toBeCloseTo(
      ASPHALT_MEAN[0] / ASPHALT_MEAN[2],
      9,
    );
  });
});

describe('the shade over a rider — #4644', () => {
  it('takes the ground’s own shade arithmetic, at the flecks’ mean, with no noise in it', () => {
    const lit = glslFunction(SHADE_RECEIVER_GLSL, 'oylShadeLit');
    // In the open all of the sun, and deep in shade what the ground there keeps on average.
    expect(shadeLit(0, RIDER_FLECK, 1)).toBe(1);
    expect(lit(1, RIDER_FLECK, 1)).toBeCloseTo(shadeLit(1, RIDER_FLECK, 1), 12);
    expect(shadeLit(1, RIDER_FLECK, 1)).toBeLessThan(0.5);
    expect(RIDER_LIGHT_VERTEX).toContain('oylShadeLit( oylShade, 0.5, oylShadeShare )');
    expect(RIDER_LIGHT_VERTEX).not.toMatch(/noise/i);
  });

  it('reads the shade at the posed and placed vertex, on an instance and on a body alike', () => {
    expect(RIDER_LIGHT_VERTEX).toContain('vec4( transformed, 1.0 )');
    expect(RIDER_LIGHT_VERTEX).toMatch(
      /#ifdef USE_INSTANCING\s+oylRiderAt = instanceMatrix \* oylRiderAt;/,
    );
    expect(RIDER_LIGHT_VERTEX).toContain('modelMatrix * oylRiderAt');
  });

  it('takes a window’s shade as the ground does, whole inside it and none at its edge or past it', () => {
    const drawn = glslFunction(RIDER_EDGE_GLSL, 'oylRiderEdge');
    for (const [u, v] of [
      [0.5, 0.5],
      [0.07, 0.6],
      [0.5, 0.93],
      [0, 0.5],
      [0.4, 1],
      [1.2, 0.5],
      [0.5, -3],
    ] as const) {
      expect(riderEdge(u, v), `${String(u)}, ${String(v)}`).toBe(shadeEdge(u, v));
    }
    for (let u = -0.1; u < 1.1; u += 0.013) {
      expect(Math.abs(riderEdge(u, 0.5) - shadeEdge(u, 0.5))).toBeLessThan(0.1);
      expect(drawn(u, 0.3)).toBeCloseTo(riderEdge(u, 0.3), 12);
      expect(drawn(0.6, u)).toBeCloseTo(riderEdge(0.6, u), 12);
    }
  });

  it('cuts all four sums of the light, and lets the ground’s in before the occlusion map', () => {
    for (const sum of ['directDiffuse *=', 'directSpecular *=', 'indirectSpecular *=']) {
      expect(RIDER_LIGHT_FRAGMENT).toContain(`reflectedLight.${sum}`);
    }
    expect(RIDER_LIGHT_FRAGMENT).toMatch(
      /indirectDiffuse = reflectedLight\.indirectDiffuse \* vOylRiderLight\.rgb \+ /,
    );
  });
});

describe('how dark a rider’s shadow is — #4644', () => {
  const drawnAt = (light: number): number => {
    const linear = agxToneMapped([ROAD * light, ROAD * light, ROAD * light], EXPOSURE, true)[1];
    return linear <= 0.0031308 ? linear * 12.92 : 1.055 * linear ** (1 / 2.4) - 0.055;
  };

  it('leaves the road under it as bright as a tree’s shadow leaves it', () => {
    for (const share of [1, 0.5, 0.3]) {
      const { sun } = shadowDarkness(OPEN, share, ROAD, EXPOSURE);
      const underTree = OPEN.sky + OPEN.sun * (1 - SHADE_FLECK_FLOOR * share);
      expect((1 - sun) * drawnAt(OPEN.sky + OPEN.sun)).toBeCloseTo(drawnAt(underTree), 9);
    }
  });

  it('is lighter under cloud, and nothing where there is no sun to take', () => {
    const clear = shadowDarkness(OPEN, 1, ROAD, EXPOSURE).sun;
    expect(shadowDarkness(OPEN, 0.5, ROAD, EXPOSURE).sun).toBeLessThan(clear);
    expect(shadowDarkness({ sky: 0.3, sun: 0 }, 1, ROAD, EXPOSURE).sun).toBe(0);
    expect(shadowAlpha(ROAD, 0, 0, EXPOSURE)).toBe(0);
  });

  // The figures `weather-look.ts` states, which #4644's pull request asks the
  // owner about: it was 0.45, 0.45, 0.225 and 0.135. Under a sun 62° up by day.
  it.each([
    ['a clear day', undefined, 0.48],
    ['dusk', { rain: false, dusk: true }, 0.18],
    ['an overcast', { rain: false, dusk: false, overcast: true }, 0.14],
    ['rain', { rain: true, dusk: false }, 0.085],
  ] as const)('is as dark as stated in %s', (_, weather, stated) => {
    const up = Math.sin((62 * Math.PI) / 180);
    const day = {
      groundColour: 0x4f6b3a,
      sun: {
        x: 0,
        y: up,
        z: Math.sqrt(1 - up * up),
        ambient: SUN_AMBIENT_SHARE,
        direct: (1 - SUN_AMBIENT_SHARE) / up,
      },
    } as WorldStyle;
    const { sun } = weather === undefined ? day : weatheredWorld(day, weather);
    const light = realisticSharesIn(weather);
    const { sun: alpha } = shadowDarkness(
      { sky: sun.ambient * light.sky, sun: sun.direct * sun.y * light.sun },
      shadowShareIn(weather),
      ROAD,
      REALISTIC_EXPOSURE * realisticExposureShareIn(weather) * light.exposure,
    );
    expect(Math.abs(alpha - stated)).toBeLessThan(0.006);
  });

  it('has the sky’s absence show more in shade than in the sun, which is what grounds a tyre there', () => {
    const { occludedOpen, occludedShade } = shadowDarkness(OPEN, 1, ROAD, EXPOSURE);
    expect(occludedOpen).toBeGreaterThan(0.05);
    expect(occludedShade).toBeGreaterThan(2 * occludedOpen);
    expect(occludedShade).toBeLessThan(1);
  });
});

describe('the contact at the tyres — #4644', () => {
  const drawn = glslFunction(CONTACT_GLSL, 'oylContact');

  it('is darkest where each tyre stands, and gone half a metre to the side', () => {
    const rear = contactOcclusion(0, -0.5, -0.5, 0.52);
    const front = contactOcclusion(0, 0.52, -0.5, 0.52);
    const middle = contactOcclusion(0, 0.01, -0.5, 0.52);
    expect(rear).toBeGreaterThan(0.85);
    expect(front).toBeCloseTo(rear, 3);
    expect(middle).toBeLessThan(0.4);
    expect(middle).toBeGreaterThan(0.2);
    expect(contactOcclusion(0.6, 0.01, -0.5, 0.52)).toBe(0);
    expect(contactOcclusion(0, 2, -0.5, 0.52)).toBe(0);
  });

  it('is the shader’s own', () => {
    for (const across of [-0.3, 0, 0.04, 0.2]) {
      for (const along of [-0.7, -0.5, 0, 0.52, 1]) {
        expect(drawn(across, along, -0.5, 0.52)).toBeCloseTo(
          contactOcclusion(across, along, -0.5, 0.52),
          9,
        );
      }
    }
  });
});

describe('cloth and skin — #4644', () => {
  it('keeps cloth from shining, and leaves shoes, zips and skin their own gloss', () => {
    expect(clothRoughness(0.46, 1)).toBe(CLOTH_LEAST_ROUGHNESS);
    expect(clothRoughness(0.78, 1)).toBe(0.78);
    expect(clothRoughness(0.34, 0)).toBe(0.34);
    expect(clothRoughness(0.52, 0)).toBe(0.52);
  });

  it('shows cloth’s nap at its edge and not face on, and none on skin', () => {
    expect(clothNap(1, 1)).toBe(0);
    expect(clothNap(0, 1)).toBeCloseTo(CLOTH_NAP, 12);
    expect(clothNap(0.5, 1)).toBeLessThan(CLOTH_NAP / 4);
    expect(clothNap(0, 0)).toBe(0);
  });

  it('bleeds the sun past skin’s terminator, and adds nothing facing it or turned away', () => {
    expect(skinBleed(1)).toBeCloseTo(0, 12);
    expect(skinBleed(-SKIN_WRAP)).toBeCloseTo(0, 12);
    expect(skinBleed(-1)).toBe(0);
    for (const cosine of [-0.2, 0.3, 0.7]) {
      expect(skinBleed(0)).toBeGreaterThan(skinBleed(cosine));
      expect(skinBleed(cosine)).toBeGreaterThan(0);
    }
  });

  it('is the shader’s own', () => {
    const rough = glslFunction(RIDER_CLOTH_GLSL, 'oylClothRoughness');
    const bleed = glslFunction(RIDER_CLOTH_GLSL, 'oylSkinBleed');
    const nap = glslFunction(RIDER_CLOTH_GLSL, 'oylClothNap');
    for (const at of [-1, -0.3, 0, 0.46, 1]) {
      expect(rough(Math.abs(at), 0.6)).toBeCloseTo(clothRoughness(Math.abs(at), 0.6), 12);
      expect(bleed(at)).toBeCloseTo(skinBleed(at), 12);
      expect(nap(at, 0.7)).toBeCloseTo(clothNap(at, 0.7), 12);
    }
  });
});

describe('the folds of a jersey — #4644', () => {
  const steepest = (from: number, to: number, x: number, z: number): number =>
    Math.max(
      ...Array.from({ length: 200 }, (_, at) =>
        Math.abs(foldSlope(x, from + ((to - from) * at) / 199, z)),
      ),
    );

  it('tip the cloth most at the waist and little under the logo', () => {
    const waist = steepest(0.1, 0.24, 0.05, -0.06);
    expect(waist).toBeGreaterThan(0.9 * FOLD_SLOPE);
    expect(waist).toBeLessThanOrEqual(FOLD_SLOPE);
    // The logo is on the back between the shoulders; the cloth beside it has folds.
    expect(steepest(0.29, 0.4, 0, -0.06)).toBeLessThan(0.15 * FOLD_SLOPE);
    expect(steepest(0.29, 0.4, 0.18, -0.06)).toBeGreaterThan(0.3 * FOLD_SLOPE);
  });

  it('are on cloth alone: none on the legs, the bare arms or the head', () => {
    expect(steepest(-0.82, -0.2, 0.1, 0)).toBe(0);
    expect(steepest(0, 0.4, 0.3, 0)).toBe(0);
    expect(steepest(0.5, 0.84, 0, 0)).toBe(0);
  });
});

describe('the helmet’s shell — #4644', () => {
  /** Two faces meeting along one edge, the second turned by `turn`: the normals at the edge. */
  const meeting = (turn: number): Float32Array =>
    creasedNormals(
      [0, 0, 0, 0, 0, 0, 1, 0, 0],
      [0, 1, 0, Math.sin(turn), Math.cos(turn), 0, 0, 1, 0],
      HELMET_CREASE_RADIANS,
    );

  it('gives two facets that nearly agree one normal where they meet', () => {
    const turn = Math.PI / 6;
    const smoothed = meeting(turn);
    expect(smoothed[0]).toBeCloseTo(Math.sin(turn / 2), 6);
    expect(smoothed[3]).toBeCloseTo(Math.sin(turn / 2), 6);
    // A vertex with nothing beside it keeps its own.
    expect([...smoothed.slice(6)]).toEqual([0, 1, 0]);
  });

  it('keeps an edge that turns further an edge', () => {
    const turn = Math.PI / 3;
    const kept = meeting(turn);
    expect(kept[0]).toBe(0);
    expect(kept[3]).toBeCloseTo(Math.sin(turn), 6);
  });
});
