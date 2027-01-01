// SPDX-License-Identifier: Apache-2.0

/**
 * The on-disk shapes, and the two functions that convert between them and the
 * in-memory records in `records.ts`.
 *
 * Two shapes rather than one, for three reasons that are all load-bearing:
 *
 * 1. **A compound index needs flat properties.** IndexedDB indexes a key path,
 *    and Dexie's `[athleteId+originalFileSha256]` cannot reach into a nested
 *    `originalFile` object as one component of a compound key. So the reference
 *    is flattened on the way in and rebuilt on the way out.
 * 2. **Everything stored must survive the structured clone algorithm.** Plain
 *    numbers, strings and booleans do. A branded `Metres` also does, because the
 *    brand is a type-level fiction that erases — but stating the persisted shape
 *    in plain types is what makes that fact checked rather than assumed.
 * 3. **What comes back out of IndexedDB is not trusted.** It was written by some
 *    earlier build of this package, or hand-edited in a devtools pane, or
 *    partially corrupted. `fromPersisted*` re-enters every quantity through its
 *    `@onyourleft/domain` constructor, so "read from disk" and "validated" are
 *    the same step. A negative `movingTime` on disk becomes a
 *    `StoreDecodeError`, not a chart with a negative axis.
 */

import {
  beatsPerMinute,
  kilocalories,
  kilograms,
  degreesBearing,
  gradePercent,
  metres,
  revolutionsPerMinute,
  seconds,
  unixSeconds,
  watts,
  degreesLatitude,
  degreesLongitude,
  geographicPosition,
  altitudeMetres,
  UnitError,
  MAXIMUM_INTENSITY_WATTS_PER_KILOGRAM,
  MINIMUM_INTENSITY_WATTS_PER_KILOGRAM,
  readLapRaceModelRecord,
  readPacerDecisionRecord,
  isGroupRideKind,
  CUE_CORRECTION_KINDS,
  CUE_LEVELS,
  LINE_PHASES,
  RIDER_ROLES,
  ROTATION_LINE_LEAST,
  ROTATION_LINE_MOST,
  readReplanRecord,
  wind as validWind,
  readWorkoutGoals,
  validateWorkout,
  WorkoutError,
} from '@onyourleft/domain';

import { MAXIMUM_WRITE_UP_CHARACTERS, parseMaskedWords } from '@onyourleft/analysis';
import type {
  GeographicPosition,
  LapRaceModelRecord,
  LinePhase,
  PacerDecisionRecord,
  RiderRole,
  Wind,
  ReplanRecord,
  RouteProfile,
  Seconds,
  ThresholdTestKind,
  Workout,
  WorkoutBlock,
} from '@onyourleft/domain';

import { StoreDecodeError, StoreValidationError } from './errors';
import {
  activityId,
  athleteId,
  cameraFrameId,
  lapId,
  privacyZoneId,
  ridableRouteId,
  routeId,
  segmentId,
  workoutId,
} from './ids';
import type {
  ActivityCalories,
  ActivityCaloriesBasis,
  ActivityRecord,
  DraftSpan,
  DraftStrengthFact,
  GroupRideCorrection,
  GroupRideFact,
  ThresholdTestFact,
  GroupRideLogEntry,
  GroupRidePress,
  PacerModelFact,
  PacerRidingPosition,
  RideFacts,
  RoomRaceFact,
  AthleteRecord,
  CameraFrameRecord,
  CameraFrameSource,
  FramingCheckRecord,
  FramingReferenceRecord,
  SideCameraReportRecord,
  SideSessionKind,
  SideSessionSourceRecord,
  SideSessionSummaryRecord,
  RideWriteUpRecord,
  RideWriteUpSourceRecord,
  LapRecord,
  PrivacyZoneRecord,
  OriginalFileReference,
  SegmentEndpointRecord,
  SegmentRecord,
  RouteElevationRecord,
  RouteRecord,
  WorkoutGoalsRecord,
  WorkoutRecord,
} from './records';
import {
  CAMERA_FRAME_SOURCES,
  ACTIVITY_CALORIES_BASES,
  FRAMING_CHECK_RECORDS,
  GROUP_RIDE_LOG_MOST,
  GROUP_RIDE_PRESSES,
  GROUP_RIDE_TARGET_PRESSES,
  GROUP_RIDE_PULL_SECONDS_LEAST,
  GROUP_RIDE_PULL_SECONDS_MOST,
  isBirthYear,
  parseCalorieSex,
  parseThresholdPowerSetBy,
  RIDE_WRITE_UP_SOURCES,
  RIDERLESS_SYNC_BASE_KINDS,
  SYNC_BASE_KINDS,
  SIDE_SESSION_KINDS,
  SIDE_SESSION_SOURCES,
} from './records';
import { parseBicyclePaint } from './bicycle-paint';
import { parseKitColour } from './kit-colour';
import { parseRiderBody } from './rider-body';
import { parseUnitSystem } from './unit-system';
import { DEFAULT_VISIBILITY, parseVisibility } from './visibility';
import { workoutBlockFactsOf, workoutThresholdOf } from './workout-block-persisted';

// --- On-disk shapes ---------------------------------------------------------

/** @see AthleteRecord */
export interface PersistedAthlete {
  id: string;
  displayName: string;
  createdAt: number;
  thresholdPower?: number;
  /** @see AthleteRecord.thresholdPowerSetBy — #3689, its source as its bare word. */
  thresholdPowerSetBy?: { how: string; at: number };
  thresholdHeartRate?: number;
  mass?: number;
  /** @see AthleteRecord.calorieSex — #2432, stored as its bare word. */
  calorieSex?: string;
  /** @see AthleteRecord.birthYear — #2432. */
  birthYear?: number;
  /** @see AthleteRecord.units — a display preference, stored as its bare word. */
  units?: string;
  /** @see AthleteRecord.kitColour — a palette key, stored as its bare word. */
  kitColour?: string;
  /** @see AthleteRecord.bicyclePaint — #5046, a key, stored as its bare word. */
  bicyclePaint?: string;
  /** @see AthleteRecord.riderBody — #2839, stored as its bare word. */
  riderBody?: string;
  /** @see AthleteRecord.maskedWords — the rider's own words, as they were saved. */
  maskedWords?: string[];
}

/** @see ActivityRecord */
export interface PersistedActivity {
  id: string;
  athleteId: string;
  name: string;
  startedAt: number;
  startedAtTimeZone: string;
  elapsedTime: number;
  movingTime: number;
  distance: number;
  visibility: string;
  hasPosition: boolean;
  /** @see ActivityRecord.routeId — the link #93's ghost lookup indexes on. */
  routeId?: string;
  averagePower?: number;
  /** @see ActivityRecord.calories — #2433, optional, so no schema version. */
  calories?: { energy: number; basis: string };
  /** @see ActivityRecord.effortWeightedPower — the load summary #77 reads. */
  effortWeightedPower?: number;
  effortWeightedHeartRate?: number;
  loadCoveredTime?: number;
  /** Flattened from `ActivityRecord.originalFile` — see the note above. */
  originalFileKey?: string;
  /** Flattened, and indexed: #37 deduplicates on it. */
  originalFileSha256?: string;
  /** @see ActivityRecord.mayBeRaced — required since schema version 15 (#793). */
  mayBeRaced: boolean;
  /** @see ActivityRecord.rideFacts — #947, optional, so no schema version. */
  rideFacts?: PersistedRideFacts;
  createdAt: number;
}

/** @see RideFacts */
export interface PersistedRideFacts {
  ascent?: number;
  bestPower?: { duration: number; power: number }[];
  workoutFinished?: boolean;
  ghostRaced?: boolean;
  /** @see RideFacts.replans — plain JSON, read back by `readReplanRecord`. */
  replans?: unknown[];
  /** @see RideFacts.replansDropped */
  replansDropped?: number;
  /** @see RideFacts.races — #785. Each re-read on the way out: @see racesOf */
  races?: PersistedRoomRace[];
  /**
   * @see RideFacts.workoutBlocks — #1319. Plain JSON in the record's own
   * shape, re-read whole on the way in and out: @see workoutBlockFactsOf
   */
  workoutBlocks?: unknown[];
  /** @see RideFacts.workoutThreshold — #3670. Re-read on the way in and out: @see workoutThresholdOf */
  workoutThreshold?: unknown;
  /** @see RideFacts.drafted — #2451. */
  drafted?: boolean;
  /** @see RideFacts.draftSpans — #2451. Re-read whole on the way in and out: @see draftSpansOf */
  draftSpans?: unknown[];
  /** @see RideFacts.draftStrength — #4591. Re-read whole on the way in and out: @see draftStrengthOf */
  draftStrength?: { minimumPercent: number; maximumPercent: number };
  /** @see RideFacts.openWorld — #3088. */
  openWorld?: boolean;
  /**
   * @see RideFacts.lapRaces — #2710, since schema version 22. Plain JSON in
   * the record's own shape, each re-read on the way in and out: @see lapRacesOf
   */
  lapRaces?: unknown[];
  /** @see RideFacts.groupRide — #3303. Re-read whole on the way in and out: @see groupRideOf */
  groupRide?: {
    version: unknown;
    /** #3420. */
    kind?: unknown;
    seed: unknown;
    startedAt: unknown;
    /** #3310. */
    ridden?: unknown;
    /** #3449. */
    riddenDistance?: unknown;
    targetSpeed: unknown;
    bots: unknown;
    log: unknown[];
    logCut?: true;
    /** #3307. */
    presses?: unknown[];
    /** #3425. */
    walkthrough?: true;
    /** #3700. */
    riderPullSeconds?: unknown;
    /** #3422. */
    level?: unknown;
    fadedAt?: unknown;
    /** #3383. */
    corrections?: unknown[];
  };
  /** @see RideFacts.pacerModel — #2712. Re-read whole on the way in and out: @see pacerModelOf */
  pacerModel?: {
    version: unknown;
    decisions: unknown[];
    pacerWPerKg: unknown;
    startedAt: unknown;
    routeId: unknown;
    position: unknown;
    wind?: { speedMetresPerSecond: unknown; fromBearing: unknown };
  };
  /** @see RideFacts.thresholdTest — #3834. Re-read whole on the way in and out: @see thresholdTestFactOf */
  thresholdTest?: {
    test: unknown;
    firstBlock: unknown;
    thresholdWatts?: unknown;
    against?: unknown;
  };
}

/**
 * An activity as schema versions 1 to 14 wrote it — the shape
 * `migrations.ts` §`ACTIVITY_MAY_BE_RACED`'s `down` returns to.
 */
export type PersistedActivityV14 = Omit<PersistedActivity, 'mayBeRaced'>;

/** @see LapRecord */
export interface PersistedLap {
  id: string;
  activityId: string;
  athleteId: string;
  ordinal: number;
  startedAt: number;
  elapsedTime: number;
  movingTime: number;
  distance: number;
  averagePower?: number;
  // #1312. Optional and unindexed, so no schema version: a row written before
  // them is already a valid row.
  maxPower?: number;
  averageHeartRate?: number;
  maxHeartRate?: number;
  averageCadence?: number;
  ascent?: number;
  partial?: true;
}

/**
 * @see SegmentRecord
 *
 * The geometry is stored as **two parallel number arrays** rather than an array
 * of `{latitude, longitude}` objects. A thousand-point segment is a thousand
 * small objects under the structured clone algorithm and two typed-shaped
 * arrays otherwise; the arrays clone faster, store smaller, and — the reason
 * that actually decided it — make a partial write visible, because a geometry
 * whose two arrays differ in length is detectably corrupt where a truncated
 * array of pairs is merely short.
 *
 * ⚠️ **`latitudes` and `longitudes`, in that order, and never one interleaved
 * array.** An interleaved `[lat, lon, lat, lon, …]` is one off-by-one away from
 * transposing every coordinate in the segment, which is the exact bug
 * `geographicPosition`'s branded parameters exist to prevent one layer up.
 */
/**
 * @see RouteRecord
 *
 * The profile is stored as **four parallel number arrays** — latitudes,
 * longitudes, elevations and grades — for the reason `PersistedSegment` stores
 * its geometry as two: they clone faster and store smaller than an array of
 * objects, and a partial write is *detectable*, because four arrays of
 * different lengths are visibly corrupt where a truncated array of records is
 * merely short. {@link fromPersistedRoute} checks all four against each other
 * and names the lengths it found.
 *
 * ⚠️ **The order is latitudes then longitudes, and never one interleaved
 * array**, for the reason `PersistedSegment` gives: an interleaved array is one
 * off-by-one from transposing every coordinate on the route.
 */
export interface PersistedRoute {
  id: string;
  createdBy: string;
  name: string;
  loop: boolean;
  resolution: number;
  distance: number;
  ascent: number;
  descent: number;
  latitudes: number[];
  longitudes: number[];
  elevations: number[];
  grades: number[];
  /**
   * Where the heights came from, when this program asked a named dataset.
   *
   * ⚠️ **Optional and never substituted on the way out.** README §"An optional
   * field is not a migration": a route written before this existed reads back
   * with it absent, and absent means "nobody recorded a source" rather than
   * "the default source". #72's whole reason for the field is that two routes
   * from different DEMs must not be compared, and a default here would make
   * that undetectable.
   */
  elevationDataset?: string;
  elevationResolution?: number;
  elevationInterval?: number;
  elevationMissing?: number;
  /** #2319: the rider's fastest lap of this loop, seconds. Absent: no lap yet. */
  bestLap?: number;
  visibility: string;
  createdAt: number;
  updatedAt: number;
}

/**
 * A saved workout as it sits on disk.
 *
 * ⚠️ **`blocks` is stored as structured-clone data rather than flattened into
 * parallel arrays**, which is the opposite call from `PersistedRoute` two
 * declarations up, and the reason is the shape rather than a preference. A
 * route's profile is four arrays of the same length; a workout is a short
 * heterogeneous list where an interval block carries five fields a steady one
 * does not. Flattening that means a column per field of every block kind, all
 * of them optional, and a reader that has to guess which are meaningful — which
 * is exactly the "one store with every column optional" mistake `STORES_V7`
 * warns about between segments and routes.
 *
 * ⚠️ **Typed `unknown[]`, deliberately.** IndexedDB will hand back whatever was
 * written, including a row a different build wrote or a hand-edited one, and
 * declaring it `WorkoutBlock[]` here would be this package asserting a shape it
 * has not checked. {@link fromPersistedWorkout} is where the check happens.
 */
