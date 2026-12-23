// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What the Ride screen says once a workout has been ridden to its end — #3669.
 * One module, so the card (`WorkoutDone.tsx`), the graph's caption
 * (`workout-graph.ts`) and the ride's one spoken sentence
 * (`ride/RideAnnouncer.tsx`) say it in the same words.
 *
 * ⚠️ The words of the issue's redesign — DRAFT for the owner.
 */
export const WORKOUT_COMPLETE = 'Workout complete';
export const TIME_LABEL = 'Time';
export const BLOCKS_RIDDEN_LABEL = 'Blocks ridden';
export const STILL_RECORDING =
  "Your ride is still recording. Stop it to save the ride and see each block's figures.";
