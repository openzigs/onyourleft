// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The restore drill's client (#3731), against a real instance over HTTP: the
 * identity world's listener, its sealed routes and its sync. `enroll` syncs
 * the drill athlete's ride; `read-back` signs in on a new session and reads
 * every ride back, record and file. A key the instance does not know, and an
 * athlete with no ride, are each a FAIL. No line it prints holds a value.
 */

import { stat } from 'node:fs/promises';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  startIdentityInstance,
  TEST_ORIGIN,
  type IdentityInstance,
} from '../auth/identity-testing.ts';
import { runDrill, urlAllowed, why } from './drill-client.ts';

let world: IdentityInstance | undefined;
let directory: string | undefined;
afterEach(async () => {
  await world?.close();
  world = undefined;
  if (directory !== undefined) await rm(directory, { recursive: true, force: true });
  directory = undefined;
});

async function setUp() {
  world = await startIdentityInstance();
  directory = await mkdtemp(join(tmpdir(), 'oyl-drill-'));
  return { world, directory };
}

/** One drill command against `w`, on the world's clock; its exit code and its lines. */
async function drill(w: IdentityInstance, args: readonly string[], stdin = '') {
  const lines: string[] = [];
  const code = await runDrill(args, {
    out: { line: (text) => lines.push(text) },
    stdin: () => Promise.resolve(stdin),
    now: () => Math.floor(w.clock.ms / 1000),
  });
  return { code, lines };
}

const against = (w: IdentityInstance, key: string) => [
  '--url',
  w.url,
  '--origin',
  TEST_ORIGIN,
  '--key',
  key,
];

