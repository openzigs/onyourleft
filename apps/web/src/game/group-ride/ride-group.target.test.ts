// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #3424, ADR 0101's amendment of 2026-12-09: the group's target changed during
 * the ride by *Slower* and *Faster*. A press asks the plan of the road left
 * (`groupRetargetWant`), solved off the ride's thread by the planner; a later
 * frame takes it (`takeGroupRetarget`). Here the planner's answer is solved
 * where the test says, so a case can hold it back for some frames as a worker
 * does. Every case reads the session the game reads: its plan, its ledger,
 * the strip and the kept fact.
 */

import { metresPerSecond, watts, type RouteProfile } from '@onyourleft/domain';
import { describe, expect, it } from 'vitest';

import { riderMassFor } from '../../athlete/mass';
import { rideConditionsFor } from '../rider';
import { circuitRoute, northRoute } from '../route-fixtures-testing';
import { GameSimulation } from '../simulation';

import { solveGroupPlanAnswer, type GroupPlanAnswer, type GroupPlanWant } from './plan-solve';
import {
  GROUP_BOT_CP_MARGIN,
  GROUP_BOT_CP_WATTS,
  GROUP_BOT_STRENGTH_SPREAD,
  groupLine,
  groupLineCapacity,
  groupRetargetWant,
  groupRideFact,
  groupRideStrip,
  groupRideTimed,
  groupTargetAfter,
  pressGroupPullOff,
  pressGroupTarget,
  retargetGroupSession,
  setGroupSitIn,
  startGroupRideSession,
  stepGroupRideSession,
  takeGroupRetarget,
  type GroupRideSession,
  type GroupRideSessionStep,
} from './ride-group';
import { GROUP_MAKEUP_FACTOR_CEILING } from '@onyourleft/domain';

const FLAT = northRoute(20_000, () => 0);
const THIRTY = 30 / 3.6;
const FRAME_MS = 250;
const kmh = (value: number): number => value / 3.6;

/** The planner, solving here and now, as it does where there is no worker. */
const solved = (want: GroupPlanWant): GroupPlanAnswer =>
  solveGroupPlanAnswer(want.course, want.targetSpeed, want);
/** The planner before the answer lands. */
const notYet = (): GroupPlanAnswer | undefined => undefined;

function started(
  options: {
    readonly profile?: RouteProfile;
    readonly target?: number;
    readonly riderDistance?: number;
    readonly bots?: number;
  } = {},
): GroupRideSession {
  const session = startGroupRideSession({
    choice: { targetSpeed: options.target ?? THIRTY, bots: options.bots ?? 5 },
    profile: options.profile ?? FLAT,
    riderDistance: options.riderDistance ?? 0,
    riderSpeed: options.riderDistance === undefined ? 0 : THIRTY,
    seed: 7,
  });
  if (session === undefined) throw new Error('the group did not start');
  return session;
}

/** What one frame handed the group: kept, so a replay hands the same. */
type FrameInput = Omit<GroupRideSessionStep, 'paused'>;

interface Ridden {
  readonly session: GroupRideSession;
  readonly frames: readonly FrameInput[];
}

/**
 * Ride `seconds` at `power` watts with the group, as `GameView`'s loop does:
 * before each frame's steps, `between` may press or take; then the steps.
 */
function ride(
  from: GroupRideSession,
  seconds: number,
  power: number,
  between: (session: GroupRideSession, second: number) => GroupRideSession = (session) => session,
): Ridden {
  const simulation = new GameSimulation({
    profile: from.road.course,
    conditions: rideConditionsFor(riderMassFor(undefined).mass, 'hoods'),
    soloDraft: { raced: true },
  });
  const frames: FrameInput[] = [];
  let session = from;
  for (let at = FRAME_MS; at <= seconds * 1_000; at += FRAME_MS) {
    session = between(session, (at - FRAME_MS) / 1_000);
    const { steps } = simulation.advanceTo(at, { power: watts(power), live: true, paired: true });
    const input: FrameInput = {
      ticks: steps,
      rider: { distanceM: simulation.state.ride.distance, speedMps: simulation.state.ride.speed },
      riderStopped: false,
    };
    frames.push(input);
    session = stepGroupRideSession(session, input);
    simulation.draftWith(session.riderDraft);
  }
  return { session, frames };
}

