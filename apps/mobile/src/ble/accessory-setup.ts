// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **Apple's accessory sheet, as the transport's preferred chooser on iOS 18
 * and later** — #3604, ADR 0111.
 *
 * ⚠️ **Switched off since #5031 (ADR 0120).** `Info.plist` declares none of the
 * AccessorySetupKit keys, so the Swift answers that the sheet is not available
 * on every iOS, and the transport opens the plugin's list. On iPadOS 27 the
 * sheet did not find a trainer that the list finds, and why is not known. What
 * follows is what this does in a build that declares the keys; ADR 0120 says
 * what is measured on real devices before one does.
 *
 * On iOS and iPadOS 18 and later such a build pairs a sensor through
 * AccessorySetupKit's system sheet (`ios/App/App/AccessorySetupPlugin.swift`),
 * and the plugin (`@capacitor-community/bluetooth-le`) still does every GATT
 * call: the sheet hands over a CoreBluetooth identifier, which becomes the
 * plugin's `deviceId` (spike 0045 §2.2, *"Use this identifier to establish a
 * connection"*). On iOS 17 the Swift answers that the sheet is not available,
 * and the transport opens the plugin's list exactly as before. The list stays
 * on 18 and later too, behind *Can't find your sensor?* (`DiscoveryRequest`
 * `chooser: 'list'`).
 *
 * ⚠️ **The foreground rule** (#3604's third point). Apple refuses a sheet
 * asked for while the app is in the background with `ASErrorDomain` 550
 * (*"Picker restricted due to application in background"*), and the spike saw
 * it twice. So no sheet is opened while the page is not visible. The Swift
 * refuses one too while the app is not active, so the rule holds even if this
 * module is bypassed. A refusal holds nothing over: the rider's next press
 * asks again (see `choose`).
 *
 * Every refusal is a {@link SensorError}, so the Devices screen's words
 * (`apps/web/src/ride/pairing-words.ts`) apply unchanged: a cancelled sheet is
 * `no-device-selected` (*"No device was chosen…"*), and a refused one
 * `user-gesture-required` (*"…Press it again."*), which is what a rider who
 * comes back to the app and presses again should do.
 */

import { registerPlugin } from '@capacitor/core';

import { SensorError } from '@onyourleft/sensors';
import {
  CYCLING_POWER_SERVICE,
  CYCLING_SPEED_CADENCE_SERVICE,
  FITNESS_MACHINE_SERVICE,
  HEART_RATE_SERVICE,
} from '@onyourleft/sensors/protocol';

import type { PluginDevice } from './plugin-port';

/**
 * The kinds of sensor the sheet can list, as the Swift names them. One per
 * service that `Info.plist`'s `NSAccessorySetupBluetoothServices` must hold when
 * the sheet is on; a service the plist does not declare crashes the app when a descriptor names it (spike
 * 0045 §2.2), which is why this list is closed.
 */
export type AccessoryKind =
  'fitness-machine' | 'heart-rate' | 'cycling-power' | 'cycling-speed-cadence';

/** Which kind each service is. A service not here is never put to the sheet. */
const KIND_FOR_SERVICE: ReadonlyMap<string, AccessoryKind> = new Map([
  [FITNESS_MACHINE_SERVICE, 'fitness-machine'],
  [HEART_RATE_SERVICE, 'heart-rate'],
  [CYCLING_POWER_SERVICE, 'cycling-power'],
  [CYCLING_SPEED_CADENCE_SERVICE, 'cycling-speed-cadence'],
]);

/** The kinds the sheet lists for these services, in order, each once. */
export function accessoryKindsFor(services: readonly string[]): AccessoryKind[] {
  const kinds = new Set<AccessoryKind>();
  for (const service of services) {
    const kind = KIND_FOR_SERVICE.get(service.toLowerCase());
    if (kind !== undefined) {
      kinds.add(kind);
    }
  }
  return [...kinds];
}

/** An accessory as the Swift describes it: its CoreBluetooth identifier and its name. */
export interface AccessoryDescription {
  readonly id: string;
  readonly name?: string | undefined;
}

/** The four methods `AccessorySetupPlugin.swift` declares. */
export interface AccessorySetupPlugin {
  /**
   * Activate the session. `available` is `false` on iOS 17, in a build that
   * declares no AccessorySetupKit keys, and where iOS invalidated the session
   * (the simulator does).
   */
  activate(): Promise<{ available: boolean }>;
  /**
   * Show Apple's sheet for these kinds. Answers once it is dismissed, with the
   * accessory the rider set up, or none. Rejects with `code` `restricted`
   * (550, or the app not active), `busy` (a sheet is already up) or another.
   */
  showPicker(options: { kinds: AccessoryKind[] }): Promise<{ accessory?: AccessoryDescription }>;
  /** The accessories this app has set up. */
  accessories(): Promise<{ accessories: AccessoryDescription[] }>;
  /** Let go of one, by its CoreBluetooth identifier. An unknown id is not an error. */
  remove(options: { id: string }): Promise<void>;
}

/**
 * The real plugin, registered under the `jsName` the Swift declares, by
 * `OnYourLeftBridgeViewController.capacitorDidLoad`. Constructed rather than a
 * constant, so importing this module has no side effect on the web build.
 */
export function capacitorAccessorySetupPlugin(): AccessorySetupPlugin {
  return registerPlugin<AccessorySetupPlugin>('AccessorySetup');
}

/** The page, for the foreground rule: `document` in the app. */
export interface ForegroundPage {
  readonly visibilityState: string;
}

/**
 * How long `activate` may take before the sheet is taken as not available and
 * the plugin's list is used. iOS 17 answers at once; on 18 the answer waits
 * for the session's `activated` event. A bridge that never answers must not
 * leave the rider with no way to pair, so a late answer is not waited for.
 */
export const ACCESSORY_ACTIVATE_DEADLINE_MILLISECONDS = 3_000;

/** What the transport asks of the sheet. */
export interface AccessorySheet {
  /** Whether this device pairs through Apple's sheet. Asked once, then remembered. */
  available(): Promise<boolean>;
  /** Show the sheet for these kinds and answer with the device the rider set up. */
  choose(kinds: readonly AccessoryKind[]): Promise<PluginDevice>;
  /** How many accessories this app has set up; 0 where the sheet is not available. */
  count(): Promise<number>;
  /** Let go of an accessory, where there is one. Never rejects. */
  release(id: string): Promise<void>;
}

/** The sheet over the plugin, under the foreground rule. */
export function createAccessorySheet(
  plugin: AccessorySetupPlugin,
  page: ForegroundPage,
  deadlineMilliseconds = ACCESSORY_ACTIVATE_DEADLINE_MILLISECONDS,
): AccessorySheet {
  let answer: Promise<boolean> | undefined;
  /** A sheet is up. */
  let open = false;

  const available = async (): Promise<boolean> => {
    answer ??= (async () => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const deadline = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          reject(new Error('the accessory session did not answer'));
        }, deadlineMilliseconds);
      });
      try {
        const reply = await Promise.race([plugin.activate(), deadline]);
        return reply.available === true;
      } catch {
        return false;
      } finally {
        clearTimeout(timer);
      }
    })();
    return answer;
  };

  return {
    available,

    async choose(kinds): Promise<PluginDevice> {
      if (page.visibilityState !== 'visible') {
        throw new SensorError(
          'user-gesture-required',
          'the accessory sheet opens only while the app is in the foreground',
        );
      }
      if (open) {
        throw new SensorError('user-gesture-required', 'the accessory sheet is already open');
      }
      open = true;
      let reply: { accessory?: AccessoryDescription };
      try {
        reply = await plugin.showPicker({ kinds: [...kinds] });
      } catch (error) {
        const code = (error as { code?: unknown } | null)?.code;
        // ⚠️ A refusal is not remembered. The Swift answers `restricted`
        // for 550 and also whenever `applicationState` is not `.active`,
        // which includes `.inactive`: Control Center, a banner, a system
        // alert. WKWebView fires no `visibilitychange` for those, so a latch
        // cleared only by one stuck until the rider backgrounded the app and
        // came back. Each `choose` is a rider's press, and the words this
        // refusal shows say *"Press it again"*, so the next press asks again;
        // the Swift re-checks the app's state on every ask, so a press while
        // still inactive is refused again and no sheet opens behind the app.
        // Not a timer nor `focus`/`pageshow`: a timer makes the same press
        // work or not by how quickly it came, and neither event is promised
        // for those overlays in WKWebView. `open` still refuses a second sheet
        // while one is up.
        if (code === 'restricted') {
          throw new SensorError(
            'user-gesture-required',
            'the accessory sheet was refused while the app was in the background',
            { cause: error },
          );
        }
        if (code === 'busy') {
          throw new SensorError('user-gesture-required', 'the accessory sheet is already open', {
            cause: error,
          });
        }
        // ⚠️ Ours, not the platform's: its text can name a device.
        throw new SensorError('no-device-selected', 'the accessory sheet set nothing up', {
          cause: error,
        });
      } finally {
        open = false;
      }
      const accessory = reply.accessory;
      if (accessory === undefined || typeof accessory.id !== 'string' || accessory.id === '') {
        throw new SensorError(
          'no-device-selected',
          'the accessory sheet closed with nothing set up',
        );
      }
      return typeof accessory.name === 'string' && accessory.name !== ''
        ? { deviceId: accessory.id, name: accessory.name }
        : { deviceId: accessory.id };
    },

    async count(): Promise<number> {
      if (!(await available())) {
        return 0;
      }
      try {
        const reply = await plugin.accessories();
        return Array.isArray(reply.accessories) ? reply.accessories.length : 0;
      } catch {
        return 0;
      }
    },

    async release(id): Promise<void> {
      if (!(await available())) {
        return;
      }
      try {
        await plugin.remove({ id });
      } catch {
        // Already gone, or iOS declined: the record is gone either way, and
        // the rider can remove it in Settings, under Accessories.
      }
    },
  };
}
