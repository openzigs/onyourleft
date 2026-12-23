// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Editing a saved route keeps its line — #2007.
 *
 * The first criterion is the one this file is built round: *editing one
 * stretch leaves every point outside it byte-identical*. "Byte-identical" is
 * asserted per sample with `Object.is` on each number (latitude, longitude,
 * height, gradient), which a value that moved by one ulp fails. The read back
 * through the real store is `route-edit.store.test.ts`.
 */

import {
  altitudeMetres,
  degreesLatitude,
  degreesLongitude,
  distanceBetween,
  geographicPosition,
  gradePercent,
  LOOP_CLOSURE_METRES,
  metres,
  PROFILE_RESOLUTION_METRES,
  routeProfile,
  RouteError,
  RoutingError,
  seconds,
  unixSeconds,
  type GeographicPosition,
  type RouteProfile,
} from '@onyourleft/domain';
import {
  athleteId,
  privacyZoneId,
  routeId,
  type PrivacyZoneRecord,
  type RouteRecord,
} from '@onyourleft/store';
import { describe, expect, it } from 'vitest';

import { FreehandFallback } from './draft';
import { newHistory, record, redo, undo } from './history';
import { RIDING_DEFAULTS } from './preferences';
import {
  canReturnToStart,
  drawStretch,
  heightAt,
  lastSample,
  lineOf,
  nearestSample,
  outAndBack,
  rampedLength,
  replaceRouteLine,
  replaceStretch,
  returnToStart,
  reverseLine,
  routeFromEdit,
  sampleAt,
  straightStretch,
  type EditedLine,
} from './route-edit';
import { GLO30, scriptedProvider } from './testing';
import { testTrimKey } from '../detail/trim-key-testing';

/** The trim key every draw here is made under (#4449): fixed, so the radii are too. */
const KEY = await testTrimKey();

const OWNER = athleteId('athlete-editing');
const NOW = unixSeconds(1_800_000_000);
const SAVED_AT = unixSeconds(1_790_000_000);

/** A place `north` and `east` metres from an arbitrary origin. */
function at(north: number, east: number): GeographicPosition {
  return geographicPosition(
    degreesLatitude(0.5 + north / 111_195),
    degreesLongitude(0.5 + east / 111_178),
  );
}

/** A 2 km line due north that climbs 40 m and comes down 20, sampled by `routeProfile`. */
function savedProfile(): RouteProfile {
  return routeProfile(
    [
      { position: at(0, 0), elevation: altitudeMetres(100) },
      { position: at(800, 0), elevation: altitudeMetres(140) },
      { position: at(1_400, 0), elevation: altitudeMetres(120) },
      { position: at(2_000, 0), elevation: altitudeMetres(120) },
    ],
    {},
  );
}

function savedRoute(overrides: Partial<RouteRecord> = {}): RouteRecord {
  return {
    id: routeId('route-saved'),
    createdBy: OWNER,
    name: 'Saturday',
    profile: savedProfile(),
    visibility: 'private',
    createdAt: SAVED_AT,
    updatedAt: SAVED_AT,
    ...overrides,
  };
}

/** Every number of sample `index`, for an `Object.is` comparison. */
function sample(profile: RouteProfile, index: number): readonly number[] {
  const position = profile.positions[index]!;
  return [
    position.latitude,
    position.longitude,
    profile.elevations[index]!,
    profile.grades[index]!,
  ];
}

/** Assert `edited`'s samples `[editedFrom, …)` are byte-identical to `kept`'s `[keptFrom, …)`, `count` of them. */
function expectSameSamples(
  kept: RouteProfile,
  keptFrom: number,
  edited: RouteProfile,
  editedFrom: number,
  count: number,
): void {
  for (let offset = 0; offset < count; offset += 1) {
    const before = sample(kept, keptFrom + offset);
    const after = sample(edited, editedFrom + offset);
    for (const [field, value] of before.entries()) {
      if (!Object.is(after[field], value)) {
        throw new Error(
          `sample ${String(keptFrom + offset)} moved: field ${String(field)} is no longer the same`,
        );
      }
    }
  }
}

