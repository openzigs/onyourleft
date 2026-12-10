// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The group ride's setup — #3303, ADR 0101 D-1, D-2 and D-3.4: what the
 * device keeps, what the chooser is told, and what it is not offered beside.
 */

import { describe, expect, it } from 'vitest';

import { CUE_LEVELS } from '@onyourleft/domain';

import { speedFrom } from '../../units/format';
import { northRoute, steadyClimb } from '../route-fixtures-testing';

import {
  DEFAULT_GROUP_RIDE,
  GROUP_PULL_SECONDS_CHOICES,
  GROUP_RIDE_DEFAULT_BOTS,
  GROUP_RIDE_DEFAULT_PULL_SECONDS,
  GROUP_RIDE_LEAST_BOTS,
  GROUP_RIDE_MOST_BOTS,
  GROUP_RIDE_STORAGE_KEY,
  GROUP_RIDE_SUGGEST_SHARE,
  GROUP_RIDE_UNAVAILABLE_TEXT,
  GROUP_WALKTHROUGH_BOTS,
  GROUP_WALKTHROUGH_FALLBACK_SPEED,
  GROUP_WALKTHROUGH_REACH_MARGIN,
  GROUP_WALKTHROUGH_SPEED_SHARE,
  groupRideAsked,
  groupRidePlan,
  groupRideSetup,
  groupRideSuggested,
  groupRideUnavailable,
  groupWalkthroughChoice,
  groupSpeedText,
  groupSpeedTyped,
  readGroupRideKept,
  writeGroupRideKept,
  type GroupPlanRead,
  type GroupRideSetup,
} from './choice';
import { groupPlanner, solveGroupPlanAnswer } from './plan-solve';

const FLAT = northRoute(5_000, () => 0);

function memoryStorage(initial: Record<string, string> = {}): Pick<Storage, 'getItem' | 'setItem'> {
  const kept = new Map(Object.entries(initial));
  return {
    getItem: (key) => kept.get(key) ?? null,
    setItem: (key, value) => {
      kept.set(key, value);
    },
  };
}

