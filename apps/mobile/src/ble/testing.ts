// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A scripted `CapacitorBlePort`, so the transport can be tested without a phone.
 *
 * The same posture as `@onyourleft/sensors/web-bluetooth/testing`: the plugin's
 * behaviour is data, so a test says what the stack does and then asserts what
 * the adapter did about it. **It records the ORDER of every call**, which is
 * not decoration — #87's Android workaround is entirely a claim about order (a
 * `disconnect` before every `connect`), and a double that only recorded which
 * calls happened could not tell a working workaround from an absent one.
 *
 * ⚠️ **And until #230 it recorded the order without ENFORCING the one ordering
 * rule the plugin actually has.** `initialize()` brings the Android adapter up,
 * and every other plugin method rejects with `Bluetooth LE not initialized.`
 * until it has — the plugin's own `assertBluetoothAdapter` guards all thirteen
 * of them. This double allowed `requestDevice` first, so the whole suite was
 * green against a build that could not pair with anything on a real device: the
 * bug was reported by installing the APK and pressing the button, not by any
 * gate here. A fixture that is more permissive than the thing it stands in for
 * is not a convenience; it is the false pass.
 *
 * So every method below except `initialize` refuses until the stack is up. A
 * test that needs a bare port for something further down the stack — a control
 * point write, say — calls `await port.initialize()` first, which is what the
 * transport does for it in production.
 */

import type {
  AccessoryDescription,
  AccessoryKind,
  AccessorySetupPlugin,
  ForegroundPage,
} from './accessory-setup';
import type {
  CapacitorBlePort,
  PluginDevice,
  PluginDeviceRequest,
  PluginService,
} from './plugin-port';

/** What the scripted stack should do. Every field has a working default. */
export interface ScriptedStack {
  /** Rejects `initialize()` with this. A permission denial is the usual one. */
  readonly initializeRejectsWith?: unknown;
  /**
   * `initialize()` is received and **never answered** — neither resolved nor
   * rejected (#322).
   *
   * ⚠️ **This is not a slow stack and it is not a rejection**, and the double
   * would be useless for #322 if it could only do those two. What was measured
   * on a Pixel Tablet is a plugin that received the bridge call — both outbound
   * logcat lines are there, with the callback id — and then threw inside its own
   * permission callback, so `PluginCall.resolve()` was never reached. Nothing
   * comes back, ever. `initializeRejectsWith` cannot stand in for that: a
   * rejection is an answer, and every caller in this transport has an error path
   * for one. A hang has no path at all, which is the defect.
   *
   * The call is still **recorded** before it is dropped, so a test can assert
   * that a retry reached the plugin rather than a memo.
   */
  readonly initializeNeverAnswers?: boolean;
  readonly enabled?: boolean;
  readonly isEnabledRejectsWith?: unknown;
  /** `isEnabled()` is received and never answered. @see initializeNeverAnswers */
  readonly isEnabledNeverAnswers?: boolean;
  /** What the chooser returns, or a rejection for a cancel. */
  readonly chooses?: PluginDevice;
  readonly chooserRejectsWith?: unknown;
  readonly connectRejectsWith?: unknown;
  /** Characteristic reads, keyed `service|characteristic`. */
  readonly reads?: Readonly<Record<string, DataView>>;
  /**
   * What `getServices()` answers — the services and characteristics the link
   * resolved (#370).
   *
   * Absent means an **empty** table rather than a rejection, which is the
   * ordinary state of a device nothing has asked about. `servicesRejectWith`
   * is the other one, and both matter: `readCapacitorResolvedUuids` turns
   * either into the empty list, and a double that could only do one of them
   * would leave the branch that catches untested.
   */
  readonly services?: readonly PluginService[];
  readonly servicesRejectWith?: unknown;
  /**
   * Plugin calls that are received and never answered (#1825), by method
   * name: `requestDevice`, `connect`, `getServices`, `startNotifications`,
   * `write`, `requestConnectionPriority`, `disconnect` or (#3713)
   * `discoverServices`. The call is recorded first, as `initializeNeverAnswers`
   * records its own.
   */
  readonly neverAnswers?: ReadonlySet<string>;
  /**
   * `connect` answers only once this settles (#1825): a link that comes up
   * after the caller has stopped waiting for it.
   */
  readonly connectWaitsFor?: Promise<void>;
  /** #1825: `requestConnectionPriority` rejects with this. */
  readonly connectionPriorityRejectsWith?: unknown;
  /**
   * The ids `getDevices` can find, where absent means every id asked — #1762.
   * iOS's `retrievePeripherals(withIdentifiers:)` answers only peripherals
   * THIS device has seen, so a CBPeripheral UUID remembered on another phone
   * (or carried over in a backup) comes back as nothing, with no error.
   */
  readonly retrievable?: ReadonlySet<string>;
  /** #3604: `getDevices` rejects with this, as a bridge that fails the hand-off. */
  readonly getDevicesRejectsWith?: unknown;
  /** #1435: what `readRssi` answers, in dBm — or rejects with. */
  readonly rssi?: number;
  readonly rssiRejectsWith?: unknown;
  /**
   * #3713: the service discovery Android starts when the link comes up
   * finishes only once this settles. Until then the table is EMPTY, and
   * `read`, `startNotifications`, `write` and `writeWithoutResponse` reject
   * with {@link CHARACTERISTIC_NOT_FOUND_MESSAGE} — while `connect` has
   * already resolved, which is what the plugin's *"Already connected."* does on
   * the tablet. Absent, the table is there the moment `connect` resolves.
   * #3740: `getServices` answers that empty table too, as `BluetoothLe.kt`'s
   * does — it reads `gatt.services` and lists whatever is there.
   */
  readonly discoveryWaitsFor?: Promise<void>;
  /**
   * #3713: how many `discoverServices` calls reject with `Service discovery
   * failed.` before one succeeds. `neverAnswers` with `discoverServices` is
   * the call that is received and never answered.
   */
  readonly discoveryFailures?: number;
}

