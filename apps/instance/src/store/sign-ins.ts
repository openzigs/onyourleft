// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **The record of each sign-in** (#5122, ADR 0130 D-3, D-4): when, how, by
 * which of the account's keys, from which kind of device and from which
 * country. Written only where the operator turned it on
 * (`OYL_INSTANCE_SIGN_IN_RECORDS`), and cleared after 90 days whatever the
 * setting says then. `sql-store.ts` runs each function here in a transaction.
 *
 * ⚠️ **Nothing here takes an internet address**, so that nothing here can
 * keep one: a country has been worked out, and the address dropped, before the
 * store is called (`auth/sign-in-origin.ts`).
 *
 * ⚠️ **It is not a record of who rode, or of who used the app, each day.** One
 * sign-in lasts up to 30 days. No page may say "last seen" or "active".
 *
 * ## A flood is bounded, and hides nothing
 *
 * {@link CAPPED_KINDS} have at most {@link CAPPED_ROWS_A_DAY} rows a day for
 * an account, a refusal at most one an hour for each reason, and a way out at
 * most one an hour for each key. Past that only the hour's `past_limit` grows.
 * Every other kind is always written: a day filled with renewals must not hide
 * the new device behind them, and neither may a way out taken first. For the
 * same reason whether a device is new is read here, from the account's own
 * change log, and is not the caller's to say.
 */

import { sql, type Transaction } from 'kysely';

import type { InstanceDatabase } from './schema.ts';

/** How a sign-in came about. */
export const SIGN_IN_KINDS = [
  'new_account',
  'new_device',
  'recovery_code',
  'mailed_code',
  'known_device',
  'renewed',
  'way_out',
  'refused',
] as const;
export type SignInKind = (typeof SIGN_IN_KINDS)[number];

/** Why a key the account holds was refused. */
export type SignInRefusal = 'key_revoked' | 'suspended' | 'registration_refused';

/** What a device says it is (`auth/sign-in-origin.ts`): a claim, and no more. */
export type SignInDevice = 'android_app' | 'ios_app' | 'browser' | 'unknown';

/**
 * What is counted by the hour and gets no row: the first four prove no key, so
 * they belong to no account, and the last is what an account's limits left out.
 */
export const SIGN_IN_COUNTS = [
  'bad_signature',
  'challenge',
  'registration_closed',
  'unknown_key',
  'past_limit',
] as const;
export type SignInCount = (typeof SIGN_IN_COUNTS)[number];

/** How long a record and a count are kept, in seconds: 90 days. */
export const SIGN_IN_KEPT_SECONDS = 90 * 24 * 60 * 60;

/** The kinds {@link CAPPED_ROWS_A_DAY} is for, together. */
export const CAPPED_KINDS = ['known_device', 'renewed', 'refused'] as const;
export const CAPPED_ROWS_A_DAY = 50;
const DAY_SECONDS = 24 * 60 * 60;
const HOUR_SECONDS = 60 * 60;

/** What every record says, whatever came of the sign-in. */
export interface SignInOrigin {
  readonly device: SignInDevice;
  /** Two capital letters, or `unknown`. */
  readonly country: string;
}

/** A sign-in that opens a session, as its caller knows it. */
export interface OpenedSignIn extends SignInOrigin {
  /** `known_device` and `renewed` are what it is unless the key is new ({@link recordSignIn}). */
  readonly kind: 'new_account' | 'known_device' | 'renewed' | 'way_out';
  /** Unix seconds. */
  readonly at: number;
}

/** A sign-in refused to a device that proved a key the account holds. */
export interface RefusedSignIn extends SignInOrigin {
  readonly athleteId: string;
  readonly deviceKey: string;
  readonly why: SignInRefusal;
  /** Unix seconds. */
  readonly at: number;
}

/** One record, as it is read. */
export interface SignInRecord extends SignInOrigin {
  readonly id: number;
  readonly athleteId: string;
  /** Unix seconds. */
  readonly at: number;
  readonly kind: SignInKind;
  readonly why: SignInRefusal | null;
  readonly deviceKey: string;
}

/** What the key's first session is, by how the key was added. */
const FIRST_SESSION: Readonly<Record<string, 'new_device' | 'recovery_code' | 'mailed_code'>> = {
  link_code: 'new_device',
  recovery_code: 'recovery_code',
  email_token: 'mailed_code',
};

