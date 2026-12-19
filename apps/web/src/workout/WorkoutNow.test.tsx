// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * The block being ridden as a card of large readings — #3658.
 *
 * What is held: the large target is the target the trainer CONFIRMED and
 * nothing else (the dash otherwise), the time left is the snapshot's and
 * never the wall clock's, what comes next is said (and the end, in the last
 * block), and every sentence the running section said is still there, word
 * for word.
 */

import {
  expandWorkout,
  seconds,
  thresholdShare,
  watts,
  type WorkoutBlock,
} from '@onyourleft/domain';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { NO_READING } from '../game/hud/fields';
import type { RideWorkoutSnapshot } from '../ride/controller';
import { mount, settle, type Mounted } from '../testing/mount';

import { protocolSentence } from './test-protocol-text';
import { LEFT_IN_TEST_LABEL, LEFT_LABEL, TARGET_LABEL, WorkoutNow } from './WorkoutNow';

let mounted: Mounted | undefined;
afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** `rideview.html?workout=stepped`'s plan: warm-up, five two-minute efforts, cool-down. */
const STEPPED: readonly WorkoutBlock[] = [
  { kind: 'steady', seconds: seconds(300), target: thresholdShare(0.6) },
  {
    kind: 'intervals',
    repeats: 5,
    hardSeconds: seconds(120),
    hardTarget: thresholdShare(1.05),
    easySeconds: seconds(120),
    easyTarget: thresholdShare(0.55),
  },
  { kind: 'steady', seconds: seconds(300), target: thresholdShare(0.5) },
];

const snapshot = (
  overrides: Partial<RideWorkoutSnapshot> = {},
  blocks: readonly WorkoutBlock[] = STEPPED,
): RideWorkoutSnapshot => {
  const timeline = expandWorkout({ name: 'Two-minute efforts', blocks });
  return {
    name: 'Two-minute efforts',
    status: 'running',
    // The sixth step, the third effort: 780–900 s, so 1:10 left.
    elapsedSeconds: 830,
    totalSeconds: timeline.totalSeconds,
    holdingWatts: 263,
    nowRiding: '2 min at 105%',
    fault: undefined,
    rescue: undefined,
    timeline,
    thresholdWatts: 250,
    hasControl: true,
    targetConfirmed: true,
    ...overrides,
  };
};

async function render(workout: RideWorkoutSnapshot, hasControl = true): Promise<HTMLElement> {
  mounted = await mount(<WorkoutNow workout={workout} hasControl={hasControl} />);
  await settle();
  return mounted.container;
}

/** A reading's value as drawn, and the one sentence a screen reader hears for it. */
function reading(root: ParentNode, label: string): { value: string; unit: string; heard: string } {
  const element = root.querySelector(`[data-oyl-workout-now-reading="${label}"]`);
  if (element === null) throw new Error(`no ${label} reading`);
  return {
    value: element.querySelector('.oyl-reading__value')?.textContent ?? '',
    unit: element.querySelector('.oyl-reading__unit')?.textContent ?? '',
    heard: element.querySelector('.oyl-visually-hidden')?.textContent ?? '',
  };
}

/** The card's paragraphs, in order. */
const lines = (root: ParentNode): string[] =>
  [...root.querySelectorAll('[data-oyl-workout-now] > p')].map((each) => each.textContent ?? '');

