// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **A road ridden twice, and the passes `landform.ts` makes over it** — #2205,
 * from the review of #2201.
 *
 * Three things the landform's own suites left unpinned:
 *
 * - `fannedPairs` read a turning point's rows as a fan. `retracedGround`
 *   copies a cap row's left side from its anchor whole, and sinks a row to
 *   one point, so two such rows share every column of a side, the outermost
 *   included, which was the whole of the fan test. Scenery came out the same,
 *   but every item was then asked of those pairs' triangles too.
 * - The order of `closeFans` and `retracedGround`, which no drawn ground can
 *   tell apart while no fan reaches a taken row.
 * - `clearReach`'s contract on a taken pass, which no corridor the module
 *   builds can tell apart (`landform.ts` §`clearReach` says why).
 */

import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { BARE_SURFACES, landClassMask, NO_LAND_CLASS, type LandClassMask } from './land-class';
import {
  ROAD_CLEARANCE_METRES,
  TERRAIN_COLUMN_OFFSETS,
  clearReach,
  fannedPairs,
  terrainCorridor,
} from './landform';
import {
  crossingRoute,
  hairpinRoute,
  headedRoute,
  outAndBackRoute,
  reversalRoute,
  sampledCornerRoute,
} from './route-fixtures-testing';
import { scatterSeed } from './scatter';
import {
  corridorOrigin,
  ribbonNormals,
  roadCorridor,
  type CorridorPoint,
  type RoadCorridor,
} from './terrain';
import type { WorldCorridor } from './world-data/corridor';
import type { RouteProfile } from '@onyourleft/domain';
import type { LandUseFeature } from '@onyourleft/map-features';

function frameAt(profile: RouteProfile, odometer: number, land: LandClassMask = NO_LAND_CLASS) {
  const corridor: RoadCorridor = roadCorridor(profile, corridorOrigin(profile), odometer);
  return terrainCorridor(profile, corridorOrigin(profile), corridor, scatterSeed(profile), land);
}

/** Every half metre from 40 m before an out-and-back's turn to 30 m after it — #3254. */
const NEAR_THE_TURN = Array.from({ length: 141 }, (_, step) => -40 + step / 2);

const flaggedIn = (flags: Uint8Array): number[] =>
  [...flags].flatMap((flag, row) => (flag === 1 ? [row] : []));

describe('fannedPairs flags a fan, and nothing at a turning point — #2205', () => {
  it.each([0, 1, 2])(
    'flags no pair on an out-and-back turning back %d m over, where no bend is sharp enough to fan',
    (lane) => {
      const route = outAndBackRoute({ offset: lane });
      const turn = route.totalDistance / 2;
      // ⚠️ #3254: on every frame from 40 m before the turn to 30 m after it,
      // half a metre apart, not at seven odometers. Until the corridor's
      // points near a turn were placed from its tip (`terrain.ts`
      // §`steadiedAtTurns`) they slid with the rider, and the way back 2 m
      // over closed a fan at its tip on 31 of these 141 frames, one or two at
      // a time, and on none of the seven odometers this read before.
      for (const offset of [-200, -60, ...NEAR_THE_TURN]) {
        // Before #2205: nine rows a frame, the turning point's cap and the
        // sunk rows beside it.
        expect(
          flaggedIn(fannedPairs(frameAt(route, turn + offset))),
          `${String(offset)} m`,
        ).toEqual([]);
      }
    },
  );

  it.each([3, 4])(
    'flags the fan turning back %d m over on every frame near the turn, and holds it still — #4594',
    (lane) => {
      // ⚠️ #4594: this read the way back 1 m over, which closed a fan at its
      // tip on 36 frames in a row, 27 m to 9.5 m before the turn, while the
      // frame laid it onto the way out (`terrain.ts` §`towardTheRidersPass`).
      // That fan was the moved points' hook read across their own normals;
      // laid across the route's (§`corridorNormals`) it is not there, and the
      // 1 m return is with the 0 and 2 m above. The returns 3 and 4 m over do
      // fan at the turn, and before #4594 the 4 m one let go of it on a few of
      // these frames. This case guards #4594; #3254's guard
      // (`terrain.ts` §`steadiedAtTurns`) is "flags no pair" above, which
      // goes red without it on the 1 and 2 m returns.
      const route = outAndBackRoute({ offset: lane });
      const turn = route.totalDistance / 2;
      const unflagged = NEAR_THE_TURN.filter(
        (offset) => flaggedIn(fannedPairs(frameAt(route, turn + offset))).length === 0,
      );
      expect(unflagged).toEqual([]);
    },
  );

  it('still flags a fan: the apex of a 145° bend sampled every 10 m (#2149)', () => {
    // The control: a test that only ever saw no fans would pass with every
    // pair dropped.
    const route = sampledCornerRoute(145, 'right', 6, 0);
    for (const odometer of [1_400, 1_450, 1_490]) {
      expect(flaggedIn(fannedPairs(frameAt(route, odometer))).length).toBeGreaterThan(0);
    }
  });
});

