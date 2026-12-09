// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Migration 0055 (#3509, ADR 0105 D-2.2, D-2.3, D-4.5): **a username, the
 * health-data consent, and the billing token**.
 *
 * - **`athlete_username`** — one row an athlete who chose one: the username,
 *   already case-folded (`auth/username.ts`), UNIQUE on the instance, and
 *   when it was set. A table of its own and not a column of `athlete`, so no
 *   read of an athlete — `publicAthlete` and every room, board and page built
 *   on it — can carry it to another rider by accident: it is a sign-in name,
 *   never a public one (D-2.2). The CHECK holds the stored shape (3 to 30 of
 *   `a-z 0-9 - _`); the reserved list is the identity's.
 * - **`athlete.health_data_consented_at`** — when the rider gave the explicit
 *   consent to health data at sign-up (D-4.5), or `NULL`. A date, never more.
 * - **`billing_token`** — the SHA-256 of a mailed billing token (D-2.3, ADR
 *   0106 D-5.1): single use, short-lived, and its own kind, in its own table,
 *   so no recovery, confirmation or sign-in path can read it. It names the
 *   address it was mailed to, which must still be bound and established when
 *   it is spent, as ADR 0047 D-8 asks of every mailed token.
 * - **`billing_session`** — what a billing token's POST opens: the SHA-256 of
 *   a session that reaches billing alone. Its own table, never `session`, so
 *   `auth/identity.ts` §`authenticate` cannot find it and no rider-data route
 *   accepts it.
 *
 * Each names an athlete through `athlete_id`, so erasing the athlete erases
 * them (`sql-store.ts` §`athleteTablesInErasureOrder`). `down` drops the three
 * tables and the column, and every username, consent date and billing token
 * with them: a rolled-back instance signs nobody in by username.
 */

import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('athlete_username')
    .addColumn('athlete_id', 'text', (column) => column.primaryKey().references('athlete.id'))
    .addColumn('username', 'text', (column) =>
      column
        .notNull()
        .unique()
        .check(sql`length(username) between 3 and 30 and username not glob '*[^-a-z0-9_]*'`),
    )
    .addColumn('set_at', 'integer', (column) => column.notNull())
    .modifyEnd(sql`strict`)
    .execute();
  await db.schema.alterTable('athlete').addColumn('health_data_consented_at', 'integer').execute();
  await db.schema
    .createTable('billing_token')
    .addColumn('token_sha256', 'text', (column) => column.primaryKey())
    .addColumn('athlete_id', 'text', (column) => column.notNull().references('athlete.id'))
    .addColumn('address', 'text', (column) => column.notNull())
    .addColumn('expires_at', 'integer', (column) => column.notNull())
    .addColumn('used_at', 'integer')
    .modifyEnd(sql`strict`)
    .execute();
  await db.schema
    .createTable('billing_session')
    .addColumn('token_sha256', 'text', (column) => column.primaryKey())
    .addColumn('athlete_id', 'text', (column) => column.notNull().references('athlete.id'))
    .addColumn('expires_at', 'integer', (column) => column.notNull())
    .modifyEnd(sql`strict`)
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('billing_session').execute();
  await db.schema.dropTable('billing_token').execute();
  await db.schema.alterTable('athlete').dropColumn('health_data_consented_at').execute();
  await db.schema.dropTable('athlete_username').execute();
}
