// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **One rider, as the owner's page about them reads it** (#5119, ADR 0130
 * D-7), and their email addresses, which only a press of *Show* reads.
 *
 * Everything `rider-admin.ts` says of a look-up holds here, and is done by its
 * functions: the owner and the passkey's answer are asked in the transaction
 * that reads, and the entry is written before the read.
 *
 * - ⚠️ **Every query filters on the account asked for**, even where a row's
 *   own id would be enough: an id from another account finds nothing.
 * - Every query names its columns. None is of a ride, a place, a figure or
 *   health data. {@link storedBytesOf} answers one number and no row.
 * - ⚠️ **A report a room made itself holds a rider's power and weight, twice**:
 *   in two figures, which are named nowhere here, and in its stored reason,
 *   which is not fetched for such a report rather than fetched and left out.
 * - What a page shows of a list is at most {@link ROWS_SHOWN} rows, newest
 *   first, going on from a row's own number.
 */

import { sql, type Transaction } from 'kysely';

import {
  cutOf,
  entryOf,
  excerpt,
  noteShown,
  ownerIn,
  passkeyAnswered,
  startOf,
  STATE,
  type AppendEntry,
  type Excerpt,
  type ListedRider,
  type LookUp,
} from './rider-admin.ts';
import type { InstanceDatabase } from './schema.ts';

/** How many rows of one list a page shows. */
export const ROWS_SHOWN = 50;
/** And of the operator log beside the other lists: the owner's own look-ups fill it, and would fill the page. */
export const LOG_ROWS_SHOWN = 10;

/** The email addresses the owner may be shown in {@link EMAIL_WINDOW_SECONDS}, over every session. */
export const EMAILS_AN_HOUR = 20;
export const EMAIL_WINDOW_SECONDS = 60 * 60;

/** The lists of the page that can be longer than one page. */
export const RIDER_LISTS = ['devices', 'consents', 'reports', 'appeals', 'actions', 'log'] as const;
export type RiderList = (typeof RIDER_LISTS)[number];

/** Which list goes on, and from which row; `null` for the newest rows of each. */
export type RiderQuery = { readonly list: RiderList; readonly before: number } | null;

/** One list's rows on this page. */
export interface Rows<Row> {
  readonly rows: readonly Row[];
  readonly total: number;
  /** The `before` of the next, older rows, or `null` when these are the oldest. */
  readonly older: number | null;
}

/** An account named beside what it did; no name when the account is gone. */
export interface NamedAccount {
  readonly id: string;
  readonly displayName: string | null;
}

/** Everything the page about one rider shows but the email addresses. Every time is Unix seconds. */
export interface RiderRecord {
  readonly rider: ListedRider & { readonly username: string | null };
  readonly storedBytes: number;
  /** How many addresses there are, and never one of them. */
  readonly email: { readonly confirmed: number; readonly waiting: number };
  readonly consents: {
    /** The one in force, or `null`. */
    readonly health: { readonly version: string | null; readonly at: number } | null;
    /** Each it replaced. */
    readonly earlierHealth: Rows<{
      readonly version: string | null;
      readonly at: number;
      readonly replacedAt: number;
    }>;
    /**
     * `null`: there is none, and whether there was one is not kept. ⚠️ One that is there may
     * be for a service or a model that is not in use now: `rider-routes.ts` asks.
     */
    readonly writeUpsAt: number | null;
    readonly tacticsAt: number | null;
  };
  /** ⚠️ Never when a key was last used: it is close to a record of daily use (ADR 0130 D-3). */
  readonly devices: Rows<{
    readonly publicKey: string;
    readonly addedAt: number;
    readonly revokedAt: number | null;
  }>;
  readonly reports: Rows<{
    readonly id: number;
    readonly at: number;
    /** `null`: the room made it, and its reason is not read. */
    readonly by: (NamedAccount & { readonly words: Excerpt }) | null;
    readonly roomId: string | null;
    readonly closed: {
      readonly at: number;
      readonly by: NamedAccount | null;
      readonly outcome: string | null;
    } | null;
  }>;
  readonly appeals: Rows<{
    readonly id: number;
    readonly at: number;
    /** The entry of the moderation log it appeals. */
    readonly about: number;
    readonly grounds: Excerpt;
    readonly decided: {
      readonly at: number;
      readonly outcome: string | null;
      readonly answer: Excerpt | null;
      /** Whether who decided it had also made the first decision. */
      readonly sameModerator: boolean;
    } | null;
  }>;
  /** The moderation log's entries about the rider, or about a report of them. */
  readonly actions: Rows<{
    readonly id: number;
    readonly at: number;
    readonly action: string;
    readonly by: NamedAccount;
    readonly reason: Excerpt;
    /** The report it is about, while that report is there; otherwise `null`. */
    readonly reportId: number | null;
    readonly roomId: string | null;
  }>;
  /** The operator log's, look-ups included. */
  readonly log: Rows<{
    readonly id: number;
    readonly at: number;
    readonly source: string;
    readonly action: string;
    readonly detail: string | null;
    readonly outcome: string;
  }>;
}

