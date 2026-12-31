// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * `athlete.joined_by` (#5119, ADR 0130 D-7): how an account joined, in one
 * word, and never which invitation it used.
 *
 * Written as the account is made, and only while the admin pages about riders
 * are switched on (`OYL_INSTANCE_ADMIN_RIDER_PAGES`). `NULL` is "not kept":
 * for every account made before, with them off, by a moderator's own key, or
 * by a load run.
 *
 * `down` drops the word with its column.
 */

import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable('athlete')
    .addColumn('joined_by', 'text', (column) =>
      column.check(sql`joined_by is null or joined_by in ('invitation', 'approval', 'open')`),
    )
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('athlete').dropColumn('joined_by').execute();
}
