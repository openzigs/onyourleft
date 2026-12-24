// SPDX-License-Identifier: Apache-2.0

/**
 * The fault list's bound, on its own and then through each decoder that
 * collects into one: a file with more faults of one kind than the list keeps
 * comes back with exactly the limit of that kind, and with its other kinds.
 */

import { describe, expect, it } from 'vitest';

import { readFitContainer } from './decode/container';
import { FitDecodeError } from './decode/errors';
import { decodeFitActivity } from './decode/index';
import { FIELD, GLOBAL_MESSAGE } from './decode/profile';
import { bytes, FitBytes } from './decode/testing/fit-bytes';
import { faultList, MAXIMUM_FAULTS_PER_CODE } from './fault-list';
import { decodeFitRoute } from './route/fit-route';
import { decodeGpxRoute } from './route/gpx-route';
import { decodeTcxRoute } from './route/tcx-route';
import { decodeGpx } from './xml/gpx';
import { decodeTcx } from './xml/tcx';

const OVER = MAXIMUM_FAULTS_PER_CODE + 25;
const SINT32 = 0x85;
const UINT16 = 0x84;
const UINT32 = 0x86;
const UINT8 = 0x02;

function codes(faults: readonly { readonly code: string }[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const fault of faults) counts[fault.code] = (counts[fault.code] ?? 0) + 1;
  return counts;
}

describe('a fault list', () => {
  const fault = (code: 'truncated-record' | 'invalid-field-value', at: number): FitDecodeError =>
    new FitDecodeError(code, at, 'a fault');

  it('keeps the first of each code up to the limit, in the order they were found', () => {
    const list = faultList<FitDecodeError>();
    for (let index = 0; index < OVER; index += 1) list.push(fault('invalid-field-value', index));
    list.push(fault('truncated-record', OVER));
    for (let index = 0; index < 5; index += 1) list.push(fault('invalid-field-value', -1));
    expect(list).toHaveLength(MAXIMUM_FAULTS_PER_CODE + 1);
    expect(list[0]?.byteOffset).toBe(0);
    expect(list[MAXIMUM_FAULTS_PER_CODE - 1]?.byteOffset).toBe(MAXIMUM_FAULTS_PER_CODE - 1);
    expect(list.at(-1)?.code).toBe('truncated-record');
  });

  it('holds a seed to the same limit', () => {
    const seed = Array.from({ length: OVER }, (_, index) => fault('invalid-field-value', index));
    const list = faultList(seed);
    expect(list).toHaveLength(MAXIMUM_FAULTS_PER_CODE);
    list.push(fault('invalid-field-value', -1));
    expect(list).toHaveLength(MAXIMUM_FAULTS_PER_CODE);
  });

  it('is an array to everything that reads it', () => {
    const list = faultList([fault('truncated-record', 1)]);
    expect(Array.isArray(list)).toBe(true);
    expect(list).toEqual([fault('truncated-record', 1)]);
    expect(Object.getPrototypeOf(list.map((each) => each.code))).toBe(Array.prototype);
    expect([...list]).toHaveLength(1);
  });
});

describe('a GPX with more unreadable values than the list keeps', () => {
  it('says the limit of them, and still says the other kind after them', () => {
    const text =
      '<gpx><trk><trkseg><trkpt lat="0.5" lon="0.5">' +
      '<ele>x</ele>'.repeat(OVER) +
      '<time>never</time></trkpt></trkseg></trk></gpx>';
    const { faults } = decodeGpx(text);
    expect(codes(faults)).toEqual({
      'invalid-value': MAXIMUM_FAULTS_PER_CODE,
      'invalid-timestamp': 1,
    });
  });
});

