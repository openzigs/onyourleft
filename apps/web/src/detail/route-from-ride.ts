// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Make a route from a recorded ride — #2741.
 *
 * A rider who enjoyed a ride saves its line as a route, to ride again on the
 * trainer or send to a head unit (Ride with GPS offers the same). **The ride is
 * not touched**: this reads it and writes a new `RouteRecord`, and the two are
 * separate records from then on. Deleting either leaves the other, which
 * `route-from-ride.test.ts` reads back.
 *
 * ## The line: the ride's own fixes, thinned
 *
 * A recorded track has a fix a second, thousands of them, most on a straight
 * road between two others. The route keeps the track's geometry **freehand**:
 * it is not snapped to roads (that is #2747), and it is thinned by
 * Douglas–Peucker before the profile is built, with the tolerance stated:
 *
 * - **{@link THINNING_ACROSS_METRES} = 5 m across the line**, about a lane and a
 *   half. Finer than a phone's GPS noise is worth keeping, coarser than a bend
 *   a rider would notice missing.
 * - **{@link THINNING_HEIGHT_METRES} = 1 m in height**, so a climb on a straight
 *   road keeps its shape: thinning in two dimensions alone would join the
 *   bottom and top of a straight hill with one ramp and lose every roller on it.
 *
 * `RouteRecord` stores a profile and no legs (`packages/store`), so "freehand
 * legs between thinned control points" is, in the stored record, the profile
 * `routeProfile` builds through the kept points — which is also what an
 * imported GPX route is.
 *
 * Positions with a gap in the stream (a tunnel, a dropout) are joined straight
 * across: a route has to be continuous, and a straight join is what a freehand
 * leg is.
 *
 * ## Who owns it, and who can see it
 *
 * - **Its `createdBy` is the ride's owner**: the port's athlete, whose ride was
 *   read with that same id. No other athlete's id is in reach of this module.
 * - **Private**, with no option here to make it anything else, for
 *   `routes/save.ts` §`routeFromGpx`'s reason.
 * - **A ride that starts or ends in a privacy zone** produces the warning
 *   `routes/share.ts` gives a route that cannot be shared as itself
 *   (`ROUTE_SHARE_FAULT_TEXT`). The route is still saved: it is private, and a
 *   rider's own route is theirs whole (ADR 0004 decision E). The warning is
 *   what they would otherwise learn only when they tried to share it.
 */

import {
  altitudeMetres,
  degreesLatitude,
  degreesLongitude,
  geographicPosition,
  RouteError,
  routeProfile,
  type AltitudeMetres,
  type GeographicPosition,
  type RoutePoint,
  type UnixSeconds,
} from '@onyourleft/domain';
import type {
  ActivityId,
  ActivityRecord,
  AthleteId,
  PrivacyZoneRecord,
  RouteId,
  RouteRecord,
  Samples,
  StreamChannel,
  TrimKeyRecord,
} from '@onyourleft/store';

import { MAXIMUM_ROUTE_NAME_LENGTH } from '../routes/save';
import { ROUTE_SHARE_FAULT_TEXT, routeShare } from '../routes/share';
import { trimKeyFor } from './trim-key';

/** Douglas–Peucker's tolerance across the line, in metres. See the module comment. */
export const THINNING_ACROSS_METRES = 5;

/** Douglas–Peucker's tolerance in height, in metres. See the module comment. */
export const THINNING_HEIGHT_METRES = 1;

/** The reads and the one write this needs. `ActivityStore` satisfies it structurally. */
export interface RouteFromRideStore {
  getActivity(owner: AthleteId, id: ActivityId): Promise<ActivityRecord | undefined>;
  getStreamChannel<C extends StreamChannel>(
    owner: AthleteId,
    id: ActivityId,
    channel: C,
  ): Promise<Samples<C> | undefined>;
  listPrivacyZones(owner: AthleteId): Promise<PrivacyZoneRecord[]>;
  putRoute(record: RouteRecord): Promise<RouteId>;
  /** This device's trim key (#4449), read or made only when the rider has a zone. */
  getTrimKey(owner: AthleteId): Promise<TrimKeyRecord | undefined>;
  putTrimKey(record: TrimKeyRecord): Promise<void>;
}

export interface RouteFromRideOptions {
  readonly store: RouteFromRideStore;
  /** The rider whose ride this is, and who will own the route. */
  readonly owner: AthleteId;
  readonly rideId: ActivityId;
  /** A fresh id. Passed in, like every other new id on this page. */
  readonly routeId: RouteId;
  /** Passed in rather than read: this module consults no clock. */
  readonly now: UnixSeconds;
}

export type RouteFromRideOutcome =
  | {
      readonly status: 'saved';
      readonly record: RouteRecord;
      /** One sentence per way the ride touches a privacy zone. Empty when it does not. */
      readonly warnings: readonly string[];
      /** How many of the ride's fixes the thinned line kept. */
      readonly kept: number;
    }
  | { readonly status: 'refused'; readonly message: string };

/** The ride has no GPS track: an indoor ride, or one whose track is gone. */
export const NO_TRACK_TEXT =
  'This ride has no GPS track, so there is no line to make a route from.';

/** The ride is not in this athlete's store. */
export const NO_SUCH_RIDE_TEXT = 'This ride could not be read from this device.';

/** The route was made and could not be stored. */
export const ROUTE_NOT_STORED_TEXT =
  'The route could not be saved on this device. Nothing has been written, and the ride is unchanged.';

/** A track with no height anywhere is saved flat, as a drawn route is, and the rider is told. */
export const FLAT_RIDE_ROUTE_TEXT =
  'This ride recorded no heights, so the route is saved flat: its climb reads 0 m.';

/** One fix in local metres, for the thinning. */
interface Local {
  readonly x: number;
  readonly y: number;
  /** Height scaled so that {@link THINNING_HEIGHT_METRES} weighs what {@link THINNING_ACROSS_METRES} does. */
  readonly z: number;
}

const METRES_PER_DEGREE = 111_194.9;

/** The distance of `point` from the segment `from`–`to`, in local metres. */
function offSegment(point: Local, from: Local, to: Local): number {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dz = to.z - from.z;
  const length = dx * dx + dy * dy + dz * dz;
  const along =
    length === 0
      ? 0
      : Math.max(
          0,
          Math.min(
            1,
            ((point.x - from.x) * dx + (point.y - from.y) * dy + (point.z - from.z) * dz) / length,
          ),
        );
  const ex = from.x + along * dx - point.x;
  const ey = from.y + along * dy - point.y;
  const ez = from.z + along * dz - point.z;
  return Math.sqrt(ex * ex + ey * ey + ez * ez);
}

/**
 * Douglas–Peucker over `points`: the indices it keeps, in order, ends always.
 *
 * Iterative, with an explicit stack: a four-hour ride is 14 400 fixes, and a
 * recursive version on a track that defeats the split (a slow spiral) would
 * nest as deep as the track is long.
 */
export function thinnedIndices(points: readonly RoutePoint[]): readonly number[] {
  if (points.length <= 2) return points.map((_, index) => index);
  const origin = points[0]?.position;
  const scale = Math.cos(((origin?.latitude ?? 0) * Math.PI) / 180);
  const heightWeight = THINNING_ACROSS_METRES / THINNING_HEIGHT_METRES;
  const local: Local[] = points.map((point) => ({
    x: (point.position.longitude - (origin?.longitude ?? 0)) * METRES_PER_DEGREE * scale,
    y: (point.position.latitude - (origin?.latitude ?? 0)) * METRES_PER_DEGREE,
    z: (point.elevation ?? 0) * heightWeight,
  }));
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length > 0) {
    const [first, last] = stack.pop() ?? [0, 0];
    const from = local[first];
    const to = local[last];
    if (from === undefined || to === undefined) continue;
    let farthest = -1;
    let distance = THINNING_ACROSS_METRES;
    for (let index = first + 1; index < last; index += 1) {
      const point = local[index];
      if (point === undefined) continue;
      const off = offSegment(point, from, to);
      if (off > distance) {
        distance = off;
        farthest = index;
      }
    }
    if (farthest !== -1) {
      keep[farthest] = 1;
      stack.push([first, farthest], [farthest, last]);
    }
  }
  const kept: number[] = [];
  keep.forEach((flag, index) => {
    if (flag === 1) kept.push(index);
  });
  return kept;
}

