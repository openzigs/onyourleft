// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The room router and its workers (#780), with real processes: two or more
 * room workers forked by the router, real `ws` clients over loopback.
 */

import { createServer } from 'node:http';
import { connect, type AddressInfo, type Socket } from 'node:net';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';

import { encodeMessage, type Frame } from '@onyourleft/protocol';

import { logEvent, REDACTED } from '../../log.ts';
import { admitByTable, helloText } from '../core/room-testing.ts';
import { MAXIMUM_PENDING_AUTO_PONGS } from './auto-pongs.ts';
import { silentPeer, until } from './node-room-testing.ts';
import {
  closeFrameBytes,
  HANDSHAKE_HEADERS,
  handshakeHeaders,
  roomHash,
  RoomRouter,
  type RoomLookup,
  type RouterOptions,
} from './router.ts';
import {
  joinRoom,
  ridePlan,
  startRouter,
  type RoomClient,
  type RouterHarness,
} from './router-testing.ts';

/**
 * The bound of a wait inside a case that has Vitest's 5 s (#2567). It is a
 * cap under the case's budget: a wait reached late in a case fails as
 * Vitest's timeout rather than by name.
 */
const WAIT_MS = 3_000;

let harness: RouterHarness | undefined;
const clients: RoomClient[] = [];
afterEach(async () => {
  for (const client of clients.splice(0)) client.socket.terminate();
  await harness?.close();
  harness = undefined;
});

async function join(
  roomId: string,
  ticket: string | undefined,
  perMessageDeflate = true,
  rejoinToken?: string,
) {
  if (harness === undefined) throw new Error('no router');
  const client = await joinRoom(harness.url, roomId, ticket, {
    perMessageDeflate,
    ...(rejoinToken === undefined ? {} : { rejoinToken }),
  });
  clients.push(client);
  return client;
}

/** Whether the room has welcomed `client`: its answer to a seat, where a refusal is not. */
const welcomed = (client: RoomClient): boolean => client.messages.some((m) => m.type === 'welcome');

/**
 * The first thing `client` was sent — a welcome, or a refusal in words —
 * waited for by name and inside {@link WAIT_MS}, so a case that expects one
 * and gets the other fails on its assertion and not on Vitest's own clock.
 */
async function firstMessage(client: RoomClient, what: string) {
  await until(() => client.messages.length > 0, what, WAIT_MS);
  return client.messages[0];
}

const INSTANCE_FULL = { type: 'refuse', reason: 'instance-full' };

/** A test worker module beside this file. */
const fixture = (name: string): string => fileURLToPath(new URL(`./${name}`, import.meta.url));

/** A room id the router places on worker `index` of two live workers. */
function roomOn(index: number): string {
  for (let n = 0; ; n += 1) {
    const roomId = `room-${String(n)}`;
    if (roomHash(roomId) % 2 === index) return roomId;
  }
}

/**
 * A rejoin token as the ticket book would read it (#3793): `rejoin-token-of-<athlete>`
 * stands for that athlete's unspent ticket, for the room `held` only.
 */
const tokenOf = (athlete: string): string => `rejoin-token-of-${athlete}`;
const rejoinerByTable = (roomId: string, token: string): string | undefined =>
  roomId === 'held' ? /^rejoin-token-of-([a-z]+)$/.exec(token)?.[1] : undefined;

function framesWith(client: RoomClient, riders: number): Frame[] {
  return client.messages.filter(
    (m): m is Frame => m.type === 'frame' && m.riders.length === riders,
  );
}

describe('every room of one id lands on one worker — #780 criterion 2', () => {
  it('puts both riders of each of 24 rooms on one worker, over 3 workers, and each sees the other', async () => {
    harness = await startRouter({ workers: 3 });
    const rooms = Array.from({ length: 24 }, (_, i) => `room-${String(i)}`);
    const pairs: [RoomClient, RoomClient][] = [];
    for (const roomId of rooms) {
      pairs.push([
        await join(roomId, `ticket-a-${roomId}`),
        await join(roomId, `ticket-b-${roomId}`),
      ]);
    }
    // A room split over two workers would be two rooms of one rider each:
    // neither client would ever see a frame carrying two riders.
    await until(
      () => pairs.every(([a, b]) => framesWith(a, 2).length > 0 && framesWith(b, 2).length > 0),
      'every rider to see the other',
      WAIT_MS,
    );
    const pids = new Set(rooms.map((roomId) => harness?.router.placementOf(roomId)));
    expect(pids.has(undefined)).toBe(false);
    expect(pids.size).toBeGreaterThanOrEqual(2);
    for (const [a] of pairs)
      expect(framesWith(a, 2)[0]?.riders.map((r) => r.riderId)).toEqual([0, 1]);
  });

  it('spreads room ids by a stable hash', () => {
    expect(roomHash('room-1')).toBe(roomHash('room-1'));
    expect(new Set(Array.from({ length: 64 }, (_, i) => roomHash(`r${String(i)}`) % 4)).size).toBe(
      4,
    );
  });
});

describe('a worker that dies — #780 criterion 3', () => {
  it('tells its rooms’ clients the room is lost, and places no room on it again', async () => {
    harness = await startRouter({ workers: 2 });
    const ann = await join('doomed', 'ticket-ann');
    const bob = await join('doomed', 'ticket-bob');
    // Both seated on one worker: a welcome is the room's, sent from the worker
    // that holds it (#2567: a frame waited a real tick for the same proof). A
    // welcome, not any first message: a refusal is an answer too.
    await until(() => welcomed(ann) && welcomed(bob), 'both welcomes', WAIT_MS);
    const deadPid = harness.router.placementOf('doomed');
    expect(deadPid).toBeDefined();
    process.kill(deadPid as number, 'SIGKILL');

    expect(await ann.closed).toEqual({ code: 1011, reason: 'room-lost' });
    expect(await bob.closed).toEqual({ code: 1011, reason: 'room-lost' });
    await until(
      () => (harness?.router.workers() ?? []).every((w) => w.alive && w.pid !== deadPid),
      'a replacement worker',
      WAIT_MS,
    );
    // New rooms, and the lost room opened again, land only on live workers.
    // All four at once (#1076), each to its welcome: the room's, from a live
    // worker (#2567: its first frame waited a real tick more).
    const roomIds = ['doomed', 'fresh-1', 'fresh-2', 'fresh-3'];
    const riders = await Promise.all(roomIds.map((roomId) => join(roomId, `ticket-${roomId}`)));
    await Promise.all(
      riders.map((rider, index) =>
        until(() => welcomed(rider), `${String(roomIds[index])}'s welcome`, WAIT_MS),
      ),
    );
    for (const roomId of roomIds) {
      expect(harness.router.placementOf(roomId)).toBeDefined();
      expect(harness.router.placementOf(roomId)).not.toBe(deadPid);
    }
  });

  it('with no replacement started, places every new room on the workers still alive', async () => {
    harness = await startRouter({ workers: 2, respawn: false });
    const [first, second] = harness.router.workers();
    process.kill(first?.pid as number, 'SIGKILL');
    await until(
      () => harness?.router.workers()[0]?.alive === false,
      'the death to be seen',
      WAIT_MS,
    );
    for (let i = 0; i < 6; i += 1) {
      const roomId = `after-${String(i)}`;
      const rider = await join(roomId, `ticket-${roomId}`);
      await until(() => rider.messages.length > 0, `${roomId}'s welcome`, WAIT_MS);
      expect(harness.router.placementOf(roomId)).toBe(second?.pid);
    }
  });

  it('settles every request a dying worker had not answered — #895 review N4', async () => {
    harness = await startRouter({
      workers: 1,
      respawn: false,
      workerModule: fileURLToPath(new URL('./silent-worker-testing.ts', import.meta.url)),
    });
    // Place a room on the silent worker, so a start has somewhere to go.
    const socket = new WebSocket(`${harness.url}/v1/rooms/held/socket`);
    socket.on('error', () => undefined);
    await until(() => harness?.router.placementOf('held') !== undefined, 'the room placed');
    const metrics = harness.router.metrics();
    const start = harness.router.startRoom('held', 'ann');
    process.kill(harness.router.workers()[0]?.pid as number, 'SIGKILL');
    expect(await start).toBe(false);
    expect(await metrics).toEqual([]);
    socket.terminate();
  });

  it('says which socket was seated and which is gone, its worker’s death included, and closes one by its socket', async () => {
    const seated: string[] = [];
    const gone: string[] = [];
    const admit = admitByTable();
    const asked: string[] = [];
    harness = await startRouter({
      workers: 1,
      respawn: false,
      admit: (_roomId, ticket, socketId) => {
        asked.push(`${ticket} ${socketId}`);
        return ticket === 'ticket-fault' ? Promise.reject(new Error('unread')) : admit(ticket);
      },
      onSocketSeated: (socketId) => seated.push(socketId),
      onSocketGone: (socketId) => gone.push(socketId),
    });
    const { router } = harness;
    const ann = await join('ride', 'ticket-ann');
    const bob = await join('ride', 'ticket-bob');
    await until(() => seated.length === 2, 'both seated', WAIT_MS);
    expect(asked).toEqual([`ticket-ann ${seated[0]!}`, `ticket-bob ${seated[1]!}`]);
    // A ticket that could not be looked up seats nobody, and is not called refused.
    const unread = await join('ride', 'ticket-fault');
    expect(await unread.closed).toEqual({ code: 1013, reason: 'try-again' });
    expect(unread.messages).toEqual([]);
    // From a rider already seated it changes nothing.
    ann.socket.send(helloText('ticket-fault'));
    await until(() => asked.length === 4, 'the seated rider’s ticket asked for', WAIT_MS);
    await until(() => gone.length === 1, 'the refused socket gone', WAIT_MS);
    expect(router.disconnect(seated[0]!)).toBe(true);
    expect(await ann.closed).toEqual({ code: 4003, reason: 'ticket-refused' });
    await until(() => gone.length === 2, 'Ann’s socket gone', WAIT_MS);
    expect(gone[1]).toBe(seated[0]);
    expect(router.disconnect(seated[0]!)).toBe(false);
    expect(bob.socket.readyState).toBe(WebSocket.OPEN);
    process.kill(router.workers()[0]?.pid as number, 'SIGKILL');
    await bob.closed;
    expect(gone[2]).toBe(seated[1]);
    expect(seated).toHaveLength(2);
  });

  it('asks for no ticket for a socket that has already gone, and answers that it is refused', async () => {
    const asked: string[] = [];
    const answers: string[] = [];
    harness = await startRouter({
      workers: 1,
      workerModule: fileURLToPath(new URL('./late-hello-worker-testing.ts', import.meta.url)),
      admit: (_roomId, ticket) => {
        asked.push(ticket);
        return undefined;
      },
      onRaceFinished: (answer) => {
        answers.push(answer);
        return Promise.resolve();
      },
    });
    const socket = new WebSocket(`${harness.url}/v1/rooms/ride/socket`);
    socket.on('error', () => undefined);
    await until(() => answers.length === 1, 'an answer', WAIT_MS);
    expect([asked, answers]).toEqual([[], ['refused']]);
    socket.terminate();
  });

  it('writes the close frame a client can read: unmasked, 1011, the reason', () => {
    expect([...closeFrameBytes({ code: 1011, reason: 'room-lost' })]).toEqual([
      0x88,
      11,
      0x03,
      0xf3,
      ...Buffer.from('room-lost'),
    ]);
  });
});

