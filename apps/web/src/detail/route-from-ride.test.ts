// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * "Make a route from this ride" — #2741's second, and third criteria, against
 * the **real** local store.
 *
 * Every "it saved" claim reads back through `@onyourleft/store/testing`'s
 * `read`, which opens a fresh connection, so what is proved is that the store
 * holds the route rather than that this module built an object with the right
 * fields (docs/agents/quality-gate.md §5).
 *
 * The ride is synthetic and in NULL-ISLAND: an S-bend a few kilometres long at
 * latitude 0.1, longitude 0.1, with a rolling height.
 */

import { afterEach, describe, expect, it } from 'vitest';

import {
  altitudeMetres,
  degreesLatitude,
  degreesLongitude,
  distanceBetween,
  geographicPosition,
  metres,
  seconds,
  unixSeconds,
  type AltitudeMetres,
  type DegreesLatitude,
  type DegreesLongitude,
  type GeographicPosition,
  type RoutePoint,
} from '@onyourleft/domain';
import {
  activityId,
  privacyZoneId,
  routeId,
  type ActivityId,
  type AthleteId,
  type NewStreamSet,
} from '@onyourleft/store';
import {
  ATHLETE_A,
  ATHLETE_B,
  createStoreHarness,
  seedAthletes,
  seedRide,
  type StoreHarness,
} from '@onyourleft/store/testing';

import { ROUTE_SHARE_FAULT_TEXT } from '../routes/share';

import {
  FLAT_RIDE_ROUTE_TEXT,
  NO_SUCH_RIDE_TEXT,
  NO_TRACK_TEXT,
  ROUTE_NOT_STORED_TEXT,
  routeFromRide,
  thinnedIndices,
  type RouteFromRideStore,
} from './route-from-ride';

let harness: StoreHarness | undefined;

afterEach(async () => {
  await harness?.destroy();
  harness = undefined;
});

async function openSeeded(): Promise<StoreHarness> {
  const opened = createStoreHarness();
  await seedAthletes(opened);
  harness = opened;
  return opened;
}

const ORIGIN_LATITUDE = 0.1;
const ORIGIN_LONGITUDE = 0.1;
const METRES_PER_DEGREE = 111_194.9;
/** About half an hour at 7 m/s. */
const SAMPLES = 1_800;
const NEW_ROUTE = routeId('route-from-a-ride');
const NOW = unixSeconds(1_765_000_000);

/** A point `east` and `north` metres from the origin. */
function at(east: number, north: number): GeographicPosition {
  return geographicPosition(
    degreesLatitude(ORIGIN_LATITUDE + north / METRES_PER_DEGREE),
    degreesLongitude(
      ORIGIN_LONGITUDE + east / (METRES_PER_DEGREE * Math.cos((ORIGIN_LATITUDE * Math.PI) / 180)),
    ),
  );
}

/** The S-bend: 7 m a second east, swinging 200 m north and south every 2 km. */
function sBend(index: number): { position: GeographicPosition; height: AltitudeMetres } {
  const east = index * 7;
  return {
    position: at(east, 200 * Math.sin((2 * Math.PI * east) / 2_000)),
    height: altitudeMetres(40 + 20 * Math.sin(east / 500)),
  };
}

interface TrackOptions {
  /** Leave the height channel out altogether. */
  readonly flat?: boolean;
  /** Sample indices with no fix at all — a tunnel. */
  readonly gap?: readonly number[];
}

/** The ride's channels, and the length of its line as the ride recorded it. */
function track(options: TrackOptions = {}): {
  readonly latitude: (DegreesLatitude | undefined)[];
  readonly longitude: (DegreesLongitude | undefined)[];
  readonly altitude: (AltitudeMetres | undefined)[];
  readonly length: number;
} {
  const latitude: (DegreesLatitude | undefined)[] = [];
  const longitude: (DegreesLongitude | undefined)[] = [];
  const altitude: (AltitudeMetres | undefined)[] = [];
  const missing = new Set(options.gap ?? []);
  let length = 0;
  let previous: GeographicPosition | undefined;
  for (let index = 0; index < SAMPLES; index += 1) {
    if (missing.has(index)) {
      latitude.push(undefined);
      longitude.push(undefined);
      altitude.push(undefined);
      continue;
    }
    const { position, height } = sBend(index);
    latitude.push(position.latitude);
    longitude.push(position.longitude);
    altitude.push(height);
    if (previous !== undefined) length += distanceBetween(previous, position);
    previous = position;
  }
  return { latitude, longitude, altitude, length };
}