/** The ride's positioned fixes, with their heights, gaps skipped. */
function fixesOf(
  latitude: Samples<'latitude'>,
  longitude: Samples<'longitude'>,
  altitude: Samples<'altitude'> | undefined,
): RoutePoint[] {
  const fixes: RoutePoint[] = [];
  const count = Math.min(latitude.length, longitude.length);
  for (let index = 0; index < count; index += 1) {
    const lat = latitude[index];
    const lon = longitude[index];
    if (lat === undefined || lon === undefined) continue;
    let position: GeographicPosition;
    try {
      position = geographicPosition(degreesLatitude(lat), degreesLongitude(lon));
    } catch {
      // A stored fix the domain refuses is not a place. Dropped, as an
      // importer drops an unreadable point; never quoted (ADR 0004 D).
      continue;
    }
    const elevation: AltitudeMetres | undefined = altitude?.[index];
    fixes.push({ position, elevation });
  }
  return fixes;
}

/** The route's name: the ride's, within the limit a route name has. */
function routeName(activity: ActivityRecord): string {
  const name = activity.name.trim();
  return (name.length > 0 ? name : 'Route from a ride').slice(0, MAXIMUM_ROUTE_NAME_LENGTH);
}

/**
 * Read a ride, make its line a route, and save it.
 *
 * **Never throws**: every failure is a refusal with a sentence, because the
 * caller is a click handler on the ride's page.
 */
