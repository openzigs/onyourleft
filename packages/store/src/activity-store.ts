// SPDX-License-Identifier: Apache-2.0

/**
 * The local activity store: athletes, activities, laps and privacy zones in
 * IndexedDB, through Dexie (ADR 0005 section F).
 *
 * ## Referential behaviour is chosen here, because nothing below chooses it
 *
 * IndexedDB has no foreign keys and no `ON DELETE` clause. #26 asks for "an
 * explicitly chosen on-delete behaviour" and for a test proving an athlete's
 * deletion does not orphan activities; on this engine that is not a schema
 * declaration, it is code in this file, and if it is not written here it does
 * not happen at all.
 *
 * **The chosen behaviour is cascade**, for both edges:
 *
 * | Deleting | Also deletes |
 * |---|---|
 * | an athlete | their activities, those activities' laps, their privacy zones |
 * | an activity | that activity's laps |
 *
 * Cascade rather than orphan-and-flag or refuse, for three reasons:
 *
 * 1. **An orphaned activity is unreachable and undeletable.** Every read in
 *    this file is athlete-scoped, so a row whose athlete is gone can never be
 *    listed, opened or removed through the public API. It would sit on the
 *    device forever, holding a GPS trace, invisible to the person who owns the
 *    device. That is a privacy liability dressed as data safety.
 * 2. **Deleting the athlete is the erasure operation.** ADR 0004 and #35 treat
 *    "delete everything about this person" as a first-class function, and a
 *    delete that leaves the rides behind has not done it. Refusing while
 *    activities exist would make erasure a loop the caller has to get right.
 * 3. **The athlete is not an account.** In Phase 1 there is one local identity
 *    per device (owner decision D6); "delete the athlete" is deliberate and
 *    rare, not an administrative side effect of removing a login.
 *
 * The cost is real and is stated so a superseding decision has something to
 * argue with: **this is irreversible and the ride file may be the only copy in
 * existence.** The mitigation is not in this layer — it is #62's named
 * confirmation and #35's export — and `deleteAthlete` returns the counts it
 * removed so a caller can state them before or after the fact.
 *
 * Each cascade runs inside **one** Dexie read-write transaction across every
 * affected store, so a half-deleted athlete is not a state this can produce.
 *
 * ## Cross-athlete exposure
 *
 * CLAUDE.md section 6: "Any query matching on an entity id **without also
 * filtering on the owning athlete**" is the defect, and "this passes every
 * single-athlete test in the suite". Every read below takes the athlete id as
 * its **first** parameter and routes through a compound index that leads with
 * it, so there is no accessor on this class that can answer "the activity with
 * this id" without being told whose it is. The tests use two athletes for the
 * same reason.
 */

import Dexie, { type IndexableType, type Table } from 'dexie';
import {
  THRESHOLD_POWER_MAXIMUM,
  unixSeconds,
  type BeatsPerMinute,
  type Kilograms,
  type Seconds,
  type UnixSeconds,
  type Watts,
} from '@onyourleft/domain';

import {
  StoreConflictError,
  StoreDecodeError,
  StoreReferentialError,
  StoreValidationError,
  StoreVersionError,
  WorldCorridorTooLargeError,
} from './errors';
import type {
  ActivityId,
  AthleteId,
  CameraFrameId,
  LapId,
  PrivacyZoneId,
  RecordingSessionId,
  RouteId,
  WorkoutId,
  SegmentId,
} from './ids';
import { isCircuitRouteId, isLevelRouteId, isPresetRouteId } from './ids';
import {
  fromPersistedActivityRecord,
  fromPersistedDeviceKey,
  fromPersistedTrimKey,
  toPersistedActivityRecord,
  toPersistedDeviceKey,
  toPersistedTrimKey,
  type DeviceKeyRecord,
  type PersistedActivityRecord,
  type PersistedDeviceKey,
  type PersistedTrimKey,
  type StoredActivityRecord,
  type TrimKeyRecord,
} from './identity';
import {
  fromPersistedActivity,
  fromPersistedAthlete,
  fromPersistedLap,
  fromPersistedPrivacyZone,
  toPersistedActivity,
  toPersistedAthlete,
  toPersistedLap,
  toPersistedPrivacyZone,
  fromPersistedSegment,
  toPersistedSegment,
  fromPersistedCameraFrame,
  fromPersistedFramingReference,
  cameraFrameProblem,
  framingReferenceProblem,
  fromPersistedSideCameraReport,
  sideCameraReportProblem,
  toPersistedSideCameraReport,
  fromPersistedRideWriteUp,
  rideWriteUpProblem,
  toPersistedRideWriteUp,
  syncBaseProblem,
  trustedDeviceKeyProblem,
  checkedWorkoutGoals,
  fromPersistedRoute,
  fromPersistedWorkout,
  toPersistedCameraFrame,
  toPersistedFramingReference,
  toPersistedRoute,
  toPersistedWorkout,
  type PersistedActivity,
  type PersistedAthlete,
  type PersistedCameraFrame,
  type PersistedFramingReference,
  type PersistedSideCameraReport,
  type PersistedRideWriteUp,
  type PersistedLap,
  type PersistedPrivacyZone,
  type PersistedRoute,
  type PersistedWorkout,
  type PersistedSegment,
} from './persisted';
import type {
  ActivityRecord,
  ActivitySummary,
  RideFacts,
  AthleteRecord,
  ThresholdPowerSetBy,
  CameraFrameRecord,
  FramingReferenceRecord,
  SideCameraReportRecord,
  RideWriteUpRecord,
  RiderTextKind,
  RiderTextRecord,
  SyncBaseKind,
  SyncBaseRecord,
  TrustedDeviceKeyRecord,
  WorkoutGoalsRead,
  WorkoutGoalsRecord,
  LapRecord,
  NewActivity,
  NewFinishedRide,
  NewLap,
  MatchCheckpointRecord,
  PrivacyZoneRecord,
  RecentlyDeletedRide,
  RestoreOutcome,
  SegmentEffortRecord,
  SegmentRecord,
  RouteRecord,
  WorkoutRecord,
  WorldCorridorRecord,
  RiddenBlockRecord,
} from './records';
import {
  isBirthYear,
  RIDDEN_BLOCK_FEATURES_LIMIT_BYTES,
  RIDDEN_BLOCKS_LIMIT,
  WORLD_CORRIDOR_FEATURES_LIMIT_BYTES,
} from './records';
import { parseBicyclePaint, type BicyclePaint } from './bicycle-paint';
import { parseKitColour, type KitColour } from './kit-colour';
import { parseRiderBody, type RiderBody } from './rider-body';
import { parseMaskedWords } from '@onyourleft/analysis';
import { MAXIMUM_RIDER_DOCUMENTS, riderTextProblem, tidyRiderText } from './rider-text';
import type { UnitSystem } from './unit-system';
import type {
  NewRecordingChunk,
  NewRecordingSession,
  RecordingFootprint,
  RecordingSessionListing,
  RecordingSessionRecord,
  RecoveredRecording,
  UnreadableRecordingSession,
} from './recording';
import {
  chunkChannelEncoding,
  courseLapFault,
  decodedChunkChannels,
  fromPersistedRecordingSession,
  persistedChunkBytes,
  toPersistedRecordingSession,
  type PersistedRecordingChannel,
  type PersistedRecordingChunk,
  type PersistedRecordingSession,
} from './recording-persisted';
import { SCHEMA_MIGRATIONS, upgradeWith } from './migrations';
import {
  DEXIE_IDB_VERSION_MULTIPLIER,
  INDEX,
  RECENTLY_DELETED_SECONDS,
  SCHEMA_VERSION,
  SCHEMA_VERSIONS,
  TABLE,
} from './schema';
import { channelBytesPerSample, decodeChannel, encodeChannel } from './stream-codec';
import {
  compressStreamBytes,
  decompressStreamBytes,
  MAX_INFLATED_SAMPLES,
  STREAM_COMPRESSION,
  StreamSizeError,
} from './stream-compression';
import {
  fromPersistedStreamBlob,
  fromPersistedStreamSet,
  parseStreamChannel,
  persistedBlobBytes,
  type PersistedStreamBlob,
  type PersistedStreamSet,
} from './stream-persisted';
import {
  STREAM_CHANNELS,
  type NewStreamSet,
  type Samples,
  type StreamChannel,
  type StreamSet,
  type StreamSetSummary,
} from './streams';
import { DEFAULT_VISIBILITY, parseVisibility, type Visibility } from './visibility';

/** How `listActivitySummaries` orders its results. */
export type ActivityOrder = 'startedAt' | 'distance';

/** Ascending or descending. Spelled out; `true` for "reverse" reads as nothing. */
export type SortDirection = 'ascending' | 'descending';

/** @see ActivityStore.listActivitySummaries */
export interface ListActivitiesOptions {
  /** Default `'startedAt'` — the newest-first list #62 lands on. */
  readonly orderBy?: ActivityOrder;
  /** Default `'descending'`. */
  readonly direction?: SortDirection;
  /** How many to skip. Default 0. */
  readonly offset?: number;
  /** How many to return. Default: all of them. */
  readonly limit?: number;
  /**
   * Only activities that started strictly after this instant (#66).
   *
   * ⚠️ **A cursor, and it exists because `offset` is not one.** A backfill
   * sweep resumes where it stopped, and an offset shifts under it the moment
   * an older ride is imported mid-sweep — which silently *skips* an activity
   * rather than repeating one. Repeating is harmless here (the write replaces),
   * and skipping leaves a ride with no efforts and nothing to say so.
   *
   * Only meaningful with `orderBy: 'startedAt'`; it is a bound on that index.
   *
   * ⚠️ **Strictly after, and on its own that is not enough to resume from.**
   * Two rides can share an instant — importing one file twice does it, and so
   * does any two indoor sessions started from a clock with second resolution —
   * and a page boundary between them makes the second unreachable for ever,
   * because the ordering is deterministic and every retry reproduces it.
   * {@link ListActivitiesOptions.afterActivityId} is the other half of the
   * cursor and what a resumable sweep passes. #293.
   */
  readonly startedAfter?: UnixSeconds;
  /**
   * The last id already covered *at* {@link ListActivitiesOptions.startedAfter}
   * — the second half of a resume cursor (#293).
   *
   * Given, the instant bound becomes **inclusive** and the rows at that instant
   * whose id is at or before this one are dropped. IndexedDB orders index
   * entries with equal keys by primary key, so `[startedAt, id]` is a total
   * order over the list and this resumes from a point inside it rather than
   * from a point between two instants.
   *
   * ⚠️ **The drop happens before `limit` counts**, which is the whole reason
   * this lives here rather than in the caller. A caller asking for an inclusive
   * bound and filtering the page itself spends its page budget on rides it has
   * already covered, and a page of one becomes an empty page that reads as an
   * exhausted library.
   *
   * Requires `startedAfter` and `direction: 'ascending'`; both are refused
   * rather than reinterpreted, because "after this id" means the opposite
   * read backwards and means nothing at all with no instant to sit at.
   */
  readonly afterActivityId?: ActivityId;
}

/**
 * A condition on a replacing write (#1263): the write happens only if the row
 * it would replace, read INSIDE the write's own transaction, is one `onlyIf`
 * accepts — `undefined` for no row. Otherwise nothing is written and the
 * write throws {@link StoreConflictError}.
 *
 * It exists for a reader that waits between its read and its write — a sync
 * pulling a copy over the network — and must not overwrite a change the rider
 * made here in that wait. Checking in the caller before the write would leave
 * the same window, smaller. ⚠️ **`onlyIf` is synchronous on purpose**: an
 * await on anything but the database ends an IndexedDB transaction, and the
 * write would then land outside the check.
 */
export interface WriteCondition<T> {
  readonly onlyIf: (held: T | undefined) => boolean;
}

/**
 * Every table that holds an athlete's rows, with the index that says whose each
 * one is. `activity-store.erasure.test.ts` asks the schema for the same tables.
 */
const OWNED_BY: readonly (readonly [string, string])[] = [
  [TABLE.activities, INDEX.activityByAthlete],
  [TABLE.laps, INDEX.lapByAthlete],
  [TABLE.privacyZones, INDEX.privacyZoneByAthlete],
  [TABLE.streamSets, INDEX.streamSetByAthlete],
  [TABLE.streamBlobs, INDEX.streamBlobByAthlete],
  [TABLE.recordingSessions, INDEX.recordingSessionByAthlete],
  [TABLE.recordingChunks, INDEX.recordingChunkByAthlete],
  [TABLE.deviceKeys, ':id'],
  [TABLE.activityRecords, INDEX.activityRecordByAthlete],
  [TABLE.segments, INDEX.segmentByCreator],
  [TABLE.segmentEfforts, INDEX.effortByAthlete],
  [TABLE.matchCheckpoints, ':id'],
  [TABLE.routes, INDEX.routeByOwner],
  [TABLE.workouts, INDEX.workoutByOwner],
  [TABLE.cameraFrames, INDEX.cameraFrameByAthlete],
  [TABLE.framingReferences, ':id'],
  [TABLE.sideCameraReports, INDEX.sideCameraReportByAthlete],
  [TABLE.rideWriteUps, INDEX.rideWriteUpByAthlete],
  [TABLE.syncBases, INDEX.syncBaseByAthlete],
  [TABLE.riderTexts, INDEX.riderTextByAthlete],
  [TABLE.trustedDeviceKeys, INDEX.trustedDeviceKeyByAthlete],
  [TABLE.workoutGoals, ':id'],
  [TABLE.recentlyDeleted, INDEX.recentlyDeletedByAthlete],
  [TABLE.worldCorridors, INDEX.worldCorridorByOwner],
  [TABLE.riddenBlocks, INDEX.riddenBlockByOwner],
  [TABLE.trimKeys, ':id'],
];

/**
 * Told the key of each row that this build cannot read, by a list that then
 * goes on with the rest (#5208). Without it such a row makes the list throw a
 * {@link StoreDecodeError}. ⚠️ The key only: what is wrong with the row may be
 * a place.
 */
export type OnUnreadable = (key: string) => void;

/** One ride as an export lists it: in its place, whether it can be read or not (#5208). */
export interface ActivityListEntry {
  readonly id: ActivityId;
  /** As stored: with the id, the cursor to go on from. */
  readonly startedAt: UnixSeconds;
  /** Empty where the row holds no text for it. */
  readonly name: string;
  /** `undefined` for a row that this build cannot read. */
  readonly summary: ActivitySummary | undefined;
}

/**
 * What an athlete's own copy of this device has to hold before the device may
 * be erased — #5068. Read whole by {@link ActivityStore.readHoldings}.
 */
export interface AthleteHoldings {
  readonly rides: readonly ActivitySummary[];
  readonly routes: readonly RouteRecord[];
  readonly workouts: readonly WorkoutRecord[];
  /** Every picture the export carries, by id. No picture is read. */
  readonly pictures: readonly CameraFrameId[];
  readonly recordings: RecordingSessionListing;
  /**
   * The keys of rows that an erase would take and no list or export can hold:
   * one whose date is damaged, so that it is in no index a list reads, a lap
   * whose number or ride is, and one that does not decode. And one that names no
   * athlete (#5209), which an erase takes only where there is no other athlete.
   * ⚠️ Keys only, and never shown.
   */
  readonly unlisted: readonly string[];
}

/** What `deleteAthlete` removed, so a caller can report it. */
export interface AthleteDeletionCounts {
  readonly activities: number;
  readonly laps: number;
  readonly privacyZones: number;
  /**
   * Routes removed (#89).
   *
   * A saved route is a line through the places an athlete rides, so it is
   * location data about them in exactly the sense ADR 0004 means, and erasure
   * that left it behind would leave their roads on the device under a row no
   * scoped read can reach.
   */
  readonly routes: number;
  /**
   * Workouts removed (#14).
   *
   * Counted like the rest, though nothing about a workout is sensitive — see
   * the note beside the delete for why it cascades regardless.
   */
  readonly workouts: number;
  /**
   * Segments removed (#64).
   *
   * ⚠️ **Erasing an athlete DOES remove their segments, and deleting one of
   * their activities does not.** Those two are not in tension and the
   * difference is the point: #64's second criterion protects a segment from a
   * rider tidying one ride, while erasure is the athlete asking for everything
   * about them to be gone — and a segment is a stretch of road they chose,
   * named, and recorded from their own trace, which is as much theirs as the
   * ride it came from.
   */
  readonly segments: number;
  /**
   * Segment efforts removed (#66).
   *
   * Counted separately from `segments` because the two answer different
   * questions for #62's confirmation dialogue: how many stretches of road the
   * athlete named, and how many timed traversals of any segment they leave
   * behind. A rider with three segments and four hundred efforts is told both.
   */
  readonly efforts: number;
  /**
   * Stream sets removed. One per activity that had streams, not one per
   * channel: the blob rows go with their set and counting them would report a
   * number eight times larger than the number of rides erased, which is the
   * number #62's confirmation dialogue has to say out loud.
   */
  readonly streamSets: number;
  /**
   * Recordings in progress removed, chunks not counted — for `streamSets`'
   * reason. A ride that was being recorded when erasure ran is erased with the
   * rest; it is the athlete's data and it holds a GPS trace.
   */
  readonly recordings: number;
  /**
   * Kept camera frames removed (#384).
   *
   * ⚠️ **Counted, and the count is what a rider is told rather than the
   * pictures.** `apps/web/src/transfer/erase-device.ts` §`eraseSentence` says
   * why nothing here names anything: a count says what happened, a name puts
   * the thing back on the screen after the athlete asked for it to be gone.
   *
   * Usually **zero**, and that is not an empty state to design around: ADR 0029
   * D-2 discards a frame after it has been looked at unless the rider turned on
   * that ride's keep, and the switch is off every time.
   */
  readonly cameraFrames: number;
  /**
   * The side camera's framing reference removed — `0` or `1`, because there
   * is at most one per athlete (#528, ADR 0033 D-7). Numbers read off a
   * picture of the rider, so ADR 0029 D-4's *"everything derived from one"*.
   */
  readonly framingReferences: number;
  /**
   * The side camera's post-ride reports removed — #388, one per ride that had
   * one. Sentences read off pictures of the rider, so ADR 0029 D-4's
   * *"everything derived from one"*.
   */
  readonly sideCameraReports: number;
  /**
   * The models' ride write-ups removed — #800, one per ride that had one. A
   * model's words about the rider's ride and, where the pose summary was sent,
   * their body.
   */
  readonly rideWriteUps: number;
  /**
   * The sync base rows removed — #776, after #893's review: what this device
   * and its instance last agreed on, ride by ride. With them gone the device
   * syncs as a fresh device: it pulls, and deletes nothing on the instance.
   */
  readonly syncBases: number;
  /**
   * The rider's goals, ride notes and documents removed — #836. Free text the
   * rider wrote or added; an erase takes all of it.
   */
  readonly riderTexts: number;
  /**
   * The other devices' keys admitted on this device removed — #898. With them
   * gone a sync takes no record another device signed until each is admitted
   * again.
   */
  readonly trustedDeviceKeys: number;
  /**
   * The rider's typed workout goals removed — #1236. At most one row: the
   * goals are kept per athlete.
   */
  readonly workoutGoals: number;
  /**
   * Rides in Recently deleted removed — #1431. An erase takes them too: a ride
   * the rider deleted and could still bring back is still their ride, and no
   * restore copy may outlive an erase.
   */
  readonly recentlyDeleted: number;
  /**
   * The map features kept around the rider's routes removed — #1545. A cache
   * of the basemap archive, but it outlines where the rider's routes go, so
   * it is location data and goes with them (ADR 0054 D-6.6).
   */
  readonly worldCorridors: number;
  /**
   * The blocks the rider's open-world rides read removed — #2891. A cache,
   * but which blocks it holds says where the rider rides (ADR 0090 D-6.6).
   */
  readonly riddenBlocks: number;
}

/**
 * A ride in Recently deleted, on disk — #1431.
 *
 * It holds the parts of the ride that a read reaches **by the athlete**
 * rather than by the ride's id: the activity row (the library, totals, races,
 * the sync's ride list, the export), the signed record (the export), the
 * segment efforts (the boards) and the note (the sync and the export). Moving
 * them here is what takes the ride out of every one of those reads at once;
 * no reader has to remember to filter. The laps, streams, write-up and
 * side-camera report stay where they are: every read of them is by the ride's
 * id, scoped to the athlete, and nothing can write to them while the ride is
 * not a live activity.
 */
interface PersistedRecentlyDeleted {
  activityId: string;
  athleteId: string;
  deletedAt: number;
  activity: PersistedActivity;
  record: PersistedActivityRecord | undefined;
  efforts: SegmentEffortRecord[];
  note: RiderTextRecord | undefined;
}

/**
 * `Map`, not an object literal, deliberately.
 *
 * `ORDER_INDEX[orderBy]` on a plain object answers `'__proto__'` with
 * `Object.prototype` and `'constructor'` with a function, and Dexie's `where()`
 * accepts an object as a criteria specification — so an untyped caller could
 * turn a sort order into a query shape nobody wrote. A `Map` has no inherited
 * keys, and `get` on an unknown key is `undefined`, which the check below turns
 * into a stated error.
 */
/**
 * How many previous attempts on a route `listRouteAttempts` returns by default.
 *
 * #93 offers "the rider's previous attempt", singular, so one would serve the
 * shipping screen. It reads a few because the caller picks which attempt to
 * race — the most recent is the obvious default and the *fastest* is the one a
 * rider usually wants — and because a bound that is exactly one is the kind that
 * gets raised to a hundred by a later screen with no thought about the read
 * budget. Every row is a summary, not a stream: #93's ghost is built from the
 * chosen attempt's stream, read once, after the rider has chosen.
 */
const ROUTE_ATTEMPT_LIMIT = 10;

const ORDER_INDEX: ReadonlyMap<ActivityOrder, string> = new Map([
  ['startedAt', INDEX.activityByAthleteAndStartedAt],
  ['distance', INDEX.activityByAthleteAndDistance],
]);

/**
 * Opens (creating if necessary) the local activity store.
 *
 * @param name - the IndexedDB database name. Defaults to the production one.
 * Tests pass a unique name per case so they cannot see each other's rows.
 */
export function openActivityStore(name = 'onyourleft'): ActivityStore {
  return new ActivityStore(name);
}

/** Removes a database entirely. Used by tests; `#35` will use it for erasure. */
export async function deleteActivityStore(name: string): Promise<void> {
  await Dexie.delete(name);
}

export class ActivityStore {
  readonly #db: Dexie;

