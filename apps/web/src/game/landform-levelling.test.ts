// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #1547: the ground under mapped built-up land is levelled to the road's own
 * height, and rises from the town's edge no faster than the relief rises from
 * the road's clear band.
 *
 * Every height here is read off the mesh `terrainCorridor` builds — the arrays
 * `three-renderer.ts` uploads — or off `terrainHeightAt`, which is what the
 * scenery stands on, and each claim has its control: the same build with
 * `NO_LAND_CLASS`, or with a hold that is a step rather than a slope, which
 * must fail the same assertion.
 */

import { getHeapStatistics, GCProfiler } from 'node:v8';

import { beforeAll, describe, expect, it } from 'vitest';

import { elevationAt, metres, type RouteProfile } from '@onyourleft/domain';
import type { Box, LandUseFeature } from '@onyourleft/map-features';

import { groundUnder } from './ground-blob';

import {
  LEVELLING_REACH_METRES,
  landClassMask,
  NO_LAND_CLASS,
  type LandClassMask,
} from './land-class';
import {
  RELIEF_MAX_METRES,
  RELIEF_SLOPE,
  TERRAIN_COLUMN_OFFSETS,
  VERGE_DROP_METRES,
  terrainCorridor,
  terrainHeightAt,
  type TerrainMesh,
} from './landform';
import {
  circuitRoute,
  hairpinRoute,
  hillRoute,
  lakeValleyRoute,
  northRoute,
  plannerRoute,
  rollingRoute,
  steadyClimb,
  valleyRoute,
} from './route-fixtures-testing';
import { scatterSeed } from './scatter';
import { sceneFrame } from './scene';
import { atStartLine } from './simulation';
import {
  corridorOrigin,
  drawnRoadFrame,
  roadCorridor,
  type CorridorOrigin,
  type RoadCorridor,
} from './terrain';
import { waterNearRoute, waterShaping, waterways } from './waterways';
import type { WorldCorridor } from './world-data/corridor';

/** One point's distance to built-up land, through the mask's batch read. */
function builtUpDistance(land: LandClassMask, x: number, z: number): number {
  const into = new Float64Array(1);
  land.builtUpDistances(Float64Array.of(x, z), 1, into);
  return into[0] as number;
}

const COLUMNS = TERRAIN_COLUMN_OFFSETS.length;

/** The block's lateral extent: #1547's 40–200 m from the road. */
const BLOCK_NEAR_METRES = 40;
const BLOCK_FAR_METRES = 200;

/** A route's built-up block beside the road on the normal's side, from `from` to `to` along it. */
interface Block {
  readonly profile: RouteProfile;
  readonly origin: CorridorOrigin;
  readonly seed: number;
  readonly from: number;
  readonly to: number;
  readonly mask: LandClassMask;
}

/**
 * A covered corridor over the whole of a straight route, with one residential
 * block 40–200 m off it between `from` and `to` along it — on the normal's
 * side, built from the drawn road's own frame so it is beside the road the
 * ground is built from.
 */
function blockBeside(
  profile: RouteProfile,
  from: number,
  to: number,
  near = BLOCK_NEAR_METRES,
  /** #2659: the map's streams, where a fixture's invented one must still run. */
  waterLines: WorldCorridor['waterLines'] = [],
): Block {
  const origin = corridorOrigin(profile);
  const corner = (along: number, lateral: number): readonly [number, number] => {
    const frame = drawnRoadFrame(profile, origin, along);
    if (frame === undefined) throw new Error('no road frame');
    return [frame.x + frame.normalX * lateral, frame.z + frame.normalZ * lateral];
  };
  const ring = Float32Array.from([
    ...corner(from, near),
    ...corner(to, near),
    ...corner(to, BLOCK_FAR_METRES),
    ...corner(from, BLOCK_FAR_METRES),
  ]);
  const covered: Box = { minX: -2_000, maxX: 2_000, minZ: -2_000, maxZ: 5_000 };
  const block: LandUseFeature = { layer: 'landuse', kind: 'residential', rings: [ring] };
  const corridor: WorldCorridor = {
    routeId: 'levelling-fixture',
    origin,
    covered: () => true,
    coveredBoxes: [covered],
    landUse: [block],
    buildings: [],
    paths: [],
    streets: [],
    waterLines,
  };
  return { profile, origin, seed: scatterSeed(profile), from, to, mask: landClassMask(corridor) };
}

/** A point `lateral` metres out from the drawn road at `along`, on its normal's side when positive. */
function besideAt(
  profile: RouteProfile,
  along: number,
  lateral: number,
): readonly [number, number] {
  const frame = drawnRoadFrame(profile, corridorOrigin(profile), along);
  if (frame === undefined) throw new Error('no road frame');
  return [frame.x + frame.normalX * lateral, frame.z + frame.normalZ * lateral];
}

/** The road's height at a route distance, in local metres. */
function roadAt(block: Block, along: number): number {
  return elevationAt(block.profile, along) - block.origin.elevation;
}

/**
 * The range of the ground's height, relative to the road's at the same route
 * distance, over the centre of every 5 m cell of the block — read through
 * `terrainHeightAt`, which is what a building on it would stand on.
 */
