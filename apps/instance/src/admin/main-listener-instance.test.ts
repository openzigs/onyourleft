// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **A main listener that serves no admin pages answers `/admin` and `/setup`
 * as it answers a path that does not exist** (#5122, ADR 0130 D-2.2): the
 * production `startInstance` over real TCP, started with the settings
 * `deploy/vps/compose.yaml` itself holds and NO proxy in front of it.
 *
 * The settings are read out of the compose file and handed over by the names
 * `serve.ts` hands them over by, so a line taken out of either is a red test
 * here. Every admin and setup path comes from the routers' own tables. Each is
 * asked beside a made-up path, by the same request, and the two answers are
 * compared whole: status, headers and body.
 */

import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { TEST_ADMIN_HOST, TEST_ADMIN_LABEL, TEST_ORIGIN } from '../auth/identity-testing.ts';
import { DEFAULT_BODY_LIMIT_BYTES, readConfig, type Config } from '../config.ts';
import { mainListenerServesAdmin } from '../handler.ts';
import { startInstance, type StartedInstance } from '../instance.ts';
import { TEST_COMMIT, testConfig } from '../instance-testing.ts';
import { secretBytes } from '../keys/instance-keys-testing.ts';
import { adminCode } from '../operator/commands.ts';
import { ROUTES } from '../routes.ts';
import { readServerConfig, type ServerConfig } from '../server-config.ts';
import { SETUP_ROUTES } from '../setup/setup-routes.ts';
import { openSqlStore } from '../store/open-sql-store.ts';
import { migrateForDeploy } from '../store/serving.ts';
import { registrationFixture } from '../store/testing/index.ts';
import { ADMIN_COOKIE, ADMIN_FORM_LIMIT_BYTES, isAdminPath, LOOPBACK_COOKIE } from './admin.ts';
import { ADMIN_ROUTES } from './admin-routes.ts';

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8');

/** What the operator writes in `.env`, for the lines of the compose file that ask for it. */
const DOT_ENV: Readonly<Record<string, string>> = {
  OYL_VPS_HOSTNAME: new URL(TEST_ORIGIN).host,
  OYL_INSTANCE_CONTACT_EMAIL: 'contact@example.invalid',
  OYL_INSTANCE_ACCOUNTABLE_PERSON: 'A Person',
  // The one that matters: the admin pages turned on, as an operator who uses them has them.
  OYL_INSTANCE_ADMIN_PAGES: 'on',
  // And one that must change nothing there: the compose file's own value is fixed.
  OYL_INSTANCE_ADMIN_RIDER_PAGES: 'off',
};

/** The instance's `environment:` in the VPS compose file, `${…}` filled in as Compose does. */
function vpsEnvironment(): ReadonlyMap<string, string> {
  const compose = read('../../deploy/vps/compose.yaml');
  const service = compose.slice(compose.indexOf('\n  instance:\n'));
  const block = service.slice(
    service.indexOf('\n    environment:\n'),
    service.indexOf('\n    volumes:\n'),
  );
  return new Map(
    [...block.matchAll(/^ {6}([A-Z0-9_]+):\s*(.*)$/gm)].map(([, name = '', written = '']) => [
      name,
      written
        .replace(/^'(.*)'$/, '$1')
        .replace(
          /\$\{([A-Z0-9_]+)(?::[-?]([^}]*))?\}/g,
          (_whole, variable: string, fallback: string | undefined) =>
            DOT_ENV[variable] ?? (written.includes(':?') ? '' : (fallback ?? '')),
        ),
    ]),
  );
}

/** What `serve.ts` hands a config reader: each field it reads a variable for, from `environment`. */
function asServeReads(
  environment: ReadonlyMap<string, string>,
): Readonly<Record<string, string | undefined>> {
  return Object.fromEntries(
    [...read('../serve.ts').matchAll(/^ {2,4}([a-zA-Z]+): process\.env\.([A-Z0-9_]+),$/gm)].map(
      ([, field = '', name = '']) => [field, environment.get(name)],
    ),
  );
}

