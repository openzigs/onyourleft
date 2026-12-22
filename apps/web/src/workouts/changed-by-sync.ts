// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **Which saved workouts a sync changed since the rider last started them**,
 * and the one sentence the Ride screen shows for each.
 *
 * ## Why
 *
 * A sync brings back a workout another device changed, under the id and
 * usually the name it already had here (`instance/sync.ts` §9). The row on
 * the Ride screen then reads as it did, and its targets may not be what they
 * were. So the workout is marked when the sync writes it, and its row says so
 * with the number that matters before a press: the hardest target it will set
 * on the trainer, in watts, from the rider's own threshold.
 *
 * ## What it is, and is not
 *
 * A mark, read by the Ride screen and by nothing else. ⚠️ **It decides no
 * target and takes part in no write to a trainer**: the record a start hands
 * on is the one the Ride screen listed, marked or not, and the number in the
 * sentence is worked out from that same record, for the sentence alone, with
 * the player's own rounding (`@onyourleft/domain` §`targetWattsOf`) and the
 * session's own rule for a trainer whose minimum is above it
 * ({@link hardestTargetWatts}). A heart-rate hold's ceiling is rounded DOWN
 * by the player, so for one the sentence may read 1 W above it.
 *
 * ## A mark names a VERSION of a workout
 *
 * The id, and the `updatedAt` the sync stamped on the record it wrote. The
 * sync makes that stamp later than the record it replaces and than any mark
 * the workout already had ({@link nextVersion}), so two replacements in one
 * second are still two versions.
 *
 * - The sentence is shown only on a listed record whose `updatedAt` IS the
 *   mark's: never an older record's number under a newer mark.
 * - A start clears the mark only if what is stored is still the version
 *   whose sentence that start was described by ({@link clearChangedBySync}).
 *
 * ## When a mark is set and when it goes
 *
 * - Set by a sync that REPLACED a workout this device already held, BEFORE
 *   it replaces it. A workout brought here for the first time is not
 *   marked: there is no earlier version of it on this device for the rider
 *   to have in mind. ⚠️ A mark that cannot be stored and read back — storage
 *   that refuses, or a full list — and the sync does not replace the
 *   workout ({@link markChangedBySync} answers `false`). A write the store
 *   then refuses puts back the mark there was ({@link restoreChangedBySync}).
 * - Gone when the rider starts that workout from a row or card that SHOWED
 *   that version's sentence, and the workout is loaded.
 * - Gone when the workout is deleted on this device (`WorkoutsView`), and
 *   at the next sync for one this device no longer holds, however it went.
 * - Gone with *Erase everything* ({@link changedBySyncEraser}).
 *
 * Nothing else takes a mark away: not a later sync, and not a change made
 * here.
 *
 * ## On the device
 *
 * `localStorage`, through the same `PreferenceStorage` double as the other
 * device-local memory (`ride/trainer-target-memory.ts`): a list of pairs, a
 * workout id and a whole number of seconds, and nothing else — no name, no
 * block, no target. At most {@link MOST_MARKED_BY_SYNC}: a full list takes
 * no new workout and drops none. A stored value this build does not read is
 * no mark at all, and storage that cannot be read or written is the same:
 * every function here answers, and none throws.
 */

import { targetWattsOf, type Watts, type Workout } from '@onyourleft/domain';

import type { PreferenceStorage } from '../game/hud/announce-preference';

import { hardestShare } from './library';

/** Namespaced, because the origin is shared. The `v1` is the shape's. */
export const SYNC_CHANGED_WORKOUTS_STORAGE_KEY = 'oyl.workouts.changedBySync.v1';

/**
 * How many workouts are marked at once: twice the number a list shows
 * (`store-port.ts` §`WORKOUT_LIST_LIMIT`). A bound, not a need.
 */
export const MOST_MARKED_BY_SYNC = 200;

/** A workout's id and the `updatedAt` of the version a sync wrote. */
type Mark = readonly [id: string, version: number];

const isMark = (each: unknown): each is Mark =>
  Array.isArray(each) &&
  each.length === 2 &&
  typeof each[0] === 'string' &&
  each[0] !== '' &&
  typeof each[1] === 'number' &&
  Number.isSafeInteger(each[1]) &&
  each[1] >= 0;

function read(storage: PreferenceStorage | undefined): Mark[] {
  if (storage === undefined) return [];
  try {
    const raw = storage.getItem(SYNC_CHANGED_WORKOUTS_STORAGE_KEY);
    if (raw === null) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isMark);
  } catch {
    return [];
  }
}

function write(storage: PreferenceStorage | undefined, marks: readonly Mark[]): void {
  if (storage === undefined) return;
  try {
    storage.setItem(SYNC_CHANGED_WORKOUTS_STORAGE_KEY, JSON.stringify(marks));
  } catch {
    // Storage that refuses the write keeps what it had.
  }
}

/** Each marked workout's id and the version marked. The last pair for an id is the one read. */
export function marksChangedBySync(
  storage: PreferenceStorage | undefined,
): ReadonlyMap<string, number> {
  return new Map(read(storage));
}

