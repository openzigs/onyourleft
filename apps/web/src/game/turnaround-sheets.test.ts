// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The ground near an out-and-back's turnaround is drawn one sheet at a time —
 * #4599.
 *
 * Coming up to a turnaround the frame's ground is several sheets: the rows of
 * the pass the rider is on, the rows turned round the turning point
 * (`landform.ts` §`retracedRoles`' `CAP`), and the far pass's rows where its
 * road is drawn again. The ground is one grid, so every row was joined to the
 * next whether or not the two were one sheet, and two kinds of joining quad
 * were seen on the owner's tablet ride of 2026-12-20 (#4594):
 *
 * - **A sunk row's skirt.** A row not drawn is one point 200 m under its road
 *   (`RETRACE_SINK_METRES`), so the quads to a drawn row were a wall from that
 *   row's cross-section down to the point, with the field patchwork running
 *   up it. It was meant to lie under drawn ground, and stood in view wherever
 *   that ground had a hole.
 * - **A sheet from the turned ground's last row to the far pass's first drawn
 *   row**, on a one-point reversal whose passes part within 50 m, so that the
 *   turned rows take the whole of the run. It lay on the way out's own ground
 *   a few millimetres from it: the flicker.
 *
 * Those quads also stood behind a step: the turned ground's two ends are on
 * its anchor's cross-section, and not at its height. Left out with nothing in
 * their place they opened the view through it, so the turned ground now comes
 * to its anchor's height, and what step is left is filled.
 *
 * Read off the frame the renderer is handed (`scene.ts` §`sceneFrame`), from
 * the undamped chase camera's eye over the owner's 16 : 10 view, the rider
 * 300 m before the turn to 100 m after it. Each oracle is written out here
 * and reads the mesh's vertices and its index list, not `landform.ts`.
 *
 * ⚠️ **What this file does not hold, measured and left** (the PR for #4599
 * has the numbers): two DRAWN passes a few metres apart still lay their
 * ground within depth-fight distance of each other along the line between
 * them, which is #2101's seam and not a turnaround's ground; the road's own
 * ribbon lies over itself at one height at the tip of a U-turn; and a side
 * whose reach steps from hundreds of metres to nothing between two rows
 * stands the quad between them on its edge.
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

import { inParts } from '../testing/in-parts';

import {
  NEAR_PLANE_METRES,
  cameraRig,
  fromTheEye,
  horizontalSpread,
  verticalHalfTangent,
  type RigPoint,
} from './camera';
import { landBeside } from './footprint-fixtures-testing';
import {
  blobCasters,
  groundUnder,
  groundUnderBlob,
  type BlobCaster,
  type GroundPoint,
} from './ground-blob';
import { landClassMask, type LandClassMask } from './land-class';
import { ROAD_CLEARANCE_METRES, groundHeightsUnder, type TerrainMesh } from './landform';
import {
  FIXTURE_LATITUDE,
  outAndBackRoute,
  reversalRoute,
  turnThenCornerRoute,
} from './route-fixtures-testing';
import { sceneFrame } from './scene';
import { atStartLine } from './simulation';
import { corridorOrigin } from './terrain';
import { TURNED_ROW } from './waterways';

/** The owner's tablet. */
const ASPECT = 16 / 10;
/** How far to each side the camera sees, per metre ahead, and how far up and down. */
const SPREAD = horizontalSpread(ASPECT);
const TILT = verticalHalfTangent(ASPECT);

type Frame = ReturnType<typeof sceneFrame>;

interface Fixture {
  readonly profile: RouteProfile;
  readonly land?: LandClassMask;
  /** Where its turn is, metres along it, where that is not half way. */
  readonly turn?: number;
}

function turnOf({ profile, turn }: Fixture): number {
  return turn ?? profile.totalDistance / 2;
}

function frameAt(fixture: Fixture, odometer: number): Frame {
  const { profile, land } = fixture;
  const start = atStartLine(profile);
  return sceneFrame({
    profile,
    origin: corridorOrigin(profile),
    state: { ...start, ride: { ...start.ride, distance: metres(odometer) } },
    ...(land === undefined ? {} : { landClass: land }),
  });
}

const METRES_PER_DEGREE_LATITUDE = 111_320;

/**
 * `turnaround-coast.test.ts`' fixture, the return `lane` metres over: 800 m
 * north climbing 2.7 %, one vertex, and back falling 0.5 %, a point every
 * 10 m, with the sea both sides of the way out from 30 m. Built from
 * arithmetic; no route of the owner's is in it.
 */
function coastReversal(lane: number): Fixture {
  const leg = 800;
  const metresPerDegreeLongitude =
    METRES_PER_DEGREE_LATITUDE * Math.cos((FIXTURE_LATITUDE * Math.PI) / 180);
  const points: RoutePoint[] = [];
  const push = (north: number, east: number, elevation: number): void => {
    points.push({
      position: geographicPosition(
        degreesLatitude(FIXTURE_LATITUDE + north / METRES_PER_DEGREE_LATITUDE),
        degreesLongitude(-0.12 + east / metresPerDegreeLongitude),
      ),
      elevation: altitudeMetres(elevation),
    });
  };
  for (let north = 0; north <= leg; north += 10) push(north, 0, 30 + 0.027 * north);
  const top = 30 + 0.027 * leg;
  const back = leg - lane / Math.tan((6 * Math.PI) / 180);
  for (let north = back; north >= 0; north -= 10) push(north, lane, top - 0.005 * (leg - north));
  const profile = routeProfile(points, { loop: false });
  const origin = corridorOrigin(profile);
  const turn = profile.totalDistance / 2;
  const land = landClassMask({
    routeId: 'coast-reversal',
    origin,
    covered: () => true,
    coveredBoxes: [{ minX: -3_000, maxX: 3_000, minZ: -1_000, maxZ: 3_000 }],
    landUse: [
      landBeside(profile, origin, 'water', 'ocean', 50, turn - 2, 30, 400),
      landBeside(profile, origin, 'water', 'ocean', 50, turn - 2, -400, -30),
    ],
    buildings: [],
    paths: [],
    streets: [],
  });
  return { profile, land };
}

/**
 * A road that turns back twice, `apart` metres apart: 600 m north, back through 178°
 * at one point for that far, and north again for 600 m, level, a point every
 * 10 m. The rows turned round the one turning point end against the rows
 * turned round the other.
 */
function twiceBackRoute(apart = 20): Fixture {
  const metresPerDegreeLongitude =
    METRES_PER_DEGREE_LATITUDE * Math.cos((FIXTURE_LATITUDE * Math.PI) / 180);
  const points: RoutePoint[] = [];
  const push = (east: number, north: number): void => {
    points.push({
      position: geographicPosition(
        degreesLatitude(FIXTURE_LATITUDE + north / METRES_PER_DEGREE_LATITUDE),
        degreesLongitude(-0.12 + east / metresPerDegreeLongitude),
      ),
      elevation: altitudeMetres(30),
    });
  };
  for (let north = 0; north <= 600; north += 10) push(0, north);
  const turn = (178 * Math.PI) / 180;
  for (let back = 10; back < apart; back += 10) {
    push(back * Math.sin(turn), 600 + back * Math.cos(turn));
  }
  const east = apart * Math.sin(turn);
  const south = 600 + apart * Math.cos(turn);
  for (let north = 0; north <= 600; north += 10) push(east, south + north);
  return { profile: routeProfile(points, { loop: false }) };
}

/**
 * The rider's odometer, metres from the turn — #4599's own frames: 300 m
 * before it to 100 m after, every 2 m from 60 m before to 20 m after and
 * every 10 m elsewhere. 73 of them.
 */
const RIDER: readonly number[] = (() => {
  const at: number[] = [];
  for (let from = -300; from < -60; from += 10) at.push(from);
  for (let from = -60; from <= 20; from += 2) at.push(from);
  for (let from = 30; from <= 100; from += 10) at.push(from);
  return at;
})();

/** How many of {@link RIDER}'s frames the first of a fixture's two cases reads. */
const HALF = Math.ceil(RIDER.length / 2);

/**
 * {@link RIDER}'s frames on a fixture, read in two cases, for time (#5187).
 * `to(1)` reads the first half, and `end()` the rest and whatever of the first
 * a filtered run left out; what `read` counts is the caller's own.
 */
function upToTheTurn(
  fixture: Fixture,
  read: (frame: Frame, from: number) => void,
): ReturnType<typeof inParts<void>> {
  const turn = turnOf(fixture);
  return inParts(function* (): Generator<undefined, void, undefined> {
    for (const [index, from] of RIDER.entries()) {
      if (index === HALF) yield;
      read(frameAt(fixture, turn + from), from);
    }
  });
}

/** A frame's drawn triangles, nine numbers each: the ground's, then the road's surface. */
interface Drawn {
  readonly count: number;
  readonly corners: Float64Array;
  /** The ground triangle's first row, or −1 for a triangle of the road. */
  readonly row: Int32Array;
  /** The ground triangle's three vertices, for {@link onRow}. */
  readonly vertex: Int32Array;
}

/**
 * Every triangle of the frame's index lists that has three different
 * corners: a triangle whose indices are one vertex is not rasterised.
 */
function drawnOf(frame: Frame): Drawn {
  const ground = frame.terrain.mesh;
  const rows = frame.corridor.centre.length;
  // The road's surface: its lanes, not its centre-line marks.
  const road = (rows - 1) * 3 * 6;
  const most = (ground.indices.length + road) / 3;
  const corners = new Float64Array(most * 9);
  const row = new Int32Array(most);
  const vertex = new Int32Array(most * 3);
  const perRow = ground.vertices.length / 3 / ground.rows;
  let count = 0;
  const add = (vertices: Float32Array, indices: Uint32Array, length: number, own: boolean) => {
    for (let at = 0; at + 2 < length; at += 3) {
      const a = indices[at] as number;
      const b = indices[at + 1] as number;
      const c = indices[at + 2] as number;
      if (a === b || b === c || a === c) continue;
      for (let k = 0; k < 3; k += 1) {
        corners[count * 9 + k] = vertices[a * 3 + k] as number;
        corners[count * 9 + 3 + k] = vertices[b * 3 + k] as number;
        corners[count * 9 + 6 + k] = vertices[c * 3 + k] as number;
      }
      row[count] = own ? Math.floor(Math.min(a, b, c) / perRow) : -1;
      vertex.set([a, b, c], count * 3);
      count += 1;
    }
  };
  add(ground.vertices, ground.indices, ground.indices.length, true);
  add(frame.corridor.vertices, frame.corridor.indices, road, false);
  return { count, corners, row, vertex };
}

/** The triangle's normal, not unit: `(b − a) × (c − a)`. Its `y` above nought, the front faces up. */
function normalOf(drawn: Drawn, triangle: number): readonly [number, number, number] {
  const at = triangle * 9;
  const p = drawn.corners;
  const ux = (p[at + 3] as number) - (p[at] as number);
  const uy = (p[at + 4] as number) - (p[at + 1] as number);
  const uz = (p[at + 5] as number) - (p[at + 2] as number);
  const vx = (p[at + 6] as number) - (p[at] as number);
  const vy = (p[at + 7] as number) - (p[at + 1] as number);
  const vz = (p[at + 8] as number) - (p[at + 2] as number);
  return [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
}

/** Whether a row of the ground is one point in plan: a sunk row, as the mesh's own vertices say. */
function isOnePoint(mesh: TerrainMesh, row: number): boolean {
  const perRow = mesh.vertices.length / 3 / mesh.rows;
  const first = row * perRow;
  for (let each = first + 1; each < first + perRow; each += 1) {
    if (
      mesh.vertices[each * 3] !== mesh.vertices[first * 3] ||
      mesh.vertices[each * 3 + 2] !== mesh.vertices[first * 3 + 2]
    ) {
      return false;
    }
  }
  return true;
}

/** Whether a ground triangle has a corner on `row`. */
function onRow(drawn: Drawn, triangle: number, mesh: TerrainMesh, row: number): boolean {
  const perRow = mesh.vertices.length / 3 / mesh.rows;
  for (let k = 0; k < 3; k += 1) {
    if (Math.floor((drawn.vertex[triangle * 3 + k] as number) / perRow) === row) return true;
  }
  return false;
}

/** Cells of {@link CELL_METRES} in plan, each with the triangles whose bounds touch it. */
const CELL_METRES = 16;

interface Cells {
  readonly minX: number;
  readonly minZ: number;
  readonly across: number;
  readonly along: number;
  /** Where each cell's triangles start in {@link items}; one more entry than there are cells. */
  readonly start: Int32Array;
  readonly items: Int32Array;
}

function cellsOf(drawn: Drawn, keep: (triangle: number) => boolean): Cells {
  const p = drawn.corners;
  let minX = Number.POSITIVE_INFINITY;
  let minZ = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;
  for (let triangle = 0; triangle < drawn.count; triangle += 1) {
    if (!keep(triangle)) continue;
    for (let k = 0; k < 9; k += 3) {
      minX = Math.min(minX, p[triangle * 9 + k] as number);
      maxX = Math.max(maxX, p[triangle * 9 + k] as number);
      minZ = Math.min(minZ, p[triangle * 9 + k + 2] as number);
      maxZ = Math.max(maxZ, p[triangle * 9 + k + 2] as number);
    }
  }
  if (!(maxX >= minX)) {
    return {
      minX: 0,
      minZ: 0,
      across: 0,
      along: 0,
      start: new Int32Array(1),
      items: new Int32Array(0),
    };
  }
  const across = Math.floor((maxX - minX) / CELL_METRES) + 1;
  const along = Math.floor((maxZ - minZ) / CELL_METRES) + 1;
  const each = (triangle: number, visit: (cell: number) => void): void => {
    const at = triangle * 9;
    const xs = [p[at] as number, p[at + 3] as number, p[at + 6] as number];
    const zs = [p[at + 2] as number, p[at + 5] as number, p[at + 8] as number];
    const x1 = Math.floor((Math.max(...xs) - minX) / CELL_METRES);
    const z1 = Math.floor((Math.max(...zs) - minZ) / CELL_METRES);
    for (let x = Math.floor((Math.min(...xs) - minX) / CELL_METRES); x <= x1; x += 1) {
      for (let z = Math.floor((Math.min(...zs) - minZ) / CELL_METRES); z <= z1; z += 1) {
        visit(z * across + x);
      }
    }
  };
  const start = new Int32Array(across * along + 1);
  for (let triangle = 0; triangle < drawn.count; triangle += 1) {
    if (keep(triangle))
      each(triangle, (cell) => (start[cell + 1] = (start[cell + 1] as number) + 1));
  }
  for (let cell = 0; cell < across * along; cell += 1) {
    start[cell + 1] = (start[cell + 1] as number) + (start[cell] as number);
  }
  const items = new Int32Array(start[across * along] as number);
  const next = start.slice();
  for (let triangle = 0; triangle < drawn.count; triangle += 1) {
    if (!keep(triangle)) continue;
    each(triangle, (cell) => {
      items[next[cell] as number] = triangle;
      next[cell] = (next[cell] as number) + 1;
    });
  }
  return { minX, minZ, across, along, start, items };
}

/** The triangles of the cell `(x, z)` falls in, as a range of {@link Cells.items}. */
function cellAt(cells: Cells, x: number, z: number): readonly [number, number] {
  const cx = Math.floor((x - cells.minX) / CELL_METRES);
  const cz = Math.floor((z - cells.minZ) / CELL_METRES);
  if (cx < 0 || cz < 0 || cx >= cells.across || cz >= cells.along) return [0, 0];
  const cell = cz * cells.across + cx;
  return [cells.start[cell] as number, cells.start[cell + 1] as number];
}

/** A triangle's height over `(x, z)`, or `NaN` where the point is not in it in plan. */
function heightOver(drawn: Drawn, triangle: number, x: number, z: number): number {
  const at = triangle * 9;
  const p = drawn.corners;
  const ax = p[at] as number;
  const az = p[at + 2] as number;
  const bx = p[at + 3] as number;
  const bz = p[at + 5] as number;
  const cx = p[at + 6] as number;
  const cz = p[at + 8] as number;
  const area = (bx - ax) * (cz - az) - (cx - ax) * (bz - az);
  if (area === 0) return Number.NaN;
  const u = ((bx - x) * (cz - z) - (cx - x) * (bz - z)) / area;
  const v = ((cx - x) * (az - z) - (ax - x) * (cz - z)) / area;
  const w = 1 - u - v;
  if (u < 0 || v < 0 || w < 0) return Number.NaN;
  return u * (p[at + 1] as number) + v * (p[at + 4] as number) + w * (p[at + 7] as number);
}

/**
 * Whether the straight line from `eye` to `(x, y, z)` meets a triangle of
 * `cells` other than `self` before it gets there. Every cell within one of
 * the line's own is asked, so no triangle the line passes is missed.
 */
function isHidden(
  drawn: Drawn,
  cells: Cells,
  eye: RigPoint,
  x: number,
  y: number,
  z: number,
  self: number,
): boolean {
  const dx = x - eye.x;
  const dy = y - eye.y;
  const dz = z - eye.z;
  const p = drawn.corners;
  const steps = Math.max(1, Math.ceil(Math.hypot(dx, dz) / (CELL_METRES / 2)));
  const asked = new Set<number>();
  for (let step = 0; step <= steps; step += 1) {
    const px = eye.x + (dx * step) / steps;
    const pz = eye.z + (dz * step) / steps;
    for (let near = 0; near < 9; near += 1) {
      const [from, to] = cellAt(
        cells,
        px + ((near % 3) - 1) * CELL_METRES,
        pz + (Math.floor(near / 3) - 1) * CELL_METRES,
      );
      for (let item = from; item < to; item += 1) {
        const triangle = cells.items[item] as number;
        if (triangle === self || asked.has(triangle)) continue;
        asked.add(triangle);
        // Möller and Trumbore's intersection of a line with a triangle.
        const at = triangle * 9;
        const e1x = (p[at + 3] as number) - (p[at] as number);
        const e1y = (p[at + 4] as number) - (p[at + 1] as number);
        const e1z = (p[at + 5] as number) - (p[at + 2] as number);
        const e2x = (p[at + 6] as number) - (p[at] as number);
        const e2y = (p[at + 7] as number) - (p[at + 1] as number);
        const e2z = (p[at + 8] as number) - (p[at + 2] as number);
        const hx = dy * e2z - dz * e2y;
        const hy = dz * e2x - dx * e2z;
        const hz = dx * e2y - dy * e2x;
        const det = e1x * hx + e1y * hy + e1z * hz;
        if (Math.abs(det) < 1e-12) continue;
        const sx = eye.x - (p[at] as number);
        const sy = eye.y - (p[at + 1] as number);
        const sz = eye.z - (p[at + 2] as number);
        const u = (sx * hx + sy * hy + sz * hz) / det;
        if (u < 0 || u > 1) continue;
        const qx = sy * e1z - sz * e1y;
        const qy = sz * e1x - sx * e1z;
        const qz = sx * e1y - sy * e1x;
        const v = (dx * qx + dy * qy + dz * qz) / det;
        if (v < 0 || u + v > 1) continue;
        const along = (e2x * qx + e2y * qy + e2z * qz) / det;
        if (along > 1e-4 && along < 1 - 1e-3) return true;
      }
    }
  }
  return false;
}

/**
 * How many of a frame's sunk rows' skirts stand in view: the drawn ground
 * triangles with a corner on a row that is one point, steeper than 60° and
 * more than 2 m tall, facing the eye (the ground's material draws no back),
 * with a point of them inside the frame that nothing drawn stands in front
 * of. And how many rows the frame has that are one point.
 */
function skirtsInView(frame: Frame): { readonly seen: number; readonly sunk: number } {
  const mesh = frame.terrain.mesh;
  const drawn = drawnOf(frame);
  const rig = cameraRig(frame.camera);
  const { eye } = rig;
  const p = drawn.corners;
  const facesTheEye = (triangle: number): boolean => {
    if (drawn.row[triangle] === -1) return true;
    const [nx, ny, nz] = normalOf(drawn, triangle);
    const at = triangle * 9;
    return (
      nx * (eye.x - (p[at] as number)) +
        ny * (eye.y - (p[at + 1] as number)) +
        nz * (eye.z - (p[at + 2] as number)) >
      0
    );
  };
  const sunkRows: number[] = [];
  for (let row = 0; row < mesh.rows; row += 1) {
    if (isOnePoint(mesh, row)) sunkRows.push(row);
  }
  const inFront = cellsOf(drawn, facesTheEye);
  let seen = 0;
  for (let triangle = 0; triangle < drawn.count; triangle += 1) {
    const first = drawn.row[triangle] as number;
    if (first === -1 || !facesTheEye(triangle)) continue;
    // A triangle's corners are on two neighbouring rows.
    if (
      !sunkRows.some(
        (row) => (row === first || row === first + 1) && onRow(drawn, triangle, mesh, row),
      )
    ) {
      continue;
    }
    const [nx, ny, nz] = normalOf(drawn, triangle);
    const length = Math.hypot(nx, ny, nz);
    if (!(length > 1e-9) || Math.abs(ny) / length >= 0.5) continue;
    const at = triangle * 9;
    const ys = [p[at + 1] as number, p[at + 4] as number, p[at + 7] as number];
    if (!(Math.max(...ys) - Math.min(...ys) > 2)) continue;
    // A lattice of points over the triangle, none on an edge.
    const lattice = 12;
    let inView = false;
    for (let i = 0; i <= lattice && !inView; i += 1) {
      for (let j = 0; i + j <= lattice && !inView; j += 1) {
        const u = (i + 0.25) / (lattice + 1);
        const v = (j + 0.25) / (lattice + 1);
        const w = 1 - u - v;
        if (w < 0) continue;
        const x = u * (p[at] as number) + v * (p[at + 3] as number) + w * (p[at + 6] as number);
        const y = u * (p[at + 1] as number) + v * (p[at + 4] as number) + w * (p[at + 7] as number);
        const z = u * (p[at + 2] as number) + v * (p[at + 5] as number) + w * (p[at + 8] as number);
        const from = fromTheEye(rig, { x, y, z });
        if (from === undefined || !(from.depth >= NEAR_PLANE_METRES)) continue;
        if (Math.abs(from.right) > from.depth * SPREAD || Math.abs(from.up) > from.depth * TILT) {
          continue;
        }
        inView = !isHidden(drawn, inFront, eye, x, y, z, triangle);
      }
    }
    if (inView) seen += 1;
  }
  return { seen, sunk: sunkRows.length };
}

/** How far ahead of the eye the view's lattice runs, metres, and its step: #4599's. */
const VIEW_METRES = 300;
const LATTICE_METRES = 3;

/**
 * The points of a frame's view — {@link LATTICE_METRES} apart out to
 * {@link VIEW_METRES} — where two up-facing ground triangles lie within
 * depth-fight distance of each other: closer than `2 · d² / (near · 2²⁴)`
 * at `d` from the eye, what a 24-bit depth buffer with the camera's near
 * plane tells apart (`landform.ts` §`RETRACE_COVER_METRES` uses the same
 * measure). `any` counts every such pair of ground triangles; `joining`
 * those with a triangle of a pair of rows `isOneSheet` refuses.
 */
function depthFights(
  frame: Frame,
  isOneSheet: (row: number) => boolean,
): { readonly points: number; readonly any: number; readonly joining: number } {
  const drawn = drawnOf(frame);
  const up = cellsOf(
    drawn,
    (triangle) => drawn.row[triangle] !== -1 && normalOf(drawn, triangle)[1] > 1e-6,
  );
  const { eye } = cameraRig(frame.camera);
  const { headingX, headingZ } = frame.camera;
  let points = 0;
  let any = 0;
  let joining = 0;
  const heights: number[] = [];
  const sheets: boolean[] = [];
  for (let ahead = 2; ahead <= VIEW_METRES; ahead += LATTICE_METRES) {
    for (let across = -VIEW_METRES; across <= VIEW_METRES; across += LATTICE_METRES) {
      if (Math.abs(across) > ahead * SPREAD) continue;
      // Off the grid by a few centimetres, so no point lies on an edge.
      const x = eye.x + headingX * ahead - headingZ * across + 0.013;
      const z = eye.z + headingZ * ahead + headingX * across + 0.017;
      points += 1;
      heights.length = 0;
      sheets.length = 0;
      const [from, to] = cellAt(up, x, z);
      for (let item = from; item < to; item += 1) {
        const triangle = up.items[item] as number;
        const height = heightOver(drawn, triangle, x, z);
        if (Number.isNaN(height)) continue;
        heights.push(height);
        sheets.push(isOneSheet(drawn.row[triangle] as number));
      }
      let fought = false;
      let joined = false;
      for (let a = 0; a < heights.length; a += 1) {
        for (let b = a + 1; b < heights.length; b += 1) {
          const far = Math.hypot(x - eye.x, z - eye.z, (heights[a] as number) - eye.y);
          const told = (2 * far * far) / (NEAR_PLANE_METRES * 2 ** 24);
          if (!(Math.abs((heights[a] as number) - (heights[b] as number)) < told)) continue;
          fought = true;
          joined ||= sheets[a] === false || sheets[b] === false;
        }
      }
      if (fought) any += 1;
      if (joined) joining += 1;
    }
  }
  return { points, any, joining };
}

/** Nearer the drawn road than this, a point with nothing under it is #3122's and #3150's, not this file's. */
const BESIDE_ROAD_METRES = 10;

/**
 * How far ahead of the eye a point with nothing under it is looked for,
 * metres: `turnaround-ground-ahead.test.ts`' own 150, for #4594. ⚠️ Not the
 * 300 m the rest of this file reads: past 150 m the view has wedges with no
 * ground beside the far end of the frame's corridor, before #4599 and after
 * it, which are #4594's to close.
 */
const BARE_VIEW_METRES = 150;

/**
 * The points of a frame's view — {@link LATTICE_METRES} apart out to
 * {@link BARE_VIEW_METRES} — with no ground and no road drawn under them,
 * further than {@link BESIDE_ROAD_METRES} from the drawn road's centreline.
 */
function bareInView(frame: Frame): { readonly points: number; readonly bare: number } {
  const drawn = drawnOf(frame);
  const up = cellsOf(drawn, (triangle) => normalOf(drawn, triangle)[1] > 1e-6);
  const { centre, retraced } = frame.corridor;
  const { eye } = cameraRig(frame.camera);
  const { headingX, headingZ } = frame.camera;
  const fromTheRoad = (x: number, z: number): number => {
    let nearest = Number.POSITIVE_INFINITY;
    for (let row = 0; row + 1 < centre.length; row += 1) {
      if (retraced[row] === 1 || retraced[row + 1] === 1) continue;
      const from = centre[row] as { readonly x: number; readonly z: number };
      const to = centre[row + 1] as { readonly x: number; readonly z: number };
      const dx = to.x - from.x;
      const dz = to.z - from.z;
      const span = dx * dx + dz * dz;
      const t =
        span > 0 ? Math.min(1, Math.max(0, ((x - from.x) * dx + (z - from.z) * dz) / span)) : 0;
      nearest = Math.min(nearest, Math.hypot(x - from.x - dx * t, z - from.z - dz * t));
    }
    return nearest;
  };
  let points = 0;
  let bare = 0;
  for (let ahead = 2; ahead <= BARE_VIEW_METRES; ahead += LATTICE_METRES) {
    for (let across = -BARE_VIEW_METRES; across <= BARE_VIEW_METRES; across += LATTICE_METRES) {
      if (Math.abs(across) > ahead * SPREAD) continue;
      const x = eye.x + headingX * ahead - headingZ * across + 0.013;
      const z = eye.z + headingZ * ahead + headingX * across + 0.017;
      points += 1;
      const [from, to] = cellAt(up, x, z);
      let covered = false;
      for (let item = from; item < to && !covered; item += 1) {
        covered = !Number.isNaN(heightOver(drawn, up.items[item] as number, x, z));
      }
      if (!covered && fromTheRoad(x, z) > BESIDE_ROAD_METRES) bare += 1;
    }
  }
  return { points, bare };
}

/**
 * Whether the rows `row` and `row + 1` of a frame's ground are one sheet, by
 * what the mesh says of its rows (`TerrainMesh.turned`): both drawn as they
 * always were, both turned round one anchor, or a turned row beside its own
 * anchor. `landform.ts` §`undrawnPairs` states the same rule; this is the
 * reading of it the test holds the index list to.
 */
function oneSheet(mesh: TerrainMesh): (row: number) => boolean {
  const turned = mesh.turned;
  if (turned === undefined) return () => true;
  const kind = (row: number): 'kept' | 'turned' | 'sunk' =>
    turned.roles[row] === TURNED_ROW ? 'turned' : isOnePoint(mesh, row) ? 'sunk' : 'kept';
  return (row) => {
    const here = kind(row);
    const next = kind(row + 1);
    if (here === 'sunk' || next === 'sunk') return false;
    if (here === 'kept' && next === 'kept') return true;
    if (here === 'turned' && next === 'turned')
      return turned.anchor[row] === turned.anchor[row + 1];
    return here === 'turned' ? turned.anchor[row] === row + 1 : turned.anchor[row + 1] === row;
  };
}

/**
 * Whether a ground triangle joins only rows that may be joined: two
 * neighbours that {@link oneSheet} says are one, or — the step between a
 * turned row and its anchor, which has no area in plan — a turned row to
 * itself or to its own anchor.
 */
function isOnOneSheet(
  drawn: Drawn,
  triangle: number,
  mesh: TerrainMesh,
  isOneSheet: (row: number) => boolean,
): boolean {
  const perRow = mesh.vertices.length / 3 / mesh.rows;
  const rows = [0, 1, 2].map((k) =>
    Math.floor((drawn.vertex[triangle * 3 + k] as number) / perRow),
  );
  const low = Math.min(...rows);
  const high = Math.max(...rows);
  if (high === low + 1 && isOneSheet(low)) return true;
  const { turned } = mesh;
  if (turned === undefined || isOnePoint(mesh, low) || isOnePoint(mesh, high)) return false;
  const isTurned = (row: number): boolean => turned.roles[row] === TURNED_ROW;
  if (low === high) return isTurned(low);
  return (
    (isTurned(low) && turned.anchor[low] === high) ||
    (isTurned(high) && turned.anchor[high] === low)
  );
}

/** The view {@link throughTheGround} looks through: cells across, and cells down. */
const CELLS_ACROSS = 128;
const CELLS_DOWN = 80;

/**
 * How many of a frame's rays from the eye go THROUGH the ground: one ray to
 * the middle of each cell of the view, that meets no triangle the renderer
 * draws while a ray above it in its own column does. What is below ground
 * and shows sky is an opening; what is over the last ground is the horizon.
 *
 * ⚠️ From the eye, and not in plan as {@link bareInView} asks: two sheets
 * that meet in plan at different heights have ground under every point, and
 * the camera looks between them. That is how the first version of #4599's
 * fix opened up to 2 % of the view and passed every test above.
 *
 * Read by projecting each triangle and marking the cells whose middle it
 * covers, which is the same question and needs no search: nearest or not is
 * no matter to whether a ray meets anything. A ground triangle seen from its
 * back covers nothing, as the ground's material draws none.
 */
function throughTheGround(frame: Frame): { readonly met: number; readonly through: number } {
  const drawn = drawnOf(frame);
  const rig = cameraRig(frame.camera);
  const met = new Uint8Array(CELLS_ACROSS * CELLS_DOWN);
  for (let triangle = 0; triangle < drawn.count; triangle += 1) {
    const corners: { right: number; up: number; depth: number }[] = [];
    for (let k = 0; k < 3; k += 1) {
      const at = triangle * 9 + k * 3;
      const from = fromTheEye(rig, {
        x: drawn.corners[at] as number,
        y: drawn.corners[at + 1] as number,
        z: drawn.corners[at + 2] as number,
      });
      if (from !== undefined) corners.push(from);
    }
    // What is left of it in front of the near plane.
    const shown: { x: number; y: number }[] = [];
    const show = (right: number, up: number, depth: number): void => {
      shown.push({
        x: ((right / depth / SPREAD + 1) / 2) * CELLS_ACROSS,
        y: ((1 - up / depth / TILT) / 2) * CELLS_DOWN,
      });
    };
    corners.forEach((here, k) => {
      const next = corners[(k + 1) % corners.length] as typeof here;
      const isShown = here.depth >= NEAR_PLANE_METRES;
      if (isShown) show(here.right, here.up, here.depth);
      if (isShown === next.depth >= NEAR_PLANE_METRES) return;
      const t = (NEAR_PLANE_METRES - here.depth) / (next.depth - here.depth);
      show(
        here.right + (next.right - here.right) * t,
        here.up + (next.up - here.up) * t,
        NEAR_PLANE_METRES,
      );
    });
    for (let k = 1; k + 1 < shown.length; k += 1) {
      const [a, b, c] = [shown[0], shown[k], shown[k + 1]] as [
        (typeof shown)[number],
        (typeof shown)[number],
        (typeof shown)[number],
      ];
      // Down the view is up here, so the front's corners run the other way.
      const area = (b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y);
      if (area === 0 || (area > 0 && drawn.row[triangle] !== -1)) continue;
      const x1 = Math.min(CELLS_ACROSS, Math.max(a.x, b.x, c.x));
      const y1 = Math.min(CELLS_DOWN, Math.max(a.y, b.y, c.y));
      for (let y = Math.max(0, Math.floor(Math.min(a.y, b.y, c.y))); y < y1; y += 1) {
        for (let x = Math.max(0, Math.floor(Math.min(a.x, b.x, c.x))); x < x1; x += 1) {
          const px = x + 0.5;
          const py = y + 0.5;
          const u = ((b.x - px) * (c.y - py) - (c.x - px) * (b.y - py)) / area;
          const v = ((c.x - px) * (a.y - py) - (a.x - px) * (c.y - py)) / area;
          if (u >= 0 && v >= 0 && u + v <= 1) met[y * CELLS_ACROSS + x] = 1;
        }
      }
    }
  }
  let through = 0;
  for (let x = 0; x < CELLS_ACROSS; x += 1) {
    let isUnderGround = false;
    for (let y = 0; y < CELLS_DOWN; y += 1) {
      if (met[y * CELLS_ACROSS + x] === 1) isUnderGround = true;
      else if (isUnderGround) through += 1;
    }
  }
  return { met: met.reduce((sum, each) => sum + each, 0), through };
}

/**
 * Turns back at one point. At 172° the turned rows end against a drawn row
 * of the way back that is not their anchor; at 160°, coming up to the turn,
 * they start against a drawn row of the way out that is not. ⚠️ Since #4986 a
 * turn of 160° alone has no turned rows, both its legs being drawn: one with a
 * second corner 50 m past it has them still.
 */
const REVERSALS: readonly (readonly [string, Fixture])[] = [
  ['a 172° turn to the right at one point', { profile: reversalRoute(172, 'right') }],
  ['a 172° turn to the left at one point', { profile: reversalRoute(172, 'left') }],
  [
    'a 160° turn to the right with a corner past it',
    { profile: turnThenCornerRoute(160, 130, 50), turn: 1_000 },
  ],
];

/**
 * The returns that are not drawn apart from the way out, so that their rows
 * are sunk. ⚠️ Not the return 4 m or 6 m over: 17 sunk rows and none over the
 * 73 frames, against hundreds here, so a claim about skirts would be
 * about nothing there.
 */
const OUT_AND_BACKS: readonly (readonly [string, Fixture])[] = [
  ['an out-and-back, the return on the way out', { profile: outAndBackRoute() }],
  ['an out-and-back, the return 3 m over', { profile: outAndBackRoute({ offset: 3 }) }],
];

describe('no quad is drawn between two sheets of the ground — #4599', () => {
  it.each([
    ...REVERSALS,
    ...OUT_AND_BACKS,
    ['the coast turnaround, the return 3 m over', coastReversal(3)] as const,
    ['a road that turns back twice, 20 m apart', twiceBackRoute()] as const,
  ])(
    'draws no triangle on a sunk row, and none between two rows that are not one sheet: %s',
    (_name, fixture) => {
      const turn = turnOf(fixture);
      let apart = 0;
      let joining = 0;
      for (const from of RIDER) {
        const frame = frameAt(fixture, turn + from);
        const mesh = frame.terrain.mesh;
        const drawn = drawnOf(frame);
        const isOneSheet = oneSheet(mesh);
        for (let row = 0; row + 1 < mesh.rows; row += 1) {
          if (!isOneSheet(row)) apart += 1;
        }
        for (let triangle = 0; triangle < drawn.count; triangle += 1) {
          if (drawn.row[triangle] !== -1 && !isOnOneSheet(drawn, triangle, mesh, isOneSheet)) {
            joining += 1;
          }
        }
      }
      // Non-vacuity: the frames hold pairs of rows that are not one sheet.
      // Before the fix every one of them had its quads in the index list:
      // 51 792 triangles over these frames on each 172° turn, 1 200 at 160°
      // and 32 640 on the road that turns back twice.
      expect(apart).toBeGreaterThan(10);
      expect(joining).toBe(0);
    },
  );
});

describe('the ground coming up to a turnaround, from the chase camera — #4599', () => {
  it.each([...REVERSALS.slice(0, 2), ...OUT_AND_BACKS])(
    'shows no sunk row’s skirt from 300 m before the turn to 100 m after it: %s',
    (_name, fixture) => {
      // Before the fix, on the 172° turns: 51 triangles of skirt in view
      // over the 73 frames to the right, from the first of them — 200 m and
      // more tall, seen through the wedge with no ground beside the far end
      // of the corridor, and 45 m ahead with the rider 50 m before the turn
      // — and 3 to the left. On the out-and-backs none was in view, and they
      // are held so that none comes to be.
      const turn = turnOf(fixture);
      let seen = 0;
      let sunk = 0;
      let worst = Number.NaN;
      for (const from of RIDER) {
        const frame = skirtsInView(frameAt(fixture, turn + from));
        if (frame.seen > 0 && Number.isNaN(worst)) worst = from;
        seen += frame.seen;
        sunk += frame.sunk;
      }
      expect(sunk).toBeGreaterThan(50);
      expect(seen, `first with the rider ${String(worst)} m from the turn`).toBe(0);
    },
  );

  describe.each(OUT_AND_BACKS)(
    'lays no two sheets of ground within depth-fight distance of each other: %s',
    (_name, fixture) => {
      // Before the fix: 4 points of the view over the 73 frames with the
      // return on the way out, and 5 with it 3 m over, each on a quad of a
      // sunk row.
      let fights = 0;
      const ride = upToTheTurn(fixture, (frame) => {
        const { points, any } = depthFights(frame, () => true);
        // Non-vacuity: the view is sampled.
        expect(points).toBeGreaterThan(9_000);
        fights += any;
      });

      it('over the first half of the frames', () => {
        ride.to(1);
        expect(fights).toBe(0);
      });

      it('over all of them', () => {
        ride.end();
        expect(fights).toBe(0);
      });
    },
  );

  describe.each([
    ...REVERSALS,
    ['the coast turnaround, the return 3 m over', coastReversal(3)] as const,
  ])(
    'lays no ground hung between two sheets within depth-fight distance of other ground: %s',
    (_name, fixture) => {
      // Before the fix, summed over the 73 frames: 531 points of the view on
      // the 172° turn to the right and 484 to the left — most of them the
      // sheet from the turned ground's last row to the far pass's first
      // drawn row, lying on the way out's ground — 153 at 160° and 5 on the
      // coast.
      // ⚠️ Not every pair: two passes that are each drawn whole still fight
      // along the line between them (73 points to the right and 55 to the
      // left, with the fix), which is this file's header's first exclusion.
      let joining = 0;
      let turnedFrames = 0;
      const ride = upToTheTurn(fixture, (frame) => {
        if (frame.terrain.mesh.turned !== undefined) turnedFrames += 1;
        joining += depthFights(frame, oneSheet(frame.terrain.mesh)).joining;
      });

      it('over the first half of the frames', () => {
        ride.to(1);
        expect(joining).toBe(0);
      });

      it('over all of them', () => {
        ride.end();
        // Non-vacuity: frames that hold a turning point's rows — 25 of the 73
        // at 160°, and more than twice that on the others.
        expect(turnedFrames).toBeGreaterThan(20);
        expect(joining).toBe(0);
      });
    },
  );
});

describe('the step at each end of the turned ground is filled — #4599', () => {
  // Each frame's bound is `origin/main`'s own count over the same rays, before
  // any of #4599, by metres from the turn: openings of its own at 151°, 156°
  // and 160° within 20 m of it (#4703), and none anywhere on the others.
  // Leaving the quads out and filling nothing gave 1 024 rays in all at 160°
  // against main's 290, and 704, 1 013 and 898 on the last three against none.
  it.each([
    [
      'a 151° turn to the right at one point',
      { profile: reversalRoute(151, 'right') },
      { [-20]: 15, [-10]: 135, 0: 441 },
    ],
    [
      'a 156° turn to the left at one point',
      { profile: reversalRoute(156, 'left') },
      // None at −30, where #4599 left one of its own: a hole about a metre
      // long and a hand high beside the tip, between the two passes' inside
      // edges, that main's sheet stood behind. #4703 closed it (§ below).
      { [-20]: 10, [-10]: 55, 0: 1, 10: 69 },
    ],
    [
      'a 160° turn to the right at one point',
      { profile: reversalRoute(160, 'right') },
      { [-20]: 5, [-10]: 36, 10: 249 },
    ],
    ['a 172° turn to the right at one point', { profile: reversalRoute(172, 'right') }, {}],
    ['a 172° turn to the left at one point', { profile: reversalRoute(172, 'left') }, {}],
    ['an out-and-back, the return 1 m over', { profile: outAndBackRoute({ offset: 1 }) }, {}],
  ] as const)(
    'shows no more through the ground than main did, 200 m before the turn to 100 m after it: %s',
    (_name, fixture, onMain: Readonly<Record<number, number>>) => {
      // ⚠️ 200 m before the turn and not 300: from further back the far end
      // of the corridor is in view, 220 m ahead and more, which a sunk row's
      // skirt used to stand beside. #4703's cases below hold those frames.
      const turn = turnOf(fixture);
      const more: string[] = [];
      for (let from = -200; from <= 100; from += 10) {
        const frame = throughTheGround(frameAt(fixture, turn + from));
        // Non-vacuity: a third of the view and more is ground and road.
        expect(frame.met).toBeGreaterThan((CELLS_ACROSS * CELLS_DOWN) / 3);
        const bound = onMain[from] ?? 0;
        if (frame.through > bound) {
          more.push(`${String(from)} m: ${String(frame.through)} against ${String(bound)}`);
        }
      }
      expect(more).toEqual([]);
    },
  );

  // `true` where the cap goes on past where its anchor’s ground stops.
  it.each([
    [
      'a 156° turn with a corner the other way past it',
      { profile: turnThenCornerRoute(156, -130, 50), turn: 1_000 },
      true,
    ],
    [
      'a 160° turn with a corner the other way past it',
      { profile: turnThenCornerRoute(160, -130, 50), turn: 1_000 },
      true,
    ],
    ['a 172° turn to the right at one point', { profile: reversalRoute(172, 'right') }, false],
    ['an out-and-back, the return 1 m over', { profile: outAndBackRoute({ offset: 1 }) }, false],
  ] as const)(
    'brings the turned ground to its anchor’s own height at both ends: %s',
    (_name, fixture, reaches) => {
      // Filled and nothing else, the step was a striped cliff across the
      // fields, up to 38 m tall and 4 % of the view at 156° to the left, where
      // main drew an ordinary hill.
      const turn = turnOf(fixture);
      let asked = 0;
      let tallest = 0;
      let past = 0;
      for (const from of [-150, -110, -70, -40]) {
        const frame = frameAt(fixture, turn + from);
        const mesh = frame.terrain.mesh;
        const { turned, vertices } = mesh;
        if (turned === undefined) continue;
        const columns = vertices.length / 3 / mesh.rows / 2;
        const at = (row: number, side: number, column: number, k: number): number =>
          vertices[((row * 2 + side) * columns + column) * 3 + k] as number;
        for (let row = 0; row < mesh.rows; row += 1) {
          if (turned.roles[row] !== TURNED_ROW) continue;
          const anchor = turned.anchor[row] as number;
          const angle = turned.angle[row] as number;
          const side = angle === 0 ? 0 : Math.abs(angle - Math.PI) < 1e-9 ? 1 : undefined;
          if (side === undefined) continue;
          const centre = frame.corridor.centre[anchor] as {
            readonly x: number;
            readonly z: number;
          };
          const out = (which: number, on: number, column: number): number =>
            Math.hypot(at(which, on, column, 0) - centre.x, at(which, on, column, 2) - centre.z);
          // Past where the anchor's ground stops, the cap goes back to its own.
          if (out(row, 0, columns - 1) > out(anchor, side, columns - 1) + 1) {
            const stops = at(anchor, side, columns - 1, 1);
            past = Math.max(past, Math.abs(at(row, 0, columns - 1, 1) - stops));
          }
          // The anchor's ground on that side, under each of the cap's columns it reaches.
          for (let column = 1; column < columns; column += 1) {
            const lateral = out(row, 0, column);
            for (let inner = 0; inner + 1 < columns; inner += 1) {
              const near = out(anchor, side, inner);
              const far = out(anchor, side, inner + 1);
              if (!(near < lateral - 0.01 && far >= lateral - 0.01)) continue;
              const share = (lateral - near) / (far - near);
              const height =
                at(anchor, side, inner, 1) * (1 - share) + at(anchor, side, inner + 1, 1) * share;
              tallest = Math.max(tallest, Math.abs(at(row, 0, column, 1) - height));
              asked += 1;
            }
          }
        }
      }
      // Non-vacuity: both ends, out across the fields.
      expect(asked).toBeGreaterThan(30);
      expect(tallest).toBeLessThan(0.05);
      if (reaches) expect(past).toBeGreaterThan(5);
    },
  );

  // Off the index list and not from the eye: the ground's material draws
  // no back, so which way the filling faces is half of what it does. The
  // caps at 151° have three rows and stand as they did; those at 168° are
  // cut short by the end of the corridor, or stand where the anchor's
  // ground stops short of theirs.
  const FILLED = [
    ['a 151° turn to the left', () => reversalRoute(151, 'left')],
    ['a 168° turn to the right', () => reversalRoute(168, 'right')],
    ['a 168° turn to the left', () => reversalRoute(168, 'left')],
    // #4594: the one of these with a first row before its anchor.
    ['a 172° turn to the right', () => reversalRoute(172, 'right')],
    ['a road that turns back twice, 40 m apart', () => twiceBackRoute(40).profile],
  ] as const;

  /** The ends whose filling is wrong on a route, and the ends with a step worth filling. */
  interface Filling {
    readonly wrong: readonly string[];
    readonly filled: ReadonlySet<string>;
  }
  const fillings = new Map<string, Filling>();

  /** Each route read once, by the first case that asks: a case a route, for time (#5187). */
  function fillingOn([name, route]: (typeof FILLED)[number]): Filling {
    const read = fillings.get(name);
    if (read !== undefined) return read;
    const filled = new Set<string>();
    const wrong: string[] = [];
    const profile = route();
    const turn = profile.totalDistance / 2;
    for (let from = -300; from <= 60; from += 10) {
      const frame = frameAt({ profile }, turn + from);
      const mesh = frame.terrain.mesh;
      const { turned, vertices } = mesh;
      if (turned === undefined) continue;
      const columns = vertices.length / 3 / mesh.rows / 2;
      const drawn = drawnOf(frame);
      for (let row = 0; row < mesh.rows; row += 1) {
        if (turned.roles[row] !== TURNED_ROW) continue;
        const angle = turned.angle[row] as number;
        const side = angle === 0 ? 0 : Math.abs(angle - Math.PI) < 1e-9 ? 1 : undefined;
        if (side === undefined) continue;
        const anchor = turned.anchor[row] as number;
        const way = turned.way[row] as number;
        const onCap = row * 2 * columns;
        const onAnchor = (anchor * 2 + side) * columns;
        // The cap's left side is a copy of its anchor's.
        const copy = onCap + columns;
        const centre = frame.corridor.centre[anchor] as {
          readonly x: number;
          readonly z: number;
        };
        // Out along the cross-section the two edges share, from the cap's last column…
        const far = (onCap + columns - 1) * 3;
        const outX = (vertices[far] as number) - centre.x;
        const outZ = (vertices[far + 2] as number) - centre.z;
        const long = Math.hypot(outX, outZ);
        const out = (vertex: number): number =>
          (((vertices[vertex * 3] as number) - centre.x) * outX +
            ((vertices[vertex * 3 + 2] as number) - centre.z) * outZ) /
          long;
        // …and square to it, to the side the cap lies on.
        const right = side === 0 ? 1 : -1;
        const capX = (outZ / long) * right * way;
        const capZ = (-outX / long) * right * way;
        // The face between the two edges, by the shoelace rule: above
        // nought where the cap stands higher.
        const edge = [
          ...Array.from({ length: columns }, (_, column) => onAnchor + column),
          ...Array.from({ length: columns }, (_, column) => onCap + columns - 1 - column),
        ];
        let step = 0;
        edge.forEach((vertex, at) => {
          const next = edge[(at + 1) % edge.length] as number;
          step +=
            (out(vertex) * (vertices[next * 3 + 1] as number) -
              out(next) * (vertices[vertex * 3 + 1] as number)) /
            2;
        });
        // And what is drawn between them, by which way its front is.
        const isOn = (vertex: number, first: number): boolean =>
          vertex >= first && vertex < first + columns;
        let face = 0;
        for (let triangle = 0; triangle < drawn.count; triangle += 1) {
          if (drawn.row[triangle] === -1) continue;
          const corners = [0, 1, 2].map((k) => drawn.vertex[triangle * 3 + k] as number);
          if (
            !corners.some((vertex) => isOn(vertex, onCap)) ||
            !corners.every(
              (vertex) =>
                isOn(vertex, onCap) || isOn(vertex, onAnchor) || (side === 1 && isOn(vertex, copy)),
            ) ||
            corners.every((vertex) => isOn(vertex, onCap))
          ) {
            continue;
          }
          const [nx, , nz] = normalOf(drawn, triangle);
          face -= (nx * capX + nz * capZ) / 2;
        }
        if (Math.abs(face - step) > 0.5 + 0.01 * Math.abs(step)) {
          wrong.push(`${String(from)} m, row ${String(row)}: ${String(face)} for ${String(step)}`);
        }
        // Beside its anchor, a cap's row is joined to it by the grid.
        if (Math.abs(step) < 5 || Math.abs(anchor - row) === 1) continue;
        const which = `${side === 0 ? 'first' : 'last'} row, ${way === 1 ? 'after' : 'before'} its anchor`;
        filled.add(which);
      }
    }
    const found: Filling = { wrong, filled };
    fillings.set(name, found);
    return found;
  }

  it.each(FILLED)(
    'fills what step is left, its front to the lower ground, at both ends of every cap: %s',
    (...route) => {
      expect(fillingOn(route).wrong).toEqual([]);
    },
  );

  it('and those caps have steps worth filling at each of the four ends a cap can have', () => {
    const ends = new Set(FILLED.flatMap((route) => [...fillingOn(route).filled]));
    expect([...ends].sort()).toEqual([
      'first row, after its anchor',
      'first row, before its anchor',
      'last row, after its anchor',
      'last row, before its anchor',
    ]);
  });
});

describe('the far pass’s ground lies under the rider’s own — #4703', () => {
  // Both passes drawn whole: what is counted is every two sheets in view too
  // near each other for the depth buffer to tell which is in front, over the
  // 73 frames. `main` read 110, 95 and 68.
  describe.each([
    ['156° to the left', { profile: reversalRoute(156, 'left') }, 40],
    ['160° to the left', { profile: reversalRoute(160, 'left') }, 45],
    ['163° to the right', { profile: reversalRoute(163, 'right') }, 27],
  ] as const)('a turn of %s', (_name, fixture, bound) => {
    let points = 0;
    let fought = 0;
    const ride = upToTheTurn(fixture, (frame) => {
      const seen = depthFights(frame, () => true);
      points += seen.points;
      fought += seen.any;
    });

    it('over the first half of the frames', () => {
      ride.to(1);
      expect(fought).toBeLessThan(bound);
    });

    it('over all of them', () => {
      ride.end();
      expect(points).toBeGreaterThan(100_000);
      expect(fought).toBeLessThan(bound);
    });
  });
});

describe('the ground beside the far pass’s road, from the chase camera — #4703', () => {
  // Two openings that a sunk row's skirt stood behind until #4599 stopped
  // drawing those, both read with `throughTheGround`'s rays as the cases
  // above are, at the angles and distances none of them covers.
  it.each([
    ['a 163° turn to the right at one point', { profile: reversalRoute(163, 'right') }],
    ['a 163° turn to the left at one point', { profile: reversalRoute(163, 'left') }],
    ['a 156° turn to the left at one point', { profile: reversalRoute(156, 'left') }],
  ] as const)(
    'shows nothing through the ground beside the road, 60 m to 30 m before the turn: %s',
    (_name, fixture) => {
      // The far pass's road is drawn sheared where its points were moved
      // (`landform.ts` §`vergeShare`), so its verge stood up to 0.7 m nearer
      // its centreline than the rider's pass's ground kept off: a hole beside
      // the road 5 m from the camera. On `origin/main`, by metres from the
      // turn: 1, 1, 2, 4, 4, 10 and 29 rays at 163° to the right from −58 to
      // −34; 2, 1 and 1 from −40 to −36 to the left; and 1 at −30 at 156°.
      const turn = turnOf(fixture);
      const through: string[] = [];
      for (let from = -60; from <= -30; from += 2) {
        const frame = throughTheGround(frameAt(fixture, turn + from));
        // Non-vacuity: a third of the view and more is ground and road.
        expect(frame.met).toBeGreaterThan((CELLS_ACROSS * CELLS_DOWN) / 3);
        if (frame.through > 0) through.push(`${String(from)} m: ${String(frame.through)}`);
      }
      expect(through).toEqual([]);
    },
  );

  // Every 2 m from 6 m to 40 m past the turn: rays in all, on `main` and the
  // most there may be now. The corridor starts on the pass just ridden, beside
  // the rider, and its ground ended there on an edge with nothing behind it
  // (`landform.ts` §`runOnBehind`, #4594).
  it.each([
    ['165° to the right', { profile: reversalRoute(165, 'right') }, 515, 300],
    ['167° to the right', { profile: reversalRoute(167, 'right') }, 667, 253],
    ['168° to the right', { profile: reversalRoute(168, 'right') }, 567, 117],
    ['170° to the right', { profile: reversalRoute(170, 'right') }, 96, 39],
  ] as const)(
    'closes the ground beside a rider past a turn of %s',
    (_name, fixture, onMain, most) => {
      const turn = turnOf(fixture);
      let through = 0;
      for (let from = 6; from <= 40; from += 2) {
        const frame = throughTheGround(frameAt(fixture, turn + from));
        expect(frame.met).toBeGreaterThan((CELLS_ACROSS * CELLS_DOWN) / 3);
        through += frame.through;
      }
      expect(through).toBeLessThanOrEqual(most);
      expect(most).toBeLessThan(onMain);
    },
  );

  // `[rays in all, most in one frame]` over the 51 frames, on `origin/main`
  // and now. What is left is the cut END of the far pass's road, which has no
  // ground under it and is no one's yet: seen from in front, a slot the
  // verge's 0.25 m high. Since #4970 the slot of the first is seen whole 242 m
  // before its turn, and not from 240 m on: ground lay over the road there and
  // hid three of its four rays (148 in all until then).
  it.each([
    ['177° to the right', { profile: reversalRoute(177, 'right') }, [1309, 219], [151, 49]],
    ['172° to the right', { profile: reversalRoute(172, 'right') }, [1984, 139], [174, 28]],
    ['172° to the left', { profile: reversalRoute(172, 'left') }, [2366, 194], [100, 16]],
    ['167° to the right', { profile: reversalRoute(167, 'right') }, [1601, 89], [151, 26]],
    ['163° to the right', { profile: reversalRoute(163, 'right') }, [1492, 87], [94, 13]],
    ['163° to the left', { profile: reversalRoute(163, 'left') }, [4284, 176], [90, 11]],
    ['156° to the left', { profile: reversalRoute(156, 'left') }, [3620, 154], [367, 47]],
  ] as const)(
    'draws the ground beside the far end of the corridor, every 2 m from 300 m to 200 m before a turn of %s',
    (_name, fixture, _onMain, left) => {
      // Between the far pass's last cross-section and the last of the rider's
      // rows that its road does not stop there was a wedge with no ground,
      // out to the ground's reach (`landform.ts` §`joinFarEnd`): a pale band
      // 60 m ahead and to the side with the rider 230 m before a 172° turn.
      // ⚠️ Every 2 m and not every 10: the edge the far end is laid along
      // moves from one of the rider's rows to the next as the rider comes up,
      // and nothing may come and go with it.
      const turn = turnOf(fixture);
      let all = 0;
      let most = 0;
      for (let from = -300; from <= -200; from += 2) {
        const frame = throughTheGround(frameAt(fixture, turn + from));
        // Non-vacuity: a third of the view and more is ground and road.
        expect(frame.met).toBeGreaterThan((CELLS_ACROSS * CELLS_DOWN) / 3);
        all += frame.through;
        most = Math.max(most, frame.through);
      }
      // What the bounds are bounds on: an eighth of `origin/main`'s rays or
      // fewer in all, and fewer in any one frame. The table's third column is
      // main's, kept beside them to be read, not asserted: no change to
      // `landform.ts` can move a number written here.
      expect(all).toBeLessThanOrEqual(left[0]);
      expect(most).toBeLessThanOrEqual(left[1]);
    },
  );

  it('lays the far end’s ground along one straight edge, from its own verge to the corner of the rider’s pass’s', () => {
    // Read off the mesh the renderer is handed, 230 m before a 172° turn.
    const fixture = { profile: reversalRoute(172, 'right') };
    const frame = frameAt(fixture, fixture.profile.totalDistance / 2 - 230);
    const mesh = frame.terrain.mesh;
    const { vertices, colours } = mesh;
    const columns = vertices.length / 3 / mesh.rows / 2;
    const last = mesh.rows - 1;
    type Three = readonly [number, number, number];
    const three = (of: Float32Array, row: number, side: number, column: number): Three => {
      const vertex = ((row * 2 + side) * columns + column) * 3;
      return [of[vertex] as number, of[vertex + 1] as number, of[vertex + 2] as number];
    };
    const at = (row: number, side: number, column: number): Three =>
      three(vertices, row, side, column);
    const end = frame.corridor.centre[last] as { readonly x: number; readonly z: number };
    // The side whose outermost point is another row's own: the corner.
    const corners = [0, 1].flatMap((side) => {
      const [x, y, z] = at(last, side, columns - 1);
      const found: Three[] = [];
      for (let row = 0; row < last - 1; row += 1) {
        for (let other = 0; other < 2; other += 1) {
          const [ox, oy, oz] = at(row, other, columns - 1);
          if (ox === x && oy === y && oz === z) found.push([side, row, other]);
        }
      }
      return found;
    });
    expect(corners.length).toBe(1);
    const [side, row, other] = corners[0] as Three;
    // The edge: from the end of the row after that one, which the road stopped.
    const from = at(row + 1, other, columns - 1);
    const to = at(row, other, columns - 1);
    const length = Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]);
    expect(length).toBeGreaterThan(300);
    // And the edge's colours, which the ground on its other side is drawn in.
    const tint = three(colours, row + 1, other, columns - 1);
    const tinted = three(colours, row, other, columns - 1);
    let shades = 0;
    let before = 0;
    for (let column = 2; column < columns; column += 1) {
      const [x, y, z] = at(last, side, column);
      const along =
        ((x - from[0]) * (to[0] - from[0]) +
          (y - from[1]) * (to[1] - from[1]) +
          (z - from[2]) * (to[2] - from[2])) /
        (length * length);
      // On the edge, height and all, to a 32-bit float's millimetre, and in
      // order along it.
      const off = Math.hypot(
        x - from[0] - (to[0] - from[0]) * along,
        y - from[1] - (to[1] - from[1]) * along,
        z - from[2] - (to[2] - from[2]) * along,
      );
      expect(off, `column ${String(column)}`).toBeLessThan(1e-3);
      expect(along, `column ${String(column)}`).toBeGreaterThan(before);
      before = along;
      const colour = three(colours, last, side, column);
      for (let k = 0; k < 3; k += 1) {
        const edge = (tint[k] as number) + ((tinted[k] as number) - (tint[k] as number)) * along;
        expect(colour[k], `column ${String(column)}`).toBeCloseTo(edge, 4);
        // Non-vacuity: not the colour the row's other side has in that column.
        const own = three(colours, last, 1 - side, column)[k] as number;
        if (Math.abs(own - edge) > 1e-3) shades += 1;
      }
    }
    expect(shades).toBeGreaterThan(0);
    expect(before).toBeCloseTo(1, 9);
    // And its first column as far out as its own verge's foot, on the verge's
    // side of its road: nothing of it under the road.
    const foot = at(last, side, 1);
    const first = at(last, side, 2);
    const out = Math.hypot(foot[0] - end.x, foot[2] - end.z);
    expect(out).toBeCloseTo(ROAD_CLEARANCE_METRES, 3);
    expect(
      ((first[0] - end.x) * (foot[0] - end.x) + (first[2] - end.z) * (foot[2] - end.z)) / out,
    ).toBeCloseTo(ROAD_CLEARANCE_METRES, 3);
  });

  it('lays the far end’s ground beside the rider’s pass’s and not under it: 300 m and 290 m before a 168° turn', () => {
    // Laid along the rider's last unstopped ROW and not along the edge its
    // ground ends on, the far pass's ground lay under the fan between that row
    // and the next, a few millimetres from it: 12 and 22 points within
    // depth-fight distance on these two frames. The bound is `origin/main`'s.
    const fixture = { profile: reversalRoute(168, 'right') };
    const turn = turnOf(fixture);
    const [first, second] = [-300, -290].map(
      (from) => depthFights(frameAt(fixture, turn + from), () => true).any,
    ) as [number, number];
    expect(first).toBeLessThanOrEqual(9);
    expect(second).toBeLessThanOrEqual(7);
  });
});