describe('what is refused before any room state changes — #780 criterion 1', () => {
  it('refuses an upgrade with 503 while the instance is not ready, and 404 for no such room', async () => {
    let ready = false;
    harness = await startRouter({
      workers: 1,
      ready: () => ready,
      lookup: (roomId) =>
        Promise.resolve(
          roomId === 'real' ? { kind: 'open', plan: ridePlan(roomId) } : { kind: 'unknown' },
        ),
    });
    await expect(join('real', 'ticket-ann')).rejects.toThrow('upgrade answered 503');
    ready = true;
    await expect(join('nowhere', 'ticket-ann')).rejects.toThrow('upgrade answered 404');
    const ann = await join('real', 'ticket-ann');
    await until(() => ann.messages.length > 0, 'a welcome');
    expect(ann.messages[0]?.type).toBe('welcome');
  });

  it('tells a rider rejoining a race that has ended — or was interrupted — that it is closed, in words', async () => {
    harness = await startRouter({ workers: 1, lookup: () => Promise.resolve({ kind: 'ended' }) });
    const late = await join('over', 'ticket-ann');
    expect(await late.closed).toEqual({ code: 4005, reason: 'room-closed' });
    expect(late.messages).toEqual([{ type: 'refuse', reason: 'room-closed' }]);
  });

  it('refuses a started race no worker holds — the restart case (the live case is instance.test.ts §B1)', async () => {
    harness = await startRouter({
      workers: 1,
      lookup: (roomId) =>
        Promise.resolve(
          roomId === 'running'
            ? { kind: 'open', plan: ridePlan(roomId) }
            : { kind: 'started', plan: ridePlan(roomId) },
        ),
    });
    const after = await join('interrupted', 'ticket-ann');
    expect(await after.closed).toEqual({ code: 4005, reason: 'room-closed' });
    expect(after.messages).toEqual([{ type: 'refuse', reason: 'room-closed' }]);
  });

  it('refuses a rejoin that reaches a worker after it let the room go, rather than opening a lobby — #897', async () => {
    // The window #897 is about: a worker has closed a finished race and sent
    // `room-closed`, and the router has not read it yet, so its placement
    // still names that worker. A rejoin routed then reaches a worker that
    // holds no such room. The router is put in exactly that state: the first
    // upgrade places the room on the one worker, whose plan it cannot open —
    // so the worker never holds it. The real worker says so and the router
    // gives the placement back (#3749's review); this one's notice is
    // stripped, which is the router not having read it yet.
    let lookups = 0;
    harness = await startRouter({
      workers: 1,
      workerModule: fileURLToPath(new URL('./late-notice-worker-testing.ts', import.meta.url)),
      lookup: (roomId) => {
        lookups += 1;
        return Promise.resolve(
          lookups === 1
            ? { kind: 'open', plan: ridePlan(roomId, { grades: [[5, 0]] }) }
            : { kind: 'started', plan: ridePlan(roomId) },
        );
      },
    });
    await expect(join('finished', 'ticket-ann')).rejects.toThrow();
    expect(harness.router.placementOf('finished')).toBeDefined();
    // The rejoin: routed to the worker, because the placement says it holds it.
    const rejoin = await join('finished', 'ticket-ann');
    await until(() => rejoin.messages.length > 0, 'an answer');
    expect(rejoin.messages[0]).toEqual({ type: 'refuse', reason: 'room-closed' });
    expect(await rejoin.closed).toEqual({ code: 4005, reason: 'room-closed' });
    expect(rejoin.messages).toEqual([{ type: 'refuse', reason: 'room-closed' }]);
    expect(lookups).toBe(2);
  });

  it('closes a hello with no ticket, a bad ticket, and a spent ticket with their documented codes — and seats nobody', async () => {
    const spent = new Set<string>();
    harness = await startRouter({
      workers: 1,
      admit: (_roomId, ticket) => {
        if (ticket !== 'good' || spent.has(ticket)) return undefined;
        spent.add(ticket);
        return { athleteId: 'ann', declaredMassKilograms: 70, displayName: 'Ann' };
      },
    });
    const noTicket = await join('gate', undefined);
    const hello = JSON.parse(helloText('unused')) as Record<string, unknown>;
    delete hello.ticket;
    noTicket.socket.send(JSON.stringify(hello));
    const bad = await join('gate', 'forged');
    expect(await noTicket.closed).toMatchObject({ code: 1008 });
    expect(await bad.closed).toEqual({ code: 4003, reason: 'ticket-refused' });
    const first = await join('gate', 'good');
    await until(() => first.messages.length > 0, 'a welcome');
    const reused = await join('gate', 'good');
    expect(await reused.closed).toEqual({ code: 4003, reason: 'ticket-refused' });
    expect(first.messages.map((m) => m.type)).toEqual(['welcome']);
  });

  it('logs each socket a room closed for a protocol reason, with the room, the reason and a count — #1400, #1402', async () => {
    // Through the operator's real sink, as `instance.ts` wires it (#1402):
    // the line is what an operator reads, not the event object.
    const lines: string[] = [];
    harness = await startRouter({
      workers: 1,
      event: (event, detail) => {
        logEvent((line) => lines.push(line), event, detail);
      },
    });
    const room = '0123456789abcdef0123456789abcdef';
    // A seated rider holds the room open, so its counts are one room's.
    const ann = await join(room, 'ticket-ann');
    await until(() => ann.messages.length > 0, 'a welcome');
    // A report before any hello: what the race load run's riders did through the tunnel.
    const early = await join(room, undefined);
    early.report(1, 200);
    expect(await early.closed).toEqual({ code: 1008, reason: 'hello-expected' });
    const again = await join(room, undefined);
    again.report(1, 200);
    expect(await again.closed).toEqual({ code: 1008, reason: 'hello-expected' });
    const forged = await join(room, 'forged');
    expect(await forged.closed).toEqual({ code: 4003, reason: 'ticket-refused' });
    await until(() => lines.length >= 3, 'three logged closes');
    expect(lines.join('\n')).not.toContain(REDACTED);
    expect(lines.map((line) => JSON.parse(line) as unknown)).toEqual([
      { event: 'room-socket-closed', worker: 0, room, reason: 'hello-expected', count: 1 },
      { event: 'room-socket-closed', worker: 0, room, reason: 'hello-expected', count: 2 },
      { event: 'room-socket-closed', worker: 0, room, reason: 'ticket-refused', count: 1 },
    ]);
    // And the operator's metrics count it beside the refusals.
    const [worker] = await harness.router.metrics();
    expect(worker?.refusals).toMatchObject({ 'hello-expected': 2, 'ticket-refused': 1 });
  });
});