function rangeUnderBlock(block: Block, land: LandClassMask): number {
  let lowest = Number.POSITIVE_INFINITY;
  let highest = Number.NEGATIVE_INFINITY;
  for (let along = block.from + 2.5; along < block.to; along += 5) {
    for (let lateral = BLOCK_NEAR_METRES + 2.5; lateral < BLOCK_FAR_METRES; lateral += 5) {
      const relative =
        terrainHeightAt(block.profile, block.origin, block.seed, along, lateral, land) -
        roadAt(block, along);
      lowest = Math.min(lowest, relative);
      highest = Math.max(highest, relative);
    }
  }
  return highest - lowest;
}

/** One vertex of a mesh. */
function vertex(mesh: TerrainMesh, row: number, side: number, column: number): number[] {
  const at = (row * 2 * COLUMNS + side * COLUMNS + column) * 3;
  return [
    mesh.vertices[at] as number,
    mesh.vertices[at + 1] as number,
    mesh.vertices[at + 2] as number,
  ];
}

/** A copy of a mesh's heights and positions, since its arrays are lent (#469). */
function built(
  block: Block,
  odometer: number,
  land: LandClassMask,
): {
  readonly corridor: RoadCorridor;
  readonly vertices: Float32Array;
  readonly rows: number;
} {
  const corridor = roadCorridor(block.profile, block.origin, odometer);
  const mesh = terrainCorridor(block.profile, block.origin, corridor, block.seed, land);
  return { corridor, vertices: Float32Array.from(mesh.vertices), rows: mesh.rows };
}

/** Odometer readings whose ground reaches over the block: from 400 m before it to its end. */
function odometersOver(block: Block): number[] {
  const out: number[] = [];
  for (let odometer = block.from - 400; odometer <= block.to; odometer += 37) {
    if (odometer >= 0) out.push(odometer);
  }
  return out;
}

/**
 * The range of the drawn ground's height relative to its own row's road, over
 * every mesh vertex inside the block, across every frame that draws it.
 */
function meshRangeUnderBlock(block: Block, land: LandClassMask): { range: number; count: number } {
  let lowest = Number.POSITIVE_INFINITY;
  let highest = Number.NEGATIVE_INFINITY;
  let count = 0;
  for (const odometer of odometersOver(block)) {
    const { corridor, vertices, rows } = built(block, odometer, land);
    for (let row = 0; row < rows; row += 1) {
      const point = corridor.centre[row];
      if (point === undefined) continue;
      for (let column = 0; column < COLUMNS; column += 1) {
        const at = (row * 2 * COLUMNS + column) * 3;
        const x = vertices[at] as number;
        const z = vertices[at + 2] as number;
        if (block.mask.classAt(x, z) !== 'built-up') continue;
        const relative = (vertices[at + 1] as number) - point.y;
        lowest = Math.min(lowest, relative);
        highest = Math.max(highest, relative);
        count += 1;
      }
    }
  }
  return { range: highest - lowest, count };
}

/**
 * The steepest the drawn ground is anywhere beyond the verge, over every frame
 * that draws the block: rise over run along each edge of the mesh's grid —
 * across a cross-section and between neighbouring rows — less the road's own
 * rise along a row, so a climb's grade is not counted as the ground's.
 * `only` keeps the edges it is true of.
 */
function steepest(
  block: Block,
  land: LandClassMask,
  only: (x: number, z: number) => boolean = () => true,
): number {
  let most = 0;
  for (const odometer of odometersOver(block)) {
    const { corridor, vertices, rows } = built(block, odometer, land);
    const at = (row: number, side: number, column: number): number =>
      (row * 2 * COLUMNS + side * COLUMNS + column) * 3;
    const slope = (a: number, b: number, roadRise: number): number => {
      const ax = vertices[a] as number;
      const az = vertices[a + 2] as number;
      const bx = vertices[b] as number;
      const bz = vertices[b + 2] as number;
      if (!only(ax, az) && !only(bx, bz)) return 0;
      const run = Math.hypot(bx - ax, bz - az);
      if (!(run > 0.5)) return 0;
      return Math.abs((vertices[b + 1] as number) - (vertices[a + 1] as number) - roadRise) / run;
    };
    for (let row = 0; row < rows; row += 1) {
      for (let side = 0; side < 2; side += 1) {
        // Beyond the verge: column 2 out.
        for (let column = 2; column < COLUMNS; column += 1) {
          if (column + 1 < COLUMNS) {
            most = Math.max(most, slope(at(row, side, column), at(row, side, column + 1), 0));
          }
          if (row + 1 < rows) {
            const rise = (corridor.centre[row + 1]?.y ?? 0) - (corridor.centre[row]?.y ?? 0);
            most = Math.max(most, slope(at(row, side, column), at(row + 1, side, column), rise));
          }
        }
      }
    }
  }
  return most;
}

/** The block's mask, its hold made a step: none on the town, everything off it — a blend of zero. */
function steppedHold(mask: LandClassMask): LandClassMask {
  return {
    ...mask,
    builtUpDistances: (points, count, into) => {
      for (let point = 0; point < count; point += 1) {
        const built = mask.classAt(points[point * 2] as number, points[point * 2 + 1] as number);
        into[point] = built === 'built-up' ? 0 : Number.POSITIVE_INFINITY;
      }
    },
  };
}