describe('a TCX with more unreadable values than the list keeps', () => {
  const trackpoints = '<Trackpoint><AltitudeMeters>x</AltitudeMeters></Trackpoint>'.repeat(OVER);

  it('says the limit of them, as an activity', () => {
    const { faults } = decodeTcx(
      '<TrainingCenterDatabase><Activities><Activity Sport="Biking"><Lap><Track>' +
        trackpoints +
        '</Track></Lap></Activity></Activities></TrainingCenterDatabase>',
    );
    expect(codes(faults)).toEqual({ 'invalid-value': MAXIMUM_FAULTS_PER_CODE });
  });

  it('says the limit of them, as a route', () => {
    const place = (longitude: number): string =>
      '<Trackpoint><Position><LatitudeDegrees>0.5</LatitudeDegrees>' +
      `<LongitudeDegrees>${String(longitude)}</LongitudeDegrees></Position>` +
      '<AltitudeMeters>10</AltitudeMeters></Trackpoint>';
    const { faults } = decodeTcxRoute(
      '<TrainingCenterDatabase><Courses><Course><Name>c</Name><Track>' +
        place(0.5) +
        trackpoints +
        place(0.501) +
        '</Track></Course></Courses></TrainingCenterDatabase>',
    );
    expect(codes(faults)).toEqual({ 'invalid-value': MAXIMUM_FAULTS_PER_CODE });
  });
});

describe('a FIT file with more faults of a kind than the list keeps', () => {
  it('says the limit of them from the record walk', () => {
    // A compressed-timestamp record before any full timestamp, OVER times.
    const file = new FitBytes().definition(0, GLOBAL_MESSAGE.record, [
      { number: FIELD.record.heartRate, size: 1, baseType: UINT8 },
    ]);
    for (let index = 0; index < OVER; index += 1) file.compressed(0, 1, [100]);
    const container = readFitContainer(file.finish());
    expect(container.messages).toHaveLength(OVER);
    expect(codes(container.faults)).toEqual({
      'compressed-timestamp-without-reference': MAXIMUM_FAULTS_PER_CODE,
    });
  });

  /** Records carrying a latitude and no longitude: half a position, a fault each. */
  function halfPositions(file: FitBytes, localType: number): FitBytes {
    file.definition(localType, GLOBAL_MESSAGE.record, [
      { number: FIELD.record.positionLatitude, size: 4, baseType: SINT32 },
    ]);
    for (let index = 0; index < OVER; index += 1) file.data(localType, bytes.u32(1000));
    return file;
  }

  it('says the limit of them from the activity', () => {
    const { activity, faults } = decodeFitActivity(halfPositions(new FitBytes(), 0).finish());
    expect(activity.records).toHaveLength(OVER);
    expect(codes(faults)).toEqual({ 'invalid-field-value': MAXIMUM_FAULTS_PER_CODE });
  });

  it('says the limit of them from a route, with the walk’s own beside them', () => {
    const file = new FitBytes().definition(1, GLOBAL_MESSAGE.record, [
      { number: FIELD.record.positionLatitude, size: 4, baseType: SINT32 },
      { number: FIELD.record.positionLongitude, size: 4, baseType: SINT32 },
      { number: FIELD.record.altitude, size: 2, baseType: UINT16 },
    ]);
    // Two places about a hundred metres apart, at sea level.
    file.data(1, [...bytes.u32(6000), ...bytes.u32(6000), ...bytes.u16(2500)]);
    file.data(1, [...bytes.u32(6000), ...bytes.u32(18000), ...bytes.u16(2500)]);
    file.compressed(1, 1, [...bytes.u32(6000), ...bytes.u32(30000), ...bytes.u16(2500)]);
    const { faults, profile } = decodeFitRoute(halfPositions(file, 0).finish());
    expect(profile.totalDistance).toBeGreaterThan(100);
    expect(codes(faults)).toEqual({
      'compressed-timestamp-without-reference': 1,
      'invalid-field-value': MAXIMUM_FAULTS_PER_CODE,
    });
  });
});