describe('fannedPairs flags the pair the join moved, and no ordinary one however far out — #4703', () => {
  /** How far `side`'s outermost column of the last row stands off the line of its first two, in metres. */
  const offItsLine = (vertices: Float32Array, rows: number, side: number): number => {
    const columns = TERRAIN_COLUMN_OFFSETS.length;
    const edge = ((rows - 1) * 2 + side) * columns * 3;
    const outermost = edge + (columns - 1) * 3;
    const x = vertices[edge] as number;
    const z = vertices[edge + 2] as number;
    const nx = (vertices[edge + 3] as number) - x;
    const nz = (vertices[edge + 5] as number) - z;
    return (
      Math.abs(
        ((vertices[outermost] as number) - x) * nz - ((vertices[outermost + 2] as number) - z) * nx,
      ) / Math.hypot(nx, nz)
    );
  };

  it.each([33, 70, 123, 200, 301])(
    'flags nothing on a straight road %d° east of north, 20, 30, 45 and 60 km from its start',
    (heading) => {
      // ⚠️ Far from the origin and not due north. The join was once read back
      // off the last row's Float32 vertices, by how far its outermost column
      // stood off the line of its first two, 0.6 m apart and followed 420 m
      // out: past 20 km the rounding alone was more than the half metre that
      // was allowed, the last pair was flagged on most frames, and a reading
      // of the ground cost twice as much a point (160 ns against 82, 30 km
      // out at 33°). Due north the rounding falls along the line, which is
      // the road most fixtures are.
      const route = headedRoute(61_000, () => 6.6, heading);
      for (const from of [20_000, 30_000, 45_000, 60_000]) {
        const flagged: number[] = [];
        for (let frame = 0; frame < 40; frame += 1) {
          const mesh = frameAt(route, from + frame * 10);
          expect(mesh.joined).toBeUndefined();
          if (fannedPairs(mesh).includes(1)) flagged.push(from + frame * 10);
        }
        expect(flagged, `${String(from / 1_000)} km`).toEqual([]);
      }
    },
  );

  it.each([
    ['172° to the right', reversalRoute(172, 'right')],
    ['172° to the left', reversalRoute(172, 'left')],
    ['163° to the right', reversalRoute(163, 'right')],
    ['156° to the left', reversalRoute(156, 'left')],
    ['151° to the left', reversalRoute(151, 'left')],
  ] as const)(
    'flags the corridor’s last pair on every frame the join moved its last row, and on no other: a turn of %s',
    (_name, route) => {
      // The fixture is 1 km from the origin, where a Float32 position is good
      // to a tenth of a millimetre, so here the vertices can say which frames
      // the join moved: it moves the outermost column 5 m and more off the
      // row's line (measured, 151° to 177°), and an unmoved row's is within
      // 4 cm of it.
      const turn = route.totalDistance / 2;
      let moved = 0;
      let unmoved = 0;
      for (let from = -300; from <= 100; from += 2) {
        const mesh = frameAt(route, turn + from);
        const off = Math.max(
          offItsLine(mesh.vertices, mesh.rows, 0),
          offItsLine(mesh.vertices, mesh.rows, 1),
        );
        const flags = fannedPairs(mesh);
        if (off > 0.5) {
          moved += 1;
          expect(flags[mesh.rows - 2], `${String(from)} m`).toBe(1);
          expect(mesh.joined, `${String(from)} m`).toBe(true);
        } else {
          unmoved += 1;
          expect(mesh.joined, `${String(from)} m`).toBeUndefined();
        }
      }
      // Non-vacuity: both kinds of frame.
      expect(moved).toBeGreaterThan(20);
      expect(unmoved).toBeGreaterThan(20);
    },
  );
});

