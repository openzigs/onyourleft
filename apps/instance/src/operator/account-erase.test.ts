// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * `account-erase` (#1802): one rider's account, erased when the recovery code
 * they emailed matches it — run as an operator runs it, `node
 * src/operator/cli.ts account-erase` in a child process with the code on
 * standard input, beside a RUNNING instance whose files and rooms' routes are
 * on disk where the command finds them.
 *
 * The erasure is read back through the paths a rider's own erasure is tested
 * by: every athlete-scoped table the SCHEMA has (`sync/account.test.ts`), the
 * object store, the session, and a room the rider made — its row closed, its
 * route gone, nobody handed it or let in (`rooms/rooms.test.ts`). The other
 * riders' rows, files and rooms are read back unchanged.
 */

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { toHex } from '@onyourleft/domain';

import type { IdentityInstance } from '../auth/identity-testing.ts';
import { sha256Hex } from '../auth/crypto.ts';
import { createDiskBlobStore } from '../blob/disk-blob-store.ts';
import { madeRoom, ROOM_GPX } from '../rooms/rooms-testing.ts';
import { flagReason } from '../moderation/moderation.ts';
import { openDatabase } from '../store/node-sqlite.ts';
import { openServingStore } from '../store/serving.ts';
import { sha256Bytes } from '../sync/sync.ts';
import { authorised, corpusFile, syncWorld, uploadBody } from '../sync/sync-testing.ts';
import { runCommand } from './run.ts';

const INSTANCE = fileURLToPath(new URL('../..', import.meta.url));
const CLI = fileURLToPath(new URL('./cli.ts', import.meta.url));
const FILES = ['nominal-outdoor-ride.fit', 'nominal-ride.gpx', 'nominal-ride.tcx'] as const;
/**
 * The longest one run of the command may take (#2568, #1688): below the
 * case's 5 s default, so a child that hangs is killed rather than left
 * running after Vitest gives up on the case. One run takes 0.2 s locally.
 */
const CHILD_WAIT_MS = 4_000;

let world: IdentityInstance | undefined;
let directory: string | undefined;
afterEach(async () => {
  await world?.close();
  world = undefined;
  if (directory !== undefined) await rm(directory, { recursive: true, force: true });
  directory = undefined;
});

interface Data {
  readonly database: string;
  readonly blobs: string;
}

/**
 * The command in a child process, the code on its standard input. Not
 * `spawnSync`: the instance it runs beside is in THIS process, and must go on
 * serving while the command writes.
 */
function run(data: Data, input: string, ...args: string[]) {
  return new Promise<{
    status: number | null;
    stdout: string;
    stderr: string;
    report: Record<string, unknown>;
  }>((resolve, reject) => {
    const child = spawn(process.execPath, [CLI, ...args], {
      cwd: INSTANCE,
      env: {
        ...process.env,
        OYL_INSTANCE_DATABASE: data.database,
        OYL_INSTANCE_BLOBS: data.blobs,
      },
      timeout: CHILD_WAIT_MS,
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => (stdout += chunk));
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => (stderr += chunk));
    child.on('error', reject);
    child.on('close', (status) => {
      const report =
        status === 0
          ? (JSON.parse(stdout.trim().split('\n').at(-1) ?? '{}') as Record<string, unknown>)
          : {};
      resolve({ status, stdout, stderr, report });
    });
    child.stdin.end(input);
  });
}

/**
 * The command in this process: `runCommand`, which `cli.ts` only calls with its
 * arguments, environment and standard input. A Node start is most of a spawned
 * run (#2568: 0.5–0.8 s under coverage on CI), so a case about how `run.ts`
 * reads its arguments spawns one form and runs the rest here.
 */
async function runHere(data: Data, input: string, ...args: string[]) {
  let output = '';
  const capture = (chunk: unknown): boolean => {
    output += String(chunk);
    return true;
  };
  const out = vi.spyOn(process.stdout, 'write').mockImplementation(capture);
  const err = vi.spyOn(process.stderr, 'write').mockImplementation(capture);
  try {
    const status = await runCommand(args, {
      database: data.database,
      blobs: data.blobs,
      readStandardInput: () => Promise.resolve(input),
    });
    return { status, output };
  } finally {
    out.mockRestore();
    err.mockRestore();
  }
}

