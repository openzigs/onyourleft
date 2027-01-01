// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **Joining an upcoming group ride** (#5130, ADR 0128 D-1.4, D-3.6, D-16.4),
 * through the routes a device calls, sealed, on a running listener — and what
 * it left behind, read from the database on a connection of its own. The room
 * itself, riding, is `event-room.running.test.ts`.
 */

import { afterEach, describe, expect, it } from 'vitest';

import { PHYSICS_VERSION } from '@onyourleft/physics';

import {
  startIdentityInstance,
  testDevice,
  type IdentityInstance,
} from '../auth/identity-testing.ts';
import { planFor } from '../room/room-plan.ts';
import { openDatabase } from '../store/node-sqlite.ts';
import { EVENT_JOINS_PER_ATHLETE } from './events.ts';
import { COURSE, eventFixture, EVENTS_ON, everyRow, WORLD_STARTS } from './events-testing.ts';
import type { Participation } from './participation.ts';

type Options = NonNullable<Parameters<typeof startIdentityInstance>[0]>;

let world: IdentityInstance | undefined;
afterEach(async () => {
  await world?.close();
  world = undefined;
});

const ID = 'e1'.repeat(16);
const OTHER = 'e2'.repeat(16);
const JOIN = `/v1/events/${ID}/join`;
const MINUTE = 60_000;

/** A world whose event starts in `minutes`, with nobody in it. */
async function start(minutes = 20, options: Options = {}): Promise<IdentityInstance> {
  const w = await startIdentityInstance({ ...EVENTS_ON, ...options });
  world = w;
  await w.freshRead(async (store) => {
    for (const id of [ID, OTHER]) {
      await store.putEvent(
        eventFixture({
          id,
          startsAt: WORLD_STARTS + minutes * 60,
          endsAt: WORLD_STARTS + (minutes + 60) * 60,
        }),
      );
    }
  });
  return w;
}

async function riderIn(w: IdentityInstance, confirmsAdult = true) {
  const signed = await w.signIn(await testDevice(), confirmsAdult ? { confirmsAdult } : {});
  return {
    token: signed.body.sessionToken as string,
    athleteId: signed.body.athleteId as string,
  };
}

const codeOf = (answer: { body: unknown }): unknown =>
  (answer.body as { error?: { code?: unknown } }).error?.code;
const roomOf = (answer: { body: unknown }): string => (answer.body as { roomId: string }).roomId;

const ticketFor = (w: IdentityInstance, token: string, roomId: string) =>
  w.call('POST', `/v1/rooms/${roomId}/ticket`, { token, body: { declaredMassKilograms: 72 } });

function rooms(w: IdentityInstance): Record<string, unknown>[] {
  const database = openDatabase(w.path);
  try {
    return database
      .prepare('SELECT * FROM private_room JOIN room ON room.id = private_room.room_id')
      .all();
  } finally {
    database.close();
  }
}

