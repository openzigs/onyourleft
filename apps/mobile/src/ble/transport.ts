// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The Capacitor BLE transport (#87) — `@onyourleft/sensors`' `SensorTransport`
 * over `@capacitor-community/bluetooth-le`.
 *
 * ⚠️ **#87's seventh acceptance criterion is that #39's interface is satisfied
 * UNCHANGED**: *"a diff of the shared package shows adapter additions only, no
 * interface edits"*. Nothing under `packages/sensors` was touched to make this
 * compile, and `transport.test.ts` pins the claim at compile time — the exported
 * factory is annotated `SensorTransport`, so a widened parameter or a dropped
 * method is a type error here rather than a discovery on a device.
 *
 * That the interface fits is not luck. `packages/sensors/src/transport.ts` chose
 * a **flat, `deviceId`-keyed** shape specifically because it is the shape the
 * native stacks and this plugin have, and Web Bluetooth's object graph is the
 * one that had to be flattened. This file is where that decision is collected
 * on: it keeps no handle map at all, because the plugin already is one.
 *
 * ## What lives here and what deliberately does not
 *
 * No service UUID and no payload arithmetic. Both belong to
 * `@onyourleft/sensors/protocol`, which is platform-free precisely so that this
 * adapter and the browser one share the decoders rather than writing them
 * twice. This file supplies bytes and an instant; the profiles supply meaning.
 *
 * No GATT queue either, and that is a deliberate non-duplication rather than an
 * omission: the plugin wraps every call in an internal `queue()`, which is
 * #86's stated reason for choosing it. ⚠️ **That was read from the plugin's own
 * source rather than assumed**, as #87's revision block asks — but it has NOT
 * been exercised against a device from here (README §4), so #87's fifth
 * criterion, two overlapping writes both completing, is undischarged.
 */

import {
  ANDROID_BLE,
  CORE_BLUETOOTH,
  createDeviceSession,
  deviceId as toDeviceId,
  ForgetUnconfirmedError,
  isSensorError,
  MAX_RECOMMENDED_CONCURRENT_CONNECTIONS,
  SensorError,
  type DeviceId,
  type ConnectionState,
  type DeviceSession,
  type DiscoveryRequest,
  type Listener,
  type MeasurementCapability,
  type MeasurementFor,
  type SensorCapability,
  type SensorDevice,
  type SensorMeasurement,
  type SensorTransport,
  type TransportAvailability,
  type TransportTraits,
  type Unsubscribe,
} from '@onyourleft/sensors';

import type { GattProfile, MeasurementSink } from '@onyourleft/sensors/protocol';

import { seconds, unixSeconds, type Seconds, type UnixSeconds } from '@onyourleft/domain';

import { accessoryKindsFor, type AccessorySheet } from './accessory-setup';
import type { CapacitorBlePort, PluginDevice } from './plugin-port';

/**
 * How long an unanswered `initialize()` may still be handed to a later caller
 * (#322).
 *
 * ⚠️ **This is not a timeout on the call, and reading it as one gets the whole
 * design backwards.** Nothing here rejects and nothing here gives up: the
 * promise is left exactly as it is, and all that expires is this transport's
 * willingness to *share* it. `ensureInitialized` memoises the in-flight
 * initialisation so that two callers racing cost one platform call, and #322
 * found what that memo does when the platform call never settles — the plugin
 * threw inside its own permission callback and resolved nothing, so every
 * subsequent caller, including the rider pressing "Check again", was attached
 * to a promise that could not answer. The screen's re-check became a control
 * that could not work, which is the shape #48's first criterion exists to
 * prevent, arrived at from underneath.
 *
 * **Why it must not reject instead.** A rejection here is classified by
 * `initializationError` and rendered by `availability()`, and there is no
 * member of `TransportAvailability` that means *"no answer"* — the nearest is
 * `unsupported`, which puts a rider on the one screen that offers no retry at
 * all. Rejecting would therefore trade a screen that says nothing for a screen
 * that says something false. The rider-facing half of #322 is
 * `apps/web/src/support`'s deadline, which can say it; this half only has to
 * make sure that what the rider does next reaches the plugin.
 *
 * **Why eight seconds.** It has to be shorter than
 * `apps/web/src/support/shell-support.ts` §`SHELL_ANSWER_TIMEOUT`, because
 * the memo must already be gone by the time that deadline puts a "check again"
 * button in front of a rider — otherwise the first press re-attaches to the
 * same dead promise. Two seconds of margin on a button a human has to find and
 * press is generous. ⚠️ The ordering is asserted in
 * `apps/web/src/support/shell-support.test.ts`: the two constants live in
 * different packages and nothing else would notice them crossing.
 *
 * It is *not* also a bound on how long a first initialisation may take. Sharing
 * stops; the original caller's await does not. A rider who spends thirty
 * seconds on Android's permission dialog still gets their answer.
 */
export const INITIALIZE_ANSWER_WINDOW: Seconds = seconds(8);

/**
 * How long `forget` waits for the plugin before it gives up on it — #716.
 *
 * ⚠️ **The Web Bluetooth adapter's own bound, restated rather than imported.**
 * That adapter holds `BluetoothDevice.forget()` to the GATT queue's bound,
 * `DEFAULT_GATT_OPERATION_TIMEOUT` in `packages/sensors/web-bluetooth`: thirty
 * seconds, "a bound on a hang, not a performance target". This transport must
 * not depend on the browser adapter, so the number is written here and
 * `transport.test.ts` asserts the two are equal — they answer the same hazard,
 * a platform call nothing specifies a timeout for, and a rider on Android
 * should wait no longer than one in a browser.
 */
export const FORGET_DEADLINE: Seconds = seconds(30);

/**
 * How long one service discovery may go unanswered before it counts as failed
 * — #3713.
 *
 * ⚠️ **A bound on a hang, above the plugin's own.** The plugin rejects
 * `discoverServices` itself after five seconds (`BluetoothLe.kt` 8.3.0,
 * `DEFAULT_TIMEOUT`), and that is the answer this transport expects to get.
 * This one is for the call #322 and #716 found: received and never answered,
 * which no plugin timeout covers. Longer than five, so the plugin's answer
 * arrives first whenever it can.
 */
export const DISCOVERY_DEADLINE: Seconds = seconds(10);

