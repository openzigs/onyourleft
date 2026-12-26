// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #1546: the land-class mask, and the two rules that hold the moment map data
 * exists — no procedural village on mapped land, and nothing growing on
 * mapped built-up land or water.
 *
 * Every placement assertion reads what `structuresAt`, `scatterAt`,
 * `streetsAt` and `sceneFrame` hand back — the paths the renderer is handed —
 * and each has its control: the same call with {@link NO_LAND_CLASS}, which
 * must still place what the rule takes away, so a fixture that placed nothing
 * there cannot pass for the rule holding.
 */

import { getHeapStatistics, GCProfiler } from 'node:v8';

import { describe, expect, it } from 'vitest';

import { metres } from '@onyourleft/domain';

import {
  decodeTile,
  tileBox,
  type Box,
  type LandUseFeature,
  type TileId,
} from '@onyourleft/map-features';
import {
  FIXTURE_FRAME,
  FIXTURE_TILE,
  lakeTile,
  residentialBlockTile,
  woodWithHoleTile,
} from '@onyourleft/map-features/testing';

import { NO_PAVEMENT_DATA } from './footways';
import {
  BARE_ACROSS_MAX_METRES,
  LAND_CLASS_MAX_BYTES,
  LAND_CLASS_OF_KIND,
  LAND_CLASS_WORK_PER_TILE,
  LEVELLING_MAX_CHUNKS,
  LEVELLING_REACH_METRES,
  LAND_CLASS_CELL_METRES,
  chamfer,
  kindAt,
  landClassMask,
  landClassOfKind,
  NO_LAND_CLASS,
  type LandClassMask,
} from './land-class';
import { northRoute } from './route-fixtures-testing';
import {
  landUseCorridor,
  REMOVED_LAND_USE_KINDS,
  TOWN_LAND_USE_CLASSES,
} from './testing/land-use-fixtures';
import { scatterAt, scatterSeed, type ScatterItem } from './scatter';
import { sceneFrame } from './scene';
import {
  clearOfSettlements,
  siteAt,
  siteOnMappedLand,
  siteSpacing,
  structuresAt,
} from './settlements';
import { atStartLine } from './simulation';
import { streetsAt } from './streets';
import { corridorOrigin } from './terrain';
import { planCorridor, type WorldCorridor } from './world-data/corridor';

/** One point's distance to built-up land, through the mask's batch read. */
function builtUpDistance(land: LandClassMask, x: number, z: number): number {
  const into = new Float64Array(1);
  land.builtUpDistances(Float64Array.of(x, z), 1, into);
  return into[0] as number;
}

/** A corridor of the given covered boxes and land use, in local metres. */
function corridorOf(boxes: readonly Box[], landUse: readonly LandUseFeature[]): WorldCorridor {
  return {
    routeId: 'land-class-fixture',
    origin: { latitude: FIXTURE_FRAME.latitude, longitude: FIXTURE_FRAME.longitude, elevation: 0 },
    covered: (x, z) =>
      boxes.some((box) => x >= box.minX && x < box.maxX && z >= box.minZ && z < box.maxZ),
    coveredBoxes: boxes,
    landUse,
    buildings: [],
    paths: [],
    streets: [],
  };
}

/** A rectangle of land use, in local metres. */
function rectangle(layer: LandUseFeature['layer'], kind: string, box: Box): LandUseFeature {
  return {
    layer,
    kind,
    rings: [
      Float32Array.of(
        box.minX,
        box.minZ,
        box.maxX,
        box.minZ,
        box.maxX,
        box.maxZ,
        box.minX,
        box.maxZ,
      ),
    ],
  };
}

const BUILDING_KINDS = new Set(['building', 'church', 'shop-row', 'barn', 'shed', 'signpost']);
const BOUNDARY_KINDS = new Set(['wall', 'hedge', 'fence']);
const VEGETATION_KINDS = new Set(['tree-broadleaf', 'tree-conifer', 'shrub', 'rock']);

describe('the class at a point, by rule — #1544’s fixtures', () => {
  const box = tileBox(FIXTURE_FRAME, FIXTURE_TILE);
  /** A tile pixel's local metres: `x` is metres WEST, so the tile's west edge is `maxX`. */
  const at = (px: number, py: number): readonly [number, number] => [
    box.maxX - (px / 4096) * (box.maxX - box.minX),
    box.maxZ - (py / 4096) * (box.maxZ - box.minZ),
  ];
  const decoded = (bytes: Uint8Array): readonly LandUseFeature[] => {
    const tile = decodeTile(bytes, FIXTURE_TILE, FIXTURE_FRAME);
    if ('reason' in tile) throw new Error(`fixture refused: ${tile.reason}`);
    return tile.landUse;
  };
  // The residential block (600–1400 px) with the wood (1500 px, r 900, a
  // clearing at 1450, 1550 r 320) drawn over its corner, the lake, and a
  // farmland strip along the tile's southern edge.
  const [southX0, southZ0] = at(200, 3700);
  const [southX1, southZ1] = at(3900, 3950);
  const landUse = [
    ...decoded(residentialBlockTile()),
    ...decoded(woodWithHoleTile()),
    ...decoded(lakeTile()),
    rectangle('landuse', 'farmland', {
      minX: Math.min(southX0, southX1),
      maxX: Math.max(southX0, southX1),
      minZ: Math.min(southZ0, southZ1),
      maxZ: Math.max(southZ0, southZ1),
    }),
  ];
  const mask = landClassMask(corridorOf([box], landUse));

  it('reads wood inside the wood, built-up in the rest of the block, water, farmland, and unknown outside', () => {
    // Inside the wood and inside the block: the wood wins.
    expect(mask.classAt(...at(1350, 800))).toBe('wood');
    // The block's corner the wood does not reach.
    expect(mask.classAt(...at(700, 700))).toBe('built-up');
    // The wood's clearing is the block again.
    expect(mask.classAt(...at(1300, 1300))).toBe('built-up');
    // The wood outside the block.
    expect(mask.classAt(...at(2100, 1900))).toBe('wood');
    expect(mask.classAt(...at(2600, 2400))).toBe('water');
    expect(mask.classAt(...at(2000, 3800))).toBe('farmland');
    // Covered, and no polygon: other.
    expect(mask.classAt(...at(3800, 400))).toBe('other');
    expect(mask.covered(...at(3800, 400))).toBe(true);
    // Outside the covered tile: the procedural world decides.
    expect(mask.classAt(box.maxX + 50, box.maxZ + 50)).toBe('unknown');
    expect(mask.covered(box.minX - 50, box.minZ - 50)).toBe(false);
    expect(mask.classAt(Number.NaN, 0)).toBe('unknown');
  });

  it('keeps a polygon that reaches past the covered tile off the land outside it', () => {
    const half: Box = { ...box, maxX: (box.minX + box.maxX) / 2 };
    const wide = rectangle('landuse', 'residential', {
      minX: box.minX - 100,
      maxX: box.maxX + 100,
      minZ: box.minZ,
      maxZ: box.maxZ,
    });
    const halfMask = landClassMask(corridorOf([half], [wide]));
    const z = (box.minZ + box.maxZ) / 2;
    expect(halfMask.classAt(half.minX + 20, z)).toBe('built-up');
    expect(halfMask.classAt(half.maxX + 20, z)).toBe('unknown');
  });

  it('measures what it holds', () => {
    expect(mask.bytes).toBeGreaterThan(0);
    expect(mask.bytes % 4096).toBe(0);
    expect(NO_LAND_CLASS.bytes).toBe(0);
    expect(NO_LAND_CLASS.classAt(0, 0)).toBe('unknown');
    expect(NO_LAND_CLASS.covered(0, 0)).toBe(false);
  });
});

