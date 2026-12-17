// SPDX-License-Identifier: Apache-2.0

import { cpus } from 'node:os';

import { describe, expect, it } from 'vitest';

import { decodeTile } from './decode';
import {
  BUILDING_FIELDS_DECODED,
  BUILDING_PART_FIELDS_DECODED,
  buildingFieldCaseTile,
  buildingFieldControlTile,
  buildingFieldsTile,
  buildingPartTile,
  EARTH,
  encodeTile,
  DROPPED_PLACE_FIXTURES,
  FIXTURE_EXTENT,
  FIXTURE_FRAME,
  FIXTURE_TILE,
  footprintTile,
  footwayTile,
  HOSTILE_BUILDING_FIELD_CASES,
  HOSTILE_FIXTURES,
  HOSTILE_ROAD_FIELD_CASES,
  KEPT_PLACE,
  LIMIT_NAMES,
  lakeTile,
  line,
  millionLineToTile,
  NAMED_FIXTURES,
  PLACE_FIXTURE_POINTS,
  PITCH_FIXTURE_POLYGONS,
  pitchesTile,
  PLACE_SENTINEL,
  placesTile,
  placesTileOf,
  POI_FIXTURE_BUILDINGS,
  POI_SENTINEL,
  POISON,
  poisTile,
  poisTileOf,
  POI_MATCH_STORM,
  poiMatchStormTile,
  RESIDENTIAL_FOOTPRINTS,
  residentialBlockTile,
  ROAD_FIELD_FIXTURE_STREETS,
  roadFieldCaseTile,
  roadFieldControlTile,
  roadFieldsTile,
  SIDEWALK_LINE,
  sidewalkTile,
  STREET_FIXTURE_ROADS,
  streetsTile,
  tileAtLimit,
  WATER_LINE_FIXTURE_KEPT,
  WATER_LINE_FIXTURE_LINES,
  waterLinesTile,
  WOOD_HOLE,
  WOOD_OUTER,
  woodWithHoleTile,
} from './testing';
import {
  DEFAULT_DECODE_LIMITS,
  MAX_FEATURES_PER_LAYER,
  MAX_PLACES_PER_TILE,
  MAX_POIS_PER_TILE,
  MAX_VERTICES_PER_TILE,
} from './limits';
import {
  BUILDING_FIELD_NAMES,
  BUILDING_FIELD_RULES,
  NO_BUILDING_FIELDS,
  NO_ROAD_FIELDS,
  POI_CLASSES,
  type BuildingFieldName,
} from './schema';
import type { BuildingFeature, DecodedTile, DecodeRefusal, StreetRoadFields } from './types';

function decoded(bytes: Uint8Array): DecodedTile {
  const result = decodeTile(bytes, FIXTURE_TILE, FIXTURE_FRAME);
  if ('reason' in result) throw new Error(`refused: ${result.reason}`);
  return result;
}

/**
 * The fastest of five timed decodes of `bytes`, after one untimed decode to
 * warm the JIT, as a long-lived page would be. A wall-clock sample of ONE call
 * also times whatever else the process did meanwhile — a collection, a
 * preemption, the coverage writer — and #2595 is one such sample reading
 * 50.34 ms against a 50 ms bound on a nightly runner under coverage, green on
 * the re-run. The fastest of five is the decoder's own cost: a decoder that is
 * slow is slow in all five.
 */
function bestOfFive(bytes: Uint8Array): number {
  decodeTile(bytes, FIXTURE_TILE, FIXTURE_FRAME);
  let fastest = Number.POSITIVE_INFINITY;
  for (let i = 0; i < 5; i++) {
    const started = performance.now();
    decodeTile(bytes, FIXTURE_TILE, FIXTURE_FRAME);
    fastest = Math.min(fastest, performance.now() - started);
  }
  return fastest;
}

/**
 * The game's projection for a tile pixel, written out independently of
 * `projection.ts`: Web Mercator to degrees, then `terrain.ts`
 * §localGroundPosition (x WEST, z north).
 */
function expectedMetres(px: number, py: number): { x: number; z: number } {
  const n = 2 ** 15;
  const longitude = ((FIXTURE_TILE.x + px / FIXTURE_EXTENT) / n) * 360 - 180;
  const latitude =
    (Math.atan(Math.sinh(Math.PI * (1 - (2 * (FIXTURE_TILE.y + py / FIXTURE_EXTENT)) / n))) * 180) /
    Math.PI;
  const k = 111_320 * Math.cos((FIXTURE_FRAME.latitude * Math.PI) / 180);
  return {
    x: (FIXTURE_FRAME.longitude - longitude) * k,
    z: (latitude - FIXTURE_FRAME.latitude) * 111_320,
  };
}

function vertices(ring: Float32Array): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i < ring.length; i += 2) out.push([ring[i] as number, ring[i + 1] as number]);
  return out;
}

