// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Spike S1's read-back of the recording store (#1753). THROWAWAY, never merged.
 *
 * The issue's fourth criterion: the count is what reached IndexedDB **through
 * the app's own recording store**, read back after the ride. This reads the
 * newest saved ride's stream set through `ActivityStore.getStreamSet`, the read
 * the ride detail page uses, and counts the heart-rate slots that are present.
 */

import type { ActivityStore, StreamSet } from '@onyourleft/store';

import { LOCAL_ATHLETE } from '../local-athlete';

/** A run of missing heart-rate slots, in seconds from the ride's start. */
export interface MissingRun {
  readonly fromSecond: number;
  readonly seconds: number;
}

export interface RecordedHeartRate {
  readonly activityId: string;
  readonly startedAtUnix: number;
  readonly sampleInterval: number;
  readonly sampleCount: number;
  /** Slots in `[fromUnix, toUnix)` that hold a heart rate. */
  readonly present: number;
  /** Slots in the same window. */
  readonly slots: number;
  /** Every run of three or more missing slots in the window. */
  readonly missingRuns: readonly MissingRun[];
}

/** Counts present heart-rate slots of one stream set in `[fromUnix, toUnix)`. */
export function countHeartRate(
  set: Pick<StreamSet, 'activityId' | 'startedAt' | 'sampleInterval' | 'sampleCount' | 'channels'>,
  fromUnix: number,
  toUnix: number,
): RecordedHeartRate {
  const samples = set.channels.heartRate ?? [];
  const missingRuns: MissingRun[] = [];
  let present = 0;
  let slots = 0;
  let runStart: number | undefined;
  const close = (endSecond: number): void => {
    if (runStart !== undefined && endSecond - runStart >= 3 * set.sampleInterval) {
      missingRuns.push({ fromSecond: runStart, seconds: endSecond - runStart });
    }
    runStart = undefined;
  };
  for (let i = 0; i < set.sampleCount; i += 1) {
    const offset = i * set.sampleInterval;
    const instant = set.startedAt + offset;
    if (instant < fromUnix || instant >= toUnix) {
      close(offset);
      continue;
    }
    slots += 1;
    if (samples[i] === undefined) {
      runStart ??= offset;
    } else {
      present += 1;
      close(offset);
    }
  }
  close(set.sampleCount * set.sampleInterval);
  return {
    activityId: set.activityId,
    startedAtUnix: set.startedAt,
    sampleInterval: set.sampleInterval,
    sampleCount: set.sampleCount,
    present,
    slots,
    missingRuns,
  };
}

/** The newest saved ride on this device, counted over `[fromMs, toMs)`. */
export async function getRecordedSeries(
  store: Pick<ActivityStore, 'listActivitySummaries' | 'getStreamSet'>,
  fromMs = 0,
  toMs = Number.MAX_SAFE_INTEGER,
): Promise<RecordedHeartRate | undefined> {
  const [newest] = await store.listActivitySummaries(LOCAL_ATHLETE, { limit: 1 });
  if (newest === undefined) {
    return undefined;
  }
  const set = await store.getStreamSet(LOCAL_ATHLETE, newest.id);
  if (set === undefined) {
    return undefined;
  }
  return countHeartRate(set, Math.floor(fromMs / 1000), Math.ceil(toMs / 1000));
}
