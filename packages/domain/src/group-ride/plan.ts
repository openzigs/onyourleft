// SPDX-License-Identifier: Apache-2.0

/**
 * **The group plan: the target speed as a true ride average** — #3298, epic
 * #3296, the owner's ruling 1 of 2026-11-26.
 *
 * The rider picks an average speed. This module turns it into the power the
 * front of the group rides at every point of the route, so that **the group's
 * average over the whole route is the stated number**: faster than it on the
 * flats and descents, slower on the climbs, where the effort stays steadier.
 *
 * ## The rules (the issue's seven, in order)
 *
 * 1. **Solved once, at the start, from the course only.** {@link planGroupRide}
 *    searches a bracket for the base power whose simulated time over the
 *    route is `distance ÷ target`, in at most {@link GROUP_PLAN_SOLVE_STEPS}
 *    steps, so the same input is the same work and the same answer.
 * 2. **Steadier on climbs.** The base power is shaped by
 *    {@link groupGradeFactor}: #92's `pacingFactor` downhill, and uphill the
 *    same ramp to 8 % capped at {@link GROUP_PLAN_MAXIMUM_UPLIFT} (+5 %) rather
 *    than the solo pacer's +10 %. A lift by the front rider costs a drafting
 *    rider far more at climbing speed, because the draft is worth less there.
 * 3. **Ease before a climb, steady over the top**, read through ADR 0082's
 *    `pacerTerrainAt` (which reads `courseHillsAhead`): in the last 300 m
 *    before a climb the front eases by {@link GROUP_PLAN_EASE_BEFORE_CLIMB};
 *    for the first 200 m past a crest it holds at least the flat effort, so
 *    the group does not sit up at the top.
 * 4. **Keep pedalling downhill.** Nothing takes the front under #92's −20 %
 *    floor (`PACING_FACTOR_FLOOR`) of the base power, and the base power is at
 *    least {@link GROUP_PLAN_LEAST_BASE_WATTS}, so the power is never zero.
 * 5. **A time ledger** ({@link GroupLedger}): the planned elapsed time at the
 *    front's odometer against the group's riding time. A late group lifts, an
 *    early one eases, proportionally, inside ±{@link GROUP_LEDGER_BAND} of the
 *    base power, and never outside the envelope of rules 2 and 4.
 * 6. **Waiting is not chased back** (proposed for ADR 0101, #3297): a ledger
 *    step booked as paused adds no riding time, so after a wait the plan rides
 *    exactly as if the wait had never happened.
 * 7. **An unreachable target is refused, not approximated**: if no base power
 *    up to the group's capacity makes the average on this route,
 *    {@link planGroupRide} returns an error naming the highest average it can
 *    make (and the lowest, for a target under the gentlest base power).
 *
 * ## The speed model is the caller's
 *
 * `packages/physics` depends on this package, so this one cannot import its
 * steady-state solver or `draft.ts`. The caller hands in
 * {@link GroupPlanInput.frontSpeed}: the steady speed of the **front rider** —
 * the fixed bot mass, with the drag `draft.ts` §`leadFactor` gives a rider with
 * a wheel behind it — at a power and a grade. #3300 passes physics' own; this
 * package's tests pass a stand-in, and `packages/physics/src/group-plan.test.ts`
 * holds the plan to its time with physics' solver.
 *
 * ## The road the plan rides
 *
 * The route's own 10 m grid: one cell between each pair of samples, at the
 * mean of their two grades (the mean of `gradeAt`'s interpolation across the
 * cell), with one power and one steady speed each. The plan is solved for
 * one pass of the route. On a route with a finish an odometer is clamped to
 * `[0, totalDistance]`.
 *
 * **On a loop the plan is ridden lap after lap** (#3369): an odometer is read
 * at `odometer mod totalDistance`, so the power and the speed follow the road
 * on every lap as on the first, and {@link GroupPlan.plannedSecondsAt} counts
 * the laps before it, a whole lap's planned time each, so the ledger keeps
 * advancing. The target is then the average over **each lap**, and so over
 * every whole number of laps (ADR 0101 D-2.1, amendment of 2026-11-28,
 * accepted by the owner). The wrap is `%`, which IEEE 754 computes exactly,
 * so no rounding can differ between two machines.
 *
 * ## A target changed during the ride (#3424)
 *
 * {@link GroupPlanInput.fromOdometer} solves the plan for **the rest of the
 * ride from that odometer**: on a route with a finish, the road from there to
 * the finish, so the new target is the group's average over what is left; on
 * a loop, one lap from there, which is the same road as any whole lap, so the
 * plan is the lap's at the new target and the target is the average for each
 * lap from the press (ADR 0101's amendment of 2026-11-28 on D-2.2). The
 * caller restarts the ledger at the press (`step.ts` §`retargetGroupRide`).
 * Before that odometer the plan reads its first cell, and books no planned
 * time.
 *
 * ## Room-portable, and from no recorded ride
 *
 * Only `+ − × ÷`, comparisons, `Math.min`, `Math.max` and `Math.sqrt` (ADR 0067
 * D-5.2), so a room could run it later; no clock and no random draw, which
 * `eslint.config.js` refuses under `group-ride/` and `plan.test.ts` scans for.
 * There is no seed because no rule here draws: the rotation (#3299) is where
 * a group's draws are. The inputs are a route profile, a number the rider chose
 * and a speed model: there is nowhere in them for a recorded ride (ADR 0007 D4).
 * None of these numbers is ever sent to a trainer.
 */

