// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What light reaches a rider in the realistic world, and how their cloth and
 * skin answer it: #4644, *"the rider looks pasted on"*.
 *
 * ## What a rider did not share with the road they ride on
 *
 * Measured on 2026-12-24 (the numbers are in #4644's pull request). The sun's
 * colour and strength, the sky, the exposure, the grade and the haze were
 * already the scene's own: a rider is lit by the one lamp and the one
 * environment map. Four things were not shared:
 *
 * 1. **The shade over them.** The road and the ground read the window of shade
 *    (`shade-window.ts`); the rider did not, and rode through a tree's shadow
 *    in full sun. {@link RIDER_LIGHT_VERTEX}.
 * 2. **The light off the ground.** The sky photograph's own lower half gives a
 *    face turned down 0.055 of what the sky gives one turned up: its ground is
 *    not the one drawn. A sunlit road and verge give back about five times
 *    that, and snow thirty. {@link groundBounce}.
 * 3. **How dark their shadow is.** It was one black at 0.45 whatever the light,
 *    beside trees' shadows that take a share of the sun
 *    (`shade-window.ts` §`shadeLit`). {@link shadowDarkness}.
 * 4. **The contact.** Under cloud and under trees nothing at all darkened the
 *    road at the tyres. {@link contactOcclusion}.
 *
 * ## The shade is read at the vertex
 *
 * The window's sharpest edge is softened over 1.6 m either way, wider than a
 * rider, and a body's vertices are centimetres apart. So each vertex reads the
 * two textures and the fragment pays for two interpolated values and no read.
 * The ground's sub-metre flecks are left out on purpose: at riding speed they
 * would cross a rider ten times a second, which is a flicker and not a dapple.
 * The rim takes the flecks' mean instead ({@link RIDER_FLECK}).
 *
 * Each vertex reads at its OWN height, through the sun's own projection, so a
 * tree's shadow reaches the helmet and the tyres where it should and crosses
 * the rider, the bicycle and the road as one shadow.
 *
 * ## One shade, whichever light the road draws
 *
 * A built-in route may have stored light (#4641, `stored-light.ts`), and while
 * it is drawn the window is not baked. So a rider reads what the road reads:
 * the stored light by the one function everything that stands on the ground
 * asks (§`LIGHT_PLACE_GLSL`), the window for the share that is not stored, and
 * some of each for the two seconds the light turns. {@link RIDER_LIGHT_VERTEX}
 * is all of it: `three-renderer.ts` §`lightAsPlaced`, which shades every other
 * thing that stands on the ground, passes a rider by.
 *
 * Pure: no three, no DOM. `three-renderer.ts` applies what this decides. Each
 * piece of GLSL with arithmetic in it is a function, so a unit test evaluates
 * the text three is handed against its TypeScript twin (`glsl-testing.ts`).
 */

import type { LinearColour } from './realistic-light';
import { agxToneMapped, tarmacColour } from './realistic-look';
import {
  SHADE_COVER_SHEEN,
  SHADE_EDGE_SHARE,
  SHADE_FLECK_FLOOR,
  SHADE_RECEIVER_GLSL,
} from './shade-window';
import { LIGHT_PLACE_GLSL, LIGHT_UNIFORMS_GLSL } from './stored-light';

/** A number as a GLSL float literal. */
function glsl(value: number): string {
  return Number.isInteger(value) ? `${String(value)}.0` : String(value);
}

/* ============================================================================
 * THE SHADE OVER A RIDER
 * ========================================================================== */

/** What the shade's rim reads where the ground reads its fleck noise: the noise's mean. */
export const RIDER_FLECK = 0.5;

/**
 * How much of a window's shade reaches a rider at `(u, v)` of it: what the
 * ground's own `shade-window.ts` §`shadeEdge` gives in the middle, at the edge
 * and past it, and a straight line over the rim between where that is an eased
 * one. A rider is by the camera, so the rim is not where they are: the eased
 * one, twice a vertex, cost a group ride 1 % of its frame.
 *
 * @test-facing the shader's arithmetic written again, so `rider-light.test.ts` holds {@link RIDER_EDGE_GLSL} to it; the product runs the GLSL.
 */
export function riderEdge(u: number, v: number): number {
  const inside = Math.min(Math.min(u, 1 - u), Math.min(v, 1 - v));
  return Math.min(1, Math.max(0, inside / SHADE_EDGE_SHARE));
}

/** {@link riderEdge} in GLSL. */
export const RIDER_EDGE_GLSL = `float oylRiderEdge( float u, float v ) {
	return min( 1.0, max( 0.0, min( min( u, 1.0 - u ), min( v, 1.0 - v ) ) * ${glsl(1 / SHADE_EDGE_SHARE)} ) );
}`;

/** What a rider's vertex shader declares. The uniforms are `three-renderer.ts` §`SHADE`'s. */
export const RIDER_LIGHT_VERTEX_PARS = `varying vec4 vOylRiderLight;
varying vec4 vOylRiderBounce;
uniform sampler2D oylShadeSun;
uniform sampler2D oylShadeAbove;
uniform vec3 oylShadeSunU;
uniform vec3 oylShadeSunV;
uniform vec4 oylShadeSunFrame;
uniform vec4 oylShadeAboveFrame;
uniform float oylShadeShare;
uniform vec3 oylBounceSun;
uniform vec3 oylBounceSky;
${LIGHT_UNIFORMS_GLSL}
${SHADE_RECEIVER_GLSL}
${LIGHT_PLACE_GLSL}
${RIDER_EDGE_GLSL}`;

/**
 * What a rider's vertex shader writes, once the vertex is posed, skinned and
 * steered: `vOylRiderLight` is what the sky's light is multiplied by, and in
 * `.w` the sun's; `vOylRiderBounce` what the ground under them gives back in
 * that shade, and in `.w` the sky's mirror reflection's share.
 *
 * `shade-window.ts` §`SHADE_RECEIVER_SAMPLES`' own lookups, but at the vertex,
 * skipped as there once none of it is drawn. Where the light is stored the
 * sky's share and the ground's are the stored ones too: the ground's is what
 * the ground there has lost of the light in the open, sun and sky together
 * (`stored-light.ts` §`indirectLight`).
 *
 * One test serves both of the device's windows: the sun's stored share is never
 * more than the sky's (`StoredPlan.step`), so where any of the sky's is still
 * the device's, some of the sun's is.
 */
export const RIDER_LIGHT_VERTEX = `{
	vec4 oylRiderAt = vec4( transformed, 1.0 );
	#ifdef USE_INSTANCING
		oylRiderAt = instanceMatrix * oylRiderAt;
	#endif
	vec3 oylAt = ( modelMatrix * oylRiderAt ).xyz;
	vec4 oylHeld = vec4( 0.0 );
	if ( oylStoredShare.x > 0.0 ) oylHeld = oylStoredHeld( oylAt );
	float oylShade = oylHeld.x;
	vec2 oylCover = vec2( 0.0 );
	if ( oylStoredShare.y < 1.0 ) {
		vec2 oylSunUv = ( vec2( dot( oylAt, oylShadeSunU ), dot( oylAt, oylShadeSunV ) ) - oylShadeSunFrame.xy ) * oylShadeSunFrame.zw;
		oylShade += textureLod( oylShadeSun, oylSunUv, 0.0 ).r * oylRiderEdge( oylSunUv.x, oylSunUv.y ) * ( 1.0 - oylStoredShare.y );
		vec2 oylAboveUv = ( oylAt.xz - oylShadeAboveFrame.xy ) * oylShadeAboveFrame.zw;
		oylCover = textureLod( oylShadeAbove, oylAboveUv, 0.0 ).rg * oylRiderEdge( oylAboveUv.x, oylAboveUv.y ) * ( 1.0 - oylStoredShare.x );
	}
	float oylLit = oylShadeLit( oylShade, ${glsl(RIDER_FLECK)}, oylShadeShare );
	vec3 oylSky = oylShadeSky( oylCover.r, oylCover.g );
	vec3 oylBack = oylBounceSky * oylSky + oylBounceSun * oylLit;
	float oylSheen = 1.0 - ${glsl(SHADE_COVER_SHEEN)} * max( oylCover.r, oylCover.g );
	oylSky *= mix( 1.0, oylStoredIndirect( oylHeld.y, oylHeld.z, 1.0 ), oylHeld.w );
	oylBack = mix( oylBack, ( oylBounceSky + oylBounceSun ) * oylStoredIndirect( oylHeld.y, oylHeld.z, - 1.0 ), oylHeld.w );
	oylSheen *= 1.0 - ${glsl(SHADE_COVER_SHEEN)} * oylHeld.y * oylHeld.w;
	vOylRiderLight = vec4( oylSky, oylLit );
	vOylRiderBounce = vec4( oylBack, oylSheen );
}`;

/* ============================================================================
 * THE LIGHT OFF THE GROUND
 * ========================================================================== */

/**
 * The share of the ground's light a rider gets from the road under them:
 * **0.85**, the rest from the ground beside it. Of the light a level plane
 * sends up to a point `h` above it, what lies within `r` sends
 * `r² / (r² + h²)`: from a lane 2 m off one edge of the road and 5 m off the
 * other, a body 1 m up gets 0.8 and 0.96 of its light from the road.
 */
export const BOUNCE_ROAD_SHARE = 0.85;

/** A linear colour, as three's `Color` holds one. */
interface Rgb {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

/**
 * What a ground of colour `road` under the rider and `ground` beside them
 * gives back of a light of colour `light`, `amount` of it on a horizontal
 * surface, written into `into`: the light that reaches a face turned straight
 * down. Called once for the sun's light and once for the sky's, because shade
 * takes them apart. Allocates nothing.
 */
export function groundBounce(
  road: Rgb,
  ground: Rgb,
  light: Rgb,
  amount: number,
  into: { set(x: number, y: number, z: number): unknown },
): void {
  const back = (a: number, b: number, lit: number): number =>
    amount * lit * (a * BOUNCE_ROAD_SHARE + b * (1 - BOUNCE_ROAD_SHARE));
  into.set(
    back(road.r, ground.r, light.r),
    back(road.g, ground.g, light.g),
    back(road.b, ground.b, light.b),
  );
}

/**
 * The share of the ground's light that reaches a face whose normal points
 * `up` of straight up, −1 to 1: all of it face down, half on its side, none
 * face up.
 *
 * @test-facing the shader's arithmetic written again, so `rider-light.test.ts` holds {@link RIDER_LIGHT_GLSL} to it; the product runs the GLSL.
 */
export function bounceShare(up: number): number {
  return 0.5 - 0.5 * up;
}

/**
 * How much of what a metal mirrors is the ground, 0 to 1: its mirror looks
 * `up` of straight up, −1 to 1, and is as wide as it is rough. Half of it is
 * ground where it looks at the horizon.
 *
 * ⚠️ **Metal needs this and paint does not** (#5037). A metal has no diffuse
 * colour, so the ground's light above never reached one: it mirrored the sky
 * photograph's own field, whose light is three parts red to one of blue, and
 * the brake disc, whose colour is a neutral grey, was drawn rusty brown.
 *
 * @test-facing the shader's arithmetic written again, so `rider-light.test.ts` holds {@link RIDER_LIGHT_GLSL} to it; the product runs the GLSL.
 */
export function mirroredGround(up: number, roughness: number): number {
  return Math.min(1, Math.max(0, 0.5 - (0.5 * up) / (roughness * roughness + 0.05)));
}

/** What a rider's fragment shader declares. */
export const RIDER_LIGHT_GLSL = `float oylBounceShare( float up ) {
	return 0.5 - 0.5 * up;
}
float oylMirroredGround( float up, float roughness ) {
	return min( 1.0, max( 0.0, 0.5 - 0.5 * up / ( roughness * roughness + 0.05 ) ) );
}`;

export const RIDER_LIGHT_FRAGMENT_PARS = `varying vec4 vOylRiderLight;
varying vec4 vOylRiderBounce;
${RIDER_LIGHT_GLSL}`;

/**
 * What a rider's fragment shader does with its light, after three has summed
 * it and before the occlusion map: the sun's and the sky's cut by the shade
 * over that vertex, and the ground's own light added to the sky's, so the
 * occlusion map darkens both. `viewMatrix[ 1 ]` is straight up in the view.
 *
 * And, on the one material with a map of its metal, the bicycle's parts, the
 * ground a metal mirrors is as bright as the one drawn, and not the
 * photograph's ({@link mirroredGround}), by the share of its colour three
 * mirrors with. Only its brightness: the grass's own colour made steel olive.
 */
export const RIDER_LIGHT_FRAGMENT = `reflectedLight.directDiffuse *= vOylRiderLight.w;
reflectedLight.directSpecular *= vOylRiderLight.w;
reflectedLight.indirectDiffuse = reflectedLight.indirectDiffuse * vOylRiderLight.rgb + material.diffuseContribution * vOylRiderBounce.rgb * oylBounceShare( dot( normal, viewMatrix[ 1 ].xyz ) );
reflectedLight.indirectSpecular *= vOylRiderBounce.w;
#ifdef USE_METALNESSMAP
	float oylOfGround = material.metalness * oylMirroredGround( dot( reflect( - geometryViewDir, geometryNormal ), viewMatrix[ 1 ].xyz ), material.roughness );
	reflectedLight.indirectSpecular += oylOfGround * ( material.diffuseColor * material.dfg.x + material.dfg.y ) * ( vec3( dot( vOylRiderBounce.rgb, vec3( 0.2126, 0.7152, 0.0722 ) ) ) - radiance * vOylRiderBounce.w );
#endif`;

/* ============================================================================
 * THE RIDER'S OWN SHADOW
 * ========================================================================== */

/**
 * The road under a rider, linear: the asphalt photograph's mean colour, as
 * `realistic-surfaces-fixture.ts` §`ASPHALT_MEAN` read it, at the luminance the
 * road is tinted to on the level (`terrain.ts` §`ROAD_COLOUR`), which is what
 * `realistic-look.ts` §`tarmacColour` draws it at.
 */
export const ROAD_UNDER_RIDER: LinearColour = tarmacColour(
  [0.0497, 0.0685, 0.1022],
  [0.11193, 0.11193, 0.09306],
);

/** What a horizontal surface receives in the open: the sky's part and the sun's. */
export interface OpenLight {
  readonly sky: number;
  readonly sun: number;
}

/** Linear light encoded as the drawing buffer holds it: sRGB. */
function encoded(linear: number): number {
  const at = Math.max(0, linear);
  return at <= 0.0031308 ? at * 12.92 : 1.055 * at ** (1 / 2.4) - 0.055;
}

/** How bright a grey surface reflecting `albedo` is drawn, encoded, under `light`. */
function drawn(albedo: number, light: number, exposure: number): number {
  const grey = albedo * light;
  return encoded(agxToneMapped([grey, grey, grey], exposure, true)[1]);
}

/**
 * The alpha of black that, laid over a surface of `albedo` drawn under
 * `before`, leaves it as bright as the same surface drawn under `after`.
 *
 * A shadow in the realistic world is laid over a finished pixel: tone mapped,
 * graded and encoded. So a share of the light is not that share of alpha, and
 * the two are solved here through the very curve the frame is drawn with.
 */
export function shadowAlpha(
  albedo: number,
  before: number,
  after: number,
  exposure: number,
): number {
  if (!(before > 0) || after >= before) return 0;
  return 1 - drawn(albedo, after, exposure) / drawn(albedo, before, exposure);
}

/** How dark a rider's shadow and the contact at their tyres are drawn, as alphas of black. */
export interface ShadowDarkness {
  /** The rider's shadow on a sunlit road: a tree's shadow there is as dark. */
  sun: number;
  /** The whole sky hidden from a road in the sun, and from one already in shade. */
  occludedOpen: number;
  occludedShade: number;
}

/**
 * {@link ShadowDarkness} for a frame's light, on a road of `albedo`, where the
 * weather draws `share` of a sun shadow (`weather-look.ts` §`shadowShareIn`).
 *
 * The rider's shadow takes the share of the sun that a tree's takes at its
 * middle, {@link SHADE_FLECK_FLOOR}, so the two are one darkness side by side —
 * but where the owner has `approved` another (`weather-look.ts`
 * §`riderShadowIn`), which is drawn as it is.
 */
export function shadowDarkness(
  light: OpenLight,
  share: number,
  albedo: number,
  exposure: number,
  approved?: number,
): ShadowDarkness {
  const open = light.sky + light.sun;
  const left = light.sun * (1 - SHADE_FLECK_FLOOR * share);
  return {
    sun: approved ?? shadowAlpha(albedo, open, light.sky + left, exposure),
    occludedOpen: shadowAlpha(albedo, open, light.sun, exposure),
    occludedShade: shadowAlpha(albedo, light.sky + left, left, exposure),
  };
}

/* ============================================================================
 * THE CONTACT
 * ========================================================================== */

/**
 * How much of the sky each tyre hides from the road where it stands, and how
 * far along and across that reaches, metres: a tyre is 5 cm wide and touches
 * over about 10 cm. Chosen.
 */
export const TYRE_OCCLUSION = { share: 0.85, along: 0.3, across: 0.12 } as const;

/**
 * The same for the rider and the frame over the road between the wheels: a
 * trunk 0.4 m by 0.5 m about 1 m up hides `0.2 / π` ≈ 0.06 of the sky, the
 * legs, the cranks and the wheels most of the rest. Chosen.
 */
export const BODY_OCCLUSION = { share: 0.3, along: 1.1, across: 0.5 } as const;

/**
 * How much of the sky a rider hides from a point on the road, 0 to 1:
 * `across` and `along` from the bicycle's origin, its tyres touching at
 * `rear` and `front`. Nought past the reach of both, so that nothing is drawn
 * there.
 *
 * @test-facing the shader's arithmetic written again, so `rider-light.test.ts` holds {@link CONTACT_GLSL} to it; the product runs the GLSL.
 */
export function contactOcclusion(
  across: number,
  along: number,
  rear: number,
  front: number,
): number {
  const under = (at: number, each: typeof TYRE_OCCLUSION | typeof BODY_OCCLUSION): number => {
    const left = Math.max(0, 1 - (across / each.across) ** 2 - (at / each.along) ** 2);
    return each.share * left * left;
  };
  const tyres = under(along - rear, TYRE_OCCLUSION) + under(along - front, TYRE_OCCLUSION);
  const body = under(along - (rear + front) * 0.5, BODY_OCCLUSION);
  return 1 - (1 - tyres) * (1 - body);
}

/** {@link contactOcclusion} in GLSL. */
export const CONTACT_GLSL = `float oylContact( float across, float along, float rear, float front ) {
	float beside = across * across;
	float fromRear = along - rear;
	float fromFront = along - front;
	float fromMiddle = along - ( rear + front ) * 0.5;
	float tyre = 1.0 - beside * ${glsl(1 / TYRE_OCCLUSION.across ** 2)};
	float atRear = max( 0.0, tyre - fromRear * fromRear * ${glsl(1 / TYRE_OCCLUSION.along ** 2)} );
	float atFront = max( 0.0, tyre - fromFront * fromFront * ${glsl(1 / TYRE_OCCLUSION.along ** 2)} );
	float under = max( 0.0, 1.0 - beside * ${glsl(1 / BODY_OCCLUSION.across ** 2)} - fromMiddle * fromMiddle * ${glsl(1 / BODY_OCCLUSION.along ** 2)} );
	return 1.0 - ( 1.0 - ${glsl(TYRE_OCCLUSION.share)} * ( atRear * atRear + atFront * atFront ) ) * ( 1.0 - ${glsl(BODY_OCCLUSION.share)} * under * under );
}`;

/* ============================================================================
 * CLOTH AND SKIN
 * ========================================================================== */

/**
 * The roughness between which a texel that is not skin is cloth, `[none, all]`:
 * the kit's shoes and zip are drawn at 0.34 and 0.3 and its shiniest cloth, the
 * bib, at 0.46 (`tools/realistic/blender/rider_kit.py` §`ROUGHNESS`).
 */
export const CLOTH_ROUGHNESS: readonly [number, number] = [0.37, 0.44];

/** The least roughness cloth is drawn with: knitted yarn has no gloss coat. */
export const CLOTH_LEAST_ROUGHNESS = 0.68;

/**
 * How much of a grey nap cloth shows edge-on, added to its own colour: **0.05**
 * of linear albedo, rising with the cube of the turn away from the eye. It is what
 * tells a knit's edge from painted plastic's, whose edge mirrors the sky.
 */
export const CLOTH_NAP = 0.05;

/**
 * The roughness a texel is drawn with: cloth never glossier than {@link CLOTH_LEAST_ROUGHNESS}.
 *
 * @test-facing the shader's arithmetic written again, so `rider-light.test.ts` holds {@link RIDER_CLOTH_GLSL} to it; the product runs the GLSL.
 */
export function clothRoughness(roughness: number, cloth: number): number {
  return Math.max(roughness, CLOTH_LEAST_ROUGHNESS * cloth);
}

/**
 * How much of {@link CLOTH_NAP} shows where the surface is seen at `facing`, the cosine to the eye.
 *
 * @test-facing the shader's arithmetic written again, so `rider-light.test.ts` holds {@link RIDER_CLOTH_GLSL} to it; the product runs the GLSL.
 */
export function clothNap(facing: number, cloth: number): number {
  const edge = 1 - Math.min(1, Math.max(0, facing));
  return CLOTH_NAP * cloth * edge * edge * edge;
}

/**
 * How far past the terminator light bleeds through skin, as a cosine, and the
 * share of each channel that does: red furthest, blue hardly at all.
 */
export const SKIN_WRAP = 0.35;
export const SKIN_BLEED: LinearColour = [0.3, 0.09, 0.04];

/**
 * The share of the sun that bleeds into skin whose normal is `cosine` from the
 * sun, over what that face is lit by: nought facing the sun and past the wrap,
 * most of it at the terminator.
 *
 * @test-facing the shader's arithmetic written again, so `rider-light.test.ts` holds {@link RIDER_CLOTH_GLSL} to it; the product runs the GLSL.
 */
export function skinBleed(cosine: number): number {
  return Math.max(0, (cosine + SKIN_WRAP) / (1 + SKIN_WRAP)) - Math.max(0, cosine);
}

/** {@link clothRoughness}, {@link clothNap} and {@link skinBleed} in GLSL. */
export const RIDER_CLOTH_GLSL = `float oylClothRoughness( float roughness, float cloth ) {
	return max( roughness, ${glsl(CLOTH_LEAST_ROUGHNESS)} * cloth );
}
float oylClothNap( float facing, float cloth ) {
	float edge = 1.0 - min( 1.0, max( 0.0, facing ) );
	return ${glsl(CLOTH_NAP)} * cloth * edge * edge * edge;
}
float oylSkinBleed( float cosine ) {
	return max( 0.0, ( cosine + ${glsl(SKIN_WRAP)} ) / ${glsl(1 + SKIN_WRAP)} ) - max( 0.0, cosine );
}`;

/**
 * How far a jersey's deepest fold tips the cloth, as a slope, and how far apart
 * the folds are, in radians a metre: **0.3**, about 17°, and about **7 cm** —
 * #4644. Chosen from the chase camera. The maps carry creases at the hip, the
 * knee, the elbow and the shoulder; the back between them was smooth, which is
 * what read as moulded plastic.
 */
export const FOLD_SLOPE = 0.3;
const FOLD_TURNS = 88;

/**
 * How far a fold tips the cloth at a point of the REST body, as a slope up the
 * body: `x` across it, `y` up from its middle and `z` forward, metres. Folds
 * that cross the back and rise toward the arms, deepest where a seated rider's
 * waist bends, shallow under the logo between the shoulders, and none on the
 * head, the bare arms or below the shorts. A function of the rest body, so a
 * fold stays on its cloth as the rider moves; no texture.
 *
 * Worked out once for each vertex, about 2 cm apart, when the body is loaded
 * ({@link RIDER_FOLD_ATTRIBUTE}). Measured in a group ride, the same folds
 * worked out at the fragment cost 1.7 % of the frame, and at the vertex 0.6 %.
 */
export function foldSlope(x: number, y: number, z: number): number {
  const smooth = (from: number, to: number, at: number): number => {
    const t = Math.min(1, Math.max(0, (at - from) / (to - from)));
    return t * t * (3 - 2 * t);
  };
  const side = Math.max(x, -x);
  const phase =
    FOLD_TURNS * y + 46 * side + 1.9 * Math.sin(13 * x + 9 * y) + 1.3 * Math.sin(21 * z + 7 * x);
  const fromWaist = (y - 0.17) / 0.11;
  const waist = Math.pow(2, -fromWaist * fromWaist);
  const logo = (1 - smooth(0.09, 0.16, side)) * smooth(0.22, 0.28, y) * (1 - smooth(0, 0.04, z));
  const cloth = smooth(-0.2, 0.02, y) * (1 - smooth(0.44, 0.5, y)) * (1 - smooth(0.2, 0.25, side));
  return FOLD_SLOPE * Math.cos(phase) * (0.35 + 0.65 * waist) * (1 - 0.85 * logo) * cloth;
}

/** What a body's geometry carries {@link foldSlope} in, one number a vertex. */
export const RIDER_FOLD_ATTRIBUTE = 'oylFold';

/** What a body's vertex shader declares for it. */
export const RIDER_FOLD_VERTEX_PARS = `attribute float ${RIDER_FOLD_ATTRIBUTE};`;

/**
 * Tips a vertex's rest normal by its fold, before it is skinned, and fades the
 * folds out between 12 m and 25 m off, where one is under three pixels.
 */
export const RIDER_FOLD_VERTEX = `objectNormal = normalize( objectNormal - vec3( 0.0, 1.0, 0.0 ) * ${RIDER_FOLD_ATTRIBUTE} * ( 1.0 - smoothstep( 12.0, 25.0, - modelViewMatrix[ 3 ].z ) ) );`;

/**
 * What a body's fragment shader does with its roughness: which of it is cloth,
 * and cloth's own least. `oylSkinShare` is the body map's skin.
 */
export const RIDER_CLOTH_FRAGMENT = `oylClothShare = ( 1.0 - oylSkinShare ) * smoothstep( ${glsl(CLOTH_ROUGHNESS[0])}, ${glsl(CLOTH_ROUGHNESS[1])}, roughnessFactor );
roughnessFactor = oylClothRoughness( roughnessFactor, oylClothShare );`;

/** {@link skinBleed} of the sun, added where the body is skin, before {@link RIDER_LIGHT_FRAGMENT} shades it. */
export const RIDER_SKIN_FRAGMENT = `#if NUM_DIR_LIGHTS > 0
	reflectedLight.directDiffuse += oylSkinShare * oylSkinBleed( dot( normal, directionalLights[ 0 ].direction ) ) * vec3( ${SKIN_BLEED.map(glsl).join(', ')} ) * directionalLights[ 0 ].color * BRDF_Lambert( material.diffuseContribution );
#endif`;

/* ============================================================================
 * THE HELMET
 * ========================================================================== */

/**
 * The sharpest turn between two faces of the helmet that is drawn as one curved
 * surface, in radians: **40°**. The file's shell is a few hundred flat faces
 * that meet at up to about 30°; its vents, its rim and the glasses' frame
 * turn by more, and stay edges.
 */
export const HELMET_CREASE_RADIANS = (40 * Math.PI) / 180;

/** How close two vertices are to be one point, metres: a tenth of a millimetre. */
const SAME_POINT_METRES = 1e-4;

/**
 * `normals` with every vertex's averaged over the vertices at its own point
 * whose normals are within `crease` of it — #4644: a faceted shell drawn as a
 * curved one, with no vertex and no triangle added. Once, when it is loaded.
 */
export function creasedNormals(
  positions: ArrayLike<number>,
  normals: ArrayLike<number>,
  crease: number,
): Float32Array<ArrayBuffer> {
  const count = Math.floor(positions.length / 3);
  const at = (from: ArrayLike<number>, vertex: number, axis: number): number =>
    from[vertex * 3 + axis] ?? 0;
  const points = new Map<string, number[]>();
  const keys: string[] = [];
  for (let vertex = 0; vertex < count; vertex += 1) {
    const key = [0, 1, 2]
      .map((axis) => Math.round(at(positions, vertex, axis) / SAME_POINT_METRES))
      .join();
    keys.push(key);
    const here = points.get(key);
    if (here === undefined) points.set(key, [vertex]);
    else here.push(vertex);
  }
  const least = Math.cos(crease);
  const smoothed = new Float32Array(count * 3);
  for (let vertex = 0; vertex < count; vertex += 1) {
    const own = [at(normals, vertex, 0), at(normals, vertex, 1), at(normals, vertex, 2)] as const;
    const sum: [number, number, number] = [0, 0, 0];
    for (const other of points.get(keys[vertex] ?? '') ?? []) {
      const [x, y, z] = [at(normals, other, 0), at(normals, other, 1), at(normals, other, 2)];
      if (x * own[0] + y * own[1] + z * own[2] < least) continue;
      sum[0] += x;
      sum[1] += y;
      sum[2] += z;
    }
    const length = Math.hypot(...sum);
    smoothed.set(length > 0 ? sum.map((each) => each / length) : own, vertex * 3);
  }
  return smoothed;
}