const OWNER = 'main-listener-owner';
const OWNER_KEY = registrationFixture(OWNER).key.publicKey;

interface Box {
  readonly instance: StartedInstance;
  readonly database: string;
  readonly lines: string[];
  close(): Promise<void>;
}

/** An instance on a file of its own; `config` as its operator set it, both listeners on free ports. */
async function start(config: Config, server: Partial<ServerConfig> = {}): Promise<Box> {
  const directory = await mkdtemp(join(tmpdir(), 'oyl-main-listener-'));
  const database = join(directory, 'instance.sqlite');
  await migrateForDeploy(database);
  const store = await openSqlStore(database);
  await store.registerAthlete(registrationFixture(OWNER));
  // A name every test here knows, where an instance draws its own (#5122).
  await store.keepAdminHost(TEST_ADMIN_LABEL, 0);
  await store.close();
  const base = readServerConfig(
    {
      database,
      blobs: join(directory, 'blobs'),
      origin: TEST_ORIGIN,
      roomWorkers: '1',
      adminPages: 'on',
      adminLoopbackPort: '1',
    },
    1,
  );
  if (!base.ok) throw new Error(base.problems.join(' '));
  const lines: string[] = [];
  const instance = await startInstance({
    config: { ...config, host: '127.0.0.1', port: 0 },
    server: {
      ...base.config,
      ...server,
      databasePath: base.config.databasePath,
      blobsPath: base.config.blobsPath,
      roomWorkers: 1,
      adminLoopbackPort: 0,
      secretKey: secretBytes(7),
    },
    version: '9.8.7',
    notices: 'notices',
    log: (line) => lines.push(line),
    migrationPollMs: 50,
  });
  await instance.opened;
  return {
    instance,
    database,
    lines,
    close: async () => {
      await instance.stop();
      await rm(directory, { recursive: true, force: true });
    },
  };
}

interface Asked {
  readonly method: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body?: string;
  /** Declare a body of this many bytes and send none of it. */
  readonly declares?: number | undefined;
}

interface Answer {
  readonly status: number;
  /** As they came, in order, but for `date`, which is the clock's. */
  readonly headers: readonly string[];
  readonly body: string;
}

const portOf = (listener: { readonly url: string } | undefined): number =>
  Number(new URL(listener?.url ?? '').port);

