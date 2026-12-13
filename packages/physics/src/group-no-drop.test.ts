// SPDX-License-Identifier: Apache-2.0

/**
 * #3301: the no-drop rule on the real physics. Whole scripted rides
 * (`group-ride-testing.ts`) through `@onyourleft/domain` §`stepGroupRide` on
 * `groupRidePhysics`, one `describe` for each criterion of the issue. The
 * rule's own table is `packages/domain/src/group-ride/no-drop.test.ts`.
 *
 * **Behind the line** is read here off the odometers, not off the rule's own
 * answer: the gap from the rider to the last bot of the line ahead of them,
 * the sweep not counted while it is back with the rider.
 *
 * No case sets its own timeout (#1688): each ride is ridden once, in a hook.
 */

import { beforeAll, describe, expect, it } from 'vitest';

import {
  BOT_TACTIC_WHEEL_FURTHEST_METRES,
  BOT_TACTIC_WHEEL_NEAREST_METRES,
  gradeAt,
  GROUP_LINE_SPACING_METRES,
  groupDraftFactors,
  groupWheelGapM,
  NO_DROP_FULL_EASE_SECONDS,
  NO_DROP_GAPPED_METRES,
  NO_DROP_REACH_METRES,
  NO_DROP_SETTLE_MS,
  type GroupLedger,
  type MemberView,
} from '@onyourleft/domain';
import { courseOf, FLAT_COURSE, HILLY_COURSE } from '@onyourleft/domain/group-ride-testing';

import { DRAFT_REACH_METRES, fieldDraftFactors, LEVEL_METRES } from './draft';
import { groupRidePhysics } from './group-ride';
import {
  bot,
  rideGroup,
  RIDER,
  RIDER_MASS_KILOGRAMS,
  SIX,
  TICK_SECONDS,
  windowsOf,
  YOU,
  type Frame,
  type GroupRide,
} from './group-ride-testing';

const FLAT = courseOf(FLAT_COURSE);
const HILLY = courseOf(HILLY_COURSE);
/** 3 km with a 300 m rise at 5 %: short enough for a rider at a quarter of the group's power to finish. */
const RISE = courseOf([
  [1_500, 0],
  [300, 5],
  [1_200, 0],
]);
/**
 * Rolling road, 8 km: 500 m stretches level, up at 3 %, level and down at 3 %,
 * four times over (#3415).
 */
const ROLLING = courseOf(
  Array.from({ length: 16 }, (_, stretch): readonly [number, number] => [
    500,
    [0, 3, 0, -3][stretch % 4] as number,
  ]),
);
const TARGET_KMH = 30;
/** Five bots and the rider last: the usual place to lose a wheel. */
const RIDER_LAST = [bot('b1'), bot('b2'), bot('b3'), bot('b4'), bot('b5'), RIDER];

const at = (frame: Frame, id: string): MemberView => frame.at[id] as MemberView;
const hold = (frame: Frame) => frame.tick.state.noDrop.hold;
const sweepOf = (frame: Frame) => frame.tick.state.noDrop.sweep;
const standing = (frame: Frame) => frame.tick.state.noDrop.standing;
/** Whether the line is asked for less than the plan's speed: held for the rider, or paced to them. */
const eased = (frame: Frame): boolean => frame.tick.state.noDrop.easedSpeedMps !== null;
/** How many times the line began to hold for the rider. */
const holdsBegun = (frames: readonly Frame[]): number =>
  frames.filter((frame, index) => hold(frame) !== null && hold(frames[index - 1] as Frame) === null)
    .length;

/** How many times the line began to wait for the rider: a hold that is not a regroup over the top. */
const waitsBegun = (frames: readonly Frame[]): number =>
  frames.filter(
    (frame, index) => hold(frame) === 'waiting' && hold(frames[index - 1] as Frame) !== 'waiting',
  ).length;

/** The bots of the line ahead of the rider's seat, front first; the whole line for a rider aside. */
function aheadOf(frame: Frame): readonly string[] {
  const seat = frame.order.indexOf(YOU);
  return seat < 0 ? frame.order : frame.order.slice(0, seat);
}

/** How far the rider is behind the line, metres of open road between the wheels (#3633): see the file comment. Under zero, overlapping or ahead of it. */
function behindLine(frame: Frame): number {
  const ahead = aheadOf(frame);
  const line = ahead.length > 1 ? ahead.filter((id) => id !== sweepOf(frame)) : ahead;
  const tail = line[line.length - 1];
  return tail === undefined
    ? 0
    : groupWheelGapM(at(frame, tail).distanceM, at(frame, YOU).distanceM);
}

/** The longest unbroken time the rider is beyond the draft's reach behind the line, seconds. */
function longestBeyondReach(frames: readonly Frame[]): number {
  let longest = 0;
  let run = 0;
  for (const frame of frames) {
    run = behindLine(frame) > DRAFT_REACH_METRES ? run + TICK_SECONDS : 0;
    longest = Math.max(longest, run);
  }
  return longest;
}

/** The front of the line as `frames[index]` began: the order the tick before it left. */
function frontAt(frames: readonly Frame[], index: number): string {
  const before = frames[index - 1];
  return (before === undefined ? SIX[0]?.id : before.order[0]) as string;
}

/** A ride ridden once, in a hook, and read by the cases of its `describe`. */
function ridden(script: () => GroupRide): () => GroupRide {
  let ride: GroupRide | undefined;
  beforeAll(() => {
    ride = script();
  });
  return () => {
    if (ride === undefined) throw new Error('the ride is ridden in beforeAll');
    return ride;
  };
}

/** A rider at a quarter of the group's power over the rise, start to finish: read by two criteria. */
const quarter = ridden(() =>
  rideGroup({ course: RISE, targetKmh: TARGET_KMH, rider: { share: 0.25 } }),
);

/**
 * A one-off gap, read by two criteria: at the back of the line, 8 km/h under
 * their speed from 5 s to 50 s, then holding a wheel again. No pull change (a
 * tight bend holds every one), so b1 is on the front throughout.
 */
const oneGap = ridden(() =>
  rideGroup({
    course: FLAT,
    targetKmh: TARGET_KMH,
    line: RIDER_LAST,
    seconds: 300,
    bendRadiusM: 20,
    rider: { slow: { fromSeconds: 5, toSeconds: 50, kmh: 8 } },
  }),
);

it("measures the reach the draft model's own", () => {
  expect(NO_DROP_REACH_METRES).toBe(DRAFT_REACH_METRES);
});