/** A detour 300 m east between samples `from` and `to`, freehand. */
function detour(line: EditedLine, from: number, to: number): EditedLine {
  const start = line.profile.positions[from]!;
  const end = line.profile.positions[to]!;
  const out = geographicPosition(
    degreesLatitude((start.latitude + end.latitude) / 2),
    degreesLongitude(start.longitude + 300 / 111_178),
  );
  return replaceStretch(line, from, to, {
    points: [
      { position: start, elevation: heightAt(line, from) },
      { position: out, elevation: undefined },
      { position: end, elevation: heightAt(line, to) },
    ],
    measured: false,
  });
}

describe('redrawing a stretch', () => {
  it('leaves every sample outside the stretch byte-identical, and its two ends', () => {
    const line = lineOf(savedRoute());
    const last = lastSample(line);
    const edited = detour(line, 50, 120);

    // Before the stretch, up to and including its first end.
    expectSameSamples(line.profile, 0, edited.profile, 0, 51);
    // After it, from its second end to the route's end.
    const tail = last - 120 + 1;
    expectSameSamples(
      line.profile,
      120,
      edited.profile,
      edited.profile.positions.length - tail,
      tail,
    );
    // Not vacuous: the stretch between did change, and is longer.
    expect(edited.profile.positions.length).toBeGreaterThan(line.profile.positions.length);
  });

  it('works out the distance from the changed stretch only', () => {
    const line = lineOf(savedRoute());
    const edited = detour(line, 50, 120);
    const resolution = line.profile.resolution;
    const start = line.profile.positions[50]!;
    const end = line.profile.positions[120]!;
    const out = geographicPosition(
      degreesLatitude((start.latitude + end.latitude) / 2),
      degreesLongitude(start.longitude + 300 / 111_178),
    );
    const stretch = distanceBetween(start, out) + distanceBetween(out, end);
    const kept = 50 * resolution + (lastSample(line) - 120) * resolution;

    expect(edited.profile.totalDistance).toBeCloseTo(kept + stretch, 6);
    // The detour adds what it adds and nothing else: the old stretch was 70 samples long.
    expect(edited.profile.totalDistance - line.profile.totalDistance).toBeCloseTo(
      stretch - 70 * resolution,
      6,
    );
  });

  it('slopes the stretch’s heights evenly between its two ends with no instance', () => {
    const line = lineOf(savedRoute());
    const edited = replaceStretch(
      line,
      30,
      90,
      straightStretch(line.profile.positions[30]!, line.profile.positions[90]!, {
        from: heightAt(line, 30),
        to: heightAt(line, 90),
      }),
    );
    const low = line.profile.elevations[30]!;
    const high = line.profile.elevations[90]!;
    const inner = edited.profile.elevations.slice(31, 90);
    expect(inner.length).toBeGreaterThan(10);
    for (const height of inner) {
      expect(height).toBeGreaterThanOrEqual(Math.min(low, high) - 1e-9);
      expect(height).toBeLessThanOrEqual(Math.max(low, high) + 1e-9);
    }
    // Marked as not measured, and only there.
    expect(edited.ramped.slice(0, 31).some(Boolean)).toBe(false);
    expect(edited.ramped.slice(31, 90).every(Boolean)).toBe(true);
    expect(edited.ramped.slice(90).some(Boolean)).toBe(false);
    expect(rampedLength(edited)).toBeGreaterThan(0);
  });

  it('sums the climb again over the whole edited line', () => {
    const line = lineOf(savedRoute());
    // Flatten the climb: a straight stretch from the start to the high point's far side.
    const peak = line.profile.elevations.indexOf(
      Math.max(...line.profile.elevations) as (typeof line.profile.elevations)[number],
    );
    const edited = replaceStretch(
      line,
      0,
      peak + 20,
      straightStretch(line.profile.positions[0]!, line.profile.positions[peak + 20]!, {
        from: heightAt(line, 0),
        to: heightAt(line, peak + 20),
      }),
    );
    expect(line.profile.totalAscent).toBeGreaterThan(35);
    expect(edited.profile.totalAscent).toBeLessThan(line.profile.totalAscent);
    expect(edited.profile.totalAscent).toBeGreaterThan(0);
  });

  it('refuses a stretch that does not start before it ends', () => {
    const line = lineOf(savedRoute());
    const place = line.profile.positions[40]!;
    expect(() => replaceStretch(line, 40, 40, straightStretch(place, place, {}))).toThrow(
      RouteError,
    );
    expect(() => replaceStretch(line, 80, 40, straightStretch(place, place, {}))).toThrow(
      RouteError,
    );
    expect(() =>
      replaceStretch(line, 0, lastSample(line) + 1, straightStretch(place, place, {})),
    ).toThrow(RouteError);
  });
});