  constructor(name: string) {
    this.#db = new Dexie(name);
    // Every version is declared, in order, on every open. Dexie needs the whole
    // history to know how to upgrade a database that is behind — declaring only
    // the newest would leave a version-1 database on disk with no path forward.
    //
    // A version whose records change shape also gets its migration's `up` as
    // the `.upgrade()` Dexie runs inside the `versionchange` transaction —
    // version 13 (#800) is the first. Driven from `SCHEMA_MIGRATIONS` so an
    // entry there is wired in by existing; `migrations.test.ts` holds every
    // entry to a version this array declares, because one naming no version
    // would attach to nothing and never run.
    SCHEMA_VERSIONS.forEach((stores, index) => {
      const version = this.#db.version(index + 1).stores(stores);
      const migrations = SCHEMA_MIGRATIONS.filter((migration) => migration.toVersion === index + 1);
      if (migrations.length > 0) {
        version.upgrade(async (transaction) => {
          for (const migration of migrations) {
            await upgradeWith(migration)(transaction);
          }
        });
      }
    });
    // Fires on every open, including the lazy one the first query triggers, and
    // throwing here rejects that open. See `#assertNotDowngraded`.
    this.#db.on('ready', () => {
      this.#assertNotDowngraded();
    });
  }

  /**
   * Opens the database eagerly.
   *
   * Optional in the sense that every method below opens it lazily — but worth
   * calling at startup, because the two paths do not report failure the same
   * way. On this path a `StoreVersionError` arrives unwrapped. On the lazy
   * path Dexie reports its own `DatabaseClosedError` and hangs the original on
   * `.inner` rather than on the standard `cause`, so a consumer catching by
   * class sees a Dexie error instead of this package's. Both paths refuse to
   * operate, which is the safety property; only this one is legible.
   */
  async open(): Promise<void> {
    await this.#db.open();
  }

  /** The schema version this instance opened at. */
  get schemaVersion(): number {
    return SCHEMA_VERSION;
  }

  /**
   * Closes the underlying database.
   *
   * Every persistence test in this package closes and reopens before asserting.
   * A write that reports success while the read cannot see it is this
   * program's dominant defect shape (docs/agents/quality-gate.md section 5), and reading through
   * a still-open handle cannot distinguish "persisted" from "still in the
   * connection's transaction queue".
   */
  close(): void {
    this.#db.close();
  }

  get #athletes(): Table<PersistedAthlete, string> {
    return this.#db.table<PersistedAthlete, string>(TABLE.athletes);
  }

  get #activities(): Table<PersistedActivity, string> {
    return this.#db.table<PersistedActivity, string>(TABLE.activities);
  }

  get #laps(): Table<PersistedLap, string> {
    return this.#db.table<PersistedLap, string>(TABLE.laps);
  }

  get #privacyZones(): Table<PersistedPrivacyZone, string> {
    return this.#db.table<PersistedPrivacyZone, string>(TABLE.privacyZones);
  }

  get #streamSets(): Table<PersistedStreamSet, string> {
    return this.#db.table<PersistedStreamSet, string>(TABLE.streamSets);
  }

  get #streamBlobs(): Table<PersistedStreamBlob, [string, string]> {
    return this.#db.table<PersistedStreamBlob, [string, string]>(TABLE.streamBlobs);
  }

  get #recordingSessions(): Table<PersistedRecordingSession, string> {
    return this.#db.table<PersistedRecordingSession, string>(TABLE.recordingSessions);
  }

  get #recordingChunks(): Table<PersistedRecordingChunk, [string, number]> {
    return this.#db.table<PersistedRecordingChunk, [string, number]>(TABLE.recordingChunks);
  }

  get #deviceKeys(): Table<PersistedDeviceKey, string> {
    return this.#db.table<PersistedDeviceKey, string>(TABLE.deviceKeys);
  }

  get #trimKeys(): Table<PersistedTrimKey, string> {
    return this.#db.table<PersistedTrimKey, string>(TABLE.trimKeys);
  }

  get #activityRecords(): Table<PersistedActivityRecord, string> {
    return this.#db.table<PersistedActivityRecord, string>(TABLE.activityRecords);
  }

  get #segments(): Table<PersistedSegment, string> {
    return this.#db.table<PersistedSegment, string>(TABLE.segments);
  }

  get #segmentEfforts(): Table<SegmentEffortRecord, string> {
    return this.#db.table<SegmentEffortRecord, string>(TABLE.segmentEfforts);
  }

  get #matchCheckpoints(): Table<MatchCheckpointRecord, string> {
    return this.#db.table<MatchCheckpointRecord, string>(TABLE.matchCheckpoints);
  }

  get #routes(): Table<PersistedRoute, string> {
    return this.#db.table<PersistedRoute, string>(TABLE.routes);
  }

  get #workouts(): Table<PersistedWorkout, string> {
    return this.#db.table<PersistedWorkout, string>(TABLE.workouts);
  }

  get #cameraFrames(): Table<PersistedCameraFrame, string> {
    return this.#db.table<PersistedCameraFrame, string>(TABLE.cameraFrames);
  }

  get #framingReferences(): Table<PersistedFramingReference, string> {
    return this.#db.table<PersistedFramingReference, string>(TABLE.framingReferences);
  }

  get #sideCameraReports(): Table<PersistedSideCameraReport, string> {
    return this.#db.table<PersistedSideCameraReport, string>(TABLE.sideCameraReports);
  }

  get #rideWriteUps(): Table<PersistedRideWriteUp, string> {
    return this.#db.table<PersistedRideWriteUp, string>(TABLE.rideWriteUps);
  }

  get #trustedDeviceKeys(): Table<TrustedDeviceKeyRecord, [string, string]> {
    return this.#db.table<TrustedDeviceKeyRecord, [string, string]>(TABLE.trustedDeviceKeys);
  }

  get #workoutGoals(): Table<WorkoutGoalsRecord, string> {
    return this.#db.table<WorkoutGoalsRecord, string>(TABLE.workoutGoals);
  }

  get #syncBases(): Table<SyncBaseRecord, [string, string, string]> {
    return this.#db.table<SyncBaseRecord, [string, string, string]>(TABLE.syncBases);
  }

  get #recentlyDeleted(): Table<PersistedRecentlyDeleted, string> {
    return this.#db.table<PersistedRecentlyDeleted, string>(TABLE.recentlyDeleted);
  }

  get #worldCorridors(): Table<WorldCorridorRecord, [string, string]> {
    return this.#db.table<WorldCorridorRecord, [string, string]>(TABLE.worldCorridors);
  }

  get #riddenBlocks(): Table<RiddenBlockRecord, [string, number]> {
    return this.#db.table<RiddenBlockRecord, [string, number]>(TABLE.riddenBlocks);
  }

  get #riderTexts(): Table<RiderTextRecord, [string, string, string]> {
    return this.#db.table<RiderTextRecord, [string, string, string]>(TABLE.riderTexts);
  }

  // --- Athletes -------------------------------------------------------------

  async putAthlete(record: AthleteRecord): Promise<AthleteId> {
    await this.#athletes.put(toPersistedAthlete(record));
    return record.id;
  }

  async getAthlete(id: AthleteId): Promise<AthleteRecord | undefined> {
    const row = await this.#athletes.get(id);
    return row === undefined ? undefined : fromPersistedAthlete(row);
  }

  /**
   * The athlete with this id, creating them **only if there is none**.
   *
   * Returns whatever is on disk afterwards, which is the *existing* row when
   * one was already there — never `record`. That is the whole difference from
   * {@link putAthlete} and the reason this method exists rather than a caller
   * writing the two-line version (#184).
   *
   * ⚠️ **`putAthlete` is a `put`.** A client calling it at start-up to make
   * sure its athlete exists would overwrite `displayName`, `createdAt` and —
   * since #78 — `thresholdPower` and `thresholdHeartRate` on **every page
   * load**, silently discarding a threshold the rider had set. That is not a
   * hypothetical: `apps/web` names one fixed local athlete and has to
   * establish the row before its first write, so this is exactly the call it
   * needs to make, and `putAthlete` is exactly the wrong one.
   *
   * ⚠️ **The read and the write are in one transaction**, for the reason
   * {@link putActivity} states for its own: a read-then-write outside one lets
   * a concurrent write land in between. Two tabs of this client open at the
   * same moment would both see the row absent, and the loser of a
   * `getAthlete`-then-`putAthlete` race would erase the winner's row. Inside a
   * Dexie `rw` transaction the second one sees the first's insert.
   *
   * Idempotent, so a caller retrying after a crash — or simply reloading the
   * page — is not told the retry failed.
   */
  async ensureAthlete(record: AthleteRecord): Promise<AthleteRecord> {
    return this.#db.transaction('rw', [this.#athletes], async () => {
      const existing = await this.#athletes.get(record.id);
      if (existing !== undefined) {
        return fromPersistedAthlete(existing);
      }
      await this.#athletes.put(toPersistedAthlete(record));
      return record;
    });
  }

  /**
   * Replaces the athlete's thresholds, leaving every other field alone.
   *
   * The write half of #78's setting. `putAthlete` cannot do this job for the
   * reason {@link ensureAthlete} exists (#184): it is a `put`, so a caller
   * saving a threshold would have to reconstruct `displayName` and `createdAt`
   * correctly or silently destroy them.
   *
   * ⚠️ **It replaces both, and `undefined` means "not set" rather than "leave
   * alone".** That is the only unambiguous reading of a partial pair, and the
   * ambiguity is worth closing here rather than in each caller: with
   * "leave alone" semantics there would be no way to clear a threshold at all,
   * and a rider who set one by mistake could never get back to the default. A
   * caller changing one of the two passes the other back unchanged, which it
   * has already read in order to render the form.
   *
   * Read and write in one transaction, for {@link ensureAthlete}'s reason.
   *
   * ⚠️ **A threshold power above `THRESHOLD_POWER_MAXIMUM` is refused**, and
   * nothing is written: every ERG target of a workout is a share of it. So is
   * one that is not a number. Refused here, at
   * the one write every caller goes through (a typed number, a test's
   * estimate, an estimate from rides), and not only on the form. A row that
   * already holds one is read back as it is — see `persisted.ts`
   * §`fromPersistedAthlete`.
   *
   * `setBy` says how and when the power was set (#3689), and it never
   * outlives the power it describes. Given, it is stored with the power. Not
   * given, it stays only where the power is the one already stored (a write
   * that changed the heart rate alone); a power changed without one clears
   * it, so a typed number never reads "from a ramp test". A power cleared
   * clears it, given or not.
   *
   * @returns the stored record, or `undefined` if there is no such athlete —
   * which is not an error: a device whose athlete row has not been created yet
   * has no thresholds to set, and {@link ensureAthlete} is what creates it.
   * @throws {StoreValidationError} for a threshold power above the maximum.
   */
  async setAthleteThresholds(
    id: AthleteId,
    thresholds: {
      readonly thresholdPower?: Watts | undefined;
      readonly thresholdHeartRate?: BeatsPerMinute | undefined;
      readonly setBy?: ThresholdPowerSetBy | undefined;
    },
  ): Promise<AthleteRecord | undefined> {
    // Negated so that NaN is refused too: every comparison with NaN is false.
    if (
      thresholds.thresholdPower !== undefined &&
      !(thresholds.thresholdPower <= THRESHOLD_POWER_MAXIMUM)
    ) {
      throw new StoreValidationError(
        `athlete.thresholdPower must be a number of at most ${String(THRESHOLD_POWER_MAXIMUM)} W`,
      );
    }
    return this.#db.transaction('rw', [this.#athletes], async () => {
      const row = await this.#athletes.get(id);
      if (row === undefined) {
        return undefined;
      }
      const existing = fromPersistedAthlete(row);
      // ⚠️ **Built from `existing`, not from a hand-written list of the fields
      // this method happens to know about.** Until #238 this rebuilt the record
      // from `id`, `displayName` and `createdAt` alone, so saving a threshold
      // silently erased every *other* optional field on the row — `mass` then,
      // and `units` now. That is the "a write that reports success while the
      // read cannot see it" shape docs/agents/quality-gate.md §5 names, in its quietest form: the
      // write this method is *about* lands, the read for it succeeds, and a
      // neighbouring field is gone. Spreading the decoded record and then
      // overriding is what makes a field added to `AthleteRecord` survive a
      // threshold save without anyone remembering to edit this line.
      const setBy =
        thresholds.thresholdPower === undefined
          ? undefined
          : (thresholds.setBy ??
            (thresholds.thresholdPower === existing.thresholdPower
              ? existing.thresholdPowerSetBy
              : undefined));
      const updated: AthleteRecord = {
        ...withoutThresholds(existing),
        ...(thresholds.thresholdPower === undefined
          ? {}
          : { thresholdPower: thresholds.thresholdPower }),
        ...(setBy === undefined ? {} : { thresholdPowerSetBy: setBy }),
        ...(thresholds.thresholdHeartRate === undefined
          ? {}
          : { thresholdHeartRate: thresholds.thresholdHeartRate }),
      };
      await this.#athletes.put(toPersistedAthlete(updated));
      return updated;
    });
  }

  /**
   * Replaces the athlete's unit preference, leaving every other field alone.
   *
   * The write half of #238's setting, and narrow for
   * {@link setAthleteThresholds}' reason: a caller saving a display preference
   * must not have to reconstruct `displayName`, `createdAt` or a threshold
   * correctly, and `putAthlete` would make that its problem.
   *
   * ⚠️ **Nothing else on this row, and nothing in any other table, changes.**
   * That is #238's fourth acceptance criterion stated as a property of this
   * method rather than as an intention, and
   * `activity-store.units.test.ts` reads a ride back either side of a call to
   * prove it.
   *
   * Unlike {@link setAthleteThresholds} there is no "clear it" case: the
   * setting is one of two values and a rider returning to the default is
   * choosing `metric`, not unsetting anything. So this takes a
   * {@link UnitSystem} rather than an optional one, and an athlete row whose
   * field is absent is one nobody has chosen for yet.
   *
   * Read and write in one transaction, for {@link ensureAthlete}'s reason.
   *
   * @returns the stored record, or `undefined` if there is no such athlete —
   * which is not an error, for {@link setAthleteThresholds}' reason.
   */
  async setAthleteUnits(id: AthleteId, units: UnitSystem): Promise<AthleteRecord | undefined> {
    return this.#db.transaction('rw', [this.#athletes], async () => {
      const row = await this.#athletes.get(id);
      if (row === undefined) {
        return undefined;
      }
      const updated: AthleteRecord = { ...fromPersistedAthlete(row), units };
      await this.#athletes.put(toPersistedAthlete(updated));
      return updated;
    });
  }

  /**
   * Replaces the main colour of the athlete's kit in the trainer game, leaving
   * every other field alone (#623).
   *
   * Narrow for {@link setAthleteThresholds}' reason, and shaped like
   * {@link setAthleteUnits} rather than {@link setAthleteMass}: the colour is
   * one of a fixed palette and a rider going back to the house kit is
   * *choosing* `house`, so there is no "clear it" case and the parameter is a
   * {@link KitColour} rather than an optional one.
   *
   * ⚠️ **What is written is always a palette key.** The value goes through
   * `parseKitColour` on its way in as well as on its way out, so a caller
   * that got past the type with a cast writes the house colour rather than
   * whatever it was handed — the same answer a hand-edited row decodes to.
   *
   * Read and write in one transaction, for {@link ensureAthlete}'s reason.
   *
   * @returns the stored record, or `undefined` if there is no such athlete —
   * which is not an error, for {@link setAthleteThresholds}' reason.
   */
  async setAthleteKitColour(
    id: AthleteId,
    kitColour: KitColour,
  ): Promise<AthleteRecord | undefined> {
    return this.#db.transaction('rw', [this.#athletes], async () => {
      const row = await this.#athletes.get(id);
      if (row === undefined) {
        return undefined;
      }
      const updated: AthleteRecord = {
        ...fromPersistedAthlete(row),
        kitColour: parseKitColour(kitColour),
      };
      await this.#athletes.put(toPersistedAthlete(updated));
      return updated;
    });
  }

  /**
   * Replaces the paint of the athlete's bicycle in the realistic world,
   * leaving every other field alone (#5046). {@link setAthleteKitColour}'s
   * shape and its reasons: one of a fixed set, so there is no "clear it" case,
   * and what is written is always a paint's key.
   *
   * @returns the stored record, or `undefined` if there is no such athlete —
   * which is not an error, for {@link setAthleteThresholds}' reason.
   */
  async setAthleteBicyclePaint(
    id: AthleteId,
    bicyclePaint: BicyclePaint,
  ): Promise<AthleteRecord | undefined> {
    return this.#db.transaction('rw', [this.#athletes], async () => {
      const row = await this.#athletes.get(id);
      if (row === undefined) {
        return undefined;
      }
      const updated: AthleteRecord = {
        ...fromPersistedAthlete(row),
        bicyclePaint: parseBicyclePaint(bicyclePaint),
      };
      await this.#athletes.put(toPersistedAthlete(updated));
      return updated;
    });
  }

  /**
   * Writes the rider's one Female / Male choice (the owner's ruling of
   * 2026-11-20): the rider the trainer game draws (`riderBody`, #2839) **and**
   * the heart-rate calorie estimate's sex (`calorieSex`, #2432), both the same
   * word, in one transaction, leaving every other field alone — the year of
   * birth among them.
   *
   * One write rather than two calls, so a row can never be left with the new
   * look and the old sex: that is the disagreement `rider-body.ts`
   * §`riderChoiceOf` exists to read past, and a choice made from now on
   * clears it.
   *
   * One of a closed set, so there is no "clear it" case, and the value goes
   * through `parseRiderBody` on its way in as well as on its way out, so a
   * caller that got past the type with a cast writes the default rather than
   * what it was handed.
   *
   * Read and write in one transaction, for {@link ensureAthlete}'s reason.
   *
   * @returns the stored record, or `undefined` if there is no such athlete —
   * which is not an error, for {@link setAthleteThresholds}' reason.
   */
  async setAthleteRider(id: AthleteId, rider: RiderBody): Promise<AthleteRecord | undefined> {
    const chosen = parseRiderBody(rider);
    return this.#db.transaction('rw', [this.#athletes], async () => {
      const row = await this.#athletes.get(id);
      if (row === undefined) {
        return undefined;
      }
      const updated: AthleteRecord = {
        ...fromPersistedAthlete(row),
        riderBody: chosen,
        calorieSex: chosen,
      };
      await this.#athletes.put(toPersistedAthlete(updated));
      return updated;
    });
  }

  /**
   * Replaces the rider's own list of words masked before anything is sent to
   * a hosted model, leaving every other field alone (#839).
   *
   * Narrow for {@link setAthleteThresholds}' reason. The list is replaced
   * whole — the screen edits a copy and writes it back — and it goes through
   * `parseMaskedWords` on its way in as well as on its way out, so what is
   * written is always a tidy list. An empty list is written as one, which is
   * a rider who removed their last word, not a rider who never had any.
   *
   * Read and write in one transaction, for {@link ensureAthlete}'s reason.
   *
   * @returns the stored record, or `undefined` if there is no such athlete —
   * which is not an error, for {@link setAthleteThresholds}' reason.
   */
  async setAthleteMaskedWords(
    id: AthleteId,
    words: readonly string[],
  ): Promise<AthleteRecord | undefined> {
    return this.#db.transaction('rw', [this.#athletes], async () => {
      const row = await this.#athletes.get(id);
      if (row === undefined) {
        return undefined;
      }
      const updated: AthleteRecord = {
        ...fromPersistedAthlete(row),
        maskedWords: parseMaskedWords(words),
      };
      await this.#athletes.put(toPersistedAthlete(updated));
      return updated;
    });
  }

  /**
   * Replaces the athlete's recorded mass, leaving every other field alone.
   *
   * The write half of #325's setting, and narrow for
   * {@link setAthleteThresholds}' reason. `mass` has been on this row since
   * schema 6 and until #325 **nothing in the program wrote one** — the segment
   * matcher froze it onto an effort and the account export carried it, and both
   * read a field that was always absent. A store can hold a field no caller can
   * set for a long time without anything going red.
   *
   * ⚠️ **`undefined` clears it**, for {@link setAthleteThresholds}' reason and
   * not {@link setAthleteUnits}': a unit system is one of two values and a
   * rider returning to the default is *choosing* metric, whereas a mass has no
   * "back to the default" value to type. Blank is the only way back to
   * `apps/web`'s documented default, so blank has to be a write rather than a
   * refusal.
   *
   * ⚠️ **It does not reach an effort that has already been matched.**
   * `records.ts` §`FrozenEffortAttributes` warns that replacing a frozen value
   * with a lookup *"produces a board which looks right and quietly rewrites
   * history whenever somebody edits their profile"*. This method writes one
   * athlete row and nothing else, which is what keeps that true;
   * `activity-store.mass.test.ts` reads an effort back either side of a call to
   * prove it rather than to assert it.
   *
   * Read and write in one transaction, for {@link ensureAthlete}'s reason.
   *
   * @returns the stored record, or `undefined` if there is no such athlete —
   * which is not an error, for {@link setAthleteThresholds}' reason.
   */
  async setAthleteMass(
    id: AthleteId,
    mass: Kilograms | undefined,
  ): Promise<AthleteRecord | undefined> {
    return this.#db.transaction('rw', [this.#athletes], async () => {
      const row = await this.#athletes.get(id);
      if (row === undefined) {
        return undefined;
      }
      // Built from `withoutMass(existing)` for the reason
      // `setAthleteThresholds` is built from `withoutThresholds(existing)`:
      // spreading the decoded row and overriding is what makes a field added to
      // `AthleteRecord` survive this save without anyone editing this line, and
      // `exactOptionalPropertyTypes` makes the `: undefined` spelling a type
      // error rather than a clear.
      const updated: AthleteRecord = {
        ...withoutMass(fromPersistedAthlete(row)),
        ...(mass === undefined ? {} : { mass }),
      };
      await this.#athletes.put(toPersistedAthlete(updated));
      return updated;
    });
  }

  /**
   * Replaces the year of birth the heart-rate calorie estimate uses, leaving
   * every other field alone (#2432) — the sex among them, which since the
   * owner's ruling of 2026-11-20 is the rider's one Female / Male choice and
   * is written by {@link setAthleteRider}, not here.
   *
   * Shaped like {@link setAthleteMass}, and for its reason: **`undefined`
   * clears it**, because *Not set* is the only way back for a rider who no
   * longer wants a heart-rate estimate, so it has to be a write rather than a
   * refusal.
   *
   * @throws {RangeError} for a year that is not a whole number, before
   *   anything is written: {@link fromPersistedAthlete} would read such a row
   *   back as unset, which is a write that reports success while the read
   *   cannot see it. The plausible range is the screen's to check, because it
   *   needs today's date.
   *
   * Read and write in one transaction, for {@link ensureAthlete}'s reason.
   *
   * @returns the stored record, or `undefined` if there is no such athlete —
   * which is not an error, for {@link setAthleteThresholds}' reason.
   */
  async setAthleteBirthYear(
    id: AthleteId,
    birthYear: number | undefined,
  ): Promise<AthleteRecord | undefined> {
    if (birthYear !== undefined && !isBirthYear(birthYear)) {
      throw new RangeError('athlete.birthYear: must be a whole year');
    }
    return this.#db.transaction('rw', [this.#athletes], async () => {
      const row = await this.#athletes.get(id);
      if (row === undefined) {
        return undefined;
      }
      const updated: AthleteRecord = {
        ...withoutBirthYear(fromPersistedAthlete(row)),
        ...(birthYear === undefined ? {} : { birthYear }),
      };
      await this.#athletes.put(toPersistedAthlete(updated));
      return updated;
    });
  }

  /**
   * Writes a ride's load summary, leaving every other field alone (#77).
   *
   * Narrow for `setAthleteThresholds`' reason: a caller saving a derived
   * summary must not have to reconstruct the ride's name, its visibility or its
   * original-file reference correctly, and `putActivity` would make that its
   * problem. Read and write in one transaction, so a concurrent edit to the
   * ride is not lost between them.
   *
   * ⚠️ **Athlete-scoped, like every other write.** A ride id alone must never
   * be enough to modify a row — CLAUDE.md §6 names an unscoped match as the
   * cross-athlete defect that passes every single-athlete test in the suite.
   *
   * @returns `false` when this athlete has no such ride, rather than throwing:
   * a ride deleted while a backfill was running is an ordinary race, not an
   * error the rider needs to see.
   */
  async setActivityLoadSummary(
    owner: AthleteId,
    activity: ActivityId,
    summary: {
      readonly effortWeightedPower?: Watts | undefined;
      readonly effortWeightedHeartRate?: BeatsPerMinute | undefined;
      readonly loadCoveredTime: Seconds;
    },
  ): Promise<boolean> {
    return this.#db.transaction('rw', [this.#activities], async () => {
      const row = await this.#activities.get(activity);
      if (row === undefined || row.athleteId !== owner) {
        return false;
      }
      const existing = fromPersistedActivity(row);
      await this.#activities.put(
        toPersistedActivity({
          ...existing,
          ...(summary.effortWeightedPower === undefined
            ? {}
            : { effortWeightedPower: summary.effortWeightedPower }),
          ...(summary.effortWeightedHeartRate === undefined
            ? {}
            : { effortWeightedHeartRate: summary.effortWeightedHeartRate }),
          loadCoveredTime: summary.loadCoveredTime,
        }),
      );
      return true;
    });
  }

  /**
   * Writes the facts a ride's badges are earned from (#947), leaving every
   * other field alone — the backfill's write, for a ride saved before #947.
   *
   * Narrow for {@link setActivityLoadSummary}'s reason, in one transaction for
   * its reason, and athlete-scoped like every other write. The facts are
   * REPLACED, not merged: they are worked out together from one read of the
   * ride's samples, and a merge would keep a fact the new reading does not
   * support.
   *
   * With a `condition`, only over the facts it accepts, read inside this
   * write's own transaction (#1263's rule; #1315's pulled re-plan record).
   *
   * @returns `false` when this athlete has no such ride, rather than throwing.
   * @throws {StoreConflictError} if `condition` refuses the facts held.
   */
  async setActivityRideFacts(
    owner: AthleteId,
    activity: ActivityId,
    facts: RideFacts,
    condition?: WriteCondition<RideFacts>,
  ): Promise<boolean> {
    return this.#db.transaction('rw', [this.#activities], async () => {
      const row = await this.#activities.get(activity);
      if (row === undefined || row.athleteId !== owner) {
        return false;
      }
      const existing = fromPersistedActivity(row);
      if (condition !== undefined && !condition.onlyIf(existing.rideFacts)) {
        throw new StoreConflictError('ride facts changed since they were read');
      }
      await this.#activities.put(toPersistedActivity({ ...existing, rideFacts: facts }));
      return true;
    });
  }

  /**
   * Everything of this athlete's that a copy of the device has to hold before
   * an erase — #5068. One transaction, so it is one moment. ⚠️ And only reads
   * of this database, so that {@link ActivityStore.deleteAthlete} can ask again
   * inside its own.
   */
  async readHoldings(owner: AthleteId): Promise<AthleteHoldings> {
    return this.#db.transaction(
      'r',
      // Every table with an athlete's rows, for the ones that name nobody (#5209).
      [this.#athletes, ...OWNED_BY.map(([table]) => this.#db.table(table))],
      async () => {
        const unlisted = new Set<string>();
        const pictures = new Set(
          await this.#cameraFrames.where(INDEX.cameraFrameByAthlete).equals(owner).primaryKeys(),
        );
        // As `listCameraFrames` leaves them out: with their rides (#1063).
        for (const ride of await this.#ridesInRecentlyDeleted(owner)) {
          const away = this.#cameraFrames
            .where(INDEX.cameraFrameByAthleteAndActivity)
            .equals([owner, ride]);
          for (const id of await away.primaryKeys()) pictures.delete(id);
        }
        return {
          rides: (await this.listActivityEntries(owner)).flatMap(({ id, summary }) => {
            if (summary === undefined) unlisted.add(`activities ${id}`);
            return summary === undefined ? [] : [summary];
          }),
          routes: await this.listRoutes(owner, undefined, (key) => unlisted.add(`routes ${key}`)),
          workouts: await this.listWorkouts(owner, undefined, (key) =>
            unlisted.add(`workouts ${key}`),
          ),
          pictures: [...pictures].map((id) => id as CameraFrameId),
          recordings: await this.readRecordingSessions(owner),
          unlisted: [...new Set([...(await this.#unlistedRows(owner)), ...unlisted])],
        };
      },
    );
  }

  /**
   * Whether {@link ActivityStore.deleteAthlete} would remove anything of this
   * athlete's — #5194. The bare row that every start of the app makes is not
   * something; what the rider set on it is. Reads no other row, so one that
   * cannot be read still counts.
   */
  async holdsAnything(owner: AthleteId): Promise<boolean> {
    const bare = ['id', 'displayName', 'createdAt'];
    for (const [field, value] of Object.entries((await this.#athletes.get(owner)) ?? {}))
      if (!bare.includes(field) && value !== undefined) return true;
    for (const [table, index] of OWNED_BY)
      if ((await this.#db.table(table).where(index).equals(owner).count()) > 0) return true;
    const { rows, others } = await this.#ownerless(owner);
    return rows.length > 0 && !others;
  }

  /**
   * The rows whose owner cannot be read, and whether any row on the device names
   * an athlete other than this one — #5209. IndexedDB leaves a row out of an
   * index whose key it cannot make, so no scoped read, count or delete sees one.
   *
   * ⚠️ Such a row says of nobody that it is theirs. With no other athlete here it
   * can only be this one's, and an erase removes it. With another it may be a
   * place of theirs, so it stays, and is counted as in no copy.
   *
   * Keys and counts only: a ride's samples are never read for this.
   */
  async #ownerless(owner: AthleteId): Promise<{
    readonly rows: readonly { readonly table: Table; readonly keys: readonly IndexableType[] }[];
    readonly others: boolean;
  }> {
    const named = new Set<unknown>(await this.#athletes.toCollection().primaryKeys());
    const rows: { table: Table; keys: IndexableType[] }[] = [];
    for (const [name, index] of OWNED_BY) {
      const table = this.#db.table(name);
      const owners = (await table.orderBy(index).uniqueKeys()).filter(
        (key) => typeof key === 'string' && key !== '',
      );
      for (const each of owners) named.add(each);
      // ⚠️ Made anew for each question: one of Dexie's for several keys keeps its
      // place from the last answer, and would leave rows out of the next.
      const owned = () => table.where(index).anyOf(owners);
      if ((await owned().count()) === (await table.count())) continue;
      // As text, because some of these tables have a key of two parts.
      const whose = new Set((await owned().primaryKeys()).map((key) => JSON.stringify(key)));
      rows.push({
        table,
        keys: (await table.toCollection().primaryKeys()).filter(
          (key) => !whose.has(JSON.stringify(key)),
        ),
      });
    }
    return { rows, others: [...named].some((each) => each !== owner) };
  }

  /**
   * The rows of this athlete's that no list by date has: IndexedDB leaves a row
   * out of an index whose key it cannot make, as with a damaged date.
   */
  async #undated<Row>(
    table: Table<Row, string>,
    all: string,
    dated: string,
    owner: AthleteId,
  ): Promise<string[]> {
    return this.#db.transaction('r', table, async () => {
      const listed = new Set(
        await table
          .where(dated)
          .between([owner, Dexie.minKey], [owner, Dexie.maxKey], true, true)
          .primaryKeys(),
      );
      const keys = await table.where(all).equals(owner).primaryKeys();
      return keys.filter((key) => !listed.has(key));
    });
  }

  /** @see AthleteHoldings.unlisted — asked inside `readHoldings`' transaction. */
  async #unlistedRows(owner: AthleteId): Promise<string[]> {
    const unlisted = (await this.#ownerless(owner)).rows.flatMap(({ table, keys }) =>
      keys.map((key) => `${table.name} ${JSON.stringify(key)}`),
    );
    for (const [table, all, dated] of [
      [this.#activities, INDEX.activityByAthlete, INDEX.activityByAthleteAndStartedAt],
      [this.#routes, INDEX.routeByOwner, INDEX.routeByOwnerAndCreatedAt],
      [this.#workouts, INDEX.workoutByOwner, INDEX.workoutByOwnerAndCreatedAt],
      [this.#segments, INDEX.segmentByCreator, INDEX.segmentByCreatorAndCreatedAt],
    ] as const)
      for (const key of await this.#undated<unknown>(table, all, dated, owner))
        unlisted.push(`${table.name} ${key}`);
    // A lap is listed by its ride and its number, so one with either damaged is
    // in no ride's file, and nothing says so (#5098). One with a ride in
    // Recently deleted is where it should be, whatever its number.
    const away = await this.#ridesInRecentlyDeleted(owner);
    const rides = new Set<string>(
      await this.#activities.where(INDEX.activityByAthlete).equals(owner).primaryKeys(),
    );
    await this.#laps
      .where(INDEX.lapByAthlete)
      .equals(owner)
      .each((row) => {
        if (away.has(row.activityId)) return;
        if (!rides.has(row.activityId) || !Number.isFinite(row.ordinal))
          unlisted.push(`laps ${row.id}`);
      });
    // The export says of each of these that it could not be read, and goes on.
    const check = (name: string, read: () => unknown): void => {
      try {
        read();
      } catch {
        unlisted.push(name);
      }
    };
    await this.#riderTexts
      .where(INDEX.riderTextByAthlete)
      .equals(owner)
      .each((row) => {
        check(`riderTexts ${row.kind} ${row.key}`, () => checkedRiderText(row));
      });
    await this.#rideWriteUps
      .where(INDEX.rideWriteUpByAthlete)
      .equals(owner)
      .each((row) => {
        check(`rideWriteUps ${row.activityId}`, () => fromPersistedRideWriteUp(row));
      });
    await this.#sideCameraReports
      .where(INDEX.sideCameraReportByAthlete)
      .equals(owner)
      .each((row) => {
        check(`sideCameraReports ${row.activityId}`, () => fromPersistedSideCameraReport(row));
      });
    if ((await this.getWorkoutGoals(owner)).status === 'fault') unlisted.push('workoutGoals');
    await this.#segments
      .where(INDEX.segmentByCreator)
      .equals(owner)
      .each((row) => {
        check(`segments ${row.id}`, () => fromPersistedSegment(row));
      });
    await this.#privacyZones
      .where(INDEX.privacyZoneByAthlete)
      .equals(owner)
      .each((row) => {
        check(`privacyZones ${row.id}`, () => fromPersistedPrivacyZone(row));
      });
    await this.#activityRecords
      .where(INDEX.activityRecordByAthlete)
      .equals(owner)
      .each((row) => {
        check(`activityRecords ${row.activityId}`, () => fromPersistedActivityRecord(row));
      });
    for (const [table, read] of [
      ['athletes', async () => this.getAthlete(owner)],
      ['deviceKeys', async () => this.getDeviceKey(owner)],
      ['framingReferences', async () => this.getFramingReference(owner)],
    ] as const) {
      try {
        await read();
      } catch (error) {
        if (!(error instanceof StoreDecodeError)) throw error;
        unlisted.push(table);
      }
    }
    return unlisted;
  }

  /**
   * Deletes an athlete and everything that belongs to them. See the cascade
   * note at the top of this file.
   *
   * Deleting an athlete who does not exist removes nothing and returns zeroes
   * rather than throwing: erasure is idempotent, and a caller retrying after a
   * crash must not be told the retry failed.
   *
   * With a `condition`, only while it accepts what the athlete holds, read
   * inside this delete's own transaction (#1263's rule, #5068). So nothing
   * written after the caller looked can go with the rest.
   *
   * @throws {StoreConflictError} if `condition` refuses it. Nothing is removed.
   */
  async deleteAthlete(
    id: AthleteId,
    condition?: WriteCondition<AthleteHoldings>,
  ): Promise<AthleteDeletionCounts> {
    return this.#db.transaction(
      'rw',
      [
        this.#athletes,
        this.#activities,
        this.#laps,
        this.#privacyZones,
        this.#streamSets,
        this.#streamBlobs,
        this.#recordingSessions,
        this.#recordingChunks,
        this.#deviceKeys,
        this.#activityRecords,
        this.#segments,
        this.#segmentEfforts,
        this.#matchCheckpoints,
        this.#routes,
        this.#workouts,
        this.#cameraFrames,
        this.#framingReferences,
        this.#sideCameraReports,
        this.#rideWriteUps,
        this.#syncBases,
        this.#riderTexts,
        this.#trustedDeviceKeys,
        this.#workoutGoals,
        this.#recentlyDeleted,
        this.#worldCorridors,
        this.#riddenBlocks,
        this.#trimKeys,
      ],
      async () => {
        if (condition !== undefined && !condition.onlyIf(await this.readHoldings(id))) {
          throw new StoreConflictError('what this athlete holds changed since it was read');
        }
        // #5209. Before the rest goes, and on a device that is this athlete's alone.
        const { rows, others } = await this.#ownerless(id);
        if (!others) for (const { table, keys } of rows) await table.bulkDelete([...keys]);
        // The signed records and the device key go with the athlete. The key is
        // the point: erasure that left it behind would leave the private half
        // of the athlete's identity on the device after they asked for
        // everything about them to be removed — and it is the one value here
        // that can still *act* on their behalf.
        await this.#activityRecords.where(INDEX.activityRecordByAthlete).equals(id).delete();
        await this.#deviceKeys.delete(id);
        // #4449. The trim key goes with them: it is what keeps a shared copy's
        // edges unknowable, and a fresh athlete under the same id draws anew.
        await this.#trimKeys.delete(id);
        await this.#streamBlobs.where(INDEX.streamBlobByAthlete).equals(id).delete();
        const streamSets = await this.#streamSets
          .where(INDEX.streamSetByAthlete)
          .equals(id)
          .delete();
        // A half-recorded ride is a GPS trace like any other. Erasure that left
        // it behind would leave the athlete's route on the device under a row
        // no scoped read can reach — the orphan-as-privacy-liability case the
        // note at the top of this file argues cascade for.
        await this.#recordingChunks.where(INDEX.recordingChunkByAthlete).equals(id).delete();
        const recordings = await this.#recordingSessions
          .where(INDEX.recordingSessionByAthlete)
          .equals(id)
          .delete();
        const laps = await this.#laps.where(INDEX.lapByAthlete).equals(id).delete();
        const activities = await this.#activities
          .where(INDEX.activityByAthlete)
          .equals(id)
          .delete();
        const privacyZones = await this.#privacyZones
          .where(INDEX.privacyZoneByAthlete)
          .equals(id)
          .delete();
        const segments = await this.#segments.where(INDEX.segmentByCreator).equals(id).delete();
        // Efforts go with the athlete for the reason everything else does: an
        // effort names a segment, an activity and an instant, and left behind
        // it is a row about a person who asked to be erased that no scoped read
        // can reach. The checkpoint is a cursor into a library that no longer
        // exists.
        const efforts = await this.#segmentEfforts.where(INDEX.effortByAthlete).equals(id).delete();
        await this.#matchCheckpoints.delete(id);
        const routes = await this.#routes.where(INDEX.routeByOwner).equals(id).delete();
        // A workout carries no coordinates and no measurements, so the privacy
        // argument the rest of this cascade rests on does not apply to it. It
        // goes anyway: an erasure that left rows behind under an athlete id
        // that no longer exists is an erasure that did not happen, and the next
        // athlete to be created with a recycled id would inherit them.
        const workouts = await this.#workouts.where(INDEX.workoutByOwner).equals(id).delete();
        // ⚠️ **The most sensitive rows this store holds, and the reason the
        // cascade is not optional** — ADR 0029 D-11: an erase is *"the remedy
        // and it is honest about being the only one"*, and the case it is for
        // is a rider handing a device on. A kept frame left behind under an
        // athlete id that no longer exists is a photograph of the inside of
        // somebody's house that no scoped read can reach and nothing can
        // delete.
        const cameraFrames = await this.#cameraFrames
          .where(INDEX.cameraFrameByAthlete)
          .equals(id)
          .delete();
        // #528. Where the rider's knees and hips were in the side camera's
        // picture — derived from a photograph of them, so it goes with them
        // (ADR 0029 D-4, ADR 0033 D-7). A count rather than a boolean so the
        // shape matches every other line of the sentence an erase produces.
        const framingReferences = (await this.#framingReferences.get(id)) === undefined ? 0 : 1;
        await this.#framingReferences.delete(id);
        // #388. What the side camera's report said about each ride — sentences
        // read off pictures of the rider, so they go with the rider.
        const sideCameraReports = await this.#sideCameraReports
          .where(INDEX.sideCameraReportByAthlete)
          .equals(id)
          .delete();
        // #800. A model's words about each ride — and, where the pose summary
        // was sent, about the rider's body — so they go with the rider.
        const rideWriteUps = await this.#rideWriteUps
          .where(INDEX.rideWriteUpByAthlete)
          .equals(id)
          .delete();
        // #776. What this device last agreed with the instance: an erased
        // device is a fresh one, which pulls and deletes nothing there.
        const syncBases = await this.#syncBases.where(INDEX.syncBaseByAthlete).equals(id).delete();
        // #836. The rider's own goals, notes and documents.
        const riderTexts = await this.#riderTexts
          .where(INDEX.riderTextByAthlete)
          .equals(id)
          .delete();
        // #898. The keys admitted here: an erased device trusts only its own.
        const trustedDeviceKeys = await this.#trustedDeviceKeys
          .where(INDEX.trustedDeviceKeyByAthlete)
          .equals(id)
          .delete();
        // #1236. The rider's typed workout goals: keyed by the athlete, so
        // this deletes their one row and can reach nobody else's.
        const workoutGoals = (await this.#workoutGoals.get(id)) === undefined ? 0 : 1;
        await this.#workoutGoals.delete(id);
        // #1431. The rides in Recently deleted, with the record, efforts and
        // note each row holds; their laps and streams went with the athlete's
        // above, by the athlete's index. No restore copy outlives an erase.
        const recentlyDeleted = await this.#recentlyDeleted
          .where(INDEX.recentlyDeletedByAthlete)
          .equals(id)
          .delete();
        // #1545. The map features around the rider's routes. Their routes
        // went above; these outline where those routes go.
        const worldCorridors = await this.#worldCorridors
          .where(INDEX.worldCorridorByOwner)
          .equals(id)
          .delete();
        // #2891. The blocks the rider's open-world rides read: which ones
        // there are says where they ride (ADR 0090 D-6.6).
        const riddenBlocks = await this.#riddenBlocks
          .where(INDEX.riddenBlockByOwner)
          .equals(id)
          .delete();
        await this.#athletes.delete(id);
        return {
          activities,
          laps,
          privacyZones,
          streamSets,
          recordings,
          segments,
          efforts,
          routes,
          workouts,
          cameraFrames,
          framingReferences,
          sideCameraReports,
          rideWriteUps,
          syncBases,
          riderTexts,
          trustedDeviceKeys,
          workoutGoals,
          recentlyDeleted,
          worldCorridors,
          riddenBlocks,
        };
      },
    );
  }

  // --- Activities -----------------------------------------------------------

  /**
   * Inserts or replaces an activity.
   *
   * **Refuses an activity whose athlete does not exist.** In a relational store
   * the database refuses this; here there is no constraint to lean on, so the
   * check is the code below, inside the same transaction as the write. Written
   * any other way — read the athlete, then write outside the transaction — a
   * concurrent `deleteAthlete` between the two steps produces exactly the
   * orphan the check exists to prevent.
   *
   * `visibility` defaults to `private` (ADR 0004 decision A) and is written to
   * disk explicitly. It is never left absent: "the default is private" must
   * remain true of the stored record, not only of the code path that created
   * it.
   *
   * @throws {StoreReferentialError} if `record.athleteId` names no athlete.
   */
  async putActivity(record: NewActivity): Promise<ActivityId> {
    const row = activityRowOf(record);
    await this.#db.transaction('rw', [this.#athletes, this.#activities], async () => {
      await this.#writeActivity(record, row);
    });
    return record.id;
  }

  /**
   * Writes a finished ride whole — its activity, its samples and its laps —
   * in **one** transaction, and marks the checkpoint it was recorded into as
   * saved in that same transaction (#1326).
   *
   * ## Why one write and not three
   *
   * Written as `putActivity`, then `putStreamSet`, then a `putLap` per lap, a
   * crash between any two left an activity in the library whose checkpoint
   * did not yet say it was saved: on next open the ride was offered for saving
   * again, under a fresh id, and saving it listed the ride twice. And a failed
   * lap left a ride with some of its laps unless a tidy-up delete ran, which
   * could itself fail. Here every part, and the `savedAs` link, commits
   * together or not at all: there is no state in between for a crash to
   * leave behind, and nothing to tidy up.
   *
   * Each part is checked exactly as its own write checks it — the athlete
   * exists, nothing here belongs to another athlete, a lap has its activity
   * behind it — by the same code (`#writeActivity`, `#writeStreamSet`,
   * `#writeLap`), so the two ways to write a ride cannot drift apart.
   *
   * The samples are encoded before the transaction opens, for
   * `putStreamSet`'s reason: compression is asynchronous, and awaiting it
   * inside a Dexie transaction lets the transaction commit underneath.
   *
   * @throws {StoreValidationError} if the streams or a lap name another
   * activity, or a part fails its own write's validation.
   * @throws {StoreReferentialError} if the athlete does not exist, or an id
   * here is already another athlete's.
   */
  async putFinishedRide(ride: NewFinishedRide): Promise<ActivityId> {
    const { activity, streams, laps } = ride;
    if (streams.activityId !== activity.id) {
      throw new StoreValidationError(
        `cannot store ride ${activity.id}: its samples are for activity ${streams.activityId}`,
      );
    }
    if (streams.athleteId !== activity.athleteId) {
      // #1419: named as the athlete it is, not as the same activity id twice.
      throw new StoreValidationError(
        `cannot store ride ${activity.id}: its samples are for another athlete`,
      );
    }
    const stray = laps.find((lap) => lap.activityId !== activity.id);
    if (stray !== undefined) {
      throw new StoreValidationError(
        `cannot store ride ${activity.id}: lap ${stray.id} is for activity ${stray.activityId}`,
      );
    }
    const row = activityRowOf(activity);
    const { summary, blobs } = await this.#encodeStreamSet(streams);
    await this.#db.transaction(
      'rw',
      [
        this.#athletes,
        this.#activities,
        this.#streamSets,
        this.#streamBlobs,
        this.#laps,
        this.#recordingSessions,
      ],
      async () => {
        await this.#writeActivity(activity, row);
        await this.#writeStreamSet(streams, summary, blobs);
        for (const lap of laps) {
          await this.#writeLap(lap);
        }
        if (ride.recordingSession !== undefined) {
          // Scoped, as every read here is: a session id of another athlete's
          // is a checkpoint this athlete does not have, and is left alone.
          const session = await this.#recordingSessions
            .where(INDEX.recordingSessionByAthleteAndId)
            .equals([activity.athleteId, ride.recordingSession])
            .first();
          if (session !== undefined) {
            await this.#recordingSessions.put({ ...session, savedAs: activity.id });
          }
        }
      },
    );
    return activity.id;
  }

  /** `putActivity`'s write, inside a transaction the caller holds. */
  async #writeActivity(record: NewActivity, row: PersistedActivity): Promise<void> {
    await this.#requireAthlete(record.athleteId);
    // Inside the transaction, like the athlete check and for the same reason:
    // read-then-write outside one lets a concurrent write land in between.
    this.#requireNotOwnedByAnother(
      await this.#activities.get(record.id),
      record.athleteId,
      `activity ${record.id}`,
    );
    await this.#activities.put(row);
  }

  /** The athlete-scoped point lookup. There is deliberately no unscoped one. */
  async getActivity(owner: AthleteId, id: ActivityId): Promise<ActivityRecord | undefined> {
    const row = await this.#activities
      .where(INDEX.activityByAthleteAndId)
      .equals([owner, id])
      .first();
    return row === undefined ? undefined : fromPersistedActivity(row);
  }

  /**
   * The list read #62 renders from: **summaries only**, never stream data.
   *
   * Goes through `[athleteId+startedAt]` or `[athleteId+distance]` — an index
   * range scoped to the athlete, not `toArray()` followed by a filter.
   * `activity-store.index-path.test.ts` asserts that mechanically, by spying on
   * `IDBIndex` and `IDBObjectStore`, because IndexedDB has no `EXPLAIN` and a
   * declared index that nothing routes through is decoration.
   *
   * Ties are broken deterministically: IndexedDB orders index entries with
   * equal keys by primary key, so two activities with the same start time come
   * back in a stable order (#62 asks for exactly that).
   */
  async listActivitySummaries(
    owner: AthleteId,
    options: ListActivitiesOptions = {},
  ): Promise<ActivitySummary[]> {
    return (await this.#activityRows(owner, options)).map((row) =>
      summaryOf(fromPersistedActivity(row)),
    );
  }

  /**
   * {@link listActivitySummaries}, with a row that this build cannot read in its
   * place and not thrown (#5208). In its place, because a page and the cursor
   * after it count rows: one left out would end a page early.
   */
  async listActivityEntries(
    owner: AthleteId,
    options: ListActivitiesOptions = {},
  ): Promise<ActivityListEntry[]> {
    return (await this.#activityRows(owner, options)).map((row) => {
      const [summary] = decodeEach(
        [row],
        (each) => summaryOf(fromPersistedActivity(each)),
        () => undefined,
      );
      const name: unknown = row.name;
      return {
        id: row.id as ActivityId,
        startedAt: row.startedAt as UnixSeconds,
        name: typeof name === 'string' ? name : '',
        summary,
      };
    });
  }

  /**
   * The rides of this athlete's that {@link ActivityStore.listActivityEntries}
   * cannot list, because their date is damaged (#5257). None can be read.
   */
  async listUndatedActivities(
    owner: AthleteId,
  ): Promise<readonly Pick<ActivityListEntry, 'id' | 'name'>[]> {
    const [all, dated] = [INDEX.activityByAthlete, INDEX.activityByAthleteAndStartedAt];
    const ids = await this.#undated(this.#activities, all, dated, owner);
    return (await this.#activities.bulkGet(ids)).flatMap((row) => {
      const name: unknown = row?.name;
      return row === undefined
        ? []
        : [{ id: row.id as ActivityId, name: typeof name === 'string' ? name : '' }];
    });
  }

  /** The rows that the two lists above decode, for this athlete only. */
  async #activityRows(
    owner: AthleteId,
    options: ListActivitiesOptions,
  ): Promise<PersistedActivity[]> {
    const {
      orderBy = 'startedAt',
      direction = 'descending',
      offset = 0,
      limit,
      startedAfter,
      afterActivityId,
    } = options;
    const index = ORDER_INDEX.get(orderBy);
    if (index === undefined) {
      throw new StoreValidationError(
        `orderBy must be one of ${[...ORDER_INDEX.keys()].join(', ')}, received ${String(orderBy)}`,
      );
    }
    if (offset < 0 || !Number.isInteger(offset)) {
      throw new StoreValidationError(`offset must be a non-negative integer, received ${offset}`);
    }
    if (limit !== undefined && (limit < 0 || !Number.isInteger(limit))) {
      throw new StoreValidationError(`limit must be a non-negative integer, received ${limit}`);
    }

    if (startedAfter !== undefined && orderBy !== 'startedAt') {
      throw new StoreValidationError(
        `startedAfter is a bound on the startedAt index and cannot be combined with orderBy ${orderBy}`,
      );
    }
    if (afterActivityId !== undefined && startedAfter === undefined) {
      throw new StoreValidationError(
        'afterActivityId breaks a tie at startedAfter and cannot be given without it',
      );
    }
    if (afterActivityId !== undefined && direction !== 'ascending') {
      throw new StoreValidationError(
        `afterActivityId is only meaningful reading forwards, received direction ${direction}`,
      );
    }

    // The lower bound is *strictly* after the instant on its own: a resumed
    // sweep must not re-read the activity it stopped on as though it were the
    // next one, or a library whose last page is one ride never ends.
    //
    // ⚠️ With a tie-break it becomes INCLUSIVE and the filter below does the
    // excluding instead, one id at a time — because "strictly after this
    // instant" cannot express "and the rest of the rides that started in the
    // same second". #293: without it, a page boundary falling between two such
    // rides left the second never swept, on this press or any later one.
    const lower = startedAfter === undefined ? Dexie.minKey : startedAfter;
    const includeLower = startedAfter === undefined || afterActivityId !== undefined;
    let collection = this.#activities
      .where(index)
      .between([owner, lower], [owner, Dexie.maxKey], includeLower, true);
    if (afterActivityId !== undefined) {
      // ⚠️ Dexie applies a `filter` during the cursor walk and counts `limit`
      // against what survives it — **whatever order the two are chained in**,
      // because both go into the collection's context rather than wrapping
      // each other. `segment-effort-store.test.ts` asserts the composed
      // behaviour rather than the line order, since moving this below `limit`
      // changes nothing; the fix is worth nothing if a page of one is spent on
      // a ride already covered.
      collection = collection.filter(
        (row) => row.startedAt !== startedAfter || row.id > afterActivityId,
      );
    }
    if (direction === 'descending') {
      collection = collection.reverse();
    }
    if (offset > 0) {
      collection = collection.offset(offset);
    }
    if (limit !== undefined) {
      collection = collection.limit(limit);
    }
    return collection.toArray();
  }

  /**
   * Finds this athlete's activity carrying a given original-file hash — the
   * lookup #37 deduplicates on.
   *
   * Athlete-scoped like everything else: two athletes on one device who
   * imported the same group ride each own their own copy, and neither read
   * returns the other's.
   */
  async findActivityByOriginalFileHash(
    owner: AthleteId,
    sha256: string,
  ): Promise<ActivityRecord | undefined> {
    const row = await this.#activities
      .where(INDEX.activityByAthleteAndFileHash)
      .equals([owner, sha256])
      .first();
    return row === undefined ? undefined : fromPersistedActivity(row);
  }

  /**
   * This athlete's completed rides on one saved route, newest first — #93's
   * ghost candidates.
   *
   * ⚠️ **The `owner` parameter is the whole point of this method, not
   * boilerplate.** The query it replaces — "rides on route R" — is one index
   * component shorter, returns every athlete's rides, and passes every test in
   * a suite with one athlete in it. #93's fifth acceptance criterion names that
   * failure specifically, and `activity-store.ghost-scope.test.ts` is the test
   * that would catch it: it seeds a second athlete's ride on the *same* route
   * and asserts it is absent. Deleting `owner` from the `.equals([...])` below
   * turns that test red and nothing else.
   *
   * Ordered by `startedAt` descending by walking the index in reverse rather
   * than sorting in memory, because "the previous attempt" is almost always the
   * first row and a rider with a hundred laps of a loop should not pay for the
   * other ninety-nine. `limit` bounds it regardless.
   *
   * A route id that no longer resolves — the route was deleted — is not an
   * error here: it simply matches no rows. `records.ts` §`routeId` records why
   * nothing cascades.
   */
  async listRouteAttempts(
    owner: AthleteId,
    route: RouteId,
    limit: number = ROUTE_ATTEMPT_LIMIT,
  ): Promise<readonly ActivityRecord[]> {
    if (!Number.isInteger(limit) || limit < 1) {
      throw new StoreValidationError(`limit must be a positive integer, received ${limit}`);
    }
    const rows = await this.#activities
      .where(INDEX.activityByAthleteAndRoute)
      .equals([owner, route])
      .reverse()
      .limit(limit)
      .toArray();
    return rows.map(fromPersistedActivity);
  }

  /**
   * Other riders' rides on one route that **their riders agreed may be
   * raced**, newest first — the cross-rider ghost candidates of ADR 0039 D-2
   * (#793).
   *
   * Two conditions, and a test for each:
   *
   * 1. **The consent flag is required** (ADR 0021 D-5.1). A ride shared with
   *    the world but not marked `mayBeRaced` is not returned: sharing a ride
   *    is not consent to being raced. `activity-store.race-consent.test.ts`
   *    runs the same assertion against `consentIgnoredStoreFactory`, which
   *    answers this read without the flag, and requires it to go red.
   * 2. **The requester's own rides are excluded.** Their own attempts are
   *    `listRouteAttempts`' — #93's own ghost — and this read is the other
   *    set; one list holding both would blur which consent a ghost stands on.
   *
   * ⚠️ **Nothing in this build calls it.** It is the privacy half ADR 0021
   * D-5.3 required to exist and be proved to fail BEFORE the patent half was
   * relaxed. #331 relaxed it without calling this: every athlete on a device
   * is that device's rider, so another rider's ghost is read from the
   * instance instead (ADR 0039 D-2.5, `apps/instance` §`listRaceableOnRoute`),
   * which applies the same two conditions and the route. And it does not
   * decide whether a ride is OFFERED: a ride whose rider's privacy-zone trim touches the raced route is refused as well
   * (ADR 0021 D-5.2), which needs that rider's zones and is not this read's.
   *
   * ⚠️ **It is not scoped to one athlete, on purpose**, and the first
   * parameter is an object rather than `owner` so the scoping enumeration does
   * not mistake it for an owner-scoped read. It walks the athletes on this
   * device and asks each one's `[athleteId+routeId]` index, so it needs no
   * index that answers "rides on this route" without an athlete —
   * `schema.ts` §`STORES_V15` says why there must never be one.
   */
  async listRaceableAttempts(
    query: { readonly route: RouteId; readonly requester: AthleteId },
    limit: number = ROUTE_ATTEMPT_LIMIT,
  ): Promise<readonly ActivityRecord[]> {
    if (!Number.isInteger(limit) || limit < 1) {
      throw new StoreValidationError(`limit must be a positive integer, received ${limit}`);
    }
    const { route, requester } = query;
    return this.#db.transaction('r', [this.#athletes, this.#activities], async () => {
      const athletes = await this.#athletes.toCollection().primaryKeys();
      const rows: PersistedActivity[] = [];
      for (const athlete of athletes) {
        if (athlete === requester) continue;
        rows.push(
          ...(await this.#activities
            .where(INDEX.activityByAthleteAndRoute)
            .equals([athlete, route])
            .filter((row) => row.mayBeRaced === true)
            .toArray()),
        );
      }
      return rows
        .map(fromPersistedActivity)
        .sort((a, b) => b.startedAt - a.startedAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
        .slice(0, limit);
    });
  }

  /**
   * Sets or revokes one of this athlete's rides' **"may be raced"** consent
   * (#793, ADR 0021 D-5.1): the narrow write behind the ride detail view's
   * control. Answers `false`, and writes nothing, when the athlete holds no
   * such ride — another athlete's ride is not theirs to consent for.
   */
  async setActivityMayBeRaced(
    owner: AthleteId,
    activity: ActivityId,
    mayBeRaced: boolean,
  ): Promise<boolean> {
    if (typeof mayBeRaced !== 'boolean') {
      throw new StoreValidationError('mayBeRaced must be true or false');
    }
    return this.#db.transaction('rw', [this.#activities], async () => {
      const row = await this.#activities.get(activity);
      if (row === undefined || row.athleteId !== owner) {
        return false;
      }
      await this.#activities.put(
        toPersistedActivity({ ...fromPersistedActivity(row), mayBeRaced }),
      );
      return true;
    });
  }

  /**
   * Sets one of this athlete's rides' **visibility** (ADR 0004 decision A,
   * #68): the narrow write behind sharing a ride's efforts on an instance's
   * leaderboard, which makes the ride `public` there and here alike, and
   * withdrawing them, which makes it `private` again. Answers `false`, and
   * writes nothing, when the athlete holds no such ride.
   *
   * @throws {StoreValidationError} for a value outside the three.
   */
  async setActivityVisibility(
    owner: AthleteId,
    activity: ActivityId,
    visibility: Visibility,
  ): Promise<boolean> {
    const checked = parseVisibility(visibility);
    return this.#db.transaction('rw', [this.#activities], async () => {
      const row = await this.#activities.get(activity);
      if (row === undefined || row.athleteId !== owner) {
        return false;
      }
      await this.#activities.put(
        toPersistedActivity({ ...fromPersistedActivity(row), visibility: checked }),
      );
      return true;
    });
  }

  /**
   * Deletes one of this athlete's activities and its laps, **for good**.
   *
   * Scoped: passing another athlete's activity id deletes nothing and returns
   * `false`, rather than deleting it.
   *
   * ⚠️ Not what a rider's *Delete* does since #1431: that is
   * {@link ActivityStore.moveActivityToRecentlyDeleted}, which can be undone.
   * This is for a ride replaced by a re-import, and for the store's own tests.
   */
  async deleteActivity(owner: AthleteId, id: ActivityId): Promise<boolean> {
    return this.#db.transaction('rw', this.#rideTables(), async () => {
      const existing = await this.#activities
        .where(INDEX.activityByAthleteAndId)
        .equals([owner, id])
        .first();
      if (existing === undefined) {
        return false;
      }
      await this.#deleteRideParts(owner, id);
      return true;
    });
  }

  // --- Recently deleted (#1431) ---------------------------------------------

  /**
   * Moves one of this athlete's rides to Recently deleted — what a rider's
   * *Delete* does (#1431). It can be brought back for
   * {@link RECENTLY_DELETED_SECONDS} with
   * {@link ActivityStore.restoreRecentlyDeleted}.
   *
   * One transaction: the activity row, its signed record, its efforts and its
   * note leave their stores and land in one Recently deleted row together, so
   * no reader can see the ride half gone. `PersistedRecentlyDeleted` says why
   * those four and not the laps and streams.
   *
   * Scoped: another athlete's ride is not moved, and the answer is `false`.
   */
  async moveActivityToRecentlyDeleted(
    owner: AthleteId,
    id: ActivityId,
    deletedAt: UnixSeconds,
  ): Promise<boolean> {
    if (!Number.isFinite(deletedAt)) {
      throw new StoreValidationError('recentlyDeleted.deletedAt: must be an instant');
    }
    return this.#db.transaction(
      'rw',
      [
        this.#activities,
        this.#activityRecords,
        this.#segmentEfforts,
        this.#riderTexts,
        this.#recentlyDeleted,
      ],
      async () => {
        const activity = await this.#activities
          .where(INDEX.activityByAthleteAndId)
          .equals([owner, id])
          .first();
        if (activity === undefined) {
          return false;
        }
        const record = await this.#activityRecords
          .where(INDEX.activityRecordByAthleteAndActivity)
          .equals([owner, id])
          .first();
        const efforts = await this.#segmentEfforts
          .where(INDEX.effortByAthleteAndActivity)
          .equals([owner, id])
          .toArray();
        const note = await this.#riderTexts.get([owner, 'note', id]);
        await this.#recentlyDeleted.put({
          activityId: id,
          athleteId: owner,
          deletedAt,
          activity,
          record,
          efforts,
          note,
        });
        await this.#activityRecords.delete(id);
        await this.#segmentEfforts
          .where(INDEX.effortByAthleteAndActivity)
          .equals([owner, id])
          .delete();
        await this.#riderTexts.delete([owner, 'note', id]);
        await this.#activities.delete(id);
        return true;
      },
    );
  }

  /**
   * This athlete's Recently deleted, the most recently deleted first. A ride
   * whose thirty days ran out at `now` is not listed, whether or not
   * {@link ActivityStore.purgeRecentlyDeleted} has removed it yet — so a
   * device that was off when a ride's time ran out never shows it again.
   *
   * @throws {StoreDecodeError} if a row on disk is not a deleted ride.
   */
  async listRecentlyDeleted(owner: AthleteId, now: UnixSeconds): Promise<RecentlyDeletedRide[]> {
    const rows = await this.#recentlyDeleted
      .where(INDEX.recentlyDeletedByAthleteAndDeletedAt)
      .between([owner, now - RECENTLY_DELETED_SECONDS], [owner, Dexie.maxKey], false, true)
      .reverse()
      .toArray();
    return rows.map(recentlyDeletedRideOf);
  }

  /**
   * Brings a ride back from Recently deleted, whole: the activity row, its
   * signed record, its efforts and its note return in one transaction, and
   * its laps and streams, which never moved, are its own again.
   *
   * ⚠️ **A ride whose thirty days ran out is `missing`**, though its row may
   * still be on disk until the next purge: the list stopped showing it, so it
   * cannot be brought back from a stale screen either.
   */
  async restoreRecentlyDeleted(
    owner: AthleteId,
    id: ActivityId,
    now: UnixSeconds,
  ): Promise<RestoreOutcome> {
    return this.#db.transaction(
      'rw',
      [
        this.#activities,
        this.#activityRecords,
        this.#segmentEfforts,
        this.#riderTexts,
        this.#recentlyDeleted,
      ],
      async () => {
        const held = await this.#recentlyDeleted.get(id);
        if (
          held === undefined ||
          held.athleteId !== owner ||
          held.deletedAt <= now - RECENTLY_DELETED_SECONDS
        ) {
          return 'missing';
        }
        const ride = recentlyDeletedRideOf(held);
        if ((await this.#activities.get(id)) !== undefined) {
          return 'already-there';
        }
        const hash = held.activity.originalFileSha256;
        if (
          typeof hash === 'string' &&
          (await this.#activities
            .where(INDEX.activityByAthleteAndFileHash)
            .equals([owner, hash])
            .first()) !== undefined
        ) {
          return 'already-there';
        }
        await this.#activities.put(held.activity);
        if (held.record !== undefined) {
          await this.#activityRecords.put(held.record);
        }
        if (held.efforts.length > 0) {
          await this.#segmentEfforts.bulkPut(held.efforts);
        }
        if (held.note !== undefined) {
          await this.#riderTexts.put(held.note);
        }
        await this.#recentlyDeleted.delete(ride.id);
        return 'restored';
      },
    );
  }

  /**
   * Removes one ride from Recently deleted for good, with everything of it
   * that is still on the device. `false` when this athlete has no such ride.
   */
  async deleteRecentlyDeletedForGood(owner: AthleteId, id: ActivityId): Promise<boolean> {
    return this.#db.transaction('rw', this.#rideTables(), async () => {
      const held = await this.#recentlyDeleted.get(id);
      if (held === undefined || held.athleteId !== owner) {
        return false;
      }
      await this.#deleteRideParts(owner, id);
      return true;
    });
  }

  /** Empties this athlete's Recently deleted, for good. @returns how many rides. */
  async emptyRecentlyDeleted(owner: AthleteId): Promise<number> {
    return this.#db.transaction('rw', this.#rideTables(), async () => {
      const ids = await this.#recentlyDeleted
        .where(INDEX.recentlyDeletedByAthlete)
        .equals(owner)
        .primaryKeys();
      for (const id of ids) {
        await this.#deleteRideParts(owner, id as ActivityId);
      }
      return ids.length;
    });
  }

  /**
   * Removes for good every ride of this athlete's whose thirty days have run
   * out at `now`. The client runs it once each time the app opens and again
   * whenever Recently deleted is shown — there is no clock in the store and
   * nothing runs while the app is closed, which is why
   * {@link ActivityStore.listRecentlyDeleted} also hides an expired ride on
   * its own.
   *
   * @returns how many rides were removed.
   */
  async purgeRecentlyDeleted(owner: AthleteId, now: UnixSeconds): Promise<number> {
    return this.#db.transaction('rw', this.#rideTables(), async () => {
      const ids = await this.#recentlyDeleted
        .where(INDEX.recentlyDeletedByAthleteAndDeletedAt)
        .between([owner, Dexie.minKey], [owner, now - RECENTLY_DELETED_SECONDS], true, true)
        .primaryKeys();
      for (const id of ids) {
        await this.#deleteRideParts(owner, id as ActivityId);
      }
      return ids.length;
    });
  }

  /** Every store one ride has a part in — {@link ActivityStore.#deleteRideParts}'s transaction. */
  #rideTables(): Table[] {
    return [
      this.#activities,
      this.#laps,
      this.#streamSets,
      this.#streamBlobs,
      this.#activityRecords,
      this.#segmentEfforts,
      this.#sideCameraReports,
      this.#rideWriteUps,
      this.#riderTexts,
      this.#recentlyDeleted,
      this.#cameraFrames,
    ];
  }

  /**
   * Deletes every part of one ride, wherever it is — a live activity or one in
   * Recently deleted. The caller has already checked whose the ride is, inside
   * the same transaction.
   */
  async #deleteRideParts(owner: AthleteId, id: ActivityId): Promise<void> {
    await this.#laps.where(INDEX.lapByActivity).equals(id).delete();
    // The signed record goes with the ride it vouches for. Left behind it
    // would be a row no scoped read can reach — every read of it is scoped
    // to an activity that no longer exists — and it carries the ride's
    // distance, duration and start time, which is a summary of a deleted
    // activity sitting on the device after the athlete deleted it.
    await this.#activityRecords.delete(id);
    // The streams go with the activity, for the reason the laps do: every
    // read of them is scoped to an activity that no longer exists, so
    // leaving them behind holds a GPS trace on the device that nothing can
    // reach and nothing can remove. On a per-second stream set that is also
    // the largest thing this store ever orphans.
    await this.#streamBlobs.where(INDEX.streamBlobByActivity).equals(id).delete();
    await this.#streamSets.delete(id);
    // The efforts go with the ride they were found in. An effort is two
    // indices' worth of information *about* an activity, so one whose
    // activity is gone can no longer be explained, re-derived or shown a
    // trace for — and it would still be ranking on a board.
    //
    // ⚠️ This is deliberately unlike #64's segments, which survive their
    // source activity by design (`records.ts` says why). A segment is a
    // copy that stands alone; an effort is a claim about a specific ride.
    await this.#segmentEfforts.where(INDEX.effortByActivity).equals(id).delete();
    // #388. The side camera's report is about this ride and nothing else,
    // and it was read off pictures of the rider: left behind it would be
    // sentences about somebody's body under a ride that no longer exists.
    await this.#sideCameraReports.delete(id);
    // #800. The write-up is about this ride and nothing else, for the
    // report's reason.
    await this.#rideWriteUps.delete(id);
    // #836. The rider's note on this ride is about this ride and nothing
    // else; left behind it would be words under a ride that is gone.
    await this.#riderTexts.delete([owner, 'note', id]);
    // #1063. A side-camera snapshot is kept WITH its ride (ADR 0044 D-3), so
    // it goes with it, in this transaction — which is the first time ADR 0029
    // D-2's "deleting the activity deletes its frames" is true. ⚠️ Here and not
    // in `moveActivityToRecentlyDeleted`: like the report and the streams, a
    // snapshot stays while its ride is in Recently deleted, so a ride brought
    // back is brought back whole, and goes when the ride leaves it (#1431).
    await this.#cameraFrames
      .where(INDEX.cameraFrameByAthleteAndActivity)
      .equals([owner, id])
      .delete();
    // #1431. The ride's Recently deleted row, with the record, efforts and
    // note it holds, when that is where the ride was.
    await this.#recentlyDeleted.delete(id);
    await this.#activities.delete(id);
  }

  // --- Laps -----------------------------------------------------------------

  /**
   * Inserts or replaces a lap.
   *
   * The lap's `athleteId` is **copied from the owning activity**, not taken
   * from the caller — `NewLap` has no such field. A caller who could supply it
   * could file a lap under one athlete and point it at another's activity, and
   * every athlete-scoped lap read would then be wrong in the direction that
   * discloses.
   *
   * @throws {StoreReferentialError} if `record.activityId` names no activity.
   */
  async putLap(record: NewLap): Promise<LapId> {
    return this.#db.transaction('rw', [this.#activities, this.#laps], async () => {
      await this.#writeLap(record);
      return record.id;
    });
  }

  /** `putLap`'s write, inside a transaction the caller holds. */
  async #writeLap(record: NewLap): Promise<void> {
    const parent = await this.#activities.get(record.activityId);
    if (parent === undefined) {
      throw new StoreReferentialError(
        `cannot store lap ${record.id}: no activity ${record.activityId} exists`,
      );
    }
    this.#requireNotOwnedByAnother(
      await this.#laps.get(record.id),
      parent.athleteId as AthleteId,
      `lap ${record.id}`,
    );
    const lap: LapRecord = { ...record, athleteId: parent.athleteId as AthleteId };
    await this.#laps.put(toPersistedLap(lap));
  }

  /** This athlete's laps for this activity, in `ordinal` order. */
  async listLaps(owner: AthleteId, activity: ActivityId): Promise<LapRecord[]> {
    const rows = await this.#laps
      .where(INDEX.lapByAthleteAndActivityAndOrdinal)
      .between([owner, activity, Dexie.minKey], [owner, activity, Dexie.maxKey], true, true)
      .toArray();
    return rows.map(fromPersistedLap);
  }

  // --- Privacy zones --------------------------------------------------------

  /**
   * Stores a local-only privacy zone (ADR 0004 decision B).
   *
   * @throws {StoreReferentialError} if `record.athleteId` names no athlete.
   */
  async putPrivacyZone(record: PrivacyZoneRecord): Promise<PrivacyZoneId> {
    await this.#db.transaction('rw', [this.#athletes, this.#privacyZones], async () => {
      await this.#requireAthlete(record.athleteId);
      this.#requireNotOwnedByAnother(
        await this.#privacyZones.get(record.id),
        record.athleteId,
        `privacy zone ${record.id}`,
      );
      await this.#privacyZones.put(toPersistedPrivacyZone(record));
    });
    return record.id;
  }

  /** This athlete's zones. Never another athlete's, and never exported. */
  async listPrivacyZones(
    owner: AthleteId,
    onUnreadable?: OnUnreadable,
  ): Promise<PrivacyZoneRecord[]> {
    const rows = await this.#privacyZones.where(INDEX.privacyZoneByAthlete).equals(owner).toArray();
    return decodeEach(rows, fromPersistedPrivacyZone, onUnreadable);
  }

  // --- Segments (#64) -------------------------------------------------------

  /**
   * Inserts or replaces a segment.
   *
   * **Refuses a segment whose creating athlete does not exist**, and refuses to
   * overwrite one that belongs to somebody else — both inside the same
   * transaction as the write, for the reason `putActivity` states: a check
   * outside the transaction lets a concurrent `deleteAthlete` produce exactly
   * the orphan it exists to prevent.
   *
   * ⚠️ **The overwrite guard is not decoration.** A segment id that arrives
   * from outside — a shared segment in Phase 4 (#7), an imported one — reaching
   * a `put` with no guard would let one athlete replace another's segment, and
   * every athlete-scoped read afterwards would return the replacement while
   * still reporting the original owner.
   *
   * @throws {StoreReferentialError} if `record.createdBy` names no athlete, or
   * if a segment with this id already exists under a different athlete.
   */
  async putSegment(record: SegmentRecord): Promise<SegmentId> {
    await this.#db.transaction('rw', [this.#athletes, this.#segments], async () => {
      await this.#requireAthlete(record.createdBy);
      const existing = await this.#segments.get(record.id);
      if (existing !== undefined && existing.createdBy !== record.createdBy) {
        throw new StoreReferentialError(
          `cannot overwrite segment ${record.id}: it belongs to a different athlete`,
        );
      }
      await this.#segments.put(toPersistedSegment(record));
    });
    return record.id;
  }

  /**
   * One of this athlete's segments.
   *
   * Both arguments, always. There is no `getSegment(id)` and there is no index
   * that would answer one — see `schema.ts`, and CLAUDE.md section 6 for what a
   * lookup on an entity id alone costs.
   */
  async getSegment(owner: AthleteId, id: SegmentId): Promise<SegmentRecord | undefined> {
    const row = await this.#segments.where(INDEX.segmentByCreatorAndId).equals([owner, id]).first();
    return row === undefined ? undefined : fromPersistedSegment(row);
  }

  /**
   * This athlete's segments, **newest first**.
   *
   * Newest first because the caller that matters is #64's duplicate detection,
   * which compares a candidate against what the athlete already has, and a
   * rider's recent segments are the ones a new one is most likely to duplicate.
   *
   * ⚠️ **Bounded by `limit`, and the bound is the caller's** — an athlete with
   * a decade of segments would otherwise decode every one of them, geometry
   * included, to check one candidate. `apps/web` states its own budget in one
   * named constant rather than leaving it implicit here.
   */
  async listSegments(
    owner: AthleteId,
    limit?: number,
    onUnreadable?: OnUnreadable,
  ): Promise<SegmentRecord[]> {
    let query = this.#segments
      .where(INDEX.segmentByCreatorAndCreatedAt)
      .between([owner, Dexie.minKey], [owner, Dexie.maxKey], true, true)
      .reverse();
    if (limit !== undefined) {
      query = query.limit(limit);
    }
    const rows = await query.toArray();
    if (onUnreadable !== undefined) {
      const dated = INDEX.segmentByCreatorAndCreatedAt;
      for (const id of await this.#undated(this.#segments, INDEX.segmentByCreator, dated, owner))
        onUnreadable(id);
    }
    return decodeEach(rows, fromPersistedSegment, onUnreadable);
  }

  /**
   * Deletes one of this athlete's segments.
   *
   * @returns whether a segment was removed. `false` for one that does not exist
   * **and** for one that belongs to somebody else, which are deliberately
   * indistinguishable: reporting them differently would answer "does athlete B
   * have a segment with this id" to athlete A.
   */
  async deleteSegment(owner: AthleteId, id: SegmentId): Promise<boolean> {
    return this.#db.transaction('rw', [this.#segments], async () => {
      const existing = await this.#segments
        .where(INDEX.segmentByCreatorAndId)
        .equals([owner, id])
        .first();
      if (existing === undefined) {
        return false;
      }
      await this.#segments.delete(id);
      return true;
    });
  }

  // --- Routes (#89) ---------------------------------------------------------

  /**
   * Inserts or replaces a saved route.
   *
   * **Refuses a route whose athlete does not exist**, and refuses to overwrite
   * one belonging to somebody else — both inside the same transaction as the
   * write, for `putActivity`'s reason: checked outside it, a concurrent
   * `deleteAthlete` between the check and the write produces exactly the orphan
   * the check exists to prevent.
   *
   * @throws {StoreReferentialError} if `record.createdBy` names no athlete, or
   * if a route with this id already belongs to a different athlete.
   */
  async putRoute(record: RouteRecord): Promise<RouteId> {
    await this.#db.transaction('rw', [this.#athletes, this.#routes], async () => {
      await this.#requireAthlete(record.createdBy);
      const existing = await this.#routes.get(record.id);
      if (existing !== undefined && existing.createdBy !== record.createdBy) {
        throw new StoreReferentialError(
          `cannot overwrite route ${record.id}: it belongs to a different athlete`,
        );
      }
      await this.#routes.put(toPersistedRoute(record));
    });
    return record.id;
  }

  /**
   * One of this athlete's routes.
   *
   * Both arguments, always. There is no `getRoute(id)` and there is no index
   * that would answer one — see `schema.ts`, and CLAUDE.md section 6 for what a
   * lookup on an entity id alone costs.
   */
  async getRoute(owner: AthleteId, id: RouteId): Promise<RouteRecord | undefined> {
    const row = await this.#routes.where(INDEX.routeByOwnerAndId).equals([owner, id]).first();
    return row === undefined ? undefined : fromPersistedRoute(row);
  }

  /**
   * This athlete's routes, **newest first**.
   *
   * ⚠️ **Bounded by `limit`, and the bound is the caller's**, for
   * `listSegments`' reason and more sharply: a route row carries its whole
   * profile — four numbers per ten metres — so a rider with fifty saved routes
   * decodes several megabytes to render a list of names. A caller that only
   * wants the names states its own budget in one named constant rather than
   * leaving it implicit here.
   */
  async listRoutes(
    owner: AthleteId,
    limit?: number,
    onUnreadable?: OnUnreadable,
  ): Promise<RouteRecord[]> {
    let query = this.#routes
      .where(INDEX.routeByOwnerAndCreatedAt)
      .between([owner, Dexie.minKey], [owner, Dexie.maxKey], true, true)
      .reverse();
    if (limit !== undefined) {
      query = query.limit(limit);
    }
    const rows = await query.toArray();
    if (onUnreadable !== undefined) {
      const dated = INDEX.routeByOwnerAndCreatedAt;
      for (const id of await this.#undated(this.#routes, INDEX.routeByOwner, dated, owner))
        onUnreadable(id);
    }
    return decodeEach(rows, fromPersistedRoute, onUnreadable);
  }

  /**
   * Deletes one of this athlete's routes, **and its world corridor in the same
   * transaction** (#1545, ADR 0054 D-3.4): the corridor is the map around this
   * route and nothing else, so a route that is gone takes it, and no read
   * between the two deletes can find one without the other.
   *
   * @returns whether a route was removed. `false` for one that does not exist
   * **and** for one that belongs to somebody else, which are deliberately
   * indistinguishable: reporting them differently would answer "does athlete B
   * have a route with this id" to athlete A.
   */
  async deleteRoute(owner: AthleteId, id: RouteId): Promise<boolean> {
    return this.#db.transaction('rw', [this.#routes, this.#worldCorridors], async () => {
      const existing = await this.#routes
        .where(INDEX.routeByOwnerAndId)
        .equals([owner, id])
        .first();
      if (existing === undefined) {
        return false;
      }
      await this.#routes.delete(id);
      await this.#worldCorridors.delete([owner, id]);
      return true;
    });
  }

  /**
   * Keeps `lap` as this athlete's best lap of one of their loops, if it is
   * faster than the one kept — #2319, ADR 0060's amendment of 2026-11-26. A
   * lap time and nothing else: no place and no bot (D-12.2). It is a field of
   * the route (`records.ts` §`RouteRecord.bestLap`), so it is exported, erased
   * and never synced with the route.
   *
   * Read and written in one transaction, so two laps recorded at once keep the
   * faster. `updatedAt` does not move: a lap is no edit of the route, and an
   * editor holding the route open must not be told it changed elsewhere.
   *
   * @returns whether `lap` is now the route's best. `false` for a lap no
   * faster than the one kept, and for a route that does not exist **or**
   * belongs to somebody else, which are deliberately indistinguishable, for
   * {@link deleteRoute}'s reason.
   *
   * @throws {StoreValidationError} for a lap that is not a finite time over
   * nought, or for a route that is not a loop, which has no lap.
   */
  async recordBestLap(owner: AthleteId, id: RouteId, lap: Seconds): Promise<boolean> {
    if (!Number.isFinite(lap) || lap <= 0) {
      throw new StoreValidationError('routes.bestLap: must be a finite time over nought');
    }
    return this.#db.transaction('rw', [this.#routes], async () => {
      const existing = await this.#routes
        .where(INDEX.routeByOwnerAndId)
        .equals([owner, id])
        .first();
      if (existing === undefined) {
        return false;
      }
      if (!existing.loop) {
        throw new StoreValidationError('routes.bestLap: a route that is not a loop has no lap');
      }
      if (existing.bestLap !== undefined && existing.bestLap <= lap) {
        return false;
      }
      await this.#routes.put({ ...existing, bestLap: lap });
      return true;
    });
  }

  // --- Workouts (#14) -------------------------------------------------------

  /**
   * Inserts or replaces a saved workout.
   *
   * **Refuses a workout whose athlete does not exist**, and refuses to
   * overwrite one belonging to somebody else — both inside the same transaction
   * as the write, for `putRoute`'s reason.
   *
   * With a `condition`, only over the row it accepts (#1263).
   *
   * @throws {StoreReferentialError} if `record.createdBy` names no athlete, or
   * if a workout with this id already belongs to a different athlete.
   * @throws {StoreConflictError} if `condition` refuses the row held.
   */
  async putWorkout(
    record: WorkoutRecord,
    condition?: WriteCondition<WorkoutRecord>,
  ): Promise<WorkoutId> {
    await this.#db.transaction('rw', [this.#athletes, this.#workouts], async () => {
      await this.#requireAthlete(record.createdBy);
      const existing = await this.#workouts.get(record.id);
      if (existing !== undefined && existing.createdBy !== record.createdBy) {
        throw new StoreReferentialError(
          `cannot overwrite workout ${record.id}: it belongs to a different athlete`,
        );
      }
      if (
        condition !== undefined &&
        !condition.onlyIf(existing === undefined ? undefined : fromPersistedWorkout(existing))
      ) {
        throw new StoreConflictError(`workout ${record.id} changed since it was read`);
      }
      await this.#workouts.put(toPersistedWorkout(record));
    });
    return record.id;
  }

  /**
   * One of this athlete's workouts.
   *
   * Both arguments, always, for `getRoute`'s reason and CLAUDE.md section 6's.
   */
  async getWorkout(owner: AthleteId, id: WorkoutId): Promise<WorkoutRecord | undefined> {
    const row = await this.#workouts.where(INDEX.workoutByOwnerAndId).equals([owner, id]).first();
    return row === undefined ? undefined : fromPersistedWorkout(row);
  }

  /**
   * This athlete's workouts, **newest first**.
   *
   * ⚠️ Bounded by `limit`, the caller's, as every list in this class is — but
   * the pressure is far lower than `listRoutes`': a workout row is a handful of
   * blocks, not a profile grid. The bound is here for consistency and because
   * "the list is small today" is the assumption every unbounded read started
   * from.
   */
  async listWorkouts(
    owner: AthleteId,
    limit?: number,
    onUnreadable?: OnUnreadable,
  ): Promise<WorkoutRecord[]> {
    let query = this.#workouts
      .where(INDEX.workoutByOwnerAndCreatedAt)
      .between([owner, Dexie.minKey], [owner, Dexie.maxKey], true, true)
      .reverse();
    if (limit !== undefined) {
      query = query.limit(limit);
    }
    const rows = await query.toArray();
    if (onUnreadable !== undefined) {
      const dated = INDEX.workoutByOwnerAndCreatedAt;
      for (const id of await this.#undated(this.#workouts, INDEX.workoutByOwner, dated, owner))
        onUnreadable(id);
    }
    return decodeEach(rows, fromPersistedWorkout, onUnreadable);
  }

  /**
   * Deletes one of this athlete's workouts.
   *
   * @returns whether one was removed. `false` for one that does not exist
   * **and** for one that belongs to somebody else, deliberately
   * indistinguishable — see `deleteRoute`.
   */
  async deleteWorkout(owner: AthleteId, id: WorkoutId): Promise<boolean> {
    return this.#db.transaction('rw', [this.#workouts], async () => {
      const existing = await this.#workouts
        .where(INDEX.workoutByOwnerAndId)
        .equals([owner, id])
        .first();
      if (existing === undefined) {
        return false;
      }
      await this.#workouts.delete(id);
      return true;
    });
  }

  // --- Kept camera frames (#384) --------------------------------------------

  /**
   * Keeps one still picture from a ride —
   * [ADR 0029](../../../docs/adr/0029-camera-imagery-as-a-data-class.md) D-2.
   *
   * ⚠️ **Called only when the rider turned this ride's keep on.** The default
   * is that a frame is destroyed as soon as it has been looked at and never
   * reaches durable storage at all, so an ordinary device has no rows here.
   * `apps/web/src/camera/keep.ts` is the one production caller and is what
   * decides.
   *
   * **Refuses a frame whose athlete does not exist**, inside the same
   * transaction as the write, for `putRoute`'s reason: checked outside it, a
   * concurrent `deleteAthlete` between the check and the write produces exactly
   * the orphan the check exists to prevent — and here the orphan is a
   * photograph nothing can ever delete.
   *
   * @throws {StoreReferentialError} if `record.athleteId` names no athlete, or
   * if a frame with this id already belongs to a different athlete.
   */
  async putCameraFrame(record: CameraFrameRecord): Promise<CameraFrameId> {
    // #1063: a snapshot names its ride and a kept frame names none. Checked
    // before the transaction because it reads nothing but the record.
    const problem = cameraFrameProblem(record);
    if (problem !== undefined) {
      throw new StoreValidationError(problem);
    }
    await this.#db.transaction(
      'rw',
      [this.#athletes, this.#activities, this.#cameraFrames],
      async () => {
        await this.#requireAthlete(record.athleteId);
        if (record.activityId !== null) {
          // ADR 0044 D-3: *"A snapshot can therefore never name a ride the
          // store does not hold"* — and never a ride another athlete holds.
          // Inside the write's transaction, for the athlete check's reason: a
          // `deleteActivity` between a check and the write would leave a
          // picture under a ride that is gone, which nothing would delete.
          const ride = await this.#activities
            .where(INDEX.activityByAthleteAndId)
            .equals([record.athleteId, record.activityId])
            .first();
          if (ride === undefined) {
            throw new StoreReferentialError(
              `cannot store camera frame ${record.id}: this athlete holds no activity ${record.activityId}`,
            );
          }
        }
        const existing = await this.#cameraFrames.get(record.id);
        if (existing !== undefined && existing.athleteId !== record.athleteId) {
          throw new StoreReferentialError(
            `cannot overwrite camera frame ${record.id}: it belongs to a different athlete`,
          );
        }
        await this.#cameraFrames.put(toPersistedCameraFrame(record));
      },
    );
    return record.id;
  }

  /**
   * This athlete's snapshots of one ride, oldest first — #1063,
   * [ADR 0044](../../../docs/adr/0044-side-camera-live-view-and-snapshot.md)
   * D-5 and D-6.
   *
   * ⚠️ **The one read of a picture a screen may make, and only one screen
   * makes it**: the snapshot section of that ride's page, after the rider has
   * opened it (D-6, ADR 0029 D-11 rule 1). It takes the owner first and
   * filters on it through `[athleteId+activityId]`, so there is no way to ask
   * for a ride's snapshots without saying whose ride it is.
   * `activity-store.scoping.test.ts` probes it with three athletes.
   *
   * There is still no read by snapshot id (D-5).
   */
  async listRideSnapshots(owner: AthleteId, activity: ActivityId): Promise<CameraFrameRecord[]> {
    const rows = await this.#cameraFrames
      .where(INDEX.cameraFrameByAthleteAndActivity)
      .equals([owner, activity])
      .toArray();
    return rows
      .map(fromPersistedCameraFrame)
      .filter((frame) => frame.source === 'snapshot')
      .sort((a, b) => a.capturedAt - b.capturedAt || a.id.localeCompare(b.id));
  }

  /**
   * How many snapshots this athlete kept of one ride — #1063.
   *
   * What the closed snapshot section says in words without reading a picture:
   * a count through the index, so no JPEG is decoded to produce a number (ADR
   * 0044 D-6: *"says how many snapshots there are in words, and does not mount
   * a picture"*).
   */
  async countRideSnapshots(owner: AthleteId, activity: ActivityId): Promise<number> {
    return this.#cameraFrames
      .where(INDEX.cameraFrameByAthleteAndActivity)
      .equals([owner, activity])
      .count();
  }

  /**
   * How many side-camera snapshots this athlete holds across every ride —
   * #1063's review.
   *
   * What the Camera screen names before *"Delete every picture on this
   * device"* takes them with everything else: a count through
   * `[athleteId+activityId]`, which holds snapshots only — a kept frame's ride
   * is `null`, and a key with `null` in it is in no index — so no JPEG is
   * decoded to produce a number (ADR 0029 D-8, D-11).
   */
  async countSnapshots(owner: AthleteId): Promise<number> {
    return this.#cameraFrames
      .where(INDEX.cameraFrameByAthleteAndActivity)
      .between([owner, Dexie.minKey], [owner, Dexie.maxKey], true, true)
      .count();
  }

  /**
   * Deletes ONE snapshot — #1063, ADR 0044 D-3: *"The rider can also delete
   * one snapshot, through an owner-scoped delete."*
   *
   * Scoped by the owner AND the ride: the row is found through
   * `[athleteId+activityId]` and only then matched on its id, so an id alone —
   * another athlete's, or another ride's — deletes nothing.
   * `testing/fakes.ts` §`survivingSnapshotStoreFactory` is the store that
   * reports the delete and keeps the picture.
   *
   * @returns whether a snapshot was removed.
   */
  async deleteRideSnapshot(
    owner: AthleteId,
    activity: ActivityId,
    id: CameraFrameId,
  ): Promise<boolean> {
    return this.#db.transaction('rw', [this.#cameraFrames], async () => {
      const removed = await this.#cameraFrames
        .where(INDEX.cameraFrameByAthleteAndActivity)
        .equals([owner, activity])
        .filter((row) => row.id === id && row.source === 'snapshot')
        .delete();
      return removed > 0;
    });
  }

  /**
   * This athlete's kept pictures, **newest first**.
   *
   * ⚠️ **Bounded by `limit`, and the bound is the caller's**, for `listRoutes`'
   * reason and far more sharply: every row carries a whole JPEG, so a rider who
   * kept a hundred is tens of megabytes decoded into memory by one call. The
   * account export states its own budget and pages;
   * `apps/web/src/camera/store-port.ts` §`countCameraFrames` is what a screen
   * uses instead, because a screen must not render one of these at all
   * (D-11).
   *
   * ⚠️ **There is no `getCameraFrame(owner, id)` and that is deliberate.** The
   * only production consumer is the export, which wants them all; a point
   * lookup would be a read a screen could be built on, and D-11's first rule is
   * that a kept frame is reached from the report the rider opens deliberately
   * and from nowhere else.
   *
   * ⚠️ **Leaves out the snapshots of a ride in Recently deleted** (#1063, the
   * owner's ruling of 2026-10-30): a snapshot follows its ride, and the account
   * export leaves that ride out. Restoring the ride brings them back, because
   * they never moved; `#deleteRideParts` deletes them when the ride leaves
   * Recently deleted for good.
   */
  async listCameraFrames(
    owner: AthleteId,
    limit?: number,
    onUnreadable?: OnUnreadable,
  ): Promise<CameraFrameRecord[]> {
    return this.#db.transaction('r', [this.#cameraFrames, this.#recentlyDeleted], async () => {
      const away = await this.#ridesInRecentlyDeleted(owner);
      // ⚠️ Filtered in the query, not on the rows it returns: Dexie's limit
      // counts only rows the filter accepts, so a deleted ride's snapshots do
      // not use up the export's budget. Dropping them after `toArray` would
      // write fewer pictures than the budget allows.
      let query = this.#cameraFrames
        .where(INDEX.cameraFrameByAthleteAndCapturedAt)
        .between([owner, Dexie.minKey], [owner, Dexie.maxKey], true, true)
        .reverse()
        .filter((row) => row.activityId === null || !away.has(row.activityId));
      if (limit !== undefined) {
        query = query.limit(limit);
      }
      const rows = await query.toArray();
      if (onUnreadable !== undefined) {
        const [all, dated] = [INDEX.cameraFrameByAthlete, INDEX.cameraFrameByAthleteAndCapturedAt];
        const undated = await this.#undated(this.#cameraFrames, all, dated, owner);
        for (const row of await this.#cameraFrames.bulkGet(undated))
          if (row !== undefined && !away.has(row.activityId ?? '')) onUnreadable(row.id);
      }
      return decodeEach(rows, fromPersistedCameraFrame, onUnreadable);
    });
  }

  /**
   * How many of this athlete's pictures {@link ActivityStore.listCameraFrames}
   * would hand the account export with no limit: every one, less the
   * snapshots of rides in Recently deleted (#1063, the owner's ruling of
   * 2026-10-30). The export's manifest says `kept` from here, so an archive
   * that left a deleted ride's snapshots out, as it leaves the ride out, is not
   * reported as short.
   *
   * Counted through the indexes, for {@link ActivityStore.countCameraFrames}'
   * reason: the whole count, less each deleted ride's count on
   * `[athleteId+activityId]`. Both are scoped to `owner`.
   */
  async countExportableCameraFrames(owner: AthleteId): Promise<number> {
    return this.#db.transaction('r', [this.#cameraFrames, this.#recentlyDeleted], async () => {
      let count = await this.#cameraFrames.where(INDEX.cameraFrameByAthlete).equals(owner).count();
      for (const id of await this.#ridesInRecentlyDeleted(owner)) {
        count -= await this.#cameraFrames
          .where(INDEX.cameraFrameByAthleteAndActivity)
          .equals([owner, id])
          .count();
      }
      return count;
    });
  }

  /**
   * The ids of this athlete's rides in Recently deleted — expired or not, since
   * an expired ride not yet purged is out of the export too. Scoped to `owner`:
   * another athlete's deleted ride says nothing about this athlete's pictures.
   */
  async #ridesInRecentlyDeleted(owner: AthleteId): Promise<Set<string>> {
    const ids = await this.#recentlyDeleted
      .where(INDEX.recentlyDeletedByAthlete)
      .equals(owner)
      .primaryKeys();
    return new Set(ids.map(String));
  }

  /**
   * How many pictures this athlete has kept.
   *
   * ⚠️ **A count, because a count is the only thing a screen may show.**
   * ADR 0029 D-11 forbids a frame, a thumbnail, a crop or a filmstrip on any
   * list; D-8's permitted column is *"a count, a byte size, a format name"*.
   * This is what lets the Camera screen tell a rider that this device is
   * holding something without showing them what.
   *
   * Counted through the index rather than by reading rows: `listCameraFrames`
   * would decode every JPEG on the device to produce a number.
   */
  async countCameraFrames(owner: AthleteId): Promise<number> {
    return this.#cameraFrames.where(INDEX.cameraFrameByAthlete).equals(owner).count();
  }

  /**
   * Deletes **every** picture this athlete has kept.
   *
   * ⚠️ **All of them, not one — and that is ADR 0029 D-2's expiry rather than a
   * coarse API.** D-2 says a kept frame lives *"until the rider deletes it, the
   * activity, or the device"*, and of those three this is the one that works
   * today: there is no activity link yet (`records.ts` §`CameraFrameRecord`
   * says why and names the issue that adds one), and the device is
   * `deleteAthlete`. A per-picture delete of a kept frame would need a screen
   * that listed them, which D-11 forbids. ⚠️ Since #1063 it removes this
   * athlete's side-camera snapshots too, because they share the table; one
   * snapshot is `deleteRideSnapshot`.
   *
   * @returns how many were removed, for the sentence afterwards. Zero on a
   * device that kept none, which is the ordinary case and is not an error.
   */
  async deleteCameraFrames(owner: AthleteId): Promise<number> {
    return this.#db.transaction('rw', [this.#cameraFrames], async () =>
      this.#cameraFrames.where(INDEX.cameraFrameByAthlete).equals(owner).delete(),
    );
  }

  /**
   * Deletes the pictures this athlete KEPT between two instants — #2349's
   * *Discard ride*.
   *
   * ⚠️ **Why a capture window rather than a ride.** A kept frame (#384) names
   * no ride: its `activityId` is `null`, because a frame is taken while the
   * ride is still being recorded and an `ActivityRecord` exists only once it
   * is saved (`records.ts` §`CameraFrameRecord`). A rider who discards a ride
   * asked for it to go, and the pictures they kept of it with it. The ride's
   * own time — from its start to the discard — is the only thing that links
   * them, and one device records one ride at a time.
   *
   * ⚠️ **Kept frames only, and this athlete's only.** The rows are found
   * through `[athleteId+capturedAt]`, so another athlete's picture in the same
   * window is not reached, and a side-camera snapshot (#1063) names its ride
   * and is never taken here: it follows that ride.
   *
   * ⚠️ **One condition, `source`, and not `activityId === null` beside it**
   * (#2356). `putCameraFrame` refuses a kept frame that names a ride and a
   * snapshot that names none, so the two conditions select the same rows and
   * no test could tell them apart: dropping either alone stayed green.
   * `source` is the one that says what is meant, and the snapshot in
   * `camera-frame-store.test.ts` §"#2349" is what goes red without it.
   *
   * @returns how many were removed. Zero for a window that kept none, and for
   * a window that ends before it starts.
   */
  async deleteKeptCameraFramesCapturedBetween(
    owner: AthleteId,
    from: UnixSeconds,
    to: UnixSeconds,
  ): Promise<number> {
    if (!(from <= to)) {
      return 0;
    }
    return this.#db.transaction('rw', [this.#cameraFrames], async () =>
      this.#cameraFrames
        .where(INDEX.cameraFrameByAthleteAndCapturedAt)
        .between([owner, from], [owner, to], true, true)
        .filter((row) => row.source === 'kept')
        .delete(),
    );
  }

  // --- The side camera's framing reference (#528) ---------------------------

  /**
   * Keeps where the rider was in the side camera's picture, **replacing** the
   * one this athlete had — #528,
   * [ADR 0033](../../../docs/adr/0033-side-camera-link.md) D-7.
   *
   * ⚠️ **Replacing, and that is the owner's *"from the rider's last session"*.**
   * The table is keyed on the athlete, so a second put cannot add a row; it
   * overwrites the first. `testing/fakes.ts` §`firstReferenceStoreFactory` is a
   * store that kept the first instead, and
   * `framing-reference-store.test.ts` is the round trip that catches it.
   *
   * Its production caller is the tablet's side-camera analysis
   * ([#530](https://github.com/openzigs/onyourleft/issues/530),
   * `apps/web/src/camera/side-analysis.ts`), at the end of each session; #528
   * built the record, its erase and its export first, so that the writer
   * landed into rules that already held.
   *
   * Refuses a reference whose athlete does not exist, inside the same
   * transaction as the write, for `putCameraFrame`'s reason.
   *
   * @throws {StoreReferentialError} if `record.athleteId` names no athlete.
   * @throws {StoreValidationError} naming the field and the constraint — never
   * the value, because a landmark is a position in a picture of a person.
   */
  async putFramingReference(record: FramingReferenceRecord): Promise<void> {
    const problem = framingReferenceProblem(record);
    if (problem !== undefined) {
      throw new StoreValidationError(problem);
    }
    await this.#db.transaction('rw', [this.#athletes, this.#framingReferences], async () => {
      await this.#requireAthlete(record.athleteId);
      await this.#framingReferences.put(toPersistedFramingReference(record));
    });
  }

  /**
   * This athlete's framing reference, or `undefined` when there is none — the
   * ordinary state before a first side-camera session.
   */
  async getFramingReference(owner: AthleteId): Promise<FramingReferenceRecord | undefined> {
    const row = await this.#framingReferences.get(owner);
    return row === undefined ? undefined : fromPersistedFramingReference(row);
  }

  /**
   * Forgets this athlete's framing reference, so the next session has nothing
   * to be compared with.
   *
   * @returns whether there was one.
   */
  async deleteFramingReference(owner: AthleteId): Promise<boolean> {
    return this.#db.transaction('rw', [this.#framingReferences], async () => {
      const existing = await this.#framingReferences.get(owner);
      if (existing === undefined) {
        return false;
      }
      await this.#framingReferences.delete(owner);
      return true;
    });
  }

  // --- Side-camera reports (#388) -------------------------------------------

  /**
   * Keeps what the side camera's post-ride report said about a ride,
   * **replacing** any report that ride already had — #388.
   *
   * Sentences only (the owner's ruling of 2026-09-26: *"no pictures and no
   * pose points, only the rendered observations"*). The production caller is
   * `apps/web/src/camera/side-report-keeper.ts`, when a side-camera session
   * ends and the ride it filmed has been saved.
   *
   * **Refuses a report on a ride that is not the athlete's**, inside the same
   * transaction as the write — a report filed under one athlete against
   * another's ride would be read on the second athlete's detail page.
   *
   * @throws {StoreReferentialError} if `record.activityId` names no activity of
   * `record.athleteId`'s.
   * @throws {StoreValidationError} naming the field and the constraint — never
   * the value, which is a sentence about somebody's body.
   */
  async putSideCameraReport(record: SideCameraReportRecord): Promise<void> {
    const problem = sideCameraReportProblem(record);
    if (problem !== undefined) {
      throw new StoreValidationError(problem);
    }
    await this.#db.transaction('rw', [this.#activities, this.#sideCameraReports], async () => {
      const ride = await this.#activities
        .where(INDEX.activityByAthleteAndId)
        .equals([record.athleteId, record.activityId])
        .first();
      if (ride === undefined) {
        throw new StoreReferentialError(
          `cannot store a side-camera report: athlete ${record.athleteId} has no activity ${record.activityId}`,
        );
      }
      await this.#sideCameraReports.put(toPersistedSideCameraReport(record));
    });
  }

  /**
   * What the side camera's report said about this athlete's ride, or
   * `undefined` — the ordinary answer, for every ride that was not filmed.
   */
  async getSideCameraReport(
    owner: AthleteId,
    activity: ActivityId,
  ): Promise<SideCameraReportRecord | undefined> {
    const row = await this.#sideCameraReports
      .where(INDEX.sideCameraReportByAthleteAndActivity)
      .equals([owner, activity])
      .first();
    return row === undefined ? undefined : fromPersistedSideCameraReport(row);
  }

  // --- Ride write-ups (#800) ------------------------------------------------

  /**
   * Keeps a model's write-up of a ride, **replacing** any write-up that ride
   * already had — #800, the owner's ruling 7 on #795: *"a new analysis
   * replaces the saved one"*. The key is the activity, so a replacement is
   * one `put` and there is never a second row to reconcile.
   *
   * The text has passed the client's runtime screen (#798) before it arrives
   * here; what this checks is plain text, the length bound and the fields the
   * record may carry — `records.ts` §`RideWriteUpRecord` says what it may not.
   *
   * **Refuses a write-up on a ride that is not the athlete's**, inside the
   * same transaction as the write, for `putSideCameraReport`'s reason.
   *
   * @throws {StoreReferentialError} if `record.activityId` names no activity of
   * `record.athleteId`'s.
   * @throws {StoreValidationError} naming the field and the constraint — never
   * the value, which is a model's words about somebody's ride.
   */
  async putRideWriteUp(record: RideWriteUpRecord): Promise<void> {
    const problem = rideWriteUpProblem(record);
    if (problem !== undefined) {
      throw new StoreValidationError(problem);
    }
    const row = toPersistedRideWriteUp(record);
    await this.#db.transaction('rw', [this.#activities, this.#rideWriteUps], async () => {
      const ride = await this.#activities
        .where(INDEX.activityByAthleteAndId)
        .equals([record.athleteId, record.activityId])
        .first();
      if (ride === undefined) {
        throw new StoreReferentialError(
          `cannot store a ride write-up: athlete ${record.athleteId} has no activity ${record.activityId}`,
        );
      }
      await this.#rideWriteUps.put(row);
    });
  }

  /**
   * The write-up kept for this athlete's ride, or `undefined` — the ordinary
   * answer, for every ride nobody has asked a model about.
   */
  async getRideWriteUp(
    owner: AthleteId,
    activity: ActivityId,
  ): Promise<RideWriteUpRecord | undefined> {
    const row = await this.#rideWriteUps
      .where(INDEX.rideWriteUpByAthleteAndActivity)
      .equals([owner, activity])
      .first();
    return row === undefined ? undefined : fromPersistedRideWriteUp(row);
  }

  // --- The sync base (#776, #893's review) ----------------------------------

  /**
   * Records what this device and its instance agreed on for one ride or one
   * item of a ride, **replacing** the row for the same athlete, kind and key.
   *
   * The athlete must exist; the ride need not — `records.ts`
   * §`SyncBaseRecord` says why a base row outlives its ride.
   *
   * @throws {StoreReferentialError} if `record.athleteId` names no athlete.
   * @throws {StoreValidationError} naming the field and the constraint.
   */
  async putSyncBase(record: SyncBaseRecord): Promise<void> {
    const problem = syncBaseProblem(record);
    if (problem !== undefined) {
      throw new StoreValidationError(problem);
    }
    // Only the six fields, whatever the caller spread in.
    const row: SyncBaseRecord = {
      athleteId: record.athleteId,
      kind: record.kind,
      key: record.key,
      activityId: record.activityId,
      localDigest: record.localDigest,
      remoteDigest: record.remoteDigest,
    };
    await this.#db.transaction('rw', [this.#athletes, this.#syncBases], async () => {
      await this.#requireAthlete(record.athleteId);
      await this.#syncBases.put(row);
    });
  }

  /**
   * Every sync base row of this athlete's. A sync reads the whole base once:
   * it is two digests a ride, so a library of thousands is a few hundred KiB.
   *
   * @throws {StoreDecodeError} if a row on disk is not a sync base row — a
   * hand-edited one is refused rather than believed.
   */
  async listSyncBase(owner: AthleteId): Promise<SyncBaseRecord[]> {
    const rows = await this.#syncBases.where(INDEX.syncBaseByAthlete).equals(owner).toArray();
    return rows.map((row) => {
      const problem = syncBaseProblem(row);
      if (problem !== undefined) {
        throw new StoreDecodeError(problem);
      }
      return row;
    });
  }

  /** Forgets one row of this athlete's base. `false` when there was none. */
  async deleteSyncBase(owner: AthleteId, kind: SyncBaseKind, key: string): Promise<boolean> {
    return this.#db.transaction('rw', [this.#syncBases], async () => {
      const held = await this.#syncBases.get([owner, kind, key]);
      if (held === undefined) {
        return false;
      }
      await this.#syncBases.delete([owner, kind, key]);
      return true;
    });
  }

  // --- Rider texts: goals, ride notes and documents (#836) -------------------

  /**
   * Keeps something the rider wrote or added for the analysis agent's history,
   * **replacing** the row for the same athlete, kind and key — the goals, a
   * ride's note, or one document.
   *
   * The text is tidied first (`rider-text.ts` §`tidyRiderText`: carriage
   * returns folded, the ends trimmed) and a document's name trimmed, and what
   * was written is returned — so a caller shows what landed, not what it asked
   * for. Only the six fields are written, whatever the caller spread in.
   *
   * **A note must be on a ride of the athlete's**, checked inside the same
   * transaction as the write, for `putRideWriteUp`'s reason. **A new document
   * past `MAXIMUM_RIDER_DOCUMENTS` is refused**; replacing one is not.
   *
   * @throws {StoreReferentialError} if the athlete does not exist, or a note's
   * ride is not theirs.
   * With a `condition`, only over the row it accepts (#1263).
   *
   * @throws {StoreValidationError} naming the field and the constraint — never
   * the value, which is free text that can name anything.
   * @throws {StoreConflictError} if `condition` refuses the row held.
   */
  async putRiderText(
    record: RiderTextRecord,
    condition?: WriteCondition<RiderTextRecord>,
  ): Promise<RiderTextRecord> {
    const row: RiderTextRecord = {
      athleteId: record.athleteId,
      kind: record.kind,
      key: record.key,
      ...(record.name === undefined
        ? {}
        : { name: typeof record.name === 'string' ? record.name.trim() : record.name }),
      text: typeof record.text === 'string' ? tidyRiderText(record.text) : record.text,
      savedAt: record.savedAt,
    };
    const problem =
      riderTextProblem(row) ??
      (Number.isFinite(row.savedAt) ? undefined : 'riderText.savedAt: must be an instant');
    if (problem !== undefined) {
      throw new StoreValidationError(problem);
    }
    await this.#db.transaction(
      'rw',
      [this.#athletes, this.#activities, this.#riderTexts],
      async () => {
        await this.#requireAthlete(row.athleteId);
        if (row.kind === 'note') {
          const ride = await this.#activities
            .where(INDEX.activityByAthleteAndId)
            .equals([row.athleteId, row.key])
            .first();
          if (ride === undefined) {
            throw new StoreReferentialError(
              `cannot store a ride note: athlete ${row.athleteId} has no activity ${row.key}`,
            );
          }
        }
        if (condition !== undefined) {
          const held = await this.#riderTexts.get([row.athleteId, row.kind, row.key]);
          if (!condition.onlyIf(held === undefined ? undefined : checkedRiderText(held))) {
            throw new StoreConflictError(`rider ${row.kind} ${row.key} changed since it was read`);
          }
        }
        if (
          row.kind === 'document' &&
          (await this.#riderTexts.get([row.athleteId, row.kind, row.key])) === undefined &&
          (await this.#riderTexts
            .where(INDEX.riderTextByAthleteAndKind)
            .equals([row.athleteId, 'document'])
            .count()) >= MAXIMUM_RIDER_DOCUMENTS
        ) {
          throw new StoreValidationError(
            `riderText: at most ${String(MAXIMUM_RIDER_DOCUMENTS)} documents may be kept`,
          );
        }
        await this.#riderTexts.put(row);
      },
    );
    return row;
  }

  /**
   * One of this athlete's texts, or `undefined` — the ordinary answer for a
   * rider who wrote no goals, or a ride with no note.
   *
   * @throws {StoreDecodeError} if the row on disk is not a rider text.
   */
  async getRiderText(
    owner: AthleteId,
    kind: RiderTextKind,
    key: string,
  ): Promise<RiderTextRecord | undefined> {
    const row = await this.#riderTexts.get([owner, kind, key]);
    return row === undefined ? undefined : checkedRiderText(row);
  }

  /**
   * Every one of this athlete's texts of one kind, in key order. A sync reads
   * all of them; the documents screen reads the documents.
   *
   * @throws {StoreDecodeError} if a row on disk is not a rider text.
   */
  async listRiderTexts(owner: AthleteId, kind: RiderTextKind): Promise<RiderTextRecord[]> {
    const rows = await this.#riderTexts
      .where(INDEX.riderTextByAthleteAndKind)
      .equals([owner, kind])
      .toArray();
    return rows.map(checkedRiderText).sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  }

  /**
   * The keys of this athlete's texts of one kind, in key order, WITHOUT
   * reading a row — so a reader that must not lose the good rows to one bad
   * one (the account export, #924) can read each on its own with
   * {@link ActivityStore.getRiderText}.
   */
  async listRiderTextKeys(owner: AthleteId, kind: RiderTextKind): Promise<string[]> {
    const keys = await this.#riderTexts
      .where(INDEX.riderTextByAthleteAndKind)
      .equals([owner, kind])
      .primaryKeys();
    return keys.map((key) => key[2]).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  }

  /** Removes one of this athlete's texts. `false` when there was none. */
  async deleteRiderText(owner: AthleteId, kind: RiderTextKind, key: string): Promise<boolean> {
    return this.#db.transaction('rw', [this.#riderTexts], async () => {
      const held = await this.#riderTexts.get([owner, kind, key]);
      if (held === undefined) {
        return false;
      }
      await this.#riderTexts.delete([owner, kind, key]);
      return true;
    });
  }

  // --- Trusted device keys (#898) -------------------------------------------

  /**
   * Admits one of the athlete's other devices' keys on THIS device, so a sync
   * takes a record it signed (`records.ts` §`TrustedDeviceKeyRecord`).
   * Admitting a key already admitted keeps the first admission's time.
   *
   * @throws {StoreReferentialError} if `record.athleteId` names no athlete.
   * @throws {StoreValidationError} naming the field and the constraint.
   */
  async putTrustedDeviceKey(record: TrustedDeviceKeyRecord): Promise<void> {
    const problem = trustedDeviceKeyProblem(record);
    if (problem !== undefined) {
      throw new StoreValidationError(problem);
    }
    // Only the three fields, whatever the caller spread in.
    const row: TrustedDeviceKeyRecord = {
      athleteId: record.athleteId,
      publicKey: record.publicKey,
      admittedAt: record.admittedAt,
    };
    await this.#db.transaction('rw', [this.#athletes, this.#trustedDeviceKeys], async () => {
      await this.#requireAthlete(record.athleteId);
      if ((await this.#trustedDeviceKeys.get([row.athleteId, row.publicKey])) !== undefined) {
        return;
      }
      await this.#trustedDeviceKeys.put(row);
    });
  }

  /**
   * Every key admitted on this device for this athlete, in key order.
   *
   * @throws {StoreDecodeError} if a row on disk is not one — a hand-edited
   * row is refused rather than believed.
   */
  async listTrustedDeviceKeys(owner: AthleteId): Promise<TrustedDeviceKeyRecord[]> {
    const rows = await this.#trustedDeviceKeys
      .where(INDEX.trustedDeviceKeyByAthlete)
      .equals(owner)
      .toArray();
    return rows
      .map((row) => {
        const problem = trustedDeviceKeyProblem(row);
        if (problem !== undefined) {
          throw new StoreDecodeError(problem);
        }
        return row;
      })
      .sort((a, b) => (a.publicKey < b.publicKey ? -1 : a.publicKey > b.publicKey ? 1 : 0));
  }

  // --- Workout goals (#1236) ------------------------------------------------

  /**
   * Keeps the rider's typed workout goals, **replacing** whatever they had
   * saved (`records.ts` §`WorkoutGoalsRecord`). The goals are read by
   * `@onyourleft/domain` §`readWorkoutGoals` first, which refuses a malformed
   * set whole and copies only the keys it knows, and what was written is
   * returned — so a caller shows what landed, not what it asked for.
   *
   * With a `condition`, only over the row it accepts (#1263).
   *
   * @throws {StoreReferentialError} if the athlete does not exist.
   * @throws {StoreValidationError} naming the field and the constraint.
   * @throws {StoreConflictError} if `condition` refuses the row held.
   */
  async putWorkoutGoals(
    record: WorkoutGoalsRecord,
    condition?: WriteCondition<WorkoutGoalsRecord>,
  ): Promise<WorkoutGoalsRecord> {
    const checked = checkedWorkoutGoals(record);
    if ('problem' in checked) {
      throw new StoreValidationError(checked.problem);
    }
    const row = checked.record;
    await this.#db.transaction('rw', [this.#athletes, this.#workoutGoals], async () => {
      await this.#requireAthlete(row.athleteId);
      if (condition !== undefined) {
        const conflict = new StoreConflictError('workout goals changed since they were read');
        const held: unknown = await this.#workoutGoals.get(row.athleteId);
        let current: WorkoutGoalsRecord | undefined;
        if (held !== undefined) {
          // A row that is not goals is not what any caller read: refused too.
          const read =
            typeof held === 'object' && held !== null
              ? checkedWorkoutGoals(held as Record<'athleteId' | 'goals' | 'savedAt', unknown>)
              : undefined;
          if (read === undefined || 'problem' in read) throw conflict;
          current = read.record;
        }
        if (!condition.onlyIf(current)) throw conflict;
      }
      await this.#workoutGoals.put(row);
    });
    return row;
  }

  /**
   * This athlete's typed workout goals: `none` for a rider who saved none,
   * `kept` with the goals, or `fault` for a row on disk that is not goals —
   * a hand-edited row, re-read by the same check the write makes. A fault
   * carries **no** goals, never part of one, and does not throw: a rider
   * whose row is bad is told so and can save new goals over it.
   */
  async getWorkoutGoals(owner: AthleteId): Promise<WorkoutGoalsRead> {
    const row: unknown = await this.#workoutGoals.get(owner);
    if (row === undefined) {
      return { status: 'none' };
    }
    if (typeof row !== 'object' || row === null) {
      return { status: 'fault', fault: 'workoutGoals: must be a row of goals' };
    }
    const checked = checkedWorkoutGoals(row as Record<'athleteId' | 'goals' | 'savedAt', unknown>);
    if ('problem' in checked) {
      return { status: 'fault', fault: checked.problem };
    }
    return { status: 'kept', record: checked.record };
  }

  /** Clears this athlete's typed workout goals. `false` when there were none. */
  async deleteWorkoutGoals(owner: AthleteId): Promise<boolean> {
    return this.#db.transaction('rw', [this.#workoutGoals], async () => {
      if ((await this.#workoutGoals.get(owner)) === undefined) {
        return false;
      }
      await this.#workoutGoals.delete(owner);
      return true;
    });
  }

  // --- World corridors (#1545, ADR 0054 D-3) -------------------------------

  /**
   * Keeps the map features in one route's corridor (`records.ts`
   * §`WorldCorridorRecord`), **replacing** whatever was kept for that owner
   * and route. ⚠️ ODbL 1.0 data that never leaves the device: nothing that
   * exports, syncs or sends may read it.
   *
   * Refuses a corridor for a route that is not this owner's, inside the same
   * transaction as the write, so a read that finishes after the rider deleted
   * the route cannot leave a corridor that no route deletion will reach.
   * A built-in circuit's `circuit:` key (ADR 0064 D-2.2) is the exception: it
   * has no route to own it, so it is admitted without one and its corridor
   * stays until the athlete is deleted. A built-in Delivery level's `level:`
   * key (ADR 0065 D-2.4) is refused outright: a level keeps no corridor.
   * A built-in preset route's `preset:` key (ADR 0112 D-2.2, #4335) is
   * admitted as a circuit's is.
   *
   * @throws {WorldCorridorTooLargeError} if `features` is over
   * {@link WORLD_CORRIDOR_FEATURES_LIMIT_BYTES}; nothing is written.
   * @throws {StoreValidationError} if the record is not a corridor.
   * @throws {StoreReferentialError} if the owner has no such route.
   */
  async putWorldCorridor(record: WorldCorridorRecord): Promise<void> {
    if (record.licence !== 'ODbL-1.0') {
      throw new StoreValidationError('worldCorridors.licence: must be ODbL-1.0');
    }
    if (!(record.features instanceof Blob)) {
      throw new StoreValidationError('worldCorridors.features: must be a Blob');
    }
    if (record.features.size > WORLD_CORRIDOR_FEATURES_LIMIT_BYTES) {
      throw new WorldCorridorTooLargeError(
        WORLD_CORRIDOR_FEATURES_LIMIT_BYTES,
        record.features.size,
      );
    }
    // #2361, ADR 0065 D-2.4: a built-in level's buildings are in its own file,
    // and nothing of a level is kept here, for any owner.
    if (isLevelRouteId(record.routeId)) {
      throw new StoreValidationError(
        'worldCorridors.routeId: a built-in Delivery level keeps no corridor',
      );
    }
    await this.#db.transaction('rw', [this.#routes, this.#worldCorridors], async () => {
      // #2293, ADR 0064 D-2.2: a built-in circuit has no route record to
      // refer to; its key is in the namespace no route id may carry
      // (`ids.ts` §`routeId`), so the two can never share one. The owner is
      // still half of the key, and the read below still takes it.
      // #4335, ADR 0112 D-2.2: and a built-in preset route's, the same way,
      // under the `preset:` namespace no route id may carry either.
      if (isCircuitRouteId(record.routeId) || isPresetRouteId(record.routeId)) {
        await this.#worldCorridors.put(record);
        return;
      }
      const route = await this.#routes
        .where(INDEX.routeByOwnerAndId)
        .equals([record.owner, record.routeId])
        .first();
      if (route === undefined) {
        throw new StoreReferentialError(
          `cannot keep a world corridor for route ${record.routeId}: the athlete has no such route`,
        );
      }
      await this.#worldCorridors.put(record);
    });
  }

  /**
   * The map features kept around one of this owner's routes, or `undefined`
   * when none were kept — which #1539 answers by reading the corridor again.
   */
  async getWorldCorridor(
    owner: AthleteId,
    routeId: RouteId,
  ): Promise<WorldCorridorRecord | undefined> {
    return this.#worldCorridors.get([owner, routeId]);
  }

  /**
   * Drops the map features kept around one of this owner's routes. A cache:
   * the route is untouched, and the next read rebuilds it.
   *
   * @unwired no screen drops one corridor on its own yet: `deleteRoute` takes a route's
   * corridor with it, and #1539's read replaces a stale one with `putWorldCorridor`
   */
  async deleteWorldCorridor(owner: AthleteId, routeId: RouteId): Promise<void> {
    await this.#worldCorridors.delete([owner, routeId]);
  }

  // --- Ridden blocks (#2891) -----------------------------------------------

  /**
   * Keeps the map features of one block an open-world ride read (`records.ts`
   * §`RiddenBlockRecord`), **replacing** whatever was kept for that owner and
   * block, and then drops the owner's least recently ridden blocks past
   * {@link RIDDEN_BLOCKS_LIMIT} — in the same transaction, so the cache is
   * never over its bound when the write returns (ADR 0090 D-6.5). Another
   * owner's blocks are never counted or dropped. ⚠️ ODbL 1.0 location data
   * that never leaves the device: nothing that exports, syncs or sends may
   * read it.
   *
   * @throws {StoreValidationError} if the record is not a ridden block, or its
   * features and streets together are over
   * {@link RIDDEN_BLOCK_FEATURES_LIMIT_BYTES}; nothing is written.
   * @throws {StoreReferentialError} if there is no such athlete.
   */
  async putRiddenBlock(record: RiddenBlockRecord): Promise<void> {
    if (record.licence !== 'ODbL-1.0') {
      throw new StoreValidationError('riddenBlocks.licence: must be ODbL-1.0');
    }
    if (!(record.features instanceof Blob)) {
      throw new StoreValidationError('riddenBlocks.features: must be a Blob');
    }
    if (!(record.streets instanceof Blob)) {
      throw new StoreValidationError('riddenBlocks.streets: must be a Blob');
    }
    // The size and the limit, and never the block: which block it is is
    // location data (ADR 0004 D).
    const size = record.features.size + record.streets.size;
    if (size > RIDDEN_BLOCK_FEATURES_LIMIT_BYTES) {
      throw new StoreValidationError(
        `riddenBlocks.features and streets: ${String(size)} bytes is over the limit of ${String(RIDDEN_BLOCK_FEATURES_LIMIT_BYTES)} bytes`,
      );
    }
    if (!Number.isSafeInteger(record.block) || record.block < 0) {
      throw new StoreValidationError('riddenBlocks.block: must be a non-negative integer');
    }
    await this.#db.transaction('rw', [this.#athletes, this.#riddenBlocks], async () => {
      // An erase that finished while the read was running leaves no athlete:
      // nothing is kept for them, so nothing of theirs outlives the erase.
      if ((await this.#athletes.get(record.owner)) === undefined) {
        throw new StoreReferentialError('cannot keep a ridden block: there is no such athlete');
      }
      await this.#riddenBlocks.put(record);
      const over =
        (await this.#riddenBlocks.where(INDEX.riddenBlockByOwner).equals(record.owner).count()) -
        RIDDEN_BLOCKS_LIMIT;
      if (over > 0) {
        const oldest = await this.#riddenBlocks
          .where(INDEX.riddenBlockByOwnerAndRiddenAt)
          .between([record.owner, Dexie.minKey], [record.owner, Dexie.maxKey])
          .limit(over)
          .primaryKeys();
        await this.#riddenBlocks.bulkDelete(oldest);
      }
    });
  }

  /**
   * The features kept for one of this owner's ridden blocks, or `undefined`
   * when none were — which the open-world read answers by asking the archive.
   */
  async getRiddenBlock(owner: AthleteId, block: number): Promise<RiddenBlockRecord | undefined> {
    return this.#riddenBlocks.get([owner, block]);
  }

  /**
   * Says one of this owner's blocks was ridden at `riddenAt`, so the eviction
   * keeps it longer. `false` when the owner keeps no such block.
   */
  async markRiddenBlock(owner: AthleteId, block: number, riddenAt: string): Promise<boolean> {
    return (await this.#riddenBlocks.update([owner, block], { riddenAt })) === 1;
  }

  // --- Segment efforts (#66) ------------------------------------------------

  /**
   * Replaces every effort this activity has on record with the ones given.
   *
   * ## Why "replace what this activity has", and not "insert these"
   *
   * #66's sixth criterion is that re-running the matcher over an already-
   * matched activity is idempotent — *"without this, every app restart inflates
   * every leaderboard"*. Two mechanisms together give that, and both are
   * needed:
   *
   * 1. **The ids are derived** (`@onyourleft/domain`'s `effortId`), so the same
   *    traversal computes the same key and `bulkPut` rewrites its row.
   * 2. **Efforts this activity no longer produces are deleted**, so a re-match
   *    after the tolerances changed — or after a segment was deleted — leaves
   *    no effort behind that the matcher would no longer find. Without this
   *    half, (1) alone makes re-matching *additive*: the count never goes down,
   *    and a stale effort on a deleted segment keeps ranking.
   *
   * Both inside one transaction, so a failure leaves the activity's efforts as
   * they were rather than half-replaced.
   *
   * ⚠️ **Scoped to one activity, never to one segment.** Replacing "this
   * segment's efforts" would delete every other activity's efforts on it the
   * moment one ride was re-matched, which is the shape a backfill would take if
   * it were written the obvious way round.
   *
   * @throws {StoreReferentialError} if `owner` names no athlete, or if any
   * effort names a different athlete than the one sweeping — an effort filed
   * under the wrong athlete is the cross-athlete exposure CLAUDE.md section 6
   * names, arriving through a write rather than a read.
   */
  async putActivityEfforts(
    owner: AthleteId,
    activityId: ActivityId,
    efforts: readonly SegmentEffortRecord[],
  ): Promise<number> {
    return this.#db.transaction(
      'rw',
      [this.#athletes, this.#activities, this.#segmentEfforts],
      async () => {
        await this.#requireAthlete(owner);
        for (const effort of efforts) {
          if (effort.athleteId !== owner) {
            throw new StoreReferentialError(
              `cannot file effort ${effort.id} under athlete ${owner}: it names a different athlete`,
            );
          }
          if (effort.activityId !== activityId) {
            throw new StoreReferentialError(
              `cannot file effort ${effort.id} under activity ${activityId}: it names a different activity`,
            );
          }
        }
        const keep = new Set(efforts.map((effort) => effort.id));
        const existing = await this.#segmentEfforts
          .where(INDEX.effortByAthleteAndActivity)
          .equals([owner, activityId])
          .toArray();
        const stale = existing.filter((row) => !keep.has(row.id)).map((row) => row.id);
        if (stale.length > 0) {
          await this.#segmentEfforts.bulkDelete(stale);
        }
        if (efforts.length > 0) {
          await this.#segmentEfforts.bulkPut([...efforts]);
        }
        return efforts.length;
      },
    );
  }

  /**
   * This athlete's efforts on one segment, **fastest first**.
   *
   * Fastest first because the caller that matters is a personal best, and
   * `[athleteId+segmentId+elapsed]` orders by its last component — so the best
   * time is the first row of an index lookup rather than a sort of every
   * traversal the athlete has ever made.
   *
   * ⚠️ **Returns `private-match` efforts.** That is the athlete's own history
   * and #66's seventh criterion requires it; {@link listSharedEfforts} is the
   * read that does not. An `excluded` effort is returned by neither.
   */
  async listEfforts(
    owner: AthleteId,
    segment: SegmentId,
    limit?: number,
  ): Promise<SegmentEffortRecord[]> {
    // Filtered BEFORE the limit (#69): an excluded effort is the fastest a
    // rider has when it is impossible, so a limit counted first would fill
    // the page with rows the filter then drops, and hide counted efforts.
    let query = this.#segmentEfforts
      .where(INDEX.effortByAthleteAndSegment)
      .between([owner, segment, Dexie.minKey], [owner, segment, Dexie.maxKey], true, true)
      .filter((row) => row.visibility !== 'excluded');
    if (limit !== undefined) {
      query = query.limit(limit);
    }
    return query.toArray();
  }

  /**
   * This athlete's **excluded** efforts on one segment, fastest first — the
   * other half of {@link listEfforts} (#69).
   *
   * An effort whose implied speed is impossible for its sport is no personal
   * best and goes on no board, but it is still the rider's: #69's second
   * criterion is that it stays visible to them, with the reason. This is the
   * read that shows it, so {@link listEfforts}' callers — the personal best
   * among them — keep never seeing one.
   */
  async listExcludedEfforts(
    owner: AthleteId,
    segment: SegmentId,
    limit?: number,
  ): Promise<SegmentEffortRecord[]> {
    const rows = await this.#segmentEfforts
      .where(INDEX.effortByAthleteAndSegment)
      .between([owner, segment, Dexie.minKey], [owner, segment, Dexie.maxKey], true, true)
      .filter((row) => row.visibility === 'excluded')
      .toArray();
    return limit === undefined ? rows : rows.slice(0, limit);
  }

  /**
   * The efforts on one segment that may be shown to **somebody else**.
   *
   * `public` only. A `private-match` effort has an endpoint inside one of the
   * athlete's privacy zones, and publishing it publishes an address — which is
   * the failure ADR 0004 exists to prevent and the reason the visibility field
   * has three values rather than two.
   *
   * ⚠️ **Still athlete-scoped, even though it is the "shared" read.** Phase 1
   * has no server (owner decision D6), so the only caller is the athlete
   * looking at what *would* be shared. When #68 serves a real cross-athlete
   * board it will fan this out per athlete rather than dropping the scope, and
   * a query here that matched on `segmentId` alone is exactly the shape
   * CLAUDE.md section 6 names.
   */
  async listSharedEfforts(
    owner: AthleteId,
    segment: SegmentId,
    limit?: number,
  ): Promise<SegmentEffortRecord[]> {
    const rows = await this.#segmentEfforts
      .where(INDEX.effortByAthleteAndSegmentAndVisibility)
      .equals([owner, segment, 'public'])
      .toArray();
    rows.sort((a, b) => a.elapsed - b.elapsed);
    return limit === undefined ? rows : rows.slice(0, limit);
  }

  /** Every effort this athlete has in one activity. What a re-match compares against. */
  async listActivityEfforts(
    owner: AthleteId,
    activityId: ActivityId,
  ): Promise<SegmentEffortRecord[]> {
    return this.#segmentEfforts
      .where(INDEX.effortByAthleteAndActivity)
      .equals([owner, activityId])
      .toArray();
  }

  /** How far this athlete's backfill sweep has got, if one is in progress. */
  async getMatchCheckpoint(owner: AthleteId): Promise<MatchCheckpointRecord | undefined> {
    return this.#matchCheckpoints.get(owner);
  }

  /**
   * Records how far a backfill sweep has got.
   *
   * ⚠️ **Not the correctness mechanism** — the derived effort id is. This only
   * stops a resumed sweep redoing work it has already done. A lost checkpoint
   * costs time and cannot corrupt anything, and `records.ts` asks whoever
   * changes this to keep that property.
   */
  async putMatchCheckpoint(record: MatchCheckpointRecord): Promise<void> {
    await this.#db.transaction('rw', [this.#athletes, this.#matchCheckpoints], async () => {
      await this.#requireAthlete(record.athleteId);
      await this.#matchCheckpoints.put(record);
    });
  }

  /** Clears the sweep cursor, which is what finishing one looks like. */
  async clearMatchCheckpoint(owner: AthleteId): Promise<void> {
    await this.#matchCheckpoints.delete(owner);
  }

  // --- Streams (#27) --------------------------------------------------------

  /**
   * Stores an activity's whole stream set, replacing any set already there.
   *
   * ## The write is one transaction across both stores
   *
   * #27 asks for a test proving that "a failed stream write does not leave a
   * partial object referenced by a committed database row". On a SQL server
   * plus an object store that is a genuinely hard two-phase problem. Here it
   * is a property of one Dexie read-write transaction spanning `activities`,
   * `streamSets` and `streamBlobs`: if any blob put throws, the transaction
   * aborts and neither the metadata row nor any blob lands.
   * `stream-store.test.ts` proves it by making `IDBObjectStore.put` fail
   * part-way through the eight channels, then reopening on a fresh connection
   * and finding nothing.
   *
   * ## Encoding happens outside the transaction, deliberately
   *
   * Compression is asynchronous, and awaiting a promise Dexie did not create
   * inside a transaction lets the underlying IndexedDB transaction commit out
   * from under the code still using it. So every channel is encoded and
   * compressed first and the transaction does nothing but write bytes it
   * already holds. That also means a channel that cannot be encoded — a power
   * value outside `uint16`, a latitude the domain rejects — fails before any
   * write is attempted rather than half way through one.
   *
   * @throws {StoreReferentialError} if this athlete has no such activity.
   * @throws {StoreValidationError} if a channel's length disagrees with
   * `sampleCount`, or a sample is outside what its channel can encode.
   */
  async putStreamSet(set: NewStreamSet): Promise<ActivityId> {
    const { summary, blobs } = await this.#encodeStreamSet(set);

    await this.#db.transaction(
      'rw',
      [this.#activities, this.#streamSets, this.#streamBlobs],
      async () => {
        await this.#writeStreamSet(set, summary, blobs);
      },
    );
    return set.activityId;
  }

  /** `putStreamSet`'s write, inside a transaction the caller holds. */
  async #writeStreamSet(
    set: NewStreamSet,
    summary: PersistedStreamSet,
    blobs: PersistedStreamBlob[],
  ): Promise<void> {
    // Scoped, and inside the transaction: this is both the foreign key the
    // engine does not have and the write-path ownership check. There is no
    // way to attach streams to an activity by id alone, so streams cannot
    // be filed against another athlete's ride.
    const activity = await this.#activities
      .where(INDEX.activityByAthleteAndId)
      .equals([set.athleteId, set.activityId])
      .first();
    if (activity === undefined) {
      throw new StoreReferentialError(
        `cannot store streams for activity ${set.activityId}: this athlete has no such activity`,
      );
    }
    // The second guard, for the reason `putActivity` has one: `put` is
    // keyed on the primary key alone, and `activityId` is that key. A
    // stream set already on disk under another athlete must not be
    // overwritten and thereby taken over. Found on the activity write path
    // in review of PR #109; the same hole is reachable here the moment an
    // id arrives from an imported file (#51).
    this.#requireNotOwnedByAnother(
      await this.#streamSets.get(set.activityId),
      set.athleteId,
      `the stream set for activity ${set.activityId}`,
    );
    // Replace rather than merge: the new set's channel list may be shorter
    // than the old one's, and a stale blob left behind would be decoded as
    // part of the next read and disagree with the summary.
    await this.#streamBlobs.where(INDEX.streamBlobByActivity).equals(set.activityId).delete();
    await this.#streamSets.put(summary);
    await this.#streamBlobs.bulkPut(blobs);
  }

  /**
   * Reads an activity's whole stream set back, gaps included.
   *
   * The public retrieval path #27's round-trip criterion names. Athlete-scoped
   * like every other read here, through `[athleteId+activityId]`.
   *
   * @throws {StoreDecodeError} if the stored bytes do not decode, or if a
   * channel the summary claims has no blob row. The second case is the
   * half-written set this store is built not to produce, and failing on it is
   * the point: a chart silently missing its heart-rate trace is indistinguish-
   * able from a ride recorded without a strap.
   */
  async getStreamSet(owner: AthleteId, activity: ActivityId): Promise<StreamSet | undefined> {
    const stored = await this.#readStreamRows(owner, activity);
    if (stored === undefined) {
      return undefined;
    }
    const summary = fromPersistedStreamSet(stored.set);
    const channels: MutableStreamChannels = {};
    for (const row of stored.blobs) {
      const channel = parseStreamChannel(row.channel);
      // The channel name is only known at run time, so the mapped type's
      // per-channel index signature cannot be satisfied statically here. The
      // cast is sound because `decodeChannel` dispatches on the same validated
      // name: the samples it returns are that channel's own quantity, and the
      // brands erase at run time. This and the one at the end of
      // `decodeChannel` are the only two casts in the stream path.
      (channels as Record<StreamChannel, Samples<StreamChannel>>)[channel] =
        await this.#decodeBlob(row);
    }
    for (const channel of summary.channels) {
      if (channels[channel] === undefined) {
        throw new StoreDecodeError(
          `stream set for activity ${activity}: the stored set claims a ${channel} channel and ` +
            `no bytes for it were found`,
        );
      }
    }
    return {
      activityId: summary.activityId,
      athleteId: summary.athleteId,
      startedAt: summary.startedAt,
      sampleInterval: summary.sampleInterval,
      sampleCount: summary.sampleCount,
      channels,
    };
  }

  /**
   * What is known about a stored set **without decoding a single sample**.
   *
   * This is the read #62's activity list and #35's export manifest can afford,
   * and it is the reason the metadata and the bytes are two object stores
   * rather than one row: answering "does this ride have a power trace, and how
   * many bytes does it cost" must not mean inflating a quarter of a megabyte.
   */
  async getStreamSetSummary(
    owner: AthleteId,
    activity: ActivityId,
  ): Promise<StreamSetSummary | undefined> {
    const row = await this.#streamSets
      .where(INDEX.streamSetByAthleteAndActivity)
      .equals([owner, activity])
      .first();
    return row === undefined ? undefined : fromPersistedStreamSet(row);
  }

  /**
   * Reads **one** channel.
   *
   * The read that justifies a blob per channel rather than one blob per set: a
   * chart of power alone inflates and decodes 29 KB instead of 239 KB. Routed
   * through `[athleteId+activityId+channel]`, so it is an exact index lookup
   * rather than the whole set followed by a filter.
   *
   * @throws {StoreDecodeError}
   */
  async getStreamChannel<C extends StreamChannel>(
    owner: AthleteId,
    activity: ActivityId,
    channel: C,
  ): Promise<Samples<C> | undefined> {
    const row = await this.#streamBlobs
      .where(INDEX.streamBlobByAthleteAndActivityAndChannel)
      .equals([owner, activity, channel])
      .first();
    if (row === undefined) {
      return undefined;
    }
    return (await this.#decodeBlob(row)) as Samples<C>;
  }

  /**
   * Deletes an activity's stream set and every one of its channel blobs.
   *
   * Scoped: another athlete's activity id deletes nothing and returns `false`.
   * Deleting a set that is not there is a no-op, for `deleteAthlete`'s reason —
   * a caller retrying after a crash must not be told the retry failed.
   */
  async deleteStreamSet(owner: AthleteId, activity: ActivityId): Promise<boolean> {
    return this.#db.transaction('rw', [this.#streamSets, this.#streamBlobs], async () => {
      const existing = await this.#streamSets
        .where(INDEX.streamSetByAthleteAndActivity)
        .equals([owner, activity])
        .first();
      if (existing === undefined) {
        return false;
      }
      await this.#streamBlobs.where(INDEX.streamBlobByActivity).equals(activity).delete();
      await this.#streamSets.delete(activity);
      return true;
    });
  }

  // --- Recording checkpoints (#46) ------------------------------------------

  /**
   * Inserts or replaces a recording's header row.
   *
   * Written once when the recording starts and rewritten on every checkpoint,
   * because `state`, `updatedAt` and `pauses` all move. The chunks are the
   * expensive part and they are appended, never rewritten — see `recording.ts`.
   *
   * @throws {StoreReferentialError} if `record.athleteId` names no athlete, or
   * if a recording with this id already belongs to a different athlete.
   * @throws {StoreValidationError} if the sample interval is not positive.
   */
  async putRecordingSession(record: NewRecordingSession): Promise<RecordingSessionId> {
    if (!Number.isFinite(record.sampleInterval) || record.sampleInterval <= 0) {
      throw new StoreValidationError(
        `recording sampleInterval must be greater than zero, received ` +
          `${String(record.sampleInterval)}`,
      );
    }
    // #1312. ⚠️ **A lap never decides whether a header is written** (#1316's
    // fourth review). A header is the recording's state and its pauses, which
    // recovery cannot do without; a lap is a figure worked out about the
    // samples. A lap list the read path would drop is LEFT OUT of what is
    // written — all of it, for the read path's reason: laps are numbered by
    // where they stand — and the rest of the header goes down as it is. The
    // third pass refused the write instead, and the recorder took that for a
    // failed checkpoint: `storage: failed` for the rest of a ride over one
    // lap whose moving time ran backwards.
    const laps = record.courseLaps ?? [];
    const writable = laps.every((lap) => courseLapFault(lap) === undefined);
    // #1322: the lap in progress needs no such rule here. It is read back
    // alone and dropped alone (`recording-persisted.ts`
    // §`fromPersistedOpenCourseLap`), so one that does not read costs the
    // header nothing — and refusing the write over it would cost the ride.
    // #1419: but it is numbered after the completed laps, so it goes WITH a
    // list left out here, or it would be saved as the first lap when it was
    // lap N + 1.
    const row = toPersistedRecordingSession(
      writable ? record : { ...record, courseLaps: [], openCourseLap: undefined },
    );
    await this.#db.transaction('rw', [this.#athletes, this.#recordingSessions], async () => {
      await this.#requireAthlete(record.athleteId);
      this.#requireNotOwnedByAnother(
        await this.#recordingSessions.get(record.id),
        record.athleteId,
        `recording session ${record.id}`,
      );
      await this.#recordingSessions.put(row);
    });
    return record.id;
  }

  /** The athlete-scoped point lookup. There is deliberately no unscoped one. */
  async getRecordingSession(
    owner: AthleteId,
    id: RecordingSessionId,
  ): Promise<RecordingSessionRecord | undefined> {
    const row = await this.#recordingSessions
      .where(INDEX.recordingSessionByAthleteAndId)
      .equals([owner, id])
      .first();
    return row === undefined ? undefined : fromPersistedRecordingSession(row);
  }

  /**
   * Every recording this athlete has on the device, most recently checkpointed
   * first.
   *
   * This is what a client reads on start-up to answer "was a ride interrupted".
   * Headers only — never a chunk — for the reason `listActivitySummaries` never
   * reads a stream blob: deciding whether to *offer* a recovery must not cost
   * the price of performing one.
   */
  async listRecordingSessions(owner: AthleteId): Promise<RecordingSessionRecord[]> {
    return (await this.readRecordingSessions(owner)).sessions;
  }

  /**
   * {@link listRecordingSessions}, with the headers that did not read
   * reported beside the ones that did — #1325.
   *
   * ⚠️ **Header by header.** One header that will not decode is reported in
   * `unreadable` and never thrown through the list: a throw here hid every
   * recoverable ride of the athlete, and left the damaged one on disk with
   * nothing listing it, so it could not even be discarded.
   *
   * ⚠️ **Read on the owner alone and ordered here**, not through
   * `[athleteId+updatedAt]`: IndexedDB leaves a row out of an index whose key
   * it cannot make, so a header whose `updatedAt` is damaged into `null` or
   * `NaN` was in no list at all — not even this one's `unreadable`. Ties keep
   * that index's order, the later key first.
   */
  async readRecordingSessions(owner: AthleteId): Promise<RecordingSessionListing> {
    const rows = await this.#recordingSessions
      .where(INDEX.recordingSessionByAthlete)
      .equals(owner)
      .reverse()
      .toArray();
    const sessions: RecordingSessionRecord[] = [];
    const unreadable: UnreadableRecordingSession[] = [];
    for (const row of rows) {
      try {
        sessions.push(fromPersistedRecordingSession(row));
      } catch {
        // The key as stored, unconverted: @see UnreadableRecordingSession.id
        unreadable.push({ id: row.id as RecordingSessionId });
      }
    }
    sessions.sort((left, right) => right.updatedAt - left.updatedAt);
    return { sessions, unreadable };
  }

  /**
   * Appends one flush.
   *
   * The whole point of #46 lives in this method's cost: it must be cheap enough
   * to run every few seconds for four hours, because the gap between two of its
   * calls **is** the data-loss bound. So it encodes (packs, does not compress —
   * see `recording.ts`) outside the transaction and writes a single row inside
   * one, and it never reads or rewrites a chunk already on disk.
   *
   * `put` rather than `add`, so retrying a flush whose outcome is unknown
   * replaces the row instead of failing on a duplicate key. A recorder that
   * could not safely retry would have to choose between losing the window and
   * storing it twice.
   *
   * @throws {StoreReferentialError} if this athlete has no such recording.
   * @throws {StoreValidationError} if `seq`, `fromIndex` or `sampleCount` is
   * not a non-negative integer, or a channel's length disagrees with
   * `sampleCount`.
   */
  async appendRecordingChunk(chunk: NewRecordingChunk): Promise<number> {
    const row = this.#encodeRecordingChunk(chunk);
    await this.#db.transaction('rw', [this.#recordingSessions, this.#recordingChunks], async () => {
      // Scoped, and inside the transaction: this is both the foreign key the
      // engine does not have and the write-path ownership check. There is no
      // way to append to a recording by id alone, so a chunk cannot be filed
      // against another athlete's ride.
      const session = await this.#recordingSessions
        .where(INDEX.recordingSessionByAthleteAndId)
        .equals([chunk.athleteId, chunk.sessionId])
        .first();
      if (session === undefined) {
        throw new StoreReferentialError(
          `cannot append to recording ${chunk.sessionId}: this athlete has no such recording`,
        );
      }
      // The second guard, for the reason `putActivity` and `putStreamSet`
      // have one: `put` is keyed on `[sessionId+seq]` alone. The session
      // lookup above already makes this unreachable while ids are opaque, and
      // it stays because "unreachable through today's callers" is not the
      // same statement as "cannot happen".
      this.#requireNotOwnedByAnother(
        await this.#recordingChunks.get([chunk.sessionId, chunk.seq]),
        chunk.athleteId,
        `chunk ${String(chunk.seq)} of recording ${chunk.sessionId}`,
      );
      await this.#recordingChunks.put(row);
    });
    return chunk.seq;
  }

  /**
   * Reassembles a recording from its chunks — the read #46's recovery path uses.
   *
   * **Stops at the first hole.** A chunk whose `seq` or `fromIndex` does not
   * continue the prefix ends the recovery, and every row beyond it is counted
   * in `chunksAfterGap` rather than concatenated. That is the whole difference
   * between recovering a ride and recovering a plausible-looking fiction: rows
   * either side of a lost flush are both real, and joining them would shift
   * every later sample onto the wrong second with nothing to show for it.
   *
   * @throws {StoreDecodeError} if a stored chunk is not a shape this build can
   * read. A corrupt chunk fails loudly rather than being skipped, for the
   * reason `getStreamSet` refuses a set with a missing blob.
   */
  async recoverRecording(
    owner: AthleteId,
    id: RecordingSessionId,
  ): Promise<RecoveredRecording | undefined> {
    const stored = await this.#readRecordingRows(owner, id);
    if (stored === undefined) {
      return undefined;
    }
    const header = fromPersistedRecordingSession(stored.session);
    const prefix = contiguousChunkPrefix(stored.chunks);

    const channels: MutableStreamChannels = {};
    for (const row of prefix.rows) {
      for (const stream of decodedChunkChannels(row)) {
        const channel = parseStreamChannel(stream.channel);
        const samples = decodeChannel(channel, {
          channel,
          encoding: chunkChannelEncoding(stream),
          sampleCount: stream.sampleCount,
          values: stream.values,
          ...(stream.present === undefined ? {} : { present: stream.present }),
        });
        if (samples.length !== row.sampleCount) {
          throw new StoreDecodeError(
            `recording ${id} chunk ${String(row.seq)}: channel ${channel} holds ` +
              `${String(samples.length)} samples but the chunk declares ${String(row.sampleCount)}`,
          );
        }
        // Allocated at the full recovered length on first sight of the channel,
        // so a channel that only appears half way through the ride — a strap
        // paired late — is absent for the earlier slots rather than shifted
        // into them.
        const target = ((channels as Record<StreamChannel, unknown[]>)[channel] ??=
          new Array<unknown>(prefix.sampleCount));
        for (let index = 0; index < samples.length; index += 1) {
          target[row.fromIndex + index] = samples[index];
        }
      }
    }

    return {
      id: header.id,
      athleteId: header.athleteId,
      startedAt: header.startedAt,
      sampleInterval: header.sampleInterval,
      sampleCount: prefix.sampleCount,
      channels,
      pauses: header.pauses,
      state: header.state,
      courseLaps: header.courseLaps ?? [],
      ...(header.openCourseLap === undefined ? {} : { openCourseLap: header.openCourseLap }),
      roomRaces: header.roomRaces ?? [],
      ...(header.workoutBlocks === undefined ? {} : { workoutBlocks: header.workoutBlocks }),
      // #3670: so a recovered ride's blocks are drawn against the threshold they were ridden at.
      ...(header.workoutThreshold === undefined
        ? {}
        : { workoutThreshold: header.workoutThreshold }),
      // #1328: so a recovered ride is saved with its re-plan record.
      ...(header.replans === undefined ? {} : { replans: header.replans }),
      ...(header.replansDropped === undefined ? {} : { replansDropped: header.replansDropped }),
      // #3088: so a recovered open-world ride is still matched against no segment.
      ...(header.openWorld === true ? { openWorld: true } : {}),
      chunks: prefix.rows.length,
      chunksAfterGap: stored.chunks.length - prefix.rows.length,
    };
  }

  /**
   * What a stored recording costs, **without decoding a sample**.
   *
   * #46 asks for the four-hour figure to be measured and its headroom recorded.
   * Measuring it by recovering the ride would measure the recovery instead.
   */
  async getRecordingFootprint(
    owner: AthleteId,
    id: RecordingSessionId,
  ): Promise<RecordingFootprint | undefined> {
    const stored = await this.#readRecordingRows(owner, id);
    if (stored === undefined) {
      return undefined;
    }
    let encodedBytes = 0;
    for (const row of stored.chunks) {
      encodedBytes += persistedChunkBytes(row);
    }
    return {
      sessionId: id,
      athleteId: owner,
      chunks: stored.chunks.length,
      sampleCount: contiguousChunkPrefix(stored.chunks).sampleCount,
      encodedBytes,
    };
  }

  /**
   * Deletes a recording and every one of its chunks.
   *
   * Called when a ride is finalised into an activity, and when the athlete
   * declines to recover one. Scoped: another athlete's recording id deletes
   * nothing and returns `false`. Deleting one that is not there is a no-op, for
   * `deleteAthlete`'s reason.
   */
  async deleteRecordingSession(owner: AthleteId, id: RecordingSessionId): Promise<boolean> {
    return this.#db.transaction(
      'rw',
      [this.#recordingSessions, this.#recordingChunks],
      async () => {
        const existing = await this.#recordingSessions
          .where(INDEX.recordingSessionByAthleteAndId)
          .equals([owner, id])
          .first();
        if (existing === undefined) {
          return false;
        }
        // A range on the primary key `[sessionId+seq]`, not the `sessionId`
        // index: the same rows, but Dexie deletes a primary-key range as one
        // request, where an index match is a cursor and a delete per chunk.
        // In fake-indexeddb each of those per-chunk deletes scans every index
        // whole, so a long ride's ~500 chunks took a second to delete (#4578).
        await this.#recordingChunks
          .where(':id')
          .between([id, Dexie.minKey], [id, Dexie.maxKey], true, true)
          .delete();
        await this.#recordingSessions.delete(id);
        return true;
      },
    );
  }

  // --- Identity and signed records (#61) ------------------------------------

  /**
   * Stores this device's keypair for an athlete. **Write-once.**
   *
   * A second key for the same athlete is refused unless it is the same public
   * key, in which case the write is idempotent. That refusal is the store half
   * of #61's first acceptance criterion: an identity replaced silently splits
   * the athlete's history in two, and every record signed before the
   * replacement becomes unverifiable against the key that signs everything
   * after it. `createWebCryptoKeystore` in `web-crypto.ts` is written against
   * this refusal — on losing the race it re-reads and adopts the winner.
   *
   * The check and the write are in **one transaction**, for `putActivity`'s
   * reason: read-then-write outside one lets a concurrent creator land in
   * between, which is precisely the two-tab case this is guarding.
   *
   * @throws {StoreReferentialError} if `record.athleteId` names no athlete.
   * @throws {StoreValidationError} if a different key is already stored.
   */
  async putDeviceKey(record: DeviceKeyRecord): Promise<AthleteId> {
    const row = toPersistedDeviceKey(record);
    await this.#db.transaction('rw', [this.#athletes, this.#deviceKeys], async () => {
      await this.#requireAthlete(record.athleteId);
      const existing = await this.#deviceKeys.get(record.athleteId);
      if (existing !== undefined && existing.publicKey !== record.publicKey) {
        // The message names neither key. The public half would be harmless and
        // the private half is not in scope here at all, but a message that
        // prints one invites the next author to print the other.
        throw new StoreValidationError(
          `athlete ${record.athleteId} already has a device key; an identity is write-once, ` +
            `because replacing one splits the athlete's signed history in two`,
        );
      }
      await this.#deviceKeys.put(row);
    });
    return record.athleteId;
  }

  /**
   * This device's keypair for an athlete.
   *
   * Scoped by construction: `athleteId` is the primary key, so there is no
   * accessor here that finds a key without being told whose it is.
   */
  async getDeviceKey(owner: AthleteId): Promise<DeviceKeyRecord | undefined> {
    const row = await this.#deviceKeys.get(owner);
    return row === undefined ? undefined : fromPersistedDeviceKey(row);
  }

  /**
   * Stores this device's privacy-zone trim key for an athlete (#4449).
   * **Write-once**, for `putDeviceKey`'s reason: a second key would draw a
   * second trim radius for every ride already shared, and two draws for one
   * ride hand an observer two constraints (ADR 0004 B). A `CryptoKey` cannot
   * be compared, so any second key is refused; `ensureTrimKey` in
   * `web-crypto.ts` is written against this refusal and, on losing the
   * two-tab race, re-reads and adopts the winner.
   *
   * @throws {StoreReferentialError} if `record.athleteId` names no athlete.
   * @throws {StoreValidationError} if a key is already stored.
   */
  async putTrimKey(record: TrimKeyRecord): Promise<void> {
    const row = toPersistedTrimKey(record);
    await this.#db.transaction('rw', [this.#athletes, this.#trimKeys], async () => {
      await this.#requireAthlete(record.athleteId);
      if ((await this.#trimKeys.get(record.athleteId)) !== undefined) {
        throw new StoreValidationError(
          `athlete ${record.athleteId} already has a trim key; it is write-once, ` +
            `because a second one would move the edges of every shared copy`,
        );
      }
      await this.#trimKeys.put(row);
    });
  }

  /**
   * This device's privacy-zone trim key for an athlete (#4449), or
   * `undefined` before the first is made. Scoped by construction: the
   * athlete is the primary key.
   */
  async getTrimKey(owner: AthleteId): Promise<TrimKeyRecord | undefined> {
    const row = await this.#trimKeys.get(owner);
    return row === undefined ? undefined : fromPersistedTrimKey(row);
  }

  /**
   * Files a signed record against the ride it vouches for.
   *
   * Three refusals:
   *
   * 1. the activity must exist **and belong to this athlete** — a record filed
   *    against somebody else's ride is the cross-athlete shape;
   * 2. the record's own `claims.activityId` must be the ride it is being filed
   *    against. Without this a valid, correctly signed record for ride A could
   *    be stored as the record for ride B and would verify perfectly, which is
   *    a forgery this store would have performed itself;
   * 3. if this athlete has a device key, the record must be signed by **that**
   *    key. `putDeviceKey` makes an identity write-once and ADR 0014 rules out
   *    rotation in Phase 1, so an athlete has exactly one public key and a
   *    record bearing another one is not theirs. Nothing in this build reaches
   *    it today — every record is signed by the key `ensureSigningKey`
   *    returned — but [#37](https://github.com/openzigs/onyourleft/issues/37)'s
   *    import is a path from a file into this method, and ADR 0014 names it as
   *    constrained by this. A record stored here is re-served and re-exported
   *    as the athlete's own, so accepting a foreign-signed one would make the
   *    store the thing that vouched for it.
   *
   *    **An athlete with *no* device key is allowed**, deliberately: that is
   *    the state after the export → downgrade → re-import rollback, where the
   *    non-extractable private key cannot come back and the records must. If a
   *    later ADR adds the additive rotation ADR 0014 describes, this widens to
   *    "any key in the athlete's key history" — it does not get deleted.
   *
   * The last two are inside one transaction with the read they depend on.
   *
   * There is deliberately **no** `#requireNotOwnedByAnother` here, unlike on
   * every other write path. It would be unreachable: an activity id belongs to
   * exactly one athlete — `putActivity` enforces that with its own copy of the
   * guard — so the scoped activity lookup above has already established that
   * this athlete owns the ride, and a record row exists only for a ride that
   * does. An unreachable branch cannot be mutation-tested and reads as though
   * it were guarding something.
   *
   * @throws {StoreReferentialError}
   * @throws {StoreValidationError}
   */
  async putActivityRecord(row: StoredActivityRecord): Promise<ActivityId> {
    if (row.record.claims.activityId !== row.activityId) {
      throw new StoreValidationError(
        `the record claims activity ${row.record.claims.activityId} and is being filed ` +
          `against ${row.activityId}`,
      );
    }
    const persisted = toPersistedActivityRecord(row);
    await this.#db.transaction(
      'rw',
      [this.#activities, this.#activityRecords, this.#deviceKeys],
      async () => {
        const activity = await this.#activities
          .where(INDEX.activityByAthleteAndId)
          .equals([row.athleteId, row.activityId])
          .first();
        if (activity === undefined) {
          throw new StoreReferentialError(
            `no activity ${row.activityId} belongs to athlete ${row.athleteId}`,
          );
        }
        const deviceKey = await this.#deviceKeys.get(row.athleteId);
        if (deviceKey !== undefined && deviceKey.publicKey !== row.record.publicKey) {
          throw new StoreValidationError(
            `the record filed against activity ${row.activityId} is signed by a key that is ` +
              `not athlete ${row.athleteId}'s`,
          );
        }
        await this.#activityRecords.put(persisted);
      },
    );
    return row.activityId;
  }

  /** The athlete-scoped point lookup. There is deliberately no unscoped one. */
  async getActivityRecord(
    owner: AthleteId,
    id: ActivityId,
  ): Promise<StoredActivityRecord | undefined> {
    const row = await this.#activityRecords
      .where(INDEX.activityRecordByAthleteAndActivity)
      .equals([owner, id])
      .first();
    return row === undefined ? undefined : fromPersistedActivityRecord(row);
  }

  // --- Internal -------------------------------------------------------------

  /**
   * Refuses to run against a database written by a newer build.
   *
   * IndexedDB raises `VersionError` for a downgrade; **Dexie 4.4.5 does not
   * pass that on** — declaring version 1 against a database Dexie left at
   * version 2 opens cleanly, reports `verno === 1`, and then reads version-2
   * records with version-1 code. Verified against Dexie 4.4.5 and asserted in
   * `activity-store.version-guard.test.ts`.
   *
   * Checked at the backing `IDBDatabase`, which is the only place that still
   * holds the truth after Dexie has decided the open succeeded.
   *
   * @throws {StoreVersionError}
   */
  #assertNotDowngraded(): void {
    const onDisk = this.#db.backendDB()?.version;
    const expected = SCHEMA_VERSION * DEXIE_IDB_VERSION_MULTIPLIER;
    if (onDisk !== undefined && onDisk > expected) {
      throw new StoreVersionError(
        `this database was written by a newer build (on-disk version ${String(onDisk)}, ` +
          `this build understands ${String(expected)}). Downgrading in place is not possible on ` +
          `IndexedDB; export with the newer build, then re-import.`,
      );
    }
  }

  /**
   * The foreign key this engine does not have.
   *
   * @throws {StoreReferentialError}
   */
  /**
   * Refuse to overwrite a row that belongs to a different athlete.
   *
   * `Table.put` is keyed on the primary key alone, so without this a second
   * athlete writing the same id silently **destroys** the first athlete's row —
   * and then owns it, which chains: the new owner can `deleteActivity` it and
   * take its laps with it.
   *
   * Found in review of PR #109. The read paths were already scoped and had
   * two-athlete fixtures proving it; the write paths had neither, and a
   * two-athlete *read* fixture is blind to this entirely. CLAUDE.md §6's
   * scoped-query rule says "any query" — a `put` is one.
   *
   * Not exploitable while ids are opaque and device-generated and there is one
   * local athlete. It becomes reachable the moment an id arrives from a user
   * file, which is #51's import and #37's dedup.
   */
  // Synchronous: the caller awaits the row and passes it in, so the guard runs
  // inside the caller's transaction without adding another suspension point.
  #requireNotOwnedByAnother(
    existing: { readonly athleteId: string } | undefined,
    owner: AthleteId,
    what: string,
  ): void {
    if (existing !== undefined && existing.athleteId !== owner) {
      throw new StoreReferentialError(
        `cannot overwrite ${what}: it belongs to a different athlete`,
      );
    }
  }

  async #requireAthlete(owner: AthleteId): Promise<void> {
    const athlete = await this.#athletes.get(owner);
    if (athlete === undefined) {
      throw new StoreReferentialError(`no athlete ${owner} exists`);
    }
  }

  // --- Streams: internal ----------------------------------------------------

  /**
   * Encodes and compresses every channel, and computes the row the summary
   * store holds. Runs entirely outside any transaction — see `putStreamSet`.
   */
  async #encodeStreamSet(
    set: NewStreamSet,
  ): Promise<{ summary: PersistedStreamSet; blobs: PersistedStreamBlob[] }> {
    if (!Number.isInteger(set.sampleCount) || set.sampleCount < 0) {
      throw new StoreValidationError(
        `sampleCount must be a non-negative integer, received ${String(set.sampleCount)}`,
      );
    }
    if (set.sampleInterval <= 0) {
      throw new StoreValidationError(
        `sampleInterval must be greater than zero, received ${String(set.sampleInterval)}`,
      );
    }

    const blobs: PersistedStreamBlob[] = [];
    const channels: StreamChannel[] = [];
    let encodedBytes = 0;

    // Iterating `STREAM_CHANNELS` rather than `Object.keys(set.channels)` fixes
    // the stored order and ignores any key that is not a channel, so a caller
    // handing over an object with an extra property stores eight channels at
    // most and always in the same order.
    for (const channel of STREAM_CHANNELS) {
      const samples = set.channels[channel];
      if (samples === undefined) {
        continue;
      }
      if (samples.length !== set.sampleCount) {
        throw new StoreValidationError(
          `stream channel ${channel}: has ${String(samples.length)} samples but the set declares ` +
            `${String(set.sampleCount)}. Every channel shares one time base, so sample i of one ` +
            `channel is the same instant as sample i of another`,
        );
      }
      const encoded = encodeChannel(channel, samples);
      const values = await compressStreamBytes(encoded.values);
      const present =
        encoded.present === undefined ? undefined : await compressStreamBytes(encoded.present);
      const row: PersistedStreamBlob = {
        activityId: set.activityId,
        channel,
        athleteId: set.athleteId,
        encoding: encoded.encoding,
        compression: STREAM_COMPRESSION,
        sampleCount: encoded.sampleCount,
        values,
        ...(present === undefined ? {} : { present }),
      };
      blobs.push(row);
      channels.push(channel);
      encodedBytes += persistedBlobBytes(row);
    }

    return {
      summary: {
        activityId: set.activityId,
        athleteId: set.athleteId,
        startedAt: set.startedAt,
        sampleIntervalSeconds: set.sampleInterval,
        sampleCount: set.sampleCount,
        channels,
        encodedBytes,
      },
      blobs,
    };
  }

  /**
   * Reads the summary row and every blob row in **one** read transaction, so
   * the two cannot come from either side of a concurrent write.
   *
   * Returns the rows still compressed. Inflating them here would mean awaiting
   * a promise Dexie did not create while a transaction is open.
   */
  async #readStreamRows(
    owner: AthleteId,
    activity: ActivityId,
  ): Promise<{ set: PersistedStreamSet; blobs: PersistedStreamBlob[] } | undefined> {
    return this.#db.transaction('r', [this.#streamSets, this.#streamBlobs], async () => {
      const set = await this.#streamSets
        .where(INDEX.streamSetByAthleteAndActivity)
        .equals([owner, activity])
        .first();
      if (set === undefined) {
        return undefined;
      }
      const blobs = await this.#streamBlobs
        .where(INDEX.streamBlobByAthleteAndActivityAndChannel)
        .between([owner, activity, Dexie.minKey], [owner, activity, Dexie.maxKey], true, true)
        .toArray();
      return { set, blobs };
    });
  }

  /**
   * Inflates and decodes one blob row.
   *
   * @throws {StoreDecodeError} — including for a compression framing this build
   * does not write and for bytes that are not a valid stream. A corrupt channel
   * must fail loudly: silently yielding an empty series would draw a chart with
   * a gap the athlete's ride did not have.
   */
  async #decodeBlob(row: PersistedStreamBlob): Promise<Samples<StreamChannel>> {
    const channel = parseStreamChannel(row.channel);
    if (row.compression !== STREAM_COMPRESSION) {
      throw new StoreDecodeError(
        `stream channel ${channel}: stored compression ${String(row.compression)} is not the ` +
          `${STREAM_COMPRESSION} this build writes`,
      );
    }
    // The declared sample count bounds the inflation, so it is validated before a
    // single byte is decompressed rather than after.
    const declared = fromPersistedStreamBlob(row, EMPTY_BYTES, undefined).sampleCount;
    // ...and the declaration is itself bounded, because it comes from the same
    // untrusted row as the bytes it is supposed to bound. Without this the
    // attacker sets the limit: review of PR #124 reproduced a 24,464-byte row
    // declaring 12,582,912 samples inflating to +170 MiB.
    if (declared > MAX_INFLATED_SAMPLES) {
      throw new StoreDecodeError(
        `stream channel ${channel}: declares ${declared} samples, above the ` +
          `${MAX_INFLATED_SAMPLES} this build will inflate`,
      );
    }
    const values = await inflate(
      channel,
      'values',
      row.values,
      declared * channelBytesPerSample(channel),
    );
    const present =
      row.present === undefined
        ? undefined
        : await inflate(channel, 'present', row.present, Math.ceil(declared / 8));
    return decodeChannel(channel, fromPersistedStreamBlob(row, values, present));
  }

  // --- Recording checkpoints: internal --------------------------------------

  /**
   * Packs one chunk's channels. Synchronous, and that is the point.
   *
   * `#encodeStreamSet` is asynchronous because it compresses; this is not,
   * because it does not (see `recording.ts`). A flush is the operation racing
   * the tab's death, and every `await` in it is another place the tab can die
   * between the caller believing the write started and the transaction opening.
   *
   * @throws {StoreValidationError}
   */
  #encodeRecordingChunk(chunk: NewRecordingChunk): PersistedRecordingChunk {
    requireCount('recording chunk seq', chunk.seq);
    requireCount('recording chunk fromIndex', chunk.fromIndex);
    requireCount('recording chunk sampleCount', chunk.sampleCount);

    const channels: PersistedRecordingChannel[] = [];
    // `STREAM_CHANNELS` rather than `Object.keys`, for `#encodeStreamSet`'s
    // reason: it fixes the stored order and ignores any key that is not a
    // channel.
    for (const channel of STREAM_CHANNELS) {
      const samples = chunk.channels[channel];
      if (samples === undefined) {
        continue;
      }
      if (samples.length !== chunk.sampleCount) {
        throw new StoreValidationError(
          `recording chunk channel ${channel}: has ${String(samples.length)} samples but the ` +
            `chunk declares ${String(chunk.sampleCount)}. Every channel shares one time base`,
        );
      }
      const encoded = encodeChannel(channel, samples);
      channels.push({
        channel,
        encoding: encoded.encoding,
        sampleCount: encoded.sampleCount,
        values: encoded.values,
        ...(encoded.present === undefined ? {} : { present: encoded.present }),
      });
    }

    return {
      sessionId: chunk.sessionId,
      seq: chunk.seq,
      athleteId: chunk.athleteId,
      fromIndex: chunk.fromIndex,
      sampleCount: chunk.sampleCount,
      channels,
    };
  }

  /**
   * Reads the header and every chunk row in **one** read transaction, so the
   * two cannot come from either side of a concurrent flush.
   *
   * Ordered by the `[athleteId+sessionId+seq]` index rather than sorted after
   * the fact, so the append order is the storage engine's answer and not this
   * process's.
   */
  async #readRecordingRows(
    owner: AthleteId,
    id: RecordingSessionId,
  ): Promise<
    { session: PersistedRecordingSession; chunks: PersistedRecordingChunk[] } | undefined
  > {
    return this.#db.transaction('r', [this.#recordingSessions, this.#recordingChunks], async () => {
      const session = await this.#recordingSessions
        .where(INDEX.recordingSessionByAthleteAndId)
        .equals([owner, id])
        .first();
      if (session === undefined) {
        return undefined;
      }
      const chunks = await this.#recordingChunks
        .where(INDEX.recordingChunkByAthleteAndSessionAndSeq)
        .between([owner, id, Dexie.minKey], [owner, id, Dexie.maxKey], true, true)
        .toArray();
      return { session, chunks };
    });
  }
}

