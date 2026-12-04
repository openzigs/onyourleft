// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * #1433 on Settings: a rider ranks the Ride screen's readings and turns them
 * on and off, once, and the RIDE SCREEN — mounted afterwards, reading this
 * device's storage the way it does on a ride — draws what was chosen. The
 * panel's own state is never the assertion.
 */

import { afterEach, describe, expect, it } from 'vitest';

import { RIDE_READINGS_STORAGE_KEY, readRideReadings } from '../ride/reading-choice';
import { ridingSnapshot, stubRideController } from '../ride/testing';
import { activateWithKeyboard, mount, queryAll, settle, type Mounted } from '../testing/mount';

import { RideView } from './RideView';
import { ANNOUNCEMENTS_NOT_KEPT, RIDE_READINGS_ONE_STAYS, SettingsView } from './SettingsView';

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  localStorage.removeItem(RIDE_READINGS_STORAGE_KEY);
});

async function settings(store: Pick<Storage, 'getItem' | 'setItem'> = localStorage): Promise<void> {
  mounted?.unmount();
  mounted = await mount(
    <SettingsView
      selection="ride-screen"
      units="metric"
      onUnitsChange={() => undefined}
      onRiderMassChange={() => undefined}
      announcements={store}
    />,
  );
  await settle();
}

/** The Ride screen as a rider next opens it, and the readings it draws. */
async function rideScreenCards(): Promise<string[]> {
  mounted?.unmount();
  mounted = await mount(<RideView controller={stubRideController(ridingSnapshot()).controller} />);
  await settle();
  return queryAll(document, '.oyl-metric-grid > .oyl-metric').map(
    (card) => card.querySelector('.oyl-metric__label')?.textContent ?? '',
  );
}

function rows(): string[] {
  return queryAll(document, '.oyl-ride-readings__row').map((row) => {
    const box = row.querySelector<HTMLInputElement>('input[type="checkbox"]');
    return `${box?.checked === true ? '[x]' : '[ ]'} ${row.querySelector('label')?.textContent?.trim() ?? ''}`;
  });
}

function button(name: string): HTMLButtonElement {
  const found = queryAll<HTMLButtonElement>(document, '.oyl-ride-readings button').find(
    (each) => each.textContent?.replace(/\s+/g, ' ').trim() === name,
  );
  if (found === undefined) throw new Error(`no button named "${name}"`);
  return found;
}

function checkbox(label: string): HTMLInputElement {
  const row = queryAll(document, '.oyl-ride-readings__row').find(
    (each) => each.querySelector('label')?.textContent?.trim() === label,
  );
  const box = row?.querySelector<HTMLInputElement>('input[type="checkbox"]');
  if (box === null || box === undefined) throw new Error(`no checkbox for "${label}"`);
  return box;
}

