// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * A threshold test's guidance on the Ride screen's workout panel — #3685: in
 * the 20-minute effort, the time left as a large reading and the pace guide in
 * the band's place, with the word "Target" nowhere in the panel; in the ramp's
 * effort, the step by number; and a workout that is not a test unchanged.
 */

import {
  expandWorkout,
  RAMP_TEST,
  seconds,
  tailorWorkout,
  thresholdShare,
  TWENTY_MINUTE_TEST,
  unixSeconds,
  watts,
  type Workout,
} from '@onyourleft/domain';
import { workoutId, type WorkoutRecord } from '@onyourleft/store';
import { ATHLETE_A } from '@onyourleft/store/testing';
import { afterEach, describe, expect, it } from 'vitest';

import { mount, settle, type Mounted } from '../testing/mount';
import { TEST_CUES } from '../workout/test-guidance';
import { workoutStub } from '../workouts/testing';

import type { RideWorkoutSnapshot, TrainerSnapshot } from './controller';
import { WorkoutPanel } from './WorkoutPanel';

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

const recordOf = (id: string, workout: Workout): WorkoutRecord => ({
  id: workoutId(id),
  createdBy: ATHLETE_A,
  name: workout.name,
  workout,
  createdAt: unixSeconds(1),
  updatedAt: unixSeconds(1),
});

/** Where a test's effort begins: its first block after the warm-up's. */
function effortOf(workout: Workout, length: number): number {
  const timeline = expandWorkout(workout);
  const found = timeline.segments.find((segment) => segment.endsAt - segment.startsAt === length);
  if (found === undefined) throw new Error('no effort');
  return found.startsAt;
}

let mounted: Mounted | undefined;
afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

async function show(snapshot: RideWorkoutSnapshot, record: WorkoutRecord): Promise<HTMLElement> {
  mounted = await mount(
    <WorkoutPanel
      trainer={trainer}
      workout={snapshot}
      port={workoutStub(ATHLETE_A, [record])}
      thresholdPower={watts(250)}
      onStart={() => undefined}
      onEnd={() => undefined}
    />,
  );
  await settle();
  const section = document.querySelector('section');
  if (section === null) throw new Error('no panel');
  return section;
}

describe('the 20-minute effort — #3685', () => {
  const workout = tailorWorkout(TWENTY_MINUTE_TEST.template, {});
  const starts = effortOf(workout, 1200);
  const at = (second: number): RideWorkoutSnapshot => ({
    name: workout.name,
    status: 'running',
    elapsedSeconds: starts + second,
    totalSeconds: expandWorkout(workout).totalSeconds,
    holdingWatts: 50,
    nowRiding: '20 min free ride',
    fault: undefined,
    rescue: undefined,
    timeline: expandWorkout(workout),
    thresholdWatts: 250,
    trace: [
      { at: starts + second, target: 50, power: 258, heartRate: undefined, range: undefined },
    ],
    test: {
      kind: 'twenty-minute',
      stage: 'effort',
      endedBy: undefined,
      over: undefined,
      effort: {
        startsAt: starts,
        endsAt: starts + 1200,
        power: Array<number>(second + 1).fill(255),
      },
    },
  });

  it('shows the time left in the test and the pace guide, and says "Target" nowhere', async () => {
    const panel = await show(at(480), recordOf('built-in:twenty-minute-test', workout));
    // #3766: in the card's first slot, where the Target reading is in any
    // other block, and the card's only clock.
    const left = panel.querySelector('[data-oyl-workout-now-reading="Left in the test"]');
    expect(left?.querySelector('.oyl-reading--metric')?.textContent).toBe('12:00');
    expect(left?.querySelector('.oyl-visually-hidden')?.textContent).toBe(
      'Left in the test: 12:00',
    );
    expect(
      [...panel.querySelectorAll('[data-oyl-workout-now-reading]')].map((each) =>
        each.getAttribute('data-oyl-workout-now-reading'),
      ),
    ).toEqual(['Left in the test']);
    const guide = panel.querySelector('[data-oyl-pace-guide]');
    expect(guide?.getAttribute('data-oyl-pace-guide')).toBe('your-average');
    expect(guide?.textContent).toContain(
      'Pace guide 247–263 W · your average so far 255 W · 3 s power 258 W',
    );
    expect(guide?.textContent).toContain('Your average so far. Hold it, or lift it if you can.');
    expect(panel.textContent).not.toContain('Target');
    expect(panel.textContent).not.toContain('ERG');
  });

  it('shows the time left once in the whole panel, seen and heard — #3766', async () => {
    const panel = await show(at(480), recordOf('built-in:twenty-minute-test', workout));
    const seen = [...panel.querySelectorAll('.oyl-reading__value')].filter(
      (each) => each.textContent === '12:00',
    );
    expect(seen).toHaveLength(1);
    const heard = [...panel.querySelectorAll('.oyl-visually-hidden')]
      .map((each) => each.textContent ?? '')
      .filter((each) => each.includes('12:00'));
    expect(heard).toEqual(['Left in the test: 12:00']);
    expect(panel.textContent?.split('12:00').length).toBe(3);
    expect(panel.textContent).not.toContain('Left in this block');
  });

  it('guides from the starting band in the first five minutes', async () => {
    const panel = await show(at(120), recordOf('built-in:twenty-minute-test', workout));
    const guide = panel.querySelector('[data-oyl-pace-guide]');
    expect(guide?.getAttribute('data-oyl-pace-guide')).toBe('starting');
    expect(guide?.textContent).toContain('Pace guide 250–263 W');
    expect(guide?.textContent).toContain(
      'A guide from your starting point, not a target. Go by feel if it is wrong for you.',
    );
  });

  it('puts the cue line directly under the protocol sentence, before Now:', async () => {
    const panel = await show(at(300), recordOf('built-in:twenty-minute-test', workout));
    const protocol = panel.querySelector('[data-oyl-test-protocol]');
    const cue = panel.querySelector('[data-oyl-test-cue]');
    expect(protocol?.nextElementSibling).toBe(cue);
    expect(cue?.querySelector('[data-oyl-test-cue-text]')?.textContent).toBe('Five minutes done.');
    expect(cue?.classList.contains('oyl-test-cue')).toBe(true);
    // The room: every cue on the list, hidden from sight and from the
    // accessibility tree, holding the line's height.
    const room = [...(cue?.querySelectorAll('.oyl-test-cue__room') ?? [])];
    expect(room.map((each) => each.textContent).sort()).toEqual(
      Object.values(TEST_CUES)
        .map((each) => each.text)
        .sort(),
    );
    expect(room.every((each) => each.getAttribute('aria-hidden') === 'true')).toBe(true);
  });
});

