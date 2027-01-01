// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A group ride on a ride — #3303, ADR 0101: the line stepped beside the
 * simulation's own rider on the real physics, the draft it hands back, the
 * word that the rider has stopped, the drawing and what the ride keeps.
 *
 * The rider here is `GameSimulation`, the one a ride is ridden by, handed the
 * group's draft the way `GameView` hands it: no scripted rider of its own.
 */

import {
  BOT_TACTIC_WHEEL_GAP_METRES,
  CUE_CORRECTION_KINDS,
  CUE_SAME_CORRECTION_MOST,
  GROUP_MAKEUP_FACTOR_CEILING,
  GROUP_BIKE_LENGTH_METRES,
  GROUP_LINE_SPACING_METRES,
  GROUP_RIDE_CODE_VERSION,
  groupWheelGapM,
  LINE_PHASES,
  RIDER_ROLES,
  ROTATION_RIDER_GRACE_MS,
  GROUP_DROP_WARNING_MS,
  noDropWaitTold,
  watts,
  type GroupRideKind,
  type CueLevel,
  type RouteProfile,
} from '@onyourleft/domain';
import { GROUP_RIDE_LOG_MOST } from '@onyourleft/store';
import { describe, expect, it } from 'vitest';

import { riderMassFor } from '../../athlete/mass';
import { GROUP_RIDE_TEXT, groupRideReadings } from '../hud/group-ride-hud';
import { LANE_OFFSETS_METRES } from '../lanes';
import { BIKE_LENGTH_METRES, PACK_ABREAST_METRES } from '../lap-race/pack-layout';
import { rideConditionsFor } from '../rider';
import { seededRiderBody } from '../rider-body';
import { circuitRoute, northRoute } from '../route-fixtures-testing';
import { GameSimulation, SIMULATION_STEP_SECONDS } from '../simulation';

import { groupRidePlan } from './choice';
import {
  GROUP_BOT_CP_MARGIN,
  GROUP_BOT_CP_WATTS,
  GROUP_BOT_STRENGTH_SPREAD,
  GROUP_PULL_OFF_LANE,
  GROUP_WAITING_BACK_METRES,
  GROUP_RIDE_RIDER_ID,
  groupLine,
  groupPullOffWithin,
  groupRideDrawing,
  groupRideFact,
  groupRideFinished,
  groupRideTimed,
  groupRideStrip,
  pressGroupPullOff,
  setGroupSitIn,
  startGroupRideSession,
  stepGroupRideSession,
  type GroupRideSession,
} from './ride-group';
import { rideLine } from './line-testing';
import { GROUP_RIDE_PULL_OFF_SIDE } from './rider-input';
import { GROUP_RIDE_MARK_SHOWN_SECONDS } from '../hud/group-ride-hud';

const FLAT = northRoute(20_000, () => 0);
const THIRTY = 30 / 3.6;
const FRAME_MS = 250;

function started(
  options: {
    readonly bots?: number;
    readonly seed?: number;
    readonly profile?: RouteProfile;
    readonly kind?: GroupRideKind;
    readonly coaching?: { readonly level: CueLevel; readonly fade: boolean };
    /** The rider's pull chosen in the setup (#3700); the choice names none unless said. */
    readonly riderPullSeconds?: number;
    readonly walkthrough?: true;
  } = {},
): GroupRideSession {
  const session = startGroupRideSession({
    choice: {
      targetSpeed: THIRTY,
      bots: options.bots ?? 5,
      ...(options.kind === undefined ? {} : { kind: options.kind }),
      ...options.coaching,
      ...(options.riderPullSeconds === undefined
        ? {}
        : { riderPullSeconds: options.riderPullSeconds }),
      ...(options.walkthrough === undefined ? {} : { walkthrough: options.walkthrough }),
    },
    profile: options.profile ?? FLAT,
    riderDistance: 0,
    riderSpeed: 0,
    seed: options.seed ?? 7,
  });
  if (session === undefined) throw new Error('the group did not start');
  return session;
}

/** Ride `seconds` at `power` watts with the group, as `GameView`'s tick does; each frame's session. */
function ride(
  from: GroupRideSession,
  seconds: number,
  power: number,
  options: { readonly stopped?: (second: number) => boolean; readonly draft?: boolean } = {},
): { readonly frames: readonly GroupRideSession[]; readonly simulation: GameSimulation } {
  const simulation = new GameSimulation({
    profile: from.road.course,
    conditions: rideConditionsFor(riderMassFor(undefined).mass, 'hoods'),
    soloDraft: { raced: true },
  });
  const frames: GroupRideSession[] = [];
  let session = from;
  for (let at = FRAME_MS; at <= seconds * 1_000; at += FRAME_MS) {
    const { steps } = simulation.advanceTo(at, { power: watts(power), live: true, paired: true });
    session = stepGroupRideSession(session, {
      ticks: steps,
      rider: { distanceM: simulation.state.ride.distance, speedMps: simulation.state.ride.speed },
      riderStopped: options.stopped?.(at / 1_000) ?? false,
    });
    if (options.draft !== false) simulation.draftWith(session.riderDraft);
    frames.push(session);
  }
  return { frames, simulation };
}

const last = <T>(list: readonly T[]): T => list[list.length - 1] as T;

describe('the line at the press', () => {
  it('is the bots asked for, front first, with the rider on the last wheel', () => {
    for (const bots of [3, 5, 7]) {
      const session = started({ bots });
      expect(session.botIds).toHaveLength(bots);
      expect(session.state.rotation.order).toStrictEqual([...session.botIds, GROUP_RIDE_RIDER_ID]);
      // Formed up ahead of the rider, nearest last, so no bot starts behind the route's start.
      const ahead = session.botIds.map((id) => session.state.bots[id]?.distanceM ?? Number.NaN);
      expect(ahead.every((metres) => metres > 0)).toBe(true);
      expect([...ahead].sort((a, b) => b - a)).toStrictEqual(ahead);
      expect(session.riderDraft).toBe(1);
      expect(session.log).toStrictEqual([
        { at: 0, phase: 'forming', role: session.role, groupSpeed: session.groupSpeedMps },
      ]);
    }
  });

  it('is no ride for a size out of range or a target the plan refuses', () => {
    for (const bots of [2, 8, 4.5]) {
      expect(
        startGroupRideSession({
          choice: { targetSpeed: THIRTY, bots },
          profile: FLAT,
          riderDistance: 0,
          riderSpeed: 0,
        }),
      ).toBeUndefined();
    }
    expect(
      startGroupRideSession({
        choice: { targetSpeed: 90 / 3.6, bots: 5 },
        profile: FLAT,
        riderDistance: 0,
        riderSpeed: 0,
      }),
    ).toBeUndefined();
  });

  it('draws a seed of its own where none is named', () => {
    const drawn = [1, 2, 3, 4].map(
      () =>
        startGroupRideSession({
          choice: { targetSpeed: THIRTY, bots: 5 },
          profile: FLAT,
          riderDistance: 0,
          riderSpeed: 0,
        })?.seed,
    );
    expect(drawn.every((seed) => Number.isSafeInteger(seed) && (seed ?? -1) >= 0)).toBe(true);
    expect(new Set(drawn).size).toBeGreaterThan(1);
  });

  it('gives every bot a strength from the seed that always holds the front of the plan', () => {
    const plan = groupRidePlan({ targetSpeed: THIRTY, bots: 7 }, FLAT);
    if ('error' in plan) throw plan.error;
    const line = groupLine(7, 11, plan.basePower);
    expect(line.map((member) => member.kind)).toStrictEqual([
      ...Array.from({ length: 7 }, () => 'bot'),
      'rider',
    ]);
    const strengths = line.flatMap((member) =>
      member.kind === 'bot' ? [member.capacity.cpWatts] : [],
    );
    for (const cp of strengths) {
      expect(cp).toBeGreaterThanOrEqual(GROUP_BOT_CP_WATTS * (1 - GROUP_BOT_STRENGTH_SPREAD));
      expect(cp).toBeLessThanOrEqual(GROUP_BOT_CP_WATTS * (1 + GROUP_BOT_STRENGTH_SPREAD));
      // Over the most the plan asks of the front, the make-up included (#3593), so all ride the same speed.
      expect(cp).toBeGreaterThan(GROUP_MAKEUP_FACTOR_CEILING * plan.basePower);
    }
    // A spread, and the same one for the same seed, another for another.
    expect(new Set(strengths).size).toBe(7);
    expect(groupLine(7, 11, plan.basePower)).toStrictEqual(line);
    expect(groupLine(7, 12, plan.basePower)).not.toStrictEqual(line);
    // A plan that asks more of the front than the scripted figure lifts every bot over it.
    const hard = groupLine(3, 11, 500);
    for (const member of hard) {
      if (member.kind === 'bot') {
        // 1.2 × 1.18 × 500 W before its strength, 15 % either side: the weakest is over 600 W.
        expect(member.capacity.cpWatts).toBeGreaterThan(GROUP_MAKEUP_FACTOR_CEILING * 500);
        expect(member.capacity.cpWatts).toBeGreaterThanOrEqual(
          GROUP_BOT_CP_MARGIN * GROUP_MAKEUP_FACTOR_CEILING * 500 * (1 - GROUP_BOT_STRENGTH_SPREAD),
        );
      }
    }
  });
});

describe('the group stepped beside the rider', () => {
  it('rides its bots through the physics, and hands the rider a draft below 1 on a wheel', () => {
    const { frames, simulation } = ride(started(), 30, 120);
    const end = last(frames);
    // The bots rode: every one is well up the road from where it formed up.
    for (const id of end.botIds) {
      expect(end.state.bots[id]?.distanceM ?? 0).toBeGreaterThan(50);
      expect(end.state.bots[id]?.speedMps ?? 0).toBeGreaterThan(3);
    }
    // And the rider, who sat on the last wheel, was sheltered.
    const drafts = frames.map((frame) => frame.riderDraft);
    expect(Math.min(...drafts)).toBeLessThan(0.7);
    expect(drafts.every((k) => k > 0 && k <= 1)).toBe(true);
    // The time the group has ridden is the simulation's own steps.
    expect(end.state.atMs).toBeGreaterThan(29_000);
    expect(end.state.atMs).toBeCloseTo(simulation.state.elapsed * 1_000, 6);
  });

  it('makes the rider faster for the same watts, through the draft alone', () => {
    const sheltered = ride(started(), 40, 120).simulation.state.ride.distance;
    const unsheltered = ride(started(), 40, 120, { draft: false }).simulation.state.ride.distance;
    expect(sheltered).toBeGreaterThan(unsheltered + 5);
  });

  it('steps nothing for a frame with no simulation step, and refuses a count that is not one', () => {
    const session = started();
    const rider = { distanceM: 0, speedMps: 0 };
    expect(stepGroupRideSession(session, { ticks: 0, rider, riderStopped: false })).toBe(session);
    for (const ticks of [-1, 1.5, Number.NaN]) {
      expect(() => stepGroupRideSession(session, { ticks, rider, riderStopped: false })).toThrow(
        RangeError,
      );
    }
  });

  it('reads the rider at the start of each step, between the last frame and this one', () => {
    // One frame of five steps, and the same five steps a frame each, from the same places.
    const session = started();
    const whole = stepGroupRideSession(session, {
      ticks: 5,
      rider: { distanceM: 10, speedMps: 5 },
      riderStopped: false,
    });
    let split = session;
    for (let tick = 1; tick <= 5; tick += 1) {
      split = stepGroupRideSession(split, {
        ticks: 1,
        rider: { distanceM: 2 * tick, speedMps: tick },
        riderStopped: false,
      });
    }
    expect(whole.state).toStrictEqual(split.state);
    expect(whole.rider).toStrictEqual({ distanceM: 10, speedMps: 5 });
    expect(whole.state.atMs).toBeCloseTo(5 * SIMULATION_STEP_SECONDS * 1_000, 9);
  });

  it('waits for a rider who has stopped, and rides on for one who has not', () => {
    // On the wheel and riding: no wait. The same ride with the caller's word: the line holds.
    // 150 W holds the wheel; at 120 W the gap opens, and since #3593 a line eases for that.
    const riding = last(ride(started(), 20, 150).frames);
    const stopped = last(ride(started(), 20, 150, { stopped: (second) => second > 10 }).frames);
    expect(riding.phase).not.toBe('waiting');
    expect(stopped.phase).toBe('waiting');
    expect(stopped.log.some((entry) => entry.phase === 'waiting' && entry.at > 10)).toBe(true);
    expect(riding.log.some((entry) => entry.phase === 'waiting')).toBe(false);
  });

  it('carries the group’s speed now: the plan’s on the road, and the eased speed while the line holds', () => {
    const plan = started().road.plan;
    // Once the line has set off with them (#3593): 30 s at most.
    const riding = last(ride(started(), 45, 150).frames);
    expect(riding.state.noDrop.setOffSinceMs).toBeNull();
    expect(riding.groupSpeedMps).toBeCloseTo(plan.speedNowAt(0), 6);
    // A rider who stops pedalling for good: the line holds at their speed, under the plan's.
    const { frames } = ride(started(), 60, 0, { stopped: () => true });
    const held = last(frames);
    expect(held.phase).toBe('waiting');
    expect(held.groupSpeedMps).toBeLessThan(0.5);
    expect(last(held.log).groupSpeed).toBeLessThan(plan.speedNowAt(0));
  });
});

