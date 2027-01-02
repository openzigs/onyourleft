// SPDX-License-Identifier: AGPL-3.0-or-later

import { afterEach, describe, expect, it } from 'vitest';

import { ITEM_KEYS, MESSAGE_FIELDS } from '@onyourleft/protocol';

import { COUNTRY_FILE_PROBLEMS } from './auth/country-file.ts';
import { startTestInstance, type TestInstance } from './instance-testing.ts';
import {
  LOGGED_CLOSE_REASONS,
  LOGGED_FILE_PROBLEMS,
  LOGGED_ITEM_EVENTS,
  LOGGED_ITEM_KEYS,
  logEvent,
  loggedMethod,
  isProblem,
  logUnhandled,
  REDACTED,
  redacted,
} from './log.ts';
import * as closeCodes from './room/close-codes.ts';

let running: TestInstance | undefined;
afterEach(async () => {
  await running?.listening.close();
  running = undefined;
});

const TOKEN = 'oyl-device-token-5f2c9e1b';
const LATITUDE = '51.501364';
const LONGITUDE = '-0.141890';

describe('what the instance logs about a request (#767)', () => {
  it('writes no body, no token and no coordinate, whatever the request carried', async () => {
    running = await startTestInstance({ config: { bodyLimitBytes: 1024 * 1024 } });
    const body = JSON.stringify({ lat: Number(LATITUDE), lon: Number(LONGITUDE), note: 'ride' });
    const requests = [
      // A matched route, carrying all three.
      fetch(`${running.url}/health?token=${TOKEN}&lat=${LATITUDE}`, {
        headers: { authorization: `Bearer ${TOKEN}`, cookie: `session=${TOKEN}` },
      }),
      // An unmatched path that IS the secret, with a body.
      fetch(`${running.url}/v1/rides/${TOKEN}/${LATITUDE},${LONGITUDE}`, {
        method: 'POST',
        headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
        body,
      }),
      // The wrong method on a real route, with the same body.
      fetch(`${running.url}/source?lon=${LONGITUDE}`, { method: 'PUT', body }),
    ];
    const statuses = await Promise.all(requests.map(async (request) => (await request).status));
    expect(statuses).toEqual([200, 404, 405]);

    const written = running.lines.join('\n');
    expect(running.lines).toHaveLength(3);
    for (const secret of [
      TOKEN,
      LATITUDE,
      LONGITUDE,
      '51.50',
      '0.1418',
      'Bearer',
      'ride',
      'rides',
    ]) {
      expect(written).not.toContain(secret);
    }
    // …while still saying something useful: what matched, and how it ended.
    expect(running.lines.map((line) => JSON.parse(line) as Record<string, unknown>)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ event: 'request', method: 'GET', route: '/health', status: 200 }),
        expect.objectContaining({ event: 'request', method: 'POST', route: null, status: 404 }),
        expect.objectContaining({ event: 'request', method: 'PUT', route: null, status: 405 }),
      ]),
    );
  });

  it('logs an exception by its name, never its message', () => {
    const lines: string[] = [];
    logUnhandled((line) => lines.push(line), null, new RangeError(`bad ${LATITUDE}`));
    const odd = new Error('x');
    odd.name = `Name with ${TOKEN} in it`;
    logUnhandled((line) => lines.push(line), null, odd);
    logUnhandled((line) => lines.push(line), null, 'a thrown string');
    expect(lines).toEqual([
      '{"event":"unhandled","route":null,"error":"RangeError"}',
      '{"event":"unhandled","route":null,"error":"unknown"}',
      '{"event":"unhandled","route":null,"error":"unknown"}',
    ]);
  });

  it('logs a method it does not know as OTHER', () => {
    expect(loggedMethod('GET')).toBe('GET');
    expect(loggedMethod(`X-${TOKEN}`)).toBe('OTHER');
  });

  it('passes every line through one redaction: a token, a signature, a latitude and a display name do not survive — #791', () => {
    const lines: string[] = [];
    const signature = 'ab'.repeat(64);
    logEvent((line) => lines.push(line), 'sign-in', {
      sessionToken: TOKEN,
      signature,
      latitude: Number(LATITUDE),
      displayName: 'Ann Rider',
      nested: { lat: LATITUDE },
      // Under a key that IS loggable, a long secret is still cut.
      code: signature,
      status: 401,
    });
    const written = lines.join('');
    for (const secret of [TOKEN, signature, LATITUDE, '51.50', 'Ann Rider']) {
      expect(written).not.toContain(secret);
    }
    expect(JSON.parse(lines[0] ?? '{}')).toEqual({
      event: 'sign-in',
      sessionToken: REDACTED,
      signature: REDACTED,
      latitude: REDACTED,
      displayName: REDACTED,
      nested: REDACTED,
      code: REDACTED,
      status: 401,
    });
  });

  it('keeps a room-socket-closed line’s room, reason and count, and nothing else under those keys — #1402', () => {
    const lines: string[] = [];
    const sink = (line: string): void => {
      lines.push(line);
    };
    const room = 'f97eae750123456789abcdef01234567';
    logEvent(sink, 'room-socket-closed', { worker: 1, room, reason: 'too-slow', count: 27 });
    // The boundary: a room that has closed none for that socket yet still logs its count.
    logEvent(sink, 'room-socket-closed', { worker: 1, count: 0 });
    // The same keys holding something else: free text, a token, a coordinate.
    logEvent(sink, 'room-socket-closed', {
      worker: 1,
      room: TOKEN,
      reason: 'Ann Rider was rude',
      count: Number(LATITUDE),
      // Named like an Object.prototype member: not one of the event's own keys.
      toString: TOKEN,
      constructor: TOKEN,
    });
    // A count that is an integer but not one a room could have closed.
    logEvent(sink, 'room-socket-closed', { worker: 1, count: -1 });
    // And on any other event, those keys are still not loggable.
    logEvent(sink, 'room-report', { room, reason: 'too-slow', count: 1 });
    expect(lines.map((line) => JSON.parse(line) as unknown)).toEqual<Record<string, unknown>[]>([
      { event: 'room-socket-closed', worker: 1, room, reason: 'too-slow', count: 27 },
      { event: 'room-socket-closed', worker: 1, count: 0 },
      {
        event: 'room-socket-closed',
        worker: 1,
        room: REDACTED,
        reason: REDACTED,
        count: REDACTED,
        toString: REDACTED,
        constructor: REDACTED,
      },
      { event: 'room-socket-closed', worker: 1, count: REDACTED },
      { event: 'room-report', room: REDACTED, reason: REDACTED, count: REDACTED },
    ]);
    const written = lines.join('');
    for (const secret of [TOKEN, 'Ann Rider', LATITUDE, '51.50']) {
      expect(written).not.toContain(secret);
    }
  });

  it('keeps an analysis-job line’s run figures as whole numbers, and nothing else under those keys — #2840', () => {
    const lines: string[] = [];
    const sink = (line: string): void => {
      lines.push(line);
    };
    const figures = { turns: 3, toolCalls: 2, toolsUsed: 1, tokensIn: 4_812, tokensOut: 0 };
    logEvent(sink, 'analysis-job', { state: 'succeeded', ...figures, ms: 61_250 });
    logEvent(sink, 'analysis-job', {
      state: 'failed',
      turns: 'goals',
      toolCalls: -1,
      toolsUsed: 1.5,
      tokensIn: TOKEN,
      tokensOut: Number(LATITUDE),
    });
    // On any other event, those keys are not loggable.
    logEvent(sink, 'room-report', figures);
    expect(lines.map((line) => JSON.parse(line) as unknown)).toEqual<Record<string, unknown>[]>([
      { event: 'analysis-job', state: 'succeeded', ...figures, ms: 61_250 },
      {
        event: 'analysis-job',
        state: 'failed',
        turns: REDACTED,
        toolCalls: REDACTED,
        toolsUsed: REDACTED,
        tokensIn: REDACTED,
        tokensOut: REDACTED,
      },
      {
        event: 'room-report',
        turns: REDACTED,
        toolCalls: REDACTED,
        toolsUsed: REDACTED,
        tokensIn: REDACTED,
        tokensOut: REDACTED,
      },
    ]);
  });

  it('keeps a room-item-event line’s room, rider number, event and item key, and nothing else — #1909', () => {
    const lines: string[] = [];
    const sink = (line: string): void => {
      lines.push(line);
    };
    const room = 'f97eae750123456789abcdef01234567';
    logEvent(sink, 'room-item-event', {
      worker: 0,
      room,
      riderId: 3,
      itemEvent: 'hit',
      item: 'crosswind-gust',
    });
    // The same keys holding something else: an athlete id, a name, a place.
    logEvent(sink, 'room-item-event', {
      worker: 0,
      room: 'athlete-7f3a',
      riderId: Number(LATITUDE),
      itemEvent: 'Ann Rider hit Bea',
      item: 'banana',
      // And what a careless caller might add: never kept.
      athleteId: 'athlete-7f3a',
      displayName: 'Ann Rider',
      latitude: Number(LATITUDE),
      raceOffset: 9.5,
    });
    // A rider number that is a whole number but not one a room seats.
    logEvent(sink, 'room-item-event', { riderId: -1, itemEvent: 'use', item: 'tow' });
    // And on any other event, those keys are not loggable.
    logEvent(sink, 'room-report', { riderId: 3, itemEvent: 'hit', item: 'tow' });
    expect(lines.map((line) => JSON.parse(line) as unknown)).toEqual<Record<string, unknown>[]>([
      {
        event: 'room-item-event',
        worker: 0,
        room,
        riderId: 3,
        itemEvent: 'hit',
        item: 'crosswind-gust',
      },
      {
        event: 'room-item-event',
        worker: 0,
        room: REDACTED,
        riderId: REDACTED,
        itemEvent: REDACTED,
        item: REDACTED,
        athleteId: REDACTED,
        displayName: REDACTED,
        latitude: REDACTED,
        raceOffset: REDACTED,
      },
      { event: 'room-item-event', riderId: REDACTED, itemEvent: 'use', item: 'tow' },
      { event: 'room-report', riderId: REDACTED, itemEvent: REDACTED, item: REDACTED },
    ]);
    const written = lines.join('');
    for (const secret of ['athlete-7f3a', 'Ann Rider', LATITUDE, '51.50', 'banana']) {
      expect(written).not.toContain(secret);
    }
  });

  it('logs every item key and event the protocol has, and the log’s lists are the protocol’s — #1909', () => {
    expect(LOGGED_ITEM_KEYS).toEqual(new Set(ITEM_KEYS));
    expect(LOGGED_ITEM_EVENTS).toEqual(
      new Set(MESSAGE_FIELDS.frame.itemEvents.shape.items.slots[1].shape.values),
    );
  });

  it('keeps every fixed close reason a room closes with, and the log’s list is the rooms’ — #1402', () => {
    // Every close frame `room/close-codes.ts` exports, read off the module.
    const frames = Object.values(closeCodes).flatMap((value): unknown[] =>
      typeof value === 'object' && 'code' in value ? [value] : Object.values(value),
    ) as { reason: string }[];
    const reasons = new Set(frames.map((frame) => frame.reason));
    expect(LOGGED_CLOSE_REASONS).toEqual(reasons);
    const lines: string[] = [];
    for (const reason of reasons) {
      logEvent((line) => lines.push(line), 'room-socket-closed', { reason });
    }
    expect(lines.map((line) => (JSON.parse(line) as { reason: unknown }).reason)).toEqual([
      ...reasons,
    ]);
  });
});

