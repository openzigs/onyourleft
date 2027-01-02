// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **Every migration is reversible, proved per migration** (#769, ADR 0037 D-6).
 *
 * The migrations are taken from the DIRECTORY, not from `migrations/index.ts`
 * or any other list, so a migration file nobody registered is still checked —
 * and the index is then held to the directory, so it cannot drift either.
 *
 * For each migration `n`, on ONE database file walked forward (#985):
 *
 * 1. with `1…n-1` applied, write fixture rows into every table there is, and
 *    read the schema back from `sqlite_schema` — never from the migration
 *    source;
 * 2. apply `n` and read the schema again;
 * 3. `down(n)`: the schema must equal step 1's, and every fixture row must
 *    still be there;
 * 4. `up(n)` again: the schema must equal step 2's, rows unchanged — and that
 *    database, migrated through `n`, is step 1 of `n + 1`.
 *
 * A migration with no `down` fails before any of that; a `down` that leaves a
 * table, a column or an index behind fails step 3.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { Kysely, SqliteDialect, sql } from 'kysely';
import { PHYSICS_VERSION } from '@onyourleft/physics';
import {
  appliedMigrations,
  migrateDownOne,
  migrateToLatest,
  migrateUpOne,
  MigrationError,
  tableRowCounts,
} from './migrate.ts';
import { MIGRATIONS, type InstanceMigration } from './migrations/index.ts';
import { kyselyDatabase, openDatabase } from './node-sqlite.ts';
import { openKysely } from './open-sql-store.ts';
import { createSqlStore, FLAG_REASON_WITHOUT_FIGURES, OPERATOR_ACTIONS } from './sql-store.ts';
import { planFor } from '../room/room-plan.ts';

const DIRECTORY = fileURLToPath(new URL('./migrations/', import.meta.url));
const MIGRATION_FILE = /^(\d{4}-[a-z0-9-]+)\.ts$/;

/** The entries that are about one rider (ADR 0130 D-6): this test's own copy. */
const ACTIONS_ABOUT_A_RIDER = [
  'rider_opened',
  'rider_email_shown',
  'rider_suspended',
  'rider_unsuspended',
  'rider_sessions_ended',
  'rider_device_revoked',
];

/** The migration that runs just before the one of this name, whatever its number has come to be. */
function migrationBefore(name: string): string {
  const all = Object.keys(MIGRATIONS).sort();
  const index = all.findIndex((each) => each.slice(5) === name);
  if (index < 1) throw new Error(`no migration ${name}`);
  return all[index - 1] ?? '';
}

/** Read as the file is collected, so that the walk below has its cases. */
const NAMES_ON_DISK = readdirSync(DIRECTORY)
  .map((file) => MIGRATION_FILE.exec(file)?.[1])
  .filter((name): name is string => name !== undefined)
  .sort();

async function migrationsOnDisk(): Promise<[string, Partial<InstanceMigration>][]> {
  return Promise.all(
    NAMES_ON_DISK.map(
      async (name) =>
        [name, (await import(join(DIRECTORY, `${name}.ts`))) as Partial<InstanceMigration>] as [
          string,
          Partial<InstanceMigration>,
        ],
    ),
  );
}

/**
 * One row for each table, so a rollback that lost rows it should have kept
 * is visible. ⚠️ A table with no entry here fails the test: a new table owes a
 * fixture row, or its rollback is checked over an empty table. Each row names
 * its whole primary key, so seeding a second time adds nothing: a generated
 * id would add a second row, which the first migration after its table's
 * (0005, #865) then reads as a `down` that kept too much.
 */
const FIXTURE_ROWS: Readonly<Record<string, string>> = {
  athlete: `INSERT INTO athlete (id, display_name, created_at, registration_state) VALUES ('a', 'A', 1, 'active')`,
  device_key: `INSERT INTO device_key (public_key, athlete_id, added_at, revoked_at) VALUES ('key-a', 'a', 2, NULL)`,
  // The columns named, so migration 0012's `scope` takes its default (#898).
  session: `INSERT INTO session (token_sha256, athlete_id, device_key, expires_at, revoked_at) VALUES ('${'0'.repeat(64)}', 'a', 'key-a', 3, NULL)`,
  sign_in: `INSERT INTO sign_in (athlete_id, at, kind, why, device_key, device_kind, country) VALUES ('a', 3, 'new_account', NULL, 'key-a', 'browser', 'GB')`,
  sign_in_count: `INSERT INTO sign_in_count (hour, reason, count) VALUES (3600, 'challenge', 2)`,
  activity_record: `INSERT INTO activity_record (athlete_id, content_sha256, signed_record, received_at) VALUES ('a', '${'1'.repeat(64)}', x'00ff', 4)`,
  room: `INSERT INTO room VALUES ('room', 'race', 'private', '${'2'.repeat(64)}', 1)`,
  result: `INSERT INTO result (room_id, athlete_id, finish_ms, flags) VALUES ('room', 'a', 1000, 0)`,
  // The columns named, so migration 0033's `starts_at` is NULL (#788).
  private_room: `INSERT INTO private_room (room_id, code_sha256, route_loop, created_at, closed_at) VALUES ('room', '${'c'.repeat(64)}', 0, 16, NULL)`,
  room_member: `INSERT INTO room_member VALUES ('room', 'a', 'creator', 17)`,
  room_course: `INSERT INTO room_course (room_id, length_metres, grades, riding_position, capacity, countdown_ms, rejoin_window_ms, race_started_at) VALUES ('room', 450, '[[0,0],[150,2]]', 'hoods', NULL, 2000, NULL, NULL)`,
  auth_challenge: `INSERT INTO auth_challenge VALUES ('${'3'.repeat(64)}', 'key-b', 5, NULL)`,
  recovery_code: `INSERT INTO recovery_code VALUES ('${'4'.repeat(64)}', 'a', 6, NULL)`,
  link_code: `INSERT INTO link_code VALUES ('${'5'.repeat(64)}', 'a', 'key-a', 7, NULL)`,
  // An explicit id, so the second seeding is a conflict rather than a second
  // row: with no id the autoincrement made one, and any migration after 0004
  // read that as its `down` adding a row (#780, the first such migration).
  display_name_change: `INSERT INTO display_name_change (id, athlete_id, previous_name, changed_at) VALUES (1, 'a', 'Old', 8)`,
  // The columns named, so migration 0019's `confirmed_at` and `bound_by_key` are NULL (#1194).
  recovery_email: `INSERT INTO recovery_email (athlete_id, address) VALUES ('a', 'a@example.org')`,
  // The columns named, so migration 0019's `address` is NULL (#1194).
  email_recovery_token: `INSERT INTO email_recovery_token (token_sha256, athlete_id, expires_at, used_at) VALUES ('${'6'.repeat(64)}', 'a', 9, NULL)`,
  // The columns named, so migration 0018's `requested_by_key` is NULL (#1193).
  recovery_email_confirmation: `INSERT INTO recovery_email_confirmation (token_sha256, athlete_id, address, expires_at, used_at) VALUES ('${'7'.repeat(64)}', 'a', 'a@example.org', 10, NULL)`,
  // The columns named, so migration 0035's handle is its default and its name NULL (#1529).
  block: `INSERT INTO block (athlete_id, blocked_athlete_id, created_at) VALUES ('a', 'b', 10)`,
  report: `INSERT INTO report (id, athlete_id, target_athlete_id, reason, created_at) VALUES (1, 'a', 'b', 'Why', 11)`,
  invite_code: `INSERT INTO invite_code VALUES ('${'8'.repeat(64)}', 'a', 13, NULL)`,
  sync_item: `INSERT INTO sync_item (seq, athlete_id, kind, item_key, digest, body, received_at, deleted_at) VALUES (1, 'a', 'write-up', 'ride-1', '${'9'.repeat(64)}', x'7b7d', 14, NULL)`,
  history_source: `INSERT INTO history_source VALUES ('a', 'write-up', 'ride-1', '${'9'.repeat(64)}', 'm', 'c', 'indexed', 1, 15)`,
  history_passage: `INSERT INTO history_passage VALUES ('a', 'write-up', 'ride-1', 0, 'A ride.', 'm', 2, 'c', x'0000803f00000000')`,
  hosted_model_key: `INSERT INTO hosted_model_key VALUES (1, 'a', 'https://models.example/v1', 'm', x'000102030405060708090a0b', x'ffee', 18)`,
  instance_key: `INSERT INTO instance_key VALUES ('0123456789abcdef', 'encryption', x'${'ab'.repeat(32)}', x'000102030405060708090a0b', x'ffee', 1790000000, 19, NULL)`,
  instance_key_statement: `INSERT INTO instance_key_statement VALUES ('0123456789abcdef', 'key', 19, 172819, '{}', '${'cd'.repeat(64)}')`,
  instance_key_lease: `INSERT INTO instance_key_lease VALUES ('keys', 'holder', 20)`,
  sealed_replay: `INSERT INTO sealed_replay VALUES ('${'ef'.repeat(32)}', 20)`,
  sealed_hybrid_device: `INSERT INTO sealed_hybrid_device VALUES ('${'a1'.repeat(32)}', 21)`,
  account_change: `INSERT INTO account_change (id, athlete_id, at, kind, actor_key, subject_key, via, address) VALUES (1, 'a', 21, 'key_added', 'key-a', 'key-a', 'link_code', NULL)`,
  account_change_mark: `INSERT INTO account_change_mark VALUES ('a', 'key-a', 1, 22)`,
  // The columns named, so migration 0022's `ride_id` is NULL (#1229).
  analysis_job: `INSERT INTO analysis_job (id, athlete_id, status, source, template_version, input_json, candidate, failure, created_at, ended_at) VALUES ('job-a', 'a', 'succeeded', 'instance-local', '1', '{}', 'A ride.', NULL, 23, 24)`,
  analysis_event: `INSERT INTO analysis_event VALUES ('job-a', 'a', 1, 'result', '{}', 24)`,
  // Migration 0064 (#1741): one request the job sent.
  analysis_sent: `INSERT INTO analysis_sent VALUES ('job-a', 'a', 1, '{}', 23)`,
  // The columns named, so migration 0023's `reasoning_tokens` is NULL (#1268).
  athlete_hosted_key: `INSERT INTO athlete_hosted_key (athlete_id, url, model, iv, ciphertext, set_at) VALUES ('a', 'https://models.example/v1', 'm', x'000102030405060708090a0b', x'ffee', 25)`,
  // The columns named, so migration 0061's `shared` takes its default (#3991).
  athlete_hosted_consent: `INSERT INTO athlete_hosted_consent (athlete_id, origin, recorded_at) VALUES ('a', 'https://models.example', 26)`,
  athlete_tactics_consent: `INSERT INTO athlete_tactics_consent VALUES ('a', 'http://ollama:11434/v1', 26)`,
  room_removal: `INSERT INTO room_removal VALUES ('room', 'a', 23)`,
  moderation_log: `INSERT INTO moderation_log (id, actor_athlete_id, action, target_athlete_id, reason, at) VALUES (1, 'a', 'suspend', 'b', 'Why', 12)`,
  statement: `INSERT INTO statement VALUES (1, 'b', 'suspend', 'Facts', 'report', NULL, 'Terms 2', NULL, 0, NULL, 28)`,
  appeal: `INSERT INTO appeal VALUES (1, 1, 'b', 'Grounds', 29, NULL, NULL, NULL, NULL, NULL)`,
  notice: `INSERT INTO notice VALUES (1, 27, 'illegal_content', 'Why', '["room:0123456789abcdef0123456789abcdef"]', NULL, NULL, NULL, 0)`,
  notice_step: `INSERT INTO notice_step VALUES (1, 1, 'decided', 'a', 'Not illegal', 1, 30)`,
  notice_erasure: `INSERT INTO notice_erasure VALUES (1, 0, 0, 32)`,
  hidden_item: `INSERT INTO hidden_item VALUES (1, 'room:0123456789abcdef0123456789abcdef', 'b', 31, NULL)`,
  // #68: after `activity_record`, which an effort's ride is a foreign key to.
  segment: `INSERT INTO segment VALUES ('${'a'.repeat(32)}', 'a', 'S', 'ride', 555.5, '{}', 33)`,
  // The columns named, so migration 0039's `excluded_reason` is NULL (#69).
  segment_effort: `INSERT INTO segment_effort (id, athlete_id, segment_id, content_sha256, started_at, elapsed_seconds, visibility, received_at) VALUES ('effort-a', 'a', '${'a'.repeat(32)}', '${'1'.repeat(64)}', 34, 60.5, 'public', 35)`,
  segment_flag: `INSERT INTO segment_flag VALUES (1, 'a', '${'a'.repeat(32)}', 'effort-a', 'a', 'sha-a', 'vehicle', 36)`,
  segment_integrity_log: `INSERT INTO segment_integrity_log VALUES (1, 37, 'flagged_effort', 'a', 'a', '${'a'.repeat(32)}', 'effort-a', 'vehicle')`,
  // #2602: a CLI entry, so it names no athlete.
  operator_log: `INSERT INTO operator_log (id, at, source, actor_athlete_id, action, detail, outcome) VALUES (1, 38, 'cli', NULL, 'migrate', 'applied=1', 'done')`,
  // #2606: a snapshot the backup service made, and the request it served.
  backup_record: `INSERT INTO backup_record VALUES (1, 39, 'done', NULL, 'snapshot-x', 10, 2, '${'e'.repeat(64)}', 4096, 'copied', 0, 1000, 2000, 21600)`,
  backup_request: `INSERT INTO backup_request VALUES (1, 39, 1)`,
  backup_lease: `INSERT INTO backup_lease VALUES ('${'f'.repeat(64)}', 'token', 'host:1', 40)`,
  // #2609: the operator's settings row, every column set.
  analysis_setting: `INSERT INTO analysis_setting VALUES (1, 'http://ollama:11434/v1', 'm', 512, 1, 0, 1, 39, 'cli')`,
  // #2641: a code redeemed, and the session it opened for athlete 'a'.
  admin_code: `INSERT INTO admin_code VALUES ('${'a1'.repeat(32)}', 41, 641, 42, 'cli')`,
  admin_session: `INSERT INTO admin_session (token_sha256, athlete_id, owner_key, listener, strength, csrf_sha256, created_at, last_seen_at, expires_at) VALUES ('${'a2'.repeat(32)}', 'a', 'key-a', 'tunnel', 'code', '${'a3'.repeat(32)}', 42, 43, 7242)`,
  // #2642: a passkey, the session above tied to it, and a sign-in's challenge.
  admin_host: `INSERT INTO admin_host VALUES (1, 'oyl-test1234', 70)`,
  admin_passkey: `INSERT INTO admin_passkey VALUES ('p1', 'cred-1', 'ride.example', 'es256', '04ab', 0, 'aGFuZGxl', 'key-a', 'Laptop', 'tunnel', 44, NULL, NULL)`,
  admin_passkey_session: `INSERT INTO admin_passkey_session VALUES ('${'a2'.repeat(32)}', 'p1')`,
  admin_challenge: `INSERT INTO admin_challenge VALUES ('${'a4'.repeat(32)}', 'sign_in', NULL, NULL, NULL, NULL, 165)`,
  // #2782: a claim code a device redeemed and the owner has not yet decided, and an owner claimed.
  owner_claim_code: `INSERT INTO owner_claim_code VALUES ('${'b1'.repeat(32)}', 45, 645, 46, '${'b2'.repeat(32)}', '012345')`,
  instance_owner: `INSERT INTO instance_owner VALUES (1, '${'b3'.repeat(32)}', 47)`,
  // #2784: the setup at its backups step, a code, a session, and a mode the database holds.
  setup_state: `INSERT INTO setup_state VALUES (1, 'backups', NULL, NULL, 48)`,
  setup_code: `INSERT INTO setup_code VALUES ('${'c1'.repeat(32)}', 48, 648, NULL, 'start')`,
  setup_session: `INSERT INTO setup_session VALUES ('${'c2'.repeat(32)}', '${'c3'.repeat(32)}', 48, 48, 7248, NULL)`,
  instance_setting: `INSERT INTO instance_setting VALUES (1, 'closed', 48, 'setup')`,
  // #3734: a day's count of mail sends.
  mail_send_budget: `INSERT INTO mail_send_budget VALUES ('2026-12-05', 3)`,
  // #3743: a notice of recovery the budget refused, owed to athlete 'a'.
  owed_recovery_notice: `INSERT INTO owed_recovery_notice VALUES ('a', 'a@example.org', 'key_added', 49)`,
  // #3513: a month's AI spend, a job's reservation, and athlete 'a's counters.
  hosted_ai_month: `INSERT INTO hosted_ai_month (month, reserved, spent) VALUES ('2026-12', 4000, 1200)`,
  // The columns named, so migration 0065's `free_write_up_raised` is NULL (#3987).
  hosted_ai_reservation: `INSERT INTO hosted_ai_reservation (job_id, athlete_id, month, counter, reserved, created_at) VALUES ('${'d'.repeat(32)}', 'a', '2026-12', 'free-write-ups', 4000, 53)`,
  // The columns named, so 0062's minutes of the AI pacer and AI bots are 0 and NULL (#4004).
  hosted_ai_rider_month: `INSERT INTO hosted_ai_rider_month (athlete_id, month, write_ups, re_plans) VALUES ('a', '2026-12', 2, 0)`,
  hosted_ai_free_write_ups: `INSERT INTO hosted_ai_free_write_ups VALUES ('a', 1)`,
  // #3987: the HMAC key free write-ups' addresses are hashed with, and one address's count.
  hosted_ai_free_write_up_key: `INSERT INTO hosted_ai_free_write_up_key VALUES (1, x'${'ab'.repeat(32)}')`,
  hosted_ai_free_write_up_address: `INSERT INTO hosted_ai_free_write_up_address VALUES ('${'e'.repeat(64)}', 3)`,
  athlete_username: `INSERT INTO athlete_username VALUES ('a', 'rider_a', 50)`,
  // #3982: a sign-up consent a later wording superseded.
  earlier_health_data_consent: `INSERT INTO earlier_health_data_consent VALUES (1, 'a', '2026-12-08', 50, 54)`,
  billing_token: `INSERT INTO billing_token VALUES ('${'b'.repeat(64)}', 'a', 'a@example.org', 51, NULL)`,
  // The columns named, so migration 0057's `address` is NULL (#3918).
  billing_session: `INSERT INTO billing_session (token_sha256, athlete_id, expires_at) VALUES ('${'c'.repeat(64)}', 'a', 52)`,
};

/**
 * A table a migration's `down` REFUSES to drop while it holds a row, by
 * migration: the moderation log (#83, #891's review). The round trip below
 * leaves that one table empty for that one migration, and a test of its own
 * holds the refusal.
 */
const EMPTY_FOR_ITS_OWN_DOWN: Readonly<Record<string, string>> = {
  '0007-moderation': 'moderation_log',
  '0026-notices': 'notice',
  '0027-statements': 'statement',
  '0028-appeals': 'appeal',
  '0029-notice-steps': 'notice_step',
  '0030-hidden-items': 'hidden_item',
  '0036-notice-erasure': 'notice_erasure',
  '0039-leaderboard-integrity': 'segment_integrity_log',
  '0040-operator-log': 'operator_log',
  // Not a refusal: 0045's `down` ENDS every session a passkey opened (#2642),
  // so the earlier rows it keeps are counted with no session tied to a
  // passkey; a test of its own holds what it ends and what it keeps.
  '0045-admin-passkeys': 'admin_passkey_session',
};

interface Snapshot {
  readonly schema: readonly string[];
  readonly rows: Readonly<Record<string, number>>;
}

function snapshot(path: string): Snapshot {
  const database = openDatabase(path);
  try {
    const entries = database
      .prepare(
        `SELECT type, name, tbl_name, sql FROM sqlite_schema
         WHERE name NOT LIKE 'kysely_%' AND name NOT LIKE 'sqlite_%'
         ORDER BY type, name`,
      )
      .all() as { type: string; name: string; tbl_name: string; sql: string | null }[];
    const rows: Record<string, number> = {};
    for (const entry of entries.filter((each) => each.type === 'table')) {
      const counted = database.prepare(`SELECT count(*) AS n FROM "${entry.name}"`).get() as {
        n: number;
      };
      rows[entry.name] = counted.n;
    }
    return {
      schema: entries.map((entry) => `${entry.type} ${entry.name} ${entry.tbl_name} ${entry.sql}`),
      rows,
    };
  } finally {
    database.close();
  }
}

function seedEveryTable(path: string, except?: string): void {
  const database = openDatabase(path);
  try {
    const tables = database
      .prepare(
        `SELECT name FROM sqlite_schema WHERE type = 'table'
         AND name NOT LIKE 'kysely_%' AND name NOT LIKE 'sqlite_%'`,
      )
      .all() as { name: string }[];
    // Parents first, so every foreign key has something to point at.
    for (const table of Object.keys(FIXTURE_ROWS)) {
      if (table !== except && tables.some((each) => each.name === table)) {
        database.exec(`${FIXTURE_ROWS[table]} ON CONFLICT DO NOTHING`);
      }
    }
    const unseeded = tables.map((each) => each.name).filter((name) => !(name in FIXTURE_ROWS));
    if (unseeded.length > 0) {
      throw new Error(`No fixture row for ${unseeded.join(', ')}: add one to FIXTURE_ROWS.`);
    }
  } finally {
    database.close();
  }
}

let directories: string[] = [];
afterEach(async () => {
  await Promise.all(directories.map((path) => rm(path, { recursive: true, force: true })));
  directories = [];
});

/** A database at `path` migrated through `name` and no further. */
async function migratedThrough(path: string, name: string): Promise<void> {
  await withKysely(path, async (db) => {
    await migrateToLatest(db);
    while ((await appliedMigrations(db)).at(-1) !== name) await migrateDownOne(db);
  });
}

/** Every migration name `kysely_migration` records, in order, known to `MIGRATIONS` or not. */
function recorded(path: string): string[] {
  const database = openDatabase(path);
  try {
    return (
      database.prepare('SELECT name FROM kysely_migration ORDER BY name').all() as {
        name: string;
      }[]
    ).map((row) => row.name);
  } finally {
    database.close();
  }
}

async function freshPath(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'oyl-instance-migrations-'));
  directories.push(directory);
  return join(directory, 'instance.sqlite');
}