describe('where the group is drawn', () => {
  it('draws every bot through the pack layout, none on another, and never moves the rider', () => {
    // A rider on one power rides through the line and back (#3303's finding),
    // which the single file must draw without one bicycle inside another.
    const { frames } = ride(started({ bots: 7 }), 120, 120);
    for (const frame of frames) {
      const drawing = groupRideDrawing(frame, frame.rider.distanceM, 0);
      expect(drawing.riderDistance).toBe(frame.rider.distanceM);
      expect(drawing.riderHit).toBeUndefined();
      expect(drawing.raceBots).toHaveLength(7);
      const drawn = [
        { along: drawing.riderDistance, across: drawing.steeredLateral },
        ...drawing.raceBots.map((bot) => {
          expect(bot.laidOut).toBe(true);
          expect(bot.distanceMetres).toBeGreaterThanOrEqual(0);
          // In the line's lane, a place beside it, or the pull-off lane: never further out.
          expect(Math.abs(bot.lateralMetres)).toBeLessThanOrEqual(
            Math.abs(LANE_OFFSETS_METRES[GROUP_PULL_OFF_LANE] as number) + 1e-9,
          );
          return { along: bot.distanceMetres, across: bot.lateralMetres };
        }),
      ];
      // No bicycle is drawn inside another: a bike length along the road, or a place across.
      drawn.forEach((one, index) => {
        for (const other of drawn.slice(index + 1)) {
          const along = Math.abs(one.along - other.along);
          const across = Math.abs(one.across - other.across);
          expect(along >= BIKE_LENGTH_METRES - 1e-6 || across >= PACK_ABREAST_METRES - 1e-6).toBe(
            true,
          );
        }
      });
    }
    // Each bot keeps one body for the ride, from the line's seed and its place as set up.
    const end = last(frames);
    expect(groupRideDrawing(end, 0, 0).raceBots.map((bot) => bot.body)).toStrictEqual(
      end.botIds.map((_, index) => seededRiderBody(end.seed, index)),
    );
  });

  it('draws a bot back along its own speed for a frame behind the newest step', () => {
    const end = last(ride(started(), 20, 120).frames);
    const now = groupRideDrawing(end, 0, 0).raceBots;
    const behind = groupRideDrawing(end, 0, SIMULATION_STEP_SECONDS).raceBots;
    behind.forEach((bot, index) => {
      expect(bot.distanceMetres).toBeLessThan(now[index]?.distanceMetres ?? 0);
    });
  });

  it('never draws a bot behind the start of the route', () => {
    // On the start line at speed: two seconds back along that speed is behind the start.
    const session = startGroupRideSession({
      choice: { targetSpeed: THIRTY, bots: 5 },
      profile: FLAT,
      riderDistance: 0,
      riderSpeed: 10,
      seed: 7,
    });
    if (session === undefined) throw new Error('the group did not start');
    // In single file the front bot stands 12 m up the road, so two seconds back.
    const drawn = groupRideDrawing(session, 0, 2).raceBots;
    expect(drawn).toHaveLength(5);
    for (const bot of drawn) expect(bot.distanceMetres).toBe(0);
  });
});

describe('what the ride keeps of its group', () => {
  it('is the seed, the average, the size, the rules’ version and the log so far', () => {
    const ridden = last(ride(started({ seed: 4242, bots: 4 }), 60, 120).frames);
    // A recording begun at the press, read as the group's own clock reads.
    const end = groupRideTimed(ridden, ridden.state.atMs / 1_000);
    const fact = groupRideFact(end);
    if (fact === undefined) throw new Error('a timed group ride keeps a fact');
    expect(fact).toStrictEqual({
      version: GROUP_RIDE_CODE_VERSION,
      seed: 4242,
      startedAt: 0,
      // #3310: where the last entry ends, on the group's own clock.
      ridden: end.state.atMs / 1_000,
      // #3449: the metres ridden with the group, on the simulation's odometer.
      riddenDistance: end.rider.distanceM,
      targetSpeed: THIRTY,
      bots: 4,
      log: end.log,
      // #3422: a choice that names no level is coached at learn, and kept so.
      level: 'learn',
      // #3383: none in a ride with no power reading, and kept as none.
      corrections: [],
    });
    expect(fact.riddenDistance).toBeGreaterThan(0);
    expect(fact.ridden).toBeGreaterThanOrEqual(fact.log.at(-1)?.at ?? Number.POSITIVE_INFINITY);
    // An entry for each change, in time order, in the rules' own words.
    expect(fact.log.length).toBeGreaterThan(1);
    fact.log.forEach((entry, index) => {
      expect(LINE_PHASES).toContain(entry.phase);
      expect(RIDER_ROLES).toContain(entry.role);
      expect(entry.groupSpeed).toBeGreaterThanOrEqual(0);
      const before = fact.log[index - 1];
      if (before !== undefined) {
        expect(entry.at).toBeGreaterThanOrEqual(before.at);
        expect(`${entry.phase} ${entry.role}`).not.toBe(`${before.phase} ${before.role}`);
      }
    });
    expect(fact.log.some((entry) => entry.phase === 'steady')).toBe(true);
  });

  it('stops at the most the log holds, and says a change was left out', () => {
    const session = started();
    const full: GroupRideSession = {
      ...session,
      log: Array.from({ length: GROUP_RIDE_LOG_MOST }, () => session.log[0]!),
    };
    const end = last(ride(full, 30, 120).frames);
    expect(end.log).toHaveLength(GROUP_RIDE_LOG_MOST);
    expect(end.logCut).toBe(true);
    expect(groupRideFact(groupRideTimed(end, 30))?.logCut).toBe(true);
    expect(groupRideFact(groupRideTimed(session, 0))).not.toHaveProperty('logCut');
  });
});

describe('where the group began on the recording — the review of PR #3364', () => {
  it('keeps nothing until a recording is read: there is nothing to keep it with', () => {
    const end = last(ride(started(), 10, 120).frames);
    expect(end.startedAt).toBeUndefined();
    expect(groupRideFact(end)).toBeUndefined();
    expect(groupRideTimed(end, undefined)).toBe(end);
  });

  it('is the recording’s seconds when the group’s clock read nought, fixed once read', () => {
    // A recording begun 25 s after the press: 25 s less on its clock than on the group's.
    const end = last(ride(started(), 30, 120).frames);
    expect(end.state.atMs).toBeGreaterThan(25_000);
    const timed = groupRideTimed(end, end.state.atMs / 1_000 - 25);
    expect(timed.startedAt).toBeCloseTo(-25, 9);
    expect(groupRideFact(timed)?.startedAt).toBeCloseTo(-25, 9);
    // Read again later, on a recording clock that ran on: never moved.
    const later = groupRideTimed(last(ride(timed, 10, 120).frames), 99);
    expect(later.startedAt).toBe(timed.startedAt);
  });
});

describe('the group ride ends at the finish — the review of PR #3364', () => {
  it('on a route with a finish, once the rider reaches it, and not before', () => {
    const short = northRoute(300, () => 0);
    const { frames } = ride(started({ profile: short }), 60, 250);
    const ends = frames.findIndex(groupRideFinished);
    expect(ends).toBeGreaterThan(0);
    expect(frames[ends]?.rider.distanceM).toBeGreaterThanOrEqual(short.totalDistance);
    expect(frames[ends - 1]?.rider.distanceM).toBeLessThan(short.totalDistance);
  });

  it('keeps the metres from the press to the finish, not the road ridden on alone after — #3449', () => {
    // Pressed 1 km along the road, with the finish 300 m on.
    const road = northRoute(1_300, () => 0);
    const session = startGroupRideSession({
      choice: { targetSpeed: THIRTY, bots: 5 },
      profile: road,
      riderDistance: 1_000,
      riderSpeed: 0,
      seed: 7,
    });
    if (session === undefined) throw new Error('the group did not start');
    // Ridden from the press as `GameView` rides it: the session ends at the finish.
    const simulation = new GameSimulation({
      profile: road,
      conditions: rideConditionsFor(riderMassFor(undefined).mass, 'hoods'),
      soloDraft: { raced: true },
      startMetres: 1_000,
    });
    let grouped: GroupRideSession | undefined = groupRideTimed(session, 0);
    let fact = groupRideFact(grouped);
    for (let at = FRAME_MS; at <= 120_000 && grouped !== undefined; at += FRAME_MS) {
      const { steps } = simulation.advanceTo(at, { power: watts(250), live: true, paired: true });
      const timed = stepGroupRideSession(grouped, {
        ticks: steps,
        rider: { distanceM: simulation.state.ride.distance, speedMps: simulation.state.ride.speed },
        riderStopped: false,
      });
      fact = groupRideFact(timed);
      grouped = groupRideFinished(timed) ? undefined : timed;
    }
    expect(grouped).toBeUndefined();
    if (fact === undefined) throw new Error('a timed group ride keeps a fact');
    // The press to the finish; the finish frame's steps may run a little past it.
    const toFinish = road.totalDistance - 1_000;
    expect(fact.riddenDistance).toBeGreaterThanOrEqual(toFinish);
    expect(fact.riddenDistance).toBeLessThan(toFinish + 10);
  });

  it('never on a loop, which has no finish', () => {
    const loop = circuitRoute(40, () => 0);
    const session = started({ profile: loop });
    const past: GroupRideSession = {
      ...session,
      rider: { distanceM: 3 * loop.totalDistance, speedMps: 8 },
    };
    expect(groupRideFinished(past)).toBe(false);
  });
});

describe('a group ride on a loop, lap after lap — #3369', () => {
  // The review of PR #3364 measured the clamp on this road: lap 1 gave five
  // speeds at five points, lap 2 the same figure at all five. A circuit of
  // about 2.5 km that climbs from its start, crests a quarter of the way
  // round, and descends to a trough three quarters round.
  const loop = circuitRoute(400);
  const lap = loop.totalDistance;
  /** Five points of a lap, as shares of it: the climb, past the crest, the descent, the trough, the climb again. */
  const POINTS = [0.1, 0.3, 0.5, 0.7, 0.9] as const;
  // Two laps and most of a third's start, the rider in the line at 140 W.
  const { frames } = ride(started({ profile: loop }), 620, 140);

  /** The front bot's odometer: the plan's reading is taken there. */
  function frontM(session: GroupRideSession): number {
    const id = session.state.rotation.order.find((member) => member !== GROUP_RIDE_RIDER_ID);
    return session.state.bots[id ?? '']?.distanceM ?? Number.NaN;
  }

  /** The first frame whose front is at or past `share` of lap `lapIndex` (counted from 0). */
  function at(lapIndex: number, share: number): GroupRideSession {
    const frame = frames.find((session) => frontM(session) >= (lapIndex + share) * lap);
    if (frame === undefined) throw new Error(`the ride did not reach lap ${String(lapIndex + 1)}`);
    return frame;
  }

  it("follows the road on lap 2 as on lap 1: the plan's speed under the front, point by point", () => {
    const under = (session: GroupRideSession): number =>
      session.road.plan.speedNowAt(frontM(session));
    const first = POINTS.map((share) => under(at(0, share)));
    const second = POINTS.map((share) => under(at(1, share)));
    // Lap 1 follows the road: slowest climbing, fastest descending.
    expect(new Set(first.map((speed) => speed.toFixed(1))).size).toBe(3);
    // Lap 2 rides the same road at the same speeds, not the last cell's at every point.
    for (const [index, speed] of second.entries()) {
      expect(speed, `point ${String(POINTS[index])}`).toBeCloseTo(first[index] as number, 1);
    }
    expect(new Set(second.map((speed) => speed.toFixed(1))).size).toBe(3);
  });

  it('reports a group speed on lap 2 that rises over the crest and down the descent, as the road does', () => {
    const [climb, crest, descent, trough, again] = POINTS.map(
      (share) => at(1, share).groupSpeedMps,
    ) as [number, number, number, number, number];
    expect(climb).toBeLessThan(crest);
    expect(crest).toBeLessThan(descent);
    expect(trough).toBeLessThan(descent);
    expect(again).toBeLessThan(trough);
  });

  it('keeps the ledger advancing lap after lap, never further from the plan than its full band', () => {
    const second = frames.filter((session) => {
      const front = frontM(session);
      return front >= lap && front < 2 * lap;
    });
    expect(second.length).toBeGreaterThan(100);
    for (const session of second) {
      const late =
        session.state.ledger.ridingSeconds - session.road.plan.plannedSecondsAt(frontM(session));
      // A frozen plan would read the group a whole lap late by lap 2's end.
      expect(Math.abs(late)).toBeLessThan(20);
    }
    const ledgers = POINTS.map((share) => at(1, share).state.ledger.ridingSeconds);
    for (let index = 1; index < ledgers.length; index += 1) {
      expect(ledgers[index] as number).toBeGreaterThan(ledgers[index - 1] as number);
    }
    expect(ledgers[0] as number).toBeGreaterThan(at(0, 0.9).state.ledger.ridingSeconds);
  });
});

