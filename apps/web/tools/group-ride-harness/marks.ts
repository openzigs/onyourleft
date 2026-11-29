// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #3309's harness: **the pass marks**, each with the reason it is there. A
 * mark is one score of one scripted rider on one fixture course, held at
 * least or at most a figure. Below any mark the command exits 1, and
 * `marks.*.test.ts` go red in `pnpm run test`.
 *
 * They pin the owner's rulings of 2026-11-26 and #3302's bandwidth:
 *
 * | Mark | Rider | Courses | Holds |
 * |---|---|---|---|
 * | `finishes-with-group` | `weak`, `absent`, `climb-stop` | all | no more than the draft's reach behind the nearest member ahead at the finish |
 * | `stays-in-reach` | `weak`, `absent`, `climb-stop` | all | never beyond the draft's reach for longer than {@link RECOVERY_SECONDS} |
 * | `no-crawl-after-stop` | `climb-stop` | all | the group at a crawl (`score.ts` §`CRAWL_MPS`) for no more than {@link CLIMB_STOP_CRAWL_SECONDS} |
 * | `makes-the-average` | `steady` | hilly | the group's average within 1 % of the one asked |
 * | `takes-a-pull` | `never-presses` | all | at least one turn on the front |
 * | `not-stuck-on-front` | `never-presses` | all | no turn on the front longer than the pull, its grace and the fade's dwell |
 * | `surging-said` | `surger` | flat, hilly | `surging` said or marked at least once |
 * | `no-correction` | `steady` | all | no correction said or marked |
 * | `cue-ceiling` | `steady` | all | cues a minute at or below #3302's ceiling |
 * | `pulls-on-time` | `steady` | all | no turn on the front longer than the pull and the window its press waits for |
 * | `change-ends` | `keeps-power` | all | no pull change longer than the rider's drift bound |
 * | `back-in-turn` | `keeps-power` | all | at least two turns on the front: back in the order after a pull, and round again |
 * | `ease-said-again` | `keeps-power` | flat, hilly | `ease` said again within a drift back |
 * | `off-front-said` | `keeps-power` | hilly | `past-front` said or marked at least once |
 * | `not-chased` | `attacker` | all | while they are off the front, no gap between two bots of the line wider than the wheel band |
 * | `rotates-without-rider` | `attacker` | all | the front changes at least twice while they are off it |
 * | `seated-after-off-front` | `attacker` | all | at least one turn on the front after the line comes back to them |
 * | `follows-at-plan` | `follows-6m`, `follows-12m` | all | the group's average within {@link FOLLOWER_AVERAGE_PERCENT} % of the one asked |
 * | `wanders-at-pace` | `wanders-15m` | all | the group's average within {@link WANDERER_AVERAGE_PERCENT} % of the one asked |
 *
 * `surging-said` is not asked of the rolling course: there the rider's turns
 * are cut short by the rotation's fade rule at a crest, where the group's
 * speed steps up faster than anyone on the front can follow it, so a surge
 * seldom has its dwell. The scores show it (`presses` is 0 for the steady
 * rider there); it is a finding for the rotation (#3410), not a mark.
 *
 * `keeps-power` (#3442) presses pull off and rides on at the pull's power.
 * On the rolling course its turns end at a crest by the same fade rule, never
 * by a press, and its drift back is on a climb, where nothing but the safety
 * cues is said: so `ease-said-again` and `off-front-said` are asked of the
 * other two courses, and `off-front-said` only of the hilly one, the one
 * where it rides away up the road. The rolling course still scores the
 * seconds it is `off-the-front`.
 */

import { CUE_CEILING_PER_MINUTE, ROTATION_WHEEL_BAND_METRES } from '@onyourleft/domain';
import { DRAFT_REACH_METRES } from '@onyourleft/physics';

import type { HarnessCourse } from './courses';
import type { ScriptedRider } from './riders';
import type { RideScore } from './score';

/** A fixture course's name. */
export type CourseName = HarnessCourse['name'];

const ALL_COURSES: readonly CourseName[] = ['flat', 'hilly', 'rolling'];

/** One pass mark. */
export interface PassMark {
  /** A short word, as the table and the results file name it. */
  readonly mark: string;
  readonly rider: ScriptedRider;
  readonly courses: readonly CourseName[];
  /** Why the mark is there: printed beside it, never written to the results file. */
  readonly reason: string;
  /** The score held, or `null` where the ride has none, which is below the mark. */
  readonly scored: (score: RideScore) => number | null;
  /** The least the score may be; absent, no least. */
  readonly least?: number;
  /** The most the score may be; absent, no most. */
  readonly most?: number;
}

/**
 * The longest a rider who never presses may be on the front, seconds: **45**,
 * the rider's pull (`ROTATION_RIDER_PULL_MS`, 30 s), its grace
 * (`ROTATION_RIDER_GRACE_MS`, 10 s) and the fade's dwell
 * (`ROTATION_FADE_DWELL_MS`, 5 s) as they stand. Written as a number and not
 * summed from them, so that a change to the rotation that keeps a rider on
 * the front longer goes red here rather than moving the mark with it;
 * `score.test.ts` says when the three no longer add up to it.
 */
export const STUCK_ON_FRONT_SECONDS = 45;

/**
 * The longest a rider who presses on time is on the front, seconds: **31**,
 * the rider's pull (`ROTATION_RIDER_PULL_MS`, 30 s) and the one decision
 * window the press waits for. A number, for the reason
 * {@link STUCK_ON_FRONT_SECONDS} is one.
 */
export const ON_TIME_PULL_SECONDS = 31;

/**
 * The longest one pull change may take with a rider who does not drift back,
 * seconds: **20**, the rotation's drift bound (`ROTATION_RIDER_DRIFT_MOST_MS`)
 * as it stands. A number, for the reason {@link STUCK_ON_FRONT_SECONDS} is
 * one: a rotation that waits longer for the rider goes red here.
 */
export const CHANGE_MOST_SECONDS = 20;

/**
 * The longest a rider the group waits for may be beyond the draft's reach,
 * seconds: **20**, the recovery time `@onyourleft/physics`
 * §`group-no-drop.test.ts` states for #3301's rider at 60 %.
 */
export const RECOVERY_SECONDS = 20;

/**
 * The longest the group may be at a crawl in the `climb-stop` rider's ride,
 * seconds: **540**, the three minutes of the stop and the recovery time
 * `@onyourleft/physics` §`group-no-drop.test.ts` states for the paced line
 * (360 s) after it. A number, for the reason {@link STUCK_ON_FRONT_SECONDS}
 * is one. Before #3405 the ride scored about 1 790 s: the group set off from
 * the stop at the pace of the rider's standing start.
 */
export const CLIMB_STOP_CRAWL_SECONDS = 540;

/**
 * How far the group's average may be from the one asked with a rider who
 * follows at a steady distance past the wheel band, percent: **5** (#3444).
 * They can hold the plan, so the group should ride it; the harness measured
 * them within 3.3 % on every course. A number, for the reason
 * {@link STUCK_ON_FRONT_SECONDS} is one.
 */
export const FOLLOWER_AVERAGE_PERCENT = 5;

/**
 * The same for a rider whose gap wanders out to 15 m and back, percent:
 * **20** (#3444). Losing 15 m in a minute reads as losing ground, so the line
 * eases for it; the harness measured 12.5 % under on the rolling course and
 * within 1.1 % on the other two. Before #3444 that ride stalled on the rolling
 * course and never finished.
 */
export const WANDERER_AVERAGE_PERCENT = 20;

/** The marks. See the file comment's table. */
export const PASS_MARKS: readonly PassMark[] = [
  ...(['weak', 'absent', 'climb-stop'] as const).map((rider): PassMark => ({
    mark: 'finishes-with-group',
    rider,
    courses: ALL_COURSES,
    reason:
      "owner ruling 3, no-drop with no lower limit: a rider at 60 % of the group's power, or one who stops for minutes, finishes with the group",
    scored: (score) => score.finishBehindM,
    most: DRAFT_REACH_METRES,
  })),
  ...(['weak', 'absent', 'climb-stop'] as const).map((rider): PassMark => ({
    mark: 'stays-in-reach',
    rider,
    courses: ALL_COURSES,
    reason:
      'owner ruling 3, the group waits with no lower limit: the rider is never beyond the draft reach for longer than the recovery time of #3301, a stop of minutes included',
    scored: (score) => score.longestBeyondReachSeconds,
    most: RECOVERY_SECONDS,
  })),
  {
    mark: 'no-crawl-after-stop',
    rider: 'climb-stop',
    courses: ALL_COURSES,
    reason:
      '#3405, a standing start is not a pace: a rider who stops for three minutes on a climb does not leave the group at a crawl for long after they ride on',
    scored: (score) => score.crawlSeconds,
    most: CLIMB_STOP_CRAWL_SECONDS,
  },
  {
    mark: 'makes-the-average',
    rider: 'steady',
    courses: ['hilly'],
    reason:
      'owner ruling 1, a true ride average: the group makes the speed asked over a hilly course to within 1 %, holding steadier effort on the climb',
    scored: (score) =>
      score.averageOffPercent === null ? null : Math.abs(score.averageOffPercent),
    most: 1,
  },
  {
    mark: 'takes-a-pull',
    rider: 'never-presses',
    courses: ALL_COURSES,
    reason: 'a rider who never presses still comes to the front in turn',
    scored: (score) => score.riderPulls,
    least: 1,
  },
  {
    mark: 'not-stuck-on-front',
    rider: 'never-presses',
    courses: ALL_COURSES,
    reason:
      'ADR 0101, nobody is kept on the front: a rider who fades without pressing is passed by the line within the pull, its grace and the fade dwell',
    scored: (score) => score.riderLongestPullSeconds,
    most: STUCK_ON_FRONT_SECONDS,
  },
  {
    mark: 'surging-said',
    rider: 'surger',
    courses: ['flat', 'hilly'],
    reason: '#3302: a rider who lifts on the front is told to hold the speed',
    scored: (score) => score.corrections.surging,
    least: 1,
  },
  {
    mark: 'pulls-on-time',
    rider: 'steady',
    courses: ALL_COURSES,
    reason:
      "ADR 0101 D-3.7, the rider's press: a rider who presses pull off when the pull's time is up is off the front within a window of it",
    scored: (score) => score.riderLongestPullSeconds,
    most: ON_TIME_PULL_SECONDS,
  },
  ...(['follows-6m', 'follows-12m'] as const).map((rider): PassMark => ({
    mark: 'follows-at-plan',
    rider,
    courses: ALL_COURSES,
    reason:
      "#3444: a rider who follows at a steady distance past the wheel band, and can hold the plan, has the group at the plan's speed: the remembered pace does not follow the line's own speed down",
    scored: (score) =>
      score.averageOffPercent === null ? null : Math.abs(score.averageOffPercent),
    most: FOLLOWER_AVERAGE_PERCENT,
  })),
  {
    mark: 'wanders-at-pace',
    rider: 'wanders-15m',
    courses: ALL_COURSES,
    reason:
      '#3444: a rider whose gap wanders out to 15 m and back every 2 minutes finishes with a group near the speed asked, not one at a standstill',
    scored: (score) =>
      score.averageOffPercent === null ? null : Math.abs(score.averageOffPercent),
    most: WANDERER_AVERAGE_PERCENT,
  },
  {
    mark: 'change-ends',
    rider: 'keeps-power',
    courses: ALL_COURSES,
    reason:
      '#3442: a rider who pulls off and keeps their power takes the last seat within the drift bound, and the line rotates on',
    scored: (score) => score.longestChangeSeconds,
    most: CHANGE_MOST_SECONDS,
  },
  {
    mark: 'back-in-turn',
    rider: 'keeps-power',
    courses: ALL_COURSES,
    reason:
      '#3442: a rider who pulls off and keeps their power is back in the order and comes to the front again',
    scored: (score) => score.riderPulls,
    least: 2,
  },
  {
    mark: 'ease-said-again',
    rider: 'keeps-power',
    courses: ['flat', 'hilly'],
    reason:
      '#3442: a rider who has not drifted back is told once more to ease, an event that never urges more effort',
    scored: (score) => score.easeRepeats,
    least: 1,
  },
  {
    mark: 'off-front-said',
    rider: 'keeps-power',
    courses: ['hilly'],
    reason: '#3442: a rider aside who rides away up the road is off the front, and is told so',
    scored: (score) => score.corrections['past-front'],
    least: 1,
  },
  {
    mark: 'not-chased',
    rider: 'attacker',
    courses: ALL_COURSES,
    reason:
      'ADR 0101 D-3.8, the group does not chase: while the rider is off the front every bot of the line stays inside the wheel band of the bot ahead of it',
    scored: (score) => score.offFrontBotGapM,
    most: ROTATION_WHEEL_BAND_METRES,
  },
  {
    mark: 'rotates-without-rider',
    rider: 'attacker',
    courses: ALL_COURSES,
    reason: '#3441: the line goes on rotating among the bots while the rider is off the front',
    scored: (score) => score.offFrontRotations,
    least: 2,
  },
  {
    mark: 'seated-after-off-front',
    rider: 'attacker',
    courses: ALL_COURSES,
    reason:
      '#3441: the rider takes their seat at the back when the line comes back to them, and comes round to the front again',
    scored: (score) => score.pullsAfterOffFront,
    least: 1,
  },
  {
    mark: 'no-correction',
    rider: 'steady',
    courses: ALL_COURSES,
    reason: '#3302 bandwidth: a rider who holds the wheel and pulls on time is never corrected',
    scored: (score) => score.correctionsAll,
    most: 0,
  },
  {
    mark: 'cue-ceiling',
    rider: 'steady',
    courses: ALL_COURSES,
    reason:
      "#3302's ceiling: a clean rider hears no more cues a minute than this, so the ride does not nag",
    scored: (score) => score.cuesPerMinute,
    most: CUE_CEILING_PER_MINUTE,
  },
];

/** A mark held against one ride's scores. */
export interface MarkResult {
  readonly mark: string;
  readonly rider: ScriptedRider;
  readonly course: CourseName;
  readonly scored: number | null;
  readonly least: number | null;
  readonly most: number | null;
  readonly passed: boolean;
}

/** Whether `scored` holds `mark`. */
export function holds(mark: Pick<PassMark, 'least' | 'most'>, scored: number | null): boolean {
  if (scored === null || !Number.isFinite(scored)) return false;
  if (mark.least !== undefined && scored < mark.least) return false;
  if (mark.most !== undefined && scored > mark.most) return false;
  return true;
}

/** The marks asked of `rider` on `course`. */
export function marksFor(rider: ScriptedRider, course: CourseName): readonly PassMark[] {
  return PASS_MARKS.filter((each) => each.rider === rider && each.courses.includes(course));
}

/** Every mark asked of `rider` on `course`, held against `score`. */
export function markRide(rider: ScriptedRider, course: CourseName, score: RideScore): MarkResult[] {
  return marksFor(rider, course).map((each) => {
    const scored = each.scored(score);
    return {
      mark: each.mark,
      rider,
      course,
      scored,
      least: each.least ?? null,
      most: each.most ?? null,
      passed: holds(each, scored),
    };
  });
}