describe('the setup kept on the device', () => {
  it('is the default where nothing was kept, or nothing can be read', () => {
    expect(readGroupRideKept(undefined)).toStrictEqual(DEFAULT_GROUP_RIDE);
    expect(readGroupRideKept(memoryStorage())).toStrictEqual(DEFAULT_GROUP_RIDE);
    for (const text of ['', 'not json', 'null', '7', '"on"']) {
      expect(
        readGroupRideKept(memoryStorage({ [GROUP_RIDE_STORAGE_KEY]: text })),
        text,
      ).toStrictEqual(DEFAULT_GROUP_RIDE);
    }
    expect(DEFAULT_GROUP_RIDE).toStrictEqual({
      on: false,
      targetSpeed: 30 / 3.6,
      bots: 5,
      kind: 'no-drop',
      walkthroughSeen: false,
      level: 'learn',
      fade: true,
      riderPullSeconds: 30,
    });
    const throwing = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };
    expect(readGroupRideKept(throwing)).toStrictEqual(DEFAULT_GROUP_RIDE);
    expect(writeGroupRideKept(throwing, DEFAULT_GROUP_RIDE)).toBe(false);
    expect(writeGroupRideKept(undefined, DEFAULT_GROUP_RIDE)).toBe(false);
  });

  it('reads back what was written, through the one key', () => {
    const storage = memoryStorage();
    const kept = {
      on: true,
      targetSpeed: 9.5,
      bots: 7,
      kind: 'drop',
      walkthroughSeen: true,
      level: 'quiet',
      fade: false,
      riderPullSeconds: 90,
    } as const;
    expect(writeGroupRideKept(storage, kept)).toBe(true);
    expect(readGroupRideKept(storage)).toStrictEqual(kept);
    expect(storage.getItem(GROUP_RIDE_STORAGE_KEY)).not.toBeNull();
    // And a no-drop ride, written over it.
    expect(writeGroupRideKept(storage, { ...kept, kind: 'no-drop' })).toBe(true);
    expect(readGroupRideKept(storage).kind).toBe('no-drop');
  });

  it('reads the kind of ride as no-drop where it does not read: none, an unknown one, or not a word (#3420)', () => {
    const read = (value: unknown) =>
      readGroupRideKept(memoryStorage({ [GROUP_RIDE_STORAGE_KEY]: JSON.stringify(value) }));
    const kept = { on: true, targetSpeed: 9, bots: 4 };
    // What #3422 and #3425 read beside it, absent here.
    const rest = {
      walkthroughSeen: false,
      level: 'learn',
      fade: true,
      riderPullSeconds: 30,
    } as const;
    // No kind: a value kept before #3420.
    expect(read(kept)).toStrictEqual({ ...kept, ...rest, kind: 'no-drop' });
    // An unknown kind.
    expect(read({ ...kept, kind: 'hard-drop' })).toStrictEqual({
      ...kept,
      ...rest,
      kind: 'no-drop',
    });
    expect(read({ ...kept, kind: 'Drop' }).kind).toBe('no-drop');
    // A kind that is not a string.
    for (const kind of [1, true, null, ['drop'], { kind: 'drop' }]) {
      expect(read({ ...kept, kind }), JSON.stringify(kind)).toStrictEqual({
        ...kept,
        ...rest,
        kind: 'no-drop',
      });
    }
    // And the one that reads.
    expect(read({ ...kept, kind: 'drop' })).toStrictEqual({ ...kept, ...rest, kind: 'drop' });
    // #3421: a soft drop is one of the list.
    expect(read({ ...kept, kind: 'soft-drop' })).toStrictEqual({
      ...kept,
      ...rest,
      kind: 'soft-drop',
    });
  });

  it('keeps each part that reads beside one that does not', () => {
    const read = (value: unknown) =>
      readGroupRideKept(memoryStorage({ [GROUP_RIDE_STORAGE_KEY]: JSON.stringify(value) }));
    expect(read({ on: true, targetSpeed: 9, bots: 12, kind: 'drop' })).toStrictEqual({
      on: true,
      targetSpeed: 9,
      bots: GROUP_RIDE_DEFAULT_BOTS,
      kind: 'drop',
      walkthroughSeen: false,
      level: 'learn',
      fade: true,
      riderPullSeconds: 30,
    });
    expect(read({ on: 'yes', targetSpeed: -3, bots: 4, walkthroughSeen: 'yes' })).toStrictEqual({
      on: false,
      targetSpeed: DEFAULT_GROUP_RIDE.targetSpeed,
      bots: 4,
      kind: 'no-drop',
      walkthroughSeen: false,
      level: 'learn',
      fade: true,
      riderPullSeconds: 30,
    });
    expect(read({ targetSpeed: 'fast', bots: 3.5 })).toStrictEqual(DEFAULT_GROUP_RIDE);
    expect(read({ on: true, bots: GROUP_RIDE_LEAST_BOTS - 1 }).bots).toBe(GROUP_RIDE_DEFAULT_BOTS);
    expect(read({ on: true, bots: GROUP_RIDE_MOST_BOTS }).bots).toBe(GROUP_RIDE_MOST_BOTS);
  });

  it('keeps the coaching level and the fade switch through a reload, each level of the list — #3422', () => {
    for (const level of CUE_LEVELS) {
      for (const fade of [true, false]) {
        const storage = memoryStorage();
        const kept = {
          on: true,
          targetSpeed: 8,
          bots: 4,
          kind: 'drop' as const,
          walkthroughSeen: false,
          level,
          fade,
          riderPullSeconds: 30,
        };
        expect(writeGroupRideKept(storage, kept)).toBe(true);
        // A reload: a fresh read of the same storage.
        const read = readGroupRideKept(storage);
        expect(read.level, `${level} ${String(fade)}`).toBe(level);
        expect(read.fade, `${level} ${String(fade)}`).toBe(fade);
        expect(read).toStrictEqual(kept);
      }
    }
  });

  it('keeps the rider’s pull through a reload, every length offered, and reads any other as 30 s — #3700', () => {
    // The ride's own control's range and step: 10 s to 2 min by 10 s.
    expect(GROUP_PULL_SECONDS_CHOICES).toStrictEqual([
      10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110, 120,
    ]);
    // The length a rider who chose none rides at is one the setup offers, so the select can show it.
    expect(GROUP_PULL_SECONDS_CHOICES).toContain(GROUP_RIDE_DEFAULT_PULL_SECONDS);
    for (const riderPullSeconds of GROUP_PULL_SECONDS_CHOICES) {
      const storage = memoryStorage();
      const kept = { ...DEFAULT_GROUP_RIDE, on: true, riderPullSeconds };
      expect(writeGroupRideKept(storage, kept)).toBe(true);
      expect(readGroupRideKept(storage)).toStrictEqual(kept);
    }
    const read = (riderPullSeconds: unknown) =>
      readGroupRideKept(
        memoryStorage({
          [GROUP_RIDE_STORAGE_KEY]: JSON.stringify({ on: true, bots: 4, riderPullSeconds }),
        }),
      );
    // Off the step, out of the range, the walkthrough's 15 s, or not a number.
    for (const other of [0, 5, 15, 35, 130, 3_600, -30, 30.5, '60', null, [60], { s: 60 }]) {
      expect(read(other).riderPullSeconds, JSON.stringify(other)).toBe(30);
      // And the rest beside it still reads.
      expect(read(other).bots).toBe(4);
    }
    expect(read(120).riderPullSeconds).toBe(120);
    expect(read(10).riderPullSeconds).toBe(10);
  });

  it('reads an unknown level as learn, and a fade that is not a yes or a no as on — #3422', () => {
    const read = (value: unknown) =>
      readGroupRideKept(memoryStorage({ [GROUP_RIDE_STORAGE_KEY]: JSON.stringify(value) }));
    for (const level of ['loud', 'Learn', 2, null, ['quiet']]) {
      const kept = read({ on: true, targetSpeed: 9, bots: 4, level, fade: false });
      expect(kept.level, JSON.stringify(level)).toBe('learn');
      // The rest beside it is kept.
      expect(kept.fade).toBe(false);
      expect(kept.bots).toBe(4);
    }
    for (const fade of ['no', 0, null]) {
      expect(read({ level: 'remind', fade }).fade, JSON.stringify(fade)).toBe(true);
      expect(read({ level: 'remind', fade }).level).toBe('remind');
    }
    // A setup kept before levels existed: learn, fading.
    expect(read({ on: true, targetSpeed: 9, bots: 4 })).toStrictEqual({
      on: true,
      targetSpeed: 9,
      bots: 4,
      kind: 'no-drop',
      riderPullSeconds: 30,
      walkthroughSeen: false,
      level: 'learn',
      fade: true,
    });
  });
});