describe('a good value after more bad ones than the list keeps', () => {
  const FULL = { 'invalid-value': MAXIMUM_FAULTS_PER_CODE };
  const FIT_FULL = { 'invalid-field-value': MAXIMUM_FAULTS_PER_CODE };

  it('is read: GPX', () => {
    const { activity, faults } = decodeGpx(
      '<gpx><trk><trkseg>' +
        '<trkpt lat="91" lon="1"/>'.repeat(OVER) +
        '<trkpt lat="0.5" lon="0.25"><ele>12</ele><extensions><hr>140</hr><cad>85</cad>' +
        '<power>210</power><atemp>-3</atemp></extensions></trkpt></trkseg></trk></gpx>',
    );
    expect(codes(faults)).toEqual(FULL);
    expect(activity.laps[0]?.points.at(-1)).toMatchObject({
      position: { latitude: 0.5, longitude: 0.25 },
      altitude: 12,
      heartRate: 140,
      cadence: 85,
      power: 210,
      temperature: -3,
    });
  });

  it('is read: GPX as a route', () => {
    const { profile, faults } = decodeGpxRoute(
      '<gpx><rte>' +
        '<rtept lat="91" lon="1"><ele>1</ele></rtept>'.repeat(OVER) +
        '<rtept lat="0.5" lon="0.5"><ele>12</ele></rtept>' +
        '<rtept lat="0.5" lon="0.501"><ele>12</ele></rtept></rte></gpx>',
    );
    expect(codes(faults)).toEqual(FULL);
    expect(profile.totalDistance).toBeGreaterThan(100);
    expect(profile.elevations[0]).toBe(12);
  });

  const place = (latitude: string, longitude: string): string =>
    `<Position><LatitudeDegrees>${latitude}</LatitudeDegrees>` +
    `<LongitudeDegrees>${longitude}</LongitudeDegrees></Position>` +
    '<AltitudeMeters>12</AltitudeMeters>';

  it('is read: TCX', () => {
    const { activity, faults } = decodeTcx(
      '<TrainingCenterDatabase><Activities><Activity Sport="Biking"><Lap><Track>' +
        `<Trackpoint>${place('91', '1')}</Trackpoint>`.repeat(OVER) +
        `<Trackpoint>${place('0.5', '0.25')}<DistanceMeters>42</DistanceMeters>` +
        '<HeartRateBpm><Value>140</Value></HeartRateBpm><Cadence>85</Cadence></Trackpoint>' +
        '</Track></Lap></Activity></Activities></TrainingCenterDatabase>',
    );
    expect(codes(faults)).toEqual(FULL);
    expect(activity.laps[0]?.points.at(-1)).toMatchObject({
      position: { latitude: 0.5, longitude: 0.25 },
      altitude: 12,
      distance: 42,
      heartRate: 140,
      cadence: 85,
    });
  });

  it('is read: TCX as a route', () => {
    const { profile, faults } = decodeTcxRoute(
      '<TrainingCenterDatabase><Courses><Course><Track>' +
        `<Trackpoint>${place('91', '1')}</Trackpoint>`.repeat(OVER) +
        `<Trackpoint>${place('0.5', '0.5')}</Trackpoint>` +
        `<Trackpoint>${place('0.5', '0.501')}</Trackpoint>` +
        '</Track></Course></Courses></TrainingCenterDatabase>',
    );
    expect(codes(faults)).toEqual(FULL);
    expect(profile.totalDistance).toBeGreaterThan(100);
    expect(profile.elevations[0]).toBe(12);
  });

  /** OVER half positions, then two whole records about a hundred metres apart. */
  function halfThenWhole(): Uint8Array {
    const file = new FitBytes()
      .definition(0, GLOBAL_MESSAGE.record, [
        { number: FIELD.record.positionLatitude, size: 4, baseType: SINT32 },
      ])
      .definition(1, GLOBAL_MESSAGE.record, [
        { number: FIELD.timestamp, size: 4, baseType: UINT32 },
        { number: FIELD.record.positionLatitude, size: 4, baseType: SINT32 },
        { number: FIELD.record.positionLongitude, size: 4, baseType: SINT32 },
        { number: FIELD.record.altitude, size: 2, baseType: UINT16 },
        { number: FIELD.record.heartRate, size: 1, baseType: UINT8 },
      ]);
    for (let index = 0; index < OVER; index += 1) file.data(0, bytes.u32(1000));
    for (const longitude of [6000, 18000]) {
      file.data(1, [
        ...bytes.u32(1_000_000_000),
        ...bytes.u32(6000),
        ...bytes.u32(longitude),
        // 12 m: five steps to the metre, from 500 m below.
        ...bytes.u16((12 + 500) * 5),
        140,
      ]);
    }
    return file.finish();
  }

  it('is read: FIT', () => {
    const { activity, faults } = decodeFitActivity(halfThenWhole());
    expect(codes(faults)).toEqual(FIT_FULL);
    const last = activity.records.at(-1);
    expect(last).toMatchObject({ altitude: 12, heartRate: 140 });
    expect(last?.position?.longitude).toBeCloseTo((18000 * 180) / 2 ** 31, 9);
    expect(last?.timestamp).toBeDefined();
  });

  it('is read: FIT as a route', () => {
    const { profile, faults } = decodeFitRoute(halfThenWhole());
    expect(codes(faults)).toEqual(FIT_FULL);
    expect(profile.totalDistance).toBeGreaterThan(100);
    expect(profile.elevations[0]).toBe(12);
  });
});

