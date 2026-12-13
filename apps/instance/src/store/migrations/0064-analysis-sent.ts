// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Migration 0064 (#1741, ADR 0046 D-10 and D-12): **what each hosted analysis
 * sent**, one row per request that left the instance for a hosted service.
 *
 * - **`analysis_sent`** — the job, its athlete, a number per job from 1, the
 *   request as it was handed to the service AFTER masking (`analysis/hosted.ts`
 *   §`maskedConnection`), as JSON, and when (Unix milliseconds). The side
 *   camera's figures are left out of the row and a marker says they were sent
 *   (ADR 0046 Q2: the stored log *"records only that one was sent"*).
 * - Keyed to its job by `(job_id, athlete_id)`, as `analysis_event` is, so a
 *   row cannot name another athlete's job, and erasure finds it from the
 *   schema (`sql-store.ts` §`athleteTablesInErasureOrder`).
 *
 * Numbered 0064: 0063 is claimed by an open pull request (#4099).
 *
 * `down` drops the table, and with it every record of what was sent.
 */

import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('analysis_sent')
    .addColumn('job_id', 'text', (column) => column.notNull())
    .addColumn('athlete_id', 'text', (column) => column.notNull().references('athlete.id'))
    .addColumn('seq', 'integer', (column) => column.notNull().check(sql`seq >= 1`))
    .addColumn('body', 'text', (column) => column.notNull())
    .addColumn('at', 'integer', (column) => column.notNull())
    .addPrimaryKeyConstraint('analysis_sent_key', ['job_id', 'seq'])
    .addForeignKeyConstraint(
      'analysis_sent_of_its_athletes_job',
      ['job_id', 'athlete_id'],
      'analysis_job',
      ['id', 'athlete_id'],
    )
    .modifyEnd(sql`strict`)
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('analysis_sent').execute();
}
