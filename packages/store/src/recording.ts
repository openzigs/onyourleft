// SPDX-License-Identifier: Apache-2.0

/**
 * Recording checkpoints: the durable half of #46.
 *
 * ## Why a stream set is not enough
 *
 * `putStreamSet` stores a **finished** ride: it encodes and compresses every
 * channel of the whole set and replaces what was there. That is exactly right
 * once, at the end, and exactly wrong every five seconds during a four-hour
 * ride — each flush would re-encode and re-compress everything already written,
 * so the cost of the last flush is the cost of the ride.
 *
 * So a recording in progress is stored as a **session header plus append-only
 * chunks**, and it is a different shape for a different job:
 *
 * | | `streamSets` + `streamBlobs` (#27) | `recordingSessions` + `recordingChunks` (#46) |
 * |---|---|---|
 * | Written | once, when the ride is saved | every few seconds, while it is being ridden |
 * | Shape | whole set, replaced | contiguous windows, appended |
 * | Compressed | yes | **no** — see below |
 * | Lifetime | the athlete's history | until the ride is finalised or discarded |
 *
 * ## Append-only is what makes a crash survivable
 *
 * A chunk covers `[fromIndex, fromIndex + sampleCount)` and is never revisited.
 * An IndexedDB transaction either commits or does not, so a crash mid-write
 * leaves the chunk absent, never half-written — and the chunks before it are
 * still a correct prefix of the ride. That is the difference between losing the
 * last few seconds and losing the ride, and it is why the recovery path reads a
 * **contiguous prefix** and stops at the first hole rather than concatenating
 * whatever rows survived.
 *
 * ## Chunks are deliberately not compressed
 *
 * `stream-compression.ts` earns its place on a finished set: 239 KB becomes
 * about 53 KB. On a five-sample chunk it does not. Deflate on ten bytes emits
 * more than ten bytes, `CompressionStream` is asynchronous so it would put a
 * suspension point in the one path that must complete before the tab dies, and
 * a chunk lives for minutes. The bytes are still **packed** by
 * `stream-codec.ts`, which is where the 4x over eight `Float64` channels comes
 * from; only the deflate pass is skipped. `finaliseRecording` in `apps/web` is
 * where the compressed set is written, once.
 *
 * ## A gap is still `undefined`
 *
 * Chunks carry the same presence bitmap the stream blobs do, for the same
 * reason: a heart-rate strap that dropped must come back absent and not as
 * thirty seconds at 0 bpm. Crash recovery that filled its gaps would corrupt
 * every metric in #11 while looking like a complete ride, which is the worst
 * possible outcome for a recovery path.
 */

import type {
  Metres,
  RecordedPause,
  ReplanRecord,
  Seconds,
  UnixSeconds,
  Watts,
  WorkoutBlock,
} from '@onyourleft/domain';

import type { ActivityId, AthleteId, RecordingSessionId } from './ids';
import type { RoomRaceFact, WorkoutBlockOutcome } from './records';
import type { StreamChannels } from './streams';

/**
 * Where a stored recording was when it was last checkpointed.
 *
 * Narrower than the engine's `RecordingState`: `idle` never reaches disk
 * because there is nothing to write, and a session is written the moment it
 * starts. A `stopped` session is one whose samples are complete and which is
 * waiting to be turned into an activity.
 */
export type RecordingStoredState = 'recording' | 'paused' | 'stopped';

/**
 * The three states, as values.
 *
 * Here rather than in `recording-persisted.ts` so that the type and the set the
 * decoder checks against cannot drift: a fourth state added above without a
 * value here is a compile error, and one added here without the type is too.
 */
export const RECORDING_STORED_STATES: readonly RecordingStoredState[] = [
  'recording',
  'paused',
  'stopped',
];

/**
 * The most re-plan records a recording's header keeps — #1328: the ride
 * controller's own bound (`RIDE_REPLAN_RECORDS_LIMIT`), which keeps the
 * latest. One move in three minutes makes far fewer in any real ride, so a
 * longer list is a damaged or a planted row, and is not read past this.
 */
export const RECORDING_REPLAN_RECORDS_LIMIT = 200;

/** One end of a lap: the instant, and the recording's own moving time at it. */
export interface RecordedLapMark {
  readonly at: UnixSeconds;
  readonly movingTime: Seconds;
}

/**
 * A lap of a course ridden during a recording, as the recording holds it
 * before there is an activity for a lap row to belong to (#1312).
 *
 * ⚠️ **Where it began and ended, and what the course says of it — and no
 * average.** A lap's power, heart rate and cadence are worked out from the
 * recording's samples when the ride is saved, because until then a slot can
 * still take a late reading. What is here is the part the samples cannot give
 * back: nothing in the eight channels says where the line of a course was, how
 * long its road is or how much it climbs.
 */
