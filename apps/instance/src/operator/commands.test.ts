// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The operator's commands (#791, #807, #52), run as an operator runs them —
 * `node src/operator/cli.ts …` in a child process — against a real database
 * and a real blob directory. A backup is TAKEN while the store is open and
 * writing, RESTORED into a second, empty place, and the restored data read
 * back through the store on a fresh connection: a known activity record,
 * every row count and every blob.
 */

import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync } from 'node:fs';
import {
  chmod,
  cp,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { createDiskBlobStore } from '../blob/disk-blob-store.ts';
import { createRooms } from '../rooms/rooms.ts';
import { ROOM_GPX, roomBody } from '../rooms/rooms-testing.ts';
import { holdFile, openDatabase } from '../store/node-sqlite.ts';
import { openServingStore } from '../store/serving.ts';
import { ATHLETE_A, activityRecordFixture, seedWorld } from '../store/testing/index.ts';
import { backupLoop } from './commands.ts';
import { runCommand } from './run.ts';

const INSTANCE = fileURLToPath(new URL('../..', import.meta.url));
const CLI = fileURLToPath(new URL('./cli.ts', import.meta.url));
/** Cuts a restore short at a step it is told (#5164). */
const CUT = new URL('./restore-cut-testing.ts', import.meta.url).href;
/**
 * The longest one command's child process may take (#2568, #1688). Vitest
 * cannot interrupt a synchronous child, so this is what stops a hung one,
 * and it is below the case's 5 s default. One command takes about 0.2 s locally.
 */
const CHILD_WAIT_MS = 4_000;

let directory: string | undefined;
afterEach(async () => {
  if (directory !== undefined) await rm(directory, { recursive: true, force: true });
  directory = undefined;
});

function run(data: { database: string; blobs: string }, ...args: string[]) {
  const result = spawnSync(process.execPath, [CLI, ...args], {
    cwd: INSTANCE,
    encoding: 'utf8',
    env: { ...process.env, OYL_INSTANCE_DATABASE: data.database, OYL_INSTANCE_BLOBS: data.blobs },
    timeout: CHILD_WAIT_MS,
  });
  const report =
    result.status === 0
      ? (JSON.parse(result.stdout.trim().split('\n').at(-1) ?? '{}') as Record<string, unknown>)
      : {};
  return { status: result.status, stderr: result.stderr, report };
}

/**
 * `migrate` in this process, as set-up: `runCommand`, which `cli.ts` only
 * calls. A Node start is the slowest part of a run (#2568: about 0.2 s
 * locally, 0.5–0.8 s under coverage on CI); 'room-open' below still spawns
 * `migrate` as the operator runs it.
 */
async function migrated(data: { database: string; blobs: string }): Promise<void> {
  // It reports as JSON on stdout; keep that out of the run's output.
  const report = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
  try {
    expect(await runCommand(['migrate'], data)).toBe(0);
  } finally {
    report.mockRestore();
  }
}

/**
 * One command in this process, through `runCommand` as `cli.ts` calls it, with
 * the same answer as `run` (#4326). For the set-up and read-back steps around
 * a command whose own child process is what a case is about: each Node start
 * it saves is 0.5–0.8 s under coverage on CI, and four of them in one case
 * reached the 5 s limit under load.
 */
async function inProcess(data: { database: string; blobs: string }, ...args: string[]) {
  const out: string[] = [];
  const errors: string[] = [];
  const stdout = vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
    out.push(String(chunk));
    return true;
  });
  const stderr = vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
    errors.push(String(chunk));
    return true;
  });
  let status: number;
  try {
    status = await runCommand(args, data);
  } finally {
    stdout.mockRestore();
    stderr.mockRestore();
  }
  const report =
    status === 0
      ? (JSON.parse(out.join('').trim().split('\n').at(-1) ?? '{}') as Record<string, unknown>)
      : {};
  return { status, stderr: errors.join(''), report };
}

async function populated() {
  directory = await mkdtemp(join(tmpdir(), 'oyl-instance-operator-'));
  const live = {
    database: join(directory, 'live', 'instance.sqlite'),
    blobs: join(directory, 'live', 'blobs'),
  };
  await migrated(live);
  const store = openServingStore(live.database);
  await seedWorld(store);
  const blobs = createDiskBlobStore(live.blobs);
  const keys = [
    await blobs.put(new TextEncoder().encode('a FIT file')),
    await blobs.put(new TextEncoder().encode('a second FIT file')),
  ];
  return { directory, live, store, keys };
}

/**
 * A rollback journal SQLite would play back into the snapshot's database:
 * that of an unfinished transaction over a copy whose activities were all
 * renamed first, so it holds the renamed pages.
 */
async function leftoverJournal(root: string, snapshot: string): Promise<string> {
  const copy = join(root, 'journal-copy.sqlite');
  const journal = join(root, 'leftover-journal');
  await cp(join(snapshot, 'instance.sqlite'), copy);
  const database = openDatabase(copy);
  try {
    database.exec('PRAGMA journal_mode = DELETE');
    // Written as it goes, so the file is whole while the transaction is open.
    database.exec('PRAGMA synchronous = OFF');
    database.exec("update athlete set display_name = 'Not the snapshot'");
    database.exec('begin immediate');
    database.exec("update athlete set display_name = 'Never committed'");
    copyFileSync(`${copy}-journal`, journal);
    database.exec('rollback');
  } finally {
    database.close();
  }
  return journal;
}

/** Every athlete's name in the database at `path`, read on a connection of its own. */
function namesIn(path: string): unknown[] {
  const database = openDatabase(path);
  try {
    return database.prepare('select display_name from athlete order by id').all();
  } finally {
    database.close();
  }
}

