// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #3593, the sample rides of 2026-12-01: eight scripted rides over a rolling
 * road, ridden on the pull request's code before the owner's tablet ride, and
 * what they found there. `sample-rides.rolling.test.ts` holds the findings
 * the owner sent back:
 *
 * - **A step in the speed asked at a change of grade.** The plan's speed is a
 *   steady speed for each stretch of road, 26.8 mph down a 2 % descent and
 *   18.2 mph up the 2 % climb at its foot, and the line was asked the one and
 *   then the other. It sat up and braked, a rider at a steady power rolled
 *   past it, and was counted *Ahead* with no break and told they were past
 *   the front.
 * - **The front over its pace after the rider's pull**: 23.8 mph against
 *   22.6 asked, for 7 to 10 s after each pull of a 200 W rider.
 * - **A drop ride left from rest at its whole pace**, and the rider was
 *   dropped in half a minute.
 *
 * And #3622's, from the owner's ride of 2026-12-02: **the pull handed to a
 * rider drawn in the middle of the line**. A steady effort rolls up through
 * the line and has the front by the rules while the picture still had the
 * bots it had passed drawn ahead: *Your pull* at "In line 5 of 8", for as
 * long as the pull lasted ({@link SampleMeasure.pullBehindMostSeconds}).
 *
 * **The ride**: seven bots, 22 mph, the harness's seed, a rider of 83 kg with
 * their bicycle at a power the script names, **from rest**, through the
 * game's own session at the game's tick, as `ride.ts` rides.
 *
 * **The road** ({@link SAMPLE_COURSE}): 2 km level, six half kilometres at
 * +2 % and −2 % in turn, 3 km level, six at +3 % and −3 %, 3 km level.
 * Synthetic, as every course of the harness is.
 */

import {
  gradeAt,
  NO_DROP_BREAK_CLEAR_METRES,
  type GroupRideKind,
  type MemberView,
  type RiderRole,
} from '@onyourleft/domain';
import { courseOf, type Stretch } from '@onyourleft/domain/group-ride-testing';
import { groupRidePhysics } from '@onyourleft/physics';

import {
  GROUP_LINE_LANE,
  GROUP_MOVE_LANE,
  GROUP_RIDE_RIDER_ID,
  groupRideStrip,
  pressGroupPullOff,
  startGroupRideSession,
  stepGroupRideSession,
  type GroupRideSession,
} from '../../src/game/group-ride/ride-group';
import { BIKE_LENGTH_METRES } from '../../src/game/lap-race/pack-layout';
import { MPH } from './holds-target';
import { HARNESS_BOTS, HARNESS_SEED, HARNESS_TICK_SECONDS } from './ride';
import { RIDER_MASS_KILOGRAMS } from './riders';

/** The target of the sample rides: **22 mph**, the owner's ride of 2026-12-01. */
export const SAMPLE_TARGET_MPH = 22;

/** The most the front may ride on level road: the target and 5.5 %, **23.2 mph**. */
export const SAMPLE_FLAT_MOST_MPH = 23.2;

/** Level, rollers at 2 %, level, rollers at 3 %, level: see the file comment. */
export const SAMPLE_COURSE: readonly Stretch[] = [
  [2_000, 0],
  ...Array.from({ length: 6 }, (_, index): Stretch => [500, index % 2 === 0 ? 2 : -2]),
  [3_000, 0],
  ...Array.from({ length: 6 }, (_, index): Stretch => [500, index % 2 === 0 ? 3 : -3]),
  [3_000, 0],
];

/** One of the sample rides. */
export interface SampleScript {
  readonly kind: GroupRideKind;
  /** What the rider pedals at `seconds`, watts. */
  readonly watts: (seconds: number) => number;
  /** Whether the rider presses pull off once their pull's time is up. */
  readonly pressesWhenUp?: boolean;
}

/** A steady power on a soft drop ride, never pressing. */
export const sampleSteady = (watts: number): SampleScript => ({
  kind: 'soft-drop',
  watts: () => watts,
});

/** A steady 200 W who presses pull off when their pull's time is up. */
export const SAMPLE_TURN_ON_THE_FRONT: SampleScript = {
  kind: 'soft-drop',
  watts: () => 200,
  pressesWhenUp: true,
};

/** A steady 180 W who rides 400 W for 20 s from five minutes: a real break. */
export const SAMPLE_SURGE: SampleScript = {
  kind: 'soft-drop',
  watts: (seconds) => (seconds >= 300 && seconds < 320 ? 400 : 180),
};

/** A steady 180 W on a drop ride. */
export const SAMPLE_DROP: SampleScript = { kind: 'drop', watts: () => 180 };

