// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **The hosted allowance, through the routes** — #3513, ADR 0105 D-6.4.
 *
 * Every case starts jobs through `POST /v1/analysis/jobs` (or `/replans`) on
 * the real handler behind the real listener, with a scripted engine in place
 * of the model, and reads what was counted back through the store on a fresh
 * connection — what a restarted instance reads — and through
 * `GET /v1/analysis/hosted`, which is what the app reads.
 *
 * The prices are chosen so the sums are easy to check: $1 a million tokens in
 * and $4 out, so a write-up's worst case is 40,000 × $4 / 1e6 = $0.16
 * (160,000 micro-dollars) and a re-plan's 16,000 × $4 / 1e6 = $0.064.
 */

import { afterEach, describe, expect, it } from 'vitest';

import type { IdentityInstance } from '../auth/identity-testing.ts';
import { syncWorld } from '../sync/sync-testing.ts';
import type { AllowanceSettings } from './allowance-settings.ts';
import {
  MODEL_PACER_INPUT_MOST_CHARACTERS,
  MODEL_TACTICS_INPUT_MOST_CHARACTERS,
} from '@onyourleft/domain';

import {
  costOf,
  createHostedAllowance,
  monthOf,
  RIDE_AI_INPUT_TOKENS,
  RIDE_AI_TOKEN_WALL,
  worstCaseOf,
  type HostedAllowanceOptions,
  type JobAllowance,
} from './allowance.ts';
import { pacerRequest } from './pacer-prompt.ts';
import { tacticsRequest } from './tactics-prompt.ts';
import { PACER_INPUT, TACTICS_INPUT } from './tactics-testing.ts';
import {
  ATHLETE_A,
  createStoreHarness,
  registrationFixture,
  type StoreHarness,
} from '../store/testing/index.ts';
import type { HostedStatus } from './hosted-settings.ts';
import { jobBody, scriptedEngine, type ScriptedEngine } from './jobs-testing.ts';
import { replanBody, scriptedReplanEngine } from './replan-testing.ts';

const SERVICE = 'https://models.example';
const PRICE = { input: 1_000_000, output: 4_000_000 };
const WORST = worstCaseOf('write-up', PRICE);

/** The beta's figures, with a ceiling the tests can reach: $0.50 less a $0.10 bill leaves $0.40, two write-ups' worst cases. */
const SETTINGS: AllowanceSettings = {
  ceiling: 500_000,
  hostingBill: 100_000,
  price: PRICE,
  freeWriteUps: 3,
  writeUpsPerMonth: 30,
  replansPerMonth: 0,
  rideMinutesPerMonth: 0,
};

let world: IdentityInstance | undefined;
let engineInUse: ScriptedEngine | undefined;
let replansInUse: ReturnType<typeof scriptedReplanEngine> | undefined;
afterEach(async () => {
  // A run still waiting on the test holds the worker, and the close waits for it.
  for (const run of engineInUse?.runs ?? []) run.finish({ kind: 'cancelled' });
  for (const run of replansInUse?.runs ?? []) run.finish({ kind: 'cancelled' });
  await world?.close();
  world = undefined;
  engineInUse = undefined;
  replansInUse = undefined;
});

interface Setup {
  readonly world: IdentityInstance;
  readonly engine: ScriptedEngine;
  readonly riders: Awaited<ReturnType<typeof syncWorld>>['riders'];
  readonly month: string;
}

/**
 * Riders whose recorded consents name {@link SERVICE}, on an instance metering
 * `settings`. Every rider's hosted job runs on the project's key unless
 * `allowance.onProjectKey` says otherwise.
 */
async function meteredWorld(
  riders: number,
  settings: AllowanceSettings | 'none' = SETTINGS,
  allowance: Partial<Omit<HostedAllowanceOptions, 'store' | 'now' | 'settings'>> = {},
): Promise<Setup> {
  const engine = scriptedEngine();
  engineInUse = engine;
  const replans = scriptedReplanEngine();
  replansInUse = replans;
  const setup = await syncWorld(riders, {
    keyless: true,
    analysis: {
      engine: engine.engine,
      replan: replans.engine,
      available: () => true,
      hostedConsent: () => Promise.resolve(SERVICE),
    },
    allowance: {
      settings: settings === 'none' ? undefined : settings,
      onProjectKey: () => Promise.resolve(true),
      ...allowance,
    },
  });
  world = setup.world;
  return {
    world: setup.world,
    engine,
    riders: setup.riders,
    month: monthOf(setup.world.clock.ms),
  };
}

