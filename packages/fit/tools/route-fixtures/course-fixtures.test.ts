// SPDX-License-Identifier: Apache-2.0

/**
 * #2740's acceptance criteria, against the **committed** course fixtures.
 *
 * Read off disk, for `xml-corpus.test.ts`'s reason: what is asserted has to be
 * the artefact that is committed, not the string the generator holds.
 *
 * 1. The fixtures are synthetic and inside `NULL-ISLAND` (ADR 0004 decision G),
 *    and the directory holds exactly what `course-fixtures.ts` generates.
 * 2. The valid TCX and FIT courses decode to the shape a GPX route decodes to,
 *    with their course points kept — and to the same route as each other.
 * 3. The XXE course decodes without resolving the entity, and with no file or
 *    network read; the billion-laughs course is refused in bounded time and
 *    memory.
 * 4. The truncated and lying FIT courses are refused, with a message that
 *    contains no coordinate.
 */

import fs, { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  latitudeSemicircles,
  longitudeSemicircles,
  semicirclesToPosition,
} from '@onyourleft/domain';

import { readFitContainer } from '../../src/decode/container';
import { FitDecodeError } from '../../src/decode/errors';
import { FIELD, GLOBAL_MESSAGE } from '../../src/decode/profile';
import { decodeFitRoute } from '../../src/route/fit-route';
import { decodeGpxRoute } from '../../src/route/gpx-route';
import { decodeTcxRoute } from '../../src/route/tcx-route';
import {
  assertInsideSyntheticTestRegion,
  syntheticTestRegionOf,
} from '../../src/synthetic-test-regions';
import { ActivityXmlError } from '../../src/xml/errors';
import { positionsInXmlText } from '../fixture-corpus/read-positions';
import {
  buildRouteFixtures,
  COURSE_NAME,
  COURSE_POINT_COUNT,
  COURSE_POINTS,
  coursePosition,
  ROUTE_FIXTURES_DIRECTORY,
} from './course-fixtures';

const fixtures = buildRouteFixtures();

function bytes(name: string): Uint8Array {
  return Uint8Array.from(readFileSync(join(ROUTE_FIXTURES_DIRECTORY, name)));
}

function text(name: string): string {
  return readFileSync(join(ROUTE_FIXTURES_DIRECTORY, name), 'utf8');
}

function thrownBy(read: () => unknown): unknown {
  try {
    read();
  } catch (cause) {
    return cause;
  }
  throw new Error('the fixture was accepted, and it was not supposed to be');
}

/** Every way a coordinate of this course could be spelled in a message. */
function coordinateSpellings(): string[] {
  const spellings: string[] = [];
  for (let index = 0; index < COURSE_POINT_COUNT; index += 1) {
    const { latitude, longitude } = coursePosition(index);
    for (const value of [latitude, longitude]) {
      spellings.push(value.toFixed(4), String(value));
      spellings.push(String(Math.round(value / (180 / 2 ** 31))));
    }
  }
  return spellings;
}

describe('the course fixture directory', () => {
  it('holds exactly the generated fixtures, and nothing else', () => {
    expect(readdirSync(ROUTE_FIXTURES_DIRECTORY).sort()).toEqual(
      fixtures.map((fixture) => fixture.name).sort(),
    );
  });

  it.each(fixtures.map((fixture) => [fixture.name] as const))(
    '%s on disk is byte-identical to a fresh generation',
    (name) => {
      const built = fixtures.find((fixture) => fixture.name === name);
      expect([...bytes(name)]).toEqual([...(built?.bytes ?? new Uint8Array(0))]);
    },
  );

  it.each(
    fixtures.filter((fixture) => fixture.name.endsWith('.tcx')).map((f) => [f.name] as const),
  )('every coordinate in %s is inside NULL-ISLAND', (name) => {
    const positions = positionsInXmlText(text(name));
    expect(positions.length).toBeGreaterThan(COURSE_POINT_COUNT);
    positions.forEach((position, index) => {
      assertInsideSyntheticTestRegion(position, name, index);
      expect(syntheticTestRegionOf(position)?.id).toBe('NULL-ISLAND');
    });
  });

  it.each(
    fixtures.filter((fixture) => fixture.name.endsWith('.fit')).map((f) => [f.name] as const),
  )('every coordinate in %s is inside NULL-ISLAND', (name) => {
    const pairs: Record<number, readonly [number, number]> = {
      [GLOBAL_MESSAGE.record]: [FIELD.record.positionLatitude, FIELD.record.positionLongitude],
      [GLOBAL_MESSAGE.coursePoint]: [
        FIELD.coursePoint.positionLatitude,
        FIELD.coursePoint.positionLongitude,
      ],
    };
    let count = 0;
    for (const message of readFitContainer(bytes(name)).messages) {
      const pair = pairs[message.globalMessageNumber];
      if (pair === undefined) continue;
      const latitude = message.fields.find((field) => field.number === pair[0])?.numeric;
      const longitude = message.fields.find((field) => field.number === pair[1])?.numeric;
      expect(latitude, name).toBeDefined();
      expect(longitude, name).toBeDefined();
      const position = semicirclesToPosition(
        latitudeSemicircles(latitude ?? 0),
        longitudeSemicircles(longitude ?? 0),
      );
      assertInsideSyntheticTestRegion(position, name, count);
      expect(syntheticTestRegionOf(position)?.id).toBe('NULL-ISLAND');
      count += 1;
    }
    expect(count).toBeGreaterThan(10);
  });
});

