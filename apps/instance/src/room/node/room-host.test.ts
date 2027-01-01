// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The Node adapter's own behaviour (#780), over real `ws` sockets on loopback:
 * backpressure, the keepalive through a proxy that closes idle connections,
 * a dead peer, and results handed on as they become final.
 */

import { EventEmitter } from 'node:events';
import { createServer, Socket, type AddressInfo } from 'node:net';

import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';

import { decodeRoomMessage, FLAG_PLAUSIBILITY, type Frame } from '@onyourleft/protocol';

import { admitByTable, FLAT_COURSE, helloText, reportText } from '../core/room-testing.ts';
import { roomSettings, type RoomSettings } from '../core/settings.ts';
import { serveHost, silentPeer, until } from './node-room-testing.ts';
import type { RaceStarter } from '../room-plan.ts';
import {
  RoomHost,
  type HostOptions,
  type RoomFlagRaised,
  type RoomResult,
  type SeatCounts,
} from './room-host.ts';

/**
 * The bound of a wait inside a case that has Vitest's 5 s (#2567). A wait
 * reached late in a case fails as Vitest's timeout rather than by name.
 */
const WAIT_MS = 3_000;

const admit = admitByTable();
const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function hosted(
  settings: RoomSettings,
  options: Partial<HostOptions>,
  startedBy: RaceStarter = 'any-seated-rider',
  probation: () => boolean = () => false,
) {
  const host = new RoomHost({
    now: () => Date.now(),
    admit: (_roomId, ticket) => Promise.resolve(admit(ticket)),
    pingIntervalMs: 0,
    ...options,
  });
  const accepted: WebSocket[] = [];
  const served = await serveHost(
    () => host,
    settings,
    { noServer: true },
    (ws) => {
      accepted.push(ws);
    },
    startedBy,
    probation,
  );
  cleanups.push(async () => {
    await host.stop({ code: 1001, reason: 'server-stopping' }, 200);
    await served.close();
  });
  return { host, url: served.url, accepted };
}

function client(url: string, options: ConstructorParameters<typeof WebSocket>[2] = {}) {
  const socket = new WebSocket(url, options);
  const frames: Frame[] = [];
  let closed: { code: number } | undefined;
  socket.on('message', (data) => {
    const parsed = JSON.parse((data as Buffer).toString('utf8')) as { type: string };
    if (parsed.type === 'frame') frames.push(parsed as Frame);
  });
  socket.on('close', (code) => {
    closed = { code };
  });
  socket.on('error', () => undefined);
  cleanups.push(() => socket.terminate());
  const open = new Promise<void>((done, failed) => {
    socket.once('open', () => done());
    socket.once('error', failed);
  });
  return {
    socket,
    frames,
    open,
    get closed() {
      return closed;
    },
  };
}

