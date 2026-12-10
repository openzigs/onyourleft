// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  degreesLatitude,
  degreesLongitude,
  geographicPosition,
  type GeographicPosition,
} from '@onyourleft/domain';
import { describe, expect, it } from 'vitest';

import { findPlaces, PLACE_RESULTS } from './place-search';
import type { MapPlace } from './port';

function at(latitude: number, longitude: number): GeographicPosition {
  return geographicPosition(degreesLatitude(latitude), degreesLongitude(longitude));
}

function place(name: string, latitude: number, longitude: number): MapPlace {
  return { name, position: at(latitude, longitude) };
}

const CENTRE = at(40, -105);

describe('finding a place among the ones the map has loaded — #4014', () => {
  it('finds nothing for a blank query', () => {
    expect(findPlaces([place('Lakeside', 40, -105)], '   ', CENTRE)).toEqual([]);
  });

  it('ignores case, accents and extra spaces, in the query and in the name', () => {
    const kaneohe = place('Kāneʻohe', 21.4, -157.8);
    expect(findPlaces([kaneohe], '  KANE ', CENTRE)).toEqual([kaneohe]);
  });

  it('puts the exact name first, then a name that starts with it, then a word, then anywhere', () => {
    const anywhere = place('Hillmillford', 40, -105);
    const word = place('Old Mill', 40, -105);
    const starts = place('Millbrook', 40, -105);
    const exact = place('Mill', 41, -106);
    const none = place('Riverside', 40, -105);
    expect(
      findPlaces([anywhere, none, word, starts, exact], 'mill', CENTRE).map((found) => found.name),
    ).toEqual(['Mill', 'Millbrook', 'Old Mill', 'Hillmillford']);
  });

  it('keeps one of each name, the copy nearest the map’s centre', () => {
    const far = place('Springfield', 45, -90);
    const near = place('Springfield', 40.1, -105.1);
    const again = place('Springfield', 40.1, -105.1);
    expect(findPlaces([far, near, again], 'springfield', CENTRE)).toEqual([near]);
  });

  it('orders names of the same rank by how near they are', () => {
    const farther = place('Lake Town', 44, -100);
    const nearer = place('Lake City', 40.5, -105);
    expect(findPlaces([farther, nearer], 'lake', CENTRE).map((found) => found.name)).toEqual([
      'Lake City',
      'Lake Town',
    ]);
  });

  it('stops at a short list', () => {
    const many = Array.from({ length: PLACE_RESULTS + 5 }, (_unused, index) =>
      place(`Town ${String(index)}`, 40, -105 + index * 0.01),
    );
    expect(findPlaces(many, 'town', CENTRE)).toHaveLength(PLACE_RESULTS);
  });
});
