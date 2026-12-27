// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The ground past an out-and-back's turnaround, from the frame's pass change
 * to the turn — #4594.
 *
 * The owner rode a group ride on an out-and-back in the realistic world and,
 * coming up to the turnaround, saw the scene flicker and tall vertical
 * striped walls stand across the fields. The frame changes which pass of the
 * road it draws when the camera's target rounds the turn, 25 m before it
 * (`terrain.ts` §`retracedRows`), and from there the way back's points near
 * the turn are moved onto the way out the rider is still on (§`towardTheRidersPass`,
 * #3061) — the owner's "it renders after the turnaround before the turnaround".
 *
 * Read off the frame the renderer is handed (`scene.ts` §`sceneFrame`): the
 * ground's triangles that face up (the ground's material culls the others)
 * and the road's, over points of the chase camera's 16 : 10 view. Measured
 * before the fix on `outAndBackRoute`, its return 1, 3 or 6 m over as a
 * recorded ride's is: from the pass change to the turn, no ground under
 * nearly every point of the view more than a few metres from the road. The
 * horizon ring is drawn first and writes no depth, so its segments stood in
 * the hole as walls, and the hole's edge moved from frame to frame with the
 * share of the move. `terrain.ts` §`corridorNormals` says why, and is the fix.
 */

import { describe, expect, it } from 'vitest';

import { metres, type RouteProfile } from '@onyourleft/domain';

import { cameraRig, horizontalSpread } from './camera';
import { outAndBackRoute, reversalRoute } from './route-fixtures-testing';
import { sceneFrame } from './scene';
import { atStartLine } from './simulation';
import { RETRACE_LOOK_AHEAD_METRES, corridorOrigin, type CorridorPoint } from './terrain';

/** The owner's tablet, 16 : 10: how far to each side the camera sees, per metre ahead. */
const SPREAD = horizontalSpread(16 / 10);

type Frame = ReturnType<typeof sceneFrame>;

function frameAt(profile: RouteProfile, odometer: number): Frame {
  const start = atStartLine(profile);
  return sceneFrame({
    profile,
    origin: corridorOrigin(profile),
    state: { ...start, ride: { ...start.ride, distance: metres(odometer) } },
  });
}

/** A triangle in plan, with its corners' heights. */
interface Triangle {
  readonly ax: number;
  readonly ay: number;
  readonly az: number;
  readonly bx: number;
  readonly by: number;
  readonly bz: number;
  readonly cx: number;
  readonly cz: number;
  readonly cy: number;
}

/**
 * The triangles of `indices` that face up — the side the ground's material
 * draws — skipping those with no area in plan. Written out here rather than
 * asked of `landform.ts`, so the oracle is not the code.
 */
function upTriangles(vertices: Float32Array, indices: Uint32Array, count: number): Triangle[] {
  const out: Triangle[] = [];
  for (let at = 0; at + 2 < count; at += 3) {
    const a = (indices[at] as number) * 3;
    const b = (indices[at + 1] as number) * 3;
    const c = (indices[at + 2] as number) * 3;
    const t: Triangle = {
      ax: vertices[a] as number,
      ay: vertices[a + 1] as number,
      az: vertices[a + 2] as number,
      bx: vertices[b] as number,
      by: vertices[b + 1] as number,
      bz: vertices[b + 2] as number,
      cx: vertices[c] as number,
      cy: vertices[c + 1] as number,
      cz: vertices[c + 2] as number,
    };
    // The y of (b − a) × (c − a): above nought, the front faces up.
    const up = (t.bz - t.az) * (t.cx - t.ax) - (t.bx - t.ax) * (t.cz - t.az);
    if (up > 1e-6) out.push(t);
  }
  return out;
}

/** Cells of {@link CELL_METRES} in plan, each with the triangles whose bounds touch it. */
const CELL_METRES = 8;

