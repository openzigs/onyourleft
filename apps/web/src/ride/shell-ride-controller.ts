// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **The native shell's ride controller — the one that keeps the process
 * alive** ([#524](https://github.com/openzigs/onyourleft/issues/524); on iOS,
 * [#1765](https://github.com/openzigs/onyourleft/issues/1765)).
 *
 * ## Why this is a module and not four lines in `main.tsx`
 *
 * `keepAlive` and `notificationPermission` are OPTIONAL options on
 * `createRideController`, because a browser has neither. An optional option
 * nobody supplies is the third entry in `check-wiring.mjs` §Limits, and
 * `main.tsx` has no test harness: until this module, a `main.tsx` that stopped
 * handing the shell's controller its keep-alive was green in
 * `check:wiring` and in every test — which is #524's own defect, one line
 * further up. So the shell's controller is built HERE, where both halves are
 * held:
 *
 * - **`check:wiring`** watches `ride/`, so a `main.tsx` that stopped calling
 *   {@link createShellRideController} or {@link shellKeepAlive} is a red
 *   `WIRE001`/`WIRE002` on this file.
 * - **`shell-ride-controller.test.ts`** drives the controller this builds,
 *   through the REAL `@onyourleft/mobile` adapters, down to a scripted
 *   `RecordingServicePlugin` (Android) or `RideKeepAlivePlugin` (iOS), and
 *   reads that a ride's start and stop reach the plugin's `start` and `stop`.
 *
 * What neither can see is `main.tsx` calling this on the browser path instead
 * of the shell's, or not at all behind a branch that is never taken; the shell
 * branch is `isNativeShell`, which the browser gate cannot enter. That residue
 * is validation 0002 A5, on a phone, and #1767's 2-hour run on iOS.
 *
 * ## Why the mobile module is a parameter
 *
 * `main.tsx` reaches `@onyourleft/mobile` only through an `import()` behind
 * `isNativeShell`, so a browser downloads no line of Capacitor
 * (`camera/shell-camera.test.ts` §"a browser downloads no line of Capacitor").
 * A static import here would undo that for every visitor. The TYPE is named,
 * which the compiler erases; the functions arrive as the loaded module.
 */

import type * as Mobile from '@onyourleft/mobile';
import type { TransportTraits } from '@onyourleft/sensors';

import { shellKind, type CapacitorGlobal } from '../support/capacitor';
import {
  createRideController,
  type RideController,
  type RideControllerOptions,
} from './controller';
import type { RideKeepAlivePort } from './keep-alive-port';
import { transportSeed, type RememberedSensors } from './remembered-sensors';

/** What the shell's controller needs from `@onyourleft/mobile`, in either shell. */
export type ShellRecordingService = Pick<
  typeof Mobile,
  | 'capacitorRecordingServicePlugin'
  | 'recordingServiceKeepAlive'
  | 'recordingServiceNotificationPermission'
  | 'capacitorRideKeepAlivePlugin'
  | 'rideKeepAlive'
  | 'capacitorRideRestorationPlugin'
  | 'rideRestoration'
>;

/**
 * What the iOS keep-alive needs to hold the ride's sensors for CoreBluetooth
 * state restoration — #1763: the transport's traits, which say whether this
 * platform can bring a ride's links back after the app was ended, and the
 * sensors this phone remembers, which are the ones it reconnects to (#2669).
 */
export interface ShellRestoration {
  readonly traits: Pick<TransportTraits, 'canRestoreConnectionsInBackground'>;
  readonly remembered: RememberedSensors;
}

/** The two options a shell adds to its ride controller, and only a shell. */
export type ShellKeepAlive = Pick<RideControllerOptions, 'keepAlive' | 'notificationPermission'>;

/**
 * The ride controller inside a native shell: `options` plus the shell's
 * keep-alive, {@link shellKeepAlive}. With `undefined` — a native shell that
 * names no known platform — the controller asks nothing, as a browser's does.
 *
 * The keep-alive is spread after `options`, whose type has neither key, so
 * nothing in `options` can replace it.
 *
 * ⚠️ **And the remembered sensors, which are REQUIRED here** — #2669. On
 * `RideControllerOptions` they are optional, because a browser has none, so
 * a `main.tsx` that stopped passing them would be green in `check:wiring` for
 * the reason this module exists. Required, it is a type error. The sensors
 * are reconnected as the controller is built, which is the app opening:
 * `restoreRemembered` asks the transport for nothing when none are kept.
 */
export function createShellRideController(
  keepAlive: ShellKeepAlive | undefined,
  options: Omit<RideControllerOptions, 'keepAlive' | 'notificationPermission' | 'remembered'> & {
    readonly remembered: RememberedSensors;
  },
): ShellRideController {
  const controller = createRideController({ ...options, ...keepAlive });
  return Object.assign(controller, { restored: controller.restoreRemembered() });
}

/**
 * The keep-alive of the shell this is — #524, #1755, #1765.
 *
 * - **Android**: `RecordingService.java`'s `connectedDevice` foreground
 *   service (#524) and the notification permission its notification needs
 *   (#526), both over ONE `RecordingService` plugin, as `MainActivity`
 *   registers one.
 * - **iOS**: `RideKeepAlivePlugin.swift` (#1765), spike S1's V1. There is no
 *   notification to ask about, so no `notificationPermission`, and the iOS
 *   app never says Android's refusal (#3239). And, where the transport's
 *   traits say connections are restored in the background (#1763), the ride's
 *   sensors held for restoration while it is kept alive: {@link holdingSensors}.
 * - **A native shell that names no known platform**: `undefined`. Each plugin
 *   is registered by one shell only, and a call to one the shell lacks fails
 *   inside the bridge (`support/capacitor.ts` §`shellKind`).
 */
export function shellKeepAlive(
  capacitor: CapacitorGlobal | undefined,
  mobile: ShellRecordingService,
  restoration: ShellRestoration,
): ShellKeepAlive | undefined {
  switch (shellKind(capacitor)) {
    case 'android': {
      const recordingService = mobile.capacitorRecordingServicePlugin();
      return {
        keepAlive: mobile.recordingServiceKeepAlive(recordingService),
        notificationPermission: mobile.recordingServiceNotificationPermission(recordingService),
      };
    }
    case 'ios': {
      const keepAlive = mobile.rideKeepAlive(mobile.capacitorRideKeepAlivePlugin());
      // #1763 (and #1762's deferred criterion): the reconnect path reads the
      // trait. A transport that cannot restore its links holds nothing.
      if (!restoration.traits.canRestoreConnectionsInBackground) {
        return { keepAlive };
      }
      const restore = mobile.rideRestoration(mobile.capacitorRideRestorationPlugin());
      return { keepAlive: holdingSensors(keepAlive, restore, restoration.remembered) };
    }
    case undefined:
      return undefined;
  }
}

/**
 * The iOS keep-alive, which also holds the ride's sensors for CoreBluetooth
 * state restoration while the ride is kept alive — #1763. The held sensors are
 * the remembered ones (#2669) as the ride starts, which are the ones the app
 * reconnects to when iOS relaunches it.
 *
 * ⚠️ **The keep-alive is asked first and nothing is awaited before it**
 * (`controller.ts` §`syncKeepAlive`, #531's review). A refused hold is
 * swallowed: it leaves a ride that iOS will not bring back after ending the
 * app, which is a degraded ride and not the "keep the screen on" that
 * `keepAliveFailed` tells the rider, since the screen being on does not stop
 * iOS reclaiming memory.
 *
 * ⚠️ A sensor paired for the first time DURING the ride is not held until the
 * next ride: the list is read as the ride is kept alive, once.
 */
function holdingSensors(
  keepAlive: RideKeepAlivePort,
  restore: Mobile.RideRestoration,
  remembered: RememberedSensors,
): RideKeepAlivePort {
  const sensors = transportSeed(remembered);
  return {
    keepRideAlive: async () => {
      const kept = keepAlive.keepRideAlive();
      // After the keep-alive, and nothing it does can reach the ride: a throw
      // reading the list is caught with a refused hold.
      void Promise.resolve()
        .then(async () => {
          // A ride with no sensors has nothing to hold, and the hold would
          // start a central, which raises the Bluetooth prompt unasked.
          const ids = sensors().map((sensor) => sensor.id);
          if (ids.length > 0) await restore.hold(ids);
        })
        .catch(() => undefined);
      return kept;
    },
    letRideSleep: async () => {
      const slept = keepAlive.letRideSleep();
      void Promise.resolve()
        .then(async () => restore.release())
        .catch(() => undefined);
      return slept;
    },
  };
}

/**
 * The shell's ride controller, and its restore of the remembered sensors as
 * the app opens — #2672, so the steering controller is reconnected after them
 * and inside what they leave of the budget (`shell-steering-controller.ts`).
 * `restoreRemembered` never rejects, so neither does this.
 */
export type ShellRideController = RideController & { readonly restored: Promise<void> };
