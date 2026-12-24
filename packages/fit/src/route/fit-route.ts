// SPDX-License-Identifier: Apache-2.0

/**
 * Import a route from a FIT course file — #2740.
 *
 * A FIT course is the same container as a FIT activity: a `file_id`, then
 * `record` messages carrying a position and a height each, plus a `course`
 * message with the course's name and a `course_point` message per announced
 * place. So this streams the file through the one container reader
 * (`streamFitContainer`) and keeps three things from it: the points, the name
 * and the course points. A recorded ride's FIT file has the same `record`s and
 * imports the same way; it just has no name and no course points.
 *
 * ## A damaged file is refused, not imported short
 *
 * `decodeFitActivity` keeps what it could read from a truncated file, because
 * discarding a ride loses something that cannot be recorded again. **A route is
 * the other way round.** A course cut off by a truncation is a route that stops
 * early with nothing to say so, and a rider follows it out and finds the end
 * missing on the road. The file the planner wrote is still on their device, so
 * the cost of refusing is a second try with a good copy.
 *
 * So every structural fault the container collects — a header promising more
 * data than the file holds, a record running off the end, a missing checksum,
 * a record naming a type nothing defined — is **thrown** here, and the
 * container's own thrown faults (a bad signature, a bad checksum) pass through
 * unchanged. A field that decodes to a value the domain rejects stays a
 * recoverable fault in `DecodedRoute.faults`, for `decodeGpxRoute`'s reason: one
 * bad point in a thousand should not cost the rider the route.
 *
 * ## Errors carry no coordinate
 *
 * ADR 0004 decision D. The container's messages name byte offsets, sizes and
 * message numbers, never a field's value, and the faults raised below name the
 * field and the rule.
 *
 * ## Provenance
 *
 * `course` = 31, `course_point` = 32, and the field numbers in
 * `decode/profile.ts` are recorded with their public source in
 * `packages/fit/README.md` §3, under ADR 0006 R2. No Garmin FIT SDK source was
 * read for this.
 */

import type { GeographicPosition, RoutePoint, RouteProfileOptions } from '@onyourleft/domain';
import { RouteError, routeProfile, UnitError } from '@onyourleft/domain';

import type { FitFieldValue } from '../decode/base-types';
import type { FitMessage } from '../decode/container';
import { streamFitContainer } from '../decode/container';
import { FitDecodeError } from '../decode/errors';
import type { FitFaultCode } from '../decode/errors';
import { FIELD, GLOBAL_MESSAGE } from '../decode/profile';
import type { FaultList } from '../fault-list';
import { faultList } from '../fault-list';
import { FIT_MEASURE, SEMICIRCLES } from '../measures';
import { MAXIMUM_POINTS } from '../point-limit';
import type { RouteCoursePoint } from './course-point';
import { coursePointKindOfFitType } from './course-point';
import type { DecodedRoute } from './gpx-route';
import { isPlausibleRouteElevation, ROUTE_ELEVATION_RANGE } from './plausible-elevation';

/**
 * The container faults that make a route unbelievable, and so are thrown.
 *
 * `invalid-field-value` is not here — it is a bad value in a readable record —
 * and neither are the activity-only faults (`duplicate-file-id`,
 * `compressed-timestamp-without-reference`), which say nothing about where the
 * line goes.
 */
const REFUSED: ReadonlySet<FitFaultCode> = new Set<FitFaultCode>([
  'truncated-file',
  'truncated-record',
  'missing-file-crc',
  'undefined-local-message-type',
]);

function field(message: FitMessage, number: number): FitFieldValue | undefined {
  return message.fields.find((candidate) => candidate.number === number);
}

function text(message: FitMessage, number: number): string | undefined {
  const decoded = field(message, number)?.text?.trim();
  return decoded === '' ? undefined : decoded;
}

/** A position from a message's two semicircle fields, or `undefined` with a fault. */
function positionOf(
  message: FitMessage,
  latitudeField: number,
  longitudeField: number,
  what: string,
  faults: FaultList<FitDecodeError>,
): GeographicPosition | undefined {
  const latitude = field(message, latitudeField)?.numeric;
  const longitude = field(message, longitudeField)?.numeric;
  if (latitude === undefined && longitude === undefined) return undefined;
  if (latitude === undefined || longitude === undefined) {
    if (!faults.takes('invalid-field-value')) return undefined;
    faults.push(
      new FitDecodeError(
        'invalid-field-value',
        message.byteOffset,
        `a ${what} carries one half of a position: a latitude with no longitude beside it, or the ` +
          'reverse. A position needs both, so it is dropped',
      ),
    );
    return undefined;
  }
  if (!SEMICIRCLES.admits(latitude, longitude) && !faults.takes('invalid-field-value')) {
    return undefined;
  }
  try {
    return SEMICIRCLES.make(latitude, longitude);
  } catch (cause) {
    if (!(cause instanceof UnitError)) throw cause;
    faults.push(
      new FitDecodeError(
        'invalid-field-value',
        message.byteOffset,
        `a ${what} position is outside the range a latitude and longitude pair can take; it is ` +
          'dropped',
      ),
    );
    return undefined;
  }
}