export interface PersistedWorkout {
  id: string;
  createdBy: string;
  name: string;
  /**
   * Free text from whoever wrote the workout, when there is any.
   *
   * ⚠️ **Optional, so it is not a migration** — this store's README §"An
   * optional field is not a migration" is the rule, and an absent field reads
   * back as `undefined` from a row written before it existed. No schema version
   * moved for this.
   *
   * It arrived with ADR 0017's file format, and the reason is a defect rather
   * than a feature: `Workout.description` has existed since #201 and this row
   * dropped it, so importing a described workout and exporting it again lost
   * the author's text with nothing saying so.
   */
  description?: string;
  blocks: unknown[];
  createdAt: number;
  updatedAt: number;
}

/**
 * A kept camera frame, as it sits on disk — #384.
 *
 * ⚠️ **`bytes` is a `Uint8Array` and stays one**, rather than base64 or a
 * `Blob`. IndexedDB's structured clone stores a typed array natively; base64
 * would grow the row by a third and make the stored form differ from the
 * captured one, which is exactly the "a layer above tidied it on its way in"
 * shape `testing/fakes.ts` is full of. A `Blob` would work too and buys
 * nothing: this package already reads its own compressed stream blobs as typed
 * arrays, and a `Blob` would make the round-trip comparison asynchronous for no
 * gain.
 */
/**
 * A kept camera frame as it sat on disk at schema versions 10 to 20, before
 * #1063 gave a row its source, its ride and its outline. What
 * `migrations.ts` §`CAMERA_FRAME_SOURCE` reads and `down` writes back.
 */
export interface PersistedCameraFrameV20 {
  id: string;
  athleteId: string;
  capturedAt: number;
  mediaType: string;
  width: number;
  height: number;
  bytes: Uint8Array;
}

/** A camera frame as it sits on disk since schema version 21 (#1063). */
export interface PersistedCameraFrame extends PersistedCameraFrameV20 {
  source: string;
  /** `null` for a kept frame — and so not in the `[athleteId+activityId]` index. */
  activityId: string | null;
  outline: { aspect: number; landmarks: { name: string; x: number; y: number }[] } | null;
}

export interface PersistedSegment {
  id: string;
  createdBy: string;
  name: string;
  sport: string;
  latitudes: number[];
  longitudes: number[];
  startLatitude: number;
  startLongitude: number;
  startBearing: number;
  startRadius: number;
  endLatitude: number;
  endLongitude: number;
  endBearing: number;
  endRadius: number;
  bearingToleranceDegrees: number;
  distance: number;
  elevationGain?: number;
  averageGrade?: number;
  maximumGrade?: number;
  elevationSource: string;
  elevationResolutionMetres?: number;
  visibility: string;
  createdAt: number;
}

/** @see PrivacyZoneRecord */
export interface PersistedPrivacyZone {
  id: string;
  athleteId: string;
  latitude: number;
  longitude: number;
  radius: number;
  label: string;
  createdAt: number;
}

// --- Decode helpers ---------------------------------------------------------

/**
 * Runs a `@onyourleft/domain` constructor and rewrites its `UnitError` as a
 * `StoreDecodeError` naming the field.
 *
 * The rewrite is the point: `UnitError: duration in seconds must not be
 * negative` says nothing about which of an activity's four durations it was,
 * and this is the message an operator sees when their own device has data on it
 * that will not load.
 */
export function decoded<T>(field: string, value: number, construct: (value: number) => T): T {
  try {
    return construct(value);
  } catch (cause) {
    if (cause instanceof UnitError) {
      throw new StoreDecodeError(`${field}: ${cause.message}`);
    }
    throw cause;
  }
}

/**
 * A value that one of this package's own constructors reads — a visibility, an
 * id. What it refuses in a row is a bad row, and not a bad argument.
 * ⚠️ Only that: anything else it throws is a fault, and is thrown on (#5208).
 */
function decodedBy<V, T>(field: string, value: V, construct: (value: V) => T): T {
  try {
    return construct(value);
  } catch (cause) {
    if (cause instanceof StoreValidationError) {
      throw new StoreDecodeError(`${field}: ${cause.message}`);
    }
    throw cause;
  }
}

/** An id, which is never empty. @see decodedBy */
export function decodedId<T>(field: string, value: unknown, construct: (id: string) => T): T {
  return decodedBy(field, decodedString(field, value), construct);
}

export function decodedNumber(field: string, value: unknown): number {
  if (typeof value !== 'number') {
    throw new StoreDecodeError(`${field}: expected a number, found ${typeof value}`);
  }
  return value;
}

export function decodedString(field: string, value: unknown): string {
  if (typeof value !== 'string') {
    throw new StoreDecodeError(`${field}: expected a string, found ${typeof value}`);
  }
  return value;
}

function decodedBoolean(field: string, value: unknown): boolean {
  if (typeof value !== 'boolean') {
    throw new StoreDecodeError(`${field}: expected a boolean, found ${typeof value}`);
  }
  return value;
}

function decodedOptionalPower(field: string, value: unknown): number | undefined {
  return value === undefined ? undefined : decodedNumber(field, value);
}

function originalFileOf(row: PersistedActivity): OriginalFileReference | undefined {
  const { originalFileKey, originalFileSha256 } = row;
  if (originalFileKey === undefined && originalFileSha256 === undefined) {
    return undefined;
  }
  if (originalFileKey === undefined || originalFileSha256 === undefined) {
    // Half a reference is worse than none: a key with no hash cannot be
    // deduplicated and a hash with no key cannot be fetched, and either one
    // silently degrades #37 rather than failing it.
    throw new StoreDecodeError(
      'originalFile: a stored original file needs both a key and a sha256, found only one',
    );
  }
  return {
    key: decodedString('originalFile.key', originalFileKey),
    sha256: decodedString('originalFile.sha256', originalFileSha256),
  };
}

// --- Athlete ----------------------------------------------------------------

export function toPersistedAthlete(record: AthleteRecord): PersistedAthlete {
  const row: PersistedAthlete = {
    id: record.id,
    displayName: record.displayName,
    createdAt: record.createdAt,
  };
  // Written conditionally, for the reason `toPersistedActivity` gives for
  // `averagePower`: an explicit `undefined` property is a stored key with no
  // value, and absent must mean absent.
  if (record.thresholdPower !== undefined) {
    row.thresholdPower = record.thresholdPower;
  }
  if (record.thresholdPowerSetBy !== undefined) {
    row.thresholdPowerSetBy = {
      how: record.thresholdPowerSetBy.how,
      at: record.thresholdPowerSetBy.at,
    };
  }
  if (record.thresholdHeartRate !== undefined) {
    row.thresholdHeartRate = record.thresholdHeartRate;
  }
  if (record.mass !== undefined) {
    row.mass = record.mass;
  }
  if (record.calorieSex !== undefined) {
    row.calorieSex = record.calorieSex;
  }
  if (record.birthYear !== undefined) {
    row.birthYear = record.birthYear;
  }
  if (record.units !== undefined) {
    row.units = record.units;
  }
  if (record.kitColour !== undefined) {
    row.kitColour = record.kitColour;
  }
  if (record.bicyclePaint !== undefined) {
    row.bicyclePaint = record.bicyclePaint;
  }
  if (record.riderBody !== undefined) {
    row.riderBody = record.riderBody;
  }
  if (record.maskedWords !== undefined) {
    row.maskedWords = [...parseMaskedWords(record.maskedWords)];
  }
  return row;
}

/** @throws {StoreDecodeError} */
export function fromPersistedAthlete(row: PersistedAthlete): AthleteRecord {
  const record: {
    -readonly [K in keyof AthleteRecord]: AthleteRecord[K];
  } = {
    id: decodedId('athlete.id', row.id, athleteId),
    displayName: decodedString('athlete.displayName', row.displayName),
    createdAt: decoded(
      'athlete.createdAt',
      decodedNumber('athlete.createdAt', row.createdAt),
      unixSeconds,
    ),
  };
  // Absent stays absent rather than becoming a default here: this function's
  // job is to say faithfully what is on disk, and a row written before #78
  // genuinely has no setting. Exactly one place substitutes the default, so
  // "a single athlete threshold setting" stays true — see
  // `apps/web/src/analysis/`.
  //
  // Present is still validated, on the same terms as every other field: a
  // negative threshold on disk is a `StoreDecodeError` rather than a zone
  // table with a negative boundary.
  //
  // ⚠️ One above `THRESHOLD_POWER_MAXIMUM` is NOT refused here, though
  // `setAthleteThresholds` will not write one. A row saved before the maximum
  // existed may hold it, and every other athlete setting's write (units, mass
  // and the rest) rebuilds the row from this decode: dropping it here would
  // erase it from disk on the next such save, and refusing it would make the
  // whole row unreadable. It is read as it is, kept, exported, and ignored by
  // every reader that sets zones or a trainer target (`@onyourleft/domain` §`usableThresholdPower`).
  if (row.thresholdPower !== undefined) {
    record.thresholdPower = decoded(
      'athlete.thresholdPower',
      decodedNumber('athlete.thresholdPower', row.thresholdPower),
      watts,
    );
  }
  // #3689. Absent stays absent for the reason above; present but not a
  // source and an instant reads as unset, for `calorieSex`' reason below —
  // `records.ts` §`parseThresholdPowerSetBy`.
  const setBy = parseThresholdPowerSetBy(row.thresholdPowerSetBy);
  if (setBy !== undefined) {
    record.thresholdPowerSetBy = setBy;
  }
  if (row.thresholdHeartRate !== undefined) {
    record.thresholdHeartRate = decoded(
      'athlete.thresholdHeartRate',
      decodedNumber('athlete.thresholdHeartRate', row.thresholdHeartRate),
      beatsPerMinute,
    );
  }
  // #66. Absent stays absent for the reason above, and a ranking must not read
  // this field at all — an effort carries its own frozen copy, made when the
  // effort was. This is only ever the source of that copy.
  if (row.mass !== undefined) {
    record.mass = decoded('athlete.mass', decodedNumber('athlete.mass', row.mass), kilograms);
  }
  // #2432. Absent stays absent for the reason above. Present but unrecognised
  // reads as unset rather than a `StoreDecodeError`, for `units`' reason below:
  // these decide only whether a heart-rate ride shows a calorie figure, and
  // unset shows none — `records.ts` §`parseCalorieSex`.
  const calorieSex = parseCalorieSex(row.calorieSex);
  if (calorieSex !== undefined) {
    record.calorieSex = calorieSex;
  }
  if (isBirthYear(row.birthYear)) {
    record.birthYear = row.birthYear;
  }
  // #238. Absent stays absent for the reason above. Present but unrecognised
  // becomes the default rather than a `StoreDecodeError`, which is the one
  // place this field departs from every other on this row — `unit-system.ts`
  // §"Why an unrecognised value falls back rather than throwing" says why a
  // display preference is not worth taking a rider's library away over.
  if (row.units !== undefined) {
    record.units = parseUnitSystem(row.units);
  }
  // #623. Absent stays absent, and present but off the palette becomes the
  // house colour rather than a `StoreDecodeError`, for `units`' reason above —
  // `kit-colour.ts` §"An unrecognised value falls back rather than throwing".
  // ⚠️ This is also the security boundary for a hand-edited row (CLAUDE.md
  // §6): nothing that is not a palette key leaves this function.
  if (row.kitColour !== undefined) {
    record.kitColour = parseKitColour(row.kitColour);
  }
  // #5046. Absent stays absent, and anything but a paint's key becomes the
  // default, for `kitColour`'s two reasons above.
  if (row.bicyclePaint !== undefined) {
    record.bicyclePaint = parseBicyclePaint(row.bicyclePaint);
  }
  // #2839. Absent stays absent, and present but not one of the two words
  // becomes the default rather than a `StoreDecodeError`, for `kitColour`'s
  // reason above — and for its security boundary: nothing that is not one of
  // the two words leaves this function.
  if (row.riderBody !== undefined) {
    record.riderBody = parseRiderBody(row.riderBody);
  }
  // #839. Absent stays absent; present is tidied rather than refused, for
  // `units`' reason — `masked-words.ts` §"What a stored list may hold".
  if (row.maskedWords !== undefined) {
    record.maskedWords = parseMaskedWords(row.maskedWords);
  }
  return record;
}

// --- Activity ---------------------------------------------------------------

export function toPersistedActivity(record: ActivityRecord): PersistedActivity {
  const row: PersistedActivity = {
    id: record.id,
    athleteId: record.athleteId,
    name: record.name,
    startedAt: record.startedAt,
    startedAtTimeZone: record.startedAtTimeZone,
    elapsedTime: record.elapsedTime,
    movingTime: record.movingTime,
    distance: record.distance,
    visibility: record.visibility,
    hasPosition: record.hasPosition,
    mayBeRaced: record.mayBeRaced,
    createdAt: record.createdAt,
  };
  // ⚠️ Conditional for a sharper reason than `averagePower` below: `routeId` is
  // the second component of the `[athleteId+routeId]` index. Dexie omits a row
  // from a compound index when any component is missing, so an explicit
  // `undefined` and an absent key behave identically *in the index* — but not on
  // the way back out, where `'routeId' in row` would start reporting true for
  // every free ride ever recorded.
  if (record.routeId !== undefined) {
    row.routeId = record.routeId;
  }
  // Written conditionally rather than as `averagePower: record.averagePower`:
  // an explicit `undefined` property is a stored key with no value, and Dexie
  // will index it. Absent means absent.
  if (record.averagePower !== undefined) {
    row.averagePower = record.averagePower;
  }
  // #2433. Named field by field, as `rideFacts` is, so a member added to the
  // type is not written until this says so.
  if (record.calories !== undefined) {
    row.calories = { energy: record.calories.energy, basis: record.calories.basis };
  }
  // The load summary (#77), each written conditionally for the same reason.
  // ⚠️ At most one basis is ever set — `records.ts` states why — and this
  // function does not enforce it: a record that carried both would be written
  // as it stands. The invariant belongs where the value is produced, and
  // `loadSummaryOf` in `apps/web/src/analysis/summary.ts` is the one producer.
  if (record.effortWeightedPower !== undefined) {
    row.effortWeightedPower = record.effortWeightedPower;
  }
  if (record.effortWeightedHeartRate !== undefined) {
    row.effortWeightedHeartRate = record.effortWeightedHeartRate;
  }
  if (record.loadCoveredTime !== undefined) {
    row.loadCoveredTime = record.loadCoveredTime;
  }
  if (record.originalFile !== undefined) {
    row.originalFileKey = record.originalFile.key;
    row.originalFileSha256 = record.originalFile.sha256;
  }
  if (record.rideFacts !== undefined) {
    row.rideFacts = toPersistedRideFacts(record.rideFacts);
  }
  return row;
}

