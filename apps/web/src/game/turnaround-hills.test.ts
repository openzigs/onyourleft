// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The hills beside the road stand still on the way to a turnaround — #4594,
 * #3146.
 *
 * Seen on a ride as the scene flickering. On `outAndBackRoute({ offset: 1 })`,
 * a level-sided way back one metre from the way out, the ground beside the
 * road 86 m before the turn stood 9.3 m higher in one frame than in the one
 * half a metre of riding before it, and fell again. `landform.ts`
 * §`seamReach` took the line between a point and the END of the far pass's
 * drawn road for the line between two legs (§`runEndHold`), and §`awaySide` a
 * road drawn on top of another for a leg beside it.
 *
 * Read by `groundHeightsUnder`, off the triangles the renderer is handed, at
 * places that stay where they are while the rider moves.
 */

import { describe, expect, it } from 'vitest';

import { elevationAt, metres, type RouteProfile } from '@onyourleft/domain';

import { cameraRig } from './camera';
import { groundHeightsUnder } from './landform';
import {
  REVERSAL_AT_METRES,
  outAndBackRoute,
  reversalRoute,
  turnThenCornerRoute,
} from './route-fixtures-testing';
import { sceneFrame } from './scene';
import { atStartLine } from './simulation';
import { corridorOrigin } from './terrain';
import { TURNED_ROW } from './waterways';

type Frame = ReturnType<typeof sceneFrame>;

function frameAt(profile: RouteProfile, odometer: number): Frame {
  const start = atStartLine(profile);
  return sceneFrame({
    profile,
    origin: corridorOrigin(profile),
    state: { ...start, ride: { ...start.ride, distance: metres(odometer) } },
  });
}

/** How far apart the places asked are, and how far from the rider, metres. */
const LATTICE_METRES = 4;
const IN_VIEW_METRES = 80;
/** How far is ridden between two frames, metres: a tenth of a second at 18 km/h. */
const STEP_METRES = 0.5;

/** The ground's height at every place of the lattice ahead of the rider and near. */
function heightsAhead(frame: Frame): Map<string, number> {
  const { headingX, headingZ } = frame.camera;
  const { eye } = cameraRig(frame.camera);
  const places: number[] = [];
  const names: string[] = [];
  const reach = Math.ceil(IN_VIEW_METRES / LATTICE_METRES);
  const column = Math.round(eye.x / LATTICE_METRES);
  const row = Math.round(eye.z / LATTICE_METRES);
  for (let i = column - reach; i <= column + reach; i += 1) {
    for (let k = row - reach; k <= row + reach; k += 1) {
      // Off the grid's own round numbers, where a place would lie on an edge.
      const x = i * LATTICE_METRES + 0.013;
      const z = k * LATTICE_METRES + 0.017;
      const ahead = (x - eye.x) * headingX + (z - eye.z) * headingZ;
      const across = (z - eye.z) * headingX - (x - eye.x) * headingZ;
      if (ahead < 3 || ahead > IN_VIEW_METRES || Math.abs(across) > ahead) continue;
      places.push(x, z);
      names.push(`${String(i)},${String(k)}`);
    }
  }
  const heights = groundHeightsUnder(frame.terrain.mesh, places, new Float64Array(names.length));
  return new Map(names.map((name, at) => [name, heights[at] as number]));
}

/**
 * The furthest any one place's ground moved between two frames next to each
 * other, ridden `from` to `to` metres past the turn. The turn is half way
 * along, but for a road that says where its own is.
 */
function furthestJump(
  profile: RouteProfile,
  from: number,
  to: number,
  turn = profile.totalDistance / 2,
): {
  readonly jump: number;
  readonly at: number;
  readonly asked: number;
  /** How many places moved by more than half a metre between two frames next to each other. */
  readonly tall: number;
} {
  let before = heightsAhead(frameAt(profile, turn + from));
  let jump = 0;
  let at = from;
  let asked = 0;
  let tall = 0;
  for (let along = from + STEP_METRES; along <= to; along += STEP_METRES) {
    const now = heightsAhead(frameAt(profile, turn + along));
    for (const [place, height] of now) {
      const moved = Math.abs(height - (before.get(place) ?? Number.NaN));
      if (Number.isNaN(moved)) continue;
      asked += 1;
      if (moved > 0.5) tall += 1;
      if (moved > jump) {
        jump = moved;
        at = along;
      }
    }
    before = now;
  }
  return { jump, at, asked, tall };
}

