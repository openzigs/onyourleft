// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The copy of a ride made for somebody else — #5064, ADR 0004 decisions B, C and
 * E. Every assertion is on the file's own bytes, decoded back, over a ride and
 * zones written to a store and read on another connection.
 *
 * What is inside a zone is worked out here from the distance to its centre, and
 * never by asking `sharedTrack`: a sample nearer than the narrowest radius a zone
 * can be drawn at must be gone, and one further than the widest must be there.
 */

import { decodeFitActivity, type FitActivity } from '@onyourleft/fit';
import { distanceBetween, metres, seconds, unixSeconds } from '@onyourleft/domain';
import { privacyZoneId, type NewStreamSet, type PrivacyZoneRecord } from '@onyourleft/store';
import {
  ATHLETE_A,
  ATHLETE_B,
  createStoreHarness,
  lapFor,
  resetFixtureIds,
  rideFor,
  seedAthletes,
  streamSetFor,
  type StoreHarness,
  type StreamFixtureOptions,
} from '@onyourleft/store/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { TRIM_JITTER_FRACTION } from '../detail/privacy';

import { exportActivity } from './export-activity';
import { exportSharedActivity, type SharedExport } from './export-shared';
import { fitLapKindsOf } from './fit-lap-mark';

const SAMPLES = 400;
const RADIUS = 60;

let harness: StoreHarness;

beforeEach(async () => {
  resetFixtureIds();
  harness = createStoreHarness();
  await seedAthletes(harness);
});

afterEach(async () => {
  await harness.destroy();
});

type Ride = ReturnType<typeof rideFor>;

/** A ride of {@link SAMPLES} seconds, its totals as a recorder would have saved them. */
function rideOf(owner = ATHLETE_A): Ride {
  return rideFor(owner, {
    hasPosition: true,
    elapsedTime: seconds(SAMPLES),
    movingTime: seconds(SAMPLES),
    distance: metres(3_000),
  });
}

function positionAt(streams: NewStreamSet, index: number): PrivacyZoneRecord['centre'] {
  const latitude = streams.channels.latitude?.[index];
  const longitude = streams.channels.longitude?.[index];
  if (latitude === undefined || longitude === undefined) throw new Error('no position there');
  return { latitude, longitude };
}

/** A zone centred on one sample of the ride. */
function zoneAt(
  streams: NewStreamSet,
  index: number,
  overrides: Partial<PrivacyZoneRecord> = {},
): PrivacyZoneRecord {
  return {
    id: privacyZoneId('zone-home'),
    athleteId: ATHLETE_A,
    centre: positionAt(streams, index),
    radius: metres(RADIUS),
    label: 'home',
    createdAt: unixSeconds(1_700_000_000),
    ...overrides,
  };
}

async function seed(
  ride: Ride,
  streams: NewStreamSet,
  zones: readonly PrivacyZoneRecord[],
  laps: readonly ReturnType<typeof lapFor>[] = [],
): Promise<void> {
  await harness.write(async (store) => {
    await store.putActivity(ride);
    await store.putStreamSet(streams);
    for (const lap of laps) await store.putLap(lap);
    for (const zone of zones) await store.putPrivacyZone(zone);
  });
}

async function share(ride: Ride, owner = ATHLETE_A): Promise<SharedExport> {
  return harness.write(async (store) =>
    exportSharedActivity({ store, athleteId: owner, activityId: ride.id }),
  );
}

async function ownExport(ride: Ride): Promise<Uint8Array> {
  const { file } = await harness.read(async (store) =>
    exportActivity({ store, athleteId: ride.athleteId, activityId: ride.id, format: 'fit' }),
  );
  return file.bytes;
}

function instantOf(stamp: { readonly kind: string } | undefined): number {
  if (stamp?.kind !== 'instant') throw new Error('no instant');
  return Number((stamp as unknown as { readonly instant: number }).instant);
}

/** Which second of the ride each record of the file is. */
function secondsIn(activity: FitActivity, ride: Ride): readonly number[] {
  return activity.records.map((record) => instantOf(record.timestamp) - ride.startedAt);
}

/** The samples certainly inside `zone`, and those certainly outside it, whatever it was drawn at. */
function sides(
  streams: NewStreamSet,
  zone: PrivacyZoneRecord,
): { readonly inside: readonly number[]; readonly outside: readonly number[] } {
  const inside: number[] = [];
  const outside: number[] = [];
  for (let index = 0; index < streams.sampleCount; index += 1) {
    if (streams.channels.latitude?.[index] === undefined) continue;
    const away = distanceBetween(positionAt(streams, index), zone.centre);
    if (away < zone.radius * (1 - TRIM_JITTER_FRACTION)) inside.push(index);
    if (away > zone.radius * (1 + TRIM_JITTER_FRACTION)) outside.push(index);
  }
  return { inside, outside };
}

