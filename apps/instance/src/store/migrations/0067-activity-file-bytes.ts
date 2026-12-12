// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Migration 0067 (#4318, ADR 0105 D-3.3): **the size of each synced ride's
 * original file**, so a rider's storage can be counted against the operator's
 * limit (`OYL_INSTANCE_STORAGE_PER_RIDER_MB`, `rider-limits.ts`) without
 * reading every file on every upload.
 *
 * - **`activity_record.file_bytes`** — the byte length of the file the record
 *   vouches for, written by the same transaction as the record. `NULL` on a
 *   row ingested before this migration: SQL cannot read the blob store, so
 *   those are measured from their files the first time an instance with a
 *   limit counts that rider (`sync.ts` §`measured`), and written back.
 *
 * Numbered 0067, after 0066 (#4309, an open pull request at the time of
 * writing): the migrator refuses a migration named before one it has run, so
 * 0066 must reach `main` first, or this is renumbered.
 *
 * `down` drops the column: nothing else reads it, and a rider's storage is
 * then not counted, as before.
 */

import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable('activity_record')
    .addColumn('file_bytes', 'integer', (column) =>
      column.check(sql`file_bytes is null or file_bytes >= 0`),
    )
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('activity_record').dropColumn('file_bytes').execute();
}