/** One request over real TCP, its target sent exactly as written. */
function send(port: number, path: string, asked: Asked): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const outgoing = httpRequest(
      { host: '127.0.0.1', port, method: asked.method, path, headers: asked.headers },
      (incoming) => {
        const chunks: Buffer[] = [];
        incoming.on('data', (chunk: Buffer) => chunks.push(chunk));
        incoming.on('end', () => {
          const headers: string[] = [];
          for (let at = 0; at < incoming.rawHeaders.length; at += 2) {
            const name = incoming.rawHeaders[at] ?? '';
            if (name.toLowerCase() !== 'date') {
              headers.push(`${name}: ${incoming.rawHeaders[at + 1] ?? ''}`);
            }
          }
          if (asked.declares !== undefined) outgoing.destroy();
          resolve({
            status: incoming.statusCode ?? 0,
            headers,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      },
    );
    outgoing.on('error', reject);
    if (asked.declares === undefined) outgoing.end(asked.body);
    else {
      outgoing.setHeader('content-length', asked.declares);
      outgoing.flushHeaders();
    }
  });
}

const HOST = new URL(TEST_ORIGIN).host;
const METRICS_TOKEN = 'm'.repeat(43);
const BROWSER = 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8';
const FORM = { 'content-type': 'application/x-www-form-urlencoded', origin: TEST_ORIGIN };

/** Each request, as a browser sends it and as an app does. */
const REQUESTS: readonly (readonly [string, Asked])[] = (
  [
    ['a browser', { host: HOST, accept: BROWSER, 'sec-fetch-site': 'none' }],
    ['an app', { host: HOST, accept: 'application/json' }],
  ] as const
).flatMap(([who, headers]) => [
  ...['GET', 'HEAD', 'OPTIONS', 'DELETE'].map(
    (method) => [`${method} by ${who}`, { method, headers }] as const,
  ),
  ...['POST', 'PUT', 'PATCH'].map(
    (method) =>
      [
        `${method} by ${who}`,
        { method, headers: { ...headers, ...FORM }, body: 'code=aaaa-bbbb-cccc-dddd' },
      ] as const,
  ),
]);

const filled = (path: string): string => path.replace('{id}', '0123456789abcdef');
/** Every path the admin and the setup routers have, and some under theirs that they do not. */
const REFUSED: readonly string[] = [
  ...new Set([...ADMIN_ROUTES, ...SETUP_ROUTES].map((route) => filled(route.path))),
  '/admin/',
  '/admin/riders',
  '/admin/status?all=1',
  '/setup/',
  '/setup/no-such-step',
];
/** Other spellings of an admin path: some reach the router as one, some as no path at all. */
const SPELLINGS: readonly string[] = [
  '//admin',
  '//admin/sign-in',
  '/admin//sign-in',
  '/admin/sign-in/',
  '/./admin/sign-in',
  '/health/../admin/sign-in',
  '/%2e%2e/admin/sign-in',
  '/admin/..%2fadmin/sign-in',
  '/%61dmin/sign-in',
  '/admin%2fsign-in',
  '/Admin/sign-in',
  '/ADMIN',
  '/admin;x=1/sign-in',
  '/admin%00',
  '/health/..\\admin\\sign-in',
  `http://${HOST}/admin/sign-in`,
  '//setup',
  '/Setup',
];
const MADE_UP = '/no-such-page/there';

describe('the instance with the VPS file’s own settings and no proxy in front (#5122, ADR 0130 D-2.2)', () => {
  let box: Box;
  let loopback: number;
  let main: number;
  beforeAll(async () => {
    const raw = asServeReads(vpsEnvironment());
    const http = readConfig({ ...raw, commit: TEST_COMMIT });
    if (!http.ok) throw new Error(http.problems.join(' '));
    // The metrics token is a file on the box, not a line of the compose file.
    const server = readServerConfig(
      { ...raw, database: '/data/x.sqlite', secretKey: undefined, metricsToken: METRICS_TOKEN },
      1,
    );
    if (!server.ok) throw new Error(server.problems.join(' '));
    expect(server.config.adminPages).toBe(true);
    expect(server.config.adminRiderPages).toBe(true);
    expect(server.config.adminLoopbackPort).toBeDefined();
    // This test connects to the admin listener from 127.0.0.1, not through the box's own network.
    box = await start(http.config, { ...server.config, adminLoopbackPeers: ['127.0.0.1'] });
    main = portOf(box.instance.listening);
    loopback = portOf(box.instance.adminLoopback);
  });
  afterAll(() => box.close());

  it.each(REQUESTS)(
    '%s: every admin and setup path gets the status, headers and body of a path that does not exist',
    async (_name, asked) => {
      const missing = await send(main, MADE_UP, asked);
      expect(missing.status).toBe(404);
      const page = asked.headers.accept === BROWSER && ['GET', 'HEAD'].includes(asked.method);
      expect(missing.headers).toContain(
        `content-type: ${page ? 'text/html; charset=utf-8' : 'application/json; charset=utf-8'}`,
      );
      for (const path of REFUSED) {
        expect(await send(main, path, asked), `${asked.method} ${path}`).toEqual(missing);
      }
    },
  );

  it.each(SPELLINGS)('%s is a path that does not exist too', async (spelling) => {
    for (const [name, asked] of REQUESTS) {
      expect(await send(main, spelling, asked), name).toEqual(await send(main, MADE_UP, asked));
    }
  });

  it('whatever the request carries: a cookie of either name, a token, another Host, a forged listener', async () => {
    const token = 'A'.repeat(43);
    const carried: readonly Readonly<Record<string, string>>[] = [
      { host: HOST, cookie: `${ADMIN_COOKIE}=${token}; ${LOOPBACK_COOKIE}=${token}` },
      { host: HOST, authorization: `Bearer ${token}` },
      { host: `${TEST_ADMIN_HOST}:${String(loopback)}`, 'x-forwarded-for': '127.0.0.1' },
      { host: 'elsewhere.example', 'x-oyl-listener': 'loopback', listener: 'loopback' },
      { host: HOST, 'x-original-url': '/admin', 'x-rewrite-url': '/admin' },
    ];
    for (const headers of carried) {
      for (const method of ['GET', 'HEAD']) {
        for (const accept of [BROWSER, 'application/json']) {
          const asked: Asked = { method, headers: { ...headers, accept } };
          const missing = await send(main, MADE_UP, asked);
          expect(missing.status).toBe(404);
          for (const path of ['/admin', '/admin/sign-in', '/admin/status', '/setup']) {
            expect(await send(main, path, asked), path).toEqual(missing);
          }
        }
      }
    }
  });

  it('and a WebSocket’s upgrade: closed, as one to any path that is no room’s socket is', async () => {
    const asked: Asked = {
      method: 'GET',
      headers: {
        host: HOST,
        connection: 'Upgrade',
        upgrade: 'websocket',
        'sec-websocket-version': '13',
        'sec-websocket-key': 'AAAAAAAAAAAAAAAAAAAAAA==',
      },
    };
    const outcome = (path: string): Promise<unknown> =>
      send(main, path, asked).catch((error: unknown) => String(error));
    const missing = await outcome(MADE_UP);
    expect(missing).toBe('Error: socket hang up');
    for (const path of REFUSED) expect(await outcome(path), path).toEqual(missing);
  });

  it('a form over the limit, too: refused as any missing path refuses one', async () => {
    const asked: Asked = {
      method: 'POST',
      headers: { host: HOST, ...FORM },
      declares: DEFAULT_BODY_LIMIT_BYTES + 1,
    };
    const missing = await send(main, MADE_UP, asked);
    expect(missing.status).toBe(413);
    expect(await send(main, '/admin/sign-in', asked)).toEqual(missing);
    // And one between the admin pages' own limit and that one, which no missing path refuses.
    const between: Asked = {
      ...asked,
      declares: undefined,
      body: 'x'.repeat(ADMIN_FORM_LIMIT_BYTES + 1),
    };
    const read = await send(main, MADE_UP, between);
    expect(read.status).toBe(404);
    for (const path of ['/admin/sign-in', '/setup/sign-in']) {
      expect(await send(main, path, between), path).toEqual(read);
    }
  });

  it('logs and counts each as it does a missing path, naming no path', async () => {
    const logged = async (path: string): Promise<unknown> => {
      const before = box.lines.length;
      await send(main, path, { method: 'GET', headers: { host: HOST } });
      return box.lines.slice(before).map((line) => {
        const { ms, at, ...rest } = JSON.parse(line) as Record<string, unknown>;
        expect(ms ?? at).toBeDefined();
        return rest;
      });
    };
    const missing = await logged(MADE_UP);
    expect(missing).toEqual([expect.objectContaining({ route: null, status: 404 })]);
    for (const path of ['/admin', '/admin/sign-in', '/setup']) {
      expect(await logged(path), path).toEqual(missing);
    }
    /** What a request for `path` adds to each counter of `/metrics`. */
    const counts = async (): Promise<ReadonlyMap<string, number>> => {
      const { status, body } = await send(main, '/metrics', {
        method: 'GET',
        headers: { host: HOST, authorization: `Bearer ${METRICS_TOKEN}` },
      });
      expect(status).toBe(200);
      return new Map(
        [...body.matchAll(/^(oyl_http_[a-z_]+_total\{[^}]*\}) (\d+)$/gm)].map(
          ([, name = '', count]) => [name, Number(count)],
        ),
      );
    };
    const counted = async (path: string): Promise<unknown> => {
      const before = await counts();
      await send(main, path, { method: 'GET', headers: { host: HOST } });
      const after = await counts();
      return [...after].flatMap(([name, count]) => {
        const more = count - (before.get(name) ?? 0);
        return more === 0 || name.includes('/metrics') ? [] : [[name, more]];
      });
    };
    const once = await counted(MADE_UP);
    expect(once).toEqual(
      expect.arrayContaining([['oyl_http_requests_total{route="none",status="404"}', 1]]),
    );
    for (const path of ['/admin', '/admin/sign-in', '/setup']) {
      expect(await counted(path), path).toEqual(once);
    }
  });

  it('the control: the same instance serves both on the admin listener, and its other pages on the main one', async () => {
    const local: Asked = {
      method: 'GET',
      headers: { host: `${TEST_ADMIN_HOST}:${String(loopback)}`, accept: BROWSER },
    };
    // No owner has claimed it yet: the pages say so, and the first-run setup is open.
    const admin = await send(loopback, '/admin/sign-in', local);
    expect(admin.status).toBe(503);
    expect(admin.body).toContain('The admin pages are unavailable');
    // The setup stays at `localhost` (ADR 0130 D-2.9).
    expect(
      (
        await send(loopback, '/setup', {
          ...local,
          headers: { ...local.headers, host: `localhost:${String(loopback)}` },
        })
      ).status,
    ).toBe(200);
    for (const path of ['/', '/health', '/legal']) {
      expect((await send(main, path, { ...local, headers: { host: HOST } })).status, path).toBe(
        200,
      );
    }
  });

  it('is told by a fixed line of the compose file, not by one an .env file can change', () => {
    const compose = read('../../deploy/vps/compose.yaml');
    const lines = compose
      .split('\n')
      .filter((line) => /^\s*OYL_INSTANCE_PROJECT_DOCUMENTS:/.test(line));
    expect(lines).toEqual(["      OYL_INSTANCE_PROJECT_DOCUMENTS: 'on'"]);
  });

  it('has the pages about riders on, by a fixed line too, now that their words are published (ADR 0130 D-2.10)', () => {
    const lines = read('../../deploy/vps/compose.yaml')
      .split('\n')
      .filter((line) => line.includes('OYL_INSTANCE_ADMIN_RIDER_PAGES'));
    expect(lines).toEqual(["      OYL_INSTANCE_ADMIN_RIDER_PAGES: 'on'"]);
    expect(read('../serve.ts')).toContain(
      'adminRiderPages: process.env.OYL_INSTANCE_ADMIN_RIDER_PAGES,',
    );
  });

  it('keeps no record of a sign-in, and has no file of countries, by a fixed line too, until the words about them are published (ADR 0130 D-9)', () => {
    const lines = read('../../deploy/vps/compose.yaml')
      .split('\n')
      .filter((line) => /OYL_INSTANCE_(SIGN_IN_RECORDS|COUNTRY_FILE)/.test(line));
    expect(lines).toEqual([
      "      OYL_INSTANCE_SIGN_IN_RECORDS: 'off'",
      "      OYL_INSTANCE_COUNTRY_FILE: 'off'",
    ]);
    expect(read('../serve.ts')).toContain('countryFile: process.env.OYL_INSTANCE_COUNTRY_FILE,');
    expect(read('../serve.ts')).toContain(
      'signInRecords: process.env.OYL_INSTANCE_SIGN_IN_RECORDS,',
    );
  });
});

