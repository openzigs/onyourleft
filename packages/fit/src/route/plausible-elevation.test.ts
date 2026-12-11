// SPDX-License-Identifier: Apache-2.0

/**
 * #4284, as the owner ruled on PR #4294: a route file's height outside the
 * plausible range is treated like a missing one. It is dropped, the route is
 * kept, and only a file with no plausible height left is refused, by the
 * profile's own `no-elevation` refusal. Asserted through each decoder, which is
 * the path the import screen takes, rather than through the helper alone — a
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
  isPlausibleRouteElevation,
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

function recordShape(altitude: number): EncodeMessageShape {
  return {
    globalMessageNumber: GLOBAL_MESSAGE.record,
    fields: [
      { number: FIELD.record.positionLatitude, size: 4, baseType: BASE_TYPE.sint32 },
      { number: FIELD.record.positionLongitude, size: 4, baseType: BASE_TYPE.sint32 },
      { number: FIELD.record.altitude, size: 2, baseType: altitude },
    ],
  };
}

const RECORD = recordShape(BASE_TYPE.uint16);

/** A record whose altitude field is declared signed, so a raw sentinel fits in it. */
const SIGNED_RECORD = recordShape(BASE_TYPE.sint16);

/**
 * The same as a FIT course. A number is a height in metres, written as the raw
 * field — scale 5, offset 500 m — so a height above the bound can be written at
 * all: the domain's own converter is not what is under test. `{ raw }` writes
 * that number into a signed altitude field as it stands, which is how a source
 * that writes −32768 or −9999 for "no data" puts it in a FIT file: the field's
 * offset means no height in metres can be below −500.
 */
