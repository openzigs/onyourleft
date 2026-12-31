// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **The course of a planned group ride** — #5128, ADR 0128 D-1.2 and D-1.3.
 *
 * An event on an instance rides a course the app ships. The instance holds
 * that course's figures and never its line: its id, its length, its climb,
 * its grade steps and a digest. They come from a file this project makes at
 * each release ({@link eventCourseFigures}, written by
 * `tools/event-courses/event-courses.ts`), which the operator's command
 * `event-add` reads.
 *
 * ## The app checks, and never takes the instance's word
 *
 * {@link eventCourseRoad} works the same figures out again from the course
 * THIS device's bundle holds, and answers a road only if the digest, the
 * length and every grade step are equal. The road it answers is the bundle's
 * own. So a wrong or hostile instance can stop a ride and cannot change its
 * road: no figure from the instance is on the path to a trainer.
 *
 * The climb is not compared. It is a sum of the grade steps, which are, and
 * nothing is ridden by it.
 *
 * ## To the millimetre, and why
 *
 * A length is a sum of distances over the earth, so it goes through the
 * engine's own `sin` and `cos`, and two engines may differ in the last digit
 * of a double. Measured on 2026-12-31 over all 17 shipped courses: V8 (Android
 * and the file's maker) and JavaScriptCore (iPhone and iPad) agree on every
 * digest and every percent, and differ on the length of one course by
 * 4e-12 m, and so on where its steps begin. Compared as raw doubles, that
 * course could never be ridden on an iPad. Every length here is therefore
 * whole millimetres, on both sides, and the comparison is then exact.
 */

import type { RouteProfile } from '@onyourleft/domain';

import { loadBuiltInCourse } from './built-in-course';
import { builtInRoomRoute, type RoomCourse } from './share';

/** The course's arithmetic with every length in whole millimetres, still said in metres. */
function toTheMillimetre(course: RoomCourse): RoomCourse {
  const rounded = (metres: number): number => Math.round(metres * 1000) / 1000;
  return {
    lengthMetres: rounded(course.lengthMetres),
    grades: course.grades.map(([from, percent]) => [rounded(from), percent] as const),
  };
}

/** What is told of a course for an event. No coordinate, no height and no name. */
export interface EventCourseFigures {
  /** The course's stable id: `circuit:<id>`, `preset:<id>` or `preset:<id>/<segment>`. */
  readonly course: string;
  /** The SHA-256 of the GPX this version of the app writes for the course (ADR 0115 D-4.2). */
  readonly routeSha256: string;
  readonly loop: boolean;
  readonly lengthMetres: number;
  /** Whole metres climbed over the course once, from its grade steps. */
  readonly climbMetres: number;
  /** `[fromMetres, percent]` steps, the first from 0, ascending. */
  readonly grades: readonly (readonly [number, number])[];
}

/** The words for a course that is not equal to this app's own — ADR 0128 D-13. */
export const EVENT_COURSE_DIFFERS_TEXT =
  'This course is not the same in this version of the app. Update the app to ride it.';

/**
 * Metres climbed over a course once: each rising step's grade over its length.
 * The sum an instance makes for a public room's climb (`apps/instance`
 * §`climbOf`). ⚠️ A second copy of it, because neither app may import the
 * other: `event-add` refuses a course whose climb the two make differently, and
 * the instance's `events/plan.test.ts` holds the two together over the
 * committed file.
 */
function climbMetres(course: RoomCourse): number {
  let climb = 0;
  course.grades.forEach(([from, percent], index) => {
    const to = Math.min(course.grades[index + 1]?.[0] ?? course.lengthMetres, course.lengthMetres);
    if (percent > 0 && to > from) climb += ((to - from) * percent) / 100;
  });
  return Math.round(climb);
}

/** The figures of a built-in course, from its road — or `undefined` for one that cannot be written. */
export async function eventCourseFigures(
  course: string,
  bundled: RouteProfile,
): Promise<EventCourseFigures | undefined> {
  const built = await builtInRoomRoute(bundled);
  if (built === undefined) return undefined;
  const told = toTheMillimetre(built.course);
  return {
    course,
    routeSha256: built.routeSha256,
    loop: built.loop,
    lengthMetres: told.lengthMetres,
    climbMetres: climbMetres(told),
    grades: told.grades,
  };
}

/**
 * The figures an event carries. An instance may answer anything at all in
 * their place, so {@link eventCourseRoad} takes `unknown`: checked there, and
 * believed nowhere.
 */
export type AnsweredEventCourse = Omit<EventCourseFigures, 'climbMetres'>;

/** The same steps, in the same order, each number equal. */
function sameGrades(answered: unknown, own: EventCourseFigures['grades']): boolean {
  return (
    Array.isArray(answered) &&
    answered.length === own.length &&
    own.every(([from, percent], index) => {
      const step: unknown = answered[index];
      return Array.isArray(step) && step.length === 2 && step[0] === from && step[1] === percent;
    })
  );
}

/**
 * The road of an event's course, from this device's own bundle — or
 * `undefined`, said as {@link EVENT_COURSE_DIFFERS_TEXT}, when this app holds
 * no such course or holds one whose digest, loop, length or any grade step is
 * not the event's. An answer that is no such thing at all is refused the same
 * way, and never thrown over.
 */
export async function eventCourseRoad(
  answered: unknown,
  builtInCourse: (id: string) => Promise<RouteProfile | undefined> = loadBuiltInCourse,
): Promise<RouteProfile | undefined> {
  if (typeof answered !== 'object' || answered === null) return undefined;
  const told = answered as Partial<Record<keyof AnsweredEventCourse, unknown>>;
  if (typeof told.course !== 'string') return undefined;
  const bundled = await builtInCourse(told.course);
  const own = bundled === undefined ? undefined : await builtInRoomRoute(bundled);
  if (own === undefined) return undefined;
  const course = toTheMillimetre(own.course);
  return own.routeSha256 === told.routeSha256 &&
    own.loop === told.loop &&
    course.lengthMetres === told.lengthMetres &&
    sameGrades(told.grades, course.grades)
    ? own.profile
    : undefined;
}