const hostedBody = () => ({ ...jobBody(), source: 'instance-hosted', endpoint: SERVICE });

const start = (w: IdentityInstance, token: string, body: unknown = hostedBody()) =>
  w.call('POST', '/v1/analysis/jobs', { token, body });

const codeOf = (answer: { body: unknown }): string | undefined =>
  (answer.body as { error?: { code?: string } }).error?.code;

const monthSpend = (w: IdentityInstance, month: string) =>
  w.freshRead((store) => store.hostedAiMonth(month));

const monthEstimated = (w: IdentityInstance, month: string) =>
  w.freshRead((store) => store.hostedAiMonthEstimated(month));

const usage = (w: IdentityInstance, athleteId: string, month: string) =>
  w.freshRead((store) => store.hostedAiUsage(athleteId, month));

const allowanceOf = async (w: IdentityInstance, token: string) =>
  ((await w.call('GET', '/v1/analysis/hosted', { token })).body as HostedStatus).allowance;

describe('free write-ups on the project’s key (#3513, ADR 0106 D-2)', () => {
  it('admits a new account’s three, refuses the fourth before it is queued, and the app reads what is left', async () => {
    const { world: w, engine, riders, month } = await meteredWorld(1);
    const [anna] = riders;
    expect(await allowanceOf(w, anna!.token)).toEqual({
      freeWriteUps: { limit: 3, used: 0 },
      writeUps: null,
      rePlans: { limit: 0, used: 0 },
      rideMinutes: { limit: 0, used: 0 },
      ceilingReached: false,
    });
    for (let n = 0; n < 3; n += 1) {
      const answer = await start(w, anna!.token);
      expect(answer.status, JSON.stringify(answer.body)).toBe(202);
      const run = await engine.next();
      run.report({
        turns: 1,
        toolCalls: 0,
        toolsUsed: 0,
        tokensIn: 100,
        tokensOut: 10,
        milliseconds: 5,
      });
      run.finish({ kind: 'failed', why: 'model-error' });
      await w.analysis?.idle();
    }
    const fourth = await start(w, anna!.token);
    expect(fourth.status).toBe(409);
    expect(codeOf(fourth)).toBe('hosted_quota_used');
    // Nothing was queued: the engine was handed three runs and no more.
    await w.analysis?.idle();
    expect(engine.runs).toHaveLength(3);
    expect(await usage(w, anna!.athleteId, month)).toMatchObject({ freeWriteUps: 3 });
    expect((await allowanceOf(w, anna!.token))?.freeWriteUps).toEqual({ limit: 3, used: 3 });
  });

  it('holds the paid entitlement false for everyone: no rider counts in the monthly quota', async () => {
    const { world: w, riders, month } = await meteredWorld(1);
    const [anna] = riders;
    expect((await start(w, anna!.token)).status).toBe(202);
    expect(await usage(w, anna!.athleteId, month)).toMatchObject({ freeWriteUps: 1, writeUps: 0 });
  });

  it('counts a rider holding the entitlement in the month’s write-ups, not the free ones', async () => {
    const {
      world: w,
      riders,
      month,
    } = await meteredWorld(1, SETTINGS, {
      entitled: () => Promise.resolve(true),
    });
    const [anna] = riders;
    expect((await start(w, anna!.token)).status).toBe(202);
    expect(await usage(w, anna!.athleteId, month)).toMatchObject({ freeWriteUps: 0, writeUps: 1 });
    expect((await allowanceOf(w, anna!.token))?.writeUps).toEqual({ limit: 30, used: 1 });
  });
});

