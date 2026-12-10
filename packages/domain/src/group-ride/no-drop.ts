// SPDX-License-Identifier: Apache-2.0

/**
 * **The no-drop rule** — #3301, epic #3296, the owner's ruling 3 of
 * 2026-11-26 and ADR 0101 D-4.
 *
 * *A sweep bot drops back to pace the rider, and the group eases and regroups
 * for as long as needed, with no lower limit. The rider's own physics is
 * never tethered.*
 *
 * One pure function, {@link stepNoDrop}, which **decides once per decision
 * window** (`ROTATION_WINDOW_MS`, ADR 0067 D-6) on the same instants as the
 * rotation and returns the last decision unchanged inside one. It reads
 * odometers and speeds and answers four things:
 *
 * ## 1. Where the rider stands ({@link RiderStanding})
 *
 * Measured from **the last bot of the line ahead of the rider**: the bot in
 * the seat ahead of theirs, or the line's last wheel for a rider who is aside
 * after a pull. The sweep is not counted while it is back with the rider.
 *
 * | Standing | When |
 * |---|---|
 * | `gapped` | more than {@link NO_DROP_GAPPED_METRES} behind it, inside the draft's reach |
 * | `off-the-back` | more than {@link NO_DROP_REACH_METRES} behind it |
 * | `off-the-front` | on a real break (below), and from then until they are behind the line's last bot again, or have been behind its front bot for {@link NO_DROP_CAUGHT_DWELL_MS} |
 * | `with` | anything else, a rider on the front included |
 *
 * Each distance is **open road between the wheels** (#3633, `spacing.ts`):
 * from the rider's front wheel to that bot's back wheel, so a rider holding
 * its wheel is 0.65 m behind it on a line at its real length.
 *
 * A rider at the back of the line, the usual place to lose a wheel, is
 * measured from the line's last bot. Bots behind a rider in the middle of the
 * line stay on the rider's wheel, as `step.ts` has always had them.
 *
 * **The rider's seat follows the road inside the line** (#3498, the owner's
 * ruling of 2026-11-29). A rider in a rotating line who was on the wheel at
 * the last window and rides more than {@link NO_DROP_PASS_METRES} past the
 * member in the seat ahead takes that seat, and the one they passed holds
 * their wheel; one who rides past the front has the front, and their pull
 * begins. So a rider who rolls up through the line in its shelter, as a
 * steady effort over the wheel's need does, is never counted ahead of the
 * line they are in. Not while the line waits or regroups for them, and not
 * for a rider clear of the line, whose break is being timed.
 *
 * **A real break** gives up the seat, or the place aside after a pull, once:
 * the rider has been clear of every bot of the line, the one aside included,
 * by more than the line's spacing and the wheel band
 * ({@link NO_DROP_BREAK_CLEAR_METRES}, #3633) for {@link NO_DROP_BREAK_DWELL_MS}, is
 * {@link NO_DROP_BREAK_AWAY_METRES} further clear than when they were first
 * clear, and is still riding away from the nearest bot by
 * {@link NO_DROP_BREAK_OPENING_MPS}. **Not a rider who was carried clear**
 * (#3593, {@link NoDropState.clearCarried}). A line under its pace, coming
 * back up to it after a wait or over a crest, or coming down to its climbing
 * pace at a climb's foot, is passed by a rider at a steady power, and down a
 * descent a heavier rider rolls off its front in its shelter: until #3593
 * they read *Ahead* and were told they were past the front, with no break
 * made. So with a power reading a break is ridden at a lift in the rider's
 * power ({@link NoDropView.riderLifting}: a jump over their own recent
 * average, the rotation's own reading of a surge, #3498, or a power that far
 * over the plan's for the front): a rider who has made none since they were
 * clear, nor in the {@link NO_DROP_LIFT_CARRIES_MS} before, was carried there. With no
 * reading, one who in every window since they were clear has been under the
 * line's pace or losing speed ({@link NO_DROP_BREAK_SLOWING_MPS}). A lift is
 * one held from a window to the next, so a meter's one high reading is none.
 * **And carried only so far**: a rider who has gained more than
 * {@link NO_DROP_CARRIED_MOST_METRES} on the line since they were first
 * clear is riding away from it whatever their power reads, and the break is
 * timed from there as above. A rider carried clear is the line's front, and
 * takes it by the road. They move to the back of the order, so
 * the bots that were behind them close up on a bot's wheel and none follows
 * them up the road (ADR 0101 Q11), and they stay `off-the-front`, taking no
 * seat, until they are behind the line's last bot again, or the line has
 * caught them: behind its front bot for {@link NO_DROP_CAUGHT_DWELL_MS}
 * (#3593), after which the seat follows the road as above. Until then a rider
 * the line had absorbed read *Ahead* for as long as a bot was behind them,
 * 1 300 s in the diagnosis's ride. That is the
 * hysteresis: one spell and one re-seat a break, never a flicker. A rider
 * clear for the dwell who is not riding away from the nearest bot is not on
 * a break: they are the front, and take it by the road.
 *
 * Until #3498 the rule was any rider more than the 1 m wheel band past every
 * bot ahead of their seat. The line is 0.65 m a wheel in the rules, so a
 * steady effort rolled through it in seconds, and at a change the new front,
 * 0.65 m further back, put a rider level with the old front past it at once:
 * flipped ahead, sent to the back, and flipped again.
 *
 * ## 2. The sweep
 *
 * While the rider is `gapped` or `off-the-back`, that last bot ahead of them
 * is the **sweep**: `step.ts` rides it to sit just ahead of the rider, so
 * there is a wheel to take. Exactly one, and only where another bot is ahead
 * of it to be the line. The rest of the line does not ease for a `gapped`
 * rider. Let go up the road of the bot ahead of it, it is not yet the line's
 * tail: the rider is measured from the nearest bot ahead of them that is
 * still up the road of them until it is back (#3543, #4059).
 *
 * **The sweep tows a rider on its wheel** (#3498, the owner's ruling of
 * 2026-11-30). A rider inside the wheel band behind it, no slower than it,
 * and within {@link NO_DROP_SWEEP_TOW_SHARE} of the line's speed is taken
 * back up to the line, that share over their own speed and never past the
 * wheel of the bot ahead of it. Sitting at the rider's speed while the rider
 * sat on its wheel, the two held each other's speed, went down together,
 * and the line rode away to the reach. Not while the line holds for them,
 * which is coming back to them already; a soft wait (§3) is not that, and
 * the tow runs through it. One who drops out of the band ends
 * the tow, and is offered no other for {@link NO_DROP_SWEEP_TOW_REST_MS}.
 *
 * ## 3. Whether the line holds for the rider ({@link NoDropHold})
 *
 * The owner's rulings of 2026-12-01 (#3593, ADR 0101's Amendments): *the line
 * waits at once when the rider is more than about 15 m off the wheel. Inside
 * 15 m a steady or closing gap is left alone; only a gap that keeps opening
 * for 5 s may ease the line, by at most 8 %.*
 *
 * | Hold | Begins | Ends |
 * |---|---|---|
 * | `waiting` | the rider is more than {@link NO_DROP_WAIT_METRES} behind the wheel, or has stopped (below) | the rider has been back inside the wheel band for {@link NO_DROP_RELEASE_MS}, and is riding; or, inside that distance, has not closed on the line for {@link NO_DROP_KEPT_RELEASE_MS} |
 * | `waiting`, soft | off the wheel inside that distance, with a gap that has opened in every window for {@link NO_DROP_WAIT_OPENING_MS} | as above, or the gap has not opened for {@link NO_DROP_SOFT_RELEASE_MS} |
 * | `regrouping` | the front comes over the top of a climb with the rider `gapped` or `off-the-back` | the rider has been inside the reach for {@link NO_DROP_SETTLE_MS} |
 *
 * So a rider who eases for a few seconds in the draft, or who follows at a
 * distance of their own (#3444), changes nothing: the line rides its pace.
 * Until #3593 the line gave speed away for every metre off the wheel (a
 * quarter of it at 5 m, all of it at 16 m), which is the swing the owner
 * rode on 2026-12-01.
 *
 * It moves the rotation's phase to match (`roles.ts` declared both for this
 * file): into the hold from any phase, `forming` included, and out of it to
 * `steady`, or to `changing` where a member was aside when the hold began,
 * so the change it interrupted finishes and nobody is lost from the order.
 * Over a crest a `waiting` line becomes a `regrouping` one.
 *
 * A `waiting` line holds until the rider is back on a wheel, not merely
 * inside the reach. Released at 30 m it rides away at once and waits again,
 * and a rider who cannot hold the pace spends the ride at the edge of the
 * reach; the scripted rides in `packages/physics/src/group-no-drop.test.ts`
 * measured that.
 *
 * **The rider who stops**: {@link NoDropView.riderStopped} is the caller's
 * word that the rider has stopped pedalling, or that there is no power
 * reading (ADR 0101 D-4.4, D-6.11). The group waits from that window, wherever
 * the rider is in the line, unless they are off the front.
 *
 * ## 4. How fast a held line rides: no lower limit
 *
 * `rider's speed × (1 − share)`, never above the line's pace (§5), where the
 * share grows with the rider's time gap to the line and is whole at
 * {@link NO_DROP_FULL_EASE_SECONDS}. **There is no floor**: a rider at a
 * crawl has a crawling group, and a stopped rider a stopped one. Under the
 * rider's own speed whenever they are behind, so they come back. Unlike the
 * pacer's 20 % (`pacer/device-rule.ts`, ADR 0083 D-1.3), which is unchanged
 * for the pacer.
 *
 * **A soft wait** is the one exception: it never asks less than
 * `(1 − {@link NO_DROP_SOFT_EASE_SHARE})` of the line's pace. Past
 * {@link NO_DROP_WAIT_METRES}, or for a rider who stops, it is a wait like
 * any other from that window on.
 *
 * `step.ts` moves the speed it asks of the bots toward this one slowly
 * (`GROUP_EASE_DOWN_PER_SECOND`, `GROUP_EASE_UP_PER_SECOND`, and down by
 * `GROUP_SET_OFF_MPS_PER_SECOND` for a line setting off), so a decision here
 * is a step in the line's speed only for a rider who stops, at the end of
 * the hold a stop began, and over a crest (its file comment lists them).
 *
 * **Setting off** ({@link NoDropState.setOffSinceMs}, #3593). From the
 * ride's start, and from the last window the rider was stopped in, the line
 * is asked no more than keeps it on the rider: its pace with them inside
 * {@link NO_DROP_SET_OFF_WHEEL_METRES} of the wheel, less in proportion as
 * they come off it, their own speed at
 * {@link NO_DROP_SET_OFF_OWN_SPEED_METRES} and beyond, and never less than
 * builds to its pace over {@link NO_DROP_SET_OFF_BUILD_MS}. It ends once
 * they are within {@link NO_DROP_SET_OFF_REACHED_MPS} of the line's pace,
 * past {@link NO_DROP_WAIT_METRES} (a wait like any other), or at that time.
 * Not for a rider off the front, nor for one aside after a pull. The pace is
 * not read in it (§5).
 *
 * **The strip reads *Waiting for you* only while they are off the back**
 * ({@link noDropWaitingForRider}, #3632): through the rest of such a hold,
 * with the rider back on the wheel, it reads *Riding at your pace*
 * ({@link noDropPacedToRider}). Two readings of the strip, and no cue: the
 * one cue for a hold is `regroup`, where it begins.
 *
 * **What the rider is told of** ({@link noDropWaitTold}, the owner's ruling
 * of 2026-12-01). A regroup over a crest; a wait for a rider who has
 * stopped; and a wait for one who is, or in this hold has been, more than
 * {@link NO_DROP_WAIT_METRES} off the wheel. A soft wait is silent, and so
 * is a line setting off with a rider who rides again inside that distance.
 *
 * **A rider on the front is never asked less than they ride**: with the
 * rider in the first seat the line is asked the higher of its pace and the
 * rider's own speed, and never over the plan's. A share cut for them on an
 * earlier climb is not what they are riding now, and a line asked less was
 * ridden away from.
 *
 * ## 5. The line's pace: a cruise share, moved in steps
 *
 * The owner's ruling of 2026-11-27 (ADR 0101's Amendments): *after the first
 * wait, the group slows to the rider's sustained pace, so the rider stays on
 * a wheel.* Without it a line released from a wait rode away at the plan's
 * pace and waited again, for the whole ride.
 *
 * Until #3593 that pace was the rider's speed over the plan's at the first
 * wait. Read on a climb, where a rider who needs the draft is dropped, it was
 * the rider's power to weight: 0.70 in the diagnosis's ride, and the line
 * was then asked 15 mph on level road, where the same rider holds 21 mph in
 * the draft. So now there are two shares of the plan's speed, each `null`
 * (the plan's own speed) until its first cut, and the line is asked
 * `plan's speed × share` and nothing else outside a hold:
 *
 * | Share | Rides where | Cut | Comes back |
 * |---|---|---|---|
 * | {@link NoDropState.paceShare}, the cruise share | the front is on road no steeper uphill than {@link NO_DROP_FLAT_GRADE_PERCENT} | by {@link NO_DROP_PACE_CUT} at a real loss on level road | by {@link NO_DROP_PACE_RISE_PER_MINUTE} a minute on a wheel there, to 1 |
 * | {@link NoDropState.climbShare}, the climbing share | the front is on steeper road | to the rider's own speed over the plan's where they are, once a wait there has run {@link NO_DROP_PACE_REAL_LOSS_MS}, whether or not they had the wheel | the same, on a wheel there; and it goes at that rate for a rider `gapped` there (below) |
 *
 * **A real loss** is a loss of the wheel that says the pace is too high:
 *
 * - a wait past {@link NO_DROP_WAIT_METRES} for a rider who **had the wheel**
 *   (in a seat behind one for {@link NO_DROP_WHEEL_HELD_MS} before they
 *   slipped off it), or
 * - a wait that **repeats** a loss, begun within
 *   {@link NO_DROP_PACE_REPEAT_MS} of the last one's end: past
 *   {@link NO_DROP_WAIT_METRES} at once, and a soft wait once it has run
 *   {@link NO_DROP_PACE_REAL_LOSS_MS}.
 *
 * A rider the line has just come past, or has just regrouped for, had no
 * wheel to lose, and a first soft wait is only a drift off it. A real loss
 * cuts the cruise share only where the road is level (no steeper than
 * {@link NO_DROP_FLAT_GRADE_PERCENT} either way) from
 * {@link NO_DROP_FLAT_BEHIND_METRES} behind the rider to the front, and
 * **never in a hold that has regrouped over a crest**: losing the wheel on a
 * climb says nothing of the level road. At most one cut a hold.
 *
 * **How much.** By {@link NO_DROP_PACE_CUT} of itself, each time. A rider
 * far under the pace is waited for once for each step on the way down to
 * theirs: the rider's own speed is not read on level road, where it is not
 * what they hold in the draft. A wait that has stayed soft cuts no lower
 * than `1 − {@link NO_DROP_SOFT_EASE_SHARE}`.
 *
 * On a climb the rider's own speed is still what they can hold: the draft is
 * worth little at climbing speed, so there the share is read from it, as the
 * pace was before, and only there.
 *
 * A rider who has stopped moves neither share: a stop is not a pace. **Nor is
 * a standing start** (#3405): a hold that the rider stopped in
 * ({@link NoDropState.restarting}) cuts nothing until it ends.
 *
 * A share comes back only for a rider on a wheel with the line at its pace:
 * on the front or aside there is no wheel to keep (#3498).
 *
 * **A climbing share already read also goes**, at the rate it comes back, for
 * a rider `gapped` on the climb with no hold (#3593). The line carries its
 * speed into a climb (`step.ts` §`GroupRideState.planSpeedMps`), so a rider
 * who cannot hold it there is waited for at the climb's foot, while the hill
 * is still taking their speed: the share read then is a little over what
 * they hold, and nothing else would bring it down short of another wait. It
 * goes no lower than {@link NO_DROP_SOFT_EASE_SHARE} under the rider's own
 * speed over the plan's where they are: under their speed so that they come
 * back, and by no more than a soft wait eases. A share never read is not
 * touched: that line rides the plan.
 *
 * ## 6. A drop ride: one warning, then `dropped` (#3420)
 *
 * {@link NoDropView.drop} is the caller's word that a drop ride's rules apply
 * (`drop.ts`). The rider's standing is measured as above, and then:
 *
 * - **No hold, no sweep, no pace.** The line never waits or regroups, no bot
 *   goes back, and the line is never eased: it rides the plan. A rider who
 *   stops is not waited for either.
 * - **But it leaves with the rider** (#3593, the owner's decision of
 *   2026-12-01). From the ride's start it sets off as §4 has it, and stands
 *   with a rider who has not started yet. That one set-off is the only one,
 *   and a rider who stops once they have ridden in it ends it
 *   ({@link NoDropState.setOffRidden}): a stop after the start begins none
 *   and is not stood with, and the rules above are the ride's from the
 *   window the set-off ends.
 * - **The wheels behind go round.** A rider `gapped` or `off-the-back` with
 *   bots behind them in the line gives up their seat to the back of it, as
 *   one who goes off the front does, so those bots close on a bot's wheel and
 *   are not left with the rider. They are measured from the last bot still
 *   up the road from them, so a bot going round them is not yet ahead.
 * - **One warning.** The window the rider is first `off-the-back`, a
 *   countdown of `GROUP_DROP_WARNING_MS` starts
 *   ({@link NoDropState.warningEndsAtMs}). Back inside the reach at any window
 *   before it ends, it is cancelled; a later departure starts a new one.
 * - **Dropped.** Still beyond the reach at the window it ends, their standing
 *   is `dropped` and **they leave the order**, and the seat aside if they had
 *   pulled off, so the line closes up on its own wheels and a bot that pulls
 *   off latches onto the last bot and not onto a rider far behind it. The
 *   line's change, if one was theirs, ends: it is `steady`.
 * - **Back on.** A dropped rider is measured from the line's last bot: the
 *   last of those that ride inside the draft's reach of the one ahead, from
 *   the front back, so a bot that was on the rider's own wheel and is riding
 *   back up to the line is not taken for it. Inside
 *   {@link NO_DROP_GAPPED_METRES} of it (the rider's wheel band) they are put
 *   back on the end of the order, so their role is `last-wheel` again; where
 *   a bot that has pulled off is up the road from them, it latches on first
 *   and they join behind it. Until then they stay `dropped`, whatever rules
 *   the window rides.
 *
 * The rider's physics is no more tethered here than anywhere: being dropped
 * changes the bots' order and nothing the rider rides.
 *
 * **A soft drop (#3421)** hands `drop` in for the windows the front is on a
 * climb and not for the others, so a rider dropped on a climb is still
 * dropped over its crest, under the no-drop rules. There:
 *
 * - a dropped rider is behind, as one off the back is: the line waits for
 *   them, or regroups for them over the crest, and a sweep goes back;
 * - inside the reach while the line regroups, they are back on the end of
 *   the order (`gapped`, until they are on the wheel), and the regroup ends
 *   as it does for any rider, once they have been inside the reach for
 *   {@link NO_DROP_SETTLE_MS};
 * - a dropped rider is measured from the line without the sweep;
 * - the top of a climb is only seen on a no-drop window, so a crest read in
 *   the last window of the climb still begins the regroup in the next.
 *
 * ## What it never does
 *
 * It returns nothing for the rider but a standing: no speed, no power, no
 * position, no draft. **The rider's physics is never tethered** (ADR 0101
 * D-4.5). Every number here is a bot's, and none is a target for a trainer.
 *
 * ## Room-portable and seeded
 *
 * Only `+ − × ÷`, comparisons, `Math.min` and `Math.max` (ADR 0067 D-5.2);
 * no clock and no random draw. It makes no draw at all, so the line's seed is
 * the rotation's alone and a ride replays from it. `no-drop.test.ts` scans
 * this file.
 *
 * Every figure is *proposed*: a feel parameter for the harness (#3309) and
 * the owner's ride.
 */