/** One more of `reason` in the hour of `at`. */
export async function countSignIn(
  trx: Transaction<InstanceDatabase>,
  reason: SignInCount,
  at: number,
): Promise<void> {
  await trx
    .insertInto('sign_in_count')
    .values({ hour: at - (at % HOUR_SECONDS), reason, count: 1 })
    .onConflict((conflict) =>
      conflict.columns(['hour', 'reason']).doUpdateSet({
        count: sql<number>`sign_in_count.count + 1`,
      }),
    )
    .execute();
}

/** Whether the account has its day's rows of {@link CAPPED_KINDS}. */
async function dayIsFull(
  trx: Transaction<InstanceDatabase>,
  athleteId: string,
  at: number,
): Promise<boolean> {
  const { n } = await trx
    .selectFrom('sign_in')
    .select(sql<number>`count(*)`.as('n'))
    .where('athlete_id', '=', athleteId)
    .where('at', '>', at - DAY_SECONDS)
    .where('kind', 'in', CAPPED_KINDS)
    .executeTakeFirstOrThrow();
  return Number(n) >= CAPPED_ROWS_A_DAY;
}

/** Whether `kind` has a row of the hour before `at` already, for a key's ways out or an account's refusals. */
async function hourHasOne(
  trx: Transaction<InstanceDatabase>,
  athleteId: string,
  at: number,
  one: { readonly kind: 'way_out'; readonly deviceKey: string } | { readonly why: SignInRefusal },
): Promise<boolean> {
  const rows = trx
    .selectFrom('sign_in')
    .select('id')
    .where('athlete_id', '=', athleteId)
    .where('at', '>', at - HOUR_SECONDS);
  const row = await (
    'why' in one
      ? rows.where('kind', '=', 'refused').where('why', '=', one.why)
      : rows.where('kind', '=', one.kind).where('device_key', '=', one.deviceKey)
  ).executeTakeFirst();
  return row !== undefined;
}

/**
 * What a session of a key the account already held is. ⚠️ A key that has
 * opened none yet is a NEW device, by how it was added, whatever the app
 * said: `renew` is the app's own word, and only a known device's may be left
 * out past the day's rows. A way out is no such session: it can only export or
 * delete, so a key that has had nothing else is still new after it, which
 * `only_way_out` says (ADR 0133). That is set only while the records are on, as
 * they are written: with them off nothing here is kept.
 */
async function kindOf(
  trx: Transaction<InstanceDatabase>,
  athleteId: string,
  deviceKey: string,
  said: OpenedSignIn['kind'],
): Promise<Exclude<SignInKind, 'refused'>> {
  if (said === 'new_account') return said;
  const key = await trx
    .selectFrom('device_key')
    .select(['last_used_at', 'only_way_out'])
    .where('athlete_id', '=', athleteId)
    .where('public_key', '=', deviceKey)
    .executeTakeFirst();
  if (key === undefined || (key.last_used_at !== null && key.only_way_out === 0)) return said;
  if (said === 'way_out') {
    await trx
      .updateTable('device_key')
      .set({ only_way_out: 1 })
      .where('athlete_id', '=', athleteId)
      .where('public_key', '=', deviceKey)
      .execute();
    return said;
  }
  const added = await trx
    .selectFrom('account_change')
    .select('via')
    .where('athlete_id', '=', athleteId)
    .where('subject_key', '=', deviceKey)
    .where('kind', '=', 'key_added')
    .orderBy('id', 'desc')
    .executeTakeFirst();
  // None: a key from before additions were logged. A way this does not know is a new device all the same.
  if (added === undefined) return said;
  return FIRST_SESSION[added.via ?? ''] ?? 'new_device';
}

/**
 * `only_way_out` taken off a key that opens a full session. ⚠️ With the records
 * off too, and after {@link recordSignIn} has read it: a device used for weeks
 * while they were off is no new one when they are on again. Nothing is written
 * where it was not set.
 */
export async function clearOnlyWayOut(
  trx: Transaction<InstanceDatabase>,
  session: { readonly athleteId: string; readonly deviceKey: string },
): Promise<void> {
  await trx
    .updateTable('device_key')
    .set({ only_way_out: 0 })
    .where('athlete_id', '=', session.athleteId)
    .where('public_key', '=', session.deviceKey)
    .where('only_way_out', '=', 1)
    .execute();
}

/**
 * The record of a session that is being opened, in the transaction that opens
 * it. ⚠️ Before `device_key.last_used_at` is moved for it: that is what says
 * whether the key has signed in before.
 */
