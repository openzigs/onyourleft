// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Where part snow lies: #4759.
 *
 * Early and late in the season snow covers part of a route's ground
 * (`world.ts` §`snowCoverIn`, between 0 and 1). Until #4759 that number was
 * mixed into the whole ground alike, and a half-covered field was grass under
 * an even pale wash. Real part snow lies in patches, white in one place and
 * gone in the next. This is which place is which.
 *
 * ## What a place is scored by
 *
 * - **Noise in the world's own metres** ({@link snowNoise}), two scales of
 *   it. It holds still under a moving rider and joins across every seam of
 *   the drawn ground, because it is asked where a place IS and nothing about
 *   the mesh, the row or the frame. The large one is the grass tone's
 *   ({@link GRASS_TONE_SCALES}), which the ground's program reads already.
 * - **Which way the ground leans.** Snow stays on a slope that faces away
 *   from the sun and goes from one that faces it ({@link SNOW_SHADE_TOWARD}).
 * - **Whether it is a hollow**, how far it lies below the ground about it
 *   ({@link groundHollows}).
 *
 * The last two are of the open ground alone ({@link SNOW_LIE_METRES}). Beside
 * the road the landform is laid flat to it, and the plants that stand there
 * (`ground-cover.ts`) are told their snow from the noise alone, so the two
 * agree wherever a plant stands.
 *
 * A place is white where its score is under a line, and the line is the one
 * the asked share of level ground is under ({@link snowLine}). So the share
 * that is white is the cover asked for: over a hillside, more on its shaded
 * side and less on its sunny one.
 *
 * ## What does NOT follow the patches, and why
 *
 * - **Walls and hedges.** Snow drifts along them, and the ground's program is
 *   told of neither: it would want a texture of its own.
 * - **Roofs and the tops of clipped hedges** (`world.ts` §`roofSnowIn`). Each
 *   is smaller than one patch and stands off the ground, and how a roof thaws
 *   is a matter of its pitch and its house's warmth, not of the field it
 *   stands in. They keep the even cover.
 * - **Pavements and paths**, which are narrower than a patch, trodden and
 *   cleared, and drawn by a program of their own. They keep the even cover.
 * - **The far ridges** (`three-renderer.ts` §`HorizonBelt`) and the ground
 *   where a pixel is wider than a patch ({@link SNOW_PATCH_GONE_METRES}): the
 *   even cover is what patches too small to see add up to.
 *
 * Trees carry no snow in this world, whole or part.
 */

import { TERRAIN_COLUMN_OFFSETS, type TerrainMesh } from './landform';
import { GRASS_TONE_SCALES } from './realistic-look';
import { SUN_AZIMUTH_DEGREES } from './world';

/** A number as GLSL writes a float. */
function glsl(value: number): string {
  return Number.isInteger(value) ? `${String(value)}.0` : String(value);
}

/* ----------------------------------------------------------------------------
 * The noise
 * -------------------------------------------------------------------------- */

const f32 = Math.fround;

/** The fraction of a float, as GLSL's `fract` of a single gives it. */
function fract32(value: number): number {
  return f32(value - Math.floor(value));
}

/**
 * `three-renderer.ts` §`DETAIL_COMMON`'s `oylHash`, a step at a time in single
 * precision. ⚠️ **Single, and not for speed.** `fract` of a lattice point
 * times 456.21 keeps only what single precision left of it: 20 km from the
 * route's start, worked out in doubles, it is another number altogether, and
 * a tuft would be told of a patch the ground beside it does not have.
 */
function hash(column: number, row: number): number {
  const x = fract32(f32(column * f32(123.34)));
  const y = fract32(f32(row * f32(456.21)));
  const dot = f32(f32(x * f32(x + f32(45.32))) + f32(y * f32(y + f32(45.32))));
  return fract32(f32(f32(x + dot) * f32(y + dot)));
}

/** `oylNoise`: value noise in [0, 1] over a unit lattice, as the ground's program reads it. */
export function snowNoise(x: number, y: number): number {
  const column = Math.floor(x);
  const row = Math.floor(y);
  const across = x - column;
  const down = y - row;
  const u = across * across * (3 - 2 * across);
  const v = down * down * (3 - 2 * down);
  const near = hash(column, row) * (1 - u) + hash(column + 1, row) * u;
  const far = hash(column, row + 1) * (1 - u) + hash(column + 1, row + 1) * u;
  return near * (1 - v) + far * v;
}

