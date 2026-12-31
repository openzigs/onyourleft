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
 * ## The day's count
 *
 * How many riders the look-ups of the last day showed is added up from the
 * log's own entries, over every session, so that neither a restart nor a new
 * sign-in starts it again. A rider shown twice counts twice: a list's entry
 * says how many it showed and not whom. At each of {@link LOOK_UP_STOPS} an
 * entry says so, which is what the owner's phone is told of, and the session
 * that reached it is asked for its passkey before it reads any more.
 */

import { sql, type Transaction } from 'kysely';

import type { AdminSource, OperatorAction, OperatorEntry, OperatorOutcome } from './sql-store.ts';
import type { InstanceDatabase } from './schema.ts';

/** How many riders a page of the list shows. */
export const RIDERS_SHOWN = 50;

/** The look-ups a day's count goes back over, in seconds. */
export const LOOK_UP_WINDOW_SECONDS = 24 * 60 * 60;

/** How many riders shown in a day stop a session until its passkey answers, and the word each is logged with. */
export const LOOK_UP_STOPS = [
  { riders: 200, word: 'reached_200' },
  { riders: 1_000, word: 'reached_1000' },
  { riders: 5_000, word: 'reached_5000' },
] as const;

/** The entries whose `shown=` the day's count adds up. */
const COUNTED: readonly OperatorAction[] = ['accounts_listed', 'rooms_listed', 'riders_listed'];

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
  /** Whether the day's count stops the session: only with the pages about riders switched on. */
  readonly stops: boolean;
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
) => Promise<unknown>;

/**
 * The owner again, in the transaction that reads: the account holds the key
 * that makes it the owner's, unrevoked, and is active. Whether that key IS the
 * owner's is the caller's to say (`admin.ts` §`ownerNow`).
 */
async function ownerIn(trx: Transaction<InstanceDatabase>, owner: RiderOwner): Promise<void> {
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

const entryOf = (lookUp: LookUp, action: OperatorAction): OperatorEntry => ({
  actor: { source: lookUp.source, athleteId: lookUp.owner.athleteId },
  action,
  at: lookUp.at,
});

/** The entry of a look-up that shows `shown` riders, and what the day's count then does. */
export async function logListing(
  trx: Transaction<InstanceDatabase>,
  append: AppendEntry,
  lookUp: LookUp,
  action: 'accounts_listed' | 'rooms_listed' | 'riders_listed',
  shown: number,
  words: readonly ('searched' | 'filtered')[] = [],
): Promise<void> {
  const parts = [`shown=${String(shown)}`, ...words, ...(lookUp.outside ? ['outside'] : [])];
  await append(trx, entryOf(lookUp, action), 'done', parts.join(','));
  if (lookUp.stops) await stopAtTheDaysCount(trx, append, lookUp);
}

/** One entry for each stop the day's count has reached and no entry of the day says yet. */
async function stopAtTheDaysCount(
  trx: Transaction<InstanceDatabase>,
  append: AppendEntry,
  lookUp: LookUp,
): Promise<void> {
  const since = lookUp.at - LOOK_UP_WINDOW_SECONDS;
  // `shown=` is written first (above), and a cast reads the digits after it up to the comma.
  const counted = await trx
    .selectFrom('operator_log')
    .select(sql<number>`coalesce(sum(cast(substr(detail, 7) as integer)), 0)`.as('n'))
    .where('action', 'in', COUNTED)
    .where('at', '>', since)
    .where('outcome', '=', 'done')
    .executeTakeFirstOrThrow();
  const reached = LOOK_UP_STOPS.filter(({ riders }) => Number(counted.n) >= riders);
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
  const news = reached.filter(({ word }) => !said.has(word));
  if (news.length === 0) return;
  for (const { word } of news) await append(trx, entryOf(lookUp, 'riders_shown'), 'done', word);
  await trx
    .updateTable('admin_session')
    .set({ passkey_answered_at: null })
    .where('token_sha256', '=', lookUp.tokenSha256)
    .execute();
}

const STATE = sql<RiderState>`case
  when athlete.suspended_at is not null then 'suspended'
  when athlete.registration_state = 'pending' then 'waiting'
  when athlete.registration_state = 'refused' then 'refused'
  else 'active' end`;

/** `words` as a `like` pattern: its own wildcards are letters. */
const containing = (words: string): string => `%${words.replace(/[\\%_]/g, '\\$&')}%`;

/**
 * One page of the riders `query` asks for, or `'gone'` when the account the
 * page would go on from is there no more.
 */
export async function ridersPage(
  trx: Transaction<InstanceDatabase>,
  append: AppendEntry,
  lookUp: LookUp,
  query: RidersQuery,
): Promise<RidersPage | 'gone'> {
  await ownerIn(trx, lookUp.owner);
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
    .select(
      sql<number>`(select count(*) from device_key
        where device_key.athlete_id = athlete.id and device_key.revoked_at is null)`.as('devices'),
    )
    .select(
      sql<number>`(select count(*) from report
        where report.target_athlete_id = athlete.id and report.closed_at is null)`.as(
        'open_reports',
      ),
    )
    .where(matching)
    .where(further)
    .orderBy(sort === 'name' ? sql`athlete.display_name collate nocase` : sql`created_at desc`)
    .orderBy('athlete.id')
    .limit(RIDERS_SHOWN)
    .execute();
  return {
    riders: rows.map((row) => ({
      id: row.id,
      displayName: row.display_name,
      state: row.state,
      createdAt: row.created_at,
      joinedBy: row.joined_by,
      devices: Number(row.devices),
      openReports: Number(row.open_reports),
      adultConfirmed: row.adult_confirmed_at !== null,
    })),
    total,
    next: left > RIDERS_SHOWN ? (rows.at(-1)?.id ?? null) : null,
  };
}
