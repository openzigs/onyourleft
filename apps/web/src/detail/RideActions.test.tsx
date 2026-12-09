// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * #4009 on a ride's own page: its title, its *Export* and *Delete*, no
 * developer's text, and the note's disclosure one press away.
 *
 * Every delete is read back through the library port's own reads — the list
 * History draws and Recently deleted — never through the dialog's say-so.
 */

import {
  beatsPerMinute,
  degreesLatitude,
  degreesLongitude,
  unixSeconds,
  watts,
} from '@onyourleft/domain';
import { activityId, athleteId, type ActivityRecord } from '@onyourleft/store';
import { afterEach, describe, expect, it } from 'vitest';

import { DELETE_EXPLAINED_TEXT, DELETE_FAILED_TEXT } from '../library/delete-text';
import { emptyLibraryStore, stubLibrary, type StubLibrary } from '../library/testing';
import type { LibraryPort } from '../library/store-port';
import {
  RIDER_TEXT_DISCLOSURE_DETAIL,
  RIDER_TEXT_DISCLOSURE_LEAD,
  RIDER_TEXT_MODEL_WARNING,
} from '../rider-text/disclosure';
import { HOW_NOTES_ARE_USED } from '../rider-text/RiderTextDisclosure';
import type { RiderTextPort } from '../rider-text/rider-text-port';
import { hrefFor, matchHash, routeById } from '../shell/routes';
import { activateWithKeyboard, mount, queryAll, settle, type Mounted } from '../testing/mount';
import {
  ActivityDetailView,
  NO_CHARTS_TEXT,
  NO_CHARTS_WITH_TRACK_TEXT,
} from '../views/ActivityDetailView';

import { stubActivity, stubDetail, type StubDetail } from './testing';

const ATHLETE = athleteId('athlete-a');
const RIDE = activityId('ride-1');
const NOW = unixSeconds(1_800_000_000);

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  globalThis.location.hash = '';
});

function ride(overrides: Partial<ActivityRecord> = {}): ActivityRecord {
  return stubActivity({ id: RIDE, athleteId: ATHLETE, ...overrides });
}

function detailFor(activity: ActivityRecord, channels = true): StubDetail {
  return stubDetail(ATHLETE, {
    laps: [],
    activity,
    channels: channels
      ? { power: [watts(200), watts(210)], heartRate: [beatsPerMinute(140), beatsPerMinute(141)] }
      : // Position alone: nothing a chart draws (`detail/series.ts`).
        {
          latitude: [degreesLatitude(51.5), degreesLatitude(51.5)],
          longitude: [degreesLongitude(-0.1), degreesLongitude(-0.1)],
        },
  });
}

function libraryWith(activity: ActivityRecord): StubLibrary {
  return { ...stubLibrary(ATHLETE, [activity]), now: () => NOW };
}

async function open(
  activity: ActivityRecord,
  extra: {
    readonly library?: LibraryPort;
    readonly onDeleted?: () => void;
    readonly riderText?: RiderTextPort;
    readonly channels?: boolean;
    readonly embedded?: boolean;
  } = {},
): Promise<void> {
  mounted = await mount(
    <ActivityDetailView
      port={detailFor(activity, extra.channels ?? true)}
      activityId={RIDE}
      library={extra.library}
      onDeleted={extra.onDeleted}
      riderText={extra.riderText}
      embedded={extra.embedded}
    />,
  );
  await settle();
  await settle();
}

function button(text: string): HTMLButtonElement | undefined {
  return queryAll<HTMLButtonElement>(document.body, 'button').find(
    (candidate) => (candidate.textContent ?? '').trim() === text,
  );
}

async function confirmDelete(): Promise<void> {
  await activateWithKeyboard(button('Delete') as HTMLElement);
  await settle();
  await activateWithKeyboard(button('Delete the ride') as HTMLElement);
  await settle();
  await settle();
}

describe('#4009 — the ride’s title', () => {
  it('heads the page with the friendly title, not the saved ISO name', async () => {
    const saved = ride({ name: `Ride ${String(new Date().getFullYear())}-12-08` });
    await open(saved);
    expect(document.querySelector('h2')?.textContent).toBe('Indoor ride · 8 Dec');
    expect(document.body.textContent).not.toContain(saved.name);
  });
});

describe('#4009 — Export on the ride’s page', () => {
  it('links to Files’ Export a ride, opened on this ride', async () => {
    await open(ride());
    const link = queryAll<HTMLAnchorElement>(document.body, 'a').find(
      (anchor) => anchor.textContent === 'Export',
    );
    expect(link).toBeDefined();
    const match = matchHash(link?.getAttribute('href') ?? '');
    expect(match.route.id).toBe('transfer');
    expect(match.parameter).toBe('export');
    expect(new URLSearchParams(match.query ?? '').get('ride')).toBe(RIDE);
  });
});