describe('the large target is the target the trainer confirmed — #3658', () => {
  it('with control and a confirmed 263 W: the reading is 263 W and the sentence says so', async () => {
    const root = await render(snapshot());
    expect(reading(root, TARGET_LABEL)).toEqual({
      value: '263',
      unit: 'W',
      heard: 'Target: 263 W',
    });
    expect(lines(root)).toContain('Holding 263 W.');
  });

  it('a target eased below the plan: the reading is what the trainer holds, never the plan', async () => {
    // The plan asks 263 W in this step; the trainer confirmed 180 W.
    const root = await render(snapshot({ holdingWatts: 180 }));
    expect(reading(root, TARGET_LABEL).value).toBe('180');
    expect(root.textContent).not.toContain('263');
  });

  it('control lost with holdingWatts still set: the dash, and "last set to"', async () => {
    const root = await render(snapshot({ hasControl: false }), false);
    expect(reading(root, TARGET_LABEL)).toEqual({
      value: NO_READING,
      unit: '',
      heard: 'Target: none confirmed',
    });
    expect(lines(root)).toContain('The trainer was last set to 263 W.');
    expect(lines(root).join(' ')).not.toContain('Holding');
  });

  it('the trainer panel without control is enough for the dash, whatever the snapshot says', async () => {
    // The sentence under the reading is written from the trainer's own
    // control, so the reading is too: the two cannot disagree.
    const root = await render(snapshot({ hasControl: undefined }), false);
    expect(reading(root, TARGET_LABEL).value).toBe(NO_READING);
    expect(lines(root)).toContain('The trainer was last set to 263 W.');
  });

  it('no confirmed target yet: the dash, and the sentence that says so', async () => {
    const root = await render(snapshot({ holdingWatts: undefined }));
    expect(reading(root, TARGET_LABEL).value).toBe(NO_READING);
    expect(lines(root)).toContain('The trainer has not confirmed a target yet.');
  });

  it('a target the control client no longer vouches for: the dash', async () => {
    const root = await render(snapshot({ targetConfirmed: false }));
    expect(reading(root, TARGET_LABEL).value).toBe(NO_READING);
  });

  it('keeps the raised-target sentence word for word — #1305', async () => {
    const root = await render(snapshot({ holdingWatts: 100, raisedFromWatts: 75 }));
    expect(lines(root)).toContain(
      'Holding 100 W. This block asks for 75 W, which is less than the lowest target this trainer accepts.',
    );
  });
});

describe('the time left in the block, and where the rider is — #3658', () => {
  it('is the step’s time left as a clock, and says which block of how many', async () => {
    const root = await render(snapshot());
    expect(reading(root, LEFT_LABEL)).toEqual({
      value: '1:10',
      unit: '',
      heard: 'Left in this block: 1:10',
    });
    expect(lines(root)[0]).toBe('Now: 2 min at 105% · block 6 of 12');
  });

  it('paused: nothing counts down between two snapshots a second apart', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-03T08:00:00Z'));
    const paused = snapshot({ status: 'paused' });
    const first = reading(await render(paused), LEFT_LABEL).value;
    mounted?.unmount();
    vi.setSystemTime(new Date('2026-12-03T08:00:01Z'));
    const root = await render(paused);
    expect(first).toBe('1:10');
    expect(reading(root, LEFT_LABEL).value).toBe(first);
    expect(reading(root, TARGET_LABEL).value).toBe('263');
    // The card's last line is the paused status, as the section's first was.
    expect(lines(root).at(-1)).toBe(
      'Paused — it will pick up where you left off — 14 min of 30 min',
    );
  });

  it('puts the clock last, after what comes next', async () => {
    const root = await render(snapshot());
    expect(lines(root)).toEqual([
      'Now: 2 min at 105% · block 6 of 12',
      'Holding 263 W.',
      'Next: 2 min at 55% · 138 W',
      'Riding — 14 min of 30 min',
    ]);
  });
});

describe('what comes next — #3658', () => {
  it('in the last block: the workout ends', async () => {
    const root = await render(snapshot({ elapsedSeconds: 1500, nowRiding: '5 min at 50%' }));
    expect(lines(root)).toContain('Next: the workout ends');
    expect(lines(root)[0]).toBe('Now: 5 min at 50% · block 12 of 12');
  });

  it('a ramp next: its two ends, as shares and as the plan’s watts', async () => {
    const root = await render(
      snapshot({ elapsedSeconds: 30, nowRiding: '1 min at 50%' }, [
        { kind: 'steady', seconds: seconds(60), target: thresholdShare(0.5) },
        {
          kind: 'ramp',
          seconds: seconds(300),
          from: thresholdShare(0.5),
          to: thresholdShare(0.75),
        },
      ]),
    );
    const next = lines(root).find((each) => each.startsWith('Next'));
    expect(next).toMatch(/^Next: 5 min .*50%.*75% · 125–188 W$/);
  });

  it('a free ride next: the step and no watts, because the plan asks for none', async () => {
    const root = await render(
      snapshot({ elapsedSeconds: 30, nowRiding: '1 min at 50%' }, [
        { kind: 'steady', seconds: seconds(60), target: thresholdShare(0.5) },
        { kind: 'free-ride', seconds: seconds(600) },
      ]),
    );
    const next = lines(root).find((each) => each.startsWith('Next')) ?? '';
    expect(next).toMatch(/^Next: 10 min /);
    expect(next).not.toContain(' W');
  });

  it('with no threshold in the snapshot: the step in shares alone', async () => {
    const root = await render(snapshot({ thresholdWatts: undefined }));
    expect(lines(root)).toContain('Next: 2 min at 55%');
  });
});

