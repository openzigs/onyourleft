// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #3309: the scores and the marks, on records written here. The rides
 * themselves are held by `marks.*.test.ts`; this file says each score
 * measures what its name says, so a mark reads the right number.
 */

import {
  CUE_CEILING_PER_MINUTE,
  ROTATION_FADE_DWELL_MS,
  ROTATION_RIDER_GRACE_MS,
  ROTATION_RIDER_PULL_MS,
  ROTATION_RIDER_THROUGH_MS,
  ROTATION_WINDOW_MS,
} from '@onyourleft/domain';
import { DRAFT_REACH_METRES } from '@onyourleft/physics';
import { describe, expect, it } from 'vitest';

import { GROUP_RIDE_RIDER_ID } from '../../src/game/group-ride/ride-group';

import {
  BEHIND_FLICKER_ISSUE,
  belowGate,
  CHANGE_MOST_SECONDS,
  FRONT_DRAG_MOST_KMH,
  FULL_PULL_SECONDS,
  holds,
  markRide,
  WRITTEN_RED,
  type MarkResult,
  ON_TIME_PULL_SECONDS,
  OVERSTAY_MOST_SECONDS,
  PLACE_GRACE_SECONDS,
  RECOVERY_SECONDS,
  STUCK_ON_FRONT_SECONDS,
} from './marks';
import type { RideRecord, RoleChange, WindowSample } from './ride';
import {
  COHESION_BAND_METRES,
  CRAWL_MPS,
  FLICKER_SECONDS,
  flipsOf,
  frontDragOf,
  REJOIN_WATCH_SECONDS,
  rejoinsOf,
  scoreRide,
  type RideScore,
} from './score';

const NO_MARKS = {
  'past-front': 0,
  surging: 0,
  'eased-too-much': 0,
  'close-gap': 0,
  'move-up': 0,
  'drop-back': 0,
  'shorter-pull': 0,
} as const;

/** A line of two bots and the rider, as it set off. */
const LINE = ['bot-1', 'bot-2', GROUP_RIDE_RIDER_ID] as const;

/** The marks `rider` is held to on `course`, by name, of those named in `names`. */
const only = (results: readonly MarkResult[], names: readonly string[]) =>
  results.filter((each) => names.includes(each.mark));

/** A window at `seconds`, with the line together at the plan's 30 km/h unless named. */
function window(seconds: number, over: Partial<WindowSample> = {}): WindowSample {
  return {
    seconds,
    phase: 'steady',
    role: 'in-line',
    front: 'bot-1',
    second: 'bot-2',
    widestGapM: 0.6,
    behindM: 0.6,
    groupSpeedMps: 30 / 3.6,
    shownPlace: 4,
    drawnPlace: 4,
    lineSpeedMps: 30 / 3.6,
    pullBehind: false,
    exposedOnWheel: false,
    ...over,
  };
}

/** A record of `windows`, ten minutes to the finish of 5 km unless named. */
function record(windows: readonly WindowSample[], over: Partial<RideRecord> = {}): RideRecord {
  return {
    rider: 'steady',
    course: 'flat',
    seed: 1,
    targetKmh: 30,
    bots: 7,
    courseMetres: 5_000,
    lineOrder: LINE,
    windows,
    roles: [{ seconds: 0, role: 'last-wheel' }],
    cues: [],
    marks: NO_MARKS,
    presses: 0,
    changeSeconds: [],
    passesThrough: 0,
    groupFinishSeconds: 600,
    riderFinishSeconds: 600,
    finishBehindM: 0.6,
    ...over,
  };
}

const seconds = (count: number, at: (index: number) => Partial<WindowSample> = () => ({})) =>
  Array.from({ length: count }, (_, index) => window(index + 1, at(index)));

