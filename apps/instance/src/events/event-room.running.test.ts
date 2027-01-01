// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **An upcoming group ride, ridden on the running instance** (#5130, ADR 0128
 * D-1.5, D-4.6, D-9.6): `startInstance` as `serve.ts` starts it, with its real
 * room worker and sockets, so what is held is `instance.ts`'s own wiring.
 */

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { PHYSICS_VERSION } from '@onyourleft/physics';

import { TEST_ORIGIN, testDevice, type TestDevice } from '../auth/identity-testing.ts';
import { testConfig } from '../instance-testing.ts';
import { startInstance, type StartedInstance } from '../instance.ts';
import { TEST_STATEMENT } from '../moderation/moderation-testing.ts';
import { until } from '../room/node/node-room-testing.ts';
import { joinRoom, type RoomClient } from '../room/node/router-testing.ts';
import { sealedAt } from '../sealed/sealed-testing.ts';
import { readServerConfig } from '../server-config.ts';
import { openDatabase } from '../store/node-sqlite.ts';
import { openSqlStore } from '../store/open-sql-store.ts';
import type { SqlStore } from '../store/sql-store.ts';
import { fakeDiscord, TEST_BOT_TOKEN, TEST_GUILD_ID } from '../voice/discord-testing.ts';
import { eventFixture, EVENTS_ON } from './events-testing.ts';

const ID = 'e1'.repeat(16);
const OTHER = 'e2'.repeat(16);

let directory: string | undefined;
let running: StartedInstance | undefined;
const clients: RoomClient[] = [];
/** How far the instance's own clock is ahead of this machine's, in milliseconds. */
let ahead = 0;
afterEach(async () => {
  for (const client of clients.splice(0)) client.socket.terminate();
  await running?.stop();
  running = undefined;
  if (directory !== undefined) await rm(directory, { recursive: true, force: true });
  directory = undefined;
  ahead = 0;
});

/** Never a path of the working directory's: a case that is over asks for no database. */
function databasePath(): string {
  if (directory === undefined) throw new Error('no instance');
  return join(directory, 'instance.sqlite');
}

/** The database, on a connection the instance never used: an operator's command is another process. */
async function asOperator<T>(run: (store: SqlStore) => Promise<T>): Promise<T> {
  const store = await openSqlStore(databasePath());
  try {
    return await run(store);
  } finally {
    await store.close();
  }
}

/** An event that starts `seconds` from now, in an instance that is off. */
async function planned(seconds: number, seats = 30): Promise<number> {
  directory = await mkdtemp(join(tmpdir(), 'oyl-event-room-'));
  const startsAt = Math.floor(Date.now() / 1000) + seconds;
  await asOperator((store) =>
    store.putEvent(eventFixture({ id: ID, startsAt, endsAt: startsAt + 3_600, seats })),
  );
  return startsAt * 1000;
}

const discord = fakeDiscord();

async function serve(
  ceilings: { readonly maxRoomsRunning?: string; readonly maxRidersSeated?: string } = {},
  ownerKey?: string,
  events = true,
): Promise<string> {
  const server = readServerConfig(
    { database: databasePath(), origin: TEST_ORIGIN, roomWorkers: '2', ...ceilings },
    1,
  );
  if (!server.ok) throw new Error(server.problems.join(' '));
  running = await startInstance({
    config: testConfig({
      bodyLimitBytes: 16_384,
      registration: 'open',
      ...(events ? EVENTS_ON.config : {}),
      ...(ownerKey === undefined ? {} : { moderators: { owner: ownerKey } }),
    }),
    server: {
      ...server.config,
      blobsPath: join(directory ?? '', 'blobs'),
      secretKey: new Uint8Array(32).fill(7),
      // Voice is on, and an event has none.
      discord: { botToken: TEST_BOT_TOKEN, guildId: TEST_GUILD_ID },
    },
    discordFetch: discord.fetch,
    version: '9.8.7',
    notices: 'notices',
    log: () => undefined,
    eventCheckPeriodMs: 100,
    now: () => Date.now() + ahead,
  });
  await running.opened;
  await running.keysMaintained;
  return running.url;
}

