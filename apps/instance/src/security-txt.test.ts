// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * `/.well-known/security.txt` (#3733, RFC 9116): unset is a `404`, set is the
 * file a scanner or a researcher reads, both through the real listener; an
 * `Expires` more than a year ahead stops the instance at start, naming the
 * variable. One that has passed does NOT (#3882): the instance starts, the
 * route compares the date with the clock on each request and answers `404`
 * from it on, and one line names the variable — through `readConfig`, the
 * listener, and `node src/main.ts` itself, so `serve.ts`'s and `instance.ts`'s
 * wiring is held too.
 *
 * The listener's cases set the clock with Vitest's fake `Date` alone (the
 * timers stay real, so the listener runs as it does): a date fixed in a test
 * is never a test that starts failing on a day.
 */

import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { readConfig } from './config.ts';
import { isProblem } from './log.ts';
import { startTestInstance, type TestInstance } from './instance-testing.ts';
import { SECURITY_TXT_LOG_EVENT, SECURITY_TXT_PATH } from './security-txt.ts';
import { migrateForDeploy } from './store/serving.ts';

const COMMIT = 'fedcba9876543210fedcba9876543210fedcba98';
const NOW = new Date('2026-12-06T12:00:00.000Z');
const ORIGIN = 'https://ride.example.org';
const CONTACT = 'https://code.example.org/security/advisories/new';
const MAIN = fileURLToPath(new URL('./main.ts', import.meta.url));
const INSTANCE = fileURLToPath(new URL('..', import.meta.url));

let instance: TestInstance | undefined;
let directory: string | undefined;
afterEach(async () => {
  vi.useRealTimers();
  await instance?.listening.close();
  instance = undefined;
  if (directory !== undefined) await rm(directory, { recursive: true, force: true });
  directory = undefined;
});

/** `readConfig` with the commit, the origin and the two settings, at {@link NOW}. */
function read(settings: {
  contact?: string | undefined;
  expires?: string | undefined;
  origin?: string | undefined;
}) {
  return readConfig(
    {
      commit: COMMIT,
      origin: 'origin' in settings ? settings.origin : ORIGIN,
      securityContact: settings.contact,
      securityExpires: settings.expires,
    },
    NOW,
  );
}

const problemsOf = (result: ReturnType<typeof read>): string =>
  result.ok ? '' : result.problems.join(' ');

describe('security.txt through the listener (#3733)', () => {
  it('is not found when the operator set nothing', async () => {
    const config = read({});
    expect(config.ok && config.config.securityTxt).toBeNull();
    instance = await startTestInstance({ config: config.ok ? config.config : {} });
    const response = await fetch(`${instance.url}${SECURITY_TXT_PATH}`);
    expect(response.status).toBe(404);
    expect(await response.text()).not.toContain('Contact:');
  });

  it('is served as text/plain with Contact, Expires and Canonical, from the settings read at start', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    const config = read({ contact: ` ${CONTACT} `, expires: '2027-06-01T00:00:00+01:00' });
    expect(config.ok).toBe(true);
    instance = await startTestInstance({ config: config.ok ? config.config : {} });
    const response = await fetch(`${instance.url}${SECURITY_TXT_PATH}`);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/plain; charset=utf-8');
    expect(await response.text()).toBe(
      [
        `Contact: ${CONTACT}`,
        'Expires: 2027-05-31T23:00:00.000Z',
        `Canonical: ${ORIGIN}/.well-known/security.txt`,
        '',
      ].join('\n'),
    );
  });

  it('takes a mailto: contact as it is', () => {
    const config = read({
      contact: 'mailto:security@example.org',
      expires: '2027-01-01T00:00:00Z',
    });
    expect(config.ok && config.config.securityTxt?.contact).toBe('mailto:security@example.org');
  });
});

/** The lines the test instance logged about security.txt's expiry. */
const expiryLines = (lines: readonly string[]): string[] =>
  lines.filter((line) => line.includes(`"event":"${SECURITY_TXT_LOG_EVENT}"`));

