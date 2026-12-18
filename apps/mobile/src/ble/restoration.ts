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
 * ride's sensors while the ride is active, and subscribes to its ride-data
 * measurement. Those notifications are what let iOS relaunch the app in the
 * background (a held connection alone did not, on the owner's device check
 * of 2026-12-01); the web side then reconnects through the plugin, as it does
 * whenever the app opens (#2669).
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

/** The three methods `RideRestorationPlugin` declares. */
export interface RideRestorationPlugin {
  /**
   * Hold exactly these sensors, by their CoreBluetooth identifiers, for the
   * recording `sessionId` names. No `sessionId` is a hold that names no ride:
   * a joined group-ride room with nothing recording.
   */
  hold(options: { ids: string[]; sessionId?: string }): Promise<void>;
  /** Hold nothing, and name no recording. */
  release(): Promise<void>;
  /**
   * Whether iOS relaunched the app to bring back a ride it ended, and the
   * recording that ride's hold named — answered on that launch to every load
   * of the web view while the hold still names that recording (#3630), and
   * `{ relaunched: false }` once it is let go of or names another.
   */
  relaunched(): Promise<{ relaunched: boolean; sessionId?: string }>;
}

/**
 * The real plugin, registered under the `jsName` the Swift declares, by
 * `OnYourLeftBridgeViewController.capacitorDidLoad`. Constructed rather than a
 * constant, so that importing this module has no side effect on the web build.
 */
export function capacitorRideRestorationPlugin(): RideRestorationPlugin {
  return registerPlugin<RideRestorationPlugin>('RideRestoration');
}

/**
 * What a ride asks of restoration: hold its sensors for its recording, then
 * let them go; and, as the app opens, which recording iOS relaunched it to
 * bring back, if it did.
 */
export interface RideRestoration {
  /** `session` is the recording the ride is writing; none for a room alone. */
  hold(ids: readonly string[], session?: string): Promise<void>;
  release(): Promise<void>;
  /**
   * The owner's ruling of 2026-12-01 on #1763: on that relaunch, and only on
   * it, the ride iOS ended carries on recording with no press — that ride and
   * no other, so this is the recording its hold named. `undefined` for every
   * other answer: not that relaunch, a hold that named no recording, or
   * anything but `relaunched` exactly `true` with a non-empty `sessionId`.
   */
  relaunchedSession(): Promise<string | undefined>;
}

/** Restoration over the plugin. A rejection is passed through. */
export function rideRestoration(plugin: RideRestorationPlugin): RideRestoration {
  return {
    hold: async (ids, session) =>
      plugin.hold(
        session === undefined ? { ids: [...ids] } : { ids: [...ids], sessionId: session },
      ),
    release: async () => plugin.release(),
    relaunchedSession: async () => {
      const answer: unknown = await plugin.relaunched();
      if (typeof answer !== 'object' || answer === null) {
        return undefined;
      }
      const { relaunched, sessionId } = answer as { relaunched?: unknown; sessionId?: unknown };
      return relaunched === true && typeof sessionId === 'string' && sessionId !== ''
        ? sessionId
        : undefined;
    },
  };
}