describe('the kind table', () => {
  it('classes every kind in #1546’s table, and every other kind as other — never built-up', () => {
    expect(landClassOfKind('landuse', 'residential')).toBe('built-up');
    expect(landClassOfKind('landuse', 'scrub')).toBe('wood');
    expect(landClassOfKind('landuse', 'cemetery')).toBe('park');
    expect(landClassOfKind('landuse', 'meadow')).toBe('farmland');
    // #2976: natural grass and heather are open ground, as a meadow is.
    expect(landClassOfKind('landuse', 'grassland')).toBe('farmland');
    expect(landClassOfKind('landuse', 'heath')).toBe('farmland');
    expect(landClassOfKind('landuse', 'wetland')).toBe('water');
    expect(landClassOfKind('landuse', 'beach')).toBe('bare');
    expect(landClassOfKind('landuse', 'aerodrome')).toBe('bare');
    expect(landClassOfKind('landuse', 'a kind nobody wrote down')).toBe('other');
    // A `water` feature is water, whatever its kind says.
    expect(landClassOfKind('water', 'residential')).toBe('water');
    expect(Object.keys(LAND_CLASS_OF_KIND)).toHaveLength(43);
  });

  it('does not find Object’s own properties for a hostile kind', () => {
    for (const kind of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) {
      expect(landClassOfKind('landuse', kind)).toBe('other');
    }
  });
});

describe('the land-use kinds our archive emits — #1630, spike 0031', () => {
  const fixture = landUseCorridor([
    ...Object.keys(TOWN_LAND_USE_CLASSES),
    ...REMOVED_LAND_USE_KINDS,
  ]);
  const mask = landClassMask(fixture.corridor);

  it('reads every kind the spike found in towns as its class, through landClassMask and classAt', () => {
    for (const [kind, expected] of Object.entries(TOWN_LAND_USE_CLASSES)) {
      expect(mask.classAt(...fixture.centreOf(kind)), kind).toBe(expected);
    }
  });

  it('reads every removed kind as other: retail and neighbourhood are no longer built-up', () => {
    expect(mask.classAt(...fixture.centreOf('retail'))).toBe('other');
    expect(mask.classAt(...fixture.centreOf('neighbourhood'))).toBe('other');
    for (const kind of REMOVED_LAND_USE_KINDS) {
      expect(mask.classAt(...fixture.centreOf(kind)), kind).toBe('other');
      expect(Object.hasOwn(LAND_CLASS_OF_KIND, kind), kind).toBe(false);
    }
  });

  it('still names commercial land by its raw kind — the #1590 shop-front path', () => {
    const [x, z] = fixture.centreOf('commercial');
    expect(kindAt(fixture.corridor, x, z)).toBe('commercial');
    expect(mask.classAt(x, z)).toBe('built-up');
  });

  it('control: the ground between two rectangles is other, and outside the corridor unknown', () => {
    const [x, z] = fixture.centreOf('residential');
    // Half a rectangle and half the 20 m gap along: between it and the next.
    expect(mask.classAt(x + 30, z)).toBe('other');
    expect(kindAt(fixture.corridor, x + 30, z)).toBeUndefined();
    expect(mask.classAt(-50, z)).toBe('unknown');
  });
});

/** A level 6 km road due north: local `z` is distance along, `x` is across. */
const ROUTE = northRoute(6_000, () => 10);
const ORIGIN = corridorOrigin(ROUTE);
const SEED = scatterSeed(ROUTE);
/** The middle 2 km, covered, 1 km either side of the road. */
const MIDDLE: Box = { minX: -1_000, maxX: 1_000, minZ: 2_000, maxZ: 4_000 };
const ALL = { maxItems: 100_000, riderMetres: 0 };

const structures = (land: LandClassMask): readonly ScatterItem[] =>
  structuresAt(ROUTE, ORIGIN, SEED, 0, ROUTE.totalDistance, ALL, undefined, land);
const scenery = (land: LandClassMask): readonly ScatterItem[] =>
  scatterAt(ROUTE, ORIGIN, SEED, 0, ROUTE.totalDistance, ALL, land);
const key = (item: ScatterItem): string => `${item.kind} ${item.x.toFixed(3)} ${item.z.toFixed(3)}`;

