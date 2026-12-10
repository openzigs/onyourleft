// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The group plan solved once and off the page's thread — #3614
 * (`plan-solve.ts`): what an answer is kept by, where it is solved, what a
 * newer want does to an older solve, and what happens with no worker or a
 * failed one. `group-ride-planning.test.tsx` holds the real chooser to the
 * same through the real `GameView`.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { metresPerSecond, planGroupRide, type GroupPlan } from '@onyourleft/domain';
import { groupRidePhysics } from '@onyourleft/physics';

import { speedFrom } from '../../units/format';
import { northRoute, longRollingRoute } from '../route-fixtures-testing';

import {
  GROUP_PLANS_KEPT,
  GroupPlanner,
  groupPlanFromAnswer,
  groupPlanWorkerCore,
  solveGroupPlanAnswer,
  type GroupPlanAnswer,
  type GroupPlanReply,
} from './plan-solve';
import { HeldPlanWorker } from './plan-worker-testing';

/** How many times the plan was solved on this thread or a held worker's, by any caller. */
const solves = vi.hoisted(() => ({ count: 0 }));

vi.mock('@onyourleft/domain', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@onyourleft/domain')>();
  return {
    ...actual,
    solveGroupPlan: (...args: Parameters<typeof actual.solveGroupPlan>) => {
      solves.count += 1;
      return actual.solveGroupPlan(...args);
    },
  };
});

/** Solves on the page's own thread: all of them, less the held workers'. */
const onPage = (): number => solves.count - HeldPlanWorker.solved;

const KMH_30 = speedFrom(30, 'metric');
const KMH_31 = speedFrom(31, 'metric');

/** A short rolling road, new each time, so nothing is kept from another case. */
const road = () => longRollingRoute(2_000);

const held = (): GroupPlanner => new GroupPlanner(() => new HeldPlanWorker());

