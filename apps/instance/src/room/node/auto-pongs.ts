// SPDX-License-Identifier: AGPL-3.0-or-later

import type { ServerOptions } from 'ws';

/**
 * How many automatic pongs `ws` may hold unsent for one socket before it
 * terminates that socket (#3785). A peer that sends pings and reads nothing
 * would otherwise make the process buffer a pong for every ping until it runs
 * out of memory (the flood `ws` 8.23.0 fixed).
 *
 * It is `ws`'s own default, stated rather than inherited, so that a release
 * that changes the default does not change the instance. `0` would turn the
 * defence off, which is why nothing configures it: no setting, environment
 * variable or IPC field carries it, and every server takes it from
 * {@link withAutoPongBound}.
 */
export const MAXIMUM_PENDING_AUTO_PONGS = 60;

/**
 * A `WebSocketServer`'s options with {@link MAXIMUM_PENDING_AUTO_PONGS}.
 * `@types/ws` 8.18.2 predates the option, so it is added here, typed, rather
 * than in each object literal, where TypeScript would refuse it as unknown.
 * Every server under `src/` takes its options from this
 * (`auto-pongs.test.ts` enumerates them).
 */
export function withAutoPongBound(
  options: ServerOptions,
): ServerOptions & { readonly maxPendingAutoPongs: number } {
  return { ...options, maxPendingAutoPongs: MAXIMUM_PENDING_AUTO_PONGS };
}
