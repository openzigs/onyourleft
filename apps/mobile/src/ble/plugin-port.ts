// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The narrow seam over `@capacitor-community/bluetooth-le` (#87).
 *
 * `BleClient` is a module-level singleton with about thirty methods. This is
 * the nine the transport actually uses, as an interface, for the reason
 * `packages/sensors/web-bluetooth` keeps a scripted stack: a transport that
 * reaches a singleton directly can only be tested on a device, and #87's
 * seventh criterion — that #39's interface is satisfied **unchanged** — is a
 * claim about types and behaviour that a test should be able to make without
 * one.
 *
 * ⚠️ **The shapes here are the plugin's, not ours.** `deviceId` is the plugin's
 * opaque string (a MAC address on Android, a CoreBluetooth UUID on iOS), the
 * UUIDs are lowercase 128-bit strings, and a notification hands back a
 * `DataView` over a buffer the plugin owns. Translating any of that into this
 * program's vocabulary is `transport.ts`'s job and happens in exactly one
 * place, so `@onyourleft/sensors`' types never meet the plugin's.
 *
 * ⚠️ **`initialize()` is where a permission denial surfaces on Android**, not
 * `requestDevice()`. The plugin asks for the runtime permissions during
 * initialisation, so a rider who denies them gets a rejection here.
 *
 * ⚠️ **It is also a hard precondition for every other method on this port**, and
 * that used to be written down nowhere: the plugin's own `assertBluetoothAdapter`
 * rejects each of them with `Bluetooth LE not initialized.` until the stack is
 * up. This paragraph used to end *"which is why `availability()` calls it rather
 * than assuming it has run"* — and `availability()` was the ONLY caller while
 * nothing in `apps/web` called `availability()`, so on a device every pairing
 * attempt reached `requestDevice()` with the stack down and no sensor could be
 * paired at all (#230). `transport.ts`'s `ensureInitialized` is where it is
 * called from now: once per transport, on every path that reaches the plugin.
 *
 * ⚠️ **And it can be received and never answered, which is neither of the two
 * outcomes above** ([#322](https://github.com/openzigs/onyourleft/issues/322)).
 * Measured on a Pixel Tablet on 2026-09-16: on an activity **restart after the
 * device had slept**, the plugin ran `checkPermission` → `runInitialization`
 * with its held `PluginCall` **null**, threw an NPE inside its own callback,
 * and therefore never resolved. logcat carried the two outbound bridge lines
 * for the callback id and nothing else. Permissions were granted, the radio was
 * on, there was no pending dialog and there were no JS exceptions — so nothing
 * on this side can tell that case from a slow one by inspection.
 *
 * The plugin defect is upstream and is not fixed here. What is fixed here is
 * that this program stops depending on an answer: `transport.ts`
 * §`INITIALIZE_ANSWER_WINDOW` stops sharing an unanswered initialisation so a
 * retry reaches the plugin, and `apps/web/src/support` §`SHELL_ANSWER_TIMEOUT`
 * is what the rider is told in the meantime. A cold start was measured to
 * resolve; backgrounding, returning and reloading the page were measured **not**
 * to reproduce it.
 */

/** A device as the plugin describes it. */
export interface PluginDevice {
  readonly deviceId: string;
  readonly name?: string | undefined;
}

/** What `requestDevice` is told to look for. */
export interface PluginDeviceRequest {
  /** Services the chooser filters on. Empty means "show everything". */
  readonly services: readonly string[];
  /**
   * Services the connection is permitted to use once made.
   *
   * Separate from `services` for the same reason Web Bluetooth separates them:
   * a device is chosen by what it advertises and used by what it serves, and
   * those are not the same list. A service missing here is unreachable after
   * the link comes up, with no error at connect time.
   */
  readonly optionalServices: readonly string[];
  readonly namePrefix?: string | undefined;
}

/** One service the link resolved, and the characteristics inside it. */
export interface PluginService {
  readonly uuid: string;
  readonly characteristics: readonly { readonly uuid: string }[];
}

/**
 * The plugin calls this adapter makes: twelve, since #1825 a thirteenth,
 * {@link CapacitorBlePort.requestConnectionPriority}, and since #3713 a
 * fourteenth, {@link CapacitorBlePort.discoverServices}.
 *
 * Every one returns a promise, including the ones the plugin documents as
 * fire-and-forget, because `SensorTransport`'s contract is that nothing throws
 * synchronously and a mixed port would make that impossible to honour here.
 */
export interface CapacitorBlePort {
  /** Ask for the runtime permissions and bring the stack up. */
  initialize(): Promise<void>;

  /**
   * Whether the adapter is switched on. Distinct from being permitted.
   *
   * ⚠️ **This carried an `@unwired` note until the Devices screen was wired,
   * and it is gone because the defect it named is fixed** — a reviewer who
   * remembers it is reading the old file. `availability()` is still its only
   * caller, but `availability()` is no longer called by nothing:
   * `apps/web/src/support/shell-support.ts` is the Devices screen's read, so
   * the answer a rider on Android sees now comes from this method rather than
   * from the WebView's `navigator.bluetooth`. Part of that chain is now the
   * #278 gate's business: the screen is wired through
   * `apps/web/src/support/shell-support-port.ts`, inside the watched set, so a
   * screen that stops reading it is a red `WIRE003`. ⚠️ **Only part.** The
   * gate cannot see `main.tsx` declining to build the port in the first place —
   * measured, both ways round, and recorded at that port's declaration.
   */
  isEnabled(): Promise<boolean>;

  /**
   * Open this app's page in Android's Settings — #1436: the way back after a
   * permanent denial, where Android no longer shows its own dialog and only
   * that page can grant Nearby devices again.
   *
   * ⚠️ **Not guarded by initialisation**, unlike every other call here: the
   * plugin starts an Intent and touches no Bluetooth (`BluetoothLe.kt`
   * §`openAppSettings`), which is the point — it is offered exactly when the
   * stack could not be brought up.
   */
  openAppSettings(): Promise<void>;

  /** Open Android's Bluetooth settings — #1436. Not guarded, as above. */
  openBluetoothSettings(): Promise<void>;

  /**
   * Show the system chooser.
   *
   * Rejects when the rider cancels, which the transport translates into
   * `no-device-selected` rather than a fault.
   */
  requestDevice(request: PluginDeviceRequest): Promise<PluginDevice>;

  /**
   * Devices this stack can reach again without another chooser.
   *
   * The plugin's `getDevices(ids)` takes the ids to look up, so the caller has
   * to have kept them. That is the adapter's business, not this seam's.
   *
   * Since #2669 the Android shell keeps them — `transport.ts` §`knownDevices`
   * asks with the ids of the sensors the rider paired before, so the app
   * reconnects to them with no chooser. A browser still cannot
   * (docs/agents/web-bluetooth.md §8). ⚠️ On Android the answer carries the
   * address and no name, which is why the remembered name travels beside it.
   */
  getDevices(ids: readonly string[]): Promise<readonly PluginDevice[]>;

  connect(deviceId: string, onDisconnect: (deviceId: string) => void): Promise<void>;

  /**
   * Discover the device's services again, and answer once the table is filled
   * — #3713.
   *
   * ⚠️ **On Android, `connect` resolving does NOT mean the table is there.**
   * Read from `@capacitor-community/bluetooth-le` 8.3.0, `Device.kt`:
   * `connect` answers *"Already connected."* as soon as `connectionState` is
   * `STATE_CONNECTED`, and `onConnectionStateChange` sets that BEFORE it calls
   * `discoverServices()`. So a link the stack brought back by itself (a cached
   * GATT handle, as the tablet's logcat in #3713 shows) resolves `connect`
   * while discovery is still running, and the first read meets an empty table:
   * `Characteristic not found.`. This call resolves only from
   * `onServicesDiscovered`, after it has cleared the stack's cached table
   * (`refreshDeviceCache`); the plugin bounds it at five seconds.
   *
   * On iOS `connect` already resolves only after every characteristic is
   * discovered (`Device.swift`), so `transport.ts` asks this on Android only,
   * and so does `open-bike-control-client.ts` (#3740).
   */
  discoverServices(deviceId: string): Promise<void>;

  /**
   * Everything the link resolved: services, and the characteristics in each.
   *
   * ⚠️ **Added by [#370](https://github.com/openzigs/onyourleft/issues/370),
   * and it is the ONE call on this port that reads nothing and writes
   * nothing.** It exists so that a rider whose trainer serves only its
   * manufacturer's control point is told *"this trainer records fine but
   * cannot be controlled"* rather than *"no controllable trainer"* — the
   * distinction `packages/sensors/protocol`'s `chooseTrainerControl` has always
   * been able to make and had nothing to feed it.
   *
   * The plugin's `getServices` reads a table the Android stack already
   * discovered on connect, so this is not a round trip to the device.
   *
   * ⚠️ **The shapes are the plugin's**, like everything else on this port: the
   * UUIDs come back as lowercase 128-bit strings and are turned into this
   * program's vocabulary in exactly one place. The plugin's own
   * `BleCharacteristic` carries properties and descriptors too; only the UUID
   * is named here, because a control point this program will not write to has
   * no properties anybody needs to read.
   */
  getServices(deviceId: string): Promise<readonly PluginService[]>;

  /**
   * How strongly the connected device is heard, in dBm — #1435's signal
   * strength on the Devices screen.
   *
   * ⚠️ **Sends nothing to the device.** Android's
   * `BluetoothGatt.readRemoteRssi()` asks the phone's OWN controller what it
   * measured on the link (HCI Read RSSI); no attribute is read or written on
   * the trainer, which is why it may be asked of one at all (CLAUDE.md §6).
   * ⚠️ It does take a place in the plugin's one queue, which is why
   * `apps/web/src/ride/signal-strength.ts` asks only while nothing is driving
   * a trainer.
   */
  readRssi(deviceId: string): Promise<number>;

  /**
   * Ask Android for a connection interval on this link — #1825, for an
   * OpenBikeControl controller, whose presses should not wait on a slow
   * interval.
   *
   * Read from `@capacitor-community/bluetooth-le` 8.3.0 itself:
   * `BleClient.requestConnectionPriority(deviceId, ConnectionPriority)`,
   * documented "Only available on **Android**", and on Android
   * `BluetoothLe.kt` §`requestConnectionPriority` calls
   * `BluetoothGatt.requestConnectionPriority` and rejects with
   * `requestConnectionPriority failed.` when the stack declines. A request,
   * not a guarantee: the controller's firmware and the OS still settle the
   * interval, so a caller treats a refusal as harmless.
   *
   * ⚠️ Sends nothing to the device's attributes: it is a link-layer parameter
   * request, and it may be asked of a controller only. Nothing here asks it of
   * a trainer. Its caller is `open-bike-control-client.ts`, which
   * `apps/web/src/main.tsx` builds for the Devices screen (#1826).
   */
  requestConnectionPriority(
    deviceId: string,
    priority: 'balanced' | 'high' | 'low-power',
  ): Promise<void>;

  disconnect(deviceId: string): Promise<void>;

  /** One characteristic read. Used for the profiles' `describe` characteristic. */
  read(deviceId: string, service: string, characteristic: string): Promise<DataView>;

  startNotifications(
    deviceId: string,
    service: string,
    characteristic: string,
    onValue: (value: DataView) => void,
  ): Promise<void>;

  stopNotifications(deviceId: string, service: string, characteristic: string): Promise<void>;

  /**
   * One **acknowledged** characteristic write — the plugin's `write`.
   *
   * ⚠️ This is the one that drives a trainer's control point, and the
   * acknowledgement is the whole point.
   * `packages/sensors/protocol`'s `FitnessMachineChannel.writeControlPoint`
   * states the rule for every platform: *"an implementation must use an
   * acknowledged write — `writeValueWithResponse()` on Web Bluetooth, `write`
   * rather than `writeWithoutResponse` on a native stack"*, because an
   * unacknowledged write *"compiles, satisfies every test in this file, and
   * reintroduces exactly the fire-and-forget failure the client exists to
   * prevent"*.
   */
  write(deviceId: string, service: string, characteristic: string, value: DataView): Promise<void>;

  /**
   * The unacknowledged sibling. **Declared, implemented, and never called.**
   *
   * ⚠️ It is here on purpose and it is not dead weight. `packages/sensors/
   * web-bluetooth/src/gatt.ts` does exactly this for the same reason, and
   * docs/agents/project-state.md §4b records why: with the unsafe call *absent* from the port,
   * swapping the safe write for it would be a one-word edit that no test could
   * see, because the port would have to grow the method in the same commit and
   * a reviewer would read that as ordinary. With it present and provably
   * unused, the swap is a **red test** —
   * `fitness-machine-channel.test.ts` asserts the control point write goes
   * through `write` and that `writeWithoutResponse` is never called at all.
   *
   * Nothing in this repository calls it. If something ever needs to, that is a
   * decision to take in an issue rather than at a call site.
   *
   * @unwired being uncalled is the whole point, and `fitness-machine-channel.
   * test.ts` asserts it stays that way. This is the exemption #278 names.
   */
  writeWithoutResponse(
    deviceId: string,
    service: string,
    characteristic: string,
    value: DataView,
  ): Promise<void>;
}
