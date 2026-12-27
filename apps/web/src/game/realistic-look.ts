// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The realistic world's look on a clear day, as arithmetic: #4639,
 * [ADR 0117](../../../../docs/adr/0117-the-realistic-worlds-clear-day-light-its-grade-and-shade-made-on-the-device.md)
 * (Accepted). Spike 0051 measured each part on the tablet; this is those parts
 * written for every realistic ride.
 *
 * ## Three things, and where each number comes from
 *
 * 1. **The light of a clear day** ({@link CLEAR_DAY_LIGHT}). ADR 0026 D-9
 *    solved the sun and the sky so that a horizontal surface receives what the
 *    stylised world gives it. That is an even light: the sky fills every shadow
 *    to 40 %. A clear day has a stronger sun against a weaker sky. The shares
 *    are spike 0051's, the ones the owner saw, but for the haze's, which is as
 *    thin as `world.ts` allows. They are this project's own numbers and not a
 *    measurement of a sky.
 * 2. **A colour grade inside AgX** ({@link REALISTIC_GRADE}). AgX leaves a place
 *    for a look between its contrast curve and its outset matrix, and writes
 *    its own two looks there as a slope, a power and a saturation. The grade is
 *    one more of those, so it is a few instructions in programs that already
 *    tone-map and no pass of its own.
 * 3. **The road's colour from its photograph** ({@link tarmacColour}). The
 *    road's vertex tint is how a rider reads the climb ahead, and it reads by
 *    luminance alone (`terrain.ts` §`MINIMUM_TINT_CONTRAST_RATIO`). So the
 *    tint keeps its luminance, exactly, and takes its hue from the mean of the
 *    asphalt photograph the road already samples. Nothing is set by eye: a
 *    different photograph is a different road colour.
 *
 * and the surfaces' variation: the tarmac's tone ({@link TARMAC_TONE_SHARE}),
 * the grass's ({@link grassTone}) and the verge worn to dry earth
 * ({@link wornVerge}).
 *
 * ## What it does not change
 *
 * Dusk, rain and an overcast keep the sun, the sky, the haze and the
 * brightness the owner ruled on (`realistic-light.ts`, `weather-look.ts`).
 * {@link realisticSharesIn} hands them {@link WEATHER_LIGHT}: every share 1, no
 * sun through the leaves (#4981: there is none to come through), and
 * the one exposure that puts a mid-grey back where it was before the grade
 * ({@link GRADE_NEUTRAL_EXPOSURE}), solved and not chosen.
 *
 * Each piece of GLSL here is a function, so that a unit test evaluates the
 * text three is handed against its TypeScript twin (`glsl-testing.ts`).
 *
 * Pure: no three, no DOM. `three-renderer.ts` applies what this decides.
 */

import { MINIMUM_HORIZONTAL_SPREAD, verticalHalfTangent } from './camera';
import type { DeliveryWeatherFrame } from './port';
import type { LinearColour } from './realistic-light';
import { CLEAREST_FOG_SHARE } from './world';

/** Rec. 709 luminance of linear RGB, the weights `design/contrast.ts` uses. */
function luminance(colour: LinearColour): number {
  return 0.2126 * colour[0] + 0.7152 * colour[1] + 0.0722 * colour[2];
}

/* ============================================================================
 * THE LIGHT
 * ========================================================================== */

/** How a realistic frame's light departs from ADR 0026 D-9's solved one. */
export interface RealisticShares {
  /** The sun's lamp, as a share of `world.ts`'s direct intensity. */
  readonly sun: number;
  /** The sky's fill (the environment map), as a share of the solved intensity. */
  readonly sky: number;
  /** The same two for the foliage, which the lamps do not reach. */
  readonly leafSun: number;
  readonly leafSky: number;
  /** How much of the sun comes through a near tree's leaves from behind them — #4981, `foliage-light.ts` §`leafThroughGlsl`. */
  readonly leafThrough: number;
  /** The haze, as a share of `world.ts`'s fog density, over its floor. @see thinnedFogDensity */
  readonly fog: number;
  /** The exposure, as a share of `realistic-light.ts` §`REALISTIC_EXPOSURE`. */
  readonly exposure: number;
  /** The sun's colour, packed sRGB, or `undefined` for the weather's own. */
  readonly sunColour: number | undefined;
}

/**
 * The light of a clear day: the sun at **1.5** of its solved intensity and a
 * warm white, the sky's fill at **0.78**, leaves lit **1.35** by the sun and
 * **0.8** by the sky, the haze at **0.68** of its density and the exposure up
 * **6 %**. Spike 0051's step S2, as the owner saw it on 2026-12-22, but for
 * the haze. This project's own numbers, ADR 0117 D-1.
 *
 * ⚠️ **The haze is not the spike's 0.62**, which left the corridor's cut end
 * 0.68 faded at sea level and 0.41 on the highest land, a visible edge. It is
 * the thinnest `world.ts` allows, {@link CLEAREST_FOG_SHARE}, and
 * `world.ts` §`thinnedFogDensity` holds the floor at every altitude.
 *
 * A horizontal surface now receives `0.78 · 0.4 + 1.5 · 0.6 = 1.212` where D-9
 * solved 1. {@link peakLitInput} is what the brightest face comes to.
 */
export const CLEAR_DAY_LIGHT: RealisticShares = {
  sun: 1.5,
  sky: 0.78,
  leafSun: 1.35,
  leafSky: 0.8,
  leafThrough: 1,
  fog: CLEAREST_FOG_SHARE,
  exposure: 1.06,
  sunColour: 0xfffcf6,
};

/** The light as ADR 0026 D-9 solved it: every share 1, the weather's own sun, and none of it through a leaf. */
export const SOLVED_LIGHT: RealisticShares = {
  sun: 1,
  sky: 1,
  leafSun: 1,
  leafSky: 1,
  leafThrough: 0,
  fog: 1,
  exposure: 1,
  sunColour: undefined,
};

/** The colour grade, written as AgX writes its own looks. @see realisticLookGlsl */
export const REALISTIC_GRADE = {
  /** Multiplied in first: a little red in, a little blue out. */
  slope: [1.012, 1, 0.982] as LinearColour,
  /** Then a power: above 1 deepens the mid-tones. */
  power: 1.2,
  /** Then each channel moved away from the luminance by this much. */
  saturation: 1.18,
} as const;

/**
 * The grade's GLSL: `vec3 oylLook( vec3 color )`, applied to AgX's
 * log-encoded colour after its contrast curve. @see gradedToneMapping
 */
export function realisticLookGlsl(): string {
  const { slope, power, saturation } = REALISTIC_GRADE;
  return `vec3 oylLook( vec3 color ) {
	vec3 sloped = pow( max( color * vec3( ${glsl(slope[0])}, ${glsl(slope[1])}, ${glsl(slope[2])} ), vec3( 0.0 ) ), vec3( ${glsl(power)} ) );
	float luma = dot( sloped, vec3( 0.2126, 0.7152, 0.0722 ) );
	return luma + ${glsl(saturation)} * ( sloped - luma );
}`;
}

/** {@link realisticLookGlsl}'s twin. */
export function gradedLook(colour: LinearColour): LinearColour {
  const { slope, power, saturation } = REALISTIC_GRADE;
  const sloped = [0, 1, 2].map((channel) =>
    Math.pow(Math.max((colour[channel] as number) * (slope[channel] as number), 0), power),
  ) as unknown as LinearColour;
  const luma = luminance(sloped);
  return [
    luma + saturation * (sloped[0] - luma),
    luma + saturation * (sloped[1] - luma),
    luma + saturation * (sloped[2] - luma),
  ];
}

/** A number as a GLSL float literal. */
function glsl(value: number): string {
  return Number.isInteger(value) ? `${String(value)}.0` : String(value);
}

/** Where AgX leaves room for a look: the line after which three's own comment says one goes. */
const AGX_LOOK_PLACE = 'color = agxDefaultContrastApprox( color );';

/** three's empty hook for a tone mapping of the application's own. */
const CUSTOM_TONE_MAPPING_STUB = 'vec3 CustomToneMapping( vec3 color ) { return color; }';

/**
 * three's `tonemapping_pars_fragment` chunk with `CustomToneMapping` written
 * as **three's own AgX with the grade in its look's place**: the function's
 * text is taken from the chunk it is handed, renamed, and given one line. So a
 * renderer whose `toneMapping` is `CustomToneMapping` draws AgX graded, one
 * whose `toneMapping` is `AgXToneMapping` draws three's AgX untouched, and
 * nothing of AgX is copied into this repository.
 *
 * `CustomToneMapping` is three's documented hook for exactly this: the chunk
 * ships it as a function that returns its argument, for an application to
 * replace.
 *
 * Throws when the chunk has no AgX, no look's place or no hook: a three
 * upgrade that moved any of them must fail here and not draw an ungraded
 * world in silence. Handed a chunk it has already written, it returns it.
 */
export function gradedToneMapping(chunk: string): string {
  if (chunk.includes('vec3 oylLook(')) return chunk;
  const agx = /vec3 AgXToneMapping\( vec3 color \) \{[\s\S]*?\n\}/.exec(chunk);
  if (agx === null) {
    throw new Error('three’s tone mapping chunk has no AgXToneMapping to grade');
  }
  if (!agx[0].includes(AGX_LOOK_PLACE)) {
    throw new Error('three’s AgX has moved: the grade has no place to go');
  }
  if (!chunk.includes(CUSTOM_TONE_MAPPING_STUB)) {
    throw new Error('three’s tone mapping chunk has no CustomToneMapping to replace');
  }
  const graded = agx[0]
    .replace('vec3 AgXToneMapping(', 'vec3 CustomToneMapping(')
    .replace(AGX_LOOK_PLACE, `${AGX_LOOK_PLACE}\n\tcolor = oylLook( color );`);
  // After AgX, whose matrices and curve the graded copy reads.
  return chunk
    .replace(CUSTOM_TONE_MAPPING_STUB, '')
    .replace(agx[0], `${agx[0]}\n${realisticLookGlsl()}\n${graded}`);
}

/* ----------------------------------------------------------------------------
 * AgX, on the CPU: for the one exposure the weather needs, and for the tests.
 * -------------------------------------------------------------------------- */

/**
 * three 0.187.0's AgX, as numbers: the two colour-space matrices and the inset
 * and outset matrices (each **column by column**, as GLSL's `mat3` takes
 * them), the exposure range and the contrast curve's polynomial, highest power
 * first. Transcribed from `tonemapping_pars_fragment`;
 * `realistic-look.test.ts` reads every number back out of the chunk three
 * ships, so a three upgrade that changes one fails there.
 */
export const AGX = {
  toRec2020: [0.6274, 0.0691, 0.0164, 0.3293, 0.9195, 0.088, 0.0433, 0.0113, 0.8956],
  inset: [
    0.856627153315983, 0.137318972929847, 0.11189821299995, 0.0951212405381588, 0.761241990602591,
    0.0767994186031903, 0.0482516061458583, 0.101439036467562, 0.811302368396859,
  ],
  outset: [
    1.1271005818144368, -0.1413297634984383, -0.14132976349843826, -0.11060664309660323,
    1.157823702216272, -0.11060664309660294, -0.016493938717834573, -0.016493938717834257,
    1.2519364065950405,
  ],
  toSrgb: [1.6605, -0.1246, -0.0182, -0.5876, 1.1329, -0.1006, -0.0728, -0.0083, 1.1187],
  minEv: -12.47393,
  maxEv: 4.026069,
  curve: [15.5, -40.14, 31.96, -6.868, 0.4298, 0.1191, -0.00232],
} as const;

/** A column-major `mat3` times a colour, as GLSL multiplies them. */
function transformed(matrix: readonly number[], colour: LinearColour): LinearColour {
  const at = (row: number): number =>
    (matrix[row] as number) * colour[0] +
    (matrix[3 + row] as number) * colour[1] +
    (matrix[6 + row] as number) * colour[2];
  return [at(0), at(1), at(2)];
}

/**
 * What three's AgX puts out for a linear scene colour at `exposure`, in linear
 * display light: {@link AGX} step for step. `graded` applies
 * {@link gradedLook} in the look's place, as {@link gradedToneMapping}'s
 * function does.
 */
export function agxToneMapped(
  colour: LinearColour,
  exposure: number,
  graded: boolean,
): LinearColour {
  const exposed: LinearColour = [colour[0] * exposure, colour[1] * exposure, colour[2] * exposure];
  const inset = transformed(AGX.inset, transformed(AGX.toRec2020, exposed));
  const curved = inset.map((channel) => {
    const encoded = (Math.log2(Math.max(channel, 1e-10)) - AGX.minEv) / (AGX.maxEv - AGX.minEv);
    const x = Math.min(1, Math.max(0, encoded));
    return AGX.curve.reduce((sum, coefficient) => sum * x + coefficient, 0);
  }) as unknown as LinearColour;
  const looked = graded ? gradedLook(curved) : curved;
  const display = transformed(AGX.outset, looked).map((channel) =>
    Math.pow(Math.max(0, channel), 2.2),
  ) as unknown as LinearColour;
  return transformed(AGX.toSrgb, display).map((channel) =>
    Math.min(1, Math.max(0, channel)),
  ) as unknown as LinearColour;
}

/** Photography's middle grey, the scene value a frame's brightness is judged at. */
export const MIDDLE_GREY = 0.18;

/**
 * The exposure at which the graded AgX draws a middle grey exactly as bright
 * as three's AgX draws it at an exposure of 1: about **1.3**. Solved by
 * bisection, because the grade's power deepens the mid-tones and the frames
 * the owner ruled on (dusk, rain, an overcast) must not go darker for it.
 * @see WEATHER_LIGHT
 */
export const GRADE_NEUTRAL_EXPOSURE = ((): number => {
  const grey: LinearColour = [MIDDLE_GREY, MIDDLE_GREY, MIDDLE_GREY];
  const wanted = luminance(agxToneMapped(grey, 1, false));
  let low = 1;
  let high = 4;
  for (let step = 0; step < 60; step += 1) {
    const middle = (low + high) / 2;
    if (luminance(agxToneMapped(grey, middle, true)) < wanted) low = middle;
    else high = middle;
  }
  return (low + high) / 2;
})();

/**
 * The light under dusk, rain or an overcast: D-9's solved light and the
 * weather's own sun, at the exposure that undoes the grade's darkening of a
 * middle grey. What the grade still changes there is contrast and saturation.
 */
export const WEATHER_LIGHT: RealisticShares = {
  ...SOLVED_LIGHT,
  exposure: GRADE_NEUTRAL_EXPOSURE,
};

/**
 * The light a realistic frame under `weather` is drawn with:
 * {@link CLEAR_DAY_LIGHT} on a clear day, {@link WEATHER_LIGHT} at dusk, in
 * rain and under an overcast. `on === false` is the world before #4639,
 * {@link SOLVED_LIGHT}, which only the owner's page asks for.
 */
export function realisticSharesIn(weather?: DeliveryWeatherFrame, on = true): RealisticShares {
  if (!on) return SOLVED_LIGHT;
  const clear = weather?.dusk !== true && weather?.rain !== true && weather?.overcast !== true;
  return clear ? CLEAR_DAY_LIGHT : WEATHER_LIGHT;
}

/**
 * The brightest input a lit surface of albedo 1 can hand the tone mapping
 * under `light`: the sky's share of `ambient` plus the sun's share of
 * `peakDirect`, times the exposure. ADR 0026 D-10's clipping statement is that
 * this stays far under `realistic-light.ts` §`AGX_WHITE_INPUT`;
 * `realistic-look.test.ts` holds it to `world.ts`'s own constants.
 *
 * @test-facing ADR 0026 D-10's clipping statement, which `realistic-look.test.ts` holds; the product draws the light and never asks how bright it can be.
 */
export function peakLitInput(light: RealisticShares, ambient: number, peakDirect: number): number {
  return (light.sky * ambient + light.sun * peakDirect) * light.exposure;
}

/* ============================================================================
 * THE ROAD
 * ========================================================================== */

/**
 * The road's colour: `tinted`'s luminance in `mean`'s hue. `tinted` is the
 * gradient tint times the photograph's grain, and `mean` the asphalt
 * photograph's mean colour, its smallest mip.
 *
 * ⚠️ **The luminance is the tint's, to the last digit**: the result's
 * luminance is `luminance(tinted) · luminance(mean) / luminance(mean)`. So
 * every contrast `terrain.test.ts` and `road-wear.test.ts` hold between a
 * climb and a descent is the contrast it was. Only the hue moves: from the
 * tint's slate blue to whatever the photograph is.
 *
 * The road's program runs {@link TARMAC_GLSL}, which `realistic-look.test.ts`
 * holds to this; #4644's light off the road is this one's.
 */
export function tarmacColour(tinted: LinearColour, mean: LinearColour): LinearColour {
  const share = luminance(tinted) / Math.max(luminance(mean), 0.001);
  return [share * mean[0], share * mean[1], share * mean[2]];
}

/** {@link tarmacColour} in GLSL: `vec3 oylTarmac( vec3 tinted, vec3 mean )`. */
export const TARMAC_GLSL = `vec3 oylTarmac( vec3 tinted, vec3 mean ) {
	vec3 luma = vec3( 0.2126, 0.7152, 0.0722 );
	return dot( tinted, luma ) * mean / max( dot( mean, luma ), 0.001 );
}`;

/**
 * How much the tarmac's tone drifts along the road, as a share either way:
 * **0.03**, over patches about 9 m and 36 m across ({@link TARMAC_TONE_SCALES}).
 *
 * ⚠️ It is one more term of the road's wear, inside the wear's own clamp
 * (`road-wear.ts` §`MAXIMUM_WEAR_SHARE`, 0.04), so with a wheel track or a
 * patch it still cannot lighten or darken the carriageway by more than the
 * gradient cue's arithmetic allows. Spike 0051 drew 14 % and held no such
 * bound.
 */
export const TARMAC_TONE_SHARE = 0.03;

/**
 * The tarmac tone's two noise scales, in cycles a metre, and the share of
 * each. The second is a quarter of the first (0.027 until #4688), so that a
 * whole number of both fits the table they are read off (`surface-noise.ts`).
 * @see TARMAC_TONE_SHARE
 */
export const TARMAC_TONE_SCALES: readonly [number, number] = [0.11, 0.0275];
export const TARMAC_TONE_SHARES: readonly [number, number] = [0.7, 0.3];

/**
 * Where the tarmac's tone fades out, metres in front of the camera: its
 * patches alias past it, and past the second the term is not run. Until
 * #4723 the program read the depth negated and the fade never began.
 */
export const TARMAC_TONE_FADE_METRES: readonly [number, number] = [60, 160];

/**
 * The tarmac's tone at a noise value `macro` in [0, 1], seen with `near` of
 * it left (1 beside the camera, 0 past {@link TARMAC_TONE_FADE_METRES}): a
 * share to ADD to the wear, from −{@link TARMAC_TONE_SHARE} to +it.
 *
 * @test-facing the shader's arithmetic written again, so `realistic-look.test.ts` holds {@link TARMAC_TONE_GLSL} to it; the product runs the GLSL.
 */
export function tarmacTone(macro: number, near: number): number {
  return TARMAC_TONE_SHARE * (macro * 2 - 1) * near;
}

/** {@link tarmacTone} in GLSL. */
export const TARMAC_TONE_GLSL = `float oylTarmacTone( float macro, float near ) {
	return ${glsl(TARMAC_TONE_SHARE)} * ( macro * 2.0 - 1.0 ) * near;
}`;

/* ============================================================================
 * THE GROUND
 * ========================================================================== */

/**
 * The grass where it is lush and where it is dry, as what the route's own
 * ground colour is multiplied by. Their midpoint is exactly 1 in every
 * channel, so the variation is around the colour `world.ts` chose for the
 * route and does not move it (#627: the world's colour leads).
 */
export const GRASS_TONE_LUSH: LinearColour = [0.8, 0.9, 0.92];
export const GRASS_TONE_DRY: LinearColour = [1.2, 1.1, 1.08];

/**
 * The grass tone's two noise scales, in cycles a metre: patches about 22 m
 * and 79 m across, and the share of each. The second is 9/32 of the first
 * (0.013, 77 m, until #4688), so that a whole number of both fits the table
 * they are read off (`surface-noise.ts`).
 */
export const GRASS_TONE_SCALES: readonly [number, number] = [0.045, 0.01265625];
export const GRASS_TONE_SHARES: readonly [number, number] = [0.6, 0.4];

/**
 * Where the grass's tone fades to the plain colour, metres in front of the
 * camera; past the second its two noise reads are not run. Until #4723 the
 * program read the depth negated and the fade never began.
 */
export const GRASS_TONE_FADE_METRES: readonly [number, number] = [90, 300];

/**
 * The grass's tone at a noise value `macro` in [0, 1]. @see GRASS_TONE_LUSH
 *
 * @test-facing the shader's arithmetic written again, so `realistic-look.test.ts` holds {@link GRASS_TONE_GLSL} to it; the product runs the GLSL.
 */
export function grassTone(macro: number): LinearColour {
  return [0, 1, 2].map(
    (channel) =>
      (GRASS_TONE_LUSH[channel] as number) * (1 - macro) +
      (GRASS_TONE_DRY[channel] as number) * macro,
  ) as unknown as LinearColour;
}

/** {@link grassTone} in GLSL. */
export const GRASS_TONE_GLSL = `vec3 oylGrassTone( float macro ) {
	return mix( vec3( ${GRASS_TONE_LUSH.map(glsl).join(', ')} ), vec3( ${GRASS_TONE_DRY.map(glsl).join(', ')} ), macro );
}`;

/**
 * Where the grass beside the road is worn, measured from the road's edge in
 * metres: fully from the edge to **0.9**, where #627's verge of earth and
 * gravel ends (`ground-blend.ts` §`VERGE_BLEND_METRES`), and grass again by
 * **3.2**.
 */
export const WORN_VERGE_METRES: readonly [number, number] = [0.9, 3.2];

/** The most of the grass the worn verge replaces: **0.55**, so it is thinned grass and not bare earth. */
export const WORN_VERGE_SHARE = 0.55;

/** What worn grass is multiplied by, and what is added: dry earth showing through. */
export const WORN_VERGE_TINT: LinearColour = [1.05, 0.9, 0.62];
export const WORN_VERGE_EARTH: LinearColour = [0.03, 0.022, 0.012];

/**
 * How much of the grass is worn to earth `fromEdge` metres from the road's
 * edge, where a noise in [0, 1] reads `breakup` and the winter's slush is
 * `slush` (`world.ts` §`vergeSlushIn`): none under slush, which covers it.
 *
 * @test-facing the shader's arithmetic written again, so `realistic-look.test.ts` holds {@link WORN_VERGE_GLSL} to it; the product runs the GLSL.
 */
export function wornVerge(fromEdge: number, breakup: number, slush: number): number {
  const [from, to] = WORN_VERGE_METRES;
  const t = Math.min(1, Math.max(0, (fromEdge - from) / (to - from)));
  const band = 1 - t * t * (3 - 2 * t);
  return WORN_VERGE_SHARE * band * (0.55 + 0.45 * breakup) * (1 - slush);
}

/**
 * `grass` worn by `worn` of itself. @see wornVerge
 *
 * @test-facing the shader's arithmetic written again, so `realistic-look.test.ts` holds {@link WORN_VERGE_GLSL} to it; the product runs the GLSL.
 */
export function wornGround(grass: LinearColour, worn: number): LinearColour {
  return [0, 1, 2].map((channel) => {
    const own = grass[channel] as number;
    const earth =
      own * (WORN_VERGE_TINT[channel] as number) + (WORN_VERGE_EARTH[channel] as number);
    return own * (1 - worn) + earth * worn;
  }) as unknown as LinearColour;
}

/**
 * Where the worn verge's break-up fades to its mean, metres in front of the
 * camera. `three-renderer.ts` §`GROUND_VARIATION` reads the pair, as the
 * tarmac's and the grass's fades read theirs, and so does the browser gate's
 * probe (`game-harness.ts` §`distanceFadeProbe`): the two cannot disagree.
 */
export const VERGE_BREAKUP_FADE_METRES: readonly [number, number] = [20, 90];

/** {@link wornVerge} and {@link wornGround} in GLSL. */
export const WORN_VERGE_GLSL = `float oylWornVerge( float fromEdge, float breakup, float slush ) {
	float band = 1.0 - smoothstep( ${glsl(WORN_VERGE_METRES[0])}, ${glsl(WORN_VERGE_METRES[1])}, fromEdge );
	return ${glsl(WORN_VERGE_SHARE)} * band * ( 0.55 + 0.45 * breakup ) * ( 1.0 - slush );
}
vec3 oylWornGround( vec3 grass, float worn ) {
	return mix( grass, grass * vec3( ${WORN_VERGE_TINT.map(glsl).join(', ')} ) + vec3( ${WORN_VERGE_EARTH.map(glsl).join(', ')} ), worn );
}`;

/* ----------------------------------------------------------------------------
 * The road's worn edge: #4642
 * -------------------------------------------------------------------------- */

/**
 * How far in or out the line where the grass meets the verge of earth and
 * gravel moves, in metres either way: **0.4**. The verge was a band of one
 * width beside every road, its edge as straight as the road's
 * (`ground-blend.ts` §`VERGE_BLEND_METRES`); moved this far by a noise, the
 * grass reaches the tarmac in one place and stands back from a bay of soil
 * in the next.
 */
export const EDGE_WOBBLE_METRES = 0.4;

/**
 * The two scales the edge's noise is read at, in cycles a metre, and the
 * share of the first: bays a metre or two long, and a ragged line within
 * them.
 */
export const EDGE_NOISE_SCALES: readonly [number, number] = [0.8, 3.1];
export const EDGE_NOISE_SHARE = 0.65;

/** Inside this far of the road's edge, in metres, the edge's noise is read at all: **1.4**. */
export const EDGE_BAND_METRES = 1.4;

/**
 * Where the edge's noise fades to its mean, metres in front of the camera:
 * the worn verge's own pair ({@link VERGE_BREAKUP_FADE_METRES}), for its
 * reason. Noise at a grazing angle aliases.
 */
export const EDGE_FADE_METRES: readonly [number, number] = [20, 90];

/**
 * Soil, linear: what the verge's photograph of gravel is tinted, in place of
 * the route's grass colour, where the edge is worn. With the photograph's own
 * light and dark that is soil and grit.
 */
export const EDGE_SOIL: LinearColour = [0.17, 0.125, 0.085];

/** The most of the verge's colour the soil replaces: **0.85**. */
export const EDGE_SOIL_SHARE = 0.85;

/**
 * The edge's noise under which the verge is all soil and over which it is
 * none: **0.35** and **0.65**. "A little soil", in bays: where the noise is
 * low the grass stands back ({@link edgeWobble}) and the bay it leaves is
 * earth; where it is high the grass comes up to the tarmac and the verge
 * keeps the colour it had. One band of brown beside every road would be a
 * stripe, and no more worn than the straight line it replaced.
 */
export const EDGE_SOIL_NOISE: readonly [number, number] = [0.35, 0.65];

/**
 * How far the grass's edge is moved where the edge's noise reads `noise`
 * (0 to 1) and the edge is worn by `wear` (0 where ground cover is not
 * drawn, 1 where it is): added to the fragment's distance from the road's
 * edge before the verge's share is taken.
 *
 * @test-facing the shader's arithmetic written again, so `realistic-look.test.ts` holds {@link EDGE_WEAR_GLSL} to it; the product runs the GLSL.
 */
export function edgeWobble(noise: number, wear: number): number {
  return (noise - 0.5) * 2 * EDGE_WOBBLE_METRES * wear;
}

/**
 * How much of the verge's colour is soil where the edge's noise reads
 * `noise`: all of {@link EDGE_SOIL_SHARE} in a bay, none where the grass
 * comes up to the road ({@link EDGE_SOIL_NOISE}); none under the winter's
 * `slush` or the ground's `snow`, which cover it, and none where `wear` is
 * nought.
 *
 * @test-facing the shader's arithmetic written again, so `realistic-look.test.ts` holds {@link EDGE_WEAR_GLSL} to it; the product runs the GLSL.
 */
export function edgeSoil(noise: number, slush: number, snow: number, wear: number): number {
  const [bay, grass] = EDGE_SOIL_NOISE;
  const t = Math.min(1, Math.max(0, (noise - bay) / (grass - bay)));
  return EDGE_SOIL_SHARE * (1 - t * t * (3 - 2 * t)) * (1 - Math.max(slush, snow)) * wear;
}

/** {@link edgeWobble} and {@link edgeSoil} in GLSL, and the soil's colour. */
export const EDGE_WEAR_GLSL = `float oylEdgeWobble( float noise, float wear ) {
	return ( noise - 0.5 ) * 2.0 * ${glsl(EDGE_WOBBLE_METRES)} * wear;
}
float oylEdgeSoil( float noise, float slush, float snow, float wear ) {
	return ${glsl(EDGE_SOIL_SHARE)} * ( 1.0 - smoothstep( ${glsl(EDGE_SOIL_NOISE[0])}, ${glsl(EDGE_SOIL_NOISE[1])}, noise ) ) * ( 1.0 - max( slush, snow ) ) * wear;
}
const vec3 oylEdgeSoilColour = vec3( ${EDGE_SOIL.map(glsl).join(', ')} );`;

/* ----------------------------------------------------------------------------
 * The ground under snow: #4710
 * -------------------------------------------------------------------------- */

/**
 * The ground's photograph under `snow` of snow cover (`world.ts`
 * §`snowCoverIn`, 0 to 1): `texel`, what the grass is drawn with, gives way to
 * the photograph's `mean` lit and shaded as its `near` sample is, and that
 * fading to the plain `mean` by `faded`, which is how far from the camera the
 * fragment is over {@link SNOW_GRAIN_FADE_METRES}.
 * (`flat` would say it better and is a reserved word in GLSL ES 3.)
 *
 * ⚠️ **Why the grain goes.** The photograph is one patch of grass, 4 m across,
 * laid edge to edge. On grass its clumps are green on green and the tone's
 * patches lie over them (#4639). Under snow the ground's colour is white, and
 * the same clumps are grey on white all the way to the haze: the same patch
 * over and over, like a quilt (#4710). Snow covers what makes those clumps,
 * so past a few metres the snow is the photograph's mean, which has nothing in
 * it to repeat, and {@link snowedTone} gives it its form from noise instead.
 * Beside the camera the grain stays, where a patch's repeat is too large to
 * be seen as one and a ground with no grain would look painted.
 *
 * ⚠️ **Why the grain that stays has no colour** (#4728). The ground is drawn
 * as its colour times the texel over the mean, channel by channel. A blade of
 * grass is greener than the mean and the earth between is redder, so on white
 * the near grain was green and pink. Snow has no colour of its own: what
 * stays is the near sample's luminance over the mean's, one number for all
 * three channels, so the snow is lighter and darker where the grass was and
 * never greener or pinker. And the program reads that sample
 * {@link snowGrainBlurLevels} mip levels down, so a blade is not drawn as
 * a streak (`three-renderer.ts` §`photographicGroundMaterial`).
 *
 * ⚠️ **It was found by taking parts out, not by reading.** The far sample was
 * the first suspect and the normal map the second; a picture with each removed
 * still showed the quilt, and one with the texel replaced by the mean did not.
 * What was left of it, on banks steep enough to be rock, was the crag's
 * photograph and is `ground-pieces.ts`' (#4740).
 *
 * At no snow it is `texel`, exactly: the grass as it was.
 *
 * @test-facing the shader's arithmetic written again, so `realistic-look.test.ts` holds {@link SNOWED_TEXEL_GLSL} to it; the product runs the GLSL.
 */
export function snowedTexel(
  texel: LinearColour,
  near: LinearColour,
  mean: LinearColour,
  faded: number,
  snow: number,
): LinearColour {
  const grain = luminance(near) / luminance(mean);
  const lit = grain * (1 - faded) + faded;
  return [0, 1, 2].map((channel) => {
    const lying = (mean[channel] as number) * lit;
    return (texel[channel] as number) * (1 - snow) + lying * snow;
  }) as unknown as LinearColour;
}

/**
 * Where the photograph's grain fades out of the snow: whole to the first,
 * gone by the second, metres in front of the camera. Six metres is a patch and
 * a half, so the ground under the wheel keeps its grain; by thirty a patch is
 * under a degree and a half tall on the screen, where the picture showed the
 * rows of it. This project's own numbers, for the owner's pictures to settle.
 *
 * @see snowedTexel
 */
export const SNOW_GRAIN_FADE_METRES: readonly [number, number] = [6, 30];

/**
 * How many mip levels down the ground's near sample is read under full snow
 * (#4728) on the frame the number was pictured on, {@link SNOW_GRAIN_FRAME}:
 * **3**. Under part snow it is that share of the way from the rung's own read.
 *
 * ⚠️ **What it fixes is a width on the screen, not a length on the ground.**
 * A read with no bias takes the mip whose texel covers about one pixel of the
 * drawing buffer, at any distance; 3 levels down is a texel about 8 pixels
 * wide, a hundredth of that frame's height. On the ground that is about 3 cm
 * only within the first 2 or 3 m of the camera, where the unbiased read is
 * the photograph's own 3.9 mm texel, and it grows with distance as a pixel
 * does: about 10 cm at 7.6 m. A blade of grass is a pixel or two wide there
 * and was drawn as a long pale streak; eight pixels wide it is part of a soft
 * patch, which is the unevenness snow keeps beside the rider.
 *
 * Pictured at 2, 3 and 4: at 2 the blades still read as short streaks, and at
 * 4 the snow is close to a flat sheet. So a buffer twice as tall must be read
 * one level further down to look the same, and {@link snowGrainBlurLevels} is
 * what the view writes. It is the read the grass already makes, moved: no
 * read is added, and with no snow it is moved by nothing. This project's own
 * number, for the owner's pictures to settle.
 *
 * @see snowedTexel
 */
export const SNOW_GRAIN_BLUR_LEVELS = 3;

/**
 * The frame {@link SNOW_GRAIN_BLUR_LEVELS} was pictured on (#4728's review):
 * a drawing buffer 800 pixels tall through the lens every frame at least as
 * wide as it is tall has (`camera.ts` §`verticalHalfTangent`).
 */
export const SNOW_GRAIN_FRAME = {
  pixelsTall: 800,
  halfTangent: MINIMUM_HORIZONTAL_SPREAD,
} as const;

/**
 * How many mip levels under the rung's own read the near sample is read under
 * full snow, on a drawing buffer `pixelsTall` high whose lens has a vertical
 * half tangent of `halfTangent`, at a rung whose own bias is `rungBias`
 * (`quality.ts` §`QualitySettings.textureLodBias`).
 *
 * A mip level is chosen by how much of the photograph one pixel of the buffer
 * covers, so the same {@link SNOW_GRAIN_BLUR_LEVELS} on a buffer twice as
 * tall is a patch half as wide on the screen: a display with a pixel ratio of
 * 2 showed the 2-level picture, short streaks. So the levels follow the
 * buffer's pixels per unit of the lens's tangent, against
 * {@link SNOW_GRAIN_FRAME}'s. And the rung's bias is taken off, because the
 * program adds this to it: the ladder's floor reads one level down already and
 * would have shown the 4-level picture, a near-flat sheet.
 *
 * Never under 0: snow is not read sharper than the grass beside it, on a
 * buffer so small that a pixel is already wider than the patch, or with every
 * photograph at its mean (the browser gate's evened ground, a bias of 16).
 */
export function snowGrainBlurLevels(
  pixelsTall: number,
  halfTangent: number,
  rungBias: number,
): number {
  const frames =
    pixelsTall / halfTangent / (SNOW_GRAIN_FRAME.pixelsTall / SNOW_GRAIN_FRAME.halfTangent);
  return Math.max(0, SNOW_GRAIN_BLUR_LEVELS + Math.log2(frames) - rungBias);
}

/**
 * How many pixels of the drawing buffer a CSS pixel is, on a display of
 * `devicePixelRatio` and a rung drawn at `renderScale` of it. Never under a
 * tenth, so a scale gone wrong is a coarse picture and not an empty one.
 */
export function bufferPixelRatio(devicePixelRatio: number, renderScale: number): number {
  return Math.max(0.1, devicePixelRatio * renderScale);
}

/** The frame a view draws, as the page gives it: its canvas, and the display's own pixels. */
export interface FrameSize {
  readonly widthCssPixels: number;
  readonly heightCssPixels: number;
  readonly devicePixelRatio: number;
}

/**
 * {@link snowGrainBlurLevels} for a view drawing `frame` at a rung: the
 * drawing buffer's height as three sizes it, a whole number of pixels, and the
 * lens the frame's shape is drawn through.
 *
 * ⚠️ **The drawing buffer's height and not the CSS height**, which is the
 * mistake #4728's review found: a display with a pixel ratio of 2 drew short
 * streaks. Worked out here from what the page knows, so a suite with no
 * WebGL holds it (#4759).
 */
export function snowGrainLevelsFor(
  frame: FrameSize,
  rung: { readonly renderScale: number; readonly textureLodBias: number },
): number {
  return snowGrainBlurLevels(
    bufferPixelsTall(frame, rung.renderScale),
    verticalHalfTangent(frame.widthCssPixels / frame.heightCssPixels),
    rung.textureLodBias,
  );
}

/** How wide a pixel of the drawing buffer is a metre in front of the camera, in metres — #4759. */
export function pixelAcross(frame: FrameSize, renderScale: number): number {
  return (
    (2 * verticalHalfTangent(frame.widthCssPixels / frame.heightCssPixels)) /
    bufferPixelsTall(frame, renderScale)
  );
}

/** The drawing buffer's height as three sizes it. */
function bufferPixelsTall(frame: FrameSize, renderScale: number): number {
  const ratio = bufferPixelRatio(frame.devicePixelRatio, renderScale);
  return Math.max(1, Math.floor(frame.heightCssPixels * ratio));
}

/** {@link snowedTexel} in GLSL. */
export const SNOWED_TEXEL_GLSL = `vec3 oylSnowedTexel( vec3 texel, vec3 near, vec3 mean, float faded, float snow ) {
	vec3 luma = vec3( 0.2126, 0.7152, 0.0722 );
	return mix( texel, mean * mix( dot( near, luma ) / dot( mean, luma ), 1.0, faded ), snow );
}`;

/**
 * The snow where it lies in a hollow and where it stands on a crest, as what
 * the ground's colour is multiplied by: a hollow a little darker and bluer, a
 * crest a little brighter and warmer. Their midpoint is exactly 1 in every
 * channel, as the grass's is, so the snow's colour stays `world.ts`'s. This
 * project's own numbers, for the owner's pictures to settle.
 */
export const SNOW_TONE_HOLLOW: LinearColour = [0.9, 0.93, 0.97];
export const SNOW_TONE_CREST: LinearColour = [1.1, 1.07, 1.03];

/**
 * The ground's tone under `snow` of snow cover: `grass`, the grass's own tone
 * ({@link grassTone}), gives way to the snow's at the same noise value
 * `macro`. So the patches are the ones the grass has, at
 * {@link GRASS_TONE_SCALES} and fading as the grass's do, and the snow costs
 * no noise read of its own. At no snow it is `grass`, exactly.
 *
 * ⚠️ The snow's two colours were chosen against patches that reached the
 * haze: until #4723 the grass's fade over {@link GRASS_TONE_FADE_METRES}
 * never began. Since it, the snow's patches fade out over those metres as
 * the grass's do.
 *
 * @test-facing the shader's arithmetic written again, so `realistic-look.test.ts` holds {@link SNOWED_TONE_GLSL} to it; the product runs the GLSL.
 */
export function snowedTone(grass: LinearColour, macro: number, snow: number): LinearColour {
  return [0, 1, 2].map((channel) => {
    const lying =
      (SNOW_TONE_HOLLOW[channel] as number) * (1 - macro) +
      (SNOW_TONE_CREST[channel] as number) * macro;
    return (grass[channel] as number) * (1 - snow) + lying * snow;
  }) as unknown as LinearColour;
}

/** {@link snowedTone} in GLSL. */
export const SNOWED_TONE_GLSL = `vec3 oylSnowedTone( vec3 grass, float macro, float snow ) {
	return mix( grass, mix( vec3( ${SNOW_TONE_HOLLOW.map(glsl).join(', ')} ), vec3( ${SNOW_TONE_CREST.map(glsl).join(', ')} ), macro ), snow );
}`;
