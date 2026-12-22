// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * **One end action, for every rider** — Owner decision D1, #3833.
 *
 * The Ride screen over a stub controller's snapshot, in each state D1 shapes:
 * a threshold test's cool-down (recording, paused, and asking to discard) and
 * an ordinary workout. Asserted by role and by the primary class, as #668's
 * hierarchy is: the cool-down screen has exactly one primary, *Finish and save
 * ride*; *Discard ride* is secondary; no press but *Discard ride* opens a
 * question. What each press does to the trainer and the store is
 * `threshold-end.store.test.tsx`'s to assert, against the real controller.
 */

import {
  expandWorkout,
  RAMP_TEST,
  seconds,
  tailorWorkout,
  TEST_OVER_REASON,
  thresholdShare,
  type Workout,
} from '@onyourleft/domain';
import { afterEach, describe, expect, it } from 'vitest';

import { accessibleName, auditAccessibility, formatViolations } from '../a11y/audit';
import { PRIMARY_BUTTON_SELECTOR } from '../a11y/button-hierarchy';
import { activateWithKeyboard, mount, queryAll, settle, type Mounted } from '../testing/mount';
import { RideView } from '../views/RideView';

import type { RideSnapshot, RideWorkoutSnapshot } from './controller';
import { ridingSnapshot, stubRideController } from './testing';
import { END_AND_SAVE, FINISH_AND_SAVE, KEEP_RIDING_WITHOUT, MORE } from './WorkoutPanel';

const ramp = tailorWorkout(RAMP_TEST.template, {});

/** The ramp's cool-down, after *Stop the test* on step 10. */
const coolDown: RideWorkoutSnapshot = {
  name: ramp.name,
  status: 'running',
  elapsedSeconds: 480 + 9 * 60 + 30,
  totalSeconds: 480 + 24 * 60 + 600,
  holdingWatts: undefined,
  nowRiding: 'Cool-down, at your own pace',
  fault: undefined,
  rescue: undefined,
  timeline: expandWorkout(ramp),
  thresholdWatts: 250,
  test: { kind: 'ramp', stage: 'cool-down', endedBy: 'done', over: TEST_OVER_REASON },
};

const sweetSpot: Workout = {
  name: 'Sweet spot',
  blocks: [{ kind: 'steady', seconds: seconds(720), target: thresholdShare(0.9) }],
};

/** An ordinary workout, five minutes in. */
const ordinary: RideWorkoutSnapshot = {
  name: sweetSpot.name,
  status: 'running',
  elapsedSeconds: 300,
  totalSeconds: 720,
  holdingWatts: 225,
  nowRiding: '12 min at 90%',
  fault: undefined,
  rescue: undefined,
  timeline: expandWorkout(sweetSpot),
};

let mounted: Mounted | undefined;
afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

async function screen(snapshot: RideSnapshot): Promise<ReturnType<typeof stubRideController>> {
  mounted?.unmount();
  const stub = stubRideController(snapshot);
  mounted = await mount(
    <main>
      <h1>Ride</h1>
      <RideView controller={stub.controller} />
    </main>,
  );
  await settle();
  return stub;
}

const primaries = (): string[] =>
  queryAll<HTMLElement>(document, PRIMARY_BUTTON_SELECTOR).map((each) => accessibleName(each));

const buttonNames = (): string[] =>
  queryAll<HTMLElement>(document, 'button').map((each) => accessibleName(each));

function button(name: string): HTMLButtonElement {
  const found = queryAll<HTMLButtonElement>(document, 'button').find(
    (each) => accessibleName(each) === name,
  );
  if (found === undefined) throw new Error(`no “${name}”`);
  return found;
}

const audit = (): string => formatViolations(auditAccessibility(document));

describe('a threshold test’s cool-down: one screen, one primary — D1, #3833', () => {
  it('recording: Finish and save ride is the one primary, Discard ride beside it, and no Stop', async () => {
    const stub = await screen({ ...ridingSnapshot(), workout: coolDown });
    expect(primaries()).toEqual([FINISH_AND_SAVE]);
    const finish = button(FINISH_AND_SAVE);
    expect(finish.tagName).toBe('BUTTON');
    expect(button('Discard ride').className).toContain('oyl-button--secondary');
    // *Stop* would be a third way to end it.
    expect(buttonNames()).not.toContain('Stop');
    expect(audit()).toBe('');

    await activateWithKeyboard(finish);
    // One press, straight to the save: no question asked of the controller.
    expect(stub.calls.finishAndSave).toBe(1);
    expect(stub.calls.armStop).toBe(0);
  });

  it('paused (the rider stopped pedalling): Resume steps down, so there is still one primary', async () => {
    await screen({
      ...ridingSnapshot(),
      phase: 'paused',
      workout: { ...coolDown, status: 'paused' },
    });
    expect(primaries()).toEqual([FINISH_AND_SAVE]);
    expect(button('Resume').className).toContain('oyl-button--secondary');
    expect(audit()).toBe('');
  });

  it('Discard ride only asks: the question’s Keep riding is then the one primary', async () => {
    const stub = await screen({ ...ridingSnapshot(), workout: coolDown });
    await activateWithKeyboard(button('Discard ride'));
    expect(stub.calls.armStop).toBe(1);
    expect(stub.calls.armDiscard).toBe(1);
    expect(stub.calls.confirmDiscard).toBe(0);

    await screen({
      ...ridingSnapshot(),
      stopArmed: true,
      discardArmed: true,
      workout: coolDown,
    });
    expect(primaries()).toEqual(['Keep riding']);
    expect(button(FINISH_AND_SAVE).className).toContain('oyl-button--secondary');
    expect(audit()).toBe('');
  });
});

describe('an ordinary workout: End workout and save, and More — D1, #3833', () => {
  it('one press saves with no question, and Keep riding without the workout is under More', async () => {
    const stub = await screen({ ...ridingSnapshot(), workout: ordinary });
    // Never a primary mid-workout: one press there ends the ride.
    expect(button(END_AND_SAVE).className).toContain('oyl-button--secondary');
    expect(buttonNames()).not.toContain(KEEP_RIDING_WITHOUT);
    const more = document.querySelector<HTMLDetailsElement>('[data-oyl-workout-more]');
    expect(more?.querySelector('summary')?.textContent).toBe(MORE);
    expect(audit()).toBe('');

    await activateWithKeyboard(button(END_AND_SAVE));
    expect(stub.calls.finishAndSave).toBe(1);
    expect(stub.calls.armStop).toBe(0);
    expect(stub.calls.endWorkout).toBe(0);

    if (more === null) throw new Error('no More');
    more.open = true;
    more.dispatchEvent(new Event('toggle'));
    await settle();
    await activateWithKeyboard(button(KEEP_RIDING_WITHOUT));
    expect(stub.calls.endWorkout).toBe(1);
    expect(stub.calls.finishAndSave).toBe(1);
    expect(audit()).toBe('');
  });
});
