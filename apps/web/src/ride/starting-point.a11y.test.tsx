// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * A threshold test offered from a starting point, for a screen-reader user —
 * #3682: the starting-point line comes before the test's *Ride* in the
 * reading order and is that button's description, and *Start again lower* is
 * a `button` named by its visible text at the Ride screen's 48 × 48 size
 * (`design/Button.tsx` §`RIDE_SIZE_CLASS`; the pixels are the browser gate's).
 * What each press writes to the trainer is
 * `ride/starting-point-ride.store.test.tsx`'s to assert.
 */

import {
  expandWorkout,
  RAMP_TEST,
  tailorWorkout,
  unixSeconds,
  watts,
  type Watts,
} from '@onyourleft/domain';
import { workoutId, type WorkoutRecord } from '@onyourleft/store';
import { ATHLETE_A } from '@onyourleft/store/testing';
import { afterEach, describe, expect, it } from 'vitest';

import { accessibleName } from '../a11y/audit';
import { RIDE_SIZE_CLASS } from '../design/Button';
import { mount, queryAll, settle, type Mounted } from '../testing/mount';
import { workoutStub } from '../workouts/testing';

import type { RideWorkoutSnapshot, TrainerSnapshot } from './controller';
import { START_AGAIN_LOWER, WorkoutPanel } from './WorkoutPanel';

const workout = tailorWorkout(RAMP_TEST.template, {});
const record: WorkoutRecord = {
  id: workoutId('built-in:ramp-test'),
  createdBy: ATHLETE_A,
  name: workout.name,
  workout,
  createdAt: unixSeconds(1),
  updatedAt: unixSeconds(1),
};

const trainer: TrainerSnapshot = {
  paired: true,
  controllable: true,
  controlChoice: { kind: 'none' },
  canSetPower: true,
  canSimulate: false,
  powerRange: undefined,
  hasControl: true,
  target: { kind: 'none' },
  requested: undefined,
  lost: undefined,
  refusal: undefined,
  releaseFault: undefined,
  easedOffTo: undefined,
  ergRescue: undefined,
  ergHeld: undefined,
};

let mounted: Mounted | undefined;
afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

const description = (button: HTMLElement): string => {
  const ids = button.getAttribute('aria-describedby');
  return ids === null
    ? ''
    : ids
        .split(' ')
        .map((id) => document.getElementById(id)?.textContent ?? '')
        .join(' ');
};

const buttons = (): HTMLButtonElement[] => queryAll<HTMLButtonElement>(document, 'button');

describe('the test offered from a starting point — #3682', () => {
  it('reads its starting-point line before its Ride, and that line is the Ride’s description', async () => {
    mounted = await mount(
      <WorkoutPanel
        trainer={trainer}
        workout={undefined}
        port={workoutStub(ATHLETE_A, [])}
        thresholdPower={undefined}
        offered={{ status: 'offered', record, startingPoint: watts(150) }}
        onStart={() => undefined}
        onEnd={() => undefined}
      />,
    );
    await settle();
    const rides = buttons().filter((each) => accessibleName(each).startsWith('Ride '));
    expect(rides.map((each) => accessibleName(each))).toEqual(['Ride Ramp test']);
    const ride = rides[0];
    if (ride === undefined) throw new Error('no Ride');
    const line = document.querySelector<HTMLElement>('[data-oyl-starting-point]');
    if (line === null) throw new Error('no starting-point line');
    // Reading order is document order: the line comes first.
    expect(line.compareDocumentPosition(ride) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(description(ride)).toBe(line.textContent);
    expect(line.textContent).toContain('starting point of 150 W');
    // Plain text, not an announcement: nothing here answers a press.
    expect(line.closest('[aria-live], [role="status"], [role="alert"]')).toBeNull();
  });
});

describe('Too hard already? Start again lower — #3682', () => {
  const riding = (
    against: 'own' | 'starting-point',
    stage: 'warm-up' | 'effort',
  ): RideWorkoutSnapshot => ({
    name: workout.name,
    status: 'running',
    elapsedSeconds: stage === 'warm-up' ? 60 : 600,
    totalSeconds: 2520,
    holdingWatts: 68,
    nowRiding: '1 min at 45%',
    fault: undefined,
    rescue: undefined,
    timeline: expandWorkout(workout),
    thresholdWatts: 150,
    against,
    test: { kind: 'ramp', stage, endedBy: undefined, over: undefined },
  });

  const lowered: Watts[] = [];
  const panel = (snapshot: RideWorkoutSnapshot) => (
    <WorkoutPanel
      trainer={trainer}
      workout={snapshot}
      port={workoutStub(ATHLETE_A, [record])}
      thresholdPower={undefined}
      onStart={() => undefined}
      onEnd={() => undefined}
      onStartAgainLower={(lower) => {
        lowered.push(lower);
      }}
    />
  );

  it('is a button named by its visible text, at the Ride screen’s size, in the warm-up', async () => {
    mounted = await mount(panel(riding('starting-point', 'warm-up')));
    await settle();
    const found = buttons().filter((each) => each.textContent === START_AGAIN_LOWER);
    expect(found).toHaveLength(1);
    const button = found[0];
    if (button === undefined) throw new Error('no Start again lower');
    expect(button.tagName).toBe('BUTTON');
    expect(accessibleName(button)).toBe(START_AGAIN_LOWER);
    expect(button.classList.contains(RIDE_SIZE_CLASS)).toBe(true);
    button.click();
    expect(lowered).toEqual([115]);
  });

  it('is not there in the effort, nor for a test ridden from the rider’s own threshold', async () => {
    mounted = await mount(panel(riding('starting-point', 'effort')));
    await settle();
    expect(buttons().some((each) => each.textContent === START_AGAIN_LOWER)).toBe(false);
    mounted.unmount();
    mounted = await mount(panel(riding('own', 'warm-up')));
    await settle();
    expect(buttons().some((each) => each.textContent === START_AGAIN_LOWER)).toBe(false);
  });
});
