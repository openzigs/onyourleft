// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import {
  northProfile,
  roomRoute,
  ROOMS_ORIGIN,
  ScriptedInstance,
  signedInStorage,
  zoneNorth,
} from '../rooms/rooms-testing';
import { NO_CARD_DEVICE } from '../instance/testing';
import { routeDigest } from '../rooms/share';
import { createRoomsPort } from './rooms-port';

function port(
  instance: ScriptedInstance,
  zones = [zoneNorth(50_000)],
  storage = signedInStorage(),
) {
  return createRoomsPort({
    ...NO_CARD_DEVICE,
    storage,
    zones: () => Promise.resolve(zones),
    builtInCourse: () => Promise.resolve(undefined),
    send: instance.send,
  });
}

const ROUTE = { id: 'route-1', profile: northProfile(3_000) };

describe('making a room — #784', () => {
  it('sends the route as GPX with no name, the course, the kind and the position, with the session', async () => {
    const instance = new ScriptedInstance();
    const answer = await port(instance).create({
      kind: 'race',
      ridingPosition: 'drops',
      drafting: false,
      route: ROUTE,
    });
    expect(answer.kind).toBe('created');
    expect(instance.seen).toHaveLength(1);
    const [request] = instance.seen;
    expect(request?.method).toBe('POST');
    expect(request?.path).toBe('/v1/rooms');
    expect(request?.authorization).toBe('Bearer session-token');
    const body = request?.body as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(
      ['drafting', 'grades', 'gpx', 'kind', 'lengthMetres', 'loop', 'ridingPosition'].sort(),
    );
    expect(body.kind).toBe('race');
    // #787: the maker's drafting, sent as chosen and kept with the room entered.
    expect(body.drafting).toBe(false);
    expect(body.ridingPosition).toBe('drops');
    expect(body.gpx).toMatch(/^<\?xml/);
    expect(body.gpx).not.toMatch(/<name>/);
    if (answer.kind === 'created') {
      expect(answer.room).toMatchObject({
        roomId: 'room-abc',
        kind: 'race',
        drafting: false,
        code: 'ABCDE-FGHJK-MNPQR',
      });
      // The digest of the bytes THIS device sent — what the room's routeRef must name.
      expect(answer.room.routeSha256).toBe(await routeDigest(body.gpx as string));
    }
  });

  it('refuses a route that starts in a privacy zone BEFORE any request is made — none carries geometry', async () => {
    const instance = new ScriptedInstance();
    const answer = await port(instance, [zoneNorth(0)]).create({
      kind: 'group',
      ridingPosition: 'hoods',
      drafting: true,
      route: ROUTE,
    });
    expect(answer).toEqual({ kind: 'refused', reason: 'start-in-a-zone' });
    expect(instance.seen).toEqual([]);
  });

  it('refuses a route that starts between a zone’s radius and its widest edge, before any request', async () => {
    // 330 m from the centre of a 300 m zone, whose edge is drawn at up to 337.5 m.
    const instance = new ScriptedInstance();
    const answer = await port(instance, [zoneNorth(-330)]).create({
      kind: 'group',
      ridingPosition: 'hoods',
      drafting: true,
      route: ROUTE,
    });
    expect(answer).toEqual({ kind: 'refused', reason: 'start-in-a-zone' });
    expect(instance.seen).toEqual([]);
    // Past that edge the same route is sent.
    const clear = new ScriptedInstance();
    const made = await port(clear, [zoneNorth(-345)]).create({
      kind: 'group',
      ridingPosition: 'hoods',
      drafting: true,
      route: ROUTE,
    });
    expect(made.kind).toBe('created');
    expect(clear.seen).toHaveLength(1);
  });

  it('refuses a route through a zone, and one ending in one, before any request', async () => {
    for (const [centre, reason] of [
      [1_500, 'through-a-zone'],
      [3_000, 'end-in-a-zone'],
    ] as const) {
      const instance = new ScriptedInstance();
      const answer = await port(instance, [zoneNorth(centre)]).create({
        kind: 'group',
        ridingPosition: 'hoods',
        drafting: true,
        route: ROUTE,
      });
      expect(answer).toEqual({ kind: 'refused', reason });
      expect(instance.seen).toEqual([]);
    }
  });

  it('takes an instance that is full as a refusal in words, after one request — #3749', async () => {
    const instance = new ScriptedInstance();
    instance.created = {
      status: 503,
      body: {
        error: {
          code: 'instance_full',
          message: 'This instance is full. Try again in a few minutes.',
        },
      },
    };
    const answer = await port(instance).create({
      kind: 'group',
      ridingPosition: 'hoods',
      drafting: true,
      route: ROUTE,
    });
    // A refusal, not "unreachable": nothing is asked again until the rider asks.
    expect(answer).toEqual({ kind: 'refused', reason: 'instance-full' });
    expect(instance.seen).toHaveLength(1);
  });

  it('takes the operator’s rooms a day as its own refusal, not a 4xx in general — #4318', async () => {
    const instance = new ScriptedInstance();
    instance.created = {
      status: 409,
      body: { error: { code: 'room_limit_reached', message: 'No room was made.' } },
    };
    const answer = await port(instance).create({
      kind: 'group',
      ridingPosition: 'hoods',
      drafting: true,
      route: ROUTE,
    });
    expect(answer).toEqual({ kind: 'refused', reason: 'room-limit' });
    expect(instance.seen).toHaveLength(1);
  });

  it('sends nothing for a device signed in nowhere', async () => {
    const instance = new ScriptedInstance();
    const empty = createRoomsPort({
      ...NO_CARD_DEVICE,
      storage: { ...signedInStorage(), getItem: () => null },
      zones: () => Promise.resolve([]),
      builtInCourse: () => Promise.resolve(undefined),
      send: instance.send,
    });
    expect(
      await empty.create({ kind: 'group', ridingPosition: 'hoods', drafting: true, route: ROUTE }),
    ).toEqual({
      kind: 'refused',
      reason: 'not-signed-in',
    });
    expect(await empty.join('ABCDE-FGHJK-MNPQR')).toEqual({
      kind: 'refused',
      reason: 'not-signed-in',
    });
    expect(instance.seen).toEqual([]);
  });
});