describe('the restore drill’s client — #3731', () => {
  it('makes an owner-only key, and never writes over one', async () => {
    const { world: w, directory: dir } = await setUp();
    const key = join(dir, 'drill-athlete.pem');
    expect(await drill(w, ['keygen', key])).toEqual({
      code: 0,
      lines: ['PASS keygen -- the drill athlete’s key is written, owner-only'],
    });
    expect((await stat(key)).mode & 0o777).toBe(0o600);
    const again = await drill(w, ['keygen', key]);
    expect(again.code).toBe(1);
    expect(again.lines[0]).toMatch(/^FAIL keygen -- /);
  });

  it('enrolls the drill athlete with one ride, then reads it back on a new session, record and file', async () => {
    const { world: w, directory: dir } = await setUp();
    const key = join(dir, 'drill-athlete.pem');
    await drill(w, ['keygen', key]);

    const enrolled = await drill(w, ['enroll', ...against(w, key)]);
    expect(enrolled).toEqual({
      code: 0,
      lines: [
        'PASS enroll -- signed in as the drill athlete (registered now)',
        'PASS enroll -- one synthetic ride synced',
      ],
    });

    const read = await drill(w, ['read-back', ...against(w, key)]);
    expect(read).toEqual({
      code: 0,
      lines: [
        'PASS read-back -- signed in as the drill athlete, on the restored instance',
        'PASS read-back -- 1 synced ride(s) read back, each record and file as it was synced',
      ],
    });
    // Nothing it printed is a value: not the URL, the origin or the key file.
    for (const line of [...enrolled.lines, ...read.lines]) {
      expect(line).not.toContain(w.url);
      expect(line).not.toContain(TEST_ORIGIN);
      expect(line).not.toContain(dir);
    }
  });

  it('fails a key the instance does not know: it signed up afresh, so the athlete was not restored', async () => {
    const { world: w, directory: dir } = await setUp();
    const key = join(dir, 'stranger.pem');
    await drill(w, ['keygen', key]);
    expect(await drill(w, ['read-back', ...against(w, key)])).toEqual({
      code: 1,
      lines: [
        'FAIL read-back -- the drill athlete is not in the restored instance (its key signed up afresh)',
      ],
    });
  });

  it('fails an athlete the instance knows but whose rides did not come back', async () => {
    const { world: w, directory: dir } = await setUp();
    const key = join(dir, 'no-rides.pem');
    await drill(w, ['keygen', key]);
    // Known to the instance, with no ride synced.
    await drill(w, ['read-back', ...against(w, key)]);
    const read = await drill(w, ['read-back', ...against(w, key)]);
    expect(read.code).toBe(1);
    expect(read.lines.at(-1)).toBe(
      'FAIL read-back -- the drill athlete has no synced ride on the restored instance',
    );
  });

  it('fails a ride whose file did not come back as it was synced', async () => {
    const { world: w, directory: dir } = await setUp();
    const key = join(dir, 'drill-athlete.pem');
    await drill(w, ['keygen', key]);
    await drill(w, ['enroll', ...against(w, key)]);
    // The stored file changed behind the instance's back: a restore that
    // brought the bytes back wrong.
    expect(w.blobs.size).toBe(1);
    for (const name of w.blobs.keys()) w.blobs.set(name, new TextEncoder().encode('not the ride'));
    const read = await drill(w, ['read-back', ...against(w, key)]);
    expect(read.code).toBe(1);
    expect(read.lines.at(-1)).toMatch(
      /^FAIL read-back -- a ride's file did not come back as it was synced/,
    );
  });

  it('fails an instance it cannot reach, and a key file that is not a key, naming neither', async () => {
    const { world: w, directory: dir } = await setUp();
    const key = join(dir, 'drill-athlete.pem');
    await drill(w, ['keygen', key]);
    const unreachable = await drill(w, [
      'read-back',
      '--url',
      'http://127.0.0.1:9',
      '--origin',
      TEST_ORIGIN,
      '--key',
      key,
    ]);
    expect(unreachable).toEqual({
      code: 1,
      lines: ['FAIL read-back -- the instance could not be reached for a challenge'],
    });
    const missing = await drill(w, ['read-back', ...against(w, join(dir, 'absent.pem'))]);
    expect(missing).toEqual({ code: 1, lines: ['FAIL key -- the key file could not be read'] });
  });

  it('refuses plain http to anything but this computer (or, for read-back, a Compose service), before a key is read', async () => {
    const { world: w, directory: dir } = await setUp();
    for (const url of [
      'http://box.example.org',
      'http://192.0.2.10:8787',
      'http://3232235777',
      'ftp://box.example.org',
      'box.example.org',
    ]) {
      expect(urlAllowed(url), url).toBe(false);
      const answer = await drill(w, [
        'enroll',
        '--url',
        url,
        '--origin',
        TEST_ORIGIN,
        '--key',
        join(dir, 'absent.pem'),
      ]);
      expect(answer, url).toEqual({
        code: 1,
        lines: ['FAIL enroll -- --url must be https, or http only to this computer'],
      });
    }
    // A one-label name is the drill's Compose service: read-back only.
    expect(urlAllowed('http://instance:8787')).toBe(false);
    expect(urlAllowed('http://instance:8787', true)).toBe(true);
    const enroll = await drill(w, [
      'enroll',
      '--url',
      'http://instance:8787',
      '--origin',
      TEST_ORIGIN,
      '--key',
      join(dir, 'absent.pem'),
    ]);
    expect(enroll.lines).toEqual([
      'FAIL enroll -- --url must be https, or http only to this computer',
    ]);
    const readBack = await drill(w, [
      'read-back',
      '--url',
      'http://box.example.org',
      '--origin',
      TEST_ORIGIN,
      '--key',
      join(dir, 'absent.pem'),
    ]);
    expect(readBack.lines).toEqual([
      'FAIL read-back -- --url must be https, or http only to this computer or a Compose service name',
    ]);
    for (const url of [
      'https://box.example.org',
      'http://127.0.0.1:8787',
      'http://localhost:8787',
      'http://[::1]:8787',
    ]) {
      expect(urlAllowed(url), url).toBe(true);
    }
  });

  it('prints a server error code only when it is a plain code', () => {
    const answer = (code: string) => ({
      status: 400,
      body: new TextEncoder().encode(JSON.stringify({ error: { code } })),
    });
    expect(why(answer('invalid_request'))).toBe('400 invalid_request');
    expect(why(answer('pasted text\nFAIL forged line https://x'))).toBe('400');
    expect(why(answer('x'.repeat(65)))).toBe('400');
    expect(why({ status: 502, body: new TextEncoder().encode('<html>') })).toBe('502');
  });

  it('refuses anything but its three commands and their flags', async () => {
    const { world: w } = await setUp();
    for (const args of [
      [],
      ['wipe'],
      ['read-back', '--url', w.url],
      ['keygen'],
      ['enroll', '--x', 'y'],
    ]) {
      const answer = await drill(w, args);
      expect(answer.code, args.join(' ')).toBe(2);
    }
  });
});