/**
 * The longest run of chunks from `seq` 0 whose windows join end to end.
 *
 * A recording is only as long as its **contiguous** prefix. `seq` must run
 * 0, 1, 2… and each window must start exactly where the previous one ended;
 * the first row that breaks either rule ends the prefix, and everything after
 * it is reported rather than used.
 *
 * Both conditions are needed and neither implies the other. A missing `seq`
 * is a flush that never committed. A `fromIndex` that does not continue is a
 * row written by a different recorder, or one whose window was recomputed
 * against a series this one does not have — and joining those two would shift
 * every later sample onto the wrong second while producing an array of exactly
 * the length a caller expects.
 */
function contiguousChunkPrefix(chunks: readonly PersistedRecordingChunk[]): {
  rows: PersistedRecordingChunk[];
  sampleCount: number;
} {
  const rows: PersistedRecordingChunk[] = [];
  let sampleCount = 0;
  for (const [index, row] of chunks.entries()) {
    if (row.seq !== index || row.fromIndex !== sampleCount) {
      break;
    }
    if (!Number.isInteger(row.sampleCount) || row.sampleCount < 0) {
      break;
    }
    rows.push(row);
    sampleCount += row.sampleCount;
  }
  return { rows, sampleCount };
}

/** @throws {StoreValidationError} */
function requireCount(what: string, value: number): void {
  if (!Number.isInteger(value) || value < 0) {
    throw new StoreValidationError(
      `${what} must be a non-negative integer, received ${String(value)}`,
    );
  }
}