describe('a rider at 60 % of the group’s power, over the hilly fixture (criterion 1)', () => {
  /** The stated recovery time, seconds: the longest the rider is ever beyond the reach. */
  const RECOVERY_SECONDS = 20;
  const ride = ridden(() =>
    rideGroup({ course: HILLY, targetKmh: TARGET_KMH, rider: { share: 0.6 } }),
  );

  it('is never beyond the draft reach behind the line for longer than the recovery time, start to finish', () => {
    expect(ride().finishSeconds).not.toBeNull();
    expect(longestBeyondReach(ride().frames)).toBeLessThanOrEqual(RECOVERY_SECONDS);
    // And they were dropped: the line waited, and paced them from then on. Since
    // #3593 the pace comes down a step a loss and not all at once, so it holds
    // for them several times in the 26 minutes, and under once a minute: 17
    // since #3633, where a line of six is 12 m long and not 4 m, 16 before.
    expect(holdsBegun(ride().frames)).toBeGreaterThanOrEqual(1);
    expect(holdsBegun(ride().frames)).toBeLessThanOrEqual(18);
  });

  it('has the group ride under four fifths of the plan’s speed for them on the climb: the pacer’s floor is not the group’s', () => {
    // The climb is 3 000 to 4 500 m at 8 %, where the rider's speed is 60 % of the group's.
    const climbing = windowsOf(ride().frames).filter(
      (frame) =>
        eased(frame) &&
        at(frame, frame.order[0] as string).distanceM > 3_100 &&
        at(frame, frame.order[0] as string).distanceM < 4_400,
    );
    expect(climbing.length).toBeGreaterThan(300);
    const shares = climbing.map((frame) => {
      const front = at(frame, frame.order[0] as string);
      return front.speedMps / ride().plan.speedNowAt(front.distanceM);
    });
    const mean = shares.reduce((sum, share) => sum + share, 0) / shares.length;
    expect(mean).toBeLessThan(0.7);
    // With them up it: on a wheel for more than half of it, and inside 15 m, where a
    // steady gap is left alone since #3593, for the rest. Not waited for again and again.
    expect(climbing.filter((frame) => standing(frame) === 'with').length).toBeGreaterThan(
      0.5 * climbing.length,
    );
    expect(climbing.every((frame) => standing(frame) !== 'off-the-back')).toBe(true);
  });
});

describe('a rider at 25 % of the group’s power ends on a wheel (criterion 2, and the owner’s ruling of 2026-11-27)', () => {
  const ride = quarter;
  /** The first frame after the first wait is over. */
  const afterFirstWait = (): number => {
    const { frames } = ride();
    const began = frames.findIndex((frame) => hold(frame) !== null);
    return frames.findIndex((frame, index) => index > began && hold(frame) === null);
  };

  it('finishes on a wheel: with the line, inside the 5 m wheel band, and nobody waiting', () => {
    const { frames, finishSeconds } = ride();
    expect(finishSeconds).not.toBeNull();
    const last = frames[frames.length - 1] as Frame;
    // #3593: a steady gap inside 15 m is left alone, so with the group is inside
    // the draft's reach of it, and not necessarily inside the 5 m wheel band.
    expect(standing(last)).not.toBe('off-the-back');
    expect(behindLine(last)).toBeLessThan(NO_DROP_REACH_METRES);
  });

  it('has the line come down to the rider’s pace a step a loss, and never ride away from them (#3593)', () => {
    const { frames } = ride();
    // The owner's ruling of 2026-12-01: 4 % a real loss on level road, where the
    // 2026-11-27 pace was all of it at the first wait. A quarter of the power is
    // far under the plan, so there are several steps, and a wait at each.
    expect(waitsBegun(frames)).toBeGreaterThan(1);
    expect(waitsBegun(frames)).toBeLessThanOrEqual(14);
    const after = frames.slice(afterFirstWait());
    expect(after.length * TICK_SECONDS).toBeGreaterThan(500);
    // Each wait begins at 15 m, and the line slows by 3 % a second: a rider this far
    // under the pace is beyond the reach for a few seconds of it, and for longer
    // when they are second wheel and the line splits ahead of them. Measured,
    // 23.5 s at the ninth minute, where main read 29.9 m at most and so never
    // beyond the reach: since #3633 a bot who has pulled off beside the line
    // shelters nobody in it (`spacing.ts` §`groupDraftFactors`), so the rider
    // on the new front's wheel rides at about 0.1 m/s less, and the open road
    // the wait reads begins 1.75 m further back. Criterion 1's 20 s is the
    // 60 % rider's; this one is a quarter of the plan.
    expect(longestBeyondReach(after)).toBeLessThanOrEqual(25);
    // And the share is well down by the end, on the way to theirs.
    const last = frames[frames.length - 1] as Frame;
    expect(last.tick.state.noDrop.paceShare as number).toBeLessThan(0.8);
  });

  it('has a group whose speed fell to the rider’s: the two covered the same road in the same time', () => {
    const { frames } = ride();
    const first = frames[0] as Frame;
    const last = frames[frames.length - 1] as Frame;
    const riderRode = at(last, YOU).distanceM - at(first, YOU).distanceM;
    const lineRode = at(last, 'b3').distanceM - at(first, 'b3').distanceM;
    expect(lineRode / riderRode).toBeGreaterThan(0.99);
    expect(lineRode / riderRode).toBeLessThan(1.01);
    // Half the plan's average or less: far under any 20 % limit.
    const seconds = frames.length * TICK_SECONDS;
    expect(lineRode / seconds).toBeLessThan(0.55 * (TARGET_KMH / 3.6));
  });

  it('has no lower limit: up the rise the line crawls at the rider’s pace, under a third of the plan’s', () => {
    // The rise is 1 500 to 1 800 m at 5 %, where a quarter of the power is a quarter of the speed.
    const rising = windowsOf(ride().frames).filter((frame) => {
      const front = at(frame, frame.order[0] as string).distanceM;
      return front > 1_560 && front < 1_780;
    });
    expect(rising.length).toBeGreaterThan(150);
    const { plan } = ride();
    const slow = rising.filter((frame) => {
      const front = at(frame, frame.order[0] as string);
      return front.speedMps < 0.33 * plan.speedNowAt(front.distanceM);
    });
    // More than half of it since #3593: the climbing share is read 10 s into the wait there.
    expect(slow.length).toBeGreaterThan(0.5 * rising.length);
    expect(rising.filter((frame) => standing(frame) === 'with').length).toBeGreaterThan(
      0.5 * rising.length,
    );
  });
});

