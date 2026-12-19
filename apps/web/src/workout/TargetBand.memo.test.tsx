// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * The block's band is drawn again only when one of its numbers moves — #3659.
 *
 * The controller's snapshot is a new object several times a second; what the
 * band draws (the 3 s power, the average, the time left) moves about once a
 * second. Its own file because the module under the component is spied on
 * here, so a drawing can be counted: `targetBandLabels` runs once per drawing
 * of the band and nowhere else.
 */

import { describe, expect, it, vi } from 'vitest';

import { seconds, thresholdShare } from '@onyourleft/domain';

import { mount } from '../testing/mount';

import * as band from './target-band';
import { TargetBand } from './TargetBand';

vi.mock('./target-band', async (importOriginal) => {
  const original = await importOriginal<typeof import('./target-band')>();
  return { ...original, targetBandLabels: vi.fn(original.targetBandLabels) };
});

const at = (elapsedSeconds: number, power: number): band.TargetBandInput => ({
  elapsedSeconds,
  status: 'running',
  holdingWatts: 200,
  hasControl: true,
  targetConfirmed: true,
  timeline: {
    segments: [
      {
        startsAt: seconds(0),
        endsAt: seconds(600),
        from: thresholdShare(0.8),
        to: thresholdShare(0.8),
      },
    ],
    totalSeconds: 600,
  },
  trace: [elapsedSeconds - 2, elapsedSeconds - 1, elapsedSeconds].map((second) => ({
    at: second,
    target: 200,
    power,
    heartRate: undefined,
    range: undefined,
  })),
  live: { power, heartRate: undefined, cadence: 90 },
  blockAverageWatts: 195,
});

describe('the band is drawn again only when what it draws changes — #3659', () => {
  it('not for new snapshots of the same numbers; again for a new power or a new second', async () => {
    const drawn = vi.mocked(band.targetBandLabels);
    drawn.mockClear();
    const mounted = await mount(<TargetBand workout={at(100, 200)} />);
    expect(drawn).toHaveBeenCalledTimes(1);

    // Four notifications within the second: new objects, the same numbers.
    for (let each = 0; each < 4; each += 1) {
      await mounted.rerender(<TargetBand workout={at(100, 200)} />);
    }
    expect(drawn).toHaveBeenCalledTimes(1);

    // The 3 s power moves.
    await mounted.rerender(<TargetBand workout={at(100, 230)} />);
    expect(drawn).toHaveBeenCalledTimes(2);
    // The clock moves on a second: the time left in the block changes.
    await mounted.rerender(<TargetBand workout={at(101, 230)} />);
    expect(drawn).toHaveBeenCalledTimes(3);
    mounted.unmount();
  });
});
