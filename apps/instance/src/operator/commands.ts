// SPDX-License-Identifier: AGPL-3.0-or-later

import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import {
  cp,
  lstat,
  mkdir,
  open,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  stat,
  statfs,
  writeFile,
} from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { PHYSICS_VERSION, type RidingPosition } from '@onyourleft/physics';

import {
  HOSTED_KEY_UNREADABLE,
  hostedKeyFrom,
  hostedKeyState,
  hostedUrlFrom,
  importSecretKey,
  readSecretKey,
  sealHostedKey,
  SECRET_KEY_MALFORMED,
  type SecretKey,
} from '../analysis/hosted-key.ts';
import {
  createInstanceKeys,
  InstanceKeysUnavailable,
  NO_KEYS_SENTENCE,
  type InstanceKeys,
} from '../keys/instance-keys.ts';
import { ADMIN_CODE_LIFETIME_SECONDS, newAdminCode } from '../admin/code.ts';
import { adminAddress, adminHostLabel, adminHostName, newAdminHostLabel } from '../admin/host.ts';
import { PHONE_ALERT_TEST } from '../alerts/phone-alerts.ts';
import {
  NTFY_URL_FILE,
  pushToNtfy,
  readPhoneTopic,
  type PushFailure,
  type SendPush,
} from '../alerts/phone-push.ts';
import { clearAnalysisSettings, saveAnalysisSettings } from '../analysis/settings.ts';
import { randomHex, xwingAvailable } from '../auth/crypto.ts';
import { recoveryCodeSha256 } from '../auth/identity.ts';
import { createDiskBlobStore } from '../blob/disk-blob-store.ts';
import { createRooms } from '../rooms/rooms.ts';
import { readServerConfig } from '../server-config.ts';
import { forgetRunState, integrityOk, rowCounts, vacuumInto } from '../store/backup.ts';
import { takeLease, type Lease, type LeaseOptions } from './backup-lease.ts';
import {
  holdFile,
  openDatabase,
  SQLITE_BUSY,
  SQLITE_CORRUPT,
  SQLITE_NOTADB,
  sqliteCode,
} from '../store/node-sqlite.ts';
import { migrateForDeploy, openServingStore } from '../store/serving.ts';
import {
  operatorDetailFits,
  type BackupRun,
  type OperatorAction,
  type RegistrationModeSetting,
  type SqlStore,
} from '../store/sql-store.ts';
import { localTimeText, mintSetupCode } from '../setup/setup-code.ts';
import { createSync } from '../sync/sync.ts';

/**
 * What an operator runs against an instance's data (#791, #807, #52) —
 * `node src/operator/cli.ts <command>`, in the image and on a clone alike.
 *
 * | Command | Does |
 * |---|---|
 * | `migrate` | the deploy's migrate step: every migration not applied, with the marker a starting instance waits on (`store/serving.ts`) |
 * | `backup <directory> [--keep N] [--copy-to <directory>]` | an online snapshot — `VACUUM INTO` and the blob directory — into a new timestamped directory, with a manifest of what it holds; the oldest beyond `--keep` removed; and the snapshot copied to a second place (a USB drive, a share). Each run is recorded in the database (#2606), a failed one by its error's name |
 * | `backup-loop <directory> --interval <seconds> [--keep N] [--copy-to <directory>]` | the home deployment's `backup` service (#2606): `backup` every `--interval` seconds, and within 30 s of the owner's "back up now", until it is stopped |
 * | `restore <snapshot directory> [--force]` | the snapshot back into place, checked: SQLite's integrity check, every row count and blob count against the manifest, every blob's content against its name |
 * | `verify` | the row counts and the blob count of the data in place — what a restore on another machine is compared with |
 * | `room-open <roomId> --kind ride\|race --length <metres> [--grade <percent>] [--position hoods\|drops\|upright] [--countdown <ms>]` | a room and its course, until #784 and #785 let a rider make one |
 * | `model-key set --url https://… --model <name>` | the instance's one hosted model key, read from standard input, sealed under `OYL_INSTANCE_SECRET_KEY`, held for the operator: the athlete whose device holds `OYL_INSTANCE_OWNER_KEY` (#1097, ADR 0046 Q9) |
 * | `model-key status` | the hosted key's URL and model, that a key is held, and whether this secret opens it — never the key |
 * | `model-key clear` | the hosted key gone, scrubbed from the database's free pages and its log |
 * | `load-accounts add` | an APPROVED throwaway account, `Load N`, for each public key on standard input — what `tools/race-load.ts keys` printed — marked as the load run's (#1383) |
 * | `load-accounts erase` | every account `load-accounts add` made, erased as a rider's own erasure does it, and how many |
 * | `owner-claim reset` | the owner key the owner's claim recorded cleared, every claim code voided and every admin session ended (#2782, ADR 0080 D-3): the instance is unclaimed again. `OYL_INSTANCE_OWNER_KEY`, when set, still wins |
 * | `phone-alerts test` | one test push to the owner's phone, to the topic the instance's own alerts go to (#5124) |
 * | `rider-tokens revoke` | every rider session ended and every unused invite and link code voided, in one transaction (#3886, #3889): what follows a restore from a compromise, since a token or invite code read on the old box still works on the restored copy. Riders sign in again with their device keys |
 * | `account-erase [--confirm]` | ONE rider's account, found by a recovery code on standard input: its id and counts, and with `--confirm` erased as their own erasure does it (#1802) |
 *
 * ⚠️ `restore` ends by ROTATING the encryption key (#1189, ADR 0047 D-5),
 * once the data is checked and in place, so a restored instance never serves
 * a key older than one a device has already seen; the identity key comes back
 * unchanged, so every pin holds. It needs `OYL_INSTANCE_SECRET_KEY` and
 * `OYL_INSTANCE_ORIGIN` for that, and says so when either is missing.
 *
 * ⚠️ `restore` writes where the instance keeps its data: **stop the
 * instance first** (`docs/operating-an-instance.md`). It refuses to write over
 * a database that is there unless told `--force`.
 *
 * Every command prints ONE JSON object, so a scheduled run's log is a record,
 * and names no row's contents — counts and times only.
 *
 * ## The operator log (#2602)
 *
 * Every command that changes the instance's state writes an entry to the
 * operator log (migration 0040) — the owner's ruling of 2026-11-14 on #2601:
 * the log is the whole record, the CLI's and the app's. Its actor is
 * `{ source: 'cli' }` and NO athlete: the CLI runs on the host as whoever can
 * reach the data, which is not an athlete, so it names none rather than
 * borrowing the owner's. `verify`, `model-key status`, `instance-key show`,
 * `phone-alerts test` and `account-erase` without `--confirm` change nothing
 * and log nothing.
 *
 * - **A change to rows** (`room-open`, `model-key set|clear`, the
 *   `instance-key` changes, `load-accounts`, `account-erase --confirm`) runs
 *   inside `SqlStore.recordOperatorAction`, so the change and its entry
 *   commit together or not at all; a refusal found there is logged
 *   `refused`, and a failure `failed`, with the change rolled back.
 * - **A change to files** (`migrate`, `backup`, `restore`) cannot share a
 *   transaction with a row: its entry is written once the work has ended,
 *   through the same function, and its report says `logged`. The command
 *   succeeds when its work did: an entry that cannot be written is
 *   `logged: false` and a line on standard error, never a failed command, so
 *   a log write cannot stop a deploy whose migrations applied. A restore's
 *   entry goes into the database it restored — what the replaced one
 *   recorded since the snapshot goes with it — and a snapshot from before
 *   the operator log has none until `migrate` (`logged: false`).
 */

export interface DataPaths {
  readonly database: string;
  readonly blobs: string;
}

export class CommandError extends Error {
  override readonly name = 'CommandError';
}

export const MANIFEST = 'manifest.json';
export const DATABASE_FILE = 'instance.sqlite';
export const BLOBS_DIRECTORY = 'blobs';

export interface Manifest {
  readonly takenAt: string;
  readonly rows: Readonly<Record<string, number>>;
  readonly blobs: number;
  readonly databaseSha256: string;
}

async function filesUnder(root: string): Promise<string[]> {
  if (!existsSync(root)) return [];
  const found: string[] = [];
  for (const entry of await readdir(root, { withFileTypes: true, recursive: true })) {
    if (entry.isFile()) found.push(join(entry.parentPath, entry.name));
  }
  return found.sort();
}

/** The blobs under a blob store's root: its `objects/` tree (`blob/disk-blob-store.ts`). */
async function blobFiles(root: string): Promise<string[]> {
  return filesUnder(join(root, 'objects'));
}

async function sha256Of(path: string): Promise<string> {
  return createHash('sha256')
    .update(await readFile(path))
    .digest('hex');
}

function stamp(at: Date): string {
  return at.toISOString().replace(/[:.]/g, '-');
}

/** The CLI's actor in the operator log (#2602): the host, and no athlete. */
const FROM_THE_CLI = { source: 'cli' } as const;

/** Unix seconds, from the command's clock. */
function secondsOf(now: (() => Date) | undefined): number {
  return Math.floor((now ?? (() => new Date()))().getTime() / 1000);
}

/** A refusal found inside an operator action: logged `refused`, then thrown as the command's error. */
class Refused {
  readonly message: string;
  constructor(message: string) {
    this.message = message;
  }
}

/**
 * Run `change` on `store` as a CLI operator action (#2602): the change and
 * its entry in ONE transaction. A {@link Refused} value is logged `refused`
 * and thrown as a {@link CommandError}; anything thrown is logged `failed`
 * and thrown on, the change rolled back.
 */
async function asOperatorAction<T>(
  store: SqlStore,
  action: OperatorAction,
  change: (inside: SqlStore) => Promise<T | Refused>,
  detail: (value: T) => string | null = () => null,
  now?: () => Date,
): Promise<T> {
  const { value } = await store.recordOperatorAction<T | Refused>(
    { actor: FROM_THE_CLI, action, at: secondsOf(now) },
    async (inside) => {
      const changed = await change(inside);
      return changed instanceof Refused
        ? { outcome: 'refused', value: changed }
        : { outcome: 'done', detail: detail(changed), value: changed };
    },
  );
  if (value instanceof Refused) throw new CommandError(value.message);
  return value;
}

/**
 * What a file command writes to standard error when its work is done and its
 * entry could not be written (#2602): a fixed sentence, the action's name and
 * — when there is one — why (#2618): SQLite's result code, or the name of the
 * error. Never a message or a value.
 */
export function unloggedSentence(action: OperatorAction, why?: string): string {
  const because = why === undefined ? '' : ` (${why})`;
  return `operator: ${action} is done, but its entry could not be written to the operator log${because}.\n`;
}

/** Why an entry could not be written, for {@link unloggedSentence}: SQLite's result code, else the error's name. */
export function unloggedBecause(error: unknown): string {
  const errcode = (error as { readonly errcode?: unknown } | null)?.errcode;
  return typeof errcode === 'number' && Number.isSafeInteger(errcode)
    ? `SQLite error code ${String(errcode)}`
    : errorName(error);
}

/** What a file command that failed says when it wrote no entry, so as not to open the database (#5164). */
const unloggedForJournal = (action: OperatorAction, name: string): string =>
  `operator: the failed ${action} was not written to the operator log: ${name}-journal is beside the database, and opening the database, or starting the instance, would play that file into it. A restore that finishes removes it.\n`;

/** Whether anything has this name, a link that leads nowhere too. */
const isThere = async (path: string): Promise<boolean> =>
  (await lstat(path).catch(() => undefined)) !== undefined;

/** Why {@link loggedAfter} wrote no entry for a detail its action's vocabulary refuses. */
export const DETAIL_REFUSED = 'its detail is outside the action’s vocabulary';

/**
 * Log a command whose change is FILES once it has ended (#2602): `done` with
 * `detail`, or — when `work` threw — `failed`, and the error thrown on. Answers
 * whether the entry was written. The command's outcome is its WORK's: a log
 * that cannot be written — a database with no operator log yet (one not
 * migrated, or restored from before it), a full disk, a lock still held after
 * the retries, a store that cannot be opened or closed — leaves the work done
 * and `logged: false`, and anything but a missing table says so on standard
 * error. A deploy whose migrations applied is never stopped by its log entry.
 *
 * #2618: a `detail` its action's vocabulary refuses is never offered to the
 * store, which would log the work `failed`: the entry is not written, and
 * standard error says so. The log never says `failed` for work that succeeded.
 */
