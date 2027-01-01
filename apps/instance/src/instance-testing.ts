// SPDX-License-Identifier: AGPL-3.0-or-later

import { NO_LEGAL_SETTINGS } from './legal.ts';
import type { Admin } from './admin/admin.ts';
import type { HostedSettings } from './analysis/hosted-settings.ts';
import type { AnalysisJobs } from './analysis/jobs.ts';
import type { Tactics } from './analysis/tactics.ts';
import type { Identity } from './auth/identity.ts';
import type { Config } from './config.ts';
import type { InstanceProbes, SidePose } from './route-kit.ts';
import { createHandler, type Handler } from './handler.ts';
import type { Route } from './routes.ts';
import type { History } from './history/history.ts';
import type { InstanceKeys } from './keys/instance-keys.ts';
import type { Rooms } from './rooms/rooms.ts';
import type { Sealed } from './sealed/sealed.ts';
import type { Events } from './events/events.ts';
import type { Segments } from './segments/segments.ts';
import type { InstanceRouting } from './routing/routing.ts';
import type { Operate } from './operate/operate.ts';
import type { Sync } from './sync/sync.ts';
import { connect, createServer, type Socket } from 'node:net';

import { keepProblems, type LogSink, type RecentProblems } from './log.ts';
import { listen, type Listening } from './node-listener.ts';

/**
 * An instance for a test: the real handler behind the real Node listener on a
 * port the operating system chose, with every log line kept.
 *
 * Test support, never shipped: nothing under `src/` but a test imports it.
 */

/** A loopback port this test holds, passing each connection on to an instance. */
export interface HeldLoopbackPort {
  /** The port, bound by the operating system's choice and held until {@link close}. */
  readonly port: number;
  /** Pass each connection from now on to the instance listening at `url`. */
  forwardTo(url: string): void;
  /** Let the port go, and every connection through it. */
  close(): Promise<void>;
}

/**
 * A loopback port held for the whole test, for a test that must know its
 * instance's origin before the instance listens (a device and a browser sign
 * the origin, so it has to name the port). The instance itself listens on
 * port 0; this port forwards each connection to it, byte for byte, and keeps
 * forwarding to the next instance after a restart over the same origin.
 *
 * ⚠️ Never a port picked and let go before the instance binds it (#3939): a
 * port the operating system chose and this test closed is free for any other
 * test's port-0 listener until the instance takes it — `listen EADDRINUSE`.
 * Nor a port drawn at random (#954), which lands in Linux's ephemeral range
 * where every test worker's outbound sockets take theirs.
 */
export async function heldLoopbackPort(): Promise<HeldLoopbackPort> {
  let target: number | undefined;
  const open = new Set<Socket>();
  const held = (socket: Socket): void => {
    open.add(socket);
    socket.once('close', () => open.delete(socket));
  };
  const server = createServer((socket) => {
    held(socket);
    if (target === undefined) {
      socket.destroy();
      return;
    }
    const upstream = connect({ host: '127.0.0.1', port: target });
    held(upstream);
    socket.once('error', () => upstream.destroy());
    upstream.once('error', () => socket.destroy());
    socket.pipe(upstream).pipe(socket);
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      resolve();
    });
  });
  const address = server.address();
  if (typeof address !== 'object' || address === null) throw new Error('no port was bound');
  return {
    port: address.port,
    forwardTo: (url) => {
      target = Number(new URL(url).port);
    },
    close: () =>
      new Promise((resolve) => {
        for (const socket of open) socket.destroy();
        server.close(() => {
          resolve();
        });
      }),
  };
}

export const TEST_COMMIT = '0123456789abcdef0123456789abcdef01234567';

