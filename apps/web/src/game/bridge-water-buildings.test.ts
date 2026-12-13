// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * No building stands in the water beside a bridge — #3595. On a ride of a
 * saved route a house stood half in the water at the roadside, just before the
 * road crossed a river on a bridge.
 *
 * Two placements did it, and each case here is the one that was found:
 *
 * - **A procedural lot** (`settlements.ts` §`lotsAt`) asked the map's land
 *   only, at its middle and four corners. A river the map draws as its line
 *   has no polygon, so the land beside the bridge is the town's, and the scene
 *   draws the stream's surface across the road's whole frontage there: the lot
 *   stood in the stream's bed with the water half up its walls.
 * - **A mapped footprint** (`footprint-buildings.ts` rule 2) asked the land at
 *   its vertices and centroid only. A footprint with a corner on each bank of
 *   a river 12 m wide, and none in it, was built across the river; and one
 *   with no corner in a mapped stream's channel was built across the channel.
 *
 * Every fixture is arithmetic beside a straight test road: no OpenStreetMap
 * data, no tile, and nothing here is a real place. Each case is read back
 * through what a ride draws — `sceneFrame` handed the ride's mask, corridor
 * and town, as `GameView` hands them, its water surface and its ground mesh —
 * or through the plans the renderer draws, with the mask read point by point:
 * a different method from the cell-by-cell one under test.
 */

import { describe, expect, it } from 'vitest';

import { metres } from '@onyourleft/domain';
import type { BuildingFeature, LandUseFeature, WaterLineFeature } from '@onyourleft/map-features';

import { footprintPlans, mappedTown } from './footprint-buildings';
import {
  besideRoad,
  buildingBeside,
  landBeside,
  rectangleBeside,
  ringBeside,
} from './footprint-fixtures-testing';
import {
  LAND_CLASS_CELL_METRES,
  landClassMask,
  NO_LAND_CLASS,
  RING_WATER_MAX_CELLS,
  ringMeetsWater,
  type LandClassMask,
} from './land-class';
import { cornerRoute, northRoute } from './route-fixtures-testing';
import { scatterSeed, type ScatterItem } from './scatter';
import { sceneFrame } from './scene';
import { BUILDING_VARIANTS } from './buildings';
import { lotPorch } from './building-paint';
import {
  LOT_PORCH_FOOTPRINT,
  LOT_PORCH_VARIANT,
  lotsAt,
  STRUCTURE_FOOTPRINTS,
} from './settlements';
import { atStartLine } from './simulation';
import { corridorOrigin } from './terrain';
import { openWaterNear, STREAM_SURFACE_HALF_WIDTH_METRES, waterways } from './waterways';
import type { WorldCorridor } from './world-data/corridor';

/** A level road 3 km north, 10 m up: no valley, so no invented water at all. */
const LEVEL = northRoute(3_000, () => 10);
const ORIGIN = corridorOrigin(LEVEL);
const SEED = scatterSeed(LEVEL);

/** Where the river crosses under the road: on the middle of a lot's plot. */
const BRIDGE = 1_002;

/** A residential town 1 km long either side of the road, built-up everywhere. */
const TOWN = landBeside(LEVEL, ORIGIN, 'landuse', 'residential', 500, 1_500, -150, 150);

/** A water line through `(along, lateral)` pairs. */
function waterLine(
  kind: WaterLineFeature['kind'],
  pairs: readonly (readonly [number, number])[],
): WaterLineFeature {
  return { kind, line: ringBeside(LEVEL, ORIGIN, pairs) };
}

/** The river's line, straight across the road at the bridge. */
const RIVER_LINE = waterLine('river', [
  [BRIDGE, -300],
  [BRIDGE, 300],
]);

function corridorOf(
  landUse: readonly LandUseFeature[],
  waterLines: readonly WaterLineFeature[],
  buildings: readonly BuildingFeature[] = [],
): WorldCorridor {
  return {
    routeId: 'bridge-water',
    origin: ORIGIN,
    covered: () => true,
    coveredBoxes: [{ minX: -3_000, maxX: 3_000, minZ: -1_000, maxZ: 9_000 }],
    landUse,
    buildings,
    paths: [],
    streets: [],
    waterLines,
  };
}

