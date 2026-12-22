// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A room on a built-in course (#4590, ADR 0115), through the real handler and
 * listener: made with the course's id and no route, read back by a second
 * rider as a real client reads it, and the id and its digest refused as
 * untrusted input. The instance holds no geometry of a built-in course, and
 * a room that names one is never answered another room's route.
 */

import { afterEach, describe, expect, it } from 'vitest';

import {
  startIdentityInstance,
  testDevice,
  type IdentityInstance,
} from '../auth/identity-testing.ts';
import type { BlobStore } from '../blob/blob-store.ts';
import type { SqlStore } from '../store/sql-store.ts';
import { madeRoom, riderIn, ROOM_GPX, roomBody } from './rooms-testing.ts';

let world: IdentityInstance | undefined;
afterEach(async () => {
  await world?.close();
  world = undefined;
});

async function open() {
  world = await startIdentityInstance();
  return world;
}

const rider = async (w: IdentityInstance) => riderIn(w, await testDevice());

/** The digest a creator's app computed for the road it rides: any 64 lower-case hex digits here. */
const DIGEST = '5c'.repeat(32);

/** A new room's body on a built-in course: its id and digest, and no route. */
function builtInBody(overrides: Readonly<Record<string, unknown>> = {}): Record<string, unknown> {
  const body = roomBody();
  delete body.gpx;
  return { ...body, course: 'circuit:fixture-loop', routeSha256: DIGEST, ...overrides };
}

const fieldOf = (answer: { readonly body: unknown }): string | undefined =>
  (answer.body as { error?: { fields?: { field: string }[] } }).error?.fields?.[0]?.field;

describe('making a room on a built-in course — #4590, ADR 0115 D-3', () => {
  it.each([
    ['a built-in circuit', 'circuit:fixture-loop'],
    ['a preset route', 'preset:fixture-road'],
    ['a preset’s trainer segment', 'preset:fixture-road/first-climb'],
  ])('stores the id of %s beside the room, and no route', async (_, course) => {
    const w = await open();
    const anna = await rider(w);
    const made = await w.call('POST', '/v1/rooms', {
      token: anna.token,
      body: builtInBody({ course }),
    });
    expect(made.status).toBe(200);
    const room = made.body as { roomId: string; code: string; routeSha256: string };
    expect(room.routeSha256).toBe(DIGEST);
    expect(room.code).toMatch(/^[0-9A-Z]{5}-[0-9A-Z]{5}-[0-9A-Z]{5}$/);
    await w.freshRead(async (store) => {
      expect((await store.getPrivateRoom(room.roomId))?.builtInCourse).toBe(course);
      expect((await store.getRoom(room.roomId))?.routeSha256).toBe(DIGEST);
      expect(await store.isRoomMember(room.roomId, anna.athleteId)).toBe(true);
    });
    // Nothing of the course is on the instance's disk: there was nothing to write.
    expect(w.roomRoutes.size).toBe(0);
  });

  it('leaves a room on the rider’s own route with no id', async () => {
    const w = await open();
    const anna = await rider(w);
    const room = await madeRoom(w, anna.token);
    await w.freshRead(async (store) => {
      expect((await store.getPrivateRoom(room.roomId))?.builtInCourse).toBeNull();
    });
  });
});

describe('a second rider reads the room’s course back — #4590', () => {
  it('answers a member the id and the digest, with no route, and a stranger nothing', async () => {
    const w = await open();
    const anna = await rider(w);
    const made = await w.call('POST', '/v1/rooms', {
      token: anna.token,
      body: builtInBody({ course: 'preset:fixture-road' }),
    });
    const room = made.body as { roomId: string; code: string };
    const bea = await rider(w);
    const stranger = await rider(w);
    const joined = await w.call('POST', '/v1/rooms/join', {
      token: bea.token,
      body: { code: room.code },
    });
    expect(joined.status).toBe(200);
    expect((joined.body as { routeSha256: string }).routeSha256).toBe(DIGEST);
    const got = await w.call('GET', `/v1/rooms/${room.roomId}/route`, { token: bea.token });
    expect(got.status).toBe(200);
    expect(got.body).toEqual({ sha256: DIGEST, course: 'preset:fixture-road' });
    expect(
      (await w.call('GET', `/v1/rooms/${room.roomId}/route`, { token: stranger.token })).status,
    ).toBe(404);
    // And the room is entered like any other: a ticket for the member.
    expect(
      (
        await w.call('POST', `/v1/rooms/${room.roomId}/ticket`, {
          token: bea.token,
          body: { declaredMassKilograms: 70 },
        })
      ).status,
    ).toBe(200);
  });
});