describe('the coaching carried into the ride — #3422', () => {
  it('is in the choice the chooser rides, as chosen; absent where none was named', () => {
    const asked = groupRideAsked(true, '30', 5, 'metric', FLAT, { level: 'quiet', fade: false });
    expect(asked.ride?.level).toBe('quiet');
    expect(asked.ride?.fade).toBe(false);
    const plain = groupRideAsked(true, '30', 5, 'metric', FLAT);
    expect(plain.ride).toBeDefined();
    expect(plain.ride).not.toHaveProperty('level');
    expect(plain.ride).not.toHaveProperty('fade');
  });
});

describe('the speed box', () => {
  it('shows a speed in the rider’s units and reads it back', () => {
    expect(groupSpeedText(30 / 3.6, 'metric')).toBe('30');
    expect(groupSpeedText(30 / 3.6, 'imperial')).toBe('18.6');
    expect(groupSpeedTyped(' 30 ', 'metric')).toBeCloseTo(30 / 3.6, 9);
    expect(groupSpeedTyped('18.6', 'imperial')).toBeCloseTo(18.6 * 0.44704, 6);
  });

  it('reads no speed from an empty box, words, nought or less', () => {
    for (const text of ['', '   ', 'fast', '0', '-20', 'Infinity', 'NaN']) {
      expect(groupSpeedTyped(text, 'metric'), text).toBeUndefined();
    }
  });
});