describe('a mapped town stands on the flat — #1547', () => {
  // A level 3 km with the block from 1 000 m to 1 300 m, and a steady 6 %
  // climb with it at the same place, where the cross-slope adds to the relief.
  const level = blockBeside(
    northRoute(3_000, () => 10),
    1_000,
    1_300,
  );
  const climbing = blockBeside(steadyClimb(), 1_000, 1_300);

  it('holds every cell of the block within 1 m of the road’s height; without it, more than 5 m', () => {
    for (const block of [level, climbing]) {
      expect(rangeUnderBlock(block, block.mask)).toBeLessThanOrEqual(1);
      // The control: the fixture is one the relief does raise.
      expect(rangeUnderBlock(block, NO_LAND_CLASS)).toBeGreaterThan(5);
    }
  });

  it('draws the same: every vertex of the mesh inside the block, in every frame that draws it', () => {
    for (const block of [level, climbing]) {
      const held = meshRangeUnderBlock(block, block.mask);
      expect(held.count).toBeGreaterThan(100);
      expect(held.range).toBeLessThanOrEqual(1);
      expect(meshRangeUnderBlock(block, NO_LAND_CLASS).range).toBeGreaterThan(5);
    }
  });

  it('stands the town at the road’s height less the verge: the relief is gone, not the road', () => {
    const along = 1_150;
    const ground = terrainHeightAt(level.profile, level.origin, level.seed, along, 120, level.mask);
    expect(ground).toBeCloseTo(roadAt(level, along) - VERGE_DROP_METRES, 3);
  });

  it('puts the scenery on the levelled triangles: terrainHeightAt agrees with the mesh', () => {
    // The twin and the mesh are built from the same columns; near the block's
    // edge the hold varies, and a twin that ignored it would stand a tree in
    // the air there.
    let worst = 0;
    let compared = 0;
    for (const odometer of [700, 900, 1_100]) {
      const corridor = roadCorridor(level.profile, level.origin, odometer);
      const mesh = terrainCorridor(level.profile, level.origin, corridor, level.seed, level.mask);
      for (let row = 0; row < mesh.rows; row += 1) {
        const point = corridor.centre[row];
        if (point === undefined) continue;
        for (let column = 3; column < COLUMNS; column += 1) {
          const lateral = TERRAIN_COLUMN_OFFSETS[column] as number;
          const [x, , z] = vertex(mesh, row, 0, column);
          const distance = builtUpDistance(level.mask, x as number, z as number);
          if (!(distance < LEVELLING_REACH_METRES)) continue;
          const twin = terrainHeightAt(
            level.profile,
            level.origin,
            level.seed,
            point.distance,
            lateral,
            level.mask,
          );
          worst = Math.max(worst, Math.abs(twin - (vertex(mesh, row, 0, column)[1] as number)));
          compared += 1;
        }
      }
    }
    expect(compared).toBeGreaterThan(50);
    expect(worst).toBeLessThan(0.05);
  });
});

describe('the scenery stands on the levelled ground — #1547', () => {
  it('puts every item near the town on the triangles drawn under it, where the levelling moved them', () => {
    // Read off the mesh the frame carries, as `landform.test.ts` §"the
    // scenery stands on the ground" does: a tree placed on the unlevelled
    // ground beside a levelled town would float over it or be buried.
    // The block 25 m out on the climb, so the hold binds on the scatter's own
    // bands between it and the road, where the cross-slope has already risen.
    const block = blockBeside(steadyClimb(), 1_000, 1_300, 25);
    const start = atStartLine(block.profile);
    const under = { y: 0, nx: 0, ny: 1, nz: 0 };
    let stood = 0;
    let moved = 0;
    for (let at = 700; at <= 1_300; at += 60) {
      const frame = sceneFrame({
        profile: block.profile,
        origin: block.origin,
        state: { ...start, ride: { ...start.ride, distance: metres(at) } },
        landClass: block.mask,
      });
      for (const item of frame.scatter) {
        const distance = builtUpDistance(block.mask, item.x, item.z);
        if (!(distance > 0 && distance < LEVELLING_REACH_METRES)) continue;
        if (!groundUnder(frame.terrain.mesh, frame.corridor.centre, item.x, item.z, under)) {
          continue;
        }
        expect(Math.abs(item.y - under.y), `${item.kind} at ${String(at)}`).toBeLessThan(0.2);
        stood += 1;
        const unlevelled = groundUnderAt(block, item.x, item.z);
        if (unlevelled !== undefined && Math.abs(unlevelled - item.y) > 0.5) moved += 1;
      }
    }
    expect(stood).toBeGreaterThan(20);
    expect(moved).toBeGreaterThan(0);
  });
});

/** The unlevelled ground's height at a point beside the level fixture's straight road. */
function groundUnderAt(block: Block, x: number, z: number): number | undefined {
  // On a straight route the start's frame names every point: how far along
  // the heading `(normalZ, −normalX)`, and how far out along the normal.
  const frame = drawnRoadFrame(block.profile, block.origin, 0);
  if (frame === undefined) return undefined;
  const dx = x - frame.x;
  const dz = z - frame.z;
  const along = dx * frame.normalZ - dz * frame.normalX;
  const lateral = dx * frame.normalX + dz * frame.normalZ;
  return terrainHeightAt(block.profile, block.origin, block.seed, along, lateral, NO_LAND_CLASS);
}

