// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The sea past the end of a road ridden out and back — #4065.
 *
 * Where #4065 was seen, the route runs out along a spit, turns back at one
 * point, and rides the same road home. Read on 2026-12-09 from the route's
 * kept corridor (the place is not named here): the map's `water` layer has
 * the sea on both sides of the way out from about 80 m, and round the end
 * of the road from about 100 m past it; the realistic world's mask agrees
 * with the minimap at every point sampled, and `waterways.ts` finds a mapped
 * lake on each side of the way out.
 *
 * Past the end of the road the drawn ground is the last drawn row's
 * cross-section swung through half a circle (`landform.ts`
 * §`retracedRoles`, `CAP`), and it is shaped by that row's lakes — so it was
 * the sea's BED, level, to the ground's last column. No water was drawn on it:
 * `waterways.ts` §`waterSurface` draws a lake's water only beside a drawn
 * row. A rider coming up to the end of the spit saw a dry, flat field to the
 * horizon ahead where the minimap showed open water. Measured from the
 * chase camera at that spot 50 m before the turn, through the frame's own
 * ground and water: water was 0.2 % of the view below the horizon; with the
 * water drawn on the turned rows, 3.9 % (the stretch of the same route whose
 * sea the owner reports right: 2.0 %).
 *
 * This fixture is that shape as arithmetic, with no coordinate of the route:
 * a way out north, one vertex, and a way back 9 m over (the two passes' gap
 * there), with the sea on both sides from 80 m out and past the end from
 * 100 m. Read back through `sceneFrame`, as `GameView` reads it.
 */

import { describe, expect, it } from 'vitest';

import {
  altitudeMetres,
  degreesLatitude,
  degreesLongitude,
  geographicPosition,
  metres,
  routeProfile,
  type RoutePoint,
  type RouteProfile,
} from '@onyourleft/domain';
import type { LandUseFeature } from '@onyourleft/map-features';

import { CAMERA_ABOVE_METRES } from './camera';
import { landClassMask, type LandClassMask } from './land-class';
import { FIXTURE_LATITUDE } from './route-fixtures-testing';
import { sceneFrame } from './scene';
import { atStartLine } from './simulation';
import { corridorOrigin, drawnRoadFrame, type CorridorPoint } from './terrain';
import { TERRAIN_COLUMN_OFFSETS } from './landform';
import { MAPPED_LAKE_NEAR_METRES, TURNED_ROW } from './waterways';

const METRES_PER_DEGREE_LATITUDE = 111_320;

/** How far the way out runs before it turns. */
const LEG_METRES = 800;

/** How far apart the two passes are: as at the spot. */
const LANE_METRES = 9;

/**
 * North for {@link LEG_METRES}, rising 1.6 m, one vertex, and back
 * {@link LANE_METRES} east, a point every 10 m — `turnaround-coast.test.ts`'
 * reversal, through 174° at the vertex.
 */
function spit(): RouteProfile {
  const perDegreeLongitude =
    METRES_PER_DEGREE_LATITUDE * Math.cos((FIXTURE_LATITUDE * Math.PI) / 180);
  const points: RoutePoint[] = [];
  const push = (north: number, east: number, elevation: number): void => {
    points.push({
      position: geographicPosition(
        degreesLatitude(FIXTURE_LATITUDE + north / METRES_PER_DEGREE_LATITUDE),
        degreesLongitude(-0.12 + east / perDegreeLongitude),
      ),
      elevation: altitudeMetres(elevation),
    });
  };
  for (let north = 0; north <= LEG_METRES; north += 10) push(north, 0, 5 + 0.002 * north);
  const top = 5 + 0.002 * LEG_METRES;
  const back = LEG_METRES - LANE_METRES / Math.tan((6 * Math.PI) / 180);
  for (let north = back; north >= 0; north -= 10)
    push(north, LANE_METRES, top - 0.002 * (LEG_METRES - north));
  return routeProfile(points, { loop: false });
}

const SPIT = spit();
const ORIGIN = corridorOrigin(SPIT);

/** A point `ahead` metres past the vertex and `lateral` to the way out's right. */
function pastTheEnd(ahead: number, lateral: number): readonly [number, number] {
  const frame = drawnRoadFrame(SPIT, ORIGIN, LEG_METRES - 50);
  if (frame === undefined) throw new Error('the fixture road has no direction there');
  // The way out's heading is its normal turned a quarter back: (normalZ, −normalX).
  const along = 50 + ahead;
  return [
    frame.x + frame.normalZ * along + frame.normalX * lateral,
    frame.z - frame.normalX * along + frame.normalZ * lateral,
  ];
}