/**
 * How much of a place's score each scale of the noise is: patches about 22 m
 * across (**0.5**), broken up at about 9 m (**0.38**). Less of the 9 m, and
 * what is beside the rider was one smooth patch wider than the view.
 */
export const SNOW_NOISE_SHARES: readonly [number, number] = [0.5, 0.38];

/** The second scale, in cycles a metre: **0.11**, about 9 m. The first is the grass tone's large one. */
export const SNOW_BROKEN_SCALE = 0.11;

/**
 * How much further the large scale reaches either side of the middle where
 * the other is too fine to see ({@link SNOW_BROKEN_GONE_METRES}): as far as
 * the two did together, so the share under a {@link snowLine} is the same.
 */
export const SNOW_NOISE_REACH = Math.hypot(...SNOW_NOISE_SHARES) / SNOW_NOISE_SHARES[0];

/**
 * What the noise scores a place, about 0 to 1, from its two scales' values
 * there, with `gone` of the second too fine to see. Snow lies where the score
 * is low.
 */
export function snowScore(large: number, broken: number, gone: number): number {
  const [ofLarge, ofBroken] = SNOW_NOISE_SHARES;
  return (
    0.5 +
    ofLarge * (large - 0.5) * (1 + (SNOW_NOISE_REACH - 1) * gone) +
    ofBroken * (broken - 0.5) * (1 - gone)
  );
}

/** {@link snowScore} of the ground at `x`, `z`, in the drawn frame's metres, seen from close to. */
export function snowNoiseScore(x: number, z: number): number {
  const large = GRASS_TONE_SCALES[0];
  return snowScore(
    snowNoise(x * large, z * large),
    snowNoise(x * SNOW_BROKEN_SCALE, z * SNOW_BROKEN_SCALE),
    0,
  );
}

/* ----------------------------------------------------------------------------
 * The share
 * -------------------------------------------------------------------------- */

/**
 * The score each share of level ground is under, measured over 400 000 places
 * of a 16 km square: the noise's own distribution, so the share drawn white is
 * the share asked for. `snow-patches.test.ts` measures it again.
 *
 * ⚠️ The two ends are out of any score's reach, ground lean and all, so the
 * last of the snow goes and the last bare patch closes as the cover comes to
 * 0 and to 1, where the ground is drawn with no patches at all.
 */
const SNOW_LINES: readonly (readonly [share: number, line: number])[] = [
  [0, -0.6],
  [0.01, 0.202],
  [0.05, 0.276],
  [0.1, 0.321],
  [0.25, 0.403],
  [0.5, 0.498],
  [0.75, 0.594],
  [0.9, 0.676],
  [0.95, 0.722],
  [0.99, 0.796],
  [1, 1.6],
];

/** The score under which ground is white, with `cover` of it white. */
export function snowLine(cover: number): number {
  const share = Math.min(1, Math.max(0, cover));
  const at = Math.max(
    1,
    SNOW_LINES.findIndex(([each]) => each >= share),
  );
  const [from, low] = SNOW_LINES[at - 1] as readonly [number, number];
  const [to, high] = SNOW_LINES[at] as readonly [number, number];
  return low + ((high - low) * (share - from)) / (to - from);
}

/** Whether `cover` lies in patches: neither no snow nor all of it, both of which are drawn as they were before #4759. */
export function snowIsPatchy(cover: number): boolean {
  return cover > 0 && cover < 1;
}

/** Half the width of a patch's soft edge, in score: **0.035**, a metre or so of ground either way. */
export const SNOW_EDGE_SOFT = 0.035;

/**
 * How much wider that edge is for each metre of ground a pixel covers: about
 * how fast the score changes over a metre. So an edge is never thinner than
 * the pixels it is drawn in, and does not crawl as the rider nears it.
 */
export const SNOW_EDGE_SOFT_PER_METRE = 0.025;

/**
 * How many metres of ground a pixel covers where the patches begin to give
 * way to the even cover, and where there is nothing else: **8** and **24**,
 * against patches 22 m across.
 */