/** A copy of a snapshot with one blob removed from it. */
async function withoutOneBlob(snapshot: string, copy: string): Promise<string> {
  await cp(snapshot, copy, { recursive: true });
  const blobs = (
    await readdir(join(copy, 'blobs', 'objects'), { recursive: true, withFileTypes: true })
  )
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name));
  await rm(blobs[0] ?? '');
  return copy;
}

describe('backup and a performed restore — #791 criterion 4, #52, #807', () => {
  it('takes an online snapshot while the store is open, restores it somewhere empty, and every row, blob and a known activity come back', async () => {
    const { directory: root, live, store, keys } = await populated();
    // The store is still open — and writes once more — while the backup runs.
    const backup = run(live, 'backup', join(root, 'backups'));
    await store.putActivityRecord(activityRecordFixture(ATHLETE_A, 'after-the-backup'));
    await store.close();
    expect(backup.status, backup.stderr).toBe(0);
    expect(backup.report).toMatchObject({ command: 'backup', blobs: 2 });

    const [snapshot] = await readdir(join(root, 'backups'));
    const second = {
      database: join(root, 'second-machine', 'instance.sqlite'),
      blobs: join(root, 'second-machine', 'blobs'),
    };
    const restored = run(second, 'restore', join(root, 'backups', snapshot ?? ''));
    expect(restored.status, restored.stderr).toBe(0);
    expect(restored.report).toMatchObject({ command: 'restore', integrity: true, blobs: 2 });
    expect(restored.report.rows).toEqual(backup.report.rows);
    expect(typeof restored.report.ms).toBe('number');

    // Read back through the store, on a fresh connection, as the instance would.
    const fresh = openServingStore(second.database);
    try {
      const known = activityRecordFixture(ATHLETE_A);
      const read = await fresh.getActivityRecord(ATHLETE_A, known.contentSha256);
      expect(read?.signedRecord).toEqual(known.signedRecord);
      // What was written after the snapshot is, rightly, not in it.
      const after = activityRecordFixture(ATHLETE_A, 'after-the-backup');
      expect(await fresh.getActivityRecord(ATHLETE_A, after.contentSha256)).toBeUndefined();
    } finally {
      await fresh.close();
    }
    const blobs = createDiskBlobStore(second.blobs);
    for (const key of keys) expect(await blobs.has(key)).toBe(true);
    // Every row the snapshot held, and the restore's own entry in the
    // operator log of the database it restored (#2602).
    const snapshotRows = backup.report.rows as Record<string, number>;
    expect(run(second, 'verify').report).toEqual({
      command: 'verify',
      integrity: true,
      rows: { ...snapshotRows, operator_log: (snapshotRows.operator_log ?? 0) + 1 },
      blobs: 2,
    });
    expect(backup.report.logged).toBe(true);
    expect(restored.report.logged).toBe(true);
    const log = openServingStore(second.database);
    try {
      expect((await log.listOperatorLogPage(undefined, 1))[0]).toMatchObject({
        source: 'cli',
        actorAthleteId: null,
        action: 'restore',
        detail: 'blobs=2,keys_not_rotated',
        outcome: 'done',
      });
    } finally {
      await log.close();
    }
  });

  it('restores a snapshot `backup-loop` made for the owner’s “back up now”, and a known activity comes back (#2606)', async () => {
    const { directory: root, live, store, keys } = await populated();
    const asked = await store.requestBackup(Math.floor(Date.now() / 1000));
    expect(asked.outcome).toBe('requested');
    // The backup service, until it has served the request; the store stays open.
    const stop = new AbortController();
    const served = await backupLoop(live, join(root, 'backups'), {
      intervalSeconds: 21_600,
      signal: stop.signal,
      wait: () => {
        stop.abort();
        return Promise.resolve();
      },
      report: () => undefined,
    });
    expect(served.runs).toBe(1);
    expect(await store.pendingBackupRequest()).toBeUndefined();
    expect((await store.listBackupRecords(1))[0]).toMatchObject({
      outcome: 'done',
      requested: true,
    });
    await store.close();

    const [snapshot] = await readdir(join(root, 'backups'));
    const second = {
      database: join(root, 'second-machine', 'instance.sqlite'),
      blobs: join(root, 'second-machine', 'blobs'),
    };
    const restored = run(second, 'restore', join(root, 'backups', snapshot ?? ''));
    expect(restored.status, restored.stderr).toBe(0);
    const fresh = openServingStore(second.database);
    try {
      const known = activityRecordFixture(ATHLETE_A);
      const read = await fresh.getActivityRecord(ATHLETE_A, known.contentSha256);
      expect(read?.signedRecord).toEqual(known.signedRecord);
      // The request this snapshot served does not wait in it (#2606 review L1).
      expect(await fresh.pendingBackupRequest()).toBeUndefined();
    } finally {
      await fresh.close();
    }
    const blobs = createDiskBlobStore(second.blobs);
    for (const key of keys) expect(await blobs.has(key)).toBe(true);
  });

  // Two cases, not one (#2568): six child processes in one case took 3.8 s
  // under coverage on CI (nightly 43466611146, EPYC 7763).
  it('refuses a restore over a database in place without --force, and restores with it', async () => {
    const { directory: root, live, store } = await populated();
    await store.close();
    expect(run(live, 'backup', join(root, 'backups')).status).toBe(0);
    const [snapshot] = await readdir(join(root, 'backups'));
    const path = join(root, 'backups', snapshot ?? '');
    const over = run(live, 'restore', path);
    expect(over.status).toBe(1);
    expect(over.stderr).toContain('--force');
    expect(run(live, 'restore', path, '--force').status).toBe(0);
  });

  it('refuses a snapshot that lost a blob, and one whose database was changed', async () => {
    const { directory: root, live, store } = await populated();
    await store.close();
    expect(run(live, 'backup', join(root, 'backups')).status).toBe(0);
    const [snapshot] = await readdir(join(root, 'backups'));
    const path = join(root, 'backups', snapshot ?? '');

    // A snapshot that lost a blob on the way (a copy cut short) restores
    // nothing it can vouch for: its counts no longer match its manifest.
    const lost = run(
      { database: join(root, 'short', 'instance.sqlite'), blobs: join(root, 'short', 'blobs') },
      'restore',
      await withoutOneBlob(path, join(root, 'short-snapshot')),
    );
    expect(lost.status).toBe(1);
    expect(lost.stderr).toContain('does not match its snapshot');

    await writeFile(join(path, 'instance.sqlite'), 'not the database the manifest describes');
    const empty = {
      database: join(root, 'empty', 'instance.sqlite'),
      blobs: join(root, 'empty', 'blobs'),
    };
    const tampered = run(empty, 'restore', path);
    expect(tampered.status).toBe(1);
    expect(existsSync(empty.database)).toBe(false);
  });

  it('keeps the newest N snapshots, and copies each to a second place — the off-box copy', async () => {
    const { directory: root, live, store } = await populated();
    await store.close();
    for (let i = 0; i < 3; i += 1) {
      const taken = run(
        live,
        'backup',
        join(root, 'on-box'),
        '--keep',
        '2',
        '--copy-to',
        join(root, 'usb'),
      );
      expect(taken.status, taken.stderr).toBe(0);
      await new Promise((done) => setTimeout(done, 5));
    }
    expect(await readdir(join(root, 'on-box'))).toHaveLength(2);
    expect(await readdir(join(root, 'usb'))).toEqual(await readdir(join(root, 'on-box')));
  });
});

