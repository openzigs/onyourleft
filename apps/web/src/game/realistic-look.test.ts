// SPDX-License-Identifier: AGPL-3.0-or-later

import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { verticalHalfTangent } from './camera';
import { GOLDEN_LIGHT } from './film-light';
import { glslFunction } from './glsl-testing';
import { AGX_WHITE_INPUT, type LinearColour } from './realistic-light';
import {
  AGX,
  agxToneMapped,
  CLEAR_DAY_LIGHT,
  EDGE_BAND_METRES,
  EDGE_FADE_METRES,
  EDGE_NOISE_SCALES,
  EDGE_NOISE_SHARE,
  EDGE_SOIL,
  EDGE_SOIL_NOISE,
  EDGE_SOIL_SHARE,
  EDGE_WEAR_GLSL,
  EDGE_WOBBLE_METRES,
  edgeSoil,
  edgeWobble,
  GRADE_NEUTRAL_EXPOSURE,
  GRASS_TONE_DRY,
  GRASS_TONE_FADE_METRES,
  GRASS_TONE_GLSL,
  GRASS_TONE_LUSH,
  gradedLook,
  gradedToneMapping,
  grassTone,
  MIDDLE_GREY,
  peakLitInput,
  REALISTIC_GRADE,
  realisticSharesIn,
  realisticLookGlsl,
  SNOW_GRAIN_BLUR_LEVELS,
  SNOW_GRAIN_FADE_METRES,
  SNOW_GRAIN_FRAME,
  snowGrainBlurLevels,
  snowGrainLevelsFor,
  bufferPixelRatio,
  pixelAcross,
  SNOW_TONE_CREST,
  SNOW_TONE_HOLLOW,
  SNOWED_TEXEL_GLSL,
  SNOWED_TONE_GLSL,
  snowedTexel,
  snowedTone,
  SOLVED_LIGHT,
  TARMAC_GLSL,
  TARMAC_TONE_FADE_METRES,
  TARMAC_TONE_GLSL,
  TARMAC_TONE_SHARE,
  tarmacColour,
  tarmacTone,
  VERGE_BREAKUP_FADE_METRES,
  WEATHER_LIGHT,
  WORN_VERGE_GLSL,
  WORN_VERGE_METRES,
  WORN_VERGE_SHARE,
  wornGround,
  wornVerge,
} from './realistic-look';
import { VERGE_BLEND_METRES } from './ground-blend';
import { MAXIMUM_WEAR_SHARE } from './road-wear';
import { SNOW_PATCH_MAIN, SNOW_SIGHT_PARS, SNOW_SIGHT_VERTEX } from './snow-patches';
import { SURFACE_NOISE_GLSL } from './surface-noise';
import { ROAD_COLOUR, ROAD_COLOUR_STEEPEST_CLIMB, ROAD_COLOUR_STEEPEST_DESCENT } from './terrain';
import {
  photographicGroundMaterial,
  photographicRoadMaterial,
  toneMappingChunks,
  WorldLamps,
} from './three-renderer';
import { PEAK_IRRADIANCE, SUN_AMBIENT_SHARE, type SunStyle } from './world';

const luminance = (colour: LinearColour): number =>
  0.2126 * colour[0] + 0.7152 * colour[1] + 0.0722 * colour[2];