describe('backpressure — #780 criterion 4', () => {
  it('lets go of a client that stops reading once its unsent bytes pass the limit, and never makes a tick wait for it', async () => {
    // Driven: the test fires the ticks itself, one room second apart, as fast
    // as the sockets drain — so a stalled socket fills in a second rather than
    // in the minutes a 1 Hz room would take — and times every tick.
    let nowMs = 0;
    const LIMIT = 64 * 1024;
    const { host, url, accepted } = await hosted(
      roomSettings({
        kind: 'ride',
        ridingPosition: 'hoods',
        course: FLAT_COURSE,
        countdownMs: 0,
        // Long enough that a dropped rider stays in every frame for the test.
        rejoinWindowMs: 1_000_000_000,
        capacity: 100,
      }),
      { now: () => nowMs, driven: true, maxBufferedBytes: LIMIT },
    );
    // Ninety-six riders seated and then dropped, so every frame carries a full
    // field (about 8 KB) while only four sockets are written to.
    const field = Array.from({ length: 96 }, () => client(url));
    await Promise.all(field.map((passing) => passing.open));
    field.forEach((passing, i) => passing.socket.send(helloText(`ticket-field-${String(i)}`)));
    await until(() => host.view('conformance')?.seats.length === 96, 'the field seated');
    for (const passing of field) passing.socket.close();
    await until(
      () => host.view('conformance')?.seats.every((seat) => seat.state === 'held') === true,
      'the field dropped',
    );
    const readers: ReturnType<typeof client>[] = [];
    for (let i = 0; i < 3; i += 1) {
      const reader = client(url);
      await reader.open;
      reader.socket.send(helloText(`ticket-reader-${String(i)}`));
      readers.push(reader);
    }
    const stalled = client(url);
    await stalled.open;
    stalled.socket.send(helloText('ticket-stalled'));
    await until(() => host.view('conformance')?.seats.length === 100, 'a full room');
    // It stops reading. What the SERVER sees of that is a socket whose writes
    // never drain — the kernel's buffers are full — and that is made exactly
    // so: its side of the connection is corked, so every frame sent to it
    // waits in this process and counts in `bufferedAmount`. Stopping the
    // client's read instead depends on how much the kernel buffers first:
    // about a megabyte on macOS and several on the CI runner's Linux, where
    // the same test ran past its 60 s before the limit was reached.
    const stalledOnServer = accepted.at(-1) as unknown as { _socket: Socket };
    stalledOnServer._socket.cork();

    const tickMs: number[] = [];
    let ticks = 0;
    while ((host.metrics().refusals['too-slow'] ?? 0) === 0 && ticks < 200) {
      nowMs += 1_000;
      const started = performance.now();
      host.tick('conformance');
      tickMs.push(performance.now() - started);
      ticks += 1;
      // Let the sockets write, and the readers read, between ticks.
      await new Promise((done) => setImmediate(done));
    }
    expect(host.metrics().refusals['too-slow']).toBe(1);
    const seat = host.view('conformance')?.seats.find((s) => s.athleteId === 'stalled');
    // Let go, not thrown out: a held seat, coasting, rejoinable.
    expect(seat?.state).toBe('held');
    expect(stalled.frames.length).toBeLessThan(ticks);
    // Every reader was sent every tick's frame…
    await until(
      () => readers.every((r) => r.frames.length >= ticks),
      'every frame to arrive',
      WAIT_MS,
    );
    // …and no tick waited on the stalled socket. A 100-rider tick is about
    // 10 ms of physics on a developer's machine (measured: median 10.5 ms,
    // worst 147 ms with a collection in it), and coverage and a two-core
    // runner slow it several times over; the bound is half the frame
    // interval, 500 ms, which a tick that waited for the stalled socket to
    // drain would miss by the whole stall.
    tickMs.sort((a, b) => a - b);
    expect(tickMs[Math.floor(tickMs.length * 0.99)]).toBeLessThan(500);
  });
});

