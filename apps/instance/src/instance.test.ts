// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The running instance, put together (#780, #791): the store opened by the
 * entry point, the accounts on it, tickets minted over HTTP and admitted by a
 * room worker in another process, readiness while a migration runs, the
 * refusal to start un-migrated, `/metrics` after a populated fixture, and a
 * SIGTERM in the middle of a race.
 */

import { spawn, spawnSync, type ChildProcessByStdio } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import { connect, type AddressInfo, type Socket } from 'node:net';
import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { createInterface } from 'node:readline';
import { join } from 'node:path';
import type { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';

import { MASK_PLACEHOLDER, SIDE_CAMERA_FIGURES_LEAD } from '@onyourleft/analysis';
import { PLANTED_DETAILS, PLANTED_GUARD, personalDetailFaults } from '@onyourleft/analysis/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { TEST_ORIGIN, testDevice } from './auth/identity-testing.ts';
import { readAnalysisModelSettings, readHistorySettings, type Config } from './config.ts';
import { startFakeModelServer, type ScriptedReply } from './analysis/fake-model-server-testing.ts';
import type { Resolver } from './history/address.ts';
import { RETRY_PERIOD_MS } from './history/history.ts';
import { startInstance, type InstanceOptions, type StartedInstance } from './instance.ts';
import type { SweepTimers } from './node-listener.ts';
import { testConfig } from './instance-testing.ts';
import { ROOM_LOST } from './room/close-codes.ts';
import { joinRoom, type RoomClient } from './room/node/router-testing.ts';
import { until } from './room/node/node-room-testing.ts';
import { readDiscordTokenFile, readServerConfig, type ServerConfig } from './server-config.ts';
import { migrateForDeploy, migratingMarker, openServingStore } from './store/serving.ts';
import type { SyncItemWrite } from './store/sql-store.ts';
import {
  deviceKeyFixture,
  migrateAllBut,
  registrationFixture,
  seedWorld,
  writeHostedConsentRow,
} from './store/testing/index.ts';
import { startSmtpFake } from './mail/testing/smtp-fake.ts';
import { OWED_NOTICE_MAX_AGE_SECONDS, type Caller } from './auth/identity.ts';
import { ROOM_SESSIONS_PERIOD_MS } from './auth/room-sessions.ts';
import { RIDE_INPUT } from './analysis/agent-testing.ts';
import { MASKING_ITEM_KEY, type MaskingItemBody } from './analysis/hosted.ts';
import {
  MODEL_TEXT_NOT_KEPT,
  SIDE_CAMERA_FIGURES_NOT_KEPT,
  TOOL_NAME_NOT_KEPT,
} from './analysis/sent-log.ts';
import { createMemoryBlobStore } from './blob/memory-blob-store.ts';
import { createSync } from './sync/sync.ts';
import { importSecretKey, sealHostedKey } from './analysis/hosted-key.ts';
import { secretText } from './analysis/hosted-key-testing.ts';
import { HOSTED_TEST_QUESTION, HOSTED_TEST_SYSTEM } from './analysis/hosted-test.ts';
import { modelKeySet } from './operator/commands.ts';
import { runCommand } from './operator/run.ts';
import { jobBody, parseStream } from './analysis/jobs-testing.ts';
import { replanBody } from './analysis/replan-testing.ts';
import { ROOM_GPX, roomBody } from './rooms/rooms-testing.ts';
import { ANALYSIS_SWEEP_PERIOD_MS } from './analysis/jobs.ts';
import { ROOM_SWEEP_PERIOD_MS } from './rooms/rooms.ts';
import {
  noticeDetailsDueAt,
  undecidedNoticeDetailsDueAt,
  NOTICE_RETENTION_SWEEP_PERIOD_MS,
} from './moderation/notice-retention.ts';
import { openSqlStore } from './store/open-sql-store.ts';
import { PHASE_ONE_SEALED_ROUTES, SEALED_FAMILIES } from './sealed/phase-one.ts';
import { sealedAt } from './sealed/sealed-testing.ts';
import { openDatabase } from './store/node-sqlite.ts';
import { corpusFile, uploadBody } from './sync/sync-testing.ts';
import {
  fakeDiscord,
  TEST_BOT_TOKEN,
  TEST_GUILD_ID,
  type SentRequest,
} from './voice/discord-testing.ts';
import { TEST_STATEMENT } from './moderation/moderation-testing.ts';
import { base64Of, testPicture } from './camera/picture-testing.ts';
import { ATTACK, PACER_ANSWER, PACER_INPUT, TACTICS_INPUT } from './analysis/tactics-testing.ts';

const INSTANCE = fileURLToPath(new URL('..', import.meta.url));
const MAIN = fileURLToPath(new URL('./main.ts', import.meta.url));
const CLI = fileURLToPath(new URL('./operator/cli.ts', import.meta.url));
const COMMIT = '0123456789abcdef0123456789abcdef01234567';
/**
 * The bound of a wait inside a case that has Vitest's 5 s (#2550's review,
 * F3). It is a cap under the case's budget, not a promise of how a wait that
 * never ends fails. It fails naming what it waited for only when the case
 * reaches the wait with more than this left of its 5 s. Where earlier steps
 * have spent that, as after the second start in 'ends, as it opens' or at
 * the third of 'rejoins'' waits in a row, it fails as "Test timed out in
 * 5000ms" instead (#2570's review, F1).
 */
const WAIT_MS = 3_000;
/**
 * The phase bounds of 'on SIGTERM mid-race' (#2551) and 'started by its
 * creator alone' (#2552): shorter than `WAIT_MS` because each of those cases
 * waits through several phases. The same caveat holds: a phase reached late
 * in the case's 5 s fails as Vitest's timeout, not by name.
 */
const WELCOMES_WAIT_MS = 1_000;
const ACROSS_THE_LINE_WAIT_MS = 2_500;
const RACE_PHASE_WAIT_MS = 2_000;

let directory: string | undefined;
let running: StartedInstance | undefined;
const clients: RoomClient[] = [];
afterEach(async () => {
  for (const client of clients.splice(0)) client.socket.terminate();
  await running?.stop();
  running = undefined;
  if (directory !== undefined) await rm(directory, { recursive: true, force: true });
  directory = undefined;
});

async function freshDirectory(): Promise<string> {
  directory = await mkdtemp(join(tmpdir(), 'oyl-instance-running-'));
  return directory;
}

function serverConfig(databasePath: string, overrides: Partial<ServerConfig> = {}): ServerConfig {
  const read = readServerConfig(
    { database: databasePath, origin: TEST_ORIGIN, roomWorkers: '2' },
    2,
  );
  if (!read.ok) throw new Error(read.problems.join(' '));
  return { ...read.config, blobsPath: join(databasePath, '..', 'blobs'), ...overrides };
}

async function start(
  databasePath: string,
  overrides: Partial<ServerConfig> = {},
  extra: {
    config?: Partial<Config>;
    resolve?: Resolver;
    timing?: Pick<InstanceOptions, 'now' | 'sweepTimers' | 'defaultCountdownMs' | 'mailDrainMs'>;
    hosted?: Pick<InstanceOptions, 'hostedFetch'>;
    voice?: Pick<InstanceOptions, 'discordFetch' | 'voiceInviteWaitMs'>;
  } = {},
) {
  const lines: string[] = [];
  running = await startInstance({
    ...extra.timing,
    ...extra.hosted,
    ...extra.voice,
    config: testConfig({ bodyLimitBytes: 16_384, registration: 'open', ...extra.config }),
    ...(extra.resolve === undefined ? {} : { resolve: extra.resolve }),
    server: serverConfig(databasePath, overrides),
    version: '9.8.7',
    notices: 'notices',
    log: (line) => lines.push(line),
    migrationPollMs: 50,
  });
  return { instance: running, lines };
}

/** A rider signed in over HTTP: challenge, sign with a device key, session. */
async function signIn(
  url: string,
  displayName: string,
  issuedAt: number = Math.floor(Date.now() / 1000),
  /** Extra headers on both requests: a client address, behind a trusted proxy. */
  headers: Readonly<Record<string, string>> = {},
) {
  const device = await testDevice();
  const challenge = (await (
    await fetch(`${url}/v1/auth/challenge`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify({ publicKey: device.publicKey }),
    })
  ).json()) as { nonce: string };
  const session = (await (
    await fetch(`${url}/v1/auth/session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify({
        ...(await device.statement(challenge.nonce, { issuedAt })),
        displayName,
      }),
    })
  ).json()) as { sessionToken: string; athleteId: string };
  if (typeof session.sessionToken !== 'string') throw new Error('no session');
  return session;
}

async function ticket(url: string, token: string, roomId: string): Promise<string> {
  const answer = await fetch(`${url}/v1/rooms/${roomId}/ticket`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ declaredMassKilograms: 72 }),
  });
  expect(answer.status).toBe(200);
  return ((await answer.json()) as { ticket: string }).ticket;
}

function cli(databasePath: string, ...args: string[]) {
  return spawnSync(process.execPath, [CLI, ...args], {
    cwd: INSTANCE,
    encoding: 'utf8',
    env: { ...process.env, OYL_INSTANCE_DATABASE: databasePath },
  });
}

/**
 * The operator's switch for other riders on (#2609, ADR 0046 D-9): off by
 * default, so a rider who is not the operator — every rider of an instance
 * with no `OYL_INSTANCE_OWNER_KEY` — has no local model until it is.
 */
async function letOtherRidersUseTheLocalModel(databasePath: string): Promise<void> {
  const write = openServingStore(databasePath);
  try {
    await write.putAnalysisSetting({
      localUrl: null,
      localModel: null,
      reasoningTokens: null,
      offerLocal: null,
      offerHosted: null,
      othersLocal: true,
      updatedAt: 1,
      updatedBy: 'cli',
    });
  } finally {
    await write.close();
  }
}

function wsUrl(url: string): string {
  return url.replace('http://', 'ws://');
}

describe('the running instance forgets every rate-limited address when its window ends — #892', () => {
  // The privacy policy: the project's instance holds an internet address "in
  // memory only, for at most an hour". Until the merge with #895 nothing built
  // an identity on a running instance, so nothing ran the sweep; now
  // `startInstance` builds one, and must run it.
  it('sweeps on every minute boundary once the store is open, with no further request, and stops on stop', async () => {
    const path = join(await freshDirectory(), 'instance.sqlite');
    await migrateForDeploy(path);
    // A pinned epoch, as `identity-testing.ts` pins one: 13 min 20 s into an
    // hour and 20 s into a minute, so the next minute boundary is never the
    // hour's. Seeded from `Date.now()` it failed in the last minute of every
    // hour (#892's merge review).
    const clock = { ms: 1_790_000_000_000 };
    const pending: { at: number; run: () => void }[] = [];
    let cleared = 0;
    let lastCleared: unknown;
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
        cleared += 1;
        lastCleared = handle;
      },
    };
    const { instance } = await start(
      path,
      {},
      { timing: { now: () => clock.ms, sweepTimers: timers } },
    );
    await instance.opened;
    // #784: the rooms' sweep is armed beside it, on the next ten-minute
    // boundary, through the same timers. Held apart here, so what follows
    // reads the rate limits' alone.
    // The room connections' sessions are asked after on the next even second.
    const sessionsAsked = pending.find((entry) => entry.at === clock.ms + ROOM_SESSIONS_PERIOD_MS);
    pending.splice(pending.indexOf(sessionsAsked!), 1);
    expect(pending).toHaveLength(6);
    const roomsSweep = pending.find((entry) => entry.at % ROOM_SWEEP_PERIOD_MS === 0);
    expect(roomsSweep?.at).toBe(Math.ceil(clock.ms / ROOM_SWEEP_PERIOD_MS) * ROOM_SWEEP_PERIOD_MS);
    pending.splice(pending.indexOf(roomsSweep!), 1);
    // #1095: and the analysis jobs' hourly sweep, on the next hour.
    const jobsSweep = pending.find((entry) => entry.at % ANALYSIS_SWEEP_PERIOD_MS === 0);
    expect(jobsSweep?.at).toBe(
      Math.ceil(clock.ms / ANALYSIS_SWEEP_PERIOD_MS) * ANALYSIS_SWEEP_PERIOD_MS,
    );
    pending.splice(pending.indexOf(jobsSweep!), 1);
    // #1381: and the notices' hourly erasure, on the next hour too.
    const noticeSweep = pending.find((entry) => entry.at % NOTICE_RETENTION_SWEEP_PERIOD_MS === 0);
    expect(noticeSweep?.at).toBe(
      Math.ceil(clock.ms / NOTICE_RETENTION_SWEEP_PERIOD_MS) * NOTICE_RETENTION_SWEEP_PERIOD_MS,
    );
    pending.splice(pending.indexOf(noticeSweep!), 1);
    // #3781: and the owed recovery notices' hourly try, with SMTP off too,
    // since it deletes what is past its age limit: on the next hour as well.
    const owedSweep = pending.find((entry) => entry.at % 3_600_000 === 0);
    expect(owedSweep?.at).toBe(Math.ceil(clock.ms / 3_600_000) * 3_600_000);
    pending.splice(pending.indexOf(owedSweep!), 1);
    // #5122: and the hourly clearing of sign-in records and ended sessions.
    const signInSweep = pending.find((entry) => entry.at % 3_600_000 === 0);
    expect(signInSweep?.at).toBe(Math.ceil(clock.ms / 3_600_000) * 3_600_000);
    pending.splice(pending.indexOf(signInSweep!), 1);
    await signIn(instance.url, 'Ann Rider', Math.floor(clock.ms / 1000));
    const held = instance.heldRateLimitKeys();
    expect(held).toBeGreaterThan(1);
    // The minute's limits end on the next minute boundary…
    expect(pending).toHaveLength(1);
    const minute = pending.shift()!;
    expect(minute.at % 60_000).toBe(0);
    clock.ms = minute.at;
    minute.run();
    const afterMinute = instance.heldRateLimitKeys();
    expect(afterMinute).toBeLessThan(held);
    // …and the hour's — the registration counted against the address — on
    // the hour, which is the policy's bound.
    expect(afterMinute).toBeGreaterThan(0);
    expect(pending).toHaveLength(1);
    const next = pending.shift()!;
    clock.ms = Math.ceil(next.at / 3_600_000) * 3_600_000;
    next.run();
    expect(instance.heldRateLimitKeys()).toBe(0);
    expect(pending).toHaveLength(1);
    await instance.stop();
    running = undefined;
    // Every sweep is stopped: the rate limits', the rooms', the jobs', the
    // notices', the owed recovery notices', the sign-in records' and the room
    // connections'.
    expect(cleared).toBe(7);
    // The last is stopped once no rider is in a room.
    expect(lastCleared).toBe(sessionsAsked);
    expect(pending).toHaveLength(0);
  });
});

describe('the running instance erases a notice’s notifier details when they are due — #1381, #1923', () => {
  it('erases what fell due while it was stopped as it starts, and what falls due later on the hour', async () => {
    const path = join(await freshDirectory(), 'instance.sqlite');
    await migrateForDeploy(path);
    const decided = 1_790_000_000;
    const store = await openSqlStore(path);
    const notice = async (
      marker: string,
      decidedAt: number | null,
      receivedAt = decided - 60,
    ): Promise<number> => {
      const noticeId = await store.putNotice({
        receivedAt,
        kind: 'illegal_content',
        explanation: `${marker}-explanation`,
        items: [],
        location: `${marker}-location`,
        notifierName: `${marker}-name`,
        notifierEmail: `${marker}-email@example.com`,
        bonaFide: true,
      });
      if (decidedAt === null) return noticeId;
      expect(
        await store.putNoticeStep({
          noticeId,
          step: 'decided',
          actorAthleteId: 'moderator',
          decision: 'Not illegal.',
          logId: null,
          at: decidedAt,
        }),
      ).toBe('recorded');
      return noticeId;
    };
    const due = noticeDetailsDueAt(decided);
    // Due as the instance starts, and due ten minutes later.
    const first = await notice('first', decided);
    const second = await notice('second', decided + 10 * 60);
    // #1923: undecided, received long enough ago to be due as it starts —
    // and undecided, received with the others, so not due for months.
    const undecidedReceived = decided - 200 * 24 * 60 * 60;
    expect(undecidedNoticeDetailsDueAt(undecidedReceived)).toBeLessThanOrEqual(due);
    const undecided = await notice('undecided', null, undecidedReceived);
    const open = await notice('open', null);
    await store.close();

    const clock = { ms: due * 1000 };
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
    const { instance } = await start(
      path,
      {},
      { timing: { now: () => clock.ms, sweepTimers: timers } },
    );
    await instance.opened;
    const erasedOf = async () => {
      const reading = await openSqlStore(path);
      try {
        return new Map(
          (await reading.listNotices()).map((each) => [each.id, each.erased?.at ?? null]),
        );
      } finally {
        await reading.close();
      }
    };
    /** The erasure runs off the request path: read until `noticeId`'s has landed. */
    const erasedOnceOf = async (noticeId: number) => {
      for (let tries = 0; tries < 500; tries += 1) {
        const read = await erasedOf();
        if (read.get(noticeId) !== null) return read;
        await new Promise((done) => setTimeout(done, 10));
      }
      throw new Error(`notice ${String(noticeId)} was never erased`);
    };
    let erased = await erasedOnceOf(first);
    expect(erased.get(first)).toBe(due);
    expect(erased.get(second)).toBeNull();
    erased = await erasedOnceOf(undecided);
    expect(erased.get(undecided)).toBe(due);
    expect(erased.get(open)).toBeNull();

    // The next hour's boundary, by the notices' own sweep.
    const hourly = pending.filter((entry) => entry.at % NOTICE_RETENTION_SWEEP_PERIOD_MS === 0);
    expect(hourly.length).toBeGreaterThan(0);
    clock.ms = hourly[0]!.at;
    for (const entry of hourly) {
      pending.splice(pending.indexOf(entry), 1);
      entry.run();
    }
    erased = await erasedOnceOf(second);
    expect(erased.get(second)).toBe(Math.floor(clock.ms / 1000));
    expect(erased.get(open)).toBeNull();
  });
});

describe('the entry point opens the store — #780 (from #861: every identity route answered 503)', () => {
  it('signs a rider in, mints a ticket over HTTP, and a room worker admits it once — the second time closes 4003', async () => {
    const path = join(await freshDirectory(), 'instance.sqlite');
    await migrateForDeploy(path);
    // The operator's command, run in this process rather than spawned: the
    // same `room-open`, without a second Node starting (#2550).
    expect(
      await runCommand(
        ['room-open', 'ride-1', '--kind', 'ride', '--length', '10000', '--countdown', '0'],
        { database: path },
      ),
    ).toBe(0);
    const { instance } = await start(path);

    const ann = await signIn(instance.url, 'Ann Rider');
    const annTicket = await ticket(instance.url, ann.sessionToken, 'ride-1');
    const rider = await joinRoom(wsUrl(instance.url), 'ride-1', annTicket);
    clients.push(rider);
    await until(() => rider.messages.length > 0, 'a welcome');
    expect(rider.messages[0]).toMatchObject({ type: 'welcome', riderId: 0 });

    const replay = await joinRoom(wsUrl(instance.url), 'ride-1', annTicket);
    clients.push(replay);
    expect(await replay.closed).toEqual({ code: 4003, reason: 'ticket-refused' });
    // The replay changed nothing: still one seat in the room.
    await until(() => rider.messages.some((m) => m.type === 'frame'), 'a frame', WAIT_MS);
    const frame = rider.messages.find((m) => m.type === 'frame');
    expect(frame?.type === 'frame' && frame.riders.length).toBe(1);
  });

  it('serves /metrics after a populated fixture with no athlete id, display name, room id or coordinate in it — #791', async () => {
    const path = join(await freshDirectory(), 'instance.sqlite');
    await migrateForDeploy(path);
    expect(
      await runCommand(
        ['room-open', 'secret-room-7', '--kind', 'ride', '--length', '10000', '--countdown', '0'],
        { database: path },
      ),
    ).toBe(0);
    const token = 't'.repeat(40);
    const { instance } = await start(path, { metrics: true, metricsToken: token });
    const riders = [
      await signIn(instance.url, 'Ann Rider'),
      await signIn(instance.url, 'Zed Quux'),
    ];
    for (const rider of riders) {
      const client = await joinRoom(
        wsUrl(instance.url),
        'secret-room-7',
        await ticket(instance.url, rider.sessionToken, 'secret-room-7'),
      );
      clients.push(client);
    }
    await until(
      () => clients.every((c) => c.messages.some((m) => m.type === 'frame')),
      'frames',
      5_000,
    );
    // A request carrying a coordinate, refused, is counted by its code only.
    await fetch(`${instance.url}/v1/auth/challenge`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ publicKey: 'x', latitude: 51.501364 }),
    });
    // Without the token, or with another, there is nothing there.
    expect((await fetch(`${instance.url}/metrics`)).status).toBe(404);
    expect(
      (
        await fetch(`${instance.url}/metrics`, {
          headers: { authorization: `Bearer ${'u'.repeat(40)}` },
        })
      ).status,
    ).toBe(404);
    const metrics = await (
      await fetch(`${instance.url}/metrics`, { headers: { authorization: `Bearer ${token}` } })
    ).text();
    expect(metrics).toContain('oyl_room_connected_riders{worker="');
    expect(metrics).toMatch(/oyl_room_tick_lateness_ms\{worker="\d",quantile="0.99"\}/);
    expect(metrics).toContain(
      'oyl_http_refusals_total{route="/v1/auth/challenge",reason="validation_failed"} 1',
    );
    for (const secret of [
      ...riders.map((r) => r.athleteId),
      'Ann Rider',
      'Zed Quux',
      'secret-room-7',
      '51.50',
    ]) {
      expect(metrics).not.toContain(secret);
    }
    const connected = [...metrics.matchAll(/^oyl_room_connected_riders\{[^}]*\} (\d+)$/gm)].reduce(
      (sum, match) => sum + Number(match[1]),
      0,
    );
    expect(connected).toBe(2);
  });

  it('does not serve /metrics unless the operator turned it on', async () => {
    const path = join(await freshDirectory(), 'instance.sqlite');
    await migrateForDeploy(path);
    const { instance } = await start(path);
    expect((await fetch(`${instance.url}/metrics`)).status).toBe(404);
  });
});

describe('the SMTP mailer, wired — #3734', () => {
  it('tries the notices it owes once it starts, and again every hour (#3743)', async () => {
    const path = join(await freshDirectory(), 'instance.sqlite');
    await migrateForDeploy(path);
    // Three athletes, each owed a notice of recovery.
    const seeding = await openSqlStore(path);
    await seedWorld(seeding);
    const owed = await seeding.listOwedRecoveryNotices(10);
    await seeding.close();
    expect(owed).toHaveLength(3);
    // A mail server on the loopback address whose certificate the instance
    // does not trust: each try reaches it, fails its handshake as `tls`, and
    // leaves every notice owed for the next.
    const server = await startSmtpFake({ tls: 'implicit' });
    try {
      const clock = { ms: 1_790_000_000_000 };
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
      const mail = {
        host: '127.0.0.1',
        port: server.port,
        tls: 'implicit' as const,
        user: 'mailer',
        password: 'synthetic-password-opens-nothing',
        from: 'recovery@example.org',
        dailyBudget: 80,
      };
      const { instance, lines } = await start(
        path,
        { mail },
        { timing: { now: () => clock.ms, sweepTimers: timers } },
      );
      await instance.opened;
      const failedTls = () =>
        lines.filter((line) => line === '{"event":"mail","state":"failed","code":"tls"}').length;
      await until(() => failedTls() === 1, 'the first try', WAIT_MS);
      // The next hour's boundary: every sweep due then runs, the owed notices' among them.
      const hour = Math.ceil(clock.ms / 3_600_000) * 3_600_000;
      clock.ms = hour;
      for (const entry of pending.filter((each) => each.at === hour)) entry.run();
      await until(() => failedTls() === 2, 'the hourly try', WAIT_MS);
      await running?.stop();
      running = undefined;
      const after = await openSqlStore(path);
      expect(await after.listOwedRecoveryNotices(10)).toEqual(owed);
      await after.close();
      expect(lines.join('\n')).not.toContain('@example.org');
    } finally {
      await server.close();
    }
  });

  it('with SMTP off, still deletes a notice owed past its age limit (#3781)', async () => {
    const path = join(await freshDirectory(), 'instance.sqlite');
    await migrateForDeploy(path);
    const seeding = await openSqlStore(path);
    await seedWorld(seeding);
    const [first] = await seeding.listOwedRecoveryNotices(10);
    await seeding.close();
    // A week and a second after the seeded notices were owed.
    const clock = { ms: (first!.at + OWED_NOTICE_MAX_AGE_SECONDS + 1) * 1000 };
    const { instance } = await start(path, {}, { timing: { now: () => clock.ms } });
    await instance.opened;
    const owedNow = async () => {
      const reading = await openSqlStore(path);
      try {
        return await reading.listOwedRecoveryNotices(10);
      } finally {
        await reading.close();
      }
    };
    const started = Date.now();
    while ((await owedNow()).length > 0) {
      if (Date.now() - started > WAIT_MS) throw new Error('timed out waiting for the age limit');
      await new Promise((done) => setTimeout(done, 5));
    }
    expect(await owedNow()).toEqual([]);
  });

  it('a stop waits for a mail in hand, but no longer than its bound (#3781)', async () => {
    const path = join(await freshDirectory(), 'instance.sqlite');
    await migrateForDeploy(path);
    const seeding = await openSqlStore(path);
    await seedWorld(seeding);
    await seeding.close();
    // A mail server that accepts the connection and never greets: the
    // mailer would wait its 10 s greeting timeout on the first owed notice.
    const server = await startSmtpFake({ tls: 'starttls', silent: true });
    try {
      const mail = {
        host: '127.0.0.1',
        port: server.port,
        tls: 'starttls' as const,
        user: 'mailer',
        password: 'synthetic-password-opens-nothing',
        from: 'recovery@example.org',
        dailyBudget: 80,
      };
      // The seeded notices' own time, so none is past its age limit.
      const { instance } = await start(
        path,
        { mail },
        { timing: { now: () => 1_790_000_000_000, mailDrainMs: 400 } },
      );
      await instance.opened;
      await until(() => server.connections() === 1, 'the first owed notice', WAIT_MS);
      const stopping = Date.now();
      await running?.stop();
      running = undefined;
      const took = Date.now() - stopping;
      // It waited for the mail queue, and gave up at the bound, not the server's timeout.
      expect(took).toBeGreaterThanOrEqual(350);
      expect(took).toBeLessThan(4_000);
    } finally {
      await server.close();
    }
  });

  const recoverEmail = (url: string) =>
    fetch(`${url}/v1/auth/recover/email`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ address: 'nobody@example.org' }),
    });
  const token = 't'.repeat(40);
  const scrape = async (url: string) =>
    (await fetch(`${url}/metrics`, { headers: { authorization: `Bearer ${token}` } })).text();

  it('configured, turns email recovery on and counts mail in /metrics; unconfigured, the route is not_found as before', async () => {
    const path = join(await freshDirectory(), 'instance.sqlite');
    await migrateForDeploy(path);
    const mail = {
      host: 'smtp.example.org',
      port: 465,
      tls: 'implicit' as const,
      user: 'mailer',
      password: 'synthetic-password-opens-nothing',
      from: 'recovery@example.org',
      dailyBudget: 80,
    };
    const { instance } = await start(path, { metrics: true, metricsToken: token, mail });
    expect((await recoverEmail(instance.url)).status).toBe(204);
    const metrics = await scrape(instance.url);
    expect(metrics).toContain('\noyl_mail_sent_total 0\n');
    expect(metrics).toContain('\noyl_mail_failed_total 0\n');
    expect(metrics).toContain('\noyl_mail_budget_refused_total 0\n');
    // #3781: the mail queue's drops, wired from the identity.
    expect(metrics).toContain('\noyl_mail_queue_dropped_total 0\n');
    // The Fable review of #3796: recovery codes the per-athlete cap dropped.
    expect(metrics).toContain('\noyl_mail_recovery_capped_total 0\n');
    await running?.stop();
    running = undefined;

    const { instance: plain } = await start(path, { metrics: true, metricsToken: token });
    const refused = await recoverEmail(plain.url);
    expect(refused.status).toBe(404);
    expect(await scrape(plain.url)).not.toContain('oyl_mail_');
  });

  it('writes the month’s hosted-AI spend where a ceiling is set, and none where it is not — #3513', async () => {
    const path = join(await freshDirectory(), 'instance.sqlite');
    await migrateForDeploy(path);
    // A settled job and an open reservation this month, written before the instance starts: a restart reads them.
    const now = Date.now();
    const month = new Date(now).toISOString().slice(0, 7);
    const athleteId = 'athlete-spend';
    const store = openServingStore(path);
    await store.registerAthlete(registrationFixture(athleteId));
    const reservation = {
      athleteId,
      month,
      counter: 'free-write-ups' as const,
      limit: 3,
      amount: 160_000,
      budget: 14_650_000,
      at: now,
    };
    await store.reserveHostedAi({ ...reservation, jobId: 'settled' });
    await store.settleHostedAi(athleteId, 'settled', { spent: 250_000 });
    await store.reserveHostedAi({ ...reservation, jobId: 'open' });
    await store.close();
    const allowance = {
      ceiling: 20_000_000,
      hostingBill: 5_350_000,
      price: { input: 1_000_000, output: 4_000_000 },
      freeWriteUps: 3,
      writeUpsPerMonth: 30,
      replansPerMonth: 0,
      rideMinutesPerMonth: 0,
    };
    await start(path, { metrics: true, metricsToken: token }, { config: { allowance } });
    const lines = (await scrape(running!.url)).split('\n');
    for (const expected of [
      'oyl_hosted_ai_spend_ceiling_dollars 20',
      'oyl_hosted_ai_hosting_bill_dollars 5.35',
      // The open reservation's job did not survive the restart, so the start
      // settled it at its whole worst case: $0.25 + $0.16.
      'oyl_hosted_ai_spent_dollars 0.41',
      // #5167: and that much of it is an estimate.
      'oyl_hosted_ai_estimated_dollars 0.16',
      'oyl_hosted_ai_reserved_dollars 0',
      'oyl_hosted_ai_ceiling_reached 0',
    ]) {
      expect(lines).toContain(expected);
    }
    // No rider in them: not the athlete, and no label at all.
    expect(lines.filter((line) => line.startsWith('oyl_hosted_ai_')).join('\n')).not.toMatch(
      /[{}]|athlete/,
    );
    await running?.stop();
    running = undefined;

    await start(path, { metrics: true, metricsToken: token });
    expect(await scrape(running!.url)).not.toContain('oyl_hosted_ai_');
  });
});

describe('an instance’s ceilings on rooms, on the running instance — #3749', () => {
  /** A real instance with one group ride open, `ride`, and these ceilings. */
  async function ceilinged(overrides: Partial<ServerConfig>, rooms: readonly string[] = ['ride']) {
    const path = join(await freshDirectory(), 'instance.sqlite');
    await migrateForDeploy(path);
    for (const roomId of rooms) {
      expect(
        await runCommand(
          ['room-open', roomId, '--kind', 'ride', '--length', '10000', '--countdown', '0'],
          { database: path },
        ),
      ).toBe(0);
    }
    // Each rider from an address of their own (the documentation range, RFC
    // 5737), through a proxy the instance trusts: an address registers three.
    const started = await start(path, overrides, {
      config: { clientAddressHeader: ADDRESS_HEADER, trustedProxies: ['127.0.0.1'] },
    });
    return { ...started, path };
  }

  const ADDRESS_HEADER = 'x-test-client-address';
  let riders = 0;

  async function seat(url: string, name: string, roomId = 'ride') {
    riders += 1;
    const rider = await signIn(url, name, undefined, {
      [ADDRESS_HEADER]: `198.51.100.${String(riders)}`,
    });
    const client = await joinRoom(
      wsUrl(url),
      roomId,
      await ticket(url, rider.sessionToken, roomId),
    );
    clients.push(client);
    return { rider, client };
  }

  const welcomedIn = (client: RoomClient) => client.messages.some((m) => m.type === 'welcome');

  it('refuses a fourth rider at a seated ceiling of 3, and the three riders’ frames go on unchanged', async () => {
    const { instance } = await ceilinged({
      roomCeilings: { sockets: undefined, rooms: undefined, seated: 3 },
    });
    const three: Awaited<ReturnType<typeof seat>>[] = [];
    for (const name of ['Ann', 'Bob', 'Cat']) three.push(await seat(instance.url, name));
    await until(() => three.every(({ client }) => welcomedIn(client)), 'three welcomes', WAIT_MS);
    const fourth = await seat(instance.url, 'Dee');
    expect(await fourth.client.closed).toEqual({ code: 4007, reason: 'instance-full' });
    expect(fourth.client.messages).toEqual([{ type: 'refuse', reason: 'instance-full' }]);
    // Every frame each of the three receives, before and after, is of the same three riders.
    const after = three.map(({ client }) => client.messages.length);
    await until(
      () =>
        three.every(({ client }, i) =>
          client.messages.slice(after[i]).some((m) => m.type === 'frame'),
        ),
      'a frame after the refusal',
      WAIT_MS,
    );
    for (const { client } of three) {
      const frames = client.messages.filter((m) => m.type === 'frame');
      for (const frame of frames) {
        expect(frame.type === 'frame' && frame.riders.map((r) => r.riderId)).toEqual([0, 1, 2]);
      }
    }
  });

  it('gives a rider who dropped their own seat back with the instance at its ceiling', async () => {
    const { instance } = await ceilinged({
      roomCeilings: { sockets: undefined, rooms: undefined, seated: 3 },
    });
    const three: Awaited<ReturnType<typeof seat>>[] = [];
    for (const name of ['Ann', 'Bob', 'Cat']) three.push(await seat(instance.url, name));
    await until(() => three.every(({ client }) => welcomedIn(client)), 'three welcomes', WAIT_MS);
    const [ann] = three;
    if (ann === undefined) throw new Error('no Ann');
    ann.client.socket.terminate();
    await until(() => instance.router.counts().sockets === 2, 'ann’s socket to go', WAIT_MS);
    // Her held seat still counts: the instance is still at its ceiling…
    expect(instance.router.counts().seated).toBe(3);
    const again = await joinRoom(
      wsUrl(instance.url),
      'ride',
      await ticket(instance.url, ann.rider.sessionToken, 'ride'),
    );
    clients.push(again);
    // …and she rejoins inside the window, into the same seat.
    const first = ann.client.messages.find((m) => m.type === 'welcome');
    await until(() => again.messages.length > 0, 'ann’s answer', WAIT_MS);
    expect(again.messages[0]).toMatchObject({
      type: 'welcome',
      riderId: first?.type === 'welcome' ? first.riderId : -1,
    });
  });

  it('knows a rider coming back by the rejoin token of their ticket: a stranger’s socket a moment old makes way — #3793', async () => {
    const { instance } = await ceilinged({
      roomCeilings: { sockets: 2, rooms: undefined, seated: undefined },
    });
    const ann = await seat(instance.url, 'Ann');
    const bob = await seat(instance.url, 'Bob');
    await until(() => welcomedIn(ann.client) && welcomedIn(bob.client), 'two welcomes', WAIT_MS);
    ann.client.socket.terminate();
    await until(() => instance.router.counts().sockets === 1, 'ann’s socket to go', WAIT_MS);
    // Her ticket first, so that the strangers' sockets are as young as can be
    // when she comes back: far younger than the router's minimum age.
    const answer = await fetch(`${instance.url}/v1/rooms/ride/ticket`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${ann.rider.sessionToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ declaredMassKilograms: 72 }),
    });
    expect(answer.status).toBe(200);
    const minted = (await answer.json()) as { ticket: string; rejoinToken: string };
    // Two sockets that say nothing: her freed place, and the one probation
    // place her held seat opens.
    for (let i = 0; i < 2; i += 1)
      clients.push(await joinRoom(wsUrl(instance.url), 'ride', undefined));
    expect(instance.router.counts().sockets).toBe(3);
    const again = await joinRoom(wsUrl(instance.url), 'ride', minted.ticket, {
      rejoinToken: minted.rejoinToken,
    });
    clients.push(again);
    const first = ann.client.messages.find((m) => m.type === 'welcome');
    await until(() => again.messages.length > 0, 'ann’s answer', WAIT_MS);
    expect(again.messages[0]).toMatchObject({
      type: 'welcome',
      riderId: first?.type === 'welcome' ? first.riderId : -1,
    });
    expect(instance.router.refusals()).toEqual({});
  });

  it('answers instance_full for a new room at the rooms ceiling, stores no route, and starts no other room', async () => {
    const { instance, path } = await ceilinged(
      { roomCeilings: { sockets: undefined, rooms: 1, seated: undefined } },
      ['ride', 'idle'],
    );
    const { rider, client } = await seat(instance.url, 'Ann');
    await until(() => welcomedIn(client), 'a welcome', WAIT_MS);
    const made = await fetch(`${instance.url}/v1/rooms`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${rider.sessionToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify(roomBody()),
    });
    expect(made.status).toBe(503);
    expect(await made.json()).toEqual({
      error: {
        code: 'instance_full',
        message: 'This instance is full. Try again in a few minutes.',
      },
    });
    expect(existsSync(join(serverConfig(path).blobsPath, 'rooms', 'objects'))).toBe(false);
    const other = await seat(instance.url, 'Bob', 'idle');
    expect(await other.client.closed).toEqual({ code: 4007, reason: 'instance-full' });
  });

  it('closes a socket that never says hello at its deadline, and it no longer counts', async () => {
    const { instance } = await ceilinged({ helloDeadlineMs: 300 });
    const silent = await joinRoom(wsUrl(instance.url), 'ride', undefined);
    clients.push(silent);
    await until(() => instance.router.counts().sockets === 1, 'the socket counted', WAIT_MS);
    expect(await silent.closed).toEqual({ code: 1008, reason: 'hello-expected' });
    await until(() => instance.router.counts().sockets === 0, 'the socket let go', WAIT_MS);
  });

  it('shows the ceilings and counts on /metrics, read back after a join and a leave', async () => {
    const token = 't'.repeat(40);
    const { instance } = await ceilinged({
      metrics: true,
      metricsToken: token,
      roomCeilings: { sockets: 10, rooms: 5, seated: 1 },
    });
    const scrape = async () =>
      (
        await fetch(`${instance.url}/metrics`, { headers: { authorization: `Bearer ${token}` } })
      ).text();
    const ann = await seat(instance.url, 'Ann');
    await until(() => welcomedIn(ann.client), 'a welcome', WAIT_MS);
    const bob = await seat(instance.url, 'Bob');
    expect(await bob.client.closed).toEqual({ code: 4007, reason: 'instance-full' });
    await until(() => instance.router.counts().sockets === 1, 'bob’s socket to go', WAIT_MS);
    const joined = await scrape();
    for (const expected of [
      'oyl_instance_room_sockets 1',
      'oyl_instance_room_sockets_ceiling 10',
      'oyl_instance_rooms_running 1',
      'oyl_instance_rooms_running_ceiling 5',
      'oyl_instance_riders_seated 1',
      'oyl_instance_riders_seated_ceiling 1',
    ]) {
      expect(joined.split('\n')).toContain(expected);
    }
    expect(joined).toMatch(/^oyl_room_refusals_total\{worker="\d",reason="instance-full"\} 1$/m);
    // Ann leaves: her socket goes, and her seat is held inside the rejoin window.
    ann.client.socket.close(1000, 'bye');
    await until(() => instance.router.counts().sockets === 0, 'ann’s socket to go', WAIT_MS);
    const left = (await scrape()).split('\n');
    expect(left).toContain('oyl_instance_room_sockets 0');
    expect(left).toContain('oyl_instance_riders_seated 1');
    for (const secret of [ann.rider.athleteId, 'Ann', 'ride"']) {
      expect(left.join('\n')).not.toContain(secret);
    }
  });
});

describe('usernames required need a mailer (#3918)', () => {
  const mail = {
    host: '127.0.0.1',
    port: 1,
    tls: 'implicit' as const,
    user: 'mailer',
    password: 'synthetic-password-opens-nothing',
    from: 'recovery@example.org',
    dailyBudget: 80,
  };

  it('refuses to start with usernames required and no mail, naming both settings, and touches no database', async () => {
    const path = join(await freshDirectory(), 'instance.sqlite');
    await expect(start(path, {}, { config: { usernames: 'required' } })).rejects.toThrow(
      /OYL_INSTANCE_USERNAMES=required.*OYL_INSTANCE_SMTP_/,
    );
    expect(existsSync(path)).toBe(false);
  });

  it('starts with usernames required and mail set, and with usernames on and no mail', async () => {
    const path = join(await freshDirectory(), 'instance.sqlite');
    await migrateForDeploy(path);
    const required = await start(path, { mail }, { config: { usernames: 'required' } });
    expect((await fetch(`${required.instance.url}/instance`)).status).toBe(200);
    await required.instance.stop();
    running = undefined;
    const on = await start(path, {}, { config: { usernames: 'on' } });
    expect((await fetch(`${on.instance.url}/instance`)).status).toBe(200);
  });
});

describe('migrations are a deploy step — #791 criteria 5 and 8', () => {
  it('refuses to start against an un-migrated database, naming the command', async () => {
    const path = join(await freshDirectory(), 'instance.sqlite');
    const run = spawnSync(process.execPath, [MAIN], {
      cwd: INSTANCE,
      encoding: 'utf8',
      env: {
        ...process.env,
        OYL_INSTANCE_COMMIT: COMMIT,
        OYL_INSTANCE_PORT: '0',
        OYL_INSTANCE_DATABASE: path,
      },
      timeout: 20_000,
    });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('node src/operator/cli.ts migrate');
  });

  it('says in its startup log that analysis is off, and why, for a refused model address (#1096)', async () => {
    const path = join(await freshDirectory(), 'instance.sqlite');
    const run = spawnSync(process.execPath, [MAIN], {
      cwd: INSTANCE,
      encoding: 'utf8',
      env: {
        ...process.env,
        OYL_INSTANCE_COMMIT: COMMIT,
        OYL_INSTANCE_PORT: '0',
        OYL_INSTANCE_DATABASE: path,
        OYL_INSTANCE_ANALYSIS_MODEL_URL: 'http://ollama.local:11434/v1',
        OYL_INSTANCE_ANALYSIS_MODEL: 'scripted',
      },
      timeout: 20_000,
    });
    // It goes on to refuse the un-migrated database; the refused model
    // address was not a reason to stop, and was said first.
    expect(run.stderr).toContain(
      'instance: analysis is off: OYL_INSTANCE_ANALYSIS_MODEL_URL was refused because',
    );
    expect(run.stderr).toContain('node src/operator/cli.ts migrate');
  });

  it('is not ready — and admits no room — while a migration is running, and is once it has finished', async () => {
    const path = join(await freshDirectory(), 'instance.sqlite');
    // A box coming back from a reboot: the database is one migration behind
    // and the deploy's migrate step has started (its marker is there).
    await migrateAllBut(path, 1);
    await writeFile(migratingMarker(path), 'now\n');

    const { instance } = await start(path);
    expect((await fetch(`${instance.url}/health`)).status).toBe(200);
    const notYet = await fetch(`${instance.url}/ready`);
    expect(notYet.status).toBe(503);
    expect(await notYet.json()).toMatchObject({
      status: 'not_ready',
      checks: { migrations: 'migrating' },
    });
    await expect(joinRoom(wsUrl(instance.url), 'any', 'ticket')).rejects.toThrow(
      'upgrade answered 503',
    );
    expect(
      (await fetch(`${instance.url}/v1/auth/challenge`, { method: 'POST', body: '{}' })).status,
    ).toBe(503);

    await migrateForDeploy(path);
    await instance.opened;
    const now = await fetch(`${instance.url}/ready`);
    expect(await now.json()).toEqual({
      status: 'ready',
      checks: { database: true, migrations: 'at-head', rooms: true },
    });
  });
});

describe('a race rider who drops mid-race rejoins it — #895 review B1', () => {
  it('rejoins the running race through the real instance and router, with a fresh ticket, into the same seat', async () => {
    const path = join(await freshDirectory(), 'instance.sqlite');
    await migrateForDeploy(path);
    expect(
      await runCommand(
        ['room-open', 'race-rejoin', '--kind', 'race', '--length', '100000', '--countdown', '0'],
        { database: path },
      ),
    ).toBe(0);
    const { instance } = await start(path);
    const ann = await signIn(instance.url, 'Ann');
    const bob = await signIn(instance.url, 'Bob');
    const annFirst = await joinRoom(
      wsUrl(instance.url),
      'race-rejoin',
      await ticket(instance.url, ann.sessionToken, 'race-rejoin'),
    );
    const bobSocket = await joinRoom(
      wsUrl(instance.url),
      'race-rejoin',
      await ticket(instance.url, bob.sessionToken, 'race-rejoin'),
    );
    clients.push(annFirst, bobSocket);
    await until(() => annFirst.messages.length > 0 && bobSocket.messages.length > 0, 'welcomes');
    const annSeat = annFirst.messages[0]?.type === 'welcome' ? annFirst.messages[0].riderId : -1;
    const started = await fetch(`${instance.url}/v1/rooms/race-rejoin/start`, {
      method: 'POST',
      headers: { authorization: `Bearer ${ann.sessionToken}` },
    });
    expect(started.status).toBe(200);
    await until(
      () => bobSocket.messages.some((m) => m.type === 'frame'),
      'the race running',
      WAIT_MS,
    );
    // The race has left its lobby, and the store says so.
    const fresh = openServingStore(path);
    try {
      for (let i = 0; (await fresh.getRoomCourse('race-rejoin'))?.raceStartedAt == null; i += 1) {
        if (i > 100) throw new Error('the race was never marked started');
        await new Promise((done) => setTimeout(done, 50));
      }
    } finally {
      await fresh.close();
    }

    // Ann's connection drops — a tunnel restart — and she comes back at once.
    annFirst.socket.terminate();
    const annAgain = await joinRoom(
      wsUrl(instance.url),
      'race-rejoin',
      await ticket(instance.url, ann.sessionToken, 'race-rejoin'),
    );
    clients.push(annAgain);
    await until(() => annAgain.messages.length > 0, 'an answer to the rejoin', WAIT_MS);
    expect(annAgain.messages[0]).toMatchObject({ type: 'welcome', riderId: annSeat });
    await until(
      () => annAgain.messages.some((m) => m.type === 'frame'),
      'frames after the rejoin',
      WAIT_MS,
    );
  });
});

/**
 * The URL a spawned instance says it is `listening` on (#2774): its own log
 * record, on its stdout, which `serve.ts` writes once `startInstance` has
 * returned — the store open at the head and every room worker spawned, so
 * `/ready` is true from then on. Event-driven, bounded by nothing but the
 * case's own timeout: a fixed count of polls gave a loaded runner about 3 s.
 * An instance that exits first rejects, with what it wrote to stderr.
 */
function listeningOn(child: ChildProcessByStdio<null, Readable, Readable>): Promise<string> {
  return new Promise((resolve, reject) => {
    let stderr = '';
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk;
    });
    const lines = createInterface({ input: child.stdout });
    lines.on('line', (line) => {
      let record: unknown;
      try {
        record = JSON.parse(line);
      } catch {
        return;
      }
      const { event, url } = record as { event?: unknown; url?: unknown };
      if (event === 'listening' && typeof url === 'string') resolve(url);
    });
    child.once('exit', (code, signal) => {
      reject(
        new Error(
          `the instance exited before it was listening (${String(code ?? signal)}): ${stderr}`,
        ),
      );
    });
  });
}

describe('graceful shutdown drains rooms — #780 criterion 6', () => {
  // A case that times out never reaches its own `finally`: the instance it
  // spawned is killed here, so no wait left pending outlives the case.
  let spawned: ChildProcessByStdio<null, Readable, Readable> | undefined;
  afterEach(() => {
    if (spawned?.exitCode === null && spawned.signalCode === null) spawned.kill('SIGKILL');
    spawned = undefined;
  });

  it('on SIGTERM mid-race tells the riders the server is stopping, and the result already final is on disk', async () => {
    const dir = await freshDirectory();
    const path = join(dir, 'instance.sqlite');
    await migrateForDeploy(path);
    // The operator's command, run in this process rather than spawned: the
    // same `room-open` without a second Node starting, which took 0.3 to 5.4 s
    // of this case locally (#2551). The instance below is still its own process.
    // It reports as JSON on stdout; keep that out of the run's output.
    const report = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    try {
      expect(
        await runCommand(
          ['room-open', 'race-1', '--kind', 'race', '--length', '2', '--countdown', '0'],
          { database: path },
        ),
      ).toBe(0);
    } finally {
      report.mockRestore();
    }
    // Port 0, the operating system's choice, read back from the `listening`
    // line: never a random port (#954), nor one picked here and bound there (#3939).
    const child = spawn(process.execPath, [MAIN], {
      cwd: INSTANCE,
      env: {
        ...process.env,
        OYL_INSTANCE_COMMIT: COMMIT,
        OYL_INSTANCE_PORT: '0',
        OYL_INSTANCE_DATABASE: path,
        OYL_INSTANCE_ORIGIN: TEST_ORIGIN,
        OYL_INSTANCE_REGISTRATION: 'open',
        OYL_INSTANCE_ROOM_WORKERS: '1',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    spawned = child;
    let ann: { athleteId: string; sessionToken: string } | undefined;
    const exited = new Promise<number | null>((done) => child.on('exit', (code) => done(code)));
    const listening = listeningOn(child);
    // Handled now, so an exit before the await below is never an unhandled
    // rejection; the await still throws it.
    listening.catch(() => undefined);
    try {
      const url = await listening;
      expect(url).toMatch(/^http:\/\/127\.0\.0\.1:[1-9][0-9]*$/);
      const ready = await fetch(`${url}/ready`);
      expect(ready.status, await ready.text()).toBe(200);
      ann = await signIn(url, 'Ann');
      const bob = await signIn(url, 'Bob');
      const annSocket = await joinRoom(
        wsUrl(url),
        'race-1',
        await ticket(url, ann.sessionToken, 'race-1'),
      );
      const bobSocket = await joinRoom(
        wsUrl(url),
        'race-1',
        await ticket(url, bob.sessionToken, 'race-1'),
      );
      clients.push(annSocket, bobSocket);
      await until(
        () => bobSocket.messages.length > 0 && annSocket.messages.length > 0,
        'welcomes',
        WELCOMES_WAIT_MS,
      );
      const started = await fetch(`${url}/v1/rooms/race-1/start`, {
        method: 'POST',
        headers: { authorization: `Bearer ${ann.sessionToken}` },
      });
      expect(started.status).toBe(200);
      // Ann rides; Bob does not. The course is 2 m (#2551): a room sends a frame
      // a second, and Ann at 800 W has ridden 2.8 m by the first, so she
      // has finished one frame after the start: a longer course costs a
      // second of the case per frame. The phases below are bounded inside
      // the case's own 5 s so that a slow one fails by name.
      let sequence = 0;
      const pedal = setInterval(() => {
        sequence += 1;
        annSocket.report(sequence, 800);
      }, 250);
      try {
        await until(
          () =>
            annSocket.messages.some(
              (m) =>
                m.type === 'frame' &&
                m.riders[0]?.decimetres !== undefined &&
                m.riders[0].decimetres >= 20,
            ),
          'Ann across the line',
          ACROSS_THE_LINE_WAIT_MS,
        );
      } finally {
        clearInterval(pedal);
      }
      // Her result is final: give the room worker's report a moment to be written.
      const store = openServingStore(path);
      try {
        for (let i = 0; (await store.listRoomResults('race-1')).length === 0; i += 1) {
          if (i > 20) throw new Error('no result was written');
          await new Promise((done) => setTimeout(done, 50));
        }
      } finally {
        await store.close();
      }

      child.kill('SIGTERM');
      expect(await bobSocket.closed).toEqual({ code: 1001, reason: 'server-stopping' });
      expect(await exited).toBe(0);
    } finally {
      if (child.exitCode === null) child.kill('SIGKILL');
    }
    // Read back on a fresh connection, as a consumer would: Ann's result and
    // nobody else's, and the race marked as never to be a lobby again.
    const fresh = openServingStore(path);
    try {
      const results = await fresh.listRoomResults('race-1');
      expect(results.map((r) => r.athleteId)).toEqual([ann?.athleteId]);
      expect(results[0]?.finishMs).toBeGreaterThan(0);
      expect((await fresh.getRoomCourse('race-1'))?.raceStartedAt).not.toBeNull();
    } finally {
      await fresh.close();
    }
  });

  it('leaves no connection behind when its main process is killed: the room workers go with it', async () => {
    const dir = await freshDirectory();
    const path = join(dir, 'instance.sqlite');
    await migrateForDeploy(path);
    // As in the case above, in this process.
    const report = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    try {
      await runCommand(['room-open', 'ride-1', '--kind', 'ride', '--length', '10000'], {
        database: path,
      });
    } finally {
      report.mockRestore();
    }
    const child = spawn(process.execPath, [MAIN], {
      cwd: INSTANCE,
      env: {
        ...process.env,
        OYL_INSTANCE_COMMIT: COMMIT,
        OYL_INSTANCE_PORT: '0',
        OYL_INSTANCE_DATABASE: path,
        OYL_INSTANCE_ORIGIN: TEST_ORIGIN,
        OYL_INSTANCE_REGISTRATION: 'open',
        OYL_INSTANCE_ROOM_WORKERS: '1',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    spawned = child;
    const url = await listeningOn(child);
    expect((await fetch(`${url}/ready`)).status).toBe(200);
    const ann = await signIn(url, 'Ann');
    const socket = await joinRoom(
      wsUrl(url),
      'ride-1',
      await ticket(url, ann.sessionToken, 'ride-1'),
    );
    clients.push(socket);
    await until(() => socket.messages.length > 0, 'a welcome', WELCOMES_WAIT_MS);
    child.kill('SIGKILL');
    // No close frame: the worker that held the socket has exited.
    expect((await socket.closed).code).toBe(1006);
  });
});

const UPGRADE_HEADERS =
  'Host: instance.test\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n' +
  'Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n';

/**
 * One upgrade request on a raw socket, as a client that follows no URL rules
 * sends it: what was answered, whole, once the instance has closed the
 * connection — or what had arrived by `WELCOMES_WAIT_MS`, with `closed` false.
 */
function rawUpgrade(port: number, target: string): Promise<{ answer: string; closed: boolean }> {
  return new Promise((resolve) => {
    let answer = '';
    const socket = connect(port, '127.0.0.1');
    const late = setTimeout(() => {
      socket.destroy();
      resolve({ answer, closed: false });
    }, WELCOMES_WAIT_MS);
    socket.setEncoding('utf8');
    socket.on('data', (chunk: string) => {
      answer += chunk;
    });
    socket.on('error', () => undefined);
    socket.once('close', () => {
      clearTimeout(late);
      resolve({ answer, closed: true });
    });
    socket.write(`GET ${target} HTTP/1.1\r\n${UPGRADE_HEADERS}`);
  });
}

/**
 * An upgrade request whose sender is gone before it can be answered: the
 * request written, and the connection reset (a TCP RST) as soon as it is. `then`
 * is sent first when the instance answers the handshake, for a peer that
 * misbehaves only once it has been accepted.
 */
function upgradeThenReset(port: number, requestLine: string, then?: Buffer): Promise<void> {
  return new Promise((resolve) => {
    const socket = connect(port, '127.0.0.1');
    socket.on('error', () => undefined);
    socket.once('close', () => resolve());
    if (then === undefined) {
      socket.write(`${requestLine}\r\n${UPGRADE_HEADERS}`, () => socket.resetAndDestroy());
      return;
    }
    const late = setTimeout(() => socket.resetAndDestroy(), WELCOMES_WAIT_MS);
    socket.once('data', () => {
      clearTimeout(late);
      socket.write(then, () => socket.resetAndDestroy());
    });
    socket.write(`${requestLine}\r\n${UPGRADE_HEADERS}`);
  });
}

describe('an upgrade the instance refuses never ends it', () => {
  let spawned: ChildProcessByStdio<null, Readable, Readable> | undefined;
  afterEach(() => {
    if (spawned?.exitCode === null && spawned.signalCode === null) spawned.kill('SIGKILL');
    spawned = undefined;
  });

  /**
   * The instance as `serve.ts` runs it, in a process of its own — what an
   * error nothing handles ends is that process, with every room in it — with
   * one ride open, `ride-1`, and Ann seated in it on a real socket.
   */
  async function instanceWithARide(env: Readonly<Record<string, string>> = {}) {
    const dir = await freshDirectory();
    const path = join(dir, 'instance.sqlite');
    await migrateForDeploy(path);
    const report = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    try {
      expect(
        await runCommand(
          ['room-open', 'ride-1', '--kind', 'ride', '--length', '100000', '--countdown', '0'],
          { database: path },
        ),
      ).toBe(0);
    } finally {
      report.mockRestore();
    }
    // Port 0, read back from the `listening` line (#3939).
    const child = spawn(process.execPath, [MAIN], {
      cwd: INSTANCE,
      env: {
        ...process.env,
        OYL_INSTANCE_COMMIT: COMMIT,
        OYL_INSTANCE_PORT: '0',
        OYL_INSTANCE_DATABASE: path,
        OYL_INSTANCE_ORIGIN: TEST_ORIGIN,
        OYL_INSTANCE_REGISTRATION: 'open',
        OYL_INSTANCE_ROOM_WORKERS: '1',
        ...env,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    spawned = child;
    let printed = '';
    for (const stream of [child.stdout, child.stderr]) {
      stream.on('data', (chunk: Buffer | string) => {
        printed += chunk.toString();
      });
    }
    const listening = listeningOn(child);
    listening.catch(() => undefined);
    const url = await listening;
    expect(url).toMatch(/^http:\/\/127\.0\.0\.1:[1-9][0-9]*$/);
    const port = Number(new URL(url).port);
    const ann = await signIn(url, 'Ann');
    const annSocket = await joinRoom(
      wsUrl(url),
      'ride-1',
      await ticket(url, ann.sessionToken, 'ride-1'),
    );
    clients.push(annSocket);
    await until(() => annSocket.messages.length > 0, 'a welcome', WELCOMES_WAIT_MS);
    annSocket.report(1, 200);
    return { child, port, url, annSocket, printed: () => printed };
  }

  /** The same process, still serving; and the ride Ann is in, still sending frames. */
  async function stillUp(world: Awaited<ReturnType<typeof instanceWithARide>>): Promise<void> {
    const frames = (): number => world.annSocket.messages.filter((m) => m.type === 'frame').length;
    const framesBefore = frames();
    // A frame a second: by the next one, an error raised by the requests above has been.
    await until(() => frames() > framesBefore, 'a frame afterwards', ACROSS_THE_LINE_WAIT_MS);
    expect(world.child.exitCode, world.printed()).toBeNull();
    expect(world.child.signalCode).toBeNull();
    expect((await fetch(`${world.url}/health`)).status).toBe(200);
    expect(world.annSocket.socket.readyState).toBe(world.annSocket.socket.OPEN);
  }

  it('answers a target that is no URL 400 and closes it, stays up with a ride under way, and prints nothing of it', async () => {
    const world = await instanceWithARide();
    const printedBefore = world.printed().length;
    // Each is a request-target Node's HTTP parser passes on and the listener's
    // `requestUrl` refuses; the last carries a query, which is no more printed
    // than a path.
    const refused = ['*', 'http://[', 'http://[oyl-probe?ticket=oyl-probe-secret'];
    for (const target of refused) {
      const { answer, closed } = await rawUpgrade(world.port, target);
      expect(answer.split('\r\n')[0], target).toBe('HTTP/1.1 400 Bad Request');
      expect(closed, target).toBe(true);
    }
    // #3841: the same parser reads each of these as a path, as it does for
    // every other request, and none is a room's socket: closed unanswered.
    const paths = ['//', '//[', '//x:y/', '/\\', '//[oyl-probe?ticket=oyl-probe-secret'];
    for (const target of paths) {
      expect(await rawUpgrade(world.port, target), target).toEqual({ answer: '', closed: true });
    }
    await stillUp(world);

    // All it printed since is the `/health` asked just above: a record a
    // refused upgrade printed, whatever it held, would be a line more.
    const since = world.printed().slice(printedBefore);
    for (const fragment of ['oyl-probe', '127.0.0.1']) {
      expect(since.includes(fragment), `printed: ${fragment}`).toBe(false);
    }
    const records = since
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => JSON.parse(line) as { event?: unknown; route?: unknown });
    expect(records.map(({ event, route }) => [event, route])).toEqual([['request', '/health']]);
  });

  it.each([
    ['a target that is no URL (400)', 'GET //[ HTTP/1.1'],
    ['a POST to a room’s socket (400)', 'POST /v1/rooms/ride-1/socket HTTP/1.1'],
    ['a room there is none of (404)', 'GET /v1/rooms/no-such-room/socket HTTP/1.1'],
    ['a room’s socket, handed to its worker', 'GET /v1/rooms/ride-1/socket HTTP/1.1'],
    ['a path that is no room’s socket', 'GET /nothing HTTP/1.1'],
  ])('stays up when the peer resets the connection after asking for %s', async (_, requestLine) => {
    const world = await instanceWithARide();
    for (let sent = 0; sent < 8; sent += 1) await upgradeThenReset(world.port, requestLine);
    await stillUp(world);
  });

  it('stays up when a peer refused in words, the instance full, sends a frame no client may and resets', async () => {
    // One socket and no more: Ann's. The next is accepted only to be told why not.
    const world = await instanceWithARide({ OYL_INSTANCE_MAX_ROOM_SOCKETS: '1' });
    // A text frame that is not masked, which a server must refuse (RFC 6455 §5.1).
    const unmasked = Buffer.from([0x81, 0x01, 0x41]);
    for (let sent = 0; sent < 4; sent += 1) {
      await upgradeThenReset(world.port, 'GET /v1/rooms/ride-1/socket HTTP/1.1', unmasked);
      await upgradeThenReset(world.port, 'GET /v1/rooms/ride-1/socket HTTP/1.1');
    }
    await stillUp(world);
  });

  // #3841: `pgrep` and `SIGSTOP` are POSIX; Windows has neither.
  it.skipIf(process.platform === 'win32')(
    'stays up when a worker dies holding sockets whose peers have reset, and tells the riders it held',
    async () => {
      const world = await instanceWithARide();
      // Sockets handed to the worker and answered by it, which the router keeps a copy of.
      const held = await Promise.all(
        Array.from(
          { length: 4 },
          () =>
            new Promise<Socket>((resolve) => {
              const socket = connect(world.port, '127.0.0.1');
              socket.on('error', () => undefined);
              socket.once('data', () => resolve(socket));
              socket.write(`GET /v1/rooms/ride-1/socket HTTP/1.1\r\n${UPGRADE_HEADERS}`);
            }),
        ),
      );
      // The room worker by its module (#3841), not whichever child there is.
      const found = spawnSync('pgrep', ['-P', String(world.child.pid), '-f', 'worker-main'], {
        encoding: 'utf8',
      });
      const workers = found.stdout.split('\n').filter((line) => line !== '');
      expect(workers).toHaveLength(1);
      const worker = Number(workers[0]);
      // The worker is stopped, so it never says the sockets closed; then they
      // are reset, and it is killed: the router writes each copy a close frame.
      process.kill(worker, 'SIGSTOP');
      await Promise.all(
        held.map(
          (socket) =>
            new Promise<void>((done) => {
              socket.once('close', () => done());
              socket.resetAndDestroy();
            }),
        ),
      );
      process.kill(worker, 'SIGKILL');
      expect(await world.annSocket.closed).toEqual(ROOM_LOST);
      // A moment for an error the writes raised to be thrown, were nobody listening.
      await new Promise((done) => setTimeout(done, 250));
      expect(world.child.exitCode, world.printed()).toBeNull();
      expect(world.child.signalCode).toBeNull();
      expect((await fetch(`${world.url}/health`)).status).toBe(200);
    },
  );

  it('closes the socket, and stays up, if the router’s upgrade throws', async () => {
    const path = join(await freshDirectory(), 'instance.sqlite');
    await migrateForDeploy(path);
    const { instance, lines } = await start(path);
    // Every line the start itself logs, logged.
    await Promise.all([instance.opened, instance.hostedKeyReported, instance.keysMaintained]);
    const printedBefore = lines.length;
    vi.spyOn(instance.router, 'upgrade').mockImplementation(() => {
      throw new Error('oyl-probe');
    });
    try {
      const { port } = instance.listening.server.address() as AddressInfo;
      expect(await rawUpgrade(port, '/v1/rooms/ride-1/socket')).toEqual({
        answer: '',
        closed: true,
      });
      expect((await fetch(`${instance.url}/health`)).status).toBe(200);
      // All it logged since is the `/health` asked just above: nothing of the
      // request that got no further, nor of what was thrown.
      const records = lines
        .slice(printedBefore)
        .map((line) => JSON.parse(line) as { event?: unknown; route?: unknown });
      expect(records.map(({ event, route }) => [event, route])).toEqual([['request', '/health']]);
    } finally {
      vi.restoreAllMocks();
    }
  });
});

describe('the metrics token — #895 review N3', () => {
  it('matches only the whole token, as a bearer', async () => {
    const { bearerMatches } = await import('./instance.ts');
    const token = 'x'.repeat(40);
    expect(bearerMatches(`Bearer ${token}`, token)).toBe(true);
    for (const header of [null, token, `Bearer ${token}y`, `Bearer ${'x'.repeat(39)}`, 'Bearer ']) {
      expect(bearerMatches(header, token), String(header)).toBe(false);
    }
    expect(bearerMatches(`Bearer ${token}`, undefined)).toBe(false);
  });
});

describe('the history index on the running instance — #835', () => {
  let model: Server | undefined;
  afterEach(async () => {
    await new Promise<void>((done) => (model === undefined ? done() : model.close(() => done())));
    model = undefined;
  });

  /** A model server on loopback that answers every input with one vector, counting requests. */
  async function modelServer(): Promise<{ port: number; requests: string[] }> {
    const requests: string[] = [];
    model = createServer((request, response) => {
      let text = '';
      request.on('data', (chunk: Buffer) => (text += chunk.toString('utf8')));
      request.on('end', () => {
        requests.push(text);
        const { input } = JSON.parse(text) as { input: string[] };
        response.setHeader('content-type', 'application/json');
        response.end(JSON.stringify({ embeddings: input.map(() => [1, 0, 0]) }));
      });
    });
    await new Promise<void>((done) => model?.listen(0, '127.0.0.1', done));
    return { port: (model.address() as AddressInfo).port, requests };
  }

  async function searchAs(url: string, token: string): Promise<Response> {
    return fetch(`${url}/v1/history/search`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ query: 'hills', limit: 6, characters: 5_400 }),
    });
  }

  it('serves a search through the embedding model on this machine, reached by a service name it resolves and checks', async () => {
    const { port, requests } = await modelServer();
    const path = join(await freshDirectory(), 'instance.sqlite');
    await migrateForDeploy(path);
    const resolved: string[] = [];
    const { instance, lines } = await start(
      path,
      {},
      {
        config: {
          history: readHistorySettings({ embeddingUrl: `http://ollama:${String(port)}` }),
        },
        resolve: (hostname) => {
          resolved.push(hostname);
          return Promise.resolve(['127.0.0.1']);
        },
      },
    );
    await instance.opened;
    expect(
      lines.some(
        (line) => line.includes('"event":"history-index"') && line.includes('"state":"on"'),
      ),
    ).toBe(true);
    const anna = await signIn(instance.url, 'Anna');
    const answer = await searchAs(instance.url, anna.sessionToken);
    expect(answer.status).toBe(200);
    expect(await answer.json()).toEqual({ passages: [] });
    expect(resolved).toContain('ollama');
    expect(requests.map((body) => JSON.parse(body) as unknown)).toContainEqual({
      model: 'nomic-embed-text',
      input: ['search_query: hills'],
      truncate: false,
    });
  });

  it('starts with the index off, and says why, when the address is refused — and sends nothing', async () => {
    const { requests } = await modelServer();
    const path = join(await freshDirectory(), 'instance.sqlite');
    await migrateForDeploy(path);
    const { instance, lines } = await start(
      path,
      {},
      {
        config: { history: readHistorySettings({ embeddingUrl: 'http://embeddings.example.org' }) },
      },
    );
    await instance.opened;
    const said = lines.find((line) => line.includes('"event":"history-index"'));
    expect(said).toContain('"state":"off"');
    expect(said).toContain('"code":"not-local"');
    const anna = await signIn(instance.url, 'Anna');
    expect((await searchAs(instance.url, anna.sessionToken)).status).toBe(503);
    expect(requests).toStrictEqual([]);
  });

  it('refuses the search, and sends nothing, when the service name resolves to a public address', async () => {
    const { port, requests } = await modelServer();
    const path = join(await freshDirectory(), 'instance.sqlite');
    await migrateForDeploy(path);
    const { instance } = await start(
      path,
      {},
      {
        config: {
          history: readHistorySettings({ embeddingUrl: `http://ollama:${String(port)}` }),
        },
        resolve: () => Promise.resolve(['93.184.216.34']),
      },
    );
    await instance.opened;
    const anna = await signIn(instance.url, 'Anna');
    expect((await searchAs(instance.url, anna.sessionToken)).status).toBe(503);
    expect(requests).toStrictEqual([]);
  });

  it('picks up a model started after the instance, on its own retry, with no sync and no restart — #918 item 2', async () => {
    let down = true;
    const documents: string[] = [];
    model = createServer((request, response) => {
      if (down) {
        request.socket.destroy();
        return;
      }
      let text = '';
      request.on('data', (chunk: Buffer) => (text += chunk.toString('utf8')));
      request.on('end', () => {
        const { input } = JSON.parse(text) as { input: string[] };
        documents.push(...input);
        response.setHeader('content-type', 'application/json');
        response.end(JSON.stringify({ embeddings: input.map(() => [1, 0, 0]) }));
      });
    });
    await new Promise<void>((done) => model?.listen(0, '127.0.0.1', done));
    const port = (model.address() as AddressInfo).port;
    const path = join(await freshDirectory(), 'instance.sqlite');
    await migrateForDeploy(path);
    // Pinned, as #892's case pins it: the next minute boundary is 40 s away
    // and the next five-minute one 100 s, so the two timers are told apart.
    const clock = { ms: 1_790_000_000_000 };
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
    const { instance, lines } = await start(
      path,
      {},
      {
        config: { history: readHistorySettings({ embeddingUrl: `http://ollama:${String(port)}` }) },
        resolve: () => Promise.resolve(['127.0.0.1']),
        timing: { now: () => clock.ms, sweepTimers: timers },
      },
    );
    await instance.opened;
    const anna = await signIn(instance.url, 'Anna', Math.floor(clock.ms / 1000));
    // Sync is not wired into the running instance yet (#898), so the item is
    // written as sync writes it, through a second connection to the file.
    const body = new TextEncoder().encode(JSON.stringify({ text: 'Hill repeats.' }));
    const writer = openServingStore(path);
    try {
      await writer.putSyncItem({
        athleteId: anna.athleteId,
        kind: 'note',
        key: 'n1',
        body,
        digest: 'a'.repeat(64),
        now: Math.floor(clock.ms / 1000),
      });
    } finally {
      await writer.close();
    }
    /**
     * The next five-minute boundary anything is armed for. #784's rooms sweep
     * is armed on the same timers every ten minutes, so a boundary may hold
     * it beside the retry.
     */
    const nextBoundary = (): number | undefined => {
      const due = pending.filter((entry) => entry.at % RETRY_PERIOD_MS === 0);
      return due.length === 0 ? undefined : Math.min(...due.map((entry) => entry.at));
    };
    /** Run every timer due at that boundary, the retry among them, as the clock reaching it would. */
    const fireRetry = (): void => {
      const at = nextBoundary();
      if (at === undefined) throw new Error('no retry is armed');
      clock.ms = at;
      for (const entry of pending.filter((each) => each.at === at)) {
        pending.splice(pending.indexOf(entry), 1);
        entry.run();
      }
    };
    // The first retry is due on the next five-minute boundary, 100 s away,
    // and finds the model down: it stops, and embeds nothing.
    expect(nextBoundary()).toBe(clock.ms + 100_000);
    fireRetry();
    await until(
      () =>
        lines.some(
          (line) => line.includes('"event":"history-indexed"') && line.includes('"unreachable"'),
        ),
      'the catch-up to stop',
    );
    expect(documents).toStrictEqual([]);
    // The model starts. Nothing is synced again and nothing restarts.
    down = false;
    fireRetry();
    await until(() => documents.length > 0, 'the note, embedded');
    expect(documents.some((text) => text.endsWith('Hill repeats.'))).toBe(true);
    // It is armed again for the next boundary, and stopped with the instance.
    expect(pending.some((entry) => entry.at === clock.ms + RETRY_PERIOD_MS)).toBe(true);
    await instance.stop();
    running = undefined;
    expect(pending).toStrictEqual([]);
  });
});

