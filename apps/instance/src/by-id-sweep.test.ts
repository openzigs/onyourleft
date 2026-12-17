// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **Every route with a path parameter, called by rider B with rider A's ids**
 * (#4448, item 5 of #4283's privacy audit).
 *
 * `store/sql-store.scoping.test.ts` proves each store read returns only its
 * caller's rows. What it cannot see is a SERVICE that hands a correctly scoped
 * store method the wrong athlete id — the route's `params` owner, say, rather
 * than the session's. Only a call through the real listener sees that, so
 * this file makes one of each entity as rider A and calls every route that
 * takes an id in its path as rider B.
 *
 * ## Derived from the route table
 *
 * {@link PATH_ROUTES} is every route in `ROUTES` with a `{name}` in its path.
 * A moderators' or the owner's route is swept with no entry here (B is no
 * moderator, so it must answer as an address with no route). Every other one
 * needs an entry in {@link SWEEP}, and the first test fails until it has one:
 *
 * - `hidden` — B's call about A's entity must answer byte for byte what B's
 *   call about an entity nobody holds answers, and leave everything of A's
 *   that A can read ({@link snapshotOfA}) as it was. A control then makes the
 *   same call as A (or as the entry says), which must answer differently or
 *   change what A reads — so a probe whose path is wrong cannot pass by
 *   answering `not_found` to everybody.
 * - `byDesign` — the route reaches another rider's entity on purpose (a
 *   public profile, a published segment, a board). B's call must succeed, so
 *   the entry's reason stays true, and the entry names the test that holds
 *   its own rule.
 *
 * The probes run in three passes, in file order: B's calls about A's hidden
 * entities, while every entity is intact; B's by-design calls, some of which
 * change A's board; and the controls, which change A's own data, the
 * destructive ones last.
 */

import type { ScreenedWriteUp } from '@onyourleft/analysis';
import { LINK_PURPOSE } from '@onyourleft/domain';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { jobBody } from './analysis/jobs-testing.ts';
import type { AnalysisEngine } from './analysis/jobs.ts';
import { testDevice } from './auth/identity-testing.ts';
import {
  startModerationWorld,
  TEST_STATEMENT,
  type ModerationWorld,
  type Rider,
} from './moderation/moderation-testing.ts';
import { fakeRoomRouter } from './operate/rooms-testing.ts';
import { assessReadiness } from './readiness.ts';
import type { Route } from './route-kit.ts';
import { madePublicRoom, madeRoom, PUBLIC_ROOMS_ON } from './rooms/rooms-testing.ts';
import { ROUTES } from './routes.ts';
import { definitionFixture, RIDE_STARTED_AT } from './segments/segments-testing.ts';
import { corpusFile, longGpx, uploadBody } from './sync/sync-testing.ts';

/** Every `{name}` in a route's path, in order. */
const paramsOf = (route: Route): string[] =>
  [...route.path.matchAll(/\{([A-Za-z]+)\}/g)].map((match) => match[1] ?? '');

const PATH_ROUTES = ROUTES.filter((route) => paramsOf(route).length > 0);
const isStaff = (route: Route): boolean =>
  route.reaches === 'moderation' || route.reaches === 'owner';
const STAFF_ROUTES = PATH_ROUTES.filter(isStaff);

/** One of each entity, made as rider A (and the few made by others). */
interface Fixtures {
  readonly a: Rider;
  /** Rider B: an ordinary rider, eligible for public rooms, with a ride of their own. */
  readonly b: Rider;
  /** A third rider, whom A blocks and B blocks and unblocks. */
  readonly c: Rider;
  /** The SHA-256 of A's synced ride: public, with race consent and a race route. */
  readonly content: string;
  /** The key of A's `note` sync item. */
  readonly itemKey: string;
  /** A's analysis job, run to its end. */
  readonly jobId: string;
  /** A segment A published, with an effort of A's and one of B's on it. */
  readonly segmentId: string;
  /** A's effort on it, as its board names it. */
  readonly effortId: string;
  /** A private room A made, still open. */
  readonly room: string;
  /** A private race A made, over, with A's result in it. */
  readonly race: string;
  /** A public room A made. */
  readonly publicRoom: string;
  /** The handle of A's block of C. */
  readonly handle: string;
  /** A's second device's key. */
  readonly secondKey: string;
  /** A device key nobody holds. */
  readonly strangerKey: string;
  /** The statement of reasons about A (their display name hidden). */
  readonly statementId: string;
  /** A rider's appeal, a report by A and a notice, for the moderators' routes. */
  readonly appealId: string;
  readonly reportId: string;
  readonly noticeId: string;
  /** The race route A's ride is offered as a ghost on. */
  readonly raceRoute: string;
}

