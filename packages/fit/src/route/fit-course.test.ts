// SPDX-License-Identifier: Apache-2.0

/**
 * `encodeFitRoute`'s rules — #2738. The round trip of the committed synthetic
 * course is `tools/route-fixtures/fit-course.test.ts`; these routes are inline
 * because each is a shape rather than a route.
 */

import { describe, expect, it } from 'vitest';

import {
  altitudeMetres,
  degreesLatitude,
  degreesLongitude,
  geographicPosition,
  routeProfile,
  type GeographicPosition,
} from '@onyourleft/domain';

import { decodeFitActivity } from '../decode';
import { readFitContainer } from '../decode/container';
import { FitDecodeError } from '../decode/errors';
import { FIELD, GLOBAL_MESSAGE } from '../decode/profile';
import { COURSE_POINT_LIMIT, type ExportableRoute } from './course';
import type { RouteCoursePoint } from './course-point';
import { encodeFitRoute } from './fit-course';
import { decodeFitRoute } from './fit-route';

function at(index: number): GeographicPosition {
  return geographicPosition(degreesLatitude(0.3), degreesLongitude(0.3 + index * 0.0003));
}

function route(count: number, elevation = (index: number) => 10 + index): ExportableRoute {
  const points = Array.from({ length: count }, (_, index) => ({
    position: at(index),
    elevation: altitudeMetres(elevation(index)),
  }));
  return { name: 'Line', profile: routeProfile(points) };
}

function points(count: number): RouteCoursePoint[] {
  return Array.from({ length: count }, (_, index) => ({
    name: `P${String(index)}`,
    kind: 'generic' as const,
    position: at(index % 50),
  }));
}

function refusal(bytes: Uint8Array): unknown {
  try {
    decodeFitRoute(bytes);
  } catch (error) {
    return error;
  }
  return undefined;
}

describe('the file is checked end to end', () => {
  it('a single flipped byte anywhere in the file is refused by the decoder', () => {
    const { bytes } = encodeFitRoute({ ...route(40), coursePoints: points(3) });
    expect(decodeFitRoute(bytes).coursePoints).toHaveLength(3);
    const accepted: number[] = [];
    for (let offset = 0; offset < bytes.length; offset += 1) {
      const damaged = Uint8Array.from(bytes);
      damaged[offset] = (damaged[offset] ?? 0) ^ 0x5a;
      if (!(refusal(damaged) instanceof FitDecodeError)) accepted.push(offset);
    }
    expect(accepted).toEqual([]);
  });

  it('a flip in the header is refused by the header checks, one in the data by the file CRC', () => {
    const { bytes } = encodeFitRoute(route(40));
    const header = Uint8Array.from(bytes);
    header[4] = (header[4] ?? 0) ^ 0x01; // the declared data size
    expect((refusal(header) as FitDecodeError).code).toBe('bad-header-crc');
    const size = Uint8Array.from(bytes);
    size[0] = 11; // a header size no header can have
    expect((refusal(size) as FitDecodeError).code).toBe('bad-header-size');
    const data = Uint8Array.from(bytes);
    data[40] = (data[40] ?? 0) ^ 0x01;
    expect((refusal(data) as FitDecodeError).code).toBe('bad-file-crc');
  });

  it('is a course file, for a cyclist', () => {
    const { messages } = readFitContainer(encodeFitRoute(route(10)).bytes);
    const fileId = messages.find(
      (message) => message.globalMessageNumber === GLOBAL_MESSAGE.fileId,
    );
    const course = messages.find(
      (message) => message.globalMessageNumber === GLOBAL_MESSAGE.course,
    );
    expect(fileId?.fields.find((field) => field.number === FIELD.fileId.type)?.numeric).toBe(6);
    expect(course?.fields.find((field) => field.number === FIELD.course.sport)?.numeric).toBe(2);
  });
});

