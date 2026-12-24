// SPDX-License-Identifier: Apache-2.0

/**
 * `decodeTcxRoute`'s shapes — #2740. The committed course fixtures, valid and
 * hostile, are asserted in `tools/route-fixtures/course-fixtures.test.ts`;
 * these are inline because each is a shape rather than a route.
 */

import { describe, expect, it } from 'vitest';

import { RouteError } from '@onyourleft/domain';

import { ActivityXmlError } from '../xml/errors';
import { decodeTcxRoute } from './tcx-route';

const HEAD =
  '<?xml version="1.0" encoding="UTF-8"?>\n' +
  '<TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2">';
const TAIL = '</TrainingCenterDatabase>';

function trackpoints(count: number, start = 0.1, elevation = true): string {
  return Array.from({ length: count }, (_, index) => {
    const altitude = elevation ? `<AltitudeMeters>${String(10 + index)}</AltitudeMeters>` : '';
    return (
      '<Trackpoint><Position>' +
      '<LatitudeDegrees>0.2</LatitudeDegrees>' +
      `<LongitudeDegrees>${String(start + index * 0.0003)}</LongitudeDegrees>` +
      `</Position>${altitude}</Trackpoint>`
    );
  }).join('');
}

function course(body: string, name = '<Name>Loop</Name>'): string {
  return `${HEAD}<Courses><Course>${name}<Lap><Intensity>Active</Intensity></Lap>${body}</Course></Courses>${TAIL}`;
}

function coursePoint(inner: string): string {
  return `<CoursePoint>${inner}</CoursePoint>`;
}

const PLACE =
  '<Position><LatitudeDegrees>0.2</LatitudeDegrees><LongitudeDegrees>0.1</LongitudeDegrees></Position>';

function raised(read: () => unknown): unknown {
  try {
    read();
  } catch (error) {
    return error;
  }
  throw new Error('expected a refusal, and nothing was thrown');
}

describe('a course', () => {
  it('reads the points of its <Track>, which sits beside the <Lap>, not inside it', () => {
    const decoded = decodeTcxRoute(course(`<Track>${trackpoints(20)}</Track>`));
    expect(decoded.name).toBe('Loop');
    // 19 steps of 0.0003 degrees at the equator is about 634 m.
    expect(decoded.profile.totalDistance).toBeGreaterThan(600);
    expect(decoded.profile.totalDistance).toBeLessThan(660);
    expect(decoded.coursePoints).toEqual([]);
    expect(decoded.faults).toEqual([]);
  });

  it('takes its name from <Course><Name>, not from the <Creator> or a course point', () => {
    const decoded = decodeTcxRoute(
      course(
        `<Track>${trackpoints(5)}</Track>${coursePoint(`<Name>Cafe</Name>${PLACE}`)}` +
          '<Creator><Name>Some planner</Name></Creator>',
        '',
      ),
    );
    expect(decoded.name).toBeUndefined();
  });

  it('reads only the first course of several, rather than joining them with a straight line', () => {
    const first = `<Course><Name>One</Name><Track>${trackpoints(10)}</Track></Course>`;
    const second = `<Course><Name>Two</Name><Track>${trackpoints(10, 0.5)}</Track>${coursePoint(`<Name>Far</Name>${PLACE}`)}</Course>`;
    const decoded = decodeTcxRoute(`${HEAD}<Courses>${first}${second}</Courses>${TAIL}`);
    const alone = decodeTcxRoute(course(`<Track>${trackpoints(10)}</Track>`, '<Name>One</Name>'));
    expect(decoded.name).toBe('One');
    expect(decoded.profile.totalDistance).toBeCloseTo(alone.profile.totalDistance, 6);
    expect(decoded.coursePoints).toEqual([]);
  });

  it('does not borrow the second course’s name for an unnamed first one', () => {
    const first = `<Course><Track>${trackpoints(10)}</Track></Course>`;
    const second = `<Course><Name>Two</Name><Track>${trackpoints(10, 0.5)}</Track></Course>`;
    const decoded = decodeTcxRoute(`${HEAD}<Courses>${first}${second}</Courses>${TAIL}`);
    expect(decoded.name).toBeUndefined();
  });

  it('reads a recorded ride’s TCX too, whose points sit inside a lap', () => {
    const decoded = decodeTcxRoute(
      `${HEAD}<Activities><Activity Sport="Biking"><Id>2024-01-01T00:00:00Z</Id>` +
        `<Lap StartTime="2024-01-01T00:00:00Z"><Track>${trackpoints(20)}</Track></Lap>` +
        `</Activity></Activities>${TAIL}`,
    );
    expect(decoded.name).toBeUndefined();
    expect(decoded.profile.totalDistance).toBeGreaterThan(600);
  });
});

