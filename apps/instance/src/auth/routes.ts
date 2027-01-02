// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The identity routes (#772, #773, #774), as entries in the one route table
 * (`routes.ts`), so the specification describes them and the handler is the
 * only thing that dispatches to them.
 *
 * They live under `/v1/`: `docs/architecture.md` §"The instance" puts every
 * route a client calls there from the first, so a breaking change is `/v2/`
 * beside it rather than an edit. #772's diagram names `/auth/…` and
 * `/rooms/{id}/ticket`; these are those paths, versioned.
 *
 * Every route here reads `context.identity` and nothing of the store: the
 * rules are `identity.ts`'s, and a route turns an {@link Outcome} into a
 * response and does nothing else.
 */

import { errorResponse } from '../errors.ts';
import {
  json,
  noContent,
  queryOf,
  type Route,
  type RouteContext,
  type Schema,
} from '../route-kit.ts';
import type { Identity, Outcome } from './identity.ts';
import { signInDevice } from './sign-in-origin.ts';
import type { SignInDevice } from '../store/sign-ins.ts';

function identityOf(context: RouteContext): Identity {
  // The handler answers `unavailable` before calling a route that declares
  // `identity` without one, so this is never reached with none.
  if (context.identity === undefined) throw new Error('identity route called without identity');
  return context.identity;
}

function callerOf(context: RouteContext): NonNullable<RouteContext['caller']> {
  // The handler answers `unauthenticated` before calling an `auth` route without one.
  if (context.caller === undefined) throw new Error('session route called without a caller');
  return context.caller;
}

/** The kind of device a sign-in says it is from: its `Origin`, or its envelope's where it was sealed (#5122). */
const deviceOf = ({ client, request }: RouteContext): SignInDevice =>
  signInDevice(
    client.sealedOrigin === undefined ? request.headers.get('origin') : client.sealedOrigin,
  );

function answer<T>(outcome: Outcome<T>, body: (value: T) => unknown = (value) => value): Response {
  if (outcome.ok) return json(body(outcome.value));
  return errorResponse(
    outcome.code,
    outcome.fields === undefined ? {} : { fields: outcome.fields },
  );
}

const string: Schema = { type: 'string' };
const integer: Schema = { type: 'integer' };
const nullableInteger: Schema = { type: ['integer', 'null'] };

function object(
  properties: Readonly<Record<string, Schema>>,
  required: readonly string[] = Object.keys(properties),
): Schema {
  return { type: 'object', properties, required, additionalProperties: false };
}

/** The five members of `@onyourleft/domain`'s device statement, and the signature over them. */
const STATEMENT_PROPERTIES: Readonly<Record<string, Schema>> = {
  purpose: string,
  instanceOrigin: string,
  nonce: string,
  publicKey: string,
  issuedAt: integer,
  signature: string,
};

const publicAthleteSchema = object({ athleteId: string, displayName: string });

const accountSchema = object({
  athleteId: string,
  displayName: string,
  registrationState: { type: 'string', enum: ['active', 'pending'] },
  adultConfirmedAt: nullableInteger,
  moderatorRole: { type: ['string', 'null'] },
  publicRooms: object({
    eligible: { type: 'boolean' },
    reasons: { type: 'array', items: string },
  }),
  username: { type: ['string', 'null'] },
  healthDataConsentedAt: nullableInteger,
  healthDataConsentVersion: { type: ['string', 'null'] },
});

const nullableString: Schema = { type: ['string', 'null'] };

/** One entry of the account-change log, as stored (#1193). */
const ACCOUNT_CHANGE_PROPERTIES: Readonly<Record<string, Schema>> = {
  id: integer,
  at: integer,
  kind: {
    type: 'string',
    enum: [
      'codes_replaced',
      'address_added',
      'address_cleared',
      'link_code_minted',
      'key_added',
      'key_revoked',
      'username_set',
      'key_revoked_by_operator',
      'address_cleared_by_operator',
    ],
  },
  // `null` for the two kinds that are the operator's.
  actorKey: nullableString,
  subjectKey: nullableString,
  // `link_code`, `recovery_code` or `email_token` for a key added; `null` otherwise.
  via: nullableString,
  address: nullableString,
};

/**
 * An entry as the log route answers it: with the day its subject key was
 * added, so a notice can name a revoked key by that day (#1193).
 */
