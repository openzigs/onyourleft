// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A realistic ride waits for its world before it starts — #4362, the owner's
 * ruling of 2026-12-14, recorded in ADR 0026's amendments.
 *
 * Until #4362 a ride with the realistic world chosen started in the stylised
 * world and swapped to the realistic one once its files had arrived (#475),
 * with the ride clock, the recording and the trainer already running, and the
 * first realistic frames stalled while the world was prepared (#2663). Now
 * the ride is held on a loading screen in two stages, and `GameView` is what
 * holds it:
 *
 * 1. **The files.** Between the press on *Ride* and anything the ride starts,
 *    `begin` loads the renderer and the realistic world and waits. Nothing is
 *    built, recorded or asked of the trainer meanwhile.
 * 2. **The first frame.** The world is loaded before the view exists, so the
 *    view's first `prepare` (#547) is the realistic world's and no stylised
 *    frame is drawn. The loop builds that frame with the ride not yet started
 *    — the simulation has no origin, the gradient is not sampled, a lap race
 *    does not count down — and the ride starts, recording first, once the
 *    view is prepared.
 *
 * After {@link SIMPLE_WORLD_OFFERED_AFTER_MS} either stage offers
 * {@link START_SIMPLE_TEXT}, so a rider is never held for ever. A load that
 * fails or rejects starts the ride in the stylised world at once, with ADR
 * 0026 D-7's notice (`realistic-assets.ts` §`realisticWorldNotice`), as it did.
 */

import type { RealisticWorldOutcome } from './realistic-assets';

/** What the loading screen says — the owner's wording on #4362. */
export const REALISTIC_LOADING_TEXT = 'Loading the realistic world…';

/** The way off the loading screen, offered once the wait has been long. */
export const START_SIMPLE_TEXT = 'Start in the simple world';

/**
 * How long a realistic ride waits, from the press, before it offers
 * {@link START_SIMPLE_TEXT} — the owner's ruling: twenty seconds, and the wait
 * goes on behind the button.
 */
export const SIMPLE_WORLD_OFFERED_AFTER_MS = 20_000;

/**
 * How a wait on the loading screen ended.
 *
 * - `loaded` / `failed`: the realistic world's files, either way (stage 1).
 * - `prepared`: the view has been prepared with the ride's first frame (stage 2).
 * - `simple`: the rider pressed {@link START_SIMPLE_TEXT}.
 * - `left`: the ride was ended, or the screen left, while it waited.
 */
export type WorldWaitEnd =
  | { readonly kind: 'loaded' }
  | { readonly kind: 'failed'; readonly outcome: RealisticWorldOutcome }
  | { readonly kind: 'prepared' }
  | { readonly kind: 'simple' }
  | { readonly kind: 'left' };

/** One wait on the loading screen: answered once, by whichever end comes first. */
export interface WorldWait {
  /** Settles with the first {@link end} and never again. */
  readonly ended: Promise<WorldWaitEnd>;
  /** Ends the wait. A second call changes nothing. */
  end(how: WorldWaitEnd): void;
}

/**
 * A wait that the load, the loop, the rider's press and the screen's teardown
 * can each end, and whichever comes first wins: a load that lands after the
 * rider chose the simple world starts nothing a second time.
 */
export function worldWait(): WorldWait {
  let settle: ((how: WorldWaitEnd) => void) | undefined;
  const ended = new Promise<WorldWaitEnd>((resolve) => {
    settle = resolve;
  });
  return {
    ended,
    end: (how) => {
      const once = settle;
      settle = undefined;
      once?.(how);
    },
  };
}
