// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **Everything this device holds about one athlete, in files they can keep.**
 *
 * [#35](https://github.com/openzigs/onyourleft/issues/35)'s first acceptance
 * criterion — *"Export produces every activity as its original uploaded file
 * plus a machine-readable manifest of account data"* — in the shape a
 * local-first client can have it, and the only shape it can have today: #35's
 * *original uploaded file* is an object-storage key, and there is no object
 * storage. What there is instead is the ride, re-encoded through the codec that
 * wrote it, plus everything an activity file cannot carry.
 *
 * #35 says why this matters more than the legal argument, and it is worth
 * quoting rather than paraphrasing:
 *
 * > **this project's pitch is that it is the free, open alternative that does
 * > not hold your data hostage.** A migration path out is the credibility of
 * > that pitch. A user who cannot leave has not chosen to stay.
 *
 * Until now that promise had an importer and no exporter above one ride at a
 * time. `import-batch.ts` reads a folder; this is its mirror.
 *
 * ## It is `retained`, and the whole file turns on that
 *
 * `privacy/boundaries.ts` splits every boundary two ways. This one faces the
 * athlete, so the coordinates are **true and untrimmed** and the privacy zones
 * are **in the manifest** — they are the athlete's own record of where their
 * home is, and an export that withheld them would be withholding the thing that
 * is hardest to reconstruct. #35: *"privacy zones protect the user from others,
 * not from themselves."*
 *
 * ⚠️ **So the file this produces is exactly as sensitive as the rides**, and
 * more concentrated: one archive with every trace and every zone centre in it.
 * That is the correct trade for a data-portability export and it is not a
 * reason to weaken the export — but a screen offering it should say so, and
 * nothing here should ever be uploaded anywhere by default.
 *
 * ## The private key is not in it, and that is checked rather than argued
 *
 * The manifest carries the device's **public** key, because that is the
 * identity a verifier needs and `identity.ts` says it is safe to publish. The
 * private half is a non-extractable `CryptoKey`, so serialising the record
 * wholesale would emit `{}` — which is worse than omitting it, because it looks
 * like the key was exported and it was not. {@link accountManifest} therefore
 * names the two fields it takes rather than spreading the row, and
 * `export-everything.test.ts` asserts a known key's bytes appear nowhere in the
 * output, using the same `extractableDeviceKey` fixture #61's second criterion
 * exists for.
 *
 * ## The signed record travels beside the ride, not inside it
 *
 * [#221](https://github.com/openzigs/onyourleft/issues/221) found the pair of
 * holes this file and `erase-device.ts` had between them: `activityRecords` and
 * `laps` both went in the erase and neither came out in the export, so a rider
 * who did the responsible thing — export everything, then erase — lost both,
 * silently, and the manifest did not say so. ADR 0014 D-7 makes the record half
 * permanent: the private key is non-extractable, so an erased identity can never
 * sign again and a destroyed record can never be re-minted.
 *
 * [ADR 0019](../../../../docs/adr/0019-signed-records-in-an-export.md) decides
 * how one travels: **its own `.record.json` beside the activity file**, not
 * inline in this manifest and not inside the FIT file. The short version of why
 * not the other two is worth having here, because both look tidier from a
 * distance:
 *
 * - **Not inline**, because the manifest is the most sensitive file in the
 *   archive — it carries the privacy zones, which are a home address stated
 *   precisely — and a record is the *least* sensitive thing this project
 *   produces. Welding them means an athlete cannot hand somebody one ride's
 *   record without handing over the file with their home in it.
 * - **Not a FIT developer field**, because it is circular: a record's
 *   `contentHash` is the SHA-256 of the file it vouches for, and putting the
 *   record inside that file changes the file's bytes.
 *
 * ⚠️ **Nothing here signs anything.** ADR 0014: *"re-signing an old ride with a
 * new key would be the device asserting something it did not witness."* An
 * export moves records. A ride with none exports cleanly and its manifest entry
 * says `"signedRecord": null`.
 *
 * ⚠️ **And the record's `contentHash` will not match the file beside it**, in
 * general — that file is a re-encode, and the same ride exported as GPX and as
 * TCX is two files and one record. So the check that applies to an archive is
 * `verifyRecordSignature` (authentic, and whose), not `verifyActivityRecord`
 * (which also checks the file, and would correctly answer `content-mismatch`).
 * ADR 0019 D-4.
 *
 * ## The report never holds the bytes
 *
 * A library of five hundred four-hour rides is gigabytes. {@link exportEverything}
 * hands each file to `onFile` as it is produced and keeps only the outcome, so
 * *this function* holds one ride at a time rather than the library. That is a
 * deliberate asymmetry with {@link ExportedActivity}, which does return its
 * bytes: one ride fits in memory and a caller wants it there.
 *
 * In the Android and iOS apps the sink is one archive written in parts (#5068,
 * `export-archive.ts`), so there it is true of the app as well.
 *
 * ⚠️ **In a browser it is a claim about this function and not about the tab**, and the
 * first version of this comment overreached by saying "peak memory is one
 * ride". `main.tsx`'s `saveWithAnchor` creates an object URL per file and
 * revokes it on a timer, so a bulk run holds every blob alive until those
 * timers fire — and a browser's own guard on many downloads in quick
 * succession is a separate problem for the same code. Both are the *sink*'s to
 * fix, and neither is fixed here; what this function guarantees is that it does
 * not itself accumulate.
 */

import {
  readReplanRecord,
  type ReplanRecord,
  type SignedActivityRecord,
  type UnixSeconds,
  type WorkoutGoals,
} from '@onyourleft/domain';
import {
  SIDE_SESSION_KINDS,
  StoreDecodeError,
  type ActivityId,
  type AthleteId,
  type FramingCheckRecord,
  type RideFacts,
  type RideWriteUpRecord,
  type RideWriteUpSourceRecord,
  type RiderTextKind,
  type RiderTextRecord,
  type SideCameraReportRecord,
  type SideSessionKind,
  type SideSessionSourceRecord,
  type SideSessionSummaryRecord,
  type WorkoutBlockFact,
  type WorkoutGoalsRead,
  workoutBlockFactsOf,
  type ActivitySummary,
  type RouteRecord,
  type WorkoutRecord,
} from '@onyourleft/store';

import { webCryptoDigest } from './browser';
import {
  ActivityExportError,
  exportActivity,
  fileStemOf,
  RIDE_UNREADABLE_TEXT,
} from './export-activity';
import type { ActivityFileFormat } from './file-format';
import type { AccountStore, DownloadableFile, TransferStore } from './store-port';

/**
 * One ride's line in the manifest.
 *
 * `written: false` is the important case: it names a ride the archive does
 * **not** contain, so the index is a record of the athlete's library rather
 * than only of this run's successes.
 */
export interface ManifestEntry {
  readonly activityId: ActivityId;
  readonly fileName: string;
  readonly written: boolean;
  readonly reason?: string;
  /**
   * The signed record's file name, or **`null`** when this ride has none —
   * #221's fifth criterion, ADR 0019 D-2.
   *
   * ⚠️ **`null` and not `undefined`, and that is the whole point of the
   * member.** `JSON.stringify` omits an `undefined`, and an omitted member puts
   * a reader straight back where they started: unable to tell "this ride never
   * had a record" from "the export dropped it". A record is destroyed by the
   * erase and can never be re-minted (ADR 0014 D-7), so that distinction is the
   * difference between a rider knowing what they lost and not.
   *
   * `{ unreadable }` for a record that is here and cannot be read (#5208).
   */
  readonly signedRecord: string | { readonly unreadable: string } | null;
  /**
   * What the side camera's report said about this ride — #388 — or **`null`**
   * when it was not filmed, for {@link signedRecord}'s reason: an omitted
   * member cannot be told from one the export dropped.
   *
   * The sentences, and since #801 the session's pose summary under `pose` —
   * differences only (ADR 0035 D-6), `null` when the session compared
   * nothing. No picture and no pose point is on the row to export.
   *
   * ⚠️ **A report on this device that could not be read is the third value,
   * `{ unreadable: … }`**, and neither `null` nor an aborted export (#561's
   * review): `null` would say the ride was never filmed, and one row a later
   * build wrote used to throw out of the loop and take the rider's whole
   * pre-erase safety net with it. The ride's file and every other ride are
   * still written, and this entry says what the archive could not carry.
   */
  readonly sideCameraReport:
    | {
        readonly summary: string;
        readonly observations: readonly string[];
        readonly pose: ManifestPoseSummary | null;
      }
    | { readonly unreadable: string }
    | null;
  /**
   * A model's write-up of this ride — #800, ADR 0035 — or **`null`** when no
   * model was asked, and `{ unreadable: … }` for a row this build cannot read,
   * both for {@link sideCameraReport}'s reasons. Named field by field
   * ({@link ManifestRideWriteUp}), never the row spread.
   */
  readonly rideWriteUp: ManifestRideWriteUp | { readonly unreadable: string } | null;
  /**
   * What this ride's badges (#947) are earned from — `packages/store`
   * §`RideFacts` — or **`null`** where nothing has worked them out, for
   * {@link signedRecord}'s reason. Named field by field
   * ({@link ManifestRideFacts}). Two of them — a workout finished, a ghost
   * raced — are known only to the ride that recorded them and no activity
   * file carries either, so this is the only copy that leaves the device.
   */
  readonly rideFacts: ManifestRideFacts | null;
}

/** @see ManifestEntry.rideFacts — absent members are absent, never zero. */
export interface ManifestRideFacts {
  readonly ascent?: number;
  readonly bestPower?: readonly { readonly duration: number; readonly power: number }[];
  readonly workoutFinished?: boolean;
  readonly ghostRaced?: boolean;
  /**
   * Every re-plan decision made on the ride — #1244, ADR 0048 P9: each
   * accepted or refused move, the rule that decided and when, and a move
   * accepted and then not ridden. Like the two above it is known only to the
   * ride that recorded it, so this is the only copy that leaves the device.
   */
  readonly replans?: readonly ReplanRecord[];
  /** How many of the ride's re-plan records could not be read (`RideFacts.replansDropped`). */
  readonly replansDropped?: number;
  /**
   * The private races the ride was ridden in, each as its room told this
   * device — #785, `RideFacts.races`: this rider's place and how many finished,
   * and nothing of any other rider. Known only to the ride that recorded them,
   * so this is the only copy that leaves the device (#1360's review, B1).
   */
  readonly races?: readonly ManifestRoomRace[];
  /**
   * The blocks of each workout ridden on the ride, and what was ridden in
   * each — #1319, `RideFacts.workoutBlocks`. Where each block began and ended
   * is known only to the ride that recorded it, so this is the only copy that
   * leaves the device.
   */
  readonly workoutBlocks?: readonly WorkoutBlockFact[];
}

/** A race as the manifest carries it, field by field. @see ManifestRideFacts.races */
export interface ManifestRoomRace {
  readonly roomId: string;
  readonly place: number | null;
  readonly finishers: number | null;
  readonly crossedTheLine?: true;
  /** #1364: this rider's place among the riders across, and how many were. */
  readonly placeAcross?: number;
  readonly across?: number;
}

/**
 * A side-camera session's pose summary as the manifest carries it — #801, the
 * store's `SideSessionSummaryRecord` named field by field so a field added to
 * the record is not exported until this says so. Late-minus-early differences
 * per sagittal kind (a kind not compared is absent, never zero), the counts
 * behind them, and where the poses came from. Nothing keyed to a time.
 */
export interface ManifestPoseSummary {
  readonly differences: Readonly<Partial<Record<SideSessionKind, number>>>;
  readonly posed: number;
  readonly noRider: number;
  readonly unreadable: number;
  readonly source: SideSessionSourceRecord;
}

/**
 * A ride write-up as the manifest carries it — #801's criterion, the store's
 * `RideWriteUpRecord` named field by field, less the two keys the entry
 * already carries (the ride's id, and the athlete the whole archive is).
 */
export interface ManifestRideWriteUp {
  readonly text: string;
  readonly templateId: string;
  readonly templateVersion: string;
  readonly source: RideWriteUpSourceRecord;
  readonly includedPose: boolean;
  readonly missingSections: readonly number[];
  readonly writtenAt: UnixSeconds;
}

/**
 * The rider's own goals, ride notes and documents as the manifest carries them
 * (#836, ADR 0040 D-10) — the device is where they are kept (D-1), so this is
 * where a rider leaving takes them from. Field by field, never the row: the
 * athlete is the archive's own. `{ unreadable }` in the place of a row this
 * device could not read, for {@link SIDE_CAMERA_REPORT_UNREADABLE}'s reason —
 * carrying nothing of the row, which is free text. ⚠️ **Row by row, since
 * #924**: one bad row used to stand for its whole kind, and a rider leaving
 * lost every good document with it.
 */
export interface ManifestRiderTexts {
  readonly goals:
    { readonly text: string; readonly savedAt: number } | null | { readonly unreadable: string };
  readonly rideNotes: readonly (
    | { readonly activityId: string; readonly text: string; readonly savedAt: number }
    | { readonly unreadable: string }
  )[];
  readonly documents: readonly (
    | { readonly name: string; readonly text: string; readonly savedAt: number }
    | { readonly unreadable: string }
  )[];
}

/**
 * The rider's typed workout goals as the manifest carries them — #1236, ADR
 * 0048 D-10. Not {@link ManifestRiderTexts}' free-text goals: these bound a
 * heart-rate hold or a re-plan. They are here because ADR 0005 F's rollback is
 * export → downgrade → re-import, and a downgrade drops the store that holds
 * them, so an archive without them loses them. Field by field, never the row:
 * the athlete is the archive's own. `{ unreadable }` in the place of a row the
 * store re-checked and refused — carrying nothing of it, not even the store's
 * fault, which names a field.
 */
export type ManifestWorkoutGoals =
  { readonly goals: WorkoutGoals; readonly savedAt: number } | { readonly unreadable: string };

/** What the manifest says of typed workout goals on this device that could not be read. */
export const WORKOUT_GOALS_UNREADABLE =
  'this device holds workout goals that could not be read, so this archive does not contain them';

/**
 * What the manifest says of anything else on this device that could not be read:
 * goals, notes and documents, and since #5208 a zone, a segment, a route, a
 * workout, a signed record, and the rider's own row.
 */
export const RIDER_TEXTS_UNREADABLE =
  'this device holds some of these that could not be read, so this archive does not contain them';

/**
 * What the manifest says of a side-camera report that is on this device and
 * could not be read — ADR 0029 D-8's rule for an error about a body: it names
 * what is missing and carries nothing of the row, neither its sentences nor
 * the store's own message, which names the field it refused.
 */
export const SIDE_CAMERA_REPORT_UNREADABLE =
  'this ride has a side-camera report on this device that could not be read, so this archive does not contain it';

/** What the manifest says of a ride write-up on this device that could not be read — the same rule. */
export const RIDE_WRITE_UP_UNREADABLE =
  'this ride has a write-up on this device that could not be read, so this archive does not contain it';

/**
 * Where an export stopped, in the terms the list is ordered by.
 *
 * **A pair, because `startedAt` is not a key.** Activities come back ordered by
 * `[startedAt, id]` — IndexedDB orders index entries with equal keys by primary
 * key — so the instant alone names a *set* of rides rather than a place in the
 * list, and a `startedAfter` bound that is strictly after it steps over every
 * other member of that set. Two rides sharing a second is not exotic:
 * `import-batch.ts` run twice over one file produces it, and so does any two
 * indoor sessions started from a clock with second resolution. #306.
 *
 * ⚠️ **An object here, and two sibling options at the store — that difference
 * is deliberate.** `ListActivitiesOptions` is a flat bag whose members are
 * independently optional and independently refused: `activity-store.ts` rejects
 * an id with no instant, and an id read backwards, with two different messages
 * that name the member at fault. Folding those into one object would replace
 * three precise refusals with one, and would touch `segments/backfill.ts` and
 * `segments/match-testing.ts`, which are the proven callers of the read #293
 * fixed. What a *report* needs is the opposite shape: one value a screen can
 * hold in one state slot and hand back unexamined, where carrying half of it is
 * not expressible. So the pair is named here and spread at the one call site.
 */
export interface AccountExportCursor {
  /** The `startedAt` of the last activity this run finished. */
  readonly startedAt: UnixSeconds;
  /** That activity's id — the tie-break, not decoration. @see AccountExportCursor */
  readonly activityId: ActivityId;
}

/** The format version, and the identity, in one key — ADR 0017 D-3's shape. */
export const ACCOUNT_EXPORT_VERSION = 1;

/** What the manifest is called inside the export. */
export const MANIFEST_FILE_NAME = 'on-your-left-account.json';

/**
 * How many activities one export covers.
 *
 * A bound rather than no bound, for the reason `read-activity-file.ts` bounds
 * an import: an unbounded loop over a library is an unbounded amount of work
 * started by one click, and a tab that never finishes is indistinguishable from
 * one that has crashed. A caller wanting more passes `limit`; a caller wanting
 * all of a larger library runs it again from where it stopped, which is what
 * `after` is for.
 */
export const ACCOUNT_EXPORT_LIMIT = 500;

/**
 * How many kept pictures one run carries — #384, ADR 0029 D-3.
 *
 * ⚠️ **Its own budget rather than a share of {@link ACCOUNT_EXPORT_LIMIT}**,
 * because the two are counted in different things: a ride is a few hundred
 * kilobytes re-encoded from packed streams, and a picture is a whole JPEG read
 * straight off the disk. Two hundred 1080p frames is of the order of a hundred
 * megabytes handed to the browser's download machinery, which
 * `exportEverything`'s own header already records as the **sink's** problem
 * rather than this function's — and a budget is how this function avoids
 * making it worse.
 *
 * ⚠️ **It is a bound on a RUN and not a cap on a rider's data.** A run that hit
 * it says so in the manifest (`camera.written` below is less than
 * `camera.kept`), which is the honest record #35's *"a ride is yours and this
 * archive does not contain it"* rule already applies to a ride. Unlike a ride
 * there is no cursor for it, and that is stated rather than hidden: the
 * archive's completeness for pictures is a count in the manifest, and a rider
 * with more than this has to delete some or wait for the issue that pages them.
 */
export const ACCOUNT_EXPORT_FRAME_LIMIT = 200;

/** What a kept picture's file is called, after its capture instant. */
export function cameraFrameFileName(capturedAt: number, ordinal: number): string {
  // ⚠️ No ride name, no place, no id of anything. ADR 0004 decision D binds
  // every layer that formats location data into a string and a ride's name is
  // routinely a place; an instant and an ordinal name the file uniquely and say
  // nothing. The ordinal is what separates two pictures taken in one second.
  return `picture-${String(capturedAt)}-${String(ordinal)}.jpg`;
}

/** Everything the exporter needs. @see AccountStore */
export type AccountExportStore = TransferStore & AccountStore;

export type AccountExportOutcomeKind = 'exported' | 'failed' | 'cancelled';

/** What happened to one ride. Never carries its bytes — see the file header. */
export interface AccountExportOutcome {
  readonly activityId: ActivityId;
  readonly fileName: string;
  readonly kind: AccountExportOutcomeKind;
  /** What the format could not carry. Empty for a clean file. */
  readonly lost: readonly string[];
  /** Why it failed, in words a rider can act on. `undefined` when it did not. */
  readonly reason: string | undefined;
  /**
   * The signed record file written beside this ride, or `undefined` for a ride
   * that has no record.
   *
   * `undefined` here rather than the manifest's `null` deliberately: this type
   * is read in TypeScript, where an absent value is `undefined` and the
   * compiler makes the case unmissable. The manifest is read as JSON by a
   * stranger, where only an explicit `null` says anything at all.
   */
  readonly signedRecord: string | undefined;
}

/** Where the export has got to. Emitted after every ride. */
export interface AccountExportProgress {
  readonly completed: number;
  readonly total: number;
  readonly outcome: AccountExportOutcome;
}

/** The whole export, counted. */
export interface AccountExportReport {
  readonly outcomes: readonly AccountExportOutcome[];
  readonly exported: number;
  readonly failed: number;
  readonly cancelled: number;
  /**
   * How many signed records went with the rides — #221.
   *
   * Not equal to `exported`, and it is not meant to be: most rides have no
   * record. It is here so a screen can say "and 12 signed records" rather than
   * leaving the extra files in the download folder unexplained.
   */
  readonly signedRecords: number;
  /**
   * The kept pictures: how many this device holds and how many went, as the
   * manifest's `camera` says — #5068. Fewer went is a copy that is not whole.
   */
  readonly pictures: { readonly kept: number; readonly written: number };
  /** How much that is not a ride could not be read, so is not in these files (#5208). */
  readonly unreadable: number;
  /**
   * The marks of everything these files hold **in full** (`held.ts`), which is
   * what *Erase* may rest on in an app — #5068. A ride in a format that drops
   * part of every ride (GPX, TCX), or that lost something in this one, is not.
   */
  readonly carried: readonly string[];
  /**
   * What to pass as `after` to continue, or `undefined` when the library ended
   * inside this run.
   *
   * A cursor rather than an offset, for the reason `segments/backfill.ts` uses
   * one: a ride imported between two runs shifts every offset after it, which
   * silently skips a ride rather than repeating one.
   *
   * ⚠️ **The bound it produces is exclusive of exactly one row: the activity
   * this cursor names.** It used to be the instant alone, and `startedAfter`
   * alone is strictly after the *instant* — so two rides that started in the
   * same second straddled a resume badly and the second never reached the
   * archive, on this press or any later one, because the ordering is
   * deterministic and every retry reproduced it. {@link AccountExportCursor}
   * carries the id beside the instant and `activity-store.ts`'s
   * `afterActivityId` makes the instant inclusive and drops the ids already
   * covered at it, before `limit` counts. #306, the export's half of #293.
   *
   * ⚠️ **Both halves or neither**, which is why this is one value and not two
   * optional ones: the instant alone skips a ride and an inclusive instant with
   * no id re-reads one for ever.
   */
  readonly continueAfter: AccountExportCursor | undefined;
}

/** @see exportEverything */
export interface AccountExportOptions {
  readonly store: AccountExportStore;
  readonly athleteId: AthleteId;
  readonly format: ActivityFileFormat;
  /**
   * Called once per produced file. The manifest is **last**, not first — see
   * {@link exportEverything}.
   *
   * ⚠️ Declared as a **property with a function type**, not as a method, for
   * the reason `store-port.ts` gives for `TransferPort.save`: method syntax
   * makes the reference unbound, so passing `port.save` straight in — which is
   * exactly what the screen does — is an `@typescript-eslint/unbound-method`
   * error. A property type is both stricter and passable.
   */
  readonly onFile: (file: DownloadableFile) => Promise<void> | void;
  readonly limit?: number | undefined;
  /**
   * Continue after this ride. From a previous report's `continueAfter`, handed
   * back unexamined — see {@link AccountExportCursor} for why it is one value.
   */
  readonly after?: AccountExportCursor | undefined;
  /** Aborting stops the loop between rides. Files already handed over stand. */
  readonly signal?: AbortSignal | undefined;
  readonly onProgress?: ((progress: AccountExportProgress) => void) | undefined;
}

/**
 * What a signed record's file is called: the activity file's name with its
 * extension replaced. ADR 0019 D-1.
 *
 * Derived from the **de-duplicated** activity file name rather than from the
 * ride's own stem, so uniqueness here is a consequence of uniqueness there
 * instead of a second rule that could disagree with the first. Two rides both
 * called "Morning ride" produce `Morning ride.gpx` / `Morning ride.record.json`
 * and `Morning ride (2).gpx` / `Morning ride (2).record.json`.
 *
 * The extension is removed by looking for the last dot **after the last path
 * separator would have been** — there are none, `fileStemOf` replaces them —
 * and a name with no dot simply gains the suffix. A ride called `2026.03.14`
 * therefore yields `2026.03.record.json` for its `.14`-looking tail only if the
 * format made one, which it always does: every caller passes a name this
 * function's own module produced, ending in `.fit`, `.gpx` or `.tcx`.
 */
export function signedRecordFileName(activityFileName: string): string {
  const dot = activityFileName.lastIndexOf('.');
  const stem = dot <= 0 ? activityFileName : activityFileName.slice(0, dot);
  return `${stem}${SIGNED_RECORD_SUFFIX}`;
}

/** What a signed record file is called, after the ride's own stem. */
export const SIGNED_RECORD_SUFFIX = '.record.json';

/**
 * A signed record as the file it travels in — ADR 0019 D-1.
 *
 * The record's own JSON object and nothing wrapping it: no envelope, no
 * `exportedAt`, no copy of the ride's name. A wrapper would be a second format
 * to specify and to keep in step with `docs/architecture.md`, and the whole
 * value of the record is that somebody outside this project can verify it with
 * a stock Ed25519 library and a stock RFC 8785 canonicaliser.
 *
 * ⚠️ **Pretty-printed, and that is safe** precisely because the signature is
 * taken over the *canonical* serialisation rather than over these bytes: a
 * verifier re-canonicalises the six payload members before it hashes anything,
 * so whitespace and member order in this file cannot affect the answer. Writing
 * it minified would buy nothing and cost a reader being able to read it.
 */
export function signedRecordFile(fileName: string, record: SignedActivityRecord): DownloadableFile {
  return {
    fileName,
    bytes: new TextEncoder().encode(`${JSON.stringify(record, undefined, 2)}\n`),
    mediaType: 'application/json',
  };
}

/**
 * The account data an activity file cannot carry, as JSON.
 *
 * ⚠️ **Every field is named, and the rows are not spread.** `{...athlete}` here
 * would export whatever the record grows next — which is the behaviour that
 * makes an export leak a field nobody meant to publish, and the mirror of the
 * reason `format.ts` refuses an unknown key rather than ignoring it. A field
 * added to `AthleteRecord` is absent from this export until somebody adds it
 * here on purpose.
 *
 * That is a real cost: a new field is silently *missing* rather than silently
 * *present*. For an export whose failure modes are "leaked something" and
 * "omitted something", omission is the one you can fix later.
 */
export function accountManifest(input: {
  readonly athleteId: AthleteId;
  readonly athlete:
    | {
        readonly displayName: string;
        readonly createdAt: number;
        readonly thresholdPower?: number | undefined;
        /** #3689: how and when the threshold power was set. The rider's own data. */
        readonly thresholdPowerSetBy?: { readonly how: string; readonly at: number } | undefined;
        readonly thresholdHeartRate?: number | undefined;
        readonly mass?: number | undefined;
        /** #2432: the sex a heart-rate calorie estimate uses. The rider's own data. */
        readonly calorieSex?: string | undefined;
        /** #2432: the year of birth a heart-rate calorie estimate uses. */
        readonly birthYear?: number | undefined;
        /** #238's display preference. ADR 0020 D-2 puts it on the athlete so it travels here. */
        readonly units?: string | undefined;
        /** #623's kit colour: a palette key, on the athlete for ADR 0020 D-2's reason. */
        readonly kitColour?: string | undefined;
        /** #5046's bicycle paint: a key, carried as `kitColour` is. */
        readonly bicyclePaint?: string | undefined;
        /** #2839: which rider is drawn, one of two words, carried as stored beside `calorieSex`. */
        readonly riderBody?: string | undefined;
      }
    | undefined;
  /** #5208: said when `athlete` is missing because its row could not be read. */
  readonly athleteUnreadable?: Unreadable | undefined;
  readonly deviceKey:
    { readonly algorithm: string; readonly publicKey: string } | Unreadable | undefined;
  readonly privacyZones: readonly unknown[];
  readonly segments: readonly unknown[];
  readonly routes: readonly unknown[];
  readonly workouts: readonly unknown[];
  readonly activities: readonly ManifestEntry[];
  /** #384. @see CameraManifest */
  readonly camera: CameraManifest;
  /** #836. @see ManifestRiderTexts — absent from a manifest made before #836. */
  readonly riderTexts?: ManifestRiderTexts | undefined;
  /** #1236. @see ManifestWorkoutGoals — `undefined` when the rider saved none. */
  readonly workoutGoals?: ManifestWorkoutGoals | undefined;
  /**
   * #528, ADR 0033 D-7: where the rider was in the side camera's picture in
   * their last session — numbers, never a picture — and, since #530, whether
   * that session's framing check passed; or `undefined` when there is none.
   */
  readonly framingReference:
    | {
        readonly aspect: number;
        readonly landmarks: readonly {
          readonly name: string;
          readonly x: number;
          readonly y: number;
        }[];
        readonly check?: FramingCheckRecord | undefined;
      }
    | Unreadable
    | undefined;
  readonly exportedAt: number;
}): DownloadableFile {
  const manifest = {
    onYourLeftAccountExport: ACCOUNT_EXPORT_VERSION,
    exportedAt: input.exportedAt,
    athlete: {
      id: input.athleteId,
      displayName: input.athlete?.displayName ?? '',
      createdAt: input.athlete?.createdAt ?? 0,
      thresholdPower: input.athlete?.thresholdPower,
      // #3689. The rider's own data, carried as `calorieSex` is: this file is
      // the one place it leaves the device. Named fields, for the reason above.
      thresholdPowerSetBy:
        input.athlete?.thresholdPowerSetBy === undefined
          ? undefined
          : {
              how: input.athlete.thresholdPowerSetBy.how,
              at: input.athlete.thresholdPowerSetBy.at,
            },
      thresholdHeartRate: input.athlete?.thresholdHeartRate,
      mass: input.athlete?.mass,
      // #2432. The rider's own data, carried as `mass` is: this file is the one
      // place the two leave the device, and it is the rider's own copy.
      calorieSex: input.athlete?.calorieSex,
      birthYear: input.athlete?.birthYear,
      // ⚠️ A **display** preference, exported because ADR 0020 D-2 put it on
      // the athlete precisely so it travels with them and survives an
      // erase-and-reimport. It describes nothing else in this file: every
      // distance in every activity beside it is in the canonical unit, and
      // that is true whichever way this reads.
      units: input.athlete?.units,
      // #623. The rider's kit colour, a palette KEY and never a colour — on the
      // athlete for the reason `units` is, and named here for the reason every
      // field is.
      kitColour: input.athlete?.kitColour,
      // #5046. The paint of the rider's bicycle, a key, for `kitColour`'s reason.
      bicyclePaint: input.athlete?.bicyclePaint,
      // #2839. Which rider is drawn — on the athlete and named here for
      // `kitColour`'s reason. Since the owner's ruling of 2026-11-20 one
      // choice writes it and `calorieSex` together, but the export carries
      // each field AS STORED and never fills one from the other: a row written
      // before the ruling may hold them disagreeing, and the archive says so.
      riderBody: input.athlete?.riderBody,
      // #5208: the row is here and could not be read.
      ...input.athleteUnreadable,
    },
    // The public half only. See the file header: the private half is a handle
    // and would serialise to `{}`, which reads as "exported" and is not.
    deviceKey:
      input.deviceKey === undefined
        ? undefined
        : 'unreadable' in input.deviceKey
          ? input.deviceKey
          : { algorithm: input.deviceKey.algorithm, publicKey: input.deviceKey.publicKey },
    privacyZones: input.privacyZones,
    segments: input.segments,
    routes: input.routes,
    workouts: input.workouts,
    // Which file holds which ride, so the archive is navigable without opening
    // every file to find out what is in it.
    activities: input.activities,
    // #384, ADR 0029 D-3: the manifest **names** the pictures, and says in
    // words what an activity file cannot carry.
    camera: input.camera,
    // #836, ADR 0040 D-10: the rider's own goals, ride notes and documents.
    riderTexts: input.riderTexts ?? null,
    // #1236, ADR 0048 D-10: the rider's typed workout goals. `null` rather than
    // omitted, so "there were none" is written down.
    workoutGoals: input.workoutGoals ?? null,
    // #528, ADR 0033 D-7 and ADR 0004 E: the athlete's own numbers coming back
    // to them. Fields, not the row: the record's `athleteId` is already the
    // manifest's own, and a spread would carry whatever the record grows next.
    // `null` rather than omitted, so "there was none" is written down.
    framingReference:
      input.framingReference === undefined
        ? null
        : 'unreadable' in input.framingReference
          ? input.framingReference
          : {
              aspect: input.framingReference.aspect,
              landmarks: input.framingReference.landmarks.map((landmark) => ({
                name: landmark.name,
                x: landmark.x,
                y: landmark.y,
              })),
              // #530, D-7: whether the check passed in the session these numbers
              // came from. `null` when the row predates the record, so "not
              // recorded" is written down rather than omitted.
              check: input.framingReference.check ?? null,
            },
  };
  return {
    fileName: MANIFEST_FILE_NAME,
    bytes: new TextEncoder().encode(`${JSON.stringify(manifest, undefined, 2)}\n`),
    mediaType: 'application/json',
  };
}

/**
 * What the archive says about the pictures in it — #384, ADR 0029 D-3.
 *
 * ⚠️ **Fields, not a spread row**, like everything else `accountManifest`
 * writes: *"a field added to `AthleteRecord` is absent from this export until
 * somebody adds it here on purpose"*. Here that matters more than anywhere
 * else in the file — a spread of a `CameraFrameRecord` would put the JPEG's
 * bytes into the manifest as a JSON array of numbers, which is both a
 * hundred-megabyte text file and a picture in the one file that also carries
 * the privacy zones.
 *
 * ⚠️ **`cannotCarry` is the line ADR 0029 D-3 asks for by name**: *"lists **"a
 * photograph of you"** in the *what an activity file cannot carry* list by
 * name. It is the most extreme member of that list: a FIT, GPX or TCX file has
 * no field for an image at all, so unlike a lap or a signed record this is not
 * a lossy carry, it is no carry."*
 */
export interface CameraManifest {
  /**
   * How many pictures this device is holding for the athlete — **all of them**,
   * less the snapshots of rides in Recently deleted, which leave the export
   * with their rides (#1063).
   *
   * ⚠️ Read with `countExportableCameraFrames`, never taken from the length of
   * the bounded list this run wrote from. See `transfer/store-port.ts`
   * §`AccountStore.countCameraFrames` for what a capped `kept` cost a rider.
   */
  readonly kept: number;
  /**
   * How many of them this archive contains. Fewer when a run hit its budget,
   * and **zero when the rider pressed Stop**.
   */
  readonly written: number;
  /** The files, in the order they were written. Names only — never bytes. */
  readonly files: readonly string[];
  /**
   * Which of {@link files} are side-camera snapshots, each named against the
   * ride it was taken in, with the outline it was shown with — #1063, ADR 0044
   * D-5: *"The manifest names each one against its ride"*. The ride's id and
   * nothing finer: no offset into it and no reading (D-3).
   */
  readonly snapshots: readonly ManifestSnapshot[];
  /** What no activity file can hold, said in words. @see CameraManifest */
  readonly cannotCarry: string;
}

/** One side-camera snapshot in the archive — #1063. Fields, never the row. */
export interface ManifestSnapshot {
  /** Its file in the archive. */
  readonly file: string;
  /** The ride it was taken in — that ride's id, as `activities` names it. */
  readonly ride: string;
  /** The outline it was shown with, as shares of the picture, or `null` for none. */
  readonly outline: {
    readonly aspect: number;
    readonly landmarks: readonly {
      readonly name: string;
      readonly x: number;
      readonly y: number;
    }[];
  } | null;
}

/** What a side-camera snapshot's file is called, after its capture instant — #1063. */
export function snapshotFileName(capturedAt: number, ordinal: number): string {
  return `snapshot-${String(capturedAt)}-${String(ordinal)}.jpg`;
}

/** ADR 0029 D-3's sentence, in the manifest, in the rider's own archive. */
export const CAMERA_CANNOT_CARRY =
  'a photograph of you. A FIT, GPX or TCX file has no field for an image at all, so a picture ' +
  'travels as its own file beside the ride rather than inside it. A ride you share with somebody ' +
  'else never carries one.';

/** A kept picture as the file it travels in — ADR 0029 D-3. */
export function cameraFrameFile(fileName: string, bytes: Uint8Array): DownloadableFile {
  // ⚠️ The bytes, untouched. D-3: *"it is **not** obfuscated, trimmed or
  // downscaled"* — this is the athlete's own data coming back to them, and
  // ADR 0004 E's invariant is that it comes back whole.
  return { fileName, bytes, mediaType: 'image/jpeg' };
}

/** A ride's mark in {@link AccountExportReport.carried} — `held.ts`. Not its load or its race facts: the app works those out later, by itself. */
export function rideMark(ride: ActivitySummary): string {
  return `ride ${JSON.stringify([
    ride.id,
    ride.name,
    ride.startedAt,
    ride.elapsedTime,
    ride.movingTime,
    ride.distance,
  ])}`;
}

/** A route or a workout, as a digest: a long route is megabytes of text. */
export async function rowMark(row: RouteRecord | WorkoutRecord): Promise<string> {
  return `row ${await webCryptoDigest(new TextEncoder().encode(JSON.stringify(row)))}`;
}

/** A kept picture, which nothing edits. */
export function pictureMark(id: string): string {
  return `picture ${id}`;
}

/** What stands in the manifest for a row that could not be read, and carries nothing of it. */
interface Unreadable {
  readonly unreadable: typeof RIDER_TEXTS_UNREADABLE;
}

/**
 * Export every ride this athlete has, plus the manifest.
 *
 * **Never throws for anything one ride did**, nor for any other row that cannot
 * be read (#5208). A ride whose streams cannot be
 * encoded, or whose row, samples or laps cannot be read, is a `failed` outcome
 * and the export carries on — an archive missing
 * one ride is worth having and an export that aborts on the first bad ride is
 * not. The only exceptions that escape are the ones that mean this client is
 * broken.
 *
 * ⚠️ **The manifest comes last**, which is the opposite of where a reader
 * expects an index. It has to: it names every file that was actually produced,
 * and it can only know that once they have been. A manifest written first would
 * either list rides that then failed — describing an archive nobody has — or
 * list nothing, which is not an index. A reader looking for it looks at the end
 * of the sequence, and `MANIFEST_FILE_NAME` is fixed so it can be found by name
 * rather than by position.
 *
 * ⚠️ **One manifest per run, not per archive — and since #306 that is visible.**
 * Each run indexes the rides *it* exported, so a library taken in three presses
 * is three manifests, which a browser names `on-your-left-account.json`,
 * `… (2).json`, `… (3).json`. Every ride is listed in exactly one of them, so
 * the set is complete and no ride is present-but-unlisted; what it is not is a
 * single index over the whole archive. Making it one would mean this function
 * accumulating every prior run's entries, which it cannot do without being
 * handed them — the report deliberately never holds the bytes, and the cursor
 * deliberately holds a place rather than a history. It is worth doing when a
 * rider has to read one of these; until then it is a stated shape rather than a
 * defect nobody wrote down.
 */
export async function exportEverything(
  options: AccountExportOptions,
): Promise<AccountExportReport> {
  const { store, athleteId, format, onFile } = options;
  const limit = options.limit ?? ACCOUNT_EXPORT_LIMIT;

  const entries = await store.listActivityEntries(athleteId, {
    orderBy: 'startedAt',
    direction: 'ascending',
    limit: limit + 1,
    // ⚠️ **Both halves, spread together.** `startedAfter` on its own is
    // strictly after the *instant*, which cannot separate two rides that
    // started in the same second; `afterActivityId` makes that bound inclusive
    // and drops the ids already covered at it — **before `limit` counts**,
    // which is why it lives in the store rather than as a filter here. A page
    // of one spent on a ride already exported is an empty page that reads as an
    // exhausted library. #306.
    ...(options.after === undefined
      ? {}
      : { startedAfter: options.after.startedAt, afterActivityId: options.after.activityId }),
  });
  const wanted = entries.slice(0, limit);
  const more = entries.length > limit;
  // #5257: with no date these have no place in the list, so they come after the
  // last of it, in the run that reaches its end. Each is said to be missing.
  const undated = more ? [] : await store.listUndatedActivities(athleteId);
  const rides = [...wanted, ...undated.map((ride) => ({ ...ride, summary: undefined }))];

  let unreadableRows = 0;
  const unreadable = (): Unreadable => {
    unreadableRows += 1;
    return { unreadable: RIDER_TEXTS_UNREADABLE };
  };
  /** One row read, or what stands for it. A failure that is not the row's is thrown. */
  const orUnreadable = async <T>(read: Promise<T>): Promise<T | Unreadable> => {
    try {
      return await read;
    } catch (error) {
      if (!(error instanceof StoreDecodeError)) throw error;
      return unreadable();
    }
  };
  /** The rows of a list, and apart from them what stands for the ones left out. */
  const listEach = async <T>(
    read: (onUnreadable: () => void) => Promise<readonly T[]>,
  ): Promise<{ readonly rows: readonly T[]; readonly lines: readonly (T | Unreadable)[] }> => {
    const left: Unreadable[] = [];
    const rows = await read(() => left.push(unreadable()));
    return { rows, lines: [...rows, ...left] };
  };

  const outcomes: AccountExportOutcome[] = [];
  const marks: string[] = [];
  const listed: ManifestEntry[] = [];

  // ⚠️ **Stems are made unique here, and are not unique on their own.**
  // `fileStemOf` is a ride's *name*, and a rider with two rides called
  // "Morning ride" — which is what an unnamed import is called — gets two files
  // with one name. In a single-ride export the browser suffixes the second and
  // nobody minds; in an archive it makes the manifest's index ambiguous, which
  // is the one thing the index exists not to be.
  //
  // ⚠️ **Against the names given, and not only the stems seen** — #5068. A ride
  // the rider called "Morning ride (2)" and a second "Morning ride" both came
  // out as `Morning ride (2)`, and in one archive the second would replace the
  // first as it is unpacked. Compared as a disk that ignores case compares, for
  // the same reason.
  const used = new Set<string>();
  const uniqueName = (stem: string): string => {
    let name = stem;
    for (let next = 2; used.has(name.normalize('NFC').toLowerCase()); next += 1) {
      name = `${stem} (${String(next)})`;
    }
    used.add(name.normalize('NFC').toLowerCase());
    return `${name}.${format}`;
  };

  for (const entry of rides) {
    const { summary } = entry;
    const fileName = uniqueName(fileStemOf(entry));
    // Checked at the top, so a cancelled ride is one no file was handed over
    // for, rather than one handed over and then reported as cancelled.
    if (options.signal?.aborted === true) {
      const outcome: AccountExportOutcome = {
        activityId: entry.id,
        fileName,
        kind: 'cancelled',
        lost: [],
        reason: 'cancelled before this ride was reached; no file was written for it',
        signedRecord: undefined,
      };
      outcomes.push(outcome);
      options.onProgress?.({ completed: outcomes.length, total: rides.length, outcome });
      continue;
    }

    // #221, ADR 0019 D-1. Read **before** the file is written, and written
    // whether or not the file was: the record is destroyed by the erase and
    // cannot be re-minted afterwards (ADR 0014 D-7), so a ride whose streams
    // will not encode must not take its record down with it. That is the whole
    // complaint the issue makes about the pair of them.
    const stored = await orUnreadable(store.getActivityRecord(athleteId, entry.id));
    const record = stored === undefined || 'unreadable' in stored ? undefined : stored.record;
    // #388. Read with the ride, so it is inside this run's bound and in the
    // manifest entry of the ride it is about.
    const sideReport = await readSideCameraReport(store, athleteId, entry.id);
    // #801. The write-up is the same kind of thing — about this ride, kept
    // with it — so it is read at the same moment and listed on the same entry.
    const writeUp = await readRideWriteUp(store, athleteId, entry.id);
    unreadableRows += [sideReport, writeUp].filter((each) => each === 'unreadable').length;
    const recordName = record === undefined ? undefined : signedRecordFileName(fileName);

    let outcome: AccountExportOutcome;
    let written: boolean;
    let reason: string | undefined;
    try {
      const exported = await exportActivity({
        store,
        athleteId,
        activityId: entry.id,
        format,
      });
      // The de-duplicated name, not `exported.file.fileName` — that is the
      // single-ride name and is the one that collides.
      const file = { ...exported.file, fileName };
      await onFile(file);
      written = true;
      if (format === 'fit' && exported.lost.length === 0 && summary !== undefined)
        marks.push(rideMark(summary));
      outcome = {
        activityId: entry.id,
        fileName,
        kind: 'exported',
        lost: exported.lost,
        reason: undefined,
        signedRecord: recordName,
      };
    } catch (error) {
      // Narrowed to the exporter's own error, and to a row this build cannot
      // read (#5206: one damaged lap stopped the whole library), rather than
      // catching everything: a `TypeError` here means this code is wrong, and
      // swallowing it would turn a bug in the client into a rider's ride
      // quietly going missing.
      if (error instanceof StoreDecodeError) {
        reason = RIDE_UNREADABLE_TEXT;
      } else if (error instanceof ActivityExportError) {
        reason = error.message;
      } else {
        throw error;
      }
      written = false;
      outcome = {
        activityId: entry.id,
        fileName,
        kind: 'failed',
        lost: [],
        reason,
        signedRecord: recordName,
      };
    }
    if (record !== undefined && recordName !== undefined) {
      // Not inside the `try`: a record is not what `ActivityExportError`
      // describes, so a throw from here is a bug in this client and belongs
      // uncaught, exactly as the narrowing above intends.
      await onFile(signedRecordFile(recordName, record));
    }
    // ⚠️ Listed even when no file was written. An archive whose manifest
    // simply omits a ride leaves nothing saying it ever existed — the rider
    // who then erases the device has lost it without ever being told which
    // one. `written: false` says "this ride is yours and this archive does
    // not contain it", which is the honest record.
    listed.push({
      activityId: entry.id,
      fileName,
      written,
      ...(reason === undefined ? {} : { reason }),
      // `null`, never omitted. See {@link ManifestEntry.signedRecord}.
      signedRecord: stored !== undefined && 'unreadable' in stored ? stored : (recordName ?? null),
      // Fields, not the row: its athlete and activity are the entry's own.
      sideCameraReport:
        sideReport === undefined
          ? null
          : sideReport === 'unreadable'
            ? { unreadable: SIDE_CAMERA_REPORT_UNREADABLE }
            : {
                summary: sideReport.summary,
                observations: [...sideReport.observations],
                pose: sideReport.pose === null ? null : manifestPoseOf(sideReport.pose),
              },
      rideWriteUp:
        writeUp === undefined
          ? null
          : writeUp === 'unreadable'
            ? { unreadable: RIDE_WRITE_UP_UNREADABLE }
            : manifestWriteUpOf(writeUp),
      rideFacts: summary?.rideFacts === undefined ? null : manifestFactsOf(summary.rideFacts),
    });
    outcomes.push(outcome);
    options.onProgress?.({ completed: outcomes.length, total: rides.length, outcome });
  }

  const [athlete, deviceKey, privacyZones, segments, routes, workouts, framingReference] =
    await Promise.all([
      orUnreadable(store.getAthlete(athleteId)),
      orUnreadable(store.getDeviceKey(athleteId)),
      listEach(async (left) => store.listPrivacyZones(athleteId, left)),
      listEach(async (left) => store.listSegments(athleteId, undefined, left)),
      listEach(async (left) => store.listRoutes(athleteId, undefined, left)),
      listEach(async (left) => store.listWorkouts(athleteId, undefined, left)),
      orUnreadable(store.getFramingReference(athleteId)),
    ]);
  const riderTexts = await readRiderTexts(store, athleteId);
  const workoutGoals = manifestWorkoutGoalsOf(await store.getWorkoutGoals(athleteId));
  unreadableRows += [
    riderTexts.goals,
    ...riderTexts.rideNotes,
    ...riderTexts.documents,
    workoutGoals,
  ].filter((each) => each != null && 'unreadable' in each).length;

  // #384, ADR 0029 D-3.
  //
  // ⚠️ **The COUNT and the LIST are two different reads, and conflating them is
  // the defect this pair replaced.** The count is the truth about the device
  // and goes in the manifest; the list is bounded, because every row is a whole
  // JPEG and the budget is what stops one run handing a hundred megabytes to
  // the browser's download machinery. Reading `limit + 1` and reporting its
  // length — which is what this did — caps `kept` at 201 however many a rider
  // holds, so an archive of 200 out of 300 reported "200 of 201" and invited
  // the rider to erase a device holding a hundred pictures this archive does
  // not contain.
  // #1063: less the snapshots of rides in Recently deleted, which the list
  // below leaves out with their rides — the owner's ruling of 2026-10-30.
  const keptCameraFrames = await store.countExportableCameraFrames(athleteId);
  const cameraFiles: string[] = [];
  const snapshots: ManifestSnapshot[] = [];
  // ⚠️ A function rather than a `const`, and not only for the typechecker's
  // sake: the signal can be aborted between any two `await`s here, so a value
  // read once is a stale answer by the time the loop below consults it.
  const stopped = (): boolean => options.signal?.aborted === true;
  // ⚠️ A Stop skips the pictures too. It used to skip every remaining ride and
  // then write up to two hundred photographs anyway, which is the opposite of
  // what a rider pressing Stop asked for — and `written < kept` in the manifest
  // is what says the archive is short, exactly as it does for a budget.
  //
  // ⚠️ **This outer guard saves the READ; the `break` inside the loop is what
  // makes the behaviour true, and that was measured rather than assumed.**
  // Deleting this `if` leaves every test in `export-everything.test.ts` green,
  // because the break catches the same case one iteration later. What it is
  // worth is the read it skips: `listCameraFrames` pulls up to two hundred
  // whole JPEGs into memory, and a rider who has pressed Stop should not wait
  // for that. `…test.ts` §"stops between two pictures" is the case that holds
  // the break, because aborting before the first file is answered by either
  // one alone.
  if (!stopped()) {
    const carried = await store.listCameraFrames(athleteId, ACCOUNT_EXPORT_FRAME_LIMIT, unreadable);
    for (const [ordinal, frame] of carried.entries()) {
      if (stopped()) {
        break;
      }
      // #1063: a side-camera snapshot travels as its own file like any kept
      // picture, and the manifest names it against its ride (ADR 0044 D-5).
      const snapshot = frame.source === 'snapshot' && frame.activityId !== null;
      const name = snapshot
        ? snapshotFileName(frame.capturedAt, ordinal + 1)
        : cameraFrameFileName(frame.capturedAt, ordinal + 1);
      // ⚠️ Not inside the `try` any ride is exported in, and not guarded by
      // `ActivityExportError`: a failure to hand over a picture is not a ride
      // failing to encode, it is this client being broken, and it belongs
      // uncaught — the same call the signed record beside it makes.
      await onFile(cameraFrameFile(name, frame.bytes));
      cameraFiles.push(name);
      marks.push(pictureMark(frame.id));
      if (snapshot && frame.activityId !== null) {
        snapshots.push({
          file: name,
          ride: frame.activityId,
          outline:
            frame.outline === null
              ? null
              : {
                  aspect: frame.outline.aspect,
                  landmarks: frame.outline.landmarks.map((landmark) => ({
                    name: landmark.name,
                    x: landmark.x,
                    y: landmark.y,
                  })),
                },
        });
      }
    }
  }

  await onFile(
    accountManifest({
      athleteId,
      ...(athlete !== undefined && 'unreadable' in athlete
        ? { athlete: undefined, athleteUnreadable: athlete }
        : { athlete }),
      deviceKey,
      privacyZones: privacyZones.lines,
      segments: segments.lines,
      routes: routes.lines,
      workouts: workouts.lines,
      activities: listed,
      camera: {
        kept: keptCameraFrames,
        written: cameraFiles.length,
        files: cameraFiles,
        snapshots,
        cannotCarry: CAMERA_CANNOT_CARRY,
      },
      framingReference,
      riderTexts,
      workoutGoals,
      exportedAt: Math.trunc(Date.now() / 1000),
    }),
  );

  marks.push(...(await Promise.all([...routes.rows, ...workouts.rows].map(rowMark))));

  const cancelled = outcomes.filter((each) => each.kind === 'cancelled').length;
  // ⚠️ **The last ride this run actually finished with, not the last one it
  // looked at.** Taking `wanted.at(-1)` pointed the cursor past every ride a
  // Stop had skipped, so resuming from it lost them permanently — and the
  // screen invites exactly that by offering Stop and then "run it again to
  // continue". A cancelled ride is one that has not been exported, so the
  // cursor must not have passed it.
  // Nor one with no date, which no cursor can name: a run after this one finds it again.
  const finished = new Set(
    outcomes.filter((each) => each.kind !== 'cancelled').map((each) => each.activityId),
  );
  const lastFinished = wanted.filter((ride) => finished.has(ride.id)).at(-1);
  return {
    outcomes,
    exported: outcomes.filter((each) => each.kind === 'exported').length,
    failed: outcomes.filter((each) => each.kind === 'failed').length,
    cancelled,
    signedRecords: outcomes.filter((each) => each.signedRecord !== undefined).length,
    pictures: { kept: keptCameraFrames, written: cameraFiles.length },
    unreadable: unreadableRows,
    carried: marks,
    // More to do when the library ran past the limit **or** when this run was
    // stopped part-way. Both mean "there is more of your history than this
    // archive holds", which is the only thing the sentence claims.
    continueAfter:
      more || cancelled > 0
        ? lastFinished === undefined
          ? // Stopped before a ride with a date was finished: where this run began.
            options.after
          : { startedAt: lastFinished.startedAt, activityId: lastFinished.id }
        : undefined,
  };
}

/**
 * One ride's write-up, `undefined` when it has none, or `'unreadable'` —
 * {@link readSideCameraReport}'s rule, for its reason.
 */
async function readRideWriteUp(
  store: AccountStore,
  athleteId: AthleteId,
  activityId: ActivityId,
): Promise<RideWriteUpRecord | 'unreadable' | undefined> {
  try {
    return await store.getRideWriteUp(athleteId, activityId);
  } catch (error) {
    if (error instanceof StoreDecodeError) {
      return 'unreadable';
    }
    throw error;
  }
}

/**
 * Every goal, ride note and document of the rider's, field by field, EACH ROW
 * READ ON ITS OWN (#924): the keys first, which reads no row, then every row
 * by itself, so a row this build cannot read is `{ unreadable }` in its place
 * and the good rows beside it are still in the archive. @see ManifestRiderTexts
 */
async function readRiderTexts(
  store: AccountStore,
  athleteId: AthleteId,
): Promise<ManifestRiderTexts> {
  const readEach = async (kind: RiderTextKind): Promise<(RiderTextRecord | 'unreadable')[]> => {
    const rows: (RiderTextRecord | 'unreadable')[] = [];
    for (const key of await store.listRiderTextKeys(athleteId, kind)) {
      try {
        const row = await store.getRiderText(athleteId, kind, key);
        if (row !== undefined) rows.push(row);
      } catch (error) {
        if (!(error instanceof StoreDecodeError)) throw error;
        rows.push('unreadable');
      }
    }
    return rows;
  };
  const unreadable = { unreadable: RIDER_TEXTS_UNREADABLE } as const;
  const [goals, notes, documents] = await Promise.all([
    readEach('goal'),
    readEach('note'),
    readEach('document'),
  ]);
  const [goal] = goals;
  return {
    goals:
      goal === undefined
        ? null
        : goal === 'unreadable'
          ? unreadable
          : { text: goal.text, savedAt: goal.savedAt },
    rideNotes: notes.map((note) =>
      note === 'unreadable'
        ? unreadable
        : { activityId: note.key, text: note.text, savedAt: note.savedAt },
    ),
    documents: documents.map((document) =>
      document === 'unreadable'
        ? unreadable
        : { name: document.name ?? '', text: document.text, savedAt: document.savedAt },
    ),
  };
}

/**
 * The rider's typed workout goals, field by field, or `undefined` for none.
 * @see ManifestWorkoutGoals
 */
function manifestWorkoutGoalsOf(read: WorkoutGoalsRead): ManifestWorkoutGoals | undefined {
  if (read.status === 'none') return undefined;
  if (read.status === 'fault') return { unreadable: WORKOUT_GOALS_UNREADABLE };
  const { goals, savedAt } = read.record;
  return {
    goals: {
      ...(goals.sessionType === undefined ? {} : { sessionType: goals.sessionType }),
      ...(goals.durationMinutes === undefined ? {} : { durationMinutes: goals.durationMinutes }),
      ...(goals.holdRange === undefined
        ? {}
        : { holdRange: { low: goals.holdRange.low, high: goals.holdRange.high } }),
      ...(goals.heartRateAbove === undefined ? {} : { heartRateAbove: goals.heartRateAbove }),
      ...(goals.powerCeiling === undefined ? {} : { powerCeiling: goals.powerCeiling }),
      ...(goals.timeInRangeMinutes === undefined
        ? {}
        : { timeInRangeMinutes: goals.timeInRangeMinutes }),
      ...(goals.effortCheckIns === undefined ? {} : { effortCheckIns: goals.effortCheckIns }),
    },
    savedAt,
  };
}

/** A pose summary, field by field. @see ManifestPoseSummary */
function manifestPoseOf(pose: SideSessionSummaryRecord): ManifestPoseSummary {
  const differences: Partial<Record<SideSessionKind, number>> = {};
  for (const kind of SIDE_SESSION_KINDS) {
    const difference = pose.differences[kind];
    if (difference !== undefined) {
      differences[kind] = difference;
    }
  }
  return {
    differences,
    posed: pose.posed,
    noRider: pose.noRider,
    unreadable: pose.unreadable,
    source: pose.source,
  };
}

/** A write-up, field by field. @see ManifestRideWriteUp */
/** Field by field, so a member added to `RideFacts` is not exported until this says so. */
function manifestFactsOf(facts: RideFacts): ManifestRideFacts {
  return {
    ...(facts.ascent === undefined ? {} : { ascent: facts.ascent }),
    ...(facts.bestPower === undefined
      ? {}
      : {
          bestPower: facts.bestPower.map((each) => ({
            duration: each.duration,
            power: each.power,
          })),
        }),
    ...(facts.workoutFinished === undefined ? {} : { workoutFinished: facts.workoutFinished }),
    ...(facts.ghostRaced === undefined ? {} : { ghostRaced: facts.ghostRaced }),
    ...(facts.replans === undefined
      ? {}
      : {
          // Through the domain's reader, which copies a record's own keys and
          // no other: a key added to a record later is not exported by accident.
          replans: facts.replans.flatMap((each) => {
            const record = readReplanRecord(each);
            return record === undefined ? [] : [record];
          }),
        }),
    ...(facts.replansDropped === undefined ? {} : { replansDropped: facts.replansDropped }),
    // #785: field by field, so a key added to a race later is not exported by accident.
    ...(facts.races === undefined
      ? {}
      : {
          races: facts.races.map((race) => ({
            roomId: race.roomId,
            place: race.place,
            finishers: race.finishers,
            ...(race.crossedTheLine === true ? { crossedTheLine: true as const } : {}),
            ...(race.placeAcross === undefined || race.across === undefined
              ? {}
              : { placeAcross: race.placeAcross, across: race.across }),
          })),
        }),
    // #1319: through the store's reader, which copies each block's own keys
    // and no other, so a key added to one later is not exported by accident.
    ...workoutBlocksOf(facts.workoutBlocks),
  };
}

function workoutBlocksOf(value: unknown): { workoutBlocks?: readonly WorkoutBlockFact[] } {
  const blocks = workoutBlockFactsOf(value);
  return blocks === undefined ? {} : { workoutBlocks: blocks };
}

function manifestWriteUpOf(writeUp: RideWriteUpRecord): ManifestRideWriteUp {
  return {
    text: writeUp.text,
    templateId: writeUp.templateId,
    templateVersion: writeUp.templateVersion,
    source: writeUp.source,
    includedPose: writeUp.includedPose,
    missingSections: [...writeUp.missingSections],
    writtenAt: writeUp.writtenAt,
  };
}

/**
 * One ride's side-camera report, `undefined` when it has none, or
 * `'unreadable'` when a row is there and does not decode (#561's review).
 *
 * ⚠️ Narrowed to {@link StoreDecodeError}, for the reason the ride export
 * narrows to its own error: that is a row this build cannot read, and a
 * rider's history survives it. Anything else is this client or the store
 * being broken, and belongs uncaught.
 */
async function readSideCameraReport(
  store: AccountStore,
  athleteId: AthleteId,
  activityId: ActivityId,
): Promise<SideCameraReportRecord | 'unreadable' | undefined> {
  try {
    return await store.getSideCameraReport(athleteId, activityId);
  } catch (error) {
    if (error instanceof StoreDecodeError) {
      return 'unreadable';
    }
    throw error;
  }
}