/** Named field by field, so a member added to `RideFacts` is not written until this says so. */
function toPersistedRideFacts(facts: RideFacts): PersistedRideFacts {
  const row: PersistedRideFacts = {};
  if (facts.ascent !== undefined) row.ascent = facts.ascent;
  if (facts.bestPower !== undefined) {
    row.bestPower = facts.bestPower.map((each) => ({
      duration: each.duration,
      power: each.power,
    }));
  }
  if (facts.workoutFinished !== undefined) row.workoutFinished = facts.workoutFinished;
  if (facts.ghostRaced !== undefined) row.ghostRaced = facts.ghostRaced;
  // Through the reader on the way IN as well: what is written is a copy
  // holding only the keys a record has.
  //
  // ⚠️ **A record that does not read is DROPPED and COUNTED; it never stops
  // the ride being saved** (#1244's review). This is an audit trail beside a
  // ride, and the ride is worth more than its audit trail: refusing the write
  // would lose an hour's recording to one entry nothing can show anyway.
  const kept = replanRecordsOf(facts.replans, facts.replansDropped);
  if (kept.replans !== undefined) row.replans = [...kept.replans];
  if (kept.replansDropped !== undefined) row.replansDropped = kept.replansDropped;
  // Through the reader on the way in too, so only a race that reads back is
  // written — and, as for a re-plan record, one that does not is dropped,
  // never the ride (#785).
  const races = racesOf(facts.races);
  if (races !== undefined) row.races = races.map(toPersistedRoomRace);
  // #1319: through the reader on the way in too, so only a list that reads
  // back is written — and one that does not is left out, never the ride.
  const blocks = workoutBlockFactsOf(facts.workoutBlocks);
  if (blocks !== undefined) row.workoutBlocks = [...blocks];
  // #3670: the same reader both ways; a value that does not read is left out.
  const threshold = workoutThresholdOf(facts.workoutThreshold);
  if (threshold !== undefined) row.workoutThreshold = threshold;
  // #2451: and the draft, the spans through their reader as the blocks are.
  if (facts.drafted !== undefined) row.drafted = facts.drafted;
  const spans = draftSpansOf(facts.draftSpans);
  if (spans !== undefined) row.draftSpans = spans.map(({ from, to }) => ({ from, to }));
  // #4591: and the draft strength ridden in a room, through its reader.
  const strength = draftStrengthOf(facts.draftStrength);
  if (strength !== undefined) row.draftStrength = { ...strength };
  // #3088: the open world, which keeps the ride off every segment.
  if (facts.openWorld !== undefined) row.openWorld = facts.openWorld;
  // #2710: a race with AI bots, each record through its reader on the way in
  // too — one that does not read is dropped, never the ride.
  const lapRaces = lapRacesOf(facts.lapRaces);
  if (lapRaces !== undefined) row.lapRaces = [...lapRaces];
  // #3303: the group ride, through its reader on the way in too.
  const group = groupRideOf(facts.groupRide);
  if (group !== undefined) {
    row.groupRide = {
      version: group.version,
      ...(group.kind === undefined ? {} : { kind: group.kind }),
      seed: group.seed,
      startedAt: group.startedAt,
      ...(group.ridden === undefined ? {} : { ridden: group.ridden }),
      ...(group.riddenDistance === undefined ? {} : { riddenDistance: group.riddenDistance }),
      targetSpeed: group.targetSpeed,
      bots: group.bots,
      log: group.log.map(({ at, phase, role, groupSpeed }) => ({ at, phase, role, groupSpeed })),
      ...(group.logCut === true ? { logCut: true as const } : {}),
      ...(group.presses === undefined
        ? {}
        : {
            // #3631: a `pull-length` press is kept with the length chosen.
            // #3424: a `slower` or `faster` press with the target it set and when it was taken;
            // #3486: and a walkthrough's `chosen-speed`, the same way.
            presses: group.presses.map((each) =>
              each.press === 'pull-length'
                ? { at: each.at, press: each.press, seconds: each.seconds }
                : each.press === 'slower' ||
                    each.press === 'faster' ||
                    each.press === 'chosen-speed'
                  ? {
                      at: each.at,
                      press: each.press,
                      targetSpeed: each.targetSpeed,
                      takenAt: each.takenAt,
                    }
                  : { at: each.at, press: each.press },
            ),
          }),
      ...(group.walkthrough === true ? { walkthrough: true as const } : {}),
      ...(group.riderPullSeconds === undefined ? {} : { riderPullSeconds: group.riderPullSeconds }),
      ...(group.level === undefined ? {} : { level: group.level }),
      ...(group.fadedAt === undefined ? {} : { fadedAt: group.fadedAt }),
      ...(group.corrections === undefined
        ? {}
        : {
            corrections: group.corrections.map(({ at, kind, quiet }) => ({ at, kind, quiet })),
          }),
    };
  }
  // #2712: the AI pacer's log, through its reader on the way in too.
  const pacer = pacerModelOf(facts.pacerModel);
  if (pacer !== undefined) {
    row.pacerModel = {
      version: pacer.version,
      decisions: pacer.decisions.map((each) => ({ ...each })),
      pacerWPerKg: pacer.pacerWPerKg,
      startedAt: pacer.startedAt,
      routeId: pacer.routeId,
      position: pacer.position,
      ...(pacer.wind === undefined
        ? {}
        : {
            wind: {
              speedMetresPerSecond: pacer.wind.speedMetresPerSecond,
              fromBearing: pacer.wind.fromBearing,
            },
          }),
    };
  }
  // #3834: the threshold test, through its reader on the way in too.
  const test = thresholdTestFactOf(facts.thresholdTest);
  if (test !== undefined) {
    row.thresholdTest = {
      test: test.test,
      firstBlock: test.firstBlock,
      ...(test.thresholdWatts === undefined ? {} : { thresholdWatts: test.thresholdWatts }),
      ...(test.against === undefined ? {} : { against: test.against }),
    };
  }
  return row;
}

/** The threshold tests a ride can have been ridden as: `@onyourleft/domain` §`ThresholdTestKind`. */
const THRESHOLD_TEST_FACT_KINDS: readonly ThresholdTestKind[] = ['ramp', 'twenty-minute'];

/**
 * A ride's threshold test (#3834) as it reads, or `undefined` — never a throw:
 * a fact that does not read is dropped whole, never the ride. It reads when
 * its test is one of the two, its first block is a whole number nought or
 * more, its threshold (when it has one) a finite number above nought, and
 * what that was ridden against (when it says) one of the two words.
 */
export function thresholdTestFactOf(value: unknown): ThresholdTestFact | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const { test, firstBlock, thresholdWatts, against } = value as Record<string, unknown>;
  if (!THRESHOLD_TEST_FACT_KINDS.includes(test as ThresholdTestKind)) return undefined;
  if (typeof firstBlock !== 'number' || !Number.isInteger(firstBlock) || firstBlock < 0) {
    return undefined;
  }
  if (
    thresholdWatts !== undefined &&
    (typeof thresholdWatts !== 'number' || !Number.isFinite(thresholdWatts) || thresholdWatts <= 0)
  ) {
    return undefined;
  }
  if (against !== undefined && against !== 'own' && against !== 'starting-point') return undefined;
  return {
    test: test as ThresholdTestKind,
    firstBlock,
    ...(thresholdWatts === undefined ? {} : { thresholdWatts }),
    ...(against === undefined ? {} : { against }),
  };
}

/** The longest route id a pacer log may name: **200** characters, far past a UUID's 36. */
const PACER_ROUTE_ID_MOST_CHARACTERS = 200;

const PACER_RIDING_POSITIONS: readonly PacerRidingPosition[] = ['upright', 'hoods', 'drops'];

/**
 * A ride's AI-pacer log (#2712), or `undefined` when there is none or it
 * does not read — dropped WHOLE, never the ride: a version that is not a
 * whole number of at least 1, or any decision that is not exactly one of
 * `@onyourleft/domain` §`PacerDecisionRecord`'s shapes, or decisions out of
 * the order they were asked in. A decision missing from the middle would
 * replay a different pacer.
 *
 * #2712's review: so does a log missing what its replay needs beside it, or
 * holding it malformed — a W/kg outside the pacer's own range, a start that
 * is not an instant, no route, a position outside the three, or a wind
 * `@onyourleft/domain` §`wind` refuses. A log that cannot be replayed is not
 * kept as if it could.
 */
export function pacerModelOf(value: unknown): PacerModelFact | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const { version, decisions, pacerWPerKg, startedAt, routeId, position } = value as {
    version?: unknown;
    decisions?: unknown;
    pacerWPerKg?: unknown;
    startedAt?: unknown;
    routeId?: unknown;
    position?: unknown;
  };
  if (typeof version !== 'number' || !Number.isSafeInteger(version) || version < 1)
    return undefined;
  if (
    typeof pacerWPerKg !== 'number' ||
    !(pacerWPerKg >= MINIMUM_INTENSITY_WATTS_PER_KILOGRAM) ||
    !(pacerWPerKg <= MAXIMUM_INTENSITY_WATTS_PER_KILOGRAM)
  )
    return undefined;
  if (typeof startedAt !== 'number' || !Number.isFinite(startedAt) || startedAt < 0)
    return undefined;
  if (
    typeof routeId !== 'string' ||
    routeId.length === 0 ||
    routeId.length > PACER_ROUTE_ID_MOST_CHARACTERS
  )
    return undefined;
  if (!PACER_RIDING_POSITIONS.includes(position as PacerRidingPosition)) return undefined;
  const air = pacerWindOf(value);
  if (air === null) return undefined;
  if (!Array.isArray(decisions) || decisions.length === 0) return undefined;
  const read: PacerDecisionRecord[] = [];
  for (const each of decisions as unknown[]) {
    const record = readPacerDecisionRecord(each);
    if (record === undefined) return undefined;
    const before = read.at(-1);
    if (before !== undefined && record.askedAtS < before.askedAtS) return undefined;
    read.push(record);
  }
  return {
    version,
    decisions: read,
    pacerWPerKg,
    startedAt: unixSeconds(startedAt),
    routeId,
    position: position as PacerRidingPosition,
    ...(air === undefined ? {} : { wind: air }),
  };
}

/** A pacer log's wind: `undefined` for none (still air), `null` for one that does not read. */
function pacerWindOf(log: object): Wind | undefined | null {
  if (!('wind' in log) || log.wind === undefined) return undefined;
  const air = log.wind;
  if (typeof air !== 'object' || air === null) return null;
  const { speedMetresPerSecond, fromBearing } = air as {
    speedMetresPerSecond?: unknown;
    fromBearing?: unknown;
  };
  if (typeof speedMetresPerSecond !== 'number' || typeof fromBearing !== 'number') return null;
  // `wind` normalises a bearing into [0, 360); one stored outside it was not written here.
  if (!(fromBearing >= 0 && fromBearing < 360)) return null;
  try {
    return validWind(speedMetresPerSecond, fromBearing);
  } catch (error) {
    if (error instanceof UnitError) return null;
    throw error;
  }
}

/**
 * A ride's races with AI bots (#2710, ADR 0071 D-4.4), each read by
 * `@onyourleft/domain` §`readLapRaceModelRecord`, whole or not at all.
 * ⚠️ **A record that does not read is dropped, never the ride**, as a room
 * race is: it is the record of a race beside the ride, and the ride is worth
 * more. `undefined` when none reads.
 */
export function lapRacesOf(value: unknown): readonly LapRaceModelRecord[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const read = (value as readonly unknown[])
    .map(readLapRaceModelRecord)
    .filter((record): record is LapRaceModelRecord => record !== undefined);
  return read.length === 0 ? undefined : read;
}

/**
 * A ride's group ride (#3303, ADR 0101), or `undefined` when there is none or
 * it does not read — dropped WHOLE, never the ride, as the AI pacer's log is:
 * an entry missing from the middle of the log would be a different ride. The
 * log is in time order, of at most `GROUP_RIDE_LOG_MOST` entries, and every
 * word in it is one of `@onyourleft/domain`'s own. The rider's presses
 * (#3307) are read the same way, in time order and from their closed list,
 * and a fact whose presses do not read is dropped whole too: the line
 * replays from them. Its corrections (#3383) are read the same way again,
 * and an empty list is kept as one: it says there were none, where an absent
 * one says nothing is known. So is one whose walkthrough mark (#3425) is not
 * `true`.
 */
