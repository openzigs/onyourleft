// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Migration 0053 (#3743, the Fable review of #3773): **a notice of recovery
 * the day's mail budget refused**, kept until it can be sent.
 *
 * - **`owed_recovery_notice`** — one row an athlete and an address: the
 *   address that was ESTABLISHED when the account was recovered or its codes
 *   replaced, what happened (`changes`, the `RecoveryChange`s joined by
 *   commas) and when (`at`, Unix seconds, the first change still owed). The
 *   identity writes it only when the mailer threw `MailBudgetSpent`, and
 *   deletes it once the notice has gone (`auth/identity.ts`
 *   §`sendOwedNotices`). A second change before then joins the first row.
 *
 * It names an athlete through `athlete_id`, so erasing the athlete erases
 * what they were owed (`sql-store.ts` §`eraseAthlete`). `down` drops it, and
 * any notice still owed with it.
 */

import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('owed_recovery_notice')
    .addColumn('athlete_id', 'text', (column) => column.notNull().references('athlete.id'))
    .addColumn('address', 'text', (column) => column.notNull())
    .addColumn('changes', 'text', (column) =>
      column.notNull().check(sql`length(changes) > 0 and length(changes) <= 200`),
    )
    .addColumn('at', 'integer', (column) => column.notNull())
    .addPrimaryKeyConstraint('owed_recovery_notice_pk', ['athlete_id', 'address'])
    .modifyEnd(sql`strict`)
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('owed_recovery_notice').execute();
}
