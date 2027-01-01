// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The limits of upcoming group rides that only the router can hold (#5131, ADR
 * 0128 D-1.8), with real room workers and real sockets: places kept back for
 * an event, and one seat for each account across workers.
 */

import { afterEach, describe, expect, it } from 'vitest';

import { admitByTable } from '../core/room-testing.ts';
import { until } from './node-room-testing.ts';
import { joinRoom, startRouter, type RoomClient, type RouterHarness } from './router-testing.ts';
import { roomHash, type ReservedEvent, type RouterOptions } from './router.ts';

const WAIT_MS = 3_000;

let harness: RouterHarness | undefined;
const clients: RoomClient[] = [];
afterEach(async () => {
  for (const client of clients.splice(0)) client.socket.terminate();
  await harness?.close();
  harness = undefined;
});

async function start(options: Partial<RouterOptions>): Promise<RouterHarness['router']> {
  harness = await startRouter(options);
  return harness.router;
}

/** Joins, and answers `welcome` or the refusal's reason. */
async function seat(
  roomId: string,
  athlete: string,
): Promise<{ client: RoomClient; said: string }> {
  if (harness === undefined) throw new Error('no router');
  const client = await joinRoom(harness.url, roomId, `ticket-${athlete}`);
  clients.push(client);
  await until(() => client.messages.length > 0, `${athlete} to be answered`, WAIT_MS);
  const first = client.messages[0];
  return { client, said: first?.type === 'refuse' ? first.reason : (first?.type ?? 'nothing') };
}
const said = async (roomId: string, athlete: string): Promise<string> =>
  (await seat(roomId, athlete)).said;

describe('places kept back for an event', () => {
  it('refuses a new seat elsewhere first, and gives the event its own', async () => {
    const event: ReservedEvent = { roomId: 'event', seats: 2 };
    const router = await start({ ceilings: { seated: 4 }, reserved: () => [event] });
    expect(await said('other', 'ann')).toBe('welcome');
    expect(await said('other', 'bob')).toBe('welcome');
    expect(await said('other', 'cat')).toBe('instance-full');
    expect(await said('event', 'dee')).toBe('welcome');
    // One of its two is taken, so one is kept: still none for anybody else.
    expect(await said('other', 'cat')).toBe('instance-full');
    expect(router.noPlaceForEvent()).toBe(false);
    expect(await said('event', 'eve')).toBe('welcome');
    await until(() => router.noPlaceForEvent(), 'four riders counted', WAIT_MS);
    expect(await said('event', 'fay')).toBe('instance-full');
  });

  it('keeps a room for one that has none yet, whoever asks for the last', async () => {
    let event: ReservedEvent = { roomId: undefined, seats: 20 };
    const router = await start({ ceilings: { rooms: 2 }, reserved: () => [event] });
    expect(await said('other', 'ann')).toBe('welcome');
    expect(router.roomsFull()).toBe(true);
    expect(await said('another', 'bob')).toBe('instance-full');
    event = { roomId: 'event', seats: 20 };
    expect(router.roomsFull('event')).toBe(false);
    expect(await said('event', 'bob')).toBe('welcome');
    // It runs, so nothing more is kept, and both rooms there may be are taken.
    expect(router.roomsFull()).toBe(true);
    expect(router.noPlaceForEvent()).toBe(true);
  });

  it('keeps nothing more for one whose room runs and is full', async () => {
    const event: ReservedEvent = { roomId: 'event', seats: 2 };
    await start({ ceilings: { seated: 8, rooms: 4 }, reserved: () => [event] });
    for (const athlete of ['ann', 'bob']) expect(await said('event', athlete)).toBe('welcome');
    // All six other seats, and all three other rooms.
    for (const [roomId, athlete] of [
      ['one', 'cat'],
      ['one', 'dee'],
      ['two', 'eve'],
      ['two', 'fay'],
      ['three', 'gus'],
      ['three', 'hal'],
    ] as const) {
      expect(await said(roomId, athlete), athlete).toBe('welcome');
    }
    expect(await said('three', 'ivy')).toBe('instance-full');
  });

  it('keeps a socket for each seat, or sockets alone would shut the event out', async () => {
    await start({ ceilings: { sockets: 4 }, reserved: () => [{ roomId: 'event', seats: 2 }] });
    expect(await said('other', 'ann')).toBe('welcome');
    expect(await said('other', 'bob')).toBe('welcome');
    expect(await said('other', 'cat')).toBe('instance-full');
    expect(await said('event', 'dee')).toBe('welcome');
  });

  it('never keeps more than half of a ceiling, whatever the events add up to', async () => {
    const reserved: ReservedEvent[] = Array.from({ length: 3 }, () => ({
      roomId: undefined,
      seats: 50,
    }));
    const router = await start({
      ceilings: { seated: 4, rooms: 4, sockets: 8 },
      reserved: () => reserved,
    });
    expect(await said('one', 'ann')).toBe('welcome');
    expect(router.roomsFull()).toBe(false);
    expect(await said('two', 'bob')).toBe('welcome');
    expect(await said('two', 'cat')).toBe('instance-full');
    expect(router.roomsFull()).toBe(true);
  });

  it('takes nobody’s seat back where it falls short, and two events then share what is free', async () => {
    let reserved: readonly ReservedEvent[] = [];
    const router = await start({ ceilings: { seated: 4 }, reserved: () => reserved });
    for (const athlete of ['ann', 'bob', 'cat']) {
      expect(await said('other', athlete)).toBe('welcome');
    }
    reserved = [
      { roomId: 'first', seats: 2 },
      { roomId: 'second', seats: 2 },
    ];
    expect(await said('other', 'dee')).toBe('instance-full');
    expect(await said('first', 'dee')).toBe('welcome');
    await until(() => router.counts().seated === 4, 'the last place taken', WAIT_MS);
  });
});