/**
 * Narrows a full record to the list projection.
 *
 * Written as an explicit destructure rather than a spread-and-delete so that a
 * field added to `ActivityRecord` in a later version does **not** silently
 * appear in every list row. When #27 adds a stream reference, this function
 * fails to compile until someone decides which side of the projection it is on
 * — which is the decision #62's "never loads stream data for a list row"
 * criterion actually needs made.
 *
 * ⚠️ **That compile error only fires for a REQUIRED field.** An optional one is
 * left out of the list row with no error at all, and the load summary was: #77
 * built the fitness chart, Home's load and the Analysis backfill on "one list
 * read, then arithmetic" (`apps/web/src/analysis/history.ts`), and until #1070
 * this function dropped `effortWeightedPower`, `effortWeightedHeartRate` and
 * `loadCoveredTime`, so on the real store every ride read as unsummarised and
 * the backfill re-summarised every ride on every pass. Their stubs carried the
 * fields, so every test above the store was green. A new OPTIONAL field on
 * `ActivityRecord` needs the same decision made by hand. #1088 found the next
 * one, `routeId`, which Home's "Next up" reads; since then
 * `activity-store.summary-projection.test.ts` makes the decision a red test
 * rather than a memory: its fixture is a `Required<ActivityRecord>`, so a new
 * optional field does not compile until it is set, and the list row must then
 * carry it unless `SUMMARY_EXCLUSIONS` names it with a reason.
 */