describe('a waiting line is ridden as a wait once the pace is remembered: it never stands still for a rider riding back to it (#3415)', () => {
  // A fixed 120 W over rolling road: the rider is dropped on the first climb,
  // the wait seeds the pace, and the rest of that wait is ridden after it.
  const ride = ridden(() =>
    rideGroup({ course: ROLLING, targetKmh: TARGET_KMH, seconds: 180, rider: { watts: 120 } }),
  );
  const riding = (frame: Frame): boolean => at(frame, YOU).speedMps > 2;

  it('waits for the rider with the pace remembered', () => {
    const { frames } = ride();
    const waiting = frames.filter((frame) => hold(frame) === 'waiting');
    expect(waiting.length * TICK_SECONDS).toBeGreaterThan(10);
    expect(waiting.every(riding)).toBe(true);
  });

  it('asks the waiting line for more than nothing while the rider rides inside 10 s of it, and its front never comes to a stand', () => {
    const { frames } = ride();
    const held = frames.filter((frame) => hold(frame) !== null && riding(frame));
    const near = held.filter(
      (frame) => behindLine(frame) < 0.9 * at(frame, YOU).speedMps * NO_DROP_FULL_EASE_SECONDS,
    );
    expect(near.length).toBeGreaterThan(0);
    expect(near.every((frame) => frame.groupSpeedMps > 0)).toBe(true);
    // It crawls where D-4.2's share is nearly whole, 37 m back, and does not stop.
    const slowest = Math.min(...held.map((frame) => at(frame, frame.order[0] as string).speedMps));
    expect(slowest).toBeGreaterThan(0.5);
  });

  it('does not have the rider roll through the line it has just waited for and off its front', () => {
    const { frames } = ride();
    const released = frames.findIndex(
      (frame, index) =>
        index > 0 && hold(frame) === null && hold(frames[index - 1] as Frame) !== null,
    );
    expect(released).toBeGreaterThan(0);
    const soon = frames.slice(released, released + 20 / TICK_SECONDS);
    expect(soon.some((frame) => standing(frame) === 'off-the-front')).toBe(false);
  });
});

describe('a paced line recovers toward the plan as the rider’s pace rises (the owner’s ruling of 2026-11-27)', () => {
  // A one-off gap: 8 km/h under their speed from 5 s to 50 s, then holding a
  // wheel again. No pull change (a tight bend holds every one).
  const ride = oneGap;

  it('waits once, paces the rider under the plan when they are back, and is at the plan’s speed again by the end', () => {
    const { frames, plan } = ride();
    expect(holdsBegun(frames)).toBe(1);
    const began = frames.findIndex((frame) => hold(frame) !== null);
    const released = frames.findIndex((frame, index) => index > began && hold(frame) === null);
    const paced = frames.slice(released).filter(eased);
    // Paced for a while after the wait, on what the rider was riding: well under the plan.
    expect(paced.length * TICK_SECONDS).toBeGreaterThan(20);
    expect((frames[released] as Frame).groupSpeedMps).toBeLessThan(0.9 * plan.speedNowAt(0));
    // The asked speed rises from there as the rider holds the wheel: half a minute on, well up.
    const asked = windowsOf(frames.slice(released)).map((frame) => frame.groupSpeedMps);
    expect(asked[30] as number).toBeGreaterThan((asked[0] as number) + 0.5);
    // And it is the plan's again, with the rider on the wheel, for the last half minute.
    const end = frames.slice(-30 / TICK_SECONDS);
    // One loss is one 4 % step, coming back by 1 % a minute (#3593): inside 4 % of the plan's.
    for (const frame of end) {
      expect(frame.groupSpeedMps).toBeGreaterThanOrEqual(
        0.96 * plan.speedNowAt(at(frame, 'b1').distanceM),
      );
      expect(standing(frame)).toBe('with');
      expect(at(frame, 'b1').speedMps).toBeGreaterThan(0.98 * frame.groupSpeedMps);
    }
  });
});

describe('a rider who stops for five minutes (criterion 3)', () => {
  const STOP_FROM = 60;
  const STOP_TO = 360;
  const ride = ridden(() =>
    rideGroup({
      course: FLAT,
      targetKmh: TARGET_KMH,
      seconds: 420,
      rider: { stop: { fromSeconds: STOP_FROM, toSeconds: STOP_TO } },
    }),
  );
  const bots = ['b1', 'b2', 'b3', 'b4', 'b5'];

  it('has the line wait from the window they stop in, and all through the stop', () => {
    const during = ride().frames.filter(
      (frame) => frame.atMs >= (STOP_FROM + 1) * 1_000 && frame.atMs < STOP_TO * 1_000,
    );
    expect(during.length).toBeGreaterThan(1_000);
    for (const frame of during) expect(frame.phase).toBe('waiting');
  });

  it('never has a bot beyond the reach of a rider who is at rest, and does not roll on', () => {
    const atRest = ride().frames.filter(
      (frame) =>
        frame.atMs < STOP_TO * 1_000 &&
        frame.atMs > STOP_FROM * 1_000 &&
        at(frame, YOU).speedMps === 0,
    );
    // They roll to rest through the physics, and are at rest for most of the five minutes.
    expect(atRest.length * TICK_SECONDS).toBeGreaterThan(120);
    for (const frame of atRest) {
      for (const id of bots) {
        expect(Math.abs(at(frame, id).distanceM - at(frame, YOU).distanceM)).toBeLessThanOrEqual(
          DRAFT_REACH_METRES,
        );
      }
    }
    const first = atRest[0] as Frame;
    const last = atRest[atRest.length - 1] as Frame;
    for (const id of bots) {
      expect(at(last, id).distanceM - at(first, id).distanceM).toBeLessThan(DRAFT_REACH_METRES);
    }
  });

  it('finds the group stopped within the reach when they start again, and rides on with it', () => {
    const { frames } = ride();
    const restart = frames.find((frame) => frame.atMs === STOP_TO * 1_000) as Frame;
    for (const id of bots) {
      expect(at(restart, id).speedMps).toBe(0);
      expect(Math.abs(at(restart, id).distanceM - at(restart, YOU).distanceM)).toBeLessThanOrEqual(
        DRAFT_REACH_METRES,
      );
    }
    const last = frames[frames.length - 1] as Frame;
    expect(hold(last)).toBeNull();
    // 94 % since #3593: the wait ends 3 s after they are back on the wheel, not at once.
    expect(at(last, YOU).speedMps).toBeGreaterThan(0.94 * last.groupSpeedMps);
    expect(Math.abs(behindLine(last))).toBeLessThan(BOT_TACTIC_WHEEL_FURTHEST_METRES);
  });
});

