// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * `room-sessions.ts` over the running identity's sign-out and store, with the
 * rooms' half scripted: which tickets admit, which connections are closed, and
 * what is logged when the store cannot be read. The running rooms are
 * `../rooms/room-access-end.test.ts`'s.
 */

import { afterEach, describe, expect, it } from 'vitest';

import { riderIn } from '../rooms/rooms-testing.ts';
import { openDatabase } from '../store/node-sqlite.ts';
import { openSqlStore } from '../store/open-sql-store.ts';
import type { SqlStore } from '../store/sql-store.ts';
import { startIdentityInstance, testDevice, type IdentityInstance } from './identity-testing.ts';
import { createRoomSessions } from './room-sessions.ts';
import { createTicketBook } from './tickets.ts';

let world: IdentityInstance | undefined;
let store: SqlStore | undefined;
afterEach(async () => {
  await store?.close();
  store = undefined;
  await world?.close();
  world = undefined;
});

const ROOM = 'a-room';

/** Anna, signed in on two devices, and room sessions over the instance's own file. */
async function anna() {
  const w = (world = await startIdentityInstance());
  const device = await testDevice();
  const first = await riderIn(w, device);
  w.clock.ms += 1000;
  const second = (await w.signIn(device)).body.sessionToken as string;
  const sessionOf = async (token: string): Promise<string> => {
    const found = await w.identity.authenticate(`Bearer ${token}`);
    if (found === undefined) throw new Error('not signed in');
    return found.tokenSha256;
  };
  const opened = (store = await openSqlStore(w.path));
  let tickets = 0;
  const book = createTicketBook(
    () => w.clock.ms,
    () => `token-${String((tickets += 1))}`,
  );
  const lines: Record<string, unknown>[] = [];
  /** How the store's read goes; each case may put its own here. */
  const reads = {
    count: 0,
    run: (asked: readonly string[]) => opened.unrevokedSessions(asked),
  };
  const rooms = createRoomSessions({
    tickets: book,
    store: {
      unrevokedSessions: (asked) => {
        reads.count += 1;
        return reads.run(asked);
      },
      isRemovedFromRoom: (roomId, athleteId) => opened.isRemovedFromRoom(roomId, athleteId),
    },
    log: (line) => lines.push(JSON.parse(line) as Record<string, unknown>),
  });
  const ticket = (session: string): string =>
    book.mint(
      ROOM,
      { athleteId: first.athleteId, declaredMassKilograms: 72, displayName: 'Anna' },
      session,
    ).ticket;
  const enter = async (session: string, socketId: string): Promise<void> => {
    expect((await rooms.admit(ROOM, ticket(session), socketId))?.athleteId).toBe(first.athleteId);
    rooms.seated(socketId);
  };
  const closed: string[] = [];
  const check = (reached = true): Promise<void> =>
    rooms.check({
      disconnect: (socketId) => {
        closed.push(socketId);
        return reached;
      },
    });
  const signOut = async (token: string): Promise<void> => {
    expect((await w.call('DELETE', '/v1/auth/session', { token })).status).toBeLessThan(300);
  };
  return {
    w,
    rooms,
    reads,
    lines,
    ticket,
    enter,
    closed,
    check,
    signOut,
    tablet: { session: await sessionOf(first.token), token: first.token },
    phone: { session: await sessionOf(second), token: second },
  };
}

const unreadable = () => Promise.reject(new Error('the database cannot be read'));

describe('a ticket', () => {
  it('admits nobody once its session has ended', async () => {
    const { rooms, ticket, signOut, phone, tablet, closed, check } = await anna();
    const early = ticket(phone.session);
    await signOut(phone.token);
    expect(await rooms.admit(ROOM, early, 's1')).toBeUndefined();
    // Also when the room says it seated that socket: there is nothing to ask after.
    rooms.seated('s1');
    await check();
    expect(closed).toEqual([]);
    expect(await rooms.admit(ROOM, ticket(tablet.session), 's2')).toBeDefined();
  });

  it('admits nobody removed from the room since it was minted (#5131)', async () => {
    const { w, rooms, ticket, tablet } = await anna();
    const early = ticket(tablet.session);
    const database = openDatabase(w.path);
    database.exec(`INSERT INTO room_removal SELECT 'another-room', id, 1 FROM athlete`);
    expect(await rooms.admit(ROOM, ticket(tablet.session), 's1')).toBeDefined();
    database.exec(`INSERT INTO room_removal SELECT '${ROOM}', id, 1 FROM athlete`);
    database.close();
    expect(await rooms.admit(ROOM, early, 's2')).toBeUndefined();
  });

  it('admits nobody when it was minted with no session', async () => {
    const book = createTicketBook(
      () => 0,
      () => 'token',
    );
    const admission = { athleteId: 'ann', declaredMassKilograms: 72, displayName: 'Ann' };
    const { ticket } = book.mint(ROOM, admission);
    const rooms = createRoomSessions({
      tickets: book,
      store: {
        unrevokedSessions: (asked) => Promise.resolve(new Set(asked)),
        isRemovedFromRoom: () => Promise.resolve(false),
      },
      log: undefined,
    });
    expect(await rooms.admit(ROOM, ticket, 's1')).toBeUndefined();
  });

  it('admits nobody while the store cannot be read, and does again after', async () => {
    const { rooms, reads, ticket, check, tablet } = await anna();
    const { run } = reads;
    reads.run = unreadable;
    await expect(rooms.admit(ROOM, ticket(tablet.session), 's1')).rejects.toThrow();
    // Nothing of it is kept.
    rooms.seated('s1');
    const before = reads.count;
    reads.run = run;
    expect(await rooms.admit(ROOM, ticket(tablet.session), 's2')).toBeDefined();
    expect(reads.count).toBe(before + 1);
    await check();
    expect(reads.count).toBe(before + 1);
    expect(await rooms.admit(ROOM, ticket(tablet.session), 's1')).toBeDefined();
  });
});