describe('Ride screen readings, on Settings', () => {
  it('lists the four in the Ride screen’s order, every one shown', async () => {
    await settings();
    expect(rows()).toEqual(['[x] Power', '[x] Cadence', '[x] Heart rate', '[x] Speed']);
  });

  it('moves a reading, keeps focus on the button pressed, and the Ride screen draws the new order', async () => {
    // A browser runs the focus fixup when a focused element is taken out of
    // the document, and `insertBefore` of a node already in it takes it out
    // first — which is how React moves a keyed row. jsdom does not, so the
    // case would pass over a panel that dropped focus to <body> on every
    // press; this restores what a browser does, for this case only.
    const original = Object.getOwnPropertyDescriptor(Node.prototype, 'insertBefore');
    const insertBefore = original?.value as (this: Node, node: Node, child: Node | null) => Node;
    Node.prototype.insertBefore = function <T extends Node>(
      this: Node,
      node: T,
      child: Node | null,
    ): T {
      const active = document.activeElement;
      if (node.isConnected && active instanceof HTMLElement && node.contains(active)) {
        active.blur();
      }
      return insertBefore.call(this, node, child) as T;
    };
    try {
      await settings();
      const down = button('Move Power Down');
      await activateWithKeyboard(down);
      expect(rows()).toEqual(['[x] Cadence', '[x] Power', '[x] Heart rate', '[x] Speed']);
      expect(document.activeElement?.textContent?.replace(/\s+/g, ' ').trim()).toBe(
        'Move Power Down',
      );
    } finally {
      if (original !== undefined) Object.defineProperty(Node.prototype, 'insertBefore', original);
    }
    expect(document.body.textContent).toContain('Power is now 2 of 4.');

    await activateWithKeyboard(button('Move Speed Up'));
    expect(rows()).toEqual(['[x] Cadence', '[x] Power', '[x] Speed', '[x] Heart rate']);

    expect(await rideScreenCards()).toEqual(['Cadence', 'Power', 'Speed', 'Heart rate']);
  });

  it('says the ends cannot move, and moves nothing when pressed', async () => {
    await settings();
    const up = button('Move Power Up');
    expect(up.getAttribute('aria-disabled')).toBe('true');
    expect(button('Move Speed Down').getAttribute('aria-disabled')).toBe('true');
    expect(button('Move Cadence Up').getAttribute('aria-disabled')).toBeNull();
    await activateWithKeyboard(up);
    expect(rows()[0]).toBe('[x] Power');
    expect(localStorage.getItem(RIDE_READINGS_STORAGE_KEY)).toBeNull();
  });

  it('hides a reading from the Ride screen, and keeps the last one shown', async () => {
    await settings();
    for (const label of ['Power', 'Cadence', 'Heart rate']) {
      await activateWithKeyboard(checkbox(label));
    }
    expect(rows()).toEqual(['[ ] Power', '[ ] Cadence', '[ ] Heart rate', '[x] Speed']);

    await activateWithKeyboard(checkbox('Speed'));
    expect(checkbox('Speed').checked).toBe(true);
    expect(document.body.textContent).toContain(RIDE_READINGS_ONE_STAYS);

    expect(await rideScreenCards()).toEqual(['Speed']);
  });

  it('says so when this device will not keep the choice', async () => {
    const refusing = {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    };
    await settings(refusing);
    await activateWithKeyboard(button('Move Power Down'));
    expect(document.body.textContent).toContain(ANNOUNCEMENTS_NOT_KEPT);
  });

  it('changed under the Advanced disclosure, Up, Down and each checkbox are kept and read back after a remount — #3643', async () => {
    await settings();
    const details = document.querySelector('details[data-oyl-advanced="settings-ride-screen"]');
    expect(details).not.toBeNull();
    expect(document.querySelector('.oyl-ride-readings')?.closest('details')).toBe(details);
    const summary = (): string =>
      (details?.querySelector('summary')?.textContent ?? '').replace(/\s+/g, ' ').trim();
    expect(summary()).not.toMatch(/changed/);

    await activateWithKeyboard(button('Move Power Down'));
    // The summary counts the readings from the choice the panel draws.
    expect(summary()).toMatch(/ · 1 changed$/);
    await activateWithKeyboard(button('Move Speed Up'));
    await activateWithKeyboard(checkbox('Cadence'));

    // What the Ride screen reads, over the same storage.
    expect(readRideReadings(localStorage)).toEqual({
      order: ['cadence', 'power', 'speed', 'heartRate'],
      hidden: ['cadence'],
      zoomed: false,
    });
    // And Settings, mounted again, draws it and still counts it.
    await settings();
    expect(rows()).toEqual(['[ ] Cadence', '[x] Power', '[x] Speed', '[x] Heart rate']);
    expect(
      (
        document.querySelector('details[data-oyl-advanced="settings-ride-screen"] summary')
          ?.textContent ?? ''
      ).replace(/\s+/g, ' '),
    ).toMatch(/ · 1 changed$/);

    // Ticked again, and moved back, it is the default and counts for nothing.
    await activateWithKeyboard(checkbox('Cadence'));
    await activateWithKeyboard(button('Move Speed Down'));
    await activateWithKeyboard(button('Move Cadence Down'));
    expect(readRideReadings(localStorage).hidden).toEqual([]);
    expect(rows()).toEqual(['[x] Power', '[x] Cadence', '[x] Heart rate', '[x] Speed']);
    expect(
      document.querySelector('details[data-oyl-advanced="settings-ride-screen"] summary')
        ?.textContent,
    ).not.toMatch(/changed/);
  });
});
