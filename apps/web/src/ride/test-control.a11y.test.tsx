// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * A threshold test's one control on the Ride screen — #3677: a `button` named
 * by its visible label, described by the line under it, and the SAME element
 * whatever the stage says, so a stage that changes its label never moves
 * focus. What each press writes to the trainer is
 * `workout/session-threshold-test.test.ts`'s and
 * `ride/threshold-test-ride.store.test.tsx`'s to assert.
 */

import {
  expandWorkout,
  RAMP_TEST,
  tailorWorkout,
  TEST_OVER_REASON,
  unixSeconds,
  watts,
} from '@onyourleft/domain';
import { workoutId, type WorkoutRecord } from '@onyourleft/store';
import { ATHLETE_A } from '@onyourleft/store/testing';
import { afterEach, describe, expect, it } from 'vitest';

import { accessibleName } from '../a11y/audit';
import { mount, queryAll, settle, type Mounted } from '../testing/mount';
import { workoutStub } from '../workouts/testing';

import type { RideTestSnapshot, RideWorkoutSnapshot, TrainerSnapshot } from './controller';
import { TrainerPanel } from './TrainerPanel';
import { WorkoutPanel } from './WorkoutPanel';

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

const at = (test: RideTestSnapshot | undefined): RideWorkoutSnapshot => ({
  name: workout.name,
  status: 'running',
  elapsedSeconds: 600,
  totalSeconds: 2520,
  holdingWatts: 150,
  nowRiding: '1 min at 60%',
  fault: undefined,
  rescue: undefined,
  timeline: expandWorkout(workout),
  thresholdWatts: 250,
  test,
});

let mounted: Mounted | undefined;
afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

const calls = { end: 0, finish: 0 };

const panel = (snapshot: RideWorkoutSnapshot) => (
  <WorkoutPanel
    trainer={trainer}
    workout={snapshot}
    port={workoutStub(ATHLETE_A, [record])}
    thresholdPower={watts(250)}
    onStart={() => undefined}
    onEnd={() => {
      calls.end += 1;
    }}
    onFinishTestEffort={() => {
      calls.finish += 1;
    }}
  />
);

const theControl = (): HTMLButtonElement => {
  const found = queryAll<HTMLButtonElement>(document, '.oyl-workout-controls button')[0];
  if (found === undefined) throw new Error('no control');
  return found;
};

const description = (button: HTMLElement): string => {
  const id = button.getAttribute('aria-describedby');
  return id === null ? '' : (document.getElementById(id)?.textContent ?? '');
};

