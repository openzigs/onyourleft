// SPDX-License-Identifier: Apache-2.0

/**
 * #89's fourth criterion, and the `<trk>`/`<rte>` precedence it rests on.
 *
 * > A malformed or empty GPX is rejected with an actionable message naming the
 * > problem, not a crash and not a silently empty route.
 *
 * Every document here is inline rather than committed, because each is a
 * *shape* rather than a route — three points is enough to be malformed in a
 * particular way. The one real route is the committed fixture, asserted in
 * `tools/fixture-corpus/route-corpus.test.ts`.
 */

import { describe, expect, it } from 'vitest';

import type { RoutePoint } from '@onyourleft/domain';
import { RouteError, routeLengthMetres } from '@onyourleft/domain';

import { ActivityXmlError } from '../xml/errors';
import { decodeGpx } from '../xml/gpx';
import { trackPointsOf } from '../xml/track';
import { decodeGpxRoute, gpxRouteOutline } from './gpx-route';

const HEAD = '<?xml version="1.0" encoding="UTF-8"?>';
const OPEN = '<gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1">';

function route(body: string): string {
  return `${HEAD}\n${OPEN}\n${body}\n</gpx>\n`;
}

/** Points on a straight line east, about 30 m apart, climbing 1 m each. */
function points(count: number, element: 'rtept' | 'trkpt', elevation = true): string {
  return Array.from({ length: count }, (_, index) => {
    const ele = elevation ? `<ele>${String(10 + index)}</ele>` : '';
    return `<${element} lat="0.5" lon="${String(0.5 + index * 0.0003)}">${ele}</${element}>`;
  }).join('\n');
}

function raised(read: () => unknown): unknown {
  try {
    read();
  } catch (error) {
    return error;
  }
  throw new Error('expected a refusal, and nothing was thrown');
}

/** The one number of {@link gpxRouteOutline} most of these are about. */
const gpxRouteLengthMetres = (text: string): number => gpxRouteOutline(text).lengthMetres;

describe('a document that is not a route', () => {
  it('an empty <gpx> says what was looked for and where', () => {
    const error = raised(() => decodeGpxRoute(route('')));
    expect(error).toBeInstanceOf(RouteError);
    expect((error as RouteError).code).toBe('too-few-points');
    expect((error as RouteError).message).toContain('<rte>');
    expect((error as RouteError).message).toContain('<trk>');
  });

  it('a route whose points carry no coordinates says how many it found', () => {
    const error = raised(() =>
      decodeGpxRoute(route('<rte><rtept><ele>10</ele></rtept><rtept><ele>11</ele></rtept></rte>')),
    );
    expect((error as RouteError).code).toBe('too-few-points');
    expect((error as RouteError).message).toContain('2 route points');
    expect((error as RouteError).message).toContain('lat');
  });

  it('a route with no elevation anywhere is refused rather than ridden flat', () => {
    const error = raised(() => decodeGpxRoute(route(`<rte>${points(5, 'rtept', false)}</rte>`)));
    expect((error as RouteError).code).toBe('no-elevation');
  });

  it('a single point is refused rather than becoming a route of length zero', () => {
    const error = raised(() => decodeGpxRoute(route(`<rte>${points(1, 'rtept')}</rte>`)));
    expect((error as RouteError).code).toBe('too-few-points');
  });
});