describe('what a group ride is not offered beside — ADR 0101 D-1.5', () => {
  it('a workout holding the trainer, first, then the draft switched off', () => {
    expect(groupRideUnavailable(false, true)).toBeUndefined();
    expect(groupRideUnavailable(true, true)).toBe('workout');
    expect(groupRideUnavailable(false, false)).toBe('draft-off');
    expect(groupRideUnavailable(true, false)).toBe('workout');
  });

  it('never the route: a loop is offered a group, laps and all (#3369)', () => {
    expect(Object.keys(GROUP_RIDE_UNAVAILABLE_TEXT).sort()).toStrictEqual(['draft-off', 'workout']);
  });

  it('has one sentence for each reason, naming no place and no number', () => {
    for (const text of Object.values(GROUP_RIDE_UNAVAILABLE_TEXT)) {
      expect(text).toMatch(/^A group ride is not offered /);
      expect(text).not.toMatch(/\d/);
    }
    expect(GROUP_RIDE_UNAVAILABLE_TEXT.workout).toContain('workout');
    expect(GROUP_RIDE_UNAVAILABLE_TEXT['draft-off']).toContain('draft');
  });
});

describe('the group asked for', () => {
  it('is none, with no complaint, while the switch is off or no route is chosen', () => {
    expect(groupRideAsked(false, '', 99, 'metric', FLAT)).toStrictEqual({
      ride: undefined,
      problem: undefined,
    });
    expect(groupRideAsked(true, '30', 5, 'metric', undefined)).toStrictEqual({
      ride: undefined,
      problem: undefined,
    });
  });

  it('is the speed in metres a second and the size, where the route can be ridden at it', () => {
    const metric = groupRideAsked(true, '30', 5, 'metric', FLAT);
    expect(metric.problem).toBeUndefined();
    expect(metric.ride?.bots).toBe(5);
    expect(metric.ride?.targetSpeed).toBeCloseTo(30 / 3.6, 9);
    const imperial = groupRideAsked(true, '20', 3, 'imperial', FLAT);
    expect(imperial.ride?.targetSpeed).toBeCloseTo(20 * 0.44704, 6);
    expect(imperial.ride?.bots).toBe(3);
  });

  it('names the kind of ride for a drop ride, and none for a no-drop one (#3420)', () => {
    expect(groupRideAsked(true, '30', 5, 'metric', FLAT, undefined, 'drop').ride?.kind).toBe(
      'drop',
    );
    expect(
      groupRideAsked(true, '30', 5, 'metric', FLAT, undefined, 'no-drop').ride,
    ).not.toHaveProperty('kind');
    expect(groupRideAsked(true, '30', 5, 'metric', FLAT).ride).not.toHaveProperty('kind');
  });

  it('refuses an empty or wordy speed, and a size out of range, in words', () => {
    for (const text of ['', 'fast', '0', '-5']) {
      expect(groupRideAsked(true, text, 5, 'metric', FLAT), text).toStrictEqual({
        ride: undefined,
        problem: 'Choose an average speed for the group.',
      });
    }
    for (const bots of [2, 8, 4.5, Number.NaN]) {
      expect(groupRideAsked(true, '30', bots, 'metric', FLAT), String(bots)).toStrictEqual({
        ride: undefined,
        problem: 'Choose a group of 3 to 7 riders.',
      });
    }
  });

  it('refuses a target the group cannot make on the route, with the most it can, in the rider’s units', () => {
    const asked = groupRideAsked(true, '90', 5, 'metric', FLAT);
    expect(asked.ride).toBeUndefined();
    const most =
      /^The group cannot average 90 km\/h on this route\. The most it can average here is (\d+(?:\.\d)?) km\/h\.$/.exec(
        asked.problem ?? '',
      );
    expect(most, asked.problem).not.toBeNull();
    // The figure shown is one the group takes: typed back, it is ridden.
    const shown = most?.[1] ?? '';
    expect(Number(shown)).toBeLessThan(90);
    expect(groupRideAsked(true, shown, 5, 'metric', FLAT).ride).toBeDefined();
    // And a tenth over it is still refused, so the figure is the most, not a guess under it.
    expect(
      groupRideAsked(true, String(Number(shown) + 0.2), 5, 'metric', FLAT).problem,
    ).toBeDefined();

    const miles = groupRideAsked(true, '60', 5, 'imperial', FLAT);
    expect(miles.problem).toMatch(
      /^The group cannot average 60 mph on this route\. The most it can average here is \d+(\.\d)? mph\.$/,
    );
  });

  it('refuses a target too slow for the route, with the least the group can make', () => {
    // Downhill all the way, the gentlest group still rolls faster than a crawl.
    const descent = northRoute(3_000, (along) => -along * 0.06);
    const asked = groupRideAsked(true, '3', 5, 'metric', descent);
    expect(asked.ride).toBeUndefined();
    const least =
      /^The group cannot average as little as 3 km\/h on this route\. The least it can average here is (\d+(?:\.\d)?) km\/h\.$/.exec(
        asked.problem ?? '',
      );
    expect(least, asked.problem).not.toBeNull();
    expect(groupRideAsked(true, least?.[1] ?? '', 5, 'metric', descent).ride).toBeDefined();
  });

  it('refuses by the plan the ride is ridden by', () => {
    const climb = steadyClimb();
    for (const text of ['8', '15', '30', '60']) {
      const asked = groupRideAsked(true, text, 5, 'metric', climb);
      const plan = groupRidePlan({ targetSpeed: Number(text) / 3.6, bots: 5 }, climb);
      expect(asked.ride === undefined, text).toBe('error' in plan);
    }
  });
});