/**
 * A Recently deleted row as the screen reads it — #1431.
 *
 * @throws {StoreDecodeError} if the row is not a deleted ride, or its ride is
 * not the ride the row is filed under.
 */
function recentlyDeletedRideOf(row: PersistedRecentlyDeleted): RecentlyDeletedRide {
  if (typeof row.deletedAt !== 'number' || !Number.isFinite(row.deletedAt)) {
    throw new StoreDecodeError('recentlyDeleted.deletedAt: must be an instant');
  }
  const activity = fromPersistedActivity(row.activity);
  if (activity.id !== row.activityId || activity.athleteId !== row.athleteId) {
    throw new StoreDecodeError('recentlyDeleted.activity: is not the ride this row is filed under');
  }
  return {
    id: activity.id,
    athleteId: activity.athleteId,
    deletedAt: unixSeconds(row.deletedAt),
    removedAt: unixSeconds(row.deletedAt + RECENTLY_DELETED_SECONDS),
    summary: summaryOf(activity),
  };
}

/**
 * Each row decoded. One that cannot be is thrown, or, given `onUnreadable`, is
 * left out and its key told. Anything else that goes wrong is thrown either way.
 */
function decodeEach<Row extends { readonly id: string }, T>(
  rows: readonly Row[],
  decode: (row: Row) => T,
  onUnreadable: OnUnreadable | undefined,
): T[] {
  const read: T[] = [];
  for (const row of rows) {
    try {
      read.push(decode(row));
    } catch (error) {
      if (onUnreadable === undefined || !(error instanceof StoreDecodeError)) throw error;
      onUnreadable(row.id);
    }
  }
  return read;
}