describe('no step at the town’s edge — #1547', () => {
  const block = blockBeside(
    northRoute(3_000, () => 10),
    1_000,
    1_300,
  );
  /** The margin: off the block, and within the hold's reach of it. */
  const inMargin = (x: number, z: number): boolean => {
    const distance = builtUpDistance(block.mask, x, z);
    return distance > 0 && distance < LEVELLING_REACH_METRES;
  };

  it('is never steeper across the margin than the relief makes the ground by itself', () => {
    const own = steepest(block, NO_LAND_CLASS);
    const margin = steepest(block, block.mask, inMargin);
    expect(own).toBeGreaterThan(0.1);
    expect(margin).toBeGreaterThan(0);
    expect(margin).toBeLessThanOrEqual(own);
  });

  it('control: a blend of zero — the relief cut off at the edge — is a step, and fails', () => {
    const own = steepest(block, NO_LAND_CLASS);
    const stepped = steepest(block, steppedHold(block.mask), inMargin);
    expect(stepped).toBeGreaterThan(own);
  });

  it('reaches as far as the relief can be tall: the hold is the relief’s own cap at the reach', () => {
    expect(RELIEF_SLOPE * LEVELLING_REACH_METRES).toBeGreaterThanOrEqual(RELIEF_MAX_METRES);
  });

  it('measures the distance to the town across a chunk’s edge, within the chamfer’s 8 %', () => {
    // The block's edge 40 m out sits in one 320 m chunk; points 100 m further
    // out cross into the next on the level fixture's side.
    const frame = drawnRoadFrame(block.profile, block.origin, 1_150);
    if (frame === undefined) throw new Error('no road frame');
    for (const out of [0, 20, 60, 120, 200]) {
      const lateral = BLOCK_FAR_METRES + out;
      const distance = builtUpDistance(
        block.mask,
        frame.x + frame.normalX * lateral,
        frame.z + frame.normalZ * lateral,
      );
      expect(distance).toBeGreaterThanOrEqual(Math.max(0, out - 5));
      expect(distance).toBeLessThanOrEqual(out * 1.08 + 5);
    }
  });
});

/** FNV-1a over a lent mesh's four arrays, as bytes. */
function digest(mesh: TerrainMesh): string {
  let hash = 0x81_1c_9d_c5;
  for (const array of [mesh.vertices, mesh.normals, mesh.colours, mesh.fields]) {
    const bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
    for (const byte of bytes) {
      hash ^= byte;
      hash = Math.imul(hash, 0x01_00_01_93) >>> 0;
    }
  }
  return hash.toString(16);
}

/** Every fixture in `route-fixtures-testing.ts`, at three odometer readings. */
function everyFixtureDigest(land: LandClassMask): string[] {
  const fixtures: readonly (readonly [string, RouteProfile])[] = [
    ['north', northRoute(3_000, () => 10)],
    ['hill', hillRoute()],
    ['valley', valleyRoute()],
    ['lake valley', lakeValleyRoute()],
    ['rolling', rollingRoute()],
    ['steady climb', steadyClimb()],
    ['circuit', circuitRoute(400)],
    ['hairpin', hairpinRoute(40)],
    ['planner', plannerRoute()],
  ];
  const out: string[] = [];
  for (const [name, profile] of fixtures) {
    const origin = corridorOrigin(profile);
    const seed = scatterSeed(profile);
    for (const odometer of [0, 650, 1_200]) {
      const corridor = roadCorridor(profile, origin, odometer);
      out.push(
        `${name} ${String(odometer)} ${digest(terrainCorridor(profile, origin, corridor, seed, land))}`,
      );
    }
  }
  return out;
}

