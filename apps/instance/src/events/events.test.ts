// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **Upcoming group rides on an instance** (#5129, ADR 0128 D-2, D-3.1, D-16.1),
 * through the routes a device calls, sealed, on a running listener — and what
 * they left behind, read from the database on a connection of its own.
 */

import { readFileSync } from 'node:fs';

import { afterEach, describe, expect, it } from 'vitest';

import {
  startIdentityInstance,
  testDevice,
  type IdentityInstance,
  type TestDevice,
} from '../auth/identity-testing.ts';
import { createRateLimiters } from '../auth/rate-limit.ts';
import { startModerationWorld, TEST_STATEMENT } from '../moderation/moderation-testing.ts';
import {
  codeOf as sealedCodeOf,
  answerTo,
  currentHybridKey,
  sealedCall,
  sealFor,
  sendEnvelope,
} from '../sealed/sealed-testing.ts';
import { openDatabase } from '../store/node-sqlite.ts';
import { createEventAdmissions } from './admissions.ts';
import { createEvents, EVENT_READS_PER_ATHLETE, MAXIMUM_LISTED_EVENTS } from './events.ts';
import { COURSE, eventFixture, EVENTS_ON, everyRow, WORLD_STARTS } from './events-testing.ts';
import type { EventCourse } from './plan.ts';
import { EVENT_ROUTES } from './routes.ts';

type Options = NonNullable<Parameters<typeof startIdentityInstance>[0]>;

let world: IdentityInstance | undefined;
afterEach(async () => {
  await world?.close();
  world = undefined;
});

async function start(options: Options = {}): Promise<IdentityInstance> {
  world = await startIdentityInstance({ ...EVENTS_ON, ...options });
  return world;
}

interface Rider {
  readonly device: TestDevice;
  readonly token: string;
  readonly athleteId: string;
}

async function riderIn(w: IdentityInstance, extra: Record<string, unknown> = {}): Promise<Rider> {
  const device = await testDevice();
  const signed = await w.signIn(device, extra);
  if (signed.status !== 200) throw new Error(JSON.stringify(signed.body));
  return {
    device,
    token: signed.body.sessionToken as string,
    athleteId: signed.body.athleteId as string,
  };
}

const ID = 'e1'.repeat(16);
const PATHS = ['/v1/events', `/v1/events/${ID}`];
/** Every call the table serves: the two reads, and *Join* (#5130), which makes a room. */
const CALLS = [
  ...PATHS.map((path) => ['GET', path] as const),
  ['POST', `/v1/events/${ID}/join`] as const,
];

const codeOf = (body: unknown): unknown => (body as { error?: { code?: unknown } }).error?.code;