const accountChangeReadSchema = object({
  ...ACCOUNT_CHANGE_PROPERTIES,
  subjectAddedAt: nullableInteger,
});

const STATEMENT_ERRORS = [
  'validation_failed',
  'wrong_purpose',
  'wrong_instance',
  'challenge_unknown',
  'challenge_used',
  'challenge_expired',
  'bad_signature',
] as const;

export const IDENTITY_ROUTES: readonly Route[] = [
  {
    method: 'POST',
    path: '/v1/auth/challenge',
    operationId: 'createChallenge',
    reaches: 'own',
    summary:
      'A single-use nonce, good for 60 seconds, for a device to sign with its key. Rate-limited per key and per address.',
    identity: true,
    request: object({ publicKey: string }),
    errors: ['validation_failed'],
    response: {
      contentType: 'application/json',
      schema: object({ nonce: string, expiresAt: integer }),
    },
    handle: async (context) =>
      answer(await identityOf(context).challenge(context.json.publicKey, context.client.address)),
  },
  {
    method: 'POST',
    path: '/v1/auth/session',
    // #1192 sealed registering a new key; #1210 (phase 2 of ADR 0047 D-7)
    // seals the answer for a key the instance holds as well, sessionless.
    sealed: 'only',
    operationId: 'createSession',
    reaches: 'own',
    summary:
      'Sign in with a signed `oyl-auth-v1` statement. A key the instance has not seen registers a new athlete as the registration mode allows — awaiting approval by default — and only then are the recovery codes in the answer. With `renew: true` (#4514: a device renewing a sign-in it held) such a key registers nobody and is `unauthenticated`. On an instance that holds keys, every key signs in and registers ONLY inside a sealed request, with no session (ADR 0047 D-8, D-9): in plaintext it is `sealed_required` and nothing is written. New registrations are rate-limited per client address.',
    identity: true,
    request: object(
      {
        ...STATEMENT_PROPERTIES,
        displayName: string,
        recoveryEmail: string,
        inviteCode: string,
        confirmsAdult: { type: 'boolean' },
        username: string,
        consentsToHealthData: { type: 'boolean' },
        healthDataConsentVersion: string,
        renew: { type: 'boolean' },
      },
      Object.keys(STATEMENT_PROPERTIES),
    ),
    errors: [
      ...STATEMENT_ERRORS,
      'unauthenticated',
      'username_taken',
      'key_revoked',
      'registration_closed',
      'registration_refused',
      'account_suspended',
      'code_unknown',
      'code_used',
      'code_expired',
      'rate_limited',
    ],
    response: {
      contentType: 'application/json',
      schema: object(
        {
          sessionToken: string,
          expiresAt: integer,
          athleteId: string,
          displayName: string,
          registered: { type: 'boolean' },
          registrationState: { type: 'string', enum: ['active', 'pending'] },
          recoveryCodes: { type: 'array', items: string },
        },
        [
          'sessionToken',
          'expiresAt',
          'athleteId',
          'displayName',
          'registered',
          'registrationState',
        ],
      ),
    },
    handle: async (context) =>
      answer(
        await identityOf(context).signIn(
          context.json,
          {
            displayName: context.json.displayName,
            recoveryEmail: context.json.recoveryEmail,
            inviteCode: context.json.inviteCode,
            confirmsAdult: context.json.confirmsAdult,
            username: context.json.username,
            consentsToHealthData: context.json.consentsToHealthData,
            healthDataConsentVersion: context.json.healthDataConsentVersion,
            renew: context.json.renew,
          },
          context.client.address,
          deviceOf(context),
        ),
      ),
  },
  {
    method: 'POST',
    path: '/v1/auth/leave-session',
    // #1210: phase 2 of ADR 0047 D-7.
    sealed: 'only',
    operationId: 'createLeaveSession',
    reaches: 'own',
    summary:
      'A suspended rider’s way out (#898): sign with a live device key, as for signing in, and get a session that reaches only `GET /v1/account/export` and `DELETE /v1/account`, for an hour. Every other route answers it `account_suspended`. An account that is not suspended is `not_suspended`, and signs in as usual.',
    identity: true,
    request: object(STATEMENT_PROPERTIES),
    errors: [...STATEMENT_ERRORS, 'unauthenticated', 'key_revoked', 'not_suspended'],
    response: {
      contentType: 'application/json',
      schema: object({ sessionToken: string, expiresAt: integer, athleteId: string }),
    },
    handle: async (context) =>
      answer(
        await identityOf(context).openLeaveSession(
          context.json,
          context.client.address,
          deviceOf(context),
        ),
      ),
  },
  {
    method: 'GET',
    path: '/v1/auth/session',
    // #1210: phase 2 of ADR 0047 D-7.
    sealed: 'only',
    operationId: 'getSession',
    reaches: 'own',
    admitsPending: true,
    summary: 'Who this session is: the athlete, as other riders see them.',
    identity: true,
    auth: 'session',
    errors: ['unauthenticated'],
    response: { contentType: 'application/json', schema: publicAthleteSchema },
    handle: async (context) => answer(await identityOf(context).me(callerOf(context))),
  },
  {
    method: 'DELETE',
    path: '/v1/auth/session',
    // #1210: phase 2 of ADR 0047 D-7.
    sealed: 'only',
    operationId: 'deleteSession',
    whileUnconfirmed: 'open',
    reaches: 'own',
    admitsPending: true,
    summary: 'Sign out: the session is revoked on the instance, not only forgotten by the device.',
    identity: true,
    auth: 'session',
    errors: ['unauthenticated'],
    response: { contentType: 'none' },
    handle: async (context) => {
      await identityOf(context).signOut(callerOf(context));
      return noContent();
    },
  },
  {
    method: 'POST',
    path: '/v1/auth/display-name',
    // #1210: phase 2 of ADR 0047 D-7.
    sealed: 'only',
    operationId: 'setDisplayName',
    whileUnconfirmed: 'open',
    reaches: 'own',
    admitsPending: true,
    summary:
      'Change the display name: 1–32 characters, no control, bidirectional or invisible character. Rate-limited, and the old name is kept for moderation.',
    identity: true,
    auth: 'session',
    request: object({ displayName: string }),
    errors: ['unauthenticated', 'validation_failed'],
    response: { contentType: 'application/json', schema: publicAthleteSchema },
    handle: async (context) =>
      answer(await identityOf(context).rename(callerOf(context), context.json.displayName)),
  },
  {
    method: 'GET',
    path: '/v1/athletes/{athleteId}',
    // #1210: phase 2 of ADR 0047 D-7.
    sealed: 'only',
    operationId: 'getAthlete',
    reaches: { athlete: 'athleteId' },
    summary: 'What another rider may see of an athlete: the display name, and nothing else.',
    identity: true,
    auth: 'session',
    errors: ['unauthenticated'],
    response: { contentType: 'application/json', schema: publicAthleteSchema },
    handle: async (context) =>
      answer(await identityOf(context).profile(context.params.athleteId ?? '')),
  },
  {
    method: 'POST',
    path: '/v1/rooms/{roomId}/ticket',
    // #1210: phase 2 of ADR 0047 D-7.
    sealed: 'only',
    operationId: 'createRoomTicket',
    whileUnconfirmed: 'held',
    reaches: {
      exempt:
        'a room’s riders see each other: blocking inside a room is room moderation, #789’s (ADR 0028 D-6.4)',
    },
    summary:
      'A ticket for one room’s WebSocket hello: single use, 30 seconds. The socket never carries the session token. A public room needs an eligible account (`GET /v1/auth/account`); a room a rider made needs its creator or a rider who joined it by its code, while it is open (#784). `rejoinToken` goes on the socket’s upgrade as `?rejoin=…` (#3793): it tells a full instance that the socket is a rider coming back to a seat they hold, it admits nobody, and it ends with its ticket.',
    identity: true,
    auth: 'session',
    request: object({ declaredMassKilograms: { type: 'number' } }),
    errors: [
      'unauthenticated',
      'account_unconfirmed',
      'validation_failed',
      'not_eligible',
      'not_found',
      'rate_limited',
    ],
    response: {
      contentType: 'application/json',
      schema: object({ ticket: string, expiresAt: integer, rejoinToken: string }),
    },
    handle: async (context) =>
      answer(
        await identityOf(context).ticket(
          callerOf(context),
          context.params.roomId ?? '',
          context.json.declaredMassKilograms,
        ),
        // Unix seconds, like every other expiresAt here; rounded down, so a
        // client never believes a ticket outlives the book that holds it.
        (minted) => ({
          ticket: minted.ticket,
          expiresAt: Math.floor(minted.expiresAtMs / 1000),
          rejoinToken: minted.rejoinToken,
        }),
      ),
  },
  {
    method: 'GET',
    path: '/v1/auth/devices',
    sealed: 'only',
    operationId: 'listDevices',
    reaches: 'own',
    admitsPending: true,
    summary:
      'This athlete’s device keys — when each was added and last used, and which is asking — and their recovery addresses, each with when it was confirmed, when its first-week hold ends (`null` once it recovers) and the key that gave it. What the one-off review reads (ADR 0047 D-8).',
    identity: true,
    auth: 'session',
    errors: ['unauthenticated'],
    response: {
      contentType: 'application/json',
      schema: object({
        devices: {
          type: 'array',
          items: object({
            publicKey: string,
            addedAt: integer,
            lastUsedAt: nullableInteger,
            revokedAt: nullableInteger,
            thisDevice: { type: 'boolean' },
          }),
        },
        recoveryAddresses: {
          type: 'array',
          items: object({
            address: string,
            confirmedAt: nullableInteger,
            heldUntil: nullableInteger,
            boundByKey: nullableString,
          }),
        },
      }),
    },
    handle: async (context) => json(await identityOf(context).devices(callerOf(context))),
  },
  {
    method: 'POST',
    path: '/v1/auth/devices/{publicKey}/revoke',
    sealed: 'only',
    operationId: 'revokeDevice',
    whileUnconfirmed: 'open',
    reaches: 'own',
    admitsPending: true,
    summary:
      'Revoke one of this athlete’s device keys, and undo what that key did and nothing else: its sessions end, the link codes it minted are void and its pending recovery-address confirmation is cancelled. The recovery codes are never replaced. The revoke is logged by the asking key. The last key needs one of the athlete’s recovery codes, which is checked and not spent.',
    identity: true,
    auth: 'session',
    request: object({ recoveryCode: string }, []),
    errors: ['unauthenticated', 'last_device'],
    response: { contentType: 'none' },
    handle: async (context) => {
      const outcome = await identityOf(context).revokeDevice(
        callerOf(context),
        context.params.publicKey ?? '',
        context.json.recoveryCode,
      );
      return outcome.ok ? noContent() : answer(outcome);
    },
  },
  {
    method: 'POST',
    path: '/v1/auth/link-codes',
    sealed: 'only',
    operationId: 'createLinkCode',
    whileUnconfirmed: 'open',
    reaches: 'own',
    admitsPending: true,
    summary:
      'A single-use code, good for 5 minutes, that adds another device’s own key to this athlete.',
    identity: true,
    auth: 'session',
    errors: ['unauthenticated'],
    response: {
      contentType: 'application/json',
      schema: object({ linkCode: string, expiresAt: integer }),
    },
    handle: async (context) => answer(await identityOf(context).mintLinkCode(callerOf(context))),
  },
  {
    method: 'GET',
    path: '/v1/auth/account-changes',
    operationId: 'listAccountChanges',
    query: queryOf({ include: { type: 'array', items: { type: 'string' } } }),
    reaches: 'own',
    admitsPending: true,
    summary:
      'This athlete’s account-change log (ADR 0047 D-8): every link code minted, key added or revoked, recovery address added or cleared and, since #3931, username set or changed (`username_set`, the name itself in no field), each with the device key that authorised it; since #5119, a key revoked by the instance’s operator (`key_revoked_by_operator`) and a recovery address that went with it (`address_cleared_by_operator`, the address itself in no field), each with no key; this device’s mark; and the notices — every entry since this device last acknowledged that another key made, or that added a key other than this device’s own (a key added with a link code this device minted among them). A `username_set` entry, and each of the operator’s two kinds, is in `changes` and `notices` only when the path’s query names it, `?include=username_set&include=key_revoked_by_operator`: an app from before it reads a kind it does not know as no answer at all, so it is never handed one. Sealed only.',
    identity: true,
    auth: 'session',
    sealed: 'only',
    errors: ['unauthenticated'],
    response: {
      contentType: 'application/json',
      schema: object({
        changes: { type: 'array', items: accountChangeReadSchema },
        acknowledgedThrough: integer,
        notices: { type: 'array', items: accountChangeReadSchema },
      }),
    },
    handle: async (context) =>
      json(
        await identityOf(context).accountChanges(
          callerOf(context),
          context.url.searchParams.getAll('include'),
        ),
      ),
  },
  {
    method: 'POST',
    path: '/v1/auth/account-changes/acknowledge',
    operationId: 'acknowledgeAccountChanges',
    whileUnconfirmed: 'open',
    reaches: 'own',
    admitsPending: true,
    summary:
      'Mark the account-change log seen through `through`, for THIS device only: the session’s key, never one the request names. Clamped to the newest entry, and never moved backwards. Sealed only.',
    identity: true,
    auth: 'session',
    sealed: 'only',
    request: object({ through: integer }),
    errors: ['validation_failed', 'unauthenticated'],
    response: { contentType: 'application/json', schema: object({ acknowledgedThrough: integer }) },
    handle: async (context) =>
      answer(
        await identityOf(context).acknowledgeAccountChanges(
          callerOf(context),
          context.json.through,
        ),
      ),
  },
  {
    method: 'POST',
    path: '/v1/auth/link',
    sealed: 'only',
    operationId: 'linkDevice',
    reaches: 'own',
    summary:
      'Add this device’s key to the athlete whose other device minted the code, with a signed `oyl-link-v1` statement.',
    identity: true,
    request: object({ ...STATEMENT_PROPERTIES, linkCode: string }),
    errors: [...STATEMENT_ERRORS, 'code_unknown', 'code_used', 'code_expired', 'key_in_use'],
    response: { contentType: 'application/json', schema: object({ athleteId: string }) },
    handle: async (context) =>
      answer(await identityOf(context).link(context.json, context.json.linkCode)),
  },
  {
    method: 'POST',
    path: '/v1/auth/owner-claim',
    sealed: 'only',
    operationId: 'claimInstanceOwner',
    reaches: 'own',
    summary:
      'Claim this instance’s owner with the claim code its setup page on the server machine showed (#2782, ADR 0080 D-3), sealed and signed by the key `publicKey` names. The claim waits until the owner confirms it there, comparing six digits both screens derive from the code and the key; it never makes the device the owner on its own. Refused — with one answer, whatever the reason — for an unknown, used or expired code, while another claim waits, and on an instance with an owner key already, `OYL_INSTANCE_OWNER_KEY` included. Never answered in plaintext, on an instance with no keys too.',
    identity: true,
    request: object({ publicKey: string, claimCode: string }),
    errors: ['validation_failed', 'sealed_required', 'claim_refused', 'rate_limited'],
    response: { contentType: 'application/json', schema: object({ claim: string }) },
    handle: async (context) => {
      // Never unsealed, on an instance with no keys too: unsealed, its
      // signature is nobody's and its code is the edge's to read (ADR 0080 D-3).
      if (!context.sealedRequest) return errorResponse('sealed_required');
      // A signed-in device's envelope is signed by its session key, not the
      // body's: only the key that signed may be the one claimed (D-3).
      const signedIn = await identityOf(context).authenticate(
        context.request.headers.get('authorization'),
      );
      if (signedIn !== undefined && signedIn.deviceKey !== context.json.publicKey) {
        return errorResponse('claim_refused');
      }
      return answer(
        await identityOf(context).ownerClaim.redeem(context.json, context.client.address),
      );
    },
  },
  {
    method: 'POST',
    path: '/v1/auth/recover',
    sealed: 'only',
    operationId: 'recoverAccount',
    reaches: 'own',
    summary:
      'Add this device’s key to an athlete with a recovery code, or with a code mailed to an established recovery address where the operator enabled email recovery, and a signed `oyl-recover-v1` statement. A mailed code is re-checked as it is spent: its address must still be bound and past its first week, or it is `address_unbound`. With `reset`, the recovery codes are replaced — the new ones answered once, here — and every recovery address, pending confirmation, mailed code and link code is cleared or voided. With `revokeOtherKeys`, every other key is revoked as a plain revoke would (each one’s held addresses cleared), and every mailed code and link code voided. All of it in one transaction. A reset whose answer was lost may be asked again by the same device with the same code, within ten minutes and before that device signs in: the codes are replaced again and answered, rather than `key_in_use`. That retry replaces the codes and nothing else: one that also asks for `revokeOtherKeys` is `key_in_use`.',
    identity: true,
    request: object(
      {
        ...STATEMENT_PROPERTIES,
        recoveryCode: string,
        emailToken: string,
        reset: { type: 'boolean' },
        revokeOtherKeys: { type: 'boolean' },
      },
      Object.keys(STATEMENT_PROPERTIES),
    ),
    errors: [
      ...STATEMENT_ERRORS,
      'code_unknown',
      'code_used',
      'code_expired',
      'address_unbound',
      'key_in_use',
    ],
    response: {
      contentType: 'application/json',
      schema: object({ athleteId: string, recoveryCodes: { type: 'array', items: string } }, [
        'athleteId',
      ]),
    },
    handle: async (context) =>
      answer(
        await identityOf(context).recover(
          context.json,
          { recoveryCode: context.json.recoveryCode, emailToken: context.json.emailToken },
          { reset: context.json.reset, revokeOtherKeys: context.json.revokeOtherKeys },
        ),
      ),
  },
  {
    method: 'POST',
    path: '/v1/auth/recover/email',
    sealed: 'only',
    operationId: 'requestEmailRecovery',
    reaches: 'own',
    summary:
      'Email a single-use recovery code to an address, if it is an established recovery address of an athlete here (one in its first week recovers nothing) — or, where the instance takes usernames (#3509), to every established address of the account a `username` names: signing in by email on a new device is this route and `recover` (ADR 0105 D-2.3). Send `address` or `username`, one of the two. The same answer, in the same time, whether or not either exists. The mail carries a code to type into the app, and also an `https:` link on this origin with the code in its fragment only where the operator declared that TLS ends on this machine. `not_found` where the operator has not enabled email recovery, or for a `username` where the instance takes none.',
    identity: true,
    request: object({ address: string, username: string }, []),
    errors: ['validation_failed', 'rate_limited'],
    response: { contentType: 'none' },
    handle: async (context) => {
      const { address, username } = context.json;
      if ((address === undefined) === (username === undefined)) {
        return errorResponse('validation_failed', {
          fields: [{ field: 'body', problem: 'must carry an address or a username, not both' }],
        });
      }
      const outcome =
        username === undefined
          ? await identityOf(context).requestEmailRecovery(address, context.client.address)
          : await identityOf(context).requestSignInMailByUsername(username, context.client.address);
      return outcome.ok ? noContent() : answer(outcome);
    },
  },
  {
    method: 'POST',
    path: '/v1/auth/username',
    sealed: 'only',
    operationId: 'setUsername',
    whileUnconfirmed: 'open',
    reaches: 'own',
    admitsPending: true,
    summary:
      'Choose or change this athlete’s username (#3509, ADR 0105 D-2.2): 3 to 30 of `a-z 0-9 - _`, compared case-folded, not a reserved word. A sign-in name, never shown to another rider. `username_taken` when another account holds it — the one answer that says a name exists, so every try is rate-limited per athlete. `not_found` where the instance takes no usernames.',
    identity: true,
    auth: 'session',
    request: object({ username: string }),
    errors: ['unauthenticated', 'validation_failed', 'username_taken', 'rate_limited'],
    response: { contentType: 'application/json', schema: object({ username: string }) },
    handle: async (context) =>
      answer(await identityOf(context).setUsername(callerOf(context), context.json.username)),
  },
  {
    method: 'POST',
    path: '/v1/billing/mail',
    operationId: 'requestBillingMail',
    reaches: 'own',
    summary:
      'Mail a single-use BILLING code, good for 15 minutes, for the web account page (#3509, ADR 0105 D-2.3, ADR 0106 D-5.1) — to an established recovery address, or to every established address of the account a `username` names. Its own kind of token: it adds no device key, recovers nothing, confirms nothing and reaches no sync, history or analysis route. The same answer whether or not either exists. In plaintext: the page is a browser, which seals nothing, so it is served only where the operator declared that TLS ends on this machine (`OYL_INSTANCE_TLS_ENDS_ON_BOX`) on an `https:` origin, with mail; `not_found` anywhere else.',
    identity: true,
    request: object({ address: string, username: string }, []),
    errors: ['validation_failed', 'rate_limited'],
    response: { contentType: 'none' },
    handle: async (context) => {
      const outcome = await identityOf(context).requestBillingMail(
        { address: context.json.address, username: context.json.username },
        context.client.address,
      );
      return outcome.ok ? noContent() : answer(outcome);
    },
  },
  {
    method: 'POST',
    path: '/v1/billing/session',
    operationId: 'createBillingSession',
    reaches: 'own',
    summary:
      'Spend a billing code for a billing session, good for an hour, that reaches billing alone (#3509, ADR 0105 D-2.3): ONLY by this POST, from the page’s own button or its typed code, and never by the GET that opening a link makes — a mail scanner that fetches a link spends nothing. Its address is re-checked as it is spent (`address_unbound`). The session is no session of the device routes: every one of them answers it `unauthenticated`. Counted per client address (`rate_limited`), as every try at a code takes the store’s write lock. In plaintext, as the page is a browser, and `not_found` where `POST /v1/billing/mail` is.',
    identity: true,
    request: object({ token: string }),
    errors: [
      'validation_failed',
      'code_unknown',
      'code_used',
      'code_expired',
      'address_unbound',
      'rate_limited',
    ],
    response: {
      contentType: 'application/json',
      schema: object({ billingSession: string, expiresAt: integer }),
    },
    handle: async (context) =>
      answer(
        await identityOf(context).redeemBillingToken(context.json.token, context.client.address),
      ),
  },
  {
    method: 'GET',
    path: '/v1/auth/account',
    // #1210: phase 2 of ADR 0047 D-7.
    sealed: 'only',
    operationId: 'getAccount',
    reaches: 'own',
    admitsPending: true,
    summary:
      'This athlete’s own account: whether it is approved, when they confirmed they are 18 or over, any moderator role, and whether they may join a public room — and if not, every reason why.',
    identity: true,
    auth: 'session',
    errors: ['unauthenticated'],
    response: { contentType: 'application/json', schema: accountSchema },
    handle: async (context) => answer(await identityOf(context).account(callerOf(context))),
  },
  {
    method: 'POST',
    path: '/v1/auth/adult',
    // #1210: phase 2 of ADR 0047 D-7.
    sealed: 'only',
    operationId: 'confirmAdult',
    whileUnconfirmed: 'open',
    reaches: 'own',
    admitsPending: true,
    summary:
      'Confirm that the rider is 18 or over, which public rooms require (ruling Q5). Only the confirmation and its date are kept: no date of birth is asked for or stored.',
    identity: true,
    auth: 'session',
    request: object({ confirmed: { type: 'boolean' } }),
    errors: ['unauthenticated', 'validation_failed'],
    response: { contentType: 'application/json', schema: accountSchema },
    handle: async (context) =>
      answer(await identityOf(context).confirmAdult(callerOf(context), context.json.confirmed)),
  },
  {
    method: 'POST',
    path: '/v1/auth/health-data-consent',
    sealed: 'only',
    operationId: 'agreeToHealthData',
    // A consent is half of what releases a hosted account's held writes (#3910).
    whileUnconfirmed: 'open',
    reaches: 'own',
    admitsPending: true,
    summary:
      'Agree to the health-data consent again, or for the first time, naming the wording the app showed (#3982): one of the versions this instance knows. A wording newer than the one the account holds replaces it, and the one it replaces is kept with the account, as evidence of what the rider agreed to until then; the same or an older wording changes nothing, and so does any wording where the account holds one this instance does not list. An account made before the instance asked for the consent at sign-up gives it here (#3974), which the hosted hold (`account_unconfirmed`) otherwise keeps from every write. Withdrawing the consent is deleting the account.',
    identity: true,
    auth: 'session',
    request: object({
      consentsToHealthData: { type: 'boolean' },
      healthDataConsentVersion: string,
    }),
    errors: ['unauthenticated', 'validation_failed'],
    response: { contentType: 'application/json', schema: accountSchema },
    handle: async (context) =>
      answer(
        await identityOf(context).agreeToHealthData(
          callerOf(context),
          context.json.consentsToHealthData,
          context.json.healthDataConsentVersion,
        ),
      ),
  },
  {
    method: 'POST',
    path: '/v1/auth/recovery-email',
    sealed: 'only',
    operationId: 'setRecoveryEmail',
    whileUnconfirmed: 'open',
    reaches: 'own',
    admitsPending: true,
    summary:
      'Give an address for email recovery: a single-use code, good for 24 hours, is mailed to it — a code to type into the app, never a link — and the address recovers nothing until that code is typed in. A key has one pending confirmation at a time; another key’s is left alone. The same answer whether or not the address is already held. `rate_limited` when this athlete has given addresses too often this hour; `internal` when the mail could not be sent, and then nothing is stored. `not_found` where the operator has not enabled email recovery.',
    identity: true,
    auth: 'session',
    request: object({ address: string }),
    errors: ['unauthenticated', 'validation_failed'],
    response: { contentType: 'none' },
    handle: async (context) => {
      const outcome = await identityOf(context).setRecoveryEmail(
        callerOf(context),
        context.json.address,
      );
      return outcome.ok ? noContent() : answer(outcome);
    },
  },
  {
    method: 'POST',
    path: '/v1/auth/recovery-email/confirm',
    sealed: 'only',
    operationId: 'confirmRecoveryEmail',
    whileUnconfirmed: 'open',
    reaches: 'own',
    admitsPending: true,
    summary:
      'Type the code mailed to a recovery address, signed in as the athlete who gave it: the address is ADDED, held for 7 days, beside whatever is bound, and replaces none. Checked in this order, stopping at the first that answers: `code_unknown` (or `code_used`, `code_expired`), or `confirmation_superseded` when another key’s confirmation of the same address bound it first; `address_in_use` when another account holds it; success and no change when it is already this account’s; `address_limit` when two are bound; otherwise added, with the key that gave it as its binder.',
    identity: true,
    auth: 'session',
    request: object({ token: string }),
    errors: [
      'unauthenticated',
      'validation_failed',
      'code_unknown',
      'code_used',
      'code_expired',
      'confirmation_superseded',
      'address_in_use',
      'address_limit',
    ],
    response: { contentType: 'none' },
    handle: async (context) => {
      const outcome = await identityOf(context).confirmRecoveryEmail(
        callerOf(context),
        context.json.token,
      );
      return outcome.ok ? noContent() : answer(outcome);
    },
  },
  {
    method: 'POST',
    path: '/v1/auth/recovery-email/clear',
    sealed: 'only',
    operationId: 'clearRecoveryEmail',
    whileUnconfirmed: 'open',
    reaches: 'own',
    admitsPending: true,
    summary:
      'Clear one of this athlete’s recovery addresses (ADR 0047 D-8). An address in its first week is cleared only by the key that gave it; an established one only with a step-up — one of the athlete’s recovery codes (checked, not spent), or a code mailed to THAT address. Every unredeemed code mailed to it and every pending confirmation of it are voided in the same transaction, and the clear is logged by the asking key. To replace an established address: give and confirm the new one, wait out its week, then clear the old one.',
    identity: true,
    auth: 'session',
    request: object({ address: string, recoveryCode: string, emailToken: string }, ['address']),
    errors: [
      'unauthenticated',
      'validation_failed',
      'step_up_required',
      'code_unknown',
      'code_used',
      'code_expired',
      'address_unbound',
    ],
    response: { contentType: 'none' },
    handle: async (context) => {
      const outcome = await identityOf(context).clearRecoveryEmail(callerOf(context), {
        address: context.json.address,
        recoveryCode: context.json.recoveryCode,
        emailToken: context.json.emailToken,
      });
      return outcome.ok ? noContent() : answer(outcome);
    },
  },
  {
    method: 'POST',
    path: '/v1/auth/recovery/reset',
    sealed: 'only',
    operationId: 'resetRecovery',
    whileUnconfirmed: 'open',
    reaches: 'own',
    admitsPending: true,
    summary:
      'The full reset (ADR 0047 D-8), with a step-up — one of the athlete’s recovery codes, or a code mailed to an established recovery address — and never by a device key alone: the recovery codes are replaced, and the new ones answered here once; every recovery address is cleared; every pending confirmation, mailed code and link code is voided. One transaction, logged by the asking key and shown on every other device.',
    identity: true,
    auth: 'session',
    request: object({ recoveryCode: string, emailToken: string }, []),
    errors: [
      'unauthenticated',
      'validation_failed',
      'step_up_required',
      'code_unknown',
      'code_used',
      'code_expired',
      'address_unbound',
    ],
    response: {
      contentType: 'application/json',
      schema: object({ recoveryCodes: { type: 'array', items: string } }),
    },
    handle: async (context) =>
      answer(
        await identityOf(context).resetRecovery(callerOf(context), {
          recoveryCode: context.json.recoveryCode,
          emailToken: context.json.emailToken,
        }),
      ),
  },
];
