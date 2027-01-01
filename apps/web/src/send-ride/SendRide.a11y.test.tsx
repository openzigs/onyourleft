// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * *Send to Strava* where a rider meets it — #5064: on a ride's page, from the
 * list and by its own address, and on the card shown as a ride is saved. Each is
 * drawn by the real shell from the port `main.tsx` hands it, so a screen that
 * stops passing it on is red here, and each is audited with the outcome showing.
 */

import { metres, seconds } from '@onyourleft/domain';
import type { ActivityRecord } from '@onyourleft/store';
import { createStoreHarness, resetFixtureIds, type StoreHarness } from '@onyourleft/store/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { auditAccessibility, formatViolations, tabbableElements } from '../a11y/audit';
import { onePrimaryViolations } from '../a11y/button-hierarchy';
import { stubActivity, stubDetail } from '../detail/testing';
import { stubLibrary } from '../library/testing';
import { ridingSnapshot, stubRideController } from '../ride/testing';
import { AppShell } from '../shell/AppShell';
import { hrefForActivity, hrefForSelection, routeById } from '../shell/routes';
// The shell loads these when their screen opens. Loaded here instead, so that no
// case spends its own time on loading the Ride screen's modules.
import '../shell/lazy/history';
import '../shell/lazy/ride';
import { activateWithKeyboard, mount, queryAll, settledWhen, type Mounted } from '../testing/mount';

import type { SavedTo } from '../transfer/store-port';
import { NOT_SAVED } from '../transfer/save-file';

import { OPEN_UPLOAD_PAGE_LABEL, SEND_RIDE_LABEL, WHOLE_RIDE_TEXT } from './send-ride';
import { recordingSendRidePort, seedRideFromHome } from './testing';

const CAPABILITIES = { bluetooth: undefined, secureContext: true } as const;

let harness: StoreHarness;
let mounted: Mounted | undefined;

beforeEach(() => {
  resetFixtureIds();
  harness = createStoreHarness();
});

afterEach(async () => {
  mounted?.unmount();
  mounted = undefined;
  globalThis.location.hash = '';
  await harness.destroy();
});

const buttons = (): readonly HTMLButtonElement[] =>
  queryAll<HTMLButtonElement>(document.body, 'button').filter(
    (each) => each.textContent === SEND_RIDE_LABEL,
  );

async function showShell(
  place: 'list' | 'page' | 'card',
  save?: () => Promise<SavedTo>,
  zone = true,
): Promise<ReturnType<typeof recordingSendRidePort>> {
  const { ride } = await seedRideFromHome(harness, {}, { zone });
  const activity: ActivityRecord = stubActivity({ id: ride.id, athleteId: ride.athleteId });
  const port = recordingSendRidePort(harness, save);
  const controller = stubRideController(ridingSnapshot());
  if (place === 'card') {
    globalThis.location.hash = '#/ride';
    controller.set({
      phase: 'stopped',
      stopping: false,
      saveState: 'saved',
      savedActivityId: ride.id,
      savedRide: {
        activityId: ride.id,
        movingTime: seconds(400),
        elapsedTime: seconds(400),
        distance: metres(3_000),
        averagePower: undefined,
        averageHeartRate: undefined,
        gameOutcome: undefined,
      },
    });
  } else {
    globalThis.location.hash =
      place === 'list'
        ? hrefForSelection(routeById('activities'), ride.id)
        : hrefForActivity(ride.id);
  }
  mounted = await mount(
    <AppShell
      capabilities={CAPABILITIES}
      library={stubLibrary(ride.athleteId, [activity])}
      detail={stubDetail(ride.athleteId, { activity, laps: [], channels: {} })}
      rideController={controller.controller}
      sendRide={port}
    />,
  );
  await settledWhen(() => buttons().length > 0, 'the button being drawn');
  return port;
}

function audit(): void {
  const violations = auditAccessibility(document);
  expect(violations, formatViolations(violations)).toStrictEqual([]);
  expect(onePrimaryViolations(document)).toStrictEqual([]);
}

describe.each(['list', 'page', 'card'] as const)('on the %s', (place) => {
  it('is one press from the keyboard, and says what happened with nothing to fix', async () => {
    const port = await showShell(place);
    expect(buttons()).toHaveLength(1);
    const button = buttons()[0] as HTMLButtonElement;
    expect(tabbableElements(document)).toContain(button);
    audit();

    await activateWithKeyboard(button);
    await settledWhen(() => port.did.length === 2, 'the page being opened');
    await settledWhen(
      () => document.body.textContent.includes(OPEN_UPLOAD_PAGE_LABEL),
      'the outcome being said',
    );
    // A press the rider made is answered where they are: focus has not moved.
    expect(document.activeElement).toBe(button);
    audit();
  });

  it('tells a rider with no privacy zone that the whole ride goes in, before the press — #5287', async () => {
    const port = await showShell(place, undefined, false);
    const button = buttons()[0] as HTMLButtonElement;
    const described = (): string | null | undefined =>
      document.getElementById(button.getAttribute('aria-describedby') ?? '')?.textContent;
    await settledWhen(() => described() === WHOLE_RIDE_TEXT, 'the line being drawn');
    expect(port.did).toStrictEqual([]);
    audit();
  });

  it('says a file that was not saved, and audits clean', async () => {
    await showShell(place, () => Promise.reject(new Error('no space')));
    await activateWithKeyboard(buttons()[0] as HTMLButtonElement);
    await settledWhen(
      () => document.body.textContent.includes(NOT_SAVED.failed.text),
      'the outcome being said',
    );
    audit();
  });
});