describe('no procedural village in mapped land — P-9, ADR 0054 D-5.3', () => {
  const farmland = landClassMask(corridorOf([MIDDLE], [rectangle('landuse', 'farmland', MIDDLE)]));

  it('places no building, church, shop row, barn, shed or signpost of a site that touches the covered stretch', () => {
    const placed = structures(farmland).filter((item) => BUILDING_KINDS.has(item.kind));
    for (const item of placed) expect(farmland.covered(item.x, item.z)).toBe(false);
    // Every site touching the stretch is gone whole, not only its covered half.
    const { sites } = siteSpacing(ROUTE);
    const touching = Array.from({ length: sites }, (_, index) => siteAt(ROUTE, SEED, index))
      .filter((site) => site !== undefined)
      .filter((site) => siteOnMappedLand(ROUTE, ORIGIN, site, farmland));
    expect(touching.length).toBeGreaterThan(0);
    for (const site of touching) {
      const reach = site.half + 20;
      expect(
        placed.filter((item) => Math.abs(item.z - site.centre) <= reach),
        `site ${String(site.site)}`,
      ).toStrictEqual([]);
    }
  });

  it('reads the whole of a site’s ground, not only the road it stands beside', () => {
    // Covered from 8 m off the road on one side only: the centreline is not.
    const beside: Box = { minX: 8, maxX: 1_000, minZ: 0, maxZ: ROUTE.totalDistance };
    const mask = landClassMask(corridorOf([beside], [rectangle('landuse', 'farmland', beside)]));
    const placed = structures(mask).filter((item) => BUILDING_KINDS.has(item.kind));
    expect(placed.filter((item) => mask.covered(item.x, item.z))).toStrictEqual([]);
    // Control: today, buildings stand on that side.
    const today = structures(NO_LAND_CLASS).filter((item) => BUILDING_KINDS.has(item.kind));
    expect(today.filter((item) => mask.covered(item.x, item.z)).length).toBeGreaterThan(0);
  });

  it('control: without the mask, the covered stretch has procedural buildings', () => {
    const today = structures(NO_LAND_CLASS).filter(
      (item) => BUILDING_KINDS.has(item.kind) && item.kind !== 'signpost',
    );
    expect(today.filter((item) => farmland.covered(item.x, item.z)).length).toBeGreaterThan(0);
  });

  it('leaves the uncovered ends exactly as today', () => {
    const far = (item: ScatterItem): boolean =>
      item.z < MIDDLE.minZ - 250 || item.z > MIDDLE.maxZ + 250;
    const today = structures(NO_LAND_CLASS).filter(far).map(key);
    const masked = structures(farmland).filter(far).map(key);
    expect(today.length).toBeGreaterThan(0);
    expect(masked).toStrictEqual(today);
  });

  it('lays no village street on the covered stretch either', () => {
    const covered = streetsAt(
      ROUTE,
      ORIGIN,
      SEED,
      0,
      ROUTE.totalDistance,
      NO_PAVEMENT_DATA,
      farmland,
    );
    const today = streetsAt(ROUTE, ORIGIN, SEED, 0, ROUTE.totalDistance);
    const onIt = (from: number, to: number): boolean => to >= MIDDLE.minZ && from <= MIDDLE.maxZ;
    expect(covered.filter((street) => onIt(street.from, street.to))).toStrictEqual([]);
    // Control: today there is one there, so the assertion above can fail.
    const there = today.filter((street) => onIt(street.from, street.to));
    expect(there.length).toBeGreaterThan(0);
    // And through the frame: riding past it, the frame lays none.
    const input = { profile: ROUTE, origin: ORIGIN, state: atStartLine(ROUTE) };
    const distance = (there[0] as (typeof there)[number]).from;
    const riding = {
      ...input,
      state: { ...input.state, ride: { ...input.state.ride, distance: metres(distance) } },
    };
    expect(
      sceneFrame({ ...riding, landClass: farmland }).streets.filter((street) =>
        onIt(street.from, street.to),
      ),
    ).toStrictEqual([]);
    expect(sceneFrame(riding).streets.length).toBeGreaterThan(0);
  });

  it('costs nothing and moves nothing with no map data', () => {
    expect(structures(NO_LAND_CLASS).map(key)).toStrictEqual(
      structuresAt(ROUTE, ORIGIN, SEED, 0, ROUTE.totalDistance, ALL).map(key),
    );
  });
});

describe('a field boundary runs only on field ground', () => {
  it('runs none through a mapped wood or park, and keeps them on mapped farmland', () => {
    const wood: Box = { ...MIDDLE, maxZ: 2_700 };
    const park: Box = { ...MIDDLE, minZ: 2_700, maxZ: 3_300 };
    const fields: Box = { ...MIDDLE, minZ: 3_300 };
    const mask = landClassMask(
      corridorOf(
        [MIDDLE],
        [
          rectangle('landuse', 'forest', wood),
          rectangle('landuse', 'park', park),
          rectangle('landuse', 'farmland', fields),
        ],
      ),
    );
    const edges = structures(mask).filter((item) => BOUNDARY_KINDS.has(item.kind));
    const on = (cls: string) => edges.filter((item) => mask.classAt(item.x, item.z) === cls);
    expect(on('wood')).toStrictEqual([]);
    expect(on('park')).toStrictEqual([]);
    expect(on('farmland').length).toBeGreaterThan(0);
    // Control: today there are boundaries in both.
    const today = structures(NO_LAND_CLASS).filter((item) => BOUNDARY_KINDS.has(item.kind));
    expect(today.filter((item) => mask.classAt(item.x, item.z) === 'wood').length).toBeGreaterThan(
      0,
    );
    expect(today.filter((item) => mask.classAt(item.x, item.z) === 'park').length).toBeGreaterThan(
      0,
    );
  });
});

