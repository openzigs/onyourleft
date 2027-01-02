// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The instance's tables, as Kysely sees them (#769).
 *
 * This is the TYPE of the schema; the schema itself is whatever the migrations
 * in `migrations/` build, and `migrations.test.ts` reads it back from
 * `sqlite_schema` rather than trusting either. The shape follows #769's
 * entity diagram, which is a starting point: #37, #772 and #785 own their
 * tables' final shape and change it with migrations of their own.
 *
 * ## Conventions
 *
 * - Columns are `snake_case`; the port in `sql-store.ts` speaks camelCase, as
 *   `packages/store`'s records do (ADR 0005 F: the instance mirrors the local
 *   store's shape), and converts at the one place it reads and writes a row.
 * - Times are integer **Unix seconds**, `packages/store`'s `UnixSeconds`.
 * - ⚠️ **Every athlete-scoped table names its owner in a column called
 *   `athlete_id`.** That is not a style note: `eraseAthlete` deletes by that
 *   column. The erasure test finds the athlete-scoped tables by their foreign
 *   keys to `athlete` and fails on one whose column is called anything else,
 *   and it requires a reference between two athlete-scoped tables to carry
 *   `athlete_id` on both sides (#842's review: a session could otherwise name
 *   another athlete's device key and block that athlete's erasure).
 * - A session stores the SHA-256 of its token and never the token, so a copy
 *   of this database authenticates nobody.
 */

import type { Generated } from 'kysely';

import type { SignInCount, SignInDevice, SignInKind, SignInRefusal } from './sign-ins.ts';

/** An account on this instance. */
export interface AthleteTable {
  readonly id: string;
  readonly display_name: string;
  readonly created_at: number;
  readonly registration_state: string;
  /** When a moderator suspended the account, or `null` (#83). Added by migration 0007. */
  readonly suspended_at: number | null;
  /** When a moderator hid the display name, or `null` (#83). Added by migration 0007. */
  readonly display_name_hidden_at: number | null;
  /**
   * When the rider confirmed they are 18 or over, or `null` (#775, ruling Q5).
   * A confirmation's date, never a birth date. Added by migration 0008.
   */
  readonly adult_confirmed_at: number | null;
  /**
   * When the account became active — registered active, or approved — or
   * `null` while it never has (#775). Added by migration 0008.
   */
  readonly activated_at: number | null;
  /**
   * When the operator's `load-accounts add` made this throwaway account for a
   * load run, or `null` for every rider's account (#1383). Added by migration 0032.
   */
  readonly load_run_at: number | null;
  /**
   * When the rider gave the explicit consent to health data at sign-up, or
   * `null` (#3509, ADR 0105 D-4.5). Added by migration 0055.
   */
  readonly health_data_consented_at: Generated<number | null>;
  /**
   * Which wording of that consent the rider agreed to, or `null` (#3515):
   * one of `auth/health-data-consent.ts` §`HEALTH_DATA_CONSENT_VERSIONS`.
   * Added by migration 0059.
   */
  readonly health_data_consent_version: Generated<string | null>;
  /**
   * How the account joined, or `null`: not kept (#5119, ADR 0130 D-7). Added
   * by the migration `athlete-joined-by`.
   */
  readonly joined_by: Generated<'invitation' | 'approval' | 'open' | null>;
}

/**
 * A consent to health data that a later one superseded (#3982), moved here
 * from the athlete's columns in the transaction that recorded the later one:
 * the evidence of what the rider agreed to until then. Added by migration 0066.
 */
export interface EarlierHealthDataConsentTable {
  readonly id: Generated<number>;
  readonly athlete_id: string;
  /** The wording's version, or `null` for a consent given before migration 0059 kept one. */
  readonly version: string | null;
  readonly consented_at: number;
  readonly superseded_at: number;
}

/**
 * An athlete's username (#3509, ADR 0105 D-2.2), case-folded and unique on
 * the instance. Its own table, so no read of an athlete carries it to another
 * rider. Added by migration 0055.
 */
export interface AthleteUsernameTable {
  readonly athlete_id: string;
  readonly username: string;
  readonly set_at: number;
}

/**
 * A mailed billing token's SHA-256 (#3509, ADR 0105 D-2.3, ADR 0106 D-5.1):
 * single use, short-lived, its own kind. Added by migration 0055.
 */
export interface BillingTokenTable {
  readonly token_sha256: string;
  readonly athlete_id: string;
  /** The address it was mailed to: re-checked when it is spent. */
  readonly address: string;
  readonly expires_at: number;
  readonly used_at: number | null;
}

/**
 * A billing session's SHA-256 (#3509): what a billing token's POST opens, and
 * which reaches billing alone. Never in `session`. Added by migration 0055.
 */
export interface BillingSessionTable {
  readonly token_sha256: string;
  readonly athlete_id: string;
  readonly expires_at: number;
  /**
   * The established address whose token opened it, or `null` for a session
   * opened before migration 0057 (#3918), which answers nobody.
   */
  readonly address: Generated<string | null>;
}

/** An Ed25519 public key an athlete signs with (ADR 0014). */
export interface DeviceKeyTable {
  /**
   * The raw 32-byte key, lowercase hex — ADR 0014's own spelling, the one a
   * signed activity record carries (#772 settled it; #769's comment said
   * base64url before anything wrote a key).
   */
  readonly public_key: string;
  readonly athlete_id: string;
  readonly added_at: number;
  readonly revoked_at: number | null;
  /** When the key last signed in (#773). Added by migration 0004. */
  readonly last_used_at: number | null;
  /**
   * 1 while a suspended account's way out is all the key has signed in to, so
   * that its first full session is still a new device's (#5122, migration 0079).
   */
  readonly only_way_out: Generated<number>;
}

/** A signed-in session. */
export interface SessionTable {
  /** SHA-256 of the bearer token, lowercase hex. Never the token. */
  readonly token_sha256: string;
  readonly athlete_id: string;
  readonly device_key: string;
  readonly expires_at: number;
  readonly revoked_at: number | null;
  /** What the session reaches (#898): `leave` only a suspended athlete's way out. Added by migration 0012. */
  readonly scope: SessionScope;
}

/**
 * One sign-in, or one refused (#5122, migration 0079, ADR 0130 D-4). ⚠️ It has
 * no column an internet address could go in, and may never get one.
 */
export interface SignInTable {
  readonly id: Generated<number>;
  readonly athlete_id: string;
  /** Unix seconds. */
  readonly at: number;
  readonly kind: SignInKind;
  /** For `refused`, and for nothing else. */
  readonly why: SignInRefusal | null;
  readonly device_key: string;
  readonly device_kind: SignInDevice;
  /** Two capital letters, or `unknown`. */
  readonly country: string;
}