describe('a new stretch under a metre long', () => {
  const NEW_PART = 'the new part is less than a metre long, which is too short to follow';
  const WHOLE_ROUTE = 'this route is less than a metre long, which is too short to follow';
  /** 2 km out and the same back, so every place but the turn is on it twice. */
  const thereAndBack = outAndBack(lineOf(savedRoute()));
  const end = lastSample(thereAndBack);

  /** Replace `from` to `to` with a straight stretch `length` metres long. */
  function shortened(
    line: EditedLine,
    from: number | 'new-start',
    to: number | 'new-end',
    length: number,
  ): EditedLine {
    const flat = altitudeMetres(100);
    const stretch = straightStretch(at(0, 0), at(length, 0), { from: flat, to: flat });
    return replaceStretch(line, from, to, stretch);
  }

  it.each([
    ['in the middle', 40, end - 40],
    ['at a new start', 'new-start', 40],
    ['at a new end', 40, 'new-end'],
  ] as const)('is what is refused on a longer route: %s', (_where, from, to) => {
    for (const length of [0, 0.9]) {
      expect(() => shortened(thereAndBack, from, to, length)).toThrow(
        expect.objectContaining({ name: 'RouteError', code: 'no-distance', message: NEW_PART }),
      );
    }
    expect(() => shortened(thereAndBack, from, to, 1.1)).not.toThrow();
  });

  it.each([
    ['drawn again from end to end', 0, end],
    ['given a new start where it ends', 'new-start', end],
    ['given a new end where it starts', 0, 'new-end'],
  ] as const)('is the whole route, and is refused as one: %s', (_how, from, to) => {
    expect(() => shortened(thereAndBack, from, to, 0.9)).toThrow(
      expect.objectContaining({ name: 'RouteError', code: 'no-distance', message: WHOLE_ROUTE }),
    );
  });

  it('is told from a whole route by the length of the two together', () => {
    // 0.5 m, as a route could be saved once: kept whole, and given a new end.
    const line = lineOf(
      savedRoute({
        profile: {
          ...savedProfile(),
          resolution: metres(0.5),
          totalDistance: metres(0.5),
          elevations: [altitudeMetres(100), altitudeMetres(100)],
          grades: [gradePercent(0), gradePercent(0)],
          positions: [at(0, 0), at(0.5, 0)],
        },
      }),
    );
    expect(() => shortened(line, 1, 'new-end', 0.4)).toThrow(WHOLE_ROUTE);
    expect(() => shortened(line, 1, 'new-end', 0.7)).toThrow(NEW_PART);
  });
});

/**
 * The most a sample of a straight line is out from where `index * resolution`
 * puts it, in metres.
 */
function worstDrift({ profile }: EditedLine): number {
  const start = profile.positions[0]!;
  return Math.max(
    ...profile.positions.map((position, index) =>
      Math.abs(distanceBetween(start, position) - index * profile.resolution),
    ),
  );
}

describe('how far out a distance along an edited line can be', () => {
  it.each([
    ['more than half a sample, where it is shorter than that', 1.1, 0.8, 1],
    ['up to half a sample, just under one and a half', 14.9, 0.4, 0.5],
    ['up to half a sample, just over one and a half', 15.1, 0.4, 0.5],
  ])('a new end puts it out by %s', (_what, further, least, most) => {
    const line = lineOf(savedRoute());
    const last = lastSample(line);
    const edited = replaceStretch(
      line,
      last,
      'new-end',
      straightStretch(line.profile.positions[last]!, at(2_000 + further, 0), {
        from: heightAt(line, last),
      }),
    );
    const drift = worstDrift(edited) / edited.profile.resolution;
    expect(drift).toBeGreaterThan(least);
    expect(drift).toBeLessThan(most);
  });
});