export interface ScriptedPort extends CapacitorBlePort {
  /** Every call this port received, in order, as `method` or `method:argument`. */
  readonly calls: readonly string[];
  /** The last `requestDevice` argument, for asserting what the chooser filtered on. */
  readonly lastRequest: PluginDeviceRequest | undefined;
  /** Push a notification onto a started subscription. Throws if none started. */
  notify(service: string, characteristic: string, value: DataView): void;
  /** Fire the plugin's disconnect callback, as a device going out of range does. */
  dropLink(): void;
  /** Every characteristic write, in order — used to assert what reached the trainer. */
  readonly writes: readonly ScriptedWrite[];
}

/** One recorded write. @see ScriptedPort.writes */
export interface ScriptedWrite {
  readonly service: string;
  readonly characteristic: string;
  readonly value: DataView;
}

const DEFAULT_DEVICE: PluginDevice = { deviceId: 'AA:BB:CC:DD:EE:FF', name: 'Scripted Trainer' };

/**
 * What the plugin says when it is asked to do anything before `initialize()`.
 *
 * ⚠️ **Byte-for-byte the plugin's own string**, read from
 * `@capacitor-community/bluetooth-le` 8.3.0 — `assertBluetoothAdapter` in
 * `android/.../BluetoothLe.kt` and the matching guard in
 * `ios/Sources/BluetoothLe/Plugin.swift`. It is the line that appeared in
 * logcat on the device in #230, and it is exported so a test can pin it rather
 * than paraphrase it.
 */
export const NOT_INITIALIZED_MESSAGE = 'Bluetooth LE not initialized.';

/**
 * What the plugin says for a characteristic its service table does not hold —
 * #3713. Byte-for-byte `Device.kt`'s (8.3.0) `read`, `write` and
 * `setNotifications`, and the message the rider read on the tablet.
 */
export const CHARACTERISTIC_NOT_FOUND_MESSAGE = 'Characteristic not found.';