/** How many sign-ins got no row in an hour, for a fixed reason (migration 0079). */
export interface SignInCountTable {
  /** The hour's first second, in Unix seconds. */
  readonly hour: number;
  readonly reason: SignInCount;
  readonly count: number;
}

/** What a session reaches (#898, migration 0012). */
export type SessionScope = 'full' | 'leave';

/** A signed activity record an athlete sent (ADR 0014's canonical bytes). */
export interface ActivityRecordTable {
  readonly athlete_id: string;
  /** SHA-256 of the original file, which is its key in the blob store (#770). */
  readonly content_sha256: string;
  readonly signed_record: Uint8Array;
  readonly received_at: number;
  /**
   * The rider's "may be raced" consent, `0` or `1` (#793, migration 0011).
   * Defaults to `0`; not part of the signed record, because it is revocable.
   */
  readonly may_be_raced: Generated<number>;
  /**
   * The SHA-256 of the route a consented ride may be raced on, or `null` when
   * it is not offered (#331, migration 0025). Set by the device that signed
   * the ride, after its privacy-zone refusal; cleared by a revocation.
   */
  readonly race_route_sha256: Generated<string | null>;
  /**
   * The ride's ADR 0004 visibility, as the rider's device last sent it (#68,
   * migration 0038): `private` unless it says otherwise. Only `public`
   * reaches a shared leaderboard.
   */
  readonly visibility: Generated<ActivityVisibility>;
  /**
   * The byte length of the original file (#4318, migration 0067), counted
   * against the rider's storage limit; `null` on a row from before it, until
   * an instance with a limit measures the file.
   */
  readonly file_bytes: Generated<number | null>;
}

/** ADR 0004 decision A's three values (#68). */
export type ActivityVisibility = 'private' | 'followers' | 'public';

/** A segment published to this instance (#68, migration 0038). */
export interface SegmentTable {
  /** The first 32 hex digits of the SHA-256 of `definition`'s canonical JSON. */
  readonly id: string;
  /** Who published it first. Their erasure takes the segment and every effort on it. */
  readonly athlete_id: string;
  readonly name: string;
  readonly sport: 'ride' | 'run';
  /** The path length the instance measured from the definition, never one it was told. */
  readonly distance_metres: number;
  /** The definition as published: canonical JSON, path included. */
  readonly definition: string;
  /** Unix seconds: when it was published HERE. Rolling-window boards start no earlier. */
  readonly created_at: number;
}

/** One effort a rider shared on a published segment (#68, migration 0038). */
export interface SegmentEffortTable {
  /** Minted by the instance; opaque, and never an athlete's id. */
  readonly id: string;
  readonly athlete_id: string;
  readonly segment_id: string;
  /** The rider's synced ride it was found in: `activity_record`, by `(athlete_id, content_sha256)`. */
  readonly content_sha256: string;
  /** Unix seconds. */
  readonly started_at: number;
  readonly elapsed_seconds: number;
  /** `private-match` is the rider's own and never on a shared board. */
  readonly visibility: 'public' | 'private-match';
  /** Unix seconds. */
  readonly received_at: number;
  /**
   * Why the instance's own rule excluded it when it was shared (#69,
   * migration 0039), in words, or `null`.
   */
  readonly excluded_reason: Generated<string | null>;
}

/** One rider's flag on an effort, or on a segment as hazardous (#69, migration 0039). */
export interface SegmentFlagTable {
  readonly id: Generated<number>;
  /** The FLAGGER. */
  readonly athlete_id: string;
  readonly segment_id: string;
  /** The effort flagged, or `null` for the segment itself as hazardous. */
  readonly effort_id: string | null;
  /** Whose effort was flagged (`null` for a hazard flag); no foreign key. */
  readonly subject_athlete_id: string | null;
  /** The ride that effort was on: a flag outlasts the effort's id, which a re-share mints anew. */
  readonly subject_content_sha256: string | null;
  /** From a closed list: `segments.ts` §`EFFORT_FLAG_REASONS`, §`HAZARD_REASONS`. */
  readonly reason: string;
  /** Unix seconds. */
  readonly created_at: number;
}

/** Every exclusion and flag (#69, migration 0039). Append-only in the schema. */
export interface SegmentIntegrityLogTable {
  readonly id: Generated<number>;
  /** Unix seconds. */
  readonly at: number;
  readonly action: 'excluded' | 'flagged_effort' | 'flagged_hazardous';
  /** Who did it, or `null` for the instance's own rule or a flagger who erased their account. */
  readonly actor_athlete_id: string | null;
  /** Whose effort it was about, or `null` for a segment or a rider who erased their account. */
  readonly subject_athlete_id: string | null;
  readonly segment_id: string;
  readonly effort_id: string | null;
  readonly reason: string;
}

/** A group ride or a race. */
export interface RoomTable {
  readonly id: string;
  readonly kind: 'group' | 'race';
  readonly visibility: 'private' | 'public';
  readonly route_sha256: string;
  readonly physics_version: number;
}

/** What a room is ridden on, as the room core needs it (#780, migration 0005). */
export interface RoomCourseTable {
  readonly room_id: string;
  readonly length_metres: number;
  /** JSON: `[[fromMetres, percent], …]`, the first from 0, ascending. */
  readonly grades: string;
  readonly riding_position: 'upright' | 'hoods' | 'drops';
  readonly capacity: number | null;
  readonly countdown_ms: number | null;
  readonly rejoin_window_ms: number | null;
  /** Unix seconds: when this race left its lobby. It is never a lobby again. */
  readonly race_started_at: number | null;
  /** How many riders crossed the line: the highest place written (#785, 0013). */
  readonly finishers: Generated<number | null>;
  /** Unix seconds: when this race's room said it was over — everybody off the road (#785, 0013). */
  readonly race_finished_at: Generated<number | null>;
  /** `1` when the room drafts its riders, `0` when its maker turned drafting off (#787, 0024). */
  readonly drafting: Generated<number>;
  /** The room's draft strength, 0 to 100 whole percent; 100 unless its maker said otherwise (#4591, 0069). */
  readonly draft_strength_percent: Generated<number>;
  /** A lap race's laps, 1–100; `null` for any other room. Set with the next two or not at all (#1910, 0037). */
  readonly lap_laps: Generated<number | null>;
  /** A lap race's items: `1` on, `0` off; `null` for any other room (#1910, 0037). */
  readonly lap_items: Generated<number | null>;
  /** A lap race's own seed, 0 to 2³² − 1; `null` for any other room. Never sent to a client (#1910, 0037). */
  readonly lap_seed: Generated<number | null>;
}

