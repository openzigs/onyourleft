// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Where a rider may start a workout — #3616, the owner's ruling of
 * 2026-12-01: *"The rider can choose where a workout starts, at a step or a
 * time into it, for example after the warm-up."*
 *
 * A **step** is one of the workout's own blocks — a warm-up, a set of
 * intervals, a cool-down — as the Workouts screen lists them, and it starts
 * where that block starts in the plan. A **time** is minutes into the plan.
 * *Skip warm-up* is the second step, offered only when the first is a
 * warm-up.
 *
 * Pure: the ride screen offers what this returns and hands the chosen offset
 * to `RideController.rideWorkout` as `WorkoutChoices.startAt`. It writes
 * nothing; the player refuses an offset outside the plan in any case
 * (`@onyourleft/domain` §`WorkoutPlayer.start`).
 */

import {
  expandWorkout,
  seconds,
  workoutBlockText,
  type Seconds,
  type Workout,
} from '@onyourleft/domain';

import { formatDuration } from '../format';

/** One step a workout may be started at. */
export interface StartStep {
  /** The step's number, from 1, as the ride's page numbers its blocks. */
  readonly number: number;
  /** Where it starts in the plan. */
  readonly at: Seconds;
  /** `"Step 2: Openers, 10:00 in"` — its label, or what it rides, and where. */
  readonly text: string;
}

/** Whether a block's label names a warm-up: "Warm-up", "Warm up", "warmup". */
function isWarmUp(label: string | undefined): boolean {
  return label !== undefined && /^warm[\s-]?up$/iu.test(label.trim());
}

/**
 * Every step after the first, in order: the first is the beginning, which
 * the workout's own *Ride* already is.
 */
export function startSteps(workout: Workout): readonly StartStep[] {
  const timeline = expandWorkout(workout);
  return workout.blocks.flatMap((block, index): StartStep[] => {
    if (index === 0) return [];
    const at = timeline.segments.find((segment) => segment.block === index)?.startsAt;
    if (at === undefined) return [];
    const name = block.label ?? workoutBlockText(block);
    return [
      {
        number: index + 1,
        at,
        text: `Step ${String(index + 1)}: ${name}, ${formatDuration(at)} in`,
      },
    ];
  });
}

/**
 * Where *Skip warm-up* starts the workout — the second step — or `undefined`
 * when the first step is not a warm-up, or is the whole workout.
 */
export function skipWarmUpAt(workout: Workout): Seconds | undefined {
  const first = workout.blocks[0];
  if (first === undefined || !isWarmUp(first.label)) return undefined;
  return startSteps(workout)[0]?.at;
}

/**
 * A time the rider typed, in whole minutes, as an offset into the plan — or
 * `undefined` for anything that is not a whole number of minutes from nought
 * up to before the plan's end.
 */
export function startAtMinutes(typed: string, workout: Workout): Seconds | undefined {
  const text = typed.trim();
  if (!/^\d+$/u.test(text)) return undefined;
  const at = Number(text) * 60;
  return at < expandWorkout(workout).totalSeconds ? seconds(at) : undefined;
}
