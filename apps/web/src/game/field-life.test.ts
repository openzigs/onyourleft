// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The field life planner — #3286 (`field-life.ts` §`fieldLifeAt`), on fields
 * written as arithmetic: a straight road up `z` at `x = 0`, and rectangles
 * beside it. No real place; no profile — the road is the distance `|x|`, as
 * the site's own `road` is asked for it. `field-life-scene.test.ts` reads the
 * same rules back off a frame.
 */

import { describe, expect, it } from 'vitest';

import {
  NO_BUILDING_FIELDS,
  type BuildingFeature,
  type LandUseFeature,
  type StreetFeature,
} from '@onyourleft/map-features';

import {
  FIELD_ANIMALS_MAX,
  FIELD_ANIMALS_NEAR_MAX,
  FIELD_BALES_MAX,
  FIELD_HERD_CELL_METRES,
  FIELD_HERD_INFERRED_SHARE,
  FIELD_HERD_SHARE,
  FIELD_INFERRED_FOOTPRINT_REACH_METRES,
  FIELD_INFERRED_MOST_FOOTPRINTS,
  FIELD_INFERRED_TOWN_CLEAR_METRES,
  FIELD_LIFE_BUILDING_CLEAR_METRES,
  FIELD_LIFE_EDGE_METRES,
  FIELD_LIFE_NEAR_METRES,
  FIELD_LIFE_REACH_METRES,
  FIELD_LIFE_ROAD_CLEAR_METRES,
  FIELD_LIFE_SPACING_METRES,
  FIELD_LIFE_STREET_CLEAR_METRES,
  NO_FIELD_LIFE,
  fieldLifeAt,
  fieldLifeLook,
  type FieldLife,
  type FieldLifeSite,
} from './field-life';
import type { LandClass } from './land-class';

/** A rectangle of `kind`, `x` from `x0` to `x1` and `z` from `z0` to `z1`. */
function rectangle(kind: string, x0: number, x1: number, z0: number, z1: number): LandUseFeature {
  return {
    layer: 'landuse',
    kind,
    rings: [Float32Array.from([x0, z0, x1, z0, x1, z1, x0, z1])],
  };
}

/** A building's footprint, `x` from `x0` to `x1` and `z` from `z0` to `z1`. */
function footprint(x0: number, x1: number, z0: number, z1: number): BuildingFeature {
  return {
    kind: 'building',
    heightMetres: null,
    minHeightMetres: null,
    ...NO_BUILDING_FIELDS,
    rings: [Float32Array.from([x0, z0, x1, z0, x1, z1, x0, z1])],
  };
}

/** A meadow from 8 m off the road to 300 m, the first kilometre, on the `+x` side. */
const MEADOW = rectangle('meadow', 8, 300, 0, 1_000);

/** The same, arable, on the `−x` side. */
const ARABLE = rectangle('farmland', -300, -8, 0, 1_000);

/** A site of `landUse`, the mask `farmland` everywhere but where `other` says, and no built-up land. */
function site(
  landUse: readonly LandUseFeature[],
  more: Partial<FieldLifeSite> = {},
  other: (x: number, z: number) => LandClass | undefined = () => undefined,
): FieldLifeSite {
  return {
    seed: 3_286,
    landUse,
    land: {
      classAt: (x, z) => other(x, z) ?? 'farmland',
      builtUpDistances: (_points, count, into) => {
        into.fill(Number.POSITIVE_INFINITY, 0, count);
      },
    },
    buildings: [],
    streets: [],
    paths: [],
    road: (x) => Math.abs(x),
    ...more,
  };
}

/** Every piece asked for about the road every 50 m, each once. */
function along(on: FieldLifeSite): readonly FieldLife[] {
  const seen = new Map<string, FieldLife>();
  for (let z = 0; z <= 1_000; z += 50) {
    for (const piece of fieldLifeAt(on, 0, z, 0, z - 40).pieces) {
      seen.set(`${piece.kind},${String(piece.x)},${String(piece.z)}`, piece);
    }
  }
  return [...seen.values()];
}

/**
 * A tile of overlapping fields for `seed`: farmland and meadow rectangles of
 * 120–480 m laid over each other, a stadium among them, and open ground that
 * the mask reads `other` wherever no grazing polygon is.
 */
