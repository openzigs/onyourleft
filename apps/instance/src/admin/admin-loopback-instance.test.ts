// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The admin pages' loopback listener as the RUNNING instance opens it
 * (#2643, ADR 0069 D-5): the production `startInstance` and its Node
 * listeners over a real SQLite file, reached over real TCP. It serves `/admin`
 * and nothing else; the main listener keeps serving everything; a request on
 * the main listener is the tunnel's whatever it carries; with the port unset
 * nothing listens; and a connection from a trusted proxy — cloudflared — is
 * closed unread.
 */

import { request as httpRequest } from 'node:http';
import { connect } from 'node:net';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { sha256Hex } from '../auth/crypto.ts';
import { TEST_ADMIN_HOST, TEST_ADMIN_LABEL, TEST_ORIGIN } from '../auth/identity-testing.ts';
import { REMOTE_PATH_ADDRESS_HEADER, type RemotePath } from '../config.ts';
import { startInstance, type StartedInstance } from '../instance.ts';
import { testConfig } from '../instance-testing.ts';
import { secretBytes } from '../keys/instance-keys-testing.ts';
import { adminCode } from '../operator/commands.ts';
import { readServerConfig, type ServerConfig } from '../server-config.ts';
import { openSqlStore } from '../store/open-sql-store.ts';
import { migrateForDeploy } from '../store/serving.ts';
import { registrationFixture } from '../store/testing/index.ts';
import { SETUP_ROUTES } from '../setup/setup-routes.ts';
import { ADMIN_COOKIE, LOOPBACK_COOKIE } from './admin.ts';
import { ADMIN_ROUTES } from './admin-routes.ts';
import { expectStandalone } from './admin-testing.ts';

let running: StartedInstance | undefined;
let directory: string | undefined;
afterEach(async () => {
  await running?.stop();
  running = undefined;
  if (directory !== undefined) await rm(directory, { recursive: true, force: true });
  directory = undefined;
});

const OWNER = 'admin-loopback-owner';
const OWNER_KEY = registrationFixture(OWNER).key.publicKey;

interface Started {
  readonly instance: StartedInstance;
  readonly path: string;
  /** The loopback listener's port, read back from it; 0 when none was opened. */
  readonly loopback: number;
}

async function start(
  options: {
    loopback?: boolean;
    trustedProxies?: readonly string[];
    remotePath?: RemotePath;
    /** `OYL_INSTANCE_ADMIN_LOOPBACK_PEERS`, as the operator writes it (#3815). */
    adminLoopbackPeers?: string;
  } = {},
): Promise<Started> {
  directory = await mkdtemp(join(tmpdir(), 'oyl-admin-loopback-'));
  const path = join(directory, 'instance.sqlite');
  await migrateForDeploy(path);
  const store = await openSqlStore(path);
  await store.registerAthlete(registrationFixture(OWNER));
  // A name every test here knows, where an instance draws its own (#5122).
  await store.keepAdminHost(TEST_ADMIN_LABEL, 0);
  await store.close();
  const read = readServerConfig(
    {
      database: path,
      origin: TEST_ORIGIN,
      roomWorkers: '1',
      adminPages: 'on',
      // Any port, for the config to have one; the listener is asked for 0
      // below and its port read back: a port picked here and bound there
      // could be another test's by then (#3939, as #3015 settled).
      ...(options.loopback === false ? {} : { adminLoopbackPort: '1' }),
      adminLoopbackPeers: options.adminLoopbackPeers,
    },
    1,
  );
  if (!read.ok) throw new Error(read.problems.join(' '));
  const server: ServerConfig = {
    ...read.config,
    ...(options.loopback === false ? {} : { adminLoopbackPort: 0 }),
    blobsPath: join(directory, 'blobs'),
    secretKey: secretBytes(7),
  };
  running = await startInstance({
    config: testConfig({
      moderators: { owner: OWNER_KEY },
      clientAddressHeader:
        options.remotePath === undefined
          ? 'cf-connecting-ip'
          : REMOTE_PATH_ADDRESS_HEADER[options.remotePath],
      trustedProxies: [...(options.trustedProxies ?? [])],
      remotePath: options.remotePath ?? null,
    }),
    server,
    version: '9.8.7',
    notices: 'notices',
    log: () => undefined,
    migrationPollMs: 50,
  });
  await running.opened;
  // The card is drawn from the keys the first keys pass makes, which runs
  // after `opened` and races the first request: on a fresh file the Keys page
  // read before it ends says no keys yet (#4137). Wait on that pass, as every
  // other test of a running instance that reads the keys does.
  await running.keysMaintained;
  const loopback = running.adminLoopback === undefined ? 0 : portOf(running.adminLoopback);
  return { instance: running, path, loopback };
}

interface Answer {
  readonly status: number;
  readonly headers: Record<string, string | string[] | undefined>;
  readonly body: string;
}

/** One request over real TCP to `127.0.0.1:<port>`. */
function send(
  port: number,
  method: string,
  path: string,
  headers: Record<string, string>,
  body?: string,
): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const outgoing = httpRequest({ host: '127.0.0.1', port, method, path, headers }, (incoming) => {
      let text = '';
      incoming.setEncoding('utf8');
      incoming.on('data', (chunk: string) => (text += chunk));
      incoming.on('end', () => {
        resolve({ status: incoming.statusCode ?? 0, headers: incoming.headers, body: text });
      });
    });
    outgoing.on('error', reject);
    outgoing.end(body);
  });
}

