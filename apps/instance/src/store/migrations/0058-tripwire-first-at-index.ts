// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Migration 0058 (#3950, the Fable 5.2 review of #3947): **the tripwire's
 * record, indexed by when each key was first recorded**.
 *
 * - **`sealed_hybrid_device_first_at`**: `sealed_hybrid_device (first_at)`.
 *   The prune (`sql-store.ts` §`recordHybridDevice`) deletes the rows first
 *   recorded before a cut-off whose key no athlete holds live. Without this
 *   index it scanned the whole table on the instance's one synchronous
 *   `node:sqlite` thread, and throwaway keys signing sessionless `v: 2`
 *   requests can each add a row. With it the prune reads only the rows past
 *   the cut-off.
 *
 * One statement, run inside the migrator's transaction once #3942's fix
 * (#3952) has merged, and in Kysely's own statements until then. `down`
 * drops the index and nothing else: no row changes either way.
 */

import type { Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createIndex('sealed_hybrid_device_first_at')
    .on('sealed_hybrid_device')
    .column('first_at')
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropIndex('sealed_hybrid_device_first_at').execute();
}
