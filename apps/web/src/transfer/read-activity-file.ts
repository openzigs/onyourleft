// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * One file of somebody else's bytes → one ride this device can store.
 *
 * This is `packages/fit`'s **first production consumer**. Everything about the
 * three formats is the codec's; everything about the 1 Hz sample grid the store
 * keeps (ADR 0011) is here, because the codec deliberately does not know what a
 * store is.
 *
 * ## A file is untrusted input, and this is where the trust boundary is
 *
 * `SECURITY.md` and CLAUDE.md §6 put activity-file parsing in scope and require
 * that malformed input produce an **error** — never memory corruption, a crash
 * loop, resource exhaustion or code execution. The codec closes most of that:
 * it refuses a `<!DOCTYPE` outright (so XXE and billion-laughs are refused at
 * the declaration), and since #127 the FIT decoder streams with a declared
 * retention bound.
 *
 * What the codec **cannot** close, because it has no sample grid, is the one
 * this file owns: **a file's timestamps decide the length of the arrays built
 * here.** Two records a decade apart are perfectly well-formed FIT and would
 * ask this module for 315 million slots per channel. So the span is checked
 * against {@link MAXIMUM_IMPORTED_SAMPLES} *before* a single array is
 * allocated, and a file that exceeds it is a named, reported failure like any
 * other. `read-activity-file.test.ts` proves the check with a two-record file.
 *
 * ## Faults are carried, not swallowed
 *
 * Both decoders separate "the ride" from "everything wrong with the file", and
 * so does this. A truncated file yields the records that were readable **and**
 * a fault; the ride is imported and the fault is reported beside its filename.
 * Discarding either half is what makes an import screen useless: a rider who is
 * told only "import failed" has nothing to act on, and a rider told nothing at
 * all does not know a third of the ride is missing.
 */

import {
  kilocalories,
  metres,
  seconds,
  unixSeconds,
  watts,
  type Kilocalories,
  type Metres,
  type Seconds,
  type UnixSeconds,
  type Watts,
} from '@onyourleft/domain';
import {
  ActivityXmlError,
  decodeFitActivity,
  decodeGpx,
  decodeTcx,
  FitDecodeError,
  TCX_CREATOR,
  type ActivityXmlFaultCode,
  type FitFaultCode,
  type FitLap,
  type FitRecord,
  type TrackActivity,
  type TrackLap,
  type TrackPoint,
} from '@onyourleft/fit';
import type { StreamChannel, StreamChannels, StreamChannelValue } from '@onyourleft/store';

import { recordedStretch } from '../recording/laps';
import { fitLapKindsOf } from './fit-lap-mark';
import { courseVerdict, type CourseVerdict } from './course-shaped';
import {
  detectActivityFileFormat,
  fileTooLargeDetail,
  maximumFileBytes,
  type ActivityFileFormat,
} from './file-format';
import { distanceAlongTrack } from './track-distance';

/**
 * The longest ride this client will build a sample grid for: 48 hours at 1 Hz.
 *
 * Comfortably past a Race Across America stage and past every ultra-endurance
 * ride a single file plausibly holds, and 172,800 slots is about 1.4 MB per
 * numeric channel — bounded, and bounded by a constant in this file rather than
 * by a number the file supplies.
 *
 * Rejecting is the right answer rather than truncating: a file whose timestamps
 * span three years is not a long ride, it is a broken clock or a hostile file,
 * and silently importing its first two days would file fiction under the
 * rider's history.
 */
export const MAXIMUM_IMPORTED_SAMPLES = 172_800;

/** The grid every imported ride is placed on. ADR 0011, and what FIT expects. */
export const IMPORT_SAMPLE_INTERVAL: Seconds = seconds(1);

/**
 * The most laps this client will list for one imported ride — #1320.
 *
 * A file's lap count is a number the file supplies, and each lap listed is a
 * row written and a pass over its slots. The passes are bounded already (the
 * laps are made to follow one another, {@link lapsWithin}, so together they
 * cover no slot twice); this bounds the rows. Ten thousand is a lap every
 * seventeen seconds of a 48-hour ride ({@link MAXIMUM_IMPORTED_SAMPLES}), far
 * past an auto-lap every kilometre. A file past it keeps its ride, lists no
 * laps, and says so in its faults.
 */
export const MAXIMUM_IMPORTED_LAPS = 10_000;

/** Why one file could not become a ride. */
export type ImportFaultCode =
  /** Not FIT, GPX or TCX — a `.csv`, a `.gz`, an image, a readme. */
  | 'unsupported-format'
  /** The right format, and the decoder refused it. `cause` carries the codec's error. */
  | 'undecodable'
  /** Decoded, and carried no sample with an absolute time to place it at. */
  | 'no-timestamped-samples'
  /** @see MAXIMUM_IMPORTED_SAMPLES */
  | 'too-many-samples'
  /**
   * Larger than the largest file of its format this client reads, or with more
   * points in it than the codec takes. @see maximumFileBytes
   */
  | 'too-large';