/**
 * The height of the highest triangle of `vertices` and `indices` over
 * `(x, z)`, or `NaN` where none is: what is drawn on top there. Written out
 * here rather than asked of `landform.ts`, so the oracle is not the code.
 */
function drawnTop(
  vertices: ArrayLike<number>,
  indices: ArrayLike<number>,
  x: number,
  z: number,
): number {
  let top = Number.NaN;
  for (let at = 0; at + 2 < indices.length; at += 3) {
    const a = (indices[at] as number) * 3;
    const b = (indices[at + 1] as number) * 3;
    const c = (indices[at + 2] as number) * 3;
    const [ax, az, bx, bz, cx, cz] = [
      vertices[a] as number,
      vertices[a + 2] as number,
      vertices[b] as number,
      vertices[b + 2] as number,
      vertices[c] as number,
      vertices[c + 2] as number,
    ];
    const det = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
    if (Math.abs(det) < 1e-9) continue;
    const u = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / det;
    const v = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / det;
    const w = 1 - u - v;
    if (u < -1e-6 || v < -1e-6 || w < -1e-6) continue;
    const y =
      u * (vertices[a + 1] as number) +
      v * (vertices[b + 1] as number) +
      w * (vertices[c + 1] as number);
    top = Number.isNaN(top) ? y : Math.max(top, y);
  }
  return top;
}

/** Whether `(x, z)` is inside a ring of `x, z` pairs, by crossings. */
function inside(ring: ArrayLike<number>, x: number, z: number): boolean {
  let within = false;
  for (let i = 0, j = ring.length - 2; i + 1 < ring.length; j = i, i += 2) {
    const xi = ring[i] as number;
    const zi = ring[i + 1] as number;
    const xj = ring[j] as number;
    const zj = ring[j + 1] as number;
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) within = !within;
  }
  return within;
}

/** Every point of a ring's inside on a `step` lattice, and its outline every `step` too. */
function pointsOf(ring: ArrayLike<number>, step: number): (readonly [number, number])[] {
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minZ = Number.POSITIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;
  const points: (readonly [number, number])[] = [];
  for (let i = 0, j = ring.length - 2; i + 1 < ring.length; j = i, i += 2) {
    const [ax, az, bx, bz] = [
      ring[j] as number,
      ring[j + 1] as number,
      ring[i] as number,
      ring[i + 1] as number,
    ];
    minX = Math.min(minX, bx);
    maxX = Math.max(maxX, bx);
    minZ = Math.min(minZ, bz);
    maxZ = Math.max(maxZ, bz);
    const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / step));
    for (let at = 0; at < steps; at += 1) {
      points.push([ax + ((bx - ax) * at) / steps, az + ((bz - az) * at) / steps]);
    }
  }
  for (let x = minX; x <= maxX; x += step) {
    for (let z = minZ; z <= maxZ; z += step) if (inside(ring, x, z)) points.push([x, z]);
  }
  return points;
}

/** A lot's footprint as a ring, from where it stands and how it is turned — a yaw, as three applies it. */
function lotRing(
  item: ScatterItem,
  footprint: {
    readonly x: number;
    readonly back: number;
    readonly front: number;
  } = STRUCTURE_FOOTPRINTS[item.kind as keyof typeof STRUCTURE_FOOTPRINTS],
): Float32Array {
  const cos = Math.cos(item.rotation);
  const sin = Math.sin(item.rotation);
  return Float32Array.from(
    [
      [-footprint.x, footprint.back],
      [footprint.x, footprint.back],
      [footprint.x, footprint.front],
      [-footprint.x, footprint.front],
    ].flatMap(([across, ahead]) => [
      item.x + (across as number) * cos + (ahead as number) * sin,
      item.z - (across as number) * sin + (ahead as number) * cos,
    ]),
  );
}