describe('a room route an instance holding keys refuses in plaintext — #1210', () => {
  it('reads `sealed_required` as cannot-seal, not as the instance refusing', async () => {
    const instance = new ScriptedInstance();
    instance.created = {
      status: 403,
      body: { error: { code: 'sealed_required', message: 'Sealed.' } },
    };
    expect(
      await port(instance).create({
        kind: 'group',
        ridingPosition: 'hoods',
        drafting: true,
        route: ROUTE,
      }),
    ).toEqual({ kind: 'refused', reason: 'cannot-seal' });
    // A 403 that is not `sealed_required` (nor #788's `not_eligible`) is still the instance refusing.
    instance.created = { status: 403, body: { error: { code: 'forbidden' } } };
    expect(
      await port(instance).create({
        kind: 'group',
        ridingPosition: 'hoods',
        drafting: true,
        route: ROUTE,
      }),
    ).toEqual({ kind: 'refused', reason: 'instance-refused' });
  });
});

describe('joining a room by its code — #784', () => {
  it('sends the code in a POST body, never in a path, and rides the route only once it is the room’s', async () => {
    const instance = new ScriptedInstance();
    const { gpx, sha256 } = await roomRoute();
    instance.offer('room-xyz', 'group', gpx, sha256);
    const answer = await port(instance).join('abcde-fghjk-mnpqr');
    expect(answer.kind).toBe('joined');
    expect(instance.seen.map((each) => `${each.method} ${each.path}`)).toEqual([
      'POST /v1/rooms/join',
      'GET /v1/rooms/room-xyz/route',
    ]);
    expect(instance.seen[0]?.body).toEqual({ code: 'abcde-fghjk-mnpqr' });
    for (const each of instance.seen) expect(each.path.toLowerCase()).not.toContain('abcde');
    if (answer.kind === 'joined') {
      expect(answer.room.code).toBeUndefined();
      expect(answer.room.profile.totalDistance).toBeGreaterThan(1_900);
      // The digest the fetched route was checked against, for the welcome's routeRef.
      expect(answer.room.routeSha256).toBe(sha256);
    }
  });

  it('refuses a route whose bytes are not the room’s routeRef — fetched by hash and checked against it', async () => {
    const instance = new ScriptedInstance();
    const { gpx, sha256 } = await roomRoute();
    instance.offer('room-xyz', 'group', gpx, sha256);
    instance.route = { status: 200, body: { sha256, gpx: gpx.replace('<ele>', '<ele>1') } };
    expect(await port(instance).join('ABCDE-FGHJK-MNPQR')).toEqual({
      kind: 'refused',
      reason: 'not-the-rooms-route',
    });
  });

  it('tells a wrong code and a code tried too often apart, in words', async () => {
    const instance = new ScriptedInstance();
    expect(await port(instance).join('00000-00000-00000')).toEqual({
      kind: 'refused',
      reason: 'no-such-room',
    });
    instance.joined = { status: 429, body: null };
    expect(await port(instance).join('00000-00000-00000')).toEqual({
      kind: 'refused',
      reason: 'rate-limited',
    });
  });
});