/** The value of each path parameter that names A's entity. */
const valuesOf = (fx: Fixtures): Readonly<Record<string, string>> => ({
  content: fx.content,
  jobId: fx.jobId,
  segmentId: fx.segmentId,
  effortId: fx.effortId,
  roomId: fx.room,
  statementId: fx.statementId,
  handle: fx.handle,
  publicKey: fx.secondKey,
  kind: 'note',
  key: fx.itemKey,
  athleteId: fx.a.athleteId,
  appealId: fx.appealId,
  reportId: fx.reportId,
  noticeId: fx.noticeId,
  route: fx.raceRoute,
});

/**
 * An id of the same shape that nobody holds: a number nobody was given, a
 * device key nobody registered, or each character of the id changed within
 * its class, so a format check answers it exactly as it answers the real one.
 */
const absentLike = (name: string, value: string, fx: Fixtures): string =>
  name === 'kind'
    ? value
    : name === 'publicKey'
      ? fx.strangerKey
      : /^\d+$/.test(value)
        ? '987654321'
        : value.replace(/[0-9a-zA-Z]/g, (char) => (char === 'f' ? 'e' : 'f'));

interface Hidden {
  readonly kind: 'hidden';
  /** Values in place of {@link valuesOf}'s for this route. */
  readonly values?: (fx: Fixtures) => Readonly<Record<string, string>>;
  /** Which parameters the "nobody holds it" call changes: every one but `kind` unless named. */
  readonly absent?: readonly string[];
  readonly body?: unknown;
  /** The control's caller and values, when it is not A on the same path. */
  readonly control?: (fx: Fixtures) => {
    readonly as: Rider;
    readonly values?: Readonly<Record<string, string>>;
  };
  /** The control destroys the entity, so it runs after every other control. */
  readonly last?: true;
}

interface ByDesign {
  readonly kind: 'byDesign';
  /** Why the route reaches another rider's entity, and which test holds its rule. */
  readonly reason: string;
  readonly values?: (fx: Fixtures) => Readonly<Record<string, string>>;
  readonly body?: unknown;
}

const hidden = (entry: Omit<Hidden, 'kind'> = {}): Hidden => ({ kind: 'hidden', ...entry });