describe('a rider who stops for three minutes on a climb has the group back at the plan’s speed (#3405)', () => {
  /** The stated recovery time, seconds: the paced line's, from below. */
  const RECOVERY_SECONDS = 360;
  const STOP_FROM = 150;
  const STOP_TO = 330;
  /** Level, 2 km at 4 %, level: the stop falls part way up the climb, far from its top. */
  const CLIMB = courseOf([
    [1_000, 0],
    [2_000, 4],
    [1_000, 0],
  ]);
  const ride = ridden(() =>
    rideGroup({
      course: CLIMB,
      targetKmh: TARGET_KMH,
      line: RIDER_LAST,
      seconds: STOP_TO + RECOVERY_SECONDS + 60,
      rider: { stop: { fromSeconds: STOP_FROM, toSeconds: STOP_TO } },
    }),
  );
  const restart = (): Frame =>
    ride().frames.find((frame) => frame.atMs === STOP_TO * 1_000) as Frame;

  it('stops on the climb, and sets off from rest off the wheel: the case a standing start seeded', () => {
    const frame = restart();
    expect(gradeAt(CLIMB, at(frame, YOU).distanceM)).toBeCloseTo(4, 9);
    expect(at(frame, YOU).speedMps).toBe(0);
    expect(hold(frame)).toBe('waiting');
    expect(behindLine(frame)).toBeGreaterThan(NO_DROP_GAPPED_METRES);
  });

  it('does not take the standing start for a pace: the line is at the plan’s speed with the rider on a wheel within the recovery time', () => {
    const { frames, plan } = ride();
    const from = frames.findIndex((frame) => frame.atMs >= (STOP_TO + RECOVERY_SECONDS) * 1_000);
    expect((frames.length - from) * TICK_SECONDS).toBeGreaterThanOrEqual(60);
    for (let index = from; index < frames.length; index += 1) {
      const frame = frames[index] as Frame;
      expect(eased(frame)).toBe(false);
      const front = at(frame, frontAt(frames, index));
      expect(frame.groupSpeedMps).toBe(plan.speedNowAt(front.distanceM));
      expect(standing(frame)).toBe('with');
    }
  });

  it('remembers no pace from the stop: one wait, and the rider held the wheel through the rest', () => {
    const { frames } = ride();
    expect(waitsBegun(frames)).toBe(1);
    expect(frames.every((frame) => frame.tick.state.noDrop.paceShare === null)).toBe(true);
  });
});

describe('a rider who stops just before a crest finds the group stopped within the reach (#3406)', () => {
  const STOP_FROM = 1;
  const STOP_TO = 120;
  /** Level, 500 m at 4 %, 500 m at −4 %, level: the top is at 1 500 m. */
  const CREST = courseOf([
    [1_000, 0],
    [500, 4],
    [500, -4],
    [1_000, 0],
  ]);
  const TOP_M = 1_500;
  const bots = ['b1', 'b2', 'b3', 'b4', 'b5'];
  // The line forms up on the climb with the rider last, and they stop at once:
  // they roll to rest short of the top, and the front of the line is over it.
  const ride = ridden(() =>
    rideGroup({
      course: CREST,
      targetKmh: TARGET_KMH,
      line: RIDER_LAST,
      fromM: 1_459,
      seconds: STOP_TO + 30,
      rider: { stop: { fromSeconds: STOP_FROM, toSeconds: STOP_TO } },
    }),
  );
  const restart = (): Frame =>
    ride().frames.find((frame) => frame.atMs === STOP_TO * 1_000) as Frame;

  it('is the case: the rider at rest short of the top, and bots of the line over it', () => {
    const frame = restart();
    expect(at(frame, YOU).speedMps).toBe(0);
    expect(at(frame, YOU).distanceM).toBeLessThan(TOP_M);
    expect(bots.some((id) => at(frame, id).distanceM > TOP_M)).toBe(true);
    expect(hold(frame)).toBe('waiting');
  });

  it('has every bot stopped within the draft’s reach of the rider when they start again', () => {
    const frame = restart();
    for (const id of bots) {
      expect(at(frame, id).speedMps).toBe(0);
      expect(Math.abs(at(frame, id).distanceM - at(frame, YOU).distanceM)).toBeLessThanOrEqual(
        DRAFT_REACH_METRES,
      );
    }
  });

  it('never has the rider beyond the reach of the line while they are stopped, and it does not roll on', () => {
    const { frames } = ride();
    const stopped = frames.filter(
      (frame) => frame.atMs > STOP_FROM * 1_000 && frame.atMs < STOP_TO * 1_000,
    );
    expect(longestBeyondReach(stopped)).toBe(0);
    const atRest = stopped.filter((frame) => at(frame, YOU).speedMps === 0);
    expect(atRest.length * TICK_SECONDS).toBeGreaterThan(60);
    const first = atRest[0] as Frame;
    const last = atRest[atRest.length - 1] as Frame;
    for (const id of bots) {
      expect(at(last, id).distanceM - at(first, id).distanceM).toBeLessThan(DRAFT_REACH_METRES);
    }
  });

  it('leaves the rider’s physics alone: they roll to rest on their own physics, at the draft handed back', () => {
    const { frames } = ride();
    const own = groupRidePhysics(RIDER_MASS_KILOGRAMS);
    const from = frames.findIndex((frame) => frame.atMs === STOP_FROM * 1_000);
    const to = frames.findIndex((frame) => frame.atMs === STOP_TO * 1_000);
    for (let index = from; index < to; index += 1) {
      const frame = frames[index] as Frame;
      const was = at(frame, YOU);
      const rolled = own.advance(
        was,
        0,
        gradeAt(CREST, was.distanceM),
        TICK_SECONDS,
        frame.draft[YOU] as number,
      );
      expect(at(frames[index + 1] as Frame, YOU)).toEqual(rolled);
    }
  });
});

