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
  CITY_BENCH_SPACING_METRES,
  CITY_PAVEMENT_WIDTH_METRES,
  FURNITURE_KINDS,
  FURNITURE_LOOK_KIND,
  FURNITURE_LOOKS,
  furnitureLookAt,
  KERB_LATERAL_METRES,
  PARK_BEHIND_METRES,
  streetsAt,
  type FurnitureItem,
  type FurnitureKind,
  type FurnitureLook,
  type VillageStreet,
} from './streets';
import { corridorOrigin } from './terrain';
import type { UrbanClassMap } from './urban-class';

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

/** A piece of furniture, where along the road it stands and on which side. */
interface Stood {
  readonly item: FurnitureItem;
  readonly along: number;
  readonly side: 1 | -1;
}

describe('a city centre’s street and a cut village’s, as a ride lays them — #4668', () => {
  const profile = northRoute(6_000, () => 40);
  const origin = corridorOrigin(profile);
  const seed = scatterSeed(profile);
  /** Where the city centre ends: short of the route's end, so each pavement has a turn at a sign. */
  const CITY_END = 5_910;
  const CENTRE: UrbanClassMap = {
    classAt: (along) => (along < CITY_END ? 'city-centre' : 'unknown'),
  };
  const stood = (streets: readonly VillageStreet[]): Stood[] =>
    streets
      .flatMap((street) => street.furniture)
      .map((item) => {
        const near = nearestOnDrawnRoad(profile, origin, item.x, item.z, 40);
        if (near === undefined) throw new Error('a piece of furniture 40 m from the road');
        return { item, along: near.along, side: near.lateral > 0 ? (1 as const) : (-1 as const) };
      });
  /** The city's own pieces, in the order a ride meets them. */
  const city = (land: LandClassMask = NO_LAND_CLASS): Stood[] =>
    stood(
      streetsAt(profile, origin, seed, 0, 6_000, undefined, land, CENTRE).filter(
        (street) => street.wrappedSite < 0,
      ),
    );
  const row = (pieces: readonly Stood[], kind: FurnitureKind, side: 1 | -1): Stood[] =>
    pieces
      .filter((each) => each.item.kind === kind && each.side === side)
      .sort((a, b) => a.along - b.along);
  /** Every two neighbours of a kind along one pavement that look alike. */
  const repeats = (pieces: readonly Stood[], kind: FurnitureKind): number[] =>
    ([1, -1] as const).flatMap((side) => {
      const along = row(pieces, kind, side);
      return along
        .filter((each, at) => at > 0 && each.item.look === (along[at - 1] as Stood).item.look)
        .map((each) => Math.round(each.along));
    });

  it('stands a bike rack beside one city bench in three, and no two neighbours or facing benches alike', () => {
    const pieces = city();
    for (const side of [1, -1] as const) {
      const bins = row(pieces, 'bin', side);
      // Non-vacuity: a bench every 48 m of the city, across every piece's end.
      expect(bins.length).toBeGreaterThanOrEqual(CITY_END / CITY_BENCH_SPACING_METRES - 1);
      for (const look of [undefined, 'metal-can', 'bike-rack'] as const) {
        const share = bins.filter((each) => each.item.look === look).length;
        expect(Math.abs(share - bins.length / 3), String(look)).toBeLessThanOrEqual(1);
      }
    }
    expect(repeats(pieces, 'bench')).toEqual([]);
    expect(repeats(pieces, 'bin')).toEqual([]);
    for (const kind of ['bench', 'bin'] as const) {
      const other = row(pieces, kind, -1);
      row(pieces, kind, 1).forEach((here, at) => {
        expect(other[at]?.along).toBeCloseTo(here.along, 1);
        expect(other[at]?.item.look, String(here.along)).not.toBe(here.item.look);
      });
    }
  });

  it('starts a city piece’s turns where it stands, whichever piece a ride builds first', () => {
    const late = northRoute(6_000, () => 40);
    const looksOf = (from: number, to: number): string[] =>
      streetsAt(late, origin, seed, from, to, undefined, NO_LAND_CLASS, CENTRE)
        .filter((street) => street.wrappedSite < 0)
        .flatMap((street) => street.furniture)
        .map((item) => `${item.z.toFixed(2)} ${item.x.toFixed(2)} ${item.look ?? '-'}`);
    const first = looksOf(3_000, 3_100);
    const all = new Set(
      city().map(({ item }) => `${item.z.toFixed(2)} ${item.x.toFixed(2)} ${item.look ?? '-'}`),
    );
    expect(first.length).toBeGreaterThan(10);
    expect(first.filter((each) => !all.has(each))).toEqual([]);
  });

  it('gives two benches next to each other different looks however a village’s street is cut', () => {
    const whole = streetsAt(profile, origin, seed, 0, 1_500)[0] as VillageStreet;
    const middle = (whole.from + whole.to) / 2;
    // At its crossroads, as an open-world ride cuts it: there and 20 m short; and elsewhere, unevenly.
    for (const cuts of [
      [middle],
      [middle - 20, middle],
      [whole.from + 30, middle],
      [whole.from + 25, whole.from + 45, middle + 30, middle + 50],
    ]) {
      const laid = streetsAt(
        profile,
        origin,
        seed,
        whole.from,
        whole.to,
        undefined,
        undefined,
        undefined,
        undefined,
        cuts,
      );
      const name = cuts.map((cut) => cut.toFixed(0)).join();
      expect(laid.length, name).toBe(cuts.length + 1);
      const pieces = stood(laid);
      expect(row(pieces, 'bench', 1).length, name).toBeGreaterThan(1);
      expect(repeats(pieces, 'bench'), name).toEqual([]);
      expect(repeats(pieces, 'bin'), name).toEqual([]);
      for (const here of row(pieces, 'bench', 1)) {
        const facing = row(pieces, 'bench', -1).find(
          (each) => Math.abs(each.along - here.along) < 6,
        );
        expect(facing, name).toBeDefined();
        expect(facing?.item.look, name).not.toBe(here.item.look);
      }
    }
  });

  /** Ground that is a park's from `out` metres off the road's middle, on its right side only. */
  const parkFrom = (out: number): LandClassMask => ({
    ...NO_LAND_CLASS,
    classAt: (x, z) => {
      const near = nearestOnDrawnRoad(profile, origin, x, z, 60);
      return near !== undefined && near.lateral >= out ? 'park' : 'unknown';
    },
  });
  const BACK_EDGE = KERB_LATERAL_METRES + CITY_PAVEMENT_WIDTH_METRES;

  it('reads a park 2 m behind the pavement, on the pavement’s own side: its pieces there, the street’s across the road', () => {
    // The park begins at the pavement's back edge, and again just inside the 2 m.
    for (const out of [BACK_EDGE, BACK_EDGE + PARK_BEHIND_METRES - 0.1]) {
      const pieces = city(parkFrom(out));
      const beside = row(pieces, 'lamp-post', 1);
      const across = row(pieces, 'lamp-post', -1);
      expect(beside.length).toBeGreaterThan(100);
      expect(across.length).toBe(beside.length);
      expect(beside.filter((each) => each.item.look !== 'park-lamp')).toEqual([]);
      expect(across.filter((each) => each.item.look !== undefined)).toEqual([]);
      // And at the pavements' real ends, the park's post on its side and the street's sign on the other.
      const ends = (side: 1 | -1): FurnitureLook[] =>
        row(pieces, 'bollard', side).flatMap((each) => each.item.look ?? []);
      expect(ends(1)).toEqual(['marker-post']);
      expect(ends(-1)).toEqual(['blank-sign']);
    }
    // CONTROL: a park that begins further behind is not the pavement's.
    const far = city(parkFrom(BACK_EDGE + PARK_BEHIND_METRES + 0.1));
    expect(
      far.filter(({ item }) => item.look === 'park-lamp' || item.look === 'marker-post'),
    ).toEqual([]);
  });
});
