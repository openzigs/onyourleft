// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Migration 0063 (#3931): **the account-change log takes `username_set`.**
 *
 * A username is a sign-in name (ADR 0105 D-2.2), so changing one is an
 * account-security change: `setUsername` logs it, with the device key that
 * made it, in the transaction that makes it (`sql-store.ts` §`setUsername`).
 * The name itself is in no column: the log is exported, and the name is in
 * the export already.
 *
 * SQLite widens a `CHECK` only by rebuilding its table, so `account_change`
 * is rebuilt as 0018 made it with the one kind added, every row copied with
 * its id, its index made again, and its `sqlite_sequence` value put back, so
 * an id an erased athlete's entry once had is not handed out again. Nothing
 * refers to this table by a foreign key, so dropping it cuts no reference.
 *
 * `down` is refused, changing nothing, while the log holds a `username_set`
 * entry: the log is append-only history, so the entry cannot be dropped, and
 * copying it would fail 0018's `CHECK`. With none, it rebuilds the table as
 * 0018 made it, rows, ids and sequence kept.
 */

import { sql, type Kysely } from 'kysely';

import { ACCOUNT_CHANGE_KINDS, KEY_ADDED_VIA } from './0018-account-changes.ts';

/** The kinds after this migration: 0018's six and `username_set`. */
export const ACCOUNT_CHANGE_KINDS_0063 = [...ACCOUNT_CHANGE_KINDS, 'username_set'] as const;

const quoted = (values: readonly string[]): string => values.map((each) => `'${each}'`).join(', ');

/** `account_change` as 0018 made it, its `kind` held to `kinds`. */
async function createAccountChange(db: Kysely<unknown>, kinds: readonly string[]): Promise<void> {
  await db.schema
    .createTable('account_change')
    .addColumn('id', 'integer', (column) => column.primaryKey().autoIncrement())
    .addColumn('athlete_id', 'text', (column) => column.notNull().references('athlete.id'))
    .addColumn('at', 'integer', (column) => column.notNull())
    .addColumn('kind', 'text', (column) =>
      column.notNull().check(sql.raw(`kind IN (${quoted(kinds)})`)),
    )
    .addColumn('actor_key', 'text', (column) => column.notNull())
    .addColumn('subject_key', 'text')
    .addColumn('via', 'text', (column) =>
      column.check(sql.raw(`via IS NULL OR via IN (${quoted(KEY_ADDED_VIA)})`)),
    )
    .addColumn('address', 'text')
    .addForeignKeyConstraint(
      'account_change_by_its_athletes_key',
      ['actor_key', 'athlete_id'],
      'device_key',
      ['public_key', 'athlete_id'],
    )
    .addForeignKeyConstraint(
      'account_change_about_its_athletes_key',
      ['subject_key', 'athlete_id'],
      'device_key',
      ['public_key', 'athlete_id'],
    )
    .modifyEnd(sql`strict`)
    .execute();
  await db.schema
    .createIndex('account_change_by_athlete')
    .on('account_change')
    .columns(['athlete_id', 'id'])
    .execute();
}

/** The log rebuilt with `kind` held to `kinds`: every row, id and the sequence kept. */
async function rebuildAccountChange(db: Kysely<unknown>, kinds: readonly string[]): Promise<void> {
  const sequence = await sql<{ seq: number }>`select seq from sqlite_sequence
    where name = 'account_change'`.execute(db);
  await sql`create table account_change_0063_copy as select * from account_change`.execute(db);
  // Drops its index with it.
  await sql`drop table account_change`.execute(db);
  await createAccountChange(db, kinds);
  await sql`insert into account_change (id, athlete_id, at, kind, actor_key, subject_key, via, address)
    select id, athlete_id, at, kind, actor_key, subject_key, via, address
    from account_change_0063_copy order by id`.execute(db);
  await sql`drop table account_change_0063_copy`.execute(db);
  const seq = sequence.rows[0]?.seq;
  if (seq !== undefined) {
    // The copy set it to the highest id kept; an erased athlete's entries may have been higher.
    await sql`update sqlite_sequence set seq = max(seq, ${seq})
      where name = 'account_change'`.execute(db);
  }
}

/** What `down` throws while the log holds a `username_set` entry. */
export class UsernameChangesLoggedError extends Error {
  override readonly name = 'UsernameChangesLoggedError';
}

export async function up(db: Kysely<unknown>): Promise<void> {
  await rebuildAccountChange(db, ACCOUNT_CHANGE_KINDS_0063);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  const held = await sql<{ n: number }>`select count(*) as n from account_change
    where kind = 'username_set'`.execute(db);
  if (Number(held.rows[0]?.n ?? 0) > 0) {
    throw new UsernameChangesLoggedError(
      'Migration 0063 cannot be undone: the account-change log holds a username change, which the version before it cannot hold, and the log is append-only history, so the entry cannot be dropped. Nothing was changed.',
    );
  }
  await rebuildAccountChange(db, ACCOUNT_CHANGE_KINDS);
}