function cellsOf(triangles: readonly Triangle[]): Map<string, Triangle[]> {
  const cells = new Map<string, Triangle[]>();
  for (const t of triangles) {
    const x0 = Math.floor(Math.min(t.ax, t.bx, t.cx) / CELL_METRES);
    const x1 = Math.floor(Math.max(t.ax, t.bx, t.cx) / CELL_METRES);
    const z0 = Math.floor(Math.min(t.az, t.bz, t.cz) / CELL_METRES);
    const z1 = Math.floor(Math.max(t.az, t.bz, t.cz) / CELL_METRES);
    for (let x = x0; x <= x1; x += 1) {
      for (let z = z0; z <= z1; z += 1) {
        const key = `${String(x)},${String(z)}`;
        const list = cells.get(key);
        if (list === undefined) cells.set(key, [t]);
        else list.push(t);
      }
    }
  }
  return cells;
}

/** Whether any triangle lies over `(x, z)` in plan, edges included. */
function covered(cells: Map<string, Triangle[]>, x: number, z: number): boolean {
  const key = `${String(Math.floor(x / CELL_METRES))},${String(Math.floor(z / CELL_METRES))}`;
  for (const t of cells.get(key) ?? []) {
    const area = (t.bx - t.ax) * (t.cz - t.az) - (t.cx - t.ax) * (t.bz - t.az);
    const u = ((t.bx - x) * (t.cz - z) - (t.cx - x) * (t.bz - z)) / area;
    const v = ((t.cx - x) * (t.az - z) - (t.ax - x) * (t.cz - z)) / area;
    if (u >= -1e-9 && v >= -1e-9 && 1 - u - v >= -1e-9) return true;
  }
  return false;
}

/** How far `(x, z)` is from the drawn road's centreline in plan: its segments whose two ends are drawn. */
function fromDrawnRoad(frame: Frame, x: number, z: number): number {
  const { centre, retraced } = frame.corridor;
  let nearest = Number.POSITIVE_INFINITY;
  for (let row = 0; row + 1 < centre.length; row += 1) {
    if (retraced[row] === 1 || retraced[row + 1] === 1) continue;
    const from = centre[row] as CorridorPoint;
    const to = centre[row + 1] as CorridorPoint;
    const dx = to.x - from.x;
    const dz = to.z - from.z;
    const span = dx * dx + dz * dz;
    const t =
      span > 0 ? Math.min(1, Math.max(0, ((x - from.x) * dx + (z - from.z) * dz) / span)) : 0;
    nearest = Math.min(nearest, Math.hypot(x - from.x - dx * t, z - from.z - dz * t));
  }
  return nearest;
}

/** How far ahead of the camera's eye the view is judged, metres: past it the fog has the ground. */
const VIEW_METRES = 150;

/**
 * How far from the drawn road a point of the view with nothing under it is
 * still not this test's, metres: **10**. The pocket inside a return's U-turn,
 * between the two passes' road edges, is #3122's and #3150's.
 */
const BESIDE_ROAD_METRES = 10;

/** Points of the view with no ground and no road under them, further than {@link BESIDE_ROAD_METRES} from the road. */
function holesInView(frame: Frame): { readonly points: number; readonly holes: number } {
  const ground = frame.terrain.mesh;
  const rows = frame.corridor.centre.length;
  const cells = cellsOf([
    ...upTriangles(ground.vertices, ground.indices, ground.indices.length),
    // The road's surface: its lanes, not its centre-line marks.
    ...upTriangles(frame.corridor.vertices, frame.corridor.indices, (rows - 1) * 3 * 6),
  ]);
  const eye = cameraRig(frame.camera).eye;
  const { headingX, headingZ } = frame.camera;
  let points = 0;
  let holes = 0;
  for (let ahead = 2; ahead <= VIEW_METRES; ahead += 3) {
    for (let across = -VIEW_METRES; across <= VIEW_METRES; across += 3) {
      if (Math.abs(across) > ahead * SPREAD) continue;
      // Off the grid by a few centimetres, so no point lies on an edge.
      const x = eye.x + headingX * ahead - headingZ * across + 0.013;
      const z = eye.z + headingZ * ahead + headingX * across + 0.017;
      points += 1;
      if (covered(cells, x, z) || fromDrawnRoad(frame, x, z) <= BESIDE_ROAD_METRES) continue;
      holes += 1;
    }
  }
  return { points, holes };
}