import { GROUP_DROP_WARNING_MS } from './drop';
import { pacerTerrainAt } from '../pacer/terrain-rule';
import { gradeAt, type RouteProfile } from '../route/profile';
import { GroupRideError } from './errors';
import { unknownValue, type LinePhase, type RiderRole } from './roles';
import {
  ROTATION_RIDER_WHEEL_BAND_METRES,
  ROTATION_WHEEL_BAND_METRES,
  ROTATION_WINDOW_MS,
  type MemberView,
  type RotationState,
} from './rotation';
import { GROUP_LINE_SPACING_METRES, groupWheelGapM } from './spacing';

/**
 * The draft's reach, odometer metres: **30**. `@onyourleft/physics`
 * §`DRAFT_REACH_METRES`, which this package cannot import;
 * `packages/physics/src/group-no-drop.test.ts` holds the two equal.
 */
export const NO_DROP_REACH_METRES = 30;

/**
 * A rider this far off the wheel is `gapped`: **5 m**, the rotation's own
 * band for a rider on a wheel (`ROTATION_RIDER_WHEEL_BAND_METRES`). Like
 * every distance from the rider to the line here, open road between the
 * wheels (#3633, `spacing.ts` §`groupWheelGapM`): {@link NoDropState.behindM}.
 */
export const NO_DROP_GAPPED_METRES = ROTATION_RIDER_WHEEL_BAND_METRES;

