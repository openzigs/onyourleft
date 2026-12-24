// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The numbers `game-harness.ts` draws the realistic surfaces' probes with and
 * `game.browser.spec.ts` reads them back by — #627, #629, #630, #679, #4639.
 *
 * A file of its own for `devices-fixture.ts`' reason: the spec runs in Node,
 * and importing a value from the harness would pull the whole client, three
 * included, into Playwright's transform.
 */

/** The Fresnel term #629's reference frame is drawn at. */
export const FRESNEL_REFERENCE = 0.2;

/** The constant Fresnel term #629's control frame is drawn at. */
export const FRESNEL_CONTROL = 0.5;

/** How many rows of lake each of #629's two bands is read over. */
export const WATER_BAND_ROWS = 10;

/**
 * The asphalt photograph's mean colour, linear: the one texel of its smallest
 * mip, sRGB (94, 94, 86), which the road's program takes its hue from (#4639,
 * `realistic-look.ts` §`tarmacColour`). Read out of
 * `public/realistic/asphalt_02_diff_1k.ktx2` with three's own Basis transcoder
 * on 2026-12-22, so that the probe's prediction does not come from the program
 * it checks. Another photograph is another number here.
 */
export const ASPHALT_MEAN: readonly [number, number, number] = [0.11193, 0.11193, 0.09306];