/**
 * Run `callback` after `after` seconds, and return a way to cancel it.
 *
 * The shape `createGattQueue` uses in `packages/sensors/web-bluetooth`, and
 * injected for the same reason: a test fires the deadline by hand instead of
 * waiting eight real seconds, so the expiry is a decision rather than a race.
 */
export type Schedule = (callback: () => void, after: Seconds) => () => void;

function defaultSchedule(callback: () => void, after: Seconds): () => void {
  const handle = setTimeout(callback, after * 1000);
  return () => {
    clearTimeout(handle);
  };
}

/**
 * How the transport is built.
 *
 * `profiles` is passed in rather than imported, for the reason #40 gives: a
 * profile that lands inside an adapter arrives without the specification
 * reading that makes it correct, so the adapter knows how to *use* a profile
 * and never which ones exist.
 */
export interface CapacitorTransportOptions {
  readonly plugin: CapacitorBlePort;
  /**
   * Which shell this transport runs in, and so which traits it declares —
   * #1762. **Required, with no default**, because the wrong default is a lie
   * about the rider's ride: Android's traits say connections survive the app
   * being backgrounded, which on iOS is not yet true (@see IOS_TRAITS). A
   * caller that forgot to say is a type error, not an iPhone that claims it.
   */
  readonly platform: CapacitorPlatform;
  readonly profiles: readonly GattProfile[];
  /**
   * The clock, injected.
   *
   * The measurement instant is read **once per notification, by the transport**
   * — see `GattProfile.decode`. A decoder reading its own clock would put a
   * `Date` inside the one directory with no platform surface, and would make
   * this adapter's timing untestable.
   */
  readonly now: () => UnixSeconds;
  /**
   * How long an unanswered `initialize()` stays shared. Defaults to
   * {@link INITIALIZE_ANSWER_WINDOW}; see there for what it does and does not
   * bound.
   */
  readonly initializeAnswerWindow?: Seconds | undefined;
  /** Defaults to `setTimeout`. @see Schedule */
  readonly schedule?: Schedule | undefined;
  /** How long `forget` waits for the plugin. Defaults to {@link FORGET_DEADLINE}. */
  readonly forgetDeadline?: Seconds | undefined;
  /** How long one service discovery may take. Defaults to {@link DISCOVERY_DEADLINE}. */
  readonly discoveryDeadline?: Seconds | undefined;
  /**
   * The sensors this phone remembers from an earlier session — #2669. Read
   * afresh by every `knownDevices`, so a sensor the rider forgot since is not
   * asked about again. Absent, only what `discover` chose this session is known.
   * @see CapacitorRememberedDevice
   */
  readonly remembered?: (() => readonly CapacitorRememberedDevice[]) | undefined;
  /**
   * Apple's accessory sheet — #3604, ADR 0111, in the iOS app only. Where it
   * is available (iOS 18 and later), `discover` opens it rather than the
   * plugin's list, unless the request asks for the list (`chooser: 'list'`,
   * the Devices screen's *Can't find your sensor?*), and `forget` lets go of
   * the accessory. Where it is not (iOS 17, and every iOS since #5031, whose
   * build declares no AccessorySetupKit key: ADR 0120), or absent (Android),
   * nothing changes. @see AccessorySheet
   */
  readonly accessorySheet?: AccessorySheet | undefined;
}

/**
 * One sensor a rider paired in an earlier session, as this transport needs it
 * to reach the sensor again with no chooser — #2669.
 *
 * ⚠️ **The capabilities are the pairing's, not the peripheral's.** `discover`
 * gives a device the capabilities its request named (`adopt`'s `wanted`), and
 * a reconnect must give it the same ones: adopted with none, a heart-rate strap
 * would be handed every profile this program knows, and the first subscribe
 * to a service it does not serve would fail the reconnect. The name is the one
 * it advertised then, because the plugin's Android `getDevices` returns an
 * address and nothing else.
 */
export interface CapacitorRememberedDevice {
  readonly id: string;
  readonly name: string;
  readonly capabilities: readonly SensorCapability[];
}

/**
 * What Android can do that a browser cannot, declared rather than sniffed.
 *
 * All four differ from the Web Bluetooth adapter's, which is the whole reason
 * `TransportTraits` exists: a caller branches on these and never on which
 * platform it believes it is running on.
 */
export const ANDROID_TRAITS: TransportTraits = {
  id: ANDROID_BLE,
  // No `requestDevice()` user-activation rule on Android. A shell may offer
  // "scan when the ride screen opens", which the browser may not.
  requiresUserGestureToDiscover: false,
  // `getDevices(ids)` returns previously-seen peripherals, so a reconnect after
  // an app restart costs no chooser. This is the difference that makes
  // `reconnecting` a state this transport can actually reach.
  canReconnectWithoutUserGesture: true,
  // With the connectedDevice foreground service holding the process up.
  // ⚠️ True *because* `RecordingService` exists AND is started; it would be a
  // lie without either. Until #524 it existed and nothing started it, so this
  // was a lie: `ride/keep-alive-port.ts` is what starts it now, while a ride is
  // active. Validation 0002 A5 and Part C (2026-09-25, Pixel Tablet) saw it
  // run foreground and typed `connectedDevice` for a ten-hour ride — ON USB
  // POWER, where Doze never starts. The battery run is still owed, so this is
  // true on a charging device and not yet shown on a battery.
  canRestoreConnectionsInBackground: true,
  // Three, not the seven Android is reported to manage. The budget is OS-wide
  // and shared with whatever else the rider has paired — earbuds and a watch
  // have already spent part of it, and nothing inside this app can see that.
  maxConcurrentConnections: MAX_RECOMMENDED_CONCURRENT_CONNECTIONS,
};

/** The two native shells this transport runs in — #1762. */
export type CapacitorPlatform = 'android' | 'ios';

/**
 * What the iOS and iPadOS app can do — #1762. The same plugin as Android, over
 * CoreBluetooth, so `packages/sensors` is untouched (#15's first criterion):
 * only the declaration differs.
 */