const seedOf = (options: StreamFixtureOptions = {}): { ride: Ride; streams: NewStreamSet } => {
  const ride = rideOf();
  return { ride, streams: streamSetFor(ride, { sampleCount: SAMPLES, ...options }) };
};

describe('a ride no zone touches', () => {
  it('is the ordinary export, byte for byte, for a rider with no zone', async () => {
    const { ride, streams } = seedOf();
    await seed(ride, streams, []);
    const shared = await share(ride);
    expect(shared.trimmed).toBe(false);
    expect(shared.file.fileName.endsWith('.fit')).toBe(true);
    expect(shared.file.bytes).toStrictEqual(await ownExport(ride));
  });

  it('is so for a rider whose zone is nowhere near it, and for an indoor ride', async () => {
    const { ride, streams } = seedOf();
    const elsewhere = zoneAt(streamSetFor(ride, { sampleCount: 9_000 }), 8_999);
    await seed(ride, streams, [elsewhere]);
    expect((await share(ride)).file.bytes).toStrictEqual(await ownExport(ride));

    const indoors = rideOf();
    await seed(indoors, streamSetFor(indoors, { sampleCount: SAMPLES, channels: ['power'] }), []);
    const shared = await share(indoors);
    expect(shared.trimmed).toBe(false);
    expect(shared.file.bytes).toStrictEqual(await ownExport(indoors));
  });
});

describe('a ride that starts at home', () => {
  it('carries nothing of the start: no point, no reading, no time and no distance', async () => {
    const { ride, streams } = seedOf();
    const home = zoneAt(streams, 0);
    await seed(ride, streams, [home]);
    const { inside, outside } = sides(streams, home);
    expect(inside.length).toBeGreaterThan(20);

    const shared = await share(ride);
    expect(shared.trimmed).toBe(true);
    const { activity, faults } = decodeFitActivity(shared.file.bytes);
    expect(faults).toStrictEqual([]);

    const written = secondsIn(activity, ride);
    expect(written.filter((second) => inside.includes(second))).toStrictEqual([]);
    expect(outside.filter((second) => !written.includes(second))).toStrictEqual([]);
    for (const record of activity.records) {
      expect(record.position).toBeDefined();
      expect(record.power).toBeDefined();
    }

    // The file starts where its first point is, in every field that says when.
    const first = written[0] ?? 0;
    const start = ride.startedAt + first;
    const session = activity.sessions[0];
    expect(first).toBeGreaterThan(20);
    expect(instantOf(session?.startTime)).toBe(start);
    expect(instantOf(activity.laps[0]?.startTime)).toBe(start);
    expect(instantOf(activity.fileId?.timeCreated)).toBe(start);

    // Its totals are its own: the track it carries, and the time it spans.
    let ridden = 0;
    for (let index = first + 1; index < SAMPLES; index += 1) {
      ridden += distanceBetween(positionAt(streams, index - 1), positionAt(streams, index));
    }
    expect(session?.totalDistance).toBeCloseTo(ridden, 0);
    expect(session?.totalElapsedTime).toBeCloseTo(SAMPLES - 1 - first, 3);
    expect(session?.totalTimerTime).toBeCloseTo(SAMPLES - 1 - first, 3);
    expect(activity.summary?.totalTimerTime).toBeCloseTo(SAMPLES - 1 - first, 3);
  });

  it('starts at its first point though a reading came before it', async () => {
    // The receiver answered only once the rider had left the zone at the END of
    // the ride: the lead-in has no position and touches no zone.
    const leadIn = (['latitude', 'longitude'] as const).map((channel) => ({
      channel,
      from: 0,
      count: 40,
    }));
    const { ride, streams } = seedOf({ gaps: leadIn });
    await seed(ride, streams, [zoneAt(streams, SAMPLES - 1)]);
    const { activity } = decodeFitActivity((await share(ride)).file.bytes);
    expect(secondsIn(activity, ride)[0]).toBe(40);
    expect(instantOf(activity.sessions[0]?.startTime)).toBe(ride.startedAt + 40);
  });
});