/** A TCP proxy that closes both sides after `idleMs` with no byte in either direction. */
async function idleClosingProxy(target: string, idleMs: number) {
  const { hostname, port } = new URL(target);
  let closedForIdle = 0;
  const server = createServer((inbound) => {
    const outbound = new Socket();
    outbound.connect(Number(port), hostname);
    let timer = setTimeout(close, idleMs);
    function touch(): void {
      clearTimeout(timer);
      timer = setTimeout(close, idleMs);
    }
    function close(): void {
      closedForIdle += 1;
      inbound.destroy();
      outbound.destroy();
    }
    inbound.on('data', (chunk) => {
      touch();
      outbound.write(chunk);
    });
    outbound.on('data', (chunk) => {
      touch();
      inbound.write(chunk);
    });
    inbound.on('close', () => {
      clearTimeout(timer);
      outbound.destroy();
    });
    outbound.on('close', () => {
      clearTimeout(timer);
      inbound.destroy();
    });
    inbound.on('error', () => undefined);
    outbound.on('error', () => undefined);
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const address = server.address() as AddressInfo;
  cleanups.push(
    () =>
      new Promise<void>((done) => {
        server.close(() => done());
      }),
  );
  return {
    url: target.replace(`:${port}`, `:${String(address.port)}`),
    get closedForIdle() {
      return closedForIdle;
    },
  };
}

describe('the keepalive — #780 criterion 8, through a proxy that closes idle sockets', () => {
  const lobby = () => roomSettings({ kind: 'race', ridingPosition: 'hoods', course: FLAT_COURSE });
  /** The proxy's idle timeout, in wall milliseconds. */
  const PROXY_IDLE_MS = 400;

  it('pings often enough that a quiet lobby’s socket outlives the proxy’s idle timeout several times over', async () => {
    // #2567: a 100 ms ping through a 400 ms idle timeout, for three of them —
    // the ratios of 250 ms through 1 s for 3 s, in two fifths of the time.
    const { url } = await hosted(lobby(), { pingIntervalMs: 100 });
    const proxy = await idleClosingProxy(url, PROXY_IDLE_MS);
    const rider = client(proxy.url);
    await rider.open;
    rider.socket.send(helloText('ticket-ann'));
    await new Promise((done) => setTimeout(done, 3 * PROXY_IDLE_MS));
    expect(rider.closed).toBeUndefined();
    expect(proxy.closedForIdle).toBe(0);
  });

  it('control: with no ping, the same proxy closes the same quiet socket', async () => {
    const { url } = await hosted(lobby(), { pingIntervalMs: 0 });
    const proxy = await idleClosingProxy(url, PROXY_IDLE_MS);
    const rider = client(proxy.url);
    await rider.open;
    rider.socket.send(helloText('ticket-ann'));
    await until(() => rider.closed !== undefined, 'the proxy to close it', 4_000);
    expect(proxy.closedForIdle).toBe(1);
  });

  it('terminates a peer that stops answering pings, and the room holds its seat', async () => {
    const { host, url } = await hosted(
      roomSettings({ kind: 'ride', ridingPosition: 'hoods', course: FLAT_COURSE, countdownMs: 0 }),
      { pingIntervalMs: 100 },
    );
    const silent = client(url, { autoPong: false });
    await silent.open;
    silent.socket.send(helloText('ticket-ann'));
    await until(() => silent.closed !== undefined, 'the silent peer to be let go', 3_000);
    expect(silent.closed?.code).toBe(1006);
    await until(() => host.view('conformance')?.seats[0]?.state === 'held', 'the seat to be held');
  });
});

describe('who may start a race — the owner’s ruling of 2026-09-30', () => {
  const race = (): RoomSettings =>
    roomSettings({
      kind: 'race',
      ridingPosition: 'hoods',
      course: { ...FLAT_COURSE, lengthMetres: 40 },
      countdownMs: 10_000,
    });

  async function onTheLine(startedBy: RaceStarter) {
    const { host, url } = await hosted(race(), { driven: true }, startedBy);
    const ann = client(url);
    const bob = client(url);
    await Promise.all([ann.open, bob.open]);
    ann.socket.send(helloText('ticket-ann'));
    bob.socket.send(helloText('ticket-bob'));
    await until(
      () =>
        host.view('conformance')?.seats.filter((seat) => seat.state === 'connected').length === 2,
      'both seated and connected',
    );
    return host;
  }

  it('refuses a rider who did not make the room, and one not on the line, and starts it for its creator', async () => {
    const host = await onTheLine({ creator: 'ann' });
    // Bob is seated and connected, and did not make the room.
    expect(host.start('conformance', 'bob')).toBe(false);
    // Somebody not seated at all.
    expect(host.start('conformance', 'cat')).toBe(false);
    expect(host.view('conformance')?.phase).toBe('lobby');
    // Ann made it, and is on the line.
    expect(host.start('conformance', 'ann')).toBe(true);
    expect(host.view('conformance')?.phase).toBe('countdown');
  });

  it('refuses everybody in a rider’s room whose creator is gone — it fails closed', async () => {
    const host = await onTheLine({ creator: null });
    expect(host.start('conformance', 'ann')).toBe(false);
    expect(host.start('conformance', 'bob')).toBe(false);
    expect(host.view('conformance')?.phase).toBe('lobby');
  });

  it('lets any rider on the line start a room an operator opened, which has no creator', async () => {
    const host = await onTheLine('any-seated-rider');
    expect(host.start('conformance', 'cat')).toBe(false);
    expect(host.start('conformance', 'bob')).toBe(true);
    expect(host.view('conformance')?.phase).toBe('countdown');
  });
});

describe('results — handed on as each becomes final, not at the end', () => {
  it('reports a finisher at once, with their time, while the rest of the race rides on', async () => {
    const results: RoomResult[] = [];
    let nowMs = 0;
    const { host, url } = await hosted(
      roomSettings({
        kind: 'race',
        ridingPosition: 'hoods',
        course: { ...FLAT_COURSE, lengthMetres: 40 },
        countdownMs: 0,
      }),
      { now: () => nowMs, driven: true, onResult: (_room, result) => results.push(result) },
    );
    const ann = client(url);
    const bob = client(url);
    await Promise.all([ann.open, bob.open]);
    ann.socket.send(helloText('ticket-ann'));
    bob.socket.send(helloText('ticket-bob'));
    await until(() => host.view('conformance')?.seats.length === 2, 'both seated');
    host.start('conformance');
    for (let second = 1; second <= 12 && results.length === 0; second += 1) {
      nowMs = second * 1000 - 500;
      ann.socket.send(reportText(second, nowMs, 600));
      await new Promise((done) => setTimeout(done, 5));
      nowMs = second * 1000;
      host.tick('conformance');
    }
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ athleteId: 'ann', flags: expect.any(Number) as number });
    expect(results[0]?.finishMs).toBeGreaterThan(0);
    // #785: the place the room gave, and the published figure — W/kg, never watts.
    expect(results[0]?.place).toBe(1);
    expect(results[0]?.wattsPerKilogram).toBeGreaterThan(5);
    expect(results[0]?.flaggedDurationsSeconds).toEqual([]);
    expect(
      Object.keys(results[0] ?? {}).some((key) => /watts(?!PerKilogram)|power/i.test(key)),
    ).toBe(false);
    expect(host.view('conformance')?.phase).toBe('running');
  });

  it('says a race is over once, when the last rider is off the road — and not while one finisher waits', async () => {
    const finished: string[] = [];
    let nowMs = 0;
    const { host, url } = await hosted(
      roomSettings({
        kind: 'race',
        ridingPosition: 'hoods',
        course: { ...FLAT_COURSE, lengthMetres: 40 },
        countdownMs: 0,
      }),
      { now: () => nowMs, driven: true, onRaceFinished: (roomId) => finished.push(roomId) },
    );
    const ann = client(url);
    const bob = client(url);
    await Promise.all([ann.open, bob.open]);
    ann.socket.send(helloText('ticket-ann'));
    bob.socket.send(helloText('ticket-bob'));
    await until(() => host.view('conformance')?.seats.length === 2, 'both seated');
    host.start('conformance');
    let second = 1;
    const ride = async (riders: readonly (typeof ann)[]): Promise<void> => {
      nowMs = second * 1000 - 500;
      for (const each of riders) each.socket.send(reportText(second, nowMs, 600));
      await new Promise((done) => setTimeout(done, 5));
      nowMs = second * 1000;
      host.tick('conformance');
      second += 1;
    };
    while (
      second <= 12 &&
      host.view('conformance')?.seats.every((seat) => seat.state !== 'finished')
    ) {
      await ride([ann]);
    }
    expect(host.view('conformance')?.phase).toBe('running');
    expect(finished).toEqual([]);
    while (second <= 40 && host.view('conformance')?.phase !== 'finished') await ride([bob]);
    expect(host.view('conformance')?.phase).toBe('finished');
    host.tick('conformance');
    expect(finished).toEqual(['conformance']);
  });
});

