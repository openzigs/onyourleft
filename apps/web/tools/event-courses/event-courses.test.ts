// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The operators' file of course figures (#5128, ADR 0128 D-1.3): it has every
 * built-in course a room can be on, it is what the shipped courses make today,
 * it holds no line, height or place, and the app rides every course in it.
 */

import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  EVENT_COURSES_FORMAT,
  EVENT_COURSES_PATH,
  eventCoursesText,
  main,
  shippedCourses,
} from './event-courses';
import { loadBuiltInCircuits } from '../../src/game/circuits/circuits';
import { loadBuiltInPresets } from '../../src/game/presets/presets';
import { hillRoute, valleyRoute } from '../../src/game/route-fixtures-testing';
import { eventCourseRoad, type EventCourseFigures } from '../../src/rooms/event-course';
import { builtInRoomRoute } from '../../src/rooms/share';

interface CoursesFile {
  readonly format: string;
  readonly courses: readonly EventCourseFigures[];
}

const committed = async (): Promise<CoursesFile> =>
  JSON.parse(await readFile(EVENT_COURSES_PATH, 'utf8')) as CoursesFile;

const FIXTURES = [
  { id: 'circuit:fixture', name: 'A Name Nobody Is Told', profile: hillRoute(), attempts: 0 },
];

let directory: string;
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'oyl-event-courses-'));
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(async () => {
  vi.restoreAllMocks();
  await rm(directory, { recursive: true });
});

describe('the committed file — #5128', () => {
  it('is what the shipped courses make: changed course, changed file', async () => {
    // Compared as a yes or no: a diff of half a megabyte tells nobody anything.
    const same =
      (await readFile(EVENT_COURSES_PATH, 'utf8')) ===
      (await eventCoursesText(await shippedCourses()));
    expect(same, 'run `pnpm --filter @onyourleft/web run events:courses`').toBe(true);
  });

  /**
   * V8 makes the file and JavaScriptCore checks it on an iPhone or iPad, and
   * the two differ in the last digits of a double (`event-course.ts`): by
   * under 4e-12 m in every course measured. Rounding hides that unless a value
   * lies on a rounding edge, where one engine would round up and the other
   * down, and the course could be ridden on one of them only. So none may lie
   * within 1e-9 of one, 250 times the difference seen.
   */
  it('rounds no length, step or grade that another engine might round the other way', async () => {
    /** How far `value` is from where it would round to another multiple of `step`. */
    const fromTheEdge = (value: number, step: number): number => {
      const steps = Math.abs(value) / step;
      return Math.abs(steps - Math.floor(steps) - 0.5) * step;
    };
    expect(fromTheEdge(12.0005, 0.001)).toBeLessThan(1e-9);
    expect(fromTheEdge(-0.25, 0.1)).toBeLessThan(1e-9);
    expect(fromTheEdge(12.0004, 0.001)).toBeGreaterThan(1e-9);
    const near: string[] = [];
    for (const { id, profile } of await shippedCourses()) {
      const made = await builtInRoomRoute(profile);
      if (made === undefined) throw new Error(id);
      const { lengthMetres, grades } = made.course;
      if (fromTheEdge(lengthMetres, 0.001) < 1e-9) near.push(`${id}: its length`);
      for (const [from] of grades) {
        if (fromTheEdge(from, 0.001) < 1e-9) near.push(`${id}: the step at ${String(from)} m`);
      }
      for (const [index, grade] of made.profile.grades.entries()) {
        if (fromTheEdge(grade, 0.1) < 1e-9) near.push(`${id}: grade ${String(index)}`);
      }
    }
    expect(near).toEqual([]);
  });

  it('has every circuit and preset file in the app, by its id', async () => {
    const file = await committed();
    expect(file.format).toBe(EVENT_COURSES_FORMAT);
    const ids = file.courses.map((course) => course.course);
    expect(new Set(ids).size).toBe(ids.length);
    for (const kind of ['circuit', 'preset']) {
      const data = fileURLToPath(new URL(`../../src/game/${kind}s/data/`, import.meta.url));
      const files = (await readdir(data)).filter((name) => name.endsWith('.json'));
      expect(files.length).toBeGreaterThan(3);
      for (const name of files) expect(ids).toContain(`${kind}:${name.replace('.json', '')}`);
    }
  });

  it('holds figures and nothing else: no line, height, place or name', async () => {
    const file = await committed();
    expect(Object.keys(file).sort()).toEqual(['courses', 'format']);
    for (const course of file.courses) {
      expect(Object.keys(course).sort(), course.course).toEqual([
        'climbMetres',
        'course',
        'grades',
        'lengthMetres',
        'loop',
        'routeSha256',
      ]);
      // Two numbers a step: how far along, and how steep.
      expect(course.grades.every((step) => step.length === 2)).toBe(true);
    }
  });

  it('is ridden by this app, every course of it', async () => {
    for (const course of (await committed()).courses) {
      expect(await eventCourseRoad(course), course.course).toBeDefined();
    }
  });
});

describe('a course the app could not load — #5128', () => {
  it('is named and refused, rather than left out of the file with nothing said', async () => {
    const short = async () => (await loadBuiltInCircuits()).slice(1);
    const left = (await loadBuiltInCircuits())[0]?.id ?? 'no circuit';
    await expect(shippedCourses(short)).rejects.toThrow(left);
  });

  it('is so for a preset as for a circuit', async () => {
    const whole = await loadBuiltInPresets();
    const left = whole.find(({ route }) => !route.id.includes('/'))?.route.id ?? 'no preset';
    const short = () => Promise.resolve(whole.filter(({ route }) => route.id !== left));
    await expect(shippedCourses(undefined, short)).rejects.toThrow(left);
  });
});

describe('the command — #5128', () => {
  const path = () => join(directory, 'courses.json');

  it('writes the file, and finds it unchanged', async () => {
    expect(await main([], path(), () => Promise.resolve(FIXTURES))).toBe(0);
    const text = await readFile(path(), 'utf8');
    expect((JSON.parse(text) as CoursesFile).courses.map((each) => each.course)).toEqual([
      'circuit:fixture',
    ]);
    expect(text).not.toContain('Nobody');
    expect(await main(['--check'], path(), () => Promise.resolve(FIXTURES))).toBe(0);
  });

  it('fails the check when a course changed and the file did not, and writes nothing', async () => {
    await main([], path(), () => Promise.resolve(FIXTURES));
    const before = await readFile(path(), 'utf8');
    const changed = FIXTURES.map((each) => ({ ...each, profile: valleyRoute() }));
    expect(await main(['--check'], path(), () => Promise.resolve(changed))).toBe(1);
    expect(await readFile(path(), 'utf8')).toBe(before);
  });

  it('fails the check when there is no file, and refuses an argument it does not know', async () => {
    expect(await main(['--check'], path(), () => Promise.resolve(FIXTURES))).toBe(1);
    await writeFile(path(), 'mine');
    expect(await main(['--chekc'], path(), () => Promise.resolve(FIXTURES))).toBe(2);
    expect(await readFile(path(), 'utf8')).toBe('mine');
  });
});
