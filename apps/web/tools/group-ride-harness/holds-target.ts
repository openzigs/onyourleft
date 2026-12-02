// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #3593, the owner's ride of 2026-12-01: *"no swings, way too slow"*. The
 * group rode far under its target at a steady effort, and its speed swung on
 * level road. This is the ride the diagnosis reproduced it on, and what it
 * measured there, so `holds-target.flat.test.ts` holds the numbers.
 *
 * **The ride**: seven bots, a soft drop, 20 mph, the harness's seed, a rider
 * of 83 kg with their bicycle at a fixed power, through the game's own
 * session at the game's tick, as `ride.ts` rides. The rider presses nothing.
 *
 * **The road** ({@link HOLDS_TARGET_COURSE}): 1.5 km level, 700 m at +4 %,
 * 700 m at −4 %, then 14 km level. One climb, where a rider who needs the
 * draft is dropped and regrouped for, then level road for the rest:
 * {@link FLAT_FROM_SECONDS} on is *the flat after one climb*.
 */

import { gradeAt, type MemberView, type NoDropHold, type RiderStanding } from '@onyourleft/domain';
import { courseOf, type Stretch } from '@onyourleft/domain/group-ride-testing';
import { groupRidePhysics } from '@onyourleft/physics';

import {
  GROUP_RIDE_RIDER_ID,
  startGroupRideSession,
  stepGroupRideSession,
  type GroupRideSession,
} from '../../src/game/group-ride/ride-group';
import { HARNESS_BOTS, HARNESS_SEED, HARNESS_TICK_SECONDS } from './ride';
import { RIDER_MASS_KILOGRAMS } from './riders';

/** Metres a second in a mile an hour. */
export const MPH = 0.44704;

/** The target of the owner's ride: **20 mph**. */
export const HOLDS_TARGET_MPH = 20;

/** One climb and its descent, then level road: see the file comment. */
export const HOLDS_TARGET_COURSE: readonly Stretch[] = [
  [1_500, 0],
  [700, 4],
  [700, -4],
  [14_000, 0],
];

/** From when the ride is on the level road after the climb and its regroup, seconds. */
export const FLAT_FROM_SECONDS = 600;

/** The most ride time a ride is given, seconds: twice the plan's. */
export const HOLDS_TARGET_MOST_SECONDS = 3_800;

/** What the rider pedals at `seconds`, watts. */
export type Effort = (seconds: number) => number;

/** A fixed power. */
export const steadyAt =
  (watts: number): Effort =>
  () =>
    watts;

/** A fixed power, coasting for 4 s of every minute. */
export const coastingAt =
  (watts: number): Effort =>
  (seconds) =>
    seconds % 60 >= 30 && seconds % 60 < 34 ? 0 : watts;

/** One second of the ride. */
export interface HoldsRow {
  readonly seconds: number;
  /** The speed of the first bot of the order: what the HUD's *Group* shows. */
  readonly frontMph: number;
  /** The speed the line is asked. */
  readonly askedMph: number;
  /** The speed the plan asks on the road under the front. */
  readonly planMph: number;
  readonly hold: NoDropHold | null;
  readonly standing: RiderStanding;
  /** The cruise share, 1 where the rule remembers none. */
  readonly cruiseShare: number;
  readonly behindM: number;
  readonly riderM: number;
  /** How late the group is on its plan, seconds. */
  readonly lateSeconds: number;
  /** The first bot's power, watts. */
  readonly frontWatts: number;
}

/** A ride under way. */
export interface HoldsRide {
  readonly effort: Effort;
  readonly total: number;
  step: number;
  session: GroupRideSession;
  rider: MemberView;
  readonly rows: HoldsRow[];
}

const PROFILE = courseOf(HOLDS_TARGET_COURSE);
const OWN = groupRidePhysics(RIDER_MASS_KILOGRAMS);

/** The ride set up, not yet ridden. */
export function startHoldsRide(effort: Effort, targetMph = HOLDS_TARGET_MPH): HoldsRide {
  const targetSpeed = targetMph * MPH;
  const session = startGroupRideSession({
    choice: { targetSpeed, bots: HARNESS_BOTS, kind: 'soft-drop', level: 'learn' },
    profile: PROFILE,
    riderDistance: 0,
    riderSpeed: targetSpeed,
    seed: HARNESS_SEED,
  });
  if (session === undefined) throw new Error('the plan refused the ride');
  return {
    effort,
    total: PROFILE.totalDistance,
    step: 0,
    session,
    rider: session.rider,
    rows: [],
  };
}

