// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **The group plan, solved once and off the main thread** — #3614.
 *
 * `@onyourleft/domain` §`solveGroupPlan` rides the whole route through the
 * speed model about twenty-seven times, and the model is a steady-state
 * search of its own. On a 48 km route that is some 72,000 questions: 1.6 s on
 * a desk and several times that on a tablet. The chooser asked it up to four
 * times on **every** change of the route, the speed, the size, the kind or the
 * switch, on the page's own thread, so the page froze (the owner's tablet: one
 * frame of 7 s). The owner's ruling of 2026-12-01: if the app needs this work
 * it tells the rider, and it never freezes without a word.
 *
 * ## What a plan is solved from, and so what it is kept by
 *
 * **The route and the average speed, and nothing else.** The physics is the
 * group's own fixed one (`@onyourleft/physics` §`groupRidePhysics`, the bots'
 * mass), and the size of the group, the kind of ride and the coaching are not
 * read by the plan at all: changing one of them asks nothing. An answer is
 * kept under the route's own profile object (weakly, so it goes when the route
 * does) and the speed in metres a second, the {@link GROUP_PLANS_KEPT} last
 * used for each route.
 *
 * ## Where it is solved
 *
 * {@link GroupPlanner.want} is the chooser's: it says which answers the
 * screen is waiting for, in order, and they are solved one at a time in a
 * worker (`plan-worker.ts`), each landing with a call to every subscriber.
 * **A newer `want` supersedes an older one**: a solve that is no longer wanted
 * is stopped where it is, by ending its worker, and a waiting one is never
 * started. So a rider stepping the speed five times pays for the last.
 *
 * {@link GroupPlanner.now} is the ride's: the answer at once, the kept one
 * where there is one, which is every press of *Ride* from the chooser (it is
 * unavailable while its plan is being made), and otherwise solved here.
 *
 * ## Where there is no worker
 *
 * jsdom, a platform that refuses to make one, or a worker that failed: `want`
 * then solves on this thread, before it returns. That is the freeze this
 * module exists to remove, once per route and speed where it was up to four
 * times per change, and it is what every platform this app ships on never
 * takes: each has `Worker`.
 *
 * Nothing here is a trainer target, and nothing here reaches a trainer. The
 * worker is handed a route's profile and a speed, and hands back numbers.
 */

import {
  GroupRideError,
  groupPlanOf,
  metresPerSecond,
  solveGroupPlan,
  type GroupPlan,
  type GroupPlanRefusal,
  type GroupPlanSolution,
  type RouteProfile,
} from '@onyourleft/domain';
import { groupRidePhysics } from '@onyourleft/physics';

/**
 * What the plan says of one route and speed, as **plain data**, so it crosses
 * from a worker as it is: the solution, or the refusal, or (`invalid`) the
 * error the plan raises for a speed it will not take at all.
 */
export type GroupPlanAnswer =
  | { readonly kind: 'solved'; readonly solution: GroupPlanSolution }
  | {
      readonly kind: 'refused' | 'invalid';
      readonly code: GroupRideError['code'];
      readonly message: string;
      /** `GroupRideError.reachableAverageMetresPerSecond`. */
      readonly reachable: number | undefined;
    };

const told = (kind: 'refused' | 'invalid', error: GroupRideError): GroupPlanAnswer => ({
  kind,
  code: error.code,
  message: error.message,
  reachable: error.reachableAverageMetresPerSecond,
});

/**
 * What a plan asked during a ride reads besides the route and the speed
 * (#3424): the odometer the road left begins at (`GroupPlanInput.fromOdometer`),
 * and the most base power the line riding can hold
 * (`GroupPlanInput.capacityWatts`). The chooser's plans name neither.
 */
export interface GroupPlanRoad {
  readonly from?: number | undefined;
  readonly capacityWatts?: number | undefined;
}

/**
 * The plan's answer for `targetSpeed` (metres a second) on `course`, on the
 * group's own physics, solved **here and now**: the one place this app asks
 * `solveGroupPlan`, on whichever thread calls it.
 */
export function solveGroupPlanAnswer(
  course: RouteProfile,
  targetSpeed: number,
  road: GroupPlanRoad = {},
): GroupPlanAnswer {
  try {
    const solved = solveGroupPlan({
      course,
      targetSpeed: metresPerSecond(targetSpeed),
      frontSpeed: groupRidePhysics().frontSpeed,
      ...(road.from === undefined ? {} : { fromOdometer: road.from }),
      ...(road.capacityWatts === undefined ? {} : { capacityWatts: road.capacityWatts }),
    });
    return 'error' in solved ? told('refused', solved.error) : { kind: 'solved', solution: solved };
  } catch (error) {
    if (!(error instanceof GroupRideError)) throw error;
    return told('invalid', error);
  }
}

/**
 * The plan `answer` is, on the route and at the speed it was solved for: the
 * same value, or the same throw, `planGroupRide` gives. No speed model is
 * asked.
 *
 * @throws {GroupRideError} the plan's own, for an `invalid` answer.
 */
