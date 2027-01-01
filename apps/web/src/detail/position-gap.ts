// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * When a hole between two fixes is a hole in the ride, for every reader of it.
 *
 * ⚠️ **In a module of its own, and it imports nothing.** `privacy.ts` needs it,
 * and the game reads `privacy.ts` for the corridor round a route; a game module
 * may not reach `transfer/` through it (`game/delivery/targets.test.ts`, #1808).
 */

/**
 * The longest interval between two fixes that is still one step of a ride, in
 * seconds.
 *
 * **Sixty.** The number is a statement about recorders rather than about
 * riders: a head unit using variable or "smart" recording stretches its
 * interval on a steady straight and still emits a fix well inside a minute, so
 * a hole longer than that is the recording having stopped — a tunnel, a paused
 * device, a lost lock — and not a sparse sample of ground that was covered.
 *
 * ⚠️ **Deliberately not the three seconds `game/ghost-source.ts` and
 * `ride/metrics.ts` use.** Those judge a *live* 1 Hz sensor link, where one
 * second is jitter and five is stale. An imported file's sampling rate is
 * whatever somebody else's device chose, and a three-second rule would reject
 * every step of a perfectly ordinary ten-second-interval export — turning this
 * fix back into the zero it exists to remove.
 *
 * Both costs are real and neither is silent. A file sampled more sparsely than
 * once a minute contributes nothing and reports short, which is the
 * conservative direction. And a dropout *shorter* than a minute is bridged with
 * a straight line, which under-reads a curve and over-reads nothing.
 */
export const POSITION_GAP_SECONDS = 60;