/** An address *Show* answers with. */
export interface ShownAddress {
  readonly address: string;
  readonly confirmed: boolean;
}

/** `sql-store.ts` §`storedBytes`: what one account stores, as a number. */
export type StoredBytesOf = (trx: Transaction<InstanceDatabase>, id: string) => Promise<number>;

/**
 * The page about the account `id`, and its `rider_opened` entry; `'unknown'`
 * when no account has that id, whose entry names none; or `'ask'`, with
 * nothing read or written, when the session's passkey has to answer first.
 */
export async function riderPage(
  trx: Transaction<InstanceDatabase>,
  append: AppendEntry,
  storedBytes: StoredBytesOf,
  lookUp: LookUp,
  id: string,
  query: RiderQuery,
): Promise<RiderRecord | 'unknown' | 'ask'> {
  await ownerIn(trx, lookUp.owner);
  if (!(await passkeyAnswered(trx, lookUp))) return 'ask';
  if (!(await isAccount(trx, id))) {
    await append(trx, entryOf(lookUp, 'rider_opened'), 'refused', null);
    return 'unknown';
  }
  return openedRider(trx, append, storedBytes, lookUp, id, query);
}

/**
 * *Show*: every address of the account `id`, once, with the page drawn again
 * beside it. One `rider_email_shown` entry for each address. `wait`, with one
 * refused entry and no address read, when these would be more than
 * {@link EMAILS_AN_HOUR} in the last hour, over every session: the seconds
 * until they would not. And `'many'`, the same, when the account alone has more than that. That the
 * passkey answered for this press is `admin.ts` §`gatedChange`'s.
 */
export async function riderEmail(
  trx: Transaction<InstanceDatabase>,
  append: AppendEntry,
  storedBytes: StoredBytesOf,
  lookUp: LookUp,
  id: string,
): Promise<
  | { readonly record: RiderRecord; readonly addresses: readonly ShownAddress[] }
  | 'unknown'
  | 'ask'
  | { readonly wait: number }
  | 'many'
> {
  await ownerIn(trx, lookUp.owner);
  if (!(await passkeyAnswered(trx, lookUp))) return 'ask';
  if (!(await isAccount(trx, id))) {
    await append(trx, entryOf(lookUp, 'rider_email_shown'), 'refused', null);
    return 'unknown';
  }
  const { confirmed, waiting } = await emailState(trx, id, lookUp.at);
  if (confirmed + waiting > EMAILS_AN_HOUR) {
    await append(trx, entryOf(lookUp, 'rider_email_shown'), 'refused', null, id);
    return 'many';
  }
  const shown = await trx
    .selectFrom('operator_log')
    .select('at')
    .where('action', '=', 'rider_email_shown')
    .where('at', '>', lookUp.at - EMAIL_WINDOW_SECONDS)
    .where('outcome', '=', 'done')
    .orderBy('at')
    .execute();
  const over = shown.length + confirmed + waiting - EMAILS_AN_HOUR;
  if (over > 0) {
    await append(trx, entryOf(lookUp, 'rider_email_shown'), 'refused', null, id);
    // That many of the oldest have to leave the hour first, and `over` is never more than there are.
    return { wait: (shown[over - 1]?.at ?? lookUp.at) + EMAIL_WINDOW_SECONDS - lookUp.at };
  }
  for (let each = 0; each < confirmed + waiting; each += 1) {
    await append(trx, entryOf(lookUp, 'rider_email_shown'), 'done', null, id);
  }
  const record = await openedRider(trx, append, storedBytes, lookUp, id, null);
  const bound = await trx
    .selectFrom('recovery_email')
    .select('address')
    .where('athlete_id', '=', id)
    .orderBy('address')
    .execute();
  const pending = await waitingAddresses(trx, id, lookUp.at).orderBy('address').execute();
  return {
    record,
    addresses: [
      ...bound.map(({ address }) => ({ address, confirmed: true })),
      ...pending.map(({ address }) => ({ address, confirmed: false })),
    ],
  };
}

async function isAccount(trx: Transaction<InstanceDatabase>, id: string): Promise<boolean> {
  const found = await trx
    .selectFrom('athlete')
    .select('id')
    .where('id', '=', id)
    .executeTakeFirst();
  return found !== undefined;
}

