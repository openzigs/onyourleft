// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Migration 0056 (#3913, ADR 0109 D-4, D-5): **the instance's X-Wing key, and
 * the tripwire's record**.
 *
 * - **`instance_key.role`** gains `hybrid`: the X-Wing key, made and rotated
 *   with the X25519 encryption key under the SAME serial, so it carries a
 *   serial as the encryption key does. SQLite cannot change a CHECK, so both
 *   `instance_key` and `instance_key_statement` (whose foreign key names it)
 *   are copied into new tables and the old ones dropped, statements first.
 *   Every row is kept as it was.
 * - **`sealed_hybrid_device`** — one row per device key that has sealed a
 *   `v: 2` request to this instance (D-5's tripwire): a later `v: 1` from it
 *   is refused, sealed, `sealed_downgrade_refused`. A device's PUBLIC key and
 *   when it first sealed `v: 2`; nothing else.
 *
 * `down` drops the tripwire's table, deletes every hybrid key and its
 * statements (a build before this one cannot read them), and copies the two
 * tables back under the old CHECK.
 */

import { sql, type Kysely } from 'kysely';

async function copyKeys(db: Kysely<unknown>, roles: string, serialRule: string): Promise<void> {
  await sql`alter table instance_key_statement rename to instance_key_statement_before`.execute(db);
  await sql`alter table instance_key rename to instance_key_before`.execute(db);
  // The partial index goes with the old table's name: dropped, made again below.
  await sql`drop index instance_key_one_identity`.execute(db);
  await db.schema
    .createTable('instance_key')
    .addColumn('key_id', 'text', (column) => column.primaryKey())
    .addColumn('role', 'text', (column) => column.notNull().check(sql.raw(`role in (${roles})`)))
    .addColumn('public_key', 'blob', (column) => column.notNull())
    .addColumn('iv', 'blob', (column) => column.notNull())
    .addColumn('wrapped', 'blob', (column) => column.notNull())
    .addColumn('serial', 'integer')
    .addColumn('created_at', 'integer', (column) => column.notNull())
    .addColumn('superseded_at', 'integer')
    .addCheckConstraint('instance_key_serial', sql.raw(serialRule))
    .modifyEnd(sql`strict`)
    .execute();
  await sql`create unique index instance_key_one_identity on instance_key (role) where role = 'identity'`.execute(
    db,
  );
  await db.schema
    .createTable('instance_key_statement')
    .addColumn('key_id', 'text', (column) =>
      column.notNull().references('instance_key.key_id').onDelete('cascade'),
    )
    .addColumn('kind', 'text', (column) =>
      column.notNull().check(sql`kind in ('key', 'identity-rotation')`),
    )
    .addColumn('issued_at', 'integer', (column) => column.notNull())
    .addColumn('not_after', 'integer')
    .addColumn('body', 'text', (column) => column.notNull())
    .addColumn('signature', 'text', (column) => column.notNull())
    .addPrimaryKeyConstraint('instance_key_statement_pk', ['key_id', 'kind', 'issued_at'])
    .modifyEnd(sql`strict`)
    .execute();
  await sql`insert into instance_key select * from instance_key_before`.execute(db);
  await sql`insert into instance_key_statement select * from instance_key_statement_before`.execute(
    db,
  );
  await sql`drop table instance_key_statement_before`.execute(db);
  await sql`drop table instance_key_before`.execute(db);
}

export async function up(db: Kysely<unknown>): Promise<void> {
  // Every key but the identity key carries a serial: the hybrid key shares its encryption key's.
  await copyKeys(
    db,
    `'identity', 'encryption', 'hybrid'`,
    `(role = 'identity') = (serial is null)`,
  );
  await db.schema
    .createTable('sealed_hybrid_device')
    .addColumn('device_key', 'text', (column) => column.primaryKey())
    .addColumn('first_at', 'integer', (column) => column.notNull())
    .modifyEnd(sql`strict`)
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('sealed_hybrid_device').execute();
  await sql`delete from instance_key_statement where key_id in (select key_id from instance_key where role = 'hybrid')`.execute(
    db,
  );
  await sql`delete from instance_key where role = 'hybrid'`.execute(db);
  await copyKeys(db, `'identity', 'encryption'`, `(role = 'encryption') = (serial is not null)`);
}