/** The ride's frame with the rider at `odometer`, as `GameView` asks for it. */
function frameAt(
  odometer: number,
  corridor: WorldCorridor,
  land: LandClassMask,
): ReturnType<typeof sceneFrame> {
  const start = atStartLine(LEVEL);
  return sceneFrame({
    profile: LEVEL,
    origin: ORIGIN,
    state: { ...start, ride: { ...start.ride, distance: metres(odometer) } },
    worldCorridor: corridor,
    landClass: land,
    mappedTown: mappedTown(corridor, footprintPlans(corridor, land, LEVEL, ORIGIN).plans),
  });
}

/**
 * The points of `ring` where the frame draws water above its ground — where
 * the water shows, and a building there stands in it. Read at once: the mesh
 * and the surface are lent to the next frame.
 */
function wetPoints(frame: ReturnType<typeof sceneFrame>, ring: ArrayLike<number>): number {
  const ground = frame.terrain.mesh;
  const water = frame.water.surface;
  let wet = 0;
  for (const [x, z] of pointsOf(ring, 0.5)) {
    const surface = drawnTop(water.vertices, water.indices, x, z);
    if (Number.isNaN(surface)) continue;
    const below = drawnTop(ground.vertices, ground.indices, x, z);
    if (Number.isNaN(below) || surface > below + 1e-3) wet += 1;
  }
  return wet;
}

/** Whether the mask says water at any point of `ring`, read every 0.25 m. */
function onMappedWater(land: LandClassMask, ring: ArrayLike<number>): boolean {
  return pointsOf(ring, 0.25).some(([x, z]) => land.classAt(x, z) === 'water');
}

const BUILT = new Set(['building', 'shop-row']);

describe('no lot stands in a river the map draws as its line, beside the bridge — #3595', () => {
  const corridor = corridorOf([TOWN], [RIVER_LINE]);
  const land = landClassMask(corridor);
  const frame = frameAt(BRIDGE - 40, corridor, land);
  const houses = frame.scatter.filter(
    (item) =>
      BUILT.has(item.kind) && Math.abs(item.z - besideRoad(LEVEL, ORIGIN, BRIDGE, 0)[1]) < 120,
  );
  const wet = houses.map((item) => wetPoints(frame, lotRing(item)));

  it('draws the river under a bridge, its water across the lots’ frontage', () => {
    expect(waterways(LEVEL, SEED, land).crossings.map((crossing) => crossing.distance)).toEqual([
      expect.closeTo(BRIDGE, 3),
    ]);
    expect(frame.water.bridges.length).toBeGreaterThan(0);
    // The map says the town's land at the lots' setback beside the bridge, and
    // the scene draws water over it.
    for (const side of [1, -1]) {
      const [x, z] = besideRoad(LEVEL, ORIGIN, BRIDGE, 15 * side);
      expect(land.classAt(x, z)).toBe('built-up');
    }
    const [x, z] = besideRoad(LEVEL, ORIGIN, BRIDGE, 15);
    expect(
      wetPoints(frame, Float32Array.of(x - 1, z - 1, x + 1, z - 1, x + 1, z + 1, x - 1, z + 1)),
    ).toBeGreaterThan(0);
  });

  it('stands lots either side of the bridge, none of them with water showing under it', () => {
    expect(houses.length).toBeGreaterThan(5);
    expect(wet).toEqual(houses.map(() => 0));
  });

  it('control: the same town with no river stands a lot on the plot by the bridge', () => {
    const dry = corridorOf([TOWN], []);
    const found: ScatterItem[] = [];
    lotsAt(
      LEVEL,
      ORIGIN,
      SEED,
      BRIDGE - 10,
      BRIDGE + 10,
      landClassMask(dry),
      mappedTown(dry, []),
      found,
    );
    expect(found.filter((item) => BUILT.has(item.kind)).length).toBeGreaterThan(0);
  });
});

