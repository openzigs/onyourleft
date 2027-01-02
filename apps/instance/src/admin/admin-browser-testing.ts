// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **A real instance for the admin passkeys' browser gate** (#2642):
 * `apps/web/browser/admin-passkeys.browser.spec.ts` starts it in the spec's
 * own Node process — the production `startInstance`, its Node listener, a
 * SQLite file, `OYL_INSTANCE_ADMIN_PAGES=on` — at `http://localhost:<port>`,
 * which is a secure context, so Chromium runs a WebAuthn ceremony against it
 * with its virtual authenticator. `restart` stops it and starts a new one on
 * the SAME file and the SAME port: the same origin, so the same RP ID and
 * the same passkeys.
 *
 * Test support, never shipped: nothing under `src/` imports it, and the spec
 * imports it by a computed path (`docs/agents/browser-gate.md`).
 */

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { startInstance, type StartedInstance } from '../instance.ts';
import { heldLoopbackPort, testConfig } from '../instance-testing.ts';
import { secretBytes } from '../keys/instance-keys-testing.ts';
import { adminCode, adminPasskeysConfirm } from '../operator/commands.ts';
import { readServerConfig } from '../server-config.ts';
import { openSqlStore } from '../store/open-sql-store.ts';
import { openDatabase } from '../store/node-sqlite.ts';
import { migrateForDeploy } from '../store/serving.ts';
import type { Athlete } from '../store/sql-store.ts';
import type { JoinedBy } from '../store/rider-admin.ts';
import { registrationFixture } from '../store/testing/index.ts';

/** The owner's account, as a sign-in from the app would have made it. */
const OWNER = 'admin-browser-owner';

export interface AdminBrowserInstance {
  /** `http://localhost:<port>`: where the browser opens the pages first. */
  readonly origin: string;
  /** `operator admin-code`, as the CLI runs it, on this instance's file. */
  mint(): Promise<string>;
  /** The address `operator admin-code` prints: only with `loopback`. */
  open(): Promise<string>;
  /** Every session's passkey last answered 15 minutes longer ago than it did (#5122). */
  letReadCheckLapse(): void;
  /** `operator admin-passkeys confirm`, as the CLI runs it. */
  confirm(id: string): Promise<void>;
  /** The passkeys the file holds, read on a store of its own. */
  passkeys(): Promise<readonly { readonly id: string; readonly algorithm: string }[]>;
  /** How many admin sessions the file holds, read on a store of its own. */
  sessions(): Promise<number>;
  /** Whether the analysis settings row lets other riders use the local model (#2648), read on a store of its own. */
  othersLocal(): Promise<boolean | null | undefined>;
  /** Stop, and start a new instance over the same file at the same origin. */
  restart(): Promise<void>;
  close(): Promise<void>;
}

/**
 * `loopback` is the listener for the server machine beside it (#5122): `origin`
 * is then `http://localhost:<its port>`, where the pages only say where they
 * are, and `open()` the address `operator admin-code` prints. Such an instance
 * is not restarted: its port is its own.
 */
