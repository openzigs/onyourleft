// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The operator's limits on one rider, as the environment gives them (#4318,
 * ADR 0105 D-3.3): unset is no limit, each set one is read, and a value that
 * is not a whole number from 1 stops the instance, naming the variable and
 * never the value.
 */

import { describe, expect, it } from 'vitest';

import { readConfig, type RawConfig } from './config.ts';
import { monthStartSeconds, readRiderLimits } from './rider-limits.ts';

const read = (raw: Parameters<typeof readRiderLimits>[0]) => {
  const problems: string[] = [];
  return { limits: readRiderLimits(raw, problems), problems };
};

describe('readRiderLimits (#4318)', () => {
  it('limits nothing when every variable is unset or empty: a self-hosted instance’s default', () => {
    expect(read({})).toEqual({ limits: undefined, problems: [] });
    expect(read({ storagePerRiderMb: '', ridesPerMonth: '  ', roomsPerDay: undefined })).toEqual({
      limits: undefined,
      problems: [],
    });
  });

  it('reads the storage in megabytes of a million bytes, and each count as it is', () => {
    expect(read({ storagePerRiderMb: '2000' })).toEqual({
      limits: { storageBytes: 2_000_000_000 },
      problems: [],
    });
    expect(read({ ridesPerMonth: ' 60 ', roomsPerDay: '4' })).toEqual({
      limits: { ridesPerMonth: 60, roomsPerDay: 4 },
      problems: [],
    });
  });

  it.each([
    ['0', 'OYL_INSTANCE_STORAGE_PER_RIDER_MB'],
    ['-1', 'OYL_INSTANCE_STORAGE_PER_RIDER_MB'],
    ['2 GB', 'OYL_INSTANCE_STORAGE_PER_RIDER_MB'],
    ['1.5', 'OYL_INSTANCE_STORAGE_PER_RIDER_MB'],
    ['01', 'OYL_INSTANCE_STORAGE_PER_RIDER_MB'],
    ['1000000001', 'OYL_INSTANCE_STORAGE_PER_RIDER_MB'],
  ])('refuses a storage of %j, naming the variable and not the value', (value, name) => {
    const { limits, problems } = read({ storagePerRiderMb: value });
    expect(limits).toBeUndefined();
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain(name);
    expect(problems[0]).not.toContain(`${value} `);
  });

  it('refuses a count of 0 or past the most, for rides and rooms alike', () => {
    expect(read({ ridesPerMonth: '0' }).problems[0]).toContain('OYL_INSTANCE_RIDES_PER_MONTH');
    expect(read({ roomsPerDay: '100001' }).problems[0]).toContain('OYL_INSTANCE_ROOMS_PER_DAY');
    expect(read({ roomsPerDay: '100000' })).toEqual({
      limits: { roomsPerDay: 100_000 },
      problems: [],
    });
  });

  it('is what readConfig hands the instance, and a bad one stops it', () => {
    const base: RawConfig = { sourceUrl: 'https://example.invalid/source' };
    const set = readConfig({ ...base, storagePerRiderMb: '2000', roomsPerDay: '3' });
    expect(set.ok && set.config.riderLimits).toEqual({
      storageBytes: 2_000_000_000,
      roomsPerDay: 3,
    });
    const unset = readConfig(base);
    expect(unset.ok && 'riderLimits' in unset.config).toBe(false);
    const bad = readConfig({ ...base, ridesPerMonth: 'lots' });
    expect(bad.ok).toBe(false);
    expect(bad.ok ? [] : bad.problems).toEqual([
      'OYL_INSTANCE_RIDES_PER_MONTH must be a whole number from 1 to 100000, or empty for no limit.',
    ]);
  });
});

describe('monthStartSeconds (#4318)', () => {
  it('is the first second of the UTC calendar month', () => {
    expect(monthStartSeconds(Date.UTC(2026, 11, 12, 16, 40))).toBe(Date.UTC(2026, 11, 1) / 1000);
    expect(monthStartSeconds(Date.UTC(2027, 0, 1, 0, 0, 0))).toBe(Date.UTC(2027, 0, 1) / 1000);
    expect(monthStartSeconds(Date.UTC(2026, 11, 31, 23, 59, 59, 999))).toBe(
      Date.UTC(2026, 11, 1) / 1000,
    );
  });
});
