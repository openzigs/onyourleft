// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A running workout as a picture — #1307: the plan, where the rider is in it,
 * the target the trainer confirmed and what the rider is doing against it.
 *
 * Pure geometry and one sentence, apart from the component that draws them
 * (`WorkoutGraph.tsx`), for `workouts/block-chart.ts`'s reason: what the graph
 * says is a decision worth testing on its own.
 *
 * ## It draws, and nothing else
 *
 * Nothing here writes to a trainer or decides a write. It reads what the Ride
 * screen's workout panel reads — `ride/controller.ts` §`RideWorkoutSnapshot`
 * — and the game is handed the same object (`game/trainer-port.ts`
 * §`runningWorkout`). It needs no instance (ADR 0036 D-3).
 *
 * ## Three lanes, one above another, each with its numbers
 *
 * 1. **The plan** (#3660): every block as a bar, as wide as it is long and as
 *    tall as its target — `block-chart.ts`'s drawing — ridden and to come
 *    alike, each in its zone's colour. Ridden and to come are told apart by
 *    POSITION and SHAPE, not by colour or opacity (SC 1.4.1): a progress rail
 *    under the drawing is filled from the start to now and an outline after
 *    it, and a cased line with a cap stands at now between them. The block
 *    being ridden is outlined. The scale is LABELLED: its top is
 *    {@link planTopShare} — never under {@link CHART_TOP_SHARE}, rounded up to
 *    the next quarter — so the dashed rules at 50 %, 100 % and, where the lane
 *    reaches past it, 150 % are always inside the lane, and each carries its
 *    number ({@link PlanLanePaths.rules}). Under the rail, a time axis
 *    ({@link PlanLanePaths.axis}).
 *
 *    ⚠️ **Cased marks.** Now, its cap and the current block's outline are
 *    `ink` over a wider `surface` stroke of the same path, so whatever zone
 *    fill they cross they touch `surface` on both sides: `ink` on `surface`
 *    is a declared pair, where `ink` on the light zones was not (1.15:1 on
 *    `bandThreshold` in the dark palette).
 * 2. **Heart rate**, only while a heart-rate hold has been running inside the
 *    window: the chosen range as a band between two dashed edges, and heart
 *    rate as a line in it.
 * 3. **The last {@link TRACE_WINDOW_SECONDS} seconds**: the target as shaded
 *    steps and the rider's power as a line over them. A stepped, shaded area
 *    and a thin line are different shapes, again not only different colours.
 *
 * {@link workoutGraphLabels} is the numbers each lane carries beside its
 * drawing — the clock, the target and the power in watts, heart rate and the
 * range in beats per minute — because a picture with no number on it cannot
 * be read against anything.
 *
 * ## The HUD's strip is fewer things, larger
 *
 * {@link workoutStripPaths}: ONE lane, chosen by what is running — heart rate
 * against its range in a heart-rate hold, power against the confirmed target
 * otherwise — a thin bar of how far through the workout the rider is, and one
 * line of text ({@link workoutStripText}). Three lanes in 80 px left a
 * heart-rate band seven pixels tall.
 *
 * ## ⚠️ The target drawn is the one the trainer ACKNOWLEDGED
 *
 * `holdingWatts`, never a target only asked for — `WorkoutPanel.tsx`'s rule
 * for the tone, for the same reason. So a target raised to the trainer's
 * minimum (#1297, #1301) or refused is drawn as what the machine holds:
 *
 * - in the third lane always, because that lane is drawn from nothing else;
 * - in the plan, for the block being ridden: when what the trainer confirmed
 *   is not what the plan asks for now ({@link heldInstead}), the rest of that
 *   block is a DASHED OUTLINE at the height the plan asks and a shaded step
 *   at the height the trainer holds, so the difference is the gap between
 *   two shapes; the sentence and the lane's numbers say both. Every block
 *   still to come stays drawn as the plan asks.
 *
 * ⚠️ **A block already finished is drawn as the plan asked for it**, in its
 * zone's colour. What the trainer held through it is in the third lane for as long
 * as the window reaches back, and nowhere after that: the snapshot keeps
 * {@link TRACE_MAX_SAMPLES} samples and no more.
 *
 * ## ⚠️ ONE source for what the trainer holds, read live
 *
 * {@link heldNow}: the controller's acknowledged target
 * ({@link WorkoutGraphInput.holdingWatts}) while this app has control
 * ({@link WorkoutGraphInput.hasControl}) — the two facts the panel's own
 * "Holding … W." line is written from. EVERY number about the target that
 * the graph writes or says is that one: the lane's caption, the HUD strip's
 * line, the sentence under the graph, the image's name and the two shapes at
 * the now line.
 *
 * ⚠️ Not the newest trace sample. Until #1307's third review the caption and
 * the strip read the sample, and no sample is taken while the ride is
 * paused — so through a pause they went on saying "Target 225 W" with the
 * trainer eased to 50 W — while the plan lane read `holdingWatts` with no
 * regard for control, and after a lost link said the trainer "confirmed
 * instead" a target it was never sent. Two sources for one fact, and each
 * wrong in the state the other was right in. The trace is what is DRAWN in
 * the last two lanes, second by second, and nothing else.
 *
 * The rider's power and heart rate beside the lanes are live in the same
 * way ({@link WorkoutGraphInput.live}).
 *
 * ## In a pause
 *
 * The workout's clock stops, so the last two lanes stop with it: nothing is
 * sampled, and after the pause the lines carry on from where they stopped —
 * the pause itself is not a stretch of the picture. ⚠️ The HUD's strip goes
 * further (#1313, the owner's ruling of 2026-11-05): while paused its lane
 * draws no dashed target, nor a hold's dashed range, and keeps the line
 * already ridden, its bar and its text; all of it is back on resume
 * ({@link WorkoutStripPaths.lane}). What the trainer holds
 * through it (it is eased to its floor) is WRITTEN: the caption and the
 * strip say "Paused" and the target the trainer confirmed, with the power
 * the rider is making now. Nothing is marked as held instead: the plan asks
 * for nothing while its clock is stopped.
 *
 * ## After a threshold test's effort ends early — #3845
 *
 * A stall or *Stop the test* sends the rider straight to the cool-down, on
 * the same clock. The plan lane then reads the cool-down's place on the
 * written timeline ({@link planElapsed}): the caption's block, the block
 * outlined and the now line are the cool-down's, and the rail is filled up
 * to where the effort ended and again from the cool-down's start, never over
 * the steps between ({@link skippedByTest}). The sentence under the graph
 * says why the line has jumped. The clock written beside the line, and the
 * last two lanes, stay on the ride's clock: they are what was ridden.
 *
 * ## Room for a re-plan — #1244
 *
 * {@link WorkoutGraphInput.replaced} is what the plan was before a re-plan
 * changed it, drawn as a dotted outline behind the plan that stands. #1244
 * supplies it: `ride/controller.ts` §`RideWorkoutSnapshot.replaced`, from the
 * moment a move is accepted, so a rider sees both before the block begins.
 *
 * ## No metric trademark
 *
 * Watts, beats per minute and a share of threshold, in those words
 * (`docs/agents/scope-and-ip.md`).
 */

import {
  BAND_COUNT,
  blockChartPaths,
  CHART_HEIGHT,
  CHART_TOP_SHARE,
  CHART_WIDTH,
  FREE_RIDE_DRAWN_SHARE,
  type BlockChartPaths,
  type BlockChartSegment,
} from '../workouts/block-chart';
import { formatDuration } from '../format';
import { durationText } from '../workouts/library';

import { bandLimits } from './band-limits';
import { nowNext, plannedElapsed, stepSentence } from './now-next';
import { ERG_STEP_RAMP_SECONDS } from './session';
import { WORKOUT_COMPLETE } from './workout-done-text';

/** How far back the third lane reaches: five minutes. */
export const TRACE_WINDOW_SECONDS = 300;

/** The most samples a snapshot carries: one a second across the window. */
export const TRACE_MAX_SAMPLES = TRACE_WINDOW_SECONDS;

/** Lane heights, in drawing units: each lane is its own drawing. */
export const PLAN_LANE_HEIGHT = CHART_HEIGHT;
export const HEART_RATE_LANE_HEIGHT = 60;
export const TRACE_LANE_HEIGHT = 100;

/**
 * The plan lane's progress rail, in drawing units: a bar {@link RAIL_HEIGHT}
 * tall and, under it, a tick {@link TICK_LENGTH} long at each step of the time
 * axis. Its own drawing, under the plan's and as wide.
 */
export const RAIL_HEIGHT = 6;
export const TICK_LENGTH = 4;
export const RAIL_DRAWING_HEIGHT = RAIL_HEIGHT + TICK_LENGTH;

/** The plan's scale: its top is rounded UP to a multiple of this share of threshold. */
export const PLAN_SCALE_STEP = 0.25;

/** The shares of threshold a rule is drawn at, where the lane reaches past them. */
export const PLAN_RULE_SHARES = [0.5, 1, 1.5] as const;

/** The most numbers the time axis writes. */
export const AXIS_MAX_LABELS = 8;

/** The most ticks the time axis draws, however long the workout. */
export const AXIS_MAX_TICKS = 2 * AXIS_MAX_LABELS;

/**
 * Past this share of the lane, now's clock is written to the LEFT of the
 * line, so it never runs off the lane's right edge.
 */
export const ELAPSED_FLIP_FRACTION = 0.85;

/**
 * How much of the lane one character of the axis is taken to cover: at the
 * widths the Ride screen lays the plan out at (250–400 px), and where
 * `theme.css` thins the axis out — a lane under 18rem, which is every lane at
 * twice the text size. A number whose extent, so measured, meets now's clock
 * is not written ({@link AxisLabel.crowded}: not written where thinned), so
 * the two never overlap. `rideview.browser.spec.ts` §"#3660" measures that at
 * 1280×800, at 390 px and at twice the text size.
 */
export const AXIS_CHARACTER_SHARE = 0.033;
export const AXIS_CROWDED_CHARACTER_SHARE = 0.064;

/**
 * The most `<path>`s the plan lane draws, its two drawings together, however
 * long the workout — #3660:
 *
 * - the plan's bands and every free ride: {@link BAND_COUNT} + 1;
 * - what a re-plan replaced, and a target held instead's three shapes: 4;
 * - the scale's rules: one per {@link PLAN_RULE_SHARES};
 * - the block being ridden, outlined over its casing: 2;
 * - now and its cap, each over its casing: 4;
 * - the rail's track, its fill, and the axis's ticks as one path: 3.
 */
export const PLAN_LANE_MAX_SHAPES = BAND_COUNT + 1 + 4 + PLAN_RULE_SHARES.length + 2 + 4 + 3;

/**
 * How far in from the top and the bottom of the third lane its scale's two
 * ends are drawn, in drawing units. ⚠️ So that a target of 0 W — an eased
 * workout — is a step with a height and an edge above the lane's own bottom
 * line, not a line drawn on top of it.
 */
export const TRACE_LANE_INSET = 10;

/**
 * How long after a block starts the graph waits before it calls a confirmed
 * target that is not the plan's a different target ({@link heldInstead}).
 * The write for a new block takes about a second to be acknowledged, and for
 * that second the trainer truthfully still holds the block before: that is a
 * write on its way, not a clamp, a refusal or an ease, and it must not wear
 * their mark. `ride/controller.test.ts` §"#1307" crosses a block change with
 * the real controller and reads every tick.
 */
export const HELD_GRACE_SECONDS = 3;

/**
 * How long after a block starts the graph waits before it calls a confirmed
 * target that is not the block's a different target — #4425:
 * {@link HELD_GRACE_SECONDS} after the last step of the ramp a large rise is
 * written as (`session.ts` §`ERG_STEP_RAMP_SECONDS`), which is written on the
 * ramp's last tick. Until then the trainer truthfully holds a step of the
 * ramp: a write on its way, as in the second after any block change, and not
 * a clamp, a refusal or an ease. A ramp that takes longer — ticks far apart,
 * a trainer slow to answer (#4552) — is waited out for as long as it lasts
 * ({@link WorkoutGraphInput.ramping}). ⚠️ Only for the start of a block: a hold
 * stuck on a target ({@link holdMismatchHasLasted}) is still told after
 * {@link HELD_GRACE_SECONDS}, because a hold's own changes are not ramped.
 */
export const BLOCK_START_GRACE_SECONDS = HELD_GRACE_SECONDS + ERG_STEP_RAMP_SECONDS - 1;

/**
 * How far the confirmed target may be from the plan's before the block is
 * drawn at the confirmed height. A trainer confirms whole watts and the plan
 * is a share of threshold, so the two differ by a rounding at the best of
 * times.
 */
export const HELD_TOLERANCE_WATTS = 2;

/**
 * The least the third lane spans, bottom to top: a share of the highest value
 * in it, and a floor in watts for a window with almost nothing in it.
 */
const TRACE_MINIMUM_SPAN_SHARE = 0.4;
const TRACE_MINIMUM_SPAN_WATTS = 40;

/**
 * #3661: the third lane spans at least this many of the current band's
 * widths, so a rider inside the band is seen to be inside it rather than
 * magnified into a wobble. The two floors above still hold beside it.
 */
export const TRACE_MINIMUM_BAND_WIDTHS = 4;

/**
 * #3661: how far past the current target the lane reaches on its short side,
 * as a share of its long side — over a half, so the target stands in the
 * lane's middle third after the breathing room and the rounding.
 */
const TRACE_CENTRE_SHARE = 0.6;

/** The room left beyond the highest and lowest value, as a share of the span. */
const TRACE_BREATHING_SHARE = 0.05;

/** Room around heart rate and its range in the second lane. */
const HEART_RATE_MARGIN_BPM = 5;

/** The now mark's cap: half its width and its height, in drawing units. */
const CAP_HALF_WIDTH = 9;
const CAP_HEIGHT = 16;

/** One second of a running workout, as the graph's second and third lanes read it. */
export interface WorkoutTraceSample {
  /** Seconds into the workout, excluding paused time — the player's clock. */
  readonly at: number;
  /** The target the trainer last acknowledged, in watts; `undefined` when it holds none. */
  readonly target: number | undefined;
  /** The rider's power, or `undefined` when the reading is not live. Never a zero for a dropout. */
  readonly power: number | undefined;
  /** Heart rate, or `undefined` when the reading is not live. */
  readonly heartRate: number | undefined;
  /** The range a running heart-rate hold is keeping to, or `undefined` outside one. */
  readonly range: { readonly low: number; readonly high: number } | undefined;
  /**
   * The target a running heart-rate hold was asking for at this second, in
   * watts — its OWN target, before any stall-rescue relief
   * (`@onyourleft/domain` §`HoldStatus.target`). `undefined` outside a running
   * hold. Beside {@link target} it is how {@link heldInstead} tells a target
   * the hold set from one the trainer holds instead of it.
   */
  readonly asked?: number | undefined;
}

/** What the graph is drawn from: a subset of `RideWorkoutSnapshot`, and assignable from it. */
export interface WorkoutGraphInput {
  readonly elapsedSeconds: number;
  readonly timeline: {
    readonly segments: readonly BlockChartSegment[];
    readonly totalSeconds: number;
  };
  /** What the trainer last confirmed it holds. */
  readonly holdingWatts: number | undefined;
  /** The threshold the workout was started with, which turns a share into watts. */
  readonly thresholdWatts?: number | undefined;
  readonly trace?: readonly WorkoutTraceSample[] | undefined;
  /** What a re-plan replaced, from its boundary on (#1244). @see the module note */
  readonly replaced?: readonly BlockChartSegment[] | undefined;
  /**
   * The heart-rate hold of the block being ridden, as the screens show it
   * (`hold-text.ts` §`WorkoutHold`): `target` is the hold's own, and a
   * `reason` of `ineligible` is a hold that is OFF, riding the plan.
   */
  readonly hold?: { readonly reason: string; readonly target: number } | undefined;
  /** A stall rescue in force — the target is eased. Only its presence is read. */
  readonly rescue?: object | undefined;
  /** `paused` stops the lanes and the marks. @see the module note */
  readonly status?: string | undefined;
  /**
   * Whether this app has control of the trainer now. `false`: nothing is
   * known of what it holds, and {@link heldNow} is `undefined`. Absent — a
   * drawing with no controller behind it — is read as having control.
   */
  readonly hasControl?: boolean | undefined;
  /**
   * Whether the trainer's control client vouches for {@link holdingWatts}
   * now — #1313. `false`, as for no control: {@link heldNow} is `undefined`.
   * It is `false` for the tick after control is taken back, before the next
   * write lands. Absent is read as vouched.
   */
  readonly targetConfirmed?: boolean | undefined;
  /**
   * The rider's power and heart rate now, each `undefined` when not live.
   * Absent — a drawing with no controller behind it — the newest sample's.
   */
  readonly live?:
    { readonly power: number | undefined; readonly heartRate: number | undefined } | undefined;
  /**
   * What the block asks, when the trainer holds that ask raised to its
   * minimum (#1297, #1305) — the session's own word for it, set only once
   * the raise has landed, and true on a ramp too.
   */
  readonly raisedFromWatts?: number | undefined;
  /**
   * What the trainer holds is a step of a ramp up to the block's target, and
   * the ramp is still climbing — #4552 — or the rider has just resumed and it
   * has yet to begin (#4580). `session.ts` §`WorkoutSessionState.ramping`.
   * Absent is read as neither.
   */
  readonly ramping?: boolean | undefined;
  /** No target is being sent for this block: it would be a large raise (#1305). */
  readonly refused?: boolean | undefined;
  /**
   * The threshold test being ridden, where in it the rider is — #3832.
   * `now-next.ts` §`plannedElapsed` reads it, so that after an effort ended
   * early the step and its time left are the cool-down's and not the ramp
   * step the written timeline has at that second. Absent for a workout that
   * is not a test.
   */
  readonly test?: WorkoutTestStage | undefined;
}

/**
 * A threshold test's stage, as the step lookups need it — #3832.
 * `RideTestSnapshot` (`ride/controller.ts`) is one.
 */
export interface WorkoutTestStage {
  readonly stage: 'warm-up' | 'effort' | 'cool-down';
  /** Where the effort ended on the ride's clock: as written, or early. */
  readonly effort?: { readonly endsAt: number } | undefined;
  /** Where the cool-down begins on the WRITTEN timeline: the effort's written end. */
  readonly coolDownStartsAt?: number | undefined;
}

/**
 * The trace with one more sample, bounded: nothing older than the window, and
 * at most {@link TRACE_MAX_SAMPLES}.
 *
 * ⚠️ A sample no later than the last one REPLACES it and everything after it,
 * so a second tick inside one second of the workout's clock cannot make the
 * line double back.
 */
export function withTraceSample(
  trace: readonly WorkoutTraceSample[],
  sample: WorkoutTraceSample,
): readonly WorkoutTraceSample[] {
  if (!Number.isFinite(sample.at)) {
    return trace;
  }
  const kept = trace.filter(
    (earlier) => earlier.at < sample.at && earlier.at >= sample.at - TRACE_WINDOW_SECONDS,
  );
  return [...kept.slice(-(TRACE_MAX_SAMPLES - 1)), sample];
}

/** A rule across the plan lane at a share of threshold, and the number written beside it. */
export interface PlanRule {
  readonly share: number;
  readonly d: string;
  /** Where it is drawn, 0 at the top of the lane to 1 at the bottom. */
  readonly at: number;
  /** "100%", written in the lane's gutter. */
  readonly label: string;
  /** The watts that share is of the rider's threshold, where one is known: the 100 % rule's only. */
  readonly watts: string | undefined;
}

/** A number on the plan lane's time axis. */
export interface AxisLabel {
  /** Where it is, 0 to 1 across the lane. */
  readonly at: number;
  readonly text: string;
  /** The first, the middle and the last: still written where the lane is narrow or the text large. */
  readonly keep: boolean;
  /** From its tick (the first), about it, or up to it (the last): so it never leaves the lane. */
  readonly align: 'start' | 'middle' | 'end';
  /** Meets now's clock where the axis is thinned ({@link AXIS_CROWDED_CHARACTER_SHARE}): not written there. */
  readonly crowded: boolean;
}

/** The plan lane. */
export interface PlanLanePaths {
  /**
   * The WHOLE plan as it asks, ridden and to come alike, filled band by band
   * (#3660). While nothing is held instead this is the same object from one
   * tick to the next for as long as the timeline and the scale stand
   * ({@link planBlocks}): a second's tick does not build it again. While
   * {@link heldInstead} reports, the rest of the block being ridden is NOT in
   * here — it is {@link asked} and {@link heldArea}.
   */
  readonly blocks: BlockChartPaths;
  /**
   * The rest of the block being ridden at the height the PLAN asks, as an
   * outline, while the trainer holds something else. Empty otherwise.
   */
  readonly asked: string;
  /**
   * What the trainer holds through the rest of that block: a closed step and
   * its top edge. Both empty when it holds 0 W — there is no height to draw —
   * and when the trainer holds what the plan asks.
   */
  readonly heldArea: string;
  readonly heldEdge: string;
  /** What a re-plan replaced, as one outline. Empty when nothing was. */
  readonly replaced: string;
  /** The share of threshold the lane's top stands for. @see planTopShare */
  readonly topShare: number;
  /** The scale's rules, lowest first: 50 %, 100 %, and 150 % where the lane reaches past it. */
  readonly rules: readonly PlanRule[];
  /**
   * The block being ridden, outlined: its own shape, a slope on a ramp. Empty
   * outside a block, and while {@link heldInstead} reports — the dashed
   * outline of what is asked marks that block then, and a solid one over it
   * would hide its dashes.
   */
  readonly current: string;
  /**
   * Now: a line the height of the lane, and the cap on top of it. Each is
   * drawn over its casing. Both empty once {@link isFinished}: there is no now.
   */
  readonly now: string;
  readonly nowCap: string;
  /** Where now is, 0 to 1 across the lane — for a test to read rather than parse a path. */
  readonly nowFraction: number;
  /** The rail under the drawing: its whole track, and the part filled, from the start to now. */
  readonly railTrack: string;
  readonly railFill: string;
  /** A tick under the rail at each step of the time axis, as one path. */
  readonly ticks: string;
  /** The time axis's step, in seconds. @see axisStepSeconds */
  readonly axisStepSeconds: number;
  /** The numbers under the ticks, at most {@link AXIS_MAX_LABELS}; the last says "min". */
  readonly axis: readonly AxisLabel[];
  /**
   * Now's clock, under the rail beside the line: on its left past
   * {@link ELAPSED_FLIP_FRACTION}. `undefined` once {@link isFinished}.
   */
  readonly elapsed:
    { readonly at: number; readonly text: string; readonly flipped: boolean } | undefined;
}

/** The heart-rate lane. */
export interface HeartRateLanePaths {
  /** The chosen range, as a closed band, and its two edges as open lines. */
  readonly range: string;
  readonly rangeEdges: string;
  readonly line: string;
  /** The range the newest sample in a hold carries, in beats per minute. */
  readonly low: number;
  readonly high: number;
  /** Where those two edges are drawn, 0 at the top of the lane to 1 at the bottom. */
  readonly highAt: number;
  readonly lowAt: number;
}

/**
 * The lane of the last few minutes — #3661: the confirmed target as the band
 * the rider is asked to ride in, the rider's power as a line over it, and
 * the newest reading marked.
 */
export interface TraceLanePaths {
  /**
   * The band to ride in (`band-limits.ts`, the gauge's own), as closed shapes
   * between its low and high, one per run of seconds with a confirmed target:
   * a gap wherever none was confirmed. Vertices only where the target changes.
   */
  readonly bandArea: string;
  /** The band's two edges, as open lines. */
  readonly bandEdges: string;
  /**
   * The confirmed target itself, the band's centre line: a step at each
   * change. The HUD strip draws it dashed (`workoutStripPaths`).
   */
  readonly targetEdge: string;
  readonly power: string;
  /**
   * The newest reading: a zero-length path at the power line's right-hand
   * end, drawn as a round dot over a wider `surface` casing. Empty when the
   * newest second has no reading.
   */
  readonly newest: string;
  /** The watts the bottom and the top of the lane stand for. @see bandTraceScale */
  readonly bottomWatts: number;
  readonly topWatts: number;
  /**
   * The target the trainer holds now and where its number stands on the
   * scale, 0 at the top of the lane to 1 at its bottom; `undefined` with none
   * held ({@link heldNow}).
   */
  readonly target: { readonly watts: number; readonly at: number } | undefined;
  /** The time axis under the lane: "-5 min" to "now". @see TRACE_AXIS_LABELS */
  readonly axis: readonly TraceAxisLabel[];
}

/** A number on the five-minute lanes' time axis — #3661. */
export interface TraceAxisLabel {
  readonly text: string;
  /** Along the lane, 0 at its left edge to 1 at its right. */
  readonly at: number;
  /** Kept where the axis is thinned (a narrow lane, twice the text size): the two ends. */
  readonly keep: boolean;
}

/** The time axis's words, a minute apart, from the window's start to now — #3661. */
export const TRACE_AXIS_LABELS = ['-5 min', '-4', '-3', '-2', '-1', 'now'] as const;

export interface WorkoutGraphPaths {
  readonly plan: PlanLanePaths;
  /** `undefined` when no hold ran inside the window: the lane is not drawn. */
  readonly heartRate: HeartRateLanePaths | undefined;
  readonly trace: TraceLanePaths;
}

/** A number for a path, to two decimal places and no more. */
function coordinate(value: number): string {
  return String(Math.round(value * 100) / 100);
}

const targeted = (
  segment: BlockChartSegment,
): segment is BlockChartSegment & { readonly from: number; readonly to: number } =>
  segment.from !== undefined && segment.to !== undefined;

/** The segment a moment falls in, or `undefined` before the start and after the end. */
function segmentNow(
  segments: readonly BlockChartSegment[],
  elapsed: number,
): BlockChartSegment | undefined {
  return segments.find((segment) => segment.startsAt <= elapsed && elapsed < segment.endsAt);
}

/**
 * Where the plan lane's marks stand on the WRITTEN timeline — #3845: the
 * ride's clock, except in a threshold test's cool-down after an effort that
 * ended early, where it is the cool-down's own place (`now-next.ts`
 * §`plannedElapsed`, the one rule). The block number, the block outlined,
 * the now line and the ridden rail read it, so after a stall on a ramp step
 * they are in the cool-down and not on the step the clock has reached.
 *
 * ⚠️ The plan lane only. The last two lanes are drawn on the ride's clock,
 * which is what their samples carry: they show what was ridden, second by
 * second, and a test's early end does not move them.
 */
function planElapsed(input: WorkoutGraphInput): number {
  return plannedElapsed(input.elapsedSeconds, input.test);
}

/**
 * The stretch of the written timeline a threshold test left unridden — #3845:
 * from where its effort ended early to the written cool-down. `undefined`
 * outside a test's cool-down, and for a test that ran its course (its effort
 * ended where it is written, so nothing was skipped).
 */
export function skippedByTest(
  input: WorkoutGraphInput,
): { readonly from: number; readonly to: number } | undefined {
  const from = input.test?.effort?.endsAt;
  if (from === undefined || !Number.isFinite(from)) {
    return undefined;
  }
  // The effort's end on the written timeline: the cool-down's start once it
  // is over, the clock itself otherwise.
  const to = plannedElapsed(from, input.test);
  return to > from ? { from, to } : undefined;
}

/**
 * The part of a bar already ridden, as closed bars from the start to `at`
 * across `span` seconds — #3845: two of them when a test skipped a stretch,
 * so the steps it never rode are not filled as ridden. Empty at the start.
 */
function riddenBars(
  at: number,
  skipped: { readonly from: number; readonly to: number } | undefined,
  span: number,
  height: number,
): string {
  if (!(span > 0) || !(at > 0) || !Number.isFinite(at / span)) {
    return '';
  }
  const x = (seconds: number): string =>
    coordinate((Math.min(Math.max(0, seconds), span) / span) * CHART_WIDTH);
  const bar = (from: number, to: number): string =>
    `M${x(from)} 0H${x(to)}V${coordinate(height)}H${x(from)}Z`;
  if (skipped === undefined || at <= skipped.from) {
    return bar(0, at);
  }
  return bar(0, skipped.from) + (at > skipped.to ? bar(skipped.to, at) : '');
}

/**
 * The line under the part of the HUD strip's profile already ridden — #3662's
 * underline at `y`, from the start to `at` across `span` seconds, broken as
 * {@link riddenBars} is (#3845): a test's skipped steps are not underlined
 * as ridden. Empty at the start.
 */
function riddenUnderline(
  at: number,
  skipped: { readonly from: number; readonly to: number } | undefined,
  span: number,
  y: number,
): string {
  if (!(span > 0) || !(at > 0) || !Number.isFinite(at / span)) {
    return '';
  }
  const x = (seconds: number): string =>
    coordinate((Math.min(Math.max(0, seconds), span) / span) * CHART_WIDTH);
  const line = (from: number, to: number): string => `M${x(from)} ${coordinate(y)}H${x(to)}`;
  if (skipped === undefined || at <= skipped.from) {
    return line(0, at);
  }
  return line(0, skipped.from) + (at > skipped.to ? line(skipped.to, at) : '');
}

/** What the plan asks for at a moment inside a segment, as a share of threshold. */
function shareAt(segment: { from: number; to: number } & BlockChartSegment, at: number): number {
  const length = segment.endsAt - segment.startsAt;
  const along = length > 0 ? (at - segment.startsAt) / length : 0;
  return segment.from + (segment.to - segment.from) * along;
}

/**
 * What the trainer is KNOWN to hold now, in watts: the target it last
 * acknowledged, while this app has control and the control client vouches
 * for it. `undefined` before any target is confirmed, once control is lost,
 * and until a write lands after control is taken back (#1313) — the last
 * write is not a held target.
 * @see the module note: this is the graph's one source for it
 */
export function heldNow(input: WorkoutGraphInput): number | undefined {
  return input.hasControl === false ||
    input.targetConfirmed === false ||
    !finite(input.holdingWatts)
    ? undefined
    : input.holdingWatts;
}

/**
 * Whether the workout was ridden to its end — #3669. The plan stays on the
 * screen, ridden whole: the rail filled to its end and no mark of a now. The
 * lanes of the last minutes are not drawn, because there is no target.
 */
export const isFinished = (input: WorkoutGraphInput): boolean => input.status === 'finished';

/** Whether the workout is paused: its clock, and so its lanes, are stopped. */
const isPaused = (input: WorkoutGraphInput): boolean => input.status === 'paused';

/** What {@link heldInstead} reports. */
export interface HeldInstead {
  /**
   * What the trainer is known to hold. `undefined` only where no target was
   * sent ({@link why} is `not-sent`) and none is known from before.
   */
  readonly heldWatts: number | undefined;
  /**
   * What was asked for now, in whole watts. `undefined` only where a
   * heart-rate hold is eased ({@link why} is `eased`): the hold takes the
   * eased number as its own, so what it asked before is not known.
   */
  readonly plannedWatts: number | undefined;
  /** Who asked: the plan's block, or a running heart-rate hold. */
  readonly by: 'plan' | 'hold';
  /**
   * `different`: the trainer confirmed another target than the one asked.
   * `not-sent`: the block's target was not sent at all (#1305).
   * `eased`: a stall rescue has eased a heart-rate hold.
   */
  readonly why: 'different' | 'not-sent' | 'eased';
}

/** Whether a heart-rate hold is setting the target now. An `ineligible` hold is off. */
function holdRunning(
  input: WorkoutGraphInput,
): input is WorkoutGraphInput & { readonly hold: { readonly target: number } } {
  return input.hold !== undefined && input.hold.reason !== 'ineligible';
}

/**
 * Whether the trainer has been STUCK on `holdingWatts` for
 * {@link HELD_GRACE_SECONDS} while the hold asked for something else, by the
 * trace: every sample back from the newest confirms that same target, carries
 * what the hold asked, and the two disagree — and the run reaches that far.
 *
 * ⚠️ "Stuck", not merely "different". A hold that is ramping decides a new
 * target every second, and the sample for that second is taken while its
 * write is still on its way: confirmed and asked disagree in EVERY sample of
 * a ramp, for as long as the ramp lasts. What tells that from a clamp or a
 * refusal is that the confirmed target is moving. Found by the real
 * controller (`ride/controller.test.ts` §"a hold's own target is never
 * marked"), which a difference-only rule failed.
 */
function holdMismatchHasLasted(input: WorkoutGraphInput, holdingWatts: number): boolean {
  const samples = windowed(input);
  let since: number | undefined;
  for (let index = samples.length - 1; index >= 0; index -= 1) {
    const sample = samples[index];
    if (
      sample === undefined ||
      !finite(sample.target) ||
      !finite(sample.asked) ||
      sample.target !== holdingWatts ||
      Math.abs(sample.target - sample.asked) <= HELD_TOLERANCE_WATTS
    ) {
      break;
    }
    since = sample.at;
  }
  return since !== undefined && input.elapsedSeconds - since >= HELD_GRACE_SECONDS;
}

/**
 * What the trainer holds, when that is NOT what it was asked for now — a
 * target raised to the machine's minimum (#1297), a write it refused, an
 * eased target, a block whose target was not sent (#1305). `undefined` while
 * the two agree, in a free ride, with no threshold to compare in, **while
 * the workout is paused, and whenever what the trainer holds is not known**
 * ({@link heldNow}: before any target is confirmed, and after control is
 * lost).
 *
 * In this order:
 *
 * 1. **Not sent** ({@link WorkoutGraphInput.refused}): the session's own
 *    fact. Reported at once, with whatever the trainer is known to hold from
 *    before, which may be nothing.
 * 2. **A running heart-rate hold** — below.
 * 3. **Raised to the minimum** ({@link WorkoutGraphInput.raisedFromWatts}):
 *    the session's own word, set only once the raise has landed. Reported at
 *    once, on a ramp as on a steady block.
 * 4. **Otherwise by the numbers**: confirmed more than
 *    {@link HELD_TOLERANCE_WATTS} outside what the block asks.
 *    ⚠️ On a ramp the plan moves every second and the confirmation trails
 *    it, so a ramp is judged against its whole span rather than this
 *    instant: only a target OUTSIDE what the ramp ever asks is a different
 *    target. (A clamp INSIDE the span is rule 3's.)
 *    ⚠️ And not in the first {@link BLOCK_START_GRACE_SECONDS} seconds of a
 *    block, when the trainer still holds the block before because the new
 *    write has not been acknowledged yet, or a step of the ramp a large rise
 *    is written as (#4425), nor while such a ramp is still climbing
 *    ({@link WorkoutGraphInput.ramping}, #4552) — anywhere in the block, so
 *    not on the way back up after a Resume either (owner, 2026-12-19, #4580).
 *
 * ## ⚠️ A heart-rate hold's own target is not "held instead"
 *
 * The owner's ruling on #1307: a target the hold itself set is the workout
 * doing what it was asked, however far it is from the block's start share.
 * So while a hold is running ({@link WorkoutGraphInput.hold}, not
 * `ineligible`) the block's share is never what the confirmed target is
 * compared with:
 *
 * - **A stall rescue in force** ({@link WorkoutGraphInput.rescue}): the hold
 *   is EASED, for as long as the rescue lasts — its relief steps and its
 *   floor alike. ⚠️ With no number for what the hold asked: by H9 the player
 *   hands the eased target to the hold as its own
 *   (`@onyourleft/domain` §`HoldStatus.target`), so the target from before
 *   the relief is not known here, and the eased one is not something the
 *   hold "asked for".
 * - **Otherwise** the confirmed target against the hold's own:
 *   within {@link HELD_TOLERANCE_WATTS}, the hold set it and nothing is
 *   reported; beyond it, only once the trainer has been STUCK on that target
 *   for {@link HELD_GRACE_SECONDS} while the hold asked for another, by the
 *   trace — a floor the hold's envelope did not know, or a write the trainer
 *   goes on refusing. A hold that is ramping is a step behind in every
 *   sample and is NOT reported: its confirmed target is moving.
 *
 * ⚠️ What this CANNOT see: a single refused write inside a hold. The player
 * puts the hold back to where it was when a write does not land
 * (`player.ts` §`holdCheckpoint`), so the hold's target and the confirmed one
 * agree again and there is nothing to tell apart.
 */
export function heldInstead(input: WorkoutGraphInput): HeldInstead | undefined {
  const { thresholdWatts } = input;
  if (
    isPaused(input) ||
    thresholdWatts === undefined ||
    !Number.isFinite(thresholdWatts) ||
    thresholdWatts <= 0
  ) {
    return undefined;
  }
  // #3845: the block on the written timeline, as the plan lane draws it.
  const at = planElapsed(input);
  const segment = segmentNow(input.timeline.segments, at);
  if (segment === undefined || !targeted(segment)) {
    return undefined;
  }
  const held = heldNow(input);
  const asksNow = Math.round(shareAt(segment, at) * thresholdWatts);
  if (input.refused === true) {
    return { heldWatts: held, plannedWatts: asksNow, by: 'plan', why: 'not-sent' };
  }
  if (held === undefined) {
    return undefined;
  }
  // The write for this block may still be on its way, or on its ramp.
  // @see BLOCK_START_GRACE_SECONDS
  const onItsWay = at - segment.startsAt < BLOCK_START_GRACE_SECONDS || input.ramping === true;
  if (holdRunning(input)) {
    if (input.rescue !== undefined) {
      return { heldWatts: held, plannedWatts: undefined, by: 'hold', why: 'eased' };
    }
    const asked = input.hold.target;
    if (
      onItsWay ||
      !Number.isFinite(asked) ||
      Math.abs(held - asked) <= HELD_TOLERANCE_WATTS ||
      !holdMismatchHasLasted(input, held)
    ) {
      return undefined;
    }
    return { heldWatts: held, plannedWatts: Math.round(asked), by: 'hold', why: 'different' };
  }
  if (finite(input.raisedFromWatts)) {
    return {
      heldWatts: held,
      plannedWatts: Math.round(input.raisedFromWatts),
      by: 'plan',
      why: 'different',
    };
  }
  if (onItsWay) {
    return undefined;
  }
  const low = Math.min(segment.from, segment.to) * thresholdWatts;
  const high = Math.max(segment.from, segment.to) * thresholdWatts;
  if (held >= low - HELD_TOLERANCE_WATTS && held <= high + HELD_TOLERANCE_WATTS) {
    return undefined;
  }
  return { heldWatts: held, plannedWatts: asksNow, by: 'plan', why: 'different' };
}

/** The segments before and after a moment, a segment that straddles it cut in two. */
function splitAt(
  segments: readonly BlockChartSegment[],
  at: number,
): { readonly before: readonly BlockChartSegment[]; readonly after: readonly BlockChartSegment[] } {
  const before: BlockChartSegment[] = [];
  const after: BlockChartSegment[] = [];
  for (const segment of segments) {
    if (segment.endsAt <= at) {
      before.push(segment);
    } else if (segment.startsAt >= at) {
      after.push(segment);
    } else {
      const middle = targeted(segment) ? shareAt(segment, at) : undefined;
      // The brands are the domain's; the cut is a number between two of them.
      before.push({ ...segment, endsAt: at, to: middle } as BlockChartSegment);
      after.push({ ...segment, startsAt: at, from: middle } as BlockChartSegment);
    }
  }
  return { before, after };
}

const NOTHING: readonly BlockChartSegment[] = [];

/** Every part of a block chart as one path, for a shape drawn as an outline. */
function outlineOf(paths: BlockChartPaths): string {
  return paths.bands.join('') + paths.freeRide;
}

function planLane(input: WorkoutGraphInput): PlanLanePaths {
  const total = input.timeline.totalSeconds;
  const finished = isFinished(input);
  // #3845: where the marks stand is the written timeline's place; the clock
  // written beside the line is the ride's own.
  const elapsed = Math.min(Math.max(0, finished ? total : planElapsed(input)), Math.max(0, total));
  const clock = Math.min(Math.max(0, input.elapsedSeconds), Math.max(0, total));
  const held = finished ? undefined : heldInstead(input);
  // ⚠️ No step for a target that was NOT SENT: whatever the trainer holds
  // then is from before this block, and a step here would draw it as this
  // block's confirmed target.
  const heldShare =
    held === undefined ||
    held.why === 'not-sent' ||
    held.heldWatts === undefined ||
    input.thresholdWatts === undefined
      ? undefined
      : Math.max(0, held.heldWatts / input.thresholdWatts);
  // What a running hold asks is one height, not the block's share.
  const askedShare =
    held?.by === 'hold' && held.plannedWatts !== undefined && input.thresholdWatts !== undefined
      ? Math.max(0, held.plannedWatts / input.thresholdWatts)
      : undefined;
  const segments = input.timeline.segments;
  const replaced = input.replaced ?? [];
  // The scale's top is from this workout's own hardest target — and what the
  // trainer holds or a re-plan replaced, where either is higher — so nothing
  // drawn leaves the lane. @see planTopShare
  const hardest = [...segments, ...replaced].reduce(
    (most, segment) =>
      Math.max(
        most,
        Number.isFinite(segment.from) ? (segment.from ?? 0) : 0,
        Number.isFinite(segment.to) ? (segment.to ?? 0) : 0,
      ),
    Math.max(heldShare ?? 0, askedShare ?? 0),
  );
  const topShare = planTopShare(hardest);
  // ⚠️ The lane's width is the LONGER of the plan and what it replaced
  // (#1244's review). A re-plan that shortens a workout leaves an outline
  // that ends after the plan does; on the plan's own scale it ran past the
  // chart's right edge (x to 1250 in a 1000-wide chart) and its tail was cut
  // off. Everything in the lane shares this one scale.
  const span = replaced.reduce((latest, segment) => Math.max(latest, segment.endsAt), total);
  const scale = { endSeconds: span, topShare };
  // While the trainer holds something else, the rest of the block being
  // ridden is taken out of the filled part and drawn as two shapes instead.
  // Only then is the plan cut at now; otherwise it is drawn whole, once.
  const { before, after } =
    held === undefined ? { before: NOTHING, after: NOTHING } : splitAt(segments, elapsed);
  const riding = held === undefined ? undefined : after[0];
  // ⚠️ No outline where what was asked is not known: an eased hold.
  const outlined = held?.plannedWatts === undefined ? undefined : riding;
  const fraction = span > 0 && Number.isFinite(elapsed / span) ? elapsed / span : 0;
  const x = fraction * CHART_WIDTH;
  let heldArea = '';
  let heldEdge = '';
  if (riding !== undefined && heldShare !== undefined && heldShare > 0 && span > 0) {
    const x0 = coordinate((riding.startsAt / span) * CHART_WIDTH);
    const x1 = coordinate((riding.endsAt / span) * CHART_WIDTH);
    const top = coordinate(PLAN_LANE_HEIGHT - (heldShare / topShare) * PLAN_LANE_HEIGHT);
    const ground = coordinate(PLAN_LANE_HEIGHT);
    heldEdge = `M${x0} ${top}H${x1}`;
    heldArea = `M${x0} ${ground}L${x0} ${top}H${x1}L${x1} ${ground}Z`;
  }
  const y = (share: number): number => PLAN_LANE_HEIGHT - (share / topShare) * PLAN_LANE_HEIGHT;
  const threshold =
    input.thresholdWatts !== undefined &&
    Number.isFinite(input.thresholdWatts) &&
    input.thresholdWatts > 0
      ? input.thresholdWatts
      : undefined;
  return {
    blocks:
      riding === undefined
        ? onScale(PLAN_BLOCKS, segments, scale, () => blockChartPaths(segments, scale))
        : blockChartPaths([...before, ...after.slice(1)], scale),
    asked:
      outlined === undefined
        ? ''
        : outlineOf(
            blockChartPaths(
              [
                askedShare === undefined
                  ? outlined
                  : ({ ...outlined, from: askedShare, to: askedShare } as BlockChartSegment),
              ],
              scale,
            ),
          ),
    heldArea,
    heldEdge,
    replaced: onScale(PLAN_REPLACED, replaced, scale, () =>
      outlineOf(blockChartPaths(replaced, scale)),
    ),
    topShare,
    rules: PLAN_RULE_SHARES.filter((share) => share < topShare).map((share) => ({
      share,
      d: `M0 ${coordinate(y(share))}H${coordinate(CHART_WIDTH)}`,
      at: y(share) / PLAN_LANE_HEIGHT,
      label: `${String(Math.round(share * 100))}%`,
      watts: share === 1 && threshold !== undefined ? watts(Math.round(threshold)) : undefined,
    })),
    current: held === undefined && !finished ? currentOutline(input, span, y) : '',
    now: finished ? '' : `M${coordinate(x)} 0L${coordinate(x)} ${coordinate(PLAN_LANE_HEIGHT)}`,
    nowCap: finished
      ? ''
      : `M${coordinate(x - CAP_HALF_WIDTH)} 0L${coordinate(x + CAP_HALF_WIDTH)} 0L${coordinate(
          x,
        )} ${coordinate(CAP_HEIGHT)}Z`,
    nowFraction: fraction,
    railTrack: `M0 0H${coordinate(CHART_WIDTH)}V${coordinate(RAIL_HEIGHT)}H0Z`,
    railFill: fraction > 0 ? riddenBars(elapsed, skippedByTest(input), span, RAIL_HEIGHT) : '',
    ...timeAxis(span, fraction, finished ? undefined : clock),
  };
}

/**
 * The share of threshold the plan lane's top stands for — #3660: the hardest
 * thing drawn on it, never under {@link CHART_TOP_SHARE}, rounded UP to the
 * next {@link PLAN_SCALE_STEP}. So the 100 % rule is always inside the lane,
 * at the same height on every workout that stays under 125 %, and the top is
 * a round number a rider can read against the labelled rules.
 */
export function planTopShare(hardest: number): number {
  const top = Math.max(CHART_TOP_SHARE, Number.isFinite(hardest) ? hardest : 0);
  // The small allowance keeps 1.25 at 1.25 rather than a float's 1.5.
  return Math.ceil(top / PLAN_SCALE_STEP - 1e-9) * PLAN_SCALE_STEP;
}

/**
 * The time axis's step, from how long the lane is — #3660: a minute up to ten
 * minutes, five up to an hour, ten up to two, half an hour beyond.
 */
export function axisStepSeconds(totalSeconds: number): number {
  const minutes = totalSeconds / 60;
  return 60 * (minutes <= 10 ? 1 : minutes <= 60 ? 5 : minutes <= 120 ? 10 : 30);
}

/**
 * The ticks and the numbers of the time axis, and now's clock beside the line.
 *
 * Bounded however long the workout: a tick at every step while there are at
 * most {@link AXIS_MAX_TICKS}, every second or third step past that, and a
 * number on at most {@link AXIS_MAX_LABELS} of the ticks; the last says
 * "min". No number is written where now's clock stands
 * ({@link AXIS_CHARACTER_SHARE}), so the two never overlap.
 */
function timeAxis(
  span: number,
  fraction: number,
  elapsed: number | undefined,
): Pick<PlanLanePaths, 'ticks' | 'axisStepSeconds' | 'axis' | 'elapsed'> {
  const step = axisStepSeconds(span);
  const flipped = fraction > ELAPSED_FLIP_FRACTION;
  const elapsedLabel =
    elapsed === undefined ? undefined : { at: fraction, text: formatDuration(elapsed), flipped };
  if (!(span > 0) || !Number.isFinite(span)) {
    return { ticks: '', axisStepSeconds: step, axis: [], elapsed: elapsedLabel };
  }
  const steps = Math.floor(span / step + 1e-9) + 1;
  const tickEvery = Math.ceil(steps / AXIS_MAX_TICKS);
  const ticked: number[] = [];
  for (let index = 0; index < steps; index += tickEvery) {
    ticked.push((index * step) / span);
  }
  const labelEvery = Math.ceil(ticked.length / AXIS_MAX_LABELS);
  const labelled = ticked.filter((_, index) => index % labelEvery === 0);
  const middle = Math.round((labelled.length - 1) / 2);
  /** The stretch of the lane now's clock covers, `share` a character, beside its line. */
  const clock = (share: number): readonly [number, number] => {
    // #3669: no clock on a finished workout, so nothing meets it.
    if (elapsedLabel === undefined) return [Infinity, Infinity];
    const width = (elapsedLabel.text.length + 0.5) * share;
    return flipped ? [fraction - width, fraction] : [fraction, fraction + width];
  };
  /** A number's stretch, by how it is aligned: from the start, about its tick, or to the end. */
  const stretch = (label: AxisLabel, share: number): readonly [number, number] => {
    const width = label.text.length * share;
    return label.align === 'start'
      ? [label.at, label.at + width]
      : label.align === 'end'
        ? [label.at - width, label.at]
        : [label.at - width / 2, label.at + width / 2];
  };
  const meets = (a: readonly [number, number], b: readonly [number, number]): boolean =>
    a[0] < b[1] && b[0] < a[1];
  const minutesAt = (at: number): string => String(Math.round((at * span) / 60));
  /** The labels with the last saying "min", each aligned so it stays inside the lane. */
  const written = (from: readonly { at: number; keep: boolean }[]): readonly AxisLabel[] =>
    from.map(({ at, keep }, index) => {
      const last = index === from.length - 1;
      const text = last ? `${minutesAt(at)} min` : minutesAt(at);
      const half = (text.length * AXIS_CHARACTER_SHARE) / 2;
      const align = at - half <= 0 ? 'start' : at + half >= 1 ? 'end' : 'middle';
      const label = { at, text, keep, align, crowded: false } as const;
      return {
        ...label,
        crowded: meets(
          stretch(label, AXIS_CROWDED_CHARACTER_SHARE),
          clock(AXIS_CROWDED_CHARACTER_SHARE),
        ),
      };
    });
  // A number that meets now's clock is not written; the one that is then
  // last says "min", which makes it wider, so the test is made again.
  let kept = labelled.map((at, index) => ({
    at,
    keep: index === 0 || index === middle || index === labelled.length - 1,
  }));
  let axis = written(kept);
  for (;;) {
    // Clear of now's clock, and of the number kept after it — the last,
    // widened by its "min", can reach back over the one before. From the end.
    const clear: AxisLabel[] = [];
    for (const label of [...axis].reverse()) {
      const own = stretch(label, AXIS_CHARACTER_SHARE);
      const after = clear[0];
      if (
        !meets(own, clock(AXIS_CHARACTER_SHARE)) &&
        (after === undefined || !meets(own, stretch(after, AXIS_CHARACTER_SHARE)))
      ) {
        clear.unshift(label);
      }
    }
    if (clear.length === axis.length) break;
    kept = kept.filter((_, index) => clear.includes(axis[index] as AxisLabel));
    axis = written(kept);
  }
  return {
    ticks: ticked
      .map(
        (at) =>
          `M${coordinate(at * CHART_WIDTH)} ${coordinate(RAIL_HEIGHT)}V${coordinate(
            RAIL_DRAWING_HEIGHT,
          )}`,
      )
      .join(''),
    axisStepSeconds: step,
    axis,
    elapsed: elapsedLabel,
  };
}

/**
 * The outline of the block being ridden — #3660: the segment now falls in,
 * as its own shape, so a ramp's outline follows its slope. Empty outside one.
 */
function currentOutline(
  input: WorkoutGraphInput,
  span: number,
  y: (share: number) => number,
): string {
  const segment = segmentNow(input.timeline.segments, planElapsed(input));
  if (segment === undefined || !(span > 0)) {
    return '';
  }
  const from = segment.from ?? FREE_RIDE_DRAWN_SHARE;
  const to = segment.to ?? FREE_RIDE_DRAWN_SHARE;
  if (!Number.isFinite(from) || !Number.isFinite(to)) {
    return '';
  }
  const x0 = coordinate((segment.startsAt / span) * CHART_WIDTH);
  const x1 = coordinate((segment.endsAt / span) * CHART_WIDTH);
  const ground = coordinate(PLAN_LANE_HEIGHT);
  return `M${x0} ${ground}L${x0} ${coordinate(y(from))}L${x1} ${coordinate(y(to))}L${x1} ${ground}Z`;
}

/**
 * Path data built once per array and scale — #3660. The plan's bands and what
 * a re-plan replaced depend on the timeline and the scale and on nothing the
 * clock moves, so a second's tick hands back the SAME object, and
 * `WorkoutGraph.memo.test.tsx` holds that it is not built again.
 */
const PLAN_BLOCKS = new WeakMap<object, OnScale<BlockChartPaths>>();
const PLAN_REPLACED = new WeakMap<object, OnScale<string>>();

interface OnScale<T> {
  readonly endSeconds: number;
  readonly topShare: number;
  readonly drawn: T;
}

function onScale<T>(
  cache: WeakMap<object, OnScale<T>>,
  segments: readonly BlockChartSegment[],
  scale: { readonly endSeconds: number; readonly topShare: number },
  build: () => T,
): T {
  const cached = cache.get(segments);
  if (
    cached !== undefined &&
    cached.endSeconds === scale.endSeconds &&
    cached.topShare === scale.topShare
  ) {
    return cached.drawn;
  }
  const drawn = build();
  cache.set(segments, { endSeconds: scale.endSeconds, topShare: scale.topShare, drawn });
  return drawn;
}

/** The samples the two lower lanes draw: finite, in order, and inside the window. */
function windowed(input: WorkoutGraphInput): readonly WorkoutTraceSample[] {
  const end = input.elapsedSeconds;
  return (input.trace ?? []).filter(
    (sample) =>
      Number.isFinite(sample.at) && sample.at <= end && sample.at >= end - TRACE_WINDOW_SECONDS,
  );
}

const finite = (value: number | undefined): value is number =>
  value !== undefined && Number.isFinite(value);

/**
 * A line through the samples that have a value, broken wherever one has none:
 * a dropout is a gap, never a line drawn down to zero or across it.
 */
function brokenLine(
  samples: readonly WorkoutTraceSample[],
  value: (sample: WorkoutTraceSample) => number | undefined,
  x: (at: number) => number,
  y: (value: number) => number,
): string {
  let path = '';
  let drawing = false;
  for (const sample of samples) {
    const here = value(sample);
    if (!finite(here)) {
      drawing = false;
      continue;
    }
    path += `${drawing ? 'L' : 'M'}${coordinate(x(sample.at))} ${coordinate(y(here))}`;
    drawing = true;
  }
  return path;
}

/**
 * Runs of consecutive samples that all have a value, as closed steps between a
 * floor and a ceiling, and each of the two as an open line of its own. A step
 * holds its value until the next sample, which is what a setpoint does.
 *
 * ⚠️ A vertex is written only where the value CHANGES, so a steady target is
 * one line and not three hundred collinear pieces: a dashed stroke over the
 * pieces rendered as a solid one.
 *
 * ⚠️ Where a run ENDS: at the next sample, the one with no value, when a gap
 * closes it — the trainer held the step until then — and at its own last
 * sample when it is the newest, because nothing is known after that.
 */
function steps(
  samples: readonly WorkoutTraceSample[],
  ceiling: (sample: WorkoutTraceSample) => number | undefined,
  floor: (sample: WorkoutTraceSample) => number,
  x: (at: number) => number,
): { readonly area: string; readonly edge: string; readonly floorEdge: string } {
  let area = '';
  let edge = '';
  let floorEdge = '';
  let run: WorkoutTraceSample[] = [];
  /** A stepped line through the run as vertices, left to right. */
  const vertices = (
    value: (sample: WorkoutTraceSample) => number,
    until: number,
  ): readonly (readonly [string, string])[] => {
    const out: (readonly [string, string])[] = [];
    let level: string | undefined;
    for (const sample of run) {
      const here = coordinate(value(sample));
      if (level === undefined) {
        out.push([coordinate(x(sample.at)), here]);
      } else if (here !== level) {
        out.push([coordinate(x(sample.at)), level], [coordinate(x(sample.at)), here]);
      }
      level = here;
    }
    if (level !== undefined) out.push([coordinate(x(until)), level]);
    return out;
  };
  const line = (points: readonly (readonly [string, string])[]): string =>
    points.map(([px, py], index) => `${index === 0 ? 'M' : 'L'}${px} ${py}`).join('');
  const close = (until: number): void => {
    if (run.length === 0) return;
    const top = vertices((sample) => ceiling(sample) ?? 0, until);
    const bottom = vertices(floor, until);
    edge += line(top);
    floorEdge += line(bottom);
    area += `${line(top)}${[...bottom]
      .reverse()
      .map(([px, py]) => `L${px} ${py}`)
      .join('')}Z`;
    run = [];
  };
  samples.forEach((sample, index) => {
    if (finite(ceiling(sample))) {
      run.push(sample);
    } else {
      close(sample.at);
    }
    if (index === samples.length - 1) {
      close(sample.at);
    }
  });
  return { area, edge, floorEdge };
}

/**
 * The watts the bottom and the top of the third lane stand for.
 *
 * ⚠️ **Not from zero**, deliberately. What a rider reads here is power AGAINST
 * the target, and at 225 W a rider eight watts off is three per cent of a
 * zero-based lane: a flat line on a flat step. So the lane is fitted to what
 * is in the window — the rider's power and, since #3661, the BAND to ride in
 * at each second — with room either side: at least
 * {@link TRACE_MINIMUM_SPAN_SHARE} of the highest value and
 * {@link TRACE_MINIMUM_SPAN_WATTS}, and it reaches zero only when something
 * in the window does (an eased target, a rider who stopped). The two ends are
 * written on the lane, in watts, so the fitted scale can be read; they are
 * drawn {@link TRACE_LANE_INSET} in from its edges.
 *
 * #3661 adds two rules for the target the trainer holds now:
 *
 * - the lane spans at least {@link TRACE_MINIMUM_BAND_WIDTHS} of that
 *   target's band, so a rider riding in the band is drawn inside it;
 * - that target stands in the lane's middle third: the short side is
 *   reached out to {@link TRACE_CENTRE_SHARE} of the long one, and after
 *   the rounding a step of 10 W is added on whichever side still needs it.
 *   (Not below 0 W: a lane never reaches under zero.)
 */
function bandTraceScale(
  samples: readonly WorkoutTraceSample[],
  current: number | undefined,
): { readonly bottomWatts: number; readonly topWatts: number } {
  let lowest = Infinity;
  let highest = 0;
  const include = (value: number | undefined): void => {
    if (finite(value)) {
      lowest = Math.min(lowest, Math.max(0, value));
      highest = Math.max(highest, value);
    }
  };
  for (const sample of samples) {
    include(sample.power);
    if (finite(sample.target)) {
      const band = bandLimits(sample.target);
      include(band.low);
      include(band.high);
    }
  }
  const band = current === undefined ? undefined : bandLimits(current);
  include(band?.low);
  include(band?.high);
  if (lowest === Infinity) {
    return { bottomWatts: 0, topWatts: TRACE_MINIMUM_SPAN_WATTS };
  }
  if (current !== undefined) {
    const below = current - lowest;
    const above = highest - current;
    if (above < below * TRACE_CENTRE_SHARE) highest = current + below * TRACE_CENTRE_SHARE;
    if (below < above * TRACE_CENTRE_SHARE) {
      lowest = Math.max(0, current - above * TRACE_CENTRE_SHARE);
    }
  }
  const span = Math.max(
    highest - lowest,
    highest * TRACE_MINIMUM_SPAN_SHARE,
    TRACE_MINIMUM_SPAN_WATTS,
    band === undefined ? 0 : (band.high - band.low) * TRACE_MINIMUM_BAND_WIDTHS,
  );
  const room = (span - (highest - lowest)) / 2 + span * TRACE_BREATHING_SHARE;
  let bottomWatts = Math.max(0, Math.floor((lowest - room) / 10) * 10);
  let topWatts = Math.ceil((highest + room) / 10) * 10;
  if (current !== undefined) {
    // The rounding moved an end by up to 10 W: step the other out until the
    // target is in the middle third again.
    while ((current - bottomWatts) / (topWatts - bottomWatts) > 2 / 3) topWatts += 10;
    while (bottomWatts > 0 && (current - bottomWatts) / (topWatts - bottomWatts) < 1 / 3) {
      bottomWatts = Math.max(0, bottomWatts - 10);
    }
  }
  return { bottomWatts, topWatts };
}

/**
 * The Ride screen's third lane — #3661. The band at each second is
 * `band-limits.ts`'s around the target the trainer confirmed at that second,
 * built from runs of equal target by {@link steps} (vertices only where the
 * target changes), with the target as its centre line; a second with no
 * confirmed target is a gap in both.
 */
function bandTraceLane(
  samples: readonly WorkoutTraceSample[],
  input: WorkoutGraphInput,
): TraceLanePaths {
  const end = input.elapsedSeconds;
  const current = heldNow(input);
  const { bottomWatts, topWatts } = bandTraceScale(samples, current);
  const x = (at: number): number =>
    ((at - (end - TRACE_WINDOW_SECONDS)) / TRACE_WINDOW_SECONDS) * CHART_WIDTH;
  const y = (watts: number): number =>
    TRACE_LANE_HEIGHT -
    TRACE_LANE_INSET -
    ((Math.max(bottomWatts, watts) - bottomWatts) / (topWatts - bottomWatts)) *
      (TRACE_LANE_HEIGHT - 2 * TRACE_LANE_INSET);
  const band = steps(
    samples,
    (sample) => (finite(sample.target) ? y(bandLimits(sample.target).high) : undefined),
    (sample) => y(bandLimits(sample.target ?? 0).low),
    x,
  );
  const centre = steps(
    samples,
    (sample) => (finite(sample.target) ? y(sample.target) : undefined),
    () => TRACE_LANE_HEIGHT,
    x,
  );
  const last = samples.at(-1);
  const newest =
    last !== undefined && finite(last.power)
      ? `M${coordinate(x(last.at))} ${coordinate(y(last.power))}h0`
      : '';
  return {
    bandArea: band.area,
    bandEdges: band.edge + band.floorEdge,
    targetEdge: centre.edge,
    power: brokenLine(samples, (sample) => sample.power, x, y),
    newest,
    bottomWatts,
    topWatts,
    target:
      current === undefined ? undefined : { watts: current, at: y(current) / TRACE_LANE_HEIGHT },
    axis: TRACE_AXIS_LABELS.map((text, index) => {
      const at =
        end -
        TRACE_WINDOW_SECONDS +
        (index * TRACE_WINDOW_SECONDS) / (TRACE_AXIS_LABELS.length - 1);
      return {
        text,
        at: x(at) / CHART_WIDTH,
        keep: index === 0 || index === TRACE_AXIS_LABELS.length - 1,
      };
    }),
  };
}

/**
 * The samples a heart-rate hold was running in. ⚠️ The ONE rule for whether
 * the heart-rate lane is drawn — any of these inside the window — which its
 * caption, its edge labels and the image's name all go by, so the name
 * cannot be silent about a lane that is on the screen.
 */
function rangedSamples(samples: readonly WorkoutTraceSample[]): readonly WorkoutTraceSample[] {
  return samples.filter(
    (sample) => sample.range !== undefined && finite(sample.range.low) && finite(sample.range.high),
  );
}

function heartRateLane(
  samples: readonly WorkoutTraceSample[],
  end: number,
): HeartRateLanePaths | undefined {
  const ranged = rangedSamples(samples);
  if (ranged.length === 0) {
    return undefined;
  }
  let low = Infinity;
  let high = -Infinity;
  for (const sample of samples) {
    for (const value of [sample.range?.low, sample.range?.high, sample.heartRate]) {
      if (finite(value)) {
        low = Math.min(low, value);
        high = Math.max(high, value);
      }
    }
  }
  low -= HEART_RATE_MARGIN_BPM;
  high += HEART_RATE_MARGIN_BPM;
  const x = (at: number): number =>
    ((at - (end - TRACE_WINDOW_SECONDS)) / TRACE_WINDOW_SECONDS) * CHART_WIDTH;
  const y = (bpm: number): number =>
    HEART_RATE_LANE_HEIGHT - ((bpm - low) / (high - low)) * HEART_RATE_LANE_HEIGHT;
  const rangedSet = new Set(ranged);
  const valid = (sample: WorkoutTraceSample): boolean => rangedSet.has(sample);
  const band = steps(
    samples,
    (sample) => (valid(sample) ? y(sample.range?.high ?? 0) : undefined),
    (sample) => y(sample.range?.low ?? 0),
    x,
  );
  const newest = ranged.at(-1)?.range ?? { low: 0, high: 0 };
  return {
    range: band.area,
    rangeEdges: band.edge + band.floorEdge,
    line: brokenLine(samples, (sample) => sample.heartRate, x, y),
    low: newest.low,
    high: newest.high,
    highAt: y(newest.high) / HEART_RATE_LANE_HEIGHT,
    lowAt: y(newest.low) / HEART_RATE_LANE_HEIGHT,
  };
}

/** Everything the Ride screen's graph draws, as path data: one drawing a lane. */
export function workoutGraphPaths(input: WorkoutGraphInput): WorkoutGraphPaths {
  const samples = windowed(input);
  return {
    plan: planLane(input),
    heartRate: heartRateLane(samples, input.elapsedSeconds),
    trace: bandTraceLane(samples, input),
  };
}

/**
 * The HUD strip's profile bar, in its own drawing units — #3662: the whole
 * workout as blocks at their height, `blockChartPaths`' own drawing.
 */
export const STRIP_PROFILE_HEIGHT = CHART_HEIGHT;

/** The profile bar's blocks, built once a plan: `onScale`, as the plan lane's are. */
const STRIP_BLOCKS = new WeakMap<object, OnScale<readonly string[]>>();

/**
 * The HUD's strip — #3662: two readings, one lane, the workout's profile and
 * one line. @see the module note
 */
export interface WorkoutStripPaths {
  /**
   * `heart-rate` while a heart-rate hold is running NOW (the newest sample
   * carries a range): the range's two edges and heart rate. `power`
   * otherwise: the two edges of the band to ride in around the confirmed
   * target (`band-limits.ts`, as the Ride screen's last lane draws it,
   * #3661), the rider's power and the newest reading's dot.
   *
   * ⚠️ **While the workout is paused the dashed path is an empty string** —
   * `band`, or a hold's `range` (#1313, the owner's ruling of 2026-11-05,
   * which replaced the 2026-10-13 one that emptied both): what was asked
   * before the pause is not what is asked now. The solid path, `power` or
   * `heartRate`, is the line already ridden and is kept. The kind and
   * {@link laneHeight} are kept, so the lane holds its place. {@link
   * workoutStripName} says no more than is drawn.
   */
  readonly lane:
    | {
        readonly kind: 'power';
        readonly band: string;
        readonly power: string;
        readonly newest: string;
      }
    | { readonly kind: 'heart-rate'; readonly range: string; readonly heartRate: string };
  /** The lane's height, in its own drawing units. */
  readonly laneHeight: number;
  readonly profile: {
    /**
     * One path per zone, lowest first, `BAND_COUNT` long, '' for a zone the
     * workout never reaches: the SAME array, so the same strings, for every
     * tick of one plan (built once, {@link STRIP_BLOCKS}).
     */
    readonly zones: readonly string[];
    /** The line under the part ridden, from the start to now. Empty at the start. */
    readonly ridden: string;
    /** The now tick, across the bar. */
    readonly now: string;
    readonly nowFraction: number;
  };
}

/**
 * What the HUD's strip draws: one lane, and the workout's profile. Paused,
 * the lane's dashed path is empty and its line ridden is kept
 * (@see WorkoutStripPaths.lane).
 */
export function workoutStripPaths(input: WorkoutGraphInput): WorkoutStripPaths {
  const samples = windowed(input);
  const total = input.timeline.totalSeconds;
  // #3845: the bar is the plan's, so it stands where the plan lane's line does.
  const elapsed = Math.min(Math.max(0, planElapsed(input)), Math.max(0, total));
  const fraction = total > 0 && Number.isFinite(elapsed / total) ? elapsed / total : 0;
  const x = coordinate(fraction * CHART_WIDTH);
  const heartRate =
    samples.at(-1)?.range === undefined ? undefined : heartRateLane(samples, input.elapsedSeconds);
  // #3662: the Ride screen's last lane (#3661) — its band's two edges, its
  // power and its newest reading; the HUD draws no shading and no centre line.
  const trace = heartRate === undefined ? bandTraceLane(samples, input) : undefined;
  // ⚠️ Paused, no DASHED path (#1313, the owner's ruling of 2026-11-05): the
  // pre-pause band running to the right edge says an ask the trainer is not
  // holding. The line already ridden stays: it is what happened. The lane
  // keeps its kind and height so the panel does not move.
  const asked = !isPaused(input);
  const { segments } = input.timeline;
  return {
    lane:
      heartRate !== undefined
        ? {
            kind: 'heart-rate',
            range: asked ? heartRate.rangeEdges : '',
            heartRate: heartRate.line,
          }
        : {
            kind: 'power',
            band: asked ? (trace?.bandEdges ?? '') : '',
            power: trace?.power ?? '',
            newest: trace?.newest ?? '',
          },
    laneHeight: heartRate !== undefined ? HEART_RATE_LANE_HEIGHT : TRACE_LANE_HEIGHT,
    profile: {
      // The plan's own scale (its end, 125 % or its hardest block), and no
      // free ride's hatching: the bar is at most `BAND_COUNT` zone paths.
      zones: onScale(
        STRIP_BLOCKS,
        segments,
        { endSeconds: 0, topShare: 0 },
        () => blockChartPaths(segments).bands,
      ),
      // #3845: never under the steps a test skipped, as the rail's fill.
      ridden:
        fraction > 0
          ? riddenUnderline(elapsed, skippedByTest(input), total, STRIP_PROFILE_HEIGHT)
          : '',
      now: `M${x} 0V${coordinate(STRIP_PROFILE_HEIGHT)}`,
      nowFraction: fraction,
    },
  };
}

/**
 * The HUD strip's two readings — #3662: the target the trainer confirmed
 * ({@link heldNow}: absent with control lost or none confirmed, written as
 * the HUD's own dash for a reading that is not there) and the time left in
 * the block.
 */
export function workoutStripReadings(input: WorkoutGraphInput): {
  readonly target: string;
  readonly left: string;
} {
  const held = heldNow(input);
  return {
    target: held === undefined ? '—' : `${String(held)} W`,
    left: leftInBlock(input) ?? '—',
  };
}

/**
 * The HUD strip's one line — #3662: what the trainer will do next, "Next 2
 * min at 55%", or "Last block" in the last one. Paused, "Paused": the bar's
 * tick has stopped and the line says why.
 */
export function workoutStripNext(input: WorkoutGraphInput): string {
  if (isPaused(input)) {
    return 'Paused';
  }
  const { current, next } = nowNext(input);
  if (current === undefined) {
    return '';
  }
  return next === undefined ? 'Last block' : `Next ${stepSentence(next)}`;
}

/**
 * What the graph says under itself on the Ride screen — the owner's ruling on
 * #1307: the lanes carry titles, so the paragraph that walked them top to
 * bottom is gone. What is left explains the two marks a title cannot: the
 * dashed outline at the now line, and the dotted one a re-plan leaves.
 */
export const GRAPH_KEY_REPLACED = 'The dotted outline is the plan before it was changed.';

/** Who asked for the target the trainer does not hold, as the sentences say it. */
const ASKER: Readonly<Record<HeldInstead['by'], string>> = {
  plan: 'the plan',
  hold: 'the heart-rate hold',
};

/** A number with its unit, joined so that a line cannot break between them. */
const watts = (value: number): string => `${String(value)}\u00a0W`;

/**
 * The sentence for the shapes drawn at the now line while the trainer holds
 * something it was not asked. It never points at a shape that is not there:
 * at 0 W there is no step to shade; a target that was not sent has no step;
 * an eased hold has no outline.
 */
export function graphKeyHeld(held: HeldInstead): string {
  if (held.plannedWatts === undefined) {
    // An eased hold: a step, and no outline.
    return held.heldWatts !== undefined && held.heldWatts > 0
      ? `At the line, the shaded step is what the trainer holds while the heart-rate hold is eased, ${watts(held.heldWatts)}.`
      : `The heart-rate hold is eased and the trainer confirmed ${watts(held.heldWatts ?? 0)}, so nothing is shaded at the line.`;
  }
  const asked = `At the line, the dashed outline is what ${ASKER[held.by]} asks for now, ${watts(
    held.plannedWatts,
  )}.`;
  if (held.why === 'not-sent' || held.heldWatts === undefined) {
    return `${asked} No target was sent for it, so nothing is shaded.`;
  }
  return held.heldWatts > 0
    ? `${asked} The shaded step is what the trainer confirmed instead, ${watts(held.heldWatts)}.`
    : `${asked} The trainer confirmed ${watts(held.heldWatts)} instead, so nothing is shaded.`;
}

/**
 * Why the line has jumped past steps that were written — #3845: a threshold
 * test whose effort ended early goes straight to its cool-down, so the line
 * stands there and the rail is not filled over the steps in between. DRAFT
 * wording for the owner.
 */
export function graphKeySkipped(skipped: { readonly from: number }): string {
  return `The effort ended at ${formatDuration(skipped.from)}. The steps written after it are not ridden, so the line has moved on to the cool-down.`;
}

/** Everything said under the graph, or an empty string when there is nothing to explain. */
export function workoutGraphKey(input: WorkoutGraphInput): string {
  const held = isFinished(input) ? undefined : heldInstead(input);
  const skipped = skippedByTest(input);
  return [
    ...(skipped === undefined ? [] : [graphKeySkipped(skipped)]),
    ...(held === undefined ? [] : [graphKeyHeld(held)]),
    ...((input.replaced ?? []).length > 0 ? [GRAPH_KEY_REPLACED] : []),
  ].join(' ');
}

/**
 * Every value the graph reads from an input apart from its three arrays
 * (`timeline`, `trace`, `replaced`), as one string — #1313. Two inputs with
 * the same key and the same three arrays draw the same graph and say the same
 * words, so `WorkoutGraph.tsx` recomputes only when one of the four changes.
 *
 * ⚠️ Why: the controller's snapshot is a new object on every change of the
 * ride — a power or heart-rate notification, several a second — while what
 * the graph draws changes about once a second. Keyed on the object, every
 * path and sentence was worked out again about six times a second.
 *
 * ⚠️ A field added to {@link WorkoutGraphInput} must be added here, or the
 * graph goes on drawing the value from before it changed. `WorkoutGraph.test.tsx`
 * §"the memo key" changes every field of a full input in turn and requires a
 * new key for each.
 */
export function workoutGraphMemoKey(input: WorkoutGraphInput): string {
  return JSON.stringify([
    input.elapsedSeconds,
    input.holdingWatts,
    input.thresholdWatts,
    input.hold === undefined ? 'no hold' : [input.hold.reason, input.hold.target],
    // Only its presence is read.
    input.rescue !== undefined,
    input.status,
    input.hasControl,
    input.targetConfirmed,
    // Absent is not the same as two readings that are not live: absent, the
    // newest sample's are read (`readingsNow`).
    input.live === undefined ? 'no live' : [input.live.power, input.live.heartRate],
    input.raisedFromWatts,
    input.ramping,
    input.refused,
    // #3832: the time left in the block is the cool-down's once a test's
    // effort has ended (`leftInBlock`, through `now-next.ts`).
    input.test === undefined
      ? 'no test'
      : [input.test.stage, input.test.effort?.endsAt, input.test.coolDownStartsAt],
  ]);
}

/** The newest sample the graph may read: inside the window and no later than now. */
function newest(input: WorkoutGraphInput): WorkoutTraceSample | undefined {
  return windowed(input).at(-1);
}

/**
 * The rider's power and heart rate NOW: live where a controller says
 * ({@link WorkoutGraphInput.live}), and the newest sample's for a drawing
 * with none behind it.
 */
function readingsNow(input: WorkoutGraphInput): {
  readonly power: number | undefined;
  readonly heartRate: number | undefined;
} {
  if (input.live !== undefined) {
    return input.live;
  }
  const last = newest(input);
  return { power: last?.power, heartRate: last?.heartRate };
}

/**
 * How long is left of the block being ridden, as a clock, or `undefined`
 * outside one. ⚠️ The seconds are `now-next.ts`'s (#3657), so the band, the
 * graph and the Now card cannot disagree about them.
 */
export function leftInBlock(input: WorkoutGraphInput): string | undefined {
  const left = nowNext(input).leftInStepSeconds;
  return left === undefined ? undefined : formatDuration(left);
}

/** A lane's caption: what the lane is, and the numbers that matter in it now. */
export interface LaneLabel {
  readonly title: string;
  /** Empty where the title says it all: a finished workout's plan (#3669). */
  readonly reading: string;
  /**
   * #3661: {@link reading} in its parts, where the caption sets them apart
   * at the `lead` size — the third lane's target and power. Their join with
   * " · " is {@link reading}.
   */
  readonly parts?: readonly string[] | undefined;
  /**
   * #3661: the parts say more than the two numbers — "Paused", what the plan
   * asks beside what the trainer holds, no target, no power reading — and are written
   * at the caption's own size, as before: at the `lead` size they are wider
   * than the lane beside the plan, and the lines they wrap to push the graph
   * under the fold on the owner's tablet (measured).
   */
  readonly qualified?: boolean | undefined;
}

export const GRAPH_TITLE_PLAN = 'Workout';

/**
 * Which block of the timeline is being ridden, counting from one, and how
 * many there are — #3660. A block is a segment of the expanded timeline, so
 * each effort and each recovery of an interval set is a block of its own, as
 * the plan lane draws them. `undefined` before the start and after the end.
 */
export function blockNumber(
  input: WorkoutGraphInput,
): { readonly number: number; readonly of: number } | undefined {
  const segments = input.timeline.segments;
  // #3845: in a test's cool-down, the cool-down's block and not the ramp
  // step the clock has reached.
  const segment = segmentNow(segments, planElapsed(input));
  return segment === undefined
    ? undefined
    : { number: segments.indexOf(segment) + 1, of: segments.length };
}

/**
 * The plan lane's numbers — #3660: the clock against the total and the block
 * being ridden; "Paused" first while the clock is stopped.
 */
function planReading(input: WorkoutGraphInput): string {
  const block = blockNumber(input);
  return [
    ...(isPaused(input) ? ['Paused'] : []),
    `${formatDuration(input.elapsedSeconds)} of ${formatDuration(input.timeline.totalSeconds)}`,
    ...(block === undefined ? [] : [`block ${String(block.number)} of ${String(block.of)}`]),
  ].join(' · ');
}
export const GRAPH_TITLE_HEART_RATE = 'Heart rate';
/**
 * ⚠️ "min", not "minutes": measured, not taste. At 1280×800 a paused hold has
 * three captions side by side, this lane's the longest ("Paused · Target
 * 50 W · You 0 W"), and on the CI runner's fonts they fit on one line each
 * with less than 4 % to spare. The shorter title is 26 px.
 */
export const GRAPH_TITLE_TRACE = 'Last 5 min';

/**
 * What the trainer holds, in the few words a caption and the HUD strip have,
 * in its parts: two in a pause ("Paused" and the target), one otherwise.
 * {@link targetWords} is their join; the strip writes them one under the other
 * on a phone (#1313).
 * ⚠️ From {@link heldNow} and {@link heldInstead} and nothing else.
 */
function targetParts(
  input: WorkoutGraphInput,
  withAsk: boolean,
): readonly [string] | readonly [string, string] {
  const held = heldNow(input);
  const said = held === undefined ? 'No target' : `Target ${String(held)} W`;
  if (isPaused(input)) {
    return ['Paused', said];
  }
  const mark = heldInstead(input);
  if (mark?.why === 'not-sent') {
    return [
      withAsk && mark.plannedWatts !== undefined
        ? `No target sent (plan asks ${String(mark.plannedWatts)} W)`
        : 'No target sent',
    ];
  }
  if (!withAsk || mark === undefined) {
    return [said];
  }
  return [
    mark.plannedWatts === undefined
      ? `${said} (hold eased)`
      : `${said} (${mark.by} asks ${String(mark.plannedWatts)} W)`,
  ];
}

/** {@link targetParts} as one line. */
function targetWords(input: WorkoutGraphInput, withAsk: boolean): string {
  return targetParts(input, withAsk).join(' · ');
}

/**
 * The numbers written on the Ride screen's graph, lane by lane — #1307's
 * second pass: a graph with no number on it could not be read against
 * anything.
 *
 * ⚠️ The target is {@link heldNow} and the readings are {@link readingsNow}:
 * live, so a pause or a lost link is said here as it happens.
 */
export function workoutGraphLabels(input: WorkoutGraphInput): {
  readonly plan: LaneLabel;
  readonly heartRate: LaneLabel | undefined;
  readonly trace: LaneLabel;
} {
  const now = readingsNow(input);
  const lane = rangedSamples(windowed(input)).length > 0;
  const power = finite(now.power) ? `You ${String(Math.round(now.power))} W` : 'No power reading';
  return {
    plan: isFinished(input)
      ? { title: `${WORKOUT_COMPLETE} · ${formatDuration(input.elapsedSeconds)}`, reading: '' }
      : {
          title: GRAPH_TITLE_PLAN,
          reading: planReading(input),
        },
    heartRate: !lane
      ? undefined
      : {
          title: GRAPH_TITLE_HEART_RATE,
          reading: finite(now.heartRate)
            ? `${String(Math.round(now.heartRate))} bpm`
            : 'No reading',
        },
    trace: {
      title: GRAPH_TITLE_TRACE,
      reading: `${targetWords(input, true)} · ${power}`,
      parts: [targetWords(input, true), power],
      qualified: !/^Target \d+ W$/.test(targetWords(input, true)) || !finite(now.power),
    },
  };
}

/**
 * The HUD strip's one line: the numbers that matter for the lane it drew. In
 * a heart-rate hold, heart rate, the range and the confirmed target the hold
 * has set; otherwise the confirmed target and how long is left of the block.
 * Paused, that and what the trainer holds — the strip has 270 px.
 */
export function workoutStripText(input: WorkoutGraphInput): string {
  return workoutStripLines(input).join(STRIP_SEPARATOR);
}

/** Between the strip's two parts, where they are on one line. */
export const STRIP_SEPARATOR = ' · ';

/**
 * {@link workoutStripText} in its parts, which the strip writes on one line
 * where it is wide enough and as two where it is not (a phone, #1313) — the
 * same words, divided only where the one line has its separator. One part or
 * two.
 */
export function workoutStripLines(input: WorkoutGraphInput): readonly [string, ...string[]] {
  if (isPaused(input)) {
    return targetParts(input, false);
  }
  const target = targetWords(input, false);
  const last = newest(input);
  if (last?.range !== undefined) {
    const range = `range ${String(last.range.low)}–${String(last.range.high)}`;
    // ⚠️ "— bpm", the HUD's own mark for a reading that is not there
    // (`hud/fields.ts`), and not "No heart rate": measured in the pinned
    // Chromium, "No heart rate, range 130–140 · Target 167 W" is 271.5 px in a
    // 270 px strip. The image's name still says it in words.
    const heartRate = readingsNow(input).heartRate;
    return [`${finite(heartRate) ? String(Math.round(heartRate)) : '—'} bpm, ${range}`, target];
  }
  const left = leftInBlock(input);
  return left === undefined ? [target] : [target, `${left} left in block`];
}

/** The threshold the plan lane's scale is a share of, in words; nothing without one. */
function planScaleText(input: WorkoutGraphInput): readonly string[] {
  return finite(input.thresholdWatts) && input.thresholdWatts > 0
    ? [`The plan is drawn as a share of threshold, ${String(Math.round(input.thresholdWatts))} W.`]
    : [];
}

/** That an outline is what a re-plan replaced; nothing where nothing was. */
function replacedText(input: WorkoutGraphInput): readonly string[] {
  return (input.replaced ?? []).length > 0 ? [GRAPH_KEY_REPLACED] : [];
}

/**
 * What the graph shows, in words — its text equivalent (SC 1.1.1), and the
 * name of the image. It says the numbers the picture is drawn from and
 * describes no colour.
 */
export function workoutGraphText(
  input: WorkoutGraphInput,
  options: {
    readonly range?: boolean;
    readonly scale?: boolean;
    readonly band?: boolean;
  } = {},
): string {
  // `range: false` is the HUD strip in a pause (#1313): it draws no dashed
  // range, so its name does not give one. It still draws the heart rate.
  const withRange = options.range ?? true;
  const parts = [
    `Workout graph.${
      isFinished(input) ? ` ${WORKOUT_COMPLETE}.` : isPaused(input) ? ' Paused.' : ''
    } ${durationText(
      Math.max(0, input.elapsedSeconds),
    )} of ${durationText(input.timeline.totalSeconds)} ridden.`,
  ];
  const skipped = skippedByTest(input);
  if (skipped !== undefined) {
    parts.push(graphKeySkipped(skipped));
  }
  if (isFinished(input)) {
    // #3669: the plan alone is drawn, so its scale and what a re-plan
    // replaced are all there is left to say: no target, no live reading.
    return [...parts, ...planScaleText(input), ...replacedText(input)].join(' ');
  }
  const block = blockNumber(input);
  if (block !== undefined) {
    parts.push(`Riding block ${String(block.number)} of ${String(block.of)}.`);
  }
  const left = leftInBlock(input);
  if (left !== undefined) {
    parts.push(`${left} left in this block.`);
  }
  const mark = heldInstead(input);
  if (mark?.why === 'not-sent') {
    parts.push(
      `No target was sent for this block, which asks for ${String(mark.plannedWatts ?? 0)} W.` +
        (mark.heldWatts === undefined
          ? ''
          : ` The trainer still holds ${String(mark.heldWatts)} W from before it.`),
    );
  } else if (finite(input.holdingWatts)) {
    // ⚠️ "Last confirmed" is `holdingWatts` itself, and is true with control
    // lost too; what is added to it is only ever from `heldInstead`.
    const confirmed = `Target the trainer last confirmed: ${String(input.holdingWatts)} W`;
    parts.push(
      mark === undefined
        ? `${confirmed}.`
        : mark.plannedWatts === undefined
          ? `${confirmed}. The heart-rate hold is eased.`
          : `${confirmed}, where ${ASKER[mark.by]} asks for ${String(mark.plannedWatts)} W.`,
    );
  }
  // #3661: the band the third lane draws around what the trainer holds now.
  // `band: false` is the HUD strip, which draws none; paused, none is drawn.
  const held = heldNow(input);
  if (options.band !== false && held !== undefined && !isPaused(input)) {
    const { low, high } = bandLimits(held);
    parts.push(`Ride ${String(low)}–${String(high)} W.`);
  }
  const now = readingsNow(input);
  if (finite(now.power)) {
    parts.push(`Your power: ${String(Math.round(now.power))} W.`);
  }
  // The plan lane's scale writes it beside its 100 % rule (#3660). `scale:
  // false` is the HUD strip, which draws no plan.
  if (options.scale !== false) {
    parts.push(...planScaleText(input));
  }
  // ⚠️ While the heart-rate lane is DRAWN — a hold inside the window — and
  // not only while one is running: the name says every number on the image.
  const range = rangedSamples(windowed(input)).at(-1)?.range;
  if (range !== undefined) {
    const chosen = withRange
      ? `, with a chosen range of ${String(range.low)}–${String(range.high)} bpm`
      : '';
    parts.push(
      finite(now.heartRate)
        ? `Heart rate: ${String(Math.round(now.heartRate))} bpm${chosen}.`
        : `No heart rate${chosen}.`,
    );
  }
  return [...parts, ...replacedText(input)].join(' ');
}

/** The HUD strip's name: the graph's, without what the strip does not draw. */
export function workoutStripName(input: WorkoutGraphInput): string {
  // No outline: the strip draws none. No range while paused: it draws no dashed range (#1313).
  // No scale: the strip draws no plan (#3660).
  const said = workoutGraphText(
    { ...input, replaced: undefined },
    { range: !isPaused(input), scale: false, band: false },
  );
  // #3662: and the next block, which its line writes.
  const { current, next } = nowNext(input);
  if (current === undefined) {
    return said;
  }
  return `${said} ${next === undefined ? 'This is the last block.' : `Next: ${stepSentence(next)}.`}`;
}