/** Each address the account was asked to confirm and still can, once, and not one it has confirmed. */
const waitingAddresses = (trx: Transaction<InstanceDatabase>, id: string, at: number) =>
  trx
    .selectFrom('recovery_email_confirmation')
    .select('address')
    .distinct()
    .where('athlete_id', '=', id)
    .where('used_at', 'is', null)
    .where('superseded_at', 'is', null)
    .where('expires_at', '>', at)
    .where(
      sql<boolean>`not exists (select 1 from recovery_email as held
        where held.athlete_id = ${id} and held.address = recovery_email_confirmation.address)`,
    );

/** How many addresses the account has: counted here, and read by {@link riderEmail} alone. */
async function emailState(
  trx: Transaction<InstanceDatabase>,
  id: string,
  at: number,
): Promise<{ readonly confirmed: number; readonly waiting: number }> {
  const { confirmed } = await trx
    .selectFrom('recovery_email')
    .select(sql<number>`count(*)`.as('confirmed'))
    .where('athlete_id', '=', id)
    .executeTakeFirstOrThrow();
  const { waiting } = await trx
    .selectFrom(waitingAddresses(trx, id, at).as('each'))
    .select(sql<number>`count(*)`.as('waiting'))
    .executeTakeFirstOrThrow();
  return { confirmed: Number(confirmed), waiting: Number(waiting) };
}

/** How many rows of `list` the page for `query` shows. */
const shownOf = (list: RiderList, query: RiderQuery): number =>
  list === 'log' && query?.list !== 'log' ? LOG_ROWS_SHOWN : ROWS_SHOWN;

/** The first `limit` of `found`, which was asked for one more than that. */
function page<Found extends { readonly id: number }, Row>(
  found: readonly Found[],
  limit: number,
  total: number,
  rowOf: (found: Found) => Row,
): Rows<Row> {
  const shown = found.slice(0, limit);
  return {
    rows: shown.map(rowOf),
    total,
    older: found.length > limit ? (shown.at(-1)?.id ?? null) : null,
  };
}

const account = (id: string, displayName: string | null): NamedAccount => ({ id, displayName });

const reportsAbout = (trx: Transaction<InstanceDatabase>, id: string) =>
  trx.selectFrom('report').where('report.target_athlete_id', '=', id);

/**
 * Whether the report an entry says is still there, and is about the account.
 * ⚠️ Its number alone does not say so: a report goes with its reporter's
 * account, and a later one, about anybody, can be given the number again. What
 * an entry decided closed its report in the same step, with the same time and
 * moderator, and of two such entries of one second only the newer closed the
 * report that is there now. A refusal closed none: it is newer than its
 * report, or it says no number.
 *
 * The entries that closed the account's reports are found once for the whole
 * statement, in one way through the log: asked for each entry in turn, a long
 * log made one page take seconds, and the store does one thing at a time.
 */
const itsReport = (id: string) =>
  sql<boolean>`case when moderation_log.action like 'refused%'
    then exists (select 1 from report as its
      where its.id = moderation_log.report_id
        and its.target_athlete_id = ${id}
        and its.created_at < moderation_log.at)
    else moderation_log.id in (select max(entry.id)
      from moderation_log as entry
      cross join report as its on its.id = entry.report_id
      where its.target_athlete_id = ${id}
        and its.closed_at = entry.at
        and its.closed_by_athlete_id = entry.actor_athlete_id
        and entry.action not like 'refused%'
      group by its.id)
    end`;

/**
 * The moderation log's entries that name the account, and those that name nobody and are about
 * a report of it: a dismissal is written with its report alone (`moderation.ts` §`dismiss`).
 * ⚠️ So a dismissal is on no page once its reporter's account is erased, and the report with it.
 * One that names somebody else is not among them, whichever report it says: a refused removal
 * from a room keeps the report's number as it was sent.
 */
const actionsAbout = (trx: Transaction<InstanceDatabase>, id: string) =>
  trx
    .selectFrom('moderation_log')
    .where((row) =>
      row.or([
        row('moderation_log.target_athlete_id', '=', id),
        row.and([row('moderation_log.target_athlete_id', 'is', null), itsReport(id)]),
      ]),
    );