function overlappingTile(seed: number): FieldLifeSite {
  let state = seed;
  const next = (): number => {
    state = (Math.imul(state, 1_103_515_245) + 12_345) >>> 0;
    return state / 0x1_0000_0000;
  };
  const kinds = ['farmland', 'meadow', 'farmland', 'stadium'];
  const landUse = Array.from({ length: 24 }, (_, index) => {
    const x0 = -900 + next() * 1_400;
    const z0 = -900 + next() * 1_400;
    return rectangle(
      kinds[index % kinds.length] as string,
      x0,
      x0 + 120 + next() * 360,
      z0,
      z0 + 120 + next() * 360,
    );
  });
  const within = (feature: LandUseFeature, x: number, z: number): boolean => {
    const ring = feature.rings[0] as Float32Array;
    return x >= ring[0]! && x <= ring[2]! && z >= ring[1]! && z <= ring[5]!;
  };
  const grazed = landUse.filter((feature) => feature.kind !== 'stadium');
  return site(landUse, { seed, road: () => Number.POSITIVE_INFINITY }, (x, z) =>
    grazed.some((feature) => within(feature, x, z)) ? undefined : 'other',
  );
}

/**
 * How many herd members and bales one of two overlapping windows draws within
 * reach of both and the other does not, over `seeds`' tiles — #4366, #4377.
 * The windows are 60 m apart in `x` and 30 m in `z`; a pair where either
 * window met a cap is skipped, since a cap keeps only the nearest pieces.
 */
function windowMisses(seeds: readonly number[]): {
  herds: number;
  bales: number;
  compared: number;
} {
  const key = (piece: FieldLife): string => `${piece.kind},${String(piece.x)},${String(piece.z)}`;
  const capped = (pieces: readonly FieldLife[]): boolean =>
    pieces.filter((piece) => piece.kind !== 'bale').length >= FIELD_ANIMALS_MAX ||
    pieces.filter((piece) => piece.kind === 'bale').length >= FIELD_BALES_MAX;
  const missed = { herds: 0, bales: 0, compared: 0 };
  for (const seed of seeds) {
    const tile = overlappingTile(seed);
    for (let x = -800; x <= 600; x += 70) {
      for (let z = -800; z <= 600; z += 70) {
        const one = fieldLifeAt(tile, x, z, x, z).pieces;
        const other = fieldLifeAt(tile, x + 60, z + 30, x + 60, z + 30).pieces;
        if (capped(one) || capped(other)) continue;
        const shared = (piece: FieldLife): boolean =>
          Math.hypot(piece.x - x, piece.z - z) <= FIELD_LIFE_REACH_METRES &&
          Math.hypot(piece.x - x - 60, piece.z - z - 30) <= FIELD_LIFE_REACH_METRES;
        for (const [from, to] of [
          [one, other],
          [other, one],
        ] as const) {
          const there = new Set(to.map(key));
          for (const piece of from.filter(shared)) {
            missed.compared += 1;
            if (there.has(key(piece))) continue;
            if (piece.kind === 'bale') missed.bales += 1;
            else missed.herds += 1;
          }
        }
      }
    }
  }
  return missed;
}

const inside = (piece: FieldLife, x0: number, x1: number): boolean =>
  piece.x - FIELD_LIFE_EDGE_METRES >= x0 &&
  piece.x + FIELD_LIFE_EDGE_METRES <= x1 &&
  piece.z - FIELD_LIFE_EDGE_METRES >= 0 &&
  piece.z + FIELD_LIFE_EDGE_METRES <= 1_000;

