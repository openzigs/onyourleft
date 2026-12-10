// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #3309's harness: **the scripted riders**. What each one pedals, tick by
 * tick, given the group as the tick begins. Nothing here moves a rider: the
 * power goes through the one physics in `ride.ts`, as a real rider's legs do.
 *
 * | Rider | What they do |
 * |---|---|
 * | `steady` | holds the wheel, holds the group's speed on the front, presses pull off when the pull's time is up |
 * | `surger` | as `steady`, but lifts on the front: rides {@link SURGE_KMH} over the group's speed |
 * | `gap-opener` | as `steady`, but drifts off the wheel: out to {@link DRIFT_METRES} behind it and back, again and again |
 * | `weak` | {@link WEAK_SHARE} of the group's power, whatever the group does |
 * | `absent` | as `steady`, but stops pedalling for {@link ABSENT_FROM_SECONDS}–{@link ABSENT_TO_SECONDS} |
 * | `never-presses` | as `steady`, but never presses pull off: at the pull's end they fade on the front by {@link FADE_KMH} |
 * | `fixed-power` | {@link FIXED_WATTS} whatever the group does: the owner's note (3) on #3309 |
 * | `follows-6m` | as `steady`, but {@link FOLLOW_NEAR_METRES} behind the line, past the wheel band: #3444 |
 * | `follows-12m` | the same, {@link FOLLOW_FAR_METRES} behind it |
 * | `wanders-15m` | the same, wandering out to {@link WANDER_METRES} behind it and back every {@link WANDER_CYCLE_SECONDS} s |
 * | `climb-stop` | as `absent`, but the stop is {@link CLIMB_STOP_FROM_SECONDS}–{@link CLIMB_STOP_TO_SECONDS}, on the rolling course's first climb (#3405) |
 * | `sweep-wheel-6m` | as `steady`, but {@link SWEEP_WHEEL_NEAR_METRES} behind every wheel but the sweep's, whose wheel they take: #3466 |
 * | `sweep-wheel-12m` | the same, {@link SWEEP_WHEEL_FAR_METRES} behind every other wheel |
 * | `screen` | steers by the screen: the wheel drawn ahead of them in their lane, the HUD's pull countdown for the press (#3502) |
 * | `effort-150` … `effort-250` | a steady effort whatever the group does, and never presses: {@link STEADY_EFFORTS} (#3502) |
 * | `presses-holds` | as `steady`, but after the press holds the group's speed and does not ease (#3502, #3500) |
 * | `breaks-away` | as `steady`, but rides {@link BREAK_WATTS} for {@link BREAK_FROM_SECONDS}–{@link BREAK_TO_SECONDS}: a real break off the front (#3502) |
 * | `presses-when-told` | as `steady`, but presses pull off only once the cue line has said `pull-off` in their pull (#3443) |
 * | `sits-in` | as `steady`, but sits in from the press: never takes the front, and is passed over (#3446) |
 * | `brief-stop` | as `absent`, but the stop is {@link BRIEF_STOP_FROM_SECONDS}–{@link BRIEF_STOP_TO_SECONDS}: a stop and a start again short enough to ride twice in one case (#3760) |
 * | `crest-stop` | as `absent`, but the stop is {@link CREST_STOP_FROM_SECONDS}–{@link CREST_STOP_TO_SECONDS}, just short of the rolling course's first crest (#3406) |
 *
 * ⚠️ **A wheel-holder has a brake, and a rider on a trainer has none.** Where
 * the wheel rule asks for less than nothing (in the shelter of the line down
 * a descent) they pedal nothing and are slowed by the missing watts, as
 * `@onyourleft/physics` §`group-ride-testing.ts` scripts it, so the group is
 * judged behind a wheel that is held. On the front there is no wheel to ride
 * into, and the brake is off: a rider coming off a descent there coasts down
 * to the group's speed, as one on a trainer does. `weak` and `fixed-power`
 * have none anywhere: what a rider at a fixed effort does to the line is
 * theirs to show.
 *
 * The six of the issue are the first six; `fixed-power` is the seventh, for
 * the owner's note, and has no pass mark (`marks.ts`). `sits-in` is the
 * Phase 1 review's rider (#3446): told `past-front` each time the line passed
 * them over, until the band had the wheel band in it. The three followers
 * are #3444's: a rider who follows past the wheel band, where the remembered
 * pace once followed the line's own speed down to a standstill. `climb-stop`
 * is the eleventh, for #3405. The two sweep-wheel riders are #3466's:
 * #3444's followers, but taking the sweep's wheel when it comes back, as
 * #3444's review rider did.
 *
 * The last seven are #3502's, found by the owner's ride of 2026-11-29: the
 * rules' own wheel is not what a person on a trainer steers by. `screen`
 * reads only what is drawn and what the HUD shows; the four steady efforts
 * are what a rider who sets a power and leaves it does, the owner's 180 W
 * among them; `presses-holds` presses and keeps the front's speed;
 * `breaks-away` really goes up the road once.
 *
 * `presses-when-told` is #3443's: a rider who waits to be told. `steady`
 * reads the rotation's own pull time and presses on it, so it never showed
 * that on a climb the cue was never selected and such a rider pulled for the
 * whole climb.
 *
 * `brief-stop` is #3760's, and has no pass mark: the `absent` rider's start
 * again is at 240 s, past what a case that rides twice can reach, so nothing
 * compared two runs of a rejoin.
 *
 * `crest-stop` is #3406's: `absent` with the stop just short of a crest,
 * where a waiting line once coasted on down the far side.
 */

import {
  BOT_TACTIC_WHEEL_GAP_METRES,
  botWheelWatts,
  gradeAt,
  groupWheelGapM,
  ROTATION_EASE_SHARE,
  type GroupBot,
  type GroupRideState,
  type GroupRoad,
  type MemberView,
  type RiderRole,
} from '@onyourleft/domain';
import type { GroupRidePhysics } from '@onyourleft/physics';

import {
  GROUP_LINE_LANE,
  GROUP_PULL_OFF_LANE,
  GROUP_RIDE_RIDER_ID,
} from '../../src/game/group-ride/ride-group';
import type { GroupRideCueShown, GroupRideHud } from '../../src/game/hud/group-ride-hud';
import { LANE_OFFSETS_METRES } from '../../src/game/lanes';
import { BIKE_LENGTH_METRES } from '../../src/game/lap-race/pack-layout';

/** The scripted riders, in the score table's order. */
export const SCRIPTED_RIDERS = [
  'steady',
  'surger',
  'gap-opener',
  'weak',
  'absent',
  'never-presses',
  'fixed-power',
  'follows-6m',
  'follows-12m',
  'wanders-15m',
  'climb-stop',
  'sweep-wheel-6m',
  'sweep-wheel-12m',
  'screen',
  'effort-150',
  'effort-180',
  'effort-200',
  'effort-250',
  'presses-holds',
  'breaks-away',
  'presses-when-told',
  'sits-in',
  'brief-stop',
  'crest-stop',
] as const;

/** One of {@link SCRIPTED_RIDERS}. */
export type ScriptedRider = (typeof SCRIPTED_RIDERS)[number];

/** The scripted rider's mass with their bicycle, kilograms: not a bot's 75. */
export const RIDER_MASS_KILOGRAMS = 83;

/** The scripted rider's critical power, watts: what their wheel rule's correction is a share of. */
export const RIDER_CP_WATTS = 300;

/** The most any scripted rider rides, watts. */
export const RIDER_MOST_WATTS = 600;

/** How far over the group's speed the `surger` rides on the front, km/h: over the cue's 2 km/h band. */
export const SURGE_KMH = 4;

/** How far behind the wheel the `gap-opener` drifts, metres: inside the 5 m band, over the cue's 2 m. */
export const DRIFT_METRES = 4;

/** How long one of the `gap-opener`'s drifts out and back takes, seconds. */
export const DRIFT_CYCLE_SECONDS = 90;

/** The `weak` rider's share of the group's power: the issue's **60 %**. */
export const WEAK_SHARE = 0.6;

/**
 * When the `absent` rider stops pedalling, seconds into the ride: about
 * 500 m in, on the level kilometre every course starts with, so the stop
 * scores the wait and not the road. A stop on a climb is
 * {@link CLIMB_STOP_FROM_SECONDS}'s, and one just short of a crest
 * {@link CREST_STOP_FROM_SECONDS}'s.
 */
export const ABSENT_FROM_SECONDS = 60;

/** When the `absent` rider starts again: **three minutes** later. */
export const ABSENT_TO_SECONDS = 240;

/**
 * When the `climb-stop` rider stops pedalling, seconds into the ride:
 * **180**, on the rolling course's first climb, about 1 450 m in (#3405). On
 * the flat course it is level road, and on the hilly one the foot of its
 * climb. Before #3405 the group set off again from that stop at a crawl and
 * stayed at one for most of half an hour: the pace it remembered was seeded
 * from the rider's standing start.
 */
export const CLIMB_STOP_FROM_SECONDS = 180;

/** When the `climb-stop` rider starts again: **three minutes** later, as the `absent` rider does. */
export const CLIMB_STOP_TO_SECONDS = 360;

/**
 * When the `brief-stop` rider stops pedalling, seconds into the ride: **12**
 * (#3760). Early, so that the stop, the group's wait, the start again and
 * the rejoin are all over inside a minute, and a case can ride the whole of
 * it twice (`main.test.ts`).
 *
 * ⚠️ A rider on a trainer has no brake: stopped, they coast. On a climb that
 * is a standstill within seconds, and the stop drops them off the wheel; on
 * level road {@link BRIEF_STOP_TO_SECONDS} comes before they are off it, and
 * there is no rejoin to score. The case rides a course that climbs from
 * 100 m. On the fixture courses, level for their first kilometre, this rider
 * only eases, and has no pass mark.
 */
export const BRIEF_STOP_FROM_SECONDS = 12;

/** When the `brief-stop` rider starts again: **18 s** later. */
export const BRIEF_STOP_TO_SECONDS = 30;

/**
 * When the `crest-stop` rider stops pedalling, seconds into the ride:
 * **185**. On the rolling course they roll to rest about 9 m short of its
 * first crest, at 1 500 m, with the front of the line at the top (#3406). On
 * the flat course it is level road, and on the hilly one the foot of its
 * climb. Before #3406 the bots over the top coasted on down the descent and
 * stood about 600 m from the rider for the rest of the stop: a waiting line
 * had no brake.
 */
export const CREST_STOP_FROM_SECONDS = 185;

/** When the `crest-stop` rider starts again: **three minutes** later, as the `absent` rider does. */
export const CREST_STOP_TO_SECONDS = 365;

/** How far under the group's speed the `never-presses` rider fades once their pull's time is up, km/h. */
export const FADE_KMH = 3;

/** The `fixed-power` rider's watts: the owner's simulated rider of note (3). */
export const FIXED_WATTS = 120;

/**
 * How far behind the line the `follows-6m` rider sits, metres: **6**, past the
 * 5 m wheel band (`NO_DROP_GAPPED_METRES`), where #3444 found the group
 * brought to a standstill once the pace was remembered.
 */
export const FOLLOW_NEAR_METRES = 6;

/** How far behind the line the `follows-12m` rider sits, metres: **12**, well inside the 30 m reach. */
export const FOLLOW_FAR_METRES = 12;

/** How far behind the line the `wanders-15m` rider wanders out to, metres: #3444's **15**. */
export const WANDER_METRES = 15;

/** How long one of the `wanders-15m` rider's wanders out and back takes, seconds: #3444's **2 minutes**. */
export const WANDER_CYCLE_SECONDS = 120;

/**
 * How far behind every wheel but the sweep's the `sweep-wheel-6m` rider
 * sits, metres: **6**, past the 5 m wheel band (`NO_DROP_GAPPED_METRES`), so
 * the sweep comes back to them and they take its wheel (#3466).
 */
export const SWEEP_WHEEL_NEAR_METRES = 6;

/** The same for the `sweep-wheel-12m` rider, metres: **12**, well inside the 30 m reach. */
export const SWEEP_WHEEL_FAR_METRES = 12;

/**
 * The steady efforts of #3502, watts: **150, 180, 200 and 250**. The owner
 * rode about 180 W through their ride of 2026-11-29; the others bracket it,
 * from under what the front of the line needs at the harness's 30 km/h to
 * well over it.
 */
export const STEADY_EFFORTS = {
  'effort-150': 150,
  'effort-180': 180,
  'effort-200': 200,
  'effort-250': 250,
} as const;

/** What the `breaks-away` rider rides for their break, watts: far past what holds the line. */
export const BREAK_WATTS = 450;

/** When the `breaks-away` rider goes, seconds into the ride: on the level start of every course. */
export const BREAK_FROM_SECONDS = 30;

/** When the `breaks-away` rider sits up: **20 s** later, long enough to be well clear. */
export const BREAK_TO_SECONDS = 50;

/** Two members nearer than this across the road are drawn in one lane, metres: half a lane. */
const SAME_LANE_METRES = 0.875;

/** Where the line's lane is across the road, metres (`ride-group.ts` §`GROUP_LINE_LANE`). */
const LINE_LATERAL_M = LANE_OFFSETS_METRES[GROUP_LINE_LANE] as number;

/** Where the pull-off lane is across the road, metres (`ride-group.ts` §`GROUP_PULL_OFF_LANE`). */
const PULL_OFF_LATERAL_M = LANE_OFFSETS_METRES[GROUP_PULL_OFF_LANE] as number;

/** Where a bot is drawn, as a frame draws the newest tick. */
export interface DrawnMember {
  /** Along the road, metres: its odometer and the pack layout's shift. */
  readonly alongM: number;
  /** Across the road, metres. */
  readonly lateralM: number;
  /** Its speed, m/s. */
  readonly speedMps: number;
}

/**
 * The group as the last tick left it: what `ride-group.ts` keeps of each tick
 * (`GroupRideSession`'s `state`, `road`, `role`, `riderDraft` and
 * `groupSpeedMps`), and all a scripted rider reads of it.
 */
export interface GroupNow {
  readonly state: GroupRideState;
  readonly road: GroupRoad;
  /** The rider's role, their standing included. */
  readonly role: RiderRole;
  /** The rider's draft multiplier from the last tick. */
  readonly riderDraft: number;
  /** The group's speed now, m/s. */
  readonly groupSpeedMps: number;
  /** Where each bot is drawn (#3502): what a rider who steers by the screen sees. */
  readonly drawn: ReadonlyMap<string, DrawnMember>;
  /** Where the rider is drawn across the road, metres. */
  readonly riderLateralM: number;
  /** The HUD's role strip as it reads now (`groupRideStrip`). */
  readonly strip: GroupRideHud;
  /** The last cue the cue line was handed (`GroupRideSession.cue`), `undefined` before the first (#3443). */
  readonly cue: GroupRideCueShown | undefined;
}

/** What a scripted rider reads as a tick begins. */
export interface RiderMoment {
  /** Ride time, seconds. */
  readonly seconds: number;
  /** The group as the tick begins. */
  readonly group: GroupNow;
  /** The rider as the tick begins. */
  readonly rider: MemberView;
  /** The grade under the rider, percent. */
  readonly grade: number;
  /** The physics at the rider's own mass. */
  readonly own: GroupRidePhysics;
}

/** What a scripted rider does in a tick. */
export interface RiderAction {
  /** What they pedal, watts: under zero asks for a brake (above). */
  readonly wanted: number;
  /** Whether a `wanted` under zero is braked off; otherwise it is pedalling nothing. */
  readonly brakes: boolean;
  /**
   * Whether they have stopped, with the ride not paused: what `GameView` says
   * while the power reading is not live, and until #3621 while the recording
   * was paused too. The line waits. A paused ride is not ridden here: it
   * steps nothing of the group (`ride-group.test.ts` §"a paused ride").
   */
  readonly stopped: boolean;
  /** Whether they press pull off in this tick. */
  readonly press: boolean;
  /** Whether they sit in (`setGroupSitIn`); absent, they do not. */
  readonly sitsIn?: boolean;
}

/** The grade at `odometer` on the course, percent; held to the course's ends. */
function gradeUnder(course: GroupRoad['course'], odometer: number): number {
  return gradeAt(course, Math.min(Math.max(0, odometer), course.totalDistance));
}

/**
 * The wheel rule: what holds the rider `furtherM` behind the wheel `id`'s
 * usual gap, of open road between the wheels as the bots hold theirs (#3633).
 */
function onWheel(moment: RiderMoment, id: string, furtherM: number): number {
  const { group, rider, grade, own } = moment;
  const { course, physics } = group.road;
  const wheel = group.state.bots[id] as GroupBot;
  // The wheel's own surplus over holding its speed, at the rider's mass: so
  // the rider goes with a wheel that is speeding up, as a bot behind it does.
  // ⚠️ Not the sweep's (#3466): it rides at the rider's own speed and adds the
  // rider's own change of speed as its surplus (`step.ts`), so what it shows
  // is the rider's own effort handed back. Read here, each of the two read
  // the other's and the pair slowed itself to a crawl. A person on a trainer
  // sees the sweep's gap and speed, which the correction below still reads.
  const surplus =
    wheel.powerWatts === null || id === group.state.noDrop.sweep
      ? 0
      : ((wheel.powerWatts -
          physics.holdWatts(
            wheel.speedMps,
            gradeUnder(course, wheel.distanceM),
            wheel.dragFactor,
          )) *
          RIDER_MASS_KILOGRAMS) /
        physics.massKilograms;
  return botWheelWatts({
    gapMetres: groupWheelGapM(wheel.distanceM, rider.distanceM) - furtherM,
    closingMetresPerSecond: rider.speedMps - wheel.speedMps,
    holdWatts: own.holdWatts(wheel.speedMps, grade, group.riderDraft) + surplus,
    cpWatts: RIDER_CP_WATTS,
  });
}

/** What brings the rider to `speedMps` and holds them there: the wheel rule with no wheel. */
function heldAt(moment: RiderMoment, speedMps: number): number {
  const { rider, grade, own, group } = moment;
  return botWheelWatts({
    gapMetres: BOT_TACTIC_WHEEL_GAP_METRES,
    closingMetresPerSecond: rider.speedMps - speedMps,
    holdWatts: own.holdWatts(speedMps, grade, group.riderDraft),
    cpWatts: RIDER_CP_WATTS,
  });
}

/** Whether the rider's own pull's time is up. */
function pullIsUp(group: GroupNow): boolean {
  const { pull } = group.state.rotation;
  return (
    group.role === 'on-front' &&
    pull !== null &&
    pull.by === GROUP_RIDE_RIDER_ID &&
    group.state.atMs >= pull.endsAtMs
  );
}

/** Whether the cue line has said `pull-off` since the rider's own pull began (#3443). */
function toldToPullOff(group: GroupNow): boolean {
  const { pull } = group.state.rotation;
  return (
    group.role === 'on-front' &&
    pull !== null &&
    pull.by === GROUP_RIDE_RIDER_ID &&
    group.cue?.kind === 'pull-off' &&
    group.cue.atSeconds * 1_000 >= pull.fromMs
  );
}

/** What a wheel-holder pedals, and whether they brake. */
type Pedalled = Pick<RiderAction, 'wanted' | 'brakes'>;

/**
 * A wheel-holder: on the front, the group's speed now and `frontKmh` over it,
 * with no brake (there is no wheel to ride into); on the wheel ahead,
 * `furtherM` further back than its gap; aside, easing to let the line pass
 * and then onto its last wheel.
 */
function wheelHolder(moment: RiderMoment, frontKmh: number, furtherM: number): Pedalled {
  const { group } = moment;
  const { order } = group.state.rotation;
  const seat = order.indexOf(GROUP_RIDE_RIDER_ID);
  if (seat === 0) {
    return { wanted: heldAt(moment, group.groupSpeedMps + frontKmh / 3.6), brakes: false };
  }
  // Behind the sweep, which comes back to sit a wheel gap ahead, they take its wheel.
  const further = (id: string): number => (id === group.state.noDrop.sweep ? 0 : furtherM);
  if (seat > 0) {
    const wheel = order[seat - 1] as string;
    return { wanted: onWheel(moment, wheel, further(wheel)), brakes: true };
  }
  const last = order[order.length - 1] as string;
  const latch = onWheel(moment, last, further(last));
  return {
    wanted:
      group.role === 'latching'
        ? latch
        : Math.max(latch, heldAt(moment, group.groupSpeedMps * (1 - ROTATION_EASE_SHARE))),
    brakes: true,
  };
}

/** How far further back than the wheel's gap the `gap-opener` is at `seconds`: out and back. */
export function driftAt(seconds: number): number {
  const phase = (seconds % DRIFT_CYCLE_SECONDS) / DRIFT_CYCLE_SECONDS;
  const out = phase < 0.5 ? phase * 2 : 2 - phase * 2;
  return Math.max(0, out * DRIFT_METRES - BOT_TACTIC_WHEEL_GAP_METRES);
}

/**
 * A follower: on the front, the group's speed now, with no brake; behind,
 * `distanceM` behind the line's wheel ahead of them, and aside, behind its
 * last wheel, easing to let it pass as a wheel-holder does.
 *
 * ⚠️ **The sweep is not the wheel they follow.** A rider who follows the
 * group at a distance follows the group: the sweep that drops back to them
 * (#3301) rides at their own speed a wheel gap ahead of them. A rider who
 * takes its wheel instead is `sweep-wheel-6m` and `sweep-wheel-12m` (#3466).
 */
function follower(moment: RiderMoment, distanceM: number): Pedalled {
  const { group } = moment;
  const { order } = group.state.rotation;
  const seat = order.indexOf(GROUP_RIDE_RIDER_ID);
  const ahead = (seat < 0 ? order : order.slice(0, seat)).filter(
    (id) => id !== group.state.noDrop.sweep,
  );
  const wheel = ahead[ahead.length - 1];
  if (seat === 0 || wheel === undefined) return wheelHolder(moment, 0, 0);
  const further = Math.max(0, distanceM - BOT_TACTIC_WHEEL_GAP_METRES);
  const on = onWheel(moment, wheel, further);
  if (seat > 0 || group.role === 'latching') return { wanted: on, brakes: true };
  return {
    wanted: Math.max(on, heldAt(moment, group.groupSpeedMps * (1 - ROTATION_EASE_SHARE))),
    brakes: true,
  };
}

/** How far behind the line the `wanders-15m` rider is at `seconds`: out to {@link WANDER_METRES} and back. */
export function wanderAt(seconds: number): number {
  const phase = (seconds % WANDER_CYCLE_SECONDS) / WANDER_CYCLE_SECONDS;
  const out = phase < 0.5 ? phase * 2 : 2 - phase * 2;
  return Math.max(BOT_TACTIC_WHEEL_GAP_METRES, out * WANDER_METRES);
}

/** Whether `each` is drawn in the line's lane. */
const inLine = (each: DrawnMember): boolean =>
  Math.abs(each.lateralM - LINE_LATERAL_M) < SAME_LANE_METRES;

/**
 * The bot drawn nearest ahead of the rider in the line's lane, or `undefined`
 * with none: the wheel a rider who steers by the screen follows.
 */
function drawnWheel(group: GroupNow, riderM: number): DrawnMember | undefined {
  let nearest: DrawnMember | undefined;
  for (const each of group.drawn.values()) {
    if (!inLine(each) || each.alongM <= riderM) continue;
    if (nearest === undefined || each.alongM < nearest.alongM) nearest = each;
  }
  return nearest;
}

/** Whether a bot of the line's lane is still drawn behind the rider: the line not yet past them. */
function lineDrawnBehind(group: GroupNow, riderM: number): boolean {
  return [...group.drawn.values()].some((each) => inLine(each) && each.alongM < riderM);
}

/**
 * A rider who steers by the screen (#3502): the wheel rule on the bot drawn
 * nearest ahead in their lane, a bike length and the wheel gap behind it as
 * the drawing spaces a line; with none drawn ahead, the *Group* speed the HUD
 * shows; pull off pressed when the HUD's pull countdown reads nought. Drawn
 * out in the pull-off lane, they ease while the line is still drawn beside
 * and ahead of them, as a rider who watches it go past does. Drawn out on the
 * other side, where a rider changing places in the line is drawn (#3622,
 * `ride-group.ts` §`GROUP_MOVE_LANE`), they ride on as they were, nobody
 * having pulled off; unless the strip reads *Your place* further back than
 * where they are, and then they ease back to it as it says.
 */
function screenSteerer(moment: RiderMoment): RiderAction {
  const { group, rider, grade, own } = moment;
  const riding = { stopped: false, press: group.strip.pullLeftSeconds === 0 };
  const aside = Math.abs(group.riderLateralM - LINE_LATERAL_M) >= SAME_LANE_METRES;
  const pulledOff = Math.abs(group.riderLateralM - PULL_OFF_LATERAL_M) < SAME_LANE_METRES;
  const placedBack = group.strip.seat !== undefined && group.strip.seat > group.strip.place;
  const out = aside && (pulledOff || placedBack);
  if (out && lineDrawnBehind(group, rider.distanceM)) {
    return {
      ...riding,
      wanted: heldAt(moment, group.strip.groupSpeed * (1 - ROTATION_EASE_SHARE)),
      brakes: true,
    };
  }
  const wheel = drawnWheel(group, rider.distanceM);
  if (wheel === undefined) {
    return { ...riding, wanted: heldAt(moment, group.strip.groupSpeed), brakes: false };
  }
  return {
    ...riding,
    wanted: botWheelWatts({
      gapMetres: wheel.alongM - rider.distanceM - BIKE_LENGTH_METRES,
      closingMetresPerSecond: rider.speedMps - wheel.speedMps,
      holdWatts: own.holdWatts(wheel.speedMps, grade, group.riderDraft),
      cpWatts: RIDER_CP_WATTS,
    }),
    brakes: true,
  };
}

/** A wheel-holder who presses on time and then holds the group's speed aside, not easing (#3500). */
function pressesAndHolds(moment: RiderMoment): RiderAction {
  const { group } = moment;
  const aside = group.state.rotation.order.indexOf(GROUP_RIDE_RIDER_ID) < 0;
  const held = aside
    ? { wanted: heldAt(moment, group.groupSpeedMps), brakes: false }
    : wheelHolder(moment, 0, 0);
  return { stopped: false, press: pullIsUp(group), ...held };
}

/** What `who` does in the tick that `moment` begins. */
export function riderAction(who: ScriptedRider, moment: RiderMoment): RiderAction {
  const { group, seconds } = moment;
  const riding = { stopped: false, press: false };
  switch (who) {
    case 'steady':
      return { ...riding, ...wheelHolder(moment, 0, 0), press: pullIsUp(group) };
    case 'surger':
      return { ...riding, ...wheelHolder(moment, SURGE_KMH, 0), press: pullIsUp(group) };
    case 'gap-opener':
      return { ...riding, ...wheelHolder(moment, 0, driftAt(seconds)), press: pullIsUp(group) };
    case 'weak':
      return {
        ...riding,
        brakes: false,
        wanted: WEAK_SHARE * group.road.plan.powerAt(moment.rider.distanceM, group.state.ledger),
      };
    case 'absent':
      return seconds >= ABSENT_FROM_SECONDS && seconds < ABSENT_TO_SECONDS
        ? { wanted: 0, brakes: false, stopped: true, press: false }
        : { ...riding, ...wheelHolder(moment, 0, 0), press: pullIsUp(group) };
    case 'climb-stop':
      return seconds >= CLIMB_STOP_FROM_SECONDS && seconds < CLIMB_STOP_TO_SECONDS
        ? { wanted: 0, brakes: false, stopped: true, press: false }
        : { ...riding, ...wheelHolder(moment, 0, 0), press: pullIsUp(group) };
    case 'crest-stop':
      return seconds >= CREST_STOP_FROM_SECONDS && seconds < CREST_STOP_TO_SECONDS
        ? { wanted: 0, brakes: false, stopped: true, press: false }
        : { ...riding, ...wheelHolder(moment, 0, 0), press: pullIsUp(group) };
    case 'never-presses':
      return { ...riding, ...wheelHolder(moment, pullIsUp(group) ? -FADE_KMH : 0, 0) };
    case 'fixed-power':
      return { ...riding, brakes: false, wanted: FIXED_WATTS };
    case 'follows-6m':
      return { ...riding, ...follower(moment, FOLLOW_NEAR_METRES), press: pullIsUp(group) };
    case 'follows-12m':
      return { ...riding, ...follower(moment, FOLLOW_FAR_METRES), press: pullIsUp(group) };
    case 'wanders-15m':
      return { ...riding, ...follower(moment, wanderAt(seconds)), press: pullIsUp(group) };
    case 'sweep-wheel-6m':
      return {
        ...riding,
        ...wheelHolder(moment, 0, SWEEP_WHEEL_NEAR_METRES - BOT_TACTIC_WHEEL_GAP_METRES),
        press: pullIsUp(group),
      };
    case 'sweep-wheel-12m':
      return {
        ...riding,
        ...wheelHolder(moment, 0, SWEEP_WHEEL_FAR_METRES - BOT_TACTIC_WHEEL_GAP_METRES),
        press: pullIsUp(group),
      };
    case 'screen':
      return screenSteerer(moment);
    case 'effort-150':
    case 'effort-180':
    case 'effort-200':
    case 'effort-250':
      return { ...riding, brakes: false, wanted: STEADY_EFFORTS[who] };
    case 'presses-holds':
      return pressesAndHolds(moment);
    case 'breaks-away':
      return seconds >= BREAK_FROM_SECONDS && seconds < BREAK_TO_SECONDS
        ? { ...riding, brakes: false, wanted: BREAK_WATTS }
        : { ...riding, ...wheelHolder(moment, 0, 0), press: pullIsUp(group) };
    case 'presses-when-told':
      return { ...riding, ...wheelHolder(moment, 0, 0), press: toldToPullOff(group) };
    case 'sits-in':
      return { ...riding, ...wheelHolder(moment, 0, 0), sitsIn: true };
    case 'brief-stop':
      return seconds >= BRIEF_STOP_FROM_SECONDS && seconds < BRIEF_STOP_TO_SECONDS
        ? { wanted: 0, brakes: false, stopped: true, press: false }
        : { ...riding, ...wheelHolder(moment, 0, 0), press: pullIsUp(group) };
    default:
      return who satisfies never;
  }
}
