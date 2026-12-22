// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What Analysis says about how and when the threshold was set — #3689. The
 * screen's own test is `views/AnalysisView.test.tsx` §"how and when the
 * threshold was set".
 */

import { unixSeconds } from '@onyourleft/domain';
import { describe, expect, it } from 'vitest';

import { RETEST_AFTER_DAYS, thresholdSetByText } from './threshold-set-by';

/** 3 December 2026, midday UTC. */
const AT = unixSeconds(1_796_299_200);
const DAY = 86_400;
const at = (seconds: number) =>
  thresholdSetByText({ how: 'ramp-test', at: AT }, unixSeconds(AT + seconds));

describe('when the threshold is old enough to say so — #3689', () => {
  it('is past eight weeks to the second, not at them', () => {
    expect(RETEST_AFTER_DAYS).toBe(56);
    expect(at(56 * DAY)?.retest).toBeUndefined();
    expect(at(56 * DAY + 1)?.retest).toBe(
      'That was 8 weeks ago. A fresh test keeps workout targets right for you.',
    );
  });

  it('counts whole weeks, rounded down', () => {
    expect(at(57 * DAY)?.retest).toContain('That was 8 weeks ago.');
    expect(at(62 * DAY + DAY - 1)?.retest).toContain('That was 8 weeks ago.');
    expect(at(63 * DAY)?.retest).toContain('That was 9 weeks ago.');
  });

  it('says nothing for a threshold with no record of how it was set', () => {
    expect(thresholdSetByText(undefined, unixSeconds(AT + 400 * DAY))).toBeUndefined();
  });

  it('names no load-metric mark and no device', () => {
    const said = `${at(70 * DAY)?.set ?? ''} ${at(70 * DAY)?.retest ?? ''}`;
    expect(said).not.toMatch(/\b(FTP|NP|TSS|IF|CTL|ATL|TSB)\b/);
  });
});
