// SPDX-License-Identifier: AGPL-3.0-or-later

import type { JSX } from 'react';

import { Reading } from '../design/Reading';
import { VisuallyHidden } from '../design/VisuallyHidden';
import { formatDuration } from '../format';
import type { RideWorkoutSnapshot } from '../ride/controller';

import {
  BLOCKS_RIDDEN_LABEL,
  STILL_RECORDING,
  TIME_LABEL,
  WORKOUT_COMPLETE,
} from './workout-done-text';

/**
 * A workout ridden to its end, as a card in the Now card's place — #3669: that
 * it is complete, its time, and what became of its blocks.
 *
 * Every number is the snapshot's: the time is the workout's own clock, the one
 * the Now card and the graph count on, and the blocks are the log the ride
 * saves (`ride/controller.ts` §`RideWorkoutSnapshot.done`). No averages: those
 * are worked out at the save, on the activity's page.
 *
 * ⚠️ **It says nothing about the trainer.** What the machine holds after the
 * release is `ride/TrainerPanel.tsx`'s sentence, which stands where it was.
 *
 * Not a heading and not a live region: `RideAnnouncer` says
 * "Workout complete." once, and a second voice is #445's defect.
 */

/** One figure: its label over its value, heard as "Time: 30:00". */
function Figure({
  label,
  value,
  unit,
}: {
  readonly label: string;
  readonly value: string;
  readonly unit?: string;
}): JSX.Element {
  return (
    <div className="oyl-workout-done__figure" data-oyl-workout-done-figure={label}>
      <span className="oyl-metric__label">{label}</span>
      <VisuallyHidden>: </VisuallyHidden>
      <Reading value={value} unit={unit} />
    </div>
  );
}

export function WorkoutDone({ workout }: { readonly workout: RideWorkoutSnapshot }): JSX.Element {
  const { done } = workout;
  return (
    <div className="oyl-workout-done" data-oyl-workout-done="">
      <p className="oyl-workout-done__title">{WORKOUT_COMPLETE}</p>
      <div className="oyl-workout-done__figures">
        <Figure label={TIME_LABEL} value={formatDuration(workout.elapsedSeconds)} />
        {done === undefined ? null : (
          <Figure
            label={BLOCKS_RIDDEN_LABEL}
            value={String(done.ridden)}
            unit={`of ${String(done.of)}`}
          />
        )}
      </div>
      {done === undefined || done.cutShort + done.skipped + done.eased === 0 ? null : (
        <p className="oyl-workout-done__counts">
          {`${String(done.cutShort)} cut short · ${String(done.skipped)} skipped · ${String(
            done.eased,
          )} eased`}
        </p>
      )}
      <p>{STILL_RECORDING}</p>
    </div>
  );
}
