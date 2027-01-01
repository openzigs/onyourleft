// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Migration 0073 (#5129, ADR 0128 D-1.1): **an event**, the row an upcoming
 * group ride is before it has a room.
 *
 * - **`event`** — one planned ride. It names NO athlete: an operator makes it
 *   from the host (D-1.7), and who joins is never written here (D-3.6).
 *   - `kind` is `ride` or `race`; the operator's command writes `ride`
 *     alone until races are built (D-1.9).
 *   - `state` is `planned`, `moved`, `cancelled` or `over`. A cancelled event
 *     keeps its row and says so until its start has passed (D-4.5).
 *   - `starts_at` is a UTC instant in Unix seconds, and `ends_at` when its
 *     planned length has passed, worked out once from the length as it is
 *     written (`events/plan.ts` §`plannedEnd`).
 *   - Its length is `laps` or `minutes`, exactly one of them.
 *   - Its course is an id, a digest, a length, a climb and grade steps, and
 *     no line, height or place (ADR 0115 D-3.7).
 *
 * `down` drops the table. What is lost is what operators planned, and a
 * release before this one cannot show it.
 *
 * ⚠️ Nothing but this file and `index.ts` knows its number: to renumber it,
 * rename the file, and change its first line and the two lines in `index.ts`.
 */

import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('event')
    .addColumn('id', 'text', (column) =>
      column.primaryKey().check(sql`length(id) = 32 and id not glob '*[^0-9a-f]*'`),
    )
    .addColumn('name', 'text', (column) =>
      column.notNull().check(sql`length(name) between 1 and 32 and instr(name, char(0)) = 0`),
    )
    .addColumn('kind', 'text', (column) => column.notNull().check(sql`kind in ('ride', 'race')`))
    .addColumn('state', 'text', (column) =>
      column.notNull().check(sql`state in ('planned', 'moved', 'cancelled', 'over')`),
    )
    .addColumn('starts_at', 'integer', (column) => column.notNull())
    .addColumn('ends_at', 'integer', (column) => column.notNull())
    .addColumn('laps', 'integer', (column) => column.check(sql`laps is null or laps >= 1`))
    .addColumn('minutes', 'integer', (column) => column.check(sql`minutes is null or minutes >= 1`))
    .addColumn('course', 'text', (column) =>
      column.notNull().check(sql`length(course) between 1 and 72`),
    )
    .addColumn('route_sha256', 'text', (column) =>
      column
        .notNull()
        .check(sql`length(route_sha256) = 64 and route_sha256 not glob '*[^0-9a-f]*'`),
    )
    .addColumn('route_loop', 'integer', (column) =>
      column.notNull().check(sql`route_loop in (0, 1)`),
    )
    .addColumn('length_metres', 'real', (column) => column.notNull().check(sql`length_metres > 0`))
    .addColumn('climb_metres', 'integer', (column) =>
      column.notNull().check(sql`climb_metres >= 0`),
    )
    .addColumn('grades', 'text', (column) => column.notNull())
    .addColumn('seats', 'integer', (column) => column.notNull().check(sql`seats between 20 and 50`))
    .addColumn('drafting', 'integer', (column) => column.notNull().check(sql`drafting in (0, 1)`))
    .addColumn('created_at', 'integer', (column) => column.notNull())
    .addCheckConstraint('event_length', sql`(laps is null) <> (minutes is null)`)
    .addCheckConstraint('event_times', sql`ends_at > starts_at`)
    .modifyEnd(sql`strict`)
    .execute();
  await db.schema.createIndex('event_by_start').on('event').columns(['starts_at', 'id']).execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropIndex('event_by_start').execute();
  await db.schema.dropTable('event').execute();
}
