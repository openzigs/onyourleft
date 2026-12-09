// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The step being ridden, the time left in it, what the trainer confirmed for
 * it and what comes next, worked out in one place — #3657.
 *
 * Every in-ride workout display asks these four questions: the graph's words
 * (`workout-graph.ts` §`leftInBlock`), the target band (`target-band.ts`), and
 * #3656's Now card, countdown and finished card. They read the answers here,
 * so that no two of them work the same thing out twice and disagree.
 *
 * ## ⚠️ Trainer safety: this module writes nothing
 *
 * It reads a snapshot and returns values. It imports nothing that can write
 * to a trainer, and nothing on the write path calls it.
 *
 * ## The plan's number and the trainer's are two fields
 *
 * {@link StepView.planWatts} is what the PLAN asks at the step's start, and
 * every caller labels it so. {@link NowNext.heldWatts} is what the trainer
 * acknowledged, from `workout-graph.ts` §`heldNow` and nothing else: never a
 * trace sample, and `undefined` whenever this app has no control.
 *
 * ## No clock of its own
 *
 * Everything is a function of `elapsedSeconds`, the player's own offset, so a
 * paused workout keeps every value (its clock is stopped) and nothing here
 * counts down by itself. The segment is the domain's `segmentAt`, the same
 * lookup `ride/lookahead.ts` uses, and both look up {@link plannedElapsed}:
 * in a threshold test's cool-down that is the cool-down's own place (#3832).
 *
 * ## No metric trademark
 *
 * Watts, beats per minute and a share of threshold, in those words
 * (`docs/agents/scope-and-ip.md`).
 */

import {
  seconds,
  segmentAt,
  workoutBlockText,
  type BeatsPerMinute,
  type ThresholdShare,
  type WorkoutBlock,
  type WorkoutSegment,
} from '@onyourleft/domain';

import type { BlockChartSegment } from '../workouts/block-chart';

import { heldNow, type WorkoutGraphInput, type WorkoutTestStage } from './workout-graph';

/** What a step is: the domain's block kinds, as a segment is one of them. */
export type StepKind = 'steady' | 'ramp' | 'free-ride' | 'heart-rate-hold';

/** One step of the timeline, as a display says it. */
export interface StepView {
  /** 1-based position among the timeline's segments, and how many there are. */
  readonly number: number;
  readonly of: number;
  /** Whole seconds, never negative. */
  readonly lengthSeconds: number;
  /** The plan's share of threshold at each end; both undefined for a free ride. */
  readonly fromShare: number | undefined;
  readonly toShare: number | undefined;
  /** The plan's target in whole watts at the step's start, when the snapshot has a threshold. */
  readonly planWatts: number | undefined;
  readonly kind: StepKind;
  readonly label: string | undefined;
  /** The range a heart-rate hold keeps to, in beats per minute; `undefined` for every other kind. */
  readonly range: { readonly low: number; readonly high: number } | undefined;
}

export interface NowNext {
  readonly current: StepView | undefined;
  /** Whole seconds left in the current step; undefined when finished or no step. */
  readonly leftInStepSeconds: number | undefined;
  /** Whole seconds left in the workout. */
  readonly leftInWorkoutSeconds: number;
  /** `heldNow(input)`: the ACKNOWLEDGED target, only while this app has control. */
  readonly heldWatts: number | undefined;
  /** The step after the current one; undefined in the last step. */
  readonly next: StepView | undefined;
}

/**
 * A segment as the graph's input carries it, with what a full timeline adds
 * when it is there: `RideWorkoutSnapshot.timeline` is a whole
 * `WorkoutTimeline`, so its segments have both.
 */
type NowNextSegment = BlockChartSegment & Pick<WorkoutSegment, 'label' | 'hold'>;

/** {@link WorkoutGraphInput}, whose segments may carry a label and a hold. */
export interface NowNextInput extends WorkoutGraphInput {
  readonly timeline: {
    readonly segments: readonly NowNextSegment[];
    readonly totalSeconds: number;
  };
}

const kindOf = (segment: NowNextSegment): StepKind => {
  if (segment.hold !== undefined) return 'heart-rate-hold';
  if (segment.from === undefined || segment.to === undefined) return 'free-ride';
  return segment.from === segment.to ? 'steady' : 'ramp';
};

function stepView(
  segment: NowNextSegment,
  index: number,
  of: number,
  thresholdWatts: number | undefined,
): StepView {
  // #3765: a threshold that is not a positive number of watts is none, so no
  // step is worded in negative or zero watts.
  const threshold =
    thresholdWatts !== undefined && Number.isFinite(thresholdWatts) && thresholdWatts > 0
      ? thresholdWatts
      : undefined;
  return {
    number: index + 1,
    of,
    lengthSeconds: Math.max(0, Math.round(segment.endsAt - segment.startsAt)),
    fromShare: segment.from,
    toShare: segment.to,
    planWatts:
      threshold === undefined || segment.from === undefined
        ? undefined
        : Math.round(segment.from * threshold),
    kind: kindOf(segment),
    label: segment.label,
    range:
      segment.hold === undefined
        ? undefined
        : { low: segment.hold.range.low, high: segment.hold.range.high },
  };
}

/**
 * Where on the WRITTEN timeline the rider is — #3832.
 *
 * The ride's clock, except in a threshold test's cool-down. A test whose
 * effort ended early (a stall, *Stop the test*) goes straight to its
 * cool-down, and the player rides it on the same clock
 * (`@onyourleft/domain` §`createThresholdTestPlayer`): the clock then says
 * "step 10 of the ramp" while the rider is in the cool-down, and a lookup on
 * it named a ramp step as Next — "Next 162%" on the owner's tablet ramp test
 * of 2026-12-06. In the cool-down the place is the written cool-down's start
 * plus the time since the effort ended. A test that ran its course ended at
 * its written end, so for it this is the clock unchanged.
 *
 * Without the two numbers it needs, the clock, as before: only a fixture with
 * no controller behind it leaves them out.
 */
export function plannedElapsed(elapsed: number, test: WorkoutTestStage | undefined): number {
  if (
    test?.stage !== 'cool-down' ||
    test.effort === undefined ||
    test.coolDownStartsAt === undefined ||
    !Number.isFinite(test.effort.endsAt) ||
    !Number.isFinite(test.coolDownStartsAt)
  ) {
    return elapsed;
  }
  return test.coolDownStartsAt + Math.max(0, elapsed - test.effort.endsAt);
}

/** The step being ridden and the one after it, read from a workout snapshot. */
export function nowNext(input: NowNextInput): NowNext {
  const raw = input.elapsedSeconds;
  // #3832: a test's cool-down is looked up where it is written.
  const elapsed = plannedElapsed(Number.isFinite(raw) && raw > 0 ? raw : 0, input.test);
  const heldWatts = heldNow(input);
  const { segments, totalSeconds } = input.timeline;
  if (input.status === 'finished') {
    return {
      current: undefined,
      leftInStepSeconds: undefined,
      leftInWorkoutSeconds: 0,
      heldWatts,
      next: undefined,
    };
  }
  const leftInWorkoutSeconds = Math.max(0, Math.ceil(totalSeconds - elapsed));
  const segment = segmentAt(input.timeline, seconds(elapsed));
  if (segment === undefined) {
    return {
      current: undefined,
      leftInStepSeconds: undefined,
      leftInWorkoutSeconds,
      heldWatts,
      next: undefined,
    };
  }
  const index = segments.indexOf(segment);
  const following = segments[index + 1];
  return {
    current: stepView(segment, index, segments.length, input.thresholdWatts),
    // ⚠️ Up, so a clock that shows 0:01 never shows 0:00 while the step runs.
    leftInStepSeconds: Math.max(0, Math.ceil(segment.endsAt - elapsed)),
    leftInWorkoutSeconds,
    heldWatts,
    next:
      following === undefined
        ? undefined
        : stepView(following, index + 1, segments.length, input.thresholdWatts),
  };
}

/**
 * The step as the domain's own block, so that it is said in the Workouts
 * screen's words (`@onyourleft/domain` §`workoutBlockText`) rather than a
 * second sentence that drifts from them.
 *
 * ⚠️ The brands are cast, not re-validated: the shares came out of
 * `expandWorkout`, which validated them, and `workoutBlockText` only formats.
 * A constructor here could throw in the middle of a ride over a number
 * nothing writes to a trainer.
 */
function asBlock(step: StepView): WorkoutBlock {
  const length = seconds(step.lengthSeconds);
  const share = (value: number | undefined): ThresholdShare => (value ?? 0) as ThresholdShare;
  switch (step.kind) {
    case 'steady':
      return { kind: 'steady', seconds: length, target: share(step.fromShare) };
    case 'ramp':
      return {
        kind: 'ramp',
        seconds: length,
        from: share(step.fromShare),
        to: share(step.toShare),
      };
    case 'free-ride':
      return { kind: 'free-ride', seconds: length };
    case 'heart-rate-hold':
      return {
        kind: 'heart-rate-hold',
        seconds: length,
        range: {
          low: (step.range?.low ?? 0) as BeatsPerMinute,
          high: (step.range?.high ?? 0) as BeatsPerMinute,
        },
        startShare: share(step.fromShare),
        ceilingShare: share(step.fromShare),
      };
    default: {
      const unhandled: never = step.kind;
      throw new Error(`unreachable: ${String(unhandled)}`);
    }
  }
}

/**
 * A step in words: "2 min at 105%", "5 min ramping 50% to 75%", "10 min free
 * riding", "30 min holding 130–140 bpm". Shares as whole percentages of
 * threshold, never a watt figure: the plan is threshold-independent.
 */
export function stepSentence(step: StepView): string {
  return workoutBlockText(asBlock(step));
}
