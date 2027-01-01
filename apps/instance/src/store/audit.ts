// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **What the owner's Audit log page reads** (#5123, ADR 0130 D-6, D-7): the
 * operator log and the moderation log as one list, newest first.
 *
 * What `rider-admin.ts` says of a look-up holds here and is done by its
 * functions: the owner and the passkey's answer are asked in the transaction
 * that reads, and an entry that is owed is written before the read.
 *
 * - ⚠️ **This returns `operator_log.account_id` and `passkey_id`**, which no
 *   route of the public table may (ADR 0130 D-6). Nothing but the admin
 *   listener's own route calls it.
 * - The moderation log is read here by its own query and never through the
 *   moderation routes. Of a report or an appeal only the number an entry holds
 *   is read, so neither a reporter's words nor an appeal's grounds can be.
 * - Nothing here changes or deletes an entry.
 *
 * ## Its entry, and what it counts
 *
 * `audit_opened` is written once for each admin session, so that reading the
 * log does not fill it. Which sessions have one is kept in memory
 * (`sql-store.ts`): after a restart a session that is still open gets a
 * second, and never none.
 *
 * The accounts a page names, but for the owner's own, count towards the riders
 * one answer of the passkey shows (ADR 0132 D-2), each once a page. They are
 * not in the day's count, which is added up from entries this page does not write.
 */

import { sql, type RawBuilder, type Transaction } from 'kysely';

import type { NamedAccount } from './one-rider.ts';
import {
  entryOf,
  cutOf,
  excerpt,
  noteShown,
  ownerIn,
  passkeyAnswered,
  startOf,
  TEXT_SHOWN,
  type AppendEntry,
  type Excerpt,
  type LookUp,
} from './rider-admin.ts';
import type { InstanceDatabase } from './schema.ts';

/** How many entries a page shows. */
export const AUDIT_ROWS_SHOWN = 50;

export const AUDIT_LOGS = ['operator', 'moderation'] as const;
export type AuditLog = (typeof AUDIT_LOGS)[number];

/** Who an entry is by: the owner, another account, or none, as a command on the host has. */
export const AUDIT_ACTORS = ['owner', 'others', 'nobody'] as const;
export type AuditActor = (typeof AUDIT_ACTORS)[number];

export const AUDIT_OUTCOMES = ['done', 'refused', 'failed'] as const;
export type AuditOutcome = (typeof AUDIT_OUTCOMES)[number];

/** One entry's place in the list: what a page goes on from. */
export interface AuditPlace {
  /** Unix seconds. */
  readonly at: number;
  readonly log: AuditLog;
  readonly id: number;
}

/** What the owner asks of the two logs. `null` is every entry, each. */
export interface AuditQuery {
  /** Unix seconds: the first that counts, and the first after it that does not. */
  readonly since: number | null;
  readonly until: number | null;
  readonly log: AuditLog | null;
  readonly who: AuditActor | null;
  /** By its name in its log; of the moderation log a refused one too, which the outcome tells apart. */
  readonly action: { readonly log: AuditLog; readonly name: string } | null;
  readonly outcome: AuditOutcome | null;
  readonly search: {
    /** A whole account id, or words of a moderation entry's reason, as much of it as is shown. */
    readonly words: string;
    /** Whether an entry says them in its action or its detail, as the page draws the two. */
    readonly says: (log: AuditLog, action: string, detail: string | null) => boolean;
  } | null;
  /** The last entry of the page before; `null` for the newest. */
  readonly before: AuditPlace | null;
}

/** One entry of either log. */
export interface AuditEntry extends AuditPlace {
  /** `null`: no account. */
  readonly by: NamedAccount | null;
  /** Where an operator log entry came from; the moderation log does not say. */
  readonly source: string | null;
  readonly action: string;
  readonly outcome: string;
  readonly detail: string | null;
  /** The passkey an admin sign-in used. */
  readonly passkeyId: string | null;
  readonly about: NamedAccount | null;
  readonly reportId: number | null;
  readonly roomId: string | null;
  /** A moderation entry's, in the words of whoever gave it. */
  readonly reason: Excerpt | null;
}

