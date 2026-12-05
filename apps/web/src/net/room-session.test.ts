// SPDX-License-Identifier: AGPL-3.0-or-later

import { FLAG_COASTING, FLAG_FINISHED, PROTOCOL_VERSION } from '@onyourleft/protocol';
import { PHYSICS_VERSION } from '@onyourleft/physics';
import { describe, expect, it } from 'vitest';

import {
  BACKOFF_BASE_MS,
  BACKOFF_CEILING_MS,
  backoffMs,
  KEEPALIVE_INTERVAL_MS,
  REJOIN_GIVE_UP_MS,
  RoomSession,
  type RoomSample,
} from './room-session';
import {
  flush,
  frameRider,
  lapFrameRider,
  ManualClock,
  ScriptedRoom,
  standingsRider,
} from './testing';

function session(
  room: ScriptedRoom,
  clock: ManualClock,
  sample: () => RoomSample = () => ({ powerWatts: 200, cadenceRpm: 90 }),
): RoomSession {
  return new RoomSession({
    roomId: 'room-1',
    link: room.link(),
    timers: clock,
    now: clock.now,
    physicsVersion: PHYSICS_VERSION,
    sample,
    random: () => 0,
  });
}

async function joined(
  room: ScriptedRoom,
  clock: ManualClock,
  sample?: () => RoomSample,
): Promise<RoomSession> {
  const s = session(room, clock, sample);
  await flush();
  room.accept();
  room.welcome(3);
  return s;
}

/** Every key anywhere in a parsed value. */
function keysOf(value: unknown, into: string[] = []): string[] {
  if (Array.isArray(value)) for (const item of value) keysOf(item, into);
  else if (typeof value === 'object' && value !== null) {
    for (const [key, inner] of Object.entries(value)) {
      into.push(key);
      keysOf(inner, into);
    }
  }
  return into;
}

describe('joining a room — #782', () => {
  it('mints a ticket, says hello with it and this build’s versions, and is welcomed', async () => {
    const room = new ScriptedRoom();
    const clock = new ManualClock();
    const s = session(room, clock);
    expect(s.status.kind).toBe('connecting');
    await flush();
    expect(room.tickets).toEqual(['ticket-0']);
    room.accept();
    expect(room.socket.sent).toEqual([
      {
        type: 'hello',
        protocol: PROTOCOL_VERSION,
        physicsVersion: PHYSICS_VERSION,
        ticket: 'ticket-0',
      },
    ]);
    room.welcome(3);
    expect(s.status).toMatchObject({ kind: 'joined', riderId: 3 });
  });

  it('checks the welcome’s routeRef against the route this device rides, and leaves a room riding other bytes — #784', async () => {
    const riding = 'a'.repeat(64);
    for (const [expected, joins] of [
      [riding, true],
      [undefined, true],
      ['b'.repeat(64), false],
    ] as const) {
      const room = new ScriptedRoom();
      const clock = new ManualClock();
      const s = new RoomSession({
        roomId: 'room-1',
        link: room.link(),
        timers: clock,
        now: clock.now,
        physicsVersion: PHYSICS_VERSION,
        sample: () => ({ powerWatts: 200 }),
        random: () => 0,
        routeSha256: expected,
      });
      await flush();
      room.accept();
      room.welcome(3); // routeRef: 'a' × 64
      if (joins) {
        expect(s.status).toMatchObject({ kind: 'joined', riderId: 3 });
        continue;
      }
      expect(s.status).toEqual({ kind: 'refused', reason: 'not-the-rooms-route' });
      expect(room.socket.closedByClient).toBe(true);
      // Left, and not retried: no report is sent and no second socket opened.
      await clock.advance(30_000);
      expect(room.sockets).toHaveLength(1);
      expect(room.socket.sent.filter((m) => m.type === 'report')).toEqual([]);
    }
  });

  it('asks for no ticket for a room id no instance could route: refused, and never retried — #782 review (B1)', async () => {
    const room = new ScriptedRoom();
    const clock = new ManualClock();
    const s = new RoomSession({
      roomId: 'x/../../auth/devices/PK/revoke?',
      link: room.link(),
      timers: clock,
      now: clock.now,
      physicsVersion: PHYSICS_VERSION,
      sample: () => ({ powerWatts: 0 }),
    });
    await flush();
    await clock.advance(120_000);
    expect(s.status).toEqual({ kind: 'refused', reason: 'invalid-room' });
    expect(room.masses).toEqual([]);
    expect(room.sockets).toHaveLength(0);
  });

  it('opens nothing when this device holds no session: refused, and never retried', async () => {
    const room = new ScriptedRoom();
    room.ticketAnswer = () => ({ kind: 'refused', reason: 'not-signed-in' });
    const clock = new ManualClock();
    const s = session(room, clock);
    await flush();
    await clock.advance(60_000);
    expect(s.status).toEqual({ kind: 'refused', reason: 'not-signed-in' });
    expect(room.sockets).toHaveLength(0);
  });
});