/**
 * The time gap, seconds, at which a held line's ease is whole and it stops:
 * **10 s**, the gap the pacer's own ease is whole at (`PACER_GAP_FULL_S`).
 * Under it the share is in proportion.
 */
export const NO_DROP_FULL_EASE_SECONDS = 10;

/** How long a regrouping line stays eased once the rider is inside the reach, ms: **10 s**. */
export const NO_DROP_SETTLE_MS = 10_000;

/**
 * How much faster than the rider the sweep tows a rider on its wheel back up
 * to the line, as a share of their speed: **5 %** (#3498, the owner's ruling of
 * 2026-11-30). It is offered only to a rider within this share of the line's
 * own speed: the last of the way back, not a pace they cannot hold. A rider
 * who follows is brought up to the line; one who cannot falls back out of
 * the wheel band, and the sweep sits for them at their speed again.
 */
export const NO_DROP_SWEEP_TOW_SHARE = 0.05;

/**
 * How long after a tow they did not hold the sweep sits for the rider before
 * it offers another, ms: **60 s** (#3498). Each tow a rider cannot hold takes
 * the sweep's shelter from them for a few seconds; one a minute leaves them
 * on its wheel nearly all the time, and a rider who has recovered is offered
 * the next.
 */
export const NO_DROP_SWEEP_TOW_REST_MS = 60_000;

/**
 * A rider more than this far behind the wheel has lost it, and the line
 * waits at once, metres: **15** (about 50 ft), the owner's ruling of
 * 2026-12-01 (#3593).
 */
export const NO_DROP_WAIT_METRES = 15;

/**
 * Inside {@link NO_DROP_WAIT_METRES}, how long a gap past the wheel band must
 * have kept opening before the line eases for it, ms: **5 s**, a decision
 * window after another (the owner's ruling of 2026-12-01). A steady gap, or
 * one that is closing, never eases the line.
 */
export const NO_DROP_WAIT_OPENING_MS = 5_000;

/**
 * A gap is opening when it grows faster than this, m/s: **0.1**, a third of
 * a kilometre an hour. Slower is a drift about a distance the rider keeps
 * (#3444), which reaches {@link NO_DROP_WAIT_METRES} in the end if it is not.
 */
export const NO_DROP_OPENING_MPS = 0.1;

/**
 * The most a soft wait slows the line, as a share of its pace: **8 %** (the
 * owner's ruling of 2026-12-01).
 */
export const NO_DROP_SOFT_EASE_SHARE = 0.08;

/**
 * Setting off, a rider within this of the wheel has the line at its pace,
 * metres: **1**, a rider on the wheel. Further off, the speed asked falls in
 * proportion, to the rider's own at {@link NO_DROP_SET_OFF_OWN_SPEED_METRES}
 * and beyond (#3593, the ride of 2026-12-01). So the line builds to its pace
 * as fast as the rider does and no faster: it is never ridden away from a
 * rider who is still getting up to speed. *The maintainer's choice.*
 */
export const NO_DROP_SET_OFF_WHEEL_METRES = 1;

/**
 * Setting off, a rider this far off the wheel has the line at their own
 * speed, metres: **4**, a metre inside the wheel band
 * ({@link NO_DROP_GAPPED_METRES}), so a line that cannot brake still has
 * them in it. *The maintainer's choice.*
 */
export const NO_DROP_SET_OFF_OWN_SPEED_METRES = 4;

/**
 * A rider within this of the line's pace has set off, m/s: **0.5**, a little
 * over 1 mph. *The maintainer's choice.*
 */
export const NO_DROP_SET_OFF_REACHED_MPS = 0.5;

/**
 * How long a set-off lasts at most, ms: **30 s**. Whatever the rider rides,
 * the line is asked at least its pace in proportion to the time since the
 * set-off began, and its whole pace at the end of this: a rider who sits at a
 * distance of their own and rides the line's speed (#3444) is not stood
 * still with, and one who is not up to the pace by then is not setting off:
 * the waits and the pace are theirs from there (§3, §5). *The maintainer's
 * choice.*
 */
export const NO_DROP_SET_OFF_BUILD_MS = 30_000;

/**
 * How long the rider must be back inside the wheel band before a wait ends,
 * ms: **3 s** (the owner's ruling of 2026-12-01).
 */
export const NO_DROP_RELEASE_MS = 3_000;

/**
 * A soft wait also ends once the gap has not opened for this long, ms:
 * **10 s**. A rider who settles at a distance of their own inside
 * {@link NO_DROP_WAIT_METRES} is left alone again (#3444), and is not held
 * 8 % under the pace for the rest of the ride. *The maintainer's choice.*
 */
export const NO_DROP_SOFT_RELEASE_MS = 10_000;

/**
 * A wait that is not soft ends once the rider, inside
 * {@link NO_DROP_WAIT_METRES}, has not closed on the line for this long, ms:
 * **5 s**. The line is under their speed there, so a gap that does not close
 * is one they are keeping (#3444), and the wait would slow the two of them
 * to a standstill. *The maintainer's choice.*
 */
export const NO_DROP_KEPT_RELEASE_MS = 5_000;

/** A real loss on level road lowers the cruise share by this share of itself: **4 %** (#3593). */
export const NO_DROP_PACE_CUT = 0.04;

/**
 * A rider who had been in a seat behind a wheel this long had the wheel, ms:
 * **10 s**. Only a wheel they had is one they lose: a wait for a rider the
 * line has just come past, or has just regrouped for, cuts nothing (#3593).
 */
export const NO_DROP_WHEEL_HELD_MS = 10_000;

/** A soft wait that repeats a loss is a real one once it has run this long, and a wait on a climb then reads the climbing share, ms: **10 s** (#3593). */
export const NO_DROP_PACE_REAL_LOSS_MS = 10_000;

/**
 * A wait repeats a loss if it begins within this long of the last one's end,
 * ms: **30 s**. A rider who loses the wheel again within half a minute of
 * having it back cannot hold the pace: that wait is a real loss whether or
 * not they held a wheel for {@link NO_DROP_WHEEL_HELD_MS} in between, and a
 * soft wait is a real loss only then. One who eases for a few seconds once a
 * minute, or whose gap wanders out and back every couple of minutes (#3444),
 * can hold it, and each of their drifts would otherwise cut the share for
 * good. *The maintainer's choice.*
 */
export const NO_DROP_PACE_REPEAT_MS = 30_000;

/** On a wheel with the line at its pace, a share comes back by this much a minute, to 1: **1 %** (#3593). */
export const NO_DROP_PACE_RISE_PER_MINUTE = 0.01;

/**
 * The climbing share comes back only for a rider this close behind the wheel,
 * metres: **2**, inside the 5 m band. *The maintainer's choice.*
 */
export const NO_DROP_CLIMB_RISE_METRES = 2;

/**
 * Road no steeper than this, up or down, is level for the cruise share, per
 * cent: **1.5** (#3593). Steeper uphill under the front, the climbing share rides.
 */