/** Each expected pixel vertex appears in the ring, to 1 cm, in some rotation and direction. */
function expectRingAt(ring: Float32Array, pixels: readonly (readonly [number, number])[]): void {
  const got = vertices(ring);
  expect(got).toHaveLength(pixels.length);
  for (const [px, py] of pixels) {
    const want = expectedMetres(px, py);
    const match = got.some(([x, z]) => Math.abs(x - want.x) < 0.01 && Math.abs(z - want.z) < 0.01);
    expect(match, `vertex at pixel ${String(px)},${String(py)}`).toBe(true);
  }
}

describe('decodeTile on the named fixtures', () => {
  it('residential block: the land use and three footprints, at their heights', () => {
    const tile = decoded(residentialBlockTile());
    expect(tile.landUse.map((f) => [f.layer, f.kind])).toEqual([['landuse', 'residential']]);
    expect(tile.buildings).toHaveLength(3);
    RESIDENTIAL_FOOTPRINTS.forEach(([x0, y0, x1, y1, height], i) => {
      const building = tile.buildings[i];
      expect(building?.kind).toBe('building');
      expect(building?.heightMetres).toBe(height);
      expect(building?.minHeightMetres).toBeNull();
      expect(building?.rings).toHaveLength(1);
      expectRingAt(building?.rings[0] as Float32Array, [
        [x0, y0],
        [x1, y0],
        [x1, y1],
        [x0, y1],
      ]);
    });
    expect(tile.paths).toEqual([]);
  });

  it('a missing height is null, never 0', () => {
    const tile = decoded(residentialBlockTile());
    expect(tile.buildings[2]?.heightMetres).toBeNull();
  });

  it('wood with a hole: one polygon of two rings, the hole kept as a hole', () => {
    const tile = decoded(woodWithHoleTile());
    expect(tile.landUse).toHaveLength(1);
    const wood = tile.landUse[0];
    expect(wood?.kind).toBe('wood');
    expect(wood?.rings).toHaveLength(2);
    expectRingAt(wood?.rings[0] as Float32Array, WOOD_OUTER);
    expectRingAt(wood?.rings[1] as Float32Array, WOOD_HOLE);
  });

  it('lake: the water polygon, and since #2659 its stream as a water line; its label point is not kept', () => {
    const tile = decoded(lakeTile());
    expect(tile.landUse.map((f) => [f.layer, f.kind, f.rings.length])).toEqual([
      ['water', 'lake', 1],
    ]);
    expect(tile.paths).toEqual([]);
    expect(tile.waterLines.map((f) => [f.kind, f.line.length])).toEqual([['stream', 6]]);
  });

  it('water lines — #2659, #2974: a river, a stream, a canal, a ditch and a drain, along their lines; never any other kind', () => {
    const tile = decoded(waterLinesTile());
    expect(tile.waterLines.map((f) => f.kind)).toEqual([
      'river',
      'stream',
      'canal',
      'ditch',
      'drain',
    ]);
    expect([...WATER_LINE_FIXTURE_KEPT]).toEqual(tile.waterLines.map((f) => f.kind));
    for (const kept of tile.waterLines) {
      const spec = WATER_LINE_FIXTURE_LINES.find((each) => each.kind === kept.kind);
      const got = vertices(kept.line);
      expect(got).toHaveLength(spec?.line.length ?? -1);
      spec?.line.forEach(([px, py], i) => {
        const want = expectedMetres(px, py);
        expect(Math.abs((got[i] as [number, number])[0] - want.x)).toBeLessThan(0.01);
        expect(Math.abs((got[i] as [number, number])[1] - want.z)).toBeLessThan(0.01);
      });
    }
    // The polygon beside them is still land use, and no line became one.
    expect(tile.landUse.map((f) => [f.layer, f.kind])).toEqual([['water', 'lake']]);
    expect(tile.paths).toEqual([]);
    expect(tile.streets).toEqual([]);
  });

  it('a tile with no water lines has none', () => {
    expect(decoded(residentialBlockTile()).waterLines).toEqual([]);
    expect(decoded(sidewalkTile()).waterLines).toEqual([]);
  });

  it('sidewalk: the footway is kept along its line; the street beside it is a street, not a path', () => {
    const tile = decoded(sidewalkTile());
    expect(tile.paths).toHaveLength(1);
    // #1565: the residential street is kept, in `streets`, never in `paths`.
    expect(tile.streets.map((street) => [street.kind, street.kindDetail])).toEqual([
      ['minor_road', 'residential'],
    ]);
    const path = tile.paths[0];
    expect(path?.kind).toBe('path');
    expect(path?.kindDetail).toBe('sidewalk');
    const got = vertices(path?.line as Float32Array);
    expect(got).toHaveLength(SIDEWALK_LINE.length);
    SIDEWALK_LINE.forEach(([px, py], i) => {
      const want = expectedMetres(px, py);
      expect(Math.abs((got[i] as [number, number])[0] - want.x)).toBeLessThan(0.01);
      expect(Math.abs((got[i] as [number, number])[1] - want.z)).toBeLessThan(0.01);
    });
  });

  it('streets — #1565: highway, major and minor roads, and `other` where it is a street; never rail, ferry or a footway; #2660: rail kept as track apart', () => {
    const tile = decoded(streetsTile());
    const sinkOf = (kind: string, detail: string): string | null => {
      if (tile.streets.some((f) => f.kind === kind && f.kindDetail === detail)) return 'streets';
      if (tile.paths.some((f) => f.kind === kind && f.kindDetail === detail)) return 'paths';
      if (kind === 'rail' && tile.rails.some((f) => f.kindDetail === detail)) return 'rails';
      return null;
    };
    for (const road of STREET_FIXTURE_ROADS) {
      expect([road.kind, road.kindDetail, sinkOf(road.kind, road.kindDetail ?? '')]).toEqual([
        road.kind,
        road.kindDetail,
        road.sink,
      ]);
    }
    expect(tile.streets).toHaveLength(
      STREET_FIXTURE_ROADS.filter((r) => r.sink === 'streets').length,
    );
    // Grade separation (#1565): `is_bridge` and `is_tunnel` as booleans; absent or `false` is at grade.
    for (const road of STREET_FIXTURE_ROADS.filter((r) => r.sink === 'streets')) {
      const street = tile.streets.find(
        (f) => f.kind === road.kind && f.kindDetail === (road.kindDetail ?? ''),
      );
      expect([road.kind, road.kindDetail, street?.grade]).toEqual([
        road.kind,
        road.kindDetail,
        road.grade ?? 'ground',
      ]);
    }
    // #2660: a railway kept as track carries its grade as a street does, and nothing else.
    expect(tile.rails).toHaveLength(STREET_FIXTURE_ROADS.filter((r) => r.sink === 'rails').length);
    for (const road of STREET_FIXTURE_ROADS.filter((r) => r.sink === 'rails')) {
      const rail = tile.rails.find((f) => f.kindDetail === road.kindDetail);
      expect([road.kindDetail, rail?.grade]).toEqual([road.kindDetail, road.grade ?? 'ground']);
      expect(Object.keys(rail ?? {}).sort()).toEqual(['grade', 'kindDetail', 'line']);
    }
    // Along its line, in the corridor frame: the minor road's two ends.
    const minor = tile.streets.find((f) => f.kind === 'minor_road');
    const got = vertices(minor?.line as Float32Array);
    const want = [expectedMetres(100, 1400), expectedMetres(4000, 1400)];
    want.forEach((point, i) => {
      expect(Math.abs((got[i] as [number, number])[0] - point.x)).toBeLessThan(0.01);
      expect(Math.abs((got[i] as [number, number])[1] - point.z)).toBeLessThan(0.01);
    });
  });

  it('footways — #4343: asked, each carries its grade as a street does; unasked, none', () => {
    const grades: readonly Readonly<Record<string, boolean>>[] = [
      { is_bridge: true },
      { is_tunnel: true },
      {},
      { is_bridge: false },
    ];
    const bytes = encodeTile([
      EARTH,
      {
        name: 'roads',
        features: grades.map((grade, index) => ({
          type: 2,
          tags: { kind: 'path', kind_detail: 'pedestrian', ...grade },
          geometry: line([
            [
              [100, 300 + 300 * index],
              [4000, 300 + 300 * index],
            ],
          ]),
        })),
      },
    ]);
    const tile = decodeTile(bytes, FIXTURE_TILE, FIXTURE_FRAME, DEFAULT_DECODE_LIMITS, {
      footwayGrades: true,
    });
    if ('reason' in tile) throw new Error(`refused: ${tile.reason}`);
    expect(tile.paths.map((path) => path.grade)).toStrictEqual([
      'bridge',
      'tunnel',
      'ground',
      'ground',
    ]);
    // Unasked, a footway carries no grade: a ride's corridor reads only #1551's fields.
    for (const path of decoded(bytes).paths)
      expect(Object.keys(path).sort()).toStrictEqual(['kind', 'kindDetail', 'line']);
  });

  it('pitches — #2688: a pitch keeps its sport where it is one the world draws, and nothing else does', () => {
    const tile = decoded(pitchesTile());
    expect(tile.landUse.map((f) => [f.kind, f.sport ?? null])).toEqual(
      PITCH_FIXTURE_POLYGONS.map((p) => [p.kind, p.kept]),
    );
    // Absent, not undefined-valued, where none is kept: the packed corridor carries no key for it.
    for (const feature of tile.landUse) {
      if (feature.sport === undefined) expect('sport' in feature).toBe(false);
    }
  });

  it('building_part: its height and its min_height; the address point is dropped', () => {
    const tile = decoded(buildingPartTile());
    expect(tile.buildings.map((b) => [b.kind, b.heightMetres, b.minHeightMetres])).toEqual([
      ['building_part', 30, 12],
    ]);
  });

  it('the projection is the game’s: x is WEST, so a point east of the origin is negative x', () => {
    // The sidewalk runs west to east across the tile, so x must fall along it.
    const line = decoded(sidewalkTile()).paths[0]?.line as Float32Array;
    expect(line[0] as number).toBeGreaterThan(line[line.length - 2] as number);
    // And a footprint south of the origin has negative z.
    const footprint = decoded(residentialBlockTile()).buildings[0]?.rings[0] as Float32Array;
    expect(footprint[1] as number).toBeLessThan(0);
  });
});