describe('the two valid courses', () => {
  const tcx = decodeTcxRoute(text('course.tcx'));
  const fit = decodeFitRoute(bytes('course.fit'));

  it('decode to the shape a GPX route decodes to', () => {
    const gpx = decodeGpxRoute(
      '<?xml version="1.0"?><gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1">' +
        '<rte><rtept lat="0.1" lon="0.1"><ele>1</ele></rtept>' +
        '<rtept lat="0.1" lon="0.101"><ele>2</ele></rtept></rte></gpx>',
    );
    expect(Object.keys(tcx).sort()).toEqual(Object.keys(gpx).sort());
    expect(Object.keys(fit).sort()).toEqual(Object.keys(gpx).sort());
    expect(Object.keys(tcx.profile).sort()).toEqual(Object.keys(gpx.profile).sort());
    expect(Object.keys(fit.profile).sort()).toEqual(Object.keys(gpx.profile).sort());
  });

  it.each([
    ['course.tcx', tcx],
    ['course.fit', fit],
  ] as const)('%s keeps its name and its course points, in order', (_name, decoded) => {
    expect(decoded.name).toBe(COURSE_NAME);
    expect(decoded.faults).toEqual([]);
    expect(decoded.coursePoints.map((point) => [point.name, point.kind])).toEqual([
      ['Start', 'generic'],
      ['Turn left', 'left'],
      ['Top', 'summit'],
      ['Water', 'water'],
    ]);
    decoded.coursePoints.forEach((point, index) => {
      const expected = coursePosition(COURSE_POINTS[index]?.index ?? -1);
      expect(point.position.latitude).toBeCloseTo(expected.latitude, 6);
      expect(point.position.longitude).toBeCloseTo(expected.longitude, 6);
    });
  });

  it('describe the same route: one length, one climb, one line', () => {
    expect(fit.profile.totalDistance).toBeGreaterThan(1500);
    expect(Math.abs(fit.profile.totalDistance - tcx.profile.totalDistance)).toBeLessThan(1);
    expect(fit.profile.totalAscent).toBeCloseTo(tcx.profile.totalAscent, 6);
    expect(fit.profile.positions).toHaveLength(tcx.profile.positions.length);
  });
});

describe('the XXE course', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('is refused without resolving the entity, and reads no file and no network', () => {
    const document = text('xxe-external-entity-course.tcx');
    expect(document).toContain('<!ENTITY xxe SYSTEM "file:///etc/passwd">');
    expect(document).toContain('<Name>&xxe;</Name>');

    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const reads = [
      vi.spyOn(fs, 'readFileSync'),
      vi.spyOn(fs, 'readFile'),
      vi.spyOn(fs, 'openSync'),
      vi.spyOn(fs, 'open'),
      vi.spyOn(fs, 'createReadStream'),
      vi.spyOn(fs.promises, 'readFile'),
      vi.spyOn(fs.promises, 'open'),
    ];

    const error = thrownBy(() => decodeTcxRoute(document));

    expect(fetch).not.toHaveBeenCalled();
    for (const read of reads) expect(read).not.toHaveBeenCalled();
    expect(error).toBeInstanceOf(ActivityXmlError);
    expect((error as ActivityXmlError).code).toBe('doctype-forbidden');
    expect((error as ActivityXmlError).message).not.toContain('/etc/passwd');
    expect((error as ActivityXmlError).message).not.toContain('xxe');
  });

  it('would still not resolve the entity with its DOCTYPE stripped', () => {
    const stripped = text('xxe-external-entity-course.tcx').replace(/<!DOCTYPE[\s\S]*?\]>\n/, '');
    expect(stripped).toContain('&xxe;');
    const error = thrownBy(() => decodeTcxRoute(stripped));
    expect((error as ActivityXmlError).code).toBe('unknown-entity');
  });
});

describe('the billion-laughs course', () => {
  it('is refused within a bounded time and memory', () => {
    const document = text('billion-laughs-course.tcx');
    expect(document).toContain('<!ENTITY lol9 ');
    expect(document).toContain('&lol9;');
    // Expanded, `&lol9;` is 10^9 copies of "lol": three gigabytes. The file is
    // under sixteen kilobytes.
    expect(document.length).toBeLessThan(16 * 1024);

    const heapBefore = process.memoryUsage().heapUsed;
    const started = performance.now();
    const error = thrownBy(() => decodeTcxRoute(document));
    const elapsed = performance.now() - started;
    const grown = process.memoryUsage().heapUsed - heapBefore;

    expect((error as ActivityXmlError).code).toBe('doctype-forbidden');
    expect(elapsed).toBeLessThan(50);
    expect(grown).toBeLessThan(32 * 1024 * 1024);
  });
});

describe('the damaged FIT courses', () => {
  it.each([
    ['truncated-record-course.fit', 'truncated-record'],
    ['lying-size-header-course.fit', 'truncated-file'],
  ] as const)('%s is refused as %s, naming no coordinate', (name, code) => {
    const error = thrownBy(() => decodeFitRoute(bytes(name)));
    expect(error).toBeInstanceOf(FitDecodeError);
    expect((error as FitDecodeError).code).toBe(code);
    const message = (error as FitDecodeError).message;
    for (const spelling of coordinateSpellings()) expect(message).not.toContain(spelling);
  });

  it('is not refused for a reason other than the damage', () => {
    // The undamaged file the two were cut from imports, so the refusals above
    // are about the cut and the lie rather than about the course.
    expect(() => decodeFitRoute(bytes('course.fit'))).not.toThrow();
  });
});