import {
  BOT_MASS_KILOGRAMS,
  MAXIMUM_INTENSITY_WATTS_PER_KILOGRAM,
  MINIMUM_INTENSITY_WATTS_PER_KILOGRAM,
  PACING_CLIMB_REFERENCE_GRADE_PERCENT,
  PACING_FACTOR_FLOOR,
  pacingFactor,
} from '../pacer/pacing';
import { pacerTerrainAt } from '../pacer/terrain-rule';
import {
  metres,
  metresPerSecond,
  watts,
  type GradePercent,
  type Metres,
  type MetresPerSecond,
  type Watts,
} from '../quantities';
import type { RouteProfile } from '../route/profile';
import { GroupRideError } from './errors';

/**
 * The most the front lifts its power above the base, climbing: **+5 %**, at
 * 8 % and steeper. *Proposed* for ADR 0101 (#3297 Q2), half the solo pacer's
 * `PACING_MAXIMUM_UPLIFT`. A feel parameter, tuned in the harness (#3309).
 */
export const GROUP_PLAN_MAXIMUM_UPLIFT = 0.05;

/** The top of the front's envelope, as a multiplier of the base power. Derived. */
export const GROUP_PLAN_FACTOR_CEILING = 1 + GROUP_PLAN_MAXIMUM_UPLIFT;

/**
 * How much the front eases in the last 300 m before a climb (ADR 0082's
 * `PACER_BEFORE_CLIMB_M`): **5 %** of the shaped power. *The author's choice*,
 * a feel parameter for ADR 0101, under the pacer's 7 % because a group's ease
 * is felt by every wheel behind it.
 */
export const GROUP_PLAN_EASE_BEFORE_CLIMB = 0.05;

/**
 * The ledger's band: it moves the front's power by at most **±5 %** of the
 * base power (#3298 rule 5, *proposed*).
 */
export const GROUP_LEDGER_BAND = 0.05;

/**
 * How late, or early, in seconds, the group is when the ledger is at its full
 * band: **20 s**. Under it the correction is in proportion. *The author's
 * choice*: a few seconds of drift asks for a lift the rider barely feels.
 */
export const GROUP_LEDGER_FULL_BAND_SECONDS = 20;

/**
 * The gentlest base power the plan will solve for: #92's gentlest pace, 0.5
 * W/kg at the bot's 75 kg (37.5 W). The floor of rule 4 is a share of it, so
 * the front never pedals at zero.
 */