describe('no mapped footprint is built across a river beside the bridge — #3595', () => {
  /**
   * The river's own polygon, 12 m across the road's way and at 45° to it,
   * with its line down its middle crossing under the road at the bridge. Away
   * from the bridge the river runs out through the town, and the houses 54 to
   * 66 m out stand along its banks.
   */
  const river: LandUseFeature = {
    layer: 'water',
    kind: 'river',
    rings: [
      ringBeside(LEVEL, ORIGIN, [
        [BRIDGE - 306, -300],
        [BRIDGE - 294, -300],
        [BRIDGE + 306, 300],
        [BRIDGE + 294, 300],
      ]),
    ],
  };
  const line = waterLine('river', [
    [BRIDGE - 300, -300],
    [BRIDGE + 300, 300],
  ]);
  const houses = Array.from({ length: 51 }, (_, index) =>
    buildingBeside(LEVEL, ORIGIN, [rectangleBeside(BRIDGE + 25 + index, 60, 20, 12)], 6),
  );
  const corridor = corridorOf([TOWN, river], [line], houses);
  const land = landClassMask(corridor);
  const { plans } = footprintPlans(corridor, land, LEVEL, ORIGIN);

  /** The houses whose every vertex and centroid is on the town's land, but not every point. */
  const straddling = houses.filter((house) => {
    const ring = house.rings[0] as Float32Array;
    let x = 0;
    let z = 0;
    for (let at = 0; at < ring.length; at += 2) {
      x += (ring[at] as number) / 4;
      z += (ring[at + 1] as number) / 4;
    }
    const corners = [[x, z], ...pointsOf(ring, 1e9)];
    return (
      corners.every(([cx, cz]) => land.classAt(cx, cz) !== 'water') && onMappedWater(land, ring)
    );
  });

  it('has houses with a corner on each bank and none in the river', () => {
    expect(straddling.length).toBeGreaterThan(0);
  });

  it('builds none of them, and no plan with any point on the river', () => {
    expect(plans.filter((plan) => onMappedWater(land, plan.footprint))).toEqual([]);
  });

  it('control: builds houses there beside the same river, and every house with no river', () => {
    expect(plans.length).toBeGreaterThan(10);
    const dry = corridorOf([TOWN], [], houses);
    expect(footprintPlans(dry, landClassMask(dry), LEVEL, ORIGIN).plans).toHaveLength(
      houses.length,
    );
  });
});

describe('no mapped footprint is built across a stream’s channel beside the road — #3595', () => {
  /**
   * A mill stream mapped as its line, 26 m out beside the road for 300 m
   * before the bridge: the scene draws it as a channel 3 m across. The house
   * stands 18 to 28 m out, its centroid and its corners all off the channel.
   */
  const stream = waterLine('stream', [
    [BRIDGE - 400, 26],
    [BRIDGE - 60, 26],
  ]);
  const at = BRIDGE - 230;
  const house = (lateral: number): BuildingFeature =>
    buildingBeside(LEVEL, ORIGIN, [rectangleBeside(at, lateral, 10, 10)], 6);

  function planned(lateral: number) {
    const corridor = corridorOf([TOWN], [RIVER_LINE, stream], [house(lateral)]);
    const land = landClassMask(corridor);
    return { corridor, land, plans: footprintPlans(corridor, land, LEVEL, ORIGIN).plans };
  }

  it('draws the channel across the house’s footprint, and no water at its corners or centroid', () => {
    const { corridor, land } = planned(23);
    const frame = frameAt(at, corridor, land);
    const ring = house(23).rings[0] as Float32Array;
    expect(wetPoints(frame, ring)).toBeGreaterThan(0);
    const [x, z] = besideRoad(LEVEL, ORIGIN, at, 23);
    const centre = Float32Array.of(
      x - 0.1,
      z - 0.1,
      x + 0.1,
      z - 0.1,
      x + 0.1,
      z + 0.1,
      x - 0.1,
      z + 0.1,
    );
    expect(wetPoints(frame, centre)).toBe(0);
  });

  it('does not build it', () => {
    expect(planned(23).plans).toEqual([]);
  });

  it('control: builds the same house clear of the channel', () => {
    expect(planned(40).plans).toHaveLength(1);
  });
});

