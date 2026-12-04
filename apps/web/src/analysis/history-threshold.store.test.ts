// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The threshold starting point from the last six weeks of rides, through the
 * REAL store — #3680.
 *
 * Every ride is written through the public path (`putActivity`,
 * `putStreamSet`) on one connection, every handle is closed, and the loader
 * reads on a fresh one (`@onyourleft/store/testing`), so nothing it returns
 * can come from the object that was written. Three athletes are seeded, as
 * the harness always does, so a read that is not scoped to the requesting
 * athlete has someone else's ride to find.
 */

import { unixSeconds, watts, type UnixSeconds, type Watts } from '@onyourleft/domain';
import type { ActivityId, AthleteId, NewStreamSet } from '@onyourleft/store';
import {
  ATHLETE_A,
  ATHLETE_B,
  ATHLETE_C,
  createStoreHarness,
  rideFor,
  seedAthletes,
  streamSetFor,
  type StoreHarness,
} from '@onyourleft/store/testing';
import { afterEach, describe, expect, it } from 'vitest';

import {
  HISTORY_RIDE_LIMIT,
  historyThresholdText,
  loadHistoryThreshold,
  type LoadedHistoryThreshold,
} from './history-threshold';
import type { AnalysisPort, AnalysisStore } from './store-port';

const DAY = 86_400;
/** 2026-12-03 12:00 UTC. */
const NOW = unixSeconds(Date.UTC(2026, 11, 3, 12) / 1000);

let harness: StoreHarness | undefined;

afterEach(async () => {
  await harness?.destroy();
  harness = undefined;
});

async function opened(): Promise<StoreHarness> {
  const open = createStoreHarness();
  harness = open;
  await seedAthletes(open);
  return open;
}

/** `length` seconds at `value` W, or a gap where `value` is undefined. */
const span = (length: number, value: number | undefined): (Watts | undefined)[] =>
  Array.from({ length }, () => (value === undefined ? undefined : watts(value)));

/**
 * Writes one ride for `owner`, started `daysAgo` before {@link NOW}, with the
 * power given — or, with `power` undefined, a ride with position and no power
 * channel. Its position channels are the fixture's, so a coordinate is
 * there to leak.
 */
async function writeRide(
  open: StoreHarness,
  owner: AthleteId,
  daysAgo: number,
  power: readonly (Watts | undefined)[] | undefined,
  startedAt: UnixSeconds = unixSeconds(NOW - daysAgo * DAY),
): Promise<ActivityId> {
  const ride = rideFor(owner, { startedAt, hasPosition: true });
  const sampleCount = power?.length ?? 1300;
  const positions = streamSetFor(ride, {
    sampleCount,
    channels: ['latitude', 'longitude'],
    startedAt,
  });
  const streams: NewStreamSet = {
    ...positions,
    channels: { ...positions.channels, ...(power === undefined ? {} : { power: [...power] }) },
  };
  await open.write(async (store) => {
    await store.putActivity(ride);
    await store.putStreamSet(streams);
  });
  return ride.id;
}

/** The loader on a fresh connection, every method it calls recorded. */
async function load(
  open: StoreHarness,
  owner: AthleteId = ATHLETE_A,
): Promise<{ readonly result: LoadedHistoryThreshold; readonly calls: readonly string[] }> {
  const calls: string[] = [];
  const result = await open.read(async (store) => {
    const watched = new Proxy(store, {
      get(target, property, receiver) {
        const value: unknown = Reflect.get(target, property, receiver);
        if (typeof value !== 'function') return value;
        return (...args: unknown[]) => {
          calls.push(String(property));
          return (value as (...given: unknown[]) => unknown).apply(target, args);
        };
      },
    }) as AnalysisStore;
    const port: AnalysisPort = { athleteId: owner, store: watched };
    return loadHistoryThreshold(port, NOW);
  });
  return { result, calls };
}