/**
 * What was wrong with a file that imported anyway, as a value — #4082.
 *
 * The codec's own code where the codec found it, and one of this module's
 * for the two lap faults it adds itself. The import report says each in plain
 * words from the code (`import-batch.ts` §`FAULT_SENTENCE`) and keeps the
 * {@link ImportedFault.message} — the codec's sentence, naming the byte or
 * the character — behind a Details toggle.
 */
export type ImportedFaultCode =
  | FitFaultCode
  | ActivityXmlFaultCode
  /** @see MAXIMUM_IMPORTED_LAPS */
  | 'laps-past-limit'
  /** @see BROKEN_FIT_LAP_MARK */
  | 'broken-lap-mark';

/** One recoverable fault: its code, and the codec's (or this module's) own words. */
export interface ImportedFault {
  readonly code: ImportedFaultCode;
  /**
   * Never a coordinate's value: the codecs name the field and the constraint
   * (ADR 0004 decision D), and so do this module's two.
   */
  readonly message: string;
}

/** A codec's collected error as an {@link ImportedFault}. */
function faultOf(error: FitDecodeError | ActivityXmlError): ImportedFault {
  return { code: error.code, message: error.message };
}

/**
 * One file's refusal, carrying the code the import report shows.
 *
 * An `Error` subclass rather than a result union because every caller wants the
 * same thing — the file's name beside a sentence — and the codec's own errors
 * arrive as exceptions anyway. {@link ActivityImportError.cause} keeps the
 * codec's error so the reason a rider sees is the codec's own diagnostic and
 * not "import failed".
 */
export class ActivityImportError extends Error {
  readonly code: ImportFaultCode;
  /**
   * Whether the file this refusal is about looked like a **course** (#232).
   *
   * ⚠️ **A refusal is where this matters most.** A GPX carrying a line and no
   * time on any point is exactly what a route planner exports, and it is also
   * the one file `readActivityFile` cannot import at all — so without this the
   * screen's only answer to the commonest course in the wild would be
   * "no-timestamped-samples", and the rider would never learn that the other
   * importer would have taken it. `undefined` for every refusal with no
   * decoded track behind it. Every format is judged since #2741, which made
   * TCX and FIT routes too.
   */
  readonly course: CourseVerdict | undefined;

  constructor(
    code: ImportFaultCode,
    message: string,
    options?: { cause?: unknown; course?: CourseVerdict | undefined },
  ) {
    super(message, options);
    this.name = 'ActivityImportError';
    this.code = code;
    this.course = options?.course;
  }
}

/**
 * One of a file's laps, as the import lists it — #1320.
 *
 * Its times are the file's, bounded to the ride ({@link lapsWithin}); its
 * distance is the file's where it states one, and otherwise the recording's
 * own rule over the lap's slots; its climb is the recording's own rule over
 * the lap's altitude readings (`recording/laps.ts` §`recordedStretch`, the
 * rule for a lap with no course under it).
 *
 * The two follow ONE preference order — the file's figure where the import
 * has one, the samples' otherwise — and differ only because no file this
 * client reads states a lap's climb: TCX's `<Lap>` has no element for it, GPX
 * lists no laps, and `packages/fit` decodes a FIT lap's `total_distance` but
 * not its `total_ascent` (that field is #1471's). A lap distance is stated by
 * both formats that list laps, so it is the file's, as the ride's own distance
 * is ({@link rideOf}).
 *
 * Its averages are NOT here: they are
 * worked out from the imported samples by `recording/laps.ts` when the row is
 * written (`import-batch.ts`), never taken on trust from the file.
 */
export interface ImportedLap {
  readonly startedAt: UnixSeconds;
  readonly elapsedTime: Seconds;
  readonly movingTime: Seconds;
  readonly distance: Metres;
  readonly ascent: Metres | undefined;
  /**
   * The rider stopped part-way round — #1320, from #1321's mark in this
   * client's own file. Never set for a lap of a file from anywhere else.
   */
  readonly partial: boolean;
}

/** A ride read out of a file, ready to be written to the store. */
export interface ImportedRide {
  readonly format: ActivityFileFormat;
  readonly name: string;
  readonly startedAt: UnixSeconds;
  readonly elapsedTime: Seconds;
  readonly movingTime: Seconds;
  readonly distance: Metres;
  readonly hasPosition: boolean;
  readonly averagePower: Watts | undefined;
  /**
   * The energy the file says the rider spent — #2435: a TCX whose every lap
   * carries `Calories`, their sum. `undefined` for any other file, which then
   * gets the estimate a recorded ride gets (`import-batch.ts` §`storeRide`).
   * @see statedCaloriesOf
   */
  readonly statedCalories: Kilocalories | undefined;
  readonly sampleInterval: Seconds;
  readonly sampleCount: number;
  readonly channels: StreamChannels;
  /**
   * Whether this file looked like a **course to ride** rather than the ride it
   * has just been imported as — #232, and `course-shaped.ts` for the rule.
   *
   * Defined for all three formats since #2741: `routes/save.ts` makes a route
   * from GPX, TCX and FIT alike, so a verdict on any of them describes an offer
   * this app can make.
   */
  readonly course: CourseVerdict | undefined;
  /**
   * The file's laps, in order — #1320. **Empty unless the file has two or
   * more, and was written by something that names itself and is not this
   * client; or is this client's own and marks which of its splits are laps**
   * (#1321; {@link lapsWithin} says why). One lap is the ride said again.
   */
  readonly laps: readonly ImportedLap[];
  /**
   * Recoverable faults the codec reported, each a code and a sentence.
   *
   * Non-empty is **not** a failure: the ride imported, and this is what was
   * wrong with the file on the way in.
   */
  readonly faults: readonly ImportedFault[];
}