describe('the first-ride walkthrough’s group — #3425', () => {
  /** Whether the plan the ride is ridden by takes `choice` on `course`. */
  const ridable = (choice: { targetSpeed: number; bots: number }, course = FLAT): boolean =>
    !('error' in groupRidePlan(choice, course));

  it('rides under a suggested speed: 85 % of it, three bots, marked as the walkthrough', () => {
    const suggested = 30 / 3.6;
    const choice = groupWalkthroughChoice(FLAT, suggested);
    expect(choice).toStrictEqual({
      targetSpeed: 0.85 * suggested,
      bots: GROUP_WALKTHROUGH_BOTS,
      walkthrough: true,
      // #3486: it names Learn, and with no hand-off named, no fade and no speed after it.
      level: 'learn',
      fade: false,
    });
    expect(choice?.targetSpeed).toBeLessThan(suggested);
    expect(GROUP_WALKTHROUGH_BOTS).toBe(3);
    expect(ridable(choice as { targetSpeed: number; bots: number })).toBe(true);
  });

  it('hands the ride to Learn, with the rider’s fade, and to the speed chosen in the setup (#3486)', () => {
    const chosen = 30 / 3.6;
    expect(
      groupWalkthroughChoice(FLAT, undefined, undefined, { chosenSpeed: chosen, fade: true }),
    ).toStrictEqual({
      targetSpeed: GROUP_WALKTHROUGH_FALLBACK_SPEED,
      bots: GROUP_WALKTHROUGH_BOTS,
      walkthrough: true,
      level: 'learn',
      fade: true,
      chosenSpeed: chosen,
    });
    // No speed the group can ride in the setup: none to hand on to.
    const none = groupWalkthroughChoice(FLAT, undefined, undefined, {
      chosenSpeed: undefined,
      fade: false,
    });
    expect(none).not.toHaveProperty('chosenSpeed');
    expect(none).toMatchObject({ level: 'learn', fade: false });
  });

  it('with no suggestion, rides the stated fallback of 22 km/h', () => {
    expect(GROUP_WALKTHROUGH_FALLBACK_SPEED).toBeCloseTo(22 / 3.6, 12);
    for (const none of [undefined, Number.NaN, 0, -4]) {
      expect(groupWalkthroughChoice(FLAT, none)?.targetSpeed, String(none)).toBe(
        GROUP_WALKTHROUGH_FALLBACK_SPEED,
      );
    }
  });

  it('on a climb too steep for the fallback, rides just under the most the group can average there', () => {
    const wall = northRoute(3_000, (along) => along * 0.15);
    const refused = groupRidePlan({ targetSpeed: GROUP_WALKTHROUGH_FALLBACK_SPEED, bots: 3 }, wall);
    expect('error' in refused && refused.error.code).toBe('target-unreachable');
    const most =
      'error' in refused
        ? (refused.error.reachableAverageMetresPerSecond ?? Number.NaN)
        : Number.NaN;
    const choice = groupWalkthroughChoice(wall, undefined);
    expect(choice?.targetSpeed).toBeCloseTo(most * (1 - GROUP_WALKTHROUGH_REACH_MARGIN), 12);
    expect(choice?.targetSpeed).toBeLessThan(most);
    expect(ridable(choice as { targetSpeed: number; bots: number }, wall)).toBe(true);
  });

  it('on a descent too steep for the fallback, rides just over the least the group can average there', () => {
    const descent = northRoute(3_000, (along) => -along * 0.06);
    const refused = groupRidePlan(
      { targetSpeed: GROUP_WALKTHROUGH_FALLBACK_SPEED, bots: 3 },
      descent,
    );
    expect('error' in refused && refused.error.code).toBe('target-too-slow');
    const least =
      'error' in refused
        ? (refused.error.reachableAverageMetresPerSecond ?? Number.NaN)
        : Number.NaN;
    const choice = groupWalkthroughChoice(descent, undefined);
    expect(choice?.targetSpeed).toBeCloseTo(least * (1 + GROUP_WALKTHROUGH_REACH_MARGIN), 12);
    expect(choice?.targetSpeed).toBeGreaterThan(least);
    expect(ridable(choice as { targetSpeed: number; bots: number }, descent)).toBe(true);
  });
});