describe('the hills beside the road stand still on the way to a turnaround — #4594', () => {
  // Each figure is what `main` read before: the worst jump, metres.
  describe.each([
    ['a return 1 m over, was 8.2', outAndBackRoute({ offset: 1 }), 0.05],
    ['a return 2 m over, was 8.2', outAndBackRoute({ offset: 2 }), 0.05],
    // One frame moves one place by 9 cm, where the far points are 10 m apart (#4605).
    ['a return 8 m over, was 0.33', outAndBackRoute({ offset: 8 }), 0.1],
  ] as const)('from 200 m to 30 m before the turn: %s', (_name, profile, most) => {
    // In five stretches, each from the frame the one before it ended on: a
    // case that rides them all is over half a test's 5 s under coverage.
    it.each([-200, -166, -132, -98, -64])('the 34 m from %s m', (from) => {
      const { jump, at, asked } = furthestJump(profile, from, from + 34);
      expect(asked).toBeGreaterThan(10_000);
      expect(jump, `at ${String(at)} m`).toBeLessThan(most);
    });
  });

  // #4605: with their points standing still, two ways back moved more ground
  // than before. The first hides no pass, and took the corridor's start for a
  // leg beside it; the second's ground went and came back within 4 m.
  it('from 4 m to 40 m past the turn on a return 9.5 m over, where 670 places moved', () => {
    const { tall, asked } = furthestJump(outAndBackRoute({ offset: 9.5 }), 4, 40);
    expect(asked).toBeGreaterThan(10_000);
    expect(tall).toBe(0);
  });
  it('from 170 m to 155 m before the turn on a return 7 m over, where 155 places moved', () => {
    const { tall, asked } = furthestJump(outAndBackRoute({ offset: 7 }), -170, -155);
    expect(asked).toBeGreaterThan(5_000);
    expect(tall).toBe(0);
  });

  // The same point lies about 135° off the way the road runs here, and the
  // ground is brought round at the turn: no frame may leave that out.
  it('the ground is brought round from 170 m to 150 m before a 172° turn', () => {
    const profile = reversalRoute(172, 'right');
    for (let along = -170; along <= -150; along += 1) {
      const { turned } = frameAt(profile, profile.totalDistance / 2 + along).terrain.mesh;
      const rows = [...(turned?.roles ?? [])].filter((role) => role === TURNED_ROW).length;
      expect(rows, `${String(along)} m`).toBeGreaterThan(0);
    }
  });

  // Two straight legs at 150° are 30° apart, the very limit within which two
  // passes run along each other: rounding chose, frame by frame, and 3,875
  // places moved past the turn. A turn either side of it is asked too. On the
  // slope the road goes on for 2 000 m, so its turn is not half way along; it
  // is where the same 1 000 m end on the level road.
  it.each(
    [149.9, 150, 150.1].flatMap((degrees) =>
      (['right', 'left'] as const).flatMap((hand) =>
        [0, 0.05, -0.05].map((grade) => [degrees, hand, grade] as const),
      ),
    ),
  )('from 3 m to 45 m past a turn of %s° to the %s, climbing at %s', (degrees, hand, grade) => {
    const level = reversalRoute(degrees, hand);
    const turn = level.totalDistance / 2;
    const road =
      grade === 0
        ? level
        : turnThenCornerRoute(hand === 'right' ? degrees : -degrees, 0, REVERSAL_AT_METRES, grade);
    const { tall, asked } = furthestJump(road, 3, 45, turn);
    expect(asked).toBeGreaterThan(10_000);
    expect(tall).toBeLessThan(grade === 0 ? 150 : 250);
  });

  // #4594: the corridor's far points, 10 m apart, slid with the rider.
  it.each([
    ['right, was 8.2', reversalRoute(172, 'right')],
    ['left, was 9.6', reversalRoute(172, 'left')],
  ])('from 150 m to 112 m before a 172° turn to the %s', (_name, profile) => {
    const { jump, at, asked } = furthestJump(profile, -150, -112);
    expect(asked).toBeGreaterThan(10_000);
    expect(jump, `at ${String(at)} m`).toBeLessThan(0.1);
  });

  // The frame changes which pass it draws 25 m before the turn, and some
  // ground changes with it: this holds how much, not that none does.
  it.each([
    ['a return 1 m over, was 3.8', outAndBackRoute({ offset: 1 })],
    ['a return 8 m over, was 8.2', outAndBackRoute({ offset: 8 })],
    ['a 165° turn to the right, was 10.0', reversalRoute(165, 'right')],
    ['a 165° turn to the left, was 6.9', reversalRoute(165, 'left')],
  ])('over the pass change, 30 m to 20 m before the turn: %s', (_name, profile) => {
    const { jump, at, asked } = furthestJump(profile, -30, -20);
    expect(asked).toBeGreaterThan(3_000);
    expect(jump, `at ${String(at)} m`).toBeLessThan(0.8);
  });

  // The corridor's own first drawn row is an end of the far road too.
  it('from the turn to 20 m past it, on a return 8 m over, was 1.5', () => {
    const { jump, at, asked } = furthestJump(outAndBackRoute({ offset: 8 }), 0, 20);
    expect(asked).toBeGreaterThan(5_000);
    expect(jump, `at ${String(at)} m`).toBeLessThan(0.6);
  });
});

describe('and past a sharp turn — #4594', () => {
  // The corridor starts on the pass just ridden, beside the rider, and its
  // start goes along with them: the last seam with that pass is let go of a
  // little at a time (`landform.ts` §`END_HOLD_FADE_METRES`).
  it.each([
    ['167° to the right, was 8.9', reversalRoute(167, 'right')],
    ['168° to the right, was 9.3', reversalRoute(168, 'right')],
  ])('no hill stands up in one frame, 5 m to 30 m past a turn of %s', (_name, profile) => {
    const { jump, at, asked } = furthestJump(profile, 5, 30);
    expect(asked).toBeGreaterThan(5_000);
    expect(jump, `at ${String(at)} m`).toBeLessThan(2);
  });
});

describe('the road the trainer rides is not touched by it — #4594', () => {
  it.each([
    ['a return 1 m over', outAndBackRoute({ offset: 1 })],
    ['a 165° turn', reversalRoute(165, 'right')],
  ])('%s: every drawn point stands at its route’s own height', (_name, profile) => {
    const before = structuredClone(profile);
    const turn = profile.totalDistance / 2;
    // A corridor's heights are measured from its origin's.
    const { elevation } = corridorOrigin(profile);
    for (let along = -200; along <= 60; along += 20) {
      const { centre } = frameAt(profile, turn + along).corridor;
      for (const point of centre) {
        // To 5 mm: the drawn road rounds the turn's corner by less (#4600).
        expect(point.y).toBeCloseTo(elevationAt(profile, point.distance) - elevation, 2);
      }
    }
    expect(profile).toEqual(before);
  });
});
