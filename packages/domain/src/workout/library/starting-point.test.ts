// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from 'vitest';

import { kilograms, watts, type Watts } from '../../quantities';

import {
  lowerStartingPoint,
  type RidingLately,
  STARTING_POINT_FLOOR,
  STARTING_POINT_GUESS_CEILING,
  STARTING_POINT_STEP,
  STARTING_POINT_TYPED_MAXIMUM,
  STARTING_POINT_TYPED_MINIMUM,
  STARTING_WATTS_PER_KILOGRAM,
  STARTING_WATTS_WITHOUT_MASS,
  startingPoint,
  type StartingPoint,
} from './starting-point';
import { RAMP_START_SHARE, RAMP_TEST } from './test';

const ANSWERS: readonly RidingLately[] = [
  'new-or-returning',
  'now-and-then',
  'most-weeks',
  'trains-or-races',
];

/** 40 to 130 kg, a kilogram at a time. */
const MASSES: readonly number[] = Array.from({ length: 91 }, (_, index) => 40 + index);

const wattsOf = (point: StartingPoint): number => {
  if (point.kind !== 'starting-point') {
    throw new Error(`expected a starting point, got a refusal: ${point.reason}`);
  }
  return point.watts;
};

/** A typed number as the screen might hand it over, unchecked. */
const raw = (value: number): Watts => value as Watts;

describe('startingPoint, from the rider’s mass', () => {
  it('mass 80 kg, most-weeks, is 200 W from mass', () => {
    expect(startingPoint({ ridingLately: 'most-weeks', mass: kilograms(80) })).toEqual({
      kind: 'starting-point',
      watts: 200,
      from: 'mass',
    });
  });

  it('mass 120 kg, trains-or-races, is 300 W: the ceiling, not 360', () => {
    expect(startingPoint({ ridingLately: 'trains-or-races', mass: kilograms(120) })).toEqual({
      kind: 'starting-point',
      watts: STARTING_POINT_GUESS_CEILING,
      from: 'mass',
    });
  });

  it('mass 45 kg, new-or-returning, is 80 W: the floor, not 70', () => {
    expect(startingPoint({ ridingLately: 'new-or-returning', mass: kilograms(45) })).toEqual({
      kind: 'starting-point',
      watts: STARTING_POINT_FLOOR,
      from: 'mass',
    });
  });

  it('rounds a half away from zero: 55 kg, new-or-returning, is 82.5 → 85 W', () => {
    expect(wattsOf(startingPoint({ ridingLately: 'new-or-returning', mass: kilograms(55) }))).toBe(
      85,
    );
    // …and just under a half rounds down: 54.9 kg is 82.35 → 80 W.
    expect(
      wattsOf(startingPoint({ ridingLately: 'new-or-returning', mass: kilograms(54.9) })),
    ).toBe(80);
  });
});

describe('startingPoint, from the answer alone', () => {
  it.each(ANSWERS)('%s gives its table value, from answer', (answer) => {
    expect(startingPoint({ ridingLately: answer })).toEqual({
      kind: 'starting-point',
      watts: STARTING_WATTS_WITHOUT_MASS[answer],
      from: 'answer',
    });
  });

  it('treats a mass that is not a finite positive number as no mass, and does not throw', () => {
    for (const mass of [Number.NaN, 0, -70, Number.POSITIVE_INFINITY]) {
      expect(startingPoint({ ridingLately: 'most-weeks', mass: mass as never })).toEqual({
        kind: 'starting-point',
        watts: 160,
        from: 'answer',
      });
    }
  });
});