/** Every table with a foreign key to `athlete`, and the athlete row: how many name `athleteId`. */
function athleteRows(path: string, athleteId: string): Record<string, number> {
  const database = openDatabase(path);
  try {
    const tables = (
      database
        .prepare(
          `SELECT DISTINCT m.name AS name FROM sqlite_schema AS m, pragma_foreign_key_list(m.name) AS f
           WHERE m.type = 'table' AND f."table" = 'athlete' ORDER BY m.name`,
        )
        .all() as { name: string }[]
    ).map((row) => row.name);
    const count = (query: string) => (database.prepare(query).get(athleteId) as { n: number }).n;
    return {
      athlete: count('SELECT count(*) AS n FROM athlete WHERE id = ?'),
      ...Object.fromEntries(
        tables.map((table) => [
          table,
          count(`SELECT count(*) AS n FROM "${table}" WHERE athlete_id = ?`),
        ]),
      ),
    };
  } finally {
    database.close();
  }
}

/**
 * Three riders on an instance whose synced files and rooms' routes are on
 * disk, under the blob directory the command is pointed at, as a running
 * instance keeps them (`instance.ts`). Anna syncs every corpus file and Ben
 * the first of them, the same bytes; Anna and Cara each make a room, which
 * Ben joins.
 */
async function populated() {
  directory = await mkdtemp(join(tmpdir(), 'oyl-instance-account-erase-'));
  const blobs = join(directory, 'blobs');
  const setup = await syncWorld(3, {
    blobStoreSeenBy: () => createDiskBlobStore(blobs),
    roomRoutesSeenBy: () => createDiskBlobStore(join(blobs, 'rooms')),
  });
  world = setup.world;
  const w = setup.world;
  const [anna, ben, cara] = setup.riders as [
    (typeof setup.riders)[number],
    (typeof setup.riders)[number],
    (typeof setup.riders)[number],
  ];
  const files: Record<string, string[]> = {};
  for (const [rider, names] of [
    [anna, FILES],
    [ben, FILES.slice(0, 1)],
  ] as const) {
    files[rider.athleteId] = [];
    for (const [index, name] of names.entries()) {
      const sent = await authorised(
        w,
        rider.token,
        'POST',
        '/v1/sync/records',
        await uploadBody(rider.device, corpusFile(name), `ride-${String(index)}`),
      );
      expect(sent.status, await sent.clone().text()).toBe(200);
      files[rider.athleteId]?.push(
        ((await sent.json()) as { contentSha256: string }).contentSha256,
      );
    }
  }
  const annasRoom = await madeRoom(w, anna.token, {
    kind: 'group',
    gpx: ROOM_GPX.replace('51.502000', '51.503000'),
  });
  const carasRoom = await madeRoom(w, cara.token);
  for (const code of [annasRoom.code, carasRoom.code]) {
    const joined = await w.call('POST', '/v1/rooms/join', { token: ben.token, body: { code } });
    expect(joined.status).toBe(200);
  }
  return {
    w,
    data: { database: w.path, blobs } satisfies Data,
    blobs: createDiskBlobStore(blobs),
    routes: createDiskBlobStore(join(blobs, 'rooms')),
    anna,
    ben,
    cara,
    annasFiles: files[anna.athleteId] ?? [],
    annasRoom,
    carasRoom,
  };
}

/**
 * Anna alone, with nothing synced and no room: for a refusal that reads none
 * of it (#2568: the whole of {@link populated} is a third of a case on CI).
 */
async function oneRider() {
  directory = await mkdtemp(join(tmpdir(), 'oyl-instance-account-erase-'));
  const blobs = join(directory, 'blobs');
  const setup = await syncWorld(1, { blobStoreSeenBy: () => createDiskBlobStore(blobs) });
  world = setup.world;
  const [anna] = setup.riders;
  if (anna === undefined) throw new Error('no rider');
  return { w: setup.world, data: { database: setup.world.path, blobs } satisfies Data, anna };
}