describe('the report a room files when a rider breaches a power ceiling — #789, #5316', () => {
  it.each([
    { kind: 'ride', marked: 0 },
    { kind: 'race', marked: FLAG_PLAUSIBILITY },
  ] as const)(
    'is filed once in a $kind, and only a race sends its riders the mark',
    async ({ kind, marked }) => {
      const filed: RoomFlagRaised[] = [];
      let nowMs = 0;
      let handled = 0;
      const { host, url } = await hosted(
        roomSettings({ kind, ridingPosition: 'hoods', course: FLAT_COURSE, countdownMs: 0 }),
        {
          now: () => nowMs,
          driven: true,
          onFlag: (_roomId, flag) => filed.push(flag),
          onHandled: () => (handled += 1),
        },
      );
      const ann = client(url);
      const sent: string[] = [];
      ann.socket.on('message', (data) => sent.push((data as Buffer).toString('utf8')));
      await ann.open;
      ann.socket.send(helloText('ticket-ann'));
      await until(() => handled === 1, 'Ann seated', WAIT_MS);
      host.start('conformance');
      for (let second = 1; second <= 8; second += 1) {
        nowMs = second * 1000 - 500;
        // 1 400 W at 70 kg is 20 W/kg: over the 5 s ceiling of 18, and no other.
        ann.socket.send(reportText(second, nowMs, 1_400));
        await until(() => handled === second + 1, 'the report to arrive', WAIT_MS);
        nowMs = second * 1000;
        host.tick('conformance');
      }
      await until(() => ann.frames.length === 8, 'every frame', WAIT_MS);

      expect(filed).toEqual([
        { athleteId: 'ann', durationSeconds: 5, ceilingWattsPerKilogram: 18, tick: 5 },
      ]);
      const flags = sent.flatMap((text) => {
        const decoded = decodeRoomMessage(text);
        return decoded.ok && decoded.message.type === 'frame'
          ? decoded.message.riders.map((rider) => rider.flags)
          : [];
      });
      expect(flags).toEqual([0, 0, 0, 0, marked, marked, marked, marked]);
    },
  );
});