describe('scoreRide', () => {
  it('cohesion is the share of windows with every gap inside the band', () => {
    const windows = seconds(10, (at) => ({
      widestGapM: at < 3 ? COHESION_BAND_METRES + 0.1 : COHESION_BAND_METRES,
    }));
    expect(scoreRide(record(windows)).cohesion).toBe(0.7);
  });

  it("counts a rotation each time the front changes, and the rider's turns and their longest", () => {
    const fronts = [
      'bot-1',
      'bot-1',
      GROUP_RIDE_RIDER_ID,
      GROUP_RIDE_RIDER_ID,
      'bot-2',
      GROUP_RIDE_RIDER_ID,
    ];
    const windows = fronts.map((front, at) =>
      window(at + 1, { front, role: front === GROUP_RIDE_RIDER_ID ? 'on-front' : 'in-line' }),
    );
    const score = scoreRide(record(windows));
    expect(score.rotations).toBe(3);
    expect(score.riderPulls).toBe(2);
    expect(score.riderLongestPullSeconds).toBe(2);
  });

  it('counts a turn the rider starts the ride on', () => {
    const windows = [window(1, { front: GROUP_RIDE_RIDER_ID, role: 'on-front' }), window(2)];
    expect(scoreRide(record(windows)).riderPulls).toBe(1);
  });

  it('cues a minute counts every cue, and a correction counts said or marked', () => {
    const score = scoreRide(
      record(seconds(600), {
        cues: [
          { kind: 'next-up', seconds: 10 },
          { kind: 'surging', seconds: 20 },
          { kind: 'past-front', seconds: 30 },
        ],
        marks: { ...NO_MARKS, surging: 2 },
      }),
    );
    expect(score.cuesPerMinute).toBe(0.3);
    expect(score.corrections.surging).toBe(3);
    expect(score.corrections['past-front']).toBe(1);
    expect(score.correctionsAll).toBe(4);
    expect(score.pastFrontPerMinute).toBe(0.1);
  });

  it('beyond the reach counts the seconds past it and the longest of them', () => {
    const behind = [0, 31, 31, 0, 31, 31, 31, DRAFT_REACH_METRES];
    const windows = behind.map((behindM, at) => window(at + 1, { behindM }));
    const score = scoreRide(record(windows));
    expect(score.beyondReachSeconds).toBe(5);
    expect(score.longestBeyondReachSeconds).toBe(3);
  });

  it("the average is the first of the group's to the finish, against the one asked", () => {
    // 5 km in 612 s is 29.41 km/h: 1.96 % under 30.
    const score = scoreRide(
      record(seconds(612), { groupFinishSeconds: 612, riderFinishSeconds: 615 }),
    );
    expect(score.groupAverageKmh).toBe(29.412);
    expect(score.averageOffPercent).toBe(-1.961);
    expect(score.riderAverageKmh).toBe(29.268);
  });

  it('a ride cut before the finish has no average and no finish', () => {
    const score = scoreRide(
      record(seconds(100), {
        groupFinishSeconds: null,
        riderFinishSeconds: null,
        finishBehindM: null,
      }),
    );
    expect(score.finished).toBe(false);
    expect(score.averageOffPercent).toBeNull();
    expect(score.finishBehindM).toBeNull();
    expect(score.minutes).toBe(1.667);
  });

  it('a rejoin is a window off the wheel and the next on it; the slip after it is watched for the long mean', () => {
    const windows = seconds(400, (at) =>
      at < 10
        ? { role: 'off-the-back', behindM: 40 }
        : at === 50
          ? { behindM: 9 }
          : at === 10 + REJOIN_WATCH_SECONDS + 5
            ? { behindM: 20 }
            : {},
    );
    expect(rejoinsOf(windows)).toEqual([11]);
    const score = scoreRide(record(windows));
    expect(score.rejoins).toBe(1);
    // The 9 m at 51 s is inside the watch; the 20 m after it is not, nor the 40 m before.
    expect(score.afterRejoinMostBehindM).toBe(9);
    expect(score.afterRejoinGappedSeconds).toBe(1);
  });

  it('a crawl is the group under its speed, and its cohesion is read over the crawl only', () => {
    const windows = seconds(10, (at) =>
      at < 4
        ? { groupSpeedMps: CRAWL_MPS - 0.1, widestGapM: at === 0 ? 9 : 1 }
        : { groupSpeedMps: CRAWL_MPS, widestGapM: 9 },
    );
    const score = scoreRide(record(windows));
    expect(score.crawlSeconds).toBe(4);
    expect(score.crawlCohesion).toBe(0.75);
    expect(scoreRide(record(seconds(5))).crawlCohesion).toBeNull();
  });

  it("the group's speed swing is read while it rotates, not while it waits", () => {
    const windows = [
      window(1, { phase: 'waiting', groupSpeedMps: 0 }),
      window(2, { groupSpeedMps: 5 }),
      window(3, { phase: 'changing', groupSpeedMps: 10 }),
    ];
    const score = scoreRide(record(windows));
    expect(score.groupSpeedLeastKmh).toBe(18);
    expect(score.groupSpeedMostKmh).toBe(36);
  });
});

