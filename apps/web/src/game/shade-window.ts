// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Soft shade worked out on the device, in a window that follows the rider:
 * #4682, [ADR 0117](../../../../docs/adr/0117-the-realistic-worlds-clear-day-light-its-grade-and-shade-made-on-the-device.md)
 * D-5. Spike 0051's step S1 drew shade from two textures made for one fixed
 * stretch before the first frame; on the tablet that took 6.5 s for 2.5 km
 * (#4639's measurement), so a route cannot be worked out whole. This is the
 * same two textures for a square of ground around the rider, drawn again as
 * the rider moves.
 *
 * ## The two textures
 *
 * | Texture | What it holds | Size |
 * |---|---|---|
 * | the sun's | the casters seen FROM THE SUN, softened: 1 where something stands between that ground and the sun | {@link SHADE_SUN} |
 * | from above | the casters seen FROM ABOVE, softened: canopy overhead in red, a building beside in green | {@link SHADE_ABOVE} |
 *
 * Each is a flat projection of the world: a point `p` reads the texel at
 * `((p·u, p·v) − (minU, minV)) / span` ({@link shadeUv}). The cast writes
 * with that one formula and the ground reads with it, so the two cannot
 * disagree about where a shadow is.
 *
 * ⚠️ **It is not a shadow map** (ADR 0117 D-5.2): no depth is kept or
 * compared, so a caster shades every receiver on its line to the sun, behind
 * it too. On level ground that line is under the ground. On a slope steeper
 * than the sun is high, a tree downhill shades ground uphill of it. Spike
 * 0051's textures had the same property.
 *
 * ## Nothing near the rider pops
 *
 * - **The window's corner is a whole number of texels** ({@link shadeWindowAt}),
 *   so a texel is the same piece of the world in every bake and a caster that
 *   was cast before is cast into the same texels again.
 * - **The shade fades to nothing at the window's edge** ({@link shadeEdge}),
 *   so a re-bake moves no line across the ground. A rider carried outside the
 *   window is at once in none.
 * - **A bake is shown only when it is whole** ({@link ShadeSchedule}): the
 *   programs read one pair of textures while the next is drawn into another.
 *
 * ## No frame is late for it
 *
 * A re-bake is {@link SHADE_PIECES}, one a frame: the casters' matrices are
 * written in one frame and nothing is drawn, then each draw and each softening
 * pass has a frame of its own. What a piece costs the tablet is the owner's
 * measurement, not made here; the browser gate counts each frame's calls
 * (`game.browser.spec.ts` §"#4682").
 *
 * ## The first thing the ladder gives up
 *
 * Only the realistic ladder's top rung works the shade out
 * (`quality.ts` §`QualitySettings.deviceShade`). The first step down bakes
 * nothing and holds no target, and its programs read one texel that says "no
 * shade", so crossing that rung either way compiles nothing; the last rung
 * builds the code out of the road's and the ground's programs with the rest
 * of the surface detail.
 *
 * Pure: no three, no DOM. `three-renderer.ts` §`ShadeWindow` draws what this
 * decides. Each piece of GLSL is a function, so a unit test evaluates the text
 * three is handed against its TypeScript twin (`glsl-testing.ts`).
 */

import type { BlobCaster } from './ground-blob';
import type { LinearColour } from './realistic-light';

/** A point or a direction in the corridor's local frame. */
export interface ShadeVector {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/* ============================================================================
 * THE WINDOW
 * ========================================================================== */

/** One of the two textures: its side in texels and what a texel covers. */
export interface ShadeTexture {
  readonly texels: number;
  readonly texelMetres: number;
  /** How far its casters are softened, metres: the Gaussian's reach either way. */
  readonly softenMetres: number;
}

/**
 * The sun's texture: **512** texels of **0.8 m**, a square of 409.6 m, softened
 * by **1.6 m**. Spike 0051 drew 0.4 m a texel and softened by the same 1.6 m;
 * a signal softened that far holds nothing a 0.8 m texel loses, and the bake
 * is a quarter of the pixels. This project's own numbers.
 */
export const SHADE_SUN: ShadeTexture = { texels: 512, texelMetres: 0.8, softenMetres: 1.6 };

/**
 * The texture from above: **256** texels of **2 m**, a square of 512 m,
 * softened by **5 m** (spike 0051's figure, at 1 m a texel there).
 */
export const SHADE_ABOVE: ShadeTexture = { texels: 256, texelMetres: 2, softenMetres: 5 };

/** How far a texture reaches, edge to edge, metres. */
export function shadeSpan(texture: ShadeTexture): number {
  return texture.texels * texture.texelMetres;
}

/**
 * How far the rider rides before the window is drawn again: **24 m**, ADR 0117
 * D-5.3's *"every few tens of metres"*. With {@link SHADE_EDGE_SHARE} the
 * sun's shade is whole to at least 155 m from the rider in every direction
 * (204.8 − 25.6 − 24) and gone by 181 m.
 */
export const SHADE_REBAKE_METRES = 24;

/**
 * The share of a texture's width, at each edge, over which its shade fades to
 * nothing: **0.0625**, which is 25.6 m of the sun's and 32 m of the one from
 * above. @see shadeEdge
 */
export const SHADE_EDGE_SHARE = 0.0625;

/**
 * One texture's place in the world: a point `p` reads
 * `((p·u, p·v) − (minU, minV)) / span`.
 */
export interface ShadeProjection {
  readonly u: ShadeVector;
  readonly v: ShadeVector;
  readonly minU: number;
  readonly minV: number;
  readonly span: number;
}

/** Where both textures lie for one bake, and what it was baked around. */
export interface ShadeWindowPlace {
  readonly sun: ShadeProjection;
  readonly above: ShadeProjection;
  /** Where the rider was. */
  readonly centre: ShadeVector;
  /** The unit vector toward the sun it was cast along. */
  readonly toward: ShadeVector;
}

const dot = (a: ShadeVector, b: ShadeVector): number => a.x * b.x + a.y * b.y + a.z * b.z;

/**
 * The two axes of the sun's texture: both square to `toward`, `u` level and
 * `v` up the picture. A function of the sun alone, never of the road or the
 * rider's heading, so they are the same axes in every bake of a ride and a
 * texel stays the same piece of the world.
 *
 * A sun straight overhead has no level direction square to it; `u` is then
 * the frame's `x`.
 */
export function sunAxes(toward: ShadeVector): {
  readonly u: ShadeVector;
  readonly v: ShadeVector;
  readonly toward: ShadeVector;
} {
  const length = Math.hypot(toward.x, toward.y, toward.z);
  const s = { x: toward.x / length, y: toward.y / length, z: toward.z / length };
  const level = Math.hypot(s.x, s.z);
  // up × s, normalised.
  const u = level < 1e-6 ? { x: 1, y: 0, z: 0 } : { x: s.z / level, y: 0, z: -s.x / level };
  // s × u.
  const v = { x: s.y * u.z - s.z * u.y, y: s.z * u.x - s.x * u.z, z: s.x * u.y - s.y * u.x };
  return { u, v, toward: s };
}

/** The axes of the texture from above: the frame's own `x` and `z`. */
const ABOVE_U: ShadeVector = { x: 1, y: 0, z: 0 };
const ABOVE_V: ShadeVector = { x: 0, y: 0, z: 1 };

/** `texture` placed about `centre` along `u` and `v`, its corner on a whole texel. */
function projectionAbout(
  texture: ShadeTexture,
  u: ShadeVector,
  v: ShadeVector,
  centre: ShadeVector,
): ShadeProjection {
  const span = shadeSpan(texture);
  const snapped = (at: number): number =>
    Math.round((at - span / 2) / texture.texelMetres) * texture.texelMetres;
  return { u, v, minU: snapped(dot(centre, u)), minV: snapped(dot(centre, v)), span };
}

/**
 * The window for a rider at `rider` under a sun toward `toward`: both textures
 * about the rider, each corner a WHOLE number of its texels from the frame's
 * origin. So two windows of one ride differ by whole texels, and what both
 * cover is the same texels in both.
 */
export function shadeWindowAt(rider: ShadeVector, toward: ShadeVector): ShadeWindowPlace {
  const axes = sunAxes(toward);
  return {
    sun: projectionAbout(SHADE_SUN, axes.u, axes.v, rider),
    above: projectionAbout(SHADE_ABOVE, ABOVE_U, ABOVE_V, rider),
    centre: { x: rider.x, y: rider.y, z: rider.z },
    toward: axes.toward,
  };
}

/**
 * Where `point` reads `projection`'s texture, as `[u, v]`: inside [0, 1] on
 * both where the texture covers it. The receivers' and the cast's one formula
 * ({@link SHADE_CAST_VERTEX}, {@link SHADE_RECEIVER_SAMPLES}) written again:
 * {@link ShadeSchedule} asks it whether a file's textures cover the rider, and
 * `shade-window.test.ts` holds the window's arithmetic to it.
 */
export function shadeUv(projection: ShadeProjection, point: ShadeVector): [number, number] {
  return [
    (dot(point, projection.u) - projection.minU) / projection.span,
    (dot(point, projection.v) - projection.minV) / projection.span,
  ];
}

/**
 * Whether the window is due to be drawn again: nothing is shown, the sun has
 * moved (a weather that sets it lower), or the rider is
 * {@link SHADE_REBAKE_METRES} from where the shown one was baked.
 */
export function shadeBakeDue(
  shown: ShadeWindowPlace | undefined,
  rider: ShadeVector,
  toward: ShadeVector,
): boolean {
  if (shown === undefined) return true;
  const length = Math.hypot(toward.x, toward.y, toward.z);
  if (dot(shown.toward, toward) / length < 1 - 1e-6) return true;
  return (
    Math.hypot(rider.x - shown.centre.x, rider.y - shown.centre.y, rider.z - shown.centre.z) >=
    SHADE_REBAKE_METRES
  );
}

/* ============================================================================
 * A BAKE, IN PIECES
 * ========================================================================== */

/**
 * What one re-bake is, in the order it is done, **one piece a frame**:
 *
 * | Piece | Script | Draws |
 * |---|---|---|
 * | `gather` | the casters' matrices, from the lists the frame already holds | nothing |
 * | `cast-sun` | none | the texture wiped, then the casters from the sun: two instanced calls |
 * | `soften-sun-across`, `soften-sun-down` | none | one pass each over the sun's texture |
 * | `cast-above` | none | the same from above, into the smaller texture |
 * | `soften-above-across`, `soften-above-down` | none | one pass each over the smaller texture |
 * | `show` | the programs' uniforms pointed at the new pair | nothing |
 *
 * So the frame that writes matrices draws nothing extra, and no frame draws
 * more than one pass over one texture: three calls at the most.
 */
export const SHADE_PIECES = [
  'gather',
  'cast-sun',
  'soften-sun-across',
  'soften-sun-down',
  'cast-above',
  'soften-above-across',
  'soften-above-down',
  'show',
] as const;

export type ShadePiece = (typeof SHADE_PIECES)[number];

/** One frame's piece of a bake, and the window it is for. */
export interface ShadeStep {
  readonly piece: ShadePiece;
  readonly window: ShadeWindowPlace;
}

/** Whether `rider` is inside `projection`, clear of the edge its shade fades over. */
function covers(projection: ShadeProjection, rider: ShadeVector): boolean {
  const [u, v] = shadeUv(projection, rider);
  const low = SHADE_EDGE_SHARE;
  return u >= low && u <= 1 - low && v >= low && v <= 1 - low;
}

/**
 * Which piece of which bake a frame does. One a view's realistic world.
 *
 * `shown` is what the ground's programs read: `undefined` until the first bake
 * is whole. A bake under way is finished for the window it was started for,
 * even if the rider has moved on, and the next starts the frame after.
 *
 * A file's textures ({@link hold}, ADR 0117 D-5.6) take the device's place
 * wherever they cover the rider: while they do, nothing is baked.
 */
export class ShadeSchedule {
  #shown: ShadeWindowPlace | undefined;
  #pending: ShadeWindowPlace | undefined;
  #next = 0;
  #held: ShadeWindowPlace | undefined;
  #bakes = 0;

  /** The window the programs read, or `undefined` before the first is whole. */
  get shown(): ShadeWindowPlace | undefined {
    return this.#shown;
  }

  /** Whether {@link shown} is a file's. */
  get fromFile(): boolean {
    return this.#shown !== undefined && this.#shown === this.#held;
  }

  /** How many bakes have been shown. */
  get bakes(): number {
    return this.#bakes;
  }

  /**
   * This frame's piece, or `undefined` on a frame with nothing to do, which is
   * most of them.
   */
  step(rider: ShadeVector, toward: ShadeVector): ShadeStep | undefined {
    const held = this.#held;
    if (held !== undefined && covers(held.sun, rider) && covers(held.above, rider)) {
      if (this.#shown === held) return undefined;
      // A bake under way is for ground the file now covers.
      this.#pending = undefined;
      this.#next = 0;
      this.#shown = held;
      return { piece: 'show', window: held };
    }
    if (this.#pending !== undefined) {
      const window = this.#pending;
      const piece = SHADE_PIECES[this.#next] as ShadePiece;
      this.#next += 1;
      if (piece === 'show') {
        this.#shown = window;
        this.#pending = undefined;
        this.#next = 0;
        this.#bakes += 1;
      }
      return { piece, window };
    }
    // A file's window the rider has left is not one a device bake can be near.
    const shown = this.#shown === held ? undefined : this.#shown;
    if (!shadeBakeDue(shown, rider, toward)) return undefined;
    this.#pending = shadeWindowAt(rider, toward);
    this.#next = 1;
    return { piece: 'gather', window: this.#pending };
  }

  /** A file's two textures, placed; `undefined` lets go of them. @see ShadeFile */
  hold(place: ShadeWindowPlace | undefined): void {
    if (this.#shown !== undefined && this.#shown === this.#held) this.#shown = undefined;
    this.#held = place;
  }

  /** Forgets every bake: the textures are gone, or were never drawn. */
  reset(): void {
    this.#shown = undefined;
    this.#pending = undefined;
    this.#next = 0;
  }
}

/* ============================================================================
 * THE CASTERS
 * ========================================================================== */

/** How many numbers {@link crownPlacement} and {@link boxPlacement} write. */
export const SHADE_PLACEMENT_FLOATS = 7;

/**
 * A plant's crown as it is cast: its middle **0.6** of the plant's height up,
 * **0.42** of the height tall either way, and as wide as the plant's own
 * footprint. A plant is cast as this stand-in and not as the renderer draws
 * it, because the renderer draws all but the nearest few trees as flat cards
 * turned to the rider (spike 0051, *How S1's light is worked out*).
 */
export const CROWN_MIDDLE_SHARE = 0.6;
export const CROWN_TALL_SHARE = 0.42;

/**
 * The lumps a crown is made of, each `[x, y, z, radius]` inside a unit crown:
 * four, so that a crown's edge from the sun is not a clean ellipse. Spike
 * 0051's clump less one lump.
 */
export const CROWN_LUMPS: readonly (readonly [number, number, number, number])[] = [
  [0, 0, 0, 0.78],
  [0.42, 0.12, 0.1, 0.56],
  [-0.38, 0.05, 0.22, 0.58],
  [0.05, 0.1, -0.44, 0.56],
];

/** How far under its foot a building is cast, metres, so no light shows under it on a slope. */
export const BOX_SUNK_METRES = 2;

/**
 * Where a round caster's crown stands, written into `into` as
 * `[x, y, z, yaw, scaleX, scaleY, scaleZ]`: a unit crown ({@link CROWN_LUMPS})
 * scaled to the plant, turned by an angle that is a function of where it
 * stands, so two neighbours are not the same shape.
 */
export function crownPlacement(caster: BlobCaster, into: Float64Array): void {
  into[0] = caster.x;
  into[1] = caster.y + caster.height * CROWN_MIDDLE_SHARE;
  into[2] = caster.z;
  const turned = Math.sin(caster.x * 12.9898 + caster.z * 78.233) * 43758.5453;
  into[3] = (turned - Math.floor(turned)) * Math.PI * 2;
  into[4] = caster.halfAcross;
  into[5] = caster.height * CROWN_TALL_SHARE;
  into[6] = caster.halfAcross;
}

/**
 * Where a building's box stands, in {@link crownPlacement}'s layout: a unit
 * cube about its own middle, scaled to the caster's footprint and height and
 * turned to its facing, from {@link BOX_SUNK_METRES} under its foot to its top.
 */
export function boxPlacement(caster: BlobCaster, into: Float64Array): void {
  into[0] = caster.x + Math.sin(caster.yaw) * caster.centreAlong;
  into[1] = caster.y + (caster.height - BOX_SUNK_METRES) / 2;
  into[2] = caster.z + Math.cos(caster.yaw) * caster.centreAlong;
  into[3] = caster.yaw;
  into[4] = caster.halfAcross * 2;
  into[5] = caster.height + BOX_SUNK_METRES;
  into[6] = caster.halfAlong * 2;
}

/* ============================================================================
 * THE CAST AND THE SOFTENING, AS GLSL
 * ========================================================================== */

/**
 * The cast's vertex shader: a caster's vertex straight to its texel, by
 * {@link shadeUv}'s formula. No camera and no depth: three's own matrices are
 * not read, so the picture cannot be turned or mirrored against the lookup.
 */
export const SHADE_CAST_VERTEX = `uniform vec3 oylShadeU;
uniform vec3 oylShadeV;
uniform vec4 oylShadeFrame;
void main() {
	vec3 oylWorld = ( modelMatrix * instanceMatrix * vec4( position, 1.0 ) ).xyz;
	vec2 oylUv = ( vec2( dot( oylWorld, oylShadeU ), dot( oylWorld, oylShadeV ) ) - oylShadeFrame.xy ) * oylShadeFrame.zw;
	gl_Position = vec4( oylUv * 2.0 - 1.0, 0.0, 1.0 );
}`;

/** The cast's fragment shader: `oylShadeInk`, red for a crown and green for a building. */
export const SHADE_CAST_FRAGMENT = `uniform vec4 oylShadeInk;
void main() {
	gl_FragColor = oylShadeInk;
}`;

/**
 * A nine-tap Gaussian's weights, from its middle outward. They sum to 0.9996
 * with each of the outer four counted twice. Spike 0051's.
 */
export const SOFTEN_WEIGHTS: readonly number[] = [0.227, 0.1945, 0.1216, 0.054, 0.0162];

/** How far apart two of the nine taps are, as a share of the texture: a quarter of the reach. */
export function softenStep(texture: ShadeTexture): number {
  return texture.softenMetres / texture.texelMetres / (SOFTEN_WEIGHTS.length - 1) / texture.texels;
}

/** The softening pass's vertex shader: one triangle pair over the whole texture. */
export const SHADE_SOFTEN_VERTEX = `varying vec2 vUv;
void main() {
	vUv = uv;
	gl_Position = vec4( position.xy, 0.0, 1.0 );
}`;

/** The softening pass: nine taps along `oylStep`, both channels at once. */
export const SHADE_SOFTEN_FRAGMENT = `uniform sampler2D oylSource;
uniform vec2 oylStep;
varying vec2 vUv;
void main() {
	vec2 sum = texture2D( oylSource, vUv ).rg * ${String(SOFTEN_WEIGHTS[0])};
${[1, 2, 3, 4]
  .map(
    (tap) =>
      `	sum += ( texture2D( oylSource, vUv + ${String(tap)}.0 * oylStep ).rg + texture2D( oylSource, vUv - ${String(tap)}.0 * oylStep ).rg ) * ${String(SOFTEN_WEIGHTS[tap])};`,
  )
  .join('\n')}
	gl_FragColor = vec4( sum, 0.0, 1.0 );
}`;

/* ============================================================================
 * THE RECEIVERS
 * ========================================================================== */

/** A number as a GLSL float literal. */
function glsl(value: number): string {
  return Number.isInteger(value) ? `${String(value)}.0` : String(value);
}

/**
 * The share of the sun's light a whole shadow takes: **0.8**. The rest is the
 * sun a canopy lets through, so the deepest shade is not a hole. Spike 0051's
 * figure, the one in the pictures the owner chose.
 */
export const SHADE_FLECK_FLOOR = 0.8;

/**
 * How much more of the sun a noise takes on a shadow's rim, at most: **0.35**
 * of the shade there, times how far the texel is from fully covered. So a
 * shadow's soft rim is broken into dapples and its middle is left alone.
 * Whatever the noise reads, a shadow never takes more than
 * {@link SHADE_FLECK_FLOOR}. Spike 0051's figure.
 */
export const SHADE_FLECK_SHARE = 0.35;

/** The flecks' noise scale, cycles a metre: patches under a metre across. */
export const SHADE_FLECK_SCALE = 1.1;

/**
 * What the sky's light is multiplied by under a whole canopy: less of it, and
 * greener, because it comes through and off leaves. Spike 0051's figure.
 */
export const SHADE_CANOPY_SKY: LinearColour = [0.42, 0.52, 0.34];

/** The share of the sky's light a building takes from the ground at its foot: **0.35**, with no tint. */
export const SHADE_WALL_SKY = 0.35;

/** The share of the sky's mirror reflection cover takes: **0.6** (spike 0051). */
export const SHADE_COVER_SHEEN = 0.6;

/**
 * How much of a texture's shade is drawn at `(u, v)` of it: all of it in the
 * middle, none at the edge or past it, eased over {@link SHADE_EDGE_SHARE}.
 *
 * @test-facing the shader's arithmetic written again, so `shade-window.test.ts` holds {@link SHADE_RECEIVER_GLSL} to it; the product runs the GLSL.
 */
export function shadeEdge(u: number, v: number): number {
  const inside = 1 - Math.max(Math.max(u, 1 - u), Math.max(v, 1 - v));
  const t = Math.min(1, Math.max(0, inside / SHADE_EDGE_SHARE));
  return t * t * (3 - 2 * t);
}

/**
 * The share of the sun's light that reaches ground whose texel reads `shade`,
 * where a noise in [0, 1] reads `fleck` and the weather draws `share` of a
 * sun shadow (`weather-look.ts` §`shadowShareIn`): 1 in the open, and never
 * under `1 − SHADE_FLECK_FLOOR`.
 *
 * @test-facing the shader's arithmetic written again, so `shade-window.test.ts` holds {@link SHADE_RECEIVER_GLSL} to it; the product runs the GLSL.
 */
export function shadeLit(shade: number, fleck: number, share: number): number {
  const broken = shade * (SHADE_FLECK_FLOOR + SHADE_FLECK_SHARE * fleck * (1 - shade));
  return 1 - share * broken;
}

/**
 * What the sky's light is multiplied by on ground with `canopy` overhead and
 * a building's `walls` beside it, each 0 to 1.
 *
 * @test-facing the shader's arithmetic written again, so `shade-window.test.ts` holds {@link SHADE_RECEIVER_GLSL} to it; the product runs the GLSL.
 */
export function shadeSky(canopy: number, walls: number): LinearColour {
  const wall = 1 - SHADE_WALL_SKY * walls;
  return SHADE_CANOPY_SKY.map(
    (under) => (1 * (1 - canopy) + under * canopy) * wall,
  ) as unknown as LinearColour;
}

/** {@link shadeEdge}, {@link shadeLit} and {@link shadeSky} in GLSL. */
export const SHADE_RECEIVER_GLSL = `float oylShadeEdge( float u, float v ) {
	float inside = 1.0 - max( max( u, 1.0 - u ), max( v, 1.0 - v ) );
	return smoothstep( 0.0, ${glsl(SHADE_EDGE_SHARE)}, inside );
}
float oylShadeLit( float shade, float fleck, float share ) {
	float broken = shade * ( ${glsl(SHADE_FLECK_FLOOR)} + ${glsl(SHADE_FLECK_SHARE)} * fleck * ( 1.0 - shade ) );
	return 1.0 - share * broken;
}
vec3 oylShadeSky( float canopy, float walls ) {
	return mix( vec3( 1.0 ), vec3( ${SHADE_CANOPY_SKY.map(glsl).join(', ')} ), canopy ) * ( 1.0 - ${glsl(SHADE_WALL_SKY)} * walls );
}`;

/** What a receiver's vertex shader declares and writes: where the fragment is in the world. */
export const SHADE_RECEIVER_VERTEX_PARS = 'varying vec3 vOylShadeWorld;';
export const SHADE_RECEIVER_VERTEX =
  'vOylShadeWorld = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;';

/** What a receiver's fragment shader declares: the two textures, their places and the weather's share. */
export const SHADE_RECEIVER_PARS = `varying vec3 vOylShadeWorld;
uniform sampler2D oylShadeSun;
uniform sampler2D oylShadeAbove;
uniform vec3 oylShadeSunU;
uniform vec3 oylShadeSunV;
uniform vec4 oylShadeSunFrame;
uniform vec4 oylShadeAboveFrame;
uniform float oylShadeShare;
float oylShadeHash( vec2 p ) {
	p = fract( p * vec2( 123.34, 456.21 ) );
	p += dot( p, p + 45.32 );
	return fract( p.x * p.y );
}
float oylShadeNoise( vec2 p ) {
	vec2 i = floor( p );
	vec2 f = fract( p );
	vec2 u = f * f * ( 3.0 - 2.0 * f );
	return mix(
		mix( oylShadeHash( i ), oylShadeHash( i + vec2( 1.0, 0.0 ) ), u.x ),
		mix( oylShadeHash( i + vec2( 0.0, 1.0 ) ), oylShadeHash( i + vec2( 1.0, 1.0 ) ), u.x ),
		u.y );
}
${SHADE_RECEIVER_GLSL}`;

/**
 * What a receiver does with its light, after three has summed it: the sun's
 * cut by the sun's texture and the sky's by the one from above. Two texture
 * reads a fragment, and one noise only where there is shade to break up.
 *
 * `textureLod` at level 0: neither texture has mipmaps, and a rung's texture
 * bias (`three-renderer.ts` §`withTextureLodBias`) must not reach them.
 */
export const SHADE_RECEIVER_SAMPLES = `{
	vec2 oylSunUv = ( vec2( dot( vOylShadeWorld, oylShadeSunU ), dot( vOylShadeWorld, oylShadeSunV ) ) - oylShadeSunFrame.xy ) * oylShadeSunFrame.zw;
	vec2 oylAboveUv = ( vOylShadeWorld.xz - oylShadeAboveFrame.xy ) * oylShadeAboveFrame.zw;
	float oylShade = textureLod( oylShadeSun, oylSunUv, 0.0 ).r * oylShadeEdge( oylSunUv.x, oylSunUv.y );
	if ( oylShade > 0.0 ) {
		float oylLit = oylShadeLit( oylShade, oylShadeNoise( vOylShadeWorld.xz * ${glsl(SHADE_FLECK_SCALE)} ), oylShadeShare );
		reflectedLight.directDiffuse *= oylLit;
		reflectedLight.directSpecular *= oylLit;
	}
	vec2 oylCover = textureLod( oylShadeAbove, oylAboveUv, 0.0 ).rg * oylShadeEdge( oylAboveUv.x, oylAboveUv.y );
	reflectedLight.indirectDiffuse *= oylShadeSky( oylCover.r, oylCover.g );
	reflectedLight.indirectSpecular *= 1.0 - ${glsl(SHADE_COVER_SHEEN)} * max( oylCover.r, oylCover.g );
}`;

/* ============================================================================
 * WHAT IT COSTS
 * ========================================================================== */

/*
 * ⚠️ #4739: the memory below is not the whole cost. The receivers' code is on
 * every fragment of the ground, the road, the pavements and the footways; the
 * ground and the road are about two fifths of the GPU's frame. Counted on a
 * desktop on 2026-12-23 (spike 0052), the product riding a mapped town loop:
 * the merge of pull request #4711 takes 4 to 7 % more GPU time a frame than
 * the commit before it, at every place. The read from above was about a third
 * of that on the one ride made, within the spread between rides on the
 * shortest piece of road read; the flecks' noise is nothing that can be read.
 * Between the tablet's rides before and after that merge, its frames over
 * 67 ms came to cluster where houses stand close to the road, on a desktop the
 * dearest place outside the town centre. That the shade is why is NOT shown on
 * the tablet: validation 0002 Part AH, "#4739's rows", is empty until the
 * owner rides it.
 */

/** Bytes a texel of a shade texture: RGBA at a byte a channel, the format every WebGL 2 device can draw into. */
const SHADE_BYTES_PER_TEXEL = 4;

/**
 * How many targets of each size the window holds: the pair the programs read,
 * the pair the next bake is drawn into, and one of each to soften through.
 */
const SHADE_TARGETS_EACH = 3;

/**
 * What the window holds on the GPU while it is on: three targets of each size,
 * none with mipmaps or a depth buffer. 3 932 160 bytes. Counted against
 * `realistic-budget.ts` §`REALISTIC_TEXTURE_MEMORY_BYTES` (ADR 0117 D-5.5).
 *
 * @test-facing `realistic-budget.test.ts` counts it in the realistic world's
 * texture memory and holds it under §`REALISTIC_SHADE_WINDOW_BYTES`; the
 * renderer allocates the targets this counts and reads no total
 */
export function shadeWindowBytes(): number {
  return (
    SHADE_TARGETS_EACH *
    SHADE_BYTES_PER_TEXEL *
    (SHADE_SUN.texels * SHADE_SUN.texels + SHADE_ABOVE.texels * SHADE_ABOVE.texels)
  );
}

/* ============================================================================
 * FROM A FILE
 * ========================================================================== */

/**
 * The same two textures from a file (ADR 0117 D-5.6): what places them, as a
 * built-in route's file carries it beside its two pictures. `u` and `v` are
 * the sun's two axes and `toward` the sun they were cast along; `sun` and
 * `above` are each texture's corner and reach. A file's textures may be any
 * size: the programs read a place, not a size.
 *
 * @unwired no built-in route ships such a file yet: making them is #4641's
 * pipeline, and until one exists there is nothing for the product to hand
 * `three-renderer.ts` §`ShadeWindow.setFile`. That the programs read a file's
 * two textures where it says is held in the pinned Chromium
 * (`game.browser.spec.ts` §"#4682") with two made in the page.
 */
export interface ShadeFile {
  readonly toward: readonly [number, number, number];
  readonly sun: {
    readonly u: readonly [number, number, number];
    readonly v: readonly [number, number, number];
    readonly minU: number;
    readonly minV: number;
    readonly span: number;
  };
  readonly above: { readonly minX: number; readonly minZ: number; readonly span: number };
}

/**
 * A file's place as a window. Throws on a file whose axes are not unit
 * vectors square to its sun, or whose reach is not a positive length: such a
 * file would draw shade in the wrong place, in silence.
 *
 * @unwired called by `three-renderer.ts` §`ShadeWindow.setFile`, which nothing
 * in the product calls until a built-in route ships a file (#4641). @see ShadeFile
 */
export function shadeFilePlace(file: ShadeFile): ShadeWindowPlace {
  const vector = (from: readonly [number, number, number]): ShadeVector => ({
    x: from[0],
    y: from[1],
    z: from[2],
  });
  const toward = vector(file.toward);
  const u = vector(file.sun.u);
  const v = vector(file.sun.v);
  const unit = (each: ShadeVector): boolean => Math.abs(dot(each, each) - 1) < 1e-6;
  const square = (a: ShadeVector, b: ShadeVector): boolean => Math.abs(dot(a, b)) < 1e-6;
  if (
    !unit(toward) ||
    !unit(u) ||
    !unit(v) ||
    !square(u, v) ||
    !square(u, toward) ||
    !square(v, toward)
  ) {
    throw new Error(
      'a shade file’s sun and its two axes are not three unit vectors square to each other',
    );
  }
  if (!(file.sun.span > 0) || !(file.above.span > 0)) {
    throw new Error('a shade file’s textures reach no ground');
  }
  const numbers = [file.sun.minU, file.sun.minV, file.above.minX, file.above.minZ];
  if (!numbers.every(Number.isFinite) || !Number.isFinite(file.sun.span + file.above.span)) {
    throw new Error('a shade file places a texture at no number');
  }
  const sun: ShadeProjection = {
    u,
    v,
    minU: file.sun.minU,
    minV: file.sun.minV,
    span: file.sun.span,
  };
  const above: ShadeProjection = {
    u: ABOVE_U,
    v: ABOVE_V,
    minU: file.above.minX,
    minV: file.above.minZ,
    span: file.above.span,
  };
  return {
    sun,
    above,
    // The middle of what it covers from above: nothing is baked around it.
    centre: {
      x: file.above.minX + file.above.span / 2,
      y: 0,
      z: file.above.minZ + file.above.span / 2,
    },
    toward,
  };
}