/** Every file under `root`, by full path. */
async function filesUnder(root: string): Promise<string[]> {
  return (await readdir(root, { recursive: true, withFileTypes: true }))
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name));
}

/** The files among `files` whose bytes hold `text`. */
async function holding(files: readonly string[], text: string): Promise<string[]> {
  const found: string[] = [];
  for (const file of files) {
    if ((await readFile(file)).includes(text)) found.push(file);
  }
  return found;
}

describe('a room’s route is in no backup — #3731', () => {
  // A room's route is the creator's own file, real coordinates and all, kept
  // only while the room is open (#784, #948). The local snapshot is what the
  // off-box backup copies, so a route in it would outlive its room for as
  // long as the restic set keeps the snapshot.
  it('backs up an instance with an open room, and no file of the snapshot holds its route', async () => {
    const { directory: root, live, store } = await populated();
    // The rooms as `instance.ts` builds them: their routes in a blob store of
    // their own, under the blob directory's `rooms/`.
    const rooms = createRooms({
      store,
      routes: createDiskBlobStore(join(live.blobs, 'rooms')),
      nameFor: () => Promise.resolve(undefined),
      now: () => Date.now(),
    });
    const made = await rooms.create(
      {
        athleteId: ATHLETE_A,
        deviceKey: 'a'.repeat(64),
        tokenSha256: 'b'.repeat(64),
        standing: 'active',
      },
      roomBody(),
    );
    expect(made.ok, JSON.stringify(made)).toBe(true);
    // A coordinate from the route: on the live disk while the room is open…
    const coordinate = 'lat="51.501000"';
    expect(ROOM_GPX).toContain(coordinate);
    expect(await holding(await filesUnder(live.blobs), coordinate)).toHaveLength(1);

    const backup = run(live, 'backup', join(root, 'backups'));
    await store.close();
    expect(backup.status, backup.stderr).toBe(0);
    // …and in no file of the snapshot: not under the blobs, not in the database.
    const snapshot = await filesUnder(join(root, 'backups'));
    expect(snapshot.some((file) => file.endsWith(`${sep}instance.sqlite`))).toBe(true);
    expect(await holding(snapshot, coordinate)).toEqual([]);
    expect(snapshot.filter((file) => file.includes(`${sep}rooms${sep}`))).toEqual([]);
    // The synced files are all there: only the room's route is left out.
    expect(backup.report).toMatchObject({ command: 'backup', blobs: 2 });
  });
});