describe('a rider over the power limits, reported by the room itself', () => {
  // The privacy policy says "In a group ride or a race" (#5174):
  // `apps/web/src/privacy/moderation-data-policy.test.ts` holds it to that.
  it.each(['ride', 'race'] as const)(
    'flags them in a group ride as in a race: a %s',
    async (kind) => {
      const flags: Parameters<NonNullable<HostOptions['onFlag']>>[1][] = [];
      let nowMs = 0;
      const { host, url } = await hosted(
        roomSettings({ kind, ridingPosition: 'hoods', course: FLAT_COURSE, countdownMs: 0 }),
        { now: () => nowMs, driven: true, onFlag: (_room, flag) => flags.push(flag) },
      );
      const ann = client(url);
      await ann.open;
      ann.socket.send(helloText('ticket-ann'));
      await until(() => host.view('conformance')?.seats.length === 1, 'seated');
      host.start('conformance');
      for (let second = 1; second <= 12 && flags.length === 0; second += 1) {
        nowMs = second * 1000 - 500;
        ann.socket.send(reportText(second, nowMs, 2_400));
        await new Promise((done) => setTimeout(done, 5));
        nowMs = second * 1000;
        host.tick('conformance');
      }
      expect(flags).toEqual([
        {
          athleteId: 'ann',
          durationSeconds: 5,
          ceilingWattsPerKilogram: 18,
          tick: expect.any(Number) as number,
        },
      ]);
    },
  );
});