/**
 * Read one file.
 *
 * @throws {ActivityImportError} for every reason a file does not become a ride.
 * Nothing else escapes: a codec error is caught and re-thrown as `undecodable`
 * with the original on `cause`.
 */
export function readActivityFile(fileName: string, bytes: Uint8Array): ImportedRide {
  const format = detectActivityFileFormat(fileName, bytes);
  if (format === undefined) {
    throw new ActivityImportError(
      'unsupported-format',
      'not a FIT, GPX or TCX activity file. A bulk export from another platform contains ' +
        'other things too — a summary spreadsheet, media, and compressed copies of the rides ' +
        'themselves — and this client reads the three activity formats uncompressed.',
    );
  }
  // Before any decoding: the size is a fact about the file, not about what a
  // decoder made of it.
  if (bytes.length > maximumFileBytes(format)) {
    throw new ActivityImportError('too-large', fileTooLargeDetail(bytes.length, format));
  }
  return format === 'fit' ? readFit(fileName, bytes) : readXml(format, fileName, bytes);
}

function readFit(fileName: string, bytes: Uint8Array): ImportedRide {
  const result = decode(() => decodeFitActivity(bytes));
  const session = result.activity.sessions[0];
  // #1320: this client's own FIT marks which of its splits are laps, in a
  // developer field of its own (`fit-lap-mark.ts`). A file with no mark is
  // every file from elsewhere and every one this client wrote before.
  const marks = fitLapKindsOf(result.activity);
  const kinds = typeof marks === 'string' ? undefined : marks;
  const faults = result.faults.map(faultOf);
  if (marks === 'broken') faults.push({ code: 'broken-lap-mark', message: BROKEN_FIT_LAP_MARK });
  return rideOf({
    format: 'fit',
    fileName,
    // FIT's profile subset carries no activity name, so the file's own name is
    // the only name there is. Deliberately not "Imported ride": a rider
    // recognises `2024-07-14-morning-ride` and cannot tell twelve identical
    // placeholders apart.
    name: undefined,
    points: result.activity.records.map(pointOfFitRecord),
    statedElapsedTime: session?.totalElapsedTime,
    statedMovingTime: session?.totalTimerTime,
    statedDistance: session?.totalDistance,
    // #2436 reads FIT's `total_calories`, once a lawfully held file shows it.
    statedCalories: undefined,
    statedLaps: result.activity.laps.map((lap, ordinal) =>
      statedLapOfFit(lap, kinds?.[ordinal] ?? 'lap'),
    ),
    // FIT's `file_id` names the maker of the device or app that wrote it. This
    // client's own export names none (`export-activity.ts` §`fitInputOf`), so
    // an unmarked file naming none is this client's from before #1320, whose
    // lead-in would read as a lap: it lists none.
    //
    // ⚠️ **A file that declares this client's mark and breaks it lists no
    // laps**, whoever it names as its maker, for the same reason.
    listsLaps:
      kinds !== undefined ||
      (marks === 'unmarked' && result.activity.fileId?.manufacturer !== undefined),
    marked: kinds !== undefined,
    faults,
  });
}

/**
 * The fault a FIT file gets when it declares this client's lap mark and a lap
 * carries none, or one this client does not write — #1320.
 */
export const BROKEN_FIT_LAP_MARK =
  'the file marks which of its splits are laps, and a split’s mark is missing or unknown, ' +
  'so its laps are not listed';

function statedLapOfFit(lap: FitLap, kind: LapKind): StatedLap {
  return {
    // A system time cannot be placed on the ride's clock: the lap then starts
    // where the one before it ended (`lapsWithin`).
    startedAt: lap.startTime?.kind === 'instant' ? lap.startTime.instant : undefined,
    elapsedTime: lap.totalElapsedTime,
    movingTime: lap.totalTimerTime,
    distance: lap.totalDistance,
    kind,
  };
}

/**
 * Whether a TCX file is this client's own and marks which splits are laps —
 * #1321's mark, `export-activity.ts` §`tcxLapFiguresOf`.
 *
 * Its own name in `<Creator>`, and a split that only a marked file has: one
 * `Resting`, outside every lap, or one ended at the line, `Location`. A file
 * this client wrote before #1321 says `Active` and `Manual` of every split, so
 * it is not marked, and is read with no laps as it always was.
 */
function marksItsLaps(activity: TrackActivity): boolean {
  return (
    activity.creator === TCX_CREATOR &&
    activity.laps.some((lap) => lap.intensity === 'Resting' || lap.triggerMethod === 'Location')
  );
}

