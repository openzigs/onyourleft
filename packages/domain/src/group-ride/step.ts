// SPDX-License-Identifier: Apache-2.0

/**
 * **The group stepped through the one physics** — #3300, epic #3296, ADR 0101
 * D-3.2 and D-3.3.
 *
 * {@link stepGroupRide} moves a line of bots one tick on beside the rider. The
 * rotation (#3299) says who is where and the plan (#3298) says how hard the
 * front rides; this file turns both into a power for each bot and rides it
 * through the physics the rider's own ride goes through.
 *
 * ## One draft call, for every rider
 *
 * Each tick makes **one** {@link GroupPhysics.draftFactors} call, over every
 * member's odometer as the tick began, the rider's included, through
 * `spacing.ts` §`groupDraftFactors` (#3633): the draft reads the open road
 * between the wheels, and a front wheel that overlaps the wheel ahead has
 * shelter that fades with the overlap. Every bot is
 * ridden at its factor from that call, and the same factors come back in
 * {@link GroupRideTick.draft}, where the rider's own is for the caller's
 * simulation to ride them at. Odometer distances only: no lateral position
 * enters, so a member drawn to one side while it drifts back is simply
 * somewhere in the odometer order (ADR 0038 D-3.4).
 *
 * ## What each bot rides
 *
 * | Seat | Power |
 * |---|---|
 * | on the front | the plan's power at its odometer, with the ledger's correction |
 * | on the front, the rider aside after their pull and the line under the speed asked | that, or what gains {@link GROUP_REGAIN_MPS_PER_SECOND} toward the speed asked, whichever is more (#3593) |
 * | on the front, the rider aside past their grace and still ahead of the last wheel | what holds {@link GROUP_COME_PAST_SHARE} over the speed asked (#3500, #3593) |
 * | on the front, with anybody ahead of it inside the draft's reach | that, and never more than what holds the speed the rotation asks of it (it eases to nothing for that, and does not sit up) |
 * | on the front of a line that holds for the rider (#3301) | that, and never more than what holds the eased speed; over it, it sits up |
 * | the sweep (#3301) | the wheel rule on a place one place ahead of the rider, at the rider's speed |
 * | on a wheel | the wheel rule (below) on the member ahead of it in the line, **the rider's wheel where that is the rider**; more than the reach up the road of that wheel on a climb, never under what holds the drift speed of a bot aside (#4114) |
 * | aside, drifting back | what holds the speed the rotation asks of it, or that share under the front's own speed where the line is slower |
 * | aside, latching | the wheel rule on the last wheel |
 *
 * The second row is ADR 0101 D-3.5 and D-3.8 on the road: a bot that has just
 * come to the front still has the old front rider's shelter for a few
 * seconds, and a rider who goes off the front shelters it too. At the plan's
 * power in that shelter it would lift, or chase. Held to the speed it is
 * asked, it does neither. A rider beyond the reach gives no shelter, and the
 * front rides the plan's power exactly: it does not chase (#3301).
 *
 * ## The wheel rule is the lap race's, not a copy
 *
 * `lap-race/tactics.ts` §`botWheelWatts` (#2542): a feed-forward, the power
 * that holds the wheel's speed in the bot's own draft on the road under it,
 * and a damped correction toward `BOT_TACTIC_WHEEL_GAP_METRES` inside the
 * 0.3 to 1 m band, **of open road between the wheels** (#3633, `spacing.ts`
 * §`groupWheelGapM`): the odometer difference less a bike length, so the
 * line rides at its real length, a bike length and a wheel gap a rider. The
 * feed-forward carries what the wheel is putting into
 * speeding up, or giving up slowing down, as the lap race's does: over a
 * crest the wheel ahead accelerates at a steady power, and a bot that fed
 * forward its speed alone would be left. A speed the rotation asks for is
 * held by the same rule, as a wheel at that speed with the gap already right.
 *
 * ## A bot cannot brake, so it sits up
 *
 * The physics has no brake: a power is at least zero. Down a steep descent a
 * sheltered bot that coasts is faster than the front that pedals, and it
 * would roll through the wheel ahead. So where the rule asks a bot for **less
 * than zero**, it rides at zero and **gives up shelter**: its drag multiplier
 * rises from its draft factor toward 1, by the share of the open air's extra
 * drag that the missing watts are. Never above 1, and never below its factor:
 * a bot may take less shelter than the model offers and never more.
 * {@link GroupBot.dragFactor} is what it rode at. Accepted by the owner on
 * 2026-11-27 and recorded in ADR 0101's Amendments (its entry of that date,
 * on D-3.2); how it feels is for the harness (#3309) and the owner's ride.
 *
 * **Down a descent, a line that holds for the rider brakes** (#3406, D-4.4:
 * *"It does not roll on"*). Sitting up does not stop a bot that pedals
 * nothing on a descent: gravity carries it on, and a line waiting for a
 * rider who stopped just short of a crest coasted hundreds of metres down
 * the far side. So while the line holds for a rider who stopped (from the
 * window they stop in until that hold ends, `no-drop.ts` §`restarting`), a
 * bot on a descent that its rule asks for less than nothing takes what sitting up
 * cannot off its speed, as the scripted rider's brake does
 * (`@onyourleft/physics` §`group-ride-testing.ts`): the remaining watts over
 * its mass and speed, for the tick. At rest there, the brake holds it
 * against the slope: only what it pedals moves it, as on the level, so a
 * line that has stopped stands. On the level and up a climb the road and
 * the air slow a bot that pedals nothing as they slow the rider, so nothing
 * brakes there; a line that is not held never brakes, nor does one held for
 * a rider who is riding (a wait past 15 m, a soft wait, a regroup).
 *
 * **Behind the rider, a bot brakes on any road** (#4114). A bot seated
 * behind a rider who is in the line and not on its front, inside the wheel
 * gap of its wheel and not beside it,
 * that its rule asks for less than nothing takes what sitting up cannot off
 * its speed, as above, wherever the line is and whatever it holds for. Without it, a rider who braked down a descent was
 * ridden through by every bot behind them, which coasted on past them at
 * nothing: 100 m up the road of their wheel, the rider, those bots waited for
 * it on the next climb and stopped in the road. The line ahead of the rider
 * is unchanged: it never brakes for a rider who is riding.
 *
 * ## The rider is read and never written
 *
 * {@link GroupRideInput.rider} is the rider's odometer and speed, from their
 * own simulation. Nothing here returns a speed, a power or a position for the
 * rider: **the rider's physics is never tethered** (the owner's ruling 3, ADR
 * 0101 D-4.5). What comes back for them is a draft factor and a role.
 *
 * ## The physics is the caller's
 *
 * `packages/physics` depends on this package, so this file cannot import its
 * `advance` or `draft.ts`. The caller hands in a {@link GroupPhysics};
 * `@onyourleft/physics` §`groupRidePhysics` is the real one, and
 * `packages/physics/src/group-ride.test.ts` holds this file to the issue's
 * criteria on it.
 *
 * ## No-drop (#3301, ADR 0101 D-4)
 *
 * `no-drop.ts` decides, once a window, where the rider stands, which bot is
 * the sweep and whether the line holds for the rider (`waiting`,
 * `regrouping`) and at what speed, with no lower limit. This file rides it:
 * the held line's speed is what the rotation is told the group rides, so
 * {@link GroupRideTick.groupSpeedMps} is the group's speed now; the sweep
 * rides to a place just ahead of the rider; and the rider's role carries
 * their standing. A held line loses speed by pedalling nothing and sitting
 * up, as any bot does, and down a descent by braking too (above).
 *
 * After a real loss of the wheel the line rides **a share of the plan's
 * speed** (`no-drop.ts` §5, #3593): a cruise share on level road, cut in
 * steps, and a climbing share read from the rider's own speed on a climb. It
 * rides that as a held line rides its eased speed.
 *
 * **The speed asked changes smoothly** (#3593). Three things move it, and
 * each has its bound:
 *
 * - *The road.* The plan's speed is carried into a slower stretch as a rider
 *   at the plan's power carries it ({@link GroupRideState.planSpeedMps}): at
 *   the foot of a climb the line loses its speed to the hill, and is not
 *   asked the climb's speed at once.
 * - *The rider.* The share of that speed no-drop asks moves by
 *   {@link GROUP_EASE_DOWN_PER_SECOND} and {@link GROUP_EASE_UP_PER_SECOND}
 *   at most ({@link GroupRideState.easeShare}). The two falls do not add
 *   outside a hold: the greater of them is the fall.
 * - *A start.* A line setting off, from the ride's start or from a stop,
 *   falls by {@link GROUP_SET_OFF_MPS_PER_SECOND} at most toward what keeps
 *   it on the rider.
 *
 * Three steps are left, each a rider's own doing or a climb's: a rider who
 * has **stopped** has the line at their speed at once; the tick the hold a
 * stop began **ends**, the line is asked its pace again; and a line
 * **regrouping** over a crest stops pedalling at once (#3421). The plan's
 * speed also **rises** at once, over a crest and for a line setting off as
 * the rider comes up to its wheel: a front under the speed asked rides the
 * plan's power, gains no faster than that gives it, and nothing sits up.
 *
 * **The ledger while the line is eased** (`plan.ts` rule 6, #3593). Time the
 * line waits or regroups for a rider who is riding **is booked**: the group
 * is late by it, and makes it up on level road while the rider is on a wheel
 * at the plan's pace ({@link GroupRideState.makeUpShare}). What is not
 * booked is the rider's own: a tick with the rider stopped or setting off,
 * a tick at a cut pace, a rider's own pull under the plan's speed, and the
 * ticks after any of them until the front is back at
 * {@link GROUP_LEDGER_RESUME_SHARE} of the plan's speed. The road the front
 * covers in an unbooked tick is booked at the plan's own time for it, so a
 * group that crawled forward is not taken to be early.
 *
 * {@link GroupRoad.noDrop} `false` leaves the rule out: the line never holds,
 * nobody sweeps and every tick is booked, as before #3301.
 *
 * ## A drop ride (#3420)
 *
 * {@link GroupRoad.kind} `drop`: the line rides as with the rule left out,
 * holding its plan and booking every tick, so the group makes its stated
 * average. **But it leaves with the rider** (#3593, the owner's decision of
 * 2026-12-01): from the ride's start it sets off as a no-drop line does,
 * and that set-off is not booked. And `no-drop.ts` still measures where the rider stands, with its
 * one warning and the `dropped` standing (its §6). A dropped rider is out of
 * the order, so no bot rides on their wheel, and their role is `dropped`.
 * {@link GroupRideTick.warningEndsAtMs} is the warning's countdown, for the
 * cue selector and the HUD.
 *
 * ## A soft drop (#3421)
 *
 * {@link GroupRoad.kind} `soft-drop`: the drop rules for the windows the
 * front is on a climb, from its start to its crest (`lineClimbAheadM` is 0),
 * and the no-drop rules for every other, so on the flat it is a no-drop ride
 * tick for tick. Its ticks are booked as a no-drop ride's.
 *
 * A climb's crest is where the pacer's terrain reads `over-the-top`. An
 * easing inside a climb, where the road levels for a stretch and climbs
 * again, reads `before-climb`, and `lineClimbAheadM` is not 0 there; so a
 * rider already warned or dropped on the climb **keeps the drop rules through
 * it** to the crest, if the window before rode them: the road before the next
 * climb reads the same, and a wait for a rider dropped on an earlier climb goes
 * on over it. Without that the no-drop rules took the easing: the line
 * stopped and waited for the dropped rider half way up, and the gap closed
 * while they were still dropped (the tablet, combo-1128c; the harness's
 * `soft-drop.climb.test.ts`).
 *
 * ## Room-portable, seeded, and nothing reaches a trainer
 *
 * Only `+ − × ÷`, comparisons, `Math.min` and `Math.max` (ADR 0067 D-5.2); no
 * clock and no random draw: the only draws are the rotation's, from the
 * line's seed. `step.test.ts` scans this file. Every number that comes out is
 * a bot's or a fact for the screen: none is a target for a trainer.
 */

