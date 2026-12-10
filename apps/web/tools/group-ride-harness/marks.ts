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
 * | `finishes-with-group` | `weak`, `absent`, `climb-stop`, `crest-stop` | all | no more than the draft's reach behind the nearest member ahead at the finish |
 * | `stays-in-reach` | `weak`, `absent`, `climb-stop`, `crest-stop` | all | never beyond the draft's reach for longer than {@link RECOVERY_SECONDS} |
 * | `no-crawl-after-stop` | `climb-stop` | all | the group at a crawl (`score.ts` §`CRAWL_MPS`) for no more than {@link CLIMB_STOP_CRAWL_SECONDS} |
 * | `makes-the-average` | `steady` | hilly | the group's average within 1 % of the one asked |
 * | `takes-a-pull` | `never-presses` | all | at least one turn on the front |
 * | `not-stuck-on-front` | `never-presses` | all | no turn on the front longer than the pull, its grace and the fade's dwell |
 * | `surging-said` | `surger` | all | `surging` said or marked at least once |
 * | `no-correction` | `steady`, `sits-in` | all | no correction said or marked |
 * | `cue-ceiling` | `steady` | all | cues a minute at or below #3302's ceiling |
 * | `pulls-on-time` | `steady` | all | its longest turn on the front the pull, and no longer than the pull and the window its press waits for |
 * | `follows-at-plan` | `follows-6m`, `follows-12m` | all | the group's average within {@link FOLLOWER_AVERAGE_PERCENT} % of the one asked |
 * | `wanders-at-pace` | `wanders-15m` | all | the group's average within {@link WANDERER_AVERAGE_PERCENT} % of the one asked |
 * | `presses-pull-off` | `steady` | all | pull off pressed at least once |
 * | `sweep-wheel-at-pace` | `sweep-wheel-6m` | flat, hilly | the group's average within {@link SWEEP_WHEEL_AVERAGE_PERCENT} % of the one asked |
 * | `no-flicker` | `steady`, `screen`, the four efforts, `presses-holds`, `breaks-away` | all | no role flip (`score.ts` §`FLICKER_SECONDS`) |
 * | `never-ahead` | `steady`, `never-presses`, `screen`, `presses-holds` (all); `effort-150`–`effort-200` (flat) | | no second `off-the-front` |
 * | `turns-in-order` | as `never-ahead` | | every bot new to the front on the old front's wheel before it: nobody passed over (#3498) |
 * | `gets-the-front` | `screen` (all); `effort-180`, `effort-200` (flat) | | at least one turn on the front |
 * | `no-pass-through` | as `never-ahead` | | no bot through the rider while they hold their place |
 * | `place-agrees` | `steady`, `never-presses`, `screen` (all); `effort-180` (flat) | | *In line* reads the drawn place in every window |
 * | `change-bounded` | `steady`, `presses-holds` | all | no change after a press longer than {@link CHANGE_MOST_SECONDS} |
 * | `brought-round` | `effort-150`, `effort-180`, `effort-200` | all | no turn on the front longer than {@link OVERSTAY_MOST_SECONDS} (#3499) |
 * | `holds-the-plan` | `surger` | flat, hilly | the line no more than {@link FRONT_DRAG_MOST_KMH} over the group's speed behind them on the front (#3499) |
 * | `pulls-from-the-front` | the four efforts, `steady`, `never-presses`, `screen`, `presses-holds` | all | the strip never shows the rider's pull for longer than {@link PLACE_GRACE_SECONDS} with a bot of the line drawn ahead of them (#3622) |
 * | `sheltered-on-a-wheel` | as `pulls-from-the-front` | all | never drawn on a wheel with none of its shelter for longer than that (#3622) |
 * | `pulls-when-told` | `presses-when-told` | all, and `told.climb.test.ts`'s long climb | no turn on the front longer than {@link TOLD_PULL_SECONDS} (#3443) |
 * | `aside-not-ahead` | `surger` (flat, hilly); `effort-180`, `effort-200` (hilly) | | never `off-the-front`: aside and up the road of the line is no break (#3442) |
 * | `aside-told` | `surger` | flat, hilly | `past-front` said or marked at least once: aside and up the road of the line, past the change's grace (#3442) |
 *
 * **What the group's speed does on level road at a steady effort** (#3593,
 * the owner's ride of 2026-12-01) is not a mark here: it is held by
 * `holds-target.flat.test.ts`, on a longer road of its own (`holds-target.ts`).
 *
 * ⚠️ **A mark that `awaits` an issue is not yet a gate** (#3502). The seven
 * after `wanders-at-pace` were written red: the owner's ride of 2026-11-29
 * found what they score, and the harness as it stood scored none of it. A
 * mark awaiting a fix is ridden, printed `AWAITS #n` with its score, and left
 * out of the exit code and of `marks.*.test.ts`; the pull request that fixes
 * it takes `awaits` off, and from then it is held like any other. The same
 * goes for `no-correction` on the hilly and rolling courses, which the
 * deeper line broke: with five bots both are clean at the game's tick
 * ({@link NO_CORRECTION_ISSUE}). Which rides await what is
 * {@link WRITTEN_RED}.
 *
 * The rolling course is asked `surging-said` since #3410, and every course
 * `pulls-on-time`'s least and `presses-pull-off`. Until then the rotation's
 * fade rule could end the steady rider's turn at a crest, where the group's
 * speed steps up faster than anyone on the front can follow it: on the
 * hilly course their longest turn was 18 s and they never pressed.
 *
 * `sweep-wheel-at-pace` is asked of neither the rolling course nor the
 * `sweep-wheel-12m` rider: there the group still ends far under the speed
 * asked, or the ride never finishes, for a cause past the sweep's wheel
 * (#3481). The scores show them.
 */

import { CUE_CEILING_PER_MINUTE, CUE_PLACE_GRACE_MS } from '@onyourleft/domain';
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
 * How long the picture may take to show a change of the rider's place,
 * seconds: the grace before they are told where to be (#3622), **3**.
 */
export const PLACE_GRACE_SECONDS = CUE_PLACE_GRACE_MS / 1_000;

/** The riders #3622's two marks are asked of: those who roll up through the line, or take turns in it. */
const PLACED_RIDERS = [
  'steady',
  'never-presses',
  'screen',
  'effort-150',
  'effort-180',
  'effort-200',
  'effort-250',
  'presses-holds',
] as const;

/** #3502's finding on the deeper line: a wheel-holder corrected on the hilly and rolling courses. */
export const NO_CORRECTION_ISSUE = 3503;

/**
 * What #3498 left of the marks #3502 wrote red for it: a role that flickers
 * behind the line, and a bot past a rider who is latching back on or braking.
 */
export const BEHIND_FLICKER_ISSUE = 3536;

/**
 * The issue for a rider who overstays the front and is not brought round
 * while a climb holds the come-through and they are inside the fade's margin
 * (#3610, found by #3593).
 */
export const HELD_COME_THROUGH_ISSUE = 3610;

/**
 * The issue for the rides below their mark with the line at its real length
 * (#4113, found by #3633): a follower whose gap a bot latching on ahead takes
 * 2.4 m out of, a rider re-seated level with the line on a descent, and a
 * change long enough to show the rider on the front behind the bot drifting
 * back.
 */
export const REAL_LENGTH_ISSUE = 4113;

/**
 * The issue for a line that waits for a gapped rider, splits on a descent,
 * and whose rear seats stop in the road on the climb after it (#4114, found
 * by #3633).
 */
export const SPLIT_WAIT_ISSUE = 4114;

/** A ride of a mark that is not yet a gate: the issue whose fix it waits for, by rider and course. */
type Awaiting = Readonly<
  Partial<Record<ScriptedRider, Readonly<Partial<Record<CourseName, number>>>>>
>;

/** `issue` on each of `courses`. */
const on = (
  issue: number,
  ...courses: readonly CourseName[]
): Partial<Record<CourseName, number>> =>
  Object.fromEntries(courses.map((course) => [course, issue]));

/**
 * The rides written red (#3502), by mark: each the ride below its mark on
 * `main` as #3502 found it, and the issue whose fix it waits for. Nothing
 * else: a ride of these marks that holds today is a gate from today. See the
 * file comment.
 */
export const WRITTEN_RED: Readonly<Record<string, Awaiting>> = {
  'no-correction': { steady: on(NO_CORRECTION_ISSUE, 'hilly', 'rolling') },
  // #3466's measured 8.6 % under on the hilly course with five bots at a quarter-second tick;
  // the deeper line at the game's tick is 22.4 % under. The loss left is #3481's. On the flat
  // course the sweep's tow (#3498, the owner's ruling of 2026-11-30) brings the rider back.
  // #3633: on the flat course too with the line at its real length, 10.028 against 10 (#3481).
  'sweep-wheel-at-pace': { 'sweep-wheel-6m': on(3481, 'flat', 'hilly') },
  // What #3498 left: flips behind the line, gapped or off the back, never through ahead (#3536).
  // The four steady efforts' rides came off with #3593: a line that waits only past 15 m, and
  // changes speed slowly, no longer flips a rider between gapped and off the back.
  // The 150 W rider's rolling ride went back on with #3593's third round (the sample rides of
  // 2026-12-01): the line now carries its speed into a climb, so this rider loses the wheel at
  // its foot and not half way up, and is once gapped, off the back and gapped again there.
  // And the screen rider's hilly ride came off with it: no flip, so it is a gate from here.
  // Their rolling ride came off with #3543: on the front they ride the speed the line is asked
  // and no longer flip. That held their hilly ride with the line over the climb, where a sweep
  // let go 60 m up the road of the line was measured as its tail and the rider flipped between
  // its last wheel and off the back every window; `no-drop.ts` §`outOfOrder` ends that.
  // #3633 took the rolling ride off: 0, with the line at its real length. Their hilly ride goes
  // on: gapped and back in the line within 2 s, twice, behind the line (0.064).
  'no-flicker': {
    'effort-150': on(BEHIND_FLICKER_ISSUE, 'hilly'),
  },
  // `main`'s entry for the screen rider's hilly ride, written red against #3498, now with the
  // issue that owns it (#3543): on the front, the HUD's *Group* is their own speed (#3501), so
  // they carry it onto the climb at a real jump in power, and the line rightly does not chase.
  // On the rolling course too since #3622. This rider comes back to a waiting line faster than
  // it rides, and is through it by the rules in a second or two (#3633: the rules' line is a
  // wheel gap a rider). Until #3622 the picture kept the bots they had passed drawn ahead of
  // them, so they braked behind a wheel that was not there by the rules. Now the line is drawn
  // back past them, they have the front as the rules have it, and #3543 carries them off it.
  // The ride on `main` (e047ca1c3) held this mark and was no ride with the group: cohesion
  // 0.066, 3 952 s beyond the reach, 644 m behind after a rejoin, one pull. On #3622's head:
  // cohesion 0.601 and five pulls, and 149 s off the front of it.
  // #3543 held the hilly ride: 0. On the rolling course the rider is counted off the front for
  // another reason (#4048): the lift that chased them back onto the line at a climb's foot,
  // which carried them through it, is read as a break. 244 s.
  // #3633 took that ride off, and it is not a repair: with the line at its real length the
  // rider is gapped on a descent, the waiting line splits and stops on the climb after it, and
  // they brake behind it to the end (#4114, cohesion 0.067). Nothing is ahead of them to count.
  // Its own mark, `gets-the-front`, is written red against #4114 below; #4048 is still open.
  // #3622's own mark, red on one ride: rolling through the line down a descent, the 150 W rider
  // has the front by the rules a second before the last of the line is drawn behind them, 4 s
  // against the 3 s grace. The rules' line is a wheel gap a rider and the drawn one a bicycle
  // and a wheel gap, so the picture owes a bike length for each seat gained (#3633).
  // #3633 held it: 2, with the rules' line at its real length. The 200 W rider's hilly ride is
  // 7 now: a change at the real length is about 20 s, and the bot that pulled off is drawn
  // ahead of the rider on the front as it drifts back (#4113).
  'pulls-from-the-front': { 'effort-200': on(REAL_LENGTH_ISSUE, 'hilly') },
  // A bot past the screen rider as they latch back on, and past them as they brake hard (#3536).
  // The rider who presses and holds the group's speed aside was written red here on the hilly
  // course while #3593's first build had a change fall on the 8 % descent; the set-off (the line
  // builds to its pace with the rider) moved the changes again, and that ride holds: 0.
  // It is red there again, and on the rolling course, with #3593's third round: 1 and 2. This
  // one is #3593's own doing, and has its own issue (#3629). The front now comes past a rider
  // who has not eased at 2 % over the speed asked and not 12 %, so one who holds the group's
  // speed aside is not passed and is seated last 15 s into the change
  // (`ROTATION_RIDER_UNPASSED_MS`), up the road of the bots the rules then have ahead of them.
  // On the flat course it holds: 0. On the hilly course it holds again since #3410, which
  // keeps the rider closing on the group's speed over the crest on the front and so moves the
  // changes after it: 0. #3629 is not fixed by that, and the rolling ride is still 2.
  // The screen rider's hilly ride came off with #3543: with the line over the climb, 0.
  // #3633 took three rides off: 0. The presses-holds rolling ride holds, and the screen rider's
  // rolling ride is no repair: they are stopped behind a line that split, with nothing to pass
  // them (#4114). It puts two on: on the 8 % descent the steady and screen riders roll up level
  // with the line, front wheels together, and a bot a centimetre behind is a centimetre ahead
  // a tick later (#4113).
  'no-pass-through': {
    steady: on(REAL_LENGTH_ISSUE, 'hilly'),
    screen: on(REAL_LENGTH_ISSUE, 'hilly'),
  },
  // #3593 moved when this rider reaches the front: 30 s before a climb, which then holds the
  // come-through (#3443) while they ride it under the speed asked by less than the fade's
  // margin. 125 s on the front. Both rules are older than #3593 (#3610).
  // #3593's third round moved the 180 W rider's turn onto a climb in the same way: 111 s on
  // the front, the come-through held for the length of the climb.
  // #3633's longer change moved the 150 W rider's turn there too: the change ran on past their
  // pull's end, and the climb then held the come-through. 145 s on the front.
  'brought-round': {
    'effort-150': on(HELD_COME_THROUGH_ISSUE, 'rolling'),
    'effort-180': on(HELD_COME_THROUGH_ISSUE, 'rolling'),
    'effort-200': on(HELD_COME_THROUGH_ISSUE, 'rolling'),
  },
  // #3633: with the line at its real length, a follower 12 m back has each bot that latches on
  // ahead of them take 2.4 m out of their gap, and reads as slipping when they open it again.
  // 9.6, 10.2 and 7.9 against 5 (#4113).
  'follows-at-plan': { 'follows-12m': on(REAL_LENGTH_ISSUE, 'flat', 'hilly', 'rolling') },
  // #3633: the screen rider's rolling ride stops behind a line that split while it waited for
  // them, and never reaches the front (#4114).
  'gets-the-front': { screen: on(SPLIT_WAIT_ISSUE, 'rolling') },
};

/**
 * The longest a rider who never presses may be on the front, seconds: **45**,
 * the rider's pull (`ROTATION_RIDER_PULL_MS`, 30 s), its grace
 * (`ROTATION_RIDER_GRACE_MS`, 10 s) and the fade's dwell
 * (`ROTATION_FADE_DWELL_MS`, 5 s) as they stand. A rider closing on the
 * group's speed is held to it too: closing starts no new dwell once the grace
 * is over (#4053). Written as a number and not summed from them, so that a
 * change to the rotation that keeps a rider on the front longer goes red here
 * rather than moving the mark with it; `score.test.ts` says when the three no
 * longer add up to it.
 */
export const STUCK_ON_FRONT_SECONDS = 45;

/**
 * The least a rider who presses on time has of their longest turn on the
 * front, seconds: **30**, the rider's pull (`ROTATION_RIDER_PULL_MS`). A
 * number, for the reason {@link STUCK_ON_FRONT_SECONDS} is one (#3410).
 */
export const FULL_PULL_SECONDS = 30;

/**
 * The longest a rider who presses on time is on the front, seconds: **31**,
 * the rider's pull (`ROTATION_RIDER_PULL_MS`, 30 s) and the one decision
 * window the press waits for. A number, for the reason
 * {@link STUCK_ON_FRONT_SECONDS} is one.
 */
export const ON_TIME_PULL_SECONDS = 31;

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

/**
 * The same for a rider who takes the sweep's wheel and follows 6 m back from
 * every other, percent: **10** (#3466). With the sweep's surplus read back
 * to it (`riders.ts` §`onWheel`), the pair slowed each other: 15.6 % under on
 * the flat course and 81.1 % under on the hilly one. Without it the harness
 * measured 5.8 % and 8.6 % under.
 */
export const SWEEP_WHEEL_AVERAGE_PERCENT = 10;

/**
 * The longest a change may take after the rider presses pull off, seconds:
 * **30**, until the line is steady again with the rider off the front,
 * whatever the rider then pedals (#3500). A rider who eases is back in about
 * 12 s; the bound leaves room for one who does not ease at all, and is far
 * under the 8 minutes the owner's line stalled for.
 */
export const CHANGE_MOST_SECONDS = 30;

/**
 * The longest a rider who never presses and never fades may be on the front,
 * seconds: **56**, the pull (30 s), its grace (10 s), the 15 s after the
 * second ask before the next rider comes through
 * (`ROTATION_RIDER_THROUGH_MS`, #3499) and the window that decides it. A
 * number, for the reason {@link STUCK_ON_FRONT_SECONDS} is one.
 */
export const OVERSTAY_MOST_SECONDS = 56;

/**
 * The most the line may ride over the group's speed behind a rider surging on
 * the front, km/h: **2.5**, the 2 km/h the bot on their wheel still follows
 * (`ROTATION_FRONT_FOLLOW_MPS`) and a little for the dwell before it stops
 * (#3499). The `surger` rides 4 km/h over.
 */
export const FRONT_DRAG_MOST_KMH = 2.5;

/**
 * The longest a rider who presses only once told to is on the front,
 * seconds: **32**, the rider's pull (`ROTATION_RIDER_PULL_MS`, 30 s), the
 * window the ask is made in and the window their press waits for (#3443). A
 * number, for the reason {@link STUCK_ON_FRONT_SECONDS} is one. Before #3443
 * the ask was never made on a climb, and on `told.climb.test.ts`'s long climb
 * this rider pulled for 882 s.
 */
export const TOLD_PULL_SECONDS = 32;

/**
 * #3443's mark, without its courses: `told.climb.test.ts` holds the same
 * mark on its long climb, which is not one of the fixture courses.
 */
export const PULLS_WHEN_TOLD: Omit<PassMark, 'courses'> = {
  mark: 'pulls-when-told',
  rider: 'presses-when-told',
  reason:
    "#3443: a rider who presses only when told is told to pull off when their pull's time is up, on a climb as on the level, and is off the front within the windows the ask and the press take",
  scored: (score) => score.riderLongestPullSeconds,
  most: TOLD_PULL_SECONDS,
};

/** The riders who never break away, on every course (#3502). */
const NEVER_AWAY: readonly ScriptedRider[] = ['steady', 'never-presses', 'screen', 'presses-holds'];

/** The steady efforts that never break away on the level (#3502). */
const LEVEL_EFFORTS: readonly ScriptedRider[] = ['effort-150', 'effort-180', 'effort-200'];

/** `mark` asked of `NEVER_AWAY` on every course and of `LEVEL_EFFORTS` on the flat one. */
function neverAway(mark: Omit<PassMark, 'rider' | 'courses'>): readonly PassMark[] {
  return [
    ...NEVER_AWAY.map((rider): PassMark => ({ ...mark, rider, courses: ALL_COURSES })),
    ...LEVEL_EFFORTS.map((rider): PassMark => ({ ...mark, rider, courses: ['flat'] })),
  ];
}

/** The marks. See the file comment's table. */
export const PASS_MARKS: readonly PassMark[] = [
  ...(['weak', 'absent', 'climb-stop', 'crest-stop'] as const).map((rider): PassMark => ({
    mark: 'finishes-with-group',
    rider,
    courses: ALL_COURSES,
    reason:
      "owner ruling 3, no-drop with no lower limit: a rider at 60 % of the group's power, or one who stops for minutes, finishes with the group",
    scored: (score) => score.finishBehindM,
    most: DRAFT_REACH_METRES,
  })),
  ...(['weak', 'absent', 'climb-stop', 'crest-stop'] as const).map((rider): PassMark => ({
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
    courses: ALL_COURSES,
    reason: '#3302: a rider who lifts on the front is told to hold the speed',
    scored: (score) => score.corrections.surging,
    least: 1,
  },
  {
    mark: 'pulls-on-time',
    rider: 'steady',
    courses: ALL_COURSES,
    reason:
      "ADR 0101 D-3.7, the rider's press: a rider who presses pull off when the pull's time is up is off the front within a window of it, and a rider who holds the group's speed is not brought round before it, over a crest included (#3410)",
    scored: (score) => score.riderLongestPullSeconds,
    least: FULL_PULL_SECONDS,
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
    mark: 'presses-pull-off',
    rider: 'steady',
    courses: ALL_COURSES,
    reason:
      "ADR 0101 D-3.7: a rider who rides the group's speed on the front stays there for the pull's cue and presses pull off, over a crest as on the flat (#3410)",
    scored: (score) => score.presses,
    least: 1,
  },
  {
    mark: 'sweep-wheel-at-pace',
    rider: 'sweep-wheel-6m',
    courses: ['flat', 'hilly'],
    reason:
      "#3466: a rider who takes the sweep's wheel when it comes back does not slow the group with it: the two do not read each other's effort",
    scored: (score) =>
      score.averageOffPercent === null ? null : Math.abs(score.averageOffPercent),
    most: SWEEP_WHEEL_AVERAGE_PERCENT,
  },
  {
    mark: 'no-correction',
    rider: 'steady',
    courses: ALL_COURSES,
    reason: '#3302 bandwidth: a rider who holds the wheel and pulls on time is never corrected',
    scored: (score) => score.correctionsAll,
    most: 0,
  },
  ...(
    [
      'steady',
      'screen',
      'effort-150',
      'effort-180',
      'effort-200',
      'effort-250',
      'presses-holds',
      'breaks-away',
    ] as const
  ).map((rider): PassMark => ({
    mark: 'no-flicker',
    rider,
    courses: ALL_COURSES,
    reason:
      '#3498: a role is never flipped and flipped back within seconds (last wheel, ahead, last wheel), whatever the rider pedals; a real break is re-seated once',
    scored: (score) => score.roleFlipsPerMinute,
    most: 0,
  })),
  ...neverAway({
    mark: 'never-ahead',
    reason:
      "#3498: a rider who never breaks away is never counted off the front: rolling forward inside the line's shelter is not a break",
    scored: (score) => score.offFrontSeconds,
    most: 0,
  }),
  ...neverAway({
    mark: 'turns-in-order',
    reason:
      "#3498, ADR 0101: every bot new to the front was on the old front's wheel, so nobody is passed over; a rider who rides up the line has the front when they ride past it (the owner's ruling of 2026-11-29)",
    scored: (score) => score.turnsOutOfOrder,
    most: 0,
  }),
  ...neverAway({
    mark: 'no-pass-through',
    reason:
      '#3498, ADR 0101 Q11: no bot rides through a rider who holds their place, on their pull or in the line, nor latches onto and passes one the rules have ahead',
    scored: (score) => score.passesThrough,
    most: 0,
  }),
  {
    mark: 'gets-the-front',
    rider: 'screen',
    courses: ALL_COURSES,
    reason: '#3498: a rider who steers by what is drawn and shown comes to the front in turn',
    scored: (score) => score.riderPulls,
    least: 1,
  },
  ...(['effort-180', 'effort-200'] as const).map((rider): PassMark => ({
    mark: 'gets-the-front',
    rider,
    courses: ['flat'],
    reason:
      "#3498, the owner's ride: a rider at a steady 180 W or 200 W comes to the front in turn",
    scored: (score) => score.riderPulls,
    least: 1,
  })),
  ...[
    ...(['steady', 'never-presses', 'screen'] as const).map((rider) => ({
      rider,
      courses: ALL_COURSES,
    })),
    { rider: 'effort-180' as const, courses: ['flat'] as const },
  ].map(({ rider, courses }): PassMark => ({
    mark: 'place-agrees',
    rider,
    courses,
    reason:
      '#3501: In line counts the riders drawn ahead of the rider, so the HUD and the screen agree at every moment, changes included',
    scored: (score) => score.placeAgreement,
    least: 1,
  })),
  ...(['steady', 'presses-holds'] as const).map((rider): PassMark => ({
    mark: 'change-bounded',
    rider,
    courses: ALL_COURSES,
    reason:
      '#3500: after pull off is pressed the new front comes past within a bounded time, whether or not the rider eases',
    scored: (score) => score.longestChangeSeconds,
    most: CHANGE_MOST_SECONDS,
  })),
  ...(['effort-150', 'effort-180', 'effort-200'] as const).map((rider): PassMark => ({
    mark: 'brought-round',
    rider,
    courses: ALL_COURSES,
    reason:
      '#3499: a rider who stays on the front and never presses is asked twice, and about 15 s later the next rider comes through',
    scored: (score) => score.riderLongestPullSeconds,
    most: OVERSTAY_MOST_SECONDS,
  })),
  {
    mark: 'holds-the-plan',
    rider: 'surger',
    // Not the rolling course: there the line rides over the plan's speed down
    // every roller whoever is on the front (2.4 km/h behind `steady`).
    courses: ['flat', 'hilly'],
    reason:
      "#3499: a rider who surges on the front does not drag the line with them: it holds the plan's speed and the rider gaps off the front",
    scored: (score) => score.frontDragKmh,
    most: FRONT_DRAG_MOST_KMH,
  },
  // #3442, the owner's ruling of 2026-12-09: these riders pull off and stay up the road of the
  // line beside it, the surger at its surge and the efforts at their power.
  ...(
    [
      ['surger', ['flat', 'hilly']],
      ['effort-180', ['hilly']],
      ['effort-200', ['hilly']],
    ] as const
  ).map(([rider, courses]): PassMark => ({
    mark: 'aside-not-ahead',
    rider,
    courses,
    reason:
      '#3442, ADR 0101 (2026-12-01): a rider aside after their pull and up the road of the line is told past-front, and is not counted off the front: off the front is a real break',
    scored: (score) => score.offFrontSeconds,
    most: 0,
  })),
  {
    mark: 'aside-told',
    rider: 'surger',
    courses: ['flat', 'hilly'],
    reason:
      '#3442: a rider aside after their pull and up the road of every bot of the line, past the change’s grace, is told past-front',
    scored: (score) => score.corrections['past-front'],
    least: 1,
  },
  ...PLACED_RIDERS.flatMap((rider): PassMark[] => [
    {
      mark: 'pulls-from-the-front',
      rider,
      courses: ALL_COURSES,
      reason:
        "#3622, the owner's ride of 2026-12-02: the rider is not shown their pull with riders of the line still drawn ahead of them, past the grace a change of place has",
      scored: (score) => score.pullBehindMostSeconds,
      most: PLACE_GRACE_SECONDS,
    },
    {
      mark: 'sheltered-on-a-wheel',
      rider,
      courses: ALL_COURSES,
      reason:
        '#3622: the draft follows the road as it is drawn, so a rider drawn on a wheel has its shelter',
      scored: (score) => score.exposedOnWheelMostSeconds,
      most: PLACE_GRACE_SECONDS,
    },
  ]),
  { ...PULLS_WHEN_TOLD, courses: ALL_COURSES },
  {
    mark: 'no-correction',
    rider: 'sits-in',
    courses: ALL_COURSES,
    reason:
      '#3446: a rider who sits in and holds the wheel is passed over by the line, and is never told past-front for it',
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
  /** The issue the mark waits for while it is not yet a gate, or `null` for a gate. */
  readonly awaits: number | null;
}

/** Whether `result` fails the gate: below its mark, and not awaiting a fix. */
export function belowGate(result: MarkResult): boolean {
  return !result.passed && result.awaits === null;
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
      awaits: WRITTEN_RED[each.mark]?.[rider]?.[course] ?? null,
    };
  });
}