/**
 * A split of this client's marked TCX: `Resting` is outside every lap; a lap
 * ended at the line is whole; one the rider ended (`Manual`) is a part lap.
 * ⚠️ `Manual` means a part lap ONLY here: a TCX from elsewhere writes it for
 * every lap its rider pressed, and those are whole laps.
 */
function kindOfTcxLap(lap: TrackLap, marked: boolean): LapKind {
  if (!marked) return 'lap';
  if (lap.intensity === 'Resting') return 'outside';
  return lap.triggerMethod === 'Location' ? 'lap' : 'part';
}

function readXml(format: 'gpx' | 'tcx', fileName: string, bytes: Uint8Array): ImportedRide {
  // `fatal: true`, unlike the sniffer: at this point the file has claimed to be
  // XML, and bytes that are not valid UTF-8 make it a file whose text cannot be
  // believed rather than a file with an odd character in it.
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch (cause: unknown) {
    throw new ActivityImportError(
      'undecodable',
      'the file claims to be XML and its bytes are not valid UTF-8',
      { cause },
    );
  }
  const result = decode(() => (format === 'gpx' ? decodeGpx(text) : decodeTcx(text)));
  const marked = format === 'tcx' && marksItsLaps(result.activity);
  return rideOf({
    format,
    fileName,
    name: result.activity.name,
    points: result.activity.laps.flatMap((lap) => lap.points),
    // ⚠️ **No stated elapsed time: the span of the samples is it** (#1453).
    // The one time a TCX lap states, `TotalTimeSeconds`, is timer time in
    // Garmin's files and most others' (`statedMovingTimeOf`), so the laps'
    // sum leaves every pause out. Taken as the ride's elapsed time it made a
    // paused ride as long as its moving time, and shorter than its own laps,
    // which run from one `StartTime` to the next. GPX states no time at all.
    statedElapsedTime: undefined,
    statedMovingTime: statedMovingTimeOf(result.activity),
    statedDistance: statedDistanceOf(result.activity),
    statedCalories: statedCaloriesOf(result.activity),
    statedLaps: result.activity.laps.map((lap) => ({
      startedAt: lap.startTime ?? lap.points[0]?.timestamp,
      // ⚠️ **A TCX lap's one time is its MOVING time, and its end is where
      // the next lap starts** (#1320). `TotalTimeSeconds` (the codec's
      // `totalElapsedTime`) is timer time in Garmin's files and most others':
      // it leaves auto-pause out. Read as elapsed time it ended a lap that
      // held a pause early, and cut the slots its averages are taken over.
      // Every `<Lap>` carries a `StartTime`, so a lap runs to the next one's
      // and the last to the ride's last sample — an untimed lap, in
      // `lapsWithin`'s terms — and the stated time is held to that span.
      // This client's own export writes each split's wall-clock span there,
      // which is the same number by either reading (`controller.test.ts`,
      // "reads this client's own TCX splits back with the times it wrote").
      elapsedTime: undefined,
      movingTime: lap.totalElapsedTime,
      distance: lap.totalDistance,
      kind: kindOfTcxLap(lap, marked),
    })),
    // ⚠️ GPX lists no laps: a `<trkseg>` is as often a new segment after a lost
    // signal or a pause as it is a lap, and it states no totals of its own.
    // TCX's `<Creator>` names what wrote the file; this client writes its own
    // name there (`TCX_CREATOR`).
    listsLaps:
      marked ||
      (format === 'tcx' &&
        result.activity.creator !== undefined &&
        result.activity.creator !== TCX_CREATOR),
    marked,
    faults: result.faults.map(faultOf),
  });
}

/**
 * Run a decoder, turning its refusal into this module's error.
 *
 * Narrowed to the codec's two error types rather than catching everything: a
 * `RangeError` from a bug in this client is not a malformed file, and reporting
 * it beside a filename as "this file is bad" would send the rider looking at
 * their archive for a defect that is ours.
 */
function decode<T>(run: () => T): T {
  try {
    return run();
  } catch (cause: unknown) {
    if (cause instanceof FitDecodeError || cause instanceof ActivityXmlError) {
      // A file with more points in it than a decoder takes is a file that is
      // too large, whatever its bytes came to.
      if (cause.code === 'too-many-points') {
        throw new ActivityImportError('too-large', cause.message, { cause });
      }
      throw new ActivityImportError('undecodable', cause.message, { cause });
    }
    throw cause;
  }
}

/**
 * A FIT record as a track point.
 *
 * The two shapes are the same ride sample with one difference, and it is the
 * one that matters here: a FIT timestamp may be a *system* time — seconds since
 * the device powered on — which cannot be placed on an absolute grid at all.
 * Those become `undefined` and are dropped by {@link rideOf}, which is what
 * makes "a file with no absolute times" a named failure rather than a ride
 * dated 1989.
 */
function pointOfFitRecord(record: FitRecord): TrackPoint {
  return {
    timestamp: record.timestamp?.kind === 'instant' ? record.timestamp.instant : undefined,
    position: record.position,
    altitude: record.altitude,
    distance: record.distance,
    speed: record.speed,
    heartRate: record.heartRate,
    cadence: record.cadence,
    power: record.power,
    temperature: record.temperature,
  };
}

