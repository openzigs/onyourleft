// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * An event's course against this app's own — #5128, ADR 0128 D-1.3: ridden
 * only when the digest, the loop, the length and every grade step are equal,
 * and refused, with the approved words, for one changed step.
 */

import type { Metres, RouteProfile } from '@onyourleft/domain';
import { describe, expect, it } from 'vitest';

import {
  EVENT_COURSE_DIFFERS_TEXT,
  eventCourseFigures,
  eventCourseRoad,
  type EventCourseFigures,
} from './event-course';
import { builtInRoomRoute } from './share';
import { hillRoute } from '../game/route-fixtures-testing';

const ID = 'circuit:fixture';
const BUNDLED = hillRoute();
const bundle = (id: string) => Promise.resolve(id === ID ? BUNDLED : undefined);

async function figures(profile: RouteProfile = BUNDLED): Promise<EventCourseFigures> {
  const made = await eventCourseFigures(ID, profile);
  if (made === undefined) throw new Error('the fixture is a course');
  return made;
}

/** As the figures reach the app: through JSON, from the file, the instance and the wire. */
const answered = (value: unknown): EventCourseFigures =>
  JSON.parse(JSON.stringify(value)) as EventCourseFigures;

describe('the course of an event, checked against the app’s own — #5128', () => {
  it('rides this device’s own road when every figure is equal', async () => {
    const road = await eventCourseRoad(answered(await figures()), bundle);
    expect(road).toEqual((await builtInRoomRoute(BUNDLED))?.profile);
  });

  it('refuses one changed grade step, wherever it is and whatever changed in it', async () => {
    const own = await figures();
    expect(own.grades.length).toBeGreaterThan(3);
    for (const index of own.grades.keys()) {
      const [from, percent] = own.grades[index] as readonly [number, number];
      for (const changed of [
        [from, percent + 0.1],
        [from + 0.001, percent],
        [from, percent, 0],
        [from],
        null,
      ]) {
        const grades = own.grades.map((step, at) => (at === index ? changed : step));
        expect(await eventCourseRoad(answered({ ...own, grades }), bundle)).toBeUndefined();
      }
    }
  });

  it.each([
    ['a step fewer', (own: EventCourseFigures) => ({ grades: own.grades.slice(0, -1) })],
    [
      'a step more',
      (own: EventCourseFigures) => ({ grades: [...own.grades, [own.lengthMetres, 0]] }),
    ],
    ['no steps', () => ({ grades: undefined })],
    ['another digest', () => ({ routeSha256: '0'.repeat(64) })],
    ['another length', (own: EventCourseFigures) => ({ lengthMetres: own.lengthMetres + 0.001 })],
    ['a loop said to be a line', (own: EventCourseFigures) => ({ loop: !own.loop })],
    ['a course this app does not have', () => ({ course: 'circuit:another' })],
  ])('refuses %s', async (_, change) => {
    const own = await figures();
    expect(await eventCourseRoad(answered({ ...own, ...change(own) }), bundle)).toBeUndefined();
  });

  it.each([
    ['nothing', undefined],
    ['null', null],
    ['a word', 'circuit:fixture'],
    ['a number', 7],
    ['a list', []],
    ['an object with nothing in it', {}],
    ['an id that is no word', { course: { toString: () => ID } }],
  ])('refuses %s for an answer, and does not throw', async (_, answer) => {
    const asked: unknown[] = [];
    const road = await eventCourseRoad(answer, (id) => {
      asked.push(id);
      return bundle(id);
    });
    expect(road).toBeUndefined();
    // Nothing that is no word reaches the bundle's own lookup.
    expect(asked).toEqual([]);
  });

  it('rides a course whose length another engine sums to another last digit', async () => {
    // JavaScriptCore's length of one shipped course is V8's plus 4e-12 m.
    const other: RouteProfile = {
      ...BUNDLED,
      totalDistance: ((BUNDLED.totalDistance as number) + 4e-12) as Metres,
      resolution: ((BUNDLED.resolution as number) + 2e-15) as Metres,
    };
    const own = await figures();
    const theirs = await figures(other);
    expect(theirs.lengthMetres).toBe(own.lengthMetres);
    // A whole number of millimetres, which is what makes the comparison an exact one.
    for (const metres of [own.lengthMetres, ...own.grades.map(([from]) => from)]) {
      expect(metres).toBe(Number(metres.toFixed(3)));
    }
  });

  it('carries the figures and nothing that says where the course is', async () => {
    const own = await figures();
    expect(Object.keys(own).sort()).toEqual([
      'climbMetres',
      'course',
      'grades',
      'lengthMetres',
      'loop',
      'routeSha256',
    ]);
    expect(own.climbMetres).toBeGreaterThan(0);
    expect(Number.isInteger(own.climbMetres)).toBe(true);
  });

  it('says the approved words', () => {
    expect(EVENT_COURSE_DIFFERS_TEXT).toBe(
      'This course is not the same in this version of the app. Update the app to ride it.',
    );
  });
});
