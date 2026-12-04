// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #3631: the pull length's steps, and the pad buttons that ask for one
 * (`rider-input.ts`). The HUD's buttons and a pad through the mounted HUD are
 * `hud/HudPanel.group-ride.test.tsx`'s.
 */

import { describe, expect, it } from 'vitest';

import { FORWARDED_MAPPING, type PadSnapshot } from '../gamepad-port';

import {
  GROUP_PULL_CHANGES,
  GROUP_PULL_SECONDS_LEAST,
  GROUP_PULL_SECONDS_MOST,
  GROUP_PULL_SECONDS_STEP,
  NO_PULL_LENGTH_PADS_HELD,
  PULL_LENGTH_NUMBERED_BUTTONS,
  PULL_LENGTH_PAD_BUTTONS,
  pullSecondsAfter,
  readPullLengthPads,
  type GroupPullChange,
} from './rider-input';

describe('one press on from a length — #3631', () => {
  it('the range is 10 s to 2 min in steps of 10 s, and a press asks for shorter or longer', () => {
    expect([GROUP_PULL_SECONDS_LEAST, GROUP_PULL_SECONDS_MOST, GROUP_PULL_SECONDS_STEP]).toEqual([
      10, 120, 10,
    ]);
    expect([...GROUP_PULL_CHANGES]).toEqual(['shorter', 'longer']);
  });

  it.each([
    [30, 20, 40],
    [10, 10, 20],
    [120, 110, 120],
    // Off the steps: the first ride's 15 s, and a length nothing here offers.
    [15, 10, 20],
    [47, 40, 50],
    // Outside the range, a press comes back into it.
    [5, 10, 10],
    [300, 120, 120],
  ])('from %i s: shorter is %i s and longer is %i s', (seconds, shorter, longer) => {
    expect(pullSecondsAfter(seconds, 'shorter')).toBe(shorter);
    expect(pullSecondsAfter(seconds, 'longer')).toBe(longer);
  });
});

describe('a pad’s buttons for the pull length — #3631', () => {
  function pad(mapping: string, down: readonly number[]): PadSnapshot {
    return {
      connected: true,
      mapping,
      axes: [0, 0, 0, 0],
      buttons: Array.from({ length: 17 }, (_, index) => ({ pressed: down.includes(index) })),
    };
  }
  const read = (
    polls: readonly (readonly (PadSnapshot | null)[])[],
  ): readonly (readonly GroupPullChange[])[] => {
    let state = NO_PULL_LENGTH_PADS_HELD;
    return polls.map((pads) => {
      const answer = readPullLengthPads(state, pads);
      state = answer.state;
      return answer.changes;
    });
  };

  it('the tables: the D-pad’s up and down and the shoulders on a standard pad, 5 and 6 on the shell’s', () => {
    expect(PULL_LENGTH_PAD_BUTTONS).toEqual({
      4: 'shorter',
      5: 'longer',
      12: 'longer',
      13: 'shorter',
    });
    expect(PULL_LENGTH_NUMBERED_BUTTONS).toEqual({ 5: 'shorter', 6: 'longer' });
  });

  it.each([
    [12, 'longer'],
    [5, 'longer'],
    [13, 'shorter'],
    [4, 'shorter'],
  ] as const)('a standard pad’s button %i is one step %s as it goes down', (button, change) => {
    expect(read([[pad('standard', [button])]])).toEqual([[change]]);
  });

  it('a held button is one step, and it steps again once it has been let go', () => {
    const down = [pad('standard', [12])];
    const up = [pad('standard', [])];
    expect(read([down, down, down, up, down])).toEqual([['longer'], [], [], [], ['longer']]);
  });

  it('no other button asks for anything: not the lanes’, not the ones that pull off', () => {
    for (const button of [0, 1, 2, 3, 14, 15]) {
      expect(read([[pad('standard', [button])]]), String(button)).toEqual([[]]);
    }
  });

  it('the shell’s numbered 5 and 6, forwarded as buttons 4 and 5 of its own mapping', () => {
    expect(read([[pad(FORWARDED_MAPPING, [4])]])).toEqual([['shorter']]);
    expect(read([[pad(FORWARDED_MAPPING, [5])]])).toEqual([['longer']]);
    // Its numbered 13 and 14 are not a D-pad.
    expect(read([[pad(FORWARDED_MAPPING, [12, 13])]])).toEqual([[]]);
  });

  it('a pad whose layout nobody knows, an empty slot and a pad that has gone ask nothing', () => {
    expect(read([[pad('', [4, 5, 12, 13])]])).toEqual([[]]);
    expect(read([[null]])).toEqual([[]]);
    expect(read([[{ ...pad('standard', [12]), connected: false }]])).toEqual([[]]);
    // A pad that goes and comes back with the button still down steps once more: it was let go of.
    const down = [pad('standard', [12])];
    expect(read([down, [null], down])).toEqual([['longer'], [], ['longer']]);
  });

  it('two pads are read each by its own slot', () => {
    expect(read([[pad('standard', [12]), pad('standard', [13])]])).toEqual([['longer', 'shorter']]);
  });
});