export async function routeFromRide(options: RouteFromRideOptions): Promise<RouteFromRideOutcome> {
  const { store, owner, rideId } = options;
  let activity: ActivityRecord | undefined;
  let latitude: Samples<'latitude'> | undefined;
  let longitude: Samples<'longitude'> | undefined;
  let altitude: Samples<'altitude'> | undefined;
  let zones: PrivacyZoneRecord[];
  let trimKey: CryptoKey | undefined;
  try {
    activity = await store.getActivity(owner, rideId);
    if (activity === undefined) return { status: 'refused', message: NO_SUCH_RIDE_TEXT };
    latitude = await store.getStreamChannel(owner, rideId, 'latitude');
    longitude = await store.getStreamChannel(owner, rideId, 'longitude');
    altitude = await store.getStreamChannel(owner, rideId, 'altitude');
    zones = await store.listPrivacyZones(owner);
    trimKey = await trimKeyFor(store, owner, zones);
  } catch {
    return { status: 'refused', message: NO_SUCH_RIDE_TEXT };
  }
  if (latitude === undefined || longitude === undefined) {
    return { status: 'refused', message: NO_TRACK_TEXT };
  }

  const fixes = fixesOf(latitude, longitude, altitude);
  const flat = !fixes.some((fix) => fix.elevation !== undefined);
  const heights = flat
    ? fixes.map((fix) => ({ position: fix.position, elevation: altitudeMetres(0) }))
    : fixes;
  const kept = thinnedIndices(heights).flatMap((index) => {
    const fix = heights[index];
    return fix === undefined ? [] : [fix];
  });

  let profile: RouteRecord['profile'];
  try {
    profile = routeProfile(kept);
  } catch (error: unknown) {
    if (error instanceof RouteError) return { status: 'refused', message: NO_TRACK_TEXT };
    throw error;
  }

  const record: RouteRecord = {
    id: options.routeId,
    createdBy: owner,
    name: routeName(activity),
    profile,
    visibility: 'private',
    createdAt: options.now,
    updatedAt: options.now,
  };

  try {
    await store.putRoute(record);
  } catch {
    return { status: 'refused', message: ROUTE_NOT_STORED_TEXT };
  }

  const warnings = (await routeShare(record, zones, trimKey)).faults.map(
    (fault) => ROUTE_SHARE_FAULT_TEXT[fault],
  );
  if (flat) warnings.push(FLAT_RIDE_ROUTE_TEXT);
  return { status: 'saved', record, warnings, kept: kept.length };
}
