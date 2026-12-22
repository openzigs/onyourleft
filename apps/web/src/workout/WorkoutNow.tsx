// SPDX-License-Identifier: AGPL-3.0-or-later

import type { JSX, ReactNode } from 'react';

import { watts, workoutCadenceText, type Watts } from '@onyourleft/domain';

import { RenderBoundary } from '../design/ChartSlot';
import { Reading } from '../design/Reading';
import { VisuallyHidden } from '../design/VisuallyHidden';
import { formatDuration } from '../format';
import { NO_READING } from '../game/hud/fields';
import type { RideWorkoutSnapshot } from '../ride/controller';
import { durationText } from '../workouts/library';

import { countdown } from './countdown';
import { ON_A_FLAT_ROAD } from './erg-switch-text';
import { nowNext, stepSentence, type StepView } from './now-next';
import { protocolSentence } from './test-protocol-text';

/**
 * The block being ridden, as a card of large readings — #3658: the target
 * the trainer confirmed and the time left in the block at the Ride screen's
 * `metric` size, then the sentences the running workout's section always
 * said, and what comes next.
 *
 * ## ⚠️ Trainer safety: the large target is never a number not confirmed
 *
 * The `Target` reading is `now-next.ts` §`nowNext`'s `heldWatts`, the
 * target the trainer ACKNOWLEDGED (`workout-graph.ts` §`heldNow`), and only
 * while the trainer panel says this app has control: with no confirmed
 * target, control lost or never granted, it is the app's no-reading dash,
 * and the sentence under it says why. A plan's number is never put in it.
 * This module writes nothing to a trainer and nothing on the write path
 * calls it.
 *
 * ## Every sentence that was there still is, word for word
 *
 * "Now: …", the cadence cue, "Holding … W." and its two other forms, and the
 * status line "Riding — 14 min of 30 min" moved into the card from
 * `ride/WorkoutPanel.tsx` §`riding` without a word changed (#3658), and
 * #3619 has since given the holding sentence a fourth form, `ON_A_FLAT_ROAD`,
 * for a free stretch ridden as a flat road: the readings are
 * a larger copy, and the sentence is the statement of what the machine
 * holds (trainer-control text). The status line is last and muted: the
 * graph's caption carries the clock too.
 *
 * ## No live region, no heading, no clock of its own
 *
 * `RideAnnouncer` speaks the block change, and a second voice here would be
 * #445's defect. Every value is a function of the snapshot, so a paused
 * workout keeps every number and nothing counts down by itself.
 *
 * ## Finished: no card
 *
 * The finished state is #3669's card. Until it lands the lines this section
 * always showed are drawn as they were, outside any card, so no sentence is
 * lost on the way there.
 */

/** What each player status says to a rider. */
const STATUS_TEXT: Readonly<Record<RideWorkoutSnapshot['status'], string>> = {
  idle: 'Ready',
  running: 'Riding',
  // ⚠️ Not "Stopped". A paused workout keeps every offset and resumes where it
  // left off, and telling a rider it stopped would invite them to restart a
  // session they have not lost.
  paused: 'Paused — it will pick up where you left off',
  finished: 'Finished',
};

/** The card's three labels — DRAFT for the owner (#3658). */
export const TARGET_LABEL = 'Target';
export const LEFT_LABEL = 'Left in this block';
/** #3766: the 20-minute effort's one clock, in the Target slot (the words #3685 gave it). */
export const LEFT_IN_TEST_LABEL = 'Left in the test';
const NEXT_LABEL = 'Next';
/** #3664: the Next line's label in a block's last ten seconds. ⚠️ Draft wording for the owner. */
export const NEXT_IN_LABEL = 'Next in';
/** #3664: …and in the workout's last ten seconds, where nothing comes next. */
export const ENDS_IN_LABEL = 'Ends in';

/** What follows the last block, after {@link NEXT_LABEL}. */
const WORKOUT_ENDS = 'the workout ends';