export const NO_DROP_FLAT_GRADE_PERCENT = 1.5;

/** How far behind the rider the road must be level for a loss to be one on level road, metres: **300**. */
export const NO_DROP_FLAT_BEHIND_METRES = 300;

/** How often that road is read, metres: **10**, the route's own grid. */
export const NO_DROP_FLAT_STEP_METRES = 10;

/**
 * How long a rider off the front must have been behind the line's front bot
 * before the line has them back, ms: **5 s** (#3593).
 */
export const NO_DROP_CAUGHT_DWELL_MS = 5_000;

/**
 * How far ahead of every bot of the line a rider is clear of it, odometer
 * metres: **3.4**, the line's spacing (`spacing.ts`
 * §`GROUP_LINE_SPACING_METRES`, a bike length and a wheel gap) and the wheel
 * band (`ROTATION_WHEEL_BAND_METRES`, 1 m): a metre of open road beyond a
 * held wheel (the owner's ruling of 2026-12-09 on #3633, item 6). It was a
 * bike length and the band, 2.75 m (#3498), and on a line at its real length
 * the bot on the rider's wheel already sits 2.4 m back, so a 0.35 m surge
 * counted as clear: a steady 180 to 200 W rider on the level was off the
 * front for 610 to 650 s of the harness's ride.
 */
export const NO_DROP_BREAK_CLEAR_METRES = GROUP_LINE_SPACING_METRES + ROTATION_WHEEL_BAND_METRES;

/**
 * How much further clear a rider must have ridden since they were first clear
 * for it to be a break, metres: **1**, the wheel band again (#3498). A rider
 * who rolls through to the front with the speed the line's shelter gave them
 * is clear of the bot that takes their wheel while it closes on them, and
 * does not pull away from it: 3.3 m at most at a steady 180 W on the
 * harness's flat course, 0.6 m past clear, then closing. The wheel rule's
 * surge is a share of a bot's power (`lap-race/tactics.ts`), so it closes
 * slowly, and that is the front and not a break. One who rides away gains it
 * within seconds.
 */
export const NO_DROP_BREAK_AWAY_METRES = ROTATION_WHEEL_BAND_METRES;

/**
 * How much faster than the nearest bot a rider must be riding for a break, m/s:
 * **2 km/h**, the band the `surging` cue reads (`cues.ts` §`CUE_SURGE_MPS`),
 * so a rider is on a break only while they are still riding away (#3498). One
 * who rolled through to the front at a steady 200 W is 1.5 m further clear of
 * the bot on their wheel 3 s after they were clear of it, and under 1 km/h
 * faster than it, with the bot closing.
 */
export const NO_DROP_BREAK_OPENING_MPS = 2 / 3.6;

/**
 * A rider losing more speed than this a second is slowing, m/s: **0.05**,
 * about a tenth of a mile an hour (#3593). At the foot of a climb a rider at
 * a steady power is clear of a line that is coming down to its climbing
 * pace, and faster than its nearest bot, for as long as the hill takes to
 * have their speed too: it is the hill's doing, and they made no break
 * ({@link NoDropState.clearCarried}).
 */
export const NO_DROP_BREAK_SLOWING_MPS = 0.05;

/**
 * How much further clear of the line a rider may be carried than when they
 * were first clear, metres: **15**, the distance at which a rider behind has
 * lost the wheel ({@link NO_DROP_WAIT_METRES}) (#3593). The sample rides'
 * riders were carried 7 to 10 m clear, by a hill or by a line under its
 * pace, and came back. One who has gained more than this on the line is
 * riding away from it, and is carried no longer
 * ({@link NoDropState.clearCarried}): with a power reading too, where a
 * steady power the line cannot match is no lift.
 */
export const NO_DROP_CARRIED_MOST_METRES = 15;

/**
 * How long after a jump in their power a rider's speed is still that jump's,
 * ms: **10 s** (#3593). A rider who sprints past the line and then rolls is
 * clear of it on the sprint's speed, losing it as they go: that is a break,
 * and not a rider carried clear ({@link NoDropState.clearCarried}).
 */
export const NO_DROP_LIFT_CARRIES_MS = 10_000;

/**
 * How long a rider is clear of the line before it is a break, ms: **3 s**,
 * three decision windows, the owner's "about 3 s" (#3498). A rider who comes
 * through the front at a change is clear of nobody for that long.
 */
export const NO_DROP_BREAK_DWELL_MS = 3_000;

/**
 * How far past the member ahead a rider in the line must be to take that
 * member's seat, metres: **0.05**, the draft's level (`@onyourleft/physics`
 * §`LEVEL_METRES`): nearer, the two are level and neither is ahead (#3498).
 */
export const NO_DROP_PASS_METRES = 0.05;

/** Where the rider stands to the line. */
export const RIDER_STANDINGS = [
  'with',
  'gapped',
  'off-the-back',
  'off-the-front',
  'dropped',
] as const;

/** One of {@link RIDER_STANDINGS}. */
export type RiderStanding = (typeof RIDER_STANDINGS)[number];

/** The phase a line holds for the rider in. */
export type NoDropHold = Extract<LinePhase, 'waiting' | 'regrouping'>;

/** The rule's whole state between windows: plain data. */
export interface NoDropState {
  /** The first instant the next decision may be made at. */
  readonly nextWindowAtMs: number;
  /** Whether the line holds for the rider, and how. */
  readonly hold: NoDropHold | null;
  readonly standing: RiderStanding;
  /** The bot that is back with the rider, or `null`. */
  readonly sweep: string | null;
  /** Whether the sweep is towing the rider back up to the line (#3498, §2). */
  readonly towing: boolean;
  /** Until when the sweep offers no tow after one the rider did not hold, or `null` (#3498). */
  readonly towRestUntilMs: number | null;
  /**
   * The speed the line is asked to ride where that is not the plan's, m/s:
   * a held line's, or a line at a share of the plan's speed. `null` at the
   * plan's speed. No floor.
   */
  readonly easedSpeedMps: number | null;
  /**
   * The cruise share: the share of the plan's speed the line rides on level
   * road, at most 1 (§5). `null`, the plan's own speed, until its first cut.
   */
  readonly paceShare: number | null;
  /** The climbing share: the same where the front climbs (§5). `null` until its first cut. */
  readonly climbShare: number | null;
  /**
   * How far the rider was behind the line at the last decision, metres of
   * open road from their front wheel to its last wheel (#3633); 0 when not
   * behind it, a wheel they overlap included.
   */
  readonly behindM: number;
  /** The rider's speed at the last decision, m/s, or `null` before the first: whether they are slowing (§1). */
  readonly riderSpeedMps: number | null;
  /** Since when the rider's gap, past the wheel band, has opened in every window, or `null` (§3). */
  readonly openingSinceMs: number | null;
  /** Since when the rider has been in a seat behind a wheel, a spell off it inside the reach included, or `null` (§5). */
  readonly wheelSinceMs: number | null;
  /** Since when a rider the line waits for has been back inside the wheel band, or `null`. */
  readonly backSinceMs: number | null;
  /** Since when a soft wait's gap has not opened, or another wait's has not closed inside the wait's distance, or `null`. */
  readonly steadySinceMs: number | null;
  /** When the line's hold began, or `null` with none. A wait that becomes a regroup is one hold. */
  readonly holdSinceMs: number | null;
  /** When the last hold that counted as a loss of the wheel ended, or `null` before any has (§5). */
  readonly waitEndedMs: number | null;
  /** Whether the wait is a loss of the wheel: for a rider who had it, or repeating one (§5). */
  readonly lossCounts: boolean;
  /** Whether the wait began within {@link NO_DROP_PACE_REPEAT_MS} of the last loss's end (§5). */
  readonly lossRepeats: boolean;
  /** Whether the wait is a soft one: begun inside {@link NO_DROP_WAIT_METRES}, and never past it since (§3). */
  readonly softWait: boolean;
  /** Whether the hold has had its one cut, or has regrouped over a crest and takes none (§5). */
  readonly cutThisHold: boolean;
  /**
   * Whether the line's hold has had the rider stopped in it, or setting off
   * ({@link NoDropState.setOffSinceMs}, #3593): from that window until the
   * hold ends. While it is so they are setting off from rest, and the pace is
   * not read (#3405). `false` with no hold.
   */
  readonly restarting: boolean;
  /**
   * Since when the rider has been setting off, or `null` (#3593): from the
   * ride's start, or from the last window they were stopped in, until they
   * are within {@link NO_DROP_SET_OFF_REACHED_MPS} of the line's pace, lose
   * the wheel past {@link NO_DROP_WAIT_METRES}, or
   * {@link NO_DROP_SET_OFF_BUILD_MS} has run. While it is so the line is asked
   * no more than keeps it inside the wheel band of them
   * ({@link NO_DROP_SET_OFF_WHEEL_METRES}), and the pace is not read.
   */
  readonly setOffSinceMs: number | null;
  /**
   * Whether the rider has ridden in the set-off that is running: a drop ride
   * stands with a rider who has not started, and with nobody who stops after
   * they have (§6, #3593). `false` with no set-off.
   */
  readonly setOffRidden: boolean;
  /**
   * Whether the line's hold is one the rider is told of ({@link noDropWaitTold}).
   */
  readonly told: boolean;
  /** Since when a regrouping line's rider has been inside the reach, or `null`. */
  readonly insideSinceMs: number | null;
  /** Whether the front was over the top of a climb at the last window. */
  readonly overTheTop: boolean;
  /**
   * When a drop ride's warning ends, ms, while one runs (#3420, §6): the
   * rider is beyond the reach and not yet `dropped`. `null` otherwise.
   */
  readonly warningEndsAtMs: number | null;
  /** Since when the rider has been clear of every bot of the line, or `null` (#3498). */
  readonly clearSinceMs: number | null;
  /** How far clear of the line the rider was when they were first clear, metres; 0 when not clear (#3498). */
  readonly clearFromM: number;
  /**
   * Whether a rider clear of the line has been under its pace or losing speed
   * in every window since they were clear: carried there, and on no break
   * (#3593, §1). `false` when not clear.
   */
  readonly clearCarried: boolean;
  /** Since when the rider's power has been a lift in every window ({@link NoDropView.riderLifting}), or `null` (#3593). */
  readonly liftingSinceMs: number | null;
  /** When the rider's power was last a lift held for two windows running, or `null` (#3593). */
  readonly liftedAtMs: number | null;
  /** Since when a rider off the front has been behind the line's front bot, or `null` (#3593). */
  readonly caughtSinceMs: number | null;
}