describe('decodeTile returns only the fields P-4 names', () => {
  /** Every key and every primitive value anywhere in the result. */
  function walk(value: unknown, keys: Set<string>, values: unknown[]): void {
    if (value instanceof Float32Array) {
      values.push(...value);
      return;
    }
    if (Array.isArray(value)) {
      for (const item of value) walk(item, keys, values);
      return;
    }
    if (value !== null && typeof value === 'object') {
      for (const [key, inner] of Object.entries(value)) {
        keys.add(key);
        walk(inner, keys, values);
      }
      return;
    }
    values.push(value);
  }

  for (const [name, build] of Object.entries(NAMED_FIXTURES)) {
    it(`${name}: no name, pmap:*, address or id survives, as a key or as a value`, () => {
      const keys = new Set<string>();
      const values: unknown[] = [];
      walk(decoded(build()), keys, values);
      const allowed = [
        'tile',
        'z',
        'x',
        'y',
        'landUse',
        'buildings',
        'paths',
        'streets',
        'layer',
        'kind',
        'rings',
        'heightMetres',
        'minHeightMetres',
        'kindDetail',
        'grade',
        'line',
        'places',
        'populationRank',
        // #2659.
        'waterLines',
        // #2660.
        'rails',
        // #2688: a pitch's sport.
        'sport',
        // #2892: the road fields and their count.
        'oneway',
        'access',
        'isLink',
        'roadValuesDefaulted',
        // #2975: a footprint's POI class, and nothing else of a POI.
        'poi',
        // #4365: the traffic signals, each a kind and a point.
        'signals',
        // #1789: the building fields, from the one list.
        ...BUILDING_FIELD_NAMES,
      ];
      for (const key of keys) expect(allowed).toContain(key);
      const poisonValues: unknown[] = Object.values(POISON);
      for (const value of values) {
        expect(poisonValues).not.toContain(value);
        if (typeof value === 'number') {
          // Ids are POISON.id and the next few; nothing near them is a coordinate.
          expect(Math.abs(value - POISON.id)).toBeGreaterThan(1000);
        }
      }
      const text = JSON.stringify(decoded(build()));
      expect(text).not.toContain('Fixture Lane');
      expect(text).not.toContain(POISON.pmapKind);
    });
  }
});