export function scriptedPort(stack: ScriptedStack = {}): ScriptedPort {
  const calls: string[] = [];
  const writes: ScriptedWrite[] = [];
  const listeners = new Map<string, (value: DataView) => void>();
  let onDisconnect: ((deviceId: string) => void) | undefined;
  let lastRequest: PluginDeviceRequest | undefined;
  /** Whether `initialize()` has RESOLVED. A rejected one leaves this false. */
  let started = false;
  /** #3713: whether the service table is filled. @see ScriptedStack.discoveryWaitsFor */
  let discovered = stack.discoveryWaitsFor === undefined;
  void stack.discoveryWaitsFor?.then(() => {
    discovered = true;
  });
  let discoveryFailures = stack.discoveryFailures ?? 0;

  const reject = async (value: unknown): Promise<never> => {
    // `Promise.reject` rather than `throw`, so this double cannot accidentally
    // make an adapter's synchronous throw look like a rejection.
    return Promise.reject(value instanceof Error ? value : new Error(String(value)));
  };

  /**
   * The plugin's ordering rule, as a rejection.
   *
   * ⚠️ The call is recorded **before** this refuses it, deliberately: the real
   * plugin receives the call and answers it, so a test asserting the order of
   * what was attempted sees the attempt. A double that swallowed the call
   * entirely would make an out-of-order adapter look like one that did nothing.
   */
  const notInitialized = (): Promise<never> => reject(new Error(NOT_INITIALIZED_MESSAGE));

  /**
   * A call the plugin received and will never answer (#322).
   *
   * ⚠️ A promise with no settle path at all, rather than one resolved after a
   * long delay. A delay is a race a test can lose on a slow machine and it
   * leaves a timer behind in the runner; this leaves the caller exactly where
   * the device left it, and the only thing that can move the caller on is the
   * bound under test.
   */
  const never = (): Promise<never> => new Promise<never>(() => undefined);
  /** Whether `method` is scripted never to answer (#1825). */
  const silent = (method: string): boolean => stack.neverAnswers?.has(method) === true;
  /** #3713: a call that needs the service table, made before it is filled. */
  const notFound = (): Promise<never> => reject(new Error(CHARACTERISTIC_NOT_FOUND_MESSAGE));

  return {
    get calls() {
      return calls;
    },
    get lastRequest() {
      return lastRequest;
    },

    async initialize() {
      calls.push('initialize');
      if (stack.initializeNeverAnswers === true) {
        return never();
      }
      if (stack.initializeRejectsWith !== undefined) {
        return reject(stack.initializeRejectsWith);
      }
      started = true;
    },

    /** #1436. Recorded, and answered before `initialize()` as the plugin does. */
    openAppSettings() {
      calls.push('openAppSettings');
      return Promise.resolve();
    },

    openBluetoothSettings() {
      calls.push('openBluetoothSettings');
      return Promise.resolve();
    },

    async isEnabled() {
      calls.push('isEnabled');
      if (!started) {
        return notInitialized();
      }
      if (stack.isEnabledNeverAnswers === true) {
        return never();
      }
      if (stack.isEnabledRejectsWith !== undefined) {
        return reject(stack.isEnabledRejectsWith);
      }
      return stack.enabled ?? true;
    },

    async requestDevice(request) {
      calls.push('requestDevice');
      lastRequest = request;
      if (!started) {
        // The exact failure #230 was reported for. Before this line the suite
        // was green against a product that could not open a chooser at all.
        return notInitialized();
      }
      if (silent('requestDevice')) {
        return never();
      }
      if (stack.chooserRejectsWith !== undefined) {
        return reject(stack.chooserRejectsWith);
      }
      return stack.chooses ?? DEFAULT_DEVICE;
    },

    // Not `async`, deliberately: these have nothing to await, and an `async`
    // method with no `await` is what `@typescript-eslint/require-await` exists
    // to catch. Returning the promise explicitly keeps the port's contract --
    // every call resolves rather than throwing -- without the empty ceremony.
    // ⚠️ An address and NO name, since #2669, because that is what the plugin's
    // Android `getDevices` answers (`BluetoothLe.kt` 8.3.0 puts `deviceId` and
    // nothing else on each). The double used to name every id after the
    // chooser's device, which let a reconnect that lost the rider's name for a
    // sensor pass here and read "Unnamed sensor" on the phone.
    getDevices(ids) {
      calls.push(`getDevices:${ids.join(',')}`);
      if (!started) {
        return notInitialized();
      }
      if (stack.getDevicesRejectsWith !== undefined) {
        return reject(stack.getDevicesRejectsWith);
      }
      const found = ids.filter((id) => stack.retrievable?.has(id) ?? true);
      return Promise.resolve(found.map((id) => ({ deviceId: id })));
    },

    async connect(deviceId, disconnected) {
      calls.push(`connect:${deviceId}`);
      if (!started) {
        return notInitialized();
      }
      if (silent('connect')) {
        // The link may still come up later; the double keeps the callback so
        // a test can drop it.
        onDisconnect = disconnected;
        return never();
      }
      if (stack.connectRejectsWith !== undefined) {
        return reject(stack.connectRejectsWith);
      }
      onDisconnect = disconnected;
      if (stack.connectWaitsFor !== undefined) {
        await stack.connectWaitsFor;
      }
    },

    disconnect(deviceId) {
      calls.push(`disconnect:${deviceId}`);
      if (!started) {
        return notInitialized();
      }
      if (silent('disconnect')) {
        return never();
      }
      return Promise.resolve();
    },

    async discoverServices(deviceId) {
      calls.push(`discoverServices:${deviceId}`);
      if (!started) {
        return notInitialized();
      }
      if (silent('discoverServices')) {
        return never();
      }
      if (discoveryFailures > 0) {
        discoveryFailures -= 1;
        return reject(new Error('Service discovery failed.'));
      }
      if (stack.discoveryWaitsFor !== undefined) {
        await stack.discoveryWaitsFor;
      }
      discovered = true;
    },

    async getServices(deviceId) {
      calls.push(`getServices:${deviceId}`);
      if (!started) {
        return notInitialized();
      }
      if (silent('getServices')) {
        return never();
      }
      if (stack.servicesRejectWith !== undefined) {
        return reject(stack.servicesRejectWith);
      }
      // #3740: the table discovery has not filled yet. @see discoveryWaitsFor
      if (!discovered) {
        return [];
      }
      return stack.services ?? [];
    },

    async readRssi(deviceId) {
      calls.push(`readRssi:${deviceId}`);
      if (!started) {
        return notInitialized();
      }
      if (stack.rssiRejectsWith !== undefined) {
        return reject(stack.rssiRejectsWith);
      }
      return stack.rssi ?? -60;
    },

    async requestConnectionPriority(deviceId, priority) {
      calls.push(`requestConnectionPriority:${deviceId}:${priority}`);
      if (!started) {
        return notInitialized();
      }
      if (silent('requestConnectionPriority')) {
        return never();
      }
      if (stack.connectionPriorityRejectsWith !== undefined) {
        return reject(stack.connectionPriorityRejectsWith);
      }
    },

    async read(_deviceId, service, characteristic) {
      calls.push(`read:${service}|${characteristic}`);
      if (!started) {
        return notInitialized();
      }
      if (!discovered) {
        return notFound();
      }
      const value = stack.reads?.[`${service}|${characteristic}`];
      if (value === undefined) {
        return reject(new Error('characteristic not readable'));
      }
      return value;
    },

    startNotifications(_deviceId, service, characteristic, onValue) {
      calls.push(`startNotifications:${service}|${characteristic}`);
      if (!started) {
        return notInitialized();
      }
      if (!discovered) {
        return notFound();
      }
      listeners.set(`${service}|${characteristic}`, onValue);
      if (silent('startNotifications')) {
        return never();
      }
      return Promise.resolve();
    },

    stopNotifications(_deviceId, service, characteristic) {
      calls.push(`stopNotifications:${service}|${characteristic}`);
      if (!started) {
        return notInitialized();
      }
      // ⚠️ The listener is removed AFTER a microtask, not synchronously, and
      // that is the double modelling the real thing rather than being awkward.
      // A GATT stop is a write the stack acknowledges later, so a notification
      // already in flight is delivered after the stop was requested and before
      // it took effect. A double that deleted the listener on the same tick
      // closed that window, and the transport's own "is this link still
      // connected" guard could not be tested at all -- it survived being
      // deleted with every case still green.
      return Promise.resolve().then(() => {
        listeners.delete(`${service}|${characteristic}`);
      });
    },

    write(_deviceId, service, characteristic, value) {
      calls.push(`write:${service}|${characteristic}`);
      if (!started) {
        return notInitialized();
      }
      if (!discovered) {
        return notFound();
      }
      writes.push({ service, characteristic, value });
      if (silent('write')) {
        return never();
      }
      return Promise.resolve();
    },

    /**
     * ⚠️ Recorded and never expected. `plugin-port.ts` records why this method
     * exists on the port at all; the double implements it so that a test can
     * assert it was **not** called, which is the assertion that makes swapping
     * the acknowledged write for it a red test rather than a silent change.
     */
    writeWithoutResponse(_deviceId, service, characteristic, value) {
      calls.push(`writeWithoutResponse:${service}|${characteristic}`);
      if (!started) {
        return notInitialized();
      }
      if (!discovered) {
        return notFound();
      }
      writes.push({ service, characteristic, value });
      return Promise.resolve();
    },

    notify(service, characteristic, value) {
      const listener = listeners.get(`${service}|${characteristic}`);
      if (listener === undefined) {
        throw new Error(`nothing is subscribed to ${service}|${characteristic}`);
      }
      listener(value);
    },

    dropLink() {
      onDisconnect?.(DEFAULT_DEVICE.deviceId);
    },

    get writes() {
      return writes;
    },
  };
}

