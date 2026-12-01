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
  advanceGroupPlanSolve,
  BOT_TACTIC_WHEEL_GAP_METRES,
  CUE_CORRECTION_KINDS,
  CUE_SAME_CORRECTION_MOST,
  GROUP_PLAN_FACTOR_CEILING,
  GROUP_RIDE_CODE_VERSION,
  LINE_PHASES,
  RIDER_ROLES,
  GROUP_DROP_WARNING_MS,
  watts,
  type GroupRideKind,
  type CueLevel,
  type RouteProfile,
} from '@onyourleft/domain';
import { GROUP_RIDE_LOG_MOST } from '@onyourleft/store';
import { describe, expect, it } from 'vitest';

import { riderMassFor } from '../../athlete/mass';
import { GROUP_RIDE_SPEED_KEY, GROUP_RIDE_TEXT, groupRideReadings } from '../hud/group-ride-hud';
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
  GROUP_RETARGET_MOST_SOLVED,
  GROUP_RIDE_RIDER_ID,
  groupLine,
  groupLineCapacity,
  groupRideDrawing,
  groupRideFact,
  groupRideFinished,
  groupRideTimed,
  groupRideStrip,
  pressGroupPullOff,
  pressGroupTarget,
  retargetGroupSession,
  setGroupSitIn,
  startGroupRideSession,
  stepGroupRideSession,
  type GroupRetargeting,
  type GroupRideSession,
} from './ride-group';
import { rideLine } from './line-testing';
import { GROUP_RIDE_PULL_OFF_SIDE } from './rider-input';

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
  } = {},
): GroupRideSession {
  const session = startGroupRideSession({
    choice: {
      targetSpeed: THIRTY,
      bots: options.bots ?? 5,
      ...(options.kind === undefined ? {} : { kind: options.kind }),
      ...options.coaching,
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
      // Over the most the plan asks of the front, so all ride the same speed.
      expect(cp).toBeGreaterThan(GROUP_PLAN_FACTOR_CEILING * plan.basePower);
    }
    // A spread, and the same one for the same seed, another for another.
    expect(new Set(strengths).size).toBe(7);
    expect(groupLine(7, 11, plan.basePower)).toStrictEqual(line);
    expect(groupLine(7, 12, plan.basePower)).not.toStrictEqual(line);
    // A plan that asks more of the front than the scripted figure lifts every bot over it.
    const hard = groupLine(3, 11, 500);
    for (const member of hard) {
      if (member.kind === 'bot') {
        expect(member.capacity.cpWatts).toBeGreaterThan(GROUP_PLAN_FACTOR_CEILING * 500);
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
    const riding = last(ride(started(), 20, 120).frames);
    const stopped = last(ride(started(), 20, 120, { stopped: (second) => second > 10 }).frames);
    expect(riding.phase).not.toBe('waiting');
    expect(stopped.phase).toBe('waiting');
    expect(stopped.log.some((entry) => entry.phase === 'waiting' && entry.at > 10)).toBe(true);
    expect(riding.log.some((entry) => entry.phase === 'waiting')).toBe(false);
  });

  it('carries the group’s speed now: the plan’s on the road, and the eased speed while the line holds', () => {
    const plan = started().road.plan;
    const riding = last(ride(started(), 20, 120).frames);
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
  ): readonly Held[] {
    let session = started({ bots: 3, ...(coaching === undefined ? {} : { coaching }) });
    const gap =
      (session.state.bots[last(session.botIds)]?.distanceM ?? 0) - session.rider.distanceM;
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

  const TURN = ['next-up', 'your-pull', 'pull-off', 'ease', 'last-wheel', 'back-in-line'];
  /** Long enough for three turns, the fade and the next pull: each case rides one ride (#1688). */
  const FADE_SECONDS = 480;
  /** Long enough for three turns and a window past the third. */
  const STEADY_SECONDS = 420;

  it('selects each event of the rider’s turn once, in order, turn after turn, on the group’s own clock', () => {
    const held = holdTheWheel(400, 180);
    const kinds = cuesOf(held);
    // Three turns in 400 s behind three bots: no correction for a rider who holds the wheel.
    expect(kinds.slice(0, 18)).toStrictEqual([...TURN, ...TURN, ...TURN]);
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
    expect(kinds.slice(0, 19)).toStrictEqual([...TURN, ...TURN, ...TURN, 'coaching-fades']);
    expect(kinds.filter((kind) => kind === 'coaching-fades')).toHaveLength(1);
    // After it, remind's events only: no next-up, no ease, no back-in-line.
    const after = kinds.slice(19);
    expect(after).toContain('your-pull');
    expect(after.filter((kind) => ['next-up', 'ease', 'back-in-line'].includes(kind))).toEqual([]);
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
      const front = order[0] as string;
      expect(strip.groupSpeed).toBe(
        front === GROUP_RIDE_RIDER_ID
          ? session.rider.speedMps
          : session.state.bots[front]?.speedMps,
      );
      expect(strip.place).toBe(screenPlace(session));
      if (seat > 0) {
        const wheel = session.state.bots[order[seat - 1] as string]?.distanceM ?? Number.NaN;
        expect(strip.gapMetres).toBeCloseTo(wheel - session.rider.distanceM, 9);
        expect(strip.gapMetres).toBeGreaterThan(0);
      }
    }
    // The rider moved up the line as the bots took their turns.
    expect(new Set(held.map(({ strip }) => strip.place))).toStrictEqual(new Set([4, 3, 2, 1]));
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
      const behind = wheel.distanceM - BOT_TACTIC_WHEEL_GAP_METRES - rider.distanceM;
      speedMps = Math.max(0, wheel.speedMps + Math.max(-1.5, Math.min(1.5, behind)));
    }
    rider = { distanceM: rider.distanceM + speedMps * dt, speedMps };
    session = stepGroupRideSession(session, {
      ticks: Math.round(dt / SIMULATION_STEP_SECONDS),
      rider,
      riderStopped: false,
    });
    frames.push(session);
  }
  return frames;
}

/** The first frame at which the rider is on the front of a steady line, or a failure. */
function toTheFront(from: GroupRideSession, most = 400): GroupRideSession {
  const front = hold(from, most).find(
    (frame) => frame.role === 'on-front' && frame.phase === 'steady',
  );
  if (front === undefined) throw new Error('the rider never reached the front');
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
    // Kept under the rules that had presses: 2, and every version since.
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
    const taking = hold(from, 200);
    expect(taking.some((frame) => frame.role === 'on-front')).toBe(true);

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
    const back = hold(off, 200);
    const turn = back.findIndex((frame) => frame.role === 'on-front');
    expect(turn).toBeGreaterThanOrEqual(0);
    expect(pullers(back.slice(0, turn + 1)).length).toBeLessThanOrEqual(from.botIds.length + 1);
  });
});

