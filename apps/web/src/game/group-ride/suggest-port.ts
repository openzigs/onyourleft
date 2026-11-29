// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **The rider's own solo pace, for a group ride's suggested speed** — #3423,
 * epic #3296, ADR 0101: what the setup reads to say "Use 26 km/h" beside the
 * speed box (`choice.ts` §`groupRideSuggested` turns the pace into that
 * figure on the route chosen).
 *
 * ⚠️ **The read takes the owner, and is scoped by the store on it**
 * (CLAUDE.md §6, cross-athlete exposure): `listActivitySummaries(owner)`,
 * whose index is `[athleteId+startedAt]`, as `open-world/start-port.ts`
 * reads it. `suggest-port.test.ts` holds it against a real store with two
 * athletes, the other one much faster.
 *
 * ## Which rides count
 *
 * The latest {@link SUGGEST_RIDES} of at least {@link SUGGEST_LEAST_MOVING}
 * seconds of moving time that were ridden alone: not drafted
 * (`RideFacts.drafted`) and not a group ride (`RideFacts.groupRide`), either
 * of which is faster than the rider's own legs. Outdoor rides count too: they
 * are the rider's own pace (the issue's owner question 2, recommended). With
 * fewer than {@link SUGGEST_LEAST_RIDES} of them there is no pace, and the
 * setup suggests nothing.
 *
 * Nothing here sends or writes anything: one read of the device's store, and
 * the pace is handed back in memory and kept nowhere.
 */

import type { ActivitySummary, AthleteId, ListActivitiesOptions } from '@onyourleft/store';

/** How many recent rides the pace is taken over, at most. */
const SUGGEST_RIDES = 10;

/** The fewest rides that count before a pace is offered. */
const SUGGEST_LEAST_RIDES = 3;

/** The least moving time, seconds, a ride needs to count: twenty minutes. */
const SUGGEST_LEAST_MOVING = 20 * 60;

/**
 * How many of the newest rides are read to find those that count: more than
 * {@link SUGGEST_RIDES}, so a run of short or drafted rides does not empty the
 * figure, and bounded, so a long library is not read whole for one number.
 */
const SUGGEST_READ = SUGGEST_RIDES * 5;

export interface GroupRideSuggestPort {
  /**
   * The rider's average moving speed over their recent solo rides on this
   * device, metres a second, or `undefined` when too few rides count.
   */
  soloPace(): Promise<number | undefined>;
}

/** The store read the port makes. `ActivityStore` satisfies it. */
export interface GroupRideSuggestStore {
  listActivitySummaries(
    owner: AthleteId,
    options?: ListActivitiesOptions,
  ): Promise<ActivitySummary[]>;
}

export interface GroupRideSuggestPortOptions {
  readonly store: GroupRideSuggestStore;
  readonly owner: AthleteId;
}

/** Whether a ride is the rider's own pace, ridden alone, for long enough to say so. */
function counts(ride: ActivitySummary): boolean {
  return (
    ride.movingTime >= SUGGEST_LEAST_MOVING &&
    ride.distance > 0 &&
    ride.rideFacts?.drafted !== true &&
    ride.rideFacts?.groupRide === undefined
  );
}

export function groupRideSuggestPort(options: GroupRideSuggestPortOptions): GroupRideSuggestPort {
  const { store, owner } = options;
  return {
    soloPace: async () => {
      const rides = (await store.listActivitySummaries(owner, { limit: SUGGEST_READ }))
        .filter(counts)
        .slice(0, SUGGEST_RIDES);
      if (rides.length < SUGGEST_LEAST_RIDES) return undefined;
      let distance = 0;
      let moving = 0;
      for (const ride of rides) {
        distance += ride.distance;
        moving += ride.movingTime;
      }
      return distance / moving;
    },
  };
}
