// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A room connection when the session it was opened with ends, on the RUNNING
 * instance: the production `startInstance`, its router and a real room
 * worker, with riders on real sockets.
 */

import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { TEST_ORIGIN, testDevice, type TestDevice } from '../auth/identity-testing.ts';
import { testConfig } from '../instance-testing.ts';
import { startInstance, type StartedInstance } from '../instance.ts';
import { TEST_STATEMENT } from '../moderation/moderation-testing.ts';
import { until } from '../room/node/node-room-testing.ts';
import { joinRoom, type RoomClient } from '../room/node/router-testing.ts';
import { readServerConfig } from '../server-config.ts';
import { openSqlStore } from '../store/open-sql-store.ts';
import { migrateForDeploy } from '../store/serving.ts';
import type { SqlStore } from '../store/sql-store.ts';
import { roomBody } from './rooms-testing.ts';

let directory: string | undefined;
let running: StartedInstance | undefined;
const clients: RoomClient[] = [];
afterEach(async () => {
  for (const client of clients.splice(0)) client.socket.terminate();
  await running?.stop();
  running = undefined;
  if (directory !== undefined) await rm(directory, { recursive: true, force: true });
  directory = undefined;
});

interface Session {
  readonly token: string;
  readonly athleteId: string;
}

async function world() {
  directory = await mkdtemp(join(tmpdir(), 'oyl-room-access-'));
  const path = join(directory, 'instance.sqlite');
  await migrateForDeploy(path);
  const server = readServerConfig({ database: path, origin: TEST_ORIGIN, roomWorkers: '1' }, 1);
  if (!server.ok) throw new Error(server.problems.join(' '));
  const owner = await testDevice();
  running = await startInstance({
    config: testConfig({
      bodyLimitBytes: 16_384,
      registration: 'open',
      moderators: { owner: owner.publicKey },
      clientAddressHeader: 'x-test-address',
      trustedProxies: ['127.0.0.1', '::1', '::ffff:127.0.0.1'],
    }),
    server: { ...server.config, blobsPath: join(directory, 'blobs') },
    version: '9.8.7',
    notices: 'notices',
    log: () => undefined,
    defaultCountdownMs: 0,
    roomSessionsPeriodMs: 100,
  });
  await running.opened;
  const url = running.url;
  let calls = 0;
  const call = async (method: string, route: string, token?: string, body?: unknown) => {
    calls += 1;
    const response = await fetch(`${url}${route}`, {
      method,
      headers: {
        'x-test-address': `192.0.2.${String(calls % 250)}`,
        ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    return { status: response.status, body: (text === '' ? null : JSON.parse(text)) as unknown };
  };
  const ok = async (...asked: Parameters<typeof call>): Promise<unknown> => {
    const answer = await call(...asked);
    if (answer.status >= 300) throw new Error(`${asked[1]}: ${JSON.stringify(answer)}`);
    return answer.body;
  };
  const nonce = async (device: TestDevice): Promise<string> =>
    (
      (await ok('POST', '/v1/auth/challenge', undefined, {
        publicKey: device.publicKey,
      })) as { nonce: string }
    ).nonce;
  const signIn = async (device: TestDevice, displayName = 'Rider'): Promise<Session> => {
    const session = (await ok('POST', '/v1/auth/session', undefined, {
      ...(await device.statement(await nonce(device))),
      displayName,
    })) as { sessionToken: string; athleteId: string };
    return {
      token: session.sessionToken,
      athleteId: session.athleteId,
    };
  };
  /** Another device of `of`'s account, signed in. */
  const second = async (of: Session): Promise<{ device: TestDevice; session: Session }> => {
    const device = await testDevice();
    const { linkCode } = (await ok('POST', '/v1/auth/link-codes', of.token)) as {
      linkCode: string;
    };
    await ok('POST', '/v1/auth/link', undefined, {
      ...(await device.statement(await nonce(device), { purpose: 'oyl-link-v1' })),
      linkCode,
    });
    return { device, session: await signIn(device) };
  };
  const ticket = async (rider: Session, roomId: string): Promise<string> =>
    (
      (await ok('POST', `/v1/rooms/${roomId}/ticket`, rider.token, {
        declaredMassKilograms: 72,
      })) as { ticket: string }
    ).ticket;
  const enter = async (roomId: string, ticketOf: string): Promise<RoomClient> => {
    const client = await joinRoom(url.replace('http://', 'ws://'), roomId, ticketOf);
    clients.push(client);
    return client;
  };
  const seat = async (rider: Session, roomId: string): Promise<RoomClient> => {
    const client = await enter(roomId, await ticket(rider, roomId));
    await until(() => client.messages.some((m) => m.type === 'welcome'), 'a welcome');
    return client;
  };
  /** A store of its own on the instance's file, as another process has. */
  const inStore = async (run: (store: SqlStore) => Promise<unknown>): Promise<void> => {
    const store = await openSqlStore(path);
    try {
      await run(store);
    } finally {
      await store.close();
    }
  };
  return { ok, signIn, second, ticket, enter, seat, inStore, owner: await signIn(owner, 'Owner') };
}

const tokenSha256 = (token: string): string => createHash('sha256').update(token).digest('hex');

/** A ride Ann made, with Ann and Bob on the road; Bob has a second device. */
async function ride() {
  const w = await world();
  const ann = await w.signIn(await testDevice(), 'Ann');
  const phone = await testDevice();
  const bob = await w.signIn(phone, 'Bob');
  const other = await w.second(bob);
  const room = (await w.ok('POST', '/v1/rooms', ann.token, roomBody({ kind: 'group' }))) as {
    roomId: string;
    code: string;
  };
  await w.ok('POST', '/v1/rooms/join', bob.token, { code: room.code });
  const annSocket = await w.seat(ann, room.roomId);
  const bobSocket = await w.seat(bob, room.roomId);
  return { w, ann, bob, phone, other, room, annSocket, bobSocket };
}

const open = (client: RoomClient): boolean => client.socket.readyState === client.socket.OPEN;
const frames = (client: RoomClient): number =>
  client.messages.filter((m) => m.type === 'frame').length;
const seats = (client: RoomClient): number | undefined => {
  const newest = client.messages.filter((m) => m.type === 'frame').at(-1);
  return newest?.type === 'frame' ? newest.riders.length : undefined;
};

describe('a room connection whose session has ended', () => {
  it.each([
    ['the account is suspended in the app'],
    ['the rider revokes the device from another'],
    ['the rider signs out'],
    ['every session is ended by another process of the instance'],
    ['the account is erased'],
  ])('is closed when %s, and nobody else’s is', async (how) => {
    const { w, bob, phone, other, annSocket, bobSocket } = await ride();
    if (how.includes('suspended')) {
      await w.ok('POST', `/v1/moderation/athletes/${bob.athleteId}/suspend`, w.owner.token, {
        reason: 'A reason',
        statement: TEST_STATEMENT,
      });
    } else if (how.includes('revokes')) {
      await w.ok('POST', `/v1/auth/devices/${phone.publicKey}/revoke`, other.session.token, {});
    } else if (how.includes('signs out')) {
      await w.ok('DELETE', '/v1/auth/session', bob.token);
    } else if (how.includes('process')) {
      await w.inStore((store) => store.revokeSession(bob.athleteId, tokenSha256(bob.token), 1));
    } else {
      await w.inStore((store) => store.eraseAthlete(bob.athleteId));
    }
    expect(await bobSocket.closed).toEqual({ code: 4003, reason: 'ticket-refused' });
    expect(bobSocket.messages.at(-1)).toEqual({ type: 'refuse', reason: 'ticket-refused' });
    // To Ann it is a rider whose connection dropped: her frames go on, with Bob's seat held.
    const had = frames(annSocket);
    await until(() => frames(annSocket) > had, 'another frame for Ann');
    expect([open(annSocket), seats(annSocket)]).toEqual([true, 2]);
    expect(annSocket.messages.some((m) => m.type === 'refuse')).toBe(false);
  });

  it('is closed for that device alone: a session that still counts rides on, and an ended one comes back with a new sign-in', async () => {
    const { w, bob, other, phone, room, annSocket, bobSocket } = await ride();
    // Bob's other device is revoked: the one that rides is not.
    await w.ok('POST', `/v1/auth/devices/${other.device.publicKey}/revoke`, bob.token, {});
    const had = frames(bobSocket);
    await until(() => frames(bobSocket) > had, 'another frame for Bob');
    expect(open(bobSocket)).toBe(true);
    await w.ok('DELETE', '/v1/auth/session', bob.token);
    await bobSocket.closed;
    const back = await w.seat(await w.signIn(phone), room.roomId);
    const [first, second] = [bobSocket, back].map((client) =>
      client.messages.find((m) => m.type === 'welcome'),
    );
    expect(second?.type === 'welcome' && second.riderId).toBe(
      first?.type === 'welcome' && first.riderId,
    );
    const since = frames(back);
    await until(() => frames(back) > since, 'a frame on the new connection');
    expect([open(back), open(annSocket)]).toEqual([true, true]);
  });

  it('is not opened by a ticket from before the session ended, and is told nothing of the room', async () => {
    const { w, bob, other, room, annSocket, bobSocket } = await ride();
    const early = await w.ticket(other.session, room.roomId);
    await w.ok('POST', `/v1/auth/devices/${other.device.publicKey}/revoke`, bob.token, {});
    const late = await w.enter(room.roomId, early);
    expect(await late.closed).toEqual({ code: 4003, reason: 'ticket-refused' });
    expect(late.messages).toEqual([{ type: 'refuse', reason: 'ticket-refused' }]);
    // Bob, in the room on his first device, rides on.
    const had = frames(bobSocket);
    await until(() => frames(bobSocket) > had, 'another frame for Bob');
    expect([open(annSocket), open(bobSocket)]).toEqual([true, true]);
  });

  it('is each device’s own: the one that took the seat over rides on when the earlier one is signed out, and ends with its own session', async () => {
    const { w, bob, other, room, bobSocket } = await ride();
    const tablet = await w.seat(other.session, room.roomId);
    expect((await bobSocket.closed).code).toBe(4006);
    await w.ok('DELETE', '/v1/auth/session', bob.token);
    const had = frames(tablet);
    await until(() => frames(tablet) > had, 'another frame for the tablet');
    expect(open(tablet)).toBe(true);
    await w.ok('DELETE', '/v1/auth/session', other.session.token);
    expect(await tablet.closed).toEqual({ code: 4003, reason: 'ticket-refused' });
  });
});
