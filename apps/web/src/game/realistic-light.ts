// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * How the realistic world is lit, as arithmetic — #425, [ADR 0026](../../../../docs/adr/0026-realistic-game-world.md)
 * D-9 and D-10.
 *
 * ## One sun, one sky, and the numbers that make them agree
 *
 * D-9: the realistic world adds **no light class**. Its sky is a CC0 HDRI
 * that is both the background and — prefiltered by three's `PMREMGenerator`
 * into `scene.environment` — the ambient term every physically based material
 * receives; the one `DirectionalLight` is still `world.ts`'s sun. Two things
 * have to be decided for those to be one sky rather than two, and both are
 * solved here rather than set by eye (#457 set them by eye):
 *
 * 1. **How bright the environment is** — {@link environmentIntensity}. The
 *    stylised world's lamps are solved so that a horizontal surface receives
 *    exactly `world.ts`'s ambient share plus its direct share, which is 1. The
 *    environment replaces the ambient lamp, so it is scaled until a horizontal
 *    surface receives exactly that same ambient share from it. What a
 *    horizontal surface receives from a sky is the sky's upper hemisphere,
 *    cosine-weighted — {@link upwardRadiance} reads it off the HDR's own pixels.
 * 2. **Which way the sky faces** — {@link skyRotation}. The HDRI was
 *    photographed with its sun somewhere; `world.ts` puts its sun at
 *    `SUN_AZIMUTH_DEGREES`. The background and the environment are both turned
 *    about the vertical until the two agree, so a tree's lit side faces the
 *    bright part of the sky behind it.
 *
 * ## What the realistic path can clip, which D-10 says this issue owes
 *
 * `scenery-palette.ts` §`SCENERY_PALETTE` bounds the stylised world's colours
 * under its unmapped, linear output. It does not cover a texture and must not
 * be read as though it did. The realistic path is **tone mapped with AgX**,
 * which does not clip at 1: it compresses, and only an input at or above
 * {@link AGX_WHITE_INPUT} — about 16.3 in linear light — reaches white. So:
 *
 * - **No lit surface can clip.** Its input is at most its albedo, which a
 *   texture cannot put above 1, times the irradiance `world.ts` allows at its
 *   peak (`PEAK_IRRADIANCE`, about 1.2) — an order of magnitude under the white
 *   point. `realistic-light.test.ts` holds that inequality to the two real
 *   constants, so raising the sun or the exposure fails there first.
 * - **The sky can, and does, and that is the photograph.** A clear HDRI's sun
 *   disc is thousands of times brighter than its sky; it reaches white, which
 *   is what a sun does in any photograph. It carries no information a rider
 *   reads.
 * - **What tone mapping does to information is COMPRESSION, not clipping**, and
 *   the one colour here that is information — the road's gradient tint (#242) —
 *   is therefore measured after tone mapping rather than argued about:
 *   `game.browser.spec.ts` §"the realistic world" reads the steepest climb and
 *   the steepest descent off a real drawing buffer and holds them to
 *   `MINIMUM_TINT_CONTRAST_RATIO`.
 *
 * Pure: no three, no DOM. `three-renderer.ts` applies what this decides.
 */

import type { DeliveryWeatherFrame } from './port';
import { ROAD_SURFACE_GRAIN } from './terrain';

/**
 * The linear input at which three's AgX saturates to white: 2 to the power of
 * `AgxMaxEv`, which three 0.185.1's `tonemapping_pars_fragment.glsl.js`
 * declares as `4.026069` (*"log2(pow(2, LOG2_MAX) * MIDDLE_GRAY)"*, with
 * `LOG2_MAX = 6.5` and `MIDDLE_GRAY = 0.18`). Read out of the shader rather
 * than chosen; a three bump that moved it would move this.
 *
 * @test-facing held by `realistic-light.test.ts`, which is where D-10's
 * clipping statement is asserted against `world.ts`'s peak irradiance
 */
export const AGX_WHITE_INPUT = 2 ** 4.026069;

/**
 * The exposure the realistic world is tone mapped at: **1**, three's default.
 * Nothing here scales it, because the lighting is solved to put a horizontal
 * surface where the stylised world puts it; a different exposure would be a
 * second knob on the same brightness.
 */
export const REALISTIC_EXPOSURE = 1;

/**
 * How much of {@link REALISTIC_EXPOSURE} a Delivery level at dusk is drawn
 * with — #2366, ADR 0065 D-10.4: 0.45, so the town reads as late evening
 * and a house's marker, which glows, stands out of it. A lighting change and
 * no draw call; applied by the view on a frame whose round is at dusk, and on
 * no other. #2508, the owner's ruling on PR #2502 ("reads as an overcast
 * day"): **0.7**, raised because the dusk is now also in the light itself —
 * the sky's and the sun's shares (`weather-look.ts`) and the graded sky
 * ({@link duskSkyTexel}) — and those at 0.45 left the road too dark to ride.
 * This project's own number, for the owner's approval in #2508's pull request.
 * #2968, the owner's tablet ride of 2026-11-20 (*"evening might be a bit too
 * dark"*): **0.85**, with the sun's and the sky's dusk shares raised beside
 * it, so the houses, the road and the markers read and it is still evening.
 */
export const REALISTIC_DUSK_EXPOSURE_SHARE = 0.85;

/**
 * How bright the photographed sky is drawn in rain, as a share of its
 * daytime brightness — #2508's 0.7, lowered since the owner's ruling of
 * 2026-11-28 on PR #3409 ("a darker, greyer sky"): **0.5**. The haze converges on the
 * same darker sky. A lighting change and no draw call.
 */
export const REALISTIC_RAIN_SKY_SHARE = 0.5;

/** The same under an overcast — PR #3409's ruling: **0.7**, darker than the day's and lighter than rain's. */
export const REALISTIC_OVERCAST_SKY_SHARE = 0.7;

/**
 * How much of {@link REALISTIC_EXPOSURE} the realistic world is drawn with in
 * rain, and under an overcast — PR #3409's ruling ("a darker, greyer sky and
 * light"): **0.62** and **0.75**, the whole frame a little darker as under
 * cloud, as {@link REALISTIC_DUSK_EXPOSURE_SHARE} is for dusk. A dusk under
 * cloud takes the darker of the two and not their product, which at 0.43
 * would be the 0.45 that #2508 found left the road too dark to ride. No draw
 * call. @see realisticExposureShareIn
 */
export const REALISTIC_RAIN_EXPOSURE_SHARE = 0.62;
export const REALISTIC_OVERCAST_EXPOSURE_SHARE = 0.75;

/** The share of {@link REALISTIC_EXPOSURE} a frame under `weather` is drawn with. */
export function realisticExposureShareIn(weather?: DeliveryWeatherFrame): number {
  const dusk = weather?.dusk === true ? REALISTIC_DUSK_EXPOSURE_SHARE : 1;
  if (weather?.rain === true) return Math.min(dusk, REALISTIC_RAIN_EXPOSURE_SHARE);
  if (weather?.overcast === true) return Math.min(dusk, REALISTIC_OVERCAST_EXPOSURE_SHARE);
  return dusk;
}

/** The share of its daytime brightness the photographed sky is drawn with under `weather`. */
export function realisticSkyShareIn(weather?: DeliveryWeatherFrame): number {
  if (weather?.rain === true) return REALISTIC_RAIN_SKY_SHARE;
  if (weather?.overcast === true) return REALISTIC_OVERCAST_SKY_SHARE;
  return 1;
}

/**
 * How far the photographed sky is drawn toward a flat grey in rain — #2508's
 * 0.8, **0.92** since PR #3409's ruling, so the blue and the white clouds
 * read as one grey cloud, each texel toward its own luminance in
 * {@link RAIN_SKY_GREY_TINT}, a cool grey. An overcast is graded the same.
 * @see rainSkyTexel
 */
export const RAIN_SKY_GREYING = 0.92;
export const RAIN_SKY_GREY_TINT: LinearColour = [0.95, 1, 1.08];

/** One texel of the photographed sky in rain, linear: toward its own grey. @see RAIN_SKY_GREYING */
export function rainSkyTexel(r: number, g: number, b: number): LinearColour {
  const grey = luminance(r, g, b);
  const keep = 1 - RAIN_SKY_GREYING;
  return [
    keep * r + RAIN_SKY_GREYING * grey * RAIN_SKY_GREY_TINT[0],
    keep * g + RAIN_SKY_GREYING * grey * RAIN_SKY_GREY_TINT[1],
    keep * b + RAIN_SKY_GREYING * grey * RAIN_SKY_GREY_TINT[2],
  ];
}

/**
 * The photographed sky at dusk — #2508. Each texel is recoloured toward the
 * dusk's own colour at its elevation, keeping its brightness, so a cloud is
 * still a cloud but tinted, and the brightest of them, the white clouds the
 * owner saw, are pressed down toward the sky around them:
 *
 * - **at the horizon** {@link DUSK_SKY_HORIZON}, an orange-pink;
 * - **from {@link DUSK_SKY_TOP_DEGREES} up** {@link DUSK_SKY_ZENITH}, a deep
 *   blue, much darker; smoothly between;
 * - **below the horizon**, the photograph's field, only darker and warmer by
 *   {@link DUSK_SKY_FIELD}: the drawn ground covers it, but not everywhere.
 *
 * Each is a colour of unit-ish luminance, the texel's own luminance
 * multiplying it. {@link DUSK_SKY_RECOLOUR} of the result is that colour, the
 * rest the texel's own hue, dimmed alike, so the photograph is not flattened.
 * A cloud is pressed down by `1 / (1 + L / (DUSK_CLOUD_KNEE × upward))`, where
 * `L` is its luminance and `upward` the sky's mean ({@link upwardRadiance}):
 * a bright cloud, many times the mean, loses most; the blue sky, about the
 * mean, less. This project's own numbers, for the owner's approval in #2508's
 * pull request.
 */
export const DUSK_SKY_HORIZON: LinearColour = [2.6, 1.15, 0.62];
export const DUSK_SKY_ZENITH: LinearColour = [0.1, 0.15, 0.42];
export const DUSK_SKY_FIELD: LinearColour = [0.42, 0.33, 0.27];
export const DUSK_SKY_TOP_DEGREES = 30;
export const DUSK_SKY_RECOLOUR = 0.85;
export const DUSK_CLOUD_KNEE = 1.5;

/** The dusk's colour at `elevation` radians, above the horizon. @see DUSK_SKY_HORIZON */
export function duskSkyAt(elevation: number): LinearColour {
  const top = (DUSK_SKY_TOP_DEGREES * Math.PI) / 180;
  const t = Math.min(1, Math.max(0, elevation / top));
  const share = t * t * (3 - 2 * t);
  return [0, 1, 2].map(
    (channel) =>
      (DUSK_SKY_HORIZON[channel] as number) * (1 - share) +
      (DUSK_SKY_ZENITH[channel] as number) * share,
  ) as unknown as LinearColour;
}

/**
 * One texel of the photographed sky at dusk, in linear light: `r`, `g`, `b`
 * at `elevation` radians, in a sky whose upper hemisphere's mean luminance is
 * `upward`. @see DUSK_SKY_HORIZON
 */
export function duskSkyTexel(
  r: number,
  g: number,
  b: number,
  elevation: number,
  upward: number,
): LinearColour {
  const light = luminance(r, g, b);
  const pressed = 1 / (1 + Math.max(0, light) / (DUSK_CLOUD_KNEE * upward));
  if (elevation < 0) {
    return [
      r * pressed * DUSK_SKY_FIELD[0],
      g * pressed * DUSK_SKY_FIELD[1],
      b * pressed * DUSK_SKY_FIELD[2],
    ];
  }
  const dusk = duskSkyAt(elevation);
  const dim = luminance(dusk[0], dusk[1], dusk[2]);
  const keep = 1 - DUSK_SKY_RECOLOUR;
  return [
    pressed * (DUSK_SKY_RECOLOUR * light * dusk[0] + keep * dim * r),
    pressed * (DUSK_SKY_RECOLOUR * light * dusk[1] + keep * dim * g),
    pressed * (DUSK_SKY_RECOLOUR * light * dusk[2] + keep * dim * b),
  ];
}

/** The elevation of row `row` of a sky `height` rows tall, radians. @see SkyPixels */
export function skyRowElevation(row: number, height: number): number {
  return elevationOf(row, height);
}

/** A half-precision float's value. IEEE 754-2008 binary16. */
export function halfToFloat(half: number): number {
  const sign = half & 0x8000 ? -1 : 1;
  const exponent = (half >> 10) & 0x1f;
  const fraction = half & 0x3ff;
  if (exponent === 0) return sign * 2 ** -14 * (fraction / 1024);
  if (exponent === 0x1f) return fraction === 0 ? sign * Infinity : Number.NaN;
  return sign * 2 ** (exponent - 15) * (1 + fraction / 1024);
}

/**
 * An equirectangular HDR's texels, as three's HDR loader leaves them.
 */
export interface SkyPixels {
  readonly width: number;
  readonly height: number;
  /** RGBA, four channels a texel, row 0 at the TOP of the picture. */
  readonly channel: (index: number) => number;
}

/** Relative luminance of linear RGB, Rec. 709 — the weights `contrast.ts` uses. */
function luminance(r: number, g: number, b: number): number {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** The elevation of a row's centre, in radians: +π/2 at the top row, −π/2 at the bottom. */
function elevationOf(row: number, height: number): number {
  return Math.PI / 2 - ((row + 0.5) / height) * Math.PI;
}

/**
 * The cosine-weighted mean radiance of the sky's upper hemisphere — what a
 * horizontal Lambertian surface sees, divided by π — as a luminance.
 *
 * Each texel of an equirectangular image covers a solid angle proportional to
 * the cosine of its elevation, and faces a horizontal surface at the sine of
 * it, so the sum is weighted by both. Normalised by the same sum over a sky of
 * radiance 1, so a uniform sky of radiance `L` answers exactly `L`.
 *
 * `step` samples every `step`-th texel in both directions: a 2K sky is two
 * million texels, and the answer is a mean.
 */
export function upwardRadiance(sky: SkyPixels, step = 4): number {
  let weighted = 0;
  let weights = 0;
  for (let row = 0; row < sky.height / 2; row += step) {
    const elevation = elevationOf(row, sky.height);
    if (elevation <= 0) continue;
    const weight = Math.sin(elevation) * Math.cos(elevation);
    for (let column = 0; column < sky.width; column += step) {
      const at = (row * sky.width + column) * 4;
      const value = luminance(sky.channel(at), sky.channel(at + 1), sky.channel(at + 2));
      if (!Number.isFinite(value)) continue;
      weighted += weight * value;
      weights += weight;
    }
  }
  if (!(weights > 0) || !(weighted > 0)) {
    throw new Error('the sky has no upper hemisphere to light anything with');
  }
  return weighted / weights;
}

/** A colour in linear light, red, green and blue. */
export type LinearColour = readonly [number, number, number];

/**
 * What a sky lights a surface with, by the way the surface faces — #5002: the
 * mean radiance a Lambertian surface turned to the unit vector `n` of the
 * PICTURE's own frame sees is `mean + x · n.x + up · n.y + z · n.z`.
 *
 * The sky's first two bands of spherical harmonics, which is all a far tree
 * needs of it: what three prefilters from the same picture for the meshes is a
 * texture its own materials alone can read.
 */
export interface SkyIrradiance {
  readonly mean: LinearColour;
  readonly x: LinearColour;
  readonly up: LinearColour;
  readonly z: LinearColour;
}

/** The {@link SkyIrradiance} of a sky, every `step`-th texel of it read. */
export function skyIrradiance(sky: SkyPixels, step = 8): SkyIrradiance {
  const sums = Array.from({ length: 4 }, (): [number, number, number] => [0, 0, 0]);
  let weights = 0;
  for (let row = 0; row < sky.height; row += step) {
    const elevation = elevationOf(row, sky.height);
    const level = Math.cos(elevation);
    for (let column = 0; column < sky.width; column += step) {
      const at = (row * sky.width + column) * 4;
      const texel = [sky.channel(at), sky.channel(at + 1), sky.channel(at + 2)];
      if (!texel.every(Number.isFinite)) continue;
      // Azimuth as `skySunU` has it: the picture's middle column is +X.
      const round = ((column + 0.5) / sky.width - 0.5) * 2 * Math.PI;
      const way = [1, level * Math.cos(round), Math.sin(elevation), level * Math.sin(round)];
      weights += level;
      sums.forEach((sum, term) => {
        texel.forEach((value, channel) => {
          sum[channel] = (sum[channel] ?? 0) + level * value * (way[term] ?? 0);
        });
      });
    }
  }
  if (!(weights > 0)) throw new Error('a sky of no texels lights nothing');
  // The cosine lobe keeps two thirds of the first band, which itself is three
  // times the mean of the radiance times its direction.
  const [mean, x, up, z] = sums.map((sum, term): LinearColour => {
    const share = (term === 0 ? 1 : 2) / weights;
    return [sum[0] * share, sum[1] * share, sum[2] * share];
  }) as [LinearColour, LinearColour, LinearColour, LinearColour];
  return { mean, x, up, z };
}

/**
 * The elevations, in degrees, whose sky the realistic water reflects as its
 * "sky" and its "horizon" colour — #475. #459's water shader mixes two colours
 * along the reflected ray, reaching the sky's at 0.4 of the way up (about 24°);
 * these are the two bands of the HDRI those two colours stand for.
 */
export const WATER_ZENITH_BAND: readonly [number, number] = [30, 90];

/**
 * The horizon's band. @see WATER_ZENITH_BAND
 */
export const WATER_HORIZON_BAND: readonly [number, number] = [0, 10];

/**
 * The rows of an equirectangular sky whose centres lie between two
 * elevations, in degrees — or, for a sky too coarse to have a row inside the
 * band at all, the one row nearest its middle. Every row: a band ten degrees
 * deep is only fifty-odd rows of a 2K sky, and skipping rows could miss it
 * entirely. Shared by {@link skyBandRadiance} and {@link skyHorizonTable}, so
 * the table and the one colour it is blended towards are read off the same
 * rows.
 */
function bandRows(sky: SkyPixels, fromDegrees: number, toDegrees: number): readonly number[] {
  const from = (fromDegrees * Math.PI) / 180;
  const to = (toDegrees * Math.PI) / 180;
  const inBand = (row: number): boolean => {
    const elevation = elevationOf(row, sky.height);
    return elevation >= from && elevation <= to;
  };
  const rows = Array.from({ length: sky.height }, (_, row) => row).filter(inBand);
  if (rows.length > 0) return rows;
  const middle = (from + to) / 2;
  let nearest = 0;
  for (let row = 1; row < sky.height; row += 1) {
    if (
      Math.abs(elevationOf(row, sky.height) - middle) <
      Math.abs(elevationOf(nearest, sky.height) - middle)
    ) {
      nearest = row;
    }
  }
  return [nearest];
}

/**
 * The mean radiance of the sky between two elevations, in degrees, as linear
 * RGB — every column of each row, each row weighted by the cosine of its
 * elevation, which is the solid angle an equirectangular row covers. So it is
 * an average over the whole ring of sky, and turning the sky
 * ({@link skyRotation}) cannot move it.
 *
 * Throws when the band holds no finite texel: a water surface reflecting a
 * colour nobody measured is a quieter failure than a world that did not load.
 */
export function skyBandRadiance(
  sky: SkyPixels,
  fromDegrees: number,
  toDegrees: number,
  step = 4,
): LinearColour {
  const sum = [0, 0, 0];
  let weights = 0;
  for (const row of bandRows(sky, fromDegrees, toDegrees)) {
    const elevation = elevationOf(row, sky.height);
    const weight = Math.cos(elevation);
    for (let column = 0; column < sky.width; column += step) {
      const at = (row * sky.width + column) * 4;
      const r = sky.channel(at);
      const g = sky.channel(at + 1);
      const b = sky.channel(at + 2);
      if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) continue;
      sum[0] = (sum[0] ?? 0) + weight * r;
      sum[1] = (sum[1] ?? 0) + weight * g;
      sum[2] = (sum[2] ?? 0) + weight * b;
      weights += weight;
    }
  }
  if (!(weights > 0)) {
    throw new Error(
      `the sky has no texel between ${String(fromDegrees)}° and ${String(toDegrees)}°`,
    );
  }
  return [(sum[0] ?? 0) / weights, (sum[1] ?? 0) / weights, (sum[2] ?? 0) / weights];
}

/**
 * A band of the realistic sky ({@link skyBandRadiance}) as the colour the
 * water reflects: its HUE, at the brightness `targetLuminance` asks for — #475.
 *
 * ⚠️ **The hue is the photograph's and the brightness is not.** #459's water
 * was tuned against the stylised sky's two colours, and its shader is not tone
 * mapped; an HDRI's absolute radiance is whatever the photographer exposed.
 * So the realistic rungs keep the brightness the stylised world's water was
 * judged at — `three-renderer.ts` passes the luminance of `world.ts`'s own sky
 * and horizon colours — and take the colour of the sky actually drawn behind
 * the water, so a lake under a grey HDRI is grey rather than the stylised
 * world's blue. A band with no light at all answers black.
 */
export function reflectedSkyColour(band: LinearColour, targetLuminance: number): LinearColour {
  const [r, g, b] = band;
  const measured = luminance(r, g, b);
  if (!(measured > 0) || !(targetLuminance > 0)) return [0, 0, 0];
  const scale = targetLuminance / measured;
  return [r * scale, g * scale, b * scale];
}

/**
 * Where the photographed sky's own skyline ends, in degrees above the eye:
 * **5** — #544.
 *
 * `farm_field_2k.hdr` is a photograph taken standing in a field, so its lowest
 * few degrees are not sky at all: a ploughed field, a treeline and distant
 * hills, averaging 0.12 of radiance at 0°, rising to 0.67 at 4° and 0.83 at
 * 5°, and levelling at about 0.9–1.0 from 6° up — read row by row off the
 * committed file on 2026-09-26. Column by column, 83 % of the picture's
 * skyline is at or under 5° ({@link SKYLINE_CUT_TOP_DEGREES} says why #4710
 * counts 92 %). The realistic world is not that field, so where
 * the horizon ring stood lower than this, the photograph's ground was drawn
 * ABOVE the game's hills — the "white film" under a dark treeline on the
 * owner's tablet. `three-renderer.ts` §`HorizonRing` lifts every crest of the
 * realistic ring to at least this elevation ({@link skylineCrestFloor}).
 *
 * ⚠️ **A property of this one photograph.** A different `REALISTIC_SKY` needs
 * this re-read, and {@link REALISTIC_HORIZON_BAND} with it.
 */
export const REALISTIC_SKYLINE_DEGREES = 5;

/**
 * The band of the photographed sky the realistic world's far end converges on,
 * in degrees: **5° to 10°** — the sky just above the photograph's own skyline
 * ({@link REALISTIC_SKYLINE_DEGREES}), which is what the lifted crests of the
 * horizon ring stand against. #475's {@link WATER_HORIZON_BAND} starts at 0°
 * and so averages in the photographed field, which drew the hills darker than
 * the sky behind them; the water keeps it, because it re-scales the hue to the
 * stylised brightness anyway.
 */
export const REALISTIC_HORIZON_BAND: readonly [number, number] = [REALISTIC_SKYLINE_DEGREES, 10];

/**
 * How much of the photographed sky's horizon colour the realistic world's
 * distant ridge carries: **0.8** — #544.
 *
 * The stylised ring's 0.7 (`three-renderer.ts` §`HORIZON_HAZE_SHARE`) was set
 * by eye against the stylised sky, whose output is not tone mapped. Under AgX
 * the same 0.7 put the ridge only 51 % of the way from the ground's luminance
 * to the sky's in the worst column `game.browser.spec.ts` §"the distant hills"
 * reads — barely nearer the sky than the ground — and #544 asks that it
 * converge on the sky's; at 0.8 the worst of those columns is 57 %. At 1.1 km the realistic world's own fog would take a
 * hill entirely, so more haze is the physical direction as well.
 */
export const REALISTIC_HORIZON_HAZE_SHARE = 0.8;

/**
 * The lowest a crest of the realistic horizon ring may stand, in local metres:
 * `eyeY` plus the rise that puts it at `skylineDegrees` above the eye at
 * `radiusMetres` — so no crest is ever drawn below the photograph's own
 * skyline, and the sky above every hill is sky (#544).
 *
 * ⚠️ **It follows the EYE**, which the ring's own heights deliberately do not
 * — and it binds on practically EVERY realistic frame, not only once a rider
 * is high up. The floor is the eye plus `1100 · tan 5° ≈ 96 m`; the route's
 * own crests stand 30 to 150 m above the middle of its elevation
 * (`landform.ts` §`HORIZON_RISE_METRES`), and on a level route the eye is
 * about 2 m above that middle, so the lowest of the 48 crests is almost
 * always under the floor. The whole ridge is moved to it by
 * {@link ridgeLift} and, from there on, rises and falls with the rider's eye
 * one for one: in the realistic world the distant hills behave like a
 * backdrop at infinity, and a rider who climbs does NOT rise past them. That
 * is the trade — the alternative is the photographed field drawn above the
 * world — and validation 0002 Part AG asks the owner to judge it on a climb
 * and a descent.
 */
export function skylineCrestFloor(
  eyeY: number,
  radiusMetres: number,
  skylineDegrees: number = REALISTIC_SKYLINE_DEGREES,
): number {
  return eyeY + radiusMetres * Math.tan((skylineDegrees * Math.PI) / 180);
}

/**
 * How far the whole horizon ring is moved so that its lowest crest stands at
 * `floor`: `floor − min(tops)`, in metres — #544, and since #5026 down as well
 * as up.
 *
 * ⚠️ **Until #5026 it only ever lifted.** The ring's own heights stand on the
 * middle of the route's elevation, so at the foot of a climb of 1 700 m its
 * lowest crest was over 800 m above the eye, 1 100 m away: a grey wall 40°
 * high all round that hid the whole sky, its picture drawn out into vertical
 * streaks. Past the middle of the climb the same ring was a backdrop at 5°.
 *
 * The WHOLE ridge moves by this one amount, keeping its shape; clamping each
 * crest to the floor instead laid every low crest on one level line, which is
 * a hard straight edge of its own. `three-renderer.ts` §`HorizonRing.update`
 * draws with it and the browser gate's probe aims with it, so the two cannot
 * disagree about where a crest is. A floor of `-Infinity` — the stylised
 * world's — lifts nothing, and so does an empty ring.
 */
export function ridgeLift(tops: ArrayLike<number>, floor: number): number {
  let lowest = Number.POSITIVE_INFINITY;
  for (let index = 0; index < tops.length; index += 1) {
    lowest = Math.min(lowest, tops[index] as number);
  }
  return Number.isFinite(floor) && Number.isFinite(lowest) ? floor - lowest : 0;
}

/* ============================================================================
 * THE PHOTOGRAPH'S OWN SKYLINE, CUT — #4710
 * ========================================================================== */

/**
 * Where the search for the photograph's own land starts, in degrees above the
 * eye: **12** — #4710.
 *
 * {@link REALISTIC_SKYLINE_DEGREES} puts the horizon ring's LOWEST crest at 5°,
 * and 92 % of `farm_field_2k.hdr`'s columns hold nothing but sky above that.
 * The rest, 160 of its 2 048, hold the photograph's own trees: one that stands
 * to 7.5° and a row of them to 7.1°, read off the committed file by
 * {@link photographSkyline} on 2026-12-23. Where the ring's
 * crest stood lower than a tree in the same direction, its top was drawn in
 * the sky above the game's hills: a small, blurred, dark clump in the air, in
 * the same part of the sky on every route. Lifting the whole ring over the
 * tallest tree would raise every hill of every route by half again, so the
 * trees are cut out of the picture instead ({@link cutPhotographSkyline}).
 * 12° is well over the tallest of them and under the clouds a cut could eat.
 *
 * ⚠️ **A property of this one photograph**, as the skyline's 5° is.
 *
 * ⚠️ **92 % here and 83 % at {@link REALISTIC_SKYLINE_DEGREES} are two counts
 * of the same file, by two tests** (#4723). This one is
 * {@link photographSkyline}'s: a column counts when a texel above 5° is under
 * {@link SKYLINE_LAND_SHARE} of its own sky, which is a tree, and 160 do.
 * #544 did not record its test. Read again on 2026-12-23, 83 % is what a
 * lighter test gives: a texel above 5° under 0.42 of the level sky (0.996,
 * the mean of 6° to 10°), which 341 columns have. In the 183 of those that
 * hold no tree, the darkest texel above 5° stands at 5.0° to 5.2° and is
 * 0.30 to 0.75 of its own sky: the skyline's own edge, a fifth of a degree
 * over the ring's floor and too light to be drawn as a clump. So the ring's
 * 5° is over the photograph's land in 83 % of the picture by the lighter
 * test, and the cut is for the 8 % that a tree stands in.
 */
export const SKYLINE_CUT_TOP_DEGREES = 12;

/**
 * How deep the band of sky above {@link SKYLINE_CUT_TOP_DEGREES} is that a
 * column's land is told against, in degrees: **4**, so 12° to 16°.
 */
export const SKYLINE_CUT_REFERENCE_DEGREES = 4;

/**
 * A texel is the photograph's land where its luminance is under this share of
 * the sky above it in its own column: **0.3** — #4710. The committed
 * photograph's trees, where they were read on 2026-12-23, are under a fifth of
 * the sky above them; at 0.5 the search also took the edge of a cloud at 10.8°,
 * and at 0.4 and under it takes trees alone. A tree's soft edge is lighter
 * than this, which is what {@link SKYLINE_CUT_MARGIN_DEGREES} is for.
 */
export const SKYLINE_LAND_SHARE = 0.3;

/**
 * How far round a land texel the cut reaches, above it and to either side, and
 * how far under {@link REALISTIC_SKYLINE_DEGREES} it goes on, in degrees:
 * **1** — about six texels of a 2K sky. A tree's edge is leaves against sky,
 * half one and half the other; and the sky is drawn filtered, so the row just
 * under the ring's lowest crest shows a little above it.
 */
export const SKYLINE_CUT_MARGIN_DEGREES = 1;

/** The rows the cut reads: the search's, top to bottom, and the clear sky's above them. */
function skylineCutRows(height: number): {
  readonly search: readonly number[];
  readonly reference: readonly number[];
} {
  const degrees = (row: number): number => (elevationOf(row, height) * 180) / Math.PI;
  const rows = Array.from({ length: height }, (_, row) => row);
  const lowest = REALISTIC_SKYLINE_DEGREES - SKYLINE_CUT_MARGIN_DEGREES;
  return {
    search: rows.filter((row) => degrees(row) <= SKYLINE_CUT_TOP_DEGREES && degrees(row) >= lowest),
    reference: rows.filter(
      (row) =>
        degrees(row) > SKYLINE_CUT_TOP_DEGREES &&
        degrees(row) <= SKYLINE_CUT_TOP_DEGREES + SKYLINE_CUT_REFERENCE_DEGREES,
    ),
  };
}

/** One texel's luminance. */
function texelLuminance(sky: SkyPixels, row: number, column: number): number {
  const at = (row * sky.width + column) * 4;
  return luminance(sky.channel(at), sky.channel(at + 1), sky.channel(at + 2));
}

/**
 * Where the photograph's own land begins in each column of a sky — #4710: the
 * row of the highest texel between {@link SKYLINE_CUT_TOP_DEGREES} and a
 * margin under {@link REALISTIC_SKYLINE_DEGREES} that is darker than
 * {@link SKYLINE_LAND_SHARE} of the sky above it in that column, or `-1` where
 * the column holds none. A sky too coarse to have a row in either band holds
 * none.
 *
 * So a sky this answers `-1` for in every column has nothing of the
 * photograph's ground standing over the horizon ring's lowest crest, which is
 * what `realistic-second-ride.test.tsx` holds a loaded sky and each of its
 * weathers to.
 */
export function photographSkyline(sky: SkyPixels): number[] {
  const { search, reference } = skylineCutRows(sky.height);
  const tops = Array.from({ length: sky.width }, () => -1);
  if (search.length === 0 || reference.length === 0) return tops;
  for (let column = 0; column < sky.width; column += 1) {
    let clear = 0;
    for (const row of reference) clear += texelLuminance(sky, row, column);
    const land = SKYLINE_LAND_SHARE * (clear / reference.length);
    const found = search.find((row) => texelLuminance(sky, row, column) < land);
    if (found !== undefined) tops[column] = found;
  }
  return tops;
}

/**
 * Cuts the photograph's own land out of a sky, in place — #4710: every texel
 * from {@link SKYLINE_CUT_MARGIN_DEGREES} above a column's land
 * ({@link photographSkyline}) down to the same margin under
 * {@link REALISTIC_SKYLINE_DEGREES}, and the same margin of columns either
 * side, is painted with the sky of its own row: a straight blend between the
 * nearest texels left and right of it that are not cut, round the picture's
 * seam. A row with no such texel takes the row above it. So a cut keeps the
 * sky's own change with height, which a smear down from above the tree would
 * not, and has no edge.
 *
 * Nothing is cut under that margin: the horizon ring covers it on every frame
 * ({@link skylineCrestFloor}). Run on the loaded photograph before anything
 * reads it, so the environment's light, every band read off the sky and each
 * weather graded from it (`three-renderer.ts` §`weatheredSkyOf`) are the cut
 * sky's.
 *
 * `write` sets one channel of one texel, by the index {@link SkyPixels.channel}
 * reads, and `sky` must read back what it wrote. Answers how many texels were
 * painted: none for a sky with no land over the skyline, so a second cut of
 * the same sky changes nothing.
 */
export function cutPhotographSkyline(
  sky: SkyPixels,
  write: (index: number, value: number) => void,
): number {
  const tops = photographSkyline(sky);
  const { search } = skylineCutRows(sky.height);
  const last = search.at(-1);
  if (last === undefined || tops.every((top) => top < 0)) return 0;
  const { width, height } = sky;
  const marginRows = Math.ceil((SKYLINE_CUT_MARGIN_DEGREES * height) / 180);
  const marginColumns = Math.ceil((SKYLINE_CUT_MARGIN_DEGREES * width) / 360);
  // The first row cut in each column: the margin above the highest land within
  // the margin either side of it. Infinity where there is none.
  const first = tops.map((_, column) => {
    let highest = Number.POSITIVE_INFINITY;
    for (let offset = -marginColumns; offset <= marginColumns; offset += 1) {
      const top = tops[(((column + offset) % width) + width) % width] as number;
      if (top >= 0) highest = Math.min(highest, top);
    }
    return highest - marginRows;
  });
  const texel = (row: number, column: number): LinearColour => {
    const at = (row * width + column) * 4;
    return [sky.channel(at), sky.channel(at + 1), sky.channel(at + 2)];
  };
  const paint = (row: number, column: number, colour: LinearColour): void => {
    const at = (row * width + column) * 4;
    write(at, colour[0]);
    write(at + 1, colour[1]);
    write(at + 2, colour[2]);
  };
  let painted = 0;
  // Never the picture's first row: the search starts 78° down from it.
  for (let row = Math.min(...first); row <= last; row += 1) {
    const cut = (column: number): boolean => row >= (first[column] as number);
    const kept = first.findIndex((_, column) => !cut(column));
    if (kept < 0) {
      // Land all the way round: the sky of the row above, which is cut already.
      for (let column = 0; column < width; column += 1) paint(row, column, texel(row - 1, column));
      painted += width;
      continue;
    }
    // Once round the picture from a texel that is kept, a run of cut texels at a time.
    for (let step = 1; step <= width; step += 1) {
      if (!cut((kept + step) % width)) continue;
      const start = step;
      while (cut((kept + step + 1) % width)) step += 1;
      const left = texel(row, (kept + start - 1) % width);
      const right = texel(row, (kept + step + 1) % width);
      const span = step - start + 2;
      for (let at = start; at <= step; at += 1) {
        const share = (at - start + 1) / span;
        paint(row, (kept + at) % width, [
          left[0] + (right[0] - left[0]) * share,
          left[1] + (right[1] - left[1]) * share,
          left[2] + (right[2] - left[2]) * share,
        ]);
      }
      painted += step - start + 1;
    }
  }
  return painted;
}

/**
 * The colour the realistic sky is DRAWN at the horizon, in linear light — the
 * one the far end of the realistic world converges on (#544).
 *
 * `band` is {@link skyBandRadiance} over {@link REALISTIC_HORIZON_BAND}, the
 * HDRI's own radiance just above its skyline, and `backgroundIntensity` the factor three
 * multiplies every background texel by (`scene.backgroundIntensity`, which
 * `three-renderer.ts` sets to {@link environmentIntensity}). The product is
 * what reaches the tone mapper from the sky behind a distant hill, so a
 * surface handed this colour, and tone mapped the same way, is drawn at the
 * sky's own brightness.
 *
 * ⚠️ **Unlike {@link reflectedSkyColour} it keeps the photograph's
 * brightness.** The water keeps the stylised world's because its shader was
 * tuned against it; the fog and the distant hills have to MEET the drawn sky,
 * and the stylised world's horizon (`world.ts` §`HORIZON_HAZE`) is brighter
 * than the realistic sky drawn behind it — which is what drew the far hills as
 * a pale band in front of a darker sky (#544).
 */
export function drawnHorizonColour(band: LinearColour, backgroundIntensity: number): LinearColour {
  if (!(backgroundIntensity >= 0) || !Number.isFinite(backgroundIntensity)) {
    throw new Error('a sky drawn at no finite intensity has no horizon colour');
  }
  const [r, g, b] = band;
  return [r * backgroundIntensity, g * backgroundIntensity, b * backgroundIntensity];
}

/**
 * Where in the picture the sky's sun is: the brightest texel of its upper
 * hemisphere, as a horizontal texture coordinate in [0, 1) and an elevation in
 * radians.
 */
export function skySun(
  sky: SkyPixels,
  step = 2,
): { readonly u: number; readonly elevation: number } {
  let brightest = -Infinity;
  let found = { column: 0, row: 0 };
  for (let row = 0; row < sky.height / 2; row += step) {
    for (let column = 0; column < sky.width; column += step) {
      const at = (row * sky.width + column) * 4;
      const value = luminance(sky.channel(at), sky.channel(at + 1), sky.channel(at + 2));
      if (value > brightest) {
        brightest = value;
        found = { column, row };
      }
    }
  }
  return { u: (found.column + 0.5) / sky.width, elevation: elevationOf(found.row, sky.height) };
}

/** Where in the picture the sky's sun is, round it alone. @see skySun */
export function skySunU(sky: SkyPixels, step = 2): number {
  return skySun(sky, step).u;
}

/**
 * How far to turn the sky about the vertical, in radians, so that its sun
 * stands at the same azimuth as `world.ts`'s — for `scene.backgroundRotation`
 * and `scene.environmentRotation` alike.
 *
 * ## The convention, read out of three 0.185.1 rather than assumed
 *
 * - An equirectangular texture maps a direction `d` to
 *   `u = atan(d.z, d.x) / 2π + 0.5` (`common.glsl.js` §`equirectUv`), so the
 *   picture's column `u` is the azimuth `(u − 0.5) · 2π` measured from `+X`
 *   towards `+Z`.
 * - The background and the environment both sample at `Rᵀ · d`, where `R` is
 *   the rotation the scene's Euler describes (`WebGLBackground.js` and
 *   `WebGLMaterials.js` transpose it). A turn of `θ` about `+Y` therefore
 *   samples the picture at the world azimuth plus `θ`.
 *
 * So `θ` is the picture's sun azimuth less the world's. `sunX` and `sunZ` are
 * `world.ts`'s `SunStyle` components, `+X` WEST and `+Z` north since #583.
 */
export function skyRotation(sunU: number, sunX: number, sunZ: number): number {
  const picture = (sunU - 0.5) * 2 * Math.PI;
  const world = Math.atan2(sunZ, sunX);
  return picture - world;
}

/**
 * The `scene.environmentIntensity` that gives a horizontal surface exactly
 * `ambientShare` of light from the sky — the share the stylised world's
 * ambient lamp gives it, which the environment replaces.
 *
 * ⚠️ **Why the division is enough.** three's physically based diffuse term
 * from an environment is `π · C · I · albedo / π` — `getIBLIrradiance` times
 * `BRDF_Lambert` — where `C` is the prefiltered map at full roughness, which is
 * the cosine-convolved radiance {@link upwardRadiance} estimates. So a
 * horizontal surface receives `albedo · I · C`, and `I = ambientShare / C` puts
 * it at `albedo · ambientShare`: exactly the stylised world's ambient. The
 * prefilter is a GGX lobe rather than a true cosine, which is the one
 * approximation, and it errs by a few per cent on a sky this soft.
 */
export function environmentIntensity(ambientShare: number, skyUpwardRadiance: number): number {
  if (!(skyUpwardRadiance > 0)) {
    throw new Error('a sky with no light cannot be scaled to give some');
  }
  return ambientShare / skyUpwardRadiance;
}

/**
 * The most a photographic road texture may lighten or darken the gradient tint
 * it is drawn over: **±15 %**, `terrain.ts` §`ROAD_SURFACE_GRAIN`'s own bound.
 *
 * ⚠️ **The tint is information and the photograph is not** (#242, ADR 0026
 * D-2). So the photograph never colours the road: its luminance, divided by
 * its own mean — the texture's smallest mip, one texel that IS the mean — is a
 * grain the tint is multiplied by, and that grain is clamped to this band in
 * the shader. The same bound the procedural grain has, so the same worst case
 * `terrain.test.ts` holds to `MINIMUM_TINT_CONTRAST_RATIO` holds for the
 * photograph before any light reaches it; what light and tone mapping then do
 * to it is measured in the browser.
 */
export const PHOTOGRAPHIC_ROAD_GRAIN = ROAD_SURFACE_GRAIN;

/* ============================================================================
 * THE AIR — #622
 * ========================================================================== */

/**
 * How many directions the realistic sky's horizon is read in: **16**, one every
 * 22.5° of azimuth — #622.
 *
 * Enough to carry the one thing a direction changes in `farm_field_2k.hdr`'s
 * band just above its skyline — warmer and brighter on the sun's side, bluer
 * and darker where the treeline stands in the photograph — and few enough to be
 * 16 `vec3` uniforms, 192 bytes, rather than a texture. Read on 2026-09-27
 * off the committed file, bin by bin: luminance 0.46 to 1.82 against a mean of
 * 0.97, blue over red 0.98 on the sun's side against 1.05 opposite it.
 *
 * ⚠️ **That is the photograph, which the weathers are still graded from.** A
 * clear day's sky is made clear all the way round before it is read (#4976,
 * `clear-sky.ts`), and its table runs from 1.33 to 1.56 against a mean of 1.42.
 */
export const HORIZON_AZIMUTH_BINS = 16;

/**
 * The sky just above its skyline, read in {@link HORIZON_AZIMUTH_BINS}
 * directions — #622. Bin `i` is the mean of the picture's columns
 * `[i, i + 1) · width / bins`, over the rows {@link skyBandRadiance} reads and
 * weighted as it weights them, so its centre is the picture's column
 * `(i + 0.5) / bins` and — by three's equirectangular convention
 * (@see skyRotation) — the PICTURE's azimuth `((i + 0.5) / bins − 0.5) · 2π`.
 * Read once, at load, off the HDR's own texels; nothing samples the sky per
 * frame.
 *
 * With the same `step`, on a sky at least `step · bins` wide whose width they
 * divide — the committed one is 2 048 — every bin holds the same number of
 * columns, so the mean of the table IS {@link skyBandRadiance} over the same band — which is what
 * makes {@link flattenedTable} the one colour the realistic fog had before
 * #622, and the browser gate's control exactly that.
 *
 * Throws when a bin holds no finite texel, for {@link skyBandRadiance}'s reason.
 */
export function skyHorizonTable(
  sky: SkyPixels,
  fromDegrees: number,
  toDegrees: number,
  bins: number = HORIZON_AZIMUTH_BINS,
  step = 4,
): LinearColour[] {
  const sums = Array.from({ length: bins }, () => [0, 0, 0, 0]);
  // Never so coarse that a direction is skipped: a sky only a few texels wider
  // than there are bins is read column by column.
  const stride = Math.max(1, Math.min(step, Math.floor(sky.width / bins)));
  for (const row of bandRows(sky, fromDegrees, toDegrees)) {
    const weight = Math.cos(elevationOf(row, sky.height));
    for (let column = 0; column < sky.width; column += stride) {
      const at = (row * sky.width + column) * 4;
      const r = sky.channel(at);
      const g = sky.channel(at + 1);
      const b = sky.channel(at + 2);
      if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) continue;
      const sum = sums[Math.floor((column * bins) / sky.width)] as number[];
      sum[0] = (sum[0] as number) + weight * r;
      sum[1] = (sum[1] as number) + weight * g;
      sum[2] = (sum[2] as number) + weight * b;
      sum[3] = (sum[3] as number) + weight;
    }
  }
  return sums.map(([r = 0, g = 0, b = 0, weights = 0], bin) => {
    if (!(weights > 0)) {
      throw new Error(`the sky has no texel in direction ${String(bin)} of ${String(bins)}`);
    }
    return [r / weights, g / weights, b / weights] as const;
  });
}

