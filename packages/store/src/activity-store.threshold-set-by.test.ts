// SPDX-License-Identifier: Apache-2.0

/**
 * How and when the threshold power was set — #3689: that it is written with
 * the power, survives a reload, never outlives the power it describes, leaves
 * every other athlete alone, and that a row written before it reads back
 * unchanged.
 *
 * Every read is on a connection that never wrote (`docs/agents/store-harness.md`).
 */

import { beatsPerMinute, kilograms, unixSeconds, watts } from '@onyourleft/domain';
import { describe, expect, it } from 'vitest';

import { SCHEMA_VERSION, TABLE, type ThresholdPowerSetBy } from './index';
import {
  ATHLETE_A,
  ATHLETE_B,
  ATHLETE_C,
  createStoreHarness,
  openOlderSchema,
  seedAthletes,
  type StoreHarness,
} from './testing';

const RAMP: ThresholdPowerSetBy = { how: 'ramp-test', at: unixSeconds(1_796_256_000) };
const LATER = unixSeconds(1_796_860_800);

async function seeded(): Promise<StoreHarness> {
  const harness = createStoreHarness();
  await seedAthletes(harness);
  return harness;
}

async function withHarness(run: (harness: StoreHarness) => Promise<void>): Promise<void> {
  const harness = await seeded();
  try {
    await run(harness);
  } finally {
    await harness.destroy();
  }
}

describe('how the threshold power was set is kept with it — #3689', () => {
  it('survives a reload, read back through getAthlete on a fresh connection', async () => {
    await withHarness(async (harness) => {
      const onDisk = await harness.roundTrip(
        async (store) =>
          store.setAthleteThresholds(ATHLETE_A, {
            thresholdPower: watts(247),
            thresholdHeartRate: beatsPerMinute(171),
            setBy: RAMP,
          }),
        async (store) => store.getAthlete(ATHLETE_A),
      );
      expect(onDisk?.thresholdPowerSetBy).toStrictEqual(RAMP);
      expect(onDisk?.thresholdPower).toBe(247);
      expect(onDisk?.thresholdHeartRate).toBe(171);
    });
  });

  it('answers with the row it wrote', async () => {
    await withHarness(async (harness) => {
      const written = await harness.write(async (store) =>
        store.setAthleteThresholds(ATHLETE_A, { thresholdPower: watts(247), setBy: RAMP }),
      );
      expect(written?.thresholdPowerSetBy).toStrictEqual(RAMP);
    });
  });

  it('a power changed with no setBy clears the old one: a typed number never reads "from a ramp test"', async () => {
    await withHarness(async (harness) => {
      await harness.write(async (store) =>
        store.setAthleteThresholds(ATHLETE_A, { thresholdPower: watts(247), setBy: RAMP }),
      );
      const onDisk = await harness.roundTrip(
        async (store) => store.setAthleteThresholds(ATHLETE_A, { thresholdPower: watts(260) }),
        async (store) => store.getAthlete(ATHLETE_A),
      );
      expect(onDisk?.thresholdPower).toBe(260);
      expect(onDisk?.thresholdPowerSetBy).toBeUndefined();
    });
  });

  it('a write of the heart rate alone, the power as it was, keeps it', async () => {
    await withHarness(async (harness) => {
      await harness.write(async (store) =>
        store.setAthleteThresholds(ATHLETE_A, { thresholdPower: watts(247), setBy: RAMP }),
      );
      const onDisk = await harness.roundTrip(
        async (store) =>
          store.setAthleteThresholds(ATHLETE_A, {
            thresholdPower: watts(247),
            thresholdHeartRate: beatsPerMinute(168),
          }),
        async (store) => store.getAthlete(ATHLETE_A),
      );
      expect(onDisk?.thresholdHeartRate).toBe(168);
      expect(onDisk?.thresholdPowerSetBy).toStrictEqual(RAMP);
    });
  });

  it('a power cleared clears it, even with a setBy given', async () => {
    await withHarness(async (harness) => {
      await harness.write(async (store) =>
        store.setAthleteThresholds(ATHLETE_A, { thresholdPower: watts(247), setBy: RAMP }),
      );
      const onDisk = await harness.roundTrip(
        async (store) =>
          store.setAthleteThresholds(ATHLETE_A, {
            thresholdHeartRate: beatsPerMinute(168),
            setBy: { how: 'typed', at: LATER },
          }),
        async (store) => store.getAthlete(ATHLETE_A),
      );
      expect(onDisk?.thresholdPower).toBeUndefined();
      expect(onDisk?.thresholdPowerSetBy).toBeUndefined();
    });
  });

  it('a setBy given with the same power is stored: a test that confirms the number is still a test, today', async () => {
    await withHarness(async (harness) => {
      await harness.write(async (store) =>
        store.setAthleteThresholds(ATHLETE_A, { thresholdPower: watts(247), setBy: RAMP }),
      );
      const twenty: ThresholdPowerSetBy = { how: 'twenty-minute-test', at: LATER };
      const onDisk = await harness.roundTrip(
        async (store) =>
          store.setAthleteThresholds(ATHLETE_A, { thresholdPower: watts(247), setBy: twenty }),
        async (store) => store.getAthlete(ATHLETE_A),
      );
      expect(onDisk?.thresholdPowerSetBy).toStrictEqual(twenty);
    });
  });

  it('is left alone by every other athlete write', async () => {
    await withHarness(async (harness) => {
      await harness.write(async (store) =>
        store.setAthleteThresholds(ATHLETE_A, { thresholdPower: watts(247), setBy: RAMP }),
      );
      const onDisk = await harness.roundTrip(
        async (store) => {
          await store.setAthleteMass(ATHLETE_A, kilograms(70));
          await store.setAthleteUnits(ATHLETE_A, 'imperial');
          await store.setAthleteRider(ATHLETE_A, 'female');
          return store.setAthleteBirthYear(ATHLETE_A, 1985);
        },
        async (store) => store.getAthlete(ATHLETE_A),
      );
      expect(onDisk?.thresholdPowerSetBy).toStrictEqual(RAMP);
    });
  });

  it('is athlete-scoped: a write for A leaves B and C unchanged', async () => {
    await withHarness(async (harness) => {
      await harness.write(async (store) =>
        store.setAthleteThresholds(ATHLETE_B, {
          thresholdPower: watts(300),
          setBy: { how: 'from-rides', at: LATER },
        }),
      );
      const before = await harness.read(async (store) =>
        Promise.all([store.getAthlete(ATHLETE_B), store.getAthlete(ATHLETE_C)]),
      );
      const after = await harness.roundTrip(
        async (store) =>
          store.setAthleteThresholds(ATHLETE_A, { thresholdPower: watts(247), setBy: RAMP }),
        async (store) => Promise.all([store.getAthlete(ATHLETE_B), store.getAthlete(ATHLETE_C)]),
      );
      expect(after).toStrictEqual(before);
      expect(after[0]?.thresholdPowerSetBy).toStrictEqual({ how: 'from-rides', at: LATER });
      expect(after[1]?.thresholdPowerSetBy).toBeUndefined();
    });
  });
});

