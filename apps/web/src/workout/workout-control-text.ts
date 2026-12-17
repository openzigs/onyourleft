// SPDX-License-Identifier: AGPL-3.0-or-later

import type { RideWorkoutSnapshot, TrainerSnapshot } from '../ride/controller';

/**
 * The safety notice the Ride screen shows while a workout runs — Owner
 * decision D4 (#3837). The words are the owner's ruling of 2026-12-15.
 *
 * Trainer control is a safety issue (CLAUDE.md §6): while a workout runs it
 * writes the trainer's resistance, and the rider is told so — the label — with
 * the one control that takes the load off — the sentence. *Pause* eases the trainer to its
 * lowest target (`workout/session.ts` §"Easing the trainer inside the
 * workout"), in every workout state, which is why it is the control named:
 * *Stop* is not on a threshold test's cool-down screen (D1, #3833).
 *
 * One module for the words, so the notice on the screen (`RideView.tsx`) and
 * the sentence the ride's one region says once (`RideAnnouncer.tsx`,
 * `workout-control`) cannot drift apart.
 */

/** The notice's label. */
export const WORKOUT_CONTROL_LABEL = 'Workout in control';

/**
 * The notice's sentence: true in every state a workout runs in, its cool-down
 * included. ⚠️ Short on purpose, and that is measured: with the label it is
 * one line beside the Live heading on the landscape tablet, where a longer one
 * put the running workout's graph under the fold (`rideview.browser.spec.ts`
 * §"#1307").
 */
export const WORKOUT_CONTROL_TEXT = 'Pause eases the trainer.';

/** What the ride's one region says, once, when a workout takes the trainer. */
export const WORKOUT_CONTROL_SPOKEN = `${WORKOUT_CONTROL_LABEL}: ${WORKOUT_CONTROL_TEXT}`;

/**
 * Whether the notice stands: a workout is loaded and not finished, AND it has
 * the trainer — the owner's ruling of 2026-12-15, so the notice never claims a
 * control the workout does not have. Not while control is lost
 * (`hasControl` false: taken back, released, no trainer at all), and not
 * while the workout is held for its trainer's link (#2669's carry-on:
 * `reconnecting`, `pedal` or `refused`, when nothing is written). Back once
 * control is, or the held workout has `resumed`.
 *
 * One predicate for the screen (`RideView.tsx`) and the ride's one region
 * (`RideAnnouncer.tsx`), so the notice and its one saying cannot disagree.
 */
export function workoutInControl(
  trainer: Pick<TrainerSnapshot, 'hasControl'>,
  workout: Pick<RideWorkoutSnapshot, 'status' | 'carryOn'> | undefined,
): boolean {
  return (
    workout !== undefined &&
    workout.status !== 'finished' &&
    trainer.hasControl &&
    (workout.carryOn === undefined || workout.carryOn === 'resumed')
  );
}