export async function loggedAfter<T>(
  database: string,
  action: OperatorAction,
  work: () => Promise<T>,
  detail: (value: T) => string | null,
): Promise<{ readonly value: T; readonly logged: boolean }> {
  let failure: { readonly error: unknown } | undefined;
  let value: T | undefined;
  try {
    value = await work();
  } catch (error) {
    failure = { error };
  }
  let logged = false;
  // Opening a database plays the journal beside it in, and none is its own here
  // (#5124): a command that failed leaves both as they are (#5164).
  const journal = failure !== undefined && (await isThere(`${database}-journal`));
  if (journal) process.stderr.write(unloggedForJournal(action, basename(database)));
  if (!journal && existsSync(database)) {
    let store: SqlStore | undefined;
    try {
      const written = failure === undefined ? detail(value as T) : null;
      if (written !== null && !operatorDetailFits(action, written)) {
        process.stderr.write(unloggedSentence(action, DETAIL_REFUSED));
      } else {
        store = openServingStore(database);
        await store.recordOperatorAction(
          { actor: FROM_THE_CLI, action, at: secondsOf(undefined) },
          () => {
            // Keep this guard: it is what logs a failed run `failed` and never
            // `done`, whatever a future `detail` does with an undefined value.
            if (failure !== undefined) throw failure.error;
            return { outcome: 'done', detail: written, value: undefined };
          },
        );
        logged = true;
      }
    } catch (error) {
      // The work's own error is the one an operator needs, and work that
      // succeeded stays a success: a log that could not be written leaves
      // `logged` false.
      if (
        failure === undefined &&
        !(error instanceof Error && /no such table/.test(error.message))
      ) {
        process.stderr.write(unloggedSentence(action, unloggedBecause(error)));
      }
    } finally {
      // A close that fails changes nothing the command did, nor its entry.
      await store?.close().catch(() => undefined);
    }
  }
  if (failure !== undefined) throw failure.error;
  return { value: value as T, logged };
}

export async function migrate(paths: DataPaths) {
  await mkdir(dirname(paths.database), { recursive: true });
  const started = performance.now();
  const { value: report, logged } = await loggedAfter(
    paths.database,
    'migrate',
    () => migrateForDeploy(paths.database),
    (done) => `applied=${String(done.changed)}`,
  );
  return { command: 'migrate', ...report, ms: Math.round(performance.now() - started), logged };
}

/** What `backup` and `backup-loop` are told, beyond where the snapshots go. */
export interface BackupOptions {
  readonly keep?: number;
  readonly copyTo?: string;
  readonly now?: () => Date;
  /** The backup service's interval, written into the record: `backup-loop`'s runs only (#2606). */
  readonly intervalSeconds?: number;
  /** The owner's waiting request this run serves (#2606). */
  readonly requestId?: number;
  /** The folder leases' clock and heartbeat (`backup-lease.ts`): a test's. */
  readonly lease?: LeaseOptions;
  /** The off-box copy's watchdog (#2626): {@link OFF_BOX_WATCHDOG} unless a test's. */
  readonly offBoxWatchdog?: OffBoxWatchdog;
}

/**
 * How long the off-box copy may run before its watchdog kills it (#2626):
 * the snapshot's size at {@link OffBoxWatchdog.bytesPerSecond}, and never less
 * than {@link OffBoxWatchdog.floorMs}.
 */
export interface OffBoxWatchdog {
  readonly floorMs: number;
  readonly bytesPerSecond: number;
  /** The copier's command line, before `<from> <to>`: {@link COPIER} unless a test's. */
  readonly copier?: readonly string[];
  /**
   * Starts the watchdog's timer for `ms` and answers what cancels it:
   * {@link startTimer} unless a test's, which fires it on a condition rather
   * than the wall clock (#4280).
   */
  readonly timer?: (ms: number, fire: () => void) => () => void;
}

/** The watchdog's timer on the wall clock. */
export function startTimer(ms: number, fire: () => void): () => void {
  const timer = setTimeout(fire, ms);
  return () => {
    clearTimeout(timer);
  };
}

/**
 * The watchdog's defaults: 1 MB/s, far below any share that is answering,
 * and a floor of 15 minutes, so a small snapshot on a slow share is not cut
 * short.
 */
export const OFF_BOX_WATCHDOG: OffBoxWatchdog = { floorMs: 15 * 60_000, bytesPerSecond: 1_000_000 };

/** The copier: `copy-snapshot.ts` under this Node, in a process of its own. */
export const COPIER: readonly string[] = [
  process.execPath,
  fileURLToPath(new URL('./copy-snapshot.ts', import.meta.url)),
];

/** The watchdog's limit for a snapshot of `bytes`, in milliseconds. */
export function offBoxLimitMs(bytes: number, watchdog: OffBoxWatchdog): number {
  return Math.max(watchdog.floorMs, Math.ceil((bytes / watchdog.bytesPerSecond) * 1000));
}

/**
 * Copies `from` to `to` in a child process, and kills it with SIGKILL once
 * `limitMs` has passed (#2626): `copied` when it exited 0, `stopped` when the
 * watchdog killed it, `failed` otherwise. Answers only once the child has
 * EXITED, so the run — and the folder's lease it holds — outlasts the copy: a
 * second copy is never started into the place while this one is alive. A
 * child stuck in an uninterruptible wait may outlive SIGKILL, and the run
 * waits on with it; `docs/operating-an-instance.md` says so.
 */
async function copyOffBox(
  from: string,
  to: string,
  limitMs: number,
  copier: readonly string[],
  timer: (ms: number, fire: () => void) => () => void,
): Promise<'copied' | 'stopped' | 'failed'> {
  const [command = process.execPath, ...args] = copier;
  // No output: the copier's errors would name paths (`log.ts`'s rule).
  const child = spawn(command, [...args, from, to], { stdio: 'ignore' });
  return new Promise((resolve) => {
    let stopped = false;
    const cancel = timer(limitMs, () => {
      stopped = true;
      child.kill('SIGKILL');
    });
    child.once('error', () => {
      // Only a child that never started ends here; a running one ends at `exit`.
      if (child.pid !== undefined) return;
      cancel();
      resolve('failed');
    });
    child.once('exit', (code) => {
      cancel();
      resolve(stopped ? 'stopped' : code === 0 ? 'copied' : 'failed');
    });
  });
}

/**
 * What an error is recorded as (#2606): its code when it is one of Node's
 * (`ENOSPC`, `EACCES`), or its name — never its message, which may hold a
 * path (`log.ts`'s rule).
 */
export function errorName(error: unknown): string {
  const code = (error as { readonly code?: unknown } | null)?.code;
  if (typeof code === 'string' && /^E[A-Z0-9]{1,30}$/.test(code)) return code;
  const name = error instanceof Error ? error.name : '';
  return /^[A-Za-z0-9_]{1,64}$/.test(name) ? name : 'Error';
}

/**
 * The sentence `backup` writes to standard error when the snapshot was taken
 * and recorded but its off-box copy was not (#2606). It names no path.
 */
export const OFF_BOX_FAILED =
  'operator: the snapshot was taken and recorded, but its off-box copy (--copy-to) failed.\n';

/**
 * How many snapshots beyond `--keep` a place may hold because their runs
 * could not be recorded (#2606, second review M1). Such a run removes no
 * recorded snapshot. Past `--keep` + this many, it removes the OLDEST
 * snapshot no record names that is newer than every recorded one there —
 * so the newest is kept (third review F7) — and never a recorded snapshot,
 * nor one older than them (a snapshot from before #2606, which no record
 * names either).
 */
export const UNRECORDED_ALLOWANCE = 2;

export async function backup(paths: DataPaths, destination: string, options: BackupOptions = {}) {
  if (!existsSync(paths.database)) throw new CommandError('There is no database to back up.');
  if (options.keep !== undefined && (!Number.isInteger(options.keep) || options.keep < 1)) {
    throw new CommandError('--keep is a whole number of snapshots, 1 or more.');
  }
  const at = (options.now ?? (() => new Date()))();
  // One run at a time in a folder, for the whole run (`backup-lease.ts`): a
  // run that cannot take the folder's lease is refused, and recorded
  // `failed` by name. The lease's connection stays open for its heartbeat.
  const leases = openServingStore(paths.database);
  let here: Lease | undefined;
  try {
    await mkdir(destination, { recursive: true });
    here = await takeLease(leases, destination, options.lease);
  } catch (error) {
    await leases.close();
    await recordFailedBackup(paths.database, at, error, options);
    throw error;
  }
  let there: Lease | undefined;
  try {
    // The off-box place is leased too; one whose lease cannot be taken is a
    // copy that failed, and is neither written nor pruned.
    let offBoxHeld = false;
    if (options.copyTo !== undefined) {
      try {
        await mkdir(options.copyTo, { recursive: true });
        there = await takeLease(leases, options.copyTo, options.lease);
        offBoxHeld = true;
      } catch {
        offBoxHeld = false;
      }
    }
    return await takeAndRecord(paths, destination, at, options, offBoxHeld, async () => {
      await here?.confirm();
      await there?.confirm();
    });
  } finally {
    await there?.release();
    await here?.release();
    await leases.close();
  }
}

/** Every `snapshot-…` name in `place`, oldest first. */
async function snapshotsIn(place: string): Promise<string[]> {
  return (await readdir(place)).filter((name) => name.startsWith('snapshot-')).sort();
}

/**
 * Past `--keep` + {@link UNRECORDED_ALLOWANCE}, removes from the place
 * `made` is in the oldest snapshots no record names that are newer than every
 * recorded one there (third review F7). Answers whether `made` itself went.
 * A record that cannot be READ either removes `made` alone, as the safe way.
 *
 * A snapshot named after `now` (Unix ms), which a clock running ahead made,
 * is left out — neither counted nor the newest recorded one — as the
 * startup hold-off leaves it out ({@link newestSnapshotIn}): recorded, it
 * would sort after every snapshot this run could prune, and the bound would
 * stop holding (#2627). It is never removed here.
 */
async function capUnrecorded(
  database: string,
  made: string,
  limit: number,
  now: number,
): Promise<boolean> {
  const place = dirname(made);
  const names = (await snapshotsIn(place)).filter((name) => {
    const at = snapshotTime(name);
    return at === undefined || at <= now;
  });
  if (names.length <= limit) return false;
  const madeName = made.slice(place.length + 1);
  let droppable: string[];
  const store = openServingStore(database);
  try {
    const recorded: boolean[] = [];
    for (const name of names) recorded.push(await store.hasBackupRecord(name));
    const newestRecorded = recorded.lastIndexOf(true);
    // With no recorded snapshot here, every other one may be from before
    // #2606: only this run's own may go.
    droppable =
      newestRecorded < 0
        ? [madeName]
        : names.slice(newestRecorded + 1).filter((each) => {
            return !recorded[names.indexOf(each)];
          });
  } catch {
    droppable = [madeName];
  } finally {
    await store.close();
  }
  // Oldest first: the newest is the last to go.
  let removedMade = false;
  for (const name of droppable.slice(0, names.length - limit)) {
    await rm(join(place, name), { recursive: true, force: true });
    if (name === madeName) removedMade = true;
  }
  return removedMade;
}

async function takeAndRecord(
  paths: DataPaths,
  destination: string,
  at: Date,
  options: BackupOptions,
  offBoxHeld: boolean,
  confirm: () => Promise<void>,
) {
  let taken: Awaited<ReturnType<typeof takeBackup>>;
  try {
    taken = await takeBackup(paths, destination, at, options, offBoxHeld);
    // Still this run's folders, or nothing is recorded or pruned (third
    // review): a heartbeat that failed, or a lease another run took.
    await confirm();
  } catch (error) {
    await recordFailedBackup(paths.database, at, error, options);
    throw error;
  }
  const { recorded, logged, prune } = await recordTakenBackup(paths.database, at, taken, options);
  // Pruned only once the run is recorded (#2606 review H1): a run whose
  // record cannot be written removes no recorded snapshot.
  let removed = 0;
  let kept = true;
  if (prune) {
    for (const old of taken.prune) {
      await rm(old, { recursive: true, force: true });
      removed += 1;
    }
  } else if (options.keep !== undefined) {
    const limit = options.keep + UNRECORDED_ALLOWANCE;
    for (const made of [taken.snapshot, ...(taken.copiedTo === null ? [] : [taken.copiedTo])]) {
      if (
        (await capUnrecorded(paths.database, made, limit, at.getTime())) &&
        made === taken.snapshot
      ) {
        kept = false;
      }
    }
  }
  return {
    command: taken.command,
    snapshot: taken.snapshot,
    copiedTo: taken.copiedTo,
    rows: taken.rows,
    blobs: taken.blobs,
    removed,
    ms: taken.ms,
    offBox: taken.run.offBox,
    recorded,
    logged,
    kept,
  };
}

