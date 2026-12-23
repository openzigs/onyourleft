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

/**
 * The longest one slice of work behind the loading screen holds the main
 * thread, in milliseconds, but for one step's end: **12** — #4709. Under one
 * frame at 60 a second, so the screen can be painted, and a press on it
 * answered, between two slices.
 *
 * Until #4709 a realistic ride's load ran as three tasks with no frame
 * between them, seconds long on a tablet: the end of the file load with the
 * town's plan, the view being built, and the first frame's programs. Each is
 * now put down between its steps ({@link inTasks}, {@link taskBreaks}).
 */
export const LOADING_SLICE_MS = 12;

/**
 * Settles in a task of its own: whatever the browser has waiting — a frame to
 * paint, a press, a timer — runs first.
 *
 * A message on a channel rather than a timer: a timer set from a timer's own
 * callback is held to four milliseconds once five are nested, which over a
 * load's few hundred slices would be a second of waiting for nothing. A timer
 * where there is no channel to post on.
 */
export function nextTask(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof MessageChannel !== 'function') {
      setTimeout(resolve, 0);
      return;
    }
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      // Closed, or an open port keeps a Node process (a test's) alive.
      channel.port1.close();
      resolve();
    };
    channel.port2.postMessage(undefined);
  });
}

/**
 * Runs `steps` to their end a slice at a time, each slice in a task of its
 * own, and settles with their answer — the same answer {@link finished}
 * gives, because it is the same generator. The first slice is a task later
 * too, so what ran before the call is not run together with it.
 *
 * `stopped` is asked before every slice. Once it answers true nothing more of
 * `steps` is run, and this settles with `undefined`.
 */
export async function inTasks<T>(
  steps: Steps<T>,
  stopped: () => boolean,
  sliceMs: number = LOADING_SLICE_MS,
): Promise<T | undefined> {
  for (;;) {
    await nextTask();
    if (stopped()) return undefined;
    const until = performance.now() + sliceMs;
    do {
      const next = steps.next();
      if (next.done === true) return next.value;
    } while (performance.now() < until);
  }
}

/**
 * For work that is already asynchronous: the function it answers with is
 * awaited wherever the work may be put down. It settles at once while the
 * slice has time left, and in a task of its own ({@link nextTask}) once the
 * slice is spent, which starts the next slice.
 */
export function taskBreaks(sliceMs: number = LOADING_SLICE_MS): () => Promise<void> {
  let until = performance.now() + sliceMs;
  return async () => {
    if (performance.now() < until) return;
    await nextTask();
    until = performance.now() + sliceMs;
  };
}
