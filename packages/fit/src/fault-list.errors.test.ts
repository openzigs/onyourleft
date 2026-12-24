// SPDX-License-Identifier: Apache-2.0

/**
 * A fault the list would leave out is not made, by any decoder. Held by
 * counting every error of the three classes a decoder makes while it runs,
 * through module mocks, which is why this is its own file. Nothing is timed.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const built = vi.hoisted(() => ({ faults: 0, units: 0 }));

vi.mock('./xml/errors', async (importOriginal) => {
  const original = await importOriginal<typeof import('./xml/errors')>();
  class Counted extends original.ActivityXmlError {
    constructor(...parameters: ConstructorParameters<typeof original.ActivityXmlError>) {
      super(...parameters);
      built.faults += 1;
    }
  }
  return { ...original, ActivityXmlError: Counted };
});

vi.mock('./decode/errors', async (importOriginal) => {
  const original = await importOriginal<typeof import('./decode/errors')>();
  class Counted extends original.FitDecodeError {
    constructor(...parameters: ConstructorParameters<typeof original.FitDecodeError>) {
      super(...parameters);
      built.faults += 1;
    }
  }
  return { ...original, FitDecodeError: Counted };
});

// The domain throws its own `UnitError`, which no mock of the package's entry
// point reaches, so each constructor's throws are counted where it is called.
vi.mock('./measures', async (importOriginal) => {
  const original = await importOriginal<typeof import('./measures')>();
  const counted = <T extends { make: (...raw: never[]) => unknown }>(measure: T): T => ({
    ...measure,
    make: (...raw: never[]) => {
      try {
        return measure.make(...raw);
      } catch (cause) {
        built.units += 1;
        throw cause;
      }
    },
  });
  const all = <T extends Record<string, { make: (...raw: never[]) => unknown }>>(table: T): T =>
    Object.fromEntries(Object.entries(table).map(([name, each]) => [name, counted(each)])) as T;
  return {
    ...original,
    MEASURE: all(original.MEASURE),
    FIT_MEASURE: all(original.FIT_MEASURE),
    DEGREES: counted(original.DEGREES),
    SEMICIRCLES: counted(original.SEMICIRCLES),
  };
});

const { decodeFitActivity } = await import('./decode/index');
const { FIELD, GLOBAL_MESSAGE } = await import('./decode/profile');
const { bytes, FitBytes } = await import('./decode/testing/fit-bytes');
const { MAXIMUM_FAULTS_PER_CODE } = await import('./fault-list');
const { decodeFitRoute } = await import('./route/fit-route');
const { decodeTcxRoute } = await import('./route/tcx-route');
const { decodeGpx } = await import('./xml/gpx');
const { decodeTcx } = await import('./xml/tcx');

const OVER = MAXIMUM_FAULTS_PER_CODE + 25;
const SINT8 = 0x01;
const UINT8 = 0x02;
const SINT16 = 0x83;
const SINT32 = 0x85;
const UINT16 = 0x84;
/** `-1` in one byte, which no quantity that is a magnitude is. */
const MINUS_ONE = [0xff];
/** A latitude past the pole, in semicircles. */
const PAST_THE_POLE = bytes.u32(0x7000_0000);

type Read = () => { readonly faults: readonly { readonly code: string }[] };

const gpx = (inside: string): Read => {
  const text = `<gpx><trk><trkseg>${inside}</trkseg></trk></gpx>`;
  return () => decodeGpx(text);
};
const gpxPoint = (child: string): Read =>
  gpx(`<trkpt lat="0.5" lon="0.5"><extensions>${child.repeat(OVER)}</extensions></trkpt>`);
const tcxLap = (inside: string): Read => {
  const text =
    '<TrainingCenterDatabase><Activities><Activity Sport="Biking"><Lap>' +
    `${inside}</Lap></Activity></Activities></TrainingCenterDatabase>`;
  return () => decodeTcx(text);
};
const tcxTrack = (inside: string): Read => tcxLap(`<Track>${inside.repeat(OVER)}</Track>`);
const place = (latitude: string, longitude: string, height = '10'): string =>
  `<Position><LatitudeDegrees>${latitude}</LatitudeDegrees>` +
  `<LongitudeDegrees>${longitude}</LongitudeDegrees></Position>` +
  `<AltitudeMeters>${height}</AltitudeMeters>`;
const tcxRoute = (inside: string): Read => {
  const text =
    '<TrainingCenterDatabase><Courses><Course><Track>' +
    `<Trackpoint>${place('0.5', '0.5')}</Trackpoint>` +
    `<Trackpoint>${place('0.5', '0.51')}</Trackpoint></Track>` +
    `${inside.repeat(OVER)}</Course></Courses></TrainingCenterDatabase>`;
  return () => decodeTcxRoute(text);
};
const routePoint = (inside: string): Read =>
  tcxRoute(`<Track><Trackpoint>${inside}</Trackpoint></Track>`);