describe('decodeTile reads places: the kind and the rank, never the name (#1632, ADR 0055)', () => {
  it('keeps every kind and detail ADR 0055 D-2 lists, with its rank, at its point', () => {
    const tile = decoded(placesTile());
    expect(tile.places.map((p) => [p.kind, p.kindDetail, p.populationRank])).toStrictEqual(
      PLACE_FIXTURE_POINTS.map((p) => [p.kind, p.kindDetail, p.populationRank]),
    );
    PLACE_FIXTURE_POINTS.forEach((place, index) => {
      const want = expectedMetres(place.at[0], place.at[1]);
      const got = tile.places[index];
      expect(Math.abs((got?.x ?? Number.NaN) - want.x)).toBeLessThan(0.01);
      expect(Math.abs((got?.z ?? Number.NaN) - want.z)).toBeLessThan(0.01);
    });
  });

  it('carries no name, wikidata or population: the sentinel is nowhere in the result', () => {
    const tile = decoded(placesTile());
    // Not vacuous: the sentinel's places were decoded.
    expect(tile.places).toHaveLength(PLACE_FIXTURE_POINTS.length);
    const text = JSON.stringify(tile);
    expect(text).not.toContain(PLACE_SENTINEL);
    expect(text).not.toContain('271828');
    expect(text).not.toContain('yes');
    expect(Object.keys(tile.places[0] ?? {}).sort()).toStrictEqual([
      'kind',
      'kindDetail',
      'populationRank',
      'x',
      'z',
    ]);
  });

  it('a tile with no places layer has none, and #1544’s residential block’s detail-less place is dropped', () => {
    expect(decoded(sidewalkTile()).places).toStrictEqual([]);
    expect(decoded(residentialBlockTile()).places).toStrictEqual([]);
  });

  for (const fixture of DROPPED_PLACE_FIXTURES) {
    it(`${fixture.name}: dropped without throwing; the tile and the other place stand`, () => {
      const result = decodeTile(fixture.bytes(), FIXTURE_TILE, FIXTURE_FRAME);
      if ('reason' in result) throw new Error(`refused: ${result.reason}`);
      expect(result.buildings).toHaveLength(1);
      expect(result.places.map((p) => [p.kind, p.kindDetail, p.populationRank])).toStrictEqual([
        [KEPT_PLACE.kind, KEPT_PLACE.kindDetail, KEPT_PLACE.populationRank],
      ]);
    });
  }

  it(`stops at ${String(MAX_PLACES_PER_TILE)} places a tile, and the tile is not refused`, () => {
    const over = decoded(placesTileOf(MAX_PLACES_PER_TILE + 5));
    expect(over.places).toHaveLength(MAX_PLACES_PER_TILE);
    // The kept ones are the first: every place past the bound has rank 11.
    expect(over.places.every((p) => p.populationRank === 10)).toBe(true);
    expect(over.buildings).toHaveLength(1);
    expect(decoded(placesTileOf(MAX_PLACES_PER_TILE)).places).toHaveLength(MAX_PLACES_PER_TILE);
  });
});