describe("the rider's cue and the role strip — #3305", () => {
  /** What one frame of a held-wheel ride left: the session and the strip the HUD reads. */
  interface Held {
    readonly session: GroupRideSession;
    readonly strip: ReturnType<typeof groupRideStrip>;
  }

  /**
   * A rider who holds their place exactly, put where a clean rider would be
   * frame by frame (the rider is read and never written, so a test may place
   * them): on the wheel ahead while in the line; at the group's speed on the
   * front, then under it once *Pull off now* has been shown, so the line
   * comes round; easing while drifting back; and on the last wheel after.
   */
  function holdTheWheel(
    seconds: number,
    power: number | null,
    coaching?: { readonly level: CueLevel; readonly fade: boolean },
    further = 0,
    riderPullSeconds?: number,
  ): readonly Held[] {
    let session = started({
      bots: 3,
      ...(coaching === undefined ? {} : { coaching }),
      ...(riderPullSeconds === undefined ? {} : { riderPullSeconds }),
    });
    const gap =
      (session.state.bots[last(session.botIds)]?.distanceM ?? 0) -
      session.rider.distanceM +
      further;
    const held: Held[] = [];
    const frame = FRAME_MS / 1_000;
    for (let at = FRAME_MS; at <= seconds * 1_000; at += FRAME_MS) {
      const { order } = session.state.rotation;
      const seat = order.indexOf(GROUP_RIDE_RIDER_ID);
      const wheel = seat > 0 ? order[seat - 1] : seat < 0 ? last(order) : undefined;
      const ahead = wheel === undefined ? undefined : session.state.bots[wheel];
      let rider = session.rider;
      if (seat === 0) {
        const asked = session.cue?.kind === 'pull-off' || session.cue?.kind === 'ease';
        const speedMps = asked ? Math.max(0, session.groupSpeedMps - 1) : session.groupSpeedMps;
        rider = { distanceM: rider.distanceM + speedMps * frame, speedMps };
      } else if (seat < 0 && session.role === 'drifting-back') {
        const speedMps = 0.85 * session.groupSpeedMps;
        rider = { distanceM: rider.distanceM + speedMps * frame, speedMps };
      } else if (ahead !== undefined) {
        // Where the wheel will be when the frame ends, less the gap held.
        rider = {
          distanceM: ahead.distanceM + ahead.speedMps * frame - gap,
          speedMps: ahead.speedMps,
        };
      }
      session = stepGroupRideSession(session, {
        ticks: Math.round(frame / SIMULATION_STEP_SECONDS),
        rider,
        riderStopped: false,
        powerWatts: power,
        thresholdWatts: null,
      });
      held.push({ session, strip: groupRideStrip(session, power !== null) });
    }
    return held;
  }

  /** The frames a new cue was selected in: a selection is an object of its own. */
  function newCues(held: readonly Held[]): readonly Held[] {
    return held.filter(
      ({ session }, index) =>
        session.cue !== undefined && session.cue !== held[index - 1]?.session.cue,
    );
  }

  /** Each cue the ride selected, once, in order. */
  function cuesOf(held: readonly Held[]): string[] {
    return newCues(held).map(({ session }) => session.cue?.kind ?? '');
  }

  // #3655: no `line-up` behind three bots: a line of four is under `CUE_LINE_UP_LINE_LEAST`.
  const TURN = ['next-up', 'your-pull', 'pull-off', 'ease', 'last-wheel', 'back-in-line'];
  /** Long enough for three turns, the fade and the next pull: each case rides one ride (#1688). */
  const FADE_SECONDS = 480;
  /** Long enough for three turns and a window past the third. */
  const STEADY_SECONDS = 420;

  it('selects each event of the rider’s turn once, in order, turn after turn, on the group’s own clock', () => {
    const held = holdTheWheel(400, 180);
    const kinds = cuesOf(held);
    // Three turns in 400 s behind three bots: no correction for a rider who holds the wheel.
    expect(kinds.slice(0, 3 * TURN.length)).toStrictEqual([...TURN, ...TURN, ...TURN]);
    // Each is kept with the instant it was selected at.
    const firsts = newCues(held);
    expect(firsts).toHaveLength(kinds.length);
    for (const { session } of firsts) {
      const at = session.cue?.atSeconds ?? Number.NaN;
      expect(at).toBeLessThanOrEqual(session.state.atMs / 1_000);
      expect(at).toBeGreaterThan(session.state.atMs / 1_000 - FRAME_MS / 1_000 - 1e-9);
    }
    // *Your pull* is selected as the rider's role becomes on-front, and not before.
    const pull = firsts.find(({ session }) => session.cue?.kind === 'your-pull');
    expect(pull?.session.role).toBe('on-front');
  });

  it('fades learn to remind after three clean turns, says so once, and keeps the level and the instant (#3422)', () => {
    const held = holdTheWheel(FADE_SECONDS, 180, { level: 'learn', fade: true });
    const kinds = cuesOf(held);
    // Three turns as before, then the fade, said once.
    expect(kinds.slice(0, 3 * TURN.length + 1)).toStrictEqual([
      ...TURN,
      ...TURN,
      ...TURN,
      'coaching-fades',
    ]);
    expect(kinds.filter((kind) => kind === 'coaching-fades')).toHaveLength(1);
    // After it, remind's events only: no line-up, no next-up, no ease, no back-in-line.
    const after = kinds.slice(3 * TURN.length + 1);
    expect(after).toContain('your-pull');
    expect(
      after.filter((kind) => ['line-up', 'next-up', 'ease', 'back-in-line'].includes(kind)),
    ).toEqual([]);
    const fade = newCues(held).find(({ session }) => session.cue?.kind === 'coaching-fades');
    const end = last(held).session;
    expect(end.cues.level).toBe('remind');
    // What the ride keeps: the level chosen, and when it faded, on the group's clock.
    const fact = groupRideFact(groupRideTimed(end, end.state.atMs / 1_000));
    expect(fact?.level).toBe('learn');
    expect(fact?.fadedAt).toBe(fade?.session.cue?.atSeconds);
  });

  it('with fading off, the same three clean turns never fade, and the ride keeps no instant (#3422)', () => {
    const steady = holdTheWheel(STEADY_SECONDS, 180, { level: 'learn', fade: false });
    const kinds = cuesOf(steady);
    // Past the third turn's end, where the fade would have been said.
    expect(kinds.filter((kind) => kind === 'back-in-line').length).toBeGreaterThanOrEqual(3);
    expect(kinds).not.toContain('coaching-fades');
    expect(last(steady).session.cues.level).toBe('learn');
    const kept = groupRideFact(groupRideTimed(last(steady).session, 0));
    expect(kept?.level).toBe('learn');
    expect(kept).not.toHaveProperty('fadedAt');
  });

  it('rides the level chosen into the selector and keeps it: quiet selects no correction (#3422)', () => {
    const held = holdTheWheel(400, 180, { level: 'quiet', fade: true });
    expect(last(held).session.cues.level).toBe('quiet');
    expect(new Set(cuesOf(held))).toStrictEqual(new Set(['your-pull', 'pull-off', 'last-wheel']));
    expect(groupRideFact(groupRideTimed(last(held).session, 0))?.level).toBe('quiet');
  });

  it('selects nothing with no power reading, and for a power that is no reading', () => {
    for (const power of [null, Number.NaN, -5]) {
      const held = holdTheWheel(200, power);
      expect(cuesOf(held)).toStrictEqual([]);
      expect(last(held).session.cue).toBeUndefined();
      // The line rode its rotation all the same: the rider was on the front.
      expect(held.some(({ session }) => session.role === 'on-front')).toBe(true);
    }
    expect(last(holdTheWheel(5, null)).strip.live).toBe(false);
  });

  it('the strip counts the pull down only while the rider is on the front, from its length to nothing', () => {
    const held = holdTheWheel(140, 180);
    const front = held.filter(({ session }) => session.role === 'on-front');
    const rest = held.filter(({ session }) => session.role !== 'on-front');
    expect(front.length).toBeGreaterThan(100);
    expect(rest.length).toBeGreaterThan(100);
    expect(rest.every(({ strip }) => strip.pullLeftSeconds === undefined)).toBe(true);
    const left = front.map(({ strip }) => strip.pullLeftSeconds as number);
    expect(left.every((seconds) => Number.isInteger(seconds) && seconds >= 0)).toBe(true);
    expect(left[0]).toBe(30);
    expect(last(left)).toBe(0);
    expect(
      left.every((seconds, index) => index === 0 || seconds <= (left[index - 1] as number)),
    ).toBe(true);
    // On the front there is no wheel ahead, and the place is what is drawn
    // (#3501): first of four once the bot that pulled off is drawn behind.
    expect(front.every(({ strip }) => strip.gapMetres === undefined)).toBe(true);
    expect(front.every(({ session, strip }) => strip.place === screenPlace(session))).toBe(true);
    expect(front.some(({ strip }) => strip.place === 1)).toBe(true);
  });

  /** The rider's first turn on the front: each frame's seconds left, and when the pull-off ask came, from its start. */
  function firstTurn(held: readonly Held[]): {
    readonly left: readonly number[];
    readonly askedAfterSeconds: number | undefined;
  } {
    const start = held.findIndex(({ session }) => session.role === 'on-front');
    const end = held.findIndex(
      ({ session }, index) => index > start && session.role !== 'on-front',
    );
    const turn = held.slice(start, end < 0 ? undefined : end);
    const asked = newCues(held).find(({ session }) => session.cue?.kind === 'pull-off');
    const from = (held[start]?.session.state.atMs ?? 0) / 1_000;
    return {
      left: turn.map(({ strip }) => strip.pullLeftSeconds as number),
      askedAfterSeconds:
        asked?.session.cue?.atSeconds === undefined
          ? undefined
          : asked.session.cue.atSeconds - from,
    };
  }

  it('starts the rider’s first pull at the length the setup chose: the strip counts it down and the ask comes at its end (#3700)', () => {
    const chosen = holdTheWheel(220, 180, undefined, 0, 60);
    const ridden = firstTurn(chosen);
    expect(ridden.left[0]).toBe(60);
    expect(ridden.left).toContain(0);
    // The ask at the end of the minute, to a window, where 30 s asked it half a minute in.
    expect(ridden.askedAfterSeconds).toBeGreaterThan(59);
    expect(ridden.askedAfterSeconds).toBeLessThan(61.5);
    const start = chosen[0]?.session;
    expect(start?.riderPullSeconds).toBe(60);
    expect(start?.state.rotation.riderPullMs).toBe(60_000);
    // And the ride keeps the length it was set up with, for a replay to hand the line.
    const end = last(chosen).session;
    expect(groupRideFact(groupRideTimed(end, 0))?.riderPullSeconds).toBe(60);

    // The control: a choice naming none rides the rotation's own 30 s, and keeps no length.
    const plain = holdTheWheel(120, 180);
    const own = firstTurn(plain);
    expect(own.left[0]).toBe(30);
    expect(own.askedAfterSeconds).toBeGreaterThan(29);
    expect(own.askedAfterSeconds).toBeLessThan(31.5);
    expect(groupRideFact(groupRideTimed(last(plain).session, 0))).not.toHaveProperty(
      'riderPullSeconds',
    );
  });

  it('starts at 30 s for a length the setup does not offer, and keeps the walkthrough’s own 15 s whatever is named (#3700)', () => {
    for (const other of [35, 5, 130, Number.NaN]) {
      const session = started({ riderPullSeconds: other });
      expect(session.riderPullSeconds, String(other)).toBe(30);
      expect(session.state.rotation.riderPullMs).toBeUndefined();
      expect(groupRideFact(groupRideTimed(session, 0))).not.toHaveProperty('riderPullSeconds');
    }
    expect(GROUP_RIDE_CODE_VERSION).toBeGreaterThanOrEqual(24);
    // A length chosen is set on the line at the start, before any step, as the walkthrough's is.
    expect(started({ riderPullSeconds: 60 }).state.rotation.riderPullMs).toBe(60_000);
    // Named 30 s is the rotation's own, set as a line named none.
    expect(started({ riderPullSeconds: 30 }).state).toStrictEqual(started().state);
    const walking = started({ bots: 3, walkthrough: true, riderPullSeconds: 60 });
    expect(walking.riderPullSeconds).toBe(15);
    expect(walking.state.rotation.riderPullMs).toBe(15_000);
    const kept = groupRideFact(groupRideTimed(walking, 0));
    expect(kept?.walkthrough).toBe(true);
    expect(kept).not.toHaveProperty('riderPullSeconds');
  });

  it('keeps a quiet mark in place of a third close-gap in a row, on the strip for its shown time, and never as a cue (#3446)', () => {
    // 3 m further off every wheel than the line's gap: over the 2 m band, inside the 5 m one.
    const held = holdTheWheel(200, 180, undefined, 3);
    const said = cuesOf(held).filter((kind) => kind === 'close-gap');
    expect(said).toStrictEqual(['close-gap', 'close-gap']);
    const marked = held.filter(
      ({ session }, index) =>
        session.mark !== undefined && session.mark !== held[index - 1]?.session.mark,
    );
    expect(marked.length).toBeGreaterThan(0);
    for (const { session, strip } of marked) {
      expect(session.mark?.kind).toBe('close-gap');
      expect(strip.mark).toBe('close-gap');
      // Kept with the instant it was kept at, on the group's clock.
      const at = session.mark?.atSeconds ?? Number.NaN;
      expect(at).toBeLessThanOrEqual(session.state.atMs / 1_000);
      expect(at).toBeGreaterThan(session.state.atMs / 1_000 - FRAME_MS / 1_000 - 1e-9);
    }
    // A mark is not a cue: the frame that keeps it selects none, so nothing is shown on the cue line, said or sounded.
    const first = marked[0] as Held;
    const before = held[held.indexOf(first) - 1] as Held;
    expect(first.session.cue).toBe(before.session.cue);
    // On the strip for its shown time and then gone.
    const shown = held.filter(
      ({ session, strip }) =>
        strip.mark !== undefined &&
        session.state.atMs / 1_000 - (session.mark?.atSeconds ?? Number.NaN) <
          GROUP_RIDE_MARK_SHOWN_SECONDS,
    );
    expect(shown.length).toBe(held.filter(({ strip }) => strip.mark !== undefined).length);
    const firstAt = first.session.mark?.atSeconds ?? Number.NaN;
    const after = held.find(
      ({ session }) =>
        session.mark === first.session.mark &&
        session.state.atMs / 1_000 - firstAt >= GROUP_RIDE_MARK_SHOWN_SECONDS,
    );
    expect(after).toBeDefined();
    expect(after?.strip.mark).toBeUndefined();
    // With no power reading, no mark at all.
    expect(
      holdTheWheel(200, null, undefined, 3).every(({ session }) => session.mark === undefined),
    ).toBe(true);
  });

  it('the strip reads the place in the line, the gap to the wheel ahead and both speeds', () => {
    const held = holdTheWheel(140, 180);
    const first = held[0] as Held;
    // At the press: last of four, a wheel gap behind the last bot.
    expect(first.strip.place).toBe(4);
    expect(first.strip.of).toBe(4);
    expect(first.strip.live).toBe(true);
    expect(first.strip.targetSpeed).toBe(THIRTY);
    for (const { session, strip } of held) {
      const { order } = session.state.rotation;
      const seat = order.indexOf(GROUP_RIDE_RIDER_ID);
      // #3501: the speed the line rides, its front's; and the place the screen shows.
      // #3543: with the rider on the front, the speed the line is asked to ride.
      const front = order[0] as string;
      expect(strip.groupSpeed).toBe(
        front === GROUP_RIDE_RIDER_ID ? session.groupSpeedMps : session.state.bots[front]?.speedMps,
      );
      expect(strip.place).toBe(screenPlace(session));
      if (seat > 0) {
        const wheel = session.state.bots[order[seat - 1] as string]?.distanceM ?? Number.NaN;
        // Open road between the wheels (#3633).
        expect(strip.gapMetres).toBeCloseTo(groupWheelGapM(wheel, session.rider.distanceM), 9);
        expect(strip.gapMetres).toBeGreaterThan(0);
      }
    }
    // The rider moved up the line as the bots took their turns.
    expect(new Set(held.map(({ strip }) => strip.place))).toStrictEqual(new Set([4, 3, 2, 1]));
    // The front's frames above include the rider easing after the ask, so their own speed and the line's differ there.
    expect(
      held.some(
        ({ session }) =>
          session.role === 'on-front' && session.rider.speedMps < session.groupSpeedMps - 0.5,
      ),
    ).toBe(true);
    // #3543: on the front, Group never reads back the rider's own speed. A
    // rider who carried 30 km/h onto a climb the line is asked to ride at
    // half that sees half that, not their own 30, so steering by it slows them.
    const onFront = held.find(({ session }) => session.role === 'on-front')?.session;
    expect(onFront).toBeDefined();
    const carried = {
      ...(onFront as GroupRideSession),
      groupSpeedMps: THIRTY / 2,
      rider: { ...(onFront as GroupRideSession).rider, speedMps: THIRTY },
    };
    expect(groupRideStrip(carried, true).groupSpeed).toBe(THIRTY / 2);
    // Level with the wheel ahead or past it, there is no gap to close.
    const session = first.session;
    const wheelAt = session.state.bots[last(session.botIds)]?.distanceM ?? Number.NaN;
    for (const past of [0, 1.5]) {
      const overlapped = { ...session, rider: { ...session.rider, distanceM: wheelAt + past } };
      expect(groupRideStrip(overlapped, true).gapMetres).toBeUndefined();
    }
  });
});