describe('the ground where the far pass’s road begins — #4599', () => {
  it.each([
    ['a 168° turn to the right at one point', { profile: reversalRoute(168, 'right') }] as const,
    ...REVERSALS,
  ])(
    'is drawn up to the end of that road, from 200 m before the turn to the turn: %s',
    (_name, fixture) => {
      // The sheet from the turned ground to the far pass's first drawn row
      // was the only thing over a wedge beside that row, which the nearer
      // pass's ground was kept out of by the clearance round the END of the
      // far pass's road (`landform.ts` §`clearReach`). With the sheet gone
      // and the clearance as it was, 1 point of the view had nothing under
      // it over these frames at 168°, and 23 and 22 on the 172° turns.
      const turn = turnOf(fixture);
      let bare = 0;
      const seen: string[] = [];
      let frames = 0;
      for (const from of RIDER) {
        if (from < -200 || from > 0) continue;
        const frame = bareInView(frameAt(fixture, turn + from));
        // Non-vacuity: the view is sampled.
        expect(frame.points).toBeGreaterThan(2_000);
        bare += frame.bare;
        if (frame.bare > 0) seen.push(`${String(from)}:${String(frame.bare)}`);
        frames += 1;
      }
      expect(frames).toBeGreaterThan(40);
      expect(bare, seen.join(' ')).toBe(0);
    },
  );
});

