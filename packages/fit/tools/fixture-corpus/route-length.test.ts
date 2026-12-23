// SPDX-License-Identifier: Apache-2.0

/**
 * `gpxRouteOutline`'s length against every committed GPX fixture: the length it
 * reads is the length of the line `decodeGpx`'s points draw, and a document
 * one refuses the other refuses the same way.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import type { RoutePoint } from '@onyourleft/domain';
import { routeLengthMetres } from '@onyourleft/domain';

import { ActivityXmlError, decodeGpx, gpxRouteOutline, trackPointsOf } from '../../src';
import { CORPUS_DIRECTORY } from './corpus-files';

const FIXTURES = readdirSync(CORPUS_DIRECTORY).filter((name) => name.endsWith('.gpx'));

function outcome(read: () => number): number | string {
  try {
    return read();
  } catch (cause) {
    if (cause instanceof ActivityXmlError)
      return `${cause.code} at ${String(cause.characterOffset)}`;
    throw cause;
  }
}

describe('the length of every committed GPX fixture', () => {
  it('finds the fixtures', () => {
    expect(FIXTURES.length).toBeGreaterThanOrEqual(7);
  });

  it.each(FIXTURES)('%s: read on its own, it is the length its decoded points draw', (name) => {
    const text = readFileSync(join(CORPUS_DIRECTORY, name), 'utf8');
    const decoded = outcome(() => {
      const places: RoutePoint[] = [];
      for (const point of trackPointsOf(decodeGpx(text).activity)) {
        if (point.position !== undefined) {
          places.push({ position: point.position, elevation: undefined });
        }
      }
      return routeLengthMetres(places);
    });
    const read = outcome(() => gpxRouteOutline(text).lengthMetres);
    if (typeof decoded === 'number') expect(read).toBeCloseTo(decoded, 6);
    else expect(read).toBe(decoded);
  });
});