describe('reporting power — #782, ADR 0028 D-2', () => {
  it('reports every report interval with an increasing sequence, the power and the cadence', async () => {
    const room = new ScriptedRoom();
    const clock = new ManualClock();
    await joined(room, clock);
    await clock.advance(2_000);
    const reports = room.socket.sent.filter((m) => m.type === 'report');
    expect(reports).toHaveLength(4);
    expect(reports.map((r) => (r.type === 'report' ? r.sequence : 0))).toEqual([1, 2, 3, 4]);
    expect(reports[0]).toEqual({
      type: 'report',
      sequence: 1,
      atMs: 500,
      powerWatts: 200,
      cadenceRpm: 90,
    });
  });

  it('never sends a position: no message carries a distance or a coordinate', async () => {
    const room = new ScriptedRoom();
    const clock = new ManualClock();
    await joined(room, clock);
    await clock.advance(3_000);
    const forbidden =
      /^(lat|latitude|lon|lng|longitude|position|coordinates?|distance|metres|decimetres|x|y|z|altitude|elevation)$/i;
    const keys = room.socket.texts.flatMap((text) => keysOf(JSON.parse(text)));
    expect(keys.length).toBeGreaterThan(0);
    expect(keys.filter((key) => forbidden.test(key))).toEqual([]);
  });

  it('sends 0 W, never an invented number, when there is no live power reading', async () => {
    const room = new ScriptedRoom();
    const clock = new ManualClock();
    await joined(room, clock, () => ({ powerWatts: undefined }));
    await clock.advance(500);
    expect(room.socket.sent.at(-1)).toEqual({
      type: 'report',
      sequence: 1,
      atMs: 500,
      powerWatts: 0,
    });
  });
});

describe('the keepalive — ADR 0037 D-8.1, ruling Q3/Q6', () => {
  it('never lets the socket idle longer than the keepalive interval, moving or not', async () => {
    expect(KEEPALIVE_INTERVAL_MS).toBeLessThan(30_000);
    const room = new ScriptedRoom();
    const clock = new ManualClock();
    const sentAt: number[] = [];
    await joined(room, clock, () => {
      sentAt.push(clock.now());
      return { powerWatts: undefined };
    });
    await clock.advance(120_000);
    expect(sentAt.length).toBe(120_000 / KEEPALIVE_INTERVAL_MS);
    for (let i = 1; i < sentAt.length; i += 1) {
      expect((sentAt[i] as number) - (sentAt[i - 1] as number)).toBeLessThanOrEqual(
        KEEPALIVE_INTERVAL_MS,
      );
    }
  });
});