export const SNOW_PATCH_GONE_METRES: readonly [number, number] = [8, 24];

/** The same for the noise's second scale, which breaks the patches up: **2.2** and **6.5**. */
export const SNOW_BROKEN_GONE_METRES: readonly [number, number] = [2.2, 6.5];

/** GLSL's `smoothstep`. */
function smooth(from: number, to: number, value: number): number {
  const t = Math.min(1, Math.max(0, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
}

/**
 * Where on its edge ground is that is `cover` white: what GLSL's `smoothstep`
 * makes `cover` of. The even cover, as {@link snowPatch} mixes it in.
 */
export function snowEven(cover: number): number {
  return 0.5 - Math.sin(Math.asin(1 - 2 * cover) / 3);
}

/**
 * How white a place is, 0 to 1, that scores `score` against `line`, seen by a
 * pixel that covers `pixel` metres of the ground, under `cover` of snow.
 *
 * @see SNOW_SIGHT_GLSL which with {@link SNOW_PATCH_GLSL} is this in GLSL, held to it by `snow-patches.test.ts`
 */
export function snowPatch(score: number, line: number, pixel: number, cover: number): number {
  const soft = SNOW_EDGE_SOFT + SNOW_EDGE_SOFT_PER_METRE * pixel;
  const gone = smooth(SNOW_PATCH_GONE_METRES[0], SNOW_PATCH_GONE_METRES[1], pixel);
  const edge = 0.5 + (0.5 * (line - score)) / soft;
  return smooth(0, 1, edge * (1 - gone) + snowEven(cover) * gone);
}

/**
 * How white the ground is at `x`, `z`, in the drawn frame's metres, under
 * `cover` of snow: for what stands BESIDE THE ROAD, where the noise is all
 * there is to it (@see SNOW_LIE_METRES). With no cover it is 0 and with all of
 * it 1, exactly.
 */
export function snowLyingAt(x: number, z: number, cover: number): number {
  if (!snowIsPatchy(cover)) return Math.min(1, Math.max(0, cover));
  return snowPatch(snowNoiseScore(x, z), snowLine(cover), 0, cover);
}

/* ----------------------------------------------------------------------------
 * The lie of the land
 * -------------------------------------------------------------------------- */

/**
 * Which way shaded ground faces, a unit vector of the frame's `x` and `z`:
 * away from the sun the world is lit by (`world.ts` §`SUN_AZIMUTH_DEGREES`,
 * the same on every route), so the slopes that keep their snow are the ones
 * drawn in shade.
 */
export const SNOW_SHADE_TOWARD: readonly [number, number] = [
  Math.sin((SUN_AZIMUTH_DEGREES * Math.PI) / 180),
  -Math.cos((SUN_AZIMUTH_DEGREES * Math.PI) / 180),
];

/**
 * What a slope's lean toward the shade takes off its score, for the whole of
 * a unit normal's sideways part: **0.45**. The landform's hills are 10° or so
 * (`landform.ts` §`RELIEF_SLOPE`), a sideways part of 0.18, so a shaded one is
 * about 0.08 nearer to snow, which is a fifth of the ground at half cover,
 * and a sunny one as much further from it.
 */
export const SNOW_LEAN_SHARE = 0.45;

/** What a full hollow takes off the score, and a full crest adds: **0.12**. @see groundHollows */
export const SNOW_HOLLOW_SHARE = 0.12;

/**
 * Where the lie of the land begins to count and counts in full, metres from
 * the road's centre: **12**, the edge of the ground laid flat to the road
 * (`landform.ts` §`RELIEF_CLEAR_METRES`) and past the last plant beside it
 * (`ground-cover.ts` §`COVER_BAND_METRES`), and **30**.
 */
export const SNOW_LIE_METRES: readonly [number, number] = [12, 30];

/**
 * What the lie of the land takes off a place's score: `shaded`, how far its
 * normal leans toward {@link SNOW_SHADE_TOWARD}; `hollow`, −1 on a crest to 1
 * in a hollow; `lateral`, metres from the road's centre.
 *
 * @test-facing the shader's arithmetic written again, so `snow-patches.test.ts` holds {@link SNOW_SIGHT_GLSL} to it; the product runs the GLSL.
 */
export function snowLie(shaded: number, hollow: number, lateral: number): number {
  return (
    (SNOW_LEAN_SHARE * shaded + SNOW_HOLLOW_SHARE * hollow) *
    smooth(SNOW_LIE_METRES[0], SNOW_LIE_METRES[1], lateral)
  );
}

/**
 * Everything of a place's snow that changes over metres and not over pixels,
 * in GLSL, for the ground's VERTEX shader: {@link snowLie}, and what
 * {@link snowScore} and {@link snowPatch} make of a pixel's width, folded into
 * a weight for each scale of the noise (`oylSnowWeight`, of a scale's share
 * and how much of it is still seen) and one number to add (`oylSnowEdge`).
 *
 * ⚠️ **At the vertices for the frame's sake** (#4759). Worked out at every
 * fragment it cost as much as the noise did, a tenth of the frame's GPU time
 * together. The rows are 2 m and 10 m apart, and a pixel's width on the ground
 * changes slowly over that.
 */
export const SNOW_SIGHT_GLSL = `float oylSnowLie( float shaded, float hollow, float lateral ) {
	return ( ${glsl(SNOW_LEAN_SHARE)} * shaded + ${glsl(SNOW_HOLLOW_SHARE)} * hollow ) * smoothstep( ${glsl(SNOW_LIE_METRES[0])}, ${glsl(SNOW_LIE_METRES[1])}, lateral );
}
float oylSnowGone( float pixel ) {
	return smoothstep( ${glsl(SNOW_PATCH_GONE_METRES[0])}, ${glsl(SNOW_PATCH_GONE_METRES[1])}, pixel );
}
float oylSnowSharp( float pixel, float gone ) {
	return 0.5 * ( 1.0 - gone ) / ( ${glsl(SNOW_EDGE_SOFT)} + ${glsl(SNOW_EDGE_SOFT_PER_METRE)} * pixel );
}
float oylSnowBrokenGone( float pixel ) {
	return smoothstep( ${glsl(SNOW_BROKEN_GONE_METRES[0])}, ${glsl(SNOW_BROKEN_GONE_METRES[1])}, pixel );
}
float oylSnowWeight( float share, float seen, float sharp ) {
	return - share * seen * sharp;
}
float oylSnowEdge( float line, float lie, float even, float gone, float sharp, float weights ) {
	return mix( 0.5, even, gone ) + ( line + lie - 0.5 ) * sharp - 0.5 * weights;
}`;

/** {@link snowPatch} in GLSL, from what {@link SNOW_SIGHT_GLSL}'s numbers and the noise come to: for the fragment. */
export const SNOW_PATCH_GLSL = `float oylSnowPatch( float edge ) {
	float lying = min( max( edge, 0.0 ), 1.0 );
	return lying * lying * ( 3.0 - 2.0 * lying );
}`;

/** Where the grass tone's second scale is laid (`three-renderer.ts` §`GROUND_VARIATION`). */
const GRASS_TONE_OFFSET = 7.3;

/**
 * Where the snow lies at this fragment, in the ground's own program: read
 * before anything that asks, and into
 *
 * - `oylSnowHere`, this place's snow, for the frame's `oylGroundSnow`;
 * - `oylSnowShare`, it over the frame's, for what is the frame's snow times
 *   something: the verge's slush, the parks';
 * - `oylSnowLit`, how much of the LIGHT that comes back is the snow's, which
 *   is what the photograph's grain and the tone go by. At a patch's soft edge
 *   half the ground is white and gives back most of the light: by the
 *   ground's half, the grass's own green and brown were laid on white, and
 *   every edge was a band of lilac blades;
 * - `oylGroundTint`, the vertices' tint, which is that of mapped bare ground
 *   (`TerrainBelt.update`) and is of the bare part alone.
 *
 * The world's colour is put right here too: the material's is the frame's
 * even mix.
 *
 * ⚠️ **Behind a define, `SNOW_PATCHES`, and not in a branch** (#4759). The
 * ground with no snow and with all of it is drawn by the program it had. In
 * a branch on a uniform those frames were 1 to 2 % dearer for it, not taken.
 * The cover is the route's and the season's, so it is one cover for a whole
 * ride: the define is set as the frame is staged, before a ride's programs
 * are built (`three-renderer.ts` §`prepare`), and no ride changes it.
 *
 * The grass's tone takes its two scales of `oylNoise` from here, so the one
 * the patches share with it is read once. The other is the tone's alone and
 * read as far out as the tone goes (`toneNear`, a GLSL expression over nought
 * there), as it was.
 */
export function snowPatchMain(toneNear: string): string {
  return `
#ifdef SNOW_PATCHES
  oylGroundTones.x = oylNoise(vOylGround.xz * ${glsl(GRASS_TONE_SCALES[0])});
  if (${toneNear} > 0.0) oylGroundTones.y = oylNoise(vOylGround.xz * ${glsl(GRASS_TONE_SCALES[1])} + ${glsl(GRASS_TONE_OFFSET)});
  oylSnowHere = oylSnowPatch(dot(vec3(oylGroundTones.x, oylNoise(vOylGround.xz * ${glsl(SNOW_BROKEN_SCALE)}), 1.0), vOylSnowEdge));
  oylSnowShare = oylSnowHere * oylSnowOver;
  diffuseColor.rgb = mix(oylBareGround, oylSnowGround, oylSnowHere);
  oylGroundTint = mix(vColor.rgb, vec3(1.0), oylSnowHere);
  oylSnowLit = oylSnowGround.g * oylSnowHere / diffuseColor.g;
#endif
`;
}

/** What {@link snowPatchMain} reads and writes, and what its answers are where snow does not lie in patches: the frame's own. */
export const SNOW_PATCH_PARS = `
#ifdef SNOW_PATCHES
uniform float oylSnowOver;
uniform vec3 oylBareGround;
uniform vec3 oylSnowGround;
varying vec3 vOylSnowEdge;
float oylSnowHere = 0.0;
float oylSnowShare = 1.0;
float oylSnowLit = 0.0;
vec3 oylGroundTint = vec3(1.0);
vec2 oylGroundTones = vec2(0.5);
${SNOW_PATCH_GLSL}
#else
#define oylSnowHere oylGroundSnow
#define oylSnowShare 1.0
#define oylSnowLit oylGroundSnow
#define oylGroundTint vColor.rgb
#endif
`;

/* ----------------------------------------------------------------------------
 * Hollows
 * -------------------------------------------------------------------------- */

/** Columns of the ground a side. */
const COLUMNS = TERRAIN_COLUMN_OFFSETS.length;

/** The first column {@link SNOW_LIE_METRES} lets a hollow count at. */
const FIRST_HOLLOW_COLUMN = TERRAIN_COLUMN_OFFSETS.findIndex((each) => each > SNOW_LIE_METRES[0]);

/** How many columns further out and further in the ground about a place is read at: about twice as far from the road, and half as far. */
const ABOUT_COLUMNS = 2;

/** How far below the ground about it a place is a full hollow, in metres: **3**. */
export const SNOW_HOLLOW_METRES = 3;

/**
 * How much of a normal's length says how hollow its place is: a full hollow's
 * is **1.4** long and a full crest's 0.6. @see markHollows
 */
export const SNOW_HOLLOW_LENGTH = 0.4;

/**
 * How hollow each vertex of the drawn ground is, −1 a full crest to 1 a full
 * hollow: how far it lies below the line from the ground further out to the
 * ground nearer the road, over {@link SNOW_HOLLOW_METRES}. Nought beside the
 * road ({@link SNOW_LIE_METRES}), and where the ground ends.
 *
 * ⚠️ **Across the road and not along it.** The rows are 2 m apart about the
 * rider and 10 m apart further on, and slide with the ride, so ground read so
 * many ROWS either way was read 8 m off in one frame and 40 m in the next, and
 * a patch 150 m up the road grew and shrank as the rider came to it. A column
 * stands at one offset, in every row and every frame.
 *
 * Written into `into`, one a vertex. Allocates nothing.
 */
export function groundHollows(
  mesh: Pick<TerrainMesh, 'vertices' | 'fields' | 'rows'>,
  into: Float32Array,
): void {
  const { vertices, fields, rows } = mesh;
  const sides = rows * 2;
  into.fill(0, 0, sides * COLUMNS);
  for (let side = 0; side < sides; side += 1) {
    for (let column = FIRST_HOLLOW_COLUMN; column + ABOUT_COLUMNS < COLUMNS; column += 1) {
      const at = side * COLUMNS + column;
      const inner = at - ABOUT_COLUMNS;
      const outer = at + ABOUT_COLUMNS;
      const from = fields[inner * 2 + 1] as number;
      const span = (fields[outer * 2 + 1] as number) - from;
      // On a bend's inside the columns are drawn on top of one another, and have no width to be hollow over.
      if (Math.abs(span) < 1) continue;
      const share = ((fields[at * 2 + 1] as number) - from) / span;
      const near = vertices[inner * 3 + 1] as number;
      const line = near + ((vertices[outer * 3 + 1] as number) - near) * share;
      const below = line - (vertices[at * 3 + 1] as number);
      into[at] = Math.min(1, Math.max(-1, below / SNOW_HOLLOW_METRES));
    }
  }
}

/**
 * Writes `hollows` into `normals` as each normal's LENGTH, for the ground's
 * program to read back ({@link SNOW_SIGHT_VERTEX}).
 *
 * ⚠️ **No vertex attribute is added, and the light does not see it.** three
 * normalises a normal in the vertex shader before anything is lit by it, so
 * its length is a number a vertex that nothing used. A ground whose normals
 * are left at one long has no hollows, which is every frame with no part snow
 * in it.
 */
export function markHollows(normals: Float32Array, hollows: Float32Array, count: number): void {
  for (let at = 0; at < count; at += 1) {
    const hollow = hollows[at] as number;
    if (hollow === 0) continue;
    const length = 1 + SNOW_HOLLOW_LENGTH * hollow;
    normals[at * 3] = (normals[at * 3] as number) * length;
    normals[at * 3 + 1] = (normals[at * 3 + 1] as number) * length;
    normals[at * 3 + 2] = (normals[at * 3 + 2] as number) * length;
  }
}

/** What {@link SNOW_SIGHT_VERTEX} reads and writes. */
export const SNOW_SIGHT_PARS = `
#ifdef SNOW_PATCHES
uniform float oylSnowLine;
uniform float oylSnowPixel;
uniform float oylSnowEven;
varying vec3 vOylSnowEdge;
${SNOW_SIGHT_GLSL}
#endif
`;

/**
 * {@link SNOW_SIGHT_GLSL} at a vertex of the ground: how wide a pixel is there
 * (`oylSnowPixel`, a pixel's width a metre in front of the camera, over the
 * cosine the ground is seen at), and {@link markHollows} read back.
 */
export const SNOW_SIGHT_VERTEX = `
#ifdef SNOW_PATCHES
{
  float oylLength = max(length(normal), 1e-3);
  vec3 oylFacing = normalize(mat3(modelMatrix) * normal);
  vec3 oylSight = (modelMatrix * vec4(position, 1.0)).xyz - cameraPosition;
  float oylAway = max(length(oylSight), 0.1);
  float oylPixel = oylSnowPixel * oylAway / max(abs(dot(oylFacing, oylSight)) / oylAway, 0.01);
  float oylBrokenGone = oylSnowBrokenGone(oylPixel);
  float oylGone = oylSnowGone(oylPixel);
  float oylSharp = oylSnowSharp(oylPixel, oylGone);
  vec2 oylWeights = vec2(
    oylSnowWeight(${glsl(SNOW_NOISE_SHARES[0])}, mix(1.0, ${glsl(SNOW_NOISE_REACH)}, oylBrokenGone), oylSharp),
    oylSnowWeight(${glsl(SNOW_NOISE_SHARES[1])}, 1.0 - oylBrokenGone, oylSharp)
  );
  float oylLie = oylSnowLie(dot(oylFacing.xz, vec2(${SNOW_SHADE_TOWARD.map(glsl).join(', ')})), (oylLength - 1.0) / ${glsl(SNOW_HOLLOW_LENGTH)}, abs(fields.y));
  vOylSnowEdge = vec3(oylWeights, oylSnowEdge(oylSnowLine, oylLie, oylSnowEven, oylGone, oylSharp, oylWeights.x + oylWeights.y));
}
#endif
`;
