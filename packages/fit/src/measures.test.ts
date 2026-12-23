// SPDX-License-Identifier: Apache-2.0

/**
 * Every `admits` against its `make`, over the edges of every range they have:
 * one answers without throwing exactly where the other throws.
 */

import { describe, expect, it } from 'vitest';

import {
  ABSOLUTE_ZERO_DEGREES_CELSIUS,
  FIT_SYSTEM_TIME_MAX,
  FIT_TIMESTAMP_MAX,
  FIT_UINT16_INVALID,
  SEMICIRCLES_MAX,
  SEMICIRCLES_MIN,
  SEMICIRCLES_PER_QUARTER_TURN,
  UINT16_MODULUS,
  UnitError,
} from '@onyourleft/domain';

import type { Measure, PlaceMeasure } from './measures';
import { DEGREES, FIT_MEASURE, MEASURE, SEMICIRCLES } from './measures';

/** Each edge, and what is either side of it. */
const VALUES: readonly number[] = [
  0,
  90,
  180,
  ABSOLUTE_ZERO_DEGREES_CELSIUS,
  FIT_SYSTEM_TIME_MAX,
  FIT_TIMESTAMP_MAX,
  FIT_UINT16_INVALID,
  SEMICIRCLES_MAX,
  SEMICIRCLES_MIN,
  SEMICIRCLES_PER_QUARTER_TURN,
  UINT16_MODULUS,
]
  .flatMap((edge) => [edge, -edge])
  .flatMap((edge) => [edge, edge - 1, edge + 1, edge - 0.01, edge + 0.01])
  .concat([
    Number.MIN_VALUE,
    -Number.MIN_VALUE,
    Number.MAX_VALUE,
    -Number.MAX_VALUE,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
    Number.NaN,
  ]);

function accepted(make: () => unknown): boolean {
  try {
    make();
    return true;
  } catch (cause) {
    if (cause instanceof UnitError) return false;
    throw cause;
  }
}

const MEASURES: readonly [string, Measure<unknown>][] = [
  ...Object.entries(MEASURE),
  ...Object.entries(FIT_MEASURE).map(([name, measure]): [string, Measure<unknown>] => [
    `FIT ${name}`,
    measure,
  ]),
];

describe('whether a value is a quantity, asked without throwing', () => {
  it.each(MEASURES)('is what the constructor says of every edge: %s', (_name, measure) => {
    const asked = VALUES.map((value) => [value, measure.admits(value)]);
    expect(asked).toEqual(VALUES.map((value) => [value, accepted(() => measure.make(value))]));
    // Neither side of the question is empty.
    expect(new Set(asked.map(([, admitted]) => admitted)).size).toBe(2);
  });

  const PLACES: readonly [string, PlaceMeasure][] = [
    ['degrees', DEGREES],
    ['semicircles', SEMICIRCLES],
  ];

  it.each(PLACES)('is what the constructors say of every pair of edges: %s', (_name, place) => {
    const wrong: (readonly [number, number])[] = [];
    let admitted = 0;
    for (const latitude of VALUES) {
      for (const longitude of VALUES) {
        const answer = place.admits(latitude, longitude);
        if (answer) admitted += 1;
        if (answer !== accepted(() => place.make(latitude, longitude))) {
          wrong.push([latitude, longitude]);
        }
      }
    }
    expect(wrong).toEqual([]);
    expect(admitted).toBeGreaterThan(0);
    expect(admitted).toBeLessThan(VALUES.length ** 2);
  });
});
