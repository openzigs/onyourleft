// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A long piece of planning that can be put down between its steps — #4408.
 *
 * What a ride draws from its map data is planned once: seconds of work on a
 * tablet for a dense town. At the start of a ride it runs in one go, behind the
 * loading screen. A ride that takes its map data up while it is moving
 * (`late-scenery.ts`) runs the same code a few milliseconds at a time, so no
 * frame and no trainer write waits for it.
 *
 * So each planner is a generator that yields wherever it may be put down, and
 * its everyday name runs that generator to its end with {@link finished}: one
 * body, and the same answer either way.
 */
export type Steps<T> = Generator<undefined, T, undefined>;

/** Runs `steps` to their end, now. */
export function finished<T>(steps: Steps<T>): T {
  for (;;) {
    const next = steps.next();
    if (next.done === true) return next.value;
  }
}