/** Press `change` once at `second`, and take the plan `frames` frames later. */
function pressAt(
  second: number,
  change: 'slower' | 'faster',
  frames = 0,
  units: 'metric' | 'imperial' = 'metric',
): (session: GroupRideSession, now: number) => GroupRideSession {
  return (session, now) => {
    let next = session;
    if (now === second) next = pressGroupTarget(next, change, units);
    if (now >= second + (frames * FRAME_MS) / 1_000) next = takeGroupRetarget(next, solved);
    return next;
  };
}

describe('a press of Slower or Faster — #3424', () => {
  it('moves the target one km/h, solved for the road left from the rider’s odometer, and taken at the next frame', () => {
    const before = ride(started(), 60, 220).session;
    const pressed = pressGroupTarget(before, 'faster', 'metric');
    // Asked of the planner, not yet ridden: the plan is the one the line had.
    expect(pressed.road.plan).toBe(before.road.plan);
    expect(pressed.state).toBe(before.state);
    const want = groupRetargetWant(pressed);
    expect(want?.targetSpeed).toBeCloseTo(kmh(31), 12);
    expect(want?.from).toBe(before.rider.distanceM);
    expect(want?.capacityWatts).toBe(before.capacityWatts);
    // The strip's *Group* field shows the new average from the press.
    expect(groupRideStrip(pressed, true).targetSpeed).toBeCloseTo(kmh(31), 12);

    const taken = takeGroupRetarget(pressed, solved);
    expect(taken.road.plan.targetSpeed).toBeCloseTo(kmh(31), 12);
    // The road left: from the rider's odometer at the press to the finish.
    expect(taken.road.plan.distance).toBeCloseTo(
      (FLAT.totalDistance as number) - before.rider.distanceM,
      6,
    );
    expect(taken.road.plan.plannedSecondsAt(before.rider.distanceM)).toBe(0);
    expect(taken.retarget).toBeUndefined();
    expect(groupRideStrip(taken, true).targetSpeed).toBeCloseTo(kmh(31), 12);
  });

  it('restarts the ledger at the press, on time at the front’s odometer, keeping what was ridden while it was solved', () => {
    const before = ride(started(), 60, 220).session;
    const pressed = pressGroupTarget(before, 'faster', 'metric');
    // Four frames on, the plan lands.
    const waited = ride(pressed, 1, 220, (session) => takeGroupRetarget(session, notYet)).session;
    expect(waited.retarget).toBe(pressed.retarget);
    const taken = takeGroupRetarget(waited, solved);
    const point = pressed.retarget?.point;
    if (point === undefined) throw new Error('no press waiting');
    const since = waited.state.ledger.ridingSeconds - before.state.ledger.ridingSeconds;
    expect(since).toBeGreaterThan(0);
    expect(taken.state.ledger.ridingSeconds).toBe(
      taken.road.plan.plannedSecondsAt(point.frontM) + since,
    );
    expect(taken.state.rotation).toBe(waited.state.rotation);
  });

  it('steps one mph in imperial units', () => {
    const before = started();
    const taken = takeGroupRetarget(pressGroupTarget(before, 'slower', 'imperial'), solved);
    expect(taken.road.plan.targetSpeed).toBeCloseTo(THIRTY - 1609.344 / 3_600, 9);
    expect(groupTargetAfter(THIRTY, 'faster', 'imperial')).toBeCloseTo(
      THIRTY + 1609.344 / 3_600,
      9,
    );
  });

  it('is one step a press: two presses before the first is solved are two steps, and only the newest is solved and kept', () => {
    const before = ride(started(), 30, 220).session;
    const twice = pressGroupTarget(
      pressGroupTarget(before, 'faster', 'metric'),
      'faster',
      'metric',
    );
    expect(groupRetargetWant(twice)?.targetSpeed).toBeCloseTo(kmh(32), 12);
    const taken = groupRideTimed(takeGroupRetarget(twice, solved), 0);
    expect(taken.road.plan.targetSpeed).toBeCloseTo(kmh(32), 12);
    expect(groupRideFact(taken)?.presses).toStrictEqual([
      {
        at: before.state.atMs / 1_000,
        press: 'faster',
        targetSpeed: groupRetargetWant(twice)?.targetSpeed,
        takenAt: before.state.atMs / 1_000,
      },
    ]);
  });

  it('keeps the press with the target it set at the time it was pressed, among the others in time order, and when it was taken', () => {
    const before = ride(started(), 30, 220).session;
    const pressedAt = before.state.atMs / 1_000;
    const pressed = pressGroupTarget(before, 'slower', 'metric');
    // A sit-in a second later, before the plan lands.
    const later = setGroupSitIn(ride(pressed, 1, 220).session, true);
    const sitAt = later.state.atMs / 1_000;
    const taken = groupRideTimed(takeGroupRetarget(later, solved), 0);
    expect(groupRideFact(taken)?.presses).toStrictEqual([
      { at: pressedAt, press: 'slower', targetSpeed: taken.road.plan.targetSpeed, takenAt: sitAt },
      { at: sitAt, press: 'sit-in' },
    ]);
  });

  it('leaves every other press of the session as it was', () => {
    const pressed = pressGroupTarget(started(), 'faster', 'metric');
    expect(pressGroupPullOff(pressed).retarget).toBe(pressed.retarget);
    expect(setGroupSitIn(pressed, true).retarget).toBe(pressed.retarget);
  });
});

