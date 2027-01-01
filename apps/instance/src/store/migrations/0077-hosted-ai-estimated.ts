// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Migration 0077 (#5167): **`hosted_ai_month.estimated`** — how much of the
 * month's `spent` is an estimate, in micro-dollars: jobs and calls on the
 * project's key that were sent and whose cost the model service did not say.
 * It is part of `spent` and never added to it. No rider is in it.
 *
 * It is 0 for a month that began before this: what of that month's spend was
 * a worst case was not recorded.
 *
 * `down` drops the column and leaves `spent` as it is, so the ceiling holds
 * what it held.
 */

import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable('hosted_ai_month')
    .addColumn('estimated', 'integer', (column) =>
      column
        .notNull()
        .defaultTo(0)
        .check(sql`estimated >= 0`),
    )
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('hosted_ai_month').dropColumn('estimated').execute();
}