/**
 * A table with every direction set to the table's own mean — the browser
 * gate's control for #622, and the realistic fog as it was before it: one
 * colour for every direction. @see skyHorizonTable
 */
export function flattenedTable(table: readonly LinearColour[]): LinearColour[] {
  const mean = [0, 1, 2].map(
    (channel) => table.reduce((sum, each) => sum + each[channel as 0 | 1 | 2], 0) / table.length,
  ) as unknown as LinearColour;
  return table.map(() => mean);
}

/**
 * The table's colour at a PICTURE azimuth, in radians — linearly between the
 * two bins whose centres stand either side of it, wrapping from the last bin to
 * the first. Exactly what `three-renderer.ts` §`ATMOSPHERE_FRAGMENT` does on the
 * GPU, written again here so the browser gate can predict a pixel from it.
 */
export function tableColourAt(
  table: readonly LinearColour[],
  pictureAzimuth: number,
): LinearColour {
  const bins = table.length;
  const at = (pictureAzimuth / (2 * Math.PI) + 0.5) * bins - 0.5;
  const lower = Math.floor(at);
  const share = at - lower;
  const from = table[((lower % bins) + bins) % bins] as LinearColour;
  const to = table[(((lower + 1) % bins) + bins) % bins] as LinearColour;
  return [
    from[0] + (to[0] - from[0]) * share,
    from[1] + (to[1] - from[1]) * share,
    from[2] + (to[2] - from[2]) * share,
  ];
}