/** OVER messages of one field, or of several, each with the same body. */
function repeated(
  message: number,
  fields: readonly (readonly [number: number, size: number, baseType: number])[],
  body: readonly number[],
): InstanceType<typeof FitBytes> {
  const file = new FitBytes().definition(
    0,
    message,
    fields.map(([number, size, baseType]) => ({ number, size, baseType })),
  );
  for (let index = 0; index < OVER; index += 1) file.data(0, body);
  return file;
}
const fit = (...parameters: Parameters<typeof repeated>): Read => {
  const file = repeated(...parameters).finish();
  return () => decodeFitActivity(file);
};
const fitRoute = (...parameters: Parameters<typeof repeated>): Read => {
  const file = repeated(...parameters)
    .definition(1, GLOBAL_MESSAGE.record, [
      { number: FIELD.record.positionLatitude, size: 4, baseType: SINT32 },
      { number: FIELD.record.positionLongitude, size: 4, baseType: SINT32 },
      { number: FIELD.record.altitude, size: 2, baseType: UINT16 },
    ])
    .data(1, [...bytes.u32(6000), ...bytes.u32(6000), ...bytes.u16(2500)])
    .data(1, [...bytes.u32(6000), ...bytes.u32(18000), ...bytes.u16(2500)])
    .finish();
  return () => decodeFitRoute(file);
};
const { record, lap, activity, hr } = FIELD;
const LATITUDE = [record.positionLatitude, 4, SINT32] as const;
const LONGITUDE = [record.positionLongitude, 4, SINT32] as const;

const VALUE = 'invalid-value';
const TIME = 'invalid-timestamp';
const FIT_VALUE = 'invalid-field-value';

const CASES: readonly [what: string, code: string, read: Read][] = [
  ['GPX: a height that is no number', VALUE, gpxPoint('<ele>x</ele>')],
  ['GPX: a heart rate below zero', VALUE, gpxPoint('<hr>-1</hr>')],
  ['GPX: a temperature colder than any', VALUE, gpxPoint('<atemp>-300</atemp>')],
  ['GPX: a time that is none', TIME, gpxPoint('<time>never</time>')],
  ['GPX: a latitude that is no number', VALUE, gpx('<trkpt lat="x" lon="1"/>'.repeat(OVER))],
  ['GPX: half a position', VALUE, gpx('<trkpt lat="1"/>'.repeat(OVER))],
  ['GPX: a latitude past the pole', VALUE, gpx('<trkpt lat="91" lon="1"/>'.repeat(OVER))],
  [
    'TCX: a height that is no number',
    VALUE,
    tcxTrack(`<Trackpoint>${place('1', '1', 'x')}</Trackpoint>`),
  ],
  [
    'TCX: a distance below zero',
    VALUE,
    tcxTrack('<Trackpoint><DistanceMeters>-1</DistanceMeters></Trackpoint>'),
  ],
  ['TCX: a time that is none', TIME, tcxTrack('<Trackpoint><Time>never</Time></Trackpoint>')],
  [
    'TCX: a latitude past the pole',
    VALUE,
    tcxTrack(`<Trackpoint>${place('91', '1')}</Trackpoint>`),
  ],
  [
    'TCX: half a position',
    VALUE,
    tcxTrack('<Trackpoint><LatitudeDegrees>1</LatitudeDegrees></Trackpoint>'),
  ],
  ['TCX: a lap’s calories in a fraction', VALUE, tcxLap('<Calories>1.5</Calories>'.repeat(OVER))],
  ['TCX: a lap’s kind that is none', VALUE, tcxLap('<Intensity>Hard</Intensity>'.repeat(OVER))],
  [
    'TCX route: a height that is no number',
    VALUE,
    routePoint('<AltitudeMeters>x</AltitudeMeters>'),
  ],
  ['TCX route: a height no road is at', VALUE, routePoint('<AltitudeMeters>9999</AltitudeMeters>')],
  ['TCX route: a latitude past the pole', VALUE, routePoint(place('91', '1'))],
  [
    'TCX route: half a position',
    VALUE,
    routePoint('<Position><LatitudeDegrees>1</LatitudeDegrees></Position>'),
  ],
  [
    'TCX route: a course point’s kind that is none',
    VALUE,
    tcxRoute('<CoursePoint><PointType>x</PointType></CoursePoint>'),
  ],
  [
    'FIT: a heart rate below zero',
    FIT_VALUE,
    fit(GLOBAL_MESSAGE.record, [[record.heartRate, 1, SINT8]], MINUS_ONE),
  ],
  [
    'FIT: a distance below zero',
    FIT_VALUE,
    fit(GLOBAL_MESSAGE.record, [[record.distance, 1, SINT8]], MINUS_ONE),
  ],
  [
    'FIT: a speed below zero',
    FIT_VALUE,
    fit(GLOBAL_MESSAGE.record, [[record.speed, 1, SINT8]], MINUS_ONE),
  ],
  [
    'FIT: an altitude below the field',
    FIT_VALUE,
    fit(GLOBAL_MESSAGE.record, [[record.altitude, 1, SINT8]], MINUS_ONE),
  ],
  [
    'FIT: a temperature colder than any',
    FIT_VALUE,
    fit(GLOBAL_MESSAGE.record, [[record.temperature, 2, SINT16]], bytes.u16(0x8000)),
  ],
  [
    'FIT: a time below zero',
    FIT_VALUE,
    fit(GLOBAL_MESSAGE.record, [[FIELD.timestamp, 1, SINT8]], MINUS_ONE),
  ],
  ['FIT: half a position', FIT_VALUE, fit(GLOBAL_MESSAGE.record, [LATITUDE], bytes.u32(1000))],
  [
    'FIT: a latitude past the pole',
    FIT_VALUE,
    fit(GLOBAL_MESSAGE.record, [LATITUDE, LONGITUDE], [...PAST_THE_POLE, ...bytes.u32(1)]),
  ],
  [
    'FIT: a lap’s time below zero',
    FIT_VALUE,
    fit(GLOBAL_MESSAGE.lap, [[lap.totalElapsedTime, 1, SINT8]], MINUS_ONE),
  ],
  [
    'FIT: a summary’s time below zero',
    FIT_VALUE,
    fit(GLOBAL_MESSAGE.activity, [[activity.totalTimerTime, 1, SINT8]], MINUS_ONE),
  ],
  [
    'FIT: a heart rate event below zero',
    FIT_VALUE,
    fit(GLOBAL_MESSAGE.hr, [[hr.eventTimestamp, 1, SINT8]], MINUS_ONE),
  ],
  [
    'FIT route: half a position',
    FIT_VALUE,
    fitRoute(GLOBAL_MESSAGE.record, [LATITUDE], bytes.u32(1000)),
  ],
  [
    'FIT route: a latitude past the pole',
    FIT_VALUE,
    fitRoute(GLOBAL_MESSAGE.record, [LATITUDE, LONGITUDE], [...PAST_THE_POLE, ...bytes.u32(1)]),
  ],
  [
    'FIT route: an altitude below the field',
    FIT_VALUE,
    fitRoute(
      GLOBAL_MESSAGE.record,
      [LATITUDE, LONGITUDE, [record.altitude, 1, SINT8]],
      [...bytes.u32(6000), ...bytes.u32(6000), ...MINUS_ONE],
    ),
  ],
  [
    'FIT route: a height no road is at',
    FIT_VALUE,
    fitRoute(
      GLOBAL_MESSAGE.record,
      [LATITUDE, LONGITUDE, [record.altitude, 2, UINT16]],
      [...bytes.u32(6000), ...bytes.u32(6000), ...bytes.u16(65_000)],
    ),
  ],
];