interface Rider {
  readonly device: TestDevice;
  readonly athleteId: string;
  token: string;
}

const ask = async (
  url: string,
  rider: Rider,
  path: string,
  body?: unknown,
  method: 'GET' | 'POST' = 'POST',
) => {
  const answer = await sealedAt(url, TEST_ORIGIN, {
    method,
    path,
    token: rider.token,
    signer: rider.device.signingKey,
    ...(body === undefined ? {} : { body }),
  });
  return { status: answer.status, body: JSON.parse(answer.text) as Record<string, unknown> };
};

async function signIn(url: string, device?: TestDevice): Promise<Rider> {
  const held = device ?? (await testDevice());
  const challenge = (await (
    await fetch(`${url}/v1/auth/challenge`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ publicKey: held.publicKey }),
    })
  ).json()) as { nonce: string };
  const session = await sealedAt(url, TEST_ORIGIN, {
    method: 'POST',
    path: '/v1/auth/session',
    body: { ...(await held.statement(challenge.nonce)), confirmsAdult: true },
    signer: held.signingKey,
  });
  const { sessionToken, athleteId } = JSON.parse(session.text) as {
    sessionToken: string;
    athleteId: string;
  };
  return { device: held, athleteId, token: sessionToken };
}

const ticketFor = (url: string, rider: Rider, roomId: string) =>
  ask(url, rider, `/v1/rooms/${roomId}/ticket`, { declaredMassKilograms: 72 });

async function take(url: string, rider: Rider, roomId: string): Promise<RoomClient> {
  const ticket = await ticketFor(url, rider, roomId);
  expect(ticket.status, JSON.stringify(ticket.body)).toBe(200);
  const client = await joinRoom(
    url.replace('http://', 'ws://'),
    roomId,
    ticket.body.ticket as string,
  );
  clients.push(client);
  await until(() => client.messages.some((m) => m.type === 'welcome'), 'a welcome');
  return client;
}

async function joinEvent(url: string, rider: Rider, id = ID): Promise<string> {
  const joined = await ask(url, rider, `/v1/events/${id}/join`);
  expect(joined.status, JSON.stringify(joined.body)).toBe(200);
  return joined.body.roomId as string;
}

/** A removal from an event that is over, which the instance deletes on its next round. */
async function endedRemovalGone(athleteId: string): Promise<void> {
  const run = <T>(work: (database: ReturnType<typeof openDatabase>) => T): T => {
    const database = openDatabase(databasePath());
    try {
      return work(database);
    } finally {
      database.close();
    }
  };
  const over = 'e9'.repeat(16);
  run((database) =>
    database.exec(`INSERT INTO event_removal VALUES ('${athleteId}', '${over}', 1, 2)`),
  );
  const left = () =>
    run((database) =>
      database.prepare(`SELECT 1 FROM event_removal WHERE event_id = '${over}'`).all(),
    ).length;
  await until(() => left() === 0, 'a round of the instance');
}

/** One whole round of the instance with its clock `ms` ahead, and its clock right again. */
async function aRoundAt(ms: number, athleteId: string): Promise<void> {
  ahead = ms;
  // The first may be a round that began before; the one after it did not.
  for (let round = 0; round < 3; round += 1) await endedRemovalGone(athleteId);
  ahead = 0;
}

/** The instance's clock put `ms` ahead and back, until `seen` of a round it made meanwhile. */
async function aheadUntil(ms: number, what: string, seen: () => Promise<boolean>): Promise<void> {
  for (const started = Date.now(); Date.now() - started < 4_000;) {
    ahead = ms;
    await new Promise((done) => setTimeout(done, 150));
    ahead = 0;
    if (await seen()) return;
  }
  throw new Error(`timed out waiting for ${what}`);
}

const framesOf = (client: RoomClient) => client.messages.filter((m) => m.type === 'frame');