/** One athlete's result in one room. */
export interface ResultTable {
  readonly room_id: string;
  readonly athlete_id: string;
  readonly finish_ms: number | null;
  readonly flags: number;
  /** 1 first, from the room's finish order; `null` for a rider who did not finish (#785, 0013). */
  readonly place: number | null;
  /** Mean power over the race per kilogram of declared mass (ruling Q17), or `null`. */
  readonly watts_per_kilogram: number | null;
  /** JSON: the durations, in seconds, of every plausibility ceiling breached. */
  readonly flagged_seconds: Generated<string>;
}

/** A room a rider made, and the digest of its code (#784, migration 0013). */
export interface PrivateRoomTable {
  readonly room_id: string;
  /** SHA-256 of the room code, lower-case hex. Never the code. */
  readonly code_sha256: string;
  /** 1 when the shared route is ridden as a loop. */
  readonly route_loop: number;
  readonly created_at: number;
  /** Unix seconds: when the room was over. Never opened again after. */
  readonly closed_at: number | null;
  /** Unix seconds: when its creator said a PUBLIC room starts (#788, migration 0033); `NULL` for one shared by its code. */
  readonly starts_at: number | null;
  /**
   * The id of the built-in course the room names (#4590, ADR 0115, migration
   * 0068): `NULL` for a room on its creator's own route. Never geometry.
   */
  readonly built_in_course: string | null;
}

/** Who may be ticketed into a private room (#784, migration 0013). */
export interface RoomMemberTable {
  readonly room_id: string;
  readonly athlete_id: string;
  readonly role: 'creator' | 'rider';
  readonly joined_at: number;
}

/** A nonce issued to a public key (#772). Not athlete-scoped: see migration 0004. */
export interface AuthChallengeTable {
  readonly nonce: string;
  readonly public_key: string;
  readonly expires_at: number;
  readonly used_at: number | null;
}

/** A one-time recovery code, as its SHA-256 (#773, ruling Q1). */
export interface RecoveryCodeTable {
  readonly code_sha256: string;
  readonly athlete_id: string;
  readonly created_at: number;
  readonly used_at: number | null;
}

/** A code one device minted so another can be added to the athlete (#773). */
export interface LinkCodeTable {
  readonly code_sha256: string;
  readonly athlete_id: string;
  /** The device key that minted it — this athlete's, by the composite foreign key. */
  readonly minted_by_key: string;
  readonly expires_at: number;
  readonly used_at: number | null;
}

/** A name an athlete had before, and when it changed: #789's audit trail (#774). */
export interface DisplayNameChangeTable {
  readonly id: Generated<number>;
  readonly athlete_id: string;
  readonly previous_name: string;
  readonly changed_at: number;
}

/**
 * An athlete's address for email recovery — only where the operator enabled
 * it (#773), and only once the athlete confirmed it (#865).
 */
export interface RecoveryEmailTable {
  readonly athlete_id: string;
  readonly address: string;
  /**
   * When `/confirm` bound it, Unix seconds; `null` for an address bound
   * before migration 0019, which is established (#1194, ADR 0047 D-8).
   */
  readonly confirmed_at: number | null;
  /** The key that gave the address (its binder); `null` before migration 0019. */
  readonly bound_by_key: string | null;
}

/** An email recovery link's token, as its SHA-256 (#773). */
export interface EmailRecoveryTokenTable {
  readonly token_sha256: string;
  readonly athlete_id: string;
  readonly expires_at: number;
  readonly used_at: number | null;
  /** The address it was mailed to (#1194, migration 0019). */
  readonly address: string | null;
  /**
   * The key a `recover` added with it, written on the one token it spent
   * (#3795, migration 0054): what a reset retried after its answer was lost
   * matches, since a token that reset voided has the same `used_at`.
   */
  readonly added_key: Generated<string | null>;
}

/**
 * An address an athlete gave, waiting to be confirmed (#865), and the SHA-256
 * of the mailed token. Added by migration 0006.
 */
export interface RecoveryEmailConfirmationTable {
  readonly token_sha256: string;
  readonly athlete_id: string;
  readonly address: string;
  readonly expires_at: number;
  readonly used_at: number | null;
  /** The key that gave the address, or `null` before migration 0018 (#1193). */
  readonly requested_by_key: Generated<string | null>;
  /**
   * When another key's confirmation of the same address bound it first
   * (#1194, migration 0019): this one is spent, and `confirmation_superseded`.
   */
  readonly superseded_at: Generated<number | null>;
}

/**
 * One account-security change (#1193, ADR 0047 D-8, migration 0018), and the
 * device key that authorised it.
 */
export interface AccountChangeTable {
  readonly id: Generated<number>;
  readonly athlete_id: string;
  readonly at: number;
  readonly kind: string;
  /** `null` for what the operator did (migration 0076), and for nothing else. */
  readonly actor_key: string | null;
  /** The key added or revoked, where the change is about a key. */
  readonly subject_key: string | null;
  /** How a key was added: `link_code`, `recovery_code` or `email_token`. */
  readonly via: string | null;
  /** The address added or cleared, where the change is about one. */
  readonly address: string | null;
}

/** How far one device has acknowledged its athlete's account-change log (#1193). */
export interface AccountChangeMarkTable {
  readonly athlete_id: string;
  readonly device_key: string;
  readonly acknowledged_through: number;
  readonly acknowledged_at: number;
}

/** One athlete blocking another (#83): the blocker's row. */
export interface BlockTable {
  readonly athlete_id: string;
  /** No foreign key: `eraseAthlete` removes the rows naming an erased athlete (migration 0007). */
  readonly blocked_athlete_id: string;
  readonly created_at: number;
  /** Opaque and random, never the blocked athlete's id: the column's default makes it (migration 0035, #1529). */
  readonly handle: Generated<string>;
  /** The name a race's result showed the blocker on the row they blocked from, or `NULL` (#1529). */
  readonly shown_name: string | null;
  /** 1 when the blocker gave the blocked athlete's id themselves, else 0 (migration 0070). */
  readonly by_id: Generated<number>;
}

/** A report (#83): the reporter's row, or the room's own for a flag (#789, migration 0031). */
export interface ReportTable {
  readonly id: Generated<number>;
  /** The reporter; `null` for a flag a room filed (#789). */
  readonly athlete_id: string | null;
  readonly target_athlete_id: string;
  readonly reason: string;
  readonly created_at: number;
  readonly closed_at: number | null;
  readonly closed_by_athlete_id: string | null;
  readonly outcome: string | null;
  /** The room it was made from, and the room's tick then (#789). */
  readonly room_id: string | null;
  readonly room_tick: number | null;
  /** A plausibility flag's breached ceiling (#789): its duration and W/kg. Emptied when its rider erases their account (#5309). */
  readonly flag_duration_seconds: number | null;
  readonly flag_ceiling_watts_per_kilogram: number | null;
}