/**
 * How far the realistic fog's colour leans from the one horizon colour towards
 * the sky's own colour in the direction a rider looks: **0.5** — #622.
 *
 * ⚠️ **This repository's own choice, and the owner's to re-tune** after
 * validation 0002 Part AG and #622's own row: whether a directional fog helps
 * or fights #544's lifted ridge is judged by eye on the tablet, and nothing in
 * CI can. Not 1, because a 22.5° bin of a photograph taken in a field is not
 * all air: where the photograph's treeline stands above its own skyline (17 %
 * of its columns, @see REALISTIC_SKYLINE_DEGREES) a bin carries trees, and the
 * darkest bins, 0.46 against a mean of 0.97, are exactly those. Half keeps the
 * sun's side warmer and brighter than the far side, as the band says, without
 * painting a treeline into the air. 0 is the realistic fog before #622. Since
 * #4976 a clear day's own bins are within a sixth of each other, so there it
 * changes little; under a weather it is as it was.
 */
export const REALISTIC_FOG_DIRECTION_SHARE = 0.5;

/**
 * The realistic fog's colour looking along a WORLD azimuth, in radians
 * (`atan2(z, x)` of the view ray in three's world), in whatever space `base`
 * and `table` are in — #622: `base` blended towards the table's colour at that
 * direction by `share`.
 *
 * `turn` is {@link skyRotation}'s: the picture's azimuth is the world's plus
 * it, by the same convention the background and the environment are sampled
 * with, so the fog in a direction is the sky DRAWN in that direction.
 */
