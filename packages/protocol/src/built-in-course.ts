// SPDX-License-Identifier: Apache-2.0

/**
 * **The id a room names a built-in course by** — #4590, ADR 0115.
 *
 * A room on a course the app ships (a built-in lap circuit, a preset route or
 * one of its trainer segments, a Delivery level's road) is made with the
 * course's **stable id** and never its geometry: every client holds the
 * course in its own bundle, so the instance stores and relays an id and
 * serves no course content (ADR 0028 D-7.1, ADR 0115 D-3).
 *
 * The id is the route id the client's store reserves for a built-in course
 * (`@onyourleft/store` §`circuitRouteId`, `presetRouteId`, `levelRouteId`):
 * a namespace, a colon, the course's own id, and for a preset's trainer
 * segment a slash and the segment's id. Here, under `packages/protocol`,
 * because it is the one place the client and the instance may both import
 * from, and the instance must check the id as untrusted input without a
 * catalogue: it knows the grammar and no course.
 *
 * ⚠️ A grammar and nothing else. Whether a well-formed id names a course is
 * for the client that holds the bundle to say (`apps/web`
 * §`rooms/built-in-course.ts`); an instance cannot know, and must not be given
 * the catalogue in order to.
 */

/** The namespaces a built-in course's id may be in: the store's three reserved route-id prefixes. */
export const BUILT_IN_COURSE_NAMESPACES = ['circuit', 'preset', 'level'] as const;
export type BuiltInCourseNamespace = (typeof BUILT_IN_COURSE_NAMESPACES)[number];

/**
 * One id of a shipped file, as every file format holds its own to
 * (`circuit-file.ts`, `preset-file.ts`, `level-file.ts`): a lower-case letter,
 * then 1 to 31 lower-case letters, digits and hyphens.
 */
const PART = '[a-z][a-z0-9-]{1,31}';

const PATTERN = new RegExp(`^(?:circuit:${PART}|level:${PART}|preset:${PART}(?:/${PART})?)$`, 'u');

/**
 * Whether `value` is an id a room may name a built-in course by. Anything
 * else — another type, another namespace, upper case, a path, whitespace, a
 * control character, an id too long — is not, whatever it holds. The longest
 * the grammar takes is 72 characters (`preset:` and two ids of 32 with a
 * slash), which `apps/instance`'s migration 0068 bounds its column by.
 */
export function isBuiltInCourseId(value: unknown): value is string {
  return typeof value === 'string' && PATTERN.test(value);
}