describe('the analysis model on the running instance — #1096', () => {
  it('builds the model connection when one is configured at a local address, and a turn reaches it', async () => {
    const model = await startFakeModelServer([{ kind: 'text', text: 'A steady ride.' }]);
    try {
      const path = join(await freshDirectory(), 'instance.sqlite');
      await migrateForDeploy(path);
      const port = model.baseUrl.port;
      const { instance, lines } = await start(
        path,
        {},
        {
          config: {
            analysis: readAnalysisModelSettings({
              analysisModelUrl: `http://ollama:${port}/v1`,
              analysisModel: 'scripted',
            }),
          },
          resolve: () => Promise.resolve(['127.0.0.1']),
        },
      );
      await instance.opened;
      const said = lines.find((line) => line.includes('"event":"analysis-model"'));
      expect(said).toContain('"state":"on"');
      // No model name is logged.
      expect(said).not.toContain('scripted');
      const connection = instance.analysisModel();
      expect(connection).toBeDefined();
      const turn = await connection?.turn({
        system: 's',
        messages: [{ role: 'user', text: 'u' }],
        tools: [],
        maxOutputTokens: 16,
        timeoutMilliseconds: 10_000,
        signal: new AbortController().signal,
      });
      expect(turn).toMatchObject({ ok: true, text: 'A steady ride.' });
      expect(model.paths).toStrictEqual(['/v1/chat/completions']);
    } finally {
      await model.close();
    }
  });

  it('has no model connection, and says why, when the address is refused', async () => {
    const path = join(await freshDirectory(), 'instance.sqlite');
    await migrateForDeploy(path);
    const { instance, lines } = await start(
      path,
      {},
      {
        config: {
          analysis: readAnalysisModelSettings({
            analysisModelUrl: 'https://models.example.com/v1',
            analysisModel: 'scripted',
          }),
        },
      },
    );
    await instance.opened;
    const said = lines.find((line) => line.includes('"event":"analysis-model"'));
    expect(said).toContain('"state":"off"');
    expect(said).toContain('"code":"not-local"');
    expect(instance.analysisModel()).toBeUndefined();
  });
});

