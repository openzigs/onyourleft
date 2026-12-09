// SPDX-License-Identifier: AGPL-3.0-or-later

import type { TransportAvailability } from '@onyourleft/sensors';
import { describe, expect, it } from 'vitest';

import { mayShowDeviceList, permissionNotice } from './notice';

const ALL: readonly TransportAvailability[] = [
  { kind: 'available' },
  { kind: 'not-permitted' },
  { kind: 'adapter-unavailable' },
  { kind: 'unsupported' },
];

describe('every unavailable outcome is explained', () => {
  it('has a notice for every kind that is not available', () => {
    for (const availability of ALL) {
      const notice = permissionNotice(availability, 'android');
      if (availability.kind === 'available') {
        expect(notice).toBeNull();
        continue;
      }
      expect(notice?.title).toBeTruthy();
      expect(notice?.explanation).toBeTruthy();
    }
  });

  it('gives each kind a DISTINCT title, so three problems are not one screen', () => {
    // The whole failure #87's criterion 8 names is a rider being told the same
    // unhelpful thing whatever went wrong.
    const titles = ALL.flatMap((one) => permissionNotice(one, 'android')?.title ?? []);
    expect(new Set(titles).size).toBe(titles.length);
  });
});

describe('the action is the one thing worth doing next', () => {
  it('sends a denied rider to the app’s settings, where the grant can be made', () => {
    expect(permissionNotice({ kind: 'not-permitted' }, 'android')?.action).toEqual({
      label: 'Open app settings',
      kind: 'open-settings',
    });
  });

  it('sends a rider with Bluetooth off to the Bluetooth toggle, not to app settings', () => {
    expect(permissionNotice({ kind: 'adapter-unavailable' }, 'android')?.action?.kind).toBe(
      'open-bluetooth-settings',
    );
  });

  it('offers NO action on an unsupported stack', () => {
    // Deliberately null. A retry button that cannot help invites a rider to
    // keep pressing it, which is worse than no button.
    expect(permissionNotice({ kind: 'unsupported' }, 'android')?.action).toBeNull();
  });
});

describe('what the denial message may and may not say', () => {
  it('says the app does not READ location — not that it never asks', () => {
    // The manifest bounds ACCESS_FINE_LOCATION at API 30 and declares
    // BLUETOOTH_SCAN neverForLocation, so from API 31 nothing asks. Below it
    // a scan needs the location permission and the plugin's `initialize()`
    // asks for it (`BluetoothLe.kt` §`initialize`, minSdk 24) — so until #1436
    // this sentence said "never asks", which was false on Android 7 to 11.
    // What is true on every version is that nothing here reads a location. If
    // the override is ever lost, this assertion becomes a lie the tests still
    // pass -- which is why the manifest has its own case in manifest.test.ts.
    const explanation = permissionNotice({ kind: 'not-permitted' }, 'android')?.explanation ?? '';
    expect(explanation).toContain('never reads your location');
    expect(explanation).not.toContain('never asks');
  });

  it('names the sensors a rider recognises rather than the Android permission', () => {
    const explanation = permissionNotice({ kind: 'not-permitted' }, 'android')?.explanation ?? '';
    expect(explanation).toContain('trainer');
    expect(explanation).not.toContain('BLUETOOTH_SCAN');
    expect(explanation).not.toContain('Nearby devices');
  });
});

describe('a device list is never the answer to a permission problem', () => {
  it('may be shown only when the transport is available', () => {
    for (const availability of ALL) {
      expect(mayShowDeviceList(availability)).toBe(availability.kind === 'available');
    }
  });
});

describe('#1762 — the iOS app’s notices', () => {
  it('has a notice for every kind but available, and none names Android', () => {
    for (const availability of ALL) {
      const notice = permissionNotice(availability, 'ios');
      if (availability.kind === 'available') {
        expect(notice).toBeNull();
        continue;
      }
      expect(notice?.title).toBeTruthy();
      expect(`${notice?.title ?? ''} ${notice?.explanation ?? ''}`).not.toMatch(
        /Android|Nearby devices|location/i,
      );
    }
  });

  it('sends a denied or restricted rider to the app’s page in Settings, and names both', () => {
    // CoreBluetooth's denied and restricted both reach here as `unauthorized`,
    // so the one sentence has to cover the two.
    const notice = permissionNotice({ kind: 'not-permitted' }, 'ios');
    expect(notice?.action).toEqual({ label: 'Open app settings', kind: 'open-settings' });
    expect(notice?.explanation).toContain('turned off for On Your Left in Settings');
    expect(notice?.explanation).toContain('Screen Time');
  });

  it('promises Settings, not the Bluetooth page iOS will not open, for a radio that is off', () => {
    const notice = permissionNotice({ kind: 'adapter-unavailable' }, 'ios');
    expect(notice?.action?.label).toBe('Open Settings');
  });

  it('still offers nothing on a device with no Bluetooth Low Energy', () => {
    expect(permissionNotice({ kind: 'unsupported' }, 'ios')?.action).toBeNull();
  });
});
