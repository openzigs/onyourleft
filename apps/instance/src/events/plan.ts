// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What an event may be (#5129, ADR 0128 D-1), as an operator's command reads
 * it: its course from the project's own file of figures, its name, its start
 * and its length, each refused with a sentence that says what is wrong.
 *
 * **No rider supplies any of it** (D-1.3). The figures come from
 * `apps/web/event-courses.json` of a release, which #5128's script writes
 * beside the courses, and each app rides the event only when its own copy
 * gives the same ones. They are checked here as a room's grades are, because
 * a file on a host can be cut short or edited.
 */

import { checkDisplayName } from '@onyourleft/domain';
import { isBuiltInCourseId } from '@onyourleft/protocol';

import { checkedGrades, climbOf, MAXIMUM_COURSE_METRES } from '../rooms/rooms.ts';

/** The first line of the file of figures: `apps/web/tools/event-courses/event-courses.ts` writes it. */
export const EVENT_COURSES_FORMAT = 'onyourleft-event-courses-1';

/** The largest file of figures read, in bytes: ten times today's 620 KB. *The author's choice.* */
export const MAXIMUM_COURSES_FILE_BYTES = 8 * 1024 * 1024;

/** How far ahead an event may be planned (D-1.6): 8 weeks, in seconds. */
export const MAXIMUM_AHEAD_SECONDS = 8 * 7 * 86_400;

/** An operator's event's seats (D-1.8). */
export const EVENT_SEATS = { minimum: 20, maximum: 50 } as const;

/** The shortest and longest an event in minutes may be. *The author's choice.* */
export const EVENT_MINUTES = { minimum: 10, maximum: 12 * 60 } as const;

/** The most laps an event may be: a room's own bound. */
export const MAXIMUM_EVENT_LAPS = 100;

/** D-5.3's longest time: the whole distance at 10 km/h, and never less than an hour. */
const SLOWEST_METRES_PER_SECOND = 10_000 / 3_600;
const SHORTEST_LONGEST_SECONDS = 3_600;

/** One course's figures, as the file and the row carry them. */
export interface EventCourse {
  readonly course: string;
  readonly routeSha256: string;
  readonly loop: boolean;
  readonly lengthMetres: number;
  readonly climbMetres: number;
  readonly grades: readonly (readonly [number, number])[];
}

/** How long an event is: laps of its course, or minutes. */
export type EventLength =
  | { readonly laps: number; readonly minutes: null }
  | { readonly laps: null; readonly minutes: number };

/** A value, or the sentence that says why not. */
export type Checked<T> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly problem: string };

const no = (problem: string): Checked<never> => ({ ok: false, problem });
const yes = <T>(value: T): Checked<T> => ({ ok: true, value });

/** One course of the file of figures, checked whole. The id is never echoed when it is no id. */
export function courseFrom(text: string, id: string): Checked<EventCourse> {
  if (!isBuiltInCourseId(id)) return no('--course is not the id of a built-in course.');
  let file: unknown;
  try {
    file = JSON.parse(text);
  } catch {
    return no('The file of courses is not JSON.');
  }
  const { format, courses } = (file ?? {}) as { format?: unknown; courses?: unknown };
  if (format !== EVENT_COURSES_FORMAT || !Array.isArray(courses)) {
    return no(
      'The file of courses is not one this instance reads: use event-courses.json from the release it runs.',
    );
  }
  const found = (courses as unknown[]).filter(
    (each) => (each as { course?: unknown } | null)?.course === id,
  );
  if (found.length !== 1) return no(`The file of courses does not have ${id} once.`);
  const { routeSha256, loop, lengthMetres, climbMetres, grades } = found[0] as Record<
    string,
    unknown
  >;
  if (typeof routeSha256 !== 'string' || !/^[0-9a-f]{64}$/.test(routeSha256)) {
    return no('The course’s digest is not a lower-case SHA-256.');
  }
  if (typeof loop !== 'boolean') return no('The course does not say whether it is a loop.');
  if (
    typeof lengthMetres !== 'number' ||
    !(lengthMetres > 0) ||
    lengthMetres > MAXIMUM_COURSE_METRES
  ) {
    return no('The course’s length is not above 0 and at most 1 000 km.');
  }
  const steps = checkedGrades(grades);
  if (typeof steps === 'string') return no(`The course’s grade steps are wrong: ${steps}.`);
  // Most courses' last step starts exactly at their end, so only past it is wrong.
  if ((steps.at(-1)?.[0] ?? 0) > lengthMetres) {
    return no('The course’s last grade step starts past its end.');
  }
  if (climbMetres !== climbOf(lengthMetres, steps)) {
    return no('The course’s climb is not what its grade steps add up to.');
  }
  return yes({ course: id, routeSha256, loop, lengthMetres, climbMetres, grades: steps });
}