describe('the last ten seconds of a block — #3664', () => {
  const next = (root: ParentNode): Element | null => root.querySelector('.oyl-workout-now__next');

  it('at 7 s left: "Next in 0:07" and the step, the seconds at the lead size', async () => {
    // The third effort ends at 900: 893 is 7 s before.
    const root = await render(snapshot({ elapsedSeconds: 893 }));
    expect(next(root)?.textContent).toBe('Next in 0:07: 2 min at 55% · 138 W');
    expect(next(root)?.hasAttribute('data-oyl-countdown')).toBe(true);
    expect(
      next(root)?.querySelector('.oyl-workout-now__countdown .oyl-reading__value')?.textContent,
    ).toBe('0:07');
    // "Left in this block" above it is unchanged: the same number.
    expect(reading(root, LEFT_LABEL).value).toBe('0:07');
  });

  it('at 11 s left, the Next line as before', async () => {
    const root = await render(snapshot({ elapsedSeconds: 889 }));
    expect(next(root)?.textContent).toBe('Next: 2 min at 55% · 138 W');
    expect(next(root)?.hasAttribute('data-oyl-countdown')).toBe(false);
  });

  it('in the last block: "Ends in 0:07"', async () => {
    const root = await render(snapshot({ elapsedSeconds: 1793, nowRiding: '5 min at 50%' }));
    expect(next(root)?.textContent).toBe('Ends in 0:07');
  });

  it('not while paused: the clock has stopped, and so has the countdown', async () => {
    const root = await render(snapshot({ elapsedSeconds: 893, status: 'paused' }));
    expect(next(root)?.textContent).toBe('Next: 2 min at 55% · 138 W');
  });
});

describe('what the card is not — #3658', () => {
  it('finished: no card, and the lines the section always showed, as they were', async () => {
    const root = await render(snapshot({ status: 'finished', elapsedSeconds: 1800 }));
    expect(root.querySelector('[data-oyl-workout-now]')).toBeNull();
    expect([...root.querySelectorAll(':scope > p')].map((each) => each.textContent)).toEqual([
      'Finished — 30 min of 30 min',
      'Now: 2 min at 105%',
      'Holding 263 W.',
    ]);
  });

  it('finished, in a threshold test: the protocol sentence, with the watts, under the status — #3765', async () => {
    const root = await render(
      snapshot({
        status: 'finished',
        elapsedSeconds: 1800,
        test: { kind: 'ramp', stage: 'effort', endedBy: undefined, over: undefined },
      }),
    );
    expect(root.querySelector('[data-oyl-workout-now]')).toBeNull();
    const said = protocolSentence('ramp', 'effort', watts(250));
    expect(said).toMatch(/^Ramp: (about )?\+\d+ W each minute\./);
    expect([...root.querySelectorAll(':scope > p')].map((each) => each.textContent)).toEqual([
      'Finished — 30 min of 30 min',
      said,
      'Now: 2 min at 105%',
      'Holding 263 W.',
    ]);
    expect(root.querySelector('[data-oyl-test-protocol]')?.textContent).toBe(said);
  });

  it.each([Number.NaN, Number.POSITIVE_INFINITY, -250, 0])(
    'a threshold of %s draws the rest of the card, and the protocol without watts — #3765',
    async (thresholdWatts) => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const root = await render(
        snapshot({
          thresholdWatts,
          test: { kind: 'ramp', stage: 'effort', endedBy: undefined, over: undefined },
        }),
      );
      expect(root.querySelector('[data-oyl-workout-now]')).not.toBeNull();
      expect(root.querySelector('[data-oyl-test-protocol]')?.textContent).toBe(
        protocolSentence('ramp', 'effort', undefined),
      );
      expect(reading(root, TARGET_LABEL).value).toBe('263');
      expect(reading(root, LEFT_LABEL).value).toBe('1:10');
      expect(lines(root)).toEqual([
        protocolSentence('ramp', 'effort', undefined),
        'Now: 2 min at 105% · block 6 of 12',
        'Holding 263 W.',
        // The next block in shares alone: no watts worked from a threshold that is not one.
        'Next: 2 min at 55%',
        'Riding — 14 min of 30 min',
      ]);
    },
  );

  it('a card that throws draws nothing', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const broken = { ...snapshot(), timeline: undefined } as unknown as RideWorkoutSnapshot;
    const root = await render(broken);
    expect(root.innerHTML).toBe('');
  });
});