describe('the owner’s view of a room, and ending it — #2612', () => {
  /** A 400 m race two riders are riding, a few seconds in: each has a place and a power. */
  async function aRaceUnderWay() {
    let nowMs = 0;
    const closed: { roomId: string; phase: string }[] = [];
    const { host, url } = await hosted(
      roomSettings({
        kind: 'race',
        ridingPosition: 'hoods',
        course: { ...FLAT_COURSE, lengthMetres: 400 },
        countdownMs: 0,
      }),
      {
        now: () => nowMs,
        driven: true,
        onRoomClosed: (roomId, phase) => closed.push({ roomId, phase }),
      },
    );
    const ann = client(url);
    const bob = client(url);
    await Promise.all([ann.open, bob.open]);
    ann.socket.send(helloText('ticket-ann'));
    bob.socket.send(helloText('ticket-bob'));
    await until(() => host.view('conformance')?.seats.length === 2, 'both seated', WAIT_MS);
    host.start('conformance');
    for (let second = 1; second <= 4; second += 1) {
      nowMs = second * 1000 - 500;
      ann.socket.send(reportText(second, nowMs, POWER_WATTS));
      bob.socket.send(reportText(second, nowMs, POWER_WATTS));
      await new Promise((done) => setTimeout(done, 5));
      nowMs = second * 1000;
      host.tick('conformance');
    }
    return { host, ann, bob, closed };
  }

  /** A power nothing else in a summary could be by accident. */
  const POWER_WATTS = 317;

  it('names the room, its phase and the athletes in it, and none of a seat’s place, speed or power', async () => {
    const { host } = await aRaceUnderWay();
    const view = host.view('conformance');
    const ann = view?.seats.find((seat) => seat.athleteId === 'ann');
    // The planted state is there to leak: a place along the road and a power.
    expect(ann?.distanceMetres).toBeGreaterThan(1);
    expect(ann?.wattsPerKilogram).toBeGreaterThan(0);
    const summaries = host.summaries();
    expect(summaries).toEqual([
      { roomId: 'conformance', phase: 'running', athleteIds: ['ann', 'bob'] },
    ]);
    const text = JSON.stringify(summaries);
    for (const planted of [
      ann?.distanceMetres,
      ann?.speedMetresPerSecond,
      ann?.wattsPerKilogram,
      POWER_WATTS,
    ]) {
      expect(text).not.toContain(String(planted));
    }
  });

  it('closes every socket in it 4005 room-closed, says why first, stops its tick and lets it go once', async () => {
    const { host, ann, bob, closed } = await aRaceUnderWay();
    const told: string[] = [];
    ann.socket.on('message', (data) => told.push((data as Buffer).toString('utf8')));
    expect(host.end('conformance')).toBe(true);
    await until(() => ann.closed !== undefined && bob.closed !== undefined, 'both closed', WAIT_MS);
    expect(ann.closed?.code).toBe(4005);
    expect(bob.closed?.code).toBe(4005);
    expect(told.map((text) => JSON.parse(text) as unknown)).toContainEqual({
      type: 'refuse',
      reason: 'room-closed',
    });
    // Let go at once, in the phase it was in, and never again on the sockets' close.
    expect(closed).toEqual([{ roomId: 'conformance', phase: 'running' }]);
    expect(host.view('conformance')).toBeUndefined();
    expect(host.summaries()).toEqual([]);
    host.tick('conformance');
    expect(closed).toHaveLength(1);
    // A room it does not hold.
    expect(host.end('conformance')).toBe(false);
  });

  it('lets a lobby it ended go once, not again as its last socket closes', async () => {
    const closed: string[] = [];
    const { host, url } = await hosted(
      roomSettings({
        kind: 'race',
        ridingPosition: 'hoods',
        course: { ...FLAT_COURSE, lengthMetres: 400 },
        countdownMs: 10_000,
      }),
      { driven: true, onRoomClosed: (_roomId, phase) => closed.push(phase) },
    );
    const ann = client(url);
    await ann.open;
    ann.socket.send(helloText('ticket-ann'));
    await until(() => host.view('conformance')?.seats.length === 1, 'seated', WAIT_MS);
    expect(host.end('conformance')).toBe(true);
    await until(() => ann.closed !== undefined, 'closed', WAIT_MS);
    // The socket's own close has been handled by the time the client sees it go.
    await new Promise((done) => setTimeout(done, 20));
    expect(closed).toEqual(['lobby']);
  });
});