/** No position from `from`, for `count` samples: every other channel is still there. */
const unplaced = (from: number, count: number): NonNullable<StreamFixtureOptions['gaps']> =>
  (['latitude', 'longitude'] as const).map((channel) => ({ channel, from, count }));

describe('a ride whose receiver had no position at home', () => {
  it('leaves out a start from inside a zone whose first position is outside it', async () => {
    const { ride, streams } = seedOf({ gaps: unplaced(0, 60) });
    // Centred on the door, which is where the ride began and no sample says so.
    const home = zoneAt(streamSetFor(ride, { sampleCount: SAMPLES }), 0, { radius: metres(30) });
    expect(sides(streams, home).inside).toStrictEqual([]);
    await seed(ride, streams, [home]);

    const shared = await share(ride);
    expect(shared).toMatchObject({ trimmed: false, unplacedLeftOut: true });
    const { activity } = decodeFitActivity(shared.file.bytes);
    expect(secondsIn(activity, ride)).toStrictEqual(
      Array.from({ length: SAMPLES - 60 }, (_, index) => index + 60),
    );
    // Nor does any field say when the ride began, how long it was or how far.
    const start = ride.startedAt + 60;
    const session = activity.sessions[0];
    expect(instantOf(session?.startTime)).toBe(start);
    expect(instantOf(activity.laps[0]?.startTime)).toBe(start);
    expect(instantOf(activity.fileId?.timeCreated)).toBe(start);
    expect(session?.totalElapsedTime).toBeCloseTo(SAMPLES - 1 - 60, 3);
    expect(session?.totalTimerTime).toBeCloseTo(SAMPLES - 1 - 60, 3);
    let ridden = 0;
    for (let index = 61; index < SAMPLES; index += 1) {
      ridden += distanceBetween(positionAt(streams, index - 1), positionAt(streams, index));
    }
    expect(session?.totalDistance).toBeCloseTo(ridden, 0);
  });

  it('leaves out an end inside a zone whose last position is outside it', async () => {
    const { ride, streams } = seedOf({ gaps: unplaced(SAMPLES - 60, 60) });
    const home = zoneAt(streamSetFor(ride, { sampleCount: SAMPLES }), SAMPLES - 1, {
      radius: metres(30),
    });
    expect(sides(streams, home).inside).toStrictEqual([]);
    await seed(ride, streams, [home]);
    const shared = await share(ride);
    expect(shared).toMatchObject({ trimmed: false, unplacedLeftOut: true });
    const { activity } = decodeFitActivity(shared.file.bytes);
    expect(secondsIn(activity, ride).at(-1)).toBe(SAMPLES - 61);
    expect(activity.sessions[0]?.totalElapsedTime).toBeCloseTo(SAMPLES - 61, 3);
  });

  it('leaves out an end with no position on a ride that a zone cut elsewhere', async () => {
    const { ride, streams } = seedOf({ gaps: unplaced(SAMPLES - 60, 60) });
    await seed(ride, streams, [zoneAt(streams, 100, { radius: metres(30) })]);
    const { activity } = decodeFitActivity((await share(ride)).file.bytes);
    expect(secondsIn(activity, ride).at(-1)).toBe(SAMPLES - 61);
  });

  it.each([
    ['starts before its first sample', { startedAt: -90, elapsedTime: SAMPLES + 90 }],
    ['ends after its last sample', { startedAt: 0, elapsedTime: SAMPLES + 90 }],
  ])('keeps no time of the ride’s own when it %s', async (_, own) => {
    const { ride, streams } = seedOf();
    const stated = {
      ...ride,
      startedAt: unixSeconds(ride.startedAt + own.startedAt),
      elapsedTime: seconds(own.elapsedTime),
    };
    // A zone a long way off: the ride met none, and every sample has a position.
    const elsewhere = zoneAt(streamSetFor(ride, { sampleCount: 9_000 }), 8_999);
    const lap = lapFor(ride, 0, {
      startedAt: stated.startedAt,
      elapsedTime: stated.elapsedTime,
      movingTime: stated.elapsedTime,
    });
    await seed(stated, streams, [elsewhere], [lap]);
    const shared = await share(stated);
    expect(shared.unplacedLeftOut).toBe(true);
    const session = decodeFitActivity(shared.file.bytes).activity.sessions[0];
    expect(instantOf(session?.startTime)).toBe(ride.startedAt);
    expect(session?.totalElapsedTime).toBeCloseTo(SAMPLES - 1, 3);
    // The lap counted the time with no position, so it is not one of the copy's.
    expect(fitLapKindsOf(decodeFitActivity(shared.file.bytes).activity)).toBe('unmarked');
  });

  it.each([
    ['a start', 0, 60, SAMPLES - 60],
    ['an end', SAMPLES - 60, 0, SAMPLES - 60],
  ])(
    'leaves out %s whose samples the ride’s own times do not count',
    async (_, gap, from, elapsed) => {
      const { ride, streams } = seedOf({ gaps: unplaced(gap, 60) });
      const stated = {
        ...ride,
        startedAt: unixSeconds(ride.startedAt + from),
        elapsedTime: seconds(elapsed),
      };
      const elsewhere = zoneAt(streamSetFor(ride, { sampleCount: 9_000 }), 8_999);
      await seed(stated, streams, [elsewhere]);
      const shared = await share(stated);
      expect(shared.unplacedLeftOut).toBe(true);
      const { activity } = decodeFitActivity(shared.file.bytes);
      expect(activity.records.every((record) => record.position !== undefined)).toBe(true);
      expect(activity.records).toHaveLength(SAMPLES - 60);
    },
  );

  it('is the ordinary export for a rider with no zone, who has nothing to hide', async () => {
    const { ride, streams } = seedOf({ gaps: unplaced(0, 60) });
    await seed(ride, streams, []);
    const shared = await share(ride);
    expect(shared).toMatchObject({ trimmed: false, unplacedLeftOut: false, wholeTrack: true });
    expect(shared.file.bytes).toStrictEqual(await ownExport(ride));
  });

  it('is the ordinary export for a ride with no position at all, zone or none', async () => {
    const { ride, streams } = seedOf();
    const indoors = streamSetFor(ride, { sampleCount: SAMPLES, channels: ['power'] });
    await seed(ride, indoors, [zoneAt(streams, 0)]);
    const shared = await share(ride);
    expect(shared).toMatchObject({ trimmed: false, unplacedLeftOut: false, wholeTrack: false });
    expect(shared.file.bytes).toStrictEqual(await ownExport(ride));
  });
});

