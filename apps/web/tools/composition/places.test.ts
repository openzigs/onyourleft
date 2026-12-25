// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Where a table of places is along a route — #4645 — over a made-up road that
 * runs due north and a made-up table.
 */

import { describe, expect, it } from 'vitest';

import { FIXTURE_LATITUDE, northRoute } from '../../src/game/route-fixtures-testing';
import { placesAlong } from './places';

const ROAD = northRoute(2_000, () => 10);
const METRES_PER_DEGREE = 111_320;
/** A cell pair `north` metres up the road and `east` metres off it. */
function at(north: number, east: number): string {
  const { longitude } = ROAD.positions[0] as { longitude: number };
  const perLongitude = METRES_PER_DEGREE * Math.cos((FIXTURE_LATITUDE * Math.PI) / 180);
  return `${String(FIXTURE_LATITUDE + north / METRES_PER_DEGREE)},${String(longitude + east / perLongitude)}`;
}

describe('placesAlong — #4645', () => {
  it('says how far along the road each place is, how far off and on which side, in the road’s order', () => {
    const table = [
      'item,itemLabel,lat,lon',
      `Q1,"The lake, upper",${at(1_500, -120)}`,
      `Q2,The meadow,${at(400, 60)}`,
      `Q3,Another town,${at(900, 5_000)}`,
      '',
    ].join('\r\n');
    const [meadow, lake, ...others] = placesAlong(ROAD, table);
    expect(others).toEqual([]);
    expect(meadow).toMatchObject({ name: 'The meadow', off: 60, side: 'right' });
    expect(lake).toMatchObject({ name: 'The lake, upper', off: 120, side: 'left' });
    // A sphere's metre and the fixture's own are a tenth of a hundredth apart.
    expect(Math.abs((meadow?.along ?? 0) - 400)).toBeLessThanOrEqual(1);
    expect(Math.abs((lake?.along ?? 0) - 1_500)).toBeLessThanOrEqual(2);
  });

  it('refuses a table without the columns it reads', () => {
    expect(() => placesAlong(ROAD, 'name,lat,lon\nA,1,2')).toThrow('itemLabel');
  });
});