describe('a restore is checked before it replaces anything — #895 review N1, N2', () => {
  // One child process, the restore it is about (#4326): the backup and both
  // verifies run in this process. Four children took it past 5 s under CI
  // load. Run side by side, at a load average of about 30: four children took
  // 3.0–5.2 s and timed out twice in eight; one took 1.7–2.4 s.
  it('leaves the live data exactly as it was when the snapshot does not check out', async () => {
    const { directory: root, live, store } = await populated();
    await store.close();
    expect((await inProcess(live, 'backup', join(root, 'backups'))).status).toBe(0);
    const [snapshot] = await readdir(join(root, 'backups'));
    const short = await withoutOneBlob(join(root, 'backups', snapshot ?? ''), join(root, 'short'));
    // The live data moves on after the snapshot: a ride the snapshot lacks.
    const writer = openServingStore(live.database);
    await writer.putActivityRecord(activityRecordFixture(ATHLETE_A, 'after'));
    await writer.close();
    const before = (await inProcess(live, 'verify')).report;
    expect(before).toMatchObject({ command: 'verify', integrity: true, blobs: 2 });

    const failed = run(live, 'restore', short, '--force');
    expect(failed.status).toBe(1);
    expect(failed.stderr).toContain('Nothing in place was changed');
    // Nothing but the attempt, logged as failed in the operator log (#2602).
    const beforeRows = before.rows as Record<string, number>;
    expect((await inProcess(live, 'verify')).report).toEqual({
      ...before,
      rows: { ...beforeRows, operator_log: (beforeRows.operator_log ?? 0) + 1 },
    });
    const log = openServingStore(live.database);
    try {
      expect((await log.listOperatorLogPage(undefined, 1))[0]).toMatchObject({
        action: 'restore',
        outcome: 'failed',
        detail: null,
      });
    } finally {
      await log.close();
    }
    expect(existsSync(`${live.database}.restoring`)).toBe(false);
  });

  // The same shape, and the same fix (#4326): in the same side-by-side runs,
  // four children took 3.8–7.7 s and timed out once in eight; one took
  // 1.7–2.4 s.
  it('replaces the blob directory rather than merging into it', async () => {
    const { directory: root, live, store } = await populated();
    await store.close();
    expect((await inProcess(live, 'backup', join(root, 'backups'))).status).toBe(0);
    const [snapshot] = await readdir(join(root, 'backups'));
    // A blob written after the snapshot, which the restore must not keep.
    await createDiskBlobStore(live.blobs).put(new TextEncoder().encode('written after'));
    expect((await inProcess(live, 'verify')).report.blobs).toBe(3);
    const restored = run(live, 'restore', join(root, 'backups', snapshot ?? ''), '--force');
    expect(restored.status, restored.stderr).toBe(0);
    expect((await inProcess(live, 'verify')).report.blobs).toBe(2);
  });

  it.each(['instance.sqlite', 'instance.sqlite.restoring'])(
    'restores the snapshot’s own content whatever file SQLite would read is left beside %s (#5124)',
    async (beside) => {
      const { directory: root, live, store } = await populated();
      await store.close();
      expect((await inProcess(live, 'backup', join(root, 'backups'))).status).toBe(0);
      const [name] = await readdir(join(root, 'backups'));
      const snapshot = join(root, 'backups', name ?? '');
      const wanted = namesIn(live.database);
      expect(wanted.length).toBeGreaterThan(0);

      // The control: the same journal, beside a plain copy, does change it.
      const journal = await leftoverJournal(root, snapshot);
      const control = join(root, 'control.sqlite');
      await cp(join(snapshot, 'instance.sqlite'), control);
      await cp(journal, `${control}-journal`);
      expect(namesIn(control)).not.toEqual(wanted);

      const place = join(root, 'live', beside);
      await cp(journal, `${place}-journal`);
      const restored = await inProcess(live, 'restore', snapshot, '--force');
      expect(restored.status, restored.stderr).toBe(0);
      expect(namesIn(live.database)).toEqual(wanted);

      // A link there is removed itself, and what it points at is left alone.
      const before = await readFile(journal);
      await symlink(journal, `${place}-journal`);
      const again = await inProcess(live, 'restore', snapshot, '--force');
      expect(again.status, again.stderr).toBe(0);
      expect(namesIn(live.database)).toEqual(wanted);
      expect(await readFile(journal)).toEqual(before);
    },
  );

  // One case per value (#2568): four child processes in one case took 3.3 s
  // under coverage on CI (nightly 43466611146, EPYC 7763).
  it.each(['0', '-1', '1.5', 'many'])(
    'refuses --keep %s: not a whole number of at least one',
    async (keep) => {
      const { directory: root, live, store } = await populated();
      await store.close();
      const taken = run(live, 'backup', join(root, 'backups'), '--keep', keep);
      expect(taken.status, keep).toBe(1);
      expect(taken.stderr).toContain('--keep');
    },
  );
});

