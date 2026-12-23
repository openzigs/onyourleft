// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * A saved workout's detail through the real store — #3666: *Delete*, now one
 * visible word with the workout's name kept in its accessible name, still
 * asks first and, confirmed, the workout is gone from a FRESH read of the
 * store: a new store handle, read by a remounted list, not the state of the
 * view that deleted it.
 */

import { seconds, thresholdShare, unixSeconds } from '@onyourleft/domain';
import { openActivityStore, workoutId, type ActivityStore } from '@onyourleft/store';
import {
  ATHLETE_A,
  createStoreHarness,
  seedAthletes,
  type StoreHarness,
} from '@onyourleft/store/testing';
import { afterEach, describe, expect, it } from 'vitest';

import { accessibleName } from '../a11y/audit';
import { activateWithKeyboard, mount, queryAll, settle, type Mounted } from '../testing/mount';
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
    (each) => accessibleName(each) === text,
  );
  if (found === undefined) throw new Error(`no button saying ${text}`);
  return found;
}

describe('deleting a saved workout from its detail — #3666', () => {
  it('asks first, and the workout is gone from a fresh read through a remounted list', async () => {
    const harness = createStoreHarness();
    harnesses.push(harness);
    await seedAthletes(harness);
    await harness.write((store) =>
      store.putWorkout({
        id: workoutId('workout-1'),
        createdBy: ATHLETE_A,
        name: 'Sweet spot',
        workout: {
          name: 'Sweet spot',
          blocks: [{ kind: 'steady', seconds: seconds(600), target: thresholdShare(0.6) }],
        },
        createdAt: unixSeconds(1_700_000_000),
        updatedAt: unixSeconds(1_700_000_000),
      }),
    );

    mounted = await mount(
      <WorkoutsView
        port={{ athleteId: ATHLETE_A, store: freshStore(harness) }}
        now={() => 1_700_000_500}
        selected="workout-1"
      />,
    );
    await settle();
    await activateWithKeyboard(button(mounted.container, 'Delete: Sweet spot'));
    expect(document.body.textContent).toContain('Delete “Sweet spot”?');
    await activateWithKeyboard(button(document.body, 'Delete “Sweet spot”'));
    await settle();
    mounted.unmount();

    // A new handle over the same database, and the list a rider would see.
    mounted = await mount(
      <WorkoutsView
        port={{ athleteId: ATHLETE_A, store: freshStore(harness) }}
        now={() => 1_700_000_600}
      />,
    );
    await settle();
    expect(mounted.container.querySelector('[data-oyl-select="workout-1"]')).toBeNull();
    expect(mounted.container.textContent).toContain('No workouts saved on this device yet.');
    expect(await harness.read((store) => store.listWorkouts(ATHLETE_A))).toEqual([]);
  });
});
