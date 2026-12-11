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
 * sample it is assigned, which is what a head unit counts down to. The points
 * keep the order they were given, which is route order, so the samples are the
 * non-decreasing assignment with the least total squared distance
 * (`assignSamples`, #4118): the distances never decrease, and one point nearer
 * a later pass of its place does not drag the points after it with it.
 *
 * What it cannot tell apart: a point whose place the route passes twice with
 * nothing to separate the passes is given the first. A loop whose only points
 * are a Start and a Finish on the same spot gets 0 m for both. The position
 * alone does not say which pass a point means; a point between the two does.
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
 * The grid sample each course point is placed at, in route order.
 *
 * The points are in route order, so their samples must never go backwards: on
 * a route that passes the same place twice (a loop's start and finish, the two
 * legs of an out-and-back) a point after the first pass would otherwise be
 * matched to the later one, and the distances a head unit counts down to would
 * go backwards (#4118). Taking each point's own nearest sample at or after the
 * last one is not enough: one point a hair nearer a later pass drags every
 * point after it to the tail of the route. So this is the non-decreasing
 * assignment with the least total squared distance, found by a dynamic
 * programme over (point, sample). Of two equally good samples it keeps the
 * earlier, the one a rider reaches first.
 *
 * Distance is an equirectangular measure, which at route scale orders samples
 * the same way a great-circle one does and needs no trigonometry per sample.
 */
function assignSamples(
  profile: RouteProfile,
  points: readonly RouteCoursePoint[],
): readonly number[] {
  const count = profile.positions.length;
  // Per point, the best earlier sample to have come from, for each sample.
  const origins: Int32Array[] = [];
  let costs = new Float64Array(count);
  points.forEach((point, row) => {
    const scale = Math.cos((point.position.latitude * Math.PI) / 180);
    const next = new Float64Array(count);
    const from = new Int32Array(count);
    let bestBefore = 0;
    let bestIndex = 0;
    for (let index = 0; index < count; index += 1) {
      if (row > 0 && (index === 0 || (costs[index] as number) < bestBefore)) {
        bestBefore = costs[index] as number;
        bestIndex = index;
      }
      const sample = profile.positions[index] as GeographicPosition;
      const north = sample.latitude - point.position.latitude;
      const east = (sample.longitude - point.position.longitude) * scale;
      next[index] = bestBefore + north * north + east * east;
      from[index] = bestIndex;
    }
    origins.push(from);
    costs = next;
  });
  const samples = new Array<number>(points.length);
  let sample = 0;
  for (let index = 1; index < count; index += 1) {
    if ((costs[index] as number) < (costs[sample] as number)) sample = index;
  }
  for (let row = points.length - 1; row >= 0; row -= 1) {
    samples[row] = sample;
    sample = (origins[row] as Int32Array)[sample] as number;
  }
  return samples;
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
  const samples = assignSamples(profile, points);
  for (const [row, point] of points.entries()) {
    const [latitude, longitude] = semicircles(point.position);
    const sample = samples[row] as number;
    writer.message(shape, [
      numericValue(latitude),
      numericValue(longitude),
      numericValue(centimetres(sample * profile.resolution)),
      numericValue(COURSE_POINT_KINDS.indexOf(point.kind)),
      textValue(point.name ?? ''),
    ]);
  }
}