describe('the first *Join* makes the event’s one room (D-1.4)', () => {
  it('makes one room for two first joins at once, on the event’s course, seats and start', async () => {
    const w = await start();
    const riders = await Promise.all(Array.from({ length: 5 }, () => riderIn(w)));
    const answers = await Promise.all(riders.map(({ token }) => w.call('POST', JOIN, { token })));
    expect(answers.map((each) => each.status)).toEqual([200, 200, 200, 200, 200]);
    const [first] = answers;
    if (first === undefined) throw new Error('nobody joined');
    expect(new Set(answers.map(roomOf)).size).toBe(1);
    expect(first.body).toEqual({
      now: WORLD_STARTS,
      mayTakePart: 'member',
      roomId: roomOf(first),
      startsAt: WORLD_STARTS + 1_200,
      ridingPosition: 'hoods',
      drafting: true,
    });
    expect(rooms(w)).toHaveLength(1);
    expect(rooms(w)[0]).toMatchObject({
      room_id: roomOf(first),
      event_id: ID,
      kind: 'group',
      visibility: 'private',
      route_sha256: COURSE.routeSha256,
      built_in_course: COURSE.course,
      starts_at: WORLD_STARTS + 1_200,
      closed_at: null,
    });
    const course = await w.freshRead((store) => store.getRoomCourse(roomOf(first)));
    expect(course).toMatchObject({
      lengthMetres: COURSE.lengthMetres,
      grades: COURSE.grades,
      capacity: 30,
      drafting: true,
    });
  });

  it.each([
    { loop: true, drafting: false },
    { loop: false, drafting: true },
  ])('gives the room the event’s own loop and drafting: $loop, $drafting', async (plan) => {
    const w = await start();
    const id = 'e3'.repeat(16);
    await w.freshRead((store) =>
      store.putEvent(
        eventFixture({ id, startsAt: WORLD_STARTS + 60, endsAt: WORLD_STARTS + 3_660, ...plan }),
      ),
    );
    const { token } = await riderIn(w);
    const joined = await w.call('POST', `/v1/events/${id}/join`, { token });
    expect((joined.body as { drafting: boolean }).drafting).toBe(plan.drafting);
    const roomId = roomOf(joined);
    // Read back as what hands the room to a worker, and a member its road, do.
    const made = await w.freshRead((store) => store.getPrivateRoom(roomId));
    expect(made?.routeLoop).toBe(plan.loop);
    const room = await w.freshRead((store) => store.getRoom(roomId));
    if (room === undefined) throw new Error('no room was made');
    const course = await w.freshRead((store) => store.getRoomCourse(roomId));
    expect(planFor(room, course, 'any-seated-rider')?.drafting).toBe(plan.drafting);
  });

  it('holds one open room to an event by a key of the table, not by care', async () => {
    const w = await start();
    const { token } = await riderIn(w);
    await w.call('POST', JOIN, { token });
    const database = openDatabase(w.path);
    try {
      const second = (closed: string) =>
        database.exec(
          `INSERT INTO room VALUES ('r${closed}', 'group', 'private', '${'a'.repeat(64)}', 1);
           INSERT INTO private_room (room_id, code_sha256, route_loop, created_at, closed_at, event_id)
           VALUES ('r${closed}', '${closed === 'NULL' ? 'b'.repeat(64) : 'c'.repeat(64)}', 0, 1, ${closed}, '${ID}')`,
        );
      expect(() => second('NULL')).toThrow(/UNIQUE/);
      expect(() => second('9')).not.toThrow();
    } finally {
      database.close();
    }
  });

  it('makes another once the room has closed, and gives a second event its own', async () => {
    const w = await start();
    const { token } = await riderIn(w);
    const first = roomOf(await w.call('POST', JOIN, { token }));
    expect(roomOf(await w.call('POST', JOIN, { token }))).toBe(first);
    expect(roomOf(await w.call('POST', `/v1/events/${OTHER}/join`, { token }))).not.toBe(first);
    await w.rooms.roomLetGo(first, 'closed');
    // A room that is over keeps no copy of the grades; the next has them from the event.
    const gradesOf = async (roomId: string) =>
      (await w.freshRead((store) => store.getRoomCourse(roomId)))?.grades;
    expect(await gradesOf(first)).toEqual([]);
    const next = await w.call('POST', JOIN, { token });
    expect(next.status).toBe(200);
    expect(roomOf(next)).not.toBe(first);
    expect(await gradesOf(roomOf(next))).toEqual(COURSE.grades);
  });

  it('closes a room of another release’s physics, which nothing here could open, and makes one', async () => {
    const w = await start();
    const { token } = await riderIn(w);
    const first = roomOf(await w.call('POST', JOIN, { token }));
    const database = openDatabase(w.path);
    database.exec(`UPDATE room SET physics_version = ${String(PHYSICS_VERSION + 1)}`);
    database.close();
    const next = roomOf(await w.call('POST', JOIN, { token }));
    expect(next).not.toBe(first);
    expect(rooms(w).filter((room) => room.closed_at === null)).toHaveLength(1);
  });
});

