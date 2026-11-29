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
  NO_DROP_FULL_EASE_SECONDS,
  NO_DROP_GAPPED_METRES,
  NO_DROP_REACH_METRES,
  NO_DROP_SETTLE_MS,
  type GroupLedger,
  type MemberView,
} from '@onyourleft/domain';
import { courseOf, FLAT_COURSE, HILLY_COURSE } from '@onyourleft/domain/group-ride-testing';

import { DRAFT_REACH_METRES, fieldDraftFactors } from './draft';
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

/** How far the rider is behind the line, metres: see the file comment. Under zero, ahead of it. */
function behindLine(frame: Frame): number {
  const ahead = aheadOf(frame);
  const line = ahead.length > 1 ? ahead.filter((id) => id !== sweepOf(frame)) : ahead;
  const tail = line[line.length - 1];
  return tail === undefined ? 0 : at(frame, tail).distanceM - at(frame, YOU).distanceM;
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
    // And they were dropped: the line waited once, and paced them from then on.
    expect(holdsBegun(ride().frames)).toBeGreaterThanOrEqual(1);
    expect(holdsBegun(ride().frames)).toBeLessThanOrEqual(2);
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
    // With them all the way up it: on a wheel, not waited for again and again.
    expect(climbing.filter((frame) => standing(frame) === 'with').length).toBeGreaterThan(
      0.9 * climbing.length,
    );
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
    expect(standing(last)).toBe('with');
    expect(hold(last)).toBeNull();
    expect(behindLine(last)).toBeLessThan(NO_DROP_GAPPED_METRES);
    expect(last.roles[YOU]).not.toBe('gapped');
  });

  it('has no repeating ride-away-and-wait cycle: one wait, then the line rides the rider’s pace', () => {
    const { frames } = ride();
    expect(waitsBegun(frames)).toBe(1);
    const after = frames.slice(afterFirstWait());
    expect(after.length * TICK_SECONDS).toBeGreaterThan(500);
    // Never beyond the reach again, and never waited for again. Over the top
    // of the rise the line may regroup (D-4.3) for a rider just outside the
    // wheel band, as the paced line has them there on the climb: that is not
    // a ride away, and it begins with them inside the reach.
    expect(longestBeyondReach(after)).toBe(0);
    expect(after.every((frame) => hold(frame) !== 'waiting')).toBe(true);
    const regrouped = after.filter((frame) => hold(frame) === 'regrouping');
    expect(regrouped.every((frame) => behindLine(frame) < NO_DROP_REACH_METRES)).toBe(true);
    expect(regrouped.length * TICK_SECONDS).toBeLessThan(NO_DROP_SETTLE_MS / 1_000 + 5);
    // On a wheel for the ride: with the line in more than 85 % of it, a minute after the wait.
    const settled = after.slice(60 / TICK_SECONDS);
    expect(settled.filter((frame) => standing(frame) === 'with').length).toBeGreaterThan(
      0.85 * settled.length,
    );
    // Paced, not at the plan's speed: the line is asked for less than the plan nearly all of it.
    expect(settled.filter(eased).length).toBeGreaterThan(0.85 * settled.length);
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
    expect(slow.length).toBeGreaterThan(0.9 * rising.length);
    expect(rising.filter((frame) => standing(frame) === 'with').length).toBeGreaterThan(
      0.9 * rising.length,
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
    const waiting = frames.filter(
      (frame) => hold(frame) === 'waiting' && frame.tick.state.noDrop.paceShare !== null,
    );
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
    for (const frame of end) {
      expect(eased(frame)).toBe(false);
      expect(frame.groupSpeedMps).toBe(plan.speedNowAt(at(frame, 'b1').distanceM));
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
    expect(at(last, YOU).speedMps).toBeGreaterThan(0.95 * last.groupSpeedMps);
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
      const gap = at(frame, 'b5').distanceM - at(frame, YOU).distanceM;
      expect(gap).toBeGreaterThanOrEqual(BOT_TACTIC_WHEEL_NEAREST_METRES);
      expect(gap).toBeLessThanOrEqual(BOT_TACTIC_WHEEL_FURTHEST_METRES);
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
      if (standing(frame) === 'gapped') {
        expect(hold(frame)).toBeNull();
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
          const gap =
            at(frame, frame.order[seat - 1] as string).distanceM - at(frame, id).distanceM;
          expect(gap).toBeLessThanOrEqual(BOT_TACTIC_WHEEL_FURTHEST_METRES);
        }
      }
      ledger = frame.tick.state.ledger;
    });
    expect(checked).toBeGreaterThan(20);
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
      expect(asked[120] as number).toBeGreaterThan((asked[60] as number) + 0.1);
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
  // speed, riding to get back on: the scripted rider who holds a wheel.
  const FROM_M = 4_496;
  const ride = ridden(() => {
    const climbing = groupRidePhysics().frontSpeed(200, 8);
    return rideGroup({
      course: HILLY,
      targetKmh: TARGET_KMH,
      line: RIDER_LAST,
      fromM: FROM_M,
      seconds: 120,
      rider: { start: { distanceM: FROM_M - 15 * climbing, speedMps: climbing } },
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
        const planned: number = ride().plan.speedNowAt(at(frame, 'b1').distanceM);
        expect(frame.groupSpeedMps).toBeLessThan(0.8 * planned);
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
  const ride = ridden(() =>
    rideGroup({ course: FLAT, targetKmh: TARGET_KMH, seconds: 60, rider: { watts: 420 } }),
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
      if (at(frame, YOU).distanceM - at(frame, front).distanceM > DRAFT_REACH_METRES) {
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
        const gap = at(frame, line[seat] as string).distanceM - at(frame, id).distanceM;
        expect(gap).toBeLessThanOrEqual(BOT_TACTIC_WHEEL_FURTHEST_METRES);
      });
    }
  });
});

