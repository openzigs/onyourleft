// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What a hosted analysis sent, in the store (#1741, migration 0064, ADR 0046
 * D-12): a request is recorded only against a RUNNING job of its own athlete,
 * read back on a fresh connection (`StoreHarness.read`, what a restart reads),
 * kept with a job that holds a write-up, deleted with a job that does not, and
 * erased with the athlete.
 */

import { afterEach, describe, expect, it } from 'vitest';

import {
  ATHLETE_A,
  ATHLETE_B,
  ATHLETES,
  createStoreHarness,
  registrationFixture,
  type StoreHarness,
} from './testing/index.ts';
import type { SqlStore } from './sql-store.ts';

let harness: StoreHarness | undefined;
afterEach(async () => {
  await harness?.destroy();
  harness = undefined;
});

const DAY_MS = 86_400_000;
const T0 = 1_790_000_000_000;

async function registered(): Promise<StoreHarness> {
  const h = await createStoreHarness();
  await h.write(async (store) => {
    for (const athlete of ATHLETES) await store.registerAthlete(registrationFixture(athlete));
  });
  return h;
}

/** Queue and claim a hosted job of `athleteId`'s, so that it is running. */
async function running(store: SqlStore, athleteId: string, id: string): Promise<void> {
  await store.createAnalysisJob({
    id,
    athleteId,
    source: 'instance-hosted',
    templateVersion: '2',
    inputJson: '{}',
    createdAt: T0,
  });
  const claimed = await store.claimAnalysisJob();
  if (claimed?.id !== id) throw new Error('another job was claimed first');
}

describe('what a hosted analysis sent (#1741)', () => {
  it('records each request against the running job, in order, and reads it back after a restart', async () => {
    harness = await registered();
    const numbers = await harness.write(async (store) => {
      await running(store, ATHLETE_A, 'job-a');
      return [
        await store.appendAnalysisSent(ATHLETE_A, 'job-a', '{"n":1}', T0 + 10),
        await store.appendAnalysisSent(ATHLETE_A, 'job-a', '{"n":2}', T0 + 20),
      ];
    });
    expect(numbers).toEqual([1, 2]);
    const read = await harness.read((store) => store.listAnalysisSent(ATHLETE_A, 'job-a'));
    expect(read.map((row) => [row.seq, row.body, row.at, row.jobId, row.athleteId])).toEqual([
      [1, '{"n":1}', T0 + 10, 'job-a', ATHLETE_A],
      [2, '{"n":2}', T0 + 20, 'job-a', ATHLETE_A],
    ]);
    // And every job's, for the account export.
    expect(await harness.read((store) => store.listAnalysisSent(ATHLETE_A))).toHaveLength(2);
  });

  it('reads one job’s requests only, when the athlete has two jobs that hold write-ups', async () => {
    harness = await registered();
    await harness.write(async (store) => {
      await running(store, ATHLETE_A, 'job-1');
      await store.appendAnalysisSent(ATHLETE_A, 'job-1', '{"n":"one"}', T0 + 10);
      await store.endAnalysisJob(ATHLETE_A, 'job-1', {
        status: 'succeeded',
        failure: null,
        candidate: 'A write-up.',
        data: '{}',
        at: T0 + 11,
      });
      await running(store, ATHLETE_A, 'job-2');
      await store.appendAnalysisSent(ATHLETE_A, 'job-2', '{"n":"two"}', T0 + 20);
    });
    const one = await harness.read((store) => store.listAnalysisSent(ATHLETE_A, 'job-1'));
    expect(one.map((row) => [row.jobId, row.body])).toEqual([['job-1', '{"n":"one"}']]);
    expect(await harness.read((store) => store.listAnalysisSent(ATHLETE_A))).toHaveLength(2);
  });

  it('records nothing against a job that is not running, or that is another athlete’s', async () => {
    harness = await registered();
    const answers = await harness.write(async (store) => {
      await store.createAnalysisJob({
        id: 'queued-a',
        athleteId: ATHLETE_A,
        source: 'instance-hosted',
        templateVersion: '2',
        inputJson: '{}',
        createdAt: T0,
      });
      const queued = await store.appendAnalysisSent(ATHLETE_A, 'queued-a', '{}', T0);
      const claimed = await store.claimAnalysisJob();
      const othersJob = await store.appendAnalysisSent(ATHLETE_B, claimed?.id ?? '', '{}', T0);
      await store.endAnalysisJob(ATHLETE_A, 'queued-a', {
        status: 'cancelled',
        failure: null,
        candidate: null,
        data: '{}',
        at: T0 + 1,
      });
      const ended = await store.appendAnalysisSent(ATHLETE_A, 'queued-a', '{}', T0 + 2);
      return { queued, othersJob, ended };
    });
    expect(answers).toEqual({ queued: undefined, othersJob: undefined, ended: undefined });
    expect(await harness.read((store) => store.listAnalysisSent(ATHLETE_A))).toEqual([]);
    expect(await harness.read((store) => store.listAnalysisSent(ATHLETE_B))).toEqual([]);
  });

  it('keeps what a job sent with its write-up, and deletes it with a job that has none after 7 days', async () => {
    harness = await registered();
    await harness.write(async (store) => {
      await running(store, ATHLETE_A, 'written');
      await store.appendAnalysisSent(ATHLETE_A, 'written', '{"kept":true}', T0 + 1);
      await store.endAnalysisJob(ATHLETE_A, 'written', {
        status: 'succeeded',
        failure: null,
        candidate: 'A write-up.',
        data: '{}',
        at: T0 + 2,
      });
      await running(store, ATHLETE_A, 'failed');
      await store.appendAnalysisSent(ATHLETE_A, 'failed', '{"kept":false}', T0 + 3);
      await store.endAnalysisJob(ATHLETE_A, 'failed', {
        status: 'failed',
        failure: 'model_unreachable',
        candidate: null,
        data: '{}',
        at: T0 + 4,
      });
    });
    // Within the 7 days, both are there.
    await harness.write((store) => store.pruneAnalysisJobs(T0 + 4 - 7 * DAY_MS));
    expect(
      (await harness.read((store) => store.listAnalysisSent(ATHLETE_A))).map((row) => row.jobId),
    ).toEqual(['written', 'failed']);
    // After them, the failed job goes, and what it sent with it.
    await harness.write((store) => store.pruneAnalysisJobs(T0 + 5));
    expect(
      (await harness.read((store) => store.listAnalysisSent(ATHLETE_A))).map((row) => row.body),
    ).toEqual(['{"kept":true}']);
    expect(await harness.read((store) => store.getAnalysisJob(ATHLETE_A, 'failed'))).toBe(
      undefined,
    );
  });

  it('is erased with the athlete, and nobody else’s goes with it', async () => {
    harness = await registered();
    await harness.write(async (store) => {
      await running(store, ATHLETE_A, 'of-a');
      await store.appendAnalysisSent(ATHLETE_A, 'of-a', '{}', T0);
      await store.endAnalysisJob(ATHLETE_A, 'of-a', {
        status: 'succeeded',
        failure: null,
        candidate: 'A.',
        data: '{}',
        at: T0 + 1,
      });
      await running(store, ATHLETE_B, 'of-b');
      await store.appendAnalysisSent(ATHLETE_B, 'of-b', '{}', T0 + 2);
    });
    await harness.write((store) => store.eraseAthlete(ATHLETE_A));
    expect(await harness.read((store) => store.listAnalysisSent(ATHLETE_A))).toEqual([]);
    expect(await harness.read((store) => store.listAnalysisSent(ATHLETE_B))).toHaveLength(1);
  });
});