export async function startAdminInstance({
  loopback = false,
  riders = [],
  entries = '',
}: {
  readonly loopback?: boolean;
  /** SQL run on the file before the instance starts: entries of its two logs (#5123). */
  readonly entries?: string;
  /** Made-up accounts beside the owner's; with any, the pages about riders are switched on (#5119). */
  readonly riders?: readonly (Athlete & {
    readonly joinedBy?: JoinedBy;
    readonly adultConfirmedAt?: number;
    /** A recovery address, confirmed. */
    readonly email?: string;
    /** A hosted model key of their own, and the consent to its service. */
    readonly ownService?: true;
    /** A second device, with no session, so that one may be revoked. */
    readonly secondDevice?: true;
  })[];
} = {}): Promise<AdminBrowserInstance> {
  const directory = await mkdtemp(join(tmpdir(), 'oyl-admin-browser-'));
  const path = join(directory, 'instance.sqlite');
  const paths = { database: path, blobs: join(directory, 'blobs') };
  await migrateForDeploy(path);
  const store = await openSqlStore(path);
  await store.registerAthlete(registrationFixture(OWNER));
  for (const rider of riders) {
    const { joinedBy, adultConfirmedAt, ...athlete } = rider;
    await store.registerAthlete({
      ...registrationFixture(athlete.id),
      athlete,
      ...(joinedBy === undefined ? {} : { joinedBy }),
      ...(adultConfirmedAt === undefined ? {} : { adultConfirmedAt }),
    });
  }
  await store.close();
  const file = openDatabase(path);
  try {
    file.exec(entries);
    for (const { id, email, ownService, secondDevice } of riders) {
      if (secondDevice === true) {
        file
          .prepare('insert into device_key (public_key, athlete_id, added_at) values (?, ?, ?)')
          .run('5ec0dde1'.repeat(8), id, 1_790_000_000);
      }
      if (ownService === true) {
        file.exec(
          `insert into athlete_hosted_key (athlete_id, url, model, iv, ciphertext, set_at) values ('${id}', 'https://service.example/v1', 'm', x'00', x'00', 1);
           insert into athlete_hosted_consent (athlete_id, origin, recorded_at) values ('${id}', 'https://service.example', 1790000000)`,
        );
      }
      if (email === undefined) continue;
      file
        .prepare('insert into recovery_email (athlete_id, address, confirmed_at) values (?, ?, 1)')
        .run(id, email);
    }
  } finally {
    file.close();
  }
  // The origin names a port held for the whole test, across the restart: the
  // instance listens on 0 behind it (#3939).
  const held = await heldLoopbackPort();
  const mainOrigin = `http://localhost:${String(held.port)}`;
  const read = readServerConfig(
    {
      database: path,
      origin: mainOrigin,
      roomWorkers: '1',
      adminPages: 'on',
      ...(loopback ? { adminLoopbackPort: '1' } : {}),
      ...(riders.length > 0 ? { adminRiderPages: 'on' } : {}),
    },
    1,
  );
  if (!read.ok) throw new Error(read.problems.join(' '));
  const server = {
    ...read.config,
    blobsPath: paths.blobs,
    secretKey: secretBytes(7),
    ...(loopback ? { adminLoopbackPort: 0 } : {}),
  };

  const start = async (): Promise<StartedInstance> => {
    const started = await startInstance({
      config: testConfig({
        moderators: { owner: registrationFixture(OWNER).key.publicKey },
      }),
      server,
      version: '9.8.7',
      notices: 'notices',
      log: () => undefined,
      migrationPollMs: 50,
    });
    held.forwardTo(started.url);
    return started;
  };
  let running = await start();
  await running.opened;
  await running.keysMaintained;
  const loopbackPort =
    running.adminLoopback === undefined ? undefined : new URL(running.adminLoopback.url).port;
  const origin = loopbackPort === undefined ? mainOrigin : `http://localhost:${loopbackPort}`;

  const reading = async <T>(
    read: (opened: Awaited<ReturnType<typeof openSqlStore>>) => Promise<T>,
  ) => {
    const fresh = await openSqlStore(path);
    try {
      return await read(fresh);
    } finally {
      await fresh.close();
    }
  };

  return {
    origin,
    mint: async () => (await adminCode(paths)).code,
    open: async () => {
      const { open } = await adminCode(paths, undefined, { port: loopbackPort });
      if (open === undefined) throw new Error('admin-code printed no address');
      return open;
    },
    letReadCheckLapse: () => {
      const database = openDatabase(path);
      try {
        database.exec(
          'update admin_session set passkey_answered_at = passkey_answered_at - 15 * 60',
        );
      } finally {
        database.close();
      }
    },
    confirm: async (id) => {
      await adminPasskeysConfirm(paths, id);
    },
    passkeys: () =>
      reading(async (opened) =>
        (await opened.listAdminPasskeys()).map(({ id, algorithm }) => ({ id, algorithm })),
      ),
    othersLocal: () => reading(async (opened) => (await opened.getAnalysisSetting())?.othersLocal),
    sessions: () => {
      const database = openDatabase(path);
      try {
        const counted = database.prepare('select count(*) as n from admin_session').get();
        return Promise.resolve((counted as { n: number }).n);
      } finally {
        database.close();
      }
    },
    restart: async () => {
      await running.stop();
      running = await start();
      await running.opened;
    },
    close: async () => {
      await running.stop();
      await held.close();
      await rm(directory, { recursive: true, force: true });
    },
  };
}