describe('the far end laid along another leg’s edge stands on the bare ground mapped where it lies — #4703, #2700', () => {
  it('reads each moved vertex’s surface where the join put it, on a mask of sand and rock in strips', () => {
    const route = reversalRoute(172, 'right');
    const turn = route.totalDistance / 2;
    const columns = TERRAIN_COLUMN_OFFSETS.length;
    // Strips 30 m wide across the whole fixture, sand and rock by turns, so a
    // vertex moved tens of metres stands on another strip as often as not.
    const strips: LandUseFeature[] = [];
    const box = { minX: -3_000, maxX: 3_000, minZ: -3_000, maxZ: 3_000 };
    for (let x = box.minX, strip = 0; x < box.maxX; x += 30, strip += 1) {
      strips.push({
        layer: 'landuse',
        kind: strip % 2 === 0 ? 'beach' : 'bare_rock',
        rings: [Float32Array.of(x, box.minZ, x + 30, box.minZ, x + 30, box.maxZ, x, box.maxZ)],
      });
    }
    const world: WorldCorridor = {
      routeId: 'landform-passes-fixture',
      origin: { latitude: 51.5, longitude: -0.12, elevation: 0 },
      covered: (x, z) => x >= box.minX && x < box.maxX && z >= box.minZ && z < box.maxZ,
      coveredBoxes: [box],
      landUse: strips,
      buildings: [],
      paths: [],
      streets: [],
    };
    const land = landClassMask(world);
    const byteOf = (x: number, z: number): number => {
      const surface = land.bareSurfaceAt(x, z);
      return surface === undefined ? 0 : BARE_SURFACES.indexOf(surface) + 1;
    };
    let joined = 0;
    const seen = new Set<number>();
    const wrong: string[] = [];
    for (let from = -300; from <= -200; from += 10) {
      const mesh = frameAt(route, turn + from, land);
      if (mesh.joined !== true) continue;
      joined += 1;
      // The join moves columns 2 and out of one side of the last row; the
      // other side's stand where they were read.
      for (let side = 0; side < 2; side += 1) {
        for (let column = 2; column < columns; column += 1) {
          const at = ((mesh.rows - 1) * 2 + side) * columns + column;
          const byte = mesh.surfaces[at] as number;
          seen.add(byte);
          const here = byteOf(mesh.vertices[at * 3] as number, mesh.vertices[at * 3 + 2] as number);
          if (byte !== here) {
            wrong.push(`${String(from)} m, side ${String(side)}, column ${String(column)}`);
          }
        }
      }
    }
    expect(wrong).toEqual([]);
    // Non-vacuity: joined frames, and both surfaces under the row.
    expect(joined).toBeGreaterThan(5);
    expect(seen.has(BARE_SURFACES.indexOf('sand') + 1)).toBe(true);
    expect(seen.has(BARE_SURFACES.indexOf('stone') + 1)).toBe(true);
  });
});

describe('the passes’ order — #2205', () => {
  // `terrainCorridor` runs on import of nothing it can be asked about, and
  // both orders draw the same ground while no fan reaches a taken row, so
  // this reads the order where it is written, as `retired-hosted-key-main`
  // reads `main.tsx`.
  const source = readFileSync(new URL('./landform.ts', import.meta.url), 'utf8');
  const body = source.slice(source.indexOf('export function terrainCorridor('));
  const call = (name: string): number => body.search(new RegExp(`^\\s+${name}\\(`, 'm'));

  it('closes the fans before the ground of a taken row is written, so the taken row’s is last', () => {
    expect(call('closeFans')).toBeGreaterThan(0);
    expect(call('retracedGround')).toBeGreaterThan(call('closeFans'));
  });

  it('hands `clearReach` the rows another pass takes', () => {
    const from = body.indexOf('const reach = clearReach(');
    const call = body.slice(from, body.indexOf(');', body.indexOf('lent.folds', from)) + 2);
    // Its last argument, after the reach it tightens.
    // #4594: and, after them, the stretches that are no road in a frame whose
    // far pass was moved (§`stepsOffTheRoad`).
    // #4703: and, after those, what a frame that holds two passes asks for
    // (§`vergeShare`, §`joinFarEnd`, §`roadCrossings`).
    expect(call.replace(/\s+/g, ' ')).toMatch(
      /\), retraced, stepsOffTheRoad\(corridor\), corridor\.unmoved !== undefined, endsOnRoad, corridor\.retraced\.includes\(1\), \);$/,
    );
    // And only a frame that holds two passes of one road asks for a square
    // end: every other frame's ground is built as it was.
    expect(body.replace(/\s+/g, ' ')).toMatch(
      /const endsOnRoad = rows > 2 && corridor\.retraced\.includes\(1\) && /,
    );
    expect(body).toMatch(/const retraced = lent\.roles;/);
  });
});