describe('analysis jobs on the running instance — #1095', () => {
  async function postJob(url: string, token: string): Promise<Response> {
    return fetch(`${url}/v1/analysis/jobs`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(jobBody()),
    });
  }

  it('starts normally with no model, and answers every start analysis_off', async () => {
    const path = join(await freshDirectory(), 'instance.sqlite');
    await migrateForDeploy(path);
    const { instance } = await start(path);
    await instance.opened;
    await instance.jobsRecovered;
    expect((await fetch(`${instance.url}/ready`)).status).toBe(200);
    const { sessionToken } = await signIn(instance.url, 'Ann Rider');
    const answer = await postJob(instance.url, sessionToken);
    expect(answer.status).toBe(503);
    expect(((await answer.json()) as { error: { code: string } }).error.code).toBe('analysis_off');
  });

  it('fails a job a stopped instance left running as interrupted at the next start, and never runs it', async () => {
    const path = join(await freshDirectory(), 'instance.sqlite');
    await migrateForDeploy(path);
    const left = openServingStore(path);
    await left.registerAthlete(registrationFixture('athlete-a'));
    await left.createAnalysisJob({
      id: 'left-running',
      athleteId: 'athlete-a',
      source: 'instance-local',
      templateVersion: '1',
      inputJson: JSON.stringify(RIDE_INPUT),
      createdAt: 1,
    });
    await left.claimAnalysisJob();
    await left.close();
    const model = await startFakeModelServer([{ kind: 'text', text: 'A steady ride.' }]);
    try {
      const { instance } = await start(
        path,
        {},
        {
          config: {
            analysis: readAnalysisModelSettings({
              analysisModelUrl: `http://ollama:${model.baseUrl.port}/v1`,
              analysisModel: 'scripted',
            }),
          },
          resolve: () => Promise.resolve(['127.0.0.1']),
        },
      );
      await instance.jobsRecovered;
      await instance.analysisJobs()?.idle();
      const read = openServingStore(path);
      try {
        const job = await read.getAnalysisJob('athlete-a', 'left-running');
        expect([job?.status, job?.failure]).toEqual(['failed', 'interrupted']);
      } finally {
        await read.close();
      }
      expect(model.paths).toEqual([]);
    } finally {
      await model.close();
    }
  });

  it('runs a job through the agent on the configured model, to a screened result on the stream', async () => {
    const model = await startFakeModelServer([{ kind: 'text', text: 'A steady ride.' }]);
    try {
      const path = join(await freshDirectory(), 'instance.sqlite');
      await migrateForDeploy(path);
      await letOtherRidersUseTheLocalModel(path);
      const { instance, lines } = await start(
        path,
        {},
        {
          config: {
            analysis: readAnalysisModelSettings({
              analysisModelUrl: `http://ollama:${model.baseUrl.port}/v1`,
              analysisModel: 'scripted',
            }),
          },
          resolve: () => Promise.resolve(['127.0.0.1']),
        },
      );
      await instance.jobsRecovered;
      const { sessionToken } = await signIn(instance.url, 'Ann Rider');
      const answer = await postJob(instance.url, sessionToken);
      expect(answer.status).toBe(202);
      const { jobId } = (await answer.json()) as { jobId: string };
      const stream = await fetch(`${instance.url}/v1/analysis/jobs/${jobId}/events`, {
        headers: { authorization: `Bearer ${sessionToken}` },
      });
      const events = parseStream(await stream.text()).events;
      expect(events.at(-1)).toEqual({
        id: events.length,
        kind: 'result',
        data: { status: 'succeeded', writeUp: 'A steady ride.', templateVersion: '2' },
      });
      expect(model.paths).toStrictEqual(['/v1/chat/completions']);
      expect(
        lines.some((line) => line.includes('"event":"analysis-job","state":"succeeded"')),
      ).toBe(true);
    } finally {
      await model.close();
    }
  });
});