describe('the speed suggested from the rider’s own solo pace — #3423', () => {
  it('is the share of the pace, rounded down to a whole km/h', () => {
    expect(GROUP_RIDE_SUGGEST_SHARE).toBe(0.9);
    // 0.9 × 29.9 = 26.91: 26, never 27.
    expect(groupRideSuggested(speedFrom(29.9, 'metric'), 'metric', FLAT)).toBe(26);
    expect(groupRideSuggested(speedFrom(30, 'metric'), 'metric', FLAT)).toBe(27);
  });

  it('in imperial units, a pace of 17.9 mph suggests 16 mph, through units/format.ts', () => {
    // 0.9 × 17.9 = 16.11 mph, rounded down. In km/h the same pace is 28.8, so 25.
    const pace = speedFrom(17.9, 'imperial');
    expect(groupRideSuggested(pace, 'imperial', FLAT)).toBe(16);
    expect(groupRideSuggested(pace, 'metric', FLAT)).toBe(25);
  });

  it('suggests nothing with no pace, no route, or a pace under one unit', () => {
    expect(groupRideSuggested(undefined, 'metric', FLAT)).toBeUndefined();
    expect(groupRideSuggested(speedFrom(30, 'metric'), 'metric', undefined)).toBeUndefined();
    expect(groupRideSuggested(speedFrom(1, 'metric'), 'metric', FLAT)).toBeUndefined();
  });

  it('above what the group can average on the route, is the most it can, and that is ridden', () => {
    const climb = steadyClimb();
    const pace = speedFrom(40, 'metric');
    // The 36 km/h the pace alone would suggest is refused on this climb.
    expect(groupRideAsked(true, '36', 5, 'metric', climb).ride).toBeUndefined();
    const suggested = groupRideSuggested(pace, 'metric', climb);
    expect(suggested).toBeDefined();
    expect(suggested).toBeLessThan(36);
    // Typed in, the group takes it; one more is refused, so it is the most.
    expect(groupRideAsked(true, String(suggested), 5, 'metric', climb).ride).toBeDefined();
    expect(
      groupRideAsked(true, String((suggested ?? 0) + 1), 5, 'metric', climb).ride,
    ).toBeUndefined();
  });

  it('under what the group can average on the route, is the least it can, and that is ridden', () => {
    // Downhill all the way, the gentlest group still rolls faster than a crawl.
    const descent = northRoute(3_000, (along) => -along * 0.06);
    expect(groupRideAsked(true, '4', 5, 'metric', descent).ride).toBeUndefined();
    const suggested = groupRideSuggested(speedFrom(5, 'metric'), 'metric', descent);
    expect(suggested).toBeGreaterThan(4);
    expect(groupRideAsked(true, String(suggested), 5, 'metric', descent).ride).toBeDefined();
    expect(
      groupRideAsked(true, String((suggested ?? 0) - 1), 5, 'metric', descent).ride,
    ).toBeUndefined();
  });
});

