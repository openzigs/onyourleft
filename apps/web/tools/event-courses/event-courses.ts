// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **The figures of every built-in course, in one file for operators** —
 * #5128, ADR 0128 D-1.3.
 *
 * ```sh
 * pnpm --filter @onyourleft/web run events:courses            # writes the file
 * pnpm --filter @onyourleft/web run events:courses -- --check # fails if it is stale
 * ```
 *
 * An instance holds no catalogue of courses, so an operator who plans a group
 * ride gives it one course's figures, read out of this file. It is committed,
 * so each release's tag carries the figures of the app that release ships, and
 * `event-courses.test.ts` fails when a course changes and the file does not.
 *
 * **It holds no line, no height and no place**: a course is its id, whether it
 * is a loop, its length, its climb, its grade steps and a digest. The courses
 * are the ones a room can be on (`src/rooms/built-in-course.ts`): the
 * circuits, the preset routes and each preset's segments. A Delivery level is
 * not one of them (ADR 0115 D-6).
 *
 * One course a line, so a changed course is one changed line.
 */

import { readdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import { loadBuiltInCircuits } from '../../src/game/circuits/circuits';
import { loadBuiltInPresets } from '../../src/game/presets/presets';
import type { RidableRoute } from '../../src/game/StageChooser';
import { eventCourseFigures, type EventCourseFigures } from '../../src/rooms/event-course';

/** The file's format, which `apps/instance`'s operator command will read (#5129). */
export const EVENT_COURSES_FORMAT = 'onyourleft-event-courses-1';

/** The committed file. */
export const EVENT_COURSES_PATH = fileURLToPath(
  new URL('../../event-courses.json', import.meta.url),
);

/** The ids of the course files directly in `src/game/<kind>s/data/`. */
async function courseFileIds(kind: 'circuit' | 'preset'): Promise<string[]> {
  const directory = fileURLToPath(new URL(`../../src/game/${kind}s/data/`, import.meta.url));
  return (await readdir(directory))
    .filter((name) => name.endsWith('.json'))
    .map((name) => `${kind}:${name.slice(0, -'.json'.length)}`);
}

/**
 * Every built-in course a room can be on, as the app loads them, in the order
 * of their ids. The app's loaders leave out a file they cannot read, so that
 * one bad course does not take the others from a rider; here that would be a
 * course missing from the file with nothing said, so it is refused.
 */
export async function shippedCourses(
  circuits: () => Promise<readonly RidableRoute[]> = loadBuiltInCircuits,
  presets: () => Promise<readonly { readonly route: RidableRoute }[]> = loadBuiltInPresets,
): Promise<readonly RidableRoute[]> {
  const routes = [...(await circuits()), ...(await presets()).map((card) => card.route)];
  const loaded = new Set(routes.map((route) => route.id));
  const missing = [...(await courseFileIds('circuit')), ...(await courseFileIds('preset'))].filter(
    (id) => !loaded.has(id),
  );
  if (missing.length > 0) throw new Error(`these courses did not load: ${missing.join(', ')}`);
  return routes.sort((a, b) => (a.id < b.id ? -1 : 1));
}

/** The file's text for `courses`. */
export async function eventCoursesText(courses: readonly RidableRoute[]): Promise<string> {
  const lines: string[] = [];
  for (const { id, profile } of courses) {
    const figures: EventCourseFigures | undefined = await eventCourseFigures(id, profile);
    if (figures === undefined) throw new Error(`${id} could not be written as a room's course`);
    lines.push(JSON.stringify(figures));
  }
  return `{"format":${JSON.stringify(EVENT_COURSES_FORMAT)},"courses":[\n${lines.join(',\n')}\n]}\n`;
}

/** Write the file, or with `--check` say whether it is what the courses make. */
export async function main(
  args: readonly string[],
  path: string = EVENT_COURSES_PATH,
  courses: () => Promise<readonly RidableRoute[]> = shippedCourses,
): Promise<number> {
  if (args.some((arg) => arg !== '--check')) {
    console.error('usage: events:courses [-- --check]');
    return 2;
  }
  const text = await eventCoursesText(await courses());
  if (args.length === 0) {
    await writeFile(path, text);
    console.log(`wrote ${path}`);
    return 0;
  }
  if ((await readFile(path, 'utf8').catch(() => '')) === text) {
    console.log('event-courses.json is what the built-in courses make');
    return 0;
  }
  console.error(
    'event-courses.json is not what the built-in courses make. Run `pnpm --filter @onyourleft/web run events:courses`.',
  );
  return 1;
}
