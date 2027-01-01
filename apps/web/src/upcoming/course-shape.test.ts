// SPDX-License-Identifier: AGPL-3.0-or-later

import { beforeAll, describe, expect, it } from 'vitest';

import { circuitRoute } from '../game/route-fixtures-testing';
import { northProfile } from '../rooms/rooms-testing';
import {
  bundledCourses,
  courseHills,
  courseOutline,
  HILL_SCALE_METRES,
  steepestPercent,
  type BundledCourse,
} from './course-shape';

let courses: ReadonlyMap<string, BundledCourse>;
beforeAll(async () => {
  courses = await bundledCourses();
});

const numbers = (path: string): number[] =>
  (path.match(/-?\d+(\.\d+)?/g) ?? []).map((each) => Number(each));
const heights = (top: string): number[] => numbers(top).filter((_each, index) => index % 2 === 1);

describe('the courses this app holds', () => {
  it('has each circuit and preset by the id an event names it with', () => {
    expect(courses.get('circuit:kestrel')?.name).toBe('Kestrel Loop');
    expect([...courses.keys()].some((id) => id.startsWith('preset:'))).toBe(true);
  });

  it('is the ones it could read, where a file does not come', async () => {
    const found = await bundledCourses({
      circuits: () => Promise.reject(new Error('no chunk')),
      presets: () => Promise.resolve([]),
    });
    expect(found.size).toBe(0);
  });
});

describe('a course from above', () => {
  it('lies across its box, whole, with no number that is not one', () => {
    for (const [id, { profile }] of courses) {
      const { width, height, line, gate } = courseOutline(profile);
      expect(width, id).toBeCloseTo(100);
      expect(height, id).toBeLessThanOrEqual(100);
      const points = numbers(line);
      expect(Math.min(...points), id).toBeGreaterThanOrEqual(0);
      expect(Math.max(...points), id).toBeLessThanOrEqual(100);
      expect(line + gate, id).not.toMatch(/NaN|Infinity/);
      expect(line.endsWith('Z'), id).toBe(profile.loop);
    }
  });

  it('turns a road due north to lie across', () => {
    expect(courseOutline(northProfile(2_000)).width).toBeCloseTo(100);
  });
});

describe('its hills', () => {
  it('are on one scale: a flat course is drawn flat beside a hilly one', () => {
    const rise = (id: string): number => {
      const drawn = heights(courseHills(courses.get(id)?.profile ?? northProfile(1_000)).top);
      return Math.max(...drawn) - Math.min(...drawn);
    };
    // 6 m against 39 m, as the two roads are.
    expect(rise('circuit:bellwether') / rise('circuit:fieldfare')).toBeCloseTo(6 / 39, 1);
  });

  it('stay in their box for the tallest mountain the app ships', () => {
    for (const [id, { profile }] of courses) {
      const { bands, top } = courseHills(profile);
      const drawn = heights(top);
      expect(Math.min(...drawn), id).toBeGreaterThanOrEqual(6);
      expect(Math.max(...drawn), id).toBeLessThanOrEqual(84);
      expect(bands.length, id).toBeGreaterThan(0);
    }
  });

  it('holds every circuit on that one scale', () => {
    for (const [id, { profile }] of courses) {
      if (!id.startsWith('circuit:')) continue;
      const own = profile.elevations as readonly number[];
      expect(Math.max(...own) - Math.min(...own), id).toBeLessThanOrEqual(HILL_SCALE_METRES);
    }
  });
});

describe('its steepest stretch', () => {
  it('is of a road that climbs 4 %, 4 %', () => {
    expect(steepestPercent(northProfile(2_000))).toBeCloseTo(4, 1);
  });

  it('counts a loop’s last stretch into its first, and a road’s end as its end', () => {
    const loop = circuitRoute(40, (along) => (along < 120 ? 10 - along / 12 : 0));
    expect(loop.loop).toBe(true);
    expect(steepestPercent(loop)).toBeGreaterThan(0);
    expect(steepestPercent({ ...loop, loop: false })).toBeLessThanOrEqual(steepestPercent(loop));
  });
});
