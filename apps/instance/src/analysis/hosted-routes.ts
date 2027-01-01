// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A rider's own hosted model key and hosted consent (#1199): read them, store
 * or clear the key, record or withdraw the consent — and, since #1251, send
 * the service one test question that carries none of the rider's data
 * (`hosted-test.ts`). `hosted-settings.ts` says
 * what each holds and the owner's ruling it follows (bring-your-own keys only).
 *
 * Every one is `auth: 'session'` and `reaches: 'own'`: the athlete is the
 * session's, and no body or path names one.
 *
 * ⚠️ **Every one is sealed-only** (ADR 0047 D-7, D-13; #1192's comment on
 * #1199), and listed in `sealed/phase-one.ts`: on an instance that holds keys
 * a plaintext request is `sealed_required` before a session is read or a body
 * parsed. An instance with no `OYL_INSTANCE_SECRET_KEY` seals nothing, and
 * cannot hold a key either: `POST /v1/analysis/hosted/key` answers it
 * `unavailable` before the key is read. So no key ever arrives in plaintext.
 */

import { HOSTED_TURNED_OFF, errorResponse } from '../errors.ts';
import { json, type Route, type RouteContext, type Schema } from '../route-kit.ts';
import type { HostedOutcome } from './hosted-settings.ts';

/** One counter of the hosted allowance (#3513): how many it holds, and how many are used. */
const count = (type: 'object' | ['object', 'null']): Schema => ({
  type,
  properties: { limit: { type: 'integer' }, used: { type: 'integer' } },
  required: ['limit', 'used'],
  additionalProperties: false,
});

const status: Schema = {
  type: 'object',
  properties: {
    key: {
      type: ['object', 'null'],
      description:
        'Your hosted model key, or null: its base URL, model and when it was set (Unix seconds) — never the key itself. `setBy` is `app` for a key you stored, `operator-command` for the operator’s own key on the operator’s own account, `instance-shared` for the operator’s key offered to you on the project’s hosted instance (#3512): your write-ups go to its service once your consent names it. For `instance-shared`, `url` is the service’s origin only and `setAt` is 0.',
      properties: {
        url: { type: 'string' },
        model: { type: 'string' },
        setAt: { type: 'integer' },
        reasoningTokens: { type: ['integer', 'null'] },
        setBy: { type: 'string', enum: ['app', 'operator-command', 'instance-shared'] },
      },
      required: ['url', 'model', 'setAt', 'reasoningTokens', 'setBy'],
      additionalProperties: false,
    },
    consent: {
      type: ['object', 'null'],
      description:
        'Your hosted consent, or null: the origin it names and when (Unix seconds). A hosted job runs only while it names the origin of the key it runs on. On the operator’s key offered to you (`instance-shared`), a consent counts only if you gave it to that key, at its origin; one its use would refuse reads as null and is withdrawn, with the masking list this instance held for it (#4156), so you are asked again.',
      properties: { origin: { type: 'string' }, recordedAt: { type: 'integer' } },
      required: ['origin', 'recordedAt'],
      additionalProperties: false,
    },
    offered: {
      type: 'object',
      description:
        'Which sources this instance offers you now (#2609): `local`, a local model configured and offered to you — for anybody but the operator, only while the operator lets other riders use it; `hosted`, that the operator offers a hosted service at all. A hosted job still needs your own key and your consent naming its endpoint.',
      properties: { local: { type: 'boolean' }, hosted: { type: 'boolean' } },
      required: ['local', 'hosted'],
      additionalProperties: false,
    },
    allowance: {
      type: ['object', 'null'],
      description:
        'What you have left of the hosted allowance on this instance’s own key (#3513), or null where the instance meters nothing or your jobs do not run on its own key; a key of your own is never metered. `freeWriteUps`: a new account’s free write-ups, given once. `writeUps`: this month’s write-ups, for a rider holding the paid entitlement, else null. `rePlans`: this month’s re-plans. `rideMinutes` (#4004): this month’s minutes of the AI pacer and AI bots, a minute with any call counted once. `ceilingReached`: the instance’s monthly spending limit has no room for another write-up now.',
      properties: {
        freeWriteUps: count('object'),
        writeUps: count(['object', 'null']),
        rePlans: count('object'),
        rideMinutes: count('object'),
        ceilingReached: { type: 'boolean' },
      },
      required: ['freeWriteUps', 'writeUps', 'rePlans', 'rideMinutes', 'ceilingReached'],
      additionalProperties: false,
    },
  },
  required: ['key', 'consent', 'offered', 'allowance'],
  additionalProperties: false,
};

/** The handler answers `unavailable` and `unauthenticated` before such a route is called without either. */
function ready(context: RouteContext) {
  const { hostedSettings, caller } = context;
  return hostedSettings === undefined || caller === undefined
    ? undefined
    : { hostedSettings, caller };
}

function answer(outcome: HostedOutcome): Response {
  if (outcome.ok) return json(outcome.value);
  return errorResponse(outcome.code, {
    ...(outcome.fields === undefined ? {} : { fields: outcome.fields }),
    ...(outcome.message === undefined ? {} : { message: outcome.message }),
  });
}

const COMMON = {
  sealed: 'only',
  reaches: 'own',
  identity: true,
  auth: 'session',
  hostedSettings: true,
  response: { contentType: 'application/json', schema: status },
} as const;

export const HOSTED_ROUTES: readonly Route[] = [
  {
    ...COMMON,
    method: 'GET',
    path: '/v1/analysis/hosted',
    operationId: 'getHostedModelSettings',
    summary:
      'Your hosted model key (its URL and model, never the key) and your hosted consent (#1199). A hosted job runs on your own key, or, on the project’s hosted instance, on the operator’s key offered to you (#3512), and only while your consent names the origin it goes to. A consent the key in use would refuse is withdrawn when read (#4156).',
    errors: ['unauthenticated', 'unavailable'],
    handle: async (context) => {
      const got = ready(context);
      if (got === undefined) return errorResponse('unavailable');
      return json(await got.hostedSettings.status(got.caller));
    },
  },
  {
    ...COMMON,
    method: 'POST',
    path: '/v1/analysis/hosted/key',
    operationId: 'setHostedModelKey',
    whileUnconfirmed: 'held',
    summary:
      'Store your own hosted model key, encrypted under the instance’s secret, replacing any you stored. `url` is the service’s `https:` base URL. A key at another origin than your consent names withdraws that consent, and deletes the masking list (your words to mask and privacy zones) this instance held for it; one at the same origin keeps both. A consent the operator’s key offered to you (`instance-shared`) would refuse is withdrawn with the list before the key is stored (#4156), so a key of your own at its origin never brings it back as given; the key is not stored while it cannot be withdrawn. `reasoningTokens` (DRAFT wording) is optional: say your model reasons before it answers, and the tokens one turn may spend on that, 1 to 16384, beside the answer’s own 1 024; absent or null, the instance finds out from the model’s replies. It replaces the figure of any earlier key. The operator of this instance could technically read a key you store here. `unavailable` on an instance with no secret to encrypt it under, before the key is read.',
    request: {
      type: 'object',
      properties: {
        url: { type: 'string' },
        model: { type: 'string' },
        key: { type: 'string' },
        reasoningTokens: { type: ['integer', 'null'] },
      },
      required: ['url', 'model', 'key'],
      additionalProperties: false,
    },
    errors: ['unauthenticated', 'account_unconfirmed', 'validation_failed', 'unavailable'],
    handle: async (context) => {
      const got = ready(context);
      if (got === undefined) return errorResponse('unavailable');
      return answer(await got.hostedSettings.setKey(got.caller, context.json));
    },
  },
  {
    ...COMMON,
    method: 'DELETE',
    path: '/v1/analysis/hosted/key',
    operationId: 'clearHostedModelKey',
    whileUnconfirmed: 'open',
    summary:
      'Clear the hosted model key you stored, scrubbed from the database, and delete the masking list (your words to mask and privacy zones) this instance held for it (#1251). The operator’s own key is cleared only by `operator model-key clear`.',
    errors: ['unauthenticated', 'unavailable'],
    handle: async (context) => {
      const got = ready(context);
      if (got === undefined) return errorResponse('unavailable');
      return json(await got.hostedSettings.clearKey(got.caller));
    },
  },
  {
    ...COMMON,
    method: 'POST',
    path: '/v1/analysis/hosted/consent',
    operationId: 'recordHostedConsent',
    whileUnconfirmed: 'held',
    summary:
      'Record your hosted consent naming `endpoint` (ADR 0046 Q10): an `https:` URL, kept as its origin. Replaces any consent you had. On the operator’s key offered to you (`instance-shared`, #3512), a consent counts only if given to that key at its origin: one that is not is recorded and at once withdrawn, with the masking list this instance held (#4156), and the answer is 200 with `consent` null, your settings as they now stand, so the app asks you again. `key` (#4250, optional) is the key the app showed you: `shared` for that key, `own` for any other. A consent for a kind of key you do not now read is not recorded (`own` needs your own key or the operator’s key held for you; `shared` needs that key offered to you at `endpoint`’s origin): the answer is 200 with your settings as they now stand, so the app shows you the key’s words again. Without `key` the consent is decided as before it.',
    request: {
      type: 'object',
      properties: {
        endpoint: { type: 'string' },
        key: { type: 'string', enum: ['own', 'shared'] },
      },
      required: ['endpoint'],
      additionalProperties: false,
    },
    errors: ['unauthenticated', 'account_unconfirmed', 'validation_failed', 'unavailable'],
    handle: async (context) => {
      const got = ready(context);
      if (got === undefined) return errorResponse('unavailable');
      return answer(await got.hostedSettings.recordConsent(got.caller, context.json));
    },
  },
  {
    ...COMMON,
    method: 'DELETE',
    path: '/v1/analysis/hosted/consent',
    operationId: 'withdrawHostedConsent',
    whileUnconfirmed: 'open',
    summary:
      'Withdraw your hosted consent, and delete the masking list (your words to mask and privacy zones) this instance held for it (#1251). No hosted job of yours runs until you record one again, and the app sends the list again when you do.',
    errors: ['unauthenticated', 'unavailable'],
    handle: async (context) => {
      const got = ready(context);
      if (got === undefined) return errorResponse('unavailable');
      return json(await got.hostedSettings.withdrawConsent(got.caller));
    },
  },
  {
    ...COMMON,
    method: 'POST',
    path: '/v1/analysis/hosted/test',
    operationId: 'sendHostedTestQuestion',
    whileUnconfirmed: 'held',
    summary:
      'Send your hosted service one test question that carries none of your data (#1251): two fixed sentences, on your own key, to the origin your consent names. It passes the same checks as a hosted job, and is limited to a few every ten minutes, one at a time (`rate_limited`, with nothing sent), so `not-ready` — with nothing sent — means a job would be refused `hosted_unavailable`: no key of your own, no consent naming its origin, or no masking list on this instance. The answer is `result` and whether the model reasoned first; nothing the service said is returned.',
    errors: [
      'unauthenticated',
      'account_unconfirmed',
      'unavailable',
      'rate_limited',
      'hosted_unavailable',
    ],
    response: {
      contentType: 'application/json',
      schema: {
        type: 'object',
        properties: {
          result: {
            type: 'string',
            enum: [
              'answered',
              'no-answer',
              'not-ready',
              'refused',
              'unreachable',
              'timed-out',
              'failed',
            ],
          },
          reasoned: { type: 'boolean' },
        },
        required: ['result', 'reasoned'],
        additionalProperties: false,
      },
    },
    handle: async (context) => {
      const got = ready(context);
      if (got === undefined) return errorResponse('unavailable');
      const tested = await got.hostedSettings.testQuestion(got.caller, context.request.signal);
      if (tested === 'not-offered') {
        return errorResponse('hosted_unavailable', { message: HOSTED_TURNED_OFF });
      }
      return tested === undefined ? errorResponse('rate_limited') : json(tested);
    },
  },
];
