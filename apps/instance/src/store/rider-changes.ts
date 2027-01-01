// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **What the owner's pages change about one rider** (#5119, ADR 0130 D-6): the
 * account's sessions ended, or one of its devices revoked; and what the page
 * to suspend the account, or to lift that, reads first. The suspension itself
 * is the moderation routes' (`moderation/moderation.ts` §`act`).
 *
 * As in `one-rider.ts`, the owner and the passkey's answer are asked in the
 * transaction that reads and changes, every query filters on the account, and
 * a change and its entry are written together or not at all.
 *
 * ⚠️ **The owner's own account is refused here** (ADR 0132 D-6), and not on
 * the page alone: a revoked device of theirs would shut them out of the pages.
 */

import { sql, type Transaction } from 'kysely';

import {
  entryOf,
  noteShown,
  ownerIn,
  passkeyAnswered,
  RIDERS_AN_ANSWER,
  STATE,
  type AppendEntry,
  type LookUp,
  type RiderState,
} from './rider-admin.ts';
import type { InstanceDatabase } from './schema.ts';

/** Why the owner ends sessions or revokes a device (ADR 0130 D-6): the operator log keeps the word. */
export const CHANGE_REASONS = ['rider_asked', 'device_lost', 'account_misused', 'other'] as const;
export type ChangeReason = (typeof CHANGE_REASONS)[number];

/** What the page to suspend an account shows: enough to know that it is the right one, and no more. */
export interface RiderToDecide {
  readonly id: string;
  readonly displayName: string;
  readonly state: RiderState;
  /** The open report about the rider that the decision answers, or `null`. */
  readonly reportId: number | null;
}

/** What {@link endRiderSessions} or {@link revokeRiderDevice} did; for anything but `ended`, nothing. */
export type RiderChangeOutcome =
  | { readonly ended: number }
  | 'unknown'
  | 'ask'
  /** The owner's own account. */
  | 'own'
  /** The account has no such device that works. */
  | 'no_device'
  | 'last_device';

/** `sql-store.ts` §`revokeKeyIn`, by the operator. */
export type RevokeKey = (
  trx: Transaction<InstanceDatabase>,
  id: string,
  publicKey: string,
  at: number,
  heldSince: number,
) => Promise<void>;

/**
 * The page to suspend `id`, or to lift that. Its entry, and the one rider it
 * counts, are those of the rider's own page.
 *
 * ⚠️ It answers `'ask'` one look-up sooner than a page does, where this one
 * would use the passkey's answer up: the form it holds could not be sent then,
 * and what somebody typed in it would be lost.
 */
export async function riderToDecide(
  trx: Transaction<InstanceDatabase>,
  append: AppendEntry,
  lookUp: LookUp,
  id: string,
  reportId: number | null,
): Promise<RiderToDecide | 'unknown' | 'no_report' | 'ask'> {
  await ownerIn(trx, lookUp.owner);
  if (!(await passkeyAnswered(trx, lookUp))) return 'ask';
  const session = await trx
    .selectFrom('admin_session')
    .select('riders_shown')
    .where('token_sha256', '=', lookUp.tokenSha256)
    .executeTakeFirstOrThrow();
  if (session.riders_shown + 1 >= RIDERS_AN_ANSWER) return 'ask';
  if ((await stateOf(trx, id)) === undefined) {
    await append(trx, entryOf(lookUp, 'rider_opened'), 'refused', null);
    return 'unknown';
  }
  if (reportId !== null) {
    const report = await trx
      .selectFrom('report')
      .select('id')
      .where('id', '=', reportId)
      .where('target_athlete_id', '=', id)
      .where('closed_at', 'is', null)
      .executeTakeFirst();
    if (report === undefined) {
      await append(trx, entryOf(lookUp, 'rider_opened'), 'refused', null, id);
      return 'no_report';
    }
  }
  await append(trx, entryOf(lookUp, 'rider_opened'), 'done', 'shown=1', id);
  await noteShown(trx, append, lookUp, 1);
  const rider = await trx
    .selectFrom('athlete')
    .select(['id', 'display_name', STATE.as('state')])
    .where('id', '=', id)
    .executeTakeFirstOrThrow();
  return { id: rider.id, displayName: rider.display_name, state: rider.state, reportId };
}

