// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **The routes the owner's pages about riders read** (#5119, ADR 0130 D-3, D-7):
 * a table of their own, apart from `routes.ts`.
 *
 * ⚠️ **No request is ever matched to it.** It is in no route table and no
 * `openapi.json`; a sealed request cannot name it; `/admin-data/...` asked
 * over HTTP is a path with no route, on either listener. The admin layer calls
 * it in-process through `handler.ts` §`dispatchRiders`, which admits the admin
 * listener alone. With `OYL_INSTANCE_ADMIN_RIDER_PAGES` off there is none.
 *
 * ⚠️ **It takes nobody's word.** The page has checked all of it before it
 * calls; here the session is read again by its hash, and has to be live, on
 * the admin listener, opened by a passkey that is confirmed and that answered
 * lately; and the caller has to be the owner by the accounts' own rule, which
 * a deputy is not. The store then checks the owner a third time, and that the
 * passkey's answer still holds, where it reads (`rider-admin.ts`). Whatever fails, the answer is `not_found`.
 *
 * An answer here is a fixed code or the page asked for: never what was
 * searched for, a name or an id in an error.
 */

import type { CountryFileUse } from '../auth/country-file.ts';
import { RECOVERY_ADDRESS_HOLD_SECONDS, type Caller } from '../auth/identity.ts';
import { errorResponse } from '../errors.ts';
import { ATHLETE_ID } from '../moderation/moderation.ts';
import { json } from '../route-kit.ts';
import { RIDER_LISTS, type RiderQuery } from '../store/one-rider.ts';
import {
  NotTheOwnerError,
  RIDER_SORTS,
  RIDER_STATES,
  type LookUp,
  type RidersQuery,
  type RiderSort,
  type RiderState,
} from '../store/rider-admin.ts';
import { CHANGE_REASONS, type RiderChangeOutcome } from '../store/rider-changes.ts';
import { SIGN_IN_KINDS } from '../store/sign-ins.ts';
import { SIGN_IN_WHO, type SignInsQuery } from '../store/sign-ins-page.ts';
import type { SqlStore } from '../store/sql-store.ts';
import { auditQueryOf } from './audit-query.ts';

/** The list of riders, and a search in it. */
export const RIDERS_DATA_ROUTE = '/admin-data/riders';

/** The sign-ins of riders and to these pages (#5122). */
export const SIGN_INS_DATA_ROUTE = '/admin-data/sign-ins';

/** One rider, and the same with their email addresses. The id is in the call, never in this path. */
export const RIDER_DATA_ROUTE = '/admin-data/riders/{id}';
export const RIDER_EMAIL_DATA_ROUTE = '/admin-data/riders/{id}/email';

/** The rider the page to suspend an account is about, and the two changes that are no moderation route's (ADR 0130 D-6). */
export const RIDER_DECIDE_DATA_ROUTE = '/admin-data/riders/{id}/decide';
export const RIDER_SESSIONS_DATA_ROUTE = '/admin-data/riders/{id}/end-sessions';
export const RIDER_REVOKE_DATA_ROUTE = '/admin-data/riders/{id}/revoke-device';

/** The operator and the moderation log as one list (#5123). */
export const AUDIT_DATA_ROUTE = '/admin-data/audit';

/** The longest search, in characters. */
export const MAXIMUM_SEARCH_LENGTH = 100;

/** What a page asks with, beside the session's owner: built by the page, never the browser's own. */
export interface RiderCall {
  readonly caller: Caller;
  /** Whether the page was opened from outside the admin pages (ADR 0130 D-2.8). */
  readonly outside: boolean;
  readonly body: Readonly<Record<string, unknown>>;
}

/** The store has read, and written its entry, and the answer could not be made. `cause` says why. */
export class AfterEntryError extends Error {
  override readonly name = 'AfterEntryError';
}

/** The answer of a look-up whose entry is written. */
function afterEntry(answer: () => Response): Response {
  try {
    return answer();
  } catch (error) {
    throw new AfterEntryError(undefined, { cause: error });
  }
}

export interface RiderData {
  answer(method: string, path: string, call: RiderCall): Promise<Response>;
}

export interface RiderDataOptions {
  readonly store: SqlStore;
  /** The owner's device key in force: the setting's, or the claimed one. */
  readonly ownerKey: () => Promise<string | undefined>;
  readonly roleOf: (athleteId: string) => Promise<'owner' | 'deputy' | undefined>;
  /** Unix seconds. */
  readonly now: () => number;
  /** How long a session lives unused, and how long a passkey's answer lasts in it, in seconds. */
  readonly idleSeconds: number;
  readonly readCheckSeconds: number;
  readonly consentsInForce: (athleteId: string) => Promise<ConsentsInForce>;
  /** Whether riders' sign-ins are recorded here now, and which file of countries is in use (#5122). */
  readonly signIns: () => SignInsKept;
}