export const GROUP_PLAN_LEAST_BASE_WATTS =
  MINIMUM_INTENSITY_WATTS_PER_KILOGRAM * BOT_MASS_KILOGRAMS;

/**
 * The group's capacity when the caller names none: #92's hardest pace, 7 W/kg
 * at 75 kg (525 W). The group's own make-up (#3297 Q3) is for the caller to
 * pass as {@link GroupPlanInput.capacityWatts}.
 */
export const GROUP_PLAN_DEFAULT_CAPACITY_WATTS =
  MAXIMUM_INTENSITY_WATTS_PER_KILOGRAM * BOT_MASS_KILOGRAMS;

/**
 * The most steps the solve for the base power takes: **24**. A bracketed
 * false-position search with the Illinois rule, which converges faster than
 * halving, and each step rides the whole route through the caller's speed
 * model once, so the count is what a long route costs at the start. A fixed
 * bound, as `packages/physics`' steady-state solver has, so the same input is
 * the same work; the search stops early only once a step lands on the goal
 * exactly.
 */
export const GROUP_PLAN_SOLVE_STEPS = 24;

/**
 * The front rider's steady speed, metres per second, at `powerWatts` (always
 * above zero) on `gradePercent`. The caller's; see the file comment.
 */
export type GroupSpeedModel = (powerWatts: number, gradePercent: number) => number;

/** What a group plan is built from. */
export interface GroupPlanInput {
  /** The route, once. */
  readonly course: RouteProfile;
  /** The average the rider chose, over the whole route. */
  readonly targetSpeed: MetresPerSecond;
  /** The front rider's steady speed at a power and a grade. */
  readonly frontSpeed: GroupSpeedModel;
  /** The most base power the group can hold, watts; {@link GROUP_PLAN_DEFAULT_CAPACITY_WATTS} by default. */
  readonly capacityWatts?: number;
  /**
   * Where the plan starts, metres: a target changed mid-ride (#3424) is the
   * average from here on. Absent or at most nought, the whole route. On a
   * route with a finish it must be before the finish. @see the file comment
   */
  readonly fromOdometer?: number;
  /**
   * For a target the road refuses, the target to solve for instead, or
   * `undefined` to refuse it (#3424): handed the reason and the average the
   * road can make, the most for `target-unreachable` and the least for
   * `target-too-slow`. A mid-ride press toward what the road left allows
   * moves to it rather than being refused. The answer is held to the same
   * bounds, and refused as a target is if it is outside them. The bounds are
   * found by the same two rides of the road whatever the target, so a solve
   * that moved costs what a solve for the target it moved to costs. Absent,
   * every such target is refused.
   */
  readonly reachable?: (code: GroupReachCode, averageMetresPerSecond: number) => number | undefined;
}

/** Why a target is out of the road's reach: the two codes a plan refuses a target with. */
export type GroupReachCode = 'target-unreachable' | 'target-too-slow';

/**
 * The time ledger: the group's **riding** time so far, seconds. Time booked as
 * paused (the group waiting or regrouping for the rider) is not in it, which
 * is the whole of rule 6. Start from {@link GROUP_LEDGER_START} and step with
 * {@link stepGroupLedger}.
 */
export interface GroupLedger {
  readonly ridingSeconds: number;
}

/** A ledger at the start of the ride. */
export const GROUP_LEDGER_START: GroupLedger = { ridingSeconds: 0 };

/**
 * The ledger after `seconds` more of the ride. A paused step books nothing, so
 * the riding time after a wait is the same number, to the bit, as with no wait.
 *
 * @throws {GroupRideError} `ledger-step-out-of-range` for a step that is not a
 * finite number of seconds of at least zero.
 */
export function stepGroupLedger(
  ledger: GroupLedger,
  seconds: number,
  paused: boolean,
): GroupLedger {
  if (!Number.isFinite(seconds) || seconds < 0) {
    throw new GroupRideError(
      'ledger-step-out-of-range',
      'a group ledger step must be a finite number of seconds of at least zero',
    );
  }
  if (paused) return ledger;
  return { ridingSeconds: ledger.ridingSeconds + seconds };
}