describe('the course point cap', () => {
  it(`keeps the first ${String(COURSE_POINT_LIMIT)} in route order and drops the rest, with a fault`, () => {
    const many = points(COURSE_POINT_LIMIT + 5);
    const { bytes, faults } = encodeFitRoute({ ...route(60), coursePoints: many });
    const kept = decodeFitRoute(bytes).coursePoints.map((point) => point.name);
    expect(kept).toEqual(many.slice(0, COURSE_POINT_LIMIT).map((point) => point.name));
    expect(kept).not.toContain(`P${String(COURSE_POINT_LIMIT)}`);
    const fault = faults.find((candidate) => candidate.code === 'course-points-truncated');
    expect(fault?.message).toContain(`the last 5 were left out`);
  });

  it(`writes exactly ${String(COURSE_POINT_LIMIT)} with no fault`, () => {
    const { bytes, faults } = encodeFitRoute({
      ...route(60),
      coursePoints: points(COURSE_POINT_LIMIT),
    });
    expect(decodeFitRoute(bytes).coursePoints).toHaveLength(COURSE_POINT_LIMIT);
    expect(faults.map((fault) => fault.code)).not.toContain('course-points-truncated');
  });
});

/** Each `course_point`'s `distance`, in metres and file order, as a head unit reads it. */
function coursePointDistances(bytes: Uint8Array): number[] {
  return readFitContainer(bytes)
    .messages.filter((message) => message.globalMessageNumber === GLOBAL_MESSAGE.coursePoint)
    .map(
      (message) =>
        (message.fields.find((field) => field.number === FIELD.coursePoint.distance)?.numeric ??
          Number.NaN) / 100,
    );
}

/** A course point at `position`, for the shape tests below. */
function pointAt(name: string, position: GeographicPosition): RouteCoursePoint {
  return { name, kind: 'generic', position };
}

/** mulberry32, as `packages/fit/tools/fuzz/random.ts`: seeded, so a failure replays. */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 2 ** 32;
  };
}