describe('a race — #785', () => {
  it('starts a race through the room’s own start, and reads its result', async () => {
    const instance = new ScriptedInstance();
    const rooms = port(instance);
    expect(await rooms.start('room-xyz')).toEqual({ kind: 'started' });
    instance.publish([
      {
        place: 1,
        displayName: 'Ann',
        you: false,
        finishMs: 60_000,
        wattsPerKilogram: 4.2,
        flags: [],
      },
    ]);
    const result = await rooms.results('room-xyz');
    expect(result.kind).toBe('result');
    expect(instance.seen.map((each) => `${each.method} ${each.path}`)).toEqual([
      'POST /v1/rooms/room-xyz/start',
      'GET /v1/rooms/room-xyz/results',
    ]);
  });

  it('refuses a result that is not in the published shape, rather than showing part of it', async () => {
    const instance = new ScriptedInstance();
    instance.results = { status: 200, body: { rows: [{ place: 1, watts: 300 }] } };
    expect(await port(instance).results('room-xyz')).toEqual({
      kind: 'refused',
      reason: 'instance-refused',
    });
  });
});

describe('blocking a rider from a race’s result — #1516', () => {
  it('posts the row, and nothing else, to the room’s own block route, with the session token', async () => {
    const instance = new ScriptedInstance();
    expect(await port(instance).blockRider('room-xyz', 2)).toEqual({ kind: 'blocked' });
    expect(instance.seen).toEqual([
      {
        method: 'POST',
        path: '/v1/rooms/room-xyz/blocks',
        // A row: never a name, never an athlete id.
        body: { row: 2 },
        authorization: expect.stringMatching(/^Bearer /) as unknown,
      },
    ]);
  });

  for (const [status, answer] of [
    [404, { kind: 'refused', reason: 'no-such-room' }],
    [400, { kind: 'refused', reason: 'instance-refused' }],
    [503, { kind: 'unreachable' }],
  ] as const) {
    it(`reads a ${String(status)} as ${JSON.stringify(answer)}`, async () => {
      const instance = new ScriptedInstance();
      instance.blocked = { status, body: { error: { code: 'x' } } };
      expect(await port(instance).blockRider('room-xyz', 1)).toEqual(answer);
    });
  }

  it('sends nothing for a device signed in nowhere, nor for a room id the router could not route', async () => {
    const instance = new ScriptedInstance();
    const empty = createRoomsPort({
      ...NO_CARD_DEVICE,
      storage: { ...signedInStorage(), getItem: () => null },
      zones: () => Promise.resolve([]),
      builtInCourse: () => Promise.resolve(undefined),
      send: instance.send,
    });
    expect(await empty.blockRider('room-xyz', 1)).toEqual({
      kind: 'refused',
      reason: 'not-signed-in',
    });
    expect(await port(instance).blockRider('../blocks', 1)).toEqual({ kind: 'unreachable' });
    expect(instance.seen).toEqual([]);
  });
});