/**
 * The prefix a snapshot is written under until it is complete (#2606): a
 * run cut short — a stop past the grace period, a crash, a full disk —
 * leaves a `.partial-snapshot-…` directory, which `--keep` never counts and
 * a later run removes. Only a complete snapshot is renamed `snapshot-…`.
 */
export const PARTIAL = '.partial-';

/**
 * A partial snapshot last changed longer ago than this was left by a run
 * that died: a second guard behind the folder's lease.
 */
export const PARTIAL_AGE_MS = 6 * 60 * 60 * 1000;

/**
 * Removes the partial snapshots a run that died left in `place`. Called only
 * while holding `place`'s lease (`backup-lease.ts`); never removes `mine`,
 * this run's own; and — a second guard — removes only a partial last changed
 * more than {@link PARTIAL_AGE_MS} ago.
 */
async function removePartials(place: string, mine: string): Promise<void> {
  for (const name of await readdir(place)) {
    if (!name.startsWith(`${PARTIAL}snapshot-`) || name === mine) continue;
    const path = join(place, name);
    const changed = await stat(path).then(
      (found) => found.mtimeMs,
      () => undefined,
    );
    if (changed !== undefined && Date.now() - changed > PARTIAL_AGE_MS) {
      await rm(path, { recursive: true, force: true });
    }
  }
}

/**
 * `rename`, tried again a few times when Windows answers `EACCES` or `EPERM`
 * because a scanner holds a handle in the folder for a moment (second review).
 */
export async function renameRetrying(
  from: string,
  to: string,
  move: (from: string, to: string) => Promise<void> = rename,
): Promise<void> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      await move(from, to);
      return;
    } catch (error) {
      const code = (error as { code?: unknown }).code;
      if (attempt >= 4 || (code !== 'EACCES' && code !== 'EPERM')) throw error;
      await new Promise((resolve) => setTimeout(resolve, 100 * 2 ** attempt));
    }
  }
}

/** Free bytes an unprivileged process may write at `path`, or `null` when it cannot be read. */
async function freeBytesAt(path: string): Promise<number | null> {
  try {
    const space = await statfs(path);
    return space.bavail * space.bsize;
  } catch {
    return null;
  }
}

async function bytesUnder(root: string): Promise<number> {
  let total = 0;
  for (const file of await filesUnder(root)) total += (await stat(file)).size;
  return total;
}

/**
 * Takes the snapshot, and copies it off the box. Removes NOTHING: it answers
 * the old snapshots `--keep` would remove, and `backup` removes them once the
 * run is recorded.
 *
 * The off-box copy runs in a child process under a watchdog (#2626,
 * {@link copyOffBox}): a share that stops answering blocks the child, not this
 * run, and the watchdog kills it. A copy the watchdog stopped is an off-box
 * `failed`, and the run touches that place no more: its partial copy is left
 * for a later run's cleanup ({@link removePartials}), and its free space is
 * not read.
 */
async function takeBackup(
  paths: DataPaths,
  destination: string,
  at: Date,
  options: BackupOptions,
  offBoxHeld: boolean,
) {
  const started = performance.now();
  const name = `snapshot-${stamp(at)}`;
  const snapshot = join(destination, name);
  await removePartials(destination, `${PARTIAL}${name}`);
  const partial = join(destination, `${PARTIAL}${name}`);
  let manifest: Manifest;
  let blobs: string[];
  try {
    await mkdir(partial, { recursive: true });
    const database = join(partial, DATABASE_FILE);
    vacuumInto(paths.database, database);
    // The snapshot does not hold a "back up now" as waiting (#2606 review
    // L1): this run serves it, so restoring the snapshot would ask again.
    forgetRunState(database);
    blobs = await blobFiles(paths.blobs);
    if (blobs.length > 0) {
      await cp(join(paths.blobs, 'objects'), join(partial, BLOBS_DIRECTORY, 'objects'), {
        recursive: true,
      });
    }
    manifest = {
      takenAt: at.toISOString(),
      rows: rowCounts(database),
      blobs: blobs.length,
      databaseSha256: await sha256Of(database),
    };
    await writeFile(join(partial, MANIFEST), `${JSON.stringify(manifest, null, 2)}\n`);
    await renameRetrying(partial, snapshot);
  } catch (error) {
    await rm(partial, { recursive: true, force: true }).catch(() => undefined);
    throw error;
  }

  // A copy that fails leaves the snapshot taken and recorded (#2606): the
  // record says `failed`, and the off-box place's older copies are not
  // pruned, so a drive that is full or gone keeps what it had.
  const sizeBytes = await bytesUnder(snapshot);
  let copiedTo: string | null = null;
  let offBox: 'copied' | 'failed' | 'not-configured' = 'not-configured';
  let offBoxHung = false;
  if (options.copyTo !== undefined) {
    const copy = join(options.copyTo, name);
    const partialCopy = join(options.copyTo, `${PARTIAL}${name}`);
    const watchdog = options.offBoxWatchdog ?? OFF_BOX_WATCHDOG;
    try {
      if (!offBoxHeld) throw new Error('the off-box place is not this run’s');
      await removePartials(options.copyTo, `${PARTIAL}${name}`);
      const copied = await copyOffBox(
        snapshot,
        partialCopy,
        offBoxLimitMs(sizeBytes, watchdog),
        watchdog.copier ?? COPIER,
        watchdog.timer ?? startTimer,
      );
      if (copied === 'stopped') offBoxHung = true;
      if (copied !== 'copied') throw new Error('the off-box copy did not finish');
      await renameRetrying(partialCopy, copy);
      copiedTo = copy;
      offBox = 'copied';
    } catch {
      offBox = 'failed';
      // A share that hung is not touched again: its partial copy is a later run's to remove.
      if (!offBoxHung) {
        await rm(partialCopy, { recursive: true, force: true }).catch(() => undefined);
      }
    }
  }
  const prune: string[] = [];
  if (options.keep !== undefined) {
    // By COUNT, the newest `--keep` of each place: the names sort by time.
    const places = [
      destination,
      ...(offBox === 'copied' && options.copyTo !== undefined ? [options.copyTo] : []),
    ];
    for (const place of places) {
      const snapshots = (await readdir(place))
        .filter((each) => each.startsWith('snapshot-'))
        .sort();
      for (const old of snapshots.slice(0, Math.max(0, snapshots.length - options.keep))) {
        prune.push(join(place, old));
      }
    }
  }
  const run: BackupRun = {
    outcome: 'done',
    at: Math.floor(at.getTime() / 1000),
    snapshot: name,
    rows: Object.values(manifest.rows).reduce((sum, n) => sum + n, 0),
    blobs: manifest.blobs,
    databaseSha256: manifest.databaseSha256,
    sizeBytes,
    offBox,
    removed: prune.length,
    backupsFreeBytes: await freeBytesAt(destination),
    offBoxFreeBytes:
      options.copyTo === undefined || offBoxHung ? null : await freeBytesAt(options.copyTo),
    intervalSeconds: options.intervalSeconds ?? null,
  };
  return {
    command: 'backup',
    snapshot,
    copiedTo,
    rows: manifest.rows,
    blobs: manifest.blobs,
    ms: Math.round(performance.now() - started),
    run,
    prune,
  };
}

/**
 * A taken snapshot's record and its operator log entry, in ONE transaction
 * (#2606, #2602): the record, the 30-day pruning of old records, the owner's
 * request marked served, and the entry commit together or not at all. As
 * for any file command, a record that cannot be written leaves the snapshot
 * taken: `recorded` and `logged` are false, and anything but a database from
 * before these tables says so on standard error.
 *
 * `prune` says whether the old snapshots may be removed: when the run is
 * recorded, or the database has no record tables to write (one from before
 * migration 0042, which pruned as it always had). A record that FAILED to be
 * written prunes nothing (#2606 review H1).
 */
async function recordTakenBackup(
  database: string,
  at: Date,
  taken: { readonly run: BackupRun & { readonly outcome: 'done' } },
  options: BackupOptions,
): Promise<{ readonly recorded: boolean; readonly logged: boolean; readonly prune: boolean }> {
  const store = openServingStore(database);
  try {
    await store.recordOperatorAction(
      { actor: FROM_THE_CLI, action: 'backup', at: secondsOf(() => at) },
      async (inside) => {
        const { served } = await inside.recordBackup(taken.run, options.requestId);
        const detail = [
          `blobs=${String(taken.run.blobs)}`,
          `removed=${String(taken.run.removed)}`,
          ...(taken.run.offBox === 'failed' ? ['offbox_failed'] : []),
          ...(served ? ['requested'] : []),
        ].join(',');
        return { outcome: 'done', detail, value: undefined };
      },
    );
    return { recorded: true, logged: true, prune: true };
  } catch (error) {
    const noTables = error instanceof Error && /no such table/.test(error.message);
    if (!noTables) process.stderr.write(unloggedSentence('backup', unloggedBecause(error)));
    return { recorded: false, logged: false, prune: noTables };
  } finally {
    await store.close();
  }
}

/**
 * A failed run's record — by its error's name — and its `failed` entry
 * (#2606). The record is its own transaction: an operator action that throws
 * keeps nothing it wrote. A request it was serving is marked served by it,
 * so a run that fails is not retried every 30 s; the owner sees it failed and
 * asks again. When even that record cannot be written, `backup-loop` holds
 * the request back for an interval itself (#2606 review H1).
 */
async function recordFailedBackup(
  database: string,
  at: Date,
  error: unknown,
  options: BackupOptions,
): Promise<void> {
  if (!existsSync(database)) return;
  const store = openServingStore(database);
  try {
    await store
      .recordBackup(
        {
          outcome: 'failed',
          at: Math.floor(at.getTime() / 1000),
          error: errorName(error),
          intervalSeconds: options.intervalSeconds ?? null,
        },
        options.requestId,
      )
      .catch(() => undefined);
    await store
      .recordOperatorAction(
        { actor: FROM_THE_CLI, action: 'backup', at: secondsOf(() => at) },
        () => {
          throw error;
        },
      )
      .catch(() => undefined);
  } finally {
    await store.close();
  }
}

/** A snapshot directory's name, and the time it names, Unix ms. */
function snapshotTime(name: string): number | undefined {
  const parts = /^snapshot-(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z$/.exec(name);
  if (parts === null) return undefined;
  const [, day, hours, minutes, seconds, ms] = parts;
  const at = Date.parse(
    `${day ?? ''}T${hours ?? ''}:${minutes ?? ''}:${seconds ?? ''}.${ms ?? ''}Z`,
  );
  return Number.isNaN(at) ? undefined : at;
}

/**
 * The newest complete snapshot in `folder` by the time its name holds, or
 * `undefined` — ignoring any named after `now`, which a wrong clock made and
 * which would otherwise hold off every run after each restart (third review F6).
 */
async function newestSnapshotIn(
  folder: string,
  now: number,
): Promise<{ readonly name: string; readonly at: number } | undefined> {
  let names: string[];
  try {
    names = await readdir(folder);
  } catch {
    return undefined;
  }
  let newest: { readonly name: string; readonly at: number } | undefined;
  for (const name of names) {
    const at = snapshotTime(name);
    if (at !== undefined && at <= now && (newest === undefined || at > newest.at)) {
      newest = { name, at };
    }
  }
  return newest;
}

/** How often `backup-loop` looks for the owner's "back up now" (#2606): within 30 s. */
export const BACKUP_POLL_SECONDS = 30;

/** What `backup-loop` writes to standard error when it cannot read the database: no path, no value. */
export const LOOP_CANNOT_READ =
  'operator: backup-loop could not read the database for a waiting request; it tries again shortly.\n';

/** `ms`, or less when `signal` is aborted first. */
function waitFor(ms: number, signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted === true) {
      resolve();
      return;
    }
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal?.removeEventListener('abort', done);
      resolve();
    }
    signal?.addEventListener('abort', done, { once: true });
  });
}

