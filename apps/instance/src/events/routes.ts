// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The upcoming group rides' routes (#5129, #5130, ADR 0128 D-2), as entries in the
 * one route table (`routes.ts`). The rules are `events.ts`'s.
 *
 * ⚠️ **Each is off until the operator turns events on** (`served`, D-2.4): an
 * instance with `OYL_INSTANCE_EVENTS` off answers these addresses as it
 * answers one no route has, signed in or not.
 *
 * ⚠️ **Each is `whileUnconfirmed: 'held'`, though each is a `GET`** (D-2.2): a
 * `GET` that says nothing is open to an account whose address is not
 * confirmed. `events.test.ts` walks this table and holds every entry to all
 * five of its marks, so one added later cannot leave one out.
 *
 * ⚠️ **Each read `leavesNoTrace`** (D-2.6): asked sealed, it writes no row at
 * all. *Join* makes a room, which names nobody, and is not one.
 */

import type { Outcome } from '../auth/identity.ts';
import { errorResponse } from '../errors.ts';
import { json, type Route, type RouteContext, type Schema } from '../route-kit.ts';
import type { Events } from './events.ts';

function eventsOf(context: RouteContext): Events {
  // The handler answers `unavailable` before calling an `events` route without them.
  if (context.events === undefined) throw new Error('events route called without events');
  return context.events;
}

function callerOf(context: RouteContext): NonNullable<RouteContext['caller']> {
  // The handler answers `unauthenticated` before calling an `auth` route without one.
  if (context.caller === undefined) throw new Error('session route called without a caller');
  return context.caller;
}

function answer<T>(outcome: Outcome<T>): Response {
  return outcome.ok ? json(outcome.value) : errorResponse(outcome.code);
}

const string: Schema = { type: 'string' };
const integer: Schema = { type: 'integer' };
const number: Schema = { type: 'number' };
const boolean: Schema = { type: 'boolean' };
const integerOrNull: Schema = { type: ['integer', 'null'] };

const object = (properties: Readonly<Record<string, Schema>>): Schema => ({
  type: 'object',
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});

const summaryProperties: Readonly<Record<string, Schema>> = {
  eventId: string,
  name: string,
  kind: { type: 'string', enum: ['ride', 'race'] },
  state: { type: 'string', enum: ['planned', 'moved', 'cancelled', 'over'] },
  startsAt: integer,
  laps: integerOrNull,
  minutes: integerOrNull,
  course: string,
  loop: boolean,
  lengthMetres: number,
  climbMetres: integer,
  seats: integer,
  drafting: boolean,
  opening: { type: 'string', enum: ['as-planned', 'waiting', 'could-not-start'] },
};

const answeredProperties: Readonly<Record<string, Schema>> = {
  now: integer,
  mayTakePart: { type: 'string', enum: ['member', 'guest', 'no'] },
};

const EVENT = {
  served: (config: Parameters<NonNullable<Route['served']>>[0]) => config.legal.events,
  identity: true,
  auth: 'session',
  events: true,
  sealed: 'only',
  whileUnconfirmed: 'held',
  reaches: {
    exempt:
      'an event is an operator’s, and its row names no athlete: neither who planned it nor who is coming (ADR 0128 D-1.1, D-3.1)',
  },
} as const;

/**
 * How long every answer about one event is, in bytes (#5129). A course's grade
 * steps are most of it, 1 to 49 KB of them, so its size would say which
 * ride's page a rider opened to whatever carries the answer. With the sealed
 * frame's own few bytes it fills 64 KiB. `events.test.ts` asks for every course
 * the app ships and fails when one outgrows it.
 */
const EVENT_ANSWER_BYTES = 60 * 1024;

const OFF =
  ' Only on an instance whose operator set `OYL_INSTANCE_EVENTS` to `on`; elsewhere this address has no route.';

export const EVENT_ROUTES: readonly Route[] = [
  {
    ...EVENT,
    leavesNoTrace: true,
    method: 'GET',
    path: '/v1/events',
    operationId: 'listEvents',
    summary: `The upcoming group rides, soonest first, at most 100 (ADR 0128). Each until its planned length has passed, and a cancelled one until its start has. \`opening\` is \`waiting\` while the instance has no place for its room, and \`could-not-start\` on one that is over because it never had. Times are Unix seconds, and \`now\` is the instance’s own. Never who is coming, how many, or who planned it.${OFF}`,
    errors: ['unauthenticated', 'account_unconfirmed', 'rate_limited'],
    response: {
      contentType: 'application/json',
      schema: object({
        ...answeredProperties,
        events: { type: 'array', items: object(summaryProperties) },
      }),
    },
    handle: async (context) => answer(await eventsOf(context).list(callerOf(context))),
  },
  {
    ...EVENT,
    leavesNoTrace: true,
    method: 'GET',
    path: '/v1/events/{eventId}',
    answerBytes: EVENT_ANSWER_BYTES,
    operationId: 'getEvent',
    summary: `One upcoming group ride with its course’s digest and grade steps, for the app to compare with its own copy before it rides it. Never the course’s line, heights or place.${OFF}`,
    errors: ['unauthenticated', 'account_unconfirmed', 'not_found', 'rate_limited'],
    response: {
      contentType: 'application/json',
      schema: object({
        ...answeredProperties,
        event: object({
          ...summaryProperties,
          routeSha256: string,
          grades: { type: 'array', items: { type: 'array', items: number } },
        }),
      }),
    },
    handle: async (context) =>
      answer(await eventsOf(context).get(callerOf(context), context.params.eventId ?? '')),
  },
  {
    ...EVENT,
    method: 'POST',
    path: '/v1/events/{eventId}/join',
    operationId: 'joinEvent',
    summary: `Join an upcoming group ride (#5130), from 30 minutes before its start until its planned length has passed. The first *Join* makes its one room, which holds every rider on the start line and starts by its own clock. Who joined is written nowhere. Taking a seat in its room gives up the seat the account has in any other room. Refused \`instance_full\` while the instance has no place for the room, which it waits for until 15 minutes after the start. Refused about the caller first: \`cannot_take_part\`, then \`adult_unconfirmed\`.${OFF}`,
    errors: [
      'unauthenticated',
      'account_unconfirmed',
      'cannot_take_part',
      'adult_unconfirmed',
      'not_found',
      'event_not_open',
      'instance_full',
      'rate_limited',
    ],
    response: {
      contentType: 'application/json',
      schema: object({
        ...answeredProperties,
        roomId: string,
        startsAt: integer,
        ridingPosition: { type: 'string', enum: ['upright', 'hoods', 'drops'] },
        drafting: boolean,
      }),
    },
    handle: async (context) =>
      answer(await eventsOf(context).join(callerOf(context), context.params.eventId ?? '')),
  },
];