describe('no lot is built over a brook between its corners — #3595', () => {
  const dry = corridorOf([TOWN], []);
  const dryLand = landClassMask(dry);
  const cell = LAND_CLASS_CELL_METRES;

  /**
   * A lot of the dry town, and a mask cell whose middle is inside the lot and
   * which holds neither its middle nor any corner: water there is under the
   * lot and at none of the five points rule 1 reads.
   */
  const found: ScatterItem[] = [];
  lotsAt(LEVEL, ORIGIN, SEED, 600, 1_400, dryLand, mappedTown(dry, []), found);
  const chosen = found
    .filter((item) => item.kind === 'building')
    .map((item) => {
      const ring = lotRing(item);
      const read = [[item.x, item.z], ...pointsOf(ring, 1e9)].map(([x, z]) => [
        Math.floor(x / cell),
        Math.floor(z / cell),
      ]);
      for (
        let column = Math.floor(item.x / cell) - 2;
        column <= Math.floor(item.x / cell) + 2;
        column += 1
      ) {
        for (
          let row = Math.floor(item.z / cell) - 2;
          row <= Math.floor(item.z / cell) + 2;
          row += 1
        ) {
          if (!inside(ring, (column + 0.5) * cell, (row + 0.5) * cell)) continue;
          if (read.some(([c, r]) => c === column && r === row)) continue;
          return { item, column, row };
        }
      }
      return undefined;
    })
    .find((pick) => pick !== undefined);
  if (chosen === undefined) throw new Error('no lot has a cell clear of its five points');
  const { item, column, row } = chosen;
  /** The brook: a pond of the one cell, drawn half a metre inside it. */
  const brook: LandUseFeature = {
    layer: 'water',
    kind: 'river',
    rings: [
      Float32Array.of(
        column * cell + 0.5,
        row * cell + 0.5,
        (column + 1) * cell - 0.5,
        row * cell + 0.5,
        (column + 1) * cell - 0.5,
        (row + 1) * cell - 0.5,
        column * cell + 0.5,
        (row + 1) * cell - 0.5,
      ),
    ],
  };
  const wetCorridor = corridorOf([TOWN, brook], []);
  const wetLand = landClassMask(wetCorridor);

  it('puts mapped water under the lot, and none at its middle or corners', () => {
    expect(onMappedWater(wetLand, lotRing(item))).toBe(true);
    for (const [x, z] of [[item.x, item.z], ...pointsOf(lotRing(item), 1e9)]) {
      expect(wetLand.classAt(x, z)).toBe('built-up');
    }
  });

  it('builds no lot there', () => {
    const wet: ScatterItem[] = [];
    lotsAt(LEVEL, ORIGIN, SEED, 600, 1_400, wetLand, mappedTown(wetCorridor, []), wet);
    expect(wet.filter((lot) => onMappedWater(wetLand, lotRing(lot)))).toEqual([]);
    expect(wet.some((lot) => lot.x === item.x && lot.z === item.z)).toBe(false);
    // Control: every other lot of the dry town stands.
    expect(wet).toHaveLength(found.length - 1);
  });
});