/**
 * The home deployment's `backup` service (#2606): `backup` every
 * `intervalSeconds`, and within {@link BACKUP_POLL_SECONDS} of the owner's
 * "back up now" — until `signal` is aborted.
 *
 * - **On the interval, as the shell loop it replaces did**: a run, then the
 *   interval, then a run. The first is due an interval after the service's
 *   newest recorded run, so a restart does not take an extra snapshot (and
 *   prune an older one); with none recorded, at once.
 * - **A request is served once.** The run that serves it marks it served in
 *   the same transaction as its record (`SqlStore.recordBackup`), and a
 *   request waits in the database, so a restart serves it after. Every run
 *   restarts the interval.
 * - **A failure never makes it run more often than its interval** (#2606
 *   review H1). A request it tried and that is still waiting — its record
 *   could not be written — is not tried again until an interval has passed,
 *   remembered here and not in the database, which is what failed. Across a
 *   restart the folder remembers: the newest snapshot no record names holds
 *   off every run for an interval after it (second review M1). And a run
 *   whose record failed removes no older snapshot, and keeps at most
 *   `--keep` + {@link UNRECORDED_ALLOWANCE} in a place (`backup`).
 * - **It keeps going.** A failed run is recorded by its error's name and the
 *   loop carries on; a database it cannot read is tried again at the next poll.
 *
 * It opens the database only for a moment at each poll and run, never
 * holding a connection between them.
 */
export async function backupLoop(
  paths: DataPaths,
  destination: string,
  options: Omit<BackupOptions, 'requestId'> & {
    readonly intervalSeconds: number;
    readonly signal?: AbortSignal;
    /** How the loop waits: a test's moves its clock. */
    readonly wait?: (ms: number) => Promise<void>;
    /** Each run's report, or a failed run's error name. */
    readonly report?: (line: unknown) => void;
  },
) {
  if (!Number.isInteger(options.intervalSeconds) || options.intervalSeconds < 1) {
    throw new CommandError('--interval is a whole number of seconds, 1 or more.');
  }
  if (options.keep !== undefined && (!Number.isInteger(options.keep) || options.keep < 1)) {
    throw new CommandError('--keep is a whole number of snapshots, 1 or more.');
  }
  const clock = options.now ?? (() => new Date());
  const wait = options.wait ?? ((ms: number) => waitFor(ms, options.signal));
  const report =
    options.report ?? ((line: unknown) => process.stdout.write(`${JSON.stringify(line)}\n`));
  const intervalMs = options.intervalSeconds * 1000;
  // A function, so each check reads the signal as it is then.
  const stopped = (): boolean => options.signal?.aborted === true;
  let nextDue: number | undefined;
  let runs = 0;
  /** When each request was last tried, Unix ms: in memory, as the database is what may be failing. */
  const attempted = new Map<number, number>();
  /**
   * Until when no run starts at all, Unix ms (second review M1): an interval
   * after the newest snapshot in the folder that no record names — a run
   * whose record failed, before a restart, or the shell loop's before
   * #2606 — so neither a restart nor a waiting request takes another early.
   */
  let quietUntil = Number.NEGATIVE_INFINITY;
  while (!stopped()) {
    let pending: { readonly id: number } | undefined;
    try {
      const store = openServingStore(paths.database);
      try {
        if (nextDue === undefined) {
          const last = await store.newestServiceBackup(false);
          // Never later than an interval from now, whatever the clock said
          // when that record was written (#2606 review).
          const now = clock().getTime();
          nextDue =
            last === undefined ? now : Math.min(last.at * 1000 + intervalMs, now + intervalMs);
          const onDisk = await newestSnapshotIn(destination, now);
          // Against every record, not only the newest (third review F6).
          if (onDisk !== undefined && !(await store.hasBackupRecord(onDisk.name))) {
            quietUntil = Math.min(onDisk.at + intervalMs, now + intervalMs);
            nextDue = Math.max(nextDue, quietUntil);
          }
        }
        pending = await store.pendingBackupRequest();
      } finally {
        await store.close();
      }
    } catch {
      process.stderr.write(LOOP_CANNOT_READ);
      await wait(BACKUP_POLL_SECONDS * 1000);
      continue;
    }
    const now = clock().getTime();
    const tried = pending === undefined ? undefined : attempted.get(pending.id);
    const served =
      pending !== undefined &&
      now >= quietUntil &&
      (tried === undefined || now - tried >= intervalMs)
        ? pending.id
        : undefined;
    if (served !== undefined || now >= nextDue) {
      if (served !== undefined) attempted.set(served, now);
      try {
        report(
          await backup(paths, destination, {
            ...(options.keep === undefined ? {} : { keep: options.keep }),
            ...(options.copyTo === undefined ? {} : { copyTo: options.copyTo }),
            ...(options.offBoxWatchdog === undefined
              ? {}
              : { offBoxWatchdog: options.offBoxWatchdog }),
            now: clock,
            intervalSeconds: options.intervalSeconds,
            ...(served === undefined ? {} : { requestId: served }),
          }),
        );
      } catch (error) {
        report({ command: 'backup', failed: errorName(error) });
      }
      runs += 1;
      nextDue = clock().getTime() + intervalMs;
    }
    if (stopped()) break;
    await wait(Math.min(BACKUP_POLL_SECONDS * 1000, Math.max(0, nextDue - clock().getTime())));
  }
  return { command: 'backup-loop', runs };
}

export async function verify(paths: DataPaths) {
  if (!existsSync(paths.database)) throw new CommandError('There is no database to verify.');
  return {
    command: 'verify',
    integrity: integrityOk(paths.database),
    rows: rowCounts(paths.database),
    blobs: (await blobFiles(paths.blobs)).length,
  };
}

export async function restore(
  { database, blobs }: DataPaths,
  snapshot: string,
  options: {
    readonly force?: boolean;
    /** `OYL_INSTANCE_SECRET_KEY` and `OYL_INSTANCE_ORIGIN`, for the rotation it ends with (#1189). */
    readonly keys?: KeyEnvironment;
  } = {},
) {
  // A name that ends in a slash would put the copies INSIDE the folder they are for (#5164).
  const paths: DataPaths = { database: resolve(database), blobs: resolve(blobs) };
  // The whole command, its log entry too: one refused because another runs opens nothing (#5164).
  return holdingThePlace(paths.database, async () => {
    // Logged into the database it RESTORED, once the data is in place and checked.
    const { value, logged } = await loggedAfter(
      paths.database,
      'restore',
      () => placeRestore(paths, snapshot, options),
      (done) =>
        `blobs=${String(done.blobs)},${done.keys.rotated ? 'keys_rotated' : 'keys_not_rotated'}`,
    );
    return { ...value, logged };
  });
}

/**
 * Every file SQLite reads as part of the database at `path`: itself, its
 * write-ahead log and that log's index, and its rollback journal. ⚠️ A journal
 * left beside a restored copy is played back into it at the first open
 * (#5124), whatever mode the database is in. SQLite reads no other file by
 * name: a super-journal is named only from inside a journal.
 */
const DATABASE_SUFFIXES = ['', '-journal', '-wal', '-shm'] as const;

/** Remove the database at `path` and each of those: a link itself, never what it points at. */
async function removeDatabase(path: string): Promise<void> {
  for (const suffix of DATABASE_SUFFIXES)
    await rm(`${path}${suffix}`, { recursive: true, force: true });
}

/** What went wrong with a file, for a sentence: the system's own code, SQLite's, else the error's name. */
function fileProblem(error: unknown): string {
  const code = (error as { readonly code?: unknown } | null)?.code;
  return sqliteCode(error) === undefined && typeof code === 'string'
    ? code
    : unloggedBecause(error);
}

/** Said of a restore that stopped before the database was replaced. */
const STILL_THERE = ' The database that was in place is still there, with everything it held.';

/** What a copy has to be before it takes a name: on the disk, and not only in the system's memory. */
async function syncFile(path: string): Promise<void> {
  // Windows flushes only through a handle that may write.
  const file = await open(path, process.platform === 'win32' ? 'r+' : 'r');
  try {
    await file.sync();
  } finally {
    await file.close();
  }
}

/** The names in a folder, on the disk. Windows has no such call, and needs none. */
async function syncFolder(path: string): Promise<void> {
  if (process.platform !== 'win32') await syncFile(path);
}

/** Every file and folder under `path`, and `path`, on the disk. */
async function syncTree(path: string): Promise<void> {
  const entries = await readdir(path, { withFileTypes: true });
  for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const each = join(path, entry.name);
    await (entry.isDirectory() ? syncTree(each) : syncFile(each));
  }
  await syncFolder(path);
}

/** How long {@link settleDatabase} waits for another connection: none should be open. */
const SETTLE_WAIT_MS = 1_000;

/**
 * Put what is still only in the write-ahead log of the database at `path` into
 * the database itself (#5164), so that removing the log takes nothing from
 * it: an instance that was killed leaves its last changes there.
 *
 * ⚠️ **It stops the restore unless the log is empty afterwards**: on a full
 * disk, a file that may not be written, or another reader, the log alone holds
 * those changes. Only a database SQLite calls corrupt, or no database, is
 * `unreadable` and replaced as it is: that is what a restore is often for.
 */
async function settleDatabase(path: string): Promise<'settled' | 'unreadable'> {
  const name = basename(path);
  const log = async () => {
    const there = await lstat(`${path}-wal`).catch(() => undefined);
    // A link there is not the database's own, and SQLite opens none.
    return there?.isFile() === true ? there.size : 0;
  };
  if ((await log()) === 0) return 'settled';
  const stopped = (why: string, todo: string) =>
    new CommandError(
      `The restore stopped: the last changes to ${name} are only in ${name}-wal, and could not be put into it (${why}).${STILL_THERE} ${todo}, then do the restore again.`,
    );
  let busy: boolean;
  try {
    const database = openDatabase(path, { busyTimeoutMilliseconds: SETTLE_WAIT_MS });
    try {
      const row = database.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get();
      busy = row?.busy !== 0;
    } finally {
      database.close();
    }
  } catch (error) {
    const code = sqliteCode(error);
    if (code === SQLITE_CORRUPT || code === SQLITE_NOTADB) return 'unreadable';
    if (code !== SQLITE_BUSY) {
      throw stopped(fileProblem(error), 'Make room on the disk, or make the file writable');
    }
    busy = true;
  }
  if (busy || (await log()) > 0) {
    throw stopped('another program has it open', 'Stop the instance and the backup service');
  }
  return 'settled';
}

/**
 * The checked copy at `staged` in place of the database at `path` (#5164):
 * what is beside the old one goes first, and the copy then takes the name in
 * ONE rename. Until that rename the old database is there, with all it held;
 * from it on, the new one is. Neither is ever read with the other's files,
 * which SQLite would play back into it.
 *
 * The rollback journal goes before the old one is opened: every opener here
 * sets the write-ahead log (`node-sqlite.ts`), so a journal is not the
 * database's own, and opening it would play that journal in (#5124).
 *
 * A link at the name is replaced itself and never followed. A folder there is
 * removed first: no rename puts a file over one.
 */
async function replaceDatabase(staged: string, path: string): Promise<void> {
  const there = await lstat(path).catch(() => undefined);
  let kept = there === undefined || there.isDirectory() ? '' : STILL_THERE;
  const remove = async (name: string) => {
    try {
      await rm(name, { recursive: true, force: true });
    } catch (error) {
      throw new CommandError(
        `The restore stopped: ${basename(name)} could not be removed (${fileProblem(error)}).${kept} Remove ${basename(name)} by hand, then do the restore again.`,
      );
    }
  };
  await remove(`${path}-journal`);
  // What could not be read before is not said to be there still.
  if (there?.isFile() === true && (await settleDatabase(path)) === 'unreadable') kept = '';
  await remove(`${path}-shm`);
  await remove(`${path}-wal`);
  if (there?.isDirectory() === true) await remove(path);
  try {
    await renameRetrying(staged, path);
  } catch (error) {
    throw new CommandError(
      `The restore stopped: the checked copy could not take the database’s place (${fileProblem(error)}).${kept} Do the restore again.`,
    );
  }
}

