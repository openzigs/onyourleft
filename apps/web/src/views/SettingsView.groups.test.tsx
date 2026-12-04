// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * Settings as a list of groups beside the chosen one — #3642.
 *
 * - On one pane `#/settings` is the list alone: eight links and no control.
 * - On two panes it is the list with **You** beside it, and the You row
 *   `aria-current`, without the address being rewritten.
 * - An address naming no group says so, and never shows the iOS "coming
 *   later" line.
 * - **Every group's controls still work across a reload.** For one control per
 *   group, the control is changed, the app is unmounted and mounted again
 *   over the same store and the same device storage — what a reload is — the
 *   group is opened at its address, and the new value is read back from the
 *   fresh screen. This is docs/agents/quality-gate.md §5's defect shape, a write
 *   the read cannot see, and an assertion on the screen that made the change
 *   would not catch it: the screen holds the value it was just given.
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  ATHLETE_A,
  createStoreHarness,
  indexedDbStoreFactory,
  seedAthletes,
  type PersistentStore,
  type StoreHarness,
} from '@onyourleft/store/testing';
import { unixSeconds } from '@onyourleft/domain';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { THEME_OVERRIDE_ATTRIBUTE } from '../design/theme-selection';
import { OSM_ATTRIBUTION, PUBLISHED_BASEMAP_URL } from '../map/basemap';
import { AppShell, type AppShellProps } from '../shell/AppShell';
import { SELECTED_HEADING_ID } from '../shell/ListDetail';
import { NOT_ON_IOS_YET_TEXT } from '../shell/offered';
import { hrefFor, hrefForSettingsGroup, routeById } from '../shell/routes';
import type { CapabilityProbe } from '../support/bluetooth-support';
import { mount, queryAll, settle, submitForm, typeInto, type Mounted } from '../testing/mount';
import { answerTwoPanes } from '../testing/panes';
import { FIELD_WORDS } from '../workout-goals/wording';

import { NO_SETTINGS_GROUP_HEADING, NO_SETTINGS_GROUP_TEXT } from './SettingsView';
import type { SettingsGroupId } from './settings/groups';

import '../shell/lazy/more';

// `join` rather than `new URL(…, import.meta.url)`, which Vite rewrites into an asset URL.
const themeCss = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '../design/theme.css'),
  'utf8',
);

const NO_BLUETOOTH: CapabilityProbe = { bluetooth: undefined, secureContext: true };

let harness: StoreHarness;
let writer: PersistentStore;
let mounted: Mounted | undefined;
let restorePanes: (() => void) | undefined;

beforeEach(async () => {
  harness = createStoreHarness();
  await seedAthletes(harness);
  writer = indexedDbStoreFactory.open(harness.databaseName);
  localStorage.clear();
});

afterEach(async () => {
  mounted?.unmount();
  mounted = undefined;
  restorePanes?.();
  restorePanes = undefined;
  writer.close();
  await harness.destroy();
  localStorage.clear();
  document.documentElement.removeAttribute(THEME_OVERRIDE_ATTRIBUTE);
  globalThis.location.hash = '';
});

/**
 * The shell over this store and this device's storage, as `main.tsx` builds
 * it: the units read off the athlete row before the first paint, every port
 * scoped to the one athlete.
 */
async function app(at: string): Promise<void> {
  const athlete = await writer.getAthlete(ATHLETE_A);
  const props: AppShellProps = {
    capabilities: NO_BLUETOOTH,
    units: athlete?.units ?? 'metric',
    settings: { store: writer, athleteId: ATHLETE_A },
    maskedWords: { store: writer, athleteId: ATHLETE_A },
    workoutGoals: { store: writer, athleteId: ATHLETE_A, now: () => unixSeconds(1_790_000_000) },
    basemap: { archiveUrl: PUBLISHED_BASEMAP_URL, attribution: OSM_ATTRIBUTION },
  };
  globalThis.location.hash = at;
  mounted = await mount(<AppShell {...props} />);
  for (let round = 0; round < 6; round += 1) await settle();
}