import {
  BOT_TACTIC_WHEEL_FLOOR_WATTS,
  BOT_TACTIC_WHEEL_GAP_METRES,
  botWheelWatts,
} from '../lap-race/tactics';
import { fullBotEnergy, spendableWatts, stepWbal, type BotEnergy } from '../lap-race/wbal';
import { gradeAt, type RouteProfile } from '../route/profile';
import { pacerTerrainAt } from '../pacer/terrain-rule';
import { lineClimbAheadM } from './climb-ahead';
import { GROUP_RIDE_DEFAULT_KIND, type GroupRideKind } from './drop';
import { GroupRideError } from './errors';
import {
  noDropRole,
  NO_DROP_REACH_METRES,
  NO_DROP_SWEEP_TOW_SHARE,
  startNoDrop,
  stepNoDrop,
  type NoDropState,
} from './no-drop';
import { stepGroupLedger, GROUP_LEDGER_START, type GroupLedger, type GroupPlan } from './plan';
import {
  ROTATION_CATCH_UP_SHARE,
  latchWheelOf,
  ROTATION_EASE_SHARE,
  ROTATION_SURGE_JUMP_SHARE,
  riderComePastFromMs,
  riderLifting,
  riderSurging,
  startRotation,
  stepRotation,
  type LineMember,
  type MemberView,
  type RotationState,
  type RotationStep,
  type RotationView,
} from './rotation';
import { GROUP_LINE_SPACING_METRES, groupDraftFactors, groupWheelGapM } from './spacing';

/**
 * After the line has been eased for the rider, its ticks are booked as riding
 * again once the front is back at this share of the plan's speed: **98 %**.
 */
export const GROUP_LEDGER_RESUME_SHARE = 0.98;

/**
 * The most the speed asked of the line falls in a second, as a share of the
 * plan's speed: **3 %**, about 0.6 mph a second at 20 mph, a soft-pedal
 * (#3593, the owner's ruling of 2026-12-01: *no drop from 20 to 12 mph within
 * seconds*). Not for a rider who has stopped, whose line stops with them, nor
 * for a line regrouping over a crest, which stops pedalling at once (#3421).
 */
