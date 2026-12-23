// SPDX-License-Identifier: Apache-2.0

/**
 * `decodeFitRoute`'s shapes — #2740. The committed course fixtures, valid and
 * damaged, are asserted in `tools/route-fixtures/course-fixtures.test.ts`;
 * these build their files inline with the package's own container writer,
 * because each is a shape rather than a route.
 */

import { describe, expect, it } from 'vitest';

import {
  altitudeMetres,
  degreesLatitude,
  degreesLatitudeToSemicircles,
  degreesLongitude,
  degreesLongitudeToSemicircles,
  metresToFitAltitude,
  RouteError,
} from '@onyourleft/domain';

import { FIT_HEADER_SIZE } from '../decode/container';
import { fitCrc16 } from '../decode/crc';
import { FitDecodeError } from '../decode/errors';
import { FIELD, GLOBAL_MESSAGE } from '../decode/profile';
import type { EncodeMessageShape, EncodeValue } from '../encode/container';
import { BASE_TYPE, FitContainerWriter, numericValue, textValue } from '../encode/container';
import { decodeFitRoute } from './fit-route';

const RECORD: EncodeMessageShape = {
  globalMessageNumber: GLOBAL_MESSAGE.record,
  fields: [
    { number: FIELD.record.positionLatitude, size: 4, baseType: BASE_TYPE.sint32 },
    { number: FIELD.record.positionLongitude, size: 4, baseType: BASE_TYPE.sint32 },
    { number: FIELD.record.altitude, size: 2, baseType: BASE_TYPE.uint16 },
  ],
};

const COURSE: EncodeMessageShape = {
  globalMessageNumber: GLOBAL_MESSAGE.course,
  fields: [{ number: FIELD.course.name, size: 16, baseType: BASE_TYPE.string }],
};

const COURSE_POINT: EncodeMessageShape = {
  globalMessageNumber: GLOBAL_MESSAGE.coursePoint,
  fields: [
    { number: FIELD.coursePoint.positionLatitude, size: 4, baseType: BASE_TYPE.sint32 },
    { number: FIELD.coursePoint.positionLongitude, size: 4, baseType: BASE_TYPE.sint32 },
    { number: FIELD.coursePoint.type, size: 1, baseType: BASE_TYPE.enum },
    { number: FIELD.coursePoint.name, size: 16, baseType: BASE_TYPE.string },
  ],
};

function latitude(value: number): EncodeValue {
  return numericValue(degreesLatitudeToSemicircles(degreesLatitude(value)));
}

function longitude(value: number): EncodeValue {
  return numericValue(degreesLongitudeToSemicircles(degreesLongitude(value)));
}

function records(writer: FitContainerWriter, count: number, elevation = true): void {
  for (let index = 0; index < count; index += 1) {
    writer.message(RECORD, [
      latitude(0.2),
      longitude(0.1 + index * 0.0003),
      numericValue(elevation ? metresToFitAltitude(altitudeMetres(10 + index)) : undefined),
    ]);
  }
}

function raised(read: () => unknown): unknown {
  try {
    read();
  } catch (error) {
    return error;
  }
  throw new Error('expected a refusal, and nothing was thrown');
}

describe('a course', () => {
  it('reads its records as the line, its course message as the name', () => {
    const writer = new FitContainerWriter().message(COURSE, [textValue('Loop')]);
    records(writer, 20);
    const decoded = decodeFitRoute(writer.finish());
    expect(decoded.name).toBe('Loop');
    expect(decoded.profile.totalDistance).toBeGreaterThan(600);
    expect(decoded.profile.totalDistance).toBeLessThan(660);
    expect(decoded.profile.totalAscent).toBeGreaterThan(15);
    expect(decoded.coursePoints).toEqual([]);
    expect(decoded.faults).toEqual([]);
  });

  it('keeps the first course name when a file carries two', () => {
    const writer = new FitContainerWriter()
      .message(COURSE, [textValue('First')])
      .message(COURSE, [textValue('Second')]);
    records(writer, 5);
    expect(decodeFitRoute(writer.finish()).name).toBe('First');
  });

  it('has no name when the course message carries none, rather than an invented one', () => {
    const writer = new FitContainerWriter().message(COURSE, [textValue('   ')]);
    records(writer, 5);
    expect(decodeFitRoute(writer.finish()).name).toBeUndefined();
  });

  it('keeps course points in order, reading a turn TCX cannot name as generic', () => {
    const writer = new FitContainerWriter();
    records(writer, 5);
    writer
      .message(COURSE_POINT, [latitude(0.2), longitude(0.1), numericValue(13), textValue('Col')])
      .message(COURSE_POINT, [
        latitude(0.2),
        longitude(0.1003),
        numericValue(20),
        textValue('Sharp'),
      ])
      .message(COURSE_POINT, [
        latitude(0.2),
        longitude(0.1006),
        numericValue(undefined),
        textValue(''),
      ]);
    const decoded = decodeFitRoute(writer.finish());
    expect(decoded.coursePoints.map((point) => [point.name, point.kind])).toEqual([
      ['Col', 'category-1'],
      ['Sharp', 'generic'],
      [undefined, 'generic'],
    ]);
    expect(decoded.coursePoints[1]?.position.longitude).toBeCloseTo(0.1003, 6);
  });

  it('drops a course point with no position, and one with half of one, with a fault', () => {
    const writer = new FitContainerWriter();
    records(writer, 5);
    writer
      .message(COURSE_POINT, [
        numericValue(undefined),
        numericValue(undefined),
        numericValue(0),
        textValue('Nowhere'),
      ])
      .message(COURSE_POINT, [
        latitude(0.2),
        numericValue(undefined),
        numericValue(0),
        textValue('Half'),
      ]);
    const decoded = decodeFitRoute(writer.finish());
    expect(decoded.coursePoints).toEqual([]);
    expect(decoded.faults).toHaveLength(1);
    expect(decoded.faults[0]?.message).toContain('course point');
  });

  it('drops a record outside the range a position can take, naming no number', () => {
    const writer = new FitContainerWriter();
    records(writer, 5);
    // 2^30 + 1 semicircles is just past the pole.
    writer.message(RECORD, [numericValue(2 ** 30 + 1), longitude(0.1), numericValue(undefined)]);
    records(writer, 5);
    const decoded = decodeFitRoute(writer.finish());
    expect(decoded.faults).toHaveLength(1);
    expect(decoded.faults[0]?.code).toBe('invalid-field-value');
    expect(decoded.faults[0]?.message).not.toContain(String(2 ** 30 + 1));
  });

  it('drops an altitude the domain rejects and keeps the point', () => {
    // A hostile file may declare the altitude field wider than its uint16, and
    // a value past 65 535 is then one the domain's FIT altitude refuses.
    const wide: EncodeMessageShape = {
      globalMessageNumber: GLOBAL_MESSAGE.record,
      fields: [
        { number: FIELD.record.positionLatitude, size: 4, baseType: BASE_TYPE.sint32 },
        { number: FIELD.record.positionLongitude, size: 4, baseType: BASE_TYPE.sint32 },
        { number: FIELD.record.altitude, size: 4, baseType: BASE_TYPE.uint32 },
      ],
    };
    const writer = new FitContainerWriter();
    records(writer, 5);
    writer.message(wide, [latitude(0.2), longitude(0.2), numericValue(70_000)]);
    const decoded = decodeFitRoute(writer.finish());
    // The point is kept — the line reaches 0.2 degrees east, about 11 km on.
    expect(decoded.profile.totalDistance).toBeGreaterThan(10_000);
    expect(decoded.faults).toHaveLength(1);
    expect(decoded.faults[0]?.message).toContain('altitude');
    expect(decoded.faults[0]?.message).not.toContain('70000');
  });
});