/** A rider removed from a room by its host or a moderator (#789): the removed rider's row. */
export interface RoomRemovalTable {
  readonly room_id: string;
  readonly athlete_id: string;
  readonly removed_at: number;
}

/** One moderator action (#83). Append-only: the schema refuses an UPDATE or a DELETE. */
export interface ModerationLogTable {
  readonly id: Generated<number>;
  readonly actor_athlete_id: string;
  readonly action: string;
  readonly target_athlete_id: string | null;
  readonly report_id: number | null;
  readonly reason: string;
  readonly at: number;
  /** The room the action was taken in (#789). */
  readonly room_id: Generated<string | null>;
}

/**
 * One action taken as the instance's operator (#2602, migration 0040), from
 * the app's Operate area or the operator's CLI. Append-only: the schema
 * refuses an UPDATE or a DELETE. No foreign key: erasure keeps it.
 */
export interface OperatorLogTable {
  readonly id: Generated<number>;
  /** Unix seconds. */
  readonly at: number;
  /**
   * Since migration 0044 (#2641) also the admin pages, by listener (ADR 0069
   * D-8); since 0048 (#2784) the setup wizard and the instance's own start.
   */
  readonly source: 'app' | 'cli' | 'admin_tunnel' | 'admin_loopback' | 'setup' | 'start';
  /**
   * The owner's athlete for `app`; `NULL` for `cli`, `setup` and `start`,
   * which have none; the owner's athlete, or `NULL` for an `admin_refused`
   * count, for an admin source.
   */
  readonly actor_athlete_id: string | null;
  readonly action: string;
  readonly detail: string | null;
  readonly outcome: 'done' | 'refused' | 'failed';
  /**
   * The passkey an admin sign-in used (migration 0072, ADR 0130 D-6), or
   * `NULL`. ⚠️ No route returns it: a read of this table names its columns.
   */
  readonly passkey_id: string | null;
  /**
   * The account an entry about one rider is about (the migration
   * `operator-log-account`, ADR 0130 D-6), or `NULL`. Plain text and no
   * foreign key. ⚠️ No route returns it.
   */
  readonly account_id: Generated<string | null>;
}

/**
 * A one-time code for the admin pages (#2641, migration 0044, ADR 0069 D-1),
 * kept only as the SHA-256 of its normalised form. Single use, ten minutes.
 */
export interface AdminCodeTable {
  readonly code_sha256: string;
  /** Unix seconds. */
  readonly minted_at: number;
  readonly expires_at: number;
  readonly used_at: number | null;
  readonly minted_by: 'cli' | 'app';
}

/**
 * A browser's admin session (#2641, migration 0044, ADR 0069 D-4): the
 * cookie's token and the CSRF token kept only as SHA-256s.
 */
export interface AdminSessionTable {
  readonly token_sha256: string;
  readonly athlete_id: string;
  /** The `OYL_INSTANCE_OWNER_KEY` the athlete held at sign-in. */
  readonly owner_key: string;
  readonly listener: 'tunnel' | 'loopback';
  readonly strength: 'code' | 'passkey';
  readonly csrf_sha256: string;
  /** Unix seconds. */
  readonly created_at: number;
  readonly last_seen_at: number;
  /** Two hours after `created_at`, whatever use it saw. */
  readonly expires_at: number;
  /** When its passkey last answered in it (migration 0071, ADR 0130 D-6); `NULL` for a code's. */
  readonly passkey_answered_at: number | null;
  /** How many riders its pages have shown since that answer (#5119, migration `operator-log-account`). */
  readonly riders_shown: number;
  /**
   * The route table's path of the page that asked for a read check and, for
   * Accounts, the number of its page (`?page=3`), or `NULL`.
   */
  readonly read_page: string | null;
  /** The account that page is about, or `NULL` (#5119, migration `admin-read-account`). */
  readonly read_account: string | null;
}

/** The one name the admin listener's pages are served at (#5122, migration 0071, ADR 0130 D-2.9). */
export interface AdminHostTable {
  readonly slot: 1;
  /** `oyl-` and eight letters and digits: what stands before `.localhost`. */
  readonly label: string;
  /** Unix seconds. */
  readonly made_at: number;
}

/**
 * One of the owner's passkeys for the admin pages (#2642, migration 0045,
 * ADR 0069 D-1). It names no athlete: it is whoever holds
 * `OYL_INSTANCE_OWNER_KEY`'s.
 */
export interface AdminPasskeyTable {
  readonly id: string;
  /** base64url, unique. */
  readonly credential_id: string;
  readonly rp_id: string;
  readonly algorithm: 'ed25519' | 'es256';
  /** Ed25519's 32 bytes, or P-256's uncompressed point, as lowercase hex. */
  readonly public_key: string;
  readonly sign_count: number;
  /** base64url: the WebAuthn user handle it was enrolled under. */
  readonly user_handle: string;
  /** The `OYL_INSTANCE_OWNER_KEY` held at enrolment: no other owner's passkey. */
  readonly owner_key: string;
  readonly label: string;
  readonly listener: 'tunnel' | 'loopback';
  /** Unix seconds. */
  readonly enrolled_at: number;
  readonly last_used_at: number | null;
  /** `NULL` until `operator admin-passkeys confirm`, for one enrolled through the tunnel. */
  readonly confirmed_at: number | null;
}

/** Which passkey opened which admin session (#2642, migration 0045). */
export interface AdminPasskeySessionTable {
  readonly token_sha256: string;
  readonly passkey_id: string;
}

/** A WebAuthn challenge issued and not yet answered (#2642, migration 0045, ADR 0069 D-4). */
export interface AdminChallengeTable {
  readonly challenge_sha256: string;
  readonly purpose: 'sign_in' | 'enrol' | 'step_up' | 'read';
  /** `NULL` for a sign-in's; the session's otherwise. */
  readonly session_sha256: string | null;
  /**
   * A step-up's action, and the SHA-256 of its canonical fields. A read
   * check's action is `read`, and it binds no fields. `NULL` otherwise.
   */
  readonly action: string | null;
  readonly fields_sha256: string | null;
  /** An enrolment's WebAuthn user handle, base64url; `NULL` otherwise. */
  readonly user_handle: string | null;
  /** Unix seconds. */
  readonly expires_at: number;
}

/**
 * One run of the operator's `backup` or `backup-loop` (#2606, migration 0042):
 * what it made, or that it failed, by name. Deleted 30 days after its run.
 */
export interface BackupRecordTable {
  readonly id: Generated<number>;
  /** When the run started, Unix seconds. */
  readonly at: number;
  readonly outcome: 'done' | 'failed';
  /** A failed run's error, by name only. */
  readonly error: string | null;
  /** The snapshot directory's name, never its path. */
  readonly snapshot: string | null;
  readonly row_count: number | null;
  readonly blob_count: number | null;
  readonly database_sha256: string | null;
  readonly size_bytes: number | null;
  readonly off_box: 'copied' | 'failed' | 'not-configured' | null;
  readonly removed: number | null;
  readonly backups_free_bytes: number | null;
  readonly off_box_free_bytes: number | null;
  /** The backup service's interval: set by `backup-loop` only. */
  readonly interval_seconds: number | null;
}