describe('the id and its digest are untrusted input — #4590', () => {
  it.each([
    ['another namespace', 'room:fixture-loop'],
    ['no namespace', 'fixture-loop'],
    ['a path', 'preset:../../etc/passwd'],
    ['upper case', 'circuit:Fixture'],
    ['a line break', 'circuit:fixture\nloop'],
    ['an id too long', `circuit:a${'b'.repeat(40)}`],
    ['an empty string', ''],
    ['a number', 7],
    ['a list', ['circuit:fixture-loop']],
    ['null', null],
  ])('refuses %s as a course, naming the field, and makes nothing', async (_, course) => {
    const w = await open();
    const anna = await rider(w);
    const answer = await w.call('POST', '/v1/rooms', {
      token: anna.token,
      body: builtInBody({ course }),
    });
    expect(answer.status).toBe(400);
    expect(fieldOf(answer)).toBe('course');
    await w.freshRead(async (store) => {
      expect(await store.countOpenPrivateRoomsMadeBy(anna.athleteId)).toBe(0);
    });
  });

  it.each([
    ['none', undefined],
    ['upper-case hex', 'AB'.repeat(32)],
    ['too short', 'ab'.repeat(31)],
    ['too long', 'ab'.repeat(33)],
    ['not hex', 'zz'.repeat(32)],
    ['a path', `../${'a'.repeat(61)}`],
    ['a number', 7],
  ])('refuses a digest that is %s, naming the field', async (_, routeSha256) => {
    const w = await open();
    const anna = await rider(w);
    const answer = await w.call('POST', '/v1/rooms', {
      token: anna.token,
      body: builtInBody({ routeSha256 }),
    });
    expect(answer.status).toBe(400);
    expect(fieldOf(answer)).toBe('routeSha256');
  });

  it('refuses a room that carries a route AND names a course, and stores neither', async () => {
    const w = await open();
    const anna = await rider(w);
    const answer = await w.call('POST', '/v1/rooms', {
      token: anna.token,
      body: builtInBody({ gpx: ROOM_GPX }),
    });
    expect(answer.status).toBe(400);
    expect(fieldOf(answer)).toBe('gpx');
    expect(w.roomRoutes.size).toBe(0);
    await w.freshRead(async (store) => {
      expect(await store.countOpenPrivateRoomsMadeBy(anna.athleteId)).toBe(0);
    });
  });

  it('refuses a digest sent with a route: a route’s digest is the instance’s own arithmetic', async () => {
    const w = await open();
    const anna = await rider(w);
    const answer = await w.call('POST', '/v1/rooms', {
      token: anna.token,
      body: roomBody({ routeSha256: DIGEST }),
    });
    expect(answer.status).toBe(400);
    expect(fieldOf(answer)).toBe('routeSha256');
    expect(w.roomRoutes.size).toBe(0);
  });
});

describe('a room that names a course is never answered another room’s route — #4590', () => {
  it('hands no byte of a route whose digest its creator sent as their own', async () => {
    const w = await open();
    const anna = await rider(w);
    const hers = await madeRoom(w, anna.token);
    // A rider who learnt the digest of Anna's route names it for a room of their own.
    const mallory = await rider(w);
    const made = await w.call('POST', '/v1/rooms', {
      token: mallory.token,
      body: builtInBody({ routeSha256: hers.routeSha256 }),
    });
    expect(made.status).toBe(200);
    const theirs = made.body as { roomId: string };
    const got = await w.call('GET', `/v1/rooms/${theirs.roomId}/route`, { token: mallory.token });
    expect(got.status).toBe(200);
    expect(got.body).toEqual({ sha256: hers.routeSha256, course: 'circuit:fixture-loop' });
    expect(JSON.stringify(got.body)).not.toContain('trkpt');
    // Anna's members still read her route.
    expect(
      (await w.call('GET', `/v1/rooms/${hers.roomId}/route`, { token: anna.token })).body,
    ).toEqual({ sha256: hers.routeSha256, gpx: ROOM_GPX });
  });

  it('does not keep that route on the instance once its own room is over', async () => {
    const w = await open();
    const anna = await rider(w);
    const hers = await madeRoom(w, anna.token);
    const mallory = await rider(w);
    const made = await w.call('POST', '/v1/rooms', {
      token: mallory.token,
      body: builtInBody({ routeSha256: hers.routeSha256 }),
    });
    const theirs = made.body as { roomId: string };
    // Anna's room is over while the room naming her digest is still open:
    // her route goes at once, as the panel told her it would.
    await w.rooms.roomLetGo(hers.roomId, 'finished');
    expect(w.roomRoutes.has(hers.routeSha256)).toBe(false);
    expect(
      (await w.call('GET', `/v1/rooms/${theirs.roomId}/route`, { token: mallory.token })).body,
    ).toEqual({ sha256: hers.routeSha256, course: 'circuit:fixture-loop' });
  });

  it('does not let go of a route an open room still rides when the room naming its digest is over', async () => {
    const w = await open();
    const anna = await rider(w);
    const hers = await madeRoom(w, anna.token);
    const mallory = await rider(w);
    const made = await w.call('POST', '/v1/rooms', {
      token: mallory.token,
      body: builtInBody({ routeSha256: hers.routeSha256 }),
    });
    await w.rooms.roomLetGo((made.body as { roomId: string }).roomId, 'finished');
    expect(w.roomRoutes.has(hers.routeSha256)).toBe(true);
  });
});