describe('Stop the test, for a screen-reader user — #3677', () => {
  it('is a button named by its label, described by the line under it, and keeps focus as the stage changes', async () => {
    mounted = await mount(
      panel(at({ kind: 'ramp', stage: 'warm-up', endedBy: undefined, over: undefined })),
    );
    await settle();
    const button = theControl();
    expect(button.tagName).toBe('BUTTON');
    expect(accessibleName(button)).toBe('Stop the test');
    expect(description(button)).toBe('Stopping in the warm-up makes no estimate.');
    button.focus();

    await mounted.rerender(
      panel(at({ kind: 'ramp', stage: 'effort', endedBy: undefined, over: undefined })),
    );
    await settle();
    expect(theControl()).toBe(button);
    expect(document.activeElement).toBe(button);
    expect(accessibleName(button)).toBe('Stop the test');
    expect(description(button)).toBe(
      'Press when you cannot hold the target. A ramp ends when you stop, so your result counts.',
    );

    await mounted.rerender(
      panel(at({ kind: 'ramp', stage: 'cool-down', endedBy: 'done', over: TEST_OVER_REASON })),
    );
    await settle();
    expect(theControl()).toBe(button);
    expect(document.activeElement).toBe(button);
    expect(accessibleName(button)).toBe('End the cool-down');
    expect(button.hasAttribute('aria-describedby')).toBe(false);
  });

  it('the 20-minute effort says that stopping early makes no estimate', async () => {
    mounted = await mount(
      panel(at({ kind: 'twenty-minute', stage: 'effort', endedBy: undefined, over: undefined })),
    );
    await settle();
    expect(description(theControl())).toBe(
      'Stopping before the twenty minutes are up makes no estimate. That is fine.',
    );
  });

  it('ends the effort in the effort, and the workout in the warm-up and the cool-down', async () => {
    calls.end = 0;
    calls.finish = 0;
    mounted = await mount(
      panel(at({ kind: 'ramp', stage: 'warm-up', endedBy: undefined, over: undefined })),
    );
    await settle();
    theControl().click();
    await mounted.rerender(
      panel(at({ kind: 'ramp', stage: 'effort', endedBy: undefined, over: undefined })),
    );
    theControl().click();
    await mounted.rerender(
      panel(at({ kind: 'ramp', stage: 'cool-down', endedBy: 'done', over: TEST_OVER_REASON })),
    );
    theControl().click();
    expect(calls).toEqual({ end: 2, finish: 1 });
  });

  it('a workout that is not a test keeps End workout, with no line', async () => {
    mounted = await mount(panel(at(undefined)));
    await settle();
    expect(accessibleName(theControl())).toBe('End workout');
    expect(theControl().hasAttribute('aria-describedby')).toBe(false);
    expect(document.querySelector('[data-oyl-test-control-line]')).toBeNull();
  });

  it('how the test ended is on the screen, and not a live region of its own', async () => {
    // #3832: the trainer card says it, in its target sentence's place, and
    // the test panel no longer says it beside that card.
    mounted = await mount(
      <>
        <TrainerPanel
          trainer={trainer}
          onRequestControl={() => undefined}
          onSetTargetPower={() => undefined}
          onClearTarget={() => undefined}
          workoutOwnsTarget
          announcementsOn={false}
          testOver={TEST_OVER_REASON}
          flatRoad={false}
        />
        {panel(
          at({ kind: 'ramp', stage: 'cool-down', endedBy: 'stalled', over: TEST_OVER_REASON }),
        )}
      </>,
    );
    await settle();
    const holders = queryAll(document, 'p').filter((each) =>
      (each.textContent ?? '').includes(TEST_OVER_REASON),
    );
    expect(holders).toHaveLength(1);
    expect(holders[0]?.closest('[aria-live], [role="status"], [role="alert"]')).toBeNull();
  });
});

describe('how the test ended, through the Ride screen’s one region — #3677', () => {
  const region = (): string =>
    document.querySelector('[data-oyl-announcer="ride"]')?.textContent ?? '<no region>';

  it('is said when the effort ends early, and not on a screen opened after it', async () => {
    mounted = await mount(
      panel(at({ kind: 'ramp', stage: 'effort', endedBy: undefined, over: undefined })),
    );
    await settle();
    expect(region()).toBe('');
    await mounted.rerender(
      panel(at({ kind: 'ramp', stage: 'cool-down', endedBy: 'stalled', over: TEST_OVER_REASON })),
    );
    await settle();
    expect(region()).toBe(TEST_OVER_REASON);
    mounted.unmount();

    // #394's rule: a screen navigated back to says nothing it did not see change.
    mounted = await mount(
      panel(at({ kind: 'ramp', stage: 'cool-down', endedBy: 'stalled', over: TEST_OVER_REASON })),
    );
    await settle();
    expect(region()).toBe('');
  });

  it('is not said for a test that ran its course', async () => {
    mounted = await mount(
      panel(at({ kind: 'ramp', stage: 'effort', endedBy: undefined, over: undefined })),
    );
    await settle();
    await mounted.rerender(
      panel(at({ kind: 'ramp', stage: 'cool-down', endedBy: undefined, over: undefined })),
    );
    await settle();
    expect(region()).not.toContain(TEST_OVER_REASON);
  });
});

describe('a threshold test is offered no start but its own — #3677', () => {
  it('has no Skip warm-up and no Start later in it, which the controller would refuse', async () => {
    mounted = await mount(
      <WorkoutPanel
        trainer={trainer}
        workout={undefined}
        port={workoutStub(ATHLETE_A, [record])}
        thresholdPower={watts(250)}
        onStart={() => undefined}
        onEnd={() => undefined}
      />,
    );
    await settle();
    const buttons = queryAll(document, 'button').map((each) => each.textContent ?? '');
    expect(buttons.some((each) => each.startsWith('Ride Ramp test'))).toBe(true);
    expect(buttons.some((each) => each.startsWith('Skip warm-up'))).toBe(false);
    expect(document.querySelector('[data-oyl-start-at]')).toBeNull();
  });
});