describe('a route longer than a profile is built for', () => {
  /** Points on the equator at the longitudes given, a metre up. */
  function equator(longitudes: readonly number[]): string {
    return route(
      `<rte>${longitudes
        .map((longitude) => `<rtept lat="0" lon="${String(longitude)}"><ele>1</ele></rtept>`)
        .join('')}</rte>`,
    );
  }

  it('is refused by its length, in a sentence with no place in it', () => {
    // Two points 91 degrees of longitude apart: about 10 100 km.
    const error = raised(() => decodeGpxRoute(equator([0.25, 91.25])));
    expect(error).toBeInstanceOf(RouteError);
    expect((error as RouteError).code).toBe('too-long');
    expect((error as RouteError).message).not.toMatch(/0\.25|91\.25/);
  });

  it('is refused by the length of its whole line, wherever its ends are', () => {
    const longitudes = Array.from({ length: 31 }, (_, index) => (index % 2 === 0 ? 0 : 9));
    expect((raised(() => decodeGpxRoute(equator(longitudes))) as RouteError).code).toBe('too-long');
  });

  it('can be measured without building anything, to the length its profile would have', () => {
    const text = route(`<rte>${points(40, 'rtept')}</rte>`);
    expect(gpxRouteLengthMetres(text)).toBe(decodeGpxRoute(text).profile.totalDistance);
    expect(gpxRouteLengthMetres(equator([0, 91]))).toBeGreaterThan(10_000_000);
    expect(gpxRouteLengthMetres(route('<rte></rte>'))).toBe(0);
  });

  it('measures only the points that are a place', () => {
    const text = route(
      '<rte><rtept lat="0" lon="0"><ele>1</ele></rtept><rtept><ele>1</ele></rtept>' +
        '<rtept lat="0" lon="0.001"><ele>1</ele></rtept></rte>',
    );
    expect(gpxRouteLengthMetres(text)).toBeGreaterThan(100);
    expect(gpxRouteLengthMetres(text)).toBeLessThan(120);
  });
});