/**
 * A reload: the app goes, and comes back over the same store — a new
 * connection to the same database — and the same `localStorage`, at `at`.
 */
async function reload(at: string): Promise<void> {
  mounted?.unmount();
  mounted = undefined;
  writer.close();
  writer = indexedDbStoreFactory.open(harness.databaseName);
  // The page's palette is held on the document for the page's life; a reload
  // starts from what the device kept, so the held choice goes with the page.
  document.documentElement.removeAttribute(THEME_OVERRIDE_ATTRIBUTE);
  await app(at);
}

function main(): HTMLElement {
  const found = document.querySelector<HTMLElement>('main');
  if (found === null) throw new Error('the shell rendered no main');
  return found;
}

function rows(): HTMLAnchorElement[] {
  return queryAll<HTMLAnchorElement>(main(), '[data-oyl-pane="list"] a[data-oyl-select]');
}

function groupHeading(): string {
  return document.getElementById(SELECTED_HEADING_ID)?.textContent ?? '';
}

async function click(element: HTMLElement | null | undefined): Promise<void> {
  if (element === null || element === undefined) throw new Error('nothing to press');
  await act(async () => {
    element.click();
    await Promise.resolve();
  });
  for (let round = 0; round < 6; round += 1) await settle();
}

function labelled(text: string): HTMLInputElement {
  const label = queryAll<HTMLLabelElement>(main(), 'label').find(
    (each) => each.textContent?.trim() === text,
  );
  const control =
    label?.htmlFor === undefined || label.htmlFor === ''
      ? label?.querySelector('input')
      : document.getElementById(label.htmlFor);
  if (!(control instanceof HTMLInputElement)) throw new Error(`no box labelled ${text}`);
  return control;
}

describe('#3642 — Settings opens on its list of groups', () => {
  it('on one pane shows eight links and no form control', async () => {
    restorePanes = answerTwoPanes(false, themeCss);
    await app(hrefFor(routeById('settings')));
    expect(rows().map((row) => row.textContent)).toEqual([
      'You',
      'Look and sound',
      'Ride screen',
      'Games and world',
      'Maps',
      'AI analysis',
      'Workout goals',
      'Server and storage',
    ]);
    expect(main().querySelectorAll('input, select, textarea, button')).toHaveLength(0);
    expect(document.getElementById(SELECTED_HEADING_ID)).toBeNull();
    // Each row is named by its label and described by its line.
    for (const row of rows()) {
      const line = document.getElementById(row.getAttribute('aria-describedby') ?? '');
      expect(line?.textContent, row.textContent).not.toBe('');
    }
  });

  it('on two panes shows the list with You beside it, the You row current, and keeps the address', async () => {
    restorePanes = answerTwoPanes(true, themeCss);
    await app(hrefFor(routeById('settings')));
    expect(groupHeading()).toBe('You');
    expect(rows().map((row) => row.getAttribute('aria-current'))).toEqual([
      'true',
      null,
      null,
      null,
      null,
      null,
      null,
      null,
    ]);
    expect(main().querySelector('#oyl-units-heading')).not.toBeNull();
    expect(globalThis.location.hash).toBe('#/settings');
  });

  it('marks the chosen row current, not You, once another group is chosen', async () => {
    restorePanes = answerTwoPanes(true, themeCss);
    await app(hrefForSettingsGroup('maps'));
    expect(groupHeading()).toBe('Maps');
    const current = rows().filter((row) => row.getAttribute('aria-current') === 'true');
    expect(current.map((row) => row.textContent)).toEqual(['Maps']);
  });

  it('says there is no group at an address that names none, and never the iOS line', async () => {
    for (const wide of [false, true]) {
      restorePanes = answerTwoPanes(wide, themeCss);
      await app('#/settings/selected/nope');
      expect(groupHeading()).toBe(NO_SETTINGS_GROUP_HEADING);
      expect(main().textContent).toContain(NO_SETTINGS_GROUP_TEXT);
      expect(main().textContent).not.toContain(NOT_ON_IOS_YET_TEXT);
      // A way back to the list: the layout's own on one pane, the heading's on two.
      const back = queryAll<HTMLAnchorElement>(
        main(),
        '[data-oyl-pane="detail"] a[href="#/settings"]',
      );
      expect(back.map((link) => link.textContent)).toEqual(['All settings']);
      mounted?.unmount();
      mounted = undefined;
      restorePanes();
      restorePanes = undefined;
    }
  });
});