describe('the marks', () => {
  it('a mark holds at its bound and not past it, and never with no score', () => {
    expect(holds({ most: 1 }, 1)).toBe(true);
    expect(holds({ most: 1 }, 1.001)).toBe(false);
    expect(holds({ least: 1 }, 0)).toBe(false);
    expect(holds({ least: 1 }, null)).toBe(false);
    expect(holds({ most: 0 }, Number.NaN)).toBe(false);
  });

  it('a weak rider left behind at the finish is below the no-drop mark', () => {
    const left = scoreRide(record(seconds(600), { finishBehindM: DRAFT_REACH_METRES + 1 }));
    const back = scoreRide(record(seconds(600), { finishBehindM: DRAFT_REACH_METRES }));
    const passed = (score: typeof left) =>
      markRide('weak', 'hilly', score).map((each) => [each.mark, each.passed]);
    expect(passed(left)).toEqual([
      ['finishes-with-group', false],
      ['stays-in-reach', true],
    ]);
    expect(passed(back)).toEqual([
      ['finishes-with-group', true],
      ['stays-in-reach', true],
    ]);
  });

  it('a rider the group does not wait for is below the reach mark, past the recovery time and not at it', () => {
    const behind = (beyond: number) =>
      scoreRide(
        record(seconds(600, (at) => ({ behindM: at < beyond ? DRAFT_REACH_METRES + 1 : 0 }))),
      );
    const reach = (score: ReturnType<typeof behind>) =>
      markRide('absent', 'flat', score).find((each) => each.mark === 'stays-in-reach')?.passed;
    expect(reach(behind(RECOVERY_SECONDS))).toBe(true);
    expect(reach(behind(RECOVERY_SECONDS + 1))).toBe(false);
  });

  it('the steady rider is held to the average on the hilly course only, and to pulling on time, pressing, no correction and the ceiling everywhere', () => {
    expect(
      markRide('steady', 'flat', scoreRide(record(seconds(600)))).map((each) => each.mark),
    ).toEqual([
      'pulls-on-time',
      'presses-pull-off',
      'no-correction',
      'no-flicker',
      'never-ahead',
      'turns-in-order',
      'no-pass-through',
      'place-agrees',
      'change-bounded',
      'pulls-from-the-front',
      'sheltered-on-a-wheel',
      'cue-ceiling',
    ]);
    const nagged = scoreRide(
      record(
        seconds(60, (at) => ({
          front: GROUP_RIDE_RIDER_ID,
          role: at < ON_TIME_PULL_SECONDS + 1 ? 'on-front' : 'in-line',
        })),
        {
          cues: Array.from({ length: Math.floor(CUE_CEILING_PER_MINUTE) + 1 }, (_, at) => ({
            kind: 'next-up' as const,
            seconds: at,
          })),
          marks: { ...NO_MARKS, 'close-gap': 1 },
          groupFinishSeconds: 600 * 1.02,
          riderFinishSeconds: 60,
        },
      ),
    );
    expect(
      only(markRide('steady', 'hilly', nagged), [
        'makes-the-average',
        'pulls-on-time',
        'presses-pull-off',
        'no-correction',
        'cue-ceiling',
      ]).map((each) => [each.mark, each.passed]),
    ).toEqual([
      ['makes-the-average', false],
      ['pulls-on-time', false],
      ['presses-pull-off', false],
      ['no-correction', false],
      ['cue-ceiling', false],
    ]);
    for (const course of ['hilly', 'rolling'] as const) {
      expect(
        only(markRide('steady', course, scoreRide(record(seconds(600)))), [
          'pulls-on-time',
          'presses-pull-off',
        ]).map((each) => each.mark),
      ).toEqual(['pulls-on-time', 'presses-pull-off']);
    }
  });

  it('a steady rider whose turn on the front is cut short of the pull, or who never presses, is below the mark (#3410)', () => {
    const turn = (long: number, presses: number) =>
      only(
        markRide(
          'steady',
          'hilly',
          scoreRide(
            record(
              seconds(60, (at) => ({
                front: GROUP_RIDE_RIDER_ID,
                role: at < long ? 'on-front' : 'in-line',
              })),
              { presses },
            ),
          ),
        ),
        ['pulls-on-time', 'presses-pull-off'],
      ).map((each) => [each.mark, each.passed]);
    expect(turn(FULL_PULL_SECONDS, 1)).toEqual([
      ['pulls-on-time', true],
      ['presses-pull-off', true],
    ]);
    // What the hilly course scored before #3410: an 18 s turn ended by the fade rule, no press.
    expect(turn(18, 0)).toEqual([
      ['pulls-on-time', false],
      ['presses-pull-off', false],
    ]);
    expect(turn(FULL_PULL_SECONDS - 1, 1)).toEqual([
      ['pulls-on-time', false],
      ['presses-pull-off', true],
    ]);
  });

  it("the bounds on a turn on the front are the rotation's pull, grace and fade dwell as they stand", () => {
    // A change to any of these is a change to the marks: move them in the same change, on purpose.
    // A rider under the group's speed who never presses is off by the end of the dwell running
    // when the grace is over: closing starts no new dwell after it (#4053, `rotation.ts`). So
    // the bound is the pull, the grace and one dwell, and not the next rider coming through,
    // which is later.
    expect(STUCK_ON_FRONT_SECONDS * 1_000).toBe(
      ROTATION_RIDER_PULL_MS + ROTATION_RIDER_GRACE_MS + ROTATION_FADE_DWELL_MS,
    );
    expect(ROTATION_FADE_DWELL_MS).toBeLessThan(ROTATION_RIDER_THROUGH_MS);
    expect(ON_TIME_PULL_SECONDS * 1_000).toBe(ROTATION_RIDER_PULL_MS + ROTATION_WINDOW_MS);
    expect(FULL_PULL_SECONDS * 1_000).toBe(ROTATION_RIDER_PULL_MS);
  });

  it('a rider who never presses is held to a turn on the front and to being passed within the bound', () => {
    const stuck = seconds(60, (at) => ({
      front: GROUP_RIDE_RIDER_ID,
      role: at < STUCK_ON_FRONT_SECONDS + 1 ? 'on-front' : 'in-line',
    }));
    const pulls = ['takes-a-pull', 'not-stuck-on-front'];
    expect(
      only(markRide('never-presses', 'flat', scoreRide(record(stuck))), pulls).map(
        (each) => each.passed,
      ),
    ).toEqual([true, false]);
    expect(
      only(markRide('never-presses', 'flat', scoreRide(record(seconds(60)))), pulls).map(
        (each) => each.passed,
      ),
    ).toEqual([false, true]);
  });

  it('the surger is held to a surging correction on every course since #3410, and to the line holding the plan on the flat and hilly courses', () => {
    const none = scoreRide(record(seconds(60)));
    expect(markRide('surger', 'flat', none).map((each) => [each.mark, each.passed])).toEqual([
      ['surging-said', false],
      ['holds-the-plan', true],
      ['aside-not-ahead', true],
      ['aside-told', false],
    ]);
    expect(markRide('surger', 'rolling', none).map((each) => [each.mark, each.passed])).toEqual([
      ['surging-said', false],
    ]);
  });

  it('#3442: a rider aside and up the road is told past-front, and never counted off the front', () => {
    const passed = (rider: 'surger' | 'effort-180', course: 'flat' | 'hilly', score: RideScore) =>
      Object.fromEntries(
        markRide(rider, course, score)
          .filter((each) => each.mark.startsWith('aside-'))
          .map((each) => [each.mark, each.passed]),
      );
    const told = scoreRide(record(seconds(60), { marks: { ...NO_MARKS, 'past-front': 1 } }));
    expect(passed('surger', 'hilly', told)).toEqual({
      'aside-not-ahead': true,
      'aside-told': true,
    });
    const ahead = scoreRide(
      record(seconds(60, (at) => ({ role: at < 5 ? 'off-the-front' : 'last-wheel' }))),
    );
    expect(passed('effort-180', 'hilly', ahead)).toEqual({ 'aside-not-ahead': false });
    expect(passed('effort-180', 'flat', ahead)).toEqual({});
  });

  it('#3499: the line dragged by a rider on the front is the most of one turn, on the mean; and an overstay is held to its bound', () => {
    const at = (kmh: number, role: WindowSample['role'] = 'on-front') => ({
      role,
      lineSpeedMps: (30 + kmh) / 3.6,
    });
    // A turn of four windows at +4, +4, 0, 0 km/h: 2 on the mean; another of one at +3; +9 off the front is not counted.
    const windows = [
      window(1, at(4)),
      window(2, at(4)),
      window(3, at(0)),
      window(4, at(0)),
      window(5, at(9, 'in-line')),
      window(6, at(3)),
    ];
    expect(frontDragOf(windows)).toBeCloseTo(3, 9);
    expect(frontDragOf(windows.slice(0, 5))).toBeCloseTo(2, 9);
    expect(frontDragOf([window(1, at(9, 'in-line'))])).toBe(0);
    const dragged = scoreRide(record(windows));
    expect(dragged.frontDragKmh).toBe(3);
    const drag = (score: typeof dragged) =>
      markRide('surger', 'flat', score).find((each) => each.mark === 'holds-the-plan')?.passed;
    expect(FRONT_DRAG_MOST_KMH).toBe(2.5);
    expect(drag(dragged)).toBe(false);
    expect(drag(scoreRide(record(windows.slice(0, 5))))).toBe(true);
    // Brought round: on the front past the pull, its grace and the 15 s, and not at them.
    expect(OVERSTAY_MOST_SECONDS * 1_000).toBe(
      ROTATION_RIDER_PULL_MS +
        ROTATION_RIDER_GRACE_MS +
        ROTATION_RIDER_THROUGH_MS +
        ROTATION_WINDOW_MS,
    );
    const front = (count: number) =>
      scoreRide(
        record(
          seconds(count + 5, (index) => ({
            front: GROUP_RIDE_RIDER_ID,
            role: index < count ? 'on-front' : 'in-line',
          })),
        ),
      );
    const round = (score: typeof dragged) =>
      markRide('effort-150', 'flat', score).find((each) => each.mark === 'brought-round')?.passed;
    expect(round(front(OVERSTAY_MOST_SECONDS))).toBe(true);
    expect(round(front(OVERSTAY_MOST_SECONDS + 1))).toBe(false);
  });
});