export function testConfig(overrides: Partial<Config> = {}): Config {
  return {
    host: '127.0.0.1',
    port: 0,
    commit: TEST_COMMIT,
    sourceUrl: `https://github.com/openzigs/onyourleft/tree/${TEST_COMMIT}`,
    bodyLimitBytes: 1024,
    registration: 'approval',
    usernames: 'off',
    tlsEndsOnBox: false,
    moderators: {},
    publicRooms: { minimumAccountDays: 7, minimumCompletedRides: 3 },
    clientAddressHeader: null,
    trustedProxies: [],
    remotePath: null,
    history: { kind: 'off', code: 'not-set', reason: 'A test instance has no embedding model.' },
    analysis: { kind: 'off', code: 'not-set', reason: 'A test instance has no analysis model.' },
    analysisEnv: {},
    pictures: { kind: 'off', code: 'not-set', reason: 'A test instance has no picture model.' },
    routing: { kind: 'off', code: 'not-set', reason: 'A test instance has no routing engine.' },
    name: null,
    legal: NO_LEGAL_SETTINGS,
    terms: null,
    securityTxt: null,
    ...overrides,
  };
}

export interface TestInstance {
  readonly handler: Handler;
  readonly listening: Listening;
  readonly url: string;
  readonly lines: string[];
  /** The handler's own sink: a line a test writes through it is the instance's (#2614). */
  readonly log: LogSink;
}

export async function startTestInstance(
  options: {
    config?: Partial<Config>;
    routes?: readonly Route[];
    notices?: string;
    identity?: Identity;
    sync?: Sync;
    history?: History;
    rooms?: Rooms;
    probes?: InstanceProbes;
    instanceKeys?: InstanceKeys;
    sealed?: Sealed;
    analysis?: AnalysisJobs;
    /** A rider's own hosted key and consent (#1199). */
    hostedSettings?: HostedSettings;
    /** Model-chosen bot tactics (#2709). */
    tactics?: Tactics;
    sidePose?: SidePose;
    /** The route planner's routing (#2008), made over the instance's own log sink. */
    routing?: (log: LogSink) => InstanceRouting;
    /** Published segments and their boards (#68). */
    segments?: Segments;
    /** Upcoming group rides (#5129). */
    events?: Events;
    /** The owner's Operate area (#2602). */
    operate?: Operate;
    /** The instance's own admin pages (#2641). */
    admin?: Admin;
    /** What `/metrics` would count of each response (#1095's never-logged test). */
    observe?: (route: string | null, status: number, code: string | undefined) => void;
    /** Where the handler's sink keeps its problem lines (#2614), as `instance.ts` keeps them. */
    problems?: RecentProblems;
  } = {},
): Promise<TestInstance> {
  const lines: string[] = [];
  const config = testConfig(options.config);
  const log: LogSink = (line) => {
    lines.push(line);
  };
  if (options.problems !== undefined) keepProblems(log, options.problems);
  const handler = createHandler({
    config,
    version: '9.8.7',
    notices: options.notices ?? 'notices',
    log,
    ...(options.routes === undefined ? {} : { routes: options.routes }),
    ...(options.identity === undefined ? {} : { identity: options.identity }),
    ...(options.sync === undefined ? {} : { sync: options.sync }),
    ...(options.history === undefined ? {} : { history: options.history }),
    ...(options.rooms === undefined ? {} : { rooms: options.rooms }),
    ...(options.probes === undefined ? {} : { probes: options.probes }),
    ...(options.instanceKeys === undefined ? {} : { instanceKeys: options.instanceKeys }),
    ...(options.sealed === undefined ? {} : { sealed: options.sealed }),
    ...(options.analysis === undefined ? {} : { analysis: options.analysis }),
    ...(options.hostedSettings === undefined ? {} : { hostedSettings: options.hostedSettings }),
    ...(options.tactics === undefined ? {} : { tactics: options.tactics }),
    ...(options.sidePose === undefined ? {} : { sidePose: options.sidePose }),
    ...(options.routing === undefined ? {} : { routing: options.routing(log) }),
    ...(options.segments === undefined ? {} : { segments: options.segments }),
    ...(options.events === undefined ? {} : { events: options.events }),
    ...(options.operate === undefined ? {} : { operate: options.operate }),
    ...(options.admin === undefined ? {} : { admin: options.admin }),
    ...(options.observe === undefined ? {} : { observe: options.observe }),
  });
  const listening = await listen(handler, {
    host: '127.0.0.1',
    port: 0,
    clientAddressHeader: config.clientAddressHeader,
    trustedProxies: config.trustedProxies,
  });
  return { handler, listening, url: listening.url, lines, log };
}