describe('when *Join* is open', () => {
  it('opens 30 minutes before the start, and closes when the planned length has passed', async () => {
    const w = await start(45);
    const { token } = await riderIn(w);
    const at = async (minutes: number) => {
      w.clock.ms = WORLD_STARTS * 1000 + minutes * MINUTE;
      const answer = await w.call('POST', JOIN, { token });
      return codeOf(answer) ?? answer.status;
    };
    expect(await at(0)).toBe('event_not_open');
    expect(rooms(w)).toEqual([]);
    expect(await at(14.9)).toBe('event_not_open');
    expect(await at(15)).toBe(200);
    expect(await at(104)).toBe(200);
    expect(await at(105)).toBe('not_found');
  });

  it('is not open for a cancelled ride, nor for an id nobody made', async () => {
    const w = await start();
    const { token } = await riderIn(w);
    await w.freshRead((store) => store.cancelEvent(ID, WORLD_STARTS));
    expect(codeOf(await w.call('POST', JOIN, { token }))).toBe('event_not_open');
    expect(codeOf(await w.call('POST', `/v1/events/${'0'.repeat(32)}/join`, { token }))).toBe(
      'not_found',
    );
    expect(rooms(w)).toEqual([]);
  });

  it('is looked at again where the room is made: an event cancelled, early or over since gets none', async () => {
    const w = await start();
    const make = (at: number, startsBy: number) =>
      w.freshRead((store) =>
        store.openEventRoom({
          eventId: ID,
          roomId: 'd'.repeat(32),
          physicsVersion: PHYSICS_VERSION,
          ridingPosition: 'hoods',
          codeSha256: 'd'.repeat(64),
          at,
          startsBy,
        }),
      );
    const startsAt = WORLD_STARTS + 1_200;
    expect(await make(WORLD_STARTS, startsAt - 1)).toBeUndefined();
    expect(await make(startsAt + 3_600, startsAt)).toBeUndefined();
    await w.freshRead((store) => store.cancelEvent(ID, WORLD_STARTS));
    expect(await make(WORLD_STARTS, startsAt)).toBeUndefined();
    expect(rooms(w)).toHaveLength(0);
  });

  it('makes no room where the instance runs as many as it may, and joins one that is there', async () => {
    let full = false;
    const w = await start(20, { eventRoomsFull: () => full });
    const { token } = await riderIn(w);
    full = true;
    expect(codeOf(await w.call('POST', JOIN, { token }))).toBe('instance_full');
    expect(rooms(w)).toEqual([]);
    // A ride that is not open says so, and not that the instance is full.
    await w.freshRead((store) => store.cancelEvent(OTHER, WORLD_STARTS));
    const other = await w.call('POST', `/v1/events/${OTHER}/join`, { token });
    expect(codeOf(other)).toBe('event_not_open');
    full = false;
    await w.call('POST', JOIN, { token });
    full = true;
    expect((await w.call('POST', JOIN, { token })).status).toBe(200);
  });
});

describe('which events keep places back (#5131, D-1.8)', () => {
  it('is those planned or moved, from the given time before their start until their planned end', async () => {
    const w = await start();
    const now = WORLD_STARTS + 100_000;
    await w.freshRead(async (store) => {
      for (const [id, startsAt, endsAt] of [
        ['a', now + 29 * 60, now + 3_600],
        ['b', now + 31 * 60, now + 3_600],
        ['c', now - 3_600, now + 1],
        ['d', now - 3_600, now],
        ['f', now + 60, now + 3_600],
      ] as const) {
        await store.putEvent(eventFixture({ id: id.repeat(32), startsAt, endsAt }));
      }
      await store.cancelEvent('f'.repeat(32), now);
      const kept = await store.listEventsKeptBack(now, now + 30 * 60);
      expect(kept.map((each) => each.eventId)).toEqual(['c'.repeat(32), 'a'.repeat(32)]);
    });
  });
});

