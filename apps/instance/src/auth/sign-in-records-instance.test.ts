// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **The record of a sign-in keeps no internet address, anywhere** (#5122, ADR
 * 0130 D-4): the running instance with `OYL_INSTANCE_SIGN_IN_RECORDS=on`, real
 * sign-ins from both address families that succeed, fail and are refused, and
 * then everything it leaves read back: each table's every row, the bytes of
 * the database, its log and its backup, every line it logged, every answer it
 * gave and its metrics. And that it clears what is over by itself, at its
 * start and every hour (D-5).
 */

import { existsSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { adminBrowser, overHttp, passkeySessionOn } from '../admin/admin-testing.ts';
import {
  SIGN_INS_NO_COUNTRIES_TEXT,
  SIGN_INS_OLDER_COUNTRIES_TEXT,
} from '../admin/sign-ins-page.ts';
import { startInstance, type StartedInstance } from '../instance.ts';
import { testConfig } from '../instance-testing.ts';
import { secretBytes } from '../keys/instance-keys-testing.ts';
import type { SweepTimers } from '../node-listener.ts';
import { adminCode, backup } from '../operator/commands.ts';
import { until } from '../room/node/node-room-testing.ts';
import { readServerConfig } from '../server-config.ts';
import { openDatabase } from '../store/node-sqlite.ts';
import { openSqlStore } from '../store/open-sql-store.ts';
import { migrateForDeploy } from '../store/serving.ts';
import { SIGN_IN_KEPT_SECONDS } from '../store/sign-ins.ts';
import { registrationFixture } from '../store/testing/index.ts';
import { TEST_ORIGIN, testDevice, type TestDevice } from './identity-testing.ts';

const ADDRESS_HEADER = 'x-test-client-address';
const TOKEN = 'm'.repeat(40);
/** Riders' addresses: the documentation ranges, RFC 5737 and RFC 3849. */
const RIDERS = ['198.51.100.77', '2001:db8:77::9', '::ffff:203.0.113.45'] as const;
/** What of them nothing kept may hold, the mapped one's own address included, in text or in bytes. */
const TRACES = [
  '198.51.100',
  '203.0.113',
  '2001:db8',
  '2001:0db8',
  'cb00:712d',
  '\xc6\x33\x64\x4d',
  '\xcb\x00\x71\x2d',
  '\x20\x01\x0d\xb8',
];
const HOUR_MS = 60 * 60_000;
const OWNER = 'sign-ins-owner';

let directory: string | undefined;
let running: StartedInstance | undefined;
afterEach(async () => {
  await running?.stop();
  running = undefined;
  if (directory !== undefined) await rm(directory, { recursive: true, force: true });
  directory = undefined;
});

async function start(
  signInRecords: string | undefined,
  over: { path?: string; ms?: number; countryFile?: string; owner?: true } = {},
) {
  directory ??= await mkdtemp(join(tmpdir(), 'oyl-sign-ins-'));
  const path = over.path ?? join(directory, 'instance.sqlite');
  await migrateForDeploy(path);
  if (over.owner !== undefined) {
    const store = await openSqlStore(path);
    await store.registerAthlete(registrationFixture(OWNER));
    await store.close();
  }
  const read = readServerConfig(
    {
      database: path,
      origin: TEST_ORIGIN,
      roomWorkers: '1',
      signInRecords,
      countryFile: over.countryFile,
      // Any port, for the config to have one; the listener is asked for 0 below.
      ...(over.owner === undefined
        ? {}
        : { adminPages: 'on', adminRiderPages: 'on', adminLoopbackPort: '1' }),
    },
    1,
  );
  if (!read.ok) throw new Error(read.problems.join(' '));
  const clock = { ms: over.ms ?? 1_790_000_000_000 };
  const pending: { at: number; run: () => void }[] = [];
  const timers: SweepTimers = {
    now: () => clock.ms,
    setTimeout: (run, delayMs) => {
      const entry = { at: clock.ms + delayMs, run };
      pending.push(entry);
      return entry;
    },
    clearTimeout: (handle) => {
      const at = pending.indexOf(handle as { at: number; run: () => void });
      if (at >= 0) pending.splice(at, 1);
    },
  };
  const lines: string[] = [];
  const answers: string[] = [];
  running = await startInstance({
    config: testConfig({
      registration: 'open',
      bodyLimitBytes: 16_384,
      // The admin listener answers no trusted proxy, and here both would be this machine.
      ...(over.owner === undefined
        ? {
            clientAddressHeader: ADDRESS_HEADER,
            trustedProxies: ['127.0.0.1', '::1', '::ffff:127.0.0.1'],
          }
        : { moderators: { owner: registrationFixture(OWNER).key.publicKey } }),
    }),
    server: {
      ...read.config,
      ...(over.owner === undefined ? {} : { adminLoopbackPort: 0, secretKey: secretBytes(7) }),
      blobsPath: join(directory, 'blobs'),
      metrics: true,
      metricsToken: TOKEN,
    },
    now: () => clock.ms,
    sweepTimers: timers,
    version: '9.8.7',
    notices: 'notices',
    log: (line) => lines.push(line),
    migrationPollMs: 50,
  });
  await running.opened;
  const { url } = running;
  const post = async (path: string, address: string, body: unknown): Promise<number> => {
    const answer = await fetch(`${url}${path}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: 'https://localhost',
        [ADDRESS_HEADER]: address,
      },
      body: JSON.stringify(body),
    });
    answers.push(JSON.stringify([...answer.headers]), await answer.text());
    return answer.status;
  };
  const signIn = async (
    device: TestDevice,
    address: string,
    extra: Record<string, unknown> = {},
    path = '/v1/auth/session',
  ): Promise<number> => {
    clock.ms += 61_000;
    await post('/v1/auth/challenge', address, { publicKey: device.publicKey });
    const { nonce } = JSON.parse(answers.at(-1) ?? '') as { nonce: string };
    const statement = await device.statement(nonce, { issuedAt: Math.floor(clock.ms / 1000) });
    return post(path, address, { ...statement, ...extra });
  };
  /** Every hourly timer now due, as the clock reaching the next hour would run them. */
  const nextHour = (): void => {
    clock.ms = (Math.floor(clock.ms / HOUR_MS) + 1) * HOUR_MS;
    for (const entry of pending.filter((each) => each.at <= clock.ms)) {
      pending.splice(pending.indexOf(entry), 1);
      entry.run();
    }
  };
  return { path, url, clock, pending, lines, answers, signIn, nextHour };
}

/** A file of countries: the riders' three ranges, and made-up countries beside them. */
async function countries(content?: string): Promise<string> {
  directory ??= await mkdtemp(join(tmpdir(), 'oyl-sign-ins-'));
  const path = join(directory, 'countries.csv');
  await writeFile(
    path,
    content ??
      '198.51.100.0,198.51.100.255,NL\n203.0.113.0,203.0.113.255,PT\n2001:db8::,2001:db8:ffff:ffff:ffff:ffff:ffff:ffff,IE\n',
  );
  return path;
}

function rows(path: string, table: string): Record<string, unknown>[] {
  const database = openDatabase(path);
  try {
    return database.prepare(`select * from "${table}"`).all();
  } finally {
    database.close();
  }
}

/** Every row of every table of the file, as text. */
function everything(path: string): string {
  const database = openDatabase(path);
  try {
    const tables = database
      .prepare(`select name from sqlite_schema where type = 'table'`)
      .all() as { name: string }[];
    return tables
      .flatMap(({ name }) =>
        database
          .prepare(`select * from "${name}"`)
          .all()
          .map((row) =>
            JSON.stringify(row, (_key, value: unknown) =>
              value instanceof Uint8Array ? Buffer.from(value).toString('latin1') : value,
            ),
          ),
      )
      .join('\n');
  } finally {
    database.close();
  }
}

const bytesOf = async (path: string): Promise<string> =>
  (
    await Promise.all(
      [path, `${path}-wal`, `${path}-shm`]
        .filter((file) => existsSync(file))
        .map(async (file) => (await readFile(file)).toString('latin1')),
    )
  ).join('');

/** Every file under `folder`, as text. */
async function filesUnder(folder: string): Promise<string> {
  const entries = await readdir(folder, { recursive: true, withFileTypes: true });
  return (
    await Promise.all(
      entries
        .filter((entry) => entry.isFile())
        .map(async (entry) =>
          (await readFile(join(entry.parentPath, entry.name))).toString('latin1'),
        ),
    )
  ).join('\n');
}

describe('the record of a sign-in, in the running instance (#5122)', () => {
  it('holds no internet address in the database, its backup, the log, an answer or a metric, after sign-ins that worked, failed and were refused', async () => {
    // With a file of countries, so that every address is really looked up.
    const countryFile = await countries();
    const w = await start('on', { countryFile });
    await until(() => w.lines.some((line) => line.includes('country-file')), 'the file read');
    const statuses: number[] = [];
    for (const address of RIDERS) {
      const device = await testDevice();
      statuses.push(
        await w.signIn(device, address, { displayName: 'Rider' }),
        await w.signIn(device, address, { renew: true }),
        await w.signIn(device, address, { signature: '00'.repeat(64) }),
        await w.signIn(await testDevice(), address, { renew: true }),
        await w.signIn(await testDevice(), address, {}, '/v1/auth/leave-session'),
      );
      // A body nothing can read, and a statement with a field too many.
      statuses.push(await w.signIn(device, address, { publicKey: address, nonce: address }));
    }
    expect(new Set(statuses.slice(0, 5))).toEqual(new Set([200, 401]));
    expect(rows(w.path, 'sign_in').map(({ kind, country }) => [kind, country])).toEqual(
      ['NL', 'IE', 'PT'].flatMap((country) => [
        ['new_account', country],
        ['renewed', country],
      ]),
    );
    expect(rows(w.path, 'sign_in_count').map(({ reason }) => reason)).toEqual(
      expect.arrayContaining(['bad_signature', 'unknown_key']),
    );
    const metrics = await (
      await fetch(`${w.url}/metrics`, { headers: { authorization: `Bearer ${TOKEN}` } })
    ).text();
    expect(metrics).toContain('oyl_');
    const snapshots = join(directory ?? '', 'snapshots');
    await backup({ database: w.path, blobs: join(directory ?? '', 'blobs') }, snapshots);
    const kept: Record<string, string> = {
      'every table': everything(w.path),
      'the database file': await bytesOf(w.path),
      'its backup': await filesUnder(snapshots),
      'the log': w.lines.join('\n'),
      'every answer': w.answers.join('\n'),
      'the metrics': metrics,
    };
    expect(kept['every table'], 'the control: the records are in it').toContain('"renewed"');
    expect(kept['its backup'], 'the control: and in the backup').toContain('renewed');
    expect(w.lines.length, 'the control: it logged').toBeGreaterThan(0);
    for (const [where, text] of Object.entries(kept)) {
      for (const trace of TRACES) {
        expect(text.toLowerCase().includes(trace), `${where}: ${JSON.stringify(trace)}`).toBe(
          false,
        );
      }
    }
  });

  it('keeps the country unknown with no file, or one that is no good, says so once in its log, and takes up a good one on the hour', async () => {
    const path = await countries('not a row\n');
    const w = await start('on', { countryFile: path });
    const said = () =>
      w.lines
        .map((line) => JSON.parse(line) as Record<string, unknown>)
        .filter(({ event }) => event === 'country-file');
    await until(() => said().length === 1, 'the file refused');
    expect(said()).toEqual([{ event: 'country-file', state: 'refused', problem: 'not_a_row' }]);
    const device = await testDevice();
    expect(await w.signIn(device, RIDERS[0], { displayName: 'Rider' })).toBe(200);
    await countries();
    w.nextHour();
    await until(() => said().length === 2, 'the next file read');
    expect(said()[1]).toEqual({ event: 'country-file', state: 'read', rows: 3 });
    expect(await w.signIn(device, RIDERS[0])).toBe(200);
    expect(rows(w.path, 'sign_in').map(({ country }) => country)).toEqual(['unknown', 'NL']);
    expect(w.lines.join()).not.toContain('countries.csv');
  });

  it('tells the owner on the Sign-ins page which file is in use: none, the newest, or the one before a newest that is no good', async () => {
    const path = await countries('not a row\n');
    const w = await start('on', { countryFile: path, owner: true });
    const port = Number(new URL(running?.adminLoopback?.url ?? '').port);
    const data = { database: w.path, blobs: `${w.path}.blobs` };
    const now = () => new Date(w.clock.ms);
    const { open } = await adminCode(data, now, { port: String(port) });
    const browser = adminBrowser(overHttp(`http://127.0.0.1:${String(port)}`), {
      loopback: port,
      name: new URL(open ?? '').hostname,
    });
    const looks = () => w.lines.filter((line) => line.includes('country-file')).length;
    const says = async (look: number) => {
      await until(() => looks() === look, 'the file looked at');
      const { token } = await passkeySessionOn(browser, data, now);
      const answer = await browser.send('GET', '/admin/sign-ins', { cookie: token });
      expect(answer.status).toBe(200);
      const body = await answer.text();
      return [SIGN_INS_NO_COUNTRIES_TEXT, SIGN_INS_OLDER_COUNTRIES_TEXT].map((text) =>
        body.includes(text),
      );
    };
    expect(await says(1), 'none').toEqual([true, false]);
    await countries();
    w.nextHour();
    expect(await says(2), 'the newest').toEqual([false, false]);
    await countries('not a row either\n');
    w.nextHour();
    expect(await says(3), 'the one before').toEqual([false, true]);
  });

  it('does not look at the file with the records off', async () => {
    const w = await start('off', { countryFile: await countries() });
    w.nextHour();
    await w.signIn(await testDevice(), RIDERS[0], { displayName: 'Rider' });
    expect(w.lines.join()).not.toContain('country-file');
  });

  it.each([undefined, 'off'])('with the setting %j, keeps no record and no count', async (word) => {
    const w = await start(word);
    const device = await testDevice();
    expect(await w.signIn(device, RIDERS[0], { displayName: 'Rider' })).toBe(200);
    expect(await w.signIn(device, RIDERS[0], { signature: '00'.repeat(64) })).toBe(401);
    expect(rows(w.path, 'sign_in')).toEqual([]);
    expect(rows(w.path, 'sign_in_count')).toEqual([]);
  });

  it('clears what is over every hour and once at its start, with the setting off too, and stops with the instance', async () => {
    const w = await start('on');
    const device = await testDevice();
    await w.signIn(device, RIDERS[0], { displayName: 'Rider' });
    expect(rows(w.path, 'sign_in')).toHaveLength(1);
    expect(rows(w.path, 'session')).toHaveLength(1);
    w.nextHour();
    await until(() => w.pending.some(({ at }) => at > w.clock.ms), 'the next hour armed');
    expect(rows(w.path, 'sign_in')).toHaveLength(1);
    w.clock.ms += SIGN_IN_KEPT_SECONDS * 1000;
    w.nextHour();
    await until(() => rows(w.path, 'sign_in').length === 0, 'the record gone on the hour');
    await until(() => rows(w.path, 'session').length === 0, 'and its session');
    await w.signIn(device, RIDERS[0]);
    expect(rows(w.path, 'sign_in')).toHaveLength(1);
    await running?.stop();
    running = undefined;
    expect(w.pending).toEqual([]);
    await start(undefined, { path: w.path, ms: w.clock.ms + (SIGN_IN_KEPT_SECONDS + 1) * 1000 });
    await until(() => rows(w.path, 'sign_in').length === 0, 'the record gone at the start');
  });
});