/**
 * The rider's odometer, metres from the turn: 300 m before it to 100 m after,
 * every 2 m from 40 m before it to 10 m after, round the pass change and the
 * moved far pass, and every 20 m elsewhere.
 */
const RIDER: readonly number[] = (() => {
  const at: number[] = [];
  for (let from = -300; from < -40; from += 20) at.push(from);
  for (let from = -40; from <= 10; from += 2) at.push(from);
  for (let from = 20; from <= 100; from += 20) at.push(from);
  return at;
})();

/** The worst frame of a ride past the turn: its odometer from the turn and its holes. */
function worstFrame(
  profile: RouteProfile,
  judged: (frame: Frame) => boolean,
  rider: readonly number[] = RIDER,
): { readonly holes: number; readonly from: number; readonly judged: number } {
  const turn = profile.totalDistance / 2;
  let worst = { holes: 0, from: Number.NaN, judged: 0 };
  for (const from of rider) {
    const frame = frameAt(profile, turn + from);
    if (!judged(frame)) continue;
    const { points, holes } = holesInView(frame);
    // Non-vacuity: the view is sampled, not empty.
    expect(points).toBeGreaterThan(2_000);
    worst = {
      holes: Math.max(worst.holes, holes),
      from: holes > worst.holes ? from : worst.from,
      judged: worst.judged + 1,
    };
  }
  return worst;
}

describe('the ground past an out-and-back’s turnaround — #4594', () => {
  it.each([
    ['an out-and-back, the return 1 m over', outAndBackRoute({ offset: 1 })],
    ['an out-and-back, the return 3 m over', outAndBackRoute({ offset: 3 })],
    ['an out-and-back, the return 4 m over', outAndBackRoute({ offset: 4 })],
    ['an out-and-back, the return 6 m over', outAndBackRoute({ offset: 6 })],
    ['a 172° turn to the right at one point', reversalRoute(172, 'right')],
    ['a 172° turn to the left at one point', reversalRoute(172, 'left')],
  ])('keeps the ground in view drawn from the pass change to the turn: %s', (_name, profile) => {
    // The frames whose far pass is moved onto the rider's: from the pass
    // change, 25 m before the turn, to the turn. Before the fix the worst
    // frame had nothing under 2 755 to 2 763 of the view's 2 788 points on
    // the out-and-backs, and 408 and 511 on the 172° turns, 4 m before them.
    const worst = worstFrame(profile, (frame) => frame.corridor.unmoved !== undefined);
    expect(worst.holes, `${String(worst.from)} m from the turn`).toBe(0);
    // Non-vacuity: every 2 m from the change to the turn.
    expect(worst.judged).toBeGreaterThanOrEqual(Math.floor(RETRACE_LOOK_AHEAD_METRES / 2));
  });

  it.each([
    ['an out-and-back, the return 7.5 m over', outAndBackRoute({ offset: 7.5 })],
    ['an out-and-back, the return 8 m over', outAndBackRoute({ offset: 8 })],
    ['an out-and-back, the return 9 m over', outAndBackRoute({ offset: 9 })],
    ['an out-and-back, the return 10 m over', outAndBackRoute({ offset: 10 })],
    ['a 165° turn to the right at one point', reversalRoute(165, 'right')],
    ['a 165° turn to the left at one point', reversalRoute(165, 'left')],
    ['a 168° turn to the right at one point', reversalRoute(168, 'right')],
  ])(
    'keeps the ground in view drawn from 200 m before the turn to the turn, where both passes are drawn: %s',
    (_name, profile) => {
      // ⚠️ #4594's review. Here the far pass is drawn beside the rider's
      // until the pass change, and moved part of the way towards it from
      // as soon as the turn is in the corridor, 200 m and more before it.
      // Before `terrain.ts` §`TURN_MOVE_SLOPE` and `landform.ts`
      // §`stepsOffTheRoad`, the moved points stepped sideways out of the turn
      // and every cross-section crossing the step stopped 4 m out: up to 454
      // of the view's points with nothing under them on the 8 m return,
      // where the frames before the route's normals were used had none.
      // From 300 m to 200 m before the turn the view still has holes the move
      // does not make, the same before and after #4594: #4599's.
      const coming = RIDER.filter((from) => from >= -200 && from <= 0);
      const worst = worstFrame(profile, () => true, coming);
      expect(worst.holes, `${String(worst.from)} m from the turn`).toBe(0);
      // Non-vacuity: every frame of the 200 m, and the far pass moved in
      // them, which is what this reads.
      expect(worst.judged).toBe(coming.length);
      const turn = profile.totalDistance / 2;
      expect(frameAt(profile, turn - 120).corridor.unmoved).toBeDefined();
    },
  );

  it.each([1, 3])(
    'keeps the ground in view drawn from 300 m before the turn to 100 m after it, the return %i m over',
    (offset) => {
      // ⚠️ Not 4 m or 6 m over: there the view has holes the move does not
      // make, 20 m past the turn (4 m: 3 points) and 260 m before it (6 m:
      // 31 points), the same before and after this fix.
      const worst = worstFrame(outAndBackRoute({ offset }), () => true);
      expect(worst.holes, `${String(worst.from)} m from the turn`).toBe(0);
      expect(worst.judged).toBe(RIDER.length);
    },
  );
});