describe('the file of countries, in the log (#5122)', () => {
  it('keeps every problem it can have, and the log’s list is the file’s; and nothing else of it', () => {
    expect(LOGGED_FILE_PROBLEMS).toEqual(new Set(COUNTRY_FILE_PROBLEMS));
    const lines: string[] = [];
    logEvent((line) => lines.push(line), 'country-file', {
      state: 'refused',
      problem: '203.0.113.7',
      path: '/data/countries.csv',
      rows: -1,
    });
    expect(JSON.parse(lines[0] ?? '')).toEqual({
      event: 'country-file',
      state: 'refused',
      problem: REDACTED,
      path: REDACTED,
      rows: REDACTED,
    });
  });
});

describe('which written lines are problems (#2614)', () => {
  // The closed list is the feature's whole policy: each event once as a
  // problem and once as not, so neither side can move unseen.
  const cases: readonly (readonly [string, Record<string, unknown>, boolean])[] = [
    ['5xx request', { event: 'request', status: 500 }, true],
    ['4xx request', { event: 'request', status: 404 }, false],
    ['unhandled', { event: 'unhandled' }, true],
    ['room worker died', { event: 'room-worker-died' }, true],
    ['room write failed', { event: 'room-write-failed' }, true],
    ['rooms sweep failed', { event: 'rooms-sweep-failed' }, true],
    ['history index failed', { event: 'history-index-failed' }, true],
    ['voice request failed', { event: 'voice-failed' }, true],
    ['refusing to serve', { event: 'refusing' }, true],
    // #3991: a job on the rider's own key whose reservation could not be released.
    ['hosted-AI release failed', { event: 'hosted-ai-release-failed' }, true],
    // #4002: the project's key has no credit left.
    ['hosted-AI no credit', { event: 'hosted-ai-no-credit' }, true],
    ['analysis job failed', { event: 'analysis-job', state: 'failed' }, true],
    ['analysis job done', { event: 'analysis-job', state: 'done' }, false],
    // #2859: each is optional — not set is not a problem; set and not working is.
    ['analysis model not set', { event: 'analysis-model', state: 'off', code: 'not-set' }, false],
    ['analysis model off', { event: 'analysis-model', state: 'off', code: 'not-local' }, true],
    ['analysis model on', { event: 'analysis-model', state: 'on' }, false],
    ['picture model not set', { event: 'picture-model', state: 'off', code: 'not-set' }, false],
    ['picture model off', { event: 'picture-model', state: 'off', code: 'no-server' }, true],
    ['picture model on', { event: 'picture-model', state: 'on' }, false],
    ['history index not set', { event: 'history-index', state: 'off', code: 'not-set' }, false],
    ['history index off', { event: 'history-index', state: 'off', code: 'bad-model' }, true],
    ['history index on', { event: 'history-index', state: 'on' }, false],
    ['keys not ready', { event: 'instance-keys', state: 'no-secret' }, true],
    ['keys ready', { event: 'instance-keys', state: 'ready' }, false],
    ['hosted key without secret', { event: 'hosted-model-key', state: 'no-secret' }, true],
    ['hosted key unreadable', { event: 'hosted-model-key', state: 'unreadable' }, true],
    ['hosted key fine', { event: 'hosted-model-key', state: 'ready' }, false],
    ['voice refused', { event: 'voice', state: 'off', code: 'bad-key' }, true],
    ['voice merely unset', { event: 'voice', state: 'off', code: 'not-set' }, false],
    ['voice on', { event: 'voice', state: 'on' }, false],
    ['room lost', { event: 'room-socket-closed', reason: 'room-lost' }, true],
    ['client-side close', { event: 'room-socket-closed', reason: 'server-stopping' }, false],
    // #3734: a mail not sent, by the transport or by the day's budget.
    ['mail failed', { event: 'mail', state: 'failed', code: 'tls' }, true],
    ['mail refused by the budget', { event: 'mail', state: 'refused', code: 'budget' }, true],
    ['mail sent', { event: 'mail', state: 'sent' }, false],
    ['a phone alert not taken', { event: 'phone-alert', state: 'failed', code: 'quota' }, true],
    ['an event not on the list', { event: 'listening' }, false],
  ];

  it.each(cases)('%s', (_name, line, expected) => {
    expect(isProblem(line)).toBe(expected);
  });
});