/**
 * Why the trainer holds more than the block asks, after "Holding … W."
 * (#1305): the session raised the block's target to the trainer's minimum
 * (#1297), and "Now: …" still words the block as the workout wrote it.
 */
function raisedText(workout: RideWorkoutSnapshot): string {
  return workout.raisedFromWatts === undefined
    ? ''
    : ` This block asks for ${String(workout.raisedFromWatts)} W, which is less than the lowest target this trainer accepts.`;
}

/**
 * What the trainer holds, in one sentence — moved here from `WorkoutPanel`
 * unchanged (#3658), then given its `ON_A_FLAT_ROAD` form by #3619: on the
 * flat road of a free stretch the trainer holds no target, so there are no
 * watts to name.
 *
 * ⚠️ #605's review: `holdingWatts` is the writer's last ACKNOWLEDGED write,
 * and it outlives a lost link — the workout does too (`controller.ts`
 * §`onControlLost`). Once control is gone this app cannot say what the
 * machine holds, so the line says what was last set rather than "Holding",
 * and `TrainerPanel`'s "may still be holding … can no longer tell" beside it
 * is the statement about the machine.
 */
function holdingSentence(workout: RideWorkoutSnapshot, hasControl: boolean): string {
  return workout.flatRoad === true
    ? ON_A_FLAT_ROAD
    : workout.holdingWatts === undefined
      ? 'The trainer has not confirmed a target yet.'
      : hasControl
        ? `Holding ${String(workout.holdingWatts)} W.${raisedText(workout)}`
        : `The trainer was last set to ${String(workout.holdingWatts)} W.`;
}

/**
 * The cadence cue line (#2302): `"Cadence cue: 60–65 rpm"`. A cue, said as
 * one: the rider is asked, the trainer is not told.
 */
function cadenceCueLine(cue: NonNullable<RideWorkoutSnapshot['cadence']>): string {
  return `Cadence cue: ${workoutCadenceText(cue)}`;
}

/** "Riding — 14 min of 30 min", the section's first line before #3658. */
function statusLine(workout: RideWorkoutSnapshot): string {
  return `${STATUS_TEXT[workout.status]} — ${durationText(workout.elapsedSeconds)} of ${durationText(
    workout.totalSeconds,
  )}`;
}

/**
 * The plan's watts for a step, when the snapshot has a threshold: one number
 * for a steady step, its two ends for a ramp. None for a free ride (the plan
 * asks for nothing) or a heart-rate hold (the hold sets the watts as it goes,
 * and its range in bpm is what the step says).
 */
function planWattsText(step: StepView, thresholdWatts: number | undefined): string | undefined {
  if (step.planWatts === undefined) return undefined;
  if (step.kind === 'steady') return `${String(step.planWatts)} W`;
  if (
    step.kind === 'ramp' &&
    step.toShare !== undefined &&
    thresholdWatts !== undefined &&
    Number.isFinite(thresholdWatts)
  ) {
    return `${String(step.planWatts)}–${String(Math.round(step.toShare * thresholdWatts))} W`;
  }
  return undefined;
}

/**
 * What comes next, after {@link NEXT_LABEL}: "2 min at 55% · 138 W", or
 * {@link WORKOUT_ENDS} in the last block. The watts are the PLAN's, under
 * the label that says it is the next block, never the trainer's.
 */
function nextText(next: StepView | undefined, thresholdWatts: number | undefined): string {
  if (next === undefined) return WORKOUT_ENDS;
  const watts = planWattsText(next, thresholdWatts);
  const sentence = stepSentence(next);
  return watts === undefined ? sentence : `${sentence} · ${watts}`;
}

/**
 * The threshold the protocol sentence words its watts against — #3765: a
 * snapshot's threshold that is not a positive, finite number of watts is
 * treated as none, so the sentence says the protocol without numbers.
 * `watts()` throws on a negative or non-finite value, and a throw here would
 * blank the whole card behind its `RenderBoundary`; a threshold of 0 W would
 * word the ramp as "+0 W each minute", which is not what the trainer does.
 */