export const GROUP_EASE_DOWN_PER_SECOND = 0.03;

/** The most it rises in a second, as a share of the plan's speed: **2 %** (#3593). */
export const GROUP_EASE_UP_PER_SECOND = 0.02;

/**
 * The least the plan's speed, as the line is asked it, falls toward the
 * plan's steady speed for the road under the front, as a share of that speed
 * a second: **1 %** (#3593, the owner's decision of 2026-12-01 on the sample
 * rides). See {@link GroupRideState.planSpeedMps}: the speed is carried into
 * a slower stretch of road as a rider at the plan's power carries it, and
 * this is the least it falls, so it is the plan's steady speed again within
 * seconds of the road levelling and not only ever nearer to it.
 */
export const GROUP_PLAN_CARRY_LEAST_PER_SECOND = 0.01;

/**
 * The most the speed asked of a line setting off falls in a second, m/s:
 * **2.5**, about 5.6 mph a second (#3593). A set-off asks the line what
 * keeps it on the rider (`no-drop.ts` §`setOffSinceMs`), which moves with
 * their gap window by window, down to their own speed; bounded so, the line
 * eases to a rider who comes off the wheel and does not sit up at once.
 * *The maintainer's choice*: a rider's own standing start is about 2 m/s a
 * second, and a slower ease left the line ahead of a rider still building.
 */
export const GROUP_SET_OFF_MPS_PER_SECOND = 2.5;

/**
 * The most a front under the speed asked gains a second to get back to it
 * while the rider is aside after their pull, m/s: **0.08**, 1.8 mph in 10 s, under
 * the owner's bound for a swing on level road (#3593). Where the plan's own
 * power gains more, that is what it rides, as it always has.
 */
export const GROUP_REGAIN_MPS_PER_SECOND = 0.08;

/**
 * The least a bot seated more than the reach up the road of its wheel rolls
 * at off a climb, m/s: **1**, about walking pace, and never more than its
 * wheel is riding (#4114, #4116). Sitting up there by the wheel rule alone,
 * it was asked for nothing behind a crawling wheel, and rolling resistance
 * stood it in the road until the wheel came: behind a rider crawling up a 6 %
 * climb at 1.5 m/s, a bot 300 m up the road past the crest stood for minutes
 * (`step.test.ts`, past the crest). Well under the speed a bot aside drifts
 * back at, so the line still closes on it at nearly its own speed: held at
 * the drift speed, the line closed at only the ease share of it, and the
 * sweep-wheel riders finished 700 m behind a bot that had rolled up the road
 * down a descent. No faster than its wheel, so it never rolls away from a
 * wheel that crawls or stands: held at 2 m/s whatever its wheel rode, the
 * 12 m sweep-wheel rider finished 679 m behind one on the rolling course.
 * *The maintainer's choice.*
 */
export const GROUP_LEAST_ROLLING_MPS = 1;

/**
 * How far over the speed asked a front rides to come past the rider who has
 * pulled off and not eased (#3500): **2 %** (#3593, the owner's decision of
 * 2026-12-01 on the sample rides). It was the rotation's catch-up share,
 * 12 %, of which a bot on the front reached 5 % within four seconds:
 * 23.8 mph against 22.6 asked after each of a 200 W rider's pulls, for 7 to
 * 10 s, over the target and the 5.5 % the make-up may lift a late line by.
 * A rider it does not pass at this, one who holds the line's speed aside in
 * its shelter, is not chased: the rotation seats them
 * (`rotation.ts` §`ROTATION_RIDER_UNPASSED_MS`).
 */
export const GROUP_COME_PAST_SHARE = 0.02;

/**
 * How long the rider must be on a wheel at the plan's pace for the make-up
 * (`plan.ts` rule 6) to be whole, seconds: **20**. It comes on in proportion,
 * so a line that has just had the rider back does not ride away from them.
 */
export const GROUP_MAKEUP_ON_SECONDS = 20;

/** How long it takes to go once they are not, seconds: **5**. */
export const GROUP_MAKEUP_OFF_SECONDS = 5;

/**
 * The physics a group's bots ride through, handed in by the caller (see the
 * file comment). Every bot rides at the plan's fixed mass.
 */
export interface GroupPhysics {
  /** Each rider's draft multiplier from every rider's odometer, in the order given: `draft.ts` §`fieldDraftFactors`. */
  draftFactors(distancesMetres: readonly number[]): readonly number[];
  /** What every bot weighs with its bicycle, kilograms. */
  readonly massKilograms: number;
  /** The power, watts, that holds `speedMps` on `gradePercent` at `dragFactor`. Signed. */
  holdWatts(speedMps: number, gradePercent: number, dragFactor: number): number;
  /** A bot `seconds` on from `from`, at `powerWatts` on `gradePercent` and `dragFactor`: the one tick. */
  advance(
    from: MemberView,
    powerWatts: number,
    gradePercent: number,
    seconds: number,
    dragFactor: number,
  ): MemberView;
}

/** The road a group rides and how: fixed for the ride, and not part of its state. */
export interface GroupRoad {
  readonly course: RouteProfile;
  /** The plan solved for this course (#3298). */
  readonly plan: GroupPlan;
  readonly physics: GroupPhysics;
  /** Whether the no-drop rule (#3301) is on; on unless `false`. */
  readonly noDrop?: boolean;
  /** The kind of ride (#3420, `drop.ts`); absent, `no-drop`. A `drop` ride holds its plan. */
  readonly kind?: GroupRideKind;
}

/** A group at its start. */
export interface GroupRideSetup {
  /** The members, front first, the rider among them. */
  readonly line: readonly LineMember[];
  /** The line's seed (#3299). */
  readonly seed: number;
  /** The ride time it starts at, ms. */
  readonly atMs: number;
  /** Where the rider is and how fast: the bots form up around them, at their speed. */
  readonly rider: MemberView;
  /** The rider's pull's target, ms (#3425): `RotationSetup.riderPullMs`. Absent, the rotation's own. */
  readonly riderPullMs?: number;
}

/** One bot of the group, between ticks. */
export interface GroupBot {
  /** Odometer, metres. */
  readonly distanceM: number;
  /** Speed, m/s. */
  readonly speedMps: number;
  /** What it rode on the last tick, watts. `null` before the first. */
  readonly powerWatts: number | null;
  /** The drag multiplier it rode at on the last tick: its draft factor, or more where it sat up. 1 before the first. */
  readonly dragFactor: number;
  /** Its W′ balance (`lap-race/wbal.ts`). */
  readonly energy: BotEnergy;
}