describe('a gapped rider is given a wheel, and the rest of the line rides on (criterion 4)', () => {
  /** The stated time, seconds: from the rider gapping to the sweep sitting in the wheel band ahead of them. */
  const SWEEP_SECONDS = 25;
  // At the back of the line, 2 km/h under their speed from 5 s: off the wheel, and slowly out toward the reach.
  const ride = ridden(() =>
    rideGroup({
      course: FLAT,
      targetKmh: TARGET_KMH,
      line: RIDER_LAST,
      seconds: 60,
      rider: { slow: { fromSeconds: 5, toSeconds: 60, kmh: 2 } },
    }),
  );
  const gapped = (): readonly Frame[] =>
    ride().frames.filter((frame) => standing(frame) === 'gapped');

  it('makes exactly one bot the sweep, the last bot, while the rider is gapped and never otherwise', () => {
    expect(gapped().length * TICK_SECONDS).toBeGreaterThan(15);
    for (const frame of ride().frames) {
      expect(sweepOf(frame)).toBe(standing(frame) === 'with' ? null : 'b5');
      // The last bot of the line ahead of them, whoever is on the front by then.
      if (sweepOf(frame) !== null) expect(aheadOf(frame)[aheadOf(frame).length - 1]).toBe('b5');
    }
    expect(gapped().every((frame) => frame.roles[YOU] === 'gapped')).toBe(true);
  });

  it('has the sweep inside the wheel band ahead of the rider within the stated time, and keeps it there', () => {
    const from = (gapped()[0] as Frame).atMs;
    const settled = gapped().filter((frame) => frame.atMs >= from + SWEEP_SECONDS * 1_000);
    expect(settled.length).toBeGreaterThan(40);
    for (const frame of settled) {
      const gap = groupWheelGapM(at(frame, 'b5').distanceM, at(frame, YOU).distanceM);
      expect(gap).toBeGreaterThanOrEqual(BOT_TACTIC_WHEEL_NEAREST_METRES);
      // Since #3498 (the owner's ruling of 2026-11-30) the sweep offers a
      // rider on its wheel a tow, and sits again once they do not keep up:
      // the gap opens to the band's edge, and over it by no more than the
      // draft's level in a tick.
      expect(gap).toBeLessThanOrEqual(BOT_TACTIC_WHEEL_FURTHEST_METRES + LEVEL_METRES);
    }
    // It dropped back to them: before that it was on b4's wheel, more than the gap away.
    expect(
      at(gapped()[0] as Frame, 'b5').distanceM - at(gapped()[0] as Frame, YOU).distanceM,
    ).toBeGreaterThan(5);
  });

  it('does not ease the rest of the line: the plan’s speed, the plan’s power on the front, every wheel held', () => {
    const { frames, plan } = ride();
    let ledger: GroupLedger = { ridingSeconds: 0 };
    let checked = 0;
    frames.forEach((frame, index) => {
      // #3593: a gap that keeps opening for 5 s eases the line. While it does not, nothing does.
      if (
        standing(frame) === 'gapped' &&
        hold(frame) === null &&
        !eased(frame) &&
        frame.tick.state.easeShare === 1
      ) {
        const front = frontAt(frames, index);
        expect(frame.groupSpeedMps).toBe(plan.speedNowAt(at(frame, front).distanceM));
        if (front === frame.order[0] && frame.aside === null) {
          expect(frame.rode[front]?.powerWatts).toBe(
            plan.powerAt(at(frame, front).distanceM, ledger),
          );
          checked += 1;
        }
        for (const id of ['b2', 'b3', 'b4']) {
          const seat = frame.order.indexOf(id);
          if (seat < 1) continue;
          const gap = groupWheelGapM(
            at(frame, frame.order[seat - 1] as string).distanceM,
            at(frame, id).distanceM,
          );
          expect(gap).toBeLessThanOrEqual(BOT_TACTIC_WHEEL_FURTHEST_METRES);
        }
      }
      ledger = frame.tick.state.ledger;
    });
    expect(checked).toBeGreaterThan(10);
  });
});

describe.each([1.5, 2, 4])(
  'a rider who follows %s m behind the wheel has the group back at the plan’s speed after one wait',
  (gapM) => {
    /** The stated recovery time, seconds: from the wait's end to the line at the plan's speed for good. */
    const RECOVERY_SECONDS = 360;
    // The one-off gap of `oneGap`, by a rider who then follows at a human distance, inside the 5 m band.
    const ride = ridden(() =>
      rideGroup({
        course: FLAT,
        targetKmh: TARGET_KMH,
        line: RIDER_LAST,
        seconds: 480,
        bendRadiusM: 20,
        rider: { gapM, slow: { fromSeconds: 5, toSeconds: 50, kmh: 8 } },
      }),
    );
    const released = (): number => {
      const { frames } = ride();
      const began = frames.findIndex((frame) => hold(frame) !== null);
      return frames.findIndex((frame, index) => index > began && hold(frame) === null);
    };

    it('follows at that gap, with the line, once the one wait is over', () => {
      const { frames } = ride();
      expect(holdsBegun(frames)).toBe(1);
      const after = frames.slice(released() + 30 / TICK_SECONDS);
      for (const frame of after) {
        expect(standing(frame)).toBe('with');
        expect(Math.abs(behindLine(frame) - gapM)).toBeLessThan(0.25);
      }
    });

    it('never has the remembered pace fall while they keep up, and rides the plan again within the recovery time', () => {
      const { frames, plan } = ride();
      const from = released();
      const asked = windowsOf(frames.slice(from)).map((frame) => frame.groupSpeedMps);
      // A minute after the wait the rider has settled at their gap. From there the
      // asked speed is higher every half minute: the pace does not feed on itself.
      for (let second = 60; second + 30 < asked.length; second += 30) {
        expect(asked[second + 30] as number).toBeGreaterThanOrEqual(asked[second] as number);
      }
      // 1 % of the plan's speed a minute (#3593): 0.08 m/s at 30 km/h.
      expect(asked[120] as number).toBeGreaterThan((asked[60] as number) + 0.05);
      const end = frames.slice(from + RECOVERY_SECONDS / TICK_SECONDS);
      expect(end.length * TICK_SECONDS).toBeGreaterThan(30);
      for (const frame of end) {
        expect(eased(frame)).toBe(false);
        expect(frame.groupSpeedMps).toBe(plan.speedNowAt(at(frame, 'b1').distanceM));
        expect(at(frame, 'b1').speedMps).toBeGreaterThan(0.98 * frame.groupSpeedMps);
      }
    });
  },
);