describe('#3286 where field life stands', () => {
  const pieces = along(site([MEADOW, ARABLE]));
  const animals = pieces.filter((piece) => piece.kind !== 'bale');
  const bales = pieces.filter((piece) => piece.kind === 'bale');

  it('grazes animals well inside the meadow and the farmland, and lays bales well inside the farmland', () => {
    expect(animals.length).toBeGreaterThan(40);
    expect(bales.length).toBeGreaterThan(10);
    // Since #4366 a herd grazes mapped farmland too.
    expect(animals.some((animal) => inside(animal, 8, 300))).toBe(true);
    expect(animals.some((animal) => inside(animal, -300, -8))).toBe(true);
    for (const animal of animals)
      expect(inside(animal, 8, 300) || inside(animal, -300, -8)).toBe(true);
    for (const bale of bales) expect(inside(bale, -300, -8)).toBe(true);
  });

  it('stands every piece its edge distance inside narrow fields, never on the hedge between them', () => {
    // Four 30 m strips of meadow 30 m apart: a herd spreads past a strip's edge.
    const strips = [30, 90, 150, 210].map((x0) => rectangle('meadow', x0, x0 + 30, 0, 1_000));
    const grazed = along(site(strips));
    expect(grazed.length).toBeGreaterThan(10);
    for (const piece of grazed) {
      const strip = strips.findIndex((_, at) => {
        const x0 = 30 + at * 60;
        return piece.x > x0 && piece.x < x0 + 30;
      });
      expect(strip, `${String(piece.x)}`).toBeGreaterThanOrEqual(0);
      const x0 = 30 + strip * 60;
      expect(piece.x - x0).toBeGreaterThanOrEqual(FIELD_LIFE_EDGE_METRES);
      expect(x0 + 30 - piece.x).toBeGreaterThanOrEqual(FIELD_LIFE_EDGE_METRES);
    }
  });

  it('keeps every piece back from the road, the clearance and not the field doing it', () => {
    for (const piece of pieces)
      expect(Math.abs(piece.x)).toBeGreaterThanOrEqual(FIELD_LIFE_ROAD_CLEAR_METRES);
    // Non-vacuity: the fields reach 8 m from the road, and pieces stand near the line.
    expect(Math.min(...pieces.map((piece) => Math.abs(piece.x)))).toBeLessThan(
      FIELD_LIFE_ROAD_CLEAR_METRES + 5,
    );
  });

  it('spaces the pieces of a cell apart', () => {
    for (const [index, piece] of pieces.entries()) {
      for (const other of pieces.slice(index + 1)) {
        if (other.kind !== piece.kind) continue;
        expect(Math.hypot(other.x - piece.x, other.z - piece.z)).toBeGreaterThanOrEqual(
          FIELD_LIFE_SPACING_METRES - 1e-9,
        );
      }
    }
  });

  it('stands none where the mask says another class — a wood mapped over the meadow', () => {
    const wooded = along(
      site([MEADOW], {}, (x, z) => (x > 0 && z >= 200 && z <= 600 ? 'wood' : undefined)),
    );
    expect(wooded.length).toBeGreaterThan(5);
    for (const piece of wooded) expect(piece.z < 200 || piece.z > 600).toBe(true);
  });

  it('stands none on or beside a mapped street or path across the field', () => {
    // The track runs through where an animal stands with no track there.
    const open = along(site([MEADOW]));
    const through = open.find((piece) => piece.z > 100 && piece.z < 900);
    if (through === undefined) throw new Error('the open meadow has no animal');
    const track: StreetFeature = {
      kind: 'other',
      kindDetail: 'track',
      grade: 'ground',
      line: Float32Array.from([0, through.z, 300, through.z]),
    };
    for (const on of [
      site([MEADOW], { streets: [track] }),
      site([MEADOW], { paths: [{ ...track }] }),
    ]) {
      const crossed = along(on);
      expect(crossed.length).toBeGreaterThan(20);
      for (const piece of crossed) {
        expect(Math.abs(piece.z - through.z)).toBeGreaterThanOrEqual(
          FIELD_LIFE_STREET_CLEAR_METRES,
        );
      }
    }
  });

  it('grazes nothing on any other mapped kind, and lays no bale on a meadow', () => {
    // The mask says `farmland` everywhere here, so no ground is inferred open (#4366).
    for (const kind of ['residential', 'forest', 'park', 'heath', 'orchard']) {
      expect(fieldLifeAt(site([rectangle(kind, 8, 300, 0, 1_000)]), 0, 500, 0, 460)).toBe(
        NO_FIELD_LIFE,
      );
    }
    expect(fieldLifeAt(site([]), 0, 500, 0, 460)).toBe(NO_FIELD_LIFE);
    expect(along(site([MEADOW])).every((piece) => piece.kind !== 'bale')).toBe(true);
    // Grassland grazes as a meadow does.
    expect(along(site([rectangle('grassland', 8, 300, 0, 1_000)])).length).toBeGreaterThan(20);
  });

  it('#4366: grazes herds on mapped farmland as well as baling it, each well inside it', () => {
    const farmed = along(site([ARABLE]));
    const herds = farmed.filter((piece) => piece.kind !== 'bale');
    expect(herds.length).toBeGreaterThan(20);
    expect(farmed.some((piece) => piece.kind === 'bale')).toBe(true);
    for (const piece of farmed) expect(inside(piece, -300, -8)).toBe(true);
  });

  it('#4366: keeps every member of a herd its spacing from every bale on the same farmland', () => {
    let animals = 0;
    let bales = 0;
    let nearest = Number.POSITIVE_INFINITY;
    for (let seed = 0; seed < 20; seed += 1) {
      const farmed = along(site([ARABLE], { seed }));
      const herd = farmed.filter((piece) => piece.kind !== 'bale');
      const baled = farmed.filter((piece) => piece.kind === 'bale');
      animals += herd.length;
      bales += baled.length;
      for (const animal of herd) {
        for (const bale of baled) {
          nearest = Math.min(nearest, Math.hypot(animal.x - bale.x, animal.z - bale.z));
        }
      }
    }
    // Non-vacuity: many of each, on one polygon, so they would meet by chance.
    expect(animals).toBeGreaterThan(400);
    expect(bales).toBeGreaterThan(200);
    expect(nearest).toBeGreaterThanOrEqual(FIELD_LIFE_SPACING_METRES);
    expect(nearest).toBeLessThan(10);
  });

  it('#4366: lays the same bales and herds whatever the window, where farmland overlaps', () => {
    // Two `farmland` polygons overlap, the first in the corridor's order
    // beginning just past one window's edge, and again a bale's spread less a
    // little past it, where a bale of a middle in both can still lie in that
    // window. A middle in both lies in the first, from either window, so the
    // two windows agree on every piece within reach of both, each way round.
    const edge = FIELD_LIFE_REACH_METRES;
    const key = (piece: FieldLife): string => `${piece.kind},${String(piece.x)},${String(piece.z)}`;
    for (const past of [1, 20]) {
      const strip = site(
        [
          rectangle('farmland', edge + past, 260, -500, 40_500),
          rectangle('farmland', 170, 260, -500, 40_500),
        ],
        { road: () => Number.POSITIVE_INFINITY },
      );
      let bales = 0;
      let animals = 0;
      for (let z = 0; z <= 40_000; z += 50) {
        const one = fieldLifeAt(strip, 0, z, 0, z).pieces;
        const other = fieldLifeAt(strip, 100, z, 100, z).pieces;
        const shared = (piece: FieldLife): boolean =>
          Math.hypot(piece.x, piece.z - z) <= edge &&
          Math.hypot(piece.x - 100, piece.z - z) <= edge;
        for (const [from, to] of [
          [one, other],
          [other, one],
        ] as const) {
          const there = new Set(to.map(key));
          for (const piece of from.filter(shared)) {
            expect(there.has(key(piece))).toBe(true);
            if (piece.kind === 'bale') bales += 1;
            else animals += 1;
          }
        }
      }
      expect(bales).toBeGreaterThan(20);
      expect(animals).toBeGreaterThan(20);
    }
  });

  it('#4366: keeps a member its spacing from a bale of a cell whose edge is a bale’s spread off', () => {
    // A bale lies up to 24 m from its middle, so up to that far past its own
    // 70 m cell; a member within its spacing of one is further still from the
    // cell. The place is one a search of this seed found: a member a bale's
    // spread and a little more from the cell of a bale beside it.
    const farm = site([rectangle('farmland', 1_000, 1_600, 2_900, 3_500)], {
      seed: 40,
      road: () => Number.POSITIVE_INFINITY,
    });
    const { pieces } = fieldLifeAt(farm, 1_300, 3_200, 1_300, 3_200);
    const bales = pieces.filter((piece) => piece.kind === 'bale');
    let nearest = Number.POSITIVE_INFINITY;
    for (const animal of pieces.filter((piece) => piece.kind !== 'bale')) {
      for (const bale of bales) {
        nearest = Math.min(nearest, Math.hypot(animal.x - bale.x, animal.z - bale.z));
      }
    }
    expect(nearest).toBeGreaterThanOrEqual(FIELD_LIFE_SPACING_METRES);
    // Non-vacuity: the bale the search found is drawn.
    expect(bales.some((bale) => Math.hypot(bale.x - 1_282.1, bale.z - 3_286.9) < 0.1)).toBe(true);
  });
});