describe('the month’s ceiling (#3513, ADR 0105 D-6.4)', () => {
  it('admits concurrent jobs near the ceiling only while their worst cases together fit', async () => {
    const { world: w, riders, month } = await meteredWorld(4);
    // Four riders at once against room for two worst cases ($0.40 of a $0.50 ceiling after a $0.10 bill).
    const answers = await Promise.all(riders.map((rider) => start(w, rider.token)));
    const statuses = answers.map((answer) => answer.status).sort();
    expect(statuses).toEqual([202, 202, 409, 409]);
    for (const answer of answers.filter((each) => each.status === 409)) {
      expect(codeOf(answer)).toBe('hosted_ceiling_reached');
    }
    const spend = await monthSpend(w, month);
    expect(spend).toEqual({ reserved: 2 * WORST, spent: 0 });
    expect(spend.reserved + spend.spent).toBeLessThanOrEqual(
      SETTINGS.ceiling - SETTINGS.hostingBill,
    );
    // A refused rider's free write-up was not taken.
    const counted = await Promise.all(riders.map((rider) => usage(w, rider.athleteId, month)));
    expect(counted.map((each) => each.freeWriteUps).sort()).toEqual([0, 0, 1, 1]);
    expect((await allowanceOf(w, riders[3]!.token))?.ceilingReached).toBe(true);
  });

  it('settles a finished job to the tokens it reported and releases the rest, so the next job fits', async () => {
    const { world: w, engine, riders, month } = await meteredWorld(3);
    const [anna, ben, cleo] = riders;
    expect((await start(w, anna!.token)).status).toBe(202);
    expect((await start(w, ben!.token)).status).toBe(202);
    expect(codeOf(await start(w, cleo!.token))).toBe('hosted_ceiling_reached');
    const run = await engine.next();
    run.report({
      turns: 2,
      toolCalls: 1,
      toolsUsed: 1,
      tokensIn: 3_000,
      tokensOut: 500,
      milliseconds: 9,
    });
    run.finish({ kind: 'written', writeUp: 'Steady.' as never });
    // 3,000 in at $1 and 500 out at $4 a million: 3,000 + 2,000 micro-dollars.
    await expect.poll(() => monthSpend(w, month)).toEqual({ reserved: WORST, spent: 5_000 });
    expect((await start(w, cleo!.token)).status).toBe(202);
  });

  it('keeps the whole worst case of a run that reported nothing', async () => {
    const { world: w, engine, riders, month } = await meteredWorld(1);
    expect((await start(w, riders[0]!.token)).status).toBe(202);
    (await engine.next()).finish({ kind: 'failed', why: 'model-unreachable' });
    await w.analysis?.idle();
    expect(await monthSpend(w, month)).toEqual({ reserved: 0, spent: WORST });
  });

  it.each([
    ['under the worst case', { tokensIn: 9_000, tokensOut: 1_024 }, WORST],
    ['over it', { tokensIn: 150_000, tokensOut: 5_000 }, 170_000],
  ])(
    'settles a run with a call that gave no figure to the most it can have been, %s, and never under the worst case (#5167)',
    async (_, most, spent) => {
      const { world: w, engine, riders, month } = await meteredWorld(1);
      expect((await start(w, riders[0]!.token)).status).toBe(202);
      const run = await engine.next();
      run.report({
        turns: 1,
        toolCalls: 0,
        toolsUsed: 0,
        tokensIn: 0,
        tokensOut: 0,
        milliseconds: 9,
        most,
      });
      run.finish({ kind: 'failed', why: 'out-of-time' });
      await w.analysis?.idle();
      expect(await monthSpend(w, month)).toEqual({ reserved: 0, spent });
      expect(await monthEstimated(w, month)).toBe(spent);
      expect(await usage(w, riders[0]!.athleteId, month)).toMatchObject({ freeWriteUps: 1 });
    },
  );

  it('counts no part of a run that gave every figure as an estimate (#5167)', async () => {
    const { world: w, engine, riders, month } = await meteredWorld(1);
    expect((await start(w, riders[0]!.token)).status).toBe(202);
    const run = await engine.next();
    run.report({
      turns: 1,
      toolCalls: 0,
      toolsUsed: 0,
      tokensIn: 3_000,
      tokensOut: 500,
      milliseconds: 9,
    });
    run.finish({ kind: 'failed', why: 'model-malformed' });
    await w.analysis?.idle();
    expect(await monthSpend(w, month)).toEqual({ reserved: 0, spent: 5_000 });
    expect(await monthEstimated(w, month)).toBe(0);
  });

  it('does not tell a rider in a pause for want of credit that the operator turned the service off (#5167)', async () => {
    const {
      world: w,
      riders,
      month,
    } = await meteredWorld(1, SETTINGS, {
      credit: { paused: () => true, admit: () => false, ended: () => undefined },
    });
    const answer = await start(w, riders[0]!.token);
    expect(codeOf(answer)).toBe('hosted_unavailable');
    const { message } = (answer.body as { error: { message: string } }).error;
    expect(message).toMatch(/not available to you/);
    expect(message).not.toMatch(/turned|operator/);
    expect(await monthSpend(w, month)).toEqual({ reserved: 0, spent: 0 });
  });

  it('refuses every metered job while no price is set, and reserves nothing', async () => {
    const { world: w, riders, month } = await meteredWorld(1, { ...SETTINGS, price: undefined });
    const answer = await start(w, riders[0]!.token);
    expect(codeOf(answer)).toBe('hosted_unavailable');
    expect(await monthSpend(w, month)).toEqual({ reserved: 0, spent: 0 });
  });
});

