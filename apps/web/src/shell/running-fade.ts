// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Ending a view transition that is still running, and what React then says
 * about it — #945's review, #4662.
 *
 * The app ends one in two places, both in `useRoute.ts`: before a navigation
 * that must not animate, and when one stalls ({@link endFadeIfStalled}).
 *
 * Ending one that is still PREPARING rejects its `ready` with an `AbortError`,
 * and React hands that to the root's `onRecoverableError`, whose default
 * reports it as an uncaught error of the page. {@link reportRecovered} is the
 * root's handler instead.
 */

/**
 * How long a transition may take from the new page being in place to its first
 * frame. A frame is about 16 ms; the browser's own limit is 4 s, in which it
 * draws nothing.
 */
export const FADE_STALL_MS = 500;

/** Transitions ended here whose `ready` has not settled yet. */
const ending = new Set<ViewTransition>();

/**
 * Ends the view transition that is running, preparing or animating, if there
 * is one. React does not hand out the transition it started, so the document's
 * own handle is the one to end; the page is then as it now is, at once.
 */
export function endRunningFade(): void {
  // Undefined where the engine has no such property (jsdom), null when idle.
  const transition = globalThis.document.activeViewTransition;
  if (transition === undefined || transition === null) {
    return;
  }
  ending.add(transition);
  const settled = (): void => {
    ending.delete(transition);
  };
  // After React's own handler, which it added when it started the transition:
  // the mark is still there when React reports, and gone straight after.
  transition.ready.then(settled, settled);
  transition.skipTransition();
}

/**
 * Ends the transition now running if it has not begun to animate in
 * {@link FADE_STALL_MS} — #4662. Called as the new page is put in place.
 *
 * When the window changes size while a transition is preparing — a device
 * turned just after a press — Chromium can draw nothing at all until it gives
 * the transition up, 4 s later, with a `TimeoutError`: the rider looks at a
 * frozen page. ⚠️ **A timer and not a `resize` listener**: `resize` is
 * delivered with a frame, and when the size arrives after the update there is
 * no frame to deliver it with. Timers still run.
 */
export function endFadeIfStalled(): void {
  const transition = globalThis.document.activeViewTransition;
  if (transition === undefined || transition === null) {
    return;
  }
  const timer = setTimeout(() => {
    if (globalThis.document.activeViewTransition === transition) {
      endRunningFade();
    }
  }, FADE_STALL_MS);
  const begun = (): void => {
    clearTimeout(timer);
  };
  transition.ready.then(begun, begun);
}

/**
 * The root's `onRecoverableError`: React's default, which reports the error,
 * but for the two ways a fade ends early with nothing wrong:
 *
 * - the app ended it ({@link endRunningFade});
 * - the browser ended it because the window changed size. React drops that one
 *   itself, by the message Chromium used to give; Chromium 160 words it
 *   differently.
 *
 * ⚠️ Nothing else is dropped: a transition the browser gave up on is a
 * `TimeoutError`, and one something else ended is an `AbortError` nobody here
 * asked for.
 */
export function reportRecovered(error: unknown): void {
  // React's development build wraps the browser's exception in an `Error` of
  // its own, with the exception as its `cause`.
  const thrown = error instanceof Error && error.cause !== undefined ? error.cause : error;
  if (thrown instanceof DOMException) {
    if (thrown.name === 'AbortError' && ending.size > 0) {
      return;
    }
    if (thrown.name === 'InvalidStateError' && /viewport size changed/i.test(thrown.message)) {
      return;
    }
  }
  globalThis.reportError(error);
}