async function withKysely<T>(path: string, operation: (db: Kysely<unknown>) => Promise<T>) {
  const db = openKysely(path) as unknown as Kysely<unknown>;
  try {
    return await operation(db);
  } finally {
    await db.destroy();
  }
}

/** The migrations that change rows and no table: each has a case of its own below, which reads the rows. */
const CHANGES_ROWS_ONLY: ReadonlySet<string> = new Set(['0078-erased-report-figures']);

/** Steps 1 to 4 of this file's header, for migration `n` of `onDisk`, counted from one. */
async function upDownAndUp(
  path: string,
  onDisk: readonly [string, Partial<InstanceMigration>][],
  n: number,
): Promise<void> {
  const name = onDisk[n - 1]![0];
  const through = Object.fromEntries(onDisk.slice(0, n)) as Record<string, InstanceMigration>;

  // Migrated through n - 1 already: by the previous turn's up(n - 1).
  seedEveryTable(path);
  const before = snapshot(path);

  await withKysely(path, (db) => migrateToLatest(db, through));
  seedEveryTable(path, EMPTY_FOR_ITS_OWN_DOWN[name]);
  const after = snapshot(path);
  if (CHANGES_ROWS_ONLY.has(name)) {
    expect(after.schema, `${name} leaves the schema`).toEqual(before.schema);
  } else {
    expect(after.schema, `${name} changes the schema`).not.toEqual(before.schema);
  }

  await withKysely(path, (db) => migrateDownOne(db, through));
  const undone = snapshot(path);
  expect(undone.schema, `down(${name}) restores the schema`).toEqual(before.schema);
  expect(undone.rows, `down(${name}) keeps the earlier rows`).toEqual(before.rows);

  await withKysely(path, (db) => migrateUpOne(db, through));
  const redone = snapshot(path);
  expect(redone.schema, `up(${name}) again`).toEqual(after.schema);
  expect(redone.rows, `up(${name}) again keeps the earlier rows`).toEqual({
    ...before.rows,
    ...Object.fromEntries(
      Object.keys(after.rows)
        .filter((table) => !(table in before.rows))
        .map((table) => [table, 0]),
    ),
  });
}