describe('startingPoint, from the rider’s rides', () => {
  it('fromHistory 228 gives 230 from history, ahead of a mass', () => {
    expect(
      startingPoint({
        ridingLately: 'new-or-returning',
        mass: kilograms(80),
        fromHistory: watts(228),
      }),
    ).toEqual({ kind: 'starting-point', watts: 230, from: 'history' });
  });

  it('fromHistory 340 gives 340: the guess ceiling does not apply to the rider’s own riding', () => {
    expect(startingPoint({ ridingLately: 'most-weeks', fromHistory: watts(340) })).toEqual({
      kind: 'starting-point',
      watts: 340,
      from: 'history',
    });
  });

  it('floors a low fromHistory at the floor', () => {
    expect(startingPoint({ ridingLately: 'most-weeks', fromHistory: watts(61) })).toEqual({
      kind: 'starting-point',
      watts: STARTING_POINT_FLOOR,
      from: 'history',
    });
  });

  it('treats a fromHistory that is not a finite positive number as absent', () => {
    for (const fromHistory of [Number.NaN, 0, Number.POSITIVE_INFINITY]) {
      expect(
        startingPoint({
          ridingLately: 'most-weeks',
          mass: kilograms(80),
          fromHistory: raw(fromHistory),
        }),
      ).toEqual({ kind: 'starting-point', watts: 200, from: 'mass' });
    }
  });

  // The owner's ruling on trainer safety, #3678, 2026-12-03: ignored, not clamped.
  it.each([501, 5000, Number.POSITIVE_INFINITY, Number.NaN])(
    'ignores fromHistory %s, above the typed maximum or not a number, and falls through to mass',
    (fromHistory) => {
      expect(
        startingPoint({
          ridingLately: 'most-weeks',
          mass: kilograms(80),
          fromHistory: raw(fromHistory),
        }),
      ).toEqual({ kind: 'starting-point', watts: 200, from: 'mass' });
    },
  );

  it.each([501, 5000, Number.POSITIVE_INFINITY, Number.NaN])(
    'ignores fromHistory %s with no mass, and falls through to the answer',
    (fromHistory) => {
      expect(startingPoint({ ridingLately: 'most-weeks', fromHistory: raw(fromHistory) })).toEqual({
        kind: 'starting-point',
        watts: STARTING_WATTS_WITHOUT_MASS['most-weeks'],
        from: 'answer',
      });
    },
  );

  it('takes a fromHistory of exactly the typed maximum', () => {
    expect(
      startingPoint({
        ridingLately: 'most-weeks',
        fromHistory: watts(STARTING_POINT_TYPED_MAXIMUM),
      }),
    ).toEqual({ kind: 'starting-point', watts: STARTING_POINT_TYPED_MAXIMUM, from: 'history' });
  });
});

describe('startingPoint, from a number the rider typed', () => {
  it('typed 172 is 170 from typed, ahead of history and mass', () => {
    expect(
      startingPoint({
        ridingLately: 'trains-or-races',
        mass: kilograms(80),
        fromHistory: watts(300),
        typed: watts(172),
      }),
    ).toEqual({ kind: 'starting-point', watts: 170, from: 'typed' });
  });

  it.each([49, 501, Number.NaN, Number.POSITIVE_INFINITY, -100])(
    'refuses typed %s, naming the bounds, rather than clamping it',
    (typed) => {
      const point = startingPoint({
        ridingLately: 'most-weeks',
        mass: kilograms(80),
        fromHistory: watts(230),
        typed: raw(typed),
      });
      expect(point.kind).toBe('refused');
      expect(point).not.toHaveProperty('watts');
      if (point.kind === 'refused') {
        expect(point.reason).toContain(`${String(STARTING_POINT_TYPED_MINIMUM)} `);
        expect(point.reason).toContain(`${String(STARTING_POINT_TYPED_MAXIMUM)} W`);
      }
    },
  );

  it('accepts the bounds themselves, and a typed number under the floor as typed', () => {
    expect(startingPoint({ ridingLately: 'most-weeks', typed: watts(50) })).toEqual({
      kind: 'starting-point',
      watts: 50,
      from: 'typed',
    });
    expect(wattsOf(startingPoint({ ridingLately: 'most-weeks', typed: watts(500) }))).toBe(500);
    expect(wattsOf(startingPoint({ ridingLately: 'most-weeks', typed: watts(62) }))).toBe(60);
  });
});

