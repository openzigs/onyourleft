// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The realistic world's road bike — #5037: how its parts move, against the
 * joints the rider is posed by; and the committed model, read as it is drawn.
 * Where the rider touches it is `aero-bike-contact.test.ts`'s.
 */

import { beforeAll, describe, expect, it } from 'vitest';

import {
  AERO_BIKE_PAINT,
  AERO_BIKE_PARTS,
  AERO_FORK_RAKE_METRES,
  AERO_FRONT_HUB_Z,
  AERO_PEDAL_ACROSS_METRES,
  AERO_REAR_HUB_Z,
  AERO_RING_TEETH,
  AERO_STEERING_AXIS,
  chainSlide,
  emptyWheelTracker,
  jockeyRatio,
  movedBikePoint,
  panelShare,
  SPOKE_BLUR_FROM_RADIANS,
  SPOKE_BLUR_FULL_RADIANS,
  SPOKE_BLUR_STEP,
  trackWheel,
  type AeroBikeMotion,
  type AeroBikePart,
} from './aero-bike';
import {
  AS_MODELLED,
  bikeGap,
  bikeTriangles,
  committedBicycle,
  type BikePoint,
} from './aero-bike-testing';
import {
  CRANK_AXIS_Y,
  CRANK_AXIS_Z,
  emptyRiderJoints,
  FOOT_TOE_DOWN_RADIANS,
  riderJoints,
  STEERING_AXIS,
  WHEEL_RADIUS,
} from './bicycle';
import { AERO_BIKE_DEFAULT_SCHEME, AERO_BIKE_SCHEMES } from './realistic-assets';
import { AERO_BIKE_TRIANGLES } from './realistic-budget';
import * as renderer from './three-renderer';
import type { AeroBikeShapes } from './three-renderer';

const STILL: AeroBikeMotion = {
  steer: 0,
  wheel: 0,
  crank: 0,
  pedals: [FOOT_TOE_DOWN_RADIANS, FOOT_TOE_DOWN_RADIANS],
};
const TURN = 2 * Math.PI;

let shapes: AeroBikeShapes;
beforeAll(async () => {
  ({ shapes } = await committedBicycle(renderer));
});

/** The corners of every triangle of `parts`, moved. */
function cornersOf(
  motion: AeroBikeMotion,
  parts: readonly AeroBikePart[],
  level: 'near' | 'mid' = 'near',
): readonly BikePoint[] {
  const found = bikeTriangles(shapes, motion, level)
    .filter((each) => parts.includes(each.part))
    .flatMap((each) => each.corners);
  expect(found.length, parts.join()).toBeGreaterThan(0);
  return found;
}

/** The middle of a cloud's extent, axis by axis. */
function middleOf(points: readonly BikePoint[]): BikePoint {
  return [0, 1, 2].map((axis) => {
    const along = points.map((point) => point[axis] ?? 0);
    return (Math.min(...along) + Math.max(...along)) / 2;
  }) as unknown as BikePoint;
}

