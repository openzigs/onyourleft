// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * Workouts' threshold card reads the threshold the Analysis screen saved,
 * through the REAL store — #3838's third criterion.
 *
 * One `AppShell`, one store on a connection of its own as a page opens one,
 * and the rider's own path: Workouts shows the threshold, the rider goes to
 * Analysis and saves a new one in its form, and comes back to Workouts. The
 * header must say the new number. A card that kept what it read on its first
 * visit, or read anything but the athlete record Analysis writes, says the
 * old one — the stale header this test exists for. The harness seeds three
 * athletes, so a read that is not the rider's own has another to find.
 */

import { beatsPerMinute, watts } from '@onyourleft/domain';
import { openActivityStore, type ActivityStore } from '@onyourleft/store';
import {
  ATHLETE_A,
  ATHLETE_B,
  createStoreHarness,
  seedAthletes,
  type StoreHarness,
} from '@onyourleft/store/testing';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { stubRideController } from '../ride/testing';
import { AppShell } from '../shell/AppShell';
import { hrefFor, routeById } from '../shell/routes';
import type { CapabilityProbe } from '../support/bluetooth-support';
import { mount, settle, typeInto, type Mounted } from '../testing/mount';
import { workoutStub } from './testing';

const NO_BLUETOOTH: CapabilityProbe = { bluetooth: undefined, secureContext: true };

let harness: StoreHarness;
let mounted: Mounted | undefined;
const opened: ActivityStore[] = [];

beforeEach(async () => {
  Element.prototype.scrollIntoView = () => undefined;
  harness = createStoreHarness();
  await seedAthletes(harness);
  await harness.write(async (store) => {
    await store.setAthleteThresholds(ATHLETE_A, {
      thresholdPower: watts(210),
      thresholdHeartRate: beatsPerMinute(170),
    });
    // Another rider's threshold, for a read that is not scoped to the rider.
    await store.setAthleteThresholds(ATHLETE_B, { thresholdPower: watts(333) });
  });
});

afterEach(async () => {
  mounted?.unmount();
  mounted = undefined;
  globalThis.location.hash = '';
  for (const store of opened.splice(0)) store.close();
  await harness.destroy();
});

function freshStore(): ActivityStore {
  const store = openActivityStore(harness.databaseName);
  opened.push(store);
  return store;
}

async function until(done: () => boolean, what: string): Promise<void> {
  for (let turn = 0; !done(); turn += 1) {
    if (turn > 400) throw new Error(`never: ${what}`);
    await settle();
  }
}

/** A navigation, as the address bar or a link makes one, and the `hashchange` jsdom owes. */
async function go(hash: string): Promise<void> {
  const oldURL = globalThis.location.href;
  globalThis.location.hash = hash;
  await act(async () => {
    globalThis.dispatchEvent(
      new HashChangeEvent('hashchange', { oldURL, newURL: globalThis.location.href }),
    );
    await Promise.resolve();
  });
  await settle();
}

function headerCard(): string | undefined {
  return document
    .querySelector('main > .oyl-view-head [data-oyl-threshold-card] [data-oyl-threshold-fact]')
    ?.textContent?.trim();
}

describe('the threshold in Workouts’ header, through the real store — #3838', () => {
  it('says the threshold Analysis saved, not the one it read before', async () => {
    globalThis.location.hash = hrefFor(routeById('workouts'));
    mounted = await mount(
      <AppShell
        capabilities={NO_BLUETOOTH}
        rideController={stubRideController().controller}
        workouts={workoutStub(ATHLETE_A)}
        analysis={{ athleteId: ATHLETE_A, store: freshStore() }}
      />,
    );
    await until(() => headerCard() !== undefined, 'the card on Workouts');
    expect(headerCard()).toBe('Threshold 210 W');

    // The rider sets a new one on the Analysis screen, in its own form. With
    // no ride the form is not seeded (it is seeded from a ride's zones), so
    // the screen is read once its ride list says so.
    await go(hrefFor(routeById('analysis')));
    const field = (): HTMLInputElement | null =>
      document.querySelector<HTMLInputElement>('#oyl-threshold-power');
    await until(
      () =>
        field() !== null &&
        (document.querySelector('main')?.textContent ?? '').includes('No rides on this device'),
      'the Analysis screen, read',
    );
    expect(headerCard()).toBeUndefined();
    const input = field();
    if (input === null) throw new Error('no threshold field');
    await typeInto(input, '250');
    const save = [...document.querySelectorAll('button')].find(
      (button) => button.textContent === 'Save thresholds',
    );
    if (save === undefined) throw new Error('no Save thresholds');
    await act(async () => {
      save.click();
      await Promise.resolve();
    });
    await until(
      () => (document.querySelector('main')?.textContent ?? '').includes('Saved'),
      'the save',
    );

    // Back to Workouts: the header reads the record again.
    await go(hrefFor(routeById('workouts')));
    await until(() => headerCard() !== undefined, 'the card on Workouts again');
    expect(headerCard()).toBe('Threshold 250 W');
  });
});