/**
 * The rider's place as the frame draws it (#3501): one more than the bots
 * `groupRideDrawing` puts ahead of them along the road at the newest tick.
 */
function screenPlace(session: GroupRideSession): number {
  const { raceBots } = groupRideDrawing(session, session.rider.distanceM, 0);
  return 1 + raceBots.filter((bot) => bot.distanceMetres > session.rider.distanceM).length;
}

/**
 * A scripted rider who holds the wheel (#3307): placed, frame by frame, a
 * wheel gap behind the member ahead of them in the line at that member's
 * speed; on the front, at the group's speed now, so they never fade; aside,
 * eased until they are behind the last wheel, then on it. `each` is the
 * rider's hands: it is handed the session before every frame and returns it,
 * pressed or not.
 */
function hold(
  from: GroupRideSession,
  seconds: number,
  each: (session: GroupRideSession, atMs: number) => GroupRideSession = (session) => session,
  until: (session: GroupRideSession) => boolean = () => false,
): GroupRideSession[] {
  const frames: GroupRideSession[] = [];
  const dt = FRAME_MS / 1_000;
  let session = from;
  let rider = from.rider;
  for (let at = FRAME_MS; at <= seconds * 1_000; at += FRAME_MS) {
    session = each(session, at - FRAME_MS);
    const { order } = session.state.rotation;
    const seat = order.indexOf(GROUP_RIDE_RIDER_ID);
    const wheelId = seat === 0 ? undefined : seat > 0 ? order[seat - 1] : order[order.length - 1];
    const wheel = wheelId === undefined ? undefined : session.state.bots[wheelId];
    let speedMps: number;
    if (wheel === undefined) {
      speedMps = session.groupSpeedMps;
    } else {
      // On the wheel at the line's spacing (#3633): a bike length and the wheel gap.
      const behind = wheel.distanceM - GROUP_LINE_SPACING_METRES - rider.distanceM;
      speedMps = Math.max(0, wheel.speedMps + Math.max(-1.5, Math.min(1.5, behind)));
    }
    rider = { distanceM: rider.distanceM + speedMps * dt, speedMps };
    session = stepGroupRideSession(session, {
      ticks: Math.round(dt / SIMULATION_STEP_SECONDS),
      rider,
      riderStopped: false,
    });
    frames.push(session);
    if (until(session)) break;
  }
  return frames;
}

/** The first frame at which the rider is on the front of a steady line, or a failure. */
function toTheFront(from: GroupRideSession, most = 400): GroupRideSession {
  // #4701: ridden no further than the frame it returns, where it rode all of
  // `most` and then looked for it.
  const steadyOnFront = (frame: GroupRideSession): boolean =>
    frame.role === 'on-front' && frame.phase === 'steady';
  const front = last(hold(from, most, undefined, steadyOnFront));
  if (!steadyOnFront(front)) throw new Error('the rider never reached the front');
  return front;
}

/** Each pull's puller, in order, over `frames`. */
function pullers(frames: readonly GroupRideSession[]): string[] {
  const by: string[] = [];
  for (const frame of frames) {
    const puller = frame.state.rotation.pull?.by;
    if (puller !== undefined && puller !== last(by)) by.push(puller);
  }
  return by;
}

/** The fact of a session tied to a recording begun at the press (combo merge of #3364's review and #3368). */
const factOf = (session: GroupRideSession) =>
  groupRideFact(groupRideTimed(session, 0)) as NonNullable<ReturnType<typeof groupRideFact>>;

describe('the pull-off press — #3307, ADR 0101 D-3.7', () => {
  it('on the front, ends the pull in the next decision window: the line is changing and the rider drifts back', () => {
    const front = toTheFront(started({ bots: 3 }));
    // Left alone, a rider who holds the group's speed is still on the front three seconds on.
    const unpressed = hold(front, 3);
    expect(unpressed.every((frame) => frame.role === 'on-front' && frame.phase === 'steady')).toBe(
      true,
    );
    const pressed = pressGroupPullOff(front);
    expect(pressed.pullOffPressed).toBe(true);
    // One decision window is a second: by then the rotation has had the press.
    const after = hold(pressed, 1.25);
    expect(last(after).phase).toBe('changing');
    expect(last(after).role).toBe('drifting-back');
    expect(last(after).state.rotation.aside).toBe(GROUP_RIDE_RIDER_ID);
    expect(last(after).state.rotation.order).toStrictEqual(front.state.rotation.order.slice(1));
    // The press was handed on once: the next step carries none.
    expect(after[0]?.pullOffPressed).toBe(false);
    // What the ride keeps says so too.
    expect(last(factOf(last(after)).log)).toMatchObject({
      phase: 'changing',
      role: 'drifting-back',
    });
  });

  it('moves the rider’s drawn lane one lane to the pull-off side, and back to the line’s once they are off it', () => {
    expect(GROUP_RIDE_PULL_OFF_SIDE).toBe('lane-left');
    const front = toTheFront(started({ bots: 3 }));
    expect(groupRideDrawing(front, 0, 0).steeredLateral).toBe(0);
    const frames = hold(pressGroupPullOff(front), 60);
    // Half a second on, the move of 0.4 s is done: the left-hand lane.
    const aside = groupRideDrawing(frames[1] as GroupRideSession, 0, 0);
    expect(aside.steeredLateral).toBe(LANE_OFFSETS_METRES[0]);
    expect(aside.steeringSpeed).toBe(0);
    // Mid-move on the first frame, heading left.
    const moving = stepGroupRideSession(pressGroupPullOff(front), {
      ticks: 2,
      rider: front.rider,
      riderStopped: false,
    });
    expect(groupRideDrawing(moving, 0, 0).steeredLateral).toBeLessThan(0);
    expect(groupRideDrawing(moving, 0, 0).steeredLateral).toBeGreaterThan(
      LANE_OFFSETS_METRES[0] as number,
    );
    expect(groupRideDrawing(moving, 0, 0).steeringSpeed).toBeLessThan(0);
    // Aside for as long as they drift back, and in the line's lane again once back on a wheel.
    for (const frame of frames.slice(2)) {
      if (frame.role === 'drifting-back') {
        expect(frame.riderSteer.offset).toBe(LANE_OFFSETS_METRES[0]);
      }
    }
    const back = frames.findIndex((frame) => frame.role === 'last-wheel');
    expect(back).toBeGreaterThan(0);
    expect(groupRideDrawing(frames[back + 4] as GroupRideSession, 0, 0).steeredLateral).toBe(0);
    // The simulation's rider was never handed any of it: the bots alone are laid out.
    expect(groupRideDrawing(last(frames), 123.4, 0).riderDistance).toBe(123.4);
  });

  it('#3442: a rider who pulls off and rides up the road beside the line is told so, and is not off the front', () => {
    const front = toTheFront(started({ bots: 3 }));
    /** After the press, aside at `overMps` over the group's speed now, with a live 250 W. */
    const pullOffAt = (overMps: number): GroupRideSession[] => {
      const frames: GroupRideSession[] = [];
      const dt = FRAME_MS / 1_000;
      let session = pressGroupPullOff(front);
      let rider = front.rider;
      for (let at = FRAME_MS; at <= 25_000; at += FRAME_MS) {
        const speedMps = session.groupSpeedMps + overMps;
        rider = { distanceM: rider.distanceM + speedMps * dt, speedMps };
        session = stepGroupRideSession(session, {
          ticks: Math.round(dt / SIMULATION_STEP_SECONDS),
          rider,
          riderStopped: false,
          powerWatts: 250,
          thresholdWatts: null,
        });
        frames.push(session);
      }
      return frames;
    };
    const aside = (frame: GroupRideSession): boolean =>
      frame.state.rotation.aside === GROUP_RIDE_RIDER_ID;
    const changeFrom = (pullOffAt(0).find(aside) as GroupRideSession).state.rotation.pull
      ?.fromMs as number;

    // 0.5 m/s over the line, beside it, too slow to be riding away on a break (2 km/h). The
    // cue says so while still aside: past the front, ease back into the line ...
    const away = pullOffAt(0.5);
    const told = away.filter((frame) => aside(frame) && frame.cue?.kind === 'past-front');
    expect(told.length).toBeGreaterThan(0);
    // ... never inside the change's grace, in which the line is yet to come by ...
    const firstTold = (told[0] as GroupRideSession).state.atMs;
    expect(firstTold - changeFrom).toBeGreaterThanOrEqual(ROTATION_RIDER_GRACE_MS);
    // ... and they are not off the front, which is a real break (ADR 0101, 2026-12-01): aside,
    // their standing is with the line, their role drifting back, and the strip is not *Ahead*.
    const beside = away.filter(aside);
    expect(beside.every((frame) => frame.state.noDrop.standing === 'with')).toBe(true);
    expect(beside.every((frame) => frame.role === 'drifting-back')).toBe(true);
    expect(beside.some((frame) => groupRideStrip(frame, true).ahead === true)).toBe(false);

    // A rider who eases as asked, or who only holds the line's speed, is not told past-front.
    for (const overMps of [-1, 0]) {
      expect(pullOffAt(overMps).some((frame) => frame.cue?.kind === 'past-front')).toBe(false);
    }
  });

  it('outside on-front, starts no rotation, changes no order and moves nothing', () => {
    const roles = new Set<string>();
    const pressedRide = hold(started({ bots: 3 }), 100, (session) => {
      if (session.role === 'on-front') return session;
      roles.add(session.role);
      // The very same session: no press is held, and the drawn lane stays.
      expect(pressGroupPullOff(session)).toBe(session);
      return pressGroupPullOff(session);
    });
    const plain = hold(started({ bots: 3 }), 100);
    // Pressed on every frame in every other role, the ride is the unpressed ride.
    expect(roles.size).toBeGreaterThan(2);
    expect(roles.has('second-wheel')).toBe(true);
    expect(last(pressedRide).log).toStrictEqual(last(plain).log);
    expect(last(pressedRide).state.rotation.order).toStrictEqual(last(plain).state.rotation.order);
    expect(pressedRide.every((frame) => frame.riderSteer.offset === 0)).toBe(true);
  });

  it('pressed 20 times in a second, is one pull-off and not a queue', () => {
    const front = toTheFront(started({ bots: 3 }));
    const once = hold(front, 200, (session, atMs) =>
      atMs === 0 ? pressGroupPullOff(session) : session,
    );
    // Five presses before each of four frames: twenty in the first second.
    let presses = 0;
    const mashed = hold(front, 200, (session, atMs) => {
      if (atMs >= 1_000) return session;
      let next = session;
      for (let press = 0; press < 5; press += 1) {
        next = pressGroupPullOff(next);
        presses += 1;
      }
      return next;
    });
    expect(presses).toBe(20);
    // The whole ride after, the rider's next pull included, is the one press's ride.
    expect(last(mashed).log).toStrictEqual(last(once).log);
    const turns = last(once).log.filter((entry) => entry.role === 'on-front');
    expect(turns.length).toBeGreaterThan(0);
    // And that next pull was not cut short by a press left over: it ran its target length.
    const again = once.findIndex(
      (frame, index) => index > 8 && frame.role === 'on-front' && frame.phase === 'steady',
    );
    expect(again).toBeGreaterThan(0);
    expect(once[again + 12]?.role).toBe('on-front');
    expect(mashed[again + 12]?.role).toBe('on-front');
  });
});

