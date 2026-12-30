// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The owner's phone alerts as the RUNNING instance sends them (#5124): real
 * sign-ins, passkeys and notices over HTTP, the operator's own command in
 * another connection to the same file, and the pushes that reach the sender.
 */

import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { adminRequest, csrfOn, enrolWith, overHttp, signInWith } from '../admin/admin-testing.ts';
import { softwareAuthenticator } from '../admin/webauthn-testing.ts';
import { TEST_ORIGIN } from '../auth/identity-testing.ts';
import { startInstance, type StartedInstance } from '../instance.ts';
import { testConfig } from '../instance-testing.ts';
import { secretBytes } from '../keys/instance-keys-testing.ts';
import type { SweepTimers } from '../node-listener.ts';
import { adminCode, adminPasskeysConfirm, adminPasskeysList } from '../operator/commands.ts';
import { readServerConfig } from '../server-config.ts';
import { openSqlStore } from '../store/open-sql-store.ts';
import { migrateForDeploy } from '../store/serving.ts';
import { registrationFixture } from '../store/testing/index.ts';
import { PHONE_ALERT_PERIOD_MS, PHONE_ALERTS, REFUSED_SIGN_INS } from './phone-alerts.ts';
import { NTFY_URL_FILE, type PhonePush, type SendPush } from './phone-push.ts';

const OWNER = 'phone-alerts-owner';
const OWNER_KEY = registrationFixture(OWNER).key.publicKey;
const METRICS_TOKEN = 'p'.repeat(40);
const TOPIC = 'https://ntfy.example.org/your-topic';

let running: StartedInstance | undefined;
let directory: string | undefined;
afterEach(async () => {
  await running?.stop();
  running = undefined;
  if (directory !== undefined) await rm(directory, { recursive: true, force: true });
  directory = undefined;
});

/** The instance on a clock and timers of the test's, with the topic's file when `topic` is given. */
async function start(options: { topic?: string; send?: SendPush; drainMs?: number } = {}) {
  directory = await mkdtemp(join(tmpdir(), 'oyl-phone-alerts-'));
  const secrets = await mkdtemp(join(directory, 'secrets-'));
  const path = join(directory, 'instance.sqlite');
  await migrateForDeploy(path);
  const seeding = await openSqlStore(path);
  await seeding.registerAthlete(registrationFixture(OWNER));
  await seeding.close();
  if (options.topic !== undefined) await writeFile(join(secrets, NTFY_URL_FILE), options.topic);
  const read = readServerConfig(
    {
      database: path,
      origin: TEST_ORIGIN,
      roomWorkers: '1',
      adminPages: 'on',
      metrics: 'on',
      metricsToken: METRICS_TOKEN,
    },
    1,
  );
  if (!read.ok) throw new Error(read.problems.join(' '));

  const clock = { ms: 1_790_000_000_000 };
  const pending = new Set<{ at: number; run: () => void }>();
  const timers: SweepTimers = {
    now: () => clock.ms,
    setTimeout: (run, delayMs) => {
      const entry = { at: clock.ms + delayMs, run };
      pending.add(entry);
      return entry;
    },
    clearTimeout: (handle) => {
      pending.delete(handle as { at: number; run: () => void });
    },
  };
  const sent: PhonePush[] = [];
  const topics: string[] = [];
  const lines: string[] = [];
  const instance = await startInstance({
    config: testConfig({ moderators: { owner: OWNER_KEY }, bodyLimitBytes: 16_384 }),
    server: {
      ...read.config,
      blobsPath: join(directory, 'blobs'),
      secretKey: secretBytes(7),
    },
    version: '9.8.7',
    notices: 'notices',
    log: (line) => lines.push(line),
    migrationPollMs: 50,
    now: () => clock.ms,
    sweepTimers: timers,
    secretsDirectory: secrets,
    ...(options.drainMs === undefined ? {} : { phoneAlertDrainMs: options.drainMs }),
    sendPush: (url, push, stop) => {
      topics.push(url.href);
      sent.push(push);
      return options.send?.(url, push, stop) ?? Promise.resolve({ taken: true });
    },
  });
  running = instance;
  await instance.opened;
  const paths = { database: path, blobs: join(directory, 'blobs') };
  const at = (): Date => new Date(clock.ms);
  return {
    instance,
    handler: overHttp(instance.url),
    secrets,
    paths,
    at,
    sent,
    topics,
    lines,
    /** `ms` pass, every timer due by then run in its turn, and the check they started ends. */
    async pass(ms: number): Promise<void> {
      const until = clock.ms + ms;
      for (;;) {
        const due = [...pending].filter((each) => each.at <= until).sort((a, b) => a.at - b.at)[0];
        if (due === undefined) break;
        pending.delete(due);
        clock.ms = due.at;
        due.run();
        // The check reads a file and the store: let it end before the next.
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      clock.ms = until;
      await new Promise((resolve) => setTimeout(resolve, 50));
    },
    async signIn(): Promise<string> {
      return signInWith(overHttp(instance.url), (await adminCode(paths, at)).code);
    },
    async metrics(): Promise<string> {
      const answer = await fetch(`${instance.url}/metrics`, {
        headers: { authorization: `Bearer ${METRICS_TOKEN}` },
      });
      expect(answer.status).toBe(200);
      return answer.text();
    },
  };
}

const saidBy = (sent: readonly PhonePush[]): string[] => sent.map((push) => push.message);

/** A notice sent from the public page, as anybody sends one. */
async function sendNotice(url: string): Promise<void> {
  const answer = await fetch(`${url}/report`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      kind: 'illegal_content',
      explanation: 'fixture-explanation',
      location: 'fixture-location',
      name: 'Fixture Notifier',
      email: 'fixture-notifier@example.org',
    }).toString(),
  });
  expect(answer.status, await answer.text()).toBeLessThan(300);
}