describe('the notice page the references link to — #1381', () => {
  it('is the notice page on the instance this device is signed in to, and asking sends nothing', () => {
    const instance = new ScriptedInstance();
    expect(port(instance).noticePage()).toBe(`${ROOMS_ORIGIN}/report`);
    expect(instance.seen).toEqual([]);
  });

  it('is nothing on a device holding no instance session', () => {
    const empty = createRoomsPort({
      ...NO_CARD_DEVICE,
      storage: { ...signedInStorage(), getItem: () => null },
      zones: () => Promise.resolve([]),
      builtInCourse: () => Promise.resolve(undefined),
      send: new ScriptedInstance().send,
    });
    expect(empty.noticePage()).toBeUndefined();
  });
});

describe('public rooms — #788', () => {
  const LISTED = {
    roomId: 'room-pub',
    kind: 'group',
    ridingPosition: 'hoods',
    drafting: true,
    loop: false,
    startsAt: 1_790_001_800,
    lengthMetres: 3_000,
    climbMetres: 24,
  } as const;

  it('makes a listed room through the same privacy refusal, sending its start and no code coming back', async () => {
    const zoned = new ScriptedInstance();
    expect(
      await port(zoned, [zoneNorth(0)]).create({
        kind: 'group',
        ridingPosition: 'hoods',
        drafting: true,
        route: ROUTE,
        startsAt: LISTED.startsAt,
      }),
    ).toEqual({ kind: 'refused', reason: 'start-in-a-zone' });
    expect(zoned.seen).toEqual([]);

    const instance = new ScriptedInstance();
    instance.created = { status: 200, body: { roomId: 'room-pub', routeSha256: 'x' } };
    const answer = await port(instance).create({
      kind: 'group',
      ridingPosition: 'hoods',
      drafting: true,
      route: ROUTE,
      startsAt: LISTED.startsAt,
    });
    const body = instance.seen[0]?.body as Record<string, unknown>;
    expect(body.visibility).toBe('public');
    expect(body.startsAt).toBe(LISTED.startsAt);
    expect(answer.kind).toBe('created');
    if (answer.kind === 'created') {
      expect(answer.room.code).toBeUndefined();
      expect(answer.room.listed).toEqual({ startsAt: LISTED.startsAt });
      expect(answer.room.madeIt).toBe(true);
    }
  });

  it('sends no visibility for a room shared by its code', async () => {
    const instance = new ScriptedInstance();
    await port(instance).create({
      kind: 'group',
      ridingPosition: 'hoods',
      drafting: true,
      route: ROUTE,
    });
    const body = instance.seen[0]?.body as Record<string, unknown>;
    expect('visibility' in body).toBe(false);
    expect('startsAt' in body).toBe(false);
  });

  it('reads the listing in the instance’s order, with the session and nothing else', async () => {
    const instance = new ScriptedInstance();
    const second = { ...LISTED, roomId: 'room-two', startsAt: LISTED.startsAt + 600 };
    instance.listing = { status: 200, body: { rooms: [LISTED, second] } };
    const answer = await port(instance).listPublic();
    expect(answer).toEqual({ kind: 'listed', rooms: [LISTED, second] });
    expect(instance.seen.map((each) => `${each.method} ${each.path}`)).toEqual([
      'GET /v1/rooms/public',
    ]);
    expect(instance.seen[0]?.authorization).toBe('Bearer session-token');
  });

  it('says an instance with public rooms off offers none, and an account not eligible is not', async () => {
    const off = new ScriptedInstance();
    off.listing = { status: 404, body: { error: { code: 'not_found' } } };
    expect(await port(off).listPublic()).toEqual({ kind: 'refused', reason: 'no-public-rooms' });
    const minor = new ScriptedInstance();
    minor.listing = { status: 403, body: { error: { code: 'not_eligible' } } };
    expect(await port(minor).listPublic()).toEqual({ kind: 'refused', reason: 'not-eligible' });
    minor.joinedPublic = { status: 403, body: { error: { code: 'not_eligible' } } };
    expect(await port(minor).joinPublic(LISTED)).toEqual({
      kind: 'refused',
      reason: 'not-eligible',
    });
  });

  it('refuses a listing that is not one, whole', async () => {
    for (const rooms of [
      [{ ...LISTED, climbMetres: 'lots' }],
      [{ ...LISTED, roomId: '../escape' }],
      [{ ...LISTED, kind: 'league' }],
      'none',
    ]) {
      const instance = new ScriptedInstance();
      instance.listing = { status: 200, body: { rooms } };
      expect(await port(instance).listPublic()).toEqual({
        kind: 'refused',
        reason: 'instance-refused',
      });
    }
  });

  it('asks nothing of an instance it is not signed in to', async () => {
    const instance = new ScriptedInstance();
    const empty = port(instance, [], { ...signedInStorage(), getItem: () => null });
    expect(await empty.listPublic()).toEqual({ kind: 'refused', reason: 'not-signed-in' });
    expect(await empty.joinPublic(LISTED)).toEqual({ kind: 'refused', reason: 'not-signed-in' });
    expect(instance.seen).toEqual([]);
  });

  it('joins from the listing by the room’s id, then fetches and checks its route, as a code’s joiner does', async () => {
    const instance = new ScriptedInstance();
    const { gpx, sha256 } = await roomRoute();
    instance.list(LISTED, gpx, sha256);
    const answer = await port(instance).joinPublic(LISTED);
    expect(instance.seen.map((each) => `${each.method} ${each.path}`)).toEqual([
      'POST /v1/rooms/room-pub/join',
      'GET /v1/rooms/room-pub/route',
    ]);
    expect(instance.seen[0]?.body).toBeNull();
    expect(answer.kind).toBe('joined');
    if (answer.kind === 'joined') {
      expect(answer.room.code).toBeUndefined();
      expect(answer.room.listed).toEqual({ startsAt: LISTED.startsAt });
      expect(answer.room.madeIt).toBe(false);
      expect(answer.room.routeSha256).toBe(sha256);
    }

    // A route that is not the room's is not ridden.
    const other = new ScriptedInstance();
    const elsewhere = await roomRoute(1_000);
    other.list(LISTED, elsewhere.gpx, sha256);
    expect(await port(other).joinPublic(LISTED)).toEqual({
      kind: 'refused',
      reason: 'not-the-rooms-route',
    });
  });
});

