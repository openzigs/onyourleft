// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * ADR 0109 D-7's counts (#3913): the grammar, the 64-value caps kept apart for
 * probes and `v: 1` requests, `older` for none, and the UTC day they reset on.
 */

import { isAppVersion } from '@onyourleft/domain';
import { describe, expect, it } from 'vitest';

import { renderMetrics, HttpCounters } from '../metrics.ts';
import { APP_VERSION_CAP, SealedVersionCounts } from './version-counts.ts';

const DAY_MS = 86_400_000;
const T0 = 20_000 * DAY_MS + 3_600_000;

describe('appVersion’s grammar — #3913, ADR 0109 D-7', () => {
  it.each(['0.0.0', '1.2.3', '9999.9999.9999', '10.0.1'])('accepts %s', (value) => {
    expect(isAppVersion(value)).toBe(true);
  });
  it.each([
    '01.2.3',
    '1.02.3',
    '1.2.03',
    '10000.0.0',
    '1.2',
    '1.2.3.4',
    ' 1.2.3',
    '1.2.3-beta',
    '',
    1,
    null,
  ])('refuses %s', (value) => {
    expect(isAppVersion(value)).toBe(false);
  });
});

describe('the day’s counts — #3913, ADR 0109 D-7', () => {
  it('counts v: 1 by version, none as older, and a value that fails the grammar as other', () => {
    const counts = new SealedVersionCounts(() => T0);
    counts.countClassical('1.2.3');
    counts.countClassical('1.2.3');
    counts.countClassical(undefined);
    counts.countClassical('01.2.3');
    counts.countClassical({ not: 'a string' });
    expect(Object.fromEntries(counts.numbers().classical)).toEqual({
      '1.2.3': 2,
      older: 1,
      other: 2,
    });
    expect(counts.numbers().probes.size).toBe(0);
  });

  it('keeps at most 64 distinct versions per kind, the rest as other, with separate caps', () => {
    const counts = new SealedVersionCounts(() => T0);
    for (let index = 0; index < APP_VERSION_CAP + 5; index += 1) {
      counts.countProbe(`1.0.${String(index)}`);
    }
    const probes = counts.numbers().probes;
    expect(probes.get('other')).toBe(5);
    expect(probes.size).toBe(APP_VERSION_CAP + 1);
    // A version already counted still counts as itself past the cap.
    counts.countProbe('1.0.0');
    expect(counts.numbers().probes.get('1.0.0')).toBe(2);
    // The v: 1 counts have a cap of their own, untouched by the probes'.
    counts.countClassical('2.0.0');
    expect(counts.numbers().classical.get('2.0.0')).toBe(1);
  });

  it('starts again at UTC midnight, the caps included', () => {
    const clock = { ms: T0 };
    const counts = new SealedVersionCounts(() => clock.ms);
    counts.countClassical('1.2.3');
    expect(counts.numbers().periodStart).toBe((20_000 * DAY_MS) / 1000);
    clock.ms = 20_001 * DAY_MS;
    expect(counts.numbers().classical.size).toBe(0);
    expect(counts.numbers().periodStart).toBe((20_001 * DAY_MS) / 1000);
  });

  it('reaches /metrics as labels the grammar made', () => {
    const counts = new SealedVersionCounts(() => T0);
    counts.countClassical('1.2.3');
    counts.countProbe('3.4.5');
    const text = renderMetrics([], new HttpCounters(), undefined, undefined, counts.numbers());
    expect(text).toContain('oyl_sealed_classical_requests{app_version="1.2.3"} 1');
    expect(text).toContain('oyl_sealed_probes{app_version="3.4.5"} 1');
    expect(text).toContain(
      `oyl_sealed_counts_period_start_seconds ${String((20_000 * DAY_MS) / 1000)}`,
    );
  });
});