describe('nothing grows on mapped built-up land or water', () => {
  const town: Box = { ...MIDDLE, maxZ: 3_000 };
  const lake: Box = { ...MIDDLE, minZ: 3_000 };
  const mask = landClassMask(
    corridorOf(
      [MIDDLE],
      [rectangle('landuse', 'residential', town), rectangle('water', 'lake', lake)],
    ),
  );
  const onBuiltOrWater = (item: ScatterItem): boolean => {
    const here = mask.classAt(item.x, item.z);
    return here === 'built-up' || here === 'water';
  };

  it('places no tree, shrub or rock on a built-up or water cell', () => {
    const grown = scenery(mask).filter((item) => VEGETATION_KINDS.has(item.kind));
    expect(grown.filter(onBuiltOrWater)).toStrictEqual([]);
    // Control: the rule off places some there.
    const today = scenery(NO_LAND_CLASS).filter((item) => VEGETATION_KINDS.has(item.kind));
    expect(today.filter(onBuiltOrWater).length).toBeGreaterThan(0);
  });

  it('runs no wall, hedge or fence across built-up land or water', () => {
    const edges = structures(mask).filter((item) => BOUNDARY_KINDS.has(item.kind));
    expect(edges.filter(onBuiltOrWater)).toStrictEqual([]);
    // Off the town and the lake, the fields keep theirs.
    expect(edges.filter((item) => !mask.covered(item.x, item.z)).length).toBeGreaterThan(0);
    const today = structures(NO_LAND_CLASS).filter((item) => BOUNDARY_KINDS.has(item.kind));
    const onTown = today.filter((item) => item.z < town.maxZ && item.z >= town.minZ);
    const onLake = today.filter((item) => item.z >= lake.minZ && item.z < lake.maxZ);
    // Control, on each of the two: the rule off places boundaries there.
    expect(onTown.length).toBeGreaterThan(0);
    expect(onLake.length).toBeGreaterThan(0);
  });

  it('#1534’s clearing hook clears built-up cells too', () => {
    const grown = scenery(NO_LAND_CLASS);
    const cleared = clearOfSettlements(grown, [], mask);
    expect(
      cleared.filter((item) => VEGETATION_KINDS.has(item.kind)).filter(onBuiltOrWater),
    ).toStrictEqual([]);
    // Control: there was something there to clear, and the posts stay.
    expect(
      grown.filter((item) => VEGETATION_KINDS.has(item.kind)).filter(onBuiltOrWater).length,
    ).toBeGreaterThan(0);
    expect(cleared.filter((item) => item.kind === 'post')).toStrictEqual(
      grown.filter((item) => item.kind === 'post'),
    );
    expect(clearOfSettlements(grown, [])).toBe(grown);
  });

  it('reaches the frame through sceneFrame', () => {
    const input = { profile: ROUTE, origin: ORIGIN, state: atStartLine(ROUTE) };
    const riding = {
      ...input,
      state: { ...input.state, ride: { ...input.state.ride, distance: metres(2_500) } },
    };
    const drawn = sceneFrame({ ...riding, landClass: mask }).scatter;
    // #4385: a lot's garden is planted on built-up land by design, as a
    // mapped house's is (`lot-gardens.ts`); never on water.
    const planted = (item: (typeof drawn)[number]): boolean =>
      item.setting === 'garden' && mask.classAt(item.x, item.z) === 'built-up';
    expect(drawn.some(planted)).toBe(true);
    expect(
      drawn
        .filter((item) => VEGETATION_KINDS.has(item.kind) || BOUNDARY_KINDS.has(item.kind))
        .filter((item) => !planted(item))
        .filter(onBuiltOrWater),
    ).toStrictEqual([]);
    const today = sceneFrame(riding).scatter;
    expect(
      today.filter((item) => VEGETATION_KINDS.has(item.kind)).filter(onBuiltOrWater).length,
    ).toBeGreaterThan(0);
  });
});

describe('the scenery budget is spent on ground that can carry it', () => {
  it('drops what the land takes away before the thinning, not after', () => {
    const mask = landClassMask(
      corridorOf([MIDDLE], [rectangle('landuse', 'residential', { ...MIDDLE, maxX: 0 })]),
    );
    const input = { profile: ROUTE, origin: ORIGIN, state: atStartLine(ROUTE) };
    const riding = {
      ...input,
      state: { ...input.state, ride: { ...input.state.ride, distance: metres(2_500) } },
      scatterItems: 40,
    };
    const natural = sceneFrame({ ...riding, landClass: mask }).scatter.filter(
      (item) => VEGETATION_KINDS.has(item.kind) || item.kind === 'post',
    );
    expect(natural).toHaveLength(40);
  });
});

describe('today’s world where nothing is covered', () => {
  it('NO_LAND_CLASS draws the frame a ride with no mask draws', () => {
    const input = { profile: ROUTE, origin: ORIGIN, state: atStartLine(ROUTE) };
    const without = sceneFrame(input);
    const withNone = sceneFrame({ ...input, landClass: NO_LAND_CLASS });
    expect(withNone.scatter).toStrictEqual(without.scatter);
    expect(withNone.streets).toStrictEqual(without.streets);
  });
});

describe('queries are allocation-free — #240 NFR-3', () => {
  /** Queries in a measured window. */
  const QUERIES = 100_000;
  /**
   * What a window of {@link QUERIES} may leave on the heap: ten bytes a query
   * would be a megabyte, and an optimised window leaves about 200 B once the
   * harness's own cost is taken off (192 B alone and in the file, -152 B under
   * coverage, #3534).
   */
  const HEAP_BOUND_BYTES = 64 * 1024;
  /** Windows tried before giving up; each is about 2 ms. */
  const WINDOWS = 12;

  it('calls classAt 10^5 times with no heap growth and no collection', () => {
    const box = tileBox(FIXTURE_FRAME, FIXTURE_TILE);
    const mask = landClassMask(
      corridorOf([box], [rectangle('landuse', 'residential', { ...box, maxX: box.minX + 300 })]),
    );
    const width = box.maxX - box.minX;
    const height = box.maxZ - box.minZ;
    let sink = 0;
    const sweep = (count: number): void => {
      for (let i = 0; i < count; i += 1) {
        // Inside, outside and on chunk edges, so every branch is taken.
        const x = box.minX - 50 + ((i * 7.31) % (width + 100));
        const z = box.minZ - 50 + ((i * 3.17) % (height + 100));
        if (mask.classAt(x, z) === 'built-up') sink += 1;
        if (mask.protectedArea(x, z)) sink += 1;
      }
    };
    /** Heap growth across `count` queries, the collections meanwhile, and the time taken. */
    const measure = (count: number): { grew: number; collected: number; elapsed: number } => {
      const profiler = new GCProfiler();
      profiler.start();
      const before = getHeapStatistics().used_heap_size;
      const started = performance.now();
      sweep(count);
      const elapsed = performance.now() - started;
      const after = getHeapStatistics().used_heap_size;
      return { grew: after - before, collected: profiler.stop().statistics.length, elapsed };
    };
    // Warm up, so the measured window runs optimised code as a ride does.
    sweep(300_000);
    // #3534: the first measurement of anything costs the harness about 21 KB
    // (6.6 KB under coverage), so a window of no queries is taken first, and
    // again before each window: what the measuring itself leaves is taken off,
    // and only the queries are held to the bound — `ground-blob-belt.test.ts`'s
    // rule (#1674, #1839).
    measure(0);
    const attempts: string[] = [];
    let measured = false;
    for (let attempt = 0; attempt < WINDOWS && !measured; attempt += 1) {
      const empty = measure(0);
      const run = measure(QUERIES);
      // A collection inside the window would hide an allocation: measure again.
      if (run.collected > 0 || empty.collected > 0) {
        attempts.push(`collected ${run.collected + empty.collected}×`);
        continue;
      }
      const leftBehind = run.grew - empty.grew;
      attempts.push(`${leftBehind} B`);
      // #3534: a window over the bound is followed by another, and so is one in
      // which the heap shrank by more than it (a compiler dropping the code it
      // replaced could hide a leak up to its own size). A compiler's one-off is
      // not repeated by the next window: 8 KB, and once 3.2 MB with no
      // collection (32 B a query, unoptimised code boxing its numbers), both
      // seen locally; `main` failed twice on 73 and 77 KB, the harness's cost
      // and about 52 to 56 KB more. One allocation a query is over the bound in
      // every window, and that is what fails.
      if (Math.abs(leftBehind) >= HEAP_BOUND_BYTES) continue;
      measured = true;
      // #1546 states 50 ns a query on CI; this bound is ten times that, so a
      // slow runner is not a red build and a lookup that allocates or scans is.
      expect((run.elapsed * 1e6) / QUERIES).toBeLessThan(500);
    }
    expect(measured, attempts.join(', ')).toBe(true);
    expect(sink).toBeGreaterThan(0);
  });
});

