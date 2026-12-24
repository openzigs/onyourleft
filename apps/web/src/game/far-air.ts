// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * How the air thickens with distance over the LAND: the realistic world's
 * ground, its mapped buildings, the town past them and the hills — #4643.
 *
 * Pure: no three, no DOM, no clock.
 *
 * ## What it is for
 *
 * The world's fog is solved to hide the end of the drawn corridor, so it is
 * very nearly shut at 400 m (`world.ts` §`FOG_OCCLUSION_AT_VIEW_END`). Since
 * #4643 there is land past that end: hills with fields on them, and a town. By
 * the corridor's fog the last of the ground was paler than the hills BEHIND
 * it, which read as a strip of mist or water between the two, and a town at a
 * kilometre could only be drawn by lifting the fog off it, clearer than the
 * building a rider had just reached.
 *
 * So all four take the fog of a distance that grows more and more slowly
 * ({@link farAirMetres}): true up to {@link FAR_AIR_FROM_METRES}, and never
 * past an end the frame's own fog density sets. Two things follow, and each
 * is held by `far-air.test.ts`:
 *
 * - **it always grows**, so nothing further off is ever clearer than what is
 *   nearer, in any weather, and a building only comes clearer as it is ridden
 *   up to, whichever of its two forms is drawn;
 * - **it is the frame's fog**, so in rain the land is gone where the road is.
 *
 * Everything else beside the road (trees, fences, the road) keeps the fog as
 * it was: it ends with the corridor, and is hidden there.
 */

import { VIEW_AHEAD_METRES } from './terrain';
import { MINIMUM_VIEW_END_OCCLUSION } from './world';

/** How far off the land's air is the world's own, in metres. */
export const FAR_AIR_FROM_METRES = 150;

/**
 * How far off the furthest land there is counts as, in the clearest air a ride
 * is drawn in, in metres: **340**, where that air has taken some three fifths.
 * Thicker air counts it nearer, by the square root of how much thicker it is
 * ({@link farAirEase}), so that rain takes nine tenths and not everything at
 * the end of the ground. *By eye, over clear, dusk, overcast, snow and rain.*
 */
export const FAR_AIR_MOST_METRES = 340;

/** The clearest air there is, as a fog density: what `world.ts` §`thinnedFogDensity` stops at. */
const CLEAREST_DENSITY = Math.sqrt(-Math.log(1 - MINIMUM_VIEW_END_OCCLUSION)) / VIEW_AHEAD_METRES;

/**
 * How many metres past {@link FAR_AIR_FROM_METRES} the furthest land counts as
 * under a frame's fog `density`: what {@link FAR_AIR_GLSL} takes as `ease`.
 */
export function farAirEase(density: number): number {
  const thicker = Math.max(density / CLEAREST_DENSITY, 1);
  return Math.max(FAR_AIR_MOST_METRES / Math.sqrt(thicker) - FAR_AIR_FROM_METRES, 1);
}

/**
 * How far off land at `depth` metres counts as, for the fog alone. As steep as
 * the distance itself where it leaves it, so no line is drawn there.
 */
export function farAirMetres(depth: number, ease: number): number {
  const past = Math.max(depth - FAR_AIR_FROM_METRES, 0);
  return Math.min(depth, FAR_AIR_FROM_METRES) + (ease * past) / (ease + past);
}

/** {@link farAirMetres} for a shader. */
export const FAR_AIR_GLSL = /* glsl */ `
float oylFogEased( float depth, float ease ) {
	float past = max( depth - ${FAR_AIR_FROM_METRES.toFixed(1)}, 0.0 );
	return min( depth, ${FAR_AIR_FROM_METRES.toFixed(1)} ) + ease * past / ( ease + past );
}
`;

/**
 * How much of a thing `depth` metres off the air takes over the land, from 0
 * to 1, under a fog `density` that is `valley` times as thick where the thing
 * stands (`realistic-light.ts` §`valleyHazeFactor`).
 */
export function farAirShare(density: number, depth: number, valley = 1): number {
  return 1 - Math.exp(-((density * valley * farAirMetres(depth, farAirEase(density))) ** 2));
}