/**
 * A sum of the totals a file's laps state, to the thousandth.
 *
 * ⚠️ **A decimal a file wrote is exact as text and not as a float** (#1312):
 * laps stating `5.3`, `10.2` and `12.1` are 27.6 seconds between them, and
 * adding the three floats gives `27.599999999999998`. Stored as it comes, a
 * ride exported with its laps would come back a hair shorter than the same
 * ride exported with none. A thousandth is finer than either XML format is
 * written to and far coarser than the error.
 *
 * ⚠️ **This applies to EVERY file with lap totals, not only this client's
 * own.** A lap from somewhere else that states `12345.678912` metres is
 * stored as `12345.679`: under half a millimetre, and under half a
 * millisecond for a time. A file written to tenths, as this client's are,
 * reads back exactly as it did.
 */
function summed(parts: readonly (number | undefined)[]): number {
  const total = parts.reduce<number>((sum, part) => (part === undefined ? sum : sum + part), 0);
  return Math.round(total * 1000) / 1000;
}

/**
 * The ride's moving time, as a TCX file states it: its laps' `TotalTimeSeconds`
 * (the codec's `totalElapsedTime`) added up — #1453.
 *
 * Timer time, in a file a head unit wrote. This client's own TCX writes each
 * split's share of the ride's ELAPSED time there instead (`export-activity.ts`
 * §`trackActivityOf`), back to back, so for its own file this sum is the span
 * of its samples and the ride comes back with no pause in it, as
 * `LOSSY_CHANNELS` tells the rider before they export (#1323). Held to the
 * elapsed time by {@link rideOf}, as every stated moving time is.
 */
function statedMovingTimeOf(activity: TrackActivity): Seconds | undefined {
  const total = summed(activity.laps.map((lap) => lap.totalElapsedTime));
  return total === 0 ? undefined : seconds(total);
}

function statedDistanceOf(activity: TrackActivity): Metres | undefined {
  const total = summed(activity.laps.map((lap) => lap.totalDistance));
  return total === 0 ? undefined : metres(total);
}

/**
 * The ride's calories, as a TCX file states them: its laps' `Calories` added
 * up — #2435. GPX has no element for them, so a GPX file states none.
 *
 * ⚠️ **Only when EVERY lap states one.** The schema makes the element
 * required, so a lap without it is one whose figure was dropped — a value the
 * reader refused (`Lap/Calories`'s fault) or a writer that left it out, as
 * this client does for a ride with no estimate. A sum that skipped it would
 * be a figure short by a lap, shown as the file's; with none the ride gets
 * the estimate a ride with no stated figure gets. A `0` is a figure, and
 * counts.
 */
function statedCaloriesOf(activity: TrackActivity): Kilocalories | undefined {
  const { laps } = activity;
  if (laps.length === 0 || laps.some((lap) => lap.calories === undefined)) {
    return undefined;
  }
  return kilocalories(laps.reduce((sum, lap) => sum + (lap.calories ?? 0), 0));
}

/**
 * What a split of a file is — #1320, from #1321's mark. Every lap of a file
 * that carries no mark is a `lap`.
 */
type LapKind = 'lap' | 'part' | 'outside';

/** A lap as a file states it, before it is bounded to the ride. */
interface StatedLap {
  readonly startedAt: UnixSeconds | undefined;
  readonly elapsedTime: Seconds | undefined;
  readonly movingTime: Seconds | undefined;
  readonly distance: Metres | undefined;
  readonly kind: LapKind;
}

interface RideInput {
  readonly format: ActivityFileFormat;
  readonly fileName: string;
  readonly name: string | undefined;
  readonly points: readonly TrackPoint[];
  readonly statedElapsedTime: Seconds | undefined;
  readonly statedMovingTime: Seconds | undefined;
  readonly statedDistance: Metres | undefined;
  readonly statedCalories: Kilocalories | undefined;
  readonly statedLaps: readonly StatedLap[];
  /** Whether this file's laps are listed at all. @see lapsWithin */
  readonly listsLaps: boolean;
  /** Whether it is this client's own file, marking which splits are laps. @see lapsWithin */
  readonly marked: boolean;
  readonly faults: readonly ImportedFault[];
}

/**
 * The grid under construction: channel name → its samples, by index.
 *
 * A `Map` of `unknown[]` rather than a mutable `StreamChannels`, and the
 * difference is not cosmetic. A mapped type indexed by a *generic* channel
 * resolves its element type to the **intersection** of all eight quantities, so
 * every write needs a cast — and a cast inside {@link put} is a cast that no
 * longer relates `channel` to `value`, which is precisely the guard that stops
 * a longitude being written into the latitude channel. Keeping the container
 * untyped and {@link put} generic puts the one cast at the assembly step, where
 * it relates nothing and can hide nothing.
 */
type BuiltChannels = Map<StreamChannel, unknown[]>;

/** A sample that has somewhere to go: a point and the instant it happened. */
interface TimedPoint {
  readonly at: UnixSeconds;
  readonly point: TrackPoint;
}