describe('#4009 — Delete on the ride’s page', () => {
  it('asks first, in the list’s words and with the ride’s title, and deletes nothing until confirmed', async () => {
    const library = libraryWith(ride({ name: 'Tuesday hills' }));
    await open(ride({ name: 'Tuesday hills' }), { library });
    await activateWithKeyboard(button('Delete') as HTMLElement);
    await settle();
    const dialog = document.querySelector('[role="alertdialog"]');
    expect(dialog?.textContent).toContain('Delete “Tuesday hills”?');
    expect(dialog?.textContent).toContain(DELETE_EXPLAINED_TEXT);
    expect(library.deleted).toStrictEqual([]);
  });

  it('moves the ride to Recently deleted, read back through the library, and goes to History', async () => {
    const library = libraryWith(ride());
    await open(ride(), { library });
    await confirmDelete();

    // Read back through the reads History itself makes.
    expect(await library.store.listActivitySummaries(ATHLETE)).toStrictEqual([]);
    const bin = await library.store.listRecentlyDeleted(ATHLETE, NOW);
    expect(bin.map((deleted) => deleted.id)).toStrictEqual([RIDE]);
    expect(bin[0]?.deletedAt).toBe(NOW);
    expect(globalThis.location.hash).toBe(hrefFor(routeById('activities')));
  });

  it('hands the page’s caller the delete instead, where it asks for it', async () => {
    const library = libraryWith(ride());
    let told = 0;
    await open(ride(), {
      library,
      onDeleted: () => {
        told += 1;
      },
    });
    await confirmDelete();
    expect(told).toBe(1);
    expect(globalThis.location.hash).toBe('');
  });

  it('says so, and keeps the dialog open, when the store refuses the delete', async () => {
    const library: LibraryPort = {
      athleteId: ATHLETE,
      now: () => NOW,
      store: emptyLibraryStore(),
    };
    let told = 0;
    await open(ride(), {
      library,
      onDeleted: () => {
        told += 1;
      },
    });
    await confirmDelete();
    const dialog = document.querySelector('[role="alertdialog"]');
    expect(dialog?.textContent).toContain(DELETE_FAILED_TEXT);
    expect(told).toBe(0);
  });

  it('offers no Delete where there is no library to delete through, and still offers Export', async () => {
    await open(ride());
    expect(button('Delete')).toBeUndefined();
    expect(
      queryAll<HTMLAnchorElement>(document.body, 'a').some(
        (anchor) => anchor.textContent === 'Export',
      ),
    ).toBe(true);
  });
});

describe('#4009 — no developer’s text, and lines that read right for the ride', () => {
  it('says an indoor ride with nothing to chart kept no readings, never that it stored a track', async () => {
    await open(ride({ hasPosition: false }), { channels: false });
    expect(document.body.textContent).toContain(NO_CHARTS_TEXT);
    expect(document.body.textContent).not.toContain(NO_CHARTS_WITH_TRACK_TEXT);
    expect(document.body.textContent).not.toContain('stored a track');
  });

  it('says an outdoor ride with nothing to chart kept its track', async () => {
    await open(ride({ hasPosition: true }), { channels: false });
    expect(document.body.textContent).toContain(NO_CHARTS_WITH_TRACK_TEXT);
  });

  it('says a ride with no power or heart rate was not estimated, with no dash left as a placeholder', async () => {
    await open(ride({ averagePower: undefined }), { channels: false });
    const calories = document.querySelector('[data-oyl-calories]');
    expect(calories?.textContent).toBe(
      'CaloriesNot estimated: no power or heart rate was recorded.',
    );
  });
});

describe('#4009 — the note’s disclosure', () => {
  it('keeps where the note goes on the screen, and the rest behind How notes are used', async () => {
    const riderText: RiderTextPort = {
      athleteId: ATHLETE,
      now: () => NOW,
      newDocumentId: () => 'document-1',
      store: {
        getRiderText: () => Promise.resolve(undefined),
        putRiderText: () => Promise.reject(new Error('not in this test')),
        listRiderTexts: () => Promise.resolve([]),
        deleteRiderText: () => Promise.resolve(false),
      },
    };
    await open(ride(), { riderText });
    const summary = queryAll(document.body, 'summary').find(
      (element) => element.textContent === HOW_NOTES_ARE_USED,
    );
    expect(summary).toBeDefined();
    const details = summary?.closest('details');
    expect(details?.open).toBe(false);
    expect(details?.textContent).toContain(RIDER_TEXT_DISCLOSURE_DETAIL);
    expect(details?.textContent).toContain(RIDER_TEXT_MODEL_WARNING);
    expect(details?.textContent).not.toContain(RIDER_TEXT_DISCLOSURE_LEAD);
    const lead = queryAll(document.body, '[data-oyl-kept-visible] p').find(
      (element) => element.textContent === RIDER_TEXT_DISCLOSURE_LEAD,
    );
    expect(lead?.closest('details')).toBeNull();
  });

  it('draws the race consent as the app’s own switch', async () => {
    await open(ride());
    const box = document.querySelector<HTMLInputElement>('.oyl-race-consent input');
    expect(box?.getAttribute('role')).toBe('switch');
  });
});