describe('the ramp’s effort — #3685', () => {
  const workout = tailorWorkout(RAMP_TEST.template, {});
  const timeline = expandWorkout(workout);
  const first = timeline.segments.find(
    (segment) => segment.from !== undefined && segment.from > 0.59 && segment.from < 0.61,
  );
  if (first === undefined) throw new Error('no first step');

  it('says the step by number, and no time left in the test', async () => {
    const panel = await show(
      {
        name: workout.name,
        status: 'running',
        elapsedSeconds: first.startsAt + 8 * 60 + 12,
        totalSeconds: timeline.totalSeconds,
        holdingWatts: 255,
        nowRiding: '1 min at 108%',
        fault: undefined,
        rescue: undefined,
        timeline,
        thresholdWatts: 250,
        test: {
          kind: 'ramp',
          stage: 'effort',
          endedBy: undefined,
          over: undefined,
          effort: { startsAt: first.startsAt, endsAt: first.startsAt + 24 * 60, power: [] },
        },
      },
      recordOf('built-in:ramp-test', workout),
    );
    expect(panel.querySelector('[data-oyl-ramp-step]')?.textContent).toBe('Step 9');
    expect(panel.querySelector('[data-oyl-pace-guide]')).toBeNull();
    // #3766: unchanged — the Target and the block's time left, no test clock.
    expect(
      [...panel.querySelectorAll('[data-oyl-workout-now-reading]')].map((each) =>
        each.getAttribute('data-oyl-workout-now-reading'),
      ),
    ).toEqual(['Target', 'Left in this block']);
  });
});

describe('a workout that is not a test — #3685', () => {
  it('shows nothing new in an ERG block', async () => {
    const workout: Workout = {
      name: 'Sweet spot',
      blocks: [{ kind: 'steady', seconds: seconds(600), target: thresholdShare(0.9) }],
    };
    const timeline = expandWorkout(workout);
    const panel = await show(
      {
        name: workout.name,
        status: 'running',
        elapsedSeconds: 120,
        totalSeconds: 600,
        holdingWatts: 225,
        nowRiding: '10 min at 90%',
        fault: undefined,
        rescue: undefined,
        timeline,
        thresholdWatts: 250,
        trace: [{ at: 120, target: 225, power: 226, heartRate: undefined, range: undefined }],
      },
      recordOf('w1', workout),
    );
    for (const mark of [
      '[data-oyl-test-cue]',
      '[data-oyl-workout-now-reading="Left in the test"]',
      '[data-oyl-ramp-step]',
      '[data-oyl-pace-guide]',
    ]) {
      expect(panel.querySelector(mark), mark).toBeNull();
    }
    // As on main since #3658: the band says the range to ride, and the
    // card's large reading says the target.
    expect(panel.querySelector('[data-oyl-target-band]')?.textContent).toContain('Ride 214–236 W');
    expect(panel.querySelector('[data-oyl-workout-now-reading="Target"]')?.textContent).toContain(
      'Target: 225 W',
    );
  });
});