export function directionalFogColour(
  base: LinearColour,
  table: readonly LinearColour[],
  share: number,
  worldAzimuth: number,
  turn: number,
): LinearColour {
  const toward = tableColourAt(table, worldAzimuth + turn);
  return [
    base[0] + (toward[0] - base[0]) * share,
    base[1] + (toward[1] - base[1]) * share,
    base[2] + (toward[2] - base[2]) * share,
  ];
}

/**
 * How much denser the realistic fog is at the bottom of a valley than on a
 * ridge: **1.25** times the density, reached {@link REALISTIC_VALLEY_DEPTH_METRES}
 * below the middle of the route's own elevation range — #622.
 *
 * ⚠️ **This repository's own choice, and the owner's to re-tune** with
 * {@link REALISTIC_FOG_DIRECTION_SHARE}. Still air pools in low ground and holds
 * its haze there; how much is a property of a morning, not a constant anybody
 * publishes. A quarter more density is about half as much again of the fog's
 * optical depth (`FogExp2` squares it), which makes a valley floor seen from
 * above read as further away without taking a ridge at the same distance with
 * it. 1 is the realistic fog before #622.
 *
 * ⚠️ **"Below the middle" is the MIDPOINT of the route's elevation range
 * (`landform.ts` §`HorizonRelief.middle`), not the MEAN elevation #622's text
 * names** — a choice, made so the haze and #544's ridge stand on one number,
 * and one the owner may reverse. The two differ most on the routes where it
 * shows: on a flat route with one 200 m climb the midpoint stands 100 m above
 * the flat, so the whole flat is 50 m or more below it and takes the FULL
 * 1.25× haze, where the mean would sit near the flat and haze almost nothing
 * but the dip below it. Validation 0002 Part AH §"#622's rows" asks the owner
 * to judge exactly that route shape.
 */