describe('the fault list a decoder hands back', () => {
  const UINT8_HEART_RATE = { number: FIELD.record.heartRate, size: 1, baseType: UINT8 };
  const fit = new FitBytes()
    .definition(0, GLOBAL_MESSAGE.record, [
      { number: FIELD.record.positionLatitude, size: 4, baseType: SINT32 },
      { number: FIELD.record.positionLongitude, size: 4, baseType: SINT32 },
      { number: FIELD.record.altitude, size: 2, baseType: UINT16 },
    ])
    .data(0, [...bytes.u32(6000), ...bytes.u32(6000), ...bytes.u16(2500)])
    .data(0, [...bytes.u32(6000), ...bytes.u32(18000), ...bytes.u16(2500)])
    .definition(1, GLOBAL_MESSAGE.record, [UINT8_HEART_RATE])
    .compressed(1, 1, [100])
    .finish();
  const gpx =
    '<gpx><trk><trkseg><trkpt lat="0.5" lon="0.5"><ele>1</ele><time>never</time></trkpt>' +
    '<trkpt lat="0.5" lon="0.501"><ele>1</ele></trkpt></trkseg></trk></gpx>';
  const tcx = (inside: string): string =>
    `<TrainingCenterDatabase>${inside}</TrainingCenterDatabase>`;
  const place = (longitude: number): string =>
    '<Trackpoint><Position><LatitudeDegrees>0.5</LatitudeDegrees>' +
    `<LongitudeDegrees>${String(longitude)}</LongitudeDegrees></Position>` +
    '<AltitudeMeters>x</AltitudeMeters></Trackpoint>' +
    '<Trackpoint><Position><LatitudeDegrees>0.5</LatitudeDegrees>' +
    `<LongitudeDegrees>${String(longitude + 0.0005)}</LongitudeDegrees></Position>` +
    '<AltitudeMeters>10</AltitudeMeters></Trackpoint>';

  const decoded: readonly [string, () => readonly { readonly code: string }[]][] = [
    ['readFitContainer', () => readFitContainer(fit).faults],
    ['decodeFitActivity', () => decodeFitActivity(fit).faults],
    ['decodeFitRoute', () => decodeFitRoute(fit).faults],
    ['decodeGpx', () => decodeGpx(gpx).faults],
    ['decodeGpxRoute', () => decodeGpxRoute(gpx).faults],
    [
      'decodeTcx',
      () =>
        decodeTcx(
          tcx(
            `<Activities><Activity Sport="Biking"><Lap><Track>${place(0.5)}</Track></Lap></Activity></Activities>`,
          ),
        ).faults,
    ],
    [
      'decodeTcxRoute',
      () =>
        decodeTcxRoute(
          tcx(
            `<Courses><Course><Name>c</Name><Track>${place(0.5)}${place(0.501)}</Track></Course></Courses>`,
          ),
        ).faults,
    ],
  ];

  it.each(decoded)('from %s is a plain array, with the fault in it', (_name, faults) => {
    const list = faults();
    expect(list.length).toBeGreaterThan(0);
    expect(Object.getPrototypeOf(list)).toBe(Array.prototype);
    // What a caller's `toStrictEqual` compares: the same type as a literal.
    expect(list.map((fault) => fault.code)).toStrictEqual([...list].map((fault) => fault.code));
    expect(list).toStrictEqual([...list]);
  });
});
