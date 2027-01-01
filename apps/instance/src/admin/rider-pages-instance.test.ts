// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * `OYL_INSTANCE_ADMIN_RIDER_PAGES` in the RUNNING instance (#5122, ADR 0130
 * D-2.10): the word an operator writes, through `readServerConfig` and
 * `startInstance`, to what each listener answers over real HTTP. What every
 * kind of caller gets, with it on and with it off, is `every-route.test.ts`'s.
 */

import { mkdtemp, rm } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { TEST_ADMIN_HOST, TEST_ADMIN_LABEL, TEST_ORIGIN } from '../auth/identity-testing.ts';
import { startInstance, type StartedInstance } from '../instance.ts';
import { testConfig } from '../instance-testing.ts';
import { secretBytes } from '../keys/instance-keys-testing.ts';
import { adminCode } from '../operator/commands.ts';
import { runDrill } from '../operator/drill-client.ts';
import { openDatabase } from '../store/node-sqlite.ts';
import { readServerConfig } from '../server-config.ts';
import { openSqlStore } from '../store/open-sql-store.ts';
import { migrateForDeploy } from '../store/serving.ts';
import { registrationFixture } from '../store/testing/index.ts';

const OWNER = 'rider-pages-owner';
const NO_PAGE = '/admin/no-such-page';
const RIDER_PAGE = '/admin/riders';
const RIDER_FORM = '/admin/riders/search';

let running: StartedInstance | undefined;
let directory: string | undefined;
afterEach(async () => {
  await running?.stop();
  running = undefined;
  if (directory !== undefined) await rm(directory, { recursive: true, force: true });
  directory = undefined;
});

interface Answer {
  readonly status: number;
  readonly headers: string;
  readonly body: string;
  readonly cookie: string;
}

/** One listener of the running instance, asked over TCP as a browser on its own pages asks. */
interface Browser {
  send(method: string, path: string, options?: { cookie?: string; body?: string }): Promise<Answer>;
}

const at = (port: number, host: string, origin: string): Browser => ({
  send: (method, path, options = {}) =>
    new Promise((resolve, reject) => {
      const outgoing = httpRequest(
        {
          host: '127.0.0.1',
          port,
          method,
          path,
          headers: {
            host,
            origin,
            'sec-fetch-site': 'same-origin',
            ...(options.cookie === undefined ? {} : { cookie: options.cookie }),
            ...(method === 'POST' ? { 'content-type': 'application/x-www-form-urlencoded' } : {}),
          },
        },
        (incoming) => {
          let body = '';
          incoming.setEncoding('utf8');
          incoming.on('data', (chunk: string) => (body += chunk));
          incoming.on('end', () => {
            resolve({
              status: incoming.statusCode ?? 0,
              headers: JSON.stringify({ ...incoming.headers, date: undefined }),
              body,
              cookie: String(incoming.headers['set-cookie'] ?? '').split(';')[0] ?? '',
            });
          });
        },
      );
      outgoing.on('error', reject);
      outgoing.end(options.body);
    }),
});

/** The instance, and each listener's browser signed in with a one-time code of its own. */
async function start(raw: { adminPages: string; adminRiderPages?: string }) {
  directory = await mkdtemp(join(tmpdir(), 'oyl-rider-pages-'));
  const path = join(directory, 'instance.sqlite');
  await migrateForDeploy(path);
  const store = await openSqlStore(path);
  await store.registerAthlete(registrationFixture(OWNER));
  await store.keepAdminHost(TEST_ADMIN_LABEL, 0);
  await store.close();
  const read = readServerConfig(
    { database: path, origin: TEST_ORIGIN, roomWorkers: '1', adminLoopbackPort: '1', ...raw },
    1,
  );
  if (!read.ok) throw new Error(read.problems.join(' '));
  running = await startInstance({
    config: testConfig({
      registration: 'open',
      moderators: { owner: registrationFixture(OWNER).key.publicKey },
    }),
    server: {
      ...read.config,
      adminLoopbackPort: 0,
      blobsPath: join(directory, 'blobs'),
      secretKey: secretBytes(7),
    },
    version: '9.8.7',
    notices: 'notices',
    log: () => undefined,
    migrationPollMs: 50,
  });
  await running.opened;
  const main = at(Number(new URL(running.url).port), new URL(TEST_ORIGIN).host, TEST_ORIGIN);
  const loopbackUrl = running.adminLoopback?.url;
  const loopbackPort = loopbackUrl === undefined ? 0 : Number(new URL(loopbackUrl).port);
  const local = `${TEST_ADMIN_HOST}:${String(loopbackPort)}`;
  const loopback = at(loopbackPort, local, `http://${local}`);
  const signIn = async (browser: Browser): Promise<string> => {
    const { code } = await adminCode({ database: path, blobs: `${path}.blobs` });
    const answer = await browser.send('POST', '/admin/sign-in', { body: `code=${code}` });
    expect(answer.status).toBe(303);
    return answer.cookie;
  };
  return { main, loopback, signIn };
}

