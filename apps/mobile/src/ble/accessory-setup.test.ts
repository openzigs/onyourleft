// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #3604: Apple's accessory sheet on iOS 18 and later, the plugin's list as
 * the fallback, and the foreground rule — through the module and through the
 * transport the iOS app builds, with the plugins scripted.
 */

import { unixSeconds } from '@onyourleft/domain';
import { isSensorError, type SensorTransport } from '@onyourleft/sensors';
import {
  createCyclingPowerProfile,
  createCyclingSpeedCadenceProfile,
  createIndoorBikeDataProfile,
  CYCLING_POWER_SERVICE,
  CYCLING_SPEED_CADENCE_SERVICE,
  FITNESS_MACHINE_SERVICE,
  HEART_RATE_SERVICE,
  heartRateProfile,
} from '@onyourleft/sensors/protocol';
import { metres } from '@onyourleft/domain';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  ACCESSORY_ACTIVATE_DEADLINE_MILLISECONDS,
  accessoryKindsFor,
  createAccessorySheet,
  type AccessoryDescription,
  type AccessorySetupPlugin,
} from './accessory-setup';
import {
  scriptedPage,
  scriptedPort,
  scriptedSheetPlugin,
  type ScriptedSheet,
  type ScriptedStack,
} from './testing';
import { createCapacitorTransport } from './transport';

const AT = unixSeconds(1_757_000_000);

/** A CoreBluetooth identifier, what `ASAccessory.bluetoothIdentifier` gives. */
const TRAINER = '0A1B2C3D-4E5F-4061-8273-94A5B6C7D8E9';
const STRAP = '6B1D2C3E-4F50-4A61-8B72-93A4B5C6D7E8';

const codeOf = async (promise: Promise<unknown>): Promise<string> => {
  try {
    await promise;
  } catch (error) {
    return isSensorError(error) ? error.code : `not a SensorError: ${String(error)}`;
  }
  return 'resolved';
};

describe('#3604 — which kinds the sheet lists for a request’s services', () => {
  it('maps each declared service to its kind, once, and drops any other', () => {
    expect(
      accessoryKindsFor([
        FITNESS_MACHINE_SERVICE,
        HEART_RATE_SERVICE.toUpperCase(),
        CYCLING_POWER_SERVICE,
        CYCLING_SPEED_CADENCE_SERVICE,
        FITNESS_MACHINE_SERVICE,
        'd273f680-d548-419d-b9d1-fa0472345229',
      ]),
    ).toEqual(['fitness-machine', 'heart-rate', 'cycling-power', 'cycling-speed-cadence']);
  });
});