describe('decodeTile reads POIs: a class on the footprint, never a name, a brand or a point (#2975)', () => {
  it('gives each footprint the class of the POI it holds or stands beside, and none to the rest', () => {
    const tile = decoded(poisTile());
    expect(tile.buildings.map((b) => [b.kind, b.poi])).toStrictEqual(
      POI_FIXTURE_BUILDINGS.map((b) => [b.kind, b.poi]),
    );
  });

  it('keeps the footprints as they were: only `poi` is added, and a footprint with none has no key', () => {
    const tile = decoded(poisTile());
    const bare = tile.buildings.find((b) => b.poi === undefined);
    expect(bare !== undefined && 'poi' in bare).toBe(false);
    for (const [index, building] of tile.buildings.entries()) {
      expectRingAt(building.rings[0] as Float32Array, POI_FIXTURE_BUILDINGS[index]?.rings[0] ?? []);
      expect(building.heightMetres).toBe(6);
    }
  });

  it('carries no name, brand, kind_detail, wikidata or point: the sentinel is nowhere in the result', () => {
    const tile = decoded(poisTile());
    // Not vacuous: the sentinel's POIs were matched.
    expect(tile.buildings.filter((b) => b.poi !== undefined)).toHaveLength(5);
    const text = JSON.stringify(tile);
    expect(text).not.toContain(POI_SENTINEL);
    expect(Object.keys(tile)).not.toContain('pois');
  });

  it('a tile with no pois layer, or only a park in it, gives no footprint a class', () => {
    expect(decoded(buildingFieldsTile()).buildings.every((b) => b.poi === undefined)).toBe(true);
    expect(decoded(residentialBlockTile()).buildings.every((b) => b.poi === undefined)).toBe(true);
  });

  it(`stops at ${String(MAX_POIS_PER_TILE)} POIs a tile, and the tile is not refused`, () => {
    // Every POI past the bound is a fuel station, which would outrank the bakeries.
    const over = decoded(poisTileOf(MAX_POIS_PER_TILE + 5));
    expect(over.buildings.map((b) => b.poi)).toStrictEqual(['shop']);
    // Control: under a bound one higher, the first fuel station is read and wins.
    const lifted = decodeTile(poisTileOf(MAX_POIS_PER_TILE + 5), FIXTURE_TILE, FIXTURE_FRAME, {
      ...DEFAULT_DECODE_LIMITS,
      maxPoisPerTile: MAX_POIS_PER_TILE + 1,
    });
    if ('reason' in lifted) throw new Error(lifted.reason);
    expect(lifted.buildings.map((b) => b.poi)).toStrictEqual(['fuel']);
  });
});

/** A footprint's building fields alone, by name. */
function fieldsOf(building: BuildingFeature | undefined): Record<string, unknown> {
  return Object.fromEntries(
    BUILDING_FIELD_NAMES.map((name) => [name, building === undefined ? undefined : building[name]]),
  );
}

