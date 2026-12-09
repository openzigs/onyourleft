// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Migration 0054 (#3795): **`email_recovery_token.added_key`** — the device
 * key a mailed token added, when `recover` spent it.
 *
 * A full reset made with a mailed token voids every other outstanding token
 * in the same second (`sql-store.ts` §`voidMailedAndMintedIn`), so the token
 * it spent and the ones it voided carry the same `used_at`, and a timestamp
 * cannot say which one added the key. This column can: it is written only
 * by `recover`, on the one token it spent, so a device whose reset answer was
 * lost can ask again with that exact token (`sql-store.ts` §`unseenResetIn`),
 * and a token the reset voided, which has none, cannot.
 *
 * It names the athlete's own key, on a row that already names the athlete, so
 * erasing the athlete erases it with the row (`sql-store.ts`
 * §`athleteTablesInErasureOrder`). `NULL` is every token from before this
 * migration and every token no `recover` spent.
 *
 * `down` drops the column. A rolled-back instance cannot retry a token-made
 * reset, which is what it could do before.
 */

import type { Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('email_recovery_token').addColumn('added_key', 'text').execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('email_recovery_token').dropColumn('added_key').execute();
}
