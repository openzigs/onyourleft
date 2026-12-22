// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Turning a finished recording into an activity the rider owns.
 *
 * ## The step that was missing, and what its absence looked like
 *
 * ⚠️ **Until this module, a recorded ride never became an activity.**
 * `confirmStop` ended at `recording().stop(at)`, and `import-batch.ts` was the
 * only caller of `putActivity` or `putStreamSet` in the whole client — so the
 * one thing that produced an activity was opening somebody else's file. A ride
 * you actually rode was checkpointed and then abandoned: absent from the
 * library (#62), from the analysis screens (#75–#78), from the matcher (#66)
 * and from export (#51), and offered back on next open as an *interrupted*
 * ride, because a completed recording and a crashed one looked the same on
 * disk.
 *
 * `CLAUDE.md` §1 describes the v0.1 milestone as *"pair a BLE trainer, record a
 * ride, store it, view it"*. This is the "store it" that was not there.
 *
 * ## The order is the whole safety argument
 *
 * The local copy is the only copy in existence — there is no server in this
 * milestone — so the sequence is chosen so that **no step can lose a ride**:
 *
 * 1. Write the ride **in one store write** (#1326, `putFinishedRide`): the
 *    activity, its samples, its laps (#1312), and the `savedAs` link on the
 *    checkpoint it was recorded into, in a single transaction. A ride is then
 *    in the library whole or not at all, and there is no moment at which it
 *    is in the library while its checkpoint still reads as unsaved — the
 *    moment a crash used to turn into the same ride offered for saving again.
 *    Until #1326 this was three writes and a tidy-up delete on failure, and a
 *    delete that failed too left part of a ride behind.
 * 2. **Only then** discard the checkpoint — and that step belongs to the
 *    caller, not here. Until the activity is durable the checkpoint is the only
 *    copy, and a discard that ran first would turn a failed save into a lost
 *    ride rather than a retryable one.
 *
 * ⚠️ **A failed save leaves the checkpoint in place, deliberately.** The rider
 * is then offered the ride back on next open, which is the recovery path
 * working as intended rather than a duplicate to apologise for.
 *
 * ## What this does NOT do, and why each is a decision rather than an omission
 *
 * - **It does not sign the record.** #61's signed activity record exists in
 *   `packages/store`, and *nothing in this client writes one* — an imported
 *   activity is not signed either. Signing only recorded rides would make the
 *   library's provenance inconsistent in a way no screen explains, so the
 *   consistent thing is to leave signing to whichever issue turns it on for
 *   every activity at once.
 * - **It does not run the segment matcher.** `segments/sweep.ts` drives a
 *   resumable sweep over the library from a control on the segments screen, and
 *   picks up a newly saved ride the next time a rider presses it. Matching
 *   inline would put a bounded-time sweep on the end of the one action a rider
 *   takes while sweaty and impatient. ⚠️ Until #282 there was no such control
 *   and "the next time it runs" was never — which is the cost of this decision
 *   being invisible until somebody wires the other half.
 * - **It sets no `visibility`.** `putActivity` applies ADR 0004's `private`
 *   default. The importer makes the same call for the same reason.
 */

import {
  localDay,
  type CalorieRider,
  type RecordedSeries,
  type LapRaceModelRecord,
  type ReplanRecord,
  type Seconds,
  type UnixSeconds,
  type Watts,
} from '@onyourleft/domain';
import type {
  ActivityId,
  AthleteId,
  DraftStrengthFact,
  LapId,
  NewActivity,
  NewFinishedRide,
  GroupRideFact,
  PacerModelFact,
  RecordedCourseLap,
  RecordedWorkoutBlock,
  RecordingSessionId,
  RideFacts,
  RoomRaceFact,
  RouteId,
  StreamChannelValue,
} from '@onyourleft/store';

import { loadSummaryToStore } from '../analysis/summary';
import { rideFactsOf } from '../progress/ride-facts';

import { lapsToSave } from './laps';
import { recordedRideCalories, rideAveragePower, rideDistance } from './totals';
import { workoutBlocksToSave } from './workout-blocks';

/**
 * The activity, the samples behind it and its laps, ready to write — and the
 * checkpoint the store marks saved in the same write (#1326).
 */
export type FinishedRide = NewFinishedRide;

export interface RideToSaveInput {
  readonly id: ActivityId;
  readonly athleteId: AthleteId;
  /** Straight off the engine — already in the store's own channel shape. */
  readonly series: RecordedSeries<StreamChannelValue>;
  readonly elapsedTime: Seconds;
  readonly movingTime: Seconds;
  /** The IANA zone this ride was ridden in. Stored, never inferred later. */
  readonly timeZone: string;
  readonly now: UnixSeconds;
  /**
   * The workout ridden, when there was one — it names the ride.
   *
   * A rider who rode "Over-unders" wants to find "Over-unders" in the library,
   * and the alternative is every indoor session sharing one name.
   */
  readonly workoutName?: string | undefined;
  /** A structured workout was ridden to its end on this ride — #947's first-workout badge. */
  readonly workoutFinished?: boolean | undefined;
  /** This ride raced the rider's own ghost and the race settled — #947's ghost badge. */
  readonly ghostRaced?: boolean | undefined;
  /**
   * The laps of a course the rider completed during this recording, and how
   * to name each — #1312, `laps.ts`: the two marks and the course's half of
   * each, as the recording kept them. The rows are worked out here, from
   * `series`. Absent for a ride with no course under it.
   */
  readonly laps?:
    { readonly ridden: readonly RecordedCourseLap[]; readonly newLapId: () => LapId } | undefined;
  /**
   * Every re-plan decision made on this ride — #1244, ADR 0048 D-6 P9. Kept
   * with the ride on this device (`packages/store` §`RideFacts.replans`).
   */
  readonly replans?: readonly ReplanRecord[] | undefined;
  /**
   * How many of this ride's re-plan records its checkpoint could not keep or
   * read back — #1328 (`packages/store` §`RideFacts.replansDropped`). Absent
   * when none was, and for a ride saved without a recovery.
   */
  readonly replansDropped?: number | undefined;
  /**
   * The private races this ride was ridden in, as each room said it — #785,
   * the owner's ruling of 2026-10-14: the result is stored with the ride on
   * this device (`packages/store` §`RideFacts.races`).
   */
  readonly races?: readonly RoomRaceFact[] | undefined;
  /**
   * The races with AI bots this ride was ridden in — #2710, ADR 0071 D-4.4:
   * kept with the ride on this device (`packages/store` §`RideFacts.lapRaces`).
   */
  readonly lapRaces?: readonly LapRaceModelRecord[] | undefined;
  /**
   * The blocks of the workouts ridden on this ride, as the recording kept
   * them — #1319, `workout-blocks.ts`. Their figures are worked out here, from
   * `series`, and kept with the ride (`packages/store`
   * §`RideFacts.workoutBlocks`). Absent or empty for a ride with no workout.
   */
  readonly workoutBlocks?: readonly RecordedWorkoutBlock[] | undefined;
  /**
   * The threshold the ride's workout was ridden against — #3670, the
   * recording's own (`Recorder.workoutThreshold`), kept with the ride beside
   * its blocks (`packages/store` §`RideFacts.workoutThreshold`).
   */
  readonly workoutThreshold?: Watts | undefined;
  /**
   * The checkpoint this ride was recorded into — #1326. The store sets its
   * `savedAs` in the same transaction as the ride, so a crash after the save
   * cannot leave the ride offered for saving a second time.
   */
  readonly recordingSession?: RecordingSessionId | undefined;
  /**
   * What the heart-rate calorie estimate needs to know about the rider, as
   * `athlete/calorie-inputs.ts` §`calorieRiderFor` makes it from the athlete
   * row at the ride's start — #2433. Absent or empty, a ride with power still
   * gets its figure and a heart-rate ride gets none.
   */
  readonly rider?: CalorieRider | undefined;
  /**
   * Whether this ride was drafted, and when the rider was in the draft —
   * #2451, ADR 0066 D-5.3: known only while riding, like
   * {@link workoutFinished} (`ride/solo-draft-record.ts`). Absent for a ride
   * with no draft, and for one recovered after a crash.
   */
  readonly draft?: Pick<RideFacts, 'drafted' | 'draftSpans'> | undefined;
  /**
   * The AI pacer's decision log of this ride — #2712, ADR 0072 D-5: known
   * only while riding, like {@link draft}. Absent for a ride with no AI
   * pacer, and for one recovered after a crash.
   */
  readonly pacerModel?: PacerModelFact | undefined;
  /**
   * The AI group ride this ride was ridden in — #3303, ADR 0101: known only
   * while riding, like {@link pacerModel}. Absent for every other ride, and
   * for one recovered after a crash.
   */
  readonly groupRide?: GroupRideFact | undefined;
  /**
   * The draft strength this ride was ridden at in a room, lowest and highest
   * — #4591: known only while riding, like {@link draft}
   * (`ride/room-draft-record.ts`). Absent for a ride in no room that drafts,
   * and for one recovered after a crash.
   */
  readonly draftStrength?: DraftStrengthFact | undefined;
  /**
   * Whether some of this ride was ridden in the trainer game's open world —
   * #3088, as the recorder kept it (`recorder.ts` §`openWorld`), so a ride
   * recovered after a crash says so too. Saved as `RideFacts.openWorld`,
   * which keeps the ride off every segment.
   */
  readonly openWorld?: boolean | undefined;
  /**
   * The route this ride was ridden on in the game — #4351, ADR 0112 D-8.2: a
   * saved route's id, or a built-in circuit's, level's or preset's
   * (`@onyourleft/store` §`ridableRouteId`). Saved as `ActivityRecord.routeId`,
   * where `listRouteAttempts` finds it. Absent for a ride on no route, and for
   * one recovered after a crash.
   */
  readonly routeId?: RouteId | undefined;
}

/**
 * What a ride is called when no workout named it.
 *
 * The local calendar date, in ISO order, through the **same** `localDay` the
 * fitness chart aggregates on — so a ride's name and the day it is counted
 * against cannot disagree about which day it was. Deliberately not a
 * time-of-day word: those are another product's convention, and ADR 0009 keeps
 * this project's vocabulary its own even where the idea is free.
 */
export function rideName(startedAt: UnixSeconds, timeZone: string, workoutName?: string): string {
  const named = workoutName?.trim();
  return named === undefined || named === '' ? `Ride ${localDay(startedAt, timeZone)}` : named;
}

/**
 * Everything needed to write the ride, or `undefined` when there is nothing to
 * write.
 *
 * ⚠️ **A recording with no samples produces no activity.** A rider who opened
 * the screen, pressed Start and pressed Stop has not ridden, and an empty row
 * in the library is worse than no row: it cannot be opened, it cannot be
 * exported, and it is indistinguishable from a ride whose samples were lost.
 */
export function rideToSave(input: RideToSaveInput): FinishedRide | undefined {
  const { series } = input;
  if (series.sampleCount === 0) {
    return undefined;
  }

  const startedAt = series.startedAt;
  const power = series.channels.power;
  const average = rideAveragePower(power);
  const calories = recordedRideCalories(series, input.rider ?? {});

  const activity: NewActivity = {
    id: input.id,
    athleteId: input.athleteId,
    name: rideName(startedAt, input.timeZone, input.workoutName),
    startedAt,
    startedAtTimeZone: input.timeZone,
    elapsedTime: input.elapsedTime,
    movingTime: input.movingTime,
    distance: rideDistance(series),
    hasPosition: series.channels.latitude !== undefined,
    // #4351: the route the game rode, where the rider's attempts are found.
    ...(input.routeId === undefined ? {} : { routeId: input.routeId }),
    ...(average === undefined ? {} : { averagePower: average }),
    // #2433: worked out once, here, while the samples are in hand — and frozen,
    // so a later change of weight or age in Settings does not rewrite it. No
    // figure is no key, never `0 kcal`.
    ...(calories === undefined ? {} : { calories }),
    // Computed here because the samples are in hand, which is the importer's
    // reason too: the fitness chart's own criterion forbids decoding streams to
    // draw it, so the threshold-independent half has to be stored at write
    // time or never. `analysis/summary.ts` records why the load itself is not.
    // #1084: a ride with nothing to work a load out from is marked so, rather
    // than stored as nothing — which reads as a ride not worked out yet.
    ...loadSummaryToStore({ power, heartRate: series.channels.heartRate }, series.sampleInterval),
    // #947: what the badges need, worked out while the samples are in hand —
    // and the two things only the ride itself knew, which nothing can find out
    // later. `progress/ride-facts.ts` says why at save rather than on Home.
    rideFacts: {
      ...rideFactsOf({
        power,
        altitude: series.channels.altitude,
        sampleInterval: series.sampleInterval,
        workoutFinished: input.workoutFinished,
        ghostRaced: input.ghostRaced,
        replans: input.replans,
        races: input.races,
        lapRaces: input.lapRaces,
      }),
      // #1328: a count of the records a recovered ride's checkpoint lost, so
      // the ride says it has a gap in its record rather than none.
      ...(input.replansDropped === undefined || input.replansDropped <= 0
        ? {}
        : { replansDropped: input.replansDropped }),
      // #1319: known only to the ride that rode them, like the two above, and
      // worked out from the samples this save writes, by the rule its laps are.
      ...(input.workoutBlocks === undefined || input.workoutBlocks.length === 0
        ? {}
        : {
            workoutBlocks: workoutBlocksToSave(input.workoutBlocks, series, input.movingTime),
          }),
      // #3670: only beside the blocks it is the threshold of.
      ...(input.workoutThreshold === undefined ||
      input.workoutBlocks === undefined ||
      input.workoutBlocks.length === 0
        ? {}
        : { workoutThreshold: input.workoutThreshold }),
      // #2451: known only to the ride that rode it, like the blocks above.
      ...(input.draft?.drafted === true ? { drafted: true } : {}),
      ...(input.draft?.draftSpans === undefined || input.draft.draftSpans.length === 0
        ? {}
        : { draftSpans: input.draft.draftSpans }),
      // #2712: known only to the ride that rode it, like the draft above.
      ...(input.pacerModel === undefined ? {} : { pacerModel: input.pacerModel }),
      // #3303: and its group ride, known only to the ride that rode it.
      ...(input.groupRide === undefined ? {} : { groupRide: input.groupRide }),
      // #4591: and the draft strength it was ridden at in a room.
      ...(input.draftStrength === undefined ? {} : { draftStrength: input.draftStrength }),
      // #3088: and of the open world, which keeps the ride off every segment.
      ...(input.openWorld === true ? { openWorld: true } : {}),
    },
    // ⚠️ No `originalFile`. That key names the file an activity was imported
    // from and this one was not imported — a recorded ride has no file behind
    // it, and inventing a name would put a ride in the deduplication index
    // under a hash of something that does not exist.
    createdAt: input.now,
  };

  return {
    activity,
    ...(input.recordingSession === undefined ? {} : { recordingSession: input.recordingSession }),
    laps:
      input.laps === undefined
        ? []
        : lapsToSave(input.laps.ridden, series, input.id, input.laps.newLapId, input.movingTime),
    streams: {
      activityId: input.id,
      athleteId: input.athleteId,
      startedAt,
      sampleInterval: series.sampleInterval,
      sampleCount: series.sampleCount,
      // The engine's channels ARE the store's channels — `channels.ts` closes
      // that loop by instantiating the engine at `StreamChannelValue`, so a
      // gap is still a gap here and no conversion can flatten one to zero.
      channels: series.channels,
    },
  };
}

/** What this module needs from the store, and nothing more. */
export interface RideSaveStore {
  putFinishedRide(ride: NewFinishedRide): Promise<ActivityId>;
  /**
   * #1431: where a ride the rider discards from the recovery offer goes, so it
   * can be brought back for 30 days. Left out (a test's port), a discard
   * removes the recording as it did before.
   */
  moveActivityToRecentlyDeleted?(
    owner: AthleteId,
    id: ActivityId,
    deletedAt: UnixSeconds,
  ): Promise<boolean>;
}

export type RideSaveOutcome =
  | { readonly status: 'saved'; readonly id: ActivityId }
  /** Nothing was ridden. Not a failure, and the caller says so differently. */
  | { readonly status: 'empty' }
  /**
   * Nothing was written: the store's one transaction did not commit (#1326),
   * so no part of the ride is in the library and the checkpoint is untouched.
   */
  | { readonly status: 'failed'; readonly error: Error };

/**
 * Write a finished ride, whole, in one store write.
 *
 * **Never throws.** The caller is `confirmStop`, and a rejection there would
 * leave the ride stopped on screen with no record of why — see the ordering
 * argument in this module's header for what the caller must do next, and must
 * not do before.
 *
 * ⚠️ **There is no tidy-up on failure, and no longer anything to tidy.** Until
 * #1326 a failed lap or stream write was followed by a `deleteActivity`, and
 * when that failed too the rider was told part of the ride was left behind.
 * `putFinishedRide` commits every part together or none of them, so a failure
 * leaves nothing behind and the retry the rider is offered writes the ride
 * once.
 */
export async function saveFinishedRide(
  store: RideSaveStore,
  finished: FinishedRide | undefined,
): Promise<RideSaveOutcome> {
  if (finished === undefined) {
    return { status: 'empty' };
  }
  try {
    return { status: 'saved', id: await store.putFinishedRide(finished) };
  } catch (error: unknown) {
    return { status: 'failed', error: asError(error) };
  }
}

function asError(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value));
}