describe('a lap race’s item events in the operator’s log — #1909', () => {
  it('logs each item event a worker’s room sends, with the room, a rider number, the event and the item key only', async () => {
    const lines: string[] = [];
    const room = 'a0a1a2a3a4a5a6a7a8a9aaabacadaeaf';
    harness = await startRouter({
      workers: 1,
      // A 20 m loop, so the first pick-up is two real ticks away (#2567: 40 m
      // took four, most of the case's 5 s).
      lookup: (roomId) =>
        Promise.resolve({
          kind: 'open',
          plan: ridePlan(roomId, {
            kind: 'race',
            lengthMetres: 20,
            lapRace: { laps: 3, items: true, seed: 2 },
          }),
        }),
      event: (event, detail) => {
        logEvent((line) => lines.push(line), event, detail);
      },
    });
    const ann = await join(room, 'ticket-ann');
    const bea = await join(room, 'ticket-bea');
    await until(() => ann.messages.length > 0 && bea.messages.length > 0, 'two welcomes');
    expect(await harness.router.startRoom(room, 'ann')).toBe(true);
    let sequence = 1;
    const pedal = setInterval(() => {
      for (const rider of [ann, bea]) {
        rider.report(sequence, 300);
        rider.socket.send(encodeMessage({ type: 'item-use', sequence, atMs: Date.now() }));
      }
      sequence += 1;
    }, 250);
    try {
      await until(
        () => lines.some((line) => line.includes('"room-item-event"')),
        'an item event in the log',
        WAIT_MS,
      );
    } finally {
      clearInterval(pedal);
    }
    const logged = lines
      .map((line) => JSON.parse(line) as Record<string, unknown>)
      .filter((line) => line.event === 'room-item-event');
    for (const line of logged) {
      expect(Object.keys(line).sort()).toEqual(
        ['event', 'item', 'itemEvent', 'riderId', 'room', 'worker'].sort(),
      );
      expect(line).toMatchObject({ room, worker: 0 });
      expect([0, 1]).toContain(line.riderId);
    }
    expect(lines.join('\n')).not.toContain(REDACTED);
    // What the log says happened is what the riders' frames said. The line and
    // the frame leave the worker by different paths, so wait for the frame.
    const framedEvents = () =>
      ann.messages.flatMap((m) => (m.type === 'frame' ? (m.itemEvents ?? []) : []));
    await until(() => framedEvents().length > 0, 'a frame carrying an item event');
    const framed = framedEvents();
    expect(framed).toContainEqual({
      riderId: logged[0]?.riderId,
      event: logged[0]?.itemEvent,
      item: logged[0]?.item,
    });
  });
});

describe('the rooms’ sweep and a socket agree on a room — #948', () => {
  it('refuses a socket whose lookup read the room open while the sweep was ending it, and seats nobody', async () => {
    const answers: ((found: RoomLookup) => void)[] = [];
    harness = await startRouter({
      workers: 1,
      lookup: () => new Promise<RoomLookup>((resolve) => answers.push(resolve)),
    });
    const joining = join('ending', 'ticket-ann');
    await until(() => answers.length === 1, 'the lookup to begin');
    // The sweep claims the room and ends it while the lookup is in flight…
    expect(harness.router.claimForEnding('ending')).toBe(true);
    harness.router.releaseEnding('ending');
    // …and the lookup answers what it read before the room was closed.
    answers[0]?.({ kind: 'open', plan: ridePlan('ending') });
    const late = await joining;
    expect(await late.closed).toEqual({ code: 4005, reason: 'room-closed' });
    expect(late.messages).toEqual([{ type: 'refuse', reason: 'room-closed' }]);
    expect(harness.router.holds('ending')).toBe(false);
  });

  it('forgets a released room once no lookup is in flight, and will not claim a room a worker holds', async () => {
    harness = await startRouter({ workers: 1 });
    // Claimed and released with no socket on the way: the room the sweep
    // did NOT end is placed as usual on the next socket.
    expect(harness.router.claimForEnding('kept')).toBe(true);
    harness.router.releaseEnding('kept');
    const ann = await join('kept', 'ticket-ann');
    await until(() => ann.messages.length > 0, 'a welcome');
    expect(ann.messages[0]?.type).toBe('welcome');
    // Now a worker holds it, and the sweep may not have it.
    expect(harness.router.holds('kept')).toBe(true);
    expect(harness.router.claimForEnding('kept')).toBe(false);
  });
});

describe('compression is off unless the operator turns it on — #780 criterion 5, ruling Q16', () => {
  it('answers a client that offers permessage-deflate with no extension by default', async () => {
    harness = await startRouter({ workers: 1 });
    const client = await join('quiet', undefined);
    expect(client.extensions).toBeUndefined();
  });

  it('accepts it when the operator enables it', async () => {
    harness = await startRouter({
      workers: 1,
      worker: { compression: true, maxBufferedBytes: 256 * 1024, pingIntervalMs: 0 },
    });
    const client = await join('squeezed', undefined);
    expect(client.extensions).toMatch(/^permessage-deflate/);
  });
});

describe('what a worker is handed of the upgrade request — #3749', () => {
  /** An address from the documentation range (RFC 5737): no real client's. */
  const ADDRESS = '203.0.113.77';

  it('keeps only the headers the handshake reads', () => {
    expect(
      handshakeHeaders({
        host: 'ride.example',
        upgrade: 'websocket',
        connection: 'Upgrade',
        'sec-websocket-key': 'k',
        'sec-websocket-version': '13',
        'x-forwarded-for': ADDRESS,
        'cf-connecting-ip': ADDRESS,
        cookie: 'c',
      }),
    ).toEqual({
      upgrade: 'websocket',
      connection: 'Upgrade',
      'sec-websocket-key': 'k',
      'sec-websocket-version': '13',
    });
  });

  it('hands a worker no client-address header through the router, and no log line of the run names it', async () => {
    const lines: string[] = [];
    const written = [vi.spyOn(process.stdout, 'write'), vi.spyOn(process.stderr, 'write')];
    try {
      harness = await startRouter({
        workers: 1,
        workerModule: fileURLToPath(new URL('./header-echo-worker-testing.ts', import.meta.url)),
        event: (event, detail) => {
          logEvent((line) => lines.push(line), event, detail);
        },
      });
      const socket = new WebSocket(`${harness.url}/v1/rooms/echo/socket`, {
        headers: { 'x-forwarded-for': ADDRESS, 'cf-connecting-ip': ADDRESS, 'x-real-ip': ADDRESS },
      });
      socket.on('error', () => undefined);
      const received = await new Promise<string>((done) => {
        socket.once('message', (data) => done((data as Buffer).toString('utf8')));
      });
      socket.terminate();
      const headers = JSON.parse(received) as Record<string, string>;
      expect(headers['sec-websocket-key']).toBeDefined();
      for (const name of Object.keys(headers)) expect(HANDSHAKE_HEADERS).toContain(name);
      expect(received).not.toContain(ADDRESS);
      const logged = [
        ...lines,
        ...written.flatMap((spy) => spy.mock.calls.map((call) => String(call[0]))),
      ];
      for (const line of logged) expect(line).not.toContain(ADDRESS);
    } finally {
      for (const spy of written) spy.mockRestore();
    }
  });
});

