// SPDX-License-Identifier: AGPL-3.0-or-later

import { FLAG_COASTING, FLAG_FINISHED, PROTOCOL_VERSION } from '@onyourleft/protocol';
import { draftAtStrength, fieldDraftFactors, PHYSICS_VERSION } from '@onyourleft/physics';
import { describe, expect, it } from 'vitest';

import {
  BACKOFF_BASE_MS,
  BACKOFF_CEILING_MS,
  backoffMs,
  FRAME_SILENCE_INTERVALS,
  KEEPALIVE_INTERVAL_MS,
  REJOIN_GIVE_UP_MS,
  RETURN_GRACE_MS,
  RoomSession,
  type RoomLink,
  type RoomSample,
  type TicketAnswer,
} from './room-session';
import {
  flush,
  frameRider,
  lapFrameRider,
  ManualClock,
  ScriptedForeground,
  ScriptedRoom,
  standingsRider,
} from './testing';

function session(
  room: ScriptedRoom,
  clock: ManualClock,
  sample: () => RoomSample = () => ({ powerWatts: 200, cadenceRpm: 90 }),
  startsByClock?: boolean,
): RoomSession {
  return new RoomSession({
    startsByClock,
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

  it('says hello again as version 5, once, to an instance that refuses this build’s version — #3749, owner ruling 2026-12-05', async () => {
    const room = new ScriptedRoom();
    const clock = new ManualClock();
    const s = session(room, clock);
    await flush();
    room.accept();
    expect(room.socket.sent).toMatchObject([{ type: 'hello', protocol: PROTOCOL_VERSION }]);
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

  it('keeps trying while the instance cannot look its ticket up, a fresh one each time, and joins once it can', async () => {
    const room = new ScriptedRoom();
    const clock = new ManualClock();
    const s = session(room, clock);
    // `apps/instance` §`TRY_AGAIN`: a close, with no `refuse` before it.
    for (let i = 0; i < 6; i += 1) {
      await flush();
      room.accept();
      room.closeFromServer(1013, 'try-again');
      expect(s.status.kind).toBe('lost');
      await clock.advance(8_000);
    }
    expect(room.sockets).toHaveLength(7);
    expect(new Set(room.tickets).size).toBe(7);
    room.accept();
    room.welcome(0);
    expect(s.status.kind).toBe('joined');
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

describe('the app in the background — #3750', () => {
  /** The room's frame interval (`net/testing.ts` welcomes at the protocol's 1 Hz). */
  const FRAME_MS = 1_000;
  const SILENCE_MS = FRAME_SILENCE_INTERVALS * FRAME_MS;

  /** A session that knows whether the app is in front, and the wall clock. */
  function backgroundable(
    room: ScriptedRoom,
    clock: ManualClock,
    foreground: ScriptedForeground,
    link: RoomLink = room.link(),
  ): RoomSession {
    const s = new RoomSession({
      roomId: 'room-1',
      link,
      timers: clock,
      now: clock.now,
      wallNow: clock.wallNow,
      visible: foreground.isForeground,
      physicsVersion: PHYSICS_VERSION,
      sample: () => ({ powerWatts: 200 }),
      random: () => 0,
    });
    foreground.onForegroundReturn(() => {
      s.returned();
    });
    return s;
  }

  /** Joined, and riding: `seconds` frames, one a second. */
  async function riding(
    room: ScriptedRoom,
    clock: ManualClock,
    foreground: ScriptedForeground,
    seconds = 3,
  ): Promise<RoomSession> {
    const s = backgroundable(room, clock, foreground);
    await flush();
    room.accept();
    room.welcome(3);
    for (let tick = 1; tick <= seconds; tick += 1) {
      room.frame(tick, [frameRider(3, tick * 10)]);
      await clock.advance(FRAME_MS);
    }
    return s;
  }

  /** The hellos sent on the newest socket. */
  function hellos(room: ScriptedRoom): number {
    return room.socket.sent.filter((m) => m.type === 'hello').length;
  }

  it('takes frame silence on an open socket as a lost link: closes it, and is back in its seat with a fresh ticket', async () => {
    const room = new ScriptedRoom();
    const clock = new ManualClock();
    const s = await riding(room, clock, new ScriptedForeground());
    // The room stops sending frames; the socket is left open. The last frame
    // came one interval ago.
    await clock.advance(SILENCE_MS - FRAME_MS - 1);
    expect(room.socket.closedByClient).toBe(false);
    expect(s.status.kind).toBe('joined');
    await clock.advance(1);
    expect(room.socket.closedByClient).toBe(true);
    expect(s.status.kind).toBe('lost');
    // Then exactly as after a close: the backoff, a fresh ticket, the same seat.
    await clock.advance(BACKOFF_BASE_MS);
    expect(room.tickets).toEqual(['ticket-0', 'ticket-1']);
    room.accept();
    expect(room.socket.sent[0]).toMatchObject({ type: 'hello', ticket: 'ticket-1' });
    room.welcome(3);
    expect(s.status).toMatchObject({ kind: 'joined', riderId: 3 });
    expect(s.welcomes).toBe(2);
  });

  it('reads no silence before a link’s first frame, nor after a race’s finish: a race’s room sends none then', async () => {
    const room = new ScriptedRoom();
    const clock = new ManualClock();
    const foreground = new ScriptedForeground();
    const s = backgroundable(room, clock, foreground);
    await flush();
    room.accept();
    room.welcome(3, 'race');
    // Waiting on the line, then a countdown: no frames, and the link is fine.
    await clock.advance(60_000);
    expect(room.sockets).toHaveLength(1);
    expect(s.status.kind).toBe('joined');
    room.frame(1, [frameRider(3, 4)]);
    room.send({ type: 'finish', order: [3] });
    await clock.advance(60_000);
    expect(room.sockets).toHaveLength(1);
    expect(room.socket.closedByClient).toBe(false);
    expect(s.race()).toMatchObject({ kind: 'finished', place: 1 });
    // Nor on a return: the result stands, and nothing is asked for.
    foreground.hide();
    clock.suspend(20_000);
    foreground.show();
    await clock.advance(RETURN_GRACE_MS);
    expect(room.tickets).toEqual(['ticket-0']);
    expect(s.status.kind).toBe('joined');
    expect(room.socket.closedByClient).toBe(false);
  });

  it.each([
    ['lobby', false],
    ['countdown', true],
  ])(
    'a link lost in a race %s, long after the last word, reconnects on return rather than giving up (#3750)',
    async (_phase, counting) => {
      const room = new ScriptedRoom();
      const clock = new ManualClock();
      const foreground = new ScriptedForeground();
      const s = backgroundable(room, clock, foreground);
      await flush();
      room.accept();
      room.welcome(3, 'race');
      if (counting) room.send({ type: 'countdown', startsInMs: 120_000 });
      await clock.advance(90_000);
      room.closeFromServer(1006);
      foreground.show();
      await clock.advance(RETURN_GRACE_MS);
      expect(s.status.kind).toBe('lost');
      expect(room.tickets).toHaveLength(2);
    },
  );

  it('keeps an open socket whose frames keep coming, however long the ride', async () => {
    const room = new ScriptedRoom();
    const clock = new ManualClock();
    const s = await riding(room, clock, new ScriptedForeground(), 30);
    expect(s.status.kind).toBe('joined');
    expect(room.sockets).toHaveLength(1);
    expect(room.socket.closedByClient).toBe(false);
  });

  it('does not close the socket on frame silence while the page is hidden', async () => {
    const room = new ScriptedRoom();
    const clock = new ManualClock();
    const foreground = new ScriptedForeground();
    const s = await riding(room, clock, foreground);
    foreground.hide();
    // A hidden page whose timers still run, throttled: no frames for 20 s.
    await clock.advance(20_000);
    expect(room.socket.closedByClient).toBe(false);
    expect(room.tickets).toEqual(['ticket-0']);
    expect(s.status.kind).toBe('joined');
  });

  it('hidden 20 s with the socket dead: one fresh ticket and one hello within a second of returning', async () => {
    const room = new ScriptedRoom();
    const clock = new ManualClock();
    const foreground = new ScriptedForeground();
    const s = await riding(room, clock, foreground);
    foreground.hide();
    room.dieSilently();
    clock.suspend(20_000);
    const back = clock.now();
    foreground.show();
    await clock.advance(RETURN_GRACE_MS);
    expect(clock.now() - back).toBeLessThan(1_000);
    expect(room.tickets).toEqual(['ticket-0', 'ticket-1']);
    expect(room.sockets).toHaveLength(2);
    room.accept();
    expect(hellos(room)).toBe(1);
    expect(room.socket.sent[0]).toMatchObject({ type: 'hello', ticket: 'ticket-1' });
    room.welcome(3);
    expect(s.status).toMatchObject({ kind: 'joined', riderId: 3 });
    // One of each, and no more.
    await clock.advance(FRAME_MS / 2);
    expect(room.tickets).toHaveLength(2);
    expect(room.sockets).toHaveLength(2);
  });

  it('hidden 20 s with the socket healthy: no request is sent on return', async () => {
    const room = new ScriptedRoom();
    const clock = new ManualClock();
    const foreground = new ScriptedForeground();
    const s = await riding(room, clock, foreground);
    foreground.hide();
    // A page that ran while hidden: the frames went on arriving.
    for (let tick = 4; tick < 24; tick += 1) {
      room.frame(tick, [frameRider(3, tick * 10)]);
      await clock.advance(FRAME_MS);
    }
    foreground.show();
    await clock.advance(RETURN_GRACE_MS);
    expect(room.tickets).toEqual(['ticket-0']);
    expect(room.sockets).toHaveLength(1);
    expect(room.socket.closedByClient).toBe(false);
    expect(s.status.kind).toBe('joined');
  });

  it('a page frozen 20 s with the socket healthy: the frames queued for it arrive, and no request is sent', async () => {
    const room = new ScriptedRoom();
    const clock = new ManualClock();
    const foreground = new ScriptedForeground();
    const s = await riding(room, clock, foreground);
    foreground.hide();
    clock.suspend(20_000);
    foreground.show();
    // What the socket held for the frozen page, delivered as it wakes.
    room.frame(4, [frameRider(3, 40)]);
    await clock.advance(RETURN_GRACE_MS);
    expect(room.tickets).toEqual(['ticket-0']);
    expect(room.socket.closedByClient).toBe(false);
    expect(s.status.kind).toBe('joined');
  });

  it('hidden past the rejoin window: gone, and no ticket is asked for', async () => {
    const room = new ScriptedRoom();
    const clock = new ManualClock();
    const foreground = new ScriptedForeground();
    const s = await riding(room, clock, foreground);
    foreground.hide();
    room.dieSilently();
    // Frozen: no timer fired and the monotonic clock stood still — only the
    // wall clock knows the rider was away 70 s.
    clock.suspend(70_000);
    foreground.show();
    await clock.advance(RETURN_GRACE_MS);
    expect(s.status).toEqual({ kind: 'gone' });
    await clock.advance(120_000);
    expect(room.tickets).toEqual(['ticket-0']);
    expect(room.sockets).toHaveLength(1);
  });

  it('lost before the app went away, and away past the window: gone at once, with no ticket', async () => {
    const room = new ScriptedRoom();
    const clock = new ManualClock();
    const foreground = new ScriptedForeground();
    const s = await riding(room, clock, foreground);
    room.closeFromServer(1006);
    expect(s.status.kind).toBe('lost');
    foreground.hide();
    clock.suspend(70_000);
    foreground.show();
    expect(s.status).toEqual({ kind: 'gone' });
    await clock.advance(120_000);
    expect(room.tickets).toEqual(['ticket-0']);
  });

  it('resets the backoff on return: a link lost on an 8 s wait asks for a ticket at once, then waits the base', async () => {
    const room = new ScriptedRoom();
    const clock = new ManualClock();
    const foreground = new ScriptedForeground();
    const s = await riding(room, clock, foreground, 1);
    room.ticketAnswer = () => ({ kind: 'unreachable' });
    room.closeFromServer(1006);
    // 0.5 + 1 + 2 + 4 s of failed attempts: the next wait is the 8 s ceiling.
    await clock.advance(7_500);
    expect(room.masses).toHaveLength(5);
    foreground.hide();
    clock.suspend(5_000);
    foreground.show();
    await flush();
    expect(room.masses).toHaveLength(6);
    expect(s.status.kind).toBe('lost');
    await clock.advance(BACKOFF_BASE_MS);
    expect(room.masses).toHaveLength(7);
  });

  it('counts the time away toward giving up: a reconnect that keeps failing stops at the rejoin window, from the room’s last word', async () => {
    const room = new ScriptedRoom();
    const clock = new ManualClock();
    const foreground = new ScriptedForeground();
    const s = await riding(room, clock, foreground, 1);
    foreground.hide();
    room.dieSilently();
    room.ticketAnswer = () => ({ kind: 'unreachable' });
    clock.suspend(40_000);
    foreground.show();
    await clock.advance(RETURN_GRACE_MS);
    expect(s.status.kind).toBe('lost');
    // 40 s were spent away: 15 more, not 55, and the session stops.
    await clock.advance(16_000);
    expect(s.status.kind).toBe('gone');
  });

  it('opens one socket, not two, when a return overtakes a ticket already on its way', async () => {
    const room = new ScriptedRoom();
    const clock = new ManualClock();
    const foreground = new ScriptedForeground();
    const inner = room.link();
    let held: ((answer: TicketAnswer) => void) | undefined;
    let holdNext = false;
    const link: RoomLink = {
      ...inner,
      ticket: (roomId) => {
        if (!holdNext) return inner.ticket(roomId);
        holdNext = false;
        return new Promise((resolve) => {
          held = resolve;
        });
      },
    };
    const s = backgroundable(room, clock, foreground, link);
    await flush();
    room.accept();
    room.welcome(3);
    holdNext = true;
    room.closeFromServer(1006);
    await clock.advance(BACKOFF_BASE_MS);
    expect(held).toBeDefined();
    // The app went away and came back while that ticket was on its way.
    foreground.hide();
    foreground.show();
    await flush();
    expect(room.sockets).toHaveLength(2);
    held?.({ kind: 'ticket', ticket: 'late' });
    await flush();
    expect(room.sockets).toHaveLength(2);
    room.accept();
    room.welcome(3);
    expect(s.status.kind).toBe('joined');
  });

  it('does nothing on a return while the first connection is still being made, nor after leaving', async () => {
    const room = new ScriptedRoom();
    const clock = new ManualClock();
    const foreground = new ScriptedForeground();
    const s = backgroundable(room, clock, foreground);
    await flush();
    foreground.show();
    await flush();
    expect(room.tickets).toEqual(['ticket-0']);
    room.accept();
    room.welcome(3);
    s.leave();
    foreground.show();
    await clock.advance(10_000);
    expect(room.tickets).toEqual(['ticket-0']);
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

  it('has this rider at the same instant as the others, while the room is riding them — #4957', async () => {
    const room = new ScriptedRoom();
    const clock = new ManualClock();
    const s = await joined(room, clock);
    expect(s.ownAt(clock.now())).toBeUndefined();
    room.frame(1, [frameRider(3, 10, 8), frameRider(4, 12, 9)]);
    expect(s.ownAt(clock.now())).toBe(10);
    expect(s.ownAt(clock.now() + 500)).toBeCloseTo(14, 9);
    expect(s.others(clock.now() + 500)[0]?.distanceMetres).toBeCloseTo(16.5, 9);
    // Nothing for longer than anybody is carried: where they are is not known.
    expect(s.ownAt(clock.now() + 10_000)).toBeUndefined();
  });

  it('leaves whoever a race’s standings have across the line where they crossed — #4957', async () => {
    const room = new ScriptedRoom();
    const clock = new ManualClock();
    const s = await joined(room, clock);
    room.frame(1, [frameRider(3, 90), frameRider(4, 100)]);
    room.standings(1, [standingsRider(4, -1, 3, FLAG_FINISHED), standingsRider(3, 0, 3)]);
    expect(s.others(clock.now() + 500)[0]?.distanceMetres).toBe(100);
    expect(s.ownAt(clock.now() + 500)).toBeCloseTo(95, 9);
    // Then this rider: the room is not riding them either.
    room.standings(1, [
      standingsRider(4, -1, 3, FLAG_FINISHED),
      standingsRider(3, 0, 3, FLAG_FINISHED),
    ]);
    expect(s.ownAt(clock.now() + 500)).toBeUndefined();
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
    // Nor held: this ride was not joined as one that starts by its room's clock.
    expect(s.race()).toEqual({ kind: 'not-a-race' });
    room.frame(1, [frameRider(3, 4)]);
    expect(s.race()).toEqual({ kind: 'not-a-race' });
  });
});

describe('an upcoming group ride on its start line — #5130', () => {
  it('counts down on the room’s duration as a race does, and is over with the first frame', async () => {
    const room = new ScriptedRoom();
    const clock = new ManualClock();
    const s = session(room, clock, undefined, true);
    await flush();
    room.accept();
    room.welcome(3);
    await clock.advance(2_000);
    room.send({ type: 'countdown', startsInMs: 10_000 });
    expect(s.race()).toEqual({ kind: 'counting', endsAtLocalMs: 12_000, ride: true });
    await clock.advance(11_000);
    expect(s.race().kind).toBe('counting');
    room.frame(1, [frameRider(3, 0)]);
    expect(s.race()).toEqual({ kind: 'not-a-race' });
  });

  it('is on the line before the room has said a word, where the room starts by its clock', async () => {
    const room = new ScriptedRoom();
    const clock = new ManualClock();
    const s = session(room, clock, undefined, true);
    expect(s.race()).toEqual({ kind: 'waiting', ride: true });
    await flush();
    room.accept();
    room.welcome(3);
    expect(s.race()).toEqual({ kind: 'waiting', ride: true });
    room.frame(1, [frameRider(3, 0)]);
    expect(s.race()).toEqual({ kind: 'not-a-race' });
  });

  it('is held by no room that refused the rider, though it had counted them down', async () => {
    const room = new ScriptedRoom();
    const clock = new ManualClock();
    const s = session(room, clock, undefined, true);
    await flush();
    room.accept();
    room.welcome(3);
    room.send({ type: 'countdown', startsInMs: 60_000 });
    expect(s.race().kind).toBe('counting');
    room.send({ type: 'refuse', reason: 'room-closed' });
    room.closeFromServer(4005, 'room-closed');
    expect(s.status.kind).toBe('refused');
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
    expect(PROTOCOL_VERSION).toBe(7);
    expect(room.socket.sent[0]).toMatchObject({ type: 'hello', protocol: 7 });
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

describe('a draft strength, from this client’s side — #4591', () => {
  /** A session welcomed into a room that says `strength`; rider 3 a metre behind rider 4. */
  async function inRoom(
    kind: 'ride' | 'race',
    strength: number | undefined,
    drafting: 'on' | 'off' = 'on',
  ) {
    const room = new ScriptedRoom();
    const clock = new ManualClock();
    const s = session(room, clock);
    await flush();
    room.accept();
    room.welcome(3, kind, drafting, undefined, undefined, strength);
    room.frame(1, [frameRider(3, 100), frameRider(4, 101)]);
    return { room, clock, s };
  }
  /** The draft model's own `k` for the rider behind, from the frame above. */
  const K = fieldDraftFactors([100, 101])[0] as number;
  const strengths = (room: ScriptedRoom) =>
    room.socket.sent.filter((message) => message.type === 'draft-strength');

  it('predicts the race’s k at the room’s strength: none at 0, half the benefit at 50, the model’s own at 100', async () => {
    expect(K).toBeLessThan(0.7);
    expect((await inRoom('race', 0)).s.draftFactor()).toBe(1);
    expect((await inRoom('race', 50)).s.draftFactor()).toBe(draftAtStrength(K, 0.5));
    expect((await inRoom('race', 100)).s.draftFactor()).toBe(K);
    // A room that says none — an instance before version 7 — is full strength.
    expect((await inRoom('race', undefined)).s.draftFactor()).toBe(K);
  });

  it('says what the rider rides at, and that only a group ride’s rider may move it', async () => {
    expect((await inRoom('race', 50)).s.draftStrength()).toEqual({
      percent: 50,
      adjustable: false,
    });
    expect((await inRoom('ride', 100)).s.draftStrength()).toEqual({
      percent: 100,
      adjustable: true,
    });
    // Nothing to move with drafting off, or in a room that says no strength.
    expect((await inRoom('ride', 100, 'off')).s.draftStrength()).toBeUndefined();
    expect((await inRoom('ride', undefined)).s.draftStrength()).toBeUndefined();
  });

  it('rides the rider’s own strength at once in a group ride, and tells the room with the next report', async () => {
    const { room, clock, s } = await inRoom('ride', 100);
    s.setDraftStrength(30);
    expect(s.draftStrength()).toEqual({ percent: 30, adjustable: true });
    expect(s.draftFactor()).toBe(draftAtStrength(K, 0.3));
    expect(strengths(room)).toEqual([]);
    await clock.advance(500);
    const sent = room.socket.sent.filter((message) => message.type !== 'hello');
    // Before the report, on the one sequence the reports count on.
    expect(sent.map((message) => message.type)).toEqual(['draft-strength', 'report']);
    expect(sent[0]).toMatchObject({ type: 'draft-strength', sequence: 1, percent: 30 });
    expect(sent[1]).toMatchObject({ type: 'report', sequence: 2 });
    // And it names no rider: the room knows whose connection it is.
    expect(Object.keys(JSON.parse(room.socket.texts[1] as string) as object).sort()).toEqual([
      'atMs',
      'percent',
      'sequence',
      'type',
    ]);
  });

  it('sends one a report however fast the control moves, with where it came to rest, and none while it stands', async () => {
    const { room, clock, s } = await inRoom('ride', 100);
    for (let percent = 99; percent >= 40; percent -= 1) s.setDraftStrength(percent);
    await clock.advance(500);
    expect(strengths(room)).toMatchObject([{ percent: 40 }]);
    // Two more reports, inside the frame-silence bound.
    await clock.advance(1_000);
    expect(strengths(room)).toHaveLength(1);
    s.setDraftStrength(75);
    await clock.advance(500);
    expect(strengths(room)).toMatchObject([{ percent: 40 }, { percent: 75 }]);
  });

  /** The link dies and the room welcomes the session again: seat `riderId`, at `strength`. */
  async function rejoin(
    room: ScriptedRoom,
    clock: ManualClock,
    riderId: number,
    strength: number,
  ): Promise<void> {
    room.closeFromServer(1006);
    await clock.advance(BACKOFF_BASE_MS);
    room.accept();
    room.welcome(riderId, 'ride', 'on', undefined, undefined, strength);
  }

  /**
   * The room's next frame, acknowledging the newest report this link carried
   * — as `apps/instance` §`room.ts` does: `ackSequence` is the last REPORT it
   * admitted on the connection, and it reads a connection's messages in order.
   */
  function acknowledge(room: ScriptedRoom, tick: number): void {
    const reports = room.socket.sent.flatMap((message) =>
      message.type === 'report' ? [message.sequence] : [],
    );
    const newest = reports.at(-1);
    if (newest === undefined) throw new Error('no report to acknowledge');
    room.frame(tick, [frameRider(3, 100), frameRider(4, 101)], { ackSequence: newest });
  }

  it('keeps its strength over a rejoin to the seat that kept it, and does not say it again', async () => {
    const { room, clock, s } = await inRoom('ride', 100);
    s.setDraftStrength(20);
    await clock.advance(500);
    // Not acknowledged, and the welcome says it arrived all the same.
    await rejoin(room, clock, 3, 20);
    expect(s.draftStrength()).toEqual({ percent: 20, adjustable: true });
    await clock.advance(1_000);
    // The new link carried reports, and no strength: the room has it.
    expect(room.socket.sent.some((message) => message.type === 'report')).toBe(true);
    expect(strengths(room)).toEqual([]);
  });

  it('says it again after a rejoin onto a new seat, with the new link’s first report', async () => {
    const { room, clock, s } = await inRoom('ride', 100);
    s.setDraftStrength(20);
    await clock.advance(500);
    // The room had it: this session knows the seat at 20 %.
    acknowledge(room, 2);
    // The seat was given up meanwhile: another number, at the room's strength.
    await rejoin(room, clock, 7, 100);
    expect(s.draftStrength()).toEqual({ percent: 20, adjustable: true });
    await clock.advance(500);
    expect(strengths(room)).toMatchObject([{ percent: 20 }]);
  });

  // #4602, the review of #4601: device A holds 20 %, device B takes the seat
  // and sets 55 %, A reconnects. Until #4602 the seat went back to 20 %.
  it('drops its own strength when its seat is welcomed at another figure than it last said: the newest setting wins', async () => {
    const { room, clock, s } = await inRoom('ride', 100);
    s.setDraftStrength(20);
    await clock.advance(500);
    expect(strengths(room)).toMatchObject([{ percent: 20 }]);
    acknowledge(room, 2);
    await rejoin(room, clock, 3, 55);
    room.frame(2, [frameRider(3, 100), frameRider(4, 101)]);
    expect(s.draftStrength()).toEqual({ percent: 55, adjustable: true });
    expect(s.draftFactor()).toBe(draftAtStrength(K, 0.55));
    await clock.advance(1_000);
    expect(strengths(room)).toEqual([]);
    // Welcomed at 55 % again, it stays there: no wish is left to say.
    await rejoin(room, clock, 3, 55);
    await clock.advance(1_000);
    expect(s.draftStrength()?.percent).toBe(55);
    expect(strengths(room)).toEqual([]);
    // And the rider may move it from there, as before.
    s.setDraftStrength(70);
    await clock.advance(500);
    expect(strengths(room)).toMatchObject([{ percent: 70 }]);
  });

  // The review of #4712. `#send` answering `true` means the socket took the
  // text, which a link that is dead but not yet closed does too. The room
  // then still holds the old figure and welcomes the seat at it: that is a
  // lost message, not a setting from somewhere else.
  it('says again a strength the room never acknowledged, when its seat is welcomed at the figure it had before', async () => {
    const { room, clock, s } = await inRoom('ride', 100);
    s.setDraftStrength(20);
    await clock.advance(500);
    expect(strengths(room)).toMatchObject([{ percent: 20 }]);
    // No frame acknowledged it; the link dies; the same seat, still at 100 %.
    await rejoin(room, clock, 3, 100);
    expect(s.draftStrength()).toEqual({ percent: 20, adjustable: true });
    await clock.advance(500);
    // On the new link, before its first report.
    const sent = room.socket.sent.filter((message) => message.type !== 'hello');
    expect(sent.map((message) => message.type)).toEqual(['draft-strength', 'report']);
    expect(sent[0]).toMatchObject({ percent: 20 });
    // Once the new link's report is acknowledged the room has it: a rejoin
    // at 20 % says nothing more.
    acknowledge(room, 3);
    await rejoin(room, clock, 3, 20);
    await clock.advance(1_000);
    expect(s.draftStrength()?.percent).toBe(20);
    expect(strengths(room)).toEqual([]);
  });

  // The same welcome as the test above — the same seat, at 100 % — after the
  // room HAD the strength: another device put the seat back, and that wins.
  it('drops a strength the room acknowledged when its seat is welcomed back at the figure before it', async () => {
    const { room, clock, s } = await inRoom('ride', 100);
    s.setDraftStrength(20);
    await clock.advance(500);
    acknowledge(room, 2);
    await rejoin(room, clock, 3, 100);
    expect(s.draftStrength()).toEqual({ percent: 100, adjustable: true });
    await clock.advance(1_000);
    expect(strengths(room)).toEqual([]);
  });

  it('does not take a frame from before the strength as the room having it', async () => {
    const { room, clock, s } = await inRoom('ride', 100);
    await clock.advance(500);
    s.setDraftStrength(20);
    await clock.advance(500);
    const sent = room.socket.sent.flatMap((message) =>
      message.type === 'hello' ? [] : [[message.type, message.sequence]],
    );
    expect(sent).toEqual([
      ['report', 1],
      ['draft-strength', 2],
      ['report', 3],
    ]);
    // The room's tick was taken before it read the strength: report 1 only.
    room.frame(2, [frameRider(3, 100), frameRider(4, 101)], { ackSequence: 1 });
    await rejoin(room, clock, 3, 100);
    expect(s.draftStrength()?.percent).toBe(20);
    await clock.advance(500);
    expect(strengths(room)).toMatchObject([{ percent: 20 }]);
  });

  it('knows an unacknowledged strength of its own in a welcome, and keeps the one the rider moved to after it', async () => {
    const { room, clock, s } = await inRoom('ride', 100);
    s.setDraftStrength(35);
    await clock.advance(500);
    s.setDraftStrength(20);
    await clock.advance(500);
    expect(strengths(room)).toMatchObject([{ percent: 35 }, { percent: 20 }]);
    // Neither was acknowledged. The first arrived, the second was lost.
    await rejoin(room, clock, 3, 35);
    expect(s.draftStrength()).toEqual({ percent: 20, adjustable: true });
    await clock.advance(500);
    expect(strengths(room)).toMatchObject([{ percent: 20 }]);
  });

  it('reads a figure it said, had acknowledged and then moved on from as another device’s when a welcome says it', async () => {
    const { room, clock, s } = await inRoom('ride', 100);
    s.setDraftStrength(35);
    await clock.advance(500);
    acknowledge(room, 2);
    s.setDraftStrength(20);
    await clock.advance(500);
    acknowledge(room, 3);
    // The room held 20 %. It says 35 %: somebody set that after this session did.
    await rejoin(room, clock, 3, 35);
    expect(s.draftStrength()).toEqual({ percent: 35, adjustable: true });
    await clock.advance(1_000);
    expect(strengths(room)).toEqual([]);
  });

  it('says a strength once on a link, acknowledged or not, and says the figure before it when the rider goes back', async () => {
    const { room, clock, s } = await inRoom('ride', 100);
    s.setDraftStrength(20);
    await clock.advance(2_000);
    expect(strengths(room)).toMatchObject([{ percent: 20 }]);
    // Back to what the welcome said, which is not what the room will hold.
    s.setDraftStrength(100);
    await clock.advance(500);
    expect(strengths(room)).toMatchObject([{ percent: 20 }, { percent: 100 }]);
    acknowledge(room, 2);
    await clock.advance(1_000);
    expect(strengths(room)).toHaveLength(2);
  });

  it('keeps a strength it has not said yet over a rejoin to the seat as it knew it', async () => {
    const { room, clock, s } = await inRoom('ride', 100);
    await clock.advance(500);
    // Moved, and the link is lost before the next report could say it.
    s.setDraftStrength(45);
    await rejoin(room, clock, 3, 100);
    expect(s.draftStrength()).toEqual({ percent: 45, adjustable: true });
    await clock.advance(500);
    expect(strengths(room)).toMatchObject([{ percent: 45 }]);
  });

  // The review of #4601: an app started again, or a second device, on a seat
  // that kept a strength. The welcome is all this session has to go on.
  it('starts a session that never held a strength at the one its seat is welcomed at, and says nothing', async () => {
    const { room, clock, s } = await inRoom('ride', 0);
    expect(s.draftStrength()).toEqual({ percent: 0, adjustable: true });
    // The prediction is the room's: no draft at all, a metre behind a wheel.
    expect(s.draftFactor()).toBe(1);
    await clock.advance(1_000);
    expect(strengths(room)).toEqual([]);
    // And the rider may still move it from there.
    s.setDraftStrength(60);
    expect(s.draftFactor()).toBe(draftAtStrength(K, 0.6));
    await clock.advance(500);
    expect(strengths(room)).toMatchObject([{ percent: 60 }]);
    expect((await inRoom('ride', 35)).s.draftFactor()).toBe(draftAtStrength(K, 0.35));
  });

  it('sends nothing in a race, with drafting off, or to a room that says no strength', async () => {
    for (const [kind, strength, drafting] of [
      ['race', 50, 'on'],
      ['ride', 100, 'off'],
      ['ride', undefined, 'on'],
    ] as const) {
      const { room, clock, s } = await inRoom(kind, strength, drafting);
      const before = s.draftFactor();
      s.setDraftStrength(0);
      expect(s.draftFactor()).toBe(before);
      await clock.advance(2_000);
      expect(strengths(room), `${kind} ${String(strength)} ${drafting}`).toEqual([]);
    }
  });

  it('keeps no strength that is not a whole percent from 0 to 100', async () => {
    const { room, clock, s } = await inRoom('ride', 100);
    for (const bad of [-1, 101, 50.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      s.setDraftStrength(bad);
      expect(s.draftStrength()?.percent, String(bad)).toBe(100);
    }
    await clock.advance(1_000);
    expect(strengths(room)).toEqual([]);
    s.setDraftStrength(0);
    s.setDraftStrength(100);
    expect(s.draftStrength()?.percent).toBe(100);
  });
});

describe('a draft strength set before the ride, on the room panel — #4602', () => {
  /** A session made holding `wish`, welcomed onto seat 3 a metre behind rider 4. */
  async function startedAt(
    wish: number | undefined,
    kind: 'ride' | 'race',
    strength: number | undefined,
    drafting: 'on' | 'off' = 'on',
  ) {
    const room = new ScriptedRoom();
    const clock = new ManualClock();
    const s = new RoomSession({
      roomId: 'room-1',
      link: room.link(),
      timers: clock,
      now: clock.now,
      physicsVersion: PHYSICS_VERSION,
      sample: () => ({ powerWatts: 200, cadenceRpm: 90 }),
      random: () => 0,
      draftStrengthPercent: wish,
    });
    await flush();
    room.accept();
    room.welcome(3, kind, drafting, undefined, undefined, strength);
    room.frame(1, [frameRider(3, 100), frameRider(4, 101)]);
    return { room, clock, s };
  }
  const K = fieldDraftFactors([100, 101])[0] as number;
  const strengths = (room: ScriptedRoom) =>
    room.socket.sent.filter((message) => message.type === 'draft-strength');

  it('rides it from the welcome, and tells the room with the first report', async () => {
    const { room, clock, s } = await startedAt(35, 'ride', 100);
    expect(s.draftStrength()).toEqual({ percent: 35, adjustable: true });
    expect(s.draftFactor()).toBe(draftAtStrength(K, 0.35));
    expect(strengths(room)).toEqual([]);
    await clock.advance(500);
    const sent = room.socket.sent.filter((message) => message.type !== 'hello');
    expect(sent.map((message) => message.type)).toEqual(['draft-strength', 'report']);
    expect(sent[0]).toMatchObject({ type: 'draft-strength', sequence: 1, percent: 35 });
    // Once: it stands, so the reports after it carry none.
    await clock.advance(1_000);
    expect(strengths(room)).toHaveLength(1);
  });

  it('outranks what a kept seat is welcomed at: it is the rider’s newest setting', async () => {
    const { room, clock, s } = await startedAt(35, 'ride', 80);
    expect(s.draftStrength()?.percent).toBe(35);
    await clock.advance(500);
    expect(strengths(room)).toMatchObject([{ percent: 35 }]);
  });

  it('says nothing where the seat is welcomed at it already', async () => {
    for (const figure of [100, 40, 0]) {
      const { room, clock, s } = await startedAt(figure, 'ride', figure);
      expect(s.draftStrength()?.percent, String(figure)).toBe(figure);
      await clock.advance(1_000);
      expect(strengths(room), String(figure)).toEqual([]);
    }
  });

  // The review of #4712: a phone says the panel's figure once, with the first
  // report, and has no slider on the ride to put it back.
  it('is said again when the link that carried it died before the room acknowledged it', async () => {
    const { room, clock, s } = await startedAt(35, 'ride', 100);
    await clock.advance(500);
    expect(strengths(room)).toMatchObject([{ percent: 35 }]);
    room.closeFromServer(1006);
    await clock.advance(BACKOFF_BASE_MS);
    room.accept();
    // The room never had it: the same seat, at the room's own figure still.
    room.welcome(3, 'ride', 'on', undefined, undefined, 100);
    expect(s.draftStrength()).toEqual({ percent: 35, adjustable: true });
    await clock.advance(500);
    expect(strengths(room)).toMatchObject([{ percent: 35 }]);
  });

  it('is dropped when the room acknowledged it and the seat is then welcomed at another figure', async () => {
    const { room, clock, s } = await startedAt(35, 'ride', 100);
    await clock.advance(500);
    expect(room.socket.sent.at(-1)).toMatchObject({ type: 'report', sequence: 2 });
    room.frame(2, [frameRider(3, 100), frameRider(4, 101)], { ackSequence: 2 });
    room.closeFromServer(1006);
    await clock.advance(BACKOFF_BASE_MS);
    room.accept();
    // Set from another device meanwhile: back at 100 %.
    room.welcome(3, 'ride', 'on', undefined, undefined, 100);
    expect(s.draftStrength()).toEqual({ percent: 100, adjustable: true });
    await clock.advance(1_000);
    expect(strengths(room)).toEqual([]);
  });

  it('is said again on a new seat, acknowledged on the first or not', async () => {
    for (const acknowledged of [true, false]) {
      const { room, clock, s } = await startedAt(35, 'ride', 100);
      await clock.advance(500);
      if (acknowledged) {
        room.frame(2, [frameRider(3, 100), frameRider(4, 101)], { ackSequence: 2 });
      }
      room.closeFromServer(1006);
      await clock.advance(BACKOFF_BASE_MS);
      room.accept();
      room.welcome(7, 'ride', 'on', undefined, undefined, 100);
      expect(s.draftStrength()?.percent, String(acknowledged)).toBe(35);
      await clock.advance(500);
      expect(strengths(room), String(acknowledged)).toMatchObject([{ percent: 35 }]);
    }
  });

  it('is said after a link lost before the first report could say it', async () => {
    const { room, clock, s } = await startedAt(35, 'ride', 100);
    room.closeFromServer(1006);
    await clock.advance(BACKOFF_BASE_MS);
    room.accept();
    room.welcome(3, 'ride', 'on', undefined, undefined, 100);
    expect(s.draftStrength()?.percent).toBe(35);
    await clock.advance(500);
    expect(strengths(room)).toMatchObject([{ percent: 35 }]);
  });

  it('is kept through a room that said no strength and says one after a rejoin: nobody set that figure', async () => {
    const { room, clock, s } = await startedAt(35, 'ride', undefined);
    expect(s.draftStrength()).toBeUndefined();
    room.closeFromServer(1006);
    await clock.advance(BACKOFF_BASE_MS);
    room.accept();
    room.welcome(3, 'ride', 'on', undefined, undefined, 100);
    expect(s.draftStrength()?.percent).toBe(35);
    await clock.advance(500);
    expect(strengths(room)).toMatchObject([{ percent: 35 }]);
  });

  it('is not kept in a race, with drafting off, by a room that says no strength, or when it is no whole percent', async () => {
    for (const [wish, kind, strength, drafting, ridden] of [
      [35, 'race', 50, 'on', { percent: 50, adjustable: false }],
      [35, 'ride', 100, 'off', undefined],
      [35, 'ride', undefined, 'on', undefined],
      [50.5, 'ride', 100, 'on', { percent: 100, adjustable: true }],
      [-1, 'ride', 100, 'on', { percent: 100, adjustable: true }],
      [101, 'ride', 100, 'on', { percent: 100, adjustable: true }],
      [Number.NaN, 'ride', 100, 'on', { percent: 100, adjustable: true }],
    ] as const) {
      const { room, clock, s } = await startedAt(wish, kind, strength, drafting);
      const label = `${String(wish)} ${kind} ${String(strength)} ${drafting}`;
      expect(s.draftStrength(), label).toEqual(ridden);
      await clock.advance(1_000);
      expect(strengths(room), label).toEqual([]);
    }
  });
});
