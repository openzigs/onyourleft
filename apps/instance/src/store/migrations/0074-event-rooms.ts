// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Migration 0074 (#5130, ADR 0128 D-1.4): **which event a room is**, and the
 * key that keeps it to one open room for each.
 *
 * - `private_room.event_id` names the event (`0073-events.ts`) a room was made
 *   from at its first *Join*; `NULL` for every room a rider made. No foreign
 *   key: an event keeps its row, and a closed room outlives nothing by it.
 * - `private_room_event` is unique over the rooms that are NOT over, so two
 *   first joins at once cannot make two, and a room that closed lets the next
 *   *Join* make another.
 *
 * ⚠️ An event's room has no `room_member` row, a creator's included (D-1.7,
 * D-3.6): nothing here or there says who was in it.
 *
 * `down` drops both. What is lost is only which event a room was.
 *
 * ⚠️ Nothing but this file, `index.ts` and `schema.ts` knows its number: to
 * renumber it, rename the file and change the two lines in `index.ts`.
 */

import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('private_room').addColumn('event_id', 'text').execute();
  await db.schema
    .createIndex('private_room_event')
    .unique()
    .on('private_room')
    .column('event_id')
    .where(sql<boolean>`closed_at is null and event_id is not null`)
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropIndex('private_room_event').execute();
  await db.schema.alterTable('private_room').dropColumn('event_id').execute();
}