describe('over the crest with the rider 15 s behind, the line regroups and settles (criterion 5)', () => {
  // The fixture's climb tops out at 4 500 m. The line forms up with its front
  // just over the top and the rider 15 s back down the climb at the group's
  // speed, riding to get back on: the scripted rider who holds a wheel. The
  // rider's seat is last, five places of 2.4 m behind the front (#3633): the
  // front forms up 12 m on, at 4 499 m.
  const FROM_M = 4_487;
  const ride = ridden(() => {
    const climbing = groupRidePhysics().frontSpeed(200, 8);
    return rideGroup({
      course: HILLY,
      targetKmh: TARGET_KMH,
      line: RIDER_LAST,
      fromM: FROM_M,
      seconds: 120,
      // 15 s of open road behind the wheel of b4, the line's last but the sweep.
      rider: {
        start: {
          distanceM: FROM_M + GROUP_LINE_SPACING_METRES - 15 * climbing,
          speedMps: climbing,
        },
      },
    });
  });
  const windows = (): readonly Frame[] => windowsOf(ride().frames);
  /** The first window with the rider inside the reach. */
  const inside = (): number =>
    windows().findIndex((frame) => behindLine(frame) <= DRAFT_REACH_METRES);

  it('is regrouping from the first window: the front over the top, the rider 15 s behind and beyond the reach', () => {
    const first = windows()[0] as Frame;
    expect(at(first, 'b1').distanceM).toBeGreaterThan(4_496);
    expect(at(first, 'b1').distanceM).toBeLessThan(4_500);
    expect(behindLine(first) / at(first, YOU).speedMps).toBeGreaterThan(14.5);
    expect(behindLine(first)).toBeGreaterThan(DRAFT_REACH_METRES);
    expect(first.phase).toBe('regrouping');
    expect(first.roles[YOU]).toBe('off-the-back');
  });

  it('stays regrouping until the rider is inside the reach, then eased for the settle time, then steady', () => {
    expect(inside()).toBeGreaterThan(5);
    const settle = NO_DROP_SETTLE_MS / 1_000;
    windows()
      .slice(0, inside() + settle)
      .forEach((frame) => {
        expect(frame.phase).toBe('regrouping');
        // Eased: far under the plan's speed on that road, and under the rider's own.
        // 82 % since #3633: the reach reads open road, so the rider is inside it
        // 1.75 m sooner, and the last eased window is one where the line has come
        // most of the way back up, 80.2 % of the plan's speed.
        const planned: number = ride().plan.speedNowAt(at(frame, 'b1').distanceM);
        expect(frame.groupSpeedMps).toBeLessThan(0.82 * planned);
        expect(frame.groupSpeedMps).toBeLessThan(at(frame, YOU).speedMps);
      });
    const after = windows()[inside() + settle] as Frame;
    expect(after.phase).toBe('steady');
    expect(hold(after)).toBeNull();
    // Released to the rider's pace, which the regroup seeded, and no further wait.
    expect(after.groupSpeedMps).toBeLessThanOrEqual(
      ride().plan.speedNowAt(at(after, 'b1').distanceM),
    );
    expect(
      windows()
        .slice(inside() + settle)
        .every((frame) => hold(frame) === null),
    ).toBe(true);
  });
});

describe('a rider who rides off the front is not chased (criterion 6)', () => {
  // They start 4.7 m up the road of the front bot, formed up 4.8 m on from the
  // rider's seat (#3633), clear of the line, and ride
  // away from it. Since #3498 a rider in the line who rides past the front has
  // the front (their seat follows the road), and the line follows its front:
  // whether it follows a rider who surges there is #3499's, not this rule's.
  const ride = ridden(() =>
    rideGroup({
      course: FLAT,
      targetKmh: TARGET_KMH,
      seconds: 60,
      rider: { watts: 420, start: { distanceM: 9.5, speedMps: TARGET_KMH / 3.6 } },
    }),
  );
  const offFront = (): readonly { readonly frame: Frame; readonly index: number }[] =>
    ride()
      .frames.map((frame, index) => ({ frame, index }))
      .filter(({ frame }) => frame.roles[YOU] === 'off-the-front');

  it('names the rider off the front, and never holds the line for them', () => {
    expect(offFront().length * TICK_SECONDS).toBeGreaterThan(30);
    for (const { frame } of offFront()) {
      expect(at(frame, YOU).distanceM).toBeGreaterThan(
        at(frame, frame.order[0] as string).distanceM,
      );
      expect(hold(frame)).toBeNull();
      expect(sweepOf(frame)).toBeNull();
    }
  });

  it('rides the front at the plan’s power, to the watt, wherever the rider gives it no shelter, and never over it', () => {
    const { frames, plan } = ride();
    let exact = 0;
    let sheltered = 0;
    for (const { frame, index } of offFront()) {
      const front = frontAt(frames, index);
      if (front !== frame.order[0] || frame.aside !== null) continue;
      const ledger = (frames[index - 1] as Frame).tick.state.ledger;
      const planned: number = plan.powerAt(at(frame, front).distanceM, ledger);
      const rode = frame.rode[front]?.powerWatts as number;
      if (
        groupWheelGapM(at(frame, YOU).distanceM, at(frame, front).distanceM) > DRAFT_REACH_METRES
      ) {
        expect(rode).toBe(planned);
        exact += 1;
      } else {
        expect(rode).toBeLessThanOrEqual(planned);
        sheltered += 1;
      }
    }
    expect(exact).toBeGreaterThan(40);
    expect(sheltered).toBeGreaterThan(4);
  });

  it('sends no bot up the road after them: the line closes up on its own wheels at the group’s speed', () => {
    const { frames } = ride();
    const last = frames[frames.length - 1] as Frame;
    expect(at(last, YOU).distanceM - at(last, last.order[0] as string).distanceM).toBeGreaterThan(
      60,
    );
    const late = offFront().filter(({ frame }) => frame.atMs >= 30_000);
    expect(late.length).toBeGreaterThan(60);
    for (const { frame } of late) {
      const line = frame.order.filter((id) => id !== YOU);
      for (const id of line) {
        expect(at(frame, id).speedMps).toBeLessThan(frame.groupSpeedMps + 0.5);
      }
      line.slice(1).forEach((id, seat) => {
        const gap = groupWheelGapM(
          at(frame, line[seat] as string).distanceM,
          at(frame, id).distanceM,
        );
        expect(gap).toBeLessThanOrEqual(BOT_TACTIC_WHEEL_FURTHEST_METRES);
      });
    }
  });
});

