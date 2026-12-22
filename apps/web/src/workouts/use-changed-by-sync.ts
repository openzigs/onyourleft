// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The marks of `changed-by-sync.ts`, as a screen that lists saved workouts
 * holds them: read when it mounts, and again each time a sync replaces a
 * workout or another tab writes the marks.
 *
 * ⚠️ **A screen lists its workouts again whenever `generation` changes.** The
 * sentence is shown only on a record whose `updatedAt` is its mark's, so a
 * list read before the replacing write landed would show nothing. Such a
 * list — a record OLDER than its mark — is read again, a few times and no
 * more: a mark may also name a version this device never came to hold (a
 * page that stopped between the mark and the write), and that one is left
 * showing nothing.
 */

import type { WorkoutRecord } from '@onyourleft/store';
import { useCallback, useEffect, useRef, useState } from 'react';

import type { PreferenceStorage } from '../game/hud/announce-preference';

import { marksChangedBySync, onChangedBySync } from './changed-by-sync';

/** How often a list older than a mark is read again for that mark. */
export const STALE_LIST_READS = 3;
/** The wait before each such read, in milliseconds. */
export const STALE_LIST_WAIT_MS = 400;

export interface ChangedBySync {
  /** Each marked workout's id and the version marked, as last read. */
  readonly marks: ReadonlyMap<string, number>;
  /** Changes whenever the workouts are to be listed again. */
  readonly generation: number;
  /** Read the marks again: this screen has just cleared one. */
  readonly refresh: () => void;
}

/** The version of `record` a sync marked, where `record` IS that version. */
export function markedVersionOf(
  marks: ReadonlyMap<string, number>,
  record: WorkoutRecord,
): number | undefined {
  const version = marks.get(record.id);
  return version !== undefined && version === record.updatedAt ? version : undefined;
}

export function useChangedBySync(
  storage: PreferenceStorage | undefined,
  listed: readonly WorkoutRecord[],
): ChangedBySync {
  const [marks, setMarks] = useState<ReadonlyMap<string, number>>(() =>
    marksChangedBySync(storage),
  );
  const [generation, setGeneration] = useState(0);
  const refresh = useCallback(() => {
    setMarks(marksChangedBySync(storage));
  }, [storage]);
  useEffect(
    () =>
      onChangedBySync(() => {
        setMarks(marksChangedBySync(storage));
        setGeneration((count) => count + 1);
      }),
    [storage],
  );
  /** How often each stale version has been read again. */
  const reads = useRef(new Map<string, number>());
  useEffect(() => {
    // The first stale record that still has reads left: one that has used
    // its own does not keep a later one from being read again.
    const stale = listed
      .map((record) => {
        const version = marks.get(record.id);
        const key = `${record.id}\n${String(version)}`;
        return { record, version, key, done: reads.current.get(key) ?? 0 };
      })
      .find(
        ({ record, version, done }) =>
          version !== undefined && record.updatedAt < version && done < STALE_LIST_READS,
      );
    if (stale === undefined) return;
    const { key, done } = stale;
    const timer = setTimeout(() => {
      reads.current.set(key, done + 1);
      setMarks(marksChangedBySync(storage));
      setGeneration((count) => count + 1);
    }, STALE_LIST_WAIT_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [listed, marks, storage]);
  return { marks, generation, refresh };
}