describe('a job that sent nothing gives everything back (#3513)', () => {
  it('a job refused by its source’s own gate releases its reservation and its free write-up', async () => {
    const { world: w, engine, riders, month } = await meteredWorld(1);
    const [anna] = riders;
    expect((await start(w, anna!.token)).status).toBe(202);
    (await engine.next()).finish({ kind: 'failed', why: 'hosted_unavailable' });
    await w.analysis?.idle();
    expect(await monthSpend(w, month)).toEqual({ reserved: 0, spent: 0 });
    expect(await usage(w, anna!.athleteId, month)).toMatchObject({ freeWriteUps: 0 });
  });

  it('a job cancelled while it was queued releases its reservation and its free write-up', async () => {
    const { world: w, engine, riders, month } = await meteredWorld(2);
    const [anna, ben] = riders;
    // Anna's job holds the one worker, so Ben's waits queued.
    expect((await start(w, anna!.token)).status).toBe(202);
    const running = await engine.next();
    const queued = await start(w, ben!.token);
    expect(queued.status).toBe(202);
    const jobId = (queued.body as { jobId: string }).jobId;
    const cancelled = await w.call('POST', `/v1/analysis/jobs/${jobId}/cancel`, {
      token: ben!.token,
    });
    expect(cancelled.body).toEqual({ status: 'cancelled' });
    expect(await usage(w, ben!.athleteId, month)).toMatchObject({ freeWriteUps: 0 });
    expect(await monthSpend(w, month)).toEqual({ reserved: WORST, spent: 0 });
    running.finish({ kind: 'cancelled' });
    await w.analysis?.idle();
    expect(engine.runs).toHaveLength(1);
  });

  it('a cancel after the engine started refunds nothing: the count is kept and the month holds the reservation (the Fable review of #3976)', async () => {
    const { world: w, engine, riders, month } = await meteredWorld(1);
    const [anna] = riders;
    const started = await start(w, anna!.token);
    expect(started.status).toBe(202);
    const run = await engine.next();
    const jobId = (started.body as { jobId: string }).jobId;
    const cancelled = await w.call('POST', `/v1/analysis/jobs/${jobId}/cancel`, {
      token: anna!.token,
    });
    expect(cancelled.status).toBe(202);
    expect(run.signal.aborted).toBe(true);
    // The run has not returned yet: nothing was released by the cancel.
    expect(await usage(w, anna!.athleteId, month)).toMatchObject({ freeWriteUps: 1 });
    expect(await monthSpend(w, month)).toEqual({ reserved: WORST, spent: 0 });
    run.finish({ kind: 'cancelled' });
    await w.analysis?.idle();
    expect(await usage(w, anna!.athleteId, month)).toMatchObject({ freeWriteUps: 1 });
    expect(await monthSpend(w, month)).toEqual({ reserved: 0, spent: WORST });
  });

  it('a run cancelled mid-turn settles at its worst case, never at the tokens it got to report (the Fable review of #3976)', async () => {
    const { world: w, engine, riders, month } = await meteredWorld(1);
    const [anna] = riders;
    const started = await start(w, anna!.token);
    const run = await engine.next();
    // One turn reported; the next was in flight, sent and billed, when the rider cancelled.
    run.report({
      turns: 1,
      toolCalls: 0,
      toolsUsed: 0,
      tokensIn: 3_000,
      tokensOut: 500,
      milliseconds: 5,
    });
    const jobId = (started.body as { jobId: string }).jobId;
    await w.call('POST', `/v1/analysis/jobs/${jobId}/cancel`, { token: anna!.token });
    run.finish({ kind: 'cancelled' });
    await w.analysis?.idle();
    expect(await monthSpend(w, month)).toEqual({ reserved: 0, spent: WORST });
  });

  it('a start refused job_running releases the reservation it took', async () => {
    const { world: w, engine, riders, month } = await meteredWorld(1);
    const [anna] = riders;
    expect((await start(w, anna!.token)).status).toBe(202);
    await engine.next();
    expect(codeOf(await start(w, anna!.token))).toBe('job_running');
    expect(await monthSpend(w, month)).toEqual({ reserved: WORST, spent: 0 });
    expect(await usage(w, anna!.athleteId, month)).toMatchObject({ freeWriteUps: 1 });
  });
});

