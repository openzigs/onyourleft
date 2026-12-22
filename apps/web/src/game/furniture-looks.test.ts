// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What a street's furniture LOOKS like — #4668 (`streets.ts`
 * §`FurnitureLook`): the rule a piece's look is read by, and what that rule
 * makes of a village's street as a ride lays it.
 *
 * - {@link furnitureLookAt} is the rule: a bench and what stands beside it by
 *   turns, the inner bollard of an end's pair a sign at every other end, and
 *   a park's lamp and marker post beside a park and nowhere else.
 * - A look is **a second shape for a piece the street already had**: the
 *   pieces, their kinds and their places are what they were, which is what
 *   keeps the stylised world, the sitters and a Delivery round as they were.
 * - **The same route gets the same pieces**, and two benches next to each
 *   other along a pavement differ, as do the two facing across the road.
 *
 * What the realistic world draws each look as is `realistic-roadside.test.ts`
 * §"the street furniture's looks".
 */

import { describe, expect, it } from 'vitest';

import { NO_LAND_CLASS, type LandClassMask } from './land-class';
import { nearestOnDrawnRoad } from './road-grid';
import { northRoute } from './route-fixtures-testing';
import { scatterSeed } from './scatter';
import {
  BOLLARD_ENDS_METRES,
  FURNITURE_KINDS,
  FURNITURE_LOOK_KIND,
  FURNITURE_LOOKS,
  furnitureLookAt,
  streetsAt,
  type FurnitureItem,
  type FurnitureKind,
  type FurnitureLook,
  type VillageStreet,
} from './streets';
import { corridorOrigin } from './terrain';

const STREET = { park: false, city: false } as const;
const CITY = { park: false, city: true } as const;
const PARK = { park: true, city: false } as const;

describe('furnitureLookAt — #4668', () => {
  it('names a kind for every look, and a look only for a piece of that kind', () => {
    expect(Object.keys(FURNITURE_LOOK_KIND).sort()).toEqual([...FURNITURE_LOOKS].sort());
    const seen = new Set<FurnitureLook>();
    for (const kind of FURNITURE_KINDS) {
      for (const setting of [STREET, CITY, PARK]) {
        for (const side of [1, -1] as const) {
          for (let turn = -7; turn < 14; turn += 1) {
            for (const inner of [false, true]) {
              const look = furnitureLookAt(kind, turn, side, { ...setting, inner });
              if (look === undefined) continue;
              expect(FURNITURE_LOOK_KIND[look], look).toBe(kind);
              seen.add(look);
            }
          }
        }
      }
    }
    // Non-vacuity: the rule reaches every look there is.
    expect([...seen].sort()).toEqual([...FURNITURE_LOOKS].sort());
  });

  it('draws a bench as the planks bench and the street seat by turns, and the other across the road', () => {
    for (let turn = -4; turn < 9; turn += 1) {
      const here = furnitureLookAt('bench', turn, 1, STREET);
      expect([undefined, 'street-seat']).toContain(here);
      expect(furnitureLookAt('bench', turn + 1, 1, STREET), String(turn)).not.toBe(here);
      expect(furnitureLookAt('bench', turn, -1, STREET), String(turn)).not.toBe(here);
    }
  });

  it('stands the can beside the planks bench and the bin beside the street seat', () => {
    for (let turn = 0; turn < 6; turn += 1) {
      for (const side of [1, -1] as const) {
        const bench = furnitureLookAt('bench', turn, side, STREET);
        const beside = furnitureLookAt('bin', turn, side, STREET);
        expect(beside).toBe(bench === undefined ? 'metal-can' : undefined);
      }
    }
  });

  it('gives a city centre’s benches the bin, the can and a bike rack by turns', () => {
    const turns = [0, 1, 2, 3, 4, 5].map((turn) => furnitureLookAt('bin', turn, 1, CITY));
    expect(turns).toEqual([
      undefined,
      'metal-can',
      'bike-rack',
      undefined,
      'metal-can',
      'bike-rack',
    ]);
    // Across the road, one step on: never the same thing facing itself.
    for (let turn = 0; turn < 6; turn += 1) {
      expect(furnitureLookAt('bin', turn, -1, CITY)).not.toBe(turns[turn]);
    }
    // CONTROL: a village's street has no rack: one bench a run has no third turn.
    for (let turn = 0; turn < 6; turn += 1) {
      expect(furnitureLookAt('bin', turn, 1, STREET)).not.toBe('bike-rack');
    }
  });

  it('makes only the INNER bollard of a pair a sign, and only at every other end', () => {
    for (let turn = 0; turn < 6; turn += 1) {
      for (const side of [1, -1] as const) {
        // The outer one marks the pavement's end as it always did.
        expect(furnitureLookAt('bollard', turn, side, { ...STREET, inner: false })).toBeUndefined();
        expect(furnitureLookAt('bollard', turn, side, STREET)).toBeUndefined();
      }
      const inner = furnitureLookAt('bollard', turn, 1, { ...STREET, inner: true });
      expect(inner).toBe(turn % 2 === 0 ? 'blank-sign' : undefined);
    }
  });

  it('keeps park pieces to a park: its lamp and its marker post, and neither on a street', () => {
    for (let turn = 0; turn < 6; turn += 1) {
      for (const side of [1, -1] as const) {
        expect(furnitureLookAt('lamp-post', turn, side, PARK)).toBe('park-lamp');
        // CONTROL: a street's lamp is the street lamp, every one of a row alike.
        expect(furnitureLookAt('lamp-post', turn, side, STREET)).toBeUndefined();
        expect(furnitureLookAt('lamp-post', turn, side, CITY)).toBeUndefined();
        const post = furnitureLookAt('bollard', turn, side, { ...PARK, inner: true });
        const sign = furnitureLookAt('bollard', turn, side, { ...STREET, inner: true });
        // The same ends, the other piece.
        expect(post).toBe(sign === undefined ? undefined : 'marker-post');
      }
    }
  });
});

