// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * `operator_log.account_id` (#5119, ADR 0130 D-6): the account an entry about
 * one rider is about, and nothing for every other entry.
 *
 * ⚠️ **Plain text and not a foreign key.** Erasing an account deletes every
 * row that refers to it by one, which the log's own trigger refuses: the
 * erasure would fail. The entry stays, and names an account that is gone.
 *
 * ⚠️ **No route returns it.** Every read of the log names its columns and not
 * this one (`sql-store.ts` §`listOperatorLogPage`); ADR 0130 D-6 names the two
 * later pages, on the admin listener alone, that may.
 *
 * The schema holds what the code does: only the actions that are about one
 * rider may name an account, and the name has the shape of an id
 * (`moderation/moderation.ts` §`ATHLETE_ID`). Every id the instance has made
 * is 32 hex digits, but nothing holds an `athlete` row to that, so this is not
 * narrower than the pages' own shape: an account that exists can be opened,
 * and its entry written. That it is an id an account HAS is the store's to
 * check, as it writes.
 *
 * The column is added and the table is not rebuilt, so the two append-only
 * triggers stay as they are; `migrations.test.ts` asks both. The index is for
 * the count of a day's look-ups (`rider-admin.ts`).
 *
 * And `admin_session.riders_shown` (ADR 0132 D-2): how many riders a session's
 * pages have shown since its passkey last answered in it, which the entry's own
 * transaction adds to. A session open as this runs has shown none it counted.
 *
 * `down` is refused while an entry names an account, rather than drop part of
 * an audit record, and says so.
 */

import { sql, type Kysely } from 'kysely';

/** The entries that are about one rider (ADR 0130 D-6), as the schema holds them. */
const ACTIONS_ABOUT_A_RIDER = [
  'rider_opened',
  'rider_email_shown',
  'rider_suspended',
  'rider_unsuspended',
  'rider_sessions_ended',
  'rider_device_revoked',
] as const;

export async function up(db: Kysely<unknown>): Promise<void> {
  const actions = sql.raw(ACTIONS_ABOUT_A_RIDER.map((action) => `'${action}'`).join(', '));
  await db.schema
    .alterTable('operator_log')
    .addColumn('account_id', 'text', (column) =>
      // Nothing after a NUL, which `length` and `glob` would not count.
      column.check(
        sql`account_id is null or (action in (${actions}) and length(account_id) between 1 and 128 and account_id not glob '*[^A-Za-z0-9_-]*' and instr(account_id, char(0)) = 0)`,
      ),
    )
    .execute();
  await db.schema
    .createIndex('operator_log_by_action')
    .on('operator_log')
    .columns(['action', 'at'])
    .execute();
  await db.schema
    .alterTable('admin_session')
    .addColumn('riders_shown', 'integer', (column) =>
      column
        .notNull()
        .defaultTo(0)
        .check(sql`riders_shown >= 0`),
    )
    .execute();
}

/** What `down` throws while an entry of the operator log names an account. */
export class AccountLoggedError extends Error {
  override readonly name = 'AccountLoggedError';
}

export async function down(db: Kysely<unknown>): Promise<void> {
  const logged = await sql<{ n: number }>`select count(*) as n from operator_log
    where account_id is not null`.execute(db);
  if (Number(logged.rows[0]?.n ?? 0) > 0) {
    throw new AccountLoggedError(
      'This migration cannot be undone: the operator log holds entries that name the account they are about, which the log before it cannot hold. Nothing was changed. To go back, restore a backup from before it.',
    );
  }
  await db.schema.alterTable('admin_session').dropColumn('riders_shown').execute();
  await db.schema.dropIndex('operator_log_by_action').execute();
  await db.schema.alterTable('operator_log').dropColumn('account_id').execute();
}