describe('the agent’s history tool on the running instance — #1229', () => {
  let embeddings: Server | undefined;
  afterEach(async () => {
    await new Promise<void>((done) =>
      embeddings === undefined ? done() : embeddings.close(() => done()),
    );
    embeddings = undefined;
  });

  it('searches the history index this instance keeps, through its embedding model', async () => {
    // Until #1229 the engine was handed no index, and `history_search`
    // answered "unavailable" on every job without asking the model a thing.
    const asked: string[] = [];
    embeddings = createServer((request, response) => {
      let text = '';
      request.on('data', (chunk: Buffer) => (text += chunk.toString('utf8')));
      request.on('end', () => {
        const { input } = JSON.parse(text) as { input: string[] };
        asked.push(...input);
        response.setHeader('content-type', 'application/json');
        response.end(JSON.stringify({ embeddings: input.map(() => [1, 0, 0]) }));
      });
    });
    await new Promise<void>((done) => embeddings?.listen(0, '127.0.0.1', done));
    const embeddingPort = (embeddings.address() as AddressInfo).port;
    const model = await startFakeModelServer([
      {
        kind: 'tool-calls',
        calls: [{ name: 'history_search', arguments: JSON.stringify({ query: 'hill repeats' }) }],
      },
      { kind: 'text', text: 'A steady ride.' },
    ]);
    try {
      const path = join(await freshDirectory(), 'instance.sqlite');
      await migrateForDeploy(path);
      await letOtherRidersUseTheLocalModel(path);
      const { instance } = await start(
        path,
        {},
        {
          config: {
            analysis: readAnalysisModelSettings({
              analysisModelUrl: `http://ollama:${model.baseUrl.port}/v1`,
              analysisModel: 'scripted',
            }),
            history: readHistorySettings({
              embeddingUrl: `http://ollama:${String(embeddingPort)}`,
            }),
          },
          resolve: () => Promise.resolve(['127.0.0.1']),
        },
      );
      await instance.opened;
      await instance.jobsRecovered;
      const { sessionToken } = await signIn(instance.url, 'Ann Rider');
      const answer = await fetch(`${instance.url}/v1/analysis/jobs`, {
        method: 'POST',
        headers: { authorization: `Bearer ${sessionToken}`, 'content-type': 'application/json' },
        body: JSON.stringify(jobBody()),
      });
      expect(answer.status).toBe(202);
      await instance.analysisJobs()?.idle();
      expect(asked).toContain('search_query: hill repeats');
      expect(model.paths).toStrictEqual(['/v1/chat/completions', '/v1/chat/completions']);
    } finally {
      await model.close();
    }
  });
});