describe('a route’s length, read on its own', () => {
  /** The length the points `decodeGpx` hands a route would measure. */
  function lengthFromTheDecoder(text: string): number {
    const places: RoutePoint[] = [];
    for (const point of trackPointsOf(decodeGpx(text).activity)) {
      if (point.position !== undefined) {
        places.push({ position: point.position, elevation: undefined });
      }
    }
    return routeLengthMetres(places);
  }

  const at = (element: string, latitude: string, longitude: string, inside = ''): string =>
    `<${element} lat="${latitude}" lon="${longitude}">${inside}</${element}>`;
  const A = at('trkpt', '0.5', '0.5');
  const B = at('trkpt', '0.5', '0.51');
  const C = at('trkpt', '0.52', '0.51');
  const R1 = at('rtept', '0.1', '0.1');
  const R2 = at('rtept', '0.1', '0.3');

  it.each([
    ['one segment', `<trk><trkseg>${A}${B}${C}</trkseg></trk>`],
    [
      'two segments, joined end to start',
      `<trk><trkseg>${A}${B}</trkseg><trkseg>${C}${A}</trkseg></trk>`,
    ],
    ['two tracks', `<trk><trkseg>${A}${B}</trkseg></trk><trk><trkseg>${C}</trkseg></trk>`],
    ['a route alone', `<rte>${R1}${R2}</rte>`],
    ['two routes', `<rte>${R1}${R2}</rte><rte>${R2}${R1}</rte>`],
    ['a track and a route: the track', `<rte>${R1}${R2}</rte><trk><trkseg>${A}${B}</trkseg></trk>`],
    [
      'an empty segment and a route: the track, which is no line',
      `<trk><trkseg/></trk><rte>${R1}${R2}</rte>`,
    ],
    [
      'a track with no segment and a route: the route',
      `<trk><name>n</name></trk><rte>${R1}${R2}</rte>`,
    ],
    ['points outside any segment', `<trk>${A}${B}<trkseg>${B}${C}</trkseg>${A}</trk>`],
    ['a route point inside a segment', `<trk><trkseg>${A}${R2}${C}</trkseg></trk>`],
    ['a point inside a point', `<trk><trkseg>${at('trkpt', '0.5', '0.5', B)}${C}</trkseg></trk>`],
    [
      'a segment inside a point',
      `<trk><trkseg>${A}${at('trkpt', '0.6', '0.6', `<trkseg>${B}</trkseg>`)}${C}</trkseg></trk>`,
    ],
    ['a segment inside a segment', `<trk><trkseg>${A}<trkseg>${B}</trkseg>${C}</trkseg></trk>`],
    [
      'three segments of three points',
      `<trk><trkseg>${A}${B}${C}</trkseg><trkseg>${B}${A}${C}</trkseg><trkseg>${C}${B}${A}</trkseg></trk>`,
    ],
    [
      'a segment a route was opened in, inside a point, after a route: the track',
      `<rte>${R1}${R2}</rte><trk><trkseg>${A}${B}</trkseg><trkseg>${at('trkpt', '0.6', '0.6', '<rte/>')}${C}</trkseg></trk>`,
    ],
    [
      'a route a segment was opened in, inside a point, after a route',
      `<rte>${R1}${R2}</rte><rte>${at('rtept', '0.2', '0.2', '<trkseg/>')}${R2}</rte>`,
    ],
    ['a route inside a segment', `<trk><trkseg>${A}<rte>${R1}${R2}</rte>${C}</trkseg></trk>`],
    [
      'a point with children',
      `<trk><trkseg>${at('trkpt', '0.5', '0.5', '<ele>x</ele><time>never</time><extensions><power>x</power></extensions>')}${B}</trkseg></trk>`,
    ],
    [
      'a latitude that is not a number',
      `<trk><trkseg>${A}${at('trkpt', 'north', '0.6')}${C}</trkseg></trk>`,
    ],
    [
      'a longitude that is not finite',
      `<trk><trkseg>${A}${at('trkpt', '0.6', 'Infinity')}${C}</trkseg></trk>`,
    ],
    ['an empty latitude', `<trk><trkseg>${A}${at('trkpt', ' ', '0.6')}${C}</trkseg></trk>`],
    [
      'half a position',
      `<trk><trkseg>${A}<trkpt lat="0.6"/><trkpt lon="0.6"/><trkpt/>${C}</trkseg></trk>`,
    ],
    [
      'a latitude past the pole',
      `<trk><trkseg>${A}${at('trkpt', '90.0001', '0.6')}${at('trkpt', '-90.0001', '0.6')}${C}</trkseg></trk>`,
    ],
    [
      'a longitude past the antimeridian',
      `<trk><trkseg>${A}${at('trkpt', '0.6', '180.0001')}${at('trkpt', '0.6', '-181')}${C}</trkseg></trk>`,
    ],
    [
      'the poles and the antimeridian themselves',
      `<trk><trkseg>${at('trkpt', '90', '180')}${at('trkpt', '-90', '-180')}${at('trkpt', ' 0 ', '+1e1')}</trkseg></trk>`,
    ],
    [
      'a number written in hexadecimal',
      `<trk><trkseg>${A}${at('trkpt', '0x1', '0.6')}${C}</trkseg></trk>`,
    ],
    [
      'a prefixed coordinate before a plain one',
      `<trk><trkseg>${A}<trkpt xmlns:x="u" x:lat="0.7" lat="0.6" lon="0.6"/>${C}</trkseg></trk>`,
    ],
    ['no points at all', '<metadata><name>n</name></metadata>'],
  ])('is the length of the line the decoder’s points draw: %s', (_what, body) => {
    const text = route(body);
    // To the last bit: the two are one running sum, added up in one order.
    expect(gpxRouteLengthMetres(text)).toBe(lengthFromTheDecoder(text));
  });

  it('is not nothing for the cases above that draw a line', () => {
    expect(gpxRouteLengthMetres(route(`<trk><trkseg>${A}${B}${C}</trkseg></trk>`))).toBeGreaterThan(
      3_000,
    );
    expect(gpxRouteLengthMetres(route(`<trk><trkseg/></trk><rte>${R1}${R2}</rte>`))).toBe(0);
    expect(
      gpxRouteLengthMetres(route(`<trk><name>n</name></trk><rte>${R1}${R2}</rte>`)),
    ).toBeGreaterThan(20_000);
  });

  it.each([
    ['a document cut short', `${HEAD}${OPEN}<trk><trkseg>${A}`],
    ['a document of another kind', '<kml/>'],
    ['a document that declares a DOCTYPE', `<!DOCTYPE gpx>${route('')}`],
    ['text that is not a document', 'not a route'],
  ])('refuses %s exactly as the decoder does', (_what, text) => {
    const fromTheDecoder = raised(() => decodeGpx(text)) as ActivityXmlError;
    const error = raised(() => gpxRouteLengthMetres(text)) as ActivityXmlError;
    expect(error).toBeInstanceOf(ActivityXmlError);
    expect(error.code).toBe(fromTheDecoder.code);
    expect(error.characterOffset).toBe(fromTheDecoder.characterOffset);
  });
});

