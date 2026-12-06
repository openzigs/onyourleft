// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Two kinds of room worker from one module: worker 0 is the real one, and
 * every other is `handoff-fails-worker-testing.ts` — ready, alive, and its
 * IPC channel closed — so a router test can have a real room with a held seat
 * on one worker while the hand-over of a socket for another room fails
 * (#3793). Test support, never forked by the instance.
 */

const { index } = JSON.parse(process.argv[2] ?? '{}') as { index?: number };
await import(index === 0 ? './worker-main.ts' : './handoff-fails-worker-testing.ts');
