// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Migration 0059 (#3515, ADR 0105 D-4.5 and its 2026-12-04 amendment, point
 * 3): **which wording of the health-data consent the rider agreed to**.
 *
 * - **`athlete.health_data_consent_version`** — the version of the consent's
 *   words the app showed the rider and sent beside their consent, one of
 *   `auth/health-data-consent.ts` §`HEALTH_DATA_CONSENT_VERSIONS`, or `NULL`.
 *   It sits beside 0055's `health_data_consented_at`, so the consent's
 *   evidence is the time and the words together. An athlete who consented
 *   before this migration has the time and no version.
 *
 * It is a column of `athlete`, so erasing the athlete erases it. `down` drops
 * the column and every version with it: ⚠️ **a rollback below 0059 destroys
 * consent evidence**, as one below 0055 does (`docs/operating-an-instance.md`).
 */

import type { Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('athlete').addColumn('health_data_consent_version', 'text').execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('athlete').dropColumn('health_data_consent_version').execute();
}
