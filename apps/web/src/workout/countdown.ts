// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The last ten seconds of a block, worked out in one place — #3664.
 *
 * The Ride screen's workout card shows what is coming and counts down
 * (`WorkoutNow.tsx`), and `ride/WorkoutPanel.tsx` plays one short note at 3,
 * 2 and 1 seconds left. Both read {@link countdown}, so the screen and the
 * notes cannot disagree about when a block ends.
 *
 * ## ⚠️ Trainer safety: this module writes nothing
 *
 * It is a function of the snapshot's `timeline` and `elapsedSeconds`, the two
 * fields the card already prints, through `now-next.ts`. It does not read,
 * delay, advance or pre-send a target: the trainer is told the next target
 * when `workout/session.ts` tells it, exactly as before. It imports nothing
 * that can reach a trainer, which `countdown.test.ts` holds by reading this
 * file's import list.
 *
 * ## No clock of its own
 *
 * Like `now-next.ts`, everything is a function of the player's own offset:
 * a paused workout's countdown stops with its clock, and none is shown or
 * played while it is paused, finished or not started.
 */

import { seconds, segmentAt } from '@onyourleft/domain';

import { nowNext, plannedElapsed, stepSentence, type NowNextInput } from './now-next';

/** How long before a block change the screen starts to say so. */
export const COUNTDOWN_SHOWN_SECONDS = 10;
/** The seconds-left values that sound a note. */
export const COUNTDOWN_NOTES = [3, 2, 1] as const;
/** A block shorter than this gets no countdown: it would be nothing but beeps. */
export const COUNTDOWN_MINIMUM_BLOCK_SECONDS = 20;

export interface Countdown {
  /** Whole seconds until the change, 1 to {@link COUNTDOWN_SHOWN_SECONDS}. */
  readonly secondsLeft: number;
  /** The player's elapsed seconds at the change: the key for "once per boundary". */
  readonly boundary: number;
  /** `stepSentence(next)`, or undefined when the workout ends at the boundary. */
  readonly next: string | undefined;
}

/**
 * The countdown to the next block change, or `undefined` unless ALL hold:
 * the workout is running (not paused, finished or idle); the time left in
 * the step, rounded up as the card shows it, is 1 to
 * {@link COUNTDOWN_SHOWN_SECONDS}; and the step is at least
 * {@link COUNTDOWN_MINIMUM_BLOCK_SECONDS} long. The end of the workout is a
 * change too, with `next` undefined.
 *
 * `NowNextInput` rather than the graph's input: `now-next.ts` reads the
 * segments' labels and holds, and the snapshot carries both.
 */
export function countdown(input: NowNextInput): Countdown | undefined {
  if (input.status !== 'running') return undefined;
  const now = nowNext(input);
  const left = now.leftInStepSeconds;
  const step = now.current;
  if (step === undefined || left === undefined) return undefined;
  if (left < 1 || left > COUNTDOWN_SHOWN_SECONDS) return undefined;
  if (step.lengthSeconds < COUNTDOWN_MINIMUM_BLOCK_SECONDS) return undefined;
  // The boundary in the player's own seconds: the step's end, less how far
  // into the timeline this offset is looked up (`plannedElapsed`, #3832),
  // plus the offset. The same number on every snapshot of one step.
  const raw = input.elapsedSeconds;
  const elapsed = Number.isFinite(raw) && raw > 0 ? raw : 0;
  const planned = plannedElapsed(elapsed, input.test);
  const segment = segmentAt(input.timeline, seconds(planned));
  if (segment === undefined) return undefined;
  return {
    secondsLeft: left,
    boundary: Math.round(elapsed + (segment.endsAt - planned)),
    next: now.next === undefined ? undefined : stepSentence(now.next),
  };
}
