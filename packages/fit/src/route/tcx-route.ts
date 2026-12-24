// SPDX-License-Identifier: Apache-2.0

/**
 * Import a route from a TCX v2 file — #2740.
 *
 * ## Why this is not `decodeTcx`
 *
 * `decodeTcx` reads an **Activity**: `<Activities><Activity><Lap><Track>`, with
 * every point inside a lap. A **Course** is laid out differently —
 * `<Courses><Course>` holds a `<Lap>` with no points, then a `<Track>` beside
 * it, then its `<CoursePoint>`s — so `decodeTcx` hands back a course's laps
 * with no points in them. This reads the points from any `<Track>` of the
 * first `<Course>` or `<Activity>`, so a course file and a recorded ride's
 * TCX both import, and it reads the course points `decodeTcx` has no shape for.
 *
 * ## The XML is read by the one hardened reader
 *
 * `parseXml` (`src/xml/parse.ts`) refuses a `<!DOCTYPE` before reading what is
 * in it, and resolves no entity but the five XML predefines. That is the whole
 * XXE and billion-laughs defence, and this file adds none of its own: a second
 * reader would be a second front door, which is `gpx-route.ts`'s reason for
 * reusing `decodeGpx`.
 *
 * ## Only the first Course
 *
 * A `<Courses>` may hold several. Concatenating them would join two routes with
 * a straight line between them, which is a road nobody drew; this takes the
 * first, as a head unit's file browser shows a multi-course file's first
 * course.
 */

import type { GeographicPosition, RouteProfileOptions, RoutePoint } from '@onyourleft/domain';
import { RouteError, routeProfile, UnitError } from '@onyourleft/domain';

import type { FaultList } from '../fault-list';
import { faultList } from '../fault-list';
import { DEGREES, MEASURE } from '../measures';
import { ActivityXmlError } from '../xml/errors';
import { parseXml } from '../xml/parse';
import { pointCount } from '../xml/track';
import { finiteNumber, quantity } from '../xml/values';
import type { CoursePointKind, RouteCoursePoint } from './course-point';
import { coursePointKindOfTcxType } from './course-point';
import type { DecodedRoute } from './gpx-route';
import { isPlausibleRouteElevation, ROUTE_ELEVATION_RANGE } from './plausible-elevation';

interface PartialPlace {
  latitude: number | undefined;
  longitude: number | undefined;
  readonly characterOffset: number;
}

interface PartialPoint extends PartialPlace {
  elevation: RoutePoint['elevation'];
}

interface PartialCoursePoint extends PartialPlace {
  name: string | undefined;
  kind: CoursePointKind;
}

/**
 * A place from its two halves, or `undefined` with a fault.
 *
 * The messages name the element and the rule, never the numbers: ADR 0004
 * decision D, and the reason `positionOf` in `src/xml/tcx.ts` reads the same.
 */
function placeOf(
  place: PartialPlace,
  element: string,
  faults: FaultList<ActivityXmlError>,
): GeographicPosition | undefined {
  if (place.latitude === undefined && place.longitude === undefined) return undefined;
  if (place.latitude === undefined || place.longitude === undefined) {
    if (!faults.takes('invalid-value')) return undefined;
    faults.push(
      new ActivityXmlError(
        'invalid-value',
        place.characterOffset,
        `a ${element} carries one half of a Position: a LatitudeDegrees with no ` +
          'LongitudeDegrees beside it, or the reverse. A position needs both, so it is dropped',
      ),
    );
    return undefined;
  }
  if (!DEGREES.admits(place.latitude, place.longitude) && !faults.takes('invalid-value')) {
    return undefined;
  }
  try {
    return DEGREES.make(place.latitude, place.longitude);
  } catch (cause) {
    if (!(cause instanceof UnitError)) throw cause;
    faults.push(
      new ActivityXmlError(
        'invalid-value',
        place.characterOffset,
        `a ${element} position is outside the range a latitude and longitude pair can take; ` +
          'it is dropped',
      ),
    );
    return undefined;
  }
}

/** Whether a latitude or longitude element belongs to the place being read. */
function readCoordinate(
  place: PartialPlace,
  local: string,
  value: string,
  parent: string | undefined,
  owner: string,
  faults: FaultList<ActivityXmlError>,
): boolean {
  if (parent !== 'Position') return false;
  if (local === 'LatitudeDegrees') {
    place.latitude = finiteNumber(
      value,
      `${owner}/Position/LatitudeDegrees`,
      place.characterOffset,
      faults,
    );
    return true;
  }
  if (local === 'LongitudeDegrees') {
    place.longitude = finiteNumber(
      value,
      `${owner}/Position/LongitudeDegrees`,
      place.characterOffset,
      faults,
    );
    return true;
  }
  return false;
}

/**
 * Read a TCX course (or a recorded ride's TCX) as a route and build its profile.
 *
 * @throws {ActivityXmlError} for a document that is not well-formed, that
 * carries a DOCTYPE, that ends mid-element, whose root is not
 * `<TrainingCenterDatabase>`, or that holds more points than `MAXIMUM_POINTS`.
 * @throws {RouteError} for a well-formed document that does not describe a
 * route: no track points, none with a position, or no plausible elevation
 * anywhere.
 */
