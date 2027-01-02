// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Migration 0079 (#5122, ADR 0130 D-3, D-4): **`sign_in`**, one row for each
 * time the instance opened a session for a device that proved its key, or
 * refused to; and **`sign_in_count`**, one number an hour for each fixed
 * reason, for what gets no row.
 *
 * - ⚠️ **No internet address**, whole, shortened or hashed, and no column one
 *   fits in: every text here but the two ids is a word from a closed list, or
 *   a country's two letters. What the record does not hold is as much its
 *   content as what it does (`sign-ins.ts`).
 * - `athlete_id` is a foreign key, so erasing the account erases its rows, and
 *   the key beside it can only be one of that account's own.
 * - `sign_in_count` names no account, key, country or address: a failure that
 *   proves no key belongs to nobody.
 *
 * And **`device_key.only_way_out`**: 1 while the way out of a suspended account
 * is all the key has signed in to. `last_used_at` has moved by then, and without
 * this the first full session of a new device would not be said to be one.
 *
 * Both tables are cleared after 90 days (`sign-ins.ts` §`clearSignIns`), so `down`
 * drops them: neither is a log that has to be kept.
 */

import { sql, type Kysely } from 'kysely';

const KINDS = [
  'new_account',
  'new_device',
  'recovery_code',
  'mailed_code',
  'known_device',
  'renewed',
  'way_out',
  'refused',
] as const;
const REFUSALS = ['key_revoked', 'suspended', 'registration_refused'] as const;
const DEVICE_KINDS = ['android_app', 'ios_app', 'browser', 'unknown'] as const;
const COUNTED = [
  'bad_signature',
  'challenge',
  'registration_closed',
  'unknown_key',
  'past_limit',
] as const;

const oneOf = (column: string, words: readonly string[]) =>
  sql.raw(`${column} in (${words.map((word) => `'${word}'`).join(', ')})`);

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable('device_key')
    .addColumn('only_way_out', 'integer', (column) =>
      column
        .notNull()
        .defaultTo(0)
        .check(sql`only_way_out in (0, 1)`),
    )
    .execute();
  await db.schema
    .createTable('sign_in')
    .addColumn('id', 'integer', (column) => column.primaryKey().autoIncrement())
    .addColumn('athlete_id', 'text', (column) => column.notNull().references('athlete.id'))
    .addColumn('at', 'integer', (column) => column.notNull())
    .addColumn('kind', 'text', (column) => column.notNull().check(oneOf('kind', KINDS)))
    .addColumn('why', 'text', (column) => column.check(oneOf('why', REFUSALS)))
    .addColumn('device_key', 'text', (column) => column.notNull())
    .addColumn('device_kind', 'text', (column) =>
      column.notNull().check(oneOf('device_kind', DEVICE_KINDS)),
    )
    .addColumn('country', 'text', (column) =>
      column
        .notNull()
        // `glob` stops at a NUL, and `instr` does not.
        .check(
          sql`country = 'unknown' or (country glob '[A-Z][A-Z]' and instr(country, char(0)) = 0)`,
        ),
    )
    .addForeignKeyConstraint(
      'sign_in_by_its_athletes_key',
      ['device_key', 'athlete_id'],
      'device_key',
      ['public_key', 'athlete_id'],
    )
    .addCheckConstraint('sign_in_refused_says_why', sql`(kind = 'refused') = (why is not null)`)
    .modifyEnd(sql`strict`)
    .execute();
  await db.schema
    .createIndex('sign_in_by_athlete')
    .on('sign_in')
    .columns(['athlete_id', 'at'])
    .execute();
  await db.schema.createIndex('sign_in_by_time').on('sign_in').columns(['at']).execute();
  await db.schema
    .createTable('sign_in_count')
    // The hour's first second.
    .addColumn('hour', 'integer', (column) => column.notNull().check(sql`hour % 3600 = 0`))
    .addColumn('reason', 'text', (column) => column.notNull().check(oneOf('reason', COUNTED)))
    .addColumn('count', 'integer', (column) => column.notNull().check(sql`count > 0`))
    .addPrimaryKeyConstraint('sign_in_count_by_hour', ['hour', 'reason'])
    .modifyEnd(sql`strict`)
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('sign_in_count').execute();
  await db.schema.dropTable('sign_in').execute();
  await db.schema.alterTable('device_key').dropColumn('only_way_out').execute();
}