describe('what a rider with an account reads', () => {
  it('lists what is upcoming, soonest first, and one event with the figures the app checks', async () => {
    const w = await start();
    const { token } = await riderIn(w);
    // Its id sorts first, so an order by id alone would show.
    const later = eventFixture({
      id: '02'.repeat(16),
      name: 'Later',
      startsAt: WORLD_STARTS + 9_000,
      endsAt: WORLD_STARTS + 12_600,
      laps: 3,
      minutes: null,
    });
    await w.freshRead(async (store) => {
      await store.putEvent(later);
      await store.putEvent(eventFixture());
    });
    const summary = {
      eventId: ID,
      name: 'Tuesday steady',
      kind: 'ride',
      state: 'planned',
      startsAt: WORLD_STARTS + 3_600,
      laps: null,
      minutes: 60,
      course: COURSE.course,
      loop: true,
      lengthMetres: COURSE.lengthMetres,
      climbMetres: COURSE.climbMetres,
      seats: 30,
      drafting: true,
      opening: 'as-planned',
    };
    // Exactly these fields: who is coming, how many, and who planned it are in none.
    expect(await w.call('GET', '/v1/events', { token })).toEqual({
      status: 200,
      body: {
        now: Math.floor(w.clock.ms / 1000),
        mayTakePart: 'member',
        events: [
          summary,
          {
            ...summary,
            eventId: later.id,
            name: 'Later',
            startsAt: later.startsAt,
            laps: 3,
            minutes: null,
          },
        ],
      },
    });
    expect(await w.call('GET', `/v1/events/${ID}`, { token })).toEqual({
      status: 200,
      body: {
        now: Math.floor(w.clock.ms / 1000),
        mayTakePart: 'member',
        event: { ...summary, routeSha256: COURSE.routeSha256, grades: COURSE.grades },
      },
    });
  });

  it('shows a ride until its length has passed, and a cancelled one until its start has', async () => {
    const w = await start();
    const { token } = await riderIn(w);
    const cancelled = 'e3'.repeat(16);
    const over = 'e4'.repeat(16);
    await w.freshRead(async (store) => {
      await store.putEvent(eventFixture());
      await store.putEvent(eventFixture({ id: cancelled }));
      await store.putEvent(eventFixture({ id: over, state: 'over' }));
      expect(await store.cancelEvent(cancelled, WORLD_STARTS)).toBe(true);
    });
    const shown = async (): Promise<string[]> => {
      const answer = await w.call('GET', '/v1/events', { token });
      return (answer.body as { events: { eventId: string; state: string }[] }).events.map(
        (each) => `${each.eventId.slice(0, 2)} ${each.state}`,
      );
    };
    const page = async (id: string): Promise<number> =>
      (await w.call('GET', `/v1/events/${id}`, { token })).status;
    expect(await shown()).toEqual(['e1 planned', 'e3 cancelled']);
    expect([await page(ID), await page(cancelled), await page(over)]).toEqual([200, 200, 404]);
    w.clock.ms = (WORLD_STARTS + 3_600) * 1000;
    expect(await shown()).toEqual(['e1 planned']);
    expect([await page(ID), await page(cancelled)]).toEqual([200, 404]);
    w.clock.ms = (WORLD_STARTS + 7_200) * 1000;
    expect(await shown()).toEqual([]);
    expect(await page(ID)).toBe(404);
  });

  it('answers an id nobody made and an ended event byte for byte alike', async () => {
    const w = await start();
    const { token } = await riderIn(w);
    await w.freshRead((store) => store.putEvent(eventFixture({ state: 'over' })));
    const ended = await w.call('GET', `/v1/events/${ID}`, { token });
    expect(ended.status).toBe(404);
    expect(await w.call('GET', `/v1/events/${'0'.repeat(32)}`, { token })).toEqual(ended);
    expect(await w.call('GET', '/v1/events/not-an-id', { token })).toEqual(ended);
  });

  it('lists at most the bound, the soonest of them', async () => {
    const w = await start({ unsynced: true });
    const { token } = await riderIn(w);
    await w.freshRead(async (store) => {
      for (let index = MAXIMUM_LISTED_EVENTS; index >= 0; index -= 1) {
        await store.putEvent(
          eventFixture({
            id: index.toString(16).padStart(32, '0'),
            startsAt: WORLD_STARTS + 600 + index,
          }),
        );
      }
    });
    const { events } = (await w.call('GET', '/v1/events', { token })).body as {
      events: { startsAt: number }[];
    };
    expect(events).toHaveLength(MAXIMUM_LISTED_EVENTS);
    expect(events[0]?.startsAt).toBe(WORLD_STARTS + 600);
    expect(events.at(-1)?.startsAt).toBe(WORLD_STARTS + 600 + MAXIMUM_LISTED_EVENTS - 1);
  });
});

describe('the one question, may this rider take part (D-16.1)', () => {
  it.each(['member', 'guest', 'no'] as const)(
    'says %s where the one function does, and shows the ride all the same',
    async (answer) => {
      const asked: string[] = [];
      const w = await start({
        mayTakePart: (caller) => {
          asked.push(caller.athleteId);
          return Promise.resolve(answer);
        },
      });
      const { token, athleteId } = await riderIn(w);
      await w.freshRead((store) => store.putEvent(eventFixture()));
      for (const path of PATHS) {
        const read = await w.call('GET', path, { token });
        expect(read.status, path).toBe(200);
        expect(read.body, path).toMatchObject({ mayTakePart: answer });
      }
      expect(asked).toEqual([athleteId, athleteId]);
    },
  );
});