describe('a village’s street, furnished with looks — #4668', () => {
  const profile = northRoute(6_000, () => 40);
  const origin = corridorOrigin(profile);
  const seed = scatterSeed(profile);
  const laid = (land: LandClassMask = NO_LAND_CLASS): readonly VillageStreet[] =>
    streetsAt(profile, origin, seed, 0, 6_000, undefined, land);
  const streets = laid();
  const pieces = streets.flatMap((street) => street.furniture);
  /** Where along the road a piece stands, and on which side of it. */
  const placeOf = (item: FurnitureItem): { along: number; side: 1 | -1 } => {
    const near = nearestOnDrawnRoad(profile, origin, item.x, item.z, 40);
    if (near === undefined) throw new Error('a piece of furniture 40 m from the road');
    return { along: near.along, side: near.lateral > 0 ? 1 : -1 };
  };
  const ofKind = (street: VillageStreet, kind: FurnitureKind): FurnitureItem[] =>
    street.furniture.filter((item) => item.kind === kind);

  it('wears a look only on a piece of the look’s own kind, and some of every street look', () => {
    expect(streets.length).toBeGreaterThan(0);
    const worn = new Set<FurnitureLook>();
    for (const item of pieces) {
      if (item.look === undefined) continue;
      expect(FURNITURE_LOOK_KIND[item.look]).toBe(item.kind);
      worn.add(item.look);
    }
    expect([...worn].sort()).toEqual(['blank-sign', 'metal-can', 'street-seat']);
    // And every kind is still drawn as itself somewhere: the four the street always had.
    for (const kind of FURNITURE_KINDS) {
      expect(
        pieces.some((item) => item.kind === kind && item.look === undefined),
        kind,
      ).toBe(true);
    }
  });

  it('gives two benches next to each other along a pavement different looks, and the two facing across the road', () => {
    let compared = 0;
    for (const street of streets) {
      const benches = ofKind(street, 'bench').map((bench) => ({ bench, ...placeOf(bench) }));
      for (const side of [1, -1] as const) {
        const row = benches.filter((each) => each.side === side).sort((a, b) => a.along - b.along);
        for (let at = 1; at < row.length; at += 1) {
          expect((row[at] as (typeof row)[number]).bench.look).not.toBe(
            (row[at - 1] as (typeof row)[number]).bench.look,
          );
          compared += 1;
        }
      }
      for (const here of benches.filter((each) => each.side === 1)) {
        const facing = benches.find(
          (each) => each.side === -1 && Math.abs(each.along - here.along) < 6,
        );
        if (facing === undefined) continue;
        expect(facing.bench.look).not.toBe(here.bench.look);
        compared += 1;
      }
    }
    // Non-vacuity: a village has two runs a side, so both comparisons were made.
    expect(compared).toBeGreaterThan(3);
  });

  it('leaves a plain bollard at every end a sign stands at', () => {
    const [outer, inner] = BOLLARD_ENDS_METRES;
    const signs = pieces.filter((item) => item.look === 'blank-sign');
    expect(signs.length).toBeGreaterThan(0);
    for (const sign of signs) {
      const beside = pieces.filter(
        (item) =>
          item !== sign &&
          item.kind === 'bollard' &&
          Math.hypot(item.x - sign.x, item.z - sign.z) < inner - outer + 0.1,
      );
      expect(beside).toHaveLength(1);
      expect((beside[0] as FurnitureItem).look).toBeUndefined();
    }
  });

  it('lays the same pieces every time, and beside a park the park’s lamp and marker post in the same places', () => {
    // The very same streets, object for object: a renderer tells them by identity.
    const again = laid();
    expect(again).toHaveLength(streets.length);
    again.forEach((street, at) => expect(street).toBe(streets[at]));
    // Asked of a mask that reads nothing (so the village is still built) and calls every ground a park's.
    const park: LandClassMask = { ...NO_LAND_CLASS, classAt: () => 'park' };
    const beside = laid(park).flatMap((street) => street.furniture);
    expect(beside).toHaveLength(pieces.length);
    beside.forEach((item, at) => {
      const plain = pieces[at] as FurnitureItem;
      // The same piece in the same place: only what it looks like moved.
      expect({ ...item, look: undefined }).toEqual({ ...plain, look: undefined });
      if (item.kind === 'lamp-post') expect(item.look).toBe('park-lamp');
      else if (plain.look === 'blank-sign') expect(item.look).toBe('marker-post');
      else expect(item.look).toBe(plain.look);
    });
    // CONTROL: with no park, no park piece.
    expect(pieces.some((item) => item.look === 'park-lamp' || item.look === 'marker-post')).toBe(
      false,
    );
  });
});
