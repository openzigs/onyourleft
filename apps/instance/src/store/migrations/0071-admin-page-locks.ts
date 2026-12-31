// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Migration 0071 (#5122, ADR 0130 D-2.7, D-2.9, D-6): **what the locks on the
 * admin pages keep.**
 *
 * - **`admin_host`** — the one name under `localhost` the admin listener's
 *   pages are served at: `oyl-` and eight letters and digits. Made once, by
 *   whatever needs it first (`admin/host.ts`), and changed only by a command
 *   on the host. It is not a secret.
 * - **`admin_session.passkey_answered_at`** — when the passkey that opened
 *   the session last answered IN it: at the sign-in, and at a read check. It
 *   is the session's own, never the passkey's `last_used_at`, which another
 *   session or a change moves too. `NULL` for a code's session, and for every
 *   session open as this is applied, whose owner is asked once.
 * - **`admin_session.read_page`** — which page asked for a read check, as the
 *   route table's own path: never an address a browser sent.
 * - **`admin_challenge`** is made again, because SQLite widens a `CHECK` only
 *   by rebuilding its table: `purpose` gains `read`, whose action is always
 *   `read` and which binds no fields. A ceremony under way is carried
 *   across; undone, a read check's is not, and is begun again.
 *
 * `down` takes the three away: the admin listener is at `localhost` again,
 * and a passkey made for the name stays listed as one for another address.
 */

import { sql, type Kysely } from 'kysely';

/** The ceremonies' challenges as 0045 made them, or with the read check's. */
async function createAdminChallenge(db: Kysely<unknown>, withRead: boolean): Promise<void> {
  const table = db.schema
    .createTable('admin_challenge')
    .addColumn('challenge_sha256', 'text', (column) => column.primaryKey())
    .addColumn('purpose', 'text', (column) =>
      column
        .notNull()
        .check(
          withRead
            ? sql`purpose in ('sign_in', 'enrol', 'step_up', 'read')`
            : sql`purpose in ('sign_in', 'enrol', 'step_up')`,
        ),
    )
    .addColumn('session_sha256', 'text', (column) =>
      column.references('admin_session.token_sha256').onDelete('cascade'),
    )
    .addColumn('action', 'text')
    .addColumn('fields_sha256', 'text')
    .addColumn('user_handle', 'text')
    .addColumn('expires_at', 'integer', (column) => column.notNull())
    .addCheckConstraint(
      'admin_challenge_session',
      sql`(purpose = 'sign_in') = (session_sha256 is null)`,
    )
    .addCheckConstraint(
      'admin_challenge_binding',
      sql`(purpose = 'step_up') = (action is not null and fields_sha256 is not null)`,
    )
    .addCheckConstraint(
      'admin_challenge_user',
      sql`(purpose = 'enrol') = (user_handle is not null)`,
    );
  await (
    withRead
      ? // The two kinds of check apart in the schema too: `read` is no change's
        // name, and a read check's challenge has no other.
        table.addCheckConstraint(
          'admin_challenge_read',
          sql`(purpose = 'read') = (action is not null and action = 'read')`,
        )
      : table
  )
    .modifyEnd(sql`strict`)
    .execute();
  await db.schema
    .createIndex('admin_challenge_session')
    .on('admin_challenge')
    .column('session_sha256')
    .execute();
}

async function rebuildAdminChallenge(db: Kysely<unknown>, withRead: boolean): Promise<void> {
  await db.schema.dropIndex('admin_challenge_session').execute();
  await db.schema.alterTable('admin_challenge').renameTo('admin_challenge_was').execute();
  await createAdminChallenge(db, withRead);
  await sql`insert into admin_challenge select * from admin_challenge_was
    where purpose in ('sign_in', 'enrol', 'step_up')`.execute(db);
  await db.schema.dropTable('admin_challenge_was').execute();
}

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('admin_host')
    .addColumn('slot', 'integer', (column) => column.primaryKey().check(sql`slot = 1`))
    .addColumn('label', 'text', (column) =>
      column
        .notNull()
        .check(
          sql`length(label) = 12 and label glob 'oyl-*' and substr(label, 5) not glob '*[^a-z0-9]*'`,
        ),
    )
    .addColumn('made_at', 'integer', (column) => column.notNull())
    .modifyEnd(sql`strict`)
    .execute();
  await db.schema.alterTable('admin_session').addColumn('passkey_answered_at', 'integer').execute();
  await db.schema.alterTable('admin_session').addColumn('read_page', 'text').execute();
  await rebuildAdminChallenge(db, true);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await rebuildAdminChallenge(db, false);
  await db.schema.alterTable('admin_session').dropColumn('read_page').execute();
  await db.schema.alterTable('admin_session').dropColumn('passkey_answered_at').execute();
  await db.schema.dropTable('admin_host').execute();
}
