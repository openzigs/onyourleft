// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  beatsPerMinute,
  revolutionsPerMinute,
  seconds,
  unixSeconds,
  watts,
  type Seconds,
} from '@onyourleft/domain';
import {
  ANDROID_BLE,
  CORE_BLUETOOTH,
  ForgetUnconfirmedError,
  isSensorError,
  MAX_RECOMMENDED_CONCURRENT_CONNECTIONS,
  SensorError,
  type MeasurementCapability,
  type SensorTransport,
} from '@onyourleft/sensors';
import {
  canonicalUuid,
  HEART_RATE_MEASUREMENT,
  HEART_RATE_SERVICE,
  heartRateProfile,
  type GattProfile,
} from '@onyourleft/sensors/protocol';
import { DEFAULT_GATT_OPERATION_TIMEOUT } from '@onyourleft/sensors/web-bluetooth';
import { describe, expect, it } from 'vitest';

import {
  ANDROID_TRAITS,
  createCapacitorTransport,
  DISCOVERY_DEADLINE,
  FORGET_DEADLINE,
  IOS_TRAITS,
  type CapacitorRememberedDevice,
} from './transport';
import {
  CHARACTERISTIC_NOT_FOUND_MESSAGE,
  NOT_INITIALIZED_MESSAGE,
  SCRIPTED_DEVICE,
  scriptedPort,
  type ScriptedPort,
  type ScriptedStack,
} from './testing';

const AT = unixSeconds(1_757_000_000);

/** A payload for the write guards below, whose bytes nothing reads. */
const EMPTY_VALUE = new DataView(new ArrayBuffer(1));

const POWER_SERVICE = canonicalUuid(0x1818);
const POWER_CHARACTERISTIC = canonicalUuid(0x2a63);
const POWER_FEATURE = canonicalUuid(0x2a65);

/**
 * A composite profile, the shape FTMS Indoor Bike Data has: one notification
 * carrying more than one capability. It is the case that distinguishes "only
 * what was asked for is delivered" from "everything in the frame is".
 */
const compositeProfile: GattProfile = {
  service: POWER_SERVICE,
  characteristic: POWER_CHARACTERISTIC,
  capabilities: ['power', 'cadence'],
  decode(_value, sink) {
    sink.power(watts(220));
    sink.cadence(revolutionsPerMinute(88));
  },
};

/** The same, with a Feature characteristic that narrows what this device does. */
const describingProfile: GattProfile = {
  ...compositeProfile,
  describe: {
    characteristic: POWER_FEATURE,
    declared(value) {
      return value.getUint8(0) === 1
        ? (['power', 'cadence'] as const)
        : (['power'] as const satisfies readonly MeasurementCapability[]);
    },
  },
};

const build = (
  stack: ScriptedStack = {},
  profiles: readonly GattProfile[] = [compositeProfile],
) => {
  const plugin = scriptedPort(stack);
  const transport: SensorTransport = createCapacitorTransport({
    platform: 'android',
    plugin,
    profiles,
    now: () => AT,
  });
  return { plugin, transport };
};

const connected = async (stack: ScriptedStack = {}, profiles?: readonly GattProfile[]) => {
  const built = build(stack, profiles);
  const device = await built.transport.discover({ capabilities: [] });
  await built.transport.connect(device.identity.id);
  return { ...built, device };
};

describe('the traits are Android’s, not a browser’s', () => {
  it('needs no user gesture, reconnects silently and survives backgrounding', () => {
    const { transport } = build();
    expect(transport.traits.id).toBe(ANDROID_BLE);
    // All three are the OPPOSITE of the Web Bluetooth adapter's, which is the
    // whole reason a caller branches on traits rather than on a platform guess.
    expect(transport.traits.requiresUserGestureToDiscover).toBe(false);
    expect(transport.traits.canReconnectWithoutUserGesture).toBe(true);
    expect(transport.traits.canRestoreConnectionsInBackground).toBe(true);
  });

  it('budgets three connections, not the seven Android is reported to manage', () => {
    expect(build().transport.traits.maxConcurrentConnections).toBe(
      MAX_RECOMMENDED_CONCURRENT_CONNECTIONS,
    );
    expect(build().transport.traits.maxConcurrentConnections).toBe(3);
  });
});

describe('#1762 — the iOS app declares its own traits', () => {
  /** CBPeripheral UUIDs: what the plugin's iOS `deviceId` is. */
  const IPAD_STRAP = '6B1D2C3E-4F50-4A61-8B72-93A4B5C6D7E8';
  const OTHER_PHONES_STRAP = 'F00DFACE-0000-4000-8000-0000DEADBEEF';

  const onIos = (
    stack: ScriptedStack = {},
    remembered: readonly CapacitorRememberedDevice[] = [],
  ) => {
    const plugin = scriptedPort(stack);
    const transport: SensorTransport = createCapacitorTransport({
      platform: 'ios',
      plugin,
      profiles: [compositeProfile],
      now: () => AT,
      remembered: () => remembered,
    });
    return { plugin, transport };
  };

  it('claims that connections survive iOS terminating the app since #1763', () => {
    // True since #1763's CoreBluetooth state restoration, which
    // `src/ios/ride-restoration-source.test.ts` pins this to; Android's `true`
    // rests on its foreground service.
    expect(IOS_TRAITS.canRestoreConnectionsInBackground).toBe(true);
    expect(ANDROID_TRAITS.canRestoreConnectionsInBackground).toBe(true);
  });

  it('declares the iOS traits through the transport the shell builds, and Android its own', () => {
    // What a caller reads is `transport.traits`, so that is what is asserted:
    // a transport that kept Android's traits on iOS would claim background
    // restoration the iPhone does not have.
    const ios = onIos().transport.traits;
    expect(ios).toBe(IOS_TRAITS);
    expect(ios.id).toBe(CORE_BLUETOOTH);
    expect(ios.canRestoreConnectionsInBackground).toBe(true);
    expect(ios.requiresUserGestureToDiscover).toBe(false);
    expect(ios.canReconnectWithoutUserGesture).toBe(true);
    expect(build().transport.traits).toBe(ANDROID_TRAITS);
  });

  it('issues device identities scoped to CoreBluetooth, not to Android', async () => {
    const { transport } = onIos({ chooses: { deviceId: IPAD_STRAP, name: 'Strap' } });
    const device = await transport.discover({ capabilities: [] });
    expect(device.identity.transport).toBe(CORE_BLUETOOTH);
  });

  it('makes no plugin call on its own, so the Bluetooth prompt is not raised at launch', async () => {
    // The plugin's `initialize()` creates the CBCentralManager, which is what
    // makes iOS ask. Nothing remembered: nothing to ask the plugin about.
    const { plugin, transport } = onIos();
    await expect(transport.knownDevices()).resolves.toEqual([]);
    expect(plugin.calls).toEqual([]);
  });

  it('offers the chooser, and does not throw, for a sensor remembered on another phone', async () => {
    const { plugin, transport } = onIos(
      { retrievable: new Set([IPAD_STRAP]), chooses: { deviceId: IPAD_STRAP, name: 'Strap' } },
      [{ id: OTHER_PHONES_STRAP, name: 'Strap', capabilities: ['power'] }],
    );

    // iOS's `retrievePeripherals` answers another phone's UUID with nothing.
    await expect(transport.knownDevices()).resolves.toEqual([]);
    expect(plugin.calls).toContain(`getDevices:${OTHER_PHONES_STRAP}`);

    // So the rider pairs it again, through the chooser, on this device's id.
    const device = await transport.discover({ capabilities: ['power'] });
    expect(plugin.calls).toContain('requestDevice');
    await transport.connect(device.identity.id);
    expect(transport.connectionState(device.identity.id)).toBe('connected');
    expect(String(device.identity.id)).toBe(IPAD_STRAP);
  });

  it('holds at most its budget of links, shared by every caller of this transport', async () => {
    expect(IOS_TRAITS.maxConcurrentConnections).toBe(MAX_RECOMMENDED_CONCURRENT_CONNECTIONS);
    const remembered = [1, 2, 3, 4].map((n) => ({
      id: `6B1D2C3E-4F50-4A61-8B72-93A4B5C6D7E${String(n)}`,
      name: `Sensor ${String(n)}`,
      capabilities: ['power'] as const,
    }));
    const { transport } = onIos({}, remembered);
    const outcomes: string[] = [];
    for (const device of await transport.knownDevices()) {
      await transport.connect(device.identity.id).then(
        () => outcomes.push('ok'),
        (error: unknown) => outcomes.push((error as { code?: string }).code ?? String(error)),
      );
    }
    expect(outcomes).toEqual(['ok', 'ok', 'ok', 'connection-budget-exceeded']);
  });
});