describe("#3502's scores", () => {
  const roles = (...changes: readonly (readonly [number, RoleChange['role']])[]) =>
    changes.map(([at, role]) => ({ seconds: at, role }));

  it('a flip is a role held under the flicker time between two spells of one other role', () => {
    const under = FLICKER_SECONDS - 0.05;
    expect(
      flipsOf(roles([0, 'last-wheel'], [10, 'off-the-front'], [10 + under, 'last-wheel'])),
    ).toBe(1);
    // Held the whole flicker time, it is a change of role and not a flip.
    expect(
      flipsOf(
        roles([0, 'last-wheel'], [10, 'off-the-front'], [10 + FLICKER_SECONDS, 'last-wheel']),
      ),
    ).toBe(0);
    // On to a third role, however quickly, it is not a flip either.
    expect(flipsOf(roles([0, 'second-wheel'], [10, 'on-front'], [11, 'drifting-back']))).toBe(0);
    // The owner's last wheel, ahead, last wheel, ahead, last wheel: three flips in 4 s.
    const owner = roles(
      [0, 'last-wheel'],
      [69, 'off-the-front'],
      [70, 'last-wheel'],
      [72, 'off-the-front'],
      [73, 'last-wheel'],
    );
    expect(flipsOf(owner)).toBe(3);
    expect(
      scoreRide(record(seconds(60), { roles: owner, riderFinishSeconds: 60 })).roleFlipsPerMinute,
    ).toBe(3);
  });

  it('counts the seconds and the spells off the front', () => {
    const score = scoreRide(
      record(
        seconds(10, (at) => ({ role: at < 3 ? 'off-the-front' : 'last-wheel' })),
        {
          roles: roles(
            [0, 'last-wheel'],
            [1, 'off-the-front'],
            [4, 'last-wheel'],
            [8, 'off-the-front'],
          ),
        },
      ),
    );
    expect(score.offFrontSeconds).toBe(3);
    expect(score.offFrontSpells).toBe(2);
  });

  it("a turn out of order is a bot new to the front that was not on the old front's wheel at the window before", () => {
    /** Windows with these fronts, each with the next one named on its wheel unless `wheels` names another. */
    const fronts = (ids: readonly string[], wheels: readonly (string | null)[] = []) =>
      scoreRide(
        record(
          ids.map((front, at) =>
            window(at + 1, { front, second: wheels[at] ?? ids[at + 1] ?? null }),
          ),
        ),
      ).turnsOutOfOrder;
    expect(fronts(['bot-1', 'bot-2', GROUP_RIDE_RIDER_ID, 'bot-1'])).toBe(0);
    // The rider passed over, the owner's ride: on bot-2's wheel, and bot-1 had the front.
    expect(fronts(['bot-1', 'bot-2', 'bot-1'], ['bot-2', GROUP_RIDE_RIDER_ID])).toBe(1);
    expect(fronts(['bot-1', 'bot-3'], ['bot-2'])).toBe(1);
    // #3498: a rider who rides up the line has the front when they ride past it, from any
    // seat, out of the order the line set off in, and nobody is passed over.
    expect(fronts(['bot-3', GROUP_RIDE_RIDER_ID, 'bot-3'], ['bot-5'])).toBe(0);
  });

  it('#3622: the longest the pull is shown with a rider of the line drawn ahead, and the longest on a wheel with no shelter', () => {
    // Two spells of each, two and four windows long: the longer one is the score.
    const spells = (at: number): boolean => (at >= 2 && at < 4) || (at >= 10 && at < 14);
    const score = scoreRide(
      record(seconds(20, (at) => ({ pullBehind: spells(at), exposedOnWheel: spells(at + 1) }))),
    );
    expect(score.pullBehindMostSeconds).toBe(4);
    expect(score.exposedOnWheelMostSeconds).toBe(4);
    const clean = scoreRide(record(seconds(20)));
    expect(clean.pullBehindMostSeconds).toBe(0);
    expect(clean.exposedOnWheelMostSeconds).toBe(0);
  });

  it('#3622: both are held to the grace a change of place has, 3 s, for the riders who roll up the line', () => {
    expect(PLACE_GRACE_SECONDS).toBe(3);
    const held = (rider: 'effort-180' | 'screen', over: Partial<WindowSample>) =>
      only(markRide(rider, 'flat', scoreRide(record(seconds(20, (at) => (at < 4 ? over : {}))))), [
        'pulls-from-the-front',
        'sheltered-on-a-wheel',
      ]).map((each) => [each.mark, each.passed]);
    expect(held('effort-180', {})).toEqual([
      ['pulls-from-the-front', true],
      ['sheltered-on-a-wheel', true],
    ]);
    // Four windows of either is past the grace.
    expect(held('effort-180', { pullBehind: true })).toEqual([
      ['pulls-from-the-front', false],
      ['sheltered-on-a-wheel', true],
    ]);
    expect(held('screen', { exposedOnWheel: true })).toEqual([
      ['pulls-from-the-front', true],
      ['sheltered-on-a-wheel', false],
    ]);
  });

  it('the place agrees in the windows where In line reads the place drawn', () => {
    const score = scoreRide(
      record(seconds(10, (at) => (at < 2 ? { shownPlace: 7, drawnPlace: 8 } : {}))),
    );
    expect(score.placeAgreement).toBe(0.8);
  });

  it('the longest change after a press, and the passes through, are read from the record', () => {
    const score = scoreRide(
      record(seconds(10), { changeSeconds: [12, 31.5, 9], passesThrough: 2 }),
    );
    expect(score.longestChangeSeconds).toBe(31.5);
    expect(score.passesThrough).toBe(2);
    expect(scoreRide(record(seconds(10))).longestChangeSeconds).toBe(0);
  });

  it('a ride written red awaits its issue and is not below the gate; the same mark elsewhere is a gate', () => {
    const passed = scoreRide(record(seconds(60), { passesThrough: 1 }));
    const through = (course: 'flat' | 'rolling') =>
      markRide('screen', course, passed).find(
        (each) => each.mark === 'no-pass-through',
      ) as MarkResult;
    expect(WRITTEN_RED['no-pass-through']?.screen?.rolling).toBe(BEHIND_FLICKER_ISSUE);
    expect(through('rolling')).toMatchObject({ passed: false, awaits: BEHIND_FLICKER_ISSUE });
    expect(belowGate(through('rolling'))).toBe(false);
    expect(through('flat')).toMatchObject({ passed: false, awaits: null });
    expect(belowGate(through('flat'))).toBe(true);
    // #3500 took change-bounded off WRITTEN_RED: it is a gate for every rider and course now.
    expect(WRITTEN_RED['change-bounded']).toBeUndefined();
    const slow = scoreRide(record(seconds(60), { changeSeconds: [CHANGE_MOST_SECONDS + 1] }));
    const change = markRide('presses-holds', 'flat', slow).find(
      (each) => each.mark === 'change-bounded',
    ) as MarkResult;
    expect(belowGate(change)).toBe(true);
    const quick = scoreRide(record(seconds(60), { changeSeconds: [CHANGE_MOST_SECONDS] }));
    expect(
      markRide('steady', 'flat', quick).find((each) => each.mark === 'change-bounded')?.passed,
    ).toBe(true);
  });
});