describe('an Expires that has passed (#3882): the instance runs, the file is hidden', () => {
  it('starts: readConfig takes an Expires in the past, or at this very moment', () => {
    for (const expires of ['2026-12-05T12:00:00Z', NOW.toISOString()]) {
      const result = read({ contact: CONTACT, expires });
      expect(problemsOf(result)).toBe('');
      expect(result.ok && result.config.securityTxt?.expires).toBe(new Date(expires).toISOString());
    }
  });

  it('is served until the moment Expires passes, then answers 404 on the clock of each request, logging one line naming the variable', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    const config = read({ contact: CONTACT, expires: '2026-12-06T13:00:00Z' });
    instance = await startTestInstance({ config: config.ok ? config.config : {} });
    const status = async (path: string): Promise<number> =>
      (await fetch(`${instance?.url ?? ''}${path}`)).status;

    expect(await status(SECURITY_TXT_PATH)).toBe(200);
    vi.setSystemTime(new Date('2026-12-06T12:59:59.999Z'));
    expect(await status(SECURITY_TXT_PATH)).toBe(200);
    expect(expiryLines(instance.lines)).toEqual([]);

    // The instance started before the date: the settings read at start are
    // the same, and still the file is not served once the date has passed.
    vi.setSystemTime(new Date('2026-12-06T13:00:00.000Z'));
    const expired = await fetch(`${instance.url}${SECURITY_TXT_PATH}`);
    expect(expired.status).toBe(404);
    expect(await expired.text()).not.toContain('Contact:');
    vi.setSystemTime(new Date('2027-03-01T00:00:00.000Z'));
    expect(await status(SECURITY_TXT_PATH)).toBe(404);
    // Still running: nothing exits over a date.
    expect(await status('/health')).toBe(200);

    // One line, however many requests: the variable, never the date or the contact.
    const said = expiryLines(instance.lines);
    expect(said).toHaveLength(1);
    const line = JSON.parse(said[0] ?? '{}') as Record<string, unknown>;
    expect(line).toEqual({
      event: SECURITY_TXT_LOG_EVENT,
      state: 'expired',
      variable: 'OYL_INSTANCE_SECURITY_EXPIRES',
    });
    // A problem line, so the owner's Operate area shows it (#2614).
    expect(isProblem(line)).toBe(true);
  });
});

describe('security.txt refusals at start (#3733)', () => {
  it('refuses an Expires more than a year ahead, and takes one a year ahead to the millisecond', () => {
    const late = read({ contact: CONTACT, expires: '2027-12-06T12:00:00.001Z' });
    expect(late.ok).toBe(false);
    expect(problemsOf(late)).toContain('OYL_INSTANCE_SECURITY_EXPIRES is more than a year ahead');
    const edge = read({ contact: CONTACT, expires: '2027-12-06T12:00:00.000Z' });
    expect(edge.ok && edge.config.securityTxt?.expires).toBe('2027-12-06T12:00:00.000Z');
  });

  it('refuses an Expires that is not an RFC 3339 time', () => {
    for (const expires of [
      '2027-06-01',
      'June 2027',
      '2027-06-01 00:00:00Z',
      '2027-13-01T00:00:00Z',
    ]) {
      const result = read({ contact: CONTACT, expires });
      expect(problemsOf(result)).toContain(
        'OYL_INSTANCE_SECURITY_EXPIRES must be an RFC 3339 time',
      );
    }
  });

  it('refuses one setting without the other, naming the missing one', () => {
    expect(problemsOf(read({ contact: CONTACT }))).toContain(
      'set OYL_INSTANCE_SECURITY_EXPIRES too',
    );
    expect(problemsOf(read({ expires: '2027-06-01T00:00:00Z' }))).toContain(
      'set OYL_INSTANCE_SECURITY_CONTACT too',
    );
  });

  it('refuses a contact that is not https: or mailto:', () => {
    for (const contact of [
      'http://code.example.org/report',
      'security@example.org',
      'mailto:not an address',
      'https://user:pass@code.example.org/report',
      'javascript:alert(1)',
    ]) {
      expect(problemsOf(read({ contact, expires: '2027-06-01T00:00:00Z' }))).toContain(
        'OYL_INSTANCE_SECURITY_CONTACT must be an https: URL',
      );
    }
  });

  it('refuses the file with no origin for its Canonical', () => {
    const result = read({ contact: CONTACT, expires: '2027-06-01T00:00:00Z', origin: undefined });
    expect(problemsOf(result)).toContain('set OYL_INSTANCE_ORIGIN');
    const nonsense = read({ contact: CONTACT, expires: '2027-06-01T00:00:00Z', origin: 'ride' });
    expect(problemsOf(nonsense)).toContain('OYL_INSTANCE_ORIGIN must be an origin alone');
  });
});

/**
 * How long {@link start} waits, from its first line, for an answer or an
 * exit: below Vitest's default limit for a case (5 s, which this suite does
 * not raise), with room for the `SIGTERM` and the exit its `finally` waits
 * on, so a hung start fails with what the instance printed rather than as the
 * runner's own bare message (#3883). A request still unanswered then is
 * aborted, so an instance that takes the connection and never answers fails
 * the same way (#3889).
 */
const ANSWER_WITHIN_MS = 4_000;

/**
 * `node src/main.ts` with this environment, to its exit or its first answer on
 * `path`. `instead` runs another script in its place, and waits `within`.
 */