describe('#3286 what a frame is handed', () => {
  const on = site([MEADOW, ARABLE]);

  it('stands a piece in the same place whatever the window it is asked from', () => {
    const key = (piece: FieldLife): string =>
      `${piece.kind} ${piece.pose} ${String(piece.x)} ${String(piece.z)} ${String(piece.heading)}`;
    const here = new Set(fieldLifeAt(on, 0, 400, 0, 360).pieces.map(key));
    const there = fieldLifeAt(on, 0, 480, 0, 440).pieces;
    const shared = there.filter((piece) => Math.hypot(piece.x, piece.z - 400) < 100);
    expect(shared.length).toBeGreaterThan(3);
    for (const piece of shared) expect(here.has(key(piece))).toBe(true);
    // Another seed is another farm.
    const other = fieldLifeAt({ ...on, seed: 3_287 }, 0, 400, 0, 360).pieces.map(key);
    expect(other.filter((each) => here.has(each)).length).toBeLessThan(here.size / 4);
  });

  it('#4366: draws every herd member and bale of two overlapping windows’ shared reach in both', () => {
    // Overlapping farmland and meadow, a stadium the mask reads `other`, and
    // open ground between them, laid out by a small generator per seed. Two
    // windows 60 m x and 30 m z apart must agree on every piece within reach
    // of both, each way round, wherever no cap trimmed either.
    const missed = windowMisses([4, 7, 99, 3_286]);
    expect(missed.compared).toBeGreaterThan(2_000);
    expect(missed.herds).toBe(0);
    expect(missed.bales).toBe(0);
  });

  it('holds a frame to its caps, and the animals nearest the rider to their near level', () => {
    const big = site([rectangle('meadow', -600, 600, -600, 600), ARABLE], {
      road: () => Number.POSITIVE_INFINITY,
    });
    const { pieces } = fieldLifeAt(big, 0, 0, 0, 0);
    const animals = pieces.filter((piece) => piece.kind !== 'bale');
    expect(animals).toHaveLength(FIELD_ANIMALS_MAX);
    expect(pieces.length - animals.length).toBeLessThanOrEqual(FIELD_BALES_MAX);
    for (const piece of pieces) {
      expect(Math.hypot(piece.x, piece.z)).toBeLessThanOrEqual(FIELD_LIFE_REACH_METRES);
    }
    // The animals first, the bales after them.
    const firstBale = pieces.findIndex((piece) => piece.kind === 'bale');
    if (firstBale >= 0)
      expect(pieces.slice(firstBale).every((piece) => piece.kind === 'bale')).toBe(true);
    const near = animals.filter((piece) => piece.level === 'near');
    const within = animals.filter(
      (piece) => Math.hypot(piece.x, piece.z) <= FIELD_LIFE_NEAR_METRES,
    );
    expect(within.length).toBeGreaterThan(FIELD_ANIMALS_NEAR_MAX);
    expect(near).toHaveLength(FIELD_ANIMALS_NEAR_MAX);
    const off = (piece: FieldLife): number => Math.hypot(piece.x, piece.z);
    expect(Math.max(...near.map(off))).toBeLessThanOrEqual(
      Math.min(...animals.filter((piece) => piece.level === 'far').map(off)),
    );
    for (const piece of pieces) expect(piece.y).toBe(0);
  });

  it('gives a herd one coat and every pose, and each piece a heading of its own', () => {
    const animals = along(on).filter((piece) => piece.kind !== 'bale');
    expect(new Set(animals.map((piece) => piece.pose))).toStrictEqual(
      new Set(['grazing', 'head-up']),
    );
    // Since the owner's ruling of 2026-11-28 on #3384, held in the pack's two poses: none lies down.
    expect(new Set(animals.map((piece) => piece.heading)).size).toBe(animals.length);
    expect(new Set(animals.map((piece) => fieldLifeLook(piece, 4))).size).toBeGreaterThan(1);
    expect(fieldLifeLook({ look: 7 }, 4)).toBe(3);
    expect(fieldLifeLook({ look: 7 }, 0)).toBe(0);
  });
});

