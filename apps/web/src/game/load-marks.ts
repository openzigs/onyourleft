// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * How long each part of a ride's load took, written where a browser's own
 * tools read it — #4709.
 *
 * A realistic ride is made ready behind its loading screen in parts: the
 * files, the town's plan, the view, the first frame, its programs, their
 * link, their first use, the first draw. On the tablet the end of that load still stood with
 * no frame for 2.3 to 2.9 s after #4729, and a desktop profile could not say
 * which part that was: slowing a desktop's main thread does not slow its
 * graphics card, and the tablet's sampler reads when frames were presented,
 * which cannot tell a busy page from a busy graphics driver.
 *
 * So each part is written to the User Timing buffer as a measure named
 * {@link LOAD_MARK_PREFIX} and the part. Nothing in the product reads them
 * back. They are read over the WebView's devtools after a ride has started:
 *
 * ```js
 * performance.getEntriesByType('measure').filter((each) => each.name.startsWith('oyl-load:'))
 * ```
 *
 * and a recorded performance trace shows them on its timings track. A part's
 * `startTime` and `duration` are on the page's own clock, so a part that is
 * long while the page's long tasks are short is time the page spent waiting
 * for the graphics side.
 *
 * ⚠️ **`prepare`'s seven parts are written at every warm-up of every ride**
 * (`staging` to `gpu`: `three-renderer.ts` §`ThreeGameView.prepare`), not only
 * behind a realistic ride's loading screen: a ride in the simple world warms
 * up too, and a ride whose realistic world arrives after it started warms up
 * a second time. So a visit may hold two of each, and the ones to read for a
 * load are those inside its `whole`.
 *
 * A measure holds a name from {@link LoadPart} and two times. Nothing about
 * the route, the rider or the place is written.
 */

/** What every load measure's name begins with. */
export const LOAD_MARK_PREFIX = 'oyl-load:';

/**
 * The parts of a ride's load, in the order a held ride runs them. `plan` may
 * run beside `files`.
 *
 * - `files`: the renderer and the realistic world's files, and the wait for
 *   the route's map data (`realistic-start.ts`, stage 1).
 * - `plan`: the town planned from the route's map data, a slice a task. None
 *   on a ride drawn from the plan of the ride before it (#4932).
 * - `view`: the view built a part a task (`port.ts` §`createInParts`).
 * - `first-frame`: the ride's first frame built: its scene.
 * - `staging`: that frame staged in the view, with the shade's first window.
 * - `programs`: every program's source written, a few objects a task. Where
 *   the driver links on the main thread (no `KHR_parallel_shader_compile`),
 *   each program's first use is done here too, as it is written, so this
 *   part then holds the links (#4761).
 * - `links`: the wait for the programs to link, where the driver links them
 *   off the main thread.
 * - `first-use`: each program's first use, a few a task, where the driver
 *   links off the main thread; next to nothing elsewhere, where `programs`
 *   has done it (#4761).
 * - `textures`: the scene's textures uploaded, a few a task, those of what
 *   the first frame does not show among them (#4709).
 * - `first-draw`: the warm-up draw's own call. Until #4761 it held every
 *   program's first use, and so the links on a driver that links on the main
 *   thread.
 * - `gpu`: the wait for the graphics side to finish that draw.
 * - `whole`: from the press to the loading screen going.
 */
export type LoadPart =
  | 'files'
  | 'plan'
  | 'view'
  | 'first-frame'
  | 'staging'
  | 'programs'
  | 'links'
  | 'first-use'
  | 'textures'
  | 'first-draw'
  | 'gpu'
  | 'whole';

/**
 * Begins timing `part`, and answers with what ends it: called once, it writes
 * the measure, from the begin to that call. A second call writes nothing.
 *
 * Never throws: a browser with no User Timing, or one that refuses the
 * measure, loads the ride as if this were not here.
 */
export function loadPart(part: LoadPart): () => void {
  const timing = typeof performance === 'undefined' ? undefined : performance;
  if (timing === undefined) return () => undefined;
  const start = timing.now();
  let written = false;
  return () => {
    if (written) return;
    written = true;
    try {
      timing.measure(`${LOAD_MARK_PREFIX}${part}`, { start, end: timing.now() });
    } catch {
      // Not worth a ride.
    }
  };
}

/**
 * Forgets the measures of the load before: a visit's second ride is read
 * without the first one's. Called at the press, before {@link loadPart}.
 */
export function clearLoadParts(): void {
  try {
    const timing = performance;
    for (const entry of timing.getEntriesByType('measure')) {
      if (entry.name.startsWith(LOAD_MARK_PREFIX)) timing.clearMeasures(entry.name);
    }
  } catch {
    // Not worth a ride.
  }
}
