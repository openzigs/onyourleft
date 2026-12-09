// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The restore drill's client (#3731), against a real instance over HTTP: the
 * identity world's listener, its sealed routes and its sync. `enroll` syncs
 * the drill athlete's ride; `read-back` signs in on a new session and reads
 * every ride back, record and file. A key the instance does not know, and an
 * athlete with no ride, are each a FAIL. No line it prints holds a value.
 */

import { createPublicKey } from 'node:crypto';
import { stat } from 'node:fs/promises';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  startIdentityInstance,
  TEST_ORIGIN,
  type IdentityInstance,
} from '../auth/identity-testing.ts';
import { CURRENT_HEALTH_DATA_CONSENT_VERSION } from '../auth/health-data-consent.ts';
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

  describe('on the hosted sign-up, usernames required (#3951)', () => {
    async function hosted() {
      world = await startIdentityInstance({
        emailRecovery: true,
        usernames: 'required',
        config: { usernames: 'required' },
      });
      directory = await mkdtemp(join(tmpdir(), 'oyl-drill-'));
      return { world, directory };
    }

    /** The athlete `pem`'s key signs in as, read back from the store: its username and consent dates. */
    async function athleteOf(w: IdentityInstance, pem: string) {
      const jwk = createPublicKey(await readFile(pem, 'utf8')).export({ format: 'jwk' });
      const publicKey = Buffer.from(jwk.x ?? '', 'base64url').toString('hex');
      return w.freshRead(async (store) => {
        const key = await store.findDeviceKey(publicKey);
        if (key === undefined) return undefined;
        const athlete = await store.getAthlete(key.athleteId);
        const details = await store.accountDetails(key.athleteId);
        return {
          username: details.username,
          healthDataConsentedAt: details.healthDataConsentedAt,
          healthDataConsentVersion: details.healthDataConsentVersion,
          adultConfirmedAt: athlete?.adultConfirmedAt,
        };
      });
    }

    it('enrolls with a synthetic username, the operator’s address and both confirmations, and reads back', async () => {
      const { world: w, directory: dir } = await hosted();
      const key = join(dir, 'drill-athlete.pem');
      await drill(w, ['keygen', key]);

      const args = ['enroll', ...against(w, key), '--email', 'operator@example.org'];
      // #3910: signed up, and the ride held until the address is confirmed.
      expect(await drill(w, args)).toEqual({
        code: 1,
        lines: [
          'PASS enroll -- signed in as the drill athlete (registered now)',
          'FAIL enroll -- the instance keeps nothing this athlete syncs until its address is confirmed: run confirm with the mailed code on standard input, then enroll again',
        ],
      });
      const athlete = await athleteOf(w, key);
      expect(athlete?.username).toMatch(/^drill-[0-9a-f]{10}$/);
      expect(athlete?.adultConfirmedAt).toEqual(expect.any(Number));
      expect(athlete?.healthDataConsentedAt).toEqual(expect.any(Number));
      expect(athlete?.healthDataConsentVersion).toBe(CURRENT_HEALTH_DATA_CONSENT_VERSION);
      expect(w.confirmations.map((mail) => mail.address)).toEqual(['operator@example.org']);

      await w.identity.mailSettled();
      const mailed = w.confirmations.at(-1)?.token ?? '';
      const confirmed = await drill(w, ['confirm', ...against(w, key)], `${mailed}\n`);
      expect(confirmed).toEqual({
        code: 0,
        lines: ['PASS confirm -- the drill athlete’s address is confirmed'],
      });
      // The code is never printed.
      expect(confirmed.lines.join('\n')).not.toContain(mailed);

      // Enrolled again, it signs in as the athlete it already is, and syncs.
      expect(await drill(w, args)).toEqual({
        code: 0,
        lines: [
          'PASS enroll -- signed in as the drill athlete (already registered)',
          'PASS enroll -- one synthetic ride synced',
        ],
      });
      expect((await drill(w, ['read-back', ...against(w, key)])).code).toBe(0);

      // A second drill athlete gets a name of its own, not the first's, and
      // an address of its own: one address is one account's.
      const second = join(dir, 'drill-second-athlete.pem');
      await drill(w, ['keygen', second]);
      await drill(w, ['enroll', ...against(w, second), '--email', 'operator+2@example.org']);
      const other = await athleteOf(w, second);
      expect(other?.username).toMatch(/^drill-[0-9a-f]{10}$/);
      expect(other?.username).not.toBe(athlete?.username);
    });

    it('confirms nothing without a code, or with a code the instance did not mail, and names neither', async () => {
      const { world: w, directory: dir } = await hosted();
      const key = join(dir, 'drill-athlete.pem');
      await drill(w, ['keygen', key]);
      await drill(w, ['enroll', ...against(w, key), '--email', 'operator@example.org']);

      expect(await drill(w, ['confirm', ...against(w, key)])).toEqual({
        code: 1,
        lines: ['FAIL confirm -- give the code mailed to the address on standard input'],
      });
      expect(await drill(w, ['confirm', ...against(w, key)], 'abcd-efgh-jkmn')).toEqual({
        code: 1,
        lines: ['FAIL confirm -- the address was not confirmed: 401 code_unknown'],
      });
      // Still held: nothing synced.
      expect(
        (await drill(w, ['enroll', ...against(w, key), '--email', 'operator@example.org'])).code,
      ).toBe(1);
    });

    it('confirms nothing for a key that was never enrolled', async () => {
      const { world: w, directory: dir } = await setUp();
      const key = join(dir, 'drill-athlete.pem');
      await drill(w, ['keygen', key]);
      expect(await drill(w, ['confirm', ...against(w, key)], 'abcd-efgh-jkmn')).toEqual({
        code: 1,
        lines: [
          'FAIL confirm -- this key was not enrolled on the instance (it signed up afresh): enroll it first',
        ],
      });
    });

    it('fails with no --email, before it signs anybody up, and says what to give', async () => {
      const { world: w, directory: dir } = await hosted();
      const key = join(dir, 'drill-athlete.pem');
      await drill(w, ['keygen', key]);
      expect(await drill(w, ['enroll', ...against(w, key)])).toEqual({
        code: 1,
        lines: [
          'FAIL enroll -- this instance asks every new rider for an email address: give one of yours with --email',
        ],
      });
      expect(await athleteOf(w, key)).toBeUndefined();
    });

    it('sends none of it to an instance that does not ask, --email or not', async () => {
      const { world: w, directory: dir } = await setUp();
      const key = join(dir, 'drill-athlete.pem');
      await drill(w, ['keygen', key]);
      // This world takes no usernames and has no mailer: either field is refused.
      expect(
        (await drill(w, ['enroll', ...against(w, key), '--email', 'operator@example.org'])).code,
      ).toBe(0);
      expect((await athleteOf(w, key))?.username).toBeNull();
    });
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
    // enroll asks first how the instance signs riders up (#3951).
    const enroll = await drill(w, [
      'enroll',
      '--url',
      'http://127.0.0.1:9',
      '--origin',
      TEST_ORIGIN,
      '--key',
      key,
    ]);
    expect(enroll).toEqual({
      code: 1,
      lines: ['FAIL enroll -- the instance could not be reached for its sign-up settings'],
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
      // --email is enroll's alone, once, and no stand-in for a flag it needs (#3951).
      ['read-back', ...against(w, 'k.pem'), '--email', 'operator@example.org'],
      ['enroll', ...against(w, 'k.pem'), '--email', 'a@example.org', '--email', 'b@example.org'],
      ['enroll', '--url', w.url, '--origin', TEST_ORIGIN, '--email', 'operator@example.org'],
    ]) {
      const answer = await drill(w, args);
      expect(answer.code, args.join(' ')).toBe(2);
    }
  });
});
