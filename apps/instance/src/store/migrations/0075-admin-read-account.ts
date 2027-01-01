// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * `admin_session.read_account` (#5119, ADR 0130 D-6): beside `read_page`,
 * which page asked for a passkey check, the account that page is about, so
 * that the check leads back to it. `NULL` for every page that is about none.
 *
 * It goes into an address, so the schema holds it to the shape of an account
 * id, as `operator-log-account` holds its own; `admin.ts` checks it again as
 * it reads it. It is cleared with `read_page`, and goes with the session.
 *
 * `down` drops the column: a session asked at that moment lands on Status.
 */

import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable('admin_session')
    .addColumn('read_account', 'text', (column) =>
      column.check(
        sql`read_account is null or (length(read_account) between 1 and 128 and read_account not glob '*[^A-Za-z0-9_-]*' and instr(read_account, char(0)) = 0)`,
      ),
    )
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('admin_session').dropColumn('read_account').execute();
}
