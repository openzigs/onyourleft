// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What Alloy scrapes off the hosted box (#3732): `/metrics` after sign-in,
 * rate-limit and mail traffic from riders on both address families, read the
 * way Alloy reads it (the bearer token, Prometheus' text format), holds no
 * label value shaped like an internet address or an email address.
 *
 * The privacy policy says no IP address is written to any log, and the metrics
 * Alloy sends to the owner's Grafana Cloud stack leave the box: a label that
 * carried a rider's address would put it in a third party's store. `metrics.ts`
 * refuses a label value with `:` or `@` in it outright, so an IPv6 address
 * or an email address would answer 500 there, but an IPv4 address is digits
 * and dots, which it allows: this scan is what would see one.
 */

import { isIP } from 'node:net';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { TEST_ORIGIN, testDevice } from './auth/identity-testing.ts';
import { startInstance, type StartedInstance } from './instance.ts';
import { testConfig } from './instance-testing.ts';
import { startSmtpFake, type SmtpFake } from './mail/testing/smtp-fake.ts';
import { until } from './room/node/node-room-testing.ts';
import { readServerConfig } from './server-config.ts';
import { migrateForDeploy } from './store/serving.ts';
import { openSqlStore } from './store/open-sql-store.ts';
import { seedWorld } from './store/testing/index.ts';

const ADDRESS_HEADER = 'x-test-client-address';
const TOKEN = 'm'.repeat(40);
/** Riders' addresses: the documentation ranges, RFC 5737 and RFC 3849. */
const RIDER_V4 = '198.51.100.77';
const RIDER_V6 = '2001:db8:77::9';
const RECOVERY_ADDRESS = 'scan-rider@example.org';
/**
 * The instance's clock: the seeded riders' own time, as `instance.test.ts`
 * pins it, so their owed notices are not past their age limit and are sent.
 */
const NOW_MS = 1_790_000_000_000;

/** What Prometheus, and so Alloy, sends when it scrapes. */
const SCRAPE_ACCEPT =
  'application/openmetrics-text;version=1.0.0;q=0.5,text/plain;version=0.0.4;q=0.4,*/*;q=0.1';

let directory: string | undefined;
let running: StartedInstance | undefined;
let smtp: SmtpFake | undefined;
afterEach(async () => {
  await running?.stop();
  running = undefined;
  await smtp?.close();
  smtp = undefined;
  if (directory !== undefined) await rm(directory, { recursive: true, force: true });
  directory = undefined;
});

/** Every `name="value"` label value in a Prometheus text document. */
function labelValues(document: string): string[] {
  return document
    .split('\n')
    .filter((line) => line !== '' && !line.startsWith('#'))
    .flatMap((line) =>
      [
        ...(/^[^{\s]+\{(.*)\}\s/.exec(line)?.[1] ?? '').matchAll(
          /[A-Za-z_]\w*="((?:[^"\\]|\\.)*)"/g,
        ),
      ].map((match) => match[1] ?? ''),
    );
}

/** A label value that is, or holds, an internet address or an email address. */
function addressShaped(value: string): boolean {
  return (
    isIP(value) !== 0 ||
    /\d{1,3}(\.\d{1,3}){3}/.test(value) ||
    /[0-9a-f]{0,4}(:[0-9a-f]{0,4}){2,}/i.test(value) ||
    /@/.test(value)
  );
}

/** Sign in once from an address, through the proxy header the instance trusts. */
async function signInFrom(url: string, address: string): Promise<number> {
  const device = await testDevice();
  const headers = { 'content-type': 'application/json', [ADDRESS_HEADER]: address };
  const challenge = await fetch(`${url}/v1/auth/challenge`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ publicKey: device.publicKey }),
  });
  if (challenge.status !== 200) return challenge.status;
  const { nonce } = (await challenge.json()) as { nonce: string };
  const session = await fetch(`${url}/v1/auth/session`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      ...(await device.statement(nonce, { issuedAt: Math.floor(NOW_MS / 1000) })),
      displayName: 'Scan Rider',
    }),
  });
  return session.status;
}

