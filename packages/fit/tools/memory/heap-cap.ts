// SPDX-License-Identifier: Apache-2.0

/**
 * The Node flags for a child process whose old space is capped, so that what
 * decides whether it fits is what the decode keeps and not how the collector
 * was scheduled (#4817).
 *
 * - `--no-incremental-marking`: by default V8 marks a little at a time while
 *   the program goes on, and everything promoted to the old space meanwhile is
 *   kept until the *next* collection, garbage or not. How much that is depends
 *   on how long the marking takes, so near a cap a decode that fits is aborted
 *   now and then. With it off, each full collection is one pause that frees
 *   everything that is dead.
 * - `--single-threaded-gc`: the collector's work is done on the thread that
 *   allocates, so it does not wait for a helper thread a busy machine has not
 *   run. On its own it is not enough: the marking is still incremental.
 *
 * Neither gives the decode more room. The cap is the caller's, in whole
 * mebibytes, which is what `--max-old-space-size` takes.
 */
export function heapCapFlags(capMebibytes: number): readonly string[] {
  return [
    `--max-old-space-size=${String(capMebibytes)}`,
    '--single-threaded-gc',
    '--no-incremental-marking',
  ];
}