/** A group's whole state between ticks: plain data. */
export interface GroupRideState {
  /** Ride time, ms. */
  readonly atMs: number;
  readonly rotation: RotationState;
  readonly ledger: GroupLedger;
  /** The no-drop rule's state (#3301). */
  readonly noDrop: NoDropState;
  /**
   * Where the front was as the last tick began, metres, if that tick was not
   * booked as riding (the line eased for the rider, or getting back up to
   * speed): the road covered since is booked at the plan's time. `null`
   * after a tick that was ridden.
   */
  readonly heldFromM: number | null;
  /**
   * Whether the last tick rode the drop rules (a drop ride, or a soft drop on
   * a climb), so a soft drop's easing inside a climb is told from the road
   * before the next one (#3421).
   */
  readonly onDropRules: boolean;
  /** Every bot, by id. Never the rider. */
  readonly bots: Readonly<Record<string, GroupBot>>;
  /**
   * The rider's speed as the last tick began and how long that tick was, so
   * the bot on their wheel reads whether they are speeding up or slowing.
   * `null` before the first tick. Read from the rider, never written to them.
   */
  readonly riderWas: { readonly speedMps: number; readonly elapsedSeconds: number } | null;
  /**
   * The plan's speed as the line is asked it, m/s; `null` before the first
   * tick (#3593). The plan's own speed is a steady speed for each stretch of
   * road, so it steps where the grade does: 26.8 to 18.2 mph at the foot of a
   * climb after a descent, and a line held to that sat up and braked while a
   * steady rider rolled past it. A bunch carries its speed into a climb and
   * loses it to the hill. So this is the speed of a rider in the wind at the
   * plan's power on the road under the front, who was at this speed a tick
   * ago: it falls as fast as the hill takes it and no faster, and by
   * {@link GROUP_PLAN_CARRY_LEAST_PER_SECOND} at least, until it is the
   * plan's steady speed. Only a fall is carried. Where the plan's speed
   * rises, over a crest, it is asked at once as it always was: a front that
   * is under the speed asked rides the plan's power and gains speed as fast
   * as that power gives it, so nothing sits up, and a rise held back had the
   * line slower off a crest than the rider on its wheel.
   */
  readonly planSpeedMps: number | null;
  /**
   * The speed asked of the line as a share of {@link planSpeedMps}, at most 1
   * (#3593): moved toward what no-drop asks by no more than
   * {@link GROUP_EASE_DOWN_PER_SECOND} and {@link GROUP_EASE_UP_PER_SECOND},
   * or down by {@link GROUP_SET_OFF_MPS_PER_SECOND} for a line setting off.
   */
  readonly easeShare: number;
  /**
   * How much of the make-up the front rides, 0 to 1 (#3593, `plan.ts` rule
   * 6): on over {@link GROUP_MAKEUP_ON_SECONDS} while the rider is on a wheel
   * at the plan's pace, off over {@link GROUP_MAKEUP_OFF_SECONDS} otherwise.
   */
  readonly makeUpShare: number;
}

/** What one tick reads besides the state. */
export interface GroupRideInput {
  /** How much ride time the tick covers, seconds: above zero. */
  readonly elapsedSeconds: number;
  /** The rider's odometer and speed as the tick begins. Read, never written. */
  readonly rider: MemberView;
  /** Whether the rider pressed pull off since the last tick. */
  readonly riderSignal?: boolean;
  /**
   * The rider's power now, watts, or `null` with no live reading (#3498, the
   * owner's ruling of 2026-11-30): the rotation reads it to tell a surge, a
   * jump over the rider's own recent average, from a steady effort over the
   * group's speed. Absent or `null`, the surge is read on speed alone.
   */
  readonly riderPowerWatts?: number | null;
  /** Whether the rider has chosen to sit in. */
  readonly riderSittingIn?: boolean;
  /**
   * The length the rider has chosen for their pull now, ms (#3631,
   * `rotation.ts` §`RotationView.riderPullMs`): for their pull running and
   * every one after. Absent, the length the line has.
   */
  readonly riderPullMs?: number;
  /**
   * The caller's word that the rider has stopped: the group waits (#3301,
   * ADR 0101 D-4.4 and D-6.11). The game says it while the rider's power
   * reading is not live, and for nothing else; absent, riding. A rider who
   * stops pedalling with a live reading is not this: the line waits for them
   * by their gap, as for any rider. **Not a paused ride** (#3621,
   * the owner's ruling of 2026-12-01): a ride that is paused is not stepped
   * at all, so the whole group stands still and nothing is owed for the
   * time (`apps/web` §`ride-group.ts`, `GroupRideSessionStep.paused`).
   */
  readonly riderStopped?: boolean;
  /** The tightest bend radius on the road just ahead of the front, metres; absent or `null`, straight. */
  readonly bendRadiusM?: number | null;
}

/** One tick's answer. */
export interface GroupRideTick {
  readonly state: GroupRideState;
  /**
   * The rotation's answer for the tick: roles, the speeds asked of the bots,
   * and facts for the cues. The rider's role carries their standing (#3301):
   * `gapped`, `off-the-back` or `off-the-front` where they are off the line.
   */
  readonly rotation: RotationStep;
  /**
   * What the rotation read for the tick: the line as the tick began, at the
   * group's speed now. With {@link rotation} it is what the cue selector
   * (`cues.ts` §`stepCues`) reads, so the cues are chosen on the view the
   * roles were (#3305).
   */
  readonly line: RotationView;
  /**
   * Every member's draft multiplier this tick, by id, **the rider's
   * included**: the one call the bots were ridden at.
   */
  readonly draft: Readonly<Record<string, number>>;
  /**
   * The group's speed now, m/s: what the plan asks of the line on the road
   * under the front, carried over a change of grade
   * ({@link GroupRideState.planSpeedMps}), or less where the line holds for
   * the rider (#3301).
   */
  readonly groupSpeedMps: number;
  /**
   * When a drop ride's warning ends, ms of ride time, while the rider is
   * beyond the reach and not yet dropped (#3420); `null` otherwise.
   */
  readonly warningEndsAtMs: number | null;
}

/** The rider's id in `line`, refused unless there is exactly one. */
function riderIdOf(line: readonly LineMember[]): string {
  const riders = line.filter((member) => member.kind === 'rider');
  if (riders.length !== 1) {
    throw new GroupRideError('line-invalid', 'a group ride needs exactly one rider in its line');
  }
  return (riders[0] as LineMember).id;
}

/**
 * The plan's speed as the line is asked it this tick
 * ({@link GroupRideState.planSpeedMps}). Where the plan's steady speed for
 * the road under the front is under the speed `was`, the speed, a tick on,
 * of a rider in the wind at the plan's power there who was at `was`: falling
 * by {@link GROUP_PLAN_CARRY_LEAST_PER_SECOND} at least and never under the
 * steady speed. The plan's power is its own for that road, with no
 * correction from the ledger: what the steady speed is the speed of. Where
 * the steady speed is the higher, it is the answer at once.
 */
function carriedPlanSpeed(
  was: number | null,
  frontM: number,
  elapsed: number,
  road: GroupRoad,
): number {
  const { course, plan, physics } = road;
  const steady: number = plan.speedNowAt(frontM);
  if (was === null || !(steady > 0) || was <= steady) return steady;
  const power: number = plan.powerAt(frontM, { ridingSeconds: plan.plannedSecondsAt(frontM) });
  const grade: number = gradeAt(course, Math.max(0, frontM));
  const gained =
    ((power - physics.holdWatts(was, grade, 1)) / (physics.massKilograms * was)) * elapsed;
  const least = GROUP_PLAN_CARRY_LEAST_PER_SECOND * steady * elapsed;
  return Math.max(steady, was + Math.min(gained, -least));
}