describe('a step the group cannot make on the road left — #3424', () => {
  /** Press `change` and take its answer until a step is refused: the session just before, and after. */
  function untilRefused(
    from: GroupRideSession,
    change: 'slower' | 'faster',
    units: 'metric' | 'imperial' = 'metric',
  ): {
    readonly last: GroupRideSession;
    readonly refused: GroupRideSession;
    readonly steps: number;
  } {
    let session = from;
    for (let steps = 0; steps < 60; steps += 1) {
      const next = takeGroupRetarget(pressGroupTarget(session, change, units), solved);
      if (next.targetLimit !== undefined) return { last: session, refused: next, steps };
      session = next;
    }
    throw new Error(`sixty steps ${change} and none was refused`);
  }

  it.each([
    ['faster', 'fastest'],
    ['slower', 'slowest'],
  ] as const)(
    'refuses a step %s past the group’s range: the target, the plan, the state and the presses stay the same objects, and it says %s',
    (change, limit) => {
      const from = groupRideTimed(ride(started(), 20, 220).session, 0);
      const { last, refused, steps } = untilRefused(from, change);
      expect(steps).toBeGreaterThan(0);
      expect(refused.targetLimit).toBe(limit);
      expect(refused.road.plan).toBe(last.road.plan);
      expect(refused.state).toBe(last.state);
      expect(refused.presses).toBe(last.presses);
      expect(refused.retarget).toBeUndefined();
      expect(groupRideStrip(refused, true).targetSpeed).toBe(last.road.plan.targetSpeed);
      // The next press clears the sentence: it is about the last press.
      const away = pressGroupTarget(refused, change === 'faster' ? 'slower' : 'faster', 'metric');
      expect(away.targetLimit).toBeUndefined();
    },
  );

  it.each([
    ['faster', 'fastest', 'metric', 2],
    ['faster', 'fastest', 'metric', 3],
    ['slower', 'slowest', 'metric', 2],
    ['faster', 'fastest', 'imperial', 2],
    ['slower', 'slowest', 'imperial', 3],
  ] as const)(
    'the review of PR #4050: %s pressed quickly a step short of the edge and past it takes the reachable step and says %s (%s, %i presses)',
    (change, limit, units, presses) => {
      const from = groupRideTimed(ride(started(), 20, 220).session, 0);
      // The edge: the last whole step this road takes, and a step back from it.
      const { last: edge } = untilRefused(from, change, units);
      const back = change === 'faster' ? 'slower' : 'faster';
      const short = takeGroupRetarget(pressGroupTarget(edge, back, units), solved);
      expect(short.targetLimit).toBeUndefined();
      expect(short.road.plan.targetSpeed).not.toBe(edge.road.plan.targetSpeed);
      // Quick presses inside one solve: the newest overtakes the rest.
      let pressed = short;
      for (let press = 0; press < presses; press += 1) {
        pressed = pressGroupTarget(pressed, change, units);
      }
      const refused = takeGroupRetarget(pressed, solved);
      // Refused past the edge, it asks the last whole step inside it, once.
      expect(refused.retarget?.targetSpeed).toBeCloseTo(edge.road.plan.targetSpeed, 9);
      expect(refused.targetLimit).toBeUndefined();
      const taken = takeGroupRetarget(refused, solved);
      expect(taken.road.plan.targetSpeed).toBeCloseTo(edge.road.plan.targetSpeed, 9);
      expect(taken.retarget).toBeUndefined();
      // And says why no step further was taken: true now.
      expect(taken.targetLimit).toBe(limit);
      expect(taken.presses.at(-1)).toMatchObject({ press: change });
      expect((taken.presses.at(-1) as { readonly targetSpeed: number }).targetSpeed).toBeCloseTo(
        edge.road.plan.targetSpeed,
        9,
      );
    },
  );

  it('the review of PR #4050: one press past the edge, from the edge, is refused and asks nothing', () => {
    const from = groupRideTimed(ride(started(), 20, 220).session, 0);
    const { last, refused } = untilRefused(from, 'faster');
    expect(refused.retarget).toBeUndefined();
    expect(refused.road.plan).toBe(last.road.plan);
    expect(refused.targetLimit).toBe('fastest');
  });

  it('holds a re-plan to what the line was sized for: its weakest bot leads the most a re-plan asks with the start’s margin', () => {
    for (const base of [120, 250, 330, 400]) {
      const capacity = groupLineCapacity(base);
      expect(capacity).toBeGreaterThanOrEqual(base);
      const weakest = Math.min(
        ...groupLine(7, 11, base).flatMap((member) =>
          member.kind === 'bot' ? [member.capacity.cpWatts] : [],
        ),
      );
      expect(weakest).toBeGreaterThanOrEqual(
        (1 - GROUP_BOT_STRENGTH_SPREAD) *
          GROUP_BOT_CP_MARGIN *
          GROUP_MAKEUP_FACTOR_CEILING *
          capacity *
          (1 - 1e-12),
      );
    }
    expect(groupLineCapacity(10)).toBeCloseTo(
      GROUP_BOT_CP_WATTS / (GROUP_BOT_CP_MARGIN * GROUP_MAKEUP_FACTOR_CEILING),
      9,
    );
    const session = started();
    expect(session.capacityWatts).toBe(groupLineCapacity(session.road.plan.basePower));
  });

  it('on a climb to the finish that rules the target out, Slower goes to the most the road left allows: never every step refused', () => {
    // 3 km level, then 1.5 km at 8 % to the finish; the rider pressed at the foot of the climb.
    const climb = northRoute(4_500, (along) => Math.max(0, along - 3_000) * 0.08);
    const at = started({ profile: climb, target: kmh(22), riderDistance: 2_990 });
    const pressed = takeGroupRetarget(pressGroupTarget(at, 'slower', 'metric'), solved);
    // Refused at 21 km/h on the climb: its edge is asked instead, a tenth of a km/h inside it.
    expect(pressed.targetLimit).toBeUndefined();
    const edge = pressed.retarget?.targetSpeed ?? Number.NaN;
    expect(edge).toBeLessThan(kmh(21));
    expect(Math.round(edge * 36) / 36).toBeCloseTo(edge, 12);
    const taken = takeGroupRetarget(pressed, solved);
    expect(taken.road.plan.targetSpeed).toBe(edge);
    expect(taken.targetLimit).toBeUndefined();
    // And Faster from there is past it.
    expect(takeGroupRetarget(pressGroupTarget(taken, 'faster', 'metric'), solved).targetLimit).toBe(
      'fastest',
    );
  });

  it('on a descent to the finish, Faster from under its least goes to the least it allows, and Slower is at its slowest', () => {
    const descent = northRoute(4_500, (along) => 400 - Math.max(0, along - 3_000) * 0.08);
    const at = started({ profile: descent, target: kmh(25), riderDistance: 2_990 });
    const slower = takeGroupRetarget(pressGroupTarget(at, 'slower', 'metric'), solved);
    expect(slower.targetLimit).toBe('slowest');
    const faster = takeGroupRetarget(pressGroupTarget(at, 'faster', 'metric'), solved);
    const edge = faster.retarget?.targetSpeed ?? Number.NaN;
    expect(edge).toBeGreaterThan(kmh(26));
    expect(takeGroupRetarget(faster, solved).road.plan.targetSpeed).toBe(edge);
  });

  it('the review of PR #4050: drops a change still waiting at the finish, never takes it, and keeps no press for it', () => {
    const short = northRoute(600, () => 0);
    let session = started({ profile: short });
    let pressedAt = Number.NaN;
    const done = ride(session, 120, 300, (now, second) => {
      // Pressed in the last 40 m, and its answer held until past the finish.
      if (Number.isNaN(pressedAt) && now.rider.distanceM > 560) {
        pressedAt = second;
        return pressGroupTarget(now, 'faster', 'metric');
      }
      return now;
    }).session;
    session = done;
    expect(pressedAt).not.toBeNaN();
    expect(session.rider.distanceM).toBeGreaterThanOrEqual(600);
    expect(session.retarget).toBeDefined();
    const plan = session.road.plan;
    const taken = takeGroupRetarget(session, solved);
    expect(taken.retarget).toBeUndefined();
    expect(taken.road.plan).toBe(plan);
    expect(taken.presses.some((each) => each.press === 'faster')).toBe(false);
    const kept = groupRideFact(groupRideTimed(taken, 0));
    expect(kept).toBeDefined();
    expect(kept?.presses?.some((each) => each.press === 'faster') ?? false).toBe(false);
  });

  it('changes nothing past a finish', () => {
    const short = northRoute(400, () => 0);
    const done = ride(started({ profile: short }), 60, 300).session;
    expect(done.rider.distanceM).toBeGreaterThanOrEqual(400);
    expect(pressGroupTarget(done, 'faster', 'metric')).toBe(done);
    expect(retargetGroupSession(done, 'faster', kmh(40))).toBe(done);
  });
});