/** A group's plan for one pass of the route, ridden lap after lap on a loop. */
export interface GroupPlan {
  /** The front's power on the flat, solved once from the course. */
  readonly basePower: Watts;
  /** The route's length: what the target is an average over (on a loop, one lap). */
  readonly distance: Metres;
  /** The average the plan makes: the rider's target. */
  readonly targetSpeed: MetresPerSecond;
  /**
   * The planned elapsed riding time at `odometer`, seconds: `distance ÷ target`
   * at the end, and on a loop that again for each lap before the one `odometer` is on.
   */
  plannedSecondsAt(odometer: number): number;
  /** The front's power at `odometer`, with the ledger's correction (rule 5). */
  powerAt(odometer: number, ledger: GroupLedger): Watts;
  /** The group's speed now: the planned steady speed on the road under the front. */
  speedNowAt(odometer: number): MetresPerSecond;
}

/** A target the plan refuses: unreachable on this route, or under the gentlest pace. */
export interface GroupPlanRefusal {
  readonly error: GroupRideError;
}

/**
 * The multiplier the gradient applies to the base power: #92's `pacingFactor`
 * downhill (to its −20 % floor at −6 %), and uphill the same linear ramp to
 * 8 % with its top at {@link GROUP_PLAN_FACTOR_CEILING}. A non-finite grade is
 * 1, as `pacingFactor` has it.
 */
export function groupGradeFactor(grade: GradePercent | number): number {
  const value: number = grade;
  if (!(value > 0)) return pacingFactor(value);
  return 1 + Math.min(value / PACING_CLIMB_REFERENCE_GRADE_PERCENT, 1) * GROUP_PLAN_MAXIMUM_UPLIFT;
}

/** The kilometres per hour in a metre per second, for a message. */
const KILOMETRES_PER_HOUR_PER_METRE_PER_SECOND = 3.6;

/** `speed` as a message names it: km/h to one place. */
const inKilometresPerHour = (speed: number): string =>
  `${(speed * KILOMETRES_PER_HOUR_PER_METRE_PER_SECOND).toFixed(1)} km/h`;

/** One cell of the route's grid: where it starts, how long it is, its grade and its share of the base power. */
export interface Cell {
  readonly start: number;
  readonly length: number;
  readonly grade: number;
  readonly factor: number;
}

/** The cells of `course`, with the shaped factor of rules 2 to 4 on each. */
function cellsOf(course: RouteProfile): readonly Cell[] {
  const total = course.totalDistance as number;
  const step = course.resolution as number;
  const grades = course.grades as readonly number[];
  const cells: Cell[] = [];
  for (let index = 0; index + 1 < grades.length; index += 1) {
    const start = index * step;
    const end = index + 2 === grades.length ? total : (index + 1) * step;
    const length = end - start;
    if (!(length > 0)) continue;
    const grade = ((grades[index] as number) + (grades[index + 1] as number)) / 2;
    const shaped = groupGradeFactor(grade);
    const terrain = pacerTerrainAt(course, start + length / 2);
    const factor =
      terrain === 'before-climb'
        ? Math.max(PACING_FACTOR_FLOOR, shaped * (1 - GROUP_PLAN_EASE_BEFORE_CLIMB))
        : terrain === 'over-the-top'
          ? Math.max(shaped, 1)
          : shaped;
    cells.push({ start, length, grade, factor });
  }
  return cells;
}

/**
 * The cells of the road from `from` on (#3424): those before it dropped, and
 * the one it falls in cut to start there, its grade and factor kept.
 */
function cellsFrom(cells: readonly Cell[], from: number): readonly Cell[] {
  const left: Cell[] = [];
  for (const cell of cells) {
    const end = cell.start + cell.length;
    if (end <= from) continue;
    left.push(cell.start >= from ? cell : { ...cell, start: from, length: end - from });
  }
  return left;
}