function rideOf(input: RideInput): ImportedRide {
  // Judged before anything can throw, so a file that is refused still carries
  // the one thing the screen can usefully say about it. Every format is judged
  // since #2741 — the field's own note on {@link ImportedRide}.
  const course = courseVerdict(input.points);
  const timed: TimedPoint[] = [];
  // ⚠️ A loop rather than `Math.min(...timestamps)`. A four-hour ride is about
  // 14,400 points and an ultra-endurance file is well past a hundred thousand,
  // and spreading an array that size into a call throws `RangeError: Maximum
  // call stack size exceeded` — on the *large* files, which are exactly the
  // ones nobody tests with. The narrowing in the same pass is what lets
  // `at` be a `UnixSeconds` with no assertion anywhere below.
  let first = Number.POSITIVE_INFINITY;
  let last = Number.NEGATIVE_INFINITY;
  for (const point of input.points) {
    const at = point.timestamp;
    if (at === undefined) {
      continue;
    }
    timed.push({ at, point });
    first = Math.min(first, at);
    last = Math.max(last, at);
  }
  if (timed.length === 0) {
    throw new ActivityImportError(
      'no-timestamped-samples',
      'the file decoded and carried no sample with an absolute time, so there is no ride to ' +
        'place on a timeline',
      { course },
    );
  }
  // Checked before anything is allocated. This is the whole of the bound: past
  // this line the arrays are sized by `sampleCount` and nothing else.
  const sampleCount = last - first + 1;
  if (sampleCount > MAXIMUM_IMPORTED_SAMPLES) {
    throw new ActivityImportError(
      'too-many-samples',
      `the file's samples span ${String(Math.round(sampleCount / 3600))} hours, past the ` +
        `${String(MAXIMUM_IMPORTED_SAMPLES / 3600)}-hour limit this client will build a ` +
        'sample grid for. A span that long is a device clock that jumped rather than a ride',
      { course },
    );
  }

  const built: BuiltChannels = new Map();
  let furthest: number | undefined;
  let powerTotal = 0;
  let powerSamples = 0;
  let hasPosition = false;

  for (const { at, point } of timed) {
    // `Math.round` rather than a floor: a device that samples at 1.0 Hz with a
    // few milliseconds of jitter would otherwise alternate between two slots,
    // and every second sample would overwrite the one before it.
    const index = Math.round(at - first);
    put(built, 'power', index, point.power, sampleCount);
    put(built, 'heartRate', index, point.heartRate, sampleCount);
    put(built, 'cadence', index, point.cadence, sampleCount);
    put(built, 'speed', index, point.speed, sampleCount);
    put(built, 'latitude', index, point.position?.latitude, sampleCount);
    put(built, 'longitude', index, point.position?.longitude, sampleCount);
    put(built, 'altitude', index, point.altitude, sampleCount);
    put(built, 'temperature', index, point.temperature, sampleCount);
    if (point.distance !== undefined && (furthest === undefined || point.distance > furthest)) {
      furthest = point.distance;
    }
    if (point.power !== undefined) {
      powerTotal += point.power;
      powerSamples += 1;
    }
    // Read from the sample rather than from the built channels. Both formats
    // carry a position as one both-or-neither value, so `channels.latitude !==
    // undefined && channels.longitude !== undefined` would be a conjunction
    // whose two halves cannot disagree — a branch no test could distinguish
    // from either half alone, which is a guard in appearance only.
    hasPosition ||= point.position !== undefined;
  }

  /**
   * The wall clock, and the only number here the file cannot inflate: the last
   * sample's timestamp minus the first.
   *
   * ⚠️ **Both stated totals are bounded by this and not by each other.** The
   * clamp below used to compare the stated moving time against the stated
   * *elapsed* time, which is one number a file wrote checked against another
   * number the same file wrote — so `paused-laps.fit` re-encoded with
   * `totalElapsedTime = totalTimerTime = 86_400` read back as a 24-hour ride
   * with 419 samples spanning 418 seconds, and passed the guard whose comment
   * says it prevents exactly that. A device whose clock is corrected mid-ride
   * writes a summary that disagrees with its own records; storing it would put
   * a ride in #11's analysis with an elapsed and a moving time it never had.
   */
  const observedSpan = seconds(last - first);
  const elapsedTime = boundedBy(input.statedElapsedTime, observedSpan);
  /**
   * The distance, in the order of preference the file itself sets.
   *
   * 1. **A total the file states.** A session or lap total is what every other
   *    reader shows for this file, and deriving over the top of it is how an
   *    imported ride ends up disagreeing with the platform it came from.
   * 2. **The largest per-point cumulative distance.** Also the file's own
   *    number, one record at a time rather than one summary.
   * 3. **Derived from the track's positions**, and only then. `track-distance.ts`
   *    owns that rule and the three thresholds it rejects on; the header there
   *    says why it is not the rule `recording/finish.ts` uses.
   *
   * ⚠️ **The derivation is a fallback and never an override** — #231's second
   * criterion, and the reason it sits at the end of a `??` chain rather than
   * inside a `Math.max`. A file that states a distance keeps the one it states,
   * even when this module would have derived a larger one.
   */
  const distance =
    input.statedDistance ??
    (furthest === undefined ? distanceAlongTrack(input.points) : metres(furthest));
  const laps = input.listsLaps
    ? lapsWithin(input.statedLaps, unixSeconds(first), unixSeconds(first + observedSpan), {
        startedAt: first,
        sampleCount,
        built,
        distance,
        marked: input.marked,
      })
    : { laps: [], fault: undefined };
  return {
    format: input.format,
    name: input.name ?? nameFromFileName(input.fileName),
    startedAt: unixSeconds(first),
    elapsedTime,
    // And the moving time is bounded by the elapsed time in turn, which is now
    // itself bounded by the span — so a moving time can never exceed either.
    movingTime: boundedBy(input.statedMovingTime, elapsedTime),
    distance,
    hasPosition,
    averagePower: powerSamples === 0 ? undefined : watts(Math.round(powerTotal / powerSamples)),
    statedCalories: input.statedCalories,
    sampleInterval: IMPORT_SAMPLE_INTERVAL,
    sampleCount,
    // The one cast, and it relates nothing: every entry was written by `put`
    // under its own channel's key, so the object it produces is exactly
    // `StreamChannels`. `putStreamSet` re-validates every sample against the
    // channel's declared resolution regardless, which is the second net.
    channels: Object.fromEntries(built),
    course,
    laps: laps.laps,
    faults: laps.fault === undefined ? input.faults : [...input.faults, laps.fault],
  };
}