describe('course point distances follow route order (#4118)', () => {
  it("gives a loop's Finish the route's whole length, not the 0 m of the Start it sits on", () => {
    // A square loop, 20 vertices a side, whose last point is its first.
    const corners = [
      [0, 1],
      [1, 0],
      [0, -1],
      [-1, 0],
    ] as const;
    const square: GeographicPosition[] = [];
    let north = 0;
    let east = 0;
    for (const [stepNorth, stepEast] of corners) {
      for (let step = 0; step < 20; step += 1) {
        square.push(
          geographicPosition(
            degreesLatitude(0.3 + north * 0.0003),
            degreesLongitude(0.3 + east * 0.0003),
          ),
        );
        north += stepNorth;
        east += stepEast;
      }
    }
    square.push(square[0] as GeographicPosition);
    const profile = routeProfile(
      square.map((position) => ({ position, elevation: altitudeMetres(10) })),
      { loop: true },
    );
    const distances = coursePointDistances(
      encodeFitRoute({
        name: 'Loop',
        profile,
        coursePoints: [
          pointAt('Start', square[0] as GeographicPosition),
          pointAt('Corner', square[20] as GeographicPosition),
          pointAt('Corner', square[40] as GeographicPosition),
          pointAt('Corner', square[60] as GeographicPosition),
          pointAt('Finish', square[80] as GeographicPosition),
        ],
      }).bytes,
    );
    expect(distances[0]).toBe(0);
    expect(Math.abs((distances[4] ?? 0) - profile.totalDistance)).toBeLessThan(0.01);
  });

  it('gives a point on the return leg of an out-and-back its return distance', () => {
    // Out along 30 vertices and back along the same ones.
    const out = Array.from({ length: 30 }, (_, index) => at(index));
    const there = [...out, ...out.slice(0, -1).reverse()];
    const profile = routeProfile(
      there.map((position) => ({ position, elevation: altitudeMetres(10) })),
    );
    const distances = coursePointDistances(
      encodeFitRoute({
        name: 'There and back',
        profile,
        coursePoints: [
          pointAt('Café', at(10)),
          pointAt('Turn', at(29)),
          pointAt('Café again', at(10)),
        ],
      }).bytes,
    );
    const outbound = distances[0] ?? Number.NaN;
    // The café is as far from the end on the way back as it is from the start on the way out.
    expect(
      Math.abs((distances[2] ?? Number.NaN) - (profile.totalDistance - outbound)),
    ).toBeLessThan(profile.resolution);
    expect(distances[2]).toBeGreaterThan(distances[1] ?? Number.POSITIVE_INFINITY);
  });

  it('keeps every later point on its own pass when one point sits nearer a later pass', () => {
    // An out-and-back whose return leg runs about 4 m to the side. The first
    // point sits a hair nearer the return leg than the outbound one; the rest
    // must not be dragged to the tail of the route after it.
    const out = Array.from({ length: 30 }, (_, index) => at(index));
    const back = out
      .slice(0, -1)
      .reverse()
      .map((position) =>
        geographicPosition(degreesLatitude(position.latitude + 0.000036), position.longitude),
      );
    const profile = routeProfile(
      [...out, ...back].map((position) => ({ position, elevation: altitudeMetres(10) })),
    );
    const nearer = geographicPosition(degreesLatitude(0.3 + 0.000022), at(10).longitude);
    const distances = coursePointDistances(
      encodeFitRoute({
        name: undefined,
        profile,
        coursePoints: [
          pointAt('Café', nearer),
          pointAt('Turn', at(29)),
          pointAt('Café again', back[back.length - 1 - 10] as GeographicPosition),
        ],
      }).bytes,
    );
    const [first, turn, last] = distances as [number, number, number];
    expect(first).toBeLessThan(profile.totalDistance / 2);
    expect(turn).toBeLessThan(profile.totalDistance * 0.6);
    expect(last).toBeGreaterThan(turn);
    expect(last).toBeLessThan(profile.totalDistance);
  });

  it("keeps a near-closed ring's Start at the start when the end sample is nearer it", () => {
    // A ring not marked as a loop, whose last sample stops 2 m short of the
    // first; the Start point sits nearer that last sample than the first.
    const corners = [
      [0, 1],
      [1, 0],
      [0, -1],
      [-1, 0],
    ] as const;
    const ring: GeographicPosition[] = [];
    let north = 0;
    let east = 0;
    for (const [stepNorth, stepEast] of corners) {
      for (let step = 0; step < 20; step += 1) {
        ring.push(
          geographicPosition(
            degreesLatitude(0.3 + north * 0.0003),
            degreesLongitude(0.3 + east * 0.0003),
          ),
        );
        north += stepNorth;
        east += stepEast;
      }
    }
    ring.push(geographicPosition(degreesLatitude(0.3 + 0.00002), degreesLongitude(0.3)));
    const profile = routeProfile(
      ring.map((position) => ({ position, elevation: altitudeMetres(10) })),
    );
    const start = geographicPosition(degreesLatitude(0.3 + 0.000015), degreesLongitude(0.3));
    const distances = coursePointDistances(
      encodeFitRoute({
        name: undefined,
        profile,
        coursePoints: [
          pointAt('Start', start),
          pointAt('Corner', ring[20] as GeographicPosition),
          pointAt('Corner', ring[40] as GeographicPosition),
          pointAt('Corner', ring[60] as GeographicPosition),
          pointAt('Finish', ring[80] as GeographicPosition),
        ],
      }).bytes,
    );
    expect(distances[0]).toBeLessThan(profile.resolution);
    expect(distances[1]).toBeGreaterThan(profile.resolution);
    expect(distances[4]).toBeGreaterThan(distances[3] ?? Number.POSITIVE_INFINITY);
    expect(distances[4]).toBeGreaterThan(profile.totalDistance - profile.resolution * 2);
  });

  it('never decreases in route order, on out-and-backs, loops and twice-round loops', () => {
    // Property: points taken at increasing distances along any route, of any
    // shape, read back with non-decreasing distances. Seeded so a failure replays.
    const failures: string[] = [];
    for (let seed = 1; seed <= 60; seed += 1) {
      const random = seeded(seed);
      // A random walk out, then a revisit: back the same way (out-and-back),
      // back to the start (a loop), or round it all once more.
      const walk: GeographicPosition[] = [];
      let latitude = 0.3;
      let longitude = 0.3;
      for (let step = 0; step < 15 + Math.floor(random() * 25); step += 1) {
        walk.push(geographicPosition(degreesLatitude(latitude), degreesLongitude(longitude)));
        latitude += (random() - 0.3) * 0.0006;
        longitude += (random() - 0.3) * 0.0006;
      }
      const shape = seed % 3;
      const path =
        shape === 0
          ? [...walk, ...walk.slice(0, -1).reverse()]
          : shape === 1
            ? [...walk, walk[0] as GeographicPosition]
            : [...walk, ...walk, walk[0] as GeographicPosition];
      const profile = routeProfile(
        path.map((position) => ({ position, elevation: altitudeMetres(10) })),
      );
      // Course points on the route itself, at sorted random grid samples.
      const samples = Array.from({ length: 2 + Math.floor(random() * 12) }, () =>
        Math.floor(random() * profile.positions.length),
      ).sort((left, right) => left - right);
      const distances = coursePointDistances(
        encodeFitRoute({
          name: undefined,
          profile,
          coursePoints: samples.map((sample, index) =>
            pointAt(`P${String(index)}`, profile.positions[sample] as GeographicPosition),
          ),
        }).bytes,
      );
      distances.forEach((distance, index) => {
        // Each distance is a grid sample at the point's own place, not merely a
        // non-decreasing number: collapsing every point to the tail would pass
        // the ordering check.
        const sampleAt = profile.positions[Math.round(distance / profile.resolution)];
        const wanted = profile.positions[samples[index] as number] as GeographicPosition;
        if (
          sampleAt === undefined ||
          Math.abs(sampleAt.latitude - wanted.latitude) > 1e-9 ||
          Math.abs(sampleAt.longitude - wanted.longitude) > 1e-9
        ) {
          failures.push(`seed ${String(seed)}: point ${String(index)} is not at its own place`);
        }
        if (index > 0 && distance < (distances[index - 1] ?? 0)) {
          failures.push(`seed ${String(seed)}: point ${String(index)} went back along the route`);
        }
      });
    }
    expect(failures).toEqual([]);
  });
});

