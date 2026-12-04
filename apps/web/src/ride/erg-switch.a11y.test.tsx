// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * The rider's ERG switch on the Ride screen — #3619.
 *
 * ⚠️ **Trainer control is a safety question (CLAUDE.md §6)**: a rider who
 * cannot see the screen must be able to reach the switch with the keyboard,
 * hear what it does from its name, and hear that ERG is off once they press
 * it. What jsdom cannot establish — the control's size and place on a tablet,
 * and TalkBack speaking the sentence — is the browser gate's and the owner's.
 */

import {
  expandWorkout,
  seconds,
  thresholdShare,
  unixSeconds,
  watts,
  type WorkoutBlock,
} from '@onyourleft/domain';
import { athleteId as toAthleteId, workoutId, type WorkoutRecord } from '@onyourleft/store';
import type { JSX } from 'react';
import { afterEach, describe, expect, it } from 'vitest';

import { auditAccessibility, formatViolations, tabbableElements } from '../a11y/audit';
import { activateWithKeyboard, mount, settle, type Mounted } from '../testing/mount';
import {
  ERG_IS_OFF,
  ERG_OFF_BUTTON,
  ERG_ON_BUTTON,
  ON_A_FLAT_ROAD,
} from '../workout/erg-switch-text';
import { RideView } from '../views/RideView';
import { workoutStub } from '../workouts/testing';

import type { RideWorkoutSnapshot, TrainerSnapshot } from './controller';
import { ridingSnapshot, stubRideController } from './testing';
import { WorkoutPanel } from './WorkoutPanel';

const ATHLETE = toAthleteId('athlete-a');
const blocks: readonly WorkoutBlock[] = [
  { kind: 'steady', seconds: seconds(600), target: thresholdShare(0.8) },
];
const record: WorkoutRecord = {
  id: workoutId('w3619'),
  createdBy: ATHLETE,
  name: 'Tempo',
  workout: { name: 'Tempo', blocks },
  createdAt: unixSeconds(1),
  updatedAt: unixSeconds(1),
};

const trainer: TrainerSnapshot = {
  paired: true,
  controllable: true,
  controlChoice: { kind: 'none' },
  canSetPower: true,
  canSimulate: true,
  powerRange: undefined,
  hasControl: true,
  requested: undefined,
  target: { kind: 'none' },
  lost: undefined,
  refusal: undefined,
  releaseFault: undefined,
  easedOffTo: undefined,
  ergRescue: undefined,
  ergHeld: undefined,
};

const riding = (overrides: Partial<RideWorkoutSnapshot>): RideWorkoutSnapshot => ({
  name: 'Tempo',
  status: 'running',
  elapsedSeconds: 100,
  totalSeconds: 600,
  holdingWatts: 200,
  nowRiding: 'the block',
  fault: undefined,
  rescue: undefined,
  timeline: expandWorkout({ name: 'Tempo', blocks }),
  ...overrides,
});

/** The panel where the Ride screen puts it, so the whole-document audit judges a page. */
const onTheRideScreen = (panel: JSX.Element): JSX.Element => (
  <main>
    <h1>Ride</h1>
    <h2>Trainer</h2>
    {panel}
  </main>
);

let mounted: Mounted | undefined;
afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

const presses: boolean[] = [];
const panel = (workout: RideWorkoutSnapshot, handled = true): JSX.Element =>
  onTheRideScreen(
    <WorkoutPanel
      trainer={trainer}
      workout={workout}
      port={workoutStub(ATHLETE, [record])}
      thresholdPower={watts(250)}
      onStart={() => undefined}
      onEnd={() => undefined}
      onErgSwitch={
        handled
          ? (on) => {
              presses.push(on);
            }
          : undefined
      }
    />,
  );

const buttonNamed = (name: string): HTMLElement | undefined =>
  tabbableElements(document).find((each) => each.textContent === name);

describe('the ERG switch — #3619', () => {
  it('audits clean with ERG on, is reached by keyboard after End workout, and asks for OFF', async () => {
    presses.length = 0;
    mounted = await mount(panel(riding({ ergSwitch: 'on' })));
    await settle();
    expect(formatViolations(auditAccessibility(document))).toBe('');
    const names = tabbableElements(document).map((each) => each.textContent);
    expect(names.indexOf(ERG_OFF_BUTTON)).toBe(names.indexOf('End workout') + 1);
    const button = buttonNamed(ERG_OFF_BUTTON);
    expect(button?.classList.contains('oyl-button--ride')).toBe(true);
    await activateWithKeyboard(button as HTMLElement);
    expect(presses).toEqual([false]);
  });

  it('audits clean with ERG off, says so in one live region, and asks for ON', async () => {
    presses.length = 0;
    mounted = await mount(panel(riding({ ergSwitch: 'on' })));
    await settle();
    await mounted.rerender(
      panel(riding({ ergSwitch: 'off', flatRoad: true, holdingWatts: undefined })),
    );
    await settle();
    expect(formatViolations(auditAccessibility(document))).toBe('');
    const said = [...document.querySelectorAll('[role="status"]')].filter((each) =>
      (each.textContent ?? '').includes(ERG_IS_OFF),
    );
    expect(said).toHaveLength(1);
    expect(document.body.textContent).toContain(ON_A_FLAT_ROAD);
    expect(document.body.textContent).not.toContain('Holding');
    await activateWithKeyboard(buttonNamed(ERG_ON_BUTTON) as HTMLElement);
    expect(presses).toEqual([true]);
  });

  it('is not offered where the snapshot offers none, or nobody takes the press', async () => {
    mounted = await mount(panel(riding({ ergSwitch: undefined })));
    await settle();
    expect(buttonNamed(ERG_OFF_BUTTON)).toBeUndefined();
    expect(buttonNamed(ERG_ON_BUTTON)).toBeUndefined();
    mounted.unmount();
    mounted = await mount(panel(riding({ ergSwitch: 'on' }), false));
    await settle();
    expect(buttonNamed(ERG_OFF_BUTTON)).toBeUndefined();
  });
});

describe('the Ride screen hands the press to the controller — #3619', () => {
  it('Switch ERG off on the Ride screen is RideController.setWorkoutErg(false)', async () => {
    const stub = stubRideController({
      ...ridingSnapshot(),
      workout: riding({ ergSwitch: 'on' }),
    });
    mounted = await mount(<RideView controller={stub.controller} />);
    await settle();
    await activateWithKeyboard(buttonNamed(ERG_OFF_BUTTON) as HTMLElement);
    expect(stub.calls.setWorkoutErg).toEqual([false]);
  });
});