describe('rejoin — ADR 0037 D-8.2', () => {
  it('backs off exponentially, bounded, with at most a quarter taken off at random', () => {
    expect([0, 1, 2, 3, 4, 5, 10].map((n) => backoffMs(n, 0))).toEqual([
      500, 1_000, 2_000, 4_000, 8_000, 8_000, 8_000,
    ]);
    expect(backoffMs(0, 0)).toBe(BACKOFF_BASE_MS);
    expect(backoffMs(3, 0.999)).toBeGreaterThanOrEqual(3_000);
    expect(backoffMs(50, 0)).toBe(BACKOFF_CEILING_MS);
  });

  it('reconnects with a fresh ticket after the edge closes the socket, with no user action', async () => {
    const room = new ScriptedRoom();
    const clock = new ManualClock();
    const s = await joined(room, clock);
    await clock.advance(1_000);
    room.closeFromServer(1006);
    expect(s.status).toMatchObject({ kind: 'lost' });
    // No report goes anywhere while it is down.
    const before = room.sockets.length;
    await clock.advance(BACKOFF_BASE_MS - 1);
    expect(room.sockets).toHaveLength(before);
    await clock.advance(1);
    expect(room.sockets).toHaveLength(before + 1);
    expect(room.tickets).toEqual(['ticket-0', 'ticket-1']);
    room.accept();
    expect(room.socket.sent[0]).toMatchObject({ type: 'hello', ticket: 'ticket-1' });
    room.welcome(3);
    expect(s.status).toMatchObject({ kind: 'joined', riderId: 3 });
    expect(s.welcomes).toBe(2);
    await clock.advance(1_000);
    expect(room.socket.sent.filter((m) => m.type === 'report')).toHaveLength(2);
  });

  it('keeps trying on a growing backoff while nothing answers, and gives up past the rejoin window', async () => {
    const room = new ScriptedRoom();
    const clock = new ManualClock();
    const s = await joined(room, clock);
    room.closeFromServer(1006);
    room.ticketAnswer = () => ({ kind: 'unreachable' });
    await clock.advance(REJOIN_GIVE_UP_MS - 1);
    expect(s.status.kind).toBe('lost');
    await clock.advance(10_000);
    expect(s.status.kind).toBe('gone');
    const attempts = room.masses.length;
    await clock.advance(60_000);
    expect(room.masses.length).toBe(attempts);
  });

  it('takes a refusal as final: a full room is not retried', async () => {
    const room = new ScriptedRoom();
    const clock = new ManualClock();
    const s = session(room, clock);
    await flush();
    room.accept();
    room.send({ type: 'refuse', reason: 'room-full' });
    room.closeFromServer(4004, 'room-full');
    await clock.advance(30_000);
    expect(s.status).toEqual({ kind: 'refused', reason: 'room-full' });
    expect(room.sockets).toHaveLength(1);
  });

  it('takes instance-full as final, says the sentence, and asks the instance nothing more — #3749', async () => {
    const room = new ScriptedRoom();
    const clock = new ManualClock();
    const s = session(room, clock);
    await flush();
    room.accept();
    room.send({ type: 'refuse', reason: 'instance-full' });
    room.closeFromServer(4007, 'instance-full');
    // The requests the session sent: one ticket, one socket, and then nothing,
    // however long the rider waits — no retry loop against a full instance.
    await clock.advance(10 * 60_000);
    expect(s.status).toEqual({ kind: 'refused', reason: 'instance-full' });
    expect(room.tickets).toEqual(['ticket-0']);
    expect(room.sockets).toHaveLength(1);
  });

  it('reads a bare 4007 close as instance-full too, when no refusal came before it — #3749', async () => {
    const room = new ScriptedRoom();
    const clock = new ManualClock();
    const s = session(room, clock);
    await flush();
    room.accept();
    room.closeFromServer(4007, 'instance-full');
    await clock.advance(10 * 60_000);
    expect(s.status).toEqual({ kind: 'refused', reason: 'instance-full' });
    expect(room.tickets).toHaveLength(1);
    expect(room.sockets).toHaveLength(1);
  });

  it('retries instance-full while it holds a seat, on the backoff, and gets the seat back — #3770', async () => {
    const room = new ScriptedRoom();
    const clock = new ManualClock();
    const s = await joined(room, clock);
    room.closeFromServer(1006);
    // Two rejoins refused instance-full, once in words and once by the close alone.
    await clock.advance(BACKOFF_BASE_MS);
    room.accept();
    room.send({ type: 'refuse', reason: 'instance-full' });
    room.closeFromServer(4007, 'instance-full');
    expect(s.status).toMatchObject({ kind: 'lost' });
    await clock.advance(backoffMs(1, 0));
    room.accept();
    room.closeFromServer(4007, 'instance-full');
    expect(s.status).toMatchObject({ kind: 'lost' });
    // Not before its backoff, then once more, and the room has the rider back.
    await clock.advance(backoffMs(2, 0) - 1);
    expect(room.tickets).toHaveLength(3);
    await clock.advance(1);
    expect(room.tickets).toHaveLength(4);
    room.accept();
    room.welcome(3);
    expect(s.status).toMatchObject({ kind: 'joined', riderId: 3 });
    expect(s.welcomes).toBe(2);
  });

  it('stops retrying instance-full past the rejoin window, when the seat is no longer held — #3770', async () => {
    const room = new ScriptedRoom();
    const clock = new ManualClock();
    const s = await joined(room, clock);
    room.closeFromServer(1006);
    // Every rejoin is refused instance-full, until the session stops asking.
    let answered = room.sockets.length;
    while (s.status.kind === 'lost' && clock.now() < 2 * REJOIN_GIVE_UP_MS) {
      await clock.advance(BACKOFF_CEILING_MS);
      if (room.sockets.length === answered) continue;
      answered = room.sockets.length;
      room.accept();
      room.closeFromServer(4007, 'instance-full');
    }
    expect(room.sockets.length).toBeGreaterThan(5);
    expect(s.status.kind).toBe('gone');
    const asked = room.tickets.length;
    await clock.advance(10 * 60_000);
    expect(room.tickets).toHaveLength(asked);
  });

  it('says hello again as version 5, once, to an instance that refuses version 6 — #3749, owner ruling 2026-12-05', async () => {
    const room = new ScriptedRoom();
    const clock = new ManualClock();
    const s = session(room, clock);
    await flush();
    room.accept();
    expect(room.socket.sent).toMatchObject([{ type: 'hello', protocol: 6 }]);
    room.send({ type: 'refuse', reason: 'protocol-mismatch' });
    room.closeFromServer(4001, 'protocol-mismatch');
    await flush();
    expect(room.sockets).toHaveLength(2);
    room.accept();
    expect(room.socket.sent).toMatchObject([{ type: 'hello', protocol: 5 }]);
    room.welcome(3);
    expect(s.status).toMatchObject({ kind: 'joined', riderId: 3 });
  });

  it('takes a second protocol-mismatch, in version 5, as final — #3749', async () => {
    const room = new ScriptedRoom();
    const clock = new ManualClock();
    const s = session(room, clock);
    for (let i = 0; i < 2; i += 1) {
      await flush();
      room.accept();
      room.send({ type: 'refuse', reason: 'protocol-mismatch' });
      room.closeFromServer(4001, 'protocol-mismatch');
    }
    await clock.advance(10 * 60_000);
    expect(s.status).toEqual({ kind: 'refused', reason: 'protocol-mismatch' });
    expect(room.sockets).toHaveLength(2);
  });

  it('asks again with a fresh ticket when one was spent or expired on the way, a few times', async () => {
    const room = new ScriptedRoom();
    const clock = new ManualClock();
    const s = session(room, clock);
    for (let i = 0; i < 3; i += 1) {
      await flush();
      room.accept();
      room.send({ type: 'refuse', reason: 'ticket-refused' });
      room.closeFromServer(4003, 'ticket-refused');
      await clock.advance(10_000);
    }
    expect(s.status).toEqual({ kind: 'refused', reason: 'ticket-refused' });
    expect(new Set(room.tickets).size).toBe(room.tickets.length);
  });

  it('does not come back after the rider leaves', async () => {
    const room = new ScriptedRoom();
    const clock = new ManualClock();
    const s = await joined(room, clock);
    s.leave();
    expect(room.socket.closedByClient).toBe(true);
    await clock.advance(60_000);
    expect(room.sockets).toHaveLength(1);
    expect(s.status.kind).toBe('left');
  });
});