describe('the starting point from the last six weeks — #3680', () => {
  it('reads only the requesting athlete’s rides: 219 W from A’s 230 W ride, never B’s 320 W', async () => {
    const open = await opened();
    const fromB = await writeRide(open, ATHLETE_B, 3, span(1300, 320));
    const fromA = await writeRide(open, ATHLETE_A, 5, span(1300, 230));
    await writeRide(open, ATHLETE_C, 4, span(1300, 300));

    const { result } = await load(open);
    expect(result).toMatchObject({
      kind: 'starting-point',
      thresholdPower: 219,
      basis: 230,
      activityId: fromA,
      ridesRead: 1,
      startedAtTimeZone: 'Europe/London',
    });
    expect(JSON.stringify(result)).not.toContain(fromB);
    expect(historyThresholdText(result)).not.toContain('320');
  });

  it('says the starting point, its ride’s day and the condition it rests on', async () => {
    const open = await opened();
    await writeRide(
      open,
      ATHLETE_A,
      0,
      span(1300, 240),
      unixSeconds(Date.UTC(2026, 10, 14, 9) / 1000),
    );
    const { result } = await load(open);
    expect(historyThresholdText(result)).toBe(
      'Your best 20 minutes in the last six weeks was 240 W, on 14 November. If that was close ' +
        'to all you had, your threshold is around 228 W. If it was not, it is higher.',
    );
  });

  it('takes the best covered 20 minutes of a ride with a dropout, never a window across it', async () => {
    // 100 s at 400 W, one second missing, then 1799 s at 200 W. Across the gap
    // a window would read 216.5 W counted as zero, or 216.7 W bridged; the
    // best one power was heard for throughout is 200 W.
    const open = await opened();
    await writeRide(open, ATHLETE_A, 2, [
      ...span(100, 400),
      ...span(1, undefined),
      ...span(1799, 200),
    ]);
    const { result } = await load(open);
    expect(result).toMatchObject({ kind: 'starting-point', basis: 200, thresholdPower: 190 });
  });

  it('gives a ride whose every 20 minutes holds a dropout nothing, and says so', async () => {
    const open = await opened();
    await writeRide(open, ATHLETE_A, 2, [
      ...span(600, 250),
      ...span(1, undefined),
      ...span(699, 250),
    ]);
    const { result } = await load(open);
    expect(result).toMatchObject({ kind: 'refused', why: 'no-twenty-minutes' });
    expect(historyThresholdText(result)).toBe(
      'None of your rides in the last six weeks has 20 minutes of power without a gap, so ' +
        'there is nothing to work from.',
    );
  });

  it('skips a ride with no power channel, without throwing', async () => {
    const open = await opened();
    await writeRide(open, ATHLETE_A, 1, undefined);
    const { result } = await load(open);
    expect(result).toMatchObject({ kind: 'refused', why: 'no-rides' });
    expect(historyThresholdText(result)).toBe(
      'There are no rides with power in the last six weeks to work from.',
    );
    // …and beside one with power, reads that one.
    await writeRide(open, ATHLETE_A, 2, span(1300, 210));
    expect((await load(open)).result).toMatchObject({ thresholdPower: 200, ridesRead: 1 });
  });

  it('reads no ride older than six weeks, and one exactly six weeks old', async () => {
    const open = await opened();
    await writeRide(open, ATHLETE_A, 43, span(1300, 300));
    await writeRide(open, ATHLETE_A, 10, span(1300, 200));
    expect((await load(open)).result).toMatchObject({ thresholdPower: 190, ridesRead: 1 });
    await writeRide(open, ATHLETE_A, 42, span(1300, 280));
    expect((await load(open)).result).toMatchObject({ thresholdPower: 266, ridesRead: 2 });
  });

  it('does not read the power of a ride dated after now, a clock set ahead', async () => {
    const open = await opened();
    await writeRide(open, ATHLETE_A, 0, span(1300, 400), unixSeconds(NOW + 3600));
    await writeRide(open, ATHLETE_A, 10, span(1300, 200));
    const { result, calls } = await load(open);
    expect(result).toMatchObject({ thresholdPower: 190, ridesRead: 1 });
    expect(calls.filter((name) => name === 'getStreamChannel')).toHaveLength(1);
  });

  it(`reads at most ${String(HISTORY_RIDE_LIMIT)} rides, newest first`, async () => {
    const open = await opened();
    // The oldest, and the best: one more than the limit leaves it unread.
    await writeRide(open, ATHLETE_A, 30, span(1200, 300));
    for (let ride = 0; ride < HISTORY_RIDE_LIMIT; ride += 1) {
      await writeRide(
        open,
        ATHLETE_A,
        0,
        span(1200, 200),
        unixSeconds(NOW - 20 * DAY + ride * 3600),
      );
    }
    expect((await load(open)).result).toMatchObject({
      thresholdPower: 190,
      ridesRead: HISTORY_RIDE_LIMIT,
    });
  });

  it('never writes: nothing it calls is a write, and setAthleteThresholds least of all', async () => {
    const open = await opened();
    await writeRide(open, ATHLETE_A, 5, span(1300, 230));
    const { calls } = await load(open);
    expect(calls).toContain('listActivitySummaries');
    expect(calls).toContain('getStreamChannel');
    expect(calls).not.toContain('setAthleteThresholds');
    expect(calls.filter((name) => !name.startsWith('get') && !name.startsWith('list'))).toEqual([]);
    // And the athlete's threshold is as it was, read on a fresh connection.
    const before = await open.read((store) => store.getAthlete(ATHLETE_A));
    await load(open);
    const after = await open.read((store) => store.getAthlete(ATHLETE_A));
    expect(after?.thresholdPower).toBe(before?.thresholdPower);
  });

  it('says no coordinate, nor any value of one, in any sentence it can produce', async () => {
    const open = await opened();
    const id = await writeRide(open, ATHLETE_A, 5, span(1300, 230));
    const positions = await open.read(async (store) => ({
      latitude: await store.getStreamChannel(ATHLETE_A, id, 'latitude'),
      longitude: await store.getStreamChannel(ATHLETE_A, id, 'longitude'),
    }));
    const coordinates = [...(positions.latitude ?? []), ...(positions.longitude ?? [])]
      .filter((value): value is NonNullable<typeof value> => value !== undefined)
      .map((value) => String(value));
    expect(coordinates.length).toBeGreaterThan(0);

    const texts = [historyThresholdText((await load(open)).result)];
    await open.destroy();
    const empty = await opened();
    texts.push(historyThresholdText((await load(empty)).result));
    await writeRide(empty, ATHLETE_A, 2, [
      ...span(600, 250),
      ...span(1, undefined),
      ...span(699, 250),
    ]);
    texts.push(historyThresholdText((await load(empty)).result));

    for (const text of texts) {
      expect(text).not.toMatch(/latitude|longitude|position|where you/i);
      expect(text).not.toMatch(/\d+\.\d+/);
      for (const coordinate of new Set(coordinates)) {
        expect(text).not.toContain(coordinate);
      }
      expect(text).not.toMatch(/validated|accurate|\bFTP\b/i);
    }
  });
});