describe('the running instance pushes what happens to the owner’s phone (#5124)', () => {
  it('a sign-in, a passkey added, one confirmed on the host, and a notice: a fixed sentence each', async () => {
    const world = await start({ topic: TOPIC });
    const token = await world.signIn();
    await world.pass(PHONE_ALERT_PERIOD_MS);
    expect(world.sent).toEqual([
      {
        title: PHONE_ALERTS['admin-sign-in'].title,
        message: PHONE_ALERTS['admin-sign-in'].one,
      },
    ]);
    expect(world.topics).toEqual([TOPIC]);

    const authenticator = await softwareAuthenticator('ed25519');
    const added = await enrolWith(world.handler, token, authenticator, { label: 'fixture-label' });
    expect(added.status).toBe(303);
    await world.pass(PHONE_ALERT_PERIOD_MS);
    expect(saidBy(world.sent).slice(1)).toEqual([PHONE_ALERTS['admin-passkey-added'].one]);

    // In a connection of its own, as `docker compose exec` runs it.
    const { passkeys } = await adminPasskeysList(world.paths);
    await adminPasskeysConfirm(world.paths, passkeys[0]?.id ?? '', world.at);
    await sendNotice(world.instance.url);
    await world.pass(PHONE_ALERT_PERIOD_MS);
    expect(new Set(saidBy(world.sent).slice(2))).toEqual(
      new Set([PHONE_ALERTS['admin-passkey-confirmed'].one, PHONE_ALERTS.notice.one]),
    );

    // Nothing the four were about is in a push, and the topic is in no line and no metric.
    const pushed = JSON.stringify(world.sent);
    for (const value of [
      OWNER,
      OWNER_KEY,
      'fixture',
      'Fixture',
      '127.0.0.1',
      '203.0.113.7',
      new URL(TEST_ORIGIN).host,
      passkeys[0]?.id ?? 'no passkey',
    ]) {
      expect(pushed).not.toContain(value);
    }
    const metrics = await world.metrics();
    expect(metrics).toContain('\noyl_phone_alerts_sent_total 4\n');
    expect(metrics).toContain('\noyl_phone_alerts_failed_total 0\n');
    for (const place of [metrics, world.lines.join('\n')]) {
      expect(place).not.toContain('your-topic');
      expect(place).not.toContain('ntfy.example.org');
    }
  });

  it('repeated refused sign-ins, once the minute’s refusals are written', async () => {
    const world = await start({ topic: TOPIC });
    for (let i = 0; i < REFUSED_SIGN_INS; i += 1) {
      const answer = await world.handler(
        adminRequest('POST', '/admin/sign-in', { form: { code: 'aaaa-bbbb-cccc-dddd' } }),
      );
      expect(answer.status).toBe(400);
    }
    await world.pass(60_000 + PHONE_ALERT_PERIOD_MS);
    expect(saidBy(world.sent)).toEqual([PHONE_ALERTS['admin-sign-ins-refused'].one]);
  });

  it('a change a signed-in session was refused, at the first, and never as a refused sign-in', async () => {
    const world = await start({ topic: TOPIC });
    // A one-time code's session: it is signed in, and holds no passkey.
    const token = await world.signIn();
    await world.pass(PHONE_ALERT_PERIOD_MS);
    const csrf = await csrfOn(world.handler, token);
    const answer = await world.handler(
      adminRequest('POST', '/admin/step-up', {
        cookie: token,
        form: { csrf, action: 'passkey_revoke', id: 'a'.repeat(16) },
      }),
    );
    expect(answer.status).toBe(403);
    await world.pass(60_000 + PHONE_ALERT_PERIOD_MS);
    expect(saidBy(world.sent)).toEqual([
      PHONE_ALERTS['admin-sign-in'].one,
      PHONE_ALERTS['admin-change-refused'].one,
    ]);
  });

  it('a push that never ends delays no sign-in and no notice, and a stop does not wait for it for good', async () => {
    const world = await start({
      topic: TOPIC,
      drainMs: 50,
      send: (_url, _push, stop) =>
        new Promise((resolve) => {
          stop?.addEventListener('abort', () => {
            resolve({ taken: false, code: 'stopping' });
          });
        }),
    });
    await world.signIn();
    await world.pass(PHONE_ALERT_PERIOD_MS);
    expect(world.sent).toHaveLength(1);
    // The push is still out. Every one of these is answered all the same.
    await world.signIn();
    await sendNotice(world.instance.url);
    await world.pass(PHONE_ALERT_PERIOD_MS);
    await world.instance.stop();
    running = undefined;
  });

  it('a push that is refused fails nothing, and is counted and logged by its code alone', async () => {
    const world = await start({
      topic: TOPIC,
      send: () => Promise.resolve({ taken: false, code: 'quota' }),
    });
    await world.signIn();
    await world.pass(PHONE_ALERT_PERIOD_MS);
    const metrics = await world.metrics();
    expect(metrics).toContain('\noyl_phone_alerts_sent_total 0\n');
    expect(metrics).toContain('\noyl_phone_alerts_failed_total 1\n');
    expect(world.lines).toContain('{"event":"phone-alert","state":"failed","code":"quota"}');
  });

  it('a stop pushes what happened since the last check, the last minute’s refusals among it', async () => {
    const world = await start({ topic: TOPIC });
    await world.signIn();
    for (let i = 0; i < REFUSED_SIGN_INS; i += 1) {
      await world.handler(adminRequest('POST', '/admin/sign-in', { form: { code: 'no' } }));
    }
    await world.instance.stop();
    running = undefined;
    expect(new Set(saidBy(world.sent))).toEqual(
      new Set([PHONE_ALERTS['admin-sign-in'].one, PHONE_ALERTS['admin-sign-ins-refused'].one]),
    );
  });

  it('with no topic file sends nothing, and starts when one is put there, with no restart', async () => {
    const world = await start();
    await world.signIn();
    await sendNotice(world.instance.url);
    await world.pass(60_000);
    expect(world.sent).toEqual([]);
    await writeFile(join(world.secrets, NTFY_URL_FILE), TOPIC);
    await world.pass(PHONE_ALERT_PERIOD_MS);
    expect(world.sent).toEqual([]);
    await world.signIn();
    await world.pass(PHONE_ALERT_PERIOD_MS);
    expect(saidBy(world.sent)).toEqual([PHONE_ALERTS['admin-sign-in'].one]);
  });
});