export interface SignInsKept {
  readonly kept: boolean;
  readonly countries: CountryFileUse;
}

/**
 * Whether a consent the store holds is for what is in use now. Each names a service or a model,
 * and one for another counts for nothing until it is given again.
 */
export interface ConsentsInForce {
  readonly writeUps: boolean;
  readonly tactics: boolean;
}

export const isRiderState = (value: unknown): value is RiderState =>
  (RIDER_STATES as readonly unknown[]).includes(value);
export const isRiderSort = (value: unknown): value is RiderSort =>
  (RIDER_SORTS as readonly unknown[]).includes(value);

const PATHS: ReadonlySet<string> = new Set([
  RIDERS_DATA_ROUTE,
  SIGN_INS_DATA_ROUTE,
  RIDER_DATA_ROUTE,
  RIDER_EMAIL_DATA_ROUTE,
  RIDER_DECIDE_DATA_ROUTE,
  RIDER_SESSIONS_DATA_ROUTE,
  RIDER_REVOKE_DATA_ROUTE,
  AUDIT_DATA_ROUTE,
]);

/** What the list is asked for, or `undefined` when the call is not one of it. */
function queryOf(body: RiderCall['body']): RidersQuery | undefined {
  const { state, sort, search, after } = body;
  if (state !== null && !isRiderState(state)) return undefined;
  if (!isRiderSort(sort)) return undefined;
  if (search !== null) {
    if (typeof search !== 'string' || search === '') return undefined;
    if ([...search].length > MAXIMUM_SEARCH_LENGTH || /\p{Cc}/u.test(search)) return undefined;
  }
  if (after !== null && (typeof after !== 'string' || !ATHLETE_ID.test(after))) return undefined;
  return { state, sort, search, after };
}

const isMoment = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) >= 0;

/** Which sign-ins are asked for, or `undefined` when the call does not ask it rightly. */
function signInsQueryOf(body: RiderCall['body']): SignInsQuery | undefined {
  const { from, until, country, after } = body;
  const kind = body.kind === null ? null : SIGN_IN_KINDS.find((each) => each === body.kind);
  const who = body.who === null ? null : SIGN_IN_WHO.find((each) => each === body.who);
  if (kind === undefined || who === undefined) return undefined;
  if (from !== null && !isMoment(from)) return undefined;
  if (until !== null && !isMoment(until)) return undefined;
  if (country !== null && !(typeof country === 'string' && COUNTRY.test(country))) return undefined;
  const query = { from, until, kind, country, who };
  if (after === null) return { ...query, after };
  if (typeof after !== 'object') return undefined;
  const { at, who: whose, id } = after as Readonly<Record<string, unknown>>;
  const place = SIGN_IN_WHO.find((each) => each === whose);
  if (place === undefined || !isMoment(at) || !isMoment(id)) return undefined;
  return { ...query, after: { at, who: place, id } };
}

/** The list that goes on, and its row, or `undefined` when the call names neither rightly. */
function riderQueryOf({ list, before }: RiderCall['body']): RiderQuery | undefined {
  if (list === null && before === null) return null;
  const known = RIDER_LISTS.find((each) => each === list);
  if (known === undefined || typeof before !== 'number') return undefined;
  if (!Number.isSafeInteger(before) || before < 1) return undefined;
  return { list: known, before };
}

/** A country as a record keeps one. */
const COUNTRY = /^(?:[A-Z]{2}|unknown)$/;

/** A device's key, whole, as the instance keeps one. */
const DEVICE_KEY = /^[0-9a-f]{64}$/;

