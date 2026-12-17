// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The band a rider is asked to ride around a confirmed target — #1434, in a
 * module of its own since #3661, so the Ride screen's gauge
 * (`target-band.ts`) and the graph's live lane (`workout-graph.ts`) draw the
 * same band from the same numbers and neither restates the tolerance.
 *
 * Its own module rather than an export of `target-band.ts` because that one
 * reads `workout-graph.ts` (§`heldNow`), and the graph reading it back would
 * be an import cycle.
 */

/** The band's half-width, as a share of the target: ±5 %. */
export const BAND_SHARE = 0.05;

/** The least half-width, in watts, so a low target still has a band to ride in. */
export const BAND_MINIMUM_WATTS = 5;

/** The band around a target, in watts. */
export interface BandLimits {
  /** How far the band reaches either side of the target, in whole watts. */
  readonly half: number;
  readonly low: number;
  readonly high: number;
}

/** The band to ride in around `target` watts: ±{@link BAND_SHARE}, at least {@link BAND_MINIMUM_WATTS}. */
export function bandLimits(target: number): BandLimits {
  const half = Math.max(BAND_MINIMUM_WATTS, Math.round(target * BAND_SHARE));
  return { half, low: Math.max(0, target - half), high: target + half };
}