export async function recordSignIn(
  trx: Transaction<InstanceDatabase>,
  session: { readonly athleteId: string; readonly deviceKey: string },
  signIn: OpenedSignIn,
): Promise<void> {
  const { athleteId, deviceKey } = session;
  const { at, device, country } = signIn;
  const kind = await kindOf(trx, athleteId, deviceKey, signIn.kind);
  const leftOut =
    kind === 'way_out'
      ? await hourHasOne(trx, athleteId, at, { kind, deviceKey })
      : (CAPPED_KINDS as readonly string[]).includes(kind) && (await dayIsFull(trx, athleteId, at));
  if (leftOut) {
    await countSignIn(trx, 'past_limit', at);
    return;
  }
  await trx
    .insertInto('sign_in')
    .values({
      athlete_id: athleteId,
      at,
      kind,
      why: null,
      device_key: deviceKey,
      device_kind: device,
      country,
    })
    .execute();
}

/** The record of a refusal, or one more of the hour's count. */
export async function recordRefusal(
  trx: Transaction<InstanceDatabase>,
  refused: RefusedSignIn,
): Promise<void> {
  const { athleteId, deviceKey, why, at, device, country } = refused;
  const key = await trx
    .selectFrom('device_key')
    .select('public_key')
    .where('athlete_id', '=', athleteId)
    .where('public_key', '=', deviceKey)
    .executeTakeFirst();
  // The account was erased since the refusal was decided: there is nobody to keep it for.
  if (key === undefined) return;
  if ((await hourHasOne(trx, athleteId, at, { why })) || (await dayIsFull(trx, athleteId, at))) {
    await countSignIn(trx, 'past_limit', at);
    return;
  }
  await trx
    .insertInto('sign_in')
    .values({
      athlete_id: athleteId,
      at,
      kind: 'refused',
      why,
      device_key: deviceKey,
      device_kind: device,
      country,
    })
    .execute();
}

/** Every record of one account, oldest first: for that account's own export. */
export async function signInsOf(
  trx: Transaction<InstanceDatabase>,
  athleteId: string,
): Promise<readonly SignInRecord[]> {
  const rows = await trx
    .selectFrom('sign_in')
    .select(['id', 'athlete_id', 'at', 'kind', 'why', 'device_key', 'device_kind', 'country'])
    .where('athlete_id', '=', athleteId)
    .orderBy('id')
    .execute();
  return rows.map((row) => ({
    id: row.id,
    athleteId: row.athlete_id,
    at: row.at,
    kind: row.kind,
    why: row.why,
    deviceKey: row.device_key,
    device: row.device_kind,
    country: row.country,
  }));
}

/** Whether {@link clearSignIns} would clear anything at `at`. */
export async function signInsAreDue(
  trx: Transaction<InstanceDatabase>,
  at: number,
): Promise<boolean> {
  const { due } = await trx
    .selectNoFrom(
      sql<number>`exists (select 1 from sign_in where at <= ${at - SIGN_IN_KEPT_SECONDS})
        or exists (select 1 from sign_in_count where hour <= ${at - SIGN_IN_KEPT_SECONDS})`.as(
        'due',
      ),
    )
    .executeTakeFirstOrThrow();
  return Number(due) === 1;
}

/** Every record and count that is {@link SIGN_IN_KEPT_SECONDS} old at `at` deleted. */
export async function clearSignIns(trx: Transaction<InstanceDatabase>, at: number): Promise<void> {
  const before = at - SIGN_IN_KEPT_SECONDS;
  await trx.deleteFrom('sign_in').where('at', '<=', before).execute();
  await trx.deleteFrom('sign_in_count').where('hour', '<=', before).execute();
}

/**
 * Every session that is over deleted: signed out, revoked or run out, a
 * rider's and an admin page's. Nothing is read from one again, and its row
 * says which device signed in when (#5122, ADR 0130 D-5).
 *
 * ⚠️ But not `inUse`: a rider whose session only ran out rides on in the room
 * they are in, and the room asks after that session until they leave
 * (`auth/room-sessions.ts`).
 */
export async function clearEndedSessions(
  trx: Transaction<InstanceDatabase>,
  at: number,
  inUse: readonly string[],
  adminIdleSeconds: number,
): Promise<void> {
  await trx
    .deleteFrom('session')
    .where((row) => row.or([row('revoked_at', 'is not', null), row('expires_at', '<=', at)]))
    // One parameter however many there are: SQLite bounds a statement's.
    .where(
      'token_sha256',
      'not in',
      sql<string>`(select value from json_each(${JSON.stringify(inUse)}))`,
    )
    .execute();
  await trx
    .deleteFrom('admin_session')
    .where((row) =>
      row.or([row('expires_at', '<=', at), row('last_seen_at', '<=', at - adminIdleSeconds)]),
    )
    .execute();
}
