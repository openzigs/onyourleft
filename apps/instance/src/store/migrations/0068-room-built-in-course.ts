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
 * `down` drops the column. A room that named a built-in course is then a room
 * with no route to hand out: its members are answered `not_found` for the
 * route, as for a room whose file is gone, and it ends within its day like
 * any other. Nothing of a rider's is lost: a room's course is not a record.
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
  await db.schema.alterTable('private_room').dropColumn('built_in_course').execute();
}