describe('unchanged where nothing is mapped — #1547', () => {
  it('builds main’s ground to the bit with NO_LAND_CLASS, on every fixture', () => {
    // ⚠️ Taken on `main` at 515a2b5c, before a line of #1547: `landform.ts`
    // there, with this file's own fixtures and digest. A digest taken after
    // the change would describe it rather than guard against it. ⚠️ Except
    // five, re-taken by #2096, which tapers a fold back out on purpose: the
    // circuit's three (a fold at the seam between two-metre and grid rows) and
    // the planner's first two. That change moved no line of the levelling, and
    // every fixture without a fold is still main's digest from 515a2b5c. Four
    // of those five, all but the planner's first, were taken again by #4789,
    // which turns the row at that seam with the bend (`terrain.ts`
    // §`ribbonNormals`) and moves nothing where that row is on a straight.
    expect(everyFixtureDigest(NO_LAND_CLASS)).toStrictEqual(MAIN_DIGESTS);
  });

  it('builds the same with a mask that maps land but no built-up land', () => {
    const profile = northRoute(3_000, () => 10);
    const origin = corridorOrigin(profile);
    const wood: WorldCorridor = {
      routeId: 'levelling-wood',
      origin,
      covered: () => true,
      coveredBoxes: [{ minX: -2_000, maxX: 2_000, minZ: -2_000, maxZ: 5_000 }],
      landUse: [
        {
          layer: 'landuse',
          kind: 'wood',
          rings: [Float32Array.of(40, 900, 200, 900, 200, 1_300, 40, 1_300)],
        },
      ],
      buildings: [],
      paths: [],
      streets: [],
    };
    const mask = landClassMask(wood);
    expect(mask.bytes).toBeGreaterThan(0);
    expect(mask.levellingBytes).toBe(0);
    // ⚠️ #2658, #2659: the box covers the whole of every fixture, so an
    // invented lake or stream in it is not drawn — the map says where water
    // is there — and the frames that reach one lose its bed: the lake
    // valley's and the circuit's lakes at 1 200 m, the valley's stream at
    // 650 m and the rolling road's streams. Every other frame is still
    // main's, and those differ because their water went, asserted here.
    const waterDropped = new Set([
      'lake valley 1200',
      'circuit 1200',
      'valley 650',
      'rolling 0',
      'rolling 650',
      'rolling 1200',
    ]);
    const kept = (digests: readonly string[]): string[] =>
      digests.filter((entry) => !waterDropped.has(entry.split(' ').slice(0, -1).join(' ')));
    expect(kept(everyFixtureDigest(mask))).toStrictEqual(kept(MAIN_DIGESTS));
    for (const profile of [lakeValleyRoute(), circuitRoute(400)]) {
      const seed = scatterSeed(profile);
      expect(waterways(profile, seed, NO_LAND_CLASS).lakes.length).toBeGreaterThan(0);
      expect(waterways(profile, seed, mask).lakes).toEqual([]);
    }
    for (const profile of [valleyRoute(), rollingRoute()]) {
      const seed = scatterSeed(profile);
      expect(waterways(profile, seed, NO_LAND_CLASS).crossings.length).toBeGreaterThan(0);
      expect(waterways(profile, seed, mask).crossings).toEqual([]);
    }
  });
});

/** What the levelling may add to a build's heap growth. */
const LEVELLING_BYTES_PER_BUILD = 4 * 1024;
/** What a levelled build may cost against the same build with nothing mapped. */
const LEVELLING_COST_RATIO = 3;

/** Consecutive windows of one kind the settled reading is a mean of. */
const SETTLED_RUN = 5;

/**
 * #4577: the settled heap growth a build of one kind — the lowest mean of any
 * {@link SETTLED_RUN} consecutive windows, in the order they were taken.
 *
 * A window reads high for what else the process did inside it, and on a
 * loaded runner that is more than one window in ten: a merge-queue runner read
 * six levelled windows of ten at 436–440 KB a build and then four at 409 KB,
 * its unlevelled ones four at 450–544 KB and then six at 423 KB. Those are the
 * compiler's tiers arriving late (a cold build on the development machine
 * reads 810, 640, 499, 436 and then 423 KB, the less-optimised code
 * allocating more), and the two kinds reach the last tier at different times,
 * so a mean or a median of all ten compares one kind's earlier tier with the
 * other's later one. A late tier spoils the FIRST windows of a kind; five
 * consecutive windows past it are the code as it settles.
 *
 * An allocation the levelling makes on only some builds is spread THROUGH the
 * windows instead: one made every 50th build or more often falls in every run
 * of five windows of ten builds, so it is in whichever run is read, and it is
 * seen — #3118's every 50th still fails.
 *
 * ⚠️ What it assumes and gives up: the last tier arrives within the first
 * five windows of each kind. A later one on the levelled kind fails the case;
 * on the unlevelled kind it widens the limit by what that tier costs. An
 * allocation made less often than every 50th build may miss the run read.
 */
function settledBytesPerBuild(windows: readonly number[]): number {
  let lowest = Number.POSITIVE_INFINITY;
  for (let first = 0; first + SETTLED_RUN <= windows.length; first += 1) {
    const run = windows.slice(first, first + SETTLED_RUN);
    lowest = Math.min(lowest, run.reduce((sum, each) => sum + each, 0) / SETTLED_RUN);
  }
  return lowest;
}

/** #4577: whether levelled windows allocate no more a build than unlevelled ones. */
function allocatesNoMore(levelled: readonly number[], unlevelled: readonly number[]): boolean {
  return (
    settledBytesPerBuild(levelled) < settledBytesPerBuild(unlevelled) + LEVELLING_BYTES_PER_BUILD
  );
}

/**
 * #4577: whether a levelled build costs less than {@link LEVELLING_COST_RATIO}
 * times an unlevelled one, on the fastest window of each kind. A window is
 * only ever slowed — by a load, or by a tier the compiler has not yet
 * replaced — so the fastest is the build's own cost, and a cost the levelling
 * adds to every build is in every window, the fastest included.
 */
function costsLittle(levelled: readonly number[], unlevelled: readonly number[]): boolean {
  return Math.min(...levelled) < Math.min(...unlevelled) * LEVELLING_COST_RATIO;
}

