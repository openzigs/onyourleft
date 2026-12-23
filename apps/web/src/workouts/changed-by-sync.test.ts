// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  seconds,
  targetWattsOf,
  thresholdShare,
  watts,
  type Workout,
  type WorkoutBlock,
} from '@onyourleft/domain';
import { describe, expect, it } from 'vitest';

import type { PreferenceStorage } from '../game/hud/announce-preference';

import {
  announceChangedBySync,
  clearChangedBySync,
  markChangedBySync,
  marksChangedBySync,
  MOST_MARKED_BY_SYNC,
  nextVersion,
  onChangedBySync,
  restoreChangedBySync,
  SYNC_CHANGED_WORKOUTS_STORAGE_KEY,
  workoutsChangedBySync,
} from './changed-by-sync';
import { changedBySyncSentence, hardestTargetWatts } from './changed-by-sync-sentence';

/** A device's storage, in memory, and what it holds. */
function memory(seed: Record<string, string> = {}) {
  const rows = new Map<string, string>(Object.entries(seed));
  const storage: PreferenceStorage = {
    getItem: (key) => rows.get(key) ?? null,
    setItem: (key, value) => void rows.set(key, value),
  };
  return { rows, storage };
}

const steady = (share: number): WorkoutBlock => ({
  kind: 'steady',
  seconds: seconds(60),
  target: thresholdShare(share),
});

