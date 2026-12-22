// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Migration 0066 (#3982): **a consent the rider gave before they agreed
 * again.**
 *
 * `athlete.health_data_consented_at` and `health_data_consent_version` (0055,
 * 0059) hold the rider's consent to health data as it stands. When a later
 * wording adds a purpose, a category or a processor, the rider is asked to
 * agree again (`POST /v1/auth/health-data-consent`), and the athlete's columns
 * then hold that newer consent. What they held is the evidence of what the
 * rider agreed to until then, so it moves here, in the same transaction:
 *
 * - **`earlier_health_data_consent`** — one row for each consent a later one
 *   superseded: the version (`NULL` for one given before 0059 recorded
 *   versions), when it was given, and when it was superseded.
 *
 * Its `athlete_id` is a foreign key to `athlete`, so erasing the athlete
 * erases it (`eraseAthlete` derives its tables from the foreign keys), and
 * the account export carries it. `down` drops the table: ⚠️ **a rollback
 * below 0066 destroys consent evidence**, as one below 0055 or 0059 does
 * (`docs/operating-an-instance.md`).
 */

import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('earlier_health_data_consent')
    .addColumn('id', 'integer', (column) => column.primaryKey())
    .addColumn('athlete_id', 'text', (column) => column.notNull().references('athlete.id'))
    .addColumn('version', 'text')
    .addColumn('consented_at', 'integer', (column) => column.notNull())
    .addColumn('superseded_at', 'integer', (column) => column.notNull())
    .modifyEnd(sql`strict`)
    .execute();
  await db.schema
    .createIndex('earlier_health_data_consent_by_athlete')
    .on('earlier_health_data_consent')
    .columns(['athlete_id', 'id'])
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  // Drops its index with it.
  await db.schema.dropTable('earlier_health_data_consent').execute();
}
