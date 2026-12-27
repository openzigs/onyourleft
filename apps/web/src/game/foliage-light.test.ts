// SPDX-License-Identifier: AGPL-3.0-or-later

import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  FOLIAGE_WAVES,
  FOLIAGE_WIND_BEARING_DEGREES,
  foliageWindDirection,
  IMPOSTOR_RELIGHT_RANGE,
  LEAF_THROUGH_GLSL,
  leafThroughGlsl,
  normalisedShade,
  relight,
  scriptSunToward,
  swayAt,
  WOOD_SWAY_SHARE,
} from './foliage-light';
import { GlslProgram } from './glsl-program-testing';
import { REALISTIC_TREE_SETS, realisticFiles, realisticVegetation } from './realistic-assets';
import { agxToneMapped, CLEAR_DAY_LIGHT, WEATHER_LIGHT } from './realistic-look';
import type { LinearColour } from './realistic-light';
import {
  SUN_AMBIENT_SHARE,
  SUN_ELEVATION_AT_EQUATOR_DEGREES,
  SUN_ELEVATION_AT_POLE_DEGREES,
} from './world';

describe('the far band’s light and the breeze — #630', () => {
  it('knows where the script’s sun was: high in the south-east of the plant’s own frame', () => {
    const [x, y, z] = scriptSunToward();
    expect(Math.hypot(x, y, z)).toBeCloseTo(1, 9);
    // Rotated 35° from straight down about x, then 135° about z, in Blender;
    // so 55° up, and toward Blender's (+x, +y) — three's (+x, −z).
    expect(y).toBeCloseTo(Math.cos((35 * Math.PI) / 180), 6);
    expect(x).toBeCloseTo(0.4056, 3);
    expect(z).toBeCloseTo(-0.4056, 3);
  });

  it('lights a texel the world’s sun faces, and shades one it does not, inside the clamp', () => {
    const world = { ambient: 0.4, direct: 0.68 };
    const facing = relight({ ...world, cosine: 1 }, 0.5);
    const away = relight({ ...world, cosine: -1 }, 0.5);
    expect(facing).toBeGreaterThan(1);
    expect(away).toBeLessThan(1);
    // The same light the script baked, the same shade: the relighting is 1.
    expect(relight({ ambient: 0.45, direct: 1, cosine: 0.3 }, 0.3)).toBeCloseTo(1, 9);
    for (const cosine of [-1, -0.5, 0, 0.5, 1]) {
      for (const script of [-1, 0, 1]) {
        const factor = relight({ ...world, cosine }, script);
        expect(factor).toBeGreaterThanOrEqual(IMPOSTOR_RELIGHT_RANGE[0]);
        expect(factor).toBeLessThanOrEqual(IMPOSTOR_RELIGHT_RANGE[1]);
      }
    }
    // Normalised by the hemisphere's mean cosine, a half.
    expect(normalisedShade(0.4, 0.6, 0.5)).toBeCloseTo(1, 9);
  });

  it('bakes a normal strip for every tree that has an impostor, and ships it', () => {
    // #1283, #1294: of every set — a generated tree's strip is lit as a scan's is.
    let strips = 0;
    for (const trees of REALISTIC_TREE_SETS) {
      for (const models of Object.values(realisticVegetation(trees))) {
        for (const model of models) {
          expect(model.impostorNormals === undefined).toBe(model.impostor === undefined);
          if (model.impostorNormals !== undefined) {
            expect(realisticFiles()).toContain(model.impostorNormals);
            strips += 1;
          }
        }
      }
    }
    // Non-vacuity: two sets — the seven generated species' one strip each
    // (#4640: a strip a species, where each of six trees had its own), and
    // the five broadleaf species' beside two scanned firs. (Three, with four
    // scans, until #1293 deleted the scanned broadleaves.)
    expect(strips).toBe(7 + 7);
  });

  it('sways with the ride’s clock, is still when the clock is, and no two phases move alike', () => {
    expect(swayAt(12.5, 1)).toBe(swayAt(12.5, 1));
    expect(swayAt(12.5, 1)).not.toBe(swayAt(13.8, 1));
    expect(swayAt(12.5, 1)).not.toBe(swayAt(12.5, 2));
    // The waves' weights sum to one: the peak is FOLIAGE_SWAY_METRES.
    expect(FOLIAGE_WAVES.reduce((sum, [, weight]) => sum + weight, 0)).toBeCloseTo(1, 9);
    for (let seconds = 0; seconds < 60; seconds += 0.37) {
      expect(Math.abs(swayAt(seconds, 0.7))).toBeLessThanOrEqual(1);
    }
    expect(WOOD_SWAY_SHARE).toBeLessThan(0.5);
  });

  it('pushes the leaves downwind of its own bearing, and nothing reads the rider’s wind', () => {
    const [west, north] = foliageWindDirection();
    // From 240° (west-south-west of south), so toward 60°: north and EAST,
    // and east is −x in the corridor's frame.
    const toward = ((FOLIAGE_WIND_BEARING_DEGREES + 180) * Math.PI) / 180;
    expect(north).toBeCloseTo(Math.cos(toward), 9);
    expect(west).toBeCloseTo(-Math.sin(toward), 9);
    expect(north).toBeGreaterThan(0);
    expect(west).toBeLessThan(0);
    // A visual breeze: this file names neither the simulation nor its wind.
    const source = readFileSync(new URL('./foliage-light.ts', import.meta.url), 'utf8');
    expect(source).not.toMatch(/from '\.\/(simulation|wind-choice)'/);
    expect(source).not.toMatch(/@onyourleft\/domain/);
  });
});

