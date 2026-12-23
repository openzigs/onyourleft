// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * *Ride it* on a saved workout — #3667, #4588.
 *
 * The same way as a built-in's (`built-in-ride.ts`): a link to the Ride
 * screen with the workout in its query, which `WorkoutPanel` offers first and
 * the rider starts with the one press there. ⚠️ Following it asks the trainer
 * for nothing and writes nothing: it only says which workout is offered.
 *
 * The address carries the workout's id and never its contents, so what is
 * offered is the workout as this device has it now.
 *
 * ⚠️ **The id is found in the rider's own list, never looked up alone.** An
 * address is any link, and a read by id without the owner is the cross-athlete
 * defect `SECURITY.md` names. So the Ride screen reads
 * `listWorkouts(athleteId, WORKOUT_LIST_LIMIT)`, as its chooser does, and an
 * id that is not in it is {@link NOT_AMONG_SAVED}, whoever's it is.
 *
 * ⚠️ **That read follows a sync, as the chooser's does**
 * (`use-changed-by-sync.ts`): a workout a sync replaced while the screen is
 * open is read again, so what is offered is never an older record beside a
 * newer mark.
 */

import { workoutId, type WorkoutId, type WorkoutRecord } from '@onyourleft/store';
import { useEffect, useMemo, useState } from 'react';

import { deviceStorage } from '../game/hud/announce-preference';
import { hrefFor, routeById } from '../shell/routes';
import type { OfferedWorkout } from './built-in-ride';
import { WORKOUT_LIST_LIMIT, type WorkoutPort } from './store-port';
import { useChangedBySync } from './use-changed-by-sync';

/**
 * What the query's `workout` starts with for a saved workout: never a
 * built-in's `built-in:`, so one address is never both.
 */
export const SAVED_RIDE_PREFIX = 'saved-';

/** The query key, shared with a built-in's address. */
const WORKOUT_KEY = 'workout';

/** *Ride it*'s address: the Ride screen, with this saved workout to offer first. */
export function hrefForRidingSaved(id: WorkoutId): string {
  const params = new URLSearchParams({ [WORKOUT_KEY]: `${SAVED_RIDE_PREFIX}${id}` });
  return `${hrefFor(routeById('ride'))}?${params.toString()}`;
}

/**
 * The saved workout's id in the Ride screen's query, or `undefined` for none.
 * Total: an id the store could not hold is no workout, never an error.
 */
export function savedRideFromQuery(query: string | undefined): WorkoutId | undefined {
  const value = new URLSearchParams(query ?? '').get(WORKOUT_KEY);
  if (value?.startsWith(SAVED_RIDE_PREFIX) !== true) return undefined;
  try {
    return workoutId(value.slice(SAVED_RIDE_PREFIX.length));
  } catch {
    return undefined;
  }
}

/** The saved workout an address asks for, as the Ride screen offers it. */
export type SavedRideOffer =
  | {
      readonly status: 'offered';
      readonly record: WorkoutRecord;
      readonly saved: true;
      /** Never: only a threshold test is ridden from one (`built-in-ride.ts`). */
      readonly startingPoint?: undefined;
    }
  | { readonly status: 'missing' }
  /** The list could not be read, so whether it holds the workout is not known. */
  | { readonly status: 'unread' };

/** What an address can ask the Ride screen to offer: a built-in or a saved workout. */
export type RideOffer = OfferedWorkout | SavedRideOffer;

/**
 * Said when the address's workout is not in the list the Ride screen reads.
 * True of every case (#4663): a deleted workout, another athlete's, and one
 * past the newest {@link WORKOUT_LIST_LIMIT}, which IS saved on this device and
 * whose own page still opens. ⚠️ DRAFT wording.
 */
export const NOT_AMONG_SAVED = 'That workout was not found among your saved workouts.';

/** Said when the saved workouts could not be read. */
export const SAVED_NOT_READ =
  'Your saved workouts could not be read on this device. You can still ride without one.';

/**
 * Said beside the chooser's own list when only the Ride screen's read of the
 * saved workouts failed (#4699): {@link SAVED_NOT_READ} would be false over a
 * list that was read. Coming back by *Ride it* reads it again. ⚠️ DRAFT wording.
 */
export const CHOSEN_NOT_READ =
  'The workout you chose could not be read. Go back to Workouts and press Ride it again.';

/**
 * The saved workout `id` names, found in the rider's own list. `undefined`
 * while it is read, and with no id or no store. A read that failed is
 * `unread`, which is not "missing" (#4663).
 */
export function useSavedRide(
  port: WorkoutPort | undefined,
  id: WorkoutId | undefined,
): SavedRideOffer | undefined {
  const [read, setRead] = useState<{ id: WorkoutId; offer: SavedRideOffer } | undefined>(undefined);
  // Read again when a sync replaces a workout, and while the record read is
  // older than its mark.
  const held = read?.offer.status === 'offered' ? read.offer.record : undefined;
  const listed = useMemo(() => (held === undefined ? [] : [held]), [held]);
  const { generation } = useChangedBySync(deviceStorage(), listed);
  useEffect(() => {
    if (port === undefined || id === undefined) return;
    let live = true;
    port.store.listWorkouts(port.athleteId, WORKOUT_LIST_LIMIT).then(
      (list) => {
        if (!live) return;
        const record = list.find((each) => each.id === id);
        setRead({
          id,
          offer:
            record === undefined
              ? { status: 'missing' }
              : { status: 'offered', record, saved: true },
        });
      },
      () => {
        if (live) setRead({ id, offer: { status: 'unread' } });
      },
    );
    return () => {
      live = false;
    };
  }, [port, id, generation]);
  return id !== undefined && read?.id === id ? read.offer : undefined;
}