export const IOS_TRAITS: TransportTraits = {
  // ⚠️ Not `ANDROID_BLE`: the ids this transport issues on iOS are
  // **CBPeripheral UUIDs**, which CoreBluetooth makes up for each phone. The
  // same strap has a different id on a rider's iPad and on their iPhone, and
  // one that came over in a backup names nothing on the new device. The
  // plugin's `getDevices` (`retrievePeripherals(withIdentifiers:)`) answers
  // such an id with nothing, and `knownDevices` then hands out nothing for it,
  // so the rider pairs again through the chooser (`transport.test.ts` §"#1762").
  id: CORE_BLUETOOTH,
  // No user-activation rule in CoreBluetooth: a scan may start on its own.
  requiresUserGestureToDiscover: false,
  // `retrievePeripherals(withIdentifiers:)` hands back a peripheral this
  // device has seen before, and `connect` reaches it with no chooser.
  canReconnectWithoutUserGesture: true,
  // ⚠️ TRUE since #1763, and Android's comment applies word for word: it would
  // be a lie without the thing that makes it true. Spike 0044 measured that
  // links and JavaScript keep running with the screen locked
  // (`bluetooth-central`); for when iOS TERMINATES the app to reclaim memory,
  // the plugin (8.3.0) has no restore identifier and no `willRestoreState`
  // (ADR 0003's amendment of 2026-11-26), so #1763 added our own:
  // `ios/App/App/RideRestorationCentral.swift`, a central with a constant
  // restore identifier, re-created in `AppDelegate`, holding the ride's
  // sensors while the ride is kept alive (`ride/shell-ride-controller.ts`
  // §`holdingSensors`, which reads THIS trait). `src/ios/ride-restoration-
  // source.test.ts` pins the trait to that code path, and #1763's device check
  // is what shows it on an iPad. Never for a rider's force-quit, which iOS
  // does not restore; the Devices screen says so.
  canRestoreConnectionsInBackground: true,
  // Three, as on Android, for Android's reason: the budget is the device's,
  // shared with the rider's earbuds and watch, and CoreBluetooth states no
  // number at all. The steering controller (#1826) and the remembered sensors
  // (#2669) draw on this same figure through `traits` (`main.tsx`).
  maxConcurrentConnections: MAX_RECOMMENDED_CONCURRENT_CONNECTIONS,
};

/** The traits for `platform`. */
function traitsFor(platform: CapacitorPlatform): TransportTraits {
  return platform === 'ios' ? IOS_TRAITS : ANDROID_TRAITS;
}

/** Per-device bookkeeping. The plugin owns the link; this owns what it means. */
interface Link {
  readonly session: DeviceSession;
  /** The plugin's own opaque id, which is not necessarily our `DeviceId`. */
  readonly pluginId: string;
  /**
   * Started notifications, keyed `service|characteristic`.
   *
   * ⚠️ **A SET of sinks, not one teardown and not a count.** One characteristic
   * can serve more than one capability — FTMS Indoor Bike Data carries power,
   * cadence and speed — so two subscriptions legitimately share one started
   * notification, and both defects that follow from getting this wrong were
   * found by mutation rather than by review.
   *
   * With a single teardown, the FIRST unsubscribe stopped the stream for the
   * SECOND subscriber: a screen dropping its speed readout silently killed its
   * own power readout. With a count and a single registered callback, the
   * second subscriber received **nothing at all**, because the callback closed
   * over the first sink and there was nowhere for a second one to go. The set
   * fixes both, and makes an unsubscribe idempotent for free.
   */
  readonly notifying: Map<
    string,
    { readonly stop: () => Promise<void>; readonly sinks: Set<MeasurementSink> }
  >;
}

/**
 * Everything below rejects; nothing throws synchronously.
 *
 * `packages/sensors/src/transport.ts` states the rule and says why it is easy
 * to break: the obvious `connect(id)` looks the device up and throws
 * `device-not-found` before it has created a promise, so a caller written the
 * ordinary way never sees it and the UI shows nothing while the device silently
 * fails to connect. Every method here is `async`, which makes a throw a
 * rejection by construction rather than by discipline.
 */