describe('who is refused, before any event is read', () => {
  it('holds every route of the table to all five marks', () => {
    expect(EVENT_ROUTES.length).toBeGreaterThan(0);
    for (const route of EVENT_ROUTES) {
      expect(route, route.operationId).toMatchObject({
        auth: 'session',
        sealed: 'only',
        whileUnconfirmed: 'held',
      });
      // A read leaves no trace; a *Join* makes a room, and so is not one (#5130).
      expect(route.leavesNoTrace, route.operationId).toBe(
        route.method === 'GET' ? true : undefined,
      );
      expect(route.served, route.operationId).toBeTypeOf('function');
      expect(route.admitsPending, route.operationId).toBeUndefined();
      expect(route.admitsSuspended, route.operationId).toBeUndefined();
    }
  });

  it('refuses signed out, in plaintext and sealed, alike for an event that is there and one that is not', async () => {
    const w = await start();
    const { device, token } = await riderIn(w);
    await w.freshRead((store) => store.putEvent(eventFixture()));
    for (const [method, path] of [...CALLS, ['GET', `/v1/events/${'0'.repeat(32)}`] as const]) {
      const plain = await fetch(`${w.url}${path}`, {
        method,
        headers: { authorization: `Bearer ${token}` },
      });
      expect([plain.status, codeOf(await plain.json())], path).toEqual([403, 'sealed_required']);
      const signedOut = await sealedCall(w, { method, path, signer: device.signingKey });
      expect(sealedCodeOf(signedOut), path).toBe('unauthenticated');
    }
  });

  it('refuses an account whose address is not confirmed, on `GET` too', async () => {
    const w = await start({ emailRecovery: true, usernames: 'required' });
    const { token } = await riderIn(w, {
      username: 'unconfirmed',
      recoveryEmail: 'unconfirmed@example.org',
      confirmsAdult: true,
      consentsToHealthData: true,
      healthDataConsentVersion: (await import('../auth/health-data-consent.ts'))
        .CURRENT_HEALTH_DATA_CONSENT_VERSION,
    });
    await w.freshRead((store) => store.putEvent(eventFixture()));
    for (const [method, path] of [...CALLS, ['GET', `/v1/events/${'0'.repeat(32)}`] as const]) {
      const answer = await w.call(method, path, { token });
      expect(codeOf(answer.body), path).toBe('account_unconfirmed');
    }
  });

  it('refuses a suspended account, and one awaiting approval', async () => {
    const w = await startModerationWorld({ ...EVENTS_ON });
    world = w;
    await w.freshRead((store) => store.putEvent(eventFixture()));
    const leaving = await w.rider('Leaving');
    await w.as(w.owner, 'POST', `/v1/moderation/athletes/${leaving.athleteId}/suspend`, {
      reason: 'Cheating',
      statement: TEST_STATEMENT,
    });
    const opened = await w.call('POST', '/v1/auth/leave-session', {
      body: await leaving.device.statement(await w.nonceFor(leaving.device)),
    });
    const token = (opened.body as { sessionToken: string }).sessionToken;
    for (const [method, path] of CALLS) {
      const answer = await sealedCall(w, {
        method,
        path,
        token,
        signer: leaving.device.signingKey,
      });
      expect(sealedCodeOf(answer), path).toBe('account_suspended');
    }
    await w.close();
    world = undefined;
    const approving = await start({ registration: 'approval' });
    await approving.freshRead((store) => store.putEvent(eventFixture()));
    const waiting = await riderIn(approving);
    for (const [method, path] of CALLS) {
      const answer = await approving.call(method, path, { token: waiting.token });
      expect(codeOf(answer.body), path).toBe('registration_pending');
    }
  });

  it('is off until the operator turns it on, and public rooms do not', async () => {
    for (const options of [
      { config: {} },
      {
        config: {
          ...EVENTS_ON.config,
          legal: { ...EVENTS_ON.config.legal, events: false, publicRooms: true },
        },
      },
    ]) {
      const w = await start(options);
      const { token } = await riderIn(w);
      await w.freshRead((store) => store.putEvent(eventFixture()));
      const nowhere = await w.call('GET', '/v1/no-such-route', { token });
      expect(nowhere.status).toBe(404);
      const plain = await (await fetch(`${w.url}/v1/no-such-route`)).text();
      for (const [method, path] of CALLS) {
        expect(await w.call(method, path, { token }), path).toEqual(nowhere);
        const outside = await fetch(`${w.url}${path}`, { method });
        expect([outside.status, await outside.text()], path).toEqual([404, plain]);
      }
      await w.close();
      world = undefined;
    }
  });
});