/** The ids of the workouts a sync changed that the rider has not started since. */
export function workoutsChangedBySync(storage: PreferenceStorage | undefined): ReadonlySet<string> {
  return new Set(marksChangedBySync(storage).keys());
}

/**
 * The `updatedAt` a sync stamps on the record it writes over `replaced`: now,
 * or later where that would not be later than the record it replaces and
 * than the mark the workout already has. ⚠️ Whole seconds, so two
 * replacements in one second would otherwise be one version.
 */
export function nextVersion(
  now: number,
  replaced: number | undefined,
  marked: number | undefined,
): number {
  return Math.max(now, (replaced ?? -1) + 1, (marked ?? -1) + 1);
}

/**
 * A sync is about to replace the workout `id` on this device with the record
 * stamped `version`. Answers whether that mark is on the device, READ BACK:
 * `false` from storage that kept nothing, and from a list already holding
 * {@link MOST_MARKED_BY_SYNC} other workouts, which is left as it was. ⚠️ The
 * sync replaces nothing on `false`.
 */
export function markChangedBySync(
  storage: PreferenceStorage | undefined,
  id: string,
  version: number,
): boolean {
  const held = read(storage);
  const others = held.filter(([each]) => each !== id);
  if (others.length === held.length && held.length >= MOST_MARKED_BY_SYNC) return false;
  write(storage, [...others, [id, version]]);
  return marksChangedBySync(storage).get(id) === version;
}

/**
 * The mark of the workout `id` as it was before a write the store refused:
 * `previous`, or none.
 */
export function restoreChangedBySync(
  storage: PreferenceStorage | undefined,
  id: string,
  previous: number | undefined,
): void {
  const others = read(storage).filter(([each]) => each !== id);
  write(storage, previous === undefined ? others : [...others, [id, previous]]);
}

const listeners = new Set<() => void>();

/**
 * Told each time a sync has replaced a marked workout on this device, AFTER
 * the workout is written, and each time another tab of this app has written
 * the marks (the browser's `storage` event): the Ride screen reads its
 * workouts and their marks again. Answers the way to stop being told.
 */
export function onChangedBySync(listener: () => void): () => void {
  listeners.add(listener);
  const fromAnotherTab = (event: StorageEvent): void => {
    // `null`: the whole storage was cleared.
    if (event.key === null || event.key === SYNC_CHANGED_WORKOUTS_STORAGE_KEY) listener();
  };
  const page = typeof window === 'undefined' ? undefined : window;
  page?.addEventListener('storage', fromAnotherTab);
  return () => {
    listeners.delete(listener);
    page?.removeEventListener('storage', fromAnotherTab);
  };
}

/** The sync's half of {@link onChangedBySync}. Never throws. */
export function announceChangedBySync(): void {
  for (const listener of [...listeners]) {
    try {
      listener();
    } catch {
      // One listener's fault is not the sync's, nor the next listener's.
    }
  }
}

/**
 * The mark of the workout `id` goes. With `shown`, only if what is stored is
 * still that version — the one whose sentence a start was described by.
 * Without it, whatever is stored: the workout is gone.
 */
export function clearChangedBySync(
  storage: PreferenceStorage | undefined,
  id: string,
  shown?: number,
): void {
  const held = read(storage);
  const stored = new Map(held).get(id);
  if (stored === undefined || (shown !== undefined && stored !== shown)) return;
  write(
    storage,
    held.filter(([each]) => each !== id),
  );
}

/**
 * The erase's half: forget every mark (`transfer/erase-device.ts`
 * §`eraseDevice`'s `changedWorkouts`). Never throws.
 */
export function changedBySyncEraser(storage: Pick<Storage, 'removeItem'> | undefined): {
  forget(): void;
} {
  return {
    forget: () => {
      try {
        storage?.removeItem(SYNC_CHANGED_WORKOUTS_STORAGE_KEY);
      } catch {
        // Storage refused: nothing more this device can do about it.
      }
    },
  };
}

/**
 * The hardest target the trainer is sent for `workout`, in watts at
 * `thresholdPower` — the player's own rounding — or `undefined` for a workout
 * with no target. `trainerMinimum` is the least the connected trainer says
 * it accepts: a target under it is written AS that minimum
 * (`workout/session.ts` §`write-target`, #1297), so the number here is the
 * minimum then, and never reads lower than what is sent.
 */
export function hardestTargetWatts(
  workout: Workout,
  thresholdPower: Watts,
  trainerMinimum?: Watts,
): Watts | undefined {
  const share = hardestShare(workout);
  if (share === undefined) return undefined;
  const asked = targetWattsOf(thresholdPower, share);
  return trainerMinimum !== undefined && asked < trainerMinimum ? trainerMinimum : asked;
}

/** The sentence on a marked workout's row, above its *Ride*. */
export function changedBySyncSentence(hardest: Watts | undefined): string {
  return hardest === undefined
    ? 'A sync changed this workout: it now sets no power target.'
    : `A sync changed this workout: its hardest target is now ${String(Math.round(hardest))} W.`;
}
