// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **The iOS app's ride keep-alive** — #1765, the iOS counterpart of
 * `recording-service.ts` (#524).
 *
 * ## The mechanism is V1, and V1 is a declaration
 *
 * Spike S1 (#1753, `docs/spikes/0044-*.md`) measured it and the owner ruled on
 * it on 2026-11-30 (#15): the variant that passed is **V1**, the
 * `bluetooth-central` background mode alone. JavaScript in the web view went on
 * receiving notifications through `@capacitor-community/bluetooth-le` for two
 * locked hours with nothing else held. No workout session (V3, iOS 26, out with
 * D-9 = 17), no location session (V2, out under D-10 and guideline 2.5.4) and
 * no native sample buffer (V4, ruled out by D-7 once V1 passed).
 *
 * So there is no service to start, as Android's `connectedDevice` service is
 * started. What a ride can ask is whether the mechanism is **in the build it is
 * running in**: `RideKeepAlivePlugin.swift` answers `start` with the app's own
 * `UIBackgroundModes`, read from its bundle, and a build that lost
 * `bluetooth-central` is a refused keep-alive here. The ride still records
 * (`keep-alive-port.ts` §"Neither method may throw into the ride"), and
 * `RideSnapshot.keepAliveFailed` tells the rider to keep the screen on, which
 * is then the truth.
 *
 * It answers `apps/web/src/ride/keep-alive-port.ts` by shape, for the reason
 * `recording-service.ts` gives: an import back would be a workspace cycle.
 *
 * ⚠️ `capacitorRideKeepAlivePlugin()` answers only on a device or simulator,
 * so no test here reaches the Swift. `src/ios/ride-keep-alive-source.test.ts`
 * reads that the Swift declares what this calls, the `ios` CI shard compiles
 * and launches it, and `apps/web/src/ride/shell-ride-controller.test.ts`
 * drives these adapters from the ride controller down to a scripted plugin.
 */

import { registerPlugin } from '@capacitor/core';

/**
 * The background modes the keep-alive needs the built app to declare. EXACTLY
 * these: `tools/ios-ci.test.mjs` holds the built product's expected
 * `UIBackgroundModes` to this list, so a key no shipped feature uses is red
 * there (guideline 2.5.4), and so is a mechanism this needs that the build
 * does not declare.
 */
export const IOS_KEEP_ALIVE_BACKGROUND_MODES: readonly string[] = Object.freeze([
  'bluetooth-central',
]);

/** The two methods `RideKeepAlivePlugin.swift` declares. */
export interface RideKeepAlivePlugin {
  /** The ride is active. Answers with the app's own `UIBackgroundModes`. */
  start(): Promise<{ backgroundModes: string[] }>;
  /** The ride has stopped. */
  stop(): Promise<void>;
}

/**
 * The real plugin, registered under the `jsName` the Swift declares, by
 * `OnYourLeftBridgeViewController.capacitorDidLoad`. Constructed rather than a
 * constant, so that importing this module has no side effect on the web build.
 */
export function capacitorRideKeepAlivePlugin(): RideKeepAlivePlugin {
  return registerPlugin<RideKeepAlivePlugin>('RideKeepAlive');
}

/**
 * The ride's keep-alive, over the plugin. A ride kept alive in a build that
 * does not declare every mode {@link IOS_KEEP_ALIVE_BACKGROUND_MODES} names is
 * refused; a rejection from the bridge is passed through. Either way the ride
 * controller decides what a refusal means, as it does on Android.
 *
 * ⚠️ The message names the key and the constraint and never the list the
 * build declared (CLAUDE.md §6, ADR 0004 D): nothing a bundle declares is a
 * coordinate, but the rule binds every layer that formats a value into text.
 */
export function rideKeepAlive(plugin: RideKeepAlivePlugin): {
  keepRideAlive(): Promise<void>;
  letRideSleep(): Promise<void>;
} {
  return {
    keepRideAlive: async () => {
      // The bridge's reply is read as untrusted: a missing or malformed one is
      // a build that declares nothing, not a TypeError.
      const reply: { readonly backgroundModes?: unknown } | undefined = await plugin.start();
      const modes = reply?.backgroundModes;
      const declared: readonly unknown[] = Array.isArray(modes) ? modes : [];
      const missing = IOS_KEEP_ALIVE_BACKGROUND_MODES.filter((mode) => !declared.includes(mode));
      if (missing.length > 0) {
        throw new Error(`UIBackgroundModes must include ${missing.join(', ')}`);
      }
    },
    letRideSleep: async () => plugin.stop(),
  };
}