describe('frames — #782', () => {
  it('hands out every other rider and keeps this rider’s own entry for correction', async () => {
    const room = new ScriptedRoom();
    const clock = new ManualClock();
    const s = await joined(room, clock);
    room.frame(1, [frameRider(3, 10), frameRider(4, 12)]);
    await clock.advance(1_000);
    room.frame(2, [frameRider(3, 20), frameRider(4, 24)]);
    expect(s.others(clock.now() + 5_000).map((r) => r.riderId)).toEqual([4]);
    expect(s.own()?.rider.distanceMetres).toBe(20);
    expect(s.own()?.atLocalMs).toBe(1_000);
  });
});

describe('a race, as the room says it — #785', () => {
  it('waits, counts down on the room’s duration from when it arrived, runs at the first frame, and finishes with the room’s order', async () => {
    const room = new ScriptedRoom();
    const clock = new ManualClock();
    const s = session(room, clock);
    await flush();
    room.accept();
    room.welcome(3, 'race');
    expect(s.race()).toEqual({ kind: 'waiting' });
    await clock.advance(2_000);
    room.send({ type: 'countdown', startsInMs: 10_000 });
    // A duration from its arrival on THIS clock — never an instant the room named.
    expect(s.race()).toEqual({ kind: 'counting', endsAtLocalMs: 12_000 });
    // Counting down is not running: only the room's first frame starts the race.
    await clock.advance(11_000);
    expect(s.race().kind).toBe('counting');
    room.frame(1, [frameRider(3, 4)]);
    expect(s.race()).toEqual({ kind: 'running' });
    room.send({ type: 'finish', order: [5, 3] });
    expect(s.race()).toEqual({ kind: 'finished', order: [5, 3], place: 2 });
    expect(s.finish).toEqual({ type: 'finish', order: [5, 3] });
  });

  it('is never a race in a group ride, whatever arrives', async () => {
    const room = new ScriptedRoom();
    const clock = new ManualClock();
    const s = await joined(room, clock);
    room.send({ type: 'countdown', startsInMs: 5_000 });
    room.frame(1, [frameRider(3, 4)]);
    expect(s.race()).toEqual({ kind: 'not-a-race' });
  });
});