describe('a route spaced under a metre, saved before a line that short was refused', () => {
  /** `count` samples due north, `spacing` metres apart, climbing 1 in 10. */
  function finelySpaced(count: number, spacing: number): EditedLine {
    const total = (count - 1) * spacing;
    const each = <T>(of: (index: number) => T): T[] =>
      Array.from({ length: count }, (_, index) => of(index));
    return lineOf(
      savedRoute({
        profile: {
          loop: false,
          resolution: metres(spacing),
          totalDistance: metres(total),
          totalAscent: metres(0),
          totalDescent: metres(0),
          elevations: each((index) => altitudeMetres(100 + index * spacing * 0.1)),
          grades: each((index) => gradePercent(10 + index / count)),
          positions: each((index) => at(index * spacing, 0)),
        },
      }),
    );
  }

  it.each([0.5, 0.01, 1e-9, 0])(
    'is given a new end 500 m on, spaced as any route is: its own spacing %s m',
    (spacing) => {
      const line = finelySpaced(2, spacing);
      for (const join of [0, 1]) {
        const from = line.profile.positions[join]!;
        const edited = replaceStretch(
          line,
          join,
          'new-end',
          straightStretch(from, at(500, 0), { from: heightAt(line, join) }),
        );
        expect(edited.profile.positions).toHaveLength(51 + join);
        expectSameSamples(line.profile, 0, edited.profile, 0, join + 1);
        expect(edited.profile.totalDistance).toBeCloseTo(500, 0);
      }
    },
  );

  it('is given a new start', () => {
    const line = finelySpaced(2, 0.01);
    const edited = replaceStretch(
      line,
      'new-start',
      0,
      straightStretch(at(-500, 0), line.profile.positions[0]!, { to: heightAt(line, 0) }),
    );
    expect(edited.profile.positions).toHaveLength(52);
    expectSameSamples(line.profile, 0, edited.profile, 50, 2);
  });

  it('keeps its samples at the new spacing, so a distance along it is still where it says', () => {
    // 400 m at 1 cm: one of those lines, lengthened when its spacing was kept.
    const line = finelySpaced(40_001, 0.01);
    const from = 10_000;
    const to = 30_000;
    const edited = replaceStretch(
      line,
      from,
      to,
      straightStretch(line.profile.positions[from]!, line.profile.positions[to]!, {
        from: heightAt(line, from),
        to: heightAt(line, to),
      }),
    );
    expect(edited.profile.positions).toHaveLength(41);
    expect(edited.ramped).toHaveLength(41);
    expect(edited.ramped.filter(Boolean)).toHaveLength(19);
    expect(edited.profile.resolution).toBeCloseTo(PROFILE_RESOLUTION_METRES, 2);
    for (let index = 0; index <= 40; index += 1) {
      const along = distanceBetween(line.profile.positions[0]!, edited.profile.positions[index]!);
      expect(Math.abs(along - index * edited.profile.resolution)).toBeLessThan(0.1);
      // A kept sample is the line's own, height and gradient with it.
      if (index <= 10 || index >= 30) {
        expectSameSamples(line.profile, index * 1_000, edited.profile, index, 1);
      }
    }
  });

  it('keeps the two ends of what is kept where the spacing does not land on them', () => {
    const line = finelySpaced(2_501, 0.01);
    const edited = replaceStretch(line, 1_205, 1_210, {
      points: [
        { position: line.profile.positions[1_205]!, elevation: altitudeMetres(100) },
        { position: at(12, 30), elevation: undefined },
        { position: line.profile.positions[1_210]!, elevation: altitudeMetres(100) },
      ],
      measured: false,
    });
    const kept = (index: number, sampleOfLine: number): void => {
      expectSameSamples(line.profile, sampleOfLine, edited.profile, index, 1);
    };
    kept(0, 0);
    kept(1, 205);
    kept(2, 1_205);
    // 60 m of detour is five samples between its ends.
    kept(8, 1_210);
    kept(9, 2_210);
    kept(10, 2_500);
    expect(edited.profile.positions).toHaveLength(11);
  });

  it.each([
    // 1 cm, a 1.5 m stretch, then the rest: two pieces under a sample, together.
    ['a short piece and a short stretch at its start', 0.01, 100_001, 1, 151, 1.5],
    ['a short stretch and a short piece at its end', 0.01, 100_001, 99_849, 99_999, 1.5],
    ['a stretch of a sample and a half, beside a short piece', 0.01, 100_001, 1, 1_511, 1.25],
    // 0.95 m does not go into 10 m: every 11th sample is 10.45 m on.
    ['10 km of it, and 10 km more', 0.95, 10_527, 5_263, 'new-end', 0],
  ] as const)(
    'puts a distance along it out by less than two samples: %s',
    (_what, spacing, count, from, to, atLeast) => {
      const line = finelySpaced(count, spacing);
      const start = line.profile.positions[from]!;
      const end = to === 'new-end' ? at(15_000, 0) : line.profile.positions[to]!;
      const edited = replaceStretch(
        line,
        from,
        to,
        straightStretch(start, end, { from: heightAt(line, from) }),
      );
      const drift = worstDrift(edited) / edited.profile.resolution;
      expect(drift).toBeLessThan(2);
      // The bound is the real one: it is come near, not merely kept under.
      expect(drift).toBeGreaterThan(atLeast);
    },
  );

  it('may be a route barely over a metre long, once it is edited', () => {
    const line = lineOf(
      savedRoute({
        profile: routeProfile([
          { position: at(0, 0), elevation: altitudeMetres(100) },
          { position: at(1.002, 0), elevation: altitudeMetres(100) },
        ]),
      }),
    );
    const longer = replaceStretch(
      line,
      1,
      'new-end',
      straightStretch(line.profile.positions[1]!, at(2.6, 0), { from: heightAt(line, 1) }),
    );
    expect(longer.profile.resolution).toBeCloseTo(0.867, 2);
    const again = replaceStretch(
      longer,
      lastSample(longer),
      'new-end',
      straightStretch(longer.profile.positions[lastSample(longer)]!, at(500, 0), {
        from: heightAt(longer, lastSample(longer)),
      }),
    );
    expect(again.profile.resolution).toBeGreaterThan(9);
  });

  it('leaves the spacing of a route of a metre or more alone, and every sample of it', () => {
    const line = finelySpaced(101, 1);
    const edited = detour(line, 20, 40);
    expectSameSamples(line.profile, 0, edited.profile, 0, 21);
    expectSameSamples(line.profile, 40, edited.profile, edited.profile.positions.length - 61, 61);
    expect(edited.profile.resolution).toBeCloseTo(1, 1);
  });
});