/**
 * The card's Next line — #3664: in a block's last ten seconds
 * (`countdown.ts`), "Next in 0:07" and the step, or "Ends in 0:07" where the
 * workout ends. The label changes and the seconds are drawn at the `lead`
 * size; nothing flashes, moves or changes colour (SC 2.3.1, 2.3.3), and the
 * line keeps its height (`theme.css` §"#3664"). Ordinary text, never a live
 * region: a screen reader is told the block ahead the rider's own way
 * (`ride/lookahead.ts`), and a second voice is what #445 removed.
 */
function NextLine({
  workout,
  next,
}: {
  readonly workout: RideWorkoutSnapshot;
  readonly next: StepView | undefined;
}): JSX.Element {
  const counting = countdown(workout);
  if (counting === undefined) {
    return (
      <p className="oyl-workout-now__next">
        <span className="oyl-metric__label">{NEXT_LABEL}</span>
        <VisuallyHidden>:</VisuallyHidden> <strong>{nextText(next, workout.thresholdWatts)}</strong>
      </p>
    );
  }
  const ends = counting.next === undefined;
  return (
    <p className="oyl-workout-now__next" data-oyl-countdown="">
      <span className="oyl-metric__label">{ends ? ENDS_IN_LABEL : NEXT_IN_LABEL}</span>{' '}
      <span className="oyl-workout-now__countdown">
        <Reading value={formatDuration(counting.secondsLeft)} unit={undefined} />
      </span>
      {ends ? null : (
        <>
          <VisuallyHidden>:</VisuallyHidden>{' '}
          <strong>{nextText(next, workout.thresholdWatts)}</strong>
        </>
      )}
    </p>
  );
}

function protocolThreshold(thresholdWatts: number | undefined): Watts | undefined {
  return thresholdWatts !== undefined && Number.isFinite(thresholdWatts) && thresholdWatts > 0
    ? watts(thresholdWatts)
    : undefined;
}

export interface WorkoutNowProps {
  readonly workout: RideWorkoutSnapshot;
  /** Whether this app has control of the trainer: `TrainerSnapshot.hasControl`. */
  readonly hasControl: boolean;
  /**
   * #3685: a threshold test's guidance (its cue line, time left and the
   * ramp's step), drawn directly under the protocol sentence and above
   * "Now: …". Drawn by the caller; this card adds no voice of its own to it.
   */
  readonly testGuidance?: ReactNode;
  /**
   * #3685: the 20-minute test's effort, ridden at the rider's own pace with
   * the pace guide in the band's place. The card then draws no `Target`
   * reading: the trainer is sent no target to pace by, and the effort's
   * screen says "Target" nowhere. "Holding … W." still says what it holds.
   *
   * #3766: and the time left in the test (`test-guidance.ts`
   * §`timeLeftSeconds`) is drawn in the Target reading's slot, as the card's
   * only clock. The effort is one block, so "Left in this block" said the same
   * time beside it; the card now draws only one of the two.
   */
  readonly selfPaced?: { readonly leftInTestSeconds: number } | undefined;
}

/**
 * The card. ⚠️ **A card that throws draws nothing and takes nothing with it**
 * (`RenderBoundary`, as `TargetBand` is): it sits under *End workout*.
 */
export function WorkoutNow(props: WorkoutNowProps): JSX.Element {
  return (
    <RenderBoundary fallback={null}>
      <Drawn {...props} />
    </RenderBoundary>
  );
}

/** One large reading: its label and value seen, one sentence heard (`MetricGrid`'s pattern). */
function NowReading({
  label,
  value,
  unit,
  heard,
}: {
  readonly label: string;
  readonly value: string;
  readonly unit: string | undefined;
  readonly heard: string;
}): JSX.Element {
  return (
    <div className="oyl-workout-now__reading" data-oyl-workout-now-reading={label}>
      <span className="oyl-metric__label" aria-hidden="true">
        {label}
      </span>
      <span className="oyl-workout-now__value" aria-hidden="true">
        <Reading value={value} unit={unit} size="metric" />
      </span>
      <VisuallyHidden>{heard}</VisuallyHidden>
    </div>
  );
}

