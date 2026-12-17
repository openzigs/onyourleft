// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * **The ready-to-ride card** — Owner decision D4, #3836.
 *
 * The Ride screen over a stub controller's snapshot, idle with a trainer this
 * app can control, opened at a workout's address (*Ride it* on Workouts) and
 * at a threshold test's (*Before you start*'s link). Asserted by role and by
 * the primary class, as #668's hierarchy is: exactly one primary, *Start*;
 * *Start recording* is no control at all until *More options* is opened, and
 * secondary then. With no workout in the address the screen is as it was:
 * *Start recording* is the primary and there is no *More options*. What
 * *Start* does to the controller is `workout-one-press.test.tsx`'s to assert,
 * against the real one.
 */

import { unixSeconds, watts } from '@onyourleft/domain';
import { ATHLETE_A } from '@onyourleft/store/testing';
import { afterEach, describe, expect, it } from 'vitest';

import { accessibleName, auditAccessibility, formatViolations } from '../a11y/audit';
import { PRIMARY_BUTTON_SELECTOR } from '../a11y/button-hierarchy';
import { stubAnalysis } from '../analysis/testing';
import { activateWithKeyboard, mount, queryAll, settle, type Mounted } from '../testing/mount';
import { MORE_OPTIONS, RideView } from '../views/RideView';
import { CAUTION, STOP_LINE } from '../workouts/find-threshold/text';
import { workoutStub } from '../workouts/testing';

import type { RideSnapshot } from './controller';
import { idleSnapshot, ridingSnapshot, stubRideController } from './testing';
import { START } from './WorkoutPanel';

/** Idle, with the trainer paired and controllable but not yet asked for control. */
function idleWithTrainer(): RideSnapshot {
  const riding = ridingSnapshot();
  return {
    ...idleSnapshot(),
    sensors: riding.sensors,
    trainer: { ...riding.trainer, hasControl: false, target: { kind: 'none' } },
  };
}

const WORKOUT_ADDRESS = 'workout=built-in%3Aendurance-gentle-surges';
const TEST_ADDRESS = 'workout=built-in%3Aramp-test';

let mounted: Mounted | undefined;
afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

async function screen(
  query: string | undefined,
  snapshot: RideSnapshot = idleWithTrainer(),
): Promise<ReturnType<typeof stubRideController>> {
  mounted?.unmount();
  const stub = stubRideController(snapshot);
  mounted = await mount(
    <main tabIndex={-1}>
      <h1>Ride</h1>
      <RideView
        controller={stub.controller}
        workouts={workoutStub(ATHLETE_A, [])}
        analysis={stubAnalysis(ATHLETE_A, [], {
          id: ATHLETE_A,
          displayName: 'A',
          createdAt: unixSeconds(1),
          thresholdPower: watts(250),
        })}
        query={query}
      />
    </main>,
  );
  for (let turn = 0; turn < 5; turn += 1) await settle();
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

const moreOptions = (): HTMLDetailsElement | null =>
  document.querySelector<HTMLDetailsElement>('[data-oyl-ride-more-options]');

async function openMoreOptions(): Promise<void> {
  const more = moreOptions();
  if (more === null) throw new Error('no More options');
  more.open = true;
  more.dispatchEvent(new Event('toggle'));
  await settle();
}

const audit = (): string => formatViolations(auditAccessibility(document));

describe('a workout loaded on the idle Ride screen: one Start — D4, #3836', () => {
  it('Start is the one primary, and Start recording is only under More options', async () => {
    const stub = await screen(WORKOUT_ADDRESS);
    expect(primaries()).toEqual([START]);
    expect(buttonNames()).not.toContain('Start recording');
    expect(moreOptions()?.querySelector('summary')?.textContent).toBe(MORE_OPTIONS);
    // The card names what Start rides, and Start is described by it.
    const card = document.querySelector('[data-oyl-ready-to-ride]');
    expect(card?.textContent).toContain('Endurance with gentle surges');
    expect(button(START).getAttribute('aria-describedby')).toContain('oyl-ready-to-ride-row');
    expect(audit()).toBe('');

    await openMoreOptions();
    const startRecording = button('Start recording');
    expect(startRecording.className).toContain('oyl-button--secondary');
    // Still one primary with it shown.
    expect(primaries()).toEqual([START]);
    expect(audit()).toBe('');
    await activateWithKeyboard(startRecording);
    expect(stub.calls.start).toBe(1);
  });

  it('a threshold test’s card keeps the caution and the stop line, and Start is described by them', async () => {
    await screen(TEST_ADDRESS);
    expect(primaries()).toEqual([START]);
    expect(document.querySelector('[data-oyl-ready-caution]')?.textContent).toBe(CAUTION);
    expect(document.querySelector('[data-oyl-ready-stop-line]')?.textContent).toBe(STOP_LINE);
    const describedBy = button(START).getAttribute('aria-describedby') ?? '';
    expect(describedBy.split(' ')).toEqual([
      'oyl-ready-to-ride-row',
      'oyl-ready-to-ride-caution',
      'oyl-ready-to-ride-stop-line',
    ]);
    expect(audit()).toBe('');
  });

  it('focus lands on Start when the screen opens, as a link to it leaves focus on main', async () => {
    await screen(TEST_ADDRESS);
    expect(document.activeElement).toBe(button(START));
  });
});

describe('no workout loaded: the Ride screen is unchanged — D4, #3836', () => {
  it('Start recording is the one primary, and there is no More options and no card', async () => {
    await screen(undefined);
    expect(primaries()).toEqual(['Start recording']);
    expect(moreOptions()).toBeNull();
    expect(document.querySelector('[data-oyl-ready-to-ride]')).toBeNull();
    expect(audit()).toBe('');
  });

  it('a workout in the address but a ride already recording: no card, its row’s Ride, as before', async () => {
    await screen(WORKOUT_ADDRESS, ridingSnapshot());
    expect(document.querySelector('[data-oyl-ready-to-ride]')).toBeNull();
    expect(buttonNames()).toContain('Ride Endurance with gentle surges');
    expect(buttonNames()).not.toContain(START);
    expect(moreOptions()).toBeNull();
  });
});
