// SPDX-License-Identifier: AGPL-3.0-or-later

import { mkdtemp, rm } from 'node:fs/promises';
import { connect, createServer, type Server, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { PHYSICS_VERSION } from '@onyourleft/physics';

import { DEFAULT_BODY_LIMIT_BYTES } from '../config.ts';
import { testConfig } from '../instance-testing.ts';
import { startInstance, type StartedInstance } from '../instance.ts';
import { readServerConfig } from '../server-config.ts';
import { openSqlStore } from '../store/open-sql-store.ts';

/**
 * A REAL instance with one group-ride room in it, for the browser gate's
 * two-page room spec (#782, #771's last criterion): the production
 * `startInstance` — the handler, the identity routes, the room router and a
 * room worker process — on a loopback port, over a SQLite file in a temporary
 * directory, with registration open so two browser contexts can each sign a
 * new rider in.
 *
 * Test support, never shipped: nothing under `src/` but a test imports it;
 * `apps/web/browser/room.browser.spec.ts` loads it by URL, the way
 * `identity.browser.spec.ts` loads `auth/identity-testing.ts`.
 */

export interface RoomGateInstance {
  /** The instance's origin, as a page types it: `http://127.0.0.1:<port>`. */
  readonly origin: string;
  /** The one room it holds: a group ride that starts on its first rider. */
  readonly roomId: string;
  close(): Promise<void>;
}

/**
 * A stand-in for the Cloudflare edge a rider's first instance is reached
 * through (#782, the owner's ruling Q3/Q6 of 2026-09-28): a TCP relay on its
 * own loopback port that passes every byte through untouched, and can be made
 * to do what a tunnel does to a WebSocket — close it from the server's side of
 * the browser, mid-ride, and be unreachable for a moment while it restarts.
 */
export interface RoomGateEdge {
  /** How many WebSocket upgrades have passed through the edge so far. */
  upgrades(): number;
  /**
   * An edge restart: every connection through the edge is dropped at once
   * (the browser sees its room socket close abnormally), and every new one is
   * dropped for `holdMs`. Answers how many WebSockets were dropped.
   */
  restart(holdMs: number): number;
}

/** A {@link RoomGateInstance} reached only through a {@link RoomGateEdge}. */
export interface EdgedRoomGateInstance extends RoomGateInstance {
  readonly edge: RoomGateEdge;
}

/** A WebSocket's opening request, read off the first bytes a browser sends. */
const UPGRADE_REQUEST = /^GET [^\r\n]* HTTP\/1\.1\r\n(?:[^\r\n]+\r\n)*upgrade:\s*websocket\r\n/i;

interface StartedEdge {
  /** The loopback port the edge holds: chosen by the operating system, and kept until `close`. */
  readonly port: number;
  readonly edge: RoomGateEdge;
  /** Where to relay to: the instance's own port, once it holds one. Until then every connection is dropped. */
  relayTo(target: number): void;
  close(): Promise<void>;
}

/** The port a listening server holds, read back from it. */
function heldPort(server: Server): number {
  const address = server.address();
  if (typeof address !== 'object' || address === null) {
    throw new Error('the gate asked for a TCP port and the server holds none');
  }
  return address.port;
}

/**
 * Start the edge: a relay on a loopback port the operating system chooses as
 * it binds (#3762), to the instance at the port given later to `relayTo`.
 *
 * ⚠️ **Never bind a port number this module chose.** A port found free by
 * listening on 0 and letting it go is free only at that moment: anything in the
 * run may take it before it is bound again — another worker's connection, or the
 * next "free" port asked for, since the one just let go can be handed out again.
 * That is the `EADDRINUSE` #3762 saw. So the edge listens on 0 and keeps what it
 * got, and the instance does the same ({@link start}).
 */
async function startEdge(): Promise<StartedEdge> {
  const open = new Set<Socket>();
  const sockets = new Set<Socket>();
  let upgrades = 0;
  let closedUntil = 0;
  let target: number | undefined;
  const server = createServer((browser) => {
    if (target === undefined || Date.now() < closedUntil) {
      browser.destroy();
      return;
    }
    const instance = connect(target, '127.0.0.1');
    open.add(browser);
    open.add(instance);
    browser.once('data', (first: Buffer) => {
      if (UPGRADE_REQUEST.test(first.toString('latin1'))) {
        upgrades += 1;
        sockets.add(browser);
      }
    });
    const drop = (): void => {
      browser.destroy();
      instance.destroy();
      open.delete(browser);
      open.delete(instance);
      sockets.delete(browser);
    };
    for (const end of [browser, instance]) {
      end.on('error', drop);
      end.on('close', drop);
    }
    browser.pipe(instance);
    instance.pipe(browser);
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    port: heldPort(server),
    edge: {
      upgrades: () => upgrades,
      restart: (holdMs) => {
        closedUntil = Date.now() + holdMs;
        const dropped = sockets.size;
        for (const socket of [...open]) socket.destroy();
        return dropped;
      },
    },
    relayTo: (port) => {
      target = port;
    },
    close: async () => {
      for (const socket of [...open]) socket.destroy();
      await new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
      });
    },
  };
}