describe('which workouts a sync changed, kept on the device', () => {
  it('reads back a mark and its version through the storage it was written to, and a second reader sees it', () => {
    const { rows, storage } = memory();
    expect([...workoutsChangedBySync(storage)]).toStrictEqual([]);
    markChangedBySync(storage, 'workout-a', 10);
    markChangedBySync(storage, 'workout-b', 20);
    // A reader handed the stored text alone, as a reloaded page is.
    const reloaded = memory({
      [SYNC_CHANGED_WORKOUTS_STORAGE_KEY]: rows.get(SYNC_CHANGED_WORKOUTS_STORAGE_KEY) ?? '',
    });
    expect([...workoutsChangedBySync(reloaded.storage)].sort()).toStrictEqual([
      'workout-a',
      'workout-b',
    ]);
    expect(marksChangedBySync(reloaded.storage).get('workout-b')).toBe(20);
    // An id and a whole number of seconds, and nothing else of a workout.
    expect(rows.get(SYNC_CHANGED_WORKOUTS_STORAGE_KEY)).toBe('[["workout-a",10],["workout-b",20]]');
  });

  it('holds one version of a workout, the last marked, and clears only the one named', () => {
    const { storage } = memory();
    markChangedBySync(storage, 'workout-a', 10);
    markChangedBySync(storage, 'workout-b', 20);
    expect(markChangedBySync(storage, 'workout-a', 11)).toBe(true);
    expect([...marksChangedBySync(storage)].sort()).toStrictEqual([
      ['workout-a', 11],
      ['workout-b', 20],
    ]);
    clearChangedBySync(storage, 'workout-a');
    expect([...workoutsChangedBySync(storage)]).toStrictEqual(['workout-b']);
    clearChangedBySync(storage, 'never-marked');
    expect([...workoutsChangedBySync(storage)]).toStrictEqual(['workout-b']);
  });

  it('clears for a version shown only while that version is the one stored', () => {
    const { storage } = memory();
    markChangedBySync(storage, 'workout-a', 10);
    // Replaced again since the sentence for 10 was shown.
    markChangedBySync(storage, 'workout-a', 11);
    clearChangedBySync(storage, 'workout-a', 10);
    expect(marksChangedBySync(storage).get('workout-a')).toBe(11);
    clearChangedBySync(storage, 'workout-a', 11);
    expect(marksChangedBySync(storage).has('workout-a')).toBe(false);
  });

  it('puts back the mark there was before a refused write, or none', () => {
    const { storage } = memory();
    markChangedBySync(storage, 'workout-a', 10);
    markChangedBySync(storage, 'workout-a', 11);
    restoreChangedBySync(storage, 'workout-a', 10);
    expect(marksChangedBySync(storage).get('workout-a')).toBe(10);
    markChangedBySync(storage, 'workout-b', 5);
    restoreChangedBySync(storage, 'workout-b', undefined);
    expect([...marksChangedBySync(storage)]).toStrictEqual([['workout-a', 10]]);
  });

  it('stamps a replacing record later than the one it replaces and than its mark, in the same second too', () => {
    // The clock has moved on: now.
    expect(nextVersion(100, 50, undefined)).toBe(100);
    // The same second as the record it replaces, and as an earlier mark.
    expect(nextVersion(100, 100, undefined)).toBe(101);
    expect(nextVersion(100, 100, 101)).toBe(102);
    // A record stamped ahead of this device's clock.
    expect(nextVersion(100, 300, 120)).toBe(301);
    // A workout held here for the first time.
    expect(nextVersion(100, undefined, undefined)).toBe(100);
  });

  it('answers whether the mark is on the device, read back', () => {
    const { storage } = memory();
    expect(markChangedBySync(storage, 'workout-a', 10)).toBe(true);
    // Storage that takes the write and keeps nothing of it.
    const dropping: PreferenceStorage = { getItem: () => null, setItem: () => undefined };
    expect(markChangedBySync(dropping, 'workout-a', 10)).toBe(false);
    expect(markChangedBySync(undefined, 'workout-a', 10)).toBe(false);
    // Storage that keeps the version it had: not this one.
    const { storage: kept, rows } = memory();
    markChangedBySync(kept, 'workout-a', 10);
    const frozen: PreferenceStorage = {
      getItem: (key) => rows.get(key) ?? null,
      setItem: () => undefined,
    };
    expect(markChangedBySync(frozen, 'workout-a', 11)).toBe(false);
  });

  it('takes no workout past two hundred, and drops none to make room', () => {
    const { rows, storage } = memory();
    for (let index = 0; index < MOST_MARKED_BY_SYNC; index += 1) {
      expect(markChangedBySync(storage, `w-${String(index)}`, 1)).toBe(true);
    }
    const full = rows.get(SYNC_CHANGED_WORKOUTS_STORAGE_KEY);
    expect(markChangedBySync(storage, 'one-more', 1)).toBe(false);
    // Every earlier mark is still there, the first one made included.
    expect(rows.get(SYNC_CHANGED_WORKOUTS_STORAGE_KEY)).toBe(full);
    const held = workoutsChangedBySync(storage);
    expect(held.size).toBe(MOST_MARKED_BY_SYNC);
    expect(held.has('w-0')).toBe(true);
    expect(held.has('one-more')).toBe(false);
    // One already marked takes a new version, full or not.
    expect(markChangedBySync(storage, 'w-0', 2)).toBe(true);
    expect(workoutsChangedBySync(storage).size).toBe(MOST_MARKED_BY_SYNC);
    // And room made by a clear is room for a new one.
    clearChangedBySync(storage, 'w-7');
    expect(markChangedBySync(storage, 'one-more', 1)).toBe(true);
    expect(workoutsChangedBySync(storage).has('one-more')).toBe(true);
  });

  it('tells each listener that a sync replaced a workout, until it stops listening', () => {
    const heard: string[] = [];
    const stopFirst = onChangedBySync(() => {
      heard.push('first');
      throw new Error('a listener at fault');
    });
    const stopSecond = onChangedBySync(() => heard.push('second'));
    // One listener's fault reaches neither the caller nor the next listener.
    expect(() => {
      announceChangedBySync();
    }).not.toThrow();
    expect(heard).toStrictEqual(['first', 'second']);
    stopFirst();
    announceChangedBySync();
    expect(heard).toStrictEqual(['first', 'second', 'second']);
    stopSecond();
    announceChangedBySync();
    expect(heard).toStrictEqual(['first', 'second', 'second']);
  });

  it('reads a stored value it does not know as no mark, and never throws', () => {
    for (const junk of [
      '',
      'not json',
      '{"a":1}',
      '[1,null,"",{"id":"x"}]',
      '"workout-a"',
      // The shape before a mark named a version.
      '["workout-a","workout-b"]',
      '[["workout-a"],["workout-a","10"],["",10],["workout-a",1.5],["workout-a",-1],["workout-a",10,1]]',
    ]) {
      const { storage } = memory({ [SYNC_CHANGED_WORKOUTS_STORAGE_KEY]: junk });
      expect([...marksChangedBySync(storage)], junk).toStrictEqual([]);
      expect([...workoutsChangedBySync(storage)], junk).toStrictEqual([]);
    }
    // What it can read beside what it cannot.
    const mixed = memory({
      [SYNC_CHANGED_WORKOUTS_STORAGE_KEY]: '["old",["workout-a",10],null]',
    });
    expect([...marksChangedBySync(mixed.storage)]).toStrictEqual([['workout-a', 10]]);
    const refusing: PreferenceStorage = {
      getItem: () => {
        throw new Error('refused');
      },
      setItem: () => {
        throw new Error('refused');
      },
    };
    expect([...workoutsChangedBySync(refusing)]).toStrictEqual([]);
    expect(() => {
      // Not on the device, and said so.
      expect(markChangedBySync(refusing, 'workout-a', 10)).toBe(false);
      clearChangedBySync(refusing, 'workout-a');
      restoreChangedBySync(refusing, 'workout-a', 10);
      markChangedBySync(undefined, 'workout-a', 10);
    }).not.toThrow();
    expect([...workoutsChangedBySync(undefined)]).toStrictEqual([]);
  });
});