describe('a file that is not a route', () => {
  it('no records says so', () => {
    const writer = new FitContainerWriter().message(COURSE, [textValue('Empty')]);
    const error = raised(() => decodeFitRoute(writer.finish()));
    expect(error).toBeInstanceOf(RouteError);
    expect((error as RouteError).code).toBe('too-few-points');
    expect((error as RouteError).message).toContain('no record messages');
  });

  it('records with no positions say how many there were', () => {
    const writer = new FitContainerWriter();
    writer.message(RECORD, [numericValue(undefined), numericValue(undefined), numericValue(3000)]);
    writer.message(RECORD, [latitude(0.2), numericValue(undefined), numericValue(3000)]);
    const error = raised(() => decodeFitRoute(writer.finish()));
    expect((error as RouteError).message).toContain('2 route points');
  });

  // In semicircles, the field's own unit: 2^31 to 180 degrees. The largest
  // value of the field means no reading, so the eastern side is the one before.
  it.each([
    ['on the antimeridian', [0, 2 ** 31 - 2], [0, -(2 ** 31)]],
    ['at a pole', [2 ** 30, 0], [2 ** 30, 2 ** 24]],
    ['a hair apart', [1000, 1000], [1000, 1001]],
  ])('one place written as two has no length: %s', (_what, ...places) => {
    const writer = new FitContainerWriter();
    for (const [north = 0, east = 0] of places) {
      writer.message(RECORD, [numericValue(north), numericValue(east), numericValue(3000)]);
    }
    const error = raised(() => decodeFitRoute(writer.finish()));
    expect(error).toBeInstanceOf(RouteError);
    expect((error as RouteError).code).toBe('no-distance');
  });

  it('no elevation anywhere is refused rather than ridden flat', () => {
    const writer = new FitContainerWriter();
    records(writer, 5, false);
    expect((raised(() => decodeFitRoute(writer.finish())) as RouteError).code).toBe('no-elevation');
  });
});

describe('a damaged file', () => {
  function course(): Uint8Array {
    const writer = new FitContainerWriter().message(COURSE, [textValue('Loop')]);
    records(writer, 20);
    return writer.finish();
  }

  it('a flipped byte is refused by the file checksum', () => {
    const bytes = course();
    bytes[40] = (bytes[40] ?? 0) ^ 0xff;
    expect((raised(() => decodeFitRoute(bytes)) as FitDecodeError).code).toBe('bad-file-crc');
  });

  it('a file with its checksum cut off is refused rather than imported unverified', () => {
    const bytes = course();
    const error = raised(() => decodeFitRoute(bytes.subarray(0, bytes.length - 2)));
    expect((error as FitDecodeError).code).toBe('missing-file-crc');
  });

  it('a record naming a type no definition bound is refused', () => {
    const bytes = course();
    // The first byte after the header is the first definition's record header;
    // a data header for local type 9 in its place names nothing.
    bytes[FIT_HEADER_SIZE] = 0x09;
    // Keep the checksum honest, so the refusal is the stream's and not the CRC's.
    new DataView(bytes.buffer).setUint16(
      bytes.length - 2,
      fitCrc16(bytes, 0, bytes.length - 2),
      true,
    );
    const error = raised(() => decodeFitRoute(bytes));
    expect((error as FitDecodeError).code).toBe('undefined-local-message-type');
  });
});