describe('#3642 — one control per group, changed, then read back after a reload', () => {
  /** Open `group`, change one of its controls, reload, and read it back from the fresh screen. */
  const cases: readonly {
    readonly group: SettingsGroupId;
    readonly what: string;
    readonly change: () => Promise<void>;
    readonly readBack: () => string | boolean | undefined;
    readonly expected: string | boolean;
  }[] = [
    {
      group: 'you',
      what: 'Units',
      change: () => click(document.querySelector<HTMLInputElement>('#oyl-units-imperial')),
      readBack: () => document.querySelector<HTMLInputElement>('#oyl-units-imperial')?.checked,
      expected: true,
    },
    {
      group: 'look-and-sound',
      what: 'Appearance',
      change: () => click(document.querySelector<HTMLInputElement>('#oyl-theme-light')),
      readBack: () => document.querySelector<HTMLInputElement>('#oyl-theme-light')?.checked,
      expected: true,
    },
    {
      group: 'ride-screen',
      what: 'the HUD’s size of the numbers',
      change: () =>
        click(queryAll<HTMLInputElement>(main(), 'input[name="oyl-hud-text-size"]').at(-1)),
      readBack: () =>
        queryAll<HTMLInputElement>(main(), 'input[name="oyl-hud-text-size"]').at(-1)?.checked,
      expected: true,
    },
    {
      group: 'games-and-world',
      what: 'Draft',
      change: () => click(main().querySelector<HTMLInputElement>('.oyl-draft-reading input')),
      readBack: () => main().querySelector<HTMLInputElement>('.oyl-draft-reading input')?.checked,
      // On by default (#787): the change is to off.
      expected: false,
    },
    {
      group: 'maps',
      what: 'the map-tile switch',
      change: () => click(main().querySelector<HTMLInputElement>('.oyl-map-tiles input')),
      readBack: () => main().querySelector<HTMLInputElement>('.oyl-map-tiles input')?.checked,
      // On by default (the owner's decision of 2026-09-25): the change is to off.
      expected: false,
    },
    {
      group: 'ai-analysis',
      what: 'a masked word',
      change: async () => {
        await typeInto(labelled('A word or phrase to mask'), 'Larkfield');
        const form = main().querySelector<HTMLFormElement>('.oyl-masked-words form');
        if (form === null) throw new Error('no masked-words form');
        await submitForm(form);
        for (let round = 0; round < 6; round += 1) await settle();
      },
      readBack: () =>
        queryAll(main(), '.oyl-masked-words__word')
          .map((word) => word.textContent)
          .join(','),
      expected: 'Larkfield',
    },
    {
      group: 'workout-goals',
      what: 'a workout goal',
      change: async () => {
        await typeInto(labelled(FIELD_WORDS.durationMinutes.label), '90');
        const form = main().querySelector<HTMLFormElement>('form.oyl-workout-goals__form');
        if (form === null) throw new Error('no workout goals form');
        await submitForm(form);
        for (let round = 0; round < 6; round += 1) await settle();
      },
      readBack: () => labelled(FIELD_WORDS.durationMinutes.label).value,
      expected: '90',
    },
  ];

  for (const { group, what, change, readBack, expected } of cases) {
    it(`${group}: ${what}`, async () => {
      const at = hrefForSettingsGroup(group);
      await app(at);
      expect(readBack(), `${what} starts at the value it is changed to`).not.toBe(expected);
      await change();
      await reload(at);
      expect(groupHeading()).not.toBe('');
      expect(readBack(), `${what} after a reload`).toBe(expected);
    });
  }
});
