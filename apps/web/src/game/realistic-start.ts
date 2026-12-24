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
 * 1. **The files, and the route's map data.** Between the press on *Ride* and
 *    anything the ride starts, `begin` loads the renderer and the realistic
 *    world and waits. Once the world has loaded it also waits for the route's
 *    corridor read, which the chooser began, to answer (#4367): a ride starts
 *    with the map data that is ready (ADR 0054 D-2.4), and one started before
 *    it has none where it starts. Nothing is built, recorded or asked of the
 *    trainer meanwhile. Since #4709 the town is planned meanwhile, a slice a
 *    task, where the map data is here before the files are; a ride that does
 *    not start in the realistic world drops that plan.
 * 2. **The town's plan, the view, and then the first frame.** Since #4709
 *    two things come before that frame, each a part a task, so that this
 *    screen is painted and its button answers meanwhile (`steps.ts`): the
 *    rest of the town's plan, where stage 1 did not finish it, and the
 *    view's build (`port.ts` §`createInParts`). The loop builds no frame
 *    until the view is whole. The world is loaded before the view exists, so
 *    the view's first `prepare` (#547) is the realistic world's and no
 *    stylised frame is drawn. The loop builds that frame with the ride not
 *    yet started — the simulation has no origin, the gradient is not
 *    sampled, a lap race does not count down — and stages it a task later;
 *    the ride starts, recording first, once the view is prepared. No
 *    failure of this stage leaves a rider here, or on a blank stage
 *    (#4736): a view that cannot be built in parts, or put on its rung, or
 *    dressed, is let go with its canvas's context kept (`port.ts`
 *    §`destroy`), and the ride starts in the **simple world**, on a view
 *    built in one go, with the sentence a world that did not load is said
 *    with (`realistic-assets.ts` §`realisticWorldNotice`). Only a ride with
 *    no view at all, where the browser has no context to give, starts on
 *    its HUD alone.
 *
 * After {@link SIMPLE_WORLD_OFFERED_AFTER_MS} either stage offers
 * {@link START_SIMPLE_TEXT}, so a rider is never held for ever; and where the
 * world has loaded and only the corridor read is still running, it also offers
 * {@link START_WITHOUT_SCENERY_TEXT} (the owner's ruling of 2026-12-14 on PR
 * #4402), which starts the realistic world at once with no corridor, and
 * the ride takes the corridor up further on if it arrives (#4408). A load that
 * fails or rejects starts the ride in the stylised world at once, with ADR
 * 0026 D-7's notice (`realistic-assets.ts` §`realisticWorldNotice`), as it did.
 */

import type { RealisticWorldOutcome } from './realistic-assets';

/** What the loading screen says — the owner's wording on #4362. */
export const REALISTIC_LOADING_TEXT = 'Loading the realistic world…';

/** The way off the loading screen, offered once the wait has been long. */
export const START_SIMPLE_TEXT = 'Start in the simple world';

/**
 * The second way off the loading screen — the owner's ruling and wording of
 * 2026-12-14 on PR #4402. Offered beside {@link START_SIMPLE_TEXT} only where
 * the realistic world has loaded and the route's corridor read has not yet
 * answered: it starts the ride at once in the realistic world, without the
 * corridor. Since #4408 (ADR 0116) the read runs on, and the ride takes its
 * answer up past what the rider can see (`late-scenery.ts`); until then that
 * ride had no corridor for its length.
 */
export const START_WITHOUT_SCENERY_TEXT = 'Start without scenery';

/**
 * How long a realistic ride waits, from the press, before it offers
 * {@link START_SIMPLE_TEXT} — the owner's ruling: twenty seconds, and the wait
 * goes on behind the button.
 */
export const SIMPLE_WORLD_OFFERED_AFTER_MS = 20_000;

/**
 * How a wait on the loading screen ended.
 *
 * - `loaded` / `failed`: stage 1's end. `failed`: the realistic world's files
 *   did not load, and nothing more is waited on. `loaded`: they did, **and**
 *   the route's corridor read has answered, or there was none to wait on (#4367).
 * - `without-scenery`: the rider pressed {@link START_WITHOUT_SCENERY_TEXT}:
 *   the files had loaded and the corridor read had not answered (stage 1).
 * - `prepared`: the view has been prepared with the ride's first frame (stage 2).
 * - `simple`: the rider pressed {@link START_SIMPLE_TEXT}; or, since #4736,
 *   the ride's realistic view could not be built, which starts the same way
 *   with the simple world's view built in its place, or with none where
 *   none can be built.
 * - `left`: the ride was ended, or the screen left, while it waited.
 */
export type WorldWaitEnd =
  | { readonly kind: 'loaded' }
  | { readonly kind: 'without-scenery' }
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

/**
 * The chosen route's corridor read, as the loading screen waits on it —
 * #4367. A ride pressed before its map data arrived starts without it (ADR
 * 0054 D-2.4), so a realistic ride's first stage waits for the files **and**
 * this read's answer. A read
 * that ends with no corridor (offline, outside the archive, off) ends the wait
 * as one that ends with one does: the ride starts without it, at once.
 */
export interface CorridorRead {
  /** The route this read is for: a ride on another route does not wait on it. */
  readonly routeId: string;
  /** Whether it has answered, or been abandoned. */
  readonly ended: boolean;
  /** Settles when it does: settled exactly when {@link ended} is true. */
  readonly answered: Promise<void>;
  /** It has answered, or been abandoned. A second call changes nothing. */
  end(): void;
}

/** A read of `routeId`'s corridor, not yet answered. */
export function corridorRead(routeId: string): CorridorRead {
  // One flag behind `ended`, set in the one place `answered` is settled, so
  // the two cannot disagree.
  let settled = false;
  let settle: () => void = () => undefined;
  const answered = new Promise<void>((resolve) => {
    settle = resolve;
  });
  return {
    routeId,
    get ended() {
      return settled;
    },
    answered,
    end: () => {
      settled = true;
      settle();
    },
  };
}

/**
 * Settles once no read of `routeId`'s corridor is running: at once with none,
 * or with one already answered. `current` is asked again after each answer,
 * because an abandoned read may have been replaced by a new one of the same
 * route (the chooser's effect running again), and that one is waited on too.
 */
export async function corridorReadEnded(
  current: () => CorridorRead | undefined,
  routeId: string,
): Promise<void> {
  let read = current();
  while (read?.routeId === routeId && !read.ended) {
    await read.answered;
    const next = current();
    // A read that has answered is never awaited again, whatever its `ended`
    // says: the wait moves on to a replacement or settles, and cannot spin.
    if (next === read) return;
    read = next;
  }
}
