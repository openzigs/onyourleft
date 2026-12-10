// SPDX-License-Identifier: Apache-2.0

/**
 * A course point: a named place along a route that a head unit announces —
 * #2740.
 *
 * Both course formats this package reads carry them. TCX has `<CoursePoint>`
 * beside the `<Track>` of a `<Course>`, and a FIT course file has
 * `course_point` messages beside its `record`s. This is the one shape both
 * decode into, so a route imported from either reads the same.
 *
 * ## The vocabulary is the sixteen values the two formats share
 *
 * TCX v2's `CoursePointType_t` admits sixteen values, from `Generic` to
 * `Sprint`, and FIT's `course_point.type` enumerates the same sixteen as 0 to
 * 15, in the same order (`packages/fit/README.md` §3 records both sources).
 * FIT goes on past 15 with turn shapes TCX has no word for (forks, slight and
 * sharp turns, a U-turn, segment ends). **Those are read as `generic`**, with
 * their name and position kept: inventing a kind TCX cannot write would make a
 * route that cannot leave this program in the format it arrived in, and
 * dropping the point would lose the place a rider was told about.
 *
 * ⚠️ **No coordinate is ever put into a message here or by either decoder**
 * (ADR 0004 decision D). A course point is a position, so a fault about one
 * names the element and the rule it broke.
 */

import type { GeographicPosition } from '@onyourleft/domain';

/** What a course point marks, in the order both formats enumerate them. */
export const COURSE_POINT_KINDS = [
  'generic',
  'summit',
  'valley',
  'water',
  'food',
  'danger',
  'left',
  'right',
  'straight',
  'first-aid',
  'category-4',
  'category-3',
  'category-2',
  'category-1',
  'hors-category',
  'sprint',
] as const;

export type CoursePointKind = (typeof COURSE_POINT_KINDS)[number];

/**
 * TCX v2's `CoursePointType_t`, index for index with {@link COURSE_POINT_KINDS}.
 *
 * Read from the published schema,
 * `www8.garmin.com/xmlschemas/TrainingCenterDatabasev2.xsd`, 2026-12-09.
 */
export const TCX_COURSE_POINT_TYPES = [
  'Generic',
  'Summit',
  'Valley',
  'Water',
  'Food',
  'Danger',
  'Left',
  'Right',
  'Straight',
  'First Aid',
  '4th Category',
  '3rd Category',
  '2nd Category',
  '1st Category',
  'Hors Category',
  'Sprint',
] as const;

/** One course point, as a route carries it. */
export interface RouteCoursePoint {
  /** Absent rather than invented, for `DecodedRoute.name`'s reason. */
  readonly name: string | undefined;
  readonly kind: CoursePointKind;
  readonly position: GeographicPosition;
}

/** The kind a FIT `course_point.type` value names; anything past the shared sixteen is `generic`. */
export function coursePointKindOfFitType(type: number | undefined): CoursePointKind {
  if (type === undefined) return 'generic';
  return COURSE_POINT_KINDS[type] ?? 'generic';
}

/** The kind a TCX `<PointType>` names, or `undefined` when the schema does not admit it. */
export function coursePointKindOfTcxType(type: string): CoursePointKind | undefined {
  const index = TCX_COURSE_POINT_TYPES.findIndex((candidate) => candidate === type.trim());
  return index === -1 ? undefined : COURSE_POINT_KINDS[index];
}
