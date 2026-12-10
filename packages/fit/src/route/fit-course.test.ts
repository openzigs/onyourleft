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
    const distances = readFitContainer(bytes)
      .messages.filter((message) => message.globalMessageNumber === GLOBAL_MESSAGE.coursePoint)
      .map(
        (message) =>
          (message.fields.find((field) => field.number === FIELD.coursePoint.distance)?.numeric ??
            Number.NaN) / 100,
      );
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