function fit(heights: readonly (number | { readonly raw: number })[]): Uint8Array {
  const writer = new FitContainerWriter();
  for (const [index, height] of heights.entries()) {
    const signed = typeof height !== 'number';
    writer.message(signed ? SIGNED_RECORD : RECORD, [
      numericValue(degreesLatitudeToSemicircles(degreesLatitude(0.2))),
      numericValue(degreesLongitudeToSemicircles(degreesLongitude(0.1 + index * 0.0003))),
      numericValue(signed ? height.raw : Math.round((height + 500) * 5)),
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

/** The lowest and highest height of a profile. */
function extent(profile: { readonly elevations: readonly number[] }): [number, number] {
  return [Math.min(...profile.elevations), Math.max(...profile.elevations)];
}

/** The "no data" markers some elevation sources write, among ordinary heights. */
const SENTINELS = ['10', '11', '-32768', '-9999', '-32768', '13', '14', '-9999', '15'];

/** Every height implausible: there is nothing to build a profile from. */
const NONE_PLAUSIBLE = ['-32768', '-9999', '1e300', '9000.5', '-500.5'];

describe('a route file with a height no road is at — #4284', () => {
  it('keeps a GPX route and drops its "no data" heights, -32768 and -9999', () => {
    const route = decodeGpxRoute(gpx(SENTINELS));
    const [low, high] = extent(route.profile);
    expect(low).toBeGreaterThanOrEqual(10);
    expect(high).toBeLessThanOrEqual(15);
  });

  it('keeps a GPX route whose <ele> overflows the profile, with no UnitError', () => {
    // Before #4284: ±1e308 a point apart overflowed the interpolation to NaN,
    // and `altitudeMetres(NaN)` threw a UnitError the import screen rethrew.
    const route = decodeGpxRoute(gpx(['10', '1e308', '-1e308', '12', '13']));
    const [low, high] = extent(route.profile);
    expect(low).toBeGreaterThanOrEqual(10);
    expect(high).toBeLessThanOrEqual(13);
  });

  it('keeps a TCX route and drops its "no data" heights, with a fault that names no height', () => {
    const route = decodeTcxRoute(tcx(SENTINELS));
    const [low, high] = extent(route.profile);
    expect(low).toBeGreaterThanOrEqual(10);
    expect(high).toBeLessThanOrEqual(15);
    const dropped = route.faults.filter((fault) => fault.message.includes('-500 m to 9000 m'));
    expect(dropped).toHaveLength(4);
    for (const fault of route.faults) {
      // ADR 0004 decision D: a height beside a coordinate is a coordinate.
      expect(fault.message).not.toMatch(/32768|9999/);
    }
    expect(dropped[0]?.message).toMatch(
      /^Trackpoint\/AltitudeMeters is outside -500 m to 9000 m, the range a road can be at; the height is dropped/,
    );
  });

  it('keeps a FIT route and drops its "no data" heights, written raw into the field', () => {
    const route = decodeFitRoute(
      fit([10, 11, { raw: -32768 }, { raw: -9999 }, { raw: -32768 }, 13, 14, { raw: -9999 }, 15]),
    );
    const [low, high] = extent(route.profile);
    // The field's resolution is 0.2 m, so 10 m reads back exactly.
    expect(low).toBeGreaterThanOrEqual(10);
    expect(high).toBeLessThanOrEqual(15);
    expect(route.faults.filter((fault) => fault.code === 'invalid-field-value')).toHaveLength(4);
    for (const fault of route.faults) expect(fault.message).not.toMatch(/32768|9999/);
  });

  it('keeps a FIT route and drops a height above the range, which its field can hold', () => {
    // The FIT altitude field reaches about 12 600 m, so the upper bound is
    // reachable and is what drops these.
    const route = decodeFitRoute(fit([10, 11, 9500, 9500, 9500, 13, 14]));
    const [low, high] = extent(route.profile);
    expect(low).toBeGreaterThanOrEqual(10);
    expect(high).toBeLessThanOrEqual(14);
    const dropped = route.faults.filter((fault) => fault.message.includes('-500 m to 9000 m'));
    expect(dropped).toHaveLength(3);
    expect(dropped[0]?.message).toMatch(
      /^a record altitude is outside -500 m to 9000 m, the range a road can be at; the height is dropped/,
    );
    for (const fault of route.faults) expect(fault.message).not.toMatch(/9500/);
  });

  it('refuses a GPX, a TCX and a FIT route with no plausible height, as no-elevation', () => {
    const refusals = [
      raised(() => decodeGpxRoute(gpx(NONE_PLAUSIBLE))),
      raised(() => decodeTcxRoute(tcx(NONE_PLAUSIBLE))),
      raised(() =>
        decodeFitRoute(fit([{ raw: -32768 }, { raw: -9999 }, 9500, 12_000, { raw: -32768 }])),
      ),
    ];
    for (const error of refusals) {
      expect(error).toBeInstanceOf(RouteError);
      expect((error as RouteError).code).toBe('no-elevation');
      // ADR 0004 decision D: no refusal prints a height the file holds.
      expect((error as RouteError).message).not.toMatch(
        /32768|9999|1e\+?300|9000\.5|500\.5|9500|12000/,
      );
    }
  });

  it('keeps the Dead Sea shore and the top of Everest, in all three formats', () => {
    const deadSea = ['-430', '-425', '-420', '-415', '-410'];
    const everest = ['8800', '8810', '8820', '8830', '8849'];
    for (const heights of [deadSea, everest]) {
      const expected = [Number(heights[0]), Number(heights[4])];
      for (const route of [
        decodeGpxRoute(gpx(heights)),
        decodeTcxRoute(tcx(heights)),
        decodeFitRoute(fit(heights.map(Number))),
      ]) {
        const [low, high] = extent(route.profile);
        expect(low).toBeCloseTo(expected[0] as number, 0);
        expect(high).toBeCloseTo(expected[1] as number, 0);
      }
    }
  });

  it('keeps a height at each end of the range, and drops one just past either end', () => {
    const low = String(LOWEST_ROUTE_ELEVATION_METRES);
    const high = String(HIGHEST_ROUTE_ELEVATION_METRES);
    expect(extent(decodeGpxRoute(gpx([low, low, high, high, high])).profile)).toEqual([
      LOWEST_ROUTE_ELEVATION_METRES,
      HIGHEST_ROUTE_ELEVATION_METRES,
    ]);
    const [, above] = extent(
      decodeGpxRoute(gpx(['10', '10', String(HIGHEST_ROUTE_ELEVATION_METRES + 0.1), '10', '10']))
        .profile,
    );
    expect(above).toBe(10);
    const [below] = extent(
      decodeGpxRoute(gpx(['10', '10', String(LOWEST_ROUTE_ELEVATION_METRES - 0.1), '10', '10']))
        .profile,
    );
    expect(below).toBe(10);
  });

  it('counts NaN and both infinities as implausible, which keeps them out of altitudeMetres', () => {
    // No decoder hands one over today: the XML layer and the FIT converter
    // refuse them first. This pins the guard for the day that changes.
    expect(isPlausibleRouteElevation(Number.NaN)).toBe(false);
    expect(isPlausibleRouteElevation(Number.POSITIVE_INFINITY)).toBe(false);
    expect(isPlausibleRouteElevation(Number.NEGATIVE_INFINITY)).toBe(false);
    expect(isPlausibleRouteElevation(0)).toBe(true);
  });
});