export interface RecordedCourseLap {
  readonly from: RecordedLapMark;
  readonly to: RecordedLapMark;
  /** The course's road over the lap: a whole lap's length, or as far as the rider got. */
  readonly distance: Metres;
  /** Metres climbed over it, where the course can say. */
  readonly ascent?: Metres | undefined;
  /** The rider stopped before the line. Absent for a whole lap. */
  readonly partial?: true | undefined;
}

/**
 * One block of a structured workout during a recording, as the recording
 * holds it before there is an activity — #1319. Where it began and ended and
 * what became of it, and no average: as for a lap
 * ({@link RecordedCourseLap}), the figures are worked out from the samples
 * when the ride is saved.
 *
 * ⚠️ **The block being ridden is held as `cut-short`**, with its `to` moved on
 * as it is ridden, until it ends. So a recording that dies inside a block is
 * recovered with that block cut short, which is what it was.
 */
export type RecordedWorkoutBlock =
  | {
      readonly outcome: Exclude<WorkoutBlockOutcome, 'skipped'>;
      readonly block: WorkoutBlock;
      readonly from: RecordedLapMark;
      readonly to: RecordedLapMark;
      /** The stall rescue eased the trainer in this block. */
      readonly eased?: true | undefined;
      /**
       * #3616: the rider started the workout in this block, this many seconds
       * into the plan. Present only on that block, and only when the start
       * was not the plan's beginning; every block before it is `skipped`.
       */
      readonly startOffset?: Seconds | undefined;
    }
  | { readonly outcome: 'skipped'; readonly block: WorkoutBlock };

