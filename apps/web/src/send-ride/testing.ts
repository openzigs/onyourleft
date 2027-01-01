// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A {@link SendRidePort} over a real store on disk, that keeps what it was asked
 * to save and to open — #5064. Its ride starts at home, inside a privacy zone.
 */

import { distanceBetween, metres, seconds, unixSeconds } from '@onyourleft/domain';
import {
  privacyZoneId,
  type NewActivity,
  type NewStreamSet,
  type PrivacyZoneRecord,
} from '@onyourleft/store';
import {
  ATHLETE_A,
  rideFor,
  seedAthletes,
  streamSetFor,
  type StoreHarness,
} from '@onyourleft/store/testing';

import type { DownloadableFile, SaveFile } from '../transfer/store-port';

import type { SendRidePort } from './send-ride-port';

export interface SeededRide {
  readonly ride: NewActivity;
  readonly streams: NewStreamSet;
  readonly home: PrivacyZoneRecord;
}

/**
 * A ride of 400 s from the door of a 60 m zone, and the zone, in the store.
 * `zone: false` leaves the zone out of the store, as for a rider who has none.
 */
export async function seedRideFromHome(
  harness: StoreHarness,
  overrides: Partial<NewActivity> = {},
  { zone = true }: { readonly zone?: boolean } = {},
): Promise<SeededRide> {
  await seedAthletes(harness);
  const ride = rideFor(ATHLETE_A, {
    name: 'Tuesday loop',
    hasPosition: true,
    elapsedTime: seconds(400),
    movingTime: seconds(400),
    ...overrides,
  });
  const streams = streamSetFor(ride, { sampleCount: 400 });
  const latitude = streams.channels.latitude?.[0];
  const longitude = streams.channels.longitude?.[0];
  if (latitude === undefined || longitude === undefined) throw new Error('no position');
  const home: PrivacyZoneRecord = {
    id: privacyZoneId('zone-home'),
    athleteId: ATHLETE_A,
    centre: { latitude, longitude },
    radius: metres(60),
    label: 'home',
    createdAt: unixSeconds(1_700_000_000),
  };
  await harness.write(async (store) => {
    await store.putActivity(ride);
    await store.putStreamSet(streams);
    if (zone) await store.putPrivacyZone(home);
  });
  return { ride, streams, home };
}

/** How near any position in `positions` comes to a zone's centre, in metres. */
export function nearestTo(
  zone: PrivacyZoneRecord,
  positions: readonly PrivacyZoneRecord['centre'][],
): number {
  return Math.min(...positions.map((each) => distanceBetween(each, zone.centre)));
}

export interface RecordingSendRidePort extends SendRidePort {
  /** `save` and `open`, in the order they were asked for. */
  readonly did: string[];
  readonly files: DownloadableFile[];
  readonly opened: string[];
}

export function recordingSendRidePort(
  harness: StoreHarness,
  save: SaveFile = () => Promise.resolve('chosen'),
  rideInProgress: () => boolean = () => false,
): RecordingSendRidePort {
  const did: string[] = [];
  const files: DownloadableFile[] = [];
  const opened: string[] = [];
  return {
    did,
    files,
    opened,
    athleteId: ATHLETE_A,
    store: {
      getActivity: async (owner, id) => harness.read(async (store) => store.getActivity(owner, id)),
      getStreamSet: async (owner, id) =>
        harness.read(async (store) => store.getStreamSet(owner, id)),
      listLaps: async (owner, id) => harness.read(async (store) => store.listLaps(owner, id)),
      listPrivacyZones: async (owner) =>
        harness.read(async (store) => store.listPrivacyZones(owner)),
      getTrimKey: async (owner) => harness.read(async (store) => store.getTrimKey(owner)),
      putTrimKey: async (record) => {
        await harness.write(async (store) => store.putTrimKey(record));
      },
    },
    rideInProgress,
    save: (file) => {
      did.push('save');
      files.push(file);
      return save(file);
    },
    openPage: (address) => {
      did.push('open');
      opened.push(address);
    },
  };
}