describe('an instance’s ceilings, through the router and its workers — #3749', () => {
  const refusedFull = async (client: RoomClient) => {
    expect(await client.closed).toEqual({ code: 4007, reason: 'instance-full' });
    expect(client.messages).toEqual([{ type: 'refuse', reason: 'instance-full' }]);
  };

  it('seats no more riders than the ceiling over two workers, however many say hello at once', async () => {
    harness = await startRouter({ workers: 2, ceilings: { seated: 3 } });
    const riders = await Promise.all(
      Array.from({ length: 6 }, (_, i) => join(`seat-${String(i)}`, `ticket-r${String(i)}`)),
    );
    await until(() => riders.every((r) => r.messages.length > 0), 'every answer', WAIT_MS);
    expect(riders.filter(welcomed)).toHaveLength(3);
    const refused = riders.filter((r) => !welcomed(r));
    expect(refused).toHaveLength(3);
    for (const client of refused) await refusedFull(client);
    // A worker tells the router its seats over IPC in the same turn it writes
    // the welcome to the rider's socket, and the rider can read the welcome
    // first (#3969). Each worker reads its messages in order, so once both
    // have answered this the router has read every seats report sent before.
    await harness.router.metrics();
    expect(harness.router.counts().seated).toBe(3);
  });

  it('starts no room past the rooms ceiling, and still seats a rider in a room that is running', async () => {
    harness = await startRouter({ workers: 1, ceilings: { rooms: 1 } });
    const ann = await join('first', 'ticket-ann');
    await until(() => welcomed(ann), 'ann’s welcome', WAIT_MS);
    expect(harness.router.roomsFull()).toBe(true);
    await refusedFull(await join('second', 'ticket-bob'));
    expect(harness.router.holds('second')).toBe(false);
    const cat = await join('first', 'ticket-cat');
    await until(() => welcomed(cat), 'cat’s welcome', WAIT_MS);
    expect(harness.router.refusals()).toEqual({ 'instance-full': 1 });
  });

  it('refuses a socket past the socket ceiling, and still lets a dropped rider back into the seat they hold', async () => {
    harness = await startRouter({ workers: 1, ceilings: { sockets: 2 } });
    const ann = await join('full', 'ticket-ann');
    const bob = await join('full', 'ticket-bob');
    await until(() => welcomed(ann) && welcomed(bob), 'both welcomes', WAIT_MS);
    await refusedFull(await join('full', 'ticket-cat'));
    // With no seat held, a socket past the ceiling is refused before any hello.
    await refusedFull(await join('full', undefined));
    // Ann drops: her seat is held, and her socket's place is free.
    ann.socket.terminate();
    await until(() => harness?.router.counts().sockets === 1, 'ann’s socket to go', WAIT_MS);
    expect(harness.router.counts().seated).toBe(2);
    // A socket that says nothing takes that place: the ceiling is reached again…
    await join('full', undefined);
    expect(harness.router.counts().sockets).toBe(2);
    // …and a new rider past it is refused at hello, on probation…
    await refusedFull(await join('full', 'ticket-dee'));
    await until(() => harness?.router.counts().sockets === 2, 'dee’s socket to go', WAIT_MS);
    // …while Ann, past it too, gets her own seat back.
    const annAgain = await join('full', 'ticket-ann');
    await until(() => annAgain.messages.length > 0, 'ann’s answer', WAIT_MS);
    expect(annAgain.messages[0]).toMatchObject({ type: 'welcome', riderId: 0 });
  });
});