describe('decodeTile reads the building fields, whitelisted and clamped (#1789)', () => {
  it('reads every field of a footprint #1557’s profile wrote, and of a building_part', () => {
    const tile = decoded(buildingFieldsTile());
    expect(tile.buildings.map((b) => [b.kind, b.heightMetres, b.minHeightMetres])).toStrictEqual([
      ['building', 14, null],
      ['building_part', 40, 3],
      ['building', null, null],
    ]);
    expect(fieldsOf(tile.buildings[0])).toStrictEqual(BUILDING_FIELDS_DECODED);
    expect(fieldsOf(tile.buildings[1])).toStrictEqual(BUILDING_PART_FIELDS_DECODED);
    // A footprint that carries none of the keys has every field null.
    expect(fieldsOf(tile.buildings[2])).toStrictEqual(NO_BUILDING_FIELDS);
  });

  it('gives every field null for a tile that carries none, as Protomaps’ own build does', () => {
    const tile = decoded(residentialBlockTile());
    expect(tile.buildings).toHaveLength(3);
    for (const building of tile.buildings) {
      expect(fieldsOf(building)).toStrictEqual(NO_BUILDING_FIELDS);
    }
    expect(fieldsOf(decoded(buildingPartTile()).buildings[0])).toStrictEqual(NO_BUILDING_FIELDS);
  });

  it('stores no string from a tile: every field is a number in its range, a member of its whitelist, or null', () => {
    // Derived from the field list: a footprint key outside the three base
    // fields, the rings and the list is a red test, and so is a value of
    // another shape, so a new string-typed field cannot slip in.
    const base = ['kind', 'heightMetres', 'minHeightMetres', 'rings'];
    const tiles = [
      ...Object.values(NAMED_FIXTURES).map((build) => decoded(build())),
      ...HOSTILE_BUILDING_FIELD_CASES.map((fieldCase) => decoded(buildingFieldCaseTile(fieldCase))),
    ];
    let checked = 0;
    let set = 0;
    for (const tile of tiles) {
      for (const building of tile.buildings) {
        // #2975: a footprint's POI class, where it has one, is one of the decoder's three.
        if ('poi' in building) expect(POI_CLASSES as readonly unknown[]).toContain(building.poi);
        const extra = Object.keys(building).filter((key) => !base.includes(key) && key !== 'poi');
        expect(extra.sort()).toStrictEqual([...BUILDING_FIELD_NAMES].sort());
        for (const name of extra as BuildingFieldName[]) {
          const value: unknown = building[name];
          checked += 1;
          if (value === null) continue;
          set += 1;
          const rule = BUILDING_FIELD_RULES[name];
          switch (rule.kind) {
            case 'enum':
              expect(rule.values as readonly unknown[], name).toContain(value);
              break;
            case 'clamped':
              expect(Number.isInteger(value), name).toBe(true);
              expect(value as number).toBeGreaterThanOrEqual(rule.min);
              expect(value as number).toBeLessThanOrEqual(rule.max);
              break;
            case 'index':
              expect(Number.isInteger(value), name).toBe(true);
              expect(value as number).toBeGreaterThanOrEqual(0);
              expect(value as number).toBeLessThan(rule.size);
              break;
            case 'direction':
              expect(Number.isInteger(value), name).toBe(true);
              expect((value as number) % rule.step).toBe(0);
              expect(value as number).toBeGreaterThanOrEqual(0);
              expect(value as number).toBeLessThan(360);
              break;
          }
        }
      }
    }
    // Not vacuous: thousands of fields were looked at, and many were set.
    expect(checked).toBeGreaterThan(1000);
    expect(set).toBeGreaterThan(100);
  });

  for (const fieldCase of HOSTILE_BUILDING_FIELD_CASES) {
    it(`${fieldCase.name}: ${fieldCase.expected === null ? 'null' : `clamped to ${String(fieldCase.expected)}`}, and the tile’s other features decode unchanged`, () => {
      const result = decodeTile(buildingFieldCaseTile(fieldCase), FIXTURE_TILE, FIXTURE_FRAME);
      if ('reason' in result) throw new Error(`refused: ${result.reason}`);
      const control = decoded(buildingFieldControlTile());
      // The case's footprint is kept, with the value its rule made of the
      // hostile one, and every other field null.
      expect(result.buildings).toHaveLength(3);
      expect(fieldsOf(result.buildings[1])).toStrictEqual({
        ...NO_BUILDING_FIELDS,
        [fieldCase.field]: fieldCase.expected,
      });
      // The rest of the tile is as it is without the case's footprint.
      expect([result.buildings[0], result.buildings[2]]).toStrictEqual(control.buildings);
      expect(fieldsOf(result.buildings[0])).toStrictEqual(BUILDING_FIELDS_DECODED);
      expect(result.landUse).toStrictEqual(control.landUse);
      expect(result.paths).toStrictEqual(control.paths);
      expect(result.landUse).toHaveLength(1);
      expect(result.paths).toHaveLength(1);
    });
  }
});