describe('a private lap race — #1912', () => {
  it('makes one with its laps and items, and keeps them with the room entered', async () => {
    const instance = new ScriptedInstance();
    const answer = await port(instance).create({
      kind: 'race',
      ridingPosition: 'hoods',
      drafting: true,
      route: ROUTE,
      lapRace: { laps: 3, items: true },
    });
    const body = instance.seen[0]?.body as Record<string, unknown>;
    expect(body.lapRace).toEqual({ laps: 3, items: true });
    expect(body.kind).toBe('race');
    expect(body).not.toHaveProperty('visibility');
    expect(answer).toMatchObject({ kind: 'created', room: { lapRace: { laps: 3, items: true } } });
  });

  it('sends no lapRace for any other room', async () => {
    const instance = new ScriptedInstance();
    const answer = await port(instance).create({
      kind: 'race',
      ridingPosition: 'hoods',
      drafting: true,
      route: ROUTE,
    });
    expect(instance.seen[0]?.body).not.toHaveProperty('lapRace');
    expect(answer.kind === 'created' ? answer.room.lapRace : 'none').toBeUndefined();
  });

  it('tells a joiner the laps and items the instance said, and refuses an answer carrying more', async () => {
    const instance = new ScriptedInstance();
    const { gpx, sha256 } = await roomRoute();
    instance.offer('room-xyz', 'race', gpx, sha256);
    const joined = instance.joined.body as Record<string, unknown>;
    instance.joined = { status: 200, body: { ...joined, lapRace: { laps: 5, items: false } } };
    expect(await port(instance).join('abcde-fghjk-mnpqr')).toMatchObject({
      kind: 'joined',
      room: { lapRace: { laps: 5, items: false } },
    });
    for (const lapRace of [
      { laps: 5, items: false, seed: 7 },
      { laps: 0, items: true },
      { laps: 11, items: true },
      'yes',
    ]) {
      instance.joined = { status: 200, body: { ...joined, lapRace } };
      expect(await port(instance).join('abcde-fghjk-mnpqr'), JSON.stringify(lapRace)).toEqual({
        kind: 'refused',
        reason: 'instance-refused',
      });
    }
  });
});