const SWEEP: Readonly<Record<string, Hidden | ByDesign>> = {
  // Sync and the history (#37, #776, #835): every one A's ride or A's item.
  getActivity: hidden(),
  getActivityStreams: hidden(),
  getOriginalFile: hidden(),
  getSignedRecord: hidden(),
  // Withdrawing the consent clears the race route, so its control runs late.
  setRaceConsent: hidden({ body: { mayBeRaced: false }, last: true }),
  setRaceRoute: hidden({ body: { routeSha256: 'b'.repeat(64) } }),
  setActivityVisibility: hidden({ body: { visibility: 'private' }, last: true }),
  getSyncItem: hidden({ absent: ['key'] }),
  // B's write lands in B's own namespace: it must leave A's item as it was.
  putSyncItem: hidden({ absent: ['key'], body: { body: 'written by rider B' } }),
  deleteSyncItem: hidden({ absent: ['key'], last: true }),
  // A's ride, on a segment B may see.
  shareSegmentEfforts: hidden({
    absent: ['content'],
    body: {
      efforts: [{ startedAt: RIDE_STARTED_AT + 60, elapsedSeconds: 200, visibility: 'public' }],
    },
  }),
  // Analysis (#1095): A's job.
  getAnalysisJob: hidden(),
  getAnalysisJobSent: hidden(),
  streamAnalysisJob: hidden(),
  cancelAnalysisJob: hidden({ body: {}, last: true }),
  acknowledgeAnalysisJob: hidden({ body: {}, last: true }),
  // Identity: A's second device, A's block's handle, the statement about A.
  revokeDevice: hidden({ body: {}, last: true }),
  unblockByHandle: hidden({ last: true }),
  appealStatement: hidden({ body: { grounds: 'It is a family name, not a slur.' } }),
  // Rooms (#784, #785, #788, #789): A's private room, A's race.
  createRoomTicket: hidden({ body: { declaredMassKilograms: 72 } }),
  getRoomRoute: hidden(),
  startRoom: hidden(),
  reportInRoom: hidden({ body: { riderId: 1, reason: 'cheating' } }),
  removeFromMyRoom: hidden({ body: { riderId: 1, reason: 'Abusive in the lobby' } }),
  getRoomResults: hidden({ values: (fx) => ({ roomId: fx.race }) }),
  blockFromRaceResult: hidden({ values: (fx) => ({ roomId: fx.race }), body: { row: 1 } }),
  // A private room is joined by its code, never by its id from the listing;
  // the control is B joining A's PUBLIC room, which the listing offers.
  joinPublicRoom: hidden({
    control: (fx) => ({ as: fx.b, values: { roomId: fx.publicRoom } }),
  }),
  // Segments (#68, #69): withdrawing is the publisher's alone.
  withdrawSegment: hidden({ last: true }),

  getAthlete: {
    kind: 'byDesign',
    reason:
      'a rider’s public profile; the choke point answers `not_found` where either blocks the other (moderation/choke-point.test.ts)',
  },
  blockAthlete: {
    kind: 'byDesign',
    reason:
      'blocking names another athlete by design, and answers alike whether or not they exist (moderation/choke-point.test.ts)',
    values: (fx) => ({ athleteId: fx.c.athleteId }),
  },
  unblockAthlete: {
    kind: 'byDesign',
    reason:
      'unblocking names another athlete by design, and answers alike whether or not they exist (moderation/choke-point.test.ts)',
    values: (fx) => ({ athleteId: fx.c.athleteId }),
  },
  getRiderGhost: {
    kind: 'byDesign',
    reason:
      'the riders who consented to be raced on a route, each asked of the choke point inside the read (sync/race-ghost.test.ts)',
  },
  getSegment: {
    kind: 'byDesign',
    reason:
      'a segment is published to every rider on the instance; one whose publisher the caller may not see is `not_found` (segments/leaderboard.test.ts)',
  },
  getSegmentLeaderboard: {
    kind: 'byDesign',
    reason:
      'a board ranks every rider’s shared efforts; each row is held to the choke point’s rule (segments/leaderboard.test.ts)',
  },
  flagSegmentEffort: {
    kind: 'byDesign',
    reason:
      'flagging names another rider’s effort on purpose, for a rider with an effort of their own on the segment (segments/integrity.test.ts)',
    body: { reason: 'vehicle' },
  },
  flagSegmentHazard: {
    kind: 'byDesign',
    reason:
      'a hazard flag is about a segment another rider published, by a rider with an effort of their own on it (segments/integrity.test.ts)',
    body: { reason: 'traffic' },
  },
};

const pathOf = (route: Route, values: Readonly<Record<string, string>>): string =>
  route.path.replace(/\{([A-Za-z]+)\}/g, (_, name: string) => {
    const value = values[name];
    if (value === undefined) throw new Error(`${route.operationId}: no value for {${name}}`);
    return value;
  });

const routeOf = (operationId: string): Route => {
  const route = ROUTES.find((each) => each.operationId === operationId);
  if (route === undefined) throw new Error(`no route ${operationId}`);
  return route;
};

describe('the sweep covers every route with a path parameter (#4448)', () => {
  it('has an entry for every route with a path parameter that is not the moderators’ or the owner’s', () => {
    expect(Object.keys(SWEEP).sort()).toEqual(
      PATH_ROUTES.filter((route) => !isStaff(route))
        .map((route) => route.operationId)
        .sort(),
    );
    expect(STAFF_ROUTES.length).toBeGreaterThan(0);
  });

  it('says why, for every route that reaches another rider’s entity by design', () => {
    for (const [operationId, entry] of Object.entries(SWEEP)) {
      if (entry.kind === 'byDesign') expect(entry.reason.length, operationId).toBeGreaterThan(40);
    }
  });
});

