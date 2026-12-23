// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

import { expandWorkout, seconds, thresholdShare } from '@onyourleft/domain';
import { afterEach, describe, expect, it } from 'vitest';

import type { RideWorkoutSnapshot } from '../ride/controller';
import { mount, type Mounted } from '../testing/mount';

import { WorkoutDone } from './WorkoutDone';
import {
  BLOCKS_RIDDEN_LABEL,
  STILL_RECORDING,
  TIME_LABEL,
  WORKOUT_COMPLETE,
} from './workout-done-text';

/** The card for a workout ridden to its end — #3669. */

type Done = NonNullable<RideWorkoutSnapshot['done']>;

const ridden: Done = { ridden: 12, cutShort: 0, skipped: 0, eased: 0, of: 12 };

const finished = (done: Done | undefined): RideWorkoutSnapshot => ({
  name: 'Two-minute efforts',
  status: 'finished',
  elapsedSeconds: 1800,
  totalSeconds: 1800,
  holdingWatts: 0,
  nowRiding: undefined,
  fault: undefined,
  rescue: undefined,
  timeline: expandWorkout({
    name: 'Two-minute efforts',
    blocks: [{ kind: 'steady', seconds: seconds(1800), target: thresholdShare(0.6) }],
  }),
  done,
});

let mounted: Mounted | undefined;
afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

async function card(done: Done | undefined): Promise<HTMLElement> {
  mounted = await mount(<WorkoutDone workout={finished(done)} />);
  const found = mounted.container.querySelector<HTMLElement>('[data-oyl-workout-done]');
  if (found === null) throw new Error('no card');
  return found;
}

const figure = (root: HTMLElement, label: string): string | null | undefined =>
  root.querySelector(`[data-oyl-workout-done-figure="${label}"]`)?.textContent;
const counts = (root: HTMLElement): string | null | undefined =>
  root.querySelector('.oyl-workout-done__counts')?.textContent;

describe('the card for a workout ridden to its end — #3669', () => {
  it('says it is complete, its time and its blocks, and that the ride records on', async () => {
    const root = await card({ ridden: 11, cutShort: 1, skipped: 0, eased: 1, of: 12 });
    expect(figure(root, TIME_LABEL)).toBe('Time: 30:00');
    expect(figure(root, BLOCKS_RIDDEN_LABEL)).toBe('Blocks ridden: 11 of 12');
    expect(counts(root)).toBe('1 cut short · 0 skipped · 1 eased');
    expect([...root.querySelectorAll(':scope > p')].map((each) => each.textContent)).toEqual([
      WORKOUT_COMPLETE,
      '1 cut short · 0 skipped · 1 eased',
      STILL_RECORDING,
    ]);
  });

  it.each([
    [{ ...ridden, ridden: 11, cutShort: 1 }, '1 cut short · 0 skipped · 0 eased'],
    [{ ...ridden, ridden: 11, skipped: 1 }, '0 cut short · 1 skipped · 0 eased'],
    [{ ...ridden, eased: 1 }, '0 cut short · 0 skipped · 1 eased'],
  ])('the counts line is there for %o', async (done, said) => {
    expect(counts(await card(done))).toBe(said);
  });

  it('a workout ridden whole has no counts line', async () => {
    expect(counts(await card(ridden))).toBeUndefined();
  });

  it('with no block log it says no count, rather than none ridden', async () => {
    const root = await card(undefined);
    expect(figure(root, TIME_LABEL)).toBe('Time: 30:00');
    expect(figure(root, BLOCKS_RIDDEN_LABEL)).toBeUndefined();
    expect(counts(root)).toBeUndefined();
  });

  it('is not a heading, not a live region and nothing to press', async () => {
    await card(ridden);
    expect(
      mounted?.container.querySelectorAll(
        'h1, h2, h3, h4, h5, h6, [role], [aria-live], button, a, [tabindex]',
      ),
    ).toHaveLength(0);
  });
});