describe('changing the start or the end', () => {
  it('starts at the new place and keeps every sample from where it joins', () => {
    const line = lineOf(savedRoute());
    const start = at(100, -400);
    const edited = replaceStretch(
      line,
      'new-start',
      30,
      straightStretch(start, line.profile.positions[30]!, { to: heightAt(line, 30) }),
    );
    // A new place, not a kept sample: the same value, from the stretch's own profile.
    expect(edited.profile.positions[0]).toEqual(start);
    const tail = lastSample(line) - 30 + 1;
    expectSameSamples(
      line.profile,
      30,
      edited.profile,
      edited.profile.positions.length - tail,
      tail,
    );
    expect(edited.profile.loop).toBe(false);
  });

  it('ends at the new place and keeps every sample up to where it joins', () => {
    const line = lineOf(savedRoute());
    const end = at(1_700, 500);
    const edited = replaceStretch(
      line,
      150,
      'new-end',
      straightStretch(line.profile.positions[150]!, end, { from: heightAt(line, 150) }),
    );
    expectSameSamples(line.profile, 0, edited.profile, 0, 151);
    expect(distanceBetween(edited.profile.positions.at(-1)!, end)).toBeLessThan(0.01);
  });
});

describe('reverse, out and back, and return to start', () => {
  it('reverses every sample in place, turns each gradient and swaps the climb and descent', () => {
    const line = lineOf(savedRoute());
    const reversed = reverseLine(line);
    const last = lastSample(line);
    for (let index = 0; index <= last; index += 1) {
      expect(reversed.profile.positions[index]).toBe(line.profile.positions[last - index]);
      expect(reversed.profile.elevations[index]).toBe(line.profile.elevations[last - index]);
      expect(reversed.profile.grades[index]).toBe(0 - line.profile.grades[last - index]!);
    }
    expect(reversed.profile.totalAscent).toBe(line.profile.totalDescent);
    expect(reversed.profile.totalDescent).toBe(line.profile.totalAscent);
    expect(reverseLine(reversed)).toEqual(line);
  });

  it('goes out and back: twice the length, back at the start, the way out kept', () => {
    const line = lineOf(savedRoute());
    const there = outAndBack(line);
    expect(there.profile.totalDistance).toBeCloseTo(line.profile.totalDistance * 2, 6);
    expect(there.profile.positions.at(-1)).toBe(line.profile.positions[0]);
    expectSameSamples(line.profile, 0, there.profile, 0, line.profile.positions.length);
    expect(there.profile.totalAscent).toBeCloseTo(
      line.profile.totalAscent + line.profile.totalDescent,
      6,
    );
    expect(there.profile.loop).toBe(false);
  });

  it('returns to its start and is then a loop, with the way out kept', () => {
    const line = lineOf(savedRoute());
    expect(canReturnToStart(line)).toBe(true);
    const last = lastSample(line);
    const back = returnToStart(
      line,
      straightStretch(line.profile.positions[last]!, line.profile.positions[0]!, {
        from: heightAt(line, last),
        to: heightAt(line, 0),
      }),
    );
    expect(back.profile.loop).toBe(true);
    expect(
      distanceBetween(back.profile.positions[0]!, back.profile.positions.at(-1)!),
    ).toBeLessThanOrEqual(LOOP_CLOSURE_METRES);
    expectSameSamples(line.profile, 0, back.profile, 0, last + 1);
    expect(canReturnToStart(back)).toBe(false);
    expect(returnToStart(back, straightStretch(at(0, 0), at(0, 0), {}))).toBe(back);
  });

  it('returns to its start with no step in the gradient at the wrap (#440)', () => {
    const line = lineOf(savedRoute());
    const last = lastSample(line);
    const back = returnToStart(
      line,
      straightStretch(line.profile.positions[last]!, line.profile.positions[0]!, {
        from: heightAt(line, last),
        to: heightAt(line, 0),
      }),
    );
    // The last sample of a loop is its first: it takes the first's slope.
    expect(back.profile.grades.at(-1)).toBe(back.profile.grades[0]);
    expect(back.profile.grades.at(-1)).not.toBe(line.profile.grades.at(-1));
  });
});

