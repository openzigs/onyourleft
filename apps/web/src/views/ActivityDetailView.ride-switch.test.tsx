// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * One mounted ride page moved from one ride to another — #4575.
 *
 * The shell keys its view on the route's id, not on the ride
 * (`shell/AppShell.tsx` §`ViewBoundary`), so `#/activities/<a>` →
 * `#/activities/<b>` re-renders the page rather than mounting a new one. No
 * link in the app goes straight from one ride's page to another's; a rider gets
 * there by an edited address, a bookmark, or a jump of more than one step in
 * the browser's history. The last case here goes through the shell itself.
 *
 * The two rides differ in length and in longitude, so a line drawn for the
 * wrong one is told apart by its coordinates.
 */

import {
  degreesLatitude,
  degreesLongitude,
  geographicPosition,
  metres,
  unixSeconds,
  watts,
} from '@onyourleft/domain';
import { activityId, athleteId, privacyZoneId } from '@onyourleft/store';

import type { JSX } from 'react';
import { afterEach, describe, expect, it } from 'vitest';

import {
  sharedCopyButton,
  sharedCopyPending,
  sharedCopyReady,
  sharedCopyRetryButton,
  sharedCopyRetryOffered,
  showSharedCopy,
} from '../detail/shared-copy-testing';
import { stubActivity, stubDetail, stubTwoRides, type StubDetail } from '../detail/testing';
import { OSM_ATTRIBUTION, type BasemapConfig } from '../map/basemap';
import { coordinatesNowOn, stubMapPort, type StubMapPort } from '../map/testing';
import { AppShell } from '../shell/AppShell';
import { hrefForActivity } from '../shell/routes';
import { activateWithKeyboard, mount, settle, type Mounted } from '../testing/mount';

import { ActivityDetailView, SHARED_FAILED_TEXT } from './ActivityDetailView';

const ATHLETE = athleteId('athlete-a');
const HOME = geographicPosition(degreesLatitude(51.5074), degreesLongitude(-0.1278));
const METRES_PER_DEGREE_LATITUDE = 111_194.93;
const BASEMAP: BasemapConfig = {
  archiveUrl: 'https://tiles.example.org/basemap.pmtiles',
  attribution: OSM_ATTRIBUTION,
};

interface Ride {
  readonly id: string;
  readonly name: string;
  readonly points: number;
  readonly longitude: number;
  readonly power: number;
}
const A: Ride = { id: 'ride-a', name: 'Ride A', points: 300, longitude: -0.1278, power: 111 };
const B: Ride = { id: 'ride-b', name: 'Ride B', points: 200, longitude: -0.1279, power: 222 };

/** One ride due north from the shared home zone, a fix every 10 m. */
function outdoor(ride: Ride): StubDetail {
  return stubDetail(
    ATHLETE,
    {
      activity: stubActivity({
        id: activityId(ride.id),
        name: ride.name,
        hasPosition: true,
        distance: metres(ride.points * 10),
      }),
      channels: {
        power: Array.from({ length: ride.points }, () => watts(ride.power)),
        latitude: Array.from({ length: ride.points }, (_unused, index) =>
          degreesLatitude(HOME.latitude + (index * 10) / METRES_PER_DEGREE_LATITUDE),
        ),
        longitude: Array.from({ length: ride.points }, () => degreesLongitude(ride.longitude)),
      },
      laps: [],
    },
    [
      {
        id: privacyZoneId('home'),
        athleteId: ATHLETE,
        centre: HOME,
        radius: metres(500),
        label: 'home',
        createdAt: unixSeconds(1),
      },
    ],
  );
}

function bothRides(): StubDetail {
  return stubTwoRides(outdoor(A), outdoor(B), B.id);
}

/** Both rides, with the FIRST shared copy asked for held until `release`. */
function firstCopyHeld(): { readonly port: StubDetail; readonly release: () => void } {
  const base = bothRides();
  let release = (): void => undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let asked = 0;
  return {
    port: {
      ...base,
      store: {
        ...base.store,
        listPrivacyZones: async (owner) => {
          asked += 1;
          if (asked === 1) await held;
          return base.store.listPrivacyZones(owner);
        },
      },
    },
    release: () => {
      release();
    },
  };
}

/**
 * Both rides, with the first shared copies asked for answered as `answers`
 * says, in order: refused at once, or held until `settleHeld` says how it
 * ends. Any past the list is worked out as usual.
 */