describe('a road with no turnaround keeps its ground clear of the corridor’s end — #4703', () => {
  it.each([
    // From where the corridor's end first comes round beside the way in.
    ['a hairpin to the left', hairpinRoute(8, 'left'), 70, 180],
    ['a road that crosses itself', crossingRoute(), 10, 90],
  ] as const)(
    'keeps the ground a whole clearance off the corridor’s last point, the road going on from it: %s',
    (_name, route, from, to) => {
      // Only a frame that holds two passes of one road ends its corridor's
      // road square (`landform.ts` §`terrainCorridor`, `endsOnRoad`). On any
      // other, ground let past that end stands on the road there, 1 m from
      // its centreline on this hairpin and 2 cm at this crossing.
      const columns = TERRAIN_COLUMN_OFFSETS.length;
      const onTheRoad: string[] = [];
      let nearest = Number.POSITIVE_INFINITY;
      for (let odometer = from; odometer <= to; odometer += 10) {
        const { centre, retraced } = roadCorridor(route, corridorOrigin(route), odometer);
        expect(retraced.includes(1)).toBe(false);
        const { vertices } = frameAt(route, odometer);
        const end = centre[centre.length - 1] as CorridorPoint;
        centre.forEach((point, row) => {
          // The end's own rows, whose verge stands beside it.
          if (end.along - point.along < 20) return;
          for (let vertex = row * 2 * columns; vertex < (row + 1) * 2 * columns; vertex += 1) {
            const gap = Math.hypot(
              (vertices[vertex * 3] as number) - end.x,
              (vertices[vertex * 3 + 2] as number) - end.z,
            );
            nearest = Math.min(nearest, gap);
            if (gap < ROAD_CLEARANCE_METRES - 1e-3) {
              onTheRoad.push(`${String(odometer)} m: row ${String(row)}, ${gap.toFixed(2)} m`);
            }
          }
        });
      }
      expect(onTheRoad).toEqual([]);
      // Non-vacuity: other rows' ground does come up to the end.
      expect(nearest).toBeLessThan(8);
    },
  );
});

describe('the ground beside a pass whose road is not drawn — #4594', () => {
  it('leaves it to that pass’s own ground in a frame with nothing moved', () => {
    // ⚠️ `landform.ts` §`stepsOffTheRoad` has `clearReach` pass over the
    // stretches of a pass whose road is not drawn ONLY where the frame moved
    // a point. A return 5 m over lies alongside the way out, its road not
    // drawn but its ground kept (§`retracedRoles`), and 300 m to 200 m before
    // the turn nothing is moved. Passed over there too, the way out's side
    // facing it ran 38 m to 342 m out over that pass's own ground, two sheets
    // of ground one on the other; stopped short of it, as on `main`, it ends
    // at its verge.
    const route = outAndBackRoute({ offset: 5 });
    const turn = route.totalDistance / 2;
    const columns = TERRAIN_COLUMN_OFFSETS.length;
    let alongside = 0;
    // ⚠️ #4649: collected here and asserted once below. An `expect` for every
    // row and triangle was 370 648 of them, nearly all of the case's time,
    // and ran it past the 5 s limit on a CI runner.
    const underDrawnGround: string[] = [];
    for (const offset of [-290, -270, -250, -230, -210]) {
      const corridor = roadCorridor(route, corridorOrigin(route), turn + offset);
      // Non-vacuity: a frame with nothing moved.
      expect(corridor.unmoved, `${String(offset)} m`).toBeUndefined();
      const ground = terrainCorridor(
        route,
        corridorOrigin(route),
        corridor,
        scatterSeed(route),
        NO_LAND_CLASS,
      );
      const { vertices, indices } = ground;
      const rowOf = (vertex: number): number => Math.floor(vertex / (2 * columns));
      // The drawn rows' triangles, in plan.
      const drawn: number[][] = [];
      for (let at = 0; at + 2 < indices.length; at += 3) {
        const corners = [indices[at], indices[at + 1], indices[at + 2]] as number[];
        if (corners.some((vertex) => corridor.retraced[rowOf(vertex)] === 1)) continue;
        drawn.push(
          corners.flatMap((vertex) => [
            vertices[vertex * 3] as number,
            vertices[vertex * 3 + 2] as number,
          ]),
        );
      }
      corridor.centre.forEach((point, row) => {
        // A row whose road is not drawn and whose ground is its own, at its
        // road's height rather than sunk (§`retracedGround`).
        if (corridor.retraced[row] !== 1) return;
        const edge = row * 2 * columns * 3;
        if (!(Math.abs((vertices[edge + 1] as number) - point.y) < 5)) return;
        alongside += 1;
        for (const [ax, az, bx, bz, cx, cz] of drawn as [
          number,
          number,
          number,
          number,
          number,
          number,
        ][]) {
          const area = (bx - ax) * (cz - az) - (cx - ax) * (bz - az);
          if (area === 0) continue;
          const u = ((bx - point.x) * (cz - point.z) - (cx - point.x) * (bz - point.z)) / area;
          const v = ((cx - point.x) * (az - point.z) - (ax - point.x) * (cz - point.z)) / area;
          if (u > 1e-6 && v > 1e-6 && 1 - u - v > 1e-6) {
            underDrawnGround.push(`${String(offset)} m: row ${String(row)}`);
            break;
          }
        }
      });
    }
    expect(underDrawnGround).toEqual([]);
    // Non-vacuity: the pass alongside is there, its ground kept.
    expect(alongside).toBeGreaterThan(20);
  });
});