export interface AuditPage {
  readonly entries: readonly AuditEntry[];
  /** How many match in all. */
  readonly total: number;
  /** Where the next, older page goes on from, or `null` at the oldest. */
  readonly older: AuditPlace | null;
}

/** One row of the two logs as one. */
interface AuditRow {
  readonly log: AuditLog;
  readonly id: number;
  readonly at: number;
  readonly actor: string | null;
  readonly source: string | null;
  readonly action: string;
  readonly outcome: string;
  readonly detail: string | null;
  readonly passkey_id: string | null;
  readonly about: string | null;
  readonly report_id: number | null;
  readonly room_id: string | null;
  readonly reason: string | null;
  readonly reason_cut: number | null;
}

type Condition = RawBuilder<unknown>;

/** With each typographic apostrophe a straight one: a keyboard types one, and the page's words have the other. */
export const straight = (words: string): string => words.replaceAll('’', "'");

/** `words` as a `like` pattern: its own wildcards are letters. */
const containing = (words: string): string => `%${words.replace(/[\\%_]/g, '\\$&')}%`;

/** What both logs' rows are held to alike. */
function shared({ since, until, who }: AuditQuery, owner: string): Condition[] {
  return [
    sql`true`,
    ...(since === null ? [] : [sql`at >= ${since}`]),
    ...(until === null ? [] : [sql`at < ${until}`]),
    ...(who === 'owner' ? [sql`actor_athlete_id = ${owner}`] : []),
    ...(who === 'others' ? [sql`actor_athlete_id <> ${owner}`] : []),
    ...(who === 'nobody' ? [sql`actor_athlete_id is null`] : []),
  ];
}

const held = (conditions: readonly Condition[]): Condition => sql.join(conditions, sql` and `);

/** The operator log's rows `query` asks for. `said`: the actions and details that say its words. */
function operatorRows(query: AuditQuery, owner: string, said: string): Condition {
  const { log, action, outcome, search } = query;
  return sql`select 'operator' as log, id, at, actor_athlete_id as actor, source, action,
      outcome, detail, passkey_id, account_id as about, null as report_id, null as room_id,
      null as reason, null as reason_cut
    from operator_log where ${held([
      ...shared(query, owner),
      ...(log === 'moderation' ? [sql`false`] : []),
      ...(action === null
        ? []
        : [action.log === 'operator' ? sql`action = ${action.name}` : sql`false`]),
      ...(outcome === null ? [] : [sql`outcome = ${outcome}`]),
      ...(search === null
        ? []
        : [
            sql`(actor_athlete_id = ${search.words} or account_id = ${search.words}
              or action || ' ' || coalesce(detail, '') in (select value from json_each(${said})))`,
          ]),
    ])}`;
}