function copiesAnswered(answers: readonly ('refused' | 'held')[]): {
  readonly port: StubDetail;
  readonly settleHeld: (how: 'works' | 'fails') => void;
} {
  const base = bothRides();
  let end: ((how: 'works' | 'fails') => void) | undefined;
  const held = new Promise<'works' | 'fails'>((resolve) => {
    end = resolve;
  });
  let asked = 0;
  return {
    port: {
      ...base,
      store: {
        ...base.store,
        listPrivacyZones: async (owner) => {
          const answer = answers[asked];
          asked += 1;
          if (answer === 'refused' || (answer === 'held' && (await held) === 'fails')) {
            throw new Error('refused');
          }
          return base.store.listPrivacyZones(owner);
        },
      },
    },
    settleHeld: (how) => {
      end?.(how);
    },
  };
}

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  globalThis.location.hash = '';
});

async function arrive(): Promise<void> {
  await settle();
  await settle();
}

/** The page over `map`, as one element a re-render can move to another ride. */
function pageOver(port: StubDetail, map: StubMapPort): (ride: Ride) => JSX.Element {
  const loader = (): Promise<StubMapPort> => Promise.resolve(map);
  return (ride) => (
    <ActivityDetailView port={port} activityId={ride.id} map={loader} basemap={BASEMAP} />
  );
}

/** The fixes on the newest map now, held to one ride's own line. */
function drawnFor(map: StubMapPort, ride: Ride): number {
  const drawn = coordinatesNowOn(map.created.at(-1) as never);
  expect(new Set(drawn.map(([longitude]) => longitude))).toEqual(new Set([ride.longitude]));
  return drawn.length;
}

/** A page nobody has asked for a shared copy on: the ride's own line, named as its own. */
function expectOwnViewOf(map: StubMapPort, ride: Ride): void {
  const text = document.body.textContent;
  expect(text).toContain(ride.name);
  expect(text).toContain('Your own view shows your own track, whole');
  expect(text).not.toContain('Positions withheld');
  expect(text).not.toContain('Shared distance');
  expect(sharedCopyPending()).toBe(false);
  expect(text).not.toContain(SHARED_FAILED_TEXT);
  expect(sharedCopyRetryOffered()).toBeUndefined();
  expect(sharedCopyButton()).toBeDefined();
  expect(drawnFor(map, ride)).toBe(ride.points);
}

/** The open shared summary, whole: it says the ride's own distance beside the shared one. */
function sharedSummary(): string | undefined {
  return [...document.querySelectorAll('dt')].find((term) => term.textContent === 'Shared distance')
    ?.parentElement?.parentElement?.textContent;
}

describe('#4575 — the shared copy belongs to one ride', () => {
  it('starts the next ride on its own view when the first one’s copy was already shown', async () => {
    const map = stubMapPort();
    const page = pageOver(bothRides(), map);
    await import('../detail/TraceChart');
    mounted = await mount(page(A));
    await arrive();
    await showSharedCopy();
    expect(drawnFor(map, A)).toBeLessThan(A.points);
    expect(sharedSummary()).toContain('3.0 km');

    await mounted.rerender(page(B));
    await arrive();
    expectOwnViewOf(map, B);

    // Asked for on this ride, it is this ride's: worked out afresh.
    await showSharedCopy();
    expect(drawnFor(map, B)).toBeLessThan(B.points);
    expect(sharedSummary()).toContain('2.0 km');
  });

  it('never applies a copy still being worked out at the switch to the next ride', async () => {
    const map = stubMapPort();
    const { port, release } = firstCopyHeld();
    const page = pageOver(port, map);
    await import('../detail/TraceChart');
    mounted = await mount(page(A));
    await arrive();
    await activateWithKeyboard(sharedCopyButton());
    expect(sharedCopyPending()).toBe(true);

    await mounted.rerender(page(B));
    await arrive();
    expectOwnViewOf(map, B);

    // B's own copy arrives first; A's settles after it and must change nothing.
    await showSharedCopy();
    const trimmed = drawnFor(map, B);
    const summary = sharedSummary();
    expect(trimmed).toBeLessThan(B.points);
    release();
    await arrive();
    await sharedCopyReady();
    expect(drawnFor(map, B)).toBe(trimmed);
    expect(sharedSummary()).toBe(summary);
  });

  it('leaves the next ride’s own view alone when the first one’s copy settles under it', async () => {
    const map = stubMapPort();
    const { port, release } = firstCopyHeld();
    const page = pageOver(port, map);
    await import('../detail/TraceChart');
    mounted = await mount(page(A));
    await arrive();
    await activateWithKeyboard(sharedCopyButton());
    await mounted.rerender(page(B));
    await arrive();

    release();
    // Off the event loop: the held copy still makes its trim key once released.
    for (let turn = 0; turn < 20; turn += 1) await settle();
    expectOwnViewOf(map, B);

    // Nor is it kept for the press: what that shows is this ride's.
    await showSharedCopy();
    expect(drawnFor(map, B)).toBeLessThan(B.points);
    expect(sharedSummary()).toContain('2.0 km');
  });

  it('charts the next ride’s own readings, not the first one’s', async () => {
    const map = stubMapPort();
    const page = pageOver(bothRides(), map);
    await import('../detail/TraceChart');
    mounted = await mount(page(A));
    await arrive();
    const powerSlot = (): string =>
      document.querySelector('[data-oyl-trace-slot="power"]')?.textContent ?? '';
    expect(powerSlot()).toContain(String(A.power));

    await mounted.rerender(page(B));
    await arrive();
    expect(powerSlot()).toContain(String(B.power));
    expect(powerSlot()).not.toContain(String(A.power));
  });

  it('holds through the shell, whose address is what moves the page', async () => {
    const map = stubMapPort();
    globalThis.location.hash = hrefForActivity(A.id);
    mounted = await mount(
      <AppShell
        capabilities={{ bluetooth: undefined, secureContext: true }}
        detail={bothRides()}
        map={() => Promise.resolve(map)}
        basemap={BASEMAP}
      />,
    );
    await arrive();
    await showSharedCopy();
    expect(sharedSummary()).toContain('3.0 km');

    // What an edited address, a bookmark or a jump in the history does.
    globalThis.location.hash = hrefForActivity(B.id);
    globalThis.dispatchEvent(new HashChangeEvent('hashchange'));
    await arrive();
    expectOwnViewOf(map, B);
  });
});