describe('availability distinguishes the four outcomes', () => {
  it('is available when the stack initialises and the adapter is on', async () => {
    const { transport } = build();
    await expect(transport.availability()).resolves.toEqual({ kind: 'available' });
  });

  it('reports not-permitted when initialize is refused for permission', async () => {
    const { transport } = build({
      initializeRejectsWith: new Error('Location permission was denied'),
    });
    await expect(transport.availability()).resolves.toEqual({ kind: 'not-permitted' });
  });

  it('reports UNSUPPORTED for a refusal it cannot place, not not-permitted', async () => {
    // The conservative direction on purpose: `unsupported` offers no retry,
    // where `not-permitted` sends the rider to a settings screen that may not
    // fix anything. Guessing toward the more useful screen is guessing toward
    // the more confident lie.
    const { transport } = build({ initializeRejectsWith: new Error('BLE stack unavailable') });
    await expect(transport.availability()).resolves.toEqual({ kind: 'unsupported' });
  });

  it('reports adapter-unavailable when Bluetooth is switched off', async () => {
    const { transport } = build({ enabled: false });
    await expect(transport.availability()).resolves.toEqual({ kind: 'adapter-unavailable' });
  });

  it('initialises BEFORE it asks whether the adapter is enabled', async () => {
    // Order matters: `initialize()` is what prompts on Android. Asking
    // `isEnabled()` first would report adapter-unavailable to a rider who had
    // simply not been asked yet.
    const { plugin, transport } = build();
    await transport.availability();
    expect(plugin.calls).toEqual(['initialize', 'isEnabled']);
  });
});

describe('discovery', () => {
  it('filters the chooser on the services the wanted capabilities imply', async () => {
    const { plugin, transport } = build({}, [heartRateProfile, compositeProfile]);
    await transport.discover({ capabilities: ['heart-rate'] });
    expect(plugin.lastRequest?.services).toEqual([HEART_RATE_SERVICE]);
  });

  it('offers EVERY known service as optional, not only the filtered ones', async () => {
    // A trainer chosen for power is unusable for control if FTMS was not in
    // `optionalServices`, and the failure arrives with no error at connect time.
    const { plugin, transport } = build({}, [heartRateProfile, compositeProfile]);
    await transport.discover({ capabilities: ['heart-rate'] });
    expect(plugin.lastRequest?.optionalServices).toEqual([HEART_RATE_SERVICE, POWER_SERVICE]);
  });

  it('reports a cancelled chooser as no-device-selected, never as a fault', async () => {
    // The plugin's own wording, from `DeviceScanner.kt`'s two cancel handlers,
    // rather than a paraphrase: this is the string the mapping actually meets.
    const { transport } = build({ chooserRejectsWith: new Error('requestDevice cancelled.') });
    await expect(transport.discover({ capabilities: [] })).rejects.toMatchObject({
      code: 'no-device-selected',
    });
  });

  it('stamps the Android transport on the identity it issues', async () => {
    const { transport } = build();
    const device = await transport.discover({ capabilities: [] });
    expect(device.identity.transport).toBe(ANDROID_BLE);
    expect(device.identity.id).toBe(SCRIPTED_DEVICE.deviceId);
    expect(device.name).toBe(SCRIPTED_DEVICE.name);
  });
});

describe('the stack is brought up before the first call that needs it (#230)', () => {
  // ⚠️ The bug this file could not see. `initialize()` lived in `availability()`
  // alone and nothing in `apps/web` calls `availability()`, so on a real phone
  // every `discover()` reached `requestDevice()` with the plugin uninitialised
  // and no sensor could be paired at all. The suite stayed green because the
  // double allowed the out-of-order call; `testing.ts` now refuses it, which is
  // what turns the paragraphs below into assertions.

  it('initialises BEFORE it opens the chooser, on the path pressing Pair takes', async () => {
    const { plugin, transport } = build();
    await transport.discover({ capabilities: [] });
    expect(plugin.calls).toEqual(['initialize', 'requestDevice']);
  });

  it('does not initialise a second time when a second sensor is paired', async () => {
    // The idempotency criterion: once per transport. A second initialise would
    // re-ask the platform while a link is already up.
    const { plugin, transport } = build();
    await transport.discover({ capabilities: [] });
    await transport.discover({ capabilities: [] });
    expect(plugin.calls.filter((call) => call === 'initialize')).toHaveLength(1);
  });

  it('initialises once when two pairings race, because the PROMISE is what is kept', async () => {
    // A flag set after the await would let two concurrent callers both find it
    // false and both initialise. Memoising the promise is what makes this one.
    const { plugin, transport } = build();
    await Promise.all([
      transport.discover({ capabilities: [] }),
      transport.discover({ capabilities: [] }),
    ]);
    expect(plugin.calls.filter((call) => call === 'initialize')).toHaveLength(1);
  });

  it('initialises before it asks the plugin for remembered devices', async () => {
    const { plugin, transport } = build();
    await transport.discover({ capabilities: [] });
    await transport.knownDevices();
    expect(plugin.calls[0]).toBe('initialize');
    expect(plugin.calls.filter((call) => call === 'initialize')).toHaveLength(1);
  });

  it('asks the plugin nothing at all when there is nothing to ask it for', async () => {
    // `knownDevices` with an empty set brings no stack up: the call that needs
    // the plugin initialises, and one that does not, does not.
    const { plugin, transport } = build();
    await expect(transport.knownDevices()).resolves.toEqual([]);
    expect(plugin.calls).toEqual([]);
  });

  it('tries again after a failed initialisation, so a granted permission can be retried', async () => {
    // ⚠️ A memoised REJECTION would mean that granting the permission and
    // pressing Pair again did nothing until the app was restarted — which is
    // the "Try again that cannot work" #87 criterion 8 exists to prevent.
    const plugin = scriptedPort();
    let denials = 1;
    const denyingOnce = {
      ...plugin,
      initialize: async (): Promise<void> => {
        if (denials > 0) {
          denials -= 1;
          return Promise.reject(new Error('Location permission was denied'));
        }
        return plugin.initialize();
      },
    };
    const transport: SensorTransport = createCapacitorTransport({
      platform: 'android',
      plugin: denyingOnce,
      profiles: [compositeProfile],
      now: () => AT,
    });

    await expect(transport.discover({ capabilities: [] })).rejects.toMatchObject({
      code: 'not-permitted',
    });
    await expect(transport.discover({ capabilities: [] })).resolves.toMatchObject({
      identity: { id: SCRIPTED_DEVICE.deviceId },
    });
  });

  it('reports a permission denial at PAIRING as not-permitted, not as a cancelled chooser', async () => {
    // The rider-facing half of the bug: an initialisation failure was rendered
    // as "no device was chosen", telling a rider they had declined a chooser
    // that never appeared.
    const { transport } = build({
      initializeRejectsWith: new Error('Location permission was denied'),
    });
    await expect(transport.discover({ capabilities: [] })).rejects.toMatchObject({
      code: 'not-permitted',
    });
  });

  it('reports an unplaceable initialisation failure as transport-unsupported', async () => {
    const { transport } = build({ initializeRejectsWith: new Error('BLE stack unavailable') });
    await expect(transport.discover({ capabilities: [] })).rejects.toMatchObject({
      code: 'transport-unsupported',
    });
  });

  it('reads one initialisation failure the same way on both paths', async () => {
    // #230 criterion 3: the permission mapping `availability()` has always done
    // must not be lost by the pairing path having its own copy of it. One
    // classifier, two renderings, asserted together.
    const denial = { initializeRejectsWith: new Error('Location permission was denied') };
    await expect(build(denial).transport.availability()).resolves.toEqual({
      kind: 'not-permitted',
    });
    await expect(build(denial).transport.discover({ capabilities: [] })).rejects.toMatchObject({
      code: 'not-permitted',
    });
  });

  it('keeps the plugin’s own words out of what a rider is shown', async () => {
    // SECURITY.md: a platform BLE message can name a device address or a
    // neighbour's advertised name, and `pairingError` in `apps/web` renders the
    // SensorError's message verbatim. The original stays on `cause`.
    const platform = new Error('Location permission was denied for 64:32:A8:11:22:33');
    const { transport } = build({ initializeRejectsWith: platform });
    await expect(transport.discover({ capabilities: [] })).rejects.toMatchObject({
      message: 'Bluetooth permission has not been granted',
      cause: platform,
    });
  });
});