/** Where the files a restore replaces wait until the new ones are in place. */
const asideOf = (blobs: string): string => `${blobs}.replaced`;

/**
 * The checked files at `staged` in place of the folder at `path`: REPLACED,
 * not merged, so a blob the snapshot does not hold is not left behind. The old
 * folder is moved aside and removed only once the new one is in place (#5164).
 * Answers whether some of it could not be removed.
 */
async function replaceBlobs(staged: string, path: string, database: string): Promise<boolean> {
  const aside = asideOf(path);
  try {
    // The database's own rename, before the files that go with the old one.
    for (const folder of new Set([dirname(database), dirname(path)])) await syncFolder(folder);
    if (await isThere(path)) await renameRetrying(path, aside);
    await renameRetrying(staged, path);
    await syncFolder(dirname(path));
  } catch (error) {
    throw new CommandError(
      `The restore stopped part way (${fileProblem(error)}): the database is the snapshot’s now, but its files are not all in place. Do the same restore again, with --force, before you start the instance.`,
    );
  }
  try {
    await rm(aside, { recursive: true, force: true });
    return false;
  } catch (error) {
    // Everything restored is in place: the command goes on, and says what is left.
    process.stderr.write(
      `operator: the restore is in place, but the files it replaced could not all be removed (${fileProblem(error)}). Remove ${basename(aside)} by hand: it holds riders’ files from before. The next restore tries that first, and stops if it cannot.\n`,
    );
    return true;
  }
}

/**
 * Whether a volume is mounted at `path` itself: no rename can move it. Read
 * from Linux's own list, where the containers run. Two volumes of one disk
 * have the same device number, so that would not tell.
 */
async function isMount(path: string): Promise<boolean> {
  const mounts = await readFile('/proc/self/mountinfo', 'utf8').catch(() => '');
  const folder = await realpath(dirname(path)).catch(() => undefined);
  if (folder === undefined) return false;
  // The fifth field, in which a space and the like are written in octal.
  const at = mounts
    .split('\n')
    .map((line) =>
      line
        .split(' ')[4]
        ?.replace(/\\([0-7]{3})/g, (_, octal: string) => String.fromCharCode(parseInt(octal, 8))),
    );
  return at.includes(join(folder, basename(path)));
}

/** One restore at a time into `database`'s place (#5164): two would use the same names. */
async function holdingThePlace<T>(database: string, work: () => Promise<T>): Promise<T> {
  const path = `${database}.restore-lock`;
  let release: (() => void) | undefined;
  try {
    await mkdir(dirname(path), { recursive: true });
    // Never through a link, to a file somewhere else.
    if ((await lstat(path).catch(() => undefined))?.isSymbolicLink() === true) await rm(path);
    release = holdFile(path);
  } catch (error) {
    throw new CommandError(
      `The restore could not use ${basename(path)} (${fileProblem(error)}). Nothing in place was changed. Remove it by hand if it is there, check that its folder can be written to, then do the restore again.`,
    );
  }
  if (release === undefined) {
    throw new CommandError(
      'Another restore into the same place is still running. This one changed nothing.',
    );
  }
  try {
    return await work();
  } finally {
    release();
  }
}

async function placeRestore(
  paths: DataPaths,
  snapshot: string,
  options: { readonly force?: boolean; readonly keys?: KeyEnvironment },
) {
  const started = performance.now();
  const manifestPath = join(snapshot, MANIFEST);
  if (!existsSync(manifestPath))
    throw new CommandError('That is not a snapshot: it has no manifest.');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as Manifest;
  const source = join(snapshot, DATABASE_FILE);
  if ((await sha256Of(source)) !== manifest.databaseSha256) {
    throw new CommandError('The snapshot’s database is not the one its manifest describes.');
  }
  if (existsSync(paths.database) && options.force !== true) {
    throw new CommandError(
      'There is a database in place already. Stop the instance, and pass --force to replace it.',
    );
  }
  // Built and CHECKED beside the live data, and only then moved into place:
  // a restore that does not match its snapshot leaves the data exactly as it
  // was (#895's review, N1), which is what `deploy.sh` tells an operator.
  if (await isMount(paths.blobs)) {
    throw new CommandError(
      `The restore stopped: ${basename(paths.blobs)} is a volume of its own, so its folder cannot be replaced. Nothing in place was changed. Set OYL_INSTANCE_BLOBS to a folder inside that volume, then do the restore again. Once it has finished, remove the old files at the top of that volume by hand: they are riders’ files from before.`,
    );
  }
  const placed = await placeChecked(paths, snapshot, manifest, options);
  return { ...placed, ms: Math.round(performance.now() - started) };
}

/** {@link placeRestore} once nobody else is at it: the copies, their checks, and the exchange. */
async function placeChecked(
  paths: DataPaths,
  snapshot: string,
  manifest: Manifest,
  options: { readonly keys?: KeyEnvironment },
) {
  const source = join(snapshot, DATABASE_FILE);
  const stagedDatabase = `${paths.database}.restoring`;
  const stagedBlobs = `${paths.blobs}.restoring`;
  const aside = asideOf(paths.blobs);
  /**
   * An earlier restore stopped between its two renames: the database in place
   * has no files, and the ones before them wait in `aside` (#5164).
   */
  const unfinished =
    (await isThere(paths.database)) && !(await isThere(paths.blobs)) && (await isThere(aside));
  /** What a restore that stops before the exchange leaves, for the end of its message. */
  const dropCopies = async (): Promise<string> => {
    await removeDatabase(stagedDatabase).catch(() => undefined);
    await rm(stagedBlobs, { recursive: true, force: true }).catch(() => undefined);
    const names = [...DATABASE_SUFFIXES.map((suffix) => `${stagedDatabase}${suffix}`), stagedBlobs];
    const left: string[] = [];
    for (const name of names) if (await isThere(name)) left.push(basename(name));
    const copies =
      left.length === 0
        ? ''
        : ` The copy of the snapshot, which holds riders’ data, could not all be removed: ${left.join(', ')}. The next restore tries that first, and stops if it cannot: then remove it by hand.`;
    return unfinished
      ? `${copies} An earlier restore stopped part way, and the files of the database in place are missing: do not start the instance before a restore has finished.`
      : copies;
  };
  let checked: { readonly rows: Record<string, number>; readonly blobs: number };
  try {
    checked = await stageAndCheck();
  } catch (error) {
    // Nothing was replaced: the copies go, so that they do not fill the disk.
    const after = await dropCopies();
    if (error instanceof CommandError) throw new CommandError(`${error.message}${after}`);
    const left = await isThere(aside);
    throw new CommandError(
      `The restore stopped while it copied and checked the snapshot (${fileProblem(error)}). Nothing in place was changed. If the disk is full, make room, then do the restore again.${left ? ` ${basename(aside)}, which an earlier restore left, takes room too.` : ''}${after}`,
    );
  }

  // Into place, the database first. Stopped at any point, this leaves a whole
  // database at its name, and the same restore done again finishes it (#5164).
  try {
    try {
      // What an earlier restore could not remove, or was stopped before: only
      // now, when the new files are known to be good and on the disk. While
      // no files are in place, they stay until the new ones are.
      if (!unfinished) await rm(aside, { recursive: true, force: true });
    } catch (error) {
      throw new CommandError(
        `The restore stopped: ${basename(aside)}, which an earlier restore left, could not be removed (${fileProblem(error)}). Nothing in place was changed. Remove it by hand, then do the restore again.`,
      );
    }
    await replaceDatabase(stagedDatabase, paths.database);
  } catch (error) {
    const after = await dropCopies();
    if (!(error instanceof CommandError)) throw error;
    throw new CommandError(`${error.message}${after}`);
  }
  const oldFilesLeft = await replaceBlobs(stagedBlobs, paths.blobs, paths.database);
  return {
    command: 'restore',
    takenAt: manifest.takenAt,
    integrity: true,
    ...checked,
    keys: await rotateAfterRestore(paths, options.keys ?? {}),
    // Said only when it is so: `deploy.sh` shows it, since it hides the sentence.
    ...(oldFilesLeft ? { oldFilesLeft } : {}),
  };

  async function stageAndCheck() {
    await removeDatabase(stagedDatabase);
    await rm(stagedBlobs, { recursive: true, force: true });
    await cp(source, stagedDatabase);
    const blobSource = join(snapshot, BLOBS_DIRECTORY, 'objects');
    await mkdir(join(stagedBlobs, 'objects'), { recursive: true });
    if (existsSync(blobSource)) {
      await cp(blobSource, join(stagedBlobs, 'objects'), { recursive: true });
    }

    // Judged, not assumed: SQLite's own check, every count, every blob's content.
    const integrity = integrityOk(stagedDatabase);
    const rows = rowCounts(stagedDatabase);
    const blobs = await blobFiles(stagedBlobs);
    const mismatched: string[] = [];
    for (const blob of blobs) {
      const name = blob.split(/[\\/]/).at(-1) ?? '';
      if ((await sha256Of(blob)) !== name) mismatched.push(name.slice(0, 12));
    }
    const rowsMatch = JSON.stringify(rows) === JSON.stringify(manifest.rows);
    const blobsMatch = blobs.length === manifest.blobs && mismatched.length === 0;
    if (!integrity || !rowsMatch || !blobsMatch) {
      throw new CommandError(
        `The restore does not match its snapshot: integrity ${String(integrity)}, rows ${String(rowsMatch)}, blobs ${String(blobsMatch)}. Nothing in place was changed.`,
      );
    }
    // A rename can outlast a power cut that the copy's own content does not.
    await syncFile(stagedDatabase);
    await syncTree(stagedBlobs);
    return { rows, blobs: blobs.length };
  }
}

/** What the instance-key commands and `restore` read from the environment (#1189). */
export interface KeyEnvironment {
  /** `OYL_INSTANCE_SECRET_KEY`. */
  readonly secret?: string | undefined;
  /** `OYL_INSTANCE_ORIGIN`. */
  readonly origin?: string | undefined;
  /** The box's clock, Unix seconds; the real one unless a test's. */
  readonly now?: () => number;
}

/** The secret's bytes and the origin, or a refusal naming the variable — never its value. */
function keyEnvironment(environment: KeyEnvironment): {
  readonly secret: Uint8Array | undefined;
  readonly origin: string | null;
} {
  const read = readSecretKey(environment.secret);
  if (read.kind === 'malformed') throw new CommandError(SECRET_KEY_MALFORMED);
  const config = readServerConfig({ origin: environment.origin }, 1);
  if (!config.ok) throw new CommandError(config.problems.join(' '));
  return { secret: read.kind === 'ok' ? read.bytes : undefined, origin: config.config.origin };
}

/** The key actions whose `no-keys` is a refusal: there is nothing to rotate until `init` (#2618). */
const NO_KEYS_REFUSED: readonly OperatorAction[] = [
  'instance_key_rotate',
  'instance_key_rotate_identity',
];

/**
 * `operation` over the instance's keys — as an operator action when `action`
 * is named (#2602): the keys over the action's store, so what it writes and
 * its log entry commit together. `show` and the rotation inside `restore`
 * (logged as the restore) name none.
 */
async function withInstanceKeys<T>(
  paths: DataPaths,
  environment: KeyEnvironment,
  operation: (keys: InstanceKeys) => Promise<T>,
  action?: OperatorAction,
): Promise<T> {
  if (!existsSync(paths.database)) throw new CommandError('There is no database here.');
  const { secret, origin } = keyEnvironment(environment);
  const store = openServingStore(paths.database);
  const now = environment.now ?? (() => Math.floor(Date.now() / 1000));
  // #3913: whether this Node can make and use the X-Wing key.
  const xwing = await xwingAvailable();
  const keysOver = (over: SqlStore): InstanceKeys =>
    createInstanceKeys({ store: over, secret, origin, now, xwing });
  try {
    if (action === undefined) return await operation(keysOver(store));
    return await asOperatorAction(
      store,
      action,
      async (inside) => {
        try {
          return await operation(keysOver(inside));
        } catch (error) {
          // A missing secret or origin is a refusal, logged `refused`, not a
          // failure — and so is a rotation with no keys to rotate (#2618).
          // `init`'s `no-keys`, after a race `maintain` lost, stays `failed`.
          if (
            error instanceof InstanceKeysUnavailable &&
            (error.code === 'no-secret' ||
              error.code === 'no-origin' ||
              (error.code === 'no-keys' && NO_KEYS_REFUSED.includes(action)))
          ) {
            return new Refused(error.message);
          }
          throw error;
        }
      },
      undefined,
      () => new Date(now() * 1000),
    );
  } catch (error) {
    // A fixed sentence naming the variable; never a key.
    if (error instanceof InstanceKeysUnavailable) throw new CommandError(error.message);
    throw error;
  } finally {
    await store.close();
  }
}

