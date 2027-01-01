// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What an operator's event may be (#5129, ADR 0128 D-1), read from the file
 * of figures the project ships — the real one, so the two sides of #5128
 * cannot drift — and from ones cut, edited or made up.
 */

import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { COURSE } from './events-testing.ts';
import {
  courseFrom,
  EVENT_COURSES_FORMAT,
  eventLength,
  eventName,
  eventStart,
  plannedEnd,
  type EventCourse,
} from './plan.ts';
import { climbOf } from '../rooms/rooms.ts';

const SHIPPED = readFileSync(new URL('../../../web/event-courses.json', import.meta.url), 'utf8');

const file = (...courses: unknown[]): string =>
  JSON.stringify({ format: EVENT_COURSES_FORMAT, courses });

describe('a course from the project’s own file', () => {
  it('reads every course the app ships, each exactly as the file has it', () => {
    const { courses } = JSON.parse(SHIPPED) as { courses: EventCourse[] };
    expect(courses.length).toBeGreaterThan(10);
    for (const course of courses) {
      expect(courseFrom(SHIPPED, course.course), course.course).toEqual({
        ok: true,
        value: course,
      });
    }
  });

  it('climbs as much by the app’s sum as by this instance’s own, on every course', () => {
    // Two copies of one sum: neither app may import the other (`event-course.ts` §`climbMetres`).
    const { courses } = JSON.parse(SHIPPED) as { courses: EventCourse[] };
    for (const { course, climbMetres, lengthMetres, grades } of courses) {
      expect(climbOf(lengthMetres, grades), course).toBe(climbMetres);
    }
  });

  it.each([
    [
      'one step’s percent',
      {
        grades: [
          [0, 0],
          [1_000, 3],
          [2_000, -1],
        ],
      },
    ],
    ['the climb', { climbMetres: 21 }],
    [
      'a step past the end',
      {
        grades: [
          [0, 0],
          [1_000, 2],
          [2_000, -1],
          [4_001, 0],
        ],
      },
    ],
    [
      'steps out of order',
      {
        grades: [
          [0, 0],
          [2_000, 2],
          [1_000, -1],
        ],
      },
    ],
    ['a first step that is not at 0', { grades: [[5, 0]] }],
    ['a wall', { grades: [[0, 41]] }],
    ['no steps', { grades: [] }],
    ['steps that are no list', { grades: 'flat' }],
    ['a digest that is not one', { routeSha256: 'C5'.repeat(32) }],
    ['no digest', { routeSha256: undefined }],
    ['a length of nothing', { lengthMetres: 0 }],
    ['a length past 1 000 km', { lengthMetres: 1_000_001 }],
    ['a length that is text', { lengthMetres: '4000' }],
    ['a loop that is a number', { loop: 1 }],
  ])('refuses a file with %s changed', (_what, wrong) => {
    expect(courseFrom(file(COURSE), COURSE.course).ok).toBe(true);
    expect(courseFrom(file({ ...COURSE, ...wrong }), COURSE.course).ok).toBe(false);
  });

  it('refuses a file that is not this one, a course not in it or in it twice, and a word that is no id', () => {
    for (const text of [
      '',
      'null',
      '[]',
      '{}',
      JSON.stringify({ format: 'other', courses: [COURSE] }),
    ]) {
      expect(courseFrom(text, COURSE.course).ok, text).toBe(false);
    }
    expect(courseFrom(file(null, COURSE), COURSE.course).ok).toBe(true);
    expect(courseFrom(file(COURSE), 'circuit:another').ok).toBe(false);
    expect(courseFrom(file(COURSE, COURSE), COURSE.course).ok).toBe(false);
    const refused = courseFrom(file(COURSE), '../../etc/passwd');
    expect(refused.ok).toBe(false);
    // What is no id is not said back.
    expect(JSON.stringify(refused)).not.toContain('passwd');
  });
});

describe('a name', () => {
  it('is cleaned and bounded as a rider’s display name is', () => {
    expect(eventName('  Tuesday steady ')).toEqual({ ok: true, value: 'Tuesday steady' });
    for (const name of ['', '   ', 'x'.repeat(33), 'Tue\u202Esday', 'Tue\u200Bsday', 'Tue\nsday']) {
      expect(eventName(name).ok, JSON.stringify(name)).toBe(false);
    }
  });
});