describe('the levelling gate reads past a window spoiled by the runner — #4577', () => {
  // The merge-queue windows #4577 recorded, in bytes a build, in the order
  // they were taken.
  const RECORDED_LEVELLED = [
    440_101, 439_394, 439_446, 558_444, 629_644, 436_446, 409_138, 409_169, 409_434, 409_055,
  ];
  const RECORDED_UNLEVELLED = [
    450_134, 450_202, 450_144, 544_275, 423_604, 424_674, 423_624, 423_606, 423_538, 423_526,
  ];

  it('passes the recorded windows that a trimmed mean failed on', () => {
    // The trimmed mean of all ten read 442696 against 437787: these are the
    // windows the issue failed on.
    const trimmed = (values: readonly number[]): number => {
      const kept = [...values].sort((a, b) => a - b).slice(1, -1);
      return kept.reduce((sum, each) => sum + each, 0) / kept.length;
    };
    expect(trimmed(RECORDED_LEVELLED)).toBeGreaterThan(
      trimmed(RECORDED_UNLEVELLED) + LEVELLING_BYTES_PER_BUILD,
    );
    expect(allocatesNoMore(RECORDED_LEVELLED, RECORDED_UNLEVELLED)).toBe(true);
  });

  it('fails windows where the levelling allocates on only some builds', () => {
    // Every 20th levelled build: the windows take turns, 411 and 459 KB a
    // build (the every-20th run #4577's review read). No run of five windows
    // is free of it.
    const settledLevelled = Array.from({ length: 10 }, (_, at) =>
      at % 2 === 0 ? 411_000 : 459_000,
    );
    const settledUnlevelled = Array.from({ length: 10 }, () => 425_600);
    expect(allocatesNoMore(settledLevelled, settledUnlevelled)).toBe(false);
    // Every 50th, after a late tier spoiled the first windows: one window in
    // five carries 1.2 MB, 120 KB a build.
    const late = RECORDED_LEVELLED.map((each, at) => (at % 5 === 2 ? each + 120_000 : each));
    expect(allocatesNoMore(late, RECORDED_UNLEVELLED)).toBe(false);
  });

  it('fails the same windows when the levelling allocates in every one of them', () => {
    // An array of 2,600 doubles a build: what the levelled kind already
    // allocates less than the unlevelled one (about 14 KB), and then the limit.
    const extra = 2_600 * 8;
    const allocating = RECORDED_LEVELLED.map((each) => each + extra);
    expect(allocatesNoMore(allocating, RECORDED_UNLEVELLED)).toBe(false);
    // One window reading low does not hide it.
    expect(allocatesNoMore([300_000, ...allocating.slice(1)], RECORDED_UNLEVELLED)).toBe(false);
  });

  // The windows of the time case's #4577 comment, in ms a build: the levelled
  // code was still on an earlier tier in all four.
  const RECORDED_SLOW_LEVELLED = [0.74, 0.649, 0.679, 0.739];
  const RECORDED_SLOW_UNLEVELLED = [0.44, 0.23, 0.41, 0.21];

  it('passes the recorded slow windows once a settled window of each kind follows', () => {
    // Four windows saw no settled levelled build, and the bound is not
    // loosened to pass them: they still fail alone. Followed by settled
    // windows — these two of each are development-machine readings, not CI
    // ones — they pass.
    expect(costsLittle(RECORDED_SLOW_LEVELLED, RECORDED_SLOW_UNLEVELLED)).toBe(false);
    expect(
      costsLittle(
        [...RECORDED_SLOW_LEVELLED, 0.29, 0.31],
        [...RECORDED_SLOW_UNLEVELLED, 0.19, 0.2],
      ),
    ).toBe(true);
  });

  it('fails when every levelled window costs more than the bound', () => {
    const unlevelled = [...RECORDED_SLOW_UNLEVELLED, 0.19, 0.2];
    const levelled = [...RECORDED_SLOW_LEVELLED, 0.6, 0.62];
    expect(costsLittle(levelled, unlevelled)).toBe(false);
  });
});

