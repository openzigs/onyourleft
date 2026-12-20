// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Migration 0069 (#4591): **`room_course.draft_strength_percent`** — the
 * room's draft strength, in whole percent.
 *
 * The owner's ruling of 2026-12-20 (ADR 0038's amendment of that date): a
 * race's maker sets the strength, 0 to 100 %, and it is fixed for the room. So
 * it is a column of the room's course beside `drafting` (0024), written once as
 * the room is made and read into its plan every time it is opened
 * (`room/room-plan.ts`) and into the race's published result; nothing writes it
 * afterwards. Every room made before this migration is at 100, the strength
 * every room was ridden at, as is every room made after it unless its maker
 * said otherwise. A group ride's rider's own strength is the room's state for
 * as long as it runs and is never stored.
 *
 * A course belongs to a room, not to an athlete, so this adds nothing an
 * erasure must find. `down` drops the column: every room is at full strength
 * again, which is what it was before.
 *
 * Numbered 0069, after 0068 (#4590, the built-in course a room names).
 */

import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable('room_course')
    .addColumn('draft_strength_percent', 'integer', (column) =>
      column
        .notNull()
        .defaultTo(100)
        .check(sql`draft_strength_percent between 0 and 100`),
    )
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('room_course').dropColumn('draft_strength_percent').execute();
}