describe('an instance with no place for its room (#5131, D-1.8)', () => {
  const pageOf = async (w: IdentityInstance, token: string, id = ID) => {
    const page = (await w.call('GET', `/v1/events/${id}`, { token })).body as {
      event: { opening: string; state: string };
    };
    const list = (await w.call('GET', '/v1/events', { token })).body as {
      events: { eventId: string; opening: string }[];
    };
    const listed = list.events.find((each) => each.eventId === id);
    expect(listed?.opening).toBe(page.event.opening);
    return page.event;
  };

  it('says it waits, from when it can be joined, until it has a room', async () => {
    let full = true;
    const w = await start(45, { eventRoomsFull: () => full });
    const { token } = await riderIn(w);
    // Not open yet, so it waits for nothing.
    expect((await pageOf(w, token)).opening).toBe('as-planned');
    w.clock.ms += 20 * MINUTE;
    expect((await pageOf(w, token)).opening).toBe('waiting');
    expect(codeOf(await w.call('POST', JOIN, { token }))).toBe('instance_full');
    full = false;
    expect((await pageOf(w, token)).opening).toBe('as-planned');
    expect((await w.call('POST', JOIN, { token })).status).toBe(200);
    // The instance is full again, and this ride has its room.
    full = true;
    expect((await pageOf(w, token)).opening).toBe('as-planned');
    expect((await pageOf(w, token, OTHER)).opening).toBe('waiting');
    await w.freshRead((store) => store.cancelEvent(OTHER, WORLD_STARTS));
    expect((await pageOf(w, token, OTHER)).opening).toBe('as-planned');
  });

  it('is over, and says it could not start until its length has passed', async () => {
    let full = false;
    const w = await start(20, { eventRoomsFull: () => full });
    const { token } = await riderIn(w);
    const startsAt = WORLD_STARTS + 1_200;
    const never = async (at: number, startedBy: number) =>
      (await w.freshRead((store) => store.listEventsNeverOpened(at, startedBy))).map(
        ({ eventId, endsAt }) => {
          expect(endsAt).toBe(startsAt + 3_600);
          return eventId;
        },
      );
    expect(await never(startsAt, startsAt - 1)).toEqual([]);
    expect(await never(startsAt + 3_600, startsAt)).toEqual([]);
    expect(await never(startsAt, startsAt)).toEqual([ID, OTHER]);
    // One that has had a room is none of them, its room over or not.
    await w.call('POST', `/v1/events/${OTHER}/join`, { token });
    expect(await never(startsAt, startsAt)).toEqual([ID]);
    expect(await w.freshRead((store) => store.endEventNeverOpened(OTHER))).toBe(false);
    expect(await w.freshRead((store) => store.endEventNeverOpened(ID))).toBe(true);
    expect(await w.freshRead((store) => store.endEventNeverOpened(ID))).toBe(false);
    expect(await pageOf(w, token)).toMatchObject({ state: 'over', opening: 'could-not-start' });
    // Not that the instance is full, and to try again.
    full = true;
    expect(codeOf(await w.call('POST', JOIN, { token }))).toBe('event_not_open');
    w.clock.ms = (startsAt + 3_600) * 1000;
    expect((await w.call('GET', `/v1/events/${ID}`, { token })).status).toBe(404);
  });
});

