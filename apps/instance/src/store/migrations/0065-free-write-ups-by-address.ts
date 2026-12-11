// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Migration 0065 (#3987, ADR 0106 D-2 as its amendment of 2026-12-10 would
 * have it): **a new account's free write-ups follow the person's confirmed
 * email address, not the account**, so erasing an account and registering
 * again with the same address does not give them back.
 *
 * - **`hosted_ai_free_write_up_key`** — at most one row: a 32-byte key that
 *   every address is hashed with (HMAC-SHA-256), made from the platform's
 *   cryptographic random source by the store the first time a free write-up
 *   needs it (`sql-store.ts` §`freeWriteUpAddresses`), so an instance that
 *   meters nothing never makes one. A salt per instance, not per row, because
 *   the count must be found again from the address alone.
 * - **`hosted_ai_free_write_up_address`** — one row an address that has used
 *   a free write-up: its HMAC (64 hex characters) and how many it has used.
 *   **No athlete, no time and no address**: it references nothing, so
 *   `eraseAthlete` leaves it, and that is the point. A rider who never used a
 *   free write-up leaves no row, and a row whose count a release brings back
 *   to 0 is deleted. `without rowid`, so the rows are stored by their hash
 *   and keep no order of insertion either.
 * - **`hosted_ai_reservation.free_write_up_raised`** — on an open free
 *   write-up's reservation, what its admission raised: the account's own
 *   count and each address's (by HMAC), by how much, and to what, as JSON. A
 *   release lowers exactly those and nothing else. The row is the athlete's,
 *   goes when the reservation is settled, and is erased with the account. An
 *   open reservation holds the fingerprint of an address cleared mid-job until
 *   the job settles. `NULL` on every other reservation, and on a free
 *   write-up's admitted before this migration, whose release would lower the
 *   account's count by one as before (none can come: every reservation open at
 *   a start is settled at its worst case before any job runs).
 *
 * The privacy cost, stated plainly: whoever holds the database (a backup
 * among them) holds the key beside the hashes, and can test an address they
 * already know against the table to learn whether it ever used a free
 * write-up here, and how many. They cannot list the addresses, and nothing in
 * the table says which account, when, or what was written.
 *
 * Numbered 0065: 0064 is claimed by an open pull request (#4184).
 *
 * `down` drops both tables and the column: free write-ups then follow the
 * account again, as 0060 left them, and every address's count is gone.
 */

import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('hosted_ai_free_write_up_key')
    .addColumn('id', 'integer', (column) => column.primaryKey().check(sql`id = 1`))
    .addColumn('key', 'blob', (column) => column.notNull().check(sql`length(key) = 32`))
    .modifyEnd(sql`strict`)
    .execute();
  await db.schema
    .createTable('hosted_ai_free_write_up_address')
    .addColumn('address_hmac', 'text', (column) =>
      column
        .primaryKey()
        .check(sql`length(address_hmac) = 64 and address_hmac not glob '*[^0-9a-f]*'`),
    )
    .addColumn('used', 'integer', (column) => column.notNull().check(sql`used >= 0`))
    .modifyEnd(sql`strict, without rowid`)
    .execute();
  await db.schema
    .alterTable('hosted_ai_reservation')
    .addColumn('free_write_up_raised', 'text', (column) =>
      column.check(sql`free_write_up_raised is null or json_valid(free_write_up_raised)`),
    )
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('hosted_ai_reservation').dropColumn('free_write_up_raised').execute();
  await db.schema.dropTable('hosted_ai_free_write_up_address').execute();
  await db.schema.dropTable('hosted_ai_free_write_up_key').execute();
}
