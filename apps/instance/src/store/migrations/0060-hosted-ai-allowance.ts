// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Migration 0060 (#3513, ADR 0105 D-6.4): **the hosted instance's AI
 * allowance** — what jobs on the project's key have spent this month, what is
 * reserved for jobs still running, and how much of each rider's quota they
 * have used. Every amount is in micro-dollars (a millionth of a dollar), a
 * whole number, so no sum is a float.
 *
 * - **`hosted_ai_month`** — one row a UTC month (`2026-12`): `reserved`, the
 *   worst cases of the jobs admitted and not yet settled, and `spent`, what
 *   settled jobs came to at the configured price. No rider is in it, so an
 *   erased account takes nothing of the month's spend with it.
 * - **`hosted_ai_reservation`** — one row a job admitted and not yet settled,
 *   keyed by the job's own id: the athlete, the month and the counter it was
 *   counted in, and the worst case it reserved. Settling deletes it.
 * - **`hosted_ai_rider_month`** — one row an athlete and a month: the
 *   write-ups and re-plans on the project's key counted against their monthly
 *   quotas.
 * - **`hosted_ai_free_write_ups`** — one row an athlete: how many of a new
 *   account's free write-ups (ADR 0106 D-2) they have used. No month: they
 *   are given once.
 *
 * The three rider tables REFERENCE `athlete`, so `eraseAthlete` — which
 * derives its tables from those foreign keys — takes them with the athlete.
 * `CHECK`s hold every count and amount to zero or more and each month to its
 * shape.
 *
 * `down` drops all four: the instance then counts this month from zero, as
 * if nothing had been spent, so the provider's prepaid balance is the only
 * cap until the month ends.
 */

import { sql, type Kysely } from 'kysely';

const MONTH = sql`length(month) = 7 and month glob '[0-9][0-9][0-9][0-9]-[0-9][0-9]'`;

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('hosted_ai_month')
    .addColumn('month', 'text', (column) => column.primaryKey().check(MONTH))
    .addColumn('reserved', 'integer', (column) => column.notNull().check(sql`reserved >= 0`))
    .addColumn('spent', 'integer', (column) => column.notNull().check(sql`spent >= 0`))
    .modifyEnd(sql`strict`)
    .execute();
  await db.schema
    .createTable('hosted_ai_reservation')
    .addColumn('job_id', 'text', (column) => column.primaryKey())
    .addColumn('athlete_id', 'text', (column) => column.notNull().references('athlete.id'))
    .addColumn('month', 'text', (column) => column.notNull().check(MONTH))
    .addColumn('counter', 'text', (column) =>
      column.notNull().check(sql`counter in ('free-write-ups', 'write-ups', 're-plans')`),
    )
    .addColumn('reserved', 'integer', (column) => column.notNull().check(sql`reserved >= 0`))
    .addColumn('created_at', 'integer', (column) => column.notNull())
    .modifyEnd(sql`strict`)
    .execute();
  await db.schema
    .createIndex('hosted_ai_reservation_athlete')
    .on('hosted_ai_reservation')
    .column('athlete_id')
    .execute();
  await db.schema
    .createTable('hosted_ai_rider_month')
    .addColumn('athlete_id', 'text', (column) => column.notNull().references('athlete.id'))
    .addColumn('month', 'text', (column) => column.notNull().check(MONTH))
    .addColumn('write_ups', 'integer', (column) => column.notNull().check(sql`write_ups >= 0`))
    .addColumn('re_plans', 'integer', (column) => column.notNull().check(sql`re_plans >= 0`))
    .addPrimaryKeyConstraint('hosted_ai_rider_month_pk', ['athlete_id', 'month'])
    .modifyEnd(sql`strict`)
    .execute();
  await db.schema
    .createTable('hosted_ai_free_write_ups')
    .addColumn('athlete_id', 'text', (column) => column.primaryKey().references('athlete.id'))
    .addColumn('used', 'integer', (column) => column.notNull().check(sql`used >= 0`))
    .modifyEnd(sql`strict`)
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('hosted_ai_free_write_ups').execute();
  await db.schema.dropTable('hosted_ai_rider_month').execute();
  await db.schema.dropTable('hosted_ai_reservation').execute();
  await db.schema.dropTable('hosted_ai_month').execute();
}