export function groupPlanFromAnswer(
  answer: GroupPlanAnswer,
  course: RouteProfile,
  targetSpeed: number,
  road: Pick<GroupPlanRoad, 'from'> = {},
): GroupPlan | GroupPlanRefusal {
  if (answer.kind === 'solved') {
    return groupPlanOf(
      {
        course,
        targetSpeed: metresPerSecond(targetSpeed),
        ...(road.from === undefined ? {} : { fromOdometer: road.from }),
      },
      answer.solution,
    );
  }
  const error = new GroupRideError(answer.code, answer.message, answer.reachable);
  if (answer.kind === 'invalid') throw error;
  return { error };
}

/** What the page sends the worker: one solve, under an id. */
export interface GroupPlanRequest extends GroupPlanRoad {
  readonly id: number;
  readonly course: RouteProfile;
  readonly targetSpeed: number;
}

/** `undefined`, or a number: what a request's optional figure may be. */
const optionalNumber = (value: unknown): value is number | undefined =>
  value === undefined || typeof value === 'number';

/** What the worker sends back: the answer, or that the solve threw what is not the plan's own error. */
export type GroupPlanReply =
  | { readonly id: number; readonly answer: GroupPlanAnswer }
  | { readonly id: number; readonly failed: true };

/**
 * The worker's request handler; anything that is not a request is ignored.
 *
 * @unwired Its one caller is `plan-worker.ts`, a dedicated worker, which is a
 * second entry point `check:wiring`'s walk from `index.html` cannot reach
 * (that file's own tag says why). `plan-solve.test.ts` drives it through that
 * file's handler, and `browser/ride-hud-group.browser.spec.ts` §#3614 holds
 * the built worker to answering in a real browser.
 */
export function groupPlanWorkerCore(data: unknown): GroupPlanReply | undefined {
  if (typeof data !== 'object' || data === null) return undefined;
  const { id, course, targetSpeed, from, capacityWatts } = data as Partial<GroupPlanRequest>;
  if (
    typeof id !== 'number' ||
    typeof targetSpeed !== 'number' ||
    course === undefined ||
    !optionalNumber(from) ||
    !optionalNumber(capacityWatts)
  ) {
    return undefined;
  }
  try {
    return { id, answer: solveGroupPlanAnswer(course, targetSpeed, { from, capacityWatts }) };
  } catch {
    return { id, failed: true };
  }
}

/** The slice of a `Worker` the planner uses, so a test can supply one. */
export interface GroupPlanWorkerLike {
  postMessage(message: GroupPlanRequest): void;
  terminate(): void;
  onmessage: ((event: { readonly data: unknown }) => void) | null;
  onerror: ((event: unknown) => void) | null;
}

/**
 * The real worker, or `undefined` where the platform has none or refuses.
 *
 * ⚠️ **This exact expression is what Vite looks for** — `new Worker(new
 * URL(…, import.meta.url), …)` — to bundle `plan-worker.ts` and what it
 * imports into a worker script (`open-world/graph-build.ts`
 * §`realGraphWorker`).
 */
function realGroupPlanWorker(): GroupPlanWorkerLike | undefined {
  if (typeof Worker === 'undefined') return undefined;
  try {
    return new Worker(new URL('./plan-worker.ts', import.meta.url), {
      type: 'module',
      name: 'oyl-group-plan',
    }) as unknown as GroupPlanWorkerLike;
  } catch {
    return undefined;
  }
}

/** One answer the chooser, or a ride changing its target (#3424), is waiting for. */
export interface GroupPlanWant extends GroupPlanRoad {
  readonly course: RouteProfile;
  /** Metres a second. */
  readonly targetSpeed: number;
}

/**
 * What an answer is kept under for its route: the speed, and for a ride's
 * plan (#3424) the road left and the line's capacity as well, which give
 * another answer for the same speed.
 */
function keyOf(targetSpeed: number, road: GroupPlanRoad = {}): string {
  return road.from === undefined && road.capacityWatts === undefined
    ? String(targetSpeed)
    : `${String(targetSpeed)}@${String(road.from)}/${String(road.capacityWatts)}`;
}

/** How many speeds' answers are kept for each route: the last used. */
export const GROUP_PLANS_KEPT = 16;

/** The plans known, the plans wanted, and the one worker solving them. */
export class GroupPlanner {
  readonly #make: () => GroupPlanWorkerLike | undefined;
  readonly #known = new WeakMap<RouteProfile, Map<string, GroupPlanAnswer>>();
  readonly #listeners = new Set<() => void>();
  #wanted: readonly GroupPlanWant[] = [];
  #worker: GroupPlanWorkerLike | undefined;
  /** Set once a worker failed: every solve after is on this thread. */
  #failed = false;
  #running: (GroupPlanWant & { readonly id: number }) | undefined;
  #next = 0;
  #version = 0;

  /** @param make - the worker to solve in; the real one where absent. */
  constructor(make: () => GroupPlanWorkerLike | undefined = realGroupPlanWorker) {
    this.#make = make;
  }

