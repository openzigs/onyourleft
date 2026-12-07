// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Migration 0056 (#3918, the Fable 5.2 review of #3912): **a billing
 * session's address, and a username's first character**.
 *
 * - **`billing_session.address`**: the established address whose billing
 *   token opened the session. `sql-store.ts` §`findBillingSession` reads it
 *   back on every use and answers the session only while that address is
 *   still bound to the athlete and established, as ADR 0047 D-8 asks of
 *   whatever a mailed token buys. `NULL` is a session opened before this
 *   migration, which no longer answers: a billing session lives an hour, so
 *   the rider asks for another mail.
 * - **`athlete_username`'s CHECK** now requires what `auth/username.ts`
 *   already does: the name starts with a letter or a digit. SQLite cannot
 *   change a CHECK in place, so the table is rebuilt with every row copied
 *   across. No row breaks the new rule: the identity has never written one
 *   that did, and `up` refuses to run, changing nothing, if a hand-written
 *   one is there.
 *
 * `down` drops the column (the sessions keep their rows) and rebuilds the
 * table under 0055's CHECK, every row copied back.
 */

import { sql, type Kysely } from 'kysely';

/** The `username` CHECK as 0055 wrote it, and with the first character held. */
const USERNAME_BEFORE = sql`length(username) between 3 and 30 and username not glob '*[^-a-z0-9_]*'`;
const USERNAME_AFTER = sql`length(username) between 3 and 30 and username not glob '*[^-a-z0-9_]*' and username glob '[a-z0-9]*'`;

/** `athlete_username` as 0055 made it, with `username` held by `check`. */
async function createUsernames(db: Kysely<unknown>, check: typeof USERNAME_BEFORE): Promise<void> {
  await db.schema
    .createTable('athlete_username')
    .addColumn('athlete_id', 'text', (column) => column.primaryKey().references('athlete.id'))
    .addColumn('username', 'text', (column) => column.notNull().unique().check(check))
    .addColumn('set_at', 'integer', (column) => column.notNull())
    .modifyEnd(sql`strict`)
    .execute();
}

/** The table rebuilt under `check`, every row copied across. */
async function rebuildUsernames(db: Kysely<unknown>, check: typeof USERNAME_BEFORE): Promise<void> {
  await sql`create table athlete_username_0056_copy as select * from athlete_username`.execute(db);
  await sql`drop table athlete_username`.execute(db);
  await createUsernames(db, check);
  await sql`insert into athlete_username (athlete_id, username, set_at)
    select athlete_id, username, set_at from athlete_username_0056_copy`.execute(db);
  await sql`drop table athlete_username_0056_copy`.execute(db);
}

/** What `up` throws while a stored username starts with `-` or `_`. */
export class UsernameShapeError extends Error {
  override readonly name = 'UsernameShapeError';
}

export async function up(db: Kysely<unknown>): Promise<void> {
  const held = await sql<{ n: number }>`select count(*) as n from athlete_username
    where username not glob '[a-z0-9]*'`.execute(db);
  if (Number(held.rows[0]?.n ?? 0) > 0) {
    throw new UsernameShapeError(
      'Migration 0056 cannot be applied: a stored username starts with - or _, which the instance never writes. Change it with `sqlite3` first. Nothing was changed.',
    );
  }
  await db.schema.alterTable('billing_session').addColumn('address', 'text').execute();
  await rebuildUsernames(db, USERNAME_AFTER);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await rebuildUsernames(db, USERNAME_BEFORE);
  await db.schema.alterTable('billing_session').dropColumn('address').execute();
}