describe('a signed-in owner on the hosted instance (#5122)', () => {
  it('has every page on the admin listener, and on the main one finds none with the same cookie', async () => {
    const box = await start(
      testConfig({ moderators: { owner: OWNER_KEY }, projectDocuments: true, port: 0 }),
      // As the VPS file has it: the paths below are then pages, and not missing anyway.
      { adminRiderPages: true },
    );
    try {
      const loopback = portOf(box.instance.adminLoopback);
      const main = portOf(box.instance.listening);
      const local = `${TEST_ADMIN_HOST}:${String(loopback)}`;
      const { code } = await adminCode({ database: box.database, blobs: `${box.database}.blobs` });
      const opened = await send(loopback, '/admin/sign-in', {
        method: 'POST',
        headers: { host: local, ...FORM, origin: `http://${local}` },
        body: `code=${code}`,
      });
      expect(opened.status).toBe(303);
      const token = new RegExp(`${LOOPBACK_COOKIE}=([^;]+);`).exec(opened.headers.join('\n'))?.[1];
      expect(token).toBeDefined();
      const cookie = `${LOOPBACK_COOKIE}=${String(token)}; ${ADMIN_COOKIE}=${String(token)}`;
      const there = await send(loopback, '/admin/status', {
        method: 'GET',
        headers: { host: local, cookie, 'sec-fetch-site': 'same-origin' },
      });
      expect(there.status).toBe(200);
      // The owner can see that the lock is on.
      expect(there.body).toContain(
        `<p>This instance’s main address has no admin pages. They open only at the server’s own admin address.</p>\n<p><code>http://${local}/admin</code></p>`,
      );
      const asked: Asked = { method: 'GET', headers: { host: HOST, cookie, accept: BROWSER } };
      const missing = await send(main, MADE_UP, asked);
      for (const route of ADMIN_ROUTES) {
        expect(await send(main, filled(route.path), asked), route.path).toEqual(missing);
      }
      // And it is still a session: the main listener looked nothing up, so it ended nothing.
      expect(
        (
          await send(loopback, '/admin/status', {
            method: 'GET',
            headers: { host: local, cookie, 'sec-fetch-site': 'same-origin' },
          })
        ).status,
      ).toBe(200);
    } finally {
      await box.close();
    }
  });
});