/**
 * The rotation `restore` ends with (ADR 0047 D-5): a new encryption key with
 * a serial of at least now, above every key the restored database issued.
 * Reported, never thrown: the data is already in place and checked.
 */
async function rotateAfterRestore(paths: DataPaths, environment: KeyEnvironment) {
  try {
    return await withInstanceKeys(paths, environment, async (keys) => {
      const shown = await keys.show().catch((error: unknown) => {
        // A snapshot from before the keys existed: nothing to rotate.
        if (error instanceof InstanceKeysUnavailable && error.code === 'no-keys') return undefined;
        throw error;
      });
      if (shown === undefined) return { rotated: false, problem: NO_KEYS_SENTENCE };
      const rotated = await keys.rotate();
      return { rotated: true, serial: rotated.serial, keyId: rotated.keyId };
    });
  } catch (error) {
    return {
      rotated: false,
      problem: error instanceof CommandError ? error.message : 'the keys could not be rotated',
    };
  }
}

/** The actions `instance-key` takes. */
export type InstanceKeyAction =
  | { readonly action: 'init' }
  | { readonly action: 'show' }
  | {
      readonly action: 'rotate';
      readonly dropOld: boolean;
      readonly serialAbove?: number;
      /** `--hybrid` (#3913, ADR 0109 D-7 phase 1): make the first X-Wing key in this rotation. */
      readonly hybrid?: boolean;
    }
  | { readonly action: 'rotate-identity'; readonly compromised: boolean }
  | { readonly action: 'reset' };

/** `instance-key …` (#1189, ADR 0047 D-5, D-6): the instance's own keys. Never a private byte. */
export async function instanceKey(
  paths: DataPaths,
  action: InstanceKeyAction,
  environment: KeyEnvironment,
) {
  if (
    action.action === 'rotate' &&
    action.serialAbove !== undefined &&
    !(Number.isSafeInteger(action.serialAbove) && action.serialAbove >= 0)
  ) {
    throw new CommandError('--serial-above is a whole number: the serial a device names.');
  }
  const logged: Readonly<Record<InstanceKeyAction['action'], OperatorAction | undefined>> = {
    init: 'instance_key_init',
    show: undefined,
    rotate: 'instance_key_rotate',
    'rotate-identity': 'instance_key_rotate_identity',
    reset: 'instance_key_reset',
  };
  return withInstanceKeys(
    paths,
    environment,
    async (keys) => {
      const command = `instance-key ${action.action}`;
      switch (action.action) {
        case 'init': {
          const done = await keys.maintain();
          return { command, made: done.made, ...(await keys.show()) };
        }
        case 'show':
          return { command, ...(await keys.show()) };
        case 'rotate':
          return {
            command,
            ...(await keys.rotate({
              dropOld: action.dropOld,
              ...(action.serialAbove === undefined ? {} : { serialAbove: action.serialAbove }),
              ...(action.hybrid === true ? { hybrid: true } : {}),
            })),
          };
        case 'rotate-identity':
          return {
            command,
            endorsed: !action.compromised,
            repin: 'every device pins again from the new card',
            ...(await keys.rotateIdentity({ compromised: action.compromised })),
          };
        case 'reset':
          return {
            command,
            repin: 'every device pins again from the new card',
            ...(await keys.reset()),
          };
      }
    },
    logged[action.action],
  );
}

/** The operator's secret, imported, or a refusal naming the variable and never its value. */
async function secretKey(text: string | undefined): Promise<SecretKey | undefined> {
  const read = readSecretKey(text);
  if (read.kind === 'malformed') throw new CommandError(SECRET_KEY_MALFORMED);
  return read.kind === 'ok' ? importSecretKey(read.bytes) : undefined;
}

/** What `model-key status` and `set` say of a held key: that it is held, never what it is. */
const KEY_HELD = 'a key is held';

/** The longest model name accepted. */
const MAXIMUM_MODEL_NAME = 200;

/**
 * `model-key set --url https://… --model <name>` (#1097): seal the key read
 * from STANDARD INPUT — never from the command line, where `ps` and a shell's
 * history would show it — under `OYL_INSTANCE_SECRET_KEY`, and hold it for
 * the operator. ADR 0046's Q9 ruling: the operator is *"the athlete whose
 * device holds `OYL_INSTANCE_OWNER_KEY`, the key that already makes them
 * moderator"*. Refused, writing nothing, when that variable is unset or its
 * device key is not a live key of an athlete here. Any number of other
 * riders may be registered (ruling 5); the key serves none of them
 * (`analysis/source.ts`).
 */
export async function modelKeySet(
  paths: DataPaths,
  options: {
    readonly url: string;
    readonly model: string;
    /** Standard input, exactly as read. */
    readonly input: string;
    readonly secret: string | undefined;
    /** `OYL_INSTANCE_OWNER_KEY`: the device key whose athlete is the operator. */
    readonly ownerKey: string | undefined;
    readonly now?: () => Date;
  },
) {
  const url = hostedUrlFrom(options.url);
  if (!url.ok) throw new CommandError(url.problem);
  const model = options.model.trim();
  if (model === '' || model.length > MAXIMUM_MODEL_NAME || !/^[\x21-\x7e]+$/.test(model)) {
    throw new CommandError('--model is the model’s name: printable characters, no spaces.');
  }
  const key = hostedKeyFrom(options.input);
  if (key === undefined) {
    throw new CommandError(
      'Standard input must hold the key and nothing else: one line of printable characters, no spaces.',
    );
  }
  const secret = await secretKey(options.secret);
  if (secret === undefined) {
    throw new CommandError(
      'OYL_INSTANCE_SECRET_KEY is not set: the key is encrypted under it, so it is needed to hold one.',
    );
  }
  const store = openServingStore(paths.database);
  try {
    // The owner key (ADR 0080 D-3): the environment's, else the claimed one (#2782).
    const ownerKey = options.ownerKey?.trim() || ((await store.claimedOwnerKey()) ?? '');
    if (ownerKey === '') {
      throw new CommandError(
        'OYL_INSTANCE_OWNER_KEY is not set and no owner has claimed this instance: the key is held for the operator, the athlete whose device holds the owner key. Nothing was written.',
      );
    }
    await asOperatorAction(
      store,
      'model_key_set',
      async (inside) => {
        const device = await inside.findDeviceKey(ownerKey);
        if (device === undefined || device.revokedAt !== null) {
          return new Refused(
            'OYL_INSTANCE_OWNER_KEY is not a device key of any athlete on this instance: the operator signs in first. Nothing was written.',
          );
        }
        const sealed = await sealHostedKey(secret, {
          athleteId: device.athleteId,
          url: url.url.href,
          model,
          key,
        });
        const put = await inside.putHostedModelKey(device.athleteId, {
          url: url.url.href,
          model,
          ...sealed,
          setAt: secondsOf(options.now),
        });
        if (put.outcome === 'no-athlete') {
          return new Refused(
            'The operator’s athlete is not on this instance. Nothing was written.',
          );
        }
        return put.outcome;
      },
      () => null,
      options.now,
    );
  } finally {
    await store.close();
  }
  return { command: 'model-key set', key: KEY_HELD, url: url.url.href, model };
}

/** `model-key status`: the URL, the model and that a key is held — never the key. */
export async function modelKeyStatus(paths: DataPaths, secretText: string | undefined) {
  const secret = await secretKey(secretText);
  const store = openServingStore(paths.database);
  try {
    const state = await hostedKeyState(store, secret);
    if (state.kind === 'none') return { command: 'model-key status', key: 'no key is held' };
    return {
      command: 'model-key status',
      key: KEY_HELD,
      url: state.url,
      model: state.model,
      readable: state.kind === 'held',
      ...(state.kind === 'unreadable' ? { problem: HOSTED_KEY_UNREADABLE } : {}),
      ...(state.kind === 'no-secret'
        ? { problem: 'OYL_INSTANCE_SECRET_KEY is not set, so the key cannot be read.' }
        : {}),
    };
  } finally {
    await store.close();
  }
}

/** `model-key clear`: the key gone, scrubbed (`SqlStore.clearHostedModelKey`). */
export async function modelKeyClear(paths: DataPaths, now?: () => Date) {
  const store = openServingStore(paths.database);
  try {
    const cleared = await asOperatorAction(
      store,
      'model_key_clear',
      // #3512: and every consent to its origin of a rider with no key of their own.
      (inside) => inside.clearHostedModelKey(secondsOf(now)),
      (held) => (held ? 'cleared' : 'none_held'),
      now,
    );
    return { command: 'model-key clear', cleared };
  } finally {
    await store.close();
  }
}

/**
 * `admin-code` (#2641, ADR 0069 D-1): a one-time code for the instance's own
 * admin pages, printed ONCE and stored only as its SHA-256. It lives ten
 * minutes, opens one session for the athlete holding
 * `OYL_INSTANCE_OWNER_KEY`, and minting it voids every unused code, so at
 * most one is live. The code and its `admin_code_minted` entry are written in
 * one transaction; the entry names no code (`voided_unused` when a live one
 * was voided). Whoever can run this on the host already holds more than the
 * code gives.
 *
 * With the admin listener's port set it prints `open` too: the address of the
 * pages on this machine, at the instance's own name (#5122, ADR 0130 D-2.9).
 */
export async function adminCode(
  paths: DataPaths,
  now?: () => Date,
  options: {
    /** `OYL_INSTANCE_ADMIN_LOOPBACK_PORT`: empty, there are no pages on this machine to name. */
    readonly port?: string | undefined;
  } = {},
) {
  const store = openServingStore(paths.database);
  try {
    const { code, sha256 } = await newAdminCode();
    const mintedAt = secondsOf(now);
    const expiresAt = mintedAt + ADMIN_CODE_LIFETIME_SECONDS;
    const { voided } = await asOperatorAction(
      store,
      'admin_code_minted',
      (inside) =>
        inside.mintAdminCode({ codeSha256: sha256, mintedAt, expiresAt, mintedBy: 'cli' }),
      (minted) => (minted.voided > 0 ? 'voided_unused' : null),
      now,
    );
    const port = options.port?.trim() ?? '';
    return {
      command: 'admin-code',
      code,
      ...(/^[0-9]{1,5}$/.test(port)
        ? { open: adminAddress(await adminHostLabel(store, mintedAt), Number(port)) }
        : {}),
      expiresAt: new Date(expiresAt * 1000).toISOString(),
      voidedUnused: voided > 0,
    };
  } finally {
    await store.close();
  }
}

/**
 * `admin-address new` (#5122, ADR 0130 D-2.9): another name for the admin
 * pages on this machine, and every session on them ended, in one transaction
 * with its `admin_address_changed` entry, which names neither name. For an
 * instance restored from another's backup, which has that one's name. The
 * passkeys made for the old name stop working and stay listed until they are
 * revoked, so the owner adds one again. Nothing but this changes the name.
 */
export async function adminAddressNew(
  paths: DataPaths,
  options: { readonly now?: () => Date; readonly port?: string | undefined } = {},
) {
  const store = openServingStore(paths.database);
  try {
    const label = newAdminHostLabel();
    const { sessionsEnded } = await asOperatorAction(
      store,
      'admin_address_changed',
      (inside) => inside.replaceAdminHost(label, secondsOf(options.now)),
      (done) => `sessions_ended=${String(done.sessionsEnded)}`,
      options.now,
    );
    const port = options.port?.trim() ?? '';
    return {
      command: 'admin-address new',
      name: adminHostName(label),
      ...(/^[0-9]{1,5}$/.test(port) ? { open: adminAddress(label, Number(port)) } : {}),
      sessionsEnded,
    };
  } finally {
    await store.close();
  }
}