describe('undo and redo through an edit', () => {
  it('walks back through every change to the saved line, and forward again', () => {
    const line = lineOf(savedRoute());
    let history = newHistory(line);
    const steps = [
      (current: EditedLine) => detour(current, 20, 60),
      reverseLine,
      outAndBack,
      (current: EditedLine) => detour(current, 100, 180),
    ];
    for (const step of steps) history = record(history, step(history.present));
    const finished = history.present;
    for (let count = 0; count < steps.length; count += 1) history = undo(history);
    expect(history.present).toBe(line);
    for (let count = 0; count < steps.length; count += 1) history = redo(history);
    expect(history.present).toBe(finished);
  });
});

describe('picking a place on the line', () => {
  it('turns a distance into the nearest sample, clamped to the route', () => {
    const line = lineOf(savedRoute());
    const resolution = line.profile.resolution;
    expect(sampleAt(line, 500)).toBe(Math.round(500 / resolution));
    expect(sampleAt(line, -20)).toBe(0);
    expect(sampleAt(line, 1e9)).toBe(lastSample(line));
  });

  it('turns a tap beside the line into the sample nearest it', () => {
    const line = lineOf(savedRoute());
    // 30 m east of sample 70.
    const beside = at(70 * line.profile.resolution, 30);
    expect(Math.abs(nearestSample(line, beside) - 70)).toBeLessThanOrEqual(1);
  });
});