describe('the counts give back what they took — #3749’s review', () => {
  const worker = (name: string) => fileURLToPath(new URL(`./${name}`, import.meta.url));

  it('gives a room back to the rooms ceiling when its worker declined the first socket’s handshake', async () => {
    harness = await startRouter({ workers: 1, ceilings: { rooms: 1 } });
    const declined = silentPeer(`${harness.url}/v1/rooms/first/socket`, null);
    expect(await declined.upgraded).toBe(false);
    await until(() => harness?.router.counts().rooms === 0, 'the room given back', WAIT_MS);
    expect(harness.router.counts()).toEqual({ sockets: 0, rooms: 0, seated: 0 });
    expect(harness.router.holds('first')).toBe(false);
    const ann = await join('second', 'ticket-ann');
    await until(() => welcomed(ann), 'ann’s welcome in the next room', WAIT_MS);
  });

  it('gives a room back to the rooms ceiling when its worker could not build it from its plan', async () => {
    harness = await startRouter({
      workers: 1,
      ceilings: { rooms: 1 },
      lookup: (roomId) =>
        Promise.resolve({
          kind: 'open',
          plan: roomId === 'broken' ? ridePlan(roomId, { grades: [[5, 0]] }) : ridePlan(roomId),
        }),
    });
    await expect(join('broken', 'ticket-ann')).rejects.toThrow();
    await until(() => harness?.router.counts().rooms === 0, 'the room given back', WAIT_MS);
    const bob = await join('second', 'ticket-bob');
    await until(() => welcomed(bob), 'bob’s welcome in the next room', WAIT_MS);
  });

  it('uncounts a socket whose hand-over to its worker failed, and answers it 503', async () => {
    harness = await startRouter({
      workers: 1,
      respawn: false,
      ceilings: { sockets: 5 },
      workerModule: worker('handoff-fails-worker-testing.ts'),
    });
    const pid = harness.router.workers()[0]?.pid;
    try {
      // Only once this process has seen the channel close does a hand-over fail
      // at once; before that it is written into a pipe nobody reads.
      await until(
        () => harness?.router.workers()[0]?.connected === false,
        'the worker’s channel to close',
        WAIT_MS,
      );
      await expect(join('lost', 'ticket-ann')).rejects.toThrow('upgrade answered 503');
      await until(() => harness?.router.counts().sockets === 0, 'the socket uncounted', WAIT_MS);
    } finally {
      if (pid !== undefined) process.kill(pid, 'SIGKILL');
    }
  });

  it('answers a socket waiting on a worker that dies before it is ready, and uncounts it', async () => {
    const router = new RoomRouter({
      workers: 1,
      respawn: false,
      ceilings: { sockets: 5 },
      workerModule: worker('dies-unready-worker-testing.ts'),
      worker: { compression: false, maxBufferedBytes: 256 * 1024, pingIntervalMs: 0 },
      lookup: (roomId) => Promise.resolve({ kind: 'open', plan: ridePlan(roomId) }),
      admit: () => undefined,
    });
    const started = router.start();
    const server = createServer();
    server.on('upgrade', (request, socket, head) => {
      if (!router.upgrade(request, socket, head)) socket.destroy();
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const { port } = server.address() as AddressInfo;
    try {
      const waiting = joinRoom(`ws://127.0.0.1:${String(port)}`, 'early', 'ticket-ann');
      await until(() => router.counts().sockets === 1, 'the socket waiting', WAIT_MS);
      await expect(waiting).rejects.toThrow('upgrade answered 503');
      expect(router.counts().sockets).toBe(0);
      await started;
    } finally {
      await router.stop(500);
      server.closeAllConnections();
      await new Promise<void>((done) => server.close(() => done()));
    }
  });
});

describe('a rider rejoining a held seat past the socket ceiling — #3749’s review, #3770, #3793', () => {
  /**
   * Ann and Bob seated under a socket ceiling of 2, Ann dropped, and two
   * sockets that say nothing in her freed place and the one probation place
   * her held seat opens. The router's clock is the test's.
   */
  async function heldSeatWithSquatter(options: Partial<RouterOptions> = {}) {
    const clock = { now: 0 };
    harness = await startRouter({
      workers: 1,
      ceilings: { sockets: 2 },
      probationMinAgeMs: 1_000,
      now: () => clock.now,
      ...options,
    });
    const ann = await join('held', 'ticket-ann');
    const bob = await join('held', 'ticket-bob');
    await until(() => welcomed(ann) && welcomed(bob), 'both welcomes', WAIT_MS);
    ann.socket.terminate();
    await until(() => harness?.router.counts().sockets === 1, 'ann’s socket to go', WAIT_MS);
    await join('held', undefined);
    const squatter = await join('held', undefined);
    expect(harness.router.counts().sockets).toBe(3);
    return { clock, squatter };
  }

  it('evicts a silent socket from the probation place, so the seat’s owner gets back in', async () => {
    const { clock, squatter } = await heldSeatWithSquatter();
    clock.now = 1_000;
    // Ann comes back: the oldest silent probation socket is evicted for her.
    const annAgain = await join('held', 'ticket-ann');
    await until(() => annAgain.messages.length > 0, 'ann’s answer', WAIT_MS);
    expect(annAgain.messages[0]).toMatchObject({ type: 'welcome', riderId: 0 });
    expect(await squatter.closed).toEqual({ code: 4007, reason: 'instance-full' });
    expect(squatter.messages).toEqual([{ type: 'refuse', reason: 'instance-full' }]);
  });

  it('evicts no probation socket younger than the minimum age: the newcomer is refused instead — #3770', async () => {
    const { clock, squatter } = await heldSeatWithSquatter();
    clock.now = 999;
    const early = await join('held', 'ticket-ann');
    // Waited for as a message, whichever it is: were the young socket evicted
    // for her she would be welcomed, and this fails here and says so.
    expect(await firstMessage(early, 'the early rejoin’s answer')).toEqual(INSTANCE_FULL);
    expect(await early.closed).toEqual({ code: 4007, reason: 'instance-full' });
    expect(early.messages).toEqual([INSTANCE_FULL]);
    // The young socket kept its place, and still holds it once it is old enough
    // for the next newcomer to take.
    expect(harness?.router.counts().sockets).toBe(3);
    clock.now = 1_000;
    const annAgain = await join('held', 'ticket-ann');
    await until(() => annAgain.messages.length > 0, 'ann’s answer', WAIT_MS);
    expect(annAgain.messages[0]).toMatchObject({ type: 'welcome', riderId: 0 });
    expect(await squatter.closed).toEqual({ code: 4007, reason: 'instance-full' });
  });

  it('evicts nobody for a socket to a room that does not exist, or is over — #3770', async () => {
    const { clock, squatter } = await heldSeatWithSquatter({
      lookup: (roomId) =>
        Promise.resolve(
          roomId === 'nowhere'
            ? { kind: 'unknown' }
            : roomId === 'over'
              ? { kind: 'ended' }
              : { kind: 'open', plan: ridePlan(roomId) },
        ),
    });
    clock.now = 1_000;
    await expect(join('nowhere', undefined)).rejects.toThrow('upgrade answered 404');
    const over = await join('over', undefined);
    expect(await over.closed).toEqual({ code: 4005, reason: 'room-closed' });
    expect(harness?.router.counts().sockets).toBe(3);
    expect(harness?.router.refusals()).toEqual({});
    // The squatter was evictable all along: the next real join takes its place.
    const annAgain = await join('held', 'ticket-ann');
    await until(() => annAgain.messages.length > 0, 'ann’s answer', WAIT_MS);
    expect(annAgain.messages[0]).toMatchObject({ type: 'welcome', riderId: 0 });
    expect(await squatter.closed).toEqual({ code: 4007, reason: 'instance-full' });
  });

  it('lets the seat’s owner in at once against a stranger who takes the probation place again each time it comes of age — #3793', async () => {
    const { clock, squatter: first } = await heldSeatWithSquatter({ rejoiner: rejoinerByTable });
    let squatter = first;
    for (let round = 1; round <= 4; round += 1) {
      // The stranger's next socket arrives the moment the last one may be evicted…
      clock.now = round * 1_000;
      const next = await join('held', undefined);
      expect(await firstMessage(squatter, 'the last squatter evicted')).toEqual(INSTANCE_FULL);
      squatter = next;
      // …so a rejoin with no token finds a place too young to take, every
      // round: the probe of #3792's review, which kept the owner out.
      const unknown = await join('held', 'ticket-ann');
      expect(await firstMessage(unknown, 'the rejoin with no token')).toEqual(INSTANCE_FULL);
    }
    // With her ticket's rejoin token she is known before her hello: the
    // stranger's place goes to her, young as it is.
    const annAgain = await join('held', 'ticket-ann', true, tokenOf('ann'));
    expect(await firstMessage(annAgain, 'ann’s answer')).toMatchObject({
      type: 'welcome',
      riderId: 0,
    });
    expect(await firstMessage(squatter, 'the squatter evicted for her')).toEqual(INSTANCE_FULL);
  });

  it('never evicts a known rejoiner’s place for a stranger, however old it is — #3793', async () => {
    const { clock, squatter } = await heldSeatWithSquatter({ rejoiner: rejoinerByTable });
    // Ann's socket is known by its token, and has not said hello yet.
    const ann = await join('held', undefined, true, tokenOf('ann'));
    expect(await firstMessage(squatter, 'the squatter evicted')).toEqual(INSTANCE_FULL);
    // The squatter's refusal reaches it before its worker reports the socket
    // closed, so the router uncounts it later still: waited for here, so the
    // count below is Bob's, the first probation socket's and Ann's alone (#3936).
    await until(() => harness?.router.counts().sockets === 3, 'the squatter to go', WAIT_MS);
    clock.now = 60_000;
    const stranger = await join('held', undefined);
    expect(await firstMessage(stranger, 'the stranger’s answer')).toEqual(INSTANCE_FULL);
    expect(ann.messages).toEqual([]);
    ann.socket.send(helloText('ticket-ann'));
    expect(await firstMessage(ann, 'ann’s answer')).toMatchObject({ type: 'welcome', riderId: 0 });
    expect(harness?.router.counts().sockets).toBe(3);
  });

  it('takes a token that proves no held seat in the room for a stranger’s — #3793', async () => {
    const asked: string[] = [];
    const { squatter } = await heldSeatWithSquatter({
      // A book that would call any token it does not know Ann's: only a token
      // that is never looked up, or an athlete with no held seat, is refused.
      rejoiner: (roomId, token) => {
        asked.push(token);
        return rejoinerByTable(roomId, token) ?? 'ann';
      },
    });
    const malformed = ['short', 'rejoin.token.of.ann!', 'rejoin token of ann', 'x'.repeat(129)];
    const provingNothing = [
      // Bob is seated and connected: he holds no seat he could be coming back to.
      tokenOf('bob'),
      // Cat has a ticket for the room and no seat in it.
      tokenOf('cat'),
      ...malformed,
    ];
    for (const token of provingNothing) {
      const client = await join('held', undefined, true, token);
      expect(await firstMessage(client, `the answer to ${token}`), token).toEqual(INSTANCE_FULL);
    }
    // No malformed token reached the book, and the young squatter kept its place.
    expect(asked).toEqual([tokenOf('bob'), tokenOf('cat')]);
    expect(squatter.messages).toEqual([]);
    expect(harness?.router.refusals()).toEqual({ 'instance-full': provingNothing.length });
    const annAgain = await join('held', 'ticket-ann', true, tokenOf('ann'));
    expect(await firstMessage(annAgain, 'ann’s answer')).toMatchObject({
      type: 'welcome',
      riderId: 0,
    });
  });

  it('gives one held seat one known place: a rider’s second socket takes the place of their first — #3793', async () => {
    const { squatter } = await heldSeatWithSquatter({ rejoiner: rejoinerByTable });
    const first = await join('held', undefined, true, tokenOf('ann'));
    expect(await firstMessage(squatter, 'the squatter evicted')).toEqual(INSTANCE_FULL);
    // The one place her held seat opens is her own first socket's: it goes,
    // rather than her second socket being refused for want of a stranger's.
    const second = await join('held', 'ticket-ann', true, tokenOf('ann'));
    expect(await firstMessage(second, 'her second socket’s answer')).toMatchObject({
      type: 'welcome',
      riderId: 0,
    });
    expect(await firstMessage(first, 'her first socket let go')).toEqual(INSTANCE_FULL);
    await until(() => harness?.router.counts().sockets === 3, 'her first socket to go', WAIT_MS);
  });

  /**
   * Ann and Bob seated under a socket ceiling of 2, both dropped — two seats
   * held, so two probation places — and two sockets that say nothing in the
   * places they left. The router's clock is the test's.
   */
  async function twoHeldSeats(options: Partial<RouterOptions> = {}) {
    const clock = { now: 0 };
    harness = await startRouter({
      workers: 1,
      ceilings: { sockets: 2 },
      probationMinAgeMs: 1_000,
      now: () => clock.now,
      rejoiner: rejoinerByTable,
      ...options,
    });
    const ann = await join('held', 'ticket-ann');
    const bob = await join('held', 'ticket-bob');
    await until(() => welcomed(ann) && welcomed(bob), 'both welcomes', WAIT_MS);
    ann.socket.terminate();
    bob.socket.terminate();
    await until(() => harness?.router.counts().sockets === 0, 'both sockets to go', WAIT_MS);
    await join('held', undefined);
    await join('held', undefined);
    return { clock, router: harness.router };
  }

  it('does not keep a parked token socket’s place known once its rider is seated again: the next rejoiner takes it — #3810’s review', async () => {
    const { router } = await twoHeldSeats();
    // Ann parks a socket with her token and says nothing: a known place.
    const parked = await join('held', undefined, true, tokenOf('ann'));
    // She takes her seat back on a second socket, with no token: her seat is
    // no longer held, so one seat is held (Bob's) and one place is taken — by
    // a socket that was known by a seat nobody holds any more.
    const annSeated = await join('held', 'ticket-ann');
    expect(await firstMessage(annSeated, 'ann’s answer')).toMatchObject({
      type: 'welcome',
      riderId: 0,
    });
    await router.metrics();
    expect(parked.messages).toEqual([]);
    // Bob comes back in the same instant, with his token. The parked socket
    // is a stranger's now: it goes for him, young as it is.
    const bobAgain = await join('held', 'ticket-bob', true, tokenOf('bob'));
    expect(await firstMessage(bobAgain, 'bob’s answer')).toMatchObject({
      type: 'welcome',
      riderId: 1,
    });
    expect(await firstMessage(parked, 'the parked socket let go')).toEqual(INSTANCE_FULL);
  });

  it('asks again whether a socket’s own seat is still held when it takes its place late — #3810’s review', async () => {
    // Ann's first token socket waits in its lookup; every other lookup answers.
    let release: (() => void) | undefined;
    let gateNext = false;
    const { clock, router } = await twoHeldSeats({
      lookup: async (roomId) => {
        if (gateNext) {
          gateNext = false;
          await new Promise<void>((done) => {
            release = done;
          });
        }
        return { kind: 'open', plan: ridePlan(roomId) };
      },
    });
    // Two strangers take both probation places.
    const first = await join('held', undefined);
    const second = await join('held', undefined);
    // Known by her token when it is read, and made to wait for its place.
    gateNext = true;
    const waiting = joinRoom(harness?.url ?? '', 'held', undefined, {
      perMessageDeflate: true,
      rejoinToken: tokenOf('ann'),
    });
    await until(() => release !== undefined, 'her first socket in its lookup', WAIT_MS);
    // Meanwhile she is seated on another socket: her seat is not held now.
    const annSeated = await join('held', 'ticket-ann', true, tokenOf('ann'));
    expect(await firstMessage(annSeated, 'ann’s answer')).toMatchObject({
      type: 'welcome',
      riderId: 0,
    });
    expect(await firstMessage(first, 'the oldest stranger let go for her')).toEqual(INSTANCE_FULL);
    await first.closed;
    await router.metrics();
    // A second later a new stranger has the one place Bob's held seat opens.
    clock.now = 1_000;
    const before = router.counts().sockets;
    second.socket.terminate();
    await until(() => router.counts().sockets === before - 1, 'the other stranger to go', WAIT_MS);
    const young = await join('held', undefined);
    // Her waiting socket takes its place now. Its token named a seat that was
    // held when it was read and is not any more: it is a stranger's, and the
    // young socket is not let go for it.
    release?.();
    const late = await waiting;
    clients.push(late);
    expect(await firstMessage(late, 'the late socket’s answer')).toEqual(INSTANCE_FULL);
    expect(young.messages).toEqual([]);
  });

  it('lets a held seat’s rider take a stranger’s young place once per minimum age, not each time she reopens — #3810’s review', async () => {
    const { clock, router } = await twoHeldSeats();
    // Two sockets with no token, as an app from before the token opens them,
    // in the round trip before their hellos.
    const older = await join('held', undefined);
    const newer = await join('held', undefined);
    // Ann's token socket takes the older one's place at age 0: once.
    const once = await join('held', undefined, true, tokenOf('ann'));
    expect(await firstMessage(older, 'the older socket let go')).toEqual(INSTANCE_FULL);
    await older.closed;
    // She closes it, a socket with no token takes the place again, and she
    // opens another: inside the minimum age it is refused, and evicts nobody.
    once.socket.terminate();
    await until(() => router.counts().sockets === 3, 'her socket to go', WAIT_MS);
    const again = await join('held', undefined);
    clock.now = 999;
    const twice = await join('held', undefined, true, tokenOf('ann'));
    expect(await firstMessage(twice, 'her second token socket’s answer')).toEqual(INSTANCE_FULL);
    expect(newer.messages).toEqual([]);
    expect(again.messages).toEqual([]);
    // Bob has taken no young place: his token still does, in the same instant.
    const bob = await join('held', 'ticket-bob', true, tokenOf('bob'));
    expect(await firstMessage(bob, 'bob’s answer')).toMatchObject({ type: 'welcome', riderId: 1 });
    expect(await firstMessage(newer, 'the newer socket let go for bob')).toEqual(INSTANCE_FULL);
    await router.metrics();
    // A minimum age after her first, hers does again — from a place taken
    // this instant, so it is the token and not the place's age that takes it.
    clock.now = 1_000;
    again.socket.terminate();
    await until(() => router.counts().sockets === 3, 'the last stranger to go', WAIT_MS);
    const fresh = await join('held', undefined);
    const annAgain = await join('held', 'ticket-ann', true, tokenOf('ann'));
    expect(await firstMessage(annAgain, 'ann’s answer')).toMatchObject({
      type: 'welcome',
      riderId: 0,
    });
    expect(await firstMessage(fresh, 'the fresh socket let go for her')).toEqual(INSTANCE_FULL);
  });

  it('refuses a socket past the ceiling for a room no worker holds, and places no room for it — #3793', async () => {
    const { clock, squatter } = await heldSeatWithSquatter();
    clock.now = 1_000;
    // Every probation place is taken, and the squatter is old enough to evict:
    // a socket for a room nobody is in has no seat to come back to there.
    const elsewhere = await join('elsewhere', undefined);
    expect(await firstMessage(elsewhere, 'the answer for a room not running')).toEqual(
      INSTANCE_FULL,
    );
    expect(harness?.router.counts()).toMatchObject({ sockets: 3, rooms: 1 });
    expect(harness?.router.holds('elsewhere')).toBe(false);
    expect(squatter.messages).toEqual([]);
    // The same with a probation place free, which is then given back: the
    // squatter leaves, and the next socket for the held room still has it.
    squatter.socket.terminate();
    await until(() => harness?.router.counts().sockets === 2, 'the squatter to go', WAIT_MS);
    const again = await join('elsewhere', undefined);
    expect(await firstMessage(again, 'the answer with a place free')).toEqual(INSTANCE_FULL);
    expect(harness?.router.counts()).toMatchObject({ sockets: 2, rooms: 1 });
    const annAgain = await join('held', 'ticket-ann');
    expect(await firstMessage(annAgain, 'ann’s answer')).toMatchObject({
      type: 'welcome',
      riderId: 0,
    });
  });

  it('frees a seated rider’s probation place at once, so the next rejoiner is not made to wait for it — #3793', async () => {
    const clock = { now: 0 };
    harness = await startRouter({
      workers: 1,
      ceilings: { sockets: 2 },
      probationMinAgeMs: 1_000,
      now: () => clock.now,
    });
    const ann = await join('held', 'ticket-ann');
    const bob = await join('held', 'ticket-bob');
    await until(() => welcomed(ann) && welcomed(bob), 'both welcomes', WAIT_MS);
    // Both drop, and two sockets that say nothing fill the ceiling.
    ann.socket.terminate();
    bob.socket.terminate();
    await until(() => harness?.router.counts().sockets === 0, 'both sockets to go', WAIT_MS);
    await join('held', undefined);
    await join('held', undefined);
    const annAgain = await join('held', 'ticket-ann');
    expect(await firstMessage(annAgain, 'ann’s answer')).toMatchObject({
      type: 'welcome',
      riderId: 0,
    });
    // The worker's messages are read in order: once it has answered this,
    // the router has heard that Ann is seated and one seat is held, not two.
    await harness.router.metrics();
    // Bob comes back in the same instant. One seat is held and Ann's place
    // would fill its one probation place, far too young to evict.
    const bobAgain = await join('held', 'ticket-bob');
    expect(await firstMessage(bobAgain, 'bob’s answer')).toMatchObject({
      type: 'welcome',
      riderId: 1,
    });
    expect(harness.router.refusals()).toEqual({});
  });
});

describe('a place freed by an eviction is not lost with its socket — #3793', () => {
  const settings = { compression: false, maxBufferedBytes: 256 * 1024, pingIntervalMs: 0 };
  const home = roomOn(0);
  const away = roomOn(1);

  it('evicts nobody for a socket answered 503 because its worker died before it was ready', async () => {
    const clock = { now: 0 };
    const admit = admitByTable();
    // Worker 0 is real; worker 1 never says it is ready.
    const router = new RoomRouter({
      workers: 2,
      respawn: false,
      ceilings: { sockets: 3 },
      probationMinAgeMs: 1_000,
      now: () => clock.now,
      workerModule: fixture('second-unready-worker-testing.ts'),
      worker: settings,
      lookup: (roomId) => Promise.resolve({ kind: 'open', plan: ridePlan(roomId) }),
      admit: (_roomId, ticket) => admit(ticket),
    });
    const started = router.start();
    const server = createServer();
    server.on('upgrade', (request, socket, head) => {
      if (!router.upgrade(request, socket, head)) socket.destroy();
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const url = `ws://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
    const answer = (joining: Promise<RoomClient>): Promise<string> =>
      joining.then(
        (client) => {
          clients.push(client);
          return 'opened';
        },
        (error: unknown) => (error as Error).message,
      );
    const here = async (ticket: string | undefined) => {
      const client = await joinRoom(url, home, ticket);
      clients.push(client);
      return client;
    };
    try {
      // The other room's first socket places it on worker 1, and waits there.
      const early = answer(joinRoom(url, away, undefined));
      await until(() => router.counts().sockets === 1, 'the first socket waiting', WAIT_MS);
      const ann = await here('ticket-ann');
      const bob = await here('ticket-bob');
      await until(() => welcomed(ann) && welcomed(bob), 'both welcomes', WAIT_MS);
      ann.socket.terminate();
      await until(() => router.counts().sockets === 2, 'ann’s socket to go', WAIT_MS);
      await here(undefined);
      const squatter = await here(undefined);
      expect(router.counts().sockets).toBe(4);
      clock.now = 1_000;
      // Past the ceiling with the one probation place taken: this socket
      // needs the squatter's place, and its worker is not ready.
      const late = answer(joinRoom(url, away, undefined));
      await until(() => router.counts().sockets === 5, 'the late socket waiting', WAIT_MS);
      const pid = router.workers()[1]?.pid;
      if (pid === undefined) throw new Error('no second worker');
      process.kill(pid, 'SIGKILL');
      expect(await early).toBe('upgrade answered 503');
      expect(await late).toBe('upgrade answered 503');
      await started;
      expect(router.counts().sockets).toBe(3);
      expect(router.refusals()).toEqual({});
      // The squatter was asked to leave by nobody: worker 0 has evicted no
      // socket by the time it answers this, which it reads after any eviction.
      const [metrics] = await router.metrics();
      expect(metrics?.refusals).toEqual({});
      expect(squatter.messages).toEqual([]);
      // It was evictable all along: the seat's owner takes its place.
      const annAgain = await here('ticket-ann');
      expect(await firstMessage(annAgain, 'ann’s answer')).toMatchObject({
        type: 'welcome',
        riderId: 0,
      });
      expect(await firstMessage(squatter, 'the squatter evicted for ann')).toEqual(INSTANCE_FULL);
    } finally {
      for (const client of clients.splice(0)) client.socket.terminate();
      await router.stop(500);
      server.closeAllConnections();
      await new Promise<void>((done) => server.close(() => done()));
    }
  });

  it('gives back a place taken late when the hand-over of its socket fails', async () => {
    const clock = { now: 0 };
    // Worker 0 is real; worker 1 is ready, alive, and takes no socket.
    harness = await startRouter({
      workers: 2,
      respawn: false,
      ceilings: { sockets: 2 },
      probationMinAgeMs: 1_000,
      now: () => clock.now,
      workerModule: fixture('second-handoff-fails-worker-testing.ts'),
    });
    const { router } = harness;
    const pid = router.workers()[1]?.pid;
    try {
      await until(
        () => router.workers()[1]?.connected === false,
        'the second worker’s channel to close',
        WAIT_MS,
      );
      // A first socket leaves the other room placed on worker 1, held by nobody.
      await expect(join(away, undefined)).rejects.toThrow('upgrade answered 503');
      await until(() => router.counts().sockets === 0, 'the first socket uncounted', WAIT_MS);
      const ann = await join(home, 'ticket-ann');
      const bob = await join(home, 'ticket-bob');
      await until(() => welcomed(ann) && welcomed(bob), 'both welcomes', WAIT_MS);
      ann.socket.terminate();
      await until(() => router.counts().sockets === 1, 'ann’s socket to go', WAIT_MS);
      await join(home, undefined);
      const squatter = await join(home, undefined);
      expect(router.counts().sockets).toBe(3);
      clock.now = 1_000;
      // This socket takes the squatter's place late, and is then not handed on.
      await expect(join(away, undefined)).rejects.toThrow('upgrade answered 503');
      expect(await firstMessage(squatter, 'the squatter evicted')).toEqual(INSTANCE_FULL);
      await until(() => router.counts().sockets === 2, 'both sockets uncounted', WAIT_MS);
      // In the same instant Ann comes back. Were that place still taken it
      // would be far too young to evict, and she would be refused.
      const annAgain = await join(home, 'ticket-ann');
      expect(await firstMessage(annAgain, 'ann’s answer')).toMatchObject({
        type: 'welcome',
        riderId: 0,
      });
    } finally {
      if (pid !== undefined) process.kill(pid, 'SIGKILL');
    }
  });
});

describe('a socket that waited for an eviction is counted once, not against itself — #3770', () => {
  /**
   * A router whose lookups can be held: after `hold()`, each lookup waits for
   * the test to answer it through `answers`. Ann and Bob are seated.
   */
  async function gatedRouter(sockets: number) {
    const clock = { now: 0 };
    const answers: Array<(lookup: RoomLookup) => void> = [];
    let gated = false;
    harness = await startRouter({
      workers: 1,
      ceilings: { sockets },
      probationMinAgeMs: 1_000,
      now: () => clock.now,
      lookup: (roomId) =>
        gated
          ? new Promise<RoomLookup>((resolve) => answers.push(resolve))
          : Promise.resolve({ kind: 'open', plan: ridePlan(roomId) }),
    });
    const ann = await join('held', 'ticket-ann');
    const bob = await join('held', 'ticket-bob');
    await until(() => welcomed(ann) && welcomed(bob), 'both welcomes', WAIT_MS);
    return {
      clock,
      answers,
      ann,
      hold: () => {
        gated = true;
      },
    };
  }

  it('evicts the oldest probation socket when the others are exactly at the ceiling', async () => {
    const { clock, answers, ann, hold } = await gatedRouter(2);
    ann.socket.terminate();
    await until(() => harness?.router.counts().sockets === 1, 'ann’s socket to go', WAIT_MS);
    const regular = await join('held', undefined);
    const squatter = await join('held', undefined);
    expect(harness?.router.counts().sockets).toBe(3);
    hold();
    clock.now = 1_000;
    // Ann returns over the ceiling: her lookup waits for the eviction she needs.
    const joining = join('held', 'ticket-ann');
    await until(() => answers.length === 1, 'the lookup to begin', WAIT_MS);
    // A regular place is freed, but the others (Bob and the squatter) still
    // reach the ceiling exactly: she must still evict.
    regular.socket.terminate();
    await until(() => harness?.router.counts().sockets === 3, 'the regular socket to go', WAIT_MS);
    answers[0]?.({ kind: 'open', plan: ridePlan('held') });
    const annAgain = await joining;
    await until(() => annAgain.messages.length > 0, 'ann’s answer', WAIT_MS);
    expect(annAgain.messages[0]).toMatchObject({ type: 'welcome', riderId: 0 });
    expect(await squatter.closed).toEqual({ code: 4007, reason: 'instance-full' });
  });

  it('takes a regular place that opened during its lookup, and evicts nobody for it', async () => {
    const { clock, answers, ann, hold } = await gatedRouter(3);
    const first = await join('held', undefined);
    ann.socket.terminate();
    await until(() => harness?.router.counts().sockets === 2, 'ann’s socket to go', WAIT_MS);
    const second = await join('held', undefined);
    const squatter = await join('held', undefined);
    expect(harness?.router.counts().sockets).toBe(4);
    hold();
    clock.now = 1_000;
    const joining = join('held', 'ticket-ann');
    await until(() => answers.length === 1, 'the lookup to begin', WAIT_MS);
    // Two regular places are freed during the lookup: the others (Bob and the
    // squatter) leave one place under the ceiling for her.
    first.socket.terminate();
    second.socket.terminate();
    await until(() => harness?.router.counts().sockets === 3, 'both sockets to go', WAIT_MS);
    answers[0]?.({ kind: 'open', plan: ridePlan('held') });
    const annAgain = await joining;
    await until(() => annAgain.messages.length > 0, 'ann’s answer', WAIT_MS);
    expect(annAgain.messages[0]).toMatchObject({ type: 'welcome', riderId: 0 });
    // The squatter was not evicted for a place that was free.
    expect(squatter.socket.readyState).toBe(WebSocket.OPEN);
    expect(squatter.messages).toEqual([]);
    expect(harness?.router.counts().sockets).toBe(3);
  });
});

describe('the socket ceiling is asked before the room is looked up — #3749’s review', () => {
  it('refuses a socket past the socket ceiling without a lookup', async () => {
    let lookups = 0;
    harness = await startRouter({
      workers: 1,
      ceilings: { sockets: 1 },
      lookup: (roomId) => {
        lookups += 1;
        return Promise.resolve({ kind: 'open', plan: ridePlan(roomId) });
      },
    });
    const ann = await join('one', 'ticket-ann');
    await until(() => welcomed(ann), 'ann’s welcome', WAIT_MS);
    const late = await join('one', 'ticket-bob');
    expect(await late.closed).toEqual({ code: 4007, reason: 'instance-full' });
    expect(lookups).toBe(1);
  });
});

describe('a socket the room closes is let go even when its peer never answers — #3749’s review', () => {
  it('cuts off a refused peer that ignores the close, within the refusal’s grace', async () => {
    harness = await startRouter({ workers: 1, ceilings: { rooms: 1 } });
    const ann = await join('first', 'ticket-ann');
    await until(() => welcomed(ann), 'ann’s welcome', WAIT_MS);
    const peer = silentPeer(`${harness.url}/v1/rooms/second/socket`);
    expect(await peer.upgraded).toBe(true);
    let gone = false;
    void peer.closed.then(() => {
      gone = true;
    });
    await until(() => gone, 'the refused peer to be cut off', WAIT_MS);
  });
});

describe('protocol versions 5 and 6, side by side — the owner’s ruling of 2026-12-05', () => {
  it('seats a version-5 and a version-6 client, and refuses each instance-full in the words it can read', async () => {
    harness = await startRouter({ workers: 1, ceilings: { seated: 2 } });
    const five = await join('mixed', undefined);
    five.socket.send(helloText('ticket-ann', { protocol: 5 }));
    await until(() => welcomed(five), 'the version-5 welcome', WAIT_MS);
    const six = await join('mixed', 'ticket-bob');
    await until(() => welcomed(six), 'the version-6 welcome', WAIT_MS);
    const lateFive = await join('mixed', undefined);
    lateFive.socket.send(helloText('ticket-cat', { protocol: 5 }));
    expect(await lateFive.closed).toEqual({ code: 4007, reason: 'instance-full' });
    expect(lateFive.messages).toEqual([]);
    const lateSix = await join('mixed', 'ticket-dee');
    expect(await lateSix.closed).toEqual({ code: 4007, reason: 'instance-full' });
    expect(lateSix.messages).toEqual([{ type: 'refuse', reason: 'instance-full' }]);
    // Both refusals are counted, the one told by its close alone too.
    const [metrics] = await harness.router.metrics();
    expect(metrics?.refusals['instance-full']).toBe(2);
  });
});

describe('a peer that pings and never reads — #3785', () => {
  it('is terminated by its room worker once its unsent pongs pass the bound, having read none of them', async () => {
    harness = await startRouter({ workers: 1 });
    const flooder = await join('flood', undefined);
    let pongsRead = 0;
    flooder.socket.on('pong', () => {
      pongsRead += 1;
    });
    // It reads nothing from here on, and keeps sending pings regardless.
    // `pause()` alone does not make that true (#3787's review, #3793): Node
    // goes on reading from the kernel into the paused stream's buffer, and
    // `ws` hands those pongs over when the socket closes. So the handle's own
    // read is stopped, as `router.ts` §`stopReading` does, and the byte count
    // below is what shows that nothing was read.
    // ⚠️ Not reading is still not what trips the bound here: `ws` counts a
    // pong as pending until its write has completed, so more pings than the
    // bound arriving in one read pass it whether or not the peer reads. A
    // peer that reads each pong before its next ping is the case below.
    const raw = (
      flooder.socket as unknown as {
        _socket: Socket & { _handle: { readStop(): number; reading: boolean } };
      }
    )._socket;
    flooder.socket.pause();
    raw._handle.reading = false;
    raw._handle.readStop();
    const readBefore = raw.bytesRead;
    const payload = Buffer.alloc(125);
    const ping = (): void => {
      // A write's callback has `null` for success, and an error once the
      // socket is gone.
      flooder.socket.ping(payload, undefined, (error?: Error | null) => {
        if (error === undefined || error === null) ping();
      });
    };
    ping();
    let closed: { code: number; reason: string } | undefined;
    void flooder.closed.then((how) => {
      closed = how;
    });
    // Unbounded, the worker would queue a pong per ping until it ran out of
    // memory, and nothing would close this socket before the hello deadline.
    await until(() => closed !== undefined, 'the flooding peer to be cut off', WAIT_MS);
    // Terminated, not closed: no close frame, so 1006.
    expect(closed?.code).toBe(1006);
    expect(pongsRead).toBe(0);
    expect(raw.bytesRead).toBe(readBefore);
    await until(() => harness?.router.counts().sockets === 0, 'the socket uncounted', WAIT_MS);
  });

  it('leaves alone a peer that reads each pong before its next ping, for several times the bound', async () => {
    harness = await startRouter({ workers: 1 });
    const pinger = await join('steady', undefined);
    const pings = MAXIMUM_PENDING_AUTO_PONGS * 3;
    let pongsRead = 0;
    pinger.socket.on('pong', () => {
      pongsRead += 1;
      if (pongsRead < pings) pinger.socket.ping(Buffer.alloc(125));
    });
    pinger.socket.ping(Buffer.alloc(125));
    await until(() => pongsRead === pings, 'every pong read', WAIT_MS);
    expect(pinger.socket.readyState).toBe(WebSocket.OPEN);
    expect(harness.router.counts().sockets).toBe(1);
  });
});

describe('the upgrade’s target, read by the listener’s own parser — #3841', () => {
  /** One upgrade on a raw socket: everything answered, once the router or the server closed it. */
  function rawUpgrade(url: string, target: string): Promise<string> {
    return new Promise((resolve) => {
      let answer = '';
      const socket = connect(Number(new URL(url).port), '127.0.0.1');
      socket.setEncoding('utf8');
      socket.on('data', (chunk: string) => {
        answer += chunk;
        // A handshake answered is all this needs to read.
        if (answer.includes('\r\n\r\n')) socket.destroy();
      });
      socket.on('error', () => undefined);
      socket.once('close', () => resolve(answer));
      socket.write(
        `GET ${target} HTTP/1.1\r\nHost: instance.test\r\nConnection: Upgrade\r\n` +
          'Upgrade: websocket\r\nSec-WebSocket-Version: 13\r\n' +
          'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n',
      );
    });
  }

  it('reads `//host/v1/rooms/…` as the path it is, not a room’s socket, as the listener does', async () => {
    harness = await startRouter({ workers: 1 });
    // The URL parser with a base reads `//evil.example` as a host, and the
    // rest as a room's socket path; the listener's reads it all as a path.
    expect(await rawUpgrade(harness.url, '//evil.example/v1/rooms/smuggled/socket')).toBe('');
    expect(harness.router.placementOf('smuggled')).toBeUndefined();
    // The same room asked for plainly is routed.
    const answer = await rawUpgrade(harness.url, '/v1/rooms/plain/socket');
    expect(answer.split('\r\n')[0]).toBe('HTTP/1.1 101 Switching Protocols');
  });

  it('answers a target the listener’s parser refuses 400', async () => {
    harness = await startRouter({ workers: 1 });
    for (const target of ['*', 'http://[']) {
      expect((await rawUpgrade(harness.url, target)).split('\r\n')[0], target).toBe(
        'HTTP/1.1 400 Bad Request',
      );
    }
  });
});