describe('a connection', () => {
  it('is closed when its session has ended, once, and not when it only expired', async () => {
    const { w, enter, closed, check, signOut, tablet, phone } = await anna();
    await enter(tablet.session, 's1');
    await enter(phone.session, 's2');
    await check();
    expect(closed).toEqual([]);
    await signOut(tablet.token);
    await check();
    await check();
    expect(closed).toEqual(['s1']);
    w.clock.ms += 400 * 24 * 60 * 60 * 1000;
    expect((await w.call('GET', '/v1/auth/session', { token: phone.token })).status).toBe(401);
    await check();
    expect(closed).toEqual(['s1']);
  });

  it('is asked to close again when nothing could be told to', async () => {
    const { enter, closed, check, signOut, tablet } = await anna();
    await enter(tablet.session, 's1');
    await signOut(tablet.token);
    await check(false);
    await check();
    await check();
    expect(closed).toEqual(['s1', 's1']);
  });

  it('is not closed for a socket of the same rider that the room did not seat', async () => {
    const { rooms, ticket, enter, closed, check, signOut, tablet, phone } = await anna();
    await enter(tablet.session, 's1');
    // The phone's ticket was good, and the room refused its hello.
    await rooms.admit(ROOM, ticket(phone.session), 's2');
    await signOut(phone.token);
    await check();
    expect(closed).toEqual([]);
    rooms.left('s2');
    await signOut(tablet.token);
    await check();
    expect(closed).toEqual(['s1']);
  });

  it('ends with the session it was seated by, whatever ticket it shows later', async () => {
    const { rooms, ticket, enter, closed, check, signOut, tablet, phone } = await anna();
    await enter(tablet.session, 's1');
    await rooms.admit(ROOM, ticket(phone.session), 's1');
    await signOut(tablet.token);
    await check();
    expect(closed).toEqual(['s1']);
  });

  it('is asked after no more once it has gone, also when it went while its ticket was looked up', async () => {
    const { rooms, reads, ticket, enter, check, tablet } = await anna();
    await enter(tablet.session, 's1');
    rooms.left('s1');
    const admitting = rooms.admit(ROOM, ticket(tablet.session), 's2');
    rooms.left('s2');
    await admitting;
    rooms.seated('s2');
    const before = reads.count;
    await check();
    expect(reads.count).toBe(before);
  });
});

describe('a pass', () => {
  it('is one at a time, and one read for every rider', async () => {
    const { reads, enter, closed, check, signOut, tablet, phone } = await anna();
    await enter(tablet.session, 's1');
    await enter(phone.session, 's2');
    await signOut(tablet.token);
    const { run } = reads;
    let answer = (): void => undefined;
    reads.run = async (asked) => {
      await new Promise<void>((done) => (answer = done));
      return run(asked);
    };
    reads.count = 0;
    const first = check();
    const second = check();
    expect(reads.count).toBe(1);
    answer();
    await Promise.all([first, second]);
    expect(closed).toEqual(['s1']);
    // The next one asks again.
    reads.run = run;
    await signOut(phone.token);
    await check();
    expect(closed).toEqual(['s1', 's2']);
  });

  it('puts nobody out when the store cannot be read, and logs the first failure and the recovery', async () => {
    const { reads, lines, enter, closed, check, signOut, tablet, phone } = await anna();
    await enter(tablet.session, 's1');
    await signOut(tablet.token);
    const { run } = reads;
    reads.run = unreadable;
    for (let index = 0; index < 5; index += 1) await check();
    expect(closed).toEqual([]);
    expect(lines).toEqual([expect.objectContaining({ event: 'unhandled', error: 'Error' })]);
    reads.run = run;
    await check();
    await check();
    expect(closed).toEqual(['s1']);
    expect(lines.slice(1)).toEqual([
      expect.objectContaining({ event: 'room-sessions', state: 'recovered' }),
    ]);
    // A later failure is a new one.
    await enter(phone.session, 's2');
    reads.run = unreadable;
    await check();
    expect(lines).toHaveLength(3);
  });
});