describe('what the ride keeps of the rider’s presses — #3307', () => {
  it('keeps a press taken on the front once however often it is pressed, and none made off it', () => {
    const from = started({ bots: 3 });
    // Nothing pressed: the fact has no such field, as a ride before #3307 had none.
    expect('presses' in factOf(last(hold(from, 5)))).toBe(false);
    expect('presses' in factOf(pressGroupPullOff(from))).toBe(false);

    const front = toTheFront(from);
    let pressed = front;
    for (let press = 0; press < 20; press += 1) pressed = pressGroupPullOff(pressed);
    const at = front.state.atMs / 1_000;
    expect(at).toBeGreaterThan(0);
    expect(factOf(pressed).presses).toStrictEqual([{ at, press: 'pull-off' }]);
    // It rides on with the ride, beside the log.
    const after = last(hold(pressed, 5));
    expect(factOf(after).presses).toStrictEqual([{ at, press: 'pull-off' }]);
    // Kept under the rules that had presses: 2, and every version since (#3425's is 3).
    expect(factOf(after).version).toBe(GROUP_RIDE_CODE_VERSION);
    expect(GROUP_RIDE_CODE_VERSION).toBeGreaterThanOrEqual(2);
  });

  it('keeps each sit-in choice with its ride time, in order, and no choice that changed nothing', () => {
    const from = started({ bots: 3 });
    const sat = setGroupSitIn(setGroupSitIn(from, false), true);
    const later = last(hold(setGroupSitIn(sat, true), 12));
    const out = setGroupSitIn(later, false);
    expect(factOf(out).presses).toStrictEqual([
      { at: 0, press: 'sit-in' },
      { at: 12, press: 'sit-out' },
    ]);
  });

  it('stops at the most it holds, and says a press was left out', () => {
    let session = started({ bots: 3 });
    for (let choice = 0; choice < GROUP_RIDE_LOG_MOST; choice += 1) {
      session = setGroupSitIn(session, choice % 2 === 0);
    }
    expect(factOf(session).presses).toHaveLength(GROUP_RIDE_LOG_MOST);
    expect(factOf(session).logCut).toBeUndefined();
    session = setGroupSitIn(session, !session.sittingIn);
    expect(factOf(session).presses).toHaveLength(GROUP_RIDE_LOG_MOST);
    expect(factOf(session).logCut).toBe(true);
  });
});

describe('what the ride keeps of the corrections — #3383, ADR 0101 D-5.6, D-5.8', () => {
  // A rider who rides the line 3 m off the wheel: over the cue's 2 m, inside the wheel band.
  const frames = rideLine({ seconds: 150, wheelGapMetres: 3, powerWatts: 180 });
  const end = last(frames).session;

  it('keeps each correction said and each quiet mark, in order, on the group’s clock', () => {
    const kept = factOf(end).corrections ?? [];
    // Said twice in a row, then kept quiet: the selector's own limit.
    expect(kept.slice(0, CUE_SAME_CORRECTION_MOST + 1)).toStrictEqual([
      { at: kept[0]?.at, kind: 'close-gap', quiet: false },
      { at: kept[1]?.at, kind: 'close-gap', quiet: false },
      { at: kept[2]?.at, kind: 'close-gap', quiet: true },
    ]);
    kept.forEach((each, index) => {
      expect(CUE_CORRECTION_KINDS).toContain(each.kind);
      expect(each.at).toBeGreaterThan(kept[index - 1]?.at ?? 0);
      expect(each.at).toBeLessThanOrEqual(end.state.atMs / 1_000);
    });
    // Every quiet mark the selector counted, and every correction it had shown.
    const quiet = kept.filter((each) => each.quiet).length;
    expect(quiet).toBe(Object.values(end.cues.marks).reduce((sum, count) => sum + count, 0));
    expect(quiet).toBeGreaterThan(0);
    const shown = frames
      .map(({ session }) => session.cue)
      .filter((cue, index, all) => cue !== undefined && cue !== all[index - 1])
      .filter((cue) => (CUE_CORRECTION_KINDS as readonly string[]).includes(cue?.kind ?? ''));
    expect(kept.filter((each) => !each.quiet).map((each) => [each.at, each.kind])).toStrictEqual(
      shown.map((cue) => [cue?.atSeconds, cue?.kind]),
    );
  });

  it('keeps an empty list for a ride in which none was returned', () => {
    // No power reading, so no cue and no mark at all (ADR 0101 D-6.11).
    const quiet = last(rideLine({ seconds: 60, wheelGapMetres: 3 })).session;
    expect(factOf(quiet).corrections).toStrictEqual([]);
  });

  it('stops at the most it holds, and says a correction was left out', () => {
    const at = frames.find(({ session }) => session.corrections.length > 0);
    if (at === undefined) throw new Error('no correction was returned');
    const index = frames.indexOf(at);
    const before = frames[index - 1]?.session;
    if (before === undefined) throw new Error('a correction on the first frame');
    const full: GroupRideSession = {
      ...before,
      corrections: Array.from({ length: GROUP_RIDE_LOG_MOST }, () => ({
        at: 0,
        kind: 'surging' as const,
        quiet: false,
      })),
    };
    const next = stepGroupRideSession(full, {
      ticks: 1,
      rider: at.session.rider,
      riderStopped: false,
      powerWatts: 180,
    });
    expect(next.corrections).toBe(full.corrections);
    expect(factOf(next).logCut).toBe(true);
    expect(factOf(before).logCut).toBeUndefined();
  });
});

describe('the sit-in choice — #3307, ADR 0101 D-3.7', () => {
  it('never gives a rider who sits in the front through three rotations, and gives it back at the next turn once off', () => {
    const from = started({ bots: 3 });
    // The same line without the choice: the rider is on the front inside the first rotation.
    const onFront = (frame: GroupRideSession): boolean => frame.role === 'on-front';
    expect(onFront(last(hold(from, 200, undefined, onFront)))).toBe(true);

    const sitting = setGroupSitIn(from, true);
    expect(setGroupSitIn(sitting, true)).toBe(sitting);
    const sat = hold(sitting, 420);
    // Three rotations of the three bots: nine pulls, and the rider on the front in none.
    const pulls = pullers(sat);
    expect(pulls.length).toBeGreaterThanOrEqual(9);
    expect(pulls).not.toContain(GROUP_RIDE_RIDER_ID);
    expect(sat.some((frame) => frame.role === 'on-front')).toBe(false);
    expect(sat.some((frame) => frame.role === 'sitting-in')).toBe(true);
    for (const id of from.botIds) {
      expect(pulls.filter((by) => by === id).length).toBeGreaterThanOrEqual(3);
    }

    // Off again: the rider is back in the order and takes the front within one rotation.
    const off = setGroupSitIn(last(sat), false);
    expect(off.state.rotation.order).toContain(GROUP_RIDE_RIDER_ID);
    const back = hold(off, 200, undefined, onFront);
    expect(onFront(last(back))).toBe(true);
    expect(pullers(back).length).toBeLessThanOrEqual(from.botIds.length + 1);
  });
});

describe('the line held for the rider on the strip — #3421', () => {
  it('says the line is waiting while it waits or regroups, and nothing while it rides', () => {
    const session = started();
    expect(groupRideStrip(session, true).waiting).toBeUndefined();
    /**
     * `session` with the line in `phase`, held so for the rider or not, told of
     * or not (#3593), and the rider standing off the wheel behind it unless
     * said (#3632).
     */
    const inPhase = (
      phase: GroupRideSession['phase'],
      told: boolean,
      standing: GroupRideSession['state']['noDrop']['standing'] = 'gapped',
    ): GroupRideSession => ({
      ...session,
      phase,
      state: {
        ...session.state,
        noDrop: {
          ...session.state.noDrop,
          hold: phase === 'waiting' || phase === 'regrouping' ? phase : null,
          told,
          standing,
        },
      },
    });
    for (const phase of ['waiting', 'regrouping'] as const) {
      for (const standing of ['gapped', 'off-the-back', 'dropped'] as const) {
        const strip = groupRideStrip(inPhase(phase, true, standing), true);
        expect(strip.waiting, `${phase}, ${standing}`).toBe(true);
        expect(strip.pacing, `${phase}, ${standing}`).toBeUndefined();
      }
      // #3632: with the line, on a wheel or its front, it is not waiting for them.
      const withIt = groupRideStrip(inPhase(phase, true, 'with'), true);
      expect(withIt.waiting, phase).toBeUndefined();
      expect(withIt.pacing, phase).toBe(true);
      // Stopped, they are waited for wherever they are.
      const stopped = groupRideStrip({ ...inPhase(phase, true, 'with'), stopped: true }, true);
      expect(stopped.waiting, phase).toBe(true);
      expect(stopped.pacing, phase).toBeUndefined();
      // Off the front the strip says Ahead, and neither.
      const ahead = groupRideStrip(inPhase(phase, true, 'off-the-front'), true);
      expect([ahead.waiting, ahead.pacing]).toStrictEqual([undefined, undefined]);
    }
    expect(groupRideStrip(inPhase('waiting', false, 'with'), true).pacing).toBeUndefined();
    // A wait the rider is not told of, a soft wait or a set-off, says nothing (#3593).
    expect(groupRideStrip(inPhase('waiting', false), true).waiting).toBeUndefined();
    for (const phase of ['steady', 'changing', 'latching'] as const) {
      expect(groupRideStrip(inPhase(phase, false), true).waiting).toBeUndefined();
    }
  });
});