function summaryOf(record: ActivityRecord): ActivitySummary {
  const {
    id,
    athleteId: owner,
    name,
    startedAt,
    startedAtTimeZone,
    elapsedTime,
    movingTime,
    distance,
    visibility,
    hasPosition,
    routeId,
    averagePower,
    calories,
    effortWeightedPower,
    effortWeightedHeartRate,
    loadCoveredTime,
    rideFacts,
    createdAt,
  } = record;
  return {
    id,
    athleteId: owner,
    name,
    startedAt,
    startedAtTimeZone,
    elapsedTime,
    movingTime,
    distance,
    visibility,
    hasPosition,
    createdAt,
    // #1088: Home's "Next up" (#1010) reads the newest ride's route off the
    // list row; dropped here, it offered "A free ride" to every rider.
    ...(routeId === undefined ? {} : { routeId }),
    ...(averagePower === undefined ? {} : { averagePower }),
    // #2433: the ride's calorie estimate, on the list row as `averagePower` is.
    ...(calories === undefined ? {} : { calories }),
    // The load summary #77's list readers are built on — see the ⚠️ above.
    ...(effortWeightedPower === undefined ? {} : { effortWeightedPower }),
    ...(effortWeightedHeartRate === undefined ? {} : { effortWeightedHeartRate }),
    ...(loadCoveredTime === undefined ? {} : { loadCoveredTime }),
    // #947: what the badges on Home are earned from, read off the list row so
    // Home stays one store read and no stream decode.
    ...(rideFacts === undefined ? {} : { rideFacts }),
  };
}

