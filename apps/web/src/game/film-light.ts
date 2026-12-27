// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The light a film shot is taken in — #4962: a low, warm sun placed for each
 * shot, the sky that goes with it, real shadows from it, and leaves it shines
 * through. The film's alone.
 *
 * ## ⚠️ No rider is ever drawn in it
 *
 * `golden` is not one of `ride-sky.ts` §`RIDE_LOOKS`, no setting names it, and
 * nothing here is reached but from a film shot (`capture-film.ts`
 * §`FilmShot`), which only the capture build reads. Every use of this module
 * in `three-renderer.ts` stands behind that build's mode, read inline, so the
 * bundler drops it from every other build; {@link FILM_SUN_MARK} is what
 * `tools/capture/capture-stays-out.ts` would find if it did not.
 *
 * ## Why the ride's own dusk would not do
 *
 * Dusk is a light to ride in: its sun is under the trees, at 8°, its sky is
 * dark, and nothing the sun does not reach has any light in it. Let in to a
 * camera a stop and a half more it was an even, dull pink. What a film is lit
 * by at that hour is a sun still strong and already warm, a sky still blue
 * across from it, and what the light passes through.
 *
 * ## The shadows are the sun's own
 *
 * A ride's shade is a window of soft stand-ins, 0.8 m a texel
 * (`shade-window.ts`): right for a glance on the move and shapeless on a
 * picture that rests on it. A film shot's are a real map of what is drawn,
 * leaf by leaf: wide over all a shot sees, and fine round what it is of
 * ({@link FILM_SHADE}). `three-renderer.ts` §`FilmSun` draws them.
 *
 * Pure: no three, no DOM.
 */

import type { LinearColour } from './realistic-light';
import type { RealisticShares } from './realistic-look';
import type { WorldStyle } from './world';

/** What the shadow map is called: the mark no product build may carry (`capture-stays-out.ts`). */
export const FILM_SUN_MARK = 'oyl-film-sun';

/** Where a shot's sun is. */
export interface FilmSunPlace {
  /** Above the horizon, degrees. */
  readonly elevationDegrees: number;
  /** Where it stands, degrees clockwise from north: 270 is a sun in the west. */
  readonly bearingDegrees: number;
}

/** The unit vector from the ground toward `place`, in `world.ts` §`SunStyle`'s frame: `x` west, `z` north. */
export function filmSunToward({ elevationDegrees, bearingDegrees }: FilmSunPlace): {
  readonly x: number;
  readonly y: number;
  readonly z: number;
} {
  const up = (elevationDegrees * Math.PI) / 180;
  const round = (bearingDegrees * Math.PI) / 180;
  return {
    x: -Math.sin(round) * Math.cos(up),
    y: Math.sin(up),
    z: Math.cos(round) * Math.cos(up),
  };
}

/** How dense the air is beside the route's own: a light haze, which takes the far city and leaves the trees. */
export const GOLDEN_FOG_SHARE = 1.1;

/**
 * How far that haze is the colour of the sky behind it, and not of the whole
 * horizon's: with a gold sky one way and a blue one the other, their mean is
 * white, and what was far away looked to be under snow.
 */
export const GOLDEN_AIR_SHARE = 0.95;

/**
 * How much brighter the sky is drawn, and the haze that converges on it, than
 * the light it is worked out to give: with the sun that low the air itself is
 * lit, and stands well above what is in the shade.
 */
export const GOLDEN_SKY_SHARE = 1.75;

/** The stylised sky's two colours, packed sRGB, for whatever reads them off the world. */
export const GOLDEN_SKY_COLOUR = 0x86a9cf;
export const GOLDEN_HORIZON_COLOUR = 0xf0d2a8;

/** How far off a golden shot still draws a side road, metres. @see goldenSideRoads */
export const GOLDEN_SIDE_ROAD_METRES = 150;

