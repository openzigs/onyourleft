// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What both of the HUD layout specs read — #3544: `ride-hud-layout.browser.spec.ts`
 * and `ride-hud-panels.browser.spec.ts`, which were one file until #3544
 * divided it by section so that neither is most of a browser shard's stop in
 * one worker. Nothing here changed in the move; each spec says which sections
 * it holds.
 */

import type { StageMeasurement } from './ride-harness';
import { layoutFaults, type Viewport } from './ride-stage';

/**
 * What `theme.css` §"THE HUD'S TEXT SIZE" sets a primary value at on a
 * tablet: 4.375 and 5 rem, each larger than #2130's normal size (PR #2235's
 * review: the first cut, 3.125 and 3.75 rem, was smaller than it).
 */
export const PRIMARY_PIXELS = { large: 70, 'extra-large': 80 } as const;

/** The rides the ride specs measure, by the harness's query. */
export const MODES = [
  ['a plain ride', ''],
  // A room at its tallest: a race's standings, a rider followed, *Report*'s
  // reasons open and the sound row (`ride-room.browser.spec.ts` §"#1407").
  ['a room', '?room=report&sounds=on'],
  // And with a side camera's row on the route panel too (§"#1409").
  ['a room with a side camera', '?room=following&sounds=on&side=lost'],
  ['a lap race', '?room=lap-race'],
  ['a Delivery round', '?delivery=round'],
  ['a workout', '?trainer=workout'],
] as const;

/** What is never given way, at any size, in any mode. */
export const ALWAYS_DRAWN = ['reading: Power (3 s)', 'control: Pause', 'control: End ride'];

/** The layout's faults, less a clipped item's, and the clipped items' names. */
export function sizeFaults(
  seen: StageMeasurement,
  viewport: Viewport,
): { readonly faults: string[]; readonly clipped: string[] } {
  const clipped = [...seen.items, ...seen.panels]
    .filter((each) => each.box.width * each.box.height <= 1)
    .map((each) => each.name);
  const faults = layoutFaults(seen, viewport).filter(
    (fault) =>
      !clipped.some(
        (name) => fault.startsWith(`lost: ${name} [`) || fault.startsWith(`not whole: ${name} [`),
      ),
  );
  return { faults, clipped };
}

/**
 * The focus readout's labels, in order — `ride-hud-layout.browser.spec.ts`
 * §"#2383" says what they are and why.
 */
export const FOCUS_LABELS = [
  // #2420: the 3 s average, the default every ride draws.
  'Power (3 s)',
  'Cadence',
  'Heart rate',
  'Speed',
  'Avg power',
  'Distance',
  'Elapsed',
];

/** Whether a ride the harness is asked for has a mode of its own. */
export function hasOwnMode(query: string): boolean {
  return query.includes('room=') || query.includes('delivery=');
}