export function groupRideOf(value: unknown): GroupRideFact | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const {
    version,
    kind,
    seed,
    startedAt,
    ridden,
    riddenDistance,
    targetSpeed,
    bots,
    log,
    logCut,
    presses,
    level,
    fadedAt,
    corrections,
    walkthrough,
    riderPullSeconds,
  } = value as {
    kind?: unknown;
    walkthrough?: unknown;
    riderPullSeconds?: unknown;
    level?: unknown;
    fadedAt?: unknown;
    presses?: unknown;
    corrections?: unknown;
    ridden?: unknown;
    riddenDistance?: unknown;
    version?: unknown;
    seed?: unknown;
    startedAt?: unknown;
    targetSpeed?: unknown;
    bots?: unknown;
    log?: unknown;
    logCut?: unknown;
  };
  if (typeof version !== 'number' || !Number.isSafeInteger(version) || version < 1)
    return undefined;
  // #3420: absent is a no-drop ride; a kind from outside the list does not read.
  if (kind !== undefined && !isGroupRideKind(kind)) return undefined;
  // #3425: the walkthrough is ridden on a line of its own, so a mark that does
  // not read is a ride that would not replay: dropped whole, as a bad press is.
  if (walkthrough !== undefined && walkthrough !== true) return undefined;
  // #3700: the pull the line was set up with, in a press's range; the line replays from it.
  if (
    riderPullSeconds !== undefined &&
    (typeof riderPullSeconds !== 'number' ||
      !Number.isFinite(riderPullSeconds) ||
      riderPullSeconds < GROUP_RIDE_PULL_SECONDS_LEAST ||
      riderPullSeconds > GROUP_RIDE_PULL_SECONDS_MOST)
  )
    return undefined;
  if (typeof seed !== 'number' || !Number.isSafeInteger(seed) || seed < 0) return undefined;
  // Any sign: below nought for a recording begun part-way through the group ride.
  if (typeof startedAt !== 'number' || !Number.isFinite(startedAt)) return undefined;
  if (typeof targetSpeed !== 'number' || !Number.isFinite(targetSpeed) || !(targetSpeed > 0))
    return undefined;
  // A line holds the rider and its bots.
  if (
    typeof bots !== 'number' ||
    !Number.isSafeInteger(bots) ||
    bots < ROTATION_LINE_LEAST - 1 ||
    bots > ROTATION_LINE_MOST - 1
  )
    return undefined;
  if (!Array.isArray(log) || log.length === 0 || log.length > GROUP_RIDE_LOG_MOST) return undefined;
  const read: GroupRideLogEntry[] = [];
  for (const each of log as unknown[]) {
    if (typeof each !== 'object' || each === null) return undefined;
    const { at, phase, role, groupSpeed } = each as {
      at?: unknown;
      phase?: unknown;
      role?: unknown;
      groupSpeed?: unknown;
    };
    if (typeof at !== 'number' || !Number.isFinite(at) || at < (read.at(-1)?.at ?? 0))
      return undefined;
    if (!LINE_PHASES.includes(phase as LinePhase)) return undefined;
    if (!RIDER_ROLES.includes(role as RiderRole)) return undefined;
    if (typeof groupSpeed !== 'number' || !Number.isFinite(groupSpeed) || groupSpeed < 0)
      return undefined;
    read.push({ at, phase: phase as LinePhase, role: role as RiderRole, groupSpeed });
  }
  // #3310: where the last entry ends, on the group's clock; never before it begins.
  if (
    ridden !== undefined &&
    (typeof ridden !== 'number' || !Number.isFinite(ridden) || ridden < (read.at(-1)?.at ?? 0))
  )
    return undefined;
  // #3449: the metres ridden with the group, to `ridden`; never below nought.
  if (
    riddenDistance !== undefined &&
    (typeof riddenDistance !== 'number' || !Number.isFinite(riddenDistance) || riddenDistance < 0)
  )
    return undefined;
  const pressed: GroupRidePress[] = [];
  if (presses !== undefined) {
    if (!Array.isArray(presses) || presses.length > GROUP_RIDE_LOG_MOST) return undefined;
    for (const each of presses as unknown[]) {
      if (typeof each !== 'object' || each === null) return undefined;
      const { at, press, seconds, targetSpeed, takenAt } = each as {
        at?: unknown;
        press?: unknown;
        seconds?: unknown;
        targetSpeed?: unknown;
        takenAt?: unknown;
      };
      if (typeof at !== 'number' || !Number.isFinite(at) || at < (pressed.at(-1)?.at ?? 0))
        return undefined;
      const kind = GROUP_RIDE_PRESSES.find((known) => known === press);
      if (kind === undefined) return undefined;
      // #3424: a target press has the target it set, above nought, and when it
      // was taken, never before it was made; no other press has either.
      const target = GROUP_RIDE_TARGET_PRESSES.find((known) => known === kind);
      if (target !== undefined) {
        if (
          seconds !== undefined ||
          typeof targetSpeed !== 'number' ||
          !Number.isFinite(targetSpeed) ||
          !(targetSpeed > 0) ||
          typeof takenAt !== 'number' ||
          !Number.isFinite(takenAt) ||
          takenAt < at
        )
          return undefined;
        pressed.push({ at, press: target, targetSpeed, takenAt });
        continue;
      }
      if (targetSpeed !== undefined || takenAt !== undefined) return undefined;
      // #3631: a pull length has its seconds, in range, and no other press has any.
      if (kind === 'pull-length') {
        if (
          typeof seconds !== 'number' ||
          !Number.isFinite(seconds) ||
          seconds < GROUP_RIDE_PULL_SECONDS_LEAST ||
          seconds > GROUP_RIDE_PULL_SECONDS_MOST
        )
          return undefined;
        pressed.push({ at, press: kind, seconds });
      } else if (kind === 'pull-off' || kind === 'sit-in' || kind === 'sit-out') {
        if (seconds !== undefined) return undefined;
        pressed.push({ at, press: kind });
      }
    }
  }
  // #3422: the coaching, each part left out on its own where it does not
  // read, never the fact: the line does not replay from it.
  const coached = CUE_LEVELS.find((known) => known === level);
  const faded =
    typeof fadedAt === 'number' &&
    Number.isFinite(fadedAt) &&
    fadedAt >= 0 &&
    (coached === undefined || coached === 'learn')
      ? fadedAt
      : undefined;
  // #3383: absent for a fact kept before the field, whose corrections are not
  // known; an empty list is a ride with none, and is kept as one.
  let corrected: GroupRideCorrection[] | undefined;
  if (corrections !== undefined) {
    if (!Array.isArray(corrections) || corrections.length > GROUP_RIDE_LOG_MOST) return undefined;
    corrected = [];
    for (const each of corrections as unknown[]) {
      if (typeof each !== 'object' || each === null) return undefined;
      const { at, kind, quiet } = each as { at?: unknown; kind?: unknown; quiet?: unknown };
      if (typeof at !== 'number' || !Number.isFinite(at) || at < (corrected.at(-1)?.at ?? 0))
        return undefined;
      const known = CUE_CORRECTION_KINDS.find((word) => word === kind);
      if (known === undefined || typeof quiet !== 'boolean') return undefined;
      corrected.push({ at, kind: known, quiet });
    }
  }
  return {
    version,
    ...(kind === undefined ? {} : { kind }),
    seed,
    startedAt,
    ...(typeof ridden === 'number' ? { ridden } : {}),
    ...(typeof riddenDistance === 'number' ? { riddenDistance } : {}),
    targetSpeed,
    bots,
    log: read,
    ...(logCut === true ? { logCut: true as const } : {}),
    ...(pressed.length === 0 ? {} : { presses: pressed }),
    ...(walkthrough === true ? { walkthrough: true as const } : {}),
    ...(typeof riderPullSeconds === 'number' ? { riderPullSeconds } : {}),
    ...(coached === undefined ? {} : { level: coached }),
    ...(faded === undefined ? {} : { fadedAt: faded }),
    ...(corrected === undefined ? {} : { corrections: corrected }),
  };
}

/**
 * A ride's draft spans (#2451), or `undefined` when there are none or the
 * list does not read — dropped WHOLE, never the ride, as a ride's workout
 * blocks are: a span missing from the middle would leave an effort ridden in
 * it unmarked. Each span is two finite instants, `to` not before `from`.
 */
export function draftSpansOf(value: unknown): readonly DraftSpan[] | undefined {
  if (!Array.isArray(value) || value.length === 0) return undefined;
  const spans: DraftSpan[] = [];
  for (const each of value as unknown[]) {
    if (typeof each !== 'object' || each === null) return undefined;
    const { from, to } = each as { from?: unknown; to?: unknown };
    if (typeof from !== 'number' || typeof to !== 'number') return undefined;
    if (!Number.isFinite(from) || !Number.isFinite(to) || to < from) return undefined;
    spans.push({ from: unixSeconds(from), to: unixSeconds(to) });
  }
  return spans;
}

/**
 * A ride's draft strength (#4591), or `undefined` when there is none or it
 * does not read — dropped, never the ride: two whole percents from 0 to 100,
 * the lowest not above the highest, and nothing else.
 */
export function draftStrengthOf(value: unknown): DraftStrengthFact | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const { minimumPercent, maximumPercent } = value as Record<string, unknown>;
  const percent = (each: unknown): each is number =>
    typeof each === 'number' && Number.isInteger(each) && each >= 0 && each <= 100;
  if (!percent(minimumPercent) || !percent(maximumPercent)) return undefined;
  if (minimumPercent > maximumPercent) return undefined;
  return { minimumPercent, maximumPercent };
}

/**
 * A room's id as the client takes one (`apps/web` §`instance-transport.ts`
 * `isRoomId`): an instance's own are 32 hex characters, an operator's may be
 * any short name of letters, digits, `_` and `-`.
 */
const ROOM_ID = /^[A-Za-z0-9_-]{1,128}$/;

/** A place or a count: a whole number of at least `minimum`, `null`, or `undefined` for neither. */
function placeOrNull(value: unknown, minimum: number): number | null | undefined {
  if (value === null) return null;
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum
    ? value
    : undefined;
}

/** A race as it is written: @see RoomRaceFact. Shared with a recording's header. */
export interface PersistedRoomRace {
  roomId: string;
  place: number | null;
  finishers: number | null;
  crossedTheLine?: true;
  placeAcross?: number;
  across?: number;
}

/** Field by field, so a key that is not the fact's is never written. */
export function toPersistedRoomRace(race: RoomRaceFact): PersistedRoomRace {
  return {
    roomId: race.roomId,
    place: race.place,
    finishers: race.finishers,
    ...(race.crossedTheLine === true ? { crossedTheLine: true as const } : {}),
    ...acrossOf(race),
  };
}

/** A race's place among the riders across (#1364): both, or nothing. */
function acrossOf(race: RoomRaceFact): { placeAcross?: number; across?: number } {
  return race.placeAcross === undefined || race.across === undefined
    ? {}
    : { placeAcross: race.placeAcross, across: race.across };
}

/**
 * One race as it is kept — #785: the fact whole, or `undefined` when it does
 * not read. ⚠️ **Never a throw**: like a re-plan record, a race that does not
 * read (a later build's, or edited by hand) is dropped, and the ride — or the
 * recording's header — is written and read all the same.
 */
function raceOf(value: unknown): RoomRaceFact | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const race = value as {
    roomId?: unknown;
    place?: unknown;
    finishers?: unknown;
    crossedTheLine?: unknown;
    placeAcross?: unknown;
    across?: unknown;
  };
  if (typeof race.roomId !== 'string' || !ROOM_ID.test(race.roomId)) return undefined;
  const place = placeOrNull(race.place, 1);
  const finishers = placeOrNull(race.finishers, 0);
  if (place === undefined || finishers === undefined) return undefined;
  // A place is a place in the order: never past its end, never without one.
  if (place !== null && (finishers === null || place > finishers)) return undefined;
  // Crossing the line is said only where the room's order was not heard: once
  // it is, the order is the room's word on who finished (#1360's review, N2).
  if (race.crossedTheLine !== undefined && (race.crossedTheLine !== true || finishers !== null)) {
    return undefined;
  }
  // #1364: a place among the riders across, said only of a rider across the
  // line before the order came, and only with how many were across — both or
  // neither, and never a place past that count.
  if (race.placeAcross !== undefined || race.across !== undefined) {
    const placeAcross = placeOrNull(race.placeAcross, 1);
    const across = placeOrNull(race.across, 1);
    if (
      race.crossedTheLine !== true ||
      typeof placeAcross !== 'number' ||
      typeof across !== 'number' ||
      placeAcross > across
    ) {
      return undefined;
    }
  }
  return {
    roomId: race.roomId,
    place,
    finishers,
    ...(race.crossedTheLine === true ? { crossedTheLine: true as const } : {}),
    ...(typeof race.placeAcross === 'number' && typeof race.across === 'number'
      ? { placeAcross: race.placeAcross, across: race.across }
      : {}),
  };
}

/**
 * A ride's or a recording's races as they are kept — each that reads, in
 * order, or `undefined` for none. ⚠️ **Never a throw**, for {@link raceOf}'s
 * reason: a list that is not a list is no races, and a race in it that does not
 * read is dropped and the others kept.
 */
export function racesOf(value: unknown): readonly RoomRaceFact[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const races = (value as unknown[]).flatMap((each) => {
    const race = raceOf(each);
    return race === undefined ? [] : [race];
  });
  return races.length === 0 ? undefined : races;
}

/**
 * A ride's re-plan records as they are kept: each one that reads, in order,
 * and a count of those that did not. Used on the way in and on the way out,
 * so a record no build can read is skipped at both and stops neither.
 * Whatever is not a list holds no record, and is counted as one.
 *
 * It names nothing of an unreadable record: not its text, not its place.
 */
export function replanRecordsOf(
  replans: unknown,
  droppedBefore: unknown,
): { readonly replans?: readonly ReplanRecord[]; readonly replansDropped?: number } {
  const before =
    typeof droppedBefore === 'number' && Number.isSafeInteger(droppedBefore) && droppedBefore > 0
      ? droppedBefore
      : 0;
  if (replans === undefined) {
    return before === 0 ? {} : { replansDropped: before };
  }
  const listed: readonly unknown[] = Array.isArray(replans) ? replans : [replans];
  const read = listed.flatMap((each) => {
    const record = readReplanRecord(each);
    return record === undefined ? [] : [record];
  });
  const dropped = before + (listed.length - read.length);
  return {
    // The key stays for a ride that had records, even when none could be read.
    replans: read,
    ...(dropped === 0 ? {} : { replansDropped: dropped }),
  };
}

/** @throws {StoreDecodeError} */
function fromPersistedRideFacts(row: unknown): RideFacts {
  if (typeof row !== 'object' || row === null || Array.isArray(row)) {
    throw new StoreDecodeError('activity.rideFacts: expected an object');
  }
  const facts = row as PersistedRideFacts;
  const best = facts.bestPower;
  if (best !== undefined && !Array.isArray(best)) {
    throw new StoreDecodeError('activity.rideFacts.bestPower: expected a list');
  }
  // ⚠️ Never a throw: an unreadable re-plan record must not make the ride
  // unreadable. @see replanRecordsOf
  const replans = replanRecordsOf(facts.replans, facts.replansDropped);
  // #785: never a throw either. @see racesOf
  const races = racesOf(facts.races);
  // #1319: never a throw either. @see workoutBlockFactsOf
  const workoutBlocks = workoutBlockFactsOf(facts.workoutBlocks);
  // #3670: never a throw either, and never the blocks. @see workoutThresholdOf
  const workoutThreshold = workoutThresholdOf(facts.workoutThreshold);
  // #2451: never a throw either. @see draftSpansOf
  const draftSpans = draftSpansOf(facts.draftSpans);
  // #4591: nor here. @see draftStrengthOf
  const draftStrength = draftStrengthOf(facts.draftStrength);
  // #2710: never a throw either. @see lapRacesOf
  const lapRaces = lapRacesOf(facts.lapRaces);
  // #2712: never a throw either. @see pacerModelOf
  const pacerModel = pacerModelOf(facts.pacerModel);
  // #3303: never a throw either. @see groupRideOf
  const groupRide = groupRideOf(facts.groupRide);
  // #3834: never a throw either. @see thresholdTestFactOf
  const thresholdTest = thresholdTestFactOf(facts.thresholdTest);
  return {
    ...(facts.ascent === undefined
      ? {}
      : {
          ascent: decoded(
            'activity.rideFacts.ascent',
            decodedNumber('activity.rideFacts.ascent', facts.ascent),
            metres,
          ),
        }),
    ...(best === undefined
      ? {}
      : {
          bestPower: best.map((each: unknown) => {
            if (typeof each !== 'object' || each === null) {
              throw new StoreDecodeError('activity.rideFacts.bestPower: expected an object');
            }
            const entry = each as { duration?: unknown; power?: unknown };
            return {
              duration: decoded(
                'activity.rideFacts.bestPower.duration',
                decodedNumber('activity.rideFacts.bestPower.duration', entry.duration),
                seconds,
              ),
              power: decoded(
                'activity.rideFacts.bestPower.power',
                decodedNumber('activity.rideFacts.bestPower.power', entry.power),
                watts,
              ),
            };
          }),
        }),
    ...(facts.workoutFinished === undefined
      ? {}
      : {
          workoutFinished: decodedBoolean(
            'activity.rideFacts.workoutFinished',
            facts.workoutFinished,
          ),
        }),
    ...(facts.ghostRaced === undefined
      ? {}
      : { ghostRaced: decodedBoolean('activity.rideFacts.ghostRaced', facts.ghostRaced) }),
    ...replans,
    ...(races === undefined ? {} : { races }),
    ...(workoutBlocks === undefined ? {} : { workoutBlocks }),
    ...(workoutThreshold === undefined ? {} : { workoutThreshold }),
    ...(facts.drafted === undefined
      ? {}
      : { drafted: decodedBoolean('activity.rideFacts.drafted', facts.drafted) }),
    ...(draftSpans === undefined ? {} : { draftSpans }),
    ...(draftStrength === undefined ? {} : { draftStrength }),
    ...(lapRaces === undefined ? {} : { lapRaces }),
    ...(pacerModel === undefined ? {} : { pacerModel }),
    ...(groupRide === undefined ? {} : { groupRide }),
    ...(facts.openWorld === undefined
      ? {}
      : { openWorld: decodedBoolean('activity.rideFacts.openWorld', facts.openWorld) }),
    ...(thresholdTest === undefined ? {} : { thresholdTest }),
  };
}

