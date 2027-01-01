// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Migration 0078 (#5309): **the figures of riders who had already erased their
 * account leave the reports a room made about them.**
 *
 * `eraseAthlete` empties them from here on. This does it for accounts erased
 * before: a room's own report (`athlete_id` is `NULL`, migration 0031) whose
 * target has no `athlete` row loses `flag_duration_seconds`,
 * `flag_ceiling_watts_per_kilogram` and the sentence in `reason` that says both.
 * A room flags only a rider seated in it, who has an `athlete` row, and only an
 * erasure deletes one, so no row means the account was erased. A report about
 * an account that exists, and one a person made, is not touched.
 *
 * `secure_delete` is on for the update, so the old words are not left in a
 * free part of the page; the log goes when the deploy's connection closes.
 *
 * `down` changes nothing: what was erased cannot be put back, and the version
 * before this one reads a room's report without figures.
 */

import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`pragma secure_delete = on`.execute(db);
  try {
    await sql`update report
      set flag_duration_seconds = null,
          flag_ceiling_watts_per_kilogram = null,
          reason = 'In a room: a plausibility flag'
      where athlete_id is null
        and not exists (select 1 from athlete where athlete.id = report.target_athlete_id)`.execute(
      db,
    );
  } finally {
    await sql`pragma secure_delete = off`.execute(db);
  }
}

export function down(): Promise<void> {
  return Promise.resolve();
}
