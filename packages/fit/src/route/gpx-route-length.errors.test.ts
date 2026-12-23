// SPDX-License-Identifier: Apache-2.0

/**
 * `gpxRouteOutline` answers its two questions and reports nothing else: it builds no
 * fault for a value it cannot read. Held by counting every `ActivityXmlError`
 * made while it runs, through a module mock, which is why this is its own
 * file.
 */

import { describe, expect, it, vi } from 'vitest';

const built = vi.hoisted(() => ({ count: 0 }));

vi.mock('../xml/errors', async (importOriginal) => {
  const original = await importOriginal<typeof import('../xml/errors')>();
  class Counted extends original.ActivityXmlError {
    constructor(...parameters: ConstructorParameters<typeof original.ActivityXmlError>) {
      super(...parameters);
      built.count += 1;
    }
  }
  return { ...original, ActivityXmlError: Counted };
});

const { decodeGpx } = await import('../xml/gpx');
const { gpxRouteOutline } = await import('./gpx-route');

/** A track whose every other point cannot be read, one way or another. */
function trackWithUnreadableValues(points: number): string {
  const unreadable = [
    '<trkpt lat="north" lon="east"><ele>1</ele></trkpt>',
    '<trkpt lat="95" lon="0.5"><ele>1</ele></trkpt>',
    '<trkpt lat="0.5" lon="-190"><ele>1</ele></trkpt>',
    '<trkpt lat="0.5"><ele>1</ele></trkpt>',
    '<trkpt lat="0.5" lon="0.5"><ele>high</ele><time>never</time></trkpt>',
  ];
  let body = '';
  for (let index = 0; index < points; index += 1) {
    body += `<trkpt lat="0.5" lon="${(0.5 + index * 0.0001).toFixed(4)}"><ele>1</ele></trkpt>`;
    body += unreadable[index % unreadable.length];
  }
  return `<gpx><trk><trkseg>${body}</trkseg></trk></gpx>`;
}

describe('reading a route’s length', () => {
  const text = trackWithUnreadableValues(200);

  it('builds no fault for a value it cannot read, where the decoder builds one for each', () => {
    built.count = 0;
    decodeGpx(text);
    // The counter counts: the decoder builds at least one for every unreadable point.
    expect(built.count).toBeGreaterThanOrEqual(200);

    built.count = 0;
    const length = gpxRouteOutline(text).lengthMetres;
    expect(built.count).toBe(0);
    // And it still read the line: 200 points a ten-thousandth of a degree
    // apart, each about eleven metres from the one before.
    expect(length).toBeGreaterThan(2_000);
  });

  it('builds the one error it throws for a document it refuses', () => {
    built.count = 0;
    expect(() => gpxRouteOutline('<kml/>')).toThrow();
    expect(built.count).toBe(1);
  });
});