/** What {@link lapsWithin} reads of the grid under construction. */
interface LapGrid {
  readonly startedAt: number;
  readonly sampleCount: number;
  readonly built: BuiltChannels;
  readonly distance: Metres;
  /** This client's own file, marking its laps: @see lapsWithin */
  readonly marked: boolean;
}

/**
 * A file's laps, bounded to the ride and made to follow one another — #1320.
 *
 * ## Which files' laps are listed
 *
 * A file lists its laps (`RideInput.listsLaps`) when it names what wrote it
 * and that is not this client: a FIT `file_id` with a manufacturer, a TCX
 * `<Creator>` that is not {@link TCX_CREATOR}. Such a file's laps are the
 * device's own — the rider's lap button, or an auto-lap every so far — and
 * every one of them is a lap. GPX never lists any.
 *
 * ⚠️ **This client's own files list the laps they mark, and no other split.**
 * Since #1316 a file this client writes has a split for the time before a
 * course's first lap, between two that do not meet and after the last
 * (`export-activity.ts` §`splitsOf`), and since #1321 its TCX marks which is
 * which (`Intensity` and `TriggerMethod`). Such a file lists its laps and its
 * part laps, and none of the splits either side, which keep their time — a
 * lap after one still starts where the file says. A file this client wrote
 * before #1321, or one with no splits, carries no mark and is read with no
 * laps, as every such file was before #1320.
 *
 * Its FIT marks them the same way since #1320, in a developer field of this
 * client's own (`fit-lap-mark.ts`), because FIT's own lap fields for it wait
 * on #1471 (ADR 0006 R2). A FIT this client wrote before #1320 names no maker
 * and carries no mark, and lists no laps.
 *
 * A marked file's laps differ from a listed file's in two ways: one lap is
 * listed (its mark says it is a lap, not the ride said again), and a part lap
 * is one. A TCX lap states its share of the ride's distance, so it is held to
 * what the ride covered as a listed lap's is.
 *
 * ## A lap's times
 *
 * - **FIT** states both: a lap ends at `start_time + total_elapsed_time`, and
 *   `total_timer_time` is its moving time.
 * - **TCX** states one, `TotalTimeSeconds`, which is timer time: a lap ends
 *   where the next one starts, the last where the ride's samples do, and the
 *   stated time is its moving time (`readXml` says why).
 * - A FIT lap that states no time runs to the next lap's start, the same way.
 *
 * ## The bounds, because a file is untrusted input
 *
 * - **A lap starts no earlier than the one before it ended, and inside the
 *   ride; it ends no earlier than it starts and no later than the ride.** So
 *   the laps cover no slot twice, and the passes over their slots (here, and
 *   `recording/laps.ts` when the rows are written) are one pass over the ride
 *   between them, whatever the file states. A lap left with no time is
 *   dropped.
 * - A lap's moving time is no more than its elapsed time. Their sum is held
 *   to the ride's own when the rows are written (`recording/laps.ts`
 *   §`lapsToSave`).
 * - A lap's distance is no more than what the ride has left after the laps
 *   before it: together they go no further than the ride did.
 * - Past {@link MAXIMUM_IMPORTED_LAPS}, none are listed, and a fault says so.
 * - Fewer than two left, and none are listed: a single lap is the ride said
 *   again — every file with no splits in it.
 */
