// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What a rider is told of a file with more points than the codec takes: by the
 * Routes screen's importer, and by the Files screen's.
 *
 * The codec's limit is five here, through a mock of the module that holds it.
 * Every point up to the limit is read and kept before one more is refused, so
 * at the real limit each case would decode a million and a half of them
 * (#4869). The number itself is pinned by `packages/fit/src/point-limit.test.ts`.
 */

import { describe, expect, it, vi } from 'vitest';

import { unixSeconds } from '@onyourleft/domain';
import { ActivityXmlError, MAXIMUM_POINTS } from '@onyourleft/fit';
import { routeId } from '@onyourleft/store';
import { ATHLETE_A } from '@onyourleft/store/testing';

import { routeFileTooLargeText, routeFromFileBytes, type SaveOutcome } from '../routes/save';
import { ActivityImportError, readActivityFile } from './read-activity-file';

vi.mock('../../../../packages/fit/src/point-limit', () => ({ MAXIMUM_POINTS: 5 }));

const LIMIT = 5;

/** A timed track of `count` points, a second and some eleven metres apart. */
function gpxOf(count: number): Uint8Array {
  const points = Array.from(
    { length: count },
    (_, index) =>
      `<trkpt lat="0.5" lon="${(0.5 + index / 10_000).toFixed(4)}"><ele>1</ele>` +
      `<time>2026-01-01T00:00:0${String(index)}Z</time></trkpt>`,
  ).join('');
  return new TextEncoder().encode(`<gpx><trk><trkseg>${points}</trkseg></trk></gpx>`);
}

function routeOf(bytes: Uint8Array): SaveOutcome {
  return routeFromFileBytes(bytes, {
    id: routeId('route-of-many-points'),
    owner: ATHLETE_A,
    fileName: 'many.gpx',
    now: unixSeconds(1_765_000_000),
  });
}

describe('a file with more points than the codec takes', () => {
  it('is met here at the limit this file sets, in the codec the app imports', () => {
    expect(MAXIMUM_POINTS).toBe(LIMIT);
  });

  it('is refused as a route as too large, and one with exactly as many is taken', () => {
    expect(routeOf(gpxOf(LIMIT)).status).toBe('saved');

    const over = routeOf(gpxOf(LIMIT + 1));
    const refusal = over.status === 'refused' ? over.refusal : undefined;
    expect(refusal?.code).toBe('unreadable-file');
    expect(refusal?.message).toBe(routeFileTooLargeText('many.gpx'));
    expect(refusal?.detail).toContain(`more than ${String(LIMIT)} points`);
  });

  it('is refused as a ride as too large, not as damaged, and one with exactly as many is read', () => {
    expect(readActivityFile('many.gpx', gpxOf(LIMIT)).sampleCount).toBe(LIMIT);

    let over: unknown;
    try {
      readActivityFile('many.gpx', gpxOf(LIMIT + 1));
    } catch (error: unknown) {
      over = error;
    }
    expect(over).toBeInstanceOf(ActivityImportError);
    const refusal = over as ActivityImportError;
    expect(refusal.code).toBe('too-large');
    expect(refusal.message).toContain(`more than ${String(LIMIT)} points`);
    expect(refusal.cause).toBeInstanceOf(ActivityXmlError);
  });
});