describe('no lot’s porch reaches into a roadside ditch — #3595', () => {
  /**
   * A drain mapped as its line on the road's left, 9.5 m out, from 600 to
   * 900 m: the waterways place it as a channel a metre across, 9 to 10 m out.
   * A lot's house stands from 10.5 m out, clear of it; a farmhouse's porch
   * reaches past its front door, toward the road, into it.
   */
  const ditch = waterLine('drain', [
    [600, -9.5],
    [900, -9.5],
  ]);
  const corridor = corridorOf([TOWN], [RIVER_LINE, ditch]);
  const land = landClassMask(corridor);
  const channel = waterways(LEVEL, SEED, land).lakes.find((lake) => lake.channel === 'drain');
  const lots: ScatterItem[] = [];
  lotsAt(LEVEL, ORIGIN, SEED, 650, 850, land, mappedTown(corridor, []), lots);
  /** The farmhouses on the ditch's side, which a porch is built into. */
  const farmhouses = lots.filter(
    (item) =>
      item.kind === 'building' &&
      item.x * (besideRoad(LEVEL, ORIGIN, 750, -1)[0] - besideRoad(LEVEL, ORIGIN, 750, 0)[0]) > 0 &&
      ((item.variant % BUILDING_VARIANTS) + BUILDING_VARIANTS) % BUILDING_VARIANTS ===
        LOT_PORCH_VARIANT,
  );
  /**
   * How far a ring reaches toward the road, read against the road's frame at
   * 750 m: the straight road's lateral is the distance from its centreline.
   */
  const nearest = (ring: Float32Array): number => {
    const [x0] = besideRoad(LEVEL, ORIGIN, 750, 0);
    let least = Number.POSITIVE_INFINITY;
    for (let at = 0; at < ring.length; at += 2) {
      least = Math.min(least, Math.abs((ring[at] as number) - x0));
    }
    return least;
  };

  it('places the ditch as a channel 9 to 10 m out on the left, along the lots', () => {
    expect(channel).toMatchObject({ side: -1, near: 9, far: 10 });
    expect(channel?.from).toBeLessThan(650);
    expect(channel?.to).toBeGreaterThan(850);
  });

  it('stands farmhouses there clear of it, their porches reaching into it', () => {
    expect(farmhouses.length).toBeGreaterThan(0);
    for (const item of farmhouses) {
      expect(nearest(lotRing(item))).toBeGreaterThan(10);
      expect(nearest(lotRing(item, LOT_PORCH_FOOTPRINT))).toBeLessThan(10);
    }
  });

  it('builds no porch over the ditch', () => {
    expect(farmhouses.filter((item) => lotPorch(item.paint))).toEqual([]);
  });

  it('control: the same town with no ditch builds a farmhouse’s porch there', () => {
    const dry = corridorOf([TOWN], [RIVER_LINE]);
    const found: ScatterItem[] = [];
    lotsAt(LEVEL, ORIGIN, SEED, 650, 850, landClassMask(dry), mappedTown(dry, []), found);
    expect(
      found.filter(
        (item) =>
          farmhouses.some((farmhouse) => farmhouse.x === item.x && farmhouse.z === item.z) &&
          lotPorch(item.paint),
      ).length,
    ).toBeGreaterThan(0);
  });
});