/**
 * `owner-claim reset` (#2782, ADR 0080 D-3): the owner key the owner's claim
 * recorded cleared, every claim code voided and every admin session ended, in
 * one transaction with its `owner_claim_reset` entry. The recovery for an
 * owner who lost the claimed device, or whose claim the wrong device took:
 * the instance is unclaimed again, and a new claim can be made. It changes
 * nothing about `OYL_INSTANCE_OWNER_KEY`, which wins whenever it is set —
 * `ownerKeyFromEnvironment` says so, and that a reset then leaves the owner
 * as the variable names.
 */
export async function ownerClaimReset(
  paths: DataPaths,
  options: {
    readonly ownerKey?: string | undefined;
    readonly now?: () => Date;
    /** `OYL_INSTANCE_SECRETS_DIR`: where the new setup code's file goes (#2858). */
    readonly secretsDirectory?: string | undefined;
    /** `OYL_INSTANCE_ADMIN_LOOPBACK_PORT`, for the address the code's file names. */
    readonly port?: string | undefined;
  } = {},
) {
  const store = openServingStore(paths.database);
  try {
    const reset = await asOperatorAction(
      store,
      'owner_claim_reset',
      (inside) => inside.resetOwnerClaim(),
      (done) =>
        `${done.claimed ? 'cleared' : 'none_claimed'},sessions_ended=${String(done.sessionsEnded)}`,
      options.now,
    );
    const ownerKeyFromEnvironment = (options.ownerKey?.trim() ?? '') !== '';
    // #2858: the reset reopens the setup, so it makes the code that opens it and writes its
    // file, as a start does: the setup page asks for that file. Not while `.env` names the
    // owner, which keeps the setup done.
    const port = /^[0-9]{1,5}$/.test(options.port?.trim() ?? '') ? Number(options.port) : 8788;
    const minted = ownerKeyFromEnvironment
      ? undefined
      : await mintSetupCode(store, {
          mintedBy: 'cli',
          now: () => (options.now ?? (() => new Date()))().getTime(),
          directory: options.secretsDirectory,
          port,
        });
    return {
      command: 'owner-claim reset',
      cleared: reset.claimed,
      adminSessionsEnded: reset.sessionsEnded,
      ownerKeyFromEnvironment,
      ...(minted?.outcome === 'minted'
        ? {
            setupCode: minted.code,
            open: `http://localhost:${String(port)}/setup`,
            expiresAt: new Date(minted.expiresAt * 1000).toISOString(),
            expiresAtLocal: localTimeText(minted.expiresAt),
            writtenToFile: minted.written,
          }
        : {}),
    };
  } finally {
    await store.close();
  }
}

/**
 * `rider-tokens revoke` (#3886): every rider session revoked and every unused
 * invite and link code voided (#3889), in one transaction with its
 * `rider_tokens_revoked` entry, which carries the two counts (sessions and
 * invites) and nothing else. The step after a restore from a compromise: the
 * database holds only each token's and code's SHA-256, so the copy leaks
 * none, but one read on the old box while it served still works on the
 * restored instance until it expires. A running instance refuses the tokens
 * on its next HTTP request; a room socket or event stream opened before stays
 * open until the instance restarts. Riders are not locked out: a device key
 * signs in again. Admin and setup sessions are `owner-claim reset`'s.
 */
export async function riderTokensRevoke(paths: DataPaths, now?: () => Date) {
  if (!existsSync(paths.database)) throw new CommandError('There is no database here.');
  const store = openServingStore(paths.database);
  try {
    const at = secondsOf(now);
    const revoked = await asOperatorAction(
      store,
      'rider_tokens_revoked',
      (inside) => inside.revokeRiderTokens(at),
      (done) =>
        `sessions_revoked=${String(done.sessionsRevoked)},invites_voided=${String(done.invitesVoided)}`,
      // The entry's moment is the void's, to the second (#3889).
      () => new Date(at * 1000),
    );
    return { command: 'rider-tokens revoke', ...revoked };
  } finally {
    await store.close();
  }
}

/** What the operator does about each {@link PushFailure}, in words that hold no topic and no address. */
const PUSH_FAILURE_SENTENCES: Readonly<Record<PushFailure, string>> = {
  timeout: 'the push server did not answer in time',
  connection: 'the instance could not connect to the push server',
  tls: 'the push server’s certificate was not accepted',
  quota: 'the push server’s quota is used up for now',
  'refused-by-server': 'the push server refused it: check the topic',
  'topic-file': `the file ${NTFY_URL_FILE} could not be used`,
  stopping: 'the instance was stopping',
};

/**
 * `phone-alerts test` (#5124): one test push, from here, to the topic the
 * running instance reads and by the same way. `taken` says that the push
 * server took it, which is not that a phone showed it. It opens no database.
 */
export async function phoneAlertsTest(
  options: { readonly secretsDirectory?: string | undefined; readonly send?: SendPush } = {},
) {
  const directory = options.secretsDirectory?.trim() ?? '';
  const topic = directory === '' ? { kind: 'unset' as const } : await readPhoneTopic(directory);
  if (topic.kind === 'unset') {
    throw new CommandError(
      `Phone alerts are off: there is no file ${NTFY_URL_FILE} in OYL_INSTANCE_SECRETS_DIR. Nothing was sent.`,
    );
  }
  if (topic.kind !== 'set') {
    throw new CommandError(
      topic.kind === 'unreadable'
        ? `The file ${NTFY_URL_FILE} in OYL_INSTANCE_SECRETS_DIR could not be read: it must be readable by the user the instance runs as. Nothing was sent.`
        : `The file ${NTFY_URL_FILE} in OYL_INSTANCE_SECRETS_DIR does not hold an address a push can be sent to: put the https address of a topic, alone, on its first line. Nothing was sent.`,
    );
  }
  const result = await (options.send ?? pushToNtfy())(topic.url, PHONE_ALERT_TEST);
  if (!result.taken) {
    throw new CommandError(
      `The test push was not taken (${result.code}): ${PUSH_FAILURE_SENTENCES[result.code]}.`,
    );
  }
  return { command: 'phone-alerts test', taken: true };
}

/**
 * `setup-code` (#2784, ADR 0080 D-2): a new setup code for the first-run
 * setup at `http://localhost:<port>/setup`, printed ONCE on the terminal that
 * ran it — the host, not a log — and written to the secrets folder's
 * `setup-code` file too, so the file never holds a code this one voided.
 * Minting voids every unused code, and the code and its `setup_code_minted`
 * entry are written together. Refused once the setup is done, and while
 * `OYL_INSTANCE_OWNER_KEY` is set, which makes it done from the first start.
 */
export async function setupCode(
  paths: DataPaths,
  options: {
    readonly ownerKey?: string | undefined;
    readonly secretsDirectory?: string | undefined;
    readonly port?: string | undefined;
    readonly now?: () => Date;
  } = {},
) {
  if ((options.ownerKey?.trim() ?? '') !== '') {
    throw new CommandError(
      'The setup is done: OYL_INSTANCE_OWNER_KEY is set, and it names the owner. No setup code was made.',
    );
  }
  const port = /^[0-9]{1,5}$/.test(options.port?.trim() ?? '') ? Number(options.port) : 8788;
  const store = openServingStore(paths.database);
  try {
    const minted = await mintSetupCode(store, {
      mintedBy: 'cli',
      now: () => (options.now ?? (() => new Date()))().getTime(),
      directory: options.secretsDirectory,
      port,
    });
    if (minted.outcome === 'done') {
      throw new CommandError(
        'The setup is done, so there is no setup page to open. No setup code was made.',
      );
    }
    return {
      command: 'setup-code',
      code: minted.code,
      open: `http://localhost:${String(port)}/setup`,
      expiresAt: new Date(minted.expiresAt * 1000).toISOString(),
      expiresAtLocal: localTimeText(minted.expiresAt),
      writtenToFile: minted.written,
    };
  } finally {
    await store.close();
  }
}

/**
 * `registration set <mode>` and `registration clear` (#2784, ADR 0080 D-6,
 * Q-3): the registration mode the instance holds over
 * `OYL_INSTANCE_REGISTRATION`, which the setup wizard sets too; `clear`
 * returns to the environment's. A new rider meets it at once, with no
 * restart. Logged as `registration_mode_set`, with the mode or `cleared`.
 */
export async function registrationMode(
  paths: DataPaths,
  mode: RegistrationModeSetting | null,
  now?: () => Date,
) {
  const store = openServingStore(paths.database);
  try {
    const at = secondsOf(now);
    await asOperatorAction(
      store,
      'registration_mode_set',
      async (inside) => {
        await inside.putRegistrationSetting(mode, at, 'cli');
        return mode;
      },
      (held) => held ?? 'cleared',
      now,
    );
    return {
      command: mode === null ? 'registration clear' : 'registration set',
      mode: mode ?? 'from OYL_INSTANCE_REGISTRATION',
    };
  } finally {
    await store.close();
  }
}

/** A passkey id as the admin pages write it: 16 lowercase hex. */
const PASSKEY_ID = /^[0-9a-f]{16}$/;

/**
 * `admin-passkeys list` (#2642, ADR 0069 D-1): the owner's admin passkeys —
 * id, name, RP ID, algorithm, listener, and when each was added, last used
 * and confirmed. Never a key or a credential id. Reads only, so it writes no
 * log entry.
 */
export async function adminPasskeysList(paths: DataPaths) {
  const store = openServingStore(paths.database);
  try {
    const iso = (seconds: number | null): string | null =>
      seconds === null ? null : new Date(seconds * 1000).toISOString();
    return {
      command: 'admin-passkeys list',
      passkeys: (await store.listAdminPasskeys()).map((passkey) => ({
        id: passkey.id,
        label: passkey.label,
        rpId: passkey.rpId,
        algorithm: passkey.algorithm,
        listener: passkey.listener,
        enrolledAt: iso(passkey.enrolledAt),
        lastUsedAt: iso(passkey.lastUsedAt),
        confirmedAt: iso(passkey.confirmedAt),
      })),
    };
  } finally {
    await store.close();
  }
}

/**
 * `admin-passkeys revoke <id>` (#2642, ADR 0069 D-1): the passkey gone, and
 * every admin session it opened ended, with its `admin_passkey_revoked`
 * entry (`sessions_ended=N`) in the same transaction. On the host it needs
 * nothing but the shell, which is how the owner gets rid of a passkey they
 * cannot use any more.
 */
export async function adminPasskeysRevoke(paths: DataPaths, id: string, now?: () => Date) {
  if (!PASSKEY_ID.test(id)) {
    throw new CommandError(
      'admin-passkeys revoke takes a passkey id, as admin-passkeys list shows it. Nothing was revoked.',
    );
  }
  const store = openServingStore(paths.database);
  try {
    const { sessionsEnded } = await asOperatorAction(
      store,
      'admin_passkey_revoked',
      async (inside) => {
        const removed = await inside.removeAdminPasskey(id);
        return removed.removed
          ? removed
          : new Refused('There is no admin passkey with that id. Nothing was revoked.');
      },
      (removed) => `sessions_ended=${String(Math.min(removed.sessionsEnded, 999_999_999))}`,
      now,
    );
    return { command: 'admin-passkeys revoke', id, sessionsEnded };
  } finally {
    await store.close();
  }
}

/**
 * `admin-passkeys confirm <id>` (#2642, the owner's answer to ADR 0069
 * Q-C): a passkey enrolled through the tunnel may make changes from now on.
 * Until this is run it reads and changes nothing, so a passkey an edge
 * substituted at enrolment is no use to it for changes: it cannot run this.
 * Logged `admin_passkey_confirmed`.
 */
