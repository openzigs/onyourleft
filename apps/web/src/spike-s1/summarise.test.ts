// SPDX-License-Identifier: AGPL-3.0-or-later

import { seconds, unixSeconds } from '@onyourleft/domain';
import { activityId } from '@onyourleft/store';
import { describe, expect, it } from 'vitest';

import { countHeartRate } from './recorded';
import { summarise, type ProbeEvent } from './summarise';

const row = (kind: ProbeEvent['kind'], ms: number, detail?: string): ProbeEvent => ({
  kind,
  ms,
  perf: ms,
  ...(detail === undefined ? {} : { detail }),
});

describe('summarise', () => {
  it('counts notifications and ticks in the window only', () => {
    const events = [
      row('notify', 500),
      row('notify', 1000),
      row('tick', 1500),
      row('notify', 9000),
    ];
    const summary = summarise(events, 1000, 9000);
    expect(summary.notifies).toBe(1);
    expect(summary.ticks).toBe(1);
  });

  it('reports a gap longer than three seconds, the window edges included', () => {
    const events = [row('notify', 0), row('notify', 1000), row('notify', 6000), row('tick', 7000)];
    const summary = summarise(events, 0, 10_000);
    expect(summary.notifyGaps).toEqual([
      { fromMs: 1000, toMs: 6000, lengthMs: 5000 },
      { fromMs: 6000, toMs: 10_000, lengthMs: 4000 },
    ]);
    // The tick log starts at 7 s: JS was not ticking before it.
    expect(summary.tickGaps).toEqual([{ fromMs: 0, toMs: 7000, lengthMs: 7000 }]);
  });

  it('does not call a three-second spacing a gap', () => {
    const summary = summarise(
      [row('notify', 0), row('notify', 3000), row('notify', 6000)],
      0,
      6001,
    );
    expect(summary.notifyGaps).toEqual([]);
  });

  it('puts each notification in its ten-minute bucket', () => {
    const events = [
      row('notify', 0),
      row('notify', 599_999),
      row('notify', 600_000),
      row('tick', 1_200_000),
    ];
    expect(summarise(events, 0, 2_000_000).perTenMinutes).toEqual([2, 1, 0, 0]);
  });

  it('reports silence that lasts until the end of the window', () => {
    const hour = 3_600_000;
    const events = [row('notify', 0), row('notify', 1000), row('tick', 1000), row('tick', 300_000)];
    const summary = summarise(events, 0, 2 * hour);
    expect(summary.notifyGaps).toEqual([
      { fromMs: 1000, toMs: 2 * hour, lengthMs: 2 * hour - 1000 },
    ]);
    expect(summary.tickGaps).toEqual([
      { fromMs: 1000, toMs: 300_000, lengthMs: 299_000 },
      { fromMs: 300_000, toMs: 2 * hour, lengthMs: 2 * hour - 300_000 },
    ]);
    expect(summary.perTenMinutes).toHaveLength(12);
  });

  it('lists a boot inside the window, which is a reload', () => {
    const events = [
      row('boot', 10),
      row('notify', 20),
      row('boot', 5000),
      row('visibility', 30, 'hidden'),
    ];
    const summary = summarise(events, 0, 10_000);
    expect(summary.boots).toEqual([10, 5000]);
    expect(summary.lifecycle.map((event) => event.kind)).toEqual(['boot', 'visibility', 'boot']);
  });
});

describe('countHeartRate', () => {
  const set = (heartRate: (number | undefined)[]) => ({
    activityId: activityId('a'),
    startedAt: unixSeconds(1000),
    sampleInterval: seconds(1),
    sampleCount: heartRate.length,
    channels: { heartRate: heartRate as never },
  });

  it('counts present slots and runs of three or more missing ones', () => {
    const counted = countHeartRate(
      set([90, undefined, 91, undefined, undefined, undefined, 92]),
      0,
      5000,
    );
    expect(counted.present).toBe(3);
    expect(counted.slots).toBe(7);
    expect(counted.missingRuns).toEqual([{ fromSecond: 3, seconds: 3 }]);
  });

  it('closes a missing run at the end of the ride', () => {
    const counted = countHeartRate(set([90, undefined, undefined, undefined]), 0, 5000);
    expect(counted.missingRuns).toEqual([{ fromSecond: 1, seconds: 3 }]);
  });

  it('counts only the slots inside the window', () => {
    const counted = countHeartRate(set([90, 91, 92, 93]), 1001, 1003);
    expect(counted.present).toBe(2);
    expect(counted.slots).toBe(2);
  });
});