describe('ringMeetsWater reads every cell the ring meets — #3595', () => {
  const cell = LAND_CLASS_CELL_METRES;
  /** A mask with one water cell, `[10, 15) × [10, 15)`, and built-up land round it. */
  const one: LandClassMask = {
    ...NO_LAND_CLASS,
    classAt: (x, z) =>
      Math.floor(x / cell) === 2 && Math.floor(z / cell) === 2 ? 'water' : 'built-up',
  };
  const square = (x0: number, z0: number, x1: number, z1: number) =>
    Float32Array.of(x0, z0, x1, z0, x1, z1, x0, z1);

  it('meets a water cell wholly inside the ring, which no vertex is in', () => {
    expect(ringMeetsWater(one, square(5, 5, 20, 20))).toBe(true);
  });

  it('meets a water cell an edge crosses, whose middle is outside the ring', () => {
    expect(ringMeetsWater(one, square(0, 11, 30, 12))).toBe(true);
    expect(ringMeetsWater(one, square(14.5, 0, 30, 30))).toBe(true);
  });

  it('does not meet a water cell in the ring’s box that the ring goes round', () => {
    // An L whose box holds the water cell, and whose arms pass either side of it.
    const ell = Float32Array.of(0, 0, 30, 0, 30, 5, 5, 5, 5, 30, 0, 30);
    expect(ringMeetsWater(one, ell)).toBe(false);
    expect(ringMeetsWater(one, square(15.5, 0, 30, 30))).toBe(false);
  });

  it('reads no ring whose box holds more cells than its bound', () => {
    // A thin sliver across the water cell, its box 4 097 cells: one over.
    const reach = (RING_WATER_MAX_CELLS + 1) * cell;
    expect(ringMeetsWater(one, Float32Array.of(0, 11, reach - 1, 11, reach - 1, 12, 0, 12))).toBe(
      false,
    );
    // Control: the same sliver one cell shorter is read, and meets it.
    const within = RING_WATER_MAX_CELLS * cell;
    expect(ringMeetsWater(one, Float32Array.of(0, 11, within - 1, 11, within - 1, 12, 0, 12))).toBe(
      true,
    );
  });

  it('reads a bounded number of cells for a ring with an infinite, a huge or a NaN coordinate', () => {
    // A mask that is water everywhere, and that fails the case once it has
    // been read more often than the bound: an unbounded walk goes red here
    // rather than hanging the run.
    let reads = 0;
    const counted: LandClassMask = {
      ...NO_LAND_CLASS,
      classAt: () => {
        reads += 1;
        if (reads > RING_WATER_MAX_CELLS) throw new Error(`read ${reads} cells`);
        return 'water';
      },
    };
    const read = (ring: Float32Array | Float64Array): boolean => {
      reads = 0;
      return ringMeetsWater(counted, ring);
    };
    const inf = Number.POSITIVE_INFINITY;
    // Every x infinite: its box's width is `Infinity - Infinity`, a NaN count.
    expect(read(Float64Array.of(inf, 0, inf, 10, inf, 20))).toBe(false);
    // Infinite both ways along x: an infinite count.
    expect(read(Float64Array.of(-inf, 0, inf, 10, inf, 20))).toBe(false);
    // Finite but past where a column can be counted: one cell wide, and `+ 1` never leaves it.
    expect(read(Float64Array.of(1e300, 0, 1e300, 10, 1e300, 20))).toBe(false);
    // Every coordinate NaN: no box at all.
    const nan = Number.NaN;
    expect(read(Float64Array.of(nan, nan, nan, nan, nan, nan))).toBe(false);
    expect(reads).toBe(0);
    // One NaN vertex among finite ones: the box is the finite ones', and read.
    expect(read(Float64Array.of(0, 0, 20, 0, nan, nan, 0, 20))).toBe(true);
    expect(reads).toBeLessThanOrEqual(RING_WATER_MAX_CELLS);
  });

  it('meets nothing on a ride that read no map, nor with a ring of under three points', () => {
    expect(ringMeetsWater(NO_LAND_CLASS, square(5, 5, 20, 20))).toBe(false);
    expect(ringMeetsWater(one, Float32Array.of(12, 12, 13, 13))).toBe(false);
  });
});

describe('openWaterNear reaches as far as a building’s side does — #3595', () => {
  const reach = 6;

  it('is near a crossing from its surface band’s edge out by the reach, and no further', () => {
    const corridor = corridorOf([TOWN], [RIVER_LINE]);
    const ways = waterways(LEVEL, SEED, landClassMask(corridor));
    const crossing = ways.crossings[0]?.distance as number;
    const edge = crossing + STREAM_SURFACE_HALF_WIDTH_METRES;
    // A lot whose middle is just outside the band, and whose side reaches into it.
    expect(openWaterNear(ways, LEVEL, edge + reach - 1, reach)).toBe(true);
    expect(
      openWaterNear(ways, LEVEL, crossing - STREAM_SURFACE_HALF_WIDTH_METRES - reach + 1, reach),
    ).toBe(true);
    // Control: the same place, a metre further than the reach.
    expect(openWaterNear(ways, LEVEL, edge + reach + 1, reach)).toBe(false);
    expect(
      openWaterNear(ways, LEVEL, crossing - STREAM_SURFACE_HALF_WIDTH_METRES - reach - 1, reach),
    ).toBe(false);
  });

  it('is near a lake from its ends out by the reach, and no further', () => {
    const corridor = corridorOf(
      [TOWN],
      [
        waterLine('drain', [
          [600, -9.5],
          [900, -9.5],
        ]),
      ],
    );
    const ways = waterways(LEVEL, SEED, landClassMask(corridor));
    const mapped = ways.lakes.find((candidate) => candidate.channel === 'drain');
    if (mapped === undefined) throw new Error('the fixture draws no channel');
    expect(openWaterNear(ways, LEVEL, mapped.from - reach + 1, reach)).toBe(true);
    expect(openWaterNear(ways, LEVEL, mapped.to + reach - 1, reach)).toBe(true);
    expect(openWaterNear(ways, LEVEL, mapped.from - reach - 1, reach)).toBe(false);
    expect(openWaterNear(ways, LEVEL, mapped.to + reach + 1, reach)).toBe(false);
  });
});

