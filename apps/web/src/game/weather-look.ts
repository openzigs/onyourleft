// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * How a Delivery level's dusk and rain look, in both worlds — #2508, the
 * owner's ruling on PR #2502 (#2366, ADR 0065 D-10.4): its dusk "reads as an
 * overcast day", the ground only a little darker under a blue sky with bright
 * white clouds, and its rain is "thin, sparse streaks".
 *
 * ## The world, re-lit, and nothing drawn more
 *
 * {@link weatheredWorld} takes the route's `world.ts` §`WorldStyle` and
 * returns the one the frame is drawn in: at dusk a deep blue sky over an
 * orange-pink horizon, a low warm sun, less sky light and a darker, warmer
 * ground; in rain a greyer sky, a duller sun, a little less sky light and a
 * thicker haze. The view
 * draws every frame from it (`three-renderer.ts` §`ThreeGameView.render`), so
 * the sky dome, the fog, the lamps, the ground and the water all agree, in
 * both worlds, and it costs no draw call: only colours and intensities
 * change. The realistic world's photographed sky is graded to match
 * (`realistic-light.ts` §`duskSkyTexel`) and its exposure lowered
 * (`realistic-light.ts` §`REALISTIC_DUSK_EXPOSURE_SHARE`).
 *
 * ## The drawing only
 *
 * Nothing here is read by the round, the throw, the obstacles, the ride or
 * the trainer: the frame's world is a drawing (ADR 0065 D-11). The targets
 * still show inside `delivery/in-view.ts` §`LOW_LIGHT_REVEAL_METRES`, and each
 * marker still glows, whatever the light.
 *
 * ## Any ride, since #3281
 *
 * An ordinary ride carries a look too (`port.ts` §`SceneFrame.weather`, the
 * rider's choice in `ride-sky.ts`), drawn through these same functions, with
 * one look a level never states — **overcast**: the rain's grey sky, a
 * lighter grey and a less dull sun, with a dry road. ⚠️ **An ordinary ride's
 * rain keeps the haze** ({@link weatheredWorld}'s `thickensHaze`): no look
 * shortens how far ahead the rider sees the road there, and the 40 m reveal
 * is Delivery's alone.
 *
 * ## Stronger cloud, since PR #3409
 *
 * The owner's ruling of 2026-11-28 on PR #3409, from the tablet: dusk as it
 * is; overcast and rain stronger, in both worlds. So under cloud
 *
 * - the sky and the light are darker and greyer (the shares below, and in
 *   the realistic world `realistic-light.ts` §`realisticExposureShareIn` and
 *   §`realisticSkyShareIn`);
 * - the light comes from high overhead ({@link CLOUD_SUN_ELEVATION_DEGREES})
 *   and every sun shadow is lighter ({@link shadowShareIn}), the rider's
 *   included, so the shadows are soft and short. Since #4644 the realistic
 *   rider's is as dark as this weather's light makes it (`rider-light.ts`
 *   §`shadowDarkness`): 0.48 on a clear day, 0.14 under an overcast and 0.085
 *   in rain, where it was 0.45, 0.225 and 0.135. At dusk it is the 0.45 the
 *   owner approved ({@link riderShadowIn});
 * - in rain the road is wet: darker ({@link RAIN_ROAD_TINT},
 *   {@link WET_ROAD_SHADE}) with a little of the sky's sheen
 *   ({@link RAIN_ROAD_SHEEN}, {@link WET_ROAD_ROUGHNESS});
 * - and an ordinary ride's rain falls, as a Delivery round's does: the
 *   belt's ONE instanced call (`three-renderer.ts` §`DeliveryBelt`), none
 *   under `prefers-reduced-motion` (#2366's convention). Its only call; the
 *   rest is colours, intensities and one uniform.
 *
 * This project's own numbers, for the owner's approval in #2508's pull
 * request, and the overcast's in #3281's. Pure: no three, no DOM.
 */

import type { DeliveryWeatherFrame } from './port';
import type { SunStyle, WorldStyle } from './world';

/** The sky overhead at dusk, sRGB: a deep blue. */
export const DUSK_SKY_COLOUR = 0x28335f;

/** The sky at the horizon at dusk, and what the haze converges on, sRGB: an orange-pink. */
export const DUSK_HORIZON_COLOUR = 0xd98a62;

/** The sun's light at dusk, sRGB: a low warm orange. White by day. */
export const DUSK_SUN_COLOUR = 0xffa060;

/** The sun's light by day: white, as `three-renderer.ts` §`WorldLamps` has always lit it. */
export const DAY_SUN_COLOUR = 0xffffff;

/** How high the sun stands at dusk, degrees above the horizon, its bearing kept. */
export const DUSK_SUN_ELEVATION_DEGREES = 8;

/**
 * What share of its daytime light the sun gives at dusk. **0.65** since #2968
 * (0.55 before): the owner's tablet ride of 2026-11-20, *"evening might be a
 * bit too dark"*.
 */
export const DUSK_DIRECT_SHARE = 0.65;

/** What share of its daytime light the sky gives at dusk. **0.6** since #2968 (0.45 before). */
export const DUSK_AMBIENT_SHARE = 0.6;

/**
 * The ground's colour at dusk, as a share of its daytime colour, each channel:
 * darker, and warmer. Lifted by #2968 from `[0.62, 0.52, 0.44]`, its warmth kept.
 */
export const DUSK_GROUND_TINT: readonly [number, number, number] = [0.74, 0.63, 0.54];

/** How much thicker the haze is in rain. */
export const RAIN_FOG_SHARE = 1.8;

/**
 * How much thicker the haze is in rain AT DUSK — #2968, the owner: *"distance
 * looks very foggy not sure if it should"*. The dusk's dim light already
 * shortens what a rider can see, so the rain's haze stacked on it at
 * {@link RAIN_FOG_SHARE} hid a house at the marker distance (`delivery/in-view.ts`
 * §`LOW_LIGHT_REVEAL_METRES`, 40 m). This project's own number, for the
 * owner's approval in #2968's pull request.
 */
export const RAIN_DUSK_FOG_SHARE = 1.2;

/** The grey a rain sky is drawn toward, sRGB. */
export const RAIN_SKY_GREY = 0x6b737c;

/**
 * How far toward {@link RAIN_SKY_GREY} the sky and the horizon are drawn in
 * rain — #2508's 0.55, **0.85** since the owner's ruling of 2026-11-28 on PR
 * #3409 ("a darker, greyer sky and light").
 */
export const RAIN_GREY_SHARE = 0.85;

/**
 * What share of its light the sun gives through rain cloud — #2508's 0.5,
 * **0.2** since PR #3409's ruling: under rain cloud the sun is all but gone,
 * and what lights the world is the sky.
 */
export const RAIN_DIRECT_SHARE = 0.2;

/** What share of its light the sky gives under rain cloud — #2508's 0.8, **0.7** since PR #3409's ruling. */
export const RAIN_AMBIENT_SHARE = 0.7;

/**
 * How far toward {@link RAIN_SKY_GREY} the sky and the horizon are drawn when
 * overcast — #3281's 0.4, **0.7** since PR #3409's ruling: still less than rain's.
 */
export const OVERCAST_GREY_SHARE = 0.7;

/**
 * What share of its light the sun gives through an overcast — #3281's 0.65,
 * **0.35** since PR #3409's ruling: still more than through rain cloud.
 */
export const OVERCAST_DIRECT_SHARE = 0.35;

/** What share of its light the sky gives under an overcast — #3281's 0.9, **0.85** since PR #3409's ruling. */
export const OVERCAST_AMBIENT_SHARE = 0.85;

/**
 * How high the sun's light comes from under an overcast or rain cloud,
 * degrees above the horizon, its bearing kept — PR #3409's ruling ("soft or
 * no sun shadows, the rider's included"): **80**. Under cloud the light is
 * the sky's, from above, so every shadow this program casts from the one sun
 * (`contact-shadow.ts` §`sunThrowPerMetre`, the stylised shadow map, the
 * realistic riders' silhouettes and the scenery's ground blobs) falls short,
 * under its caster, as a soft contact shadow does on a grey day. The bearing
 * is kept so the realistic world's photographed sky is not turned.
 */
export const CLOUD_SUN_ELEVATION_DEGREES = 80;

/**
 * How dark a shadow is under an overcast, and under rain cloud, as a share of
 * its clear-day darkness — PR #3409's ruling: **0.5** and **0.3**. Applied by
 * `three-renderer.ts` to every sun shadow it draws, the riders' and the
 * scenery's, in both worlds, as a material's opacity or a uniform: no call.
 * ⚠️ What the realistic world lights takes it as a share of the SUN and not of
 * a darkness: the shade on the road since #4682, and the riders' own shadows
 * since #4644, which are therefore lighter than this share of a clear day's
 * (dusk's is stated: {@link riderShadowIn}).
 * @see shadowShareIn
 */
export const OVERCAST_SHADOW_SHARE = 0.5;
export const RAIN_SHADOW_SHARE = 0.3;

/**
 * Whether `weather` greys the sky — #3281: rain does, and so does an
 * overcast. The realistic world grades its photograph once for both
 * (`three-renderer.ts` §`weatheredSkyOf`).
 */
export function greysTheSky(weather?: DeliveryWeatherFrame): boolean {
  return weather?.rain === true || weather?.overcast === true;
}

/** `from` moved `share` of the way to `to`, each sRGB channel. */
function mixed(from: number, to: number, share: number): number {
  let out = 0;
  for (const shift of [16, 8, 0]) {
    const a = (from >> shift) & 0xff;
    const b = (to >> shift) & 0xff;
    out |= Math.round(a + (b - a) * share) << shift;
  }
  return out;
}

/** `colour` with each sRGB channel scaled by its share of `tint`. */
function tinted(colour: number, tint: readonly [number, number, number]): number {
  let out = 0;
  // A plain loop, not a callback over an array: `sceneryShadeIn` calls this every frame.
  for (let channel = 0; channel < 3; channel += 1) {
    const shift = 16 - 8 * channel;
    const value = Math.round(((colour >> shift) & 0xff) * (tint[channel] as number));
    out |= Math.min(255, Math.max(0, value)) << shift;
  }
  return out;
}

/** `sun` stood `degrees` above the horizon, its bearing kept, a unit vector. */
function sunAt(sun: SunStyle, degrees: number): SunStyle {
  const level = Math.hypot(sun.x, sun.z);
  // An overhead sun has no bearing: it sets in the north.
  const [x, z] = level > 1e-9 ? [sun.x / level, sun.z / level] : [0, 1];
  const elevation = (degrees * Math.PI) / 180;
  return { ...sun, x: x * Math.cos(elevation), y: Math.sin(elevation), z: z * Math.cos(elevation) };
}

/** The sun at dusk: low, its bearing kept, and dimmer. */
function duskSun(sun: SunStyle): SunStyle {
  return {
    ...sunAt(sun, DUSK_SUN_ELEVATION_DEGREES),
    ambient: sun.ambient * DUSK_AMBIENT_SHARE,
    direct: sun.direct * DUSK_DIRECT_SHARE,
  };
}

/**
 * How dark a sun shadow is drawn under `weather`, as a share of its clear-day
 * darkness — PR #3409's ruling: {@link RAIN_SHADOW_SHARE} in rain,
 * {@link OVERCAST_SHADOW_SHARE} under an overcast, 1 otherwise (dusk keeps its
 * shadows, approved as it is).
 */
export function shadowShareIn(weather?: DeliveryWeatherFrame): number {
  if (weather?.rain === true) return RAIN_SHADOW_SHARE;
  if (weather?.overcast === true) return OVERCAST_SHADOW_SHARE;
  return 1;
}

/**
 * How dark a realistic rider's own shadow is drawn at dusk: **0.45**, an alpha
 * of black, the darkness the owner approved dusk with on 2026-11-28 (PR #3409).
 * Worked out from dusk's light as in every other weather it is 0.18 (#4644),
 * and the long evening shadow, which is most of what a low sun shows on the
 * road, is all but gone. So it is darker than a tree's shadow beside it.
 */
export const DUSK_RIDER_SHADOW = 0.45;

/**
 * The darkness a realistic rider's shadow is drawn with whatever the light
 * makes it, where the owner approved one: {@link DUSK_RIDER_SHADOW} at dusk
 * under an open sky. `undefined` in every other weather, a dusk of cloud or
 * rain among them, where `rider-light.ts` §`shadowDarkness` works it out.
 */
export function riderShadowIn(weather?: DeliveryWeatherFrame): number | undefined {
  return weather?.dusk === true && !greysTheSky(weather) ? DUSK_RIDER_SHADOW : undefined;
}

/**
 * The world a frame is drawn in, under `weather` — #2508. Clear daylight, or
 * no weather, is `world` itself. Dusk and rain together are dusk, then rain;
 * an overcast (#3281) is drawn only without rain, which already greys the
 * sky more. `thickensHaze` is a Delivery round's (#3281): rain thickens the
 * haze there, beside its markers' 40 m reveal, and on an ordinary ride it
 * does not, so no look shortens how far ahead the road is seen.
 */
export function weatheredWorld(
  world: WorldStyle,
  weather?: DeliveryWeatherFrame,
  thickensHaze = true,
): WorldStyle {
  if (weather === undefined || (!weather.dusk && !greysTheSky(weather))) return world;
  let out = world;
  if (weather.dusk) {
    out = {
      ...out,
      skyColour: DUSK_SKY_COLOUR,
      horizonColour: DUSK_HORIZON_COLOUR,
      groundColour: tinted(out.groundColour, DUSK_GROUND_TINT),
      sun: duskSun(out.sun),
    };
  }
  if (weather.rain) {
    out = {
      ...out,
      skyColour: mixed(out.skyColour, RAIN_SKY_GREY, RAIN_GREY_SHARE),
      horizonColour: mixed(out.horizonColour, RAIN_SKY_GREY, RAIN_GREY_SHARE),
      // #2968: thinner when the dusk is already dimming the distance; #3281:
      // thickened on a Delivery round only.
      fogDensity: thickensHaze
        ? out.fogDensity * (weather.dusk ? RAIN_DUSK_FOG_SHARE : RAIN_FOG_SHARE)
        : out.fogDensity,
      sun: {
        // PR #3409: the light from above, so the shadows fall short and soft.
        ...sunAt(out.sun, CLOUD_SUN_ELEVATION_DEGREES),
        ambient: out.sun.ambient * RAIN_AMBIENT_SHARE,
        direct: out.sun.direct * RAIN_DIRECT_SHARE,
      },
    };
  } else if (weather.overcast === true) {
    // #3281: the rain's grey, lighter, and its haze untouched.
    out = {
      ...out,
      skyColour: mixed(out.skyColour, RAIN_SKY_GREY, OVERCAST_GREY_SHARE),
      horizonColour: mixed(out.horizonColour, RAIN_SKY_GREY, OVERCAST_GREY_SHARE),
      sun: {
        ...sunAt(out.sun, CLOUD_SUN_ELEVATION_DEGREES),
        ambient: out.sun.ambient * OVERCAST_AMBIENT_SHARE,
        direct: out.sun.direct * OVERCAST_DIRECT_SHARE,
      },
    };
  }
  return out;
}

/**
 * The stylised road's paint at dusk, linear, each channel — #2508: the road's
 * colours are its own and unlit (`terrain.ts`), so the dusk's light does not
 * reach them, and an unlit pale road under a dark sky reads as day. About
 * 0.6 of its daytime brightness, a little warm. Lifted by #2968 from
 * `[0.36, 0.32, 0.28]`, so the road reads at dusk. Its gradient tint keeps its
 * contrast: every colour on the road is scaled alike.
 */
export const DUSK_ROAD_TINT: readonly [number, number, number] = [0.46, 0.41, 0.36];

/**
 * The stylised road's paint in rain, linear: darker, as a wet road is —
 * #2508's [0.7, 0.7, 0.72], **[0.5, 0.52, 0.56]** since PR #3409's ruling
 * ("a wet-looking road, darker"), a little cooler for the grey sky in it.
 */
export const RAIN_ROAD_TINT: readonly [number, number, number] = [0.5, 0.52, 0.56];

/**
 * How much of the sky a wet road gives back at a grazing look — PR #3409's
 * ruling ("with a little sheen"): **0.45**. The stylised road's fragment
 * mixes toward the drawn horizon's colour by this share times
 * `(1 − |view.y|)⁴`, so the road far ahead, seen edge-on, shines with the sky
 * and the road under the rider, seen from above, does not
 * (`three-renderer.ts` §`withWetSheen`). One uniform, no texture and no call.
 * The realistic road is a lit material and takes {@link WET_ROAD_ROUGHNESS}
 * instead, which gives the photographed sky back the same way.
 * @see wetSheenIn
 */
export const RAIN_ROAD_SHEEN = 0.45;

/**
 * The realistic road in rain — PR #3409's ruling: its colour **0.6** of the
 * dry photograph's, each channel, and its roughness **0.35** where the dry
 * road's is 0.9 (`three-renderer.ts` §`photographicRoadMaterial`), so the
 * environment's grey sky glints off it. A material's colour and roughness,
 * changed per frame: no texture, no shader and no call.
 */
export const WET_ROAD_SHADE = 0.6;
export const WET_ROAD_ROUGHNESS = 0.35;

/** How much sky the stylised road gives back under `weather`: {@link RAIN_ROAD_SHEEN} in rain, nought dry. */
export function wetSheenIn(weather?: DeliveryWeatherFrame): number {
  return weather?.rain === true ? RAIN_ROAD_SHEEN : 0;
}

/** The stylised road's paint under `weather`, linear: white (its own colours) in clear daylight. */
export function roadTintIn(weather?: DeliveryWeatherFrame): readonly [number, number, number] {
  const tint: [number, number, number] = [1, 1, 1];
  for (const [on, by] of [
    [weather?.dusk === true, DUSK_ROAD_TINT],
    [weather?.rain === true, RAIN_ROAD_TINT],
  ] as const) {
    if (!on) continue;
    for (const channel of [0, 1, 2] as const) tint[channel] *= by[channel];
  }
  return tint;
}

/**
 * The light a lit room's window gives at dusk, linear — #2968, the owner on
 * the tablet: *"shouldn't the houses have lights on"*. Added to a mapped
 * house's facade where its window is a room lit at dusk
 * ({@link DUSK_LIT_ROOM_SHARE}), after its light, so it is the same at any sun:
 * a warm lamp-light, which also tells the rider a house is there. The
 * realistic world's dusk exposure (`realistic-light.ts`
 * §`REALISTIC_DUSK_EXPOSURE_SHARE`) still scales it. This project's own
 * number, for the owner's approval in #2968's pull request.
 */
export const DUSK_WINDOW_GLOW: readonly [number, number, number] = [0.95, 0.62, 0.28];

/**
 * The share of a house's windows lit at dusk — #2968: **0.45**, where by day
 * one in five rooms is lit (`facade.ts` §`litRoomAt`). On the same hash, so a
 * room lit by day is lit at dusk too, and at 0.45 a house of six windows has
 * one or more lit about 97 times in a hundred. This project's own number, for
 * the owner's approval in #2968's pull request.
 */
export const DUSK_LIT_ROOM_SHARE = 0.45;

/** No window glows by day. */
const NO_WINDOW_GLOW: readonly [number, number, number] = Object.freeze<[number, number, number]>([
  0, 0, 0,
]);

/** The light a lit room's window gives under `weather`, linear: {@link DUSK_WINDOW_GLOW} at dusk, nought otherwise. */
export function windowGlowIn(weather?: DeliveryWeatherFrame): readonly [number, number, number] {
  return weather?.dusk === true ? DUSK_WINDOW_GLOW : NO_WINDOW_GLOW;
}

/**
 * The light a street lamp's lantern gives at dusk, linear — #3408: a warm
 * white, brighter than a lit room's window ({@link DUSK_WINDOW_GLOW}) because a
 * lamp is the light and a window is a room lit behind glass. Added after the
 * light, so it is the same at any sun. This project's own number, for the
 * owner's approval in #3408's pull request.
 */
export const DUSK_LAMP_GLOW: readonly [number, number, number] = [1.2, 0.9, 0.55];

/**
 * The light a bicycle's rear light gives at dusk, linear — #3408: a red, as
 * a rear light must be. This project's own number, for the owner's approval in
 * #3408's pull request.
 */
export const DUSK_TAIL_LAMP_GLOW: readonly [number, number, number] = [1.1, 0.03, 0.02];

/**
 * The light a lamp's lantern gives under `weather`, linear —
 * {@link DUSK_LAMP_GLOW} at dusk, nought otherwise: nothing is lit in clear
 * daylight, overcast or rain (#3408), so a frame with no weather adds nought.
 */
export function lampGlowIn(weather?: DeliveryWeatherFrame): readonly [number, number, number] {
  return weather?.dusk === true ? DUSK_LAMP_GLOW : NO_WINDOW_GLOW;
}

/** The light a bicycle's rear light gives under `weather`, linear: {@link DUSK_TAIL_LAMP_GLOW} at dusk, nought otherwise. */
export function tailLampGlowIn(weather?: DeliveryWeatherFrame): readonly [number, number, number] {
  return weather?.dusk === true ? DUSK_TAIL_LAMP_GLOW : NO_WINDOW_GLOW;
}

/** The colour the sun's lamp is lit in, under `weather`: warm at dusk, white otherwise. */
export function sunColourIn(weather?: DeliveryWeatherFrame): number {
  return weather?.dusk === true ? DUSK_SUN_COLOUR : DAY_SUN_COLOUR;
}

/** An sRGB channel in [0, 1], in linear light. */
function linearOf(channel: number): number {
  return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
}

/** Channel `channel` (0 red, 1 green, 2 blue) of a packed sRGB colour, in linear light. */
function linearChannelOf(colour: number, channel: number): number {
  return linearOf(((colour >> (16 - 8 * channel)) & 0xff) / 255);
}

/**
 * How the scenery is shaded under `weather`, linear, each channel — the
 * owner's ruling on PR #2522 ("trees stay bright green and look pasted on"):
 * at dusk **exactly the ground's own darkening**, the linear light of the
 * route's ground tinted by {@link DUSK_GROUND_TINT} over that of its ground,
 * so a tree, a shrub, a hedge and a far impostor go down with the verge they
 * stand on, and warm with it. White (nothing) otherwise: rain re-lights them
 * through the sun, as it does the ground. `world` is the route's own, before
 * the weather. Applied by `three-renderer.ts` to the stylised scenery's
 * colour and to the realistic vegetation's and hedges' surface colour, and
 * to no draw call. Written into `out` and returned, so the frame that asks
 * allocates nothing (#240 NFR-3).
 */
export function sceneryShadeIn(
  world: WorldStyle,
  weather?: DeliveryWeatherFrame,
  out: [number, number, number] = [1, 1, 1],
): [number, number, number] {
  if (weather?.dusk !== true) {
    out.fill(1);
    return out;
  }
  const dusk = tinted(world.groundColour, DUSK_GROUND_TINT);
  for (let channel = 0; channel < 3; channel += 1) {
    const from = linearChannelOf(world.groundColour, channel);
    // A channel the ground has none of takes the tint's own share of it.
    out[channel] =
      from > 0
        ? linearChannelOf(dusk, channel) / from
        : linearOf(DUSK_GROUND_TINT[channel] as number);
  }
  return out;
}

/**
 * How much of the route's own light reaches a surface under the drawn
 * world's sun, linear, each channel — PR #2522: the sky's share and half the
 * sun's (a surface turned no way in particular), the sun's in its colour
 * ({@link sunColourIn}), `drawn` over `day`. 1 in clear daylight; at dusk
 * dimmer and warm, in rain dimmer. For what the lamps do not reach: a far
 * tree's impostor, whose relight is a ratio and so keeps its daytime
 * brightness under any sun, and the rain's streaks, which are unlit.
 * Written into `out` and returned, as {@link sceneryShadeIn} is.
 */
export function sunShareIn(
  day: SunStyle,
  drawn: SunStyle,
  weather?: DeliveryWeatherFrame,
  out: [number, number, number] = [1, 1, 1],
): [number, number, number] {
  const whole = day.ambient + day.direct / 2;
  const sun = sunColourIn(weather);
  for (let channel = 0; channel < 3; channel += 1) {
    out[channel] =
      whole > 0 ? (drawn.ambient + (drawn.direct / 2) * linearChannelOf(sun, channel)) / whole : 1;
  }
  return out;
}

/**
 * A frame's {@link sceneryShadeIn} and {@link sunShareIn}, held — PR #2522's
 * review: the renderer asks every frame, in clear weather too, and the
 * answer changes only with the route's ground colour, its sun's light and
 * the weather. Worked out again only when one of those changes, into the
 * same two tuples, so a frame allocates nothing for them (#240 NFR-3).
 */
export class WeatherShading {
  /** The scenery's shade, linear, each channel. @see sceneryShadeIn */
  readonly shade: [number, number, number] = [1, 1, 1];
  /** The share of the route's light the frame's sun gives, linear. @see sunShareIn */
  readonly share: [number, number, number] = [1, 1, 1];
  // NaN matches nothing, so the first frame always works them out.
  #ground = Number.NaN;
  #ambient = Number.NaN;
  #direct = Number.NaN;
  #dusk = false;
  #rain = false;
  #overcast = false;

  /** This frame's, for `world` (the route's own, before the weather) under `weather`. */
  update(world: WorldStyle, weather?: DeliveryWeatherFrame): void {
    const dusk = weather?.dusk === true;
    const rain = weather?.rain === true;
    const overcast = weather?.overcast === true;
    // The drawn sun's light follows from the route's and the weather alone,
    // and only its ambient and direct reach the share.
    if (
      world.groundColour === this.#ground &&
      world.sun.ambient === this.#ambient &&
      world.sun.direct === this.#direct &&
      dusk === this.#dusk &&
      rain === this.#rain &&
      overcast === this.#overcast
    ) {
      return;
    }
    this.#ground = world.groundColour;
    this.#ambient = world.sun.ambient;
    this.#direct = world.sun.direct;
    this.#dusk = dusk;
    this.#rain = rain;
    this.#overcast = overcast;
    sceneryShadeIn(world, weather, this.shade);
    sunShareIn(world.sun, weatheredWorld(world, weather).sun, weather, this.share);
  }
}
