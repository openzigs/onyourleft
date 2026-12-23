// SPDX-License-Identifier: Apache-2.0

/**
 * Import a route from a GPX file — #89.
 *
 * The whole of it is: decode the document with the codec that already exists,
 * hand the points to `@onyourleft/domain`'s {@link routeProfile}, and turn the
 * two ways that can fail into one thing a rider can act on. #89 is explicit
 * that there is to be no second parser here — *"blocked by #32 (GPX parsing —
 * reuse it, do not write a second parser)"* — and the reason is more than
 * duplication: `src/xml/parse.ts` is where this program refuses a `<!DOCTYPE`,
 * and a route importer with its own reader would be a second front door with no
 * lock on it.
 *
 * ## Why it is in `packages/fit` and not in `packages/domain`
 *
 * `packages/domain` cannot depend on the codec — the codec depends on it — and
 * a profile is arithmetic that must not know what a file is. This module is the
 * one place the two meet, and it holds no logic of its own beyond the mapping
 * and the refusals below.
 */

import type {
  GeographicPosition,
  RouteProfile,
  RouteProfileOptions,
  RoutePoint,
} from '@onyourleft/domain';
import {
  degreesLatitude,
  degreesLongitude,
  distanceBetween,
  geographicPosition,
  MINIMUM_ROUTE_METRES,
  RouteError,
  routeProfile,
} from '@onyourleft/domain';

import type { FitDecodeError } from '../decode/errors';
import { ActivityXmlError } from '../xml/errors';
import { decodeGpx } from '../xml/gpx';
import { parseXml } from '../xml/parse';
import { pointCount, trackPointsOf } from '../xml/track';
import type { RouteCoursePoint } from './course-point';
import { isPlausibleRouteElevation } from './plausible-elevation';

/**
 * A route as a GPX, TCX or FIT document carried it, and the profile built from
 * it. One shape for all three formats (#2740), so a caller never asks which
 * file a route came from.
 */
export interface DecodedRoute {
  /**
   * The `<name>` of the `<rte>` or `<trk>` the points came from.
   *
   * Absent rather than substituted: a planner that wrote no name has not named
   * the route, and inventing "Imported route" here would put a made-up string
   * where the rider's own naming belongs.
   */
  readonly name: string | undefined;
  readonly profile: RouteProfile;
  /**
   * The named places the file marked along the line, in file order — TCX's
   * `<CoursePoint>` and FIT's `course_point` (#2740). Always empty for GPX,
   * whose `<wpt>` this importer does not read.
   */
  readonly coursePoints: readonly RouteCoursePoint[];
  /**
   * Recoverable faults from the document — an unreadable coordinate, an
   * elevation that is not a number.
   *
   * Carried through rather than swallowed, for `TrackDecodeResult`'s reason: a
   * caller that ignores this gets the route, and a caller that reads it can tell
   * a rider which points did not survive. A route built from a document with
   * faults is still a route.
   */
  readonly faults: readonly (ActivityXmlError | FitDecodeError)[];
}

/**
 * Read a GPX route and build its profile.
 *
 * @throws {ActivityXmlError} for a document that is not well-formed, that
 * carries a DOCTYPE, that ends mid-element, whose root is not `<gpx>`, or that
 * holds more points than `MAXIMUM_POINTS`.
 * @throws {RouteError} for a well-formed document that does not describe a
 * route — see {@link RouteErrorCode}. #89's fourth criterion is that this is
 * *"an actionable message naming the problem, not a crash and not a silently
 * empty route"*, so every message below names what was looked for and where.
 */
export function decodeGpxRoute(text: string, options?: RouteProfileOptions): DecodedRoute {
  const { activity, faults } = decodeGpx(text);
  const decoded = trackPointsOf(activity);

  // A point with no coordinates is not a place, so it cannot be part of a line.
  // Dropped rather than refused: a single unreadable point in a thousand should
  // not cost the rider the route, and `faults` already carries the reason when
  // the document gave one.
  //
  // A height no road is at is dropped too, for the same reason, and its point
  // kept (#4284): the profile fills the gap from the heights either side. No fault
  // is added for it, because `decodeGpx` hands back points without the
  // character offset a fault must name; `tcx-route.ts` and `fit-route.ts`,
  // which read their own points, record one.
  const points: RoutePoint[] = [];
  for (const point of decoded) {
    if (point.position === undefined) continue;
    const elevation =
      point.altitude !== undefined && isPlausibleRouteElevation(point.altitude)
        ? point.altitude
        : undefined;
    points.push({ position: point.position, elevation });
  }

  if (points.length === 0) {
    throw new RouteError(
      'too-few-points',
      decoded.length === 0
        ? 'this GPX contains no route points: nothing was found inside a <rte> or a <trk>'
        : `this GPX has ${String(decoded.length)} route points and none of them carries a lat ` +
            'and lon pair, so there is no line to follow',
    );
  }

  return {
    name: activity.name,
    profile: routeProfile(points, options),
    coursePoints: [],
    faults,
  };
}

/** A `lat` or `lon` attribute as a number in its range, or `undefined`. */
function coordinateOf(text: string | undefined, most: number): number | undefined {
  if (text === undefined) return undefined;
  const trimmed = text.trim();
  if (trimmed === '') return undefined;
  const value = Number(trimmed);
  return value >= -most && value <= most ? value : undefined;
}

/** One line of the document, the tracks' or the routes', up to its last whole segment. */
interface Line {
  last: GeographicPosition | undefined;
  metres: number;
  /** Whether any of its places carries a height a road can be at. */
  elevated: boolean;
}

function emptyLine(): Line {
  return { last: undefined, metres: 0, elevated: false };
}