/** What the rule reads. */
export interface NoDropView {
  /** Ride time, ms. */
  readonly atMs: number;
  /** The line as the tick began. */
  readonly rotation: RotationState;
  /** Every member's odometer and speed, by id. */
  readonly members: Readonly<Record<string, MemberView>>;
  /** The speed the plan asks of the line now, m/s: a held line never rides above it. */
  readonly groupSpeedMps: number;
  /**
   * The speed the plan asks where the rider is, m/s: what the climbing share
   * is read against (#3444). The line's front may be on another grade.
   */
  readonly riderPlanSpeedMps: number;
  /** The road, for the top of a climb. */
  readonly course: RouteProfile;
  /** Whether the rider has stopped pedalling or has no power reading. The caller's word. */
  readonly riderStopped: boolean;
  /** Whether a drop ride's rules apply in this window (#3420, §6); absent, the no-drop rules. */
  readonly drop?: boolean;
  /**
   * Whether the rider's power is a jump over their own recent average, as the
   * rotation reads a surge (#3498), or that far over what the plan has the
   * front ride on this road: a break is ridden at one (#3593, §1). The
   * caller's word, from the power reading.
   */
  readonly riderLifting?: boolean;
  /**
   * Whether there is a power reading for {@link riderLifting} to have read.
   * Absent or `false`, a break is read from the rider's speed alone.
   */
  readonly riderPowerRead?: boolean;
}

/** One step's answer. */
export interface NoDropStep {
  readonly state: NoDropState;
  /** The line after the rule: the rider's seat, and the phase it holds in. */
  readonly rotation: RotationState;
}

/**
 * Whether the line is held for the rider in a way they are told of: the
 * strip's *Waiting for you* and the `regroup` cue (the owner's ruling of
 * 2026-12-01, #3593). A regroup over a crest; a wait for a rider who has
 * stopped; and a wait for one who is, or in this hold has been, more than
 * {@link NO_DROP_WAIT_METRES} off the wheel. Never a soft wait, the ease of
 * at most {@link NO_DROP_SOFT_EASE_SHARE} for a gap that keeps opening inside
 * that distance: it is silent. Nor a line setting off with a rider who is
 * riding again inside that distance.
 */
export function noDropWaitTold(state: NoDropState): boolean {
  return state.told;
}

/**
 * Whether the line is **waiting for the rider** now (#3632, the owner's ride
 * of 2026-12-02): the strip's *Waiting for you*. A hold they are told of
 * ({@link noDropWaitTold}), and they are off the wheel behind it (`gapped`,
 * `off-the-back` or `dropped`) or have stopped. The `regroup` cue is said in
 * the window a told hold begins, where this is always so: a regroup begins
 * with the rider `gapped` or `off-the-back`, and a told wait with them past
 * {@link NO_DROP_WAIT_METRES} or stopped.
 *
 * A hold outlasts the rider's return: a wait until they have been back on
 * the wheel for {@link NO_DROP_RELEASE_MS}, and a regroup for
 * {@link NO_DROP_SETTLE_MS} after they are inside the reach. Until #3632 the
 * rider read *Waiting for you* through that, on the wheel, two feet off it.
 * There the line is still held for them and is not waiting: it rides at
 * their pace, and the strip says that ({@link noDropPacedToRider}).
 *
 * @param riderStopped - the caller's word that the rider has stopped
 *   (`NoDropView.riderStopped`): a rider who has stopped is waited for
 *   wherever they are in the line.
 */
export function noDropWaitingForRider(state: NoDropState, riderStopped: boolean): boolean {
  return (
    state.told &&
    (riderStopped ||
      state.standing === 'gapped' ||
      state.standing === 'off-the-back' ||
      state.standing === 'dropped')
  );
}

/**
 * Whether the line is held for the rider in a way they are told of while the
 * rider is **with it**, on a wheel or on its front, and riding (#3632): the
 * strip's *Riding at your pace*. Never with {@link noDropWaitingForRider},
 * and not for a rider off the front, whose strip says *Ahead*.
 */
export function noDropPacedToRider(state: NoDropState, riderStopped: boolean): boolean {
  return state.told && !riderStopped && state.standing === 'with';
}

/**
 * The rule before the ride's first window. `fromRest` begins the ride with a
 * set-off ({@link NoDropState.setOffSinceMs}): `stepGroupRide`'s line does.
 */
export function startNoDrop(atMs: number, fromRest = false): NoDropState {
  return {
    nextWindowAtMs: atMs,
    hold: null,
    standing: 'with',
    sweep: null,
    towing: false,
    towRestUntilMs: null,
    easedSpeedMps: null,
    paceShare: null,
    climbShare: null,
    behindM: 0,
    riderSpeedMps: null,
    openingSinceMs: null,
    wheelSinceMs: null,
    backSinceMs: null,
    steadySinceMs: null,
    holdSinceMs: null,
    waitEndedMs: null,
    lossCounts: false,
    lossRepeats: false,
    softWait: false,
    cutThisHold: false,
    restarting: false,
    setOffSinceMs: fromRest ? atMs : null,
    setOffRidden: false,
    told: false,
    insideSinceMs: null,
    overTheTop: false,
    warningEndsAtMs: null,
    clearSinceMs: null,
    clearFromM: 0,
    clearCarried: false,
    liftingSinceMs: null,
    liftedAtMs: null,
    caughtSinceMs: null,
  };
}

/**
 * The rider's role with their standing: `off-the-back` and `off-the-front`
 * in place of any role, and `gapped` in place of a wheel's. A rider who is
 * aside after a pull keeps `drifting-back` or `latching` while they are
 * inside the reach, which is what the cues for a drift back read. A
 * `dropped` rider (#3420) has no role in the line, and `role` is not read.
 */
export function noDropRole(standing: RiderStanding, role: RiderRole | undefined): RiderRole {
  switch (standing) {
    case 'with':
      return role as RiderRole;
    case 'off-the-back':
    case 'off-the-front':
    case 'dropped':
      return standing;
    case 'gapped':
      return role === 'drifting-back' || role === 'latching' ? role : 'gapped';
    default:
      return unknownValue(standing);
  }
}

/**
 * The rule one step on. Inside a decision window it returns the last decision
 * and the line unchanged; a line with no rider is never held.
 *
 * @throws {GroupRideError} `view-out-of-range` for a rider who is not
 *   somewhere finite.
 */