/** The small indexed row: one per recording. */
export interface RecordingSessionRecord {
  readonly id: RecordingSessionId;
  /** The scoping column. Every read of this record filters on it. */
  readonly athleteId: AthleteId;
  /** The instant of sample 0 of the whole recording. */
  readonly startedAt: UnixSeconds;
  /** The grid spacing every chunk shares. */
  readonly sampleInterval: Seconds;
  readonly state: RecordingStoredState;
  /** When this header was last written — what `listRecordingSessions` orders by. */
  readonly updatedAt: UnixSeconds;
  /**
   * Every pause so far.
   *
   * On the header rather than on a chunk, because a pause is a property of the
   * ride and not of a window of it, and because rewriting a list of tens of
   * intervals on each flush is cheaper than reconstructing it from chunk
   * boundaries — which could not distinguish a pause from a dropout anyway.
   */
  readonly pauses: readonly RecordedPause[];
  /**
   * The activity this recording became, once it has become one.
   *
   * ⚠️ **Optional, so it is not a migration** — this store's README rule, the
   * same one `RouteRecord.elevation` follows. A header written before this
   * field existed reads back with it absent.
   *
   * ⚠️ **It exists because a `stopped` row on disk has two causes and they are
   * not the same offer.** A finished recording whose checkpoint survives is
   * either a ride whose *save failed* — offer to save it — or a ride that
   * saved and whose *checkpoint delete* failed afterwards, which is already in
   * the athlete's activities. Without this field the two are indistinguishable
   * from the header, and the second one gets offered "save" a second time,
   * which writes a duplicate ride under a fresh activity id with nothing
   * deduplicating it. Found by review on the #212 work rather than in the
   * field.
   *
   * Written **before** the checkpoint is discarded, so the window in which a
   * crash can lose the link is the same window that already loses the discard.
   */
  readonly savedAs?: ActivityId | undefined;
  /**
   * The laps of a course completed so far, in the order they were ridden —
   * #1312.
   *
   * ⚠️ **Optional, so it is not a migration**, by {@link savedAs}'s rule: a
   * header written before it reads back with it absent, which is a recording
   * with no laps.
   *
   * On the header for {@link pauses}' reason, and because it is the only place
   * a crash leaves them: without it a ride recovered after a reload is saved
   * with its samples and none of its laps.
   */
  readonly courseLaps?: readonly RecordedCourseLap[] | undefined;
  /**
   * The lap of a course in progress, as far as the rider had got by the last
   * time it was told — #1322. A PART lap: from where the open lap began to
   * the last mark the game gave of how far round the rider was.
   *
   * ⚠️ **Only for a recording that dies.** A ride ended normally part-way round
   * a lap has its part lap in {@link courseLaps} already, from the game; a
   * recording that is recovered after the tab died has no game to say how far
   * round the rider was, so this is what it saves instead. Rewritten with every
   * header, so it is as old as the last flush and no older.
   *
   * Optional, so not a migration, by {@link savedAs}'s rule. Lenient on the
   * way out, as {@link courseLaps} is: one that does not read, or lies outside
   * the recording or before the last completed lap's end, is dropped alone.
   */
  readonly openCourseLap?: RecordedCourseLap | undefined;
  /**
   * The private races this recording has ridden so far, as each room told
   * this device — #785, #1360's review (B2). On the header for
   * {@link courseLaps}' reason: a ride recovered after the app closed before
   * *Stop* is saved with its races, not without them.
   *
   * ⚠️ **Untrusted on the way out, and never a reason to refuse a header.** A
   * race that does not read is left out of what is written and dropped from
   * what is read — never a throw — so it cannot fail a checkpoint, hide a
   * recording from recovery, or hide another one. Optional, so not a migration.
   */
  readonly roomRaces?: readonly RoomRaceFact[] | undefined;
  /**
   * The blocks of the workouts ridden so far, in order, the one being ridden
   * last — #1319. On the header for {@link courseLaps}' reason: a ride
   * recovered after the app closed is saved with its blocks.
   *
   * ⚠️ **Untrusted on the way out, and never a reason to refuse a header**:
   * a list that does not read is dropped whole (blocks are numbered by where
   * they stand). Optional, so not a migration.
   */
  readonly workoutBlocks?: readonly RecordedWorkoutBlock[] | undefined;
  /**
   * The threshold power the first workout of this recording was ridden
   * against — #3670, the one its targets were turned into watts with. Written
   * when that workout starts, on the header for {@link courseLaps}' reason: a
   * ride recovered after the app closed keeps it. `RideFacts.workoutThreshold`
   * is the saved ride's copy.
   *
   * ⚠️ **Untrusted on the way out, and never a reason to refuse a header**:
   * anything but a finite, positive whole number of watts reads as absent.
   * Optional, so not a migration.
   */
  readonly workoutThreshold?: Watts | undefined;
  /**
   * The re-plan decisions made so far, oldest first — #1328, ADR 0048 D-6
   * P9. On the header for {@link courseLaps}' reason: a ride recovered after
   * the app closed is saved with the moves accepted and refused in it, as
   * `RideFacts.replans`.
   *
   * ⚠️ **Untrusted on the way out, and never a reason to refuse a header.**
   * Each entry is read through `readReplanRecord`, as the ride's own are: one
   * that does not read is dropped and counted in {@link replansDropped}, and
   * whatever is not a list holds no record and is counted as one. At most
   * {@link RECORDING_REPLAN_RECORDS_LIMIT} are kept, the latest; the rest
   * are counted. Optional, so not a migration.
   */
  readonly replans?: readonly ReplanRecord[] | undefined;
  /**
   * How many of this recording's re-plan records could not be kept or read
   * back. Absent when none was. A count and nothing of the records.
   * @see replans
   */
  readonly replansDropped?: number | undefined;
  /**
   * `true` once some of this recording was ridden in the trainer game's open
   * world — #3088. On the header for {@link courseLaps}' reason: a ride
   * recovered after the app closed is saved with `RideFacts.openWorld`, so it
   * is matched against no segment. Optional, so not a migration; anything but
   * `true` on the way out reads as absent, and never refuses the header.
   */
  readonly openWorld?: true | undefined;
  /**
   * The fields of the stored header that did not read — #1325. Absent when
   * every field read. Set by the read path only; the write path ignores it.
   *
   * - `'pauses'`: the pause list did not read, so {@link pauses} is EMPTY and
   *   this recording's moving time is its elapsed time. A pause list decides
   *   moving time, so one damaged pause drops the whole list rather than
   *   leaving the others to describe a ride that never had only those.
   * - `'state'`: the state did not read, so {@link state} is `stopped` — the
   *   one state that offers no *Continue*, because nothing on disk says the
   *   ride was still going.
   *
   * ⚠️ **Read rather than refused**, which is the decision #1325 asked for. A
   * header that threw here hid every recoverable ride of the athlete, and its
   * own samples could then be neither saved nor exported. A ride saved with
   * its pauses counted as riding has a wrong moving time that the rider is
   * told about; a ride that cannot be read has no moving time at all.
   */
  readonly damaged?: readonly RecordingHeaderDamage[] | undefined;
}

/** A field of a checkpoint header that did not read and was read as a stand-in. @see RecordingSessionRecord.damaged */
export type RecordingHeaderDamage = 'pauses' | 'state';

/** What `putRecordingSession` accepts. Identical; named for symmetry with `NewActivity`. */
export type NewRecordingSession = RecordingSessionRecord;

/**
 * A checkpoint header that will not read at all — #1325.
 *
 * Its start, last write, sample interval, id, owner or `savedAs` did not
 * decode, so nothing about it can be offered but its removal. **It is
 * reported rather than thrown**, so it never hides another recording.
 */