describe('a drop ride — #3420', () => {
  /**
   * A rider placed frame by frame behind the group's last bot: on its wheel
   * for 20 s, 40 m behind it, beyond the reach, from 20 s to 45 s, and on its
   * wheel again after (the rider is read and never written, so a test may
   * place them). Each frame's session and the strip the HUD reads.
   */
  function dropAndComeBack(
    kind: GroupRideKind | undefined,
    coaching?: { readonly level: CueLevel; readonly fade: boolean },
  ) {
    let session = started({
      bots: 3,
      ...(kind === undefined ? {} : { kind }),
      ...(coaching === undefined ? {} : { coaching }),
    });
    const frames: { session: GroupRideSession; strip: ReturnType<typeof groupRideStrip> }[] = [];
    const frame = FRAME_MS / 1_000;
    for (let at = FRAME_MS; at <= 70_000; at += FRAME_MS) {
      const bots = session.botIds.map((id) => session.state.bots[id]);
      const lastBot = bots.reduce((low, bot) =>
        bot !== undefined && (low === undefined || bot.distanceM < low.distanceM) ? bot : low,
      );
      // Open road, and a bike length: the odometers (#3633).
      const behind =
        GROUP_BIKE_LENGTH_METRES + (at > 20_000 && at <= 45_000 ? 40 : BOT_TACTIC_WHEEL_GAP_METRES);
      const speedMps = lastBot?.speedMps ?? THIRTY;
      session = stepGroupRideSession(session, {
        ticks: Math.round(frame / SIMULATION_STEP_SECONDS),
        rider: { distanceM: (lastBot?.distanceM ?? 0) + speedMps * frame - behind, speedMps },
        riderStopped: false,
        powerWatts: 150,
        thresholdWatts: null,
      });
      frames.push({ session, strip: groupRideStrip(session, true) });
    }
    return frames;
  }
  const drop = dropAndComeBack('drop');

  it('rides the road as a drop ride: the rider warned, dropped, and back on the last wheel', () => {
    expect(drop[0]?.session.road.kind).toBe('drop');
    const roles = drop.map(({ session }) => session.role);
    const warned = roles.indexOf('off-the-back');
    const dropped = roles.indexOf('dropped');
    expect(warned).toBeGreaterThan(0);
    expect(dropped).toBeGreaterThan(warned);
    const back = roles.findIndex((role, index) => index > dropped && role !== 'dropped');
    expect(roles[back]).toBe('last-wheel');
    // The group never waited for them.
    expect(drop.every(({ session }) => session.phase !== 'waiting')).toBe(true);
  });

  it('selects the warning, then dropped, then back-in-line, each once, for the HUD and the announcer', () => {
    const kinds = drop
      .filter(({ session }, index) => session.cue !== drop[index - 1]?.session.cue)
      .map(({ session }) => session.cue?.kind);
    const after = kinds.slice(kinds.indexOf('drop-warning'));
    expect(after.slice(0, 3)).toEqual(['drop-warning', 'dropped', 'back-in-line']);
    expect(kinds.filter((kind) => kind === 'drop-warning')).toHaveLength(1);
    expect(kinds.filter((kind) => kind === 'dropped')).toHaveLength(1);
  });

  it('gives the strip the countdown while warned, and the gap to the group while dropped', () => {
    const warned = drop.filter(({ session }) => session.role === 'off-the-back');
    const counted = warned.map(({ strip }) => strip.warningLeftSeconds);
    expect(counted[0]).toBe(GROUP_DROP_WARNING_MS / 1_000);
    expect(counted.every((left) => left !== undefined && left >= 0)).toBe(true);
    expect(counted.at(-1)).toBeLessThanOrEqual(1);
    // combo-1128c: warned 40 m behind the last bot, the strip says where the
    // rider is, last and off the back, never the seat in the line being lost.
    const settled = warned.slice(4);
    expect(settled.length).toBeGreaterThan(10);
    for (const { strip } of settled) {
      expect(strip.place).toBe(strip.of);
      expect(strip.offBackMetres).toBeGreaterThan(30);
    }
    const dropped = drop.filter(({ session }) => session.role === 'dropped');
    expect(dropped.length).toBeGreaterThan(40);
    for (const { strip } of dropped.slice(4, -8)) {
      expect(strip.droppedMetres).toBeGreaterThan(30);
      expect(strip.warningLeftSeconds).toBeUndefined();
    }
    const inLine = drop.filter(
      ({ session }) => session.role !== 'dropped' && session.role !== 'off-the-back',
    );
    expect(inLine.every(({ strip }) => strip.droppedMetres === undefined)).toBe(true);
    expect(inLine.every(({ strip }) => strip.warningLeftSeconds === undefined)).toBe(true);
    expect(inLine.every(({ strip }) => strip.offBackMetres === undefined)).toBe(true);
    expect(dropped.every(({ strip }) => strip.offBackMetres === undefined)).toBe(true);
  });

  it('at Remind and Quiet selects both drop kinds, and at Quiet the strip is Off the back and Dropped (#3420 with #3422)', () => {
    for (const level of ['remind', 'quiet'] as const) {
      const ridden = dropAndComeBack('drop', { level, fade: false });
      const kinds = ridden
        .filter(({ session }, index) => session.cue !== ridden[index - 1]?.session.cue)
        .map(({ session }) => session.cue?.kind);
      expect(kinds, level).toContain('drop-warning');
      expect(kinds, level).toContain('dropped');
    }
    const quiet = dropAndComeBack('drop', { level: 'quiet', fade: false });
    const label = (strip: ReturnType<typeof groupRideStrip>) =>
      groupRideReadings(strip, 'metric')[0]?.label;
    const offBack = quiet.filter(({ strip }) => strip.offBackMetres !== undefined);
    const dropped = quiet.filter(({ strip }) => strip.droppedMetres !== undefined);
    expect(offBack.length).toBeGreaterThan(10);
    expect(dropped.length).toBeGreaterThan(40);
    // Quiet labels the strip: it is on, and the more urgent field wins over it.
    expect(offBack.every(({ strip }) => strip.quiet !== undefined)).toBe(true);
    expect(offBack.every(({ strip }) => label(strip) === GROUP_RIDE_TEXT.offTheBack)).toBe(true);
    expect(dropped.every(({ strip }) => label(strip) === GROUP_RIDE_TEXT.dropped)).toBe(true);
  });

  it('keeps the kind with the ride, and the dropped entries in its log', () => {
    const end = last(drop).session;
    const fact = groupRideFact(groupRideTimed(end, end.state.atMs / 1_000));
    expect(fact?.kind).toBe('drop');
    expect(fact?.version).toBe(GROUP_RIDE_CODE_VERSION);
    expect(fact?.log.map((entry) => entry.role)).toContain('dropped');
    // A no-drop ride names no kind, as every ride kept before #3420.
    const noDrop = last(dropAndComeBack(undefined)).session;
    const kept = groupRideFact(groupRideTimed(noDrop, 0));
    expect(kept).not.toHaveProperty('kind');
    expect(kept?.log.map((entry) => entry.role)).not.toContain('dropped');
  });
});