export const REALISTIC_VALLEY_HAZE = 1.25;

/**
 * How far below the middle of the route's elevation the valley haze reaches
 * its full {@link REALISTIC_VALLEY_HAZE}, in metres: **50** — about the depth of
 * `valleyRoute`'s own valley, so the haze deepens across a valley rather than
 * switching on at its rim.
 */
export const REALISTIC_VALLEY_DEPTH_METRES = 50;

/**
 * The factor the realistic fog's density is multiplied by at a height, in local
 * metres — #622: 1 at or above `middle` (the MIDPOINT of the route's own
 * elevation range, `landform.ts` §`HorizonRelief.middle` — not its mean, and
 * {@link REALISTIC_VALLEY_HAZE} says what that costs a flat route with one
 * climb), rising linearly to
 * `haze` at `depth` metres below it and no further. The same arithmetic
 * `three-renderer.ts` §`ATMOSPHERE_FRAGMENT` does on the GPU.
 *
 * The product's fog does it in GLSL; `three-renderer.ts` §`HorizonRing` calls
 * this for the haze at the far hills' foot, which has to meet that fog (#4643).
 */
export function valleyHazeFactor(
  height: number,
  middle: number,
  haze: number = REALISTIC_VALLEY_HAZE,
  depth: number = REALISTIC_VALLEY_DEPTH_METRES,
): number {
  const below = Math.min(Math.max((middle - height) / depth, 0), 1);
  return 1 + (haze - 1) * below;
}