describe('the far pass moved towards the rider’s, without a step — #4594', () => {
  it.each([
    // Not 155°, where this was found: since #4986 both its legs are drawn where they are.
    ['a 165° turn to the right at one point', reversalRoute(165, 'right')],
    ['a 165° turn to the left at one point', reversalRoute(165, 'left')],
    ['an out-and-back, the return 10 m over', outAndBackRoute({ offset: 10 })],
  ])(
    'moves no drawn point more than a metre a metre further than its drawn neighbour, either way: %s',
    (_name, profile) => {
      // `terrain.ts` §`TURN_MOVE_SLOPE`, 1 m a metre, read off the frame:
      // each drawn point's move is how far `centre` lies from `unmoved`,
      // against the drawn point before it and after it along the road, an
      // undrawn point between passed over. On the one-point turns the step the
      // move makes comes at the turn's side of the moved run, which only the
      // pass back along the road holds (#4594's second review).
      const turn = profile.totalDistance / 2;
      let pairs = 0;
      let steepest = 0;
      for (const from of RIDER) {
        const { centre, unmoved, retraced } = frameAt(profile, turn + from).corridor;
        if (unmoved === undefined) continue;
        const moved = centre.map((point, row) => {
          const own = unmoved[row] as CorridorPoint;
          return Math.hypot(point.x - own.x, point.z - own.z);
        });
        let previous = -1;
        for (let row = 0; row < centre.length; row += 1) {
          if (retraced[row] === 1) continue;
          if (previous >= 0 && ((moved[row] as number) > 0 || (moved[previous] as number) > 0)) {
            const span = Math.abs(
              (centre[row] as CorridorPoint).along - (centre[previous] as CorridorPoint).along,
            );
            steepest = Math.max(
              steepest,
              Math.abs((moved[row] as number) - (moved[previous] as number)) / span,
            );
            pairs += 1;
          }
          previous = row;
        }
      }
      // Non-vacuity: moved points beside drawn ones.
      expect(pairs).toBeGreaterThan(100);
      expect(steepest).toBeLessThanOrEqual(1 + 1e-6);
    },
  );
});