describe('no mapped footprint inside a tight bend is built over the river at its apex — #3595', () => {
  /**
   * A 90° bend of 30 m radius, and a river crossing it at its apex on the
   * line from the bend's centre. A house near that centre is beside the
   * whole bend at once: the road's nearest point swings round the bend from
   * one corner of the house to the next, so the place along the road of the
   * house's centroid is farther from the bridge than the house's radius,
   * while a corner's is not. Whether water is near enough to read the house's
   * whole outline is asked at every corner, not only at the centroid; asked
   * at the centroid only, these houses were built in the river's water.
   */
  const radius = 30;
  const bend = cornerRoute(radius);
  const origin = corridorOrigin(bend);
  const apex = 400 + (Math.PI / 2) * radius * 0.5;
  const [roadX, roadZ] = besideRoad(bend, origin, apex, 0);
  const inward = besideRoad(bend, origin, apex, radius);
  // The bend's centre, on whichever side of the road it turns toward.
  const start = besideRoad(bend, origin, 400, 0);
  const [centreX, centreZ] =
    Math.abs(Math.hypot(inward[0] - start[0], inward[1] - start[1]) - radius) < 3
      ? inward
      : besideRoad(bend, origin, apex, -radius);
  const outX = roadX - centreX;
  const outZ = roadZ - centreZ;
  const town: LandUseFeature = {
    layer: 'landuse',
    kind: 'residential',
    rings: [
      Float32Array.of(
        centreX - 800,
        centreZ - 800,
        centreX + 800,
        centreZ - 800,
        centreX + 800,
        centreZ + 800,
        centreX - 800,
        centreZ + 800,
      ),
    ],
  };
  const river: WaterLineFeature = {
    kind: 'river',
    line: Float32Array.of(
      centreX - outX * 0.2,
      centreZ - outZ * 0.2,
      centreX + outX * 10,
      centreZ + outZ * 10,
    ),
  };
  /** A house 10 m square, `east` and `north` metres from the bend's centre. */
  const house = (east: number, north: number): BuildingFeature => {
    const [x, z] = [centreX + east, centreZ + north];
    return {
      ...buildingBeside(bend, origin, [], 6),
      rings: [Float32Array.of(x - 5, z - 5, x + 5, z - 5, x + 5, z + 5, x - 5, z + 5)],
    };
  };
  const houses = [house(-6, -2), house(-6, 0), house(-6, 2), house(-6, 4)];

  function plansOf(waterLines: readonly WaterLineFeature[]) {
    const corridor: WorldCorridor = {
      ...corridorOf([town], waterLines, houses),
      origin,
      coveredBoxes: [{ minX: -3_000, maxX: 3_000, minZ: -3_000, maxZ: 3_000 }],
    };
    return footprintPlans(corridor, landClassMask(corridor), bend, origin).plans;
  }

  it('builds none of them', () => {
    expect(plansOf([river])).toEqual([]);
  });

  it('control: builds every one of them on the same bend with no river', () => {
    expect(plansOf([])).toHaveLength(houses.length);
  });
});