/** An event's name: bounded and cleaned as a rider's display name is (D-10). */
export function eventName(name: string): Checked<string> {
  const checked = checkDisplayName(name);
  return checked.ok
    ? yes(checked.name)
    : no('--name is 1 to 32 characters, with no control, bidirectional or invisible character.');
}

/**
 * The start, from an ISO 8601 instant that says its offset: a time of day
 * with no offset would be read in the zone of whatever machine runs the
 * command. In Unix seconds, ahead of `now` and at most 8 weeks ahead (D-1.6).
 */
export function eventStart(text: string, now: number): Checked<number> {
  const at = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?(?:Z|[+-]\d{2}:\d{2})$/.test(text)
    ? Date.parse(text)
    : Number.NaN;
  if (Number.isNaN(at)) {
    return no(
      '--start is a date and time with its offset, such as 2027-01-12T19:00:00+00:00 or 2027-01-12T19:00Z.',
    );
  }
  // A day a month does not have is moved by `Date.parse` into the next month
  // rather than refused, so what it read is compared with what was written.
  const offset = /([+-])(\d{2}):(\d{2})$/.exec(text);
  const shift =
    offset === null
      ? 0
      : (offset[1] === '-' ? -1 : 1) * (Number(offset[2]) * 60 + Number(offset[3])) * 60_000;
  if (new Date(at + shift).toISOString().slice(0, 16) !== text.slice(0, 16)) {
    return no('--start is not a date and time that exists.');
  }
  const seconds = Math.floor(at / 1000);
  if (seconds <= now) return no('--start has passed.');
  if (seconds > now + MAXIMUM_AHEAD_SECONDS) return no('--start is more than 8 weeks ahead.');
  return yes(seconds);
}

/** The length: laps or minutes, exactly one, and more than one lap only of a loop. */
export function eventLength(
  given: { readonly laps?: number; readonly minutes?: number },
  course: EventCourse,
): Checked<EventLength> {
  const { laps, minutes } = given;
  if ((laps === undefined) === (minutes === undefined)) {
    return no('Give --laps or --minutes, and not both.');
  }
  if (minutes !== undefined) {
    return Number.isInteger(minutes) &&
      minutes >= EVENT_MINUTES.minimum &&
      minutes <= EVENT_MINUTES.maximum
      ? yes({ laps: null, minutes })
      : no('--minutes is a whole number from 10 to 720.');
  }
  const count = laps as number;
  if (!Number.isInteger(count) || count < 1 || count > MAXIMUM_EVENT_LAPS) {
    return no('--laps is a whole number from 1 to 100.');
  }
  if (count > 1 && !course.loop) return no('That course is not a loop, so --laps is 1.');
  if (count * course.lengthMetres > MAXIMUM_COURSE_METRES) {
    return no('--laps times the course is at most 1 000 km.');
  }
  return yes({ laps: count, minutes: null });
}

/**
 * When an event's planned length has passed, in Unix seconds. For one in
 * laps it is D-5.3's longest time, the whole distance at 10 km/h and never
 * under an hour, because laps have no length in time of their own.
 */
export function plannedEnd(startsAt: number, length: EventLength, lengthMetres: number): number {
  if (length.minutes !== null) return startsAt + length.minutes * 60;
  const longest = Math.ceil((length.laps * lengthMetres) / SLOWEST_METRES_PER_SECOND);
  return startsAt + Math.max(SHORTEST_LONGEST_SECONDS, longest);
}
