// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **What the owner's Sign-ins page reads** (#5122, ADR 0130 D-7), by the rules
 * at the top of `rider-admin.ts`: the owner is checked again here, the
 * passkey's answer is read and the entry written in the transaction that reads
 * the riders, and every read names its columns.
 *
 * ⚠️ It answers for no one account: nothing here takes an account's id, adds
 * sign-ins up by rider or by day, or says which of an account's keys signed
 * in. An admin sign-in is read from the operator log, where it is kept: with
 * `audit.ts`, this is the only read there that answers `passkey_id`.
 */

import { sql, type RawBuilder, type Transaction } from 'kysely';

import {
  logListing,
  ownerIn,
  passkeyAnswered,
  type AppendEntry,
  type LookUp,
} from './rider-admin.ts';
import type { InstanceDatabase } from './schema.ts';
import {
  SIGN_IN_KEPT_SECONDS,
  type SignInCount,
  type SignInDevice,
  type SignInKind,
  type SignInRefusal,
} from './sign-ins.ts';

/** How many sign-ins a page shows, and how many lines of failures. */
export const SIGN_INS_SHOWN = 50;

/** Whose sign-ins: riders', or those to the admin pages. */
export const SIGN_IN_WHO = ['riders', 'admins'] as const;
export type SignInWho = (typeof SIGN_IN_WHO)[number];

/** The last sign-in of the page before. */
export interface SignInPlace {
  /** Unix seconds. */
  readonly at: number;
  readonly who: SignInWho;
  readonly id: number;
}

export interface SignInsQuery {
  /** Unix seconds: the first asked for, and the first after them; `null` for no end. */
  readonly from: number | null;
  readonly until: number | null;
  /** An admin sign-in is of no kind and from no country, so either filter leaves them out. */
  readonly kind: SignInKind | null;
  readonly country: string | null;
  readonly who: SignInWho | null;
  readonly after: SignInPlace | null;
}

export type ListedSignIn =
  | {
      readonly who: 'riders';
      readonly id: number;
      /** Unix seconds. */
      readonly at: number;
      readonly accountId: string;
      readonly displayName: string;
      readonly kind: SignInKind;
      readonly why: SignInRefusal | null;
      readonly device: SignInDevice;
      readonly country: string;
    }
  | {
      readonly who: 'admins';
      readonly id: number;
      readonly at: number;
      /** The log's own word for how. */
      readonly how: string | null;
      /** The passkey's id as the Passkeys page lists it; `null` for a code, or an entry that kept none. */
      readonly passkeyId: string | null;
    };

/** How many sign-ins failed for `reason` in the hour that began at `hour`, and belong to no account. */
export interface FailedSignIns {
  /** Unix seconds. */
  readonly hour: number;
  readonly reason: SignInCount;
  readonly count: number;
}

export interface SignInsPage {
  readonly signIns: readonly ListedSignIn[];
  /** Whether a rider's sign-in of the last 90 days is kept, whatever was asked for. */
  readonly ridersKept: boolean;
  /** How many match in all. */
  readonly total: number;
  readonly next: SignInPlace | null;
  /** The newest hours of failures between the two dates, on the first page alone. */
  readonly failures: readonly FailedSignIns[];
  /** How many lines of them there are in all. */
  readonly failureLines: number;
}

interface Row {
  readonly who: SignInWho;
  readonly id: number;
  readonly at: number;
  readonly account_id: string | null;
  readonly display_name: string | null;
  readonly kind: SignInKind | null;
  readonly why: SignInRefusal | null;
  readonly device_kind: SignInDevice | null;
  readonly country: string | null;
  readonly how: string | null;
  readonly passkey_id: string | null;
}

/**
 * One page of the sign-ins `query` asks for, newest first; or `'ask'`, with
 * nothing read or written, when the session's passkey has to answer first.
 */