describe('a race’s standings, as the room sends them — #1347', () => {
  it('joins the room’s rows to the names it sent, marks this rider’s own, and invents nothing', async () => {
    const room = new ScriptedRoom();
    const clock = new ManualClock();
    const s = session(room, clock);
    await flush();
    room.accept();
    room.welcome(3, 'race');
    room.name(3, 'Me');
    room.name(5, 'Ann');
    expect(s.standings()).toBeUndefined();
    room.frame(1, [frameRider(5, 40), frameRider(3, 30), frameRider(7, 20)]);
    room.standings(1, [
      standingsRider(5, -8.4, 3.9),
      standingsRider(3, 0, 3.5),
      standingsRider(7, 12, 0, FLAG_COASTING),
    ]);
    expect(s.standings()).toEqual({
      tick: 1,
      rows: [
        {
          riderId: 5,
          displayName: 'Ann',
          you: false,
          gapSeconds: -8.4,
          wattsPerKilogram: 3.9,
          flags: 0,
        },
        {
          riderId: 3,
          displayName: 'Me',
          you: true,
          gapSeconds: 0,
          wattsPerKilogram: 3.5,
          flags: 0,
        },
        // Not named yet: no name is made up for a seat.
        {
          riderId: 7,
          displayName: undefined,
          you: false,
          gapSeconds: 12,
          wattsPerKilogram: 0,
          flags: FLAG_COASTING,
        },
      ],
    });
    // The newest standings replace the last, in the room's new order.
    room.standings(2, [standingsRider(3, 0, 3.6, FLAG_FINISHED), standingsRider(5, 2, 0)]);
    expect(s.standings()?.rows.map((row) => [row.riderId, row.gapSeconds])).toEqual([
      [3, 0],
      [5, 2],
    ]);
  });

  it('keeps none when fan-out is switched off — the browser gate’s control', async () => {
    const room = new ScriptedRoom();
    const clock = new ManualClock();
    const s = new RoomSession({
      roomId: 'room-1',
      link: room.link(),
      timers: clock,
      now: clock.now,
      physicsVersion: PHYSICS_VERSION,
      sample: () => ({ powerWatts: 200 }),
      random: () => 0,
      acceptFrame: () => false,
    });
    await flush();
    room.accept();
    room.welcome(3, 'race');
    room.standings(1, [standingsRider(3, 0, 3)]);
    expect(s.standings()).toBeUndefined();
  });

  it('says hello as version 3, the version that carries them and the lap race (#1908)', async () => {
    const room = new ScriptedRoom();
    const clock = new ManualClock();
    session(room, clock);
    await flush();
    room.accept();
    expect(PROTOCOL_VERSION).toBe(6);
    expect(room.socket.sent[0]).toMatchObject({ type: 'hello', protocol: 6 });
  });
});