export function stepNoDrop(state: NoDropState, view: NoDropView): NoDropStep {
  const { rotation } = view;
  if (view.atMs < state.nextWindowAtMs) return { state, rotation };
  const following = state.nextWindowAtMs + ROTATION_WINDOW_MS;
  const nextWindowAtMs = following > view.atMs ? following : view.atMs + ROTATION_WINDOW_MS;
  const riderId = rotation.line.find((member) => member.kind === 'rider')?.id;
  if (riderId === undefined) return { state: { ...state, nextWindowAtMs }, rotation };
  const at = (id: string): MemberView => view.members[id] as MemberView;
  const rider = view.members[riderId];
  if (
    rider === undefined ||
    !Number.isFinite(rider.distanceM) ||
    !Number.isFinite(rider.speedMps) ||
    rider.speedMps < 0
  ) {
    throw new GroupRideError(
      'view-out-of-range',
      'the rider needs a finite odometer and a finite speed of at least zero',
    );
  }
  const frontId = rotation.order[0] as string;
  const frontM = at(frontId).distanceM;

  // Every bot of the line, the one aside after a pull included: a rider is
  // clear of the line only once they are clear of all of them, and on a break
  // once they have been for the dwell and have ridden further clear since.
  // In a seat or aside after a pull; a dropped rider is out of the line.
  const seat = rotation.order.indexOf(riderId);
  // A line holds a bot besides its one rider (`rotation.ts` §`checkLine`).
  const nearestId = rotation.line
    .filter((member) => member.kind === 'bot')
    .map((each) => each.id)
    .reduce((near, id) => (at(id).distanceM > at(near).distanceM ? id : near));
  const leadM = rider.distanceM - at(nearestId).distanceM;
  // A rider who lifts on their own pull, whom the line holds the plan behind
  // and does not follow (#3499), gaps off the front on that pull: it is not
  // a break, and their turn ends as any pull of theirs does (#3500). One who
  // reached the front already surging, in the first window of their pull,
  // rode there on an attack, and a break is timed as for anyone.
  const pull = rotation.pull;
  const ownSurge =
    seat === 0 &&
    pull !== null &&
    pull.by === riderId &&
    pull.surgingSinceMs !== null &&
    pull.surgingSinceMs > pull.fromMs + ROTATION_WINDOW_MS;
  const clear =
    !ownSurge && (seat >= 0 || rotation.aside === riderId) && leadM > NO_DROP_BREAK_CLEAR_METRES;
  const clearSinceMs = clear ? (state.clearSinceMs ?? view.atMs) : null;
  const clearFromM = clear ? (state.clearSinceMs === null ? leadM : state.clearFromM) : 0;
  const dwelt = clearSinceMs !== null && view.atMs - clearSinceMs >= NO_DROP_BREAK_DWELL_MS;
  const pullingAway = rider.speedMps - at(nearestId).speedMps;
  // The line's pace: the plan's speed by the share remembered before this
  // window, the climbing one where the front climbs (§4, §5).
  const planMps = view.groupSpeedMps;
  const frontGrade: number = gradeAt(view.course, Math.max(0, frontM));
  const cruiseMps =
    planMps *
    Math.min(
      1,
      frontGrade > NO_DROP_FLAT_GRADE_PERCENT ? (state.climbShare ?? 1) : (state.paceShare ?? 1),
    );
  // Carried clear of the line, not riding away from it (#3593). A line under
  // its pace, coming back up to it after a wait or over a crest, is passed by
  // a rider at a steady effort; at the foot of a climb the hill takes a
  // rider's speed more slowly than the line comes down to its climbing pace;
  // down a descent a heavier rider in the line's shelter rolls off its front.
  // None made a break. With a power reading, a break is a jump in the rider's
  // power, as a surge is (#3498): one who has made none, in every window
  // since they were clear and in the seconds before it, was carried there.
  // With no reading, one who has been under the line's pace or losing speed
  // in every window since they were clear.
  const slowing =
    state.riderSpeedMps !== null &&
    state.riderSpeedMps - rider.speedMps > (NO_DROP_BREAK_SLOWING_MPS * ROTATION_WINDOW_MS) / 1_000;
  // A lift is one held from a window to the next: a meter's one high reading is none.
  const liftingSinceMs = view.riderLifting === true ? (state.liftingSinceMs ?? view.atMs) : null;
  const liftedAtMs =
    liftingSinceMs !== null && state.liftingSinceMs !== null ? view.atMs : state.liftedAtMs;
  const lifted = liftedAtMs !== null && view.atMs - liftedAtMs <= NO_DROP_LIFT_CARRIES_MS;
  const carriedNow = view.riderPowerRead === true ? !lifted : slowing || rider.speedMps < cruiseMps;
  // And carried only so far. A rider who has gone on gaining on the line past
  // the bound is riding away from it, whatever their power reads: a steady
  // power the line cannot match, one raised too slowly to be a lift, a light
  // rider on a climb. From there the break is timed as it always was.
  const clearCarried =
    clear &&
    carriedNow &&
    leadM - clearFromM <= NO_DROP_CARRIED_MOST_METRES &&
    (state.clearSinceMs === null || state.clearCarried);
  const opening = pullingAway >= NO_DROP_BREAK_OPENING_MPS && !clearCarried;
  // Clear for the dwell and not riding away from the line, or carried clear of it: they are its front.
  const settled = (dwelt && pullingAway <= 0) || clearCarried;
  const broke =
    state.standing !== 'off-the-front' &&
    dwelt &&
    opening &&
    leadM - clearFromM >= NO_DROP_BREAK_AWAY_METRES;
  // Off the front from the break until they are behind the line's last bot
  // again, or have been behind its front bot for the caught dwell (#3593):
  // the line has them back, and they take the seat the road gives them.
  const lastBot = [...rotation.order].reverse().find((id) => id !== riderId);
  const firstBot = rotation.order.find((id) => id !== riderId);
  const caught =
    state.standing === 'off-the-front' &&
    firstBot !== undefined &&
    rider.distanceM < at(firstBot).distanceM;
  const caughtSinceMs = caught ? (state.caughtSinceMs ?? view.atMs) : null;
  const stillAway =
    state.standing === 'off-the-front' &&
    lastBot !== undefined &&
    rider.distanceM > at(lastBot).distanceM &&
    !(caughtSinceMs !== null && view.atMs - caughtSinceMs >= NO_DROP_CAUGHT_DWELL_MS);

  /**
   * The last bot of the line that holds together, from the front back: each
   * inside the draft's reach of the one ahead. A dropped rider is measured
   * from it, not from a bot that was on their own wheel when they were
   * dropped and is now riding back up to the line (#3420).
   */
  const lineTail = (line: readonly string[]): string => {
    let end = 0;
    while (
      end + 1 < line.length &&
      groupWheelGapM(at(line[end] as string).distanceM, at(line[end + 1] as string).distanceM) <=
        NO_DROP_REACH_METRES
    ) {
      end += 1;
    }
    return line[end] as string;
  };

  let order = rotation.order;
  let aside = rotation.aside;
  if (broke) {
    // A real break gives up the seat, once, or the place aside: to the back.
    order = [...order.filter((id) => id !== riderId), riderId];
    if (aside === riderId) aside = null;
  } else if (
    seat > 0 &&
    (!clear || settled) &&
    state.standing === 'with' &&
    state.hold === null &&
    state.behindM <= ROTATION_WHEEL_BAND_METRES &&
    (rotation.phase === 'steady' || rotation.phase === 'changing' || rotation.phase === 'latching')
  ) {
    // The seat follows the road: past the member ahead, the rider takes its
    // seat, and past the front they have the front and their pull begins. Only
    // for a rider on a wheel at the last window in a rotating line: not one
    // the line waits or regroups for, who is behind it and coming back.
    let moved = seat;
    const seats = [...order];
    // A member that came through them (#3499) and is still coming past keeps
    // the front: the hand-over completes, and the rider is not put back on
    // the front a window after it began (the rotation's `comingPast`).
    const throughId = rotation.pull?.comingPast === riderId ? rotation.pull.by : null;
    while (
      moved > 0 &&
      seats[moved - 1] !== throughId &&
      rider.distanceM > at(seats[moved - 1] as string).distanceM + NO_DROP_PASS_METRES
    ) {
      seats[moved] = seats[moved - 1] as string;
      seats[moved - 1] = riderId;
      moved -= 1;
    }
    if (moved !== seat) order = seats;
  }

  const drop = view.drop === true;

  // Where the rider stands, from the last bot of the line ahead of them, the
  // sweep not counted. Aside, the whole line is ahead of where they rejoin.
  // On a drop ride, from the last of those still up the road from them: a bot
  // that was behind them and is going round them is not yet ahead (§6).
  const seatNow = order.indexOf(riderId);
  const ahead = seatNow < 0 ? order : order.slice(0, seatNow);
  const last = ahead[ahead.length - 1];
  const sweeper = ahead.length > 1 ? (last as string) : null;
  // #3543: a sweep let go while it is still up the road of the bot ahead of
  // it in the order is on its way back to its seat, and is not yet the line's
  // tail. Measured from it the window after the release, a rider on the
  // line's last wheel was off the back, so the sweep was sent again, and the
  // two flipped every window until it was back. So where the last bot ahead
  // is up the road of the one ahead of it, the rider is measured from the
  // nearest of those ahead that is still up the road of them (#4059: a rider
  // just past that bot was measured from the sweep again, and flipped).
  // ⚠️ Deliberately general: ANY tail out of road order, not only a sweep
  // with a release behind it. Inside the wheel band the two are under a wheel
  // gap apart, so the nearer one moves `behindM` by less than that, and
  // `broke`, `stillAway` and `caught` do not read the tail. Narrowed to the
  // sweep's history, the flip comes back the window after any release.
  const beforeSweeper = ahead[ahead.length - 2];
  const outOfOrder =
    sweeper !== null &&
    beforeSweeper !== undefined &&
    at(sweeper).distanceM > at(beforeSweeper).distanceM;
  let nearestAhead: string | undefined;
  if (outOfOrder) {
    for (const id of ahead) {
      const atM = at(id).distanceM;
      if (atM < rider.distanceM) continue;
      if (nearestAhead === undefined || atM < at(nearestAhead).distanceM) nearestAhead = id;
    }
    // #4061: past every bot ahead but the one out of order, and off its wheel,
    // the rider has passed the line, and that bot is up the road of it, not
    // its tail. Measured from it they were behind, the sweep was sent, and
    // with it sweeping they were measured from the bot before it, behind
    // them, and with the line again: a flip every window. So they are
    // measured from that bot now too, as the sweep would have it. Inside the
    // wheel band of it they are with the line either way, and keep the gap
    // they have to it, which a regroup's speed is asked from.
    if (
      sweeper !== null &&
      groupWheelGapM(at(sweeper).distanceM, rider.distanceM) > NO_DROP_GAPPED_METRES &&
      ahead.every((id) => id === sweeper || at(id).distanceM < rider.distanceM)
    ) {
      nearestAhead = beforeSweeper;
    }
  }
  let standing: RiderStanding = 'with';
  let behindM = 0;
  if (last !== undefined || broke || stillAway) {
    if (broke || stillAway) {
      standing = 'off-the-front';
    } else if (last !== undefined) {
      const upTheRoad = ahead.filter((id) => at(id).distanceM >= rider.distanceM);
      const tail =
        state.standing === 'dropped'
          ? lineTail(ahead.filter((id) => id !== state.sweep))
          : drop
            ? (upTheRoad[upTheRoad.length - 1] ?? last)
            : sweeper !== null && state.sweep === sweeper
              ? (ahead[ahead.length - 2] as string)
              : outOfOrder
                ? (nearestAhead ?? last)
                : last;
      // Open road between the wheels (#3633): nought for a wheel overlapped or passed.
      behindM = Math.max(0, groupWheelGapM(at(tail).distanceM, rider.distanceM));
      standing =
        behindM > NO_DROP_REACH_METRES
          ? 'off-the-back'
          : behindM > NO_DROP_GAPPED_METRES
            ? 'gapped'
            : 'with';
    }
  }
  // A drop ride (#3420, §6): a rider off the wheel gives up their seat, so the
  // bots behind go round; one warning beyond the reach, then dropped and out
  // of the order; back on the last wheel, back on the end of it. Dropped
  // holds whatever rules the window rides, until the rider is on that wheel.
  if (
    drop &&
    (standing === 'gapped' || standing === 'off-the-back') &&
    seatNow >= 0 &&
    seatNow < order.length - 1
  ) {
    order = [...order.filter((id) => id !== riderId), riderId];
  }
  let warningEndsAtMs: number | null = null;
  if (state.standing === 'dropped') {
    // A bot aside and up the road from them latches on first: the rider joins behind it.
    const latchingAhead = aside !== null && at(aside).distanceM > rider.distanceM;
    // Inside the reach while the line regroups for them (#3421), they are back on too.
    const regrouped = state.hold === 'regrouping' && !drop && standing === 'gapped';
    if ((standing === 'with' || regrouped) && !latchingAhead) order = [...order, riderId];
    else standing = 'dropped';
  } else if (drop && standing === 'off-the-back') {
    warningEndsAtMs = state.warningEndsAtMs ?? view.atMs + GROUP_DROP_WARNING_MS;
    if (view.atMs >= warningEndsAtMs) {
      standing = 'dropped';
      warningEndsAtMs = null;
      order = order.filter((id) => id !== riderId);
      if (aside === riderId) aside = null;
    }
  }

  const behind = standing === 'gapped' || standing === 'off-the-back' || standing === 'dropped';
  const sweep = behind && !drop ? sweeper : null;

  // The sweep's tow (§2, #3498): offered to a rider on its wheel, inside the
  // wheel band, no slower than it, and within the tow's share of the line's
  // own speed, unless one they did not hold was under the rest; held while
  // they stay on that wheel and the line rides on; one they drop out of rests.
  const onTheWheel =
    sweep !== null &&
    at(sweep).distanceM > rider.distanceM &&
    groupWheelGapM(at(sweep).distanceM, rider.distanceM) <= ROTATION_WHEEL_BAND_METRES;
  const resting = state.towRestUntilMs !== null && view.atMs < state.towRestUntilMs;
  const tail = ahead[ahead.length - 2];
  const offered =
    sweep !== null &&
    tail !== undefined &&
    !resting &&
    rider.speedMps >= at(sweep).speedMps &&
    rider.speedMps >= at(tail).speedMps * (1 - NO_DROP_SWEEP_TOW_SHARE);
  // Never while the line holds for them: it is coming back to them already.
  // A soft wait apart (#3593): that line only eases, and rides on.
  const towing = onTheWheel && (state.hold === null || state.softWait) && (state.towing || offered);
  // The rest follows only a tow the rider dropped out of: off the sweep's
  // wheel with a sweep still to tow them. Not one that brought them back to
  // the line (no sweep), nor one a hold ended while they were on the wheel.
  const towRestUntilMs =
    state.towing && !towing && sweep !== null && !onTheWheel
      ? view.atMs + NO_DROP_SWEEP_TOW_REST_MS
      : resting
        ? state.towRestUntilMs
        : null;

  // Whether the line holds for the rider: never on a drop ride (§3).
  const overTheTop = pacerTerrainAt(view.course, frontM) === 'over-the-top';
  const beyond = standing === 'off-the-back' || standing === 'dropped';
  const offWheel = behindM > NO_DROP_GAPPED_METRES;
  // Lost the wheel: past the wait's distance at once; inside it, only a gap
  // that has kept opening, window after window, for the wait's time. A steady
  // gap, or one that is closing, is left alone (the owner's ruling of 2026-12-01).
  const lost = !drop && standing !== 'off-the-front' && behindM > NO_DROP_WAIT_METRES;
  const gapOpening =
    !drop &&
    offWheel &&
    standing !== 'off-the-front' &&
    behindM - state.behindM > (NO_DROP_OPENING_MPS * ROTATION_WINDOW_MS) / 1_000;
  const openingSinceMs = gapOpening
    ? (state.openingSinceMs ?? view.atMs - ROTATION_WINDOW_MS)
    : null;
  const slipping =
    openingSinceMs !== null && view.atMs - openingSinceMs >= NO_DROP_WAIT_OPENING_MS && !lost;
  const stopped = view.riderStopped && standing !== 'off-the-front';
  // A wait ends once the rider has been back inside the wheel band for the
  // release time, and is riding; one that began inside the wait's distance
  // (a soft wait) also once the gap has not opened for its own release time.
  const waited = state.hold === 'waiting' && standing !== 'off-the-front';
  const backSinceMs = waited && !offWheel ? (state.backSinceMs ?? view.atMs) : null;
  const back = backSinceMs !== null && view.atMs - backSinceMs >= NO_DROP_RELEASE_MS;
  // Or the rider is keeping a distance of their own inside the wait's
  // distance (#3444): in a soft wait, a gap that has not opened for its
  // release time; in any other, where the line rides under their speed, one
  // that has not closed for the kept time. Such a rider rides the line's own
  // speed, and a line that went on slowing for them stood still with them.
  const gapClosing = state.behindM - behindM > (NO_DROP_OPENING_MPS * ROTATION_WINDOW_MS) / 1_000;
  const keeping =
    waited && offWheel && !lost && !stopped && (state.softWait ? !gapOpening : !gapClosing);
  const steadySinceMs = keeping ? (state.steadySinceMs ?? view.atMs) : null;
  const steadied =
    steadySinceMs !== null &&
    view.atMs - steadySinceMs >=
      (state.softWait ? NO_DROP_SOFT_RELEASE_MS : NO_DROP_KEPT_RELEASE_MS);
  const waits = beyond || lost || slipping || stopped || (waited && !back && !steadied);
  let hold: NoDropHold | null;
  let insideSinceMs: number | null = null;
  if (drop) {
    hold = null;
  } else if (state.hold === 'regrouping') {
    insideSinceMs = beyond ? null : (state.insideSinceMs ?? view.atMs);
    if (insideSinceMs !== null && view.atMs - insideSinceMs >= NO_DROP_SETTLE_MS) {
      hold = waits ? 'waiting' : null;
      insideSinceMs = null;
    } else {
      hold = 'regrouping';
    }
  } else if (overTheTop && !state.overTheTop && behind) {
    hold = 'regrouping';
    insideSinceMs = beyond ? null : view.atMs;
  } else {
    hold = waits ? 'waiting' : null;
  }
  const holdSinceMs = hold === null ? null : state.hold === null ? view.atMs : state.holdSinceMs;
  // When the last hold that counted as a loss (§5) ended: the next reads it.
  const waitEndedMs =
    state.hold !== null && hold === null && state.lossCounts ? view.atMs : state.waitEndedMs;
  // Soft from its first window to its last, unless it is ever more than that.
  const softWait =
    hold === 'waiting' &&
    (state.hold === 'waiting' ? state.softWait : state.hold === null) &&
    !beyond &&
    !lost &&
    !stopped;

  // Setting off (#3593): from the ride's start, and from a stop. With the
  // rider on the wheel the line is asked its pace; as they come off it, less,
  // down to their own speed a metre inside the wheel band and beyond. So
  // it builds as they do. It ends once they are at the line's pace, past the
  // wait's distance (a real wait), or at its longest. Never for a rider
  // away, nor for one aside after a pull, who has the line to latch onto as
  // they always have. A drop ride has the one from the ride's start (the
  // owner's decision of 2026-12-01: the group leaves with the rider), and its
  // rules are the ride's from the window it ends (§6).
  let setOffSinceMs: number | null = null;
  let setOffMps: number | null = null;
  if (standing !== 'off-the-front' && seatNow >= 0) {
    if (view.riderStopped) {
      // A drop ride waits for nobody who stops (§6), but it does not leave
      // before the rider has: until they first ride, its set-off has not
      // begun. Once they have ridden in it, a stop ends it, and the line
      // rides on: it is not stood with a second time.
      if (!drop) {
        setOffSinceMs = view.atMs;
      } else if (state.setOffSinceMs !== null && !state.setOffRidden) {
        setOffSinceMs = view.atMs;
        setOffMps = Math.min(cruiseMps, rider.speedMps);
      }
    } else if (
      state.setOffSinceMs !== null &&
      !lost &&
      !beyond &&
      view.atMs - state.setOffSinceMs < NO_DROP_SET_OFF_BUILD_MS
    ) {
      if (rider.speedMps < cruiseMps - NO_DROP_SET_OFF_REACHED_MPS) {
        const off = Math.min(
          1,
          Math.max(0, behindM - NO_DROP_SET_OFF_WHEEL_METRES) /
            (NO_DROP_SET_OFF_OWN_SPEED_METRES - NO_DROP_SET_OFF_WHEEL_METRES),
        );
        // And never less than builds to the pace over the set-off's time.
        const built = (view.atMs - state.setOffSinceMs) / NO_DROP_SET_OFF_BUILD_MS;
        setOffSinceMs = state.setOffSinceMs;
        setOffMps = Math.max(cruiseMps - (cruiseMps - rider.speedMps) * off, cruiseMps * built);
      }
    }
  }
  // Whether the rider has ridden in the set-off that is running (§6).
  const setOffRidden = setOffSinceMs !== null && !view.riderStopped;
  // Told of (`noDropWaitTold`): a regroup, a stop, and a wait that is or has
  // been past the wait's distance. A soft wait is silent, and so is the line
  // setting off with a rider who rides again.
  const told =
    hold === 'regrouping' ||
    (hold === 'waiting' && (stopped || lost || beyond || (state.told && setOffMps === null)));

  // The cruise share and the climbing share (§5). A stop is not a loss, nor
  // is setting off from one (#3405, #3593), and a plan that asks no speed
  // has no share to take. A drop ride remembers none.
  // A hold that ran in a set-off is the set-off's too: a rider still getting
  // up to speed has lost no wheel.
  const restarting =
    hold !== null && (view.riderStopped || state.restarting || setOffSinceMs !== null);
  let paceShare = state.paceShare;
  let climbShare = state.climbShare;
  // Since when the rider has been in a seat behind a wheel with no hold; kept
  // while they slip off it, and lost on the front, aside, away or in a hold.
  const wheelSinceMs =
    hold !== null
      ? null
      : standing === 'with' && seatNow > 0
        ? (state.wheelSinceMs ?? view.atMs)
        : standing === 'gapped'
          ? state.wheelSinceMs
          : null;
  // A wheel they had held is one they can lose: a rider the line came past,
  // or who had just been regrouped for, has not shown what they hold.
  const hadTheWheel =
    state.wheelSinceMs !== null && view.atMs - state.wheelSinceMs >= NO_DROP_WHEEL_HELD_MS;
  // And one who loses it again within the repeat time of the last loss
  // cannot hold the pace: the second loss counts with no wheel held between.
  const again =
    state.waitEndedMs !== null && view.atMs - state.waitEndedMs <= NO_DROP_PACE_REPEAT_MS;
  // Whether this wait is a loss of the wheel, and whether it repeats one:
  // decided as it begins. A hold that regroups over a crest is neither.
  const lossCounts =
    hold === 'waiting' && (state.hold === null ? hadTheWheel || again : state.lossCounts);
  const lossRepeats = hold === 'waiting' && (state.hold === null ? again : state.lossRepeats);
  // One cut a hold at most, and none for a hold that has regrouped over a
  // crest: losing the wheel on a climb says nothing of the level road.
  let cutThisHold = hold !== null && (state.cutThisHold || hold === 'regrouping');
  if (!drop && !view.riderStopped && !restarting && setOffMps === null && planMps > 0) {
    const heldForMs = holdSinceMs === null ? 0 : view.atMs - holdSinceMs;
    const long = heldForMs >= NO_DROP_PACE_REAL_LOSS_MS;
    const riderRoadM = Math.max(0, rider.distanceM);
    const riderGrade: number = gradeAt(view.course, riderRoadM);
    if (hold === 'waiting' && !cutThisHold) {
      if (riderGrade > NO_DROP_FLAT_GRADE_PERCENT) {
        // On a climb the rider's own speed is what they can hold there: the
        // draft is worth little at climbing speed.
        if (long && view.riderPlanSpeedMps > 0) {
          climbShare = Math.min(climbShare ?? 1, rider.speedMps / view.riderPlanSpeedMps);
          cutThisHold = true;
        }
      } else if (lossCounts && (!softWait || (lossRepeats && long))) {
        // A real loss: a wait past the wait's distance for a rider who had
        // the wheel or is losing it again, or a soft wait that repeats one
        // and has run its time. It cuts the cruise share only on level
        // road, from behind the rider to the front.
        let level = true;
        for (
          let roadM = Math.max(0, riderRoadM - NO_DROP_FLAT_BEHIND_METRES);
          level && roadM <= frontM;
          roadM += NO_DROP_FLAT_STEP_METRES
        ) {
          const grade: number = gradeAt(view.course, roadM);
          if (grade > NO_DROP_FLAT_GRADE_PERCENT || grade < -NO_DROP_FLAT_GRADE_PERCENT) {
            level = false;
          }
        }
        // A wait that has stayed soft cuts no lower than a soft wait itself
        // slows the line.
        const share = paceShare ?? 1;
        const stepped = share * (1 - NO_DROP_PACE_CUT);
        const least = softWait ? 1 - NO_DROP_SOFT_EASE_SHARE : 0;
        if (level) paceShare = Math.min(share, Math.max(least, stepped));
        cutThisHold = true;
      }
    } else if (hold === null && standing === 'with') {
      // With the line at its pace: each comes back, to 1.
      const rise = (NO_DROP_PACE_RISE_PER_MINUTE * ROTATION_WINDOW_MS) / 60_000;
      if (riderGrade > NO_DROP_FLAT_GRADE_PERCENT) {
        // Only close on the wheel: at climbing speed the draft holds nobody
        // on, and a share that crept up for a rider a few metres back rode
        // them off it again and again.
        if (climbShare !== null && behindM <= NO_DROP_CLIMB_RISE_METRES) {
          climbShare = Math.min(1, climbShare + rise);
        }
      } else if (paceShare !== null) {
        paceShare = Math.min(1, paceShare + rise);
      }
    } else if (
      hold === null &&
      standing === 'gapped' &&
      climbShare !== null &&
      riderGrade > NO_DROP_FLAT_GRADE_PERCENT
    ) {
      // A climbing share already read goes as it comes back, for a rider off
      // the wheel on the climb (#3593): read at the climb's foot, where the
      // line now carries its speed and the hill is still taking the rider's,
      // it was a little over what they hold, and the line it paced rode
      // slowly away from them for the length of the climb.
      // No lower than a soft wait's ease under the rider's own speed over
      // the plan's where they are, which is what the share is a reading of:
      // under their speed so that they come back, and by no more than that.
      const least =
        view.riderPlanSpeedMps > 0
          ? (rider.speedMps / view.riderPlanSpeedMps) * (1 - NO_DROP_SOFT_EASE_SHARE)
          : climbShare;
      climbShare = Math.max(
        Math.min(climbShare, least),
        climbShare - (NO_DROP_PACE_RISE_PER_MINUTE * ROTATION_WINDOW_MS) / 60_000,
      );
    }
  }

  // How fast the line rides where that is under the plan's speed (§4, §5).
  // Paced: its pace, and for a rider on the front never under their own
  // speed (a share cut for them on an earlier climb is not what they are
  // riding now, and a line asked less was ridden away from; #3593). Setting
  // off: no more than keeps it on the rider. Held: under the rider's own speed by
  // their gap over the full-ease time, and for a soft wait no more than the
  // soft share under its pace. No floor otherwise. Never for a rider off the front.
  let asked = planMps;
  if (drop) {
    // A drop ride is asked its plan, and at its start no more than keeps it on the rider.
    if (setOffMps !== null) asked = setOffMps;
  } else if (standing !== 'off-the-front') {
    asked = seatNow === 0 ? Math.max(cruiseMps, Math.min(planMps, rider.speedMps)) : cruiseMps;
    // Setting off inside the wheel band the hold asks nothing of its own: the
    // set-off has the line on the rider already. Off it, a held line still
    // comes back to them, under their speed.
    if (setOffMps !== null) asked = setOffMps;
    if (hold !== null && (setOffMps === null || offWheel)) {
      const whole = rider.speedMps * NO_DROP_FULL_EASE_SECONDS;
      const gapShare = behindM >= whole ? 1 : behindM / whole;
      const heldMps = rider.speedMps * (1 - gapShare);
      asked = Math.min(
        asked,
        softWait ? Math.max(heldMps, cruiseMps * (1 - NO_DROP_SOFT_EASE_SHARE)) : heldMps,
      );
    }
  }
  const easedSpeedMps = hold !== null || asked < planMps ? asked : null;

  // The line's phase follows the hold. A change that was the dropped rider's ends.
  const wasHeld = rotation.phase === 'waiting' || rotation.phase === 'regrouping';
  const phase: LinePhase =
    hold ??
    (wasHeld
      ? aside === null
        ? 'steady'
        : 'changing'
      : aside !== rotation.aside
        ? 'steady'
        : rotation.phase);
  const line =
    order === rotation.order && phase === rotation.phase && aside === rotation.aside
      ? rotation
      : { ...rotation, order, phase, aside };

  return {
    state: {
      nextWindowAtMs,
      hold,
      standing,
      sweep,
      towing,
      towRestUntilMs,
      easedSpeedMps,
      paceShare,
      climbShare,
      behindM,
      riderSpeedMps: rider.speedMps,
      openingSinceMs,
      wheelSinceMs,
      backSinceMs,
      steadySinceMs,
      holdSinceMs,
      waitEndedMs,
      lossCounts,
      lossRepeats,
      softWait,
      cutThisHold,
      restarting,
      setOffSinceMs,
      setOffRidden,
      told,
      insideSinceMs,
      // Seen only on a window with the no-drop rules, so a soft drop's regroup
      // begins on the first of them over the crest (#3421).
      overTheTop: drop ? false : overTheTop,
      warningEndsAtMs,
      clearSinceMs,
      clearFromM,
      clearCarried,
      liftingSinceMs,
      liftedAtMs,
      caughtSinceMs,
    },
    rotation: line,
  };
}