export function createRiderData(options: RiderDataOptions): RiderData {
  const { store } = options;

  /** Whether the caller is the owner, in a session that may read about riders now. */
  async function mayRead(caller: Caller, at: number): Promise<boolean> {
    const ownerKey = await options.ownerKey();
    if (ownerKey === undefined || caller.deviceKey !== ownerKey) return false;
    const session = await store.findAdminSession(caller.tokenSha256);
    const passkey = session?.passkey ?? null;
    if (session === undefined || passkey === null || session.passkeyAnsweredAt === null) {
      return false;
    }
    const answered = at - session.passkeyAnsweredAt;
    return (
      session.listener === 'loopback' &&
      session.strength === 'passkey' &&
      session.athleteId === caller.athleteId &&
      session.ownerKey === ownerKey &&
      session.expiresAt > at &&
      session.lastSeenAt + options.idleSeconds > at &&
      passkey.ownerKey === ownerKey &&
      passkey.confirmedAt !== null &&
      answered >= 0 &&
      answered < options.readCheckSeconds &&
      (await options.roleOf(caller.athleteId)) === 'owner'
    );
  }

  /** What is not of the rider's record and the page about them needs: which consents hold, and that nobody moderates them. */
  const beside = async (
    id: string,
  ): Promise<{ readonly inForce: ConsentsInForce; readonly moderator: boolean }> => ({
    inForce: await options.consentsInForce(id),
    moderator: (await options.roleOf(id)) !== undefined,
  });

  /** A change's answer. An 'ask' is not_found, as for a page. */
  const changed = (outcome: RiderChangeOutcome): Response => {
    if (outcome === 'ask') return errorResponse('not_found');
    if (outcome === 'unknown') return json({ gone: true }, 410);
    return typeof outcome === 'string' ? json({ refused: outcome }, 409) : json(outcome);
  };

  return {
    async answer(method, path, { caller, outside, body }) {
      if (method !== 'POST' || !PATHS.has(path)) return errorResponse('not_found');
      const at = options.now();
      if (!(await mayRead(caller, at))) return errorResponse('not_found');
      const lookUp: LookUp = {
        owner: { athleteId: caller.athleteId, ownerKey: caller.deviceKey },
        tokenSha256: caller.tokenSha256,
        source: 'admin_loopback',
        at,
        outside,
        answerLasts: options.readCheckSeconds,
      };
      try {
        // An 'ask' below is not_found: the page reads its session again, and asks for the passkey.
        if (path === RIDERS_DATA_ROUTE) {
          const query = queryOf(body);
          if (query === undefined) return errorResponse('validation_failed');
          const page = await store.listRidersForOwner(lookUp, query);
          if (page === 'ask') return errorResponse('not_found');
          return page === 'gone' ? json({ gone: true }, 410) : json({ readAt: at, ...page });
        }
        if (path === SIGN_INS_DATA_ROUTE) {
          const query = signInsQueryOf(body);
          if (query === undefined) return errorResponse('validation_failed');
          const page = await store.listSignInsForOwner(lookUp, query);
          if (page === 'ask') return errorResponse('not_found');
          return afterEntry(() => json({ readAt: at, ...options.signIns(), ...page }));
        }
        if (path === AUDIT_DATA_ROUTE) {
          const query = auditQueryOf(body);
          if (query === undefined) return errorResponse('validation_failed');
          const page = await store.readAuditForOwner(lookUp, query);
          if (page === 'ask') return errorResponse('not_found');
          return afterEntry(() => json({ readAt: at, ...page }));
        }
        const { id } = body;
        if (typeof id !== 'string') return errorResponse('validation_failed');
        if (path === RIDER_EMAIL_DATA_ROUTE) {
          // Here and below, what is in force is asked only once the store has let the page through.
          const shown = await store.showRiderEmailToOwner(lookUp, id);
          if (shown === 'ask') return errorResponse('not_found');
          if (shown === 'unknown') return json({ gone: true }, 410);
          if (shown === 'many') return json({ many: true }, 409);
          return 'wait' in shown
            ? json(shown, 429)
            : json({ readAt: at, ...(await beside(id)), ...shown });
        }
        if (path === RIDER_DECIDE_DATA_ROUTE) {
          const { reportId } = body;
          if (reportId !== null && !(Number.isSafeInteger(reportId) && (reportId as number) > 0)) {
            return errorResponse('validation_failed');
          }
          const rider = await store.readRiderToDecide(lookUp, id, reportId as number | null);
          // Its own answer: the passkey is asked for here while the session's still holds.
          if (rider === 'ask') return json({ ask: true }, 409);
          if (typeof rider === 'string') return json({ gone: rider }, 410);
          return json({ rider, moderator: (await options.roleOf(id)) !== undefined });
        }
        if (path !== RIDER_DATA_ROUTE) {
          const why = CHANGE_REASONS.find((each) => each === body.why);
          if (why === undefined) return errorResponse('validation_failed');
          if (path === RIDER_SESSIONS_DATA_ROUTE) {
            return changed(await store.endRiderSessionsAsOwner(lookUp, id, why));
          }
          const { deviceKey } = body;
          if (typeof deviceKey !== 'string' || !DEVICE_KEY.test(deviceKey)) {
            return errorResponse('validation_failed');
          }
          const device = { publicKey: deviceKey, heldSince: at - RECOVERY_ADDRESS_HOLD_SECONDS };
          return changed(await store.revokeRiderDeviceAsOwner(lookUp, id, device, why));
        }
        const query = riderQueryOf(body);
        if (query === undefined) return errorResponse('validation_failed');
        const record = await store.readRiderForOwner(lookUp, id, query);
        if (record === 'ask') return errorResponse('not_found');
        return record === 'unknown'
          ? json({ gone: true }, 410)
          : json({ readAt: at, ...(await beside(id)), record });
      } catch (error) {
        if (error instanceof NotTheOwnerError) return errorResponse('not_found');
        throw error;
      }
    },
  };
}
