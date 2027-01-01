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
 * - **For a rider with any zone, so is whatever came before the first point or
 *   after the last**, zone near it or not. A receiver often gets its first fix
 *   only once the rider has left home, and loses it before they are back: the
 *   ride's true start and the speeds up to that fix then measure the way from
 *   the door, and no recorded point says that a zone was near. A gap in the
 *   middle, with a point outside every zone on each side of it, stays.
 * - **The copy starts at the first point it carries**, and its times and its
 *   distance are its own (decision B items 3 and 4), never the ride's.
 * - **A lap any of whose samples were withheld is left out**, because its stored
 *   distance, climb and averages count them. The rest are carried as they are.
 *
 * A ride of which nothing is taken out is the ordinary export, byte for byte: a
 * rider with no zone, a ride with no position at all, and one placed from its
 * first second to its last that meets no zone.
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
  /**
   * Whether a start or an end with no recorded position was left out, because
   * the rider has a zone it may have been in.
   */
  readonly unplacedLeftOut: boolean;
  /**
   * Whether the whole recorded track is in the file because the rider has no
   * zone (#5287). `false` for a ride with no position, whose file holds no place.
   */
  readonly wholeTrack: boolean;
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
  const unplacedLeftOut = zones.length > 0 && hasUnplacedEnd(ride);
  const copy = trimmed || unplacedLeftOut ? trimmedRide(ride, track) : ride;
  const wholeTrack = zones.length === 0 && placedSpan(ride.streams) !== undefined;
  return { ...writeRideFile(copy, 'fit'), trimmed, unplacedLeftOut, wholeTrack };
}

/**
 * {@link SharedExport.wholeTrack} as it can be said before the file is made, with
 * no sample read: a press is days away for most rides a page shows.
 */
export async function wouldHoldWholeTrack(options: {
  readonly store: Pick<SharedExportStore, 'getActivity' | 'listPrivacyZones'>;
  readonly athleteId: AthleteId;
  readonly activityId: ActivityId;
}): Promise<boolean> {
  const { store, athleteId, activityId } = options;
  const activity = await store.getActivity(athleteId, activityId);
  if (activity?.hasPosition !== true) return false;
  return (await store.listPrivacyZones(athleteId)).length === 0;
}

/** The first and last samples with a position, or `undefined` for a ride with none. */
function placedSpan(
  streams: StreamSet,
): { readonly first: number; readonly last: number } | undefined {
  const { latitude, longitude } = streams.channels;
  const placed = Array.from(
    { length: streams.sampleCount },
    (_, index) => latitude?.[index] !== undefined && longitude?.[index] !== undefined,
  );
  const first = placed.indexOf(true);
  return first === -1 ? undefined : { first, last: placed.lastIndexOf(true) };
}

/**
 * Whether `ride` has positions and also a start or an end without one. The
 * ride's own times count as well as its samples: a file may state a start earlier
 * than anything it recorded. A part of one interval at the end is rounding.
 */
function hasUnplacedEnd({ activity, streams }: StoredRide): boolean {
  const span = placedSpan(streams);
  if (span === undefined) return false;
  const placedFrom = streams.startedAt + span.first * streams.sampleInterval;
  const placedTo = streams.startedAt + (span.last + 1) * streams.sampleInterval;
  return (
    span.first > 0 ||
    span.last < streams.sampleCount - 1 ||
    activity.startedAt < placedFrom ||
    activity.startedAt + activity.elapsedTime >= placedTo + streams.sampleInterval
  );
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
 * goes with its nearest neighbours that have one: withheld if either is, and
 * at the end, where there is none after it. The copy's first point cuts the start.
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
  return withheld.fill(true, run);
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
  // A lap may run a part of one interval past the last sample, and no further.
  return from >= first && to <= withheld.length + 1 && !withheld.slice(from, to).includes(true);
}