describe('the line for an address that is still the template’s example (#2855)', () => {
  it('keeps where the page that says what to set is, and never an address it was given', () => {
    const line = { event: 'example-address', open: 'http://localhost:8788/setup' };
    expect(redacted(line)).toEqual(line);
    expect(
      redacted({
        event: 'example-address',
        open: 'https://onyourleft.your-tailnet.ts.net/setup',
        origin: 'https://onyourleft.your-tailnet.ts.net',
      }),
    ).toEqual({ event: 'example-address', open: REDACTED, origin: REDACTED });
    // Only `localhost`: the setup's one address (ADR 0080 D-1), never another host's.
    expect(redacted({ event: 'example-address', open: 'http://127.0.0.1:8788/setup' })).toEqual({
      event: 'example-address',
      open: REDACTED,
    });
  });
});

describe('the first-run setup’s start line (#2784, ADR 0080 D-2)', () => {
  it('keeps where the setup is, where its code is and when it ends, and nothing else of any shape', () => {
    expect(
      redacted({
        event: 'first-run-setup',
        open: 'http://localhost:8788/setup',
        codeIn: 'secrets/setup-code',
        validUntil: '2026-11-18T14:05:00.000Z',
      }),
    ).toEqual({
      event: 'first-run-setup',
      open: 'http://localhost:8788/setup',
      codeIn: 'secrets/setup-code',
      validUntil: '2026-11-18T14:05:00.000Z',
    });
    // A code, an address that is not the loopback page, a path on the host: redacted whole.
    expect(
      redacted({
        event: 'first-run-setup',
        open: 'http://127.0.0.1:8788/setup?code=k7mq-x3ra-p9tz-wc4e',
        codeIn: '/run/secrets/onyourleft/setup-code',
        validUntil: 'k7mq-x3ra-p9tz-wc4e',
      }),
    ).toEqual({
      event: 'first-run-setup',
      open: REDACTED,
      codeIn: REDACTED,
      validUntil: REDACTED,
    });
  });
});
