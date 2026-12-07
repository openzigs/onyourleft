// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * One side of a race between two CONNECTIONS, run in its own thread by
 * `sql-store.concurrency.test.ts` (#867, from #889's review). Plain Node loads
 * it (type stripping), not Vitest, so it imports only what Node can run.
 *
 * For each athlete in turn it meets the other thread at a barrier and then
 * either revokes one of the athlete's last two keys or renames them into the
 * last slot of the window — or, for `redeem` (#1194), side 0 redeems a token
 * mailed to the athlete's established address while side 1 clears that
 * address with a recovery code — so the two threads' transactions start together,
 * on two connections to one file. It posts back every outcome and every error.
 *
 * `deferred` is the CONTROL: the same store over a connection whose
 * transactions begin DEFERRED, which is what `node-sqlite.ts` rewrites away.
 * It changes this file's connection only; nothing shipped reads it.
 *
 * #3925: and in the control the two threads meet a SECOND time, inside the
 * transaction, between its reads and its first write: each has read under its
 * own snapshot before either writes, so the race the control must see happens
 * for every athlete rather than whenever the scheduler happens to interleave
 * the two. Where the race cannot happen (transactions that take the write
 * lock when they begin), one thread waits at `BEGIN` while the other waits at
 * the second barrier for it, until the barrier's bound lets it go on alone;
 * from then on neither waits there, and the control sees no race and fails.
 * Test support, never shipped.
 */

import { DatabaseSync } from 'node:sqlite';
import { parentPort, workerData } from 'node:worker_threads';
import { Kysely, SqliteDialect } from 'kysely';
import { kyselyDatabase, openDatabase } from '../node-sqlite.ts';
import type { InstanceDatabase } from '../schema.ts';
import { createSqlStore } from '../sql-store.ts';

export interface RaceJob {
  readonly path: string;
  readonly side: 0 | 1;
  readonly count: number;
  readonly operation: 'revoke' | 'rename' | 'redeem';
  readonly deferred: boolean;
  /** One slot per athlete: each side adds one, and both go once it reads two. */
  readonly gate: SharedArrayBuffer;
  /** The control's second barrier, before each transaction's first write (#3925): as {@link gate}. */
  readonly writeGate: SharedArrayBuffer;
}

export interface RaceReport {
  readonly outcomes: string[];
  readonly errors: string[];
}

const job = workerData as RaceJob;
const gate = new Int32Array(job.gate);
const writeGate = new Int32Array(job.writeGate);
const outcomes: string[] = [];
const errors: string[] = [];
const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** Meet the other thread at `barrier`'s slot `index`; false if it did not come within the bound. */
function meet(barrier: Int32Array, index: number): boolean {
  if (Atomics.add(barrier, index, 1) === 1) {
    Atomics.notify(barrier, index);
    return true;
  }
  return Atomics.wait(barrier, index, 1, 2_000) !== 'timed-out';
}

/** The athlete this thread is racing on, for the control's second barrier. */
let racing = 0;
/** A statement that writes, as Kysely compiles one. */
const WRITE = /^\s*(insert|update|delete)\b/i;

function connection(): DatabaseSync {
  const database = openDatabase(job.path);
  if (!job.deferred) return database;
  // Whether the open transaction has met the other thread before writing.
  let met = true;
  // Whether the other thread once failed to come to the second barrier: then
  // it is not waited for again, so a race that cannot happen costs one bound
  // rather than one an athlete.
  let alone = false;
  // What `kyselyDatabase` prepares, with its IMMEDIATE put back to DEFERRED,
  // and the second barrier before the transaction's first write (#3925).
  return {
    close: () => database.close(),
    prepare: (sql: string) => {
      if (sql === 'BEGIN IMMEDIATE') {
        met = false;
        return database.prepare('BEGIN DEFERRED');
      }
      if (!met && !alone && WRITE.test(sql)) {
        met = true;
        alone = !meet(writeGate, racing);
      }
      return database.prepare(sql);
    },
  } as unknown as DatabaseSync;
}

/**
 * The racing redemption's token, code and address, per athlete.
 * `sql-store.concurrency.test.ts` seeds the same three with its own copy of
 * this: importing a value from this file would run the racer.
 */
function redeemFixture(athleteId: string): {
  tokenSha256: string;
  codeSha256: string;
  address: string;
} {
  const hex = (prefix: string): string =>
    `${prefix}${athleteId.replace(/\D/g, '').padStart(6, '0')}`.padEnd(64, '0');
  return {
    tokenSha256: hex('aa'),
    codeSha256: hex('cc'),
    address: `${athleteId}@example.org`,
  };
}

/** Side 0 redeems the mailed token at 50; side 1 clears its address at 60. */
async function redeemOrClear(
  store: ReturnType<typeof createSqlStore>,
  athleteId: string,
): Promise<string> {
  const fixture = redeemFixture(athleteId);
  if (job.side === 0) {
    return (await store.takeEmailRecoveryToken(fixture.tokenSha256, 50, 10)).outcome;
  }
  return store.clearRecoveryEmail({
    athleteId,
    address: fixture.address,
    at: 60,
    actorKey: `key-1-of-${athleteId}`,
    heldSince: 10,
    proof: { kind: 'code', codeSha256: fixture.codeSha256 },
  });
}

async function run(): Promise<void> {
  const store = createSqlStore(
    new Kysely<InstanceDatabase>({
      dialect: new SqliteDialect({ database: kyselyDatabase(connection()) }),
    }),
  );
  for (let index = 0; index < job.count; index += 1) {
    const athleteId = `racer-${index}`;
    racing = index;
    meet(gate, index);
    try {
      outcomes.push(
        job.operation === 'redeem'
          ? await redeemOrClear(store, athleteId)
          : job.operation === 'revoke'
            ? await store.revokeDeviceKey(
                athleteId,
                `key-${job.side}-of-${athleteId}`,
                50,
                null,
                `key-${job.side}-of-${athleteId}`,
                0,
              )
            : await store.renameAthlete(athleteId, `Side ${job.side}`, 100, {
                count: 3,
                windowSeconds: 86_400,
              }),
      );
    } catch (error) {
      outcomes.push('error');
      errors.push(messageOf(error));
    }
  }
  await store.close();
}

await run().catch((error: unknown) => errors.push(messageOf(error)));
parentPort?.postMessage({ outcomes, errors } satisfies RaceReport);