describe('what is not metered (#3513)', () => {
  it('a job on the rider’s own key, or on the instance’s own model, reserves and counts nothing', async () => {
    const {
      world: w,
      engine,
      riders,
      month,
    } = await meteredWorld(1, SETTINGS, {
      onProjectKey: () => Promise.resolve(false),
    });
    const [anna] = riders;
    for (let n = 0; n < 4; n += 1) {
      expect((await start(w, anna!.token)).status).toBe(202);
      (await engine.next()).finish({ kind: 'failed', why: 'model-error' });
      await w.analysis?.idle();
    }
    expect((await start(w, anna!.token, jobBody())).status).toBe(202);
    expect(await monthSpend(w, month)).toEqual({ reserved: 0, spent: 0 });
    expect(await usage(w, anna!.athleteId, month)).toMatchObject({ freeWriteUps: 0 });
  });

  it('a rider whose jobs are not on the project’s key reads no allowance, and no ceiling (the Fable review of #3976)', async () => {
    const onIt = new Set<string>();
    const { world: w, riders } = await meteredWorld(2, SETTINGS, {
      onProjectKey: (athleteId) => Promise.resolve(onIt.has(athleteId)),
    });
    const [anna, ben] = riders;
    onIt.add(anna!.athleteId);
    expect(await allowanceOf(w, anna!.token)).toMatchObject({
      freeWriteUps: { limit: 3, used: 0 },
      ceilingReached: false,
    });
    expect(await allowanceOf(w, ben!.token)).toBeNull();
  });

  it('an instance whose operator set no ceiling meters nothing, and the app reads no allowance', async () => {
    const { world: w, engine, riders, month } = await meteredWorld(1, 'none');
    const [anna] = riders;
    for (let n = 0; n < 4; n += 1) {
      const answer = await start(w, anna!.token);
      expect(answer.status, JSON.stringify(answer.body)).toBe(202);
      (await engine.next()).finish({ kind: 'failed', why: 'model-error' });
      await w.analysis?.idle();
    }
    expect(await monthSpend(w, month)).toEqual({ reserved: 0, spent: 0 });
    expect(await allowanceOf(w, anna!.token)).toBeNull();
  });
});

describe('re-plans on the project’s key (#3513, the review of #3506)', () => {
  it('are off while the re-plan quota is unset: refused before they are queued', async () => {
    const { world: w, riders, month } = await meteredWorld(1);
    const answer = await w.call('POST', '/v1/analysis/replans', {
      token: riders[0]!.token,
      body: { ...replanBody(), source: 'instance-hosted' },
    });
    expect(answer.status).toBe(409);
    expect(codeOf(answer)).toBe('hosted_quota_used');
    expect(await monthSpend(w, month)).toEqual({ reserved: 0, spent: 0 });
  });

  it('count in their own monthly quota, at a re-plan’s own worst case, once one is set', async () => {
    const { world: w, riders, month } = await meteredWorld(1, { ...SETTINGS, replansPerMonth: 1 });
    const answer = await w.call('POST', '/v1/analysis/replans', {
      token: riders[0]!.token,
      body: { ...replanBody(), source: 'instance-hosted' },
    });
    expect(answer.status, JSON.stringify(answer.body)).toBe(202);
    expect(await usage(w, riders[0]!.athleteId, month)).toMatchObject({
      rePlans: 1,
      freeWriteUps: 0,
    });
    expect(await monthSpend(w, month)).toEqual({
      reserved: worstCaseOf('re-plan', PRICE),
      spent: 0,
    });
  });
});