describe('#4366 herds on open ground no land use maps', () => {
  /** A site of no land use whose mask reads `classAt`, with `more` over it. */
  const open = (
    classAt: (x: number, z: number) => LandClass = () => 'other',
    more: Partial<FieldLifeSite> = {},
  ): FieldLifeSite => site([], more, classAt);
  const animalsOf = (on: FieldLifeSite): readonly FieldLife[] =>
    along(on).filter((piece) => piece.kind !== 'bale');
  const OPEN = animalsOf(open());
  /** Whether the mask reads `other` at a piece and at the four points its edge distance from it. */
  const wellInsideOther = (classAt: (x: number, z: number) => LandClass, piece: FieldLife) =>
    [
      [0, 0],
      [FIELD_LIFE_EDGE_METRES, 0],
      [-FIELD_LIFE_EDGE_METRES, 0],
      [0, FIELD_LIFE_EDGE_METRES],
      [0, -FIELD_LIFE_EDGE_METRES],
    ].every(([dx, dz]) => classAt(piece.x + (dx as number), piece.z + (dz as number)) === 'other');

  it('grazes herds there, back from the road, and lays no bale', () => {
    expect(OPEN.length).toBeGreaterThan(10);
    expect(new Set(OPEN.map((piece) => piece.kind))).toStrictEqual(new Set(['cow', 'sheep']));
    expect(along(open()).every((piece) => piece.kind !== 'bale')).toBe(true);
    for (const piece of OPEN) {
      expect(Math.abs(piece.x)).toBeGreaterThanOrEqual(FIELD_LIFE_ROAD_CLEAR_METRES);
    }
  });

  it('grazes it at its named share of a mapped meadow’s herds', () => {
    // A strip 70 m wide and 6 km long, so no frame meets its cap: open ground,
    // and the same strip mapped as a meadow. A herd wears one coat, so a coat
    // is a herd.
    const strip = (x: number): boolean => x > 30 && x < 100;
    const herds = (on: FieldLifeSite): number => {
      const looks = new Set<number>();
      for (let z = 0; z <= 6_000; z += 50) {
        for (const piece of fieldLifeAt(on, 0, z, 0, z - 40).pieces) looks.add(piece.look);
      }
      return looks.size;
    };
    const inferred = herds(open((x) => (strip(x) ? 'other' : 'wood')));
    const mapped = herds(
      site([rectangle('meadow', 30, 100, -500, 6_500)], {}, (x) => (strip(x) ? undefined : 'wood')),
    );
    expect(mapped).toBeGreaterThan(30);
    const named = FIELD_HERD_INFERRED_SHARE / FIELD_HERD_SHARE;
    expect(named).toBeCloseTo(0.3, 5);
    expect(inferred / mapped).toBeGreaterThan(named * 0.6);
    expect(inferred / mapped).toBeLessThan(named * 1.4);
  });

  it('stands none on, or within its edge distance of, a wood, water, a park or built-up land', () => {
    const classAt = (x: number, z: number): LandClass =>
      x > 60 && x < 120
        ? 'wood'
        : x < -60 && x > -120
          ? 'water'
          : z > 400 && z < 470
            ? 'park'
            : x < -150
              ? 'built-up'
              : z > 800
                ? 'unknown'
                : 'other';
    const kept = animalsOf(open(classAt));
    expect(kept.length).toBeGreaterThan(5);
    for (const piece of kept) expect(wellInsideOther(classAt, piece)).toBe(true);
    // Non-vacuity: herds graze up to the edges of the wood and the water.
    const besideAnEdge = (piece: FieldLife): boolean =>
      [60, 120].some((edge) => Math.abs(Math.abs(piece.x) - edge) < 10);
    expect(kept.filter(besideAnEdge).length).toBeGreaterThan(2);
  });

  it('grazes a herd only round a middle on open ground, never spilling onto it from a wood', () => {
    // Islands of open ground 24 m square at the corner of every herd cell, wood
    // between: a herd's middle falls on one in (24 / 60)² of the cells.
    const island = (v: number): boolean =>
      ((v % FIELD_HERD_CELL_METRES) + FIELD_HERD_CELL_METRES) % FIELD_HERD_CELL_METRES < 24;
    const classAt = (x: number, z: number): LandClass =>
      island(x) && island(z) ? 'other' : 'wood';
    const on = open(classAt, { road: () => Number.POSITIVE_INFINITY });
    const looks = new Set<number>();
    let cells = 0;
    // 80 km of windows that do not overlap, for a count well clear of chance.
    for (let z = 0; z <= 80_000; z += 2 * FIELD_LIFE_REACH_METRES) {
      for (const piece of fieldLifeAt(on, 0, z, 0, z).pieces) {
        expect(wellInsideOther(classAt, piece)).toBe(true);
        looks.add(piece.look);
      }
      cells += (Math.PI * FIELD_LIFE_REACH_METRES ** 2) / FIELD_HERD_CELL_METRES ** 2;
    }
    // At most the herds whose middle is on an island (some put no member on
    // it), and none from the wood round it: measured 106 of 135 so, and 163
    // with a herd's middle allowed in the wood.
    const onIslands = cells * FIELD_HERD_INFERRED_SHARE * (24 / FIELD_HERD_CELL_METRES) ** 2;
    expect(looks.size).toBeGreaterThan(onIslands / 2);
    expect(looks.size).toBeLessThan(onIslands);
  });

  it('stands none on or beside a mapped building', () => {
    // Footprints where open ground's animals stand with none there.
    const stood = OPEN.filter((_, index) => index % 4 === 0);
    expect(stood.length).toBeGreaterThan(2);
    const buildings = stood.map(({ x, z }) => footprint(x - 4, x + 4, z - 6, z + 6));
    const kept = animalsOf(open(undefined, { buildings }));
    expect(kept.length).toBeGreaterThan(5);
    for (const piece of kept) {
      for (const { x, z } of stood) {
        const ox = Math.max(Math.abs(piece.x - x) - 4, 0);
        const oz = Math.max(Math.abs(piece.z - z) - 6, 0);
        expect(Math.hypot(ox, oz)).toBeGreaterThanOrEqual(FIELD_LIFE_BUILDING_CLEAR_METRES);
      }
    }
    // The same rule in a mapped meadow.
    const meadow = along(site([MEADOW]));
    const inMeadow = meadow.filter((_, index) => index % 4 === 0);
    const fenced = along(
      site([MEADOW], {
        buildings: inMeadow.map(({ x, z }) => footprint(x - 1, x + 1, z - 1, z + 1)),
      }),
    );
    for (const piece of fenced) {
      for (const { x, z } of inMeadow) {
        expect(Math.hypot(piece.x - x, piece.z - z)).toBeGreaterThanOrEqual(
          FIELD_LIFE_BUILDING_CLEAR_METRES,
        );
      }
    }
  });

  it('keeps a herd’s middle its distance from built-up land, mapped or inferred', () => {
    // Built-up land from x = 150: everything nearer than it is still `other`.
    const town = 150;
    const kept = animalsOf(
      open((x) => (x >= town ? 'built-up' : 'other'), {
        land: {
          classAt: (x) => (x >= town ? 'built-up' : 'other'),
          builtUpDistances: (points, count, into) => {
            for (let at = 0; at < count; at += 1) {
              into[at] = Math.max(0, town - (points[at * 2] as number));
            }
          },
        },
      }),
    );
    expect(kept.length).toBeGreaterThan(5);
    // A herd spreads 14 m at most from its middle.
    for (const piece of kept)
      expect(piece.x).toBeLessThan(town - FIELD_INFERRED_TOWN_CLEAR_METRES + 14);
    // Non-vacuity: with no town, the same ground has herds there.
    expect(
      OPEN.some(
        (piece) => piece.x > town - FIELD_INFERRED_TOWN_CLEAR_METRES + 14 && piece.x < town,
      ),
    ).toBe(true);
  });

  it('grazes none where more footprints than a farmstead’s stand round the herd’s middle', () => {
    // A cluster of footprints out on the open ground, each a metre square.
    const at = { x: -100, z: 500 };
    const cluster = (count: number, kind: 'building' | 'building_part' = 'building') =>
      Array.from({ length: count }, (_, index) => ({
        ...footprint(at.x + index * 2, at.x + index * 2 + 1, at.z, at.z + 1),
        kind,
      }));
    const reach = FIELD_INFERRED_FOOTPRINT_REACH_METRES - 14;
    const near = (pieces: readonly FieldLife[]) =>
      pieces.filter((piece) => Math.hypot(piece.x - at.x, piece.z - at.z) < reach);
    // A farmstead's worth: herds round it still.
    const farmstead = cluster(FIELD_INFERRED_MOST_FOOTPRINTS);
    expect(near(animalsOf(open(undefined, { buildings: farmstead }))).length).toBeGreaterThan(0);
    // A building's parts repeat it and are not counted.
    expect(
      near(
        animalsOf(open(undefined, { buildings: [...farmstead, ...cluster(5, 'building_part')] })),
      ).length,
    ).toBeGreaterThan(0);
    // One more, and none within the reach of them.
    const street = cluster(FIELD_INFERRED_MOST_FOOTPRINTS + 1);
    expect(near(animalsOf(open(undefined, { buildings: street })))).toHaveLength(0);
  });

  it('grazes none inside a mapped polygon of a kind the mask reads as `other`', () => {
    // A `stadium` reads `other` in the mask (`land-class.ts` §`CODE_MAPPED_OTHER`),
    // and inference leaves the streets under it alone: so the polygon, not the
    // mask, must keep a herd off it.
    const unnamed = rectangle('stadium', 60, 400, -500, 1_500);
    const kept = along(site([unnamed], {}, () => 'other')).filter((piece) => piece.kind !== 'bale');
    for (const piece of kept) expect(piece.x > 60 && piece.x < 400).toBe(false);
    // Non-vacuity: the open ground on either side of it is grazed, up to its edge.
    expect(kept.some((piece) => piece.x < 0)).toBe(true);
    expect(kept.some((piece) => piece.x > 0 && piece.x < 60)).toBe(true);
    // One whose box begins just past a window's edge keeps a herd whose
    // middle is in it off the window's ground, as a window holding it does.
    const edge = FIELD_LIFE_REACH_METRES;
    const past = rectangle('stadium', edge + 1, 400, -500, 40_500);
    const strip = site([past], { road: () => Number.POSITIVE_INFINITY }, (x) =>
      x > 150 ? 'other' : 'wood',
    );
    const key = (piece: FieldLife): string => `${String(piece.x)},${String(piece.z)}`;
    let compared = 0;
    for (let z = 0; z <= 40_000; z += 2 * edge) {
      const holding = new Set(fieldLifeAt(strip, 100, z, 100, z).pieces.map(key));
      for (const piece of fieldLifeAt(strip, 0, z, 0, z).pieces) {
        expect(holding.has(key(piece))).toBe(true);
        compared += 1;
      }
    }
    expect(compared).toBeGreaterThan(50);
    // Further past it than a sheep spreads, and still within a cow's: a cow
    // whose middle is in it reaches a member into the window, and the polygon
    // keeps that herd off, as it does where no polygon is there to drop. The
    // place is one a search of this seed found; the comparison proves it.
    const ground = (landUse: readonly LandUseFeature[]): FieldLifeSite =>
      site(landUse, { seed: 0, road: () => Number.POSITIVE_INFINITY }, (x) =>
        x > 150 ? 'other' : 'wood',
      );
    const at = 4_438;
    const beyond = ground([rectangle('stadium', edge + 12, 400, -500, 40_500)]);
    const stays = new Set(fieldLifeAt(beyond, 0, at, 0, at).pieces.map(key));
    const lost = fieldLifeAt(ground([]), 0, at, 0, at).pieces.filter(
      (piece) => !stays.has(key(piece)),
    );
    expect(lost.length).toBeGreaterThan(0);
    // A cow spreads 14 m at most from its middle.
    for (const piece of lost) expect(piece.x).toBeGreaterThan(edge + 12 - 14);
    const holds = new Set(fieldLifeAt(beyond, 100, at, 100, at).pieces.map(key));
    for (const each of stays) expect(holds.has(each)).toBe(true);
  });

  it('grazes no herd round a middle in such a polygon, and no member on it, however narrow', () => {
    // A `stadium` 10 m wide and 40 km long, open ground either side: a herd
    // spreads 11 m to 14 m, so one whose middle were in it would stand on both sides.
    const unnamed = rectangle('stadium', 100, 110, -500, 40_500);
    const on = site([unnamed], { road: () => Number.POSITIVE_INFINITY }, () => 'other');
    const west: FieldLife[] = [];
    const east: FieldLife[] = [];
    for (let z = 0; z <= 40_000; z += 2 * FIELD_LIFE_REACH_METRES) {
      for (const piece of fieldLifeAt(on, 105, z, 105, z).pieces) {
        expect(piece.x > 100 && piece.x < 110).toBe(false);
        (piece.x <= 100 ? west : east).push(piece);
      }
    }
    // A herd wears one coat and stands within twice its spread of itself.
    const across = west.filter((a) =>
      east.some((b) => a.look === b.look && Math.hypot(a.x - b.x, a.z - b.z) < 2 * 14),
    );
    expect(across).toHaveLength(0);
    // Non-vacuity: many members graze within a spread of it, on both sides.
    const beside = (piece: FieldLife): boolean => Math.abs(piece.x - 105) < 5 + 14;
    expect(west.filter(beside).length).toBeGreaterThan(20);
    expect(east.filter(beside).length).toBeGreaterThan(20);
  });

  it('grazes none where the ground is not covered, as with no corridor', () => {
    expect(
      fieldLifeAt(
        open(() => 'unknown'),
        0,
        500,
        0,
        460,
      ),
    ).toBe(NO_FIELD_LIFE);
  });
});