const portOf = (listener: { readonly url: string }): number => Number(new URL(listener.url).port);

/** The code the CLI mints, on the instance's own file. */
const mint = async (path: string): Promise<string> =>
  (await adminCode({ database: path, blobs: `${path}.blobs` })).code;

/** The admin sessions the file holds, read on a store of its own. */
async function sessionsIn(path: string, token: string) {
  const store = await openSqlStore(path);
  try {
    return await store.findAdminSession(await sha256Hex(token));
  } finally {
    await store.close();
  }
}

const BROWSER = 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8';

describe('what the loopback listener tells a browser it has no page for (#5122)', () => {
  it('the pages’ own look for any path it does not have, saying nothing of the instance; JSON for anything else, and on the main listener', async () => {
    const { instance, loopback } = await start();
    const local = { host: `localhost:${String(loopback)}` };
    let first: string | undefined;
    for (const path of ['/', '/health', '/v1/operate/status', '/setup', '/favicon.ico']) {
      const page = await send(loopback, 'GET', path, { ...local, accept: BROWSER });
      expect(page.status, path).toBe(404);
      expect(page.body, path).toContain('<h1>There is no page here</h1>');
      await expectStandalone(String(page.headers['content-security-policy']), page.body);
      expect(page.headers['access-control-allow-origin'], path).toBeUndefined();
      // One page, whatever was asked for: a route the instance has elsewhere is not told apart.
      first ??= page.body;
      expect(page.body, path).toBe(first);
      expect(page.body, path).not.toContain(TEST_ADMIN_HOST);
      // `HEAD` has the page's own headers, and no body.
      const head = await send(loopback, 'HEAD', path, { ...local, accept: BROWSER });
      expect(head.status, path).toBe(404);
      expect(head.body, path).toBe('');
      for (const name of ['content-type', 'content-security-policy', 'x-frame-options']) {
        expect(head.headers[name], `${path} ${name}`).toBe(page.headers[name]);
      }
      for (const headers of [local, { ...local, accept: 'application/json' }]) {
        const app = await send(loopback, 'GET', path, headers);
        expect(app.status, path).toBe(404);
        expect(JSON.parse(app.body), path).toMatchObject({ error: { code: 'not_found' } });
      }
      const form = await send(loopback, 'POST', path, { ...local, accept: BROWSER });
      expect(JSON.parse(form.body), path).toMatchObject({ error: { code: 'not_found' } });
    }
    const main = await send(portOf(instance), 'GET', '/', {
      host: 'ride.example',
      accept: BROWSER,
    });
    expect(JSON.parse(main.body)).toMatchObject({ error: { code: 'not_found' } });
  });

  it('at another address, the page in the pages’ own look with its stylesheet in it, and which command prints the address', async () => {
    const { loopback } = await start();
    const page = await send(loopback, 'GET', '/admin/rooms', {
      host: `localhost:${String(loopback)}`,
      accept: BROWSER,
    });
    expect(page.status).toBe(421);
    expect(page.body).toContain('<h1>The admin pages have their own address</h1>');
    expect(page.body).toContain('operator/cli.ts admin-code</code>');
    await expectStandalone(String(page.headers['content-security-policy']), page.body);
    expect(page.body).not.toContain('href=');
    // The stylesheet it cannot fetch there, which is why it holds one.
    const sheet = await send(loopback, 'GET', '/admin/admin.css', {
      host: `localhost:${String(loopback)}`,
    });
    expect(sheet.status).toBe(421);
  });

  // One case for each address, about 250 requests in each: all in one came near the time limit.
  it.each([
    ['localhost', () => 'localhost'],
    ['localhost and the port', (port: string) => `localhost:${port}`],
    ['127.0.0.1', (port: string) => `127.0.0.1:${port}`],
    ['::1', (port: string) => `[::1]:${port}`],
    ['no name', () => ''],
    ['the public name', () => 'ride.example'],
    ['another instance’s name', (port: string) => `oyl-other123.localhost:${port}`],
    ['an empty label', (port: string) => `.localhost:${port}`],
  ])(
    'never tells the pages’ name to somebody with no session, whatever they ask at %s',
    async (_name, hostAt) => {
      const { loopback } = await start();
      const port = String(loopback);
      const host = hostAt(port);
      const paths = [
        ...new Set([...ADMIN_ROUTES, ...SETUP_ROUTES].map((route) => route.path)),
        ...['/', '/admin', '/admin/', '/admin/no-such-page', '/setup/no-such-page', '/v1/server'],
      ];
      let asked = 0;
      for (const path of paths) {
        for (const method of ['GET', 'HEAD', 'POST', 'PUT', 'DELETE', 'OPTIONS']) {
          const answer = await send(
            loopback,
            method,
            path,
            {
              host,
              origin: `http://localhost:${port}`,
              accept: BROWSER,
              'sec-fetch-site': 'same-origin',
              'content-type': 'application/x-www-form-urlencoded',
            },
            method === 'POST' ? 'code=AAAA-BBBB-CCCC-DDDD' : undefined,
          );
          const all = `${JSON.stringify(answer.headers)}${answer.body}`;
          expect(all, `${method} ${path}`).not.toContain(TEST_ADMIN_LABEL);
          asked += 1;
        }
      }
      expect(asked).toBe(paths.length * 6);
      expect(asked).toBeGreaterThan(200);
      // The control: at the name itself a passkey is asked for by it, so the label looked for is the one served.
      const own = `${TEST_ADMIN_HOST}:${port}`;
      const options = await send(loopback, 'POST', '/admin/sign-in/passkey-options', {
        host: own,
        origin: `http://${own}`,
        'sec-fetch-site': 'same-origin',
        'content-type': 'application/x-www-form-urlencoded',
      });
      expect(options.body).toContain(TEST_ADMIN_LABEL);
    },
  );
});