describe('whether a route can be ridden, read without its profile', () => {
  const at = (longitude: string, inside = ''): string =>
    `<trkpt lat="0.5" lon="${longitude}">${inside}</trkpt>`;
  const track = (...places: string[]): string =>
    route(`<trk><trkseg>${places.join('')}</trkseg></trk>`);
  const HIGH = '<ele>10</ele>';

  it.each([
    ['a line with heights', track(at('0.5', HIGH), at('0.51', HIGH)), true],
    ['a line with one height', track(at('0.5'), at('0.51', HIGH)), true],
    ['a height of nought', track(at('0.5', '<ele>0</ele>'), at('0.51')), true],
    [
      'a height on a later segment',
      route(`<trk><trkseg>${at('0.5')}</trkseg><trkseg>${at('0.51', HIGH)}</trkseg></trk>`),
      true,
    ],
    [
      'a height split by a comment, whole no road’s',
      track(at('0.5', '<ele>90<!-- -->010</ele>'), at('0.51')),
      false,
    ],
    [
      'a height in the extensions',
      track(at('0.5', `<extensions>${HIGH}</extensions>`), at('0.51')),
      true,
    ],
    ['a route with heights', route(`<rte>${points(3, 'rtept')}</rte>`), true],
    ['no points', route(''), false],
    ['one point', track(at('0.5', HIGH)), false],
    ['one place twice', track(at('0.5', HIGH), at('0.5', HIGH)), false],
    ['one place on the antimeridian', track(at('180', HIGH), at('-180', HIGH)), false],
    [
      'one place at a pole',
      route(
        `<rte><rtept lat="90" lon="0">${HIGH}</rtept><rtept lat="90" lon="1">${HIGH}</rtept></rte>`,
      ),
      false,
    ],
    ['two places a hair apart', track(at('0.5', HIGH), at('0.5000000001', HIGH)), false],
    ['a line just under a metre', track(at('0.5', HIGH), at('0.5000089', HIGH)), false],
    ['a line just over a metre', track(at('0.5', HIGH), at('0.5000091', HIGH)), true],
    ['no heights', track(at('0.5'), at('0.51')), false],
    ['a height that is empty', track(at('0.5', '<ele> </ele>'), at('0.51')), false],
    ['a height that is no number', track(at('0.5', '<ele>high</ele>'), at('0.51')), false],
    ['a height no road is at', track(at('0.5', '<ele>9001</ele>'), at('0.51')), false],
    [
      'a height said twice, the second no number',
      track(at('0.5', `${HIGH}<ele>x</ele>`), at('0.51')),
      false,
    ],
    ['a height only on a point with no place', track(at('0.5'), at('0.51'), at('x', HIGH)), false],
    [
      'a height only on the route beside a track',
      route(
        `<rte>${points(3, 'rtept')}</rte><trk><trkseg>${at('0.5')}${at('0.51')}</trkseg></trk>`,
      ),
      false,
    ],
    ['a height outside any point', track(HIGH, at('0.5'), at('0.51')), false],
  ])('is whether a profile is built from it: %s', (_what, text, rideable) => {
    expect(gpxRouteOutline(text).rideable).toBe(rideable);
    let built = true;
    try {
      decodeGpxRoute(text);
    } catch (error) {
      if (!(error instanceof RouteError)) throw error;
      built = false;
    }
    expect(built).toBe(rideable);
  });
});

describe('a line of several segments, within rounding of the shortest one there may be', () => {
  // Nine places on the equator in three segments. Added up from the first
  // place on, the line comes to one side of a metre; each segment on its own
  // and then together, it comes to the other, by the last bit.
  it.each([
    [
      'just under',
      false,
      [0, 5e-7, 11e-7, 23e-7, 39e-7, 56e-7, 63e-7, 74e-7, 8.993203637245379e-6],
    ],
    ['just under', false, [0, 5e-7, 21e-7, 33e-7, 48e-7, 61e-7, 67e-7, 8e-6, 8.993203637245379e-6]],
    ['a metre', true, [0, 5e-7, 1e-6, 18e-7, 31e-7, 43e-7, 51e-7, 58e-7, 8.993203637245379e-6]],
    ['a metre', true, [0, 5e-7, 14e-7, 26e-7, 34e-7, 45e-7, 5e-6, 58e-7, 8.99320363724538e-6]],
  ] as const)(
    'is the same answer from the outline and the profile: %s, %s',
    (_what, built, line) => {
      for (const [segment, point] of [
        ['trkseg', 'trkpt'],
        ['rte', 'rtept'],
      ] as const) {
        const places = line.map(
          (longitude) => `<${point} lat="0" lon="${String(longitude)}"><ele>1</ele></${point}>`,
        );
        const text = route(
          [0, 3, 6]
            .map((from) => `<${segment}>${places.slice(from, from + 3).join('')}</${segment}>`)
            .join(''),
        );
        expect(gpxRouteOutline(text).rideable).toBe(built);
        if (built) {
          expect(decodeGpxRoute(text).profile.totalDistance).toBe(gpxRouteLengthMetres(text));
        } else {
          expect((raised(() => decodeGpxRoute(text)) as RouteError).code).toBe('no-distance');
        }
      }
    },
  );
});