describe('what the rider is told of a wait — #3593, the owner’s ruling of 2026-12-01', () => {
  /**
   * A rider placed frame by frame behind the line (the rider is read and never
   * written, so a test may place them): `behind(seconds)` metres behind its
   * last bot, the sweep not counted, at that bot's speed; from `stoppedFrom`
   * seconds they stand where they are with the caller's word that they have
   * stopped. Sitting in, so the rotation never has them on the front and
   * there is always a wheel ahead of them. Each frame's session, the strip,
   * and the HUD's two readings.
   */
  function placed(behind: (seconds: number) => number, seconds: number, stoppedFrom?: number) {
    let session = setGroupSitIn(started({ bots: 3 }), true);
    const frames: {
      seconds: number;
      session: GroupRideSession;
      strip: ReturnType<typeof groupRideStrip>;
      group: ReturnType<typeof groupRideReadings>[number] | undefined;
    }[] = [];
    const frame = FRAME_MS / 1_000;
    let stoodAt: number | undefined;
    for (let at = FRAME_MS; at <= seconds * 1_000; at += FRAME_MS) {
      // The bot no-drop measures them from: the last ahead of their seat, the sweep not counted.
      const { sweep } = session.state.noDrop;
      const { order } = session.state.rotation;
      const ahead = order.slice(0, order.indexOf(GROUP_RIDE_RIDER_ID));
      const nearest = last(ahead);
      const tail = session.state.bots[
        ahead.length > 1 && nearest === sweep ? (ahead[ahead.length - 2] as string) : nearest
      ] as { readonly distanceM: number; readonly speedMps: number };
      const stopped = stoppedFrom !== undefined && at / 1_000 > stoppedFrom;
      // `behind` is open road between the wheels (#3633), as the rules read it.
      const riding =
        tail.distanceM + tail.speedMps * frame - GROUP_BIKE_LENGTH_METRES - behind(at / 1_000);
      if (stopped) stoodAt ??= session.rider.distanceM;
      session = stepGroupRideSession(session, {
        ticks: Math.round(frame / SIMULATION_STEP_SECONDS),
        rider: stopped
          ? { distanceM: stoodAt as number, speedMps: 0 }
          : { distanceM: riding, speedMps: tail.speedMps },
        riderStopped: stopped,
        // Stopped, the reading still live, as a pause was until #3621: with none the cue
        // line is silent (D-6.11). The rules still take the word; `GameView` now says it only
        // with no reading.
        powerWatts: stopped ? 0 : 150,
        thresholdWatts: null,
      });
      const strip = groupRideStrip(session, true);
      frames.push({
        seconds: at / 1_000,
        session,
        strip,
        group: groupRideReadings(strip, 'imperial')[1],
      });
    }
    return frames;
  }
  /** On the wheel to 40 s; then the gap opens half a metre a second to 14 m at 56 s, and holds. */
  const opening = (seconds: number): number =>
    seconds <= 40 ? BOT_TACTIC_WHEEL_GAP_METRES : Math.min(14, 6 + (seconds - 40) / 2);
  /** The same, and from 60 s on out to 20 m, past the wait's 15 m. */
  const lost = (seconds: number): number =>
    seconds <= 60 ? opening(seconds) : Math.min(20, 14 + (seconds - 60));
  const cuesOf = (frames: ReturnType<typeof placed>) =>
    frames
      .filter(({ session }, index) => session.cue !== frames[index - 1]?.session.cue)
      .map(({ session, seconds }) => ({ kind: session.cue?.kind, seconds }));

  it('shows nothing and says nothing for the soft ease: a gap that keeps opening inside 15 m', () => {
    const frames = placed(opening, 60);
    const soft = frames.filter(({ session }) => session.state.noDrop.softWait);
    // The ease itself is as it was: the line waits, soft, under the plan's speed.
    expect(soft.length).toBeGreaterThan(20);
    expect(soft.every(({ session }) => session.phase === 'waiting')).toBe(true);
    expect(soft.every(({ session }) => session.state.noDrop.behindM <= 15)).toBe(true);
    const plan = last(soft).session.road.plan.speedNowAt(0);
    expect(last(soft).session.groupSpeedMps).toBeLessThan(plan);
    expect(last(soft).session.groupSpeedMps).toBeGreaterThanOrEqual(plan * 0.92 - 1e-9);
    // Nothing on the Group field, and no cue.
    expect(frames.every(({ strip }) => strip.waiting === undefined)).toBe(true);
    expect(frames.every(({ group }) => group?.value !== GROUP_RIDE_TEXT.waiting)).toBe(true);
    expect(last(soft).group?.unit).not.toBe('');
    expect(cuesOf(frames).map((each) => each.kind)).not.toContain('regroup');
  });

  it('shows Waiting for you and says the cue for a real wait, from past 15 m and not before', () => {
    const frames = placed(lost, 75);
    const told = frames.filter(({ strip }) => strip.waiting === true);
    expect(told.length).toBeGreaterThan(20);
    // From the first window past 15 m (61 s on), not through the soft ease before it.
    expect(told[0]?.seconds).toBeGreaterThan(61);
    expect(told[0]?.seconds).toBeLessThanOrEqual(63);
    expect(told[0]?.session.state.noDrop.behindM).toBeGreaterThan(15);
    expect(told.every(({ session }) => !session.state.noDrop.softWait)).toBe(true);
    expect(told[0]?.group).toMatchObject({
      value: GROUP_RIDE_TEXT.waiting,
      detail: GROUP_RIDE_TEXT.forYou,
    });
    const regroups = cuesOf(frames).filter((each) => each.kind === 'regroup');
    expect(regroups).toHaveLength(1);
    expect(regroups[0]?.seconds).toBeGreaterThan(61);
    expect(regroups[0]?.seconds).toBeLessThanOrEqual(64);
  });

  it('shows it and says it for a rider who has stopped, on the wheel', () => {
    const frames = placed(() => BOT_TACTIC_WHEEL_GAP_METRES, 50, 40);
    const told = frames.filter(({ strip }) => strip.waiting === true);
    expect(told[0]?.seconds).toBeGreaterThan(40);
    expect(told[0]?.seconds).toBeLessThanOrEqual(41.25);
    // A stop, not a distance: they are still inside the wheel band.
    expect(told[0]?.session.state.noDrop.behindM).toBeLessThan(5);
    expect(last(frames).strip.waiting).toBe(true);
    expect(frames.filter(({ seconds }) => seconds <= 40).every(({ strip }) => !strip.waiting)).toBe(
      true,
    );
    const regroups = cuesOf(frames).filter((each) => each.kind === 'regroup');
    expect(regroups).toHaveLength(1);
    expect(regroups[0]?.seconds).toBeLessThanOrEqual(42);
  });

  /** {@link lost} to 70 s; then back toward the line, to sit three metres off its wheel. */
  const backOnTheWheel = (seconds: number): number =>
    seconds <= 70 ? lost(seconds) : Math.max(3, 20 - (seconds - 70) * 2);

  it('#3632: on the wheel of a line still held for them, reads its speed and Riding at your pace, never Waiting for you', () => {
    const frames = placed(backOnTheWheel, 110);
    // Waited for past 15 m, and told so, as before.
    const waited = frames.filter(({ strip }) => strip.waiting === true);
    expect(waited.length).toBeGreaterThan(20);
    expect(waited[0]?.session.state.noDrop.behindM).toBeGreaterThan(15);
    // Every frame that says it has them off the wheel, or not yet back inside the 3.5 m it
    // is held to once said (the review of #3637): never on the wheel itself.
    for (const { session, seconds } of waited) {
      expect(session.state.noDrop.behindM, `${String(seconds)} s`).toBeGreaterThan(
        GROUP_WAITING_BACK_METRES,
      );
    }
    // Back three metres off the wheel, the line is still held for them: a wait ends only
    // once they have sat inside its 1 m band for 3 s, or have stopped closing for 5 s.
    const back = frames.filter(
      ({ seconds, session }) =>
        seconds > 70 &&
        session.state.noDrop.behindM <= GROUP_WAITING_BACK_METRES &&
        session.state.noDrop.hold === 'waiting',
    );
    // Two seconds of it here: this rider stops closing as they arrive, and the wait lets go.
    expect(back.length).toBeGreaterThanOrEqual(8);
    for (const { strip, group, seconds } of back) {
      expect(strip.waiting, `${String(seconds)} s`).toBeUndefined();
      expect(strip.pacing, `${String(seconds)} s`).toBe(true);
      expect(group?.value, `${String(seconds)} s`).not.toBe(GROUP_RIDE_TEXT.waiting);
      expect(group?.value).toMatch(/^\d+$/);
      expect(group?.unit).toBe('mph');
      expect(group?.detail).toBe(GROUP_RIDE_TEXT.atYourPace);
    }
    // The gap the strip reads there is inside the wheel band, as on the tablet (2 ft).
    expect(last(back).strip.gapMetres).toBeLessThanOrEqual(5);
    // Said once, when the line began to wait for them past 15 m, and not again as they came
    // back: the cue was never the strip's fault, and is unchanged.
    const regroups = cuesOf(frames).filter((each) => each.kind === 'regroup');
    expect(regroups).toHaveLength(1);
    expect(regroups[0]?.seconds).toBeLessThanOrEqual(64);
  });

  it('#3632: says it once for the hold: back on the wheel and off it again while the line still holds, nothing more', () => {
    // Off to 20 m, back to three, out to 4.6 m for a second, and then out to nine, all in the
    // one hold. Measured: 8 frames of Riding at your pace, 4 of them out past 4 m, and 20
    // frames off the wheel after.
    const yoyo = (seconds: number): number =>
      seconds <= 79.75
        ? backOnTheWheel(seconds)
        : seconds <= 80.9
          ? 4.6
          : Math.min(9, 4.6 + (seconds - 80.9) * 4);
    const frames = placed(yoyo, 90);
    const onIt = frames.filter(({ strip }) => strip.pacing === true);
    expect(onIt.length).toBeGreaterThanOrEqual(7);
    // Once it has read Riding at your pace, it reads that for as long as the line holds and
    // the rider is within the 5 m band: out past the 3.5 m it came back at is not Waiting
    // again (the re-review of #3637: the reading is held both ways).
    const within = frames.filter(
      ({ seconds, session }) =>
        seconds >= (onIt[0]?.seconds ?? Number.POSITIVE_INFINITY) &&
        session.state.noDrop.hold === 'waiting' &&
        session.state.noDrop.behindM <= 5,
    );
    const outPast = within.filter(
      ({ session }) => session.state.noDrop.behindM > GROUP_WAITING_BACK_METRES + 0.5,
    );
    expect(within.length).toBeGreaterThanOrEqual(7);
    expect(outPast.length).toBeGreaterThanOrEqual(3);
    expect(within.every(({ strip }) => strip.pacing === true && strip.waiting === undefined)).toBe(
      true,
    );
    // Off the wheel again, the line still holding for them: the strip follows the road.
    const after = frames.filter(
      ({ seconds, session }) =>
        seconds > last(onIt).seconds &&
        session.state.noDrop.hold === 'waiting' &&
        session.state.noDrop.behindM > 5,
    );
    expect(after.length).toBeGreaterThanOrEqual(18);
    expect(after.every(({ strip }) => strip.waiting === true)).toBe(true);
    expect(cuesOf(frames).filter((each) => each.kind === 'regroup')).toHaveLength(1);
  });

  it('#3632: does not flip at the band’s edge: a rider alternating 4.6 m and 5.4 m off the wheel reads one thing', () => {
    // Off to 20 m and waited for; back to the edge of the 5 m band, a second either side of it.
    const atTheEdge = (seconds: number): number =>
      seconds <= 77 ? backOnTheWheel(seconds) : Math.floor(seconds) % 2 === 0 ? 4.6 : 5.4;
    const frames = placed(atTheEdge, 130);
    const edge = frames.filter(
      ({ seconds, session }) => seconds > 78 && noDropWaitTold(session.state.noDrop),
    );
    // The line holds for them through it, and their standing does alternate.
    expect(edge.length).toBeGreaterThan(100);
    const standings = edge.map(({ session }) => session.state.noDrop.standing);
    expect(
      standings.filter((each, at) => at > 0 && each !== standings[at - 1]).length,
    ).toBeGreaterThan(20);
    // The reading does not: Waiting for you throughout, with at most one change.
    const readings = edge.map(({ strip }) => (strip.waiting === true ? 'waiting' : 'pacing'));
    expect(
      readings.filter((each, at) => at > 0 && each !== readings[at - 1]).length,
    ).toBeLessThanOrEqual(1);
    expect(readings[0]).toBe('waiting');
    expect(edge.every(({ strip }) => strip.waiting !== true || strip.pacing === undefined)).toBe(
      true,
    );
  });

  it('#3632: comes back to Riding at your pace once the rider is inside 3.5 m, and not at 4.6 m', () => {
    expect(GROUP_WAITING_BACK_METRES).toBe(3.5);
    // Waited for, then two seconds at 4.6 m, then in to 3 m.
    const closing = (seconds: number): number =>
      seconds <= 77 ? backOnTheWheel(seconds) : seconds <= 79.5 ? 4.6 : 3;
    const frames = placed(closing, 84);
    const held = frames.filter(
      ({ seconds, session }) => seconds > 78 && noDropWaitTold(session.state.noDrop),
    );
    const at46 = held.filter(({ seconds }) => seconds <= 79.5);
    const at3 = held.filter(({ seconds }) => seconds > 80.25);
    expect(at46.length).toBeGreaterThanOrEqual(4);
    expect(at46.every(({ strip }) => strip.waiting === true)).toBe(true);
    expect(at3.length).toBeGreaterThanOrEqual(2);
    expect(at3.every(({ strip }) => strip.pacing === true && strip.waiting === undefined)).toBe(
      true,
    );
  });

  it('#3632: holds the reading only while the line holds: sat at 4.6 m until the wait lets go, the strip says neither', () => {
    const frames = placed((seconds) => (seconds <= 77 ? backOnTheWheel(seconds) : 4.6), 95);
    const end = last(frames);
    expect(noDropWaitTold(end.session.state.noDrop)).toBe(false);
    expect(end.session.state.noDrop.behindM).toBeGreaterThan(GROUP_WAITING_BACK_METRES);
    expect([end.strip.waiting, end.strip.pacing]).toStrictEqual([undefined, undefined]);
    // And it was Waiting for you there for as long as the line did hold.
    const held = frames.filter(
      ({ seconds, session }) => seconds > 78.5 && noDropWaitTold(session.state.noDrop),
    );
    expect(held.length).toBeGreaterThanOrEqual(4);
    expect(held.every(({ strip }) => strip.waiting === true)).toBe(true);
  });

  it('reads the gap to the line, not to the sweep sat with the rider, so the two fields agree', () => {
    const frames = placed(lost, 75);
    const swept = frames.filter(
      ({ session, seconds }) => session.state.noDrop.sweep !== null && seconds > 64,
    );
    expect(swept.length).toBeGreaterThan(10);
    for (const { session, strip } of swept) {
      const sweep = session.state.bots[session.state.noDrop.sweep as string];
      // The sweep is within a few metres of them; the line they are waited for by is not.
      expect((sweep?.distanceM ?? 0) - session.rider.distanceM).toBeLessThan(8);
      expect(strip.gapMetres).toBeGreaterThan(10);
      expect(Math.abs((strip.gapMetres ?? 0) - session.state.noDrop.behindM)).toBeLessThan(2);
    }
  });
});