describe('a rider’s race on the running instance — #784, #785', () => {
  it('is made and joined by code over HTTP, started by its creator alone, and lets its route go when it is over', async () => {
    const path = join(await freshDirectory(), 'instance.sqlite');
    await migrateForDeploy(path);
    // A one-second countdown rather than the room core's ten (#1076): the
    // same countdown, its message and its start, without ten seconds of
    // waiting. The message's length below is what shows it took effect.
    const { instance, lines } = await start(path, {}, { timing: { defaultCountdownMs: 1_000 } });
    const url = instance.url;
    const call = async (method: string, route: string, token: string, body?: unknown) => {
      const response = await fetch(`${url}${route}`, {
        method,
        headers: {
          authorization: `Bearer ${token}`,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      const text = await response.text();
      return { status: response.status, body: (text === '' ? null : JSON.parse(text)) as unknown };
    };
    const ann = await signIn(url, 'Ann');
    const bob = await signIn(url, 'Bob');
    const cat = await signIn(url, 'Cat');
    // A 2 m course (#2552): a room sends a frame a second, and on 40 m the
    // finish came seven seconds after the start was asked for, of a case that
    // took 7.5 s on CI under coverage. At 900 and 700 W both riders are past
    // 2 m on the race's first frame, so both still finish and both results
    // are still the race's.
    const made = await call('POST', '/v1/rooms', ann.sessionToken, roomBody({ lengthMetres: 2 }));
    expect(made.status).toBe(200);
    const room = made.body as { roomId: string; code: string; routeSha256: string };
    const routeFile = join(
      serverConfig(path).blobsPath,
      'rooms',
      'objects',
      room.routeSha256.slice(0, 2),
      room.routeSha256,
    );
    expect(existsSync(routeFile)).toBe(true);
    for (const rider of [bob, cat]) {
      expect(
        (await call('POST', '/v1/rooms/join', rider.sessionToken, { code: room.code })).status,
      ).toBe(200);
    }

    const annSocket = await joinRoom(
      wsUrl(url),
      room.roomId,
      await ticket(url, ann.sessionToken, room.roomId),
    );
    const bobSocket = await joinRoom(
      wsUrl(url),
      room.roomId,
      await ticket(url, bob.sessionToken, room.roomId),
    );
    clients.push(annSocket, bobSocket);
    await until(() => annSocket.messages.length > 0 && bobSocket.messages.length > 0, 'welcomes');

    // The owner's ruling of 2026-09-30: only the room's creator, on the line,
    // starts the race. Cat joined by the code but is not on the line; Bob is
    // on it and did not make the room — both refused, and the race waits.
    expect((await call('POST', `/v1/rooms/${room.roomId}/start`, cat.sessionToken)).status).toBe(
      404,
    );
    expect((await call('POST', `/v1/rooms/${room.roomId}/start`, bob.sessionToken)).status).toBe(
      404,
    );
    expect([annSocket, bobSocket].some((s) => s.messages.some((m) => m.type === 'countdown'))).toBe(
      false,
    );
    // #4354: each rider's power, said on the line BEFORE the start is asked
    // for. A tick rides each rider at the latest report admitted since the
    // tick before (`room.ts`, Rule 1), and nothing before the race's first
    // tick spends one, so these are what that tick rides at. They used to come
    // from a 250 ms interval started once the countdown was seen: on a loaded
    // runner a rider's first report reached the room after its first tick, a
    // second after the start, so that rider coasted it at 0 W, the finish came
    // a whole tick later, and the wait for it below ran out.
    annSocket.report(1, 900);
    bobSocket.report(1, 700);
    expect((await call('POST', `/v1/rooms/${room.roomId}/start`, ann.sessionToken)).status).toBe(
      200,
    );
    // Everybody on the line is told how long the countdown is.
    await until(
      () => [annSocket, bobSocket].every((s) => s.messages.some((m) => m.type === 'countdown')),
      'the countdown said to both',
      RACE_PHASE_WAIT_MS,
    );
    for (const socket of [annSocket, bobSocket]) {
      const told = socket.messages.find((m) => m.type === 'countdown');
      expect(told?.type === 'countdown' ? told.startsInMs : undefined).toBeLessThanOrEqual(1_000);
    }
    // Due on the race's first tick, the countdown's second after the start.
    await until(
      () => annSocket.messages.some((m) => m.type === 'finish'),
      'the race finished',
      RACE_PHASE_WAIT_MS,
    );
    // Both finished on that one tick, on the reports said before the start.
    expect(annSocket.messages.filter((m) => m.type === 'frame')).toHaveLength(1);
    // Both riders' results are the race's result, for its riders only.
    for (let i = 0; ; i += 1) {
      const got = await call('GET', `/v1/rooms/${room.roomId}/results`, ann.sessionToken);
      if (got.status === 200 && (got.body as { rows: unknown[] }).rows.length === 2) break;
      if (i > 40) throw new Error('the results were never written');
      await new Promise((done) => setTimeout(done, 50));
    }
    expect((await call('GET', `/v1/rooms/${room.roomId}/results`, cat.sessionToken)).status).toBe(
      404,
    );

    // The riders leave; the room is over, and lets its route go.
    annSocket.socket.close();
    bobSocket.socket.close();
    await until(() => !existsSync(routeFile), 'the route deleted', RACE_PHASE_WAIT_MS);
    expect((await call('GET', `/v1/rooms/${room.roomId}/route`, ann.sessionToken)).status).toBe(
      404,
    );
    // Never a lobby again: a socket for it is told the room is closed.
    const late = await joinRoom(wsUrl(url), room.roomId, undefined);
    clients.push(late);
    expect((await late.closed).code).toBe(4005);
    // And no line the instance wrote carries the code.
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) expect(line).not.toContain(room.code.replace(/-/g, ''));
  });

  it('never opens a group ride that is over as a lobby again', async () => {
    const path = join(await freshDirectory(), 'instance.sqlite');
    await migrateForDeploy(path);
    // One room worker, not the two `serverConfig` gives (#2553): one room
    // needs one, and each worker is a forked Node process, so a second one
    // is a fork this case waits for and does not use.
    const { instance } = await start(path, { roomWorkers: 1 });
    const ann = await signIn(instance.url, 'Ann');
    const made = await fetch(`${instance.url}/v1/rooms`, {
      method: 'POST',
      headers: { authorization: `Bearer ${ann.sessionToken}`, 'content-type': 'application/json' },
      body: JSON.stringify(roomBody({ kind: 'group' })),
    });
    const { roomId } = (await made.json()) as { roomId: string };
    // Open: a socket is taken, and welcomed.
    const first = await joinRoom(
      wsUrl(instance.url),
      roomId,
      await ticket(instance.url, ann.sessionToken, roomId),
    );
    clients.push(first);
    await until(() => first.messages[0]?.type === 'welcome', 'a welcome');
    first.socket.close();
    await first.closed;
    // Over — as its room worker would record it past the empty grace.
    const store = openServingStore(path);
    try {
      expect(await store.closePrivateRoom(roomId, 1)).toBe(true);
    } finally {
      await store.close();
    }
    const late = await joinRoom(wsUrl(instance.url), roomId, undefined);
    clients.push(late);
    expect(await late.closed).toMatchObject({ code: 4005 });
  });

  it('ends, as it opens, a race a restart interrupted, and lets its route go — a lobby nobody started it keeps', async () => {
    const path = join(await freshDirectory(), 'instance.sqlite');
    await migrateForDeploy(path);
    const first = await start(path);
    const ann = await signIn(first.instance.url, 'Ann');
    const make = async (body: Record<string, unknown>) =>
      (await (
        await fetch(`${first.instance.url}/v1/rooms`, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${ann.sessionToken}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify(body),
        })
      ).json()) as { roomId: string; routeSha256: string };
    const interrupted = await make(roomBody());
    const waiting = await make(roomBody({ lengthMetres: 300, gpx: `${ROOM_GPX} ` }));
    const fileOf = (sha256: string) =>
      join(serverConfig(path).blobsPath, 'rooms', 'objects', sha256.slice(0, 2), sha256);
    // The race had left its lobby when the instance stopped.
    const store = openServingStore(path);
    try {
      await store.markRaceStarted(interrupted.roomId, 1);
    } finally {
      await store.close();
    }
    await first.instance.stop();
    running = undefined;
    expect(existsSync(fileOf(interrupted.routeSha256))).toBe(true);

    const second = await start(path);
    await second.instance.opened;
    await until(() => !existsSync(fileOf(interrupted.routeSha256)), 'the route deleted', WAIT_MS);
    const fresh = openServingStore(path);
    try {
      // #948 N-b: the route goes first, and the close that commits follows it.
      await vi.waitFor(
        async () =>
          expect((await fresh.getPrivateRoom(interrupted.roomId))?.closedAt).not.toBeNull(),
        { timeout: WAIT_MS },
      );
      expect((await fresh.getPrivateRoom(waiting.roomId))?.closedAt).toBeNull();
    } finally {
      await fresh.close();
    }
    expect(existsSync(fileOf(waiting.routeSha256))).toBe(true);
  });
});

/** A secret, so the running instance makes its keys and seals its sealed-only routes (#1189). */
const KEYED = { secretKey: new Uint8Array(32).fill(7) };

/** The synced history's rows, read on a connection the instance never used (#1195). */
function syncRows(path: string): string {
  const database = openDatabase(path);
  try {
    return JSON.stringify(
      ['athlete', 'device_key', 'activity_record', 'sync_item', 'history_source'].map((table) => [
        table,
        database.prepare(`SELECT * FROM "${table}"`).all(),
      ]),
      (_, value: unknown) =>
        value instanceof Uint8Array ? Buffer.from(value).toString('hex') : value,
    );
  } finally {
    database.close();
  }
}

/** Every route of the synced history on the committed sealed-only list (ADR 0047 D-7). */
const SYNC_FAMILY = PHASE_ONE_SEALED_ROUTES.filter(
  (route) =>
    SEALED_FAMILIES.find((family) => family.row === 'The synced history')?.covers({
      ...route,
      reaches: 'own',
    }) === true,
);

describe('sync on the running instance — #1195', () => {
  it('serves sync sealed, and refuses every sync route in plaintext with a good token, writing nothing', async () => {
    const path = join(await freshDirectory(), 'instance.sqlite');
    await migrateForDeploy(path);
    const { instance } = await start(path, KEYED, { config: { bodyLimitBytes: 256 * 1024 } });
    await instance.opened;
    await instance.keysMaintained;
    const device = await testDevice();
    const challenge = (await (
      await fetch(`${instance.url}/v1/auth/challenge`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ publicKey: device.publicKey }),
      })
    ).json()) as { nonce: string };
    // A new key registers only sealed on an instance holding keys (#1192).
    const registered = await sealedAt(instance.url, TEST_ORIGIN, {
      method: 'POST',
      path: '/v1/auth/session',
      body: await device.statement(challenge.nonce),
      signer: device.signingKey,
    });
    expect(registered.status, registered.text).toBe(200);
    const token = (JSON.parse(registered.text) as { sessionToken: string }).sessionToken;
    const sealed = (method: string, route: string, body?: unknown) =>
      sealedAt(instance.url, TEST_ORIGIN, {
        method,
        path: route,
        token,
        signer: device.signingKey,
        ...(body === undefined ? {} : { body }),
      });

    // Served, sealed: a ride and a note go in, and the manifest reads them back.
    const ride = await sealed(
      'POST',
      '/v1/sync/records',
      await uploadBody(device, corpusFile('nominal-ride.gpx')),
    );
    expect(ride.status, ride.text).toBe(200);
    const content = (JSON.parse(ride.text) as { contentSha256: string }).contentSha256;
    expect((await sealed('POST', '/v1/sync/items/note/n1', { body: 'a note' })).status).toBe(200);
    const manifest = await sealed('GET', '/v1/sync/manifest');
    expect(manifest.status, manifest.text).toBe(200);
    expect(
      (JSON.parse(manifest.text) as { items: { kind: string }[] }).items.map((item) => item.kind),
    ).toEqual(expect.arrayContaining(['activity', 'note']));

    expect(SYNC_FAMILY.length).toBeGreaterThanOrEqual(13);
    const before = syncRows(path);
    const another = await uploadBody(device, corpusFile('paused-laps.fit'), 'ride-2');
    for (const route of SYNC_FAMILY) {
      const name = `${route.method} ${route.path}`;
      const target = route.path
        .replace('{content}', content)
        .replace('{kind}', 'note')
        .replace('{key}', 'n1')
        .replace('{route}', 'a'.repeat(64));
      const bodies: Record<string, unknown> = {
        'POST /v1/sync/records': another,
        'POST /v1/sync/records/{content}/race-route': { routeSha256: 'a'.repeat(64) },
        'POST /v1/sync/items/{kind}/{key}': { body: 'an edge’s note' },
        'POST /v1/sync/records/{content}/race-consent': { mayBeRaced: true },
        'DELETE /v1/account': { recoveryCode: 'not-needed-to-be-refused' },
      };
      const body = bodies[name];
      const answer = await fetch(`${instance.url}${target}`, {
        method: route.method,
        headers: {
          authorization: `Bearer ${token}`,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      const text = await answer.text();
      expect(answer.status, `${name}: ${text}`).toBe(403);
      expect((JSON.parse(text) as { error: { code: string } }).error.code, name).toBe(
        'sealed_required',
      );
      expect(syncRows(path) === before, name).toBe(true);
    }
  });

  it('holds each rider to the operator’s storage and rooms a day, refusing with their own codes and keeping what was synced (#4318)', async () => {
    const path = join(await freshDirectory(), 'instance.sqlite');
    await migrateForDeploy(path);
    const { instance } = await start(path, KEYED, {
      config: { bodyLimitBytes: 256 * 1024, riderLimits: { storageBytes: 64, roomsPerDay: 1 } },
    });
    await instance.opened;
    await instance.keysMaintained;
    const device = await testDevice();
    const challenge = (await (
      await fetch(`${instance.url}/v1/auth/challenge`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ publicKey: device.publicKey }),
      })
    ).json()) as { nonce: string };
    const registered = await sealedAt(instance.url, TEST_ORIGIN, {
      method: 'POST',
      path: '/v1/auth/session',
      body: await device.statement(challenge.nonce),
      signer: device.signingKey,
    });
    const token = (JSON.parse(registered.text) as { sessionToken: string }).sessionToken;
    const sealed = (method: string, route: string, body?: unknown) =>
      sealedAt(instance.url, TEST_ORIGIN, {
        method,
        path: route,
        token,
        signer: device.signingKey,
        ...(body === undefined ? {} : { body }),
      });
    const codeIn = (text: string): string =>
      (JSON.parse(text) as { error: { code: string } }).error.code;

    expect(
      (await sealed('POST', '/v1/sync/items/note/kept', { body: 'x'.repeat(64) })).status,
    ).toBe(200);
    const ride = await sealed(
      'POST',
      '/v1/sync/records',
      await uploadBody(device, corpusFile('paused-laps.fit')),
    );
    expect(ride.status, ride.text).toBe(409);
    expect(codeIn(ride.text)).toBe('storage_limit_reached');
    const manifest = await sealed('GET', '/v1/sync/manifest');
    expect(
      (JSON.parse(manifest.text) as { items: { kind: string; key: string }[] }).items.map(
        (item) => `${item.kind}:${item.key}`,
      ),
    ).toEqual(['note:kept']);

    expect((await sealed('POST', '/v1/rooms', roomBody())).status).toBe(200);
    const second = await sealed('POST', '/v1/rooms', roomBody({ kind: 'group' }));
    expect(second.status, second.text).toBe(409);
    expect(codeIn(second.text)).toBe('room_limit_reached');
  });

  it('serves no sync at all — not even in plaintext — on an instance with no keys', async () => {
    const path = join(await freshDirectory(), 'instance.sqlite');
    await migrateForDeploy(path);
    const { instance } = await start(path);
    await instance.opened;
    const { sessionToken } = await signIn(instance.url, 'Ann Rider');
    const before = syncRows(path);
    const answer = await fetch(`${instance.url}/v1/sync/items/note/n1`, {
      method: 'POST',
      headers: { authorization: `Bearer ${sessionToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ body: 'a note' }),
    });
    expect(answer.status).toBe(503);
    expect(((await answer.json()) as { error: { code: string } }).error.code).toBe('unavailable');
    expect(syncRows(path)).toBe(before);
  });
});

describe('a hosted analysis job on the running instance — #1223', () => {
  const HOSTED = new URL('https://models.example/v1');
  const SECRET_FILL = 7;
  const PLANTED_TEXT = `Remember ${PLANTED_DETAILS.map((detail) => detail.text).join(' and ')} next time.`;

  /** The guard as the device syncs it (`hosted.ts` §`MaskingItemBody`). */
  const GUARD_BODY = JSON.stringify({
    words: PLANTED_GUARD.words,
    zones: PLANTED_GUARD.zones.map((zone) => ({
      label: zone.label,
      latitude: zone.centre.latitude,
      longitude: zone.centre.longitude,
      radius: zone.radius,
    })),
  } satisfies MaskingItemBody);

  /** A fetch standing in for the internet: requests under the hosted base go to the fake server. */
  function internet(baseUrl: URL) {
    const bodies: string[] = [];
    const base = HOSTED.href.replace(/\/+$/, '');
    const fetch = ((input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      bodies.push(typeof init?.body === 'string' ? init.body : '');
      if (!url.startsWith(`${base}/`)) return Promise.reject(new Error('another host'));
      return globalThis.fetch(`${baseUrl.href}${url.slice(base.length)}`, init);
    }) as typeof globalThis.fetch;
    return { bodies, fetch };
  }

  /**
   * An instance holding the operator's hosted key, the operator's goal
   * carrying every planted detail and — unless `masking` is `null` — their
   * masking item; then one `instance-hosted` job run to its end through the
   * instance's own job engine. (Driven through `analysisJobs()` rather than
   * HTTP: an instance with `OYL_INSTANCE_SECRET_KEY` — which opening a hosted
   * key needs — serves the job routes sealed only, #1192, and sealing is not
   * what this tests.)
   */
  /** The operator: the athlete `operator model-key set` holds the instance's one key for. */
  const OPERATOR = 'athlete-a';
  /** Another rider on the same instance (#1199). */
  const RIDER = 'athlete-b';

  async function hostedJob(options: {
    readonly consent: boolean;
    readonly masking: string | null;
    /**
     * Whose key is held: the operator's one key, set by `operator model-key
     * set` (the default), or a key the job's own athlete stored (#1199).
     */
    readonly key?: 'operator' | 'own' | 'both';
    /** Whose job it is: the operator's unless said. */
    readonly athleteId?: string;
    /** The service the start names (#1796): the key's own origin unless said. */
    readonly endpoint?: string;
    /** The hosted allowance the instance meters with (#3513): none unless said. */
    readonly allowance?: Config['allowance'];
    /** Share mode (#3512): the operator's key offered to other riders. Off unless said. */
    readonly share?: boolean;
    /** The shared key's extra request fields (#4002): none unless said. */
    readonly request?: Config['sharedModelRequest'];
    /** Remove the rider's own key right after the job is queued, before it runs (#3513). */
    readonly dropOwnKeyAfterQueue?: boolean;
    /**
     * What the hosted model answers, in order (#4193); the test question's
     * `ready` comes after it. A tool call and a steady write-up unless said.
     */
    readonly script?: readonly ScriptedReply[];
    /**
     * The rider's own key gone in the same transaction as the job is queued,
     * so before it runs, and nothing else touched: their consent and list
     * stay as they were (#4032).
     */
    readonly ownKeyGoneOnQueue?: boolean;
    /** After the job, ask for a hosted side-camera look at the same service (#3512, #3513). */
    readonly look?: boolean;
    /**
     * Which words the consent was given under (#3991): the shared key's, as a
     * rider with no key of their own agrees in Share mode (the default there),
     * or a key of their own's, as everybody else agrees.
     */
    readonly consentTo?: 'shared' | 'own';
    /** Make the start's Share-mode sweep fail (#3991): no consent can be deleted. */
    readonly sweepFails?: boolean;
    /**
     * A key of the rider's own, stored in the same transaction as the job's
     * admission on the project's key reserves it, so before it runs (#4071).
     */
    readonly ownKeyOnAdmission?: boolean;
  }) {
    const model = await startFakeModelServer([
      ...(options.script ?? [
        { kind: 'tool-calls', calls: [{ name: 'goals', arguments: '{}' }] },
        { kind: 'text', text: 'A steady ride.' },
      ]),
      // #1251: the test question's answer, asked after the job.
      { kind: 'text', text: 'ready' },
    ]);
    const { bodies, fetch: hostedFetch } = internet(model.baseUrl);
    const athleteId = options.athleteId ?? OPERATOR;
    try {
      const path = join(await freshDirectory(), 'instance.sqlite');
      await migrateForDeploy(path);
      const write = openServingStore(path);
      try {
        await write.registerAthlete(registrationFixture(OPERATOR));
        if (athleteId !== OPERATOR) await write.registerAthlete(registrationFixture(athleteId));
        const items: [SyncItemWrite['kind'], string, string][] = [
          ['goal', 'goal-1', JSON.stringify({ text: `Goal: ${PLANTED_TEXT}` })],
        ];
        if (options.masking !== null) items.push(['masking', MASKING_ITEM_KEY, options.masking]);
        for (const [index, [kind, key, body]] of items.entries()) {
          await write.putSyncItem({
            athleteId,
            kind,
            key,
            body: new TextEncoder().encode(body),
            digest: String(index + 1).padStart(64, '0'),
            now: 1_790_000_000 + index,
          });
        }
        if (options.key === 'own' || options.key === 'both' || options.ownKeyOnAdmission === true) {
          const secret = await importSecretKey(new Uint8Array(32).fill(SECRET_FILL));
          await write.putAthleteHostedKey(athleteId, {
            url: HOSTED.href,
            model: 'hosted-model',
            ...(await sealHostedKey(secret, {
              athleteId,
              url: HOSTED.href,
              model: 'hosted-model',
              key: 'sk-own-0123456789abcdef',
            })),
            setAt: 1,
          });
        }
      } finally {
        await write.close();
      }
      if (options.key !== 'own') {
        await modelKeySet(
          { database: path, blobs: join(path, '..', 'blobs') },
          {
            url: HOSTED.href,
            model: 'hosted-model',
            input: 'sk-hosted-0123456789abcdef\n',
            secret: secretText(SECRET_FILL),
            ownerKey: deviceKeyFixture(OPERATOR).publicKey,
          },
        );
      }
      // Q10 (#1199): the job's athlete's own consent, recorded in the store,
      // naming the key's endpoint's origin — after the operator's key is set,
      // as a rider agrees to a key on offer: a consent recorded before it
      // was on offer is withdrawn when it is set (#3512).
      if (options.consent) {
        const keyless = options.key === undefined || options.key === 'operator';
        const shared =
          options.consentTo === 'shared' ||
          (options.consentTo === undefined &&
            options.share === true &&
            athleteId !== OPERATOR &&
            keyless);
        // As given (#4250): `consentTo: 'shared'` asks for a row the rows
        // around it would not decide, as a raced write leaves one.
        await writeHostedConsentRow(path, {
          athleteId,
          origin: HOSTED.origin,
          recordedAt: 1,
          ...(shared ? { shared: true } : {}),
        });
      }
      if (options.ownKeyOnAdmission === true) {
        // Kept aside, and put back by the reservation's own insert: a key the
        // rider stored between the job's admission and its run, with no race.
        const database = openDatabase(path);
        try {
          database.exec(
            `CREATE TABLE own_key_aside AS SELECT * FROM athlete_hosted_key;
             DELETE FROM athlete_hosted_key;
             CREATE TRIGGER own_key_on_admission AFTER INSERT ON hosted_ai_reservation
             BEGIN INSERT INTO athlete_hosted_key SELECT * FROM own_key_aside; END`,
          );
        } finally {
          database.close();
        }
      }
      if (options.ownKeyGoneOnQueue === true) {
        // Removed by the job's own insert: queued on the rider's own key,
        // unmetered, and finding it gone when it runs, with no race.
        const database = openDatabase(path);
        try {
          database.exec(
            `CREATE TRIGGER own_key_gone_on_queue AFTER INSERT ON analysis_job
             BEGIN DELETE FROM athlete_hosted_key; END`,
          );
        } finally {
          database.close();
        }
      }
      if (options.sweepFails === true) {
        const database = openDatabase(path);
        try {
          database.exec(
            `CREATE TRIGGER refuse_consent_delete BEFORE DELETE ON athlete_hosted_consent
             BEGIN SELECT RAISE(ABORT, 'refused'); END`,
          );
        } finally {
          database.close();
        }
      }
      const { instance } = await start(
        path,
        { secretKey: new Uint8Array(32).fill(SECRET_FILL) },
        {
          hosted: { hostedFetch },
          config: {
            ...(options.allowance === undefined ? {} : { allowance: options.allowance }),
            ...(options.share === true ? { shareModelKey: true as const } : {}),
            ...(options.request === undefined ? {} : { sharedModelRequest: options.request }),
          },
        },
      );
      /** What the store holds of this month's hosted spend and the athlete's counters (#3513). */
      const metered = async () => {
        const read = openServingStore(path);
        try {
          const month = new Date().toISOString().slice(0, 7);
          return {
            month: await read.hostedAiMonth(month),
            usage: await read.hostedAiUsage(athleteId, month),
          };
        } finally {
          await read.close();
        }
      };
      await instance.jobsRecovered;
      expect((await instance.hostedModelKey()).kind).toBe(options.key === 'own' ? 'none' : 'held');
      const jobs = instance.analysisJobs();
      if (jobs === undefined) throw new Error('no analysis jobs');
      const caller = { athleteId } as Caller;
      const started = await jobs.start(caller, {
        ...jobBody(),
        source: 'instance-hosted',
        endpoint: options.endpoint ?? HOSTED.origin,
      });
      if (!started.ok) {
        if (options.endpoint === undefined && options.allowance === undefined)
          throw new Error(`not started: ${JSON.stringify(started)}`);
        return {
          refused: started,
          metered: await metered(),
          events: [],
          bodies: [...bodies],
          requests: [...model.requests],
          tested: undefined,
          testRequests: [],
          looked: undefined,
          lookSent: [],
          record: undefined,
          exported: undefined,
        };
      }
      if (options.dropOwnKeyAfterQueue === true) await instance.hostedSettings()?.clearKey(caller);
      await jobs.idle();
      const stream = await jobs.events(caller, started.value.jobId, null);
      const events = parseStream((await stream?.text()) ?? '').events;
      const sent = { bodies: [...bodies], requests: [...model.requests] };
      // #1741: what the job recorded it sent, read as the route reads it.
      const record = await jobs.sent(caller, started.value.jobId);
      // #4193: and as the account export reads it, from the store.
      const exportStore = openServingStore(path);
      const exported = await createSync({
        store: exportStore,
        blobs: createMemoryBlobStore(),
      })
        .exportAccount(caller)
        .finally(() => exportStore.close());
      // #1251: then the test question, through the running instance's own
      // settings — which must pass the gate that job just did.
      const tested = await instance.hostedSettings()?.testQuestion(caller);
      const testRequests = model.requests.slice(sent.requests.length);
      // #3512, #3513: then a side-camera picture to the same service, through
      // the running instance's own look, which must never reach the shared key,
      // nor the project's key on a metered instance.
      const sentBefore = { bodies: bodies.length, requests: model.requests.length };
      const looked =
        options.look === true
          ? await instance.sidePose()?.look(
              caller,
              {
                picture: base64Of(testPicture()),
                source: 'instance-hosted',
                endpoint: HOSTED.origin,
              },
              new AbortController().signal,
            )
          : undefined;
      return {
        refused: undefined,
        metered: await metered(),
        events,
        record,
        exported: exported.ok ? exported.value.analysisSent : undefined,
        ...sent,
        tested,
        testRequests,
        looked,
        lookSent: [
          ...bodies.slice(sentBefore.bodies),
          ...model.requests.slice(sentBefore.requests),
        ],
      };
    } finally {
      await model.close();
    }
  }

  it('runs end to end with a guard and recorded consent, and every request it sends is masked', async () => {
    const { events, bodies, requests } = await hostedJob({ consent: true, masking: GUARD_BODY });
    expect(events.at(-1)?.data).toEqual({
      status: 'succeeded',
      writeUp: 'A steady ride.',
      templateVersion: '2',
    });
    // The tools' request and the write-up's: both through the hosted fetch, both masked.
    expect(requests).toHaveLength(2);
    expect(bodies).toHaveLength(2);
    for (const body of [...bodies, ...requests.map((request) => JSON.stringify(request))]) {
      expect(personalDetailFaults(body)).toStrictEqual([]);
    }
    // The goal did reach the model, masked rather than dropped.
    const last = JSON.stringify(requests.at(-1));
    for (const placeholder of Object.values(MASK_PLACEHOLDER)) expect(last).toContain(placeholder);
  });

  it('records each request as it was sent, after masking, the side camera’s figures left out (#1741)', async () => {
    const { record, requests } = await hostedJob({ consent: true, masking: GUARD_BODY });
    expect(record?.source).toBe('instance-hosted');
    // One record per request the service was sent, and none more.
    expect(record?.requests).toHaveLength(requests.length);
    expect(requests).toHaveLength(2);
    for (const [index, kept] of (record?.requests ?? []).entries()) {
      const wire = requests[index] as { messages: { role: string; content?: unknown }[] };
      // The record is what was sent: no planted detail, the same messages
      // (the wire adds the system prompt as one), the same system prompt.
      expect(personalDetailFaults(JSON.stringify(kept))).toStrictEqual([]);
      expect(kept.request.messages).toHaveLength(wire.messages.length - 1);
      expect(wire.messages[0]?.content).toBe(kept.request.system);
    }
    // The goal reached the record as it reached the service: masked.
    const last = JSON.stringify(record?.requests.at(-1));
    for (const placeholder of Object.values(MASK_PLACEHOLDER)) expect(last).toContain(placeholder);
    // The service was sent the side camera's figures; the record says only that they were.
    const first = JSON.stringify(record?.requests[0]);
    expect(JSON.stringify(requests[0])).toContain(`${SIDE_CAMERA_FIGURES_LEAD}{\\"differences\\"`);
    expect(first).toContain(`${SIDE_CAMERA_FIGURES_LEAD}${SIDE_CAMERA_FIGURES_NOT_KEPT}`);
    expect(first).not.toContain('differences');
  });

  it('keeps none of the model’s own words, read back as the route and the export read it (#4193)', async () => {
    // The model's free-text argument, a tool it invented, and a draft the
    // screen withholds and the job has rewritten: each the model's own words.
    const FREE_TEXT = 'what the physio said about my left knee';
    const INVENTED = 'dream_up_a_tool';
    const INVENTED_TEXT = 'words of the model inside an invented call';
    const DRAFT = 'The knee reached 12 degrees on the climb';
    const { events, requests, record, exported } = await hostedJob({
      consent: true,
      masking: GUARD_BODY,
      script: [
        {
          kind: 'tool-calls',
          calls: [
            { name: 'history_search', arguments: JSON.stringify({ query: FREE_TEXT }) },
            { name: INVENTED, arguments: JSON.stringify({ note: INVENTED_TEXT }) },
          ],
        },
        { kind: 'text', text: `A steady ride. ${DRAFT}.` },
        { kind: 'text', text: 'A steady ride.' },
      ],
    });
    expect(events.at(-1)?.data).toEqual({
      status: 'succeeded',
      writeUp: 'A steady ride.',
      templateVersion: '2',
    });
    // The service was sent the argument, the invented name and the draft to
    // be rewritten (an invented call's arguments go back as `{}`).
    expect(requests).toHaveLength(3);
    const wire = JSON.stringify(requests);
    for (const words of [FREE_TEXT, INVENTED, DRAFT]) expect(wire).toContain(words);

    // The route's answer, as `routes.ts` builds it from the same view.
    const answered = (record?.requests ?? []).map(({ at, request }) => ({
      at,
      system: request.system,
      messages: request.messages,
      tools: request.tools,
    }));
    expect(answered).toHaveLength(3);
    // The export holds the same requests.
    expect((exported ?? []).map(({ at, request }) => ({ at, ...request }))).toStrictEqual(answered);
    for (const kept of [JSON.stringify(answered), JSON.stringify(exported)]) {
      for (const words of [FREE_TEXT, INVENTED, INVENTED_TEXT, DRAFT]) {
        expect(kept).not.toContain(words);
      }
      expect(kept).not.toContain('"input"');
      expect(kept).not.toContain('"arguments"');
    }
    // What stands in for them, request by request: the model's turns as
    // markers, a call by an offered tool's name, the invented one as a marker.
    const modelTurns = answered.map((request) =>
      request.messages.filter((message) => message.role !== 'user'),
    );
    // The draft and the invented name as their markers, in the last request.
    expect(modelTurns.at(-1)).toContainEqual({
      role: 'assistant',
      text: MODEL_TEXT_NOT_KEPT,
      calls: [],
    });
    expect(JSON.stringify(modelTurns.at(-1))).toContain(JSON.stringify(TOOL_NAME_NOT_KEPT));
    // The same turns the web's ride page renders from (`RideWriteUpSection.test.tsx`).
    expect(modelTurns).toStrictEqual(
      JSON.parse(
        readFileSync(
          new URL('./analysis/testing/sent-record-model-turns.json', import.meta.url),
          'utf8',
        ),
      ),
    );
  });

  it('sends the test question through the same sources as the job, and only its two sentences (#1251)', async () => {
    const { tested, testRequests } = await hostedJob({
      consent: true,
      masking: GUARD_BODY,
      key: 'own',
      athleteId: RIDER,
    });
    expect(tested).toEqual({ result: 'answered', reasoned: false });
    expect(testRequests).toHaveLength(1);
    expect((testRequests[0] as { messages: unknown }).messages).toEqual([
      { role: 'system', content: HOSTED_TEST_SYSTEM },
      { role: 'user', content: HOSTED_TEST_QUESTION },
    ]);
    expect(JSON.stringify(testRequests[0])).not.toContain(PLANTED_TEXT);
  });

  it('refuses a start that names another service than the rider’s consent, and the hosted server is sent nothing (#1796)', async () => {
    const outcome = await hostedJob({
      consent: true,
      masking: GUARD_BODY,
      key: 'own',
      athleteId: RIDER,
      endpoint: 'https://another-service.example',
    });
    expect(outcome.refused).toEqual({
      ok: false,
      code: 'validation_failed',
      fields: [{ field: 'endpoint', problem: 'must be the service your recorded consent names' }],
    });
    expect(outcome.bodies).toStrictEqual([]);
    expect(outcome.requests).toStrictEqual([]);
  });

  /** The beta's figures (#3513): $20 less a $5.35 bill, at $1 and $4 a million tokens. */
  const ALLOWANCE = {
    ceiling: 20_000_000,
    hostingBill: 5_350_000,
    price: { input: 1_000_000, output: 4_000_000 },
    freeWriteUps: 3,
    writeUpsPerMonth: 30,
    replansPerMonth: 0,
    rideMinutesPerMonth: 0,
  };

  it('meters the operator’s job on the operator’s key: one free write-up, settled to what it spent (#3513)', async () => {
    const { events, requests, metered } = await hostedJob({
      consent: true,
      masking: GUARD_BODY,
      allowance: ALLOWANCE,
    });
    expect(events.at(-1)?.data).toMatchObject({ status: 'succeeded' });
    expect(requests).toHaveLength(2);
    expect(metered.usage).toMatchObject({ freeWriteUps: 1 });
    // Settled: nothing left reserved, and what it spent is less than its $0.16 worst case.
    expect(metered.month.reserved).toBe(0);
    expect(metered.month.spent).toBeGreaterThan(0);
    expect(metered.month.spent).toBeLessThan(160_000);
  });

  it('refuses the operator’s job once the free write-ups are used, before the key is read, and sends nothing (#3513)', async () => {
    const outcome = await hostedJob({
      consent: true,
      masking: GUARD_BODY,
      allowance: { ...ALLOWANCE, freeWriteUps: 0 },
    });
    expect(outcome.refused).toEqual({ ok: false, code: 'hosted_quota_used' });
    expect(outcome.bodies).toStrictEqual([]);
    expect(outcome.requests).toStrictEqual([]);
  });

  it('never meters the operator’s job on a key they stored themselves, though the operator’s key is held too (#3513)', async () => {
    const { events, metered } = await hostedJob({
      consent: true,
      masking: GUARD_BODY,
      key: 'both',
      allowance: { ...ALLOWANCE, freeWriteUps: 0 },
    });
    expect(events.at(-1)?.data).toMatchObject({ status: 'succeeded' });
    expect(metered.month).toEqual({ reserved: 0, spent: 0 });
  });

  /** The service's answer when the key's balance is used up (#4002). */
  const NO_CREDIT: ScriptedReply = {
    kind: 'status',
    status: 402,
    body: JSON.stringify({ error: { message: `no credit for ${PLANTED_TEXT}` } }),
  };
  const REQUEST_FIELDS = {
    provider: { some_option: 'value' },
    reasoning: { another_option: false },
  };

  it('spends nothing on the operator’s own job when the service has no credit, with Share mode off, and keeps its count (#5167)', async () => {
    const { events, requests, metered } = await hostedJob({
      consent: true,
      masking: GUARD_BODY,
      allowance: ALLOWANCE,
      script: [NO_CREDIT],
    });
    expect(events.at(-1)?.data).toEqual({ status: 'failed', failure: 'model-refused' });
    expect(requests).toHaveLength(1);
    expect(metered.month).toEqual({ reserved: 0, spent: 0 });
    expect(metered.usage).toMatchObject({ freeWriteUps: 1 });
  });

  it.each([
    ['off', { athleteId: OPERATOR }],
    ['on', { athleteId: RIDER, share: true }],
  ])(
    'stops a job whose service gives no figures once it may have cost its reservation, with Share mode %s (#5167)',
    async (_, who) => {
      const lookup: ScriptedReply = {
        kind: 'tool-calls',
        calls: [{ name: 'goals', arguments: '{}' }],
        usage: 'none',
      };
      const { events, requests, metered } = await hostedJob({
        consent: true,
        masking: GUARD_BODY,
        allowance: ALLOWANCE,
        script: Array.from({ length: 12 }, () => lookup),
        ...who,
      });
      expect(events.at(-1)?.data).toEqual({ status: 'failed', failure: 'out-of-tokens' });
      // Stopped early, and at its whole reservation: what it may have cost at these prices is less.
      expect(requests.length).toBeLessThan(8);
      expect(metered.month).toEqual({ reserved: 0, spent: 160_000 });
    },
  );

  describe('Share mode on the hosted instance (#3512, ADR 0105 D-6)', () => {
    const rider = {
      consent: true,
      masking: GUARD_BODY,
      athleteId: RIDER,
      allowance: ALLOWANCE,
      share: true,
      request: REQUEST_FIELDS,
    } as const;

    it.each([
      ['a rider’s', RIDER],
      ['the operator’s', OPERATOR],
    ] as const)(
      'sends the extra request fields with every request of %s write-up on the shared key (#4002)',
      async (_, athleteId) => {
        const { events, requests } = await hostedJob({ ...rider, athleteId });
        expect(events.at(-1)?.data).toMatchObject({ status: 'succeeded' });
        expect(requests).toHaveLength(2);
        for (const request of requests) expect(request).toMatchObject(REQUEST_FIELDS);
      },
    );

    it('sends none of them on a rider’s own key, whose 402 is a refusal as before (#4002)', async () => {
      const { events, requests } = await hostedJob({
        ...rider,
        key: 'both',
        script: [{ kind: 'tool-calls', calls: [{ name: 'goals', arguments: '{}' }] }, NO_CREDIT],
      });
      expect(events.at(-1)?.data).toEqual({ status: 'failed', failure: 'model-refused' });
      expect(requests).toHaveLength(2);
      for (const request of requests) {
        expect(request).not.toHaveProperty('provider');
        expect(request).not.toHaveProperty('reasoning');
      }
    });

    it('gives a free write-up back, and spends nothing, when the service has no credit for its first request (#4002)', async () => {
      const { events, requests, metered } = await hostedJob({ ...rider, script: [NO_CREDIT] });
      expect(events.at(-1)?.data).toEqual({ status: 'failed', failure: 'model-refused' });
      expect(requests).toHaveLength(1);
      expect(metered.usage).toMatchObject({ freeWriteUps: 0 });
      expect(metered.month).toEqual({ reserved: 0, spent: 0 });
    });

    it('keeps the count of a write-up its service refused for any other reason (#4002)', async () => {
      const { events, metered } = await hostedJob({
        ...rider,
        script: [{ kind: 'status', status: 429, body: '{}' }],
      });
      expect(events.at(-1)?.data).toEqual({ status: 'failed', failure: 'model-refused' });
      expect(metered.usage).toMatchObject({ freeWriteUps: 1 });
    });

    it('settles what was billed before the credit ran out, and counts the write-up (#4002)', async () => {
      const { events, metered } = await hostedJob({
        ...rider,
        script: [{ kind: 'tool-calls', calls: [{ name: 'goals', arguments: '{}' }] }, NO_CREDIT],
      });
      expect(events.at(-1)?.data).toEqual({ status: 'failed', failure: 'model-refused' });
      expect(metered.usage).toMatchObject({ freeWriteUps: 1 });
      expect(metered.month.reserved).toBe(0);
      expect(metered.month.spent).toBeGreaterThan(0);
      expect(metered.month.spent).toBeLessThan(160_000);
    });

    it('an instance with Share mode off never runs another rider’s job on the operator’s key, and sends nothing', async () => {
      const { events, bodies, requests, metered } = await hostedJob({
        consent: true,
        masking: GUARD_BODY,
        athleteId: RIDER,
        allowance: ALLOWANCE,
      });
      expect(events.at(-1)?.data).toEqual({ status: 'failed', failure: 'hosted_unavailable' });
      expect(bodies).toStrictEqual([]);
      expect(requests).toStrictEqual([]);
      // Not the project's key for this rider, so nothing was reserved or counted.
      expect(metered.month).toEqual({ reserved: 0, spent: 0 });
      expect(metered.usage).toMatchObject({ freeWriteUps: 0 });
    });

    it('runs a rider’s job on the operator’s key under their own consent, masked, and counts a free write-up', async () => {
      const { events, bodies, requests, metered, tested, testRequests } = await hostedJob({
        consent: true,
        masking: GUARD_BODY,
        athleteId: RIDER,
        allowance: ALLOWANCE,
        share: true,
      });
      // The test question is never sent on the shared key: it would be the project's spend, unmetered.
      expect(tested).toEqual({ result: 'not-ready', reasoned: false });
      expect(testRequests).toStrictEqual([]);
      expect(events.at(-1)?.data).toEqual({
        status: 'succeeded',
        writeUp: 'A steady ride.',
        templateVersion: '2',
      });
      expect(requests).toHaveLength(2);
      // ADR 0046 D-10 on every such job: no planted word or privacy-zone point reaches the service.
      for (const body of [...bodies, ...requests.map((request) => JSON.stringify(request))]) {
        expect(personalDetailFaults(body)).toStrictEqual([]);
      }
      const last = JSON.stringify(requests.at(-1));
      for (const placeholder of Object.values(MASK_PLACEHOLDER))
        expect(last).toContain(placeholder);
      expect(metered.usage).toMatchObject({ freeWriteUps: 1 });
      expect(metered.month.spent).toBeGreaterThan(0);
    });

    it('withdraws at start a consent given under a key of their own’s words while Share mode was off, so the rider’s job is refused and nothing is sent (#3991, the Fable review of #3979)', async () => {
      const { events, bodies, requests, metered } = await hostedJob({
        consent: true,
        consentTo: 'own',
        masking: GUARD_BODY,
        athleteId: RIDER,
        allowance: ALLOWANCE,
        share: true,
      });
      expect(events.at(-1)?.data).toEqual({ status: 'failed', failure: 'hosted_unavailable' });
      expect(bodies).toStrictEqual([]);
      expect(requests).toStrictEqual([]);
      expect(metered.usage).toMatchObject({ freeWriteUps: 0 });
      expect(metered.month).toEqual({ reserved: 0, spent: 0 });
    });

    it('refuses the rider’s job on the shared key under a consent not given to it, though the start’s sweep failed, and sends nothing (#3991, the Fable review of #3999)', async () => {
      const { events, bodies, requests, metered } = await hostedJob({
        consent: true,
        consentTo: 'own',
        masking: GUARD_BODY,
        athleteId: RIDER,
        allowance: ALLOWANCE,
        share: true,
        sweepFails: true,
      });
      expect(events.at(-1)?.data).toEqual({ status: 'failed', failure: 'hosted_unavailable' });
      expect(bodies).toStrictEqual([]);
      expect(requests).toStrictEqual([]);
      // #4071: admitted, and refused at use, its reservation is given back: nothing counted.
      expect(metered.usage).toMatchObject({ freeWriteUps: 0 });
      expect(metered.month).toEqual({ reserved: 0, spent: 0 });
    });

    it('releases the reservation of a job admitted on the shared key that runs on a key the rider stored since: nothing counted, nothing spent (#4071, #3513)', async () => {
      const { events, requests, metered } = await hostedJob({
        consent: true,
        masking: GUARD_BODY,
        athleteId: RIDER,
        allowance: ALLOWANCE,
        share: true,
        ownKeyOnAdmission: true,
      });
      // It ran, on the rider's own key.
      expect(events.at(-1)?.data).toMatchObject({ status: 'succeeded' });
      expect(requests).toHaveLength(2);
      // Released when its key was chosen: the free write-up is given back, and
      // the project's month carries nothing for a run the rider's key paid for.
      expect(metered.usage).toMatchObject({ freeWriteUps: 0 });
      expect(metered.month).toEqual({ reserved: 0, spent: 0 });
    });

    it('keeps at start the operator’s own consent to their key, so their job still runs on it in Share mode (#3991)', async () => {
      const { events } = await hostedJob({
        consent: true,
        masking: GUARD_BODY,
        allowance: ALLOWANCE,
        share: true,
      });
      expect(events.at(-1)?.data).toMatchObject({ status: 'succeeded' });
    });

    it('refuses a rider with no consent of their own, before the key is read, and gives the free write-up back', async () => {
      const { events, requests, metered } = await hostedJob({
        consent: false,
        masking: GUARD_BODY,
        athleteId: RIDER,
        allowance: ALLOWANCE,
        share: true,
      });
      expect(events.at(-1)?.data).toEqual({ status: 'failed', failure: 'hosted_unavailable' });
      expect(requests).toStrictEqual([]);
      expect(metered.usage).toMatchObject({ freeWriteUps: 0 });
      expect(metered.month).toEqual({ reserved: 0, spent: 0 });
    });

    it('refuses a rider whose free write-ups are used and who holds no entitlement, before it is queued, and sends nothing', async () => {
      const outcome = await hostedJob({
        consent: true,
        masking: GUARD_BODY,
        athleteId: RIDER,
        allowance: { ...ALLOWANCE, freeWriteUps: 0 },
        share: true,
      });
      expect(outcome.refused).toEqual({ ok: false, code: 'hosted_quota_used' });
      expect(outcome.bodies).toStrictEqual([]);
      expect(outcome.requests).toStrictEqual([]);
    });

    it('refuses a job queued on the rider’s own key, unmetered, that finds the key gone when it runs: never the operator’s key (ADR 0105 D-6.3, D-6.4)', async () => {
      const { events, requests, bodies, metered } = await hostedJob({
        consent: true,
        masking: GUARD_BODY,
        key: 'both',
        athleteId: RIDER,
        allowance: { ...ALLOWANCE, freeWriteUps: 0 },
        share: true,
        dropOwnKeyAfterQueue: true,
      });
      expect(events.at(-1)?.data).toEqual({ status: 'failed', failure: 'hosted_unavailable' });
      expect(requests).toStrictEqual([]);
      expect(bodies).toStrictEqual([]);
      expect(metered.month).toEqual({ reserved: 0, spent: 0 });
    });

    it('refuses that job under a consent given to the shared key, with the list in place: no reservation, never the operator’s key, nothing sent (#4032, the Fable review of #3979)', async () => {
      const { events, requests, bodies, metered } = await hostedJob({
        consent: true,
        consentTo: 'shared',
        masking: GUARD_BODY,
        key: 'both',
        athleteId: RIDER,
        allowance: { ...ALLOWANCE, freeWriteUps: 0 },
        share: true,
        ownKeyGoneOnQueue: true,
      });
      // The consent and the list are good for the shared key: only the job's
      // missing reservation on it, which `jobHostedKeyState` checks, refuses
      // it. With that the one gate (#4032), this is its test on the instance.
      expect(events.at(-1)?.data).toEqual({ status: 'failed', failure: 'hosted_unavailable' });
      expect(requests).toStrictEqual([]);
      expect(bodies).toStrictEqual([]);
      expect(metered.month).toEqual({ reserved: 0, spent: 0 });
    });

    it('never shows a side-camera picture on the shared key, though the rider’s job runs on it under the same consent (the Fable review of #3979)', async () => {
      const { events, looked, lookSent } = await hostedJob({
        consent: true,
        masking: GUARD_BODY,
        athleteId: RIDER,
        allowance: ALLOWANCE,
        share: true,
        look: true,
      });
      // The job did run on the shared key: the consent and the service are good.
      expect(events.at(-1)?.data).toMatchObject({ status: 'succeeded' });
      expect(looked).toEqual({ ok: false, code: 'picture_source_unavailable' });
      expect(lookSent).toStrictEqual([]);
    });

    it('lets a free rider bring their own key, which is never metered (ADR 0105 D-6.3)', async () => {
      const { events, metered } = await hostedJob({
        consent: true,
        masking: GUARD_BODY,
        key: 'both',
        athleteId: RIDER,
        allowance: { ...ALLOWANCE, freeWriteUps: 0 },
        share: true,
      });
      expect(events.at(-1)?.data).toMatchObject({ status: 'succeeded' });
      expect(metered.month).toEqual({ reserved: 0, spent: 0 });
    });
  });

  it('never runs a job of a rider who does not hold the operator’s key on it, on a metered instance, and sends nothing (the Fable review of #3976)', async () => {
    const { events, bodies, requests, metered } = await hostedJob({
      consent: true,
      masking: GUARD_BODY,
      athleteId: RIDER,
      allowance: ALLOWANCE,
    });
    expect(events.at(-1)?.data).toEqual({ status: 'failed', failure: 'hosted_unavailable' });
    expect(bodies).toStrictEqual([]);
    expect(requests).toStrictEqual([]);
    // Not on the project's key for this rider: nothing reserved and nothing counted.
    expect(metered.month).toEqual({ reserved: 0, spent: 0 });
    expect(metered.usage).toMatchObject({ freeWriteUps: 0 });
  });

  it('never runs a job queued unmetered on a key the operator stored on the project’s key once that key is gone: no reservation, nothing sent (the Fable review of #3976)', async () => {
    const { events, bodies, requests, metered } = await hostedJob({
      consent: true,
      masking: GUARD_BODY,
      key: 'both',
      allowance: { ...ALLOWANCE, freeWriteUps: 0 },
      dropOwnKeyAfterQueue: true,
    });
    expect(events.at(-1)?.data).toEqual({ status: 'failed', failure: 'hosted_unavailable' });
    expect(bodies).toStrictEqual([]);
    expect(requests).toStrictEqual([]);
    expect(metered.month).toEqual({ reserved: 0, spent: 0 });
  });

  it('never shows the operator’s own side-camera picture on the project’s key on a metered instance, though their job runs on it (#3513)', async () => {
    const { events, looked, lookSent } = await hostedJob({
      consent: true,
      masking: GUARD_BODY,
      allowance: ALLOWANCE,
      look: true,
    });
    // The job did run on the project's key: the consent and the service are good.
    expect(events.at(-1)?.data).toMatchObject({ status: 'succeeded' });
    expect(looked).toEqual({ ok: false, code: 'picture_source_unavailable' });
    expect(lookSent).toStrictEqual([]);
  });

  it('still shows the operator’s side-camera picture on their key where nothing is metered (#1106)', async () => {
    const { looked, lookSent } = await hostedJob({
      consent: true,
      masking: GUARD_BODY,
      look: true,
    });
    expect(looked).not.toEqual({ ok: false, code: 'picture_source_unavailable' });
    expect(lookSent).not.toStrictEqual([]);
  });

  it('never meters a rider’s job on the key THEY stored (#3513)', async () => {
    const { events, metered } = await hostedJob({
      consent: true,
      masking: GUARD_BODY,
      key: 'own',
      athleteId: RIDER,
      allowance: { ...ALLOWANCE, freeWriteUps: 0 },
    });
    expect(events.at(-1)?.data).toMatchObject({ status: 'succeeded' });
    expect(metered.month).toEqual({ reserved: 0, spent: 0 });
  });

  it('runs a rider’s job on the key THEY stored, with their own consent, masked (#1199)', async () => {
    const { events, bodies, requests } = await hostedJob({
      consent: true,
      masking: GUARD_BODY,
      key: 'own',
      athleteId: RIDER,
    });
    expect(events.at(-1)?.data).toEqual({
      status: 'succeeded',
      writeUp: 'A steady ride.',
      templateVersion: '2',
    });
    expect(requests).toHaveLength(2);
    for (const body of [...bodies, ...requests.map((request) => JSON.stringify(request))]) {
      expect(personalDetailFaults(body)).toStrictEqual([]);
    }
  });

  it('ends a test question that is out when the instance stops, rather than leaving it for its 30 s (#1796)', async () => {
    // The service never answers: the request ends only when its signal does.
    let reached: (signal: AbortSignal) => void = () => undefined;
    const sent = new Promise<AbortSignal>((resolve) => {
      reached = resolve;
    });
    const hostedFetch = ((_input: string | URL | Request, init?: RequestInit) => {
      const signal = init?.signal ?? new AbortController().signal;
      reached(signal);
      return new Promise<Response>((_resolve, reject) => {
        signal.addEventListener('abort', () => {
          reject(signal.reason as Error);
        });
      });
    }) as typeof globalThis.fetch;
    const path = join(await freshDirectory(), 'instance.sqlite');
    await migrateForDeploy(path);
    const write = openServingStore(path);
    try {
      await write.registerAthlete(registrationFixture(RIDER));
      await write.putSyncItem({
        athleteId: RIDER,
        kind: 'masking',
        key: MASKING_ITEM_KEY,
        body: new TextEncoder().encode(GUARD_BODY),
        digest: '1'.padStart(64, '0'),
        now: 1_790_000_000,
      });
      await write.putHostedConsent(
        { athleteId: RIDER, origin: HOSTED.origin, recordedAt: 1 },
        false,
      );
      const secret = await importSecretKey(new Uint8Array(32).fill(SECRET_FILL));
      await write.putAthleteHostedKey(RIDER, {
        url: HOSTED.href,
        model: 'hosted-model',
        ...(await sealHostedKey(secret, {
          athleteId: RIDER,
          url: HOSTED.href,
          model: 'hosted-model',
          key: 'sk-own-0123456789abcdef',
        })),
        setAt: 1,
      });
    } finally {
      await write.close();
    }
    const { instance } = await start(
      path,
      { secretKey: new Uint8Array(32).fill(SECRET_FILL) },
      { hosted: { hostedFetch } },
    );
    await instance.jobsRecovered;
    const settings = instance.hostedSettings();
    if (settings === undefined) throw new Error('no hosted settings');
    const caller = { athleteId: RIDER } as Caller;
    const tested = settings.testQuestion(caller);
    const signal = await sent;
    expect(signal.aborted, 'the control: it is out, and waiting').toBe(false);
    await instance.stop();
    running = undefined;
    expect(signal.aborted).toBe(true);
    expect(await tested).toEqual({ result: 'failed', reasoned: false });
    // And none is sent after it.
    expect(await settings.testQuestion(caller)).toEqual({ result: 'not-ready', reasoned: false });
  });

  it.each([
    ['no masking item synced', { consent: true, masking: null }],
    ['a masking item that cannot be read', { consent: true, masking: '{"words":' }],
    ['no recorded consent', { consent: false, masking: GUARD_BODY }],
    [
      // The owner, 2026-10-09: "Operator key is not shared with riders. If it
      // is hosted they need to bring their own key."
      'a rider with no key of their own, while the operator holds one (#1199)',
      { consent: true, masking: GUARD_BODY, athleteId: RIDER },
    ],
  ])(
    '%s: refused hosted_unavailable, and the hosted server is sent nothing',
    async (_case, options) => {
      const { events, bodies, requests, tested, testRequests } = await hostedJob(options);
      expect(events.at(-1)?.data).toMatchObject({
        status: 'failed',
        failure: 'hosted_unavailable',
      });
      expect(bodies).toStrictEqual([]);
      expect(requests).toStrictEqual([]);
      // #1251: and the test question is refused for the same reason, with nothing sent.
      expect(tested).toEqual({ result: 'not-ready', reasoned: false });
      expect(testRequests).toStrictEqual([]);
    },
  );

  it.each([
    [true, { ok: false, code: 'hosted_unavailable' }],
    [false, { ok: true }],
  ])(
    'OYL_INSTANCE_REFUSE_HOSTED_REPLANS %s reaches the running instance’s re-plan start (#3992)',
    async (refuseHostedReplans, expected) => {
      const path = join(await freshDirectory(), 'instance.sqlite');
      await migrateForDeploy(path);
      const write = openServingStore(path);
      try {
        await write.registerAthlete(registrationFixture(RIDER));
      } finally {
        await write.close();
      }
      const { instance } = await start(path, {
        secretKey: new Uint8Array(32).fill(SECRET_FILL),
        refuseHostedReplans,
      });
      await instance.jobsRecovered;
      const jobs = instance.analysisJobs();
      if (jobs === undefined) throw new Error('no analysis jobs');
      const started = await jobs.startReplan({ athleteId: RIDER } as Caller, {
        ...replanBody(),
        source: 'instance-hosted',
      });
      expect(started).toMatchObject(expected);
      await jobs.idle();
    },
  );
  /**
   * #4004: the AI pacer and AI bots on the project's key. An instance holding
   * the operator's key, `RIDER` registered with their masking list and — unless
   * `serviceConsent` is false — their consent to the key's service; started
   * with `allowance` and Share mode as said, on a clock the test moves.
   */
  const METRICS = 'm'.repeat(40);
  async function hostedRide(options: {
    readonly allowance?: Config['allowance'];
    readonly share: boolean;
    readonly serviceConsent?: boolean;
    /** The rider stores a key of their own: the project's key is then not the one in play. */
    readonly ownKey?: boolean;
    /** The operator turns the hosted model off for riders. */
    readonly hostedOff?: boolean;
    /**
     * #4075: the rider's consent to the service recorded before Share mode
     * was on, so not to the shared key (`shared` absent), whatever `share` says.
     */
    readonly consentBeforeShare?: boolean;
    /** Make the start's Share-mode sweep fail (#3991): no consent can be deleted. */
    readonly sweepFails?: boolean;
    /** Whose ride it is (#4075): `RIDER`'s unless said; the operator holds the key. */
    readonly athleteId?: string;
    /** #4106: the origin the consent names; the key's service unless said. */
    readonly consentOrigin?: string;
    /** What the service answers, in order: a pick, a line and two picks unless said. */
    readonly script?: readonly ScriptedReply[];
    /** The shared key's extra request fields (#4002): none unless said. */
    readonly request?: Config['sharedModelRequest'];
    /** The operator can ask for a write-up too (#4002): their masking list and consent. */
    readonly operatorToo?: boolean;
    /** Nothing reaches the service before this resolves (#4002). */
    readonly gate?: Promise<void>;
  }) {
    const who = options.athleteId ?? RIDER;
    // A bot's pick, then a pacer's line, then picks: each reporting what it read and wrote.
    const pick = { kind: 'text' as const, text: ATTACK, usage: { prompt: 900, completion: 12 } };
    const line = {
      kind: 'text' as const,
      text: PACER_ANSWER,
      usage: { prompt: 700, completion: 10 },
    };
    const model = await startFakeModelServer([...(options.script ?? [pick, line, pick, pick])]);
    const { bodies, fetch: open } = internet(model.baseUrl);
    const hostedFetch: typeof globalThis.fetch = async (input, init) => {
      await options.gate;
      return open(input, init);
    };
    const path = join(await freshDirectory(), 'instance.sqlite');
    await migrateForDeploy(path);
    const write = openServingStore(path);
    try {
      await write.registerAthlete(registrationFixture(OPERATOR));
      await write.registerAthlete(registrationFixture(RIDER));
      for (const athleteId of options.operatorToo === true ? [who, OPERATOR] : [who]) {
        await write.putSyncItem({
          athleteId,
          kind: 'masking',
          key: MASKING_ITEM_KEY,
          body: new TextEncoder().encode(GUARD_BODY),
          digest: '1'.padStart(64, '0'),
          now: 1_790_000_000,
        });
      }
    } finally {
      await write.close();
    }
    await modelKeySet(
      { database: path, blobs: join(path, '..', 'blobs') },
      {
        url: HOSTED.href,
        model: 'hosted-model',
        input: 'sk-hosted-0123456789abcdef\n',
        secret: secretText(SECRET_FILL),
        ownerKey: deviceKeyFixture(OPERATOR).publicKey,
      },
    );
    if (options.serviceConsent !== false) {
      // #3991 (with #3999): in Share mode the rider's consent is given to
      // the shared key, as the app records it there; a start in Share mode
      // withdraws any that was not. As given (#4250): one at an old origin
      // is a row a raced write leaves.
      await writeHostedConsentRow(path, {
        athleteId: who,
        origin: options.consentOrigin ?? HOSTED.origin,
        recordedAt: 1,
        ...(options.share && options.consentBeforeShare !== true && who !== OPERATOR
          ? { shared: true }
          : {}),
      });
    }
    if (options.operatorToo === true) {
      await writeHostedConsentRow(path, {
        athleteId: OPERATOR,
        origin: HOSTED.origin,
        recordedAt: 1,
      });
    }
    if (options.sweepFails === true) {
      const database = openDatabase(path);
      try {
        database.exec(
          `CREATE TRIGGER refuse_consent_delete BEFORE DELETE ON athlete_hosted_consent
           BEGIN SELECT RAISE(ABORT, 'refused'); END`,
        );
      } finally {
        database.close();
      }
    }
    if (options.ownKey === true || options.hostedOff === true) {
      const write2 = openServingStore(path);
      try {
        if (options.ownKey === true) {
          const secret = await importSecretKey(new Uint8Array(32).fill(SECRET_FILL));
          await write2.putAthleteHostedKey(RIDER, {
            url: HOSTED.href,
            model: 'own-model',
            ...(await sealHostedKey(secret, {
              athleteId: RIDER,
              url: HOSTED.href,
              model: 'own-model',
              key: 'sk-own-0123456789abcdef',
            })),
            setAt: 1,
          });
        }
        if (options.hostedOff === true) {
          await write2.putAnalysisSetting({
            localUrl: null,
            localModel: null,
            reasoningTokens: null,
            offerLocal: null,
            offerHosted: false,
            othersLocal: null,
            updatedAt: 1,
            updatedBy: 'cli',
          });
        }
      } finally {
        await write2.close();
      }
    }
    const clock = { ms: Date.UTC(2026, 11, 9, 12, 0, 5) };
    const { instance, lines } = await start(
      path,
      { secretKey: new Uint8Array(32).fill(SECRET_FILL), metrics: true, metricsToken: METRICS },
      {
        hosted: { hostedFetch },
        timing: { now: () => clock.ms },
        config: {
          ...(options.allowance === undefined ? {} : { allowance: options.allowance }),
          ...(options.share ? { shareModelKey: true as const } : {}),
          ...(options.request === undefined ? {} : { sharedModelRequest: options.request }),
        },
      },
    );
    await instance.jobsRecovered;
    const tactics = instance.tactics();
    if (tactics === undefined) throw new Error('no tactics');
    const caller = { athleteId: who } as Caller;
    /** What the store holds of December's spend and the rider's counters. */
    const metered = async (athleteId = who) => {
      const read = openServingStore(path);
      try {
        return {
          month: await read.hostedAiMonth('2026-12'),
          usage: await read.hostedAiUsage(athleteId, '2026-12'),
        };
      } finally {
        await read.close();
      }
    };
    return { model, bodies, instance, lines, tactics, caller, clock, metered };
  }

  describe('the AI pacer and AI bots on the project’s key (#4004)', () => {
    const MINUTES = { ...ALLOWANCE, rideMinutesPerMonth: 2 };

    it('runs a bot decision and a pacer line on the operator’s key, masked, counting one minute, and the rider reads it back', async () => {
      const ride = await hostedRide({ allowance: MINUTES, share: true });
      try {
        const { tactics, caller } = ride;
        const status = await tactics.status(caller);
        expect(status).toMatchObject({
          offered: true,
          hosted: true,
          modelAddress: HOSTED.origin,
          consented: false,
        });
        // No consent to the AI bots and pacer yet: refused before anything is admitted or sent.
        expect(await tactics.decide(caller, { input: TACTICS_INPUT })).toEqual({
          ok: false,
          code: 'tactics_consent_required',
        });
        const agreed = await tactics.recordConsent(caller, {
          instance: status.instance,
          modelAddress: HOSTED.origin,
        });
        expect(agreed).toMatchObject({ ok: true, value: { consented: true } });
        // A start takes no slot and loads nothing: no call goes out for it.
        expect(await tactics.start(caller)).toEqual({ ok: true, value: { warming: false } });
        expect(await tactics.warmPacer(caller)).toEqual({ ok: true, value: { warming: false } });
        expect(ride.model.requests).toHaveLength(0);

        expect(await tactics.decide(caller, { input: TACTICS_INPUT })).toEqual({
          ok: true,
          value: JSON.parse(ATTACK) as unknown,
        });
        ride.clock.ms += 20_000;
        expect(await tactics.pace(caller, { input: PACER_INPUT })).toMatchObject({ ok: true });
        // Both through the hosted fetch, one turn each, no tools.
        expect(ride.bodies).toHaveLength(2);
        expect(ride.model.requests).toHaveLength(2);
        for (const request of ride.model.requests) {
          expect(request).not.toHaveProperty('tools');
          expect(personalDetailFaults(JSON.stringify(request))).toStrictEqual([]);
        }
        // Two calls in one minute are one minute; each settled to what it read and wrote.
        const { month, usage } = await ride.metered();
        expect(usage.rideMinutes).toBe(1);
        expect(month.reserved).toBe(0);
        expect(month.spent).toBe(900 + 12 * 4 + 700 + 10 * 4);
        // Read back as the app reads it: the allowance on the hosted status.
        const read = await ride.instance.hostedSettings()?.status(caller);
        expect(read?.allowance?.rideMinutes).toEqual({ limit: 2, used: 1 });
      } finally {
        await ride.model.close();
      }
    });

    it('sends the extra request fields with a bot’s call and a pacer’s (#4002)', async () => {
      const ride = await hostedRide({ allowance: MINUTES, share: true, request: REQUEST_FIELDS });
      try {
        const { tactics, caller } = ride;
        await tactics.recordConsent(caller, { instance: TEST_ORIGIN, modelAddress: HOSTED.origin });
        expect((await tactics.decide(caller, { input: TACTICS_INPUT })).ok).toBe(true);
        expect((await tactics.pace(caller, { input: PACER_INPUT })).ok).toBe(true);
        expect(ride.model.requests).toHaveLength(2);
        for (const request of ride.model.requests) expect(request).toMatchObject(REQUEST_FIELDS);
      } finally {
        await ride.model.close();
      }
    });

    it('spends nothing on a call refused for no credit, says so to the operator with nothing of the rider’s, and sends nothing more for five minutes (#4002)', async () => {
      const pick: ScriptedReply = {
        kind: 'text',
        text: ATTACK,
        usage: { prompt: 900, completion: 12 },
      };
      const ride = await hostedRide({ allowance: MINUTES, share: true, script: [NO_CREDIT, pick] });
      const refused = { ok: false, code: 'hosted_unavailable' };
      const numbers = async () => {
        const answer = await fetch(`${ride.instance.url}/metrics`, {
          headers: { authorization: `Bearer ${METRICS}` },
        });
        return (await answer.text()).split('\n');
      };
      try {
        const { tactics, caller } = ride;
        await tactics.recordConsent(caller, { instance: TEST_ORIGIN, modelAddress: HOSTED.origin });
        expect(await numbers()).toContain('oyl_hosted_ai_no_credit_total 0');
        // Sent, so never the code that says nothing was; the next ask gets that one, unsent.
        expect(await tactics.decide(caller, { input: TACTICS_INPUT })).toEqual({
          ok: false,
          code: 'tactics_failed',
        });
        expect(await ride.metered()).toMatchObject({
          month: { reserved: 0, spent: 0 },
          usage: { rideMinutes: 1 },
        });
        // One line, whole; one on the counter.
        expect(ride.lines.filter((line) => line.includes('no-credit'))).toEqual([
          JSON.stringify({ event: 'hosted-ai-no-credit' }),
        ]);
        expect(await numbers()).toContain('oyl_hosted_ai_no_credit_total 1');

        // The pause: neither kind of call is sent, and no other minute is counted.
        ride.clock.ms += 5 * 60_000 - 1;
        expect(await tactics.decide(caller, { input: TACTICS_INPUT })).toEqual(refused);
        expect(await tactics.pace(caller, { input: PACER_INPUT })).toEqual(refused);
        expect(ride.bodies).toHaveLength(1);
        expect((await ride.metered()).usage.rideMinutes).toBe(1);
        // And it ends by itself.
        ride.clock.ms += 1;
        expect((await tactics.decide(caller, { input: TACTICS_INPUT })).ok).toBe(true);
        expect(ride.bodies).toHaveLength(2);
        expect(await numbers()).toContain('oyl_hosted_ai_no_credit_total 1');
      } finally {
        await ride.model.close();
      }
    });

    describe.each([
      ['the connection dropped', { kind: 'hang-up' }],
      ['a 500', { kind: 'status', status: 500, body: '{}' }],
      ['an answer with no usage', { kind: 'text', text: 'Steady.', usage: 'none' }],
    ] as const)('a call that was sent and gave no figure: %s (#5167)', (_, reply) => {
      it.each([
        ['a write-up', 40_000],
        ['a re-plan', 16_000],
        ['a bot’s call', 32_888],
        ['a pacer’s call', 32_888],
      ] as const)('spends %s’s worst case, never nothing, as an estimate', async (which, wall) => {
        const ride = await hostedRide({
          allowance: { ...MINUTES, replansPerMonth: 1 },
          share: true,
          script: [reply],
        });
        try {
          const { tactics, caller, instance } = ride;
          const jobs = instance.analysisJobs();
          if (jobs === undefined) throw new Error('no analysis jobs');
          await tactics.recordConsent(caller, {
            instance: TEST_ORIGIN,
            modelAddress: HOSTED.origin,
          });
          if (which === 'a write-up') {
            const body = { ...jobBody(), source: 'instance-hosted', endpoint: HOSTED.origin };
            expect(await jobs.start(caller, body)).toMatchObject({ ok: true });
          } else if (which === 'a re-plan') {
            const body = { ...replanBody(), source: 'instance-hosted' };
            expect(await jobs.startReplan(caller, body)).toMatchObject({ ok: true });
          } else if (which === 'a bot’s call') {
            expect((await tactics.decide(caller, { input: TACTICS_INPUT })).ok).toBe(false);
          } else {
            expect((await tactics.pace(caller, { input: PACER_INPUT })).ok).toBe(false);
          }
          await jobs.idle();
          expect(ride.bodies.length).toBeGreaterThan(0);
          const { month } = await ride.metered();
          expect(month.reserved).toBe(0);
          expect(month.spent).toBeGreaterThanOrEqual(wall * 4);
          // Read as the operator reads it: all of it an estimate.
          const answer = await fetch(`${instance.url}/metrics`, {
            headers: { authorization: `Bearer ${METRICS}` },
          });
          expect((await answer.text()).split('\n')).toContain(
            `oyl_hosted_ai_estimated_dollars ${String(month.spent / 1_000_000)}`,
          );
        } finally {
          await ride.model.close();
        }
      });
    });

    describe.each([401, 403, 429])('a call the service refused with %i (#5167)', (status) => {
      it.each([
        ['a write-up', 'freeWriteUps'],
        ['a re-plan', 'rePlans'],
        ['a bot’s call', 'rideMinutes'],
        ['a pacer’s call', 'rideMinutes'],
      ] as const)('spends nothing on %s, and keeps the rider’s count', async (which, counter) => {
        const ride = await hostedRide({
          allowance: { ...MINUTES, replansPerMonth: 1 },
          share: true,
          script: [{ kind: 'status', status, body: '{}' }],
        });
        try {
          const { tactics, caller, instance } = ride;
          const jobs = instance.analysisJobs();
          if (jobs === undefined) throw new Error('no analysis jobs');
          await tactics.recordConsent(caller, {
            instance: TEST_ORIGIN,
            modelAddress: HOSTED.origin,
          });
          if (which === 'a write-up') {
            const body = { ...jobBody(), source: 'instance-hosted', endpoint: HOSTED.origin };
            expect(await jobs.start(caller, body)).toMatchObject({ ok: true });
          } else if (which === 'a re-plan') {
            const body = { ...replanBody(), source: 'instance-hosted' };
            expect(await jobs.startReplan(caller, body)).toMatchObject({ ok: true });
          } else if (which === 'a bot’s call') {
            expect((await tactics.decide(caller, { input: TACTICS_INPUT })).ok).toBe(false);
          } else {
            expect((await tactics.pace(caller, { input: PACER_INPUT })).ok).toBe(false);
          }
          await jobs.idle();
          expect(ride.bodies).toHaveLength(1);
          const { month, usage } = await ride.metered();
          expect(month).toEqual({ reserved: 0, spent: 0 });
          expect(usage).toMatchObject({ [counter]: 1 });
        } finally {
          await ride.model.close();
        }
      });
    });

    it('bounds a rider who has calls refused on purpose by their own count, though each costs nothing (#5167)', async () => {
      const ride = await hostedRide({
        allowance: MINUTES,
        share: true,
        script: Array.from({ length: 9 }, () => ({ kind: 'status', status: 403, body: '{}' })),
      });
      try {
        const { tactics, caller, instance } = ride;
        const jobs = instance.analysisJobs();
        if (jobs === undefined) throw new Error('no analysis jobs');
        await tactics.recordConsent(caller, { instance: TEST_ORIGIN, modelAddress: HOSTED.origin });
        const write = { ...jobBody(), source: 'instance-hosted', endpoint: HOSTED.origin };
        for (let asked = 0; asked < MINUTES.freeWriteUps; asked += 1) {
          expect(await jobs.start(caller, write)).toMatchObject({ ok: true });
          await jobs.idle();
        }
        for (let asked = 0; asked < MINUTES.rideMinutesPerMonth; asked += 1) {
          expect(await tactics.decide(caller, { input: TACTICS_INPUT })).toMatchObject({
            code: 'tactics_failed',
          });
          ride.clock.ms += 60_000;
        }
        const sent = ride.bodies.length;
        expect(sent).toBe(MINUTES.freeWriteUps + MINUTES.rideMinutesPerMonth);
        const used = { ok: false, code: 'hosted_quota_used' };
        expect(await jobs.start(caller, write)).toEqual(used);
        expect(await tactics.decide(caller, { input: TACTICS_INPUT })).toEqual(used);
        expect(await tactics.pace(caller, { input: PACER_INPUT })).toEqual(used);
        expect(ride.bodies).toHaveLength(sent);
        expect((await ride.metered()).month).toEqual({ reserved: 0, spent: 0 });
      } finally {
        await ride.model.close();
      }
    });

    it('pauses write-ups alone after one is refused for no credit: a queued one is not sent, then one trial at a time (#4002)', async () => {
      const steady: ScriptedReply = { kind: 'text', text: 'A steady ride.' };
      const pick: ScriptedReply = {
        kind: 'text',
        text: ATTACK,
        usage: { prompt: 900, completion: 12 },
      };
      let release = (): void => undefined;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const ride = await hostedRide({
        allowance: MINUTES,
        share: true,
        operatorToo: true,
        gate,
        script: [NO_CREDIT, pick, NO_CREDIT, steady, steady],
      });
      try {
        const jobs = ride.instance.analysisJobs();
        if (jobs === undefined) throw new Error('no analysis jobs');
        const ask = (athleteId: string) =>
          jobs.start({ athleteId } as Caller, {
            ...jobBody(),
            source: 'instance-hosted',
            endpoint: HOSTED.origin,
          });
        const endOf = async (athleteId: string, started: Awaited<ReturnType<typeof ask>>) => {
          if (!started.ok) throw new Error('not started');
          const stream = await jobs.events({ athleteId } as Caller, started.value.jobId, null);
          return parseStream((await stream?.text()) ?? '').events.at(-1)?.data;
        };
        // Told apart: one was sent and refused by the service, one was never sent.
        const sent = { status: 'failed', failure: 'model-refused' };
        const unsent = { status: 'failed', failure: 'hosted_unavailable' };
        const refused = { ok: false, code: 'hosted_unavailable' };
        const counts = async () => [
          (await ride.metered(RIDER)).usage.freeWriteUps,
          (await ride.metered(OPERATOR)).usage.freeWriteUps,
        ];

        // Two admitted, the first at the service and the second queued behind it.
        const first = await ask(RIDER);
        const second = await ask(OPERATOR);
        expect(await counts()).toEqual([1, 1]);
        release();
        await jobs.idle();
        expect(await endOf(RIDER, first)).toEqual(sent);
        expect(await endOf(OPERATOR, second)).toEqual(unsent);
        expect(ride.bodies).toHaveLength(1);
        expect(await counts()).toEqual([0, 0]);
        expect((await ride.metered()).month).toEqual({ reserved: 0, spent: 0 });

        // In the pause: no write-up of anybody's, while a bot's call is run.
        expect(await ask(RIDER)).toEqual(refused);
        expect(await ask(OPERATOR)).toEqual(refused);
        await ride.tactics.recordConsent(ride.caller, {
          instance: TEST_ORIGIN,
          modelAddress: HOSTED.origin,
        });
        expect((await ride.tactics.decide(ride.caller, { input: TACTICS_INPUT })).ok).toBe(true);
        expect(ride.bodies).toHaveLength(2);

        // After it, with the balance still empty: one trial, and the pause again.
        ride.clock.ms += 5 * 60_000;
        const trial = await ask(RIDER);
        await jobs.idle();
        expect(await endOf(RIDER, trial)).toEqual(sent);
        expect(await ask(OPERATOR)).toEqual(refused);
        expect(await ask(RIDER)).toEqual(refused);
        expect(ride.bodies).toHaveLength(3);
        expect(await counts()).toEqual([0, 0]);

        // With credit: the trial is written, and the next one is admitted at once.
        ride.clock.ms += 5 * 60_000;
        const written = await ask(OPERATOR);
        await jobs.idle();
        expect(await endOf(OPERATOR, written)).toMatchObject({ status: 'succeeded' });
        const next = await ask(RIDER);
        await jobs.idle();
        expect(await endOf(RIDER, next)).toMatchObject({ status: 'succeeded' });
        expect(await counts()).toEqual([1, 1]);
      } finally {
        release();
        await ride.model.close();
      }
    });

    it('refuses the call once the month’s minutes are used, before any key is read, and sends nothing', async () => {
      const ride = await hostedRide({
        allowance: { ...MINUTES, rideMinutesPerMonth: 1 },
        share: true,
      });
      try {
        const { tactics, caller } = ride;
        await tactics.recordConsent(caller, { instance: TEST_ORIGIN, modelAddress: HOSTED.origin });
        expect((await tactics.decide(caller, { input: TACTICS_INPUT })).ok).toBe(true);
        ride.clock.ms += 60_000;
        expect(await tactics.decide(caller, { input: TACTICS_INPUT })).toEqual({
          ok: false,
          code: 'hosted_quota_used',
        });
        expect(await tactics.pace(caller, { input: PACER_INPUT })).toEqual({
          ok: false,
          code: 'hosted_quota_used',
        });
        expect(ride.model.requests).toHaveLength(1);
        expect((await ride.metered()).usage.rideMinutes).toBe(1);
      } finally {
        await ride.model.close();
      }
    });

    it('refuses the call when the month’s ceiling has no room for it, and sends nothing', async () => {
      // $0.02 for hosted AI: less than one call's worst case at $4 a million tokens.
      const ride = await hostedRide({
        allowance: { ...MINUTES, ceiling: 5_370_000 },
        share: true,
      });
      try {
        const { tactics, caller } = ride;
        await tactics.recordConsent(caller, { instance: TEST_ORIGIN, modelAddress: HOSTED.origin });
        expect(await tactics.decide(caller, { input: TACTICS_INPUT })).toEqual({
          ok: false,
          code: 'hosted_ceiling_reached',
        });
        expect(ride.bodies).toStrictEqual([]);
        expect(await ride.metered()).toMatchObject({
          month: { reserved: 0, spent: 0 },
          usage: { rideMinutes: 0 },
        });
      } finally {
        await ride.model.close();
      }
    });

    it.each([
      ['the start’s sweep withdraws it', false],
      ['the start’s sweep fails, and only the check at offer refuses it', true],
    ] as const)(
      'offers nothing on a consent to the service given before Share mode, then a Share-mode start: %s; agreeing again offers it (#4075)',
      async (_, sweepFails) => {
        const ride = await hostedRide({
          allowance: MINUTES,
          share: true,
          consentBeforeShare: true,
          sweepFails,
        });
        try {
          const { tactics, caller } = ride;
          // Read back as the app reads it: the ride AI's status, and the hosted settings.
          expect(await tactics.status(caller)).toMatchObject({
            offered: false,
            hosted: false,
            modelAddress: null,
          });
          expect(await tactics.decide(caller, { input: TACTICS_INPUT })).toEqual({
            ok: false,
            code: 'local_unavailable',
          });
          expect(ride.bodies).toStrictEqual([]);
          expect(await ride.metered()).toMatchObject({
            month: { reserved: 0, spent: 0 },
            usage: { rideMinutes: 0 },
          });
          // Agreeing to the shared key, as the app asks the rider to: offered.
          const agreed = await ride.instance
            .hostedSettings()
            ?.recordConsent(caller, { endpoint: HOSTED.origin });
          expect(agreed?.ok).toBe(true);
          expect(await tactics.status(caller)).toMatchObject({
            offered: true,
            hosted: true,
            modelAddress: HOSTED.origin,
          });
        } finally {
          await ride.model.close();
        }
      },
    );

    it('offers it to the key’s holder on their own consent to the service, which is never the shared key’s (#4075)', async () => {
      const ride = await hostedRide({ allowance: MINUTES, share: true, athleteId: OPERATOR });
      try {
        expect(await ride.tactics.status(ride.caller)).toMatchObject({
          offered: true,
          hosted: true,
          modelAddress: HOSTED.origin,
        });
      } finally {
        await ride.model.close();
      }
    });

    it.each([
      ['the key’s holder, on their own consent to another service', OPERATOR],
      ['a rider, on a consent given to the shared key at an old origin', RIDER],
    ] as const)('offers nothing to %s (#4106)', async (_, athleteId) => {
      const ride = await hostedRide({
        allowance: MINUTES,
        share: true,
        athleteId,
        consentOrigin: 'https://old-models.example',
      });
      try {
        expect(await ride.tactics.status(ride.caller)).toMatchObject({
          offered: false,
          hosted: false,
          modelAddress: null,
        });
        expect(await ride.tactics.decide(ride.caller, { input: TACTICS_INPUT })).toEqual({
          ok: false,
          code: 'local_unavailable',
        });
        expect(ride.bodies).toStrictEqual([]);
      } finally {
        await ride.model.close();
      }
    });

    it('offers nothing to a rider who has not agreed to the service, though Share mode and the minutes are on', async () => {
      const ride = await hostedRide({ allowance: MINUTES, share: true, serviceConsent: false });
      try {
        expect(await ride.tactics.status(ride.caller)).toMatchObject({
          offered: false,
          hosted: false,
        });
        expect(await ride.tactics.decide(ride.caller, { input: TACTICS_INPUT })).toEqual({
          ok: false,
          code: 'local_unavailable',
        });
        expect(ride.bodies).toStrictEqual([]);
      } finally {
        await ride.model.close();
      }
    });

    it.each([
      ['a rider with a key of their own', { allowance: MINUTES, share: true, ownKey: true }],
      ['the hosted model turned off', { allowance: MINUTES, share: true, hostedOff: true }],
    ] as const)('offers nothing with %s, and counts no minute', async (_, options) => {
      const ride = await hostedRide(options);
      try {
        expect(await ride.tactics.status(ride.caller)).toMatchObject({
          offered: false,
          hosted: false,
          modelAddress: null,
        });
        expect(await ride.tactics.decide(ride.caller, { input: TACTICS_INPUT })).toEqual({
          ok: false,
          code: 'local_unavailable',
        });
        expect(ride.bodies).toStrictEqual([]);
        expect(await ride.metered()).toMatchObject({
          month: { reserved: 0, spent: 0 },
          usage: { rideMinutes: 0 },
        });
      } finally {
        await ride.model.close();
      }
    });

    it.each([
      ['Share mode off', { allowance: MINUTES, share: false }],
      ['no minutes set', { allowance: ALLOWANCE, share: true }],
    ] as const)(
      'is unchanged with %s: no hosted model plays the bots, and nothing is sent',
      async (_, options) => {
        const ride = await hostedRide(options);
        try {
          expect(await ride.tactics.status(ride.caller)).toMatchObject({
            offered: false,
            hosted: false,
            modelAddress: null,
          });
          expect(await ride.tactics.decide(ride.caller, { input: TACTICS_INPUT })).toEqual({
            ok: false,
            code: 'local_unavailable',
          });
          expect(ride.bodies).toStrictEqual([]);
          expect((await ride.metered()).month).toEqual({ reserved: 0, spent: 0 });
        } finally {
          await ride.model.close();
        }
      },
    );
  });
});

describe('voice on Discord, as the running instance starts it (#874)', () => {
  it('is off — no voice at all, no request, no line — unless the operator configured a bot', async () => {
    const discord = fakeDiscord();
    const path = join(await freshDirectory(), 'instance.sqlite');
    await migrateForDeploy(path);
    const { instance, lines } = await start(path, {}, { voice: { discordFetch: discord.fetch } });
    await instance.opened;
    await instance.voiceReady;
    expect(instance.voice()).toBeUndefined();
    expect(discord.requests).toEqual([]);
    expect(lines.some((line) => line.includes('"voice'))).toBe(false);
  });

  it('configured: asks Discord about the server, says voice is on, sweeps what an earlier run left — and never logs the token', async () => {
    const discord = fakeDiscord();
    const leftover = discord.addChannel({ name: 'oyl-ride-0123456789ab', type: 2 });
    const general = discord.addChannel({ name: 'General', type: 2 });
    const path = join(await freshDirectory(), 'instance.sqlite');
    await migrateForDeploy(path);
    const { instance, lines } = await start(
      path,
      { discord: { botToken: TEST_BOT_TOKEN, guildId: TEST_GUILD_ID } },
      { voice: { discordFetch: discord.fetch } },
    );
    await instance.opened;
    await instance.voiceReady;
    expect(discord.channels.has(leftover.id)).toBe(false);
    expect(discord.channels.has(general.id)).toBe(true);
    const said = lines.map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(said).toContainEqual({ event: 'voice', state: 'on' });
    expect(said).toContainEqual({ event: 'voice-swept', deleted: 1 });
    // Its token went to Discord, in the header, and nowhere else.
    expect(discord.requests[0]?.headers.authorization).toBe(`Bot ${TEST_BOT_TOKEN}`);
    expect(discord.requests[0]?.headers['user-agent']).toContain('9.8.7');
    for (const line of lines) expect(line).not.toContain(TEST_BOT_TOKEN);
    // And a room asked for voice is given a link that opens a channel Discord holds.
    const link = await instance.voice()?.inviteFor('a1b2c3d4e5f60718293a4b5c6d7e8f90', 4);
    expect(link).toMatch(/^https:\/\/discord\.gg\//);
    expect(discord.ourChannels()).toHaveLength(1);
  });

  it('takes the token from the file it is named by, and puts it in no log line, no error and no stored byte — #2146', async () => {
    const discord = fakeDiscord();
    const directory = await freshDirectory();
    const path = join(directory, 'instance.sqlite');
    await migrateForDeploy(path);
    // Where the deployment's secret store mounts it: beside the data, not in it.
    const secrets = await mkdtemp(join(tmpdir(), 'oyl-2146-secrets-'));
    const tokenPath = join(secrets, 'discord-bot-token');
    await writeFile(tokenPath, `${TEST_BOT_TOKEN}\n`, { mode: 0o600 });
    const read = readServerConfig(
      {
        discordBotTokenFile: readDiscordTokenFile(tokenPath, (named) =>
          readFileSync(named, 'utf8'),
        ),
        discordGuildId: TEST_GUILD_ID,
      },
      1,
    );
    if (!read.ok) throw new Error(read.problems.join(' '));
    const { instance, lines } = await start(
      path,
      { discord: read.config.discord },
      { voice: { discordFetch: discord.fetch } },
    );
    await instance.opened;
    await instance.voiceReady;
    expect(discord.requests[0]?.headers.authorization).toBe(`Bot ${TEST_BOT_TOKEN}`);
    // A request that fails with the token in its error, then one that works.
    discord.failNext(/^POST .*\/channels$/, {
      throws: new TypeError(`fetch failed for Bot ${TEST_BOT_TOKEN}`),
    });
    expect(
      await instance.voice()?.inviteFor('a1b2c3d4e5f60718293a4b5c6d7e8f90', 4),
    ).toBeUndefined();
    expect(await instance.voice()?.inviteFor('b1b2c3d4e5f60718293a4b5c6d7e8f90', 4)).toMatch(
      /^https:\/\/discord\.gg\//,
    );
    await running?.stop();
    running = undefined;

    expect(lines.some((line) => line.includes('"voice-failed"'))).toBe(true);
    for (const line of lines) expect(line).not.toContain(TEST_BOT_TOKEN);
    // Every byte the instance stored — the database, its WAL, the blobs.
    const stored = await filesUnder(directory);
    expect(stored.map((file) => file.slice(directory.length))).toContain('/instance.sqlite');
    for (const file of stored) {
      expect(readFileSync(file).includes(TEST_BOT_TOKEN), file).toBe(false);
    }
  });
});

/** Every file under `root`, at any depth. */
async function filesUnder(root: string): Promise<string[]> {
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name));
}

describe('a rider’s private room says its voice link in the welcome, and only there (#875)', () => {
  const VOICE_SERVER = { discord: { botToken: TEST_BOT_TOKEN, guildId: TEST_GUILD_ID } };

  async function post(url: string, path: string, token: string, body: unknown) {
    const response = await fetch(`${url}${path}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  }

  /** Discord was asked for an invite: the channel it is for was made. */
  const madeInvite = (request: SentRequest): boolean =>
    request.method === 'POST' && /^\/channels\/[0-9]+\/invites$/.test(request.path);

  async function welcomeOf(url: string, token: string, roomId: string) {
    const client = await joinRoom(wsUrl(url), roomId, await ticket(url, token, roomId));
    clients.push(client);
    await until(() => client.messages.length > 0, 'a welcome');
    const [first] = client.messages;
    if (first?.type !== 'welcome') throw new Error(`no welcome: ${JSON.stringify(first)}`);
    return first;
  }

  it('the welcome carries the link to the channel Discord holds for the room, the same for every rider', async () => {
    const discord = fakeDiscord();
    const path = join(await freshDirectory(), 'instance.sqlite');
    await migrateForDeploy(path);
    const { instance } = await start(path, VOICE_SERVER, {
      voice: { discordFetch: discord.fetch },
    });
    await instance.voiceReady;
    const ann = await signIn(instance.url, 'Ann');
    const bob = await signIn(instance.url, 'Bob');
    const made = await post(
      instance.url,
      '/v1/rooms',
      ann.sessionToken,
      roomBody({ kind: 'group' }),
    );
    expect(made.status).toBe(200);
    const roomId = made.body.roomId as string;
    expect(
      (await post(instance.url, '/v1/rooms/join', bob.sessionToken, { code: made.body.code }))
        .status,
    ).toBe(200);

    const annWelcome = await welcomeOf(instance.url, ann.sessionToken, roomId);
    const bobWelcome = await welcomeOf(instance.url, bob.sessionToken, roomId);
    const [invite] = [...discord.invites.values()];
    expect(discord.ourChannels().map((each) => each.name)).toEqual([
      `oyl-ride-${roomId.slice(0, 12)}`,
    ]);
    expect(annWelcome.voiceInvite).toBe(`https://discord.gg/${String(invite?.code)}`);
    expect(bobWelcome.voiceInvite).toBe(annWelcome.voiceInvite);
    // The room's capacity, not one invite per rider.
    expect(invite?.max_uses).toBe(50);
  });

  it('a socket refused at its hello is told no link', async () => {
    const discord = fakeDiscord();
    const path = join(await freshDirectory(), 'instance.sqlite');
    await migrateForDeploy(path);
    const { instance } = await start(path, VOICE_SERVER, {
      voice: { discordFetch: discord.fetch },
    });
    await instance.voiceReady;
    const ann = await signIn(instance.url, 'Ann');
    const made = await post(
      instance.url,
      '/v1/rooms',
      ann.sessionToken,
      roomBody({ kind: 'group' }),
    );
    const roomId = made.body.roomId as string;
    const stranger = await joinRoom(wsUrl(instance.url), roomId, 'not-a-ticket');
    clients.push(stranger);
    await until(() => stranger.messages.length > 0, 'a refusal');
    expect(stranger.messages).toEqual([{ type: 'refuse', reason: 'ticket-refused' }]);
  });

  it('a welcome sent before Discord answered has no link, and the next socket’s has it', async () => {
    const discord = fakeDiscord();
    let letDiscordAnswer = (): void => undefined;
    const held = new Promise<void>((resolve) => (letDiscordAnswer = resolve));
    const slowed = ((input: string | URL, init?: RequestInit) =>
      init?.method === 'POST'
        ? held.then(() => discord.fetch(input, init))
        : discord.fetch(input, init)) as typeof globalThis.fetch;
    const path = join(await freshDirectory(), 'instance.sqlite');
    await migrateForDeploy(path);
    const { instance } = await start(path, VOICE_SERVER, {
      voice: { discordFetch: slowed, voiceInviteWaitMs: 100 },
    });
    await instance.voiceReady;
    const ann = await signIn(instance.url, 'Ann');
    const made = await post(
      instance.url,
      '/v1/rooms',
      ann.sessionToken,
      roomBody({ kind: 'group' }),
    );
    const roomId = made.body.roomId as string;

    const early = await welcomeOf(instance.url, ann.sessionToken, roomId);
    expect(early).not.toHaveProperty('voiceInvite');
    letDiscordAnswer();
    await until(() => discord.invites.size === 1, 'the invite made');
    const later = await welcomeOf(instance.url, ann.sessionToken, roomId);
    expect(later.voiceInvite).toBe(`https://discord.gg/${String([...discord.invites.keys()][0])}`);
  });

  it('a room over between the lookup and its channel being made holds no channel, and its socket is told it ended', async () => {
    const discord = fakeDiscord();
    const path = join(await freshDirectory(), 'instance.sqlite');
    await migrateForDeploy(path);
    const { instance } = await start(path, VOICE_SERVER, {
      voice: { discordFetch: discord.fetch },
    });
    await instance.voiceReady;
    const voice = instance.voice();
    if (voice === undefined) throw new Error('no voice');
    const ann = await signIn(instance.url, 'Ann');
    const made = await post(
      instance.url,
      '/v1/rooms',
      ann.sessionToken,
      roomBody({ kind: 'group' }),
    );
    const roomId = made.body.roomId as string;
    // The room is over after the lookup read it open and before its channel
    // is asked for: its close commits, and the close of its voice finds
    // nothing held yet — `rooms.ts` §`over`, in that order.
    const inviteFor = voice.inviteFor.bind(voice);
    voice.inviteFor = async (id, riders) => {
      const other = openServingStore(path);
      try {
        expect(await other.closePrivateRoom(id, Math.floor(Date.now() / 1000))).toBe(true);
      } finally {
        await other.close();
      }
      await voice.close(id);
      return inviteFor(id, riders);
    };

    const client = await joinRoom(
      wsUrl(instance.url),
      roomId,
      await ticket(instance.url, ann.sessionToken, roomId),
    );
    clients.push(client);
    await until(() => client.messages.length > 0, 'an answer');
    // The sweep deletes every channel of ours that no room holds: one left
    // after it is one held for a room that is over.
    await voice.sweep();
    expect(discord.ourChannels()).toEqual([]);
    expect(client.messages).toEqual([{ type: 'refuse', reason: 'room-closed' }]);
  });

  it('a room over before its channel is made, whose socket stopped waiting for Discord, holds no channel and welcomes nobody (#2168)', async () => {
    const discord = fakeDiscord();
    let letDiscordAnswer = (): void => undefined;
    const held = new Promise<void>((resolve) => (letDiscordAnswer = resolve));
    const slowed = ((input: string | URL, init?: RequestInit) =>
      init?.method === 'POST'
        ? held.then(() => discord.fetch(input, init))
        : discord.fetch(input, init)) as typeof globalThis.fetch;
    const path = join(await freshDirectory(), 'instance.sqlite');
    await migrateForDeploy(path);
    const { instance } = await start(path, VOICE_SERVER, {
      voice: { discordFetch: slowed, voiceInviteWaitMs: 100 },
    });
    await instance.voiceReady;
    const voice = instance.voice();
    if (voice === undefined) throw new Error('no voice');
    const ann = await signIn(instance.url, 'Ann');
    const made = await post(
      instance.url,
      '/v1/rooms',
      ann.sessionToken,
      roomBody({ kind: 'group' }),
    );
    const roomId = made.body.roomId as string;
    // As above — the room is over, and its voice closed with nothing held,
    // before its channel is asked for — but Discord answers only after the
    // socket's wait has given up: the order where the wait times out first.
    const inviteFor = voice.inviteFor.bind(voice);
    voice.inviteFor = async (id, riders) => {
      const other = openServingStore(path);
      try {
        expect(await other.closePrivateRoom(id, Math.floor(Date.now() / 1000))).toBe(true);
      } finally {
        await other.close();
      }
      await voice.close(id);
      return inviteFor(id, riders);
    };

    const client = await joinRoom(
      wsUrl(instance.url),
      roomId,
      await ticket(instance.url, ann.sessionToken, roomId),
    );
    clients.push(client);
    await until(() => client.messages.length > 0, 'an answer');
    expect(client.messages).toEqual([{ type: 'refuse', reason: 'room-closed' }]);

    letDiscordAnswer();
    await until(() => discord.requests.some(madeInvite), 'the late channel made');
    // Nobody waits for this channel now: unless the lookup closes it, it is
    // held for good, and the sweep skips a held channel.
    await until(() => discord.ourChannels().length === 0, 'the late channel deleted', 2000);
    expect(voice.rooms()).toEqual([]);
  });

  it('a room whose read after Discord answered failed holds no channel (#2168)', async () => {
    const discord = fakeDiscord();
    const path = join(await freshDirectory(), 'instance.sqlite');
    await migrateForDeploy(path);
    const { instance } = await start(path, VOICE_SERVER, {
      voice: { discordFetch: discord.fetch },
    });
    await instance.voiceReady;
    const voice = instance.voice();
    if (voice === undefined) throw new Error('no voice');
    const ann = await signIn(instance.url, 'Ann');
    const made = await post(
      instance.url,
      '/v1/rooms',
      ann.sessionToken,
      roomBody({ kind: 'group' }),
    );
    const roomId = made.body.roomId as string;
    const roomTicket = await ticket(instance.url, ann.sessionToken, roomId);
    // The channel is made, and then the room cannot be read: its table is
    // out of reach until the test puts it back.
    const database = openDatabase(path);
    const inviteFor = voice.inviteFor.bind(voice);
    voice.inviteFor = async (id, riders) => {
      const link = await inviteFor(id, riders);
      database.exec('ALTER TABLE private_room RENAME TO private_room_away');
      return link;
    };
    try {
      await expect(joinRoom(wsUrl(instance.url), roomId, roomTicket)).rejects.toThrow(
        'upgrade answered 500',
      );
      expect(discord.requests.filter(madeInvite)).toHaveLength(1);
      expect(voice.rooms()).toEqual([]);
      expect(discord.ourChannels()).toEqual([]);
    } finally {
      database.exec('ALTER TABLE private_room_away RENAME TO private_room');
      database.close();
    }
  });

  it('a room the operator opened is offered no voice: no link, no channel Discord holds', async () => {
    // A room id of the shape the voice module accepts, or it would refuse for that reason.
    const OPERATOR_ROOM = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
    const discord = fakeDiscord();
    const path = join(await freshDirectory(), 'instance.sqlite');
    await migrateForDeploy(path);
    expect(
      cli(
        path,
        'room-open',
        OPERATOR_ROOM,
        '--kind',
        'ride',
        '--length',
        '10000',
        '--countdown',
        '0',
      ).status,
    ).toBe(0);
    const { instance } = await start(path, VOICE_SERVER, {
      voice: { discordFetch: discord.fetch },
    });
    await instance.voiceReady;
    const ann = await signIn(instance.url, 'Ann');
    const welcome = await welcomeOf(instance.url, ann.sessionToken, OPERATOR_ROOM);
    expect(welcome).not.toHaveProperty('voiceInvite');
    // Nothing would ever close such a channel, so none may be made.
    expect(discord.ourChannels()).toEqual([]);
    expect(discord.invites.size).toBe(0);
  });

  it('an instance with no bot says no link, and asks Discord nothing', async () => {
    const discord = fakeDiscord();
    const path = join(await freshDirectory(), 'instance.sqlite');
    await migrateForDeploy(path);
    const { instance } = await start(path, {}, { voice: { discordFetch: discord.fetch } });
    await instance.opened;
    const ann = await signIn(instance.url, 'Ann');
    const made = await post(
      instance.url,
      '/v1/rooms',
      ann.sessionToken,
      roomBody({ kind: 'group' }),
    );
    const welcome = await welcomeOf(instance.url, ann.sessionToken, made.body.roomId as string);
    expect(welcome).not.toHaveProperty('voiceInvite');
    expect(discord.requests).toEqual([]);
  });
});

describe('a removal and a ban reach the room’s Discord voice (#876)', () => {
  const VOICE_SERVER = { discord: { botToken: TEST_BOT_TOKEN, guildId: TEST_GUILD_ID } };

  async function post(url: string, path: string, token: string, body: unknown) {
    const response = await fetch(`${url}${path}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    const text = await response.text();
    return {
      status: response.status,
      body: (text === '' ? {} : JSON.parse(text)) as Record<string, unknown>,
    };
  }

  /** A rider signed in with `device`: the owner's, where the operator named its key. */
  async function signInWith(url: string, device: Awaited<ReturnType<typeof testDevice>>) {
    const challenge = (await (
      await fetch(`${url}/v1/auth/challenge`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ publicKey: device.publicKey }),
      })
    ).json()) as { nonce: string };
    return (await (
      await fetch(`${url}/v1/auth/session`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          ...(await device.statement(challenge.nonce)),
          displayName: 'Owner',
        }),
      })
    ).json()) as { sessionToken: string; athleteId: string };
  }

  async function seated(url: string, token: string, roomId: string): Promise<RoomClient> {
    const client = await joinRoom(wsUrl(url), roomId, await ticket(url, token, roomId));
    clients.push(client);
    await until(() => client.messages.some((m) => m.type === 'welcome'), 'a welcome');
    return client;
  }

  const welcomeOf = (client: RoomClient) => {
    const welcome = client.messages.find((m) => m.type === 'welcome');
    if (welcome?.type !== 'welcome') throw new Error('no welcome');
    return welcome;
  };

  const voiceMessages = (client: RoomClient) => client.messages.filter((m) => m.type === 'voice');

  async function logOf(path: string) {
    const store = await openSqlStore(path);
    try {
      return await store.listModerationLogPage(undefined, 100);
    } finally {
      await store.close();
    }
  }

  it('a host removes a rider: the channel is replaced, the riders who stay are told the new link, the removed rider is not, and the log says so', async () => {
    const discord = fakeDiscord();
    const path = join(await freshDirectory(), 'instance.sqlite');
    await migrateForDeploy(path);
    const { instance } = await start(path, VOICE_SERVER, {
      voice: { discordFetch: discord.fetch },
    });
    await instance.voiceReady;
    const ann = await signIn(instance.url, 'Ann');
    const bob = await signIn(instance.url, 'Bob');
    const cat = await signIn(instance.url, 'Cat');
    const made = await post(
      instance.url,
      '/v1/rooms',
      ann.sessionToken,
      roomBody({ kind: 'group' }),
    );
    const roomId = made.body.roomId as string;
    for (const rider of [bob, cat]) {
      expect(
        (await post(instance.url, '/v1/rooms/join', rider.sessionToken, { code: made.body.code }))
          .status,
      ).toBe(200);
    }
    const annSocket = await seated(instance.url, ann.sessionToken, roomId);
    const bobSocket = await seated(instance.url, bob.sessionToken, roomId);
    const catSocket = await seated(instance.url, cat.sessionToken, roomId);
    const first = welcomeOf(annSocket).voiceInvite;
    const firstChannel = discord.ourChannels()[0]?.id;
    expect(first).toBeDefined();

    const removed = await post(instance.url, `/v1/rooms/${roomId}/remove`, ann.sessionToken, {
      riderId: welcomeOf(bobSocket).riderId,
      reason: 'Abusive in the room',
    });
    expect(removed.status).toBe(200);
    await until(
      () => voiceMessages(annSocket).length > 0 && voiceMessages(catSocket).length > 0,
      'the new link',
    );

    // Discord: the channel Bob may be in is gone; one new one.
    expect(discord.channels.has(firstChannel ?? '')).toBe(false);
    expect(discord.ourChannels()).toHaveLength(1);
    const newer = `https://discord.gg/${String([...discord.invites.keys()][0])}`;
    expect(newer).not.toBe(first);
    expect(voiceMessages(annSocket)).toEqual([{ type: 'voice', voiceInvite: newer }]);
    expect(voiceMessages(catSocket)).toEqual([{ type: 'voice', voiceInvite: newer }]);
    // Bob is out of the room, and was told nothing.
    await bobSocket.closed;
    expect(voiceMessages(bobSocket)).toEqual([]);
    // The log: the removal, then what was done to voice, naming it.
    const log = await logOf(path);
    const removal = log.find((entry) => entry.action === 'host_remove_from_room');
    const voice = log.find((entry) => entry.action === 'rotate_voice');
    expect(removal?.id).toBe(removed.body.logId);
    expect(voice).toMatchObject({
      actorAthleteId: ann.athleteId,
      targetAthleteId: bob.athleteId,
      reason: expect.stringContaining(`after log entry ${String(removed.body.logId)}`) as unknown,
    });
    expect((voice?.id ?? 0) > (removal?.id ?? 0)).toBe(true);
  });

  it('a moderator suspends a rider who is still connected: the channel is replaced and she is not told the new link', async () => {
    const discord = fakeDiscord();
    const ownerDevice = await testDevice();
    const path = join(await freshDirectory(), 'instance.sqlite');
    await migrateForDeploy(path);
    const { instance } = await start(path, VOICE_SERVER, {
      voice: { discordFetch: discord.fetch },
      config: { moderators: { owner: ownerDevice.publicKey } },
    });
    await instance.voiceReady;
    const owner = await signInWith(instance.url, ownerDevice);
    const ann = await signIn(instance.url, 'Ann');
    const cat = await signIn(instance.url, 'Cat');
    const made = await post(
      instance.url,
      '/v1/rooms',
      ann.sessionToken,
      roomBody({ kind: 'group' }),
    );
    const roomId = made.body.roomId as string;
    expect(
      (await post(instance.url, '/v1/rooms/join', cat.sessionToken, { code: made.body.code }))
        .status,
    ).toBe(200);
    const annSocket = await seated(instance.url, ann.sessionToken, roomId);
    const catSocket = await seated(instance.url, cat.sessionToken, roomId);

    const suspended = await post(
      instance.url,
      `/v1/moderation/athletes/${cat.athleteId}/suspend`,
      owner.sessionToken,
      { reason: 'Repeated abuse', statement: TEST_STATEMENT },
    );
    expect(suspended.status).toBe(200);
    await until(() => voiceMessages(annSocket).length > 0, 'the new link');
    const newer = `https://discord.gg/${String([...discord.invites.keys()][0])}`;
    expect(voiceMessages(annSocket)).toEqual([{ type: 'voice', voiceInvite: newer }]);
    expect(newer).not.toBe(welcomeOf(catSocket).voiceInvite);
    // A ban closes no socket: Cat is still connected, and is not told.
    expect(voiceMessages(catSocket)).toEqual([]);
    const voice = (await logOf(path)).find((entry) => entry.action === 'rotate_voice');
    expect(voice).toMatchObject({
      actorAthleteId: owner.athleteId,
      targetAthleteId: cat.athleteId,
      reason: expect.stringContaining(`after log entry ${String(suspended.body.logId)}`) as unknown,
    });
  });
});
