// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Migration 0052 (#3734): **the mailer's daily send budget**, counted where a
 * restart cannot lose it.
 *
 * - **`mail_send_budget`** — one row a UTC day (`2026-12-05`): how many sends
 *   the SMTP mailer (`mail/smtp-mailer.ts`) has taken from that day's budget.
 *   A send takes its place before it connects, in one statement that adds one
 *   only while the count is under the budget (`sql-store.ts`
 *   §`reserveMailSend`), and the same transaction deletes every earlier day,
 *   so the table holds today alone. A `CHECK` holds the day to its shape and
 *   the count to zero or more.
 *
 * Nothing about a rider is in it: no address, no athlete, no token. `down`
 * drops it; the instance then counts from zero, which only matters to an
 * instance with a mailer configured.
 */

import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('mail_send_budget')
    .addColumn('day', 'text', (column) =>
      column
        .primaryKey()
        .check(sql`length(day) = 10 and day glob '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'`),
    )
    .addColumn('sent', 'integer', (column) => column.notNull().check(sql`sent >= 0`))
    .modifyEnd(sql`strict`)
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('mail_send_budget').execute();
}