describe('a rider a moderator removed (#5131, D-1.8)', () => {
  /** Two riders in the event's first room, which then closes; the second opens its next. */
  async function removed() {
    const w = await start();
    const ann = await riderIn(w);
    const bob = await riderIn(w);
    const first = roomOf(await w.call('POST', JOIN, { token: ann.token }));
    await w.call('POST', JOIN, { token: bob.token });
    const remove = (roomId: string, at: number, target = ann) =>
      w.freshRead((store) =>
        store.moderate({
          action: 'remove_from_room',
          actorAthleteId: bob.athleteId,
          targetAthleteId: target.athleteId,
          reportId: null,
          reason: 'Abusive in the room',
          at,
          roomId,
          statement: {
            facts: 'Facts',
            decidedOn: 'report',
            legalGround: null,
            termsGround: 'Terms 2',
            notifierNamed: null,
            moderatorConflict: false,
            endsAt: null,
          },
        }),
      );
    const done = await remove(first, WORLD_STARTS + 5);
    if (done.outcome !== 'applied') throw new Error('not removed');
    /** An appeal of Ann's about one removal, upheld. */
    const appeal = async (about: number, at: number) => {
      const filed = await w.freshRead((store) =>
        store.putAppeal({
          statementLogId: about,
          appellantAthleteId: ann.athleteId,
          grounds: 'Another rider',
          filedAt: at,
        }),
      );
      if (filed.outcome !== 'filed') throw new Error('no appeal was filed');
      await w.freshRead((store) =>
        store.decideAppeal({
          appealId: filed.appealId,
          actorAthleteId: bob.athleteId,
          outcome: 'reversed',
          decision: 'It was another rider',
          at,
        }),
      );
    };
    /** And from the event's next room, which Bob opens. */
    const removedAgain = async (at: number, from = first) => {
      await w.rooms.roomLetGo(from, 'closed');
      const next = roomOf(await w.call('POST', JOIN, { token: bob.token }));
      const again = await remove(next, at);
      if (again.outcome !== 'applied') throw new Error('not removed again');
      return { next, logId: again.logId };
    };
    return { w, ann, bob, first, remove, appeal, removedAgain, logId: done.logId };
  }

  it('does not come back through the event’s next room, by *Join* or on the way in they had', async () => {
    const { w, ann, bob, first } = await removed();
    expect(codeOf(await w.call('POST', JOIN, { token: ann.token }))).toBe('not_found');
    await w.rooms.roomLetGo(first, 'closed');
    const next = roomOf(await w.call('POST', JOIN, { token: bob.token }));
    expect(next).not.toBe(first);
    expect(await w.call('POST', JOIN, { token: ann.token })).toEqual(
      await w.call('POST', `/v1/events/${'0'.repeat(32)}/join`, { token: ann.token }),
    );
    // Her *Join* before the removal still stands for the event, and is not enough.
    expect(w.eventAdmissions.holds(ann.athleteId, ID)).toBe(true);
    expect(codeOf(await ticketFor(w, ann.token, next))).toBe('not_found');
    expect((await ticketFor(w, bob.token, next)).status).toBe(200);
    // Another event is another event.
    const other = await w.call('POST', `/v1/events/${OTHER}/join`, { token: ann.token });
    expect(other.status).toBe(200);
  });

  it('is told of it in their export, and nobody else is; it ends with the event, and goes with the account', async () => {
    const { w, ann, bob } = await removed();
    const startsAt = WORLD_STARTS + 1_200;
    const removals = async (token: string) =>
      ((await w.call('GET', '/v1/account/export', { token })).body as { eventRemovals: unknown })
        .eventRemovals;
    const hers = [{ eventId: ID, removedAt: WORLD_STARTS + 5, endsAt: startsAt + 3_600 }];
    expect(await removals(ann.token)).toEqual(hers);
    expect(await removals(bob.token)).toEqual([]);
    const sweep = (at: number) => w.freshRead((store) => store.deleteEndedEventRemovals(at));
    expect(await sweep(startsAt + 3_599)).toBe(0);
    expect(await removals(ann.token)).toEqual(hers);
    await w.freshRead((store) => store.eraseAthlete(ann.athleteId));
    expect(await w.freshRead((store) => store.isRemovedFromEvent(ID, ann.athleteId))).toBe(false);
    expect(await sweep(startsAt + 3_600)).toBe(0);
  });

  it('ends when the event has', async () => {
    const { w, ann } = await removed();
    const end = WORLD_STARTS + 1_200 + 3_600;
    expect(await w.freshRead((store) => store.deleteEndedEventRemovals(end))).toBe(1);
    expect(await w.freshRead((store) => store.isRemovedFromEvent(ID, ann.athleteId))).toBe(false);
  });

  it('comes back when the operator lets them, and when their appeal is upheld', async () => {
    const byOperator = await removed();
    const cat = await riderIn(byOperator.w);
    await byOperator.remove(byOperator.first, WORLD_STARTS + 5, cat);
    const back = (id: string) =>
      byOperator.w.freshRead((store) => store.letBackIntoEvent(id, byOperator.ann.athleteId));
    expect(await back(OTHER)).toBe(false);
    expect(await back(ID)).toBe(true);
    expect(await back(ID)).toBe(false);
    const joined = await byOperator.w.call('POST', JOIN, { token: byOperator.ann.token });
    expect(joined.status).toBe(200);
    expect((await ticketFor(byOperator.w, byOperator.ann.token, roomOf(joined))).status).toBe(200);
    // And nobody else: another rider's removals stand, the room's own as well.
    expect(
      await byOperator.w.freshRead((store) => store.isRemovedFromEvent(ID, cat.athleteId)),
    ).toBe(true);
    const database = openDatabase(byOperator.w.path);
    expect(database.prepare('SELECT athlete_id FROM room_removal').all()).toEqual([
      { athlete_id: cat.athleteId },
    ]);
    database.close();
    await byOperator.w.close();

    const { w, ann, remove, appeal, removedAgain, logId } = await removed();
    // Removed again, from the next room: the first appeal lifts the first removal alone.
    const again = await removedAgain(WORLD_STARTS + 9);
    // Another rider, removed in the same second.
    const dee = await riderIn(w);
    await remove(again.next, WORLD_STARTS + 9, dee);
    await appeal(logId, WORLD_STARTS + 10);
    expect(codeOf(await w.call('POST', JOIN, { token: ann.token }))).toBe('not_found');
    await appeal(again.logId, WORLD_STARTS + 11);
    expect((await w.call('POST', JOIN, { token: ann.token })).status).toBe(200);
    expect(await w.freshRead((store) => store.isRemovedFromEvent(ID, dee.athleteId))).toBe(true);
  });

  it('is still kept out by an older removal when an appeal lifts the newest', async () => {
    const { w, ann, remove, appeal, removedAgain, logId } = await removed();
    const again = await removedAgain(WORLD_STARTS + 9);
    // A newer one, which is another rider's.
    const dee = await riderIn(w);
    await remove(again.next, WORLD_STARTS + 10, dee);
    const removals = () => w.freshRead((store) => store.listEventRemovals(ann.athleteId));
    const endsAt = WORLD_STARTS + 1_200 + 3_600;
    expect(await removals()).toEqual([{ eventId: ID, removedAt: WORLD_STARTS + 9, endsAt }]);
    await appeal(again.logId, WORLD_STARTS + 10);
    expect(await removals()).toEqual([{ eventId: ID, removedAt: WORLD_STARTS + 5, endsAt }]);
    expect(codeOf(await w.call('POST', JOIN, { token: ann.token }))).toBe('not_found');
    await appeal(logId, WORLD_STARTS + 11);
    expect(await removals()).toEqual([]);
    expect((await w.call('POST', JOIN, { token: ann.token })).status).toBe(200);
  });

  it('is kept out by the newest of several older removals', async () => {
    const { w, ann, appeal, removedAgain } = await removed();
    const second = await removedAgain(WORLD_STARTS + 7);
    const third = await removedAgain(WORLD_STARTS + 9, second.next);
    await appeal(third.logId, WORLD_STARTS + 10);
    const [left] = await w.freshRead((store) => store.listEventRemovals(ann.athleteId));
    expect(left?.removedAt).toBe(WORLD_STARTS + 7);
  });

  it('has nothing written again by an appeal decided once the event has ended', async () => {
    const { w, ann, appeal, removedAgain } = await removed();
    const again = await removedAgain(WORLD_STARTS + 9);
    const end = WORLD_STARTS + 1_200 + 3_600;
    await w.freshRead((store) => store.deleteEndedEventRemovals(end));
    await appeal(again.logId, end);
    expect(await w.freshRead((store) => store.listEventRemovals(ann.athleteId))).toEqual([]);
  });
});

