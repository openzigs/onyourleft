// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * How often `useChangedBySync` has a screen list its workouts again while a
 * listed record is older than its mark: a fixed number of times for each such
 * record, and each record its own. Read through a screen as `WorkoutPanel` is
 * one — it lists again whenever `generation` changes, and shows a workout as
 * changed where `markedVersionOf` says so.
 */

import { useEffect, useState, type JSX } from 'react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { WorkoutRecord } from '@onyourleft/store';

import type { PreferenceStorage } from '../game/hud/announce-preference';
import { mount, type Mounted } from '../testing/mount';
import { markChangedBySync } from './changed-by-sync';
import {
  markedVersionOf,
  STALE_LIST_READS,
  STALE_LIST_WAIT_MS,
  useChangedBySync,
} from './use-changed-by-sync';

function memoryStorage(): PreferenceStorage {
  const rows = new Map<string, string>();
  return {
    getItem: (key) => rows.get(key) ?? null,
    setItem: (key, value) => {
      rows.set(key, value);
    },
  };
}

/** Only what the hook reads of a record: which workout, and which version. */
const held = (id: string, updatedAt: number): WorkoutRecord =>
  ({ id, updatedAt }) as unknown as WorkoutRecord;

/** A screen over `store`: it lists on mount and whenever `generation` changes. */
function Screen({
  storage,
  store,
  onList,
}: {
  readonly storage: PreferenceStorage;
  readonly store: { records: readonly WorkoutRecord[] };
  readonly onList: () => void;
}): JSX.Element {
  const [listed, setListed] = useState<readonly WorkoutRecord[]>([]);
  const { marks, generation } = useChangedBySync(storage, listed);
  useEffect(() => {
    onList();
    setListed([...store.records]);
  }, [generation, onList, store]);
  return (
    <ul>
      {listed.map((record) => (
        <li key={record.id} data-changed={markedVersionOf(marks, record) !== undefined}>
          {record.id}
        </li>
      ))}
    </ul>
  );
}

let mounted: Mounted | undefined;

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  vi.useRealTimers();
});

const waits = async (count: number): Promise<void> => {
  for (let each = 0; each < count; each += 1) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(STALE_LIST_WAIT_MS);
    });
  }
};

const changed = (id: string): boolean =>
  [...document.querySelectorAll('li')].some(
    (row) => row.textContent === id && row.getAttribute('data-changed') === 'true',
  );

describe('a list older than a mark is read again', () => {
  it('a fixed number of times, and no more, for a version the list never holds', async () => {
    const storage = memoryStorage();
    markChangedBySync(storage, 'first', 5);
    const store = { records: [held('first', 1)] };
    const onList = vi.fn();
    mounted = await mount(<Screen storage={storage} store={store} onList={onList} />);
    expect(onList).toHaveBeenCalledTimes(1);

    await waits(STALE_LIST_READS + 4);

    expect(onList).toHaveBeenCalledTimes(1 + STALE_LIST_READS);
    expect(changed('first')).toBe(false);
  });

  it('for a second such record too, once the first has had its reads', async () => {
    const storage = memoryStorage();
    markChangedBySync(storage, 'first', 5);
    markChangedBySync(storage, 'second', 7);
    const store = { records: [held('first', 1), held('second', 1)] };
    const onList = vi.fn();
    mounted = await mount(<Screen storage={storage} store={store} onList={onList} />);

    // The first record's reads go by, and its version never arrives.
    await waits(STALE_LIST_READS);
    expect(onList).toHaveBeenCalledTimes(1 + STALE_LIST_READS);
    expect(changed('second')).toBe(false);

    // The second record's marked version is now held: the next read lists it.
    store.records = [held('first', 1), held('second', 7)];
    await waits(1);
    expect(changed('second')).toBe(true);
    expect(changed('first')).toBe(false);

    // Nothing stale has reads left, so the list is read no further.
    await waits(STALE_LIST_READS + 2);
    expect(onList).toHaveBeenCalledTimes(2 + STALE_LIST_READS);
  });
});