export function createCapacitorTransport(options: CapacitorTransportOptions): SensorTransport {
  const { plugin, profiles, now, accessorySheet } = options;
  const traits = traitsFor(options.platform);
  const answerWindow = options.initializeAnswerWindow ?? INITIALIZE_ANSWER_WINDOW;
  const schedule = options.schedule ?? defaultSchedule;
  const forgetDeadline = options.forgetDeadline ?? FORGET_DEADLINE;
  const discoveryDeadline = options.discoveryDeadline ?? DISCOVERY_DEADLINE;
  const links = new Map<DeviceId, Link>();
  /** Plugin ids seen this session, so `knownDevices` has something to ask for. */
  const seen = new Set<string>();
  /**
   * Devices `knownDevices` handed out that hold no link yet — #2669. The
   * first id-keyed call for one makes its link ({@link linkFor}), so a
   * remembered sensor counts against the connection budget only once
   * something is done with it, and not merely for having been remembered.
   */
  const known = new Map<DeviceId, { readonly pluginId: string; readonly device: SensorDevice }>();

  /**
   * The in-flight or settled `initialize()`, or `undefined` when it must be
   * asked again. **Once per transport, not once per call** — #230.
   */
  let initializing: Promise<void> | undefined;

  /**
   * Bring the stack up, at most once, before anything that needs it.
   *
   * ⚠️ **#230: this used to exist only inside `availability()`, and nothing in
   * `apps/web` calls `availability()`.** So `discover()` reached
   * `requestDevice()` with the plugin uninitialised on every single pairing
   * attempt, the plugin rejected with `Bluetooth LE not initialized.`, and no
   * device could be paired on Android at all. Four gates were green over it:
   * the scripted double allowed the out-of-order call, `initialize` was on the
   * port and implemented, the build succeeded, and the browser gate never
   * constructs this transport.
   *
   * **The chosen approach is once per transport, memoised on the promise**
   * rather than a flag set afterwards, so two calls racing — a rider pressing
   * Pair twice, or a screen pairing a strap while a trainer is being adopted —
   * share one initialisation instead of running two. The plugin's own
   * `initialize()` is idempotent, but a second one would re-ask the platform
   * and there is no reason to find out how each Android version answers that
   * while a link is up.
   *
   * ⚠️ **A FAILED initialisation is not memoised.** The commonest failure here
   * is a permission the rider has not granted yet; caching the rejection would
   * mean that granting it and pressing Pair again did nothing until the app was
   * restarted, which is the "explanatory screen with a Try again that cannot
   * work" #87 criterion 8 exists to prevent.
   *
   * ⚠️ **Neither is one that never ANSWERS, and until #322 it was.** A rejected
   * initialisation clears the memo above; one that simply never settles left it
   * in place for the life of the transport, so every later caller awaited a
   * promise that could not resolve. On the device that produced #322 the plugin
   * threw inside its own permission callback on an activity restart and
   * resolved nothing, and the effect was not merely a stuck screen: the "check
   * again" button on it re-entered this function and attached to the same dead
   * promise. {@link INITIALIZE_ANSWER_WINDOW} is what stops that, and it says
   * at length why the answer is to stop sharing rather than to reject.
   */
  const ensureInitialized = async (): Promise<void> => {
    initializing ??= plugin.initialize();
    const pending = initializing;
    // ⚠️ Armed per CALLER rather than once per initialisation, which is the
    // cheap way round and the correct one: `schedule` returns a canceller, the
    // `finally` below always runs, and two racing callers arming two timers on
    // one promise both cancel them. Arming it where the promise is created
    // instead would need its own bookkeeping to avoid leaking a timer when the
    // initialisation settles normally — which is every initialisation but one.
    const stopSharing = schedule(() => {
      if (initializing === pending) {
        // Not `initializing = undefined` unconditionally: a later caller may
        // already have replaced it after a rejection, and clearing a *fresh*
        // initialisation would cost a second platform call and, on Android, a
        // second permission prompt.
        initializing = undefined;
      }
    }, answerWindow);
    try {
      await pending;
    } catch (error) {
      if (initializing === pending) {
        initializing = undefined;
      }
      // Mapped HERE rather than at each call site, so the permission reading
      // `availability()` has always done cannot be lost by a second caller
      // forgetting it — #230's third criterion.
      throw initializationError(error);
    } finally {
      stopSharing();
    }
  };

  const linkFor = (id: DeviceId): Link => {
    const link = links.get(id) ?? linkKnown(id);
    if (link === undefined) {
      throw new SensorError('device-not-found', 'this transport did not issue that device id', {
        deviceId: id,
      });
    }
    return link;
  };

  /** A device {@link known} has handed out, given its link on first use. */
  const linkKnown = (id: DeviceId): Link | undefined => {
    const found = known.get(id);
    if (found === undefined) {
      return undefined;
    }
    known.delete(id);
    const link: Link = {
      session: createDeviceSession(found.device),
      pluginId: found.pluginId,
      notifying: new Map(),
    };
    links.set(id, link);
    return link;
  };

  const profileFor = (capability: MeasurementCapability, device: SensorDevice): GattProfile => {
    for (const profile of profiles) {
      if (profile.capabilities.includes(capability) && device.capabilities.has(capability)) {
        return profile;
      }
    }
    throw new SensorError('capability-unsupported', `this device does not report ${capability}`, {
      deviceId: device.identity.id,
    });
  };

  /**
   * Turn a plugin device into ours, with the capabilities its services imply.
   *
   * ⚠️ Narrowed on the link by each profile's `describe` characteristic, in
   * `connect`. The profile's list is what the *service* can carry; the Feature
   * read is what *this* device says it can, and #134 is the issue that
   * established the difference — with only per-frame flags to go on, "this
   * trainer has no cadence" and "cadence dropped out" are the same observation.
   */
  const adopt = (found: PluginDevice, wanted: readonly SensorCapability[]): SensorDevice => {
    const id = toDeviceId(found.deviceId);
    const capabilities = new Set<SensorCapability>();
    for (const profile of profiles) {
      for (const capability of profile.capabilities) {
        if (wanted.length === 0 || wanted.includes(capability)) {
          capabilities.add(capability);
        }
      }
      for (const control of profile.controls ?? []) {
        if (wanted.length === 0 || wanted.includes(control)) {
          capabilities.add(control);
        }
      }
    }
    return {
      identity: { transport: traits.id, id },
      ...(found.name === undefined ? {} : { name: found.name }),
      capabilities,
      undeclared: new Set<SensorCapability>(),
    };
  };

  const servicesFor = (capabilities: readonly SensorCapability[]): string[] => {
    const services = new Set<string>();
    for (const profile of profiles) {
      const carries =
        capabilities.length === 0 ||
        capabilities.some(
          (wanted) =>
            (profile.capabilities as readonly SensorCapability[]).includes(wanted) ||
            (profile.controls ?? []).includes(wanted as never),
        );
      if (carries) {
        services.add(profile.service);
      }
    }
    return [...services];
  };

  /**
   * A device a chooser answered with — the plugin's list or, since #3604,
   * Apple's sheet — adopted and given its link.
   */
  const remember = (found: PluginDevice, wanted: readonly SensorCapability[]): SensorDevice => {
    const device = adopt(found, wanted);
    seen.add(found.deviceId);
    // Chosen again: the link made below replaces what `knownDevices` held.
    known.delete(device.identity.id);
    // ⚠️ Only a device this transport does not already hold (#659's
    // review). Chosen again while it is connected — the ride controller's
    // "already paired" path — an overwrite put a fresh `disconnected`
    // session over the live one and orphaned every observer of the old,
    // so the link said *disconnected* while its notifications ran on.
    if (!links.has(device.identity.id)) {
      links.set(device.identity.id, {
        session: createDeviceSession(device),
        pluginId: found.deviceId,
        notifying: new Map(),
      });
    }
    return device;
  };

  /**
   * The services Apple's sheet lists for a request — #3604. A request that
   * names a control (the trainer's `trainer-control`) is for the kind that
   * can be controlled, so the sheet lists trainers alone; the plugin's list
   * shows everything that reports the measurements too, and it is still
   * there behind *Can't find your sensor?* for a trainer that serves no
   * FTMS. Any other request lists what {@link servicesFor} filters on.
   */
  const sheetServicesFor = (capabilities: readonly SensorCapability[]): string[] => {
    const controlling = profiles
      .filter((profile) =>
        (profile.controls ?? []).some((control) =>
          (capabilities as readonly string[]).includes(control),
        ),
      )
      .map((profile) => profile.service);
    return controlling.length > 0 ? [...new Set(controlling)] : servicesFor(capabilities);
  };

  /**
   * Whether this `discover` opens Apple's sheet, and for which kinds — #3604.
   * `undefined` for the plugin's list: no sheet, the sheet not available on
   * this iOS, the rider asked for the list, or no kind the sheet can show.
   */
  const sheetKindsFor = async (request: DiscoveryRequest) => {
    if (accessorySheet === undefined || request.chooser === 'list') {
      return undefined;
    }
    const kinds = accessoryKindsFor(sheetServicesFor(request.capabilities));
    return kinds.length > 0 && (await accessorySheet.available()) ? kinds : undefined;
  };

  return {
    traits,

    async availability(): Promise<TransportAvailability> {
      try {
        // ⚠️ This is the call that prompts on Android, so a denial surfaces
        // here — and, since #230, on the pairing path too, which is the one a
        // rider actually reaches. Asking `isEnabled()` first would report
        // `adapter-unavailable` for a rider who had simply not been asked yet,
        // which is the wrong screen and the wrong advice.
        await ensureInitialized();
      } catch (error) {
        // One classifier, two renderings. `ensureInitialized` has already
        // decided what the failure was; this only says which screen it means.
        return { kind: isSensorError(error, 'not-permitted') ? 'not-permitted' : 'unsupported' };
      }
      try {
        if (await plugin.isEnabled()) {
          return { kind: 'available' };
        }
      } catch {
        return { kind: 'adapter-unavailable' };
      }
      // ⚠️ #3604: where the sheet is available CoreBluetooth reads off until the
      // first accessory is set up through Apple's sheet (spike 0045 §2.3),
      // so "off" with none set up is not the radio, and the sheet is the
      // way to the first one. With one set up, off is off.
      if (accessorySheet !== undefined && (await accessorySheet.available())) {
        if ((await accessorySheet.count()) === 0) {
          return { kind: 'available' };
        }
      }
      return { kind: 'adapter-unavailable' };
    },

    async discover(request: DiscoveryRequest): Promise<SensorDevice> {
      // ⚠️ Its own `try`, and before the chooser. An initialisation failure is
      // not a chooser outcome, and folding the two together is how a rider who
      // had denied a permission was told they had cancelled a dialog that never
      // opened.
      await ensureInitialized();

      const sheetKinds = await sheetKindsFor(request);
      if (sheetKinds !== undefined && accessorySheet !== undefined) {
        // #3604: Apple's sheet. Its refusals are already `SensorError`s.
        const chosen = await accessorySheet.choose(sheetKinds);
        // ⚠️ The hand-off: the plugin connects only to a peripheral it has
        // been given, and a sheet's accessory never passed through its scan.
        // `getDevices` is `retrievePeripherals(withIdentifiers:)`, the call
        // Apple's own sample makes with the identifier (spike 0045 §2.2). An
        // answer of nothing is left to `connect`, whose *"Device not found"*
        // is what a sensor held by another device says (#3605). A rejection
        // goes through `discoveryError` like the list's, so the controller
        // meets a `SensorError` and never a raw bridge error.
        try {
          await plugin.getDevices([chosen.deviceId]);
        } catch (error) {
          throw discoveryError(error);
        }
        return remember(chosen, request.capabilities);
      }

      const services = servicesFor(request.capabilities);
      let found: PluginDevice;
      try {
        found = await plugin.requestDevice({
          services,
          // Every service this program knows, not only the ones filtered on: a
          // trainer chosen for power is unusable for control if FTMS was not in
          // this list, and the failure comes with no error at connect time.
          optionalServices: servicesFor([]),
          ...(request.namePrefix === undefined ? {} : { namePrefix: request.namePrefix }),
        });
      } catch (error) {
        throw discoveryError(error);
      }
      return remember(found, request.capabilities);
    },

    async knownDevices(): Promise<readonly SensorDevice[]> {
      const remembered = new Map(
        (options.remembered?.() ?? []).map((one) => [one.id, one] as const),
      );
      const asking = [...new Set([...seen, ...remembered.keys()])];
      if (asking.length === 0) {
        // Nothing to ask the plugin, so nothing to initialise for. The stack is
        // brought up by the call that needs it and not by one that does not.
        return [];
      }
      // ⚠️ #2669: the guard the note here used to decline. While `seen` was
      // filled by `discover` alone, which initialises first, this line was
      // unreachable. Seeded from `remembered`, this is the FIRST plugin call
      // of a session — the app opening and reconnecting with no chooser — and
      // without it `getDevices` meets an uninitialised plugin, which is #230.
      await ensureInitialized();
      const found = await plugin.getDevices(asking);
      return found.map((one) => {
        const id = toDeviceId(one.deviceId);
        const held = links.get(id)?.session.device ?? known.get(id)?.device;
        if (held !== undefined) {
          // One object per device: a second adoption would give a caller a
          // capability set the link does not narrow.
          return held;
        }
        const memory = remembered.get(one.deviceId);
        const device = adopt(
          one.name === undefined && memory !== undefined && memory.name !== ''
            ? { ...one, name: memory.name }
            : one,
          memory?.capabilities ?? [],
        );
        known.set(id, { pluginId: one.deviceId, device });
        return device;
      });
    },

    async connect(id: DeviceId): Promise<void> {
      const link = linkFor(id);
      if (link.session.state === 'connected') {
        return;
      }
      if (links.size > traits.maxConcurrentConnections) {
        throw new SensorError(
          'connection-budget-exceeded',
          `this transport holds at most ${String(traits.maxConcurrentConnections)} devices`,
          { deviceId: id },
        );
      }

      link.session.transitionTo('connecting');

      // ⚠️ The Android disconnect-before-connect workaround, and it is HERE on
      // purpose. `packages/sensors/src/transport.ts` says an interface that
      // exposed it — as a flag, a documented calling order or a
      // `forceDisconnect` option — would have failed, because every other
      // transport would then carry a parameter describing one vendor's firmware
      // bug. The plugin documents that `connect()` fails on some Android
      // devices for a peripheral that was connected before; a disconnect for a
      // device that is not connected is a no-op, so this costs nothing on the
      // first connect and is not conditional on a guess about the firmware.
      try {
        await plugin.disconnect(link.pluginId);
      } catch {
        // Expected for a device that was never connected. Swallowed rather than
        // logged: it is the ordinary path, not an anomaly.
      }

      try {
        await plugin.connect(link.pluginId, () => {
          void teardown(link, 'disconnected');
        });
      } catch (error) {
        link.session.transitionTo('disconnected');
        throw connectError(error, id);
      }

      // ⚠️ #3713: BEFORE the first read. @see resolveServices
      if (options.platform === 'android') {
        await resolveServices(link, id);
      }
      await narrowCapabilities(link);
      link.session.transitionTo('connected');
    },

    async disconnect(id: DeviceId): Promise<void> {
      const link = linkFor(id);
      if (link.session.state === 'disconnected') {
        return;
      }
      await teardown(link, 'disconnected');
      await plugin.disconnect(link.pluginId);
    },

    /**
     * #659. The plugin holds no permission this program could give back —
     * there is no `forget` on `BleClient`, and on Android this program never
     * bonds — so forgetting is dropping the link and the record. After it,
     * `linkFor` answers `device-not-found`, and `discover` is the way back.
     *
     * ⚠️ The record goes FIRST, for Web Bluetooth's reason: a notification or
     * a disconnect callback the plugin delivers after this must find no link
     * to drive. ⚠️ `seen` lets the plugin id go too, since #2669: it used to
     * keep it, because asking the plugin about a peripheral is not reaching
     * it — but `knownDevices` now hands out devices `connect` will reach, so
     * a forgotten id kept there would come back with no chooser.
     *
     * ⚠️ Bounded (#716), by {@link FORGET_DEADLINE}: a plugin that never
     * answers the stop or the disconnect used to keep this pending for the
     * session, and the caller with it — which is what refuses a re-pairing
     * while a forget is in progress. At the bound the record is already gone,
     * so the device is forgotten here; the rejection says the plugin has not
     * confirmed its half, and its call is left to finish on its own.
     *
     * ⚠️ Every rejection is a {@link ForgetUnconfirmedError} holding `link`
     * (#718's review) — a refused disconnect as well as a timed-out one — so
     * the ride controller can say "may still be connected" here and "your
     * browser still lists it" only where that is true.
     */
    async forget(id: DeviceId): Promise<void> {
      // #2669: and out of what `knownDevices` answers, which is what keeps a
      // forgotten id from coming back through `linkFor`.
      const unlinked = known.get(id);
      known.delete(id);
      const link = links.get(id);
      const pluginId = link?.pluginId ?? unlinked?.pluginId;
      seen.delete(pluginId ?? '');
      // #3604: and Apple's accessory, on iOS 18 and later, once the link is
      // let go: an accessory the app still holds is one the sheet no longer
      // offers, so the rider could not choose it again there. Never rejects.
      const letGoOfAccessory = (): void => {
        if (pluginId !== undefined && accessorySheet !== undefined) {
          void accessorySheet.release(pluginId);
        }
      };
      if (link === undefined) {
        letGoOfAccessory();
        return;
      }
      links.delete(id);
      if (link.session.state === 'disconnected') {
        letGoOfAccessory();
        return;
      }
      const letGo = (async () => {
        await teardown(link, 'disconnected');
        await plugin.disconnect(link.pluginId);
      })();
      letGo.then(letGoOfAccessory, letGoOfAccessory);
      // ⚠️ What went unconfirmed here is the LINK, never a grant — #718's
      // review. The rejection says so (`holding: 'link'`), because the Web
      // Bluetooth adapter's is about a permission, and a rider told to "remove
      // it in this site's settings" inside the shell has no site settings.
      await new Promise<void>((resolve, reject) => {
        const cancel = schedule(() => {
          reject(
            new ForgetUnconfirmedError(
              'forget-timed-out',
              'the device did not confirm the forget in time',
              {
                deviceId: id,
                holding: 'link',
                // When it lands it disconnects `pluginId` — the id a NEW
                // pairing of this device is using by then (`toDeviceId` is
                // minted from it). A caller handing out trainer control waits.
                stillRunning: letGo.then(
                  () => undefined,
                  () => undefined,
                ),
              },
            ),
          );
        }, forgetDeadline);
        letGo.then(
          () => {
            cancel();
            resolve();
          },
          (error: unknown) => {
            cancel();
            reject(
              new ForgetUnconfirmedError('forget-refused', 'the device did not let go', {
                deviceId: id,
                holding: 'link',
                cause: error,
              }),
            );
          },
        );
      });
    },

    connectionState(id: DeviceId) {
      return linkFor(id).session.state;
    },

    observeConnectionState(id: DeviceId, listener: Listener<ConnectionState>): Unsubscribe {
      return linkFor(id).session.onStateChange(listener);
    },

    async subscribe<Capability extends MeasurementCapability>(
      id: DeviceId,
      capability: Capability,
      listener: Listener<MeasurementFor<Capability>>,
    ): Promise<Unsubscribe> {
      const link = linkFor(id);
      if (link.session.state !== 'connected') {
        throw new SensorError('not-connected', 'a device must be connected to report', {
          deviceId: id,
        });
      }
      const profile = profileFor(capability, link.session.device);

      // One sink per characteristic per link, built once and reused. #40's
      // fifth criterion is that notification handling allocates nothing per
      // notification, and the sink is where that is won or lost.
      // ⚠️ The one cast in this file. `buildSink` gates on
      // `measurement.capability === capability` before it calls, so what
      // arrives IS a `MeasurementFor<Capability>`; TypeScript cannot narrow a
      // generic against a runtime comparison, and the alternative is four
      // duplicate `subscribe` bodies.
      const sink = buildSink(link, capability, (measurement) => {
        listener(measurement as MeasurementFor<Capability>);
      });
      const key = `${profile.service}|${profile.characteristic}`;

      let started = link.notifying.get(key);
      if (started === undefined) {
        const sinks = new Set<MeasurementSink>();
        await plugin.startNotifications(
          link.pluginId,
          profile.service,
          profile.characteristic,
          (value) => {
            // The instant is read ONCE per notification, before any decoding,
            // so every measurement fanned out of one composite frame carries
            // the same `at` — which `MeasurementEnvelope` requires.
            const at = now();
            for (const one of sinks) {
              try {
                profile.decode(value, one, at);
              } catch {
                // A hostile or malformed payload is expected. The notification
                // is unreadable; the link is not broken. SECURITY.md treats
                // sensor data as untrusted input and this is the whole of the
                // response — and it is per sink, so one subscriber's decoder
                // throwing does not rob the others of the same frame.
              }
            }
          },
        );
        started = {
          stop: async () => {
            await plugin.stopNotifications(link.pluginId, profile.service, profile.characteristic);
          },
          sinks,
        };
        link.notifying.set(key, started);
      }
      started.sinks.add(sink);
      const entry = started;

      return () => {
        // Synchronous, because a caller unsubscribing during teardown has
        // nothing useful to do with a promise. The GATT stop is fired and not
        // awaited for the same reason.
        //
        // Removing this subscriber's own sink is idempotent, so a caller that
        // unsubscribes twice — a React effect cleanup running after a manual
        // stop is the ordinary way — needs no guard here and cannot take a
        // sibling's subscription down with it.
        entry.sinks.delete(sink);
        if (entry.sinks.size > 0 || link.notifying.get(key) !== entry) {
          return;
        }
        link.notifying.delete(key);
        void entry.stop().catch(() => undefined);
      };
    },
  };

  /**
   * Wait until Android has listed what the device serves — #3713.
   *
   * ⚠️ **The plugin's `connect` does not wait for it.** On the tablet a link
   * the stack brought back by itself resolved `connect` with *"Already
   * connected."* while discovery was still running, the Feature read went out
   * 4 ms after `discoverServices()` and met an empty table, and pairing failed
   * as *"Characteristic not found."* four times running
   * (`plugin-port.ts` §`discoverServices` has the plugin source). So the
   * discovery is asked for here and awaited, each attempt bounded by
   * {@link DISCOVERY_DEADLINE}.
   *
   * One silent retry: a first discovery that fails on a cached handle commonly
   * succeeds on the second, which clears the cache first. After that the rider
   * is told, and the link is let go — a trainer takes one controller at a
   * time, and a link this program cannot use would keep it from every other.
   * ⚠️ Disconnected while the session still says `connecting`, so the
   * plugin's disconnect callback (`teardown`) moves it on as it does for any
   * drop, and the transition below is then a same-state no-op.
   *
   * Nothing here writes to a trainer: discovery reads the phone's own table.
   */
  async function resolveServices(link: Link, id: DeviceId): Promise<void> {
    try {
      await discoverServicesWithRetry(plugin, link.pluginId, schedule, discoveryDeadline);
    } catch (cause) {
      await plugin.disconnect(link.pluginId).catch(() => undefined);
      link.session.transitionTo('disconnected');
      throw new SensorError(
        'services-unresolved',
        'the device connected, and its services could not be listed',
        { deviceId: id, cause },
      );
    }
  }

  /**
   * Ask each profile's `describe` characteristic what THIS device can report.
   *
   * ⚠️ A failed read keeps the profile's full list rather than emptying it. A
   * device that serves Measurement and not Feature is out of spec and common,
   * and refusing it every capability would be worse than trusting the profile —
   * the rule `GattProfile.describe` states, applied here.
   */
  async function narrowCapabilities(link: Link): Promise<void> {
    const device = link.session.device;
    for (const profile of profiles) {
      const describe = profile.describe;
      if (describe === undefined) {
        continue;
      }
      if (!profile.capabilities.some((one) => device.capabilities.has(one))) {
        continue;
      }
      let declared: readonly MeasurementCapability[];
      try {
        declared = describe.declared(
          await plugin.read(link.pluginId, profile.service, describe.characteristic),
        );
      } catch {
        continue;
      }
      for (const capability of profile.capabilities) {
        if (!declared.includes(capability)) {
          (device.capabilities as Set<SensorCapability>).delete(capability);
        }
      }
    }
  }

  /**
   * ⚠️ The state moves FIRST, before the GATT notification stops are awaited.
   *
   * A device that has dropped out of range is disconnected now, not once a
   * stack has finished acknowledging some unsubscribes it can no longer
   * deliver. Doing it the other way round leaves a window -- one microtask per
   * started characteristic -- in which `connectionState` says `connected` for a
   * link that is gone and `buildSink`'s gate still lets a queued notification
   * through. Found by the "delivers nothing after the device drops out of
   * range" case, which failed on exactly that window.
   */
  async function teardown(link: Link, next: 'disconnected'): Promise<void> {
    link.session.transitionTo(next);
    const started = [...link.notifying.values()];
    link.notifying.clear();
    for (const entry of started) {
      await entry.stop().catch(() => undefined);
    }
  }

  function buildSink(
    link: Link,
    capability: MeasurementCapability,
    listener: (measurement: SensorMeasurement) => void,
  ): MeasurementSink {
    // A frame can carry more than the capability that was subscribed to --
    // Indoor Bike Data carries power, cadence and speed at once. Only what was
    // asked for is delivered; the rest is dropped rather than raised, because a
    // device sending a field nobody asked for is not an error.
    const deliver = (measurement: SensorMeasurement): void => {
      if (measurement.capability !== capability || link.session.state !== 'connected') {
        return;
      }
      listener(measurement);
    };

    // Four constructors rather than one generic one. The envelope names its
    // value after the capability -- `power`, `cadence`, `heartRate`, `speed` --
    // so this is where the mapping lives, and writing it out is what lets every
    // measurement below be built with no cast at all.
    const device = link.session.device.identity;
    return {
      power: (value) => {
        deliver({ capability: 'power', device, at: now(), power: value });
      },
      cadence: (value) => {
        deliver({ capability: 'cadence', device, at: now(), cadence: value });
      },
      'heart-rate': (value) => {
        deliver({ capability: 'heart-rate', device, at: now(), heartRate: value });
      },
      speed: (value) => {
        deliver({ capability: 'speed', device, at: now(), speed: value });
      },
    };
  }
}