describe('a rider who attacks from inside the line is not chased (Q11, since #3499 after its dwell)', () => {
  // The default start is 1.7 m up the road, inside the line. Since #3498 their
  // seat follows the road, so the bot on their wheel follows the wheel rule.
  // Since #3499 it holds the group's speed once the rider has surged for the
  // dwell (`ROTATION_FADE_DWELL_MS`, 5 s), so the chase ends: measured at the
  // 420 W here, the fastest bot up to 1.96 m/s over the group's speed (37.1 km/h) and back
  // within half a metre per second of it by 14.5 s; without #3499's hold, up
  // to 3.43 m/s over (42.4 km/h) until 33.5 s.
  const attack = ridden(() =>
    rideGroup({ course: FLAT, targetKmh: TARGET_KMH, seconds: 60, rider: { watts: 420 } }),
  );

  it('keeps every bot within half a metre per second of the group’s speed from 20 s on', () => {
    const late = attack().frames.filter((frame) => frame.atMs >= 20_000);
    expect(late.length).toBeGreaterThan(100);
    for (const frame of late) {
      for (const id of frame.order.filter((member) => member !== YOU)) {
        expect(at(frame, id).speedMps).toBeLessThan(frame.groupSpeedMps + 0.5);
      }
    }
  });

  // Still red: inside the dwell the bot on the rider's wheel follows them,
  // as #3499's ruling has it. `it.fails` passes while that holds.
  it.fails('keeps every bot within half a metre per second of the group’s speed', () => {
    for (const frame of attack().frames) {
      for (const id of frame.order.filter((member) => member !== YOU)) {
        expect(at(frame, id).speedMps).toBeLessThan(frame.groupSpeedMps + 0.5);
      }
    }
  });
});

describe('the rider’s simulated speed is unchanged by the rule (criterion 7)', () => {
  const WATTS = 150;
  const script = {
    course: FLAT,
    targetKmh: TARGET_KMH,
    line: RIDER_LAST,
    seconds: 120,
    rider: { watts: WATTS, start: { distanceM: -150, speedMps: 6 } },
  };
  const on = ridden(() => rideGroup(script));
  const off = ridden(() => rideGroup({ ...script, noDrop: false }));
  const own = groupRidePhysics(RIDER_MASS_KILOGRAMS);
  const speeds = (ride: GroupRide): readonly number[] =>
    ride.frames.map((frame) => at(frame, YOU).speedMps);

  it('gives identical speed samples with the rule on and off wherever the rider is beyond the reach', () => {
    // With the rule off the group rides away and the rider is alone for the whole ride.
    expect(off().frames.every((frame) => frame.draft[YOU] === 1)).toBe(true);
    // With it on the group comes back for them: until it is inside the reach, the same samples to the bit.
    const reached = on().frames.findIndex((frame) => (frame.draft[YOU] as number) < 1);
    expect(reached).toBeGreaterThan(40);
    expect(reached).toBeLessThan(on().frames.length - 100);
    expect(speeds(on()).slice(0, reached + 1)).toEqual(speeds(off()).slice(0, reached + 1));
    // And the rule did act in that time: the two groups are in different places.
    const frame = on().frames[reached] as Frame;
    expect(at(frame, 'b5').distanceM).toBeLessThan(
      at(off().frames[reached] as Frame, 'b5').distanceM - 20,
    );
    expect(on().frames.some((each) => hold(each) === 'waiting')).toBe(true);
  });

  it('differs elsewhere only through the draft factor: their own power, mass and grade at the factor handed back', () => {
    for (const ride of [on(), off()]) {
      let rider = at(ride.frames[0] as Frame, YOU);
      const alone = ride.frames.map((frame) => {
        const speed = rider.speedMps;
        rider = own.advance(
          rider,
          WATTS,
          gradeAt(FLAT, rider.distanceM),
          TICK_SECONDS,
          frame.draft[YOU] as number,
        );
        return speed;
      });
      expect(speeds(ride)).toEqual(alone);
    }
    expect(speeds(on())).not.toEqual(speeds(off()));
  });

  it('hands the rider the draft model’s own factor for the odometers, held or not', () => {
    const ids = RIDER_LAST.map((member) => member.id);
    let held = 0;
    for (const frame of on().frames) {
      // Through the group ride's wrapper (#3633), with whoever is aside.
      const aside = frame.tick.state.rotation.aside;
      const factors = groupDraftFactors(
        fieldDraftFactors,
        ids.map((id) => at(frame, id).distanceM),
        aside === null ? null : ids.indexOf(aside),
      );
      expect(frame.draft[YOU]).toBe(factors[ids.indexOf(YOU)]);
      if (hold(frame) !== null || sweepOf(frame) !== null) held += 1;
    }
    expect(held).toBeGreaterThan(100);
  });
});

describe('a wait for a rider who is riding is booked, and made up on level road (criterion 8, reversed by #3593)', () => {
  /** How late the ledger has the group as `frames[index]` ends, seconds. */
  const lateAfter = (ride: GroupRide, index: number): number => {
    const frame = ride.frames[index] as Frame;
    const next = ride.frames[index + 1] as Frame;
    return (
      frame.tick.state.ledger.ridingSeconds -
      ride.plan.plannedSecondsAt(at(next, frame.order[0] as string).distanceM)
    );
  };

  // One wait and no pull change (a tight bend holds every change), so b1 is
  // on the front before the wait and after it with nobody ahead to shelter it.
  const oneWait = oneGap;

  it('has the group late by the time the wait cost, where until #3593 none of it was riding time', () => {
    const ride = oneWait();
    const { frames } = ride;
    expect(frames.every((frame) => frame.order[0] === 'b1' && frame.aside === null)).toBe(true);
    const began = frames.findIndex((frame) => hold(frame) !== null);
    const released = frames.findIndex((frame, index) => index > began && hold(frame) === null);
    const lateBefore = lateAfter(ride, began - 1);
    const lateReleased = lateAfter(ride, released);
    // The owner's ruling of 2026-12-01 (ADR 0101's Amendments): booked, so it can be made up.
    expect(lateReleased - lateBefore).toBeGreaterThan(5);
    // Every tick of the hold was booked whole.
    const booked =
      (frames[released - 1] as Frame).tick.state.ledger.ridingSeconds -
      (frames[began - 1] as Frame).tick.state.ledger.ridingSeconds;
    expect(booked).toBeCloseTo((released - began) * TICK_SECONDS, 6);
  });

  it('makes none of it up while the pace is cut for the rider: that is their ride', () => {
    const { frames } = oneWait();
    const share = (frame: Frame): number => frame.tick.state.noDrop.paceShare ?? 1;
    const cut = frames.filter((frame) => hold(frame) === null && share(frame) < 1);
    expect(cut.length * TICK_SECONDS).toBeGreaterThan(60);
    for (const frame of cut) expect(frame.tick.state.makeUpShare).toBe(0);
  });
});

