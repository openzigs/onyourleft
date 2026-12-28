// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * The Devices screen in the iOS app, with and without Apple's accessory sheet.
 *
 * ⚠️ Since #5031 (ADR 0120) the app declares no AccessorySetupKit key, so the
 * sheet is available on no iOS and the last describe is what a rider meets. The
 * others hold the sheet's code, which is off, to #3604 and ADR 0111:
 * *Pair a …* opens Apple's accessory sheet for that kind; *Can't find your …?*
 * opens the plugin's own list; and the notice
 * does not call Bluetooth off before the first accessory is set up.
 *
 * Built as `main.tsx` §`buildPlatform` builds the iOS app: the real Capacitor
 * transport on the iOS traits, with the real accessory sheet over a scripted
 * Swift plugin, the real shell support, the real ride controller and the real
 * Devices screen. Only the two native plugins are scripted.
 */

import { unixSeconds } from '@onyourleft/domain';
import {
  createAccessorySheet,
  createCapacitorTransport,
  mayShowDeviceList,
  permissionNotice,
} from '@onyourleft/mobile';
import {
  scriptedPage,
  scriptedPort,
  scriptedSheetPlugin,
  type ScriptedAccessoryPlugin,
  type ScriptedPort,
  type ScriptedSheet,
  type ScriptedStack,
} from '@onyourleft/mobile/testing';
import { createIndoorBikeDataProfile, heartRateProfile } from '@onyourleft/sensors/protocol';
import { athleteId, recordingSessionId } from '@onyourleft/store';
import { afterEach, describe, expect, it } from 'vitest';

import { createRideController, type RideController } from '../ride/controller';
import { cannotFindWords, SHEET_OR_LIST } from '../ride/SensorPairing';
import type { CapabilityProbe } from '../support/bluetooth-support';
import { capacitorShellSupport } from '../support/shell-support';
import { activateWithKeyboard, mount, settle, type Mounted } from '../testing/mount';

import { DevicesView } from './DevicesView';

const WEBVIEW: CapabilityProbe = { bluetooth: undefined, secureContext: true };

const STRAP = '6B1D2C3E-4F50-4A61-8B72-93A4B5C6D7E8';

let mounted: Mounted | undefined;
let controller: RideController | undefined;

afterEach(() => {
  controller?.dispose();
  controller = undefined;
  mounted?.unmount();
  mounted = undefined;
});

/** The iOS app's platform, over the two scripted plugins. */
async function iosApp(
  sheet: ScriptedSheet = {},
  stack: ScriptedStack = {},
): Promise<{ readonly plugin: ScriptedPort; readonly accessories: ScriptedAccessoryPlugin }> {
  const plugin = scriptedPort(stack);
  const accessories = scriptedSheetPlugin(sheet);
  const accessorySheet = createAccessorySheet(accessories, scriptedPage());
  const listChooser = await accessorySheet.available();
  const transport = createCapacitorTransport({
    platform: 'ios',
    plugin,
    profiles: [createIndoorBikeDataProfile(), heartRateProfile],
    now: () => unixSeconds(0),
    accessorySheet,
  });
  const port = capacitorShellSupport(
    {
      availability: async () => transport.availability(),
      notice: (availability) => permissionNotice(availability, 'ios'),
      mayShowDeviceList,
    },
    'ios',
  );
  controller = createRideController({
    transport,
    store: {
      putRecordingSession: (record) => Promise.resolve(record.id),
      appendRecordingChunk: () => Promise.resolve(0),
      readRecordingSessions: () => Promise.resolve({ sessions: [], unreadable: [] }),
      recoverRecording: () => Promise.resolve(undefined),
      deleteRecordingSession: () => Promise.resolve(false),
    },
    athleteId: athleteId('ios'),
    newSessionId: () => recordingSessionId('ios-ride'),
    now: () => unixSeconds(0),
  });
  mounted = await mount(
    <DevicesView
      capabilities={WEBVIEW}
      shell={port}
      controller={controller}
      listChooser={listChooser}
    />,
  );
  await settle();
  return { plugin, accessories };
}