function lapsWithin(
  stated: readonly StatedLap[],
  rideStart: UnixSeconds,
  rideEnd: UnixSeconds,
  grid: LapGrid,
): { readonly laps: readonly ImportedLap[]; readonly fault: ImportedFault | undefined } {
  if (stated.length > MAXIMUM_IMPORTED_LAPS) {
    return {
      laps: [],
      fault: {
        code: 'laps-past-limit',
        message:
          `the file states ${String(stated.length)} laps, past the ` +
          `${String(MAXIMUM_IMPORTED_LAPS)} this client will list, so the ride was imported ` +
          'without its laps',
      },
    };
  }
  const within = (value: number, low: number, high: number): number =>
    Math.min(high, Math.max(low, value));
  const laps: ImportedLap[] = [];
  let cursor: number = rideStart;
  let distanceLeft: number = grid.distance;
  stated.forEach((lap, index) => {
    const statedStart = lap.startedAt ?? cursor;
    const startedAt = within(statedStart, cursor, rideEnd);
    // Where the file says the lap ended, before either end is bounded; and a
    // lap that states no time of its own runs to where the next one starts —
    // every TCX lap, whose one time is its moving time (`readXml`).
    const statedEnd =
      lap.elapsedTime === undefined
        ? (stated[index + 1]?.startedAt ?? rideEnd)
        : statedStart + lap.elapsedTime;
    const endsAt = within(statedEnd, startedAt, rideEnd);
    cursor = endsAt;
    const elapsed = endsAt - startedAt;
    if (elapsed <= 0) {
      return;
    }
    if (lap.kind === 'outside') {
      return;
    }
    const recorded = recordedStretch(
      {
        sampleInterval: IMPORT_SAMPLE_INTERVAL,
        channels: {
          speed: slotsOf(grid, 'speed', startedAt, endsAt),
          altitude: slotsOf(grid, 'altitude', startedAt, endsAt),
        },
      },
      false,
    );
    const lapDistance = Math.min(lap.distance ?? recorded.distance, distanceLeft);
    distanceLeft -= lapDistance;
    laps.push({
      startedAt: unixSeconds(startedAt),
      elapsedTime: seconds(elapsed),
      movingTime: seconds(Math.min(lap.movingTime ?? elapsed, elapsed)),
      distance: metres(lapDistance),
      ascent: recorded.ascent,
      partial: lap.kind === 'part',
    });
  });
  // A marked file's one lap is a lap: its mark says so.
  const enough = laps.length > (grid.marked ? 0 : 1);
  return { laps: enough ? laps : [], fault: undefined };
}

/**
 * The samples of one channel in the slots from the one `from` is in up to and
 * not including the one `to` is in — `recording/laps.ts` §`lapSlots`'s rule,
 * on the import's 1 Hz grid. `undefined` for a channel the file did not carry.
 *
 * ⚠️ **A floor, as `lapSlots` is, and not `rideOf`'s `Math.round`.** The
 * row's averages are worked out by `lapSlots` itself when it is written
 * (`import-batch.ts` §`lapRowsOf`), so a lap's distance and climb must be
 * taken over the same slots or a lap ending between two samples — FIT states
 * a lap's time to the millisecond — would count one slot's road that its
 * averages leave out. The two rules for a SAMPLE cannot disagree: every
 * sample time a FIT, GPX or TCX file carries is read as a whole second
 * (FIT's `date_time`; `packages/fit` §`parseIsoInstant` drops a fraction), so
 * `rideOf`'s round moves none of them.
 */
function slotsOf<C extends 'speed' | 'altitude'>(
  grid: LapGrid,
  channel: C,
  from: number,
  to: number,
): (StreamChannelValue[C] | undefined)[] | undefined {
  const samples = grid.built.get(channel);
  if (samples === undefined) {
    return undefined;
  }
  const slot = (at: number): number =>
    Math.min(grid.sampleCount, Math.max(0, Math.floor(at - grid.startedAt)));
  // The one cast, and `put`'s reason: every entry under this key was written
  // by `put` under this channel.
  return samples.slice(slot(from), slot(to)) as (StreamChannelValue[C] | undefined)[];
}

/**
 * A total a file states, if it is not longer than what the file's own samples
 * support — and the supported value otherwise.
 *
 * Absent is the same answer as impossible on purpose: in both cases the number
 * the file offered is not usable, and the derived one is what a reader that had
 * never looked at the summary would show.
 */
function boundedBy(stated: Seconds | undefined, bound: Seconds): Seconds {
  return stated !== undefined && stated <= bound ? stated : bound;
}

/**
 * Write one sample into one channel, creating the channel's array on first use.
 *
 * Lazy, so a ride with no heart-rate strap has **no** `heartRate` channel
 * rather than one full of gaps — which is the difference ADR 0011 draws
 * between "the sensor dropped out" and "there was no sensor".
 */
function put<C extends StreamChannel>(
  built: BuiltChannels,
  channel: C,
  index: number,
  value: StreamChannelValue[C] | undefined,
  sampleCount: number,
): void {
  if (value === undefined) {
    return;
  }
  let samples = built.get(channel);
  if (samples === undefined) {
    samples = new Array<unknown>(sampleCount).fill(undefined);
    built.set(channel, samples);
  }
  samples[index] = value;
}

/** `2024-07-14-morning-ride.fit` → `2024-07-14-morning-ride`. */
function nameFromFileName(fileName: string): string {
  const withoutPath = fileName.split('/').pop() ?? fileName;
  const dot = withoutPath.lastIndexOf('.');
  const stem = dot <= 0 ? withoutPath : withoutPath.slice(0, dot);
  return stem === '' ? fileName : stem;
}