describe('#3604 — the sheet module', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('is available only when the Swift says so, asked once', async () => {
    const plugin = scriptedSheetPlugin({ available: true });
    const sheet = createAccessorySheet(plugin, scriptedPage());
    await expect(sheet.available()).resolves.toBe(true);
    await expect(sheet.available()).resolves.toBe(true);
    expect(plugin.calls).toEqual(['activate']);

    // iOS 17, or a build with no AccessorySetupKit keys.
    const old = createAccessorySheet(scriptedSheetPlugin({ available: false }), scriptedPage());
    await expect(old.available()).resolves.toBe(false);
  });

  it('is not available when the Swift does not answer in time, so the list is used', async () => {
    vi.useFakeTimers();
    const sheet = createAccessorySheet(scriptedSheetPlugin({ available: 'never' }), scriptedPage());
    const answer = sheet.available();
    await vi.advanceTimersByTimeAsync(ACCESSORY_ACTIVATE_DEADLINE_MILLISECONDS);
    await expect(answer).resolves.toBe(false);
  });

  it('answers with the accessory the rider set up, under its CoreBluetooth identifier', async () => {
    const plugin = scriptedSheetPlugin({ sets: [{ id: TRAINER, name: 'Smart trainer' }] });
    const sheet = createAccessorySheet(plugin, scriptedPage());
    await expect(sheet.choose(['fitness-machine'])).resolves.toEqual({
      deviceId: TRAINER,
      name: 'Smart trainer',
    });
    expect(plugin.kinds).toEqual([['fitness-machine']]);
  });

  it('reads a sheet closed with nothing set up, or cancelled, as no device chosen', async () => {
    const closed = createAccessorySheet(scriptedSheetPlugin({ sets: [undefined] }), scriptedPage());
    expect(await codeOf(closed.choose(['heart-rate']))).toBe('no-device-selected');
    const failed = createAccessorySheet(
      scriptedSheetPlugin({ rejectsWith: 'failed' }),
      scriptedPage(),
    );
    expect(await codeOf(failed.choose(['heart-rate']))).toBe('no-device-selected');
  });

  it('opens no sheet while the app is not in the foreground', async () => {
    const plugin = scriptedSheetPlugin({ sets: [{ id: STRAP }] });
    const page = scriptedPage('hidden');
    const sheet = createAccessorySheet(plugin, page);
    expect(await codeOf(sheet.choose(['heart-rate']))).toBe('user-gesture-required');
    expect(plugin.calls).not.toContain('showPicker');

    page.become('visible');
    await expect(sheet.choose(['heart-rate'])).resolves.toEqual({ deviceId: STRAP });
  });

  it('after a sheet refused as not active, asks again on the next press with no visibilitychange', async () => {
    // The Swift answers `restricted` for 550 and while the app is merely
    // inactive (Control Center, a banner), when WKWebView fires no
    // `visibilitychange`. The page reads visible throughout.
    const refusals = ['restricted'];
    const plugin: AccessorySetupPlugin & { asked: number } = {
      ...scriptedSheetPlugin(),
      asked: 0,
      showPicker() {
        plugin.asked += 1;
        const code = refusals.shift();
        return code === undefined
          ? Promise.resolve({ accessory: { id: STRAP } })
          : Promise.reject(Object.assign(new Error('refused'), { code }));
      },
    };
    const sheet = createAccessorySheet(plugin, scriptedPage('visible'));
    expect(await codeOf(sheet.choose(['heart-rate']))).toBe('user-gesture-required');
    expect(plugin.asked).toBe(1);

    await expect(sheet.choose(['heart-rate'])).resolves.toEqual({ deviceId: STRAP });
    expect(plugin.asked).toBe(2);
  });

  it('opens no second sheet while one is up', async () => {
    let answer: (value: { accessory?: AccessoryDescription }) => void = () => undefined;
    const plugin: AccessorySetupPlugin = {
      ...scriptedSheetPlugin(),
      showPicker: () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    };
    const sheet = createAccessorySheet(plugin, scriptedPage());
    const first = sheet.choose(['heart-rate']);
    expect(await codeOf(sheet.choose(['heart-rate']))).toBe('user-gesture-required');
    answer({ accessory: { id: STRAP } });
    await expect(first).resolves.toEqual({ deviceId: STRAP });
  });

  it('counts the accessories set up, and none where the sheet is not available', async () => {
    const set = createAccessorySheet(
      scriptedSheetPlugin({ accessories: [{ id: STRAP }] }),
      scriptedPage(),
    );
    await expect(set.count()).resolves.toBe(1);
    const old = createAccessorySheet(
      scriptedSheetPlugin({ available: false, accessories: [{ id: STRAP }] }),
      scriptedPage(),
    );
    await expect(old.count()).resolves.toBe(0);
  });
});

/** The iOS transport, with the sheet, over the real ride profiles. */
function onIos(sheetScript: ScriptedSheet = {}, stack: ScriptedStack = {}) {
  const plugin = scriptedPort(stack);
  const accessories = scriptedSheetPlugin(sheetScript);
  const page = scriptedPage();
  const transport: SensorTransport = createCapacitorTransport({
    platform: 'ios',
    plugin,
    profiles: [
      createIndoorBikeDataProfile(),
      createCyclingPowerProfile(),
      createCyclingSpeedCadenceProfile({ wheelCircumference: metres(2.1) }),
      heartRateProfile,
    ],
    now: () => AT,
    accessorySheet: createAccessorySheet(accessories, page),
  });
  return { plugin, accessories, page, transport };
}

/** The ride controller's trainer request (`PAIRING_ROLE_CAPABILITIES`). */
const TRAINER_REQUEST = ['power', 'cadence', 'speed', 'trainer-control'] as const;

