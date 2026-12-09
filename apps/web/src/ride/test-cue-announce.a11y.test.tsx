// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * A threshold test's time cues, through the Ride screen's ONE region — #3685,
 * in the shape of `hold-announce.a11y.test.tsx`. A cue is shown on the cue
 * line and offered to `RideAnnouncer` as `test-cue`: said once, not again on
 * a re-render, not again when the rider comes back to the screen (#394's
 * rule), dropped rather than queued behind a block change, at most one a
 * minute, and never with announcements off. The cue line is plain text,
 * never a second live region (#445).
 */

import {
  expandWorkout,
  RAMP_TEST,
  tailorWorkout,
  TWENTY_MINUTE_TEST,
  unixSeconds,
  watts,
} from '@onyourleft/domain';
import { workoutId, type WorkoutRecord } from '@onyourleft/store';
import { ATHLETE_A } from '@onyourleft/store/testing';
import { afterEach, describe, expect, it } from 'vitest';

import {
  ANNOUNCEMENTS_STORAGE_KEY,
  DEFAULT_ANNOUNCEMENTS,
  type PreferenceStorage,
} from '../game/hud/announce-preference';
import { mount, settle, type Mounted } from '../testing/mount';
import { workoutStub } from '../workouts/testing';

import type { RideWorkoutSnapshot, TrainerSnapshot } from './controller';
import { WorkoutPanel } from './WorkoutPanel';

const workout = tailorWorkout(TWENTY_MINUTE_TEST.template, {});
const TIMELINE = expandWorkout(workout);
/** The twenty minutes: the one free ride of 1200 s in the test. */
const EFFORT = TIMELINE.segments.find(
  (segment) => segment.endsAt - segment.startsAt === 1200 && segment.from === undefined,
);
if (EFFORT === undefined) throw new Error('the 20-minute test has no twenty minutes');
const STARTS = EFFORT.startsAt;

const record: WorkoutRecord = {
  id: workoutId('built-in:twenty-minute-test'),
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

/** The 20-minute test `second`s into its effort, at a steady 250 W. */
function inTheEffort(second: number, nowRiding = '20 min free ride'): RideWorkoutSnapshot {
  return {
    name: workout.name,
    status: 'running',
    elapsedSeconds: STARTS + second,
    totalSeconds: TIMELINE.totalSeconds,
    holdingWatts: undefined,
    nowRiding,
    fault: undefined,
    rescue: undefined,
    timeline: TIMELINE,
    thresholdWatts: 250,
    test: {
      kind: 'twenty-minute',
      stage: 'effort',
      endedBy: undefined,
      over: undefined,
      effort: {
        startsAt: STARTS,
        endsAt: STARTS + 1200,
        power: Array<number>(Math.floor(second) + 1).fill(250),
      },
    },
  };
}

function storageWith(enabled: boolean): PreferenceStorage {
  const value = JSON.stringify({ ...DEFAULT_ANNOUNCEMENTS, enabled, intervalLeadSeconds: 'never' });
  return {
    getItem: (key) => (key === ANNOUNCEMENTS_STORAGE_KEY ? value : null),
    setItem: () => undefined,
  };
}

let mounted: Mounted | undefined;
afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

const region = (): string =>
  document.querySelector('[data-oyl-announcer="ride"]')?.textContent ?? '<no region>';
const cueLine = (): HTMLElement | null => document.querySelector('[data-oyl-test-cue-text]');

/**
 * Ride the panel through instants of the announcer's (wall) clock, each with a
 * snapshot, collecting what the region held after each.
 */
async function ride(
  steps: readonly (readonly [number, RideWorkoutSnapshot])[],
  storage: PreferenceStorage,
): Promise<string[]> {
  let clock = 0;
  const panel = (snapshot: RideWorkoutSnapshot) => (
    <WorkoutPanel
      trainer={trainer}
      workout={snapshot}
      port={workoutStub(ATHLETE_A, [record])}
      thresholdPower={watts(250)}
      onStart={() => undefined}
      onEnd={() => undefined}
      announcements={storage}
      announcerClock={() => clock}
    />
  );
  const heard: string[] = [];
  for (const [index, [at, snapshot]] of steps.entries()) {
    clock = at;
    if (index === 0) {
      mounted = await mount(panel(snapshot));
    } else {
      await mounted?.rerender(panel(snapshot));
    }
    await settle();
    heard.push(region());
  }
  return heard;
}

describe('a threshold test’s cue, on the screen and in the one region — #3685', () => {
  it('is said once when it appears, and not again on a re-render', async () => {
    const heard = await ride(
      [
        [0, inTheEffort(299)],
        [1, inTheEffort(300)],
        [2, inTheEffort(301)],
        [10, inTheEffort(302)],
      ],
      storageWith(true),
    );
    expect(heard).toEqual(['', 'Five minutes done.', 'Five minutes done.', 'Five minutes done.']);
    // One sentence node: the region was written once.
    expect(document.querySelectorAll('[data-oyl-announcer="ride"] span')).toHaveLength(1);
    expect(cueLine()?.textContent).toBe('Five minutes done.');
  });

  it('is not said again when the rider comes back to the screen mid-test (#394)', async () => {
    await ride([[0, inTheEffort(300)]], storageWith(true));
    // A cue already on the screen at the first render is not announced.
    expect(region()).toBe('');
    expect(cueLine()?.textContent).toBe('Five minutes done.');
  });

  it('is dropped, not queued, behind a block change in the same window', async () => {
    const heard = await ride(
      [
        [0, inTheEffort(299, 'Before')],
        [1, inTheEffort(300, 'After')],
        [10, inTheEffort(305, 'After')],
        [20, inTheEffort(309, 'After')],
      ],
      storageWith(true),
    );
    expect(heard[1]).toBe('Now: After');
    expect(heard.slice(2)).toEqual(['Now: After', 'Now: After']);
    // …and it is still on the screen for a rider who can see it.
    expect(cueLine()?.textContent).toBe('Five minutes done.');
  });

  it('is offered at most once a minute on the workout’s clock', async () => {
    const at = (second: number): RideWorkoutSnapshot => inTheEffort(second);
    const heard = await ride(
      [
        [0, at(299)],
        [1, at(300)],
        [10, at(311)],
      ],
      storageWith(true),
    );
    expect(heard[1]).toBe('Five minutes done.');
    // A second spoken cue 40 s later — a ramp's half-step and its end can
    // fall inside one minute — is shown and not said: here, the effort ended
    // by *Stop the test* at 5:40.
    const later: RideWorkoutSnapshot = {
      ...at(340),
      test: {
        kind: 'twenty-minute',
        stage: 'cool-down',
        endedBy: 'done',
        over: undefined,
        effort: { startsAt: STARTS, endsAt: STARTS + 340, power: [] },
      },
    };
    await mounted?.rerender(
      <WorkoutPanel
        trainer={trainer}
        workout={later}
        port={workoutStub(ATHLETE_A, [record])}
        thresholdPower={watts(250)}
        onStart={() => undefined}
        onEnd={() => undefined}
        announcements={storageWith(true)}
        announcerClock={() => 40}
      />,
    );
    await settle();
    expect(cueLine()?.textContent).toBe('The test is over.');
    expect(region()).toBe('Five minutes done.');
  });

  it('is never said with announcements off, and is still shown', async () => {
    const heard = await ride(
      [
        [0, inTheEffort(299)],
        [1, inTheEffort(300)],
      ],
      storageWith(false),
    );
    expect(heard).toEqual(['', '']);
    expect(cueLine()?.textContent).toBe('Five minutes done.');
  });

  it('is shown on a line that is plain text, never a second live region', async () => {
    await ride([[0, inTheEffort(300)]], storageWith(true));
    const line = document.querySelector('[data-oyl-test-cue]');
    expect(line).not.toBeNull();
    expect(line?.closest('[aria-live], [role="status"], [role="alert"], [role="log"]')).toBeNull();
    expect(document.querySelectorAll('[aria-live], [role="status"], [role="alert"]')).toHaveLength(
      1,
    );
  });
});

describe('a ramp’s half-step cues, a minute apart — #3685', () => {
  const rampWorkout = tailorWorkout(RAMP_TEST.template, {});
  const rampTimeline = expandWorkout(rampWorkout);
  const rampStarts = 60;

  /** The ramp `second`s (fractional, as a ticking clock gives) into its effort. */
  const inTheRamp = (second: number): RideWorkoutSnapshot => ({
    name: rampWorkout.name,
    status: 'running',
    elapsedSeconds: rampStarts + second,
    totalSeconds: rampTimeline.totalSeconds,
    holdingWatts: undefined,
    nowRiding: '1 min at 108%',
    fault: undefined,
    rescue: undefined,
    timeline: rampTimeline,
    thresholdWatts: 250,
    test: {
      kind: 'ramp',
      stage: 'effort',
      endedBy: undefined,
      over: undefined,
      effort: { startsAt: rampStarts, endsAt: rampStarts + 24 * 60, power: [] },
    },
  });

  // Half-steps are due at effort seconds 570 and 630, exactly 60 s apart. The
  // render that first sees each is a jittered tick: 59.998 s or 60.002 s
  // apart in either order must both be offered, never one silently lost.
  it.each([
    ['the second render earlier in its second', 570.004, 630.002],
    ['the second render later in its second', 570.002, 630.004],
  ])('offers both of two consecutive half-steps, %s', async (_name, first, second) => {
    // Count the writes into the region, not only its text: the second
    // sentence is the same words, so a dropped one leaves the text unchanged.
    let writes = 0;
    const watch = new MutationObserver((records) => {
      for (const record of records) {
        const target =
          record.target instanceof Element ? record.target : record.target.parentElement;
        if (target?.closest('[data-oyl-announcer="ride"]') && record.addedNodes.length > 0) {
          writes += 1;
        }
      }
    });
    watch.observe(document.body, { childList: true, subtree: true });
    const heard = await ride(
      [
        [0, inTheRamp(569.5)],
        [1, inTheRamp(first)],
        [2, inTheRamp(629.5)],
        [60, inTheRamp(second)],
      ],
      storageWith(true),
    );
    watch.disconnect();
    expect(heard[1]).toBe('Half a step done.');
    expect(writes).toBe(2);
    expect(cueLine()?.textContent).toBe('Half a step done.');
  });
});