describe('the scripted plugin enforces the ordering the real one has (#230)', () => {
  // The fixture change IS the fix here, not an incidental: with the double
  // permitting a chooser before initialisation, every assertion above could be
  // green against a product that cannot pair with anything.

  it('refuses requestDevice before initialize, exactly as the device did', async () => {
    const plugin = scriptedPort();
    await expect(plugin.requestDevice({ services: [], optionalServices: [] })).rejects.toThrowError(
      NOT_INITIALIZED_MESSAGE,
    );
  });

  it('leaves the stack down when initialize itself was refused', async () => {
    const plugin = scriptedPort({ initializeRejectsWith: new Error('denied') });
    await expect(plugin.initialize()).rejects.toThrowError('denied');
    await expect(plugin.isEnabled()).rejects.toThrowError(NOT_INITIALIZED_MESSAGE);
  });

  /**
   * Every call the plugin guards, and how to make it.
   *
   * A table rather than one case for `requestDevice`, because the plugin's
   * `assertBluetoothAdapter` guards all of them and a double that modelled the
   * precondition on only the method somebody remembered is the same shape of
   * permissiveness this issue is about — one layer down.
   */
  const guarded: readonly [string, (port: ScriptedPort) => Promise<unknown>][] = [
    ['isEnabled', (port) => port.isEnabled()],
    ['requestDevice', (port) => port.requestDevice({ services: [], optionalServices: [] })],
    ['getDevices', (port) => port.getDevices(['AA:BB'])],
    ['connect', (port) => port.connect('AA:BB', () => undefined)],
    ['disconnect', (port) => port.disconnect('AA:BB')],
    // #370. It reads a table rather than the device, and it is guarded all the
    // same: the plugin's own `assertBluetoothAdapter` fronts every call.
    ['getServices', (port) => port.getServices('AA:BB')],
    // #3713. Guarded by the plugin like every other GATT call.
    ['discoverServices', (port) => port.discoverServices('AA:BB')],
    // #1435. A read of the phone's own radio, and the plugin guards it too.
    ['readRssi', (port) => port.readRssi('AA:BB')],
    // #1825. A link-parameter request for a controller; guarded by the plugin too.
    ['requestConnectionPriority', (port) => port.requestConnectionPriority('AA:BB', 'high')],
    ['read', (port) => port.read('AA:BB', 'service', 'characteristic')],
    [
      'startNotifications',
      (port) => port.startNotifications('AA:BB', 'service', 'characteristic', () => undefined),
    ],
    ['stopNotifications', (port) => port.stopNotifications('AA:BB', 'service', 'characteristic')],
    ['write', (port) => port.write('AA:BB', 'service', 'characteristic', EMPTY_VALUE)],
    [
      'writeWithoutResponse',
      (port) => port.writeWithoutResponse('AA:BB', 'service', 'characteristic', EMPTY_VALUE),
    ],
  ];

  it.each(guarded)('refuses %s before initialize', async (_name, call) => {
    await expect(call(scriptedPort())).rejects.toThrowError(NOT_INITIALIZED_MESSAGE);
  });

  it('covers every method the port has, so a new one cannot arrive unguarded', () => {
    // Derived from the object rather than written down twice. A method added to
    // `CapacitorBlePort` without a row above fails HERE, rather than sitting
    // outside the constraint the way `requestDevice` did until #230.
    const port = scriptedPort();
    const testOnly = new Set(['notify', 'dropLink']);
    // #1436: the plugin answers these two before `initialize()` — they open a
    // settings page and touch no Bluetooth — so they are deliberately NOT in
    // the guarded table; `permission/settings.test.ts` holds that they work
    // on a stack that never started.
    const unguarded = ['openAppSettings', 'openBluetoothSettings'];
    const methods = Object.entries(port)
      .filter(([name, value]) => typeof value === 'function' && !testOnly.has(name))
      .map(([name]) => name)
      .sort();
    expect(methods).toEqual(['initialize', ...unguarded, ...guarded.map(([name]) => name)].sort());
  });

  it('records the refused call, because the real plugin received it', async () => {
    const plugin = scriptedPort();
    await expect(plugin.connect('AA:BB', () => undefined)).rejects.toThrowError(
      NOT_INITIALIZED_MESSAGE,
    );
    expect(plugin.calls).toEqual(['connect:AA:BB']);
  });
});

describe('a failure at the chooser is reported as itself (#230)', () => {
  it.each([
    ['requestDevice cancelled.', 'no-device-selected'],
    ['No device found.', 'no-device-selected'],
    ['Location permission was denied', 'not-permitted'],
    // ⚠️ The one the bug produced. Reported as a fault the rider can retry,
    // never as an accusation that they pressed cancel.
    [NOT_INITIALIZED_MESSAGE, 'adapter-unavailable'],
    ['Already scanning. Stopping now.', 'adapter-unavailable'],
  ])('%s becomes %s', async (message, code) => {
    const { transport } = build({ chooserRejectsWith: new Error(message) });
    await expect(transport.discover({ capabilities: [] })).rejects.toMatchObject({ code });
  });

  it('does not call an unrecognised chooser failure a cancellation', async () => {
    // Stated separately from the table because it is the regression itself: the
    // old catch answered `no-device-selected` for every one of these.
    const { transport } = build({ chooserRejectsWith: new Error('gatt failure 133') });
    await expect(transport.discover({ capabilities: [] })).rejects.not.toMatchObject({
      code: 'no-device-selected',
    });
  });

  it('keeps a SensorError the plugin layer already classified', async () => {
    const { transport } = build({
      chooserRejectsWith: new SensorError('not-permitted', 'already classified'),
    });
    await expect(transport.discover({ capabilities: [] })).rejects.toMatchObject({
      code: 'not-permitted',
      message: 'already classified',
    });
  });
});

describe('the Android disconnect-before-connect workaround', () => {
  it('disconnects before every connect', async () => {
    // The plugin documents that on some Android devices `connect()` fails for a
    // peripheral connected earlier in the process, and that the caller must
    // disconnect first. `packages/sensors/src/transport.ts` says this belongs
    // INSIDE the adapter -- an interface exposing it as a flag or a calling
    // order would make every other transport carry one vendor's firmware bug.
    const { plugin, device } = await connected();
    const order = plugin.calls.filter(
      (call) => call.startsWith('connect') || call.startsWith('disconnect'),
    );
    expect(order).toEqual([`disconnect:${device.identity.id}`, `connect:${device.identity.id}`]);
  });

  it('costs nothing on a first connect, because a disconnect of nothing is a no-op', async () => {
    const { transport, device } = await connected();
    expect(transport.connectionState(device.identity.id)).toBe('connected');
  });
});

describe('connecting', () => {
  it('is idempotent for a device that is already connected', async () => {
    const { plugin, transport, device } = await connected();
    const before = plugin.calls.length;
    await transport.connect(device.identity.id);
    expect(plugin.calls.length).toBe(before);
  });

  it('returns to disconnected when the link cannot be established', async () => {
    const { transport } = build({ connectRejectsWith: new Error('gatt 133') });
    const device = await transport.discover({ capabilities: [] });
    await expect(transport.connect(device.identity.id)).rejects.toMatchObject({
      code: 'adapter-unavailable',
    });
    // Not left in `connecting`. A device stuck mid-transition can never be
    // retried, because `connect` would find it not-disconnected and return.
    expect(transport.connectionState(device.identity.id)).toBe('disconnected');
  });

  // #3605: the plugin's own words for a known device it could not reach — both
  // platforms' connect timer, iOS's and Android's "not found", and a "busy".
  it.each([
    'Connection timeout',
    'Connection timeout.',
    "Device not found. Call 'requestDevice', 'requestLEScan' or 'getDevices' first.",
    'Device not found.',
    'Device busy',
  ])('reports "%s" as a device it could not reach, in words that name no device', async (said) => {
    const { transport } = build({ connectRejectsWith: new Error(said) });
    const device = await transport.discover({ capabilities: [] });
    const failure: unknown = await transport.connect(device.identity.id).catch((e: unknown) => e);
    expect(failure).toMatchObject({ code: 'device-unreachable', deviceId: device.identity.id });
    // The plugin's text stays on `cause`; the message is ours.
    expect((failure as Error).message).not.toContain(said);
    expect((failure as Error).message).not.toContain(device.identity.id);
    expect((failure as Error).cause).toBeInstanceOf(Error);
    expect(transport.connectionState(device.identity.id)).toBe('disconnected');
  });

  it('keeps any other connect failure as the link not coming up (#3605)', async () => {
    const { transport } = build({
      connectRejectsWith: new Error('Connection failed with status 133 (GATT_ERROR).'),
    });
    const device = await transport.discover({ capabilities: [] });
    await expect(transport.connect(device.identity.id)).rejects.toMatchObject({
      code: 'adapter-unavailable',
    });
  });

  it('narrows the device’s capabilities to what its Feature characteristic declares', async () => {
    const noCadence = new DataView(new Uint8Array([0]).buffer);
    const { device } = await connected(
      { reads: { [`${POWER_SERVICE}|${POWER_FEATURE}`]: noCadence } },
      [describingProfile],
    );
    expect([...device.capabilities]).toEqual(['power']);
  });

  it('keeps the profile’s full list when the Feature read fails', async () => {
    // A device that serves Measurement and not Feature is out of spec and
    // common. Refusing it every capability would be worse than trusting the
    // profile -- the rule `GattProfile.describe` states.
    const { device } = await connected({}, [describingProfile]);
    expect([...device.capabilities].sort()).toEqual(['cadence', 'power']);
  });
});

describe('choosing a device it already holds (#659’s review)', () => {
  it('keeps the live link, rather than putting a disconnected one over it', async () => {
    const { transport, device } = await connected();
    const heard: string[] = [];
    transport.observeConnectionState(device.identity.id, (state) => heard.push(state));

    const again = await transport.discover({ capabilities: [] });

    expect(again.identity.id).toBe(device.identity.id);
    expect(transport.connectionState(device.identity.id)).toBe('connected');
    // And the observer registered on the live session still hears it go.
    await transport.disconnect(device.identity.id);
    expect(heard).toContain('disconnected');
  });
});