describe('the committed road bike — #5037', () => {
  it('has three levels, each inside its own ceiling and none of them empty', () => {
    const triangles = (level: 'near' | 'mid'): number =>
      ['paint' as const, 'parts' as const].reduce(
        (sum, which) => sum + (shapes[level][which].index?.count ?? 0) / 3,
        0,
      );
    const far =
      (shapes.far.bicycle.getAttribute('position').count +
        shapes.far.cranks.getAttribute('position').count) /
      3;
    for (const [level, count] of [
      ['near', triangles('near')],
      ['mid', triangles('mid')],
      ['far', far],
    ] as const) {
      expect(count, level).toBeLessThanOrEqual(AERO_BIKE_TRIANGLES[level]);
      expect(count, level).toBeGreaterThan(0.95 * AERO_BIKE_TRIANGLES[level]);
    }
  });

  it('is one bicycle at every level: the same wheelbase, height and width', () => {
    const near = cornersOf(STILL, AERO_BIKE_PARTS);
    const far = [shapes.far.bicycle].flatMap((geometry) => {
      const position = geometry.getAttribute('position');
      return Array.from({ length: position.count }, (_, at): BikePoint => [
        position.getX(at),
        position.getY(at),
        position.getZ(at),
      ]);
    });
    for (const [name, points] of [
      ['mid', cornersOf(STILL, AERO_BIKE_PARTS, 'mid')],
      ['far', far],
    ] as const) {
      for (const axis of [0, 1, 2]) {
        const ends = (of: readonly BikePoint[]): readonly [number, number] => {
          const along = of.map((point) => point[axis] ?? 0);
          return [Math.min(...along), Math.max(...along)];
        };
        for (const end of [0, 1] as const) {
          expect(
            Math.abs(ends(points)[end] - ends(near)[end]),
            `${name} axis ${String(axis)}`,
          ).toBeLessThan(0.02);
        }
      }
    }
  });

  it('runs its wheels on the road and its chain on the rider’s right', () => {
    for (const [part, hub] of [
      ['wheelR', AERO_REAR_HUB_Z],
      ['wheelF', AERO_FRONT_HUB_Z],
    ] as const) {
      const wheel = cornersOf(STILL, [part]);
      expect(Math.min(...wheel.map(([, y]) => y)), part).toBeCloseTo(0, 3);
      const [, y, z] = middleOf(wheel);
      expect(y, part).toBeCloseTo(WHEEL_RADIUS, 3);
      expect(z, part).toBeCloseTo(hub, 3);
    }
    // `+X` is the rider's left.
    for (const part of ['chain', 'jockey0', 'jockey1'] as const) {
      expect(Math.max(...cornersOf(STILL, [part]).map(([x]) => x)), part).toBeLessThan(0);
    }
  });

  it('says how far its chain’s picture repeats, and where the chain runs', () => {
    expect(Math.hypot(...shapes.chainShift)).toBeGreaterThan(0.01);
    for (const [index, part] of (['jockey0', 'jockey1'] as const).entries()) {
      const [, y, z] = middleOf(cornersOf(STILL, [part]));
      expect(y).toBeCloseTo(shapes.jockeys[index]?.[0] ?? Number.NaN, 2);
      expect(z).toBeCloseTo(shapes.jockeys[index]?.[1] ?? Number.NaN, 2);
    }
  });
});

describe('the cranks turn as the rider’s legs do — #5037', () => {
  it('puts each pedal under its foot all the way round, on the foot’s own side', () => {
    for (const level of ['near', 'mid'] as const) {
      for (let step = 0; step < 16; step += 1) {
        const crank = (step / 16) * TURN;
        const { foot } = riderJoints(crank, emptyRiderJoints(), 0);
        for (const [index, part] of (['pedalL', 'pedalR'] as const).entries()) {
          const [x, y, z] = middleOf(cornersOf({ ...STILL, crank }, [part], level));
          const joint = foot[index as 0 | 1];
          expect(Math.sign(x), part).toBe(Math.sign(joint.x));
          expect(Math.abs(x), part).toBeCloseTo(AERO_PEDAL_ACROSS_METRES, 1);
          const label = `${level} ${part} at ${String(step)}/16`;
          // Within the pedal's own thickness of the ball of the foot.
          expect(Math.hypot(y - joint.y, z - joint.z), label).toBeLessThan(0.02);
        }
      }
    }
  });

  it('keeps a pedal at the tilt of the foot on it, whatever the crank does', () => {
    const across = (crank: number, tilt: number): number => {
      const at = (z: number) =>
        movedBikePoint(
          'pedalL',
          { x: 0.1, y: CRANK_AXIS_Y, z: CRANK_AXIS_Z - 0.17 + z },
          { ...STILL, crank, pedals: [tilt, 0] },
        );
      const [toe, heel] = [at(0.03), at(-0.03)];
      return Math.atan2(heel.y - toe.y, toe.z - heel.z);
    };
    for (const crank of [0, 1, 2.5, 4]) {
      expect(across(crank, 0)).toBeCloseTo(0, 9);
      expect(across(crank, 0.3)).toBeCloseTo(0.3, 9);
    }
  });

  it('turns the chain’s small wheels by its teeth, the upper one backward, and closes a turn', () => {
    expect(jockeyRatio(0)).toBeLessThan(0);
    expect(jockeyRatio(1)).toBeGreaterThan(0);
    // A whole turn of the cranks is a whole number of teeth past each, so an
    // angle wrapped to a turn draws the wheel a tooth on and not a jump.
    for (const [index, teeth] of [12, 14].entries()) {
      const passed = Math.abs(jockeyRatio(index as 0 | 1)) * teeth;
      expect(passed).toBeCloseTo(AERO_RING_TEETH, 9);
    }
  });

  it('slides the chain a link a tooth, one way, and meets itself every two links and every turn', () => {
    const tooth = TURN / AERO_RING_TEETH;
    for (let step = 0; step < 40; step += 1) {
      const at = step * 0.37 * tooth;
      const slid = chainSlide(at);
      expect(slid).toBeGreaterThan(0);
      expect(slid).toBeLessThanOrEqual(1);
      // Half the picture's two links for one tooth, forward as the crank turns.
      const on = slid - chainSlide(at + tooth);
      expect(((on % 1) + 1) % 1).toBeCloseTo(0.5, 9);
      expect(chainSlide(at + TURN)).toBeCloseTo(slid, 9);
    }
  });
});