function elevationOf(
  message: FitMessage,
  faults: FaultList<FitDecodeError>,
): RoutePoint['elevation'] {
  const found = field(message, FIELD.record.altitude);
  if (found?.numeric === undefined) return undefined;
  const { altitude } = FIT_MEASURE;
  if (!altitude.admits(found.numeric) && !faults.takes('invalid-field-value')) return undefined;
  try {
    const elevation = altitude.make(found.numeric);
    if (isPlausibleRouteElevation(elevation)) return elevation;
    if (!faults.takes('invalid-field-value')) return undefined;
    // The field reaches about 12 600 m. A height no road is at is dropped like
    // one the domain rejects (#4284); the message names the range, never the
    // height.
    faults.push(
      new FitDecodeError(
        'invalid-field-value',
        found.byteOffset,
        `a record altitude is outside ${ROUTE_ELEVATION_RANGE}, the range a road can be at; ` +
          'the height is dropped',
      ),
    );
    return undefined;
  } catch (cause) {
    if (!(cause instanceof UnitError)) throw cause;
    faults.push(
      new FitDecodeError(
        'invalid-field-value',
        found.byteOffset,
        'a record altitude holds a value @onyourleft/domain rejects; the height is dropped',
      ),
    );
    return undefined;
  }
}

/**
 * Read a FIT course (or a recorded ride's FIT file) as a route and build its
 * profile.
 *
 * @throws {FitDecodeError} for bytes that are not a whole, readable FIT file:
 * too short, a bad header size or signature, a bad checksum, truncated, a
 * record running off the end, a record no definition describes, or more points
 * than `MAXIMUM_POINTS`.
 * @throws {RouteError} for a readable file that does not describe a route: no
 * records, none with a position, or no plausible elevation anywhere.
 */
export function decodeFitRoute(bytes: Uint8Array, options?: RouteProfileOptions): DecodedRoute {
  const faults = faultList<FitDecodeError>();
  const points: RoutePoint[] = [];
  const coursePoints: RouteCoursePoint[] = [];
  /** Refuse a place, of the line or a course point, past the most that are held. */
  const hold = (message: FitMessage): void => {
    if (points.length + coursePoints.length < MAXIMUM_POINTS) return;
    throw new FitDecodeError(
      'too-many-points',
      message.byteOffset,
      `the file holds more than ${String(MAXIMUM_POINTS)} points, the most a route is read with`,
    );
  };
  let records = 0;
  let name: string | undefined;

  const summary = streamFitContainer(bytes, (message) => {
    switch (message.globalMessageNumber) {
      case GLOBAL_MESSAGE.record: {
        records += 1;
        const position = positionOf(
          message,
          FIELD.record.positionLatitude,
          FIELD.record.positionLongitude,
          'record',
          faults,
        );
        if (position === undefined) return;
        hold(message);
        points.push({ position, elevation: elevationOf(message, faults) });
        return;
      }
      case GLOBAL_MESSAGE.course:
        name ??= text(message, FIELD.course.name);
        return;
      case GLOBAL_MESSAGE.coursePoint: {
        const position = positionOf(
          message,
          FIELD.coursePoint.positionLatitude,
          FIELD.coursePoint.positionLongitude,
          'course point',
          faults,
        );
        if (position === undefined) return;
        hold(message);
        coursePoints.push({
          name: text(message, FIELD.coursePoint.name),
          kind: coursePointKindOfFitType(field(message, FIELD.coursePoint.type)?.numeric),
          position,
        });
        return;
      }
      default:
        return;
    }
  });

  const refused = summary.faults.find((fault) => REFUSED.has(fault.code));
  if (refused !== undefined) throw refused;

  if (points.length === 0) {
    throw new RouteError(
      'too-few-points',
      records === 0
        ? 'this FIT file contains no route points: it has no record messages'
        : `this FIT file has ${String(records)} route points and none of them carries a ` +
            'latitude and longitude pair, so there is no line to follow',
    );
  }

  return {
    name,
    profile: routeProfile(points, options),
    coursePoints,
    faults: [...summary.faults, ...faults],
  };
}