describe('forgetting a device (#659)', () => {
  it('drops the link through the plugin and stops issuing the id', async () => {
    const { plugin, transport, device } = await connected();
    const id = device.identity.id;
    const seen: string[] = [];
    await transport.subscribe(id, 'power', (measurement) => {
      seen.push(measurement.capability);
    });
    const before = plugin.calls.length;

    await transport.forget(id);

    expect(plugin.calls.slice(before)).toContain(`disconnect:${id}`);
    expect(() => transport.connectionState(id)).toThrow(
      expect.objectContaining({ code: 'device-not-found' }),
    );
    await expect(transport.connect(id)).rejects.toMatchObject({ code: 'device-not-found' });
    // Nothing is left started for a late frame to reach.
    try {
      plugin.notify(POWER_SERVICE, POWER_CHARACTERISTIC, new DataView(new ArrayBuffer(4)));
    } catch {
      // No subscription is started, which is the scripted plugin's way of
      // saying the same thing.
    }
    expect(seen).toEqual([]);
  });

  it('resolves a second time, and for an id it never issued', async () => {
    const { transport, device } = await connected();
    await transport.forget(device.identity.id);
    await transport.forget(device.identity.id);
  });

  it('asks the plugin nothing for a device that was never connected', async () => {
    const { plugin, transport } = build();
    const device = await transport.discover({ capabilities: [] });
    const before = plugin.calls.length;
    await transport.forget(device.identity.id);
    expect(plugin.calls.length).toBe(before);
    expect(() => transport.connectionState(device.identity.id)).toThrow();
  });

  it('gives the connection budget back, where a disconnect held it for the session', async () => {
    // #659's review, and the rider-visible half of the defect: the budget is
    // counted over the transport's RECORDS, so a device that was only
    // disconnected went on counting, and the fourth pairing of the session was
    // refused. Each chooser pick here is a different peripheral, as five real
    // sensors picked in turn would be.
    const cycle = async (letGo: 'disconnect' | 'forget'): Promise<string[]> => {
      const base = scriptedPort({});
      let picked = 0;
      const plugin: typeof base = {
        ...base,
        requestDevice: async (request) => {
          const device = await base.requestDevice(request);
          picked += 1;
          return { ...device, deviceId: `AA:BB:CC:DD:EE:0${String(picked)}` };
        },
      };
      const transport = createCapacitorTransport({
        platform: 'android',
        plugin,
        profiles: [compositeProfile],
        now: () => AT,
      });
      const outcomes: string[] = [];
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const device = await transport.discover({ capabilities: [] });
        try {
          await transport.connect(device.identity.id);
          outcomes.push('ok');
        } catch (error) {
          outcomes.push((error as { code?: string }).code ?? String(error));
        }
        await transport[letGo](device.identity.id);
      }
      return outcomes;
    };

    // The control: what `unpair` did before #659 — refused from the fourth on.
    expect(await cycle('disconnect')).toEqual([
      'ok',
      'ok',
      'ok',
      'connection-budget-exceeded',
      'connection-budget-exceeded',
    ]);
    expect(await cycle('forget')).toEqual(['ok', 'ok', 'ok', 'ok', 'ok']);
  });

  it('can be chosen again, and connects', async () => {
    const { transport, device } = await connected();
    await transport.forget(device.identity.id);
    const again = await transport.discover({ capabilities: [] });
    await transport.connect(again.identity.id);
    expect(transport.connectionState(again.identity.id)).toBe('connected');
  });
});

describe('a forget the plugin never answers — #716', () => {
  function manualClock() {
    const pending: { readonly fire: () => void; readonly after: Seconds }[] = [];
    return {
      pending,
      schedule: (callback: () => void, after: Seconds) => {
        const entry = { fire: callback, after };
        pending.push(entry);
        return () => {
          const index = pending.indexOf(entry);
          if (index !== -1) {
            pending.splice(index, 1);
          }
        };
      },
    };
  }

  /**
   * A plugin whose `disconnect` never settles while `stick` is in force. Not
   * from the start: `connect` disconnects first, as the plugin's own advice is.
   */
  function stuckDisconnect(clock: ReturnType<typeof manualClock>, forgetDeadline?: Seconds) {
    const base = scriptedPort({});
    let stuck = false;
    const plugin: typeof base = {
      ...base,
      disconnect: (deviceId) =>
        stuck ? new Promise<void>(() => undefined) : base.disconnect(deviceId),
    };
    const transport = createCapacitorTransport({
      platform: 'android',
      plugin,
      profiles: [compositeProfile],
      now: () => AT,
      schedule: clock.schedule,
      ...(forgetDeadline === undefined ? {} : { forgetDeadline }),
    });
    return {
      transport,
      stick: () => {
        stuck = true;
      },
      unstick: () => {
        stuck = false;
      },
    };
  }

  const flush = async (): Promise<void> => {
    for (let index = 0; index < 20; index += 1) {
      await Promise.resolve();
    }
  };

  it('gives up at its bound, rejecting forget-timed-out, with the device forgotten here', async () => {
    const clock = manualClock();
    const { transport, stick } = stuckDisconnect(clock, seconds(7));
    const device = await transport.discover({ capabilities: [] });
    await transport.connect(device.identity.id);
    stick();

    let outcome: unknown = 'pending';
    const forgetting = transport.forget(device.identity.id).then(
      () => 'resolved',
      (error: unknown) => error,
    );
    void forgetting.then((settled) => {
      outcome = settled;
    });
    await flush();
    expect(outcome).toBe('pending');
    expect(clock.pending.map((deadline) => deadline.after)).toEqual([seconds(7)]);

    clock.pending[0]?.fire();
    await forgetting;
    expect(isSensorError(outcome, 'forget-timed-out')).toBe(true);
    expect(() => transport.connectionState(device.identity.id)).toThrow(
      expect.objectContaining({ code: 'device-not-found' }),
    );
  });

  it('can be chosen again, and connects, once the bound has passed', async () => {
    const clock = manualClock();
    const { transport, stick, unstick } = stuckDisconnect(clock);
    const first = await transport.discover({ capabilities: [] });
    await transport.connect(first.identity.id);
    stick();
    const forgetting = transport.forget(first.identity.id).catch((error: unknown) => error);
    await flush();
    expect(clock.pending.map((deadline) => deadline.after)).toEqual([FORGET_DEADLINE]);
    clock.pending[0]?.fire();
    expect(isSensorError(await forgetting, 'forget-timed-out')).toBe(true);

    unstick();
    const again = await transport.discover({ capabilities: [] });
    await transport.connect(again.identity.id);
    expect(transport.connectionState(again.identity.id)).toBe('connected');
  });

  it('leaves no deadline behind when the plugin answers', async () => {
    const clock = manualClock();
    const { transport } = stuckDisconnect(clock);
    const device = await transport.discover({ capabilities: [] });
    await transport.connect(device.identity.id);
    await transport.forget(device.identity.id);
    expect(clock.pending).toEqual([]);
  });

  /**
   * A plugin whose `disconnect` or `stopNotifications` the test answers by
   * hand once `hold` is set — #718's review. Resolve, reject, or never.
   */
  function heldPlugin(clock: ReturnType<typeof manualClock>, hold: 'disconnect' | 'stop') {
    const base = scriptedPort({});
    let holding = false;
    let heldCalls = 0;
    let answer: { resolve: () => void; reject: (error: unknown) => void } | undefined;
    const held = (): Promise<void> => {
      heldCalls += 1;
      return new Promise<void>((resolve, reject) => {
        answer = { resolve, reject };
      });
    };
    const plugin: typeof base = {
      ...base,
      disconnect: (deviceId) =>
        holding && hold === 'disconnect' ? held() : base.disconnect(deviceId),
      stopNotifications: (deviceId, service, characteristic) =>
        holding && hold === 'stop'
          ? held()
          : base.stopNotifications(deviceId, service, characteristic),
    };
    const transport = createCapacitorTransport({
      platform: 'android',
      plugin,
      profiles: [compositeProfile],
      now: () => AT,
      schedule: clock.schedule,
    });
    return {
      base,
      transport,
      hold: () => {
        holding = true;
      },
      /** How many calls are being held unanswered. */
      heldCalls: () => heldCalls,
      resolve: () => answer?.resolve(),
      reject: (error: unknown) => answer?.reject(error),
    };
  }

  it('says the LINK is unconfirmed, and carries the plugin’s call until it lands — #718', async () => {
    const clock = manualClock();
    const { transport, hold, resolve } = heldPlugin(clock, 'disconnect');
    const device = await transport.discover({ capabilities: [] });
    await transport.connect(device.identity.id);
    hold();
    const forgetting = transport.forget(device.identity.id).catch((error: unknown) => error);
    await flush();
    clock.pending[0]?.fire();
    const error = await forgetting;

    expect(error).toBeInstanceOf(ForgetUnconfirmedError);
    const unconfirmed = error as ForgetUnconfirmedError;
    expect(unconfirmed.code).toBe('forget-timed-out');
    // Never `permission`: the plugin holds none, and the rider must not be
    // sent to a site's settings the shell does not have.
    expect(unconfirmed.holding).toBe('link');

    // The call is still running, and the rejection says so until it lands.
    let landed = false;
    void unconfirmed.stillRunning?.then(() => {
      landed = true;
    });
    await flush();
    expect(unconfirmed.stillRunning).toBeDefined();
    expect(landed).toBe(false);
    resolve();
    await flush();
    expect(landed).toBe(true);
  });

  it('carries a call that lands by FAILING as landed, not as a rejection', async () => {
    const clock = manualClock();
    const { transport, hold, reject } = heldPlugin(clock, 'disconnect');
    const device = await transport.discover({ capabilities: [] });
    await transport.connect(device.identity.id);
    hold();
    const forgetting = transport.forget(device.identity.id).catch((error: unknown) => error);
    await flush();
    clock.pending[0]?.fire();
    const unconfirmed = (await forgetting) as ForgetUnconfirmedError;
    reject(new Error('disconnect failed'));
    // Fulfils: whichever way the plugin answered, it has stopped acting.
    await expect(unconfirmed.stillRunning).resolves.toBeUndefined();
  });

  it('names a refused disconnect forget-refused, holding the link — #718', async () => {
    const clock = manualClock();
    const { transport, hold, reject } = heldPlugin(clock, 'disconnect');
    const device = await transport.discover({ capabilities: [] });
    await transport.connect(device.identity.id);
    hold();
    const forgetting = transport.forget(device.identity.id).catch((error: unknown) => error);
    await flush();
    const cause = new Error('disconnect failed');
    reject(cause);
    const error = await forgetting;

    expect(error).toBeInstanceOf(ForgetUnconfirmedError);
    const refused = error as ForgetUnconfirmedError;
    expect(refused.code).toBe('forget-refused');
    expect(refused.holding).toBe('link');
    // A refusal is an answer: nothing is still running.
    expect(refused.stillRunning).toBeUndefined();
    expect(refused.cause).toBe(cause);
    expect(clock.pending).toEqual([]);
  });

  it('bounds a stop-notifications the plugin never answers, before it reaches disconnect — #718', async () => {
    // The OTHER half of `letGo`: `teardown` stops every started notification
    // before the disconnect, and a plugin stuck THERE never reaches the
    // disconnect at all.
    const clock = manualClock();
    const { base, transport, hold, heldCalls } = heldPlugin(clock, 'stop');
    const device = await transport.discover({ capabilities: [] });
    const id = device.identity.id;
    await transport.connect(id);
    await transport.subscribe(id, 'power', () => undefined);
    hold();
    const before = base.calls.length;

    let outcome: unknown = 'pending';
    const forgetting = transport.forget(id).then(
      () => 'resolved',
      (error: unknown) => error,
    );
    void forgetting.then((settled) => {
      outcome = settled;
    });
    await flush();
    expect(outcome).toBe('pending');
    // Stuck in the stop: held, and the disconnect never asked for.
    expect(heldCalls()).toBe(1);
    expect(base.calls.slice(before)).toEqual([]);
    expect(clock.pending.map((deadline) => deadline.after)).toEqual([FORGET_DEADLINE]);

    clock.pending[0]?.fire();
    await forgetting;
    expect(isSensorError(outcome, 'forget-timed-out')).toBe(true);
    expect((outcome as ForgetUnconfirmedError).holding).toBe('link');
    expect(() => transport.connectionState(id)).toThrow(
      expect.objectContaining({ code: 'device-not-found' }),
    );
  });

  it('waits exactly as long as the Web Bluetooth adapter does', () => {
    // Restated rather than imported, so the Android shell does not depend on
    // the browser adapter — and held equal here, where both are in reach.
    expect(FORGET_DEADLINE).toBe(DEFAULT_GATT_OPERATION_TIMEOUT);
  });
});