describe('bounded — at most 8 MiB a route', () => {
  it('builds a 600-tile corridor’s first chunks in route order and leaves the rest unknown', () => {
    const long = northRoute(250_000, () => 10);
    const plan = planCorridor(long.positions, []);
    if (plan === undefined) throw new Error('no plan');
    const tiles: readonly TileId[] = plan.requestable;
    expect(tiles).toHaveLength(600);
    const boxes = tiles.map((tile) => tileBox(plan.frame, tile));
    const started = performance.now();
    const mask = landClassMask({
      ...corridorOf(
        boxes,
        boxes.map((each) => rectangle('landuse', 'farmland', each)),
      ),
      origin: corridorOrigin(long),
    });
    const elapsed = performance.now() - started;
    expect(mask.bytes).toBeLessThanOrEqual(LAND_CLASS_MAX_BYTES);
    const centre = (each: Box): readonly [number, number] => [
      (each.minX + each.maxX) / 2,
      (each.minZ + each.maxZ) / 2,
    ];
    expect(mask.classAt(...centre(boxes[0] as Box))).toBe('farmland');
    // The cap bit: the corridor's far end is the procedural world.
    expect(mask.bytes).toBe(LAND_CLASS_MAX_BYTES);
    expect(mask.covered(...centre(boxes[boxes.length - 1] as Box))).toBe(false);
    // Recorded for the PR, not asserted: Node, not the tablet's Chromium.
    expect(elapsed).toBeGreaterThan(0);
  });

  it('a smaller cap keeps the start of the route and drops its end', () => {
    const boxes: Box[] = [0, 1, 2].map((index) => ({
      minX: -100,
      maxX: 100,
      minZ: index * 1_000,
      maxZ: index * 1_000 + 300,
    }));
    const mask = landClassMask(corridorOf(boxes, []), 4096 * 2);
    expect(mask.bytes).toBe(4096 * 2);
    expect(mask.covered(0, 150)).toBe(true);
    expect(mask.covered(0, 2_150)).toBe(false);
  });

  it('makes no chunk for a box that reaches less than a cell centre into it', () => {
    // A chunk is 320 m; the next one's first centre is at 322.5 m.
    const mask = landClassMask(corridorOf([{ minX: 0, maxX: 321, minZ: 0, maxZ: 100 }], []));
    expect(mask.bytes).toBe(4096);
    expect(mask.covered(100, 50)).toBe(true);
    expect(mask.covered(321, 50)).toBe(false);
  });
});

describe('bounded — a work budget on the polygon pass', () => {
  /** A many-vertex polygon: a jagged ring inside `box`, `vertices` points. */
  function dense(box: Box, vertices: number): LandUseFeature {
    const ring = new Float32Array(vertices * 2);
    for (let i = 0; i < vertices; i += 1) {
      const angle = (i / vertices) * 2 * Math.PI;
      const radius = i % 2 === 0 ? 0.5 : 0.45;
      ring[i * 2] = (box.minX + box.maxX) / 2 + Math.cos(angle) * radius * (box.maxX - box.minX);
      ring[i * 2 + 1] =
        (box.minZ + box.maxZ) / 2 + Math.sin(angle) * radius * (box.maxZ - box.minZ);
    }
    return { layer: 'landuse', kind: 'farmland', rings: [ring] };
  }
  const TILE: Box = { minX: 0, maxX: 1_000, minZ: 0, maxZ: 1_000 };

  it('stops painting polygons once the budget is spent, and keeps the class the cells hold', () => {
    const features = [rectangle('landuse', 'farmland', TILE), rectangle('water', 'water', TILE)];
    const unbounded = landClassMask(corridorOf([TILE], features));
    expect(unbounded.classAt(500, 500)).toBe('water');
    // One rectangle on this tile costs 4 edges x 64 rows x its chunks: a budget of 1 buys exactly one polygon.
    const bounded = landClassMask(corridorOf([TILE], features), LAND_CLASS_MAX_BYTES, 1);
    expect(bounded.classAt(500, 500)).toBe('farmland');
  });

  it('builds a dense tile — 48 polygons of 8192 vertices — in a fraction of the unbudgeted time', () => {
    const features = Array.from({ length: 48 }, () => dense(TILE, 8_192));
    const corridor = corridorOf([TILE], features);
    // Relative, not a wall-clock limit: coverage instrumentation slows both
    // builds alike, and a fixed millisecond figure failed under it on CI.
    const time = (maxWork: number): number => {
      const started = performance.now();
      landClassMask(corridor, LAND_CLASS_MAX_BYTES, maxWork);
      return performance.now() - started;
    };
    const unbudgeted = time(Number.POSITIVE_INFINITY);
    const budgeted = Math.min(time(LAND_CLASS_WORK_PER_TILE), time(LAND_CLASS_WORK_PER_TILE));
    expect(budgeted).toBeLessThan(unbudgeted / 4);
    // The unbudgeted build is the slow half on purpose: several seconds under coverage.
  }, 60_000);
});