export async function signInsPage(
  trx: Transaction<InstanceDatabase>,
  append: AppendEntry,
  lookUp: LookUp,
  query: SignInsQuery,
): Promise<SignInsPage | 'ask'> {
  await ownerIn(trx, lookUp.owner);
  if (!(await passkeyAnswered(trx, lookUp))) return 'ask';
  const { from, until, kind, country, who, after } = query;
  // No older than the records are kept, by the minute and not by the last clearing.
  const since = Math.max(from ?? 0, lookUp.at - SIGN_IN_KEPT_SECONDS + 1);
  const between = (at: string): RawBuilder<unknown> =>
    sql`${sql.ref(at)} >= ${since} and (${until} is null or ${sql.ref(at)} < ${until})`;
  const matching = sql`(
    select 'riders' as who, sign_in.id as id, sign_in.at as at,
      sign_in.athlete_id as account_id, sign_in.kind as kind, sign_in.why as why,
      sign_in.device_kind as device_kind, sign_in.country as country,
      null as how, null as passkey_id
    from sign_in
    where ${between('sign_in.at')}
      and (${kind} is null or sign_in.kind = ${kind})
      and (${country} is null or sign_in.country = ${country})
      and ${who} is not 'admins'
    union all
    select 'admins', operator_log.id, operator_log.at,
      null, null, null, null, null,
      operator_log.detail, operator_log.passkey_id
    from operator_log
    where ${between('operator_log.at')}
      and operator_log.action = 'admin_sign_in' and operator_log.outcome = 'done'
      and ${kind} is null and ${country} is null
      and ${who} is not 'riders'
  ) as found`;
  const further =
    after === null
      ? sql`true`
      : sql`(found.at, found.who, found.id) < (${after.at}, ${after.who}, ${after.id})`;
  const newest = sql`order by found.at desc, found.who desc, found.id desc`;
  const counted = await sql<{ total: number; left_over: number; riders: number }>`select
      (select count(*) from ${matching}) as total,
      (select count(*) from ${matching} where ${further}) as left_over,
      (select count(distinct account_id) from
        (select found.account_id from ${matching} where ${further} ${newest} limit ${SIGN_INS_SHOWN})
      ) as riders`.execute(trx);
  const { total = 0, left_over: left = 0, riders = 0 } = counted.rows[0] ?? {};
  const filtered =
    from !== null || until !== null || kind !== null || country !== null || who !== null;
  await logListing(
    trx,
    append,
    lookUp,
    'sign_ins_listed',
    Number(riders),
    filtered ? ['filtered'] : [],
  );
  const { rows } = await sql<Row>`select found.who, found.id, found.at, found.account_id,
      athlete.display_name, found.kind, found.why, found.device_kind, found.country,
      found.how, found.passkey_id
    from ${matching} left join athlete on athlete.id = found.account_id
    where ${further} ${newest} limit ${SIGN_INS_SHOWN}`.execute(trx);
  const kept = await trx
    .selectFrom('sign_in')
    .select('id')
    .where('at', '>', lookUp.at - SIGN_IN_KEPT_SECONDS)
    .limit(1)
    .executeTakeFirst();
  const last = rows.at(-1);
  const failed = trx
    .selectFrom('sign_in_count')
    // The hour the first moment asked for is in, whole.
    .where('hour', '>=', since - (since % (60 * 60)))
    .where(sql<boolean>`(${until} is null or hour < ${until})`);
  const failures =
    after !== null || who === 'admins'
      ? { lines: 0, rows: [] }
      : {
          lines: Number(
            (await failed.select(sql<number>`count(*)`.as('n')).executeTakeFirstOrThrow()).n,
          ),
          rows: await failed
            .select(['hour', 'reason', 'count'])
            .orderBy('hour', 'desc')
            .orderBy('reason')
            .limit(SIGN_INS_SHOWN)
            .execute(),
        };
  return {
    signIns: rows.map(listed),
    ridersKept: kept !== undefined,
    total: Number(total),
    next:
      Number(left) > SIGN_INS_SHOWN && last !== undefined
        ? { at: last.at, who: last.who, id: last.id }
        : null,
    failures: failures.rows,
    failureLines: failures.lines,
  };
}

function listed(row: Row): ListedSignIn {
  const { id, at } = row;
  if (row.who === 'admins') {
    return { who: 'admins', id, at, how: row.how, passkeyId: row.passkey_id };
  }
  const { account_id, display_name, kind, device_kind, country } = row;
  if (
    account_id === null ||
    display_name === null ||
    kind === null ||
    device_kind === null ||
    country === null
  ) {
    throw new Error('A sign-in record without its account.');
  }
  return {
    who: 'riders',
    id,
    at,
    accountId: account_id,
    displayName: display_name,
    kind,
    why: row.why,
    device: device_kind,
    country,
  };
}
