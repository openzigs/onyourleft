// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { US_BASEMAP_COVERAGE } from '../game/open-world/start';
import { viewHasCoverage } from './coverage';
import type { TrackBounds } from './track';

/** A view of about 4 km round a place, as the planner opens on one. */
function around(latitude: number, longitude: number): TrackBounds {
  return {
    west: longitude - 0.03,
    south: latitude - 0.02,
    east: longitude + 0.03,
    north: latitude + 0.02,
  };
}

describe('whether a view shows ground the archive has streets for — #4014', () => {
  it('is covered inside the contiguous United States, Alaska and Hawaii', () => {
    expect(viewHasCoverage(around(39.74, -104.99), US_BASEMAP_COVERAGE)).toBe(true);
    expect(viewHasCoverage(around(61.2, -149.9), US_BASEMAP_COVERAGE)).toBe(true);
    expect(viewHasCoverage(around(21.3, -157.85), US_BASEMAP_COVERAGE)).toBe(true);
  });

  it('is not covered where the archive holds no tile: the walkthrough’s empty square', () => {
    expect(viewHasCoverage(around(51.5, -0.12), US_BASEMAP_COVERAGE)).toBe(false);
    expect(viewHasCoverage(around(-33.87, 151.21), US_BASEMAP_COVERAGE)).toBe(false);
  });

  it('is covered by a view that only reaches over the edge of a box', () => {
    // A view mostly in the Atlantic whose west edge is inside the contiguous box.
    expect(
      viewHasCoverage({ west: -67, south: 40, east: -50, north: 45 }, US_BASEMAP_COVERAGE),
    ).toBe(true);
  });

  it('reads a view panned across the antimeridian as the ground it shows', () => {
    // The western Aleutians, reported east of 180°.
    expect(
      viewHasCoverage({ west: 175, south: 51.5, east: 185, north: 53 }, US_BASEMAP_COVERAGE),
    ).toBe(true);
    // Over the Bering Sea, north of the Aleutians' western box: only the part
    // past 180° — mainland Alaska, read west of −180° — has streets.
    expect(
      viewHasCoverage({ west: 178, south: 55, east: 190, north: 60 }, US_BASEMAP_COVERAGE),
    ).toBe(true);
    // Hawaii, a whole turn of the globe east of where it is.
    const hawaii = around(21.3, -157.85 + 360);
    expect(viewHasCoverage(hawaii, US_BASEMAP_COVERAGE)).toBe(true);
    // And Japan, a whole turn west: still no streets.
    expect(viewHasCoverage(around(35.68, 139.69 - 360), US_BASEMAP_COVERAGE)).toBe(false);
  });

  it('is covered by a view of the whole world', () => {
    expect(
      viewHasCoverage({ west: -400, south: -80, east: 400, north: 80 }, US_BASEMAP_COVERAGE),
    ).toBe(true);
  });

  it('is never covered by no boxes at all', () => {
    expect(viewHasCoverage(around(39.74, -104.99), [])).toBe(false);
  });
});
