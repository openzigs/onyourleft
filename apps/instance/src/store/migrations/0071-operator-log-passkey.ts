// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Migration 0071 (#5122, ADR 0130 D-6): **`operator_log.passkey_id`** — for an
 * admin sign-in, which passkey was used, by the id the Passkeys page lists.
 *
 * Plain text and not a foreign key: a revoked passkey's row goes, and the
 * entry stays. `NULL` for every other entry, and for every sign-in before
 * this.
 *
 * ⚠️ **No route returns it.** Every read of the log names its columns and not
 * this one (`sql-store.ts` §`listOperatorLogPage`); ADR 0130 D-6 names the
 * three later routes, on the admin listener alone, that may.
 *
 * The column is added and the table is not rebuilt, so the two append-only
 * triggers stay as 0051 left them; `migrations.test.ts` asks both.
 *
 * `down` is refused while an entry names a passkey, rather than drop part of
 * an audit record, and says so.
 */

import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable('operator_log')
    .addColumn('passkey_id', 'text', (column) =>
      // Sixteen lowercase hex digits, and no more after a NUL, which `length` would not count.
      column.check(
        sql`passkey_id is null or (length(passkey_id) = 16 and passkey_id not glob '*[^0-9a-f]*' and instr(passkey_id, char(0)) = 0)`,
      ),
    )
    .execute();
}

/** What `down` throws while an entry of the operator log names a passkey. */
export class PasskeyLoggedError extends Error {
  override readonly name = 'PasskeyLoggedError';
}

export async function down(db: Kysely<unknown>): Promise<void> {
  const logged = await sql<{ n: number }>`select count(*) as n from operator_log
    where passkey_id is not null`.execute(db);
  if (Number(logged.rows[0]?.n ?? 0) > 0) {
    throw new PasskeyLoggedError(
      'Migration 0071 cannot be undone: the operator log holds sign-ins that name the passkey they used, which the log before it cannot hold. Nothing was changed.',
    );
  }
  await db.schema.alterTable('operator_log').dropColumn('passkey_id').execute();
}