/** Which run holds a backup folder (#2606, migration 0042): one row per folder. */
export interface BackupLeaseTable {
  /** SHA-256 of the folder's path, hex: never the path. */
  readonly place: string;
  readonly token: string;
  /** The holder's container and process, for an operator reading the row. */
  readonly holder: string;
  /** When the holder last showed it was alive, Unix ms. */
  readonly heartbeat_at: number;
}

/** The owner's "back up now" (#2606, migration 0042): waiting while `record_id` is `NULL`. */
export interface BackupRequestTable {
  readonly id: Generated<number>;
  /** Unix seconds. */
  readonly requested_at: number;
  /** The record of the run that served it. */
  readonly record_id: number | null;
}

/**
 * A notice of illegal content, from anybody (#907, migration 0026). Append-only:
 * the schema refuses a DELETE, and every UPDATE but the erasure of its notifier
 * details (#1381, migration 0036). No column is a client address.
 */
export interface NoticeTable {
  readonly id: Generated<number>;
  readonly received_at: number;
  readonly kind: 'illegal_content' | 'intimate_image';
  readonly explanation: string;
  /** A JSON array of item identifiers (`@onyourleft/domain` §`moderation-item.ts`). */
  readonly items: string;
  readonly location: string | null;
  readonly notifier_name: string | null;
  readonly notifier_email: string | null;
  readonly bona_fide: 0 | 1;
}

/**
 * A statement of reasons (#910, migration 0027): the DSA Art. 17(3) fields of
 * one restricting action, keyed by its log entry. Append-only.
 */
export interface StatementTable {
  readonly log_id: number;
  readonly target_athlete_id: string;
  readonly restriction: string;
  readonly facts: string;
  readonly decided_on: 'notice' | 'report' | 'own_initiative';
  readonly legal_ground: string | null;
  readonly terms_ground: string | null;
  readonly notifier_named: string | null;
  readonly moderator_conflict: 0 | 1;
  readonly ends_at: number | null;
  readonly at: number;
}

/**
 * An appeal against a restriction (#911, migration 0028), one per statement.
 * Decided once, never deleted.
 */
export interface AppealTable {
  readonly id: Generated<number>;
  readonly statement_log_id: number;
  readonly appellant_athlete_id: string;
  readonly grounds: string;
  readonly filed_at: number;
  readonly outcome: 'upheld' | 'reversed' | null;
  readonly decision: string | null;
  readonly moderator_conflict: 0 | 1 | null;
  readonly decided_at: number | null;
  readonly decided_log_id: number | null;
}

/** One step taken on a notice (#912, migration 0029). Append-only; once a step a notice. */
export interface NoticeStepTable {
  readonly id: Generated<number>;
  readonly notice_id: number;
  readonly step: 'acknowledged' | 'decided' | 'notifier_told';
  readonly actor_athlete_id: string;
  readonly decision: string | null;
  readonly log_id: number | null;
  readonly at: number;
}

/**
 * A notice whose notifier details were erased (#1381, migration 0036): when,
 * and whether the notifier had given a name and an email. Append-only.
 */
export interface NoticeErasureTable {
  readonly notice_id: number;
  readonly gave_name: 0 | 1;
  readonly gave_email: 0 | 1;
  readonly at: number;
}

/** One item a moderator hid (#913, migration 0030). Restored once, never deleted. */
export interface HiddenItemTable {
  readonly log_id: number;
  readonly item: string;
  readonly owner_athlete_id: string;
  readonly hidden_at: number;
  readonly restored_at: number | null;
}

/** A single-use invitation a moderator minted, as its SHA-256 (#775). */
export interface InviteCodeTable {
  readonly code_sha256: string;
  /** The moderator who minted it. */
  readonly athlete_id: string;
  readonly expires_at: number;
  readonly used_at: number | null;
}

/** What kind of thing a sync item is (#37, #776). */
export type SyncKind =
  | 'activity'
  | 'write-up'
  | 'ride-summary'
  | 'side-camera-report'
  | 'goal'
  | 'note'
  | 'document'
  /**
   * The rider's masking data — their words-to-mask list and their privacy
   * zones — for masking what a hosted model is sent (#1101, ADR 0046 D-10).
   * Never indexed and never readable by an analysis tool.
   */
  | 'masking'
  /**
   * A saved workout (#1100): its body is the workout's own file format
   * (`@onyourleft/domain` §`encodeWorkoutFile`, ADR 0017), keyed by the
   * device's workout id. Read only by the agent's `workouts` tool, which
   * re-validates every row (`decodeWorkoutFile`). Not indexed for history.
   */
  | 'workout'
  /**
   * The rider's TYPED workout goals (#1237, ADR 0048 D-10, the owner's Q9):
   * one item, keyed `goals`, its body the goals as JSON
   * (`@onyourleft/domain` §`readWorkoutGoals`). ⚠️ **Not `goal`**, #836's free
   * text, which never sets a bound: only this kind may bound a heart-rate hold
   * or a re-plan. Synced sealed only (ADR 0047), like every item, and not
   * indexed for history. The device copy is canonical (ADR 0036 D-3).
   */
  | 'workout-goal'
  /**
   * A ride's re-plan decisions (#1315, ADR 0048 D-6 P9 and D-10): an item of
   * its ride, keyed by the ride's activity id like a write-up, its body the
   * list of records as JSON (`@onyourleft/domain` §`readReplanRecord`, which
   * the device reads every entry of before it writes a pulled one). A move
   * and a reason from two closed lists, and no text. Synced sealed only
   * (ADR 0047), never indexed for history and read by no analysis tool. The
   * device copy is canonical (ADR 0036 D-3); deleted with its ride.
   */
  | 'replan-record';

/** One thing an athlete synced, or its tombstone (#776). Added by migration 0009. */
export interface SyncItemTable {
  readonly seq: Generated<number>;
  readonly athlete_id: string;
  readonly kind: SyncKind;
  readonly item_key: string;
  /** SHA-256 of the body, or of the signed record for an activity; `null` for a tombstone. */
  readonly digest: string | null;
  /** The item exactly as the device sent it; `null` for an activity and a tombstone. */
  readonly body: Uint8Array | null;
  readonly received_at: number;
  readonly deleted_at: number | null;
}

/**
 * One synced item the history index has cut into passages, or found nothing
 * to cut (#835, ADR 0040). Added by migration 0010.
 */