describe('how far built-up land is — #1547', () => {
  const COVERED: Box = { minX: -1_000, maxX: 1_000, minZ: -1_000, maxZ: 1_000 };
  /** A residential square 0–100 m in x and z. */
  const TOWN: Box = { minX: 0, maxX: 100, minZ: 0, maxZ: 100 };
  const mask = landClassMask(corridorOf([COVERED], [rectangle('landuse', 'residential', TOWN)]));

  it('is 0 anywhere on the town, to its edge', () => {
    // To a side's edge; a corner is rounded by the interpolation, by a cell at most.
    for (const [x, z] of [
      [50, 50],
      [2.5, 50],
      [99.9, 50],
      [50, 99.9],
      [50, 0.1],
    ] as const) {
      expect(builtUpDistance(mask, x, z)).toBe(0);
    }
  });

  it('is the straight-line distance off it, within the chamfer’s 8 % and a cell, across chunk edges', () => {
    // East and west off the town's edge, north into the next 320 m chunk, and
    // diagonally off its corner.
    for (const [x, z, metres] of [
      [130, 50, 30],
      [200, 50, 100],
      [-150, 50, 150],
      [50, 330, 230],
      [100 + 100 * Math.SQRT1_2, 100 + 100 * Math.SQRT1_2, 100],
    ] as const) {
      const distance = builtUpDistance(mask, x, z);
      expect(distance).toBeGreaterThanOrEqual(metres - 5);
      expect(distance).toBeLessThanOrEqual(metres * 1.08 + 5);
    }
  });

  it('is continuous: a metre’s walk moves it by little more than a metre', () => {
    let worst = 0;
    for (let x = -240; x < 340; x += 1) {
      worst = Math.max(
        worst,
        Math.abs(builtUpDistance(mask, x + 1, 37) - builtUpDistance(mask, x, 37)),
      );
    }
    expect(worst).toBeLessThanOrEqual(1.5);
  });

  it('is Infinity past the reach, outside every chunk, at NaN, and with NO_LAND_CLASS', () => {
    expect(builtUpDistance(mask, 50, 100 + LEVELLING_REACH_METRES + 20)).toBe(
      Number.POSITIVE_INFINITY,
    );
    expect(builtUpDistance(mask, 5_000, 5_000)).toBe(Number.POSITIVE_INFINITY);
    expect(builtUpDistance(mask, Number.NaN, 0)).toBe(Number.POSITIVE_INFINITY);
    expect(builtUpDistance(NO_LAND_CLASS, 50, 50)).toBe(Number.POSITIVE_INFINITY);
    expect(NO_LAND_CLASS.levellingBytes).toBe(0);
  });

  it('builds no field where no built-up land is mapped', () => {
    const wood = landClassMask(corridorOf([COVERED], [rectangle('landuse', 'wood', TOWN)]));
    expect(wood.levellingBytes).toBe(0);
    expect(builtUpDistance(wood, 50, 50)).toBe(Number.POSITIVE_INFINITY);
    expect(mask.levellingBytes).toBeGreaterThan(0);
  });

  it('a wood drawn over the town is not the town', () => {
    const wooded = landClassMask(
      corridorOf(
        [COVERED],
        [rectangle('landuse', 'residential', TOWN), rectangle('landuse', 'wood', TOWN)],
      ),
    );
    expect(builtUpDistance(wooded, 50, 50)).toBe(Number.POSITIVE_INFINITY);
  });

  it('measures at most the cap’s chunks, in route order, and the rest read far', () => {
    // Two towns a kilometre apart, the first in the first box.
    const boxes: Box[] = [
      { minX: -100, maxX: 100, minZ: 0, maxZ: 300 },
      { minX: -100, maxX: 100, minZ: 1_000, maxZ: 1_300 },
    ];
    const towns = [
      rectangle('landuse', 'residential', { minX: -50, maxX: 50, minZ: 50, maxZ: 150 }),
      rectangle('landuse', 'residential', { minX: -50, maxX: 50, minZ: 1_050, maxZ: 1_150 }),
    ];
    const capped = landClassMask(corridorOf(boxes, towns), LAND_CLASS_MAX_BYTES, undefined, 2);
    expect(builtUpDistance(capped, 0, 100)).toBe(0);
    expect(builtUpDistance(capped, 0, 1_100)).toBe(Number.POSITIVE_INFINITY);
    const whole = landClassMask(corridorOf(boxes, towns));
    expect(builtUpDistance(whole, 0, 1_100)).toBe(0);
    expect(LEVELLING_MAX_CHUNKS).toBe(512);
  });

  it('shares one array for every chunk built-up throughout', () => {
    const chunk = 320;
    const solid = landClassMask(
      corridorOf(
        [{ minX: 0, maxX: chunk * 2, minZ: 0, maxZ: chunk }],
        [
          rectangle('landuse', 'residential', {
            minX: -10,
            maxX: chunk * 2 + 10,
            minZ: -10,
            maxZ: chunk + 10,
          }),
        ],
      ),
    );
    expect(builtUpDistance(solid, 100, 100)).toBe(0);
    expect(builtUpDistance(solid, 500, 100)).toBe(0);
    expect(solid.levellingBytes).toBe(4096);
  });
});