/** The cells of each course, worked out once: a course is never changed, and a re-solve (#3424) reads the same. */
const CELLS_OF_COURSE = new WeakMap<RouteProfile, readonly Cell[]>();

/** {@link cellsOf}, once for each course. */
function cellsOfCourse(course: RouteProfile): readonly Cell[] {
  const known = CELLS_OF_COURSE.get(course);
  if (known !== undefined) return known;
  const cells = cellsOf(course);
  CELLS_OF_COURSE.set(course, cells);
  return cells;
}

/** The front's steady speed at `power` on `grade`, checked. */
function checkedSpeed(model: GroupSpeedModel, power: number, grade: number): number {
  const speed = model(power, grade);
  if (!Number.isFinite(speed) || !(speed > 0)) {
    throw new GroupRideError(
      'speed-out-of-range',
      "the front rider's speed model must answer a finite speed above zero",
    );
  }
  return speed;
}

/**
 * A plan being solved, between two slices of the work (#3424): what
 * {@link startGroupPlanSolve} begins and {@link advanceGroupPlanSolve} carries
 * on. Plain data; its parts are the solve's own and are read by nothing else.
 */
export interface GroupPlanSolving {
  /** What the solve is for: fixed from the start. */
  readonly setup: GroupPlanSetup;
  /** The target solved for, m/s: the input's, or the one {@link GroupPlanInput.reachable} moved it to. */
  readonly target: number;
  /** Which question the solve is asking: the bracket's two ends, a step of the search, or the plan's speeds. */
  readonly stage: GroupPlanSolveStage;
  /** How far through the road the question in hand has got. */
  readonly pass: GroupPlanSolvePass;
}

/** What a solve is for, checked: a part of {@link GroupPlanSolving}. */
export interface GroupPlanSetup {
  readonly input: GroupPlanInput;
  readonly loop: boolean;
  readonly cells: readonly Cell[];
  readonly distance: number;
  readonly capacity: number;
}

/** The question in hand: a part of {@link GroupPlanSolving}. */
export type GroupPlanSolveStage =
  | { readonly kind: 'fastest' }
  | { readonly kind: 'slowest'; readonly fastest: number }
  | {
      readonly kind: 'search';
      readonly step: number;
      readonly low: number;
      readonly high: number;
      readonly lateLow: number;
      readonly lateHigh: number;
      readonly moved: 'low' | 'high' | undefined;
    }
  | { readonly kind: 'speeds' };

/**
 * One ride of the road at one base power, `index` cells in: a part of
 * {@link GroupPlanSolving}. `asked` and `speeds` are filled in place, but
 * only ever with what the speed model answers at that cell, so a solve
 * carried on twice from the same point writes the same numbers twice.
 */
export interface GroupPlanSolvePass {
  readonly base: number;
  readonly index: number;
  readonly seconds: number;
  readonly asked: Map<number, Map<number, number>>;
  readonly speeds: number[];
}

/** A fresh ride of the road at `base`. */
const freshPass = (base: number): GroupPlanSolvePass => ({
  base,
  index: 0,
  seconds: 0,
  asked: new Map(),
  speeds: [],
});

/**
 * Begin the solve {@link planGroupRide} runs, to be carried on a slice at a
 * time by {@link advanceGroupPlanSolve} (#3424): a target changed during the
 * ride is solved over the frames that follow the press rather than inside it.
 * The answer is the one {@link planGroupRide} gives for `input`, to the bit,
 * however the work is sliced.
 *
 * @throws {GroupRideError} as {@link planGroupRide}, for an input it refuses.
 */