describe('clearReach stops no side short of a taken pass — #2205, #1996', () => {
  /**
   * 80 m north, then back south 6 m over: a second pass close enough that the
   * first's ground at 8 m (column 2) lies 2 m from its road, inside
   * {@link ROAD_CLEARANCE_METRES}.
   */
  function twoPasses(): CorridorPoint[] {
    const points: CorridorPoint[] = [];
    for (let row = 0; row < 40; row += 1) {
      points.push({ x: 0, y: 0, z: row * 2, distance: row * 2, along: row * 2 });
    }
    for (let row = 0; row < 40; row += 1) {
      const along = 80 + 6 + row * 2;
      points.push({ x: -6, y: 0, z: 78 - row * 2, distance: along, along });
    }
    return points;
  }

  const unbounded = (rows: number): Float64Array =>
    new Float64Array(rows * 2).fill(Number.POSITIVE_INFINITY);

  it('keeps the first pass’s full reach where the second is taken', () => {
    const centre = twoPasses();
    const roles = new Uint8Array(centre.length);
    // The second pass is taken: `landform.ts`' `SUNK` is 1.
    roles.fill(1, 40);
    const reach = clearReach(centre, ribbonNormals(centre), unbounded(centre.length), roles);
    for (let row = 5; row < 35; row += 1) {
      expect(reach[row * 2], `row ${String(row)}, the side facing the second pass`).toBe(
        Number.POSITIVE_INFINITY,
      );
      expect(reach[row * 2 + 1], `row ${String(row)}, the other side`).toBe(
        Number.POSITIVE_INFINITY,
      );
    }
  });

  it('stops a side short of a road that runs between two of its columns — #4703', () => {
    // Half-way between the last two columns before 100 m or more apart, so
    // neither of them stands within the clearance of the road.
    const gap = TERRAIN_COLUMN_OFFSETS.findIndex(
      (offset, column) => offset - (TERRAIN_COLUMN_OFFSETS[column - 1] ?? offset) >= 40,
    );
    const inner = TERRAIN_COLUMN_OFFSETS[gap - 1] as number;
    const over = (inner + (TERRAIN_COLUMN_OFFSETS[gap] as number)) / 2;
    const centre = twoPasses().map((point) => (point.x === 0 ? point : { ...point, x: -over }));
    const ask = (two: boolean): number =>
      clearReach(
        centre,
        ribbonNormals(centre),
        unbounded(centre.length),
        new Uint8Array(centre.length),
        undefined,
        false,
        false,
        two,
      )[20 * 2] as number;
    // To the verge of the road it meets, and not to the column before it.
    expect(ask(true)).toBeLessThanOrEqual(over - ROAD_CLEARANCE_METRES);
    expect(ask(true)).toBeGreaterThan(over - ROAD_CLEARANCE_METRES - 1);
    // A frame with one pass is not asked, and is built as it was.
    expect(ask(false)).toBe(Number.POSITIVE_INFINITY);
  });

  it('the control: the same second pass, kept, does stop the side that faces it', () => {
    // So the geometry above is one where a drawn road would cut: the test
    // above is about the taken role, not about a road too far away to count.
    const centre = twoPasses();
    const reach = clearReach(
      centre,
      ribbonNormals(centre),
      unbounded(centre.length),
      new Uint8Array(centre.length),
    );
    const facing = reach[20 * 2] as number;
    expect(facing).toBeLessThan(TERRAIN_COLUMN_OFFSETS[2] as number);
    expect(facing).toBeGreaterThanOrEqual(TERRAIN_COLUMN_OFFSETS[1] as number);
    expect(6 - (TERRAIN_COLUMN_OFFSETS[2] as number)).toBeLessThan(ROAD_CLEARANCE_METRES);
  });

  /**
   * 80 m north, then a second road back south `over` metres to one side that
   * ends at `z = until`: the last point of the corridor. Its first point is
   * taken, so nothing joins the two.
   */
  function endsBeside(over: number, until: number): CorridorPoint[] {
    const points: CorridorPoint[] = [];
    for (let row = 0; row < 40; row += 1) {
      points.push({ x: 0, y: 0, z: row * 2, distance: row * 2, along: row * 2 });
    }
    for (let z = 79; z >= until; z -= 2) {
      const along = 200 + (79 - z);
      points.push({ x: -over, y: 0, z, distance: along, along });
    }
    return points;
  }

  /** `endsBeside`'s roles: the second road's first point taken. */
  const endsBesideRoles = (centre: readonly CorridorPoint[]): Uint8Array => {
    const roles = new Uint8Array(centre.length);
    roles[40] = 1;
    return roles;
  };

  it('ends the corridor’s last stretch square where asked — #4703', () => {
    // The second road runs 10 m to one side and ends at z = 31. The first
    // road's row at z = 28 has its 8 m column 3.6 m from that end, inside
    // the clearance, with its cross-section 3 m BEYOND the end; the row at
    // z = 34 has its cross-section across the road itself.
    const centre = endsBeside(10, 31);
    const normals = ribbonNormals(centre);
    const facing = (reach: Float64Array, row: number): number =>
      Math.min(reach[row * 2] as number, reach[row * 2 + 1] as number);
    // The control: a capsule's round end stops the row beyond it.
    const round = clearReach(centre, normals, unbounded(centre.length), endsBesideRoles(centre));
    expect(facing(round, 14)).toBeLessThan(TERRAIN_COLUMN_OFFSETS[2] as number);
    expect(facing(round, 17)).toBeLessThan(TERRAIN_COLUMN_OFFSETS[2] as number);
    const square = clearReach(
      centre,
      normals,
      unbounded(centre.length),
      endsBesideRoles(centre),
      undefined,
      false,
      true,
    );
    expect(facing(square, 14)).toBe(Number.POSITIVE_INFINITY);
    expect(facing(square, 17)).toBe(facing(round, 17));
    // And only the corridor's LAST point: a road that goes on is not cut.
    const longer = endsBeside(10, 31);
    longer.push({ x: -40, y: 0, z: 31, distance: 300, along: 300 });
    const roles = endsBesideRoles(longer);
    roles[longer.length - 1] = 1;
    const onward = clearReach(
      longer,
      ribbonNormals(longer),
      unbounded(longer.length),
      roles,
      undefined,
      false,
      true,
    );
    expect(facing(onward, 14)).toBeLessThan(TERRAIN_COLUMN_OFFSETS[2] as number);
  });

  it('comes as near a road drawn sheared as its verge stands, in a frame that moved points — #4703', () => {
    // The second road runs 14 m to one side, and is laid across normals 45°
    // off square, as a far pass's moved points are (`terrain.ts`
    // §`towardTheRidersPass`): its verge's foot is 4.1 m along the normal and
    // 4.1 × cos 45° = 2.9 m square to the road.
    const centre = endsBeside(14, 1);
    const normals = ribbonNormals(centre);
    for (let row = 40; row < centre.length; row += 1) {
      normals[row * 2] = Math.SQRT1_2;
      normals[row * 2 + 1] = Math.SQRT1_2;
    }
    const facing = (reach: Float64Array): number =>
      Math.min(reach[20 * 2] as number, reach[20 * 2 + 1] as number);
    const square = facing(
      clearReach(centre, normals, unbounded(centre.length), endsBesideRoles(centre)),
    );
    const sheared = facing(
      clearReach(
        centre,
        normals,
        unbounded(centre.length),
        endsBesideRoles(centre),
        undefined,
        true,
      ),
    );
    // To within the search's last step, and never inside the verge.
    expect(square).toBeLessThanOrEqual(14 - ROAD_CLEARANCE_METRES);
    expect(square).toBeGreaterThan(14 - ROAD_CLEARANCE_METRES - 0.1);
    expect(sheared).toBeLessThanOrEqual(14 - ROAD_CLEARANCE_METRES * Math.SQRT1_2);
    expect(sheared).toBeGreaterThan(14 - ROAD_CLEARANCE_METRES * Math.SQRT1_2 - 0.1);
  });

  it('reads the shear where the ground meets the stretch, between its two points’ — #4703', () => {
    // The second road's points down to z = 21 are laid 60° off square, half
    // the clearance, and from z = 19 on square. The first road's row at
    // z = 20 meets the stretch between them half way along: three quarters.
    const centre = endsBeside(14, 1);
    const normals = ribbonNormals(centre);
    for (let row = 40; centre[row]?.z !== 19; row += 1) {
      normals[row * 2] = 0.5;
      normals[row * 2 + 1] = Math.sqrt(0.75);
    }
    const reach = clearReach(
      centre,
      normals,
      unbounded(centre.length),
      endsBesideRoles(centre),
      undefined,
      true,
    );
    const facing = Math.min(reach[10 * 2] as number, reach[10 * 2 + 1] as number);
    expect(facing).toBeLessThanOrEqual(14 - ROAD_CLEARANCE_METRES * 0.75);
    expect(facing).toBeGreaterThan(14 - ROAD_CLEARANCE_METRES * 0.75 - 0.1);
  });

  /**
   * A road north from the origin, a point every 2 m, and after it a second
   * road east across its line `before` metres short of `(0, start)`, whose
   * first point is taken so that nothing joins the two. With the row of the
   * second road 1 m to one side of the first one's line.
   */
  function crossedBefore(
    start: number,
    before: number,
  ): { centre: CorridorPoint[]; crossing: number } {
    const centre: CorridorPoint[] = [];
    for (let row = 0; row < 20; row += 1) {
      centre.push({ x: 0, y: 0, z: row * 2, distance: row * 2, along: row * 2 });
    }
    for (let row = 0; row < 12; row += 1) {
      const along = 100 + row * 2;
      centre.push({ x: -11 + row * 2, y: 0, z: start - before, distance: along, along });
    }
    return { centre, crossing: 20 + 6 };
  }

  it('stops another pass’s ground where a drawn run STARTS, not a clearance before it — #4599', () => {
    // The first road's first five points are taken, so its drawn run starts
    // at (0, 10); the second road crosses its line 12 m before that.
    const { centre, crossing } = crossedBefore(10, 12);
    const roles = new Uint8Array(centre.length);
    roles.fill(1, 0, 5);
    roles[20] = 1;
    const reach = clearReach(centre, ribbonNormals(centre), unbounded(centre.length), roles);
    const facing = Math.min(reach[crossing * 2] as number, reach[crossing * 2 + 1] as number);
    // Up to the run's first point, 12 m off: a capsule stopped it a
    // clearance short, at 8 m.
    expect(facing).toBeGreaterThan(12 - 0.5);
    expect(facing).toBeLessThanOrEqual(12);
    // The side facing away is as it was.
    expect(Math.max(reach[crossing * 2] as number, reach[crossing * 2 + 1] as number)).toBe(
      Number.POSITIVE_INFINITY,
    );
  });

  it('still stops it a clearance before the corridor’s own first point, where the road goes on unseen', () => {
    const { centre, crossing } = crossedBefore(0, 12);
    const roles = new Uint8Array(centre.length);
    roles[20] = 1;
    const reach = clearReach(centre, ribbonNormals(centre), unbounded(centre.length), roles);
    const facing = Math.min(reach[crossing * 2] as number, reach[crossing * 2 + 1] as number);
    expect(facing).toBeLessThan(12 - ROAD_CLEARANCE_METRES + 0.5);
    expect(facing).toBeGreaterThan(12 - ROAD_CLEARANCE_METRES - 0.5);
  });
});