describe('a room’s draft strength over the rooms routes — #4591', () => {
  const ROW = {
    place: 1,
    displayName: 'Ann',
    you: false,
    finishMs: 60_000,
    wattsPerKilogram: 4.2,
    flags: [],
  } as const;

  it('names a race’s strength in the create only when it is not full, and keeps it with the room entered', async () => {
    for (const [asked, sent] of [
      [50, 50],
      [0, 0],
      [100, undefined],
      [undefined, undefined],
    ] as const) {
      const instance = new ScriptedInstance();
      const answer = await port(instance).create({
        kind: 'race',
        ridingPosition: 'hoods',
        drafting: true,
        route: ROUTE,
        ...(asked === undefined ? {} : { draftStrengthPercent: asked }),
      });
      const body = instance.seen[0]?.body as Record<string, unknown>;
      // An instance before #4591 refuses a body naming the field, so full strength names none.
      expect('draftStrengthPercent' in body, String(asked)).toBe(sent !== undefined);
      expect(body.draftStrengthPercent, String(asked)).toBe(sent);
      expect(answer.kind === 'created' ? answer.room.draftStrengthPercent : 'not made').toBe(
        sent ?? 100,
      );
    }
  });

  // The review of #4601: the form offers the slider whatever the instance is.
  it('says an instance from before draft strengths is too old for a race below 100 %, not that it refused', async () => {
    const instance = new ScriptedInstance();
    const race = (draftStrengthPercent: number) =>
      port(instance).create({
        kind: 'race',
        ridingPosition: 'hoods',
        drafting: true,
        route: ROUTE,
        draftStrengthPercent,
      });
    const refusing = (fields: unknown, status = 400) => ({
      status,
      body: { error: { code: 'validation_failed', message: 'Invalid.', fields } },
    });
    // As an instance that reads no such field answers: it names the field.
    const unread = { field: 'draftStrengthPercent', problem: 'is not part of a room' };
    for (const fields of [[unread], [{ field: 'grades', problem: 'x' }, unread]]) {
      instance.created = refusing(fields);
      expect(await race(50)).toStrictEqual({
        kind: 'refused',
        reason: 'instance-without-draft-strength',
      });
    }
    // Any other field it names is an ordinary refusal, as is another status.
    instance.created = refusing([{ field: 'grades', problem: 'x' }]);
    expect(await race(50)).toStrictEqual({ kind: 'refused', reason: 'instance-refused' });
    instance.created = refusing([unread], 409);
    expect(await race(50)).toStrictEqual({ kind: 'refused', reason: 'instance-refused' });
    // And a body that named no strength was not refused for one.
    instance.created = refusing([unread]);
    expect(await race(100)).toStrictEqual({ kind: 'refused', reason: 'instance-refused' });
  });

  it('never names a strength for a group ride, where each rider has their own', async () => {
    const instance = new ScriptedInstance();
    const answer = await port(instance).create({
      kind: 'group',
      ridingPosition: 'hoods',
      drafting: true,
      draftStrengthPercent: 50,
      route: ROUTE,
    });
    expect(answer.kind).toBe('created');
    expect(instance.seen[0]?.body).not.toHaveProperty('draftStrengthPercent');
    expect(answer.kind === 'created' ? answer.room.draftStrengthPercent : 'not made').toBe(
      undefined,
    );
  });

  it('reads a joined room’s strength, and takes one that is not a whole percent from 0 to 100 as not said', async () => {
    const { gpx, sha256 } = await roomRoute();
    for (const [said, read] of [
      [35, 35],
      [0, 0],
      [100, 100],
      [undefined, undefined],
      [101, undefined],
      [-1, undefined],
      [12.5, undefined],
      ['50', undefined],
      [null, undefined],
    ] as const) {
      const instance = new ScriptedInstance();
      instance.offer('room-xyz', 'race', gpx, sha256);
      instance.joined = {
        status: 200,
        body: {
          ...(instance.joined.body as object),
          ...(said === undefined ? {} : { draftStrengthPercent: said }),
        },
      };
      const answer = await port(instance).join('ABCDE-FGHJK-MNPQR');
      expect(answer.kind, String(said)).toBe('joined');
      expect(answer.kind === 'joined' ? answer.room.draftStrengthPercent : 'not joined').toBe(read);
    }
  });

  it('reads how a race drafted off its result, and says nothing where the instance says nothing', async () => {
    const instance = new ScriptedInstance();
    instance.results = {
      status: 200,
      body: { rows: [ROW], drafting: true, draftStrengthPercent: 50 },
    };
    expect(await port(instance).results('room-xyz')).toEqual({
      kind: 'result',
      rows: [ROW],
      draft: { drafting: true, strengthPercent: 50 },
    });
    instance.results = {
      status: 200,
      body: { rows: [ROW], drafting: false, draftStrengthPercent: 100 },
    };
    expect(await port(instance).results('room-xyz')).toMatchObject({
      draft: { drafting: false, strengthPercent: 100 },
    });
    // A build before #4591, and a strength that does not read: the rows, and no draft.
    for (const extra of [{}, { drafting: true }, { drafting: true, draftStrengthPercent: 250 }]) {
      instance.results = { status: 200, body: { rows: [ROW], ...extra } };
      const answer = await port(instance).results('room-xyz');
      expect(answer).toEqual({ kind: 'result', rows: [ROW] });
    }
  });
});