describe('measurements', () => {
  it('delivers only the capability that was subscribed to from a composite frame', async () => {
    const { plugin, transport, device } = await connected();
    const seen: string[] = [];
    await transport.subscribe(device.identity.id, 'power', (measurement) => {
      seen.push(`${measurement.capability}=${String(measurement.power)}`);
    });
    plugin.notify(POWER_SERVICE, POWER_CHARACTERISTIC, new DataView(new ArrayBuffer(4)));
    expect(seen).toEqual(['power=220']);
  });

  it('decodes a real Heart Rate frame through the shared profile, not a local copy', async () => {
    // The point of this case is the seam, not the arithmetic: the byte layout
    // is decoded by `@onyourleft/sensors/protocol`, exactly as the browser
    // adapter decodes it, which is what "the same parser, unchanged" means.
    const { plugin, transport, device } = await connected({}, [heartRateProfile]);
    const seen: number[] = [];
    await transport.subscribe(device.identity.id, 'heart-rate', (measurement) => {
      seen.push(measurement.heartRate);
    });
    // Flags 0x00 -> uint8 heart rate.
    plugin.notify(
      HEART_RATE_SERVICE,
      HEART_RATE_MEASUREMENT,
      new DataView(new Uint8Array([0x00, 72]).buffer),
    );
    expect(seen).toEqual([beatsPerMinute(72)]);
  });

  it('refuses to subscribe on a device that is not connected', async () => {
    const { transport } = build();
    const device = await transport.discover({ capabilities: [] });
    await expect(
      transport.subscribe(device.identity.id, 'power', () => undefined),
    ).rejects.toMatchObject({ code: 'not-connected' });
  });

  it('refuses a capability the device does not provide', async () => {
    const { transport, device } = await connected({}, [heartRateProfile]);
    await expect(
      transport.subscribe(device.identity.id, 'power', () => undefined),
    ).rejects.toMatchObject({ code: 'capability-unsupported' });
  });

  it('drops an unreadable notification and keeps the link', async () => {
    // Sensor data is untrusted input (SECURITY.md). A hostile payload makes one
    // notification unreadable; it does not break the connection.
    const { plugin, transport, device } = await connected({}, [heartRateProfile]);
    const seen: number[] = [];
    await transport.subscribe(device.identity.id, 'heart-rate', (m) => {
      seen.push(m.heartRate);
    });
    expect(() =>
      plugin.notify(HEART_RATE_SERVICE, HEART_RATE_MEASUREMENT, new DataView(new ArrayBuffer(0))),
    ).not.toThrow();
    plugin.notify(
      HEART_RATE_SERVICE,
      HEART_RATE_MEASUREMENT,
      new DataView(new Uint8Array([0x00, 61]).buffer),
    );
    expect(seen).toEqual([beatsPerMinute(61)]);
    expect(transport.connectionState(device.identity.id)).toBe('connected');
  });

  it('stops notifications when the last subscriber unsubscribes', async () => {
    const { plugin, transport, device } = await connected();
    const stop = await transport.subscribe(device.identity.id, 'power', () => undefined);
    stop();
    await Promise.resolve();
    expect(plugin.calls).toContain(`stopNotifications:${POWER_SERVICE}|${POWER_CHARACTERISTIC}`);
  });

  it('feeds EVERY subscriber on a shared characteristic from one frame', async () => {
    // The fan-out itself. With a count and a single registered callback the
    // second subscriber received nothing at all -- the callback closed over the
    // first sink and there was nowhere for another to go. Both subscriptions
    // are live here, so a "first one wins" implementation fails.
    const { plugin, transport, device } = await connected();
    const power: number[] = [];
    const cadence: number[] = [];
    await transport.subscribe(device.identity.id, 'power', (m) => {
      power.push(m.power);
    });
    await transport.subscribe(device.identity.id, 'cadence', (m) => {
      cadence.push(m.cadence);
    });
    plugin.notify(POWER_SERVICE, POWER_CHARACTERISTIC, new DataView(new ArrayBuffer(4)));
    expect(power).toEqual([watts(220)]);
    expect(cadence).toEqual([revolutionsPerMinute(88)]);
  });

  it('starts the shared characteristic’s notifications exactly once', async () => {
    const { plugin, transport, device } = await connected();
    await transport.subscribe(device.identity.id, 'power', () => undefined);
    await transport.subscribe(device.identity.id, 'cadence', () => undefined);
    expect(plugin.calls.filter((call) => call.startsWith('startNotifications'))).toHaveLength(1);
  });

  it('keeps a shared characteristic alive for a second subscriber', async () => {
    // One characteristic can serve more than one capability -- FTMS Indoor Bike
    // Data carries power, cadence and speed. Before the count existed, the
    // FIRST unsubscribe stopped the stream for the SECOND subscriber, so a
    // screen dropping its speed readout silently killed its own power readout.
    const { plugin, transport, device } = await connected();
    const cadence: number[] = [];
    const stopPower = await transport.subscribe(device.identity.id, 'power', () => undefined);
    await transport.subscribe(device.identity.id, 'cadence', (m) => {
      cadence.push(m.cadence);
    });
    stopPower();
    await Promise.resolve();
    expect(plugin.calls.filter((call) => call.startsWith('stopNotifications'))).toEqual([]);
    plugin.notify(POWER_SERVICE, POWER_CHARACTERISTIC, new DataView(new ArrayBuffer(4)));
    expect(cadence).toEqual([revolutionsPerMinute(88)]);
  });

  it('unsubscribing twice does not stop a characteristic a sibling is still reading', async () => {
    // A React effect cleanup running after a manual stop is the ordinary way to
    // get here. Removing a subscriber's own sink from the set is idempotent, so
    // this needs no flag to guard it — which is the reason the set replaced a
    // counter rather than being added beside one.
    const { plugin, transport, device } = await connected();
    const stopPower = await transport.subscribe(device.identity.id, 'power', () => undefined);
    await transport.subscribe(device.identity.id, 'cadence', () => undefined);
    stopPower();
    stopPower();
    await Promise.resolve();
    expect(plugin.calls.filter((call) => call.startsWith('stopNotifications'))).toEqual([]);
  });

  it('refuses a capability the device declared it cannot report', async () => {
    // #134's case: the profile CAN carry cadence, and this device's Feature
    // characteristic says it does not. Distinct from the profile not carrying
    // it at all, which is what the case above covers -- with only per-frame
    // flags to go on, "this trainer has no cadence" and "cadence dropped out"
    // are the same observation, which is why the declaration is read at all.
    const noCadence = new DataView(new Uint8Array([0]).buffer);
    const { transport, device } = await connected(
      { reads: { [`${POWER_SERVICE}|${POWER_FEATURE}`]: noCadence } },
      [describingProfile],
    );
    await expect(
      transport.subscribe(device.identity.id, 'cadence', () => undefined),
    ).rejects.toMatchObject({ code: 'capability-unsupported' });
  });

  it('unsubscribing twice stops notifications once', async () => {
    const { plugin, transport, device } = await connected();
    const stop = await transport.subscribe(device.identity.id, 'power', () => undefined);
    stop();
    stop();
    await Promise.resolve();
    const stops = plugin.calls.filter((call) => call.startsWith('stopNotifications'));
    expect(stops).toHaveLength(1);
  });

  it('drops a notification that arrives BETWEEN the link dropping and the stop landing', async () => {
    // The window the state guard in `buildSink` exists for, and the only case
    // that reaches it. `teardown` moves the state synchronously and then awaits
    // a GATT stop per characteristic; a notification already in flight arrives
    // inside that window with the plugin's listener still registered. Removing
    // the guard passed every other case in this file, because they all let the
    // stop land first -- which is exactly the shape of a rule that cannot fire.
    const { plugin, transport, device } = await connected();
    const seen: unknown[] = [];
    await transport.subscribe(device.identity.id, 'power', (m) => {
      seen.push(m);
    });
    plugin.dropLink();
    // No `await`: still the same tick, so the stop has not run.
    plugin.notify(POWER_SERVICE, POWER_CHARACTERISTIC, new DataView(new ArrayBuffer(4)));
    expect(seen).toEqual([]);
  });

  it('delivers nothing after the device drops out of range', async () => {
    const { plugin, transport, device } = await connected();
    const seen: unknown[] = [];
    await transport.subscribe(device.identity.id, 'power', (m) => {
      seen.push(m);
    });
    plugin.dropLink();
    await Promise.resolve();
    expect(transport.connectionState(device.identity.id)).toBe('disconnected');
    expect(seen).toEqual([]);
  });
});