describe('who may join', () => {
  it('needs the rider to have said they are 18 or over', async () => {
    const w = await start();
    const { token } = await riderIn(w, false);
    expect(codeOf(await w.call('POST', JOIN, { token }))).toBe('adult_unconfirmed');
    expect(rooms(w)).toEqual([]);
    await w.call('POST', '/v1/auth/adult', { token, body: { confirmed: true } });
    expect((await w.call('POST', JOIN, { token })).status).toBe(200);
  });

  it.each(['guest', 'no'] as const)(
    'refuses a rider the one question answers %s, the same for an event that is there and one that is not',
    async (answer) => {
      const w = await start(20, { mayTakePart: () => Promise.resolve(answer) });
      const { token } = await riderIn(w);
      const there = await w.call('POST', JOIN, { token });
      const nowhere = await w.call('POST', `/v1/events/${'0'.repeat(32)}/join`, { token });
      expect(codeOf(there)).toBe('cannot_take_part');
      expect(nowhere).toEqual(there);
      expect(rooms(w)).toEqual([]);
    },
  );

  it('is limited for each account', async () => {
    const w = await start();
    const { token } = await riderIn(w);
    const other = await riderIn(w);
    for (let index = 0; index < EVENT_JOINS_PER_ATHLETE.limit; index += 1) {
      expect((await w.call('POST', JOIN, { token })).status).toBe(200);
    }
    expect(codeOf(await w.call('POST', JOIN, { token }))).toBe('rate_limited');
    expect((await w.call('POST', JOIN, { token: other.token })).status).toBe(200);
  });
});