  /**
   * The answer kept for this route and speed, or `undefined` where none is yet.
   *
   * ⚠️ **Called during render, and it writes**: it is the `read` that
   * `choice.ts` §`groupRideSetup` is given inside `GameView`'s `useMemo`, and
   * a hit moves the answer to the end of its route's map. That is harmless,
   * and not a bug to fix: the order is read by nothing but `#keep`'s choice of
   * which answer to drop, no answer and no `version` changes, so nothing a
   * render returns depends on it and a render run twice (StrictMode, or one
   * React threw away) leaves the same order as a render run once. One render
   * reads at most four speeds of a route's {@link GROUP_PLANS_KEPT}, so it
   * cannot push out an answer it is itself about to read.
   */
  readonly peek = (
    course: RouteProfile,
    targetSpeed: number,
    road?: GroupPlanRoad,
  ): GroupPlanAnswer | undefined => {
    const kept = this.#known.get(course);
    const key = keyOf(targetSpeed, road);
    const answer = kept?.get(key);
    if (kept !== undefined && answer !== undefined) {
      // Used last, so dropped last.
      kept.delete(key);
      kept.set(key, answer);
    }
    return answer;
  };

  /** The answer at once: the kept one, or solved on this thread and kept. */
  readonly now = (course: RouteProfile, targetSpeed: number): GroupPlanAnswer =>
    this.peek(course, targetSpeed) ??
    this.#keep({ course, targetSpeed }, solveGroupPlanAnswer(course, targetSpeed));

  /**
   * The answers the screen waits for now, in the order to solve them. One that
   * is known asks nothing. A solve under way that is no longer wanted is
   * stopped, and one that was waiting is never started.
   */
  want(wants: readonly GroupPlanWant[]): void {
    this.#wanted = wants;
    const running = this.#running;
    if (running !== undefined && !wants.some((want) => same(want, running))) {
      this.#end();
    }
    this.#pump();
  }

  /** Stop any solve and end the worker: the chooser has gone. What is known is kept. */
  stop(): void {
    this.#wanted = [];
    this.#end();
  }

  /** Called each time an answer lands. Returns the way to stop being called. */
  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  /** A count that moves each time an answer lands. */
  readonly version = (): number => this.#version;

  #keep(want: GroupPlanWant, answer: GroupPlanAnswer): GroupPlanAnswer {
    const kept = this.#known.get(want.course) ?? new Map<string, GroupPlanAnswer>();
    this.#known.set(want.course, kept);
    kept.set(keyOf(want.targetSpeed, want), answer);
    while (kept.size > GROUP_PLANS_KEPT) {
      const oldest = kept.keys().next();
      if (oldest.done === true) break;
      kept.delete(oldest.value);
    }
    return answer;
  }

  #end(): void {
    this.#worker?.terminate();
    this.#worker = undefined;
    this.#running = undefined;
  }

  #landed(): void {
    this.#version += 1;
    for (const listener of [...this.#listeners]) listener();
  }

  /** The worker to post to, made when first needed, or `undefined` to solve here. */
  #solver(): GroupPlanWorkerLike | undefined {
    if (this.#failed) return undefined;
    if (this.#worker !== undefined) return this.#worker;
    const worker = this.#make();
    if (worker === undefined) return undefined;
    worker.onmessage = ({ data }) => {
      const reply = data as GroupPlanReply | null | undefined;
      const running = this.#running;
      // A reply to anything but the solve under way is a stopped solve's.
      if (worker !== this.#worker || running === undefined || reply?.id !== running.id) return;
      if ('failed' in reply) {
        this.#fail();
        return;
      }
      this.#running = undefined;
      this.#keep(running, reply.answer);
      this.#landed();
      this.#pump();
    };
    worker.onerror = () => {
      if (worker === this.#worker) this.#fail();
    };
    this.#worker = worker;
    return worker;
  }

  /** The worker is no use: end it, and solve what is wanted on this thread. */
  #fail(): void {
    this.#failed = true;
    this.#end();
    this.#pump();
  }

  #pump(): void {
    let landed = false;
    while (this.#running === undefined) {
      const next = this.#wanted.find(
        (want) => this.#known.get(want.course)?.get(keyOf(want.targetSpeed, want)) === undefined,
      );
      if (next === undefined) break;
      const worker = this.#solver();
      if (worker === undefined) {
        this.#keep(next, solveGroupPlanAnswer(next.course, next.targetSpeed, next));
        landed = true;
        continue;
      }
      const id = this.#next++;
      this.#running = { ...next, id };
      worker.postMessage({
        id,
        course: next.course,
        targetSpeed: next.targetSpeed,
        ...(next.from === undefined ? {} : { from: next.from }),
        ...(next.capacityWatts === undefined ? {} : { capacityWatts: next.capacityWatts }),
      });
    }
    if (landed) this.#landed();
  }
}

const same = (one: GroupPlanWant, other: GroupPlanWant): boolean =>
  one.course === other.course && keyOf(one.targetSpeed, one) === keyOf(other.targetSpeed, other);

let planner: GroupPlanner | undefined;

/** The app's one planner: what the chooser asked is what the ride reads. */
export function groupPlanner(): GroupPlanner {
  planner ??= new GroupPlanner();
  return planner;
}
