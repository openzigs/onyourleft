// SPDX-License-Identifier: Apache-2.0

/**
 * #2738's round trip, against the committed `synthetic-course.tcx`.
 *
 * > A synthetic route encodes to FIT and decodes back through the project's
 * > own FIT decoder with the same point count, distances within 1 m and the
 * > same course points in order.
 *
 * Two of this package's decoders read the file back: `decodeFitActivity`, for
 * every record as written (position and distance), and `decodeFitRoute`, for
 * the route a rider re-importing the file would get. Neither is the encoder's
 * own bookkeeping.
 *
 * ⚠️ The decoders and the encoder are this package's on both ends, so they can
 * agree on a mistake (`course.test.ts` says the same of GPX and TCX). Whether a
 * real head unit loads the file is #138 and the device list (#733).
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import FitParser, { type ParsedFit } from 'fit-file-parser';
import { describe, expect, it } from 'vitest';

import { decodeFitActivity } from '../../src/decode';
import { encodeFitRoute } from '../../src/route/fit-course';
import { decodeFitRoute } from '../../src/route/fit-route';
import { decodeTcxRoute } from '../../src/route/tcx-route';
import {
  ROUTE_FIXTURES_DIRECTORY,
  SYNTHETIC_COURSE_NAME,
  SYNTHETIC_COURSE_POINTS,
} from './course-fixtures';

const source = decodeTcxRoute(
  readFileSync(join(ROUTE_FIXTURES_DIRECTORY, 'synthetic-course.tcx'), 'utf8'),
);
const route = { name: source.name, profile: source.profile, coursePoints: source.coursePoints };
const { bytes } = encodeFitRoute(route);
const activity = decodeFitActivity(bytes);
const readBack = decodeFitRoute(bytes);

/** A FIT position is a whole number of semicircles: 180 / 2^31 degrees, about 8.4 mm. */
const SEMICIRCLE_DEGREES = 180 / 2 ** 31;

describe('the synthetic course, exported as FIT and read back', () => {
  it('is the fixture it says it is: six course points on a route of several kilometres', () => {
    expect(source.name).toBe(SYNTHETIC_COURSE_NAME);
    expect(source.coursePoints).toHaveLength(SYNTHETIC_COURSE_POINTS.length);
    expect(source.profile.totalDistance).toBeGreaterThan(3000);
  });

  it('reads back with no fault from either decoder', () => {
    expect(activity.faults).toEqual([]);
    expect(readBack.faults).toEqual([]);
  });

  it('carries one record per profile sample: the same point count', () => {
    expect(activity.activity.records).toHaveLength(source.profile.positions.length);
    expect(readBack.profile.positions).toHaveLength(source.profile.positions.length);
  });

  it('puts every record where the profile put it, and at its distance within 1 m', () => {
    activity.activity.records.forEach((record, index) => {
      const expected = source.profile.positions[index];
      expect(record.position?.latitude).toBeCloseTo(expected?.latitude ?? Number.NaN, 7);
      expect(
        Math.abs((record.position?.latitude ?? 0) - (expected?.latitude ?? 0)),
      ).toBeLessThanOrEqual(SEMICIRCLE_DEGREES);
      expect(
        Math.abs((record.position?.longitude ?? 0) - (expected?.longitude ?? 0)),
      ).toBeLessThanOrEqual(SEMICIRCLE_DEGREES);
      expect(
        Math.abs((record.distance ?? Number.NaN) - index * source.profile.resolution),
      ).toBeLessThan(1);
    });
  });

  it('re-imports to a route of the same length within 1 m, and the same climb', () => {
    expect(Math.abs(readBack.profile.totalDistance - source.profile.totalDistance)).toBeLessThan(1);
    expect(Math.abs(readBack.profile.totalAscent - source.profile.totalAscent)).toBeLessThan(1);
  });

  it('keeps its name and the same course points, in order', () => {
    expect(readBack.name).toBe(SYNTHETIC_COURSE_NAME);
    expect(readBack.coursePoints.map((point) => [point.name, point.kind])).toEqual(
      source.coursePoints.map((point) => [point.name, point.kind]),
    );
    expect(readBack.coursePoints.map((point) => point.name)).toEqual(
      SYNTHETIC_COURSE_POINTS.map((point) => point.name),
    );
    readBack.coursePoints.forEach((point, index) => {
      const expected = source.coursePoints[index]?.position;
      expect(Math.abs(point.position.latitude - (expected?.latitude ?? 0))).toBeLessThanOrEqual(
        SEMICIRCLE_DEGREES,
      );
      expect(Math.abs(point.position.longitude - (expected?.longitude ?? 0))).toBeLessThanOrEqual(
        SEMICIRCLE_DEGREES,
      );
    });
  });
});

describe('the same file, read by a reader that is not this package', () => {
  /**
   * `fit-file-parser`, the MIT devDependency `third-party-acceptance.test.ts`
   * reads activities with (README §1). It has its own profile table, so it is
   * the one check here that does not share this package's numbers. `force:
   * false` makes it stop on a malformed file rather than salvage one.
   */
  let parsed: ParsedFit | undefined;
  let failure: string | undefined;
  new FitParser({ force: false, lengthUnit: 'm', mode: 'list' }).parse(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
    (error, data) => {
      failure = error;
      parsed = data;
    },
  );

  it('reads it as a cycling course with the route’s name, without an error', () => {
    expect(failure).toBeUndefined();
    expect(parsed?.file_ids?.[0]?.['type']).toBe('course');
    expect(parsed?.course?.['sport']).toBe('cycling');
    expect(parsed?.course?.['name']).toBe(SYNTHETIC_COURSE_NAME);
  });

  it('reads every record, and the course points in order with their kinds', () => {
    expect(parsed?.records).toHaveLength(source.profile.positions.length);
    expect(parsed?.course_points?.map((point) => [point['name'], point['type']])).toEqual([
      ['Start', 'generic'],
      ['Bear right', 'right'],
      ['Col', 'third_category'],
      ['Cafe', 'food'],
      ['Bear left', 'left'],
      ['Finish', 'sprint'],
    ]);
  });
});