describe('an instance’s ceilings, as one host applies them — #3749', () => {
  const ride = () =>
    roomSettings({ kind: 'ride', ridingPosition: 'hoods', course: FLAT_COURSE, countdownMs: 0 });

  it('closes a socket that is not seated by its deadline 1008 hello-expected, and lets it go', async () => {
    const gone: string[] = [];
    const { host, url } = await hosted(ride(), {
      helloDeadlineMs: 100,
      onSocketClosed: (socketId) => gone.push(socketId),
    });
    const silent = client(url);
    const rider = client(url);
    await Promise.all([silent.open, rider.open]);
    rider.socket.send(helloText('ticket-ann'));
    await until(() => silent.closed !== undefined, 'the silent socket to close', WAIT_MS);
    expect(silent.closed).toEqual({ code: 1008 });
    await until(() => gone.length === 1, 'the host to let it go', WAIT_MS);
    expect(host.metrics().refusals['hello-expected']).toBe(1);
    // The rider who said hello is past the deadline too, and still riding.
    await new Promise((done) => setTimeout(done, 150));
    expect(rider.closed).toBeUndefined();
  });

  it('asks the ceiling beside the ticket, refuses a new seat it says no to, and gives back each yes', async () => {
    let room = 1;
    let released = 0;
    const told: SeatCounts[] = [];
    const { host, url } = await hosted(ride(), {
      seatCeiling: {
        take: () => {
          const ok = room > 0;
          if (ok) room -= 1;
          return Promise.resolve(ok);
        },
        release: () => {
          released += 1;
        },
      },
      onSeats: (seats) => told.push(seats),
    });
    const ann = client(url);
    await ann.open;
    ann.socket.send(helloText('ticket-ann'));
    await until(() => host.view('conformance')?.seats.length === 1, 'ann seated', WAIT_MS);
    const bob = client(url);
    await bob.open;
    bob.socket.send(helloText('ticket-bob'));
    await until(() => bob.closed !== undefined, 'bob refused', WAIT_MS);
    expect(bob.closed).toEqual({ code: 4007 });
    expect(host.view('conformance')?.seats.map((s) => s.athleteId)).toEqual(['ann']);
    expect(released).toBe(1);
    expect(host.metrics().refusals['instance-full']).toBe(1);
    // Ann drops: her seat is held, and still counted.
    ann.socket.terminate();
    await until(() => told.length === 2, 'the held seat to be told', WAIT_MS);
    // #3793: and whose it is — the room and the athlete — so the router can
    // tell her socket from a stranger's when she comes back.
    expect(told).toEqual([
      { seated: 1, held: 0, holders: [] },
      { seated: 1, held: 1, holders: [['conformance', 'ann']] },
    ]);
  });
});

