// SPDX-License-Identifier: Apache-2.0

/**
 * The id a room names a built-in course by — #4590, ADR 0115 D-2: a grammar
 * both sides check, the instance as untrusted input.
 */

import { describe, expect, it } from 'vitest';

import { BUILT_IN_COURSE_NAMESPACES, isBuiltInCourseId } from './index';

describe('the id a room names a built-in course by — ADR 0115 D-2', () => {
  it('takes an id in each reserved namespace', () => {
    for (const namespace of BUILT_IN_COURSE_NAMESPACES) {
      expect(isBuiltInCourseId(`${namespace}:fixture-loop`), namespace).toBe(true);
    }
  });

  it('takes a preset’s trainer segment, and a segment in no other namespace', () => {
    expect(isBuiltInCourseId('preset:fixture-road/first-climb')).toBe(true);
    expect(isBuiltInCourseId('circuit:fixture-loop/first-climb')).toBe(false);
    expect(isBuiltInCourseId('level:fixture-town/first-climb')).toBe(false);
    expect(isBuiltInCourseId('preset:fixture-road/first-climb/again')).toBe(false);
  });

  it('takes the longest id a shipped file may have, and nothing longer', () => {
    const part = `a${'b'.repeat(31)}`;
    const longest = `preset:${part}/${part}`;
    // 72: what `apps/instance`'s migration 0068 bounds the stored id by.
    expect(longest.length).toBe(72);
    expect(isBuiltInCourseId(longest)).toBe(true);
    expect(isBuiltInCourseId(`preset:${part}b/${part}`)).toBe(false);
  });

  it.each([
    ['another namespace', 'room:fixture-loop'],
    ['a saved route’s id', '0193e1c2-7a4b-7c3d-8e9f-001122334455'],
    ['no namespace', 'fixture-loop'],
    ['an empty id', 'circuit:'],
    ['one character', 'circuit:a'],
    ['upper case', 'circuit:Fixture'],
    ['a leading digit', 'circuit:1fixture'],
    ['a path', 'preset:../fixture'],
    ['a space', 'circuit:fixture loop'],
    ['a line break after it', 'circuit:fixture\n'],
    ['a NUL', 'circuit:fixture\u0000'],
    ['a query', 'circuit:fixture?x=1'],
    ['a second colon', 'circuit:preset:fixture'],
  ])('refuses %s', (_, value) => {
    expect(isBuiltInCourseId(value)).toBe(false);
  });

  it('refuses anything that is not a string', () => {
    for (const value of [
      undefined,
      null,
      7,
      true,
      ['circuit:fixture'],
      { id: 'circuit:fixture' },
    ]) {
      expect(isBuiltInCourseId(value)).toBe(false);
    }
  });
});