describe('rider B, calling every route with a path parameter with rider A’s ids (#4448)', () => {
  let world: ModerationWorld;
  let fx: Fixtures;
  let room = '';
  let a = '';

  /** A call through the real listener, sealed as every one of these routes is: the INNER status and body. */
  const send = async (
    as: Rider,
    method: string,
    path: string,
    body?: unknown,
  ): Promise<{ readonly status: number; readonly text: string }> => {
    const response = await world.request(method, path, {
      token: as.token,
      ...(body === undefined ? {} : { body }),
    });
    return { status: response.status, text: await response.text() };
  };

  /** Everything of A's that A reads back through the routes A's app uses. */
  const snapshotOfA = async (): Promise<readonly unknown[]> =>
    Promise.all(
      [
        '/v1/sync/manifest',
        `/v1/activities/${fx.content}`,
        `/v1/sync/items/note/${fx.itemKey}`,
        `/v1/analysis/jobs/${fx.jobId}`,
        '/v1/statements',
        '/v1/blocks/handles',
        '/v1/auth/devices',
        `/v1/segments/${fx.segmentId}`,
        '/v1/segment-efforts',
        `/v1/rooms/${fx.room}/route`,
        `/v1/rooms/${fx.race}/results`,
      ].map((path) => send(fx.a, 'GET', path)),
    );

  const ok = async (as: Rider, method: string, path: string, body?: unknown): Promise<string> => {
    const answer = await send(as, method, path, body);
    if (answer.status >= 300) throw new Error(`${method} ${path}: ${answer.text}`);
    return answer.text;
  };

  beforeAll(async () => {
    world = await startModerationWorld({
      // Room for a real activity file.
      bodyLimitBytes: 256 * 1024,
      operateRooms: fakeRoomRouter(),
      ...PUBLIC_ROOMS_ON,
      analysis: {
        engine: INSTANT_ENGINE,
        available: () => true,
      },
      probes: {
        ready: () =>
          assessReadiness({
            database: () => Promise.resolve(true),
            migrations: () => Promise.resolve('at-head' as const),
            rooms: () => true,
          }),
        // A race starts for its creator alone, in their own room — so a
        // route that passed the room's or anybody else's athlete id would
        // start it for B.
        startRoom: (roomId, athleteId) =>
          Promise.resolve(roomId === room && athleteId === a ? 'started' : 'not_found'),
        // Seat 1 of A's room holds C.
        seatOf: (roomId, riderId) =>
          Promise.resolve(
            roomId === room && riderId === 1 ? { athleteId: fx.c.athleteId, tick: 1 } : undefined,
          ),
        removeFromRoom: () => Promise.resolve(true),
      },
    });
    const riderA = await world.rider('Rider A');
    a = riderA.athleteId;
    // B confirms 18 or over, so a public room is theirs to join (#788).
    world.clock.ms += 60_000;
    const bDevice = await testDevice();
    const bSession = await world.signIn(bDevice, { displayName: 'Rider B', confirmsAdult: true });
    const riderB: Rider = {
      device: bDevice,
      athleteId: bSession.body.athleteId as string,
      token: bSession.body.sessionToken as string,
    };
    const riderC = await world.rider('Rider C');
    const appellant = await world.rider('Appellant');

    // A's ride: public, offered as a ghost on a race route.
    const synced = JSON.parse(
      await ok(
        riderA,
        'POST',
        '/v1/sync/records',
        await uploadBody(riderA.device, corpusFile('nominal-ride.gpx')),
      ),
    ) as { contentSha256: string };
    const content = synced.contentSha256;
    const raceRoute = 'a'.repeat(64);
    await ok(riderA, 'POST', `/v1/sync/records/${content}/visibility`, { visibility: 'public' });
    await ok(riderA, 'POST', `/v1/sync/records/${content}/race-consent`, { mayBeRaced: true });
    await ok(riderA, 'POST', `/v1/sync/records/${content}/race-route`, { routeSha256: raceRoute });

    // B's own ride: a different file, so its hash is not A's.
    const bSynced = JSON.parse(
      await ok(
        riderB,
        'POST',
        '/v1/sync/records',
        await uploadBody(riderB.device, longGpx(600), 'ride-b'),
      ),
    ) as { contentSha256: string };
    await ok(riderB, 'POST', `/v1/sync/records/${bSynced.contentSha256}/visibility`, {
      visibility: 'public',
    });

    // A's sync item.
    const itemKey = 'note-of-rider-a';
    await ok(riderA, 'POST', `/v1/sync/items/note/${itemKey}`, { body: 'A’s own note' });

    // A's analysis job, run to its end.
    const job = JSON.parse(await ok(riderA, 'POST', '/v1/analysis/jobs', jobBody())) as {
      jobId: string;
    };
    await world.analysis?.idle();

    // A's segment, with A's effort and B's on it.
    const published = JSON.parse(
      await ok(riderA, 'POST', '/v1/segments', { segment: definitionFixture('Swept segment') }),
    ) as { segmentId: string };
    const segmentId = published.segmentId;
    const effort = {
      efforts: [{ startedAt: RIDE_STARTED_AT + 60, elapsedSeconds: 300, visibility: 'public' }],
    };
    await ok(riderA, 'POST', `/v1/segments/${segmentId}/efforts/${content}`, effort);
    await ok(riderB, 'POST', `/v1/segments/${segmentId}/efforts/${bSynced.contentSha256}`, {
      efforts: [{ startedAt: RIDE_STARTED_AT + 60, elapsedSeconds: 320, visibility: 'public' }],
    });
    const board = JSON.parse(await ok(riderA, 'GET', `/v1/segments/${segmentId}/leaderboard`)) as {
      rows: { effortId: string; yours: boolean }[];
    };
    const effortId = board.rows.find((row) => row.yours)?.effortId;
    if (effortId === undefined) throw new Error('A’s effort is not on the board');

    // A's rooms: an open private one, a finished race with A's result, a public one.
    room = (await madeRoom(world, riderA.token)).roomId;
    const race = (await madeRoom(world, riderA.token)).roomId;
    await world.freshRead((store) =>
      store.putResult({
        roomId: race,
        athleteId: a,
        finishMs: 61_000,
        flags: 0,
        place: 1,
        wattsPerKilogram: 4,
        flaggedDurationsSeconds: [],
      }),
    );
    await world.freshRead((store) => store.markRaceFinished(race, 1_790_000_100));
    await ok(riderA, 'POST', '/v1/auth/adult', { confirmed: true });
    const publicRoom = (await madePublicRoom(world, riderA.token)).roomId;

    // A blocks C, and A's block's handle.
    await ok(riderA, 'POST', `/v1/blocks/${riderC.athleteId}`);
    const handles = JSON.parse(await ok(riderA, 'GET', '/v1/blocks/handles')) as {
      blocks: { handle: string }[];
    };
    const handle = handles.blocks[0]?.handle;
    if (handle === undefined) throw new Error('A has no block handle');

    // A's second device.
    const code = JSON.parse(await ok(riderA, 'POST', '/v1/auth/link-codes')) as {
      linkCode: string;
    };
    const second = await testDevice();
    const linked = await world.call('POST', '/v1/auth/link', {
      body: {
        ...(await second.statement(await world.nonceFor(second), {
          purpose: LINK_PURPOSE,
        })),
        linkCode: code.linkCode,
      },
    });
    if (linked.status !== 200) throw new Error(`link: ${JSON.stringify(linked.body)}`);

    // The statement about A, and another rider's appeal of one about them.
    const restrict = async (target: Rider): Promise<string> => {
      const hiddenName = await world.as(
        world.owner,
        'POST',
        `/v1/moderation/athletes/${target.athleteId}/hide-display-name`,
        { reason: 'Slur in the name', statement: TEST_STATEMENT },
      );
      if (hiddenName.status !== 200) throw new Error(JSON.stringify(hiddenName.body));
      return String((hiddenName.body as { logId: number }).logId);
    };
    const statementId = await restrict(riderA);
    const appealed = await world.as(
      appellant,
      'POST',
      `/v1/statements/${await restrict(appellant)}/appeal`,
      { grounds: 'A family name.' },
    );
    const appealId = String((appealed.body as { appealId: number }).appealId);

    // A report by A, and a notice, for the moderators' routes.
    await world.as(riderA, 'POST', '/v1/reports', {
      athleteId: riderC.athleteId,
      reason: 'Abusive display name',
    });
    const reports = (await world.as(world.owner, 'GET', '/v1/moderation/reports')).body as {
      reports: { reportId: number }[];
    };
    await fetch(`${world.url}/report`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        kind: 'illegal_content',
        explanation: 'A threat in a room’s route.',
        location: 'The Sunday group ride',
      }).toString(),
    });
    const notices = (await world.as(world.owner, 'GET', '/v1/moderation/notices')).body as {
      notices: { noticeId: number }[];
    };

    fx = {
      a: riderA,
      b: riderB,
      c: riderC,
      content,
      itemKey,
      jobId: job.jobId,
      segmentId,
      effortId,
      room,
      race,
      publicRoom,
      handle,
      secondKey: second.publicKey,
      strangerKey: (await testDevice()).publicKey,
      statementId,
      appealId,
      reportId: String(reports.reports[0]?.reportId),
      noticeId: String(notices.notices[0]?.noticeId),
      raceRoute,
    };
  });
  afterAll(() => world.close());

  const hiddenEntries = Object.entries(SWEEP).flatMap(([operationId, entry]) =>
    entry.kind === 'hidden' ? [[operationId, entry] as const] : [],
  );

  /** A's values for `route`, and the same with the entry's parameters made absent. */
  const callsOf = (route: Route, entry: Hidden) => {
    const values = { ...valuesOf(fx), ...entry.values?.(fx) };
    const changed = entry.absent ?? paramsOf(route).filter((name) => name !== 'kind');
    const absent = Object.fromEntries(
      Object.entries(values).map(([name, value]) => [
        name,
        changed.includes(name) ? absentLike(name, value, fx) : value,
      ]),
    );
    return { real: pathOf(route, values), absent: pathOf(route, absent) };
  };

  describe('about A’s own entities, B is answered as about one nobody holds, and A’s data is untouched', () => {
    it.each(hiddenEntries)('%s', async (operationId, entry) => {
      const route = routeOf(operationId);
      const { real, absent } = callsOf(route, entry);
      expect(absent).not.toBe(real);
      const before = await snapshotOfA();
      const asB = await send(fx.b, route.method, real, entry.body);
      const nobody = await send(fx.b, route.method, absent, entry.body);
      expect(asB).toEqual(nobody);
      expect(await snapshotOfA()).toEqual(before);
    });

    it.each(STAFF_ROUTES.map((route) => [route.operationId, route] as const))(
      '%s (moderators’ or owner’s): B is answered as though there were no such route',
      async (_operationId, route) => {
        const before = await snapshotOfA();
        const answer = await send(
          fx.b,
          route.method,
          pathOf(route, valuesOf(fx)),
          route.method === 'GET' ? undefined : { reason: 'Because' },
        );
        expect(answer).toEqual(await send(fx.b, 'GET', '/v1/no-such-route'));
        expect(answer.status).toBe(404);
        expect(await snapshotOfA()).toEqual(before);
      },
    );
  });

  describe('by design, B reaches another rider’s entity — the reason stays true', () => {
    it.each(
      Object.entries(SWEEP).flatMap(([operationId, entry]) =>
        entry.kind === 'byDesign' ? [[operationId, entry] as const] : [],
      ),
    )('%s', async (operationId, entry) => {
      const route = routeOf(operationId);
      const answer = await send(
        fx.b,
        route.method,
        pathOf(route, { ...valuesOf(fx), ...entry.values?.(fx) }),
        entry.body,
      );
      expect(answer.status, answer.text).toBeLessThan(300);
    });
  });

  describe('the control: the probe reaches A’s entity when its rightful caller makes it', () => {
    const ordered = [
      ...hiddenEntries.filter(([, entry]) => entry.last !== true),
      ...hiddenEntries.filter(([, entry]) => entry.last === true),
    ];
    it.each(ordered)('%s', async (operationId, entry) => {
      const route = routeOf(operationId);
      const control = entry.control?.(fx);
      const as = control?.as ?? fx.a;
      const { real, absent } = callsOf(route, {
        ...entry,
        ...(control?.values === undefined ? {} : { values: () => control.values ?? {} }),
      });
      const nobody = await send(as, route.method, absent, entry.body);
      const before = await snapshotOfA();
      const answer = await send(as, route.method, real, entry.body);
      const after = await snapshotOfA();
      expect(
        answer.status !== nobody.status ||
          answer.text !== nobody.text ||
          JSON.stringify(after) !== JSON.stringify(before),
        `${operationId}: ${String(answer.status)} ${answer.text.slice(0, 200)}`,
      ).toBe(true);
    });
  });
});

/** An engine that writes every ride up at once: the routes are swept here, not the agent. */
const INSTANT_ENGINE: AnalysisEngine = {
  run: (_job, _signal, emit) => {
    emit({ type: 'progress', step: 1 });
    return Promise.resolve({ kind: 'written', writeUp: 'A steady ride.' as ScreenedWriteUp });
  },
};