/**
 * Whether the plugin refused because permission was denied.
 *
 * ⚠️ Read from the message, because the plugin's Android bridge rejects with a
 * plain `Error` and no code. That is a weak test and it is written as one: an
 * unrecognised failure falls through to `unsupported`, which is the outcome
 * that offers no retry, rather than to `not-permitted`, which offers a settings
 * screen for a problem a settings screen may not fix. Guessing in the direction
 * of the more useful screen would be guessing in the direction of the more
 * confident lie.
 */
function deniedByPermission(error: unknown): boolean {
  if (isSensorError(error)) {
    return error.code === 'not-permitted';
  }
  const message = error instanceof Error ? error.message.toLowerCase() : '';
  return message.includes('permission') || message.includes('denied');
}

/**
 * Why `initialize()` failed, in this program's vocabulary.
 *
 * Two outcomes, and the split is `deniedByPermission`'s — the same predicate
 * `availability()` has always used, called from one place so that the pairing
 * path and the availability path cannot drift apart. `not-permitted` is the
 * recoverable one and is what `permissionNotice` turns into an explanatory
 * screen with a settings button; `transport-unsupported` is the one that offers
 * no retry, and it is the conservative default for the same reason
 * `deniedByPermission` documents.
 *
 * ⚠️ The messages are **ours**. `SensorError`'s own rule is that a platform
 * message never reaches an athlete — a BLE error can name a device address or a
 * neighbour's advertised device name — so the plugin's text stays on `cause`,
 * where a bug report can reach it and a screen cannot.
 */
