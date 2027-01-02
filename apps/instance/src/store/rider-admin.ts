// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **What the owner's pages about riders read, and the entry each look-up
 * leaves** (#5119, ADR 0130 D-6, D-7). `sql-store.ts` runs each function here
 * in a transaction of its own.
 *
 * - The entry is written BEFORE a row about a rider is read, in the same
 *   transaction: what cannot be logged is not read, and a read that fails
 *   leaves no entry of a page nobody was shown. The one thing asked first is
 *   how many rows there will be, which the entry holds.
 * - The owner is checked again here, where the data is read, so that a mistake
 *   in the dispatcher is not enough ({@link ownerIn}).
 * - Every read names its columns. None is of a ride, a place or a health table.
 * - An error thrown here holds no search, name or id: SQLite's own messages
 *   name columns, and a log line keeps an error's NAME alone (`log.ts`).
 *
 * ## What one answer of the passkey can show
 *
 * Each session holds how many riders it has shown since its passkey last
 * answered (migration `operator-log-account`). A look-up reads that answer in
 * the transaction that shows the riders ({@link passkeyAnswered}), and the one
 * that brings the number to {@link RIDERS_AN_ANSWER} takes the answer away in
 * the same transaction. So look-ups sent together are counted one after the
 * other, and none after that one shows anybody. The most one answer can show
 * is therefore {@link RIDERS_AN_ANSWER} - 1 and one page more: 249 on Riders
 * and Sign-ins, whose pages are at most {@link RIDERS_SHOWN} riders, and 209 on Accounts, whose page
 * holds ten who wait (`admin/pages.ts` §`WAITING_SHOWN`), and 299 on the Audit
 * log, whose 50 entries name two accounts each at most. Rooms is one page,
 * however many are riding.
 *
 * ## The day's count
 *
 * How many riders the look-ups of the last day showed is added up from the
 * log's own entries, over every session, so that neither a restart nor a new
 * sign-in starts it again. A rider shown twice counts twice, here and above: a
 * list's entry says how many it showed and not whom. One rider opened counts as
 * one (`one-rider.ts`). At each of
 * {@link DAY_COUNTS} an entry says so, once a day, which is what the owner's
 * phone is told of. It stops nobody: the session's own number does.
 */

import { sql, type RawBuilder, type Transaction } from 'kysely';

import type { AdminSource, OperatorAction, OperatorEntry, OperatorOutcome } from './sql-store.ts';
import type { InstanceDatabase } from './schema.ts';

/** How many riders a page of the list shows. */
export const RIDERS_SHOWN = 50;

/**
 * How much of a stored text an admin page reads, in characters: the longest
 * any of them may be today is an appeal's grounds and its answer
 * (`moderation/statements.ts` §`MAXIMUM_APPEAL_GROUNDS_LENGTH`). An entry of
 * the moderation log cannot be changed, and an older one may be longer.
 *
 * ⚠️ It is bounded in the query, so that the rest is never held, and before it
 * is drawn: one character is at most 21 bytes of a page, as `<code>U+10FFFD</code>`.
 * The 50 texts of an Audit log page are therefore 2.1 MB at most, and the 200
 * of a rider's own page (50 reports, 50 appeals with an answer each, 50
 * decisions) 8.4 MB.
 */
export const TEXT_SHOWN = 2000;

/** The start of a stored text, and whether there is more of it. */
export interface Excerpt {
  readonly text: string;
  readonly cut: boolean;
}

/**
 * As many of `column`'s bytes as {@link TEXT_SHOWN} characters can take. In
 * bytes, because SQLite's own `substr` of a text ends at a NUL. The last
 * character may be half there, and is then past the ones {@link excerpt} keeps.
 */
const BYTES_READ = TEXT_SHOWN * 4;
export const startOf = (column: string): RawBuilder<string> =>
  // `substr` of no bytes is NULL. An empty text stays one, and NULL stays NULL.
  sql<string>`iif(${sql.ref(column)} = '', '', cast(substr(cast(${sql.ref(column)} as blob), 1, ${BYTES_READ}) as text))`;
/** Whether {@link startOf} leaves any of `column` out. */
export const cutOf = (column: string): RawBuilder<number> =>
  sql<number>`octet_length(${sql.ref(column)}) > ${BYTES_READ}`;

/** What is shown of what {@link startOf} and {@link cutOf} read. */
export function excerpt(start: string, cut: number | null): Excerpt {
  const characters = [...start];
  return characters.length > TEXT_SHOWN
    ? { text: characters.slice(0, TEXT_SHOWN).join(''), cut: true }
    : { text: start, cut: cut === 1 };
}

/** The look-ups a day's count goes back over, in seconds. */
export const LOOK_UP_WINDOW_SECONDS = 24 * 60 * 60;

/** How many riders a session shows before its passkey has to answer again. The page that asks says it. */
export const RIDERS_AN_ANSWER = 200;

/** The numbers of riders shown in a day that the owner's phone is told of, and the word each is logged with. */
export const DAY_COUNTS = [
  { riders: 200, word: 'reached_200' },
  { riders: 1_000, word: 'reached_1000' },
  { riders: 5_000, word: 'reached_5000' },
] as const;

/** The entries the day's count adds up, each by its `shown=`. */
const COUNTED: readonly OperatorAction[] = [
  'accounts_listed',
  'rooms_listed',
  'riders_listed',
  'sign_ins_listed',
  'rider_opened',
];

/** The owner a page about riders is for: whose session it is, and the key that makes them the owner. */
export interface RiderOwner {
  readonly athleteId: string;
  readonly ownerKey: string;
}

/** One look-up, before it is made. */
export interface LookUp {
  readonly owner: RiderOwner;
  /** The admin session it is made in. */
  readonly tokenSha256: string;
  readonly source: AdminSource;
  /** Unix seconds. */
  readonly at: number;
  /** The browser said the page was not opened from the admin pages (ADR 0130 D-2.8). */
  readonly outside: boolean;
  /** How long a passkey's answer lasts in a session, in seconds. */
  readonly answerLasts: number;
}

/** What a rider's account is, as the pages say it. Suspended before anything else: it is what binds. */
export const RIDER_STATES = ['waiting', 'active', 'suspended', 'refused'] as const;
export type RiderState = (typeof RIDER_STATES)[number];

export const RIDER_SORTS = ['newest', 'name'] as const;
export type RiderSort = (typeof RIDER_SORTS)[number];

/** How an account joined (migration `athlete-joined-by`). */
export type JoinedBy = 'invitation' | 'approval' | 'open';

/** What the owner asked of the list. */
export interface RidersQuery {
  readonly state: RiderState | null;
  readonly sort: RiderSort;
  /** Part of a display name, or a whole account id; `null` for every rider. */
  readonly search: string | null;
  /** The last account of the page before, by its id alone; `null` for the first page. */
  readonly after: string | null;
}

/** One rider as the list shows them (ADR 0130 D-7). */
export interface ListedRider {
  readonly id: string;
  readonly displayName: string;
  readonly state: RiderState;
  /** Unix seconds. */
  readonly createdAt: number;
  /** `null`: not kept. */
  readonly joinedBy: JoinedBy | null;
  /** Keys not revoked. */
  readonly devices: number;
  readonly openReports: number;
  readonly adultConfirmed: boolean;
}

export interface RidersPage {
  readonly riders: readonly ListedRider[];
  /** How many match in all. */
  readonly total: number;
  /** The `after` of the next page, or `null` on the last. */
  readonly next: string | null;
}

/** Thrown where a read about riders is not the owner's. It says nothing of who asked. */
export class NotTheOwnerError extends Error {
  override readonly name = 'NotTheOwnerError';
}

/** `sql-store.ts` §`appendOperatorLog`, its detail checked against the closed vocabulary. */
export type AppendEntry = (
  trx: Transaction<InstanceDatabase>,
  entry: OperatorEntry,
  outcome: OperatorOutcome,
  detail: string | null,
  /** The account an entry about one rider is about, which an account must have. */
  accountId?: string,
) => Promise<unknown>;

/**
 * The owner again, in the transaction that reads: the account holds the key
 * that makes it the owner's, unrevoked, and is active. Whether that key IS the
 * owner's is the caller's to say (`admin.ts` §`ownerNow`).
 */
export async function ownerIn(
  trx: Transaction<InstanceDatabase>,
  owner: RiderOwner,
): Promise<void> {
  const held = await trx
    .selectFrom('device_key')
    .innerJoin('athlete', 'athlete.id', 'device_key.athlete_id')
    .select('athlete.id')
    .where('device_key.public_key', '=', owner.ownerKey)
    .where('device_key.athlete_id', '=', owner.athleteId)
    .where('device_key.revoked_at', 'is', null)
    .where('athlete.suspended_at', 'is', null)
    .where('athlete.registration_state', '=', 'active')
    .executeTakeFirst();
  if (held === undefined) throw new NotTheOwnerError();
}

/**
 * Whether the session's passkey has answered lately enough, and not for a
 * session that has shown its {@link RIDERS_AN_ANSWER} since. ⚠️ Asked in the
 * transaction that shows the riders: a page that asked before it began may
 * have been one of many sent together.
 */
export async function passkeyAnswered(
  trx: Transaction<InstanceDatabase>,
  lookUp: LookUp,
): Promise<boolean> {
  const session = await trx
    .selectFrom('admin_session')
    .select('passkey_answered_at')
    .where('token_sha256', '=', lookUp.tokenSha256)
    .where('athlete_id', '=', lookUp.owner.athleteId)
    .where('owner_key', '=', lookUp.owner.ownerKey)
    .executeTakeFirst();
  const answered = session?.passkey_answered_at ?? null;
  if (answered === null) return false;
  const ago = lookUp.at - answered;
  // A time still to come is a clock set back: it proves nothing.
  return ago >= 0 && ago < lookUp.answerLasts;
}

export const entryOf = (lookUp: LookUp, action: OperatorAction): OperatorEntry => ({
  actor: { source: lookUp.source, athleteId: lookUp.owner.athleteId },
  action,
  at: lookUp.at,
});

/**
 * The entry of a page that shows riders it read through routes of its own
 * (Accounts, Rooms), or `'ask'`, with nothing written: its session's passkey
 * has to answer first, and the page shows nobody.
 */
export async function recordListing(
  trx: Transaction<InstanceDatabase>,
  append: AppendEntry,
  lookUp: LookUp,
  action: 'accounts_listed' | 'rooms_listed',
  shown: number,
): Promise<'logged' | 'ask'> {
  if (!(await passkeyAnswered(trx, lookUp))) return 'ask';
  await logListing(trx, append, lookUp, action, shown);
  return 'logged';
}

/** The entry of a list that shows `shown` riders, and {@link noteShown} after it. */
export async function logListing(
  trx: Transaction<InstanceDatabase>,
  append: AppendEntry,
  lookUp: LookUp,
  action: 'accounts_listed' | 'rooms_listed' | 'riders_listed' | 'sign_ins_listed',
  shown: number,
  words: readonly ('searched' | 'filtered')[] = [],
): Promise<void> {
  const parts = [`shown=${String(shown)}`, ...words, ...(lookUp.outside ? ['outside'] : [])];
  await append(trx, entryOf(lookUp, action), 'done', parts.join(','));
  await noteShown(trx, append, lookUp, shown);
}

/** After a look-up's entry: its session's number, and what the day's count has reached. */
export async function noteShown(
  trx: Transaction<InstanceDatabase>,
  append: AppendEntry,
  lookUp: LookUp,
  shown: number,
): Promise<void> {
  await trx
    .updateTable('admin_session')
    .set({
      riders_shown: sql<number>`riders_shown + ${shown}`,
      passkey_answered_at: sql<
        number | null
      >`case when riders_shown + ${shown} >= ${RIDERS_AN_ANSWER} then null else passkey_answered_at end`,
    })
    .where('token_sha256', '=', lookUp.tokenSha256)
    .execute();
  await noteTheDaysCount(trx, append, lookUp);
}

/** One entry for each number the day's count has reached and no entry of the day says yet. */
async function noteTheDaysCount(
  trx: Transaction<InstanceDatabase>,
  append: AppendEntry,
  lookUp: LookUp,
): Promise<void> {
  const since = lookUp.at - LOOK_UP_WINDOW_SECONDS;
  // `shown=` is written first (above, and in `one-rider.ts`), and a cast reads the digits after it up to the comma.
  const counted = await trx
    .selectFrom('operator_log')
    .select(sql<number>`coalesce(sum(cast(substr(detail, 7) as integer)), 0)`.as('n'))
    .where('action', 'in', COUNTED)
    .where('at', '>', since)
    .where('outcome', '=', 'done')
    .executeTakeFirstOrThrow();
  const reached = DAY_COUNTS.filter(({ riders }) => Number(counted.n) >= riders);
  if (reached.length === 0) return;
  const said = new Set(
    (
      await trx
        .selectFrom('operator_log')
        .select('detail')
        .where('action', '=', 'riders_shown')
        .where('at', '>', since)
        .execute()
    ).map(({ detail }) => detail),
  );
  for (const { word } of reached) {
    if (!said.has(word)) await append(trx, entryOf(lookUp, 'riders_shown'), 'done', word);
  }
}

export const STATE = sql<RiderState>`case
  when athlete.suspended_at is not null then 'suspended'
  when athlete.registration_state = 'pending' then 'waiting'
  when athlete.registration_state = 'refused' then 'refused'
  else 'active' end`;

/** `words` as a `like` pattern: its own wildcards are letters. */
const containing = (words: string): string => `%${words.replace(/[\\%_]/g, '\\$&')}%`;

/**
 * One page of the riders `query` asks for; `'gone'` when the account the page
 * would go on from is there no more; or `'ask'`, with nothing read or written,
 * when the session's passkey has to answer first.
 */
export async function ridersPage(
  trx: Transaction<InstanceDatabase>,
  append: AppendEntry,
  lookUp: LookUp,
  query: RidersQuery,
): Promise<RidersPage | 'gone' | 'ask'> {
  await ownerIn(trx, lookUp.owner);
  if (!(await passkeyAnswered(trx, lookUp))) return 'ask';
  const { state, sort, search, after } = query;
  if (after !== null) {
    const there = await trx
      .selectFrom('athlete')
      .select('id')
      .where('id', '=', after)
      .executeTakeFirst();
    if (there === undefined) {
      await append(trx, entryOf(lookUp, 'riders_listed'), 'refused', null);
      return 'gone';
    }
  }
  const matching = sql<boolean>`(${state} is null or ${STATE} = ${state})
    and (${search} is null or athlete.id = ${search}
      or athlete.display_name like ${containing(search ?? '')} escape '\\')`;
  // The place of the account the last page ended with is read here, by its id: an address
  // that held a name, which a sort by name goes on from, would hold a rider's (ADR 0130 D-2).
  const from = sql`(select ${sql.raw(sort === 'name' ? 'display_name' : 'created_at')} from athlete where id = ${after})`;
  const further =
    after === null
      ? sql<boolean>`true`
      : sort === 'name'
        ? sql<boolean>`(athlete.display_name collate nocase > ${from}
            or (athlete.display_name collate nocase = ${from} and athlete.id > ${after}))`
        : sql<boolean>`(athlete.created_at < ${from}
            or (athlete.created_at = ${from} and athlete.id > ${after}))`;
  const count = async (which: ReturnType<typeof sql<boolean>>): Promise<number> =>
    Number(
      (
        await trx
          .selectFrom('athlete')
          .select(sql<number>`count(*)`.as('n'))
          .where(which)
          .executeTakeFirstOrThrow()
      ).n,
    );
  const total = await count(matching);
  const left = await count(sql<boolean>`(${matching}) and ${further}`);
  await logListing(trx, append, lookUp, 'riders_listed', Math.min(left, RIDERS_SHOWN), [
    ...(search === null ? [] : (['searched'] as const)),
    ...(state === null ? [] : (['filtered'] as const)),
  ]);
  const rows = await trx
    .selectFrom('athlete')
    .select([
      'athlete.id',
      'athlete.display_name',
      STATE.as('state'),
      'athlete.created_at',
      'athlete.joined_by',
      'athlete.adult_confirmed_at',
    ])
    .where(matching)
    .where(further)
    .orderBy(sort === 'name' ? sql`athlete.display_name collate nocase` : sql`created_at desc`)
    .orderBy('athlete.id')
    .limit(RIDERS_SHOWN)
    .execute();
  // Counted for this page's accounts alone: in the query above, SQLite counts for every account before it sorts.
  const ids = rows.map(({ id }) => id);
  const devices = await trx
    .selectFrom('device_key')
    .select(['athlete_id as id', sql<number>`count(*)`.as('n')])
    .where('athlete_id', 'in', ids)
    .where('revoked_at', 'is', null)
    .groupBy('athlete_id')
    .execute();
  const reports = await trx
    .selectFrom('report')
    .select(['target_athlete_id as id', sql<number>`count(*)`.as('n')])
    .where('target_athlete_id', 'in', ids)
    .where('closed_at', 'is', null)
    .groupBy('target_athlete_id')
    .execute();
  const countOf = (counts: readonly { id: string | null; n: number }[], id: string): number =>
    Number(counts.find((each) => each.id === id)?.n ?? 0);
  return {
    riders: rows.map((row) => ({
      id: row.id,
      displayName: row.display_name,
      state: row.state,
      createdAt: row.created_at,
      joinedBy: row.joined_by,
      devices: countOf(devices, row.id),
      openReports: countOf(reports, row.id),
      adultConfirmed: row.adult_confirmed_at !== null,
    })),
    total,
    next: left > RIDERS_SHOWN ? (rows.at(-1)?.id ?? null) : null,
  };
}