export interface UnreadableRecordingSession {
  /**
   * The row's key **exactly as stored**, so `deleteRecordingSession` finds it
   * even when that key is not a usable id — the one damage that would
   * otherwise leave a row nothing could remove.
   */
  readonly id: RecordingSessionId;
}

/** What `readRecordingSessions` answers: every header of the athlete, each read on its own. */
export interface RecordingSessionListing {
  /** The headers that read, most recently checkpointed first. */
  readonly sessions: RecordingSessionRecord[];
  /** The headers that did not, in the same order. */
  readonly unreadable: UnreadableRecordingSession[];
}

/** One flush: a contiguous window of the merged series. */
export interface RecordingChunkRecord {
  readonly sessionId: RecordingSessionId;
  /** Denormalised, like `PersistedStreamBlob.athleteId`: it is the scoping column. */
  readonly athleteId: AthleteId;
  /**
   * This chunk's position in the append order, from zero.
   *
   * Part of the primary key with `sessionId`, so re-writing a chunk replaces it
   * rather than adding a second copy — which is what makes a retry after a
   * failed flush safe.
   */
  readonly seq: number;
  /** Index of this window's first slot within the whole recording. */
  readonly fromIndex: number;
  readonly sampleCount: number;
  readonly channels: StreamChannels;
}

/** What `appendRecordingChunk` accepts. */
export type NewRecordingChunk = RecordingChunkRecord;

/**
 * What a stored recording costs, **without decoding a sample**.
 *
 * #46 asks for storage growth over a four-hour ride to be measured and its
 * headroom recorded. Measuring it means the number has to be readable, and
 * reading it must not mean inflating the ride — the same reason
 * `getStreamSetSummary` exists beside `getStreamSet`.
 */
export interface RecordingFootprint {
  readonly sessionId: RecordingSessionId;
  readonly athleteId: AthleteId;
  /** How many chunk rows this recording occupies. */
  readonly chunks: number;
  /** How many sample slots the contiguous prefix covers. */
  readonly sampleCount: number;
  /** Packed sample bytes plus presence bitmaps, summed over every chunk. */
  readonly encodedBytes: number;
}

/**
 * The recovered recording: a contiguous series assembled from the chunk prefix.
 *
 * Deliberately the same shape `@onyourleft/domain`'s `RecordingSnapshot` has,
 * so recovery hands its result straight to `restoreRecordingSession` with no
 * transformation between them. A transformation there would be a fifth place
 * for the "write succeeds, read cannot see it" defect to hide.
 */
export interface RecoveredRecording {
  readonly id: RecordingSessionId;
  readonly athleteId: AthleteId;
  readonly startedAt: UnixSeconds;
  readonly sampleInterval: Seconds;
  readonly sampleCount: number;
  readonly channels: StreamChannels;
  readonly pauses: readonly RecordedPause[];
  readonly state: RecordingStoredState;
  /** The header's laps of a course, none for a recording with none. @see RecordingSessionRecord.courseLaps */
  readonly courseLaps: readonly RecordedCourseLap[];
  /**
   * The lap in progress at the last flush, as a part lap — #1322. Absent with
   * none open. @see RecordingSessionRecord.openCourseLap
   */
  readonly openCourseLap?: RecordedCourseLap | undefined;
  /** The header's races, none for a recording in none. @see RecordingSessionRecord.roomRaces */
  readonly roomRaces: readonly RoomRaceFact[];
  /** The header's workout blocks; absent with none. @see RecordingSessionRecord.workoutBlocks */
  readonly workoutBlocks?: readonly RecordedWorkoutBlock[] | undefined;
  /** The header's workout threshold; absent with none. @see RecordingSessionRecord.workoutThreshold */
  readonly workoutThreshold?: Watts | undefined;
  /** The header's re-plan records; absent with none. @see RecordingSessionRecord.replans */
  readonly replans?: readonly ReplanRecord[] | undefined;
  /** @see RecordingSessionRecord.replansDropped */
  readonly replansDropped?: number | undefined;
  /** The header's open-world mark; absent for a recording with none. @see RecordingSessionRecord.openWorld */
  readonly openWorld?: true | undefined;
  /**
   * How many chunk rows made up the recovered prefix.
   *
   * This is the sequence number a recorder continuing this recording appends
   * at. Reported rather than inferred from `sampleCount`, because a chunk's
   * size is the flush cadence at the time it was written and two runs of the
   * same recording need not agree about it.
   */
  readonly chunks: number;
  /**
   * How many chunk rows were on disk but **not** used, because they sat beyond
   * a hole in the append order.
   *
   * Never silently discarded: a non-zero count here means a flush went missing
   * mid-ride, which is a finding about the device rather than a detail. The
   * recovered prefix is still consistent, which is the guarantee that matters.
   */
  readonly chunksAfterGap: number;
}