export interface HistorySourceTable {
  readonly athlete_id: string;
  readonly source_kind: SyncKind;
  readonly source_key: string;
  /** The `sync_item.digest` of the body the passages were cut from. */
  readonly source_digest: string;
  readonly model: string;
  readonly convention: string;
  readonly outcome: 'indexed' | 'empty' | 'too-long' | 'picture' | 'failed';
  readonly passages: number;
  readonly indexed_at: number;
}

/** One passage of the history index and its vector (#835, ADR 0040 D-4). Added by migration 0010. */
export interface HistoryPassageTable {
  readonly athlete_id: string;
  readonly source_kind: SyncKind;
  readonly source_key: string;
  readonly ordinal: number;
  readonly passage: string;
  readonly model: string;
  readonly dimension: number;
  readonly convention: string;
  /** Little-endian `Float32`, unit length. */
  readonly vector: Uint8Array;
}

/**
 * The instance's ONE hosted model key (#1097, ADR 0046 D-9). Added by
 * migration 0014. `slot` is always 1, so the table holds one row at most;
 * `athlete_id` is the athlete it is held for — the operator (Q9) — so
 * erasing them takes it (`eraseAthlete` derives its tables from the foreign
 * keys). Other riders may be registered beside it (ruling 5). The key itself is AES-256-GCM ciphertext under the operator's
 * `OYL_INSTANCE_SECRET_KEY` (`analysis/hosted-key.ts`); its plaintext is
 * never a column.
 */
export interface HostedModelKeyTable {
  readonly slot: number;
  readonly athlete_id: string;
  /** The hosted service's OpenAI-compatible base URL, `https:` only. */
  readonly url: string;
  readonly model: string;
  /** The 12-byte nonce of this one encryption: fresh on every write. */
  readonly iv: Uint8Array;
  /** The key, encrypted, with GCM's tag on the end. */
  readonly ciphertext: Uint8Array;
  readonly set_at: number;
}

/**
 * The operator's analysis settings (#2609, migration 0043): at most one row,
 * `slot` 1. Every setting column is `NULL` for "not set here", and falls back
 * on its own: a model field to its `.env` line, a source offered to on, and
 * the switch for other riders to off (ADR 0046, the 2026-11-14 amendment).
 */
export interface AnalysisSettingTable {
  readonly slot: number;
  readonly local_url: string | null;
  readonly local_model: string | null;
  readonly reasoning_tokens: number | null;
  /** `0` or `1`. */
  readonly offer_local: number | null;
  readonly offer_hosted: number | null;
  readonly others_local: number | null;
  /** Unix seconds. */
  readonly updated_at: number;
  readonly updated_by: 'app' | 'cli';
}

/**
 * A rider's OWN hosted model key (#1199, ADR 0046 D-9 as the owner ruled it
 * on 2026-10-09: bring-your-own only). Added by migration 0021. One row an
 * athlete; the key is AES-256-GCM ciphertext under `OYL_INSTANCE_SECRET_KEY`,
 * sealed exactly as {@link HostedModelKeyTable}'s, and never a column in clear.
 */
export interface AthleteHostedKeyTable {
  readonly athlete_id: string;
  /** The hosted service's OpenAI-compatible base URL, `https:` only. */
  readonly url: string;
  readonly model: string;
  readonly iv: Uint8Array;
  readonly ciphertext: Uint8Array;
  readonly set_at: number;
  /** What the rider says a turn may spend reasoning (migration 0023, #1268), or null. */
  readonly reasoning_tokens: number | null;
}

/**
 * A rider's own recorded hosted consent (#1199, ADR 0046 Q10). Added by
 * migration 0021. One row an athlete: the ORIGIN it names, and when.
 */
export interface AthleteHostedConsentTable {
  readonly athlete_id: string;
  readonly origin: string;
  readonly recorded_at: number;
  /**
   * `1` when the consent was given to the shared key, `0` otherwise (#3991,
   * migration 0061): `sql-store.ts` §`withdrawUnsharedConsents` reads it.
   */
  readonly shared: Generated<number>;
}

/**
 * A rider's own consent to model-chosen lap-race bot tactics (#2709, ADR 0071
 * D-5.2). Added by migration 0046. One row an athlete: the local model
 * address it names, and when.
 */
export interface AthleteTacticsConsentTable {
  readonly athlete_id: string;
  readonly model_address: string;
  readonly recorded_at: number;
}

/**
 * A claim code for the instance's owner (#2782, migration 0047, ADR 0080
 * D-3), kept only as the SHA-256 of its normalised form; once a device
 * redeemed it, the pending claim too. The three redemption columns are all
 * `NULL` or all set (a `CHECK`).
 */
export interface OwnerClaimCodeTable {
  readonly code_sha256: string;
  /** Unix seconds. */
  readonly minted_at: number;
  readonly expires_at: number;
  readonly redeemed_at: number | null;
  /** The device key that signed the sealed redemption. */
  readonly device_key: string | null;
  /** Six digits, derived from the code and that key. */
  readonly comparison_code: string | null;
}

/**
 * The first-run setup's state (#2784, migration 0048, ADR 0080 D-7): at most
 * one row, `slot` 1. No row is the claim step, open.
 */
export interface SetupStateTable {
  readonly slot: number;
  /** Migration 0049 added `ai` (#2792), 0050 `tailnet` (#2817). */
  readonly step:
    | 'claim'
    | 'tailnet'
    | 'passkey'
    | 'secrets'
    | 'backups'
    | 'registration'
    | 'invite'
    | 'ai'
    | 'finish';
  /** Unix seconds; `NULL` while the setup is open. */
  readonly done_at: number | null;
  /** When the setup minted its one rider invite, Unix seconds; `NULL` until then. */
  readonly invite_minted_at: number | null;
  readonly updated_at: number;
}

/** A setup code (#2784, migration 0048, ADR 0080 D-2): only the SHA-256 of its normalised form. */
export interface SetupCodeTable {
  readonly code_sha256: string;
  /** Unix seconds. */
  readonly minted_at: number;
  readonly expires_at: number;
  readonly used_at: number | null;
  readonly minted_by: 'start' | 'cli';
}

/** A browser's setup session (#2784, migration 0048): no athlete, only hashes. */
export interface SetupSessionTable {
  readonly token_sha256: string;
  readonly csrf_sha256: string;
  /** Unix seconds. */
  readonly created_at: number;
  readonly last_seen_at: number;
  readonly expires_at: number;
  /** When this session downloaded the emergency kit; `NULL` until then (ADR 0080 D-4: once). */
  readonly kit_downloaded_at: number | null;
}