describe('the loopback listener serves /admin and nothing else (#2643)', () => {
  it('answers the sign-in page on it, and not_found for the API, health, the sealed route and the report page — which the main listener still serves', async () => {
    const { instance, loopback } = await start();
    const local = { host: `${TEST_ADMIN_HOST}:${String(loopback)}` };
    const page = await send(loopback, 'GET', '/admin/sign-in', local);
    expect(page.status).toBe(200);
    expect(page.body).toContain('One-time code');
    expect(page.headers['x-frame-options']).toBe('DENY');
    expect(page.headers['access-control-allow-origin']).toBeUndefined();
    for (const [method, path] of [
      ['GET', '/v1/operate/status'],
      ['GET', '/health'],
      ['POST', '/v1/sealed'],
      ['GET', '/report'],
    ] as const) {
      const there = await send(loopback, method, path, local);
      expect(there.status, `${method} ${path} on the loopback listener`).toBe(404);
      expect(JSON.parse(there.body), path).toMatchObject({ error: { code: 'not_found' } });
      const main = await send(portOf(instance), method, path, { host: 'ride.example' });
      expect(main.status, `${method} ${path} on the main listener`).not.toBe(404);
    }
  });

  it('signs in with a code there under its own cookie, and the session is the loopback’s — read back', async () => {
    const { path, loopback } = await start();
    const local = `${TEST_ADMIN_HOST}:${String(loopback)}`;
    const answer = await send(
      loopback,
      'POST',
      '/admin/sign-in',
      {
        host: local,
        origin: `http://${local}`,
        'content-type': 'application/x-www-form-urlencoded',
      },
      `code=${await mint(path)}`,
    );
    expect(answer.status).toBe(303);
    const cookie = String(answer.headers['set-cookie']);
    const token = new RegExp(
      `^${LOOPBACK_COOKIE}=([^;]+); HttpOnly; SameSite=Strict; Path=/$`,
    ).exec(cookie)?.[1];
    expect(token, cookie).toBeDefined();
    expect((await sessionsIn(path, token as string))?.listener).toBe('loopback');
  });

  it('treats a request on the MAIN listener as the tunnel’s, whatever header it forges — and its code session changes nothing', async () => {
    const { instance, path } = await start();
    const forged = {
      host: 'ride.example',
      origin: TEST_ORIGIN,
      'x-oyl-listener': 'loopback',
      'x-listener': 'loopback',
      // From a peer that is no trusted proxy: not believed, and never a locality.
      'cf-connecting-ip': '127.0.0.1',
      'content-type': 'application/x-www-form-urlencoded',
    };
    const signedIn = await send(
      portOf(instance),
      'POST',
      '/admin/sign-in',
      forged,
      `code=${await mint(path)}`,
    );
    expect(signedIn.status).toBe(303);
    const cookie = String(signedIn.headers['set-cookie']);
    expect(cookie.startsWith(`${ADMIN_COOKIE}=`)).toBe(true);
    const token = /=([^;]+);/.exec(cookie)?.[1] as string;
    expect((await sessionsIn(path, token))?.listener).toBe('tunnel');
    // A loopback Host on the main listener is no loopback page either.
    const elsewhere = await send(portOf(instance), 'GET', '/admin/sign-in', {
      ...forged,
      host: `${TEST_ADMIN_HOST}:8788`,
    });
    expect(elsewhere.status).toBe(421);
    // The code session can make no change: a revoke is refused, nothing changed.
    const passkeys = await openSqlStore(path);
    try {
      await passkeys.addAdminPasskey({
        id: '0123456789abcdef',
        credentialId: 'AAAA',
        rpId: 'ride.example',
        algorithm: 'es256',
        publicKey: '04',
        signCount: 0,
        userHandle: 'AAAA',
        ownerKey: OWNER_KEY,
        label: 'Kept',
        listener: 'tunnel',
        enrolledAt: 1,
        lastUsedAt: null,
        confirmedAt: 1,
      });
    } finally {
      await passkeys.close();
    }
    const landing = await send(portOf(instance), 'GET', '/admin/status', {
      ...forged,
      cookie: `${ADMIN_COOKIE}=${token}`,
      'sec-fetch-site': 'none',
    });
    // The session's real token, so the revoke is refused for being a code session's, not for a missing token.
    const csrf = /name="csrf" value="([0-9a-f]{64})"/.exec(landing.body)?.[1];
    expect(csrf).toBeDefined();
    const revoked = await send(
      portOf(instance),
      'POST',
      '/admin/passkeys/0123456789abcdef/revoke',
      { ...forged, cookie: `${ADMIN_COOKIE}=${token}` },
      `csrf=${String(csrf)}&id=0123456789abcdef`,
    );
    expect(revoked.status).toBe(403);
    expect(revoked.body).toContain('Revoking a passkey needs a passkey sign-in');
    const after = await openSqlStore(path);
    try {
      expect((await after.listAdminPasskeys()).map((each) => each.id)).toEqual([
        '0123456789abcdef',
      ]);
    } finally {
      await after.close();
    }
  });
});

