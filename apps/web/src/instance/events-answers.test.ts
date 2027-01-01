// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What the planned-rides port makes of whole answers that a real instance
 * does not give, or not at will (#5132). The sealed session is scripted here
 * and nothing else is; `events-port.test.ts` goes through a real one.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { signedInStorage } from '../rooms/rooms-testing';
import { createEventsPort, MAXIMUM_EVENTS, type EventsPort } from './events-port';
import { answeredEvent, EVENTS_NOW } from './events-testing';
import type { InstanceAnswer } from './instance-transport';
import { LOADED_LOCALLY } from './testing';

const call = vi.fn<() => Promise<InstanceAnswer>>();
vi.mock('./instance-pin', async (original) => ({
  ...(await original<typeof import('./instance-pin')>()),
  sealedRouteGate: () => ({ kind: 'open' }),
}));
vi.mock('./instance-port', async (original) => ({
  ...(await original<typeof import('./instance-port')>()),
  heldSealedSession: () => () => Promise.resolve({ kind: 'open', token: 't', sealed: { call } }),
}));

const port = (): EventsPort =>
  createEventsPort({
    storage: signedInStorage(),
    loadedFrom: LOADED_LOCALLY,
    signingKey: () => Promise.reject(new Error('the scripted session needs none')),
  });

const answers = (status: number, body: unknown): void => {
  call.mockResolvedValue({ status, body });
};
const list = (events: unknown, over: object = {}): unknown => ({
  now: EVENTS_NOW,
  mayTakePart: 'member',
  events,
  ...over,
});

beforeEach(() => {
  call.mockReset();
});

describe('a whole answer', () => {
  it('leaves out what is no event, and keeps the rest soonest first', async () => {
    const id = (letter: string): string => letter.repeat(32);
    answers(
      200,
      list([
        answeredEvent({ eventId: id('b'), startsAt: EVENTS_NOW + 900 }),
        answeredEvent({ eventId: id('c'), name: '\u202E' }),
        null,
        answeredEvent({ eventId: id('a'), startsAt: EVENTS_NOW + 300 }),
      ]),
    );
    const told = await port().list();
    expect(told.kind === 'listed' && told.events.map((each) => each.eventId)).toEqual([
      id('a'),
      id('b'),
    ]);
  });

  it(`draws no more than ${String(MAXIMUM_EVENTS)}`, async () => {
    answers(200, list(Array.from({ length: MAXIMUM_EVENTS + 50 }, () => answeredEvent())));
    const told = await port().list();
    expect(told.kind === 'listed' && told.events.length).toBe(MAXIMUM_EVENTS);
  });

  it('takes a rider to be able to ride only where the server says member', async () => {
    for (const [word, may] of [
      ['member', true],
      ['guest', false],
      ['no', false],
      [undefined, false],
    ] as const) {
      answers(200, list([], { mayTakePart: word }));
      expect(await port().list()).toMatchObject({ kind: 'listed', mayTakePart: may });
    }
  });

  it.each([
    ['no time', list([], { now: undefined })],
    ['a time that is none', list([], { now: -1 })],
    ['no list', { now: EVENTS_NOW, mayTakePart: 'member' }],
    ['nothing', null],
    ['a page of another sort', '<html>'],
  ])('is no answer with %s', async (_what, body) => {
    answers(200, body);
    expect(await port().list()).toEqual({ kind: 'unreachable' });
  });

  it('is no answer about one ride when it is about another', async () => {
    answers(200, { now: EVENTS_NOW, mayTakePart: 'member', event: answeredEvent() });
    expect(await port().event('a'.repeat(32))).toMatchObject({ kind: 'event' });
    expect(await port().event('b'.repeat(32))).toEqual({ kind: 'unreachable' });
  });

  it.each([
    [401, 'unauthenticated', { kind: 'refused', reason: 'not-signed-in' }],
    [403, 'account_unconfirmed', { kind: 'refused', reason: 'account-unconfirmed' }],
    [403, 'forbidden', { kind: 'refused', reason: 'refused' }],
    [429, 'rate_limited', { kind: 'refused', reason: 'rate-limited' }],
    [500, 'internal', { kind: 'unreachable' }],
    [503, 'unavailable', { kind: 'unreachable' }],
  ])('%i %s is told as what it is', async (status, code, told) => {
    answers(status, { error: { code, message: 'No.' } });
    expect(await port().list()).toEqual(told);
    expect(await port().event('a'.repeat(32))).toEqual(told);
  });
});
