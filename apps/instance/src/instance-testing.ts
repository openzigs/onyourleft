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
import type { Segments } from './segments/segments.ts';
import type { InstanceRouting } from './routing/routing.ts';
import type { Operate } from './operate/operate.ts';
import type { Sync } from './sync/sync.ts';
import { createServer } from 'node:net';

import { keepProblems, type LogSink, type RecentProblems } from './log.ts';
import { listen, type Listening } from './node-listener.ts';

/**
 * An instance for a test: the real handler behind the real Node listener on a
 * port the operating system chose, with every log line kept.
 *
 * Test support, never shipped: nothing under `src/` but a test imports it.
 */

/**
 * A free loopback port, chosen by the operating system and let go, for a test
 * that must know its instance's origin before the instance listens (a device
 * signs the origin, so it has to name the port).
 *
 * ⚠️ Never a port drawn at random (#954): one drawn from 30 000–50 000 lands
 * in Linux's ephemeral range (32 768–60 999), where every other test worker's
 * outbound sockets take their ports, and on a busy runner it was taken —
 * `listen EADDRINUSE`. The operating system hands out a port nothing holds.
 */
export async function freeLoopbackPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address !== null ? address.port : 0;
      server.close(() => {
        resolve(port);
      });
    });
  });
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