/** One second of a sample ride. */
export interface SampleRow {
  readonly seconds: number;
  /** The speed of the first bot of the order: what the HUD's *Group* shows. */
  readonly frontMph: number;
  /** Where that bot is, metres. */
  readonly frontM: number;
  readonly role: RiderRole;
  /** Whether the strip reads *Ahead*. */
  readonly ahead: boolean;
  /** How far the rider is behind the line, metres. */
  readonly behindM: number;
  /** How far the rider is up the road of the furthest bot, metres; under 0 behind it. */
  readonly leadM: number;
  /** Whether the strip shows the rider's pull (#3622). */
  readonly pulling: boolean;
  /** How many bots of the line's order are drawn ahead of the rider along the road (#3622). */
  readonly lineDrawnAhead: number;
  /** The rider's shelter: the share of their drag the draft takes off (#3622). */
  readonly shelter: number;
}

/** A sample ride under way. */
export interface SampleRide {
  readonly script: SampleScript;
  step: number;
  session: GroupRideSession;
  rider: MemberView;
  pressing: boolean;
  readonly rows: SampleRow[];
  /** Each cue as it was first said. */
  readonly cues: { readonly kind: string; readonly seconds: number }[];
  /** How many times the rider was drawn back across into the line's lane from the lane they change places in (#3622). */
  cameBack: number;
  /** How many of those began with a bot of the line drawn under a bike length from them along the road. */
  cutIn: number;
}

const PROFILE = courseOf(SAMPLE_COURSE);
const TOTAL: number = PROFILE.totalDistance;
const OWN = groupRidePhysics(RIDER_MASS_KILOGRAMS);

/** The ride set up at rest, not yet ridden. */
export function startSampleRide(script: SampleScript): SampleRide {
  const session = startGroupRideSession({
    choice: {
      targetSpeed: SAMPLE_TARGET_MPH * MPH,
      bots: HARNESS_BOTS,
      kind: script.kind,
      level: 'learn',
    },
    profile: PROFILE,
    riderDistance: 0,
    riderSpeed: 0,
    seed: HARNESS_SEED,
  });
  if (session === undefined) throw new Error('the plan refused the ride');
  return {
    script,
    step: 0,
    session,
    rider: session.rider,
    pressing: false,
    rows: [],
    cues: [],
    cameBack: 0,
    cutIn: 0,
  };
}

/** Ride `ride` on to `untilSeconds` of ride time, or its finish. */
export function rideSampleOn(ride: SampleRide, untilSeconds: number): void {
  while (ride.step * HARNESS_TICK_SECONDS < untilSeconds && ride.rider.distanceM < TOTAL) {
    const seconds = ride.step * HARNESS_TICK_SECONDS;
    ride.step += 1;
    const grade: number = gradeAt(PROFILE, Math.min(ride.rider.distanceM, TOTAL));
    const watts = ride.script.watts(seconds);
    let { session } = ride;
    const { pull } = session.state.rotation;
    const press =
      ride.script.pressesWhenUp === true &&
      session.role === 'on-front' &&
      pull !== null &&
      pull.by === GROUP_RIDE_RIDER_ID &&
      session.state.atMs >= pull.endsAtMs;
    if (press && !ride.pressing) session = pressGroupPullOff(session);
    ride.pressing = press;
    const rider = OWN.advance(ride.rider, watts, grade, HARNESS_TICK_SECONDS, session.riderDraft);
    const said = session.cue;
    const laneBefore = session.riderSteer.lane;
    session = stepGroupRideSession(session, {
      ticks: 1,
      rider,
      riderStopped: false,
      powerWatts: watts,
      thresholdWatts: null,
    });
    ride.rider = rider;
    ride.session = session;
    if (laneBefore === GROUP_MOVE_LANE && session.riderSteer.lane === GROUP_LINE_LANE) {
      ride.cameBack += 1;
      const { bots, rotation } = session.state;
      const near = rotation.order.some((id) => {
        const each = bots[id];
        if (each === undefined) return false;
        const by = each.distanceM + (session.pack.get(id)?.shift ?? 0) - rider.distanceM;
        return Math.abs(by) < BIKE_LENGTH_METRES - 1e-6;
      });
      if (near) ride.cutIn += 1;
    }
    if (session.cue !== undefined && session.cue !== said) {
      ride.cues.push({ kind: session.cue.kind, seconds: session.cue.atSeconds });
    }
    const { state } = session;
    if (state.atMs % 1_000 !== 0) continue;
    const firstBot = state.rotation.order.find((id) => id !== GROUP_RIDE_RIDER_ID) as string;
    const bot = state.bots[firstBot] as (typeof state.bots)[string];
    ride.rows.push({
      seconds: state.atMs / 1_000,
      frontMph: bot.speedMps / MPH,
      frontM: bot.distanceM,
      role: session.role,
      ahead: groupRideStrip(session, true).ahead === true,
      behindM: state.noDrop.behindM,
      leadM: rider.distanceM - Math.max(...Object.values(state.bots).map((each) => each.distanceM)),
      pulling: groupRideStrip(session, true).pullLeftSeconds !== undefined,
      // As the frame draws them: the odometer and the pack layout's shift.
      lineDrawnAhead: state.rotation.order.filter((id) => {
        const each = state.bots[id];
        return (
          each !== undefined &&
          each.distanceM + (session.pack.get(id)?.shift ?? 0) > rider.distanceM
        );
      }).length,
      shelter: 1 - session.riderDraft,
    });
  }
}