function initializationError(error: unknown): SensorError {
  if (isSensorError(error)) {
    return error;
  }
  return deniedByPermission(error)
    ? new SensorError('not-permitted', 'Bluetooth permission has not been granted', {
        cause: error,
      })
    : new SensorError('transport-unsupported', 'Bluetooth could not be started on this device', {
        cause: error,
      });
}

/**
 * Why `requestDevice()` failed.
 *
 * ⚠️ **#230: this used to be one line that called everything
 * `no-device-selected`.** A rider whose permission was denied, or whose stack
 * was never initialised, was told *"no device was chosen"* — that they had
 * declined a chooser which never appeared. The comment above that line was
 * right about cancellation and the code implemented something else.
 *
 * | Plugin rejection | Meaning | Code |
 * |---|---|---|
 * | `requestDevice cancelled.` | the rider dismissed the chooser | `no-device-selected` |
 * | `No device found.` | the scan ended with nothing | `no-device-selected` |
 * | anything naming a permission or a denial | not asked, or refused | `not-permitted` |
 * | anything else | reported as itself, retryable | `adapter-unavailable` |
 *
 * ⚠️ **Matched on the message, because the plugin's Android bridge rejects with
 * a plain `Error` and no code** — the same weak test, and the same admission,
 * as `deniedByPermission` above. The strings are the plugin's own
 * (`DeviceScanner.kt`'s cancel handlers, `BluetoothLe.kt`'s empty-scan branch).
 * What matters is the DIRECTION of the default: an unrecognised failure is now
 * a fault the rider can retry rather than an accusation that they pressed
 * cancel. If the plugin ever reworded its cancellation, the cost is a cancel
 * reported as a retryable fault — annoying, and the opposite of the failure
 * that hid a broken product for a whole release.
 */