/** Seed `owner`'s synthetic outdoor ride, its stream and its stated distance. */
async function seedOutdoorRide(
  open: StoreHarness,
  owner: AthleteId,
  id: string,
  options: TrackOptions = {},
): Promise<{ readonly id: ActivityId; readonly distance: number }> {
  const line = track(options);
  const ride = await seedRide(open, owner, {
    id: activityId(id),
    name: 'Saturday S-bend',
    hasPosition: true,
    distance: metres(line.length),
  });
  const set: NewStreamSet = {
    activityId: ride.id,
    athleteId: owner,
    startedAt: ride.startedAt,
    sampleInterval: seconds(1),
    sampleCount: SAMPLES,
    channels: {
      latitude: line.latitude,
      longitude: line.longitude,
      ...(options.flat === true ? {} : { altitude: line.altitude }),
    },
  };
  await open.write(async (store) => store.putStreamSet(set));
  return { id: ride.id, distance: line.length };
}

async function make(
  open: StoreHarness,
  ride: ActivityId,
  options: {
    readonly owner?: AthleteId;
    readonly wrap?: (store: RouteFromRideStore) => RouteFromRideStore;
  } = {},
) {
  return open.write(async (store) =>
    routeFromRide({
      store: options.wrap?.(store) ?? store,
      owner: options.owner ?? ATHLETE_A,
      rideId: ride,
      routeId: NEW_ROUTE,
      now: NOW,
    }),
  );
}

async function readBack(open: StoreHarness, owner: AthleteId = ATHLETE_A) {
  return open.read(async (store) => store.getRoute(owner, NEW_ROUTE));
}

describe('a ride becomes a route', () => {
  it('saves a private route owned by the rider, whose distance is the ride’s within 1 %', async () => {
    const open = await openSeeded();
    const ride = await seedOutdoorRide(open, ATHLETE_A, 'ride-s-bend');

    const outcome = await make(open, ride.id);

    expect(outcome.status).toBe('saved');
    const route = await readBack(open);
    expect(route).toBeDefined();
    expect(route?.createdBy).toBe(ATHLETE_A);
    expect(route?.visibility).toBe('private');
    expect(route?.name).toBe('Saturday S-bend');
    const distance = route?.profile.totalDistance ?? 0;
    expect(Math.abs(distance - ride.distance) / ride.distance).toBeLessThan(0.01);
    // And it climbs: the ride's rolling height reached the profile.
    expect(route?.profile.totalAscent ?? 0).toBeGreaterThan(20);
    // Thinned: an S-bend of 1 800 fixes is a few dozen control points.
    if (outcome.status !== 'saved') return;
    expect(outcome.kept).toBeLessThan(SAMPLES / 10);
    expect(outcome.kept).toBeGreaterThan(10);
    expect(outcome.warnings).toStrictEqual([]);
  });

  it('starts and ends where the ride did', async () => {
    const open = await openSeeded();
    const ride = await seedOutdoorRide(open, ATHLETE_A, 'ride-s-bend');
    await make(open, ride.id);

    const positions = (await readBack(open))?.profile.positions ?? [];
    const first = positions[0];
    const last = positions.at(-1);
    if (first === undefined || last === undefined) throw new Error('the route has no line');
    expect(distanceBetween(first, sBend(0).position)).toBeLessThan(1);
    expect(distanceBetween(last, sBend(SAMPLES - 1).position)).toBeLessThan(10);
  });

  it('joins a gap in the track straight across', async () => {
    const open = await openSeeded();
    const gap = Array.from({ length: 30 }, (_, index) => 600 + index);
    const ride = await seedOutdoorRide(open, ATHLETE_A, 'ride-tunnel', { gap });

    expect((await make(open, ride.id)).status).toBe('saved');
    expect((await readBack(open))?.profile.totalDistance ?? 0).toBeGreaterThan(
      ride.distance * 0.97,
    );
  });

  it('saves a ride that recorded no height flat, and says so', async () => {
    const open = await openSeeded();
    const ride = await seedOutdoorRide(open, ATHLETE_A, 'ride-flat', { flat: true });

    const outcome = await make(open, ride.id);

    expect(outcome.status === 'saved' ? outcome.warnings : []).toStrictEqual([
      FLAT_RIDE_ROUTE_TEXT,
    ]);
    expect((await readBack(open))?.profile.totalAscent).toBe(0);
  });
});