describe('the way in to the room (D-3.6)', () => {
  it('is a *Join*, never the room’s id, and never a code', async () => {
    const w = await start();
    const ann = await riderIn(w);
    const bob = await riderIn(w);
    const roomId = roomOf(await w.call('POST', JOIN, { token: ann.token }));
    expect((await ticketFor(w, ann.token, roomId)).status).toBe(200);
    // Bob was told the id and did not join.
    expect(codeOf(await ticketFor(w, bob.token, roomId))).toBe('not_found');
    expect(codeOf(await w.call('GET', `/v1/rooms/${roomId}/route`, { token: bob.token }))).toBe(
      'not_found',
    );
    // Once it is over, nobody.
    await w.rooms.roomLetGo(roomId, 'closed');
    expect(codeOf(await ticketFor(w, ann.token, roomId))).toBe('not_found');
  });

  it('lets a rider in it stand as a member, who may report another, and nobody as its host', async () => {
    const w = await start();
    const ann = await riderIn(w);
    const bob = await riderIn(w);
    const roomId = roomOf(await w.call('POST', JOIN, { token: ann.token }));
    const standing = (athleteId: string) =>
      w.rooms.standing({ athleteId } as Parameters<typeof w.rooms.standing>[0], roomId);
    expect(await standing(ann.athleteId)).toBe('member');
    expect(await standing(bob.athleteId)).toBeUndefined();
    await w.rooms.roomLetGo(roomId, 'closed');
    expect(await standing(ann.athleteId)).toBeUndefined();
  });

  it('writes no row that says who joined: with the room’s own rows set aside, nothing names them', async () => {
    const w = await start();
    const ann = await riderIn(w);
    const before = everyRow(w.path).split(ann.athleteId).length;
    const roomId = roomOf(await w.call('POST', JOIN, { token: ann.token }));
    expect((await ticketFor(w, ann.token, roomId)).status).toBe(200);
    // The control: the room is there, and her id was in the database already.
    expect(everyRow(w.path)).toContain(roomId);
    expect(before).toBeGreaterThan(1);
    expect(everyRow(w.path).split(ann.athleteId)).toHaveLength(before);
    expect(await w.freshRead((store) => store.isRoomMember(roomId, ann.athleteId))).toBe(false);
  });
});