describe('a room on a built-in course is over like any other — #4590', () => {
  it('closes with no file to delete, and answers nobody after', async () => {
    const w = await open();
    const anna = await rider(w);
    const made = await w.call('POST', '/v1/rooms', {
      token: anna.token,
      body: builtInBody({ kind: 'group' }),
    });
    const room = made.body as { roomId: string; code: string };
    await w.rooms.roomLetGo(room.roomId, 'closed');
    expect(
      (await w.call('GET', `/v1/rooms/${room.roomId}/route`, { token: anna.token })).status,
    ).toBe(404);
    const bea = await rider(w);
    expect(
      (await w.call('POST', '/v1/rooms/join', { token: bea.token, body: { code: room.code } }))
        .status,
    ).toBe(404);
    await w.freshRead(async (store) => {
      expect((await store.getPrivateRoom(room.roomId))?.closedAt).not.toBeNull();
    });
  });
});

describe('a room that names a course never reaches the route store — #4590', () => {
  /** A world whose room-route store records every digest it is asked to delete. */
  async function watched(config?: { riderLimits: { roomsPerDay: number } }) {
    const deleted: string[] = [];
    let store: SqlStore | undefined;
    world = await startIdentityInstance({
      ...(config === undefined ? {} : { config }),
      storeSeenBy: (seen) => {
        store = seen;
        return seen;
      },
      roomRoutesSeenBy: (routes): BlobStore => ({
        put: (bytes, expected) => routes.put(bytes, expected),
        get: (sha256) => routes.get(sha256),
        has: (sha256) => routes.has(sha256),
        delete: (sha256) => {
          deleted.push(sha256);
          return routes.delete(sha256);
        },
      }),
    });
    return { w: world, deleted, store: () => store as SqlStore };
  }

  async function builtInRoom(w: IdentityInstance): Promise<string> {
    const anna = await rider(w);
    const made = await w.call('POST', '/v1/rooms', { token: anna.token, body: builtInBody() });
    expect(made.status).toBe(200);
    return (made.body as { roomId: string }).roomId;
  }

  it('asks for no delete when it is over, where a room on a route asks for its own', async () => {
    const { w, deleted } = await watched();
    await w.rooms.roomLetGo(await builtInRoom(w), 'finished');
    expect(deleted).toEqual([]);
    // The control: the same end of a room on a route does delete, so the list is read.
    const hers = await madeRoom(w, (await rider(w)).token);
    await w.rooms.roomLetGo(hers.roomId, 'finished');
    expect(deleted).toEqual([hers.routeSha256]);
  });

  it('asks for no delete when the owner ends it', async () => {
    const { w, deleted, store } = await watched();
    const roomId = await builtInRoom(w);
    expect(await w.rooms.end(roomId, (close) => close(store()))).toBe(true);
    expect((await w.freshRead((read) => read.getPrivateRoom(roomId)))?.closedAt).not.toBeNull();
    expect(deleted).toEqual([]);
  });

  it('asks for no delete when the room is refused past the rider’s rooms a day', async () => {
    const { w, deleted } = await watched({ riderLimits: { roomsPerDay: 1 } });
    const anna = await rider(w);
    await madeRoom(w, anna.token);
    const refused = await w.call('POST', '/v1/rooms', { token: anna.token, body: builtInBody() });
    expect(refused.status).toBe(409);
    expect(deleted).toEqual([]);
  });
});