describe('a re-plan’s settlement (#5167)', () => {
  it.each([
    ['under the worst case', { tokensIn: 2_000, tokensOut: 256 }, worstCaseOf('re-plan', PRICE)],
    ['over it', { tokensIn: 60_000, tokensOut: 2_000 }, 68_000],
  ])('is the most it can have been, %s, and an estimate', async (_, most, spent) => {
    const { world: w, riders, month } = await meteredWorld(1, { ...SETTINGS, replansPerMonth: 1 });
    const answer = await w.call('POST', '/v1/analysis/replans', {
      token: riders[0]!.token,
      body: { ...replanBody(), source: 'instance-hosted' },
    });
    expect(answer.status, JSON.stringify(answer.body)).toBe(202);
    const run = await replansInUse!.next();
    run.report(most);
    run.finish({ kind: 'failed', why: 'out-of-time' });
    await w.analysis?.idle();
    expect(await monthSpend(w, month)).toEqual({ reserved: 0, spent });
    expect(await monthEstimated(w, month)).toBe(spent);
  });
});

describe('a restart (#3513: limits and counters survive one)', () => {
  it('admits no new job until recover has settled what a stopped instance left open (the Fable review of #3976)', async () => {
    const engine = scriptedEngine();
    engineInUse = engine;
    const order: string[] = [];
    let recovered: (() => void) | undefined;
    const allowance: JobAllowance = {
      admit: () => {
        order.push('admit');
        return Promise.resolve(undefined);
      },
      settle: () => Promise.resolve(),
      recover: () =>
        new Promise((resolve) => {
          recovered = () => {
            order.push('recovered');
            resolve(1);
          };
        }),
    };
    const setup = await syncWorld(1, {
      keyless: true,
      analysis: {
        engine: engine.engine,
        available: () => true,
        hostedConsent: () => Promise.resolve(SERVICE),
        allowance,
      },
    });
    world = setup.world;
    const w = setup.world;
    const recovering = w.analysis?.recover();
    const answer = start(w, setup.riders[0]!.token);
    await expect.poll(() => recovered).toBeDefined();
    // Recover is still settling. No fixed wait to look for an admission here
    // (#3991): the order below holds it, since an admission that did not wait
    // would come first.
    recovered?.();
    await recovering;
    expect((await answer).status).toBe(202);
    expect(order).toEqual(['recovered', 'admit']);
  });

  it('admits no new re-plan until recover has settled what a stopped instance left open (the Fable review of #3976)', async () => {
    const replans = scriptedReplanEngine();
    replansInUse = replans;
    const order: string[] = [];
    let recovered: (() => void) | undefined;
    const allowance: JobAllowance = {
      admit: () => {
        order.push('admit');
        return Promise.resolve(undefined);
      },
      settle: () => Promise.resolve(),
      recover: () =>
        new Promise((resolve) => {
          recovered = () => {
            order.push('recovered');
            resolve(1);
          };
        }),
    };
    const setup = await syncWorld(1, {
      keyless: true,
      analysis: {
        engine: scriptedEngine().engine,
        replan: replans.engine,
        available: () => true,
        hostedConsent: () => Promise.resolve(SERVICE),
        allowance,
      },
    });
    world = setup.world;
    const w = setup.world;
    const recovering = w.analysis?.recover();
    const answer = w.call('POST', '/v1/analysis/replans', {
      token: setup.riders[0]!.token,
      body: { ...replanBody(), source: 'instance-hosted' },
    });
    await expect.poll(() => recovered).toBeDefined();
    // Recover is still settling. No fixed wait to look for an admission here
    // (#3991): the order below holds it, since an admission that did not wait
    // would come first.
    recovered?.();
    await recovering;
    expect((await answer).status, JSON.stringify((await answer).body)).toBe(202);
    expect(order).toEqual(['recovered', 'admit']);
  });

  it('settles a job the stop left running at its worst case, keeps its count, and admits against both after', async () => {
    const { world: w, engine, riders, month } = await meteredWorld(2);
    const [anna, ben] = riders;
    expect((await start(w, anna!.token)).status).toBe(202);
    const run = await engine.next();
    // The instance stops with the job running, and starts again.
    const stopped = w.analysis?.stop();
    run.report({
      turns: 1,
      toolCalls: 0,
      toolsUsed: 0,
      tokensIn: 1,
      tokensOut: 1,
      milliseconds: 1,
    });
    run.finish({ kind: 'cancelled' });
    await stopped;
    expect(await w.analysis?.recover()).toBe(1);
    expect(await monthSpend(w, month)).toEqual({ reserved: 0, spent: WORST });
    expect(await usage(w, anna!.athleteId, month)).toMatchObject({ freeWriteUps: 1 });
    // What is left of the $0.40 is $0.24: one more worst case fits, and the counts hold.
    expect(
      await w.freshRead((store) =>
        store.reserveHostedAi({
          jobId: 'after-the-restart',
          athleteId: ben!.athleteId,
          month,
          counter: 'free-write-ups',
          limit: 3,
          amount: WORST,
          budget: SETTINGS.ceiling - SETTINGS.hostingBill,
          at: w.clock.ms,
        }),
      ),
    ).toBe('reserved');
    expect(
      await w.freshRead((store) =>
        store.reserveHostedAi({
          jobId: 'one-too-many',
          athleteId: ben!.athleteId,
          month,
          counter: 'free-write-ups',
          limit: 3,
          amount: WORST,
          budget: SETTINGS.ceiling - SETTINGS.hostingBill,
          at: w.clock.ms,
        }),
      ),
    ).toBe('ceiling');
  });
});

