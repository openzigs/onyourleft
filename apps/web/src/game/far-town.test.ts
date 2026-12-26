// SPDX-License-Identifier: AGPL-3.0-or-later

/** #4829: a free ride's distance as the page holds it, read back through what the skyline reads. */

import { describe, expect, it } from 'vitest';

import { FarTown, type FarBuilding } from './far-town';

const NONE = new Float32Array(0);

function building(place: number): FarBuilding {
  return {
    place,
    x: 10 * place,
    z: 20 * place,
    tallness: 1 + place / 1_024,
    triangles: 10 + place,
    plan: {
      centroid: { x: 10 * place, z: 20 * place },
      ground: place / 2,
      triangles: { wall: NONE, roof: NONE, spire: NONE },
    } as FarBuilding['plan'],
  };
}

/** Every building of `town` as its lists say it, by number; and each found by its number. */
function held(town: FarTown): Map<number, unknown> {
  const found = new Map<number, unknown>();
  for (let at = 0; at < town.count; at += 1) {
    const place = town.numbers[at] as number;
    expect(town.at(place)).toBe(at);
    const { x, z, tallness, triangles, ground, plans } = town;
    expect(plans[at]?.centroid.x).toBe(x[at]);
    found.set(place, [x[at], z[at], tallness[at], triangles[at], ground[at]]);
  }
  return found;
}

const said = (place: number, ground = place / 2): unknown => [
  10 * place,
  20 * place,
  1 + place / 1_024,
  10 + place,
  ground,
];

describe('a free ride’s town in the distance, held — #4829', () => {
  it('holds each building as it was handed over, however many come', () => {
    const town = new FarTown();
    for (let place = 0; place < 700; place += 1) town.add(building(place));
    expect(held(town)).toEqual(new Map(Array.from({ length: 700 }, (_, n) => [n, said(n)])));
  });

  it('lets one go and keeps every other, wherever in the lists it was', () => {
    const town = new FarTown();
    for (let place = 0; place < 6; place += 1) town.add(building(place));
    for (const place of [2, 5, 0, 9]) town.drop(place);
    expect(held(town)).toEqual(new Map([1, 3, 4].map((place) => [place, said(place)])));
    expect(town.at(2)).toBeUndefined();
    town.clear();
    expect(town.count).toBe(0);
    expect(town.at(3)).toBeUndefined();
    town.add(building(3));
    expect(held(town)).toEqual(new Map([[3, said(3)]]));
  });

  it('keeps the shape a building came with, and moves only the ground it stands on', () => {
    const town = new FarTown();
    const first = building(4);
    town.add(first);
    town.add(building(4));
    expect(town.count).toBe(1);
    expect(town.plans[0]).toBe(first.plan);
    town.stand(4, 30);
    town.stand(5, 30);
    expect(held(town)).toEqual(new Map([[4, said(4, 30)]]));
    expect(town.at(undefined)).toBeUndefined();
  });
});
