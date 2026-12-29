// SPDX-License-Identifier: Apache-2.0

/**
 * The paint of the rider's bicycle: that it survives a restart, that it is
 * athlete-scoped, and that nothing but one of the three keys comes back out
 * (#5046).
 *
 * Every read is through the #28 round-trip harness, whose `read()` cannot be
 * served by the handle that wrote, and through `getAthlete`, the path
 * `apps/web/src/main.tsx` reads the row by.
 *
 * ⚠️ **Every case that proves a write lands chooses a paint that is NOT the
 * default**: an absent field draws the default, so a write that landed nowhere
 * and a write of `green-white` look the same from the game.
 */

import { unixSeconds, watts } from '@onyourleft/domain';
import { describe, expect, it } from 'vitest';

import { BICYCLE_PAINTS, DEFAULT_BICYCLE_PAINT, parseBicyclePaint } from './bicycle-paint';
import type { AthleteRecord } from './records';
import {
  ATHLETE_A,
  ATHLETE_B,
  ATHLETE_C,
  createStoreHarness,
  seedAthletes,
  unwrittenBicyclePaintStoreFactory,
  type StoreHarness,
} from './testing';

function athlete(): AthleteRecord {
  return { id: ATHLETE_A, displayName: 'Rider', createdAt: unixSeconds(1_600_000_000) };
}

async function withStore(
  run: (harness: StoreHarness) => Promise<void>,
  harness = createStoreHarness(),
): Promise<void> {
  try {
    await run(harness);
  } finally {
    await harness.destroy();
  }
}

describe('the paints’ keys', () => {
  it('are the three schemes, green and white first and the default', () => {
    expect(BICYCLE_PAINTS).toEqual(['green-white', 'black-green', 'white-green']);
    expect(DEFAULT_BICYCLE_PAINT).toBe('green-white');
    for (const key of BICYCLE_PAINTS) expect(parseBicyclePaint(key)).toBe(key);
  });

  it('read anything else as the default', () => {
    for (const stranger of ['red', 'BLACK-GREEN', ' white-green', '#000', 1, null, {}, 'toString'])
      expect(parseBicyclePaint(stranger), JSON.stringify(stranger)).toBe('green-white');
    expect(parseBicyclePaint(undefined)).toBe('green-white');
  });
});

describe('the bicycle’s paint is stored on the athlete (#5046)', () => {
  it('survives a restart, and can be changed back', () =>
    withStore(async (harness) => {
      await seedAthletes(harness);
      const stored = async (paint: 'white-green' | 'green-white') =>
        (
          await harness.roundTrip(
            async (fresh) => fresh.setAthleteBicyclePaint(ATHLETE_A, paint),
            async (fresh) => fresh.getAthlete(ATHLETE_A),
          )
        )?.bicyclePaint;
      expect(await stored('white-green')).toBe('white-green');
      expect(await stored('green-white')).toBe('green-white');
    }));

  it('is absent on the row of a rider who never chose', () =>
    withStore(async (harness) => {
      const onDisk = await harness.roundTrip(
        async (fresh) => fresh.putAthlete(athlete()),
        async (fresh) => fresh.getAthlete(ATHLETE_A),
      );
      expect(onDisk?.displayName).toBe('Rider');
      expect(onDisk?.bicyclePaint).toBeUndefined();
    }));

  it('is athlete-scoped: one rider’s choice reaches neither of the other two', () =>
    withStore(async (harness) => {
      await seedAthletes(harness);
      await harness.write(async (fresh) => fresh.setAthleteBicyclePaint(ATHLETE_C, 'white-green'));
      const paints = await harness.roundTrip(
        async (fresh) => fresh.setAthleteBicyclePaint(ATHLETE_A, 'black-green'),
        async (fresh) =>
          Promise.all(
            [ATHLETE_A, ATHLETE_B, ATHLETE_C].map(
              async (id) => (await fresh.getAthlete(id))?.bicyclePaint,
            ),
          ),
      );
      expect(paints).toEqual(['black-green', undefined, 'white-green']);
    }));

  it('leaves the rest of the row alone, and survives the other narrow writes', () =>
    withStore(async (harness) => {
      await harness.write(async (fresh) =>
        fresh.putAthlete({ ...athlete(), thresholdPower: watts(288), kitColour: 'purple' }),
      );
      await harness.write(async (fresh) => fresh.setAthleteBicyclePaint(ATHLETE_A, 'black-green'));
      const onDisk = await harness.roundTrip(
        async (fresh) => fresh.setAthleteUnits(ATHLETE_A, 'imperial'),
        async (fresh) => fresh.getAthlete(ATHLETE_A),
      );
      expect(onDisk).toEqual({
        ...athlete(),
        thresholdPower: 288,
        kitColour: 'purple',
        bicyclePaint: 'black-green',
        units: 'imperial',
      });
    }));

  it('on an athlete that does not exist is not an error, and writes nothing', () =>
    withStore(async (harness) => {
      expect(
        await harness.write(async (fresh) =>
          fresh.setAthleteBicyclePaint(ATHLETE_A, 'black-green'),
        ),
      ).toBeUndefined();
      expect(await harness.read(async (fresh) => fresh.getAthlete(ATHLETE_A))).toBeUndefined();
    }));

  it('reads a hand-edited value as the default, and the row still decodes', () =>
    withStore(async (harness) => {
      const onDisk = await harness.roundTrip(
        async (fresh) => fresh.putAthlete({ ...athlete(), bicyclePaint: 'pink' as 'black-green' }),
        async (fresh) => fresh.getAthlete(ATHLETE_A),
      );
      expect(onDisk?.bicyclePaint).toBe('green-white');
      expect(onDisk?.displayName).toBe('Rider');
    }));

  it('answers with the default, not what it was handed, when a caller casts past the type', () =>
    withStore(async (harness) => {
      await harness.write(async (fresh) => fresh.putAthlete(athlete()));
      const answered = await harness.write(async (fresh) =>
        fresh.setAthleteBicyclePaint(ATHLETE_A, 'pink' as 'black-green'),
      );
      expect(answered?.bicyclePaint).toBe('green-white');
    }));
});

/** The harness's own calibration for this write — docs/agents/store-harness.md §5. */
describe('the round trip catches a paint that was answered and never written', () => {
  async function assertPaintPersists(harness: StoreHarness): Promise<void> {
    await harness.write(async (fresh) => fresh.putAthlete(athlete()));
    const answered = await harness.write(async (fresh) =>
      fresh.setAthleteBicyclePaint(ATHLETE_A, 'black-green'),
    );
    // Both stores answer so: the line a naive harness would stop at.
    expect(answered?.bicyclePaint).toBe('black-green');
    const onDisk = await harness.read(async (fresh) => fresh.getAthlete(ATHLETE_A));
    if (onDisk?.bicyclePaint !== 'black-green')
      throw new Error(`read back ${String(onDisk?.bicyclePaint)}, not black-green`);
  }

  it('passes against the real store', () => withStore(assertPaintPersists));

  it('fails against a store that never puts the row', () =>
    withStore(
      async (harness) => {
        await expect(assertPaintPersists(harness)).rejects.toThrow(/not black-green/);
      },
      createStoreHarness({ factory: unwrittenBicyclePaintStoreFactory() }),
    ));
});