describe('no trace of who asked, or when (D-2.6)', () => {
  it('changes no row of any table, the device’s last used time included, in either suite', async () => {
    const w = await start();
    // As an operator's `instance-key rotate --hybrid` leaves it: both suites served.
    await w.instanceKeys.rotate({ hybrid: true });
    const { device, token } = await riderIn(w);
    await w.freshRead((store) => store.putEvent(eventFixture()));
    // Everything the instance does by itself on a request is done once first.
    await w.call('GET', '/v1/auth/account', { token });
    const hybrid = await currentHybridKey(w);
    w.clock.ms += 120_000;
    const issuedAt = Math.floor(w.clock.ms / 1000);
    const call = { token, signer: device.signingKey, issuedAt };
    const classical = await Promise.all(PATHS.map((path) => sealFor(w, { ...call, path })));
    const sealed = await Promise.all(
      PATHS.map((path) => sealFor(w, { ...call, path, instanceKey: hybrid })),
    );
    const before = everyRow(w.path);
    // The classical ones first: a device that has sealed `v: 2` may not go back.
    for (const request of [...classical, ...sealed]) {
      const answer = await answerTo(request, await sendEnvelope(w.url, request.envelope, token));
      expect(answer.reply?.status, JSON.stringify(answer.body)).toBe(200);
      expect(everyRow(w.path)).toBe(before);
    }
    // The control: any other read by the same device does leave a row.
    const other = await sealFor(w, { ...call, path: '/v1/auth/account', instanceKey: hybrid });
    expect(
      (await answerTo(other, await sendEnvelope(w.url, other.envelope, token))).reply?.status,
    ).toBe(200);
    expect(everyRow(w.path)).not.toBe(before);
  });

  it('names nobody in the log: not who asked, nor for which event', async () => {
    const w = await start();
    const { device, token, athleteId } = await riderIn(w, { displayName: 'Bea Named' });
    await w.freshRead((store) => store.putEvent(eventFixture()));
    const from = w.instance.lines.length;
    for (const path of [...PATHS, `/v1/events/${'0'.repeat(32)}`])
      await w.call('GET', path, { token });
    const said = w.instance.lines.slice(from).join('\n');
    expect(said).not.toBe('');
    for (const secret of [
      athleteId,
      'Bea Named',
      device.publicKey,
      token,
      ID,
      'Tuesday',
      '127.0.0.1',
    ]) {
      expect(said).not.toContain(secret);
    }
  });

  it('answers about one event in one size, whichever course it is on, refusals too', async () => {
    const w = await start();
    const { device, token } = await riderIn(w);
    const { courses } = JSON.parse(
      readFileSync(new URL('../../../web/event-courses.json', import.meta.url), 'utf8'),
    ) as { courses: EventCourse[] };
    const idOf = (index: number) => index.toString(16).padStart(32, '0');
    await w.freshRead(async (store) => {
      for (const [index, course] of courses.entries()) {
        // The longest name there can be, on one of them and the next: 32 letters of 4 bytes.
        const name = index % 2 === 0 ? 'Short' : '\u{1D538}'.repeat(32);
        await store.putEvent(eventFixture({ id: idOf(index), name, ...course }));
      }
    });
    const asked = async (path: string, extra: Partial<Parameters<typeof sealFor>[1]> = {}) => {
      const sealed = await sealFor(w, { path, token, signer: device.signingKey, ...extra });
      const response = await sendEnvelope(w.url, sealed.envelope, extra.token ?? token);
      return answerTo(sealed, response);
    };
    const answers = await Promise.all(
      courses.map((_, index) => asked(`/v1/events/${idOf(index)}`)),
    );
    for (const [index, { course, grades }] of courses.entries()) {
      expect(answers[index]?.body, course).toMatchObject({ event: { course, grades } });
    }
    const missing = await asked(`/v1/events/${'f'.repeat(32)}`);
    expect(sealedCodeOf(missing)).toBe('not_found');
    // Refused before any route is reached: signed by nobody's key, and too old.
    const forged = await asked(`/v1/events/${idOf(0)}`, {
      signer: (await testDevice()).signingKey,
    });
    expect(sealedCodeOf(forged)).toBe('bad_signature');
    const sizes = [...answers, missing, forged].map((each) => each.raw.length);
    expect(new Set(sizes), sizes.join(' ')).toEqual(new Set([sizes[0]]));
    // The control: another route's answer is as long as it needs to be.
    expect((await asked('/v1/events/no/such')).raw.length).toBeLessThan(sizes[0] ?? 0);
  });

  it('still refuses the same sealed read sent twice', async () => {
    const w = await start();
    const { device, token } = await riderIn(w);
    const request = await sealFor(w, { path: '/v1/events', token, signer: device.signingKey });
    const first = await answerTo(request, await sendEnvelope(w.url, request.envelope, token));
    expect(first.reply?.status).toBe(200);
    const again = await answerTo(request, await sendEnvelope(w.url, request.envelope, token));
    expect(sealedCodeOf(again)).toBe('replayed');
  });

  it('keeps the trace of every request that writes: the mark is the route’s, not the path’s word', async () => {
    const w = await start();
    const { device, token } = await riderIn(w);
    w.clock.ms += 120_000;
    const before = everyRow(w.path);
    // A `POST` to an event's address is no route of ours, and leaves its replay row.
    await sealedCall(w, {
      method: 'POST',
      path: '/v1/events',
      body: {},
      token,
      signer: device.signingKey,
    });
    expect(everyRow(w.path)).not.toBe(before);
  });
});

