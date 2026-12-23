// SPDX-License-Identifier: Apache-2.0

/**
 * What each reader does with more points than it takes: it refuses the file at
 * the first one past the limit, and reads nothing after it. The limit is five
 * here, through a module mock, so no file of a million points is built; the
 * number itself is `point-limit.test.ts`'s.
 */

import { describe, expect, it, vi } from 'vitest';

vi.mock('./point-limit', () => ({ MAXIMUM_POINTS: 5 }));

const { FitDecodeError } = await import('./decode/errors');
const { FIELD, GLOBAL_MESSAGE } = await import('./decode/profile');
const { bytes, FitBytes } = await import('./decode/testing/fit-bytes');
const { decodeFitRoute } = await import('./route/fit-route');
const { decodeGpxRoute, gpxRouteOutline } = await import('./route/gpx-route');
const { decodeTcxRoute } = await import('./route/tcx-route');
const { ActivityXmlError } = await import('./xml/errors');
const { decodeGpx } = await import('./xml/gpx');
const { decodeTcx } = await import('./xml/tcx');
const { trackPointsOf } = await import('./xml/track');

const LIMIT = 5;

/** `count` of something, each told from the last. */
function each(count: number, make: (longitude: string) => string): string {
  return Array.from({ length: count }, (_, index) => make((0.5 + index / 1000).toFixed(3))).join(
    '',
  );
}
const gpxPoints = (count: number, element = 'trkpt'): string =>
  each(count, (at) => `<${element} lat="0.5" lon="${at}"><ele>1</ele></${element}>`);
const place = (at: string): string =>
  `<Position><LatitudeDegrees>0.5</LatitudeDegrees><LongitudeDegrees>${at}</LongitudeDegrees></Position>`;
const tcxPoints = (count: number): string =>
  each(count, (at) => `<Trackpoint>${place(at)}<AltitudeMeters>1</AltitudeMeters></Trackpoint>`);
const coursePoints = (count: number): string =>
  each(count, (at) => `<CoursePoint>${place(at)}</CoursePoint>`);

const gpx = (inside: string): string => `<gpx>${inside}</gpx>`;
const track = (inside: string): string => gpx(`<trk><trkseg>${inside}</trkseg></trk>`);
const ride = (inside: string): string =>
  '<TrainingCenterDatabase><Activities><Activity Sport="Biking">' +
  `<Lap><Track>${inside}</Track></Lap></Activity></Activities></TrainingCenterDatabase>`;
const course = (inside: string): string =>
  `<TrainingCenterDatabase><Courses><Course>${inside}</Course></Courses></TrainingCenterDatabase>`;

function refusal(read: () => unknown): InstanceType<typeof ActivityXmlError> {
  try {
    read();
  } catch (cause) {
    if (cause instanceof ActivityXmlError) return cause;
    throw cause;
  }
  throw new Error('the document was read, and it was not supposed to be');
}

type Reader = readonly [
  name: string,
  read: (text: string) => unknown,
  wrap: (inside: string) => string,
  points: (count: number) => string,
];

const READERS: readonly Reader[] = [
  ['decodeGpx', decodeGpx, track, gpxPoints],
  ['decodeGpxRoute', (text) => decodeGpxRoute(text), track, gpxPoints],
  ['gpxRouteOutline', gpxRouteOutline, track, gpxPoints],
  ['decodeTcx', decodeTcx, ride, tcxPoints],
  [
    'decodeTcxRoute',
    (text) => decodeTcxRoute(text),
    (inside) => course(`<Track>${inside}</Track>`),
    tcxPoints,
  ],
];

