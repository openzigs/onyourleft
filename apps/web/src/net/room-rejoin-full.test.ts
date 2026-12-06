// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #3770, from the client, against the real instance: a rider who holds a seat
 * on an instance at its socket ceiling is refused `instance-full` when
 * strangers' sockets took the spare places a moment before their rejoin — and
 * the room client takes that as a lost connection, tries again on its
 * backoff, and is seated again in its own seat.
 *
 * The room client is the production one: `roomPortOver`'s `RoomSession` over
 * the client's one socket, `instance-transport.ts` §`instanceRoomSocket`, with
 * the platform's timers and clock. The instance is `apps/instance`'s room
 * router with a real worker process (`room/node/router-testing.ts`), read by a
 * computed `import()` — test code only, as `rooms-sealed.test.ts` reads its
 * identity world. Its tickets are the worker's test table (`ticket-<name>`),
 * so this proves the rejoin, not the ticket route, which `rooms-sealed.test.ts`
 * and the browser gate's room spec cover.
 */

import { afterEach, describe, expect, it } from 'vitest';

import { instanceRoomSocket, type InstanceSocket } from '../instance/instance-transport';
import { roomPortOver, type RoomConnection } from './room-port';
import type { RoomLink, RoomSessionStatus } from './room-session';

interface RoomClient {
  readonly socket: { terminate(): void };
  readonly messages: readonly { readonly type: string }[];
  readonly closed: Promise<{ code: number; reason: string }>;
}

interface RouterHarness {
  readonly url: string;
  readonly router: {
    counts(): { readonly sockets: number };
    refusals(): Readonly<Record<string, number>>;
  };
  close(): Promise<void>;
}

interface RouterTesting {
  startRouter(options: {
    workers: number;
    ceilings: { sockets: number };
    probationMinAgeMs: number;
    now: () => number;
    rejoiner?: (roomId: string, rejoinToken: string) => string | undefined;
  }): Promise<RouterHarness>;
  joinRoom(url: string, roomId: string, ticket: string | undefined): Promise<RoomClient>;
}

/** The bound of a wait inside a case that has Vitest's 5 s (#2567). */
const WAIT_MS = 3_000;