/** @throws {StoreDecodeError} for an energy that is not one, or a basis that is not one of the three. */
function decodedCalories(stored: unknown): ActivityCalories {
  const { energy, basis } = (typeof stored === 'object' && stored !== null ? stored : {}) as {
    energy?: unknown;
    basis?: unknown;
  };
  if (!ACTIVITY_CALORIES_BASES.includes(basis as ActivityCaloriesBasis)) {
    throw new StoreDecodeError('activity.calories.basis: must be power, heart-rate or file');
  }
  return {
    energy: decoded(
      'activity.calories.energy',
      decodedNumber('activity.calories.energy', energy),
      kilocalories,
    ),
    basis: basis as ActivityCaloriesBasis,
  };
}

/** @throws {StoreDecodeError} */
export function fromPersistedActivity(row: PersistedActivity): ActivityRecord {
  const averagePower = decodedOptionalPower('activity.averagePower', row.averagePower);
  const originalFile = originalFileOf(row);
  // Re-branded on the way out rather than cast, for the reason
  // `fromPersistedWorkout` gives: a row is untyped until something checks it,
  // and an id that reached the database as the wrong kind of string is exactly
  // what a ghost lookup would then query with.
  // #4351: a built-in course's id too — a circuit's, a level's or a
  // preset's — which `routeId` refuses because no saved route may carry one.
  const linkedRoute =
    row.routeId === undefined
      ? undefined
      : decodedId('activity.routeId', row.routeId, ridableRouteId);
  const record: ActivityRecord = {
    id: decodedId('activity.id', row.id, activityId),
    athleteId: decodedId('activity.athleteId', row.athleteId, athleteId),
    name: decodedString('activity.name', row.name),
    startedAt: decoded(
      'activity.startedAt',
      decodedNumber('activity.startedAt', row.startedAt),
      unixSeconds,
    ),
    startedAtTimeZone: decodedString('activity.startedAtTimeZone', row.startedAtTimeZone),
    elapsedTime: decoded(
      'activity.elapsedTime',
      decodedNumber('activity.elapsedTime', row.elapsedTime),
      seconds,
    ),
    movingTime: decoded(
      'activity.movingTime',
      decodedNumber('activity.movingTime', row.movingTime),
      seconds,
    ),
    distance: decoded(
      'activity.distance',
      decodedNumber('activity.distance', row.distance),
      metres,
    ),
    // Not defaulted on read. The default belongs at creation (ADR 0004
    // decision A); coercing an unrecognised stored value to `private` here
    // would hide corruption in the one field whose corruption matters most.
    visibility: decodedBy('activity.visibility', row.visibility, parseVisibility),
    hasPosition: decodedBoolean('activity.hasPosition', row.hasPosition),
    // Not defaulted on read either, for `visibility`'s reason one field up:
    // version 15's migration wrote `false` onto every row, so a row without a
    // boolean here is corrupt, and reading it as "off" would hide that — while
    // reading it as "on" would race somebody who never agreed (#793).
    mayBeRaced: decodedBoolean('activity.mayBeRaced', row.mayBeRaced),
    createdAt: decoded(
      'activity.createdAt',
      decodedNumber('activity.createdAt', row.createdAt),
      unixSeconds,
    ),
    ...(linkedRoute === undefined ? {} : { routeId: linkedRoute }),
    ...(averagePower === undefined
      ? {}
      : { averagePower: decoded('activity.averagePower', averagePower, watts) }),
    // #2433. Absent stays absent: a ride saved before it has no estimate, and a
    // reader that invented one would be lying about the disk. Present is
    // validated on the same terms as every other field.
    ...(row.calories === undefined ? {} : { calories: decodedCalories(row.calories) }),
    // Absent stays absent, on `fromPersistedAthlete`'s reasoning: a row written
    // before #77 genuinely has no load summary, and a reader that invented one
    // would be lying about the disk. `apps/web` offers to compute the missing
    // ones rather than pretending they are there.
    ...(row.effortWeightedPower === undefined
      ? {}
      : {
          effortWeightedPower: decoded(
            'activity.effortWeightedPower',
            decodedNumber('activity.effortWeightedPower', row.effortWeightedPower),
            watts,
          ),
        }),
    ...(row.effortWeightedHeartRate === undefined
      ? {}
      : {
          effortWeightedHeartRate: decoded(
            'activity.effortWeightedHeartRate',
            decodedNumber('activity.effortWeightedHeartRate', row.effortWeightedHeartRate),
            beatsPerMinute,
          ),
        }),
    ...(row.loadCoveredTime === undefined
      ? {}
      : {
          loadCoveredTime: decoded(
            'activity.loadCoveredTime',
            decodedNumber('activity.loadCoveredTime', row.loadCoveredTime),
            seconds,
          ),
        }),
    ...(originalFile === undefined ? {} : { originalFile }),
    // #947. Absent stays absent: a ride nothing has worked out yet.
    ...(row.rideFacts === undefined ? {} : { rideFacts: fromPersistedRideFacts(row.rideFacts) }),
  };
  return record;
}

// --- Lap --------------------------------------------------------------------

export function toPersistedLap(record: LapRecord): PersistedLap {
  const row: PersistedLap = {
    id: record.id,
    activityId: record.activityId,
    athleteId: record.athleteId,
    ordinal: record.ordinal,
    startedAt: record.startedAt,
    elapsedTime: record.elapsedTime,
    movingTime: record.movingTime,
    distance: record.distance,
  };
  if (record.averagePower !== undefined) {
    row.averagePower = record.averagePower;
  }
  if (record.maxPower !== undefined) {
    row.maxPower = record.maxPower;
  }
  if (record.averageHeartRate !== undefined) {
    row.averageHeartRate = record.averageHeartRate;
  }
  if (record.maxHeartRate !== undefined) {
    row.maxHeartRate = record.maxHeartRate;
  }
  if (record.averageCadence !== undefined) {
    row.averageCadence = record.averageCadence;
  }
  if (record.ascent !== undefined) {
    row.ascent = record.ascent;
  }
  if (record.partial === true) {
    row.partial = true;
  }
  return row;
}

/**
 * One of a lap's optional figures, decoded through its unit — #1312. Absent
 * stays absent; a present value that its unit refuses is a decode error that
 * names the field.
 */
function optionalLapFigure<Key extends string, Value>(
  key: Key,
  value: unknown,
  construct: (value: number) => Value,
): Partial<Record<Key, Value>> {
  if (value === undefined) {
    return {};
  }
  const field = `lap.${key}`;
  return { [key]: decoded(field, decodedNumber(field, value), construct) } as Partial<
    Record<Key, Value>
  >;
}

/** @throws {StoreDecodeError} */
export function fromPersistedLap(row: PersistedLap): LapRecord {
  const averagePower = decodedOptionalPower('lap.averagePower', row.averagePower);
  return {
    id: decodedId('lap.id', row.id, lapId),
    activityId: decodedId('lap.activityId', row.activityId, activityId),
    athleteId: decodedId('lap.athleteId', row.athleteId, athleteId),
    ordinal: decodedNumber('lap.ordinal', row.ordinal),
    startedAt: decoded('lap.startedAt', decodedNumber('lap.startedAt', row.startedAt), unixSeconds),
    elapsedTime: decoded(
      'lap.elapsedTime',
      decodedNumber('lap.elapsedTime', row.elapsedTime),
      seconds,
    ),
    movingTime: decoded('lap.movingTime', decodedNumber('lap.movingTime', row.movingTime), seconds),
    distance: decoded('lap.distance', decodedNumber('lap.distance', row.distance), metres),
    ...(averagePower === undefined
      ? {}
      : { averagePower: decoded('lap.averagePower', averagePower, watts) }),
    ...optionalLapFigure('maxPower', row.maxPower, watts),
    ...optionalLapFigure('averageHeartRate', row.averageHeartRate, beatsPerMinute),
    ...optionalLapFigure('maxHeartRate', row.maxHeartRate, beatsPerMinute),
    ...optionalLapFigure('averageCadence', row.averageCadence, revolutionsPerMinute),
    ...optionalLapFigure('ascent', row.ascent, metres),
    // Only `true` is a part lap; anything else stored there is a whole one.
    ...(row.partial === true ? { partial: true as const } : {}),
  };
}

// --- Privacy zone -----------------------------------------------------------

export function toPersistedPrivacyZone(record: PrivacyZoneRecord): PersistedPrivacyZone {
  return {
    id: record.id,
    athleteId: record.athleteId,
    latitude: record.centre.latitude,
    longitude: record.centre.longitude,
    radius: record.radius,
    label: record.label,
    createdAt: record.createdAt,
  };
}

/**
 * @throws {StoreDecodeError}
 *
 * Note what the error messages here do **not** say. ADR 0004 decision D puts
 * location values out of scope for error text, and a privacy-zone centre is the
 * most sensitive coordinate this program holds — it is a home address the
 * athlete asked to be hidden. `decoded` reports the field name and the domain
 * constructor's own message ("latitude in degrees must be between -90 and 90"),
 * never the value.
 *
 * ⚠️ **That sentence was aspirational until #104 and this comment claimed it as
 * fact.** `decoded` propagates the cause's message verbatim, and until #104 the
 * domain guard ended it with `, received 151.2093` — so a transposed or
 * corrupted zone centre was echoed into a `StoreDecodeError`, which is a
 * console line, a crash report and a bug tracker. The redaction now happens in
 * `@onyourleft/domain`, where every caller inherits it. What holds it there is
 * `records.test.ts`, which asserts that no digit run in this message is
 * anything but a bound of the constraint — the assertion the previous version
 * of that test could not make, because it checked only for a value that was
 * never in the string.
 */
export function fromPersistedPrivacyZone(row: PersistedPrivacyZone): PrivacyZoneRecord {
  const latitude = decoded(
    'privacyZone.centre.latitude',
    decodedNumber('privacyZone.centre.latitude', row.latitude),
    degreesLatitude,
  );
  const longitude = decoded(
    'privacyZone.centre.longitude',
    decodedNumber('privacyZone.centre.longitude', row.longitude),
    degreesLongitude,
  );
  return {
    id: decodedId('privacyZone.id', row.id, privacyZoneId),
    athleteId: decodedId('privacyZone.athleteId', row.athleteId, athleteId),
    centre: geographicPosition(latitude, longitude),
    radius: decoded('privacyZone.radius', decodedNumber('privacyZone.radius', row.radius), metres),
    label: decodedString('privacyZone.label', row.label),
    createdAt: decoded(
      'privacyZone.createdAt',
      decodedNumber('privacyZone.createdAt', row.createdAt),
      unixSeconds,
    ),
  };
}

// --- Segments (#64) ---------------------------------------------------------

/** Every value {@link ElevationSource} admits, so a typo on disk is rejected. */
const ELEVATION_SOURCES: readonly string[] = ['device', 'dem', 'none'];

/** Every value {@link SegmentSport} admits. @see ELEVATION_SOURCES */
const SEGMENT_SPORTS: readonly string[] = ['ride', 'run'];

function decodedMember<T extends string>(
  field: string,
  value: unknown,
  allowed: readonly string[],
): T {
  const text = decodedString(field, value);
  if (!allowed.includes(text)) {
    throw new StoreDecodeError(`${field}: expected one of ${allowed.join(', ')}, found ${text}`);
  }
  return text as T;
}

export function toPersistedSegment(record: SegmentRecord): PersistedSegment {
  return {
    id: record.id,
    createdBy: record.createdBy,
    name: record.name,
    sport: record.sport,
    latitudes: record.geometry.map((point) => point.latitude),
    longitudes: record.geometry.map((point) => point.longitude),
    startLatitude: record.start.position.latitude,
    startLongitude: record.start.position.longitude,
    startBearing: record.start.bearing,
    startRadius: record.start.radius,
    endLatitude: record.end.position.latitude,
    endLongitude: record.end.position.longitude,
    endBearing: record.end.bearing,
    endRadius: record.end.radius,
    bearingToleranceDegrees: record.bearingToleranceDegrees,
    distance: record.distance,
    ...(record.elevationGain === undefined ? {} : { elevationGain: record.elevationGain }),
    ...(record.averageGrade === undefined ? {} : { averageGrade: record.averageGrade }),
    ...(record.maximumGrade === undefined ? {} : { maximumGrade: record.maximumGrade }),
    elevationSource: record.elevationSource,
    ...(record.elevationResolutionMetres === undefined
      ? {}
      : { elevationResolutionMetres: record.elevationResolutionMetres }),
    visibility: record.visibility,
    createdAt: record.createdAt,
  };
}

/**
 * @throws {StoreDecodeError} naming the field, for anything on disk this
 * package cannot turn back into a segment — including the two geometry arrays
 * disagreeing in length, which is what a partial write looks like.
 *
 * ⚠️ **No message here names a coordinate value**, per ADR 0004 decision D.
 * `decoded` rewrites a `UnitError` and `@onyourleft/domain` already redacts the
 * value for a latitude or a longitude; the length mismatch below names two
 * lengths, which are counts rather than positions.
 */