/** Whether there is such an account, by its state. */
async function stateOf(
  trx: Transaction<InstanceDatabase>,
  id: string,
): Promise<RiderState | undefined> {
  const found = await trx
    .selectFrom('athlete')
    .select(STATE.as('state'))
    .where('id', '=', id)
    .executeTakeFirst();
  return found?.state;
}

/** What refuses either change, with its entry; or `undefined`, and nothing is written yet. */
async function refused(
  trx: Transaction<InstanceDatabase>,
  append: AppendEntry,
  lookUp: LookUp,
  action: 'rider_sessions_ended' | 'rider_device_revoked',
  id: string,
  why: ChangeReason,
): Promise<'unknown' | 'ask' | 'own' | undefined> {
  await ownerIn(trx, lookUp.owner);
  if (!(await passkeyAnswered(trx, lookUp))) return 'ask';
  if ((await stateOf(trx, id)) === undefined) {
    await append(trx, entryOf(lookUp, action), 'refused', why);
    return 'unknown';
  }
  if (id !== lookUp.owner.athleteId) return undefined;
  await append(trx, entryOf(lookUp, action), 'refused', why, id);
  return 'own';
}

const liveSessions = (trx: Transaction<InstanceDatabase>, id: string, at: number) =>
  trx
    .selectFrom('session')
    .select(sql<number>`count(*)`.as('n'))
    .where('athlete_id', '=', id)
    .where('revoked_at', 'is', null)
    .where('expires_at', '>', at);

/** Every session of the account ended. A device that holds a key signs in again by itself. */
export async function endRiderSessions(
  trx: Transaction<InstanceDatabase>,
  append: AppendEntry,
  lookUp: LookUp,
  id: string,
  why: ChangeReason,
): Promise<RiderChangeOutcome> {
  const no = await refused(trx, append, lookUp, 'rider_sessions_ended', id, why);
  if (no !== undefined) return no;
  const ended = Number((await liveSessions(trx, id, lookUp.at).executeTakeFirstOrThrow()).n);
  await trx
    .updateTable('session')
    .set({ revoked_at: lookUp.at })
    .where('athlete_id', '=', id)
    .where('revoked_at', 'is', null)
    .execute();
  const detail = `${why},ended=${String(ended)}`;
  await append(trx, entryOf(lookUp, 'rider_sessions_ended'), 'done', detail, id);
  return { ended };
}

/**
 * One device of the account revoked, as the rider's own *Revoke* does it, and
 * the rider's list of account changes says that the operator did.
 *
 * ⚠️ The devices that work are counted here, in the transaction that revokes:
 * of two revocations of the last two at once, the second finds one left.
 */
export async function revokeRiderDevice(
  trx: Transaction<InstanceDatabase>,
  append: AppendEntry,
  revokeKey: RevokeKey,
  lookUp: LookUp,
  id: string,
  device: { readonly publicKey: string; readonly heldSince: number },
  why: ChangeReason,
): Promise<RiderChangeOutcome> {
  const no = await refused(trx, append, lookUp, 'rider_device_revoked', id, why);
  if (no !== undefined) return no;
  const working = await trx
    .selectFrom('device_key')
    .select('public_key')
    .where('athlete_id', '=', id)
    .where('revoked_at', 'is', null)
    .execute();
  const there = working.some((each) => each.public_key === device.publicKey);
  if (!there || working.length === 1) {
    await append(trx, entryOf(lookUp, 'rider_device_revoked'), 'refused', why, id);
    return there ? 'last_device' : 'no_device';
  }
  const { n } = await liveSessions(trx, id, lookUp.at)
    .where('device_key', '=', device.publicKey)
    .executeTakeFirstOrThrow();
  await revokeKey(trx, id, device.publicKey, lookUp.at, device.heldSince);
  const detail = `${why},ended=${String(n)}`;
  await append(trx, entryOf(lookUp, 'rider_device_revoked'), 'done', detail, id);
  return { ended: Number(n) };
}