/**
 * The side roads a golden shot draws — #4971: those that come within
 * {@link GOLDEN_SIDE_ROAD_METRES} of the camera. The haze is the blue of the
 * sky across from the sun. Over lit grass it is a soft grey; over tarmac, which
 * gives next to no light of its own, it is all there is, and a road on a far
 * bank was a bright blue streak in the grass. Left out, there is grass there.
 */
export function goldenSideRoads<R extends { readonly segments: ArrayLike<number> }>(
  roads: readonly R[],
  eye: { readonly x: number; readonly z: number },
): readonly R[] {
  return roads.filter(({ segments }) => {
    for (let at = 0; at + 1 < segments.length; at += 2) {
      const [x, z] = [segments[at] as number, segments[at + 1] as number];
      if (Math.hypot(x - eye.x, z - eye.z) < GOLDEN_SIDE_ROAD_METRES) return true;
    }
    return false;
  });
}

/** The world a golden shot is drawn in: `world` with the shot's own sun and a light haze. */
export function goldenWorld(world: WorldStyle, place: FilmSunPlace): WorldStyle {
  return {
    ...world,
    skyColour: GOLDEN_SKY_COLOUR,
    horizonColour: GOLDEN_HORIZON_COLOUR,
    fogDensity: world.fogDensity * GOLDEN_FOG_SHARE,
    sun: { ...world.sun, ...filmSunToward(place) },
  };
}

/**
 * How the realistic world is lit by that sun, as `realistic-look.ts` has a
 * clear day's: a sun at 15° gives level ground a quarter of its light, so it
 * is over twice as strong, and the sky fills in what it does not reach.
 */
export const GOLDEN_LIGHT: RealisticShares = {
  sun: 3.5,
  sky: 0.92,
  leafSun: 2.9,
  leafSky: 0.92,
  // #4981: a film shot's leaves let its own sun through, by its own shadows. @see filmLeafGlsl
  leafThrough: 0,
  fog: 1,
  exposure: 1.45,
  sunColour: 0xffcf98,
};

/**
 * What a bush that keeps its leaves is drawn at in this light, a share of its
 * own colour a channel — #4971: among trees that have turned, a green the
 * midsummer ride is balanced for is the brightest thing on the bank. Less of
 * the green and the blue, so it is a tired olive and not a dark green.
 */
export const GOLDEN_BUSHES: LinearColour = [0.95, 0.6, 0.4];

/**
 * The golden sky's own colours, linear, as shares of the photographed sky's
 * mean: overhead and at the horizon away from the sun, and what the sun adds,
 * near it and over a wide arc round it.
 */
export const GOLDEN_SKY = {
  zenith: [0.13, 0.42, 1.3] as LinearColour,
  horizon: [0.17, 0.42, 1.15] as LinearColour,
  /** Added in full at the sun, and by half {@link GOLDEN_SKY.glowDegrees} from it. */
  glow: [2.6, 1.65, 0.6] as LinearColour,
  glowDegrees: 14,
  warm: [2.0, 1.25, -0.4] as LinearColour,
  warmDegrees: 40,
  /** What a cloud is lit to where the sun is on it, and where it is in its own shade. */
  cloudLit: [3.3, 2.6, 2.0] as LinearColour,
  cloudShade: [0.95, 1.05, 1.4] as LinearColour,
} as const;

/** A direction as three numbers: `x` across the sun's bearing, `y` up, `z` along it. */
type Way = readonly [x: number, y: number, z: number];

/** A number from 0 to 1 for a corner of the cloud's grid, the same one each time. */
function chanceAt(x: number, y: number, z: number): number {
  let mixed = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 1274126177);
  mixed = Math.imul(mixed ^ (mixed >>> 13), 1103515245);
  return ((mixed ^ (mixed >>> 16)) >>> 0) / 4294967296;
}