/** The settings the database holds over the environment (#2784, migration 0048, ADR 0080 D-6). */
export interface InstanceSettingTable {
  readonly slot: number;
  /** `NULL`: `OYL_INSTANCE_REGISTRATION`'s. */
  readonly registration: 'open' | 'approval' | 'invite' | 'closed' | null;
  readonly updated_at: number;
  readonly updated_by: 'setup' | 'cli';
}

/**
 * The SMTP mailer's sends a UTC day (#3734, migration 0052): today's row
 * alone, earlier days deleted as a send is counted. No rider is in it.
 */
export interface MailSendBudgetTable {
  /** `2026-12-05`. */
  readonly day: string;
  readonly sent: number;
}

/**
 * Which of a rider's counters a hosted-AI reservation was counted in (#3513,
 * migration 0060); `ride-minutes`, a call of the AI pacer or AI bots (#4004,
 * migration 0062).
 */
export type HostedAiCounter = 'free-write-ups' | 'write-ups' | 're-plans' | 'ride-minutes';

/**
 * The hosted instance's AI spend a UTC month (#3513, migration 0060), in
 * micro-dollars: what admitted jobs hold reserved, and what settled ones spent.
 * No rider is in it.
 */
export interface HostedAiMonthTable {
  /** `2026-12`. */
  readonly month: string;
  readonly reserved: number;
  readonly spent: number;
  /** How much of `spent` is an estimate (#5167, migration 0077). */
  readonly estimated: Generated<number>;
}

/** One job admitted on the project's key and not yet settled (#3513, migration 0060). */
export interface HostedAiReservationTable {
  readonly job_id: string;
  readonly athlete_id: string;
  readonly month: string;
  readonly counter: HostedAiCounter;
  /** Micro-dollars: the job's worst case at the configured price. */
  readonly reserved: number;
  /** Unix milliseconds. */
  readonly created_at: number;
  /**
   * On a free write-up's reservation, what its admission raised and by how
   * much, as JSON (#3987, migration 0065): see `FreeWriteUpRaise` in
   * `sql-store.ts`. `null` on every other reservation.
   */
  readonly free_write_up_raised: string | null;
}

/**
 * A rider's write-ups and re-plans on the project's key, a UTC month (#3513,
 * migration 0060), and their minutes of the AI pacer and AI bots on it
 * (#4004, migration 0062).
 */
export interface HostedAiRiderMonthTable {
  readonly athlete_id: string;
  readonly month: string;
  readonly write_ups: number;
  readonly re_plans: number;
  /** Minutes with at least one AI pacer or AI bot call admitted. */
  readonly ride_minutes: number;
  /** The last of those minutes, as whole minutes since the Unix epoch, or `NULL` for none. */
  readonly ride_last_minute: number | null;
}

/** How many of a new account's free write-ups a rider has used (#3513, migration 0060). */
export interface HostedAiFreeWriteUpsTable {
  readonly athlete_id: string;
  readonly used: number;
}

/** The one key every address is hashed with for the free write-ups (#3987, migration 0065). */
export interface HostedAiFreeWriteUpKeyTable {
  readonly id: number;
  readonly key: Uint8Array;
}

/**
 * How many free write-ups an address has used (#3987, migration 0065), by its
 * HMAC under {@link HostedAiFreeWriteUpKeyTable}'s key. No athlete: it
 * outlives the account, so erasing one does not give them back.
 */
export interface HostedAiFreeWriteUpAddressTable {
  readonly address_hmac: string;
  readonly used: number;
}

/**
 * A notice of recovery the day's mail budget refused (#3743, migration 0053):
 * one row an athlete and an address, deleted once it has been sent.
 */
export interface OwedRecoveryNoticeTable {
  readonly athlete_id: string;
  readonly address: string;
  /** The `RecoveryChange`s, joined by commas. */
  readonly changes: string;
  /** Unix seconds: when the newest change still owed happened (#3781: the age limit goes by it). */
  readonly at: number;
}

/** The owner key a confirmed claim set (#2782, migration 0047): at most one row, `slot` 1. */
export interface InstanceOwnerTable {
  readonly slot: number;
  readonly owner_key: string;
  /** Unix seconds. */
  readonly claimed_at: number;
}

/**
 * One of the instance's own keys (#1189, ADR 0047 D-4, D-5). Added by
 * migration 0015. The private half is PKCS #8 wrapped with AES-256-GCM under
 * a key derived from `OYL_INSTANCE_SECRET_KEY` (`keys/wrap.ts`); its plaintext
 * is never a column.
 */
export interface InstanceKeyTable {
  /** The first 8 bytes of SHA-256 over the public key, lowercase hex. */
  readonly key_id: string;
  /** `hybrid` since migration 0056 (#3913, ADR 0109 D-4): the X-Wing key. */
  readonly role: 'identity' | 'encryption' | 'hybrid';
  /** The raw 32-byte public key. */
  readonly public_key: Uint8Array;
  /** The 12-byte nonce of this one wrap: fresh for every key. */
  readonly iv: Uint8Array;
  /** The private half, wrapped, with GCM's tag on the end. */
  readonly wrapped: Uint8Array;
  /** An encryption key's serial; `null` for the identity key. */
  readonly serial: number | null;
  /** When the key was made, by the box's clock: an encryption key's `notBefore`. */
  readonly created_at: number;
  /** When an encryption key's successor was made, or `null`. */
  readonly superseded_at: number | null;
}

/** What the identity key signed (#1189): a key statement or an identity endorsement. */
export interface InstanceKeyStatementTable {
  /** The encryption key the statement names, or the NEW identity key an endorsement names. */
  readonly key_id: string;
  readonly kind: 'key' | 'identity-rotation';
  readonly issued_at: number;
  /** A key statement's `notAfter`; `null` for an endorsement. */
  readonly not_after: number | null;
  /** The signed RFC 8785 text. */
  readonly body: string;
  /** The Ed25519 signature over `body`'s UTF-8 bytes, lowercase hex. */
  readonly signature: string;
}

/**
 * Who is changing the instance's keys (#1203, ADR 0047 D-5). Added by
 * migration 0016. One row at most, `name` always `'keys'`: held by one
 * maintenance pass or one operator command at a time, and free once
 * `expires_at` has passed, so a holder that died does not hold the keys for
 * ever.
 */
export interface InstanceKeyLeaseTable {
  readonly name: 'keys';
  /** A random id the holding process chose for itself. */
  readonly holder: string;
  /** When the lease lapses, by the box's clock, Unix seconds. */
  readonly expires_at: number;
}

/**
 * A sealed request's `enc`, as the instance saw it (#1191, ADR 0047 D-9).
 * Added by migration 0017; kept ten minutes.
 */
/**
 * A device key that has sealed a `v: 2` request to this instance (#3913, ADR
 * 0109 D-5's tripwire). Added by migration 0056.
 */