describe('with the port unset, and against the tunnel container (#2643, ADR 0069 D-5)', () => {
  /** Whether a TCP connection to `127.0.0.1:<port>` is accepted. */
  const connects = (port: number): Promise<string> =>
    new Promise((resolve) => {
      const socket = connect({ host: '127.0.0.1', port });
      socket.once('connect', () => {
        socket.destroy();
        resolve('connected');
      });
      socket.once('error', (error: NodeJS.ErrnoException) => resolve(error.code ?? 'error'));
    });

  it('listens on no second port when OYL_INSTANCE_ADMIN_LOOPBACK_PORT is unset', async () => {
    const { instance } = await start({ loopback: false });
    // No listener opened: with the port unset there is no port to probe, and
    // one picked by the test would say nothing about the instance (#3939).
    expect(instance.adminLoopback).toBeUndefined();
    // The control: the main listener is there.
    expect(await connects(portOf(instance))).toBe('connected');
  });

  it('frees the loopback port when the instance stops', async () => {
    const { instance, loopback } = await start();
    expect(await connects(loopback)).toBe('connected');
    await instance.stop();
    running = undefined;
    expect(await connects(loopback)).toBe('ECONNREFUSED');
  });

  it('closes a connection from a trusted proxy unread, on the loopback listener and not on the main one', async () => {
    // 127.0.0.1 stands in for cloudflared's fixed address here: the peer every test connects from.
    const { instance, loopback } = await start({ trustedProxies: ['127.0.0.1'] });
    await expect(
      send(loopback, 'GET', '/admin/sign-in', { host: `${TEST_ADMIN_HOST}:${String(loopback)}` }),
    ).rejects.toThrow(/socket hang up|ECONNRESET/);
    const main = await send(portOf(instance), 'GET', '/admin/sign-in', { host: 'ride.example' });
    expect(main.status).toBe(200);
  });

  it('reads a connection only from a peer OYL_INSTANCE_ADMIN_LOOPBACK_PEERS names, when it names any (#3815)', async () => {
    // Every test connects from 127.0.0.1: here it is a container the list leaves out.
    const { instance, loopback } = await start({ adminLoopbackPeers: '172.30.90.1, ::1' });
    await expect(
      send(loopback, 'GET', '/admin/sign-in', { host: `${TEST_ADMIN_HOST}:${String(loopback)}` }),
    ).rejects.toThrow(/socket hang up|ECONNRESET/);
    // The main listener is not asked.
    const main = await send(portOf(instance), 'GET', '/admin/sign-in', { host: 'ride.example' });
    expect(main.status).toBe(200);
  });

  it('answers a peer the list names as it answers any peer with no list', async () => {
    const { loopback } = await start({ adminLoopbackPeers: '172.30.90.1,127.0.0.1' });
    const answer = await send(loopback, 'GET', '/admin/sign-in', {
      host: `${TEST_ADMIN_HOST}:${String(loopback)}`,
    });
    expect(answer.status).toBe(200);
  });

  it('refuses a peer named in both lists: a trusted proxy is never read', async () => {
    const { loopback } = await start({
      trustedProxies: ['127.0.0.1'],
      adminLoopbackPeers: '127.0.0.1',
    });
    await expect(
      send(loopback, 'GET', '/admin/sign-in', { host: `${TEST_ADMIN_HOST}:${String(loopback)}` }),
    ).rejects.toThrow(/socket hang up|ECONNRESET/);
  });
});