function discoveryError(error: unknown): SensorError {
  if (isSensorError(error)) {
    return error;
  }
  const message = error instanceof Error ? error.message.toLowerCase() : '';
  if (message.includes('cancel') || message.includes('no device found')) {
    return new SensorError('no-device-selected', 'no device was chosen', { cause: error });
  }
  if (deniedByPermission(error)) {
    return new SensorError('not-permitted', 'Bluetooth permission has not been granted', {
      cause: error,
    });
  }
  return new SensorError('adapter-unavailable', 'the device chooser could not be opened', {
    cause: error,
  });
}

/**
 * What the plugin says when it cannot reach a device it was given the id of —
 * #3605, matched on the message for `deniedByPermission`'s reason: the bridge
 * rejects with a plain `Error` and no code.
 *
 * | Plugin rejection | Where |
 * |---|---|
 * | `Connection timeout` / `Connection timeout.` | both platforms' own connect timer (`Device.swift`, `Device.kt`) |
 * | `Device not found. Call 'requestDevice', …` / `Device not found.` | iOS, for an id CoreBluetooth did not retrieve; Android's lookup |
 * | anything naming `busy` | a stack refusing a link it is already making for someone else |
 *
 * Spike #3602 saw the first two on an iPad while the trainer was held by an
 * Android tablet. Narrow on purpose: an unmatched failure stays
 * `adapter-unavailable`, whose sentence already names another app as a likely
 * cause, so a miss here costs the rider nothing they had before.
 */