describe('a rider who rides off the front for good is not chased, and the line rotates without them (#3441, D-3.8)', () => {
  // From the last wheel, the usual place, at 300 W: about 37 km/h against the line's 30.
  const ride = ridden(() =>
    rideGroup({
      course: FLAT,
      targetKmh: TARGET_KMH,
      line: RIDER_LAST,
      seconds: 600,
      rider: { watts: 300 },
    }),
  );
  const offFront = (): readonly Frame[] =>
    windowsOf(ride().frames).filter((frame) => standing(frame) === 'off-the-front');

  it('keeps every bot inside the wheel band of the bot ahead of it in the line, the rider not counted, and none up the road', () => {
    expect(offFront().length).toBeGreaterThan(500);
    for (const frame of offFront()) {
      const line = frame.order.filter((id) => id !== YOU);
      line.slice(1).forEach((id, seat) => {
        const gap = at(frame, line[seat] as string).distanceM - at(frame, id).distanceM;
        expect(gap).toBeLessThanOrEqual(BOT_TACTIC_WHEEL_FURTHEST_METRES);
      });
      // Nobody, the member aside included, leaves the line toward the rider.
      const frontM = at(frame, line[0] as string).distanceM;
      for (const id of Object.keys(frame.rode)) {
        expect(at(frame, id).distanceM).toBeLessThanOrEqual(
          frontM + BOT_TACTIC_WHEEL_FURTHEST_METRES,
        );
      }
    }
  });

  it('goes on rotating among the bots: every change ends, each in a few seconds', () => {
    const frames = offFront();
    const ended = frames.filter(
      (frame, index) =>
        index > 0 && frame.phase === 'steady' && frames[index - 1]?.phase === 'latching',
    );
    expect(ended.length).toBeGreaterThanOrEqual(12);
    let run = 0;
    for (const frame of frames) {
      run = frame.phase === 'changing' || frame.phase === 'latching' ? run + 1 : 0;
      expect(run).toBeLessThanOrEqual(15);
    }
    // And the rider stays last: no bot is seated behind a rider up the road.
    for (const frame of frames) expect(frame.order[frame.order.length - 1]).toBe(YOU);
  });
});

describe('a rider back from off the front takes their seat at the back when the line comes back to them (#3441)', () => {
  // Two minutes at 300 W from the last wheel, then easing until the line is back.
  const ride = ridden(() =>
    rideGroup({
      course: FLAT,
      targetKmh: TARGET_KMH,
      line: RIDER_LAST,
      seconds: 900,
      rider: { attack: { fromSeconds: 60, toSeconds: 180, watts: 300 } },
    }),
  );

  it('is last in the line once it has passed them, a bot latches on behind them, and they come round to the front', () => {
    const frames = windowsOf(ride().frames);
    const back = frames.findLastIndex((frame) => standing(frame) === 'off-the-front') + 1;
    expect(back).toBeGreaterThan(180);
    const after = frames.slice(back);
    // The line came back to them: on its last wheel, with the line, never waited for.
    expect(after[0]?.order[after[0].order.length - 1]).toBe(YOU);
    expect(after.every((frame) => hold(frame) === null)).toBe(true);
    // A bot pulls off and is seated behind them: they are the last wheel, not passed by.
    const behind = after.findIndex((frame) => frame.order.indexOf(YOU) < frame.order.length - 1);
    expect(behind).toBeGreaterThan(0);
    expect(after.slice(behind).some((frame) => frame.roles[YOU] === 'on-front')).toBe(true);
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
      const factors = fieldDraftFactors(ids.map((id) => at(frame, id).distanceM));
      expect(frame.draft[YOU]).toBe(factors[ids.indexOf(YOU)]);
      if (hold(frame) !== null || sweepOf(frame) !== null) held += 1;
    }
    expect(held).toBeGreaterThan(100);
  });
});