describe('with Funnel on, the public listener serves no /admin (#2805, ADR 0079 D-3)', () => {
  /** A loopback code session's cookie, signed in on the loopback listener. */
  async function loopbackSession(path: string, loopback: number): Promise<string> {
    const local = `${TEST_ADMIN_HOST}:${String(loopback)}`;
    const answer = await send(
      loopback,
      'POST',
      '/admin/sign-in',
      {
        host: local,
        origin: `http://${local}`,
        'content-type': 'application/x-www-form-urlencoded',
      },
      `code=${await mint(path)}`,
    );
    expect(answer.status).toBe(303);
    const cookie = /^([^;]+);/.exec(String(answer.headers['set-cookie']))?.[1];
    expect(cookie?.startsWith(`${LOOPBACK_COOKIE}=`)).toBe(true);
    return cookie as string;
  }

  it('answers every /admin path not_found on the public listener, and still serves its other routes', async () => {
    const { instance, path } = await start({ remotePath: 'funnel' });
    const main = portOf(instance);
    const asked = { host: 'ride.example', origin: TEST_ORIGIN };
    for (const [method, at, body] of [
      ['GET', '/admin', undefined],
      ['GET', '/admin/sign-in', undefined],
      ['GET', '/admin/status', undefined],
      ['GET', '/admin/keys', undefined],
      ['POST', '/admin/sign-in', `code=${await mint(path)}`],
    ] as const) {
      const answer = await send(
        main,
        method,
        at,
        body === undefined
          ? asked
          : { ...asked, 'content-type': 'application/x-www-form-urlencoded' },
        body,
      );
      expect(answer.status, `${method} ${at}`).toBe(404);
      expect(JSON.parse(answer.body), at).toMatchObject({ error: { code: 'not_found' } });
      expect(answer.headers['set-cookie'], at).toBeUndefined();
    }
    // The control: everything else on the public listener is still served.
    expect((await send(main, 'GET', '/health', asked)).status).toBe(200);
  });

  it('still serves the loopback pages and the card on the server machine, the admin pages left on', async () => {
    const { instance, path, loopback } = await start({ remotePath: 'funnel' });
    expect(instance.adminLoopback).toBeDefined();
    const cookie = await loopbackSession(path, loopback);
    const keys = await send(loopback, 'GET', '/admin/keys', {
      host: `${TEST_ADMIN_HOST}:${String(loopback)}`,
      cookie,
      'sec-fetch-site': 'none',
    });
    expect(keys.status).toBe(200);
    expect(keys.body).toContain(`<code class="card">oyl-instance:${TEST_ORIGIN}#`);
  });

  it('serves /admin on the public listener on the tailnet, where Funnel is off', async () => {
    const { instance } = await start({ remotePath: 'tailnet' });
    const page = await send(portOf(instance), 'GET', '/admin/sign-in', { host: 'ride.example' });
    expect(page.status).toBe(200);
    expect(page.body).toContain('One-time code');
  });
});