describe('the setup from the plans known so far — #3614', () => {
  const course = northRoute(2_000, () => 0);
  const input = {
    on: true,
    speed: '30',
    bots: 5,
    units: 'metric',
    course,
    level: 'learn',
    fade: true,
    kind: 'no-drop',
    riderPullSeconds: 30,
    pace: undefined,
  } as const;
  /** A reader that knows the answers for `speeds`, solved here, and no other. */
  const knowing =
    (...speeds: number[]): GroupPlanRead =>
    (asked, targetSpeed) =>
      speeds.includes(targetSpeed) ? solveGroupPlanAnswer(asked, targetSpeed) : undefined;
  const KMH_30 = speedFrom(30, 'metric');
  const speedsOf = (setup: GroupRideSetup): number[] => setup.wants.map((want) => want.targetSpeed);

  it('knowing nothing, is planning, and wants the group asked for', () => {
    const setup = groupRideSetup(input, knowing());
    expect(setup.asked).toStrictEqual({ ride: undefined, problem: undefined, planning: true });
    expect(setup.suggested).toBeUndefined();
    expect(setup.walkthrough).toBeUndefined();
    // The walkthrough's own, slower group after it: Ride waits for the first only.
    expect(speedsOf(setup)).toStrictEqual([KMH_30, GROUP_WALKTHROUGH_FALLBACK_SPEED]);
    expect(setup.wants.every((want) => want.course === course)).toBe(true);
  });

  it('knowing everything, is what the three make at once, and wants nothing', () => {
    const setup = groupRideSetup(input, knowing(KMH_30, GROUP_WALKTHROUGH_FALLBACK_SPEED));
    const alone = groupRideAsked(true, '30', 5, 'metric', course, { level: 'learn', fade: true });
    // #3700: with the pull chosen, which the asking alone does not name.
    expect(setup.asked).toStrictEqual({
      ...alone,
      ride: { ...alone.ride, riderPullSeconds: 30 },
    });
    expect(setup.asked.planning).toBeUndefined();
    // #3486: handed on to the ride asked for, at the setup's fade.
    expect(setup.walkthrough).toStrictEqual(
      groupWalkthroughChoice(course, undefined, undefined, { chosenSpeed: KMH_30, fade: true }),
    );
    expect(setup.wants).toStrictEqual([]);
  });

  it('hands the walkthrough on at Learn whatever level is chosen, and to no speed the group cannot ride (#3486)', () => {
    const known = knowing(KMH_30, GROUP_WALKTHROUGH_FALLBACK_SPEED);
    const quiet = groupRideSetup({ ...input, level: 'quiet', fade: false }, known);
    expect(quiet.asked.ride?.level).toBe('quiet');
    expect(quiet.walkthrough).toMatchObject({ level: 'learn', fade: false, chosenSpeed: KMH_30 });
    const empty = groupRideSetup({ ...input, speed: '' }, known);
    expect(empty.asked.ride).toBeUndefined();
    expect(empty.walkthrough).toBeDefined();
    expect(empty.walkthrough).not.toHaveProperty('chosenSpeed');
  });

  it('names the pull chosen in the ride asked for, and nothing else of it (#3700)', () => {
    const known = knowing(KMH_30, GROUP_WALKTHROUGH_FALLBACK_SPEED);
    const setup = groupRideSetup({ ...input, riderPullSeconds: 70 }, known);
    expect(setup.asked.ride?.riderPullSeconds).toBe(70);
    // The walkthrough keeps its own: it names none.
    expect(setup.walkthrough).toBeDefined();
    expect(setup.walkthrough).not.toHaveProperty('riderPullSeconds');
    // A refusal names no ride to carry it.
    expect(groupRideSetup({ ...input, speed: '', riderPullSeconds: 70 }, known).asked.ride).toBe(
      undefined,
    );
  });

  it('wants the same answers whatever the size, the kind and the coaching: the plan reads none', () => {
    const plain = speedsOf(groupRideSetup(input, knowing()));
    const other = groupRideSetup(
      { ...input, bots: 7, kind: 'drop', level: 'quiet', fade: false },
      knowing(),
    );
    expect(speedsOf(other)).toStrictEqual(plain);
  });

  it('with the switch off, or before a route is chosen, wants nothing and offers nothing', () => {
    for (const none of [
      { ...input, on: false, pace: 8 },
      { ...input, course: undefined, pace: 8 },
    ]) {
      expect(groupRideSetup(none, knowing())).toStrictEqual({
        asked: { ride: undefined, problem: undefined },
        suggested: undefined,
        walkthrough: undefined,
        wants: [],
      });
    }
  });

  it('does not ask for the walkthrough until the speed it is a share of is known', () => {
    // A solo pace of 8 m/s suggests 25 km/h, and the walkthrough rides at 85 % of that.
    const paced = { ...input, pace: 8 };
    const suggestedAt = speedFrom(25, 'metric');
    const before = groupRideSetup(paced, knowing(KMH_30));
    expect(before.asked.ride).toBeDefined();
    expect(before.suggested).toBeUndefined();
    expect(before.walkthrough).toBeUndefined();
    expect(speedsOf(before)).toStrictEqual([suggestedAt]);

    const after = groupRideSetup(paced, knowing(KMH_30, suggestedAt));
    expect(after.suggested).toBe(25);
    expect(speedsOf(after)).toStrictEqual([GROUP_WALKTHROUGH_SPEED_SHARE * suggestedAt]);
  });

  it('says a typed speed that is no speed at once, and asks nothing for it', () => {
    const setup = groupRideSetup({ ...input, speed: '' }, knowing());
    expect(setup.asked.problem).toBe('Choose an average speed for the group.');
    expect(setup.asked.planning).toBeUndefined();
    expect(speedsOf(setup)).toStrictEqual([GROUP_WALKTHROUGH_FALLBACK_SPEED]);
  });
});

describe('the plan the ride is ridden by — #3614', () => {
  it('is made from the answer kept for the route and the speed, and solved once however often it is read', () => {
    const course = northRoute(1_000, () => 0);
    const choice = { targetSpeed: speedFrom(30, 'metric'), bots: 5 };
    const kept = groupPlanner().now(course, choice.targetSpeed);
    const first = groupRidePlan(choice, course);
    const second = groupRidePlan({ ...choice, bots: 3, kind: 'drop' }, course);
    if ('error' in first || 'error' in second) throw new Error('30 km/h was refused');
    // The same answer object throughout: nothing was solved again.
    expect(groupPlanner().peek(course, choice.targetSpeed)).toBe(kept);
    expect(second.basePower).toBe(first.basePower);
    expect(second.plannedSecondsAt(500)).toBe(first.plannedSecondsAt(500));
  });
});