beforeEach(() => {
  built.faults = 0;
  built.units = 0;
});

describe('a file with more bad values than the list keeps faults', () => {
  it.each(CASES)('has the kept ones made and no more: %s', (_what, code, read) => {
    const { faults } = read();
    expect(faults.map((fault) => fault.code)).toEqual(
      Array.from({ length: MAXIMUM_FAULTS_PER_CODE }, () => code),
    );
    expect(built.faults).toBe(MAXIMUM_FAULTS_PER_CODE);
    // The domain's own error, where it is the domain that refuses the value.
    expect(built.units).toBeLessThanOrEqual(MAXIMUM_FAULTS_PER_CODE);
  });

  it('counts what the domain refuses, for the cases it does', () => {
    const [, , read] = CASES[1] ?? [];
    read?.();
    expect(built.units).toBe(MAXIMUM_FAULTS_PER_CODE);
  });

  it('has a file’s second identity said of as many as are kept: FIT', () => {
    const file = repeated(GLOBAL_MESSAGE.fileId, [[FIELD.fileId.type, 1, UINT8]], [4]).finish();
    const { faults, activity: decoded } = decodeFitActivity(file);
    expect(faults).toHaveLength(MAXIMUM_FAULTS_PER_CODE);
    expect(faults[0]?.code).toBe('duplicate-file-id');
    expect(decoded.fileId?.type).toBe(4);
    expect(built.faults).toBe(MAXIMUM_FAULTS_PER_CODE);
  });

  it('has a compressed time with nothing before it said of as many as are kept: FIT', () => {
    const file = new FitBytes().definition(0, GLOBAL_MESSAGE.record, [
      { number: record.heartRate, size: 1, baseType: UINT8 },
    ]);
    for (let index = 0; index < OVER; index += 1) file.compressed(0, 1, [100]);
    const { faults } = decodeFitActivity(file.finish());
    expect(faults).toHaveLength(MAXIMUM_FAULTS_PER_CODE);
    // Once for each of the decoder's two walks of the file.
    expect(built.faults).toBe(2 * MAXIMUM_FAULTS_PER_CODE);
  });
});