describe('with Funnel on (#2805, ADR 0079 D-3)', () => {
  it('answers every admin path with the status, headers and body of a path that does not exist', async () => {
    const box = await start(
      testConfig({
        moderators: { owner: OWNER_KEY },
        clientAddressHeader: 'x-forwarded-for',
        remotePath: 'funnel',
        port: 0,
      }),
    );
    try {
      const main = portOf(box.instance.listening);
      for (const [name, asked] of REQUESTS) {
        const missing = await send(main, MADE_UP, asked);
        expect(missing.status).toBe(404);
        for (const route of ADMIN_ROUTES) {
          const path = filled(route.path);
          expect(await send(main, path, asked), `${name}, ${path}`).toEqual(missing);
        }
      }
    } finally {
      await box.close();
    }
  });
});

describe('which main listener has the admin pages (#5122, ADR 0130 D-2.2)', () => {
  it('every one but the hosted instance’s and one behind a funnel', () => {
    expect(mainListenerServesAdmin(testConfig())).toBe(true);
    expect(mainListenerServesAdmin(testConfig({ remotePath: 'tailnet' }))).toBe(true);
    expect(mainListenerServesAdmin(testConfig({ remotePath: 'cloudflare' }))).toBe(true);
    expect(mainListenerServesAdmin(testConfig({ remotePath: 'funnel' }))).toBe(false);
    expect(mainListenerServesAdmin(testConfig({ projectDocuments: true }))).toBe(false);
    expect(
      mainListenerServesAdmin(testConfig({ projectDocuments: true, remotePath: 'tailnet' })),
    ).toBe(false);
  });

  it('no route of the public table is an admin or a setup path', () => {
    for (const { path } of ROUTES) {
      expect(isAdminPath(path) || path === '/setup' || path.startsWith('/setup/'), path).toBe(
        false,
      );
    }
  });
});