describe('the Slower and Faster presses — #3424', () => {
  /** A session part-way down the road, riding with the line. */
  const along = (): GroupRideSession => last(hold(started({ bots: 3 }), 30));

  /**
   * `session` stepped a simulation step at a time, the rider on the group's
   * speed, until its press is solved: the session a step before the plan
   * was taken, the session after, and how many steps it took.
   */
  function solved(session: GroupRideSession): {
    readonly before: GroupRideSession;
    readonly after: GroupRideSession;
    readonly steps: number;
  } {
    let before = session;
    let now = session;
    let steps = 0;
    while (now.retargets.length > 0) {
      if (steps > 10_000) throw new Error('the press was never solved');
      before = now;
      now = stepGroupRideSession(now, {
        ticks: 1,
        rider: {
          distanceM: now.rider.distanceM + now.groupSpeedMps * SIMULATION_STEP_SECONDS,
          speedMps: now.groupSpeedMps,
        },
        riderStopped: false,
      });
      steps += 1;
    }
    return { before, after: now, steps };
  }

  /** `session` one simulation step on, the rider on the group's speed. */
  const solvedStep = (now: GroupRideSession): GroupRideSession =>
    stepGroupRideSession(now, {
      ticks: 1,
      rider: {
        distanceM: now.rider.distanceM + now.groupSpeedMps * SIMULATION_STEP_SECONDS,
        speedMps: now.groupSpeedMps,
      },
      riderStopped: false,
    });

  /** `session` after `press`, once the group has taken or refused it. */
  const pressed = (
    session: GroupRideSession,
    press: 'slower' | 'faster',
    units: 'metric' | 'imperial' = 'metric',
  ): GroupRideSession => solved(pressGroupTarget(session, press, units)).after;

  it('moves the target one km/h up or down for the rest of the ride, on a plan solved from the rider’s odometer at the press', () => {
    const before = along();
    const asked = pressGroupTarget(before, 'faster', 'metric');
    // Nothing is solved in the press: the group rides on as it was until it is.
    expect(asked.targetSpeed).toBe(before.targetSpeed);
    expect(asked.road).toBe(before.road);
    expect(asked.state).toBe(before.state);
    expect(asked.presses).toBe(before.presses);
    const { before: last, after: faster } = solved(asked);
    expect(faster.targetSpeed).toBeCloseTo(THIRTY + 1 / 3.6, 12);
    // What the rider chose at the press is not rewritten: the fact keeps it.
    expect(faster.choice).toBe(before.choice);
    const planned = groupRidePlan(
      { ...before.choice, targetSpeed: faster.targetSpeed },
      FLAT,
      before.rider.distanceM,
    );
    if ('error' in planned) throw planned.error;
    expect(faster.road.plan.basePower).toBe(planned.basePower);
    expect(faster.road.plan.basePower as number).toBeGreaterThan(before.road.plan.basePower);
    // The ledger restarts at the press: on time on the new plan where the front
    // was then, plus what the group rode while it was solved, plus the step
    // that took it (one step's riding, or nought if the group waited).
    const point = asked.retargets[0]?.pressed;
    if (point === undefined) throw new Error('no press point');
    expect(point.ridingSeconds).toBe(before.state.ledger.ridingSeconds);
    const since = last.state.ledger.ridingSeconds - point.ridingSeconds;
    const step =
      faster.state.ledger.ridingSeconds - faster.road.plan.plannedSecondsAt(point.frontM) - since;
    expect([0, SIMULATION_STEP_SECONDS].some((each) => Math.abs(step - each) < 1e-9)).toBe(true);
    expect(faster.targetLimit).toBeUndefined();
    expect(factOf(faster).presses?.at(-1)).toStrictEqual({
      at: before.state.atMs / 1_000,
      press: 'faster',
      targetSpeed: faster.targetSpeed,
    });

    expect(pressed(faster, 'slower').targetSpeed).toBeCloseTo(THIRTY, 12);
  });

  it('steps one mph in imperial units', () => {
    const faster = pressed(along(), 'faster', 'imperial');
    expect(faster.targetSpeed - THIRTY).toBeCloseTo(1_609.344 / 3_600, 12);
  });

  it('is one step a press, five presses five steps, and keeps each with the target it set', () => {
    let session = along();
    const kept: number[] = [];
    for (let press = 0; press < 5; press += 1) {
      kept.push(session.state.atMs / 1_000);
      session = pressed(session, 'faster');
    }
    expect(session.targetSpeed).toBeCloseTo(THIRTY + 5 / 3.6, 12);
    expect(factOf(session).presses?.map((each) => each.press)).toStrictEqual([
      'faster',
      'faster',
      'faster',
      'faster',
      'faster',
    ]);
    expect(factOf(session).presses?.map((each) => each.at)).toStrictEqual(kept);
    expect(factOf(session).presses?.at(-1)?.targetSpeed).toBe(session.targetSpeed);
    // The fact keeps the average chosen at the press as its own.
    expect(factOf(session).targetSpeed).toBe(THIRTY);
    expect(factOf(session).version).toBe(GROUP_RIDE_CODE_VERSION);
  });

  it('five quick presses, made before the first is solved: four are solved, the fifth is not made', () => {
    let session = along();
    const ats: number[] = [];
    for (let press = 0; press < 4; press += 1) {
      ats.push(session.state.atMs / 1_000);
      session = pressGroupTarget(session, 'faster', 'metric');
    }
    expect(session.retargets).toHaveLength(GROUP_RETARGET_MOST_SOLVED);
    // The fifth leaves the session as it was: nothing pending is dropped.
    expect(pressGroupTarget(session, 'faster', 'metric')).toBe(session);
    const { after } = solved(session);
    expect(after.targetSpeed).toBeCloseTo(THIRTY + 4 / 3.6, 12);
    const kept = factOf(after).presses ?? [];
    expect(kept.at(-1)).toStrictEqual({
      at: ats.at(-1),
      press: 'faster',
      targetSpeed: after.targetSpeed,
    });
    // Whatever was taken on the way, it is kept in the order it was pressed.
    const keptAts = kept.map((each) => each.at);
    expect(keptAts).toStrictEqual([...keptAts].sort((a, b) => a - b));
  });

  it('five quick presses over the edge of the road: the edge is not dropped, so the sentence is true', () => {
    const below = belowTheEdge();
    let session = pressed(below, 'slower');
    for (let press = 0; press < 5; press += 1) {
      session = pressGroupTarget(session, 'faster', 'metric');
    }
    const { after } = solved(session);
    // The edge is one step above `below`, and it is what the group rides at.
    expect(after.targetSpeed).toBeCloseTo(below.targetSpeed + 1 / 3.6, 12);
    expect(after.targetLimit).toBe('fastest');
  });

  /**
   * The group a step below the edge of what it can make on `FLAT`: the
   * session on the target below, the edge, and the target past it.
   */
  function belowTheEdge(): GroupRideSession {
    let below = along();
    let edge = pressed(below, 'faster');
    for (let press = 0; press < 200; press += 1) {
      const past = pressed(edge, 'faster');
      if (past.targetLimit !== undefined) return below;
      below = edge;
      edge = past;
    }
    throw new Error('the group was never at its fastest');
  }

  it('two quick presses toward the edge: the second refused leaves the first taken, and says why', () => {
    const below = belowTheEdge();
    const twice = pressGroupTarget(pressGroupTarget(below, 'faster', 'metric'), 'faster', 'metric');
    expect(twice.retargets).toHaveLength(2);
    const { after } = solved(twice);
    // The edge, taken, and the press past it refused: the sentence is true.
    expect(after.targetSpeed).toBeCloseTo(below.targetSpeed + 1 / 3.6, 12);
    expect(after.targetLimit).toBe('fastest');
    expect(factOf(after).presses?.at(-1)).toStrictEqual({
      at: below.state.atMs / 1_000,
      press: 'faster',
      targetSpeed: after.targetSpeed,
    });
    // The same two presses with the first solved alone take it on the same step.
    expect(solved(pressGroupTarget(below, 'faster', 'metric')).steps).toBe(solved(twice).steps);
  });

  it('says nothing of an older press refused while a newer one is still solved', () => {
    // At the edge, Faster (refused, past it) and at once Slower (back to it, taken).
    const edge = pressed(belowTheEdge(), 'faster');
    let session = pressGroupTarget(pressGroupTarget(edge, 'faster', 'metric'), 'slower', 'metric');
    expect(session.retargets).toHaveLength(2);
    while (session.retargets.length === 2) session = solvedStep(session);
    // The press past the edge is refused first: it was not the newest, so no word.
    expect(session.retargets).toHaveLength(1);
    expect(session.targetLimit).toBeUndefined();
    expect(solved(session).after.targetLimit).toBeUndefined();
  });

  it('a newer press taken first drops the older one still being solved', () => {
    const twice = pressGroupTarget(
      pressGroupTarget(along(), 'faster', 'metric'),
      'faster',
      'metric',
    );
    // The newer one's solve a slice from done, the older one's not begun.
    let nearly = (twice.retargets[1] as GroupRetargeting).solving;
    for (;;) {
      const next = advanceGroupPlanSolve(nearly, 500);
      if (!('setup' in next)) break;
      nearly = next;
    }
    const raced: GroupRideSession = {
      ...twice,
      retargets: [
        twice.retargets[0] as GroupRetargeting,
        { ...(twice.retargets[1] as GroupRetargeting), solving: nearly },
      ],
    };
    const first = solvedStep(raced);
    expect(first.retargets).toHaveLength(0);
    expect(first.targetSpeed).toBeCloseTo(THIRTY + 2 / 3.6, 12);
    expect(factOf(first).presses?.filter((each) => each.targetSpeed !== undefined)).toHaveLength(1);
  });

  it('a newer press taken after an older one restarts the ledger from its own press', () => {
    let session = pressGroupTarget(along(), 'faster', 'metric');
    session = solvedStep(session);
    session = pressGroupTarget(session, 'faster', 'metric');
    const point = session.retargets[1]?.pressed;
    if (point === undefined) throw new Error('no second press');
    let steps = 0;
    while (session.retargets.length > 0) {
      session = solvedStep(session);
      steps += 1;
    }
    // Both taken, the older first: the newer one's ledger is its own press's.
    expect(factOf(session).presses?.filter((each) => each.targetSpeed !== undefined)).toHaveLength(
      2,
    );
    expect(session.state.ledger.ridingSeconds).toBeCloseTo(
      session.road.plan.plannedSecondsAt(point.frontM) + steps * SIMULATION_STEP_SECONDS,
      9,
    );
  });

  it('replays two quick presses toward the edge: the one taken, on the same step, the same log', () => {
    const below = belowTheEdge();
    const presses: Record<number, true> = { 0: true, 250: true };
    const ridden = last(
      hold(below, 20, (session, atMs) =>
        presses[atMs] === true ? pressGroupTarget(session, 'faster', 'metric') : session,
      ),
    );
    expect(ridden.targetLimit).toBe('fastest');
    const already = below.presses.length;
    const kept = (factOf(ridden).presses ?? []).slice(already);
    expect(kept).toHaveLength(1);
    expect(kept[0]?.targetSpeed).toBeCloseTo(below.targetSpeed + 1 / 3.6, 12);
    const replayed = last(
      hold(below, 20, (session) => {
        let next = session;
        for (const each of kept) {
          if (each.targetSpeed !== undefined && each.at === session.state.atMs / 1_000) {
            next = retargetGroupSession(next, 'faster', each.targetSpeed);
          }
        }
        return next;
      }),
    );
    expect(factOf(replayed).log).toStrictEqual(factOf(ridden).log);
    expect(factOf(replayed).presses).toStrictEqual(factOf(ridden).presses);
    expect(replayed.state).toStrictEqual(ridden.state);
  });

  it('keeps a press made while one is solved after it, in the order they were made', () => {
    const asked = pressGroupTarget(along(), 'faster', 'metric');
    const pressedAt = asked.state.atMs / 1_000;
    // A step on, before the solve is done, the rider sits in.
    const stepped = stepGroupRideSession(asked, {
      ticks: 1,
      rider: asked.rider,
      riderStopped: false,
    });
    expect(stepped.retargets).toHaveLength(1);
    const sat = setGroupSitIn(stepped, true);
    const { after } = solved(sat);
    expect(factOf(after).presses?.map((each) => [each.at, each.press])).toStrictEqual([
      [pressedAt, 'faster'],
      [stepped.state.atMs / 1_000, 'sit-in'],
    ]);
  });

  it('shows the new average under the group’s speed now on the HUD’s Group field, from the press', () => {
    const asked = pressGroupTarget(
      pressGroupTarget(along(), 'faster', 'metric'),
      'faster',
      'metric',
    );
    const groupOf = (session: GroupRideSession) =>
      groupRideReadings(groupRideStrip(session, true), 'metric').find(
        (reading) => reading.key === GROUP_RIDE_SPEED_KEY,
      );
    // At once, while it is solved, and once it is taken.
    expect(groupOf(asked)?.detail).toBe(GROUP_RIDE_TEXT.target('32'));
    expect(groupOf(solved(asked).after)?.detail).toBe(GROUP_RIDE_TEXT.target('32'));
  });

  it('solves a long road over the steps after the press, a slice a step, to the plan solved at once', () => {
    // 40 km rolling: almost every 10 m cell its own grade, the costly case.
    const rolling = northRoute(40_000, (along) => 3 * Math.sin(along / 400));
    const begun = startGroupRideSession({
      choice: { targetSpeed: 28 / 3.6, bots: 3 },
      profile: rolling,
      riderDistance: 1_000,
      riderSpeed: 7,
      seed: 7,
    });
    if (begun === undefined) throw new Error('the group did not start');
    const asked = pressGroupTarget(begun, 'faster', 'metric');
    const { after, steps } = solved(asked);
    // The road left is 3 900 cells, ridden once for each question the solve
    // asks (here about twenty): far more than one step of 2 000 cells.
    expect(steps).toBeGreaterThan(30);
    const planned = groupRidePlan(
      { ...begun.choice, targetSpeed: after.targetSpeed },
      rolling,
      1_000,
    );
    if ('error' in planned) throw planned.error;
    for (let at = 1_000; at <= 40_000; at += 333) {
      expect(after.road.plan.plannedSecondsAt(at)).toBe(planned.plannedSecondsAt(at));
      expect(after.road.plan.speedNowAt(at)).toBe(planned.speedNowAt(at));
    }
  });

  it('refuses a step past what the line can make on the road left: target and plan unchanged, and says which', () => {
    let session = along();
    let refusedAt: GroupRideSession | undefined;
    for (let press = 0; press < 200 && refusedAt === undefined; press += 1) {
      const next = pressed(session, 'faster');
      if (next.targetLimit !== undefined) refusedAt = session;
      session = next;
    }
    if (refusedAt === undefined) throw new Error('the group was never at its fastest');
    expect(session.targetLimit).toBe('fastest');
    expect(session.targetSpeed).toBe(refusedAt.targetSpeed);
    expect(session.road).toBe(refusedAt.road);
    expect(session.presses).toBe(refusedAt.presses);
    // A press the group takes clears it.
    expect(pressed(session, 'slower').targetLimit).toBeUndefined();

    let slow = along();
    for (let press = 0; press < 200 && slow.targetLimit === undefined; press += 1) {
      slow = pressed(slow, 'slower');
    }
    expect(slow.targetLimit).toBe('slowest');
    expect(slow.targetSpeed).toBeGreaterThan(0);
  });

  /** A group at `kmh` with the rider at 12.5 km of a road whose last 4 km climb or fall at `grade` %. */
  function toTheFinish(grade: number, kmh: number): GroupRideSession {
    const road = northRoute(16_000, (along) =>
      along < 12_000 ? 0 : ((along - 12_000) * grade) / 100,
    );
    const begun = startGroupRideSession({
      choice: { targetSpeed: 25 / 3.6, bots: 3 },
      profile: road,
      riderDistance: 12_500,
      riderSpeed: 7,
      seed: 7,
    });
    if (begun === undefined) throw new Error('the group did not start');
    // The target the group was on before the road left ruled it out.
    return { ...begun, targetSpeed: kmh / 3.6 };
  }

  it('says why the plan refused, not which button was pressed: on a climb to the finish, Faster is "fastest"', () => {
    const climbing = toTheFinish(8, 28);
    const faster = pressed(climbing, 'faster');
    expect(faster.targetLimit).toBe('fastest');
    expect(faster.targetSpeed).toBe(climbing.targetSpeed);
  });

  it('on a climb to the finish that rules the target out, Slower goes to the most the road left allows: never both refused', () => {
    const climbing = toTheFinish(8, 28);
    const slower = pressed(climbing, 'slower');
    expect(slower.targetLimit).toBeUndefined();
    // The most the road left allows, a tenth of a km/h under it, and so below 27.
    expect(slower.targetSpeed).toBeLessThan(27 / 3.6);
    expect((slower.targetSpeed * 3.6 * 10) % 1).toBeCloseTo(0, 6);
    const most = groupRidePlan(
      { ...climbing.choice, targetSpeed: 28 / 3.6 },
      climbing.road.course,
      climbing.rider.distanceM,
    );
    expect('error' in most).toBe(true);
    // And the next Slower is a step down from it, taken.
    const again = pressed(slower, 'slower');
    expect(again.targetLimit).toBeUndefined();
    expect(again.targetSpeed).toBeCloseTo(slower.targetSpeed - 1 / 3.6, 12);
    expect(factOf(again).presses?.map((each) => each.targetSpeed)).toStrictEqual([
      slower.targetSpeed,
      again.targetSpeed,
    ]);
  });

  it('on a descent to the finish that rules the target out, Faster goes to the least it allows and Slower is "slowest"', () => {
    const falling = toTheFinish(-8, 12);
    const slower = pressed(falling, 'slower');
    expect(slower.targetLimit).toBe('slowest');
    expect(slower.targetSpeed).toBe(falling.targetSpeed);
    const faster = pressed(falling, 'faster');
    expect(faster.targetLimit).toBeUndefined();
    expect(faster.targetSpeed).toBeGreaterThan(13 / 3.6);
  });

  it('holds the front to what this line was sized for, never past it, and takes a step back from where it started (ADR 0101 D-3.4)', () => {
    for (const kmh of [25, 40]) {
      // A line whose weakest bot drew a low strength.
      let begun: GroupRideSession | undefined;
      for (let seed = 1; seed < 200 && begun === undefined; seed += 1) {
        const tried = startGroupRideSession({
          choice: { targetSpeed: kmh / 3.6, bots: 3 },
          profile: FLAT,
          riderDistance: 0,
          riderSpeed: 0,
          seed,
        });
        const weakestOf = Math.min(
          ...(tried?.state.rotation.line ?? []).flatMap((member) =>
            member.kind === 'bot' ? [member.capacity.cpWatts] : [],
          ),
        );
        const sized = Math.max(
          GROUP_BOT_CP_WATTS,
          GROUP_BOT_CP_MARGIN * GROUP_PLAN_FACTOR_CEILING * (tried?.road.plan.basePower as number),
        );
        if (weakestOf < sized * 0.9) begun = tried;
      }
      if (begun === undefined) throw new Error('no line with a weak bot');
      const weakest = Math.min(
        ...begun.state.rotation.line.flatMap((member) =>
          member.kind === 'bot' ? [member.capacity.cpWatts] : [],
        ),
      );
      expect(begun.capacityWatts).toBe(groupLineCapacity(begun.road.plan.basePower));
      // A step slower than the start is always within what the line holds.
      const back = pressed(begun, 'slower');
      expect(back.targetLimit).toBeUndefined();
      expect(back.targetSpeed).toBeCloseTo(begun.targetSpeed - 1 / 3.6, 12);
      let session = begun;
      for (let press = 0; press < 200 && session.targetLimit === undefined; press += 1) {
        session = pressed(session, 'faster');
      }
      expect(session.targetLimit).toBe('fastest');
      // The weakest bot still holds the front at the most the plan asks of it.
      expect(GROUP_PLAN_FACTOR_CEILING * (session.road.plan.basePower as number)).toBeLessThan(
        weakest,
      );
      expect(session.road.plan.basePower as number).toBeLessThanOrEqual(begun.capacityWatts);
    }
  });

  it('changes nothing past a finish, where the group ride is over', () => {
    const short = northRoute(300, () => 0);
    const done = hold(started({ bots: 3, profile: short }), 120).find(groupRideFinished);
    if (done === undefined) throw new Error('the rider never finished');
    expect(pressGroupTarget(done, 'faster', 'metric')).toBe(done);
  });

  it('replays: the saved ride under its kept version, with its presses, makes the same log', () => {
    // The second press is made while the first is solved, and takes its place.
    const presses: Record<number, 'slower' | 'faster'> = {
      20_000: 'faster',
      20_250: 'faster',
      45_000: 'slower',
      70_000: 'faster',
    };
    const ridden = last(
      hold(started({ bots: 3 }), 90, (session, atMs) => {
        const press = presses[atMs];
        return press === undefined ? session : pressGroupTarget(session, press, 'metric');
      }),
    );
    const kept = factOf(ridden);
    expect(kept.presses?.map((each) => each.at).filter((at) => at > 20.25)).toStrictEqual([45, 70]);
    expect(kept.presses?.find((each) => each.at === 20.25)?.targetSpeed).toBeCloseTo(
      THIRTY + 2 / 3.6,
      12,
    );

    /** The line from the kept fact alone: its seed, size, first target and presses. */
    const replay = (withPresses: boolean): GroupRideSession =>
      last(
        hold(started({ bots: kept.bots, seed: kept.seed }), 90, (session) => {
          let next = session;
          for (const each of withPresses ? (kept.presses ?? []) : []) {
            if (each.at !== session.state.atMs / 1_000 || each.targetSpeed === undefined) {
              continue;
            }
            next = retargetGroupSession(next, each.press as 'slower' | 'faster', each.targetSpeed);
          }
          return next;
        }),
      );
    expect(kept.version).toBe(GROUP_RIDE_CODE_VERSION);
    expect(factOf(replay(true)).log).toStrictEqual(kept.log);
    expect(factOf(replay(true)).presses).toStrictEqual(kept.presses);
    // The presses are why: without them the line rides another ride.
    expect(factOf(replay(false)).log).not.toStrictEqual(kept.log);
  });

  it('replays a press that went to the edge of the road’s reach: the same plan, on the same step', () => {
    const climbing = toTheFinish(8, 28);
    const ridden = last(
      hold(climbing, 20, (session, atMs) =>
        atMs === 1_000 ? pressGroupTarget(session, 'slower', 'metric') : session,
      ),
    );
    const kept = factOf(ridden);
    expect(kept.presses).toHaveLength(1);
    const replayed = last(
      hold(climbing, 20, (session) => {
        const each = kept.presses?.[0];
        return each?.targetSpeed !== undefined && each.at === session.state.atMs / 1_000
          ? retargetGroupSession(session, 'slower', each.targetSpeed)
          : session;
      }),
    );
    expect(factOf(replayed).log).toStrictEqual(kept.log);
    expect(replayed.state).toStrictEqual(ridden.state);
  });
});

describe('the line held for the rider on the strip — #3421', () => {
  it('says the line is waiting while it waits or regroups, and nothing while it rides', () => {
    const session = started();
    expect(groupRideStrip(session, true).waiting).toBeUndefined();
    for (const phase of ['waiting', 'regrouping'] as const) {
      expect(groupRideStrip({ ...session, phase }, true).waiting).toBe(true);
    }
    for (const phase of ['steady', 'changing', 'latching'] as const) {
      expect(groupRideStrip({ ...session, phase }, true).waiting).toBeUndefined();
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
      const behind = at > 20_000 && at <= 45_000 ? 40 : BOT_TACTIC_WHEEL_GAP_METRES;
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
