// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The realistic trees' far band lit by the world's sun, and every tree's
 * foliage moving in a breeze — #630.
 *
 * ## The impostor's light
 *
 * ⚠️ **Two kinds of strip since #5002.** A generated tree's holds its own
 * colour and no light, and is lit by {@link PICTURE_LIT_GLSL} as the tree's
 * meshes are; the rest of this section is the scanned firs'.
 *
 * Their strip is eight pictures of the full scan, rendered by
 * `tools/realistic/blender/process_tree.py` under the SCRIPT's own sun — so a
 * far tree was lit from wherever that sun happened to be relative to the
 * instance's random turn, and did not answer `world.ts`'s sun at all. Since
 * #630 the script bakes a second strip beside it, the same views' NORMALS in
 * the plant's own frame, and the shader relights each texel:
 *
 *     texel · shade(world sun, n) / shade(script's sun, n)
 *
 * each shade normalised by its mean over a hemisphere of normals, so a far
 * tree is on average as bright as it was and its LIT SIDE is the world's. The
 * ratio is clamped to {@link IMPOSTOR_RELIGHT_RANGE}: where the script's sun
 * put a texel in its own shadow the division would otherwise lift noise.
 *
 * ## The breeze
 *
 * A VISUAL wind, and deliberately not the rider's (`simulation.ts`
 * §`SimulationSetup.wind`, #326): that one is a force the physics resolves
 * against the road's heading, typed in by the rider and fixed for the ride
 * (#335); this is how leaves look. So a ride with a headwind set and a ride in
 * still air sway alike, gently, from {@link FOLIAGE_WIND_BEARING_DEGREES}. It
 * is driven by the RIDE's clock (`port.ts` §`WaterFrame.seconds`, the clock
 * the ripples already run on), so a held ride is still and a frame is a
 * function of the frame; and each tree's phase is a hash of where it stands,
 * so no two move in lockstep.
 *
 * ## The sun behind the leaves
 *
 * A leaf card was lit on the side the sun is on and on no other, so a crown
 * between the rider and the sun kept only the sky's light from the darker half
 * of the sky: under half as bright as with the sun on it, and nearly black
 * (#4981, measured there against the shade between trees and the stored light,
 * which are a tenth of it at most). A real leaf is thin. So where the sun is
 * beyond a crown some of it comes through the cards turned away from it, and
 * more of the sky with it ({@link LEAF_THROUGH_GLSL}).
 *
 * The meshes, and since #5002 a generated tree's far picture with the same
 * lines. A scanned fir's picture is relit within
 * {@link IMPOSTOR_RELIGHT_RANGE}, which never let it go so dark.
 *
 * Pure: names no rendering library.
 */

/**
 * The direction toward the script's sun, in the plant's own frame in three's
 * axes (x across, y up, z the model's front) — what `process_tree.py`'s sun,
 * rotated `(35°, 0°, 135°)` in Blender's XYZ order from pointing straight
 * down, shines FROM. Blender's `(x, y, z)` is three's `(x, z, −y)`.
 */
export function scriptSunToward(): readonly [number, number, number] {
  const rx = (35 * Math.PI) / 180;
  const rz = (135 * Math.PI) / 180;
  // Rz · Rx applied to (0, 0, −1): the direction the light travels.
  const x0 = 0;
  const y0 = Math.sin(rx);
  const z0 = -Math.cos(rx);
  const x = Math.cos(rz) * x0 - Math.sin(rz) * y0;
  const y = Math.sin(rz) * x0 + Math.cos(rz) * y0;
  const z = z0;
  // Toward the sun is against the light's travel; then into three's axes.
  return [-x, -z, y];
}

/**
 * The script's sky against its sun, as the share of a face's light that comes
 * from the whole sky: **0.45**. Its world is a 0.8-strength background of
 * about 0.62 grey, `π · 0.8 · 0.62 ≈ 1.56` on a face turned up, against a sun
 * of 3.5 — the same split `world.ts`'s `SunStyle` states as `ambient` and
 * `direct`.
 */
export const SCRIPT_SKY_SHARE = 0.45;

/**
 * How much of an impostor texel's normal is the CROWN's — a sphere round the
 * scan, from where the texel is on the billboard — rather than the strip's:
 * **0.7**. The strip's normals over a canopy face the camera that rendered
 * them (a leaf card's normal in Cycles' pass faces the ray), so they carry
 * the leaves' detail and not the tree's shape; the crown carries the shape,
 * which is what puts the lit side toward the sun.
 */
export const IMPOSTOR_CROWN_SHARE = 0.7;

/** How far the relighting may brighten or darken a texel: **0.45×** to **1.8×**. */
export const IMPOSTOR_RELIGHT_RANGE: readonly [number, number] = [0.45, 1.8];

/**
 * A shade normalised by its mean over the upper hemisphere of normals: the
 * sky share, plus the sun's cosine, over the same with the cosine's mean (½).
 *
 * @test-facing the arithmetic `foliage-light.test.ts` holds; the shader is
 * built from the same constants.
 */
export function normalisedShade(ambient: number, direct: number, cosine: number): number {
  return (ambient + direct * Math.max(cosine, 0)) / (ambient + direct * 0.5);
}

/**
 * The relighting factor for one texel — {@link normalisedShade} under the
 * world's sun over the same under the script's, clamped.
 *
 * @test-facing as {@link normalisedShade}.
 */
export function relight(
  world: { readonly ambient: number; readonly direct: number; readonly cosine: number },
  scriptCosine: number,
): number {
  const ratio =
    normalisedShade(world.ambient, world.direct, world.cosine) /
    normalisedShade(SCRIPT_SKY_SHARE, 1, scriptCosine);
  return Math.min(IMPOSTOR_RELIGHT_RANGE[1], Math.max(IMPOSTOR_RELIGHT_RANGE[0], ratio));
}

/**
 * Where the breeze comes from, as a compass bearing in degrees: **240**, a
 * south-westerly — the prevailing wind of the temperate latitudes the fixture
 * routes sit in. It sways the leaves and does nothing else.
 */
export const FOLIAGE_WIND_BEARING_DEGREES = 240;

/**
 * How far the top of a tree sways, in metres, at the peak of the summed waves:
 * **0.12** — about 1 % of a 9 m conifer's height, a breeze and not a storm.
 * Down the tree it falls off as the square of the height, so the base is still.
 */
export const FOLIAGE_SWAY_METRES = 0.12;

/** How much of the foliage's sway the wood takes: **0.15** — a trunk is nearly still. */
export const WOOD_SWAY_SHARE = 0.15;

/**
 * The breeze's three waves: angular frequency in radians a second, weight,
 * and how many times the tree's own phase each takes. Summed, they peak at 1.
 * This repository's own figures — a slow sway, a flutter, a quiver.
 */
export const FOLIAGE_WAVES: readonly (readonly [number, number, number])[] = [
  [0.9, 0.55, 1],
  [2.1, 0.3, 1.7],
  [4.3, 0.15, 2.3],
];

/**
 * The breeze's direction in the corridor's frame — `x` WEST, `z` north
 * (`terrain.ts` §`localGroundPosition`) — the way the leaves are pushed:
 * FROM {@link FOLIAGE_WIND_BEARING_DEGREES}, so toward its opposite.
 */
export function foliageWindDirection(): readonly [number, number] {
  const toward = ((FOLIAGE_WIND_BEARING_DEGREES + 180) * Math.PI) / 180;
  // A bearing is clockwise from north: east is sin, north is cos; x is west.
  return [-Math.sin(toward), Math.cos(toward)];
}

/**
 * The sway at a time and a tree's phase, as a share of
 * {@link FOLIAGE_SWAY_METRES} at the top of the tree: in `[−1, 1]`.
 *
 * @test-facing as {@link normalisedShade}.
 */
export function swayAt(seconds: number, phase: number): number {
  return FOLIAGE_WAVES.reduce(
    (sum, [rate, weight, phases]) => sum + weight * Math.sin(seconds * rate + phase * phases),
    0,
  );
}

/**
 * How much of the sun comes through a leaf turned away from it: **0.2** of what
 * a face square-on to it is lit by, where the leaf is square-on from behind.
 * Set by eye on the pictures of #4981: with this and {@link LEAF_THROUGH_SKY}
 * the trees read there are 0.70 to 0.80 as bright as with the sun on them, and
 * at 0.4 of both some came out brighter than the sunlit ones, and flat.
 */
export const LEAF_THROUGH_SUN = 0.2;

/** And how much more of the sky's light it has there: **0.3** — the far side of the leaf faces the bright half. */
export const LEAF_THROUGH_SKY = 0.3;

/**
 * The colour of what comes through, a share of the leaf's own a channel: light
 * that has been through a leaf has lost most of its blue and is yellower.
 */
export const LEAF_THROUGH_COLOUR = [1.2, 1.05, 0.5] as const;

/** The sun that comes through, a share of the leaf's own colour a channel, as GLSL writes it. */
const THROUGH_COLOUR = LEAF_THROUGH_COLOUR.map((each) => (each * LEAF_THROUGH_SUN).toFixed(4)).join(
  ', ',
);

/**
 * How much of that a leaf has, 0 to 1, by where the sun is, all three
 * directions in the camera's own frame: `normal` the leaf's own toward the eye.
 *
 * - `against`: whether the sun is BEYOND the leaf as the rider looks, read on
 *   the level (the camera does not roll, so its x and z are) because this
 *   world's sun is always high. Nought with the sun behind the rider, a half
 *   to the side: so the sunlit side of a tree is lit as it was, exactly.
 * - `turned`: whether the leaf faces away from it. A quarter for a leaf
 *   edge-on, so that a crown does not break into bright cards and dark ones.
 */
export const LEAF_THROUGH_GLSL = `float oylLeafThroughOf( vec3 normal, vec3 toEye, vec3 toSun ) {
	float against = clamp( 0.5 - 1.5 * dot( toEye.xz, toSun.xz ), 0.0, 1.0 );
	float turned = clamp( 0.25 - 0.75 * dot( normal, toSun ), 0.0, 1.0 );
	return against * turned;
}`;

/**
 * What a leaf's program does with it, once three has summed its light and
 * before the shade of its place is taken from it (`stored-light.ts`), so that a
 * crown standing in shade glows the less. `card` is a GLSL condition: whether
 * this fragment is a leaf. `oylLeafThrough` is the weather's share, nought but
 * on a clear day (`realistic-look.ts` §`RealisticShares.leafThrough`).
 */
export function leafThroughGlsl(card: string): string {
  return `if ( ${card} ) {
	float oylThrough = oylLeafThrough * oylLeafThroughOf( normal, geometryViewDir, directionalLights[ 0 ].direction );
	reflectedLight.directDiffuse += directionalLights[ 0 ].color * BRDF_Lambert( material.diffuseContribution ) * vec3( ${THROUGH_COLOUR} ) * oylThrough;
	reflectedLight.indirectDiffuse *= 1.0 + ${LEAF_THROUGH_SKY.toFixed(4)} * oylThrough;
}`;
}

/**
 * What a leaf or a bark gives back off its face, of the light it is lit by,
 * besides its own colour: **0.04** of it, three's own dielectric, which is as
 * much as the leaves' colour is in the dark half of a crown.
 */
export const PICTURE_SHEEN = 0.04;

/**
 * How much of the sun leaves that differ have beyond what their mean way has,
 * by how far short of one that mean is: **0.05**. With the sun square to a
 * crown half its leaves face it and their mean does not. Leaves turned every
 * way alike would make it 2 / 3π, and a texel's all face the camera. Set on
 * the seven kinds of tree 28 m off with the sun at 45°, 90°, 135° and 180°:
 * a picture is within a tenth of its middle mesh's brightness on average,
 * which is as near as the full mesh is, and at 90° was 0.68 of it without.
 */
export const PICTURE_SPREAD = 0.05;

/**
 * A distant picture that holds its surface's own colour and no light, lit as
 * the tree's meshes are — #5002: by the sky the way the texel faces, by the
 * sun, and by the sun through the leaves from behind ({@link LEAF_THROUGH_GLSL},
 * which this needs above it), each in the shade of the tree's place.
 *
 * `leafy` is the texel as the strip holds it, before a tint or a season turns it.
 * `normal` is a texel of the strip's normals in the world's frame and NOT made
 * a unit vector again: it is the mean of the leaves in it, and what a mean of
 * leaves is lit by is the mean of their light.
 */
export const PICTURE_LIT_GLSL = `uniform vec3 oylPictureSky[4];
uniform vec3 oylPictureSun;
uniform float oylLeafThrough;
vec3 oylPictureLit( vec3 surface, vec3 leafy, vec3 normal, vec3 toEye, vec3 toSun, vec2 place ) {
	vec3 sky = max( oylPictureSky[0] + oylPictureSky[1] * normal.x + oylPictureSky[2] * normal.y + oylPictureSky[3] * normal.z, 0.0 ) * place.y;
	vec3 sun = oylPictureSun * place.x;
	// The mean of what the leaves in the texel have of the sun, not what their mean way has: with
	// the sun square to them, half the leaves face it.
	float facing = dot( normal, toSun );
	float face = 0.5 * ( facing + sqrt( facing * facing + ${PICTURE_SPREAD.toFixed(4)} * max( 1.0 - dot( normal, normal ), 0.0 ) ) );
	// A leaf is green before it is anything else and a bark is not: the sun comes through the one alone.
	float leaf = smoothstep( 0.05, 0.3, ( leafy.g - max( leafy.r, leafy.b ) ) / max( leafy.g, 0.0001 ) );
	float through = leaf * oylLeafThrough * oylLeafThroughOf( normal, toEye, toSun );
	return surface * ( sky * ( 1.0 + ${LEAF_THROUGH_SKY.toFixed(4)} * through ) + sun * ( face + vec3( ${THROUGH_COLOUR} ) * through ) )
		+ ${PICTURE_SHEEN.toFixed(4)} * ( sky + sun * face );
}`;