describe('what the file carries', () => {
  it('places each course point at the distance of the grid sample nearest it', () => {
    const line = route(40);
    const { bytes } = encodeFitRoute({
      ...line,
      coursePoints: [
        { name: 'Start', kind: 'generic', position: at(0) },
        { name: 'End', kind: 'generic', position: at(39) },
      ],
    });
    const distances = coursePointDistances(bytes);
    expect(distances[0]).toBe(0);
    expect(Math.abs((distances[1] ?? 0) - line.profile.totalDistance)).toBeLessThan(0.01);
  });

  it('writes no name for a route that has none, rather than an invented one', () => {
    expect(decodeFitRoute(encodeFitRoute({ ...route(10), name: undefined }).bytes).name).toBe(
      undefined,
    );
  });

  it('writes a height FIT cannot hold as a gap rather than failing the export', () => {
    // 13 km is past FIT's uint16 altitude, which tops out near 12.6 km.
    const { bytes } = encodeFitRoute(route(10, () => 13_000));
    const records = decodeFitActivity(bytes).activity.records;
    expect(records.length).toBeGreaterThan(0);
    expect(records.every((record) => record.altitude === undefined)).toBe(true);
  });

  it('says what it could not carry: gradient always, attribution unless none was asked for', () => {
    expect(encodeFitRoute(route(10)).faults.map((fault) => fault.code)).toEqual([
      'fit-gradient-is-not-written',
      'fit-attribution-has-no-field',
    ]);
    expect(
      encodeFitRoute(route(10), { attribution: null }).faults.map((fault) => fault.code),
    ).toEqual(['fit-gradient-is-not-written']);
  });
});
