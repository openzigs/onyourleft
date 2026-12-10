// SPDX-License-Identifier: Apache-2.0

/**
 * Export a route as a FIT **course** file, with its course points — #2738.
 *
 * Garmin and Wahoo head units load a course as FIT, which is why Ride with
 * GPS's head-unit export is FIT. The container is the one the activity
 * encoder writes (`FitContainerWriter`: header, definitions, data, both
 * CRCs), so this file only chooses the messages:
 *
 * | Message | Fields written |
 * |---|---|
 * | `file_id` | `type` = course (6), `manufacturer` = development (255) |
 * | `course` | `sport` = cycling, `name` when the route has one |
 * | `record`, one per profile grid sample | `position_lat`, `position_long`, `altitude`, `distance` |
 * | `course_point`, one per kept point | `position_lat`, `position_long`, `distance`, `type`, `name` |
 *
 * ## What it does not write, and why
 *
 * - **No timestamps.** A route happened to nobody, `tcx-course.ts`'s reason
 *   for writing a course time of zero. A FIT `date_time` is optional on every
 *   one of these messages, so here it is absent rather than invented.
 * - **No lap and no timer events.** Course files from planners often carry
 *   both. Whether a device needs them is a hardware question, tracked with the
 *   rest of real-consumer validation under #138 and the device list (#733).
 * - **No gradient and no attribution text**, each reported as a fault: FIT has
 *   a field for gradient this does not fill, and no free-text field at all for
 *   the OpenStreetMap notice GPX and TCX carry.
 *
 * ## Course points
 *
 * Capped by `capCoursePoints` (`course.ts`), the rule every course exporter
 * applies. Each point's `distance` is the distance along the route of the grid
 * sample nearest it, which is what a head unit counts down to; the points
 * keep the order they were given, which is route order.
 *
 * ## Provenance
 *
 * Every message and field number is `decode/profile.ts`'s, recorded with its
 * public source in `packages/fit/README.md` §3 (ADR 0006 R2). No Garmin FIT SDK
 * source was read or pasted (CLAUDE.md §6). No field name is a load-metric
 * trademark.
 */

import type { GeographicPosition, RouteProfile } from '@onyourleft/domain';
import {
  degreesLatitudeToSemicircles,
  degreesLongitudeToSemicircles,
  metresToFitAltitude,
  UnitError,
} from '@onyourleft/domain';

import { FIELD, FILE_TYPE_COURSE, GLOBAL_MESSAGE, SCALE, SPORT_CYCLING } from '../decode/profile';
import type { EncodeMessageShape } from '../encode/container';
import { BASE_TYPE, FitContainerWriter, numericValue, textValue } from '../encode/container';
import { fitStringSize } from '../encode/utf8';
import type { ExportableRoute, RouteExportFault, RouteExportOptions } from './course';
import { capCoursePoints, coursePointsTruncatedFault } from './course';
import { COURSE_POINT_KINDS, type RouteCoursePoint } from './course-point';

/** `manufacturer` = development: software that is not a shipping device. */
const DEVELOPMENT_MANUFACTURER = 255;

/** A FIT field's size is one byte, so a string field holds at most 254 bytes and its NUL. */
const MAXIMUM_STRING_FIELD = 255;

/** A FIT course file and everything it could not carry. */
export interface FitRouteExportResult {
  readonly bytes: Uint8Array;
  readonly faults: readonly RouteExportFault[];
}

/** Always reported: see the module comment. */
const FIT_GRADIENT_FAULT: RouteExportFault = {
  code: 'fit-gradient-is-not-written',
  message:
    'Gradient is not written: the file carries heights, so your device works out its own ' +
    'gradient and may show slightly different numbers from this app.',
};

/** Reported whenever an attribution was asked for, which is the default. */
const FIT_ATTRIBUTION_FAULT: RouteExportFault = {
  code: 'fit-attribution-has-no-field',
  message:
    'A FIT course has no field for the "© OpenStreetMap contributors" notice that GPX and TCX ' +
    'files carry, so this file does not include it.',
};

const FILE_ID: EncodeMessageShape = {
  globalMessageNumber: GLOBAL_MESSAGE.fileId,
  fields: [
    { number: FIELD.fileId.type, size: 1, baseType: BASE_TYPE.enum },
    { number: FIELD.fileId.manufacturer, size: 2, baseType: BASE_TYPE.uint16 },
  ],
};

const RECORD: EncodeMessageShape = {
  globalMessageNumber: GLOBAL_MESSAGE.record,
  fields: [
    { number: FIELD.record.positionLatitude, size: 4, baseType: BASE_TYPE.sint32 },
    { number: FIELD.record.positionLongitude, size: 4, baseType: BASE_TYPE.sint32 },
    { number: FIELD.record.altitude, size: 2, baseType: BASE_TYPE.uint16 },
    { number: FIELD.record.distance, size: 4, baseType: BASE_TYPE.uint32 },
  ],
};

function stringSize(texts: readonly string[]): number {
  return Math.min(MAXIMUM_STRING_FIELD, Math.max(1, ...texts.map(fitStringSize)));
}