function button(label: string): HTMLButtonElement {
  const found = [...document.querySelectorAll('button')].find(
    (each) => each.textContent?.trim() === label,
  );
  if (found === undefined) throw new Error(`no button labelled "${label}"`);
  return found;
}

const labels = (): string[] =>
  [...document.querySelectorAll('button')].map((each) => each.textContent?.trim() ?? '');

describe('#3604 — where the sheet is on: Apple’s sheet, and the list behind it', () => {
  it('pairs a heart rate strap through Apple’s sheet from its own Pair button', async () => {
    const { plugin, accessories } = await iosApp({ sets: [{ id: STRAP, name: 'Strap' }] });
    await activateWithKeyboard(button('Pair a heart rate strap'));
    await settle();

    expect(accessories.kinds).toEqual([['heart-rate']]);
    expect(plugin.calls).not.toContain('requestDevice');
    expect(plugin.calls).toContain(`connect:${STRAP}`);
    expect(document.body.textContent).toContain('Strap: Connected');
  });

  it('pairs through the plugin’s list from Can’t find your heart rate strap?', async () => {
    const { plugin, accessories } = await iosApp(
      { sets: [{ id: STRAP }] },
      { chooses: { deviceId: STRAP, name: 'Listed strap' } },
    );
    await activateWithKeyboard(button(cannotFindWords('Heart rate strap')));
    await settle();

    expect(plugin.calls).toContain('requestDevice');
    expect(accessories.calls).not.toContain('showPicker');
    expect(document.body.textContent).toContain('Listed strap: Connected');
  });

  it('offers Can’t find on every kind, named for it, and says what the two ways are', async () => {
    await iosApp();
    for (const kind of [
      'Smart trainer',
      'Heart rate strap',
      'Power meter',
      'Speed or cadence sensor',
    ]) {
      expect(labels()).toContain(cannotFindWords(kind));
    }
    expect(cannotFindWords('Smart trainer')).toBe("Can't find your smart trainer?");
    expect(document.body.textContent).toContain(SHEET_OR_LIST);
  });

  it('does not say Bluetooth is off before the first accessory is set up', async () => {
    await iosApp({ accessories: [] }, { enabled: false });
    expect(document.body.textContent).not.toContain('Bluetooth is switched off');
    expect(labels()).toContain('Pair a smart trainer');
  });
});

describe('#5031 — no sheet, on every iOS: the app’s own list alone', () => {
  it('pairs a smart trainer through the plugin’s list from its own Pair button', async () => {
    const { plugin, accessories } = await iosApp(
      { available: false },
      { chooses: { deviceId: STRAP, name: 'Listed trainer' } },
    );
    await activateWithKeyboard(button('Pair a smart trainer'));
    await settle();
    expect(plugin.calls).toContain('requestDevice');
    expect(accessories.calls).toEqual(['activate']);
    expect(document.body.textContent).toContain('Listed trainer: Connected');
  });

  it('says Bluetooth is off when it is off', async () => {
    await iosApp({ available: false }, { enabled: false });
    expect(document.body.textContent).toContain('Bluetooth is switched off');
  });

  it('pairs through the plugin’s list and offers no Can’t find button', async () => {
    const { plugin, accessories } = await iosApp(
      { available: false },
      { chooses: { deviceId: STRAP, name: 'Listed strap' } },
    );
    expect(labels().some((label) => label.startsWith('Can'))).toBe(false);
    expect(document.body.textContent).not.toContain(SHEET_OR_LIST);

    await activateWithKeyboard(button('Pair a heart rate strap'));
    await settle();
    expect(plugin.calls).toContain('requestDevice');
    expect(accessories.calls).not.toContain('showPicker');
    expect(document.body.textContent).toContain('Listed strap: Connected');
  });
});
