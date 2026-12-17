// SPDX-License-Identifier: Apache-2.0

/**
 * The threshold power maximum, at the store — every ERG target of a workout
 * is a share of the saved threshold, so the store holds it to a plausible
 * number.
 *
 * Two halves, both read back on a connection that did not write:
 *
 * - `setAthleteThresholds`, the one write every caller goes through, refuses
 *   a threshold above `THRESHOLD_POWER_MAXIMUM` and leaves the row as it was;
 * - a row that ALREADY holds one (saved before the maximum existed; written
 *   here with `putAthlete`, which is how such a row came to be) is read back
 *   as it is, and survives a save of another setting, so nothing on disk is
 *   lost. Ignoring it is the readers' job (`usableThresholdPower`).
 */

import {
  beatsPerMinute,
  THRESHOLD_POWER_MAXIMUM,
  unixSeconds,
  watts,
  type Watts,
} from '@onyourleft/domain';
import { describe, expect, it } from 'vitest';

import { StoreValidationError } from './errors';
import type { AthleteRecord } from './records';
import { ATHLETE_A, createStoreHarness } from './testing';

function athlete(): AthleteRecord {
  return { id: ATHLETE_A, displayName: 'Rider', createdAt: unixSeconds(1_600_000_000) };
}

describe('setAthleteThresholds refuses a threshold power above the maximum', () => {
  it('refuses one watt over, and the row on disk keeps the threshold it had', async () => {
    const harness = createStoreHarness();
    try {
      await harness.write(async (fresh) =>
        fresh.putAthlete({
          ...athlete(),
          thresholdPower: watts(200),
          thresholdHeartRate: beatsPerMinute(170),
        }),
      );

      await expect(
        harness.write(async (fresh) =>
          fresh.setAthleteThresholds(ATHLETE_A, {
            thresholdPower: watts(THRESHOLD_POWER_MAXIMUM + 1),
            thresholdHeartRate: beatsPerMinute(170),
          }),
        ),
      ).rejects.toThrow(StoreValidationError);

      const onDisk = await harness.read(async (fresh) => fresh.getAthlete(ATHLETE_A));
      expect(onDisk?.thresholdPower).toBe(200);
      expect(onDisk?.thresholdHeartRate).toBe(170);
    } finally {
      await harness.destroy();
    }
  });

  it('says the field and the maximum', async () => {
    const harness = createStoreHarness();
    try {
      await harness.write(async (fresh) => fresh.putAthlete(athlete()));
      await expect(
        harness.write(async (fresh) =>
          fresh.setAthleteThresholds(ATHLETE_A, { thresholdPower: watts(2000) }),
        ),
      ).rejects.toThrow('athlete.thresholdPower must be a number of at most 600 W');
    } finally {
      await harness.destroy();
    }
  });

  it('refuses a threshold power that is not a number, and writes nothing', async () => {
    const harness = createStoreHarness();
    try {
      await harness.write(async (fresh) =>
        fresh.putAthlete({ ...athlete(), thresholdPower: watts(200) }),
      );
      await expect(
        harness.write(async (fresh) =>
          fresh.setAthleteThresholds(ATHLETE_A, { thresholdPower: Number.NaN as Watts }),
        ),
      ).rejects.toThrow(StoreValidationError);
      const onDisk = await harness.read(async (fresh) => fresh.getAthlete(ATHLETE_A));
      expect(onDisk?.thresholdPower).toBe(200);
    } finally {
      await harness.destroy();
    }
  });

  it('saves the maximum itself', async () => {
    const harness = createStoreHarness();
    try {
      await harness.write(async (fresh) => fresh.putAthlete(athlete()));
      const onDisk = await harness.roundTrip(
        async (fresh) =>
          fresh.setAthleteThresholds(ATHLETE_A, { thresholdPower: THRESHOLD_POWER_MAXIMUM }),
        async (fresh) => fresh.getAthlete(ATHLETE_A),
      );
      expect(onDisk?.thresholdPower).toBe(THRESHOLD_POWER_MAXIMUM);
    } finally {
      await harness.destroy();
    }
  });
});

describe('a threshold power already on disk above the maximum is kept', () => {
  it('reads back as it is, not as a decode error and not as absent', async () => {
    const harness = createStoreHarness();
    try {
      const onDisk = await harness.roundTrip(
        async (fresh) => fresh.putAthlete({ ...athlete(), thresholdPower: watts(2000) }),
        async (fresh) => fresh.getAthlete(ATHLETE_A),
      );
      expect(onDisk?.thresholdPower).toBe(2000);
    } finally {
      await harness.destroy();
    }
  });

  it('survives a save of another setting, which rebuilds the row from the decode', async () => {
    const harness = createStoreHarness();
    try {
      await harness.write(async (fresh) =>
        fresh.putAthlete({ ...athlete(), thresholdPower: watts(2000) }),
      );
      const onDisk = await harness.roundTrip(
        async (fresh) => fresh.setAthleteUnits(ATHLETE_A, 'imperial'),
        async (fresh) => fresh.getAthlete(ATHLETE_A),
      );
      expect(onDisk?.units).toBe('imperial');
      expect(onDisk?.thresholdPower).toBe(2000);
    } finally {
      await harness.destroy();
    }
  });
});