describe('every guess', () => {
  const guesses = ANSWERS.flatMap((answer) =>
    MASSES.map((mass) => ({
      answer,
      mass,
      watts: wattsOf(startingPoint({ ridingLately: answer, mass: kilograms(mass) })),
    })),
  );

  it('is within the floor and the ceiling, and a multiple of 5 W, over 4 answers × 40–130 kg', () => {
    expect(guesses).toHaveLength(4 * 91);
    for (const guess of guesses) {
      expect(guess.watts).toBeGreaterThanOrEqual(STARTING_POINT_FLOOR);
      expect(guess.watts).toBeLessThanOrEqual(STARTING_POINT_GUESS_CEILING);
      expect(guess.watts % STARTING_POINT_STEP).toBe(0);
    }
    for (const answer of ANSWERS) {
      expect(STARTING_WATTS_WITHOUT_MASS[answer] % STARTING_POINT_STEP).toBe(0);
    }
  });

  // The ramp's first and last steps, read from the template so that a change
  // to the ramp is a change here too.
  const shares = RAMP_TEST.template.mainSet.blocks.map((block) =>
    block.kind === 'steady' ? block.target : Number.NaN,
  );
  const firstShare = shares[0] ?? Number.NaN;
  const lastShare = shares[shares.length - 1] ?? Number.NaN;

  it('reads the ramp’s first step as 0.6 and its last as 1.98', () => {
    expect(firstShare).toBe(RAMP_START_SHARE);
    expect(lastShare).toBe(1.98);
  });

  // The error table's "direction to avoid": a ramp whose first step is at or
  // above the rider's real threshold. A rider at 1.5 W/kg is the weakest one
  // the 'new-or-returning' answer is picked for.
  it('never starts a 1.5 W/kg rider’s ramp at or above their threshold, and lets them stop inside it', () => {
    for (const guess of guesses.filter(({ answer }) => answer === 'new-or-returning')) {
      const threshold = 1.5 * guess.mass;
      // The first step is under their threshold…
      expect(firstShare * guess.watts).toBeLessThan(threshold);
      // …and the last is above the best minute they would end at (T / 0.75),
      // so they stop inside the ramp: an estimate, not only "at least".
      expect(lastShare * guess.watts).toBeGreaterThan(threshold / 0.75);
    }
  });

  // A strong rider is the safe direction whatever they answered: their ramp
  // starts under threshold, and at worst they reach its top.
  it('never starts a 4.0 W/kg rider’s ramp at or above their threshold, whatever they answered', () => {
    for (const guess of guesses) {
      const threshold = 4.0 * guess.mass;
      expect(firstShare * guess.watts).toBeLessThan(threshold);
    }
    // One who trains or races is taken at least past their threshold.
    for (const guess of guesses.filter(({ answer }) => answer === 'trains-or-races')) {
      expect(lastShare * guess.watts).toBeGreaterThanOrEqual(4.0 * guess.mass);
    }
  });

  it('keeps every per-kilogram pick on the side the table allows', () => {
    // A pick at 1.67 × 1.5 W/kg or more starts a weak rider's ramp at their threshold.
    expect(STARTING_WATTS_PER_KILOGRAM['new-or-returning']).toBeLessThan(1.5 / RAMP_START_SHARE);
  });
});

describe('lowerStartingPoint', () => {
  it('200 gives 150; 105 gives 80; 80 gives 80', () => {
    expect(lowerStartingPoint(watts(200))).toBe(150);
    expect(lowerStartingPoint(watts(105))).toBe(80);
    expect(lowerStartingPoint(watts(80))).toBe(80);
  });

  it('is strictly lower on the grid for every point above the floor, up to the typed maximum', () => {
    for (let from = STARTING_POINT_FLOOR + 5; from <= STARTING_POINT_TYPED_MAXIMUM; from += 5) {
      const lower = lowerStartingPoint(watts(from));
      expect(lower).toBeLessThan(from);
      expect(lower).toBeGreaterThanOrEqual(STARTING_POINT_FLOOR);
      expect(lower % STARTING_POINT_STEP).toBe(0);
    }
  });

  it('never goes above a typed starting point that is under the floor', () => {
    for (let from = STARTING_POINT_TYPED_MINIMUM; from < STARTING_POINT_FLOOR; from += 5) {
      expect(lowerStartingPoint(watts(from))).toBeLessThanOrEqual(from);
    }
    expect(lowerStartingPoint(watts(60))).toBe(60);
  });

  it('does not throw on a value that is negative or not a finite number, and gives the floor', () => {
    for (const from of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -1, -200]) {
      expect(lowerStartingPoint(raw(from))).toBe(STARTING_POINT_FLOOR);
    }
  });

  it('returns from unchanged from the typed minimum to the floor, so a screen can hide the button', () => {
    for (let from = STARTING_POINT_TYPED_MINIMUM; from <= STARTING_POINT_FLOOR; from += 5) {
      expect(lowerStartingPoint(watts(from))).toBe(from);
    }
  });
});

describe('the starting point never uses a load-metric mark', () => {
  // As the sibling modules scan (`test.test.ts`, `threshold-estimate.test.ts`).
  const MARKS = /\b(?:NP|TSS|IF|CTL|ATL|TSB|FTP|MPA)\b/;
  const LONG_MARKS =
    /normali[sz]ed power|training stress score|intensity factor|functional threshold|half monty/i;

  it('in a reason it gives, or a key or value it exports', () => {
    const texts = [
      ...[49, 501, Number.NaN].map((typed) => {
        const point = startingPoint({ ridingLately: 'most-weeks', typed: raw(typed) });
        return point.kind === 'refused' ? point.reason : '';
      }),
      JSON.stringify(STARTING_WATTS_PER_KILOGRAM),
      JSON.stringify(STARTING_WATTS_WITHOUT_MASS),
      JSON.stringify(startingPoint({ ridingLately: 'most-weeks', mass: kilograms(80) })),
    ];
    for (const text of texts) {
      expect(text).not.toBe('');
      expect(text).not.toMatch(MARKS);
      expect(text).not.toMatch(LONG_MARKS);
    }
  });
});