/** The row `putActivity` and `putFinishedRide` both write, defaults applied. */
function activityRowOf(record: NewActivity): PersistedActivity {
  return toPersistedActivity({
    ...record,
    visibility: record.visibility ?? DEFAULT_VISIBILITY,
    // Off unless the caller says otherwise (#793, ADR 0021 D-5.1), and
    // written explicitly for `visibility`'s reason: "off by default" must be
    // true of the stored row, not only of this code path.
    mayBeRaced: record.mayBeRaced ?? false,
  });
}

/** Stands in for a blob's bytes while only its declared sample count is being read. */
const EMPTY_BYTES = new Uint8Array(0);

/** A `StreamChannels` under construction. The public type is deeply readonly. */
type MutableStreamChannels = { -readonly [C in StreamChannel]?: Samples<C> };

/**
 * Decompresses one of a blob row's two byte arrays.
 *
 * The bytes came off disk and are untrusted, so a `DecompressionStream`
 * rejection — or a `StreamSizeError` from inflating past what the row declares
 * — becomes a `StoreDecodeError` naming the channel and which array, `values`
 * or `present`, rather than the platform's own message, which says only that a
 * stream was corrupt.
 */
async function inflate(
  channel: StreamChannel,
  what: 'values' | 'present',
  bytes: Uint8Array,
  limit: number,
): Promise<Uint8Array> {
  try {
    return await decompressStreamBytes(bytes, limit);
  } catch (cause) {
    // The two failures are reported apart because they mean different things to
    // whoever reads the message: one is a corrupt stream, the other is a stream
    // that is not corrupt at all and is claiming to be a row it is not.
    if (cause instanceof StreamSizeError) {
      throw new StoreDecodeError(`stream channel ${channel}: the stored ${what} ${cause.message}`);
    }
    throw new StoreDecodeError(
      `stream channel ${channel}: the stored ${what} are not a valid ${STREAM_COMPRESSION} stream`,
    );
  }
}