export function fromPersistedSegment(row: PersistedSegment): SegmentRecord {
  const latitudes = decodedNumberArray('segment.latitudes', row.latitudes);
  const longitudes = decodedNumberArray('segment.longitudes', row.longitudes);
  if (latitudes.length !== longitudes.length) {
    throw new StoreDecodeError(
      `segment.geometry: ${String(latitudes.length)} latitudes for ` +
        `${String(longitudes.length)} longitudes`,
    );
  }

  const geometry = latitudes.map((latitude, index) =>
    positionAt('segment.geometry', latitude, longitudes[index] ?? Number.NaN),
  );

  return {
    id: decodedId('segment.id', row.id, segmentId),
    createdBy: decodedId('segment.createdBy', row.createdBy, athleteId),
    name: decodedString('segment.name', row.name),
    sport: decodedMember('segment.sport', row.sport, SEGMENT_SPORTS),
    geometry,
    start: endpointOf(
      'segment.start',
      row.startLatitude,
      row.startLongitude,
      row.startBearing,
      row.startRadius,
    ),
    end: endpointOf(
      'segment.end',
      row.endLatitude,
      row.endLongitude,
      row.endBearing,
      row.endRadius,
    ),
    bearingToleranceDegrees: decodedNumber(
      'segment.bearingToleranceDegrees',
      row.bearingToleranceDegrees,
    ),
    distance: decoded('segment.distance', decodedNumber('segment.distance', row.distance), metres),
    ...(row.elevationGain === undefined
      ? {}
      : {
          elevationGain: decoded(
            'segment.elevationGain',
            decodedNumber('segment.elevationGain', row.elevationGain),
            metres,
          ),
        }),
    ...(row.averageGrade === undefined
      ? {}
      : {
          averageGrade: decoded(
            'segment.averageGrade',
            decodedNumber('segment.averageGrade', row.averageGrade),
            gradePercent,
          ),
        }),
    ...(row.maximumGrade === undefined
      ? {}
      : {
          maximumGrade: decoded(
            'segment.maximumGrade',
            decodedNumber('segment.maximumGrade', row.maximumGrade),
            gradePercent,
          ),
        }),
    elevationSource: decodedMember(
      'segment.elevationSource',
      row.elevationSource,
      ELEVATION_SOURCES,
    ),
    ...(row.elevationResolutionMetres === undefined
      ? {}
      : {
          elevationResolutionMetres: decodedNumber(
            'segment.elevationResolutionMetres',
            row.elevationResolutionMetres,
          ),
        }),
    visibility: decodedBy('segment.visibility', row.visibility, parseVisibility),
    createdAt: decoded(
      'segment.createdAt',
      decodedNumber('segment.createdAt', row.createdAt),
      unixSeconds,
    ),
  };
}

function decodedNumberArray(field: string, value: unknown): number[] {
  if (!Array.isArray(value)) {
    throw new StoreDecodeError(`${field}: expected an array, found ${typeof value}`);
  }
  return (value as unknown[]).map((entry, index) =>
    decodedNumber(`${field}[${String(index)}]`, entry),
  );
}

function positionAt(field: string, latitude: number, longitude: number): GeographicPosition {
  return geographicPosition(
    decoded(`${field}.latitude`, latitude, degreesLatitude),
    decoded(`${field}.longitude`, longitude, degreesLongitude),
  );
}

function endpointOf(
  field: string,
  latitude: unknown,
  longitude: unknown,
  bearing: unknown,
  radius: unknown,
): SegmentEndpointRecord {
  return {
    position: positionAt(
      field,
      decodedNumber(`${field}.latitude`, latitude),
      decodedNumber(`${field}.longitude`, longitude),
    ),
    bearing: decoded(
      `${field}.bearing`,
      decodedNumber(`${field}.bearing`, bearing),
      degreesBearing,
    ),
    radius: decoded(`${field}.radius`, decodedNumber(`${field}.radius`, radius), metres),
  };
}

// --- Routes (#89) ------------------------------------------------------------