export function startGroupPlanSolve(input: GroupPlanInput): GroupPlanSolving {
  const target: number = input.targetSpeed;
  if (!Number.isFinite(target) || !(target > 0)) {
    throw new GroupRideError(
      'target-out-of-range',
      "a group ride's target average must be a finite speed above zero",
    );
  }
  const capacity = input.capacityWatts ?? GROUP_PLAN_DEFAULT_CAPACITY_WATTS;
  if (!Number.isFinite(capacity) || capacity < GROUP_PLAN_LEAST_BASE_WATTS) {
    throw new GroupRideError(
      'capacity-out-of-range',
      `a group's capacity must be a finite power of at least ` +
        `${String(GROUP_PLAN_LEAST_BASE_WATTS)} W`,
    );
  }
  const loop = input.course.loop;
  const total = input.course.totalDistance as number;
  const asked = input.fromOdometer ?? 0;
  if (!Number.isFinite(asked)) {
    throw new GroupRideError(
      'odometer-not-finite',
      "a group plan's starting odometer must be a finite number of metres",
    );
  }
  const from = Math.max(0, asked);
  if (!loop && from >= total) {
    throw new GroupRideError(
      'odometer-past-finish',
      "a group plan's starting odometer must be before the route's finish",
    );
  }
  // #3424: on a route with a finish, only the road left from `from`; a lap
  // of a loop from any point is the same road as a whole lap.
  const whole = cellsOfCourse(input.course);
  const cells = loop || from === 0 ? whole : cellsFrom(whole, from);
  const distance = loop ? total : total - from;
  return {
    setup: { input, loop, cells, distance, capacity },
    target,
    stage: { kind: 'fastest' },
    pass: freshPass(capacity),
  };
}

/**
 * Carry `solving` on through at most `cells` more cells of the road, each a
 * cell ridden at one base power: the plan or the refusal once the solve is
 * done, else the solve where it stopped. A count of no more than nought does
 * nothing; `Infinity` runs it to the end.
 *
 * @throws {GroupRideError} `speed-out-of-range`, as {@link planGroupRide}.
 */
export function advanceGroupPlanSolve(
  solving: GroupPlanSolving,
  cells: number,
): GroupPlanSolving | GroupPlan | GroupPlanRefusal {
  const { setup } = solving;
  const road = setup.cells;
  const model = setup.input.frontSpeed;
  let { stage, target } = solving;
  let { base, index, seconds, asked, speeds } = solving.pass;
  let left = cells;
  for (;;) {
    // Ride the road at `base` from where the last slice stopped: the time over
    // each cell summed in order, as one unbroken ride of it sums them.
    const keep = stage.kind === 'speeds';
    while (index < road.length && left > 0) {
      const cell = road[index] as Cell;
      const power = base * cell.factor;
      const atPower = asked.get(power) ?? new Map<number, number>();
      asked.set(power, atPower);
      let speed = atPower.get(cell.grade);
      if (speed === undefined) {
        speed = checkedSpeed(model, power, cell.grade);
        atPower.set(cell.grade, speed);
      }
      if (keep) speeds[index] = speed;
      seconds += cell.length / speed;
      index += 1;
      left -= 1;
    }
    if (index < road.length) {
      return { setup, target, stage, pass: { base, index, seconds, asked, speeds } };
    }
    const next = afterPass(setup, target, stage, base, seconds);
    if ('error' in next) return next;
    if ('done' in next) return planOf(setup, target, base, speeds);
    ({ stage, target } = next);
    ({ base, index, seconds, asked, speeds } = freshPass(next.base));
  }
}

/** What the solve asks next: another ride of the road, at `base`. */
interface NextPass {
  readonly stage: GroupPlanSolveStage;
  readonly target: number;
  readonly base: number;
}

/** The refusal of `target` on a road whose average reaches `average`, for `code`. */
function refusal(code: GroupReachCode, target: number, average: number): GroupPlanRefusal {
  return {
    error:
      code === 'target-unreachable'
        ? new GroupRideError(
            code,
            `the group cannot average ${inKilometresPerHour(target)} on this route; ` +
              `the most it can average here is ${inKilometresPerHour(average)}`,
            average,
          )
        : new GroupRideError(
            code,
            `the group cannot average as little as ${inKilometresPerHour(target)} on this route; ` +
              `the least it can average here is ${inKilometresPerHour(average)}`,
            average,
          ),
  };
}

