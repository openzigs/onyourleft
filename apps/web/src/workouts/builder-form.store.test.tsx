// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * The workout builder on its grid, through the real store — #3671: a workout
 * built of two blocks and saved is read back whole from a FRESH read: a new
 * store handle over the same database, a remounted list, and the saved
 * workout's own detail opened from that list, not the state of the view that
 * built it.
 */

import { openActivityStore, type ActivityStore } from '@onyourleft/store';
import {
  ATHLETE_A,
  createStoreHarness,
  seedAthletes,
  type StoreHarness,
} from '@onyourleft/store/testing';
import { afterEach, describe, expect, it } from 'vitest';

import {
  activateWithKeyboard,
  mount,
  queryAll,
  settle,
  typeInto,
  type Mounted,
} from '../testing/mount';
import { WorkoutsView } from '../views/WorkoutsView';

const harnesses: StoreHarness[] = [];
const opened: ActivityStore[] = [];
let mounted: Mounted | undefined;

afterEach(async () => {
  mounted?.unmount();
  mounted = undefined;
  for (const store of opened.splice(0)) store.close();
  for (const harness of harnesses.splice(0)) await harness.destroy();
});

function freshStore(harness: StoreHarness): ActivityStore {
  const store = openActivityStore(harness.databaseName);
  opened.push(store);
  return store;
}

function button(root: ParentNode, text: string): HTMLElement {
  const found = queryAll<HTMLButtonElement>(root, 'button').find(
    (each) => (each.textContent ?? '') === text,
  );
  if (found === undefined) throw new Error(`no button saying ${text}`);
  return found;
}

function field(root: ParentNode, id: string): HTMLInputElement {
  const found = root.querySelector<HTMLInputElement>(`#${id}`);
  if (found === null) throw new Error(`no field #${id}`);
  return found;
}

describe('a workout built on the grid and saved — #3671', () => {
  it('is read back with both its blocks through a fresh store handle and a remounted view', async () => {
    const harness = createStoreHarness();
    harnesses.push(harness);
    await seedAthletes(harness);

    mounted = await mount(
      <WorkoutsView
        port={{ athleteId: ATHLETE_A, store: freshStore(harness) }}
        now={() => 1_700_000_000}
      />,
    );
    await settle();
    await typeInto(field(mounted.container, 'block-minutes'), '10');
    await typeInto(field(mounted.container, 'block-percent'), '60');
    await activateWithKeyboard(button(mounted.container, 'Add block'));
    await typeInto(field(mounted.container, 'block-minutes'), '5');
    await typeInto(field(mounted.container, 'block-percent'), '105');
    await activateWithKeyboard(button(mounted.container, 'Add block'));
    await typeInto(field(mounted.container, 'workout-name'), 'Two blocks');
    await activateWithKeyboard(button(mounted.container, 'Save workout'));
    await settle();
    mounted.unmount();

    // A new handle over the same database, and the list a rider would see.
    mounted = await mount(
      <WorkoutsView
        port={{ athleteId: ATHLETE_A, store: freshStore(harness) }}
        now={() => 1_700_000_100}
      />,
    );
    await settle();
    const listed = queryAll<HTMLElement>(mounted.container, '[data-oyl-select]');
    expect(listed.map((each) => each.textContent)).toEqual([expect.stringContaining('Two blocks')]);
    const id = listed[0]?.getAttribute('data-oyl-select') ?? '';
    mounted.unmount();

    // …and the saved workout's own detail, opened from that list.
    mounted = await mount(
      <WorkoutsView
        port={{ athleteId: ATHLETE_A, store: freshStore(harness) }}
        now={() => 1_700_000_200}
        selected={id}
      />,
    );
    await settle();
    const rows = queryAll<HTMLElement>(mounted.container, '[data-oyl-block-row]');
    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringContaining('60% of threshold'),
      expect.stringContaining('105% of threshold'),
    ]);
  });
});