describe('a ride that passes a zone on the way', () => {
  it('has a gap there, with no reading in it, and does not count the gap as moving', async () => {
    const { ride, streams } = seedOf();
    const zone = zoneAt(streams, 200);
    await seed(ride, streams, [zone]);
    const { inside, outside } = sides(streams, zone);
    const { activity } = decodeFitActivity((await share(ride)).file.bytes);

    const written = secondsIn(activity, ride);
    expect(written.filter((second) => inside.includes(second))).toStrictEqual([]);
    expect(outside.filter((second) => !written.includes(second))).toStrictEqual([]);
    expect(written[0]).toBe(0);
    expect(written.at(-1)).toBe(SAMPLES - 1);

    const session = activity.sessions[0];
    expect(session?.totalElapsedTime).toBeCloseTo(SAMPLES - 1, 3);
    expect(session?.totalTimerTime).toBeCloseTo(written.length, 3);
    // The straight line across the gap is no part of the distance.
    const through = distanceBetween(positionAt(streams, 0), positionAt(streams, SAMPLES - 1));
    expect(session?.totalDistance).toBeLessThan(through - 1.5 * RADIUS);
  });

  it('leaves out readings with no position on either side of the zone’s edge', async () => {
    // The receiver drops out inside the zone, and again far from it.
    const gaps = (['latitude', 'longitude'] as const).flatMap((channel) => [
      { channel, from: 195, count: 10 },
      { channel, from: 50, count: 10 },
    ]);
    const { ride, streams } = seedOf({ gaps });
    await seed(ride, streams, [zoneAt(streams, 194)]);
    const { activity } = decodeFitActivity((await share(ride)).file.bytes);
    const written = secondsIn(activity, ride);
    expect(written.filter((second) => second >= 195 && second < 205)).toStrictEqual([]);
    expect(written.filter((second) => second >= 50 && second < 60)).toHaveLength(10);
  });

  it('leaves out a run with no position that starts in the zone and ends beyond it', async () => {
    const gaps = (['latitude', 'longitude'] as const).map((channel) => ({
      channel,
      from: 201,
      count: 99,
    }));
    const { ride, streams } = seedOf({ gaps });
    await seed(ride, streams, [zoneAt(streams, 200)]);
    const { activity } = decodeFitActivity((await share(ride)).file.bytes);
    const written = secondsIn(activity, ride);
    expect(written.filter((second) => second > 200 && second < 300)).toStrictEqual([]);
    expect(written).toContain(300);
  });

  it('leaves out a run with no position that ends in the zone', async () => {
    const gaps = (['latitude', 'longitude'] as const).map((channel) => ({
      channel,
      from: 100,
      count: 100,
    }));
    const { ride, streams } = seedOf({ gaps });
    await seed(ride, streams, [zoneAt(streams, 200)]);
    const { activity } = decodeFitActivity((await share(ride)).file.bytes);
    const written = secondsIn(activity, ride);
    expect(written).toContain(99);
    expect(written.filter((second) => second >= 100 && second < 200)).toStrictEqual([]);
  });

  it('keeps the laps it carries whole and leaves out one the zone cut', async () => {
    const { ride, streams } = seedOf();
    const lap = (ordinal: number, from: number): ReturnType<typeof lapFor> =>
      lapFor(ride, ordinal, {
        startedAt: unixSeconds(ride.startedAt + from),
        elapsedTime: seconds(100),
        movingTime: seconds(100),
        distance: metres(700 + ordinal),
      });
    await seed(
      ride,
      streams,
      // Small enough that no radius it can be drawn at reaches the next lap.
      [zoneAt(streams, 150, { radius: metres(30) })],
      [lap(0, 0), lap(1, 100), lap(2, 200), lap(3, 300)],
    );
    const { activity } = decodeFitActivity((await share(ride)).file.bytes);
    expect(fitLapKindsOf(activity)).toStrictEqual(['lap', 'outside', 'lap', 'lap']);
    const stated = activity.laps.map((each) => Math.round(each.totalDistance ?? 0));
    expect([stated[0], stated[2], stated[3]]).toStrictEqual([700, 702, 703]);
    // The cut lap's own distance is a measure of what is missing.
    expect(stated[1]).not.toBe(701);
  });

  it('leaves out a lap that began before the copy’s first point', async () => {
    const gaps = (['latitude', 'longitude'] as const).map((channel) => ({
      channel,
      from: 0,
      count: 40,
    }));
    const { ride, streams } = seedOf({ gaps });
    const laps = [0, 100].map((from, ordinal) =>
      lapFor(ride, ordinal, {
        startedAt: unixSeconds(ride.startedAt + from),
        elapsedTime: seconds(100),
        movingTime: seconds(100),
      }),
    );
    await seed(ride, streams, [zoneAt(streams, SAMPLES - 1)], laps);
    const { activity } = decodeFitActivity((await share(ride)).file.bytes);
    expect(fitLapKindsOf(activity)).toStrictEqual(['outside', 'lap', 'outside']);
  });

  it('leaves out a lap the copy starts or ends inside', async () => {
    const { ride, streams } = seedOf();
    const laps = [0, 200].map((from, ordinal) =>
      lapFor(ride, ordinal, {
        startedAt: unixSeconds(ride.startedAt + from),
        elapsedTime: seconds(200),
        movingTime: seconds(200),
      }),
    );
    await seed(
      ride,
      streams,
      [zoneAt(streams, 0), zoneAt(streams, SAMPLES - 1, { id: privacyZoneId('zone-work') })],
      laps,
    );
    const { activity } = decodeFitActivity((await share(ride)).file.bytes);
    // One split for the whole copy, as a ride with no laps has.
    expect(activity.laps).toHaveLength(1);
    expect(fitLapKindsOf(activity)).toBe('unmarked');
  });
});

describe('what it refuses, and whose zones it reads', () => {
  it('writes no file for a ride that is all inside a zone', async () => {
    const { ride, streams } = seedOf();
    await seed(ride, streams, [zoneAt(streams, 200, { radius: metres(5_000) })]);
    await expect(share(ride)).rejects.toMatchObject({ code: 'all-in-a-zone' });
  });

  it('knows no ride of another athlete’s, and trims by none of their zones', async () => {
    const { ride, streams } = seedOf();
    await seed(ride, streams, [zoneAt(streams, 0, { athleteId: ATHLETE_B })]);
    await expect(share(ride, ATHLETE_B)).rejects.toMatchObject({ code: 'no-such-activity' });
    expect((await share(ride)).trimmed).toBe(false);
  });

  it('draws the same radius every time, so two copies are one', async () => {
    const { ride, streams } = seedOf();
    await seed(ride, streams, [zoneAt(streams, 0)]);
    const once = await share(ride);
    expect((await share(ride)).file.bytes).toStrictEqual(once.file.bytes);
  });
});
