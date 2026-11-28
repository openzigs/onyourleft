// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The group ride's suggested speed reads the rider's own solo rides and
 * nobody else's — #3423, CLAUDE.md §6 (cross-athlete exposure). Against the
 * **real** store, through the round-trip harness, with two athletes, the
 * other one's rides much faster (`docs/agents/store-harness.md`): a read that
 * dropped the owner would average them in.
 */

import { GROUP_RIDE_CODE_VERSION, metres, seconds, unixSeconds } from '@onyourleft/domain';
import { activityId, type AthleteId, type RideFacts } from '@onyourleft/store';
import {
  ATHLETE_A,
  ATHLETE_B,
  createStoreHarness,
  seedAthletes,
  seedRide,
  type StoreHarness,
} from '@onyourleft/store/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { groupRideSuggested } from './choice';
import { groupRideSuggestPort } from './suggest-port';
import { northRoute } from '../route-fixtures-testing';

let harness: StoreHarness;
let count = 0;

beforeEach(async () => {
  harness = createStoreHarness();
  await seedAthletes(harness);
});

afterEach(async () => {
  await harness.destroy();
});

/** One hour, so a ride's distance in kilometres is its speed in km/h. */
const HOUR = 3_600;

/**
 * A ride of `owner`'s at `kilometresPerHour` for `movingSeconds`, started
 * `count` minutes after the last one, so the newest is the last seeded.
 */
async function ride(
  owner: AthleteId,
  kilometresPerHour: number,
  options: { readonly movingSeconds?: number; readonly rideFacts?: RideFacts } = {},
): Promise<void> {
  count += 1;
  const moving = options.movingSeconds ?? HOUR;
  await seedRide(harness, owner, {
    id: activityId(`suggest-${String(count)}`),
    startedAt: unixSeconds(1_800_000_000 + count * 60),
    elapsedTime: seconds(moving),
    movingTime: seconds(moving),
    distance: metres((kilometresPerHour * 1_000 * moving) / HOUR),
    ...(options.rideFacts === undefined ? {} : { rideFacts: options.rideFacts }),
  });
}

async function soloPace(owner: AthleteId): Promise<number | undefined> {
  return harness.read(async (store) => groupRideSuggestPort({ store, owner }).soloPace());
}

const kmh = (pace: number | undefined): number | undefined =>
  pace === undefined ? undefined : pace * 3.6;

const GROUP: RideFacts = {
  groupRide: {
    version: GROUP_RIDE_CODE_VERSION,
    seed: 1,
    startedAt: 0,
    targetSpeed: 12,
    bots: 5,
    log: [{ at: 0, phase: 'forming', role: 'in-line', groupSpeed: 12 }],
  },
};

describe('the solo pace is the rider’s own — #3423', () => {
  it('averages the owner’s rides only, of a store with another athlete’s much faster ones', async () => {
    for (const speed of [24, 26, 28]) await ride(ATHLETE_A, speed);
    for (const speed of [45, 46, 47]) await ride(ATHLETE_B, speed);
    expect(kmh(await soloPace(ATHLETE_A))).toBeCloseTo(26, 6);
    expect(kmh(await soloPace(ATHLETE_B))).toBeCloseTo(46, 6);
    // And on the setup's own path: 0.9 × 26 = 23.4, so 23 km/h, never the other's 41.
    const flat = northRoute(5_000, () => 0);
    expect(groupRideSuggested(await soloPace(ATHLETE_A), 'metric', flat)).toBe(23);
  });

  it('is total distance over total moving time, not a mean of the rides’ speeds', async () => {
    await ride(ATHLETE_A, 20, { movingSeconds: HOUR * 3 });
    await ride(ATHLETE_A, 30);
    await ride(ATHLETE_A, 30);
    // (60 + 30 + 30) km over 5 h is 24 km/h; the mean of the speeds would be 26.7.
    expect(kmh(await soloPace(ATHLETE_A))).toBeCloseTo(24, 6);
  });
});

describe('which rides count — #3423', () => {
  it('with two that count there is no pace, and with three there is one', async () => {
    await ride(ATHLETE_A, 25);
    await ride(ATHLETE_A, 25);
    expect(await soloPace(ATHLETE_A)).toBeUndefined();
    await ride(ATHLETE_A, 25);
    expect(kmh(await soloPace(ATHLETE_A))).toBeCloseTo(25, 6);
  });

  it('leaves out a drafted ride, faster than the rest: the figure does not move', async () => {
    for (const speed of [24, 26, 28]) await ride(ATHLETE_A, speed);
    const before = await soloPace(ATHLETE_A);
    await ride(ATHLETE_A, 40, { rideFacts: { drafted: true } });
    expect(await soloPace(ATHLETE_A)).toBe(before);
    // A ride that says it was not drafted counts like any other.
    await ride(ATHLETE_A, 26, { rideFacts: { drafted: false } });
    expect(kmh(await soloPace(ATHLETE_A))).toBeCloseTo(26, 6);
  });

  it('leaves out a group ride, faster than the rest: the figure does not move', async () => {
    for (const speed of [24, 26, 28]) await ride(ATHLETE_A, speed);
    const before = await soloPace(ATHLETE_A);
    await ride(ATHLETE_A, 40, { rideFacts: GROUP });
    // The premise: the store kept the ride as a group ride, so the read sees one.
    const [newest] = await harness.read(async (store) =>
      store.listActivitySummaries(ATHLETE_A, { limit: 1 }),
    );
    expect(newest?.rideFacts?.groupRide?.targetSpeed).toBe(12);
    expect(await soloPace(ATHLETE_A)).toBe(before);
  });

  it('leaves out a ride of under twenty minutes, and counts one of exactly twenty', async () => {
    for (const speed of [24, 26, 28]) await ride(ATHLETE_A, speed);
    await ride(ATHLETE_A, 40, { movingSeconds: 20 * 60 - 1 });
    expect(kmh(await soloPace(ATHLETE_A))).toBeCloseTo(26, 6);
    await ride(ATHLETE_A, 40, { movingSeconds: 20 * 60 });
    // (24 + 26 + 28 + 40 / 3) km over 3 h 20 min.
    expect(kmh(await soloPace(ATHLETE_A))).toBeCloseTo((78 + 40 / 3) / (10 / 3), 6);
  });

  it('leaves out a ride that went nowhere, such as a heart-rate-only session', async () => {
    for (const speed of [24, 26, 28]) await ride(ATHLETE_A, speed);
    await ride(ATHLETE_A, 0);
    expect(kmh(await soloPace(ATHLETE_A))).toBeCloseTo(26, 6);
  });

  it('takes the latest ten that count, so an old fast season is not averaged in', async () => {
    await ride(ATHLETE_A, 40);
    for (let each = 0; each < 10; each += 1) await ride(ATHLETE_A, 25);
    expect(kmh(await soloPace(ATHLETE_A))).toBeCloseTo(25, 6);
  });

  it('finds ten that count behind newer rides that do not', async () => {
    // Five older at 20, five newer at 30, then five drafted: all ten count, 25 km/h.
    for (let each = 0; each < 5; each += 1) await ride(ATHLETE_A, 20);
    for (let each = 0; each < 5; each += 1) await ride(ATHLETE_A, 30);
    for (let each = 0; each < 5; each += 1) {
      await ride(ATHLETE_A, 40, { rideFacts: { drafted: true } });
    }
    expect(kmh(await soloPace(ATHLETE_A))).toBeCloseTo(25, 6);
  });
});