describe('a restore that is cut short (#5164)', () => {
  /** Every change to files a restore over a database in place makes, in order. */
  const STEPS = [
    'rm instance.sqlite.restoring',
    'rm instance.sqlite.restoring-journal',
    'rm instance.sqlite.restoring-wal',
    'rm instance.sqlite.restoring-shm',
    'rm blobs.restoring',
    'cp to instance.sqlite.restoring',
    'cp to objects',
    'sync instance.sqlite.restoring',
    'sync blobs',
    'sync blobs',
    'sync blobs',
    'sync blobs',
    'sync objects',
    'sync blobs.restoring',
    'rm blobs.replaced',
    'rm instance.sqlite-journal',
    'rm instance.sqlite-shm',
    'rm instance.sqlite-wal',
    'rename instance.sqlite.restoring to instance.sqlite',
    'sync killed',
    'rename blobs to blobs.replaced',
    'rename blobs.restoring to blobs',
    'sync killed',
    'rm blobs.replaced',
  ] as const;
  /** The step from whose end on the database at the name is the snapshot's. */
  const REPLACED = STEPS.indexOf('rename instance.sqlite.restoring to instance.sqlite');

  /**
   * A snapshot, and an instance that went on after it and was KILLED: a ride
   * and a file the snapshot lacks, the ride still only in the write-ahead log.
   */
  async function makeKilledInstance(): Promise<string> {
    const { directory: root, live, store } = await populated();
    await store.close();
    expect((await inProcess(live, 'backup', join(root, 'backups'))).status).toBe(0);
    const running = openServingStore(live.database);
    const data = killedPaths(root);
    try {
      await running.putActivityRecord(activityRecordFixture(ATHLETE_A, 'after'));
      await createDiskBlobStore(live.blobs).put(new TextEncoder().encode('written after'));
      await cp(live.blobs, data.blobs, { recursive: true });
      for (const suffix of ['', '-wal', '-shm']) {
        copyFileSync(`${live.database}${suffix}`, `${data.database}${suffix}`);
      }
    } finally {
      await running.close();
    }
    return root;
  }

  const killedPaths = (root: string) => ({
    database: join(root, 'killed', 'instance.sqlite'),
    blobs: join(root, 'killed', 'blobs'),
  });

  // Made once, and copied for each case: a case's own time is then the restores it is about.
  let made: string | undefined;
  beforeAll(async () => {
    made = await makeKilledInstance();
    directory = undefined;
  });
  afterAll(async () => {
    if (made !== undefined) await rm(made, { recursive: true, force: true });
  });
  async function killedInstance() {
    const root = await mkdtemp(join(tmpdir(), 'oyl-instance-operator-'));
    directory = root;
    await cp(made ?? '', root, { recursive: true });
    const [name] = await readdir(join(root, 'backups'));
    return { root, data: killedPaths(root), snapshot: join(root, 'backups', name ?? '') };
  }

  /** Whether the ride made after the snapshot is there, read as the instance reads it. */
  async function rideAfter(database: string): Promise<boolean> {
    const store = openServingStore(database);
    try {
      const read = (seed?: string) => {
        const { contentSha256 } = activityRecordFixture(ATHLETE_A, seed);
        return store.getActivityRecord(ATHLETE_A, contentSha256);
      };
      // One from before the snapshot, which both databases hold.
      expect(await read()).toMatchObject(activityRecordFixture(ATHLETE_A));
      return (await read('after')) !== undefined;
    } finally {
      await store.close();
    }
  }

  /** `restore --force` as the operator runs it, cut as `cut` says. */
  function cutRestore(
    data: { database: string; blobs: string },
    snapshot: string,
    cut: Readonly<Record<string, string>>,
  ) {
    return spawnSync(
      process.execPath,
      [
        '--import',
        `${CUT}?${new URLSearchParams(cut).toString()}`,
        CLI,
        'restore',
        snapshot,
        '--force',
      ],
      {
        cwd: INSTANCE,
        encoding: 'utf8',
        env: {
          ...process.env,
          OYL_INSTANCE_DATABASE: data.database,
          OYL_INSTANCE_BLOBS: data.blobs,
        },
        timeout: CHILD_WAIT_MS,
      },
    );
  }

  /** The same restore, done again by hand: it finishes, and leaves the snapshot's data and nothing else. */
  async function doneAgain(
    data: { database: string; blobs: string },
    snapshot: string,
  ): Promise<void> {
    const again = await inProcess(data, 'restore', snapshot, '--force');
    expect(again.status, again.stderr).toBe(0);
    expect(again.report).toMatchObject({ integrity: true, blobs: 2 });
    expect(await rideAfter(data.database)).toBe(false);
    const found = (await inProcess(data, 'verify')).report;
    expect(found).toMatchObject({ integrity: true, blobs: 2 });
    const left = await readdir(join(data.database, '..'));
    expect(left.filter((name) => /restoring|replaced/.test(name))).toEqual([]);
  }

  it('makes these changes to files, in this order: a new one needs its own case here', async () => {
    const { root, data, snapshot } = await killedInstance();
    const steps = join(root, 'steps');
    const done = cutRestore(data, snapshot, { steps: steps });
    expect(done.status, done.stderr).toBe(0);
    expect((await readFile(steps, 'utf8')).trim().split('\n')).toEqual(STEPS);
    expect(await rideAfter(data.database)).toBe(false);
  });

  it.each(STEPS.map((name, index) => [index + 1, name] as const))(
    'killed at step %i, %s: a whole database is at its name, and the same restore finishes',
    async (at, name) => {
      const { data, snapshot } = await killedInstance();
      const cut = cutRestore(data, snapshot, { kill: String(at) });
      expect(cut.signal, `${name}: ${cut.stderr}`).toBe('SIGKILL');
      expect(existsSync(data.database)).toBe(true);
      const old = at - 1 <= REPLACED;
      const found = (await inProcess(data, 'verify')).report;
      // The old one with all it held, its last ride and every file, or the snapshot's.
      expect(found).toMatchObject(old ? { integrity: true, blobs: 3 } : { integrity: true });
      expect(await rideAfter(data.database)).toBe(old);
      await doneAgain(data, snapshot);
    },
  );

  it.each([
    ['rm instance.sqlite-shm', 'instance.sqlite-shm'],
    ['rm instance.sqlite-journal', 'instance.sqlite-journal'],
    ['rm instance.sqlite-wal', 'instance.sqlite-wal'],
    ['rename instance.sqlite.restoring to instance.sqlite', 'checked copy'],
  ] as const)(
    'fails at %s: says so, and the database that was in place is there with all it held',
    async (name, said) => {
      const { data, snapshot } = await killedInstance();
      const at = STEPS.indexOf(name) + 1;
      // A rename refused with EACCES is tried five times, for Windows' sake.
      const cut = cutRestore(data, snapshot, {
        [name.startsWith('rename') ? 'fail-from' : 'fail']: String(at),
      });
      expect(cut.status).toBe(1);
      expect(cut.stderr).toContain(said);
      expect(cut.stderr).toContain('EACCES');
      expect(cut.stderr).toContain('The database that was in place is still there');
      expect(cut.stderr).toMatch(/do the restore again/i);
      expect(cut.stderr).not.toContain('Nothing in place was changed');
      if (!name.startsWith('rename')) {
        // The copies do not stay on the disk. (From a refused rename on, here, nothing can be removed.)
        const left = await readdir(join(data.database, '..'));
        expect(left.filter((file) => file.includes('.restoring'))).toEqual([]);
      }
      expect(await rideAfter(data.database)).toBe(true);
      expect((await inProcess(data, 'verify')).report).toMatchObject({ integrity: true, blobs: 3 });
      await doneAgain(data, snapshot);
    },
  );

  it.each(['rename blobs to blobs.replaced', 'rename blobs.restoring to blobs'] as const)(
    'fails at %s: says that the database is the snapshot’s and its files are not, and the same restore finishes',
    async (name) => {
      const { data, snapshot } = await killedInstance();
      const cut = cutRestore(data, snapshot, {
        'fail-from': String(STEPS.indexOf(name) + 1),
      });
      expect(cut.status).toBe(1);
      expect(cut.stderr).toContain('the database is the snapshot’s now');
      expect(cut.stderr).toContain('Do the same restore again, with --force,');
      expect(await rideAfter(data.database)).toBe(false);
      await doneAgain(data, snapshot);
    },
  );

  it('says when the files it replaced could not all be removed: the restore is done, and they are riders’', async () => {
    const { data, snapshot } = await killedInstance();
    const cut = cutRestore(data, snapshot, { fail: String(STEPS.length) });
    expect(cut.status, cut.stderr).toBe(0);
    expect(cut.stderr).toContain('Remove blobs.replaced by hand');
    expect(cut.stderr).toContain('The next restore tries that first');
    // For `deploy.sh`, which hides the sentence.
    expect(JSON.parse(cut.stdout.trim().split('\n').at(-1) ?? '{}')).toMatchObject({
      oldFilesLeft: true,
    });
    expect(await rideAfter(data.database)).toBe(false);
    expect((await inProcess(data, 'verify')).report).toMatchObject({ blobs: 2 });
    await doneAgain(data, snapshot);
  });

  /** What a restore that stops leaves: no copy of the snapshot, whatever else. */
  async function copiesLeft(data: { database: string }): Promise<string[]> {
    return (await readdir(join(data.database, '..'))).filter((name) => name.includes('.restoring'));
  }

  /** The place as an unfinished restore found it: the old database with all it held, and every file. */
  async function untouched(data: { database: string; blobs: string }): Promise<void> {
    expect(await copiesLeft(data)).toEqual([]);
    expect(await rideAfter(data.database)).toBe(true);
    expect((await inProcess(data, 'verify')).report).toMatchObject({ integrity: true, blobs: 3 });
  }

  it.each(['cp to instance.sqlite.restoring', 'cp to objects', 'sync objects'] as const)(
    'stopped by the disk at %s: says that nothing was changed, and leaves no copies to fill it',
    async (name) => {
      const { data, snapshot } = await killedInstance();
      const cut = cutRestore(data, snapshot, { fail: String(STEPS.indexOf(name) + 1) });
      expect(cut.status).toBe(1);
      expect(cut.stderr).toContain('(EACCES). Nothing in place was changed.');
      expect(cut.stderr).not.toContain('blobs.replaced');
      expect(cut.stderr).not.toContain('could not all be removed');
      expect(cut.stderr).not.toContain('do not start the instance');
      await untouched(data);
      await doneAgain(data, snapshot);
    },
  );

  it('stops, before anything is replaced, when files an earlier restore left cannot be removed, and names them', async () => {
    const { data, snapshot } = await killedInstance();
    await mkdir(`${data.blobs}.replaced`);
    await writeFile(join(`${data.blobs}.replaced`, 'old'), 'an old file');
    const cut = cutRestore(data, snapshot, {
      fail: String(STEPS.indexOf('rm blobs.replaced') + 1),
    });
    expect(cut.status).toBe(1);
    expect(cut.stderr).toContain('blobs.replaced, which an earlier restore left');
    expect(cut.stderr).toContain('Nothing in place was changed');
    await untouched(data);
    // And while the disk is full, it is said to take room.
    const full = cutRestore(data, snapshot, { fail: String(STEPS.indexOf('cp to objects') + 1) });
    expect(full.stderr).toContain('blobs.replaced, which an earlier restore left, takes room too');
    await doneAgain(data, snapshot);
  });

  it('stops when the last changes cannot be put into the database in place, which may not be written: nothing is lost', async () => {
    const { data, snapshot } = await killedInstance();
    const wal = await readFile(`${data.database}-wal`);
    await chmod(data.database, 0o444);
    const refused = await inProcess(data, 'restore', snapshot, '--force');
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain('only in instance.sqlite-wal');
    expect(refused.stderr).toMatch(/\(SQLite error code \d+\)/);
    expect(refused.stderr).toContain('The database that was in place is still there');
    expect(await readFile(`${data.database}-wal`)).toEqual(wal);
    await chmod(data.database, 0o644);
    await untouched(data);
    await doneAgain(data, snapshot);
  });

  it('stops while another program reads the database in place, and takes nothing from either', async () => {
    const { data, snapshot } = await killedInstance();
    const reader = openDatabase(data.database);
    try {
      reader.exec('BEGIN');
      reader.prepare('select count(*) from athlete').get();
      const refused = await inProcess(data, 'restore', snapshot, '--force');
      expect(refused.status).toBe(1);
      expect(refused.stderr).toContain('(another program has it open)');
      expect(refused.stderr).toContain('Stop the instance and the backup service');
      expect((await stat(`${data.database}-wal`)).size).toBeGreaterThan(0);
    } finally {
      reader.close();
    }
    await untouched(data);
    await doneAgain(data, snapshot);
  });

  it('replaces a database that cannot be read, and never says that one is still there', async () => {
    const { data, snapshot } = await killedInstance();
    await writeFile(data.database, 'not a database at all, '.repeat(400));
    await writeFile(`${data.database}-wal`, 'nor its log');
    await rm(`${data.database}-shm`);
    const at = STEPS.indexOf('rename instance.sqlite.restoring to instance.sqlite') + 1;
    const cut = cutRestore(data, snapshot, { 'fail-from': String(at) });
    expect(cut.stderr).toContain('checked copy could not take');
    expect(cut.stderr).not.toContain('still there');
    await doneAgain(data, snapshot);
  });

  it('refuses a second restore into the same place while one runs, and opens nothing for it', async () => {
    const { data, snapshot } = await killedInstance();
    const before = await bytesOf(data.database, '-wal');
    const lock = `${data.database}.restore-lock`;
    const release = holdFile(lock);
    expect(release).toBeDefined();
    // Held without a write, so that a full disk does not stop it.
    expect(existsSync(`${lock}-journal`)).toBe(false);
    const second = cutRestore(data, snapshot, {});
    expect(second.status).toBe(1);
    expect(second.stderr).toContain('Another restore into the same place is still running');
    // Nor for one that would be refused anyway, for want of --force.
    expect((await inProcess(data, 'restore', snapshot)).stderr).toContain('Another restore');
    expect(await bytesOf(data.database, '-wal')).toEqual(before);
    release?.();
    await doneAgain(data, snapshot);
  });

  it('puts the files in place when their folder is named with a slash at its end', async () => {
    const { data, snapshot } = await killedInstance();
    const restored = await inProcess(
      { ...data, blobs: `${data.blobs}/` },
      'restore',
      snapshot,
      '--force',
    );
    expect(restored.status, restored.stderr).toBe(0);
    await doneAgain(data, snapshot);
  });

  it('puts the folder of the database on the disk before it moves files that are in another', async () => {
    const { root, data, snapshot } = await killedInstance();
    const steps = join(root, 'steps');
    const files = { ...data, blobs: join(root, 'files', 'blobs') };
    await mkdir(join(root, 'files'));
    await rename(data.blobs, files.blobs);
    expect(cutRestore(files, snapshot, { steps }).status).toBe(0);
    const made = (await readFile(steps, 'utf8')).trim().split('\n');
    const at = made.indexOf('rename instance.sqlite.restoring to instance.sqlite');
    expect(made.slice(at + 1, at + 4)).toEqual([
      'sync killed',
      'sync files',
      'rename blobs to blobs.replaced',
    ]);
  });

  it.each(['cp to objects', 'rm instance.sqlite-shm'] as const)(
    'names the copies it could not remove when it stops at %s',
    async (name) => {
      const { data, snapshot } = await killedInstance();
      const cut = cutRestore(data, snapshot, { 'fail-from': String(STEPS.indexOf(name) + 1) });
      expect(cut.status).toBe(1);
      const left = (await copiesLeft(data)).sort().reverse();
      expect(left).toEqual(['instance.sqlite.restoring', 'blobs.restoring']);
      expect(cut.stderr).toContain(
        `could not all be removed: ${left.join(', ')}. The next restore tries that first, and stops if it cannot: then remove it by hand.`,
      );
      await doneAgain(data, snapshot);
    },
  );

  it.each(['cp to objects', 'rm instance.sqlite-shm'] as const)(
    'keeps the files of before while none are in place, when a second restore stops at %s, and warns of it',
    async (name) => {
      const { data, snapshot } = await killedInstance();
      const files = await readdir(join(data.blobs, 'objects'));
      const first = STEPS.indexOf('rename blobs.restoring to blobs') + 1;
      expect(cutRestore(data, snapshot, { kill: String(first) }).signal).toBe('SIGKILL');
      expect(existsSync(data.blobs)).toBe(false);
      // One step fewer before the log: what an earlier restore left is not cleared yet.
      const at = STEPS.indexOf(name) + (name === 'cp to objects' ? 1 : 0);
      const cut = cutRestore(data, snapshot, { fail: String(at) });
      expect(cut.status).toBe(1);
      expect(cut.stderr).toContain('do not start the instance before a restore has finished');
      expect(await readdir(join(`${data.blobs}.replaced`, 'objects'))).toEqual(files);
      await doneAgain(data, snapshot);
    },
  );

  it('warns of the files that are missing for a snapshot that does not match too, and only while a database is in place', async () => {
    const { root, data, snapshot } = await killedInstance();
    const first = STEPS.indexOf('rename blobs.restoring to blobs') + 1;
    expect(cutRestore(data, snapshot, { kill: String(first) }).signal).toBe('SIGKILL');
    const short = await withoutOneBlob(snapshot, join(root, 'short'));
    const refused = await inProcess(data, 'restore', short, '--force');
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain('does not match its snapshot');
    expect(refused.stderr).toContain('do not start the instance before a restore has finished');
    // With no database either, there is none whose files could be missing.
    for (const suffix of ['', '-wal', '-shm']) {
      await rm(`${data.database}${suffix}`, { force: true });
    }
    const none = await inProcess(data, 'restore', short);
    expect(none.status).toBe(1);
    expect(none.stderr).toContain('does not match its snapshot');
    expect(none.stderr).not.toContain('files of the database in place');
    await doneAgain(data, snapshot);
  });

  it('does not follow a link at its lock', async () => {
    const { root, data, snapshot } = await killedInstance();
    const elsewhere = join(root, 'elsewhere');
    await symlink(elsewhere, `${data.database}.restore-lock`);
    await doneAgain(data, snapshot);
    expect(existsSync(elsewhere)).toBe(false);
  });

  /** What each file holds, by its length and its hash: `toEqual` over whole files took most of a case. */
  const bytesOf = (database: string, ...suffixes: string[]) =>
    Promise.all(
      ['', ...suffixes].map(async (suffix) => {
        const bytes = await readFile(`${database}${suffix}`);
        return [suffix, bytes.length, createHash('sha256').update(bytes).digest('hex')] as const;
      }),
    );

  it.each(STEPS.slice(0, -1).map((name, index) => [index + 1, name] as const))(
    'plays no leftover journal into the database, whichever step fails: step %i, %s',
    async (at, name) => {
      const { root, data, snapshot } = await killedInstance();
      const old = at - 1 <= REPLACED;
      // Read from a copy: to open it here would put its log away.
      const copy = join(root, 'read');
      await cp(old ? join(data.database, '..') : snapshot, copy, { recursive: true });
      const wanted = namesIn(join(copy, 'instance.sqlite'));
      const journal = `${data.database}-journal`;
      await cp(await leftoverJournal(root, snapshot), journal);
      const before = await bytesOf(data.database, '-wal', '-journal');
      const cut = cutRestore(data, snapshot, {
        [name.startsWith('rename') ? 'fail-from' : 'fail']: String(at),
      });
      expect(cut.status).toBe(1);
      if (at - 1 <= STEPS.indexOf('rm instance.sqlite-journal')) {
        // Nothing opened it, not even for the log entry, and the output says so.
        expect(await bytesOf(data.database, '-wal', '-journal')).toEqual(before);
        expect(cut.stderr).toContain('the failed restore was not written to the operator log');
        await rm(journal);
      } else {
        expect(existsSync(journal)).toBe(false);
        expect(cut.stderr).not.toContain('was not written to the operator log');
      }
      expect(namesIn(data.database)).toEqual(wanted);
      expect(await rideAfter(data.database)).toBe(old);
    },
  );

  it('opens no database beside a leftover journal for a restore refused before its first step either', async () => {
    const { root, data, snapshot } = await killedInstance();
    await cp(await leftoverJournal(root, snapshot), `${data.database}-journal`);
    const before = await bytesOf(data.database, '-wal', '-journal');
    for (const args of [[snapshot], [root, '--force']]) {
      expect((await inProcess(data, 'restore', ...args)).status).toBe(1);
    }
    expect(await bytesOf(data.database, '-wal', '-journal')).toEqual(before);
  });

  it('does not say that a database is still there when none was, and the same restore then needs no --force', async () => {
    const { data, snapshot } = await killedInstance();
    for (const suffix of ['', '-wal', '-shm']) await rm(`${data.database}${suffix}`);
    const cut = cutRestore(data, snapshot, {
      fail: String(STEPS.indexOf('rm instance.sqlite-shm') + 1),
    });
    expect(cut.stderr).toContain('instance.sqlite-shm could not be removed');
    expect(cut.stderr).not.toContain('still there');
    expect((await inProcess(data, 'restore', snapshot)).status).toBe(0);
  });

  it('refuses files that are a volume of their own before anything is touched, and says what to set', async () => {
    const made = await killedInstance();
    const { snapshot } = made;
    // A space, which the system's list writes in octal.
    const folder = join(made.root, 'a folder');
    await rename(join(made.data.database, '..'), folder);
    const data = { database: join(folder, 'instance.sqlite'), blobs: join(folder, 'blobs') };
    const mount = join(await realpath(join(data.blobs, '..')), 'blobs');
    const cut = cutRestore(data, snapshot, { mount });
    expect(cut.status).toBe(1);
    expect(cut.stderr).toContain('blobs is a volume of its own');
    expect(cut.stderr).toContain('remove the old files at the top of that volume by hand');
    await untouched(data);
    // One at the folder above, as in the templates, is none of this.
    expect(cutRestore(data, snapshot, { mount: join(mount, '..') }).status).toBe(0);
  });

  it('is not stopped by a log that is not the database’s', async () => {
    const { data, snapshot } = await killedInstance();
    openDatabase(data.database).close();
    await writeFile(`${data.database}-wal`, 'the log of nothing '.repeat(400));
    await doneAgain(data, snapshot);
  });

  it.each(['a folder', 'a link to a folder', 'a link to a database'] as const)(
    'replaces %s at the database’s own name, and follows no link',
    async (what) => {
      const { root, data, snapshot } = await killedInstance();
      const outside = join(root, 'outside');
      await mkdir(outside);
      await writeFile(join(outside, 'kept'), 'not the instance’s');
      await rename(data.database, join(outside, 'elsewhere.sqlite'));
      // Not in the write-ahead mode every opener here sets, so opening it at all would change it.
      const elsewhere = openDatabase(join(outside, 'elsewhere.sqlite'));
      elsewhere.exec('PRAGMA journal_mode = DELETE');
      elsewhere.close();
      const before = await readFile(join(outside, 'elsewhere.sqlite'));
      if (what === 'a folder') {
        await mkdir(data.database);
        await symlink(outside, join(data.database, 'link'));
      } else {
        await symlink(
          what === 'a link to a folder' ? outside : join(outside, 'elsewhere.sqlite'),
          data.database,
        );
      }
      const restored = await inProcess(data, 'restore', snapshot, '--force');
      expect(restored.status, restored.stderr).toBe(0);
      expect((await lstat(data.database)).isFile()).toBe(true);
      expect(await rideAfter(data.database)).toBe(false);
      expect(await readFile(join(outside, 'kept'), 'utf8')).toBe('not the instance’s');
      expect(await readFile(join(outside, 'elsewhere.sqlite'))).toEqual(before);
    },
  );
});

