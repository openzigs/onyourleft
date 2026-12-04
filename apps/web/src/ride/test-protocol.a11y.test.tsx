// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * A threshold test's protocol sentence on the Ride screen is plain text, read
 * before *"Now: …"*, and is NOT a live region — #3681.
 *
 * The block change is already announced by the Ride screen's one announcer
 * (`RideAnnouncer.tsx`); a second writer into the accessibility tree is what
 * #445 removed, so the sentence is offered to a screen-reader user in the
 * reading order and nowhere else.
 */

import { expandWorkout, RAMP_TEST, tailorWorkout, unixSeconds, watts } from '@onyourleft/domain';
import { workoutId, type WorkoutRecord } from '@onyourleft/store';
import { ATHLETE_A } from '@onyourleft/store/testing';
import { afterEach, describe, expect, it } from 'vitest';

import { isHiddenFromAssistiveTechnology } from '../a11y/audit';
import { mount, settle, type Mounted } from '../testing/mount';
import { workoutStub } from '../workouts/testing';
import { protocolSentence } from '../workout/test-protocol-text';

import type { RideWorkoutSnapshot, TrainerSnapshot } from './controller';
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

/** The ramp in its fifth step, as the controller reports it. */
const IN_THE_EFFORT: RideWorkoutSnapshot = {
  name: workout.name,
  status: 'running',
  elapsedSeconds: 480 + 4 * 60 + 30,
  totalSeconds: 480 + 24 * 60 + 600,
  holdingWatts: 210,
  nowRiding: '1 min at 84%',
  fault: undefined,
  rescue: undefined,
  timeline: expandWorkout(workout),
  thresholdWatts: 250,
  test: { kind: 'ramp', stage: 'effort', endedBy: undefined, over: undefined },
};

let mounted: Mounted | undefined;
afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

describe('the protocol sentence, for a screen-reader user — #3681', () => {
  it('is plain text in the reading order before “Now:”, and not a live region', async () => {
    mounted = await mount(
      <WorkoutPanel
        trainer={trainer}
        workout={IN_THE_EFFORT}
        port={workoutStub(ATHLETE_A, [record])}
        thresholdPower={watts(250)}
        onStart={() => undefined}
        onEnd={() => undefined}
      />,
    );
    await settle();

    const line = document.querySelector('[data-oyl-test-protocol]');
    expect(line?.tagName).toBe('P');
    expect(line?.textContent).toBe(protocolSentence('ramp', 'effort', watts(250)));
    // Not a live region itself, and inside none.
    expect(line?.closest('[aria-live], [role="status"], [role="alert"], [role="log"]')).toBeNull();
    expect(line?.querySelector('[aria-live], [role]')).toBeNull();

    // In the reading order, before "Now:" — and nothing stands between them.
    const now = [...document.querySelectorAll('p')].find((each) =>
      (each.textContent ?? '').startsWith('Now: '),
    );
    expect(now).toBeDefined();
    if (line === null || now === undefined) return;
    expect(line.compareDocumentPosition(now) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(line.nextElementSibling).toBe(now);
    expect(isHiddenFromAssistiveTechnology(line)).toBe(false);
  });
});
