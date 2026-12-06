// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Two kinds of room worker from one module: worker 0 is the real one, and
 * every other never says it is ready — so a router test can have a real room
 * with a held seat on one worker while a socket for another room waits on a
 * worker the test then kills (#3793). Test support, never forked by the
 * instance.
 */

const { index } = JSON.parse(process.argv[2] ?? '{}') as { index?: number };
if (index === 0) {
  await import('./worker-main.ts');
} else {
  process.on('disconnect', () => process.exit(0));
  // Alive, and never ready, until the test kills it.
  setInterval(() => undefined, 60_000);
}