/** Every form of a code a report or a refusal could leak it in. */
function leaks(output: string, code: string): boolean {
  const bare = code.replace(/-/g, '');
  return [code, bare, code.toUpperCase(), bare.toUpperCase()].some((form) => output.includes(form));
}

describe('account-erase — one rider’s account, by the recovery code they emailed (#1802)', () => {
  it('says what it would erase and erases nothing without --confirm; with it, erases that account as the rider’s own erasure does, rooms included, and no one else’s', async () => {
    const { w, data, blobs, routes, anna, ben, cara, annasFiles, annasRoom, carasRoom } =
      await populated();
    const code = anna.recoveryCodes[3] as string;
    // As a rider might copy it into an email: upper case, spaces for hyphens.
    const typed = `  ${code.toUpperCase().replace(/-/g, ' ')}\n`;
    const shared = toHex(await sha256Bytes(corpusFile(FILES[0])));
    const before = Object.fromEntries(
      [anna, ben, cara].map((rider) => [rider.athleteId, athleteRows(w.path, rider.athleteId)]),
    );
    expect(before[anna.athleteId]?.activity_record).toBe(FILES.length);
    expect(before[anna.athleteId]?.athlete).toBe(1);
    // On disk where the command looks, or "gone afterwards" proves nothing.
    const annasAlone = annasFiles.filter((each) => each !== shared);
    expect(annasAlone).toHaveLength(FILES.length - 1);
    for (const key of [...annasAlone, shared]) expect(await blobs.has(key), key).toBe(true);
    expect(await routes.has(annasRoom.routeSha256)).toBe(true);

    const dry = await run(data, typed, 'account-erase');
    expect(dry.status, dry.stderr).toBe(0);
    expect(dry.report).toEqual({
      command: 'account-erase',
      athleteId: anna.athleteId,
      deviceKeys: 1,
      activities: FILES.length,
      openRoomsMade: 1,
      results: 0,
      erased: false,
      next: expect.stringMatching(/--confirm/) as unknown,
    });
    expect(leaks(dry.stdout + dry.stderr, code)).toBe(false);
    for (const rider of [anna, ben, cara]) {
      expect(athleteRows(w.path, rider.athleteId)).toEqual(before[rider.athleteId]);
    }
    expect((await authorised(w, anna.token, 'GET', '/v1/sync/manifest')).status).toBe(200);

    const erased = await run(data, typed, 'account-erase', '--confirm');
    expect(erased.status, erased.stderr).toBe(0);
    expect(erased.report).toEqual({
      command: 'account-erase',
      athleteId: anna.athleteId,
      deviceKeys: 1,
      activities: FILES.length,
      openRoomsMade: 1,
      results: 0,
      erased: true,
    });
    expect(leaks(erased.stdout + erased.stderr, code)).toBe(false);

    // Every athlete-scoped table the schema has is empty of Anna…
    const after = athleteRows(w.path, anna.athleteId);
    expect(Object.keys(after)).toContain('sync_item');
    expect(Object.entries(after).filter(([, n]) => n > 0)).toEqual([]);
    // …and the others' rows are as they were.
    for (const rider of [ben, cara]) {
      expect(athleteRows(w.path, rider.athleteId)).toEqual(before[rider.athleteId]);
    }
    // Her files are out of the object store, but one Ben also sent stays his.
    for (const key of annasAlone) {
      expect(await blobs.has(key), key).toBe(false);
    }
    expect(await blobs.has(shared)).toBe(true);
    expect((await authorised(w, ben.token, 'GET', `/v1/sync/files/${shared}`)).status).toBe(200);
    // Her session went with the account: the running instance signs her out.
    expect((await authorised(w, anna.token, 'GET', '/v1/sync/manifest')).status).toBe(401);

    // Her room is over: its route deleted, its member not handed it, nobody let in.
    expect(await routes.has(annasRoom.routeSha256)).toBe(false);
    await w.freshRead(async (store) => {
      expect((await store.getPrivateRoom(annasRoom.roomId))?.closedAt).not.toBeNull();
      expect((await store.getPrivateRoom(carasRoom.roomId))?.closedAt).toBeNull();
    });
    expect(
      (await w.call('GET', `/v1/rooms/${annasRoom.roomId}/route`, { token: ben.token })).status,
    ).toBe(404);
    expect(
      (
        await w.call('POST', '/v1/rooms/join', {
          token: cara.token,
          body: { code: annasRoom.code },
        })
      ).status,
    ).toBe(404);
    // Cara's room is untouched.
    expect(await routes.has(carasRoom.routeSha256)).toBe(true);
    expect(
      (await w.call('GET', `/v1/rooms/${carasRoom.roomId}/route`, { token: ben.token })).status,
    ).toBe(200);

    // The code went with the account: run again, it matches nothing.
    const again = await run(data, typed, 'account-erase', '--confirm');
    expect(again.status).toBe(1);
    expect(again.stderr).toMatch(/No account on this instance holds that recovery code/);
    expect(leaks(again.stdout + again.stderr, code)).toBe(false);
  });

  it('takes the figures out of a room’s report about that account, and again once a backup from before is restored (#5309)', async () => {
    const { w, data, anna } = await oneRider();
    const code = `${anna.recoveryCodes[0] as string}\n`;
    const flag = { durationSeconds: 5, ceilingWattsPerKilogram: 18 };
    const id = await w.freshRead((store) =>
      store.putReport({
        athleteId: null,
        targetAthleteId: anna.athleteId,
        reason: flagReason(flag),
        createdAt: 1_790_000_000,
        roomId: 'room-1',
        roomTick: 12,
        flag,
      }),
    );
    const report = async (database: string) => {
      const store = openServingStore(database);
      try {
        return await store.getReport(id);
      } finally {
        await store.close();
      }
    };
    const ERASED = {
      targetAthleteId: anna.athleteId,
      roomId: 'room-1',
      flag: null,
      reason: 'In a room: a plausibility flag',
    };
    const at = (name: string) => join(directory ?? '', name);
    const done = async (on: Data, ...args: string[]) => {
      const { status, output } = await runHere(on, code, ...args);
      expect(status, output).toBe(0);
    };
    const snapshotIn = async (name: string) => join(at(name), (await readdir(at(name)))[0] ?? '');

    await done(data, 'backup', at('before'));
    await done(data, 'account-erase', '--confirm');
    expect(await report(data.database)).toMatchObject(ERASED);
    await done(data, 'backup', at('after'));

    // From after the erasure: nothing comes back.
    const late = { database: at('late.sqlite'), blobs: at('late-blobs') };
    await done(late, 'restore', await snapshotIn('after'));
    expect(await report(late.database)).toMatchObject(ERASED);

    // From before it: the whole account is back, and erasing it again takes the figures with it.
    const early = { database: at('early.sqlite'), blobs: at('early-blobs') };
    await done(early, 'restore', await snapshotIn('before'));
    expect(athleteRows(early.database, anna.athleteId).athlete).toBe(1);
    expect((await report(early.database))?.flag).toEqual(flag);
    await done(early, 'account-erase', '--confirm');
    expect(await report(early.database)).toMatchObject(ERASED);
  });

  // One case per input (#2568): fourteen child processes in one case took
  // 6.3 s under coverage on CI (nightly 43413444621), past Vitest's 5 s
  // default. Each case is a fresh world and the same two runs of the command.
  type Rider = Awaited<ReturnType<typeof populated>>['anna'];
  const refusals: [
    string,
    (riders: { w: IdentityInstance; anna: Rider; ben: Rider }) => Promise<string>,
    RegExp,
  ][] = [
    ['nothing', () => Promise.resolve(''), /does not hold a recovery code/],
    ['words', () => Promise.resolve('please delete my account\n'), /does not hold a recovery code/],
    [
      'a letter no code has',
      () => Promise.resolve('abcd-efgh-jkmn-pqr0\n'),
      /does not hold a recovery code/,
    ],
    [
      'too short',
      () => Promise.resolve('abcd-efgh-jkmn\n'),
      // Both lengths named (#3799's review): every new code is 24, an earlier one 16.
      /does not hold a recovery code: twenty-four letters and digits, or sixteen for an older code/,
    ],
    [
      'two codes',
      ({ anna, ben }) =>
        Promise.resolve(`${anna.recoveryCodes[1] ?? ''}\n${ben.recoveryCodes[1] ?? ''}\n`),
      /does not hold a recovery code/,
    ],
    [
      'nobody’s code',
      () => Promise.resolve('abcd-efgh-jkmn-pqrs\n'),
      /No account on this instance holds/,
    ],
    [
      'a used code',
      async ({ w, anna }) => {
        const used = anna.recoveryCodes[0] as string;
        // Spent, as a recovery spends it: by its hash, read as the identity reads one.
        await w.freshRead((store) =>
          sha256Hex(used.replace(/-/g, '')).then((sha) => store.takeRecoveryCode(sha, 1)),
        );
        return `${used}\n`;
      },
      // Asking for another code is only for an operator who takes codes by
      // mail; the hosted instance's runbook takes none (#3982).
      /already used.*If you take recovery codes by mail.*vps-runbooks\.md §5/,
    ],
  ];
  it.each(refusals)(
    'erases nothing, and says why, for %s — and never prints it',
    async (what, inputOf, problem) => {
      const { w, data, anna, ben, cara } = await populated();
      const input = await inputOf({ w, anna, ben });
      const before = [anna, ben, cara].map((rider) => athleteRows(w.path, rider.athleteId));
      for (const confirm of [[], ['--confirm']]) {
        const refused = await run(data, input, 'account-erase', ...confirm);
        expect(refused.status, what).toBe(1);
        expect(refused.stderr, what).toMatch(problem);
        expect(refused.stderr, what).toMatch(/Nothing was erased/);
        for (const line of input.split('\n').filter((each) => each.trim() !== '')) {
          expect(leaks(refused.stdout + refused.stderr, line.trim()), what).toBe(false);
        }
      }
      expect([anna, ben, cara].map((rider) => athleteRows(w.path, rider.athleteId))).toEqual(
        before,
      );
    },
  );

  it('takes the code from standard input only: one on the command line is refused, never echoed, and erases nothing', async () => {
    const { w, data, anna } = await oneRider();
    const code = anna.recoveryCodes[2] as string;
    const before = athleteRows(w.path, anna.athleteId);
    // As an operator might type it, through `cli.ts`; the two other orders are
    // `run.ts`'s alone, so they run in this process (#2568).
    const spawned = await run(data, `${code}\n`, 'account-erase', code, '--confirm');
    const refusals = [
      { args: 'code --confirm', status: spawned.status, output: spawned.stdout + spawned.stderr },
      { args: 'code', ...(await runHere(data, `${code}\n`, 'account-erase', code)) },
      {
        args: '--confirm code',
        ...(await runHere(data, `${code}\n`, 'account-erase', '--confirm', code)),
      },
    ];
    for (const refused of refusals) {
      expect(refused.status, refused.args).toBe(1);
      expect(refused.output, refused.args).toMatch(/standard input, never from the command line/);
      expect(leaks(refused.output, code), refused.args).toBe(false);
    }
    expect(athleteRows(w.path, anna.athleteId)).toEqual(before);
  });

  it('names the hosted instance’s rule in its help line, before any lookup (#3982)', async () => {
    directory = await mkdtemp(join(tmpdir(), 'oyl-instance-account-erase-'));
    const data = { database: join(directory, 'instance.sqlite'), blobs: join(directory, 'blobs') };
    const help = await runHere(data, '', 'no-such-command');
    expect(help.status).toBe(2);
    expect(help.output).toMatch(
      /account-erase \[--confirm\][^\n]*never on the project's hosted instance: vps-runbooks\.md §5/,
    );
    expect(existsSync(data.database)).toBe(false);
  });

  it('refuses where there is no database, and creates none', async () => {
    directory = await mkdtemp(join(tmpdir(), 'oyl-instance-account-erase-'));
    const data = { database: join(directory, 'instance.sqlite'), blobs: join(directory, 'blobs') };
    const refused = await run(data, 'abcd-efgh-jkmn-pqrs\n', 'account-erase', '--confirm');
    expect(refused.status).toBe(1);
    expect(refused.stderr).toMatch(/There is no database here/);
    expect(existsSync(data.database)).toBe(false);
  });
});