/** How long a set-off is left out of the measures, seconds: the first minute. */
export const SAMPLE_SETTLED_SECONDS = 60;

/** Whether `metres` is on one of the course's three level stretches, 300 m past a descent's end. */
const levelAt = (metres: number): boolean =>
  (metres >= 300 && metres < 2_000) ||
  (metres >= 5_300 && metres < 8_000) ||
  (metres >= 11_300 && metres < 14_000);

/** Whether the front is on level road, and was 60 m ago. */
const onTheFlat = (row: SampleRow): boolean => levelAt(row.frontM) && levelAt(row.frontM - 60);

/** What the sample rides measured. */
export interface SampleMeasure {
  /** The most the first bot rode on level road after the set-off, mph. */
  readonly flatMostMph: number;
  /** The most its speed changed in any 10 s wholly on level road, mph. */
  readonly flatMostChangeIn10sMph: number;
  /** The most its speed changed in any 10 s on any road, mph: the hills' swing. */
  readonly mostChangeIn10sMph: number;
  /** The seconds the rider was `off-the-front`, or read *Ahead*. */
  readonly aheadSeconds: number;
  /** When the rider was first so, seconds, or `null` if never. */
  readonly aheadFromSeconds: number | null;
  /**
   * How many times the rider was told they were past the front while clear of
   * the line, a bike length and the wheel band up the road of every bot
   * (`NO_DROP_BREAK_CLEAR_METRES`). Not the cue said as a bot comes through a
   * rider who overstays the front (#3499), who is level with it for a moment.
   */
  readonly pastFrontCuesClear: number;
  /** How long the rider was shown their pull in all, seconds (#3622). */
  readonly pullSeconds: number;
  /**
   * The longest the strip showed the rider's pull with a bot of the line
   * drawn ahead of them, seconds (#3622): told they are on the front, with a
   * rider in front of them on the screen.
   */
  readonly pullBehindMostSeconds: number;
  /** The most bots of the line drawn ahead of the rider while the strip showed their pull (#3622). */
  readonly pullBehindMostAhead: number;
}

/** The measures of a ride so far. */
export function measureSample(ride: SampleRide): SampleMeasure {
  const { rows } = ride;
  const settled = rows.filter((row) => row.seconds > SAMPLE_SETTLED_SECONDS);
  let mostChange = 0;
  let flatMostChange = 0;
  settled.forEach((row, index) => {
    if (index < 10) return;
    const change = Math.abs(row.frontMph - (settled[index - 10] as SampleRow).frontMph);
    mostChange = Math.max(mostChange, change);
    if (settled.slice(index - 10, index + 1).every(onTheFlat)) {
      flatMostChange = Math.max(flatMostChange, change);
    }
  });
  const ahead = rows.filter((row) => row.role === 'off-the-front' || row.ahead);
  let behind = 0;
  let behindMost = 0;
  for (const row of rows) {
    behind = row.pulling && row.lineDrawnAhead > 0 ? behind + 1 : 0;
    behindMost = Math.max(behindMost, behind);
  }
  const pulling = rows.filter((row) => row.pulling);
  return {
    pullSeconds: pulling.length,
    pullBehindMostSeconds: behindMost,
    pullBehindMostAhead: Math.max(0, ...pulling.map((row) => row.lineDrawnAhead)),
    flatMostMph: Math.max(...settled.filter(onTheFlat).map((row) => row.frontMph)),
    flatMostChangeIn10sMph: flatMostChange,
    mostChangeIn10sMph: mostChange,
    aheadSeconds: ahead.length,
    aheadFromSeconds: ahead[0]?.seconds ?? null,
    pastFrontCuesClear: ride.cues.filter((cue) => {
      if (cue.kind !== 'past-front') return false;
      const then = rows.find((row) => row.seconds >= cue.seconds);
      return then !== undefined && then.leadM > NO_DROP_BREAK_CLEAR_METRES;
    }).length,
  };
}
