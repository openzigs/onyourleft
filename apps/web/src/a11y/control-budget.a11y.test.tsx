// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * How many controls each Settings group puts in front of a rider — #3642.
 *
 * Settings was one page of 127 controls. #3642 split it into groups and moved
 * every section unchanged, so each group's count is what it is; this file
 * writes those counts down as a BUDGET, measured, so a group cannot grow
 * without someone changing a number here in a diff. #3643 and #3644 bring two
 * of them down to 16 or fewer, and lower their entries when they do (#3643
 * took Ride screen from 31 to 6).
 *
 * A control counts when it is an `input`, `select`, `textarea` or `button`
 * with no closed `<details>` above it — what a rider meets without opening
 * anything. A section's ⓘ is a `summary`, which is not one of those and is not
 * counted. Read in the populated fixture, where every port answers and every
 * section draws its controls.
 *
 * The counts are published in the test's annotations and in its failure
 * message, so a run shows them whether it passes or not.
 */

import { afterEach, describe, expect, it } from 'vitest';

import type { StoreHarness } from '@onyourleft/store/testing';

import { OSM_ATTRIBUTION, PUBLISHED_BASEMAP_URL } from '../map/basemap';
import { EVERYTHING_OFFERED } from '../shell/offered';
import { hrefForSettingsGroup, routeById } from '../shell/routes';
import { goToHash, openRoute } from '../testing/hierarchy-walk';
import type { Mounted } from '../testing/mount';
import { emptyTransferPort } from '../testing/transfer-port';
import { settingsGroups, type SettingsGroupId } from '../views/settings/groups';

/**
 * Each group's budget: its count as measured on #3642's branch. Lower an
 * entry when a change takes controls away; raising one is a decision, made
 * in the pull request that raises it.
 */
const BUDGET: Readonly<Record<SettingsGroupId, number>> = {
  you: 10,
  // #3644: Appearance (3), Menu sounds (1, its volume hidden until it is on),
  // Music (2), Ride sounds (2) and the Announcements switch (1); the 22
  // interval radios are under its Advanced disclosure. 31 on #3642's branch.
  // #3663: and the workout's block-notes switch (1); the steady power tone's
  // switch is under the same Advanced disclosure.
  'look-and-sound': 10,
  // #3643: Layout (2), Size of the numbers (3) and Ride controls (1); the
  // other 25 are under its Advanced disclosure. 31 on #3642's branch.
  'ride-screen': 6,
  'games-and-world': 13,
  maps: 1,
  'ai-analysis': 10,
  'workout-goals': 10,
  'server-and-storage': 0,
};

let mounted: Mounted | undefined;
let harness: StoreHarness | undefined;

afterEach(async () => {
  mounted?.unmount();
  mounted = undefined;
  await harness?.destroy();
  harness = undefined;
  globalThis.location.hash = '';
});

/** Whether a closed `<details>` hides `element` — its `summary` excepted. */
function tucked(element: Element): boolean {
  for (let node: Element | null = element; node !== null; node = node.parentElement) {
    const parent = node.parentElement;
    if (
      parent?.tagName === 'DETAILS' &&
      !parent.hasAttribute('open') &&
      node.tagName !== 'SUMMARY'
    ) {
      return true;
    }
  }
  return false;
}

/** The controls a rider meets in `root` without opening anything. */
export function controlsInFront(root: Element): Element[] {
  return [...root.querySelectorAll('input, select, textarea, button')].filter(
    (control) => !tucked(control),
  );
}

describe('#3642 — each Settings group’s controls, within its budget', () => {
  it('counts every group, in the populated fixture', async ({ annotate }) => {
    const transfer = await emptyTransferPort();
    harness = transfer.harness;
    mounted = await openRoute(routeById('settings'), true, undefined, {
      transfer: transfer.port,
      basemap: { archiveUrl: PUBLISHED_BASEMAP_URL, attribution: OSM_ATTRIBUTION },
    });
    const counts: Partial<Record<SettingsGroupId, number>> = {};
    for (const group of settingsGroups(EVERYTHING_OFFERED)) {
      await goToHash(hrefForSettingsGroup(group.id));
      const detail = document.querySelector('main [data-oyl-pane="detail"]');
      if (detail === null) throw new Error(`${group.id}: no detail pane`);
      counts[group.id] = controlsInFront(detail).length;
    }
    const table = Object.entries(counts)
      .map(
        ([id, count]) =>
          `${id}: ${String(count)} (budget ${String(BUDGET[id as SettingsGroupId])})`,
      )
      .join('\n');
    await annotate(`Settings controls per group, populated:\n${table}`);
    expect(counts, `Settings controls per group:\n${table}`).toEqual(BUDGET);
  });
});
