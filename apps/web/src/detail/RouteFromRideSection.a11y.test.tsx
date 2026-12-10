// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * "Make a route from this ride" is reachable and named — #2741's fourth
 * criterion, run by `pnpm run test:a11y`.
 *
 * The page is audited in each state the action can leave it in: before the
 * press, after a save (with its privacy warning) and after a refusal. The
 * button is in the tab order by its own name, and the result is said in a
 * live region so a screen reader hears it without moving focus.
 */

import {
  altitudeMetres,
  degreesLatitude,
  degreesLongitude,
  metres,
  type AltitudeMetres,
  type DegreesLatitude,
  type DegreesLongitude,
} from '@onyourleft/domain';
import { athleteId, privacyZoneId, type PrivacyZoneRecord } from '@onyourleft/store';
import { afterEach, describe, expect, it } from 'vitest';

import {
  accessibleName,
  auditAccessibility,
  formatViolations,
  tabbableElements,
} from '../a11y/audit';
import { activateWithKeyboard, mount, settle, type Mounted } from '../testing/mount';
import { AppShell } from '../shell/AppShell';
import { hrefForActivity } from '../shell/routes';
import type { CapabilityProbe } from '../support/bluetooth-support';
import { READING_RIDE_TEXT } from '../views/ActivityDetailView';

import { NO_TRACK_TEXT } from './route-from-ride';
import { ROUTE_FROM_RIDE_LABEL, routeFromRideSavedText } from './RouteFromRideSection';
import type { DetailPort } from './store-port';
import { stubActivity, stubDetail, type StubChannels } from './testing';

const ATHLETE = athleteId('athlete-a');
const READ_TURNS = 200;

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  globalThis.location.hash = '';
});

const NO_BLUETOOTH: CapabilityProbe = { bluetooth: undefined, secureContext: true };

function track(): StubChannels {
  const latitude: DegreesLatitude[] = [];
  const longitude: DegreesLongitude[] = [];
  const altitude: AltitudeMetres[] = [];
  for (let index = 0; index < 300; index += 1) {
    latitude.push(degreesLatitude(0.3 + index * 0.00005));
    longitude.push(degreesLongitude(0.3 + index * 0.00004 + 0.0003 * Math.sin(index / 15)));
    altitude.push(altitudeMetres(12 + index * 0.05));
  }
  return { latitude, longitude, altitude };
}

const text = (): string => (document.body.textContent ?? '').replace(/\s+/g, ' ');

async function open(port: DetailPort): Promise<void> {
  // Through the shell at the ride's own route, so the audit sees the page a
  // rider does: its landmarks, its title and its heading outline.
  globalThis.location.hash = hrefForActivity('ride-1');
  mounted = await mount(<AppShell capabilities={NO_BLUETOOTH} detail={port} />);
  for (let turn = 0; text().includes(READING_RIDE_TEXT); turn += 1) {
    if (turn >= READ_TURNS) throw new Error('the ride’s page never finished reading its ride');
    await settle();
  }
  for (let turn = 0; turn < 5; turn += 1) await settle();
}

function theButton(): HTMLElement {
  const found = tabbableElements(document).find(
    (element) => accessibleName(element) === ROUTE_FROM_RIDE_LABEL,
  );
  if (found === undefined) throw new Error('the action is not in the tab order by its name');
  return found;
}

async function pressUntil(sentence: string): Promise<void> {
  await activateWithKeyboard(theButton());
  for (let turn = 0; !text().includes(sentence); turn += 1) {
    if (turn >= READ_TURNS) throw new Error(`the page never said: ${sentence}`);
    await settle();
  }
}

function expectNoViolations(): void {
  const violations = auditAccessibility(document);
  expect(violations, formatViolations(violations)).toEqual([]);
}

function liveRegionSaying(sentence: string): Element | undefined {
  return [...document.querySelectorAll('[role="status"]')].find((region) =>
    (region.textContent ?? '').includes(sentence),
  );
}

describe('Make a route from this ride — accessibility', () => {
  it('is a named, tabbable button on a ride with a track, and the page passes the audit', async () => {
    await open(
      stubDetail(ATHLETE, {
        activity: stubActivity({ hasPosition: true }),
        channels: track(),
        laps: [],
      }),
    );

    expect(theButton().tagName).toBe('BUTTON');
    expectNoViolations();
  });

  it('says the save and its privacy warning, and the page still passes', async () => {
    const channels = track();
    const zone: PrivacyZoneRecord = {
      id: privacyZoneId('zone-home'),
      athleteId: ATHLETE,
      centre: { latitude: channels.latitude![0]!, longitude: channels.longitude![0]! },
      radius: metres(150),
      label: 'Home',
      createdAt: stubActivity().createdAt,
    };
    await open(
      stubDetail(ATHLETE, { activity: stubActivity({ hasPosition: true }), channels, laps: [] }, [
        zone,
      ]),
    );

    await pressUntil(routeFromRideSavedText('Tuesday morning'));

    expect(liveRegionSaying(routeFromRideSavedText('Tuesday morning'))).toBeDefined();
    expectNoViolations();
  });

  it('says a refusal in a live region, and the page still passes', async () => {
    await open(
      stubDetail(ATHLETE, {
        activity: stubActivity({ hasPosition: true }),
        channels: {},
        laps: [],
      }),
    );

    await pressUntil(NO_TRACK_TEXT);

    expect(liveRegionSaying(NO_TRACK_TEXT)).toBeDefined();
    expectNoViolations();
  });
});
