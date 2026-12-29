// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * One stored ride → a file for **somebody else**: the copy a rider hands to
 * another service — #5064.
 *
 * `export-activity.ts` writes the rider's own ride back to them, whole. This is
 * the other row of ADR 0004 decision E, *"your own activity, shared or published
 * to a third party — obfuscated, by decision C"*, and it is the same file: the
 * ride is read by the same reads and written by the same writer, with what the
 * rider's privacy zones cover taken out of the DATA in between.
 *
 * ## What is taken out
 *
 * `detail/privacy.ts` §`sharedTrack` decides which points are inside a zone, at
 * this ride's own jittered radius, so this copy and the shared copy the ride's
 * page shows agree. Then:
 *
 * - **A withheld sample is withheld whole**, not only its position. Its speed
 *   and its time are kept out too: a speed channel summed over the missing part
 *   is the length of the missing part, which with a bearing is the zone's centre
 *   again (decision B item 3, *"publish nothing that measures the trimmed
 *   part"*).
 * - **So is a run with no position that touches one**: a rider whose receiver
 *   dropped out beside their own front door was, as far as this device knows,
 *   still beside it.
 * - **The copy starts at the first point it carries**, and its times and its
 *   distance are its own (decision B items 3 and 4), never the ride's.
 * - **A lap any of whose samples were withheld is left out**, because its stored
 *   distance, climb and averages count them. The rest are carried as they are.
 *
 * A ride no zone touches is the ordinary export, byte for byte.
 */

import { seconds, unixSeconds } from '@onyourleft/domain';
import type {
  ActivityId,
  AthleteId,
  LapRecord,
  PrivacyZoneRecord,
  StreamChannels,
  StreamSet,
  TrimKeyStorage,
} from '@onyourleft/store';

import { sharedTrack, type SharedTrack } from '../detail/privacy';
import { trimKeyFor } from '../detail/trim-key';

import {
  ActivityExportError,
  readStoredRide,
  writeRideFile,
  type ExportedActivity,
  type StoredRide,
} from './export-activity';
import type { TransferStore } from './store-port';

/** The reads a copy for somebody else needs: the ride's, the zones and the trim key. */
export type SharedExportStore = Pick<TransferStore, 'getActivity' | 'getStreamSet' | 'listLaps'> &
  TrimKeyStorage & {
    listPrivacyZones(owner: AthleteId): Promise<PrivacyZoneRecord[]>;
  };

export interface SharedExport extends ExportedActivity {
  /** Whether any of the ride was inside a privacy zone and so is not in the file. */
  readonly trimmed: boolean;
}

/**
 * The ride as a FIT file for another service, trimmed by the rider's zones.
 *
 * FIT alone, because it is the one format that carries every sample channel
 * (`export-activity.ts` §`LOSSY_CHANNELS`) and the rider is not asked to choose.
 *
 * @throws {ActivityExportError} as `exportActivity` does, and `all-in-a-zone`
 * when nothing of the ride is left.
 */
export async function exportSharedActivity(options: {
  readonly store: SharedExportStore;
  readonly athleteId: AthleteId;
  readonly activityId: ActivityId;
}): Promise<SharedExport> {
  const { store, athleteId, activityId } = options;
  const ride = await readStoredRide(options);
  const zones = await store.listPrivacyZones(athleteId);
  const trimKey = await trimKeyFor(store, athleteId, zones);
  const track = await sharedTrack({
    activityId,
    latitude: ride.streams.channels.latitude,
    longitude: ride.streams.channels.longitude,
    zones,
    ...(trimKey === undefined ? {} : { trimKey }),
  });
  const trimmed = track.trimmedPoints > 0;
  return { ...writeRideFile(trimmed ? trimmedRide(ride, track) : ride, 'fit'), trimmed };
}

/** `ride` with nothing in it that `track` withheld, and nothing that measures it. */
function trimmedRide(ride: StoredRide, track: SharedTrack): StoredRide {
  const { activity, streams, laps } = ride;
  const withheld = withheldSamples(streams, track);
  const first = track.startsAtIndex;
  if (first === undefined) {
    throw new ActivityExportError(
      'all-in-a-zone',
      'every recorded point of that ride is inside a privacy zone',
    );
  }
  const last = withheld.lastIndexOf(false);
  const startedAt = unixSeconds(streams.startedAt + first * streams.sampleInterval);
  const elapsed = (last - first) * streams.sampleInterval;
  const channels = Object.fromEntries(
    Object.entries(streams.channels).map(([channel, samples]) => [
      channel,
      samples
        .slice(first, last + 1)
        .map((sample, index) => (withheld[first + index] === true ? undefined : sample)),
    ]),
  ) as StreamChannels;
  let recorded = 0;
  for (let index = 0; index <= last - first; index += 1) {
    if (Object.values(channels).some((samples) => samples[index] !== undefined)) recorded += 1;
  }
  return {
    activity: {
      ...activity,
      startedAt,
      // When the row was made is about the whole ride, so it does not travel.
      createdAt: startedAt,
      elapsedTime: seconds(elapsed),
      movingTime: seconds(Math.min(elapsed, recorded * streams.sampleInterval)),
      distance: track.distance,
    },
    streams: { ...streams, startedAt, sampleCount: last - first + 1, channels },
    laps: laps.filter((lap) => lapIsWhole(lap, streams, withheld, first)),
  };
}

/**
 * Which samples of the ride the copy does not carry. A sample with no position
 * goes with its nearest neighbours that have one: withheld if either is.
 */
function withheldSamples(streams: StreamSet, track: SharedTrack): readonly boolean[] {
  const { latitude, longitude } = streams.channels;
  const emitted = new Set(
    track.segments.flatMap((segment) => segment.points.map((point) => point.index)),
  );
  const withheld = Array.from<boolean>({ length: streams.sampleCount }).fill(false);
  /** Whether the last sample with a position was withheld. */
  let inside = false;
  /** Where the run with no position being walked began. */
  let run = 0;
  for (let index = 0; index < streams.sampleCount; index += 1) {
    if (latitude?.[index] === undefined || longitude?.[index] === undefined) {
      withheld[index] = inside;
      continue;
    }
    inside = !emitted.has(index);
    withheld[index] = inside;
    if (inside) withheld.fill(true, run, index);
    run = index + 1;
  }
  return withheld;
}

/** Whether every sample `lap` counted is in the copy, which starts at `first`. */
function lapIsWhole(
  lap: LapRecord,
  streams: StreamSet,
  withheld: readonly boolean[],
  first: number,
): boolean {
  const slot = (instant: number): number => (instant - streams.startedAt) / streams.sampleInterval;
  const from = Math.floor(slot(lap.startedAt));
  const to = Math.ceil(slot(lap.startedAt + lap.elapsedTime));
  return from >= first && !withheld.slice(from, to).includes(true);
}