describe('allocation-free per build, and within its time — #1547, #469', () => {
  // The 50 km fixture the issue's budget is stated on, with a town beside the
  // road where the frames are built.
  const block = blockBeside(
    northRoute(50_000, () => 10),
    900,
    1_300,
  );
  const corridors = [700, 800, 900, 1_000].map((odometer) =>
    roadCorridor(block.profile, block.origin, odometer),
  );
  const builds = (land: LandClassMask, count: number): number => {
    const started = performance.now();
    for (let index = 0; index < count; index += 1) {
      const corridor = corridors[index % corridors.length] as RoadCorridor;
      terrainCorridor(block.profile, block.origin, corridor, block.seed, land);
    }
    return (performance.now() - started) / count;
  };
  /**
   * Builds in a measured window: about 2 MB of a build's own garbage, so that
   * a window a collection does not fall in is the usual one.
   */
  const BUILDS_A_WINDOW = 10;
  /**
   * #4577: heap growth a build over a window, the heap and the memory outside
   * it, or `undefined` if a collection fell in it or memory outside the heap
   * was released in it.
   *
   * A typed array longer than a few elements keeps its elements outside V8's
   * heap, so a `Float64Array` of 3,000 made a build read as nothing on the
   * heap alone. That memory is released by a sweeper running after a
   * collection, in a window no collection is reported in: one read 250 KB a
   * build against 459 with a typed array made every 12th build. A window it
   * fell in reads low, as a window a collection fell in does, and is not kept
   * either.
   */
  const heapPerBuild = (land: LandClassMask): number | undefined => {
    const profiler = new GCProfiler();
    profiler.start();
    const before = getHeapStatistics();
    builds(land, BUILDS_A_WINDOW);
    const after = getHeapStatistics();
    const collected = profiler.stop().statistics.length > 0;
    if (collected || after.external_memory < before.external_memory) return undefined;
    const grew =
      after.used_heap_size + after.external_memory - before.used_heap_size - before.external_memory;
    return grew / BUILDS_A_WINDOW;
  };
  /** Windows of each kind the settled reading is taken over. */
  const WINDOWS = 10;
  /** Windows tried for them, the two kinds in turn; a window {@link heapPerBuild} does not read is not kept. */
  const ATTEMPTS = 80;

  it('allocates no more a build with the town levelled than with nothing mapped', () => {
    // ⚠️ A build allocates already — about 220 KB of small objects, measured
    // on main — and that is not this issue's. What #1547 may not do is add to
    // it: one distance read a vertex, into the lent arrays, and nothing kept.
    builds(NO_LAND_CLASS, 300);
    builds(block.mask, 300);
    // #3118: held over ten windows of each, the two kinds taken in turn. A
    // single window reads whatever else the process did inside it: a
    // compiler's one-off made CI read 453 KB a build against 285 KB, and 494
    // against 450, with nothing changed. A window a collection fell in is not
    // kept: what a collection frees reads as the heap shrinking, which could
    // hide an allocation. No window is measured again for reading high: that
    // would stop at the first clean one, and a recurring allocation has clean
    // windows.
    // #4577: read as the lowest mean of five consecutive windows of each kind
    // (`settledBytesPerBuild`, which says what it assumes and gives up), not
    // the trimmed mean of all ten: a late tier spoiled six windows of ten.
    // Since external memory is counted, a window with no collection could
    // also read low for an array's store the sweeper released after an
    // earlier one; none has been seen (the windows of a kind agree to about
    // 1 KB), and one such window counts at a fifth in the run read.
    const unlevelled: number[] = [];
    const levelled: number[] = [];
    for (
      let attempt = 0;
      attempt < ATTEMPTS && (unlevelled.length < WINDOWS || levelled.length < WINDOWS);
      attempt += 1
    ) {
      const [land, kept] = attempt % 2 === 0 ? [NO_LAND_CLASS, unlevelled] : [block.mask, levelled];
      const grew = heapPerBuild(land);
      if (grew !== undefined && kept.length < WINDOWS) kept.push(grew);
    }
    const list = (windows: readonly number[]): string =>
      windows.map((each) => `${Math.round(each)} B`).join(', ');
    const read = `levelled ${list(levelled)}; unlevelled ${list(unlevelled)}`;
    expect(
      Math.min(levelled.length, unlevelled.length),
      `a collection fell in too many windows: ${read}`,
    ).toBe(WINDOWS);
    const settled = `settled ${Math.round(settledBytesPerBuild(levelled))} B against ${Math.round(settledBytesPerBuild(unlevelled))} B`;
    expect(allocatesNoMore(levelled, unlevelled), `${read}: ${settled}`).toBe(true);
  });

  it('lends the same four arrays with the town levelled', () => {
    const first = terrainCorridor(
      block.profile,
      block.origin,
      corridors[0] as RoadCorridor,
      block.seed,
      block.mask,
    );
    const vertices = first.vertices;
    const second = terrainCorridor(
      block.profile,
      block.origin,
      corridors[1] as RoadCorridor,
      block.seed,
      block.mask,
    );
    expect(second.vertices).toBe(vertices);
  });

  describe('the time of a build', () => {
    // #4701: 600 builds of each kind before any is timed, here and not in the
    // case, which had run past its 5 s under coverage on the nightly run. The
    // case times 300 more of each, so its last windows are the 900th builds of
    // their kind, as they were when it warmed up on 300 and timed 600.
    beforeAll(() => {
      for (let turn = 0; turn < 4; turn += 1) {
        builds(block.mask, 150);
        builds(NO_LAND_CLASS, 150);
      }
    });

    it('costs little against the 0.3 ms a build the issue allows, on the 50 km fixture', () => {
      // Relative to the same build with nothing mapped, as `land-class.test.ts`
      // times its own: coverage instrumentation slows both alike, so this holds
      // under coverage too. Measured at 0.16 against 0.12 ms in Node on the
      // development machine.
      // #4189: held on the CPU time this thread spent building, not the wall
      // clock. A loaded merge-queue runner read 1.67 against 0.53 ms a build on
      // the wall clock, 3.2 times, where the build itself costs about 1.3 times:
      // the wall clock counts the time the worker waited for a core, and the
      // two kinds were timed as two blocks, one after the other, which a load
      // can fall on unevenly. The thread's own CPU time does not count the
      // waiting, and the kinds are taken in turn so that what the load does to
      // a core's speed falls on both alike. The fastest window of each kind is
      // the build's own cost; the bound stays three times.
      // #4577: four windows a kind were too few. A loaded runner read all four
      // levelled windows at 0.65–0.74 ms with the unlevelled ones at 0.21–0.44:
      // the levelled code was still on an earlier tier of the compiler in every
      // one. Twelve shorter windows a kind, the kind taken first alternating,
      // give the last tier windows of its own to be read in (`costsLittle`).
      const cpuPerBuild = (land: LandClassMask, count: number): number => {
        const before = process.threadCpuUsage();
        builds(land, count);
        const spent = process.threadCpuUsage(before);
        return (spent.user + spent.system) / 1_000 / count;
      };
      const levelled: number[] = [];
      const unlevelled: number[] = [];
      for (let window = 0; window < 12; window += 1) {
        if (window % 2 === 0) levelled.push(cpuPerBuild(block.mask, 25));
        unlevelled.push(cpuPerBuild(NO_LAND_CLASS, 25));
        if (window % 2 === 1) levelled.push(cpuPerBuild(block.mask, 25));
      }
      const read = (windows: readonly number[]): string =>
        windows.map((each) => `${each.toFixed(3)} ms`).join(', ');
      expect(
        costsLittle(levelled, unlevelled),
        `levelled ${read(levelled)}; unlevelled ${read(unlevelled)}`,
      ).toBe(true);
    });
  });
});