/** A packed sRGB colour in linear light, as three decodes a vertex colour. */
const linear = (packed: number): LinearColour => {
  const decode = (channel: number): number => {
    const c = channel / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return [decode((packed >> 16) & 0xff), decode((packed >> 8) & 0xff), decode(packed & 0xff)];
};

const vec3Of = (value: number | readonly [number, number, number]): LinearColour => {
  if (typeof value === 'number') throw new Error('the GLSL returned a float');
  return value;
};

/** three's own chunk as it ships, which only the seam may import three to read. */
const THREE_CHUNK = toneMappingChunks().shipped;

describe('the light a realistic frame is drawn with — #4639', () => {
  it('is the clear day’s on a clear day, and the solved light at the neutral exposure in any weather', () => {
    expect(realisticSharesIn(undefined)).toBe(CLEAR_DAY_LIGHT);
    expect(realisticSharesIn({ rain: false, dusk: false })).toBe(CLEAR_DAY_LIGHT);
    expect(realisticSharesIn({ rain: false, dusk: false, overcast: false })).toBe(CLEAR_DAY_LIGHT);
    for (const weather of [
      { rain: false, dusk: true },
      { rain: true, dusk: false },
      { rain: false, dusk: false, overcast: true },
      { rain: true, dusk: true, overcast: true },
    ]) {
      expect(realisticSharesIn(weather), JSON.stringify(weather)).toBe(WEATHER_LIGHT);
    }
    // The weather's frames keep D-9's sun, sky and haze, and the weather's own sun colour.
    expect({ ...WEATHER_LIGHT, exposure: 1 }).toEqual(SOLVED_LIGHT);
    expect(WEATHER_LIGHT.sunColour).toBeUndefined();
  });

  it('comes through the leaves from behind them on a clear day, and in no weather — #4981', () => {
    expect(CLEAR_DAY_LIGHT.leafThrough).toBe(1);
    for (const light of [WEATHER_LIGHT, SOLVED_LIGHT, GOLDEN_LIGHT]) {
      expect(light.leafThrough).toBe(0);
    }
  });

  it('is the solved light, every share 1, when the look is switched off', () => {
    expect(realisticSharesIn(undefined, false)).toBe(SOLVED_LIGHT);
    expect(realisticSharesIn({ rain: false, dusk: true }, false)).toBe(SOLVED_LIGHT);
    const { leafThrough, sunColour, ...shares } = SOLVED_LIGHT;
    expect([leafThrough, sunColour]).toEqual([0, undefined]);
    expect(Object.values(shares)).toEqual([1, 1, 1, 1, 1, 1]);
  });

  it('has a stronger sun against a weaker sky on a clear day, and thinner haze', () => {
    expect(CLEAR_DAY_LIGHT.sun).toBeGreaterThan(1);
    expect(CLEAR_DAY_LIGHT.sky).toBeLessThan(1);
    expect(CLEAR_DAY_LIGHT.fog).toBeLessThan(1);
    // The shaded side is still lit: ADR 0026 D-9's floor, `world.test.ts`'s readable shaded face.
    expect(CLEAR_DAY_LIGHT.sky * SUN_AMBIENT_SHARE).toBeGreaterThan(0.25);
  });

  it('cannot clip a lit surface: the brightest face stays an order of magnitude under AgX’s white', () => {
    // D-10's statement, for the new light: `PEAK_IRRADIANCE` is the ambient
    // share plus the direct intensity at the lowest sun `world.ts` allows.
    const peakDirect = PEAK_IRRADIANCE - SUN_AMBIENT_SHARE;
    const peak = peakLitInput(CLEAR_DAY_LIGHT, SUN_AMBIENT_SHARE, peakDirect);
    expect(peak).toBeGreaterThan(PEAK_IRRADIANCE);
    expect(peak * 10).toBeLessThan(AGX_WHITE_INPUT);
    expect(peakLitInput(SOLVED_LIGHT, SUN_AMBIENT_SHARE, peakDirect)).toBeCloseTo(
      PEAK_IRRADIANCE,
      12,
    );
    expect(peakLitInput(WEATHER_LIGHT, SUN_AMBIENT_SHARE, peakDirect) * 10).toBeLessThan(
      AGX_WHITE_INPUT,
    );
  });
});

describe('the grade inside AgX — #4639', () => {
  it('is the GLSL three is handed: slope, power, then saturation about the luminance', () => {
    const look = glslFunction(realisticLookGlsl(), 'oylLook');
    for (const colour of [
      [0.5, 0.5, 0.5],
      [0.2, 0.6, 0.9],
      [0.9, 0.1, 0.4],
      [0, 0, 0],
      [1, 1, 1],
    ] as LinearColour[]) {
      const drawn = vec3Of(look(colour));
      const twin = gradedLook(colour);
      for (const channel of [0, 1, 2] as const) {
        expect(drawn[channel]).toBeCloseTo(twin[channel], 9);
      }
    }
  });

  it('deepens the mid-tones and moves a colour away from grey', () => {
    const grey = gradedLook([0.5, 0.5, 0.5]);
    expect(luminance(grey)).toBeLessThan(0.5);
    expect(luminance(grey)).toBeCloseTo(0.5 ** REALISTIC_GRADE.power, 2);
    const colour: LinearColour = [0.6, 0.4, 0.3];
    const graded = gradedLook(colour);
    const spread = (c: LinearColour): number => (Math.max(...c) - Math.min(...c)) / luminance(c);
    expect(spread(graded)).toBeGreaterThan(spread(colour));
  });

  it('writes CustomToneMapping as three’s own AgX with one line more, and leaves AgX itself alone', () => {
    const graded = gradedToneMapping(THREE_CHUNK);
    const agx = /vec3 AgXToneMapping\( vec3 color \) \{[\s\S]*?\n\}/.exec(THREE_CHUNK)?.[0] ?? '';
    expect(agx).not.toBe('');
    // three's AgX is still there, byte for byte.
    expect(graded).toContain(agx);
    const custom = /vec3 CustomToneMapping\( vec3 color \) \{[\s\S]*?\n\}/.exec(graded)?.[0] ?? '';
    // The hook is AgX's own text with the look in the look's place and nothing else changed.
    expect(custom.replace('\n\tcolor = oylLook( color );', '')).toBe(
      agx.replace('vec3 AgXToneMapping(', 'vec3 CustomToneMapping('),
    );
    expect(custom).toContain(
      'color = agxDefaultContrastApprox( color );\n\tcolor = oylLook( color );\n\tcolor = AgXOutsetMatrix * color;',
    );
    // Declared once, after what it reads and before the hook that calls it.
    expect(graded.split('vec3 CustomToneMapping(')).toHaveLength(2);
    expect(graded.indexOf('vec3 oylLook(')).toBeGreaterThan(graded.indexOf(agx));
    expect(graded.indexOf('vec3 oylLook(')).toBeLessThan(graded.indexOf('vec3 CustomToneMapping('));
    // Written twice, it is written once.
    expect(gradedToneMapping(graded)).toBe(graded);
  });

  it('is what a program compiled now reads: the renderer’s module installed it as it loaded', () => {
    const { shipped, installed } = toneMappingChunks();
    expect(shipped).toContain('vec3 CustomToneMapping( vec3 color ) { return color; }');
    expect(shipped).not.toContain('oylLook');
    expect(installed).toBe(gradedToneMapping(shipped));
    expect(installed).toContain('color = oylLook( color );');
  });

  it('refuses a chunk whose AgX, look’s place or hook has moved', () => {
    expect(() =>
      gradedToneMapping('vec3 CustomToneMapping( vec3 color ) { return color; }'),
    ).toThrow(/no AgXToneMapping/);
    expect(() =>
      gradedToneMapping(THREE_CHUNK.replace('color = agxDefaultContrastApprox( color );', '')),
    ).toThrow(/no place to go/);
    expect(() =>
      gradedToneMapping(
        THREE_CHUNK.replace('vec3 CustomToneMapping( vec3 color ) { return color; }', ''),
      ),
    ).toThrow(/no CustomToneMapping/);
  });
});

describe('AgX on the CPU — #4639', () => {
  /** Every number literal of a piece of GLSL, in order. */
  const numbers = (source: string): number[] =>
    [...source.replaceAll('vec3', '').matchAll(/-\s*\d[\d.]*(?:e-?\d+)?|\d[\d.]*(?:e-?\d+)?/g)].map(
      (match) => Number(match[0].replace(/\s+/g, '')),
    );
  const between = (from: string, to: string): string => {
    const start = THREE_CHUNK.indexOf(from);
    const end = THREE_CHUNK.indexOf(to, start);
    if (start < 0 || end < 0) throw new Error(`three’s chunk has no ${from}`);
    return THREE_CHUNK.slice(start + from.length, end);
  };

  it('holds the matrices, the range and the curve three ships', () => {
    expect(numbers(between('LINEAR_SRGB_TO_LINEAR_REC2020 = mat3(', ');'))).toEqual([
      ...AGX.toRec2020,
    ]);
    expect(numbers(between('LINEAR_REC2020_TO_LINEAR_SRGB = mat3(', ');'))).toEqual([
      ...AGX.toSrgb,
    ]);
    expect(numbers(between('AgXInsetMatrix = mat3(', ');'))).toEqual([...AGX.inset]);
    expect(numbers(between('AgXOutsetMatrix = mat3(', ');'))).toEqual([...AGX.outset]);
    expect(numbers(between('const float AgxMinEv =', ';'))).toEqual([AGX.minEv]);
    expect(numbers(between('const float AgxMaxEv =', ';'))).toEqual([AGX.maxEv]);
    // `+ 15.5 * x4 * x2 - 40.14 * x4 * x …`: the coefficient leads each term.
    const curve = between('return + 15.5', ';');
    const coefficients = [15.5, ...numbers(curve).filter((value) => ![2, 4].includes(value))];
    expect(coefficients).toEqual([...AGX.curve]);
    expect(AGX_WHITE_INPUT).toBe(2 ** AGX.maxEv);
  });

  it('draws black as black, more light as brighter, and its white input as white', () => {
    expect(luminance(agxToneMapped([0, 0, 0], 1, false))).toBeLessThan(0.001);
    let before = -1;
    for (const value of [0.01, 0.05, 0.18, 0.5, 1, 4, 16]) {
      const drawn = luminance(agxToneMapped([value, value, value], 1, false));
      expect(drawn).toBeGreaterThan(before);
      before = drawn;
    }
    expect(luminance(agxToneMapped([20, 20, 20], 1, false))).toBeGreaterThan(0.97);
    // A middle grey lands near the middle of the display's range, which is what AgX is for.
    const grey = luminance(agxToneMapped([MIDDLE_GREY, MIDDLE_GREY, MIDDLE_GREY], 1, false));
    expect(grey).toBeGreaterThan(0.12);
    expect(grey).toBeLessThan(0.3);
  });

  it('solves the exposure at which the graded middle grey is as bright as the ungraded one', () => {
    const grey: LinearColour = [MIDDLE_GREY, MIDDLE_GREY, MIDDLE_GREY];
    const before = luminance(agxToneMapped(grey, 1, false));
    // The grade alone darkens it, which is why the weather's frames need the exposure.
    expect(luminance(agxToneMapped(grey, 1, true))).toBeLessThan(before * 0.9);
    expect(luminance(agxToneMapped(grey, GRADE_NEUTRAL_EXPOSURE, true))).toBeCloseTo(before, 9);
    expect(GRADE_NEUTRAL_EXPOSURE).toBeGreaterThan(1.1);
    expect(GRADE_NEUTRAL_EXPOSURE).toBeLessThan(1.6);
    expect(WEATHER_LIGHT.exposure).toBe(GRADE_NEUTRAL_EXPOSURE);
  });
});

describe('the road’s colour from its photograph — #4639', () => {
  /** A warm grey, as an asphalt photograph's mean is. */
  const ASPHALT: LinearColour = [0.21, 0.2, 0.185];

  it('is the GLSL three is handed', () => {
    const tarmac = glslFunction(TARMAC_GLSL, 'oylTarmac');
    for (const tint of [ROAD_COLOUR, ROAD_COLOUR_STEEPEST_CLIMB, ROAD_COLOUR_STEEPEST_DESCENT]) {
      const drawn = vec3Of(tarmac(linear(tint), ASPHALT));
      const twin = tarmacColour(linear(tint), ASPHALT);
      for (const channel of [0, 1, 2] as const) {
        expect(drawn[channel]).toBeCloseTo(twin[channel], 12);
      }
    }
  });

  it('keeps the tint’s luminance exactly, so the gradient cue’s contrast is what it was', () => {
    const climb = linear(ROAD_COLOUR_STEEPEST_CLIMB);
    const descent = linear(ROAD_COLOUR_STEEPEST_DESCENT);
    for (const tint of [linear(ROAD_COLOUR), climb, descent]) {
      expect(luminance(tarmacColour(tint, ASPHALT))).toBeCloseTo(luminance(tint), 12);
    }
    const ratio = (a: LinearColour, b: LinearColour): number =>
      (luminance(a) + 0.05) / (luminance(b) + 0.05);
    expect(ratio(tarmacColour(descent, ASPHALT), tarmacColour(climb, ASPHALT))).toBeCloseTo(
      ratio(descent, climb),
      12,
    );
  });

  it('takes the photograph’s hue and none of the tint’s', () => {
    const flat = linear(ROAD_COLOUR);
    // The tint is a slate blue: its blue leads its red by half again.
    expect(flat[2] / flat[0]).toBeGreaterThan(1.5);
    const drawn = tarmacColour(flat, ASPHALT);
    expect(drawn[2] / drawn[0]).toBeCloseTo(ASPHALT[2] / ASPHALT[0], 12);
    expect(drawn[1] / drawn[0]).toBeCloseTo(ASPHALT[1] / ASPHALT[0], 12);
    // A different photograph is a different road: nothing here is a constant colour.
    const red = tarmacColour(flat, [0.3, 0.15, 0.1]);
    expect(red[0] / red[2]).toBeCloseTo(3, 12);
  });

  it('draws a photograph with no light in it as black and not as a division by nought', () => {
    expect(tarmacColour(linear(ROAD_COLOUR), [0, 0, 0])).toEqual([0, 0, 0]);
  });
});

describe('the tarmac’s tone — #4639', () => {
  it('is the GLSL three is handed, and fades with distance', () => {
    const tone = glslFunction(TARMAC_TONE_GLSL, 'oylTarmacTone');
    for (const [macro, near] of [
      [0, 1],
      [1, 1],
      [0.5, 1],
      [0.8, 0.4],
      [0.2, 0],
    ] as const) {
      expect(tone(macro, near)).toBeCloseTo(tarmacTone(macro, near), 12);
    }
    expect(tarmacTone(0, 1)).toBeCloseTo(-TARMAC_TONE_SHARE, 12);
    expect(tarmacTone(1, 1)).toBeCloseTo(TARMAC_TONE_SHARE, 12);
    expect(tarmacTone(0.5, 1)).toBeCloseTo(0, 12);
    expect(tarmacTone(1, 0)).toBe(0);
  });

  it('fits inside the wear’s clamp, which is what keeps the gradient cue', () => {
    expect(TARMAC_TONE_SHARE).toBeGreaterThan(0);
    expect(TARMAC_TONE_SHARE).toBeLessThanOrEqual(MAXIMUM_WEAR_SHARE);
  });
});

describe('the grass’s tone and the worn verge — #4639', () => {
  it('is the GLSL three is handed', () => {
    const tone = glslFunction(GRASS_TONE_GLSL, 'oylGrassTone');
    const verge = glslFunction(WORN_VERGE_GLSL, 'oylWornVerge');
    const ground = glslFunction(WORN_VERGE_GLSL, 'oylWornGround');
    for (const macro of [0, 0.25, 0.5, 1]) {
      const drawn = vec3Of(tone(macro));
      const twin = grassTone(macro);
      for (const channel of [0, 1, 2] as const) {
        expect(drawn[channel]).toBeCloseTo(twin[channel], 12);
      }
    }
    for (const [fromEdge, breakup, slush] of [
      [0, 1, 0],
      [0.9, 0.5, 0],
      [2, 0.3, 0],
      [2, 0.3, 0.5],
      [3.2, 1, 0],
      [10, 1, 0],
    ] as const) {
      expect(verge(fromEdge, breakup, slush)).toBeCloseTo(wornVerge(fromEdge, breakup, slush), 12);
    }
    const grass: LinearColour = [0.12, 0.25, 0.08];
    for (const worn of [0, 0.3, WORN_VERGE_SHARE]) {
      const drawn = vec3Of(ground(grass, worn));
      const twin = wornGround(grass, worn);
      for (const channel of [0, 1, 2] as const) {
        expect(drawn[channel]).toBeCloseTo(twin[channel], 12);
      }
    }
  });

  it('varies the grass about the route’s own colour and does not move it', () => {
    for (const channel of [0, 1, 2] as const) {
      expect((GRASS_TONE_LUSH[channel] + GRASS_TONE_DRY[channel]) / 2).toBeCloseTo(1, 12);
    }
    expect(grassTone(0.5)).toEqual([1, 1, 1]);
    expect(luminance(grassTone(0))).toBeLessThan(1);
    expect(luminance(grassTone(1))).toBeGreaterThan(1);
  });

  it('wears the grass most at the verge’s edge, never past the band, and not under slush', () => {
    const [from, to] = WORN_VERGE_METRES;
    expect(wornVerge(from, 1, 0)).toBeCloseTo(WORN_VERGE_SHARE, 12);
    expect(wornVerge(0, 1, 0)).toBeCloseTo(WORN_VERGE_SHARE, 12);
    expect(wornVerge((from + to) / 2, 1, 0)).toBeCloseTo(WORN_VERGE_SHARE / 2, 12);
    expect(wornVerge(to, 1, 0)).toBe(0);
    expect(wornVerge(to + 5, 1, 0)).toBe(0);
    // Broken up, never bare everywhere, and never gone where the noise is low.
    expect(wornVerge(from, 0, 0)).toBeCloseTo(WORN_VERGE_SHARE * 0.55, 12);
    expect(wornVerge(from, 1, 1)).toBe(0);
  });

  it('turns worn grass toward dry earth: less green and less blue for the red it has', () => {
    const grass: LinearColour = [0.12, 0.25, 0.08];
    expect(wornGround(grass, 0)).toEqual(grass);
    const worn = wornGround(grass, WORN_VERGE_SHARE);
    expect(worn[0]).toBeGreaterThan(grass[0]);
    expect(worn[1] / worn[0]).toBeLessThan(grass[1] / grass[0]);
    expect(worn[2] / worn[0]).toBeLessThan(grass[2] / grass[0]);
  });
});

/* ----------------------------------------------------------------------------
 * The programs three is handed. A texture nothing reads stands for each map:
 * `onBeforeCompile` is run over the chunks the surfaces' injections replace.
 * -------------------------------------------------------------------------- */

type RoadTexture = Parameters<typeof photographicRoadMaterial>[0];
type GroundBlend = NonNullable<Parameters<typeof photographicGroundMaterial>[4]>;
const texture = (): RoadTexture => ({}) as RoadTexture;

const FRAGMENT = [
  '#include <common>',
  '#include <normalmap_pars_fragment>',
  '#include <fog_pars_fragment>',
  'void main() {',
  '#include <map_fragment>',
  '#include <color_fragment>',
  '#include <alphamap_fragment>',
  '#include <roughnessmap_fragment>',
  '#include <normal_fragment_begin>',
  '#include <normal_fragment_maps>',
  '#include <lights_physical_fragment>',
  '#include <fog_fragment>',
  '}',
].join('\n');
const VERTEX = [
  '#include <common>',
  '#include <fog_pars_vertex>',
  'void main() {',
  '#include <begin_vertex>',
  '#include <uv_vertex>',
  '#include <fog_vertex>',
  '}',
].join('\n');

function compiled(material: {
  onBeforeCompile: unknown;
  customProgramCacheKey: () => string;
  dispose: () => void;
}): { readonly fragment: string; readonly key: string } {
  const shader = { vertexShader: VERTEX, fragmentShader: FRAGMENT, uniforms: {}, defines: {} };
  (material.onBeforeCompile as (s: typeof shader) => void)(shader);
  const key = material.customProgramCacheKey();
  material.dispose();
  return { fragment: shader.fragmentShader, key };
}

const road = (worn = true, bounded = true, tarmacHue = true, varied = true) =>
  compiled(photographicRoadMaterial(texture(), texture(), worn, bounded, tarmacHue, varied));

const ALL_SURFACES = {
  verge: { colour: texture(), normal: texture() },
  rock: { colour: texture(), normal: texture() },
  crag: { colour: texture(), normal: texture() },
  treeLine: { value: 123 },
} satisfies GroundBlend;

const ground = (blend: GroundBlend | undefined, varied = true) =>
  compiled(
    photographicGroundMaterial(
      texture(),
      texture(),
      { value: 90 },
      { value: 1 },
      blend,
      true,
      varied,
    ),
  );

/** The ground's program with the uniforms it was handed — #4710. */
const snowed = (
  blend: GroundBlend | undefined,
  varied = true,
): {
  readonly vertex: string;
  readonly fragment: string;
  readonly uniforms: Record<string, { value: unknown } | undefined>;
} => {
  const material = photographicGroundMaterial(
    texture(),
    texture(),
    { value: 90 },
    { value: 1 },
    blend,
    true,
    varied,
  );
  const shader = {
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    uniforms: {} as Record<string, { value: unknown } | undefined>,
    defines: {},
  };
  (material.onBeforeCompile as unknown as (s: typeof shader) => void)(shader);
  material.dispose();
  return {
    vertex: shader.vertexShader,
    fragment: shader.fragmentShader,
    uniforms: shader.uniforms,
  };
};

describe('the road’s program — #4639', () => {
  it('draws the tint in the photograph’s hue with the function this file’s twin matches', () => {
    const { fragment } = road();
    const tarmac = glslFunction(fragment, 'oylTarmac');
    const tint = linear(ROAD_COLOUR);
    const mean: LinearColour = [0.21, 0.2, 0.185];
    const drawn = vec3Of(tarmac(tint, mean));
    const twin = tarmacColour(tint, mean);
    for (const channel of [0, 1, 2] as const) expect(drawn[channel]).toBeCloseTo(twin[channel], 12);
  });

  it('reads the mean the grain already read, after the vertex tint and before the wear, and spares the paint', () => {
    const { fragment } = road();
    // The mean is the photograph's smallest mip, read once, for the grain and the hue.
    expect(fragment.split('textureLod(map, vec2(0.5), 16.0)')).toHaveLength(2);
    expect(fragment).toContain('oylRoadMean = oylMeanTexel;');
    const tinted = fragment.indexOf('#include <color_fragment>');
    const hued = fragment.indexOf(
      'diffuseColor.rgb = mix(oylTarmac(diffuseColor.rgb, oylRoadMean), diffuseColor.rgb, oylPainted);',
    );
    const worn = fragment.indexOf('float oylTrackShare = 0.0;');
    expect(tinted).toBeGreaterThan(-1);
    expect(hued).toBeGreaterThan(tinted);
    expect(worn).toBeGreaterThan(hued);
    // Paint is told from tarmac as the wear tells it: by the vertex colour's luminance.
    expect(fragment).toContain(
      'float oylPainted = smoothstep(0.35, 0.55, dot(vColor.rgb, vec3(0.2126, 0.7152, 0.0722)));',
    );
  });

  it('adds the tarmac’s tone to the wear before the wear’s clamp, so the clamp still bounds the carriageway', () => {
    const { fragment } = road();
    const tone = fragment.indexOf('oylWorn += oylTarmacTone(');
    const clamp = fragment.indexOf(
      `clamp(oylWorn, -${String(MAXIMUM_WEAR_SHARE)}, ${String(MAXIMUM_WEAR_SHARE)})`,
    );
    expect(tone).toBeGreaterThan(-1);
    expect(clamp).toBeGreaterThan(tone);
    expect(glslFunction(fragment, 'oylTarmacTone')(1, 1)).toBeCloseTo(TARMAC_TONE_SHARE, 12);
    // Switched off with the rest of the wear by the wear's own switch.
    expect(fragment).toMatch(/oylToneNear\) \* roadWear;/);
  });

  it('fades the tarmac’s tone by the depth as three hands it over, not negated again — #4723', () => {
    // `vViewPosition.z` is the metres in front of the camera ("reads a depth
    // that grows in front of the camera" below holds three to that). Negated,
    // it is under the fade's start for everything on screen.
    expect(road().fragment).toContain(
      `float oylToneNear = 1.0 - smoothstep(${String(TARMAC_TONE_FADE_METRES[0])}.0, ${String(TARMAC_TONE_FADE_METRES[1])}.0, vViewPosition.z);`,
    );
  });

  it('builds each part out of the program when it is off, under a key of its own', () => {
    const drawn = road();
    const noHue = road(true, true, false, true);
    const noTone = road(true, true, true, false);
    const bare = road(true, true, false, false);
    expect(noHue.fragment).not.toContain('oylTarmac(');
    expect(noHue.fragment).not.toContain('oylRoadMean');
    expect(noHue.fragment).toContain('oylTarmacTone(');
    expect(noTone.fragment).not.toContain('oylTarmacTone');
    expect(noTone.fragment).toContain('oylTarmac(');
    expect(bare.fragment).not.toContain('oylTarmac');
    expect(new Set([drawn.key, noHue.key, noTone.key, bare.key]).size).toBe(4);
    // The road before #4639 is the program it was, under the key it had, but
    // for its paint's noise, which every worn road reads off #4688's table,
    // and the light of its place, on a road without the ground's own (#4641).
    expect(bare.key).toBe(
      'oyl-photographic-road-worn|oyl-noise-table|oyl-texture-lod-bias|oyl-atmosphere|oyl-place',
    );
    // With no wear there is no tone to add: the same program whatever is asked.
    expect(road(false, true, true, true).key).toBe(road(false, true, true, false).key);
    expect(road(false, true, true, true).fragment).not.toContain('oylTarmacTone');
    expect(road(false, true, true, true).fragment).toContain('oylTarmac(');
  });
});