/**
 * The group at its start: the line `forming`, each bot on its seat
 * {@link GROUP_LINE_SPACING_METRES} from the next with the rider's seat at
 * the rider (#3633: a bike length and a wheel gap), every bot at the rider's
 * speed and with a full reserve.
 *
 * @throws {GroupRideError} `line-invalid` for a line without exactly one
 *   rider, and as `startRotation`.
 */
export function startGroupRide(setup: GroupRideSetup): GroupRideState {
  const rotation = startRotation({
    line: setup.line,
    seed: setup.seed,
    atMs: setup.atMs,
    ...(setup.riderPullMs === undefined ? {} : { riderPullMs: setup.riderPullMs }),
  });
  const riderId = riderIdOf(setup.line);
  const riderSeat = setup.line.findIndex((member) => member.id === riderId);
  const bots: Record<string, GroupBot> = {};
  setup.line.forEach((member, seat) => {
    if (member.kind !== 'bot') return;
    bots[member.id] = {
      distanceM: setup.rider.distanceM + (riderSeat - seat) * GROUP_LINE_SPACING_METRES,
      speedMps: setup.rider.speedMps,
      powerWatts: null,
      dragFactor: 1,
      energy: fullBotEnergy(member.capacity),
    };
  });
  return {
    atMs: setup.atMs,
    rotation,
    ledger: GROUP_LEDGER_START,
    // A ride begins as a stop ends: the line sets off with the rider (#3593).
    noDrop: startNoDrop(setup.atMs, true),
    heldFromM: null,
    onDropRules: false,
    bots,
    riderWas: null,
    planSpeedMps: null,
    easeShare: 1,
    makeUpShare: 0,
  };
}

/**
 * The front of the line's odometer, metres, with the rider at `rider`: what
 * the ledger is read at (a bot's, or the rider's own while they are on the front).
 */
export function groupFrontOdometer(state: GroupRideState, rider: MemberView): number {
  const front = state.rotation.order[0];
  const bot = front === undefined ? undefined : state.bots[front];
  return bot === undefined ? rider.distanceM : bot.distanceM;
}

/** The ledger as it stood at a press that changed the target (#3424). */
export interface GroupRetargetPoint {
  /** The front's odometer at the press, metres ({@link groupFrontOdometer}). */
  readonly frontM: number;
  /** The ledger's riding seconds at the press. */
  readonly ridingSeconds: number;
}

/**
 * The group on `plan`, a new target's, from a press made at `pressed`
 * (#3424, ADR 0101's amendment of 2026-12-09): **the ledger restarts at the
 * press**, on time at the front's odometer there on the new plan, and keeps
 * the riding booked since (the plan may be taken some ticks after the press,
 * once it is solved). So what the group was late or early before the press is
 * not chased after it, and the new number is the average from the press on.
 * Nothing else of the state changes: the speed asked is carried into the new
 * plan's as it is into a change of grade.
 */
export function retargetGroupRide(
  state: GroupRideState,
  plan: GroupPlan,
  pressed: GroupRetargetPoint,
): GroupRideState {
  const since = Math.max(0, state.ledger.ridingSeconds - pressed.ridingSeconds);
  return {
    ...state,
    ledger: { ridingSeconds: plan.plannedSecondsAt(pressed.frontM) + since },
  };
}

/**
 * The group one tick on. See the file comment for what each bot rides.
 *
 * @throws {GroupRideError} `view-out-of-range` for a tick that does not cover
 *   a finite time above zero, for a course whose spacing is not a finite
 *   number of metres, one metre or more (`lineClimbAheadM`), and as `stepRotation`
 *   for a rider who is not somewhere finite.
 */