/** Ride `ride` on to `untilSeconds` of ride time, or its finish. */
export function rideHoldsOn(ride: HoldsRide, untilSeconds: number): void {
  const most = Math.min(untilSeconds, HOLDS_TARGET_MOST_SECONDS);
  while (ride.step * HARNESS_TICK_SECONDS < most && ride.rider.distanceM < ride.total) {
    const seconds = ride.step * HARNESS_TICK_SECONDS;
    ride.step += 1;
    const grade: number = gradeAt(PROFILE, Math.min(ride.rider.distanceM, ride.total));
    const watts = ride.effort(seconds);
    const rider = OWN.advance(
      ride.rider,
      watts,
      grade,
      HARNESS_TICK_SECONDS,
      ride.session.riderDraft,
    );
    const session = stepGroupRideSession(ride.session, {
      ticks: 1,
      rider,
      riderStopped: false,
      powerWatts: watts,
      thresholdWatts: null,
    });
    ride.rider = rider;
    ride.session = session;
    const { state } = session;
    if (state.atMs % 1_000 !== 0) continue;
    const { order } = state.rotation;
    const firstBot = order.find((id) => id !== GROUP_RIDE_RIDER_ID) as string;
    const bot = state.bots[firstBot] as (typeof state.bots)[string];
    const frontId = order[0] as string;
    const frontM =
      frontId === GROUP_RIDE_RIDER_ID
        ? rider.distanceM
        : (state.bots[frontId] as typeof bot).distanceM;
    const { plan } = session.road;
    ride.rows.push({
      seconds: state.atMs / 1_000,
      frontMph: bot.speedMps / MPH,
      askedMph: session.groupSpeedMps / MPH,
      planMph: plan.speedNowAt(frontM) / MPH,
      hold: state.noDrop.hold,
      standing: state.noDrop.standing,
      cruiseShare: state.noDrop.paceShare ?? 1,
      behindM: state.noDrop.behindM,
      riderM: rider.distanceM,
      lateSeconds: state.ledger.ridingSeconds - plan.plannedSecondsAt(frontM),
      frontWatts: bot.powerWatts ?? 0,
    });
  }
}

/** What the diagnosis measured of a stretch of the ride. */
export interface HoldsMeasure {
  /** The first bot's mean speed, mph. */
  readonly frontMeanMph: number;
  /** The share of its seconds the first bot was under 19 mph. */
  readonly under19Share: number;
  /** The most the first bot's speed changed in any 10 s, mph. */
  readonly mostChangeIn10sMph: number;
  /** How many times the asked speed began to change by more than 2 mph within 5 s. */
  readonly askedJumps: number;
  /** The least asked speed as a share of the plan's, with the rider no more than 15 m behind. */
  readonly leastAskedShareInside15m: number;
  /** The share of its seconds the rider was `off-the-front`. */
  readonly offFrontShare: number;
  /** How many holds began in it. */
  readonly holds: number;
  /** The least the cruise share was. */
  readonly leastCruiseShare: number;
}

/** The measures of `rows` from `fromSeconds` on. */
export function measureHolds(
  rows: readonly HoldsRow[],
  fromSeconds = FLAT_FROM_SECONDS,
): HoldsMeasure {
  const part = rows.filter((row) => row.seconds >= fromSeconds);
  const count = part.length;
  const front = part.map((row) => row.frontMph);
  const asked = part.map((row) => row.askedMph);
  const jumped = (index: number): boolean =>
    index >= 5 && Math.abs((asked[index] as number) - (asked[index - 5] as number)) > 2;
  let mostChange = 0;
  let askedJumps = 0;
  let holds = 0;
  part.forEach((row, index) => {
    if (index >= 10) {
      mostChange = Math.max(
        mostChange,
        Math.abs((front[index] as number) - (front[index - 10] as number)),
      );
    }
    if (jumped(index) && !jumped(index - 1)) askedJumps += 1;
    if (row.hold !== null && index > 0 && (part[index - 1] as HoldsRow).hold === null) holds += 1;
  });
  const inside = part.filter((row) => row.behindM <= 15 && row.planMph > 0);
  return {
    frontMeanMph: front.reduce((sum, each) => sum + each, 0) / count,
    under19Share: front.filter((each) => each < 19).length / count,
    mostChangeIn10sMph: mostChange,
    askedJumps,
    leastAskedShareInside15m: Math.min(...inside.map((row) => row.askedMph / row.planMph)),
    offFrontShare: part.filter((row) => row.standing === 'off-the-front').length / count,
    holds,
    leastCruiseShare: Math.min(...part.map((row) => row.cruiseShare)),
  };
}

/** The rider's average over the whole ride so far, mph. */
export function riderAverageMph(rows: readonly HoldsRow[]): number {
  const last = rows.at(-1) as HoldsRow;
  return last.riderM / last.seconds / MPH;
}

/**
 * The cruise share in the first second with no hold after the line first
 * held for the rider, which on this road is for the rider it dropped on the
 * climb (a wait where the crest runs straight into a descent, a regroup
 * otherwise), or `null` if it never held: the rider was with it over the top.
 */
export function cruiseShareAfterRegroup(rows: readonly HoldsRow[]): number | null {
  const held = rows.findIndex((row) => row.hold !== null);
  if (held < 0) return null;
  const released = rows.slice(held).find((row) => row.hold === null);
  return released === undefined ? null : released.cruiseShare;
}