describe('a lap race, from this client’s side — #1911', () => {
  async function lapRace(
    items: 'on' | 'off' = 'on',
  ): Promise<{ room: ScriptedRoom; clock: ManualClock; s: RoomSession }> {
    const room = new ScriptedRoom();
    const clock = new ManualClock();
    const s = session(room, clock);
    await flush();
    room.accept();
    room.welcome(3, 'race', 'on', { laps: 3, items });
    return { room, clock, s };
  }

  it('keeps the room’s laps and items, and its newest frame’s slots and item events', async () => {
    const { room, clock, s } = await lapRace();
    expect(s.lapRace()).toEqual({
      config: { laps: 3, items: 'on' },
      frameIntervalMs: 1000,
      riderId: 3,
      newest: undefined,
    });
    await clock.advance(250);
    room.frame(
      4,
      [
        lapFrameRider(3, 120, { offsetMetres: -2.5, lane: 0, held: 'tow', lapsDone: 1 }),
        lapFrameRider(5, 130, { held: 'none' }),
      ],
      { ackSequence: 9, itemEvents: [{ riderId: 3, event: 'hit', item: 'crosswind-gust' }] },
    );
    const newest = s.lapRace()?.newest;
    expect(newest).toMatchObject({ tick: 4, atLocalMs: 250, ackSequence: 9 });
    expect(newest?.riders.get(3)).toEqual({
      effortMetres: 120,
      raceOffsetMetres: -2.5,
      lane: 0,
      held: 'tow',
      lapsDone: 1,
    });
    expect(newest?.events).toEqual([{ riderId: 3, event: 'hit', item: 'crosswind-gust' }]);
  });

  it('sends a lane and an item use as inputs, on the reports’ one sequence, and never an outcome', async () => {
    const { room, clock, s } = await lapRace();
    await clock.advance(KEEPALIVE_INTERVAL_MS);
    const lane = s.changeLane(2);
    const use = s.useItem();
    await clock.advance(KEEPALIVE_INTERVAL_MS);
    const sent = room.socket.sent.filter((m) => m.type !== 'hello');
    expect(sent.map((m) => m.type)).toEqual(['report', 'lane', 'item-use', 'report']);
    const sequences = sent.map((m) => ('sequence' in m ? m.sequence : -1));
    // One increasing sequence, the inputs' numbers the ones answered.
    expect(sequences).toEqual([...sequences].sort((a, b) => a - b));
    expect(new Set(sequences).size).toBe(sequences.length);
    expect(sent[1]).toMatchObject({ type: 'lane', lane: 2, sequence: lane });
    expect(sent[2]).toMatchObject({ type: 'item-use', sequence: use });
    // An input names no outcome and no item: the room decides those.
    expect(keysOf(sent[2]).sort()).toEqual(['atMs', 'sequence', 'type']);
  });

  it('sends no item use with items off, and no input outside a lap race or before the welcome', async () => {
    const off = await lapRace('off');
    expect(off.s.useItem()).toBeUndefined();
    expect(off.s.changeLane(0)).toBeDefined();
    const room = new ScriptedRoom();
    const clock = new ManualClock();
    const plain = session(room, clock);
    expect(plain.changeLane(0)).toBeUndefined();
    await flush();
    room.accept();
    room.welcome(3, 'race');
    expect(plain.lapRace()).toBeUndefined();
    expect(plain.useItem()).toBeUndefined();
    expect(plain.changeLane(0)).toBeUndefined();
    expect(room.socket.sent.map((m) => m.type)).toEqual(['hello']);
  });

  it('forgets the lap slots on a rejoin until the room’s next frame says them again', async () => {
    const { room, clock, s } = await lapRace();
    room.frame(2, [lapFrameRider(3, 40, { lane: 0, held: 'tailwind' })]);
    expect(s.lapRace()?.newest?.riders.get(3)?.held).toBe('tailwind');
    room.closeFromServer(1006);
    expect(s.status.kind).toBe('lost');
    // Held while lost: the last word the room gave.
    expect(s.lapRace()?.newest?.riders.get(3)?.held).toBe('tailwind');
    expect(s.useItem()).toBeUndefined();
    await clock.advance(BACKOFF_BASE_MS);
    room.accept();
    room.welcome(3, 'race', 'on', { laps: 3, items: 'on' });
    expect(s.status.kind).toBe('joined');
    expect(s.lapRace()?.newest).toBeUndefined();
    room.frame(9, [lapFrameRider(3, 80, { lane: 0, held: 'tailwind' })]);
    expect(s.lapRace()?.newest?.riders.get(3)).toMatchObject({ lane: 0, held: 'tailwind' });
  });
});