describe('decodeTile reads the road fields the street graph needs (#2892, ADR 0091 D-2)', () => {
  const roadFieldsOf = (street: StreetRoadFields | undefined): StreetRoadFields => ({
    oneway: street?.oneway as StreetRoadFields['oneway'],
    access: street?.access as StreetRoadFields['access'],
    isLink: street?.isLink as boolean,
  });

  it('reads oneway, access and is_link on each street to the decoder’s own constant', () => {
    const tile = decoded(roadFieldsTile());
    expect(tile.streets.map(roadFieldsOf)).toStrictEqual(
      ROAD_FIELD_FIXTURE_STREETS.map((street) => street.expected),
    );
    // The fields sit beside the street's own: the last row is on a bridge.
    expect(tile.streets.at(-1)?.grade).toBe('bridge');
    expect(tile.streets.at(-1)?.kindDetail).toBe('trunk');
    // The footway and the railway carry values the lists do not name; they
    // are not streets, so nothing of theirs was counted.
    expect(tile.paths).toHaveLength(1);
    expect(tile.roadValuesDefaulted).toBe(0);
  });

  it('a street that carries none of them gets every default, never undefined', () => {
    for (const build of [streetsTile, sidewalkTile]) {
      const tile = decoded(build());
      expect(tile.streets.length).toBeGreaterThan(0);
      for (const street of tile.streets) {
        expect(roadFieldsOf(street)).toStrictEqual(NO_ROAD_FIELDS);
        expect(Object.keys(street).sort()).toStrictEqual(
          ['access', 'grade', 'isLink', 'kind', 'kindDetail', 'line', 'oneway'].sort(),
        );
      }
      expect(tile.roadValuesDefaulted).toBe(0);
    }
  });

  it('with the road fields present, no name, address, pmap:* field or id survives', () => {
    const bytes = roadFieldsTile();
    // Not vacuous: the tile carries the name and the address on every road.
    const raw = new TextDecoder().decode(bytes);
    expect(raw).toContain(POISON.name);
    expect(raw).toContain(`addr_housenumber`);
    const tile = decoded(bytes);
    const text = JSON.stringify(tile);
    for (const poison of [POISON.name, POISON.nameEn, POISON.pmapKind, 'addr_housenumber']) {
      expect(text).not.toContain(poison);
    }
    for (const street of tile.streets) {
      expect(Object.values(street)).not.toContain(POISON.address);
      expect(Object.values(street)).not.toContain(POISON.id);
    }
  });

  for (const fieldCase of HOSTILE_ROAD_FIELD_CASES) {
    it(`${fieldCase.name}: the default, counted once, and the tile’s other features unchanged`, () => {
      const result = decodeTile(roadFieldCaseTile(fieldCase), FIXTURE_TILE, FIXTURE_FRAME);
      if ('reason' in result) throw new Error(`refused: ${result.reason}`);
      const control = decoded(roadFieldControlTile());
      expect(result.streets).toHaveLength(3);
      expect(roadFieldsOf(result.streets[1])).toStrictEqual(NO_ROAD_FIELDS);
      expect(result.roadValuesDefaulted).toBe(1);
      expect([result.streets[0], result.streets[2]]).toStrictEqual(control.streets);
      expect(roadFieldsOf(result.streets[0])).toStrictEqual({
        oneway: 'with-line',
        access: 'private',
        isLink: true,
      });
      expect(result.paths).toStrictEqual(control.paths);
      expect(control.roadValuesDefaulted).toBe(0);
    });
  }
});

describe('decodeTile refuses hostile input, and never throws', () => {
  for (const fixture of HOSTILE_FIXTURES) {
    it(`${fixture.name}: refused as ${fixture.refusal.reason}, inside 50 ms`, () => {
      const bytes = fixture.bytes();
      expect(decodeTile(bytes, FIXTURE_TILE, FIXTURE_FRAME)).toEqual(fixture.refusal);
      // The bound is #1544's and is not raised (#1688); only the sampling is
      // (#2595). The slowest fixture, the tile over the vertex limit, read
      // 10.5–17.5 ms a call under coverage on a Mac and 0.8–1.4 ms without.
      expect(bestOfFive(bytes)).toBeLessThan(50);
    });
  }

  it('control: with the vertex limits removed, the 10^6-LineTo feature is decoded whole, far past the memory the limit allows', () => {
    const unlimited = {
      ...DEFAULT_DECODE_LIMITS,
      maxVerticesPerFeature: Number.POSITIVE_INFINITY,
      maxVerticesPerTile: Number.POSITIVE_INFINITY,
    };
    const started = performance.now();
    const result = decodeTile(millionLineToTile(), FIXTURE_TILE, FIXTURE_FRAME, unlimited);
    const elapsed = performance.now() - started;
    if ('reason' in result) throw new Error(`refused: ${result.reason}`);
    const bytes = result.paths.reduce((sum, path) => sum + path.line.byteLength, 0);
    // The whole tile's output under the limit is at most 8 bytes a vertex.
    const budget = MAX_VERTICES_PER_TILE * 8;
    expect(elapsed > 50 || bytes > budget).toBe(true);
    expect(bytes).toBeGreaterThan(budget);
  });

  it('a seeded storm of corrupted fixtures: every one decodes or is refused, none throws', () => {
    let seed = 0x1544;
    const random = (): number => {
      seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31;
      return seed / 2 ** 31;
    };
    const sources = Object.values(NAMED_FIXTURES).map((build) => build());
    let refused = 0;
    for (let i = 0; i < 3000; i++) {
      const source = sources[i % sources.length] as Uint8Array;
      const bytes = source.slice(0, Math.max(1, Math.floor(source.length * (0.5 + random() / 2))));
      const flips = 1 + Math.floor(random() * 4);
      for (let f = 0; f < flips; f++)
        bytes[Math.floor(random() * bytes.length)] = Math.floor(random() * 256);
      let result: DecodedTile | DecodeRefusal | undefined;
      expect(() => {
        result = decodeTile(bytes, FIXTURE_TILE, FIXTURE_FRAME);
      }).not.toThrow();
      if (result !== undefined && 'reason' in result) refused++;
    }
    // Most corruptions break the framing; the storm is not vacuous.
    expect(refused).toBeGreaterThan(1500);
  });
});