describe('how often one account may ask', () => {
  it('refuses past the limit, over both routes together, and no other account with it', async () => {
    const w = await start({ eventReads: { limit: 2, windowMs: 60_000 } });
    const bea = await riderIn(w);
    const carl = await riderIn(w);
    await w.freshRead((store) => store.putEvent(eventFixture()));
    const ask = async (rider: Rider, path: string): Promise<number> =>
      (await w.call('GET', path, { token: rider.token })).status;
    expect([await ask(bea, PATHS[0] as string), await ask(bea, PATHS[1] as string)]).toEqual([
      200, 200,
    ]);
    expect([await ask(bea, PATHS[0] as string), await ask(bea, PATHS[1] as string)]).toEqual([
      429, 429,
    ]);
    expect(await ask(carl, PATHS[0] as string)).toBe(200);
  });

  it('is counted in the set the instance sweeps, so no account id outlives its window', async () => {
    let now = 0;
    const limiters = createRateLimiters(() => now);
    const events = createEvents({
      store: {
        listEvents: () => Promise.resolve([]),
        getEvent: () => Promise.resolve(undefined),
        openEventRoom: () => Promise.resolve(undefined),
        hasOpenEventRoom: () => Promise.resolve(false),
        isRemovedFromEvent: () => Promise.resolve(false),
      },
      now: () => now,
      limiters,
      admissions: createEventAdmissions(() => now),
      saidAdult: () => Promise.resolve(true),
    });
    await events.list({ athleteId: 'a' } as Parameters<typeof events.list>[0]);
    expect(limiters.size).toBe(1);
    now += EVENT_READS_PER_ATHLETE.windowMs;
    limiters.sweep();
    expect(limiters.size).toBe(0);
  });
});

describe('the row (ADR 0128 D-1.1)', () => {
  it('has no column that could name a rider, and says so to the schema', async () => {
    const w = await start();
    const database = openDatabase(w.path);
    try {
      const columns = (
        database.prepare("SELECT name FROM pragma_table_info('event')").all() as { name: string }[]
      ).map((column) => column.name);
      expect(columns.sort()).toEqual(
        [
          'climb_metres',
          'could_not_start',
          'course',
          'created_at',
          'drafting',
          'ends_at',
          'grades',
          'id',
          'kind',
          'laps',
          'length_metres',
          'minutes',
          'name',
          'route_loop',
          'route_sha256',
          'seats',
          'starts_at',
          'state',
        ].sort(),
      );
      expect(database.prepare("SELECT * FROM pragma_foreign_key_list('event')").all()).toEqual([]);
    } finally {
      database.close();
    }
  });

  it.each([
    ['an id that is not 32 hex digits', { id: 'x'.repeat(32) }],
    ['a name with a NUL', { name: 'Tue\0sday' }],
    ['no name', { name: '' }],
    ['a kind of its own', { kind: 'party' as 'ride' }],
    ['a state of its own', { state: 'full' as 'planned' }],
    ['laps and minutes', { laps: 2, minutes: 60 }],
    ['neither laps nor minutes', { laps: null, minutes: null }],
    ['an end before its start', { endsAt: WORLD_STARTS }],
    ['19 seats', { seats: 19 }],
    ['51 seats', { seats: 51 }],
    ['a digest that is not one', { routeSha256: 'C5'.repeat(32) }],
    ['a course of no length', { lengthMetres: 0 }],
  ])('refuses %s', async (_what, wrong) => {
    const w = await start();
    await expect(w.freshRead((store) => store.putEvent(eventFixture(wrong)))).rejects.toThrow(
      /constraint/i,
    );
  });

  it('is never cancelled twice, nor once it has ended', async () => {
    const w = await start();
    await w.freshRead(async (store) => {
      await store.putEvent(eventFixture());
      await store.putEvent(eventFixture({ id: 'e2'.repeat(16) }));
      expect(await store.cancelEvent('0'.repeat(32), WORLD_STARTS)).toBe(false);
      expect(await store.cancelEvent(ID, WORLD_STARTS + 7_200)).toBe(false);
      expect(await store.cancelEvent(ID, WORLD_STARTS)).toBe(true);
      expect(await store.cancelEvent(ID, WORLD_STARTS)).toBe(false);
      // The other is as it was.
      expect((await store.getEvent('e2'.repeat(16), WORLD_STARTS))?.state).toBe('planned');
    });
  });
});