/** The moderation log's, which says in an action's own name that it was refused. */
function moderationRows(query: AuditQuery, owner: string, said: string): Condition {
  const { log, action, outcome, search } = query;
  const ended = sql`case when action like 'refused\\_%' escape '\\' then 'refused' else 'done' end`;
  return sql`select 'moderation' as log, id, at, actor_athlete_id as actor, null as source, action,
      ${ended} as outcome, null as detail, null as passkey_id, target_athlete_id as about,
      report_id, room_id, ${startOf('reason')} as reason, ${cutOf('reason')} as reason_cut
    from moderation_log where ${held([
      ...shared(query, owner),
      ...(log === 'operator' ? [sql`false`] : []),
      ...(action === null
        ? []
        : [
            action.log === 'moderation'
              ? sql`action in (${action.name}, ${`refused_${action.name}`})`
              : sql`false`,
          ]),
      ...(outcome === null ? [] : [sql`${ended} = ${outcome}`]),
      ...(search === null
        ? []
        : [
            sql`(actor_athlete_id = ${search.words} or target_athlete_id = ${search.words}
              or replace(substr(reason, 1, ${TEXT_SHOWN}), '’', '''') like ${containing(straight(search.words))} escape '\\'
              or action in (select value from json_each(${said})))`,
          ]),
    ])}`;
}

/**
 * The actions and details of each log that say what is searched for, as the
 * page draws them, in JSON. Each is asked once, however many entries have it.
 */
async function saying(
  trx: Transaction<InstanceDatabase>,
  search: AuditQuery['search'],
): Promise<Readonly<Record<AuditLog, string>>> {
  if (search === null) return { operator: '[]', moderation: '[]' };
  const operator = await trx
    .selectFrom('operator_log')
    .select(['action', 'detail'])
    .distinct()
    .execute();
  const moderation = await trx.selectFrom('moderation_log').select('action').distinct().execute();
  return {
    operator: JSON.stringify(
      operator
        .filter(({ action, detail }) => search.says('operator', action, detail))
        .map(({ action, detail }) => `${action} ${detail ?? ''}`),
    ),
    moderation: JSON.stringify(
      moderation
        .map(({ action }) => action)
        .filter((action) => search.says('moderation', action, null)),
    ),
  };
}

/**
 * One page of the two logs as `query` asks for them, and the session's
 * `audit_opened` entry unless it is `logged` already; or `'ask'`, with nothing
 * read or written, when the session's passkey has to answer first. Throws
 * `NotTheOwnerError` for anybody but the owner.
 */
export async function auditPage(
  trx: Transaction<InstanceDatabase>,
  append: AppendEntry,
  lookUp: LookUp,
  query: AuditQuery,
  logged: boolean,
): Promise<AuditPage | 'ask'> {
  await ownerIn(trx, lookUp.owner);
  if (!(await passkeyAnswered(trx, lookUp))) return 'ask';
  if (!logged) {
    const detail = lookUp.outside ? 'outside' : null;
    await append(trx, entryOf(lookUp, 'audit_opened'), 'done', detail);
  }
  const owner = lookUp.owner.athleteId;
  const said = await saying(trx, query.search);
  const entry = sql`(${operatorRows(query, owner, said.operator)}
    union all ${moderationRows(query, owner, said.moderation)})`;
  const counted = await sql<{ n: number }>`select count(*) as n from ${entry}`.execute(trx);
  const { before } = query;
  const from =
    before === null ? sql`true` : sql`(at, log, id) < (${before.at}, ${before.log}, ${before.id})`;
  const found = await sql<AuditRow>`select * from ${entry} where ${from}
    order by at desc, log desc, id desc limit ${AUDIT_ROWS_SHOWN + 1}`.execute(trx);
  const rows = found.rows.slice(0, AUDIT_ROWS_SHOWN);

  const named = new Set(
    rows.flatMap(({ actor, about }) => [actor, about]).filter((id) => id !== null),
  );
  // Counted before a name is read. The owner is no rider they looked up.
  await noteShown(trx, append, lookUp, named.size - (named.has(owner) ? 1 : 0));
  const names = await trx
    .selectFrom('athlete')
    .select(['id', 'display_name'])
    .where('id', 'in', [...named])
    .execute();
  const account = (id: string | null): NamedAccount | null =>
    id === null
      ? null
      : { id, displayName: names.find((each) => each.id === id)?.display_name ?? null };
  const last = rows.at(-1);
  return {
    entries: rows.map((row) => ({
      log: row.log,
      id: row.id,
      at: row.at,
      by: account(row.actor),
      source: row.source,
      action: row.action,
      outcome: row.outcome,
      detail: row.detail,
      passkeyId: row.passkey_id,
      about: account(row.about),
      reportId: row.report_id,
      roomId: row.room_id,
      reason: row.reason === null ? null : excerpt(row.reason, row.reason_cut),
    })),
    total: Number(counted.rows[0]?.n ?? 0),
    older:
      found.rows.length > AUDIT_ROWS_SHOWN && last !== undefined
        ? { at: last.at, log: last.log, id: last.id }
        : null,
  };
}