export interface SealedHybridDeviceTable {
  /** The device's Ed25519 public key, lowercase hex. */
  readonly device_key: string;
  /** Unix seconds, by the box's clock: when it first sealed `v: 2`. */
  readonly first_at: number;
}

export interface SealedReplayTable {
  /** SHA-256 of the request's `enc`, lowercase hex. */
  readonly enc_sha256: string;
  /** Unix seconds, by the box's clock. */
  readonly seen_at: number;
}

/**
 * One analysis job (#1095, ADR 0046 D-11). Added by migration 0020. An ended
 * job is deleted seven days after `ended_at` (the owner's Q5 ruling).
 */
export interface AnalysisJobTable {
  readonly id: string;
  readonly athlete_id: string;
  readonly status: 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled' | 'withheld';
  readonly source: 'instance-local' | 'instance-hosted';
  readonly template_version: string;
  /** The device-built ride input, checked on the way in (`analysis/job-input.ts`). */
  readonly input_json: string;
  /**
   * The synced ride the job writes up, by its own id, when the device named
   * one (#1229, migration 0022); checked to be the athlete's at the start.
   */
  readonly ride_id: string | null;
  /** The screened write-up, until the device acknowledges it or the job is deleted. */
  readonly candidate: string | null;
  /** One of `analysis/jobs.ts` §`JobFailure`, when the job failed. */
  readonly failure: string | null;
  /** Unix milliseconds. */
  readonly created_at: number;
  readonly ended_at: number | null;
}

/** One event of a job's stream (#1095), numbered per job from 1. */
export interface AnalysisEventTable {
  readonly job_id: string;
  readonly athlete_id: string;
  readonly seq: number;
  readonly kind: 'progress' | 'section' | 'withdrawn' | 'result';
  /** The event's JSON. Never a tool's arguments or results. */
  readonly data: string;
  /** Unix milliseconds. */
  readonly at: number;
}

/**
 * One request a hosted analysis sent (#1741, migration 0064), numbered per
 * job from 1: the request after masking, as the service was handed it, with
 * the side camera's figures left out (ADR 0046 Q2). Kept and deleted with its
 * job row: with the write-up when there is one, otherwise after 7 days.
 */
export interface AnalysisSentTable {
  readonly job_id: string;
  readonly athlete_id: string;
  readonly seq: number;
  /** `analysis/sent-log.ts` §`SentRequest`, as JSON. */
  readonly body: string;
  /** Unix milliseconds: when it was handed to the service. */
  readonly at: number;
}

/** Every table, by name. */
export interface InstanceDatabase {
  readonly athlete: AthleteTable;
  readonly device_key: DeviceKeyTable;
  readonly session: SessionTable;
  readonly sign_in: SignInTable;
  readonly sign_in_count: SignInCountTable;
  readonly activity_record: ActivityRecordTable;
  readonly room: RoomTable;
  readonly room_course: RoomCourseTable;
  readonly result: ResultTable;
  readonly private_room: PrivateRoomTable;
  readonly room_member: RoomMemberTable;
  readonly auth_challenge: AuthChallengeTable;
  readonly recovery_code: RecoveryCodeTable;
  readonly link_code: LinkCodeTable;
  readonly display_name_change: DisplayNameChangeTable;
  readonly recovery_email: RecoveryEmailTable;
  readonly email_recovery_token: EmailRecoveryTokenTable;
  readonly recovery_email_confirmation: RecoveryEmailConfirmationTable;
  readonly block: BlockTable;
  readonly report: ReportTable;
  readonly moderation_log: ModerationLogTable;
  readonly operator_log: OperatorLogTable;
  readonly admin_code: AdminCodeTable;
  readonly admin_session: AdminSessionTable;
  readonly admin_host: AdminHostTable;
  readonly admin_passkey: AdminPasskeyTable;
  readonly admin_passkey_session: AdminPasskeySessionTable;
  readonly admin_challenge: AdminChallengeTable;
  readonly backup_record: BackupRecordTable;
  readonly backup_request: BackupRequestTable;
  readonly backup_lease: BackupLeaseTable;
  readonly room_removal: RoomRemovalTable;
  readonly invite_code: InviteCodeTable;
  readonly sync_item: SyncItemTable;
  readonly history_source: HistorySourceTable;
  readonly history_passage: HistoryPassageTable;
  readonly hosted_model_key: HostedModelKeyTable;
  readonly analysis_setting: AnalysisSettingTable;
  readonly instance_key: InstanceKeyTable;
  readonly instance_key_statement: InstanceKeyStatementTable;
  readonly instance_key_lease: InstanceKeyLeaseTable;
  readonly sealed_replay: SealedReplayTable;
  readonly sealed_hybrid_device: SealedHybridDeviceTable;
  readonly account_change: AccountChangeTable;
  readonly account_change_mark: AccountChangeMarkTable;
  readonly analysis_job: AnalysisJobTable;
  readonly analysis_event: AnalysisEventTable;
  readonly analysis_sent: AnalysisSentTable;
  readonly athlete_hosted_key: AthleteHostedKeyTable;
  readonly athlete_hosted_consent: AthleteHostedConsentTable;
  readonly athlete_tactics_consent: AthleteTacticsConsentTable;
  readonly owner_claim_code: OwnerClaimCodeTable;
  readonly instance_owner: InstanceOwnerTable;
  readonly setup_state: SetupStateTable;
  readonly setup_code: SetupCodeTable;
  readonly setup_session: SetupSessionTable;
  readonly instance_setting: InstanceSettingTable;
  readonly mail_send_budget: MailSendBudgetTable;
  readonly hosted_ai_month: HostedAiMonthTable;
  readonly hosted_ai_reservation: HostedAiReservationTable;
  readonly hosted_ai_rider_month: HostedAiRiderMonthTable;
  readonly hosted_ai_free_write_ups: HostedAiFreeWriteUpsTable;
  readonly hosted_ai_free_write_up_key: HostedAiFreeWriteUpKeyTable;
  readonly hosted_ai_free_write_up_address: HostedAiFreeWriteUpAddressTable;
  readonly owed_recovery_notice: OwedRecoveryNoticeTable;
  readonly athlete_username: AthleteUsernameTable;
  readonly earlier_health_data_consent: EarlierHealthDataConsentTable;
  readonly billing_token: BillingTokenTable;
  readonly billing_session: BillingSessionTable;
  readonly notice: NoticeTable;
  readonly statement: StatementTable;
  readonly appeal: AppealTable;
  readonly notice_step: NoticeStepTable;
  readonly notice_erasure: NoticeErasureTable;
  readonly hidden_item: HiddenItemTable;
  readonly segment: SegmentTable;
  readonly segment_effort: SegmentEffortTable;
  readonly segment_flag: SegmentFlagTable;
  readonly segment_integrity_log: SegmentIntegrityLogTable;
}