describe('ownership — the route is the rider’s and nobody else’s', () => {
  it('another athlete cannot read, list or delete it', async () => {
    const open = await openSeeded();
    const ride = await seedOutdoorRide(open, ATHLETE_A, 'ride-s-bend');
    await make(open, ride.id);

    expect(await readBack(open, ATHLETE_B)).toBeUndefined();
    expect(await open.read(async (store) => store.listRoutes(ATHLETE_B))).toStrictEqual([]);
    expect(await open.write(async (store) => store.deleteRoute(ATHLETE_B, NEW_ROUTE))).toBe(false);
    expect(await readBack(open)).toBeDefined();
  });

  it('makes no route of another athlete’s ride, for anyone', async () => {
    const open = await openSeeded();
    const theirs = await seedOutdoorRide(open, ATHLETE_B, 'ride-of-b');

    const outcome = await make(open, theirs.id, { owner: ATHLETE_A });

    expect(outcome).toStrictEqual({ status: 'refused', message: NO_SUCH_RIDE_TEXT });
    expect(await readBack(open, ATHLETE_A)).toBeUndefined();
    expect(await readBack(open, ATHLETE_B)).toBeUndefined();
  });
});

describe('the ride and the route are separate records', () => {
  it('deleting the route leaves the ride and its track', async () => {
    const open = await openSeeded();
    const ride = await seedOutdoorRide(open, ATHLETE_A, 'ride-s-bend');
    await make(open, ride.id);

    expect(await open.write(async (store) => store.deleteRoute(ATHLETE_A, NEW_ROUTE))).toBe(true);

    expect(await readBack(open)).toBeUndefined();
    const kept = await open.read(async (store) => ({
      activity: await store.getActivity(ATHLETE_A, ride.id),
      latitude: await store.getStreamChannel(ATHLETE_A, ride.id, 'latitude'),
    }));
    expect(kept.activity?.distance).toBeCloseTo(ride.distance, 0);
    expect(kept.latitude?.length).toBe(SAMPLES);
  });

  it('deleting the ride leaves the route', async () => {
    const open = await openSeeded();
    const ride = await seedOutdoorRide(open, ATHLETE_A, 'ride-s-bend');
    await make(open, ride.id);
    const before = await readBack(open);

    expect(await open.write(async (store) => store.deleteActivity(ATHLETE_A, ride.id))).toBe(true);

    expect(await open.read(async (store) => store.getActivity(ATHLETE_A, ride.id))).toBeUndefined();
    expect(await readBack(open)).toStrictEqual(before);
  });
});

describe('privacy — a ride that starts or ends in a zone', () => {
  async function withZoneAt(open: StoreHarness, centre: GeographicPosition): Promise<void> {
    await open.write(async (store) =>
      store.putPrivacyZone({
        id: privacyZoneId('zone-home'),
        athleteId: ATHLETE_A,
        centre,
        radius: metres(300),
        label: 'Home',
        createdAt: NOW,
      }),
    );
  }

  it('saves the route private and gives the share screen’s warning for its start', async () => {
    const open = await openSeeded();
    const ride = await seedOutdoorRide(open, ATHLETE_A, 'ride-s-bend');
    await withZoneAt(open, sBend(0).position);

    const outcome = await make(open, ride.id);

    expect(outcome.status === 'saved' ? outcome.warnings : []).toStrictEqual([
      ROUTE_SHARE_FAULT_TEXT['start-withheld'],
    ]);
    expect((await readBack(open))?.visibility).toBe('private');
  });

  it('and for its end', async () => {
    const open = await openSeeded();
    const ride = await seedOutdoorRide(open, ATHLETE_A, 'ride-s-bend');
    await withZoneAt(open, sBend(SAMPLES - 1).position);

    const outcome = await make(open, ride.id);

    expect(outcome.status === 'saved' ? outcome.warnings : []).toStrictEqual([
      ROUTE_SHARE_FAULT_TEXT['end-withheld'],
    ]);
  });

  it('says nothing of the kind when the zone is in the middle of nowhere near it — the control', async () => {
    const open = await openSeeded();
    const ride = await seedOutdoorRide(open, ATHLETE_A, 'ride-s-bend');
    await withZoneAt(open, at(-20_000, -20_000));

    const outcome = await make(open, ride.id);

    expect(outcome.status === 'saved' ? outcome.warnings : ['not saved']).toStrictEqual([]);
  });
});