describe('the road is not the ground — #1547', () => {
  it('builds the same road, and reads the same grades, with the levelling on and off', () => {
    // The ground is built FROM the corridor and writes nothing back to it or
    // to the profile; `trainer-wiring.test.tsx` holds the grades a trainer is
    // sent to the same, through `GameView`.
    const block = blockBeside(steadyClimb(), 1_000, 1_300);
    const corridor = roadCorridor(block.profile, block.origin, 1_000);
    const before = JSON.stringify(corridor.centre);
    terrainCorridor(block.profile, block.origin, corridor, block.seed, block.mask);
    expect(JSON.stringify(corridor.centre)).toBe(before);
  });
});

describe('water is not raised — #1547', () => {
  it('still cuts a stream’s bed through a mapped town on the valley fixture', () => {
    const profile = valleyRoute();
    const crossing = waterways(profile, scatterSeed(profile), NO_LAND_CLASS).crossings[0]?.distance;
    if (crossing === undefined) throw new Error('the valley fixture has no stream');
    // #2659: where the map was read the invented stream is not drawn, so the
    // map carries the stream itself, across the road at the valley floor.
    const [x0, z0] = besideAt(profile, crossing, -300);
    const [x1, z1] = besideAt(profile, crossing, 300);
    const block = blockBeside(profile, crossing - 120, crossing + 120, BLOCK_NEAR_METRES, [
      { kind: 'stream', line: Float32Array.of(x0, z0, x1, z1) },
    ]);
    const ways = waterways(profile, block.seed, block.mask);
    expect(Math.abs((ways.crossings[0]?.distance ?? 0) - crossing)).toBeLessThan(2);
    let cut = 0;
    let checked = 0;
    for (const odometer of [crossing - 200, crossing - 60]) {
      const corridor = roadCorridor(profile, block.origin, odometer);
      const mesh = terrainCorridor(profile, block.origin, corridor, block.seed, block.mask);
      for (let row = 0; row < mesh.rows; row += 1) {
        const point = corridor.centre[row];
        if (point === undefined || !waterNearRoute(ways, profile, point.distance)) continue;
        for (let column = 0; column < COLUMNS; column += 1) {
          const [x, height, z] = vertex(mesh, row, 0, column);
          if (block.mask.classAt(x as number, z as number) !== 'built-up') continue;
          // The lateral the vertex stands at: its distance from the centreline.
          const lateral = Math.hypot((x as number) - point.x, (z as number) - point.z);
          const { ceiling } = waterShaping(
            ways,
            profile,
            block.origin,
            point.distance,
            lateral,
            point.y,
          );
          checked += 1;
          expect(height as number).toBeLessThanOrEqual(ceiling + 1e-3);
          if (ceiling < point.y - VERGE_DROP_METRES - 0.5) cut += 1;
        }
      }
    }
    // Non-vacuity: the stream does run through the town, below the level it is held to.
    expect(checked).toBeGreaterThan(20);
    expect(cut).toBeGreaterThan(0);
  });
});

/** @see 'builds main’s ground to the bit with NO_LAND_CLASS, on every fixture' */
const MAIN_DIGESTS: readonly string[] = [
  'north 0 abac8513',
  'north 650 f6854389',
  'north 1200 c2f07fbf',
  'hill 0 fca0a47',
  'hill 650 4559957a',
  'hill 1200 d2d5e159',
  'valley 0 9ae048f3',
  'valley 650 3f64931e',
  'valley 1200 b629a4b0',
  'lake valley 0 d324659c',
  'lake valley 650 9ff33873',
  'lake valley 1200 592f4fb1',
  'rolling 0 22687d30',
  'rolling 650 dfe4c9a1',
  'rolling 1200 e9122085',
  'steady climb 0 8cfac12c',
  'steady climb 650 248e737d',
  'steady climb 1200 1627e29d',
  'circuit 0 2c3002af',
  'circuit 650 665a2bc9',
  'circuit 1200 9f93644b',
  'hairpin 0 e8d96393',
  'hairpin 650 9a0efc7',
  'hairpin 1200 e55a5825',
  'planner 0 98afcae4',
  'planner 650 d9df1c62',
  'planner 1200 490487f8',
];