export function decodeTcxRoute(text: string, options?: RouteProfileOptions): DecodedRoute {
  const faults = faultList<ActivityXmlError>();
  const points: RoutePoint[] = [];
  const coursePoints: RouteCoursePoint[] = [];
  /** The points and the course points together: both are held. */
  const held = pointCount();
  const path: string[] = [];
  let characters = '';
  let rootChecked = false;
  /** How many `<Course>` or `<Activity>` elements have opened; only the first is read. */
  let containers = 0;
  let trackPoints = 0;
  let name: string | undefined;
  let point: PartialPoint | undefined;
  let coursePoint: PartialCoursePoint | undefined;

  parseXml(text, {
    startElement(element) {
      if (!rootChecked) {
        rootChecked = true;
        if (element.local !== 'TrainingCenterDatabase') {
          throw new ActivityXmlError(
            'wrong-root-element',
            element.characterOffset,
            'the document’s root element is not <TrainingCenterDatabase>, so it is not a TCX file',
          );
        }
      }
      const parent = path[path.length - 1];
      path.push(element.local);
      characters = '';

      if (
        (element.local === 'Course' && parent === 'Courses') ||
        (element.local === 'Activity' && parent === 'Activities')
      ) {
        containers += 1;
      }
      if (containers !== 1) return;
      if (element.local === 'Trackpoint' && parent === 'Track') {
        held.add(element.characterOffset);
        trackPoints += 1;
        point = {
          latitude: undefined,
          longitude: undefined,
          elevation: undefined,
          characterOffset: element.characterOffset,
        };
      }
      if (element.local === 'CoursePoint' && parent === 'Course') {
        held.add(element.characterOffset);
        coursePoint = {
          latitude: undefined,
          longitude: undefined,
          name: undefined,
          kind: 'generic',
          characterOffset: element.characterOffset,
        };
      }
    },

    text(value) {
      characters += value;
    },

    endElement(element) {
      const local = element.local;
      const value = characters;
      characters = '';
      path.pop();
      const parent = path[path.length - 1];
      if (containers !== 1) return;

      if (point) {
        if (readCoordinate(point, local, value, parent, 'Trackpoint', faults)) return;
        if (local === 'AltitudeMeters' && parent === 'Trackpoint') {
          const elevation = quantity(
            value,
            MEASURE.altitude,
            'Trackpoint/AltitudeMeters',
            point.characterOffset,
            faults,
          );
          if (elevation !== undefined && !isPlausibleRouteElevation(elevation)) {
            // A height no road is at is dropped like one that is not a number
            // (#4284); the message names the range, never the height.
            point.elevation = undefined;
            if (!faults.takes('invalid-value')) return;
            faults.push(
              new ActivityXmlError(
                'invalid-value',
                point.characterOffset,
                `Trackpoint/AltitudeMeters is outside ${ROUTE_ELEVATION_RANGE}, the range a road ` +
                  'can be at; the height is dropped',
              ),
            );
            return;
          }
          point.elevation = elevation;
          return;
        }
        if (local === 'Trackpoint') {
          // A point with no position is not a place, so it cannot be part of a
          // line: dropped, for `decodeGpxRoute`'s reason.
          const position = placeOf(point, 'Trackpoint', faults);
          if (position !== undefined) points.push({ position, elevation: point.elevation });
          point = undefined;
        }
        return;
      }

      if (coursePoint) {
        if (readCoordinate(coursePoint, local, value, parent, 'CoursePoint', faults)) return;
        if (local === 'Name' && parent === 'CoursePoint') {
          const trimmed = value.trim();
          coursePoint.name = trimmed === '' ? undefined : trimmed;
          return;
        }
        if (local === 'PointType' && parent === 'CoursePoint') {
          const kind = coursePointKindOfTcxType(value);
          if (kind === undefined && faults.takes('invalid-value')) {
            faults.push(
              new ActivityXmlError(
                'invalid-value',
                coursePoint.characterOffset,
                'CoursePoint/PointType is not one of the values TCX v2 admits for it; the point ' +
                  'is kept as a generic one',
              ),
            );
          }
          coursePoint.kind = kind ?? 'generic';
          return;
        }
        if (local === 'CoursePoint') {
          // A course point with no position marks nowhere, so it is dropped —
          // with the fault `placeOf` records when it had half of one.
          const position = placeOf(coursePoint, 'CoursePoint', faults);
          if (position !== undefined) {
            coursePoints.push({ name: coursePoint.name, kind: coursePoint.kind, position });
          }
          coursePoint = undefined;
        }
        return;
      }

      if (local === 'Name' && parent === 'Course' && name === undefined) {
        const trimmed = value.trim();
        name = trimmed === '' ? undefined : trimmed;
      }
    },
  });

  if (points.length === 0) {
    throw new RouteError(
      'too-few-points',
      trackPoints === 0
        ? 'this TCX contains no route points: nothing was found inside the <Track> of a <Course> ' +
            'or an <Activity>'
        : `this TCX has ${String(trackPoints)} route points and none of them carries a ` +
            'LatitudeDegrees and LongitudeDegrees pair, so there is no line to follow',
    );
  }

  return { name, profile: routeProfile(points, options), coursePoints, faults: [...faults] };
}