describe('a document that is not well-formed', () => {
  it('is an ActivityXmlError with an offset, not a crash', () => {
    const error = raised(() => decodeGpxRoute(`${HEAD}\n${OPEN}\n<rte><rtept lat="0.5"`));
    expect(error).toBeInstanceOf(ActivityXmlError);
  });

  it('a DOCTYPE is still refused, because the reader is the same one', () => {
    // #89 says reuse the #32 parser and not write a second one. This is what
    // that buys: the route importer inherits the XXE refusal rather than being
    // a second front door with no lock on it.
    const error = raised(() =>
      decodeGpxRoute(
        `${HEAD}\n<!DOCTYPE gpx [<!ENTITY x SYSTEM "file:///etc/passwd">]>\n${OPEN}\n</gpx>`,
      ),
    );
    expect(error).toBeInstanceOf(ActivityXmlError);
  });

  it('a root element that is not <gpx> names what it found instead', () => {
    const error = raised(() => decodeGpxRoute(`${HEAD}\n<kml></kml>`));
    expect(error).toBeInstanceOf(ActivityXmlError);
    expect((error as ActivityXmlError).message).toContain('<gpx>');
  });
});

describe('<trk> and <rte>', () => {
  it('reads a route from <rte>, which nothing else in this codec does', () => {
    const decoded = decodeGpxRoute(
      route(`<rte><name>Hill loop</name>${points(20, 'rtept')}</rte>`),
    );
    expect(decoded.name).toBe('Hill loop');
    expect(decoded.profile.totalDistance).toBeGreaterThan(500);
    expect(decoded.faults).toEqual([]);
  });

  it('reads one from <trk> too, so a "GPX track" export is not a special case', () => {
    const decoded = decodeGpxRoute(
      route(`<trk><name>Recorded</name><trkseg>${points(20, 'trkpt')}</trkseg></trk>`),
    );
    expect(decoded.name).toBe('Recorded');
    expect(decoded.profile.totalDistance).toBeGreaterThan(500);
  });

  it('takes the <trk> when a document carries both, rather than concatenating them', () => {
    // Planners routinely export a track AND a coarse route describing the same
    // line. Concatenating them would double the ride and put a teleport in the
    // middle of it; this is the assertion that says which one wins.
    const both = route(
      `<trk><name>Recorded</name><trkseg>${points(20, 'trkpt')}</trkseg></trk>\n` +
        `<rte><name>Planned</name>${points(20, 'rtept')}</rte>`,
    );
    const decoded = decodeGpxRoute(both);
    const trackOnly = decodeGpxRoute(
      route(`<trk><name>Recorded</name><trkseg>${points(20, 'trkpt')}</trkseg></trk>`),
    );
    expect(decoded.profile.totalDistance).toBeCloseTo(trackOnly.profile.totalDistance, 9);
    expect(decoded.name).toBe('Recorded');
  });

  it('drops a point with no coordinates and keeps the rest of the route', () => {
    const decoded = decodeGpxRoute(
      route(
        `<rte>${points(10, 'rtept')}\n<rtept><ele>99</ele></rtept>\n${points(10, 'rtept')}</rte>`,
      ),
    );
    // A single unreadable point in a thousand must not cost the rider the route.
    expect(decoded.profile.totalDistance).toBeGreaterThan(0);
  });

  it('carries a document’s recoverable faults through rather than swallowing them', () => {
    const decoded = decodeGpxRoute(
      route(
        `<rte>${points(10, 'rtept')}\n<rtept lat="0.5" lon="nonsense"><ele>4</ele></rtept></rte>`,
      ),
    );
    expect(decoded.faults.length).toBeGreaterThan(0);
    expect(decoded.profile.totalDistance).toBeGreaterThan(0);
  });
});
