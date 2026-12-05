// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A room worker that says it is ready, then closes its IPC channel and stays
 * alive — so the router's hand-over of a socket to it fails while the worker
 * is still counted live (#3749's review: the socket must be uncounted).
 * Test support, never forked by the instance.
 */

process.send?.({ type: 'ready', pid: process.pid }, undefined, {}, () => {
  process.disconnect?.();
});
// Alive until the test kills it.
setInterval(() => undefined, 60_000);
