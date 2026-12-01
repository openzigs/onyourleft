// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **CoreBluetooth state restoration, reached from the web client** — #1763.
 *
 * `@capacitor-community/bluetooth-le` 8.3.0 creates its central manager with
 * no restore identifier and has no `willRestoreState` (ADR 0003's amendment,
 * #1751), so when iOS terminated the app to reclaim memory, a ride ended
 * silently. The owner decided on 2026-12-01 that restoration is our own Swift
 * in `apps/mobile`, as spike #3602's probe did, and the plugin keeps GATT:
 * `ios/App/App/RideRestorationCentral.swift` is a second central, with a
 * constant restore identifier, that holds a connection request to each of the
 * ride's sensors while the ride is active. That request is what lets iOS
 * relaunch the app in the background; the web side then reconnects through the
 * plugin, as it does whenever the app opens (#2669).
 *
 * ⚠️ **Never after a force-quit.** A rider who swipes the app away has ended
 * it, and iOS restores nothing (Apple's Core Bluetooth Background Processing
 * guide). The Devices screen says so.
 *
 * The decisions — what to re-adopt, what to connect, what to cancel — are pure
 * Swift in `ios/App/RideRestoration/`, tested with XCTest in the simulator by
 * the `ios` CI shard. This file is the bridge's two calls and nothing else; it
 * answers by shape for the reason `recording/recording-service.ts` gives.
 */

import { registerPlugin } from '@capacitor/core';

/** The two methods `RideRestorationPlugin` declares. */
export interface RideRestorationPlugin {
  /** Hold exactly these sensors, by their CoreBluetooth identifiers. */
  hold(options: { ids: string[] }): Promise<void>;
  /** Hold nothing. */
  release(): Promise<void>;
}

/**
 * The real plugin, registered under the `jsName` the Swift declares, by
 * `OnYourLeftBridgeViewController.capacitorDidLoad`. Constructed rather than a
 * constant, so that importing this module has no side effect on the web build.
 */
export function capacitorRideRestorationPlugin(): RideRestorationPlugin {
  return registerPlugin<RideRestorationPlugin>('RideRestoration');
}

/** What a ride asks of restoration: hold its sensors, then let them go. */
export interface RideRestoration {
  hold(ids: readonly string[]): Promise<void>;
  release(): Promise<void>;
}

/** Restoration over the plugin. A rejection is passed through. */
export function rideRestoration(plugin: RideRestorationPlugin): RideRestoration {
  return {
    hold: async (ids) => plugin.hold({ ids: [...ids] }),
    release: async () => plugin.release(),
  };
}