describe('how big a patch of bare ground is — #4922', () => {
  // Four chunks of 320 m meet at (0, 0).
  const FIELD: Box = { minX: -320, maxX: 320, minZ: -320, maxZ: 320 };
  const land = (features: readonly LandUseFeature[], maxBytes?: number): LandClassMask =>
    landClassMask(corridorOf([FIELD], features), maxBytes);
  const box = (minX: number, maxX: number, minZ: number, maxZ: number): Box => ({
    minX,
    maxX,
    minZ,
    maxZ,
  });

  it('is the side of a square of the patch’s area, the same all over it, and 0 off it', () => {
    const mask = land([
      rectangle('landuse', 'sand', box(100, 145, 100, 145)),
      rectangle('landuse', 'sand', box(-200, -100, -200, -175)),
      rectangle('landuse', 'park', box(200, 300, 100, 145)),
    ]);
    for (const [x, z] of [
      [102, 102],
      [122, 122],
      [143, 102],
      [143, 143],
    ] as const) {
      expect(mask.bareAcrossAt(x, z)).toBe(45);
    }
    // 100 m by 25 m is the area of a square 50 m across.
    expect(mask.bareAcrossAt(-198, -198)).toBe(50);
    expect(mask.bareAcrossAt(-102, -177)).toBe(50);
    for (const [x, z] of [
      [97, 122],
      [147, 122],
      [250, 122],
      [5_000, 5_000],
      [Number.NaN, 0],
    ] as const) {
      expect(mask.bareAcrossAt(x, z)).toBe(0);
    }
    expect(NO_LAND_CLASS.bareAcrossAt(122, 122)).toBe(0);
  });

  it('is one patch across the chunks it lies in, whichever way it crosses them', () => {
    const mask = land([rectangle('landuse', 'sand', box(-30, 10, -30, 10))]);
    for (const [x, z] of [
      [-28, -28],
      [8, -28],
      [-28, 8],
      [8, 8],
    ] as const) {
      expect(mask.bareAcrossAt(x, z)).toBe(40);
    }
  });

  it('is one patch round a corner, back towards where the walk came from', () => {
    // Down from the chunk above, then left into the next one: 49 m of 2 400 m².
    const hook = land([
      rectangle('landuse', 'sand', box(0, 20, -40, 0)),
      rectangle('landuse', 'sand', box(-60, 20, 0, 20)),
    ]);
    // Down, right, and up into the chunk beside the one it started in: 55 m of 3 000 m².
    const cup = land([
      rectangle('landuse', 'sand', box(-20, -5, -40, 0)),
      rectangle('landuse', 'sand', box(-20, 40, 0, 20)),
      rectangle('landuse', 'sand', box(20, 40, -60, 0)),
    ]);
    expect([hook.bareAcrossAt(2, -38), hook.bareAcrossAt(-58, 18)]).toEqual([49, 49]);
    expect([cup.bareAcrossAt(-18, -38), cup.bareAcrossAt(38, -58)]).toEqual([55, 55]);
  });

  it('is one patch of two kinds that touch, and two of two that do not', () => {
    const apart = [
      rectangle('landuse', 'beach', box(0, 30, 0, 30)),
      rectangle('landuse', 'pier', box(35, 65, 0, 30)),
    ];
    expect(land(apart).bareAcrossAt(12, 12)).toBe(30);
    expect(land(apart).bareAcrossAt(52, 12)).toBe(30);
    const met = land([...apart, rectangle('landuse', 'sand', box(30, 35, 0, 5))]);
    expect(met.bareAcrossAt(12, 12)).toBe(met.bareAcrossAt(52, 12));
    expect(met.bareAcrossAt(12, 12)).toBe(43);
  });

  it('holds nothing for a patch past what it measures, or with no room for it', () => {
    const plain = land([]).bytes;
    const beach = land([rectangle('landuse', 'beach', box(-300, 0, -300, 0))]);
    expect(beach.bareAcrossAt(-150, -150)).toBe(BARE_ACROSS_MAX_METRES);
    expect(beach.bytes).toBe(plain);
    // Few cells, but as long as the most: nothing to hold for it either.
    const strip = land([rectangle('landuse', 'beach', box(-300, 0, -20, -5))]);
    expect(strip.bareAcrossAt(-150, -12)).toBe(BARE_ACROSS_MAX_METRES);
    expect(strip.bytes).toBe(plain);
    const infield = rectangle('landuse', 'sand', box(100, 145, 100, 145));
    // One more chunk of the mask's own.
    expect(land([infield]).bytes).toBe((plain * 5) / 4);
    const full = land([infield], plain);
    expect(full.bytes).toBe(plain);
    expect(full.bareSurfaceAt(122, 122)).toBe('sand');
    expect(full.bareAcrossAt(122, 122)).toBe(BARE_ACROSS_MAX_METRES);
  });

  it('gives a patch across two chunks one answer where only one more chunk fits — #4925', () => {
    const plain = land([]).bytes;
    const chunk = plain / 4;
    // Across x = 0, 20 m on one side and 25 m on the other.
    const crossing = rectangle('landuse', 'sand', box(-20, 25, 100, 145));
    // Whole in the chunk on the right, and after the first in the walk or before it.
    for (const alone of [box(200, 245, 200, 245), box(200, 245, 20, 65)]) {
      const features = [crossing, rectangle('landuse', 'sand', alone)];
      const answers = (maxBytes: number): readonly number[] => {
        const mask = land(features, maxBytes);
        expect(mask.bytes).toBe(maxBytes);
        return [
          mask.bareAcrossAt(-12, 122),
          mask.bareAcrossAt(12, 122),
          mask.bareAcrossAt(alone.minX + 22, alone.minZ + 22),
        ];
      };
      expect(answers(plain + 2 * chunk)).toEqual([45, 45, 45]);
      const most = BARE_ACROSS_MAX_METRES;
      // The one chunk left over holds the patch that is whole in it, and no half of the other.
      expect(answers(plain + chunk)).toEqual([most, most, 45]);
      expect(answers(plain)).toEqual([most, most, most]);
    }
  });

  it('is the length of a patch far longer than it is wide, whichever way it lies — #4925', () => {
    /** `long` by `wide` metres about `(x, z)`, turned by `degrees`. */
    const turned = (
      long: number,
      wide: number,
      degrees: number,
      x: number,
      z: number,
    ): LandUseFeature => {
      const [c, s] = [Math.cos((degrees * Math.PI) / 180), Math.sin((degrees * Math.PI) / 180)];
      const ring = [
        [-long, -wide],
        [long, -wide],
        [long, wide],
        [-long, wide],
      ].flatMap(([a, b]) => [
        x + ((a as number) * c - (b as number) * s) / 2,
        z + ((a as number) * s + (b as number) * c) / 2,
      ]);
      return { layer: 'landuse', kind: 'beach', rings: [Float32Array.from(ring)] };
    };
    for (const degrees of [0, 20, 45, 70, 90, 135]) {
      // Off the chunks' corner, and across it.
      for (const [x, z] of [
        [0, 0],
        [-160, 150],
      ] as const) {
        const label = `${String(degrees)} degrees about ${String(x)}, ${String(z)}`;
        const answer = (long: number, wide: number): number =>
          land([turned(long, wide, degrees, x, z)]).bareAcrossAt(x, z);
        expect(Math.abs(answer(200, 15) - 200), label).toBeLessThanOrEqual(5);
        expect(answer(300, 15), label).toBe(BARE_ACROSS_MAX_METRES);
        // As round as an infield, or twice as long as wide: the side of a square of its area.
        expect(Math.abs(answer(45, 45) - 45), label).toBeLessThanOrEqual(3);
        expect(Math.abs(answer(100, 50) - 71), label).toBeLessThanOrEqual(3);
      }
    }
  });

  it('measures every small patch beside one that covers whole chunks', () => {
    // The big one is walked through all four chunks before the last small one is come to.
    const mask = land([
      rectangle('landuse', 'beach', box(-320, 200, -320, 200)),
      rectangle('landuse', 'sand', box(250, 295, 250, 295)),
      rectangle('landuse', 'sand', box(250, 280, -300, -270)),
    ]);
    expect(mask.bareAcrossAt(-318, 198)).toBe(BARE_ACROSS_MAX_METRES);
    expect(mask.bareAcrossAt(198, -318)).toBe(BARE_ACROSS_MAX_METRES);
    expect(mask.bareAcrossAt(272, 272)).toBe(45);
    expect(mask.bareAcrossAt(265, -285)).toBe(30);
  });
});