describe('a row written before #3689', () => {
  it('reads back with none and every other field intact; a heart-rate-only write leaves it none', async () => {
    const harness = createStoreHarness();
    try {
      // The row as an older build left it, written raw rather than through
      // `toPersistedAthlete`.
      const raw = await openOlderSchema(harness.databaseName, SCHEMA_VERSION);
      await raw.put(TABLE.athletes, {
        id: ATHLETE_A,
        displayName: 'Rider',
        createdAt: 1_600_000_000,
        thresholdPower: 240,
        thresholdHeartRate: 170,
        mass: 72.5,
      });
      raw.close();

      expect(await harness.read(async (store) => store.getAthlete(ATHLETE_A))).toStrictEqual({
        id: ATHLETE_A,
        displayName: 'Rider',
        createdAt: unixSeconds(1_600_000_000),
        thresholdPower: 240,
        thresholdHeartRate: 170,
        mass: 72.5,
      });
      const onDisk = await harness.roundTrip(
        async (store) =>
          store.setAthleteThresholds(ATHLETE_A, {
            thresholdPower: watts(240),
            thresholdHeartRate: beatsPerMinute(165),
          }),
        async (store) => store.getAthlete(ATHLETE_A),
      );
      expect(onDisk?.thresholdPowerSetBy).toBeUndefined();
      expect(onDisk?.thresholdHeartRate).toBe(165);
      expect(onDisk?.mass).toBe(72.5);
    } finally {
      await harness.destroy();
    }
  });

  it('reads an unrecognised source or an instant that is not a number as unset, not as an error', async () => {
    const harness = createStoreHarness();
    try {
      const raw = await openOlderSchema(harness.databaseName, SCHEMA_VERSION);
      await raw.put(TABLE.athletes, {
        id: ATHLETE_A,
        displayName: 'Rider',
        createdAt: 1_600_000_000,
        thresholdPower: 240,
        thresholdPowerSetBy: { how: 'guessed', at: 1_796_256_000 },
      });
      await raw.put(TABLE.athletes, {
        id: ATHLETE_B,
        displayName: 'Rider B',
        createdAt: 1_600_000_000,
        thresholdPower: 240,
        thresholdPowerSetBy: { how: 'typed', at: 'yesterday' },
      });
      raw.close();

      const [a, b] = await harness.read(async (store) =>
        Promise.all([store.getAthlete(ATHLETE_A), store.getAthlete(ATHLETE_B)]),
      );
      expect(a?.thresholdPowerSetBy).toBeUndefined();
      expect(a?.thresholdPower).toBe(240);
      expect(b?.thresholdPowerSetBy).toBeUndefined();
    } finally {
      await harness.destroy();
    }
  });
});
