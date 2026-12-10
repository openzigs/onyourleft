// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * "Make a route from this ride" on the ride's own page — #2741.
 *
 * Pressed through the page a rider opens (`ActivityDetailView`), by keyboard,
 * and read back: through a fresh connection to the real store for the save,
 * and through the stub's own `getRoute` for the rest. The accessibility of the
 * action is `RouteFromRideSection.a11y.test.tsx`'s.
 */

import {
  altitudeMetres,
  degreesLatitude,
  degreesLongitude,
  metres,
  seconds,
  type AltitudeMetres,
  type DegreesLatitude,
  type DegreesLongitude,
} from '@onyourleft/domain';
import { activityId, athleteId, openActivityStore, privacyZoneId } from '@onyourleft/store';
import {
  ATHLETE_A,
  ATHLETE_B,
  createStoreHarness,
  seedAthletes,
  seedRide,
  type StoreHarness,
} from '@onyourleft/store/testing';
import { afterEach, describe, expect, it } from 'vitest';

import { ROUTE_SHARE_FAULT_TEXT } from '../routes/share';
import { activateWithKeyboard, mount, settle, type Mounted } from '../testing/mount';
import { ActivityDetailView, READING_RIDE_TEXT } from '../views/ActivityDetailView';

import { NO_TRACK_TEXT } from './route-from-ride';
import { ROUTE_FROM_RIDE_LABEL, routeFromRideSavedText } from './RouteFromRideSection';
import type { DetailPort } from './store-port';
import { stubActivity, stubDetail } from './testing';

const ATHLETE = athleteId('athlete-a');
const READ_TURNS = 200;

let mounted: Mounted | undefined;
let harness: StoreHarness | undefined;

afterEach(async () => {
  mounted?.unmount();
  mounted = undefined;
  await harness?.destroy();
  harness = undefined;
});

/** A short curving line north-east of NULL-ISLAND, with a height. */
function line(count: number): {
  latitude: DegreesLatitude[];
  longitude: DegreesLongitude[];
  altitude: AltitudeMetres[];
} {
  const latitude: DegreesLatitude[] = [];
  const longitude: DegreesLongitude[] = [];
  const altitude: AltitudeMetres[] = [];
  for (let index = 0; index < count; index += 1) {
    latitude.push(degreesLatitude(0.2 + index * 0.00005 + 0.0005 * Math.sin(index / 20)));
    longitude.push(degreesLongitude(0.2 + index * 0.00006));
    altitude.push(altitudeMetres(30 + 10 * Math.sin(index / 50)));
  }
  return { latitude, longitude, altitude };
}

const text = (): string => (document.body.textContent ?? '').replace(/\s+/g, ' ');

function button(): HTMLButtonElement {
  const found = [...document.querySelectorAll('button')].find(
    (each) => each.textContent === ROUTE_FROM_RIDE_LABEL,
  );
  if (found === undefined) throw new Error('no “make a route” button on the page');
  return found;
}

async function open(port: DetailPort, id: string): Promise<void> {
  mounted = await mount(<ActivityDetailView port={port} activityId={id} />);
  for (let turn = 0; text().includes(READING_RIDE_TEXT); turn += 1) {
    if (turn >= READ_TURNS) throw new Error('the ride’s page never finished reading its ride');
    await settle();
  }
  for (let turn = 0; turn < 5; turn += 1) await settle();
}

/** Press it, and wait for the page to say what came of it. */
async function press(until: () => boolean): Promise<void> {
  await activateWithKeyboard(button());
  for (let turn = 0; !until(); turn += 1) {
    if (turn >= READ_TURNS) throw new Error(`the page never answered the press: ${text()}`);
    await settle();
  }
}

describe('the action on a ride’s page', () => {
  it('saves the ride’s line through the real store, and a fresh connection reads it', async () => {
    harness = createStoreHarness();
    await seedAthletes(harness);
    const track = line(600);
    const ride = await seedRide(harness, ATHLETE_A, {
      id: activityId('ride-real'),
      name: 'Evening loop',
      hasPosition: true,
      distance: metres(4_000),
    });
    await harness.write(async (store) =>
      store.putStreamSet({
        activityId: ride.id,
        athleteId: ATHLETE_A,
        startedAt: ride.startedAt,
        sampleInterval: seconds(1),
        sampleCount: track.latitude.length,
        channels: track,
      }),
    );
    const store = openActivityStore(harness.databaseName);
    try {
      await open({ athleteId: ATHLETE_A, store }, ride.id);

      await press(() => text().includes(routeFromRideSavedText('Evening loop')));

      const routes = await harness.read(async (fresh) => fresh.listRoutes(ATHLETE_A));
      expect(routes.map((route) => [route.name, route.createdBy, route.visibility])).toStrictEqual([
        ['Evening loop', ATHLETE_A, 'private'],
      ]);
      expect(await harness.read(async (fresh) => fresh.listRoutes(ATHLETE_B))).toStrictEqual([]);
      // The link goes to the saved route on the Routes screen.
      const link = [...document.querySelectorAll('a')].find(
        (each) => each.textContent === 'Open it in Routes',
      );
      expect(link?.getAttribute('href')).toBe(
        `#/routes/selected/${encodeURIComponent(routes[0]?.id ?? '')}`,
      );
      // And the ride is as it was.
      const after = await harness.read(async (fresh) => fresh.getActivity(ATHLETE_A, ride.id));
      expect(after?.name).toBe('Evening loop');
    } finally {
      store.close();
    }
  });

  it('gives the share screen’s warning for a ride that starts in a privacy zone', async () => {
    const track = line(600);
    const port = stubDetail(
      ATHLETE,
      { activity: stubActivity({ hasPosition: true }), channels: track, laps: [] },
      [
        {
          id: privacyZoneId('zone-home'),
          athleteId: ATHLETE,
          centre: { latitude: track.latitude[0]!, longitude: track.longitude[0]! },
          radius: metres(150),
          label: 'Home',
          createdAt: stubActivity().createdAt,
        },
      ],
    );
    await open(port, 'ride-1');

    await press(() => text().includes(ROUTE_SHARE_FAULT_TEXT['start-withheld']));

    expect(text()).toContain(routeFromRideSavedText('Tuesday morning'));
  });

  it('says why when the ride has no track to make a route of', async () => {
    // `hasPosition` says yes and the store has no channel: a ride whose stream
    // is gone. The button is there; pressing it says so rather than nothing.
    const port = stubDetail(ATHLETE, {
      activity: stubActivity({ hasPosition: true }),
      channels: {},
      laps: [],
    });
    await open(port, 'ride-1');

    await press(() => text().includes(NO_TRACK_TEXT));

    expect(await port.store.getRoute(ATHLETE, 'route-anything' as never)).toBeUndefined();
  });

  it('is not offered on an indoor ride, which has no line', async () => {
    const port = stubDetail(ATHLETE, {
      activity: stubActivity({ hasPosition: false }),
      channels: {},
      laps: [],
    });
    await open(port, 'ride-1');
    expect(text()).not.toContain(ROUTE_FROM_RIDE_LABEL);
  });
});