async function until(check: () => boolean, what: string): Promise<void> {
  const deadline = Date.now() + WAIT_MS;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`waited for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

let harness: RouterHarness | undefined;
const strangers: RoomClient[] = [];
let connection: RoomConnection | undefined;

afterEach(async () => {
  connection?.leave();
  connection = undefined;
  for (const client of strangers.splice(0)) client.socket.terminate();
  await harness?.close();
  harness = undefined;
});

describe('a rider holding a seat is refused instance-full, and gets back in — #3770', () => {
  it('takes the refusal as a lost connection, retries on its backoff, and is seated in its own seat', async () => {
    const testing = (await import(
      /* @vite-ignore */ new URL(
        '../../../instance/src/room/node/router-testing.ts',
        import.meta.url,
      ).href
    )) as RouterTesting;
    // The router's clock is the test's, for the probation minimum age only.
    const clock = { now: 0 };
    harness = await testing.startRouter({
      workers: 1,
      ceilings: { sockets: 2 },
      probationMinAgeMs: 1_000,
      now: () => clock.now,
    });
    const { url, router } = harness;
    const origin = url.replace(/^ws:/, 'http:');
    const stranger = async (ticket: string | undefined): Promise<RoomClient> => {
      const client = await testing.joinRoom(url, 'held', ticket);
      strangers.push(client);
      return client;
    };

    // Ann's link: the client's one socket, and the closes it saw. Her tickets
    // can be held back, so that strangers take the spare places first.
    const sockets: InstanceSocket[] = [];
    const closes: number[] = [];
    let ticketGate: Promise<void> = Promise.resolve();
    const link: RoomLink = {
      ticket: async () => {
        await ticketGate;
        return { kind: 'ticket', ticket: 'ticket-ann' };
      },
      open: (roomId, events) => {
        const socket = instanceRoomSocket(origin, roomId, {
          ...events,
          onClose: (code, reason) => {
            closes.push(code);
            events.onClose(code, reason);
          },
        });
        sockets.push(socket);
        return socket;
      },
      report: () => Promise.resolve({ kind: 'refused' }),
    };
    const port = roomPortOver(() => link, {});
    connection = port.join({
      roomId: 'held',
      declaredMassKilograms: 70,
      sample: () => ({ powerWatts: 150 }),
    });
    const status = (): RoomSessionStatus => (connection as RoomConnection).status();
    await until(() => status().kind === 'joined', 'ann’s welcome');
    expect(status()).toMatchObject({ kind: 'joined', riderId: 0 });
    const bob = await stranger('ticket-bob');
    await until(() => bob.messages.some((m) => m.type === 'welcome'), 'bob’s welcome');

    // Ann's link drops. Her seat is held, and her socket's place is free…
    let openGate = (): void => undefined;
    ticketGate = new Promise<void>((resolve) => {
      openGate = resolve;
    });
    sockets[0]?.close(4000, 'dropped');
    await until(() => status().kind === 'lost', 'ann lost');
    await until(() => router.counts().sockets === 1, 'ann’s socket to go');
    // …and two strangers who say nothing take it and the probation place her
    // held seat opens, a moment before she comes back.
    await stranger(undefined);
    const squatter = await stranger(undefined);
    expect(router.counts().sockets).toBe(3);

    // Her rejoin is refused instance-full: the squatter is too young to evict.
    openGate();
    await until(() => closes.length === 2, 'the refused rejoin');
    expect(closes[1]).toBe(4007);
    expect(router.refusals()).toEqual({ 'instance-full': 1 });
    expect(status().kind).toBe('lost');

    // Once the squatter is old enough, her next try on the backoff evicts it,
    // and the room seats her in the seat she held.
    clock.now = 1_000;
    await until(() => status().kind === 'joined', 'ann back in her seat');
    expect(status()).toMatchObject({ kind: 'joined', riderId: 0 });
    expect(await squatter.closed).toEqual({ code: 4007, reason: 'instance-full' });
    expect(sockets).toHaveLength(3);
  });
});

describe('a rider holding a seat is known to a full instance before the hello — #3793', () => {
  it('carries the ticket’s rejoin token on the upgrade, and is seated on the first try while the stranger’s socket is still young', async () => {
    const testing = (await import(
      /* @vite-ignore */ new URL(
        '../../../instance/src/room/node/router-testing.ts',
        import.meta.url,
      ).href
    )) as RouterTesting;
    // What the instance's ticket book would have minted beside Ann's ticket,
    // and reads back for the router: whose ticket it stands for, in this room.
    const rejoinToken = 'rejoin-token-of-ann-'.padEnd(43, 'a');
    const asked: string[] = [];
    harness = await testing.startRouter({
      workers: 1,
      ceilings: { sockets: 2 },
      probationMinAgeMs: 1_000,
      // The router's clock never moves: no probation socket ever comes of age.
      now: () => 0,
      rejoiner: (roomId, token) => {
        asked.push(token);
        return roomId === 'held' && token === rejoinToken ? 'ann' : undefined;
      },
    });
    const { url, router } = harness;
    const origin = url.replace(/^ws:/, 'http:');
    const stranger = async (ticket: string | undefined): Promise<RoomClient> => {
      const client = await testing.joinRoom(url, 'held', ticket);
      strangers.push(client);
      return client;
    };
    const sockets: InstanceSocket[] = [];
    const closes: number[] = [];
    let ticketGate: Promise<void> = Promise.resolve();
    const link: RoomLink = {
      ticket: async () => {
        await ticketGate;
        return { kind: 'ticket', ticket: 'ticket-ann', rejoinToken };
      },
      // The production path from here: the session hands the answer's token
      // to `open`, and the client's one socket module puts it on the upgrade.
      open: (roomId, events, token) => {
        const socket = instanceRoomSocket(
          origin,
          roomId,
          {
            ...events,
            onClose: (code, reason) => {
              closes.push(code);
              events.onClose(code, reason);
            },
          },
          undefined,
          token,
        );
        sockets.push(socket);
        return socket;
      },
      report: () => Promise.resolve({ kind: 'refused' }),
    };
    const port = roomPortOver(() => link, {});
    connection = port.join({
      roomId: 'held',
      declaredMassKilograms: 70,
      sample: () => ({ powerWatts: 150 }),
    });
    const status = (): RoomSessionStatus => (connection as RoomConnection).status();
    await until(() => status().kind === 'joined', 'ann’s welcome');
    const bob = await stranger('ticket-bob');
    await until(() => bob.messages.some((m) => m.type === 'welcome'), 'bob’s welcome');

    let openGate = (): void => undefined;
    ticketGate = new Promise<void>((resolve) => {
      openGate = resolve;
    });
    sockets[0]?.close(4000, 'dropped');
    await until(() => status().kind === 'lost', 'ann lost');
    await until(() => router.counts().sockets === 1, 'ann’s socket to go');
    await stranger(undefined);
    const squatter = await stranger(undefined);
    expect(router.counts().sockets).toBe(3);

    // Her rejoin: the squatter's place is hers though it will never be old
    // enough for a stranger to take, and nothing was refused on the way.
    openGate();
    await until(() => status().kind === 'joined', 'ann back in her seat');
    expect(status()).toMatchObject({ kind: 'joined', riderId: 0 });
    expect(await squatter.closed).toEqual({ code: 4007, reason: 'instance-full' });
    expect(router.refusals()).toEqual({});
    expect(closes).toEqual([4000]);
    expect(sockets).toHaveLength(2);
    // The router read the token off her upgrade — past the ceiling, where it matters.
    expect(asked).toContain(rejoinToken);
  });
});