describe('a document with more points than a reader takes', () => {
  it.each(READERS)('is read with exactly as many: %s', (_name, read, wrap, points) => {
    expect(() => read(wrap(points(LIMIT)))).not.toThrow();
  });

  it.each(READERS)(
    'is refused at the first one past them, and nothing after it is read: %s',
    (_name, read, wrap, points) => {
      // What follows the sixth point is no document at all, and is not met.
      const text = wrap(`${points(LIMIT + 1)}</nothing><!DOCTYPE`);
      const error = refusal(() => read(text));
      expect(error.code).toBe('too-many-points');
      const element = points(1).slice(0, points(1).search(/[ >]/));
      let sixth = -1;
      for (let index = 0; index <= LIMIT; index += 1) sixth = text.indexOf(element, sixth + 1);
      expect(error.characterOffset).toBe(sixth);
    },
  );

  it('is refused in words that name the limit and no place', () => {
    const { message } = refusal(() => decodeGpx(track(gpxPoints(LIMIT + 1))));
    expect(message).toContain('more than 5 points');
    expect(message).not.toMatch(/0\.50/);
  });

  it('counts across segments and laps, and a <rte> with a <trk>', () => {
    const three = gpxPoints(3);
    const both = gpx(`<rte>${gpxPoints(3, 'rtept')}</rte><trk><trkseg>${three}</trkseg></trk>`);
    const segments = gpx(`<trk>${`<trkseg>${three}</trkseg>`.repeat(2)}</trk>`);
    for (const text of [both, segments]) {
      for (const read of [decodeGpx, gpxRouteOutline]) {
        expect(refusal(() => read(text)).code).toBe('too-many-points');
      }
    }
    const laps = ride(`${tcxPoints(3)}</Track></Lap><Lap><Track>${tcxPoints(3)}`);
    expect(refusal(() => decodeTcx(laps)).code).toBe('too-many-points');
  });

  it('counts a course’s points of both kinds, and only of the course that is read', () => {
    const line = `<Track>${tcxPoints(3)}</Track>`;
    expect(decodeTcxRoute(course(line + coursePoints(2))).coursePoints).toHaveLength(2);
    expect(refusal(() => decodeTcxRoute(course(line + coursePoints(3)))).code).toBe(
      'too-many-points',
    );
    const second = course(`${line}</Course><Course><Track>${tcxPoints(9)}</Track>`);
    expect(() => decodeTcxRoute(second)).not.toThrow();
  });

  it('does not count a point that is not held: one outside any segment or lap', () => {
    const outside = gpx(`<trk>${gpxPoints(9)}<trkseg>${gpxPoints(LIMIT)}</trkseg></trk>`);
    expect(trackPointsOf(decodeGpx(outside).activity)).toHaveLength(LIMIT);
    expect(gpxRouteOutline(outside).rideable).toBe(true);
    const noLap = ride(tcxPoints(LIMIT)).replace('<Lap>', `<Track>${tcxPoints(9)}</Track><Lap>`);
    expect(trackPointsOf(decodeTcx(noLap).activity)).toHaveLength(LIMIT);
  });
});

describe('a FIT file read as a route, with more points than are taken', () => {
  const SINT32 = 0x85;
  const position = (message: 'record' | 'coursePoint') => [
    { number: FIELD[message].positionLatitude, size: 4, baseType: SINT32 },
    { number: FIELD[message].positionLongitude, size: 4, baseType: SINT32 },
  ];
  function file(line: number, course: number): Uint8Array {
    const built = new FitBytes()
      .definition(0, GLOBAL_MESSAGE.record, [
        ...position('record'),
        { number: FIELD.record.altitude, size: 2, baseType: 0x84 },
      ])
      .definition(1, GLOBAL_MESSAGE.coursePoint, position('coursePoint'));
    for (let index = 0; index < line; index += 1) {
      built.data(0, [...bytes.u32(6000), ...bytes.u32(6000 * (index + 1)), ...bytes.u16(2500)]);
    }
    for (let index = 0; index < course; index += 1) {
      built.data(1, [...bytes.u32(6000), ...bytes.u32(6000)]);
    }
    return built.finish();
  }

  it.each([
    ['of its line', LIMIT, 0],
    ['of both kinds', 3, 2],
  ])('is read with exactly as many %s, and refused with one more', (_what, line, marks) => {
    expect(decodeFitRoute(file(line, marks)).coursePoints).toHaveLength(marks);
    const over = file(marks === 0 ? line + 1 : line, marks === 0 ? 0 : marks + 1);
    let error: unknown;
    try {
      decodeFitRoute(over);
    } catch (cause) {
      error = cause;
    }
    expect(error).toBeInstanceOf(FitDecodeError);
    expect((error as InstanceType<typeof FitDecodeError>).code).toBe('too-many-points');
  });
});