describe('a paused ride freezes the whole group — #3621, the owner’s ruling of 2026-12-01', () => {
  /** A rider on rails at `speedMps` from where `session` has them: one frame's step. */
  const framed = (
    session: GroupRideSession,
    speedMps: number,
    more: { readonly paused?: boolean; readonly stopped?: boolean; readonly watts?: number | null },
  ): GroupRideSession =>
    stepGroupRideSession(session, {
      ticks: FRAME_MS / 1_000 / SIMULATION_STEP_SECONDS,
      rider: {
        distanceM: session.rider.distanceM + speedMps * (FRAME_MS / 1_000),
        speedMps,
      },
      riderStopped: more.stopped ?? false,
      paused: more.paused ?? false,
      powerWatts: more.watts === undefined ? 150 : more.watts,
      thresholdWatts: null,
    });

  /** `seconds` of frames from `session`, the rider holding the wheel ahead of their seat. */
  function onTheWheel(session: GroupRideSession, seconds: number): GroupRideSession {
    let riding = session;
    for (let at = FRAME_MS; at <= seconds * 1_000; at += FRAME_MS) {
      const { order } = riding.state.rotation;
      const seat = order.indexOf(GROUP_RIDE_RIDER_ID);
      const wheel = riding.state.bots[order[seat - 1] ?? ''];
      const speedMps =
        wheel === undefined
          ? riding.groupSpeedMps
          : (wheel.distanceM +
              wheel.speedMps * (FRAME_MS / 1_000) -
              GROUP_LINE_SPACING_METRES -
              riding.rider.distanceM) /
            (FRAME_MS / 1_000);
      riding = framed(riding, Math.max(0, speedMps), {});
    }
    return riding;
  }

  /** The session after `seconds` of paused frames, the rider as the pause found them. */
  function pausedFor(session: GroupRideSession, seconds: number): GroupRideSession {
    let held = session;
    for (let at = FRAME_MS; at <= seconds * 1_000; at += FRAME_MS) {
      held = stepGroupRideSession(held, {
        ticks: FRAME_MS / 1_000 / SIMULATION_STEP_SECONDS,
        rider: held.rider,
        riderStopped: false,
        paused: true,
        powerWatts: 150,
        thresholdWatts: null,
      });
    }
    return held;
  }

  it('across a 60 s pause: every bot’s odometer, the plan’s elapsed, the pull’s timer and the cue clock are as they were', () => {
    // Forty seconds in: the line rotating, a bot on the front with its pull's timer running.
    const before = onTheWheel(started(), 40);
    expect(before.state.rotation.pull).not.toBeNull();
    const after = pausedFor(before, 60);
    // The whole of the rules' state, the object it was: the clock, every bot, the rotation
    // and its pull, no-drop, and the ledger the plan's elapsed time is read from.
    expect(after.state).toBe(before.state);
    expect(after.state.atMs).toBe(40_000);
    for (const id of before.botIds) {
      expect(after.state.bots[id]?.distanceM, id).toBe(before.state.bots[id]?.distanceM);
    }
    expect(after.state.ledger).toBe(before.state.ledger);
    expect(after.state.rotation.pull).toBe(before.state.rotation.pull);
    // The cue selector, its clock and its timers; the last cue; the log; the drawing.
    expect(after.cues).toBe(before.cues);
    expect(after.cue).toBe(before.cue);
    expect(after.log).toBe(before.log);
    expect(after.pack).toBe(before.pack);
    expect(after.groupSpeedMps).toBe(before.groupSpeedMps);
    // And what the HUD and the kept ride read of it.
    expect(groupRideStrip(after, true)).toStrictEqual(groupRideStrip(before, true));
    const timed = groupRideTimed(before, 0);
    expect(groupRideFact(pausedFor(timed, 60))).toStrictEqual(groupRideFact(timed));
    expect(after.held).toBe(true);
    expect(before.held).toBe(false);
  });

  it('is held by a paused frame on which the simulation ran no step: the game holds the rider too', () => {
    const before = onTheWheel(started(), 40);
    const held = stepGroupRideSession(before, {
      ticks: 0,
      rider: before.rider,
      riderStopped: false,
      paused: true,
      powerWatts: 150,
      thresholdWatts: null,
    });
    expect(held.held).toBe(true);
    expect(held.riderDraft).toBe(1);
    expect(held.state).toBe(before.state);
    // Not paused, a frame with no step is still nothing at all.
    expect(
      stepGroupRideSession(before, {
        ticks: 0,
        rider: before.rider,
        riderStopped: false,
        paused: false,
        powerWatts: 150,
        thresholdWatts: null,
      }),
    ).toBe(before);
  });

  it('on resume carries on from the tick it stopped at: the same ride as one that never paused, tick for tick', () => {
    const before = onTheWheel(started(), 40);
    const paused = onTheWheel(pausedFor(before, 60), 30);
    const never = onTheWheel(before, 30);
    // No catch-up, no wait booked, nothing said for the pause: the two rides are one.
    expect(paused.state).toStrictEqual(never.state);
    expect(paused.cues).toStrictEqual(never.cues);
    expect(paused.cue).toStrictEqual(never.cue);
    expect(paused.log).toStrictEqual(never.log);
    expect(paused.held).toBe(false);
    // The first tick after it moves each bot one tick on, and says no cue.
    const first = stepGroupRideSession(pausedFor(before, 60), {
      ticks: 1,
      rider: before.rider,
      riderStopped: false,
      powerWatts: 150,
      thresholdWatts: null,
    });
    for (const id of before.botIds) {
      const was = before.state.bots[id] as {
        readonly distanceM: number;
        readonly speedMps: number;
      };
      const moved = (first.state.bots[id]?.distanceM ?? 0) - was.distanceM;
      expect(moved, id).toBeGreaterThan(0);
      expect(moved, id).toBeLessThan(2 * was.speedMps * SIMULATION_STEP_SECONDS + 0.01);
    }
    expect(first.state.atMs).toBe(before.state.atMs + SIMULATION_STEP_SECONDS * 1_000);
    expect(first.cue).toBe(before.cue);
    expect(first.phase).not.toBe('waiting');
  });

  it('says nothing and waits for nobody through the pause: no waiting, no regroup, whatever the rider’s power reads', () => {
    const before = onTheWheel(started(), 40);
    for (const watts of [150, 0, null]) {
      let held = before;
      for (let at = FRAME_MS; at <= 60_000; at += FRAME_MS) {
        held = framed(held, 0, { paused: true, stopped: watts === null, watts });
        expect(held.phase).toBe(before.phase);
        expect(held.cue).toBe(before.cue);
        expect(groupRideStrip(held, watts !== null).waiting).toBeUndefined();
      }
      expect(held.state).toBe(before.state);
    }
  });

  it('reads the rider from where the pause left them: a rider who rolled on while it was paused is not read across it', () => {
    const before = onTheWheel(started(), 40);
    // Three metres on while paused, in twelve frames.
    let held = before;
    for (let frame = 0; frame < 12; frame += 1) held = framed(held, 1, { paused: true });
    expect(held.rider.distanceM).toBeCloseTo(before.rider.distanceM + 3, 6);
    expect(held.state).toBe(before.state);
    // The next step is the one a session with the rider put there would take.
    const next = {
      ticks: 5,
      rider: { distanceM: held.rider.distanceM + 2, speedMps: 8 },
      riderStopped: false,
      powerWatts: 150,
      thresholdWatts: null,
    };
    expect(stepGroupRideSession(held, next).state).toStrictEqual(
      stepGroupRideSession({ ...before, rider: held.rider }, next).state,
    );
  });

  it('a power reading that is not live, with the ride not paused, still has the line wait as it did', () => {
    const before = onTheWheel(started(), 40);
    let waiting = before;
    for (let at = FRAME_MS; at <= 20_000; at += FRAME_MS) {
      waiting = framed(waiting, 0, { stopped: true, watts: null });
    }
    // The group's clock ran, the line waits, and it has slowed for the rider who stopped.
    expect(waiting.state.atMs).toBe(60_000);
    expect(waiting.phase).toBe('waiting');
    expect(waiting.held).toBe(false);
    const front = waiting.state.rotation.order[0] as string;
    expect(waiting.state.bots[front]?.speedMps).toBeLessThan(
      (before.state.bots[front]?.speedMps ?? 0) * 0.7,
    );
    expect(waiting.state.bots[front]?.distanceM).toBeGreaterThan(
      before.state.bots[front]?.distanceM ?? 0,
    );
  });

  it('draws the group standing: each bot where the newest tick left it, at no speed, whatever part of a step the frame is', () => {
    const before = onTheWheel(started(), 40);
    const held = pausedFor(before, 5);
    const at = held.rider.distanceM;
    const standing = groupRideDrawing(held, at, 0);
    for (const behindSeconds of [SIMULATION_STEP_SECONDS / 4, SIMULATION_STEP_SECONDS / 2, 0.04]) {
      expect(groupRideDrawing(held, at, behindSeconds)).toStrictEqual(standing);
    }
    expect(standing.raceBots.every((bot) => bot.speedMetresPerSecond === 0)).toBe(true);
    expect(standing.raceBots.every((bot) => bot.swayMetresPerSecond === 0)).toBe(true);
    held.botIds.forEach((id, index) => {
      const bot = held.state.bots[id] as { readonly distanceM: number };
      expect(standing.raceBots[index]?.distanceMetres).toBeCloseTo(
        bot.distanceM + (held.pack.get(id)?.shift ?? 0),
        9,
      );
    });
    // Riding, a frame part of a step behind draws each bot that far back along its speed.
    const riding = groupRideDrawing(before, at, SIMULATION_STEP_SECONDS / 2);
    expect(riding.raceBots[0]?.distanceMetres).toBeLessThan(
      standing.raceBots[0]?.distanceMetres ?? 0,
    );
    expect(riding.raceBots[0]?.speedMetresPerSecond).toBeGreaterThan(0);
  });

  it('gives the rider no shelter from a group that stands, and their own again on the first step after', () => {
    const before = onTheWheel(started(), 40);
    // Sheltered on the wheel as the pause begins.
    expect(before.riderDraft).toBeLessThan(0.75);
    // Paused, and rolling on at speed as down a descent: no draft, from the first paused step.
    let held = before;
    for (let frame = 0; frame < 20; frame += 1) {
      held = framed(held, before.rider.speedMps, { paused: true });
      expect(held.riderDraft).toBe(1);
    }
    expect(pausedFor(before, 60).riderDraft).toBe(1);
    // Resumed where the pause found them, the next step reads the draft the line gives them.
    const resumed = stepGroupRideSession(pausedFor(before, 60), {
      ticks: 1,
      rider: before.rider,
      riderStopped: false,
      powerWatts: 150,
      thresholdWatts: null,
    });
    expect(resumed.riderDraft).toBeLessThan(0.75);
  });

  it('keeps a pull-off pressed just before the pause for the tick the ride resumes on', () => {
    // On the front, the press taken, and the ride paused before the next step.
    let session = onTheWheel(started({ bots: 3 }), 20);
    const steadyOnFront = (now: GroupRideSession): boolean =>
      now.role === 'on-front' && now.phase === 'steady';
    for (let at = 0; at < 600 && !steadyOnFront(session); at += 1) {
      session = onTheWheel(session, FRAME_MS / 1_000);
    }
    expect(steadyOnFront(session)).toBe(true);
    const pressed = pressGroupPullOff(session);
    expect(pressed.pullOffPressed).toBe(true);
    const held = pausedFor(pressed, 10);
    expect(held.pullOffPressed).toBe(true);
    expect(held.presses).toBe(pressed.presses);
    // Resumed, the rotation is handed it: the rider is aside within two windows.
    const resumed = onTheWheel(held, 2);
    expect(resumed.pullOffPressed).toBe(false);
    expect(resumed.state.rotation.aside).toBe(GROUP_RIDE_RIDER_ID);
  });

  it('the rules’ version is raised for it', () => {
    expect(GROUP_RIDE_CODE_VERSION).toBeGreaterThanOrEqual(15);
  });
});

describe('setting off with the rider — #3593, the ride of 2026-12-01', () => {
  it('builds to its pace with a rider at 180 W from rest: never gapped, never waited for, no pace cut', () => {
    const { frames } = ride(started({ bots: 7 }), 45, 180);
    expect(frames[0]?.state.noDrop.setOffSinceMs).toBe(0);
    expect(frames.some((frame) => frame.phase === 'waiting')).toBe(false);
    expect(frames.some((frame) => frame.role === 'gapped' || frame.role === 'off-the-back')).toBe(
      false,
    );
    expect(Math.max(...frames.map((frame) => frame.state.noDrop.behindM))).toBeLessThan(5);
    expect(frames.every((frame) => groupRideStrip(frame, true).waiting === undefined)).toBe(true);
    expect(last(frames).state.noDrop.paceShare).toBeNull();
    // And it is at the plan's speed once they are up to it.
    expect(last(frames).state.noDrop.setOffSinceMs).toBeNull();
    expect(last(frames).groupSpeedMps).toBeCloseTo(last(frames).road.plan.speedNowAt(0), 6);
  });
});

describe('who may pull off within a time, for the scenery’s cars — #4374', () => {
  it('says so from just before a bot’s pull ends until it is back in the line', () => {
    const { frames } = ride(started({ bots: 3 }), 80, 120);
    const [before] = frames;
    // The line still forming runs no pull, so nobody is about to move.
    expect(before?.state.rotation.pull).toBeNull();
    expect(groupPullOffWithin(before as GroupRideSession, 1e6)).toBe(false);
    const aside = frames.findIndex((frame) => frame.state.rotation.aside !== null);
    expect(aside).toBeGreaterThan(40);
    const back = frames.findIndex((frame, at) => at > aside && frame.state.rotation.aside === null);
    // Foreseen ten seconds out, and never a surprise: in every frame of the
    // ten seconds before, and not in the frames before those.
    const tenSeconds = 10_000 / FRAME_MS;
    for (let at = aside - tenSeconds + 4; at < aside; at += 1) {
      expect(groupPullOffWithin(frames[at] as GroupRideSession, 10), String(at)).toBe(true);
    }
    expect(groupPullOffWithin(frames[aside - tenSeconds - 8] as GroupRideSession, 10)).toBe(false);
    for (let at = aside; at < back; at += 1) {
      expect(groupPullOffWithin(frames[at] as GroupRideSession, 0), String(at)).toBe(true);
    }
    // Any time at all, for a rider who stands.
    expect(groupPullOffWithin(frames[aside - 60] as GroupRideSession, Infinity)).toBe(true);
  });

  it('does not foresee a bot’s that a climb holds, but does a rider’s own', () => {
    // 600 m level, then a climb of 1 km at 6 %, and level again.
    const hill = northRoute(4_000, (along) => 0.06 * Math.min(1_000, Math.max(0, along - 600)));
    const session = started({ profile: hill });
    const front = session.botIds[0] as string;
    const at = (distanceM: number, by = front): GroupRideSession => {
      const bot = session.state.bots[front] as (typeof session.state.bots)[string];
      const { rotation } = session.state;
      return {
        ...session,
        state: {
          ...session.state,
          bots: { ...session.state.bots, [front]: { ...bot, distanceM, speedMps: 5 } },
          rotation: {
            ...rotation,
            pull: {
              by,
              fromMs: 0,
              endsAtMs: session.state.atMs,
              asked: 0,
              fadingSinceMs: null,
              fadingFromMps: null,
              surgingSinceMs: null,
            },
          },
        },
      };
    };
    // Its pull is over in all of these. Well before the climb it may go now.
    expect(groupPullOffWithin(at(100), 10)).toBe(true);
    // From 300 m short of it to its crest it may not,
    expect(groupPullOffWithin(at(400), 10)).toBe(false);
    expect(groupPullOffWithin(at(1_000), 10)).toBe(false);
    // unless the front is over the crest within the time: 50 m on, at 5 m/s.
    expect(groupPullOffWithin(at(1_575), 3)).toBe(false);
    expect(groupPullOffWithin(at(1_575), 10)).toBe(true);
    // And a climb holds no rider on the front.
    expect(groupPullOffWithin(at(1_000, GROUP_RIDE_RIDER_ID), 10)).toBe(true);
  });
});