describe('the sentence on a changed workout’s row', () => {
  it('names the hardest target in watts, with the player’s own rounding', () => {
    const workout: Workout = {
      name: 'Steps',
      blocks: [
        steady(0.4),
        {
          kind: 'ramp',
          seconds: seconds(60),
          from: thresholdShare(1.213),
          to: thresholdShare(0.5),
        },
        steady(0.9),
      ],
    };
    const threshold = watts(247);
    const hardest = hardestTargetWatts(workout, threshold);
    expect(hardest).toBe(targetWattsOf(threshold, 1.213));
    expect(hardest).toBe(300);
    expect(changedBySyncSentence(hardest)).toBe(
      'A sync changed this workout: its hardest target is now 300 W.',
    );
  });

  it('names the trainer’s minimum where that is above the hardest target, as the session writes it', () => {
    const easy: Workout = { name: 'Easy', blocks: [steady(0.4), steady(0.5)] };
    // 0.5 of 200 W is 100 W; a trainer that accepts no less than 130 W is sent 130 W.
    expect(hardestTargetWatts(easy, watts(200))).toBe(100);
    expect(hardestTargetWatts(easy, watts(200), watts(130))).toBe(130);
    // A minimum at or under the target changes nothing.
    expect(hardestTargetWatts(easy, watts(200), watts(100))).toBe(100);
    expect(hardestTargetWatts(easy, watts(200), watts(40))).toBe(100);
    // And a workout with no target has none, whatever the trainer.
    const free: Workout = { name: 'Free', blocks: [{ kind: 'free-ride', seconds: seconds(60) }] };
    expect(hardestTargetWatts(free, watts(200), watts(130))).toBeUndefined();
  });

  it('says a workout with no target sets none', () => {
    const free: Workout = { name: 'Free', blocks: [{ kind: 'free-ride', seconds: seconds(60) }] };
    expect(hardestTargetWatts(free, watts(250))).toBeUndefined();
    expect(changedBySyncSentence(undefined)).toBe(
      'A sync changed this workout: it now sets no power target.',
    );
  });
});