/** The entry, the counts after it, and then the page of an account that is there. */
async function openedRider(
  trx: Transaction<InstanceDatabase>,
  append: AppendEntry,
  storedBytes: StoredBytesOf,
  lookUp: LookUp,
  id: string,
  query: RiderQuery,
): Promise<RiderRecord> {
  /** Only the list the query names goes on from a row; every other starts with its newest. */
  const from = (list: RiderList) => (query?.list === list ? query.before : Number.MAX_SAFE_INTEGER);
  const reportsHere = reportsAbout(trx, id)
    .where('report.id', '<', from('reports'))
    .orderBy('report.id', 'desc')
    .limit(ROWS_SHOWN + 1);
  const actionsHere = actionsAbout(trx, id)
    .where('moderation_log.id', '<', from('actions'))
    .orderBy('moderation_log.id', 'desc')
    .limit(ROWS_SHOWN + 1);

  // Counted by their ids alone, before the entry that says how many, and before a name is read.
  const named = new Set<string | null>([id]);
  const reporters = await reportsHere
    .select(['report.athlete_id', 'report.closed_by_athlete_id'])
    .execute();
  for (const each of reporters.slice(0, ROWS_SHOWN)) {
    named.add(each.athlete_id).add(each.closed_by_athlete_id);
  }
  const actors = await actionsHere.select('moderation_log.actor_athlete_id').execute();
  for (const each of actors.slice(0, ROWS_SHOWN)) named.add(each.actor_athlete_id);
  named.delete(null);
  await append(trx, entryOf(lookUp, 'rider_opened'), 'done', `shown=${String(named.size)}`, id);
  await noteShown(trx, append, lookUp, named.size);

  const count = async (
    table: 'device_key' | 'earlier_health_data_consent' | 'appeal' | 'operator_log',
    column: string,
  ): Promise<number> => {
    const { n } = await trx
      .selectFrom(table)
      .select(sql<number>`count(*)`.as('n'))
      .where(sql<boolean>`${sql.ref(column)} = ${id}`)
      .executeTakeFirstOrThrow();
    return Number(n);
  };

  const rider = await trx
    .selectFrom('athlete')
    .leftJoin('athlete_username', 'athlete_username.athlete_id', 'athlete.id')
    .select([
      'athlete.id',
      'athlete.display_name',
      STATE.as('state'),
      'athlete.created_at',
      'athlete.joined_by',
      'athlete.adult_confirmed_at',
      'athlete.health_data_consented_at',
      'athlete.health_data_consent_version',
      'athlete_username.username',
    ])
    .where('athlete.id', '=', id)
    .executeTakeFirstOrThrow();
  const { working } = await trx
    .selectFrom('device_key')
    .select(sql<number>`count(*)`.as('working'))
    .where('athlete_id', '=', id)
    .where('revoked_at', 'is', null)
    .executeTakeFirstOrThrow();
  const { reported, open } = await reportsAbout(trx, id)
    .select([
      sql<number>`count(*)`.as('reported'),
      sql<number>`count(*) filter (where closed_at is null)`.as('open'),
    ])
    .executeTakeFirstOrThrow();
  const { acted } = await actionsAbout(trx, id)
    .select(sql<number>`count(*)`.as('acted'))
    .executeTakeFirstOrThrow();
  // The key is the table's own; its row's number is in the order the keys were added.
  const devices = await trx
    .selectFrom('device_key')
    .select([sql<number>`rowid`.as('id'), 'public_key', 'added_at', 'revoked_at'])
    .where('athlete_id', '=', id)
    .where(sql<boolean>`rowid < ${from('devices')}`)
    .orderBy(sql`rowid`, 'desc')
    .limit(ROWS_SHOWN + 1)
    .execute();
  const earlier = await trx
    .selectFrom('earlier_health_data_consent')
    .select(['id', 'version', 'consented_at', 'superseded_at'])
    .where('athlete_id', '=', id)
    .where('id', '<', from('consents'))
    .orderBy('id', 'desc')
    .limit(ROWS_SHOWN + 1)
    .execute();
  const writeUps = await trx
    .selectFrom('athlete_hosted_consent')
    .select('recorded_at')
    .where('athlete_id', '=', id)
    .executeTakeFirst();
  const tactics = await trx
    .selectFrom('athlete_tactics_consent')
    .select('recorded_at')
    .where('athlete_id', '=', id)
    .executeTakeFirst();
  const reports = await reportsHere
    .leftJoin('athlete as reporter', 'reporter.id', 'report.athlete_id')
    .leftJoin('athlete as closer', 'closer.id', 'report.closed_by_athlete_id')
    .select([
      'report.id',
      'report.created_at',
      'report.athlete_id',
      'report.room_id',
      'report.closed_at',
      'report.closed_by_athlete_id',
      'report.outcome',
      'reporter.display_name as reporter_name',
      'closer.display_name as closer_name',
      sql<
        string | null
      >`case when report.athlete_id is null then null else ${startOf('report.reason')} end`.as(
        'words',
      ),
      sql<
        number | null
      >`case when report.athlete_id is null then null else ${cutOf('report.reason')} end`.as(
        'words_cut',
      ),
    ])
    .execute();
  const appeals = await trx
    .selectFrom('appeal')
    .select([
      'id',
      'filed_at',
      'statement_log_id',
      startOf('grounds').as('grounds'),
      cutOf('grounds').as('grounds_cut'),
      'outcome',
      'decided_at',
      sql<string | null>`${startOf('decision')}`.as('decision'),
      cutOf('decision').as('decision_cut'),
      'moderator_conflict',
    ])
    .where('appellant_athlete_id', '=', id)
    .where('id', '<', from('appeals'))
    .orderBy('id', 'desc')
    .limit(ROWS_SHOWN + 1)
    .execute();
  const actions = await actionsHere
    .leftJoin('athlete as actor', 'actor.id', 'moderation_log.actor_athlete_id')
    .select([
      'moderation_log.id',
      'moderation_log.at',
      'moderation_log.action',
      'moderation_log.actor_athlete_id',
      startOf('moderation_log.reason').as('reason'),
      cutOf('moderation_log.reason').as('reason_cut'),
      sql<number | null>`case when ${itsReport(id)} then moderation_log.report_id end`.as(
        'report_id',
      ),
      'moderation_log.room_id',
      'actor.display_name as actor_name',
    ])
    .execute();
  const log = await trx
    .selectFrom('operator_log')
    .select(['id', 'at', 'source', 'action', 'detail', 'outcome'])
    .where('account_id', '=', id)
    .where('id', '<', from('log'))
    .orderBy('id', 'desc')
    .limit(shownOf('log', query) + 1)
    .execute();

  return {
    rider: {
      id: rider.id,
      displayName: rider.display_name,
      state: rider.state,
      createdAt: rider.created_at,
      joinedBy: rider.joined_by,
      devices: Number(working),
      openReports: Number(open),
      adultConfirmed: rider.adult_confirmed_at !== null,
      username: rider.username,
    },
    storedBytes: await storedBytes(trx, id),
    email: await emailState(trx, id, lookUp.at),
    consents: {
      health:
        rider.health_data_consented_at === null
          ? null
          : { version: rider.health_data_consent_version, at: rider.health_data_consented_at },
      earlierHealth: page(
        earlier,
        ROWS_SHOWN,
        await count('earlier_health_data_consent', 'athlete_id'),
        (row) => ({ version: row.version, at: row.consented_at, replacedAt: row.superseded_at }),
      ),
      writeUpsAt: writeUps?.recorded_at ?? null,
      tacticsAt: tactics?.recorded_at ?? null,
    },
    devices: page(devices, ROWS_SHOWN, await count('device_key', 'athlete_id'), (row) => ({
      publicKey: row.public_key,
      addedAt: row.added_at,
      revokedAt: row.revoked_at,
    })),
    reports: page(reports, ROWS_SHOWN, Number(reported), (row) => ({
      id: row.id,
      at: row.created_at,
      by:
        row.athlete_id === null
          ? null
          : {
              ...account(row.athlete_id, row.reporter_name),
              words: excerpt(row.words ?? '', row.words_cut),
            },
      roomId: row.room_id,
      closed:
        row.closed_at === null
          ? null
          : {
              at: row.closed_at,
              by:
                row.closed_by_athlete_id === null
                  ? null
                  : account(row.closed_by_athlete_id, row.closer_name),
              outcome: row.outcome,
            },
    })),
    appeals: page(appeals, ROWS_SHOWN, await count('appeal', 'appellant_athlete_id'), (row) => ({
      id: row.id,
      at: row.filed_at,
      about: row.statement_log_id,
      grounds: excerpt(row.grounds, row.grounds_cut),
      decided:
        row.decided_at === null
          ? null
          : {
              at: row.decided_at,
              outcome: row.outcome,
              answer: row.decision === null ? null : excerpt(row.decision, row.decision_cut),
              sameModerator: row.moderator_conflict === 1,
            },
    })),
    actions: page(actions, ROWS_SHOWN, Number(acted), (row) => ({
      id: row.id,
      at: row.at,
      action: row.action,
      by: account(row.actor_athlete_id, row.actor_name),
      reason: excerpt(row.reason, row.reason_cut),
      reportId: row.report_id,
      roomId: row.room_id,
    })),
    log: page(log, shownOf('log', query), await count('operator_log', 'account_id'), (row) => ({
      id: row.id,
      at: row.at,
      source: row.source,
      action: row.action,
      detail: row.detail,
      outcome: row.outcome,
    })),
  };
}