/** Smooth noise, 0 to 1. */
function noiseAt([x, y, z]: Way): number {
  const [cx, cy, cz] = [Math.floor(x), Math.floor(y), Math.floor(z)];
  const ease = (t: number): number => t * t * (3 - 2 * t);
  const [tx, ty, tz] = [ease(x - cx), ease(y - cy), ease(z - cz)];
  let sum = 0;
  for (let corner = 0; corner < 8; corner += 1) {
    const [dx, dy, dz] = [corner & 1, (corner >> 1) & 1, corner >> 2];
    const share = (dx ? tx : 1 - tx) * (dy ? ty : 1 - ty) * (dz ? tz : 1 - tz);
    sum += share * chanceAt(cx + dx, cy + dy, cz + dz);
  }
  return sum;
}

/** How thick a cloud is in a direction: noise of five sizes, wider than it is tall. */
function thicknessAt([x, y, z]: Way): number {
  let sum = 0;
  let share = 0.5;
  let size = CLOUD_SIZE;
  for (let octave = 0; octave < 5; octave += 1) {
    sum += share * noiseAt([x * size + 17 * octave, y * size * CLOUD_FLATNESS, z * size]);
    share *= 0.5;
    size *= 2.07;
  }
  return sum / 0.96875;
}

/** How many of the biggest clouds there are across a radian of sky, and how much wider than tall. */
const CLOUD_SIZE = 4.2;
const CLOUD_FLATNESS = 3;

const eased = (from: number, to: number, at: number): number => {
  const t = Math.min(1, Math.max(0, (at - from) / (to - from)));
  return t * t * (3 - 2 * t);
};

/**
 * The film's own clouds: how much of the sky one covers in a direction, and
 * how much of it is in the sun, each 0 to 1. Fair-weather ones, most of them
 * low, where a shot sees the sky: the photograph's are high, and the haze it
 * has under them is grey.
 */
export function goldenCloud(
  elevation: number,
  round: number,
  sunElevation: number,
): { readonly cover: number; readonly lit: number } {
  const level = Math.cos(elevation);
  const way: Way = [level * Math.sin(round), Math.sin(elevation), level * Math.cos(round)];
  const thick = thicknessAt(way);
  // None on the horizon itself, most of them low, few overhead.
  const cover =
    eased(0.5, 0.66, thick - 0.13 * eased(0.35, 0.9, way[1])) * eased(0.01, 0.06, way[1]);
  if (cover === 0) return { cover, lit: 0 };
  // Thinner a little way towards the sun, and above, is the side the sun is on.
  const sunward = thicknessAt([
    way[0],
    way[1] + 0.03 + 0.02 * Math.sin(sunElevation),
    way[2] + 0.05,
  ]);
  return { cover, lit: eased(-0.1, 0.2, thick - sunward) };
}

/**
 * One texel of the golden sky, in linear light: clear air, and
 * {@link goldenCloud} over it. `elevation` is the texel's, `round` its bearing
 * from the sun's, both radians, and `upward` the photographed sky's mean
 * ({@link realistic-light.ts} §`upwardRadiance`), which is all it takes of it.
 */
export function goldenSkyTexel(
  elevation: number,
  round: number,
  upward: number,
  sunElevation: number,
): LinearColour {
  const sky = GOLDEN_SKY;
  // Under the horizon it is the horizon still: the drawn ground covers all but a gap there.
  const up = Math.max(0, Math.sin(elevation));
  const toSun =
    up * Math.sin(sunElevation) + Math.sqrt(1 - up * up) * Math.cos(sunElevation) * Math.cos(round);
  const off = (Math.acos(Math.min(1, Math.max(-1, toSun))) * 180) / Math.PI;
  const near = 0.5 ** ((off / sky.glowDegrees) ** 2);
  const wide = 0.5 ** ((off / sky.warmDegrees) ** 2);
  const high = 1 - (1 - up) ** 3;
  const { cover, lit } = goldenCloud(elevation, round, sunElevation);
  return [0, 1, 2].map((channel) => {
    const at = (colour: LinearColour): number => colour[channel] as number;
    const clear = at(sky.horizon) * (1 - high) + at(sky.zenith) * high + wide * at(sky.warm);
    const cloud =
      at(sky.cloudShade) * (1 - lit) + at(sky.cloudLit) * lit + 0.4 * wide * at(sky.warm);
    return upward * (clear * (1 - 0.9 * cover) + cloud * 0.9 * cover + near * at(sky.glow));
  }) as unknown as LinearColour;
}