describe('a room made on this device, and a room joined — #4716', () => {
  const LISTED = {
    roomId: 'room-pub',
    kind: 'group',
    ridingPosition: 'hoods',
    drafting: true,
    loop: false,
    startsAt: 1_790_001_800,
    lengthMetres: 3_000,
    climbMetres: 24,
  } as const;

  it('marks every room it made as made here: a group ride, a race and a listed room', async () => {
    for (const [kind, startsAt] of [
      ['group', undefined],
      ['race', undefined],
      ['group', LISTED.startsAt],
    ] as const) {
      const instance = new ScriptedInstance();
      if (startsAt !== undefined) {
        instance.created = { status: 200, body: { roomId: 'room-pub', routeSha256: 'x' } };
      }
      const answer = await port(instance).create({
        kind,
        ridingPosition: 'hoods',
        drafting: true,
        route: ROUTE,
        startsAt,
      });
      expect(answer.kind, kind).toBe('created');
      expect(answer.kind === 'created' ? answer.room.madeHere : 'not made', kind).toBe(true);
    }
  });

  it('marks no room it joined, its own maker’s included: by the code, and from the listing', async () => {
    const { gpx, sha256 } = await roomRoute();
    for (const creator of [false, true]) {
      const instance = new ScriptedInstance();
      instance.offer('room-xyz', 'group', gpx, sha256, true, creator);
      const answer = await port(instance).join('ABCDE-FGHJK-MNPQR');
      expect(answer.kind, String(creator)).toBe('joined');
      const room = answer.kind === 'joined' ? answer.room : undefined;
      expect(room?.madeIt, String(creator)).toBe(creator);
      expect(room?.madeHere, String(creator)).toBeUndefined();
      // The scripted answer names no strength, as an instance before #4591 does:
      // that absence is what the room panel reads, so it is kept as absence.
      expect(room?.draftStrengthPercent, String(creator)).toBeUndefined();

      const listing = new ScriptedInstance();
      listing.list(LISTED, gpx, sha256);
      listing.joinedPublic = {
        status: 200,
        body: { ...(listing.joinedPublic.body as object), creator },
      };
      const listed = await port(listing).joinPublic(LISTED);
      expect(listed.kind, String(creator)).toBe('joined');
      const fromTheListing = listed.kind === 'joined' ? listed.room : undefined;
      expect(fromTheListing?.madeIt, String(creator)).toBe(creator);
      expect(fromTheListing?.madeHere, String(creator)).toBeUndefined();
    }
  });
});