describe('decodeTile at each limit', () => {
  for (const limit of LIMIT_NAMES) {
    it(`a tile exactly at the ${limit} limit decodes`, () => {
      const result = decodeTile(tileAtLimit(limit), FIXTURE_TILE, FIXTURE_FRAME);
      expect('reason' in result ? result : 'decoded').toBe('decoded');
    });
  }

  /**
   * #1544's performance budget is 20 ms for the densest fixture in Node on CI,
   * **stated in the pull request as measured**, and this case prints that
   * figure with the CPU it ran on. It does not assert it in milliseconds: the
   * nightly job runs this file again under V8's coverage, which made the same
   * decode take 33–38 ms on a Mac against 4–11 ms without it, and a bound
   * that passes only uninstrumented is the timeout-tuned-too-close that
   * docs/agents/ci.md §4c warns about. What it asserts instead is the shape
   * `racing-line.test.ts` asserts since #734: the cost is LINEAR in the tile
   * — the densest fixture against one a tenth its size, in the same process
   * under the same instrumentation — so the runner divides out. Linear is 10;
   * a decoder gone quadratic would read about 100. The bound is 25.
   */
  for (const [limit, build, full] of [
    ['featuresPerLayer', footprintTile, MAX_FEATURES_PER_LAYER],
    ['verticesPerTile', footwayTile, MAX_VERTICES_PER_TILE],
  ] as const) {
    it(`the ${limit} fixture, one of the two densest, decodes at a cost linear in its size`, () => {
      const dense = bestOfFive(build(full));
      const tenth = bestOfFive(build(full / 10));
      console.info(
        `map-features: ${limit} at its limit decoded in ${dense.toFixed(2)} ms (best of 5); ` +
          `a tenth of it in ${tenth.toFixed(2)} ms; ${cpus()[0]?.model ?? 'unknown CPU'}`,
      );
      expect(dense / tenth).toBeLessThan(25);
    });
  }
});

describe('decodeTile on a POI-matching storm (#2975, the review of #2996)', () => {
  /**
   * Matching costs POIs times the vertices near each, which no refusal bounds.
   * The storm tile is under every limit; with no work budget, 2,048 POIs took
   * 8.3 s against 10 ms for the same footprints with none. Asserted, as the
   * limit cases above are, as a ratio in one process: with the budget it is a
   * few; without, about two thousand. The bound is 25, as above.
   */
  it('2,048 POIs over 48 stacked 8,000-vertex footprints cost a bounded multiple of none', () => {
    const storm = poiMatchStormTile(MAX_POIS_PER_TILE);
    const tile = decoded(storm);
    expect(tile.buildings).toHaveLength(POI_MATCH_STORM.footprints);
    // The budget admitted a POI or two before it stopped; the tile was not refused.
    expect(tile.buildings[0]?.poi).toBe('fuel');
    const withPois = bestOfFive(storm);
    const without = bestOfFive(poiMatchStormTile(0));
    console.info(
      `map-features: the POI storm decoded in ${withPois.toFixed(2)} ms (best of 5); ` +
        `with no POIs in ${without.toFixed(2)} ms; ${cpus()[0]?.model ?? 'unknown CPU'}`,
    );
    expect(withPois / without).toBeLessThan(25);
  });

  it('control: with the budget lifted, the storm costs far more than the budget allows', () => {
    // #3167: 24 POIs, not 64, and warmed under the budget, not lifted. Lifted,
    // each POI walks all 384,000 vertices, so 24 are some 9.2 million units
    // against the budget's 2 million: four times the work, where 64 were
    // twelve. The two lifted decodes of 64 ran 5.4 s in the nightly's coverage
    // half on CI.
    const storm = poiMatchStormTile(24);
    const lifted = { ...DEFAULT_DECODE_LIMITS, maxPoiMatchWork: Number.POSITIVE_INFINITY };
    const time = (limits: typeof lifted): number => {
      const started = performance.now();
      const result = decodeTile(storm, FIXTURE_TILE, FIXTURE_FRAME, limits);
      if ('reason' in result) throw new Error(result.reason);
      return performance.now() - started;
    };
    time(DEFAULT_DECODE_LIMITS);
    expect(time(lifted)).toBeGreaterThan(time(DEFAULT_DECODE_LIMITS));
  });

  it('the budget is the caller’s limits’: at none, no footprint is given a POI', () => {
    const none = decodeTile(poisTile(), FIXTURE_TILE, FIXTURE_FRAME, {
      ...DEFAULT_DECODE_LIMITS,
      maxPoiMatchWork: 0,
    });
    if ('reason' in none) throw new Error(none.reason);
    expect(none.buildings.every((b) => b.poi === undefined)).toBe(true);
    // Control: under the default, poisTile's five footprints are.
    expect(decoded(poisTile()).buildings.filter((b) => b.poi !== undefined)).toHaveLength(5);
  });
});

describe('decodeTile on a caller error', () => {
  it('throws on a tile id that is not z15, naming no coordinate', () => {
    expect(() =>
      decodeTile(residentialBlockTile(), { z: 15, x: -1, y: 12 }, FIXTURE_FRAME),
    ).toThrow(/^decodeTile: the tile id is not a z15 tile$/);
  });
});
