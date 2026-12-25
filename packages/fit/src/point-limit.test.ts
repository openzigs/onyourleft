// SPDX-License-Identifier: Apache-2.0

/**
 * The number itself, against the rides and routes it must never refuse.
 * What each reader does at it is `point-limit.readers.test.ts`.
 */

import { describe, expect, it } from 'vitest';

import { MAXIMUM_PROFILE_SAMPLES } from '@onyourleft/domain';

import { MAXIMUM_POINTS } from './point-limit';
import { MAXIMUM_XML_DOCUMENT_BYTES } from './xml/parse';

describe('the most points a file is read with', () => {
  it('is 1 500 000, which every test of a reader at its limit replaces with a few', () => {
    expect(MAXIMUM_POINTS).toBe(1_500_000);
  });

  it('is met inside the longest document, by points with nothing in them', () => {
    const document = '<gpx><rte></rte></gpx>'.length + '<rtept/>'.length * (MAXIMUM_POINTS + 1);
    expect(document).toBeLessThan(MAXIMUM_XML_DOCUMENT_BYTES);
  });

  it('is more than the longest document holds of a ride’s points, written briefly', () => {
    const point =
      '<trkpt lat="1.23456" lon="12.34567"><ele>10</ele><time>2026-01-01T00:00:00Z</time></trkpt>';
    expect(point).toHaveLength(90);
    expect(point.length * MAXIMUM_POINTS).toBeGreaterThan(MAXIMUM_XML_DOCUMENT_BYTES);
  });

  it('is more than the longest route this package writes', () => {
    // And one more: a loop's closing point is written as a point too.
    expect(MAXIMUM_POINTS).toBeGreaterThan(MAXIMUM_PROFILE_SAMPLES + 1);
  });

  it('is more than eight points a second of the longest ride the app keeps', () => {
    expect(MAXIMUM_POINTS).toBeGreaterThan(8 * 48 * 60 * 60);
  });
});