describe('what an instance’s ceilings take, given back — #3749’s review', () => {
  const ride = () =>
    roomSettings({ kind: 'ride', ridingPosition: 'hoods', course: FLAT_COURSE, countdownMs: 0 });

  it('says a seat is no longer held before it says its probation socket is seated — #3810’s review', async () => {
    // What the router is told, in the order it is told it: with the place
    // freed first it had a free place and the old count of held seats, and
    // took one socket too many until the seats arrived.
    const told: string[] = [];
    let probation = false;
    const { url } = await hosted(
      ride(),
      {
        onSeats: ({ held }) => told.push(`seats held ${String(held)}`),
        onSocketSeated: (socketId) => told.push(`seated ${socketId}`),
      },
      undefined,
      () => probation,
    );
    const ann = client(url);
    await ann.open;
    ann.socket.send(helloText('ticket-ann'));
    await until(() => told.length === 2, 'ann’s seat told', WAIT_MS);
    ann.socket.terminate();
    await until(() => told.length === 3, 'the held seat told', WAIT_MS);
    // She comes back on a socket the router took past its ceiling.
    probation = true;
    const annAgain = client(url);
    await annAgain.open;
    annAgain.socket.send(helloText('ticket-ann'));
    await until(() => told.length === 5, 'her rejoin told', WAIT_MS);
    expect(told).toEqual([
      'seats held 0',
      'seated s1',
      'seats held 1',
      'seats held 0',
      'seated s2',
    ]);
  });

  it('gives a seat grant back when its socket went away while the ticket was being looked up', async () => {
    let released = 0;
    const { url } = await hosted(ride(), {
      // The deadline passes while the ticket is still being looked up.
      helloDeadlineMs: 100,
      admit: (_roomId, ticket) =>
        new Promise((done) => {
          setTimeout(() => done(admit(ticket)), 300);
        }),
      seatCeiling: {
        take: () => Promise.resolve(true),
        release: () => {
          released += 1;
        },
      },
    });
    const ann = client(url);
    await ann.open;
    ann.socket.send(helloText('ticket-ann'));
    await until(() => ann.closed !== undefined, 'the deadline’s close', WAIT_MS);
    expect(ann.closed).toEqual({ code: 1008 });
    await until(() => released === 1, 'the grant given back', WAIT_MS);
  });

  it('tells the router none of a room’s seats once the room is let go', async () => {
    const told: SeatCounts[] = [];
    const { host, url } = await hosted(ride(), { onSeats: (seats) => told.push(seats) });
    const ann = client(url);
    await ann.open;
    ann.socket.send(helloText('ticket-ann'));
    await until(() => told.length === 1, 'ann’s seat told', WAIT_MS);
    expect(told.at(-1)).toEqual({ seated: 1, held: 0, holders: [] });
    expect(host.end('conformance')).toBe(true);
    expect(told.at(-1)).toEqual({ seated: 0, held: 0, holders: [] });
  });

  it('cuts off a socket closed at its hello deadline whose peer never answers the close', async () => {
    const gone: string[] = [];
    const { url } = await hosted(ride(), {
      helloDeadlineMs: 100,
      closeGraceMs: 100,
      onSocketClosed: (socketId) => gone.push(socketId),
    });
    const peer = silentPeer(url);
    expect(await peer.upgraded).toBe(true);
    cleanups.push(() => {
      peer.socket.destroy();
    });
    await until(() => gone.length === 1, 'the silent socket let go', WAIT_MS);
    await peer.closed;
  });

  it('evicts a socket that has said nothing, and never one whose hello is being answered', async () => {
    let answer: (admission: ReturnType<typeof admit>) => void = () => undefined;
    const { host, url } = await hosted(ride(), {
      admit: () =>
        new Promise((done) => {
          answer = done;
        }),
    });
    const quiet = client(url);
    const greeting = client(url);
    await Promise.all([quiet.open, greeting.open]);
    greeting.socket.send(helloText('ticket-ann'));
    await new Promise((done) => setTimeout(done, 50));
    expect(host.evict('s2')).toBe(false);
    expect(host.evict('s1')).toBe(true);
    await until(() => quiet.closed !== undefined, 'the quiet socket evicted', WAIT_MS);
    expect(quiet.closed).toEqual({ code: 4007 });
    answer(admit('ticket-ann'));
    await until(() => host.view('conformance')?.seats.length === 1, 'ann seated', WAIT_MS);
    expect(greeting.closed).toBeUndefined();
  });
});

describe('a socket handed to a host that is stopping — #3841', () => {
  it('is closed 1001 and listens for its errors, so one that fails then does not end the worker', async () => {
    const host = new RoomHost({
      now: () => Date.now(),
      admit: (_roomId, ticket) => Promise.resolve(admit(ticket)),
      pingIntervalMs: 0,
    });
    await host.stop({ code: 1001, reason: 'server-stopping' }, 0);
    // A socket whose peer resets as it is closed: `ws` emits `error` on it.
    const closes: [number, string][] = [];
    const socket = Object.assign(new EventEmitter(), {
      close: (code: number, reason: string) => void closes.push([code, reason]),
    });
    const ride = roomSettings({
      kind: 'ride',
      ridingPosition: 'hoods',
      course: FLAT_COURSE,
      countdownMs: 0,
    });
    host.accept('ride-late', ride, socket as unknown as WebSocket, 'socket-late');
    expect(closes).toEqual([[1001, 'server-stopping']]);
    // An `error` nobody listens for is thrown, out of the worker's event loop.
    expect(() => socket.emit('error', new Error('read ECONNRESET'))).not.toThrow();
  });
});