describe('a call of the AI pacer or AI bots on the project’s key (#4004)', () => {
  /** A store that admits everything and records what it was asked to reserve. */
  function recordingStore() {
    const reserved: { counter: string; limit: number; amount: number }[] = [];
    const store: HostedAllowanceOptions['store'] = {
      reserveHostedAi: (r) => {
        reserved.push({ counter: r.counter, limit: r.limit, amount: r.amount });
        return Promise.resolve('reserved');
      },
      settleHostedAi: () => Promise.resolve(true),
      settleOpenHostedAi: () => Promise.resolve(0),
      hostedAiMonth: () => Promise.resolve({ reserved: 0, spent: 0 }),
      hostedAiMonthEstimated: () => Promise.resolve(0),
      hostedAiUsage: (athleteId) =>
        Promise.resolve({ athleteId, freeWriteUps: 0, writeUps: 0, rePlans: 0, rideMinutes: 1 }),
    };
    return { reserved, store };
  }
  const RIDING = { ...SETTINGS, rideMinutesPerMonth: 30 };

  it('reserves one call’s worst case in the rider’s minutes, and the rider reads the minutes back', async () => {
    const { reserved, store } = recordingStore();
    const allowance = createHostedAllowance({
      settings: RIDING,
      store,
      onProjectKey: () => Promise.resolve(true),
      now: () => Date.UTC(2026, 11, 9),
    });
    expect(await allowance.admit('rider', 'call-1', 'instance-hosted', 'ride-ai')).toBeUndefined();
    expect(reserved).toEqual([
      { counter: 'ride-minutes', limit: 30, amount: worstCaseOf('ride-ai', PRICE) },
    ]);
    expect(worstCaseOf('ride-ai', PRICE)).toBe(RIDE_AI_TOKEN_WALL * 4);
    expect((await allowance.status('rider'))?.rideMinutes).toEqual({ limit: 30, used: 1 });
  });

  it.each([
    ['an instance that meters nothing', undefined, true],
    ['a rider whose calls would not run on the project’s key', RIDING, false],
  ] as const)(
    'is never run unmetered: refused hosted_unavailable on %s, and nothing reserved',
    async (_, settings, onProjectKey) => {
      const { reserved, store } = recordingStore();
      const allowance = createHostedAllowance({
        settings,
        store,
        onProjectKey: () => Promise.resolve(onProjectKey),
        now: () => Date.UTC(2026, 11, 9),
      });
      expect(await allowance.admit('rider', 'call-1', 'instance-hosted', 'ride-ai')).toBe(
        'hosted_unavailable',
      );
      // A write-up on the same instance is, as before, simply not metered.
      expect(
        await allowance.admit('rider', 'job-1', 'instance-hosted', 'write-up'),
      ).toBeUndefined();
      expect(reserved).toEqual([]);
    },
  );

  it('holds a call’s input wall above a system prompt and half as much again as the largest state', () => {
    const bytes = (text: string) => new TextEncoder().encode(text).length;
    for (const [body, most] of [
      [tacticsRequest('m', TACTICS_INPUT), MODEL_TACTICS_INPUT_MOST_CHARACTERS],
      [pacerRequest('m', PACER_INPUT), MODEL_PACER_INPUT_MOST_CHARACTERS],
    ] as const) {
      const [system, user] = body.messages as readonly { readonly content: string }[];
      // The state is written as numbers and closed words: one byte a character.
      expect(user!.content).toMatch(/^[\x20-\x7e\n]*$/);
      expect(bytes(system!.content) + most * 1.5).toBeLessThan(RIDE_AI_INPUT_TOKENS);
    }
  });
});