describe('deterministic for a seed (criterion 9)', () => {
  const script = {
    course: RISE,
    targetKmh: TARGET_KMH,
    seconds: 120,
    seed: 11,
    rider: { share: 0.4 },
  };
  const rides = ridden(() => rideGroup(script));
  const again = ridden(() => rideGroup(script));

  it('rides the same ride twice from one seed, hold for hold and metre for metre', () => {
    expect(again().state).toEqual(rides().state);
    expect(again().frames.map((frame) => frame.tick.state.noDrop)).toEqual(
      rides().frames.map((frame) => frame.tick.state.noDrop),
    );
    expect(rides().frames.some((frame) => hold(frame) !== null)).toBe(true);
    expect(rides().frames.some((frame) => sweepOf(frame) !== null)).toBe(true);
  });
});

/** A seeded draw in [0, 1): mulberry32, so a wandering rider rides the same every run. */
function draws(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** A gap that swings `swingM` either side of `centreM` and back every `periodS`. */
const swung =
  (centreM: number, swingM: number, periodS: number) =>
  (seconds: number): number =>
    centreM + swingM * Math.sin((2 * Math.PI * seconds) / periodS);

/** A gap that walks at random about `centreM`, a step a second, never more than `swingM` from it. */
function walked(centreM: number, swingM: number, seed: number): (seconds: number) => number {
  const draw = draws(seed);
  const steps: number[] = [];
  let off = 0;
  for (let second = 0; second < 1_000; second += 1) {
    off = Math.max(-swingM, Math.min(swingM, off + (draw() - 0.5) * swingM * 0.5));
    steps.push(centreM + off);
  }
  return (seconds) => steps[Math.floor(seconds)] as number;
}

describe.each([
  { name: '1 m ± 0.3 m, swung over 30 s', gapM: swung(1, 0.3, 30) },
  { name: '2 m ± 0.6 m, swung over 45 s', gapM: swung(2, 0.6, 45) },
  { name: '3 m ± 0.9 m, swung over 60 s', gapM: swung(3, 0.9, 60) },
  { name: '1 m ± 0.3 m, a random walk (seed 1)', gapM: walked(1, 0.3, 1) },
  { name: '2 m ± 0.6 m, a random walk (seed 2)', gapM: walked(2, 0.6, 2) },
  { name: '3 m ± 0.9 m, a random walk (seed 3)', gapM: walked(3, 0.9, 3) },
])(
  'a rider whose gap wanders $name behind the wheel has the group back at the plan’s speed after one wait',
  ({ gapM }) => {
    const RECOVERY_SECONDS = 360;
    // The one-off gap of `oneGap`, then a gap that grows in about half the
    // windows: a rider who keeps up, though never to the centimetre.
    const ride = ridden(() =>
      rideGroup({
        course: FLAT,
        targetKmh: TARGET_KMH,
        line: RIDER_LAST,
        seconds: 600,
        bendRadiusM: 20,
        rider: {
          gapM: (seconds) => (seconds < 50 ? 2 : gapM(seconds)),
          slow: { fromSeconds: 5, toSeconds: 50, kmh: 8 },
        },
      }),
    );
    const released = (): number => {
      const { frames } = ride();
      const began = frames.findIndex((frame) => hold(frame) !== null);
      return frames.findIndex((frame, index) => index > began && hold(frame) === null);
    };

    it('keeps up after the one wait, and the remembered pace never falls', () => {
      const { frames } = ride();
      expect(holdsBegun(frames)).toBe(1);
      const after = windowsOf(frames.slice(released()));
      let pace = 0;
      for (const frame of after) {
        expect(standing(frame)).toBe('with');
        const now = frame.tick.state.noDrop.paceShare as number;
        expect(now).toBeGreaterThanOrEqual(pace);
        pace = now;
      }
    });

    it('rides the plan again within the recovery time, but for what the line gives back as the gap swings out', () => {
      const { frames, plan } = ride();
      const end = frames.slice(released() + RECOVERY_SECONDS / TICK_SECONDS);
      expect(end.length * TICK_SECONDS).toBeGreaterThan(30);
      for (const frame of end) {
        expect(frame.groupSpeedMps).toBeGreaterThan(
          0.99 * plan.speedNowAt(at(frame, 'b1').distanceM),
        );
      }
    });
  },
);

describe('a rider whose gap grows slowly inside the wheel band is left alone (#3593)', () => {
  // The one-off gap, then 1 m behind the wheel until 300 s, then 3 cm further
  // back every second: 4.6 m at 420 s, still with the line.
  const GROWS_FROM = 300;
  const ride = ridden(() =>
    rideGroup({
      course: FLAT,
      targetKmh: TARGET_KMH,
      line: RIDER_LAST,
      seconds: 420,
      bendRadiusM: 20,
      rider: {
        gapM: (seconds) =>
          seconds < 50 ? 2 : seconds < GROWS_FROM ? 1 : 1 + 0.03 * (seconds - GROWS_FROM),
        slow: { fromSeconds: 5, toSeconds: 50, kmh: 8 },
      },
    }),
  );

  it('with the line throughout, and the pace is left alone: inside the wheel band nothing eases it (#3593)', () => {
    const { frames } = ride();
    const growing = frames.slice(GROWS_FROM / TICK_SECONDS);
    const pace = (frame: Frame): number => frame.tick.state.noDrop.paceShare ?? 1;
    for (const frame of growing) {
      expect(standing(frame)).toBe('with');
      expect(hold(frame)).toBeNull();
    }
    // The owner's ruling of 2026-12-01: only past 15 m, or opening for 5 s off the
    // wheel, does the line ease. The share only comes back, as it does on a wheel.
    growing.forEach((frame, index) => {
      if (index > 0) expect(pace(frame)).toBeGreaterThanOrEqual(pace(growing[index - 1] as Frame));
    });
  });
});

describe('a ride that stalls', () => {
  it('throws, naming where the front is, in place of hanging the suite', () => {
    // A rider stopped in the line from the start: the no-drop line stands still with them.
    expect(() =>
      rideGroup({
        course: courseOf([[1_000, 0]]),
        targetKmh: TARGET_KMH,
        line: RIDER_LAST,
        rider: { stop: { fromSeconds: 0, toSeconds: Number.POSITIVE_INFINITY } },
      }),
    ).toThrow(
      /^the ride stalled: after 1200 s, ten times the plan's time, the front is at \d+\.\d m of 1000 m$/,
    );
  });
});
