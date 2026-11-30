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
 * | `off-the-front` | on a real break (below), and from then until they are behind the line's last bot again |
 * | `with` | anything else, a rider on the front included |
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
 * by more than a bike length and the wheel band
 * ({@link NO_DROP_BREAK_CLEAR_METRES}) for {@link NO_DROP_BREAK_DWELL_MS}, is
 * {@link NO_DROP_BREAK_AWAY_METRES} further clear than when they were first
 * clear, and is still riding away from the nearest bot by
 * {@link NO_DROP_BREAK_OPENING_MPS}. They move to the back of the order, so
 * the bots that were behind them close up on a bot's wheel and none follows
 * them up the road (ADR 0101 Q11), and they stay `off-the-front`, taking no
 * seat, until they are behind the line's last bot again. That is the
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
 * rider.
 *
 * **The sweep tows a rider on its wheel** (#3498, the owner's ruling of
 * 2026-11-30). A rider inside the wheel band behind it, no slower than it,
 * and within {@link NO_DROP_SWEEP_TOW_SHARE} of the line's speed is taken
 * back up to the line, that share over their own speed and never past the
 * wheel of the bot ahead of it. Sitting at the rider's speed while the rider
 * sat on its wheel, the two held each other's speed, went down together,
 * and the line rode away to the reach. Not while the line holds for them,
 * which is coming back to them already. One who drops out of the band ends
 * the tow, and is offered no other for {@link NO_DROP_SWEEP_TOW_REST_MS}.
 *
 * ## 3. Whether the line holds for the rider ({@link NoDropHold})
 *
 * | Hold | Begins | Ends |
 * |---|---|---|
 * | `waiting` | the rider is `off-the-back`, or has stopped (below) | the rider is back on a wheel (`with`) and riding |
 * | `regrouping` | the front comes over the top of a climb with the rider `gapped` or `off-the-back` | the rider has been inside the reach for {@link NO_DROP_SETTLE_MS} |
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
 * `rider's speed × (1 − share)`, never above the plan's speed, where the
 * share grows with the rider's time gap to the line and is whole at
 * {@link NO_DROP_FULL_EASE_SECONDS}. **There is no floor**: a rider at a
 * crawl has a crawling group, and a stopped rider a stopped one. Under the
 * rider's own speed whenever they are behind, so they come back. Unlike the
 * pacer's 20 % (`pacer/device-rule.ts`, ADR 0083 D-1.3), which is unchanged
 * for the pacer.
 *
 * ## 5. The rider's pace, remembered: no ride-away-and-wait cycle
 *
 * The owner's ruling of 2026-11-27 (ADR 0101's Amendments): *after the first
 * wait, the group slows to the rider's sustained pace, so the rider stays on
 * a wheel.* Without it a line released from a wait rode away at the plan's
 * pace and waited again, for the whole ride.
 *
 * {@link NoDropState.paceShare} is what the rider can hold, as a share of the
 * plan's speed. It is **seeded by the first wait** (or regroup) with the
 * speed of a rider who is riding, against the plan's speed where they are
 * ({@link NoDropView.riderPlanSpeedMps}), and not by a regroup for a rider
 * keeping a distance of their own (below). From then on the line is asked
 * `plan's speed × pace × (1 + margin) × (1 − give)`, never above the plan's:
 *
 * - the margin ({@link NO_DROP_PACE_MARGIN}) keeps the line a touch ahead of
 *   the pace;
 * - the give grows with how far off the wheel the rider is, whole at
 *   {@link NO_DROP_PACE_GAP_SECONDS} of their own speed (and never nearer
 *   than {@link NO_DROP_GAPPED_METRES}), so the line comes back to a rider
 *   who is slipping off long before the reach. For a rider at a distance of
 *   their own with the plan's pace (below), it grows with how far they are
 *   behind that distance instead, and is never whole nearer than that
 *   distance again (#3444);
 * - **while the line holds, there is no give** (#3415): a held line rides §4's
 *   ease, never above `plan's speed × pace × (1 + margin)`. A wait begins
 *   beyond the reach, where the give is always whole, so with it every wait
 *   after its first window was asked for nothing: the line stood still on the
 *   road while the rider rode back to it, and the rider rolled through it.
 *
 * **How the pace moves.** A rider with the line rides the line's own speed,
 * so their speed says nothing of what they can hold, and a mean fed on it
 * feeds on itself: at 2 m behind the wheel the line was asked a quarter of a
 * metre a second within five minutes. So, once a decision window:
 *
 * | The rider | The pace |
 * |---|---|
 * | with the line, which is eased, and keeping their gap (its mean over {@link NO_DROP_PACE_SECONDS} is no more than {@link NO_DROP_PACE_SLIP_METRES} over its mean over {@link NO_DROP_PACE_MEMORY_SECONDS}) | rises, by the margin over {@link NO_DROP_PACE_SECONDS} |
 * | with the line, which is eased, and losing ground (a sustained loss: more than that) | comes down, {@link NO_DROP_PACE_SLIP_STEP} times as fast |
 * | with the line at the plan's speed | stays |
 * | `gapped` at a distance of their own (the gap's mean over {@link NO_DROP_PACE_MEMORY_SECONDS} past {@link NO_DROP_GAPPED_METRES}) and keeping it | as with the line: rises while it is eased, and stays at the plan's speed |
 * | `gapped` at a distance of their own and losing ground, with a pace of at least {@link NO_DROP_PACE_AT_PLAN} | comes down as with the line, and no lower than that |
 * | any other `gapped` rider | follows their own speed, a running mean over {@link NO_DROP_PACE_SECONDS} |
 * | the line holds | stays (#3444): it is riding under their own speed for them |
 * | on the front, or aside after a pull | stays (#3498): there is no wheel to keep, and a line that follows them is not their pace |
 *
 * **A distance of their own (#3444).** Many riders follow well back from a
 * wheel. One who keeps a steady 6 m or 12 m rides the line's own speed just
 * as one on the wheel does, and a pace that followed it, with a give for the
 * whole of that gap, brought the line to a standstill. A rider who is gapped
 * because they cannot hold the line does not keep a distance: their gap
 * grows and the line comes back to them, as before, so their two-minute mean
 * stays inside the wheel band and the old rows hold for them.
 *
 * So **it recovers toward the plan for as long as the rider keeps up**, at any
 * steady gap inside the reach, and rides the plan again once they hold it. It
 * may pass 1, to {@link NO_DROP_PACE_MOST}: a rider who follows well back,
 * where the line gives speed away, still gets the plan's speed.
 *
 * A rider who has stopped does not move the pace: a stop is not a pace. A
 * one-off gap still ends in a wait or a regroup, as above.
 *
 * **Nor is a standing start** (#3405). A hold that the rider stopped in
 * ({@link NoDropState.restarting}) neither seeds the pace nor moves it until
 * it ends, with the rider back on a wheel and riding. Seeded from a rider
 * setting off from rest, the pace began near nought, and as it rises by a
 * share of itself the line crawled for most of half an hour after a stop on
 * a climb, with a rider who held the wheel all the while. A rider who then
 * cannot hold the line's speed comes off it, and the wait that follows seeds
 * the pace with what they ride.
 *
 * ## 6. A drop ride: one warning, then `dropped` (#3420)
 *
 * {@link NoDropView.drop} is the caller's word that a drop ride's rules apply
 * (`drop.ts`). The rider's standing is measured as above, and then:
 *
 * - **No hold, no sweep, no pace.** The line never waits or regroups, no bot
 *   goes back, and the line is never eased: it rides the plan. A rider who
 *   stops is not waited for either.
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

import { BOT_TACTIC_WHEEL_GAP_METRES } from '../lap-race/tactics';
import { GROUP_DROP_WARNING_MS } from './drop';
import { pacerTerrainAt } from '../pacer/terrain-rule';
import type { RouteProfile } from '../route/profile';
import { GroupRideError } from './errors';
import { unknownValue, type LinePhase, type RiderRole } from './roles';
import {
  ROTATION_RIDER_WHEEL_BAND_METRES,
  ROTATION_WHEEL_BAND_METRES,
  ROTATION_WINDOW_MS,
  type MemberView,
  type RotationState,
} from './rotation';

/**
 * The draft's reach, odometer metres: **30**. `@onyourleft/physics`
 * §`DRAFT_REACH_METRES`, which this package cannot import;
 * `packages/physics/src/group-no-drop.test.ts` holds the two equal.
 */
export const NO_DROP_REACH_METRES = 30;

/**
 * A rider this far off the wheel, odometer metres, is `gapped`: **5 m**, the
 * rotation's own band for a rider on a wheel (`ROTATION_RIDER_WHEEL_BAND_METRES`).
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
 * The time constant of the rider's remembered pace, seconds: **20 s**. Each
 * 1 s decision moves it a twentieth of its step: of the way to the speed of
 * a rider off the wheel, or of the margin for one with the line.
 */
export const NO_DROP_PACE_SECONDS = 20;

/**
 * How much faster than the rider the sweep tows a rider on its wheel back up
 * to the line, as a share of their speed: **5 %**, the paced line's own
 * margin ({@link NO_DROP_PACE_MARGIN}) (#3498, the owner's ruling of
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

/** A paced line rides this share above the rider's remembered pace: **5 %**. */
export const NO_DROP_PACE_MARGIN = 0.05;

/**
 * A paced line gives all of its speed back to a rider this far off the wheel,
 * in seconds of the rider's own speed: **2 s**, and at least
 * {@link NO_DROP_GAPPED_METRES}. Under it, in proportion.
 */
export const NO_DROP_PACE_GAP_SECONDS = 2;

/**
 * The time constant of the long running mean of the rider's gap
 * ({@link NoDropState.longGapM}), seconds: **120**, six times the pace's own.
 * The short mean ({@link NoDropState.shortGapM}) is over
 * {@link NO_DROP_PACE_SECONDS}. A gap that swings out and back within a
 * minute or so moves the long mean hardly at all and the short one by less
 * than its swing, so it is a wander about a steady gap and not a loss.
 */
export const NO_DROP_PACE_MEMORY_SECONDS = 120;

/**
 * A rider with a paced line is losing ground when the short mean of their gap
 * is more than this over its long mean, metres: **0.5 m**. A gap that wanders
 * about a steady value grows in about half the windows, so one window's
 * growth, or a new furthest gap, is not losing ground: a sustained loss is.
 * A gap that keeps growing passes it once it has grown by 0.5 cm a second
 * for long enough: the two means lag it by 20 s and 120 s of its growth.
 */
export const NO_DROP_PACE_SLIP_METRES = 0.5;

/**
 * A rider losing ground brings the remembered pace down this many times as
 * fast as one keeping their gap brings it up: **1.5**. More, and a rider who
 * follows well back never has the line at the plan's speed again; less, and a
 * rider at their limit settles further off the wheel.
 */
export const NO_DROP_PACE_SLIP_STEP = 1.5;

/**
 * The most the remembered pace may be, as a share of the plan's speed: **2**.
 * Over 1 so that a rider who follows well back, where the line gives speed
 * away, still has it at the plan's speed.
 */
export const NO_DROP_PACE_MOST = 2;

/**
 * The remembered pace at which a paced line rides the plan's speed: **1 ÷ 1.05**,
 * the plan's speed less the margin ({@link NO_DROP_PACE_MARGIN}). A rider whose
 * pace is at least this has shown they hold the plan (#3444).
 */
export const NO_DROP_PACE_AT_PLAN = 1 / (1 + NO_DROP_PACE_MARGIN);

/**
 * How far ahead of every bot of the line a rider is clear of it, metres:
 * **2.75**, a bike length (`BIKE_LENGTH_METRES` of the game's pack layout,
 * 1.75 m) and the wheel band (`ROTATION_WHEEL_BAND_METRES`, 1 m), so a rider
 * who only overlaps a bot on the screen is not clear of it (#3498).
 */
export const NO_DROP_BREAK_CLEAR_METRES = 1.75 + ROTATION_WHEEL_BAND_METRES;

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
   * a held line's, or a line paced to the rider. `null` at the plan's speed.
   * No floor.
   */
  readonly easedSpeedMps: number | null;
  /**
   * The rider's remembered pace, as a share of the plan's speed, at most
   * {@link NO_DROP_PACE_MOST}: over 1 where the line gives speed away to a
   * rider who follows well back. `null` until the first wait.
   */
  readonly paceShare: number | null;
  /** How far the rider was behind the line at the last decision, metres; 0 when not behind it. */
  readonly behindM: number;
  /**
   * The running mean of how far the rider has been behind the line over
   * {@link NO_DROP_PACE_SECONDS}, metres, off the wheel too; while the line
   * holds for a rider behind it, the gap itself; unmoved while the rider has
   * no wheel ahead (on the front, or beside the line after a pull).
   */
  readonly shortGapM: number;
  /**
   * The same over {@link NO_DROP_PACE_MEMORY_SECONDS}, metres: so a rider
   * back from a wait settles at their own distance without that reading as a
   * loss, and past {@link NO_DROP_GAPPED_METRES} it is a distance of their own
   * (#3444). A rider is losing
   * ground when {@link shortGapM} is more than
   * {@link NO_DROP_PACE_SLIP_METRES} over it.
   */
  readonly longGapM: number;
  /**
   * Whether the line's hold has had the rider stopped in it: from the window
   * they stop in until the hold ends. While it is so they are setting off
   * from rest, and the pace is not read (#3405). `false` with no hold.
   */
  readonly restarting: boolean;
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
   * The speed the plan asks where the rider is, m/s: what the rider's pace is
   * seeded against (#3444). The line's front may be on another grade.
   */
  readonly riderPlanSpeedMps: number;
  /** The road, for the top of a climb. */
  readonly course: RouteProfile;
  /** Whether the rider has stopped pedalling or has no power reading. The caller's word. */
  readonly riderStopped: boolean;
  /** Whether a drop ride's rules apply in this window (#3420, §6); absent, the no-drop rules. */
  readonly drop?: boolean;
}

/** One step's answer. */
export interface NoDropStep {
  readonly state: NoDropState;
  /** The line after the rule: the rider's seat, and the phase it holds in. */
  readonly rotation: RotationState;
}

/** The rule before the ride's first window. */
export function startNoDrop(atMs: number): NoDropState {
  return {
    nextWindowAtMs: atMs,
    hold: null,
    standing: 'with',
    sweep: null,
    towing: false,
    towRestUntilMs: null,
    easedSpeedMps: null,
    paceShare: null,
    behindM: 0,
    shortGapM: 0,
    longGapM: 0,
    restarting: false,
    insideSinceMs: null,
    overTheTop: false,
    warningEndsAtMs: null,
    clearSinceMs: null,
    clearFromM: 0,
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

/** `mean` a decision window's share of the way to `value`, over `seconds`. */
function meanOf(mean: number, value: number, seconds: number): number {
  return mean + (value - mean) * (ROTATION_WINDOW_MS / (1_000 * seconds));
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
  const opening = pullingAway >= NO_DROP_BREAK_OPENING_MPS;
  // Clear for the dwell and not riding away from the line: they are its front.
  const settled = dwelt && pullingAway <= 0;
  const broke =
    state.standing !== 'off-the-front' &&
    dwelt &&
    opening &&
    leadM - clearFromM >= NO_DROP_BREAK_AWAY_METRES;
  // Off the front from the break until they are behind the line's last bot again.
  const lastBot = [...rotation.order].reverse().find((id) => id !== riderId);
  const stillAway =
    state.standing === 'off-the-front' &&
    lastBot !== undefined &&
    rider.distanceM > at(lastBot).distanceM;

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
      at(line[end] as string).distanceM - at(line[end + 1] as string).distanceM <=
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
              : last;
      behindM = Math.max(0, at(tail).distanceM - rider.distanceM);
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
  const towGap = sweep === null ? null : at(sweep).distanceM - rider.distanceM;
  const onTheWheel = towGap !== null && towGap > 0 && towGap <= ROTATION_WHEEL_BAND_METRES;
  const resting = state.towRestUntilMs !== null && view.atMs < state.towRestUntilMs;
  const tail = ahead[ahead.length - 2];
  const offered =
    sweep !== null &&
    tail !== undefined &&
    !resting &&
    rider.speedMps >= at(sweep).speedMps &&
    rider.speedMps >= at(tail).speedMps * (1 - NO_DROP_SWEEP_TOW_SHARE);
  // Never while the line holds for them: it is coming back to them already.
  const towing = onTheWheel && state.hold === null && (state.towing || offered);
  // The rest follows only a tow the rider dropped out of: off the sweep's
  // wheel with a sweep still to tow them. Not one that brought them back to
  // the line (no sweep), nor one a hold ended while they were on the wheel.
  const towRestUntilMs =
    state.towing && !towing && sweep !== null && !onTheWheel
      ? view.atMs + NO_DROP_SWEEP_TOW_REST_MS
      : resting
        ? state.towRestUntilMs
        : null;

  // Whether the line holds for the rider: never on a drop ride.
  const overTheTop = pacerTerrainAt(view.course, frontM) === 'over-the-top';
  const beyond = standing === 'off-the-back' || standing === 'dropped';
  const waits =
    beyond ||
    (state.hold === 'waiting' && standing === 'gapped') ||
    (view.riderStopped && standing !== 'off-the-front');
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

  // The gap's two running means, gapped included (#3444). They move only
  // while the rider is behind a wheel: on the front, or beside the line after
  // a pull, there is no gap to read. While the line holds for a rider behind
  // it, each is the gap, so coming back is not losing ground. Whether the
  // rider keeps their gap is read before that.
  const behindAWheel = seatNow > 0 || behindM > 0;
  const runShortM = behindAWheel
    ? meanOf(state.shortGapM, behindM, NO_DROP_PACE_SECONDS)
    : state.shortGapM;
  const runLongM = behindAWheel
    ? meanOf(state.longGapM, behindM, NO_DROP_PACE_MEMORY_SECONDS)
    : state.longGapM;
  const keeping = runShortM <= runLongM + NO_DROP_PACE_SLIP_METRES;
  // A rider whose gap's two-minute mean is past the wheel band follows at a
  // distance of their own (#3444).
  const ownDistance = runLongM > NO_DROP_GAPPED_METRES;
  const comingBack = hold !== null && behind;
  const shortGapM = comingBack ? behindM : runShortM;
  const longGapM = comingBack ? behindM : runLongM;

  // The rider's pace, remembered from the first wait on. A stop is not a pace,
  // nor is setting off from one in the hold it began (#3405), and a plan that
  // asks no speed has no share to take. A drop ride remembers none.
  const restarting = hold !== null && (view.riderStopped || state.restarting);
  const planMps = view.groupSpeedMps;
  let paceShare = state.paceShare;
  if (!drop && !view.riderStopped && !restarting && planMps > 0) {
    const step = ROTATION_WINDOW_MS / (1_000 * NO_DROP_PACE_SECONDS);
    const rise = 1 + step * NO_DROP_PACE_MARGIN;
    const slip = 1 - step * NO_DROP_PACE_SLIP_STEP * NO_DROP_PACE_MARGIN;
    if (paceShare === null) {
      // Seeded against the plan's speed where the rider is: over the top of a
      // climb the front is on the descent and the rider is not. Not by a
      // regroup for a rider keeping a distance of their own inside the reach:
      // their speed is the line's own (#3444).
      const atOwnDistance = standing === 'gapped' && ownDistance && keeping;
      if (hold !== null && behind && !atOwnDistance && view.riderPlanSpeedMps > 0) {
        paceShare = Math.min(1, rider.speedMps / view.riderPlanSpeedMps);
      }
    } else if (hold !== null) {
      // A held line leaves it as it is: its rider is riding back to a line
      // set under their own speed, so that speed is the line's doing (#3444).
    } else if (behind && ownDistance && keeping) {
      // Off the wheel at their own distance and keeping it: their speed is
      // the line's own, as it is on a wheel, so it rises as it does there.
      if (state.easedSpeedMps !== null) paceShare = Math.min(NO_DROP_PACE_MOST, paceShare * rise);
    } else if (behind && ownDistance && paceShare >= NO_DROP_PACE_AT_PLAN) {
      // Losing ground at their own distance with the plan's pace: it comes
      // down as on a wheel, and no further than the plan's, which they have
      // shown they hold. One who cannot hold it reaches the reach and waits.
      paceShare = Math.max(NO_DROP_PACE_AT_PLAN, paceShare * slip);
    } else if (behind) {
      // Off the wheel and not at a distance of their own: what they are
      // riding is what they can hold.
      paceShare += (Math.min(1, rider.speedMps / planMps) - paceShare) * step;
    } else if (state.easedSpeedMps !== null && behindAWheel) {
      // With the line while it is eased for them. Their speed is the line's
      // own there, so it says nothing of what they can hold: read whether
      // they keep the gap, over more than one window. Keeping it, the pace
      // rises by its margin; losing ground, it comes down by half as much again.
      paceShare = Math.min(NO_DROP_PACE_MOST, paceShare * (keeping ? rise : slip));
    }
  }

  // How fast the line rides where that is under the plan's speed. Held: under
  // the rider's own speed while they are behind, by a share that grows with
  // their time gap. Paced: a margin over the rider's remembered pace, given
  // back as they come off the wheel, or off their own distance. No floor.
  // Never for a rider off the front.
  let asked = planMps;
  if (standing !== 'off-the-front' && !drop) {
    if (hold !== null) {
      const whole = rider.speedMps * NO_DROP_FULL_EASE_SECONDS;
      const share = behindM >= whole ? 1 : behindM / whole;
      asked = Math.min(asked, rider.speedMps * (1 - share));
    }
    // The pace as it was remembered before this window: the wait that seeds
    // it is ridden as a wait, and so is every window of every hold. A held
    // line gives nothing back, as the hold's ease is already the share of the
    // gap, and only the margin over the pace caps it (#3415).
    //
    // A rider at their own distance with the plan's pace is given speed back
    // for how far they are behind that distance, its two-minute mean, and not
    // for the distance itself (#3444): given for the distance, a rider who
    // follows 12 m back could never have the plan's speed, and at a crawl,
    // where 5 m gives it all, the line stood still for them. Nor is it all
    // given back nearer than that distance again behind it: a rider whose
    // gap wanders out to 15 m and back had the line stop at the far end.
    if (state.paceShare !== null) {
      const own = ownDistance && state.paceShare >= NO_DROP_PACE_AT_PLAN;
      const kept = own
        ? Math.max(BOT_TACTIC_WHEEL_GAP_METRES, longGapM)
        : BOT_TACTIC_WHEEL_GAP_METRES;
      const off = Math.max(0, behindM - kept);
      const whole = Math.max(
        rider.speedMps * NO_DROP_PACE_GAP_SECONDS,
        NO_DROP_GAPPED_METRES,
        own ? kept : 0,
      );
      const give = hold !== null ? 0 : off >= whole ? 1 : off / whole;
      asked = Math.min(asked, planMps * state.paceShare * (1 + NO_DROP_PACE_MARGIN) * (1 - give));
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
      behindM,
      shortGapM,
      longGapM,
      restarting,
      insideSinceMs,
      // Seen only on a window with the no-drop rules, so a soft drop's regroup
      // begins on the first of them over the crest (#3421).
      overTheTop: drop ? false : overTheTop,
      warningEndsAtMs,
      clearSinceMs,
      clearFromM,
    },
    rotation: line,
  };
}