describe('connection state', () => {
  it('reports a state change to an observer', async () => {
    const { transport } = build();
    const device = await transport.discover({ capabilities: [] });
    const seen: string[] = [];
    transport.observeConnectionState(device.identity.id, (state) => {
      seen.push(state);
    });
    await transport.connect(device.identity.id);
    expect(seen).toEqual(['connecting', 'connected']);
  });
});

describe('nothing throws synchronously', () => {
  // `packages/sensors/src/transport.ts` states the rule and says why it is easy
  // to break: the obvious `connect(id)` throws `device-not-found` before it has
  // created a promise, so `transport.connect(id).catch(show)` never sees it and
  // the UI shows nothing while the device silently fails. A test that only
  // asserts "it threw" passes over both, so each of these asserts the CALL
  // itself does not throw and the promise rejects.
  const unknown = 'not-a-device-this-transport-issued';

  it.each([
    ['connect', (t: SensorTransport) => t.connect(unknown as never)],
    ['disconnect', (t: SensorTransport) => t.disconnect(unknown as never)],
    ['subscribe', (t: SensorTransport) => t.subscribe(unknown as never, 'power', () => undefined)],
  ])('%s rejects rather than throwing', async (_name, call) => {
    const { transport } = build();
    let promise: Promise<unknown> | undefined;
    expect(() => {
      promise = call(transport);
    }).not.toThrow();
    await expect(promise).rejects.toSatisfy(isSensorError);
  });

  it('connectionState is the one method that MAY throw, because it is synchronous', () => {
    // Deliberately different, and stated so nobody "fixes" it: the interface
    // makes it synchronous because a device list asks for every row on every
    // frame, and a promise per row would be a promise per row.
    const { transport } = build();
    expect(() => transport.connectionState(unknown as never)).toThrow();
  });
});

describe('known devices', () => {
  it('is empty before anything has been chosen', async () => {
    await expect(build().transport.knownDevices()).resolves.toEqual([]);
  });

  it('returns a device chosen earlier, so a reconnect costs no chooser', async () => {
    const { transport } = build();
    await transport.discover({ capabilities: [] });
    const known = await transport.knownDevices();
    expect(known.map((one) => one.identity.id)).toEqual([SCRIPTED_DEVICE.deviceId]);
  });
});

describe('#2669 — sensors remembered from an earlier session', () => {
  const STRAP = 'C4:7C:8D:6A:00:01';

  /** A transport opened as the app opens, with these remembered. */
  const reopened = (
    remembered: () => readonly CapacitorRememberedDevice[],
    stack: ScriptedStack = {},
  ) => {
    const plugin = scriptedPort(stack);
    const transport = createCapacitorTransport({
      platform: 'android',
      plugin,
      profiles: [compositeProfile],
      now: () => AT,
      remembered,
    });
    return { plugin, transport };
  };

  it('reaches a remembered sensor after a restart with no chooser, initialising first', async () => {
    const { plugin, transport } = reopened(() => [
      { id: STRAP, name: 'Assioma', capabilities: ['power'] },
    ]);

    const [device, ...rest] = await transport.knownDevices();
    expect(rest).toEqual([]);
    // ⚠️ The guard `knownDevices` used to decline: this is the session's
    // first plugin call, and without `initialize` first the plugin refuses it.
    expect(plugin.calls).toEqual(['initialize', `getDevices:${STRAP}`]);
    if (device === undefined) throw new Error('nothing was known');

    await transport.connect(device.identity.id);
    expect(transport.connectionState(device.identity.id)).toBe('connected');
    const read: number[] = [];
    await transport.subscribe(device.identity.id, 'power', (measurement) => {
      read.push(measurement.power);
    });
    plugin.notify(POWER_SERVICE, POWER_CHARACTERISTIC, EMPTY_VALUE);
    expect(read).toEqual([220]);
    expect(plugin.calls).not.toContain('requestDevice');
  });

  it('keeps the name it was paired with, since Android answers an address and nothing else', async () => {
    const { transport } = reopened(() => [{ id: STRAP, name: 'Assioma', capabilities: ['power'] }]);
    const known = await transport.knownDevices();
    expect(known.map((one) => one.name)).toEqual(['Assioma']);
  });

  it('gives it the capabilities it was paired for, not every profile’s', async () => {
    // Adopted with none, a sensor paired for power alone would be handed
    // cadence too, and subscribe to a service it may not serve.
    const { transport } = reopened(() => [{ id: STRAP, name: 'Assioma', capabilities: ['power'] }]);
    const [device] = await transport.knownDevices();
    expect([...(device?.capabilities ?? [])]).toEqual(['power']);
  });

  it('counts a remembered sensor against the budget only once something is done with it', async () => {
    const remembered = [1, 2, 3, 4, 5].map((n) => ({
      id: `C4:7C:8D:6A:00:0${String(n)}`,
      name: `Sensor ${String(n)}`,
      capabilities: ['power'] as const,
    }));
    const { transport } = reopened(() => remembered);
    const known = await transport.knownDevices();
    expect(known).toHaveLength(5);
    const outcomes: string[] = [];
    for (const device of known) {
      await transport.connect(device.identity.id).then(
        () => outcomes.push('ok'),
        (error: unknown) => outcomes.push((error as { code?: string }).code ?? String(error)),
      );
    }
    // Five remembered, three reached: the budget counts what is used.
    expect(outcomes).toEqual([
      'ok',
      'ok',
      'ok',
      'connection-budget-exceeded',
      'connection-budget-exceeded',
    ]);
  });

  it('stops issuing a remembered sensor the moment it is forgotten, before it was ever used', async () => {
    let remembered: readonly CapacitorRememberedDevice[] = [
      { id: STRAP, name: 'Assioma', capabilities: ['power'] },
    ];
    const { transport } = reopened(() => remembered);
    const [device] = await transport.knownDevices();
    if (device === undefined) throw new Error('nothing was known');
    await transport.forget(device.identity.id);
    remembered = [];

    expect(() => transport.connectionState(device.identity.id)).toThrow(
      expect.objectContaining({ code: 'device-not-found' }),
    );
    await expect(transport.knownDevices()).resolves.toEqual([]);
  });

  it('does not offer a device chosen this session again once it is forgotten', async () => {
    // The conformance rule (`simulator/conformance.ts`): a forgotten id is not
    // among the known devices. `seen` used to keep it, which was harmless
    // only while nothing could connect to what `knownDevices` returned.
    const { transport, device } = await connected();
    await transport.forget(device.identity.id);
    await expect(transport.knownDevices()).resolves.toEqual([]);
  });
});