describe('the chamfer, cell by cell — #1688', () => {
  /**
   * The two passes as they were written before #1688, testing each cell for
   * the neighbours it has: the specification `chamfer` is held to.
   */
  const reference = (grid: Float32Array, side: number): void => {
    const step = LAND_CLASS_CELL_METRES;
    const diagonal = LAND_CLASS_CELL_METRES * Math.SQRT2;
    for (let z = 0; z < side; z += 1) {
      for (let x = 0; x < side; x += 1) {
        const at = z * side + x;
        let best = grid[at] as number;
        if (x > 0) best = Math.min(best, (grid[at - 1] as number) + step);
        if (z > 0) {
          best = Math.min(best, (grid[at - side] as number) + step);
          if (x > 0) best = Math.min(best, (grid[at - side - 1] as number) + diagonal);
          if (x + 1 < side) best = Math.min(best, (grid[at - side + 1] as number) + diagonal);
        }
        grid[at] = best;
      }
    }
    for (let z = side - 1; z >= 0; z -= 1) {
      for (let x = side - 1; x >= 0; x -= 1) {
        const at = z * side + x;
        let best = grid[at] as number;
        if (x + 1 < side) best = Math.min(best, (grid[at + 1] as number) + step);
        if (z + 1 < side) {
          best = Math.min(best, (grid[at + side] as number) + step);
          if (x + 1 < side) best = Math.min(best, (grid[at + side + 1] as number) + diagonal);
          if (x > 0) best = Math.min(best, (grid[at + side - 1] as number) + diagonal);
        }
        grid[at] = best;
      }
    }
  };

  it('gives every cell of a grid what the passes with a test per cell give it, at every size', () => {
    // Seeded: a seed on every edge and corner of a grid, where the written-out
    // columns and rows are, as well as inside it, and some cells already
    // part of the way to a seed. The levelling field's own grids are 166
    // cells a side, and nothing it stores reads their outer columns, so only
    // this case sees them.
    let state = 1_688;
    const random = (): number => {
      state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
      return state / 2_147_483_648;
    };
    let reached = 0;
    for (const side of [1, 2, 3, 4, 7, 166]) {
      for (let trial = 0; trial < 12; trial += 1) {
        const grid = new Float32Array(side * side).fill(Number.POSITIVE_INFINITY);
        const share = trial === 0 ? 0 : random() * 0.1;
        for (let at = 0; at < grid.length; at += 1) {
          if (random() < share) grid[at] = random() < 0.5 ? 0 : random() * 40;
        }
        // A seed in a corner, which is where the edges meet.
        grid[trial % 2 === 0 ? 0 : grid.length - 1] = 0;
        const expected = grid.slice();
        reference(expected, side);
        chamfer(grid, side);
        expect(Array.from(grid)).toEqual(Array.from(expected));
        reached += expected.filter((metres) => Number.isFinite(metres)).length;
      }
    }
    // Non-vacuity: the seeds reached across the grids.
    expect(reached).toBeGreaterThan(100_000);
  });
});

describe('the land use under a point — kindAt, #1540', () => {
  const COVERED: Box = { minX: -1_000, maxX: 1_000, minZ: -1_000, maxZ: 1_000 };
  const block: LandUseFeature = {
    layer: 'landuse',
    kind: 'commercial',
    rings: [
      Float32Array.of(0, 0, 200, 0, 200, 200, 0, 200),
      // A courtyard out of it.
      Float32Array.of(150, 150, 190, 150, 190, 190, 150, 190),
    ],
  };
  const corridor = corridorOf(
    [COVERED],
    [block, rectangle('landuse', 'wood', { minX: 20, maxX: 60, minZ: 20, maxZ: 60 })],
  );

  it('names the kind the mask classes, by its precedence', () => {
    expect(kindAt(corridor, 100, 100)).toBe('commercial');
    // A wood inside the block is a wood, as the mask has it.
    expect(kindAt(corridor, 40, 40)).toBe('wood');
    expect(landClassMask(corridor).classAt(40, 40)).toBe('wood');
  });

  it('is undefined outside every polygon, and in a hole', () => {
    expect(kindAt(corridor, 500, 500)).toBeUndefined();
    expect(kindAt(corridor, 170, 170)).toBeUndefined();
  });
});

describe('a wetland is water that remembers it is a wetland — #2658', () => {
  const COVERED: Box = { minX: -1_000, maxX: 1_000, minZ: -1_000, maxZ: 1_000 };
  const mask = landClassMask(
    corridorOf(
      [COVERED],
      [
        rectangle('landuse', 'wetland', { minX: 0, maxX: 200, minZ: 0, maxZ: 200 }),
        rectangle('water', 'wetland', { minX: 300, maxX: 400, minZ: 0, maxZ: 200 }),
        // A pool inside the marsh, and a lake on its own.
        rectangle('water', 'water', { minX: 50, maxX: 100, minZ: 50, maxZ: 100 }),
        rectangle('water', 'lake', { minX: -300, maxX: -100, minZ: 0, maxZ: 200 }),
      ],
    ),
  );

  it('is water to every reader of the class, and a wetland to wetlandAt', () => {
    for (const [x, z] of [
      [150, 150],
      [350, 150],
    ] as const) {
      expect(mask.classAt(x, z)).toBe('water');
      expect(mask.wetlandAt(x, z)).toBe(true);
    }
  });

  it('is open water where open water is mapped over it, and nowhere else is a wetland', () => {
    expect(mask.classAt(75, 75)).toBe('water');
    expect(mask.wetlandAt(75, 75)).toBe(false);
    expect(mask.classAt(-200, 100)).toBe('water');
    expect(mask.wetlandAt(-200, 100)).toBe(false);
    expect(mask.wetlandAt(600, 600)).toBe(false);
    expect(mask.wetlandAt(5_000, 5_000)).toBe(false);
    expect(NO_LAND_CLASS.wetlandAt(150, 150)).toBe(false);
    // And kindAt names the water over the marsh, whichever comes first.
    const marsh = corridorOf(
      [COVERED],
      [
        rectangle('landuse', 'wetland', { minX: 0, maxX: 200, minZ: 0, maxZ: 200 }),
        rectangle('water', 'water', { minX: 50, maxX: 100, minZ: 50, maxZ: 100 }),
      ],
    );
    expect(kindAt(marsh, 75, 75)).toBe('water');
    expect(kindAt(marsh, 150, 150)).toBe('wetland');
  });
});
