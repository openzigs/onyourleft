// SPDX-License-Identifier: Apache-2.0

/**
 * #4284: a route file's heights are judged before a profile is built from
 * them, in all three importers. Asserted through each decoder, which is the
 * path the import screen takes, rather than through the helper alone — a
 * helper no decoder calls passes every test of the helper.
 */

import { describe, expect, it } from 'vitest';

import {
  degreesLatitude,
  degreesLatitudeToSemicircles,
  degreesLongitude,
  degreesLongitudeToSemicircles,
  RouteError,
} from '@onyourleft/domain';

import { FIELD, GLOBAL_MESSAGE } from '../decode/profile';
import type { EncodeMessageShape } from '../encode/container';
import { BASE_TYPE, FitContainerWriter, numericValue } from '../encode/container';
import { decodeFitRoute } from './fit-route';
import { decodeGpxRoute } from './gpx-route';
import {
  HIGHEST_ROUTE_ELEVATION_METRES,
  LOWEST_ROUTE_ELEVATION_METRES,
} from './plausible-elevation';
import { decodeTcxRoute } from './tcx-route';

/** A GPX route east along the equator, one point per height, about 33 m apart. */
function gpx(heights: readonly string[]): string {
  const points = heights.map(
    (ele, index) =>
      `<rtept lat="0.5" lon="${String(0.5 + index * 0.0003)}"><ele>${ele}</ele></rtept>`,
  );
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    `<gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1"><rte>${points.join('')}</rte></gpx>`
  );
}

/** The same as a TCX course. */
function tcx(heights: readonly string[]): string {
  const points = heights.map(
    (altitude, index) =>
      '<Trackpoint><Position><LatitudeDegrees>0.2</LatitudeDegrees>' +
      `<LongitudeDegrees>${String(0.1 + index * 0.0003)}</LongitudeDegrees></Position>` +
      `<AltitudeMeters>${altitude}</AltitudeMeters></Trackpoint>`,
  );
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2">' +
    `<Courses><Course><Name>Loop</Name><Track>${points.join('')}</Track></Course></Courses>` +
    '</TrainingCenterDatabase>'
  );
}

const RECORD: EncodeMessageShape = {
  globalMessageNumber: GLOBAL_MESSAGE.record,
  fields: [
    { number: FIELD.record.positionLatitude, size: 4, baseType: BASE_TYPE.sint32 },
    { number: FIELD.record.positionLongitude, size: 4, baseType: BASE_TYPE.sint32 },
    { number: FIELD.record.altitude, size: 2, baseType: BASE_TYPE.uint16 },
  ],
};

/**
 * The same as a FIT course. Heights are written as the raw field — scale 5,
 * offset 500 m — so a height above the bound can be written at all: the
 * domain's own converter is not what is under test.
 */
function fit(heights: readonly number[]): Uint8Array {
  const writer = new FitContainerWriter();
  for (const [index, height] of heights.entries()) {
    writer.message(RECORD, [
      numericValue(degreesLatitudeToSemicircles(degreesLatitude(0.2))),
      numericValue(degreesLongitudeToSemicircles(degreesLongitude(0.1 + index * 0.0003))),
      numericValue(Math.round((height + 500) * 5)),
    ]);
  }
  return writer.finish();
}

function raised(read: () => unknown): unknown {
  try {
    read();
  } catch (error) {
    return error;
  }
  throw new Error('expected a refusal, and nothing was thrown');
}

const ordinary = ['10', '11', '12', '13', '14'];

describe('a route file with a height no road is at — #4284', () => {
  it('refuses a GPX whose <ele> overflows the profile, with a RouteError and not a UnitError', () => {
    // Before #4284: ±1e308 a point apart overflowed the interpolation to NaN,
    // and `altitudeMetres(NaN)` threw a UnitError the import screen rethrew.
    const error = raised(() => decodeGpxRoute(gpx(['10', '1e308', '-1e308', '12', '13'])));
    expect(error).toBeInstanceOf(RouteError);
    expect((error as RouteError).code).toBe('implausible-elevation');
    expect((error as RouteError).message).toBe(
      'this GPX has 2 route points with an elevation outside -500 m to 9000 m, the range a road ' +
        'can be at, so its heights cannot be trusted to set a gradient',
    );
  });

  it('refuses a GPX whose <ele> is huge but finite, which used to give an absurd ascent', () => {
    const error = raised(() => decodeGpxRoute(gpx(['10', '1e300', '12', '13', '14'])));
    expect((error as RouteError).code).toBe('implausible-elevation');
    // ADR 0004 decision D: a height beside a coordinate is a coordinate.
    expect((error as RouteError).message).not.toMatch(/1e\+?300|e300/);
    expect((error as RouteError).message).toContain('1 route point with');
  });

  it('keeps a route at each end of the range, and refuses one just past either end', () => {
    const low = String(LOWEST_ROUTE_ELEVATION_METRES);
    const high = String(HIGHEST_ROUTE_ELEVATION_METRES);
    expect(() => decodeGpxRoute(gpx([low, high, low, high, low]))).not.toThrow();
    for (const past of [
      LOWEST_ROUTE_ELEVATION_METRES - 0.1,
      HIGHEST_ROUTE_ELEVATION_METRES + 0.1,
    ]) {
      const heights = [...ordinary];
      heights[2] = String(past);
      expect((raised(() => decodeGpxRoute(gpx(heights))) as RouteError).code).toBe(
        'implausible-elevation',
      );
    }
  });

  it('refuses a TCX the same way', () => {
    const error = raised(() => decodeTcxRoute(tcx(['10', '11', '1e300', '13', '14'])));
    expect(error).toBeInstanceOf(RouteError);
    expect((error as RouteError).code).toBe('implausible-elevation');
    expect((error as RouteError).message).toMatch(/^this TCX has 1 route point with an elevation/);
    expect(() => decodeTcxRoute(tcx(ordinary))).not.toThrow();
  });

  it('refuses a FIT file the same way, though its field cannot hold 1e300', () => {
    // The FIT altitude field reaches about 12 600 m, so the bound is reachable
    // and is what refuses it.
    const error = raised(() => decodeFitRoute(fit([10, 11, 9500, 13, 14])));
    expect(error).toBeInstanceOf(RouteError);
    expect((error as RouteError).code).toBe('implausible-elevation');
    expect((error as RouteError).message).toMatch(/^this FIT file has 1 route point with/);
    expect(() => decodeFitRoute(fit([10, 11, 8800, 13, 14]))).not.toThrow();
  });
});
