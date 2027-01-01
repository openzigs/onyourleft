// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The instance's SQL storage port, `SqlStore`, and its SQLite implementation
 * (#769, ADR 0037 D-5).
 *
 * ## Portable on purpose
 *
 * This file names Kysely and nothing of Node: {@link createSqlStore} takes a
 * `Kysely<InstanceDatabase>` over any SQLite, so the Durable Object adapter
 * (#781) hands it a different database and nothing here changes (ADR 0037
 * D-2). `node-sqlite.ts` is the one file that names `node:sqlite`, and
 * `open-sql-store.ts` the one that puts the two together for the box.
 *
 * ## The rules it keeps
 *
 * - **Every athlete-scoped read takes the athlete FIRST, as `athleteId`, and
 *   filters on it** — never on the entity id alone (`CLAUDE.md` §6,
 *   cross-athlete exposure). `sql-store.scoping.test.ts` enumerates the port
 *   from this interface's own keys and needs a probe or a stated reason for
 *   every member.
 * - **A key owned by one athlete is never re-pointed at another.** A device key
 *   and a session token are primary keys; a write that names one already held
 *   by another athlete is refused with {@link OwnershipConflictError} rather
 *   than taken as an update, which would hand one athlete's key to another.
 *   A session naming a device key another athlete holds is refused the same
 *   way, and the schema's composite foreign key refuses it beneath that.
 * - **A revocation is final.** An upsert keeps a `revoked_at` already set, so
 *   a routine put carrying `revokedAt: null` cannot un-revoke a key or a
 *   session.
 * - **One operation at a time.** Kysely's SQLite driver has one connection and
 *   no lock, so two transactions started together would nest a `begin` inside
 *   another. {@link createSqlStore} queues every call behind the one before it.
 */

import { sql, type Kysely, type Selectable, type Transaction } from 'kysely';
import type {
  AccountChangeMarkTable,
  AccountChangeTable,
  AdminPasskeyTable,
  AdminSessionTable,
  ActivityRecordTable,
  AnalysisEventTable,
  AnalysisJobTable,
  AthleteTable,
  BlockTable,
  DeviceKeyTable,
  DisplayNameChangeTable,
  HostedAiCounter,
  HostedAiReservationTable,
  EmailRecoveryTokenTable,
  InstanceDatabase,
  InviteCodeTable,
  LinkCodeTable,
  ModerationLogTable,
  NoticeErasureTable,
  OperatorLogTable,
  BackupRecordTable,
  NoticeTable,
  StatementTable,
  AppealTable,
  NoticeStepTable,
  RecoveryCodeTable,
  RecoveryEmailConfirmationTable,
  RecoveryEmailTable,
  ReportTable,
  PrivateRoomTable,
  ResultTable,
  EventTable,
  RoomCourseTable,
  RoomTable,
  SegmentEffortTable,
  SegmentTable,
  SessionScope,
  SessionTable,
  SyncItemTable,
  SyncKind,
} from './schema.ts';

export type { HostedAiCounter, SessionScope, SyncKind } from './schema.ts';

/**
 * A notice of recovery owed to an address (#3743, migration 0053): what
 * happened (`auth/recovery-mail.ts`' `RecoveryChange`s, which the store does
 * not interpret) and when, Unix seconds.
 */
export interface OwedRecoveryNotice {
  readonly athleteId: string;
  readonly address: string;
  readonly changes: readonly string[];
  readonly at: number;
}

/** What `setUsername` did (#3509; `unchanged` since #4149). */
export type SetUsernameOutcome = 'set' | 'unchanged' | 'taken' | 'not_found';

/** One job's admission on the project's key (#3513, migration 0060). Amounts in micro-dollars. */
export interface HostedAiReservation {
  readonly jobId: string;
  readonly athleteId: string;
  /** The UTC month, `2026-12`. */
  readonly month: string;
  /** The rider's counter the job is counted in, and how many it may hold. */
  readonly counter: HostedAiCounter;
  readonly limit: number;
  /** The job's worst case at the configured price. */
  readonly amount: number;
  /** What hosted AI may spend this month: the ceiling less the hosting bill. */
  readonly budget: number;
  /** Unix milliseconds. */
  readonly at: number;
}

/**
 * How a reservation settles: what its job spent, in micro-dollars; `worst-case`,
 * the whole reservation, when that cannot be known; or `released`, nothing
 * spent and the rider's counter given back, when nothing was sent.
 */
export type HostedAiSettlement = { readonly spent: number } | 'worst-case' | 'released';

/** Why a reservation was or was not taken. Nothing is written but on `reserved`. */
export type HostedAiAdmission = 'reserved' | 'quota' | 'ceiling' | 'no-athlete';

/** What one rider has used of the hosted allowance (#3513). */
export interface HostedAiUsage {
  readonly athleteId: string;
  /** Of a new account's free write-ups, ever. */
  readonly freeWriteUps: number;
  /** This month's write-ups and re-plans counted against the monthly quotas. */
  readonly writeUps: number;
  readonly rePlans: number;
  /** This month's minutes of the AI pacer and AI bots (#4004). */
  readonly rideMinutes: number;
}

export interface Athlete {
  readonly id: string;
  readonly displayName: string;
  /** Unix seconds. */
  readonly createdAt: number;
  readonly registrationState: string;
}

/** An athlete as the store holds them: what was written, and what moderation set (#83). */
export interface AthleteRecord extends Athlete {
  /** When a moderator suspended the account, or `null`. */
  readonly suspendedAt: number | null;
  /** When a moderator hid the display name, or `null`. */
  readonly displayNameHiddenAt: number | null;
  /** When the rider confirmed they are 18 or over, or `null` (#775). Never a birth date. */
  readonly adultConfirmedAt: number | null;
  /**
   * When the account became active — registered active, or approved — or
   * `null` while it has never been (#775). Public-room eligibility counts an
   * account's age from here, not from when it registered (#891's review).
   */
  readonly activatedAt: number | null;
}

export interface DeviceKey {
  /** Lowercase hex, ADR 0014's spelling. */
  readonly publicKey: string;
  readonly athleteId: string;
  readonly addedAt: number;
  readonly revokedAt: number | null;
  /** When the key last signed in; `null` until it has (#773). */
  readonly lastUsedAt: number | null;
}

/** A device key as it is written: when it was last used is the store's to record. */
export type DeviceKeyWrite = Omit<DeviceKey, 'lastUsedAt'>;

export interface Session {
  /** SHA-256 of the bearer token, lowercase hex. Never the token. */
  readonly tokenSha256: string;
  readonly athleteId: string;
  readonly deviceKey: string;
  readonly expiresAt: number;
  readonly revokedAt: number | null;
  /**
   * What the session reaches (#898). Absent on a write is `full`; a read
   * always says. `leave` is a suspended athlete's way out: the account
   * export and deletion, and nothing else (`handler.ts`).
   */
  readonly scope?: SessionScope;
}

export interface ActivityRecord {
  readonly athleteId: string;
  readonly contentSha256: string;
  readonly signedRecord: Uint8Array;
  readonly receivedAt: number;
  /**
   * The ride's visibility here (#68, migration 0038), on a read that selects
   * it — `getActivityRecord` and `listActivityRecords`. Never written through
   * this record: `setActivityVisibility` is the one write.
   */
  readonly visibility?: ActivityVisibility;
}

/** ADR 0004 decision A's three values: a synced ride's visibility on this instance (#68). */
export type ActivityVisibility = 'private' | 'followers' | 'public';

/** A segment published to this instance (#68), as the store holds it. */
export interface PublishedSegment {
  /** The first 32 hex digits of the SHA-256 of {@link definition}. */
  readonly id: string;
  /** Who published it first. Never sent to another rider. */
  readonly athleteId: string;
  readonly name: string;
  readonly sport: 'ride' | 'run';
  /** Measured by the instance from the definition's path. */
  readonly distanceMetres: number;
  /** The definition's canonical JSON, path included. */
  readonly definition: string;
  /** Unix seconds: when it was published here. */
  readonly createdAt: number;
  /**
   * Whether any rider flagged it hazardous (#69): it then awards nothing to
   * anybody. Read with it; never written through this record.
   */
  readonly hazardous?: boolean;
}

/** One effort as a rider shares it (#68): the instance mints its id. */
export interface SegmentEffortWrite {
  readonly id: string;
  /** Unix seconds. */
  readonly startedAt: number;
  readonly elapsedSeconds: number;
  readonly visibility: 'public' | 'private-match';
  /**
   * Why the instance's own rule excludes it (#69), in words, or `null`. Kept
   * with the effort, so its rider sees why; recorded in the integrity log.
   */
  readonly excludedReason: string | null;
}

/** One stored effort (#68). */
export interface SegmentEffortRow extends SegmentEffortWrite {
  readonly athleteId: string;
  readonly segmentId: string;
  readonly contentSha256: string;
  /** Whether any rider flagged it (#69): then it is on no shared board. */
  readonly flagged: boolean;
}

/** One rider's flag (#69): an effort, or with `effortId` null the segment itself as hazardous. */
export interface SegmentFlagWrite {
  /** The flagger. */
  readonly athleteId: string;
  readonly segmentId: string;
  readonly effortId: string | null;
  readonly reason: string;
  /** Unix seconds. */
  readonly at: number;
  /** The rate limit: at most `limit` flags by this rider in `windowSeconds` before `at`. */
  readonly limit: number;
  readonly windowSeconds: number;
}

/** One entry of the leaderboard integrity log (#69): append-only. */
export interface SegmentIntegrityLogEntry {
  readonly id: number;
  /** Unix seconds. */
  readonly at: number;
  readonly action: 'excluded' | 'flagged_effort' | 'flagged_hazardous';
  /** Who did it, or `null` for the instance's own rule or a flagger who erased their account. */
  readonly actorAthleteId: string | null;
  /** Whose effort it was about, or `null` for a segment or a rider who erased their account. */
  readonly subjectAthleteId: string | null;
  readonly segmentId: string;
  readonly effortId: string | null;
  readonly reason: string;
}

/**
 * One row of a SHARED board (#68): an athlete's best effort, with what the
 * one public projection needs (`auth/public-athlete.ts`) and nothing else.
 */
export interface BoardRow {
  readonly effortId: string;
  readonly athleteId: string;
  readonly displayName: string;
  readonly displayNameHiddenAt: number | null;
  /** Unix seconds. */
  readonly startedAt: number;
  readonly elapsedSeconds: number;
}

export interface Room {
  readonly id: string;
  readonly kind: 'group' | 'race';
  readonly visibility: 'private' | 'public';
  readonly routeSha256: string;
  readonly physicsVersion: number;
}

/** A lap race's settings, as its course holds them (#1910): `room/core/settings.ts`'s shape. */
export interface LapRaceCourse {
  readonly laps: number;
  readonly items: boolean;
  /** The room's own seed, 0 to 2³² − 1. Never sent to a client. */
  readonly seed: number;
}

/** An event's states (ADR 0128 D-1.1). */
export type EventState = 'planned' | 'moved' | 'cancelled' | 'over';

/** An upcoming group ride (#5129, ADR 0128 D-1.1). It names no athlete, and no field says who joined. */
export interface PlannedEvent {
  /** 32 lower-case hex digits, from the platform's random source. */
  readonly id: string;
  readonly name: string;
  readonly kind: 'ride' | 'race';
  readonly state: EventState;
  /** Unix seconds, UTC. */
  readonly startsAt: number;
  /** Unix seconds: when its planned length has passed. */
  readonly endsAt: number;
  /** Laps or minutes: one is a number and the other `null`. */
  readonly laps: number | null;
  readonly minutes: number | null;
  /** The built-in course's id and figures, from the project's own file. Never geometry. */
  readonly course: string;
  readonly routeSha256: string;
  readonly loop: boolean;
  readonly lengthMetres: number;
  readonly climbMetres: number;
  readonly grades: readonly (readonly [number, number])[];
  readonly seats: number;
  readonly drafting: boolean;
  /** Unix seconds. */
  readonly createdAt: number;
}

/** An event whose places are kept back (#5131), and its open room. */
export interface EventKeptBack {
  readonly eventId: string;
  readonly roomId: string | null;
  readonly seats: number;
}

/** An athlete's removal from an event (#5131). Unix seconds. */
export interface EventRemoval {
  readonly eventId: string;
  readonly removedAt: number;
  readonly endsAt: number;
}

/** An event as a list reads it: everything but its grade steps. */
export type ListedEvent = Omit<PlannedEvent, 'grades'>;

/** A room's course, as the room core needs it (#780): never geometry. */
export interface RoomCourse {
  readonly roomId: string;
  readonly lengthMetres: number;
  /** `[fromMetres, percent]` steps, the first from 0, ascending. */
  readonly grades: readonly (readonly [number, number])[];
  readonly ridingPosition: 'upright' | 'hoods' | 'drops';
  readonly capacity: number | null;
  readonly countdownMs: number | null;
  readonly rejoinWindowMs: number | null;
  /**
   * Whether the room drafts its riders (#787, the owner's ruling of
   * 2026-09-30): chosen by whoever made the room and fixed for it. Absent on
   * a write is `true`, the default the ruling chose; always present on a read.
   */
  readonly drafting?: boolean;
  /**
   * The room's draft strength, 0 to 100 whole percent (#4591, migration 0069,
   * the owner's ruling of 2026-12-20): chosen by whoever made the room and
   * fixed for it. Absent on a write is 100, the strength every room was
   * ridden at before it; always present on a read.
   */
  readonly draftStrengthPercent?: number;
  /**
   * A lap race's laps, items and the room's own seed (#1910, migration 0037):
   * chosen when the room is made and fixed for it. Absent for every room that
   * is not a lap race, on a write and on a read.
   */
  readonly lapRace?: LapRaceCourse;
  /** Unix seconds: when this race left its lobby, or `null`. Set by {@link SqlStore.markRaceStarted}. */
  readonly raceStartedAt: number | null;
  /**
   * How many riders crossed the line — the highest place a result was written
   * with (#785) — absent before the first. Written by {@link SqlStore.putResult}
   * and never by a course's own put.
   */
  readonly finishers?: number;
  /**
   * Unix seconds: when the race's room said it was over — every rider across
   * the line or out of it (#785, ADR 0028 D-7.7) — absent until then. Written
   * by {@link SqlStore.markRaceFinished} and never by a course's own put.
   */
  readonly raceFinishedAt?: number;
}

/** A private room that is not over, as the rooms' sweep reads it (#784). */
export interface OpenPrivateRoom {
  readonly roomId: string;
  /** Unix seconds. */
  readonly createdAt: number;
  /** A race that left its lobby: it can never be opened again as one. */
  readonly raceStarted: boolean;
  /** Whether its creator still has an account here. */
  readonly creatorPresent: boolean;
  /** An event's room (#5130): it never had a creator, so having none ends nothing. */
  readonly eventId: string | null;
}

export interface Result {
  readonly roomId: string;
  readonly athleteId: string;
  readonly finishMs: number | null;
  readonly flags: number;
  /** 1 first, from the room's own finish order; `null` for a rider who did not finish (#785). */
  readonly place: number | null;
  /** Mean power over the race per kilogram of declared mass (ruling Q17), or `null`. Never watts. */
  readonly wattsPerKilogram: number | null;
  /** The durations of every plausibility ceiling breached, shortest first (#785). */
  readonly flaggedDurationsSeconds: readonly number[];
}

/** A room a rider made (#784, migration 0013). */
export interface PrivateRoom {
  readonly roomId: string;
  /** SHA-256 of the room code, lower-case hex. The code itself is never stored. */
  readonly codeSha256: string;
  /** Whether the shared route is ridden as a loop. */
  readonly routeLoop: boolean;
  /** Unix seconds. */
  readonly createdAt: number;
  /** Unix seconds: when the room was over, or `null` while it is not. */
  readonly closedAt: number | null;
  /** Unix seconds: when a PUBLIC room's creator said it starts (#788), or `null` for one shared by its code. */
  readonly startsAt: number | null;
  /**
   * The id of the built-in course the room names (#4590, ADR 0115 D-3), or
   * `null` for a room on its creator's own route, whose file is in the blob
   * store. A room that names one has no file there.
   */
  readonly builtInCourse: string | null;
  /** The event the room was made from (#5130), whose start is then {@link startsAt}; `null` for a rider's own room. */
  readonly eventId: string | null;
}

/** What an event's room is made with, if there is none open (#5130). */
export interface NewEventRoom {
  readonly eventId: string;
  readonly roomId: string;
  readonly physicsVersion: number;
  readonly ridingPosition: RoomCourse['ridingPosition'];
  /** The digest of no room code: an event's room is joined by its event alone. */
  readonly codeSha256: string;
  /** Unix seconds: now, and the latest start whose *Join* is open. */
  readonly at: number;
  readonly startsBy: number;
}

/** Everything one rider's new room is, written together (#784). */
export interface NewPrivateRoom {
  readonly room: Room;
  readonly course: RoomCourse;
  readonly codeSha256: string;
  readonly routeLoop: boolean;
  readonly creatorAthleteId: string;
  /** Unix seconds. */
  readonly createdAt: number;
  /** Unix seconds: a PUBLIC room's start (#788). Absent, or `null`, for a room shared by its code. */
  readonly startsAt?: number | null;
  /**
   * #4590: the id of the built-in course the room names (ADR 0115 D-3).
   * Absent, or `null`, for a room on its creator's own route.
   */
  readonly builtInCourse?: string | null;
  /**
   * #788: at most `limit` PUBLIC rooms made by the creator since
   * `sinceSeconds`, this one included — counted in the transaction that
   * writes, so two at once cannot each see room for one more.
   */
  readonly publicCap?: { readonly limit: number; readonly sinceSeconds: number };
  /**
   * #4318: at most `limit` rooms of ANY visibility made by the creator since
   * `sinceSeconds`, this one included — the operator's
   * `OYL_INSTANCE_ROOMS_PER_DAY`, counted in the same transaction as
   * {@link publicCap}. Absent: no such limit.
   */
  readonly dailyCap?: { readonly limit: number; readonly sinceSeconds: number };
}

/**
 * What writing a rider's new room came to (#784; `rate-limited`, #788's three
 * a day; `day-limit`, #4318's operator's limit).
 */
export type RoomWritten = 'created' | 'code-taken' | 'rate-limited' | 'day-limit';

/**
 * A public room that is not over, as the listing reads it (#788): what a rider
 * choosing one is told, and never where its route is.
 */
export interface OpenPublicRoom {
  readonly roomId: string;
  readonly kind: 'group' | 'race';
  /** Unix seconds: the start its creator gave it. */
  readonly startsAt: number;
  /** Unix seconds. */
  readonly createdAt: number;
  readonly lengthMetres: number;
  readonly grades: readonly (readonly [number, number])[];
  readonly ridingPosition: 'upright' | 'hoods' | 'drops';
  readonly drafting: boolean;
  /** @see RoomCourse.draftStrengthPercent */
  readonly draftStrengthPercent: number;
  readonly loop: boolean;
  /** A race that left its lobby. */
  readonly raceStarted: boolean;
}

/** A nonce issued to a public key (#772). */
export interface Challenge {
  readonly nonce: string;
  readonly publicKey: string;
  readonly expiresAt: number;
}

/**
 * What spending a single-use value did. `used` and `expired` are told apart
 * from `unknown` because #772 and #773 each ask for a distinct refusal.
 */
export type Take<T> =
  | ({ readonly outcome: 'taken' } & T)
  | { readonly outcome: 'unknown' }
  | { readonly outcome: 'used' }
  | { readonly outcome: 'expired' };

/** One of an athlete's recovery codes, as its SHA-256 (ruling Q1). */
export interface RecoveryCode {
  readonly codeSha256: string;
  readonly athleteId: string;
  readonly createdAt: number;
  readonly usedAt: number | null;
}

/** A link code, as its SHA-256, and the device key that minted it (#773). */
export interface LinkCode {
  readonly codeSha256: string;
  readonly athleteId: string;
  readonly mintedByKey: string;
  readonly expiresAt: number;
  readonly usedAt: number | null;
}

/** A name an athlete had before (#774). */
export interface DisplayNameChange {
  readonly athleteId: string;
  readonly previousName: string;
  readonly changedAt: number;
}

/**
 * One of an athlete's recovery addresses (#1194, ADR 0047 D-8): at most
 * {@link SqlStore.confirmRecoveryEmail}'s `addressLimit` an athlete, and one
 * athlete an address.
 */
export interface RecoveryEmail {
  readonly athleteId: string;
  readonly address: string;
  /**
   * When `/confirm` bound it, Unix seconds — it is HELD for a week from then.
   * `null` for an address bound before migration 0019, which is established.
   */
  readonly confirmedAt: number | null;
  /** The key that gave it (its binder); `null` before migration 0019. */
  readonly boundByKey: string | null;
}

/**
 * Whether an address is past its hold: bound before migration 0019, or
 * confirmed at or before `heldSince` (now less the hold).
 */
export function isEstablished(
  address: Pick<RecoveryEmail, 'confirmedAt'>,
  heldSince: number,
): boolean {
  return address.confirmedAt === null || address.confirmedAt <= heldSince;
}

/** An email recovery token, as its SHA-256. */
export interface EmailRecoveryToken {
  readonly tokenSha256: string;
  readonly athleteId: string;
  readonly expiresAt: number;
  readonly usedAt: number | null;
  /** The address it was mailed to (#1194); `null` only for a row no migration could place. */
  readonly address: string | null;
}

/**
 * A step-up for a route a device key alone may not take (#1194, ADR 0047
 * D-8): one of the athlete's recovery codes in force, or a token mailed to an
 * ESTABLISHED address — for `/clear`, to the address being cleared.
 */
export type RecoveryStepUp =
  | { readonly kind: 'code'; readonly codeSha256: string }
  | { readonly kind: 'token'; readonly tokenSha256: string };

/** Why a step-up's proof was refused. */
export type StepUpRefusal =
  'step_up_required' | 'code_unknown' | 'code_used' | 'code_expired' | 'address_unbound';

/** What `/clear` did (#1194). */
export type ClearOutcome = 'cleared' | 'not_found' | StepUpRefusal;

/** What the full reset did (#1194). */
export type ResetOutcome = 'reset' | StepUpRefusal;

/** A `recover`, with its options, in one transaction (#1194). */
export interface Recovery {
  /** The key the recovering device proved it holds. */
  readonly publicKey: string;
  readonly at: number;
  /** Now less the hold: an address confirmed after it is still held. */
  readonly heldSince: number;
  readonly proof: RecoveryStepUp;
  /** The full reset's new codes, as their SHA-256s, when the reset is chosen. */
  readonly resetCodeSha256s?: readonly string[];
  /** *Revoke every other key*: each as a plain revoke, and every mailed token and link code voided. */
  readonly revokeOtherKeys: boolean;
  /**
   * #3753: a reset whose answer never reached the device. With
   * `resetCodeSha256s`, a key held already is not `key_in_use` when a reset
   * this key made by `recover` is still unseen — the key was added at or after
   * this time, has never signed in, is not revoked, `proof` is the very
   * secret that added it — the code spent at that second, or (#3795) the mailed
   * token whose `added_key` is this key — and nothing has changed on the
   * account since but by this key — and the codes are replaced again with
   * `resetCodeSha256s`.
   */
  readonly reissueSince?: number;
}

/**
 * What a `recover` did: `unbound` when its mailed token's address is gone or still held.
 * `noticeTo` is every address that was ESTABLISHED when the key was added, read before
 * a reset cleared it (#3743): where the notice of the recovery goes. `reissued` is a
 * reset retried after its answer was lost (#3753, {@link Recovery.reissueSince}): the
 * codes replaced again, and nothing else changed.
 */
export type RecoveryOutcome =
  | Take<{ readonly athleteId: string; readonly noticeTo: readonly string[] }>
  | { readonly outcome: 'reissued'; readonly athleteId: string }
  | { readonly outcome: 'unbound' }
  | { readonly outcome: 'key_in_use' };

/**
 * An address an athlete gave for email recovery, waiting for them to follow
 * the link mailed to it (#865). The token is stored as its SHA-256.
 */
export interface EmailConfirmation {
  readonly tokenSha256: string;
  readonly athleteId: string;
  readonly address: string;
  readonly expiresAt: number;
  readonly usedAt: number | null;
  /** The key that gave the address (#1193); `null` for a row from before migration 0018. */
  readonly requestedByKey: string | null;
  /** When another key's confirmation of the same address bound it first (#1194). */
  readonly supersededAt: number | null;
}

/**
 * What spending a confirmation did, in `/confirm`'s check order (#1194, ADR
 * 0047 D-8 item 9): `unknown`, `used` or `expired`; `superseded` when another
 * key's confirmation of the address bound it first; `held` when another
 * athlete holds the address; `taken` — with `added` false when the address was
 * already this athlete's, which changes nothing; or `limit` when the athlete
 * already holds the most addresses. Nothing is spent but on `taken`.
 */
export type ConfirmOutcome =
  | Take<{ readonly athleteId: string; readonly added: boolean }>
  | { readonly outcome: 'held' }
  | { readonly outcome: 'superseded' }
  | { readonly outcome: 'limit' };

/** A new athlete, their first key and their recovery codes, written together or not at all. */
export interface Registration {
  readonly athlete: Athlete;
  readonly key: DeviceKeyWrite;
  readonly recoveryCodeSha256s: readonly string[];
  /**
   * Only where the operator enabled email recovery: the address the athlete
   * gave, as a confirmation waiting for its link (#865). ⚠️ **Nothing is
   * bound here**, whoever holds the address: an address is bound only by
   * {@link SqlStore.confirmRecoveryEmail}, so an address typed at
   * registration — somebody else's included — is usable for recovery by
   * nobody until the mailbox's reader follows the link.
   */
  readonly recoveryEmailConfirmation?: Omit<
    EmailConfirmation,
    'athleteId' | 'usedAt' | 'requestedByKey' | 'supersededAt'
  >;
  /** The rider confirmed they are 18 or over as they registered (#775): when. */
  readonly adultConfirmedAt?: number;
  /**
   * An invitation to spend in the same transaction (#775's invite-only mode),
   * so a registration that fails leaves the invitation unspent, and one
   * invitation cannot register two athletes. A refusal throws
   * {@link InviteRefusedError}.
   */
  readonly inviteCodeSha256?: string;
  /**
   * The username the rider chose, already checked and case-folded
   * (#3509, `auth/username.ts`). Held by another athlete, the registration
   * throws {@link UsernameTakenError} and writes nothing.
   */
  readonly username?: string;
  /** The rider gave the explicit consent to health data as they registered (#3509, ADR 0105 D-4.5): when. */
  readonly healthDataConsentedAt?: number;
  /**
   * Which wording of that consent (#3515): a version the identity has
   * already checked against `auth/health-data-consent.ts`.
   */
  readonly healthDataConsentVersion?: string;
  /**
   * Only from the operator's `load-accounts add` (#1383): when it made this
   * throwaway account, so `load-accounts erase` can find it and nothing else.
   * Registration over HTTP never sets it.
   */
  readonly loadRunAt?: number;
}

/** A registration's username is another athlete's (#3509): nothing was written. */
export class UsernameTakenError extends Error {
  override readonly name = 'UsernameTakenError';
  constructor() {
    super('That username is taken.');
  }
}

/**
 * What an athlete's own account holds beyond {@link AthleteRecord} (#3509):
 * read only for the athlete themselves — their account, their export — and
 * never by a read another rider reaches.
 */
export interface AccountDetails {
  /** The case-folded username, or `null` for none. */
  readonly username: string | null;
  /** When the rider consented to health data at sign-up, or `null`. */
  readonly healthDataConsentedAt: number | null;
  /** Which wording of that consent they agreed to, or `null` (#3515). */
  readonly healthDataConsentVersion: string | null;
}

/** A consent to health data that a later one superseded (#3982). */
export interface EarlierHealthDataConsent {
  readonly athleteId: string;
  /** The wording's version, or `null` for a consent given before migration 0059 kept one. */
  readonly version: string | null;
  readonly consentedAt: number;
  readonly supersededAt: number;
}

/** A mailed billing token, as its SHA-256 (#3509, ADR 0106 D-5.1). */
export interface BillingTokenWrite {
  readonly tokenSha256: string;
  readonly athleteId: string;
  /** The established address it was mailed to. */
  readonly address: string;
  readonly expiresAt: number;
}

/** A billing session, as its SHA-256 (#3509): billing alone. */
export interface BillingSession {
  readonly tokenSha256: string;
  readonly athleteId: string;
  readonly expiresAt: number;
}

/** A moderator's invitation, as its SHA-256 (#775). */
export interface InviteCode {
  readonly codeSha256: string;
  /** The moderator who minted it. */
  readonly athleteId: string;
  readonly expiresAt: number;
  readonly usedAt: number | null;
}

/** A registration's invitation could not be spent: why. */
export class InviteRefusedError extends Error {
  override readonly name = 'InviteRefusedError';
  readonly outcome: 'unknown' | 'used' | 'expired';
  constructor(outcome: 'unknown' | 'used' | 'expired') {
    super(`The invitation is ${outcome}.`);
    this.outcome = outcome;
  }
}

/** The hosted model key as the store holds it: ciphertext, never the key (#1097). */
export interface SealedHostedModelKey {
  /** The hosted service's base URL, `https:` only (`analysis/hosted-key.ts` checks it). */
  readonly url: string;
  readonly model: string;
  readonly iv: Uint8Array;
  readonly ciphertext: Uint8Array;
  readonly setAt: number;
  /**
   * What the rider says a turn may spend reasoning (#1268, migration 0023).
   * Only a rider's own key carries it; absent is none said.
   */
  readonly reasoningTokens?: number;
}

/** The held key, and the athlete it is held for: the operator (ADR 0046 Q9). */
export interface HeldHostedModelKey extends SealedHostedModelKey {
  readonly athleteId: string;
}

/**
 * A rider's own recorded hosted consent (#1199, ADR 0046 Q10): the ORIGIN it
 * names — `https://host[:port]`, as `new URL(…).origin` writes it — and when
 * it was recorded, in Unix seconds.
 */
export interface HostedConsent {
  readonly athleteId: string;
  readonly origin: string;
  readonly recordedAt: number;
  /**
   * Given to the shared key (#3991): recorded while the rider, with no key of
   * their own, read the operator's one key as `instance-shared` at this
   * origin (Share mode, #3512). Absent is `false`: a consent to a key of the
   * rider's own, or to nothing on offer then.
   */
  readonly shared?: boolean;
}

/**
 * A rider's own consent to model-chosen lap-race bot tactics (#2709, ADR 0071
 * D-5.2): the local model address it names, as the analysis settings wrote
 * the base URL then, and when it was recorded, in Unix seconds.
 */
export interface TacticsConsent {
  readonly athleteId: string;
  readonly modelAddress: string;
  readonly recordedAt: number;
}

/** What {@link SqlStore.putHostedModelKey} did. */
export type HostedKeyPut =
  | { readonly outcome: 'stored' }
  /** There is no such athlete on this instance: nothing was written. */
  | { readonly outcome: 'no-athlete' };

/**
 * Which key a rider's hosted consent is for, as the app showed it to them
 * (#4250): `shared` for the operator's one key offered in Share mode (#3512),
 * `own` for any other.
 */
export type HostedConsentKind = 'own' | 'shared';

export type HostedConsentPut =
  | HostedKeyPut
  /**
   * The consent was for another key than the one it would be recorded as
   * given to (#4250): nothing was written.
   */
  | { readonly outcome: 'key-changed' };

/**
 * One of the instance's own keys as the store holds it (#1189, ADR 0047 D-5):
 * the private half WRAPPED, never in clear (`keys/wrap.ts`).
 */
export interface InstanceKeyRow {
  /** 16 lowercase hex: the first 8 bytes of SHA-256 over the public key. */
  readonly keyId: string;
  /** `hybrid`: the X-Wing key (#3913, ADR 0109 D-4), serialled with the encryption key. */
  readonly role: 'identity' | 'encryption' | 'hybrid';
  /** The raw public key: 32 bytes, or a hybrid key's 1,216. */
  readonly publicKey: Uint8Array;
  readonly iv: Uint8Array;
  readonly wrapped: Uint8Array;
  /** An encryption key's serial; `null` for the identity key. */
  readonly serial: number | null;
  /** Unix seconds, by the box's clock. */
  readonly createdAt: number;
  /** When an encryption key's successor was made, or `null`. */
  readonly supersededAt: number | null;
}

/** What the instance's identity key signed (#1189). Public. */
export interface InstanceKeyStatementRow {
  readonly keyId: string;
  readonly kind: 'key' | 'identity-rotation';
  readonly issuedAt: number;
  readonly notAfter: number | null;
  /** The signed RFC 8785 text. */
  readonly body: string;
  /** Lowercase hex. */
  readonly signature: string;
}

/** One athlete blocking another (#83). */
export interface Block {
  /** The blocker. */
  readonly athleteId: string;
  readonly blockedAthleteId: string;
  readonly createdAt: number;
  /**
   * Opaque and random, never {@link blockedAthleteId} (#1529): what the app
   * lists and undoes a block by, since it never holds another rider's id.
   */
  readonly handle: string;
  /**
   * The name a race's result showed the blocker on the row they blocked
   * from (#1529), or `null`: a block made by id, made before migration 0035,
   * or of an athlete since erased.
   */
  readonly shownName: string | null;
  /**
   * Whether the blocker gave {@link blockedAthleteId} themselves. `false` for
   * a block made from a race's result, and for every block made before
   * migration 0070: that id is the instance's, and is never answered to them.
   */
  readonly byId: boolean;
}

/**
 * A report (#83): its reporter is `athleteId` — or nobody, for a plausibility
 * flag a room filed itself (#789, ADR 0028 D-2 rule 3).
 */
export interface Report {
  readonly id: number;
  readonly athleteId: string | null;
  readonly targetAthleteId: string;
  readonly reason: string;
  readonly createdAt: number;
  readonly closedAt: number | null;
  readonly closedByAthleteId: string | null;
  readonly outcome: string | null;
  /** The room it came from, and the room's tick then (#789); `null` from outside a room. */
  readonly roomId: string | null;
  readonly roomTick: number | null;
  /** A flag's breached ceiling (#789): never a power trace. `null` for a rider's report. */
  readonly flag: RoomFlag | null;
}

/** A plausibility ceiling a rider breached in a room (#789): which, by its duration and W/kg. */
export interface RoomFlag {
  readonly durationSeconds: number;
  readonly ceilingWattsPerKilogram: number;
}

/**
 * A notice of illegal content (#907), as it was received. Its notifier may be
 * anybody, and is named only by what they chose to give.
 */
export interface Notice {
  readonly id: number;
  /** Unix seconds. */
  readonly receivedAt: number;
  /** A notice of illegal content, or an intimate image content report (OSA s.20A). */
  readonly kind: 'illegal_content' | 'intimate_image';
  readonly explanation: string;
  /** The item identifiers it names (`@onyourleft/domain` §`moderation-item.ts`). */
  readonly items: readonly string[];
  /** Where, in the notifier's words, when an identifier was not enough. */
  readonly location: string | null;
  readonly notifierName: string | null;
  readonly notifierEmail: string | null;
  /** Whether the notifier made the bona fide statement (DSA Art. 16(2)(d)). */
  readonly bonaFide: boolean;
  /**
   * When its notifier details were erased (#1381), and what the notifier had
   * given — or `null` while they are held. Once erased, the explanation is
   * empty and the location, name and email are `null`.
   */
  readonly erased: NoticeErasure | null;
}

/** A notice's notifier details erased (#1381): when, and what the notifier had given. */
export interface NoticeErasure {
  /** Unix seconds. */
  readonly at: number;
  readonly gaveName: boolean;
  readonly gaveEmail: boolean;
}

/** What a notice is stored with: everything but the id the store gives it, as received. */
export type NewNotice = Omit<Notice, 'id' | 'erased'>;

/**
 * What a notice's notifier details are erased after: its decision (#1381), or
 * its receipt when no decision is recorded on it (#1923).
 */
export type NoticeErasedAfter = 'decision' | 'receipt';

/** What erasing a notice's notifier details did (#1381). */
export type NoticeDetailsErased =
  | 'erased'
  | 'not_found'
  /** Asked after its decision, and no decision is recorded on it. */
  | 'not_closed'
  /** Asked after its receipt (#1923), and a decision is recorded on it: that one counts. */
  | 'not_open'
  /** They were erased already. */
  | 'already';

/** A step taken on a notice after it was received (#912). */
export type NoticeStepKind = 'acknowledged' | 'decided' | 'notifier_told';

/** One step taken on a notice, by whom and when (#912). */
export interface NoticeStep {
  readonly id: number;
  readonly noticeId: number;
  readonly step: NoticeStepKind;
  readonly actorAthleteId: string;
  /** For `decided`: the decision, in the moderator's words. */
  readonly decision: string | null;
  /** For `decided`: the moderation log entry of the action it took, if any. */
  readonly logId: number | null;
  /** Unix seconds. */
  readonly at: number;
}

/** What recording a step did (#912). */
export type NoticeStepRecorded =
  | 'recorded'
  | 'not_found'
  /** This step is already recorded for this notice: each happens once. */
  | 'already'
  /** The notifier gave no address, so there is nobody to acknowledge or tell. */
  | 'no_contact'
  /** The notifier cannot be told a decision not yet recorded. */
  | 'not_decided'
  /** The decision names a log entry that does not exist. */
  | 'no_such_log_entry';

/** What a moderator may do (#83, #775). */
export type ModerationActionKind =
  | 'suspend'
  | 'unsuspend'
  | 'hide_display_name'
  | 'dismiss_report'
  /**
   * The only moderator dismissing a report about themselves (#905): nobody
   * else could decide it, so they do, and the log says it was their own. Its
   * target is the moderator, and its reason is their declaration.
   */
  | 'dismiss_own_report'
  | 'approve_registration'
  | 'refuse_registration'
  /** A moderator removed a rider from a room (#789): `roomId` names it. */
  | 'remove_from_room'
  /** A private room's host removed a rider from it (#789): not a moderator's action, logged as one. */
  | 'host_remove_from_room'
  /**
   * One item hidden (#913): a room's listing, the route shown in a room, or
   * a row of a race's result. Taken through {@link SqlStore.hideItem}, never
   * {@link SqlStore.moderate}: it names an item, and the athlete is its owner.
   */
  | 'hide_item'
  /**
   * The instance's, not a moderator's: a pending account whose key the
   * operator named as a moderator's signed in, and was activated, because
   * nobody may approve a moderator (#891's review). Its actor is the account.
   */
  | 'activate_moderator_key';

/**
 * What a restriction is decided on, and the DSA Art. 17(3) fields the
 * affected rider is told (#910). (a), what was restricted, is the action
 * itself; (c), automated means, are never used; (f), redress, comes from the
 * instance's settings when the statement is read.
 */
export interface StatementFields {
  /** (b) the facts and circumstances relied on. */
  readonly facts: string;
  /** (b) what the decision was taken on. */
  readonly decidedOn: 'notice' | 'report' | 'own_initiative';
  /** (d) the law relied on, and why the content is illegal under it; `null` when decided on the terms alone. */
  readonly legalGround: string | null;
  /** (e) the terms relied on, and why the content breaks them; `null` when decided on the law alone. */
  readonly termsGround: string | null;
  /** The notifier, named only where it is necessary to see why (recital 54); usually `null`. */
  readonly notifierNamed: string | null;
  /** The moderator declared a conflict of interest (the owner's ruling of 2026-09-30). */
  readonly moderatorConflict: boolean;
  /** When the restriction ends, Unix seconds; `null` for no end date. */
  readonly endsAt: number | null;
}

/** A statement of reasons as it was written, with its log entry's id and time (#910). */
export interface Statement extends StatementFields {
  readonly logId: number;
  readonly targetAthleteId: string;
  /** The moderator who took the decision (#911: an appeal's conflict is theirs). Never shown to the rider. */
  readonly actorAthleteId: string;
  /** The action it explains: `suspend`, `hide_display_name`. */
  readonly restriction: string;
  readonly at: number;
}

/** One moderator action, as it is asked for and as it is logged. */
export interface ModerationAction {
  readonly action: ModerationActionKind;
  readonly actorAthleteId: string;
  readonly targetAthleteId: string | null;
  /** The report this action decides, if any: it is closed with the action as its outcome. */
  readonly reportId: number | null;
  readonly reason: string;
  readonly at: number;
  /** The room the action is taken in (#789): required by the two removals, `null` otherwise. */
  readonly roomId?: string | null;
  /**
   * The statement of reasons the affected rider is told (#910), written in the
   * same transaction as the log entry. Required of a restriction by
   * `moderation.ts`; the store writes it whenever it is given.
   */
  readonly statement?: StatementFields;
}

/**
 * Everything the log records: the actions, a moderator minting an invitation
 * (#775), and a moderator's attempt to act on a moderator — themselves
 * included — which was refused and changed nothing (#891's review).
 */
export type LoggedActionKind =
  | ModerationActionKind
  | 'mint_invite'
  | `refused_${ModerationActionKind}`
  /** An appeal decided (#911): the restriction stands, or it is reversed. */
  | 'uphold_appeal'
  | 'reverse_appeal'
  /**
   * The instance's, after a removal or a ban (#876): what it did to the
   * room's Discord voice channel, in one of `voice/voice-moderation.ts`'s
   * fixed sentences, naming the log entry it followed. Through
   * {@link SqlStore.logVoiceAction}, never {@link SqlStore.moderate}: it
   * applies nothing to anybody.
   */
  | 'rotate_voice';

/** A voice action, as {@link SqlStore.logVoiceAction} appends it (#876). */
export interface VoiceLogEntry {
  /** Who took the action it followed: the moderator, or the room's host. */
  readonly actorAthleteId: string;
  /** Whom that action was about. */
  readonly targetAthleteId: string;
  readonly roomId: string;
  readonly reason: string;
  readonly at: number;
}

/** An appeal against a restriction (#911), with its decision once there is one. */
export interface Appeal {
  readonly id: number;
  /** The statement of reasons — and so the log entry — it appeals. */
  readonly statementLogId: number;
  readonly appellantAthleteId: string;
  readonly grounds: string;
  /** Unix seconds. */
  readonly filedAt: number;
  readonly outcome: 'upheld' | 'reversed' | null;
  /** What the rider is told, once decided. */
  readonly decision: string | null;
  /** The deciding moderator took the decision appealed, and declared it. */
  readonly moderatorConflict: boolean | null;
  readonly decidedAt: number | null;
  readonly decidedLogId: number | null;
}

/** What filing an appeal did (#911). */
export type AppealFiled =
  | { readonly outcome: 'filed'; readonly appealId: number }
  /** No statement of that id about this athlete — the same answer whether or not it is somebody else's. */
  | { readonly outcome: 'not_found' }
  | { readonly outcome: 'already_appealed' };

/** What deciding an appeal did (#911). */
export type AppealDecided =
  | { readonly outcome: 'applied'; readonly logId: number; readonly moderatorConflict: boolean }
  | { readonly outcome: 'not_found' }
  | { readonly outcome: 'not_applicable' };

/** One entry of the append-only moderation log. */
export interface ModerationLogEntry extends Omit<ModerationAction, 'action' | 'roomId'> {
  readonly id: number;
  readonly action: LoggedActionKind;
  /** The room the action was taken in (#789), or `null`. */
  readonly roomId: string | null;
}

/**
 * What asking for a moderator action did. It is `applied` — and logged, in the
 * same transaction — or it changed nothing and logged nothing.
 */
export type ModerationOutcome =
  | { readonly outcome: 'applied'; readonly logId: number }
  | { readonly outcome: 'not_found' }
  | { readonly outcome: 'not_applicable' };

/**
 * The operator's analysis settings by the word the operator log names each
 * with (#2609): `analysis_settings_set` lists the ones a write changed.
 */
export const ANALYSIS_SETTING_FIELD_WORDS = [
  'local_url',
  'local_model',
  'reasoning_tokens',
  'offer_local',
  'offer_hosted',
  'others_local',
] as const;

/**
 * Why the owner ended a room from Operate (#2612): a closed list, so the
 * reason is a word in the operator log and never free text.
 */
export const ROOM_END_REASONS = ['abuse', 'stuck', 'maintenance', 'other'] as const;

export type RoomEndReason = (typeof ROOM_END_REASONS)[number];

/**
 * The operator's actions (#2602): the CLOSED list `operator_log.action` is
 * written from. #2602 adds the operator CLI's commands that change state (the
 * owner's ruling of 2026-11-14 on #2601); each Operate sub-issue adds its own.
 * A name not on it is refused before anything is written.
 */
export const OPERATOR_ACTIONS = [
  'migrate',
  'backup',
  'restore',
  'room_open',
  // #5129 (ADR 0128 D-1.9): an upcoming group ride planned, or cancelled, from the host.
  'event_added',
  'event_cancelled',
  // #5131 (ADR 0128 D-1.8): a removed rider let back into one, from the host.
  'event_removal_lifted',
  'model_key_set',
  'model_key_clear',
  'instance_key_init',
  'instance_key_rotate',
  'instance_key_rotate_identity',
  'instance_key_reset',
  'load_accounts_add',
  'load_accounts_erase',
  'account_erase',
  'backup_requested',
  'analysis_settings_set',
  'analysis_settings_cleared',
  'analysis_model_checked',
  // #2641 (ADR 0069 D-8): the admin pages' one-time code and sign-in.
  'admin_code_minted',
  'admin_sign_in',
  'admin_refused',
  // #2642 (ADR 0069 D-1, D-8, Q-C): the owner's passkeys.
  'admin_passkey_enrolled',
  'admin_passkey_revoked',
  'admin_passkey_confirmed',
  // #5122 (ADR 0130 D-2.9): the admin listener given another name, by a command on the host.
  'admin_address_changed',
  'room_ended',
  // #2646 (ADR 0069 D-8, D-9): a registration approved or refused from the admin Accounts page.
  'registration_decided',
  // #2781 (ADR 0080 D-4, D-7): the emergency kit, downloaded on the server machine.
  'emergency_kit_downloaded',
  // #2782 (ADR 0080 D-3, D-5, D-7): the owner's claim — a code minted, a
  // pending claim confirmed or discarded on the loopback page, and the reset.
  'owner_claim_code_minted',
  'owner_claim_confirmed',
  'owner_claim_discarded',
  'owner_claim_reset',
  // #2784 (ADR 0080 D-2, D-6, D-7): the first-run setup wizard on the loopback
  // listener, and the secret the instance's own start generated (#2781's
  // deferred entry): a setup code minted, a setup session opened, refusals
  // counted, the registration mode set, the one rider invite, and done.
  'setup_code_minted',
  'setup_sign_in',
  'setup_refused',
  'secret_generated',
  'registration_mode_set',
  'invite_minted',
  'setup_done',
  // #2792: the setup's AI step asked the local model server to download a model.
  'analysis_model_pull',
  // #3886: every rider session ended and every unused invite voided, after a restore.
  'rider_tokens_revoked',
] as const;

export type OperatorAction = (typeof OPERATOR_ACTIONS)[number];

/** How an operator action ended. */
export type OperatorOutcome = 'done' | 'refused' | 'failed';

/**
 * Who took an operator action: the owner's athlete, from the app's Operate
 * area, or the operator's CLI on the host — which has no athlete, so names
 * none rather than borrowing the owner's (migration 0040).
 */
export type OperatorActor =
  | { readonly source: 'app'; readonly athleteId: string }
  | { readonly source: 'cli' }
  /**
   * The instance's own admin pages (#2641, ADR 0069 D-8), by listener: the
   * owner's athlete, or `null` for an `admin_refused` count, which counts
   * attempts by unknown parties — naming the owner there would mislead an audit.
   */
  | { readonly source: AdminSource; readonly athleteId: string | null }
  /**
   * The first-run setup wizard on the loopback listener, and the instance's
   * own start (#2784, migration 0048): neither has an athlete to name — the
   * wizard runs before the owner has one.
   */
  | { readonly source: SetupSource };

/** The operator log's two admin sources (migration 0044): one per listener (ADR 0069 D-5). */
export type AdminSource = 'admin_tunnel' | 'admin_loopback';

/** The setup wizard, and the instance's own start (migration 0048, ADR 0080 D-7). */
export type SetupSource = 'setup' | 'start';

/** Where an operator log entry came from. */
export type OperatorSource = 'app' | 'cli' | AdminSource | SetupSource;

/**
 * The most each count in an operator log entry may be (#2618): a plausible
 * range for what it counts, so a nine-digit number under a real key —
 * `blobs=51507400`, a latitude in disguise — is refused. `refused` and
 * `sessions_ended` keep the nine-digit ceiling their writers already clamp to
 * (`admin.ts`, `setup.ts`): a refusal count is an attacker's to raise.
 */
export const OPERATOR_COUNT_LIMITS = {
  // Migrations this build carries: 50 in November 2026.
  applied: 1_000,
  // Blob files in one snapshot.
  blobs: 10_000_000,
  // Snapshots one backup run pruned.
  removed: 100_000,
  // Load accounts one `load-accounts` run made or erased.
  added: 100_000,
  erased: 100_000,
  // Riders in a room: the wire format allows 100 (`MAXIMUM_RIDERS`).
  riders: 1_000,
  refused: 999_999_999,
  sessions_ended: 999_999_999,
  // #3886: rider sessions revoked and invites voided by one `rider-tokens revoke`.
  sessions_revoked: 999_999_999,
  invites_voided: 999_999_999,
} as const;

/**
 * An entry's `detail`: the CLOSED vocabulary each action may write (#2602).
 * A detail is parts joined by commas, each one of the action's `words`, or
 * one of its `counts` `=` a whole number of up to nine digits — `applied=2`,
 * `ride`, `blobs=3,keys_rotated`. A word not listed for THAT action is
 * refused, and so is a number under a key the action does not name, so a
 * detail is never free text, a secret or a coordinate: `lat=51507400`, a
 * hex key split into words and `password_hunter2` fit no action's list. Each
 * Operate sub-issue lists what its own actions write.
 *
 * #2618: a count is also held to its key's {@link OPERATOR_COUNT_LIMITS}, and
 * `apart` (or `oneWord`, for an action whose every word contradicts every
 * other) names words that contradict each other — a detail holds at most one
 * word of each group, so `keys_rotated,keys_not_rotated` and `ride,race` are
 * refused.
 */
export const OPERATOR_DETAILS: {
  readonly [action in OperatorAction]: {
    readonly words: readonly string[];
    readonly counts: readonly (keyof typeof OPERATOR_COUNT_LIMITS)[];
    /** Groups of words that contradict each other: at most one word of each. */
    readonly apart?: readonly (readonly string[])[];
    /** Every word contradicts every other: at most one word in all. */
    readonly oneWord?: true;
  };
} = {
  migrate: { words: [], counts: ['applied'] },
  backup: { words: ['offbox_failed', 'requested'], counts: ['blobs', 'removed'] },
  restore: {
    words: ['keys_rotated', 'keys_not_rotated'],
    counts: ['blobs'],
    oneWord: true,
  },
  room_open: { words: ['ride', 'race'], counts: [], oneWord: true },
  // #5129: never the event's name, course or time.
  event_added: { words: ['ride'], counts: [] },
  event_cancelled: { words: [], counts: [] },
  // #5131: never who, nor which ride.
  event_removal_lifted: { words: [], counts: [] },
  model_key_set: { words: [], counts: [] },
  model_key_clear: { words: ['cleared', 'none_held'], counts: [], oneWord: true },
  instance_key_init: { words: [], counts: [] },
  // #2613: a rotation from the app refused while the key lease is held.
  instance_key_rotate: { words: ['busy'], counts: [] },
  instance_key_rotate_identity: { words: [], counts: [] },
  instance_key_reset: { words: [], counts: [] },
  load_accounts_add: { words: [], counts: ['added'] },
  load_accounts_erase: { words: [], counts: ['erased'] },
  account_erase: { words: [], counts: [] },
  // #2606: why "back up now" was refused — a request already waits, or a
  // backup ran in the last 15 minutes.
  backup_requested: { words: ['pending', 'too_soon'], counts: [], oneWord: true },
  // #2609: WHICH settings a write changed, never their values.
  analysis_settings_set: {
    words: [...ANALYSIS_SETTING_FIELD_WORDS, 'unchanged'],
    counts: [],
    // `unchanged` is said alone; any number of fields may change together.
    apart: ANALYSIS_SETTING_FIELD_WORDS.map((field) => ['unchanged', field]),
  },
  analysis_settings_cleared: {
    words: ['cleared', 'none_set'],
    counts: [],
    oneWord: true,
  },
  // #2610: how the owner's tool check went — `analysis/tool-check.ts`
  // §`ToolCheckOutcome`, each `-` an `_`. Never the model's name.
  analysis_model_checked: {
    words: [
      'tools_ok',
      'no_tool_call',
      'does_not_support_tools',
      'server_error',
      'not_local',
      'out_of_time',
      'stopped',
      'no_address',
      'busy',
    ],
    counts: [],
    oneWord: true,
  },
  // #2641 (ADR 0069 D-8): never a code, an athlete, a session or an address.
  // Minting voids every unused code, and says so when one was live.
  admin_code_minted: { words: ['voided_unused'], counts: [] },
  // How a session was opened: `passkey` is #2642's.
  admin_sign_in: { words: ['code', 'passkey'], counts: [], oneWord: true },
  // At most one a minute per kind, carrying how many were refused.
  // `counter` (#2642): a passkey whose signature counter did not rise — a
  // cloned authenticator, or a replay — counted apart from other refusals.
  // `enrol` and the `step_up` ones (#5124) are a SIGNED-IN session's: a
  // passkey it was not let add, and a change it was not let make.
  admin_refused: {
    words: [
      'code',
      'passkey',
      'enrol',
      'step_up',
      'step_up_counter',
      'step_up_rate_limited',
      // #5122: a passkey check for reading, which only a signed-in session can fail.
      'read_check',
      'read_check_counter',
      'read_locked',
      'counter',
      'csrf',
      'origin',
      'rate_limited',
      // #2643: a tunnel sign-in from outside OYL_INSTANCE_ADMIN_ADDRESSES.
      'address',
    ],
    counts: ['refused'],
    oneWord: true,
  },
  // #2642: the algorithm, never the passkey's id, label or RP ID.
  admin_passkey_enrolled: { words: ['ed25519', 'es256'], counts: [], oneWord: true },
  admin_passkey_revoked: { words: [], counts: ['sessions_ended'] },
  admin_passkey_confirmed: { words: [], counts: [] },
  // #5122: how many sessions the new name ended, never the name.
  admin_address_changed: { words: [], counts: ['sessions_ended'] },
  // #2612: why the owner ended a room, what kind it was and how many riders
  // were in it — never the room's id, a rider or a place.
  room_ended: {
    words: [...ROOM_END_REASONS, 'group', 'race', 'lap_race'],
    counts: ['riders'],
    apart: [ROOM_END_REASONS, ['group', 'race', 'lap_race']],
  },
  // #2646 (ADR 0069 D-8): the decision, never the rider, their name or the reason.
  registration_decided: { words: ['approved', 'refused'], counts: [], oneWord: true },
  emergency_kit_downloaded: { words: [], counts: [] },
  // #2782 (ADR 0080 D-7): never a code, a key or a comparison code. Minting
  // voids every other code, a pending claim's included, and says so.
  owner_claim_code_minted: { words: ['voided_unused'], counts: [] },
  owner_claim_confirmed: { words: [], counts: [] },
  owner_claim_discarded: { words: [], counts: [] },
  // Whether a claimed key was cleared, and how many admin sessions ended.
  owner_claim_reset: {
    words: ['cleared', 'none_claimed'],
    counts: ['sessions_ended'],
    oneWord: true,
  },
  // #2784 (ADR 0080 D-7): never a code, a session, a secret or an address.
  setup_code_minted: { words: ['voided_unused'], counts: [] },
  setup_sign_in: { words: [], counts: [] },
  // At most one a minute per kind, carrying how many were refused (ADR 0069 D-8's coalescing).
  setup_refused: {
    words: ['code', 'csrf', 'origin', 'rate_limited'],
    counts: ['refused'],
    oneWord: true,
  },
  // WHICH secret the start made, never the secret (#2781's `secrets.ts` §`SECRET_FILES`).
  // One entry per secret.
  secret_generated: { words: ['instance_secret_key', 'metrics_token'], counts: [], oneWord: true },
  // The mode chosen, or `cleared`: back to OYL_INSTANCE_REGISTRATION.
  registration_mode_set: {
    words: ['open', 'approval', 'invite', 'closed', 'cleared'],
    counts: [],
    oneWord: true,
  },
  invite_minted: { words: [], counts: [] },
  setup_done: { words: [], counts: [] },
  // #2792: why a download was not asked for — one is running, no Ollama
  // answered, or the name is not a model's. Never the model's name.
  analysis_model_pull: { words: ['busy', 'no_server', 'bad_model'], counts: [], oneWord: true },
  // #3886: how many sessions and invites, never a token, a code or an athlete.
  rider_tokens_revoked: { words: [], counts: ['sessions_revoked', 'invites_voided'] },
};

/**
 * Whether `detail` is written only from `action`'s vocabulary ({@link OPERATOR_DETAILS}), each part once,
 * each count within its key's limit and no two words of one `apart` group.
 */
export function operatorDetailFits(action: OperatorAction, detail: string): boolean {
  const { words, counts, apart = [], oneWord = false } = OPERATOR_DETAILS[action];
  const parts = detail.split(',');
  if (new Set(parts.map((part) => part.split('=')[0])).size !== parts.length) return false;
  const groups = oneWord ? [...apart, words] : apart;
  if (groups.some((group) => parts.filter((part) => group.includes(part)).length > 1)) return false;
  return parts.every((part) => {
    const [key = '', count, ...rest] = part.split('=');
    if (count === undefined) return words.includes(key);
    return (
      rest.length === 0 &&
      (counts as readonly string[]).includes(key) &&
      /^[0-9]{1,9}$/.test(count) &&
      Number(count) <= OPERATOR_COUNT_LIMITS[key as keyof typeof OPERATOR_COUNT_LIMITS]
    );
  });
}

/**
 * The operator's analysis settings, as they are stored (#2609, migration
 * 0043). `null` is "not set here": each field falls back on its own
 * (`analysis/settings.ts`).
 */
export interface AnalysisSettingRecord {
  readonly localUrl: string | null;
  readonly localModel: string | null;
  readonly reasoningTokens: number | null;
  readonly offerLocal: boolean | null;
  readonly offerHosted: boolean | null;
  /** The switch for other riders' analysis on the local model (ADR 0046 D-9). */
  readonly othersLocal: boolean | null;
  /** Unix seconds. */
  readonly updatedAt: number;
  readonly updatedBy: 'app' | 'cli';
}

/** One entry of the operator log, as it is read. */
export interface OperatorLogEntry {
  readonly id: number;
  /** Unix seconds. */
  readonly at: number;
  readonly source: OperatorSource;
  /** The owner's athlete for `app`; `null` for `cli`; either for an admin source. */
  readonly actorAthleteId: string | null;
  readonly action: OperatorAction;
  readonly detail: string | null;
  readonly outcome: OperatorOutcome;
}

/** A one-time code for the admin pages, as it is written (#2641, migration 0044). */
export interface AdminCodeWrite {
  /** The SHA-256 of the code as `admin/code.ts` §`adminCodeSha256` normalises it. */
  readonly codeSha256: string;
  /** Unix seconds. */
  readonly mintedAt: number;
  readonly expiresAt: number;
  readonly mintedBy: 'cli' | 'app';
}

/** A browser's admin session (#2641, migration 0044, ADR 0069 D-4). */
export interface AdminSessionRecord {
  /** The SHA-256 of the cookie's token: the token itself is never stored. */
  readonly tokenSha256: string;
  readonly athleteId: string;
  /** The `OYL_INSTANCE_OWNER_KEY` the athlete held at sign-in. */
  readonly ownerKey: string;
  readonly listener: 'tunnel' | 'loopback';
  readonly strength: 'code' | 'passkey';
  readonly csrfSha256: string;
  /** Unix seconds. */
  readonly createdAt: number;
  readonly lastSeenAt: number;
  /** The absolute end: two hours after `createdAt`. */
  readonly expiresAt: number;
  /**
   * When the passkey that opened it last answered IN it (#5122, ADR 0130
   * D-6): at the sign-in, or at a read check. `null` for a code's session.
   */
  readonly passkeyAnsweredAt: number | null;
}

/** An admin session as it is found: with the passkey that opened it, as that is NOW. */
export interface FoundAdminSession extends AdminSessionRecord {
  /** `null` for a code's session, and for one whose passkey is gone. */
  readonly passkey: AdminPasskeyRecord | null;
}

/** One of the owner's admin passkeys, as it is kept (#2642, migration 0045). */
export interface AdminPasskeyRecord {
  readonly id: string;
  /** base64url. */
  readonly credentialId: string;
  readonly rpId: string;
  readonly algorithm: 'ed25519' | 'es256';
  /** Hex. */
  readonly publicKey: string;
  readonly signCount: number;
  /** base64url. */
  readonly userHandle: string;
  /** The `OYL_INSTANCE_OWNER_KEY` held at enrolment: under another key it is not usable. */
  readonly ownerKey: string;
  readonly label: string;
  readonly listener: 'tunnel' | 'loopback';
  /** Unix seconds. */
  readonly enrolledAt: number;
  readonly lastUsedAt: number | null;
  /** `null` until `operator admin-passkeys confirm`, for one enrolled through the tunnel (ADR 0069 Q-C). */
  readonly confirmedAt: number | null;
}

/** A WebAuthn challenge the admin pages issued (#2642, migration 0045). */
export interface AdminChallengeRecord {
  readonly challengeSha256: string;
  /** ⚠️ `step_up` is a change's, `read` a page's that names a rider (ADR 0130 D-6): never one for the other. */
  readonly purpose: 'sign_in' | 'enrol' | 'step_up' | 'read';
  /** `null` for a sign-in's. */
  readonly sessionSha256: string | null;
  /** A step-up's action and the SHA-256 of its canonical fields; `read` and no fields for a read check; `null` otherwise. */
  readonly action: string | null;
  readonly fieldsSha256: string | null;
  /** An enrolment's WebAuthn user handle, base64url; `null` otherwise. */
  readonly userHandle: string | null;
  /** Unix seconds. */
  readonly expiresAt: number;
}

/** What a passkey sign-in asks of the store (#2642). */
export interface AdminPasskeySignIn {
  readonly passkeyId: string;
  /** The counter the passkey held when the assertion was verified, and the one it reported. */
  readonly signCountWas: number;
  readonly signCount: number;
  /** The session to open; its `createdAt` is now. */
  readonly session: AdminSessionRecord;
  readonly source: AdminSource;
  readonly idleSeconds: number;
}

/** What an answered read check asks of the store (#5122, ADR 0130 D-6). */
export interface AdminReadCheck {
  readonly tokenSha256: string;
  /** The passkey that opened the session, and no other. */
  readonly passkeyId: string;
  readonly signCountWas: number;
  readonly signCount: number;
  /** Unix seconds. */
  readonly at: number;
}

/** What redeeming an admin code asks of the store (#2641). */
export interface AdminCodeRedemption {
  readonly codeSha256: string;
  /** The session to open; its `createdAt` is now, and the code must be live then. */
  readonly session: AdminSessionRecord;
  /** The listener's operator log source. */
  readonly source: AdminSource;
  /** A session not seen for this long is over: it is pruned as this one is opened. */
  readonly idleSeconds: number;
}

/** A claim code for the owner, as it is written (#2782, migration 0047, ADR 0080 D-3). */
export interface OwnerClaimCodeWrite {
  /** The SHA-256 of the code as `auth/owner-claim.ts` normalises it. */
  readonly codeSha256: string;
  /** Unix seconds. */
  readonly mintedAt: number;
  readonly expiresAt: number;
}

/** What redeeming a claim code asks of the store (#2782). */
export interface OwnerClaimRedemption {
  readonly codeSha256: string;
  /** The device key that signed the sealed redemption. */
  readonly deviceKey: string;
  /** Six digits, derived from the code and that key (ADR 0080 D-5). */
  readonly comparisonCode: string;
  /** Unix seconds: the code must be live then. */
  readonly at: number;
}

/**
 * The first-run setup wizard's steps, in order (#2784, ADR 0080 D-7; migration
 * 0048's CHECK, which 0049 widened for `ai`, #2792, and 0050 for `tailnet`,
 * #2817).
 */
export const SETUP_STEPS = [
  'claim',
  'tailnet',
  'passkey',
  'secrets',
  'backups',
  'registration',
  'invite',
  'ai',
  'finish',
] as const;

export type SetupStep = (typeof SETUP_STEPS)[number];

/** The setup's state, as it is read (#2784, migration 0048). */
export interface SetupStateRecord {
  readonly step: SetupStep;
  /** Unix seconds; `null` while the setup is open. */
  readonly doneAt: number | null;
  /** When the setup minted its one rider invite, or `null`. */
  readonly inviteMintedAt: number | null;
  readonly updatedAt: number;
}

/** A setup code, as it is written (#2784, ADR 0080 D-2): only its SHA-256. */
export interface SetupCodeWrite {
  readonly codeSha256: string;
  /** Unix seconds. */
  readonly mintedAt: number;
  readonly expiresAt: number;
  /** A start of the instance, or `operator setup-code`. */
  readonly mintedBy: 'start' | 'cli';
}

/** A browser's setup session (#2784): no athlete, only hashes. */
export interface SetupSessionRecord {
  readonly tokenSha256: string;
  readonly csrfSha256: string;
  /** Unix seconds. */
  readonly createdAt: number;
  readonly lastSeenAt: number;
  readonly expiresAt: number;
  /** When it downloaded the emergency kit, or `null` (ADR 0080 D-4: once per session). */
  readonly kitDownloadedAt: number | null;
}

/** A setup code redeemed for a session (#2784). */
export interface SetupCodeRedemption {
  readonly codeSha256: string;
  /** A session past this many seconds idle is pruned as the new one opens. */
  readonly idleSeconds: number;
  readonly session: SetupSessionRecord;
}

/** A registration mode the database may hold over the environment (ADR 0080 D-6). */
export type RegistrationModeSetting = 'open' | 'approval' | 'invite' | 'closed';

/** A claim a device redeemed and the owner has not yet confirmed or discarded (ADR 0080 D-5). */
export interface PendingOwnerClaim {
  readonly deviceKey: string;
  readonly comparisonCode: string;
  /** Unix seconds. */
  readonly redeemedAt: number;
  /** The claim code's end, which is the pending claim's too. */
  readonly expiresAt: number;
}

/**
 * How far {@link SqlStore.alertActivity} has read (#5124): the newest id of
 * each record it counts.
 */
export interface AlertMarks {
  readonly operatorLogId: number;
  readonly reportId: number;
  readonly noticeId: number;
}

/**
 * What has been recorded past a mark that the owner's phone is told of
 * (#5124, `alerts/phone-alerts.ts`). ⚠️ Counts alone, and it stays so: a push
 * goes to another company's server, so nothing that names a rider, a passkey
 * or an address is read for it.
 */
export interface AlertActivity {
  readonly marks: AlertMarks;
  readonly adminSignIns: number;
  readonly passkeysAdded: number;
  readonly passkeysConfirmed: number;
  /** Admin sign-ins refused for their code or passkey, or for being too many, as `admin_refused` counts them (#2641). */
  readonly refusedSignIns: number;
  /** Admin sign-ins refused for the caller's address, before any code or passkey was looked at. */
  readonly refusedAddresses: number;
  /** A passkey or a change that a signed-in admin session was refused, for whatever reason but its form token. */
  readonly refusedChanges: number;
  /** A passkey check for reading refused because the passkey's signature counter did not rise (#5122). */
  readonly copiedPasskeys: number;
  /** Reports waiting for a moderator: a rider's, or a room's flag. */
  readonly reports: number;
  /** Notices, which anybody can send. */
  readonly notices: number;
}

/**
 * What each `admin_refused` kind is counted as. Not `csrf` or `origin`: a
 * stale page's form and one another site sent, which no code or passkey was
 * tried with and no step-up asked for. Nor `read_check` and `read_locked`
 * (#5122): no change was refused, and the owner causes both by waiting. A
 * reading check refused for the passkey's counter is told, apart from the
 * changes, for a copied passkey is what it can mean.
 */
const REFUSED_KINDS: ReadonlyMap<
  string,
  'refusedSignIns' | 'refusedAddresses' | 'refusedChanges' | 'copiedPasskeys'
> = new Map([
  ['code', 'refusedSignIns'],
  ['passkey', 'refusedSignIns'],
  ['counter', 'refusedSignIns'],
  ['rate_limited', 'refusedSignIns'],
  ['address', 'refusedAddresses'],
  ['enrol', 'refusedChanges'],
  ['step_up', 'refusedChanges'],
  ['step_up_counter', 'refusedChanges'],
  ['step_up_rate_limited', 'refusedChanges'],
  ['read_check_counter', 'copiedPasskeys'],
]);

/**
 * How many of each thing the instance holds, for the owner's Status (#2604).
 * Counts only: no name, id or row of anybody.
 */
export interface OperateCounts {
  readonly athletes: {
    /** Registered or approved, and not suspended. */
    readonly active: number;
    /** Awaiting a moderator's approval, and not suspended. */
    readonly pending: number;
    /** Suspended, whether they had been approved or not. */
    readonly suspended: number;
  };
  /** Rooms made over HTTP that are not over. */
  readonly roomsOpen: number;
  readonly analysis: { readonly queued: number; readonly running: number };
}

/**
 * The three counts the owner's Status reads beside the athletes' (#2604), in
 * order: rooms open, analysis jobs queued, analysis jobs running. Each one is
 * written so SQLite answers it from an index, and `operate-counts.test.ts`
 * holds each query plan to that.
 */
export const OPERATE_COUNT_QUERIES = [
  'SELECT count(*) AS n FROM private_room WHERE closed_at IS NULL',
  "SELECT count(*) AS n FROM analysis_job WHERE status = 'queued'",
  "SELECT count(*) AS n FROM analysis_job WHERE status = 'running'",
] as const;

/**
 * One analysis job as the owner's Operate area lists it (#2610): what kind,
 * on which source, how it went and when — and whether it was the owner's own
 * or another rider's. ⚠️ **Never the athlete's id**, nor the job's input,
 * events, sections or write-up: the store reads none of those columns for it.
 */
export interface OperateJob {
  /** The owner's own job, or another rider's. */
  readonly own: boolean;
  readonly status: AnalysisJobStatus;
  readonly source: AnalysisJobTable['source'];
  /** The template it ran under: what tells a write-up from a re-plan. */
  readonly templateVersion: string;
  /** One of `analysis/jobs.ts` §`JobFailure` for a failed job; `null` otherwise. */
  readonly failure: string | null;
  /** Unix milliseconds. */
  readonly createdAt: number;
  readonly endedAt: number | null;
}

/**
 * The owner's view of the analysis queue (#2610): how many jobs are in each
 * status — `queued` and `running` now, the ended ones those that ended since
 * `since` — the failed ones by their failure code, and the newest jobs.
 */
export interface OperateJobs {
  readonly counts: { readonly [status in AnalysisJobStatus]: number };
  /** The failed jobs since `since` by failure code, most first. */
  readonly failures: readonly { readonly code: string | null; readonly count: number }[];
  /** The newest jobs, newest first. */
  readonly recent: readonly OperateJob[];
}

/**
 * How long after a backup "back up now" is refused (#2606): each extra run
 * with `--keep N` prunes an older snapshot, and shortens how far back the
 * owner can restore.
 */
export const BACKUP_REQUEST_GAP_SECONDS = 15 * 60;

/** How long a backup's record is kept (#2606): the 30-day backup limit (#1381). */
export const BACKUP_RECORD_DAYS = 30;

/** One run of `backup` or `backup-loop`, as it is written (#2606, migration 0042). */
export type BackupRun =
  | {
      readonly outcome: 'done';
      /** When the run started, Unix seconds. */
      readonly at: number;
      /** The snapshot directory's NAME, never its path. */
      readonly snapshot: string;
      readonly rows: number;
      readonly blobs: number;
      readonly databaseSha256: string;
      readonly sizeBytes: number;
      readonly offBox: 'copied' | 'failed' | 'not-configured';
      readonly removed: number;
      readonly backupsFreeBytes: number | null;
      readonly offBoxFreeBytes: number | null;
      /** The backup service's interval: `backup-loop`'s runs only. */
      readonly intervalSeconds: number | null;
    }
  | {
      readonly outcome: 'failed';
      readonly at: number;
      /** The error's NAME, never its message. */
      readonly error: string;
      readonly intervalSeconds: number | null;
    };

/** One backup's record, as it is read (#2606). */
export interface BackupRecord {
  readonly id: number;
  /** Unix seconds. */
  readonly at: number;
  readonly outcome: 'done' | 'failed';
  readonly error: string | null;
  readonly snapshot: string | null;
  readonly rows: number | null;
  readonly blobs: number | null;
  readonly databaseSha256: string | null;
  readonly sizeBytes: number | null;
  readonly offBox: 'copied' | 'failed' | 'not-configured' | null;
  readonly removed: number | null;
  readonly backupsFreeBytes: number | null;
  readonly offBoxFreeBytes: number | null;
  readonly intervalSeconds: number | null;
  /** It was run because the owner asked for it. */
  readonly requested: boolean;
}

/** The owner's "back up now", waiting (#2606). */
export interface BackupRequest {
  readonly id: number;
  /** Unix seconds. */
  readonly requestedAt: number;
}

/** What asking for a backup did (#2606). */
export type BackupRequestOutcome =
  | { readonly outcome: 'requested'; readonly request: BackupRequest }
  | { readonly outcome: 'pending' }
  | { readonly outcome: 'too_soon' };

export interface OperatorChange<T> {
  readonly outcome: Exclude<OperatorOutcome, 'failed'>;
  /** Held to the action's vocabulary ({@link OPERATOR_DETAILS}), or `null`. */
  readonly detail?: string | null;
  readonly value: T;
}

/** An operator action's entry, before it is written. */
export interface OperatorEntry {
  readonly actor: OperatorActor;
  readonly action: OperatorAction;
  /** Unix seconds. */
  readonly at: number;
}

/** What a detail or an action not on the closed lists is refused with. Names the field, never the value. */
export class OperatorEntryError extends Error {
  override readonly name = 'OperatorEntryError';
}

/** What revoking a device key did (#867). */
export type RevokeOutcome = 'revoked' | 'not_found' | 'last_device';

/** What an account-change entry records (#1193, migration 0018). */
export type AccountChangeKind =
  | 'codes_replaced'
  | 'address_added'
  | 'address_cleared'
  | 'link_code_minted'
  | 'key_added'
  | 'key_revoked'
  // #3931, migration 0063: a username set or changed, by `actorKey`; the name is in no column.
  | 'username_set';

/** How a key was added (#1193). */
export type KeyAddedVia = 'link_code' | 'recovery_code' | 'email_token';

/**
 * One account-security change (#1193, ADR 0047 D-8), and the device key that
 * authorised it: the key whose sealed, signed request made it; for a key
 * added with a link code, the key that MINTED the code; for a key added by
 * `recover`, the key it added.
 */
export interface AccountChange {
  readonly id: number;
  readonly athleteId: string;
  readonly at: number;
  readonly kind: AccountChangeKind;
  readonly actorKey: string;
  /** The key added or revoked. */
  readonly subjectKey: string | null;
  readonly via: KeyAddedVia | null;
  /** The address added or cleared. */
  readonly address: string | null;
}

/** How far one device has acknowledged the log (#1193). */
export interface AccountChangeMark {
  readonly athleteId: string;
  readonly deviceKey: string;
  /** The highest entry id this device has acknowledged. */
  readonly acknowledgedThrough: number;
  readonly acknowledgedAt: number;
}

/** A key added with a link code or by `recover`, logged with the key it adds (#1193). */
export interface KeyAddition {
  readonly via: KeyAddedVia;
  /** The key that authorised it: the code's minter, or for `recover` the key added. */
  readonly actorKey: string;
}

/** How many times a display name may change, and over how long (#774, #867). */
export interface RenameLimit {
  readonly count: number;
  readonly windowSeconds: number;
}

/** What a rename did (#867). */
export type RenameOutcome = 'renamed' | 'not_found' | 'rate_limited';

/** What storing an activity record did: a retried sync of the same file is `duplicate`. */
export type PutOutcome = 'stored' | 'duplicate';

/** Every kind a sync item may be, in the order the manifest documents them (#776). */
export const SYNC_KINDS: readonly SyncKind[] = [
  'activity',
  'write-up',
  'ride-summary',
  'side-camera-report',
  'goal',
  'note',
  'document',
  'masking',
  'workout',
  'workout-goal',
  'replan-record',
];

/** One thing an athlete synced, or its tombstone (#776). */
export interface SyncItem {
  /** Only ever grows: a changed item is a new `seq`. */
  readonly seq: number;
  readonly athleteId: string;
  readonly kind: SyncKind;
  /** The item's key: an activity's content SHA-256, or the device's own id for the rest. */
  readonly key: string;
  /** SHA-256 of the body, or of the signed record for an activity. `null` for a tombstone. */
  readonly digest: string | null;
  /** The item's bytes exactly as they were sent. `null` for an activity and a tombstone. */
  readonly body: Uint8Array | null;
  /** Unix seconds; `(receivedAt, seq)` is the manifest's order. */
  readonly receivedAt: number;
  /** When the item was deleted, for a tombstone. */
  readonly deletedAt: number | null;
}

/** A manifest row: the item, and a live activity's signed record beside it. */
export interface ManifestRow extends SyncItem {
  readonly signedRecord: Uint8Array | null;
  /**
   * A live activity's "may be raced" consent (#793), or `null` for anything
   * else — so a device can tell the instance's copy of the consent from its
   * own without a request per ride.
   */
  readonly mayBeRaced: boolean | null;
  /**
   * The route a live, consented activity is offered to be raced on (#331),
   * or `null` — so the device that signed it can tell whether its offer is
   * the instance's without a request per ride.
   */
  readonly raceRouteSha256: string | null;
}

/** A position in the manifest's order. */
export interface ManifestPosition {
  readonly receivedAt: number;
  readonly seq: number;
}

/** What {@link SqlStore.ingestActivity} is handed: a record already verified by the caller. */
export interface ActivityIngestion {
  readonly athleteId: string;
  readonly contentSha256: string;
  readonly signedRecord: Uint8Array;
  /** SHA-256 of `signedRecord`, lowercase hex: the manifest's digest for it. */
  readonly recordSha256: string;
  /** Unix seconds. The stored `receivedAt` is never earlier than any before it. */
  readonly now: number;
  /**
   * The byte length of the original file (#4318, migration 0067), counted
   * against the athlete's storage. Absent: stored as not measured.
   */
  readonly fileBytes?: number;
  /**
   * #4318: the operator's limits on the athlete, checked in the transaction
   * that writes, so two uploads at once cannot each see room for one more. A
   * file the athlete already holds is a duplicate, and no limit refuses it.
   */
  readonly limits?: IngestionLimits;
}

/** The operator's limits an ingestion is held to (#4318, `rider-limits.ts`). */
export interface IngestionLimits {
  /** The most the athlete's synced bytes may be, this ride's file and record included. */
  readonly storageBytes?: number;
  /** At most `limit` rides held that arrived at or after `sinceSeconds`, this one included. */
  readonly rides?: { readonly limit: number; readonly sinceSeconds: number };
}

/** What ingesting did, and the record the athlete now holds for that file — the first one's on a duplicate. */
export interface Ingested {
  readonly outcome: PutOutcome;
  readonly record: ActivityRecord;
}

/** An ingestion a limit refused (#4318): NOTHING was written. */
export interface IngestRefused {
  readonly outcome: 'storage-limit' | 'ride-limit';
}

/** What one athlete's synced rides and items hold (#4318). */
export interface RiderStorage {
  /** Bytes: every held ride's file and signed record, and every live item's body. */
  readonly bytes: number;
  /**
   * The content keys of the athlete's rides whose file size is not recorded
   * (ingested before migration 0067): their files are not in {@link bytes}.
   */
  readonly unmeasured: readonly string[];
}

/** A non-activity item, as a device puts it (#776). */
export interface SyncItemWrite {
  readonly athleteId: string;
  readonly kind: Exclude<SyncKind, 'activity'>;
  readonly key: string;
  readonly body: Uint8Array;
  readonly digest: string;
  /** Unix seconds. */
  readonly now: number;
  /**
   * #4318: the most the athlete's synced bytes may be after this write,
   * checked in its transaction. A write that does not grow them (the same
   * size, or smaller) is never refused. Absent: no limit.
   */
  readonly storageBytes?: number;
}

/** One of an athlete's activities, with its place in the list (#38). */
export interface ListedActivity {
  readonly seq: number;
  readonly record: ActivityRecord;
}

/**
 * How indexing one synced item went (#835). `failed` (#918) is an item the
 * model refused or answered wrongly for: marked so the sweep goes past it,
 * and tried again once {@link SqlStore.listPendingHistorySources}'s
 * `retryFailedBefore` has passed the time it was marked.
 */
export type HistoryOutcome = 'indexed' | 'empty' | 'too-long' | 'picture' | 'failed';

/** A live synced item the history index has not cut for the configured model yet (#835). */
export interface PendingHistorySource {
  readonly athleteId: string;
  readonly kind: SyncKind;
  readonly key: string;
  readonly digest: string;
  readonly body: Uint8Array;
}

/** One passage to keep, with its vector (unit length, #835). */
export interface HistoryPassageWrite {
  readonly ordinal: number;
  readonly text: string;
  readonly vector: Float32Array;
}

/** A synced item's passages, replacing whatever the index held for it (#835). */
export interface HistoryIndexWrite {
  readonly athleteId: string;
  readonly kind: SyncKind;
  readonly key: string;
  /** The digest of the body the passages were cut from: stale when the item has moved since. */
  readonly digest: string;
  readonly model: string;
  readonly convention: string;
  /** Every vector's length. */
  readonly dimension: number;
  readonly outcome: HistoryOutcome;
  readonly passages: readonly HistoryPassageWrite[];
  /** Unix seconds. */
  readonly now: number;
}

/** One passage of an athlete's history index, as retrieval ranks it (#835). */
export interface StoredHistoryPassage {
  readonly kind: SyncKind;
  readonly key: string;
  readonly ordinal: number;
  readonly text: string;
  readonly vector: Float32Array;
}

/** Which model built an athlete's index, and how much of it — the export's manifest line (#835). */
export interface HistoryIndexSummary {
  readonly model: string;
  readonly dimension: number;
  readonly passages: number;
}

/** The storage port. */
/** An analysis job's status (#1095). `queued` and `running` have not ended. */
export type AnalysisJobStatus = AnalysisJobTable['status'];

/** What an analysis job's stream carries (#1095). */
export type AnalysisEventKind = AnalysisEventTable['kind'];

/** An analysis job, as the store gives it back (#1095). */
export interface AnalysisJob {
  readonly id: string;
  readonly athleteId: string;
  readonly status: AnalysisJobStatus;
  readonly source: AnalysisJobTable['source'];
  readonly templateVersion: string;
  readonly inputJson: string;
  /** The synced ride it writes up, by its own id; `null` when the device named none (#1229). */
  readonly rideId: string | null;
  readonly candidate: string | null;
  readonly failure: string | null;
  /** Unix milliseconds. */
  readonly createdAt: number;
  readonly endedAt: number | null;
}

/** The write-up a finished job kept (ADR 0046 D-12). */
export interface AnalysisResult {
  readonly jobId: string;
  readonly athleteId: string;
  readonly source: AnalysisJobTable['source'];
  readonly templateVersion: string;
  readonly endedAt: number;
  readonly writeUp: string;
}

/** A job a device has just asked for: queued, with nothing ended. */
export type NewAnalysisJob = Pick<
  AnalysisJob,
  'id' | 'athleteId' | 'source' | 'templateVersion' | 'inputJson' | 'createdAt'
> & {
  /** #1229: the synced ride it writes up; absent or `null` when the device named none. */
  readonly rideId?: string | null;
};

/** One event of a job's stream. */
export interface AnalysisEvent {
  readonly jobId: string;
  readonly athleteId: string;
  readonly seq: number;
  readonly kind: AnalysisEventKind;
  readonly data: string;
  readonly at: number;
}

/** One request a hosted analysis sent (#1741): `analysis/sent-log.ts` §`SentRequest` as JSON. */
export interface AnalysisSent {
  readonly jobId: string;
  readonly athleteId: string;
  readonly seq: number;
  readonly body: string;
  readonly at: number;
}

/** How a job ended: its status, and the `result` event that says so. */
export interface AnalysisJobEnding {
  readonly status: Exclude<AnalysisJobStatus, 'queued' | 'running'>;
  readonly failure: string | null;
  /** The screened write-up of a `succeeded` job; `null` otherwise. */
  readonly candidate: string | null;
  /** The `result` event's JSON. */
  readonly data: string;
  readonly at: number;
}

export interface SqlStore {
  putAthlete(athlete: Athlete): Promise<void>;
  getAthlete(athleteId: string): Promise<AthleteRecord | undefined>;

  /**
   * Hold a key for an athlete. With `addition` — a key added with a link code
   * or by `recover` — the account-change log gains its `key_added` entry in
   * the same transaction (#1193).
   */
  putDeviceKey(key: DeviceKeyWrite, addition?: KeyAddition): Promise<void>;
  listDeviceKeys(athleteId: string): Promise<readonly DeviceKey[]>;
  /** Authentication: the key is what names the athlete, so this is not athlete-scoped. */
  findDeviceKey(publicKey: string): Promise<DeviceKey | undefined>;
  /** Record that one of this athlete's keys signed in, or signed a sealed request (#1191). */
  touchDeviceKey(athleteId: string, publicKey: string, at: number): Promise<void>;
  /**
   * Record a sealed request's `enc` (#1191, ADR 0047 D-9): `recorded` the
   * first time it is seen, `replayed` every time after, for as long as it is
   * kept. The check and the record are ONE statement — an insert that does
   * nothing on the primary key — so two identical requests at once cannot
   * both be `recorded`. Rows seen before `forgetBefore` are deleted first.
   */
  recordSealedRequest(
    encSha256: string,
    at: number,
    forgetBefore: number,
  ): Promise<'recorded' | 'replayed'>;
  /**
   * ADR 0109 D-5's tripwire (#3913): remember that `deviceKey` sealed a `v: 2`
   * request at `at`. Idempotent: the first time is kept.
   *
   * Pruned as it records (#3935) when `prune` is true, the default: every
   * row first recorded before `forgetUnheldBefore` whose key is no live key of
   * any athlete — revoked, or never registered — is deleted first, in the same
   * transaction, by migration 0058's index on `first_at`. The caller asks for
   * that at most once a minute (`sealed.ts`, #3950). Without it, a key already
   * recorded writes nothing — one read by the primary key, and no write lock —
   * unless its row is already older than `forgetUnheldBefore`: then its
   * `first_at` becomes `at`, so the next prune does not forget a key that has
   * just sealed `v: 2` again (#3953). `eraseAthlete` deletes an erased
   * athlete's rows itself.
   */
  recordHybridDevice(
    deviceKey: string,
    at: number,
    forgetUnheldBefore: number,
    prune?: boolean,
  ): Promise<void>;
  /** Whether `deviceKey` has ever sealed a `v: 2` request to this instance. */
  sealedHybridBefore(deviceKey: string): Promise<boolean>;
  /**
   * Revoke one of this athlete's keys, and every session and unspent link
   * code it holds. `not_found` when the athlete holds no such key.
   *
   * Since #1193 (ADR 0047 D-8) it undoes what that key did and nothing else,
   * in the one transaction: its sessions ended, the link codes it MINTED
   * voided, its pending recovery-address confirmation cancelled, and a
   * `key_revoked` entry naming `actorKey` logged. ⚠️ It **never replaces the
   * recovery codes**, whoever asks: a thief's live key revoking the rider's
   * would otherwise take the rider's way back with it (review H1).
   *
   * Since #1194 it also clears every address that key bound which is still
   * HELD (confirmed after `heldSince`), under the removal rule: every token
   * mailed to it voided, and every pending confirmation of it. An established
   * address is left alone, whoever asks.
   *
   * ⚠️ **The last-key rule is checked HERE, in the transaction that writes
   * (#867)**: the athlete's LAST live key is revoked only when
   * `recoveryCodeSha256` is one of their unspent recovery codes — checked,
   * not spent — and is otherwise `last_device`. The identity used to count
   * the live keys in one store call and revoke in another, so two sessions
   * revoking the last two keys at once could each see two and leave none.
   */
  revokeDeviceKey(
    athleteId: string,
    publicKey: string,
    at: number,
    recoveryCodeSha256: string | null,
    actorKey: string,
    heldSince: number,
  ): Promise<RevokeOutcome>;
  /** A new athlete with their first key and recovery codes, in one transaction (#772). */
  registerAthlete(registration: Registration): Promise<void>;

  /** The athlete's username and health-data consent (#3509): for the athlete alone. */
  accountDetails(athleteId: string): Promise<AccountDetails>;
  /**
   * Record that the athlete agreed to the health-data consent's wording
   * `version` at `at` (#3982), in one transaction. An athlete with no consent
   * gets this one. One with a consent gets it only when `supersedes` says the
   * stored version (`null` for a consent given before migration 0059) is
   * older than `version`: the stored consent then moves to
   * `earlier_health_data_consent`, so the evidence of it is kept. Otherwise
   * nothing changes, and the first time stays. `not_found` for no athlete.
   */
  agreeToHealthData(
    athleteId: string,
    version: string,
    at: number,
    supersedes: (stored: string | null) => boolean,
  ): Promise<'recorded' | 'kept' | 'not_found'>;
  /** The athlete's consents a later one superseded, oldest first (#3982): for the athlete alone. */
  listEarlierHealthDataConsents(athleteId: string): Promise<readonly EarlierHealthDataConsent[]>;
  /**
   * The athlete holding a case-folded username, or `undefined` (#3509). A
   * sign-in lookup: its caller answers the same either way (ADR 0105 D-2.2).
   */
  findAthleteByUsername(username: string): Promise<string | undefined>;
  /**
   * Set or change an athlete's username (#3509), in one transaction that
   * checks it is free: `taken` when another athlete holds it, and nothing
   * written; `not_found` when the athlete is gone. A name set or changed logs
   * `username_set` by `actorKey` in the same transaction (#3931); setting the
   * name the athlete already has changes nothing, logs nothing and answers
   * `unchanged`, so the caller mails no notice of it (#4149).
   */
  setUsername(
    athleteId: string,
    username: string,
    at: number,
    actorKey: string,
  ): Promise<SetUsernameOutcome>;
  /** Keep a mailed billing token's SHA-256 (#3509). */
  putBillingToken(token: BillingTokenWrite): Promise<void>;
  /**
   * Spend a billing token and open the billing session it buys, together
   * (#3509, ADR 0105 D-2.3): single use, and only before it expires. Reads
   * `billing_token` alone, so no recovery, confirmation or link code is one.
   * Its address is re-checked as it is spent, as every mailed token's is (ADR
   * 0047 D-8): no longer bound to the athlete, or bound after `heldSince`, it
   * is `unbound`, and spent all the same.
   */
  redeemBillingToken(
    tokenSha256: string,
    at: number,
    heldSince: number,
    session: Omit<BillingSession, 'athleteId'>,
  ): Promise<Take<{ athleteId: string }> | { readonly outcome: 'unbound' }>;
  /**
   * A billing session by its SHA-256 (#3509), or `undefined`. Read by billing
   * alone (#3517). Answered only while it is good, all checked here so no
   * caller can forget one (#3918): not expired at `at`, its athlete not
   * suspended and registered `active` or `pending` as a sign-in's must be
   * (#3942), and the address its token was mailed to still bound to that
   * athlete and established at `heldSince` (ADR 0047 D-8). A session from
   * before migration 0057 names no address, and is never answered.
   */
  findBillingSession(
    tokenSha256: string,
    at: number,
    heldSince: number,
  ): Promise<BillingSession | undefined>;

  /**
   * Hold the instance's ONE hosted model key (#1097), sealed, for `athleteId`
   * — the operator's athlete (ADR 0046 Q9), which the caller looks up. In ONE
   * statement that writes only if that athlete exists, so it is `no-athlete`
   * and writes nothing otherwise. Replaces a key already held, scrubbing the
   * old ciphertext ({@link SqlStore.clearHostedModelKey}). In the same
   * transaction (#3512), a key at a new origin — set for the first time, or
   * moved — withdraws every consent naming that origin of every rider with
   * no key of their own but `athleteId`, with their masking lists: none was
   * recorded while this key was on offer there. A key set again for ANOTHER
   * athlete at the same origin (#3991) withdraws the former holder's consent
   * to it, with their list, unless they hold a key of their own: theirs was
   * given to their own key, and they now read the shared key.
   */
  putHostedModelKey(athleteId: string, key: SealedHostedModelKey): Promise<HostedKeyPut>;
  /** The held key, sealed, or `undefined`. The instance's one, so no athlete is asked for. */
  getHostedModelKey(): Promise<HeldHostedModelKey | undefined>;
  /**
   * The operator's analysis settings (#2609), or `undefined` when no row is
   * written. Read for every job, so a change applies to the next one.
   */
  getAnalysisSetting(): Promise<AnalysisSettingRecord | undefined>;
  /**
   * Write the one row whole. Only `analysis/settings.ts` calls it, inside
   * {@link recordOperatorAction}, after checking every field.
   */
  putAnalysisSetting(record: AnalysisSettingRecord): Promise<void>;
  /** Remove the row, so every field falls back: `true` if there was one. */
  clearAnalysisSetting(): Promise<boolean>;
  /**
   * Clear the held key: `true` if there was one. With `secure_delete` on, and
   * the write-ahead log checkpointed and truncated after, so the ciphertext
   * is not left in a free page or the log (`docs/operating-an-instance.md`
   * §"A hosted model key" says what can still remain). In the same
   * transaction (#3512), every consent naming the cleared key's origin of
   * every rider with no key of their own is withdrawn, and their masking
   * lists tombstoned at `at`, Unix seconds.
   */
  clearHostedModelKey(at: number): Promise<boolean>;

  /**
   * Hold `athleteId`'s OWN hosted model key (#1199: bring-your-own), sealed.
   * One statement that writes only if the athlete exists, replacing any key
   * they held, scrubbed. ⚠️ **A key at another ORIGIN than their recorded
   * consent names withdraws that consent**, and tombstones their masking list
   * at `key.setAt` (#4213), in the same transaction (Q10: a changed endpoint
   * is not consented to); a key rotated at the same origin keeps it, as a
   * consent to the rider's own key. ⚠️ **A consent given to the shared key**
   * (`shared`, #3991) is withdrawn whatever its origin, and the masking list
   * tombstoned at `key.setAt`, in the same transaction (#4032): its words
   * were the shared key's, not the rider's own key's.
   */
  putAthleteHostedKey(athleteId: string, key: SealedHostedModelKey): Promise<HostedKeyPut>;
  /** `athleteId`'s own key, sealed, or `undefined`. Never another athlete's. */
  getAthleteHostedKey(athleteId: string): Promise<HeldHostedModelKey | undefined>;
  /**
   * Clear `athleteId`'s own key, scrubbed: `true` if there was one. In the
   * same transaction, with `removal.at` in Unix seconds:
   *
   * - **Nothing left to use** (#4301): the athlete holds no key of their own
   *   now, and the operator's one key is neither held for them nor, with
   *   `removal.shareMode` off, offered to them. Their masking list is
   *   tombstoned (#1251, the owner's ruling of 2026-10-26); their consent is
   *   kept, as a key stored again at its origin keeps it.
   * - **Share mode** (#3512, `removal.shareMode`): when a key WAS removed and
   *   the operator's key is held for another athlete, the rider now falls back
   *   to that shared key, so their consent, given to their own key, is
   *   withdrawn and their masking list tombstoned.
   *
   * The operator's key held for the athlete themselves keeps both.
   */
  clearAthleteHostedKey(
    athleteId: string,
    removal: { readonly at: number; readonly shareMode: boolean },
  ): Promise<boolean>;
  /**
   * Record `athleteId`'s hosted consent naming `origin` (#1199, ADR 0046
   * Q10), and whether it was given to the shared key (#3991), replacing any
   * they had: `no-athlete` and nothing written for an athlete who is not here.
   * Whether it was is decided in the write's own transaction (#4106): true
   * only with `shareMode` on, where the athlete holds no key of their own and
   * the operator's one key is held for ANOTHER athlete at `consent.origin`
   * (read as {@link hostedKeyOriginOf} reads it, #4250), so no key written
   * between a check and the write can make a consent the shared key's that
   * the rider did not give to it. `shareMode` is required (#4250): no caller
   * can leave it to a default.
   *
   * With `kind` (#4250), the key the app showed the rider: `own` needs a key
   * the rider reads as their own (theirs, or the operator's key held for
   * them), `shared` the operator's key offered to them in Share mode at
   * `consent.origin`. Without a key of that kind to read, the answer is
   * `key-changed` and nothing is written. Absent, as an app older than #4250
   * sends it, the consent is recorded as decided.
   */
  putHostedConsent(
    consent: Omit<HostedConsent, 'shared'>,
    shareMode: boolean,
    kind?: HostedConsentKind,
  ): Promise<HostedConsentPut>;
  /**
   * At a start in Share mode (#3991, the Fable review of #3979): every consent
   * naming the origin of the operator's one key, of every rider with no key of
   * their own but the key's holder, that was NOT given to the shared key is
   * withdrawn, and their masking lists tombstoned at `at`, Unix seconds. Such
   * a consent was recorded while Share mode was off, under the own-key words,
   * so Share mode switched on over a key already set carries none of them
   * over. Instance-wide by design; nothing when no key is held. How many.
   */
  withdrawUnsharedConsents(at: number): Promise<number>;
  /** `athleteId`'s recorded hosted consent, or `undefined`. */
  getHostedConsent(athleteId: string): Promise<HostedConsent | undefined>;
  /**
   * Withdraw `athleteId`'s hosted consent: `true` if there was one.
   *
   * The athlete's masking list is tombstoned at `masking.at`, Unix seconds,
   * SCRUBBED as {@link deleteSyncItem} is, in the withdrawal's own
   * transaction (#4277), so no consent and list the rider sends between the
   * two can lose the list while the consent stands. Required (#4301): no
   * consent is withdrawn and its list left.
   */
  clearHostedConsent(athleteId: string, masking: { readonly at: number }): Promise<boolean>;
  /**
   * Withdraw the consent a status read found the shared key refuses (#4156),
   * and tombstone `athleteId`'s masking list at `at`, Unix seconds, in ONE
   * transaction (#4213), and only while every row the read decided on is
   * still as it read it: the athlete holds no key of their own, the
   * operator's one key is still held for `read.operator.athleteId` at
   * `read.operator.url`, and the consent row is still `read.consent` (its
   * origin, when, and whether it was the shared key's). A key or a consent
   * written since is kept, with the list: the next read decides again.
   * `true` when withdrawn.
   */
  withdrawRefusedConsent(
    athleteId: string,
    read: {
      readonly consent: Pick<HostedConsent, 'origin' | 'recordedAt' | 'shared'>;
      readonly operator: Pick<HeldHostedModelKey, 'athleteId' | 'url'>;
    },
    at: number,
  ): Promise<boolean>;
  /**
   * Record `athleteId`'s consent to model-chosen bot tactics naming
   * `modelAddress` (#2709, ADR 0071 D-5.2), replacing any they had:
   * `no-athlete` and nothing written for an athlete who is not here.
   */
  putTacticsConsent(consent: TacticsConsent): Promise<HostedKeyPut>;
  /** `athleteId`'s recorded consent to model-chosen bot tactics, or `undefined`. */
  getTacticsConsent(athleteId: string): Promise<TacticsConsent | undefined>;
  /** Withdraw `athleteId`'s consent to model-chosen bot tactics: `true` if there was one. */
  clearTacticsConsent(athleteId: string): Promise<boolean>;

  /**
   * The instance's own keys (#1189, ADR 0047 D-5), wrapped: every row, the
   * identity key and every encryption key still held. Instance-wide, so no
   * athlete is asked for.
   */
  listInstanceKeys(): Promise<readonly InstanceKeyRow[]>;
  /** Everything the identity key has signed that is still kept. */
  listInstanceKeyStatements(): Promise<readonly InstanceKeyStatementRow[]>;
  /** Hold a new key. Refused if its id is held already. */
  putInstanceKey(key: InstanceKeyRow): Promise<void>;
  /**
   * Hold a new ENCRYPTION key and, in the same transaction, mark every
   * encryption key without a successor as superseded at `key.createdAt`.
   *
   * With `hybrid` (#3935, ADR 0109 D-4): the hybrid key made with it, at its
   * serial, held — and the current hybrid key superseded — in that SAME
   * transaction, so a crash cannot leave the classical key rotated and the
   * hybrid key not, which nothing would repair.
   */
  addEncryptionKey(key: InstanceKeyRow, hybrid?: InstanceKeyRow): Promise<void>;
  /** Keep a signed statement, and drop every key statement whose `notAfter` is at or before `expiredBy`. */
  putInstanceKeyStatement(statement: InstanceKeyStatementRow, expiredBy: number): Promise<void>;
  /**
   * Delete keys and what was signed for them, SCRUBBED: with `secure_delete`
   * on and the log truncated after, so a backup taken afterwards holds none of
   * their wrapped private halves.
   */
  deleteInstanceKeys(keyIds: readonly string[]): Promise<void>;
  /**
   * Replace the identity key, scrubbed, in one transaction: the old identity
   * key and every statement it signed gone, the new one held, and its
   * endorsement kept when there is one.
   */
  replaceIdentityKey(key: InstanceKeyRow, endorsement?: InstanceKeyStatementRow): Promise<void>;
  /** Every key and statement gone, scrubbed (`operator instance-key reset`). */
  clearInstanceKeys(): Promise<void>;
  /**
   * Hold a new IDENTITY key unless one is held already (#1203): `true` when
   * this one was kept, `false` when another pass got there first — one
   * atomic insert, so two processes racing their first pass keep one.
   */
  claimIdentityKey(key: InstanceKeyRow): Promise<boolean>;
  /**
   * Take the lease on changing the instance's keys for `holder` until
   * `expiresAt` (#1203, migration 0016): `true` when it is now `holder`'s,
   * `false` when someone else holds it and it has not lapsed at `now`. One
   * atomic statement, so two processes cannot both take it.
   */
  takeInstanceKeyLease(holder: string, now: number, expiresAt: number): Promise<boolean>;
  /**
   * Extend `holder`'s lease to `expiresAt` (#1207): `true` while the lease is
   * still `holder`'s — lapsed or not, so long as nobody took it — and `false`
   * once another holder has. A pass calls it before each write, which is what
   * FENCES it: a pass that outlived its lease and lost it writes nothing more.
   */
  renewInstanceKeyLease(holder: string, expiresAt: number): Promise<boolean>;
  /** Give the lease back, if `holder` still holds it. */
  releaseInstanceKeyLease(holder: string): Promise<void>;

  putChallenge(challenge: Challenge): Promise<void>;
  /** Spend a nonce: `taken` once, `used` after, `expired` from `expiresAt` on. */
  takeChallenge(nonce: string, now: number): Promise<Take<{ readonly publicKey: string }>>;
  /** Delete every challenge that expired before `before`. Answers how many. */
  pruneChallenges(before: number): Promise<number>;

  listRecoveryCodes(athleteId: string): Promise<readonly RecoveryCode[]>;
  /**
   * Whether `codeSha256` is one of THIS athlete's unspent recovery codes —
   * checked, not spent (#898's step-up for deleting an account, as
   * {@link SqlStore.revokeDeviceKey} checks one for the last key).
   */
  hasRecoveryCode(athleteId: string, codeSha256: string): Promise<boolean>;
  /** Spend a recovery code, whoever's it is: the code is what names the athlete. */
  takeRecoveryCode(codeSha256: string, now: number): Promise<Take<{ readonly athleteId: string }>>;
  /**
   * The recovery code whose SHA-256 is `codeSha256`, spent or not, whoever's it
   * is — read, never spent: the code is what names the athlete. Only the
   * operator's `account-erase` reads it (#1802), to find the account an
   * emailed request proves is the sender's.
   */
  findRecoveryCode(codeSha256: string): Promise<RecoveryCode | undefined>;

  /** Mint a link code, and log `link_code_minted` by its minter at `at`, together (#1193). */
  putLinkCode(code: Omit<LinkCode, 'usedAt'>, at: number): Promise<void>;
  listLinkCodes(athleteId: string): Promise<readonly LinkCode[]>;
  /** Spend a link code: the code is what names the athlete, and its minter the key that allowed it. */
  takeLinkCode(
    codeSha256: string,
    now: number,
  ): Promise<Take<{ readonly athleteId: string; readonly mintedByKey: string }>>;

  /**
   * Change a display name, keeping the old one in the audit trail.
   * `not_found` for no such athlete; `rate_limited` when the athlete already
   * changed it `limit.count` times in the `limit.windowSeconds` before `at`.
   * ⚠️ Counted and written in ONE transaction (#867), so two renames at once
   * cannot each see the window under its limit.
   */
  renameAthlete(
    athleteId: string,
    name: string,
    at: number,
    limit: RenameLimit,
  ): Promise<RenameOutcome>;
  listDisplayNameChanges(athleteId: string): Promise<readonly DisplayNameChange[]>;

  /** This athlete's recovery addresses, held and established, the first bound first (#1194). */
  listRecoveryEmails(athleteId: string): Promise<readonly RecoveryEmail[]>;
  /**
   * An address given for recovery, waiting to be confirmed (#865). Binds
   * nothing. ⚠️ **Replaces the earlier unconfirmed confirmation THE SAME KEY
   * gave**, in the same transaction (#883, and per key since #1194, ADR 0047
   * D-8 item 3), so one key giving an address never cancels another key's,
   * and the table cannot grow with every address a key gives; a link already
   * followed stays, as the record that its token is spent.
   */
  putEmailConfirmation(
    confirmation: Omit<EmailConfirmation, 'usedAt' | 'supersededAt'>,
  ): Promise<void>;
  listEmailConfirmations(athleteId: string): Promise<readonly EmailConfirmation[]>;
  /**
   * `/confirm` (#865; #1194, ADR 0047 D-8 item 9), in ONE transaction and in
   * this order, stopping at the first that answers: take one of THIS athlete's
   * confirmations (another athlete's is `unknown`; one another key's bound
   * first is `superseded`); `held` when another athlete holds the address;
   * the no-op `taken` (`added: false`) when the address is already this
   * athlete's; `limit` when they hold `addressLimit` addresses; otherwise the
   * address is ADDED, held from `now`, beside whatever is bound — never
   * replacing one — with the key that GAVE it as its binder, `address_added`
   * logged by that key, and every other pending confirmation of the address
   * spent as superseded.
   *
   * ⚠️ The add is an insert that does NOTHING on conflict, and only a row it
   * actually inserted is held, logged and supersedes: an upsert would re-hold
   * the rider's own established address under whichever key gave it.
   */
  confirmRecoveryEmail(
    athleteId: string,
    tokenSha256: string,
    now: number,
    confirmingKey: string,
    addressLimit: number,
  ): Promise<ConfirmOutcome>;
  /**
   * `/clear` (#1194): remove one of this athlete's addresses, by `actorKey`.
   * A HELD address (confirmed after `heldSince`) is removed only when
   * `actorKey` bound it; an ESTABLISHED one only with `proof` — an unspent
   * recovery code (checked, not spent) or a token mailed to THAT address
   * (spent). Under the removal rule, in the same transaction: every
   * unredeemed token mailed to it voided, every pending confirmation of it
   * voided, `address_cleared` logged.
   */
  clearRecoveryEmail(clearing: {
    readonly athleteId: string;
    readonly address: string;
    readonly at: number;
    readonly actorKey: string;
    readonly heldSince: number;
    readonly proof: RecoveryStepUp | null;
  }): Promise<ClearOutcome>;
  /**
   * The full reset (#1194): with a step-up — an unspent code of this
   * athlete's, or an unspent token mailed to one of their ESTABLISHED
   * addresses — replace every recovery code with `newCodeSha256s`, clear
   * every address, void every pending confirmation, mailed token and link
   * code, and log `codes_replaced` (and each `address_cleared`) by
   * `actorKey`, in one transaction.
   */
  resetRecovery(reset: {
    readonly athleteId: string;
    readonly at: number;
    readonly actorKey: string;
    readonly heldSince: number;
    readonly proof: RecoveryStepUp;
    readonly newCodeSha256s: readonly string[];
  }): Promise<ResetOutcome>;
  /**
   * `recover` (#773; #1194): spend the code or the mailed token that names the
   * athlete, add `publicKey`, and apply the chosen options, in ONE
   * transaction. A token is re-checked: its address must still be bound to
   * its athlete and past its hold, or it is spent and `unbound`. A key held
   * already is `key_in_use`, and nothing is spent.
   */
  recoverAccount(recovery: Recovery): Promise<RecoveryOutcome>;

  /**
   * The athlete's account-change log, oldest first (#1193, ADR 0047 D-8). Only
   * the store's writes add to it, each in the transaction of its change.
   */
  listAccountChanges(athleteId: string): Promise<readonly AccountChange[]>;
  /** Every device's mark in that log, for the account export. */
  listAccountChangeMarks(athleteId: string): Promise<readonly AccountChangeMark[]>;
  /**
   * Move ONE device's mark to `through` (#1193): clamped to the athlete's
   * newest entry, and never backwards. Keyed by athlete AND key, so it moves
   * no other device's mark and no other athlete's. Answers the mark after.
   */
  acknowledgeAccountChanges(
    athleteId: string,
    deviceKey: string,
    through: number,
    at: number,
  ): Promise<number>;
  /** Email recovery: the address is what names the athlete. */
  findRecoveryEmail(address: string): Promise<RecoveryEmail | undefined>;
  putEmailRecoveryToken(token: Omit<EmailRecoveryToken, 'usedAt'>): Promise<void>;
  listEmailRecoveryTokens(athleteId: string): Promise<readonly EmailRecoveryToken[]>;
  /**
   * Spend an email recovery token: the token is what names the athlete. Since
   * #1194 it is RE-CHECKED in the same transaction: its address must still be
   * bound to its athlete and confirmed at or before `heldSince`, or the token
   * is spent and `unbound`. No production route calls this: recovery spends
   * through `recoverAccount`, and a new route must too, not use this spender.
   */
  takeEmailRecoveryToken(
    tokenSha256: string,
    now: number,
    heldSince: number,
  ): Promise<
    Take<{ readonly athleteId: string; readonly address: string }> | { readonly outcome: 'unbound' }
  >;

  putSession(session: Session): Promise<void>;
  /** Authentication: the token names the athlete, so this is not athlete-scoped. */
  findSession(tokenSha256: string): Promise<Session | undefined>;
  /** Which of these sessions are held and not revoked, expired ones among them. Authentication, as {@link findSession}. */
  unrevokedSessions(tokenSha256s: readonly string[]): Promise<ReadonlySet<string>>;
  listSessions(athleteId: string): Promise<readonly Session[]>;
  /** Revoke one of this athlete's sessions. `false` when the athlete holds no such session. */
  revokeSession(athleteId: string, tokenSha256: string, at: number): Promise<boolean>;

  putActivityRecord(record: ActivityRecord): Promise<PutOutcome>;
  /**
   * #37: file a verified signed record and index it in the manifest, in one
   * transaction. The same file from the same athlete is `duplicate` however
   * many requests race — the primary key decides, not a read before the write.
   */
  ingestActivity(ingestion: ActivityIngestion): Promise<Ingested | IngestRefused>;
  /**
   * #4318: what the athlete's synced rides and items hold, counted against
   * the operator's storage limit — the athlete's rows alone.
   */
  riderStorage(athleteId: string): Promise<RiderStorage>;
  /**
   * #4318: record the size of the file of a ride the athlete holds, measured
   * from the blob for a row ingested before migration 0067. Only a row with
   * no size yet is written, so a measurement racing a recorded size (a
   * re-ingest, or another request's measurement) never overwrites it. `false`
   * when the athlete holds no record of it, or its size is already recorded.
   */
  setActivityFileBytes(athleteId: string, contentSha256: string, bytes: number): Promise<boolean>;
  /**
   * Whether ANY athlete — or any but `exceptAthleteId` — holds a record of
   * this file. Not athlete-scoped, by design: a blob is shared by every
   * athlete who sent the same bytes, and this is what says whether removing
   * it would take somebody else's file. It answers a boolean, never a row.
   */
  isContentHeld(contentSha256: string, exceptAthleteId?: string): Promise<boolean>;
  /** #38: one page of this athlete's live activities, newest first, in ONE query. */
  listActivityPage(
    athleteId: string,
    beforeSeq: number | undefined,
    limit: number,
  ): Promise<readonly ListedActivity[]>;

  /**
   * #776: store an item, or answer `unchanged` when the athlete already holds
   * these exact bytes. Replacing a live item with different bytes is SCRUBBED
   * as {@link deleteSyncItem} is (#1944): a re-sent masking list drops a zone.
   */
  putSyncItem(item: SyncItemWrite): Promise<'stored' | 'unchanged' | 'storage-limit'>;
  getSyncItem(athleteId: string, kind: SyncKind, key: string): Promise<SyncItem | undefined>;
  /**
   * #1098: this athlete's LIVE items of one kind, newest first — what the
   * analysis agent's read-only tools read (`analysis/tools/`). Tombstones are
   * never returned; at most `limit` rows.
   */
  listLiveSyncItems(athleteId: string, kind: SyncKind, limit: number): Promise<readonly SyncItem[]>;
  /**
   * Replace a live item with its tombstone — an activity's record goes with
   * it. `false` when the athlete holds no such live item. SCRUBBED (#1796):
   * the old body is zeroed in its page and the log truncated, as a cleared
   * key is, because an item can hold a place — a masking list's privacy
   * zones, a ride's record, a note naming a street.
   */
  deleteSyncItem(athleteId: string, kind: SyncKind, key: string, now: number): Promise<boolean>;
  /** #776: the manifest, after `after`, in `(receivedAt, seq)` order, tombstones included. */
  listSyncManifest(
    athleteId: string,
    after: ManifestPosition | undefined,
    limit: number,
  ): Promise<readonly ManifestRow[]>;
  getActivityRecord(athleteId: string, contentSha256: string): Promise<ActivityRecord | undefined>;
  listActivityRecords(athleteId: string): Promise<readonly ActivityRecord[]>;
  /**
   * #793: set or revoke the "may be raced" consent on one of THIS athlete's
   * records (ADR 0021 D-5.1). `false`, and nothing written, when the athlete
   * holds no such record — another athlete's ride is not theirs to consent for.
   */
  setActivityMayBeRaced(
    athleteId: string,
    contentSha256: string,
    mayBeRaced: boolean,
  ): Promise<boolean>;
  /**
   * #793: other athletes' records whose riders consented to their being
   * raced, newest first — what this instance would serve as raceable (ADR
   * 0039 D-2). ⚠️ **Cross-athlete by design**, and never the requester's own
   * (their own attempts are #93's, not this). The consent is required: a
   * record whose rider revoked it is not returned on the next read. Nothing
   * serves it over HTTP: a ghost is served by route, through
   * {@link listRaceableOnRoute} (#331).
   */
  listRaceableActivities(requester: string, limit: number): Promise<readonly ActivityRecord[]>;
  /**
   * #331: set or clear the route one of THIS athlete's consented records is
   * offered to be raced on (migration 0025). `false`, and nothing written,
   * when the athlete holds no such record. A record whose consent is off
   * holds no route: setting one there writes nothing and answers `false`.
   */
  setActivityRaceRoute(
    athleteId: string,
    contentSha256: string,
    routeSha256: string | null,
  ): Promise<boolean>;
  /**
   * #331: other athletes' records offered to be raced on ONE route, newest
   * first — the cross-rider ghost candidates (ADR 0039 D-2). ⚠️
   * **Cross-athlete by design**, like {@link listRaceableActivities}, and with
   * the same two conditions — the consent, and never the requester's own —
   * plus the route. Which of them may be SEEN is the choke point's
   * (`moderation.ts` §`canSee`), asked by the caller one candidate at a time.
   */
  listRaceableOnRoute(
    requester: string,
    routeSha256: string,
    limit: number,
  ): Promise<readonly ActivityRecord[]>;

  /**
   * #835: live items of `kinds`, of any athlete, that have no index row for
   * this body under this `model` and `convention` — what the indexer does
   * next. Oldest first. An item marked `failed` (#918) is pending again when
   * it was marked at or before `retryFailedBefore` (Unix seconds), and never
   * when that is absent.
   */
  listPendingHistorySources(
    kinds: readonly SyncKind[],
    model: string,
    convention: string,
    limit: number,
    retryFailedBefore?: number,
  ): Promise<readonly PendingHistorySource[]>;
  /**
   * #835: replace the index's rows for one item, in one transaction — or
   * answer `stale`, writing nothing, when the item is no longer live with that
   * digest (it changed or was deleted while it was being embedded).
   */
  putHistoryIndex(write: HistoryIndexWrite): Promise<'stored' | 'stale'>;
  /**
   * #835: this athlete's passages of exactly this model, dimension and
   * convention (ADR 0040 D-7). A row of any other is never returned.
   */
  listHistoryPassages(
    athleteId: string,
    model: string,
    dimension: number,
    convention: string,
  ): Promise<readonly StoredHistoryPassage[]>;
  /** #835: which models this athlete's index holds passages of, and how many. */
  summariseHistoryIndex(athleteId: string): Promise<readonly HistoryIndexSummary[]>;

  /** #5129: an operator's event. It is nobody's, so no event read is athlete-scoped. */
  putEvent(event: PlannedEvent): Promise<void>;
  /** #5129: cancel an event that has not ended by `now`. Whether there was one. */
  cancelEvent(eventId: string, now: number): Promise<boolean>;
  /** #5129: one event riders may see at `now` ({@link listEvents}'s own rule), or `undefined`. */
  getEvent(eventId: string, now: number): Promise<PlannedEvent | undefined>;
  /**
   * #5129: the events riders may see at `now`, by their start: one planned
   * or moved until its length has passed, and one cancelled until its start
   * has (ADR 0128 D-4.5). One that is over is in no answer, except one that
   * could not start (#5131), which says so until its length has passed.
   */
  listEvents(now: number, limit: number): Promise<readonly ListedEvent[]>;
  /**
   * #5130, ADR 0128 D-1.4: the id of the one open room of an event whose
   * *Join* is open at `at`, made now if there is none — in one transaction,
   * under the unique key `private_room_event`. `undefined`, with nothing
   * written, for an event that is not one a rider may join now.
   */
  openEventRoom(wanted: NewEventRoom): Promise<string | undefined>;
  /** #5130: whether that event has a room that is not over. */
  hasOpenEventRoom(eventId: string): Promise<boolean>;
  /** #5130: the open rooms of events an operator cancelled, for the instance to end. */
  listOpenRoomsOfCancelledEvents(): Promise<readonly string[]>;
  /**
   * #5131: the events whose places are kept back at `now` — planned, starting
   * by `startsBy` and not yet ended — each with its open room, where it has one.
   */
  listEventsKeptBack(now: number, startsBy: number): Promise<readonly EventKeptBack[]>;
  /** #5131: the events that began by `startedBy`, have not ended at `now`, and never had a room. */
  listEventsNeverOpened(
    now: number,
    startedBy: number,
  ): Promise<readonly { readonly eventId: string; readonly endsAt: number }[]>;
  /**
   * #5131: an event {@link listEventsNeverOpened} names is over, because there
   * was no place for its room. `false`, changing nothing, for one that has had
   * a room meanwhile or is not planned any more.
   */
  endEventNeverOpened(eventId: string): Promise<boolean>;
  /** #5131: whether a moderator removed this athlete from this event, whichever of its rooms it was in. */
  isRemovedFromEvent(eventId: string, athleteId: string): Promise<boolean>;
  /** #5131: this athlete's own removals from events, for their export. */
  listEventRemovals(athleteId: string): Promise<readonly EventRemoval[]>;
  /**
   * #5131: the operator lets this athlete back into this event: its removal
   * and that of each of its rooms go. `false` when there was none.
   */
  letBackIntoEvent(eventId: string, athleteId: string): Promise<boolean>;
  /** #5131: deletes every removal from an event that has ended by `now`. How many. */
  deleteEndedEventRemovals(now: number): Promise<number>;
  /** #5131: the open room of the event `roomId` was made from, where that is another room. */
  getOpenRoomOfSameEvent(roomId: string): Promise<string | undefined>;
  putRoom(room: Room): Promise<void>;
  getRoom(roomId: string): Promise<Room | undefined>;
  /** A room's course. A room is nobody's, so this is not athlete-scoped. */
  putRoomCourse(course: RoomCourse): Promise<void>;
  getRoomCourse(roomId: string): Promise<RoomCourse | undefined>;
  /** A race left its lobby at `at` (Unix seconds). The first time is kept. */
  markRaceStarted(roomId: string, at: number): Promise<void>;
  /** #785: a race's room said it was over at `at` (Unix seconds). The first time is kept. */
  markRaceFinished(roomId: string, at: number): Promise<void>;

  /**
   * #784: a rider's room — the room, its course, its code's digest and the
   * creator's membership — in ONE transaction, or `code-taken`, writing
   * nothing, when another room already has that code's digest (a collision
   * the caller answers by drawing another).
   */
  createPrivateRoom(created: NewPrivateRoom): Promise<RoomWritten>;
  getPrivateRoom(roomId: string): Promise<PrivateRoom | undefined>;
  /** The private room whose code has this digest — open or closed — or `undefined`. */
  findPrivateRoomByCode(codeSha256: string): Promise<PrivateRoom | undefined>;
  /** #784: `athleteId` may be ticketed into `roomId`. Idempotent: the first row is kept. */
  addRoomMember(roomId: string, athleteId: string, at: number): Promise<void>;
  /** Whether `athleteId` may be ticketed into `roomId`: its creator, or joined by its code. */
  isRoomMember(roomId: string, athleteId: string): Promise<boolean>;
  /**
   * The athlete who made `roomId` (#784), or `undefined` — a room with no
   * creator row: an operator's (`room open`), or one whose creator erased
   * their account. Read so the room can hold its start to its creator (the
   * owner's ruling of 2026-09-30, `room/room-plan.ts` §`RaceStarter`).
   */
  getRoomCreator(roomId: string): Promise<string | undefined>;
  /** #784: the room is over. `true` the first time, `false` when it already was. */
  closePrivateRoom(roomId: string, at: number): Promise<boolean>;
  /** #784: how many rooms this athlete made that are not over — a count of their own, never a row. */
  countOpenPrivateRoomsMadeBy(athleteId: string): Promise<number>;
  /** #784: the ids of the rooms this athlete made that are not over — for their erasure. */
  listOpenPrivateRoomsMadeBy(athleteId: string): Promise<readonly string[]>;
  /**
   * #784: every private room that is not over, for the sweep that ends the
   * ones nobody is riding. Bounded by the cap on rooms per athlete
   * (`rooms/rooms.ts` §`MAXIMUM_OPEN_ROOMS_PER_ATHLETE`).
   */
  listOpenPrivateRooms(): Promise<readonly OpenPrivateRoom[]>;
  /**
   * How many private rooms other than `exceptRoomId` that are not over ride a
   * route by this digest — its blob is shared by all of them (#784). A room
   * that names a built-in course is not counted, whatever digest it carries
   * (#4590): it has no file, and its digest is its creator's word, so it must
   * not keep another room's route on the instance.
   */
  countOpenPrivateRoomsWithRoute(routeSha256: string, exceptRoomId: string): Promise<number>;
  /**
   * #788: every PUBLIC room that is not over, in the listing's one order —
   * the start its creator gave it, then when it was made, then its id — and
   * no other. Nothing here features, ranks or pins a room.
   */
  listOpenPublicRooms(): Promise<readonly OpenPublicRoom[]>;
  /**
   * #788: whether anybody else in `roomId` — its creator, or a rider who
   * joined it — blocks `athleteId`, or is blocked by them.
   */
  hasBlockWithRoomMember(roomId: string, athleteId: string): Promise<boolean>;

  putResult(result: Result): Promise<void>;
  listResults(athleteId: string): Promise<readonly Result[]>;
  /** A room's finish order is every rider's, by design: not athlete-scoped. */
  listRoomResults(roomId: string): Promise<readonly Result[]>;

  /**
   * Block (#83). Idempotent: blocking twice keeps the first row, its handle
   * and its name. `shownName` is the name a race's result showed the blocker
   * (#1529), or `null` for a row that showed none; left out, the blocker gave
   * the id themselves, which a row already held then records
   * ({@link Block.byId}).
   */
  putBlock(
    athleteId: string,
    blockedAthleteId: string,
    at: number,
    shownName?: string | null,
  ): Promise<void>;
  /** Unblock. `false` when this athlete had no such block. */
  deleteBlock(athleteId: string, blockedAthleteId: string): Promise<boolean>;
  /**
   * Unblock by the block's {@link Block.handle} (#1529), and ONLY this
   * athlete's own: another athlete's handle deletes nothing. `false` when
   * this athlete had no such block.
   */
  deleteBlockByHandle(athleteId: string, handle: string): Promise<boolean>;
  listBlocks(athleteId: string): Promise<readonly Block[]>;
  /**
   * What `viewerId` may know of `subjectId`, in ONE query (#83, #891's
   * review): the subject's standing and whether either blocks the other, or
   * `undefined` when there is no such athlete. A pair, so not one athlete's read.
   */
  sight(
    viewerId: string,
    subjectId: string,
  ): Promise<
    | {
        readonly registrationState: string;
        readonly suspendedAt: number | null;
        readonly blocked: boolean;
      }
    | undefined
  >;

  /**
   * A report (#83). Answers its id. `closedAs` stores it already closed, with
   * that outcome and no moderator: a report about nobody, which must count
   * toward the reporter's allowance and must never reach the queue.
   */
  putReport(
    report: Pick<Report, 'athleteId' | 'targetAthleteId' | 'reason' | 'createdAt'> & {
      readonly closedAs?: string;
      /** The room it came from and its tick (#789). */
      readonly roomId?: string;
      readonly roomTick?: number;
      /** A flag the room filed (#789): `athleteId` is then `null`. */
      readonly flag?: RoomFlag;
    },
  ): Promise<number>;
  /** The reports this athlete made. */
  listReports(athleteId: string): Promise<readonly Report[]>;
  /** The moderators' queue: every report not yet decided, oldest first. */
  listOpenReports(): Promise<readonly Report[]>;
  /** One report by id, open or closed (#899: a dismissal reads the one it decides). */
  getReport(reportId: number): Promise<Report | undefined>;
  /** Whether this athlete was removed from this room (#789), or from the event it is a room of (#5131): their ticket for it is refused. */
  isRemovedFromRoom(roomId: string, athleteId: string): Promise<boolean>;
  /**
   * The athletes who block this one (#789): with {@link listBlocks}, everybody
   * a room must not name to them, nor them to. Other athletes' rows, read
   * only to hide names in a room the two share — never answered to anybody.
   */
  listBlockedBy(athleteId: string): Promise<readonly string[]>;

  /** A notice of illegal content, as it was received (#907). Answers its id. */
  putNotice(notice: NewNotice): Promise<number>;
  /** How many notices arrived at or after `since` (Unix seconds), from anybody: the instance's cap. */
  countNoticesSince(since: number): Promise<number>;
  /** Every notice received, oldest first: the moderators' queue (#907). */
  listNotices(): Promise<readonly Notice[]>;
  /**
   * Record one step taken on a notice (#912), in ONE transaction with the
   * checks it rests on: the notice exists, the step has not been taken, a
   * notifier with no address is neither acknowledged nor told, the notifier
   * is told only once a decision is recorded, and a decision's log entry
   * exists.
   */
  putNoticeStep(step: Omit<NoticeStep, 'id'>): Promise<NoticeStepRecorded>;
  /** Every step taken on every notice, oldest first (#912). */
  listNoticeSteps(): Promise<readonly NoticeStep[]>;
  /**
   * Erase a notice's notifier details (#1381), in ONE transaction with the
   * checks it rests on: the notice exists, they are not erased already, and
   * a decision is recorded on it when `after` is `'decision'` — or none is,
   * when it is `'receipt'` (#1923). When each is due is the caller's
   * (`moderation/notice-retention.ts`). The explanation is emptied and the location,
   * name and email set to `null`; whether a name and an email were given is
   * kept, with `at` (Unix seconds). The decision, its dates, the items and
   * the notice's id stay. Scrubbed, as {@link SqlStore.eraseAthlete} is.
   */
  eraseNoticeDetails(
    noticeId: number,
    at: number,
    after: NoticeErasedAfter,
  ): Promise<NoticeDetailsErased>;
  /**
   * Hide one item (#913), in ONE transaction: the log entry, the statement of
   * reasons its owner is shown, and the hidden item — or, for an item already
   * hidden, nothing.
   */
  hideItem(hide: {
    readonly item: string;
    readonly ownerAthleteId: string;
    readonly actorAthleteId: string;
    readonly reason: string;
    readonly statement: StatementFields;
    readonly at: number;
  }): Promise<
    { readonly outcome: 'applied'; readonly logId: number } | { readonly outcome: 'not_applicable' }
  >;
  /**
   * The items of one room that are hidden now (#913): its listing, its route
   * and any rows of its result — each with whose it is.
   */
  listHiddenItemsOfRoom(
    roomId: string,
  ): Promise<readonly { readonly item: string; readonly ownerAthleteId: string }[]>;
  /** The statements of reasons about this athlete, newest first (#910). */
  listStatements(athleteId: string): Promise<readonly Statement[]>;
  /**
   * File an appeal against the statement `statementLogId` (#911) — only one
   * about the appellant, and only once.
   */
  putAppeal(appeal: {
    readonly statementLogId: number;
    readonly appellantAthleteId: string;
    readonly grounds: string;
    readonly filedAt: number;
  }): Promise<AppealFiled>;
  /** The appeals this athlete filed, newest first (#911). */
  listAppeals(athleteId: string): Promise<readonly Appeal[]>;
  /** The moderators' queue: every appeal not yet decided, oldest first (#911). */
  listOpenAppeals(): Promise<readonly Appeal[]>;
  /** Every appeal, decided or not, oldest first: the record (#912). */
  listEveryAppeal(): Promise<readonly Appeal[]>;
  /**
   * Decide an appeal, in ONE transaction (#911): a reversal lifts the
   * suspension or restores the display name the statement explains, the
   * decision is appended to the log, and the appeal records it — or nothing
   * changes. The conflict is the store's to see: the deciding moderator took
   * the decision appealed.
   */
  decideAppeal(decision: {
    readonly appealId: number;
    readonly actorAthleteId: string;
    readonly outcome: 'upheld' | 'reversed';
    readonly decision: string;
    readonly at: number;
  }): Promise<AppealDecided>;

  /**
   * Apply a moderator action and append it to the log, in ONE transaction:
   * an action that is applied is logged, and one that is not changes nothing.
   */
  moderate(action: ModerationAction): Promise<ModerationOutcome>;
  /**
   * Log an action that was REFUSED — a moderator acting on a moderator — as
   * `refused_<action>`, changing nothing else. Answers the log entry's id.
   */
  logRefusedAction(action: ModerationAction): Promise<number>;
  /**
   * Log what the instance did to a room's voice channel after a removal or a
   * ban (#876), as `rotate_voice`, changing nothing else. Answers its id.
   */
  logVoiceAction(entry: VoiceLogEntry): Promise<number>;
  /**
   * One page of the moderation log, NEWEST first (#961): at most `limit`
   * entries whose id is below `beforeId`, or the newest when it is `undefined`.
   */
  listModerationLogPage(
    beforeId: number | undefined,
    limit: number,
  ): Promise<readonly ModerationLogEntry[]>;
  /**
   * THE operator store function (#2602): run `change` and append its entry to
   * the operator log in ONE transaction, so an action is applied and logged
   * or neither. `change` is handed this store bound to that transaction —
   * every write it makes through it commits or rolls back with the entry, a
   * store call's own transaction becoming a savepoint inside it. When
   * `change` or the entry's write throws, nothing it wrote is kept, a
   * `failed` entry is appended on its own if it can be, and the error is
   * thrown on. Answers `change`'s value and the entry's id.
   *
   * ⚠️ `change` uses the store it is HANDED, never this one: a call on this
   * store waits for the action, which waits for `change` — they would wait
   * for each other for ever.
   *
   * ⚠️ Only the database is in the transaction: a file `change` writes or
   * removes (a blob, a snapshot) is not rolled back, so such a change does
   * that work in an order a retry repairs, as `sync.eraseAccount` does.
   */
  recordOperatorAction<T>(
    entry: OperatorEntry,
    change: (store: SqlStore) => OperatorChange<T> | Promise<OperatorChange<T>>,
  ): Promise<{ readonly value: T; readonly logId: number }>;
  /**
   * One page of the operator log, NEWEST first: at most `limit` entries whose
   * id is below `beforeId`, or the newest when it is `undefined`. ⚠️ It never
   * reads which passkey a sign-in used (ADR 0130 D-6): what is not selected
   * cannot come to be answered.
   */
  listOperatorLogPage(
    beforeId: number | undefined,
    limit: number,
  ): Promise<readonly OperatorLogEntry[]>;
  /**
   * Hold a new one-time admin code (#2641, ADR 0069 D-1), VOIDING every
   * unused one, so at most one code is live, and forgetting every code whose
   * life ended before this one was minted. Answers how many live codes it
   * voided. `operator admin-code` calls it inside
   * {@link recordOperatorAction}, so the code and its `admin_code_minted`
   * entry are written together or not at all.
   */
  mintAdminCode(code: AdminCodeWrite): Promise<{ readonly voided: number }>;
  /**
   * Redeem a one-time admin code (#2641): in ONE transaction, the code
   * marked used — only while it is unused and live at the session's
   * `createdAt` — the session opened, every session past its idle or absolute
   * end pruned, and an `admin_sign_in` entry (`code`) appended to the
   * operator log with the session's athlete. `refused` writes nothing at all;
   * a log write that fails rolls the code and the session back and throws.
   */
  openAdminSessionWithCode(redemption: AdminCodeRedemption): Promise<'opened' | 'refused'>;
  /** The admin session whose token hashes to `tokenSha256`, ended or not, and its passkey's record. */
  findAdminSession(tokenSha256: string): Promise<FoundAdminSession | undefined>;
  /** Record that the session was used at `at`, Unix seconds: its idle clock starts again. */
  touchAdminSession(tokenSha256: string, at: number): Promise<void>;
  /**
   * Keep which page asked this session for a read check (#5122): the route
   * table's own path. The newest wins.
   */
  noteAdminReadPage(tokenSha256: string, page: string): Promise<void>;
  /**
   * A read check answered (#5122, ADR 0130 D-6): in ONE transaction, the
   * passkey's use recorded as {@link recordAdminPasskeyUse} does — only while
   * it is confirmed — and the time set in THIS session, which that passkey
   * must have opened. Answers the page that asked, forgotten here, or
   * `refused` with nothing written.
   */
  recordAdminReadCheck(
    check: AdminReadCheck,
  ): Promise<{ readonly page: string | null } | 'refused'>;
  /** The admin listener's name under `localhost` (#5122, ADR 0130 D-2.9), or `undefined`: none was made yet. */
  adminHost(): Promise<string | undefined>;
  /** Keep `label` as the admin listener's name unless there is one; answers the one there is. */
  keepAdminHost(label: string, at: number): Promise<string>;
  /**
   * Give the admin listener another name, and end every session on it, in
   * one transaction. Its passkeys stay, for the old name. Answers how many
   * sessions ended.
   */
  replaceAdminHost(label: string, at: number): Promise<{ readonly sessionsEnded: number }>;
  /** End an admin session: its row is deleted. `false` when there was none. */
  endAdminSession(tokenSha256: string): Promise<boolean>;
  /**
   * Hold a WebAuthn challenge the admin pages issued (#2642): every challenge
   * past its end is forgotten first, and an enrolment's or a step-up's
   * REPLACES the one its session held, so a session has at most one of each.
   */
  issueAdminChallenge(challenge: AdminChallengeRecord, at: number): Promise<void>;
  /**
   * Take a challenge, once (#2642): a sign-in's by its SHA-256, an
   * enrolment's or a step-up's by its session, and a read check's by both, so
   * an answer to one that was replaced takes nothing (#5122). It is deleted whether or not
   * it is still live, so a challenge is answered at most once even when the
   * answer is refused; `undefined` when there was none, or its end had come.
   */
  takeAdminChallenge(
    purpose: AdminChallengeRecord['purpose'],
    key:
      | { readonly challengeSha256: string }
      | { readonly sessionSha256: string; readonly challengeSha256?: string },
    at: number,
  ): Promise<AdminChallengeRecord | undefined>;
  /** Every admin passkey, oldest first. */
  listAdminPasskeys(): Promise<readonly AdminPasskeyRecord[]>;
  /** The admin passkey with this credential id, or `undefined`. */
  findAdminPasskeyByCredential(credentialId: string): Promise<AdminPasskeyRecord | undefined>;
  /** Keep a new admin passkey. Its id and credential id are new. */
  addAdminPasskey(passkey: AdminPasskeyRecord): Promise<void>;
  /**
   * Revoke an admin passkey: every session it opened ended, then its row
   * deleted, in one transaction. Answers whether there was one, and how many
   * sessions ended.
   */
  removeAdminPasskey(
    id: string,
  ): Promise<{ readonly removed: boolean; readonly sessionsEnded: number }>;
  /** Confirm a passkey enrolled through the tunnel (ADR 0069 Q-C). */
  confirmAdminPasskey(id: string, at: number): Promise<'confirmed' | 'already_confirmed' | 'none'>;
  /**
   * Record that a passkey made an assertion: its counter moved to
   * `signCount` and its last use to `at` — ONLY while its counter is still
   * `signCountWas`, so two assertions racing on one counter move it once.
   */
  recordAdminPasskeyUse(
    id: string,
    signCountWas: number,
    signCount: number,
    at: number,
  ): Promise<boolean>;
  /**
   * Sign in with a passkey (#2642): in ONE transaction, the passkey's use
   * recorded as {@link recordAdminPasskeyUse} does (`refused` when its
   * counter moved meanwhile, and nothing written), every session past its
   * ends pruned, the session opened and tied to the passkey, and an
   * `admin_sign_in` entry (`passkey`) appended to the operator log.
   */
  openAdminSessionWithPasskey(signIn: AdminPasskeySignIn): Promise<'opened' | 'refused'>;
  /**
   * The owner key a confirmed claim set (#2782, ADR 0080 D-3), or
   * `undefined`. `OYL_INSTANCE_OWNER_KEY`, when it is set, wins over it
   * (`moderation/moderation.ts` §`ownerKey`); this is read on every owner
   * check, so a claim and a reset take effect without a restart.
   */
  claimedOwnerKey(): Promise<string | undefined>;
  /**
   * Hold a new claim code (#2782, ADR 0080 D-3), DELETING every other one —
   * unused, pending or dead — so at most one is live and minting ends a
   * pending claim (D-5's "No … voids the claim code and draws a new QR").
   * `claimed`, and nothing written, while a claimed owner key is held.
   * Answers how many live codes it voided.
   */
  mintOwnerClaimCode(
    code: OwnerClaimCodeWrite,
  ): Promise<
    { readonly outcome: 'minted'; readonly voided: number } | { readonly outcome: 'claimed' }
  >;
  /**
   * Redeem a claim code (#2782): in ONE statement the code becomes the
   * pending claim — only while no owner key is claimed, the code is live at
   * `at` and not redeemed, and no other code holds a live pending claim.
   * `refused` writes nothing, whichever of those failed.
   */
  redeemOwnerClaimCode(redemption: OwnerClaimRedemption): Promise<'pending' | 'refused'>;
  /** The pending claim that is live at `at`, Unix seconds, or `undefined`. */
  pendingOwnerClaim(at: number): Promise<PendingOwnerClaim | undefined>;
  /**
   * Confirm the pending claim live at `at` whose comparison code is
   * `comparisonCode` (ADR 0080 D-5): in ONE transaction its device key written
   * as the owner key and every claim code deleted. `none` writes nothing: no
   * such claim, or an owner key already claimed.
   */
  confirmOwnerClaim(comparisonCode: string, at: number): Promise<'confirmed' | 'none'>;
  /** Discard the pending claim live at `at`: its code deleted, so it is void. `false` when there was none. */
  discardOwnerClaim(at: number): Promise<boolean>;
  /**
   * Every claim code no device has redeemed, deleted (#2858): what a start of
   * the instance does while the setup is open, since the page that showed the
   * code is gone with the old process. A redeemed claim waiting for the owner
   * is kept. Answers how many were voided.
   */
  voidUnredeemedOwnerClaimCodes(): Promise<number>;
  /** When the owner key was claimed, Unix seconds, or `undefined` with none claimed (#2858). */
  ownerClaimedAt(): Promise<number | undefined>;
  /**
   * `operator owner-claim reset` (ADR 0080 D-3): in ONE transaction the
   * claimed owner key cleared, every claim code deleted and every admin
   * session ended. Answers whether a key was claimed and how many sessions ended.
   */
  resetOwnerClaim(): Promise<{ readonly claimed: boolean; readonly sessionsEnded: number }>;
  /**
   * `operator rider-tokens revoke` (#3886): in ONE transaction every rider
   * session not yet revoked revoked at `at`, and every unspent invite voided
   * by ending its life at 0, whatever its expiry (#3900), so registration
   * refuses it as expired however fast the clock ran. A session already
   * revoked keeps its moment, and a spent or already voided invite is left as
   * it was. Every unused link code is spent at `at` too (#3889), as a key
   * revocation spends one, whatever its expiry (#3894): a fast clock cannot
   * leave one to revive. Answers how many sessions and invites it changed.
   * Admin and setup sessions are `resetOwnerClaim`'s.
   */
  revokeRiderTokens(
    at: number,
  ): Promise<{ readonly sessionsRevoked: number; readonly invitesVoided: number }>;
  /**
   * The first-run setup's state (#2784, ADR 0080 D-7), or `undefined`: open,
   * at the claim step. Read on every `/setup` request, so a restart neither
   * reopens a setup that is done nor forgets the step it was on.
   */
  setupState(): Promise<SetupStateRecord | undefined>;
  /** Record the step the open setup is on. `false`, and nothing written, once the setup is done. */
  setSetupStep(step: SetupStep, at: number): Promise<boolean>;
  /**
   * Hold a new setup code (ADR 0080 D-2), VOIDING every unused one and
   * forgetting every dead one. `done`, and nothing written, once the setup is
   * done. Called inside {@link recordOperatorAction}, so the code and its
   * `setup_code_minted` entry are written together.
   */
  mintSetupCode(
    code: SetupCodeWrite,
  ): Promise<
    { readonly outcome: 'minted'; readonly voided: number } | { readonly outcome: 'done' }
  >;
  /**
   * Redeem a setup code (#2784): in ONE transaction, the code marked used —
   * only while the setup is open and the code unused and live at the
   * session's `createdAt` — the session opened, every session past its ends
   * pruned, and a `setup_sign_in` entry appended. `refused` writes nothing.
   */
  openSetupSessionWithCode(redemption: SetupCodeRedemption): Promise<'opened' | 'refused'>;
  /** The setup session whose token hashes to `tokenSha256`, ended or not. */
  findSetupSession(tokenSha256: string): Promise<SetupSessionRecord | undefined>;
  /** Record that the session was used at `at`: its idle clock starts again. */
  touchSetupSession(tokenSha256: string, at: number): Promise<void>;
  /** End a setup session: its row deleted. `false` when there was none. */
  endSetupSession(tokenSha256: string): Promise<boolean>;
  /**
   * Take the session's one emergency kit (ADR 0080 D-4): `true`, and the
   * moment written, only while it has not taken one — so two downloads
   * racing take it once.
   */
  takeSetupKit(tokenSha256: string, at: number): Promise<boolean>;
  /** Record the setup's one rider invite (ADR 0080 D-7): `true` only while the setup is open and has minted none. */
  takeSetupInvite(at: number): Promise<boolean>;
  /**
   * Finish the setup (ADR 0080 D-7): in ONE transaction it becomes done,
   * every setup code is deleted and every setup session ended. `false`, and
   * nothing written, when it was done already.
   */
  finishSetup(at: number): Promise<boolean>;
  /** The registration mode the database holds over `OYL_INSTANCE_REGISTRATION` (ADR 0080 D-6), or `undefined`. */
  registrationSetting(): Promise<RegistrationModeSetting | undefined>;
  /** Hold `mode` over the environment, or with `null` return to it. */
  putRegistrationSetting(
    mode: RegistrationModeSetting | null,
    at: number,
    by: 'setup' | 'cli',
  ): Promise<void>;
  /** Whether the instance holds any athlete at all (ADR 0080 D-3's unclaimed rule). */
  anyAthlete(): Promise<boolean>;
  /**
   * Take one send from the UTC `day`'s mail budget of `limit` (#3734): `true`
   * and counted when there was one left, `false` and nothing written when
   * there was not. One statement, so two sends racing for the last place
   * take it once; every earlier day's row is deleted in the same transaction.
   */
  reserveMailSend(day: string, limit: number): Promise<boolean>;
  /**
   * Admit one job on the project's key (#3513, ADR 0105 D-6.4): in ONE
   * transaction, count it in the athlete's `counter` while that is under
   * `limit`, and reserve `amount` micro-dollars against the month while the
   * month's spent and reserved and `amount` stay within `budget`. Either
   * refusal writes nothing. The reservation is keyed by the job's id, so
   * {@link SqlStore.settleHostedAi} finds it again after a restart.
   *
   * `ride-minutes` (#4004) counts MINUTES, not calls: a call in a minute of
   * `at` already counted for the athlete is admitted without the quota being
   * asked again, and counts nothing more; a call in a new minute counts one,
   * and only while the count is under `limit`.
   */
  reserveHostedAi(reservation: HostedAiReservation): Promise<HostedAiAdmission>;
  /**
   * Settle `athleteId`'s reservation for `jobId`: `spent` micro-dollars move
   * from the month's reserved to its spent, and the rest of the reservation
   * is released; `released` releases all of it and gives the counter back
   * (nothing was sent); `worst-case` spends all of it. `false` when there is no such reservation of theirs,
   * already settled included, so a second settle changes nothing.
   */
  settleHostedAi(
    athleteId: string,
    jobId: string,
    settlement: HostedAiSettlement,
  ): Promise<boolean>;
  /**
   * At start (#3513): every reservation a stopped instance left open is
   * settled at its whole worst case, counter kept, since what its job spent
   * cannot be known. How many there were.
   */
  settleOpenHostedAi(): Promise<number>;
  /**
   * Whether `athleteId`'s job `jobId` holds an unsettled reservation: it was
   * admitted, and so metered, on the project's key (#3513). A reservation of
   * another athlete's, or none, is `false`.
   */
  hasHostedAiReservation(athleteId: string, jobId: string): Promise<boolean>;
  /** The UTC `month`'s spend, in micro-dollars: `{ reserved: 0, spent: 0 }` for a month with no row. Instance-wide. */
  hostedAiMonth(month: string): Promise<{ readonly reserved: number; readonly spent: number }>;
  /** What `athleteId` has used of their free write-ups, and of `month`'s write-ups and re-plans. */
  hostedAiUsage(athleteId: string, month: string): Promise<HostedAiUsage>;
  /**
   * How many sends the UTC `day`'s budget has taken so far (#3781, the Fable
   * review of #3796): what tells the mailer whether the day's recovery share
   * is under pressure. Reads only; a day with no row is `0`.
   */
  mailSendsOn(day: string): Promise<number>;
  /**
   * Keep a notice of recovery the day's mail budget refused (#3743): owed to
   * `address`, of `athleteId`'s account. A notice already owed to the same
   * address gains `changes`, so one row an address is all the table ever
   * holds, and takes the new notice's moment (#3781, the Fable review of
   * #3796): the age limit ({@link SqlStore.dropOwedRecoveryNoticesBefore})
   * goes by the row's newest change, so a change that joins a row nearly a
   * week old is not deleted with it a day later, unsent.
   */
  oweRecoveryNotice(notice: OwedRecoveryNotice): Promise<void>;
  /** Every notice still owed, the oldest first: at most `limit`. */
  listOwedRecoveryNotices(limit: number): Promise<readonly OwedRecoveryNotice[]>;
  /**
   * The notice `owed` has gone: delete its row, unless a change joined it
   * since it was read, which leaves it owed.
   */
  settleOwedRecoveryNotice(owed: OwedRecoveryNotice): Promise<void>;
  /**
   * Delete, unsent, every notice owed since before `at` (Unix seconds,
   * #3781): the age limit that keeps an address from staying in the table
   * for good when the mail cannot go. Answers how many it deleted.
   */
  dropOwedRecoveryNoticesBefore(at: number): Promise<number>;
  /**
   * One page of the suspended accounts, most recently suspended first (#961):
   * at most `limit` of them after the (suspendedAt, id) position `after`, in
   * that order, or the first when it is `undefined`.
   */
  listSuspendedAthletes(
    after: { readonly suspendedAt: number; readonly id: string } | undefined,
    limit: number,
  ): Promise<readonly AthleteRecord[]>;

  /** Record that the athlete confirmed they are 18 or over (#775). The first date is kept. */
  confirmAdult(athleteId: string, at: number): Promise<boolean>;
  /** The moderators' approval queue: every athlete awaiting approval, oldest first (#775). */
  listPendingAthletes(): Promise<readonly AthleteRecord[]>;
  /** How many athletes are in each standing, rooms are open and jobs wait or run (#2604). Counts only. */
  operateCounts(): Promise<OperateCounts>;
  /**
   * What has been recorded since `after` that the owner's phone is told of
   * (#5124): counts only, with where this read reached. With no `after`,
   * where the records stand now and every count 0.
   */
  alertActivity(after: AlertMarks | undefined): Promise<AlertActivity>;
  /**
   * The analysis queue for the owner's Operate area (#2610): the counts by
   * status — ended ones since `since`, Unix milliseconds — the failures by
   * code, and the newest `limit` jobs, each marked the owner's (`ownerId`)
   * or not. Every athlete's jobs, naming none of them.
   */
  operateJobs(ownerId: string, since: number, limit: number): Promise<OperateJobs>;
  /**
   * Write one backup run's record (#2606), and in the SAME transaction delete
   * every record and served request more than {@link BACKUP_RECORD_DAYS} days
   * older than it, and — `requestId` given and still waiting — mark that
   * request served by it, so a request is served once. Answers the record's
   * id and whether it served the request.
   */
  recordBackup(
    run: BackupRun,
    requestId?: number,
  ): Promise<{ readonly id: number; readonly served: boolean }>;
  /** The newest backup records, newest first, at most `limit` (#2606). */
  listBackupRecords(limit: number): Promise<readonly BackupRecord[]>;
  /**
   * The newest record made by the backup service (`intervalSeconds` set), or
   * `undefined` (#2606); `doneOnly` leaves out failed runs.
   */
  newestServiceBackup(doneOnly: boolean): Promise<BackupRecord | undefined>;
  /** The oldest "back up now" still waiting, or `undefined` (#2606). */
  pendingBackupRequest(): Promise<BackupRequest | undefined>;
  /**
   * Ask for a backup now (#2606), in ONE transaction with the checks:
   * `pending` while a request already waits, `too_soon` when a backup was
   * made within {@link BACKUP_REQUEST_GAP_SECONDS} of `at`; otherwise the
   * request, written. With `since` (#2858, the setup's backup step: when the
   * owner was claimed), a backup made before it does not count against the
   * gap: it cannot hold what was made since.
   */
  requestBackup(at: number, options?: { readonly since?: number }): Promise<BackupRequestOutcome>;
  /** Whether a backup record names the snapshot directory `snapshot` (#2606). */
  hasBackupRecord(snapshot: string): Promise<boolean>;
  /**
   * Take the lease on one backup folder (#2606, third review), in ONE
   * `BEGIN IMMEDIATE` transaction: `taken` when no run holds it, or when its
   * holder's heartbeat is older than `staleBefore` — taken over by a
   * conditional update on that holder's token, so of two takers one wins —
   * and `busy` otherwise. Times are Unix ms.
   */
  takeBackupLease(lease: {
    readonly place: string;
    readonly token: string;
    readonly holder: string;
    readonly now: number;
    readonly staleBefore: number;
  }): Promise<'taken' | 'busy'>;
  /** The holder's heartbeat: `false` when the lease is no longer `token`'s. */
  heartbeatBackupLease(place: string, token: string, now: number): Promise<boolean>;
  /** Whether the lease's row is still `token`'s, read (#2627). */
  holdsBackupLease(place: string, token: string): Promise<boolean>;
  /** Give the lease up, if it is still `token`'s. */
  releaseBackupLease(place: string, token: string): Promise<void>;
  /** The ids of the throwaway accounts `load-accounts add` made (#1383), oldest first. */
  listLoadAthletes(): Promise<readonly string[]>;
  /** How many rides the athlete has synced: public-room eligibility counts them (#775). */
  countActivityRecords(athleteId: string): Promise<number>;
  /** A moderator's invitation, and its entry in the moderation log, together (#775). */
  mintInviteCode(
    code: Omit<InviteCode, 'usedAt'>,
    log: { readonly reason: string; readonly at: number },
  ): Promise<void>;
  listInviteCodes(athleteId: string): Promise<readonly InviteCode[]>;

  /**
   * Queue an analysis job (#1095), in ONE transaction with the check that the
   * athlete has no job queued or running: `busy` when they have, and nothing
   * is written.
   */
  createAnalysisJob(job: NewAnalysisJob): Promise<'created' | 'busy'>;
  /** This athlete's job, or `undefined` — another athlete's job is not theirs to see. */
  getAnalysisJob(athleteId: string, jobId: string): Promise<AnalysisJob | undefined>;
  /** This athlete's job's events after `afterSeq`, in order, at most `limit`. */
  listAnalysisEvents(
    athleteId: string,
    jobId: string,
    afterSeq: number,
    limit: number,
  ): Promise<readonly AnalysisEvent[]>;
  /**
   * The worker's: the oldest queued job of ANY athlete, marked `running` in
   * the same statement, or `undefined` when none is queued. Not a rider's read.
   * With `only`, the oldest queued job of that template alone: while a model
   * race runs, write-ups wait and re-plans do not (#2709, ADR 0071 D-6.1, D-6.6).
   */
  claimAnalysisJob(only?: { readonly templateVersion: string }): Promise<AnalysisJob | undefined>;
  /**
   * Append an event to a RUNNING job: its sequence number, or `undefined`
   * when the job is not running — cancelled, ended or erased — so nothing a
   * cancelled job's engine says afterwards is kept.
   */
  appendAnalysisEvent(
    athleteId: string,
    jobId: string,
    kind: Exclude<AnalysisEventKind, 'result'>,
    data: string,
    at: number,
  ): Promise<number | undefined>;
  /**
   * End a job that has not ended, with its `result` event, in ONE transaction:
   * the result's sequence number, or `undefined` when it had already ended
   * (or does not exist), in which case nothing changes.
   */
  endAnalysisJob(
    athleteId: string,
    jobId: string,
    ending: AnalysisJobEnding,
  ): Promise<number | undefined>;
  /**
   * The device saved the write-up: the job's events go. The write-up itself
   * STAYS (ADR 0046 D-12: results are kept on the instance so another device
   * can see them), beside its job row. `job_running` for a job that has not
   * ended, `not_found` for none of this athlete's.
   */
  acknowledgeAnalysisJob(
    athleteId: string,
    jobId: string,
  ): Promise<'acknowledged' | 'job_running' | 'not_found'>;
  /**
   * The worker's, at start: every job left `queued` or `running` by an
   * instance that stopped ends `failed` with `failure`, and a result event.
   * Answers how many. Never re-run.
   */
  interruptAnalysisJobs(failure: string, data: string, at: number): Promise<number>;
  /**
   * Retention (ADR 0046 D-12): delete the events of every job that ended
   * before `endedBefore`, and the job row of each that holds no write-up. A
   * job that holds one is kept, with its write-up. Answers how many job rows
   * were deleted.
   */
  pruneAnalysisJobs(endedBefore: number): Promise<number>;
  /**
   * This athlete's kept write-ups, oldest first (ADR 0046 D-12): the account
   * export's, and what another device reads.
   */
  listAnalysisResults(athleteId: string): Promise<readonly AnalysisResult[]>;
  /**
   * Record one request a hosted analysis is about to send (#1741), against a
   * RUNNING job of this athlete: its number, or `undefined` when the job is
   * not running — then nothing is written, and the caller sends nothing.
   * Kept and deleted with the job row ({@link pruneAnalysisJobs}).
   */
  appendAnalysisSent(
    athleteId: string,
    jobId: string,
    body: string,
    at: number,
  ): Promise<number | undefined>;
  /**
   * What this athlete's hosted analyses sent, in order (#1741): one job's
   * when `jobId` is given, every job's otherwise (the account export's).
   */
  listAnalysisSent(athleteId: string, jobId?: string): Promise<readonly AnalysisSent[]>;

  // --- Segments and leaderboards (#68, migration 0038) ----------------------

  /**
   * #68: set the visibility of one of THIS athlete's synced rides, as their
   * device holds it (ADR 0004). `false`, and nothing written, when the athlete
   * holds no such record.
   */
  setActivityVisibility(
    athleteId: string,
    contentSha256: string,
    visibility: ActivityVisibility,
  ): Promise<boolean>;
  /**
   * #68: publish a segment as `athleteId`. A segment with this id already
   * published — the same definition, by anybody — is left as it is and
   * answered `existing`; `no-athlete` when the athlete does not exist. One
   * statement, so an erasure cannot land between the check and the write.
   */
  publishSegment(
    athleteId: string,
    segment: Omit<PublishedSegment, 'athleteId'>,
  ): Promise<'published' | 'existing' | 'no-athlete'>;
  /**
   * #68: one published segment, as `viewerId` may see it — ⚠️ **cross-athlete
   * by design**: its publisher is any athlete the choke point's rule lets the
   * viewer see (`moderation.ts` §`canSee`, applied in SQL: {@link seenBy}),
   * themselves included. `undefined` otherwise, as for none.
   */
  getPublishedSegment(viewerId: string, segmentId: string): Promise<PublishedSegment | undefined>;
  /**
   * #68: published segments, newest first, after `after` (`pagination.ts`'s
   * keyset), whose publisher `viewerId` may see — the same rule as
   * {@link getPublishedSegment}. ⚠️ Cross-athlete by design.
   */
  listPublishedSegments(
    viewerId: string,
    after: { readonly createdAt: number; readonly id: string } | undefined,
    limit: number,
  ): Promise<readonly PublishedSegment[]>;
  /**
   * #68: withdraw a segment THIS athlete published, with every effort anybody
   * shared on it. `false`, and nothing deleted, for a segment they did not
   * publish.
   */
  withdrawSegment(athleteId: string, segmentId: string): Promise<boolean>;
  /**
   * #68: replace THIS athlete's efforts on one segment from one of their
   * synced rides with `efforts` — none withdraws them. Idempotent: an effort
   * already held keeps its id. `no-segment` or `no-ride`, and nothing
   * written, when either is not there; checked in the same transaction.
   * #4473: a withdrawal (`efforts` empty) does not ask after the segment at
   * all: a rider's own efforts are deleted whether or not it is still there,
   * so `no-segment` is never its answer.
   */
  replaceSegmentEfforts(
    athleteId: string,
    segmentId: string,
    contentSha256: string,
    efforts: readonly SegmentEffortWrite[],
    now: number,
  ): Promise<'replaced' | 'no-segment' | 'no-ride'>;
  /**
   * #68: THIS athlete's own efforts on a segment, fastest first (elapsed,
   * then start, then id), `private-match` included — their personal board.
   * From `since` (Unix seconds) on, at most `limit`.
   */
  listOwnSegmentEfforts(
    athleteId: string,
    segmentId: string,
    since: number,
    limit: number,
  ): Promise<readonly SegmentEffortRow[]>;
  /**
   * #68: a SHARED board, in ONE statement whatever its length: each athlete's
   * best effort on the segment, fastest first (elapsed, then start, then id),
   * at most `limit`. ⚠️ **Cross-athlete by design**, and every row stands on
   * four conditions: the effort is `public` (never `private-match`), its ride
   * is `public` here (`setActivityVisibility`), it started at or after
   * `since`, and its athlete is one `viewerId` may see — the choke point's
   * rule in SQL ({@link seenBy}). `segments/leaderboard.test.ts` holds each.
   */
  listSegmentBoard(
    viewerId: string,
    segmentId: string,
    since: number,
    limit: number,
  ): Promise<readonly BoardRow[]>;
  /**
   * #69: record one rider's flag — on an effort on the segment, or with
   * `effortId` null on the segment as hazardous — and its log entry, in one
   * transaction. Refused, with nothing written, unless the flagger has an
   * effort of their own on the segment (`no-effort-of-yours`) and is under
   * their limit (`rate_limited`); an effort that is the flagger's own, not on
   * the segment, or by a rider the flagger may not see is `not-found`; a flag
   * this rider already raised is `already`.
   */
  flagSegment(
    flag: SegmentFlagWrite,
  ): Promise<'flagged' | 'already' | 'rate_limited' | 'no-effort-of-yours' | 'not-found'>;
  /**
   * #69, for the moderators: the integrity log after entry `after`, oldest
   * first. ⚠️ Instance-wide by design — it is the moderators' audit trail, read
   * only on a `reaches: 'moderation'` route.
   */
  listSegmentIntegrityLog(
    after: number | undefined,
    limit: number,
  ): Promise<readonly SegmentIntegrityLogEntry[]>;
  /** #68, for the account export: every segment THIS athlete published, oldest first. */
  listSegmentsPublishedBy(athleteId: string): Promise<readonly PublishedSegment[]>;
  /**
   * #68, for the account export: every effort THIS athlete shared, on any
   * segment — or, with `segmentId` (#4473, `GET /v1/segment-efforts`), on that
   * one only.
   */
  listSharedEfforts(athleteId: string, segmentId?: string): Promise<readonly SegmentEffortRow[]>;

  /**
   * Remove every row this athlete owns, the athlete included (#35). Answers
   * the content hashes of the records it removed, for the caller's blob sweep.
   * The tables are read from the schema's own foreign keys at the time of the
   * call ({@link athleteTablesInErasureOrder}), not from a list.
   */
  eraseAthlete(athleteId: string): Promise<readonly string[]>;

  /** Close the connection. Nothing may be called after. */
  close(): Promise<void>;
}

/** A write named a key another athlete already holds. */
export class OwnershipConflictError extends Error {
  override readonly name = 'OwnershipConflictError';
}

/** One foreign key column pair, as `pragma_foreign_key_list` reports it. */
interface ForeignKey {
  readonly child: string;
  readonly parent: string;
  readonly from: string;
}

/**
 * The tables `eraseAthlete` empties, children before parents so the foreign
 * keys hold at every step — **derived from the schema's foreign keys**, at the
 * time of the call (#35, #881's rule). A table a later migration adds with an
 * `athlete_id` REFERENCES `athlete` is erased with no edit here, and one whose
 * reference to `athlete` is through any other column is refused rather than
 * skipped: `eraseAthlete` deletes by `athlete_id`, and a table it could not
 * empty must not pass for erased.
 *
 * `sql-store.erasure.test.ts` still reads the schema itself and checks every
 * such table empty afterwards, so this function is tested by what it does and
 * not by agreeing with a second copy of itself.
 */
export async function athleteTablesInErasureOrder(
  db: Kysely<InstanceDatabase>,
): Promise<readonly (keyof InstanceDatabase)[]> {
  const keys = (
    await sql<ForeignKey>`
      select m.name as child, f."table" as parent, f."from" as "from"
      from sqlite_schema as m, pragma_foreign_key_list(m.name) as f
      where m.type = 'table'
      order by m.name, f.id, f.seq`.execute(db)
  ).rows;
  const scoped = new Set<string>();
  for (const key of keys) {
    if (key.parent !== 'athlete') continue;
    if (key.from !== 'athlete_id') {
      throw new Error(`${key.child} references athlete through a column eraseAthlete cannot read.`);
    }
    scoped.add(key.child);
  }
  // A table goes after every scoped table that references it.
  const referencedBy = new Map<string, Set<string>>();
  for (const key of keys) {
    if (!scoped.has(key.child) || !scoped.has(key.parent) || key.child === key.parent) continue;
    const children = referencedBy.get(key.parent) ?? new Set<string>();
    children.add(key.child);
    referencedBy.set(key.parent, children);
  }
  const ordered: string[] = [];
  const placed = new Set<string>();
  const visiting = new Set<string>();
  const place = (table: string): void => {
    if (placed.has(table)) return;
    if (visiting.has(table))
      throw new Error('The athlete-scoped tables reference each other in a cycle.');
    visiting.add(table);
    for (const child of [...(referencedBy.get(table) ?? [])].sort()) place(child);
    visiting.delete(table);
    placed.add(table);
    ordered.push(table);
  };
  for (const table of [...scoped].sort()) place(table);
  return ordered as (keyof InstanceDatabase)[];
}

const athleteFrom = (row: Selectable<AthleteTable>): AthleteRecord => ({
  id: row.id,
  displayName: row.display_name,
  createdAt: row.created_at,
  registrationState: row.registration_state,
  suspendedAt: row.suspended_at,
  displayNameHiddenAt: row.display_name_hidden_at,
  adultConfirmedAt: row.adult_confirmed_at,
  activatedAt: row.activated_at,
});

const analysisJobFrom = (row: Selectable<AnalysisJobTable>): AnalysisJob => ({
  id: row.id,
  athleteId: row.athlete_id,
  status: row.status,
  source: row.source,
  templateVersion: row.template_version,
  inputJson: row.input_json,
  rideId: row.ride_id,
  candidate: row.candidate,
  failure: row.failure,
  createdAt: row.created_at,
  endedAt: row.ended_at,
});

const analysisEventFrom = (row: Selectable<AnalysisEventTable>): AnalysisEvent => ({
  jobId: row.job_id,
  athleteId: row.athlete_id,
  seq: row.seq,
  kind: row.kind,
  data: row.data,
  at: row.at,
});

/**
 * Each recovery address the athlete holds, as its HMAC-SHA-256 under the
 * instance's free-write-up key, in hex (#3987, migration 0065). The address
 * itself is never written beside its count; this is the only form it takes.
 *
 * The key is made, from the platform's cryptographic random source, the
 * first time a write (`make`) needs it. A read finds none before then, and
 * then no address can have a count, so it answers none.
 */
async function freeWriteUpAddresses(
  db: Kysely<InstanceDatabase>,
  athleteId: string,
  make: boolean,
): Promise<readonly string[]> {
  const held = await db
    .selectFrom('recovery_email')
    .select('address')
    .where('athlete_id', '=', athleteId)
    .execute();
  if (held.length === 0) return [];
  if (make) {
    await db
      .insertInto('hosted_ai_free_write_up_key')
      .values({ id: 1, key: crypto.getRandomValues(new Uint8Array(32)) })
      .onConflict((oc) => oc.column('id').doNothing())
      .execute();
  }
  const row = await db
    .selectFrom('hosted_ai_free_write_up_key')
    .select('key')
    .where('id', '=', 1)
    .executeTakeFirst();
  if (row === undefined) return [];
  const { key } = row;
  const hmac = await crypto.subtle.importKey(
    'raw',
    new Uint8Array(key),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const encoder = new TextEncoder();
  return Promise.all(
    held.map(async ({ address }) =>
      Array.from(
        new Uint8Array(await crypto.subtle.sign('HMAC', hmac, encoder.encode(address))),
        (byte) => byte.toString(16).padStart(2, '0'),
      ).join(''),
    ),
  );
}

/**
 * How many free write-ups an athlete has used (#3987): the
 * most of their account's own count and the count of each address they hold,
 * so an address an erased account used them under brings that count with it.
 */
async function freeWriteUpsUsed(
  db: Kysely<InstanceDatabase>,
  athleteId: string,
  addresses: readonly string[],
): Promise<number> {
  const own = await db
    .selectFrom('hosted_ai_free_write_ups')
    .select('used')
    .where('athlete_id', '=', athleteId)
    .executeTakeFirst();
  const byAddress =
    addresses.length === 0
      ? undefined
      : await db
          .selectFrom('hosted_ai_free_write_up_address')
          .select((eb) => eb.fn.max('used').as('used'))
          .where('address_hmac', 'in', addresses)
          .executeTakeFirst();
  return Math.max(own?.used ?? 0, byAddress?.used ?? 0);
}

/**
 * Raise the count of each address in `addresses` to at least `used`, inside
 * `trx` (#3987). Asked only with a count above zero, so an address that never
 * used a free write-up leaves no trace.
 */
async function raiseFreeWriteUpAddresses(
  trx: Transaction<InstanceDatabase>,
  addresses: readonly string[],
  used: number,
): Promise<void> {
  for (const address_hmac of addresses) {
    await trx
      .insertInto('hosted_ai_free_write_up_address')
      .values({ address_hmac, used })
      .onConflict((oc) =>
        oc.column('address_hmac').doUpdateSet({ used: sql`max(used, excluded.used)` }),
      )
      .execute();
  }
}

/**
 * What one admitted free write-up raised (#3987, migration 0065), kept on its
 * reservation as `free_write_up_raised`: the count it raised each row to
 * (`to`), by how much the account's own count went up, and each address's by
 * its HMAC. A release lowers exactly these rows and touches no other count.
 *
 * A raise past an inherited count carries that count with it, so the amount
 * can be above 1. A release lowers a row by the whole amount only while the
 * row still reads `to`; once a later admission has raised it past `to`, that
 * admission's count was built on this one's, and the release lowers it by 1,
 * so the inherited part stays (the Fable review of `b8bfa4059`, finding 2).
 *
 * ⚠️ **Accepted gap (#4299).** A count an erase carried onto the address
 * (`raiseFreeWriteUpAddresses`) is held at or past the `to` of an earlier
 * account's admission on that mailbox, and that account's releases then
 * lower it: the first by its whole amount when the row still reads its `to`,
 * the rest by 1 each. So a mailbox can win back the whole allowance, 3 of
 * the hosted 3, when the earlier account had all three open at the erase
 * and released them after. It needs one mailbox confirmed by two accounts in
 * turn, the first's jobs released after the second's erase. That equals the
 * three a second address already gains.
 * Closing it would mean recording which account raised each address row,
 * which puts an account beside the address's fingerprint, and the policy
 * says that row holds "not your account"; a carried floor without the
 * account errs the other way, keeping a count the released job inflated.
 * `sql-store.hosted-ai.test.ts` pins the gap at its bound.
 */
interface FreeWriteUpRaise {
  readonly to: number;
  readonly own: number;
  readonly addresses: Readonly<Record<string, number>>;
}

/**
 * Raise the account's own count and each address it holds to `to`, inside
 * `trx`, for an admitted free write-up (#3987), and say by how much each went
 * up. `to` is one more than the most of them, so every one goes up.
 */
async function raiseFreeWriteUps(
  trx: Transaction<InstanceDatabase>,
  athleteId: string,
  to: number,
): Promise<FreeWriteUpRaise> {
  const own = await trx
    .selectFrom('hosted_ai_free_write_ups')
    .select('used')
    .where('athlete_id', '=', athleteId)
    .executeTakeFirst();
  await trx
    .insertInto('hosted_ai_free_write_ups')
    .values({ athlete_id: athleteId, used: to })
    .onConflict((oc) => oc.column('athlete_id').doUpdateSet({ used: to }))
    .execute();
  const addresses: Record<string, number> = {};
  for (const address_hmac of await freeWriteUpAddresses(trx, athleteId, true)) {
    const row = await trx
      .selectFrom('hosted_ai_free_write_up_address')
      .select('used')
      .where('address_hmac', '=', address_hmac)
      .executeTakeFirst();
    await trx
      .insertInto('hosted_ai_free_write_up_address')
      .values({ address_hmac, used: to })
      .onConflict((oc) => oc.column('address_hmac').doUpdateSet({ used: to }))
      .execute();
    addresses[address_hmac] = to - (row?.used ?? 0);
  }
  return { to, own: to - (own?.used ?? 0), addresses };
}

/** The next sequence number of a job's stream, inside `trx`. */
/**
 * Settle one hosted-AI reservation inside `trx` (#3513): the reservation
 * leaves the month's `reserved`, what it spent joins `spent`, and the row
 * goes. `released` spends nothing and gives the rider's counter back.
 */
async function settleReservation(
  trx: Transaction<InstanceDatabase>,
  row: Selectable<HostedAiReservationTable>,
  settlement: HostedAiSettlement,
): Promise<void> {
  const spent =
    settlement === 'released'
      ? 0
      : settlement === 'worst-case'
        ? row.reserved
        : Math.max(0, Math.ceil(settlement.spent));
  await trx
    .updateTable('hosted_ai_month')
    .set({
      reserved: sql`max(0, reserved - ${row.reserved})`,
      spent: sql`spent + ${spent}`,
    })
    .where('month', '=', row.month)
    .execute();
  // A minute of the AI pacer or AI bots is not given back (#4004): another
  // call in the same minute may have been sent, and the minute counts once.
  if (settlement === 'released' && row.counter !== 'ride-minutes') {
    if (row.counter === 'free-write-ups') {
      // #3987: lower what this reservation's own admission raised, and
      // nothing else: not an address confirmed since, and still an address
      // cleared since. By what it raised it while the row still reads what
      // it raised it to, and by 1 once a later admission has raised it past
      // that (`FreeWriteUpRaise`). One admitted before migration 0065
      // recorded nothing and raised the account's count by one; `to: 0`
      // lowers it by one either way.
      const raised: FreeWriteUpRaise =
        row.free_write_up_raised === null
          ? { to: 0, own: 1, addresses: {} }
          : (JSON.parse(row.free_write_up_raised) as FreeWriteUpRaise);
      const lowered = (by: number) =>
        sql<number>`max(0, used - (case when used > ${raised.to} then 1 else ${by} end))`;
      await trx
        .updateTable('hosted_ai_free_write_ups')
        .set({ used: lowered(raised.own) })
        .where('athlete_id', '=', row.athlete_id)
        .execute();
      for (const [address_hmac, by] of Object.entries(raised.addresses)) {
        await trx
          .updateTable('hosted_ai_free_write_up_address')
          .set({ used: lowered(by) })
          .where('address_hmac', '=', address_hmac)
          .execute();
        // An address back at 0 never used one, so it leaves nothing.
        await trx
          .deleteFrom('hosted_ai_free_write_up_address')
          .where('address_hmac', '=', address_hmac)
          .where('used', '=', 0)
          .execute();
      }
    } else {
      const column = row.counter === 'write-ups' ? 'write_ups' : 're_plans';
      await trx
        .updateTable('hosted_ai_rider_month')
        .set({ [column]: sql`max(0, ${sql.ref(column)} - 1)` })
        .where('athlete_id', '=', row.athlete_id)
        .where('month', '=', row.month)
        .execute();
    }
  }
  await trx
    .deleteFrom('hosted_ai_reservation')
    .where('athlete_id', '=', row.athlete_id)
    .where('job_id', '=', row.job_id)
    .execute();
}

/** A URL's origin, as a consent stores one (`hosted-key.ts` §`hostedOriginOf`), or `undefined`. */
function originOf(url: string): string | undefined {
  try {
    return new URL(url).origin;
  } catch {
    return undefined;
  }
}

/**
 * A key's URL's origin exactly as `hosted-key.ts` §`hostedOriginOf` reads it
 * (#4250), which the store may not import: `undefined` for a URL that is not
 * `https:`, or that carries a user name, a password, a query or a fragment.
 * Stricter than {@link originOf}: where a consent is decided to be the shared
 * key's, a URL its use refuses must match no consent
 * (`sql-store.shared-key.test.ts` holds the two equal).
 */
export function hostedKeyOriginOf(text: string): string | undefined {
  let url: URL;
  try {
    url = new URL(text.trim());
  } catch {
    return undefined;
  }
  if (url.protocol !== 'https:' || url.username !== '' || url.password !== '') return undefined;
  if (url.hash !== '' || url.search !== '') return undefined;
  return url.origin;
}

/**
 * The masking list's sync item key: `analysis/masking-item.ts`
 * §`MASKING_ITEM_KEY`, which the store may not import
 * (`sql-store.shared-key.test.ts` holds the two equal).
 */
export const MASKING_SYNC_KEY = 'guard';

/**
 * #3512 (ADR 0105 D-6.2): the operator's key is leaving `origin`. Inside
 * `trx`, withdraw every consent naming it of every rider with no key of their
 * own (theirs was consent to the operator's service), and tombstone each such
 * rider's masking list, as every other withdrawal does (#1251, the owner's
 * ruling of 2026-10-26: the instance keeps no list for a rider who cannot use
 * it). A rider with a key of their own keeps both.
 */
async function withdrawOperatorOriginConsents(
  trx: Transaction<InstanceDatabase>,
  origin: string,
  now: number,
  scope: {
    /** Spared: the key's own athlete. */
    readonly except?: string;
    /** Only this athlete's (#3991: the key's former holder). */
    readonly only?: string;
    /** Only consents not given to the shared key (#3991). */
    readonly unshared?: true;
  } = {},
): Promise<number> {
  const { except, only } = scope;
  const withdrawn = await trx
    .selectFrom('athlete_hosted_consent')
    .select('athlete_id')
    .where('origin', '=', origin)
    .$if(except !== undefined, (query) => query.where('athlete_id', '!=', except as string))
    .$if(only !== undefined, (query) => query.where('athlete_id', '=', only as string))
    .$if(scope.unshared === true, (query) => query.where('shared', '=', 0))
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom('athlete_hosted_key')
            .select('athlete_hosted_key.athlete_id')
            .whereRef('athlete_hosted_key.athlete_id', '=', 'athlete_hosted_consent.athlete_id'),
        ),
      ),
    )
    .execute();
  for (const { athlete_id: athleteId } of withdrawn) {
    await trx
      .deleteFrom('athlete_hosted_consent')
      .where('athlete_id', '=', athleteId)
      .where('origin', '=', origin)
      .execute();
    await tombstoneMaskingList(trx, athleteId, now);
  }
  return withdrawn.length;
}

/** Tombstone `athleteId`'s masking list at `now`, as a rider's own withdrawal does (#1251). */
async function tombstoneMaskingList(
  trx: Transaction<InstanceDatabase>,
  athleteId: string,
  now: number,
): Promise<void> {
  const list = await trx
    .selectFrom('sync_item')
    .select('deleted_at')
    .where('athlete_id', '=', athleteId)
    .where('kind', '=', 'masking')
    .where('item_key', '=', MASKING_SYNC_KEY)
    .executeTakeFirst();
  if (list === undefined || list.deleted_at !== null) return;
  await replaceSyncRow(trx, {
    athleteId,
    kind: 'masking',
    key: MASKING_SYNC_KEY,
    digest: null,
    body: null,
    now,
    deletedAt: now,
  });
}

async function nextAnalysisSeq(trx: Transaction<InstanceDatabase>, jobId: string): Promise<number> {
  const last = await trx
    .selectFrom('analysis_event')
    .select((eb) => eb.fn.max<number | null>('seq').as('seq'))
    .where('job_id', '=', jobId)
    .executeTakeFirst();
  return Number(last?.seq ?? 0) + 1;
}

const inviteCodeFrom = (row: Selectable<InviteCodeTable>): InviteCode => ({
  codeSha256: row.code_sha256,
  athleteId: row.athlete_id,
  expiresAt: row.expires_at,
  usedAt: row.used_at,
});

const blockFrom = (row: Selectable<BlockTable>): Block => ({
  athleteId: row.athlete_id,
  blockedAthleteId: row.blocked_athlete_id,
  createdAt: row.created_at,
  handle: row.handle,
  shownName: row.shown_name,
  byId: row.by_id === 1,
});

const reportFrom = (row: Selectable<ReportTable>): Report => ({
  id: row.id,
  athleteId: row.athlete_id,
  targetAthleteId: row.target_athlete_id,
  reason: row.reason,
  createdAt: row.created_at,
  closedAt: row.closed_at,
  closedByAthleteId: row.closed_by_athlete_id,
  outcome: row.outcome,
  roomId: row.room_id,
  roomTick: row.room_tick,
  flag:
    row.flag_duration_seconds === null || row.flag_ceiling_watts_per_kilogram === null
      ? null
      : {
          durationSeconds: row.flag_duration_seconds,
          ceilingWattsPerKilogram: row.flag_ceiling_watts_per_kilogram,
        },
});

/** A stored notice's items: written by {@link SqlStore.putNotice} alone, as a JSON array of strings. */
function noticeItems(text: string): readonly string[] {
  const parsed: unknown = JSON.parse(text);
  return Array.isArray(parsed) ? parsed.filter((each) => typeof each === 'string') : [];
}

const noticeFrom = (
  row: Selectable<NoticeTable> & {
    readonly erased_at: number | null;
    readonly gave_name: NoticeErasureTable['gave_name'] | null;
    readonly gave_email: NoticeErasureTable['gave_email'] | null;
  },
): Notice => ({
  id: row.id,
  receivedAt: row.received_at,
  kind: row.kind,
  explanation: row.explanation,
  items: noticeItems(row.items),
  location: row.location,
  notifierName: row.notifier_name,
  notifierEmail: row.notifier_email,
  bonaFide: row.bona_fide === 1,
  erased:
    row.erased_at === null
      ? null
      : { at: row.erased_at, gaveName: row.gave_name === 1, gaveEmail: row.gave_email === 1 },
});

const statementFrom = (
  row: Selectable<StatementTable> & { readonly actor_athlete_id: string },
): Statement => ({
  logId: row.log_id,
  targetAthleteId: row.target_athlete_id,
  actorAthleteId: row.actor_athlete_id,
  restriction: row.restriction,
  facts: row.facts,
  decidedOn: row.decided_on,
  legalGround: row.legal_ground,
  termsGround: row.terms_ground,
  notifierNamed: row.notifier_named,
  moderatorConflict: row.moderator_conflict === 1,
  endsAt: row.ends_at,
  at: row.at,
});

const appealFrom = (row: Selectable<AppealTable>): Appeal => ({
  id: row.id,
  statementLogId: row.statement_log_id,
  appellantAthleteId: row.appellant_athlete_id,
  grounds: row.grounds,
  filedAt: row.filed_at,
  outcome: row.outcome,
  decision: row.decision,
  moderatorConflict: row.moderator_conflict === null ? null : row.moderator_conflict === 1,
  decidedAt: row.decided_at,
  decidedLogId: row.decided_log_id,
});

const noticeStepFrom = (row: Selectable<NoticeStepTable>): NoticeStep => ({
  id: row.id,
  noticeId: row.notice_id,
  step: row.step,
  actorAthleteId: row.actor_athlete_id,
  decision: row.decision,
  logId: row.log_id,
  at: row.at,
});

const moderationLogFrom = (row: Selectable<ModerationLogTable>): ModerationLogEntry => ({
  id: row.id,
  action: row.action as LoggedActionKind,
  actorAthleteId: row.actor_athlete_id,
  targetAthleteId: row.target_athlete_id,
  reportId: row.report_id,
  reason: row.reason,
  at: row.at,
  roomId: row.room_id,
});

/**
 * The operator log's columns that a route may answer (#5122, ADR 0130 D-6).
 * ⚠️ `passkey_id` is not one, and a later column is not until it is put here.
 */
const OPERATOR_LOG_COLUMNS = [
  'id',
  'at',
  'source',
  'actor_athlete_id',
  'action',
  'detail',
  'outcome',
] as const satisfies readonly (keyof OperatorLogTable)[];

const operatorLogFrom = (
  row: Pick<Selectable<OperatorLogTable>, (typeof OPERATOR_LOG_COLUMNS)[number]>,
): OperatorLogEntry => ({
  id: row.id,
  at: row.at,
  source: row.source,
  actorAthleteId: row.actor_athlete_id,
  action: row.action as OperatorAction,
  detail: row.detail,
  outcome: row.outcome,
});

const adminPasskeyFrom = (row: Selectable<AdminPasskeyTable>): AdminPasskeyRecord => ({
  id: row.id,
  credentialId: row.credential_id,
  rpId: row.rp_id,
  algorithm: row.algorithm,
  publicKey: row.public_key,
  signCount: row.sign_count,
  userHandle: row.user_handle,
  ownerKey: row.owner_key,
  label: row.label,
  listener: row.listener,
  enrolledAt: row.enrolled_at,
  lastUsedAt: row.last_used_at,
  confirmedAt: row.confirmed_at,
});

const adminSessionFrom = (row: Selectable<AdminSessionTable>): AdminSessionRecord => ({
  tokenSha256: row.token_sha256,
  athleteId: row.athlete_id,
  ownerKey: row.owner_key,
  listener: row.listener,
  strength: row.strength,
  csrfSha256: row.csrf_sha256,
  createdAt: row.created_at,
  lastSeenAt: row.last_seen_at,
  expiresAt: row.expires_at,
  passkeyAnsweredAt: row.passkey_answered_at,
});

/** Every column of a backup record, and whether a request was served by it (#2606). */
function backupRecordQuery(executor: Kysely<InstanceDatabase>) {
  return executor
    .selectFrom('backup_record')
    .selectAll('backup_record')
    .select((eb) =>
      eb
        .exists(
          eb
            .selectFrom('backup_request')
            .select('backup_request.id')
            .whereRef('backup_request.record_id', '=', 'backup_record.id'),
        )
        .as('requested'),
    );
}

const backupRecordFrom = (
  row: Selectable<BackupRecordTable> & { readonly requested: unknown },
): BackupRecord => ({
  id: row.id,
  at: row.at,
  outcome: row.outcome,
  error: row.error,
  snapshot: row.snapshot,
  rows: row.row_count,
  blobs: row.blob_count,
  databaseSha256: row.database_sha256,
  sizeBytes: row.size_bytes,
  offBox: row.off_box,
  removed: row.removed,
  backupsFreeBytes: row.backups_free_bytes,
  offBoxFreeBytes: row.off_box_free_bytes,
  intervalSeconds: row.interval_seconds,
  requested: Number(row.requested) === 1,
});

/**
 * What the store reports on the console's error stream when an operator
 * action's scrub could not be checkpointed (#2602): a fixed sentence, naming
 * no value. `console`, not `process`: this file names nothing of Node.
 */
export const SCRUB_CHECKPOINT_FAILED =
  'instance: the write-ahead log could not be checkpointed after an operator action’s scrub; the action’s outcome stands, and old page images may remain in the log until the next truncating checkpoint.';

/** Append one operator log entry through `executor`, answering its id (#2602). */
async function appendOperatorLog(
  executor: Kysely<InstanceDatabase>,
  entry: OperatorEntry,
  outcome: OperatorOutcome,
  detail: string | null,
  /** The passkey an admin sign-in used, and nothing else's (ADR 0130 D-6). */
  passkeyId: string | null = null,
): Promise<number> {
  const row = await executor
    .insertInto('operator_log')
    .values({
      at: entry.at,
      source: entry.actor.source,
      actor_athlete_id: 'athleteId' in entry.actor ? entry.actor.athleteId : null,
      action: entry.action,
      detail,
      outcome,
      passkey_id: passkeyId,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return row.id;
}

/**
 * `trx`, as a `Kysely` whose `transaction()` opens a SAVEPOINT inside it
 * rather than a transaction of its own (#2602): what an operator action's
 * change runs every store call on, so a call's own transaction keeps its
 * meaning — what it rolls back is rolled back — while everything it commits
 * waits on the operator action's one commit. Every other member is the
 * transaction's own, bound to it (Kysely's private fields need it as `this`).
 */
function savepointsIn(trx: Transaction<InstanceDatabase>): Kysely<InstanceDatabase> {
  let made = 0;
  const flattened: Kysely<InstanceDatabase> = new Proxy(trx, {
    get(target, key) {
      if (key === 'transaction') {
        return () => ({
          execute: async <T>(work: (inner: Kysely<InstanceDatabase>) => Promise<T>) => {
            made += 1;
            const name = sql.raw(`operator_change_${String(made)}`);
            await sql`savepoint ${name}`.execute(target);
            try {
              const result = await work(flattened);
              await sql`release ${name}`.execute(target);
              return result;
            } catch (error) {
              await sql`rollback to ${name}`.execute(target);
              await sql`release ${name}`.execute(target);
              throw error;
            }
          },
        });
      }
      const value: unknown = Reflect.get(target, key, target);
      return typeof value === 'function'
        ? (value as (...args: unknown[]) => unknown).bind(target)
        : value;
    },
  });
  return flattened;
}

const deviceKeyFrom = (row: Selectable<DeviceKeyTable>): DeviceKey => ({
  publicKey: row.public_key,
  athleteId: row.athlete_id,
  addedAt: row.added_at,
  revokedAt: row.revoked_at,
  lastUsedAt: row.last_used_at,
});

const recoveryCodeFrom = (row: Selectable<RecoveryCodeTable>): RecoveryCode => ({
  codeSha256: row.code_sha256,
  athleteId: row.athlete_id,
  createdAt: row.created_at,
  usedAt: row.used_at,
});

const linkCodeFrom = (row: Selectable<LinkCodeTable>): LinkCode => ({
  codeSha256: row.code_sha256,
  athleteId: row.athlete_id,
  mintedByKey: row.minted_by_key,
  expiresAt: row.expires_at,
  usedAt: row.used_at,
});

const displayNameChangeFrom = (row: Selectable<DisplayNameChangeTable>): DisplayNameChange => ({
  athleteId: row.athlete_id,
  previousName: row.previous_name,
  changedAt: row.changed_at,
});

const emailRecoveryTokenFrom = (row: Selectable<EmailRecoveryTokenTable>): EmailRecoveryToken => ({
  tokenSha256: row.token_sha256,
  athleteId: row.athlete_id,
  expiresAt: row.expires_at,
  usedAt: row.used_at,
  address: row.address,
});

const recoveryEmailFrom = (row: Selectable<RecoveryEmailTable>): RecoveryEmail => ({
  athleteId: row.athlete_id,
  address: row.address,
  confirmedAt: row.confirmed_at,
  boundByKey: row.bound_by_key,
});

const emailConfirmationFrom = (
  row: Selectable<RecoveryEmailConfirmationTable>,
): EmailConfirmation => ({
  tokenSha256: row.token_sha256,
  athleteId: row.athlete_id,
  address: row.address,
  expiresAt: row.expires_at,
  usedAt: row.used_at,
  requestedByKey: row.requested_by_key,
  supersededAt: row.superseded_at,
});

const accountChangeFrom = (row: Selectable<AccountChangeTable>): AccountChange => ({
  id: row.id,
  athleteId: row.athlete_id,
  at: row.at,
  kind: row.kind as AccountChangeKind,
  actorKey: row.actor_key,
  subjectKey: row.subject_key,
  via: row.via as KeyAddedVia | null,
  address: row.address,
});

const accountChangeMarkFrom = (row: Selectable<AccountChangeMarkTable>): AccountChangeMark => ({
  athleteId: row.athlete_id,
  deviceKey: row.device_key,
  acknowledgedThrough: row.acknowledged_through,
  acknowledgedAt: row.acknowledged_at,
});

/** One log entry, written in the transaction `trx` makes the change in (#1193). */
async function logAccountChange(
  trx: Transaction<InstanceDatabase>,
  change: Omit<AccountChange, 'id' | 'subjectKey' | 'via' | 'address'> &
    Partial<Pick<AccountChange, 'subjectKey' | 'via' | 'address'>>,
): Promise<void> {
  await trx
    .insertInto('account_change')
    .values({
      athlete_id: change.athleteId,
      at: change.at,
      kind: change.kind,
      actor_key: change.actorKey,
      subject_key: change.subjectKey ?? null,
      via: change.via ?? null,
      address: change.address ?? null,
    })
    .execute();
}

/**
 * Remove one of an athlete's addresses under the removal rule (#1194, ADR
 * 0047 D-8), in `trx`: the address unbound, every unredeemed token mailed to
 * it voided, every pending confirmation of it voided, `address_cleared`
 * logged by `actorKey`. A link code redeems no address, so none is voided.
 */
async function clearAddressIn(
  trx: Transaction<InstanceDatabase>,
  athleteId: string,
  address: string,
  at: number,
  actorKey: string,
): Promise<void> {
  await trx
    .deleteFrom('recovery_email')
    .where('athlete_id', '=', athleteId)
    .where('address', '=', address)
    .execute();
  await trx
    .updateTable('email_recovery_token')
    .set({ used_at: at })
    .where('athlete_id', '=', athleteId)
    .where('address', '=', address)
    .where('used_at', 'is', null)
    .execute();
  await trx
    .deleteFrom('recovery_email_confirmation')
    .where('athlete_id', '=', athleteId)
    .where('address', '=', address)
    .where('used_at', 'is', null)
    .execute();
  await logAccountChange(trx, { athleteId, at, kind: 'address_cleared', actorKey, address });
}

/**
 * Revoke one key and undo what it did and nothing else (#1193, #1194): its
 * sessions ended, the link codes it minted voided, its pending confirmation
 * cancelled, and every address it bound that is still HELD cleared under the
 * removal rule. An established address, and the recovery codes, are never
 * touched. `key_revoked` is logged by `actorKey` when the key was live.
 */
async function revokeKeyIn(
  trx: Transaction<InstanceDatabase>,
  athleteId: string,
  publicKey: string,
  at: number,
  actorKey: string,
  heldSince: number,
): Promise<void> {
  const before = await trx
    .selectFrom('device_key')
    .select('revoked_at')
    .where('athlete_id', '=', athleteId)
    .where('public_key', '=', publicKey)
    .executeTakeFirst();
  await trx
    .updateTable('device_key')
    .set({ revoked_at: sql<number>`coalesce(revoked_at, ${at})` })
    .where('athlete_id', '=', athleteId)
    .where('public_key', '=', publicKey)
    .execute();
  await trx
    .updateTable('session')
    .set({ revoked_at: sql<number>`coalesce(revoked_at, ${at})` })
    .where('athlete_id', '=', athleteId)
    .where('device_key', '=', publicKey)
    .execute();
  await trx
    .updateTable('link_code')
    .set({ used_at: sql<number>`coalesce(used_at, ${at})` })
    .where('athlete_id', '=', athleteId)
    .where('minted_by_key', '=', publicKey)
    .execute();
  // Its pending confirmation is cancelled (#1193); a spent one stays, as the
  // record that its token was used. The recovery codes are NOT touched,
  // whoever asks (ADR 0047 D-8, review H1).
  await trx
    .deleteFrom('recovery_email_confirmation')
    .where('athlete_id', '=', athleteId)
    .where('requested_by_key', '=', publicKey)
    .where('used_at', 'is', null)
    .execute();
  if (before?.revoked_at === null) {
    await logAccountChange(trx, {
      athleteId,
      at,
      kind: 'key_revoked',
      actorKey,
      subjectKey: publicKey,
    });
  }
  // Only a HELD address it bound (#1194): one past its hold may be the
  // rider's only way back, and is left alone whoever asks.
  const held = await trx
    .selectFrom('recovery_email')
    .select('address')
    .where('athlete_id', '=', athleteId)
    .where('bound_by_key', '=', publicKey)
    .where('confirmed_at', 'is not', null)
    .where('confirmed_at', '>', heldSince)
    .orderBy('address')
    .execute();
  for (const { address } of held) await clearAddressIn(trx, athleteId, address, at, actorKey);
}

/**
 * Void everything mailed or minted that could still add a key or bind an
 * address (#1194, the removal rule for the reset and *revoke every other
 * key*): every unredeemed recovery token, every pending confirmation and
 * every unredeemed link code.
 */
async function voidMailedAndMintedIn(
  trx: Transaction<InstanceDatabase>,
  athleteId: string,
  at: number,
): Promise<void> {
  await trx
    .updateTable('email_recovery_token')
    .set({ used_at: at })
    .where('athlete_id', '=', athleteId)
    .where('used_at', 'is', null)
    .execute();
  await trx
    .deleteFrom('recovery_email_confirmation')
    .where('athlete_id', '=', athleteId)
    .where('used_at', 'is', null)
    .execute();
  await trx
    .updateTable('link_code')
    .set({ used_at: at })
    .where('athlete_id', '=', athleteId)
    .where('used_at', 'is', null)
    .execute();
}

/**
 * The full reset's steps (#1194): every code replaced, every address cleared,
 * everything mailed or minted voided, `codes_replaced` logged by `actorKey`.
 */
async function resetIn(
  trx: Transaction<InstanceDatabase>,
  athleteId: string,
  at: number,
  actorKey: string,
  newCodeSha256s: readonly string[],
  /** A code `recover` has just SPENT, kept as the spent row it is (#3753); it recovers nothing. */
  keepSpent?: string,
): Promise<void> {
  let old = trx.deleteFrom('recovery_code').where('athlete_id', '=', athleteId);
  if (keepSpent !== undefined) {
    old = old.where((eb) => eb.or([eb('code_sha256', '!=', keepSpent), eb('used_at', 'is', null)]));
  }
  await old.execute();
  for (const codeSha256 of newCodeSha256s) {
    await trx
      .insertInto('recovery_code')
      .values({ code_sha256: codeSha256, athlete_id: athleteId, created_at: at, used_at: null })
      .execute();
  }
  await logAccountChange(trx, { athleteId, at, kind: 'codes_replaced', actorKey });
  const bound = await trx
    .selectFrom('recovery_email')
    .select('address')
    .where('athlete_id', '=', athleteId)
    .orderBy('address')
    .execute();
  for (const { address } of bound) await clearAddressIn(trx, athleteId, address, at, actorKey);
  await voidMailedAndMintedIn(trx, athleteId, at);
}

/** The code a `recover` spends, when its proof is a code: kept by its reset (#3753). */
function spentCodeOf(proof: RecoveryStepUp): string | undefined {
  return proof.kind === 'code' ? proof.codeSha256 : undefined;
}

/**
 * #3753: whether `recovery` is the device that made a reset by `recover` and
 * never saw its answer, asking again — answers the athlete, or `undefined`.
 * Every condition must hold, each read in `trx`:
 *
 * 1. the key is live, was added at or after `reissueSince`, and has never
 *    signed in — a device that had the answer signs in straight after it;
 * 2. `proof` is the very secret that added it, spent at the second the key
 *    was added. A key alone is not enough (ADR 0047 D-8). A code: the reset
 *    kept the spent code for this. A mailed token (#3795): the one whose
 *    `added_key` is this key, written by the `recover` that spent it — the
 *    reset voids every other outstanding token in the same second, so the
 *    time alone cannot tell the spent one from a voided one, and a voided
 *    one has no `added_key`;
 * 3. the account's log, from the key's own `key_added` on, holds a
 *    `codes_replaced` and nothing any other key did.
 */
async function unseenResetIn(
  trx: Transaction<InstanceDatabase>,
  recovery: Recovery,
): Promise<string | undefined> {
  const { publicKey, proof, reissueSince } = recovery;
  if (reissueSince === undefined || recovery.resetCodeSha256s === undefined) return undefined;
  const key = await trx
    .selectFrom('device_key')
    .selectAll()
    .where('public_key', '=', publicKey)
    .executeTakeFirst();
  if (
    key === undefined ||
    key.revoked_at !== null ||
    key.last_used_at !== null ||
    key.added_at < reissueSince
  ) {
    return undefined;
  }
  const athleteId = key.athlete_id;
  if (proof.kind === 'code') {
    const spent = await trx
      .selectFrom('recovery_code')
      .select('used_at')
      .where('athlete_id', '=', athleteId)
      .where('code_sha256', '=', proof.codeSha256)
      .executeTakeFirst();
    if (spent?.used_at !== key.added_at) return undefined;
  } else {
    // #3795: the token this key's `recover` spent, and no other. A token the
    // reset voided has the same `used_at`, and no `added_key`.
    const spent = await trx
      .selectFrom('email_recovery_token')
      .select(['used_at', 'added_key'])
      .where('athlete_id', '=', athleteId)
      .where('token_sha256', '=', proof.tokenSha256)
      .executeTakeFirst();
    if (spent?.added_key !== publicKey || spent.used_at !== key.added_at) return undefined;
  }
  const log = await trx
    .selectFrom('account_change')
    .select(['kind', 'actor_key', 'subject_key'])
    .where('athlete_id', '=', athleteId)
    .where('at', '>=', key.added_at)
    .orderBy('id')
    .execute();
  const added = log.findIndex(
    (entry) => entry.kind === 'key_added' && entry.subject_key === publicKey,
  );
  if (added < 0) return undefined;
  const since = log.slice(added);
  const unseen =
    since.every((entry) => entry.actor_key === publicKey) &&
    since.some((entry) => entry.kind === 'codes_replaced');
  return unseen ? athleteId : undefined;
}

/**
 * Spend a mailed token, then RE-CHECK its address (#1194, ADR 0047 D-8 item
 * 7): still bound to the token's athlete and past its hold, or `unbound`. The
 * token is spent either way. `athleteId` scopes the token to one athlete
 * where the caller knows who it is; `null` lets the token name them (`recover`).
 */
async function takeTokenIn(
  trx: Transaction<InstanceDatabase>,
  tokenSha256: string,
  athleteId: string | null,
  now: number,
  heldSince: number,
): Promise<
  | { readonly outcome: 'taken'; readonly athleteId: string; readonly address: string }
  | { readonly outcome: 'unknown' | 'used' | 'expired' | 'unbound' }
> {
  let query = trx
    .selectFrom('email_recovery_token')
    .selectAll()
    .where('token_sha256', '=', tokenSha256);
  if (athleteId !== null) query = query.where('athlete_id', '=', athleteId);
  const row = await query.executeTakeFirst();
  const outcome = outcomeOf(row, now);
  if (row === undefined || outcome === 'unknown') return { outcome: 'unknown' };
  if (outcome === 'expired') return { outcome };
  await trx
    .updateTable('email_recovery_token')
    .set({ used_at: sql<number>`coalesce(used_at, ${now})` })
    .where('token_sha256', '=', tokenSha256)
    .execute();
  // The address is asked BEFORE whether the token was spent: a token voided
  // by the removal of its address answers `unbound`, which is what happened
  // to it, rather than `used`, which did not.
  const address = row.address;
  const bound =
    address === null
      ? undefined
      : await trx
          .selectFrom('recovery_email')
          .select('confirmed_at')
          .where('athlete_id', '=', row.athlete_id)
          .where('address', '=', address)
          .executeTakeFirst();
  if (
    address === null ||
    bound === undefined ||
    !isEstablished({ confirmedAt: bound.confirmed_at }, heldSince)
  ) {
    return { outcome: 'unbound' };
  }
  if (outcome === 'used') return { outcome };
  return { outcome: 'taken', athleteId: row.athlete_id, address };
}

/** The step-up refusal a token's or a code's outcome is answered with. */
function stepUpRefusal(outcome: 'unknown' | 'used' | 'expired' | 'unbound'): StepUpRefusal {
  if (outcome === 'unbound') return 'address_unbound';
  if (outcome === 'used') return 'code_used';
  if (outcome === 'expired') return 'code_expired';
  return 'code_unknown';
}

/** A single-use row's outcome, from what was read before it was spent. */
function outcomeOf(
  row: { readonly used_at: number | null; readonly expires_at?: number } | undefined,
  now: number,
): 'unknown' | 'used' | 'expired' | 'spendable' {
  if (row === undefined) return 'unknown';
  if (row.used_at !== null) return 'used';
  if (row.expires_at !== undefined && now >= row.expires_at) return 'expired';
  return 'spendable';
}

const sessionFrom = (row: Selectable<SessionTable>): Session => ({
  tokenSha256: row.token_sha256,
  athleteId: row.athlete_id,
  deviceKey: row.device_key,
  expiresAt: row.expires_at,
  revokedAt: row.revoked_at,
  scope: row.scope,
});

const activityRecordFrom = (
  row: Omit<
    Selectable<ActivityRecordTable>,
    'may_be_raced' | 'race_route_sha256' | 'visibility' | 'file_bytes'
  > & {
    readonly visibility?: ActivityVisibility;
  },
): ActivityRecord => ({
  athleteId: row.athlete_id,
  contentSha256: row.content_sha256,
  signedRecord: row.signed_record,
  receivedAt: row.received_at,
  ...(row.visibility === undefined ? {} : { visibility: row.visibility }),
});

/**
 * **The choke point's rule as a SQL condition** (#68): may `viewerId` see the
 * athlete in the joined `athlete` row? For a read that returns many athletes'
 * rows in ONE statement — a leaderboard — where asking `moderation.ts`
 * §`canSee` once per row would be the N+1 #68's third criterion forbids.
 *
 * ⚠️ **It is `canSee`'s rule, not a second one**, and must stay so: the
 * viewer themselves; otherwise an active account (not awaiting approval, not
 * refused, #775), not suspended, and no block either way round (#83).
 * `segments/leaderboard.test.ts` holds the two together — every pair of its
 * riders asked of `canSee` and of a board — so a change to either that the
 * other does not make is a red test.
 */
export function seenBy(viewerId: string) {
  return sql<boolean>`(athlete.id = ${viewerId} or (
    athlete.registration_state = 'active'
    and athlete.suspended_at is null
    and not exists (
      select 1 from block
      where (block.athlete_id = ${viewerId} and block.blocked_athlete_id = athlete.id)
         or (block.athlete_id = athlete.id and block.blocked_athlete_id = ${viewerId}))))`;
}

const segmentEffortFrom = (
  row: Selectable<SegmentEffortTable> & { readonly flagged: number | bigint },
): SegmentEffortRow => ({
  id: row.id,
  athleteId: row.athlete_id,
  segmentId: row.segment_id,
  contentSha256: row.content_sha256,
  startedAt: row.started_at,
  elapsedSeconds: row.elapsed_seconds,
  visibility: row.visibility,
  excludedReason: row.excluded_reason,
  flagged: Number(row.flagged) === 1,
});

const publishedSegmentFrom = (
  row: Selectable<SegmentTable> & { readonly hazardous: number | bigint },
): PublishedSegment => ({
  id: row.id,
  athleteId: row.athlete_id,
  name: row.name,
  sport: row.sport,
  distanceMetres: row.distance_metres,
  definition: row.definition,
  createdAt: row.created_at,
  hazardous: Number(row.hazardous) === 1,
});

/**
 * #69: how many DIFFERENT riders must flag a segment hazardous before nothing
 * on it is ranked. One rider's flag cannot switch a board off for everyone, and
 * nothing yet reverses it (docs/leaderboard-integrity.md, "What is not built yet").
 */
export const HAZARD_FLAGGERS = 3;

/** #69: whether enough riders flagged the selected segment hazardous, as a column of the same read. */
const hazardousColumn =
  sql<number>`(select count(distinct segment_flag.athlete_id) from segment_flag where segment_flag.segment_id = segment.id and segment_flag.effort_id is null) >= ${HAZARD_FLAGGERS}`.as(
    'hazardous',
  );

/** #69: whether any rider flagged the selected effort, as a column of the same read. */
const flaggedColumn =
  sql<number>`exists (select 1 from segment_flag where segment_flag.segment_id = segment_effort.segment_id and segment_flag.subject_athlete_id = segment_effort.athlete_id and segment_flag.subject_content_sha256 = segment_effort.content_sha256)`.as(
    'flagged',
  );

const syncItemFrom = (row: Selectable<SyncItemTable>): SyncItem => ({
  seq: row.seq,
  athleteId: row.athlete_id,
  kind: row.kind,
  key: row.item_key,
  digest: row.digest,
  body: row.body,
  receivedAt: row.received_at,
  deletedAt: row.deleted_at,
});

/**
 * The `received_at` a new manifest row gets: now, or the newest one already
 * written if the clock has stepped back. So `(received_at, seq)` only grows in
 * the order rows are inserted, and a cursor a device holds can never have a
 * new row slip in behind it (#776). Global rather than per athlete, because
 * the clock is.
 */
async function nextReceivedAt(trx: Kysely<InstanceDatabase>, now: number): Promise<number> {
  const newest = await trx
    .selectFrom('sync_item')
    .select((eb) => eb.fn.max('received_at').as('newest'))
    .executeTakeFirst();
  return Math.max(now, newest?.newest ?? now);
}

/**
 * What one athlete's synced rides and items hold, in bytes (#4318): each held
 * ride's file (`0` while unmeasured) and signed record, and each live item's
 * body. Filtered on the athlete in both tables: another athlete's copy of the
 * same file is theirs, and counts against them alone.
 */
async function storedBytes(db: Kysely<InstanceDatabase>, athleteId: string): Promise<number> {
  const rides = await db
    .selectFrom('activity_record')
    .select(sql<number>`coalesce(sum(coalesce(file_bytes, 0) + length(signed_record)), 0)`.as('n'))
    .where('athlete_id', '=', athleteId)
    .executeTakeFirstOrThrow();
  const items = await db
    .selectFrom('sync_item')
    .select(sql<number>`coalesce(sum(length(body)), 0)`.as('n'))
    .where('athlete_id', '=', athleteId)
    .where('deleted_at', 'is', null)
    .executeTakeFirstOrThrow();
  return Number(rides.n) + Number(items.n);
}

/**
 * Insert a manifest row for an item, after removing whatever row it had. The
 * new `received_at` is taken BEFORE the old row goes, so removing the newest
 * row cannot lower it and put the new row behind a cursor already past the old.
 */
async function replaceSyncRow(
  trx: Kysely<InstanceDatabase>,
  row: {
    readonly athleteId: string;
    readonly kind: SyncKind;
    readonly key: string;
    readonly digest: string | null;
    readonly body: Uint8Array | null;
    readonly now: number;
    readonly deletedAt: number | null;
    readonly receivedAt?: number;
  },
): Promise<void> {
  const receivedAt = row.receivedAt ?? (await nextReceivedAt(trx, row.now));
  // The index is derived from the item (ADR 0040 D-1, D-10): whatever it was
  // cut from goes in the same transaction as the body it was cut from.
  for (const table of ['history_passage', 'history_source'] as const) {
    await trx
      .deleteFrom(table)
      .where('athlete_id', '=', row.athleteId)
      .where('source_kind', '=', row.kind)
      .where('source_key', '=', row.key)
      .execute();
  }
  await trx
    .deleteFrom('sync_item')
    .where('athlete_id', '=', row.athleteId)
    .where('kind', '=', row.kind)
    .where('item_key', '=', row.key)
    .execute();
  await trx
    .insertInto('sync_item')
    .values({
      athlete_id: row.athleteId,
      kind: row.kind,
      item_key: row.key,
      digest: row.digest,
      body: row.body,
      received_at: receivedAt,
      deleted_at: row.deletedAt,
    })
    .execute();
}

const roomFrom = (row: Selectable<RoomTable>): Room => ({
  id: row.id,
  kind: row.kind,
  visibility: row.visibility,
  routeSha256: row.route_sha256,
  physicsVersion: row.physics_version,
});

/**
 * An event's room that is over keeps no copy of its course's grades (#5130):
 * tens of kilobytes that nothing reads again, where a repeating event would
 * leave them every week. The event's own row has them for the next room.
 */
async function letGradesGo(db: Kysely<InstanceDatabase>, roomId: string): Promise<void> {
  await db.updateTable('room_course').set({ grades: '[]' }).where('room_id', '=', roomId).execute();
}

/** The events riders may see at `now` (#5129): see {@link SqlStore.listEvents}. */
const shownAt = (now: number) =>
  sql<boolean>`(((state in ('planned', 'moved') or could_not_start = 1) and ends_at > ${now}) or (state = 'cancelled' and starts_at > ${now}))`;

/** An event no room was ever made for (#5131). */
const neverOpened = sql<boolean>`not exists (select 1 from private_room where private_room.event_id = event.id)`;

const eventFrom = (
  row: Omit<Selectable<EventTable>, 'grades' | 'could_not_start'>,
): ListedEvent => ({
  id: row.id,
  name: row.name,
  kind: row.kind,
  state: row.state,
  startsAt: row.starts_at,
  endsAt: row.ends_at,
  laps: row.laps,
  minutes: row.minutes,
  course: row.course,
  routeSha256: row.route_sha256,
  loop: row.route_loop === 1,
  lengthMetres: row.length_metres,
  climbMetres: row.climb_metres,
  seats: row.seats,
  drafting: row.drafting === 1,
  createdAt: row.created_at,
});

const roomCourseFrom = (row: Selectable<RoomCourseTable>): RoomCourse => ({
  roomId: row.room_id,
  lengthMetres: row.length_metres,
  grades: JSON.parse(row.grades) as [number, number][],
  ridingPosition: row.riding_position,
  capacity: row.capacity,
  countdownMs: row.countdown_ms,
  rejoinWindowMs: row.rejoin_window_ms,
  drafting: row.drafting === 1,
  // Read by type, so a database rolled back past 0069 reads as full strength.
  draftStrengthPercent:
    typeof row.draft_strength_percent === 'number' ? row.draft_strength_percent : 100,
  // All three or none (0037's CHECK). Read by type, so a database rolled back
  // past 0037 — no such columns — reads as the room it was.
  ...(typeof row.lap_laps === 'number' &&
  typeof row.lap_items === 'number' &&
  typeof row.lap_seed === 'number'
    ? { lapRace: { laps: row.lap_laps, items: row.lap_items === 1, seed: row.lap_seed } }
    : {}),
  raceStartedAt: row.race_started_at,
  ...(row.finishers === null ? {} : { finishers: row.finishers }),
  ...(row.race_finished_at === null ? {} : { raceFinishedAt: row.race_finished_at }),
});

/** A lap race's three columns: all three set, or all three NULL for any other room (0037). */
const lapRaceColumns = (
  lapRace: LapRaceCourse | undefined,
): { lap_laps: number | null; lap_items: number | null; lap_seed: number | null } =>
  lapRace === undefined
    ? { lap_laps: null, lap_items: null, lap_seed: null }
    : { lap_laps: lapRace.laps, lap_items: lapRace.items ? 1 : 0, lap_seed: lapRace.seed };

const resultFrom = (row: Selectable<ResultTable>): Result => ({
  roomId: row.room_id,
  athleteId: row.athlete_id,
  finishMs: row.finish_ms,
  flags: row.flags,
  place: row.place,
  wattsPerKilogram: row.watts_per_kilogram,
  flaggedDurationsSeconds: JSON.parse(row.flagged_seconds) as number[],
});

const privateRoomFrom = (row: Selectable<PrivateRoomTable>): PrivateRoom => ({
  roomId: row.room_id,
  codeSha256: row.code_sha256,
  routeLoop: row.route_loop === 1,
  createdAt: row.created_at,
  closedAt: row.closed_at,
  startsAt: row.starts_at,
  builtInCourse: row.built_in_course,
  eventId: row.event_id,
});

/**
 * A moderator action's effect on its target, inside the action's transaction.
 * `false` when the athlete is not in a state the action applies to.
 */
async function applyToAthlete(
  trx: Transaction<InstanceDatabase>,
  action: ModerationAction,
  target: Selectable<AthleteTable>,
): Promise<boolean> {
  const at = action.at;
  const athlete = trx.updateTable('athlete').where('id', '=', target.id);
  switch (action.action) {
    case 'suspend': {
      if (target.suspended_at !== null) return false;
      await athlete.set({ suspended_at: at }).execute();
      // A suspension binds EVERY key at once (#775, ADR 0028 D-6.2): no session
      // the athlete holds outlives it, whichever device it was opened on.
      await trx
        .updateTable('session')
        .set({ revoked_at: sql<number>`coalesce(revoked_at, ${at})` })
        .where('athlete_id', '=', target.id)
        .execute();
      return true;
    }
    case 'unsuspend':
      if (target.suspended_at === null) return false;
      await athlete.set({ suspended_at: null }).execute();
      return true;
    case 'hide_display_name':
      if (target.display_name_hidden_at !== null) return false;
      await athlete.set({ display_name_hidden_at: at }).execute();
      return true;
    case 'approve_registration':
    case 'activate_moderator_key':
      if (target.registration_state !== 'pending') return false;
      await athlete.set({ registration_state: 'active', activated_at: at }).execute();
      return true;
    case 'refuse_registration':
      if (target.registration_state !== 'pending') return false;
      await athlete.set({ registration_state: 'refused' }).execute();
      // A rider awaiting approval holds a session to see how it went; a
      // refusal ends it, as a suspension does.
      await trx
        .updateTable('session')
        .set({ revoked_at: sql<number>`coalesce(revoked_at, ${at})` })
        .where('athlete_id', '=', target.id)
        .execute();
      return true;
    case 'remove_from_room':
    case 'host_remove_from_room': {
      // A removal names its room; one already made changes nothing (#789).
      if (action.roomId === undefined || action.roomId === null) return false;
      const removed = await trx
        .insertInto('room_removal')
        .values({ room_id: action.roomId, athlete_id: target.id, removed_at: at })
        .onConflict((conflict) => conflict.columns(['room_id', 'athlete_id']).doNothing())
        .executeTakeFirst();
      if ((removed.numInsertedOrUpdatedRows ?? 0n) === 0n) return false;
      // #5131 (ADR 0128 D-1.8): an event outlives its rooms, so a removal from
      // one of them is kept against the event too. The newest one stands.
      await trx
        .insertInto('event_removal')
        .columns(['athlete_id', 'event_id', 'removed_at', 'ends_at'])
        .expression((eb) =>
          eb
            .selectFrom('private_room')
            .innerJoin('event', 'event.id', 'private_room.event_id')
            .select([
              sql<string>`${target.id}`.as('athlete_id'),
              'event.id as event_id',
              sql<number>`${at}`.as('removed_at'),
              'event.ends_at as ends_at',
            ])
            .where('private_room.room_id', '=', action.roomId as string),
        )
        .onConflict((conflict) =>
          conflict.columns(['athlete_id', 'event_id']).doUpdateSet({ removed_at: at }),
        )
        .execute();
      return true;
    }
    case 'dismiss_report':
    case 'dismiss_own_report':
      return true;
    case 'hide_item':
      // An item is hidden by `hideItem`, which writes its own row; asked of
      // `moderate`, it changes nothing.
      return false;
  }
}

/** A vector as the index keeps it: little-endian `Float32` bytes. */
export function vectorBytes(vector: Float32Array): Uint8Array {
  const bytes = new Uint8Array(vector.length * 4);
  const view = new DataView(bytes.buffer);
  for (const [index, value] of vector.entries()) view.setFloat32(index * 4, value, true);
  return bytes;
}

/** Bytes back into a vector; a length that is not a whole number of floats is read as none. */
export function vectorFrom(bytes: Uint8Array): Float32Array {
  if (bytes.byteLength % 4 !== 0) return new Float32Array(0);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const vector = new Float32Array(bytes.byteLength / 4);
  for (let index = 0; index < vector.length; index += 1) {
    vector[index] = view.getFloat32(index * 4, true);
  }
  return vector;
}

/** The store over an already-migrated database. */
function instanceKeyValues(key: InstanceKeyRow) {
  return {
    key_id: key.keyId,
    role: key.role,
    public_key: key.publicKey,
    iv: key.iv,
    wrapped: key.wrapped,
    serial: key.serial,
    created_at: key.createdAt,
    superseded_at: key.supersededAt,
  };
}

function instanceKeyStatementValues(statement: InstanceKeyStatementRow) {
  return {
    key_id: statement.keyId,
    kind: statement.kind,
    issued_at: statement.issuedAt,
    not_after: statement.notAfter,
    body: statement.body,
    signature: statement.signature,
  };
}

export function createSqlStore(db: Kysely<InstanceDatabase>): SqlStore {
  return storeOver(db, undefined, { id: 0 });
}

/**
 * A store over `db`, or — `inside` given — over an operator action's
 * transaction (#2602, {@link SqlStore.recordOperatorAction}): there a scrub's
 * write-ahead-log checkpoint waits for the commit, which `inside.scrubbed`
 * asks for, and the store cannot be closed.
 *
 * `newestReport.id` is the highest report id this store has given a reader as
 * its mark (#5124). A `report`'s id is a plain `INTEGER PRIMARY KEY`, so SQLite gives
 * the newest row's id out again once an erasure has deleted that row, and a
 * reader that goes on from the last id it saw would pass the new report over.
 * `putReport` starts above this instead. In memory is enough: such a reader's
 * mark ({@link AlertMarks}) lives no longer than the store that gave it, and
 * the instance's one store files every report there is.
 */
function storeOver(
  db: Kysely<InstanceDatabase>,
  inside: { readonly scrubbed: () => void } | undefined,
  newestReport: { id: number },
): SqlStore {
  let queue: Promise<unknown> = Promise.resolve();
  function exclusive<T>(operation: () => Promise<T>): Promise<T> {
    const next = queue.then(operation, operation);
    queue = next.catch(() => undefined);
    return next;
  }

  /**
   * `operation` with SQLite's `secure_delete` on, so a deleted or replaced row
   * is overwritten with zeros in its page rather than left in a free one; then
   * the write-ahead log checkpointed and TRUNCATED, so the old page images it
   * held are gone too (#1097: a cleared hosted key's ciphertext). A checkpoint
   * another connection's open read holds back is not an error, and its result
   * row is not read: the old page images stay in the log until SQLite next
   * writes it over from its start (its own checkpoints are PASSIVE and never
   * truncate), or the last connection closes (`docs/operating-an-instance.md`).
   * With `busy_timeout` at 5 s that wait can hold this store's queue for up to
   * about 5 s — an erasure during an `operator backup`, say — which is accepted.
   * Inside {@link exclusive}, so no other statement on this connection runs
   * with the setting on.
   */
  async function scrubbing<T>(operation: () => Promise<T>): Promise<T> {
    await sql`pragma secure_delete = on`.execute(db);
    try {
      return await operation();
    } finally {
      await sql`pragma secure_delete = off`.execute(db);
      // Inside an operator action the old pages are still the transaction's:
      // the checkpoint is taken after its commit (#2602).
      if (inside === undefined) await sql`pragma wal_checkpoint(TRUNCATE)`.execute(db);
      else inside.scrubbed();
    }
  }

  return {
    putAthlete: (athlete) =>
      exclusive(async () => {
        await db
          .insertInto('athlete')
          .values({
            id: athlete.id,
            display_name: athlete.displayName,
            created_at: athlete.createdAt,
            registration_state: athlete.registrationState,
            activated_at: athlete.registrationState === 'active' ? athlete.createdAt : null,
          })
          .onConflict((conflict) =>
            conflict.column('id').doUpdateSet({
              display_name: athlete.displayName,
              registration_state: athlete.registrationState,
              // The first activation is kept; an account written active for
              // the first time here is active from when it was created.
              activated_at:
                athlete.registrationState === 'active'
                  ? sql<number>`coalesce(activated_at, ${athlete.createdAt})`
                  : sql<number | null>`activated_at`,
            }),
          )
          .execute();
      }),

    getAthlete: (athleteId) =>
      exclusive(async () => {
        const row = await db
          .selectFrom('athlete')
          .selectAll()
          .where('id', '=', athleteId)
          .executeTakeFirst();
        return row === undefined ? undefined : athleteFrom(row);
      }),

    putDeviceKey: (key, addition) =>
      exclusive(async () => {
        await db.transaction().execute(async (trx) => {
          const held = await trx
            .selectFrom('device_key')
            .select('athlete_id')
            .where('public_key', '=', key.publicKey)
            .executeTakeFirst();
          if (held !== undefined && held.athlete_id !== key.athleteId) {
            throw new OwnershipConflictError('That device key belongs to another athlete.');
          }
          await trx
            .insertInto('device_key')
            .values({
              public_key: key.publicKey,
              athlete_id: key.athleteId,
              added_at: key.addedAt,
              revoked_at: key.revokedAt,
            })
            .onConflict((conflict) =>
              conflict.column('public_key').doUpdateSet({
                // A revocation is never undone by a later put (#842's review).
                revoked_at: sql`coalesce(device_key.revoked_at, excluded.revoked_at)`,
              }),
            )
            .execute();
          if (addition !== undefined) {
            await logAccountChange(trx, {
              athleteId: key.athleteId,
              at: key.addedAt,
              kind: 'key_added',
              actorKey: addition.actorKey,
              subjectKey: key.publicKey,
              via: addition.via,
            });
          }
        });
      }),

    listDeviceKeys: (athleteId) =>
      exclusive(async () =>
        (
          await db
            .selectFrom('device_key')
            .selectAll()
            .where('athlete_id', '=', athleteId)
            .orderBy('public_key')
            .execute()
        ).map(deviceKeyFrom),
      ),

    findDeviceKey: (publicKey) =>
      exclusive(async () => {
        const row = await db
          .selectFrom('device_key')
          .selectAll()
          .where('public_key', '=', publicKey)
          .executeTakeFirst();
        return row === undefined ? undefined : deviceKeyFrom(row);
      }),

    touchDeviceKey: (athleteId, publicKey, at) =>
      exclusive(async () => {
        await db
          .updateTable('device_key')
          .set({ last_used_at: at })
          .where('athlete_id', '=', athleteId)
          .where('public_key', '=', publicKey)
          .execute();
      }),

    recordHybridDevice: (deviceKey, at, forgetUnheldBefore, prune = true) =>
      exclusive(async () => {
        const insert = (into: Kysely<InstanceDatabase>) =>
          into
            .insertInto('sealed_hybrid_device')
            .values({ device_key: deviceKey, first_at: at })
            .onConflict((conflict) => conflict.column('device_key').doNothing())
            .execute();
        if (!prune) {
          // #3950: the common case, a key that sealed `v: 2` here before, writes nothing.
          const recorded = await db
            .selectFrom('sealed_hybrid_device')
            .select('first_at')
            .where('device_key', '=', deviceKey)
            .executeTakeFirst();
          if (recorded === undefined) {
            await insert(db);
          } else if (recorded.first_at < forgetUnheldBefore) {
            // #3953: a row the next prune would forget is renewed, as the
            // prune's delete-then-insert would have renewed it.
            await db
              .updateTable('sealed_hybrid_device')
              .set({ first_at: at })
              .where('device_key', '=', deviceKey)
              .execute();
          }
          return;
        }
        await db.transaction().execute(async (trx) => {
          await trx
            .deleteFrom('sealed_hybrid_device')
            .where('first_at', '<', forgetUnheldBefore)
            .where('device_key', 'not in', (eb) =>
              eb.selectFrom('device_key').select('public_key').where('revoked_at', 'is', null),
            )
            .execute();
          await insert(trx);
        });
      }),

    sealedHybridBefore: (deviceKey) =>
      exclusive(async () => {
        const row = await db
          .selectFrom('sealed_hybrid_device')
          .select('device_key')
          .where('device_key', '=', deviceKey)
          .executeTakeFirst();
        return row !== undefined;
      }),

    recordSealedRequest: (encSha256, at, forgetBefore) =>
      exclusive(async () => {
        await db.deleteFrom('sealed_replay').where('seen_at', '<', forgetBefore).execute();
        const inserted = await db
          .insertInto('sealed_replay')
          .values({ enc_sha256: encSha256, seen_at: at })
          .onConflict((conflict) => conflict.column('enc_sha256').doNothing())
          .returning('enc_sha256')
          .executeTakeFirst();
        return inserted === undefined ? 'replayed' : 'recorded';
      }),

    revokeDeviceKey: (athleteId, publicKey, at, recoveryCodeSha256, actorKey, heldSince) =>
      exclusive(() =>
        db.transaction().execute(async (trx): Promise<RevokeOutcome> => {
          const keys = await trx
            .selectFrom('device_key')
            .select(['public_key', 'revoked_at'])
            .where('athlete_id', '=', athleteId)
            .execute();
          const target = keys.find((key) => key.public_key === publicKey);
          if (target === undefined) return 'not_found';
          const live = keys.filter((key) => key.revoked_at === null);
          if (target.revoked_at === null && live.length === 1) {
            // The last key: only with a code that would let the athlete back
            // in. Checked in this transaction and not spent (#867).
            const held =
              recoveryCodeSha256 === null
                ? undefined
                : await trx
                    .selectFrom('recovery_code')
                    .select('code_sha256')
                    .where('athlete_id', '=', athleteId)
                    .where('code_sha256', '=', recoveryCodeSha256)
                    .where('used_at', 'is', null)
                    .executeTakeFirst();
            if (held === undefined) return 'last_device';
          }
          await revokeKeyIn(trx, athleteId, publicKey, at, actorKey, heldSince);
          return 'revoked';
        }),
      ),

    registerAthlete: (registration) =>
      exclusive(() =>
        db.transaction().execute(async (trx) => {
          const { athlete, key } = registration;
          if (key.athleteId !== athlete.id) {
            throw new OwnershipConflictError('A first key must be its own athlete’s.');
          }
          if (registration.inviteCodeSha256 !== undefined) {
            const invite = await trx
              .selectFrom('invite_code')
              .selectAll()
              .where('code_sha256', '=', registration.inviteCodeSha256)
              .executeTakeFirst();
            const outcome = outcomeOf(invite, athlete.createdAt);
            if (outcome !== 'spendable') throw new InviteRefusedError(outcome);
            await trx
              .updateTable('invite_code')
              .set({ used_at: athlete.createdAt })
              .where('code_sha256', '=', registration.inviteCodeSha256)
              .execute();
          }
          const held = await trx
            .selectFrom('device_key')
            .select('athlete_id')
            .where('public_key', '=', key.publicKey)
            .executeTakeFirst();
          if (held !== undefined) {
            throw new OwnershipConflictError('That device key belongs to another athlete.');
          }
          await trx
            .insertInto('athlete')
            .values({
              id: athlete.id,
              display_name: athlete.displayName,
              created_at: athlete.createdAt,
              registration_state: athlete.registrationState,
              adult_confirmed_at: registration.adultConfirmedAt ?? null,
              activated_at: athlete.registrationState === 'active' ? athlete.createdAt : null,
              load_run_at: registration.loadRunAt ?? null,
              health_data_consented_at: registration.healthDataConsentedAt ?? null,
              health_data_consent_version: registration.healthDataConsentVersion ?? null,
            })
            .execute();
          if (registration.username !== undefined) {
            // Checked in the transaction that writes, so two sign-ups for one
            // name at once cannot both have it (#3509).
            const holder = await trx
              .selectFrom('athlete_username')
              .select('athlete_id')
              .where('username', '=', registration.username)
              .executeTakeFirst();
            if (holder !== undefined) throw new UsernameTakenError();
            await trx
              .insertInto('athlete_username')
              .values({
                athlete_id: athlete.id,
                username: registration.username,
                set_at: athlete.createdAt,
              })
              .execute();
          }
          await trx
            .insertInto('device_key')
            .values({
              public_key: key.publicKey,
              athlete_id: key.athleteId,
              added_at: key.addedAt,
              revoked_at: key.revokedAt,
            })
            .execute();
          for (const codeSha256 of registration.recoveryCodeSha256s) {
            await trx
              .insertInto('recovery_code')
              .values({
                code_sha256: codeSha256,
                athlete_id: athlete.id,
                created_at: athlete.createdAt,
                used_at: null,
              })
              .execute();
          }
          const confirmation = registration.recoveryEmailConfirmation;
          if (confirmation !== undefined) {
            // A confirmation, never a binding (#865): see `Registration`.
            await trx
              .insertInto('recovery_email_confirmation')
              .values({
                token_sha256: confirmation.tokenSha256,
                athlete_id: athlete.id,
                address: confirmation.address,
                expires_at: confirmation.expiresAt,
                used_at: null,
                requested_by_key: key.publicKey,
              })
              .execute();
          }
        }),
      ),

    accountDetails: async (athleteId) => {
      const username = await db
        .selectFrom('athlete_username')
        .select('username')
        .where('athlete_id', '=', athleteId)
        .executeTakeFirst();
      const athlete = await db
        .selectFrom('athlete')
        .select(['health_data_consented_at', 'health_data_consent_version'])
        .where('id', '=', athleteId)
        .executeTakeFirst();
      return {
        username: username?.username ?? null,
        healthDataConsentedAt: athlete?.health_data_consented_at ?? null,
        healthDataConsentVersion: athlete?.health_data_consent_version ?? null,
      };
    },

    agreeToHealthData: (athleteId, version, at, supersedes) =>
      exclusive(() =>
        db.transaction().execute(async (trx) => {
          const athlete = await trx
            .selectFrom('athlete')
            .select(['health_data_consented_at', 'health_data_consent_version'])
            .where('id', '=', athleteId)
            .executeTakeFirst();
          if (athlete === undefined) return 'not_found';
          const consentedAt = athlete.health_data_consented_at;
          if (consentedAt !== null) {
            if (!supersedes(athlete.health_data_consent_version)) return 'kept';
            await trx
              .insertInto('earlier_health_data_consent')
              .values({
                athlete_id: athleteId,
                version: athlete.health_data_consent_version,
                consented_at: consentedAt,
                superseded_at: at,
              })
              .execute();
          }
          await trx
            .updateTable('athlete')
            .set({ health_data_consented_at: at, health_data_consent_version: version })
            .where('id', '=', athleteId)
            .execute();
          return 'recorded';
        }),
      ),

    listEarlierHealthDataConsents: async (athleteId) =>
      (
        await db
          .selectFrom('earlier_health_data_consent')
          .select(['athlete_id', 'version', 'consented_at', 'superseded_at'])
          .where('athlete_id', '=', athleteId)
          .orderBy('id')
          .execute()
      ).map((row) => ({
        athleteId: row.athlete_id,
        version: row.version,
        consentedAt: row.consented_at,
        supersededAt: row.superseded_at,
      })),

    findAthleteByUsername: async (username) =>
      (
        await db
          .selectFrom('athlete_username')
          .select('athlete_id')
          .where('username', '=', username)
          .executeTakeFirst()
      )?.athlete_id,

    setUsername: (athleteId, username, at, actorKey) =>
      exclusive(() =>
        db.transaction().execute(async (trx): Promise<SetUsernameOutcome> => {
          const athlete = await trx
            .selectFrom('athlete')
            .select('id')
            .where('id', '=', athleteId)
            .executeTakeFirst();
          if (athlete === undefined) return 'not_found';
          const holder = await trx
            .selectFrom('athlete_username')
            .select('athlete_id')
            .where('username', '=', username)
            .executeTakeFirst();
          if (holder !== undefined && holder.athlete_id !== athleteId) return 'taken';
          // Already this athlete's name: nothing changes, so nothing is logged.
          if (holder !== undefined) return 'unchanged';
          // #3931: a sign-in name changed is an account-security change.
          await logAccountChange(trx, { athleteId, at, kind: 'username_set', actorKey });
          await trx
            .insertInto('athlete_username')
            .values({ athlete_id: athleteId, username, set_at: at })
            .onConflict((conflict) =>
              conflict.column('athlete_id').doUpdateSet({ username, set_at: at }),
            )
            .execute();
          return 'set';
        }),
      ),

    putBillingToken: (token) =>
      exclusive(async () => {
        await db
          .insertInto('billing_token')
          .values({
            token_sha256: token.tokenSha256,
            athlete_id: token.athleteId,
            address: token.address,
            expires_at: token.expiresAt,
            used_at: null,
          })
          .execute();
      }),

    redeemBillingToken: (tokenSha256, at, heldSince, session) =>
      exclusive(() =>
        db.transaction().execute(async (trx) => {
          const row = await trx
            .selectFrom('billing_token')
            .selectAll()
            .where('token_sha256', '=', tokenSha256)
            .executeTakeFirst();
          const outcome = outcomeOf(row, at);
          if (outcome !== 'spendable' || row === undefined) {
            return { outcome: outcome === 'spendable' ? 'unknown' : outcome } as const;
          }
          await trx
            .updateTable('billing_token')
            .set({ used_at: at })
            .where('token_sha256', '=', tokenSha256)
            .execute();
          const bound = await trx
            .selectFrom('recovery_email')
            .select('confirmed_at')
            .where('athlete_id', '=', row.athlete_id)
            .where('address', '=', row.address)
            .executeTakeFirst();
          if (
            bound === undefined ||
            !isEstablished({ confirmedAt: bound.confirmed_at }, heldSince)
          ) {
            return { outcome: 'unbound' } as const;
          }
          await trx
            .insertInto('billing_session')
            .values({
              token_sha256: session.tokenSha256,
              athlete_id: row.athlete_id,
              expires_at: session.expiresAt,
              address: row.address,
            })
            .execute();
          return { outcome: 'taken', athleteId: row.athlete_id } as const;
        }),
      ),

    findBillingSession: async (tokenSha256, at, heldSince) => {
      // Inner joins: a session whose athlete is gone, or whose address is no
      // longer bound to that athlete (or is NULL), finds no row.
      const row = await db
        .selectFrom('billing_session')
        .innerJoin('athlete', 'athlete.id', 'billing_session.athlete_id')
        .innerJoin('recovery_email', (join) =>
          join
            .onRef('recovery_email.athlete_id', '=', 'billing_session.athlete_id')
            .onRef('recovery_email.address', '=', 'billing_session.address'),
        )
        .select([
          'billing_session.token_sha256',
          'billing_session.athlete_id',
          'billing_session.expires_at',
          'athlete.suspended_at',
          'athlete.registration_state',
          'recovery_email.confirmed_at',
        ])
        .where('billing_session.token_sha256', '=', tokenSha256)
        .executeTakeFirst();
      if (
        row === undefined ||
        row.expires_at <= at ||
        row.suspended_at !== null ||
        // As `identity.ts` §`authenticate` reads a session (#3942): a refused
        // registration has no standing, so its billing session ends with it.
        (row.registration_state !== 'active' && row.registration_state !== 'pending') ||
        !isEstablished({ confirmedAt: row.confirmed_at }, heldSince)
      ) {
        return undefined;
      }
      return {
        tokenSha256: row.token_sha256,
        athleteId: row.athlete_id,
        expiresAt: row.expires_at,
      };
    },

    putChallenge: (challenge) =>
      exclusive(async () => {
        await db
          .insertInto('auth_challenge')
          .values({
            nonce: challenge.nonce,
            public_key: challenge.publicKey,
            expires_at: challenge.expiresAt,
            used_at: null,
          })
          .execute();
      }),

    takeChallenge: (nonce, now) =>
      exclusive(() =>
        db.transaction().execute(async (trx) => {
          const row = await trx
            .selectFrom('auth_challenge')
            .selectAll()
            .where('nonce', '=', nonce)
            .executeTakeFirst();
          const outcome = outcomeOf(row, now);
          if (outcome !== 'spendable' || row === undefined) {
            return { outcome: outcome === 'spendable' ? 'unknown' : outcome } as const;
          }
          await trx
            .updateTable('auth_challenge')
            .set({ used_at: now })
            .where('nonce', '=', nonce)
            .execute();
          return { outcome: 'taken', publicKey: row.public_key } as const;
        }),
      ),

    pruneChallenges: (before) =>
      exclusive(async () => {
        const deleted = await db
          .deleteFrom('auth_challenge')
          .where('expires_at', '<', before)
          .executeTakeFirst();
        return Number(deleted.numDeletedRows);
      }),

    listRecoveryCodes: (athleteId) =>
      exclusive(async () =>
        (
          await db
            .selectFrom('recovery_code')
            .selectAll()
            .where('athlete_id', '=', athleteId)
            .orderBy('code_sha256')
            .execute()
        ).map(recoveryCodeFrom),
      ),

    hasRecoveryCode: (athleteId, codeSha256) =>
      exclusive(
        async () =>
          (await db
            .selectFrom('recovery_code')
            .select('code_sha256')
            .where('athlete_id', '=', athleteId)
            .where('code_sha256', '=', codeSha256)
            .where('used_at', 'is', null)
            .executeTakeFirst()) !== undefined,
      ),

    findRecoveryCode: (codeSha256) =>
      exclusive(async () => {
        const row = await db
          .selectFrom('recovery_code')
          .selectAll()
          .where('code_sha256', '=', codeSha256)
          .executeTakeFirst();
        return row === undefined ? undefined : recoveryCodeFrom(row);
      }),

    takeRecoveryCode: (codeSha256, now) =>
      exclusive(() =>
        db.transaction().execute(async (trx) => {
          const row = await trx
            .selectFrom('recovery_code')
            .selectAll()
            .where('code_sha256', '=', codeSha256)
            .executeTakeFirst();
          const outcome = outcomeOf(row, now);
          if (outcome !== 'spendable' || row === undefined) {
            return { outcome: outcome === 'spendable' ? 'unknown' : outcome } as const;
          }
          await trx
            .updateTable('recovery_code')
            .set({ used_at: now })
            .where('code_sha256', '=', codeSha256)
            .execute();
          return { outcome: 'taken', athleteId: row.athlete_id } as const;
        }),
      ),

    putLinkCode: (code, at) =>
      exclusive(async () => {
        await db.transaction().execute(async (trx) => {
          await trx
            .insertInto('link_code')
            .values({
              code_sha256: code.codeSha256,
              athlete_id: code.athleteId,
              minted_by_key: code.mintedByKey,
              expires_at: code.expiresAt,
              used_at: null,
            })
            .execute();
          await logAccountChange(trx, {
            athleteId: code.athleteId,
            at,
            kind: 'link_code_minted',
            actorKey: code.mintedByKey,
          });
        });
      }),

    listLinkCodes: (athleteId) =>
      exclusive(async () =>
        (
          await db
            .selectFrom('link_code')
            .selectAll()
            .where('athlete_id', '=', athleteId)
            .orderBy('code_sha256')
            .execute()
        ).map(linkCodeFrom),
      ),

    takeLinkCode: (codeSha256, now) =>
      exclusive(() =>
        db.transaction().execute(async (trx) => {
          const row = await trx
            .selectFrom('link_code')
            .selectAll()
            .where('code_sha256', '=', codeSha256)
            .executeTakeFirst();
          const outcome = outcomeOf(row, now);
          if (outcome !== 'spendable' || row === undefined) {
            return { outcome: outcome === 'spendable' ? 'unknown' : outcome } as const;
          }
          await trx
            .updateTable('link_code')
            .set({ used_at: now })
            .where('code_sha256', '=', codeSha256)
            .execute();
          return {
            outcome: 'taken',
            athleteId: row.athlete_id,
            mintedByKey: row.minted_by_key,
          } as const;
        }),
      ),

    renameAthlete: (athleteId, name, at, limit) =>
      exclusive(() =>
        db.transaction().execute(async (trx): Promise<RenameOutcome> => {
          const row = await trx
            .selectFrom('athlete')
            .select(['display_name', 'display_name_hidden_at'])
            .where('id', '=', athleteId)
            .executeTakeFirst();
          if (row === undefined) return 'not_found';
          // Counted in the transaction that writes (#867).
          const recent = await trx
            .selectFrom('display_name_change')
            .select((eb) => eb.fn.countAll<number>().as('n'))
            .where('athlete_id', '=', athleteId)
            .where('changed_at', '>', at - limit.windowSeconds)
            .executeTakeFirstOrThrow();
          if (Number(recent.n) >= limit.count) return 'rate_limited';
          await trx
            .insertInto('display_name_change')
            .values({ athlete_id: athleteId, previous_name: row.display_name, changed_at: at })
            .execute();
          await trx
            .updateTable('athlete')
            // A new name is new content: a moderator's hide was of the old one
            // (#83). The SAME name is not new, and stays hidden (#891's review).
            .set({
              display_name: name,
              display_name_hidden_at: name === row.display_name ? row.display_name_hidden_at : null,
            })
            .where('id', '=', athleteId)
            .execute();
          return 'renamed';
        }),
      ),

    listDisplayNameChanges: (athleteId) =>
      exclusive(async () =>
        (
          await db
            .selectFrom('display_name_change')
            .selectAll()
            .where('athlete_id', '=', athleteId)
            .orderBy('changed_at')
            .orderBy('id')
            .execute()
        ).map(displayNameChangeFrom),
      ),

    listRecoveryEmails: (athleteId) =>
      exclusive(async () =>
        (
          await db
            .selectFrom('recovery_email')
            .selectAll()
            .where('athlete_id', '=', athleteId)
            // An address from before migration 0019 (no time) first, then by
            // when each was bound.
            .orderBy(sql`confirmed_at is not null`)
            .orderBy('confirmed_at')
            .orderBy('address')
            .execute()
        ).map(recoveryEmailFrom),
      ),

    putEmailConfirmation: (confirmation) =>
      exclusive(() =>
        db.transaction().execute(async (trx) => {
          // One pending confirmation per KEY (#1194, D-8 item 3): another
          // key's is left where it is. A row from before migration 0018 has
          // no key and is replaced by nothing.
          if (confirmation.requestedByKey !== null) {
            await trx
              .deleteFrom('recovery_email_confirmation')
              .where('athlete_id', '=', confirmation.athleteId)
              .where('requested_by_key', '=', confirmation.requestedByKey)
              .where('used_at', 'is', null)
              .execute();
          }
          await trx
            .insertInto('recovery_email_confirmation')
            .values({
              token_sha256: confirmation.tokenSha256,
              athlete_id: confirmation.athleteId,
              address: confirmation.address,
              expires_at: confirmation.expiresAt,
              used_at: null,
              requested_by_key: confirmation.requestedByKey,
            })
            .execute();
        }),
      ),

    listEmailConfirmations: (athleteId) =>
      exclusive(async () =>
        (
          await db
            .selectFrom('recovery_email_confirmation')
            .selectAll()
            .where('athlete_id', '=', athleteId)
            .orderBy('token_sha256')
            .execute()
        ).map(emailConfirmationFrom),
      ),

    confirmRecoveryEmail: (athleteId, tokenSha256, now, confirmingKey, addressLimit) =>
      exclusive(() =>
        db.transaction().execute(async (trx): Promise<ConfirmOutcome> => {
          // 1. Take the confirmation. One that another key's confirmation of
          // the same address superseded is told apart from an unknown code.
          const row = await trx
            .selectFrom('recovery_email_confirmation')
            .selectAll()
            .where('athlete_id', '=', athleteId)
            .where('token_sha256', '=', tokenSha256)
            .executeTakeFirst();
          if (row?.superseded_at != null) return { outcome: 'superseded' };
          const outcome = outcomeOf(row, now);
          if (outcome !== 'spendable' || row === undefined) {
            return { outcome: outcome === 'spendable' ? 'unknown' : outcome };
          }
          // 2. Another athlete holds the address: 0004's unique constraint
          // on the address stays (review K5).
          const holder = await trx
            .selectFrom('recovery_email')
            .select('athlete_id')
            .where('address', '=', row.address)
            .executeTakeFirst();
          if (holder !== undefined && holder.athlete_id !== row.athlete_id) {
            return { outcome: 'held' };
          }
          // 3 before 4 (review K4): an address already bound to this athlete
          // is never counted against the limit, so re-confirming it is the
          // no-op success whatever is bound beside it.
          const alreadyBound = holder !== undefined;
          if (!alreadyBound) {
            const count = await trx
              .selectFrom('recovery_email')
              .select((eb) => eb.fn.countAll<number>().as('n'))
              .where('athlete_id', '=', row.athlete_id)
              .executeTakeFirstOrThrow();
            if (Number(count.n) >= addressLimit) return { outcome: 'limit' };
          }
          // 5. Added, held, beside whatever is bound. The binder is the key
          // that GAVE the address, not the key that typed the code (D-8 item
          // 6). DO NOTHING on conflict: only a row this inserted is held,
          // logged and supersedes the others — an upsert would re-hold the
          // rider's own address under whichever key gave it.
          const binder = row.requested_by_key ?? confirmingKey;
          const inserted = await trx
            .insertInto('recovery_email')
            .values({
              athlete_id: row.athlete_id,
              address: row.address,
              confirmed_at: now,
              bound_by_key: binder,
            })
            .onConflict((conflict) => conflict.columns(['athlete_id', 'address']).doNothing())
            .returning('address')
            .executeTakeFirst();
          await trx
            .updateTable('recovery_email_confirmation')
            .set({ used_at: now })
            .where('token_sha256', '=', tokenSha256)
            .execute();
          if (inserted !== undefined) {
            await logAccountChange(trx, {
              athleteId: row.athlete_id,
              at: now,
              kind: 'address_added',
              actorKey: binder,
              address: row.address,
            });
            // The first taken wins (D-8 item 8): every other pending
            // confirmation of this address, whichever key gave it, is spent.
            await trx
              .updateTable('recovery_email_confirmation')
              .set({ used_at: now, superseded_at: now })
              .where('athlete_id', '=', row.athlete_id)
              .where('address', '=', row.address)
              .where('used_at', 'is', null)
              .execute();
          }
          return { outcome: 'taken', athleteId: row.athlete_id, added: inserted !== undefined };
        }),
      ),

    clearRecoveryEmail: ({ athleteId, address, at, actorKey, heldSince, proof }) =>
      exclusive(() =>
        db.transaction().execute(async (trx): Promise<ClearOutcome> => {
          const row = await trx
            .selectFrom('recovery_email')
            .selectAll()
            .where('athlete_id', '=', athleteId)
            .where('address', '=', address)
            .executeTakeFirst();
          if (row === undefined) return 'not_found';
          if (!isEstablished({ confirmedAt: row.confirmed_at }, heldSince)) {
            // A HELD address goes only for the key that bound it.
            if (row.bound_by_key !== actorKey) return 'step_up_required';
          } else if (proof === null) {
            return 'step_up_required';
          } else if (proof.kind === 'code') {
            // Checked and not spent, as for the last key and the erase step-up.
            const code = await trx
              .selectFrom('recovery_code')
              .select('code_sha256')
              .where('athlete_id', '=', athleteId)
              .where('code_sha256', '=', proof.codeSha256)
              .where('used_at', 'is', null)
              .executeTakeFirst();
            if (code === undefined) return 'code_unknown';
          } else {
            // A token mailed to THAT address, not another of the athlete's —
            // asked before it is spent, so a wrong-address press costs nothing.
            const mailedTo = await trx
              .selectFrom('email_recovery_token')
              .select('address')
              .where('token_sha256', '=', proof.tokenSha256)
              .where('athlete_id', '=', athleteId)
              .executeTakeFirst();
            if (mailedTo !== undefined && mailedTo.address !== address) return 'address_unbound';
            const taken = await takeTokenIn(trx, proof.tokenSha256, athleteId, at, heldSince);
            if (taken.outcome !== 'taken') return stepUpRefusal(taken.outcome);
            if (taken.address !== address) return 'address_unbound';
          }
          await clearAddressIn(trx, athleteId, address, at, actorKey);
          return 'cleared';
        }),
      ),

    resetRecovery: ({ athleteId, at, actorKey, heldSince, proof, newCodeSha256s }) =>
      exclusive(() =>
        db.transaction().execute(async (trx): Promise<ResetOutcome> => {
          if (proof.kind === 'code') {
            const code = await trx
              .selectFrom('recovery_code')
              .select('code_sha256')
              .where('athlete_id', '=', athleteId)
              .where('code_sha256', '=', proof.codeSha256)
              .where('used_at', 'is', null)
              .executeTakeFirst();
            if (code === undefined) return 'code_unknown';
          } else {
            const taken = await takeTokenIn(trx, proof.tokenSha256, athleteId, at, heldSince);
            if (taken.outcome !== 'taken') return stepUpRefusal(taken.outcome);
          }
          await resetIn(trx, athleteId, at, actorKey, newCodeSha256s);
          return 'reset';
        }),
      ),

    recoverAccount: (recovery) =>
      exclusive(() =>
        db.transaction().execute(async (trx): Promise<RecoveryOutcome> => {
          const { publicKey, at, heldSince, proof } = recovery;
          // Asked before the secret is spent (#861): a refusal must not cost
          // a rider a code.
          const inUse = await trx
            .selectFrom('device_key')
            .select('public_key')
            .where('public_key', '=', publicKey)
            .executeTakeFirst();
          if (inUse !== undefined) {
            // #3753: the same device asking again for a reset whose answer it never had.
            const unseen = await unseenResetIn(trx, recovery);
            if (unseen === undefined || recovery.resetCodeSha256s === undefined) {
              return { outcome: 'key_in_use' };
            }
            await resetIn(
              trx,
              unseen,
              at,
              publicKey,
              recovery.resetCodeSha256s,
              spentCodeOf(proof),
            );
            return { outcome: 'reissued', athleteId: unseen };
          }
          let athleteId: string;
          if (proof.kind === 'code') {
            const row = await trx
              .selectFrom('recovery_code')
              .selectAll()
              .where('code_sha256', '=', proof.codeSha256)
              .executeTakeFirst();
            const outcome = outcomeOf(row, at);
            if (outcome !== 'spendable' || row === undefined) {
              return { outcome: outcome === 'spendable' ? 'unknown' : outcome };
            }
            await trx
              .updateTable('recovery_code')
              .set({ used_at: at })
              .where('code_sha256', '=', proof.codeSha256)
              .execute();
            athleteId = row.athlete_id;
          } else {
            const taken = await takeTokenIn(trx, proof.tokenSha256, null, at, heldSince);
            if (taken.outcome !== 'taken') return { outcome: taken.outcome };
            athleteId = taken.athleteId;
          }
          // #3743: the addresses told of this recovery, read before the
          // options below can clear them — a reset clears every address, and
          // the rider must still hear of it at the ones they had.
          const noticeTo = (
            await trx
              .selectFrom('recovery_email')
              .select(['address', 'confirmed_at'])
              .where('athlete_id', '=', athleteId)
              .orderBy('address')
              .execute()
          )
            .filter((row) => isEstablished({ confirmedAt: row.confirmed_at }, heldSince))
            .map((row) => row.address);
          await trx
            .insertInto('device_key')
            .values({
              public_key: publicKey,
              athlete_id: athleteId,
              added_at: at,
              revoked_at: null,
            })
            .execute();
          // #3795: the token spent names the key it added, so a reset retried
          // after its answer was lost can show this token and no voided one.
          if (proof.kind === 'token') {
            await trx
              .updateTable('email_recovery_token')
              .set({ added_key: publicKey })
              .where('athlete_id', '=', athleteId)
              .where('token_sha256', '=', proof.tokenSha256)
              .execute();
          }
          // `recover` has no session: the key it adds is the one it names (D-8).
          await logAccountChange(trx, {
            athleteId,
            at,
            kind: 'key_added',
            actorKey: publicKey,
            subjectKey: publicKey,
            via: proof.kind === 'code' ? 'recovery_code' : 'email_token',
          });
          if (recovery.revokeOtherKeys) {
            const others = await trx
              .selectFrom('device_key')
              .select('public_key')
              .where('athlete_id', '=', athleteId)
              .where('public_key', '!=', publicKey)
              .where('revoked_at', 'is', null)
              .orderBy('public_key')
              .execute();
            for (const other of others) {
              await revokeKeyIn(trx, athleteId, other.public_key, at, publicKey, heldSince);
            }
            await voidMailedAndMintedIn(trx, athleteId, at);
          }
          if (recovery.resetCodeSha256s !== undefined) {
            // The spent code is kept, spent, beside the new ones (#3753): it is
            // what a retry whose answer was lost must show again.
            await resetIn(
              trx,
              athleteId,
              at,
              publicKey,
              recovery.resetCodeSha256s,
              spentCodeOf(proof),
            );
          }
          return { outcome: 'taken', athleteId, noticeTo };
        }),
      ),

    listAccountChanges: (athleteId) =>
      exclusive(async () =>
        (
          await db
            .selectFrom('account_change')
            .selectAll()
            .where('athlete_id', '=', athleteId)
            .orderBy('id')
            .execute()
        ).map(accountChangeFrom),
      ),

    listAccountChangeMarks: (athleteId) =>
      exclusive(async () =>
        (
          await db
            .selectFrom('account_change_mark')
            .selectAll()
            .where('athlete_id', '=', athleteId)
            .orderBy('device_key')
            .execute()
        ).map(accountChangeMarkFrom),
      ),

    acknowledgeAccountChanges: (athleteId, deviceKey, through, at) =>
      exclusive(() =>
        db.transaction().execute(async (trx) => {
          const newest = await trx
            .selectFrom('account_change')
            .select((eb) => eb.fn.max<number | null>('id').as('id'))
            .where('athlete_id', '=', athleteId)
            .executeTakeFirst();
          const mark = Math.max(0, Math.min(through, Number(newest?.id ?? 0)));
          await trx
            .insertInto('account_change_mark')
            .values({
              athlete_id: athleteId,
              device_key: deviceKey,
              acknowledged_through: mark,
              acknowledged_at: at,
            })
            .onConflict((conflict) =>
              conflict.columns(['athlete_id', 'device_key']).doUpdateSet({
                // Never backwards: an older acknowledgement arriving late moves nothing.
                acknowledged_through: sql<number>`max(account_change_mark.acknowledged_through, excluded.acknowledged_through)`,
                acknowledged_at: at,
              }),
            )
            .execute();
          const after = await trx
            .selectFrom('account_change_mark')
            .select('acknowledged_through')
            .where('athlete_id', '=', athleteId)
            .where('device_key', '=', deviceKey)
            .executeTakeFirstOrThrow();
          return after.acknowledged_through;
        }),
      ),

    findRecoveryEmail: (address) =>
      exclusive(async () => {
        const row = await db
          .selectFrom('recovery_email')
          .selectAll()
          .where('address', '=', address)
          .executeTakeFirst();
        return row === undefined ? undefined : recoveryEmailFrom(row);
      }),

    putEmailRecoveryToken: (token) =>
      exclusive(async () => {
        await db
          .insertInto('email_recovery_token')
          .values({
            token_sha256: token.tokenSha256,
            athlete_id: token.athleteId,
            expires_at: token.expiresAt,
            used_at: null,
            address: token.address,
          })
          .execute();
      }),

    listEmailRecoveryTokens: (athleteId) =>
      exclusive(async () =>
        (
          await db
            .selectFrom('email_recovery_token')
            .selectAll()
            .where('athlete_id', '=', athleteId)
            .orderBy('token_sha256')
            .execute()
        ).map(emailRecoveryTokenFrom),
      ),

    takeEmailRecoveryToken: (tokenSha256, now, heldSince) =>
      exclusive(() =>
        db.transaction().execute((trx) => takeTokenIn(trx, tokenSha256, null, now, heldSince)),
      ),

    putSession: (session) =>
      exclusive(async () => {
        await db.transaction().execute(async (trx) => {
          const held = await trx
            .selectFrom('session')
            .select('athlete_id')
            .where('token_sha256', '=', session.tokenSha256)
            .executeTakeFirst();
          if (held !== undefined && held.athlete_id !== session.athleteId) {
            throw new OwnershipConflictError('That session belongs to another athlete.');
          }
          const key = await trx
            .selectFrom('device_key')
            .select('athlete_id')
            .where('public_key', '=', session.deviceKey)
            .executeTakeFirst();
          if (key !== undefined && key.athlete_id !== session.athleteId) {
            throw new OwnershipConflictError('That device key belongs to another athlete.');
          }
          await trx
            .insertInto('session')
            .values({
              token_sha256: session.tokenSha256,
              athlete_id: session.athleteId,
              device_key: session.deviceKey,
              expires_at: session.expiresAt,
              revoked_at: session.revokedAt,
              scope: session.scope ?? 'full',
            })
            .onConflict((conflict) =>
              conflict.column('token_sha256').doUpdateSet({
                expires_at: session.expiresAt,
                revoked_at: sql`coalesce(session.revoked_at, excluded.revoked_at)`,
              }),
            )
            .execute();
        });
      }),

    findSession: (tokenSha256) =>
      exclusive(async () => {
        const row = await db
          .selectFrom('session')
          .selectAll()
          .where('token_sha256', '=', tokenSha256)
          .executeTakeFirst();
        return row === undefined ? undefined : sessionFrom(row);
      }),

    unrevokedSessions: (tokenSha256s) =>
      exclusive(async () => {
        const rows = await db
          .selectFrom('session')
          .select('token_sha256')
          // One parameter however many there are: SQLite bounds a statement's.
          .where(
            'token_sha256',
            'in',
            sql<string>`(select value from json_each(${JSON.stringify(tokenSha256s)}))`,
          )
          .where('revoked_at', 'is', null)
          .execute();
        return new Set(rows.map((row) => row.token_sha256));
      }),

    listSessions: (athleteId) =>
      exclusive(async () =>
        (
          await db
            .selectFrom('session')
            .selectAll()
            .where('athlete_id', '=', athleteId)
            .orderBy('token_sha256')
            .execute()
        ).map(sessionFrom),
      ),

    revokeSession: (athleteId, tokenSha256, at) =>
      exclusive(async () => {
        const updated = await db
          .updateTable('session')
          .set({ revoked_at: sql<number>`coalesce(revoked_at, ${at})` })
          .where('athlete_id', '=', athleteId)
          .where('token_sha256', '=', tokenSha256)
          .executeTakeFirst();
        return updated.numUpdatedRows > 0n;
      }),

    putActivityRecord: (record) =>
      exclusive(async () => {
        const inserted = await db
          .insertInto('activity_record')
          .values({
            athlete_id: record.athleteId,
            content_sha256: record.contentSha256,
            signed_record: record.signedRecord,
            received_at: record.receivedAt,
          })
          .onConflict((conflict) => conflict.columns(['athlete_id', 'content_sha256']).doNothing())
          .returning('content_sha256')
          .executeTakeFirst();
        return inserted === undefined ? 'duplicate' : 'stored';
      }),

    getActivityRecord: (athleteId, contentSha256) =>
      exclusive(async () => {
        const row = await db
          .selectFrom('activity_record')
          .selectAll()
          .where('athlete_id', '=', athleteId)
          .where('content_sha256', '=', contentSha256)
          .executeTakeFirst();
        return row === undefined ? undefined : activityRecordFrom(row);
      }),

    listActivityRecords: (athleteId) =>
      exclusive(async () =>
        (
          await db
            .selectFrom('activity_record')
            .selectAll()
            .where('athlete_id', '=', athleteId)
            .orderBy('received_at')
            .orderBy('content_sha256')
            .execute()
        ).map(activityRecordFrom),
      ),

    setActivityMayBeRaced: (athleteId, contentSha256, mayBeRaced) =>
      exclusive(async () => {
        const updated = await db
          .updateTable('activity_record')
          // A revocation takes the offer with it (#331): a consent given again
          // is offered again only once the signing device has re-checked its
          // privacy zones against the route.
          .set(mayBeRaced ? { may_be_raced: 1 } : { may_be_raced: 0, race_route_sha256: null })
          .where('athlete_id', '=', athleteId)
          .where('content_sha256', '=', contentSha256)
          .executeTakeFirst();
        return updated.numUpdatedRows > 0n;
      }),

    listRaceableActivities: (requester, limit) =>
      exclusive(async () =>
        (
          await db
            .selectFrom('activity_record')
            .select(['athlete_id', 'content_sha256', 'signed_record', 'received_at'])
            .where('may_be_raced', '=', 1)
            .where('athlete_id', '!=', requester)
            .orderBy('received_at', 'desc')
            .orderBy('athlete_id')
            .orderBy('content_sha256')
            .limit(limit)
            .execute()
        ).map(activityRecordFrom),
      ),

    setActivityRaceRoute: (athleteId, contentSha256, routeSha256) =>
      exclusive(async () => {
        let update = db
          .updateTable('activity_record')
          .set({ race_route_sha256: routeSha256 })
          .where('athlete_id', '=', athleteId)
          .where('content_sha256', '=', contentSha256);
        // An offer stands on a consent: none is recorded without one. A
        // clearing write is always taken, so a device can withdraw an offer
        // whatever the consent says.
        if (routeSha256 !== null) update = update.where('may_be_raced', '=', 1);
        const updated = await update.executeTakeFirst();
        return updated.numUpdatedRows > 0n;
      }),

    listRaceableOnRoute: (requester, routeSha256, limit) =>
      exclusive(async () =>
        (
          await db
            .selectFrom('activity_record')
            .select(['athlete_id', 'content_sha256', 'signed_record', 'received_at'])
            .where('may_be_raced', '=', 1)
            .where('race_route_sha256', '=', routeSha256)
            .where('athlete_id', '!=', requester)
            .orderBy('received_at', 'desc')
            .orderBy('athlete_id')
            .orderBy('content_sha256')
            .limit(limit)
            .execute()
        ).map(activityRecordFrom),
      ),

    setActivityVisibility: (athleteId, contentSha256, visibility) =>
      exclusive(async () => {
        const updated = await db
          .updateTable('activity_record')
          .set({ visibility })
          .where('athlete_id', '=', athleteId)
          .where('content_sha256', '=', contentSha256)
          .executeTakeFirst();
        return updated.numUpdatedRows > 0n;
      }),

    publishSegment: (athleteId, segment) =>
      exclusive(() =>
        db.transaction().execute(async (trx) => {
          // ONE statement for the athlete's existence and the write, as the
          // hosted key's: an erasure cannot land between them.
          const written = await sql<{ id: string }>`
            insert into segment (id, athlete_id, name, sport, distance_metres, definition, created_at)
            select ${segment.id}, id, ${segment.name}, ${segment.sport}, ${segment.distanceMetres},
              ${segment.definition}, ${segment.createdAt}
            from athlete where id = ${athleteId}
            on conflict (id) do nothing
            returning id`.execute(trx);
          if (written.rows.length > 0) return 'published' as const;
          const athlete = await trx
            .selectFrom('athlete')
            .select('id')
            .where('id', '=', athleteId)
            .executeTakeFirst();
          return athlete === undefined ? ('no-athlete' as const) : ('existing' as const);
        }),
      ),

    getPublishedSegment: (viewerId, segmentId) =>
      exclusive(async () => {
        const row = await db
          .selectFrom('segment')
          .innerJoin('athlete', 'athlete.id', 'segment.athlete_id')
          .selectAll('segment')
          .select(hazardousColumn)
          .where('segment.id', '=', segmentId)
          .where(seenBy(viewerId))
          .executeTakeFirst();
        return row === undefined ? undefined : publishedSegmentFrom(row);
      }),

    listPublishedSegments: (viewerId, after, limit) =>
      exclusive(async () => {
        let query = db
          .selectFrom('segment')
          .innerJoin('athlete', 'athlete.id', 'segment.athlete_id')
          .selectAll('segment')
          .select(hazardousColumn)
          .where(seenBy(viewerId));
        if (after !== undefined) {
          query = query.where((eb) =>
            eb.or([
              eb('segment.created_at', '<', after.createdAt),
              eb.and([
                eb('segment.created_at', '=', after.createdAt),
                eb('segment.id', '<', after.id),
              ]),
            ]),
          );
        }
        return (
          await query
            .orderBy('segment.created_at', 'desc')
            .orderBy('segment.id', 'desc')
            .limit(Math.max(0, Math.floor(limit)))
            .execute()
        ).map(publishedSegmentFrom);
      }),

    withdrawSegment: (athleteId, segmentId) =>
      exclusive(() =>
        // A segment's path is a stretch of its publisher's ride: scrubbed, as
        // every other deletion of a place is.
        scrubbing(() =>
          db.transaction().execute(async (trx) => {
            const held = await trx
              .selectFrom('segment')
              .select('id')
              .where('id', '=', segmentId)
              .where('athlete_id', '=', athleteId)
              .executeTakeFirst();
            if (held === undefined) return false;
            // Every effort on it and every flag on it, anybody's: neither
            // names the segment by a foreign key (migrations 0038 and 0039
            // say why), so nothing else would. The integrity log keeps its
            // record of them: it is append-only.
            await trx.deleteFrom('segment_flag').where('segment_id', '=', segmentId).execute();
            await trx.deleteFrom('segment_effort').where('segment_id', '=', segmentId).execute();
            await trx
              .deleteFrom('segment')
              .where('id', '=', segmentId)
              .where('athlete_id', '=', athleteId)
              .execute();
            return true;
          }),
        ),
      ),

    replaceSegmentEfforts: (athleteId, segmentId, contentSha256, efforts, now) =>
      exclusive(() =>
        db.transaction().execute(async (trx) => {
          // #4473: only a share needs the segment; taking one's own efforts
          // off never depends on it.
          if (efforts.length > 0) {
            const segment = await trx
              .selectFrom('segment')
              .select('id')
              .where('id', '=', segmentId)
              .executeTakeFirst();
            if (segment === undefined) return 'no-segment' as const;
          }
          const ride = await trx
            .selectFrom('activity_record')
            .select('content_sha256')
            .where('athlete_id', '=', athleteId)
            .where('content_sha256', '=', contentSha256)
            .executeTakeFirst();
          if (ride === undefined) return 'no-ride' as const;
          const kept = efforts.map((effort) => effort.startedAt);
          let gone = trx
            .deleteFrom('segment_effort')
            .where('athlete_id', '=', athleteId)
            .where('segment_id', '=', segmentId)
            .where('content_sha256', '=', contentSha256);
          if (kept.length > 0) gone = gone.where('started_at', 'not in', kept);
          await gone.execute();
          for (const effort of efforts) {
            const before = await trx
              .selectFrom('segment_effort')
              .select('excluded_reason')
              .where('athlete_id', '=', athleteId)
              .where('segment_id', '=', segmentId)
              .where('content_sha256', '=', contentSha256)
              .where('started_at', '=', effort.startedAt)
              .executeTakeFirst();
            const stored = await trx
              .insertInto('segment_effort')
              .values({
                id: effort.id,
                athlete_id: athleteId,
                segment_id: segmentId,
                content_sha256: contentSha256,
                started_at: effort.startedAt,
                elapsed_seconds: effort.elapsedSeconds,
                visibility: effort.visibility,
                received_at: now,
                excluded_reason: effort.excludedReason,
              })
              // The same traversal shared again keeps its id: a flag names it.
              .onConflict((conflict) =>
                conflict
                  .columns(['athlete_id', 'segment_id', 'content_sha256', 'started_at'])
                  .doUpdateSet({
                    elapsed_seconds: effort.elapsedSeconds,
                    visibility: effort.visibility,
                    received_at: now,
                    excluded_reason: effort.excludedReason,
                  }),
              )
              .returning('id')
              .executeTakeFirstOrThrow();
            // #69: every exclusion is recorded, in the same transaction as the
            // effort it excludes, with no actor — it is the instance's rule.
            // Once: sharing an already-excluded effort again adds nothing.
            if (
              effort.excludedReason !== null &&
              before?.excluded_reason !== effort.excludedReason
            ) {
              await trx
                .insertInto('segment_integrity_log')
                .values({
                  at: now,
                  action: 'excluded',
                  actor_athlete_id: null,
                  subject_athlete_id: athleteId,
                  segment_id: segmentId,
                  effort_id: stored.id,
                  reason: effort.excludedReason,
                })
                .execute();
            }
          }
          return 'replaced' as const;
        }),
      ),

    listOwnSegmentEfforts: (athleteId, segmentId, since, limit) =>
      exclusive(async () =>
        (
          await db
            .selectFrom('segment_effort')
            .selectAll()
            .select(flaggedColumn)
            .where('athlete_id', '=', athleteId)
            .where('segment_id', '=', segmentId)
            .where('started_at', '>=', since)
            .orderBy('elapsed_seconds')
            .orderBy('started_at')
            .orderBy('id')
            .limit(Math.max(0, Math.floor(limit)))
            .execute()
        ).map(segmentEffortFrom),
      ),

    listSegmentsPublishedBy: (athleteId) =>
      exclusive(async () =>
        (
          await db
            .selectFrom('segment')
            .selectAll()
            .select(hazardousColumn)
            .where('athlete_id', '=', athleteId)
            .orderBy('created_at')
            .orderBy('id')
            .execute()
        ).map(publishedSegmentFrom),
      ),

    listSharedEfforts: (athleteId, segmentId) =>
      exclusive(async () =>
        (
          await db
            .selectFrom('segment_effort')
            .selectAll()
            .select(flaggedColumn)
            .where('athlete_id', '=', athleteId)
            .$if(segmentId !== undefined, (query) =>
              query.where('segment_id', '=', segmentId as string),
            )
            .orderBy('segment_id')
            .orderBy('started_at')
            .orderBy('id')
            .execute()
        ).map(segmentEffortFrom),
      ),

    listSegmentBoard: (viewerId, segmentId, since, limit) =>
      exclusive(async () => {
        // ONE statement, whatever the board's length (#68's third criterion):
        // the names come in the same join, never a read per row. The ride's
        // visibility and the effort's are two conditions on purpose — the
        // second is the privacy zone (`@onyourleft/domain` §`EffortVisibility`)
        // — and since #69 two more: the instance's own rule did not exclude
        // the effort, and no rider flagged it. A hazardous segment answers no
        // row at all (`segments.ts` asks first, on the segment it read).
        const rows = await sql<{
          id: string;
          athlete_id: string;
          started_at: number;
          elapsed_seconds: number;
          display_name: string;
          display_name_hidden_at: number | null;
        }>`
          with best as (
            select effort.id, effort.athlete_id, effort.started_at, effort.elapsed_seconds,
              row_number() over (
                partition by effort.athlete_id
                order by effort.elapsed_seconds, effort.started_at, effort.id
              ) as place
            from segment_effort as effort
            join activity_record as ride
              on ride.athlete_id = effort.athlete_id and ride.content_sha256 = effort.content_sha256
            join athlete on athlete.id = effort.athlete_id
            where effort.segment_id = ${segmentId}
              and effort.visibility = 'public'
              and effort.excluded_reason is null
              and ride.visibility = 'public'
              and effort.started_at >= ${since}
              and not exists (
                select 1 from segment_flag as flag
                where flag.segment_id = effort.segment_id
                  and flag.subject_athlete_id = effort.athlete_id
                  and flag.subject_content_sha256 = effort.content_sha256
              )
              and ${seenBy(viewerId)}
          )
          select best.id, best.athlete_id, best.started_at, best.elapsed_seconds,
            athlete.display_name, athlete.display_name_hidden_at
          from best join athlete on athlete.id = best.athlete_id
          where best.place = 1
          order by best.elapsed_seconds, best.started_at, best.id
          limit ${Math.max(0, Math.floor(limit))}`.execute(db);
        return rows.rows.map((row) => ({
          effortId: row.id,
          athleteId: row.athlete_id,
          displayName: row.display_name,
          displayNameHiddenAt: row.display_name_hidden_at,
          startedAt: row.started_at,
          elapsedSeconds: row.elapsed_seconds,
        }));
      }),

    flagSegment: (flag) =>
      exclusive(() =>
        db.transaction().execute(async (trx) => {
          // The brake on drive-by flagging (#69): a rider flags only a segment
          // they have an effort of their own on, and a limited number a window.
          const mine = await trx
            .selectFrom('segment_effort')
            .select('id')
            .where('athlete_id', '=', flag.athleteId)
            .where('segment_id', '=', flag.segmentId)
            // An effort the instance itself excluded as impossible is no
            // standing to flag anybody.
            .where('excluded_reason', 'is', null)
            .executeTakeFirst();
          if (mine === undefined) return 'no-effort-of-yours' as const;
          let already = trx
            .selectFrom('segment_flag')
            .select('id')
            .where('athlete_id', '=', flag.athleteId)
            .where('segment_id', '=', flag.segmentId);
          already =
            flag.effortId === null
              ? already.where('effort_id', 'is', null)
              : already.where('effort_id', '=', flag.effortId);
          // Before the limit: saying it again is not a new flag.
          if ((await already.executeTakeFirst()) !== undefined) return 'already' as const;
          const recent = await trx
            .selectFrom('segment_flag')
            .select((eb) => eb.fn.countAll<number>().as('n'))
            .where('athlete_id', '=', flag.athleteId)
            .where('created_at', '>', flag.at - flag.windowSeconds)
            .executeTakeFirstOrThrow();
          if (Number(recent.n) >= flag.limit) return 'rate_limited' as const;
          let subject: string | null = null;
          let subjectRide: string | null = null;
          if (flag.effortId !== null) {
            // An effort on THIS segment, somebody else's, by a rider the
            // flagger may see — the choke point's rule, as on the board.
            const target = await trx
              .selectFrom('segment_effort')
              .innerJoin('athlete', 'athlete.id', 'segment_effort.athlete_id')
              .select(['segment_effort.athlete_id', 'segment_effort.content_sha256'])
              .where('segment_effort.id', '=', flag.effortId)
              .where('segment_effort.segment_id', '=', flag.segmentId)
              .where('segment_effort.athlete_id', '!=', flag.athleteId)
              .where(seenBy(flag.athleteId))
              .executeTakeFirst();
            if (target === undefined) return 'not-found' as const;
            subject = target.athlete_id;
            subjectRide = target.content_sha256;
          }
          await trx
            .insertInto('segment_flag')
            .values({
              athlete_id: flag.athleteId,
              segment_id: flag.segmentId,
              effort_id: flag.effortId,
              subject_athlete_id: subject,
              subject_content_sha256: subjectRide,
              reason: flag.reason,
              created_at: flag.at,
            })
            .execute();
          // The record, in the same transaction as the flag it records.
          await trx
            .insertInto('segment_integrity_log')
            .values({
              at: flag.at,
              action: flag.effortId === null ? 'flagged_hazardous' : 'flagged_effort',
              actor_athlete_id: flag.athleteId,
              subject_athlete_id: subject,
              segment_id: flag.segmentId,
              effort_id: flag.effortId,
              reason: flag.reason,
            })
            .execute();
          return 'flagged' as const;
        }),
      ),

    listSegmentIntegrityLog: (after, limit) =>
      exclusive(async () => {
        let query = db.selectFrom('segment_integrity_log').selectAll();
        if (after !== undefined) query = query.where('id', '>', after);
        return (
          await query
            .orderBy('id')
            .limit(Math.max(0, Math.floor(limit)))
            .execute()
        ).map((row) => ({
          id: row.id,
          at: row.at,
          action: row.action,
          actorAthleteId: row.actor_athlete_id,
          subjectAthleteId: row.subject_athlete_id,
          segmentId: row.segment_id,
          effortId: row.effort_id,
          reason: row.reason,
        }));
      }),

    ingestActivity: (ingestion) =>
      exclusive(() =>
        db.transaction().execute(async (trx): Promise<Ingested | IngestRefused> => {
          const { limits } = ingestion;
          if (limits !== undefined) {
            const held = await trx
              .selectFrom('activity_record')
              .select('content_sha256')
              .where('athlete_id', '=', ingestion.athleteId)
              .where('content_sha256', '=', ingestion.contentSha256)
              .executeTakeFirst();
            // #4318: a file the athlete holds already is a duplicate, never refused.
            if (held === undefined) {
              if (limits.storageBytes !== undefined) {
                const after =
                  (await storedBytes(trx, ingestion.athleteId)) +
                  (ingestion.fileBytes ?? 0) +
                  ingestion.signedRecord.byteLength;
                if (after > limits.storageBytes) return { outcome: 'storage-limit' };
              }
              if (limits.rides !== undefined) {
                const counted = await trx
                  .selectFrom('activity_record')
                  .select((eb) => eb.fn.countAll<number>().as('n'))
                  .where('athlete_id', '=', ingestion.athleteId)
                  .where('received_at', '>=', limits.rides.sinceSeconds)
                  .executeTakeFirstOrThrow();
                if (Number(counted.n) >= limits.rides.limit) return { outcome: 'ride-limit' };
              }
            }
          }
          const receivedAt = await nextReceivedAt(trx, ingestion.now);
          const inserted = await trx
            .insertInto('activity_record')
            .values({
              athlete_id: ingestion.athleteId,
              content_sha256: ingestion.contentSha256,
              signed_record: ingestion.signedRecord,
              received_at: receivedAt,
              file_bytes: ingestion.fileBytes ?? null,
            })
            .onConflict((conflict) =>
              conflict.columns(['athlete_id', 'content_sha256']).doNothing(),
            )
            .returning('content_sha256')
            .executeTakeFirst();
          if (inserted !== undefined) {
            await replaceSyncRow(trx, {
              athleteId: ingestion.athleteId,
              kind: 'activity',
              key: ingestion.contentSha256,
              digest: ingestion.recordSha256,
              body: null,
              now: ingestion.now,
              deletedAt: null,
              receivedAt,
            });
          }
          const row = await trx
            .selectFrom('activity_record')
            .selectAll()
            .where('athlete_id', '=', ingestion.athleteId)
            .where('content_sha256', '=', ingestion.contentSha256)
            .executeTakeFirstOrThrow();
          return {
            outcome: inserted === undefined ? 'duplicate' : 'stored',
            record: activityRecordFrom(row),
          };
        }),
      ),

    riderStorage: (athleteId) =>
      exclusive(async () => {
        const unmeasured = await db
          .selectFrom('activity_record')
          .select('content_sha256')
          .where('athlete_id', '=', athleteId)
          .where('file_bytes', 'is', null)
          .execute();
        return {
          bytes: await storedBytes(db, athleteId),
          unmeasured: unmeasured.map((row) => row.content_sha256),
        };
      }),

    setActivityFileBytes: (athleteId, contentSha256, bytes) =>
      exclusive(async () => {
        const updated = await db
          .updateTable('activity_record')
          .set({ file_bytes: bytes })
          .where('athlete_id', '=', athleteId)
          .where('content_sha256', '=', contentSha256)
          .where('file_bytes', 'is', null)
          .executeTakeFirst();
        return Number(updated.numUpdatedRows) > 0;
      }),

    isContentHeld: (contentSha256, exceptAthleteId) =>
      exclusive(async () => {
        let query = db
          .selectFrom('activity_record')
          .select('athlete_id')
          .where('content_sha256', '=', contentSha256);
        if (exceptAthleteId !== undefined) query = query.where('athlete_id', '!=', exceptAthleteId);
        const row = await query.limit(1).executeTakeFirst();
        return row !== undefined;
      }),

    listActivityPage: (athleteId, beforeSeq, limit) =>
      exclusive(async () => {
        let query = db
          .selectFrom('sync_item')
          .innerJoin('activity_record', (join) =>
            join
              .onRef('activity_record.athlete_id', '=', 'sync_item.athlete_id')
              .onRef('activity_record.content_sha256', '=', 'sync_item.item_key'),
          )
          .select([
            'sync_item.seq as seq',
            'activity_record.athlete_id as athlete_id',
            'activity_record.content_sha256 as content_sha256',
            'activity_record.signed_record as signed_record',
            'activity_record.received_at as received_at',
          ])
          .where('sync_item.athlete_id', '=', athleteId)
          .where('sync_item.kind', '=', 'activity')
          .where('sync_item.deleted_at', 'is', null);
        if (beforeSeq !== undefined) query = query.where('sync_item.seq', '<', beforeSeq);
        const rows = await query.orderBy('sync_item.seq', 'desc').limit(limit).execute();
        return rows.map((row) => ({ seq: row.seq, record: activityRecordFrom(row) }));
      }),

    putSyncItem: (item) =>
      exclusive(async () => {
        if ((item.kind as SyncKind) === 'activity') {
          throw new Error(
            'An activity is synced through ingestActivity, with its signature checked.',
          );
        }
        const write = () =>
          db.transaction().execute(async (trx) => {
            const held = await trx
              .selectFrom('sync_item')
              .select(['digest', 'deleted_at', sql<number | null>`length(body)`.as('bytes')])
              .where('athlete_id', '=', item.athleteId)
              .where('kind', '=', item.kind)
              .where('item_key', '=', item.key)
              .executeTakeFirst();
            if (held !== undefined && held.deleted_at === null && held.digest === item.digest) {
              return 'unchanged' as const;
            }
            // #4318: refused only when it would pass the limit AND grow what
            // the athlete holds, so a rider over a lowered limit can still
            // replace an item with one no larger.
            if (item.storageBytes !== undefined) {
              const before = await storedBytes(trx, item.athleteId);
              const replaced = held?.deleted_at === null ? Number(held.bytes ?? 0) : 0;
              const after = before - replaced + item.body.byteLength;
              if (after > item.storageBytes && after > before) return 'storage-limit' as const;
            }
            await replaceSyncRow(trx, {
              athleteId: item.athleteId,
              kind: item.kind,
              key: item.key,
              digest: item.digest,
              body: item.body,
              now: item.now,
              deletedAt: null,
            });
            return 'stored' as const;
          });
        // #1944: replacing a live body scrubs the old one, as a delete does
        // (#1796), for every kind and not a list of them. The device rewrites
        // its masking list before every hosted job, so a zone the rider removed
        // would otherwise stay in a free page and the log. A first write, a
        // write over a tombstone (scrubbed when it was deleted) and an unchanged
        // one have no old body, so they pay no checkpoint.
        const live = await db
          .selectFrom('sync_item')
          .select('digest')
          .where('athlete_id', '=', item.athleteId)
          .where('kind', '=', item.kind)
          .where('item_key', '=', item.key)
          .where('deleted_at', 'is', null)
          .executeTakeFirst();
        return live !== undefined && live.digest !== item.digest ? scrubbing(write) : write();
      }),

    getSyncItem: (athleteId, kind, key) =>
      exclusive(async () => {
        const row = await db
          .selectFrom('sync_item')
          .selectAll()
          .where('athlete_id', '=', athleteId)
          .where('kind', '=', kind)
          .where('item_key', '=', key)
          .executeTakeFirst();
        return row === undefined ? undefined : syncItemFrom(row);
      }),

    listLiveSyncItems: (athleteId, kind, limit) =>
      exclusive(async () => {
        const rows = await db
          .selectFrom('sync_item')
          .selectAll()
          .where('athlete_id', '=', athleteId)
          .where('kind', '=', kind)
          .where('deleted_at', 'is', null)
          .orderBy('received_at', 'desc')
          .orderBy('seq', 'desc')
          .limit(Math.max(0, Math.floor(limit)))
          .execute();
        return rows.map(syncItemFrom);
      }),

    deleteSyncItem: (athleteId, kind, key, now) =>
      exclusive(() =>
        // #1796: every kind, not a list of the ones that hold a place — a new
        // kind cannot fall out of a rule that names none.
        scrubbing(() =>
          db.transaction().execute(async (trx) => {
            const held = await trx
              .selectFrom('sync_item')
              .select('deleted_at')
              .where('athlete_id', '=', athleteId)
              .where('kind', '=', kind)
              .where('item_key', '=', key)
              .executeTakeFirst();
            if (held === undefined || held.deleted_at !== null) return false;
            if (kind === 'activity') {
              await trx
                .deleteFrom('activity_record')
                .where('athlete_id', '=', athleteId)
                .where('content_sha256', '=', key)
                .execute();
            }
            await replaceSyncRow(trx, {
              athleteId,
              kind,
              key,
              digest: null,
              body: null,
              now,
              deletedAt: now,
            });
            return true;
          }),
        ),
      ),

    listSyncManifest: (athleteId, after, limit) =>
      exclusive(async () => {
        // An activity's row brings its signed record, so the manifest can say
        // which ride it is without a query per entry. Joined on the athlete
        // AND the content: another athlete's record of the same file is not it.
        let query = db
          .selectFrom('sync_item')
          .leftJoin('activity_record', (join) =>
            join
              .onRef('activity_record.athlete_id', '=', 'sync_item.athlete_id')
              .onRef('activity_record.content_sha256', '=', 'sync_item.item_key')
              .on('sync_item.kind', '=', 'activity'),
          )
          .selectAll('sync_item')
          .select('activity_record.signed_record as signed_record')
          .select('activity_record.may_be_raced as may_be_raced')
          .select('activity_record.race_route_sha256 as race_route_sha256')
          .where('sync_item.athlete_id', '=', athleteId);
        if (after !== undefined) {
          query = query.where(
            sql<boolean>`(sync_item.received_at, sync_item.seq) > (${after.receivedAt}, ${after.seq})`,
          );
        }
        const rows = await query
          .orderBy('sync_item.received_at')
          .orderBy('sync_item.seq')
          .limit(limit)
          .execute();
        return rows.map((row) => ({
          ...syncItemFrom(row),
          signedRecord: row.signed_record,
          mayBeRaced: row.may_be_raced === null ? null : row.may_be_raced === 1,
          raceRouteSha256: row.race_route_sha256,
        }));
      }),

    putEvent: (event) =>
      exclusive(async () => {
        await db
          .insertInto('event')
          .values({
            id: event.id,
            name: event.name,
            kind: event.kind,
            state: event.state,
            starts_at: event.startsAt,
            ends_at: event.endsAt,
            laps: event.laps,
            minutes: event.minutes,
            course: event.course,
            route_sha256: event.routeSha256,
            route_loop: event.loop ? 1 : 0,
            length_metres: event.lengthMetres,
            climb_metres: event.climbMetres,
            grades: JSON.stringify(event.grades),
            seats: event.seats,
            drafting: event.drafting ? 1 : 0,
            created_at: event.createdAt,
          })
          .execute();
      }),

    cancelEvent: (eventId, now) =>
      exclusive(async () => {
        const result = await db
          .updateTable('event')
          .set({ state: 'cancelled' })
          .where('id', '=', eventId)
          .where('state', 'in', ['planned', 'moved'])
          .where('ends_at', '>', now)
          .executeTakeFirst();
        return result.numUpdatedRows > 0n;
      }),

    getEvent: (eventId, now) =>
      exclusive(async () => {
        const row = await db
          .selectFrom('event')
          .selectAll()
          .where('id', '=', eventId)
          .where(shownAt(now))
          .executeTakeFirst();
        return row === undefined
          ? undefined
          : { ...eventFrom(row), grades: JSON.parse(row.grades) as [number, number][] };
      }),

    listEvents: (now, limit) =>
      exclusive(async () => {
        const rows = await db
          .selectFrom('event')
          // Not the grades: thousands of steps an event, and a list draws none.
          .select([
            'id',
            'name',
            'kind',
            'state',
            'starts_at',
            'ends_at',
            'laps',
            'minutes',
            'course',
            'route_sha256',
            'route_loop',
            'length_metres',
            'climb_metres',
            'seats',
            'drafting',
            'created_at',
          ])
          .where(shownAt(now))
          .orderBy('starts_at')
          .orderBy('id')
          .limit(limit)
          .execute();
        return rows.map(eventFrom);
      }),

    openEventRoom: (wanted) =>
      exclusive(() =>
        db.transaction().execute(async (trx) => {
          const event = await trx
            .selectFrom('event')
            .selectAll()
            .where('id', '=', wanted.eventId)
            .where('state', 'in', ['planned', 'moved'])
            .where('starts_at', '<=', wanted.startsBy)
            .where('ends_at', '>', wanted.at)
            .executeTakeFirst();
          if (event === undefined) return undefined;
          const open = await trx
            .selectFrom('private_room')
            .innerJoin('room', 'room.id', 'private_room.room_id')
            .select(['private_room.room_id', 'room.physics_version'])
            .where('private_room.event_id', '=', event.id)
            .where('private_room.closed_at', 'is', null)
            .executeTakeFirst();
          if (open?.physics_version === wanted.physicsVersion) return open.room_id;
          if (open !== undefined) {
            // Made by a release with other physics, which no worker here opens.
            await trx
              .updateTable('private_room')
              .set({ closed_at: wanted.at })
              .where('room_id', '=', open.room_id)
              .execute();
            await letGradesGo(trx, open.room_id);
          }
          await trx
            .insertInto('room')
            .values({
              id: wanted.roomId,
              kind: event.kind === 'ride' ? 'group' : 'race',
              visibility: 'private',
              route_sha256: event.route_sha256,
              physics_version: wanted.physicsVersion,
            })
            .execute();
          await trx
            .insertInto('room_course')
            .values({
              room_id: wanted.roomId,
              length_metres: event.length_metres,
              grades: event.grades,
              riding_position: wanted.ridingPosition,
              capacity: event.seats,
              countdown_ms: null,
              rejoin_window_ms: null,
              drafting: event.drafting,
              draft_strength_percent: 100,
              ...lapRaceColumns(undefined),
              race_started_at: null,
            })
            .execute();
          await trx
            .insertInto('private_room')
            .values({
              room_id: wanted.roomId,
              code_sha256: wanted.codeSha256,
              route_loop: event.route_loop,
              created_at: wanted.at,
              closed_at: null,
              starts_at: event.starts_at,
              built_in_course: event.course,
              event_id: event.id,
            })
            .execute();
          return wanted.roomId;
        }),
      ),

    hasOpenEventRoom: (eventId) =>
      exclusive(async () => {
        const row = await db
          .selectFrom('private_room')
          .select('room_id')
          .where('event_id', '=', eventId)
          .where('closed_at', 'is', null)
          .executeTakeFirst();
        return row !== undefined;
      }),

    listOpenRoomsOfCancelledEvents: () =>
      exclusive(async () => {
        const rows = await db
          .selectFrom('private_room')
          .innerJoin('event', 'event.id', 'private_room.event_id')
          .select('private_room.room_id')
          .where('private_room.closed_at', 'is', null)
          .where('event.state', '=', 'cancelled')
          .orderBy('private_room.room_id')
          .execute();
        return rows.map((row) => row.room_id);
      }),

    listEventsKeptBack: (now, startsBy) =>
      exclusive(async () => {
        const rows = await db
          .selectFrom('event')
          .leftJoin('private_room', (join) =>
            join
              .onRef('private_room.event_id', '=', 'event.id')
              .on('private_room.closed_at', 'is', null),
          )
          .select(['event.id', 'event.seats', 'private_room.room_id'])
          .where('event.state', 'in', ['planned', 'moved'])
          .where('event.starts_at', '<=', startsBy)
          .where('event.ends_at', '>', now)
          .orderBy('event.starts_at')
          .orderBy('event.id')
          .execute();
        return rows.map((row) => ({ eventId: row.id, roomId: row.room_id, seats: row.seats }));
      }),

    listEventsNeverOpened: (now, startedBy) =>
      exclusive(async () => {
        const rows = await db
          .selectFrom('event')
          .select(['id', 'ends_at'])
          .where('state', 'in', ['planned', 'moved'])
          .where('starts_at', '<=', startedBy)
          .where('ends_at', '>', now)
          .where(neverOpened)
          .orderBy('id')
          .execute();
        return rows.map((row) => ({ eventId: row.id, endsAt: row.ends_at }));
      }),

    endEventNeverOpened: (eventId) =>
      exclusive(async () => {
        const result = await db
          .updateTable('event')
          .set({ state: 'over', could_not_start: 1 })
          .where('id', '=', eventId)
          .where('state', 'in', ['planned', 'moved'])
          .where(neverOpened)
          .executeTakeFirst();
        return result.numUpdatedRows > 0n;
      }),

    isRemovedFromEvent: (eventId, athleteId) =>
      exclusive(async () => {
        const row = await db
          .selectFrom('event_removal')
          .select('athlete_id')
          .where('event_id', '=', eventId)
          .where('athlete_id', '=', athleteId)
          .executeTakeFirst();
        return row !== undefined;
      }),

    listEventRemovals: (athleteId) =>
      exclusive(async () => {
        const rows = await db
          .selectFrom('event_removal')
          .select(['event_id', 'removed_at', 'ends_at'])
          .where('athlete_id', '=', athleteId)
          .orderBy('removed_at')
          .orderBy('event_id')
          .execute();
        return rows.map((row) => ({
          eventId: row.event_id,
          removedAt: row.removed_at,
          endsAt: row.ends_at,
        }));
      }),

    letBackIntoEvent: (eventId, athleteId) =>
      exclusive(() =>
        db.transaction().execute(async (trx) => {
          const gone = await trx
            .deleteFrom('event_removal')
            .where('event_id', '=', eventId)
            .where('athlete_id', '=', athleteId)
            .executeTakeFirst();
          if (gone.numDeletedRows === 0n) return false;
          await trx
            .deleteFrom('room_removal')
            .where('room_id', 'in', (eb) =>
              eb.selectFrom('private_room').select('room_id').where('event_id', '=', eventId),
            )
            .where('athlete_id', '=', athleteId)
            .execute();
          return true;
        }),
      ),

    deleteEndedEventRemovals: (now) =>
      exclusive(async () => {
        const result = await db
          .deleteFrom('event_removal')
          .where('ends_at', '<=', now)
          .executeTakeFirst();
        return Number(result.numDeletedRows);
      }),

    getOpenRoomOfSameEvent: (roomId) =>
      exclusive(async () => {
        const row = await db
          .selectFrom('private_room as asked')
          .innerJoin('private_room as open', 'open.event_id', 'asked.event_id')
          .select('open.room_id')
          .where('asked.room_id', '=', roomId)
          .where('open.room_id', '!=', roomId)
          .where('open.closed_at', 'is', null)
          .executeTakeFirst();
        return row?.room_id;
      }),

    putRoom: (room) =>
      exclusive(async () => {
        await db
          .insertInto('room')
          .values({
            id: room.id,
            kind: room.kind,
            visibility: room.visibility,
            route_sha256: room.routeSha256,
            physics_version: room.physicsVersion,
          })
          .onConflict((conflict) =>
            conflict.column('id').doUpdateSet({ visibility: room.visibility }),
          )
          .execute();
      }),

    getRoom: (roomId) =>
      exclusive(async () => {
        const row = await db
          .selectFrom('room')
          .selectAll()
          .where('id', '=', roomId)
          .executeTakeFirst();
        return row === undefined ? undefined : roomFrom(row);
      }),

    putRoomCourse: (course) =>
      exclusive(async () => {
        const row = {
          length_metres: course.lengthMetres,
          grades: JSON.stringify(course.grades),
          riding_position: course.ridingPosition,
          capacity: course.capacity,
          countdown_ms: course.countdownMs,
          rejoin_window_ms: course.rejoinWindowMs,
          drafting: course.drafting === false ? 0 : 1,
          draft_strength_percent: course.draftStrengthPercent ?? 100,
          ...lapRaceColumns(course.lapRace),
        };
        await db
          .insertInto('room_course')
          .values({ room_id: course.roomId, race_started_at: course.raceStartedAt, ...row })
          .onConflict((conflict) => conflict.column('room_id').doUpdateSet(row))
          .execute();
      }),

    getRoomCourse: (roomId) =>
      exclusive(async () => {
        const row = await db
          .selectFrom('room_course')
          .selectAll()
          .where('room_id', '=', roomId)
          .executeTakeFirst();
        return row === undefined ? undefined : roomCourseFrom(row);
      }),

    markRaceStarted: (roomId, at) =>
      exclusive(async () => {
        await db
          .updateTable('room_course')
          .set({ race_started_at: at })
          .where('room_id', '=', roomId)
          .where('race_started_at', 'is', null)
          .execute();
      }),

    markRaceFinished: (roomId, at) =>
      exclusive(async () => {
        await db
          .updateTable('room_course')
          .set({ race_finished_at: at })
          .where('room_id', '=', roomId)
          .where('race_finished_at', 'is', null)
          .execute();
      }),

    createPrivateRoom: (created) =>
      exclusive(() =>
        db.transaction().execute(async (trx): Promise<RoomWritten> => {
          const taken = await trx
            .selectFrom('private_room')
            .select('room_id')
            .where('code_sha256', '=', created.codeSha256)
            .executeTakeFirst();
          if (taken !== undefined) return 'code-taken';
          const { room, course, publicCap } = created;
          if (publicCap !== undefined) {
            const made = await trx
              .selectFrom('room_member')
              .innerJoin('private_room', 'private_room.room_id', 'room_member.room_id')
              .innerJoin('room', 'room.id', 'room_member.room_id')
              .select((eb) => eb.fn.countAll<number>().as('n'))
              .where('room_member.athlete_id', '=', created.creatorAthleteId)
              .where('room_member.role', '=', 'creator')
              .where('room.visibility', '=', 'public')
              .where('private_room.created_at', '>', publicCap.sinceSeconds)
              .executeTakeFirstOrThrow();
            if (Number(made.n) >= publicCap.limit) return 'rate-limited';
          }
          const { dailyCap } = created;
          if (dailyCap !== undefined) {
            // #4318: every room the creator made, private and public alike.
            const made = await trx
              .selectFrom('room_member')
              .innerJoin('private_room', 'private_room.room_id', 'room_member.room_id')
              .select((eb) => eb.fn.countAll<number>().as('n'))
              .where('room_member.athlete_id', '=', created.creatorAthleteId)
              .where('room_member.role', '=', 'creator')
              .where('private_room.created_at', '>', dailyCap.sinceSeconds)
              .executeTakeFirstOrThrow();
            if (Number(made.n) >= dailyCap.limit) return 'day-limit';
          }
          await trx
            .insertInto('room')
            .values({
              id: room.id,
              kind: room.kind,
              visibility: room.visibility,
              route_sha256: room.routeSha256,
              physics_version: room.physicsVersion,
            })
            .execute();
          await trx
            .insertInto('room_course')
            .values({
              room_id: room.id,
              length_metres: course.lengthMetres,
              grades: JSON.stringify(course.grades),
              riding_position: course.ridingPosition,
              capacity: course.capacity,
              countdown_ms: course.countdownMs,
              rejoin_window_ms: course.rejoinWindowMs,
              drafting: course.drafting === false ? 0 : 1,
              draft_strength_percent: course.draftStrengthPercent ?? 100,
              ...lapRaceColumns(course.lapRace),
              race_started_at: null,
            })
            .execute();
          await trx
            .insertInto('private_room')
            .values({
              room_id: room.id,
              code_sha256: created.codeSha256,
              route_loop: created.routeLoop ? 1 : 0,
              created_at: created.createdAt,
              closed_at: null,
              starts_at: created.startsAt ?? null,
              built_in_course: created.builtInCourse ?? null,
              event_id: null,
            })
            .execute();
          await trx
            .insertInto('room_member')
            .values({
              room_id: room.id,
              athlete_id: created.creatorAthleteId,
              role: 'creator',
              joined_at: created.createdAt,
            })
            .execute();
          return 'created';
        }),
      ),

    getPrivateRoom: (roomId) =>
      exclusive(async () => {
        const row = await db
          .selectFrom('private_room')
          .selectAll()
          .where('room_id', '=', roomId)
          .executeTakeFirst();
        return row === undefined ? undefined : privateRoomFrom(row);
      }),

    findPrivateRoomByCode: (codeSha256) =>
      exclusive(async () => {
        const row = await db
          .selectFrom('private_room')
          .selectAll()
          .where('code_sha256', '=', codeSha256)
          .executeTakeFirst();
        return row === undefined ? undefined : privateRoomFrom(row);
      }),

    addRoomMember: (roomId, athleteId, at) =>
      exclusive(async () => {
        await db
          .insertInto('room_member')
          .values({ room_id: roomId, athlete_id: athleteId, role: 'rider', joined_at: at })
          .onConflict((conflict) => conflict.columns(['room_id', 'athlete_id']).doNothing())
          .execute();
      }),

    isRoomMember: (roomId, athleteId) =>
      exclusive(async () => {
        const row = await db
          .selectFrom('room_member')
          .select('role')
          .where('room_id', '=', roomId)
          .where('athlete_id', '=', athleteId)
          .executeTakeFirst();
        return row !== undefined;
      }),

    getRoomCreator: (roomId) =>
      exclusive(async () => {
        const row = await db
          .selectFrom('room_member')
          .select('athlete_id')
          .where('room_id', '=', roomId)
          .where('role', '=', 'creator')
          .executeTakeFirst();
        return row?.athlete_id;
      }),

    closePrivateRoom: (roomId, at) =>
      exclusive(async () => {
        const updated = await db
          .updateTable('private_room')
          .set({ closed_at: at })
          .where('room_id', '=', roomId)
          .where('closed_at', 'is', null)
          .returning('event_id')
          .executeTakeFirst();
        if (updated?.event_id != null) await letGradesGo(db, roomId);
        return updated !== undefined;
      }),

    countOpenPrivateRoomsMadeBy: (athleteId) =>
      exclusive(async () => {
        const row = await db
          .selectFrom('room_member')
          .innerJoin('private_room', 'private_room.room_id', 'room_member.room_id')
          .select((eb) => eb.fn.countAll<number>().as('n'))
          .where('room_member.athlete_id', '=', athleteId)
          .where('room_member.role', '=', 'creator')
          .where('private_room.closed_at', 'is', null)
          .executeTakeFirstOrThrow();
        return Number(row.n);
      }),

    listOpenPrivateRoomsMadeBy: (athleteId) =>
      exclusive(async () =>
        (
          await db
            .selectFrom('room_member')
            .innerJoin('private_room', 'private_room.room_id', 'room_member.room_id')
            .select('room_member.room_id')
            .where('room_member.athlete_id', '=', athleteId)
            .where('room_member.role', '=', 'creator')
            .where('private_room.closed_at', 'is', null)
            .orderBy('room_member.room_id')
            .execute()
        ).map((row) => row.room_id),
      ),

    listOpenPrivateRooms: () =>
      exclusive(async () =>
        (
          await db
            .selectFrom('private_room')
            .innerJoin('room_course', 'room_course.room_id', 'private_room.room_id')
            .leftJoin('room_member', (join) =>
              join
                .onRef('room_member.room_id', '=', 'private_room.room_id')
                .on('room_member.role', '=', 'creator'),
            )
            .select([
              'private_room.room_id',
              'private_room.created_at',
              'private_room.event_id',
              'room_course.race_started_at',
              'room_member.athlete_id',
            ])
            .where('private_room.closed_at', 'is', null)
            .orderBy('private_room.room_id')
            .execute()
        ).map((row) => ({
          roomId: row.room_id,
          createdAt: row.created_at,
          raceStarted: row.race_started_at !== null,
          creatorPresent: row.athlete_id !== null,
          eventId: row.event_id,
        })),
      ),

    countOpenPrivateRoomsWithRoute: (routeSha256, exceptRoomId) =>
      exclusive(async () => {
        const row = await db
          .selectFrom('private_room')
          .innerJoin('room', 'room.id', 'private_room.room_id')
          .select((eb) => eb.fn.countAll<number>().as('n'))
          .where('room.route_sha256', '=', routeSha256)
          .where('private_room.room_id', '!=', exceptRoomId)
          .where('private_room.closed_at', 'is', null)
          .where('private_room.built_in_course', 'is', null)
          .executeTakeFirstOrThrow();
        return Number(row.n);
      }),

    listOpenPublicRooms: () =>
      exclusive(async () =>
        (
          await db
            .selectFrom('private_room')
            .innerJoin('room', 'room.id', 'private_room.room_id')
            .innerJoin('room_course', 'room_course.room_id', 'private_room.room_id')
            .select([
              'private_room.room_id',
              'private_room.starts_at',
              'private_room.created_at',
              'private_room.route_loop',
              'room.kind',
              'room_course.length_metres',
              'room_course.grades',
              'room_course.riding_position',
              'room_course.drafting',
              'room_course.draft_strength_percent',
              'room_course.race_started_at',
            ])
            .where('room.visibility', '=', 'public')
            .where('private_room.closed_at', 'is', null)
            // The listing's one rule (#788): start, then made, then id — never editorial.
            .orderBy('private_room.starts_at')
            .orderBy('private_room.created_at')
            .orderBy('private_room.room_id')
            .execute()
        ).map((row) => ({
          roomId: row.room_id,
          kind: row.kind,
          // Every public room is made with a start (`rooms.ts` §`create`).
          startsAt: row.starts_at ?? row.created_at,
          createdAt: row.created_at,
          lengthMetres: row.length_metres,
          grades: JSON.parse(row.grades) as [number, number][],
          ridingPosition: row.riding_position,
          drafting: row.drafting === 1,
          draftStrengthPercent: row.draft_strength_percent,
          loop: row.route_loop === 1,
          raceStarted: row.race_started_at !== null,
        })),
      ),

    hasBlockWithRoomMember: (roomId, athleteId) =>
      exclusive(async () => {
        const row = await db
          .selectFrom('room_member')
          .innerJoin('block', (join) =>
            join.on((eb) =>
              eb.or([
                eb.and([
                  eb('block.athlete_id', '=', athleteId),
                  eb('block.blocked_athlete_id', '=', eb.ref('room_member.athlete_id')),
                ]),
                eb.and([
                  eb('block.athlete_id', '=', eb.ref('room_member.athlete_id')),
                  eb('block.blocked_athlete_id', '=', athleteId),
                ]),
              ]),
            ),
          )
          .select('room_member.athlete_id')
          .where('room_member.room_id', '=', roomId)
          .where('room_member.athlete_id', '!=', athleteId)
          .executeTakeFirst();
        return row !== undefined;
      }),

    putResult: (result) =>
      exclusive(async () => {
        const figures = {
          finish_ms: result.finishMs,
          flags: result.flags,
          place: result.place,
          watts_per_kilogram: result.wattsPerKilogram,
          flagged_seconds: JSON.stringify(result.flaggedDurationsSeconds),
        };
        const place = result.place;
        await db.transaction().execute(async (trx) => {
          await trx
            .insertInto('result')
            .values({ room_id: result.roomId, athlete_id: result.athleteId, ...figures })
            .onConflict((conflict) =>
              conflict.columns(['room_id', 'athlete_id']).doUpdateSet(figures),
            )
            .execute();
          // The field's size survives its riders (#785): a count, naming nobody.
          if (place !== null) {
            await trx
              .updateTable('room_course')
              .set({ finishers: sql<number>`max(coalesce(finishers, 0), ${place})` })
              .where('room_id', '=', result.roomId)
              .execute();
          }
        });
      }),

    listResults: (athleteId) =>
      exclusive(async () =>
        (
          await db
            .selectFrom('result')
            .selectAll()
            .where('athlete_id', '=', athleteId)
            .orderBy('room_id')
            .execute()
        ).map(resultFrom),
      ),

    listRoomResults: (roomId) =>
      exclusive(async () =>
        (
          await db
            .selectFrom('result')
            .selectAll()
            .where('room_id', '=', roomId)
            .orderBy('athlete_id')
            .execute()
        ).map(resultFrom),
      ),

    putBlock: (athleteId, blockedAthleteId, at, shownName) =>
      exclusive(async () => {
        await db
          .insertInto('block')
          .values({
            athlete_id: athleteId,
            blocked_athlete_id: blockedAthleteId,
            created_at: at,
            shown_name: shownName ?? null,
            by_id: shownName === undefined ? 1 : 0,
          })
          .onConflict((conflict) => {
            const held = conflict.columns(['athlete_id', 'blocked_athlete_id']);
            // A block from a row never takes back that the id was given.
            return shownName === undefined ? held.doUpdateSet({ by_id: 1 }) : held.doNothing();
          })
          .execute();
      }),

    deleteBlock: (athleteId, blockedAthleteId) =>
      exclusive(async () => {
        const deleted = await db
          .deleteFrom('block')
          .where('athlete_id', '=', athleteId)
          .where('blocked_athlete_id', '=', blockedAthleteId)
          .executeTakeFirst();
        return deleted.numDeletedRows > 0n;
      }),

    deleteBlockByHandle: (athleteId, handle) =>
      exclusive(async () => {
        const deleted = await db
          .deleteFrom('block')
          .where('athlete_id', '=', athleteId)
          .where('handle', '=', handle)
          .executeTakeFirst();
        return deleted.numDeletedRows > 0n;
      }),

    listBlocks: (athleteId) =>
      exclusive(async () =>
        (
          await db
            .selectFrom('block')
            .selectAll()
            .where('athlete_id', '=', athleteId)
            .orderBy('blocked_athlete_id')
            .execute()
        ).map(blockFrom),
      ),

    sight: (viewerId, subjectId) =>
      exclusive(async () => {
        const row = await db
          .selectFrom('athlete')
          .select((eb) => [
            'registration_state',
            'suspended_at',
            eb
              .exists(
                eb
                  .selectFrom('block')
                  .select('block.athlete_id')
                  .where((where) =>
                    where.or([
                      where.and([
                        where('block.athlete_id', '=', viewerId),
                        where('block.blocked_athlete_id', '=', subjectId),
                      ]),
                      where.and([
                        where('block.athlete_id', '=', subjectId),
                        where('block.blocked_athlete_id', '=', viewerId),
                      ]),
                    ]),
                  ),
              )
              .as('blocked'),
          ])
          .where('athlete.id', '=', subjectId)
          .executeTakeFirst();
        return row === undefined
          ? undefined
          : {
              registrationState: row.registration_state,
              suspendedAt: row.suspended_at,
              blocked: Number(row.blocked) === 1,
            };
      }),

    putReport: (report) =>
      exclusive(async () => {
        const inserted = await db
          .insertInto('report')
          .values({
            // Above every mark this store has given: SQLite would use the
            // newest id again once an erasure took its row.
            id: sql<number>`max(coalesce((select max(id) from report), 0), ${newestReport.id}) + 1`,
            athlete_id: report.athleteId,
            target_athlete_id: report.targetAthleteId,
            reason: report.reason,
            created_at: report.createdAt,
            closed_at: report.closedAs === undefined ? null : report.createdAt,
            closed_by_athlete_id: null,
            outcome: report.closedAs ?? null,
            room_id: report.roomId ?? null,
            room_tick: report.roomTick ?? null,
            flag_duration_seconds: report.flag?.durationSeconds ?? null,
            flag_ceiling_watts_per_kilogram: report.flag?.ceilingWattsPerKilogram ?? null,
          })
          .returning('id')
          .executeTakeFirstOrThrow();
        return inserted.id;
      }),

    listReports: (athleteId) =>
      exclusive(async () =>
        (
          await db
            .selectFrom('report')
            .selectAll()
            .where('athlete_id', '=', athleteId)
            .orderBy('id')
            .execute()
        ).map(reportFrom),
      ),

    isRemovedFromRoom: (roomId, athleteId) =>
      exclusive(async () => {
        const row = await db
          .selectFrom('room_removal')
          .select('athlete_id')
          .where('room_id', '=', roomId)
          .where('athlete_id', '=', athleteId)
          .executeTakeFirst();
        if (row !== undefined) return true;
        // #5131: or from the event the room is one of.
        const fromEvent = await db
          .selectFrom('event_removal')
          .innerJoin('private_room', 'private_room.event_id', 'event_removal.event_id')
          .select('event_removal.athlete_id')
          .where('private_room.room_id', '=', roomId)
          .where('event_removal.athlete_id', '=', athleteId)
          .executeTakeFirst();
        return fromEvent !== undefined;
      }),

    listBlockedBy: (athleteId) =>
      exclusive(async () =>
        (
          await db
            .selectFrom('block')
            .select('athlete_id')
            .where('blocked_athlete_id', '=', athleteId)
            .orderBy('athlete_id')
            .execute()
        ).map((row) => row.athlete_id),
      ),

    getReport: (reportId) =>
      exclusive(async () => {
        const row = await db
          .selectFrom('report')
          .selectAll()
          .where('id', '=', reportId)
          .executeTakeFirst();
        return row === undefined ? undefined : reportFrom(row);
      }),

    listOpenReports: () =>
      exclusive(async () =>
        (
          await db
            .selectFrom('report')
            .selectAll()
            .where('closed_at', 'is', null)
            .orderBy('id')
            .execute()
        ).map(reportFrom),
      ),

    putNotice: (notice) =>
      exclusive(async () => {
        const inserted = await db
          .insertInto('notice')
          .values({
            received_at: notice.receivedAt,
            kind: notice.kind,
            explanation: notice.explanation,
            items: JSON.stringify(notice.items),
            location: notice.location,
            notifier_name: notice.notifierName,
            notifier_email: notice.notifierEmail,
            bona_fide: notice.bonaFide ? 1 : 0,
          })
          .returning('id')
          .executeTakeFirstOrThrow();
        return inserted.id;
      }),

    countNoticesSince: (since) =>
      exclusive(async () => {
        const row = await db
          .selectFrom('notice')
          .select((eb) => eb.fn.countAll<number>().as('n'))
          .where('received_at', '>=', since)
          .executeTakeFirstOrThrow();
        return Number(row.n);
      }),

    putAppeal: (appeal) =>
      exclusive(() =>
        db.transaction().execute(async (trx): Promise<AppealFiled> => {
          const statement = await trx
            .selectFrom('statement')
            .select('log_id')
            .where('log_id', '=', appeal.statementLogId)
            .where('target_athlete_id', '=', appeal.appellantAthleteId)
            .executeTakeFirst();
          if (statement === undefined) return { outcome: 'not_found' };
          const held = await trx
            .selectFrom('appeal')
            .select('id')
            .where('statement_log_id', '=', appeal.statementLogId)
            .executeTakeFirst();
          if (held !== undefined) return { outcome: 'already_appealed' };
          const inserted = await trx
            .insertInto('appeal')
            .values({
              statement_log_id: appeal.statementLogId,
              appellant_athlete_id: appeal.appellantAthleteId,
              grounds: appeal.grounds,
              filed_at: appeal.filedAt,
              outcome: null,
              decision: null,
              moderator_conflict: null,
              decided_at: null,
              decided_log_id: null,
            })
            .returning('id')
            .executeTakeFirstOrThrow();
          return { outcome: 'filed', appealId: inserted.id };
        }),
      ),

    listAppeals: (athleteId) =>
      exclusive(async () =>
        (
          await db
            .selectFrom('appeal')
            .selectAll()
            .where('appellant_athlete_id', '=', athleteId)
            .orderBy('id', 'desc')
            .execute()
        ).map(appealFrom),
      ),

    listOpenAppeals: () =>
      exclusive(async () =>
        (
          await db
            .selectFrom('appeal')
            .selectAll()
            .where('decided_at', 'is', null)
            .orderBy('id')
            .execute()
        ).map(appealFrom),
      ),

    listEveryAppeal: () =>
      exclusive(async () =>
        (await db.selectFrom('appeal').selectAll().orderBy('id').execute()).map(appealFrom),
      ),

    decideAppeal: (decision) =>
      exclusive(() =>
        db.transaction().execute(async (trx): Promise<AppealDecided> => {
          const appeal = await trx
            .selectFrom('appeal')
            .selectAll()
            .where('id', '=', decision.appealId)
            .executeTakeFirst();
          if (appeal === undefined) return { outcome: 'not_found' };
          if (appeal.decided_at !== null) return { outcome: 'not_applicable' };
          const appealed = await trx
            .selectFrom('statement')
            .innerJoin('moderation_log', 'moderation_log.id', 'statement.log_id')
            .select([
              'statement.restriction as restriction',
              'statement.target_athlete_id as target',
              'moderation_log.actor_athlete_id as actor',
              'moderation_log.at as at',
              'moderation_log.room_id as room',
            ])
            .where('statement.log_id', '=', appeal.statement_log_id)
            .executeTakeFirstOrThrow();
          if (decision.outcome === 'reversed') {
            // Restored only if the appealed restriction itself still stands:
            // the column must still carry this statement's own `at`, so a
            // later restriction (lift then re-impose) is never lifted here.
            const athlete = trx.updateTable('athlete').where('id', '=', appealed.target);
            if (appealed.restriction === 'suspend') {
              await athlete
                .set({ suspended_at: null })
                .where('suspended_at', '=', appealed.at)
                .execute();
            } else if (appealed.restriction === 'hide_display_name') {
              await athlete
                .set({ display_name_hidden_at: null })
                .where('display_name_hidden_at', '=', appealed.at)
                .execute();
            } else if (appealed.restriction === 'hide_item') {
              // #913: the item the statement explains is shown again.
              await trx
                .updateTable('hidden_item')
                .set({ restored_at: decision.at })
                .where('log_id', '=', appeal.statement_log_id)
                .where('restored_at', 'is', null)
                .execute();
            } else if (appealed.restriction === 'remove_from_room' && appealed.room !== null) {
              // #1384: the rider may come back into the room — only if the
              // removal this statement explains is the one that still stands.
              await trx
                .deleteFrom('room_removal')
                .where('room_id', '=', appealed.room)
                .where('athlete_id', '=', appealed.target)
                .where('removed_at', '=', appealed.at)
                .execute();
              // #5131: and, where the room was an event's, into the event.
              await trx
                .deleteFrom('event_removal')
                .where('event_id', 'in', (eb) =>
                  eb
                    .selectFrom('private_room')
                    .select(sql<string>`event_id`.as('event_id'))
                    .where('room_id', '=', appealed.room as string)
                    .where('event_id', 'is not', null),
                )
                .where('athlete_id', '=', appealed.target)
                .where('removed_at', '=', appealed.at)
                .execute();
              // The event has one row for a rider, the newest removal's. An
              // older one from another of its rooms that still stands keeps
              // them out again.
              await trx
                .insertInto('event_removal')
                .columns(['athlete_id', 'event_id', 'removed_at', 'ends_at'])
                .expression((eb) =>
                  eb
                    .selectFrom('private_room as appealed_room')
                    .innerJoin('event', 'event.id', 'appealed_room.event_id')
                    .innerJoin('private_room as other', 'other.event_id', 'event.id')
                    .innerJoin('room_removal', 'room_removal.room_id', 'other.room_id')
                    .select([
                      'room_removal.athlete_id',
                      'event.id as event_id',
                      'room_removal.removed_at',
                      'event.ends_at',
                    ])
                    .where('appealed_room.room_id', '=', appealed.room as string)
                    .where('room_removal.athlete_id', '=', appealed.target)
                    .where('event.ends_at', '>', decision.at)
                    .orderBy('room_removal.removed_at', 'desc')
                    .limit(1),
                )
                .onConflict((conflict) => conflict.columns(['athlete_id', 'event_id']).doNothing())
                .execute();
            }
          }
          const logged = await trx
            .insertInto('moderation_log')
            .values({
              actor_athlete_id: decision.actorAthleteId,
              action: decision.outcome === 'reversed' ? 'reverse_appeal' : 'uphold_appeal',
              target_athlete_id: appealed.target,
              report_id: null,
              reason: decision.decision,
              at: decision.at,
            })
            .returning('id')
            .executeTakeFirstOrThrow();
          const moderatorConflict = appealed.actor === decision.actorAthleteId;
          await trx
            .updateTable('appeal')
            .set({
              outcome: decision.outcome,
              decision: decision.decision,
              moderator_conflict: moderatorConflict ? 1 : 0,
              decided_at: decision.at,
              decided_log_id: logged.id,
            })
            .where('id', '=', decision.appealId)
            .execute();
          return { outcome: 'applied', logId: logged.id, moderatorConflict };
        }),
      ),

    listStatements: (athleteId) =>
      exclusive(async () =>
        (
          await db
            .selectFrom('statement')
            .innerJoin('moderation_log', 'moderation_log.id', 'statement.log_id')
            .selectAll('statement')
            .select('moderation_log.actor_athlete_id')
            .where('statement.target_athlete_id', '=', athleteId)
            .orderBy('statement.log_id', 'desc')
            .execute()
        ).map(statementFrom),
      ),

    putNoticeStep: (step) =>
      exclusive(() =>
        db.transaction().execute(async (trx): Promise<NoticeStepRecorded> => {
          const notice = await trx
            .selectFrom('notice')
            .select(['id', 'notifier_email'])
            .where('id', '=', step.noticeId)
            .executeTakeFirst();
          if (notice === undefined) return 'not_found';
          const taken = await trx
            .selectFrom('notice_step')
            .select('step')
            .where('notice_id', '=', step.noticeId)
            .execute();
          if (taken.some((each) => each.step === step.step)) return 'already';
          if (step.step !== 'decided' && notice.notifier_email === null) return 'no_contact';
          if (step.step === 'notifier_told' && !taken.some((each) => each.step === 'decided')) {
            return 'not_decided';
          }
          if (step.logId !== null) {
            const entry = await trx
              .selectFrom('moderation_log')
              .select('id')
              .where('id', '=', step.logId)
              .executeTakeFirst();
            if (entry === undefined) return 'no_such_log_entry';
          }
          await trx
            .insertInto('notice_step')
            .values({
              notice_id: step.noticeId,
              step: step.step,
              actor_athlete_id: step.actorAthleteId,
              decision: step.decision,
              log_id: step.logId,
              at: step.at,
            })
            .execute();
          return 'recorded';
        }),
      ),

    listNoticeSteps: () =>
      exclusive(async () =>
        (await db.selectFrom('notice_step').selectAll().orderBy('id').execute()).map(
          noticeStepFrom,
        ),
      ),

    eraseNoticeDetails: (noticeId, at, after) =>
      exclusive(() =>
        // Scrubbed (#1097): what the notifier typed is not left in a free page or the log.
        scrubbing(() =>
          db.transaction().execute(async (trx): Promise<NoticeDetailsErased> => {
            const notice = await trx
              .selectFrom('notice')
              .select(['id', 'notifier_name', 'notifier_email'])
              .where('id', '=', noticeId)
              .executeTakeFirst();
            if (notice === undefined) return 'not_found';
            const erased = await trx
              .selectFrom('notice_erasure')
              .select('notice_id')
              .where('notice_id', '=', noticeId)
              .executeTakeFirst();
            if (erased !== undefined) return 'already';
            const decided = await trx
              .selectFrom('notice_step')
              .select('id')
              .where('notice_id', '=', noticeId)
              .where('step', '=', 'decided')
              .executeTakeFirst();
            if (after === 'decision' && decided === undefined) return 'not_closed';
            if (after === 'receipt' && decided !== undefined) return 'not_open';
            // The erasure row first: migration 0036's trigger allows the update only after it.
            await trx
              .insertInto('notice_erasure')
              .values({
                notice_id: noticeId,
                gave_name: notice.notifier_name === null ? 0 : 1,
                gave_email: notice.notifier_email === null ? 0 : 1,
                at,
              })
              .execute();
            await trx
              .updateTable('notice')
              .set({ explanation: '', location: null, notifier_name: null, notifier_email: null })
              .where('id', '=', noticeId)
              .execute();
            return 'erased';
          }),
        ),
      ),

    hideItem: (hide) =>
      exclusive(() =>
        db.transaction().execute(async (trx) => {
          const held = await trx
            .selectFrom('hidden_item')
            .select('log_id')
            .where('item', '=', hide.item)
            .where('restored_at', 'is', null)
            .executeTakeFirst();
          if (held !== undefined) return { outcome: 'not_applicable' } as const;
          const logged = await trx
            .insertInto('moderation_log')
            .values({
              actor_athlete_id: hide.actorAthleteId,
              action: 'hide_item',
              target_athlete_id: hide.ownerAthleteId,
              report_id: null,
              reason: hide.reason,
              at: hide.at,
            })
            .returning('id')
            .executeTakeFirstOrThrow();
          await trx
            .insertInto('statement')
            .values({
              log_id: logged.id,
              target_athlete_id: hide.ownerAthleteId,
              restriction: 'hide_item',
              facts: hide.statement.facts,
              decided_on: hide.statement.decidedOn,
              legal_ground: hide.statement.legalGround,
              terms_ground: hide.statement.termsGround,
              notifier_named: hide.statement.notifierNamed,
              moderator_conflict: hide.statement.moderatorConflict ? 1 : 0,
              ends_at: hide.statement.endsAt,
              at: hide.at,
            })
            .execute();
          await trx
            .insertInto('hidden_item')
            .values({
              log_id: logged.id,
              item: hide.item,
              owner_athlete_id: hide.ownerAthleteId,
              hidden_at: hide.at,
              restored_at: null,
            })
            .execute();
          return { outcome: 'applied', logId: logged.id } as const;
        }),
      ),

    listHiddenItemsOfRoom: (roomId) =>
      exclusive(async () =>
        (
          await db
            .selectFrom('hidden_item')
            .select(['item', 'owner_athlete_id'])
            .where('restored_at', 'is', null)
            .where((row) =>
              row.or([
                row('item', '=', `room:${roomId}`),
                row('item', '=', `route:${roomId}`),
                row('item', 'like', `result:${roomId}:%`),
              ]),
            )
            .execute()
        ).map((row) => ({ item: row.item, ownerAthleteId: row.owner_athlete_id })),
      ),

    listNotices: () =>
      exclusive(async () =>
        (
          await db
            .selectFrom('notice')
            .leftJoin('notice_erasure', 'notice_erasure.notice_id', 'notice.id')
            .selectAll('notice')
            .select([
              'notice_erasure.at as erased_at',
              'notice_erasure.gave_name',
              'notice_erasure.gave_email',
            ])
            .orderBy('notice.id')
            .execute()
        ).map(noticeFrom),
      ),

    moderate: (action) =>
      exclusive(() =>
        db.transaction().execute(async (trx): Promise<ModerationOutcome> => {
          if (action.reportId !== null) {
            const report = await trx
              .selectFrom('report')
              .select(['target_athlete_id', 'closed_at'])
              .where('id', '=', action.reportId)
              .executeTakeFirst();
            if (report === undefined) return { outcome: 'not_found' };
            if (report.closed_at !== null) return { outcome: 'not_applicable' };
            if (
              action.targetAthleteId !== null &&
              report.target_athlete_id !== action.targetAthleteId
            ) {
              return { outcome: 'not_found' };
            }
          } else if (action.action === 'dismiss_report' || action.action === 'dismiss_own_report') {
            return { outcome: 'not_found' };
          }
          if (action.action !== 'dismiss_report') {
            if (action.targetAthleteId === null) return { outcome: 'not_found' };
            const target = await trx
              .selectFrom('athlete')
              .selectAll()
              .where('id', '=', action.targetAthleteId)
              .executeTakeFirst();
            if (target === undefined) return { outcome: 'not_found' };
            const applied = await applyToAthlete(trx, action, target);
            if (!applied) return { outcome: 'not_applicable' };
          }
          if (action.reportId !== null) {
            await trx
              .updateTable('report')
              .set({
                closed_at: action.at,
                closed_by_athlete_id: action.actorAthleteId,
                outcome: action.action,
              })
              .where('id', '=', action.reportId)
              .execute();
          }
          const logged = await trx
            .insertInto('moderation_log')
            .values({
              actor_athlete_id: action.actorAthleteId,
              action: action.action,
              target_athlete_id: action.targetAthleteId,
              report_id: action.reportId,
              reason: action.reason,
              at: action.at,
              room_id: action.roomId ?? null,
            })
            .returning('id')
            .executeTakeFirstOrThrow();
          // #910: the statement of reasons, with the entry, or neither.
          if (action.statement !== undefined && action.targetAthleteId !== null) {
            const statement = action.statement;
            await trx
              .insertInto('statement')
              .values({
                log_id: logged.id,
                target_athlete_id: action.targetAthleteId,
                restriction: action.action,
                facts: statement.facts,
                decided_on: statement.decidedOn,
                legal_ground: statement.legalGround,
                terms_ground: statement.termsGround,
                notifier_named: statement.notifierNamed,
                moderator_conflict: statement.moderatorConflict ? 1 : 0,
                ends_at: statement.endsAt,
                at: action.at,
              })
              .execute();
          }
          return { outcome: 'applied', logId: logged.id };
        }),
      ),

    logRefusedAction: (action) =>
      exclusive(async () => {
        const logged = await db
          .insertInto('moderation_log')
          .values({
            actor_athlete_id: action.actorAthleteId,
            action: `refused_${action.action}`,
            target_athlete_id: action.targetAthleteId,
            report_id: action.reportId,
            reason: action.reason,
            at: action.at,
            room_id: action.roomId ?? null,
          })
          .returning('id')
          .executeTakeFirstOrThrow();
        return logged.id;
      }),

    logVoiceAction: (entry) =>
      exclusive(async () => {
        const logged = await db
          .insertInto('moderation_log')
          .values({
            actor_athlete_id: entry.actorAthleteId,
            action: 'rotate_voice',
            target_athlete_id: entry.targetAthleteId,
            report_id: null,
            reason: entry.reason,
            at: entry.at,
            room_id: entry.roomId,
          })
          .returning('id')
          .executeTakeFirstOrThrow();
        return logged.id;
      }),

    listModerationLogPage: (beforeId, limit) =>
      exclusive(async () => {
        let query = db.selectFrom('moderation_log').selectAll();
        if (beforeId !== undefined) query = query.where('id', '<', beforeId);
        return (await query.orderBy('id', 'desc').limit(limit).execute()).map(moderationLogFrom);
      }),

    recordOperatorAction: (entry, change) =>
      exclusive(async () => {
        if (!(OPERATOR_ACTIONS as readonly string[]).includes(entry.action)) {
          throw new OperatorEntryError('action must be one of the operator log’s actions.');
        }
        let scrubbed = false;
        try {
          return await db.transaction().execute(async (trx) => {
            const changed = await change(
              storeOver(
                savepointsIn(trx),
                {
                  scrubbed: () => {
                    scrubbed = true;
                  },
                },
                newestReport,
              ),
            );
            const detail = changed.detail ?? null;
            if (detail !== null && !operatorDetailFits(entry.action, detail)) {
              throw new OperatorEntryError(
                'detail must be words and counts from its action’s closed vocabulary, each count a whole number.',
              );
            }
            const logId = await appendOperatorLog(trx, entry, changed.outcome, detail);
            return { value: changed.value, logId };
          });
        } catch (error) {
          // Nothing the change wrote was kept; the attempt is, where it can be.
          await appendOperatorLog(db, entry, 'failed', null).catch(() => undefined);
          throw error;
        } finally {
          // The checkpoint never changes the action's outcome: a committed
          // action stays `done`, and a failed one keeps its own error. The
          // operator is told, naming nothing, that old pages may remain.
          if (scrubbed) {
            await sql`pragma wal_checkpoint(TRUNCATE)`.execute(db).catch(() => {
              console.error(SCRUB_CHECKPOINT_FAILED);
            });
          }
        }
      }),

    listOperatorLogPage: (beforeId, limit) =>
      exclusive(async () => {
        let query = db.selectFrom('operator_log').select(OPERATOR_LOG_COLUMNS);
        if (beforeId !== undefined) query = query.where('id', '<', beforeId);
        return (await query.orderBy('id', 'desc').limit(limit).execute()).map(operatorLogFrom);
      }),

    mintAdminCode: (code) =>
      exclusive(() =>
        db.transaction().execute(async (trx) => {
          const voided = await trx
            .deleteFrom('admin_code')
            .where('used_at', 'is', null)
            .where('expires_at', '>', code.mintedAt)
            .executeTakeFirst();
          // Spent and dead codes are kept no longer than they can matter.
          await trx.deleteFrom('admin_code').where('expires_at', '<=', code.mintedAt).execute();
          await trx
            .insertInto('admin_code')
            .values({
              code_sha256: code.codeSha256,
              minted_at: code.mintedAt,
              expires_at: code.expiresAt,
              used_at: null,
              minted_by: code.mintedBy,
            })
            .execute();
          return { voided: Number(voided.numDeletedRows) };
        }),
      ),

    openAdminSessionWithCode: (redemption) =>
      exclusive(() =>
        db.transaction().execute(async (trx) => {
          const at = redemption.session.createdAt;
          const taken = await trx
            .updateTable('admin_code')
            .set({ used_at: at })
            .where('code_sha256', '=', redemption.codeSha256)
            .where('used_at', 'is', null)
            .where('expires_at', '>', at)
            .executeTakeFirst();
          if (Number(taken.numUpdatedRows) !== 1) return 'refused' as const;
          await trx
            .deleteFrom('admin_session')
            .where((row) =>
              row.or([
                row('expires_at', '<=', at),
                row('last_seen_at', '<=', at - redemption.idleSeconds),
              ]),
            )
            .execute();
          const session = redemption.session;
          await trx
            .insertInto('admin_session')
            .values({
              token_sha256: session.tokenSha256,
              athlete_id: session.athleteId,
              owner_key: session.ownerKey,
              listener: session.listener,
              strength: session.strength,
              csrf_sha256: session.csrfSha256,
              created_at: session.createdAt,
              last_seen_at: session.lastSeenAt,
              expires_at: session.expiresAt,
              passkey_answered_at: session.passkeyAnsweredAt,
              read_page: null,
            })
            .execute();
          // In the same transaction as the code and the session (ADR 0069
          // D-8): a sign-in the log cannot record is not made.
          await appendOperatorLog(
            trx,
            {
              actor: { source: redemption.source, athleteId: session.athleteId },
              action: 'admin_sign_in',
              at,
            },
            'done',
            'code',
          );
          return 'opened' as const;
        }),
      ),

    findAdminSession: (tokenSha256) =>
      exclusive(async () => {
        const row = await db
          .selectFrom('admin_session')
          .selectAll()
          .where('token_sha256', '=', tokenSha256)
          .executeTakeFirst();
        if (row === undefined) return undefined;
        const passkey = await db
          .selectFrom('admin_passkey')
          .selectAll('admin_passkey')
          .innerJoin(
            'admin_passkey_session',
            'admin_passkey_session.passkey_id',
            'admin_passkey.id',
          )
          .where('admin_passkey_session.token_sha256', '=', tokenSha256)
          .executeTakeFirst();
        return {
          ...adminSessionFrom(row),
          passkey: passkey === undefined ? null : adminPasskeyFrom(passkey),
        };
      }),

    noteAdminReadPage: (tokenSha256, page) =>
      exclusive(async () => {
        await db
          .updateTable('admin_session')
          .set({ read_page: page })
          .where('token_sha256', '=', tokenSha256)
          .execute();
      }),

    recordAdminReadCheck: (check) =>
      exclusive(() =>
        db.transaction().execute(async (trx) => {
          const opened = await trx
            .selectFrom('admin_session')
            .innerJoin(
              'admin_passkey_session',
              'admin_passkey_session.token_sha256',
              'admin_session.token_sha256',
            )
            .select('admin_session.read_page')
            .where('admin_session.token_sha256', '=', check.tokenSha256)
            .where('admin_passkey_session.passkey_id', '=', check.passkeyId)
            .executeTakeFirst();
          if (opened === undefined) return 'refused' as const;
          const moved = await trx
            .updateTable('admin_passkey')
            .set({ sign_count: check.signCount, last_used_at: check.at })
            .where('id', '=', check.passkeyId)
            .where('sign_count', '=', check.signCountWas)
            .where('confirmed_at', 'is not', null)
            .executeTakeFirst();
          if (Number(moved.numUpdatedRows) !== 1) return 'refused' as const;
          await trx
            .updateTable('admin_session')
            .set({ passkey_answered_at: check.at, read_page: null })
            .where('token_sha256', '=', check.tokenSha256)
            .execute();
          return { page: opened.read_page };
        }),
      ),

    adminHost: () =>
      exclusive(async () => {
        const row = await db.selectFrom('admin_host').select('label').executeTakeFirst();
        return row?.label;
      }),

    keepAdminHost: (label, at) =>
      exclusive(async () => {
        await db
          .insertInto('admin_host')
          .values({ slot: 1, label, made_at: at })
          .onConflict((conflict) => conflict.column('slot').doNothing())
          .execute();
        return (await db.selectFrom('admin_host').select('label').executeTakeFirstOrThrow()).label;
      }),

    replaceAdminHost: (label, at) =>
      exclusive(() =>
        db.transaction().execute(async (trx) => {
          await trx
            .insertInto('admin_host')
            .values({ slot: 1, label, made_at: at })
            .onConflict((conflict) => conflict.column('slot').doUpdateSet({ label, made_at: at }))
            .execute();
          const ended = await trx
            .deleteFrom('admin_session')
            .where('listener', '=', 'loopback')
            .executeTakeFirst();
          return { sessionsEnded: Number(ended.numDeletedRows) };
        }),
      ),

    touchAdminSession: (tokenSha256, at) =>
      exclusive(async () => {
        await db
          .updateTable('admin_session')
          .set({ last_seen_at: at })
          .where('token_sha256', '=', tokenSha256)
          .execute();
      }),

    endAdminSession: (tokenSha256) =>
      exclusive(async () => {
        const ended = await db
          .deleteFrom('admin_session')
          .where('token_sha256', '=', tokenSha256)
          .executeTakeFirst();
        return Number(ended.numDeletedRows) > 0;
      }),

    issueAdminChallenge: (challenge, at) =>
      exclusive(() =>
        db.transaction().execute(async (trx) => {
          await trx.deleteFrom('admin_challenge').where('expires_at', '<=', at).execute();
          if (challenge.sessionSha256 !== null) {
            await trx
              .deleteFrom('admin_challenge')
              .where('purpose', '=', challenge.purpose)
              .where('session_sha256', '=', challenge.sessionSha256)
              .execute();
          }
          await trx
            .insertInto('admin_challenge')
            .values({
              challenge_sha256: challenge.challengeSha256,
              purpose: challenge.purpose,
              session_sha256: challenge.sessionSha256,
              action: challenge.action,
              fields_sha256: challenge.fieldsSha256,
              user_handle: challenge.userHandle,
              expires_at: challenge.expiresAt,
            })
            .execute();
        }),
      ),

    takeAdminChallenge: (purpose, key, at) =>
      exclusive(async () => {
        let query = db.deleteFrom('admin_challenge').where('purpose', '=', purpose);
        query =
          'sessionSha256' in key
            ? query.where('session_sha256', '=', key.sessionSha256)
            : query.where('session_sha256', 'is', null);
        if (key.challengeSha256 !== undefined) {
          query = query.where('challenge_sha256', '=', key.challengeSha256);
        }
        const taken = await query.returningAll().executeTakeFirst();
        if (taken === undefined || taken.expires_at <= at) return undefined;
        return {
          challengeSha256: taken.challenge_sha256,
          purpose: taken.purpose,
          sessionSha256: taken.session_sha256,
          action: taken.action,
          fieldsSha256: taken.fields_sha256,
          userHandle: taken.user_handle,
          expiresAt: taken.expires_at,
        };
      }),

    listAdminPasskeys: () =>
      exclusive(async () =>
        (
          await db
            .selectFrom('admin_passkey')
            .selectAll()
            .orderBy('enrolled_at')
            .orderBy('id')
            .execute()
        ).map(adminPasskeyFrom),
      ),

    findAdminPasskeyByCredential: (credentialId) =>
      exclusive(async () => {
        const row = await db
          .selectFrom('admin_passkey')
          .selectAll()
          .where('credential_id', '=', credentialId)
          .executeTakeFirst();
        return row === undefined ? undefined : adminPasskeyFrom(row);
      }),

    addAdminPasskey: (passkey) =>
      exclusive(async () => {
        await db
          .insertInto('admin_passkey')
          .values({
            id: passkey.id,
            credential_id: passkey.credentialId,
            rp_id: passkey.rpId,
            algorithm: passkey.algorithm,
            public_key: passkey.publicKey,
            sign_count: passkey.signCount,
            user_handle: passkey.userHandle,
            owner_key: passkey.ownerKey,
            label: passkey.label,
            listener: passkey.listener,
            enrolled_at: passkey.enrolledAt,
            last_used_at: passkey.lastUsedAt,
            confirmed_at: passkey.confirmedAt,
          })
          .execute();
      }),

    removeAdminPasskey: (id) =>
      exclusive(() =>
        db.transaction().execute(async (trx) => {
          const ended = await trx
            .deleteFrom('admin_session')
            .where('token_sha256', 'in', (row) =>
              row
                .selectFrom('admin_passkey_session')
                .select('token_sha256')
                .where('passkey_id', '=', id),
            )
            .executeTakeFirst();
          const removed = await trx
            .deleteFrom('admin_passkey')
            .where('id', '=', id)
            .executeTakeFirst();
          return {
            removed: Number(removed.numDeletedRows) > 0,
            sessionsEnded: Number(ended.numDeletedRows),
          };
        }),
      ),

    confirmAdminPasskey: (id, at) =>
      exclusive(async () => {
        const row = await db
          .selectFrom('admin_passkey')
          .select('confirmed_at')
          .where('id', '=', id)
          .executeTakeFirst();
        if (row === undefined) return 'none' as const;
        if (row.confirmed_at !== null) return 'already_confirmed' as const;
        await db
          .updateTable('admin_passkey')
          .set({ confirmed_at: at })
          .where('id', '=', id)
          .execute();
        return 'confirmed' as const;
      }),

    recordAdminPasskeyUse: (id, signCountWas, signCount, at) =>
      exclusive(async () => {
        const moved = await db
          .updateTable('admin_passkey')
          .set({ sign_count: signCount, last_used_at: at })
          .where('id', '=', id)
          .where('sign_count', '=', signCountWas)
          .executeTakeFirst();
        return Number(moved.numUpdatedRows) === 1;
      }),

    openAdminSessionWithPasskey: (signIn) =>
      exclusive(() =>
        db.transaction().execute(async (trx) => {
          const at = signIn.session.createdAt;
          const moved = await trx
            .updateTable('admin_passkey')
            .set({ sign_count: signIn.signCount, last_used_at: at })
            .where('id', '=', signIn.passkeyId)
            .where('sign_count', '=', signIn.signCountWas)
            .executeTakeFirst();
          if (Number(moved.numUpdatedRows) !== 1) return 'refused' as const;
          await trx
            .deleteFrom('admin_session')
            .where((row) =>
              row.or([
                row('expires_at', '<=', at),
                row('last_seen_at', '<=', at - signIn.idleSeconds),
              ]),
            )
            .execute();
          const session = signIn.session;
          await trx
            .insertInto('admin_session')
            .values({
              token_sha256: session.tokenSha256,
              athlete_id: session.athleteId,
              owner_key: session.ownerKey,
              listener: session.listener,
              strength: session.strength,
              csrf_sha256: session.csrfSha256,
              created_at: session.createdAt,
              last_seen_at: session.lastSeenAt,
              expires_at: session.expiresAt,
              passkey_answered_at: session.passkeyAnsweredAt,
              read_page: null,
            })
            .execute();
          await trx
            .insertInto('admin_passkey_session')
            .values({ token_sha256: session.tokenSha256, passkey_id: signIn.passkeyId })
            .execute();
          // In the same transaction as the session (ADR 0069 D-8): a sign-in
          // the log cannot record is not made.
          await appendOperatorLog(
            trx,
            {
              actor: { source: signIn.source, athleteId: session.athleteId },
              action: 'admin_sign_in',
              at,
            },
            'done',
            'passkey',
            signIn.passkeyId,
          );
          return 'opened' as const;
        }),
      ),

    listSuspendedAthletes: (after, limit) =>
      exclusive(async () => {
        let query = db.selectFrom('athlete').selectAll().where('suspended_at', 'is not', null);
        if (after !== undefined) {
          // A row-value comparison, not the OR it means: SQLite walks the
          // `athlete_suspended` index (#1166) for this, and sorts for the OR.
          query = query.where((row) =>
            row(row.refTuple('suspended_at', 'id'), '<', row.tuple(after.suspendedAt, after.id)),
          );
        }
        return (
          await query.orderBy('suspended_at', 'desc').orderBy('id', 'desc').limit(limit).execute()
        ).map(athleteFrom);
      }),

    confirmAdult: (athleteId, at) =>
      exclusive(async () => {
        const updated = await db
          .updateTable('athlete')
          .set({ adult_confirmed_at: sql<number>`coalesce(adult_confirmed_at, ${at})` })
          .where('id', '=', athleteId)
          .executeTakeFirst();
        return updated.numUpdatedRows > 0n;
      }),

    listPendingAthletes: () =>
      exclusive(async () =>
        (
          await db
            .selectFrom('athlete')
            .selectAll()
            .where('registration_state', '=', 'pending')
            .orderBy('created_at')
            .orderBy('id')
            .execute()
        ).map(athleteFrom),
      ),

    operateCounts: () =>
      exclusive(async () => {
        const standing = await db
          .selectFrom('athlete')
          .select([
            sql<number>`sum(case when suspended_at is null and registration_state = 'active' then 1 else 0 end)`.as(
              'active',
            ),
            sql<number>`sum(case when suspended_at is null and registration_state = 'pending' then 1 else 0 end)`.as(
              'pending',
            ),
            sql<number>`sum(case when suspended_at is not null and registration_state in ('active', 'pending') then 1 else 0 end)`.as(
              'suspended',
            ),
          ])
          .executeTakeFirstOrThrow();
        // Each count is one the store can answer from an index (#2604's
        // review): migration 0041's partial `private_room_open`, and
        // `analysis_job_by_status` by its leading column. A `sum(case …)` over
        // the jobs would scan them all. `operate-counts.test.ts` reads the plans.
        const counted: number[] = [];
        for (const query of OPERATE_COUNT_QUERIES) {
          const read = await sql<{ n: number }>`${sql.raw(query)}`.execute(db);
          counted.push(Number(read.rows[0]?.n ?? 0));
        }
        const [open = 0, queued = 0, running = 0] = counted;
        // `sum` over no rows is NULL.
        const count = (value: unknown): number => Number(value ?? 0);
        return {
          athletes: {
            active: count(standing.active),
            pending: count(standing.pending),
            suspended: count(standing.suspended),
          },
          roomsOpen: open,
          analysis: { queued, running },
        };
      }),

    alertActivity: (after) =>
      exclusive(async () => {
        const newest = async (table: 'operator_log' | 'report' | 'notice'): Promise<number> => {
          const read = await sql<{
            id: number | null;
          }>`select max(id) as id from ${sql.table(table)}`.execute(db);
          return Number(read.rows[0]?.id ?? 0);
        };
        const marks: AlertMarks = {
          operatorLogId: await newest('operator_log'),
          reportId: await newest('report'),
          noticeId: await newest('notice'),
        };
        newestReport.id = Math.max(newestReport.id, marks.reportId);
        const none = {
          adminSignIns: 0,
          passkeysAdded: 0,
          passkeysConfirmed: 0,
          refusedSignIns: 0,
          refusedAddresses: 0,
          refusedChanges: 0,
          copiedPasskeys: 0,
        };
        if (after === undefined) return { marks, ...none, reports: 0, notices: 0 };
        // Each read is bounded by the mark above, so an entry another process
        // writes between the two is the next read's and counted once.
        const entries = await db
          .selectFrom('operator_log')
          .select(['action', 'detail'])
          .where('id', '>', after.operatorLogId)
          .where('id', '<=', marks.operatorLogId)
          .where((row) =>
            row.or([
              row('action', '=', 'admin_refused'),
              row.and([
                row('outcome', '=', 'done'),
                row('action', 'in', [
                  'admin_sign_in',
                  'admin_passkey_enrolled',
                  'admin_passkey_confirmed',
                ]),
              ]),
            ]),
          )
          .execute();
        const counted = { ...none };
        for (const { action, detail } of entries) {
          if (action === 'admin_sign_in') counted.adminSignIns += 1;
          else if (action === 'admin_passkey_enrolled') counted.passkeysAdded += 1;
          else if (action === 'admin_passkey_confirmed') counted.passkeysConfirmed += 1;
          else {
            const [, kind = '', count = '0'] =
              /^([a-z_]+),refused=([0-9]+)$/.exec(detail ?? '') ?? [];
            const counter = REFUSED_KINDS.get(kind);
            if (counter !== undefined) counted[counter] += Number(count);
          }
        }
        // A report about nobody is stored closed and never reaches the queue
        // ({@link SqlStore.putReport}'s `closedAs`), so it is not counted.
        const filed = await sql<{ reports: number; notices: number }>`select
          (select count(*) from report
            where id > ${after.reportId} and id <= ${marks.reportId} and closed_at is null)
            as reports,
          (select count(*) from notice
            where id > ${after.noticeId} and id <= ${marks.noticeId}) as notices`.execute(db);
        return {
          marks,
          ...counted,
          reports: Number(filed.rows[0]?.reports ?? 0),
          notices: Number(filed.rows[0]?.notices ?? 0),
        };
      }),

    operateJobs: (ownerId, since, limit) =>
      exclusive(async () => {
        const counts: { -readonly [status in AnalysisJobStatus]: number } = {
          queued: 0,
          running: 0,
          succeeded: 0,
          failed: 0,
          cancelled: 0,
          withheld: 0,
        };
        const byStatus = await db
          .selectFrom('analysis_job')
          .select(['status', (row) => row.fn.countAll<number>().as('n')])
          .where((row) =>
            row.or([row('status', 'in', ['queued', 'running']), row('ended_at', '>=', since)]),
          )
          .groupBy('status')
          .execute();
        for (const row of byStatus) counts[row.status] = Number(row.n);
        const failures = await db
          .selectFrom('analysis_job')
          .select(['failure', (row) => row.fn.countAll<number>().as('n')])
          .where('status', '=', 'failed')
          .where('ended_at', '>=', since)
          .groupBy('failure')
          .orderBy('n', 'desc')
          .orderBy('failure')
          .execute();
        // The columns it needs and no other: never `input_json`, `candidate`
        // or an event, and the athlete only to say whether it is the owner.
        const recent = await db
          .selectFrom('analysis_job')
          .select([
            'athlete_id',
            'status',
            'source',
            'template_version',
            'failure',
            'created_at',
            'ended_at',
          ])
          .orderBy('created_at', 'desc')
          .orderBy('id', 'desc')
          .limit(limit)
          .execute();
        return {
          counts,
          failures: failures.map((row) => ({
            code: row.failure,
            count: Number(row.n),
          })),
          recent: recent.map((row) => ({
            own: row.athlete_id === ownerId,
            status: row.status,
            source: row.source,
            templateVersion: row.template_version,
            failure: row.failure,
            createdAt: row.created_at,
            endedAt: row.ended_at,
          })),
        };
      }),

    recordBackup: (run, requestId) =>
      exclusive(() =>
        db.transaction().execute(async (trx) => {
          const done = run.outcome === 'done' ? run : undefined;
          const row = await trx
            .insertInto('backup_record')
            .values({
              at: run.at,
              outcome: run.outcome,
              error: run.outcome === 'failed' ? run.error : null,
              snapshot: done?.snapshot ?? null,
              row_count: done?.rows ?? null,
              blob_count: done?.blobs ?? null,
              database_sha256: done?.databaseSha256 ?? null,
              size_bytes: done?.sizeBytes ?? null,
              off_box: done?.offBox ?? null,
              removed: done?.removed ?? null,
              backups_free_bytes: done?.backupsFreeBytes ?? null,
              off_box_free_bytes: done?.offBoxFreeBytes ?? null,
              interval_seconds: run.intervalSeconds,
            })
            .returning('id')
            .executeTakeFirstOrThrow();
          // By AGE, not by count: the 30-day limit is a time (#1381).
          const cutoff = run.at - BACKUP_RECORD_DAYS * 86_400;
          // Requests first: each served one names its record. A request is
          // never later than the run that served it, so every request whose
          // record goes is among these.
          // And every request a record that goes served, whatever time the
          // request carries: a clock stepped back must not leave one naming
          // a record that is gone (second review).
          await trx
            .deleteFrom('backup_request')
            .where('record_id', 'is not', null)
            .where((eb) =>
              eb.or([
                eb('requested_at', '<', cutoff),
                eb(
                  'record_id',
                  'in',
                  eb.selectFrom('backup_record').select('id').where('at', '<', cutoff),
                ),
              ]),
            )
            .execute();
          await trx.deleteFrom('backup_record').where('at', '<', cutoff).execute();
          let served = false;
          if (requestId !== undefined) {
            const updated = await trx
              .updateTable('backup_request')
              .set({ record_id: row.id })
              .where('id', '=', requestId)
              .where('record_id', 'is', null)
              .executeTakeFirst();
            served = updated.numUpdatedRows > 0n;
          }
          return { id: row.id, served };
        }),
      ),

    listBackupRecords: (limit) =>
      exclusive(async () =>
        (
          await backupRecordQuery(db).orderBy('backup_record.id', 'desc').limit(limit).execute()
        ).map(backupRecordFrom),
      ),

    newestServiceBackup: (doneOnly) =>
      exclusive(async () => {
        let query = backupRecordQuery(db).where('backup_record.interval_seconds', 'is not', null);
        if (doneOnly) query = query.where('backup_record.outcome', '=', 'done');
        const row = await query.orderBy('backup_record.id', 'desc').limit(1).executeTakeFirst();
        return row === undefined ? undefined : backupRecordFrom(row);
      }),

    pendingBackupRequest: () =>
      exclusive(async () => {
        const row = await db
          .selectFrom('backup_request')
          .select(['id', 'requested_at'])
          .where('record_id', 'is', null)
          .orderBy('id')
          .limit(1)
          .executeTakeFirst();
        return row === undefined ? undefined : { id: row.id, requestedAt: row.requested_at };
      }),

    requestBackup: (at, options) =>
      exclusive(() =>
        db.transaction().execute(async (trx): Promise<BackupRequestOutcome> => {
          const waiting = await trx
            .selectFrom('backup_request')
            .select('id')
            .where('record_id', 'is', null)
            .limit(1)
            .executeTakeFirst();
          if (waiting !== undefined) return { outcome: 'pending' };
          const recent = await trx
            .selectFrom('backup_record')
            .select('id')
            .where('outcome', '=', 'done')
            .where('at', '>', at - BACKUP_REQUEST_GAP_SECONDS)
            .where('at', '>=', options?.since ?? 0)
            .limit(1)
            .executeTakeFirst();
          if (recent !== undefined) return { outcome: 'too_soon' };
          const row = await trx
            .insertInto('backup_request')
            .values({ requested_at: at, record_id: null })
            .returning('id')
            .executeTakeFirstOrThrow();
          return { outcome: 'requested', request: { id: row.id, requestedAt: at } };
        }),
      ),

    hasBackupRecord: (snapshot) =>
      exclusive(async () => {
        const row = await db
          .selectFrom('backup_record')
          .select('id')
          .where('snapshot', '=', snapshot)
          .limit(1)
          .executeTakeFirst();
        return row !== undefined;
      }),

    takeBackupLease: (lease) =>
      exclusive(() =>
        db.transaction().execute(async (trx): Promise<'taken' | 'busy'> => {
          const held = await trx
            .selectFrom('backup_lease')
            .select(['token', 'heartbeat_at'])
            .where('place', '=', lease.place)
            .executeTakeFirst();
          if (held === undefined) {
            await trx
              .insertInto('backup_lease')
              .values({
                place: lease.place,
                token: lease.token,
                holder: lease.holder,
                heartbeat_at: lease.now,
              })
              .execute();
            return 'taken';
          }
          if (held.heartbeat_at >= lease.staleBefore) return 'busy';
          // Only over the holder judged stale: a lease that changed hands
          // meanwhile is not this taker's to take.
          const taken = await trx
            .updateTable('backup_lease')
            .set({ token: lease.token, holder: lease.holder, heartbeat_at: lease.now })
            .where('place', '=', lease.place)
            .where('token', '=', held.token)
            .executeTakeFirst();
          return taken.numUpdatedRows > 0n ? 'taken' : 'busy';
        }),
      ),

    heartbeatBackupLease: (place, token, now) =>
      exclusive(async () => {
        const beat = await db
          .updateTable('backup_lease')
          .set({ heartbeat_at: now })
          .where('place', '=', place)
          .where('token', '=', token)
          .executeTakeFirst();
        return beat.numUpdatedRows > 0n;
      }),

    holdsBackupLease: (place, token) =>
      exclusive(
        async () =>
          (await db
            .selectFrom('backup_lease')
            .select('token')
            .where('place', '=', place)
            .where('token', '=', token)
            .executeTakeFirst()) !== undefined,
      ),

    releaseBackupLease: (place, token) =>
      exclusive(async () => {
        await db
          .deleteFrom('backup_lease')
          .where('place', '=', place)
          .where('token', '=', token)
          .execute();
      }),

    listLoadAthletes: () =>
      exclusive(async () =>
        (
          await db
            .selectFrom('athlete')
            .select('id')
            .where('load_run_at', 'is not', null)
            .orderBy('created_at')
            .orderBy('id')
            .execute()
        ).map((row) => row.id),
      ),

    countActivityRecords: (athleteId) =>
      exclusive(async () => {
        const row = await db
          .selectFrom('activity_record')
          .select((eb) => eb.fn.countAll<number>().as('n'))
          .where('athlete_id', '=', athleteId)
          .executeTakeFirstOrThrow();
        return Number(row.n);
      }),

    mintInviteCode: (code, log) =>
      exclusive(() =>
        db.transaction().execute(async (trx) => {
          await trx
            .insertInto('invite_code')
            .values({
              code_sha256: code.codeSha256,
              athlete_id: code.athleteId,
              expires_at: code.expiresAt,
              used_at: null,
            })
            .execute();
          await trx
            .insertInto('moderation_log')
            .values({
              actor_athlete_id: code.athleteId,
              action: 'mint_invite',
              target_athlete_id: null,
              report_id: null,
              reason: log.reason,
              at: log.at,
            })
            .execute();
        }),
      ),

    listInviteCodes: (athleteId) =>
      exclusive(async () =>
        (
          await db
            .selectFrom('invite_code')
            .selectAll()
            .where('athlete_id', '=', athleteId)
            .orderBy('code_sha256')
            .execute()
        ).map(inviteCodeFrom),
      ),

    listPendingHistorySources: (kinds, model, convention, limit, retryFailedBefore) =>
      exclusive(async () => {
        if (kinds.length === 0) return [];
        const rows = await db
          .selectFrom('sync_item as s')
          .select(['s.athlete_id', 's.kind', 's.item_key', 's.digest', 's.body'])
          .where('s.deleted_at', 'is', null)
          .where('s.kind', 'in', kinds)
          .where('s.digest', 'is not', null)
          .where('s.body', 'is not', null)
          .where((eb) =>
            eb.not(
              eb.exists(
                eb
                  .selectFrom('history_source as h')
                  .select('h.athlete_id')
                  .whereRef('h.athlete_id', '=', 's.athlete_id')
                  .whereRef('h.source_kind', '=', 's.kind')
                  .whereRef('h.source_key', '=', 's.item_key')
                  .whereRef('h.source_digest', '=', 's.digest')
                  .where('h.model', '=', model)
                  .where('h.convention', '=', convention)
                  // A marked failure is held back until its retry is due (#918).
                  .$if(retryFailedBefore !== undefined, (query) =>
                    query.where((held) =>
                      held.or([
                        held('h.outcome', '!=', 'failed'),
                        held('h.indexed_at', '>', retryFailedBefore ?? 0),
                      ]),
                    ),
                  ),
              ),
            ),
          )
          .orderBy('s.seq')
          .limit(limit)
          .execute();
        return rows.map((row) => ({
          athleteId: row.athlete_id,
          kind: row.kind,
          key: row.item_key,
          digest: row.digest ?? '',
          body: row.body ?? new Uint8Array(),
        }));
      }),

    putHistoryIndex: (write) =>
      exclusive(() =>
        db.transaction().execute(async (trx) => {
          const held = await trx
            .selectFrom('sync_item')
            .select('item_key')
            .where('athlete_id', '=', write.athleteId)
            .where('kind', '=', write.kind)
            .where('item_key', '=', write.key)
            .where('digest', '=', write.digest)
            .where('deleted_at', 'is', null)
            .executeTakeFirst();
          if (held === undefined) return 'stale' as const;
          for (const table of ['history_passage', 'history_source'] as const) {
            await trx
              .deleteFrom(table)
              .where('athlete_id', '=', write.athleteId)
              .where('source_kind', '=', write.kind)
              .where('source_key', '=', write.key)
              .execute();
          }
          await trx
            .insertInto('history_source')
            .values({
              athlete_id: write.athleteId,
              source_kind: write.kind,
              source_key: write.key,
              source_digest: write.digest,
              model: write.model,
              convention: write.convention,
              outcome: write.outcome,
              passages: write.passages.length,
              indexed_at: write.now,
            })
            .execute();
          for (const passage of write.passages) {
            if (passage.vector.length !== write.dimension) {
              throw new Error('Every vector of one write has the write’s dimension.');
            }
            await trx
              .insertInto('history_passage')
              .values({
                athlete_id: write.athleteId,
                source_kind: write.kind,
                source_key: write.key,
                ordinal: passage.ordinal,
                passage: passage.text,
                model: write.model,
                dimension: write.dimension,
                convention: write.convention,
                vector: vectorBytes(passage.vector),
              })
              .execute();
          }
          return 'stored' as const;
        }),
      ),

    listHistoryPassages: (athleteId, model, dimension, convention) =>
      exclusive(async () =>
        (
          await db
            .selectFrom('history_passage')
            .select(['source_kind', 'source_key', 'ordinal', 'passage', 'vector'])
            .where('athlete_id', '=', athleteId)
            .where('model', '=', model)
            .where('dimension', '=', dimension)
            .where('convention', '=', convention)
            .orderBy('source_kind')
            .orderBy('source_key')
            .orderBy('ordinal')
            .execute()
        ).flatMap((row) => {
          const vector = vectorFrom(row.vector);
          // A vector whose bytes do not hold `dimension` floats is not this model's.
          return vector.length === dimension
            ? [
                {
                  kind: row.source_kind,
                  key: row.source_key,
                  ordinal: row.ordinal,
                  text: row.passage,
                  vector,
                },
              ]
            : [];
        }),
      ),

    summariseHistoryIndex: (athleteId) =>
      exclusive(async () =>
        (
          await db
            .selectFrom('history_passage')
            .select(['model', 'dimension', (eb) => eb.fn.countAll<number>().as('passages')])
            .where('athlete_id', '=', athleteId)
            .groupBy(['model', 'dimension'])
            .orderBy('model')
            .orderBy('dimension')
            .execute()
        ).map((row) => ({
          model: row.model,
          dimension: row.dimension,
          passages: Number(row.passages),
        })),
      ),

    createAnalysisJob: (job) =>
      exclusive(() =>
        db.transaction().execute(async (trx) => {
          const open = await trx
            .selectFrom('analysis_job')
            .select('id')
            .where('athlete_id', '=', job.athleteId)
            .where('status', 'in', ['queued', 'running'])
            .executeTakeFirst();
          if (open !== undefined) return 'busy' as const;
          await trx
            .insertInto('analysis_job')
            .values({
              id: job.id,
              athlete_id: job.athleteId,
              status: 'queued',
              source: job.source,
              template_version: job.templateVersion,
              input_json: job.inputJson,
              ride_id: job.rideId ?? null,
              candidate: null,
              failure: null,
              created_at: job.createdAt,
              ended_at: null,
            })
            .execute();
          return 'created' as const;
        }),
      ),

    getAnalysisJob: (athleteId, jobId) =>
      exclusive(async () => {
        const row = await db
          .selectFrom('analysis_job')
          .selectAll()
          .where('athlete_id', '=', athleteId)
          .where('id', '=', jobId)
          .executeTakeFirst();
        return row === undefined ? undefined : analysisJobFrom(row);
      }),

    listAnalysisEvents: (athleteId, jobId, afterSeq, limit) =>
      exclusive(async () =>
        (
          await db
            .selectFrom('analysis_event')
            .selectAll()
            .where('athlete_id', '=', athleteId)
            .where('job_id', '=', jobId)
            .where('seq', '>', afterSeq)
            .orderBy('seq')
            .limit(Math.max(0, Math.floor(limit)))
            .execute()
        ).map(analysisEventFrom),
      ),

    claimAnalysisJob: (only) =>
      exclusive(() =>
        db.transaction().execute(async (trx) => {
          const oldest = await trx
            .selectFrom('analysis_job')
            .selectAll()
            .where('status', '=', 'queued')
            .$if(only !== undefined, (query) =>
              query.where('template_version', '=', only?.templateVersion ?? ''),
            )
            .orderBy('created_at')
            .orderBy('id')
            .executeTakeFirst();
          if (oldest === undefined) return undefined;
          await trx
            .updateTable('analysis_job')
            .set({ status: 'running' })
            .where('id', '=', oldest.id)
            .where('athlete_id', '=', oldest.athlete_id)
            .execute();
          return analysisJobFrom({ ...oldest, status: 'running' });
        }),
      ),

    appendAnalysisEvent: (athleteId, jobId, kind, data, at) =>
      exclusive(() =>
        db.transaction().execute(async (trx) => {
          const running = await trx
            .selectFrom('analysis_job')
            .select('id')
            .where('athlete_id', '=', athleteId)
            .where('id', '=', jobId)
            .where('status', '=', 'running')
            .executeTakeFirst();
          if (running === undefined) return undefined;
          const seq = await nextAnalysisSeq(trx, jobId);
          await trx
            .insertInto('analysis_event')
            .values({ job_id: jobId, athlete_id: athleteId, seq, kind, data, at })
            .execute();
          return seq;
        }),
      ),

    endAnalysisJob: (athleteId, jobId, ending) =>
      exclusive(() =>
        // Scrubbed: a job that did not succeed keeps no section's text (D-12).
        scrubbing(() =>
          db.transaction().execute(async (trx) => {
            const ended = await trx
              .updateTable('analysis_job')
              .set({
                status: ending.status,
                failure: ending.failure,
                candidate: ending.candidate,
                ended_at: ending.at,
              })
              .where('athlete_id', '=', athleteId)
              .where('id', '=', jobId)
              .where('status', 'in', ['queued', 'running'])
              .executeTakeFirst();
            if (Number(ended.numUpdatedRows) === 0) return undefined;
            const seq = await nextAnalysisSeq(trx, jobId);
            await trx
              .insertInto('analysis_event')
              .values({
                job_id: jobId,
                athlete_id: athleteId,
                seq,
                kind: 'result',
                data: ending.data,
                at: ending.at,
              })
              .execute();
            if (ending.status !== 'succeeded') {
              await trx
                .deleteFrom('analysis_event')
                .where('athlete_id', '=', athleteId)
                .where('job_id', '=', jobId)
                .where('kind', '=', 'section')
                .execute();
            }
            return seq;
          }),
        ),
      ),

    acknowledgeAnalysisJob: (athleteId, jobId) =>
      exclusive(() =>
        // Scrubbed: the events hold the sections' text. The write-up itself is
        // kept (ADR 0046 D-12).
        scrubbing(() =>
          db.transaction().execute(async (trx) => {
            const job = await trx
              .selectFrom('analysis_job')
              .select('status')
              .where('athlete_id', '=', athleteId)
              .where('id', '=', jobId)
              .executeTakeFirst();
            if (job === undefined) return 'not_found' as const;
            if (job.status === 'queued' || job.status === 'running') return 'job_running' as const;
            await trx
              .deleteFrom('analysis_event')
              .where('athlete_id', '=', athleteId)
              .where('job_id', '=', jobId)
              .execute();
            return 'acknowledged' as const;
          }),
        ),
      ),

    interruptAnalysisJobs: (failure, data, at) =>
      exclusive(() =>
        db.transaction().execute(async (trx) => {
          const left = await trx
            .selectFrom('analysis_job')
            .select(['id', 'athlete_id'])
            .where('status', 'in', ['queued', 'running'])
            .execute();
          for (const job of left) {
            await trx
              .updateTable('analysis_job')
              .set({ status: 'failed', failure, candidate: null, ended_at: at })
              .where('id', '=', job.id)
              .where('athlete_id', '=', job.athlete_id)
              .execute();
            await trx
              .insertInto('analysis_event')
              .values({
                job_id: job.id,
                athlete_id: job.athlete_id,
                seq: await nextAnalysisSeq(trx, job.id),
                kind: 'result',
                data,
                at,
              })
              .execute();
          }
          return left.length;
        }),
      ),

    pruneAnalysisJobs: (endedBefore) =>
      exclusive(() =>
        scrubbing(() =>
          db.transaction().execute(async (trx) => {
            const old = trx
              .selectFrom('analysis_job')
              .select('id')
              .where('ended_at', 'is not', null)
              .where('ended_at', '<', endedBefore);
            await trx.deleteFrom('analysis_event').where('job_id', 'in', old).execute();
            // #1741: what a job sent goes with its row, and only with it: a
            // job that holds a write-up keeps it (ADR 0046 D-12).
            await trx
              .deleteFrom('analysis_sent')
              .where(
                'job_id',
                'in',
                trx
                  .selectFrom('analysis_job')
                  .select('id')
                  .where('ended_at', 'is not', null)
                  .where('ended_at', '<', endedBefore)
                  .where('candidate', 'is', null),
              )
              .execute();
            const deleted = await trx
              .deleteFrom('analysis_job')
              .where('ended_at', 'is not', null)
              .where('ended_at', '<', endedBefore)
              .where('candidate', 'is', null)
              .executeTakeFirst();
            return Number(deleted.numDeletedRows);
          }),
        ),
      ),

    listAnalysisResults: (athleteId) =>
      exclusive(async () =>
        (
          await db
            .selectFrom('analysis_job')
            .select(['id', 'athlete_id', 'source', 'template_version', 'ended_at', 'candidate'])
            .where('athlete_id', '=', athleteId)
            .where('status', '=', 'succeeded')
            .where('candidate', 'is not', null)
            .orderBy('ended_at')
            .orderBy('id')
            .execute()
        ).map((row) => ({
          jobId: row.id,
          athleteId: row.athlete_id,
          source: row.source,
          templateVersion: row.template_version,
          endedAt: row.ended_at ?? 0,
          writeUp: row.candidate ?? '',
        })),
      ),

    appendAnalysisSent: (athleteId, jobId, body, at) =>
      exclusive(() =>
        db.transaction().execute(async (trx) => {
          const running = await trx
            .selectFrom('analysis_job')
            .select('id')
            .where('athlete_id', '=', athleteId)
            .where('id', '=', jobId)
            .where('status', '=', 'running')
            .executeTakeFirst();
          if (running === undefined) return undefined;
          const last = await trx
            .selectFrom('analysis_sent')
            .select((eb) => eb.fn.max('seq').as('seq'))
            .where('job_id', '=', jobId)
            .executeTakeFirst();
          const seq = Number(last?.seq ?? 0) + 1;
          await trx
            .insertInto('analysis_sent')
            .values({ job_id: jobId, athlete_id: athleteId, seq, body, at })
            .execute();
          return seq;
        }),
      ),

    listAnalysisSent: (athleteId, jobId) =>
      exclusive(async () =>
        (
          await db
            .selectFrom('analysis_sent')
            .selectAll()
            .where('athlete_id', '=', athleteId)
            .$if(jobId !== undefined, (query) => query.where('job_id', '=', jobId ?? ''))
            .orderBy('at')
            .orderBy('job_id')
            .orderBy('seq')
            .execute()
        ).map((row) => ({
          jobId: row.job_id,
          athleteId: row.athlete_id,
          seq: row.seq,
          body: row.body,
          at: row.at,
        })),
      ),

    eraseAthlete: (athleteId) =>
      exclusive(() =>
        // Scrubbed (#1097): an erased athlete's rows — a hosted model key's
        // ciphertext among them — are not left in a free page or the log.
        scrubbing(() =>
          db.transaction().execute(async (trx) => {
            const held = await trx
              .selectFrom('activity_record')
              .select('content_sha256')
              .where('athlete_id', '=', athleteId)
              .execute();
            // Every flag anybody raised on this athlete's efforts or on a
            // segment they published (#69): neither names them by a foreign
            // key. The integrity log keeps its record: it is append-only.
            await trx
              .deleteFrom('segment_flag')
              .where((eb) =>
                eb.or([
                  eb('subject_athlete_id', '=', athleteId),
                  eb(
                    'effort_id',
                    'in',
                    eb
                      .selectFrom('segment_effort')
                      .select('segment_effort.id')
                      .where('segment_effort.athlete_id', '=', athleteId),
                  ),
                  eb(
                    'segment_id',
                    'in',
                    eb
                      .selectFrom('segment')
                      .select('segment.id')
                      .where('segment.athlete_id', '=', athleteId),
                  ),
                ]),
              )
              .execute();
            // Every effort anybody shared on a segment this athlete published
            // (#68): `segment_effort.segment_id` has no foreign key, so the
            // loop below would leave them ranked on a segment that is gone.
            await trx
              .deleteFrom('segment_effort')
              .where('segment_id', 'in', (eb) =>
                eb.selectFrom('segment').select('id').where('athlete_id', '=', athleteId),
              )
              .execute();
            // The tripwire's rows for this athlete's device keys, revoked
            // ones included (#3935): a device's public key, which names no
            // athlete by a foreign key, so the loop below would leave it.
            await trx
              .deleteFrom('sealed_hybrid_device')
              .where('device_key', 'in', (eb) =>
                eb
                  .selectFrom('device_key')
                  .select('public_key')
                  .where('athlete_id', '=', athleteId),
              )
              .execute();
            // #3987: what the account used of a new account's free write-ups
            // stays with each address it holds, as an HMAC and a count and
            // nothing else, so registering again with one gives none back.
            // It covers what was used before the address was confirmed. Read
            // from the account's own count, which only an admission raises:
            // an account that used none itself, even one holding an address
            // with an erased account's count, makes no key and leaves no row.
            const own = await trx
              .selectFrom('hosted_ai_free_write_ups')
              .select('used')
              .where('athlete_id', '=', athleteId)
              .executeTakeFirst();
            const freeUsed = own?.used ?? 0;
            if (freeUsed > 0) {
              await raiseFreeWriteUpAddresses(
                trx,
                await freeWriteUpAddresses(trx, athleteId, true),
                freeUsed,
              );
            }
            for (const table of await athleteTablesInErasureOrder(trx)) {
              // Every table here has `athlete_id`: the derivation refuses one that does not.
              await trx
                .deleteFrom(table as 'session')
                .where('athlete_id', '=', athleteId)
                .execute();
            }
            // Another athlete's block OF this one is KEPT (#899): it is the
            // blocker's row, and deleting it would shrink their list and tell
            // them the id they blocked was a real account — as a block of an
            // id nobody ever held is kept (#891's review). Only the name a
            // race's result showed the blocker goes from it (#1529): it is
            // this athlete's, and an erased athlete's name is kept nowhere.
            await trx
              .updateTable('block')
              .set({ shown_name: null })
              .where('blocked_athlete_id', '=', athleteId)
              .execute();
            await trx.deleteFrom('athlete').where('id', '=', athleteId).execute();
            // An erased athlete is named nowhere in the integrity log (#69, the
            // owner's rulings of 2026-11-06): not as the flagger, and not as
            // the rider an exclusion or a flag was about. The log keeps the
            // event — what, why and when. Its trigger allows these updates
            // alone, and only once the athlete row is gone.
            await trx
              .updateTable('segment_integrity_log')
              .set({ actor_athlete_id: null })
              .where('actor_athlete_id', '=', athleteId)
              .execute();
            await trx
              .updateTable('segment_integrity_log')
              .set({ subject_athlete_id: null })
              .where('subject_athlete_id', '=', athleteId)
              .execute();
            return held.map((row) => row.content_sha256);
          }),
        ),
      ),

    putHostedModelKey: (athleteId, key) =>
      exclusive(() =>
        scrubbing(() =>
          db.transaction().execute(async (trx) => {
            const before = await trx
              .selectFrom('hosted_model_key')
              .select(['url', 'athlete_id'])
              .where('slot', '=', 1)
              .executeTakeFirst();
            // ONE statement: the athlete's existence and the write cannot be
            // split by another connection erasing them in between (#1097).
            const written = await sql<{ athlete_id: string }>`
            insert into hosted_model_key (slot, athlete_id, url, model, iv, ciphertext, set_at)
            select 1, id, ${key.url}, ${key.model}, ${key.iv}, ${key.ciphertext}, ${key.setAt}
            from athlete where id = ${athleteId}
            on conflict (slot) do update set
              athlete_id = excluded.athlete_id, url = excluded.url, model = excluded.model,
              iv = excluded.iv, ciphertext = excluded.ciphertext, set_at = excluded.set_at
            returning athlete_id`.execute(trx);
            if (written.rows.length === 0) return { outcome: 'no-athlete' } as const;
            // #3512 (ADR 0105 D-6.2): the operator's key at ANOTHER endpoint
            // withdraws every consent naming the old one, of every rider who
            // has no key of their own — theirs was consent to the operator's
            // service — and their masking lists. Rotated at the same origin,
            // nothing is withdrawn.
            const was = before === undefined ? undefined : originOf(before.url);
            const at = originOf(key.url);
            if (was !== undefined && was !== at) {
              await withdrawOperatorOriginConsents(trx, was, key.setAt);
            }
            // #3512 (the Fable re-review of #3979): the key is newly on offer
            // at `at` — set for the first time, or moved there. A consent to
            // `at` of a rider with no key of their own was recorded while it
            // was not, so it never saw the shared key's consent: withdrawn,
            // list and all. The key's own athlete keeps theirs: for them it
            // is their own key (the owner's ruling of 2026-10-09). On every
            // instance, Share mode or not: the operator's command that sets
            // the key is not told which (#4032, `docs/operating-an-instance.md`).
            if (at !== undefined && was !== at) {
              await withdrawOperatorOriginConsents(trx, at, key.setAt, { except: athleteId });
            }
            // #3991 (the Fable review of #3979): set again at the same origin
            // for ANOTHER athlete (the owner key changed). The former holder's
            // consent was given to what was their own key; with no key of
            // their own they now read the shared key, so it is withdrawn,
            // list and all. At another origin the two withdrawals above
            // already took it.
            if (
              before !== undefined &&
              at !== undefined &&
              was === at &&
              before.athlete_id !== athleteId
            ) {
              await withdrawOperatorOriginConsents(trx, at, key.setAt, { only: before.athlete_id });
            }
            return { outcome: 'stored' } as const;
          }),
        ),
      ),

    claimedOwnerKey: () =>
      exclusive(async () => {
        const row = await db
          .selectFrom('instance_owner')
          .select('owner_key')
          .where('slot', '=', 1)
          .executeTakeFirst();
        return row?.owner_key;
      }),

    mintOwnerClaimCode: (code) =>
      exclusive(() =>
        db.transaction().execute(async (trx) => {
          const owner = await trx.selectFrom('instance_owner').select('slot').executeTakeFirst();
          if (owner !== undefined) return { outcome: 'claimed' } as const;
          const voided = await trx
            .deleteFrom('owner_claim_code')
            .where('expires_at', '>', code.mintedAt)
            .executeTakeFirst();
          // Dead codes are kept no longer than they can matter.
          await trx.deleteFrom('owner_claim_code').execute();
          await trx
            .insertInto('owner_claim_code')
            .values({
              code_sha256: code.codeSha256,
              minted_at: code.mintedAt,
              expires_at: code.expiresAt,
              redeemed_at: null,
              device_key: null,
              comparison_code: null,
            })
            .execute();
          return { outcome: 'minted', voided: Number(voided.numDeletedRows) } as const;
        }),
      ),

    redeemOwnerClaimCode: (redemption) =>
      exclusive(async () => {
        const at = redemption.at;
        // ONE statement, so two redemptions at once cannot both find none pending.
        const taken = await sql`update owner_claim_code
          set redeemed_at = ${at}, device_key = ${redemption.deviceKey},
            comparison_code = ${redemption.comparisonCode}
          where code_sha256 = ${redemption.codeSha256}
            and redeemed_at is null
            and expires_at > ${at}
            and not exists (select 1 from instance_owner)
            and not exists (select 1 from owner_claim_code as other
              where other.redeemed_at is not null and other.expires_at > ${at})`.execute(db);
        return Number(taken.numAffectedRows ?? 0) === 1
          ? ('pending' as const)
          : ('refused' as const);
      }),

    pendingOwnerClaim: (at) =>
      exclusive(async () => {
        const row = await db
          .selectFrom('owner_claim_code')
          .selectAll()
          .where('redeemed_at', 'is not', null)
          .where('expires_at', '>', at)
          .executeTakeFirst();
        if (
          row === undefined ||
          row.redeemed_at === null ||
          row.device_key === null ||
          row.comparison_code === null
        ) {
          return undefined;
        }
        return {
          deviceKey: row.device_key,
          comparisonCode: row.comparison_code,
          redeemedAt: row.redeemed_at,
          expiresAt: row.expires_at,
        };
      }),

    confirmOwnerClaim: (comparisonCode, at) =>
      exclusive(() =>
        db.transaction().execute(async (trx) => {
          const owner = await trx.selectFrom('instance_owner').select('slot').executeTakeFirst();
          if (owner !== undefined) return 'none' as const;
          const pending = await trx
            .selectFrom('owner_claim_code')
            .select('device_key')
            .where('redeemed_at', 'is not', null)
            .where('expires_at', '>', at)
            .where('comparison_code', '=', comparisonCode)
            .executeTakeFirst();
          const deviceKey = pending?.device_key;
          if (deviceKey === null || deviceKey === undefined) return 'none' as const;
          await trx
            .insertInto('instance_owner')
            .values({ slot: 1, owner_key: deviceKey, claimed_at: at })
            .execute();
          await trx.deleteFrom('owner_claim_code').execute();
          return 'confirmed' as const;
        }),
      ),

    voidUnredeemedOwnerClaimCodes: () =>
      exclusive(async () => {
        const voided = await db
          .deleteFrom('owner_claim_code')
          .where('redeemed_at', 'is', null)
          .executeTakeFirst();
        return Number(voided.numDeletedRows);
      }),

    ownerClaimedAt: () =>
      exclusive(async () => {
        const row = await db
          .selectFrom('instance_owner')
          .select('claimed_at')
          .where('slot', '=', 1)
          .executeTakeFirst();
        return row?.claimed_at;
      }),

    discardOwnerClaim: (at) =>
      exclusive(async () => {
        const discarded = await db
          .deleteFrom('owner_claim_code')
          .where('redeemed_at', 'is not', null)
          .where('expires_at', '>', at)
          .executeTakeFirst();
        return Number(discarded.numDeletedRows) > 0;
      }),

    resetOwnerClaim: () =>
      exclusive(() =>
        db.transaction().execute(async (trx) => {
          const cleared = await trx.deleteFrom('instance_owner').executeTakeFirst();
          await trx.deleteFrom('owner_claim_code').execute();
          const ended = await trx.deleteFrom('admin_session').executeTakeFirst();
          // #2784 (ADR 0080 D-3): the reset reopens the setup at its claim
          // step, and ends every setup session with the admin ones.
          await trx.deleteFrom('setup_state').execute();
          const setupEnded = await trx.deleteFrom('setup_session').executeTakeFirst();
          return {
            claimed: Number(cleared.numDeletedRows) > 0,
            sessionsEnded: Number(ended.numDeletedRows) + Number(setupEnded.numDeletedRows),
          };
        }),
      ),

    revokeRiderTokens: (at) =>
      exclusive(() =>
        db.transaction().execute(async (trx) => {
          const sessions = await trx
            .updateTable('session')
            .set({ revoked_at: at })
            .where('revoked_at', 'is', null)
            .executeTakeFirst();
          // #3900: an unused invite is voided by ending its life at 0, which
          // every clock has passed, and whatever its expiry: on a new box whose
          // clock runs fast, `at` is later than the true time, so an end at
          // `at`, or a skip of an invite `at` counts as expired, would leave it
          // spendable once the clock is put right. One voided already (0) is
          // left alone, so the count is of invites this run voided.
          const invites = await trx
            .updateTable('invite_code')
            .set({ expires_at: 0 })
            .where('used_at', 'is', null)
            .where('expires_at', '>', 0)
            .executeTakeFirst();
          // #3889: an unused link code is spent at `at`, as a key revocation
          // spends one, so a stolen session cannot have minted a way back in.
          // Whatever its expiry (#3894): on a new box whose clock runs fast, a
          // code that `at` counts as expired is live again once the clock is
          // put right, and spending it cannot extend its life.
          await trx
            .updateTable('link_code')
            .set({ used_at: at })
            .where('used_at', 'is', null)
            .execute();
          return {
            sessionsRevoked: Number(sessions.numUpdatedRows),
            invitesVoided: Number(invites.numUpdatedRows),
          };
        }),
      ),

    setupState: () =>
      exclusive(async () => {
        const row = await db
          .selectFrom('setup_state')
          .selectAll()
          .where('slot', '=', 1)
          .executeTakeFirst();
        return row === undefined
          ? undefined
          : {
              step: row.step,
              doneAt: row.done_at,
              inviteMintedAt: row.invite_minted_at,
              updatedAt: row.updated_at,
            };
      }),

    setSetupStep: (step, at) =>
      exclusive(async () => {
        const written =
          await sql`insert into setup_state (slot, step, done_at, invite_minted_at, updated_at)
          values (1, ${step}, null, null, ${at})
          on conflict (slot) do update set step = excluded.step, updated_at = excluded.updated_at
          where setup_state.done_at is null
          returning slot`.execute(db);
        return written.rows.length > 0;
      }),

    mintSetupCode: (code) =>
      exclusive(() =>
        db.transaction().execute(async (trx) => {
          const state = await trx
            .selectFrom('setup_state')
            .select('done_at')
            .where('slot', '=', 1)
            .executeTakeFirst();
          if (state !== undefined && state.done_at !== null) return { outcome: 'done' } as const;
          const voided = await trx
            .deleteFrom('setup_code')
            .where('used_at', 'is', null)
            .where('expires_at', '>', code.mintedAt)
            .executeTakeFirst();
          // Spent and dead codes are kept no longer than they can matter.
          await trx.deleteFrom('setup_code').execute();
          await trx
            .insertInto('setup_code')
            .values({
              code_sha256: code.codeSha256,
              minted_at: code.mintedAt,
              expires_at: code.expiresAt,
              used_at: null,
              minted_by: code.mintedBy,
            })
            .execute();
          return { outcome: 'minted', voided: Number(voided.numDeletedRows) } as const;
        }),
      ),

    openSetupSessionWithCode: (redemption) =>
      exclusive(() =>
        db.transaction().execute(async (trx) => {
          const session = redemption.session;
          const at = session.createdAt;
          const taken = await sql`update setup_code set used_at = ${at}
            where code_sha256 = ${redemption.codeSha256}
              and used_at is null
              and expires_at > ${at}
              and not exists (select 1 from setup_state where done_at is not null)`.execute(trx);
          if (Number(taken.numAffectedRows ?? 0) !== 1) return 'refused' as const;
          await trx
            .deleteFrom('setup_session')
            .where((row) =>
              row.or([
                row('expires_at', '<=', at),
                row('last_seen_at', '<=', at - redemption.idleSeconds),
              ]),
            )
            .execute();
          await trx
            .insertInto('setup_session')
            .values({
              token_sha256: session.tokenSha256,
              csrf_sha256: session.csrfSha256,
              created_at: session.createdAt,
              last_seen_at: session.lastSeenAt,
              expires_at: session.expiresAt,
              kit_downloaded_at: null,
            })
            .execute();
          // In the same transaction as the code and the session (ADR 0080 D-7).
          await appendOperatorLog(
            trx,
            { actor: { source: 'setup' }, action: 'setup_sign_in', at },
            'done',
            null,
          );
          return 'opened' as const;
        }),
      ),

    findSetupSession: (tokenSha256) =>
      exclusive(async () => {
        const row = await db
          .selectFrom('setup_session')
          .selectAll()
          .where('token_sha256', '=', tokenSha256)
          .executeTakeFirst();
        return row === undefined
          ? undefined
          : {
              tokenSha256: row.token_sha256,
              csrfSha256: row.csrf_sha256,
              createdAt: row.created_at,
              lastSeenAt: row.last_seen_at,
              expiresAt: row.expires_at,
              kitDownloadedAt: row.kit_downloaded_at,
            };
      }),

    touchSetupSession: (tokenSha256, at) =>
      exclusive(async () => {
        await db
          .updateTable('setup_session')
          .set({ last_seen_at: at })
          .where('token_sha256', '=', tokenSha256)
          .execute();
      }),

    endSetupSession: (tokenSha256) =>
      exclusive(async () => {
        const ended = await db
          .deleteFrom('setup_session')
          .where('token_sha256', '=', tokenSha256)
          .executeTakeFirst();
        return Number(ended.numDeletedRows) > 0;
      }),

    takeSetupKit: (tokenSha256, at) =>
      exclusive(async () => {
        const taken = await db
          .updateTable('setup_session')
          .set({ kit_downloaded_at: at })
          .where('token_sha256', '=', tokenSha256)
          .where('kit_downloaded_at', 'is', null)
          .executeTakeFirst();
        return Number(taken.numUpdatedRows) === 1;
      }),

    takeSetupInvite: (at) =>
      exclusive(async () => {
        const taken =
          await sql`insert into setup_state (slot, step, done_at, invite_minted_at, updated_at)
          values (1, 'invite', null, ${at}, ${at})
          on conflict (slot) do update set invite_minted_at = excluded.invite_minted_at,
            updated_at = excluded.updated_at
          where setup_state.done_at is null and setup_state.invite_minted_at is null
          returning slot`.execute(db);
        return taken.rows.length > 0;
      }),

    finishSetup: (at) =>
      exclusive(() =>
        db.transaction().execute(async (trx) => {
          const finished =
            await sql`insert into setup_state (slot, step, done_at, invite_minted_at, updated_at)
            values (1, 'finish', ${at}, null, ${at})
            on conflict (slot) do update set step = 'finish', done_at = excluded.done_at,
              updated_at = excluded.updated_at
            where setup_state.done_at is null
            returning slot`.execute(trx);
          if (finished.rows.length === 0) return false;
          await trx.deleteFrom('setup_code').execute();
          await trx.deleteFrom('setup_session').execute();
          return true;
        }),
      ),

    registrationSetting: () =>
      exclusive(async () => {
        const row = await db
          .selectFrom('instance_setting')
          .select('registration')
          .where('slot', '=', 1)
          .executeTakeFirst();
        return row?.registration ?? undefined;
      }),

    putRegistrationSetting: (mode, at, by) =>
      exclusive(async () => {
        await db
          .insertInto('instance_setting')
          .values({ slot: 1, registration: mode, updated_at: at, updated_by: by })
          .onConflict((conflict) =>
            conflict
              .column('slot')
              .doUpdateSet({ registration: mode, updated_at: at, updated_by: by }),
          )
          .execute();
      }),

    anyAthlete: () =>
      exclusive(async () => {
        const row = await db.selectFrom('athlete').select('id').limit(1).executeTakeFirst();
        return row !== undefined;
      }),

    oweRecoveryNotice: (notice) =>
      exclusive(() =>
        db.transaction().execute(async (trx) => {
          const held = await trx
            .selectFrom('owed_recovery_notice')
            .select('changes')
            .where('athlete_id', '=', notice.athleteId)
            .where('address', '=', notice.address)
            .executeTakeFirst();
          const changes = [
            ...new Set([...(held?.changes.split(',') ?? []), ...notice.changes]),
          ].join(',');
          await trx
            .insertInto('owed_recovery_notice')
            .values({
              athlete_id: notice.athleteId,
              address: notice.address,
              changes,
              at: notice.at,
            })
            .onConflict((conflict) =>
              conflict.columns(['athlete_id', 'address']).doUpdateSet({ changes, at: notice.at }),
            )
            .execute();
        }),
      ),

    listOwedRecoveryNotices: (limit) =>
      exclusive(async () => {
        const rows = await db
          .selectFrom('owed_recovery_notice')
          .selectAll()
          .orderBy('at')
          .orderBy('athlete_id')
          .orderBy('address')
          .limit(limit)
          .execute();
        return rows.map((row) => ({
          athleteId: row.athlete_id,
          address: row.address,
          changes: row.changes.split(','),
          at: row.at,
        }));
      }),

    settleOwedRecoveryNotice: (owed) =>
      exclusive(async () => {
        await db
          .deleteFrom('owed_recovery_notice')
          .where('athlete_id', '=', owed.athleteId)
          .where('address', '=', owed.address)
          .where('changes', '=', owed.changes.join(','))
          .execute();
      }),

    dropOwedRecoveryNoticesBefore: (at) =>
      exclusive(async () => {
        const result = await db
          .deleteFrom('owed_recovery_notice')
          .where('at', '<', at)
          .executeTakeFirst();
        return Number(result.numDeletedRows);
      }),

    mailSendsOn: (day) =>
      exclusive(async () => {
        const row = await db
          .selectFrom('mail_send_budget')
          .select('sent')
          .where('day', '=', day)
          .executeTakeFirst();
        return row?.sent ?? 0;
      }),

    reserveMailSend: (day, limit) =>
      exclusive(() =>
        db.transaction().execute(async (trx) => {
          await trx.deleteFrom('mail_send_budget').where('day', '<', day).execute();
          // Inserted at 1, or 1 added, only while under the limit: no row
          // returned is a refusal, and nothing was written.
          const taken = await sql<{ sent: number }>`insert into mail_send_budget (day, sent)
            select ${day}, 1 where ${limit} > 0
            on conflict (day) do update set sent = sent + 1
            where mail_send_budget.sent < ${limit}
            returning sent`.execute(trx);
          return taken.rows.length > 0;
        }),
      ),

    reserveHostedAi: (r) =>
      exclusive(() =>
        db.transaction().execute(async (trx): Promise<HostedAiAdmission> => {
          const athlete = await trx
            .selectFrom('athlete')
            .select('id')
            .where('id', '=', r.athleteId)
            .executeTakeFirst();
          if (athlete === undefined) return 'no-athlete';
          // The rider's counter first: a refusal for their own quota says more than the month's.
          let used: number;
          /** #4004: the minute of `at`, and whether it is one not yet counted. */
          const minute = Math.floor(r.at / 60_000);
          let newMinute = true;
          if (r.counter === 'ride-minutes') {
            const row = await trx
              .selectFrom('hosted_ai_rider_month')
              .select(['ride_minutes', 'ride_last_minute'])
              .where('athlete_id', '=', r.athleteId)
              .where('month', '=', r.month)
              .executeTakeFirst();
            newMinute = row?.ride_last_minute !== minute;
            used = row?.ride_minutes ?? 0;
          } else if (r.counter === 'free-write-ups') {
            // #3987: the most of the account's count and its addresses' counts.
            // Read without making the key, so a refusal writes nothing.
            used = await freeWriteUpsUsed(
              trx,
              r.athleteId,
              await freeWriteUpAddresses(trx, r.athleteId, false),
            );
          } else {
            const row = await trx
              .selectFrom('hosted_ai_rider_month')
              .select(['write_ups', 're_plans'])
              .where('athlete_id', '=', r.athleteId)
              .where('month', '=', r.month)
              .executeTakeFirst();
            used = r.counter === 'write-ups' ? (row?.write_ups ?? 0) : (row?.re_plans ?? 0);
          }
          if (newMinute && used >= r.limit) return 'quota';
          const month = await trx
            .selectFrom('hosted_ai_month')
            .select(['reserved', 'spent'])
            .where('month', '=', r.month)
            .executeTakeFirst();
          const committed = (month?.reserved ?? 0) + (month?.spent ?? 0);
          if (committed + r.amount > r.budget) return 'ceiling';
          let freeWriteUpRaised: string | null = null;
          if (r.counter === 'ride-minutes') {
            const counted = newMinute ? 1 : 0;
            await trx
              .insertInto('hosted_ai_rider_month')
              .values({
                athlete_id: r.athleteId,
                month: r.month,
                write_ups: 0,
                re_plans: 0,
                ride_minutes: 1,
                ride_last_minute: minute,
              })
              .onConflict((oc) =>
                oc.columns(['athlete_id', 'month']).doUpdateSet({
                  ride_minutes: sql`ride_minutes + ${counted}`,
                  ride_last_minute: minute,
                }),
              )
              .execute();
          } else if (r.counter === 'free-write-ups') {
            // #3987: the account and every address it holds now count what
            // the person has used, so clearing an address before an erase,
            // or registering again with it, gives none back. What it raised
            // goes on the reservation, for a release to lower.
            freeWriteUpRaised = JSON.stringify(await raiseFreeWriteUps(trx, r.athleteId, used + 1));
          } else {
            const writeUps = r.counter === 'write-ups' ? 1 : 0;
            await trx
              .insertInto('hosted_ai_rider_month')
              .values({
                athlete_id: r.athleteId,
                month: r.month,
                write_ups: writeUps,
                re_plans: 1 - writeUps,
                ride_minutes: 0,
                ride_last_minute: null,
              })
              .onConflict((oc) =>
                oc.columns(['athlete_id', 'month']).doUpdateSet({
                  write_ups: sql`write_ups + ${writeUps}`,
                  re_plans: sql`re_plans + ${1 - writeUps}`,
                }),
              )
              .execute();
          }
          await trx
            .insertInto('hosted_ai_month')
            .values({ month: r.month, reserved: r.amount, spent: 0 })
            .onConflict((oc) =>
              oc.column('month').doUpdateSet({ reserved: sql`reserved + ${r.amount}` }),
            )
            .execute();
          await trx
            .insertInto('hosted_ai_reservation')
            .values({
              job_id: r.jobId,
              athlete_id: r.athleteId,
              month: r.month,
              counter: r.counter,
              reserved: r.amount,
              created_at: r.at,
              free_write_up_raised: freeWriteUpRaised,
            })
            .execute();
          return 'reserved';
        }),
      ),

    settleHostedAi: (athleteId, jobId, settlement) =>
      exclusive(() =>
        db.transaction().execute(async (trx) => {
          const row = await trx
            .selectFrom('hosted_ai_reservation')
            .selectAll()
            .where('athlete_id', '=', athleteId)
            .where('job_id', '=', jobId)
            .executeTakeFirst();
          if (row === undefined) return false;
          await settleReservation(trx, row, settlement);
          return true;
        }),
      ),

    hasHostedAiReservation: (athleteId, jobId) =>
      exclusive(async () => {
        const row = await db
          .selectFrom('hosted_ai_reservation')
          .select('job_id')
          .where('athlete_id', '=', athleteId)
          .where('job_id', '=', jobId)
          .executeTakeFirst();
        return row !== undefined;
      }),

    settleOpenHostedAi: () =>
      exclusive(() =>
        db.transaction().execute(async (trx) => {
          const rows = await trx.selectFrom('hosted_ai_reservation').selectAll().execute();
          for (const row of rows) await settleReservation(trx, row, 'worst-case');
          return rows.length;
        }),
      ),

    hostedAiMonth: (month) =>
      exclusive(async () => {
        const row = await db
          .selectFrom('hosted_ai_month')
          .select(['reserved', 'spent'])
          .where('month', '=', month)
          .executeTakeFirst();
        return { reserved: row?.reserved ?? 0, spent: row?.spent ?? 0 };
      }),

    hostedAiUsage: (athleteId, month) =>
      exclusive(async () => {
        // #3987: what the admission counts, the addresses' counts included.
        const free = await freeWriteUpsUsed(
          db,
          athleteId,
          await freeWriteUpAddresses(db, athleteId, false),
        );
        const counted = await db
          .selectFrom('hosted_ai_rider_month')
          .select(['write_ups', 're_plans', 'ride_minutes'])
          .where('athlete_id', '=', athleteId)
          .where('month', '=', month)
          .executeTakeFirst();
        return {
          athleteId,
          freeWriteUps: free,
          writeUps: counted?.write_ups ?? 0,
          rePlans: counted?.re_plans ?? 0,
          rideMinutes: counted?.ride_minutes ?? 0,
        };
      }),

    getAnalysisSetting: () =>
      exclusive(async () => {
        const row = await db.selectFrom('analysis_setting').selectAll().executeTakeFirst();
        const flag = (value: number | null): boolean | null =>
          value === null ? null : value === 1;
        return row === undefined
          ? undefined
          : {
              localUrl: row.local_url,
              localModel: row.local_model,
              reasoningTokens: row.reasoning_tokens,
              offerLocal: flag(row.offer_local),
              offerHosted: flag(row.offer_hosted),
              othersLocal: flag(row.others_local),
              updatedAt: row.updated_at,
              updatedBy: row.updated_by,
            };
      }),

    putAnalysisSetting: (record) =>
      exclusive(async () => {
        const flag = (value: boolean | null): number | null =>
          value === null ? null : value ? 1 : 0;
        const columns = {
          local_url: record.localUrl,
          local_model: record.localModel,
          reasoning_tokens: record.reasoningTokens,
          offer_local: flag(record.offerLocal),
          offer_hosted: flag(record.offerHosted),
          others_local: flag(record.othersLocal),
          updated_at: record.updatedAt,
          updated_by: record.updatedBy,
        };
        await db
          .insertInto('analysis_setting')
          .values({ slot: 1, ...columns })
          .onConflict((conflict) => conflict.column('slot').doUpdateSet(columns))
          .execute();
      }),

    clearAnalysisSetting: () =>
      exclusive(async () => {
        const result = await db.deleteFrom('analysis_setting').executeTakeFirst();
        return Number(result.numDeletedRows) > 0;
      }),

    getHostedModelKey: () =>
      exclusive(async () => {
        const row = await db.selectFrom('hosted_model_key').selectAll().executeTakeFirst();
        return row === undefined
          ? undefined
          : {
              athleteId: row.athlete_id,
              url: row.url,
              model: row.model,
              iv: row.iv,
              ciphertext: row.ciphertext,
              setAt: row.set_at,
            };
      }),

    clearHostedModelKey: (at) =>
      exclusive(() =>
        scrubbing(() =>
          db.transaction().execute(async (trx) => {
            const before = await trx
              .selectFrom('hosted_model_key')
              .select('url')
              .where('slot', '=', 1)
              .executeTakeFirst();
            const result = await trx.deleteFrom('hosted_model_key').executeTakeFirst();
            // #3512: a cleared key has left its origin too, so a key set
            // anywhere later never finds a consent given to the old one.
            const was = before === undefined ? undefined : originOf(before.url);
            if (was !== undefined) await withdrawOperatorOriginConsents(trx, was, at);
            return Number(result.numDeletedRows) > 0;
          }),
        ),
      ),

    putAthleteHostedKey: (athleteId, key) =>
      exclusive(() =>
        scrubbing(() =>
          db.transaction().execute(async (trx) => {
            // ONE statement for the athlete's existence and the write, as for
            // the operator's key above.
            const written = await sql<{ athlete_id: string }>`
              insert into athlete_hosted_key
                (athlete_id, url, model, iv, ciphertext, set_at, reasoning_tokens)
              select id, ${key.url}, ${key.model}, ${key.iv}, ${key.ciphertext}, ${key.setAt},
                ${key.reasoningTokens ?? null}
              from athlete where id = ${athleteId}
              on conflict (athlete_id) do update set
                url = excluded.url, model = excluded.model,
                iv = excluded.iv, ciphertext = excluded.ciphertext, set_at = excluded.set_at,
                reasoning_tokens = excluded.reasoning_tokens
              returning athlete_id`.execute(trx);
            if (written.rows.length === 0) return { outcome: 'no-athlete' } as const;
            // Q10: a consent names an origin, and a key at another one is not
            // consented to. Its masking list goes with it, in this transaction
            // (#4213): never a consent gone and the list left behind.
            const withdrawn = await trx
              .deleteFrom('athlete_hosted_consent')
              .where('athlete_id', '=', athleteId)
              .where('origin', '!=', new URL(key.url).origin)
              .executeTakeFirst();
            // #4032 (the Fable review of #3979): a consent given to the SHARED
            // key, under its words (whose key it is, the free write-ups), is
            // no consent to the rider's own key at the same origin: withdrawn,
            // with their list, so the app shows the own-key consent unticked.
            // Every consent kept was given under the own-key words, so it is
            // never the shared key's (#3991): a rider who later removes this
            // key agrees to the shared key anew.
            const shared = await trx
              .deleteFrom('athlete_hosted_consent')
              .where('athlete_id', '=', athleteId)
              .where('shared', '=', 1)
              .executeTakeFirst();
            // Either withdrawal takes the list with it, here (#4213, #4265).
            if (Number(withdrawn.numDeletedRows) + Number(shared.numDeletedRows) > 0) {
              await tombstoneMaskingList(trx, athleteId, key.setAt);
            }
            return { outcome: 'stored' } as const;
          }),
        ),
      ),

    getAthleteHostedKey: (athleteId) =>
      exclusive(async () => {
        const row = await db
          .selectFrom('athlete_hosted_key')
          .selectAll()
          .where('athlete_id', '=', athleteId)
          .executeTakeFirst();
        return row === undefined
          ? undefined
          : {
              athleteId: row.athlete_id,
              url: row.url,
              model: row.model,
              iv: row.iv,
              ciphertext: row.ciphertext,
              setAt: row.set_at,
              ...(row.reasoning_tokens === null ? {} : { reasoningTokens: row.reasoning_tokens }),
            };
      }),

    clearAthleteHostedKey: (athleteId, removal) =>
      exclusive(() =>
        scrubbing(() =>
          db.transaction().execute(async (trx) => {
            const result = await trx
              .deleteFrom('athlete_hosted_key')
              .where('athlete_id', '=', athleteId)
              .executeTakeFirst();
            const removed = Number(result.numDeletedRows) > 0;
            const operators = await trx
              .selectFrom('hosted_model_key')
              .select('athlete_id')
              .where('slot', '=', 1)
              .executeTakeFirst();
            const theirs = operators !== undefined && operators.athlete_id === athleteId;
            const shared = operators !== undefined && !theirs && removal.shareMode;
            if (!theirs && !shared) {
              // #4301: no key left to use, so the list goes (#1251), here and
              // not after a status read, so a key and list the rider sends
              // meanwhile are never split.
              await tombstoneMaskingList(trx, athleteId, removal.at);
              return removed;
            }
            if (!removed || !shared) return removed;
            // #3512 (the reviews of #3979): the rider falls back to the
            // operator's key, held for another athlete and offered in Share
            // mode. Their consent was to their OWN key, and is never carried
            // over: withdrawn with their list, in the key's own transaction,
            // so no job is admitted between the two under the old consent.
            const withdrawn = await trx
              .deleteFrom('athlete_hosted_consent')
              .where('athlete_id', '=', athleteId)
              .executeTakeFirst();
            if (Number(withdrawn.numDeletedRows) > 0) {
              await tombstoneMaskingList(trx, athleteId, removal.at);
            }
            return removed;
          }),
        ),
      ),

    putHostedConsent: (consent, shareMode, kind) =>
      exclusive(() =>
        db.transaction().execute(async (trx) => {
          const own = await trx
            .selectFrom('athlete_hosted_key')
            .select('athlete_id')
            .where('athlete_id', '=', consent.athleteId)
            .executeTakeFirst();
          const operators = await trx
            .selectFrom('hosted_model_key')
            .select(['url', 'athlete_id'])
            .where('slot', '=', 1)
            .executeTakeFirst();
          // The kind of key the rider reads now, as `hosted-settings.ts`
          // §`standing` reads it: their own, or the operator's key held for
          // them; else the operator's key offered to them in Share mode; else
          // none.
          const reads: HostedConsentKind | undefined =
            own !== undefined ||
            (operators !== undefined && operators.athlete_id === consent.athleteId)
              ? 'own'
              : operators !== undefined && shareMode
                ? 'shared'
                : undefined;
          const shared =
            reads === 'shared' && hostedKeyOriginOf(operators?.url ?? '') === consent.origin;
          // #4250: the rider agreed to the key their app showed them; a key
          // changed since (on another device, say) is not what they read.
          // `own` needs a key of that kind to read, `shared` the shared key at
          // the consent's origin: with neither, nothing is written.
          if (kind !== undefined && (kind === 'shared' ? !shared : reads !== 'own')) {
            return { outcome: 'key-changed' } as const;
          }
          const written = await sql<{ athlete_id: string }>`
            insert into athlete_hosted_consent (athlete_id, origin, recorded_at, shared)
            select id, ${consent.origin}, ${consent.recordedAt}, ${shared ? 1 : 0}
            from athlete where id = ${consent.athleteId}
            on conflict (athlete_id) do update set
              origin = excluded.origin, recorded_at = excluded.recorded_at, shared = excluded.shared
            returning athlete_id`.execute(trx);
          return written.rows.length > 0
            ? ({ outcome: 'stored' } as const)
            : ({ outcome: 'no-athlete' } as const);
        }),
      ),

    getHostedConsent: (athleteId) =>
      exclusive(async () => {
        const row = await db
          .selectFrom('athlete_hosted_consent')
          .selectAll()
          .where('athlete_id', '=', athleteId)
          .executeTakeFirst();
        return row === undefined
          ? undefined
          : {
              athleteId: row.athlete_id,
              origin: row.origin,
              recordedAt: row.recorded_at,
              ...(row.shared === 1 ? { shared: true } : {}),
            };
      }),

    withdrawUnsharedConsents: (at) =>
      exclusive(() =>
        db.transaction().execute(async (trx) => {
          const held = await trx
            .selectFrom('hosted_model_key')
            .select(['url', 'athlete_id'])
            .where('slot', '=', 1)
            .executeTakeFirst();
          const origin = held === undefined ? undefined : originOf(held.url);
          if (held === undefined || origin === undefined) return 0;
          return withdrawOperatorOriginConsents(trx, origin, at, {
            except: held.athlete_id,
            unshared: true,
          });
        }),
      ),

    clearHostedConsent: (athleteId, masking) =>
      // A list holds privacy zones: its body is scrubbed as a sync delete's is (#1796).
      exclusive(() =>
        scrubbing(() =>
          db.transaction().execute(async (trx) => {
            const result = await trx
              .deleteFrom('athlete_hosted_consent')
              .where('athlete_id', '=', athleteId)
              .executeTakeFirst();
            // #4277: the list goes in the consent's own transaction, so a
            // consent and list sent since cannot fall between the two.
            await tombstoneMaskingList(trx, athleteId, masking.at);
            return Number(result.numDeletedRows) > 0;
          }),
        ),
      ),

    withdrawRefusedConsent: (athleteId, read, at) =>
      exclusive(() =>
        scrubbing(() =>
          db.transaction().execute(async (trx) => {
            // #4213: the key rows the read decided on, pinned as the consent is.
            const own = await trx
              .selectFrom('athlete_hosted_key')
              .select('athlete_id')
              .where('athlete_id', '=', athleteId)
              .executeTakeFirst();
            if (own !== undefined) return false;
            const operators = await trx
              .selectFrom('hosted_model_key')
              .select('athlete_id')
              .where('slot', '=', 1)
              .where('athlete_id', '=', read.operator.athleteId)
              .where('url', '=', read.operator.url)
              .executeTakeFirst();
            if (operators === undefined) return false;
            const withdrawn = await trx
              .deleteFrom('athlete_hosted_consent')
              .where('athlete_id', '=', athleteId)
              .where('origin', '=', read.consent.origin)
              .where('recorded_at', '=', read.consent.recordedAt)
              .where('shared', '=', read.consent.shared === true ? 1 : 0)
              .executeTakeFirst();
            if (Number(withdrawn.numDeletedRows) === 0) return false;
            // The list goes in the same transaction: no consent gone with it left behind.
            await tombstoneMaskingList(trx, athleteId, at);
            return true;
          }),
        ),
      ),

    putTacticsConsent: (consent) =>
      exclusive(async () => {
        const written = await sql<{ athlete_id: string }>`
          insert into athlete_tactics_consent (athlete_id, model_address, recorded_at)
          select id, ${consent.modelAddress}, ${consent.recordedAt}
          from athlete where id = ${consent.athleteId}
          on conflict (athlete_id) do update set
            model_address = excluded.model_address, recorded_at = excluded.recorded_at
          returning athlete_id`.execute(db);
        return written.rows.length > 0
          ? ({ outcome: 'stored' } as const)
          : ({ outcome: 'no-athlete' } as const);
      }),

    getTacticsConsent: (athleteId) =>
      exclusive(async () => {
        const row = await db
          .selectFrom('athlete_tactics_consent')
          .selectAll()
          .where('athlete_id', '=', athleteId)
          .executeTakeFirst();
        return row === undefined
          ? undefined
          : {
              athleteId: row.athlete_id,
              modelAddress: row.model_address,
              recordedAt: row.recorded_at,
            };
      }),

    clearTacticsConsent: (athleteId) =>
      exclusive(async () => {
        const result = await db
          .deleteFrom('athlete_tactics_consent')
          .where('athlete_id', '=', athleteId)
          .executeTakeFirst();
        return Number(result.numDeletedRows) > 0;
      }),

    listInstanceKeys: () =>
      exclusive(async () => {
        const rows = await db.selectFrom('instance_key').selectAll().orderBy('key_id').execute();
        return rows.map((row) => ({
          keyId: row.key_id,
          role: row.role,
          publicKey: row.public_key,
          iv: row.iv,
          wrapped: row.wrapped,
          serial: row.serial,
          createdAt: row.created_at,
          supersededAt: row.superseded_at,
        }));
      }),

    listInstanceKeyStatements: () =>
      exclusive(async () => {
        const rows = await db
          .selectFrom('instance_key_statement')
          .selectAll()
          .orderBy('issued_at')
          .orderBy('key_id')
          .execute();
        return rows.map((row) => ({
          keyId: row.key_id,
          kind: row.kind,
          issuedAt: row.issued_at,
          notAfter: row.not_after,
          body: row.body,
          signature: row.signature,
        }));
      }),

    putInstanceKey: (key) =>
      exclusive(async () => {
        await db.insertInto('instance_key').values(instanceKeyValues(key)).execute();
      }),

    addEncryptionKey: (key, hybrid) =>
      exclusive(() =>
        db.transaction().execute(async (trx) => {
          // An encryption key supersedes the current encryption key, and a
          // hybrid key the current hybrid key (#3913): never each other.
          for (const each of hybrid === undefined ? [key] : [key, hybrid]) {
            await trx
              .updateTable('instance_key')
              .set({ superseded_at: each.createdAt })
              .where('role', '=', each.role)
              .where('superseded_at', 'is', null)
              .execute();
            await trx.insertInto('instance_key').values(instanceKeyValues(each)).execute();
          }
        }),
      ),

    putInstanceKeyStatement: (statement, expiredBy) =>
      exclusive(() =>
        db.transaction().execute(async (trx) => {
          await trx
            .insertInto('instance_key_statement')
            .values(instanceKeyStatementValues(statement))
            .execute();
          await trx
            .deleteFrom('instance_key_statement')
            .where('kind', '=', 'key')
            .where('not_after', '<=', expiredBy)
            .execute();
        }),
      ),

    deleteInstanceKeys: (keyIds) =>
      exclusive(() =>
        scrubbing(async () => {
          if (keyIds.length === 0) return;
          await db.transaction().execute(async (trx) => {
            await trx.deleteFrom('instance_key_statement').where('key_id', 'in', keyIds).execute();
            await trx.deleteFrom('instance_key').where('key_id', 'in', keyIds).execute();
          });
        }),
      ),

    replaceIdentityKey: (key, endorsement) =>
      exclusive(() =>
        scrubbing(() =>
          db.transaction().execute(async (trx) => {
            // Everything the old identity key signed goes with it: a key
            // statement it signed would not verify under the new key.
            await trx.deleteFrom('instance_key_statement').execute();
            await trx.deleteFrom('instance_key').where('role', '=', 'identity').execute();
            await trx.insertInto('instance_key').values(instanceKeyValues(key)).execute();
            if (endorsement !== undefined) {
              await trx
                .insertInto('instance_key_statement')
                .values(instanceKeyStatementValues(endorsement))
                .execute();
            }
          }),
        ),
      ),

    clearInstanceKeys: () =>
      exclusive(() =>
        scrubbing(() =>
          db.transaction().execute(async (trx) => {
            await trx.deleteFrom('instance_key_statement').execute();
            await trx.deleteFrom('instance_key').execute();
          }),
        ),
      ),

    claimIdentityKey: (key) =>
      exclusive(async () => {
        // The partial unique index `instance_key_one_identity` (0015) is the
        // guard: a second identity row is a conflict, and a conflict keeps
        // nothing rather than throwing.
        const result = await db
          .insertInto('instance_key')
          .values(instanceKeyValues({ ...key, role: 'identity' }))
          .onConflict((conflict) => conflict.doNothing())
          .executeTakeFirst();
        return Number(result.numInsertedOrUpdatedRows ?? 0n) === 1;
      }),

    takeInstanceKeyLease: (holder, now, expiresAt) =>
      exclusive(async () => {
        const result = await db
          .insertInto('instance_key_lease')
          .values({ name: 'keys', holder, expires_at: expiresAt })
          .onConflict((conflict) =>
            conflict
              .column('name')
              .doUpdateSet({ holder, expires_at: expiresAt })
              .where('instance_key_lease.expires_at', '<=', now),
          )
          .executeTakeFirst();
        return Number(result.numInsertedOrUpdatedRows ?? 0n) === 1;
      }),

    renewInstanceKeyLease: (holder, expiresAt) =>
      exclusive(async () => {
        const result = await db
          .updateTable('instance_key_lease')
          .set({ expires_at: expiresAt })
          .where('name', '=', 'keys')
          .where('holder', '=', holder)
          .executeTakeFirst();
        return Number(result.numUpdatedRows) === 1;
      }),

    releaseInstanceKeyLease: (holder) =>
      exclusive(async () => {
        await db
          .deleteFrom('instance_key_lease')
          .where('name', '=', 'keys')
          .where('holder', '=', holder)
          .execute();
      }),

    close: () =>
      inside === undefined
        ? exclusive(() => db.destroy())
        : Promise.reject(new Error('An operator action’s store is closed by its transaction.')),
  };
}