/**
 * The segment being read: what each line's sum would be were it to end here,
 * from the segment's first place on; `last` is `undefined` before it.
 *
 * It carries the line's own sum on rather than starting one of its own,
 * because a sum of sums rounds differently from the one `routeProfile` keeps,
 * and at `MINIMUM_ROUTE_METRES` that is one of them taking a route the other
 * refuses. Both lines' sums, because it is the tag that closes a segment that
 * says which it joins. A sum is handed to its line only then, so a segment that
 * is never closed adds nothing, as `decodeGpx` has it.
 */
interface Segment {
  last: GeographicPosition | undefined;
  trackMetres: number;
  routeMetres: number;
  elevated: boolean;
}

function metresTo(line: Line, position: GeographicPosition): number {
  return line.last === undefined ? line.metres : line.metres + distanceBetween(line.last, position);
}

/** A height {@link decodeGpxRoute} would build a profile from, read from an `<ele>`. */
function isRouteElevation(text: string): boolean {
  const trimmed = text.trim();
  return trimmed !== '' && isPlausibleRouteElevation(Number(trimmed));
}

/** What {@link gpxRouteOutline} reads of a route. */
export interface GpxRouteOutline {
  /** The length of the line, in metres; `0` for fewer than two places. */
  readonly lengthMetres: number;
  /**
   * Whether the line is one a profile can be built from: two places or more,
   * `MINIMUM_ROUTE_METRES` of line through them at least, and a height a road
   * can be at on one at least.
   *
   * `false` is a document {@link decodeGpxRoute} refuses with `too-few-points`,
   * `no-distance` or `no-elevation`, whatever its options.
   */
  readonly rideable: boolean;
}

/**
 * The length of the line a GPX route draws, and whether a profile can be built
 * from it, with no profile built.
 *
 * The points {@link decodeGpxRoute} would build its profile from — every one
 * that is a place, in order, a `<trk>` before any `<rte>` — and the sum its
 * profile would measure, added up in the same order, so a caller that only has
 * to decide whether a route is one it will take does not pay for the profile.
 *
 * It reads the document with the same reader and for these answers only: a
 * point's place is read from its `lat` and `lon`, its height from its `<ele>`,
 * and no other value of the document is. Nothing is kept but the running sum
 * and whether a height was met, and a value that cannot be read is passed over where `decodeGpx`
 * would record a fault.
 * `gpx-route.test.ts` holds the two to the same line.
 *
 * @throws {ActivityXmlError} exactly as {@link decodeGpxRoute} does.
 */
export function gpxRouteOutline(text: string): GpxRouteOutline {
  const track = emptyLine();
  const route = emptyLine();
  const held = pointCount();
  let trackSegments = 0;
  // The same three pieces of state `decodeGpx` walks with: the segment being
  // filled, the point being read, and whether the root has been checked.
  let segment: Segment | undefined;
  let point: { position: GeographicPosition | undefined; elevated: boolean } | undefined;
  let characters = '';
  let rootChecked = false;

  parseXml(text, {
    startElement(element) {
      if (!rootChecked) {
        rootChecked = true;
        if (element.local !== 'gpx') {
          throw new ActivityXmlError(
            'wrong-root-element',
            element.characterOffset,
            'the document’s root element is not <gpx>, so it is not a GPX file',
          );
        }
      }
      characters = '';
      if (element.local === 'trkseg' || element.local === 'rte') {
        segment = { last: undefined, trackMetres: 0, routeMetres: 0, elevated: false };
      }
      if (element.local === 'trkpt' || element.local === 'rtept') {
        if (segment !== undefined) held.add(element.characterOffset);
        let latitude: string | undefined;
        let longitude: string | undefined;
        for (const attribute of element.attributes) {
          if (attribute.local === 'lat') latitude ??= attribute.value;
          else if (attribute.local === 'lon') longitude ??= attribute.value;
        }
        const north = coordinateOf(latitude, 90);
        const east = coordinateOf(longitude, 180);
        point = {
          position:
            north === undefined || east === undefined
              ? undefined
              : geographicPosition(degreesLatitude(north), degreesLongitude(east)),
          elevated: false,
        };
      }
    },

    text(value) {
      if (point !== undefined) characters += value;
    },

    endElement(element) {
      const local = element.local;
      const value = characters;
      characters = '';
      if (point !== undefined) {
        // The last <ele> of a point is its height, as `decodeGpx` has it.
        if (local === 'ele') point.elevated = isRouteElevation(value);
        if (local === 'trkpt' || local === 'rtept') {
          if (segment !== undefined && point.position !== undefined) {
            if (segment.last === undefined) {
              // Segments follow one another on one line, as laps' points do.
              segment.trackMetres = metresTo(track, point.position);
              segment.routeMetres = metresTo(route, point.position);
            } else {
              const step = distanceBetween(segment.last, point.position);
              segment.trackMetres += step;
              segment.routeMetres += step;
            }
            segment.last = point.position;
            segment.elevated ||= point.elevated;
          }
          point = undefined;
        }
        return;
      }
      if (segment !== undefined && (local === 'trkseg' || local === 'rte')) {
        const whole = local === 'rte' ? route : track;
        if (segment.last !== undefined) {
          whole.metres = local === 'rte' ? segment.routeMetres : segment.trackMetres;
          whole.last = segment.last;
          whole.elevated ||= segment.elevated;
        }
      }
      if (local === 'trkseg' || local === 'rte') {
        if (local === 'trkseg') trackSegments += 1;
        segment = undefined;
      }
    },
  });

  const line = trackSegments > 0 ? track : route;
  return {
    lengthMetres: line.metres,
    // A line this long has two places on it.
    rideable: line.metres >= MINIMUM_ROUTE_METRES && line.elevated,
  };
}