/**
 * The target `setup` is solved for once the road is known to take `fastest`
 * seconds at the most power, and `slowest` at the least (`undefined` before
 * that ride): `target` itself, or where {@link GroupPlanInput.reachable} moves
 * it; or the refusal. Each bound is the one a fresh solve for the answer meets.
 */
function withinReach(
  setup: GroupPlanSetup,
  target: number,
  fastest: number,
  slowest: number | undefined,
): number | GroupPlanRefusal {
  const { distance } = setup;
  const outOfReach = (asked: number): GroupReachCode | undefined => {
    const goal = distance / asked;
    if (fastest > goal) return 'target-unreachable';
    return slowest !== undefined && slowest < goal ? 'target-too-slow' : undefined;
  };
  const code = outOfReach(target);
  if (code === undefined) return target;
  const average = distance / (code === 'target-unreachable' ? fastest : (slowest as number));
  const moved = setup.input.reachable?.(code, average);
  // Moved, the answer must be a target a fresh solve takes; else the first refusal stands.
  if (moved === undefined || !Number.isFinite(moved) || !(moved > 0) || outOfReach(moved)) {
    return refusal(code, target, average);
  }
  return moved;
}

/** What the solve asks next, once the road is ridden at `base` in `seconds`: another ride, a refusal, or the plan. */
function afterPass(
  setup: GroupPlanSetup,
  target: number,
  stage: GroupPlanSolveStage,
  base: number,
  seconds: number,
): NextPass | GroupPlanRefusal | { readonly done: true } {
  const { distance, capacity } = setup;
  switch (stage.kind) {
    case 'fastest': {
      const within = withinReach(setup, target, seconds, undefined);
      if (typeof within !== 'number') return within;
      return {
        stage: { kind: 'slowest', fastest: seconds },
        target: within,
        base: GROUP_PLAN_LEAST_BASE_WATTS,
      };
    }
    case 'slowest': {
      const within = withinReach(setup, target, stage.fastest, seconds);
      if (typeof within !== 'number') return within;
      const goal = distance / within;
      // Time falls as the base power rises: `low` stays too slow (`lateLow` > 0)
      // and `high` fast enough (`lateHigh` ≤ 0). Each step tries where the line
      // between them crosses the goal; when one end moves twice running, the
      // other end's lateness is halved (the Illinois rule), so the bracket
      // shrinks from both ends.
      return searchFrom(
        {
          kind: 'search',
          step: 0,
          low: GROUP_PLAN_LEAST_BASE_WATTS,
          high: capacity,
          lateLow: seconds - goal,
          lateHigh: stage.fastest - goal,
          moved: undefined,
        },
        within,
        capacity,
      );
    }
    case 'search': {
      const late = seconds - distance / target;
      const searched: GroupPlanSolveStage =
        late > 0
          ? {
              ...stage,
              step: stage.step + 1,
              low: base,
              lateLow: late,
              lateHigh: stage.moved === 'low' ? stage.lateHigh / 2 : stage.lateHigh,
              moved: 'low',
            }
          : {
              ...stage,
              step: stage.step + 1,
              high: base,
              lateHigh: late,
              lateLow: stage.moved === 'high' ? stage.lateLow / 2 : stage.lateLow,
              moved: 'high',
            };
      return searchFrom(searched, target, base);
    }
    case 'speeds':
      return { done: true };
  }
}

/**
 * The search's next step from `stage`, or, after {@link GROUP_PLAN_SOLVE_STEPS}
 * or once a step lands on the goal, the ride at `base` that keeps each speed.
 */
function searchFrom(
  stage: Extract<GroupPlanSolveStage, { kind: 'search' }>,
  target: number,
  base: number,
): NextPass {
  if (stage.step >= GROUP_PLAN_SOLVE_STEPS || !(stage.lateHigh < 0)) {
    return { stage: { kind: 'speeds' }, target, base };
  }
  const { low, high, lateLow, lateHigh } = stage;
  return { stage, target, base: (low * lateHigh - high * lateLow) / (lateHigh - lateLow) };
}