/*
 * ## The grade #622 offered, and why AgX alone is kept
 *
 * #622 offers a grade inside `tonemapping_fragment` — contrast, saturation and
 * white balance — or a written decision that AgX alone is kept. **AgX alone is
 * kept**, for three reasons, and the owner can reverse it:
 *
 * 1. **Every colour gate the realistic world has was measured through AgX.**
 *    The road's climb and descent (`MINIMUM_TINT_CONTRAST_RATIO`, information,
 *    #242), #544's ridge between ground and sky, #621's tints, #620's ground
 *    darkening and the window glass are each held to bounds taken on this
 *    tone map. A grade moves every one of them at once, and for no reason a
 *    rider asked for.
 * 2. **There is nothing to grade TOWARDS.** ADR 0009 forbids matching another
 *    product's pictures, and the one reference this project may use — the
 *    owner's eye on the tablet — has not looked yet: validation 0002 Part AG's
 *    rows are empty. Three or four constants chosen now would be taste with no
 *    measurement behind them, and they would change the colours #544 set
 *    before anybody has judged #544.
 * 3. **A grade inside the tone map is global and a fog is not.** The fog above
 *    is patched on the realistic world's own materials. A grade would have to
 *    reach three's own background material too — or the sky would be ungraded
 *    behind a graded world, the seam #544 removed — and three builds that one.
 *
 * So there is no grade constant here, deliberately: the grade is
 * [#701](https://github.com/openzigs/onyourleft/issues/701), to be decided
 * after Part AG and #622's own by-eye rows.
 *
 * ⚠️ **Since #4639 there IS a grade, and it is not in this file**: it is
 * `realistic-look.ts` §`REALISTIC_GRADE`, accepted in ADR 0117, which reopened
 * the owner's ruling of 2026-12-10 on #701: *"no grade … Reopen if a tablet
 * ride shows the world's colour is off"*. What became of the three reasons above:
 * 1. the gates that read a colour through the tone mapping were run again
 *    under it, and the road's cue is a luminance the grade's twin is tested
 *    against; 2. the owner has since looked, at spike 0051's pictures, and
 *    asked for that look (#4637); 3. the grade is written into three's own
 *    `CustomToneMapping` hook, which three's background material reads as
 *    every other material does, so the sky is graded with the world.
 */