describe('the ground’s program — #4639', () => {
  it('varies and wears the grass with the functions this file’s twins match', () => {
    const { fragment } = ground(ALL_SURFACES);
    expect(vec3Of(glslFunction(fragment, 'oylGrassTone')(0.5))).toEqual([1, 1, 1]);
    expect(glslFunction(fragment, 'oylWornVerge')(WORN_VERGE_METRES[0], 1, 0)).toBeCloseTo(
      WORN_VERGE_SHARE,
      12,
    );
    expect(fragment).toContain(
      'diffuseColor.rgb = oylWornGround(diffuseColor.rgb, oylWornVerge(oylFromRoad, oylBreakup, oylVergeSlush * oylSnowShare));',
    );
    expect(fragment).toContain(
      'diffuseColor.rgb *= oylGrassTone(mix(0.5, oylMacro, oylToneNear));',
    );
  });

  it('fades the grass’s tone by the depth as three hands it over, not negated again — #4723', () => {
    expect(ground(ALL_SURFACES).fragment).toContain(
      `float oylToneNear = 1.0 - smoothstep(${String(GRASS_TONE_FADE_METRES[0])}.0, ${String(GRASS_TONE_FADE_METRES[1])}.0, vViewPosition.z);`,
    );
  });

  it('fades the worn verge’s break-up by the depth as three hands it over, not negated again, between the pair the browser gate’s probe reads — #4723, #4766', () => {
    expect(ground(ALL_SURFACES).fragment).toContain(
      `float oylBreakup = mix(0.5, oylNoise(vOylGround.xz * 0.9), 1.0 - smoothstep(${String(VERGE_BREAKUP_FADE_METRES[0])}.0, ${String(VERGE_BREAKUP_FADE_METRES[1])}.0, vViewPosition.z));`,
    );
    expect(VERGE_BREAKUP_FADE_METRES[1]).toBeGreaterThan(VERGE_BREAKUP_FADE_METRES[0]);
  });

  it('reads the ground’s photograph once a fragment and its mean once: the far sample that was never drawn is not read — #4723', () => {
    const plain = ground({ treeLine: { value: 123 } }).fragment;
    // #4740: a grass laid in pieces reads it by its own slopes as well, on a
    // fragment that did not read it already or is at a cut.
    const pieces = ground(ALL_SURFACES).fragment;
    // Every read of `map`, however it is spelt: the near one and the mean.
    expect(plain.match(/\btexture(?:2D|Lod|Grad)?\(\s*map\s*,/g)).toHaveLength(2);
    expect(pieces.match(/\btexture(?:2D|Lod|Grad)?\(\s*map\s*,/g)).toEqual([
      'texture(map,',
      'texture(map,',
      'textureGrad(map,',
      'textureLod(map,',
    ]);
    // The first two are the two arms of one `#ifdef`.
    const arms = pieces.split('texture(map,')[1] ?? '';
    expect(arms).toContain('#else');
    for (const fragment of [plain, pieces]) {
      expect(fragment).toContain('vec3 oylTexel = oylNear;');
      expect(fragment).not.toContain('oylFar');
    }
  });

  it('does both to the GRASS: before the verge’s gravel, the rock and the parks’ paint are mixed in over it', () => {
    const { fragment } = ground(ALL_SURFACES);
    const varied = fragment.indexOf('diffuseColor.rgb *= oylGrassTone(');
    const worn = fragment.indexOf('diffuseColor.rgb = oylWornGround(');
    const mixed = fragment.indexOf(
      'diffuseColor.rgb = diffuseColor.rgb * (1.0 - oylOther) + oylSurfaces;',
    );
    expect(varied).toBeGreaterThan(fragment.indexOf('#include <color_fragment>'));
    expect(worn).toBeGreaterThan(varied);
    expect(mixed).toBeGreaterThan(worn);
  });

  it('builds both out of the program when the variation is off, under the key the ground had', () => {
    const drawn = ground(ALL_SURFACES);
    const plain = ground(ALL_SURFACES, false);
    expect(plain.fragment).not.toContain('oylGrassTone');
    expect(plain.fragment).not.toContain('oylWornVerge');
    expect(plain.fragment).not.toContain('oylWornGround');
    expect(plain.key).not.toBe(drawn.key);
    expect(plain.key).toMatch(/^oyl-photographic-ground-blended\|oyl-surface-detail-ground/);
    // A ground built without its blend has no verge to wear and no varying to read.
    const unblended = ground({ treeLine: { value: 123 } });
    expect(unblended.fragment).not.toContain('oylGrassTone');
    expect(unblended.key).toBe(ground({ treeLine: { value: 123 } }, false).key);
  });
});

describe('the road’s worn edge — #4642', () => {
  it('moves the line where grass meets the verge in and out by a noise, 0.4 m either way at the most', () => {
    const wobble = glslFunction(EDGE_WEAR_GLSL, 'oylEdgeWobble');
    for (const noise of [0, 0.2, 0.5, 0.8, 1]) {
      for (const wear of [0, 0.5, 1]) {
        expect(wobble(noise, wear) as number).toBeCloseTo(edgeWobble(noise, wear), 12);
      }
    }
    // The noise's mean leaves the line where it was; its ends move it the stated width.
    expect(edgeWobble(0.5, 1)).toBe(0);
    expect(edgeWobble(1, 1)).toBeCloseTo(EDGE_WOBBLE_METRES, 12);
    expect(edgeWobble(0, 1)).toBeCloseTo(-EDGE_WOBBLE_METRES, 12);
    expect(EDGE_WOBBLE_METRES).toBe(0.4);
    // ⚠️ On a frame that draws no ground cover it moves nothing, whatever the noise.
    for (const noise of [0, 0.3, 1]) expect(Math.abs(edgeWobble(noise, 0))).toBe(0);
    // Past the band the noise is not read at all, so the grass there must be
    // grass on both sides of the band's end: the verge's own blend, moved the
    // most the wobble moves it, ends inside the band.
    expect(VERGE_BLEND_METRES[1] + EDGE_WOBBLE_METRES).toBeLessThan(EDGE_BAND_METRES);
  });

  it('tints the verge to soil, lighter and darker by the same noise, and not at all under slush or snow', () => {
    const soil = glslFunction(EDGE_WEAR_GLSL, 'oylEdgeSoil');
    for (const noise of [0, 0.4, 0.5, 0.6, 1]) {
      for (const [slush, snow] of [
        [0, 0],
        [0.5, 0],
        [0, 0.7],
        [1, 1],
      ] as const) {
        for (const wear of [0, 1]) {
          expect(soil(noise, slush, snow, wear) as number).toBeCloseTo(
            edgeSoil(noise, slush, snow, wear),
            12,
          );
        }
      }
    }
    // "A little soil", in bays: all of its share where the noise is low and
    // the grass stands back, none where it is high and the grass comes up to
    // the tarmac, and half at the noise's mean, which is what distance fades it to.
    const [bay, grass] = EDGE_SOIL_NOISE;
    expect(edgeSoil(0, 0, 0, 1)).toBeCloseTo(EDGE_SOIL_SHARE, 12);
    expect(edgeSoil(bay, 0, 0, 1)).toBeCloseTo(EDGE_SOIL_SHARE, 12);
    expect(edgeSoil(0.5, 0, 0, 1)).toBeCloseTo(EDGE_SOIL_SHARE / 2, 12);
    expect(edgeSoil(grass, 0, 0, 1)).toBe(0);
    expect(edgeSoil(1, 0, 0, 1)).toBe(0);
    // The bay the soil is in is the bay the grass leaves: where there is soil the line has moved OUT.
    expect(edgeWobble(bay, 1)).toBeLessThan(0);
    expect(edgeWobble(grass, 1)).toBeGreaterThan(0);
    // Never all of it: the verge keeps something of the route's own ground colour.
    expect(EDGE_SOIL_SHARE).toBeLessThan(1);
    // Snow and slush cover it, whichever is the more; and no cover, no soil.
    expect(edgeSoil(0, 1, 0, 1)).toBe(0);
    expect(edgeSoil(0, 0, 1, 1)).toBe(0);
    expect(edgeSoil(0, 0.5, 0.2, 1)).toBeCloseTo(EDGE_SOIL_SHARE * 0.5, 12);
    expect(Math.abs(edgeSoil(0, 0, 0, 0))).toBe(0);
    // Soil: a brown, darker than a grass and redder than it is green.
    expect(EDGE_SOIL[0]).toBeGreaterThan(EDGE_SOIL[1]);
    expect(EDGE_SOIL[1]).toBeGreaterThan(EDGE_SOIL[2]);
    expect(EDGE_WEAR_GLSL).toContain(
      `const vec3 oylEdgeSoilColour = vec3( ${EDGE_SOIL.map((channel) => String(channel)).join(', ')} );`,
    );
  });

  it('runs both in the ground’s program behind one uniform, the worn share worked out after the verge’s own line and before it is read', () => {
    const { fragment, uniforms } = snowed(ALL_SURFACES);
    expect(fragment).toContain('uniform float oylEdgeWear;');
    // Off until a frame draws ground cover.
    expect(uniforms['oylEdgeWear']).toEqual({ value: 0 });
    // Every ground shares the one uniform the view writes.
    expect(snowed(ALL_SURFACES).uniforms['oylEdgeWear']).toBe(uniforms['oylEdgeWear']);
    expect(glslFunction(fragment, 'oylEdgeWobble')(1, 1)).toBeCloseTo(EDGE_WOBBLE_METRES, 12);
    const gate = fragment.indexOf(
      `if (oylEdgeWear > 0.0 && oylFromEdge < ${String(EDGE_BAND_METRES)}) {`,
    );
    // ⚠️ The verge's own line is left as it was, and the worn share is the
    // same line again with the wobble in it: written as a term of the one
    // line, the UNWORN ground was a different sum to the compiler (1 to 6
    // pixels of a frame one step of 255 away from the base build's).
    const [from, to] = VERGE_BLEND_METRES;
    const own = `float oylVerge = (1.0 - smoothstep(${String(from)}, ${String(to)}, oylFromEdge)) * groundShares.x;`;
    const worn = `oylVerge = (1.0 - smoothstep(${String(from)}, ${String(to)}, oylFromEdge + oylEdgeWobble(oylEdgeNoise, oylEdgeWear))) * groundShares.x;`;
    const share = fragment.indexOf(own);
    const moved = fragment.indexOf(worn);
    expect(share).toBeGreaterThan(fragment.indexOf('float oylFromEdge = abs(vFields.y)'));
    expect(gate).toBeGreaterThan(share);
    expect(moved).toBeGreaterThan(gate);
    // And before anything reads the verge's share.
    expect(fragment.indexOf('oylVerge', moved + worn.length)).toBeGreaterThan(moved);
    expect(fragment.slice(share + own.length, gate)).not.toContain('oylVerge');
    expect(fragment).not.toContain('oylFromEdge +=');
    // Two octaves of the ground's own noise, faded to its mean with distance
    // by the depth as three hands it over (#4723), as the worn verge's is.
    const [bays, ragged] = EDGE_NOISE_SCALES;
    expect(fragment).toContain(`oylNoise(vOylGround.xz * ${String(bays)} + 11.7)`);
    expect(fragment).toContain(`oylNoise(vOylGround.xz * ${String(ragged)} + 3.1)`);
    expect(EDGE_NOISE_SHARE).toBeGreaterThan(0.5);
    expect(fragment).toContain(
      `1.0 - smoothstep(${String(EDGE_FADE_METRES[0])}.0, ${String(EDGE_FADE_METRES[1])}.0, vViewPosition.z));`,
    );
    expect(EDGE_FADE_METRES).toEqual(VERGE_BREAKUP_FADE_METRES);
    // The soil is the VERGE's term alone, after the winter's slush is in it.
    const slushed = fragment.indexOf(
      'vec3 oylVergeWorld = oylSlushedVerge(oylGroundWorld, oylVergeSlush * oylSnowShare);',
    );
    const soiled = fragment.indexOf(
      'if (oylEdgeWear > 0.0) oylVergeWorld = mix(oylVergeWorld, oylEdgeSoilColour, oylEdgeSoil(oylEdgeNoise, oylVergeSlush * oylSnowShare, oylSnowHere, oylEdgeWear));',
    );
    expect(soiled).toBeGreaterThan(slushed);
    expect(fragment.indexOf('* (oylVergeWorld * oylVergeTexel * oylVergeShare')).toBeGreaterThan(
      soiled,
    );
  });

  it('is not in the program at all with the variation off, and in neither is anything outside the uniform’s gate', () => {
    const plain = snowed(ALL_SURFACES, false).fragment;
    expect(plain).not.toContain('oylEdgeWobble');
    expect(plain).not.toContain('oylEdgeSoil');
    expect(plain).not.toContain('oylFromEdge + ');
    // ⚠️ "With it off the picture is today's": every statement of the worn
    // edge is inside `if (oylEdgeWear > 0.0 …)`, so at nought the program
    // computes what it did. Two uses of each function's name: its
    // definition, and the one gated call.
    const drawn = snowed(ALL_SURFACES).fragment;
    for (const name of ['oylEdgeWobble', 'oylEdgeSoil']) {
      const uses = drawn.split('\n').filter((line) => line.includes(`${name}(`));
      expect(uses, name).toHaveLength(2);
    }
    // The soil's one call is on the gate's own line.
    expect(drawn).toMatch(
      /\n\s*if \(oylEdgeWear > 0\.0\) oylVergeWorld = mix\(oylVergeWorld, oylEdgeSoilColour, oylEdgeSoil\(/,
    );
    const body = drawn.slice(drawn.indexOf('if (oylEdgeWear > 0.0 && oylFromEdge <'));
    const block = body.slice(0, body.indexOf('}') + 1);
    expect(block).toContain('oylEdgeNoise = mix(0.5,');
    expect(block).toContain('oylFromEdge + oylEdgeWobble(');
    // The noise the soil reads is only ever written inside that block.
    expect(drawn.match(/oylEdgeNoise = /g)).toHaveLength(2);
    expect(drawn).toContain('float oylEdgeNoise = 0.5;');
  });
});

describe('the ground under snow — #4710', () => {
  const NEAR: LinearColour = [0.31, 0.42, 0.18];
  const BLENDED: LinearColour = [0.27, 0.38, 0.2];
  const MEAN: LinearColour = [0.25, 0.36, 0.16];

  it('is the grass’s own texel and tone with no snow, to the last digit', () => {
    for (const faded of [0, 0.4, 1]) {
      expect(snowedTexel(BLENDED, NEAR, MEAN, faded, 0)).toEqual(BLENDED);
    }
    for (const macro of [0, 0.3, 1]) {
      expect(snowedTone(grassTone(macro), macro, 0)).toEqual(grassTone(macro));
    }
    expect(
      vec3Of(glslFunction(SNOWED_TEXEL_GLSL, 'oylSnowedTexel')(BLENDED, NEAR, MEAN, 0.4, 0)),
    ).toEqual(BLENDED);
    expect(vec3Of(glslFunction(SNOWED_TONE_GLSL, 'oylSnowedTone')(grassTone(0.3), 0.3, 0))).toEqual(
      grassTone(0.3),
    );
  });

  it('under full snow is the photograph’s mean, lit as the near grain is beside the camera and plain beyond: no patch left to repeat', () => {
    const beside = snowedTexel(BLENDED, NEAR, MEAN, 0, 1);
    // The grain's light and dark is kept whole beside the camera.
    expect(luminance(beside)).toBeCloseTo(luminance(NEAR), 12);
    const far = snowedTexel(BLENDED, NEAR, MEAN, 1, 1);
    expect(far).toEqual(MEAN);
    // What the ground is multiplied by there: the texel over the mean, 1 in every channel.
    far.forEach((channel, index) => expect(channel / (MEAN[index] as number)).toBe(1));
    // Part snow is part of each.
    const half = snowedTexel(BLENDED, NEAR, MEAN, 1, 0.5);
    half.forEach((channel, index) =>
      expect(channel).toBeCloseTo(((BLENDED[index] as number) + (MEAN[index] as number)) / 2, 12),
    );
  });

  it('gives the snow none of the grass’s colour: what it is multiplied by is one number in all three channels — #4728', () => {
    // A blade greener than the mean, and the earth between redder: on grass
    // each is drawn in its own colour, which on white was green and pink.
    const BLADE: LinearColour = [0.2, 0.6, 0.1];
    const EARTH: LinearColour = [0.45, 0.3, 0.2];
    const over = (texel: LinearColour): number[] =>
      texel.map((channel, index) => channel / (MEAN[index] as number));
    for (const near of [BLADE, EARTH, NEAR]) {
      // The control: as the grass draws it, the three channels disagree.
      const grass = over(near);
      expect(Math.max(...grass) - Math.min(...grass)).toBeGreaterThan(0.1);
      for (const faded of [0, 0.4, 1]) {
        const snow = over(snowedTexel(BLENDED, near, MEAN, faded, 1));
        expect(Math.max(...snow) - Math.min(...snow)).toBeLessThan(1e-12);
        // And that number is the grain's luminance over the mean's, fading to 1.
        const grain = luminance(near) / luminance(MEAN);
        expect(snow[0]).toBeCloseTo(grain * (1 - faded) + faded, 12);
      }
    }
    // Not a flat sheet: a light grain and a dark one are still told apart.
    expect(luminance(snowedTexel(BLENDED, BLADE, MEAN, 0, 1))).toBeGreaterThan(
      luminance(snowedTexel(BLENDED, EARTH, MEAN, 0, 1)) * 1.2,
    );
  });

  it('tones the snow about the world’s own colour, a hollow darker and bluer than a crest', () => {
    for (const channel of [0, 1, 2] as const) {
      expect(snowedTone([9, 9, 9], 0.5, 1)[channel]).toBeCloseTo(1, 12);
      expect((SNOW_TONE_HOLLOW[channel] + SNOW_TONE_CREST[channel]) / 2).toBeCloseTo(1, 12);
    }
    expect(snowedTone(grassTone(0), 0, 1)).toEqual(SNOW_TONE_HOLLOW);
    expect(snowedTone(grassTone(1), 1, 1)).toEqual(SNOW_TONE_CREST);
    expect(luminance(SNOW_TONE_HOLLOW)).toBeLessThan(luminance(SNOW_TONE_CREST));
    expect(SNOW_TONE_HOLLOW[2] / SNOW_TONE_HOLLOW[0]).toBeGreaterThan(
      SNOW_TONE_CREST[2] / SNOW_TONE_CREST[0],
    );
  });

  it('is the GLSL the ground’s program is handed, function for function', () => {
    const { fragment } = snowed(ALL_SURFACES);
    const texel = glslFunction(fragment, 'oylSnowedTexel');
    const tone = glslFunction(fragment, 'oylSnowedTone');
    for (const [faded, snow] of [
      [0.2, 1],
      [0.7, 0.35],
      [1, 1],
    ] as const) {
      const drawn = vec3Of(texel(BLENDED, NEAR, MEAN, faded, snow));
      const twin = snowedTexel(BLENDED, NEAR, MEAN, faded, snow);
      for (const channel of [0, 1, 2] as const)
        expect(drawn[channel]).toBeCloseTo(twin[channel], 12);
    }
    for (const [macro, snow] of [
      [0.1, 1],
      [0.8, 0.35],
    ] as const) {
      const drawn = vec3Of(tone(grassTone(macro), macro, snow));
      const twin = snowedTone(grassTone(macro), macro, snow);
      for (const channel of [0, 1, 2] as const)
        expect(drawn[channel]).toBeCloseTo(twin[channel], 12);
    }
  });

  it('reads the snow from the season’s one uniform, in a ground with its blend and in one without', () => {
    const blended = snowed(ALL_SURFACES);
    const plain = snowed({ treeLine: { value: 123 } });
    for (const { fragment, uniforms } of [blended, plain]) {
      expect(fragment.split('uniform float oylGroundSnow;')).toHaveLength(2);
      expect(uniforms['oylGroundSnow']).toEqual({ value: 0 });
    }
    // One object, which the view that draws writes: every ground follows it.
    expect(plain.uniforms['oylGroundSnow']).toBe(blended.uniforms['oylGroundSnow']);
  });

  it('takes the grain’s colour out on stone too, before the snow and in a branch the grass does not take — #5241', () => {
    for (const { fragment, uniforms } of [
      snowed(ALL_SURFACES),
      snowed({ treeLine: { value: 123 } }),
    ]) {
      expect(uniforms['oylStonyGround']).toEqual({ value: 0 });
      const stone = fragment.indexOf(
        'if (oylStonyGround > 0.0) oylTexel = oylSnowedTexel(oylTexel, oylTexel, oylMean, 0.0, oylStonyGround);',
      );
      expect(stone).toBeGreaterThan(fragment.indexOf('vec3 oylMean = max('));
      expect(stone).toBeLessThan(
        fragment.indexOf('if (oylGroundSnow > 0.0) {\n    float oylSnowFaded'),
      );
      expect(stone).toBeLessThan(fragment.indexOf('diffuseColor.rgb *= oylTexel / oylMean;'));
    }
    // All stone: one number in all three channels, and as light as the grain was.
    const drawn = snowedTexel(BLENDED, BLENDED, MEAN, 0, 1).map(
      (channel, index) => channel / (MEAN[index] as number),
    );
    for (const channel of drawn) {
      expect(channel).toBeCloseTo(luminance(BLENDED) / luminance(MEAN), 12);
    }
  });

  it('fades the grain by the fragment’s depth, between the mean’s read and the multiply, in a branch the grass does not take', () => {
    for (const { fragment } of [snowed(ALL_SURFACES), snowed({ treeLine: { value: 123 } })]) {
      const mean = fragment.indexOf(
        'vec3 oylMean = max(textureLod(map, vec2(0.5), 16.0).rgb, vec3(1e-3));',
      );
      const branch = fragment.indexOf('if (oylGroundSnow > 0.0) {', mean);
      // three's `vViewPosition` is the view position NEGATED: its z is the depth as it is.
      const fade = fragment.indexOf(
        `float oylSnowFaded = smoothstep(${String(SNOW_GRAIN_FADE_METRES[0])}.0, ${String(SNOW_GRAIN_FADE_METRES[1])}.0, vViewPosition.z);`,
      );
      const cut = fragment.indexOf(
        'oylTexel = oylSnowedTexel(oylTexel, oylNear, oylMean, oylSnowFaded, oylSnowLit);',
      );
      const multiplied = fragment.indexOf('diffuseColor.rgb *= oylTexel / oylMean;');
      expect(mean).toBeGreaterThan(-1);
      expect(branch).toBeGreaterThan(mean);
      expect(fade).toBeGreaterThan(branch);
      expect(cut).toBeGreaterThan(fade);
      expect(multiplied).toBeGreaterThan(cut);
      // No texture is read for it: the ground's own reads of its map.
      // #4728: the near one is the rung's biased read, moved down by the snow
      // and by nothing with none; the mean is as it was.
      expect(fragment).toMatch(
        /oylNear = texture\(map, vMapUv, oylTextureLodBias \+ oylSnowGrainLevels \* oylSnowHere\)\.rgb;/,
      );
      expect(fragment.split('uniform float oylSnowGrainLevels;')).toHaveLength(2);
      // #4723: the far sample's read is gone, and the near one is `texture(` now.
      expect(fragment.split('texture2D(map,')).toHaveLength(1);
      expect(fragment.split('textureLod(map,')).toHaveLength(2);
      // And the bias it adds to is the one the rung writes, declared in this program.
      expect(fragment.split('uniform float oylTextureLodBias;')).toHaveLength(2);
    }
    expect(SNOW_GRAIN_FADE_METRES[1]).toBeGreaterThan(SNOW_GRAIN_FADE_METRES[0]);
    // The levels are the season's one uniform, which the view that draws
    // writes for its own drawing buffer and rung: every ground follows it.
    const blended = snowed(ALL_SURFACES).uniforms['oylSnowGrainLevels'];
    expect(blended).toBe(snowed({ treeLine: { value: 123 } }).uniforms['oylSnowGrainLevels']);
    expect(blended?.value).toBe(SNOW_GRAIN_BLUR_LEVELS);
  });

  it('reads the near snow the pictured number of levels down on the pictured frame, and by as much screen on any other — #4728', () => {
    const { pixelsTall, halfTangent } = SNOW_GRAIN_FRAME;
    // The frame the number was pictured on, at a rung with no bias of its own.
    expect(SNOW_GRAIN_BLUR_LEVELS).toBe(3);
    expect(pixelsTall).toBe(800);
    expect(halfTangent).toBeCloseTo(Math.tan((35 * Math.PI) / 180), 12);
    expect(snowGrainBlurLevels(pixelsTall, halfTangent, 0)).toBe(SNOW_GRAIN_BLUR_LEVELS);
    // A display with a pixel ratio of 2: each pixel covers half as much of
    // the photograph, so the same patch on the screen is one level further down.
    expect(snowGrainBlurLevels(2 * pixelsTall, halfTangent, 0)).toBeCloseTo(4, 12);
    expect(snowGrainBlurLevels(pixelsTall / 2, halfTangent, 0)).toBeCloseTo(2, 12);
    // The browser gate's 360-pixel canvas.
    expect(snowGrainBlurLevels(360, halfTangent, 0)).toBeCloseTo(3 + Math.log2(360 / 800), 12);
    // An upright phone's right-angle lens: a pixel covers more ground, so fewer levels.
    expect(snowGrainBlurLevels(pixelsTall, 1, 0)).toBeCloseTo(3 + Math.log2(halfTangent), 12);
    expect(snowGrainBlurLevels(pixelsTall, 1, 0)).toBeLessThan(3);
    // The rung's own bias is taken off, because the program adds this to it:
    // what the near snow is read at is the same on the ladder's floor.
    for (const rungBias of [0, 1, 2.5]) {
      expect(rungBias + snowGrainBlurLevels(1600, halfTangent, rungBias)).toBeCloseTo(4, 12);
    }
    // Never sharper than the rung's own read: a buffer too small to need the
    // blur, and the gate's evened ground with every photograph at its mean.
    expect(snowGrainBlurLevels(50, halfTangent, 0)).toBe(0);
    expect(snowGrainBlurLevels(pixelsTall, halfTangent, 16)).toBe(0);
  });

  it('works the levels out from the page’s height, the display’s pixel ratio, the rung’s scale and the frame’s shape — #4759', () => {
    const page = { widthCssPixels: 1280, heightCssPixels: 800, devicePixelRatio: 1 };
    const rung = { renderScale: 1, textureLodBias: 0 };
    // The frame it was pictured on, and then one thing changed at a time.
    expect(snowGrainLevelsFor(page, rung)).toBeCloseTo(3, 12);
    expect(snowGrainLevelsFor({ ...page, devicePixelRatio: 2 }, rung)).toBeCloseTo(4, 12);
    expect(snowGrainLevelsFor(page, { ...rung, renderScale: 0.5 })).toBeCloseTo(2, 12);
    expect(
      snowGrainLevelsFor({ ...page, devicePixelRatio: 2 }, { ...rung, renderScale: 0.5 }),
    ).toBeCloseTo(3, 12);
    expect(snowGrainLevelsFor(page, { ...rung, textureLodBias: 1 })).toBeCloseTo(2, 12);
    // A whole number of pixels, as three sizes a drawing buffer.
    expect(snowGrainLevelsFor(page, { ...rung, renderScale: 0.70063 })).toBeCloseTo(
      3 + Math.log2(560 / 800),
      12,
    );
    // An upright screen: more pixels tall, through a lens that sees more
    // ground in each, by the camera's own.
    const upright = { widthCssPixels: 800, heightCssPixels: 1280, devicePixelRatio: 1 };
    const wider = verticalHalfTangent(800 / 1280) / verticalHalfTangent(1280 / 800);
    expect(wider).toBeGreaterThan(1);
    expect(snowGrainLevelsFor(upright, rung)).toBeCloseTo(
      3 + Math.log2(1280 / 800) - Math.log2(wider),
      12,
    );
    // Never less than one pixel of either, however the page is laid out.
    expect(bufferPixelRatio(0.01, 0.5)).toBe(0.1);
    expect(bufferPixelRatio(2, 0.75)).toBe(1.5);
    // And a pixel's own width, which the patches of part snow are softened by.
    expect(pixelAcross(page, 1)).toBeCloseTo((2 * verticalHalfTangent(1.6)) / 800, 15);
    expect(pixelAcross({ ...page, devicePixelRatio: 2 }, 0.5)).toBeCloseTo(
      pixelAcross(page, 1),
      15,
    );
  });

  it('is the ground’s program of before where no snow lies in patches: nothing of them is left in it — #4759', () => {
    // What a GLSL compiler sees with `SNOW_PATCHES` not defined, its macros put in.
    const seen = (text: string): string => {
      const out: string[] = [];
      const stack: boolean[] = [];
      for (const line of text.split('\n')) {
        const word = line.trim();
        if (/^#if/.test(word)) stack.push(word !== '#ifdef SNOW_PATCHES');
        else if (word === '#else') stack.push(!(stack.pop() ?? false));
        else if (word === '#endif') stack.pop();
        else if (stack.every(Boolean)) out.push(line);
      }
      return out
        .filter((line) => !line.startsWith('#define oyl'))
        .join('\n')
        .replaceAll('oylVergeSlush * oylSnowShare', 'oylVergeSlush')
        .replaceAll('oylParkSnow * oylSnowShare', 'oylParkSnow')
        .replaceAll(/oylSnow(Here|Lit)\b/g, 'oylGroundSnow')
        .replaceAll('oylGroundTint', 'vColor.rgb');
    };
    const { fragment } = snowed(ALL_SURFACES);
    const before = seen(fragment);
    for (const name of ['oylSnowOver', 'oylBareGround', 'oylSnowPatch', 'vOylSnowEdge']) {
      expect(fragment, name).toContain(name);
      expect(before, name).not.toContain(name);
    }
    expect(before).toContain('#include <color_fragment>');
    expect(before).toContain(
      'oylSnowedTexel(oylTexel, oylNear, oylMean, oylSnowFaded, oylGroundSnow)',
    );
    expect(before).not.toMatch(/oylSnow(Here|Share|Lit)/);
  });

  it('lays the patches first of all the ground does, by the uniforms every ground shares — #4759', () => {
    const { vertex, fragment, uniforms } = snowed(ALL_SURFACES);
    const other = snowed(ALL_SURFACES).uniforms;
    for (const name of [
      'oylSnowOver',
      'oylSnowLine',
      'oylSnowEven',
      'oylSnowPixel',
      'oylBareGround',
      'oylSnowGround',
    ]) {
      expect(uniforms[name], name).toBeDefined();
      expect(uniforms[name], name).toBe(other[name]);
    }
    const laid = fragment.indexOf(
      'diffuseColor.rgb = mix(oylBareGround, oylSnowGround, oylSnowHere);',
    );
    expect(laid).toBeGreaterThan(0);
    expect(fragment.indexOf('oylGroundWorld = diffuseColor.rgb;')).toBeGreaterThan(laid);
    // By the noise off #4688's table, which `snow-patches.test.ts` holds the
    // plants' to, and defined before the patches read it.
    expect(fragment.split('float oylNoise(vec2 p) {')).toHaveLength(2);
    const noise = fragment.indexOf(SURFACE_NOISE_GLSL);
    expect(noise).toBeGreaterThan(-1);
    expect(fragment.indexOf(SNOW_PATCH_MAIN)).toBeGreaterThan(noise);
    // Off the vertices' own answer, worked out by text `snow-patches.test.ts` runs.
    expect(vertex.split(SNOW_SIGHT_PARS)).toHaveLength(2);
    expect(vertex.split(SNOW_SIGHT_VERTEX)).toHaveLength(2);
    expect(vertex.indexOf(SNOW_SIGHT_VERTEX)).toBeGreaterThan(vertex.indexOf(SNOW_SIGHT_PARS));
  });

  it('reads a depth that grows in front of the camera: three hands the fragment its view position negated', () => {
    // A point in front of three's camera has a NEGATIVE view-space z, and the
    // standard material's vertex shader negates it on the way to the fragment.
    // So `vViewPosition.z` is the metres in front of the camera, and a fade
    // that negates it again reads a number under zero and never begins.
    const vertex = readFileSync(
      new URL(
        '../../node_modules/three/src/renderers/shaders/ShaderLib/meshphysical.glsl.js',
        import.meta.url,
      ),
      'utf8',
    );
    expect(vertex.split('vViewPosition = - mvPosition.xyz;')).toHaveLength(2);
    const { fragment } = snowed(ALL_SURFACES);
    const fade = fragment.slice(
      fragment.indexOf('float oylSnowFaded = '),
      fragment.indexOf('oylTexel = oylSnowedTexel(oylTexel, oylNear,'),
    );
    expect(fade).toContain('vViewPosition.z');
    expect(fade).not.toContain('-vViewPosition.z');
    expect(fade).not.toContain('- vViewPosition.z');
  });

  it('tones the snow by the noise the grass’s tone already read, and only where the variation is drawn', () => {
    const { fragment } = snowed(ALL_SURFACES);
    const toned = fragment.indexOf(
      'diffuseColor.rgb *= oylSnowedTone(oylGrassTone(mix(0.5, oylMacro, oylToneNear)), mix(0.5, oylMacro, oylToneNear), oylSnowLit);',
    );
    const grass = fragment.indexOf(
      'diffuseColor.rgb *= oylGrassTone(mix(0.5, oylMacro, oylToneNear));',
    );
    expect(toned).toBeGreaterThan(fragment.indexOf('float oylMacro = '));
    // The grass's own line is the other arm of a branch on the uniform.
    expect(fragment.slice(toned, grass)).toContain('} else {');
    expect(fragment.lastIndexOf('if (oylGroundSnow > 0.0) {', toned)).toBeGreaterThan(
      fragment.indexOf('float oylMacro = '),
    );
    // The snow's tone reads no noise of its own: the one read the grass's tone made.
    const tones = fragment.slice(fragment.indexOf('float oylMacro = '), grass);
    expect(tones.split('oylGrassMacro(')).toHaveLength(2);
    expect(tones).not.toContain('oylNoise(');
    // Without the variation there is no tone, the grass's or the snow's; the grain's fade stays.
    const plain = snowed(ALL_SURFACES, false);
    expect(plain.fragment).not.toContain('oylSnowedTone');
    expect(plain.fragment).toContain('oylSnowedTexel(');
  });
});

describe('the sun’s lamp — #4639', () => {
  it('is lit at the share it is handed, and at exactly the solved intensity with none', () => {
    const lamps = new WorldLamps();
    const sun: SunStyle = { x: 0.3, y: 0.8, z: 0.52, ambient: SUN_AMBIENT_SHARE, direct: 0.7 };
    lamps.apply(sun, 0);
    const solved = lamps.lamps[1].intensity;
    expect(solved).toBeGreaterThan(0);
    lamps.apply(sun, 0, 0xffffff, CLEAR_DAY_LIGHT.sun);
    expect(lamps.lamps[1].intensity).toBeCloseTo(solved * CLEAR_DAY_LIGHT.sun, 12);
    // The ambient lamp is not the sun's: the realistic world's fill is its sky.
    expect(lamps.lamps[0].intensity).toBe(0);
    lamps.apply(sun, 0);
    expect(lamps.lamps[1].intensity).toBe(solved);
  });
});