describe('course points', () => {
  it('keeps name, kind and position, in file order', () => {
    const decoded = decodeTcxRoute(
      course(
        `<Track>${trackpoints(5)}</Track>` +
          coursePoint(`<Name>Climb</Name>${PLACE}<PointType>Summit</PointType>`) +
          coursePoint(`<Name> Turn </Name>${PLACE}<PointType>First Aid</PointType>`) +
          coursePoint(`${PLACE}<PointType>Hors Category</PointType>`),
      ),
    );
    expect(decoded.coursePoints).toEqual([
      { name: 'Climb', kind: 'summit', position: { latitude: 0.2, longitude: 0.1 } },
      { name: 'Turn', kind: 'first-aid', position: { latitude: 0.2, longitude: 0.1 } },
      { name: undefined, kind: 'hors-category', position: { latitude: 0.2, longitude: 0.1 } },
    ]);
  });

  it('keeps a point whose type the schema does not admit, as generic, with a fault', () => {
    const decoded = decodeTcxRoute(
      course(
        `<Track>${trackpoints(5)}</Track>${coursePoint(`${PLACE}<PointType>Uphill</PointType>`)}`,
      ),
    );
    expect(decoded.coursePoints[0]?.kind).toBe('generic');
    expect(decoded.faults.map((fault) => fault.message).join()).toContain('PointType');
  });

  it('drops a point with no position, and one with half of one, with a fault for the half', () => {
    const decoded = decodeTcxRoute(
      course(
        `<Track>${trackpoints(5)}</Track>` +
          coursePoint('<Name>Nowhere</Name>') +
          coursePoint(
            '<Name>Half</Name><Position><LatitudeDegrees>0.2</LatitudeDegrees></Position>',
          ),
      ),
    );
    expect(decoded.coursePoints).toEqual([]);
    expect(decoded.faults).toHaveLength(1);
    expect(decoded.faults[0]?.message).toContain('CoursePoint');
  });

  it('drops a point outside the range a position can take, naming no number', () => {
    const decoded = decodeTcxRoute(
      course(
        `<Track>${trackpoints(5)}</Track>` +
          coursePoint(
            '<Position><LatitudeDegrees>91.25</LatitudeDegrees>' +
              '<LongitudeDegrees>0.1</LongitudeDegrees></Position>',
          ),
      ),
    );
    expect(decoded.coursePoints).toEqual([]);
    expect(decoded.faults[0]?.message).not.toContain('91.25');
  });
});

describe('a document that is not a route', () => {
  it('a course with no track points says what was looked for', () => {
    const error = raised(() => decodeTcxRoute(course('')));
    expect(error).toBeInstanceOf(RouteError);
    expect((error as RouteError).code).toBe('too-few-points');
    expect((error as RouteError).message).toContain('<Track>');
  });

  it.each([
    ['on the antimeridian', ['0', '180'], ['0', '-180']],
    ['at a pole', ['90', '0'], ['90', '1']],
    ['a hair apart', ['0.5', '0.5'], ['0.5', '0.5000000001']],
  ])('one place written as two has no length: %s', (_what, ...places) => {
    const track = places.map(
      ([latitude = '', longitude = '']) =>
        `<Trackpoint><Position><LatitudeDegrees>${latitude}</LatitudeDegrees>` +
        `<LongitudeDegrees>${longitude}</LongitudeDegrees></Position>` +
        '<AltitudeMeters>3</AltitudeMeters></Trackpoint>',
    );
    const error = raised(() => decodeTcxRoute(course(`<Track>${track.join('')}</Track>`)));
    expect(error).toBeInstanceOf(RouteError);
    expect((error as RouteError).code).toBe('no-distance');
  });

  it('track points with no positions say how many there were', () => {
    const error = raised(() =>
      decodeTcxRoute(
        course('<Track><Trackpoint><AltitudeMeters>3</AltitudeMeters></Trackpoint></Track>'),
      ),
    );
    expect((error as RouteError).code).toBe('too-few-points');
    expect((error as RouteError).message).toContain('1 route points');
  });

  it('a point with half a position is dropped with a fault that names no number', () => {
    const decoded = decodeTcxRoute(
      course(
        `<Track>${trackpoints(5)}<Trackpoint><Position><LatitudeDegrees>0.75</LatitudeDegrees>` +
          `</Position></Trackpoint>${trackpoints(5, 0.2)}</Track>`,
      ),
    );
    expect(decoded.faults).toHaveLength(1);
    expect(decoded.faults[0]?.message).not.toContain('0.75');
  });

  it('a course with no elevation anywhere is refused rather than ridden flat', () => {
    const error = raised(() =>
      decodeTcxRoute(course(`<Track>${trackpoints(5, 0.1, false)}</Track>`)),
    );
    expect((error as RouteError).code).toBe('no-elevation');
  });

  it('a root that is not <TrainingCenterDatabase> is refused', () => {
    const error = raised(() => decodeTcxRoute('<gpx></gpx>'));
    expect(error).toBeInstanceOf(ActivityXmlError);
    expect((error as ActivityXmlError).code).toBe('wrong-root-element');
  });

  it('a DOCTYPE is refused by the shared reader before anything in it is read', () => {
    const error = raised(() =>
      decodeTcxRoute(`<!DOCTYPE x [<!ENTITY a "b">]>${course(`<Track>${trackpoints(5)}</Track>`)}`),
    );
    expect((error as ActivityXmlError).code).toBe('doctype-forbidden');
  });
});