async function start(
  env: Record<string, string>,
  path: string,
  instead: { readonly script: readonly string[]; readonly within: number } = {
    script: [MAIN],
    within: ANSWER_WITHIN_MS,
  },
): Promise<{ readonly code: number | null; readonly printed: string; readonly body?: string }> {
  const giveUpAt = performance.now() + instead.within;
  directory = await mkdtemp(join(tmpdir(), 'oyl-security-txt-'));
  const data = join(directory, 'data');
  await mkdir(data);
  const database = join(data, 'instance.sqlite');
  await migrateForDeploy(database);
  // Port 0, and the address from its own `listening` line: a port picked
  // here and bound there could be another test's by then (#3015, #3762).
  const child = spawn(process.execPath, [...instead.script], {
    cwd: INSTANCE,
    env: {
      ...process.env,
      OYL_INSTANCE_COMMIT: COMMIT,
      OYL_INSTANCE_PORT: '0',
      OYL_INSTANCE_DATABASE: database,
      OYL_INSTANCE_BLOBS: join(data, 'blobs'),
      OYL_INSTANCE_ROOM_WORKERS: '1',
      ...env,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let printed = '';
  child.stdout.on('data', (chunk: Buffer) => (printed += chunk.toString('utf8')));
  child.stderr.on('data', (chunk: Buffer) => (printed += chunk.toString('utf8')));
  let code: number | null | undefined;
  const exited = new Promise<void>((done) =>
    child.on('exit', (exit) => {
      code = exit;
      done();
    }),
  );
  try {
    for (;;) {
      if (code !== undefined) return { code, printed };
      const url = /"event":"listening","url":"(http:\/\/[^"]+)"/.exec(printed)?.[1];
      // Aborted at `giveUpAt`, headers and body alike: an answer that never
      // comes ends here, and the next turn throws this suite's own error.
      const signal = AbortSignal.timeout(Math.max(1, Math.ceil(giveUpAt - performance.now())));
      const answer =
        url === undefined
          ? undefined
          : await fetch(`${url.replace(/\/$/, '')}${path}`, { signal }).catch(() => undefined);
      const body = await answer?.text().catch(() => undefined);
      if (body !== undefined) return { code: null, printed, body };
      if (performance.now() >= giveUpAt) {
        throw new Error(
          `the instance neither answered on ${path} nor exited within ${String(instead.within)} ms of the test starting it: ${printed}`,
        );
      }
      await new Promise((done) => setTimeout(done, 50));
    }
  } finally {
    if (code === undefined) child.kill('SIGTERM');
    await exited;
  }
}

describe('the entry point reads security.txt from its environment (#3733, serve.ts)', () => {
  it('serves the file the environment names', async () => {
    const started = await start(
      {
        OYL_INSTANCE_ORIGIN: ORIGIN,
        OYL_INSTANCE_SECURITY_CONTACT: CONTACT,
        OYL_INSTANCE_SECURITY_EXPIRES: new Date(Date.now() + 30 * 86_400_000).toISOString(),
      },
      SECURITY_TXT_PATH,
    );
    expect(started.body).toContain(`Contact: ${CONTACT}\n`);
    expect(started.body).toContain(`Canonical: ${ORIGIN}/.well-known/security.txt\n`);
  });

  const EXPIRED = {
    OYL_INSTANCE_ORIGIN: ORIGIN,
    OYL_INSTANCE_SECURITY_CONTACT: CONTACT,
    OYL_INSTANCE_SECURITY_EXPIRES: '2020-01-01T00:00:00Z',
  };

  it('starts with an Expires that has passed, and says so at start, naming the variable (#3882)', async () => {
    // `/health`, so the line can only be the start's own.
    const started = await start(EXPIRED, '/health');
    expect(started.code).toBeNull();
    expect(started.body).toContain('ok');
    const said = expiryLines(started.printed.split('\n'));
    expect(said).toHaveLength(1);
    expect(said[0]).toContain('"variable":"OYL_INSTANCE_SECURITY_EXPIRES"');
  });

  it('answers 404 for the expired file, and says so once (#3882)', async () => {
    const started = await start(EXPIRED, SECURITY_TXT_PATH);
    expect(started.code).toBeNull();
    expect(started.body).toContain('not_found');
    expect(started.body).not.toContain('Contact:');
    expect(expiryLines(started.printed.split('\n'))).toHaveLength(1);
  });
});

describe('the poll gives up with its own error (#3889)', () => {
  it('when the instance takes the connection and never answers', async () => {
    // A stand-in that prints the instance's `listening` line and holds every request open.
    const silent = [
      '-e',
      "const s = require('node:http').createServer(() => {}); s.listen(0, '127.0.0.1', () => console.log(JSON.stringify({ event: 'listening', url: `http://127.0.0.1:${s.address().port}/` })));",
    ];
    await expect(start({}, '/health', { script: silent, within: 1_000 })).rejects.toThrow(
      'the instance neither answered on /health nor exited within 1000 ms of the test starting it',
    );
  });
});