/**
 * A rectangle of the map's sea in the way out's own frame, `ahead` of the
 * vertex and `lateral` to its right as {@link pastTheEnd}: square to the
 * straight road, so its corners do not follow the drawn road round the turn.
 */
function seaRectangle(from: number, to: number, left: number, right: number): LandUseFeature {
  const ring = [
    pastTheEnd(from, left),
    pastTheEnd(to, left),
    pastTheEnd(to, right),
    pastTheEnd(from, right),
  ].flat();
  return { layer: 'water', kind: 'ocean', rings: [Float32Array.from(ring)] };
}

/**
 * The map's sea as the spot has it: beside the way out from `right` metres
 * out on its right and `left` on its left, from 500 m before the vertex to
 * 700 m past it, and past the end of the road from 100 m between the two.
 */
function sea(right = 80, left = 80): LandClassMask {
  const landUse = [
    seaRectangle(-500, 700, right, 700),
    seaRectangle(-500, 700, -700, -left),
    seaRectangle(100, 700, -left, right),
  ];
  return landClassMask({
    routeId: 'turnaround-sea',
    origin: ORIGIN,
    covered: () => true,
    coveredBoxes: [{ minX: -3_000, maxX: 3_000, minZ: -2_000, maxZ: 3_000 }],
    landUse,
    buildings: [],
    paths: [],
    streets: [],
  });
}

/**
 * The height of the highest triangle over `(x, z)`, or `NaN` where none is.
 * Written out here rather than asked of `landform.ts`, so the oracle is not
 * the code.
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
    if (Number.isNaN(top) || y > top) top = y;
  }
  return top;
}

/**
 * The rider as `GameView` draws them: by default on the way out, 60 m before
 * the turn; `at` puts them elsewhere along the route (past {@link LEG_METRES}
 * they are on the way home).
 */
function comingUpToTheEnd(land: LandClassMask, at: number = LEG_METRES - 60) {
  const start = atStartLine(SPIT);
  const frame = sceneFrame({
    profile: SPIT,
    origin: ORIGIN,
    state: { ...start, ride: { ...start.ride, distance: metres(at) } },
    landClass: land,
  });
  const { terrain, water } = frame;
  // Copied: a frame lends its buffers to the next one built.
  const ground = { vertices: terrain.mesh.vertices.slice(), indices: terrain.mesh.indices.slice() };
  const surface = {
    vertices: water.surface.vertices.slice(),
    indices: water.surface.indices.slice(),
  };
  // The row the turned rows are swung round, and its normal: from its two
  // road-edge vertices, side 0 the normal's side (`landform.ts` §`TerrainMesh`).
  const turnedRows = terrain.mesh.turned;
  const first = turnedRows?.roles.findIndex((role) => role === TURNED_ROW) ?? -1;
  const row = first < 0 ? 0 : (turnedRows?.anchor[first] ?? 0);
  const columns = TERRAIN_COLUMN_OFFSETS.length;
  const right = row * 2 * columns * 3;
  const left = (row * 2 + 1) * columns * 3;
  const [rx, rz] = [
    terrain.mesh.vertices[right] as number,
    terrain.mesh.vertices[right + 2] as number,
  ];
  const [lx, lz] = [
    terrain.mesh.vertices[left] as number,
    terrain.mesh.vertices[left + 2] as number,
  ];
  const width = Math.hypot(rx - lx, rz - lz);
  const anchor = {
    x: (rx + lx) / 2,
    z: (rz + lz) / 2,
    normalX: (rx - lx) / width,
    normalZ: (rz - lz) / width,
  };
  // The turned rows' angles, in order round the end.
  const angles: number[] = [];
  terrain.mesh.turned?.roles.forEach((role, at) => {
    if (role === TURNED_ROW) angles.push(terrain.mesh.turned?.angle[at] ?? Number.NaN);
  });
  angles.sort((a, b) => a - b);
  return {
    turned: terrain.mesh.turned !== undefined,
    anchor,
    angles,
    groundAt: (x: number, z: number) => drawnTop(ground.vertices, ground.indices, x, z),
    waterAt: (x: number, z: number) => drawnTop(surface.vertices, surface.indices, x, z),
  };
}

/** Whether the water is what is drawn on top at `(x, z)`. */
function waterOnTop(drawn: ReturnType<typeof comingUpToTheEnd>, x: number, z: number): boolean {
  const water = drawn.waterAt(x, z);
  const ground = drawn.groundAt(x, z);
  return !Number.isNaN(water) && (Number.isNaN(ground) || water > ground);
}

