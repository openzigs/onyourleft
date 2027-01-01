// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Bulk import: hundreds of files, one report, no file able to stop the rest.
 *
 * ## The failure this module exists to prevent
 *
 * A rider arriving from another platform has a bulk export: a directory of a
 * few hundred files somebody else wrote, spanning a decade of firmware. **One
 * of them will fail.** ADR 0009 chose file-based interoperability as this
 * project's entire interoperability surface, so this is the migration path in —
 * and an importer that stops at the first bad file turns a ten-year history
 * into "import failed" with no indication of which file, why, or what did land.
 *
 * So the contract is per file, and it is the whole of #51's first two
 * acceptance criteria:
 *
 * - every file gets its own outcome, **named by filename**;
 * - a failure is an outcome, not an exception, and the batch continues;
 * - what imported before a failure stays imported.
 *
 * ## Cancelling is not rolling back
 *
 * A rider who cancels half way through three hundred files wants the import to
 * *stop*, not to be undone: the hundred and fifty rides already on disk are
 * theirs and re-importing them would take as long again. So cancelling stops
 * the loop and the files not yet reached are reported as cancelled. Nothing is
 * deleted. #51's last criterion says exactly this, and
 * `import-batch.test.ts` asserts it by reading the imported rides back through
 * a **fresh** store connection after the cancellation.
 *
 * ## Deduplication is against the real local store
 *
 * `findActivityByOriginalFileHash` (#26) is the lookup, and it is athlete-scoped
 * by the store's own signature — there is no unscoped spelling to get wrong.
 * The id of an imported activity is **not** derived from the file's hash, and
 * that is deliberate: a hash-derived id would make a second import of the same
 * file overwrite the first *by primary key*, so the dedup check could be deleted
 * entirely and every "no duplicate" test would still pass. With a fresh id per
 * file, removing the check produces a second activity, which is what makes the
 * test in `import-batch.test.ts` a test.
 */

import { seconds, unixSeconds, type UnixSeconds } from '@onyourleft/domain';
import {
  lapId,
  type ActivityCalories,
  type ActivityId,
  type AthleteId,
  type AthleteRecord,
  type NewActivity,
  type NewLap,
  type RecordedCourseLap,
} from '@onyourleft/store';

import { CompressedFileError, nameInside, type CompressedFaultCode } from './compressed-file';
import type { CourseVerdict } from './course-shaped';
import { fileTooLargeDetail, MAXIMUM_IMPORT_FILE_BYTES } from './file-format';
import {
  ActivityImportError,
  readActivityFile,
  type ImportFaultCode,
  type ImportedFault,
  type ImportedFaultCode,
  type ImportedRide,
} from './read-activity-file';
import { loadSummaryToStore } from '../analysis/summary';
import { rideFactsOf } from '../progress/ride-facts';
import { calorieRiderFor } from '../athlete/calorie-inputs';
import { recordedRideCalories } from '../recording/totals';
import { lapsToSave } from '../recording/laps';
import type { TransferStore } from './store-port';

/**
 * One file waiting to be imported.
 *
 * The bytes are **lazy**. A browser's `File` reads from disk on demand, and a
 * three-hundred-file archive read eagerly is every ride in memory at once — the
 * shape #127 removed from the FIT decoder, reintroduced one layer up. Nothing
 * here holds a file's bytes past its own iteration.
 */
export interface ImportSource {
  /** As the rider sees it in their archive, including any directory prefix. */
  readonly fileName: string;
  /**
   * The file's size, where the source knows it without reading the file. One
   * larger than {@link MAXIMUM_IMPORT_FILE_BYTES} is refused and never read.
   */
  readonly byteLength?: number | undefined;
  /** `signal` is the batch's: a source that takes its time over one file stops at it. */
  bytes(signal?: AbortSignal): Promise<Uint8Array>;
}

/** What became of one file. */
export type ImportOutcomeKind =
  /** A new ride is on disk. */
  | 'imported'
  /** These exact bytes are already imported; nothing was written. */
  | 'duplicate'
  /** Named, with a reason. The batch carried on. */
  | 'failed'
  /** The rider cancelled before this file was imported. Nothing was written. */
  | 'cancelled';

/** Why a file failed, beyond what the codec itself can say. */
export type ImportFailureCode =
  | ImportFaultCode
  | CompressedFaultCode
  /** The file could not be read off the disk at all. */
  | 'unreadable'
  /** It decoded, and the store refused or failed to hold it. */
  | 'not-stored';

/**
 * What a rider is told about a file that was not imported, in one plain
 * sentence per kind of failure — #4017, draft wording for the owner.
 *
 * The codec's own message ({@link ImportOutcome.reason}) names the byte or the
 * character it stopped at, which helps whoever reports a bug and nobody else,
 * so the screen says this and puts the reason behind a Details toggle. Neither
 * ever carries a coordinate's value: the codecs name the field and the
 * constraint (ADR 0004 decision D), and these sentences name no number at all.
 */
export const FAILURE_SENTENCE: Readonly<Record<ImportFailureCode, string>> = {
  'unsupported-format': 'This isn’t a FIT, GPX or TCX file, so it isn’t a ride this app can read.',
  undecodable: 'This file isn’t a ride this app can read. It may be damaged or incomplete.',
  'no-timestamped-samples': 'This file has no times in it, so it isn’t a ride this app can read.',
  'too-many-samples': 'This ride is longer than this app can import.',
  'too-large': 'This file is larger than this app can import.',
  // #5284, draft wording for the maintainer.
  archive:
    'This is a .zip archive, not a ride. Unzip it on your device first, then choose the files or the folder from it.',
  'compressed-unopened':
    'This compressed file could not be opened. Unpack it on your device first, then choose the file from it. If it can’t be unpacked, it may be empty, damaged or incomplete.',
  'compressed-unsupported':
    'This browser can’t open a compressed file. Unpack it on your device first, then choose the file from it.',
  'compressed-twice':
    'This file was compressed twice. Unpack it on your device first, then choose the file from it.',
  'opens-too-large': 'The file in this compressed file is larger than this app can import.',
  unreadable: 'This file could not be read from your device. Choose it again and retry.',
  'not-stored': 'This ride could not be saved on this device, so nothing was imported.',
};

/** One row of the import report. Always carries the filename. */
export interface ImportOutcome {
  readonly fileName: string;
  readonly kind: ImportOutcomeKind;
  /** The ride this file became, or the one it duplicates. */
  readonly activityId: ActivityId | undefined;
  /** One sentence, for a `failed` or `duplicate` row. */
  readonly reason: string | undefined;
  readonly code: ImportFailureCode | undefined;
  /**
   * Whether this file looked like a **course** rather than a ride — #232, and
   * `course-shaped.ts` for the rule.
   *
   * Carried on **every** kind of outcome that decoded a file, including
   * `duplicate` and `failed`, and that is the point of putting it here rather
   * than on {@link ImportedRide} alone: the two outcomes a rider most needs
   * the offer on are the file that was refused for having no times — which is
   * what a planner exports — and the file they already imported as a ride
   * yesterday. `undefined` where there was no decoded file behind the row.
   */
  readonly course: CourseVerdict | undefined;
  /**
   * What was wrong with a file that imported anyway — a truncated tail, a
   * coordinate out of range. Empty for a clean file. The report says each in
   * plain words ({@link faultSentences}); the codec's own are its `message`.
   */
  readonly faults: readonly ImportedFault[];
}

/** What a rider is told about one kind of fault in a file that imported anyway. */
export type FaultSentenceKind =
  | 'cut-short'
  | 'part-unreadable'
  | 'not-checked'
  | 'readings-left-out'
  | 'times-left-out'
  | 'device-named-twice'
  | 'extra-readings-left-out'
  | 'laps-past-limit'
  | 'lap-marks-damaged';

/**
 * The plain sentence for each kind of fault in a file that **was** imported —
 * #4082, draft wording for the owner, as #4017's sentences are for a file
 * that was not.
 *
 * The codec's own sentence names the byte or the character it stopped at, the
 * FIT field number or the XML element, which helps whoever reports a bug and
 * nobody else; the report's Detail column says these instead and keeps the
 * codec's behind a Details toggle. None carries a number of any kind, so none
 * can carry a coordinate's value (CLAUDE.md §6, ADR 0004 decision D).
 */
export const FAULT_SENTENCE: Readonly<Record<FaultSentenceKind, string>> = {
  'cut-short': 'This file is cut short, so the end of the ride may be missing.',
  'part-unreadable': 'Part of this file could not be read, so some of the ride may be missing.',
  'not-checked':
    'This file is missing the check at its end, so it could not be checked for damage.',
  'readings-left-out': 'Some readings in this file were not valid, so they were left out.',
  'times-left-out': 'Some readings in this file had no usable time, so they were left out.',
  'device-named-twice':
    'This file names the device that recorded it twice, so the first one was kept.',
  'extra-readings-left-out':
    'This file has more extra readings than this app keeps, so some were left out. The ride itself is complete.',
  'laps-past-limit':
    'This file lists more laps than this app can show, so the ride was imported without its laps.',
  'lap-marks-damaged':
    'This file’s lap marks are damaged, so the ride was imported without its laps.',
};

/**
 * Which plain sentence a fault is said with — #4082.
 *
 * ⚠️ The codes a codec only ever THROWS are here because the type admits them,
 * and say that part of the file could not be read: a thrown code is a refused
 * file (`failure` below), never a fault on an imported one.
 */
export function faultSentenceKind(code: ImportedFaultCode): FaultSentenceKind {
  switch (code) {
    case 'truncated-file':
    case 'truncated-record':
      return 'cut-short';
    case 'missing-file-crc':
      return 'not-checked';
    case 'invalid-field-value':
    case 'invalid-value':
      return 'readings-left-out';
    case 'invalid-timestamp':
    case 'compressed-timestamp-without-reference':
      return 'times-left-out';
    case 'duplicate-file-id':
      return 'device-named-twice';
    case 'laps-past-limit':
      return 'laps-past-limit';
    case 'broken-lap-mark':
      return 'lap-marks-damaged';
    case 'too-many-developer-fields':
      return 'extra-readings-left-out';
    case 'too-many-laps':
      return 'laps-past-limit';
    case 'undefined-local-message-type':
    case 'empty-definition':
    case 'too-many-messages':
    case 'file-too-large':
    case 'file-too-short':
    case 'bad-header-size':
    case 'bad-signature':
    case 'bad-header-crc':
    case 'bad-file-crc':
    case 'doctype-forbidden':
    case 'unexpected-end':
    case 'mismatched-end-tag':
    case 'malformed-markup':
    case 'unknown-entity':
    case 'bad-character-reference':
    case 'depth-limit-exceeded':
    case 'attribute-limit-exceeded':
    case 'document-too-large':
    case 'too-many-points':
    case 'duplicate-attribute':
    case 'unbound-namespace-prefix':
    case 'malformed-document':
    case 'wrong-root-element':
      return 'part-unreadable';
  }
}

/**
 * A file's faults said plainly: one sentence per kind, each once, in the order
 * first found — a GPX with three hundred points out of range is told it once.
 */
export function faultSentences(faults: readonly ImportedFault[]): readonly string[] {
  return [...new Set(faults.map((fault) => FAULT_SENTENCE[faultSentenceKind(fault.code)]))];
}

/** Where the batch has got to. Emitted after every file. */
export interface ImportProgress {
  /** Files finished, in any outcome. */
  readonly completed: number;
  readonly total: number;
  /** The outcome just recorded. */
  readonly outcome: ImportOutcome;
}

/** The whole batch, counted. */
export interface ImportReport {
  readonly outcomes: readonly ImportOutcome[];
  readonly imported: number;
  readonly duplicates: number;
  readonly failed: number;
  readonly cancelled: number;
}

/** @see importActivityFiles */
export interface ImportBatchOptions {
  readonly sources: readonly ImportSource[];
  readonly store: TransferStore;
  readonly athleteId: AthleteId;
  newActivityId(): ActivityId;
  now(): UnixSeconds;
  digest(bytes: Uint8Array): Promise<string>;
  /**
   * The IANA zone written into every imported ride's `startedAtTimeZone`.
   *
   * ⚠️ **It is the importing device's zone, which for a ride recorded
   * elsewhere is a fallback and not a fact.** GPX and TCX carry UTC instants
   * and no zone at all; FIT's profile subset decoded here carries none either,
   * and the offset derivable from a local timestamp is an offset rather than an
   * IANA identifier. `startedAtTimeZone` is not optional (#26), so a ride
   * brought across from a holiday abroad renders in the zone of the machine
   * that imported it until a rider can correct it — which is its own issue.
   * The importer's zone is at least true of something and is the closest guess
   * available; `UTC` would assert a place the ride was not.
   */
  readonly timeZone: string;
  /**
   * The importing athlete's row, read once before the batch, for the
   * heart-rate calorie estimate of a ride with no power — #2433. Its current
   * sex, year of birth and weight are what an imported ride is estimated with,
   * and the figure is then frozen with the ride. Absent, a ride with power
   * still gets its figure and a heart-rate ride gets none.
   */
  readonly athlete?: AthleteRecord | undefined;
  /** Aborting stops the loop, and the file being read. Nothing already written is undone. */
  readonly signal?: AbortSignal | undefined;
  readonly onProgress?: ((progress: ImportProgress) => void) | undefined;
}

/**
 * Import every file, and report on every file.
 *
 * **Never throws for anything a file did.** The only exceptions that escape are
 * the ones that mean this client is broken rather than the archive.
 */
export async function importActivityFiles(options: ImportBatchOptions): Promise<ImportReport> {
  const outcomes: ImportOutcome[] = [];
  const total = options.sources.length;

  for (const source of options.sources) {
    // Checked at the top of the iteration, so the file being cancelled is one
    // that has not been written rather than one written and then reported as
    // cancelled — which would leave the report disagreeing with the disk.
    if (options.signal?.aborted === true) {
      outcomes.push(
        cancelled(source, 'cancelled before this file was reached; nothing was written for it'),
      );
      continue;
    }
    const outcome = await importOne(source, options);
    outcomes.push(outcome);
    options.onProgress?.({ completed: outcomes.length, total, outcome });
  }

  return {
    outcomes,
    imported: countOf(outcomes, 'imported'),
    duplicates: countOf(outcomes, 'duplicate'),
    failed: countOf(outcomes, 'failed'),
    cancelled: countOf(outcomes, 'cancelled'),
  };
}

function countOf(outcomes: readonly ImportOutcome[], kind: ImportOutcomeKind): number {
  return outcomes.filter((outcome) => outcome.kind === kind).length;
}

/**
 * One file, start to finish.
 *
 * ⚠️ **This is the `try` that keeps the batch alive**, and it is the mutation
 * `import-batch.test.ts` re-runs: removing it and letting the error propagate
 * turns three hundred files into one exception, which is the exact behaviour
 * #51's first criterion rejects.
 */
async function importOne(
  source: ImportSource,
  options: ImportBatchOptions,
): Promise<ImportOutcome> {
  if (source.byteLength !== undefined && source.byteLength > MAXIMUM_IMPORT_FILE_BYTES) {
    return failure(source, 'too-large', fileTooLargeDetail(source.byteLength, undefined));
  }
  let bytes: Uint8Array;
  try {
    bytes = await source.bytes(options.signal);
  } catch (error: unknown) {
    if (options.signal?.aborted === true) return cancelled(source, CANCELLED_WHILE_READ);
    if (error instanceof CompressedFileError) return failure(source, error.code, error.message);
    // Separate from a decode failure on purpose. "This file could not be read"
    // is a permission or a removed drive and the rider's next step is
    // different from "this file is not an activity file".
    return failure(source, 'unreadable', messageOf(error));
  }

  let sha256: string;
  let ride: ImportedRide;
  try {
    sha256 = await options.digest(bytes);
    // Asked again before the longest step, which cannot be stopped once begun.
    if (options.signal?.aborted === true) return cancelled(source, CANCELLED_WHILE_READ);
    ride = readActivityFile(nameInside(source.fileName), bytes);
  } catch (error: unknown) {
    if (error instanceof ActivityImportError) {
      return failure(source, error.code, error.message, error.course);
    }
    return failure(source, 'unreadable', messageOf(error));
  }

  // The dedup read, and the two writes, are the part that can fail for reasons
  // that are about this device rather than about the file — a full disk, a
  // transaction aborted by a background tab. Reported as `not-stored` so the
  // report does not accuse the archive of something the browser did.
  try {
    const existing = await options.store.findActivityByOriginalFileHash(options.athleteId, sha256);
    if (existing !== undefined) {
      // A row carrying this hash is a duplicate only if the ride behind it is
      // actually there. Until #1320 `storeRide` wrote the activity first and
      // compensated by deleting it if the streams did not land — and that
      // compensating delete could itself fail, which is #166: the row
      // survived carrying the file's hash, every later retry of that file was
      // reported as a duplicate of a ride with no data, and no amount of
      // retrying fixed it because the thing being matched *was* the broken
      // row. The write is one transaction now and leaves no such row, but a
      // device that imported before it may still hold one.
      //
      // Checking for the streams closes that at the read side. The inference
      // is sound rather than a guess: `originalFile` is written by this
      // importer and nothing else, so a row with this hash and no stream set
      // can only be a half-written import from this path.
      const stored = await options.store.getStreamSet(options.athleteId, existing.id);
      if (stored !== undefined) {
        return {
          fileName: source.fileName,
          kind: 'duplicate',
          activityId: existing.id,
          reason: `already imported as “${existing.name}”; nothing was written`,
          code: undefined,
          course: ride.course,
          faults: [],
        };
      }
      // Not swallowed: a delete that fails means the import below would leave
      // a second row with the same hash — so it is reported as `not-stored` by
      // the catch beneath.
      await options.store.deleteActivity(options.athleteId, existing.id);
    }
    const activityId = await storeRide(options, source, ride, sha256);
    return {
      fileName: source.fileName,
      kind: 'imported',
      activityId,
      reason: undefined,
      code: undefined,
      course: ride.course,
      faults: ride.faults,
    };
  } catch (error: unknown) {
    return failure(source, 'not-stored', messageOf(error), ride.course);
  }
}

/**
 * Write the ride — its activity, its samples and its laps — in one store write
 * (`putFinishedRide`), as a recorded ride is written (`recording/finish.ts`).
 *
 * ⚠️ **All of it or none of it** (#1320). Written as an activity, then its
 * samples, then a lap at a time, a part that failed left the parts before it
 * behind: a ride with no samples carrying the file's hash (#166), or a ride
 * with some of its laps. One transaction leaves nothing behind for a failure,
 * so the rider's retry imports the file once, whole.
 */
async function storeRide(
  options: ImportBatchOptions,
  source: ImportSource,
  ride: ImportedRide,
  sha256: string,
): Promise<ActivityId> {
  const id = options.newActivityId();
  // #2435: the file's own figure, when it states one — shown as *from the
  // file* rather than recomputed (epic #2430, question 5). Else #2433's: by
  // the rule a recorded ride's figure is worked out by (`recording/totals.ts`
  // §`recordedRideCalories`), from the decoded channels.
  const calories: ActivityCalories | undefined =
    ride.statedCalories === undefined
      ? recordedRideCalories(ride, calorieRiderFor(options.athlete, ride.startedAt))
      : { energy: ride.statedCalories, basis: 'file' };
  const record: NewActivity = {
    id,
    athleteId: options.athleteId,
    name: ride.name,
    startedAt: ride.startedAt,
    startedAtTimeZone: options.timeZone,
    elapsedTime: ride.elapsedTime,
    movingTime: ride.movingTime,
    distance: ride.distance,
    hasPosition: ride.hasPosition,
    ...(ride.averagePower === undefined ? {} : { averagePower: ride.averagePower }),
    ...(calories === undefined ? {} : { calories }),
    // The threshold-independent half of this ride's load (#77), computed here
    // because the samples are already in hand — the importer has just decoded
    // them and is about to write them. Doing it later would mean decoding the
    // same channels a second time, which is the read the fitness chart's own
    // criterion forbids. `analysis/summary.ts` records why the load itself is
    // not stored: it depends on a threshold the rider can change.
    // #1084: marked rather than left bare when nothing could give a load.
    ...loadSummaryToStore(
      { power: ride.channels.power, heartRate: ride.channels.heartRate },
      ride.sampleInterval,
    ),
    // The key names the file this ride came from — `source.fileName`, the name
    // in the rider's archive, and **not** `ride.name`, which for GPX and TCX is
    // the `<name>` written inside the document and for FIT is derived from the
    // filename anyway. Those two differ for every XML file with a track name,
    // so the key that claimed to name a file was naming a ride. The hash is
    // what #26's `[athleteId+originalFileSha256]` index deduplicates on. Phase 1
    // keeps the reference and not the bytes — there is no original-file object
    // store yet — so re-exporting produces a file this client wrote rather than
    // the one the rider imported.
    originalFile: { key: source.fileName, sha256 },
    // #947: the badges' facts, from the samples already in hand. A file cannot
    // say whether a workout was finished or a ghost raced, so it says neither.
    rideFacts: rideFactsOf({
      power: ride.channels.power,
      altitude: ride.channels.altitude,
      sampleInterval: ride.sampleInterval,
    }),
    createdAt: options.now(),
  };
  // `visibility` is left unset deliberately: the store applies ADR 0004's
  // `private` default. An importer that chose a visibility would be choosing
  // one for somebody else's ten-year history.
  return options.store.putFinishedRide({
    activity: record,
    streams: {
      activityId: id,
      athleteId: options.athleteId,
      startedAt: ride.startedAt,
      sampleInterval: ride.sampleInterval,
      sampleCount: ride.sampleCount,
      channels: ride.channels,
    },
    laps: lapRowsOf(ride, id),
  });
}

/**
 * The lap rows of an imported ride — #1320.
 *
 * Through `recording/laps.ts` §`lapsToSave`, the rule a recorded ride's rows
 * are made by, so the two cannot differ: each row's averages and highs are
 * worked out from the imported samples in its slots and never taken from the
 * file, and the rows' moving times are held to the ride's own. A file lap is
 * a lap with no course under it, as a lap the rider marks is (#1318): its
 * distance and climb are the ones `read-activity-file.ts` §`lapsWithin` gave
 * it. It is a part lap only where this client's own file marks one (#1321):
 * no other file can say a lap stopped short.
 *
 * The marks' moving times are the laps' own, run together: a lap's moving
 * time is the difference of its two marks, which is all `lapsToSave` reads.
 *
 * ⚠️ **Each lap's id is derived from the ride's and its place in it**, so an
 * import needs no second id source. The ride's id is fresh per file, so a
 * lap id is too.
 */
function lapRowsOf(ride: ImportedRide, activityId: ActivityId): readonly NewLap[] {
  let movedBefore = 0;
  const ridden = ride.laps.map((lap): RecordedCourseLap => {
    const from = { at: lap.startedAt, movingTime: seconds(movedBefore) };
    movedBefore += lap.movingTime;
    return {
      from,
      to: {
        at: unixSeconds(lap.startedAt + lap.elapsedTime),
        movingTime: seconds(movedBefore),
      },
      distance: lap.distance,
      ...(lap.ascent === undefined ? {} : { ascent: lap.ascent }),
      ...(lap.partial ? { partial: true as const } : {}),
    };
  });
  let ordinal = 0;
  return lapsToSave(
    ridden,
    {
      startedAt: ride.startedAt,
      sampleInterval: ride.sampleInterval,
      sampleCount: ride.sampleCount,
      channels: ride.channels,
    },
    activityId,
    () => lapId(`${activityId}:lap:${String(ordinal++)}`),
    ride.movingTime,
  );
}

/** Said of the file that a cancelled batch was in the middle of (#5284). */
const CANCELLED_WHILE_READ = 'cancelled while this file was being read; nothing was written for it';

function cancelled(source: ImportSource, reason: string): ImportOutcome {
  return {
    fileName: source.fileName,
    kind: 'cancelled',
    activityId: undefined,
    reason,
    code: undefined,
    course: undefined,
    faults: [],
  };
}

function failure(
  source: ImportSource,
  code: ImportFailureCode,
  reason: string,
  course?: CourseVerdict,
): ImportOutcome {
  return {
    fileName: source.fileName,
    kind: 'failed',
    activityId: undefined,
    reason,
    code,
    course,
    faults: [],
  };
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