describe('an event’s room on the running instance', () => {
  it('holds both riders on the line, starts by its clock and by nobody’s press, with no voice', async () => {
    const startsAt = await planned(4);
    const url = await serve();
    const ann = await signIn(url);
    const bob = await signIn(url);
    const [roomId, again] = await Promise.all([joinEvent(url, ann), joinEvent(url, bob)]);
    expect(again).toBe(roomId);
    const [annIn, bobIn] = [await take(url, ann, roomId), await take(url, bob, roomId)];
    for (const client of [annIn, bobIn]) {
      await until(() => client.messages.some((m) => m.type === 'countdown'), 'a countdown');
      const countdown = client.messages.find((m) => m.type === 'countdown');
      if (countdown?.type !== 'countdown') throw new Error('no countdown was sent');
      expect(countdown.startsInMs).toBeGreaterThan(0);
      expect(countdown.startsInMs).toBeLessThanOrEqual(4_000);
    }
    expect((await ask(url, ann, `/v1/rooms/${roomId}/start`)).status).toBe(404);
    annIn.report(1, 300);
    await until(() => framesOf(annIn).length > 0 && framesOf(bobIn).length > 0, 'the first frames');
    expect(Date.now()).toBeGreaterThanOrEqual(startsAt);
    // The first frame is the first tick: nobody was moved before it.
    expect(framesOf(annIn)[0]).toMatchObject({ tick: 1 });
    expect(annIn.messages.find((m) => m.type === 'welcome')).not.toHaveProperty('voiceInvite');
    expect(discord.ourChannels()).toEqual([]);
  });

  it('remembers who is connected for as long as they are, and a rider who never was for 10 minutes', async () => {
    await planned(600);
    const url = await serve();
    const ann = await signIn(url);
    const bob = await signIn(url);
    const roomId = await joinEvent(url, ann);
    expect(await joinEvent(url, bob)).toBe(roomId);
    await take(url, ann, roomId);
    // The instance forgets on its own round, and then its clock is right again.
    await aheadUntil(11 * 60_000, 'him forgotten', async () => {
      return (await ticketFor(url, bob, roomId)).status === 404;
    });
    expect((await ticketFor(url, ann, roomId)).status).toBe(200);
  });

  it('is ended, with the room’s own words, when an operator cancels it', async () => {
    await planned(600);
    const url = await serve();
    const ann = await signIn(url);
    const roomId = await joinEvent(url, ann);
    const client = await take(url, ann, roomId);
    await asOperator((store) => store.cancelEvent(ID, Math.floor(Date.now() / 1000)));
    expect(await client.closed).toEqual({ code: 4005, reason: 'room-closed' });
    expect(client.messages.at(-1)).toEqual({ type: 'refuse', reason: 'room-closed' });
    expect((await asOperator((store) => store.getPrivateRoom(roomId)))?.closedAt).not.toBeNull();
    expect((await ticketFor(url, ann, roomId)).status).toBe(404);
    expect((await ask(url, ann, `/v1/events/${ID}/join`)).status).toBe(409);
  });

  it('is ended even where another cancelled event’s room cannot be', async () => {
    await planned(600);
    const startsAt = Math.floor(Date.now() / 1000) + 600;
    await asOperator((store) =>
      store.putEvent(eventFixture({ id: OTHER, startsAt, endsAt: startsAt + 3_600 })),
    );
    const url = await serve();
    const riders = new Map<string, RoomClient>();
    for (const id of [ID, OTHER]) {
      const rider = await signIn(url);
      const roomId = await joinEvent(url, rider, id);
      riders.set(roomId, await take(url, rider, roomId));
    }
    // The one the instance comes to first cannot be written as over.
    const [stuck, later] = [...riders.keys()].sort() as [string, string];
    const database = openDatabase(databasePath());
    database.exec(
      `CREATE TRIGGER stuck BEFORE UPDATE ON private_room WHEN old.room_id = '${stuck}'
       BEGIN SELECT RAISE(ABORT, 'stuck'); END`,
    );
    database.close();
    await asOperator(async (store) => {
      for (const id of [ID, OTHER]) await store.cancelEvent(id, Math.floor(Date.now() / 1000));
    });
    expect((await riders.get(later)?.closed)?.code).toBe(4005);
    expect((await asOperator((store) => store.getPrivateRoom(stuck)))?.closedAt).toBeNull();
  });

  it('opens again after a restart, at the start line, by a *Join* and not by the ticket route', async () => {
    await planned(-30);
    const first = await serve();
    const ann = await signIn(first);
    const roomId = await joinEvent(first, ann);
    const before = await take(first, ann, roomId);
    before.report(1, 300);
    await until(() => framesOf(before).length >= 2, 'a ride under way');
    await running?.stop();
    const url = await serve();
    // What let her in was in the memory of the process that stopped.
    expect((await ticketFor(url, ann, roomId)).status).toBe(404);
    const after = await take(url, ann, await joinEvent(url, ann));
    await until(() => framesOf(after).length > 0, 'the ride again');
    const frame = framesOf(after)[0];
    if (frame?.type !== 'frame') throw new Error('no frame');
    expect(frame.tick).toBe(1);
    expect(frame.riders[0]?.decimetres).toBe(0);
  });

  /** A room of the operator's own, which nobody's event is. */
  const openRide = (roomId: string) =>
    asOperator(async (store) => {
      await store.putRoom({
        id: roomId,
        kind: 'group',
        visibility: 'private',
        routeSha256: 'ab'.repeat(32),
        physicsVersion: PHYSICS_VERSION,
      });
      await store.putRoomCourse({
        roomId,
        lengthMetres: 10_000,
        grades: [[0, 0]],
        ridingPosition: 'hoods',
        capacity: null,
        countdownMs: 0,
        rejoinWindowMs: null,
        raceStartedAt: null,
      });
    });

  /** What a room's socket says first to a rider with a ticket for it. */
  async function firstSaid(url: string, rider: Rider, roomId: string): Promise<RoomClient> {
    const ticket = await ticketFor(url, rider, roomId);
    expect(ticket.status, JSON.stringify(ticket.body)).toBe(200);
    const client = await joinRoom(
      url.replace('http://', 'ws://'),
      roomId,
      String(ticket.body.ticket),
    );
    clients.push(client);
    await until(() => client.messages.length > 0, 'an answer');
    return client;
  }

  it('has its room kept back from the others, and its rider’s other seat given up (#5131)', async () => {
    await planned(600);
    const url = await serve({ maxRoomsRunning: '2' });
    for (const roomId of ['one', 'two']) await openRide(roomId);
    const ann = await signIn(url);
    const bob = await signIn(url);
    const elsewhere = await take(url, ann, 'one');
    const refused = await firstSaid(url, bob, 'two');
    expect(refused.messages[0]).toEqual({ type: 'refuse', reason: 'instance-full' });
    const roomId = await joinEvent(url, ann);
    await take(url, ann, roomId);
    expect(await elsewhere.closed).toEqual({ code: 4006, reason: 'replaced' });
  });

  it('has nothing kept back 45 minutes before its start (#5131)', async () => {
    await planned(45 * 60);
    const url = await serve({ maxRoomsRunning: '2' });
    for (const roomId of ['one', 'two']) await openRide(roomId);
    await take(url, await signIn(url), 'one');
    await take(url, await signIn(url), 'two');
  });

  it('has its place kept from when it was planned, and is left open where nobody came (#5131)', async () => {
    await planned(600);
    const url = await serve({ maxRoomsRunning: '4' });
    for (const roomId of ['one', 'two', 'three']) await openRide(roomId);
    const ann = await signIn(url);
    await take(url, ann, 'one');
    await take(url, await signIn(url), 'two');
    // An operator plans another from a process of its own, and the instance reads it on its round.
    const startsAt = Math.floor(Date.now() / 1000) + 600;
    await asOperator(async (store) => {
      await store.putEvent(eventFixture({ id: OTHER, startsAt, endsAt: startsAt + 3_600 }));
    });
    await aRoundAt(0, ann.athleteId);
    const refused = await firstSaid(url, await signIn(url), 'three');
    expect(refused.messages[0]).toEqual({ type: 'refuse', reason: 'instance-full' });
    // Half an hour after the start: there was a place all along, so it is not over.
    await aRoundAt(40 * 60_000, ann.athleteId);
    await joinEvent(url, ann, OTHER);
  });

  it('is not over for a place that went long after its start, where nobody came in time (#5131)', async () => {
    await planned(60);
    const url = await serve({ maxRoomsRunning: '1' });
    await openRide('one');
    const ann = await signIn(url);
    await aRoundAt(17 * 60_000, ann.athleteId);
    // Whole rounds with the clock put back, by which the ride has not started.
    await aRoundAt(0, ann.athleteId);
    // The one room there may be is now somebody else's.
    await take(url, ann, 'one');
    await aRoundAt(40 * 60_000, ann.athleteId);
    const event = await asOperator((store) => store.getEvent(ID, Math.floor(Date.now() / 1000)));
    expect(event?.state).toBe('planned');
  });

  it('lets go of ended removals where the operator has turned events off since (#5131)', async () => {
    await planned(600);
    const url = await serve({}, undefined, false);
    const ann = await signIn(url);
    expect((await ask(url, ann, `/v1/events/${ID}/join`)).status).toBe(404);
    await endedRemovalGone(ann.athleteId);
  });

  it('is left by a rider a moderator removes for what they did in its room before (#5131)', async () => {
    await planned(600);
    const owner = await testDevice();
    const url = await serve({}, owner.publicKey);
    const moderator = await signIn(url, owner);
    const ann = await signIn(url);
    const roomId = await joinEvent(url, ann);
    const client = await take(url, ann, roomId);
    const database = openDatabase(databasePath());
    database.exec(
      `INSERT INTO room SELECT 'before', kind, visibility, route_sha256, physics_version FROM room WHERE id = '${roomId}';
       INSERT INTO private_room (room_id, code_sha256, route_loop, created_at, closed_at, event_id)
       VALUES ('before', '${'b'.repeat(64)}', 0, 1, 2, '${ID}')`,
    );
    database.close();
    const path = `/v1/moderation/rooms/before/athletes/${ann.athleteId}/remove`;
    const removed = await ask(url, moderator, path, {
      reason: 'Abusive in the room',
      statement: TEST_STATEMENT,
    });
    expect(removed.status, JSON.stringify(removed.body)).toBe(200);
    expect(await client.closed).toEqual({ code: 4003, reason: 'ticket-refused' });
    expect((await ask(url, ann, `/v1/events/${ID}/join`)).status).toBe(404);
  });

  it('waits for a place, and 15 minutes after the start is over and says so (#5131)', async () => {
    await planned(60);
    const url = await serve({ maxRoomsRunning: '1' });
    await openRide('one');
    const ann = await signIn(url);
    const bob = await signIn(url);
    // Half of one room is none, so nothing is kept: the reserve falls short.
    await take(url, ann, 'one');
    const openingOf = async () =>
      (
        (await ask(url, bob, '/v1/events', undefined, 'GET')).body.events as {
          opening: string;
          state: string;
        }[]
      ).map(({ opening, state }) => [opening, state]);
    expect((await ask(url, bob, `/v1/events/${ID}/join`)).status).toBe(503);
    // Started 14 minutes ago: a minute is left.
    await aRoundAt(15 * 60_000, ann.athleteId);
    expect(await openingOf()).toEqual([['waiting', 'planned']]);
    await aRoundAt(17 * 60_000, ann.athleteId);
    expect(await openingOf()).toEqual([['could-not-start', 'over']]);
    expect((await ask(url, bob, `/v1/events/${ID}/join`)).status).toBe(409);
  });
});