/**
 * The gate's instance with nothing in front of it that ever restarts.
 *
 * It is still reached through a {@link startEdge} relay, one never restarted:
 * the instance's origin, port and all, is what a page signs in against, so it
 * has to name a port that is already held before the instance starts, and
 * only a listener that is already up can hold one (#3762). The relay is a
 * byte pipe on loopback, so the instance sees the same `127.0.0.1` peer and
 * the same bytes as a page connected straight to it.
 */
export async function startRoomGateInstance(): Promise<RoomGateInstance> {
  const started = await behindEdge('group');
  return {
    origin: started.origin,
    roomId: started.roomId,
    close: async () => {
      await started.close();
    },
  };
}

/**
 * The same instance, reached only through a {@link RoomGateEdge}: its public
 * origin is the edge's, as an instance behind a tunnel names the tunnel's
 * hostname, and nothing on the page knows the instance's own port.
 */
export async function startRoomGateInstanceBehindEdge(): Promise<EdgedRoomGateInstance> {
  return behindEdge('group');
}

/**
 * A LAP RACE behind the edge — #1911: the one room a race of 50 laps of a
 * level 40 m loop, items on, no countdown, so a rider holds an item a few
 * seconds after the start and is still racing a minute later. Any seated
 * rider may start it: an operator's room has no creator (`RaceStarter`).
 */
export async function startLapRaceGateInstanceBehindEdge(): Promise<EdgedRoomGateInstance> {
  return behindEdge('lap-race');
}

async function behindEdge(room: GateRoom): Promise<EdgedRoomGateInstance> {
  const edge = await startEdge();
  let started: StartedGateInstance;
  try {
    started = await start(`http://127.0.0.1:${String(edge.port)}`, room);
  } catch (error: unknown) {
    // Nothing is left listening when the start fails, and its error is the one reported.
    await edge.close();
    throw error;
  }
  edge.relayTo(started.port);
  return {
    origin: started.origin,
    roomId: started.roomId,
    edge: edge.edge,
    close: async () => {
      await edge.close();
      await started.close();
    },
  };
}

/** Which room the gate's instance holds: #782's group ride, or #1911's lap race. */
type GateRoom = 'group' | 'lap-race';

/** A started gate instance, with the port it holds, which only the edge in front of it needs. */
interface StartedGateInstance extends RoomGateInstance {
  readonly port: number;
}

async function start(origin: string, room: GateRoom): Promise<StartedGateInstance> {
  const directory = await mkdtemp(join(tmpdir(), 'oyl-room-gate-'));
  const database = join(directory, 'instance.sqlite');
  const roomId = 'gate-room';

  // The room and its course, written before the instance opens the file: a
  // level five kilometres, no countdown, the default rejoin window.
  const store = await openSqlStore(database);
  await store.putRoom({
    id: roomId,
    kind: room === 'group' ? 'group' : 'race',
    visibility: 'private',
    routeSha256: '0'.repeat(64),
    physicsVersion: PHYSICS_VERSION,
  });
  await store.putRoomCourse({
    roomId,
    lengthMetres: room === 'group' ? 5_000 : 40,
    grades: [[0, 0]],
    ridingPosition: 'hoods',
    capacity: null,
    countdownMs: 0,
    rejoinWindowMs: null,
    ...(room === 'lap-race' ? { lapRace: { laps: 50, items: true, seed: 2 } } : {}),
    raceStartedAt: null,
  });
  await store.close();

  // The blobs in the same temporary directory: a room's route is kept there (#784).
  const server = readServerConfig(
    { database, blobs: join(directory, 'blobs'), origin, roomWorkers: '1' },
    1,
  );
  if (!server.ok) throw new Error(server.problems.join('; '));
  const instance: StartedInstance = await startInstance({
    // The production body limit: a room's route (#784) is well past a test's 1 KiB.
    // Port 0: the instance holds whatever the operating system gives it (#3762).
    config: testConfig({ port: 0, registration: 'open', bodyLimitBytes: DEFAULT_BODY_LIMIT_BYTES }),
    server: server.config,
    version: '0.0.0',
    notices: 'notices',
    log: () => undefined,
  });
  await instance.opened;
  return {
    origin,
    roomId,
    port: heldPort(instance.listening.server),
    close: async () => {
      await instance.stop();
      await rm(directory, { recursive: true, force: true });
    },
  };
}