describe('#3604 — the iOS transport pairs through Apple’s sheet on iOS 18 and later', () => {
  it('opens the sheet for the trainer alone, not the plugin’s list, and hands its identifier to the plugin', async () => {
    const { plugin, accessories, transport } = onIos({
      sets: [{ id: TRAINER, name: 'Smart trainer' }],
    });
    const device = await transport.discover({ capabilities: [...TRAINER_REQUEST] });

    expect(accessories.kinds).toEqual([['fitness-machine']]);
    expect(plugin.calls).not.toContain('requestDevice');
    // The hand-off: the identifier is the plugin's `deviceId`, retrieved
    // before anything connects to it.
    expect(String(device.identity.id)).toBe(TRAINER);
    expect(device.name).toBe('Smart trainer');
    expect(plugin.calls).toContain(`getDevices:${TRAINER}`);
    expect(device.capabilities.has('trainer-control')).toBe(true);
  });

  it('retrieves the accessory before it connects, so the plugin can reach it', async () => {
    const { plugin, transport } = onIos({ sets: [{ id: STRAP, name: 'Strap' }] });
    const device = await transport.discover({ capabilities: ['heart-rate'] });
    await transport.connect(device.identity.id);
    expect(transport.connectionState(device.identity.id)).toBe('connected');
    const retrieved = plugin.calls.indexOf(`getDevices:${STRAP}`);
    expect(retrieved).toBeGreaterThan(-1);
    expect(retrieved).toBeLessThan(plugin.calls.indexOf(`connect:${STRAP}`));
  });

  it('opens the sheet for a heart rate strap with the heart rate kind', async () => {
    const { accessories, transport } = onIos({ sets: [{ id: STRAP }] });
    await transport.discover({ capabilities: ['heart-rate'] });
    expect(accessories.kinds).toEqual([['heart-rate']]);
  });

  it('opens the plugin’s list when the rider asks for it: Can’t find your sensor?', async () => {
    const { plugin, accessories, transport } = onIos(
      { sets: [{ id: TRAINER }] },
      { chooses: { deviceId: STRAP, name: 'Strap' } },
    );
    const device = await transport.discover({ capabilities: ['heart-rate'], chooser: 'list' });
    expect(plugin.calls).toContain('requestDevice');
    expect(accessories.calls).not.toContain('showPicker');
    expect(String(device.identity.id)).toBe(STRAP);
  });

  it('opens the plugin’s list on iOS 17, where there is no sheet', async () => {
    const { plugin, accessories, transport } = onIos(
      { available: false },
      { chooses: { deviceId: STRAP, name: 'Strap' } },
    );
    await transport.discover({ capabilities: ['heart-rate'] });
    expect(plugin.calls).toContain('requestDevice');
    expect(accessories.calls).not.toContain('showPicker');
  });

  it('passes a failed hand-off on as a SensorError, never a raw bridge error', async () => {
    const { plugin, transport } = onIos(
      { sets: [{ id: STRAP, name: 'Strap' }] },
      { getDevicesRejectsWith: new Error('bridge went away') },
    );
    expect(await codeOf(transport.discover({ capabilities: ['heart-rate'] }))).toBe(
      'adapter-unavailable',
    );
    expect(plugin.calls).toContain(`getDevices:${STRAP}`);
    expect(plugin.calls).not.toContain('requestDevice');
  });

  it('passes the sheet’s refusal on, and opens no list behind it', async () => {
    const { plugin, transport } = onIos({ rejectsWith: 'restricted' });
    expect(await codeOf(transport.discover({ capabilities: ['heart-rate'] }))).toBe(
      'user-gesture-required',
    );
    expect(plugin.calls).not.toContain('requestDevice');
  });

  it('lets go of the accessory when the rider forgets the sensor', async () => {
    const { accessories, transport } = onIos({ sets: [{ id: STRAP }] });
    const device = await transport.discover({ capabilities: ['heart-rate'] });
    await transport.connect(device.identity.id);
    await transport.forget(device.identity.id);
    await vi.waitFor(() => {
      expect(accessories.calls).toContain(`remove:${STRAP}`);
    });
  });

  it('lets go of the accessory of a sensor forgotten before it connected', async () => {
    const { accessories, transport } = onIos({ sets: [{ id: STRAP }] });
    const device = await transport.discover({ capabilities: ['heart-rate'] });
    await transport.forget(device.identity.id);
    await vi.waitFor(() => {
      expect(accessories.calls).toContain(`remove:${STRAP}`);
    });
  });
});

describe('#3604 — Bluetooth is not called off before the first accessory', () => {
  it('reads available, not off, while no accessory is set up and CoreBluetooth reads off', async () => {
    const { transport } = onIos({ accessories: [] }, { enabled: false });
    await expect(transport.availability()).resolves.toEqual({ kind: 'available' });
  });

  it('reads off when an accessory is set up and CoreBluetooth still reads off', async () => {
    const { transport } = onIos({ accessories: [{ id: STRAP }] }, { enabled: false });
    await expect(transport.availability()).resolves.toEqual({ kind: 'adapter-unavailable' });
  });

  it('reads off on iOS 17, where there is no sheet, as before', async () => {
    const { transport } = onIos({ available: false }, { enabled: false });
    await expect(transport.availability()).resolves.toEqual({ kind: 'adapter-unavailable' });
  });
});