export function stepGroupRide(
  state: GroupRideState,
  input: GroupRideInput,
  road: GroupRoad,
): GroupRideTick {
  const elapsed = input.elapsedSeconds;
  if (!Number.isFinite(elapsed) || !(elapsed > 0)) {
    throw new GroupRideError(
      'view-out-of-range',
      'a group ride tick must cover a finite number of seconds above zero',
    );
  }
  const { course, plan, physics } = road;
  const line = state.rotation.line;
  const riderId = riderIdOf(line);
  const members: Record<string, MemberView> = { [riderId]: input.rider };
  const energy: Record<string, BotEnergy> = {};
  for (const [id, bot] of Object.entries(state.bots)) {
    members[id] = { distanceM: bot.distanceM, speedMps: bot.speedMps };
    energy[id] = bot.energy;
  }
  const at = (id: string): MemberView => members[id] as MemberView;

  // The rotation decides on the line as the tick began. A rider who is not on
  // the route yet is still on a line: the road is read where the route starts.
  const frontM = at(state.rotation.order[0] as string).distanceM;
  const planSpeedMps = carriedPlanSpeed(state.planSpeedMps, frontM, elapsed, road);

  // No-drop decides first, on the same windows: the rider's seat, the sweep,
  // and whether the line holds for the rider and how fast. On a drop ride it
  // decides the rider's standing only: the warning, and dropped (#3420).
  const kind = road.kind ?? GROUP_RIDE_DEFAULT_KIND;
  // A soft drop rides the drop rules from a climb's start to its crest (#3421).
  const climbAheadM = lineClimbAheadM(course, frontM);
  // A rider warned or dropped on it keeps them through an easing to its crest,
  // but only while the last window rode them: a wait or regroup for a rider
  // dropped on an earlier climb runs on over the road before the next one.
  const droppedOnTheClimb =
    state.onDropRules &&
    (state.noDrop.standing === 'dropped' || state.noDrop.warningEndsAtMs !== null) &&
    pacerTerrainAt(course, frontM) === 'before-climb';
  const drop =
    kind === 'drop' || (kind === 'soft-drop' && (climbAheadM === 0 || droppedOnTheClimb));
  const rules = road.noDrop !== false && kind !== 'drop';
  let noDrop = state.noDrop;
  let lineBefore = state.rotation;
  const riderWatts = input.riderPowerWatts ?? null;
  if (road.noDrop !== false) {
    const decided = stepNoDrop(state.noDrop, {
      atMs: state.atMs,
      rotation: state.rotation,
      members,
      groupSpeedMps: planSpeedMps,
      // A rider who is nowhere finite is the rule's to refuse, as `view-out-of-range`.
      riderPlanSpeedMps: Number.isFinite(input.rider.distanceM)
        ? plan.speedNowAt(input.rider.distanceM)
        : planSpeedMps,
      course,
      riderStopped: input.riderStopped ?? false,
      // A break is read from the rider's power where there is a reading
      // (`no-drop.ts` §1, #3593): a jump over their own recent average, as
      // the rotation reads a surge, or a power that far over what the plan
      // has the front ride on this road, which a rider who set off at it
      // never jumps to.
      riderLifting:
        riderLifting(state.rotation, riderWatts) ||
        (riderWatts !== null &&
          riderWatts >=
            (plan.powerAt(frontM, { ridingSeconds: plan.plannedSecondsAt(frontM) }) as number) *
              (1 + ROTATION_SURGE_JUMP_SHARE)),
      riderPowerRead: riderWatts !== null,
      ...(drop ? { drop } : {}),
    });
    noDrop = decided.state;
    lineBefore = decided.rotation;
  }
  // Eased: held for the rider, or paced to them (#3301). The share of the
  // plan's speed asked moves slowly toward no-drop's (#3593), so a hold that
  // begins or ends is never a step in the line's speed. A rider who has
  // stopped has the line at their speed at once: a stop is not a swing.
  const wantedShare =
    noDrop.easedSpeedMps === null || !(planSpeedMps > 0)
      ? 1
      : Math.min(1, noDrop.easedSpeedMps / planSpeedMps);
  const stopped = input.riderStopped ?? false;
  // Not booked as riding (below): stopped, or setting off from a stop in the
  // hold it began, or from the ride's start (`no-drop.ts` §`setOffSinceMs`).
  const stopping = stopped || noDrop.restarting || noDrop.setOffSinceMs !== null;
  // And a line that held for a rider who stopped sets off with them as it
  // stopped with them: the tick that hold ends, it is asked its pace again.
  const setsOff = state.noDrop.restarting && noDrop.hold === null;
  // Nor does the rise bind while the line holds for a rider behind it, a soft
  // wait apart: there it is asked the rider's own speed less their gap, which
  // moves no faster than the rider does, and a line that could not get going
  // again was ridden through by the rider it had waited for.
  const comingBack = noDrop.hold !== null && !noDrop.softWait;
  // Setting off, it is asked what keeps it on the rider, window by window,
  // and falls toward that by the set-off's own limit: a rider who moves about
  // a few metres off the wheel does not have the line sit up and come back.
  // The limit is measured from the speed the line's front is riding where
  // the line is asked more than that: a line still building is asked its
  // whole pace, far over what it rides, and an ease counted down from there
  // would not reach it before the rider was gone. A rise is asked at once.
  // A front under the speed asked rides the plan's power and gains no faster
  // than that gives it; and the rotation reads the speed asked once a window,
  // so a rise let in a little a tick reached the bots a window late, and the
  // rider rode through a line that was slow to come up to them.
  const lineMps = at(state.rotation.order[0] as string).speedMps;
  const askedWasMps = state.easeShare * planSpeedMps;
  const wantedMps = wantedShare * planSpeedMps;
  const setOffMps =
    wantedMps < askedWasMps
      ? Math.max(wantedMps, Math.min(askedWasMps, lineMps) - GROUP_SET_OFF_MPS_PER_SECOND * elapsed)
      : wantedMps;
  // Nor does the fall bind over a crest: a regrouping line stops pedalling
  // at once, as it always has (#3421). Before #3406 it could not brake, and
  // every second it pedalled on down the descent is road the rider makes up.
  // And the two falls do not add. At the foot of a climb the plan's speed is
  // falling as the hill takes it, and a share cut for the rider on an earlier
  // climb comes in on the same road: the speed asked falls by the greater of
  // the two in a tick, the hill's or the ease's, and never by their sum, which
  // sat the line up at the foot of every climb after the first.
  const planFellMps = state.planSpeedMps === null ? 0 : state.planSpeedMps - planSpeedMps;
  const easedShare = Math.max(wantedShare, state.easeShare - GROUP_EASE_DOWN_PER_SECOND * elapsed);
  const leastMps =
    (state.planSpeedMps ?? planSpeedMps) * state.easeShare -
    Math.max(planFellMps, GROUP_EASE_DOWN_PER_SECOND * planSpeedMps * elapsed);
  const easeShare =
    stopped || setsOff || noDrop.hold === 'regrouping'
      ? wantedShare
      : stopping && planSpeedMps > 0
        ? Math.min(1, setOffMps / planSpeedMps)
        : wantedShare < state.easeShare
          ? noDrop.hold === null && planFellMps > 0 && planSpeedMps > 0
            ? Math.min(state.easeShare, Math.max(easedShare, leastMps / planSpeedMps))
            : easedShare
          : comingBack
            ? wantedShare
            : Math.min(wantedShare, state.easeShare + GROUP_EASE_UP_PER_SECOND * elapsed);
  const easing = easeShare < 1;
  const groupSpeedMps = easing ? planSpeedMps * easeShare : planSpeedMps;
  // Held for a rider who stopped, until that hold ends: its bots may brake
  // (#3406). Not in a hold for a rider who is riding: since #3593 the line
  // waits past 15 m and eases inside it for riders who follow it, and a line
  // that braked for them down every descent fell far under the plan.
  const holding = noDrop.hold !== null && (stopped || noDrop.restarting);

  // The road a held line covered in the last tick, at the plan's own time for it.
  const ledger =
    state.heldFromM === null
      ? state.ledger
      : stepGroupLedger(
          state.ledger,
          Math.max(0, plan.plannedSecondsAt(frontM) - plan.plannedSecondsAt(state.heldFromM)),
          false,
        );

  // What the ledger is not told (`plan.ts` rule 6, #3593). A stop is not
  // chased: a tick with the rider stopped, or setting off from a stop in the
  // hold it began, is not booked as riding, and nor is one after it until the
  // front is back at the plan's speed. Nor is a pace cut for the rider: that
  // is their ride. A rider on the front who is under the group's speed is
  // riding their own pull: that is theirs too. Every other eased tick, a wait
  // or a regroup for a rider who is riding, is riding time, so the group is
  // late by it and makes it up on level road.
  const frontId = state.rotation.order[0] as string;
  const underSpeed = at(frontId).speedMps < GROUP_LEDGER_RESUME_SHARE * planSpeedMps;
  const paced = noDrop.hold === null && noDrop.easedSpeedMps !== null;
  // A drop ride books every tick but its set-off from the ride's start: the
  // line leaves with the rider (the owner's decision of 2026-12-01), and its
  // stated average is over the road from there.
  const unbooked = rules
    ? stopping || paced || (underSpeed && (state.heldFromM !== null || frontId === riderId))
    : road.noDrop !== false && noDrop.setOffSinceMs !== null;
  // The make-up, only while the rider is on a wheel at the plan's pace: in a
  // seat behind one, no hold, no cut share, and not while the line is still
  // coming back up to its pace. It comes on slowly and goes quickly.
  const onAWheel =
    rules &&
    !drop &&
    noDrop.hold === null &&
    noDrop.standing === 'with' &&
    noDrop.easedSpeedMps === null &&
    (noDrop.paceShare ?? 1) >= 1 &&
    !easing &&
    lineBefore.order.indexOf(riderId) > 0;
  const makeUpShare = onAWheel
    ? Math.min(1, state.makeUpShare + elapsed / GROUP_MAKEUP_ON_SECONDS)
    : Math.max(0, state.makeUpShare - elapsed / GROUP_MAKEUP_OFF_SECONDS);

  const view: RotationView = {
    atMs: state.atMs,
    groupSpeedMps,
    members,
    energy,
    climbAheadM,
    bendRadiusM: input.bendRadiusM ?? null,
    riderSignal: input.riderSignal ?? false,
    riderPowerWatts: input.riderPowerWatts ?? null,
    riderSittingIn: input.riderSittingIn ?? false,
    // #3631: the pull length the rider has chosen, where the ride hands one.
    ...(input.riderPullMs === undefined ? {} : { riderPullMs: input.riderPullMs }),
  };
  const decision = stepRotation(lineBefore, view);
  // A dropped rider is out of the order, so the rotation gives them no role.
  const riderRole = decision.roles[riderId];
  const standingRole = noDropRole(noDrop.standing, riderRole);
  const rotation: RotationStep =
    standingRole === riderRole
      ? decision
      : { ...decision, roles: { ...decision.roles, [riderId]: standingRole } };

  // One draft call for the whole line, the rider included, on the open road
  // between the wheels (#3633, `spacing.ts`).
  const ids = line.map((member) => member.id);
  const asideId = rotation.state.aside;
  const factors = groupDraftFactors(
    (distances) => physics.draftFactors(distances),
    ids.map((id) => at(id).distanceM),
    asideId === null ? null : ids.indexOf(asideId),
  );
  const draft: Record<string, number> = {};
  ids.forEach((id, index) => {
    draft[id] = factors[index] as number;
  });

  /**
   * What the member `id` is putting into speeding up, watts at a bot's mass,
   * or below zero what it gives up slowing down. A bot's is its power less
   * what its speed costs it on its own road at the drag it rode
   * (`@onyourleft/physics` §`readWheel`, #2542). The rider's is read off
   * their speed alone, the change over the last tick at a bot's mass: their
   * power is not an input here, and a rider with no power reading is still a
   * wheel. 0 before the first tick.
   */
  const surplusOf = (id: string): number => {
    const wheel = at(id);
    if (id === riderId) {
      const was = state.riderWas;
      if (was === null) return 0;
      const gained = (wheel.speedMps - was.speedMps) / was.elapsedSeconds;
      return physics.massKilograms * gained * wheel.speedMps;
    }
    const bot = state.bots[id] as GroupBot;
    if (bot.powerWatts === null) return 0;
    const road: number = gradeAt(course, wheel.distanceM);
    return bot.powerWatts - physics.holdWatts(wheel.speedMps, road, bot.dragFactor);
  };

  const { order } = rotation.state;
  const riderSeat = order.indexOf(riderId);
  const bots: Record<string, GroupBot> = {};
  for (const member of line) {
    if (member.kind !== 'bot') continue;
    const id = member.id;
    const own = at(id);
    const k = draft[id] as number;
    const grade: number = gradeAt(course, own.distanceM);
    const cpWatts = member.capacity.cpWatts;
    /** What holds `speedMps`: the wheel rule on a wheel at that speed, the gap already right. */
    const held = (speedMps: number): number =>
      botWheelWatts({
        gapMetres: BOT_TACTIC_WHEEL_GAP_METRES,
        closingMetresPerSecond: own.speedMps - speedMps,
        holdWatts: physics.holdWatts(speedMps, grade, k),
        cpWatts,
      });
    /** The wheel rule on `wheelId`. */
    const onWheel = (wheelId: string): number => {
      const wheel = at(wheelId);
      return botWheelWatts({
        gapMetres: groupWheelGapM(wheel.distanceM, own.distanceM),
        closingMetresPerSecond: own.speedMps - wheel.speedMps,
        holdWatts: physics.holdWatts(wheel.speedMps, grade, k) + surplusOf(wheelId),
        cpWatts,
      });
    };
    const seat = order.indexOf(id);
    const asked = rotation.demands[id] as number;
    let wanted: number;
    if (id === noDrop.sweep) {
      const rider = at(riderId);
      // #3498, the owner's ruling of 2026-11-30: a rider on the sweep's
      // wheel is towed back up to the line (`no-drop.ts` §2 decides when),
      // {@link NO_DROP_SWEEP_TOW_SHARE} over their speed and never past the
      // wheel of the bot ahead of it. Holding each other's speed, the two went
      // down together and the line rode away to the reach.
      const towGap = own.distanceM - rider.distanceM;
      if (noDrop.towing && seat > 0 && towGap > 0) {
        const towMps = rider.speedMps * (1 + NO_DROP_SWEEP_TOW_SHARE);
        wanted = Math.min(
          onWheel(order[seat - 1] as string),
          botWheelWatts({
            gapMetres: BOT_TACTIC_WHEEL_GAP_METRES,
            closingMetresPerSecond: own.speedMps - towMps,
            holdWatts: physics.holdWatts(towMps, grade, k),
            cpWatts,
          }),
        );
      } else {
        // The sweep: a place ahead of the rider, at the rider's speed. The
        // wheel rule on a wheel two places up the road from them (#3633: a
        // place is the line's spacing, a bike length and a wheel gap).
        wanted = botWheelWatts({
          gapMetres: groupWheelGapM(rider.distanceM + 2 * GROUP_LINE_SPACING_METRES, own.distanceM),
          closingMetresPerSecond: own.speedMps - rider.speedMps,
          holdWatts: physics.holdWatts(rider.speedMps, grade, k) + surplusOf(riderId),
          cpWatts,
        });
      }
    } else if (seat === 0) {
      const planned: number = plan.powerAt(own.distanceM, ledger, makeUpShare);
      if (easing) {
        // A held or paced line rides the eased speed, and sits up when it is over it.
        wanted = Math.min(planned, held(asked));
      } else {
        // #3500: the rider who pulled off is still aside and ahead of the
        // last wheel later into the change than a rider who eased as asked
        // would have been passed, and at least ROTATION_RIDER_GRACE_MS. The
        // line comes past them at the come-past margin, its front leading it,
        // rather than being held in the shelter of a rider it is meant to
        // pass. A rider above that margin cannot be passed: the rotation
        // seats them last, ROTATION_RIDER_UNPASSED_MS after the grace where
        // they are no slower than the front, and after
        // ROTATION_RIDER_CHANGE_MOST_MS whatever they ride. One who eases as
        // asked is passed at the line's speed: at its real length the front
        // waits as long as they take to come back past it (#3633,
        // `rotation.ts` §`riderComePastFromMs`).
        const { pull } = rotation.state;
        const last = order[order.length - 1] as string;
        const comingPast =
          rotation.state.aside === riderId &&
          pull !== null &&
          state.atMs - pull.fromMs >= riderComePastFromMs(order.length, own.speedMps) &&
          at(riderId).distanceM > at(last).distanceM;
        const ahead = ids.filter((other) => {
          const by = at(other).distanceM - own.distanceM;
          return (
            by > 0 && groupWheelGapM(at(other).distanceM, own.distanceM) <= NO_DROP_REACH_METRES
          );
        });
        // #3499: the one ahead of it is the rider on the seat behind it, whom
        // it has come through: it comes past at the catch-up margin, and is
        // not held back in the shelter of the one it is passing. Never for a
        // rider off the front, whom the line does not chase (Q11). The rider
        // is seated here, not aside, so this and #3500's case never meet.
        const through =
          noDrop.standing !== 'off-the-front' &&
          ahead.length > 0 &&
          ahead.every((other) => other === riderId && order.indexOf(other) === 1);
        // #3593: with the rider aside after their pull, a front under the
        // speed asked rides up to it, and not only the plan's power. A rider
        // whose pull sagged leaves the line under its pace (21.1 mph of 22.6
        // at 200 W in the sample rides), the plan's power takes 20 s and more
        // to bring it back, and the rider was not passed in their grace: the
        // come-past then lifted the line over its pace to do it. Riding up to
        // the speed asked from the first seconds of the change, the line is
        // past them by the end of it. Never over the speed asked, where
        // `held` eases, and gaining no more than the regain's limit: what
        // holds its own speed and that much more, or the plan's power.
        const regain =
          physics.holdWatts(own.speedMps, grade, k) +
          physics.massKilograms * GROUP_REGAIN_MPS_PER_SECOND * own.speedMps;
        const ownPace =
          rotation.state.aside === riderId
            ? Math.max(planned, Math.min(held(asked), regain))
            : planned;
        wanted = comingPast
          ? Math.max(0, held(asked * (1 + GROUP_COME_PAST_SHARE)))
          : ahead.length === 0
            ? ownPace
            : Math.min(
                ownPace,
                Math.max(0, held(through ? asked * (1 + ROTATION_CATCH_UP_SHARE) : asked)),
              );
      }
    } else if (seat > 0) {
      const wheelId = order[seat - 1] as string;
      wanted = onWheel(wheelId);
      // #4114: more than the reach up the road of the wheel it is seated
      // behind, it never stops in the road for it. On the wheel rule alone, a
      // bot 100 m up the road of its wheel on a climb asked what holds the
      // wheel's crawl less half its CP: nothing, and it stood in the road until
      // the wheel came, which never did. On a climb it eases back to it as a
      // bot aside drifts back. Off a climb it sits up and rolls on, at least
      // GROUP_LEAST_ROLLING_MPS or its wheel's speed, the lower, and the line
      // comes up to it. Held at the drift speed there, the line closed on it
      // at only the ease share of its speed, and a bot that had rolled 1.3 km
      // up the road down a descent was still 700 m up it at the finish (the
      // sweep-wheel riders' hilly rides, #4116); held at nothing, a bot that
      // had crested ahead of a rider crawling up the climb behind it stood in
      // the road on the level until the rider came. Inside the reach the wheel
      // rule has it, as before.
      const wheel = at(wheelId);
      if (groupWheelGapM(own.distanceM, wheel.distanceM) > NO_DROP_REACH_METRES) {
        const least =
          grade > 0
            ? Math.min(asked, at(order[0] as string).speedMps * (1 - ROTATION_EASE_SHARE))
            : Math.min(GROUP_LEAST_ROLLING_MPS, wheel.speedMps);
        wanted = Math.max(wanted, held(least));
      }
      // #3499: on the wheel of a rider surging on their pull, it holds the
      // group's speed, no faster. The rider gaps off the front; the line
      // holds the plan and does not chase (Q11).
      if (seat === 1 && order[0] === riderId && riderSurging(rotation.state, state.atMs)) {
        wanted = Math.min(wanted, held(asked));
      }
    } else {
      // Aside: toward the last wheel from the moment it pulls off, so it
      // arrives behind it at the line's speed. Drifting back, it eases no
      // more than the rotation asks, and by that share of the front's own
      // speed where the line is slower than it is asked: behind a rider on
      // the front who cannot hold the group's speed it still drops back
      // (#3301), and the line is not left waiting for a change to finish.
      // #3498: never onto a rider who is up the road of the last bot.
      const last = onWheel(latchWheelOf(order, members, riderId));
      const drift = Math.min(asked, at(order[0] as string).speedMps * (1 - ROTATION_EASE_SHARE));
      wanted = rotation.roles[id] === 'latching' ? last : Math.max(last, held(drift));
    }
    const powerWatts = spendableWatts(
      member.capacity,
      energy[id] as BotEnergy,
      wanted,
      elapsed,
      BOT_TACTIC_WHEEL_FLOOR_WATTS,
    );
    // Asked for less than nothing, it sits up: the share of the open air's
    // extra drag that the missing watts are.
    let dragFactor = k;
    let open = 0;
    if (wanted < 0 && k < 1) {
      open = physics.holdWatts(own.speedMps, grade, 1) - physics.holdWatts(own.speedMps, grade, k);
      if (open > 0) dragFactor = k + (1 - k) * Math.min(1, -wanted / open);
    }
    // Down a descent, in a line that holds for the rider, it brakes too (#3406):
    // at rest the brake holds it against the slope, so only what it pedals
    // moves it; moving, it takes off what sitting up cannot.
    // And behind a rider seated in the line, on any road, it brakes off what
    // sitting up cannot once it is inside the wheel gap of the wheel it is
    // seated behind, rather than ride into it and through it (#4114): a rider
    // who brakes, or eases, is a wheel it may not pass (Q11). Beside its wheel
    // (a bot the rider has just passed) it does not: that is the pass, not a
    // closing. Nor behind a rider on the front, who sets the line's pace: there
    // it held the line behind a rider pulling away from rest, and the change
    // after it came late (`group-no-drop.test.ts`, the five-minute stop).
    const heldDown = holding && grade < 0;
    const behindGapM =
      riderSeat > 0 && seat > riderSeat
        ? groupWheelGapM(at(order[seat - 1] as string).distanceM, own.distanceM)
        : Number.POSITIVE_INFINITY;
    const braking = heldDown || (behindGapM >= 0 && behindGapM <= BOT_TACTIC_WHEEL_GAP_METRES);
    let next = physics.advance(
      own,
      powerWatts,
      heldDown && own.speedMps === 0 ? 0 : grade,
      elapsed,
      dragFactor,
    );
    if (braking && wanted < 0 && own.speedMps > 0) {
      const braked = -wanted - Math.max(0, open);
      if (braked > 0) {
        const slower = (braked / (physics.massKilograms * own.speedMps)) * elapsed;
        next = { distanceM: next.distanceM, speedMps: Math.max(0, next.speedMps - slower) };
      }
    }
    bots[id] = {
      distanceM: next.distanceM,
      speedMps: next.speedMps,
      powerWatts,
      dragFactor,
      energy: stepWbal(member.capacity, energy[id] as BotEnergy, powerWatts, elapsed),
    };
  }

  return {
    state: {
      atMs: state.atMs + elapsed * 1_000,
      rotation: rotation.state,
      ledger: stepGroupLedger(ledger, elapsed, unbooked),
      noDrop,
      heldFromM: unbooked ? frontM : null,
      onDropRules: drop,
      bots,
      riderWas: { speedMps: input.rider.speedMps, elapsedSeconds: elapsed },
      planSpeedMps,
      easeShare,
      makeUpShare,
    },
    rotation,
    line: view,
    draft,
    groupSpeedMps,
    warningEndsAtMs: noDrop.warningEndsAtMs,
  };
}