describe('the bars steer about the model’s own axis — #5037', () => {
  it('is the stylised bicycle’s head angle, 47 mm further back, with a real fork’s rake', () => {
    expect(AERO_STEERING_AXIS.direction).toBe(STEERING_AXIS.direction);
    const { point, direction } = AERO_STEERING_AXIS;
    // Where each axis is at the road, along it.
    const atRoad = (axis: typeof AERO_STEERING_AXIS): number =>
      axis.point.z - (axis.point.y / axis.direction.y) * axis.direction.z;
    const back = atRoad(STEERING_AXIS) - atRoad(AERO_STEERING_AXIS);
    expect(Math.abs(back - 0.047)).toBeLessThan(0.002);
    // The hub's distance from the axis, square to it.
    const [y, z] = [WHEEL_RADIUS - point.y, AERO_FRONT_HUB_Z - point.z];
    expect(Math.abs(y * direction.z - z * direction.y)).toBeCloseTo(AERO_FORK_RAKE_METRES, 9);
  });

  it('turns the fork, the bars and the front wheel together, and nothing else', () => {
    const steered = { ...STILL, steer: 0.4 };
    const point = { x: 0.05, y: 0.6, z: 0.45 };
    for (const part of AERO_BIKE_PARTS) {
      const still = movedBikePoint(part, point, STILL, shapes.jockeys);
      const turned = movedBikePoint(part, point, steered, shapes.jockeys);
      const by = Math.hypot(still.x - turned.x, still.y - turned.y, still.z - turned.z);
      if (['steer', 'wheelF', 'spokesF'].includes(part)) expect(by, part).toBeGreaterThan(0.01);
      else expect(by, part).toBe(0);
    }
    // The front wheel stays in its fork: their middles turn as one.
    const [wheel] = [middleOf(cornersOf(steered, ['wheelF']))];
    expect(wheel[0]).not.toBeCloseTo(0, 2);
    const hub = movedBikePoint('steer', { x: 0, y: WHEEL_RADIUS, z: AERO_FRONT_HUB_Z }, steered);
    expect(wheel[0]).toBeCloseTo(hub.x, 2);
    expect(wheel[2]).toBeCloseTo(hub.z, 2);
  });
});