/**
 * How far a film shot's shadows reach either side of what the shot is of,
 * metres, and how many texels across: the wide part 4 cm a texel, the fine
 * one 4 mm. One map holds both, side by side: the ground's program has room
 * for one more texture and not for two. Their middles are one point, so where
 * the fine part is in the wide one needs no telling.
 */
export const FILM_SHADE = {
  wideMetres: 165,
  wideTexels: 8192,
  fineMetres: 8,
  fineTexels: 4096,
  /** How far towards the sun of what it falls on a thing may stand and still shade it. */
  depthMetres: 330,
} as const;

/** The map's own size: the wide part from its foot, and the fine one beside it. */
export const FILM_SHADE_TEXELS = {
  width: FILM_SHADE.wideTexels + FILM_SHADE.fineTexels,
  height: FILM_SHADE.wideTexels,
} as const;

/**
 * How much of {@link FILM_SHADE_TEXELS} the map is drawn at where a texture may
 * be no more than `largest` across: all of it on a graphics card, and half on
 * Chromium's software drawing, which stops at 8192. The GLSL works in shares of
 * the map, so it is the same for both.
 */
export function filmShadeShare(largest: number): number {
  return 2 ** Math.min(0, Math.floor(Math.log2(largest / FILM_SHADE_TEXELS.width)));
}

/**
 * How far from its middle the sun is taken to be on moment `index` of a film
 * frame's, in radians right and up: spread over a disc two and a half times as
 * wide as the real one, so a shadow is sharp at the foot of what casts it and soft at the
 * top of a tree. No chance in it, as `capture-film.ts` §`filmSample` has none.
 */
export function filmSunSpread(index: number): { readonly right: number; readonly up: number } {
  const turn = index * 2.399963229728653;
  const out = SUN_RADIUS_RADIANS * Math.sqrt((index * 0.6180339887498949) % 1 || 0.5);
  return { right: out * Math.cos(turn), up: out * Math.sin(turn) };
}

/** Half the width the film's sun is, radians: 0.7°, two and a half times the real one's. */
const SUN_RADIUS_RADIANS = 0.0122;

/** How much of the map's width is the wide part. */
const WIDE_SHARE = FILM_SHADE.wideTexels / FILM_SHADE_TEXELS.width;

/** How far apart a read of the map takes its five looks at it, texels. */
const SHADOW_TAPS = 1.5;

/** A number as a GLSL float literal. */
function glsl(value: number): string {
  return Number.isInteger(value) ? `${String(value)}.0` : String(value);
}

/**
 * The shadow a film frame's sun casts, appended to three's
 * `shadowmap_pars_fragment`: the fine part of the map within its square, the
 * wide one outside it, and full sun past them both, each handing over to the
 * next without a line. {@link FILM_SHADE}
 */