describe('the 20-minute effort says its time left once — #3766', () => {
  /** The 20-minute test's effort: one block of 1200 s, 480 s in, so 12:00 left. */
  const effort = (): RideWorkoutSnapshot =>
    snapshot(
      {
        elapsedSeconds: 600 + 480,
        holdingWatts: 50,
        nowRiding: '20 min free ride',
        test: { kind: 'twenty-minute', stage: 'effort', endedBy: undefined, over: undefined },
      },
      [
        { kind: 'steady', seconds: seconds(600), target: thresholdShare(0.5) },
        { kind: 'free-ride', seconds: seconds(1200) },
        { kind: 'steady', seconds: seconds(600), target: thresholdShare(0.5) },
      ],
    );

  async function renderPaced(workout: RideWorkoutSnapshot, left: number): Promise<HTMLElement> {
    mounted = await mount(
      <WorkoutNow workout={workout} hasControl selfPaced={{ leftInTestSeconds: left }} />,
    );
    await settle();
    return mounted.container;
  }

  it('draws "Left in the test" in the Target slot, and no "Left in this block" beside it', async () => {
    const root = await renderPaced(effort(), 720);
    const readings = [...root.querySelectorAll('[data-oyl-workout-now-reading]')];
    expect(readings.map((each) => each.getAttribute('data-oyl-workout-now-reading'))).toEqual([
      LEFT_IN_TEST_LABEL,
    ]);
    expect(reading(root, LEFT_IN_TEST_LABEL)).toEqual({
      value: '12:00',
      unit: '',
      heard: 'Left in the test: 12:00',
    });
    // The time is drawn once and heard once: the effort is one block, so the
    // block's own time left would be the same 12:00 a second time.
    const drawn = [...root.querySelectorAll('.oyl-reading__value')].map((each) => each.textContent);
    expect(drawn.filter((each) => each === '12:00')).toHaveLength(1);
    const heard = [...root.querySelectorAll('.oyl-visually-hidden')].map(
      (each) => each.textContent ?? '',
    );
    expect(heard.filter((each) => each.includes('12:00'))).toEqual(['Left in the test: 12:00']);
    expect(root.textContent).not.toContain(LEFT_LABEL);
    expect(root.textContent).not.toContain(TARGET_LABEL);
  });

  it('is the test’s time left, not the block’s, when the two differ', async () => {
    // The card shows what the guidance says, never the block's own clock.
    const root = await renderPaced(effort(), 65);
    expect(reading(root, LEFT_IN_TEST_LABEL).value).toBe('1:05');
    expect(root.textContent).not.toContain('12:00');
  });

  it('without selfPaced: the Target and the block’s time left, as before', async () => {
    const root = await render(effort());
    expect(
      [...root.querySelectorAll('[data-oyl-workout-now-reading]')].map((each) =>
        each.getAttribute('data-oyl-workout-now-reading'),
      ),
    ).toEqual([TARGET_LABEL, LEFT_LABEL]);
    expect(reading(root, LEFT_LABEL).value).toBe('12:00');
  });

  it('finished: the test’s guidance under the protocol sentence and above "Now: …"', async () => {
    mounted = await mount(
      <WorkoutNow
        workout={snapshot({
          status: 'finished',
          elapsedSeconds: 1800,
          test: { kind: 'twenty-minute', stage: 'cool-down', endedBy: undefined, over: undefined },
        })}
        hasControl
        testGuidance={<p data-oyl-test-cue="">The 20 minutes are done.</p>}
      />,
    );
    await settle();
    const root = mounted.container;
    expect(root.querySelector('[data-oyl-workout-now]')).toBeNull();
    const paragraphs = [...root.querySelectorAll(':scope > p')];
    expect(paragraphs.map((each) => each.textContent)).toEqual([
      'Finished — 30 min of 30 min',
      'The 20 minutes are over. Spin easy.',
      'The 20 minutes are done.',
      'Now: 2 min at 105%',
      // #3832: no "Holding 263 W." in a test's cool-down: the trainer card's
      // sentence is the one said about the trainer there.
    ]);
    expect(paragraphs[2]?.hasAttribute('data-oyl-test-cue')).toBe(true);
  });
});