describe('room-open — a room until #784 and #785 let a rider make one', () => {
  it('opens a room the instance can serve', async () => {
    directory = await mkdtemp(join(tmpdir(), 'oyl-instance-operator-'));
    const data = { database: join(directory, 'instance.sqlite'), blobs: join(directory, 'blobs') };
    expect(run(data, 'migrate').status).toBe(0);
    expect(
      run(data, 'room-open', 'tunnel-test', '--kind', 'ride', '--length', '20000').status,
    ).toBe(0);
    const store = openServingStore(data.database);
    try {
      expect(await store.getRoom('tunnel-test')).toMatchObject({ kind: 'group' });
      expect(await store.getRoomCourse('tunnel-test')).toMatchObject({ lengthMetres: 20_000 });
    } finally {
      await store.close();
    }
  });

  // Its own case (#2568): five child processes in one took 3.1 s under
  // coverage on CI (nightly 43466611146, EPYC 7763).
  it('refuses nonsense: a kind it does not know, a length below zero, a command it does not have', async () => {
    directory = await mkdtemp(join(tmpdir(), 'oyl-instance-operator-'));
    const data = { database: join(directory, 'instance.sqlite'), blobs: join(directory, 'blobs') };
    await migrated(data);
    expect(run(data, 'room-open', 'x', '--kind', 'party', '--length', '1').status).toBe(1);
    expect(run(data, 'room-open', 'x', '--kind', 'race', '--length', '-5').status).toBe(1);
    expect(run(data, 'sideways').status).toBe(2);
  });
});