describe('#4574 — a shared copy that failed belongs to one ride', () => {
  /** Ride A's page over `port`, with its shared copy asked for. */
  async function askOnA(port: StubDetail, map: StubMapPort): Promise<(ride: Ride) => JSX.Element> {
    const page = pageOver(port, map);
    await import('../detail/TraceChart');
    mounted = await mount(page(A));
    await arrive();
    await activateWithKeyboard(sharedCopyButton());
    return page;
  }

  async function moveToB(page: (ride: Ride) => JSX.Element): Promise<void> {
    await mounted?.rerender(page(B));
    await arrive();
  }

  /** Off the event loop: a held copy still makes its trim key once let go. */
  async function lateAnswersLand(): Promise<void> {
    for (let turn = 0; turn < 20; turn += 1) await settle();
  }

  it('says nothing on the next ride of a copy that fails after the switch', async () => {
    const map = stubMapPort();
    const { port, settleHeld } = copiesAnswered(['held']);
    const page = await askOnA(port, map);
    expect(sharedCopyPending()).toBe(true);
    await moveToB(page);
    settleHeld('fails');
    await lateAnswersLand();
    expectOwnViewOf(map, B);
  });

  it('leaves a failure already shown behind, and the next ride works out its own copy', async () => {
    const map = stubMapPort();
    const { port } = copiesAnswered(['refused']);
    const page = await askOnA(port, map);
    await sharedCopyReady();
    expect(document.body.textContent).toContain(SHARED_FAILED_TEXT);
    await moveToB(page);
    expectOwnViewOf(map, B);

    await showSharedCopy();
    expect(drawnFor(map, B)).toBeLessThan(B.points);
    expect(sharedSummary()).toContain('2.0 km');
  });

  it('draws nothing on the next ride of another try that succeeds after the switch', async () => {
    const map = stubMapPort();
    const { port, settleHeld } = copiesAnswered(['refused', 'held']);
    const page = await askOnA(port, map);
    await sharedCopyReady();
    await activateWithKeyboard(sharedCopyRetryButton());
    expect(sharedCopyPending()).toBe(true);
    await moveToB(page);
    settleHeld('works');
    await lateAnswersLand();
    expectOwnViewOf(map, B);
  });

  it('leaves the next ride’s copy shown when another try fails after it', async () => {
    const map = stubMapPort();
    const { port, settleHeld } = copiesAnswered(['refused', 'held']);
    const page = await askOnA(port, map);
    await sharedCopyReady();
    await activateWithKeyboard(sharedCopyRetryButton());
    expect(sharedCopyPending()).toBe(true);
    await moveToB(page);
    await showSharedCopy();
    const trimmed = drawnFor(map, B);
    expect(trimmed).toBeLessThan(B.points);
    settleHeld('fails');
    await lateAnswersLand();
    expect(drawnFor(map, B)).toBe(trimmed);
    expect(sharedSummary()).toContain('2.0 km');
    expect(document.body.textContent).not.toContain(SHARED_FAILED_TEXT);
  });
});