beforeEach(() => {
  solves.count = 0;
  HeldPlanWorker.reset();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** Every number a plan answers along its route. */
function read(plan: GroupPlan, total: number): number[] {
  const numbers: number[] = [plan.basePower, plan.distance, plan.targetSpeed];
  for (let odometer = 0; odometer <= total; odometer += 10) {
    const planned = plan.plannedSecondsAt(odometer);
    numbers.push(planned, plan.speedNowAt(odometer), plan.powerAt(odometer, { ridingSeconds: 3 }));
  }
  return numbers;
}

describe('the plan’s answer as plain data', () => {
  it('makes the plan planGroupRide makes, to the bit, after crossing as a worker’s message does', () => {
    const course = road();
    const answer = structuredClone(solveGroupPlanAnswer(structuredClone(course), KMH_30));
    const made = groupPlanFromAnswer(answer, course, KMH_30);
    const whole = planGroupRide({
      course,
      targetSpeed: metresPerSecond(KMH_30),
      frontSpeed: groupRidePhysics().frontSpeed,
    });
    if ('error' in made || 'error' in whole) throw new Error('30 km/h was refused');
    expect(read(made, 2_000)).toStrictEqual(read(whole, 2_000));
  });

  it('carries a refusal with its code and what the group can make', () => {
    const course = road();
    const answer = structuredClone(solveGroupPlanAnswer(course, speedFrom(90, 'metric')));
    const made = groupPlanFromAnswer(answer, course, speedFrom(90, 'metric'));
    const whole = planGroupRide({
      course,
      targetSpeed: metresPerSecond(speedFrom(90, 'metric')),
      frontSpeed: groupRidePhysics().frontSpeed,
    });
    if (!('error' in made) || !('error' in whole)) throw new Error('90 km/h was not refused');
    expect(made.error.code).toBe('target-unreachable');
    expect(made.error.message).toBe(whole.error.message);
    expect(made.error.reachableAverageMetresPerSecond).toBe(
      whole.error.reachableAverageMetresPerSecond,
    );
  });

  it('throws the plan’s own error for a speed it will not take at all', () => {
    const course = road();
    const answer = solveGroupPlanAnswer(course, 0);
    expect(answer.kind).toBe('invalid');
    expect(() => groupPlanFromAnswer(answer, course, 0)).toThrow(
      expect.objectContaining({ name: 'GroupRideError', code: 'target-out-of-range' }),
    );
  });
});

describe('the worker’s handler', () => {
  it('answers a request under its id, and ignores what is not one', () => {
    const course = road();
    const reply = groupPlanWorkerCore({ id: 7, course, targetSpeed: KMH_30 });
    expect(reply).toStrictEqual({ id: 7, answer: solveGroupPlanAnswer(course, KMH_30) });
    expect(groupPlanWorkerCore(undefined)).toBeUndefined();
    expect(groupPlanWorkerCore('solve')).toBeUndefined();
    expect(groupPlanWorkerCore({ id: 7, targetSpeed: KMH_30 })).toBeUndefined();
    expect(groupPlanWorkerCore({ id: '7', course, targetSpeed: KMH_30 })).toBeUndefined();
  });

  it('says a solve failed, where it threw what is not the plan’s own error', () => {
    // No route at all: the plan reads a length off nothing.
    expect(groupPlanWorkerCore({ id: 3, course: null, targetSpeed: KMH_30 })).toStrictEqual({
      id: 3,
      failed: true,
    });
  });

  it('is what plan-worker.ts runs: a message in, the handler’s reply posted', async () => {
    const posted: GroupPlanReply[] = [];
    const scope = globalThis as unknown as {
      onmessage: ((event: { readonly data: unknown }) => void) | null | undefined;
      postMessage: unknown;
    };
    const before = { onmessage: scope.onmessage, postMessage: scope.postMessage };
    scope.postMessage = (reply: GroupPlanReply) => posted.push(reply);
    try {
      await import('./plan-worker');
      const course = road();
      scope.onmessage?.({ data: { id: 1, course, targetSpeed: KMH_30 } });
      scope.onmessage?.({ data: 'not a request' });
      expect(posted).toStrictEqual([{ id: 1, answer: solveGroupPlanAnswer(course, KMH_30) }]);
    } finally {
      scope.onmessage = before.onmessage;
      scope.postMessage = before.postMessage;
    }
  });
});

describe('the planner', () => {
  it('solves a wanted answer in the worker and never on the page’s thread, and says when it lands', () => {
    const planner = held();
    const course = road();
    let landed = 0;
    planner.subscribe(() => (landed += 1));
    planner.want([{ course, targetSpeed: KMH_30 }]);
    expect(HeldPlanWorker.made).toHaveLength(1);
    expect(HeldPlanWorker.live()?.asked).toHaveLength(1);
    expect(planner.peek(course, KMH_30)).toBeUndefined();
    expect(solves.count).toBe(0);

    HeldPlanWorker.live()?.answer();
    expect(planner.peek(course, KMH_30)?.kind).toBe('solved');
    expect(landed).toBe(1);
    expect(planner.version()).toBe(1);
    expect(onPage()).toBe(0);
    expect(solves.count).toBe(1);
  });

  it('asks nothing for an answer it has: wanted again, read at once, or read by the ride', () => {
    const planner = held();
    const course = road();
    planner.want([{ course, targetSpeed: KMH_30 }]);
    HeldPlanWorker.live()?.answer();
    planner.want([{ course, targetSpeed: KMH_30 }]);
    planner.want([]);
    planner.want([{ course, targetSpeed: KMH_30 }]);
    expect(planner.now(course, KMH_30)).toBe(planner.peek(course, KMH_30));
    expect(HeldPlanWorker.made).toHaveLength(1);
    expect(HeldPlanWorker.live()?.asked).toHaveLength(1);
    expect(solves.count).toBe(1);
  });

  it('#3424: hands a ride’s plan of the road left to the worker with its odometer and capacity, and keeps it apart from the chooser’s at the same speed', () => {
    const planner = held();
    const course = road();
    const left = { from: 600, capacityWatts: 300 };
    planner.want([{ course, targetSpeed: KMH_30, ...left }]);
    expect(HeldPlanWorker.live()?.asked[0]).toMatchObject({ targetSpeed: KMH_30, ...left });
    HeldPlanWorker.live()?.answer();
    const answer = planner.peek(course, KMH_30, left);
    expect(answer).toStrictEqual(solveGroupPlanAnswer(course, KMH_30, left));
    // The road left is another answer than the whole route's at the same speed.
    expect(answer).not.toStrictEqual(solveGroupPlanAnswer(course, KMH_30));
    expect(planner.peek(course, KMH_30)).toBeUndefined();
    expect(planner.peek(course, KMH_30, { from: 601, capacityWatts: 300 })).toBeUndefined();
    expect(planner.peek(course, KMH_30, { from: 600 })).toBeUndefined();
    // Made into the plan of the road left, as `planGroupRide` makes it.
    const plan = groupPlanFromAnswer(answer as GroupPlanAnswer, course, KMH_30, left) as GroupPlan;
    expect(plan.plannedSecondsAt(600)).toBe(0);
    expect(plan.distance).toBeCloseTo((course.totalDistance as number) - 600, 9);
  });

  it('#3424: a newer press’s want stops the solve of the one it overtook', () => {
    const planner = held();
    const course = road();
    planner.want([{ course, targetSpeed: KMH_30, from: 600, capacityWatts: 300 }]);
    planner.want([{ course, targetSpeed: KMH_31, from: 600, capacityWatts: 300 }]);
    expect(HeldPlanWorker.made[0]?.ended).toBe(true);
    expect(HeldPlanWorker.live()?.asked[0]?.targetSpeed).toBe(KMH_31);
  });

  it('#3424: the worker’s handler refuses a request whose odometer or capacity is not a number', () => {
    const course = road();
    expect(groupPlanWorkerCore({ id: 1, course, targetSpeed: KMH_30, from: '6' })).toBeUndefined();
    expect(
      groupPlanWorkerCore({ id: 1, course, targetSpeed: KMH_30, capacityWatts: null }),
    ).toBeUndefined();
    expect(groupPlanWorkerCore({ id: 1, course, targetSpeed: KMH_30, from: 6 })).toStrictEqual({
      id: 1,
      answer: solveGroupPlanAnswer(course, KMH_30, { from: 6 }),
    });
  });

  it('solves again for another speed, and for another route', () => {
    const planner = held();
    const course = road();
    const other = road();
    planner.want([{ course, targetSpeed: KMH_30 }]);
    HeldPlanWorker.live()?.answer();
    planner.want([{ course, targetSpeed: KMH_31 }]);
    HeldPlanWorker.live()?.answer();
    planner.want([{ course: other, targetSpeed: KMH_30 }]);
    HeldPlanWorker.live()?.answer();
    expect(solves.count).toBe(3);
    expect(planner.peek(other, KMH_31)).toBeUndefined();
  });

  it('solves what is wanted one at a time, in the order wanted', () => {
    const planner = held();
    const course = road();
    planner.want([
      { course, targetSpeed: KMH_30 },
      { course, targetSpeed: KMH_31 },
    ]);
    const worker = HeldPlanWorker.live();
    expect(worker?.asked.map((request) => request.targetSpeed)).toStrictEqual([KMH_30]);
    worker?.answer();
    expect(worker?.asked.map((request) => request.targetSpeed)).toStrictEqual([KMH_30, KMH_31]);
    worker?.answer();
    expect(planner.peek(course, KMH_31)?.kind).toBe('solved');
    expect(HeldPlanWorker.made).toHaveLength(1);
  });

  it('stops a solve that is no longer wanted, starts the newer one, and takes no notice of the old answer', () => {
    const planner = held();
    const course = road();
    let landed = 0;
    planner.subscribe(() => (landed += 1));
    planner.want([{ course, targetSpeed: KMH_30 }]);
    const first = HeldPlanWorker.live();
    planner.want([{ course, targetSpeed: KMH_31 }]);
    expect(first?.ended).toBe(true);
    const second = HeldPlanWorker.live();
    expect(second).not.toBe(first);
    expect(second?.asked.map((request) => request.targetSpeed)).toStrictEqual([KMH_31]);

    // The stopped worker's answer, were it to arrive all the same.
    first?.answer();
    expect(planner.peek(course, KMH_30)).toBeUndefined();
    expect(landed).toBe(0);

    second?.answer();
    expect(planner.peek(course, KMH_31)?.kind).toBe('solved');
    expect(landed).toBe(1);
  });

  it('never starts a waiting solve that a newer want dropped', () => {
    const planner = held();
    const course = road();
    planner.want([
      { course, targetSpeed: KMH_30 },
      { course, targetSpeed: KMH_31 },
    ]);
    planner.want([{ course, targetSpeed: KMH_30 }]);
    const worker = HeldPlanWorker.live();
    worker?.answer();
    expect(worker?.asked).toHaveLength(1);
    expect(worker?.ended).toBe(false);
    expect(planner.peek(course, KMH_31)).toBeUndefined();
  });

  it('stopped, ends its worker and keeps what it knows', () => {
    const planner = held();
    const course = road();
    planner.want([{ course, targetSpeed: KMH_30 }]);
    HeldPlanWorker.live()?.answer();
    planner.want([{ course, targetSpeed: KMH_31 }]);
    const worker = HeldPlanWorker.live();
    planner.stop();
    expect(worker?.ended).toBe(true);
    worker?.answer();
    expect(planner.peek(course, KMH_31)).toBeUndefined();
    expect(planner.peek(course, KMH_30)?.kind).toBe('solved');
  });

  it('with no worker, solves what is wanted before want returns, once', () => {
    const planner = new GroupPlanner(() => undefined);
    const course = road();
    let landed = 0;
    planner.subscribe(() => (landed += 1));
    planner.want([
      { course, targetSpeed: KMH_30 },
      { course, targetSpeed: KMH_31 },
    ]);
    expect(planner.peek(course, KMH_30)?.kind).toBe('solved');
    expect(planner.peek(course, KMH_31)?.kind).toBe('solved');
    // One call for the two: the screen renders once.
    expect(landed).toBe(1);
    planner.want([{ course, targetSpeed: KMH_30 }]);
    expect(solves.count).toBe(2);
  });

  it.each([
    ['raises an error', (worker: HeldPlanWorker) => worker.onerror?.(new Error('no script'))],
    [
      'says the solve failed',
      (worker: HeldPlanWorker) => worker.onmessage?.({ data: { id: 0, failed: true } }),
    ],
  ] as const)('solves on this thread from then on, where the worker %s', (_, fail) => {
    const planner = held();
    const course = road();
    planner.want([{ course, targetSpeed: KMH_30 }]);
    const worker = HeldPlanWorker.live() as HeldPlanWorker;
    fail(worker);
    expect(worker.ended).toBe(true);
    expect(planner.peek(course, KMH_30)?.kind).toBe('solved');
    planner.want([{ course, targetSpeed: KMH_31 }]);
    expect(planner.peek(course, KMH_31)?.kind).toBe('solved');
    // No second worker was made.
    expect(HeldPlanWorker.made).toHaveLength(1);
    expect(onPage()).toBe(2);
  });

  it('makes the platform’s worker where there is one, as a module, and none where there is not', () => {
    const made: unknown[][] = [];
    class Platform extends HeldPlanWorker {
      constructor(...args: unknown[]) {
        super();
        made.push(args);
      }
    }
    vi.stubGlobal('Worker', Platform);
    const course = road();
    new GroupPlanner().want([{ course, targetSpeed: KMH_30 }]);
    expect(made).toHaveLength(1);
    expect(String(made[0]?.[0])).toMatch(/plan-worker\.ts$/);
    expect(made[0]?.[1]).toStrictEqual({ type: 'module', name: 'oyl-group-plan' });
    expect(solves.count).toBe(0);

    vi.stubGlobal('Worker', undefined);
    const here = new GroupPlanner();
    here.want([{ course, targetSpeed: KMH_30 }]);
    expect(here.peek(course, KMH_30)?.kind).toBe('solved');

    // A platform that has `Worker` and refuses to make one still plans.
    vi.stubGlobal(
      'Worker',
      class {
        constructor() {
          throw new Error('refused');
        }
      },
    );
    const refused = new GroupPlanner();
    refused.want([{ course, targetSpeed: KMH_31 }]);
    expect(refused.peek(course, KMH_31)?.kind).toBe('solved');
  });

  it(`keeps the ${String(GROUP_PLANS_KEPT)} speeds last used on a route, and drops the one used longest ago`, () => {
    const planner = new GroupPlanner(() => undefined);
    // Level and short: each of these solves is a few questions of the model.
    const course = northRoute(100, () => 0);
    const speeds = Array.from({ length: GROUP_PLANS_KEPT }, (_, index) => 5 + index / 10);
    for (const targetSpeed of speeds) planner.now(course, targetSpeed);
    // The first is read, so the second is now the one used longest ago.
    expect(planner.peek(course, speeds[0] as number)).toBeDefined();
    planner.now(course, 9);
    expect(planner.peek(course, speeds[0] as number)).toBeDefined();
    expect(planner.peek(course, speeds[1] as number)).toBeUndefined();
    expect(planner.peek(course, speeds[2] as number)).toBeDefined();
    expect(planner.peek(course, 9)).toBeDefined();
  });

  it('on a 48 km rolling route, hands a change of pace to the worker and solves nothing here', () => {
    const planner = held();
    const course = longRollingRoute(48_000);
    planner.want([{ course, targetSpeed: KMH_30 }]);
    planner.want([{ course, targetSpeed: KMH_31 }]);
    expect(HeldPlanWorker.live()?.asked.map((request) => request.targetSpeed)).toStrictEqual([
      KMH_31,
    ]);
    // The route crossed whole: every one of its ten-metre samples.
    expect(HeldPlanWorker.live()?.asked[0]?.course.grades).toHaveLength(course.grades.length);
    expect(course.grades.length).toBeGreaterThan(4_700);
    expect(solves.count).toBe(0);
  });
});