describe('on a loop — #3424 and #3369', () => {
  it('asks the lap’s plan at the new target, wherever the rider is on the lap', () => {
    const loop = circuitRoute(800);
    const pressed = pressGroupTarget(
      started({ profile: loop, riderDistance: 1_234 }),
      'faster',
      'metric',
    );
    const want = groupRetargetWant(pressed);
    expect(want).toBeDefined();
    expect(want?.from).toBeUndefined();
    const taken = takeGroupRetarget(pressed, solved);
    expect(taken.road.plan.distance).toBe(loop.totalDistance);
    expect(taken.road.plan.targetSpeed).toBeCloseTo(kmh(31), 12);
  });
});

describe('a replay of the kept ride, with its presses — #3424', () => {
  /** Ride the kept fact again from its seed, its size and its target, handing each kept press at its `at` and taking it at its `takenAt`. */
  function replay(
    fact: NonNullable<ReturnType<typeof groupRideFact>>,
    frames: readonly FrameInput[],
    withPresses: boolean,
  ): GroupRideSession {
    let session = startGroupRideSession({
      choice: { targetSpeed: fact.targetSpeed, bots: fact.bots },
      profile: FLAT,
      riderDistance: 0,
      riderSpeed: 0,
      seed: fact.seed,
    });
    if (session === undefined) throw new Error('the group did not start');
    const targets = withPresses
      ? (fact.presses ?? []).flatMap((each) =>
          each.press === 'slower' || each.press === 'faster' ? [each] : [],
        )
      : [];
    for (const frame of frames) {
      const now = session.state.atMs / 1_000;
      for (const kept of targets) {
        if (kept.at === now) session = retargetGroupSession(session, kept.press, kept.targetSpeed);
        if (kept.takenAt === now) session = takeGroupRetarget(session, solved);
      }
      session = stepGroupRideSession(session, frame);
    }
    return session;
  }

  it('makes the same log from the saved ride under its version, with its presses; and another without them', () => {
    const presses = [pressAt(30, 'faster', 3), pressAt(70, 'slower', 1), pressAt(71, 'slower', 6)];
    const ridden = ride(started(), 130, 230, (session, now) =>
      presses.reduce((next, press) => press(next, now), session),
    );
    const fact = groupRideFact(groupRideTimed(ridden.session, 0));
    if (fact === undefined) throw new Error('nothing kept');
    expect(fact.presses?.map((each) => each.press)).toStrictEqual(['faster', 'slower', 'slower']);
    expect(ridden.session.road.plan.targetSpeed).toBeCloseTo(kmh(29), 12);

    const again = replay(fact, ridden.frames, true);
    expect(again.log).toStrictEqual(ridden.session.log);
    expect(again.road.plan.targetSpeed).toBe(ridden.session.road.plan.targetSpeed);
    expect(again.state.ledger).toStrictEqual(ridden.session.state.ledger);

    const without = replay(fact, ridden.frames, false);
    expect(without.state.ledger).not.toStrictEqual(ridden.session.state.ledger);
    expect(without.log).not.toStrictEqual(ridden.session.log);
  });
});

describe('the session as it starts — #3424', () => {
  it('has no change waiting and no limit, and its target is the choice’s', () => {
    const session = started();
    expect(session.retarget).toBeUndefined();
    expect(session.targetLimit).toBeUndefined();
    expect(groupRetargetWant(session)).toBeUndefined();
    expect(takeGroupRetarget(session, solved)).toBe(session);
    expect(groupRideStrip(session, true).targetSpeed).toBe(metresPerSecond(THIRTY));
  });
});