function Drawn({ workout, hasControl, testGuidance, selfPaced }: WorkoutNowProps): JSX.Element {
  const step = workout.status === 'finished' ? undefined : nowNext(workout);
  const now =
    workout.nowRiding === undefined ? null : (
      <p>
        Now: {workout.nowRiding}
        {step?.current === undefined
          ? null
          : ` · block ${String(step.current.number)} of ${String(step.current.of)}`}
      </p>
    );
  const protocol =
    workout.test === undefined ? null : (
      // #3681: what the test asks of the rider, with the watts the trainer
      // is sent, directly above "Now: …". Kept on the screen: it says what the
      // trainer will do. Not `live`: the block change is already announced by
      // the one announcer (#445), and a second writer is what #445 removed.
      <p data-oyl-kept-visible="" data-oyl-test-protocol="">
        {protocolSentence(
          workout.test.kind,
          workout.test.stage,
          protocolThreshold(workout.thresholdWatts),
        )}
      </p>
    );
  const cadence =
    workout.cadence === undefined ? null : (
      // #2302: the stretch's advisory cadence cue, under the block it is part
      // of. Never a target: the trainer is told power and nothing else.
      <p data-oyl-cadence-cue="">{cadenceCueLine(workout.cadence)}</p>
    );
  // #3832: in a test's cool-down the trainer card's sentence is the one said
  // about the trainer — its release, once confirmed (`TrainerPanel.tsx`
  // §`testOver`) — and a "Holding 50 W." here beside "released" there was the
  // screen saying two things. The Target reading above still gives the number.
  const holding =
    workout.test?.stage === 'cool-down' ? null : (
      <p className="oyl-workout-now__holding">{holdingSentence(workout, hasControl)}</p>
    );
  if (step === undefined) {
    // Finished: no card (#3669's), the lines as they were, so none is lost meanwhile.
    return (
      <>
        <p>{statusLine(workout)}</p>
        {protocol}
        {testGuidance}
        {now}
        {cadence}
        {holding}
      </>
    );
  }
  // ⚠️ The trainer's own control as well as the snapshot's: the sentence
  // under the reading is written from `hasControl`, so the two can never
  // disagree about whether a number is vouched for.
  const target = hasControl ? step.heldWatts : undefined;
  const left = step.leftInStepSeconds;
  return (
    <div className="oyl-workout-now" data-oyl-workout-now="">
      <div className="oyl-workout-now__readings">
        {selfPaced === undefined ? (
          <>
            <NowReading
              label={TARGET_LABEL}
              value={target === undefined ? NO_READING : String(target)}
              unit={target === undefined ? undefined : 'W'}
              heard={`${TARGET_LABEL}: ${target === undefined ? 'none confirmed' : `${String(target)} W`}`}
            />
            <NowReading
              label={LEFT_LABEL}
              value={left === undefined ? NO_READING : formatDuration(left)}
              unit={undefined}
              heard={`${LEFT_LABEL}: ${left === undefined ? 'none' : formatDuration(left)}`}
            />
          </>
        ) : (
          // #3766: the 20-minute effort — no Target (#3685), and the test's
          // time left in its slot as the one clock: the effort is one block.
          <NowReading
            label={LEFT_IN_TEST_LABEL}
            value={formatDuration(selfPaced.leftInTestSeconds)}
            unit={undefined}
            heard={`${LEFT_IN_TEST_LABEL}: ${formatDuration(selfPaced.leftInTestSeconds)}`}
          />
        )}
      </div>
      {protocol}
      {testGuidance}
      {now}
      {cadence}
      {holding}
      <NextLine workout={workout} next={step.next} />
      <p className="oyl-workout-now__status">{statusLine(workout)}</p>
    </div>
  );
}