describe('OYL_INSTANCE_ADMIN_RIDER_PAGES in the running instance (#5122, ADR 0130 D-2.10)', () => {
  it.each([undefined, '', 'off'])(
    'as %j, a page and a form about riders answer as a path that does not exist, on both listeners',
    async (adminRiderPages) => {
      const { main, loopback, signIn } = await start({
        adminPages: 'on',
        ...(adminRiderPages === undefined ? {} : { adminRiderPages }),
      });
      for (const browser of [main, loopback]) {
        for (const cookie of ['', await signIn(browser)]) {
          for (const [method, path] of [
            ['GET', RIDER_PAGE],
            ['POST', RIDER_FORM],
          ] as const) {
            const missing = await browser.send(method, NO_PAGE, { cookie });
            expect(await browser.send(method, path, { cookie })).toEqual(missing);
          }
        }
      }
    },
  );

  it('as `on`, they are there on the admin listener, which asks for a confirmed passkey, and still nowhere on the main one', async () => {
    const { main, loopback, signIn } = await start({ adminPages: 'on', adminRiderPages: 'on' });
    const there = await loopback.send('GET', RIDER_PAGE, { cookie: await signIn(loopback) });
    expect(there.status).toBe(403);
    expect(there.body).toContain('This page needs a confirmed passkey.');
    const cookie = await signIn(main);
    const missing = await main.send('GET', NO_PAGE, { cookie });
    expect(missing.status).toBe(404);
    expect(await main.send('GET', RIDER_PAGE, { cookie })).toEqual(missing);
  });

  it.each(['off', 'on'])('as %s, the header links Riders, or does not', async (word) => {
    const { loopback, signIn } = await start({ adminPages: 'on', adminRiderPages: word });
    const cookie = await signIn(loopback);
    const { body } = await loopback.send('GET', '/admin/status', { cookie });
    expect(body).toContain('href="/admin/accounts"');
    expect(body.includes('href="/admin/riders"')).toBe(word === 'on');
  });

  it.each([
    ['on', 'on', 'open'],
    ['on', 'off', null],
    ['off', 'on', null],
  ])(
    'with the admin pages %s and those about riders %s, a new account keeps %j as how it joined (#5119, ADR 0130 D-7)',
    async (adminPages, adminRiderPages, kept) => {
      await start({ adminPages, adminRiderPages });
      const [url, file] = [running?.url ?? '', join(directory ?? '', 'rider.pem')];
      const drill = async (args: readonly string[]): Promise<void> => {
        const lines: string[] = [];
        const out = { line: (text: string) => lines.push(text) };
        await runDrill(args, { out, stdin: () => Promise.resolve('') });
        expect(lines[0]).toMatch(/^PASS/);
      };
      await drill(['keygen', file]);
      await drill(['enroll', '--url', url, '--origin', TEST_ORIGIN, '--key', file]);
      const database = openDatabase(join(directory ?? '', 'instance.sqlite'));
      try {
        expect(database.prepare('select joined_by from athlete where id <> ?').all(OWNER)).toEqual([
          { joined_by: kept },
        ]);
      } finally {
        database.close();
      }
    },
  );

  it('the address its data routes have in-process is none over HTTP: the ordinary missing route on both listeners, whoever asks (#5119)', async () => {
    const { main, loopback, signIn } = await start({ adminPages: 'on', adminRiderPages: 'on' });
    for (const browser of [main, loopback]) {
      const cookie = await signIn(browser);
      for (const method of ['GET', 'POST', 'DELETE']) {
        for (const caller of [{}, { cookie }]) {
          const missing = await browser.send(method, '/no-such-route', caller);
          expect(missing.status).toBe(404);
          for (const path of ['/admin-data', '/admin-data/riders', '/admin-data/riders/x']) {
            expect(await browser.send(method, path, caller), `${method} ${path}`).toEqual(missing);
          }
        }
      }
    }
  });

  it('as `on` with OYL_INSTANCE_ADMIN_PAGES off, there is none of it: it never stands in for that setting', async () => {
    const { main } = await start({ adminPages: 'off', adminRiderPages: 'on' });
    expect(running?.adminLoopback).toBeUndefined();
    const missing = await main.send('GET', '/no-such-page');
    expect(missing.status).toBe(404);
    for (const path of [RIDER_PAGE, '/admin/sign-in']) {
      expect(await main.send('GET', path), path).toEqual(missing);
    }
  });
});