describe('the eased pace is the rider’s ride: none of it is chased back (criterion 8)', () => {
  /** How late the ledger has the group as `frames[index]` ends, seconds. */
  const lateAfter = (ride: GroupRide, index: number): number => {
    const frame = ride.frames[index] as Frame;
    const next = ride.frames[index + 1] as Frame;
    return (
      frame.tick.state.ledger.ridingSeconds -
      ride.plan.plannedSecondsAt(at(next, frame.order[0] as string).distanceM)
    );
  };

  it('never has the ledger late for a dropped rider: minutes at the rider’s pace, and under 2 s of them booked', () => {
    const ride = quarter();
    const { frames } = ride;
    let latest = -Infinity;
    for (let index = 0; index + 1 < frames.length; index += 1) {
      latest = Math.max(latest, lateAfter(ride, index));
    }
    // 20 s late is the ledger's whole 5 % band.
    expect(latest).toBeLessThan(2);
    // The ride took minutes longer than the plan's time for that road, and none of that is riding time.
    const elapsed = frames.length * TICK_SECONDS;
    const planned = ride.plan.plannedSecondsAt(
      at(frames[frames.length - 1] as Frame, 'b3').distanceM,
    );
    expect(elapsed - planned).toBeGreaterThan(250);
    expect(ride.state.ledger.ridingSeconds).toBeLessThan(planned + 2);
    expect(ride.state.ledger.ridingSeconds).toBeGreaterThan(planned - 5);
  });

  // One wait and no pull change (a tight bend holds every change), so b1 is
  // on the front before the wait and after it with nobody ahead to shelter it.
  const oneWait = oneGap;

  it('rides the plan’s un-chased power once it rides the plan again: what #3298’s plan asks of a group as late as it was before', () => {
    const ride = oneWait();
    const { frames, plan } = ride;
    expect(frames.every((frame) => frame.order[0] === 'b1' && frame.aside === null)).toBe(true);
    const began = frames.findIndex(eased);
    const lateBefore = lateAfter(ride, began - 1);
    // The first tick booked as riding again, after the wait and the pacing.
    const resumed = frames.findIndex(
      (frame, index) => index > began && frame.tick.state.heldFromM === null,
    );
    expect((resumed - began) * TICK_SECONDS).toBeGreaterThan(60);
    // Exactly as late as before the rider was dropped, more than a minute on. The
    // last eased tick's road is booked as the next tick begins, so read it there.
    const lateResumed =
      (frames[resumed - 1] as Frame).tick.state.ledger.ridingSeconds -
      plan.plannedSecondsAt(at(frames[resumed - 1] as Frame, 'b1').distanceM);
    expect(lateResumed).toBeCloseTo(lateBefore, 6);
    const lead = at(frames[resumed] as Frame, 'b1').distanceM;
    const unchased: number = plan.powerAt(lead, {
      ridingSeconds: plan.plannedSecondsAt(lead) + lateBefore,
    });
    expect(frames[resumed]?.rode.b1?.powerWatts).toBeCloseTo(unchased, 6);
    // Chased, it would be the plan's power for a group late by all of that time.
    const lost =
      (resumed - began) * TICK_SECONDS -
      (plan.plannedSecondsAt(lead) -
        plan.plannedSecondsAt(at(frames[began] as Frame, 'b1').distanceM));
    expect(lost).toBeGreaterThan(20);
    const chased: number = plan.powerAt(lead, {
      ridingSeconds: plan.plannedSecondsAt(lead) + lateBefore + lost,
    });
    expect(chased).toBeGreaterThan(unchased + 5);
    // And it stays within a second of that for the rest of the ride.
    for (let index = resumed; index + 1 < frames.length; index += 1) {
      expect(Math.abs(lateAfter(ride, index) - lateBefore)).toBeLessThan(1);
    }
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

describe('a rider who really is losing ground inside the wheel band brings the remembered pace down', () => {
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

  it('with the line throughout, and the pace lower at the end than when the gap began to grow, and a tenth under its top', () => {
    const { frames } = ride();
    const growing = frames.slice(GROWS_FROM / TICK_SECONDS);
    const pace = (frame: Frame): number => frame.tick.state.noDrop.paceShare as number;
    for (const frame of growing) expect(standing(frame)).toBe('with');
    const last = pace(growing[growing.length - 1] as Frame);
    expect(last).toBeLessThan(pace(growing[0] as Frame));
    expect(last).toBeLessThan(Math.max(...growing.map(pace)) - 0.1);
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