describe('one account, one seat on the instance', () => {
  /** A room id the router places on worker `index` of two. */
  function roomOn(index: number): string {
    for (let n = 0; ; n += 1) {
      const roomId = `room-${String(n)}`;
      if (roomHash(roomId) % 2 === index) return roomId;
    }
  }

  it('gives up the first when its rider is seated in another, in another process', async () => {
    const router = await start({ oneSeatEach: true });
    const [here, there] = [roomOn(0), roomOn(1)];
    const first = await seat(here, 'ann');
    const bob = await seat(here, 'bob');
    const second = await seat(there, 'ann');
    expect(second.said).toBe('welcome');
    expect(router.placementOf(here)).not.toBe(router.placementOf(there));
    expect(await first.client.closed).toEqual({ code: 4006, reason: 'replaced' });
    await until(() => router.counts().seated === 2, 'the first seat given up', WAIT_MS);
    // And back again: whichever was last is the one.
    const third = await seat(here, 'ann');
    expect(third.said).toBe('welcome');
    expect(await second.client.closed).toEqual({ code: 4006, reason: 'replaced' });
    expect(bob.client.socket.readyState).toBe(bob.client.socket.OPEN);
    expect(third.client.socket.readyState).toBe(third.client.socket.OPEN);
  });

  it('gives up the seat of the rider who sat down, and of nobody else in the room', async () => {
    const router = await start({ oneSeatEach: true });
    const [here, there] = [roomOn(0), roomOn(1)];
    const bob = await seat(here, 'bob');
    const first = await seat(there, 'ann');
    await until(() => router.accountsSeated() === 2, 'both seats known', WAIT_MS);
    const second = await seat(here, 'ann');
    expect(second.said).toBe('welcome');
    expect(await first.client.closed).toEqual({ code: 4006, reason: 'replaced' });
    expect(await seatsOf('ann', 1)).toEqual([here]);
    expect(await seatsOf('bob', 1)).toEqual([here]);
    expect(bob.client.socket.readyState).toBe(bob.client.socket.OPEN);
  });

  it('gives up a seat held for a rider who dropped', async () => {
    const router = await start({ oneSeatEach: true });
    const first = await seat(roomOn(0), 'ann');
    await until(() => router.accountsSeated() === 1, 'her seat known', WAIT_MS);
    first.client.socket.terminate();
    await first.client.closed;
    expect(router.counts().seated).toBe(1);
    expect((await seat(roomOn(1), 'ann')).said).toBe('welcome');
    expect(await seatsOf('ann', 1)).toEqual([roomOn(1)]);
  });

  /** In which rooms `athlete` has a seat, asked until it is `many` of them: a few answers at most. */
  async function seatsOf(athlete: string, many: number): Promise<readonly string[]> {
    let theirs: readonly string[] = [];
    for (const started = Date.now(); Date.now() - started < WAIT_MS;) {
      theirs = ((await harness?.router.roomSummaries()) ?? [])
        .filter((room) => room.athleteIds.includes(athlete))
        .map((room) => room.roomId);
      if (theirs.length === many) return theirs;
    }
    return theirs;
  }

  it('gives up a seat whose socket closed straight after its hello', async () => {
    await start({ oneSeatEach: true });
    const first = await joinRoom(harness?.url ?? '', roomOn(0), 'ticket-ann');
    first.socket.terminate();
    // Held for her, though the router heard that the socket had gone first.
    expect(await seatsOf('ann', 1)).toEqual([roomOn(0)]);
    expect((await seat(roomOn(1), 'ann')).said).toBe('welcome');
    await until(() => harness?.router.accountsSeated() === 1, 'her seat known', WAIT_MS);
    for (const started = Date.now(); Date.now() - started < WAIT_MS;) {
      if ((await seatsOf('ann', 1))[0] === roomOn(1)) break;
    }
    expect(await seatsOf('ann', 1)).toEqual([roomOn(1)]);
  });

  it('seats nobody whose socket has gone while its ticket was looked up', async () => {
    const admit = admitByTable();
    const gone: string[] = [];
    await start({
      oneSeatEach: true,
      onSocketGone: (socketId) => gone.push(socketId),
      admit: async (_roomId, ticket) => {
        if (ticket === 'ticket-ann') await until(() => gone.length > 0, 'her gone', WAIT_MS);
        return admit(ticket);
      },
    });
    const ann = await joinRoom(harness?.url ?? '', roomOn(0), 'ticket-ann');
    ann.socket.terminate();
    await until(() => gone.length > 0, 'her gone', WAIT_MS);
    // His hello is handled after hers, in the same worker.
    await seat(roomOn(0), 'bob');
    await seatsOf('bob', 1);
    const [room] = (await harness?.router.roomSummaries()) ?? [];
    expect(room?.athleteIds).toEqual(['bob']);
  });

  it('forgets whose rooms were on a worker that died', async () => {
    const router = await start({ oneSeatEach: true });
    await seat(roomOn(0), 'ann');
    await seat(roomOn(1), 'bob');
    await until(() => router.accountsSeated() === 2, 'both seats known', WAIT_MS);
    process.kill(router.placementOf(roomOn(0)) as number, 'SIGKILL');
    await until(() => router.accountsSeated() === 1, 'hers forgotten', WAIT_MS);
  });

  it('keeps no account past its room, and touches nothing where it is not on', async () => {
    const router = await start({ oneSeatEach: true });
    await seat(roomOn(0), 'ann');
    await until(() => router.accountsSeated() === 1, 'her seat known', WAIT_MS);
    await router.endRoom(roomOn(0), () => Promise.resolve(true));
    await until(() => router.accountsSeated() === 0, 'the account forgotten', WAIT_MS);
    await harness?.close();
    const plain = await start({});
    await seat(roomOn(0), 'ann');
    await seat(roomOn(1), 'ann');
    await until(() => plain.counts().seated === 2, 'both seats counted', WAIT_MS);
    expect(plain.accountsSeated()).toBe(0);
  });
});
