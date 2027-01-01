// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * `AppShell` hands `listChooser` to the Devices screen — #3604, ADR 0111.
 *
 * `listChooser` is an optional prop, which `check:wiring` cannot see supplied
 * (`docs/agents/wiring-gate.md`, #252/#3013). Dropping the spread in `AppShell`
 * leaves every Devices test green, because they mount `DevicesView` directly.
 *
 * ⚠️ No rider meets that button today: ADR 0120 switched Apple's sheet off, and
 * without it `listChooser` is never given. It is kept, with these tests, for a
 * sheet that is switched on again, when a rider on iOS 18 or later would need it.
 */

import { afterEach, describe, expect, it } from 'vitest';

import { mayShowDeviceList, permissionNotice } from '@onyourleft/mobile';

import { cannotFindWords } from '../ride/SensorPairing';
import { stubRideController } from '../ride/testing';
import type { CapabilityProbe } from '../support/bluetooth-support';
import { capacitorShellSupport } from '../support/shell-support';
import { mount, settle, type Mounted } from '../testing/mount';

import { AppShell } from './AppShell';

const NO_BLUETOOTH: CapabilityProbe = { bluetooth: undefined, secureContext: true };

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  globalThis.location.hash = '';
});

async function openDevices(listChooser: boolean | undefined): Promise<string[]> {
  const shell = capacitorShellSupport(
    {
      availability: () => Promise.resolve({ kind: 'available' }),
      notice: (availability) => permissionNotice(availability, 'ios'),
      mayShowDeviceList,
    },
    'ios',
  );
  globalThis.location.hash = '#/devices';
  mounted = await mount(
    <AppShell
      capabilities={NO_BLUETOOTH}
      shell={shell}
      rideController={stubRideController().controller}
      {...(listChooser === undefined ? {} : { listChooser })}
    />,
  );
  await settle();
  return [...document.querySelectorAll('button')].map((each) => each.textContent?.trim() ?? '');
}

describe('the Devices route in the real AppShell — #3604', () => {
  it('offers Can’t find on each row when the shell was given listChooser', async () => {
    const labels = await openDevices(true);
    expect(labels).toContain(cannotFindWords('Heart rate strap'));
  });

  it('offers only the one button per row when it was not', async () => {
    const labels = await openDevices(undefined);
    expect(labels).not.toContain(cannotFindWords('Heart rate strap'));
    expect(labels).toContain('Pair a heart rate strap');
  });
});