export function toPersistedWorkout(record: WorkoutRecord): PersistedWorkout {
  return {
    id: record.id,
    createdBy: record.createdBy,
    name: record.name,
    // Absent rather than an empty string, so that a row written before this
    // field existed and a workout that genuinely has no description read back
    // identically. Writing `undefined` into the row instead would be a key
    // holding nothing, which `fromPersistedWorkout` would then have to tell
    // apart from a key that is not there.
    ...(record.workout.description === undefined
      ? {}
      : { description: record.workout.description }),
    // Spread each block so the row holds plain data rather than whatever object
    // the caller happened to build. A branded number is a number at runtime, so
    // nothing is lost — and structured clone would reject anything that was not
    // plain anyway, at write time, where the failure is unattributable.
    blocks: record.workout.blocks.map((block) => ({ ...block })),
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

/**
 * @throws {StoreDecodeError} naming the field, for anything on disk this
 * package cannot turn back into a workout.
 *
 * ⚠️ **The decoded workout goes back through `validateWorkout`, and that is the
 * load-bearing line in this function.** Every other decoder in this file
 * reconstructs a record that will be *displayed*; this one reconstructs the
 * blocks that become `setTargetPower` writes against a machine applying
 * resistance to somebody pedalling. A row with `target: 88` where `0.88` was
 * meant is a plausible-looking number that asks a trainer for 88 times
 * threshold, and only the constructor's own guard tells the two apart. A
 * decoder that trusted the row would move that guard from "always" to "only on
 * the way in", which is the one direction it must not move.
 *
 * A `WorkoutError` from that validation is rewritten as a `StoreDecodeError`,
 * because from a caller's point of view this is a bad row and not a bad
 * argument — and its message is carried through, since a workout's numbers are
 * durations and fractions rather than coordinates, so ADR 0004 decision D does
 * not bite.
 */
export function fromPersistedWorkout(row: PersistedWorkout): WorkoutRecord {
  const blocks = row.blocks;
  if (!Array.isArray(blocks)) {
    throw new StoreDecodeError('workout.blocks: expected an array');
  }
  // `validateWorkout` reads each block's kind, so it is given no `null`.
  if (blocks.some((block: unknown) => typeof block !== 'object' || block === null)) {
    throw new StoreDecodeError('workout.blocks: expected a block in every place');
  }
  const name = decodedString('workout.name', row.name);
  // Faithful: absent stays absent. A decoder that substituted an empty string
  // would be lying about what is on disk, which is the rule
  // `fromPersistedAthlete` follows for an optional threshold and this follows
  // for the same reason.
  const description =
    row.description === undefined
      ? {}
      : { description: decodedString('workout.description', row.description) };
  const workout: Workout = { name, ...description, blocks: blocks as WorkoutBlock[] };
  try {
    validateWorkout(workout);
  } catch (error) {
    if (error instanceof WorkoutError) {
      throw new StoreDecodeError(`workout.blocks: ${error.message}`);
    }
    throw error;
  }

  return {
    id: decodedId('workout.id', row.id, workoutId),
    createdBy: decodedId('workout.createdBy', row.createdBy, athleteId),
    name,
    workout,
    createdAt: decoded(
      'workout.createdAt',
      decodedNumber('workout.createdAt', row.createdAt),
      unixSeconds,
    ),
    // Absent on a row written before the field existed, exactly as a route's
    // is: a workout nobody has edited was last written when it was created.
    updatedAt: decoded(
      'workout.updatedAt',
      decodedNumber('workout.updatedAt', row.updatedAt ?? row.createdAt),
      unixSeconds,
    ),
  };
}

/**
 * The elevation provenance, or `undefined` when the row carries none.
 *
 * ⚠️ **All four fields or none, and the refusal comes from the field decoders
 * rather than from a count.** An arity check here was written first and a
 * mutation showed it could not fail: every field goes through `decodedString`
 * or `decodedNumber`, so a row missing any one of them already throws, naming
 * *which* — which is the more actionable message anyway. A count that can
 * never fire is a line no test can turn red, and this package has enough of
 * those recorded elsewhere without adding one.
 */
function elevationRecordFrom(row: PersistedRoute): RouteElevationRecord | undefined {
  const carriesNone =
    row.elevationDataset === undefined &&
    row.elevationResolution === undefined &&
    row.elevationInterval === undefined &&
    row.elevationMissing === undefined;
  if (carriesNone) {
    return undefined;
  }
  return {
    dataset: decodedString('route.elevationDataset', row.elevationDataset),
    resolution: decoded(
      'route.elevationResolution',
      decodedNumber('route.elevationResolution', row.elevationResolution),
      metres,
    ),
    interval: decoded(
      'route.elevationInterval',
      decodedNumber('route.elevationInterval', row.elevationInterval),
      metres,
    ),
    missing: decoded(
      'route.elevationMissing',
      decodedNumber('route.elevationMissing', row.elevationMissing),
      metres,
    ),
  };
}

export function toPersistedRoute(record: RouteRecord): PersistedRoute {
  const { profile } = record;
  return {
    id: record.id,
    createdBy: record.createdBy,
    name: record.name,
    loop: profile.loop,
    resolution: profile.resolution,
    distance: profile.totalDistance,
    ascent: profile.totalAscent,
    descent: profile.totalDescent,
    latitudes: profile.positions.map((point) => point.latitude),
    longitudes: profile.positions.map((point) => point.longitude),
    elevations: [...profile.elevations],
    grades: [...profile.grades],
    ...(record.elevation === undefined
      ? {}
      : {
          elevationDataset: record.elevation.dataset,
          elevationResolution: record.elevation.resolution,
          elevationInterval: record.elevation.interval,
          elevationMissing: record.elevation.missing,
        }),
    // #2319: written only where there is one; absent is "no lap yet".
    ...(record.bestLap === undefined ? {} : { bestLap: record.bestLap }),
    visibility: record.visibility,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

/**
 * @throws {StoreDecodeError} naming the field, for anything on disk this
 * package cannot turn back into a route — including the four parallel arrays
 * disagreeing in length, which is what a partial write looks like.
 *
 * ⚠️ **No message here names a coordinate value**, per ADR 0004 decision D:
 * `decoded` rewrites a `UnitError` and `@onyourleft/domain` already redacts the
 * value for a latitude or a longitude, and the mismatch below names four
 * lengths, which are counts rather than positions.
 */
export function fromPersistedRoute(row: PersistedRoute): RouteRecord {
  const latitudes = decodedNumberArray('route.latitudes', row.latitudes);
  const longitudes = decodedNumberArray('route.longitudes', row.longitudes);
  const elevations = decodedNumberArray('route.elevations', row.elevations);
  const grades = decodedNumberArray('route.grades', row.grades);
  const lengths = [latitudes.length, longitudes.length, elevations.length, grades.length];
  if (new Set(lengths).size !== 1) {
    throw new StoreDecodeError(
      `route.profile: the four parallel arrays disagree in length — ` +
        `${String(latitudes.length)} latitudes, ${String(longitudes.length)} longitudes, ` +
        `${String(elevations.length)} elevations, ${String(grades.length)} grades`,
    );
  }
  // Two samples is the fewest a grid can have and still span a distance; one
  // would make every interpolation read past the end of the array.
  if (latitudes.length < 2) {
    throw new StoreDecodeError(
      `route.profile: a profile needs at least two samples, found ${String(latitudes.length)}`,
    );
  }

  const profile: RouteProfile = {
    loop: decodedBoolean('route.loop', row.loop),
    resolution: decoded(
      'route.resolution',
      decodedNumber('route.resolution', row.resolution),
      metres,
    ),
    totalDistance: decoded('route.distance', decodedNumber('route.distance', row.distance), metres),
    totalAscent: decoded('route.ascent', decodedNumber('route.ascent', row.ascent), metres),
    totalDescent: decoded('route.descent', decodedNumber('route.descent', row.descent), metres),
    elevations: elevations.map((value, index) =>
      decoded(`route.elevations[${String(index)}]`, value, altitudeMetres),
    ),
    grades: grades.map((value, index) =>
      decoded(`route.grades[${String(index)}]`, value, gradePercent),
    ),
    positions: latitudes.map((latitude, index) =>
      positionAt('route.positions', latitude, longitudes[index] ?? Number.NaN),
    ),
  };

  return {
    id: decodedId('route.id', row.id, routeId),
    createdBy: decodedId('route.createdBy', row.createdBy, athleteId),
    name: decodedString('route.name', row.name),
    profile,
    elevation: elevationRecordFrom(row),
    // #2319: absent stays absent, never a lap of nought.
    ...(row.bestLap === undefined ? {} : { bestLap: decodedBestLap(row.bestLap) }),
    // ⚠️ The one place in this package where an ABSENT field is substituted
    // rather than read faithfully, and the exception is narrow on purpose.
    //
    // README §"An optional field is not a migration" says a decoder that
    // supplies a default is lying about what is on disk, and for a threshold
    // that is right — substituting one hides the athlete's own choice. Here the
    // substitution runs the other way: `visibility` arrived one release after
    // the routes store itself (#89, then #73), so a row without it was written
    // by a build that had no concept of sharing, and the only honest reading of
    // "this route predates the sharing feature" is the closed one.
    //
    // Absence only. A value that is PRESENT and unrecognised is corruption and
    // still throws, because `parseVisibility` refuses to coerce — which is the
    // half that would hide a bad write.
    visibility:
      row.visibility === undefined
        ? DEFAULT_VISIBILITY
        : decodedBy('route.visibility', row.visibility, parseVisibility),
    createdAt: decoded(
      'route.createdAt',
      decodedNumber('route.createdAt', row.createdAt),
      unixSeconds,
    ),
    // Absent on a row written before the field existed, exactly as `visibility`
    // is, and falling back to `createdAt` is the honest reading: a route nobody
    // has edited was last written when it was created.
    updatedAt: decoded(
      'route.updatedAt',
      decodedNumber('route.updatedAt', row.updatedAt ?? row.createdAt),
      unixSeconds,
    ),
  };
}

/**
 * A route's best lap off the disk — #2319: a lap of some time, never nought,
 * never a negative or an infinite one.
 *
 * @throws {StoreDecodeError} naming the field, for anything else.
 */
function decodedBestLap(value: unknown): Seconds {
  const lap = decodedNumber('route.bestLap', value);
  if (!Number.isFinite(lap) || lap <= 0) {
    throw new StoreDecodeError('route.bestLap: must be a finite time over nought');
  }
  return decoded('route.bestLap', lap, seconds);
}

/**
 * A kept camera frame, on its way to disk — #384.
 *
 * ⚠️ **The bytes are passed through untouched.** No copy, no re-encode, no
 * resize, no "normalisation": the picture was stripped of metadata at capture
 * (ADR 0029 D-9) and anything this layer did to it would be a second producer
 * of image bytes in a program that is supposed to have exactly one.
 * `testing/round-trip.ts` §`assertCameraFrameRoundTrip` compares byte for byte
 * for that reason.
 */
export function toPersistedCameraFrame(record: CameraFrameRecord): PersistedCameraFrame {
  return {
    id: record.id,
    athleteId: record.athleteId,
    capturedAt: record.capturedAt,
    mediaType: record.mediaType,
    width: record.width,
    height: record.height,
    bytes: record.bytes,
    source: record.source,
    activityId: record.activityId,
    outline:
      record.outline === null
        ? null
        : {
            aspect: record.outline.aspect,
            landmarks: record.outline.landmarks.map((landmark) => ({
              name: landmark.name,
              x: landmark.x,
              y: landmark.y,
            })),
          },
  };
}

/**
 * What is wrong with a camera frame's source, ride and outline taken
 * together, or `undefined` when nothing is — #1063.
 *
 * One rule for both directions, as {@link framingReferenceProblem} is: the
 * put refuses what this names, and the decoder refuses it on the way out.
 * A snapshot names a ride; a kept frame names none and carries no outline.
 * The outline is held to the framing reference's own rule, because it is the
 * same numbers.
 *
 * ⚠️ The message names the field and the constraint and never the value (ADR
 * 0029 D-8): a landmark is where somebody's knee was in a photograph.
 */
export function cameraFrameProblem(frame: {
  readonly source: unknown;
  readonly activityId: unknown;
  readonly outline: unknown;
}): string | undefined {
  if (!(CAMERA_FRAME_SOURCES as readonly unknown[]).includes(frame.source)) {
    return `cameraFrame.source: must be one of ${CAMERA_FRAME_SOURCES.join(', ')}`;
  }
  if (frame.source === 'kept') {
    if (frame.activityId !== null) {
      return 'cameraFrame.activityId: a kept frame names no ride';
    }
    if (frame.outline !== null) {
      return 'cameraFrame.outline: a kept frame carries no outline';
    }
    return undefined;
  }
  if (typeof frame.activityId !== 'string' || frame.activityId.length === 0) {
    return 'cameraFrame.activityId: a snapshot must name the ride it was taken in';
  }
  if (frame.outline === null) {
    return undefined;
  }
  if (typeof frame.outline !== 'object') {
    return 'cameraFrame.outline: must be an outline or null';
  }
  const { aspect, landmarks } = frame.outline as { aspect?: unknown; landmarks?: unknown };
  const problem = framingReferenceProblem({ aspect, landmarks });
  return problem === undefined
    ? undefined
    : problem.replace(/^framingReference\./, 'cameraFrame.outline.');
}

/**
 * @throws {StoreDecodeError} naming the field, for anything on disk this
 * package cannot turn back into a frame.
 *
 * ⚠️ **A row whose `bytes` is not a typed array throws rather than being
 * coerced.** A hand-edited IndexedDB entry, or a row written by a future
 * adapter that stored base64, would otherwise reach a caller as a string
 * pretending to be a picture — and the one consumer is an export, which would
 * then write a file that is not an image and say nothing. The message names the
 * field and carries **nothing of the value**, which is ADR 0029 D-8 applied to
 * a decoder: `${typeof}` and a length are a diagnostic, the bytes are the
 * picture.
 */
export function fromPersistedCameraFrame(row: PersistedCameraFrame): CameraFrameRecord {
  if (!(row.bytes instanceof Uint8Array)) {
    throw new StoreDecodeError(
      `cameraFrame.bytes: expected a Uint8Array, found ${typeof row.bytes}`,
    );
  }
  if (row.bytes.length === 0) {
    // A zero-length picture is not a picture. It reads as present everywhere —
    // a row, a count, a manifest entry — and produces a file a rider cannot
    // open, which is the worst shape for an export to have.
    throw new StoreDecodeError('cameraFrame.bytes: is empty, so it is not a picture');
  }
  return {
    id: decodedId('cameraFrame.id', row.id, cameraFrameId),
    athleteId: decodedId('cameraFrame.athleteId', row.athleteId, athleteId),
    capturedAt: decoded(
      'cameraFrame.capturedAt',
      decodedNumber('cameraFrame.capturedAt', row.capturedAt),
      unixSeconds,
    ),
    mediaType: decodedString('cameraFrame.mediaType', row.mediaType),
    width: decodedNumber('cameraFrame.width', row.width),
    height: decodedNumber('cameraFrame.height', row.height),
    bytes: row.bytes,
    ...decodedFrameLink(row),
  };
}

/** The source, ride and outline of a frame on disk, checked by {@link cameraFrameProblem}. */
function decodedFrameLink(
  row: PersistedCameraFrame,
): Pick<CameraFrameRecord, 'source' | 'activityId' | 'outline'> {
  const problem = cameraFrameProblem(row);
  if (problem !== undefined) {
    throw new StoreDecodeError(problem);
  }
  return {
    source: row.source as CameraFrameSource,
    activityId: row.activityId === null ? null : activityId(row.activityId),
    outline:
      row.outline === null
        ? null
        : {
            aspect: row.outline.aspect,
            landmarks: row.outline.landmarks.map((landmark) => ({
              name: landmark.name,
              x: landmark.x,
              y: landmark.y,
            })),
          },
  };
}

/**
 * A framing reference, as it sits on disk — #528. The same fields as
 * {@link FramingReferenceRecord}, in plain types.
 */
export interface PersistedFramingReference {
  athleteId: string;
  aspect: number;
  landmarks: { name: string; x: number; y: number }[];
  /** #530. Absent on a row written before it; see `FramingReferenceRecord.check`. */
  check?: string;
}

/**
 * The most landmarks a reference may carry.
 *
 * The two common single-person keypoint sets are COCO's 17 points and
 * BlazePose's 33, and which model this program runs is
 * [#385](https://github.com/openzigs/onyourleft/issues/385)'s to decide — so
 * the bound admits the larger with one to spare. What it is for is the other
 * direction: a hand-edited row, or a future writer that put a whole skeleton
 * sequence here, is refused rather than decoded into an outline with thousands
 * of points.
 */
export const MAXIMUM_FRAMING_LANDMARKS = 34;

/** The longest landmark name accepted. A name is a word, not a sentence. */
export const MAXIMUM_FRAMING_LANDMARK_NAME = 32;

/**
 * What is wrong with a framing reference's numbers, or `undefined` when
 * nothing is.
 *
 * One rule for both directions: `putFramingReference` refuses what this names
 * on the way in, and {@link fromPersistedFramingReference} refuses it on the
 * way out, so a row that could not have been written cannot be read either.
 *
 * ⚠️ **The message names the field and the constraint and never the value.**
 * A landmark is a position in a photograph of a person, and ADR 0029 D-8
 * binds a message about imagery harder than ADR 0004 D binds one about a
 * coordinate. A number here says where somebody's knee was.
 */
export function framingReferenceProblem(reference: {
  readonly aspect: unknown;
  readonly landmarks: unknown;
  readonly check?: unknown;
}): string | undefined {
  if (
    reference.check !== undefined &&
    !(FRAMING_CHECK_RECORDS as readonly unknown[]).includes(reference.check)
  ) {
    // A verdict this build does not know is refused rather than read as one it
    // does: the only value that permits anything is `matches`, and a
    // hand-edited row must not reach it by accident.
    return `framingReference.check: must be one of ${FRAMING_CHECK_RECORDS.join(', ')}`;
  }
  if (
    typeof reference.aspect !== 'number' ||
    !Number.isFinite(reference.aspect) ||
    reference.aspect <= 0
  ) {
    return 'framingReference.aspect: must be a finite number above zero';
  }
  const landmarks = reference.landmarks;
  if (!Array.isArray(landmarks)) {
    return 'framingReference.landmarks: must be a list';
  }
  if (landmarks.length === 0 || landmarks.length > MAXIMUM_FRAMING_LANDMARKS) {
    return `framingReference.landmarks: must hold between 1 and ${String(MAXIMUM_FRAMING_LANDMARKS)} landmarks`;
  }
  const names = new Set<string>();
  for (const [index, landmark] of (landmarks as unknown[]).entries()) {
    const field = `framingReference.landmarks[${String(index)}]`;
    if (typeof landmark !== 'object' || landmark === null) {
      return `${field}: must be a landmark`;
    }
    const { name, x, y } = landmark as { name?: unknown; x?: unknown; y?: unknown };
    if (
      typeof name !== 'string' ||
      name.trim().length === 0 ||
      name.length > MAXIMUM_FRAMING_LANDMARK_NAME
    ) {
      return `${field}.name: must be a word of at most ${String(MAXIMUM_FRAMING_LANDMARK_NAME)} characters`;
    }
    if (names.has(name)) {
      return `${field}.name: names a landmark twice`;
    }
    names.add(name);
    for (const [axis, value] of [
      ['x', x],
      ['y', y],
    ] as const) {
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1) {
        return `${field}.${axis}: must be a share of the picture, from 0 to 1`;
      }
    }
  }
  return undefined;
}

/**
 * A framing reference, on its way to disk — #528.
 *
 * Copied field by field rather than spread, so a field added to the record
 * later is absent from disk until somebody adds it here on purpose.
 */
export function toPersistedFramingReference(
  record: FramingReferenceRecord,
): PersistedFramingReference {
  return {
    athleteId: record.athleteId,
    aspect: record.aspect,
    landmarks: record.landmarks.map((landmark) => ({
      name: landmark.name,
      x: landmark.x,
      y: landmark.y,
    })),
    ...(record.check === undefined ? {} : { check: record.check }),
  };
}

/**
 * @throws {StoreDecodeError} naming the field and the constraint, and never
 * the value — see {@link framingReferenceProblem}.
 */
export function fromPersistedFramingReference(
  row: PersistedFramingReference,
): FramingReferenceRecord {
  const problem = framingReferenceProblem(row);
  if (problem !== undefined) {
    throw new StoreDecodeError(problem);
  }
  return {
    athleteId: decodedId('framingReference.athleteId', row.athleteId, athleteId),
    aspect: row.aspect,
    landmarks: row.landmarks.map((landmark) => ({
      name: landmark.name,
      x: landmark.x,
      y: landmark.y,
    })),
    // Absent stays absent: "not recorded" is not any of the four verdicts.
    ...(row.check === undefined ? {} : { check: row.check as FramingCheckRecord }),
  };
}

/**
 * A side-camera report, as it sits on disk — #388. The same fields as
 * {@link SideCameraReportRecord}, in plain types.
 *
 * ⚠️ **`pose` is present on every row since schema version 13** (#800), `null`
 * where no summary was kept. `migrations.ts` §`SIDE_REPORT_POSE_SUMMARY` puts
 * it on every row written before, so a row without it is one nobody's upgrade
 * wrote — and it is refused rather than read as `null`.
 */
export interface PersistedSideCameraReport {
  activityId: string;
  athleteId: string;
  summary: string;
  observations: string[];
  pose: PersistedSideSessionSummary | null;
}

/** A side-camera report as schema version 12 wrote it — the shape `down` returns to. */
export interface PersistedSideCameraReportV12 {
  activityId: string;
  athleteId: string;
  summary: string;
  observations: string[];
}

/** A {@link SideSessionSummaryRecord}, in plain types. */
export interface PersistedSideSessionSummary {
  differences: Partial<Record<SideSessionKind, number>>;
  posed: number;
  noRider: number;
  unreadable: number;
  source: string;
}

/**
 * The most observations one report may carry.
 *
 * The report has five kinds of observation (#388's owner ruling: torso, knee
 * at the bottom of the stroke, elbow, head fore and aft, and fore and aft on
 * the saddle), and each says one direction — so five is the most it can
 * produce. The bound is a little above that so a sixth kind is a change to
 * this number rather than a refused write, and it is what stops a hand-edited
 * row handing the detail view a page of text.
 */
export const MAXIMUM_SIDE_REPORT_OBSERVATIONS = 8;

/**
 * The longest sentence a report may carry. The longest the wording file
 * writes is well under half of this; a sentence is not a paragraph.
 */
export const MAXIMUM_SIDE_REPORT_SENTENCE = 400;

/**
 * What is wrong with a side-camera report's sentences or its pose summary, or
 * `undefined` when nothing is — one rule for the way in and the way out, like
 * {@link framingReferenceProblem}.
 *
 * ⚠️ **The message names the field and the constraint and never the value.**
 * The value is a sentence, or a number, about somebody's body.
 */
export function sideCameraReportProblem(report: {
  readonly summary: unknown;
  readonly observations: unknown;
  readonly pose: unknown;
}): string | undefined {
  if (!isSentence(report.summary)) {
    return `sideCameraReport.summary: must be a sentence of at most ${String(MAXIMUM_SIDE_REPORT_SENTENCE)} characters`;
  }
  const observations = report.observations;
  if (!Array.isArray(observations)) {
    return 'sideCameraReport.observations: must be a list';
  }
  if (observations.length > MAXIMUM_SIDE_REPORT_OBSERVATIONS) {
    return `sideCameraReport.observations: must hold at most ${String(MAXIMUM_SIDE_REPORT_OBSERVATIONS)} sentences`;
  }
  for (const [index, observation] of (observations as unknown[]).entries()) {
    if (!isSentence(observation)) {
      return `sideCameraReport.observations[${String(index)}]: must be a sentence of at most ${String(MAXIMUM_SIDE_REPORT_SENTENCE)} characters`;
    }
  }
  return report.pose === null ? undefined : sideSessionSummaryProblem(report.pose);
}

function isSentence(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.trim().length > 0 &&
    value.length <= MAXIMUM_SIDE_REPORT_SENTENCE
  );
}

/**
 * What is wrong with a pose summary, or `undefined` — #800.
 *
 * ⚠️ `undefined` is refused, not read as `null`: on a version-13 row it means
 * the field was never written, which no build of this package does.
 */
function sideSessionSummaryProblem(pose: unknown): string | undefined {
  if (!isPlainObject(pose)) {
    return 'sideCameraReport.pose: must be a pose summary or null';
  }
  const differences = pose['differences'];
  if (!isPlainObject(differences)) {
    return 'sideCameraReport.pose.differences: must be a record of differences';
  }
  for (const [kind, difference] of Object.entries(differences)) {
    if (!(SIDE_SESSION_KINDS as readonly string[]).includes(kind)) {
      return 'sideCameraReport.pose.differences: may name only the five sagittal kinds';
    }
    if (typeof difference !== 'number' || !Number.isFinite(difference)) {
      return `sideCameraReport.pose.differences.${kind}: must be a finite number`;
    }
  }
  for (const count of ['posed', 'noRider', 'unreadable'] as const) {
    const value = pose[count];
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
      return `sideCameraReport.pose.${count}: must be a whole number, zero or more`;
    }
  }
  if (!(SIDE_SESSION_SOURCES as readonly unknown[]).includes(pose['source'])) {
    return 'sideCameraReport.pose.source: must be tablet or computer';
  }
  return undefined;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * A side-camera report, on its way to disk — #388. Field by field, so a field
 * added to the record later is absent from disk until somebody adds it here.
 */
export function toPersistedSideCameraReport(
  record: SideCameraReportRecord,
): PersistedSideCameraReport {
  return {
    activityId: record.activityId,
    athleteId: record.athleteId,
    summary: record.summary,
    observations: [...record.observations],
    pose: record.pose === null ? null : persistedPose(record.pose),
  };
}

/** Field by field, and only the kinds present — an absent kind stays absent on disk. */
function persistedPose(pose: SideSessionSummaryRecord): PersistedSideSessionSummary {
  return {
    differences: presentDifferences(pose.differences),
    posed: pose.posed,
    noRider: pose.noRider,
    unreadable: pose.unreadable,
    source: pose.source,
  };
}

/** The differences of the five kinds that are present, and nothing else. */
function presentDifferences(
  differences: Readonly<Partial<Record<SideSessionKind, number>>>,
): Partial<Record<SideSessionKind, number>> {
  const present: Partial<Record<SideSessionKind, number>> = {};
  for (const kind of SIDE_SESSION_KINDS) {
    const difference = differences[kind];
    if (difference !== undefined) {
      present[kind] = difference;
    }
  }
  return present;
}

/**
 * @throws {StoreDecodeError} naming the field and the constraint, and never
 * the value — see {@link sideCameraReportProblem}.
 */
export function fromPersistedSideCameraReport(
  row: PersistedSideCameraReport,
): SideCameraReportRecord {
  const problem = sideCameraReportProblem(row);
  if (problem !== undefined) {
    throw new StoreDecodeError(problem);
  }
  return {
    activityId: decodedId('sideCameraReport.activityId', row.activityId, activityId),
    athleteId: decodedId('sideCameraReport.athleteId', row.athleteId, athleteId),
    summary: row.summary,
    observations: [...row.observations],
    pose:
      row.pose === null
        ? null
        : {
            differences: presentDifferences(row.pose.differences),
            posed: row.pose.posed,
            noRider: row.pose.noRider,
            unreadable: row.pose.unreadable,
            source: row.pose.source as SideSessionSourceRecord,
          },
  };
}

// --- Ride write-ups (#800) --------------------------------------------------

/** A {@link RideWriteUpRecord}, as it sits on disk. The same fields, in plain types. */
export interface PersistedRideWriteUp {
  activityId: string;
  athleteId: string;
  text: string;
  templateId: string;
  templateVersion: string;
  source: string;
  includedPose: boolean;
  missingSections: number[];
  writtenAt: number;
  /** #1741: absent on a row saved before it, and on one no instance wrote. */
  instanceJobId?: string;
}

/** An instance's analysis job id (#1741): 128 bits as lowercase hex, as `apps/instance` mints it. */
const INSTANCE_JOB_ID = /^[0-9a-f]{32}$/;

/**
 * The longest write-up this store keeps — declared in `@onyourleft/analysis`
 * beside the screen that holds a write-up to it (#1094), so there is still one
 * number. This package imports it from there; that package never imports this
 * one (ADR 0046 D-5).
 */
export { MAXIMUM_WRITE_UP_CHARACTERS };

/**
 * The most sections a write-up template may have — epic #795's *"at most 8
 * sections"* — and therefore the bound on `missingSections`, each of which is
 * a zero-based index below it.
 */
export const MAXIMUM_WRITE_UP_SECTIONS = 8;

/** The longest template id or version string kept. An identifier, not prose. */
export const MAXIMUM_WRITE_UP_TEMPLATE_FIELD = 64;

/** A template id or version: letters, digits, `.`, `_` and `-`, and nothing that renders as markup. */
const TEMPLATE_FIELD = /^[A-Za-z0-9._-]+$/;

/**
 * Every control character but a newline: C0 (tab and carriage return
 * included), DEL and C1. The write-up is shown as plain text (#798), and a
 * newline is the one control a paragraph needs.
 *
 * ⚠️ **It does NOT refuse the format characters** — the bidi embeddings and
 * overrides (U+202A–U+202E), the isolates (U+2066–U+2069) and the zero-width
 * characters — which can reorder or hide what the stored text displays as. The
 * store admits them on purpose; screening what a rider is shown is #798's job,
 * and #798 has been told (#815's review).
 */
// eslint-disable-next-line no-control-regex -- matching control characters is the point
const CONTROL_BUT_NEWLINE = /[\u0000-\u0009\u000B-\u001F\u007F-\u009F]/;

/**
 * What is wrong with a write-up, or `undefined` when nothing is — one rule for
 * the way in and the way out.
 *
 * ⚠️ **The message names the field and the constraint and never the value.**
 * The value is a model's words about somebody's ride and body.
 */
export function rideWriteUpProblem(writeUp: {
  readonly text: unknown;
  readonly templateId: unknown;
  readonly templateVersion: unknown;
  readonly source: unknown;
  readonly includedPose: unknown;
  readonly missingSections: unknown;
  readonly instanceJobId?: unknown;
}): string | undefined {
  const text = writeUp.text;
  if (typeof text !== 'string' || text.trim().length === 0) {
    return 'rideWriteUp.text: must be text';
  }
  if (text.length > MAXIMUM_WRITE_UP_CHARACTERS) {
    return `rideWriteUp.text: must be at most ${String(MAXIMUM_WRITE_UP_CHARACTERS)} characters`;
  }
  if (CONTROL_BUT_NEWLINE.test(text)) {
    return 'rideWriteUp.text: must hold no control character but a newline';
  }
  for (const field of ['templateId', 'templateVersion'] as const) {
    const value = writeUp[field];
    if (
      typeof value !== 'string' ||
      value.length > MAXIMUM_WRITE_UP_TEMPLATE_FIELD ||
      !TEMPLATE_FIELD.test(value)
    ) {
      return `rideWriteUp.${field}: must be an identifier of at most ${String(MAXIMUM_WRITE_UP_TEMPLATE_FIELD)} letters, digits, dots, underscores or hyphens`;
    }
  }
  if (!(RIDE_WRITE_UP_SOURCES as readonly unknown[]).includes(writeUp.source)) {
    return 'rideWriteUp.source: must be computer, hosted, instance-local or instance-hosted';
  }
  if (typeof writeUp.includedPose !== 'boolean') {
    return 'rideWriteUp.includedPose: must be true or false';
  }
  if (
    writeUp.instanceJobId !== undefined &&
    (typeof writeUp.instanceJobId !== 'string' || !INSTANCE_JOB_ID.test(writeUp.instanceJobId))
  ) {
    return 'rideWriteUp.instanceJobId: must be 32 lowercase hexadecimal digits, or absent';
  }
  const missing = writeUp.missingSections;
  if (!Array.isArray(missing) || missing.length > MAXIMUM_WRITE_UP_SECTIONS) {
    return `rideWriteUp.missingSections: must be a list of at most ${String(MAXIMUM_WRITE_UP_SECTIONS)} sections`;
  }
  let previous = -1;
  for (const [index, section] of (missing as unknown[]).entries()) {
    if (
      typeof section !== 'number' ||
      !Number.isInteger(section) ||
      section <= previous ||
      section >= MAXIMUM_WRITE_UP_SECTIONS
    ) {
      return `rideWriteUp.missingSections[${String(index)}]: must be a section index below ${String(MAXIMUM_WRITE_UP_SECTIONS)}, ascending and distinct`;
    }
    previous = section;
  }
  return undefined;
}

/**
 * A write-up, on its way to disk. **Field by field and nothing else**: a
 * caller that handed in an object carrying a model name, an address or a raw
 * reply as well still writes none of it (records.ts §`RideWriteUpRecord`).
 */
export function toPersistedRideWriteUp(record: RideWriteUpRecord): PersistedRideWriteUp {
  return {
    activityId: record.activityId,
    athleteId: record.athleteId,
    text: record.text,
    templateId: record.templateId,
    templateVersion: record.templateVersion,
    source: record.source,
    includedPose: record.includedPose,
    missingSections: [...record.missingSections],
    writtenAt: record.writtenAt,
    ...(record.instanceJobId === undefined ? {} : { instanceJobId: record.instanceJobId }),
  };
}

/**
 * @throws {StoreDecodeError} naming the field and the constraint, and never
 * the value — see {@link rideWriteUpProblem}.
 */
export function fromPersistedRideWriteUp(row: PersistedRideWriteUp): RideWriteUpRecord {
  const problem = rideWriteUpProblem(row);
  if (problem !== undefined) {
    throw new StoreDecodeError(problem);
  }
  return {
    activityId: decodedId('rideWriteUp.activityId', row.activityId, activityId),
    athleteId: decodedId('rideWriteUp.athleteId', row.athleteId, athleteId),
    text: row.text,
    templateId: row.templateId,
    templateVersion: row.templateVersion,
    source: row.source as RideWriteUpSourceRecord,
    includedPose: row.includedPose,
    missingSections: [...row.missingSections],
    writtenAt: decoded(
      'rideWriteUp.writtenAt',
      decodedNumber('rideWriteUp.writtenAt', row.writtenAt),
      unixSeconds,
    ),
    ...(row.instanceJobId === undefined ? {} : { instanceJobId: row.instanceJobId }),
  };
}

// --- The sync base (#776, #893's review) --------------------------------------

const LOWER_HEX_SHA256 = /^[0-9a-f]{64}$/;

/** The longest ride id a sync base row may name — ids here are UUIDs and slugs. */
const MAXIMUM_SYNC_BASE_ID = 200;

/**
 * Why a sync base row is not one, or `undefined` — for the write and for a row
 * read off disk alike, so a hand-edited row is refused on the way out exactly
 * as a bad one is on the way in. Names the field and the constraint only.
 */
export function syncBaseProblem(row: {
  readonly athleteId: unknown;
  readonly kind: unknown;
  readonly key: unknown;
  readonly activityId: unknown;
  readonly localDigest: unknown;
  readonly remoteDigest: unknown;
}): string | undefined {
  if (typeof row.athleteId !== 'string' || row.athleteId.length === 0) {
    return 'syncBase.athleteId: must be an athlete id';
  }
  if (!(SYNC_BASE_KINDS as readonly unknown[]).includes(row.kind)) {
    return 'syncBase.kind: must be activity, write-up, side-camera-report, race-consent, goal, note or document';
  }
  if ((RIDERLESS_SYNC_BASE_KINDS as readonly unknown[]).includes(row.kind)) {
    // #836: a goal or a document belongs to no ride.
    if (row.activityId !== null) {
      return 'syncBase.activityId: must be null for a goal or a document';
    }
    if (
      typeof row.key !== 'string' ||
      row.key.length === 0 ||
      row.key.length > MAXIMUM_SYNC_BASE_ID
    ) {
      return `syncBase.key: must be a key of at most ${String(MAXIMUM_SYNC_BASE_ID)} characters`;
    }
  } else if (
    typeof row.activityId !== 'string' ||
    row.activityId.length === 0 ||
    row.activityId.length > MAXIMUM_SYNC_BASE_ID
  ) {
    return `syncBase.activityId: must be an activity id of at most ${String(MAXIMUM_SYNC_BASE_ID)} characters`;
  } else if (row.kind === 'activity') {
    if (typeof row.key !== 'string' || !LOWER_HEX_SHA256.test(row.key)) {
      return 'syncBase.key: must be a content hash, 64 lowercase hex, for an activity';
    }
  } else if (row.key !== row.activityId) {
    return 'syncBase.key: must be the activity id for an item of a ride';
  }
  for (const field of ['localDigest', 'remoteDigest'] as const) {
    const value = row[field];
    if (typeof value !== 'string' || !LOWER_HEX_SHA256.test(value)) {
      return `syncBase.${field}: must be a SHA-256, 64 lowercase hex`;
    }
  }
  return undefined;
}

// --- Trusted device keys (#898) -----------------------------------------------

/**
 * Why a trusted device key row is not one, or `undefined` — for the write and
 * for a row read off disk alike, so a hand-edited row is refused on the way
 * out as a bad one is on the way in. Names the field and the constraint only.
 */
export function trustedDeviceKeyProblem(row: {
  readonly athleteId: unknown;
  readonly publicKey: unknown;
  readonly admittedAt: unknown;
}): string | undefined {
  if (typeof row.athleteId !== 'string' || row.athleteId.length === 0) {
    return 'trustedDeviceKey.athleteId: must be an athlete id';
  }
  if (typeof row.publicKey !== 'string' || !LOWER_HEX_SHA256.test(row.publicKey)) {
    return 'trustedDeviceKey.publicKey: must be a public key, 64 lowercase hex';
  }
  if (
    typeof row.admittedAt !== 'number' ||
    !Number.isSafeInteger(row.admittedAt) ||
    row.admittedAt < 0
  ) {
    return 'trustedDeviceKey.admittedAt: must be whole Unix seconds';
  }
  return undefined;
}

// --- Workout goals (#1236) -----------------------------------------------------

/**
 * A workout goals row as a record, or why it is not one — for the write and
 * for a row read off disk alike, so a hand-edited row is refused on the way
 * out as a bad one is on the way in. The goals are re-read by
 * `@onyourleft/domain` §`readWorkoutGoals`, which copies only the keys it
 * knows, so the record returned holds nothing the row smuggled in. Names the
 * field and the constraint only.
 */
export function checkedWorkoutGoals(row: {
  readonly athleteId: unknown;
  readonly goals: unknown;
  readonly savedAt: unknown;
}): { readonly record: WorkoutGoalsRecord } | { readonly problem: string } {
  if (typeof row.athleteId !== 'string' || row.athleteId.length === 0) {
    return { problem: 'workoutGoals.athleteId: must be an athlete id' };
  }
  if (typeof row.savedAt !== 'number' || !Number.isSafeInteger(row.savedAt) || row.savedAt < 0) {
    return { problem: 'workoutGoals.savedAt: must be whole Unix seconds' };
  }
  const reading = readWorkoutGoals(row.goals);
  if (!reading.ok) {
    return { problem: reading.fault.message };
  }
  return {
    record: {
      athleteId: athleteId(row.athleteId),
      goals: reading.goals,
      savedAt: unixSeconds(row.savedAt),
    },
  };
}