describe('a start', () => {
  const now = Date.parse('2027-01-01T00:00:00Z') / 1000;

  it('is an instant, read with the offset it says', () => {
    const at = Date.parse('2027-01-12T19:00:00Z') / 1000;
    expect(eventStart('2027-01-12T19:00:00Z', now)).toEqual({ ok: true, value: at });
    expect(eventStart('2027-01-12T19:00Z', now)).toEqual({ ok: true, value: at });
    expect(eventStart('2027-01-12T14:00-05:00', now)).toEqual({ ok: true, value: at });
    expect(eventStart('2027-01-13T00:30+05:30', now)).toEqual({ ok: true, value: at });
  });

  it.each([
    ['no offset', '2027-01-12T19:00'],
    ['a date alone', '2027-01-12'],
    ['words', 'next Tuesday'],
    ['an hour the day does not have', '2027-01-12T25:00Z'],
  ])('refuses %s', (_what, text) => {
    expect(eventStart(text, now).ok).toBe(false);
  });

  it('refuses a day its month does not have, though JavaScript reads it as one in the next', () => {
    const february = Date.parse('2027-02-20T00:00:00Z') / 1000;
    expect(Date.parse('2027-02-30T19:00Z')).toBe(Date.parse('2027-03-02T19:00Z'));
    expect(eventStart('2027-03-02T19:00Z', february).ok).toBe(true);
    expect(eventStart('2027-02-30T19:00Z', february).ok).toBe(false);
    expect(eventStart('2027-02-29T19:00-05:00', february).ok).toBe(false);
  });

  it('is ahead, and at most 8 weeks ahead', () => {
    const iso = (seconds: number): string =>
      new Date(seconds * 1000).toISOString().replace('.000', '');
    const weeks = 8 * 7 * 86_400;
    expect(eventStart(iso(now), now).ok).toBe(false);
    expect(eventStart(iso(now + 1), now).ok).toBe(true);
    expect(eventStart(iso(now + weeks), now).ok).toBe(true);
    expect(eventStart(iso(now + weeks + 1), now).ok).toBe(false);
  });
});

describe('a length', () => {
  const course = COURSE as unknown as EventCourse;

  it('is laps or minutes, and one of them', () => {
    expect(eventLength({ laps: 3 }, course)).toEqual({
      ok: true,
      value: { laps: 3, minutes: null },
    });
    expect(eventLength({ minutes: 60 }, course)).toEqual({
      ok: true,
      value: { laps: null, minutes: 60 },
    });
    expect(eventLength({}, course).ok).toBe(false);
    expect(eventLength({ laps: 1, minutes: 60 }, course).ok).toBe(false);
  });

  it('keeps to its bounds', () => {
    const fits = (given: Parameters<typeof eventLength>[0], on = course): boolean =>
      eventLength(given, on).ok;
    expect([fits({ minutes: 9 }), fits({ minutes: 10 }), fits({ minutes: 720 })]).toEqual([
      false,
      true,
      true,
    ]);
    expect([
      fits({ minutes: 721 }),
      fits({ minutes: 60.5 }),
      fits({ minutes: Number.NaN }),
    ]).toEqual([false, false, false]);
    expect([fits({ laps: 0 }), fits({ laps: 100 }), fits({ laps: 101 })]).toEqual([
      false,
      true,
      false,
    ]);
    const line = { ...course, loop: false };
    expect([fits({ laps: 1 }, line), fits({ laps: 2 }, line)]).toEqual([true, false]);
    const long = { ...course, lengthMetres: 100_000 };
    expect([fits({ laps: 10 }, long), fits({ laps: 11 }, long)]).toEqual([true, false]);
  });

  it('ends after its minutes, or after its laps at 10 km/h and never under an hour', () => {
    expect(plannedEnd(1_000, { laps: null, minutes: 45 }, 4_000)).toBe(1_000 + 2_700);
    expect(plannedEnd(1_000, { laps: 10, minutes: null }, 4_000)).toBe(1_000 + 14_400);
    expect(plannedEnd(1_000, { laps: 1, minutes: null }, 4_000)).toBe(1_000 + 3_600);
  });
});
