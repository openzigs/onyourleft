// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Migration 0068 (#4590, ADR 0115 D-3): **the built-in course a room names**.
 *
 * - **`private_room.built_in_course`** — the stable id of the course the app
 *   ships that the room is ridden on (`@onyourleft/protocol`
 *   §`isBuiltInCourseId`: `circuit:…`, `preset:…` or `level:…`), written by
 *   the transaction that makes the room. `NULL` for a room on its creator's
 *   own route, which is every room made before this migration: those keep
 *   their route in the blob store, as before.
 *
 *   An id and nothing else: the instance holds no geometry, name or height
 *   of a built-in course (ADR 0028 D-7.1), and a room that names one has no
 *   file in the blob store. The check bounds its length here as well as in
 *   `rooms/rooms.ts`, so no other writer can store a longer one.
 *
 * Numbered 0068, after 0067 (#4318, the size of each synced ride's file).
 *
 * `down` drops the column, and ENDS every open room that named a built-in
 * course first. Without the column such a room reads as a room on a route,
 * and the release before this one would read the blob store by its digest and
 * count it among the rooms a route's file is kept for. That digest is its
 * creator's word, and may be another room's: left open, the room would be
 * answered that room's route, and would keep its file. Ended (closed at the
 * second it was made, the one time a migration can know), it is answered
 * `not_found` like any room that is over. Nothing of a rider's is lost: a
 * room's course is not a record.
 */

import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable('private_room')
    .addColumn('built_in_course', 'text', (column) =>
      column.check(sql`built_in_course is null or length(built_in_course) between 1 and 72`),
    )
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`update private_room set closed_at = created_at where built_in_course is not null and closed_at is null`.execute(
    db,
  );
  await db.schema.alterTable('private_room').dropColumn('built_in_course').execute();
}