describe('a wheel turns, blurs, and is held still at speed — #5037', () => {
  /** Rolls a wheel `frames` frames at `step` a frame, and answers how far each frame DREW it on. */
  function rolled(
    tracker: ReturnType<typeof emptyWheelTracker>,
    from: number,
    step: number,
    frames: number,
  ) {
    let drawn = trackWheel(tracker, from);
    const moved: number[] = [];
    const blurs: number[] = [tracker.blur];
    for (let frame = 1; frame <= frames; frame += 1) {
      const now = trackWheel(tracker, (from + frame * step) % TURN);
      const by = (((now - drawn) % TURN) + TURN) % TURN;
      moved.push(by > Math.PI ? by - TURN : by);
      blurs.push(tracker.blur);
      drawn = now;
    }
    return { moved, blurs };
  }

  it('draws a slow wheel exactly as far round as it has turned, unblurred', () => {
    const { moved, blurs } = rolled(emptyWheelTracker(), 1, SPOKE_BLUR_FROM_RADIANS * 0.9, 200);
    for (const by of moved) expect(by).toBeCloseTo(SPOKE_BLUR_FROM_RADIANS * 0.9, 9);
    expect(Math.max(...blurs)).toBe(0);
  });

  it('blurs a fast one all the way, never more than a step a frame, and then holds it', () => {
    // A tenth of a second or more of frames from sharp to a haze: no change of one frame.
    expect(1 / SPOKE_BLUR_STEP).toBeGreaterThan(6);
    for (const step of [SPOKE_BLUR_FULL_RADIANS, 0.43, 1.3, TURN / 24, 3]) {
      const { moved, blurs } = rolled(emptyWheelTracker(), 0, step, 60);
      blurs.slice(1).forEach((blur, frame) => {
        expect(Math.abs(blur - (blurs[frame] ?? 0))).toBeLessThanOrEqual(SPOKE_BLUR_STEP + 1e-12);
      });
      expect(blurs.at(-1), String(step)).toBeCloseTo(1, 9);
      for (const by of moved.slice(-30)) expect(by, String(step)).toBeCloseTo(0, 9);
    }
  });

  it('is gone by half a spoke’s gap a frame, where a turning wheel would look as if it went back', () => {
    // 24 spokes to the rear wheel.
    expect(SPOKE_BLUR_FULL_RADIANS).toBeLessThanOrEqual(TURN / 24 / 2 + 1e-12);
    expect(SPOKE_BLUR_FROM_RADIANS).toBeLessThan(SPOKE_BLUR_FULL_RADIANS);
  });

  it('turns on from where it was held as the rider slows, and stands while they do', () => {
    const tracker = emptyWheelTracker();
    rolled(tracker, 0, 0.5, 60);
    const slowing = rolled(tracker, 0, 0.03, 60);
    expect(tracker.blur).toBe(0);
    for (const by of slowing.moved.slice(1)) expect(Math.abs(by)).toBeLessThanOrEqual(0.03 + 1e-9);
    const standing = rolled(tracker, 1.8, 0, 5);
    for (const by of standing.moved) expect(by).toBe(0);
  });
});

describe('its three paint schemes — #5037', () => {
  it('starts in green and white, and knows a scheme’s panels from its base', () => {
    expect(AERO_BIKE_DEFAULT_SCHEME).toBe('green-white');
    for (const scheme of AERO_BIKE_SCHEMES) {
      const paint = AERO_BIKE_PAINT[scheme];
      expect(panelShare(paint, paint.base), scheme).toBe(0);
      expect(panelShare(paint, paint.panel), scheme).toBe(1);
    }
    // One of the three is matt.
    expect(AERO_BIKE_SCHEMES.filter((each) => AERO_BIKE_PAINT[each].coat === 0)).toEqual([
      'black-green',
    ]);
  });
});

describe('the search the contact and crash cases measure by — #5037', () => {
  it('finds the same gap whether the bicycle is moved or the point is taken back to it', () => {
    const motion = { steer: 0.3, wheel: 0, crank: 1.1, pedals: [0.4, -0.2] as const };
    const moved = bikeGap(bikeTriangles(shapes, motion), 0.06)();
    const back = bikeGap(bikeTriangles(shapes, AS_MODELLED), 0.06)(motion);
    const met = new Set<string>();
    for (let at = 0; at < 4000; at += 1) {
      // A low-discrepancy spread over the box the bicycle is in.
      const share = (step: number): number => (at * step) % 1;
      const point: BikePoint = [
        (share(0.8192) - 0.5) * 0.5,
        share(0.6711) * 1.05,
        (share(0.5497) - 0.5) * 1.7,
      ];
      const [one, other] = [moved(point), back(point)];
      met.add(one.part);
      // The chain's two small wheels turn too, by less than a tooth's height
      // of difference, and are searched as modelled.
      if (!one.part.startsWith('jockey')) expect(other.metres).toBeCloseTo(one.metres, 6);
    }
    // Non-vacuity: near what each of the four motions moves, and near what none does.
    expect([...met]).toEqual(
      expect.arrayContaining(['frame', 'steer', 'crank', 'pedalL', 'pedalR', 'nothing']),
    );
  });
});