describe('what cannot become a route', () => {
  it('refuses an indoor ride, and writes nothing', async () => {
    const open = await openSeeded();
    const ride = await seedRide(open, ATHLETE_A, { id: activityId('ride-indoor') });

    expect(await make(open, ride.id)).toStrictEqual({ status: 'refused', message: NO_TRACK_TEXT });
    expect(await readBack(open)).toBeUndefined();
  });

  it('refuses a ride with a single fix, and writes nothing', async () => {
    const open = await openSeeded();
    const gap = Array.from({ length: SAMPLES - 1 }, (_, index) => index + 1);
    const ride = await seedOutdoorRide(open, ATHLETE_A, 'ride-one-fix', { gap });

    expect(await make(open, ride.id)).toStrictEqual({ status: 'refused', message: NO_TRACK_TEXT });
    expect(await readBack(open)).toBeUndefined();
  });

  it('says so, rather than throwing, when the write fails', async () => {
    const open = await openSeeded();
    const ride = await seedOutdoorRide(open, ATHLETE_A, 'ride-s-bend');

    const outcome = await make(open, ride.id, {
      wrap: (store) => ({
        getActivity: async (owner, id) => store.getActivity(owner, id),
        getStreamChannel: async (owner, id, channel) => store.getStreamChannel(owner, id, channel),
        listPrivacyZones: async (owner) => store.listPrivacyZones(owner),
        getTrimKey: async (owner) => store.getTrimKey(owner),
        putTrimKey: async (record) => store.putTrimKey(record),
        putRoute: async () => Promise.reject(new Error('QuotaExceededError')),
      }),
    });

    expect(outcome).toStrictEqual({ status: 'refused', message: ROUTE_NOT_STORED_TEXT });
    expect(await readBack(open)).toBeUndefined();
  });

  it('says so, rather than throwing, when the ride cannot be read', async () => {
    const open = await openSeeded();
    const ride = await seedOutdoorRide(open, ATHLETE_A, 'ride-s-bend');

    const outcome = await make(open, ride.id, {
      wrap: (store) => ({
        getActivity: async (owner, id) => store.getActivity(owner, id),
        getStreamChannel: async () => Promise.reject(new Error('stream blob is corrupt')),
        listPrivacyZones: async (owner) => store.listPrivacyZones(owner),
        getTrimKey: async (owner) => store.getTrimKey(owner),
        putTrimKey: async (record) => store.putTrimKey(record),
        putRoute: async (record) => store.putRoute(record),
      }),
    });

    expect(outcome).toStrictEqual({ status: 'refused', message: NO_SUCH_RIDE_TEXT });
  });
});

describe('thinning — Douglas–Peucker at a stated tolerance', () => {
  /**
   * A 1 km road east that bends `north` metres off straight at its middle and
   * rises `up` metres to it, both evenly: two straight halves, so the only
   * point Douglas–Peucker could want between the ends is the middle one.
   */
  function roadWithBump(north: number, up = 0): RoutePoint[] {
    return Array.from({ length: 101 }, (_, index) => {
      const share = 1 - Math.abs(index - 50) / 50;
      return {
        position: at(index * 10, north * share),
        elevation: altitudeMetres(up * share),
      };
    });
  }

  // Absolute numbers, not multiples of the constant: the tolerance is a
  // stated 5 m, and a test written relative to it would move with it.
  it('keeps a bend of 8 m, wider than the 5 m tolerance, and both ends', () => {
    expect(thinnedIndices(roadWithBump(8))).toStrictEqual([0, 50, 100]);
  });

  it('drops a wobble of 3 m, narrower than the tolerance', () => {
    expect(thinnedIndices(roadWithBump(3))).toStrictEqual([0, 100]);
  });

  it('keeps a rise of 2 m on a straight road, which a flat thinning would lose', () => {
    expect(thinnedIndices(roadWithBump(0, 2))).toStrictEqual([0, 50, 100]);
  });

  it('drops a rise of half a metre', () => {
    expect(thinnedIndices(roadWithBump(0, 0.5))).toStrictEqual([0, 100]);
  });

  it('keeps every point of a line of two or fewer', () => {
    const two = roadWithBump(0).slice(0, 2);
    expect(thinnedIndices(two)).toStrictEqual([0, 1]);
  });
});