/** The scripted device the port hands back when a test says nothing else. */
export const SCRIPTED_DEVICE = DEFAULT_DEVICE;

// #3604: Apple's accessory sheet, scripted, beside the plugin it hands over to.

/** What the scripted Swift does. */
export interface ScriptedSheet {
  /** `activate`'s answer; `never` for one that does not come. */
  readonly available?: boolean | 'never';
  /** What the sheet sets up, in turn, one per `showPicker`. Absent: dismissed with none. */
  readonly sets?: readonly (AccessoryDescription | undefined)[];
  /** `showPicker` rejects with this `code`. */
  readonly rejectsWith?: string;
  readonly accessories?: readonly AccessoryDescription[];
}

export interface ScriptedAccessoryPlugin extends AccessorySetupPlugin {
  readonly calls: string[];
  readonly kinds: AccessoryKind[][];
}

export function scriptedSheetPlugin(script: ScriptedSheet = {}): ScriptedAccessoryPlugin {
  const calls: string[] = [];
  const kinds: AccessoryKind[][] = [];
  const sets = [...(script.sets ?? [])];
  return {
    calls,
    kinds,
    activate() {
      calls.push('activate');
      if (script.available === 'never') {
        return new Promise(() => undefined);
      }
      return Promise.resolve({ available: script.available ?? true });
    },
    showPicker(options) {
      calls.push('showPicker');
      kinds.push(options.kinds);
      if (script.rejectsWith !== undefined) {
        return Promise.reject(Object.assign(new Error('refused'), { code: script.rejectsWith }));
      }
      const accessory = sets.shift();
      return Promise.resolve(accessory === undefined ? {} : { accessory });
    },
    accessories() {
      calls.push('accessories');
      return Promise.resolve({ accessories: [...(script.accessories ?? [])] });
    },
    remove(options) {
      calls.push(`remove:${options.id}`);
      return Promise.resolve();
    },
  };
}

/** A page whose visibility a test moves, as `document`'s does. */
export function scriptedPage(state: 'visible' | 'hidden' = 'visible') {
  const listeners: (() => void)[] = [];
  const page = {
    visibilityState: state as string,
    addEventListener(_type: 'visibilitychange', listener: () => void) {
      listeners.push(listener);
    },
    become(next: 'visible' | 'hidden') {
      page.visibilityState = next;
      for (const listener of listeners) listener();
    },
  };
  return page satisfies ForegroundPage;
}
