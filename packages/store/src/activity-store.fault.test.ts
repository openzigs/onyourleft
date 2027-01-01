// SPDX-License-Identifier: Apache-2.0

/**
 * A list that may leave out a row it cannot read stops at a fault of the
 * program all the same — #5208. The decoders are made to fail here, because no
 * row makes one fail this way (`persisted.damage.test.ts`).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { OnUnreadable } from './activity-store';
import { ATHLETE_A, createStoreHarness, seedAthletes, seedEveryTable } from './testing';
import type { PersistentStore, StoreHarness } from './testing';

const broken = vi.hoisted(() => ({ now: false }));
vi.mock('./persisted', async (original) => {
  const real = await original<Record<string, unknown>>();
  return Object.fromEntries(
    Object.entries(real).map(([name, value]) => [
      name,
      name.startsWith('fromPersisted') && typeof value === 'function'
        ? (...given: unknown[]): unknown => {
            if (broken.now) throw new TypeError('a fault');
            return (value as (...each: unknown[]) => unknown)(...given);
          }
        : value,
    ]),
  );
});

const LISTS: readonly (readonly [
  string,
  (store: PersistentStore, left: OnUnreadable) => Promise<readonly unknown[]>,
])[] = [
  ['rides', async (store) => store.listActivityEntries(ATHLETE_A)],
  ['routes', async (store, left) => store.listRoutes(ATHLETE_A, undefined, left)],
  ['workouts', async (store, left) => store.listWorkouts(ATHLETE_A, undefined, left)],
  ['segments', async (store, left) => store.listSegments(ATHLETE_A, undefined, left)],
  ['pictures', async (store, left) => store.listCameraFrames(ATHLETE_A, undefined, left)],
  ['privacy zones', async (store, left) => store.listPrivacyZones(ATHLETE_A, left)],
];

describe('a list that may leave a row out', () => {
  let harness: StoreHarness;
  beforeEach(async () => {
    harness = createStoreHarness();
    await seedAthletes(harness);
    await seedEveryTable(harness, ATHLETE_A);
  });
  afterEach(async () => {
    broken.now = false;
    await harness.destroy();
  });

  it.each(LISTS)('stops at a fault that is not the row’s: %s', async (_, list) => {
    const left = vi.fn();
    expect(await harness.read(async (store) => list(store, left))).not.toHaveLength(0);
    broken.now = true;
    await expect(harness.read(async (store) => list(store, left))).rejects.toThrow(TypeError);
    expect(left).not.toHaveBeenCalled();
  });
});
