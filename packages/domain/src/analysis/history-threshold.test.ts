// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from 'vitest';

import { unixSeconds, watts } from '../quantities';

import {
  HISTORY_MULTIPLIER,
  HISTORY_WINDOW_DAYS,
  HISTORY_WINDOW_SECONDS,
  historyThreshold,
  type RideBest,
} from './history-threshold';
import { THRESHOLD_TEST_RULES } from './threshold-estimate';

const NOW = unixSeconds(1_800_000_000);
const DAY = 86_400;

/** A ride `daysAgo` days before {@link NOW}, with a best 20 minutes of `best` W. */
function ride(id: string, daysAgo: number, best: number | undefined): RideBest {
  return {
    activityId: id,
    startedAt: unixSeconds(NOW - daysAgo * DAY),
    bestTwentyMinutes: best === undefined ? undefined : watts(best),
  };
}

describe('historyThreshold — #3680', () => {
  it('three rides at 210, 240 and 225 W: 228 W from the 240 W ride, ridesRead 3', () => {
    expect(
      historyThreshold([ride('a', 3, 210), ride('b', 10, 240), ride('c', 20, 225)], NOW),
    ).toEqual({
      kind: 'starting-point',
      thresholdPower: 228,
      basis: 240,
      activityId: 'b',
      startedAt: NOW - 10 * DAY,
      ridesRead: 3,
    });
  });

  it('does not read a 300 W ride 43 days old: 190 W from a 200 W ride 10 days old', () => {
    expect(historyThreshold([ride('old', 43, 300), ride('new', 10, 200)], NOW)).toMatchObject({
      kind: 'starting-point',
      thresholdPower: 190,
      activityId: 'new',
      ridesRead: 1,
    });
  });

  it('reads a ride exactly 42 days old, and not one a second older', () => {
    const edge: RideBest = { ...ride('edge', 42, 300) };
    expect(historyThreshold([edge, ride('new', 10, 200)], NOW)).toMatchObject({
      activityId: 'edge',
      thresholdPower: 285,
    });
    const older: RideBest = { ...edge, startedAt: unixSeconds(edge.startedAt - 1) };
    expect(historyThreshold([older, ride('new', 10, 200)], NOW)).toMatchObject({
      activityId: 'new',
    });
  });

  it('does not read a ride dated after now', () => {
    const ahead: RideBest = { ...ride('ahead', 0, 400), startedAt: unixSeconds(NOW + 1) };
    expect(historyThreshold([ahead, ride('new', 10, 200)], NOW)).toMatchObject({
      activityId: 'new',
      thresholdPower: 190,
    });
    // …and one at exactly now is read.
    expect(historyThreshold([ride('now', 0, 400)], NOW)).toMatchObject({ activityId: 'now' });
  });

  it('refuses with no-twenty-minutes when no ride in the window has a covered 20 minutes', () => {
    expect(historyThreshold([ride('a', 3, undefined), ride('b', 9, undefined)], NOW)).toMatchObject(
      { kind: 'refused', why: 'no-twenty-minutes' },
    );
  });

  it('refuses with no-rides for an empty list, or one with no ride in the window', () => {
    expect(historyThreshold([], NOW)).toMatchObject({ kind: 'refused', why: 'no-rides' });
    expect(historyThreshold([ride('old', 50, 300)], NOW)).toMatchObject({
      kind: 'refused',
      why: 'no-rides',
    });
  });

  it('takes the more recent ride on a tie', () => {
    expect(
      historyThreshold([ride('earlier', 20, 240), ride('later', 5, 240), ride('x', 30, 240)], NOW),
    ).toMatchObject({ activityId: 'later', ridesRead: 3 });
    // Whatever order the rides come in.
    expect(historyThreshold([ride('later', 5, 240), ride('earlier', 20, 240)], NOW)).toMatchObject({
      activityId: 'later',
    });
  });

  it('counts a best of 0 W, or not a number, as none rather than a starting point of 0 W', () => {
    expect(
      historyThreshold(
        [ride('zero', 3, 0), { ...ride('nan', 4, 1), bestTwentyMinutes: Number.NaN as never }],
        NOW,
      ),
    ).toMatchObject({ kind: 'refused', why: 'no-twenty-minutes' });
  });
});

describe('the rule is the 20-minute test’s, not a copy of it — #3680', () => {
  it('reads its multiplier and window from THRESHOLD_TEST_RULES', () => {
    expect(HISTORY_MULTIPLIER).toBe(THRESHOLD_TEST_RULES['twenty-minute'].multiplier);
    expect(HISTORY_WINDOW_SECONDS).toBe(THRESHOLD_TEST_RULES['twenty-minute'].windowSeconds);
    expect(HISTORY_MULTIPLIER).toBe(0.95);
    expect(HISTORY_WINDOW_SECONDS).toBe(1200);
    expect(HISTORY_WINDOW_DAYS).toBe(42);
  });
});

describe('no load-metric mark — #3680', () => {
  const MARKS = /\b(?:NP|TSS|IF|CTL|ATL|TSB|FTP)\b/;
  const LONG_MARKS =
    /normali[sz]ed power|training stress score|intensity factor|functional threshold/i;

  it('in any reason or key it returns', () => {
    for (const result of [
      historyThreshold([], NOW),
      historyThreshold([ride('a', 3, undefined)], NOW),
      historyThreshold([ride('a', 3, 240)], NOW),
    ]) {
      const text = JSON.stringify(result);
      expect(text).not.toMatch(MARKS);
      expect(text).not.toMatch(LONG_MARKS);
      expect(text).not.toMatch(/validated|accurate/i);
    }
  });
});