/**
 * The athlete row with both threshold fields, and how the power was set (#3689), removed.
 *
 * `delete` on a copy rather than a rest destructure, because
 * `exactOptionalPropertyTypes` makes `{ ...record, thresholdPower: undefined }`
 * a type error and a rest destructure leaves two bindings nothing reads. The
 * point is the same either way: {@link ActivityStore.setAthleteThresholds}
 * builds its result from **whatever is on the row**, so a field added to
 * `AthleteRecord` survives a threshold save without anyone editing that method.
 */
function withoutThresholds(record: AthleteRecord): AthleteRecord {
  const copy: { -readonly [K in keyof AthleteRecord]?: AthleteRecord[K] } = { ...record };
  delete copy.thresholdPower;
  delete copy.thresholdPowerSetBy;
  delete copy.thresholdHeartRate;
  return copy as AthleteRecord;
}

/**
 * The athlete row with the mass removed.
 *
 * {@link withoutThresholds}' shape and its reason, for
 * {@link ActivityStore.setAthleteMass}: a `mass: undefined` in a spread is a
 * type error under `exactOptionalPropertyTypes`, so clearing the field needs a
 * `delete` on a copy, and building the result from the whole decoded row is
 * what stops this method erasing a neighbouring field the day one is added.
 */
function withoutMass(record: AthleteRecord): AthleteRecord {
  const copy: { -readonly [K in keyof AthleteRecord]?: AthleteRecord[K] } = { ...record };
  delete copy.mass;
  return copy as AthleteRecord;
}

/**
 * The athlete row with its year of birth removed, for
 * {@link ActivityStore.setAthleteBirthYear} — {@link withoutMass}' shape and
 * reason.
 */
function withoutBirthYear(record: AthleteRecord): AthleteRecord {
  const copy: { -readonly [K in keyof AthleteRecord]?: AthleteRecord[K] } = { ...record };
  delete copy.birthYear;
  return copy as AthleteRecord;
}

/** A rider text read off disk, or a {@link StoreDecodeError} — a hand-edited row is refused. */
function checkedRiderText(row: RiderTextRecord): RiderTextRecord {
  const problem =
    riderTextProblem(row) ??
    (typeof row.savedAt === 'number' && Number.isFinite(row.savedAt)
      ? undefined
      : 'riderText.savedAt: must be an instant');
  if (problem !== undefined) {
    throw new StoreDecodeError(problem);
  }
  return row;
}
