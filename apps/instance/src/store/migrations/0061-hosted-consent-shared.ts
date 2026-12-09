// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Migration 0061 (#3991, the Fable reviews of #3979): **whether a rider's
 * hosted consent was given to the shared key**.
 *
 * **`athlete_hosted_consent.shared`** is `0` or `1`: `1` when the consent was
 * recorded while the rider, with no key of their own, read the operator's one
 * key as `instance-shared` at the origin it names (Share mode, #3512, ADR 0105
 * D-6.1), and so agreed to the shared key's words. It is `0` on every row this
 * adds it to: Share mode has not been on anywhere before it, so no consent
 * was given to the shared key. An instance that starts in Share mode
 * withdraws every consent to the operator's key's origin of a rider with no
 * key of their own, but its holder, that is not `1`
 * (`sql-store.ts` §`withdrawUnsharedConsents`): Share mode switched on over a
 * key already set no longer depends on the operator clearing and setting it.
 *
 * `down` drops the column. Every consent keeps its origin and time, and the
 * next start in Share mode after rolling forward again reads each as `0` and
 * withdraws it: the safe direction.
 */

import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable('athlete_hosted_consent')
    .addColumn('shared', 'integer', (column) =>
      column
        .notNull()
        .defaultTo(0)
        .check(sql`shared in (0, 1)`),
    )
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('athlete_hosted_consent').dropColumn('shared').execute();
}
