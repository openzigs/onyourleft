// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **Whether the app is in front of the rider, and when it comes back** —
 * #3750. What a room session reads to know that its timers may have stood
 * still, and when to look at its link again.
 *
 * A `*-port.ts` on purpose: `scripts/check-wiring.mjs` holds each method here
 * to a production caller (WIRE003), which is `room-port.ts` §`roomPortOver`,
 * and the one production implementation, {@link documentForegroundPort}, to
 * `late-ports.ts` (WIRE001, WIRE002). Nothing under `net/` imports a native plugin:
 * the app's state arrives through this seam.
 *
 * ## What the shell's resume is, here
 *
 * The page's own `visibilitychange`. It is the event a Capacitor WebView
 * actually gets when the Android activity is stopped and started again (#322,
 * `support/useShellSupport.ts` §`documentScreenReturn`), and a WKWebView fires
 * it when the iOS app goes to the background and comes back. Capacitor's own
 * `pause` and `resume` document events are deliberately NOT listened for:
 * #480 found the shell dispatching them at the WebView's blank document at
 * launch, and `apps/mobile/src/android/lifecycle-events.test.ts` holds that
 * no screen here listens for them. The browser's `online` event is the third
 * signal: a network that has come back is worth a look at the link too.
 */

/** What a room asks of the app's state. */
export interface ForegroundPort {
  /**
   * Whether the page is visible now. While it is not, a timer may be
   * throttled or frozen, so a room session does not read a silence as a
   * lost link (#3750 requirement 1).
   */
  isForeground(): boolean;
  /**
   * Call `listener` each time the app comes back in front of the rider, or
   * the network comes back. Returns an unsubscribe.
   */
  onForegroundReturn(listener: () => void): () => void;
}

/** The two event targets the production port listens on: the page's `document` and `window`. */
export interface ForegroundTargets {
  readonly document: Pick<Document, 'visibilityState' | 'addEventListener' | 'removeEventListener'>;
  readonly window: Pick<Window, 'addEventListener' | 'removeEventListener'>;
}

/**
 * The production {@link ForegroundPort}, over the page's `visibilitychange`
 * (a return is the change TO visible, never the change away) and `online`.
 * `late-ports.ts` builds it, and nothing else in the client.
 */
export function documentForegroundPort(targets: ForegroundTargets): ForegroundPort {
  const page = targets.document;
  return {
    isForeground: () => page.visibilityState === 'visible',
    onForegroundReturn: (listener) => {
      const shown = (): void => {
        if (page.visibilityState === 'visible') listener();
      };
      const online = (): void => {
        listener();
      };
      page.addEventListener('visibilitychange', shown);
      targets.window.addEventListener('online', online);
      return () => {
        page.removeEventListener('visibilitychange', shown);
        targets.window.removeEventListener('online', online);
      };
    },
  };
}