describe('coming back, and the one question (D-16.4)', () => {
  /** A rider who joined, with her connection to the room, and how often she was asked. */
  async function riding() {
    const asked: string[] = [];
    let answer: Participation = 'member';
    const w = await start(20, {
      mayTakePart: (caller) => {
        asked.push(caller.athleteId);
        return Promise.resolve(answer);
      },
    });
    // A ride long enough to be away from for a day.
    const database = openDatabase(w.path);
    database.exec(`UPDATE event SET ends_at = ends_at + 200000`);
    database.close();
    const ann = await riderIn(w);
    const roomId = roomOf(await w.call('POST', JOIN, { token: ann.token }));
    w.eventAdmissions.arriving('socket-1');
    w.eventAdmissions.connected('socket-1', ann.athleteId, roomId);
    expect(asked).toHaveLength(1);
    // From here the answer is no: her membership has ended.
    answer = 'no';
    /** Her session is renewed as the app renews it: a day outlives none of this. */
    return { w, ann, roomId, asked };
  }

  it('asks nothing new 9 minutes after the connection went, and refuses at 11', async () => {
    const { w, ann, roomId, asked } = await riding();
    w.clock.ms += 90 * MINUTE;
    w.eventAdmissions.left('socket-1');
    w.clock.ms += 9 * MINUTE;
    expect((await ticketFor(w, ann.token, roomId)).status).toBe(200);
    expect((await w.call('POST', JOIN, { token: ann.token })).status).toBe(200);
    expect(asked).toHaveLength(1);
    w.clock.ms += 2 * MINUTE;
    expect(codeOf(await ticketFor(w, ann.token, roomId))).toBe('not_found');
    expect(codeOf(await w.call('POST', JOIN, { token: ann.token }))).toBe('cannot_take_part');
    expect(asked).toHaveLength(2);
  });

  it('asks again when the last answer is 25 hours old, a minute after the connection went', async () => {
    const { w, ann, roomId, asked } = await riding();
    w.clock.ms += 25 * 60 * MINUTE;
    // Nobody asked while she rode, and her place was not taken from her.
    expect(asked).toHaveLength(1);
    w.eventAdmissions.left('socket-1');
    w.clock.ms += MINUTE;
    expect(codeOf(await ticketFor(w, ann.token, roomId))).toBe('not_found');
    expect(codeOf(await w.call('POST', JOIN, { token: ann.token }))).toBe('cannot_take_part');
    expect(asked).toHaveLength(2);
  });

  it('always asks for another ride, and a refusal there takes nothing from this one', async () => {
    const { w, ann, roomId, asked } = await riding();
    expect(codeOf(await w.call('POST', `/v1/events/${OTHER}/join`, { token: ann.token }))).toBe(
      'cannot_take_part',
    );
    expect(asked).toHaveLength(2);
    expect((await ticketFor(w, ann.token, roomId)).status).toBe(200);
  });
});

describe('the sweep of rooms nobody is riding (D-1.7)', () => {
  const nothingHeld = { claim: () => true, release: () => undefined };

  it('does not read a missing creator as one who is gone, and still ends one a day old', async () => {
    const w = await start();
    const { token } = await riderIn(w);
    const roomId = roomOf(await w.call('POST', JOIN, { token }));
    expect(await w.rooms.sweep(nothingHeld)).toBe(0);
    w.clock.ms += 25 * 60 * MINUTE;
    expect(await w.rooms.sweep(nothingHeld)).toBe(1);
    expect((await w.freshRead((store) => store.getPrivateRoom(roomId)))?.closedAt).not.toBeNull();
  });
});