export async function adminPasskeysConfirm(paths: DataPaths, id: string, now?: () => Date) {
  if (!PASSKEY_ID.test(id)) {
    throw new CommandError(
      'admin-passkeys confirm takes a passkey id, as admin-passkeys list shows it. Nothing was confirmed.',
    );
  }
  const store = openServingStore(paths.database);
  try {
    const at = secondsOf(now);
    await asOperatorAction(
      store,
      'admin_passkey_confirmed',
      async (inside) => {
        const confirmed = await inside.confirmAdminPasskey(id, at);
        if (confirmed === 'none') {
          return new Refused('There is no admin passkey with that id. Nothing was confirmed.');
        }
        if (confirmed === 'already_confirmed') {
          return new Refused('That admin passkey is confirmed already. Nothing was changed.');
        }
        return confirmed;
      },
      () => null,
      now,
    );
    return { command: 'admin-passkeys confirm', id, confirmed: true };
  } finally {
    await store.close();
  }
}

/**
 * `analysis-settings clear` (#2609): the operator's analysis settings row
 * removed, so every field falls back — the local model to `.env`, both
 * sources to offered, the switch for other riders to off. A running instance
 * reads the settings for every job, so it applies from the next one with no
 * restart. Logged `analysis_settings_cleared`.
 */
export async function analysisSettingsClear(paths: DataPaths) {
  const store = openServingStore(paths.database);
  try {
    const cleared = await clearAnalysisSettings(store, FROM_THE_CLI, () => Date.now());
    return { command: 'analysis-settings clear', cleared };
  } finally {
    await store.close();
  }
}

/**
 * `analysis-settings others on|off` (#2609, ADR 0046 D-9): whether riders
 * other than the operator may have their rides analysed by the instance's
 * local model. Off by default. It is the switch an instance with no
 * `OYL_INSTANCE_OWNER_KEY`, and so no owner to reach Operate, is turned on
 * with. Logged `analysis_settings_set`, naming the field.
 */
export async function analysisSettingsOthers(paths: DataPaths, on: boolean) {
  const store = openServingStore(paths.database);
  try {
    const saved = await saveAnalysisSettings(
      store,
      FROM_THE_CLI,
      { othersLocal: on },
      {
        // Only the switch is written, so no name is ever looked up.
        resolve: () => Promise.reject(new Error('analysis-settings others resolves nothing')),
        now: () => Date.now(),
      },
    );
    if (!saved.ok) throw new CommandError('analysis-settings others is on or off.');
    return {
      command: 'analysis-settings others',
      othersLocal: on,
      changed: saved.changed.length > 0,
    };
  } finally {
    await store.close();
  }
}

const POSITIONS: readonly RidingPosition[] = ['upright', 'hoods', 'drops'];

export async function roomOpen(
  paths: DataPaths,
  roomId: string,
  options: {
    readonly kind: string;
    readonly lengthMetres: number;
    readonly gradePercent?: number;
    readonly position?: string;
    readonly routeSha256?: string;
    readonly countdownMs?: number;
  },
) {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(roomId)) {
    throw new CommandError('A room id is 1 to 128 letters, digits, - and _.');
  }
  if (options.kind !== 'ride' && options.kind !== 'race') {
    throw new CommandError('--kind is ride or race.');
  }
  if (!(options.lengthMetres > 0) || !Number.isFinite(options.lengthMetres)) {
    throw new CommandError('--length is a distance in metres above 0.');
  }
  const position = (options.position ?? 'hoods') as RidingPosition;
  if (
    options.countdownMs !== undefined &&
    (!Number.isInteger(options.countdownMs) || options.countdownMs < 0)
  ) {
    throw new CommandError('--countdown is a whole number of milliseconds.');
  }
  if (!POSITIONS.includes(position))
    throw new CommandError('--position is upright, hoods or drops.');
  const routeSha256 = options.routeSha256 ?? 'ab'.repeat(32);
  if (!/^[0-9a-f]{64}$/.test(routeSha256))
    throw new CommandError('--route is a lower-case SHA-256.');
  const store = openServingStore(paths.database);
  try {
    // The room and its course, and the entry, together (#2602).
    await asOperatorAction(
      store,
      'room_open',
      async (inside) => {
        await inside.putRoom({
          id: roomId,
          kind: options.kind === 'ride' ? 'group' : 'race',
          visibility: 'private',
          routeSha256,
          physicsVersion: PHYSICS_VERSION,
        });
        await inside.putRoomCourse({
          roomId,
          lengthMetres: options.lengthMetres,
          grades: [[0, options.gradePercent ?? 0]],
          ridingPosition: position,
          capacity: null,
          countdownMs: options.countdownMs ?? null,
          rejoinWindowMs: null,
          raceStartedAt: null,
        });
        return options.kind;
      },
      (kind) => kind,
    );
  } finally {
    await store.close();
  }
  return { command: 'room-open', kind: options.kind, lengthMetres: options.lengthMetres };
}

/** A device public key as `tools/race-load.ts keys` prints it: raw Ed25519, lower-case hex. */
const LOAD_PUBLIC_KEY = /^[0-9a-f]{64}$/;

/**
 * `load-accounts add` (#1383, the owner's ruling of 2026-10-15 on #464): an
 * account for each public key on standard input, one per line — what
 * `tools/race-load.ts keys` printed — ACTIVE, so the load run's riders can
 * take a ticket on an instance whose registration is `approval`, without
 * changing that registration. Each is named `Load N` in the order given and
 * marked `load_run_at`, the mark `load-accounts erase` erases by.
 *
 * ⚠️ Operator-only: there is no route to this, and it runs where the
 * database is. It refuses, writing nothing, a key any account on this
 * instance already holds — a rider's or an earlier run's: it adds only
 * accounts it makes. No recovery codes: a throwaway account is erased, never
 * recovered.
 */
export async function loadAccountsAdd(
  paths: DataPaths,
  input: string,
  options: { readonly now?: () => Date } = {},
) {
  const keys = input
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');
  if (keys.length === 0) {
    throw new CommandError(
      'Standard input holds no public keys: give it what `race-load keys` printed, one per line. Nothing was written.',
    );
  }
  const malformed = keys.findIndex((key) => !LOAD_PUBLIC_KEY.test(key));
  if (malformed >= 0) {
    throw new CommandError(
      `Line ${String(malformed + 1)} of standard input is not a public key as \`race-load keys\` prints one (64 lower-case hex characters). Nothing was written.`,
    );
  }
  if (new Set(keys).size !== keys.length) {
    throw new CommandError('Standard input names a public key twice. Nothing was written.');
  }
  if (!existsSync(paths.database)) throw new CommandError('There is no database here.');
  const store = openServingStore(paths.database);
  try {
    // Every account and the entry together (#2602): a run that fails part way adds none.
    await asOperatorAction(
      store,
      'load_accounts_add',
      async (inside) => {
        let held = 0;
        for (const key of keys) if ((await inside.findDeviceKey(key)) !== undefined) held += 1;
        if (held > 0) {
          return new Refused(
            `${String(held)} of these keys already belong to an account on this instance, and this command adds only accounts it makes. Nothing was written.`,
          );
        }
        const at = secondsOf(options.now);
        for (const [index, publicKey] of keys.entries()) {
          const athleteId = randomHex(16);
          await inside.registerAthlete({
            athlete: {
              id: athleteId,
              displayName: `Load ${String(index + 1)}`,
              createdAt: at,
              registrationState: 'active',
            },
            key: { publicKey, athleteId, addedAt: at, revokedAt: null },
            recoveryCodeSha256s: [],
            loadRunAt: at,
          });
        }
        return keys.length;
      },
      (added) => `added=${String(added)}`,
      options.now,
    );
    return {
      command: 'load-accounts add',
      added: keys.length,
      held: (await store.listLoadAthletes()).length,
    };
  } finally {
    await store.close();
  }
}

/**
 * Erase each account `which` names the way a rider's own erasure does it
 * (`sync/routes.ts` §`eraseAccount`): any room it made closed first, then its
 * files and every row it owns — all through `store`, an operator action's.
 * Answers how many.
 */
async function eraseAccounts(
  paths: DataPaths,
  store: SqlStore,
  which: () => Promise<readonly string[]>,
): Promise<number> {
  const sync = createSync({ store, blobs: createDiskBlobStore(paths.blobs) });
  const rooms = createRooms({
    store,
    routes: createDiskBlobStore(join(paths.blobs, 'rooms')),
    nameFor: () => Promise.resolve(undefined),
    now: () => Date.now(),
  });
  const athletes = await which();
  for (const athleteId of athletes) {
    await rooms.closeRoomsMadeBy(athleteId);
    await sync.eraseAccount(athleteId);
  }
  return athletes.length;
}

/**
 * `load-accounts erase` (#1383): every account `load-accounts add` made, and
 * no other, erased the way a rider's own erasure does it
 * (`sync/routes.ts` §`eraseAccount`) — any room it made closed first, then
 * its files and every row it owns. It finds them by their mark alone, so a
 * rider's account is never in its reach. Prints how many it erased.
 */
export async function loadAccountsErase(paths: DataPaths) {
  if (!existsSync(paths.database)) throw new CommandError('There is no database here.');
  const store = openServingStore(paths.database);
  try {
    // The erasures and the entry together (#2602). A file removed before a
    // rollback is gone; its rows are not, and a retry finds them again.
    const erased = await asOperatorAction(
      store,
      'load_accounts_erase',
      (inside) => eraseAccounts(paths, inside, () => inside.listLoadAthletes()),
      (count) => `erased=${String(count)}`,
    );
    return {
      command: 'load-accounts erase',
      erased,
      remaining: (await store.listLoadAthletes()).length,
    };
  } finally {
    await store.close();
  }
}

/**
 * `account-erase [--confirm]` (#1802): ONE rider's account, erased when a
 * recovery code the rider sent by email matches it. Only for an operator who
 * chooses to take recovery codes by mail; the project's hosted instance never
 * runs it (`docs/operating-an-instance.md`, `docs/self-hosting/vps-runbooks.md`
 * §5). The owner's ruling of 2026-10-27: the code proves the account is the
 * sender's, never a display name, which is neither unique nor secret.
 *
 * The code is read from standard input (`input`), never the command line,
 * and is printed nowhere: not in the report, and not in a refusal. A code
 * that is not the shape of one, matches no account, or was already used
 * erases nothing and says which. Without `confirm` it erases nothing and
 * says what it would: the account's id and counts, never a name or a
 * coordinate. With it, the erasure is the rider's own
 * (`sync/routes.ts` §`eraseAccount`) — every room the account made closed
 * first, then its files and every row it owns — and is read back.
 */
export async function accountErase(
  paths: DataPaths,
  options: { readonly input: string; readonly confirm: boolean },
) {
  const codeSha256 = await recoveryCodeSha256(options.input.trim());
  if (codeSha256 === undefined) {
    throw new CommandError(
      'Standard input does not hold a recovery code: twenty-four letters and digits, or sixteen for an older code, as the rider was shown them, hyphens and spaces allowed. Nothing was erased.',
    );
  }
  if (!existsSync(paths.database)) throw new CommandError('There is no database here.');
  const store = openServingStore(paths.database);
  try {
    const code = await store.findRecoveryCode(codeSha256);
    if (code === undefined) {
      throw new CommandError(
        'No account on this instance holds that recovery code. Nothing was erased.',
      );
    }
    if (code.usedAt !== null) {
      throw new CommandError(
        'That recovery code was already used, so it no longer proves the account is the sender’s. If you take recovery codes by mail, ask them for one they have not used; the project’s hosted instance takes none (docs/self-hosting/vps-runbooks.md §5). Nothing was erased.',
      );
    }
    const { athleteId } = code;
    const holds = {
      athleteId,
      deviceKeys: (await store.listDeviceKeys(athleteId)).length,
      activities: await store.countActivityRecords(athleteId),
      openRoomsMade: await store.countOpenPrivateRoomsMadeBy(athleteId),
      results: (await store.listResults(athleteId)).length,
    };
    if (!options.confirm) {
      return {
        command: 'account-erase',
        ...holds,
        erased: false,
        next: 'Nothing was erased. Run it again with --confirm, the same code on standard input, to erase this account.',
      };
    }
    // The erasure and the entry together (#2602); the entry names no athlete.
    await asOperatorAction(
      store,
      'account_erase',
      (inside) => eraseAccounts(paths, inside, () => Promise.resolve([athleteId])),
      () => null,
    );
    if ((await store.getAthlete(athleteId)) !== undefined) {
      throw new CommandError('The account is still here after its erasure: run it again.');
    }
    return { command: 'account-erase', ...holds, erased: true };
  } finally {
    await store.close();
  }
}
