// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The safety notice the Ride screen shows while a workout runs — Owner
 * decision D4 (#3837). ⚠️ Draft wording for the owner.
 *
 * Trainer control is a safety issue (CLAUDE.md §6): while a workout runs it
 * writes the trainer's resistance, and the rider is told so — the label — with
 * the one control that takes the load off at once — the sentence. *Pause* eases the trainer to its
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
export const WORKOUT_CONTROL_TEXT = 'Pause eases the trainer at once.';

/** What the ride's one region says, once, when a workout starts. */
export const WORKOUT_CONTROL_SPOKEN = `${WORKOUT_CONTROL_LABEL}: ${WORKOUT_CONTROL_TEXT}`;
