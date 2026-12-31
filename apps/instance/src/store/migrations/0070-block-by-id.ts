// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Migration 0070: **`block.by_id`** — whether the blocker gave the blocked
 * athlete's id themselves (`POST /v1/blocks/{athleteId}`), 1, or blocked from
 * a row of a race's result (`POST /v1/rooms/{roomId}/blocks`), 0.
 *
 * `GET /v1/blocks` and the account export's `blockedAthleteId` carry the id
 * of a block at 1 alone; every block, at either, is listed, exported and
 * undone by its handle (0035) and the name shown. `shown_name` cannot answer
 * this: erasing the blocked athlete sets it to `NULL`.
 *
 * **Every block held before this migration is at 0.** Nothing recorded what
 * it was made from: a row with no name may be a block by id, one made by row
 * before 0035, or one of an erased athlete, and telling them apart by who
 * still exists would answer what a block never answers. No block is lost or
 * weakened: each still holds, is listed by its handle, and is undone by the
 * handle or by the id; giving the id again puts the row at 1.
 *
 * `down` drops the column and keeps every block.
 */

import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable('block')
    .addColumn('by_id', 'integer', (column) =>
      column
        .notNull()
        .defaultTo(0)
        .check(sql`by_id in (0, 1)`),
    )
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('block').dropColumn('by_id').execute();
}