describe('what stands on the ground stands on ground that is drawn — #4599', () => {
  /**
   * The middle of every triangle of a pair of rows the index list leaves
   * out, where it has any area in plan: a point over a quad that is not
   * drawn. With what is drawn over it — the highest drawn ground triangle's
   * height, `NaN` where there is none.
   */
  function overUndrawnQuads(frame: Frame): { readonly points: number[]; readonly top: number[] } {
    const mesh = frame.terrain.mesh;
    const drawn = drawnOf(frame);
    const ground = cellsOf(drawn, (triangle) => drawn.row[triangle] !== -1);
    const isOneSheet = oneSheet(mesh);
    const perRow = mesh.vertices.length / 3 / mesh.rows;
    const columns = perRow / 2;
    const points: number[] = [];
    const top: number[] = [];
    for (let row = 0; row + 1 < mesh.rows; row += 1) {
      if (isOneSheet(row)) continue;
      for (let side = 0; side < 2; side += 1) {
        for (let band = 0; band + 1 < columns; band += 1) {
          const a = row * perRow + side * columns + band;
          for (const [p, q, r] of [
            [a, a + 1, a + perRow],
            [a + 1, a + perRow + 1, a + perRow],
          ] as const) {
            const at = (vertex: number, k: number): number =>
              mesh.vertices[vertex * 3 + k] as number;
            const area =
              (at(q, 0) - at(p, 0)) * (at(r, 2) - at(p, 2)) -
              (at(r, 0) - at(p, 0)) * (at(q, 2) - at(p, 2));
            if (!(Math.abs(area) > 1)) continue;
            const x = (at(p, 0) + at(q, 0) + at(r, 0)) / 3;
            const z = (at(p, 2) + at(q, 2) + at(r, 2)) / 3;
            let highest = Number.NaN;
            const [from, to] = cellAt(ground, x, z);
            for (let item = from; item < to; item += 1) {
              const height = heightOver(drawn, ground.items[item] as number, x, z);
              if (!Number.isNaN(height) && !(height <= highest)) highest = height;
            }
            points.push(x, z);
            top.push(highest);
          }
        }
      }
    }
    return { points, top };
  }

  /** Frames with a skirt and with the sheet past the turned ground: the 172° turn, coming up to it. */
  const FROM_THE_TURN = [-300, -230, -160, -50];

  it('stands scenery on the highest drawn ground, and on none where none is drawn', () => {
    const fixture = { profile: reversalRoute(172, 'right') };
    const turn = turnOf(fixture);
    let asked = 0;
    let bare = 0;
    for (const from of FROM_THE_TURN) {
      const frame = frameAt(fixture, turn + from);
      const { points, top } = overUndrawnQuads(frame);
      const read = groundHeightsUnder(frame.terrain.mesh, points, new Float64Array(top.length));
      top.forEach((height, point) => {
        asked += 1;
        if (Number.isNaN(height)) {
          bare += 1;
          expect(read[point], `rider ${String(from)} m, point ${String(point)}`).toBeNaN();
        } else {
          // `groundHeightsUnder` takes a point a millionth of a triangle
          // outside it; the triangles here are up to 420 m long.
          expect(read[point], `rider ${String(from)} m, point ${String(point)}`).toBeCloseTo(
            height,
            2,
          );
        }
      });
    }
    // Non-vacuity: points over quads that are not drawn, some over no other ground.
    expect(asked).toBeGreaterThan(200);
    expect(bare).toBeGreaterThan(0);
  });

  it.each([
    ['172° to the right', { profile: reversalRoute(172, 'right') }],
    ['172° to the left', { profile: reversalRoute(172, 'left') }],
    ['163° to the right', { profile: reversalRoute(163, 'right') }],
  ] as const)(
    'reads the ground beside the far end of the corridor, 300 m to 200 m before a turn of %s — #4703',
    (_name, fixture) => {
      // The corridor's last row is laid along the edge of the rider's pass's
      // ground (`landform.ts` §`joinFarEnd`), up to 90 m past its own
      // cross-section, and the reader asks a pair of rows only between their
      // cross-sections: streets, footways, parked cars and buildings there
      // stood on nothing, over ground that was drawn. Every triangle that
      // pair draws face up is asked at its middle.
      const turn = turnOf(fixture);
      let square = 0;
      const unread: string[] = [];
      for (let from = -300; from <= -200; from += 10) {
        const frame = frameAt(fixture, turn + from);
        const mesh = frame.terrain.mesh;
        const drawn = drawnOf(frame);
        const points: number[] = [];
        const heights: number[] = [];
        for (let triangle = 0; triangle < drawn.count; triangle += 1) {
          if (drawn.row[triangle] !== mesh.rows - 2) continue;
          const up = normalOf(drawn, triangle)[1];
          // Half a square metre in plan or more: a point well inside it.
          if (!(up > 1)) continue;
          const middle = (k: number): number =>
            ((drawn.corners[triangle * 9 + k] as number) +
              (drawn.corners[triangle * 9 + 3 + k] as number) +
              (drawn.corners[triangle * 9 + 6 + k] as number)) /
            3;
          points.push(middle(0), middle(2));
          heights.push(middle(1));
          square += up / 2;
        }
        const read = groundHeightsUnder(mesh, points, new Float64Array(heights.length));
        heights.forEach((height, point) => {
          // Or higher: another pass's ground may lie over it.
          if (!((read[point] as number) > height - 0.01)) {
            unread.push(`${String(from)} m: ${String(read[point])} for ${String(height)}`);
          }
        });
      }
      expect(unread).toEqual([]);
      // Non-vacuity: a wedge of ground, and not the 2 m between two rows.
      expect(square).toBeGreaterThan(20_000);
    },
  );

  it('lays a blob shadow on drawn ground, and on none where none is drawn', () => {
    const fixture = { profile: reversalRoute(172, 'right') };
    const turn = turnOf(fixture);
    let bare = 0;
    let risers = 0;
    for (const from of FROM_THE_TURN) {
      const frame = frameAt(fixture, turn + from);
      const { points, top } = overUndrawnQuads(frame);
      const into: GroundPoint = { y: 0, nx: 0, ny: 1, nz: 0 };
      const caster = blobCasters(1).casters[0] as BlobCaster;
      top.forEach((height, point) => {
        if (!Number.isNaN(height)) return;
        bare += 1;
        const found = groundUnder(
          frame.terrain.mesh,
          frame.corridor.centre,
          points[point * 2] as number,
          points[point * 2 + 1] as number,
          into,
        );
        expect(found, `rider ${String(from)} m, point ${String(point)}`).toBe(false);
        // And the search a caster's own blob makes, for the sheet it stands on.
        caster.x = points[point * 2] as number;
        caster.z = points[point * 2 + 1] as number;
        // At any height: no sheet is drawn here for it to be near.
        caster.y = frame.corridor.centre[0]?.y ?? 0;
        const laid = groundUnderBlob(
          frame.terrain.mesh,
          frame.corridor.centre,
          { x: caster.x, z: caster.z, yaw: 0, halfAlong: 1, halfAcross: 1 },
          caster,
          into,
        );
        expect(laid, `rider ${String(from)} m, point ${String(point)}`).toBe(false);
      });
      // A pair that carries a riser is drawn too: 1 is the one byte that is not.
      const { mesh } = frame.terrain;
      const { centre } = frame.corridor;
      const perRow = mesh.vertices.length / 3 / mesh.rows;
      mesh.undrawn?.forEach((byte, row) => {
        if (byte < 2) return;
        risers += 1;
        // The middle of its quad between the seventh and eighth columns, out in the fields.
        const middle = (k: number): number =>
          [
            row * perRow + 6,
            row * perRow + 7,
            (row + 1) * perRow + 6,
            (row + 1) * perRow + 7,
          ].reduce((sum, vertex) => sum + (mesh.vertices[vertex * 3 + k] as number) / 4, 0);
        const x = middle(0);
        const z = middle(2);
        const where = `rider ${String(from)} m, pair ${String(row)}`;
        expect(groundUnder(mesh, centre, x, z, into), where).toBe(true);
        Object.assign(caster, { x, y: into.y, z });
        const spot = { x, z, yaw: 0, halfAlong: 1, halfAcross: 1 };
        expect(groundUnderBlob(mesh, centre, spot, caster, into), where).toBe(true);
        expect(Math.abs(into.y - caster.y), where).toBeLessThan(1);
      });
    }
    expect(bare).toBeGreaterThan(0);
    expect(risers).toBeGreaterThan(0);
  });
});