describe('the migrations (#769)', () => {
  it('are registered in migrations/index.ts exactly as they are on disk', async () => {
    const onDisk = await migrationsOnDisk();
    expect(onDisk.length).toBeGreaterThan(0);
    expect(Object.keys(MIGRATIONS)).toEqual(onDisk.map(([name]) => name));
    for (const [name, module] of onDisk) {
      expect(MIGRATIONS[name]?.up, name).toBe(module.up);
      expect(MIGRATIONS[name]?.down, name).toBe(module.down);
    }
  });

  it('every one of them exports down', async () => {
    for (const [name, module] of await migrationsOnDisk()) {
      expect(typeof module.up, `${name} exports up`).toBe('function');
      expect(typeof module.down, `${name} exports down`).toBe('function');
    }
  });

  /**
   * ⚠️ **One database walked forward, not a fresh one per migration (#985).**
   * A fresh file per migration re-applied `1…n-1` every time — 78 of the 117
   * migration steps at thirteen migrations, growing with the square of the
   * count — and that is what took this case to 11 237 ms on a loaded runner.
   * The walk checks the same four things of every migration; what differs is
   * that the rows step 1 counts have also been through every earlier
   * migration's `down` and `up`, which is more than the fresh file asked of
   * them, not less. Seeding twice adds nothing (`FIXTURE_ROWS`).
   *
   * ⚠️ **It keeps Vitest's 5 s default, judged against CI under coverage**
   * (docs/agents/ci.md §4c). Before the walk, on `Tests and coverage report`:
   * 505–993 ms on 34 of 38 green runs read on 2026-10-01 (36843950489 to
   * 36882904839), then 1 140, 1 829, 2 775 and 3 293 ms (36849145949,
   * 36881644356, 36877000180, 36845803725); and over Vitest's 5 s, so red,
   * 6 737 ms on 36860095171 attempt 1 (#975) and 11 237 ms on 36884103033
   * attempt 1 (#984). Every figure over 2.5 s was an Intel Xeon 6973P-C. The
   * walk took 327 ms on its first CI run (36891647825, an AMD EPYC 9V74), and
   * 618 and 602 ms on the nightly coverage job (43207158376, 43008116660,
   * EPYC 9V74 both). #2550 took away the 35 s it had carried for the old
   * shape (#1688's ruling: make a slow case cheaper, never raise a timeout).
   * #5220: the one case grew with every migration, and is now the walk taken
   * in several cases of ten migrations each.
   */
  describe('each one, undone, leaves the schema and the rows exactly as they were before it', () => {
    /** How many migrations one case takes: what bounds its time (#5220). */
    const IN_ONE_CASE = 10;
    const cases = Array.from(
      { length: Math.ceil(NAMES_ON_DISK.length / IN_ONE_CASE) },
      (_, each) => {
        const names = NAMES_ON_DISK.slice(each * IN_ONE_CASE, (each + 1) * IN_ONE_CASE);
        return [names[0]!, names.at(-1)!, each * IN_ONE_CASE + names.length] as const;
      },
    );

    let directory: string | undefined;
    /** How many migrations the one database has been through. */
    let walked = 0;
    let failed: { readonly error: unknown } | undefined;

    afterAll(async () => {
      if (directory !== undefined) await rm(directory, { recursive: true, force: true });
    });

    /**
     * Walks on from where the last case stopped; a case run alone walks there
     * from the start. A check that fails stops the walk for every later case.
     */
    async function walkThrough(last: number): Promise<void> {
      if (failed !== undefined) throw failed.error;
      const onDisk = await migrationsOnDisk();
      directory ??= await mkdtemp(join(tmpdir(), 'oyl-instance-migrations-'));
      const path = join(directory, 'instance.sqlite');
      try {
        for (; walked < last; walked += 1) await upDownAndUp(path, onDisk, walked + 1);
      } catch (error) {
        failed = { error };
        throw error;
      }
    }

    it.each(cases)('from %s through %s', async (_first, name, last) => {
      await walkThrough(last);
      expect(recorded(join(directory!, 'instance.sqlite')).at(-1)).toBe(name);
    });

    it('and every migration on disk was taken', async () => {
      await walkThrough(NAMES_ON_DISK.length);
      expect(recorded(join(directory!, 'instance.sqlite'))).toEqual(NAMES_ON_DISK);
    });
  });

  it('takes a lap race’s columns away with 0037, and every room made before reads the same through the room plan, down and up again (#1910)', async () => {
    const path = await freshPath();
    await withKysely(path, async (db) => {
      await migrateToLatest(db);
      while ((await appliedMigrations(db)).at(-1) !== '0036-notice-erasure') {
        await migrateDownOne(db);
      }
    });
    // An existing room — the fixture's race and its course — as every room
    // made before 0037 is. Its physics moved to this build's, so it opens.
    seedEveryTable(path);
    {
      const database = openDatabase(path);
      try {
        database
          .prepare(`UPDATE room SET physics_version = ? WHERE id = 'room'`)
          .run(PHYSICS_VERSION);
      } finally {
        database.close();
      }
    }
    const columns = (): string[] => {
      const database = openDatabase(path);
      try {
        return (database.prepare(`PRAGMA table_info(room_course)`).all() as { name: string }[])
          .map((column) => column.name)
          .filter((name) => name.startsWith('lap_'));
      } finally {
        database.close();
      }
    };
    // Read as the room is opened: the store's course read, into the plan.
    const plan = () =>
      withKysely(path, async (db) => {
        const store = createSqlStore(db);
        const room = await store.getRoom('room');
        return room === undefined
          ? undefined
          : planFor(room, await store.getRoomCourse('room'), 'any-seated-rider');
      });
    const before = await plan();
    expect(before).toMatchObject({ roomId: 'room', kind: 'race', lengthMetres: 450 });
    expect(before?.lapRace).toBeUndefined();
    expect(columns()).toEqual([]);

    await withKysely(path, (db) => migrateUpOne(db));
    expect(columns()).toEqual(['lap_laps', 'lap_items', 'lap_seed']);
    expect(await plan()).toEqual(before);

    await withKysely(path, (db) => migrateDownOne(db));
    expect(columns()).toEqual([]);
    expect(await plan()).toEqual(before);

    await withKysely(path, (db) => migrateUpOne(db));
    expect(columns()).toEqual(['lap_laps', 'lap_items', 'lap_seed']);
    expect(await plan()).toEqual(before);
  });

  it('holds 0037’s three columns together and in range, as a CHECK (#1910)', async () => {
    const path = await freshPath();
    await withKysely(path, (db) => migrateToLatest(db));
    seedEveryTable(path);
    const database = openDatabase(path);
    try {
      const set = (laps: unknown, items: unknown, seed: unknown) => () =>
        database
          .prepare(
            `UPDATE room_course SET lap_laps = ?, lap_items = ?, lap_seed = ? WHERE room_id = 'room'`,
          )
          .run(laps as number, items as number, seed as number);
      expect(set(3, 1, 4_294_967_295)).not.toThrow();
      expect(set(null, null, null)).not.toThrow();
      for (const [laps, items, seed] of [
        [3, 1, null],
        [3, null, 7],
        [null, 1, 7],
        [0, 1, 7],
        [101, 1, 7],
        [3, 2, 7],
        [3, 1, -1],
        [3, 1, 4_294_967_296],
      ]) {
        expect(set(laps, items, seed), JSON.stringify([laps, items, seed])).toThrow(/CHECK/);
      }
    } finally {
      database.close();
    }
  });

  it('keeps every block made before 0070 with its handle and name, and says of none that its id was given, up and down again', async () => {
    const path = await freshPath();
    await migratedThrough(path, '0069-room-draft-strength');
    seedEveryTable(path);
    const rows = (columns: string) => {
      const database = openDatabase(path);
      try {
        return database.prepare(`SELECT ${columns} FROM block ORDER BY blocked_athlete_id`).all();
      } finally {
        database.close();
      }
    };
    const database = openDatabase(path);
    try {
      database.exec(
        `INSERT INTO block (athlete_id, blocked_athlete_id, created_at, shown_name) VALUES ('a', 'c', 11, 'Cy')`,
      );
    } finally {
      database.close();
    }
    const held = 'athlete_id, blocked_athlete_id, created_at, handle, shown_name';
    const before = rows(held);
    expect(before).toHaveLength(2);
    await withKysely(path, (db) => migrateUpOne(db));
    expect(rows(held)).toEqual(before);
    expect(rows('by_id')).toEqual([{ by_id: 0 }, { by_id: 0 }]);
    await withKysely(path, (db) => migrateDownOne(db));
    expect(rows('*')).toEqual(before);
  });

  it('holds 0069’s draft strength to a whole percent’s range, full for a room that says none, as a CHECK (#4591)', async () => {
    const path = await freshPath();
    await withKysely(path, (db) => migrateToLatest(db));
    seedEveryTable(path);
    const database = openDatabase(path);
    try {
      const read = () =>
        database
          .prepare(`SELECT draft_strength_percent FROM room_course WHERE room_id = 'room'`)
          .all();
      // The fixture's room names none, as every room made before 0069.
      expect(read()).toEqual([{ draft_strength_percent: 100 }]);
      const set = (percent: unknown) => () =>
        database
          .prepare(`UPDATE room_course SET draft_strength_percent = ? WHERE room_id = 'room'`)
          .run(percent as number);
      for (const percent of [0, 35, 100]) {
        expect(set(percent), String(percent)).not.toThrow();
        expect(read()).toEqual([{ draft_strength_percent: percent }]);
      }
      for (const percent of [-1, 101, 1000]) {
        expect(set(percent), String(percent)).toThrow(/CHECK constraint failed/);
      }
      expect(set(null)).toThrow(/NOT NULL constraint failed/);
      expect(read()).toEqual([{ draft_strength_percent: 100 }]);
    } finally {
      database.close();
    }
  });

  it('holds 0047’s pending claim together, its comparison code six digits, and one owner row, as CHECKs (#2782)', async () => {
    const path = await freshPath();
    await withKysely(path, (db) => migrateToLatest(db));
    seedEveryTable(path);
    const database = openDatabase(path);
    try {
      const set = (at: unknown, key: unknown, comparison: unknown) => () =>
        database
          .prepare(
            `UPDATE owner_claim_code SET redeemed_at = ?, device_key = ?, comparison_code = ?`,
          )
          .run(at as number, key as string, comparison as string);
      expect(set(null, null, null)).not.toThrow();
      expect(set(46, 'key', '000000')).not.toThrow();
      for (const [at, key, comparison] of [
        [46, null, '012345'],
        [46, 'key', null],
        [null, 'key', '012345'],
        [46, 'key', '12345'],
        [46, 'key', '1234567'],
        [46, 'key', '01234a'],
      ]) {
        expect(set(at, key, comparison), JSON.stringify([at, key, comparison])).toThrow(/CHECK/);
      }
      // One owner: the slot is 1, and a second row cannot be written.
      expect(() => database.exec(`INSERT INTO instance_owner VALUES (2, 'another', 48)`)).toThrow(
        /CHECK/,
      );
      expect(() => database.exec(`INSERT INTO instance_owner VALUES (1, 'another', 48)`)).toThrow(
        /UNIQUE|PRIMARY/,
      );
    } finally {
      database.close();
    }
  });

  it('widens 0048’s operator log for the setup and the start, naming no athlete, and holds its rows to their CHECKs (#2784)', async () => {
    const path = await freshPath();
    await withKysely(path, (db) => migrateToLatest(db));
    const database = openDatabase(path);
    try {
      database.exec(
        `INSERT INTO operator_log (id, at, source, actor_athlete_id, action, detail, outcome) VALUES (1, 48, 'setup', NULL, 'setup_sign_in', NULL, 'done')`,
      );
      database.exec(
        `INSERT INTO operator_log (id, at, source, actor_athlete_id, action, detail, outcome) VALUES (2, 48, 'start', NULL, 'secret_generated', 'metrics_token', 'done')`,
      );
      for (const refused of [
        `INSERT INTO operator_log (id, at, source, actor_athlete_id, action, detail, outcome) VALUES (3, 48, 'setup', 'a', 'setup_sign_in', NULL, 'done')`,
        `INSERT INTO operator_log (id, at, source, actor_athlete_id, action, detail, outcome) VALUES (3, 48, 'start', 'a', 'secret_generated', NULL, 'done')`,
        `INSERT INTO operator_log (id, at, source, actor_athlete_id, action, detail, outcome) VALUES (3, 48, 'wizard', NULL, 'setup_sign_in', NULL, 'done')`,
        `INSERT INTO setup_state VALUES (2, 'claim', NULL, NULL, 48)`,
        `INSERT INTO setup_state VALUES (1, 'welcome', NULL, NULL, 48)`,
        `INSERT INTO setup_code VALUES ('x', 48, 648, NULL, 'app')`,
        `INSERT INTO instance_setting VALUES (1, 'everyone', 48, 'setup')`,
        `INSERT INTO instance_setting VALUES (2, 'open', 48, 'setup')`,
        `INSERT INTO instance_setting VALUES (1, 'open', 48, 'app')`,
      ]) {
        expect(() => database.exec(refused), refused).toThrow(/CHECK constraint failed/);
      }
      expect(() => database.exec(`DELETE FROM operator_log WHERE id = 1`)).toThrow(/append-only/);
      expect(() => database.exec(`UPDATE operator_log SET outcome = 'failed'`)).toThrow(
        /append-only/,
      );
    } finally {
      database.close();
    }
  });

  it('widens 0049’s setup step for the AI step, keeping the row; undone, a setup that had reached it goes on to the finish (#2792)', async () => {
    const path = await freshPath();
    await migratedThrough(path, '0048-first-run-setup');
    const before = openDatabase(path);
    try {
      // The wizard before the AI step cannot hold it.
      expect(() => before.exec(`INSERT INTO setup_state VALUES (1, 'ai', NULL, NULL, 48)`)).toThrow(
        /CHECK constraint failed/,
      );
      before.exec(`INSERT INTO setup_state VALUES (1, 'invite', NULL, 47, 48)`);
    } finally {
      before.close();
    }
    await withKysely(path, (db) => migrateToLatest(db));
    const widened = openDatabase(path);
    try {
      // The row as it was: the step, and the invite it had minted.
      expect(widened.prepare('SELECT * FROM setup_state').all()).toEqual([
        { slot: 1, step: 'invite', done_at: null, invite_minted_at: 47, updated_at: 48 },
      ]);
      widened.exec(`UPDATE setup_state SET step = 'ai', updated_at = 49`);
      // Still held to the wizard's steps, to one row, and strict.
      for (const refused of [
        `UPDATE setup_state SET step = 'welcome'`,
        `INSERT INTO setup_state VALUES (2, 'ai', NULL, NULL, 49)`,
        `UPDATE setup_state SET updated_at = 'soon'`,
      ]) {
        expect(() => widened.exec(refused), refused).toThrow(
          /CHECK constraint failed|cannot store TEXT value/,
        );
      }
    } finally {
      widened.close();
    }
    await migratedThrough(path, '0048-first-run-setup');
    const undone = openDatabase(path);
    try {
      // `ai` is not a step of the wizard `down` leaves: the step after `invite` there is the finish.
      expect(undone.prepare('SELECT * FROM setup_state').all()).toEqual([
        { slot: 1, step: 'finish', done_at: null, invite_minted_at: 47, updated_at: 49 },
      ]);
      expect(() => undone.exec(`UPDATE setup_state SET step = 'ai'`)).toThrow(
        /CHECK constraint failed/,
      );
      // Every other step is kept as it is.
      undone.exec(`UPDATE setup_state SET step = 'backups', done_at = 50`);
    } finally {
      undone.close();
    }
    await withKysely(path, (db) => migrateToLatest(db));
    await migratedThrough(path, '0048-first-run-setup');
    const kept = openDatabase(path);
    try {
      expect(kept.prepare('SELECT * FROM setup_state').all()).toEqual([
        { slot: 1, step: 'backups', done_at: 50, invite_minted_at: 47, updated_at: 49 },
      ]);
    } finally {
      kept.close();
    }
  });

  it('widens 0050’s setup step for the tailnet step, keeping the row; undone, a setup that had reached it goes on to the passkey (#2817)', async () => {
    const path = await freshPath();
    await migratedThrough(path, '0049-setup-ai-step');
    const before = openDatabase(path);
    try {
      // The wizard before the tailnet step cannot hold it.
      expect(() =>
        before.exec(`INSERT INTO setup_state VALUES (1, 'tailnet', NULL, NULL, 49)`),
      ).toThrow(/CHECK constraint failed/);
      before.exec(`INSERT INTO setup_state VALUES (1, 'ai', NULL, 47, 49)`);
    } finally {
      before.close();
    }
    await withKysely(path, (db) => migrateToLatest(db));
    const widened = openDatabase(path);
    try {
      // The row as it was, `ai` included.
      expect(widened.prepare('SELECT * FROM setup_state').all()).toEqual([
        { slot: 1, step: 'ai', done_at: null, invite_minted_at: 47, updated_at: 49 },
      ]);
      widened.exec(`UPDATE setup_state SET step = 'tailnet', updated_at = 50`);
      for (const refused of [
        `UPDATE setup_state SET step = 'welcome'`,
        `INSERT INTO setup_state VALUES (2, 'tailnet', NULL, NULL, 50)`,
        `UPDATE setup_state SET updated_at = 'soon'`,
      ]) {
        expect(() => widened.exec(refused), refused).toThrow(
          /CHECK constraint failed|cannot store TEXT value/,
        );
      }
    } finally {
      widened.close();
    }
    await migratedThrough(path, '0049-setup-ai-step');
    const undone = openDatabase(path);
    try {
      // `tailnet` is not a step of the wizard `down` leaves: the step after the claim there is the passkey.
      expect(undone.prepare('SELECT * FROM setup_state').all()).toEqual([
        { slot: 1, step: 'passkey', done_at: null, invite_minted_at: 47, updated_at: 50 },
      ]);
      expect(() => undone.exec(`UPDATE setup_state SET step = 'tailnet'`)).toThrow(
        /CHECK constraint failed/,
      );
      // Every other step is kept as it is, `ai` among them.
      undone.exec(`UPDATE setup_state SET step = 'ai', done_at = 51`);
    } finally {
      undone.close();
    }
    await withKysely(path, (db) => migrateToLatest(db));
    await migratedThrough(path, '0049-setup-ai-step');
    const kept = openDatabase(path);
    try {
      expect(kept.prepare('SELECT * FROM setup_state').all()).toEqual([
        { slot: 1, step: 'ai', done_at: 51, invite_minted_at: 47, updated_at: 50 },
      ]);
    } finally {
      kept.close();
    }
  });

  it('refuses to undo 0048 while the operator log holds a setup or start entry, and changes nothing; with none it keeps every entry and its id (#2784)', async () => {
    const path = await freshPath();
    await migratedThrough(path, '0048-first-run-setup');
    const database = openDatabase(path);
    try {
      database.exec(
        `INSERT INTO operator_log (id, at, source, actor_athlete_id, action, detail, outcome) VALUES (7, 38, 'admin_tunnel', 'a', 'admin_sign_in', 'code', 'done')`,
      );
      database.exec(
        `INSERT INTO operator_log (id, at, source, actor_athlete_id, action, detail, outcome) VALUES (9, 48, 'start', NULL, 'setup_code_minted', NULL, 'done')`,
      );
    } finally {
      database.close();
    }
    const before = snapshot(path);
    await expect(withKysely(path, (db) => migrateDownOne(db))).rejects.toThrow(
      /holds entries from the setup wizard/,
    );
    expect(snapshot(path)).toEqual(before);

    const other = await freshPath();
    await migratedThrough(other, '0048-first-run-setup');
    const seeded = openDatabase(other);
    try {
      seeded.exec(
        `INSERT INTO operator_log (id, at, source, actor_athlete_id, action, detail, outcome) VALUES (7, 38, 'admin_tunnel', 'a', 'admin_sign_in', 'code', 'done')`,
      );
    } finally {
      seeded.close();
    }
    await withKysely(other, (db) => migrateDownOne(db));
    const after = openDatabase(other);
    try {
      expect(after.prepare('SELECT id, source FROM operator_log').all()).toEqual([
        { id: 7, source: 'admin_tunnel' },
      ]);
      expect(() =>
        after.exec(
          `INSERT INTO operator_log (id, at, source, actor_athlete_id, action, detail, outcome) VALUES (8, 48, 'setup', NULL, 'setup_done', NULL, 'done')`,
        ),
      ).toThrow(/CHECK constraint failed/);
      expect(() => after.exec(`DELETE FROM operator_log`)).toThrow(/append-only/);
    } finally {
      after.close();
    }
  });

  it('narrows 0051’s operator log to refuse an embedded NUL, keeping every entry and its id; undone, it takes one again (#2618)', async () => {
    const path = await freshPath();
    await migratedThrough(path, '0050-setup-tailnet-step');
    const NUL_DETAIL = `'applied=1' || char(0) || 'Any Text At All'`;
    const before = openDatabase(path);
    try {
      before.exec(
        `INSERT INTO operator_log (id, at, source, actor_athlete_id, action, detail, outcome) VALUES (7, 38, 'cli', NULL, 'migrate', 'applied=1', 'done')`,
      );
    } finally {
      before.close();
    }
    await withKysely(path, (db) => migrateUpOne(db));
    const narrowed = openDatabase(path);
    try {
      expect(narrowed.prepare('SELECT id, detail FROM operator_log').all()).toEqual([
        { id: 7, detail: 'applied=1' },
      ]);
      expect(() =>
        narrowed.exec(
          `INSERT INTO operator_log (id, at, source, actor_athlete_id, action, detail, outcome) VALUES (8, 51, 'cli', NULL, 'migrate', ${NUL_DETAIL}, 'done')`,
        ),
      ).toThrow(/CHECK constraint failed/);
      expect(() => narrowed.exec(`DELETE FROM operator_log`)).toThrow(/append-only/);
      expect(() => narrowed.exec(`UPDATE operator_log SET outcome = 'failed'`)).toThrow(
        /append-only/,
      );
    } finally {
      narrowed.close();
    }
    await withKysely(path, (db) => migrateDownOne(db));
    const undone = openDatabase(path);
    try {
      undone.exec(
        `INSERT INTO operator_log (id, at, source, actor_athlete_id, action, detail, outcome) VALUES (8, 51, 'cli', NULL, 'migrate', ${NUL_DETAIL}, 'done')`,
      );
      expect(undone.prepare('SELECT id FROM operator_log').all()).toEqual([{ id: 7 }, { id: 8 }]);
    } finally {
      undone.close();
    }
    // With a NUL in the log, `up` is refused and changes nothing.
    const held = snapshot(path);
    await expect(withKysely(path, (db) => migrateUpOne(db))).rejects.toThrow(
      /holds an entry whose detail has an embedded NUL/,
    );
    expect(snapshot(path)).toEqual(held);
    await withKysely(path, async (db) => {
      expect((await appliedMigrations(db)).at(-1)).toBe('0050-setup-tailnet-step');
    });
  });

  it('empties with 0078 the two figures in a room’s report about an account erased before it, and in no other report (#5309)', async () => {
    const path = await freshPath();
    await migratedThrough(path, '0077-hosted-ai-estimated');
    const words = 'In a room: a plausibility flag, over 18.25 W/kg for 5 s';
    const seed = openDatabase(path);
    try {
      seed.exec(`INSERT INTO athlete (id, display_name, created_at, registration_state)
        VALUES ('live', 'A', 1, 'active'), ('waiting', 'B', 1, 'pending')`);
      // As the version before this one left them: 'gone' has no athlete row.
      seed.exec(`INSERT INTO report (id, athlete_id, target_athlete_id, reason, created_at, closed_at, closed_by_athlete_id, outcome, room_id, room_tick, flag_duration_seconds, flag_ceiling_watts_per_kilogram)
        VALUES (1, NULL, 'gone', '${words}', 11, NULL, NULL, NULL, 'room-1', 42, 5, 18.25),
               (2, NULL, 'gone', '${words}', 12, 13, 'live', 'dismiss_report', 'room-2', 43, 5, 18.25),
               (3, NULL, 'live', '${words}', 14, NULL, NULL, NULL, 'room-1', 44, 5, 18.25),
               (4, NULL, 'waiting', '${words}', 15, NULL, NULL, NULL, 'room-1', 45, 5, 18.25),
               (5, 'live', 'gone', '18.25 W/kg, I saw it', 16, NULL, NULL, NULL, 'room-1', 46, NULL, NULL)`);
    } finally {
      seed.close();
    }
    const all = async () => {
      const store = createSqlStore(openKysely(path));
      try {
        return await Promise.all([1, 2, 3, 4, 5].map((id) => store.getReport(id)));
      } finally {
        await store.close();
      }
    };
    const before = await all();
    await withKysely(path, (db) => migrateUpOne(db));
    const emptied = before.map((report, index) =>
      index < 2 ? { ...report, flag: null, reason: 'In a room: a plausibility flag' } : report,
    );
    expect(emptied[0]?.reason).toBe(FLAG_REASON_WITHOUT_FIGURES);
    expect(await all()).toEqual(emptied);
    expect(before[2]?.flag).toEqual({ durationSeconds: 5, ceilingWattsPerKilogram: 18.25 });
    // Three reports still say the figure: the old words of the other two are in no free page.
    const found = readFileSync(path).toString('latin1').split('18.25 W/kg').length - 1;
    expect(found).toBe(3);
    // Undone, what was erased stays erased.
    await withKysely(path, (db) => migrateDownOne(db));
    expect(await all()).toEqual(emptied);
  });

  it('lets 0076’s account-change log take what the operator did, with no key and no address, keeping every entry, its id and the sequence; undone, it refuses while one is logged, changing nothing (#5119)', async () => {
    const path = await freshPath();
    await migratedThrough(path, '0075-admin-read-account');
    const seed = openDatabase(path);
    try {
      seed.exec(`INSERT INTO athlete (id, display_name, created_at, registration_state)
        VALUES ('a', 'A', 1, 'active')`);
      seed.exec(
        `INSERT INTO device_key (public_key, athlete_id, added_at) VALUES ('key-a', 'a', 2)`,
      );
      seed.exec(`INSERT INTO account_change (id, athlete_id, at, kind, actor_key, address)
        VALUES (3, 'a', 21, 'address_added', 'key-a', 'a@example.org'), (9, 'a', 22, 'username_set', 'key-a', NULL)`);
      seed.exec(`UPDATE sqlite_sequence SET seq = 12 WHERE name = 'account_change'`);
    } finally {
      seed.close();
    }
    const KEPT = [
      { id: 3, kind: 'address_added', actor_key: 'key-a', address: 'a@example.org' },
      { id: 9, kind: 'username_set', actor_key: 'key-a', address: null },
    ];
    const rows = 'SELECT id, kind, actor_key, address FROM account_change ORDER BY id';
    await withKysely(path, (db) => migrateUpOne(db));
    const widened = openDatabase(path);
    try {
      expect(widened.prepare(rows).all()).toEqual(KEPT);
      for (const [kind, actor, address] of [
        // A key's change has a key, and the operator's has none and names no address.
        ['key_revoked', 'NULL', 'NULL'],
        ['key_revoked_by_operator', `'key-a'`, 'NULL'],
        ['address_cleared_by_operator', 'NULL', `'a@example.org'`],
      ]) {
        expect(() =>
          widened.exec(`INSERT INTO account_change (athlete_id, at, kind, actor_key, address)
            VALUES ('a', 23, '${String(kind)}', ${String(actor)}, ${String(address)})`),
        ).toThrow(/CHECK constraint failed/);
      }
      widened.exec(`INSERT INTO account_change (athlete_id, at, kind, subject_key)
        VALUES ('a', 23, 'key_revoked_by_operator', 'key-a')`);
      expect(widened.prepare('SELECT max(id) AS id FROM account_change').get()).toEqual({ id: 13 });
    } finally {
      widened.close();
    }
    const held = snapshot(path);
    await expect(withKysely(path, (db) => migrateDownOne(db))).rejects.toThrow(
      /holds a change the operator made/,
    );
    expect(snapshot(path)).toEqual(held);
    const cleared = openDatabase(path);
    try {
      // Only as a test may: the entry is history, which is why `down` refuses.
      cleared.exec('DELETE FROM account_change WHERE actor_key IS NULL');
    } finally {
      cleared.close();
    }
    await withKysely(path, (db) => migrateDownOne(db));
    const undone = openDatabase(path);
    try {
      expect(undone.prepare(rows).all()).toEqual(KEPT);
      expect(
        undone.prepare(`SELECT seq FROM sqlite_sequence WHERE name = 'account_change'`).get(),
      ).toEqual({ seq: 13 });
      expect(() =>
        undone.exec(`INSERT INTO account_change (athlete_id, at, kind)
          VALUES ('a', 25, 'key_revoked_by_operator')`),
      ).toThrow(/constraint failed/);
    } finally {
      undone.close();
    }
  });

  it('gives 0079’s records of sign-ins their own two tables, which take a key of the same account alone, the fixed words and two capital letters, and nothing shaped like an address; undone, both are gone (#5122)', async () => {
    const path = await freshPath();
    await migratedThrough(path, '0079-sign-in-records');
    const made = openDatabase(path);
    try {
      made.exec(`INSERT INTO athlete (id, display_name, created_at, registration_state)
        VALUES ('a', 'A', 1, 'active'), ('b', 'B', 1, 'active')`);
      made.exec(`INSERT INTO device_key (public_key, athlete_id, added_at)
        VALUES ('key-a', 'a', 2), ('key-b', 'b', 2)`);
      const columns = (table: string) =>
        made
          .prepare(`SELECT name FROM pragma_table_info('${table}')`)
          .all()
          .map((row) => (row as { name: string }).name);
      expect(columns('sign_in')).toEqual([
        'id',
        'athlete_id',
        'at',
        'kind',
        'why',
        'device_key',
        'device_kind',
        'country',
      ]);
      expect(columns('sign_in_count')).toEqual(['hour', 'reason', 'count']);
      // Every key held before is one that is not waiting for its first full session.
      expect(made.prepare('SELECT DISTINCT only_way_out AS waits FROM device_key').all()).toEqual([
        { waits: 0 },
      ]);
      expect(() => made.exec('UPDATE device_key SET only_way_out = 2')).toThrow(
        /constraint failed/,
      );
      const signIn = (values: string) =>
        made.exec(`INSERT INTO sign_in (athlete_id, at, kind, why, device_key, device_kind, country)
          VALUES (${values})`);
      signIn(`'a', 5, 'known_device', NULL, 'key-a', 'browser', 'GB'`);
      signIn(`'a', 5, 'refused', 'suspended', 'key-a', 'unknown', 'unknown'`);
      for (const wrong of [
        `'a', 5, 'seen', NULL, 'key-a', 'browser', 'GB'`,
        `'a', 5, 'refused', NULL, 'key-a', 'browser', 'GB'`,
        `'a', 5, 'renewed', 'suspended', 'key-a', 'browser', 'GB'`,
        `'a', 5, 'refused', 'because', 'key-a', 'browser', 'GB'`,
        `'a', 5, 'renewed', NULL, 'key-a', 'Firefox', 'GB'`,
        `'a', 5, 'renewed', NULL, 'key-a', 'browser', 'gb'`,
        `'a', 5, 'renewed', NULL, 'key-a', 'browser', 'GBR'`,
        `'a', 5, 'renewed', NULL, 'key-a', 'browser', '203.0.113.7'`,
        `'a', 5, 'renewed', NULL, 'key-a', 'browser', 'GB' || char(0) || '203.0.113.7'`,
        `'a', 5, 'renewed', NULL, 'key-b', 'browser', 'GB'`,
      ]) {
        expect(() => signIn(wrong), wrong).toThrow(/constraint failed/);
      }
      made.exec(`INSERT INTO sign_in_count (hour, reason, count) VALUES (7200, 'challenge', 1)`);
      for (const wrong of [
        `7201, 'challenge', 1`,
        `7200, '203.0.113.7', 1`,
        `3600, 'challenge', 0`,
      ]) {
        expect(
          () => made.exec(`INSERT INTO sign_in_count (hour, reason, count) VALUES (${wrong})`),
          wrong,
        ).toThrow(/constraint failed/);
      }
    } finally {
      made.close();
    }
    const { schema } = snapshot(path);
    const before = await freshPath();
    await migratedThrough(before, '0078-erased-report-figures');
    const others = snapshot(before).schema;
    expect(others.length).toBeLessThan(schema.length);
    await withKysely(path, (db) => migrateDownOne(db));
    expect(snapshot(path).schema).toEqual(others);
  });

  it('widens 0063’s account-change log to take a username change, keeping every entry, its id and the sequence; undone, it refuses while one is logged, changing nothing (#3931)', async () => {
    const path = await freshPath();
    await migratedThrough(path, '0062-hosted-ride-minutes');
    const seed = openDatabase(path);
    try {
      seed.exec(`INSERT INTO athlete (id, display_name, created_at, registration_state)
        VALUES ('a', 'A', 1, 'active')`);
      seed.exec(
        `INSERT INTO device_key (public_key, athlete_id, added_at, revoked_at) VALUES ('key-a', 'a', 2, NULL)`,
      );
      seed.exec(`INSERT INTO account_change (id, athlete_id, at, kind, actor_key)
        VALUES (3, 'a', 21, 'link_code_minted', 'key-a'), (9, 'a', 22, 'codes_replaced', 'key-a')`);
      // An erased athlete's entry was the newest: its id must not be handed out again.
      seed.exec(`UPDATE sqlite_sequence SET seq = 12 WHERE name = 'account_change'`);
      expect(() =>
        seed.exec(`INSERT INTO account_change (athlete_id, at, kind, actor_key)
          VALUES ('a', 23, 'username_set', 'key-a')`),
      ).toThrow(/CHECK constraint failed/);
    } finally {
      seed.close();
    }
    await withKysely(path, (db) => migrateUpOne(db));
    const widened = openDatabase(path);
    try {
      expect(widened.prepare('SELECT id, kind FROM account_change ORDER BY id').all()).toEqual([
        { id: 3, kind: 'link_code_minted' },
        { id: 9, kind: 'codes_replaced' },
      ]);
      widened.exec(`INSERT INTO account_change (athlete_id, at, kind, actor_key)
        VALUES ('a', 23, 'username_set', 'key-a')`);
      expect(
        widened.prepare(`SELECT id FROM account_change WHERE kind = 'username_set'`).get(),
      ).toEqual({
        id: 13,
      });
      expect(() =>
        widened.exec(`INSERT INTO account_change (athlete_id, at, kind, actor_key)
          VALUES ('a', 24, 'username_shown', 'key-a')`),
      ).toThrow(/CHECK constraint failed/);
    } finally {
      widened.close();
    }
    // With a username change logged, `down` is refused and changes nothing.
    const held = snapshot(path);
    await expect(withKysely(path, (db) => migrateDownOne(db))).rejects.toThrow(
      /holds a username change/,
    );
    expect(snapshot(path)).toEqual(held);
    await withKysely(path, async (db) => {
      expect((await appliedMigrations(db)).at(-1)).toBe('0063-account-change-username');
    });
    // With none, it undoes: every other entry, its id and the sequence kept.
    const cleared = openDatabase(path);
    try {
      // Only as a test may: the entry is history, which is why `down` refuses.
      cleared.exec(`DELETE FROM account_change WHERE kind = 'username_set'`);
    } finally {
      cleared.close();
    }
    await withKysely(path, (db) => migrateDownOne(db));
    const undone = openDatabase(path);
    try {
      expect(undone.prepare('SELECT id, kind FROM account_change ORDER BY id').all()).toEqual([
        { id: 3, kind: 'link_code_minted' },
        { id: 9, kind: 'codes_replaced' },
      ]);
      expect(
        undone.prepare(`SELECT seq FROM sqlite_sequence WHERE name = 'account_change'`).get(),
      ).toEqual({ seq: 13 });
      expect(() =>
        undone.exec(`INSERT INTO account_change (athlete_id, at, kind, actor_key)
          VALUES ('a', 25, 'username_set', 'key-a')`),
      ).toThrow(/CHECK constraint failed/);
    } finally {
      undone.close();
    }
  });

  it('narrows 0057’s usernames to start with a letter or digit, keeping every row; undone, it takes one with - again; and refuses, changing nothing, with one stored (#3918)', async () => {
    const path = await freshPath();
    await migratedThrough(path, '0056-hybrid-instance-key');
    const seed = openDatabase(path);
    try {
      seed.exec(`INSERT INTO athlete (id, display_name, created_at, registration_state)
        VALUES ('a', 'A', 1, 'active'), ('b', 'B', 1, 'active')`);
      seed.exec(`INSERT INTO athlete_username VALUES ('a', 'rider_a', 50)`);
    } finally {
      seed.close();
    }
    await withKysely(path, (db) => migrateUpOne(db));
    const narrowed = openDatabase(path);
    try {
      expect(narrowed.prepare('SELECT * FROM athlete_username').all()).toEqual([
        { athlete_id: 'a', username: 'rider_a', set_at: 50 },
      ]);
      for (const name of ['-rider', '_rider']) {
        expect(() =>
          narrowed.exec(`INSERT INTO athlete_username VALUES ('b', '${name}', 51)`),
        ).toThrow(/CHECK constraint failed/);
      }
    } finally {
      narrowed.close();
    }
    await withKysely(path, (db) => migrateDownOne(db));
    const undone = openDatabase(path);
    try {
      undone.exec(`INSERT INTO athlete_username VALUES ('b', '-rider', 51)`);
    } finally {
      undone.close();
    }
    const held = snapshot(path);
    await expect(withKysely(path, (db) => migrateUpOne(db))).rejects.toThrow(
      /a stored username starts with - or _/,
    );
    expect(snapshot(path)).toEqual(held);
    await withKysely(path, async (db) => {
      expect((await appliedMigrations(db)).at(-1)).toBe('0056-hybrid-instance-key');
    });
  });

  it('refuses to undo 0007 while the moderation log holds an entry, and changes nothing (#891)', async () => {
    const path = await freshPath();
    await withKysely(path, (db) => migrateToLatest(db));
    await withKysely(path, async (db) => {
      while ((await appliedMigrations(db)).at(-1) !== '0007-moderation') {
        await migrateDownOne(db);
      }
    });
    seedEveryTable(path);
    const before = snapshot(path);
    expect(before.rows.moderation_log).toBe(1);
    await expect(withKysely(path, (db) => migrateDownOne(db))).rejects.toThrow(
      /moderation log holds entries/,
    );
    expect(snapshot(path)).toEqual(before);
    await withKysely(path, async (db) => {
      expect((await appliedMigrations(db)).at(-1)).toBe('0007-moderation');
    });
  });

  it('refuses to undo 0040 while the operator log holds an entry, and changes nothing (#2602)', async () => {
    const path = await freshPath();
    await withKysely(path, (db) => migrateToLatest(db));
    await withKysely(path, async (db) => {
      while ((await appliedMigrations(db)).at(-1) !== '0040-operator-log') {
        await migrateDownOne(db);
      }
    });
    seedEveryTable(path);
    const before = snapshot(path);
    expect(before.rows.operator_log).toBe(1);
    await expect(withKysely(path, (db) => migrateDownOne(db))).rejects.toThrow(
      /operator log holds entries/,
    );
    expect(snapshot(path)).toEqual(before);
    await withKysely(path, async (db) => {
      expect((await appliedMigrations(db)).at(-1)).toBe('0040-operator-log');
    });
  });

  it('keeps the operator log append-only through 0044’s rebuild, and widens its sources and actor rule (#2641)', async () => {
    const path = await freshPath();
    await withKysely(path, (db) => migrateToLatest(db));
    const database = openDatabase(path);
    try {
      database.exec(
        `INSERT INTO operator_log (id, at, source, actor_athlete_id, action, detail, outcome) VALUES (1, 38, 'cli', NULL, 'migrate', 'applied=1', 'done')`,
      );
      // The admin sources, naming the owner or nobody.
      database.exec(
        `INSERT INTO operator_log (id, at, source, actor_athlete_id, action, detail, outcome) VALUES (2, 39, 'admin_tunnel', 'a', 'admin_sign_in', 'code', 'done')`,
      );
      database.exec(
        `INSERT INTO operator_log (id, at, source, actor_athlete_id, action, detail, outcome) VALUES (3, 40, 'admin_loopback', NULL, 'admin_refused', 'code,refused=2', 'refused')`,
      );
      for (const refused of [
        `INSERT INTO operator_log (id, at, source, actor_athlete_id, action, detail, outcome) VALUES (4, 41, 'web', NULL, 'migrate', NULL, 'done')`,
        `INSERT INTO operator_log (id, at, source, actor_athlete_id, action, detail, outcome) VALUES (4, 41, 'cli', 'a', 'migrate', NULL, 'done')`,
        `INSERT INTO operator_log (id, at, source, actor_athlete_id, action, detail, outcome) VALUES (4, 41, 'app', NULL, 'migrate', NULL, 'done')`,
      ]) {
        expect(() => database.exec(refused), refused).toThrow(/CHECK constraint failed/);
      }
      expect(() => database.exec(`UPDATE operator_log SET outcome = 'failed'`)).toThrow(
        /append-only/,
      );
      expect(() => database.exec(`DELETE FROM operator_log WHERE id = 1`)).toThrow(/append-only/);
    } finally {
      database.close();
    }
  });

  it('refuses to undo 0044 while the operator log holds an admin entry, and changes nothing; with none it keeps every entry and its id (#2641)', async () => {
    const path = await freshPath();
    await migratedThrough(path, '0044-admin-sign-in');
    const database = openDatabase(path);
    try {
      database.exec(
        `INSERT INTO operator_log (id, at, source, actor_athlete_id, action, detail, outcome) VALUES (7, 38, 'cli', NULL, 'migrate', 'applied=1', 'done')`,
      );
      database.exec(
        `INSERT INTO operator_log (id, at, source, actor_athlete_id, action, detail, outcome) VALUES (9, 39, 'admin_tunnel', NULL, 'admin_refused', 'code,refused=1', 'refused')`,
      );
    } finally {
      database.close();
    }
    const before = snapshot(path);
    await withKysely(path, async (db) => {
      expect((await appliedMigrations(db)).at(-1)).toBe('0044-admin-sign-in');
    });
    await expect(withKysely(path, (db) => migrateDownOne(db))).rejects.toThrow(
      /holds entries from the admin pages/,
    );
    expect(snapshot(path)).toEqual(before);

    // With no admin entry, `down` goes, and the CLI's entry stays with its id.
    const other = await freshPath();
    await migratedThrough(other, '0044-admin-sign-in');
    const seeded = openDatabase(other);
    try {
      seeded.exec(
        `INSERT INTO operator_log (id, at, source, actor_athlete_id, action, detail, outcome) VALUES (7, 38, 'cli', NULL, 'migrate', 'applied=1', 'done')`,
      );
    } finally {
      seeded.close();
    }
    await withKysely(other, (db) => migrateDownOne(db));
    const after = openDatabase(other);
    try {
      expect(after.prepare('SELECT id, source FROM operator_log').all()).toEqual([
        { id: 7, source: 'cli' },
      ]);
      expect(() => after.exec(`UPDATE operator_log SET outcome = 'failed'`)).toThrow(/append-only/);
      expect(() =>
        after.exec(
          `INSERT INTO operator_log (id, at, source, actor_athlete_id, action, detail, outcome) VALUES (8, 39, 'admin_tunnel', NULL, 'admin_refused', NULL, 'refused')`,
        ),
      ).toThrow(/CHECK constraint failed/);
    } finally {
      after.close();
    }
  });

  it('takes 0045’s passkeys away with every session they opened, and leaves every other row as it was, down and up again (#2642)', async () => {
    const path = await freshPath();
    // Up to 0045 and no further: the migrations after it are undone first (#2709's 0046).
    await withKysely(path, async (db) => {
      await migrateToLatest(db);
      while ((await appliedMigrations(db)).at(-1) !== '0045-admin-passkeys') {
        await migrateDownOne(db);
      }
    });
    // Every table seeded, then a second session, opened with a code, that no passkey opened.
    seedEveryTable(path);
    const database = openDatabase(path);
    try {
      database.exec(
        `INSERT INTO admin_session (token_sha256, athlete_id, owner_key, listener, strength, csrf_sha256, created_at, last_seen_at, expires_at) VALUES ('${'b2'.repeat(32)}', 'a', 'key-a', 'tunnel', 'code', '${'b3'.repeat(32)}', 50, 51, 7250)`,
      );
      database.exec(
        `INSERT INTO operator_log (id, at, source, actor_athlete_id, action, detail, outcome) VALUES (11, 52, 'admin_tunnel', 'a', 'admin_passkey_enrolled', 'es256', 'done')`,
      );
    } finally {
      database.close();
    }
    const before = snapshot(path);
    expect(before.rows).toMatchObject({
      admin_passkey: 1,
      admin_passkey_session: 1,
      admin_session: 2,
    });
    await withKysely(path, async (db) => {
      expect((await appliedMigrations(db)).at(-1)).toBe('0045-admin-passkeys');
      await migrateDownOne(db);
    });
    const undone = snapshot(path);
    const { admin_passkey, admin_passkey_session, admin_challenge, ...rest } = before.rows;
    expect([admin_passkey, admin_passkey_session, admin_challenge]).toEqual([1, 1, 1]);
    // The passkey's session is ended; the code session and every other row stay.
    expect(undone.rows).toEqual({ ...rest, admin_session: 1 });
    const kept = openDatabase(path);
    try {
      expect(kept.prepare('SELECT token_sha256 FROM admin_session').all()).toEqual([
        { token_sha256: 'b2'.repeat(32) },
      ]);
      // The log's entry about the passkey stays: the log is append-only.
      expect(kept.prepare('SELECT action FROM operator_log WHERE id = 11').all()).toEqual([
        { action: 'admin_passkey_enrolled' },
      ]);
    } finally {
      kept.close();
    }
    await withKysely(path, (db) => migrateUpOne(db));
    const redone = snapshot(path);
    expect(redone.schema).toEqual(before.schema);
    expect(redone.rows).toEqual({
      ...undone.rows,
      admin_passkey: 0,
      admin_passkey_session: 0,
      admin_challenge: 0,
    });
  });

  it('makes room for the admin pages’ locks with 0071, carrying a ceremony under way across, down and up again (#5122)', async () => {
    const path = await freshPath();
    await migratedThrough(path, '0070-block-by-id');
    seedEveryTable(path);
    const before = snapshot(path);
    expect(before.rows).toMatchObject({ admin_session: 1, admin_challenge: 1 });
    await withKysely(path, (db) => migrateUpOne(db));
    expect(snapshot(path).rows).toEqual({ ...before.rows, admin_host: 0 });
    const database = openDatabase(path);
    try {
      // Every session open as it is applied is asked for its passkey once.
      expect(
        database.prepare('SELECT passkey_answered_at, read_page FROM admin_session').all(),
      ).toEqual([{ passkey_answered_at: null, read_page: null }]);
      const session = (
        database.prepare('SELECT token_sha256 AS t FROM admin_session').get() as { t: string }
      ).t;
      const challenge = (purpose: string, action: string, id: string): string =>
        `INSERT INTO admin_challenge (challenge_sha256, purpose, session_sha256, action, expires_at) VALUES ('${id}', '${purpose}', '${session}', ${action}, 99)`;
      for (const refused of [
        challenge('read', 'NULL', 'r1'),
        challenge('read', `'backup_now'`, 'r1'),
        challenge('write', `'read'`, 'r1'),
        ...['oyl-Test1234', 'oyl-test123', 'oyl-test12345', 'xyl-test1234', 'oyl-test.123'].map(
          (label) => `INSERT INTO admin_host VALUES (1, '${label}', 70)`,
        ),
        `INSERT INTO admin_host VALUES (2, 'oyl-test1234', 70)`,
      ]) {
        expect(() => database.exec(refused), refused).toThrow(/CHECK constraint failed/);
      }
      database.exec(challenge('read', `'read'`, 'r1'));
      database.exec(`INSERT INTO admin_host VALUES (1, 'oyl-test1234', 70)`);
      // One name, and no second.
      expect(() => database.exec(`INSERT INTO admin_host VALUES (1, 'oyl-test5678', 70)`)).toThrow(
        /UNIQUE constraint failed/,
      );
    } finally {
      database.close();
    }
    await withKysely(path, (db) => migrateDownOne(db));
    // The read check's challenge goes, for the version before knows none; the other stays.
    expect(snapshot(path)).toEqual(before);
  });

  it('gives the operator log’s entries a passkey with 0072, append-only as before, and refuses to undo it while one names one (#5122)', async () => {
    const path = await freshPath();
    await migratedThrough(path, '0071-admin-page-locks');
    seedEveryTable(path);
    const before = snapshot(path);
    await withKysely(path, (db) => migrateUpOne(db));
    await withKysely(path, (db) => migrateDownOne(db));
    expect(snapshot(path)).toEqual(before);
    await withKysely(path, (db) => migrateUpOne(db));
    const naming = (id: number, passkey: string): string =>
      `INSERT INTO operator_log (id, at, source, action, detail, outcome, passkey_id) VALUES (${String(id)}, 60, 'admin_tunnel', 'admin_sign_in', 'passkey', 'done', ${passkey})`;
    const database = openDatabase(path);
    try {
      expect(database.prepare('SELECT DISTINCT passkey_id FROM operator_log').all()).toEqual([
        { passkey_id: null },
      ]);
      for (const passkey of [
        `'0123456789abcde'`,
        `'0123456789ABCDEF'`,
        `'0123456789abcdef0'`,
        `'0123456789abcdef' || char(0) || 'x'`,
      ]) {
        expect(() => database.exec(naming(50, passkey)), passkey).toThrow(
          /CHECK constraint failed/,
        );
      }
      database.exec(naming(50, `'0123456789abcdef'`));
      expect(() => database.exec('UPDATE operator_log SET passkey_id = NULL')).toThrow(
        /append-only/,
      );
      expect(() => database.exec('DELETE FROM operator_log WHERE id = 50')).toThrow(/append-only/);
    } finally {
      database.close();
    }
    const held = snapshot(path);
    await expect(withKysely(path, (db) => migrateDownOne(db))).rejects.toThrow(
      /name the passkey they used/,
    );
    expect(snapshot(path)).toEqual(held);
  });

  it('counts the month’s estimates from nought with the hosted-ai-estimated migration, and its down leaves what was spent (#5167)', async () => {
    const path = await freshPath();
    await migratedThrough(path, migrationBefore('hosted-ai-estimated'));
    const read = (columns: string) => {
      const database = openDatabase(path);
      try {
        return database.prepare(`SELECT ${columns} FROM hosted_ai_month`).all();
      } finally {
        database.close();
      }
    };
    seedEveryTable(path);
    const earlier = snapshot(path);
    await withKysely(path, (db) => migrateUpOne(db));
    expect(read('reserved, spent, estimated')).toEqual([
      { reserved: 4000, spent: 1200, estimated: 0 },
    ]);
    await withKysely(path, (db) => migrateDownOne(db));
    expect(snapshot(path)).toEqual(earlier);
    expect(read('*')).toEqual([{ month: '2026-12', reserved: 4000, spent: 1200 }]);
  });

  it('gives an entry about one rider the account it is about with the operator-log-account migration: for the actions about one rider alone, an id of any shape there is, append-only as before, and refuses to undo it while one names one (#5119)', async () => {
    const path = await freshPath();
    await migratedThrough(path, migrationBefore('operator-log-account'));
    seedEveryTable(path);
    const earlier = snapshot(path);
    await withKysely(path, (db) => migrateUpOne(db));
    await withKysely(path, (db) => migrateDownOne(db));
    expect(snapshot(path)).toEqual(earlier);
    await withKysely(path, (db) => migrateUpOne(db));
    const naming = (id: number, action: string, account: string): string =>
      `INSERT INTO operator_log (id, at, source, action, outcome, account_id) VALUES (${String(id)}, 60, 'admin_loopback', '${action}', 'done', ${account})`;
    const database = openDatabase(path);
    try {
      expect(database.prepare('SELECT DISTINCT account_id FROM operator_log').all()).toEqual([
        { account_id: null },
      ]);
      // A session open as it ran has shown nobody it counted (ADR 0132 D-2).
      expect(database.prepare('SELECT DISTINCT riders_shown FROM admin_session').all()).toEqual([
        { riders_shown: 0 },
      ]);
      expect(() => database.exec('UPDATE admin_session SET riders_shown = -1')).toThrow(
        /CHECK constraint failed/,
      );
      for (const account of [
        `''`,
        `'${'a'.repeat(129)}'`,
        `'Ada Rider'`,
        `'a@example.org'`,
        `'a' || char(0) || 'x'`,
      ]) {
        expect(() => database.exec(naming(50, 'rider_opened', account)), account).toThrow(
          /CHECK constraint failed/,
        );
      }
      // Every other action there is, the look-ups that show many riders among them.
      for (const action of [...OPERATOR_ACTIONS, 'anything_else']) {
        if (ACTIONS_ABOUT_A_RIDER.includes(action)) continue;
        expect(() => database.exec(naming(50, action, `'a'`)), action).toThrow(
          /CHECK constraint failed/,
        );
        database.exec(
          naming(100 + database.prepare('SELECT 1 FROM operator_log').all().length, action, 'NULL'),
        );
      }
      // The ids the instance makes, and any other an account may have.
      for (const [index, action] of ACTIONS_ABOUT_A_RIDER.entries()) {
        const id = [`'${'0a'.repeat(16)}'`, `'a'`, `'Some_id-9'`, `'${'a'.repeat(128)}'`][
          index % 4
        ];
        database.exec(naming(50 + index, action, id ?? ''));
      }
      expect(() => database.exec('UPDATE operator_log SET account_id = NULL')).toThrow(
        /append-only/,
      );
      expect(() => database.exec('DELETE FROM operator_log WHERE id = 50')).toThrow(/append-only/);
    } finally {
      database.close();
    }
    const held = snapshot(path);
    await expect(withKysely(path, (db) => migrateDownOne(db))).rejects.toThrow(
      /name the account they are about/,
    );
    expect(snapshot(path)).toEqual(held);
  });

  it('keeps how an account joined with the athlete-joined-by migration, one of three words, and drops the word alone when undone (#5119)', async () => {
    const path = await freshPath();
    await migratedThrough(path, migrationBefore('athlete-joined-by'));
    seedEveryTable(path);
    const earlier = snapshot(path);
    await withKysely(path, (db) => migrateUpOne(db));
    const database = openDatabase(path);
    try {
      expect(database.prepare('SELECT DISTINCT joined_by FROM athlete').all()).toEqual([
        { joined_by: null },
      ]);
      expect(() => database.exec(`UPDATE athlete SET joined_by = 'a-code'`)).toThrow(
        /CHECK constraint failed/,
      );
      for (const word of ['approval', 'open', 'invitation']) {
        database.exec(`UPDATE athlete SET joined_by = '${word}'`);
      }
    } finally {
      database.close();
    }
    await withKysely(path, (db) => migrateDownOne(db));
    expect(snapshot(path)).toEqual(earlier);
  });

  it('keeps which account a session’s passkey check is asked about with the admin-read-account migration, in the shape of an id, and drops that alone when undone (#5119)', async () => {
    const path = await freshPath();
    await migratedThrough(path, migrationBefore('admin-read-account'));
    seedEveryTable(path);
    const earlier = snapshot(path);
    await withKysely(path, (db) => migrateUpOne(db));
    const database = openDatabase(path);
    try {
      expect(database.prepare('SELECT DISTINCT read_account FROM admin_session').all()).toEqual([
        { read_account: null },
      ]);
      const keep = (value: string) =>
        database.exec(`UPDATE admin_session SET read_account = ${value}`);
      for (const bad of [
        `''`,
        `'a/b'`,
        `'a b'`,
        `'a?x'`,
        `'${'a'.repeat(129)}'`,
        `'a' || char(0)`,
      ]) {
        expect(() => keep(bad), bad).toThrow(/CHECK constraint failed/);
      }
      for (const good of [`'Some_id-9'`, `'${'a'.repeat(128)}'`]) keep(good);
    } finally {
      database.close();
    }
    await withKysely(path, (db) => migrateDownOne(db));
    expect(snapshot(path)).toEqual(earlier);
  });

  it('admits a minute of the AI pacer and AI bots with 0062, and its down spends each open one’s worst case and keeps every other reservation (#4004)', async () => {
    const path = await freshPath();
    await withKysely(path, (db) => migrateToLatest(db));
    seedEveryTable(path);
    const database = openDatabase(path);
    try {
      // An open call of the AI bots, $0.003 reserved, beside the fixture's open write-up's $0.004.
      database.exec(
        `INSERT INTO hosted_ai_reservation (job_id, athlete_id, month, counter, reserved, created_at) VALUES ('${'e'.repeat(32)}', 'a', '2026-12', 'ride-minutes', 3000, 54)`,
      );
      database.exec(
        `UPDATE hosted_ai_month SET reserved = reserved + 3000 WHERE month = '2026-12'`,
      );
      expect(() =>
        database.exec(
          `INSERT INTO hosted_ai_reservation (job_id, athlete_id, month, counter, reserved, created_at) VALUES ('${'f'.repeat(32)}', 'a', '2026-12', 'minutes', 1, 55)`,
        ),
      ).toThrow(/CHECK/);
    } finally {
      database.close();
    }
    await withKysely(path, async (db) => {
      while ((await appliedMigrations(db)).at(-1) !== '0062-hosted-ride-minutes') {
        await migrateDownOne(db);
      }
      await migrateDownOne(db);
    });
    const undone = openDatabase(path);
    try {
      expect(undone.prepare('SELECT job_id, counter FROM hosted_ai_reservation').all()).toEqual([
        { job_id: 'd'.repeat(32), counter: 'free-write-ups' },
      ]);
      // The write-up's $0.004 still reserved; the bots' call's $0.003 spent, beside the $0.0012.
      expect(
        undone.prepare(`SELECT reserved, spent FROM hosted_ai_month WHERE month = '2026-12'`).all(),
      ).toEqual([{ reserved: 4000, spent: 4200 }]);
      expect(() =>
        undone.exec(
          `INSERT INTO hosted_ai_reservation VALUES ('${'e'.repeat(32)}', 'a', '2026-12', 'ride-minutes', 3000, 54)`,
        ),
      ).toThrow(/CHECK/);
    } finally {
      undone.close();
    }
  });

  it('ends every open room that names a built-in course when 0068 is undone, so a rolled-back instance reads no route by a digest that was its creator’s word (#4590)', async () => {
    const path = await freshPath();
    await withKysely(path, (db) => migrateToLatest(db));
    await withKysely(path, async (db) => {
      while ((await appliedMigrations(db)).at(-1) !== '0068-room-built-in-course') {
        await migrateDownOne(db);
      }
    });
    seedEveryTable(path);
    const database = openDatabase(path);
    try {
      for (const [id, code, closedAt, course] of [
        ['named', 'd', 'NULL', `'circuit:fixture'`],
        ['named-over', 'e', '40', `'preset:fixture'`],
        ['route', 'f', 'NULL', 'NULL'],
      ] as const) {
        database.exec(
          `INSERT INTO room (id, kind, visibility, route_sha256, physics_version) VALUES ('${id}', 'race', 'private', '${'b'.repeat(64)}', 1)`,
        );
        database.exec(
          `INSERT INTO private_room (room_id, code_sha256, route_loop, created_at, closed_at, built_in_course) VALUES ('${id}', '${code.repeat(64)}', 0, 30, ${closedAt}, ${course})`,
        );
      }
    } finally {
      database.close();
    }
    await withKysely(path, (db) => migrateDownOne(db));
    const read = openDatabase(path);
    try {
      expect(
        read
          .prepare(
            `SELECT room_id, closed_at FROM private_room WHERE room_id != 'room' ORDER BY room_id`,
          )
          .all(),
      ).toEqual([
        { room_id: 'named', closed_at: 30 },
        { room_id: 'named-over', closed_at: 40 },
        { room_id: 'route', closed_at: null },
      ]);
    } finally {
      read.close();
    }
  });

  it('refuses to undo 0039 while the leaderboard integrity log holds an entry, and changes nothing (#69)', async () => {
    const path = await freshPath();
    await withKysely(path, (db) => migrateToLatest(db));
    await withKysely(path, async (db) => {
      while ((await appliedMigrations(db)).at(-1) !== '0039-leaderboard-integrity') {
        await migrateDownOne(db);
      }
    });
    seedEveryTable(path);
    const before = snapshot(path);
    expect(before.rows.segment_integrity_log).toBe(1);
    await expect(withKysely(path, (db) => migrateDownOne(db))).rejects.toThrow(
      /integrity log holds entries/,
    );
    expect(snapshot(path)).toEqual(before);
    // And the log is append-only in the schema: no UPDATE, no DELETE.
    const database = openDatabase(path);
    try {
      expect(() => database.exec('UPDATE segment_integrity_log SET reason = 1')).toThrow(
        /append-only/,
      );
      expect(() => database.exec('DELETE FROM segment_integrity_log')).toThrow(/append-only/);
      // Erasure's updates (#69, the owner's rulings of 2026-11-06): an erased
      // athlete's id emptied from the actor and the subject, nothing else, and
      // only once no athlete holds it.
      const row = () =>
        database
          .prepare(
            'SELECT id, at, action, actor_athlete_id AS actor, subject_athlete_id AS subject, segment_id AS segment, effort_id AS effort, reason FROM segment_integrity_log',
          )
          .get() as Record<string, unknown>;
      const seeded = row();
      expect(seeded).toMatchObject({ actor: 'a', subject: 'a' });
      const refused = (set: string) => {
        expect(() => database.exec(`UPDATE segment_integrity_log SET ${set}`), set).toThrow(
          /append-only/,
        );
      };
      // Athlete `a` is seeded: while it exists, its id stays, as actor and as subject.
      refused('actor_athlete_id = NULL');
      refused('subject_athlete_id = NULL');
      // Erased (the seed's other rows still point at it, so without their keys checked).
      database.exec('PRAGMA foreign_keys = OFF');
      database.exec("DELETE FROM athlete WHERE id = 'a'");
      // Each other column, changed beside an allowed emptying, is refused —
      // one probe per condition the trigger holds.
      for (const emptied of ['actor_athlete_id = NULL', 'subject_athlete_id = NULL']) {
        refused(`${emptied}, id = id + 1`);
        refused(`${emptied}, at = at + 1`);
        refused(`${emptied}, action = 'excluded'`);
        refused(`${emptied}, segment_id = '${'b'.repeat(32)}'`);
        refused(`${emptied}, effort_id = NULL`);
        refused(`${emptied}, effort_id = 'effort-b'`);
        refused(`${emptied}, reason = 'other'`);
      }
      // An id is emptied, never replaced by another.
      refused("actor_athlete_id = 'b'");
      refused("subject_athlete_id = 'b'");
      refused("actor_athlete_id = NULL, subject_athlete_id = 'b'");
      refused("subject_athlete_id = NULL, actor_athlete_id = 'b'");
      expect(row()).toEqual(seeded);
      database.exec('UPDATE segment_integrity_log SET actor_athlete_id = NULL');
      database.exec('UPDATE segment_integrity_log SET subject_athlete_id = NULL');
      expect(row()).toEqual({ ...seeded, actor: null, subject: null });
    } finally {
      database.close();
    }
  });

  it('refuses to undo 0026 while a notice has been received, and changes nothing (#907)', async () => {
    const path = await freshPath();
    await withKysely(path, (db) => migrateToLatest(db));
    await withKysely(path, async (db) => {
      while ((await appliedMigrations(db)).at(-1) !== '0026-notices') {
        await migrateDownOne(db);
      }
    });
    seedEveryTable(path);
    const before = snapshot(path);
    expect(before.rows.notice).toBe(1);
    await expect(withKysely(path, (db) => migrateDownOne(db))).rejects.toThrow(
      /has received notices/,
    );
    expect(snapshot(path)).toEqual(before);
    await withKysely(path, async (db) => {
      expect((await appliedMigrations(db)).at(-1)).toBe('0026-notices');
    });
  });

  it('refuses to undo 0036 while a notice’s notifier details have been erased, and changes nothing (#1381)', async () => {
    const path = await freshPath();
    await withKysely(path, (db) => migrateToLatest(db));
    await withKysely(path, async (db) => {
      while ((await appliedMigrations(db)).at(-1) !== '0036-notice-erasure') {
        await migrateDownOne(db);
      }
    });
    seedEveryTable(path);
    const before = snapshot(path);
    expect(before.rows.notice_erasure).toBe(1);
    await expect(withKysely(path, (db) => migrateDownOne(db))).rejects.toThrow(
      /notifier details have been erased/,
    );
    expect(snapshot(path)).toEqual(before);
    await withKysely(path, async (db) => {
      expect((await appliedMigrations(db)).at(-1)).toBe('0036-notice-erasure');
    });
  });

  it('refuses to undo 0032 while a load-run account is held, and changes nothing (#1383)', async () => {
    const path = await freshPath();
    await withKysely(path, (db) => migrateToLatest(db));
    await withKysely(path, async (db) => {
      while ((await appliedMigrations(db)).at(-1) !== '0032-load-accounts') {
        await migrateDownOne(db);
      }
    });
    seedEveryTable(path);
    const database = openDatabase(path);
    try {
      database.exec(
        `INSERT INTO athlete (id, display_name, created_at, registration_state, load_run_at) VALUES ('load', 'Load 1', 32, 'active', 32)`,
      );
    } finally {
      database.close();
    }
    const before = snapshot(path);
    await expect(withKysely(path, (db) => migrateDownOne(db))).rejects.toThrow(
      /throwaway accounts are held/,
    );
    expect(snapshot(path)).toEqual(before);
    await withKysely(path, async (db) => {
      expect((await appliedMigrations(db)).at(-1)).toBe('0032-load-accounts');
    });
  });

  it('ends every way-out session when 0012 is undone, so a rolled-back instance gives a suspended rider no more (#898)', async () => {
    const path = await freshPath();
    await withKysely(path, (db) => migrateToLatest(db));
    await withKysely(path, async (db) => {
      while ((await appliedMigrations(db)).at(-1) !== '0012-session-scope') {
        await migrateDownOne(db);
      }
    });
    seedEveryTable(path);
    const database = openDatabase(path);
    try {
      database.exec(
        `INSERT INTO session (token_sha256, athlete_id, device_key, expires_at, revoked_at, scope) VALUES ('${'1'.repeat(64)}', 'a', 'key-a', 3, NULL, 'leave')`,
      );
    } finally {
      database.close();
    }
    await withKysely(path, (db) => migrateDownOne(db));
    const read = openDatabase(path);
    try {
      const rows = read
        .prepare('SELECT token_sha256, revoked_at FROM session ORDER BY token_sha256')
        .all() as { token_sha256: string; revoked_at: number | null }[];
      expect(rows).toEqual([
        { token_sha256: '0'.repeat(64), revoked_at: null },
        { token_sha256: '1'.repeat(64), revoked_at: 0 },
      ]);
    } finally {
      read.close();
    }
  });

  it('takes the account-change log, the marks and `requested_by_key` away with 0018, rows and all, and puts them back empty (#1193)', async () => {
    const path = await freshPath();
    await withKysely(path, (db) => migrateToLatest(db));
    await withKysely(path, async (db) => {
      while ((await appliedMigrations(db)).at(-1) !== '0018-account-changes') {
        await migrateDownOne(db);
      }
    });
    seedEveryTable(path);
    const columns = (): string[] => {
      const database = openDatabase(path);
      try {
        return (
          database
            .prepare(`SELECT name FROM pragma_table_info('recovery_email_confirmation')`)
            .all() as {
            name: string;
          }[]
        ).map((each) => each.name);
      } finally {
        database.close();
      }
    };
    const seeded = snapshot(path);
    expect(seeded.rows.account_change).toBe(1);
    expect(seeded.rows.account_change_mark).toBe(1);
    expect(columns()).toContain('requested_by_key');

    await withKysely(path, (db) => migrateDownOne(db));
    const undone = snapshot(path);
    expect(undone.rows).not.toHaveProperty('account_change');
    expect(undone.rows).not.toHaveProperty('account_change_mark');
    expect(columns()).not.toContain('requested_by_key');
    // Every other row stays, the confirmation the column was added to included.
    expect(undone.rows.recovery_email_confirmation).toBe(1);
    expect(undone.rows.device_key).toBe(seeded.rows.device_key);

    await withKysely(path, (db) => migrateUpOne(db));
    const redone = snapshot(path);
    expect([redone.rows.account_change, redone.rows.account_change_mark]).toEqual([0, 0]);
    expect(columns()).toContain('requested_by_key');
  });

  it('migrates three athletes’ single addresses to established with 0019, and back, and up again (#1194)', async () => {
    const path = await freshPath();
    await withKysely(path, (db) => migrateToLatest(db));
    await withKysely(path, async (db) => {
      while ((await appliedMigrations(db)).at(-1) !== '0018-account-changes') {
        await migrateDownOne(db);
      }
    });
    const rows = (query: string): unknown[] => {
      const database = openDatabase(path);
      try {
        return database.prepare(query).all();
      } finally {
        database.close();
      }
    };
    const exec = (statement: string): void => {
      const database = openDatabase(path);
      try {
        database.exec(statement);
      } finally {
        database.close();
      }
    };
    // Today's shape: one address each, a token mailed to it, one pending
    // confirmation each.
    for (const athlete of ['a', 'b', 'c']) {
      exec(`
        INSERT INTO athlete (id, display_name, created_at, registration_state) VALUES ('${athlete}', 'A', 1, 'active');
        INSERT INTO device_key (public_key, athlete_id, added_at, revoked_at) VALUES ('key-${athlete}', '${athlete}', 2, NULL);
        INSERT INTO recovery_email VALUES ('${athlete}', '${athlete}@example.org');
        INSERT INTO email_recovery_token VALUES ('${athlete.repeat(64)}', '${athlete}', 9, NULL);
        INSERT INTO recovery_email_confirmation (token_sha256, athlete_id, address, expires_at, used_at, requested_by_key)
          VALUES ('${athlete.toUpperCase().repeat(64)}', '${athlete}', 'new-${athlete}@example.org', 10, NULL, 'key-${athlete}');
      `);
    }
    const before = snapshot(path);
    const today = rows(`SELECT * FROM recovery_email ORDER BY athlete_id`);

    await withKysely(path, (db) => migrateUpOne(db));
    expect(rows(`SELECT * FROM recovery_email ORDER BY athlete_id`)).toEqual(
      ['a', 'b', 'c'].map((athlete) => ({
        athlete_id: athlete,
        address: `${athlete}@example.org`,
        confirmed_at: null,
        bound_by_key: null,
      })),
    );
    // Each token took its athlete's one address.
    expect(
      rows(`SELECT athlete_id, address FROM email_recovery_token ORDER BY athlete_id`),
    ).toEqual(
      ['a', 'b', 'c'].map((athlete) => ({
        athlete_id: athlete,
        address: `${athlete}@example.org`,
      })),
    );
    const migrated = snapshot(path);

    // The new shape holds what the old one cannot: a second address for `a`,
    // which is the row documented as lost on `down`.
    exec(`INSERT INTO recovery_email VALUES ('a', 'second-a@example.org', 50, 'key-a')`);
    await withKysely(path, (db) => migrateDownOne(db));
    const undone = snapshot(path);
    expect(undone.schema).toEqual(before.schema);
    expect(undone.rows).toEqual(before.rows);
    // The address bound before 0019 is the one kept, and every row is today's.
    expect(rows(`SELECT * FROM recovery_email ORDER BY athlete_id`)).toEqual(today);

    await withKysely(path, (db) => migrateUpOne(db));
    expect(snapshot(path)).toEqual(migrated);
  });

  it('takes both analysis tables away with 0020, rows and all, read from sqlite_schema, and puts them back empty (#1095)', async () => {
    const path = await freshPath();
    // Stop at 0020 (#2555): the per-migration walk already proves that the
    // downs of 0021 onward restore the schema, so going to the newest and back
    // down would reach this same schema at several times the cost.
    await withKysely(path, (db) =>
      migrateToLatest(
        db,
        Object.fromEntries(
          Object.entries(MIGRATIONS).filter(([name]) => name <= '0020-analysis-jobs'),
        ),
      ),
    );
    expect((await withKysely(path, (db) => appliedMigrations(db))).at(-1)).toBe(
      '0020-analysis-jobs',
    );
    seedEveryTable(path);
    const named = (): string[] => {
      const database = openDatabase(path);
      try {
        return (
          database
            .prepare(`SELECT name FROM sqlite_schema WHERE name LIKE 'analysis_%' ORDER BY name`)
            .all() as { name: string }[]
        ).map((each) => each.name);
      } finally {
        database.close();
      }
    };
    expect(named()).toEqual([
      'analysis_event',
      'analysis_job',
      'analysis_job_by_athlete',
      'analysis_job_by_status',
    ]);
    const seeded = snapshot(path);
    expect([seeded.rows.analysis_job, seeded.rows.analysis_event]).toEqual([1, 1]);

    await withKysely(path, (db) => migrateDownOne(db));
    expect(named()).toEqual([]);
    expect(snapshot(path).rows.athlete).toBe(seeded.rows.athlete);

    await withKysely(path, (db) => migrateUpOne(db));
    const redone = snapshot(path);
    expect(named()).toHaveLength(4);
    expect([redone.rows.analysis_job, redone.rows.analysis_event]).toEqual([0, 0]);
  });

  it('takes the operator’s analysis settings away with 0043, row and all — every field back to .env — and puts the table back empty (#2609)', async () => {
    const path = await freshPath();
    await withKysely(path, (db) => migrateToLatest(db));
    const settingsRead = () => withKysely(path, (db) => createSqlStore(db).getAnalysisSetting());
    await withKysely(path, (db) =>
      createSqlStore(db).putAnalysisSetting({
        localUrl: 'http://ollama:11434/v1',
        localModel: 'm',
        reasoningTokens: null,
        offerLocal: null,
        offerHosted: false,
        othersLocal: true,
        updatedAt: 40,
        updatedBy: 'app',
      }),
    );
    expect(await settingsRead()).toMatchObject({ localModel: 'm', othersLocal: true });
    await withKysely(path, async (db) => {
      while ((await appliedMigrations(db)).at(-1) !== '0043-analysis-setting') {
        await migrateDownOne(db);
      }
      await migrateDownOne(db);
    });
    expect(snapshot(path).rows.analysis_setting).toBeUndefined();
    await withKysely(path, (db) => migrateToLatest(db));
    expect(await settingsRead()).toBeUndefined();
  });

  it('rolls a step that fails part-way back to where it began, recording nothing, so a retry starts clean (#3942)', async () => {
    const path = await freshPath();
    const names = Object.keys(MIGRATIONS);
    const through = (count: number) =>
      Object.fromEntries(
        names.slice(0, count).map((name) => [name, MIGRATIONS[name] as InstanceMigration]),
      );
    await withKysely(path, (db) => migrateToLatest(db, through(names.length - 2)));
    seedEveryTable(path);
    const held = snapshot(path);
    let failing = true;
    // A table and a column, then a failure: 0057's shape, after its guard.
    const partWay: InstanceMigration = {
      up: async (db) => {
        await sql`create table part_way (id integer primary key) strict`.execute(db);
        await sql`alter table athlete add column part_way text`.execute(db);
        if (failing) throw new Error('Synthetic failure part-way through up.');
      },
      down: async (db) => {
        await sql`alter table athlete drop column part_way`.execute(db);
        await sql`drop table part_way`.execute(db);
        if (failing) throw new Error('Synthetic failure part-way through down.');
      },
    };
    const all = { ...MIGRATIONS, '9999-part-way': partWay };

    // The step held the last two real migrations too: none of the three is applied.
    await expect(withKysely(path, (db) => migrateToLatest(db, all))).rejects.toThrow(
      /part-way through up/,
    );
    expect(snapshot(path)).toEqual(held);
    expect(recorded(path)).toEqual(names.slice(0, -2));

    failing = false;
    await withKysely(path, (db) => migrateToLatest(db, all));
    const migrated = snapshot(path);
    expect(migrated.rows.part_way).toBe(0);
    expect(recorded(path)).toEqual([...names, '9999-part-way']);

    // And back down: a `down` that fails part-way leaves the table and the row that records it.
    failing = true;
    await expect(withKysely(path, (db) => migrateDownOne(db, all))).rejects.toThrow(
      /part-way through down/,
    );
    expect(snapshot(path)).toEqual(migrated);
    expect(recorded(path).at(-1)).toBe('9999-part-way');
  });

  it.each([
    {
      // 0056 renames instance_key, so a table pointing at it points at the
      // copy, and dropping the copy is its last step.
      name: '0056-hybrid-instance-key',
      pin: `CREATE TABLE pin (key_id TEXT REFERENCES instance_key (key_id)) STRICT;
        INSERT INTO pin VALUES ('0123456789abcdef')`,
    },
    {
      // 0057 adds billing_session.address, copies the usernames aside, and
      // then drops athlete_username, which a row pointing at it refuses.
      name: '0057-sign-in-follow-ups',
      pin: `CREATE TABLE pin (username TEXT REFERENCES athlete_username (username)) STRICT;
        INSERT INTO pin VALUES ('rider_a')`,
    },
  ])(
    'leaves $name, failing part-way through its table rebuild, as it found the database; with the cause gone it applies (#3942)',
    async ({ name, pin }) => {
      const path = await freshPath();
      const names = Object.keys(MIGRATIONS);
      const before = names[names.indexOf(name) - 1]!;
      await migratedThrough(path, before);
      seedEveryTable(path);
      const pinning = openDatabase(path);
      try {
        pinning.exec(pin);
      } finally {
        pinning.close();
      }
      const held = snapshot(path);
      await expect(withKysely(path, (db) => migrateUpOne(db))).rejects.toThrow(
        /FOREIGN KEY constraint failed/,
      );
      // No added column, no copy left behind, every row where it was.
      expect(snapshot(path)).toEqual(held);
      await withKysely(path, async (db) => {
        expect((await appliedMigrations(db)).at(-1)).toBe(before);
      });

      const unpinning = openDatabase(path);
      try {
        unpinning.exec('DROP TABLE pin');
      } finally {
        unpinning.close();
      }
      await withKysely(path, (db) => migrateUpOne(db));
      await withKysely(path, async (db) => {
        expect((await appliedMigrations(db)).at(-1)).toBe(name);
      });
    },
  );

  it('takes no write lock to find an up-to-date database has nothing to apply, so a store opens beside a writer (#3942)', async () => {
    const path = await freshPath();
    await withKysely(path, (db) => migrateToLatest(db));
    const writer = openDatabase(path);
    const db = openKysely(path, {
      busyTimeoutMilliseconds: 0,
      busyRetryDelaysMilliseconds: [],
    }) as unknown as Kysely<unknown>;
    try {
      writer.exec('BEGIN IMMEDIATE');
      expect(await migrateToLatest(db)).toBe(0);
      expect(await migrateUpOne(db)).toBe(0);
    } finally {
      writer.exec('ROLLBACK');
      writer.close();
      await db.destroy();
    }
  });

  it('refuses to migrate through a dialect whose steps are not transactional, and changes nothing (#3942)', async () => {
    const path = await freshPath();
    const database = openDatabase(path);
    const plain = new Kysely<unknown>({
      dialect: new SqliteDialect({ database: kyselyDatabase(database) }),
    });
    try {
      await expect(migrateToLatest(plain)).rejects.toThrow(/transactional/);
      await expect(migrateUpOne(plain)).rejects.toBeInstanceOf(MigrationError);
      await expect(migrateDownOne(plain)).rejects.toBeInstanceOf(MigrationError);
    } finally {
      await plain.destroy();
    }
    expect(snapshot(path).schema).toEqual([]);
  });

  it('refuses a migration with no down, rather than letting Kysely skip it', async () => {
    const path = await freshPath();
    const noDown = { up: MIGRATIONS['0001-athletes-keys-sessions']!.up } as InstanceMigration;
    await expect(
      withKysely(path, (db) => migrateToLatest(db, { '0001-no-down': noDown })),
    ).rejects.toBeInstanceOf(MigrationError);
  });

  it('reports what is applied and how many rows each table holds', async () => {
    const path = await freshPath();
    await withKysely(path, async (db) => {
      expect(await appliedMigrations(db)).toEqual([]);
      await migrateToLatest(db);
      expect(await appliedMigrations(db)).toEqual(Object.keys(MIGRATIONS));
    });
    seedEveryTable(path);
    await withKysely(path, async (db) => {
      expect(await tableRowCounts(db)).toEqual(snapshot(path).rows);
      expect(Object.keys(await tableRowCounts(db)).sort()).toEqual(
        Object.keys(FIXTURE_ROWS).sort(),
      );
    });
  });
});
