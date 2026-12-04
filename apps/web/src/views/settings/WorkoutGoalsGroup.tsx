// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Settings → Workout goals — #3642: the TYPED goals that bound a heart-rate
 * hold (#1237). Moved here from `views/SettingsView.tsx` unchanged.
 */

import type { JSX } from 'react';

import { WorkoutGoalsPanel } from '../../workout-goals/WorkoutGoalsPanel';
import type { SettingsViewProps } from '../SettingsView';

/** What the Workout goals group is handed. */
export type WorkoutGoalsGroupProps = Pick<SettingsViewProps, 'workoutGoals'>;

/** Settings → Workout goals. */
export function WorkoutGoalsGroup({ workoutGoals }: WorkoutGoalsGroupProps): JSX.Element {
  return <WorkoutGoalsPanel port={workoutGoals} />;
}
