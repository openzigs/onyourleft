// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Migration 0075 (#5119, ADR 0132 D-7): **the account-change log takes what
 * the instance's operator did**, on one rider's page: `key_revoked_by_operator`
 * and, for a recovery address that went with the key,
 * `address_cleared_by_operator`.
 *
 * No device of the rider's authorised either, so `actor_key` may be null: a
 * check holds it null for exactly these two, and the owner's own key is in no
 * rider's log. The second names no address: the rider is told that one went,
 * and an address is no longer kept here than it was.
 *
 * SQLite widens a `CHECK` only by rebuilding its table, so `account_change` is
 * rebuilt as 0063 did it: every row copied with its id, the index made again,
 * and the `sqlite_sequence` value put back.
 *
 * `down` is refused, changing nothing, while the log holds such an entry: the
 * log is append-only history, and 0063's `CHECK` would not take it.
 */

import { sql, type Kysely } from 'kysely';

import { KEY_ADDED_VIA } from './0018-account-changes.ts';
import { ACCOUNT_CHANGE_KINDS_0063 } from './0063-account-change-username.ts';

/** What the operator does to a rider's account that the rider's own list says. */
const BY_THE_OPERATOR = ['key_revoked_by_operator', 'address_cleared_by_operator'] as const;

const quoted = (values: readonly string[]): string => values.map((each) => `'${each}'`).join(', ');

/** `account_change` as 0063 left it, or with the operator's two kinds. */
async function createAccountChange(db: Kysely<unknown>, withOperator: boolean): Promise<void> {
  const kinds = [...ACCOUNT_CHANGE_KINDS_0063, ...(withOperator ? BY_THE_OPERATOR : [])];
  let table = db.schema
    .createTable('account_change')
    .addColumn('id', 'integer', (column) => column.primaryKey().autoIncrement())
    .addColumn('athlete_id', 'text', (column) => column.notNull().references('athlete.id'))
    .addColumn('at', 'integer', (column) => column.notNull())
    .addColumn('kind', 'text', (column) =>
      column.notNull().check(sql.raw(`kind IN (${quoted(kinds)})`)),
    )
    .addColumn('actor_key', 'text', (column) => (withOperator ? column : column.notNull()))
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
    );
  if (withOperator) {
    table = table
      .addCheckConstraint(
        'account_change_by_a_key_or_the_operator',
        sql.raw(`(actor_key IS NULL) = (kind IN (${quoted(BY_THE_OPERATOR)}))`),
      )
      .addCheckConstraint(
        'account_change_by_the_operator_names_no_address',
        sql`actor_key IS NOT NULL OR address IS NULL`,
      );
  }
  await table.modifyEnd(sql`strict`).execute();
  await db.schema
    .createIndex('account_change_by_athlete')
    .on('account_change')
    .columns(['athlete_id', 'id'])
    .execute();
}

/** The log rebuilt: every row, id and the sequence kept. */
async function rebuildAccountChange(db: Kysely<unknown>, withOperator: boolean): Promise<void> {
  const sequence = await sql<{ seq: number }>`select seq from sqlite_sequence
    where name = 'account_change'`.execute(db);
  await sql`create table account_change_0075_copy as select * from account_change`.execute(db);
  // Drops its index with it.
  await sql`drop table account_change`.execute(db);
  await createAccountChange(db, withOperator);
  await sql`insert into account_change (id, athlete_id, at, kind, actor_key, subject_key, via, address)
    select id, athlete_id, at, kind, actor_key, subject_key, via, address
    from account_change_0075_copy order by id`.execute(db);
  await sql`drop table account_change_0075_copy`.execute(db);
  const seq = sequence.rows[0]?.seq;
  if (seq !== undefined) {
    // The copy set it to the highest id kept; an erased athlete's entries may have been higher.
    await sql`update sqlite_sequence set seq = max(seq, ${seq})
      where name = 'account_change'`.execute(db);
  }
}

/** What `down` throws while the log holds a change the operator made. */
export class OperatorChangesLoggedError extends Error {
  override readonly name = 'OperatorChangesLoggedError';
}

export async function up(db: Kysely<unknown>): Promise<void> {
  await rebuildAccountChange(db, true);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  const held = await sql<{ n: number }>`select count(*) as n from account_change
    where actor_key is null`.execute(db);
  if (Number(held.rows[0]?.n ?? 0) > 0) {
    throw new OperatorChangesLoggedError(
      'This migration cannot be undone: the account-change log holds a change the operator made, which the version before it cannot hold, and the log is append-only history, so the entry cannot be dropped. Nothing was changed. To go back, restore a backup from before it.',
    );
  }
  await rebuildAccountChange(db, false);
}