function semicircles(position: GeographicPosition): [number, number] {
  return [
    degreesLatitudeToSemicircles(position.latitude),
    degreesLongitudeToSemicircles(position.longitude),
  ];
}

/** `distance` fields are whole centimetres. */
function centimetres(metres: number): number {
  return Math.round(metres * SCALE.distance);
}

/**
 * The distance along the route of the grid sample nearest `position`.
 *
 * Nearest by an equirectangular measure, which at route scale orders samples
 * the same way a great-circle one does and needs no trigonometry per sample.
 * On a route that passes the same place twice this picks the first pass,
 * which is the one a rider reaches first.
 */
function distanceAlong(profile: RouteProfile, position: GeographicPosition): number {
  const scale = Math.cos((position.latitude * Math.PI) / 180);
  let best = 0;
  let bestSquared = Number.POSITIVE_INFINITY;
  profile.positions.forEach((sample, index) => {
    const north = sample.latitude - position.latitude;
    const east = (sample.longitude - position.longitude) * scale;
    const squared = north * north + east * east;
    if (squared < bestSquared) {
      bestSquared = squared;
      best = index;
    }
  });
  return best * profile.resolution;
}

/** Write a route as a FIT course file. */
export function encodeFitRoute(
  route: ExportableRoute,
  options: Pick<RouteExportOptions, 'attribution'> = {},
): FitRouteExportResult {
  const faults: RouteExportFault[] = [FIT_GRADIENT_FAULT];
  if (options.attribution !== null) faults.push(FIT_ATTRIBUTION_FAULT);
  const { kept, dropped } = capCoursePoints(route.coursePoints);
  if (dropped > 0) faults.push(coursePointsTruncatedFault(dropped));

  const writer = new FitContainerWriter();
  writer.message(FILE_ID, [numericValue(FILE_TYPE_COURSE), numericValue(DEVELOPMENT_MANUFACTURER)]);

  const name = route.name ?? '';
  writer.message(
    {
      globalMessageNumber: GLOBAL_MESSAGE.course,
      fields: [
        { number: FIELD.course.sport, size: 1, baseType: BASE_TYPE.enum },
        { number: FIELD.course.name, size: stringSize([name]), baseType: BASE_TYPE.string },
      ],
    },
    [numericValue(SPORT_CYCLING), textValue(name)],
  );

  writeRecords(writer, route.profile);
  writeCoursePoints(writer, route.profile, kept);

  return { bytes: writer.finish(), faults };
}

/**
 * A height as FIT's `uint16` altitude, or a gap for one it cannot hold.
 *
 * FIT's altitude reaches from 500 m below sea level to about 12.6 km above.
 * A height outside that is written as absent rather than refused, because an
 * export never fails for a fault (`course.ts`), and the device interpolates
 * across a gap.
 */
function fitAltitude(
  elevation: RouteProfile['elevations'][number] | undefined,
): number | undefined {
  if (elevation === undefined) return undefined;
  try {
    return metresToFitAltitude(elevation);
  } catch (cause) {
    if (!(cause instanceof UnitError)) throw cause;
    return undefined;
  }
}

function writeRecords(writer: FitContainerWriter, profile: RouteProfile): void {
  profile.positions.forEach((position, index) => {
    const [latitude, longitude] = semicircles(position);
    writer.message(RECORD, [
      numericValue(latitude),
      numericValue(longitude),
      numericValue(fitAltitude(profile.elevations[index])),
      numericValue(centimetres(index * profile.resolution)),
    ]);
  });
}

function writeCoursePoints(
  writer: FitContainerWriter,
  profile: RouteProfile,
  points: readonly RouteCoursePoint[],
): void {
  if (points.length === 0) return;
  // One definition for every point, so the name field is as wide as the
  // longest name: a FIT definition fixes each field's size for every message
  // written against it.
  const shape: EncodeMessageShape = {
    globalMessageNumber: GLOBAL_MESSAGE.coursePoint,
    fields: [
      { number: FIELD.coursePoint.positionLatitude, size: 4, baseType: BASE_TYPE.sint32 },
      { number: FIELD.coursePoint.positionLongitude, size: 4, baseType: BASE_TYPE.sint32 },
      { number: FIELD.coursePoint.distance, size: 4, baseType: BASE_TYPE.uint32 },
      { number: FIELD.coursePoint.type, size: 1, baseType: BASE_TYPE.enum },
      {
        number: FIELD.coursePoint.name,
        size: stringSize(points.map((point) => point.name ?? '')),
        baseType: BASE_TYPE.string,
      },
    ],
  };
  for (const point of points) {
    const [latitude, longitude] = semicircles(point.position);
    writer.message(shape, [
      numericValue(latitude),
      numericValue(longitude),
      numericValue(centimetres(distanceAlong(profile, point.position))),
      numericValue(COURSE_POINT_KINDS.indexOf(point.kind)),
      textValue(point.name ?? ''),
    ]);
  }
}