/** Points past the end, `[ahead, lateral]`: straight on, and either side of it. */
const AHEAD: readonly (readonly [number, number])[] = [
  [150, 0],
  [250, 0],
  [350, 0],
  [150, 120],
  [250, 200],
  [150, -120],
  [250, -200],
];

describe('#4065 the sea past the end of a road ridden out and back', () => {
  it('draws the sea where the ground past the end of the road is shaped for it', () => {
    const drawn = comingUpToTheEnd(sea());
    // The precondition: the frame's ground has rows turned round the end.
    expect(drawn.turned).toBe(true);
    for (const [ahead, lateral] of AHEAD) {
      const [x, z] = pastTheEnd(ahead, lateral);
      expect(
        waterOnTop(drawn, x, z),
        `${String(ahead)} m past the end, ${String(lateral)} m over`,
      ).toBe(true);
    }
  });

  it('draws the same sea straight on from the way home, where the rows run the other way', () => {
    // Riding home the turned rows' angles fall along the corridor, so the
    // water is walked from the far end of each run: the straight-on sea at
    // 150 to 350 m is the quarter turn's station and is lost without it.
    for (const at of [LEG_METRES, LEG_METRES + 10, LEG_METRES + 30]) {
      const drawn = comingUpToTheEnd(sea(), at);
      expect(drawn.turned, `rider at ${String(at)} m`).toBe(true);
      for (const [ahead, lateral] of AHEAD) {
        const [x, z] = pastTheEnd(ahead, lateral);
        expect(
          waterOnTop(drawn, x, z),
          `rider at ${String(at)} m, ${String(ahead)} m past the end, ${String(lateral)} m over`,
        ).toBe(true);
      }
    }
  });

  it('meets the water beside the road at its level, with no step at the end', () => {
    const drawn = comingUpToTheEnd(sea());
    const frame = drawnRoadFrame(SPIT, ORIGIN, LEG_METRES - 30);
    if (frame === undefined) throw new Error('the fixture road has no direction there');
    for (const side of [1, -1]) {
      const beside = drawn.waterAt(
        frame.x + frame.normalX * 200 * side,
        frame.z + frame.normalZ * 200 * side,
      );
      const [x, z] = pastTheEnd(150, 120 * side);
      expect(drawn.waterAt(x, z), `side ${String(side)}`).toBeCloseTo(beside, 1);
    }
  });

  it('swings each side’s own shore round the end, not the other side’s', () => {
    // The sea 30 m out on the way out's right and 80 m on its left. Past the
    // end, the ground on the right of straight on is the right's and on the
    // left the left's (`landform.ts` §`retracedGround`): 50 m from the end,
    // water on the right, and on the left the bank, with no water under it.
    const drawn = comingUpToTheEnd(sea(30, 80));
    expect(drawn.turned).toBe(true);
    for (const [ahead, lateral] of [
      [10, 50],
      [25, 45],
      [10, -50],
      [25, -45],
    ] as const) {
      const [x, z] = pastTheEnd(ahead, lateral);
      const where = `${String(ahead)} m past the end, ${String(lateral)} m over`;
      if (lateral > 0) expect(waterOnTop(drawn, x, z), where).toBe(true);
      else expect(drawn.waterAt(x, z), where).toBeNaN();
    }
  });

  it('runs the turned water on under the bank, as beside the road, so it meets the ground', () => {
    // Beside the road a lake's water is drawn `LAKE_SURFACE_PAST_SHORE_METRES`
    // past each shore, under the bank, so it meets the ground rather than
    // stopping short of it. With the sea 30 m out on both sides, the anchor's
    // shore is the way out's, so swung round the end the water's edge is
    // where it is beside the anchor: not 2 m further out, with the bank's
    // foot showing between.
    const drawn = comingUpToTheEnd(sea(30, 30));
    const { x, z, normalX, normalZ } = drawn.anchor;
    // Where the drawn water begins, out along a ray swung from the anchor's
    // normal towards straight on, the normal turned a quarter: (normalZ, −normalX).
    const edge = (swung: number): number => {
      const [cos, sin] = [Math.cos(swung), Math.sin(swung)];
      const [acrossX, acrossZ] = [normalX * cos + normalZ * sin, normalZ * cos - normalX * sin];
      for (let out = 4; out <= 80; out += 0.25) {
        if (!Number.isNaN(drawn.waterAt(x + acrossX * out, z + acrossZ * out))) return out;
      }
      return Number.NaN;
    };
    const beside = edge(0);
    expect(beside).not.toBeNaN();
    // At three of the turned rows' own angles, short of the quarter turn.
    expect(drawn.angles.length).toBeGreaterThan(4);
    for (const swung of drawn.angles.slice(1, 4)) {
      expect(Math.abs(edge(swung) - beside), `swung ${swung.toFixed(2)}`).toBeLessThan(0.5);
    }
  });

  it('lays the sea on the ground’s own cross-sections where the road is moved for the pass change — #4594', () => {
    // From the pass change to the turn the way back's points are moved onto
    // the way out (`terrain.ts` §`towardTheRidersPass`), and the road and the
    // ground are laid across the route's normals there, not the moved
    // points' (§`corridorNormals`). The water beside them must be too: laid
    // across the moved points' own, its far shore swung off the ground it
    // lies on at the rows the move bends.
    const columns = TERRAIN_COLUMN_OFFSETS.length;
    let moved = 0;
    let judged = 0;
    const swung: string[] = [];
    for (let at = LEG_METRES - 24; at <= LEG_METRES - 2; at += 2) {
      const start = atStartLine(SPIT);
      const frame = sceneFrame({
        profile: SPIT,
        origin: ORIGIN,
        state: { ...start, ride: { ...start.ride, distance: metres(at) } },
        landClass: sea(),
      });
      const { centre, unmoved } = frame.corridor;
      if (unmoved === undefined) continue;
      moved += 1;
      const ground = frame.terrain.mesh.vertices;
      const water = frame.water.surface.vertices;
      for (let row = 0; row < centre.length; row += 1) {
        const point = centre[row] as CorridorPoint;
        const own = unmoved[row] as CorridorPoint;
        if (frame.corridor.retraced[row] === 1) continue;
        if (!(Math.hypot(point.x - own.x, point.z - own.z) > 0.05)) continue;
        // A row the move took off its own place, and the line through its two
        // road-edge vertices (`landform.ts` §`TerrainMesh`), which are the
        // road's: the line its ground is laid along.
        const right = row * 2 * columns * 3;
        const left = (row * 2 + 1) * columns * 3;
        const dx = (ground[right] as number) - (ground[left] as number);
        const dz = (ground[right + 2] as number) - (ground[left + 2] as number);
        const length = Math.hypot(dx, dz);
        // A row turned round the turning point has no road edges apart.
        if (!(length > 1)) continue;
        // Its water's far shore, well clear of the road: on its line, or
        // swung off it by the angle between two rows' normals.
        let onLine = 0;
        let beside = 0;
        for (let vertex = 0; vertex + 2 < water.length; vertex += 3) {
          const x = (water[vertex] as number) - point.x;
          const z = (water[vertex + 2] as number) - point.z;
          const out = Math.abs(x * dx + z * dz) / length;
          const off = Math.abs(x * dz - z * dx) / length;
          if (out < 60 || out > 1_000 || off > 20) continue;
          beside += 1;
          if (off < 0.05) onLine += 1;
        }
        if (beside === 0) continue;
        judged += 1;
        if (onLine === 0) swung.push(`${String(at)} m, row ${String(row)}`);
      }
    }
    // Non-vacuity: frames with the far pass moved, and moved rows with the
    // sea beside them.
    expect(moved).toBeGreaterThan(5);
    expect(judged).toBeGreaterThan(100);
    expect(swung).toEqual([]);
  });

  it('lets the chase camera see the sea past the end over the ground before it', () => {
    const drawn = comingUpToTheEnd(sea());
    const frame = drawnRoadFrame(SPIT, ORIGIN, LEG_METRES - 60);
    if (frame === undefined) throw new Error('the fixture road has no direction there');
    // The eye over the road's edge beside the rider, looking straight on.
    const edgeX = frame.x + frame.normalX * MAPPED_LAKE_NEAR_METRES * 0.45;
    const edgeZ = frame.z + frame.normalZ * MAPPED_LAKE_NEAR_METRES * 0.45;
    const eye = drawn.groundAt(edgeX, edgeZ) + CAMERA_ABOVE_METRES;
    expect(Number.isNaN(eye)).toBe(false);
    for (const target of [200, 300]) {
      const [tx, tz] = pastTheEnd(target, 0);
      const surface = drawn.waterAt(tx, tz);
      expect(Number.isNaN(surface), `${String(target)} m past the end`).toBe(false);
      for (let share = 0.05; share < 1; share += 0.01) {
        const x = edgeX + (tx - edgeX) * share;
        const z = edgeZ + (tz - edgeZ) * share;
        const ground = drawn.groundAt(x, z);
        if (Number.isNaN(ground)) continue;
        expect(
          ground,
          `looking ${String(target)} m past the end, ${share.toFixed(2)} of the way`,
        ).toBeLessThan(eye + (surface - eye) * share);
      }
    }
  });
});