describe('drawing a stretch', () => {
  it('is a straight line with no routing service, its heights not measured', async () => {
    const stretch = await drawStretch(
      at(0, 0),
      at(500, 0),
      { from: altitudeMetres(100), to: altitudeMetres(110) },
      undefined,
      RIDING_DEFAULTS,
    );
    expect(stretch.points).toHaveLength(2);
    expect(stretch.measured).toBe(false);
  });

  it('is the straight line when the engine falls back on one, and is not refused (#2734)', async () => {
    const provider = scriptedProvider();
    provider.failNextRoute(new FreehandFallback('This leg is outside the road map.'));
    const stretch = await drawStretch(
      at(0, 0),
      at(500, 0),
      { from: altitudeMetres(100), to: altitudeMetres(110) },
      provider,
      RIDING_DEFAULTS,
    );
    expect(stretch.points).toHaveLength(2);
    expect(stretch.measured).toBe(false);
    // Any other refusal still refuses the stretch, and the screen says why.
    provider.failNextRoute(new RoutingError('no-route', 'No road.'));
    await expect(
      drawStretch(at(0, 0), at(500, 0), {}, provider, RIDING_DEFAULTS),
    ).rejects.toMatchObject({ code: 'no-route' });
  });

  it('follows the roads and measures its heights with one, keeping the ends’ heights', async () => {
    const provider = scriptedProvider({ vertices: 12, heights: [200] });
    const stretch = await drawStretch(
      at(0, 0),
      at(500, 0),
      { from: altitudeMetres(100), to: altitudeMetres(110) },
      provider,
      RIDING_DEFAULTS,
    );
    expect(provider.routeCalls).toHaveLength(1);
    expect(provider.heightCalls).toHaveLength(1);
    expect(stretch.measured).toBe(true);
    expect(stretch.points.length).toBeGreaterThan(2);
    expect(stretch.points[0]!.elevation).toBe(100);
    expect(stretch.points.at(-1)!.elevation).toBe(110);
    expect(stretch.points[1]!.elevation).toBe(200);
  });

  it('with no routing service and the terrain to read, is the straight line with the ground’s heights (#2013)', async () => {
    const asked: number[] = [];
    const terrain = {
      interval: metres(15),
      heights: ({ shape, interval }: { shape: readonly unknown[]; interval: number }) => {
        asked.push(interval);
        return Promise.resolve({
          source: { name: 'fixture terrain', resolution: metres(15) },
          samples: shape.map((_, index) => ({
            along: metres(index * interval),
            elevation: altitudeMetres(200 + index),
          })),
        });
      },
    };
    const stretch = await drawStretch(
      at(0, 0),
      at(500, 0),
      { from: altitudeMetres(100), to: altitudeMetres(110) },
      undefined,
      RIDING_DEFAULTS,
      terrain,
    );
    // Asked once, at the terrain's own spacing, not the engine's 30 m.
    expect(asked).toStrictEqual([15]);
    expect(stretch.measured).toBe(true);
    // 500 m at 15 m: the ends, and the samples between them.
    expect(stretch.points.length).toBeGreaterThan(30);
    expect(stretch.points[0]!.elevation).toBe(100);
    expect(stretch.points[1]!.elevation).toBe(201);
    expect(stretch.points.at(-1)!.elevation).toBe(110);
  });

  it('falls back to the even slope when the terrain cannot be read', async () => {
    const terrain = {
      interval: metres(15),
      heights: () => Promise.reject(new RoutingError('unavailable', 'Elevation is unavailable.')),
    };
    const stretch = await drawStretch(
      at(0, 0),
      at(500, 0),
      { from: altitudeMetres(100), to: altitudeMetres(110) },
      undefined,
      RIDING_DEFAULTS,
      terrain,
    );
    expect(stretch.measured).toBe(false);
    expect(stretch.points).toHaveLength(2);
  });

  it('passes the routing service’s refusal on, so nothing is changed', async () => {
    const provider = scriptedProvider();
    provider.failNextRoute(new RoutingError('no-route', 'No path between these two points.', 0));
    await expect(
      drawStretch(at(0, 0), at(500, 0), {}, provider, RIDING_DEFAULTS),
    ).rejects.toBeInstanceOf(RoutingError);
  });
});