/**
 * An initialisation that is received and never answered (#322).
 *
 * ⚠️ **Not a rejection, and the difference is the whole issue.** Every test
 * above that exercises a failing `initialize()` gives it an error to reject
 * with, and every caller in this transport has an error path for one. What was
 * measured on a Pixel Tablet is a plugin that received the bridge call and then
 * threw inside its own permission callback, so `PluginCall.resolve()` was never
 * reached and nothing came back at all. `initializeNeverAnswers` is that, and
 * `testing.ts` says why a long delay would not do.
 *
 * What this half owes is narrow and worth stating: the rider-facing bound is
 * `apps/web/src/support`'s, and nothing here gives up on anything. All that is
 * asserted below is that a **later** caller is not attached to the dead promise,
 * because that is what turned the screen's "Check again" into a control that
 * could not work.
 */
describe('an initialisation that never answers is not shared for ever (#322)', () => {
  /**
   * Let every pending promise chain drain.
   *
   * ⚠️ A macrotask rather than `await Promise.resolve()`. Counting microtasks
   * is how an assertion ends up pinned to the number of `await`s between here
   * and the plugin instead of to the behaviour: replacing the silent stack with
   * one that answers immediately then leaves these tests green, because the
   * answer had not arrived *yet* rather than because it never would. Measured —
   * that mutation survived until this helper replaced the microtask turns.
   */
  const flush = async (): Promise<void> => {
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });
  };

  /** The transport with a scheduler this test fires by hand. */
  const withHandScheduler = (stack: ScriptedStack) => {
    const deadlines: (() => void)[] = [];
    const plugin = scriptedPort(stack);
    const transport: SensorTransport = createCapacitorTransport({
      platform: 'android',
      plugin,
      profiles: [compositeProfile],
      now: () => AT,
      schedule: (callback) => {
        deadlines.push(callback);
        return () => {
          const index = deadlines.indexOf(callback);
          if (index >= 0) {
            deadlines.splice(index, 1);
          }
        };
      },
    });
    return {
      plugin,
      transport,
      /** Let the sharing window expire, as an unanswered call does. */
      expire: () => {
        for (const deadline of [...deadlines]) {
          deadline();
        }
      },
      /** Deadlines still armed. A settled initialisation leaves none. */
      armed: () => deadlines.length,
    };
  };

  it('hands a later caller a FRESH initialisation rather than the dead one', async () => {
    // The defect in one assertion. Before this, the second read attached to the
    // first promise, which could never resolve, so a rider pressing "Check
    // again" was pressing a control wired to nothing.
    const { plugin, transport, expire } = withHandScheduler({ initializeNeverAnswers: true });

    void transport.availability();
    await flush();
    // Nothing follows the `initialize`, because nothing can: `isEnabled` is
    // behind an await that will never resume.
    expect(plugin.calls).toEqual(['initialize']);

    expire();

    void transport.availability();
    await flush();
    expect(plugin.calls).toEqual(['initialize', 'initialize']);
  });

  it('still shares it with a caller that arrives INSIDE the window', async () => {
    // The #230 property this must not break: two callers racing cost one
    // platform call. A window that forgot immediately would re-ask the platform
    // on every concurrent pairing, and on Android that is a second prompt.
    const { plugin, transport } = withHandScheduler({ initializeNeverAnswers: true });

    void transport.availability();
    void transport.availability();
    await flush();
    expect(plugin.calls).toEqual(['initialize']);
  });

  it('does not give up on the caller that is already waiting', async () => {
    // ⚠️ The window stops SHARING; it does not reject. A rejection here would
    // be classified by `initializationError` and rendered by `availability()`
    // as `unsupported` — the one screen that offers no retry at all — so a
    // silent plugin would be reported as a phone with no Bluetooth radio.
    const { transport, expire } = withHandScheduler({ initializeNeverAnswers: true });

    let settled: unknown = 'still waiting';
    void transport.availability().then(
      (value) => {
        settled = value;
      },
      (error: unknown) => {
        settled = error;
      },
    );

    expire();
    await flush();
    expect(settled).toBe('still waiting');
  });

  it('answers normally once the plugin starts answering again', async () => {
    // The recovery a rider's second press actually takes: the window has
    // expired, the retry reaches the plugin, and the plugin — in a fresh call,
    // which #322 measured to be the case that works — answers.
    let mute = true;
    const plugin = scriptedPort();
    const transport: SensorTransport = createCapacitorTransport({
      platform: 'android',
      plugin: {
        ...plugin,
        initialize: async (): Promise<void> => {
          if (mute) {
            return new Promise<void>(() => undefined);
          }
          return plugin.initialize();
        },
      },
      profiles: [compositeProfile],
      now: () => AT,
      // Zero-length window, fired synchronously: this test is about what the
      // retry reaches, not about when.
      schedule: (callback) => {
        callback();
        return () => undefined;
      },
    });

    void transport.availability();
    await flush();
    mute = false;
    await expect(transport.availability()).resolves.toEqual({ kind: 'available' });
  });

  it('leaves no deadline armed once an initialisation has settled', async () => {
    // A timer per caller is the cheap way to arm this, and the cost of getting
    // the cancellation wrong is a stray timer on every successful pairing —
    // which in a WebView is a wake-up the phone does not need.
    const { transport, expire, armed } = withHandScheduler({});
    await transport.availability();
    expect(armed()).toBe(0);

    // And an expiry after a successful initialisation cannot un-memoise it:
    // there is nothing left to fire.
    expire();
    await transport.availability();
  });

  it('does not clear a REPLACEMENT initialisation when the old window expires', async () => {
    // The `initializing === pending` guard, and the sequence that needs it.
    // Two callers share one hung initialisation and each arms its own window.
    // The FIRST window expires and stops the sharing; a third caller starts a
    // fresh initialisation, which answers. Then the second window — still armed
    // against a promise nobody is sharing any more — fires. Without the guard
    // it throws the healthy initialisation away, costing another platform call
    // and, on Android, another permission prompt.
    let mute = true;
    const plugin = scriptedPort();
    const deadlines: (() => void)[] = [];
    const transport: SensorTransport = createCapacitorTransport({
      platform: 'android',
      plugin: {
        ...plugin,
        initialize: async (): Promise<void> => {
          if (mute) {
            return new Promise<void>(() => undefined);
          }
          return plugin.initialize();
        },
      },
      profiles: [compositeProfile],
      now: () => AT,
      schedule: (callback) => {
        deadlines.push(callback);
        return () => {
          const index = deadlines.indexOf(callback);
          if (index >= 0) {
            deadlines.splice(index, 1);
          }
        };
      },
    });

    void transport.availability();
    void transport.availability();
    await flush();
    expect(deadlines).toHaveLength(2);
    const [first, second] = deadlines;

    first?.();
    mute = false;
    await expect(transport.availability()).resolves.toEqual({ kind: 'available' });
    expect(plugin.calls.filter((call) => call === 'initialize')).toHaveLength(1);

    second?.();
    await transport.availability();
    expect(plugin.calls.filter((call) => call === 'initialize')).toHaveLength(1);
  });

  it('does not clear a LATER initialisation when the dead one finally rejects', async () => {
    // The `initializing === pending` guard in the CATCH, and the sequence that
    // needs it. It is a different sequence from the one above: there the stale
    // deadline fires against a replaced memo, here the stale *promise* settles
    // against one — and only a rejection reaches this branch, so a test of the
    // deadline cannot reach it.
    //
    // ⚠️ A late rejection is not hypothetical on the device #322 was reported
    // from. The plugin threw inside its own permission callback; a throw that
    // the bridge eventually maps to a rejection is an answer arriving after
    // everybody has moved on, and Android's own permission dialog can hold the
    // first `initialize()` open for as long as a rider takes to read it.
    // Clearing the memo unconditionally there discards a healthy, settled
    // initialisation that a second caller has already paid for, so the next
    // caller pays a third platform call and, on Android, a third permission
    // prompt.
    let initializeCalls = 0;
    let rejectTheDeadOne: ((error: unknown) => void) | undefined;
    const plugin = scriptedPort();
    const deadlines: (() => void)[] = [];
    const transport: SensorTransport = createCapacitorTransport({
      platform: 'android',
      plugin: {
        ...plugin,
        initialize: async (): Promise<void> => {
          initializeCalls += 1;
          if (initializeCalls === 1) {
            // Hung, and answerable by this test rather than never — the one
            // thing `initializeNeverAnswers` deliberately cannot do.
            return new Promise<void>((_resolve, reject) => {
              rejectTheDeadOne = reject;
            });
          }
          return plugin.initialize();
        },
      },
      profiles: [compositeProfile],
      now: () => AT,
      schedule: (callback) => {
        deadlines.push(callback);
        return () => {
          const index = deadlines.indexOf(callback);
          if (index >= 0) {
            deadlines.splice(index, 1);
          }
        };
      },
    });

    void transport.availability();
    await flush();
    expect(initializeCalls).toBe(1);

    // The window gives up on sharing the hung call, and a second caller — the
    // rider's "Check again" — starts one that answers.
    for (const deadline of [...deadlines]) {
      deadline();
    }
    await expect(transport.availability()).resolves.toEqual({ kind: 'available' });
    expect(initializeCalls).toBe(2);

    // Only now does the dead call answer, and a rejection is the only answer
    // that reaches the catch at all.
    rejectTheDeadOne?.(new Error(NOT_INITIALIZED_MESSAGE));
    await flush();

    // Still two. Without the guard this is three: the late rejection forgets
    // the healthy initialisation and the next caller re-asks the platform.
    await expect(transport.availability()).resolves.toEqual({ kind: 'available' });
    expect(initializeCalls).toBe(2);
  });
});

