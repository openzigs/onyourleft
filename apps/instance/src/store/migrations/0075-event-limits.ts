// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Migration 0075 (#5131, ADR 0128 D-1.8): the limits of upcoming group rides
 * that outlive a room.
 *
 * - **`event_removal`** — a moderator removed this rider from an event, which
 *   outlives its rooms: `room_removal` (0031) is of one room, and an event
 *   that closes its room makes another. One row for each rider and event, with
 *   the end it is deleted at: the event's own. `athlete_id` references
 *   `athlete`, so erasing the account erases it.
 * - **`event.could_not_start`** — 1 on an event that is `over` because the
 *   instance had no place for its room by 15 minutes after its start.
 *
 * `down` drops both. A removed rider may then come back into an event's next
 * room, as before this migration, and an event that could not start is only
 * over.
 *
 * ⚠️ Nothing but this file and `index.ts` knows its number: to renumber it,
 * rename the file, and change its first line and the two lines in `index.ts`.
 */

import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('event_removal')
    .addColumn('athlete_id', 'text', (column) => column.notNull().references('athlete.id'))
    .addColumn('event_id', 'text', (column) => column.notNull())
    .addColumn('removed_at', 'integer', (column) => column.notNull())
    .addColumn('ends_at', 'integer', (column) => column.notNull())
    .addPrimaryKeyConstraint('event_removal_primary_key', ['athlete_id', 'event_id'])
    .modifyEnd(sql`strict`)
    .execute();
  await db.schema
    .alterTable('event')
    .addColumn('could_not_start', 'integer', (column) =>
      column
        .notNull()
        .defaultTo(0)
        .check(sql`could_not_start in (0, 1)`),
    )
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('event').dropColumn('could_not_start').execute();
  await db.schema.dropTable('event_removal').execute();
}