describe('/metrics as Alloy scrapes it, after real traffic — #3732', () => {
  it('holds no label value shaped like an IP address or an email address', async () => {
    directory = await mkdtemp(join(tmpdir(), 'oyl-metrics-labels-'));
    const path = join(directory, 'instance.sqlite');
    await migrateForDeploy(path);
    // Riders owed a notice of recovery, each with an email address: the
    // mailer tries them as it starts.
    const seeding = await openSqlStore(path);
    await seedWorld(seeding);
    await seeding.close();
    // A mail server whose certificate the instance does not trust: every
    // send reaches it and fails, so the mail counters move.
    smtp = await startSmtpFake({ tls: 'implicit' });
    const read = readServerConfig({ database: path, origin: TEST_ORIGIN, roomWorkers: '1' }, 1);
    if (!read.ok) throw new Error(read.problems.join(' '));
    running = await startInstance({
      config: testConfig({
        registration: 'open',
        bodyLimitBytes: 16_384,
        clientAddressHeader: ADDRESS_HEADER,
        trustedProxies: ['127.0.0.1', '::1', '::ffff:127.0.0.1'],
      }),
      server: {
        ...read.config,
        blobsPath: join(directory, 'blobs'),
        metrics: true,
        metricsToken: TOKEN,
        mail: {
          host: '127.0.0.1',
          port: smtp.port,
          tls: 'implicit',
          user: 'mailer',
          password: 'synthetic-password-opens-nothing',
          from: 'recovery@example.org',
          dailyBudget: 80,
        },
      },
      now: () => NOW_MS,
      version: '9.8.7',
      notices: 'notices',
      log: () => undefined,
      migrationPollMs: 50,
    });
    await running.opened;
    const url = running.url;

    // Sign-ins from both families, then more from one address than its hour
    // allows: the rate limit refuses the rest.
    const statuses: number[] = [];
    for (const address of [RIDER_V6, RIDER_V4, RIDER_V4, RIDER_V4, RIDER_V4, RIDER_V4]) {
      statuses.push(await signInFrom(url, address));
    }
    expect(statuses).toContain(200);
    expect(statuses).toContain(429);
    // A recovery by email, for an address.
    await fetch(`${url}/v1/auth/recover/email`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', [ADDRESS_HEADER]: RIDER_V4 },
      body: JSON.stringify({ address: RECOVERY_ADDRESS }),
    });

    /** One scrape, as Alloy makes it: the status and the document. */
    const scrape = async () => {
      const answer = await fetch(`${url}/metrics`, {
        headers: { authorization: `Bearer ${TOKEN}`, accept: SCRAPE_ACCEPT },
      });
      return { status: answer.status, text: await answer.text() };
    };
    // The mailer has tried, and failed, at least one send.
    let failed = false;
    const counting = setInterval(() => {
      void scrape().then(({ text }) => {
        failed ||= /^oyl_mail_failed_total [1-9]/m.test(text);
      });
    }, 50);
    try {
      await until(() => failed, 'a failed send counted', 3_000);
    } finally {
      clearInterval(counting);
    }
    const { status, text: document } = await scrape();
    expect(status).toBe(200);

    // The traffic is there, by its route patterns and codes.
    expect(document).toMatch(/oyl_http_requests_total\{route="\/v1\/auth\/session",status="200"\}/);
    expect(document).toMatch(/oyl_http_refusals_total\{[^}]*reason="rate_limited"\}/);
    expect(document).toMatch(/^oyl_mail_failed_total [1-9]/m);

    const values = labelValues(document);
    expect(values.length).toBeGreaterThan(0);
    expect(values.filter(addressShaped)).toEqual([]);
    for (const value of [RIDER_V4, RIDER_V6, RECOVERY_ADDRESS, '@example.org']) {
      expect(document).not.toContain(value);
    }
  });
});
