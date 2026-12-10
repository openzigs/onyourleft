// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **The group ride's setup** — #3303, epic #3296,
 * [ADR 0101](../../../../../docs/adr/0101-the-ai-group-ride.md) D-1, D-2 and
 * D-3.4: turning "ride with a group at 30 km/h, five riders" into a ride, or
 * into a refusal a rider can act on. `pacer-choice.ts` is the pattern: the
 * pure core, with the screen (`StageChooser.tsx`) drawing its answer.
 *
 * ## What it holds
 *
 * - **The average speed** the rider chose, in metres a second, typed in their
 *   own display units (ADR 0020). It is the group's average over the whole
 *   route (D-2.1), and the plan (`@onyourleft/domain` §`planGroupRide`) is
 *   solved for it on the route chosen. **A target the group cannot make there
 *   is refused with the most, or the least, it can average, never
 *   approximated** (D-2.2): {@link groupRideAsked} says so and the chooser
 *   blocks *Ride*, so no ride starts without the group the rider asked for.
 * - **The size of the group**: {@link GROUP_RIDE_LEAST_BOTS} to
 *   {@link GROUP_RIDE_MOST_BOTS} bots, {@link GROUP_RIDE_DEFAULT_BOTS} unless
 *   chosen (D-3.4).
 * - **The kind of ride** (#3420): `no-drop`, the default (the owner's ruling
 *   3 of 2026-11-26), `drop`, or `soft-drop` (#3421) (`@onyourleft/domain`
 *   §`GROUP_RIDE_KINDS`).
 *   A choice without one is `no-drop`.
 * - **The coaching** (#3422, ADR 0101 D-5.7): a level from
 *   `@onyourleft/domain` §`CUE_LEVELS`, `learn` unless chosen, and whether
 *   `learn` fades, on unless switched off (*Fade the coaching*).
 * - **The rider's pull** (#3700): how long the rider's turn on the front is
 *   when the ride starts, in the ride's own range and step
 *   (`rider-input.ts`, 10 s to 2 min by 10 s),
 *   {@link GROUP_RIDE_DEFAULT_PULL_SECONDS} unless chosen. The ride's own
 *   control changes it from there (#3631). On a phone, where that control is
 *   not drawn, this is the rider's way to choose one. The first-ride
 *   walkthrough keeps its own {@link GROUP_WALKTHROUGH_RIDER_PULL_MS}.
 *
 * ## Remembered on the device
 *
 * {@link readGroupRideKept} and {@link writeGroupRideKept}: one key, plain
 * JSON, and anything that does not read is the default, as every device
 * preference here. The chooser's first render reads it, so the switch, the
 * speed, the size and the kind are as the rider left them after a reload. A
 * kind that does not read, a kept value from before #3420 included, is
 * `no-drop`.
 *
 * ## The first-ride walkthrough (#3425)
 *
 * {@link groupWalkthroughChoice}: one slow rotation with each step explained
 * before it happens (`walkthrough.ts`), on the route chosen, with a line of
 * {@link GROUP_WALKTHROUGH_BOTS} bots and a rider's pull of
 * {@link GROUP_WALKTHROUGH_RIDER_PULL_MS}, at
 * {@link GROUP_WALKTHROUGH_SPEED_SHARE} of a suggested speed or
 * {@link GROUP_WALKTHROUGH_FALLBACK_SPEED} with none, **held inside the
 * speeds the plan can make on that route**. Offered the first time the group
 * ride is switched on on a device, with *Skip*, and from the setup at any time
 * after; never forced. {@link GroupRideKept.walkthroughSeen} keeps whether it
 * was skipped or completed.
 *
 * **What it hands the ride to** (#3486): it is coached at `learn` and names
 * it, with the rider's own *Fade the coaching*, so once it ends the ride
 * carries on at Learn (#3425's "used for one rotation and then handed to
 * Learn"); and ridden to its end, at the speed the rider chose in the setup
 * ({@link GroupRideChoice.chosenSpeed}), re-planned for the road left as a
 * *Faster* press is (`ride-group.ts` §`stepGroupRideSession`).
 *
 * ## What it is not offered beside
 *
 * {@link groupRideUnavailable}: a workout holding the trainer at a set power
 * (D-1.5, Q7), and the draft switched off on this device (Q8). Each has one
 * sentence, shown beside the switch, which is then disabled. **A loop is
 * offered a group** (#3369): `@onyourleft/domain` §`planGroupRide` reads the
 * plan at the odometer wrapped into the lap and counts the laps in its planned
 * time, so the group follows the road and the ledger advances lap after lap.
 *
 * Nothing here is a trainer target, and nothing here reaches a trainer.
 */

import {
  GROUP_RIDE_DEFAULT_KIND,
  CUE_LEVELS,
  ROTATION_RIDER_PULL_MS,
  isGroupRideKind,
  metresPerSecond,
  type CueLevel,
  type GroupPlan,
  type GroupPlanRefusal,
  type GroupRideKind,
  type RouteProfile,
} from '@onyourleft/domain';
import type { UnitSystem } from '@onyourleft/store';

import { speedFrom, speedIn, speedUnit } from '../../units/format';
import type { PreferenceStorage } from '../hud/announce-preference';
import {
  GROUP_PULL_SECONDS_LEAST,
  GROUP_PULL_SECONDS_MOST,
  GROUP_PULL_SECONDS_STEP,
} from './rider-input';

import {
  groupPlanFromAnswer,
  groupPlanner,
  type GroupPlanAnswer,
  type GroupPlanWant,
} from './plan-solve';

/** Namespaced, because the origin is shared. The `v1` is the value's. */
export const GROUP_RIDE_STORAGE_KEY = 'oyl.game.groupRide.v1';

/** The fewest bots a group holds — ADR 0101 D-3.4. */
export const GROUP_RIDE_LEAST_BOTS = 3;

/** The most bots a group holds — ADR 0101 D-3.4: a line of eight with the rider. */
export const GROUP_RIDE_MOST_BOTS = 7;

/** The bots a group holds unless the rider chose: a line of six with the rider. */
export const GROUP_RIDE_DEFAULT_BOTS = 5;

/**
 * The average the speed box starts on, metres a second: **30 km/h**, the
 * epic's own example. Through `units/format.ts`, the one place a unit is
 * converted (#238).
 */
export const GROUP_RIDE_DEFAULT_SPEED: number = speedFrom(30, 'metric');

/**
 * The rider's pull unless they chose another, seconds: **30**, the rotation's
 * own (`@onyourleft/domain` §`ROTATION_RIDER_PULL_MS`) — #3700.
 */
export const GROUP_RIDE_DEFAULT_PULL_SECONDS = ROTATION_RIDER_PULL_MS / 1_000;

/**
 * Every pull length the setup offers, shortest first — #3700: the ride's own
 * control's range and step (`rider-input.ts`), so the setup offers no length
 * the ride could not step to.
 */
export const GROUP_PULL_SECONDS_CHOICES: readonly number[] = Array.from(
  { length: (GROUP_PULL_SECONDS_MOST - GROUP_PULL_SECONDS_LEAST) / GROUP_PULL_SECONDS_STEP + 1 },
  (_, index) => GROUP_PULL_SECONDS_LEAST + index * GROUP_PULL_SECONDS_STEP,
);

/** Whether `seconds` is a pull length the setup offers (#3700). */
export function groupPullSecondsOffered(seconds: unknown): seconds is number {
  return typeof seconds === 'number' && GROUP_PULL_SECONDS_CHOICES.includes(seconds);
}

/** A group ride as it is ridden: what the rider chose, and nothing else. */
export interface GroupRideChoice {
  /** The average speed for the whole ride, metres a second. */
  readonly targetSpeed: number;
  /** How many bots ride in the line beside the rider. */
  readonly bots: number;
  /** The kind of ride (#3420); absent, `no-drop`. */
  readonly kind?: GroupRideKind;
  /** `true` for the first-ride walkthrough (#3425). @see groupWalkthroughChoice */
  readonly walkthrough?: true;
  /**
   * The coaching level (#3422, `@onyourleft/domain` §`CUE_LEVELS`). Absent is
   * `learn`; the chooser always names one.
   */
  readonly level?: CueLevel | undefined;
  /**
   * Whether `learn` fades to `remind` after clean rotations (#3422). Absent is
   * off, so a choice that names no coaching is coached as before levels
   * existed; the chooser always names it, on unless the rider turned it off.
   */
  readonly fade?: boolean | undefined;
  /**
   * The rider's pull at the start, seconds (#3700). Absent is
   * {@link GROUP_RIDE_DEFAULT_PULL_SECONDS}; the chooser always names one.
   * A walkthrough names none: it rides {@link GROUP_WALKTHROUGH_RIDER_PULL_MS}.
   */
  readonly riderPullSeconds?: number | undefined;
  /**
   * The speed the rider chose in the setup, metres a second, that a
   * walkthrough ridden to its end hands the ride to (#3486, ADR 0101 Q6 of
   * the walkthrough's amendment): only on a walkthrough's choice, and only
   * where the setup's speed is one the group can ride. Absent, the ride keeps
   * the walkthrough's speed after it. @see groupWalkthroughChoice
   */
  readonly chosenSpeed?: number | undefined;
}

/** What the device remembers of the setup. */
export interface GroupRideKept extends GroupRideChoice {
  /** Whether the switch was on. */
  readonly on: boolean;
  readonly kind: GroupRideKind;
  /**
   * Whether the first-ride walkthrough was skipped or ridden to its end on
   * this device (#3425): then it is no longer offered unprompted, and the
   * setup's own entry still offers it.
   */
  readonly walkthroughSeen: boolean;
  /** The level last chosen: `learn` on a device that has kept none (#3422, owner question 3). */
  readonly level: CueLevel;
  /** Whether *Fade the coaching* was on: on by default (#3422). */
  readonly fade: boolean;
  /** The pull length last chosen (#3700): {@link GROUP_RIDE_DEFAULT_PULL_SECONDS} on a device that kept none. */
  readonly riderPullSeconds: number;
}

/** The setup on a device that has kept none. */
export const DEFAULT_GROUP_RIDE: GroupRideKept = {
  on: false,
  targetSpeed: GROUP_RIDE_DEFAULT_SPEED,
  bots: GROUP_RIDE_DEFAULT_BOTS,
  kind: GROUP_RIDE_DEFAULT_KIND,
  walkthroughSeen: false,
  level: 'learn',
  fade: true,
  riderPullSeconds: GROUP_RIDE_DEFAULT_PULL_SECONDS,
};

/** Whether `bots` is a size a group may have. */
export function groupRideSized(bots: unknown): bots is number {
  return (
    typeof bots === 'number' &&
    Number.isInteger(bots) &&
    bots >= GROUP_RIDE_LEAST_BOTS &&
    bots <= GROUP_RIDE_MOST_BOTS
  );
}

/**
 * The setup this device kept. Never throws; each part that does not read is
 * the default's, so a size from a build with other bounds does not lose the
 * speed beside it.
 */
export function readGroupRideKept(storage: PreferenceStorage | undefined): GroupRideKept {
  let raw: unknown;
  try {
    const text = storage?.getItem(GROUP_RIDE_STORAGE_KEY) ?? null;
    raw = text === null ? undefined : (JSON.parse(text) as unknown);
  } catch {
    return DEFAULT_GROUP_RIDE;
  }
  if (typeof raw !== 'object' || raw === null) return DEFAULT_GROUP_RIDE;
  const { on, targetSpeed, bots, kind, walkthroughSeen, level, fade, riderPullSeconds } = raw as {
    on?: unknown;
    riderPullSeconds?: unknown;
    targetSpeed?: unknown;
    bots?: unknown;
    kind?: unknown;
    walkthroughSeen?: unknown;
    level?: unknown;
    fade?: unknown;
  };
  return {
    on: on === true,
    walkthroughSeen: walkthroughSeen === true,
    targetSpeed:
      typeof targetSpeed === 'number' && Number.isFinite(targetSpeed) && targetSpeed > 0
        ? targetSpeed
        : DEFAULT_GROUP_RIDE.targetSpeed,
    bots: groupRideSized(bots) ? bots : DEFAULT_GROUP_RIDE.bots,
    // #3420: none, an unknown one or not a word, and the ride is no-drop.
    kind: isGroupRideKind(kind) ? kind : DEFAULT_GROUP_RIDE.kind,
    // #3422: an unknown level, or none, is learn; a fade that is not a yes or a no is on.
    level: CUE_LEVELS.find((known) => known === level) ?? DEFAULT_GROUP_RIDE.level,
    fade: typeof fade === 'boolean' ? fade : DEFAULT_GROUP_RIDE.fade,
    // #3700: a length the setup does not offer, or none, is 30 s.
    riderPullSeconds: groupPullSecondsOffered(riderPullSeconds)
      ? riderPullSeconds
      : DEFAULT_GROUP_RIDE.riderPullSeconds,
  };
}

/**
 * Keep the setup. `false` when the device refused — a full or blocked store —
 * as `solo-draft-preference.ts` §`writeSoloDraftChoice` answers.
 */
export function writeGroupRideKept(
  storage: PreferenceStorage | undefined,
  kept: GroupRideKept,
): boolean {
  if (storage === undefined) return false;
  try {
    storage.setItem(
      GROUP_RIDE_STORAGE_KEY,
      JSON.stringify({
        on: kept.on,
        targetSpeed: kept.targetSpeed,
        bots: kept.bots,
        kind: kept.kind,
        walkthroughSeen: kept.walkthroughSeen,
        level: kept.level,
        fade: kept.fade,
        riderPullSeconds: kept.riderPullSeconds,
      }),
    );
    return true;
  } catch {
    return false;
  }
}

/** A speed as the speed box holds it: the rider's units, to one decimal, with no trailing `.0`. */
export function groupSpeedText(targetSpeed: number, units: UnitSystem): string {
  return String(Math.round(speedIn(metresPerSecond(targetSpeed), units) * 10) / 10);
}

/**
 * The speed in the box, metres a second, or `undefined` for a box that holds
 * no speed above zero: an empty one, or one with words in it.
 */
export function groupSpeedTyped(text: string, units: UnitSystem): number | undefined {
  const trimmed = text.trim();
  const value = trimmed === '' ? Number.NaN : Number(trimmed);
  return Number.isFinite(value) && value > 0 ? speedFrom(value, units) : undefined;
}

/** Why a group ride is not offered now. A closed list: each has one sentence. */
export type GroupRideUnavailable = 'workout' | 'draft-off';

/**
 * The one sentence for each reason, shown beside the switch — drafts for the
 * owner's approval, as every new sentence is (ADR 0101 Q16). Plain words, no
 * place and no number.
 */
export const GROUP_RIDE_UNAVAILABLE_TEXT: Readonly<Record<GroupRideUnavailable, string>> = {
  workout:
    'A group ride is not offered while a workout holds your trainer at a set power: taking a turn on the front needs you to change your effort freely.',
  'draft-off':
    'A group ride is not offered with the draft switched off: riding in a line teaches nothing without it.',
};

/**
 * What the average the rider chooses is — #3447, ADR 0101's *What this
 * costs*: the group's average over the whole route, or over each lap of a
 * loop (the amendment of 2026-11-28), held by riding faster than it on the
 * flat and downhill and slower on climbs. One sentence each, shown with the
 * speed box and describing it; drafts for the owner's approval (Q16). Plain
 * words, no place and no number.
 */
export const GROUP_RIDE_AVERAGE_TEXT = {
  route:
    'This is the group’s average over the whole route: to make it, the group rides faster on the flat and downhill, and slower on climbs.',
  loop: 'This is the group’s average over each lap: to make it, the group rides faster on the flat and downhill, and slower on climbs.',
} as const;

/**
 * Why a group ride is not offered, or `undefined` where it is — ADR 0101
 * D-1.5. A workout comes first: it is the one the rider cannot change from
 * this screen; then the draft, changed in Settings. A loop is offered one
 * (#3369), and so is a route with a finish: the route is never a reason.
 *
 * @param workout - whether a workout holds the trainer (`trainer-port.ts`
 *   §`GameTrainerKind` `workout`).
 * @param drafted - whether this device drafts a solo ride
 *   (`solo-draft-preference.ts` §`readSoloDraftChoice`).
 */
export function groupRideUnavailable(
  workout: boolean,
  drafted: boolean,
): GroupRideUnavailable | undefined {
  if (workout) return 'workout';
  return drafted ? undefined : 'draft-off';
}

/**
 * The plan for `choice` on `course`, on the group's own physics: made from the
 * one answer the chooser refuses by and the ride is ridden by
 * (`plan-solve.ts`), so the two cannot differ. **The answer the chooser
 * already has is not solved again** (#3614): a press of *Ride* asks the speed
 * model nothing. With none kept, it is solved here.
 */
export function groupRidePlan(
  choice: GroupRideChoice,
  course: RouteProfile,
): GroupPlan | GroupPlanRefusal {
  return groupPlanFromAnswer(
    groupPlanner().now(course, choice.targetSpeed),
    course,
    choice.targetSpeed,
  );
}

/**
 * How the setup reads the plan's answer for a route and a speed (metres a
 * second) — #3614. `undefined` is **not known yet**: it is being solved
 * (`plan-solve.ts` §`GroupPlanner.want`), and the setup says so rather than
 * wait for it. {@link groupPlanNow} never answers that.
 */
export type GroupPlanRead = (
  course: RouteProfile,
  targetSpeed: number,
) => GroupPlanAnswer | undefined;

/** The answer at once, solved on this thread where none is kept. */
const groupPlanNow: GroupPlanRead = (course, targetSpeed) =>
  groupPlanner().now(course, targetSpeed);

/**
 * What the rider reads while the group's plan is being made — #3614, the
 * owner's ruling of 2026-12-01 (the app says when it is working). The
 * wording is the owner's, approved on PR #3624 the same day.
 */
export const GROUP_RIDE_PLANNING_TEXT = 'Planning the group’s ride…';

/**
 * How long a plan is in the making before {@link GROUP_RIDE_PLANNING_TEXT} is
 * shown: **half a second** — the owner's ruling on PR #3624, so that a short
 * route's plan does not flash it. *Ride* is busy and unavailable for the whole
 * of the making, from its first millisecond; only the words wait.
 */
export const GROUP_RIDE_PLANNING_DELAY_MS = 500;

/** The walkthrough's line: **three bots**, the fewest a group holds (#3425, owner question 2). */
export const GROUP_WALKTHROUGH_BOTS = GROUP_RIDE_LEAST_BOTS;

/** The walkthrough rides at this share of a suggested speed: **85 %** (#3425, owner question 2). */
export const GROUP_WALKTHROUGH_SPEED_SHARE = 0.85;

/** The walkthrough's speed with no suggestion, metres a second: **22 km/h** (#3425, owner question 2). */
export const GROUP_WALKTHROUGH_FALLBACK_SPEED: number = speedFrom(22, 'metric');

/** The rider's pull in the walkthrough, ms: **15 s**, half the ordinary pull (#3425, owner question 2). */
export const GROUP_WALKTHROUGH_RIDER_PULL_MS = 15_000;

/**
 * How far inside the plan's reachable range a walkthrough speed outside it is
 * brought: **1 %** of the most or the least it can average, so the plan solved
 * for it is not refused at the very edge by its own rounding.
 */
export const GROUP_WALKTHROUGH_REACH_MARGIN = 0.01;

/** The walkthrough's words on the setup (#3425). ⚠️ Drafts for the owner's approval (ADR 0101 Q16). */
export const GROUP_WALKTHROUGH_OFFER_TEXT = {
  prompt:
    'New to riding in a line? Ride one slow turn of it, each step explained before it happens.',
  show: 'Show me how it works (one slow rotation)',
  skip: 'Skip',
} as const;

/** What a walkthrough hands the ride to once it ends (#3486). @see groupWalkthroughChoice */
export interface GroupWalkthroughAfter {
  /** The speed chosen in the setup, metres a second, or `undefined` where it is none the group can ride. */
  readonly chosenSpeed: number | undefined;
  /** Whether *Fade the coaching* is on in the setup. */
  readonly fade: boolean;
}

/**
 * The first-ride walkthrough on `course`, or `undefined` where the plan can
 * make no speed there at all — #3425. Its speed is
 * {@link GROUP_WALKTHROUGH_SPEED_SHARE} of `suggested`, the speed suggested
 * from the rider's own rides (#3423), or {@link GROUP_WALKTHROUGH_FALLBACK_SPEED}
 * with none; and a speed the plan refuses on this route is brought inside what
 * it can make, by {@link GROUP_WALKTHROUGH_REACH_MARGIN}. Solved by the same
 * {@link groupRidePlan} the ride is ridden by, so the two cannot differ.
 * It names its coaching, `learn`, with `after`'s fade (off with none), and
 * `after`'s chosen speed (#3486).
 *
 * @param suggested - metres a second, or `undefined` with no suggestion.
 * @param after - what the ride carries on at once the walkthrough ends.
 */
export function groupWalkthroughChoice(
  course: RouteProfile,
  suggested: number | undefined,
  read: GroupPlanRead = groupPlanNow,
  after?: GroupWalkthroughAfter,
): GroupRideChoice | undefined {
  const wanted =
    suggested !== undefined && Number.isFinite(suggested) && suggested > 0
      ? GROUP_WALKTHROUGH_SPEED_SHARE * suggested
      : GROUP_WALKTHROUGH_FALLBACK_SPEED;
  const at = (targetSpeed: number): GroupRideChoice => ({
    targetSpeed,
    bots: GROUP_WALKTHROUGH_BOTS,
    walkthrough: true,
    // #3486: the hand-off to Learn, named rather than left to a default.
    level: 'learn',
    fade: after?.fade === true,
    ...(after?.chosenSpeed === undefined ? {} : { chosenSpeed: after.chosenSpeed }),
  });
  // `undefined` is an answer not known yet (#3614): no walkthrough until it is.
  const first = read(course, wanted);
  if (first === undefined) return undefined;
  if (first.kind === 'solved') return at(wanted);
  // A refusal says what the plan can make here; a speed it will not take at all says nothing.
  const within = first.reachable;
  if (within === undefined) return undefined;
  const inside =
    first.code === 'target-too-slow'
      ? within * (1 + GROUP_WALKTHROUGH_REACH_MARGIN)
      : within * (1 - GROUP_WALKTHROUGH_REACH_MARGIN);
  return read(course, inside)?.kind === 'solved' ? at(inside) : undefined;
}

/**
 * The share of the rider's own solo pace a first group ride is suggested at —
 * #3423: a little below it, so the turns on the front are ones they can hold.
 * The owner's proposed figure; `suggest-port.ts` reads the pace.
 */
export const GROUP_RIDE_SUGGEST_SHARE = 0.9;

/**
 * The speed to suggest for the group, as a whole number in the rider's units
 * (ADR 0020, through `units/format.ts`), or `undefined` for none — #3423.
 *
 * {@link GROUP_RIDE_SUGGEST_SHARE} of `pace`, rounded **down** to a whole
 * km/h or mph, and held inside what the group can average on `course`: where
 * it is more than the most, the most, rounded down; where less than the
 * least, the least, rounded up — so the figure suggested is always one the
 * group takes, and pressing it never brings up a refusal.
 *
 * @param pace - the rider's own solo pace, metres a second
 *   (`suggest-port.ts` §`soloPace`), or `undefined` when too few rides count.
 * @param course - the route chosen, or `undefined` before one is.
 */
export function groupRideSuggested(
  pace: number | undefined,
  units: UnitSystem,
  course: RouteProfile | undefined,
  read: GroupPlanRead = groupPlanNow,
): number | undefined {
  if (pace === undefined || course === undefined) return undefined;
  const shown = Math.floor(speedIn(metresPerSecond(pace * GROUP_RIDE_SUGGEST_SHARE), units));
  // Under one unit is no speed the box takes (`groupSpeedTyped` wants one above nought).
  if (shown < 1) return undefined;
  // The answer the box's own refusal is made by, so the two cannot differ.
  const answer = read(course, speedFrom(shown, units));
  // Not known yet: nothing is suggested until it is.
  if (answer === undefined) return undefined;
  if (answer.kind === 'solved') return shown;
  const within = answer.reachable;
  if (within === undefined) return undefined;
  const reachableShown = speedIn(metresPerSecond(within), units);
  return answer.code === 'target-too-slow' ? Math.ceil(reachableShown) : Math.floor(reachableShown);
}

/** What the rider asked for, or what is wrong with it. At most one is defined. */
export interface GroupRideAsked {
  /** The group to ride with, or `undefined` when there is to be none. */
  readonly ride: GroupRideChoice | undefined;
  /**
   * What to tell the rider, when they asked for a group and the setup cannot
   * make one. Present **only** when {@link ride} is absent *and* a group was
   * asked for, as `pacer-choice.ts` §`PacerChoice.problem` is.
   */
  readonly problem: string | undefined;
  /**
   * `true` while the plan for what the rider asked is being made (#3614):
   * there is no {@link ride} yet and no {@link problem}, and the chooser says
   * {@link GROUP_RIDE_PLANNING_TEXT} and holds *Ride* until there is one.
   */
  readonly planning?: true;
}

const NO_GROUP: GroupRideAsked = { ride: undefined, problem: undefined };

/** A speed the group can make, in the rider's units, rounded toward what it can make. */
function reachable(speed: number, units: UnitSystem, round: (value: number) => number): string {
  const shown = round(speedIn(metresPerSecond(speed), units) * 10) / 10;
  return `${String(shown)} ${speedUnit(units)}`;
}

/**
 * The rider's choice, as the chooser needs it.
 *
 * @param wanted - whether the switch is on, and the mode offered.
 * @param speedText - whatever is in the speed box, as typed, in `units`.
 * @param bots - the size chosen.
 * @param course - the route chosen, or `undefined` before one is: no group
 *   and no complaint.
 * @param coaching - the level and the fade chosen (#3422), carried into the
 *   choice as they are; absent, the choice names none.
 * @param kind - the kind of ride (#3420); a `no-drop` choice names none.
 * @param read - how the plan's answer is read (#3614); absent, at once.
 */
export function groupRideAsked(
  wanted: boolean,
  speedText: string,
  bots: number,
  units: UnitSystem,
  course: RouteProfile | undefined,
  coaching?: { readonly level: CueLevel; readonly fade: boolean },
  kind: GroupRideKind = GROUP_RIDE_DEFAULT_KIND,
  read: GroupPlanRead = groupPlanNow,
): GroupRideAsked {
  if (!wanted || course === undefined) return NO_GROUP;
  const targetSpeed = groupSpeedTyped(speedText, units);
  if (targetSpeed === undefined) {
    return { ride: undefined, problem: 'Choose an average speed for the group.' };
  }
  if (!groupRideSized(bots)) {
    return {
      ride: undefined,
      problem:
        `Choose a group of ${String(GROUP_RIDE_LEAST_BOTS)} to ` +
        `${String(GROUP_RIDE_MOST_BOTS)} riders.`,
    };
  }
  const choice: GroupRideChoice = {
    targetSpeed,
    bots,
    ...(kind === GROUP_RIDE_DEFAULT_KIND ? {} : { kind }),
    ...(coaching === undefined ? {} : { level: coaching.level, fade: coaching.fade }),
  };
  const answer = read(course, targetSpeed);
  if (answer === undefined) return { ride: undefined, problem: undefined, planning: true };
  if (answer.kind === 'invalid') {
    // A speed the plan will not take at all: an overflowed figure.
    return { ride: undefined, problem: 'Choose an average speed for the group.' };
  }
  if (answer.kind === 'solved') return { ride: choice, problem: undefined };
  const within = answer.reachable;
  const asked = `${speedText.trim()} ${speedUnit(units)}`;
  if (within === undefined) {
    return { ride: undefined, problem: `The group cannot average ${asked} on this route.` };
  }
  // Rounded toward what the group can make, so the figure shown is one it takes.
  return answer.code === 'target-too-slow'
    ? {
        ride: undefined,
        problem:
          `The group cannot average as little as ${asked} on this route. ` +
          `The least it can average here is ${reachable(within, units, Math.ceil)}.`,
      }
    : {
        ride: undefined,
        problem:
          `The group cannot average ${asked} on this route. ` +
          `The most it can average here is ${reachable(within, units, Math.floor)}.`,
      };
}

/** What the chooser's group ride setup is made from — #3614. */
export interface GroupRideSetupInput {
  /** Whether the switch is on. */
  readonly on: boolean;
  /** Whatever is in the speed box, as typed, in {@link units}. */
  readonly speed: string;
  readonly bots: number;
  readonly units: UnitSystem;
  /** The route chosen, or `undefined` before one is. */
  readonly course: RouteProfile | undefined;
  readonly level: CueLevel;
  readonly fade: boolean;
  readonly kind: GroupRideKind;
  /** The rider's pull at the start, seconds (#3700): named in the ride asked for. */
  readonly riderPullSeconds: number;
  /** The rider's own solo pace, metres a second (`suggest-port.ts`), or `undefined`. */
  readonly pace: number | undefined;
}

/** The chooser's group ride setup, and what it is still waiting for. */
export interface GroupRideSetup {
  readonly asked: GroupRideAsked;
  /** @see groupRideSuggested */
  readonly suggested: number | undefined;
  /** @see groupWalkthroughChoice */
  readonly walkthrough: GroupRideChoice | undefined;
  /**
   * The answers `read` did not have, in the order to solve them: the group
   * asked for first, since *Ride* waits for it. Empty once all is known.
   */
  readonly wants: readonly GroupPlanWant[];
}

/**
 * The whole of the chooser's group ride setup from what is **known now** —
 * #3614: the group asked for ({@link groupRideAsked}), the speed to suggest
 * ({@link groupRideSuggested}) and the first-ride walkthrough
 * ({@link groupWalkthroughChoice}), each from the answers `read` has and never
 * by solving one, with the answers it lacked listed for
 * `plan-solve.ts` §`GroupPlanner.want`. With the switch off nothing is asked:
 * none of the three is shown then. The walkthrough rides at a share of the
 * speed suggested, so it is not asked for until the suggestion is known.
 */
export function groupRideSetup(input: GroupRideSetupInput, read: GroupPlanRead): GroupRideSetup {
  const { course, units } = input;
  const wants: GroupPlanWant[] = [];
  const noted: GroupPlanRead = (asked, targetSpeed) => {
    const answer = read(asked, targetSpeed);
    if (answer === undefined) wants.push({ course: asked, targetSpeed });
    return answer;
  };
  const answered = groupRideAsked(
    input.on,
    input.speed,
    input.bots,
    units,
    course,
    { level: input.level, fade: input.fade },
    input.kind,
    noted,
  );
  // #3700: the ride asked for starts at the pull chosen; the walkthrough keeps its own.
  const asked =
    answered.ride === undefined
      ? answered
      : { ...answered, ride: { ...answered.ride, riderPullSeconds: input.riderPullSeconds } };
  if (!input.on || course === undefined) {
    return { asked, suggested: undefined, walkthrough: undefined, wants };
  }
  const before = wants.length;
  const suggested = groupRideSuggested(input.pace, units, course, noted);
  const walkthrough =
    wants.length === before
      ? groupWalkthroughChoice(
          course,
          suggested === undefined ? undefined : speedFrom(suggested, units),
          noted,
          // #3486: the ride asked for is the speed the walkthrough hands on to.
          { chosenSpeed: asked.ride?.targetSpeed, fade: input.fade },
        )
      : undefined;
  return { asked, suggested, walkthrough, wants };
}