describe('saving an edit', () => {
  it('as a new route: private, the original’s owner, and the ramped stretch counted as missing', () => {
    const original = savedRoute({
      visibility: 'public',
      elevation: {
        dataset: GLO30.name,
        resolution: GLO30.resolution,
        interval: metres(30),
        missing: metres(0),
      },
    });
    const edited = detour(lineOf(original), 50, 120);
    const outcome = routeFromEdit(original, edited, {
      id: routeId('route-new'),
      name: '  Saturday, the long way  ',
      now: NOW,
    });
    if (outcome.status !== 'saved') throw new Error(outcome.refusal.message);
    expect(outcome.record.visibility).toBe('private');
    expect(outcome.record.createdBy).toBe(OWNER);
    expect(outcome.record.name).toBe('Saturday, the long way');
    expect(outcome.record.profile).toBe(edited.profile);
    expect(outcome.record.elevation?.missing).toBeCloseTo(rampedLength(edited), 6);
    expect(outcome.record.elevation?.dataset).toBe(GLO30.name);
  });

  it('over the original twice: the ramped stretch is counted once, against the route as first opened', async () => {
    const opened = savedRoute({
      elevation: {
        dataset: GLO30.name,
        resolution: GLO30.resolution,
        interval: metres(30),
        missing: metres(100),
      },
    });
    const edited = detour(lineOf(opened), 50, 120);
    const first = await replaceRouteLine(opened, edited, SAVED_AT, NOW, [], opened, KEY);
    if (first.status !== 'saved') throw new Error(first.refusal.message);
    const second = await replaceRouteLine(
      first.record,
      edited,
      first.record.updatedAt,
      NOW,
      [],
      opened,
      KEY,
    );
    if (second.status !== 'saved') throw new Error(second.refusal.message);
    expect(second.record.elevation?.missing).toBeCloseTo(100 + rampedLength(edited), 6);
    expect(second.record.elevation?.missing).toBe(first.record.elevation?.missing);
  });

  it('as a new route from an import: claims no dataset', () => {
    const original = savedRoute();
    const outcome = routeFromEdit(original, detour(lineOf(original), 50, 120), {
      id: routeId('route-new'),
      name: 'Saturday again',
      now: NOW,
    });
    if (outcome.status !== 'saved') throw new Error(outcome.refusal.message);
    expect('elevation' in outcome.record).toBe(false);
  });

  it('refuses a new route with no name', () => {
    const original = savedRoute();
    const outcome = routeFromEdit(original, lineOf(original), {
      id: routeId('route-new'),
      name: '   ',
      now: NOW,
    });
    expect(outcome.status === 'refused' && outcome.refusal.code).toBe('name-required');
  });

  it('over the original: the new line, the same id, a new updatedAt', async () => {
    const stored = savedRoute();
    const edited = detour(lineOf(stored), 50, 120);
    const outcome = await replaceRouteLine(stored, edited, SAVED_AT, NOW);
    if (outcome.status !== 'saved') throw new Error(outcome.refusal.message);
    expect(outcome.record.id).toBe(stored.id);
    expect(outcome.record.name).toBe(stored.name);
    expect(outcome.record.profile).toBe(edited.profile);
    expect(outcome.record.updatedAt).toBe(NOW);
  });

  it('over the original: drops the best lap, a lap of the old line — #2319', async () => {
    const stored = { ...savedRoute(), bestLap: seconds(287) };
    const outcome = await replaceRouteLine(stored, detour(lineOf(stored), 50, 120), SAVED_AT, NOW);
    if (outcome.status !== 'saved') throw new Error(outcome.refusal.message);
    expect(outcome.record.bestLap).toBeUndefined();
    expect(outcome.record.name).toBe(stored.name);
  });

  it('over the original: refused when it was changed somewhere else', async () => {
    const stored = savedRoute({ updatedAt: unixSeconds(SAVED_AT + 60) });
    const outcome = await replaceRouteLine(stored, lineOf(stored), SAVED_AT, NOW);
    expect(outcome.status === 'refused' && outcome.refusal.code).toBe('edited-elsewhere');
  });

  it('over a shared route: refused when its new start lies in a privacy zone', async () => {
    const stored = savedRoute({ visibility: 'public' });
    const home = at(150, -2_000);
    const zone: PrivacyZoneRecord = {
      id: privacyZoneId('zone-home'),
      athleteId: OWNER,
      centre: home,
      radius: metres(200),
      label: 'Home',
      createdAt: SAVED_AT,
    };
    const line = lineOf(stored);
    const moved = replaceStretch(
      line,
      'new-start',
      30,
      straightStretch(home, line.profile.positions[30]!, { to: heightAt(line, 30) }),
    );
    const outcome = await replaceRouteLine(stored, moved, SAVED_AT, NOW, [zone], stored, KEY);
    expect(outcome.status === 'refused' && outcome.refusal.code).toBe('cannot-be-shared');
    // The same line over a private route is the rider's own business.
    const mine = await replaceRouteLine(
      { ...stored, visibility: 'private' },
      moved,
      SAVED_AT,
      NOW,
      [zone],
      { ...stored, visibility: 'private' },
      KEY,
    );
    expect(mine.status).toBe('saved');
  });
});