/** The plan at `base`, with the front's steady speed in each cell. */
function planOf(
  setup: GroupPlanSetup,
  target: number,
  base: number,
  speeds: readonly number[],
): GroupPlan {
  const { cells, distance, loop, input } = setup;
  const before: number[] = [];
  let elapsed = 0;
  for (let index = 0; index < cells.length; index += 1) {
    before.push(elapsed);
    elapsed += (cells[index] as Cell).length / (speeds[index] as number);
  }

  /** The planned time of one whole pass, seconds: `distance ÷ target`, to the solve's precision. */
  const passSeconds = elapsed;

  /**
   * Where on one pass `odometer` is: on a loop, wrapped into `[0, distance)`
   * (#3369); on a route with a finish, as it is, for the cells to clamp.
   */
  const passAt = (odometer: number): number => {
    if (!Number.isFinite(odometer)) {
      throw new GroupRideError(
        'odometer-not-finite',
        "a group's odometer must be a finite number of metres",
      );
    }
    if (!loop) return odometer;
    const on = odometer % distance;
    return on < 0 ? on + distance : on;
  };

  /** The cell under `on`, a point of one pass, clamped to the route, found by comparisons alone. */
  const cellIndexAt = (on: number): number => {
    let first = 0;
    let last = cells.length - 1;
    while (first < last) {
      const middle = (first + last + 1) >> 1;
      if ((cells[middle] as Cell).start <= on) {
        first = middle;
      } else {
        last = middle - 1;
      }
    }
    return first;
  };
  const along = (odometer: number, index: number): number => {
    const cell = cells[index] as Cell;
    return Math.min(Math.max(odometer, cell.start), cell.start + cell.length) - cell.start;
  };
  const plannedSecondsAt = (odometer: number): number => {
    const on = passAt(odometer);
    const index = cellIndexAt(on);
    const within = (before[index] as number) + along(on, index) / (speeds[index] as number);
    // On a loop, a whole pass's planned time for each lap before this one.
    return loop ? ((odometer - on) / distance) * passSeconds + within : within;
  };

  return {
    basePower: watts(base),
    distance: metres(distance),
    // The input's own, unless the solve moved it (`GroupPlanInput.reachable`).
    targetSpeed: target === input.targetSpeed ? input.targetSpeed : metresPerSecond(target),
    plannedSecondsAt,
    powerAt(odometer: number, ledger: GroupLedger): Watts {
      const index = cellIndexAt(passAt(odometer));
      const late = ledger.ridingSeconds - plannedSecondsAt(odometer);
      const share = Math.min(1, Math.max(-1, late / GROUP_LEDGER_FULL_BAND_SECONDS));
      const factor = Math.min(
        GROUP_PLAN_FACTOR_CEILING,
        Math.max(PACING_FACTOR_FLOOR, (cells[index] as Cell).factor + share * GROUP_LEDGER_BAND),
      );
      return watts(base * factor);
    },
    speedNowAt(odometer: number): MetresPerSecond {
      return metresPerSecond(speeds[cellIndexAt(passAt(odometer))] as number);
    },
  };
}

/**
 * Plan the group's power over `input.course` so that its average is
 * `input.targetSpeed`, or refuse a target it cannot make: the solve of
 * {@link startGroupPlanSolve} run to its end at once.
 *
 * @throws {GroupRideError} `target-out-of-range` for a target that is not a
 * finite speed above zero, `capacity-out-of-range` for a capacity under
 * {@link GROUP_PLAN_LEAST_BASE_WATTS}, `speed-out-of-range` for a speed model
 * that answers anything but a finite speed above zero, `odometer-not-finite`
 * for a {@link GroupPlanInput.fromOdometer} that is not a finite number of
 * metres, and `odometer-past-finish` for one at or past a route's finish.
 */
export function planGroupRide(input: GroupPlanInput): GroupPlan | GroupPlanRefusal {
  return advanceGroupPlanSolve(startGroupPlanSolve(input), Infinity) as
    GroupPlan | GroupPlanRefusal;
}