export const FILM_SHADOW_PARS = `
#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
	float oylFilmLit = 1.0;
	float oylFilmInside( vec2 at, float rim ) {
		vec2 off = min( at, 1.0 - at );
		return smoothstep( 0.0, rim, min( off.x, off.y ) );
	}
	float oylFilmPart( vec3 at, vec2 from, vec2 size, float soft ) {
		float turn = interleavedGradientNoise( gl_FragCoord.xy ) * PI2;
		float lit = 0.0;
		for ( int tap = 0; tap < 5; tap ++ ) {
			vec2 off = vogelDiskSample( tap, 5, turn ) * soft;
			lit += texture( directionalShadowMap[ 0 ], vec3( from + size * clamp( at.xy + off, 0.0, 1.0 ), at.z ) );
		}
		return 0.2 * lit;
	}
	float oylFilmShadow() {
		vec3 wide = vDirectionalShadowCoord[ 0 ].xyz;
		vec3 fine = vec3( ( wide.xy - 0.5 ) * ${glsl(FILM_SHADE.wideMetres / FILM_SHADE.fineMetres)} + 0.5, wide.z );
		float bias = directionalLightShadows[ 0 ].shadowBias;
		float inFine = oylFilmInside( fine.xy, 0.12 );
		float inWide = oylFilmInside( wide.xy, 0.1 );
		float lit = 1.0;
		if ( inFine < 1.0 && inWide > 0.0 ) {
			lit = mix( 1.0, oylFilmPart( wide + vec3( 0.0, 0.0, bias ), vec2( 0.0 ), vec2( ${glsl(WIDE_SHARE)}, 1.0 ), ${glsl(SHADOW_TAPS / FILM_SHADE.wideTexels)} ), inWide );
		}
		if ( inFine > 0.0 ) {
			lit = mix( lit, oylFilmPart( fine + vec3( 0.0, 0.0, 0.12 * bias ), vec2( ${glsl(WIDE_SHARE)}, 0.0 ), vec2( ${glsl(1 - WIDE_SHARE)}, ${glsl(FILM_SHADE.fineTexels / FILM_SHADE_TEXELS.height)} ), ${glsl(SHADOW_TAPS / FILM_SHADE.fineTexels)} ), inFine );
		}
		return lit;
	}
#endif
`;

/** three's own read of a directional light's one map, in `lights_fragment_begin`. */
const OWN_SHADOW =
  /getShadow\( directionalShadowMap\[ i \],[^;]*?vDirectionalShadowCoord\[ i \] \)/u;

/**
 * three's `lights_fragment_begin` with the sun shaded by
 * {@link FILM_SHADOW_PARS}. Throws if three's read of the map is not there. Handed
 * a chunk it has already written, it returns it.
 */
export function filmShadowed(chunk: string): string {
  if (chunk.includes('oylFilmShadow')) return chunk;
  if (!OWN_SHADOW.test(chunk)) {
    throw new Error('three’s light chunk no longer reads a directional shadow map where it did');
  }
  return chunk.replace(OWN_SHADOW, '( oylFilmLit = oylFilmShadow() )');
}

/**
 * The light a leaf lets through from the sun behind it, added after three has
 * summed its light: more where the eye looks towards the sun, and in the
 * leaf's own colour with the blue taken out of it, as a leaf held up to the
 * light has. `card` is a GLSL condition: whether this fragment is a leaf.
 */
export function filmLeafGlsl(card: string): string {
  return `
#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
	if ( ${card} ) {
		vec3 oylSunward = directionalLights[ 0 ].direction;
		float oylBehind = saturate( 0.25 - 0.75 * dot( normal, oylSunward ) );
		float oylAgainst = pow( saturate( - dot( geometryViewDir, oylSunward ) ), 3.0 );
		vec3 oylLeaf = material.diffuseContribution;
		oylLeaf *= 0.5 + 0.5 * oylLeaf / max( max( oylLeaf.r, max( oylLeaf.g, oylLeaf.b ) ), 0.001 );
		reflectedLight.directDiffuse += directionalLights[ 0 ].color * oylFilmLit * RECIPROCAL_PI
			* oylLeaf * vec3( 1.5, 1.15, 0.5 ) * ( oylBehind + 0.9 * oylAgainst );
	}
#endif`;
}

/**
 * How many plants a film shot has room for — #4974: more than any frame of one
 * holds, or those furthest behind the rider would go, or turn into their
 * pictures, in view. `film-shots.test.ts` counts every shot's.
 */
export const FILM_PLANTS = 800;

/** Every tree and bush of a film shot at its finest, near and far, ranked whether the camera sees it or not. */
export const FILM_TREES = { near: FILM_PLANTS, middle: 0 } as const;