describe('a release that fails, on a job that ran on the rider’s own key (#3991, the reviews of #3976)', () => {
  let harness: StoreHarness | undefined;
  afterEach(async () => {
    await harness?.destroy();
    harness = undefined;
  });

  it('is logged with nothing of the rider’s, and the job’s own settlement settles it at zero, read on a fresh connection', async () => {
    harness = await createStoreHarness();
    const h = harness;
    const at = Date.UTC(2026, 11, 8);
    const lines: string[] = [];
    await h.write(async (store) => {
      await store.registerAthlete(registrationFixture(ATHLETE_A));
      let failing = true;
      const allowance = createHostedAllowance({
        settings: SETTINGS,
        store: {
          reserveHostedAi: (reservation) => store.reserveHostedAi(reservation),
          settleHostedAi: (athleteId, jobId, settlement) =>
            failing
              ? Promise.reject(new Error(`no settle for ${athleteId} ${jobId}`))
              : store.settleHostedAi(athleteId, jobId, settlement),
          settleOpenHostedAi: () => store.settleOpenHostedAi(),
          hostedAiMonth: (month) => store.hostedAiMonth(month),
          hostedAiMonthEstimated: (month) => store.hostedAiMonthEstimated(month),
          hostedAiUsage: (athleteId, month) => store.hostedAiUsage(athleteId, month),
        },
        onProjectKey: () => Promise.resolve(true),
        now: () => at,
        log: (line) => lines.push(line),
      });
      // Two jobs admitted on the project's key; the first then runs on the rider's own key.
      expect(await allowance.admit(ATHLETE_A, 'job-1', 'instance-hosted', 'write-up')).toBe(
        undefined,
      );
      expect(await allowance.admit(ATHLETE_A, 'job-2', 'instance-hosted', 'write-up')).toBe(
        undefined,
      );
      await allowance.release(ATHLETE_A, 'job-1');
      failing = false;
      // Each run reports its tokens; the first run's were paid for by the rider's key.
      await allowance.settle(ATHLETE_A, 'job-1', { tokensIn: 30_000, tokensOut: 9_000 });
      await allowance.settle(ATHLETE_A, 'job-2', { tokensIn: 30_000, tokensOut: 9_000 });
    });
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0]!)).toEqual({ event: 'hosted-ai-release-failed' });
    expect(lines[0]).not.toContain(ATHLETE_A);
    expect(lines[0]).not.toContain('job-1');
    const month = monthOf(at);
    // Only the job that ran on the project's key is spent, and only its write-up is counted.
    expect(await h.read((store) => store.hostedAiMonth(month))).toEqual({
      reserved: 0,
      spent: costOf(30_000, PRICE.input) + costOf(9_000, PRICE.output),
    });
    expect(await h.read((store) => store.hostedAiUsage(ATHLETE_A, month))).toMatchObject({
      freeWriteUps: 1,
    });
    expect(await h.read((store) => store.hasHostedAiReservation(ATHLETE_A, 'job-1'))).toBe(false);
  });
});