const UNREACHABLE = /\b(?:connection timeout|device not found|busy)\b/i;

/**
 * Why `connect()` failed, in this program's vocabulary — #3605.
 *
 * ⚠️ The messages are **ours** and name no device: the plugin's text, which on
 * Android can carry the address, stays on `cause` (`SensorError`'s rule).
 */
function connectError(error: unknown, id: DeviceId): SensorError {
  if (isSensorError(error)) {
    return error;
  }
  const message = error instanceof Error ? error.message : '';
  return UNREACHABLE.test(message)
    ? new SensorError('device-unreachable', 'the device could not be reached', {
        deviceId: id,
        cause: error,
      })
    : new SensorError('adapter-unavailable', 'the link could not be established', {
        deviceId: id,
        cause: error,
      });
}

/** The clock the shell uses. Separate so a test never has to stub a global. */
export function systemClock(): UnixSeconds {
  return unixSeconds(Math.floor(Date.now() / 1000));
}

/**
 * Ask the plugin to list what `pluginId` serves and wait for it — #3713: two
 * attempts, each bounded by `deadline`, the second silent. Resolves once one
 * answers; rejects with the last attempt's cause once both have failed or gone
 * unanswered. Each caller turns that rejection into its own error and lets the
 * link go: {@link createCapacitorTransport}'s connect, and the shell's
 * OpenBikeControl client (`open-bike-control-client.ts`, #3740).
 *
 * Nothing here writes to a device: discovery reads the phone's own table.
 */
export async function discoverServicesWithRetry(
  plugin: CapacitorBlePort,
  pluginId: string,
  schedule: Schedule,
  deadline: Seconds,
): Promise<void> {
  let cause: unknown;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      await bounded(plugin.discoverServices(pluginId), schedule, deadline);
      return;
    } catch (error) {
      cause = error;
    }
  }
  throw cause instanceof Error ? cause : new Error(String(cause));
}

/** `call`, or a rejection once `after` has passed with no answer. */
function bounded(call: Promise<void>, schedule: Schedule, after: Seconds): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const cancel = schedule(() => {
      reject(new Error('no answer in time'));
    }, after);
    call.then(
      () => {
        cancel();
        resolve();
      },
      (error: unknown) => {
        cancel();
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}