describe('#3713 — nothing is read, written or subscribed before service discovery finishes', () => {
  /** Let every pending promise chain drain. @see the #322 block's `flush` */
  const flush = async (): Promise<void> => {
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });
  };

  /** A promise the test settles by hand: the discovery Android is still running. */
  const deferred = () => {
    let settle: () => void = () => undefined;
    const promise = new Promise<void>((resolve) => {
      settle = resolve;
    });
    return { promise, settle };
  };

  /** The transport with a scheduler this test fires by hand. */
  const handScheduled = (
    stack: ScriptedStack,
    platform: 'android' | 'ios' = 'android',
    profiles: readonly GattProfile[] = [compositeProfile],
  ) => {
    const deadlines: { readonly fire: () => void; readonly after: Seconds }[] = [];
    const plugin = scriptedPort(stack);
    const transport: SensorTransport = createCapacitorTransport({
      platform,
      plugin,
      profiles,
      now: () => AT,
      schedule: (callback, after) => {
        const entry = { fire: callback, after };
        deadlines.push(entry);
        return () => {
          const index = deadlines.indexOf(entry);
          if (index >= 0) {
            deadlines.splice(index, 1);
          }
        };
      },
    });
    return { plugin, transport, deadlines };
  };

  it('the scripted plugin answers a read before discovery as the tablet did', async () => {
    // The double is the reproduction: `connect` has resolved, the table has not.
    const discovery = deferred();
    const plugin = scriptedPort({ discoveryWaitsFor: discovery.promise });
    await plugin.initialize();
    await plugin.connect(SCRIPTED_DEVICE.deviceId, () => undefined);
    await expect(
      plugin.read(SCRIPTED_DEVICE.deviceId, POWER_SERVICE, POWER_FEATURE),
    ).rejects.toThrowError(CHARACTERISTIC_NOT_FOUND_MESSAGE);
    await expect(
      plugin.startNotifications(
        SCRIPTED_DEVICE.deviceId,
        POWER_SERVICE,
        POWER_CHARACTERISTIC,
        () => undefined,
      ),
    ).rejects.toThrowError(CHARACTERISTIC_NOT_FOUND_MESSAGE);
    await expect(
      plugin.write(SCRIPTED_DEVICE.deviceId, POWER_SERVICE, POWER_CHARACTERISTIC, EMPTY_VALUE),
    ).rejects.toThrowError(CHARACTERISTIC_NOT_FOUND_MESSAGE);
    // A write refused for want of a table never reached the trainer.
    expect(plugin.writes).toEqual([]);
    discovery.settle();
    await flush();
    await expect(
      plugin.write(SCRIPTED_DEVICE.deviceId, POWER_SERVICE, POWER_CHARACTERISTIC, EMPTY_VALUE),
    ).resolves.toBeUndefined();
  });

  it('waits for discovery before the Feature read and the first subscription', async () => {
    const discovery = deferred();
    const feature = new DataView(new Uint8Array([0]).buffer);
    const { plugin, transport } = handScheduled(
      {
        discoveryWaitsFor: discovery.promise,
        reads: { [`${POWER_SERVICE}|${POWER_FEATURE}`]: feature },
      },
      'android',
      [describingProfile],
    );
    const device = await transport.discover({ capabilities: [] });
    const readings: unknown[] = [];

    // What the ride controller does: connect, then subscribe at once.
    const paired = transport.connect(device.identity.id).then(async () =>
      transport.subscribe(device.identity.id, 'power', (reading) => {
        readings.push(reading.power);
      }),
    );
    await flush();
    // Still waiting on discovery: no read and no notification was asked for.
    expect(plugin.calls.filter((call) => /^(read|startNotifications):/.test(call))).toEqual([]);
    expect(transport.connectionState(device.identity.id)).toBe('connecting');

    discovery.settle();
    await expect(paired).resolves.toBeTypeOf('function');

    const order = plugin.calls.filter((call) =>
      /^(connect|discoverServices|read|startNotifications):/.test(call),
    );
    expect(order).toEqual([
      `connect:${SCRIPTED_DEVICE.deviceId}`,
      `discoverServices:${SCRIPTED_DEVICE.deviceId}`,
      `read:${POWER_SERVICE}|${POWER_FEATURE}`,
      `startNotifications:${POWER_SERVICE}|${POWER_CHARACTERISTIC}`,
    ]);
    // The Feature read reached the device, so its answer narrowed the list.
    expect([...device.capabilities]).toEqual(['power']);
    plugin.notify(POWER_SERVICE, POWER_CHARACTERISTIC, EMPTY_VALUE);
    expect(readings).toEqual([watts(220)]);
  });

  it('retries a failed discovery once, silently, and connects', async () => {
    const { plugin, transport } = handScheduled({ discoveryFailures: 1 });
    const device = await transport.discover({ capabilities: [] });
    await transport.connect(device.identity.id);
    expect(transport.connectionState(device.identity.id)).toBe('connected');
    expect(plugin.calls.filter((call) => call.startsWith('discoverServices:'))).toHaveLength(2);
  });

  it('reports services-unresolved after the retry fails too, lets the link go, and can be tried again', async () => {
    const { plugin, transport } = handScheduled({ discoveryFailures: 2 });
    const device = await transport.discover({ capabilities: [] });
    const failure = await transport.connect(device.identity.id).then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(isSensorError(failure, 'services-unresolved')).toBe(true);
    // Ours, not the plugin's: the plugin's words stay on `cause`.
    expect((failure as Error).message).not.toContain('Service discovery failed');
    expect(plugin.calls.filter((call) => call.startsWith('discoverServices:'))).toHaveLength(2);
    // The GATT link is let go, so the trainer is not held by a link nobody uses.
    expect(plugin.calls.at(-1)).toBe(`disconnect:${SCRIPTED_DEVICE.deviceId}`);
    expect(transport.connectionState(device.identity.id)).toBe('disconnected');
    // Nothing was read or subscribed against a table that was never listed.
    expect(plugin.calls.some((call) => /^(read|startNotifications):/.test(call))).toBe(false);

    // The next press goes through: the double's failures are spent.
    await transport.connect(device.identity.id);
    expect(transport.connectionState(device.identity.id)).toBe('connected');
  });

  it('bounds a discovery the plugin never answers, retries once, then gives up', async () => {
    const { plugin, transport, deadlines } = handScheduled({
      neverAnswers: new Set(['discoverServices']),
    });
    const device = await transport.discover({ capabilities: [] });
    let settled: unknown = 'pending';
    void transport.connect(device.identity.id).then(
      () => {
        settled = 'connected';
      },
      (error: unknown) => {
        settled = error;
      },
    );
    await flush();
    expect(deadlines.map((one) => one.after)).toEqual([DISCOVERY_DEADLINE]);
    deadlines.shift()?.fire();
    await flush();
    // The silent retry, with its own bound.
    expect(plugin.calls.filter((call) => call.startsWith('discoverServices:'))).toHaveLength(2);
    expect(settled).toBe('pending');
    expect(deadlines).toHaveLength(1);
    deadlines.shift()?.fire();
    await flush();
    expect(isSensorError(settled, 'services-unresolved')).toBe(true);
    expect(transport.connectionState(device.identity.id)).toBe('disconnected');
  });

  it('leaves no deadline armed once discovery has answered', async () => {
    const { transport, deadlines } = handScheduled({});
    const device = await transport.discover({ capabilities: [] });
    await transport.connect(device.identity.id);
    expect(deadlines).toEqual([]);
  });

  it('bounds discovery above the plugin’s own five seconds, so the plugin answers first', () => {
    expect(DISCOVERY_DEADLINE).toBeGreaterThan(5);
  });

  it('asks nothing more on iOS, where connect already waits for every characteristic', async () => {
    const { plugin, transport } = handScheduled({}, 'ios');
    const device = await transport.discover({ capabilities: [] });
    await transport.connect(device.identity.id);
    expect(plugin.calls.some((call) => call.startsWith('discoverServices:'))).toBe(false);
  });
});