describe('the sun behind the leaves — #4981', () => {
  type Triple = readonly [number, number, number];
  const dot = (a: Triple, b: Triple): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const unit = (v: Triple): Triple => {
    const size = Math.hypot(...v);
    return [v[0] / size, v[1] / size, v[2] / size];
  };
  /** Toward a sun `degrees` round from straight ahead, in the camera's frame: it looks down −z. */
  const sunAt = (degrees: number, elevation: number): Triple => {
    const [round, up] = [(degrees * Math.PI) / 180, (elevation * Math.PI) / 180];
    return [Math.sin(round) * Math.cos(up), Math.sin(up), -Math.cos(round) * Math.cos(up)];
  };
  const TO_EYE: Triple = [0, 0, 1];
  const ELEVATIONS = [SUN_ELEVATION_AT_POLE_DEGREES, 63, SUN_ELEVATION_AT_EQUATOR_DEGREES];
  /** The leaves a rider sees of a crown, each toward them: out from its middle, near the level, or turned over. */
  const CROWN: readonly Triple[] = [-60, -40, -20, 0, 20, 40, 60].flatMap((round) =>
    [-0.35, -0.1, 0.15, 0.35].map((lean): Triple => {
      const at = (round * Math.PI) / 180;
      return unit([Math.sin(at), lean, Math.cos(at)]);
    }),
  );

  // The very text a leaf's program is handed, with three's names for what it
  // reads and writes put for a function's own.
  const program = new GlslProgram(
    [
      LEAF_THROUGH_GLSL,
      'vec3 BRDF_Lambert( vec3 leaf ) { return leaf * 0.3183098861837907; }',
      ...(['direct', 'sky'] as const).map(
        (out) =>
          `vec3 ${out}Of( vec3 normal, vec3 toEye, vec3 toSun, vec3 sun, vec3 leaf, float oylLeafThrough, float card, vec3 direct, vec3 sky ) {
${leafThroughGlsl('card > 0.5')
  .replaceAll('geometryViewDir', 'toEye')
  .replaceAll('directionalLights[ 0 ].direction', 'toSun')
  .replaceAll('directionalLights[ 0 ].color', 'sun')
  .replaceAll('material.diffuseContribution', 'leaf')
  .replaceAll('reflectedLight.directDiffuse', 'direct')
  .replaceAll('reflectedLight.indirectDiffuse', 'sky')}
return ${out};
}`,
      ),
    ].join('\n'),
  );
  /** A leaf's light, the sun's and the sky's, as its program leaves them. */
  const lit = (
    leaf: Triple,
    normal: Triple,
    toSun: Triple,
    elevation: number,
    light: Pick<typeof CLEAR_DAY_LIGHT, 'sun' | 'sky' | 'leafThrough'>,
    card = 1,
  ): { readonly direct: Triple; readonly sky: Triple } => {
    // `world.ts` §`directIntensity`: level ground gets the same from any height of the sun.
    const sun = ((1 - SUN_AMBIENT_SHARE) / Math.sin((elevation * Math.PI) / 180)) * light.sun;
    const on = (share: number): Triple => [leaf[0] * share, leaf[1] * share, leaf[2] * share];
    const given = [
      normal,
      TO_EYE,
      toSun,
      // As three has it: a lamp of `sun` lights a face square-on by its colour over π.
      [sun * Math.PI, sun * Math.PI, sun * Math.PI],
      leaf,
      light.leafThrough,
      card,
      on(sun * Math.max(dot(normal, toSun), 0)),
      on(SUN_AMBIENT_SHARE * light.sky),
    ] as const;
    return {
      direct: program.call('directOf', ...given) as unknown as Triple,
      sky: program.call('skyOf', ...given) as unknown as Triple,
    };
  };
  /** How bright the crown is drawn, 0 to 1, its leaves of `leaf`, the sun `degrees` from straight ahead. */
  const crown = (leaf: Triple, degrees: number, elevation: number, leafThrough = 1): number => {
    let sum = 0;
    for (const normal of CROWN) {
      const { direct, sky } = lit(leaf, normal, sunAt(degrees, elevation), elevation, {
        ...CLEAR_DAY_LIGHT,
        leafThrough,
      });
      const drawn = agxToneMapped(
        [0, 1, 2].map(
          (at) => (direct[at] as number) + (sky[at] as number),
        ) as unknown as LinearColour,
        CLEAR_DAY_LIGHT.exposure,
        true,
      );
      const encoded = drawn.map((each) =>
        each <= 0.0031308 ? each * 12.92 : 1.055 * each ** (1 / 2.4) - 0.055,
      ) as unknown as Triple;
      sum += dot(encoded, [0.2126, 0.7152, 0.0722]);
    }
    return sum / CROWN.length;
  };
  /** A leaf in July and one in October, in linear light. */
  const LEAVES: Readonly<Record<string, Triple>> = {
    July: [0.055, 0.105, 0.012],
    October: [0.13, 0.055, 0.012],
  };

  it('keeps a crown at least 0.6 as bright with the sun behind it as with the sun on it, and less than as bright', () => {
    for (const [month, leaf] of Object.entries(LEAVES)) {
      for (const elevation of ELEVATIONS) {
        const round = (through: number): number[] =>
          [0, 45, 90, 135, 180, 225, 270, 315].map((at) => crown(leaf, at, elevation, through));
        const [now, before] = [round(1), round(0)];
        const name = `${month}, the sun at ${String(elevation)}°`;
        expect(Math.min(...now) / Math.max(...now), name).toBeGreaterThanOrEqual(0.6);
        // THE CONTROL: with nothing let through it is darker by far, and under
        // the lowest noon sun not half as bright.
        const without = (before[0] as number) / Math.max(...before);
        expect(without, name).toBeLessThan(Math.min(...now) / Math.max(...now) - 0.2);
        if (elevation === SUN_ELEVATION_AT_POLE_DEGREES) expect(without, name).toBeLessThan(0.5);
        // And it is the sunlit side that is the brightest still, and no brighter than it was.
        expect(Math.max(...now), name).toBe(Math.max(...before));
      }
    }
  });

  it('adds nothing with the sun behind the rider, nor in any weather, nor to the bark', () => {
    const leaf = LEAVES['July'] as Triple;
    for (const elevation of ELEVATIONS) {
      for (const normal of CROWN) {
        const [behindRider, ahead] = [sunAt(180, elevation), sunAt(0, elevation)];
        const plain = (toSun: Triple, light: typeof CLEAR_DAY_LIGHT): unknown =>
          lit(leaf, normal, toSun, elevation, { ...light, leafThrough: 0 });
        expect(lit(leaf, normal, behindRider, elevation, CLEAR_DAY_LIGHT)).toEqual(
          plain(behindRider, CLEAR_DAY_LIGHT),
        );
        expect(lit(leaf, normal, ahead, elevation, WEATHER_LIGHT)).toEqual(
          plain(ahead, WEATHER_LIGHT),
        );
        expect(lit(leaf, normal, ahead, elevation, CLEAR_DAY_LIGHT, 0)).toEqual(
          plain(ahead, CLEAR_DAY_LIGHT),
        );
      }
    }
  });

  it('lets the light through yellower than the leaf, with more of the sky’s, and none into a lit face', () => {
    const leaf: Triple = [0.1, 0.1, 0.1];
    const toSun = sunAt(0, 63);
    const [through, without] = [CLEAR_DAY_LIGHT, { ...CLEAR_DAY_LIGHT, leafThrough: 0 }].map(
      (light) => lit(leaf, TO_EYE, toSun, 63, light),
    );
    expect(without?.direct).toEqual([0, 0, 0]);
    const [red, green, blue] = through?.direct as Triple;
    expect(red).toBeGreaterThan(green);
    expect(green).toBeGreaterThan(2 * blue);
    expect(blue).toBeGreaterThan(0);
    expect(through?.sky[1]).toBeGreaterThan(without?.sky[1] as number);
    // A leaf the sun is square on to is as it was, wherever the rider is.
    for (const at of [0, 90, 180, 270]) {
      const sun = sunAt(at, 63);
      expect(lit(leaf, sun, sun, 63, CLEAR_DAY_LIGHT)).toEqual(
        lit(leaf, sun, sun, 63, { ...CLEAR_DAY_LIGHT, leafThrough: 0 }),
      );
    }
  });
});
