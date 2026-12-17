// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * The 20-minute test on a trainer that cannot hold no target — #3686: no
 * *Ride*, and in its place the reason, then a link to the ramp. Read in that
 * order, the reason plain text (not an announcement: nothing was pressed),
 * and the panel audits clean. What is written to the trainer is
 * `threshold-test-ride.store.test.tsx`'s to assert.
 */

import {
  RAMP_TEST,
  tailorWorkout,
  TWENTY_MINUTE_TEST,
  unixSeconds,
  watts,
} from '@onyourleft/domain';
import { workoutId, type WorkoutRecord } from '@onyourleft/store';
import { ATHLETE_A } from '@onyourleft/store/testing';
import { afterEach, describe, expect, it } from 'vitest';

import { accessibleName, auditAccessibility, formatViolations } from '../a11y/audit';
import { mount, queryAll, settle, type Mounted } from '../testing/mount';
import {
  RIDE_THE_RAMP_INSTEAD,
  TWENTY_MINUTE_NEEDS_FREE_RIDE,
} from '../workout/test-protocol-text';
import { hrefForRidingBuiltIn } from '../workouts/built-in-ride';
import { EMPTY_TAILOR_DRAFT } from '../workouts/tailor';
import { workoutStub } from '../workouts/testing';

import type { TrainerSnapshot } from './controller';
import { WorkoutPanel } from './WorkoutPanel';

const workout = tailorWorkout(TWENTY_MINUTE_TEST.template, {});
const record: WorkoutRecord = {
  id: workoutId('built-in:twenty-minute-test'),
  createdBy: ATHLETE_A,
  name: workout.name,
  workout,
  createdAt: unixSeconds(1),
  updatedAt: unixSeconds(1),
};

const trainer = (canSimulate: boolean): TrainerSnapshot => ({
  paired: true,
  controllable: true,
  controlChoice: { kind: 'none' },
  canSetPower: true,
  canSimulate,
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
});

let mounted: Mounted | undefined;
afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

const audit = (): string => formatViolations(auditAccessibility(document));

async function panel(
  canSimulate: boolean,
  offer: { readonly thresholdPower?: number; readonly startingPoint?: number },
): Promise<void> {
  mounted = await mount(
    <main>
      <h1>Ride</h1>
      <h2>Trainer</h2>
      <WorkoutPanel
        trainer={trainer(canSimulate)}
        workout={undefined}
        port={workoutStub(ATHLETE_A, [])}
        thresholdPower={
          offer.thresholdPower === undefined ? undefined : watts(offer.thresholdPower)
        }
        offered={{
          status: 'offered',
          record,
          ...(offer.startingPoint === undefined
            ? {}
            : { startingPoint: watts(offer.startingPoint) }),
        }}
        onStart={() => undefined}
        onEnd={() => undefined}
      />
    </main>,
  );
  await settle();
}

const rideControls = (): string[] =>
  queryAll<HTMLButtonElement>(document, 'button')
    .map((each) => accessibleName(each))
    .filter((name) => /^(Start|Ride)\b/.test(name));

describe('the 20-minute test, not offered on this trainer — #3686', () => {
  it.each([
    ['ready to ride, against the rider’s own threshold', { thresholdPower: 250 }, undefined],
    ['from a starting point', { startingPoint: 180 }, 180],
  ] as const)('%s: the reason where Ride would be, then the ramp', async (_, offer, from) => {
    await panel(false, offer);
    expect(rideControls()).toEqual([]);
    const reason = document.querySelector<HTMLElement>('[data-oyl-not-offered]');
    if (reason === null) throw new Error('no reason');
    expect(reason.textContent).toBe(TWENTY_MINUTE_NEEDS_FREE_RIDE);
    expect(reason.closest('[aria-live], [role="status"], [role="alert"]')).toBeNull();
    const link = queryAll<HTMLAnchorElement>(document, 'a').find(
      (each) => accessibleName(each) === RIDE_THE_RAMP_INSTEAD,
    );
    if (link === undefined) throw new Error('no link to the ramp');
    // Reading order is document order: the reason, then the ramp.
    expect(reason.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(link.getAttribute('href')).toBe(
      hrefForRidingBuiltIn(
        RAMP_TEST.template,
        EMPTY_TAILOR_DRAFT,
        from === undefined ? undefined : watts(from),
      ),
    );
    expect(audit()).toBe('');
  });

  it('on a trainer that takes a flat road it is offered, and none of this is shown (the control)', async () => {
    await panel(true, { thresholdPower: 250 });
    expect(rideControls().length).toBeGreaterThan(0);
    expect(document.querySelector('[data-oyl-not-offered]')).toBeNull();
    expect(document.body.textContent).not.toContain(RIDE_THE_RAMP_INSTEAD);
  });
});
