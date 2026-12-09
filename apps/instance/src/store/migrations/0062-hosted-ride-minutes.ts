// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Migration 0062 (#4004, ADR 0105's amendment of 2026-12-04, point 8, and the
 * owner's ruling of 2026-12-08 on #4004): **minutes of the AI pacer and AI
 * bots on the project's key**, counted beside 0060's write-ups and re-plans.
 *
 * - **`hosted_ai_rider_month.ride_minutes`** — how many minutes of the month
 *   held at least one admitted AI pacer or AI bot call of the rider's. `0`
 *   for every row 0060 wrote.
 * - **`hosted_ai_rider_month.ride_last_minute`** — the last such minute, in
 *   whole minutes since the Unix epoch, so a second call in the same minute
 *   is not counted again. `NULL` for none.
 * - **`hosted_ai_reservation.counter`** admits `ride-minutes`. SQLite cannot
 *   change a `CHECK`, so the table is made again with the wider one, every
 *   row copied, and its index made again.
 *
 * Numbered 0062: 0061 is claimed by an open pull request (#3999).
 *
 * `down` first settles every open `ride-minutes` reservation at its whole
 * worst case, as a restart does (`sql-store.ts` §`settleOpenHostedAi`), so
 * the month keeps what those calls may have spent; then it makes the table
 * again with 0060's `CHECK` and drops both columns, and with them the
 * month's count of minutes.
 */

import { sql, type Kysely } from 'kysely';

const MONTH = sql`length(month) = 7 and month glob '[0-9][0-9][0-9][0-9]-[0-9][0-9]'`;

/** `hosted_ai_reservation` made again as `name`, its counter one of `counters`. */
async function reservationTable(
  db: Kysely<unknown>,
  name: string,
  counters: readonly string[],
): Promise<void> {
  await db.schema
    .createTable(name)
    .addColumn('job_id', 'text', (column) => column.primaryKey())
    .addColumn('athlete_id', 'text', (column) => column.notNull().references('athlete.id'))
    .addColumn('month', 'text', (column) => column.notNull().check(MONTH))
    .addColumn('counter', 'text', (column) =>
      column.notNull().check(sql`counter in (${sql.join(counters.map((c) => sql.lit(c)))})`),
    )
    .addColumn('reserved', 'integer', (column) => column.notNull().check(sql`reserved >= 0`))
    .addColumn('created_at', 'integer', (column) => column.notNull())
    .modifyEnd(sql`strict`)
    .execute();
}

/** Make `hosted_ai_reservation` again with `counters`, every row it holds copied. */
async function remake(db: Kysely<unknown>, counters: readonly string[]): Promise<void> {
  await reservationTable(db, 'hosted_ai_reservation_next', counters);
  await sql`insert into hosted_ai_reservation_next
    (job_id, athlete_id, month, counter, reserved, created_at)
    select job_id, athlete_id, month, counter, reserved, created_at
    from hosted_ai_reservation`.execute(db);
  await db.schema.dropTable('hosted_ai_reservation').execute();
  await db.schema
    .alterTable('hosted_ai_reservation_next')
    .renameTo('hosted_ai_reservation')
    .execute();
  await db.schema
    .createIndex('hosted_ai_reservation_athlete')
    .on('hosted_ai_reservation')
    .column('athlete_id')
    .execute();
}

const BEFORE = ['free-write-ups', 'write-ups', 're-plans'] as const;

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable('hosted_ai_rider_month')
    .addColumn('ride_minutes', 'integer', (column) =>
      column
        .notNull()
        .defaultTo(0)
        .check(sql`ride_minutes >= 0`),
    )
    .execute();
  await db.schema
    .alterTable('hosted_ai_rider_month')
    .addColumn('ride_last_minute', 'integer', (column) => column.check(sql`ride_last_minute >= 0`))
    .execute();
  await remake(db, [...BEFORE, 'ride-minutes']);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  // Each open ride-minutes reservation spends its whole worst case, as at a restart.
  await sql`update hosted_ai_month set
      reserved = max(0, reserved - coalesce((select sum(r.reserved) from hosted_ai_reservation r
        where r.month = hosted_ai_month.month and r.counter = 'ride-minutes'), 0)),
      spent = spent + coalesce((select sum(r.reserved) from hosted_ai_reservation r
        where r.month = hosted_ai_month.month and r.counter = 'ride-minutes'), 0)`.execute(db);
  await sql`delete from hosted_ai_reservation where counter = 'ride-minutes'`.execute(db);
  await remake(db, BEFORE);
  await db.schema.alterTable('hosted_ai_rider_month').dropColumn('ride_last_minute').execute();
  await db.schema.alterTable('hosted_ai_rider_month').dropColumn('ride_minutes').execute();
}
