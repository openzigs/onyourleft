// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **The re-plan job** — #1243, ADR 0048 D-10 and D-11, through the real
 * handler behind the real listener: queued by `POST /v1/analysis/replans`,
 * then read, followed and cancelled through the job routes (#1095).
 *
 * The first cases drive a scripted engine, to hold what the job engine does
 * with a re-plan. The last run the real re-plan agent over a fake model
 * server and the world's own store, three riders signed in, so the athlete is
 * the SESSION's from the request to the tool's read.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import type { Proposal } from '@onyourleft/domain';
import { PROPOSAL_KEYS } from '@onyourleft/domain';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { IdentityInstance } from '../auth/identity-testing.ts';
import type { Resolver } from '../history/address.ts';
import { syncWorld } from '../sync/sync-testing.ts';
import { replanEngine } from './engine.ts';
import {
  startFakeModelServer,
  type FakeModelServer,
  type ScriptedReply,
} from './fake-model-server-testing.ts';
import { DEFAULT_REPLAN_WARMS, type AnalysisJobsOptions } from './jobs.ts';
import { jobBody, parseStream, scriptedEngine, type ScriptedEngine } from './jobs-testing.ts';
import { createLocalModel } from './model.ts';
import {
  REPLAN_INPUT_JSON,
  replanBody,
  replanInput,
  scriptedReplanEngine,
  type ScriptedReplanEngine,
} from './replan-testing.ts';
import { readReplanInput, REPLAN_INPUT_BYTE_BUDGET } from './replan-input.ts';
import { REPLAN_TEMPLATE } from './replan-template.ts';
import type { AnalysisReads } from './tools/reads.ts';

const LOOPBACK: Resolver = () => Promise.resolve(['127.0.0.1']);
const MOVE = { kind: 'shorten-block', block: 3, minutes: 2 } as const;
const PROPOSAL: Proposal = { revision: 2, summarySeq: 7, move: MOVE, reason: 'heart-rate-high' };

let world: IdentityInstance | undefined;
let fake: FakeModelServer | undefined;
afterEach(async () => {
  await world?.close();
  world = undefined;
  await fake?.close();
  fake = undefined;
});

interface Setup {
  readonly world: IdentityInstance;
  readonly writeUps: ScriptedEngine;
  readonly replans: ScriptedReplanEngine;
  readonly riders: Awaited<ReturnType<typeof syncWorld>>['riders'];
}

async function replanWorld(
  riders: number,
  options: {
    keyless?: boolean;
    /** An instance built with no re-plan engine at all. */
    withoutReplanEngine?: boolean;
    analysis?: Partial<Omit<AnalysisJobsOptions, 'store' | 'now'>>;
  } = {},
): Promise<Setup> {
  const writeUps = scriptedEngine();
  const replans = scriptedReplanEngine();
  const setup = await syncWorld(riders, {
    keyless: options.keyless ?? true,
    analysis: {
      engine: writeUps.engine,
      ...(options.withoutReplanEngine === true ? {} : { replan: replans.engine }),
      available: () => true,
      heartbeatMs: 0,
      ...options.analysis,
    },
  });
  world = setup.world;
  return { world: setup.world, writeUps, replans, riders: setup.riders };
}

const startReplan = (w: IdentityInstance, token: string, body: unknown = replanBody()) =>
  w.call('POST', '/v1/analysis/replans', { token, body });

async function started(w: IdentityInstance, token: string): Promise<string> {
  const answer = await startReplan(w, token);
  expect(answer.status, JSON.stringify(answer.body)).toBe(202);
  return (answer.body as { jobId: string }).jobId;
}

/** Every event of an ENDED job's plaintext stream. */
async function eventsOf(w: IdentityInstance, token: string, jobId: string) {
  const response = await fetch(`${w.url}/v1/analysis/jobs/${jobId}/events`, {
    headers: { authorization: `Bearer ${token}` },
  });
  expect(response.status).toBe(200);
  return parseStream(await response.text()).events;
}

const codeOf = (answer: { body: unknown }): string =>
  (answer.body as { error: { code: string } }).error.code;

const fieldsOf = (answer: { body: unknown }): unknown =>
  (answer.body as { error: { fields?: unknown } }).error.fields;

describe('a re-plan keeps no record of what was sent (#1741)', () => {
  it('answers not_found for its record, running and ended, as for a job that is not the caller’s', async () => {
    const { world: w, replans, riders } = await replanWorld(1);
    const token = riders[0]!.token;
    const jobId = await started(w, token);
    const run = await replans.next();
    const running = await w.call('GET', `/v1/analysis/jobs/${jobId}/sent`, { token });
    expect(running.status).toBe(404);
    expect(codeOf(running)).toBe('not_found');
    run.finish({ kind: 'proposed', proposal: PROPOSAL });
    await w.analysis?.idle();
    expect((await w.call('GET', `/v1/analysis/jobs/${jobId}/sent`, { token })).status).toBe(404);
  });
});

describe('starting a re-plan and reading its proposal', () => {
  it('queues at once, hands the engine the session’s athlete and the checked input, and ends with one proposal', async () => {
    const { world: w, replans, writeUps, riders } = await replanWorld(1);
    const [anna] = riders;
    const jobId = await started(w, anna!.token);
    const run = await replans.next();
    expect(run.job).toStrictEqual({
      id: jobId,
      athleteId: anna!.athleteId,
      input: replanInput(),
      source: 'instance-local',
      waitedMilliseconds: 0,
    });
    // The write-up engine is never handed a re-plan.
    expect(writeUps.runs).toHaveLength(0);

    run.emit({ type: 'progress', step: 1 });
    run.emit({ type: 'progress', step: 1, tool: 'ride_so_far' });
    run.finish({ kind: 'proposed', proposal: PROPOSAL });
    await w.analysis?.idle();

    const events = await eventsOf(w, anna!.token, jobId);
    expect(events).toStrictEqual([
      { id: 1, kind: 'progress', data: { step: 1 } },
      { id: 2, kind: 'progress', data: { step: 1, tool: 'ride_so_far' } },
      { id: 3, kind: 'result', data: { status: 'succeeded', proposal: PROPOSAL } },
    ]);
    // The output admits no other shape: a status, and a proposal of four keys.
    const result = events.at(-1)?.data as { proposal: Record<string, unknown> };
    expect(Object.keys(result).sort()).toStrictEqual(['proposal', 'status']);
    expect(Object.keys(result.proposal).sort()).toStrictEqual([...PROPOSAL_KEYS].sort());
    expect(
      (await w.call('GET', `/v1/analysis/jobs/${jobId}`, { token: anna!.token })).body,
    ).toMatchObject({ status: 'succeeded', failure: null });

    // Read back from the table through a store the instance never used: the row
    // is told apart by its template, and a re-plan keeps no write-up.
    const row = await w.freshRead((store) => store.getAnalysisJob(anna!.athleteId, jobId));
    expect(row?.templateVersion).toBe('re-plan-1');
    expect(row?.candidate).toBeNull();
    expect(JSON.parse(row?.inputJson ?? 'null')).toStrictEqual(REPLAN_INPUT_JSON);
    expect(await w.freshRead((store) => store.listAnalysisResults(anna!.athleteId))).toStrictEqual(
      [],
    );
  });

  it('ends with a null proposal when the workout is kept, and with a cause when there is none', async () => {
    const { world: w, replans, riders } = await replanWorld(1);
    const [anna] = riders;
    const kept = await started(w, anna!.token);
    (await replans.next()).finish({ kind: 'proposed', proposal: null });
    await w.analysis?.idle();
    expect((await eventsOf(w, anna!.token, kept)).at(-1)?.data).toStrictEqual({
      status: 'succeeded',
      proposal: null,
    });

    const none = await started(w, anna!.token);
    (await replans.next()).finish({ kind: 'failed', why: 'not-a-proposal' });
    await w.analysis?.idle();
    expect((await eventsOf(w, anna!.token, none)).at(-1)?.data).toStrictEqual({
      status: 'failed',
      failure: 'not-a-proposal',
    });
    expect(
      (await w.call('GET', `/v1/analysis/jobs/${none}`, { token: anna!.token })).body,
    ).toMatchObject({ status: 'failed', failure: 'not-a-proposal' });
  });

  it('cancelled by the rider, is settled as an estimate even when nothing of it was billed (#5167)', async () => {
    const settled: unknown[] = [];
    const allowance: NonNullable<AnalysisJobsOptions['allowance']> = {
      admit: () => Promise.resolve(undefined),
      settle: (_athlete, _job, spend) => {
        settled.push(spend);
        return Promise.resolve();
      },
      recover: () => Promise.resolve(0),
    };
    const { world: w, replans, riders } = await replanWorld(1, { analysis: { allowance } });
    const token = riders[0]!.token;
    const nought = { tokensIn: 0, tokensOut: 0 };
    for (const cancel of [false, true]) {
      const jobId = await started(w, token);
      const run = await replans.next();
      run.report(nought);
      if (cancel) await w.call('POST', `/v1/analysis/jobs/${jobId}/cancel`, { token });
      run.finish({ kind: 'failed', why: 'engine-error' });
      await w.analysis?.idle();
    }
    expect(settled).toEqual([nought, { ...nought, estimated: true }]);
  });

  it('is cancelled through the job’s cancel route, and its engine’s signal is aborted', async () => {
    const { world: w, replans, riders } = await replanWorld(1);
    const [anna] = riders;
    const jobId = await started(w, anna!.token);
    const run = await replans.next();
    const cancelled = await w.call('POST', `/v1/analysis/jobs/${jobId}/cancel`, {
      token: anna!.token,
      body: {},
    });
    expect(cancelled.body).toStrictEqual({ status: 'cancelled' });
    expect(run.signal.aborted).toBe(true);
    // What the engine says after the cancel is not kept.
    run.finish({ kind: 'proposed', proposal: PROPOSAL });
    await w.analysis?.idle();
    expect((await eventsOf(w, anna!.token, jobId)).at(-1)?.data).toStrictEqual({
      status: 'cancelled',
    });
  });

  it('runs sealed, and is refused in plaintext on an instance that holds keys (#1192)', async () => {
    const { world: w, replans, riders } = await replanWorld(1, { keyless: false });
    const [anna] = riders;
    const plain = await w.call('POST', '/v1/analysis/replans', {
      token: anna!.token,
      body: replanBody(),
      plain: true,
    });
    expect(plain.status).toBe(403);
    expect(codeOf(plain)).toBe('sealed_required');
    expect(replans.runs).toHaveLength(0);

    const jobId = await started(w, anna!.token);
    (await replans.next()).finish({ kind: 'proposed', proposal: PROPOSAL });
    await w.analysis?.idle();
    const read = await w.call('GET', `/v1/analysis/jobs/${jobId}`, { token: anna!.token });
    expect((read.body as { status: string }).status).toBe('succeeded');
  });
});

describe('the golden requests the device’s own builder produces — #1244', () => {
  /**
   * `packages/domain/src/workout/fixtures/replan-request*.json` are requests
   * exactly as `apps/web` §`workout/replan-job.ts` builds them, which that
   * app's own suite holds (`replan-job.test.ts` §"the golden requests").
   * `apps/web` and `apps/instance` may not import each other, so the two
   * sides of this wire are written twice; these files are what makes a
   * drift between them a red test on the side that drifted.
   */
  const golden = (file: string): { input: unknown; templateVersion: unknown; source: unknown } =>
    JSON.parse(
      readFileSync(
        fileURLToPath(
          new URL(`../../../../packages/domain/src/workout/fixtures/${file}`, import.meta.url),
        ),
        'utf8',
      ),
    ) as { input: unknown; templateVersion: unknown; source: unknown };

  it.each(['replan-request.json', 'replan-request-long.json'])(
    'takes %s through the real start, and runs the job over exactly what was sent',
    async (file) => {
      const { world: w, riders, replans } = await replanWorld(1);
      const body = golden(file);

      const answer = await startReplan(w, riders[0]?.token ?? '', body);
      expect(answer.status, JSON.stringify(answer.body)).toBe(202);

      // Nothing dropped, nothing added, nothing rounded on the way in.
      const run = await replans.next();
      expect(run.job.input).toStrictEqual(body.input);
      expect(run.job.source).toBe(body.source);
      run.finish({ kind: 'proposed', proposal: null });
    },
  );

  it('carries the template version this instance runs, and its own model as the source', () => {
    for (const file of ['replan-request.json', 'replan-request-long.json']) {
      expect(golden(file).templateVersion).toBe(REPLAN_TEMPLATE.version);
      expect(golden(file).source).toBe('instance-local');
    }
  });

  it('holds the long one inside the input budget, as the reader measures it', () => {
    const read = readReplanInput(golden('replan-request-long.json').input);
    if (!read.ok) throw new Error(JSON.stringify(read.fields));
    const bytes = new TextEncoder().encode(JSON.stringify(read.value)).byteLength;
    expect(bytes).toBeLessThanOrEqual(REPLAN_INPUT_BYTE_BUDGET);
    // And it is a request that was bounded: a 64-block plan with fewer summaries than blocks ridden.
    expect(read.value.blocks).toHaveLength(64);
    expect(read.value.summaries.length).toBeLessThan(read.value.currentBlock);
    expect(read.value.summaries.at(-1)?.block).toBe(read.value.currentBlock - 1);
  });

  it('sends no effort check-in and no time-in-range goal, which the instance would read', () => {
    for (const file of ['replan-request.json', 'replan-request-long.json']) {
      const text = JSON.stringify(golden(file));
      expect(text).not.toContain('"effort"');
      expect(text).not.toContain('timeInRangeMinutes');
    }
  });
});

describe('the golden answer: the `result` event a device reads — #1244', () => {
  /**
   * `packages/domain/src/workout/fixtures/replan-result.json` is the way
   * back: the event's name and its data for a proposal, for a workout kept as
   * it is, and for a failed job. This suite holds the REAL job's stream to
   * it; `apps/web` §`replan-job.test.ts` §"the golden answer" holds the
   * device's reader to the same file. So `status`, `proposal` and the
   * event's name drifting on either side is a red test, not a feature that
   * silently does nothing.
   */
  const answer = JSON.parse(
    readFileSync(
      fileURLToPath(
        new URL(
          '../../../../packages/domain/src/workout/fixtures/replan-result.json',
          import.meta.url,
        ),
      ),
      'utf8',
    ),
  ) as {
    event: string;
    proposed: { status: string; proposal: Proposal };
    kept: unknown;
    failed: { status: string; failure: string };
  };

  it('ends a job that proposed with exactly the golden event', async () => {
    const { world: w, replans, riders } = await replanWorld(1);
    const [anna] = riders;
    const jobId = await started(w, anna!.token);
    (await replans.next()).finish({ kind: 'proposed', proposal: answer.proposed.proposal });
    await w.analysis?.idle();
    const last = (await eventsOf(w, anna!.token, jobId)).at(-1);
    expect(last?.kind).toBe(answer.event);
    expect(last?.data).toStrictEqual(answer.proposed);
    // And it is the one `result` event of the stream.
    expect(
      (await eventsOf(w, anna!.token, jobId)).filter((each) => each.kind === answer.event),
    ).toHaveLength(1);
  });

  it('ends a kept workout, and a failed job, with exactly the golden events', async () => {
    const { world: w, replans, riders } = await replanWorld(1);
    const [anna] = riders;
    const kept = await started(w, anna!.token);
    (await replans.next()).finish({ kind: 'proposed', proposal: null });
    await w.analysis?.idle();
    expect((await eventsOf(w, anna!.token, kept)).at(-1)).toMatchObject({
      kind: answer.event,
      data: answer.kept,
    });
    expect((await eventsOf(w, anna!.token, kept)).at(-1)?.data).toStrictEqual(answer.kept);

    const failed = await started(w, anna!.token);
    (await replans.next()).finish({ kind: 'failed', why: 'not-a-proposal' });
    await w.analysis?.idle();
    expect((await eventsOf(w, anna!.token, failed)).at(-1)?.data).toStrictEqual(answer.failed);
  });
});

describe('what a re-plan’s start refuses', () => {
  it.each<[string, unknown, string]>([
    ['a field it does not name', { ...replanBody(), rideId: 'r1' }, 'rideId'],
    ['a write-up’s template', { ...replanBody(), templateVersion: '1' }, 'templateVersion'],
    ['a source it does not know', { ...replanBody(), source: 'device' }, 'source'],
    ['a write-up’s input', replanBody(jobBody().input), 'input.templateVersion'],
    [
      'a block carrying a label',
      replanBody({
        ...REPLAN_INPUT_JSON,
        blocks: [{ kind: 'free-ride', seconds: 60, label: 'x' }],
        currentBlock: 0,
        summaries: [{ block: 0, seconds: 1, rescues: 0 }],
      }),
      'input.blocks[0].label',
    ],
    ['a picture', { ...replanBody(), image_url: 'x' }, 'body'],
  ])('refuses %s, and queues nothing', async (_what, body, field) => {
    const { world: w, replans, riders } = await replanWorld(1);
    const answer = await startReplan(w, riders[0]!.token, body);
    expect(answer.status).toBe(400);
    expect(codeOf(answer)).toBe('validation_failed');
    expect((fieldsOf(answer) as { field: string }[])[0]?.field).toBe(field);
    await w.analysis?.idle();
    expect(replans.runs).toHaveLength(0);
  });

  it('the write-up route does not take a re-plan', async () => {
    const { world: w, replans, writeUps, riders } = await replanWorld(1);
    const answer = await w.call('POST', '/v1/analysis/jobs', {
      token: riders[0]!.token,
      body: replanBody(),
    });
    expect(codeOf(answer)).toBe('validation_failed');
    await w.analysis?.idle();
    expect([replans.runs.length, writeUps.runs.length]).toStrictEqual([0, 0]);
  });

  it('answers analysis_off on an instance with no re-plan engine or no model', async () => {
    const first = await replanWorld(1, { withoutReplanEngine: true });
    const off = await startReplan(first.world, first.riders[0]!.token);
    expect([off.status, codeOf(off)]).toStrictEqual([503, 'analysis_off']);
    await first.world.close();

    const second = await replanWorld(1, { analysis: { available: () => false } });
    expect(codeOf(await startReplan(second.world, second.riders[0]!.token))).toBe('analysis_off');
  });

  it('is refused without a session', async () => {
    const { world: w } = await replanWorld(1);
    const answer = await w.call('POST', '/v1/analysis/replans', { body: replanBody() });
    expect(answer.status).toBe(401);
  });
});

describe('one job at a time, and a limit of its own', () => {
  it('shares job_running with a write-up, both ways', async () => {
    const { world: w, replans, writeUps, riders } = await replanWorld(1);
    const [anna] = riders;
    await started(w, anna!.token);
    const writeUp = await w.call('POST', '/v1/analysis/jobs', {
      token: anna!.token,
      body: jobBody(),
    });
    expect([writeUp.status, codeOf(writeUp)]).toStrictEqual([409, 'job_running']);
    expect(codeOf(await startReplan(w, anna!.token))).toBe('job_running');
    (await replans.next()).finish({ kind: 'proposed', proposal: null });
    await w.analysis?.idle();

    expect(
      (await w.call('POST', '/v1/analysis/jobs', { token: anna!.token, body: jobBody() })).status,
    ).toBe(202);
    expect(codeOf(await startReplan(w, anna!.token))).toBe('job_running');
    (await writeUps.next()).finish({ kind: 'cancelled' });
    await w.analysis?.idle();
  });

  it('counts re-plans against their own limit, and spends none of the write-up’s', async () => {
    const {
      world: w,
      replans,
      writeUps,
      riders,
    } = await replanWorld(2, {
      analysis: {
        starts: { limit: 1, windowMs: 3_600_000 },
        replanStarts: { limit: 2, windowMs: 3_600_000 },
      },
    });
    const [anna, ben] = riders;
    for (let count = 0; count < 2; count += 1) {
      await started(w, anna!.token);
      (await replans.next()).finish({ kind: 'proposed', proposal: null });
      await w.analysis?.idle();
    }
    const third = await startReplan(w, anna!.token);
    expect([third.status, codeOf(third)]).toStrictEqual([429, 'rate_limited']);
    // Per athlete: Ben's are his own.
    await started(w, ben!.token);
    (await replans.next()).finish({ kind: 'proposed', proposal: null });
    await w.analysis?.idle();
    // Two re-plans spent none of Anna's one write-up an hour...
    expect(
      (await w.call('POST', '/v1/analysis/jobs', { token: anna!.token, body: jobBody() })).status,
    ).toBe(202);
    (await writeUps.next()).finish({ kind: 'cancelled' });
    await w.analysis?.idle();
    // ...and her write-up limit, now spent, is not what refused her third re-plan.
    expect(
      codeOf(await w.call('POST', '/v1/analysis/jobs', { token: anna!.token, body: jobBody() })),
    ).toBe('rate_limited');
  });

  it('tells the engine how long a re-plan waited behind another athlete’s job', async () => {
    const { world: w, replans, writeUps, riders } = await replanWorld(2);
    const [anna, ben] = riders;
    expect(
      (await w.call('POST', '/v1/analysis/jobs', { token: anna!.token, body: jobBody() })).status,
    ).toBe(202);
    const writeUp = await writeUps.next();
    await started(w, ben!.token);
    w.clock.ms += 50_000;
    writeUp.finish({ kind: 'cancelled' });
    const run = await replans.next();
    expect(run.job.athleteId).toBe(ben!.athleteId);
    expect(run.job.waitedMilliseconds).toBe(50_000);
    run.finish({ kind: 'failed', why: 'out-of-time' });
    await w.analysis?.idle();
  });
});

describe('scoped to the session’s athlete (three riders)', () => {
  it('another rider cannot read, follow or cancel a re-plan', async () => {
    const { world: w, replans, riders } = await replanWorld(3);
    const [anna, ben, cara] = riders;
    const jobId = await started(w, anna!.token);
    const run = await replans.next();
    for (const other of [ben!, cara!]) {
      expect(
        (await w.call('GET', `/v1/analysis/jobs/${jobId}`, { token: other.token })).status,
      ).toBe(404);
      expect(
        (await w.call('GET', `/v1/analysis/jobs/${jobId}/events`, { token: other.token })).status,
      ).toBe(404);
      expect(
        (
          await w.call('POST', `/v1/analysis/jobs/${jobId}/cancel`, {
            token: other.token,
            body: {},
          })
        ).status,
      ).toBe(404);
    }
    expect(run.signal.aborted).toBe(false);
    run.finish({ kind: 'proposed', proposal: PROPOSAL });
    await w.analysis?.idle();
  });

  /** A world whose re-plans run the real agent on a fake model server, over the world's own store. */
  async function agentWorld(script: readonly ScriptedReply[]) {
    fake = await startFakeModelServer(script);
    const held: { world?: IdentityInstance } = {};
    const asked: string[] = [];
    const reads: AnalysisReads = {
      listLiveSyncItems: (athleteId, kind, limit) => {
        asked.push(athleteId);
        return held.world!.freshRead((store) => store.listLiveSyncItems(athleteId, kind, limit));
      },
    };
    const setup = await replanWorld(3, {
      analysis: {
        replan: replanEngine({
          reads,
          sources: {
            local: createLocalModel({
              settings: { baseUrl: fake.baseUrl, model: 'scripted' },
              resolve: LOOPBACK,
            }),
            hostedKey: () => Promise.resolve({ kind: 'none' }),
          },
          clock: { now: () => Date.now() },
        }),
      },
    });
    held.world = setup.world;
    for (const [index, rider] of setup.riders.entries()) {
      const put = await setup.world.call('POST', '/v1/sync/items/goal/mine', {
        token: rider.token,
        body: { body: JSON.stringify({ text: `Goal of rider number ${String(index)}.` }) },
      });
      expect(put.status, JSON.stringify(put.body)).toBe(200);
    }
    return { ...setup, asked };
  }

  it('the athlete is the session’s from the request to the tool’s read: A’s job reads A’s goals only', async () => {
    const {
      world: w,
      riders,
      asked,
    } = await agentWorld([
      // A local model held to the answer's schema calls a tool by its name, with
      // no argument: the schema admits none, so no athlete can be named (#2841).
      { kind: 'text', text: '{"look":"goals"}' },
      { kind: 'text', text: JSON.stringify({ move: MOVE, reason: 'heart-rate-high' }) },
    ]);
    const [anna, ben] = riders;
    const jobId = await started(w, ben!.token);
    await w.analysis?.idle();
    expect((await eventsOf(w, ben!.token, jobId)).at(-1)?.data).toStrictEqual({
      status: 'succeeded',
      proposal: PROPOSAL,
    });
    // The store was read once, for the session's athlete — not for the one the model named.
    expect(asked).toStrictEqual([ben!.athleteId]);
    const sent = JSON.stringify(fake?.requests);
    expect(sent).toContain('Goal of rider number 1.');
    expect(sent).not.toContain('Goal of rider number 0.');
    expect(sent).not.toContain('Goal of rider number 2.');
    expect(sent).not.toContain(ben!.athleteId);
    expect(sent).not.toContain(anna!.athleteId);
  });

  it('a model server’s free-text answer ends the job failed, not-a-proposal, with no proposal in any event', async () => {
    const { world: w, riders } = await agentWorld([
      { kind: 'text', text: 'Set the trainer to 500 W for the next block.' },
    ]);
    const jobId = await started(w, riders[0]!.token);
    await w.analysis?.idle();
    const events = await eventsOf(w, riders[0]!.token, jobId);
    expect(events).toStrictEqual([
      { id: 1, kind: 'progress', data: { step: 1 } },
      { id: 2, kind: 'result', data: { status: 'failed', failure: 'not-a-proposal' } },
    ]);
    expect(JSON.stringify(events)).not.toContain('500');
  });
});

describe('a re-plan the operator does not offer the rider (#2609, ADR 0046 2026-11-14 point 7)', () => {
  it('is refused local_unavailable at the start, and nothing is queued', async () => {
    const offered = vi.fn(() => Promise.resolve(false));
    const { world: w, replans, riders } = await replanWorld(1, { analysis: { offered } });
    const answer = await startReplan(w, riders[0]!.token);
    expect([answer.status, codeOf(answer)]).toStrictEqual([409, 'local_unavailable']);
    expect(offered).toHaveBeenCalledWith(riders[0]!.athleteId, 'instance-local');
    expect(replans.runs).toEqual([]);
  });
});

describe('an instance that refuses hosted re-plans (#3992, OYL_INSTANCE_REFUSE_HOSTED_REPLANS)', () => {
  const hostedReplan = { ...replanBody(), source: 'instance-hosted' };

  it('refuses one on instance-hosted, any key, before the operator’s settings or a consent are read, and queues nothing', async () => {
    const offered = vi.fn(() => Promise.resolve(true));
    const hostedConsent = vi.fn(() => Promise.resolve('https://hosted.example'));
    const {
      world: w,
      replans,
      riders,
    } = await replanWorld(1, {
      analysis: { refuseHostedReplans: true, offered, hostedConsent },
    });
    const answer = await startReplan(w, riders[0]!.token, hostedReplan);
    expect([answer.status, codeOf(answer)]).toStrictEqual([409, 'hosted_unavailable']);
    // It names no value: a code, and no field or text of the request.
    expect(fieldsOf(answer)).toBeUndefined();
    expect(JSON.stringify(answer.body)).not.toContain('instance-hosted');
    expect(offered).not.toHaveBeenCalled();
    expect(hostedConsent).not.toHaveBeenCalled();
    expect(await w.freshRead((store) => store.claimAnalysisJob())).toBeUndefined();
    expect(replans.runs).toEqual([]);

    // Nor is the model warmed for one.
    const warmed = await w.call('POST', '/v1/analysis/replans/warm', {
      token: riders[0]!.token,
      body: { source: 'instance-hosted' },
    });
    expect([warmed.status, codeOf(warmed)]).toStrictEqual([409, 'hosted_unavailable']);
  });

  it('still runs a re-plan on the instance’s own model, and a hosted write-up', async () => {
    const {
      world: w,
      replans,
      writeUps,
      riders,
    } = await replanWorld(1, {
      analysis: { refuseHostedReplans: true },
    });
    const token = riders[0]!.token;
    await started(w, token);
    const run = await replans.next();
    expect(run.job.source).toBe('instance-local');
    run.finish({ kind: 'proposed', proposal: null });
    await w.analysis?.idle();

    const writeUp = await w.call('POST', '/v1/analysis/jobs', {
      token,
      body: { ...jobBody(), source: 'instance-hosted', endpoint: 'https://hosted.example' },
    });
    expect(writeUp.status, JSON.stringify(writeUp.body)).toBe(202);
    const hosted = await writeUps.next();
    expect(hosted.job.source).toBe('instance-hosted');
    hosted.finish({ kind: 'failed', why: 'engine-error' });
    await w.analysis?.idle();
  });

  it('is off unless set: an instance that does not refuse queues a hosted re-plan as before', async () => {
    const { world: w, replans, riders } = await replanWorld(1);
    const answer = await startReplan(w, riders[0]!.token, hostedReplan);
    expect(answer.status, JSON.stringify(answer.body)).toBe(202);
    const run = await replans.next();
    expect(run.job.source).toBe('instance-hosted');
    run.finish({ kind: 'proposed', proposal: null });
    await w.analysis?.idle();
  });
});

describe('warming the model as a workout ride with re-plans starts (#2841)', () => {
  const warm = (w: IdentityInstance, token: string, body: unknown = { source: 'instance-local' }) =>
    w.call('POST', '/v1/analysis/replans/warm', { token, body });

  /** A world whose re-plans run the real agent on a fake model server, as `agentWorld` builds one. */
  async function warmWorld(script: readonly ScriptedReply[]) {
    fake = await startFakeModelServer(script);
    const asked: string[] = [];
    const setup = await replanWorld(1, {
      analysis: {
        replan: replanEngine({
          reads: {
            listLiveSyncItems: (athleteId) => {
              asked.push(athleteId);
              return Promise.resolve([]);
            },
          },
          sources: {
            local: createLocalModel({
              settings: { baseUrl: fake.baseUrl, model: 'scripted' },
              resolve: LOOPBACK,
            }),
            hostedKey: () => Promise.resolve({ kind: 'none' }),
          },
          clock: { now: () => Date.now() },
        }),
      },
    });
    return { ...setup, asked };
  }

  it('sends one call shaped as a re-plan’s first, about a workout nobody rode, and nothing of the rider', async () => {
    const { world: w, riders, asked } = await warmWorld([{ kind: 'text', text: '{"keep":true}' }]);
    const answer = await warm(w, riders[0]!.token);
    expect([answer.status, answer.body]).toStrictEqual([202, { warming: true }]);
    await expect.poll(() => fake?.requests.length).toBe(1);
    const sent = fake?.requests[0] as {
      messages: { role: string; content: string }[];
      response_format?: unknown;
      reasoning_effort?: string;
    };
    expect(sent.messages[0]).toStrictEqual({ role: 'system', content: REPLAN_TEMPLATE.system });
    expect(sent.response_format).toBeDefined();
    expect(sent.reasoning_effort).toBe('none');
    // Nothing of the rider: no store read, no athlete, no summary of theirs, no job.
    expect(asked).toStrictEqual([]);
    expect(JSON.stringify(sent)).not.toContain(riders[0]!.athleteId);
    expect(JSON.stringify(sent)).not.toContain('"meanHeartRate"');
    expect(await w.freshRead((store) => store.claimAnalysisJob())).toBeUndefined();
  });

  it('loads nothing for a hosted source, and refuses a source the operator does not offer', async () => {
    const { world: w, riders } = await warmWorld([]);
    const hosted = await warm(w, riders[0]!.token, { source: 'instance-hosted' });
    expect([hosted.status, hosted.body]).toStrictEqual([202, { warming: false }]);
    expect(fake?.requests).toHaveLength(0);

    const offered = vi.fn(() => Promise.resolve(false));
    const refused = await replanWorld(1, { analysis: { offered } });
    const answer = await warm(refused.world, refused.riders[0]!.token);
    expect([answer.status, codeOf(answer)]).toStrictEqual([409, 'local_unavailable']);
  });

  it('refuses a body with anything but a source in it', async () => {
    const { world: w, riders } = await warmWorld([]);
    for (const body of [{}, { source: 'somewhere' }, { source: 'instance-local', input: {} }]) {
      const answer = await warm(w, riders[0]!.token, body);
      expect([answer.status, codeOf(answer)], JSON.stringify(body)).toStrictEqual([
        400,
        'validation_failed',
      ]);
    }
    expect(fake?.requests).toHaveLength(0);
  });

  it('warms one at a time a rider, and at most six an hour', async () => {
    const replans = scriptedReplanEngine();
    let release: (() => void) | undefined;
    const warmed = vi.fn(
      (): Promise<boolean> =>
        new Promise<boolean>((resolve) => {
          release = () => {
            resolve(true);
          };
        }),
    );
    const { world: w, riders } = await replanWorld(1, {
      analysis: { replan: { ...replans.engine, warm: warmed } },
    });
    const token = riders[0]!.token;
    // One in flight: a second ask while it runs sends nothing more.
    expect((await warm(w, token)).body).toStrictEqual({ warming: true });
    expect((await warm(w, token)).body).toStrictEqual({ warming: true });
    expect(warmed).toHaveBeenCalledTimes(1);
    expect(warmed).toHaveBeenCalledWith(riders[0]!.athleteId, expect.any(AbortSignal));
    for (let index = 2; index <= DEFAULT_REPLAN_WARMS.limit; index += 1) {
      release?.();
      // Asked again until the last has ended: an ask while it runs is not counted.
      await expect
        .poll(async () => {
          await warm(w, token);
          return warmed.mock.calls.length;
        })
        .toBe(index);
    }
    release?.();
    await expect.poll(async () => codeOf(await warm(w, token))).toBe('rate_limited');
    expect(warmed).toHaveBeenCalledTimes(DEFAULT_REPLAN_WARMS.limit);
  });
});
