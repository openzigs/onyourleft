// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **What this device holds, and what a saved copy holds of it** — #5068.
 *
 * *Erase this device* may rest on a copy only when everything that is about to
 * go is in it. A count, a clock or a flag set when something is written cannot
 * say that: a ride can be imported, recorded or restored while the copy is
 * being made. So both sides are lists of marks, one for each ride, route,
 * workout and kept picture. `export-everything.ts` makes its list from the rows
 * it wrote, and {@link everythingHeld} is read when the rider presses Erase.
 *
 * A mark is of what the row says and not of its id alone, so an edit since the
 * copy is something that the copy does not hold.
 */

import type { AthleteId } from '@onyourleft/store';

import { ACCOUNT_EXPORT_FRAME_LIMIT, pictureMark, rideMark, rowMark } from './export-everything';
import type { AccountStore, TransferStore } from './store-port';

/**
 * A mark for everything on this device that an erase would take and an export
 * could have carried, and one for each recording not yet saved as a ride, which
 * no export carries.
 */
export async function everythingHeld(
  store: TransferStore & AccountStore,
  athleteId: AthleteId,
): Promise<readonly string[]> {
  const [rides, routes, workouts, pictures, recordings] = await Promise.all([
    store.listActivitySummaries(athleteId),
    store.listRoutes(athleteId),
    store.listWorkouts(athleteId),
    // One more than any copy holds: past that, how many more changes nothing.
    store.listCameraFrames(athleteId, ACCOUNT_EXPORT_FRAME_LIMIT + 1),
    store.readRecordingSessions(athleteId),
  ]);
  return [
    ...rides.map(rideMark),
    ...(await Promise.all([...routes, ...workouts].map(rowMark))),
    ...pictures.map((picture) => pictureMark(picture.id)),
    ...recordings.sessions
      .filter((recording) => recording.savedAs === undefined)
      .map((recording) => `recording ${recording.id}`),
    ...recordings.unreadable.map((recording) => `recording ${String(recording.id)}`),
  ];
}
