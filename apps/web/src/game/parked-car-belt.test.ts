// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The parked cars' belt — #3278 (`three-renderer.ts` §`ParkedCarBelt`), built
 * from the COMMITTED cars (`realistic-assets.ts` §`REALISTIC_DELIVERY_CAR`,
 * read off disk by `realistic-bytes-testing.ts`) and read back off the one
 * mesh it fills:
 *
 * - ONE mesh, so one draw call, whatever the cars and whichever bodies;
 * - each car submits its own body's triangles at its own level, and no other
 *   body's — the difference from the Delivery obstacles' roster;
 * - the frame's worst case is `realistic-budget.ts`
 *   §`REALISTIC_PARKED_CAR_TRIANGLES`, exactly;
 * - a car is drawn where the frame says, facing the way it says, inside the
 *   box the planner keeps clear (`parked-cars.ts` §`PARKED_CAR_BOX`), in its
 *   own paint;
 * - the mesh is rebuilt only when the frame's cars are not the last frame's;
 * - a rebuild bakes only the cars the mesh before it did not hold (#4709).
 *
 * Nothing here may import three (`three-seam.test.ts`): the loader's scene is
 * made from the file's own nodes, as `delivery-car.test.ts` makes it.
 */

import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { metres } from '@onyourleft/domain';

import { footprintPlans } from './footprint-buildings';
import { neighbourhoodFixture } from './footprint-fixtures-testing';
import { landClassMask } from './land-class';
import { mappedBuildingsOf } from './mapped-buildings';
import {
  NO_PARKED_CARS,
  PARKED_CAR_BOX,
  PARKED_CARS_MAX,
  PARKED_CARS_NEAR_MAX,
  parkedCarBody,
  parkedCarPaint,
  type ParkedCar,
  type ParkedCarLevel,
} from './parked-cars';
import type { MovingCar } from './moving-car-frame';
import { MOVING_CARS_MAX } from './moving-cars';
import { REALISTIC_DELIVERY_CAR, REALISTIC_DELIVERY_CAR_BODIES } from './realistic-assets';
import {
  REALISTIC_MOVING_CAR_TRIANGLES,
  REALISTIC_PARKED_CAR_DRAW_CALLS,
  REALISTIC_PARKED_CAR_TRIANGLES,
} from './realistic-budget';
import { deliveryCarFacts, type CarNodeFacts } from './realistic-bytes-testing';
import { northRoute } from './route-fixtures-testing';
import { sceneFrame } from './scene';
import { atStartLine } from './simulation';
import { corridorOrigin } from './terrain';
import {
  DELIVERY_CAR_ATLAS_GLSL,
  DELIVERY_REALISTIC_OBSTACLE_TRIANGLES,
  PARKED_CAR_HOLD_METRES,
  PARKED_CAR_HOLD_PITCH,
  PARKED_CAR_HOLD_REACH_METRES,
  PARKED_CAR_PAINT_GLSL,
  PARKED_CAR_PAINTS,
  ParkedCarBelt,
  deliveryCarGeometryOf,
  parkedCarBeltFor,
  parkedCarWorstTriangles,
  type DeliveryCarGeometry,
} from './three-renderer';

const SHIPPED = fileURLToPath(new URL('../../public/realistic/', import.meta.url));
const CAR = deliveryCarFacts(join(SHIPPED, REALISTIC_DELIVERY_CAR));

/** A three-like attribute over a flat array, as `meshGeometryOf` reads one. */
function attribute(array: Float32Array, itemSize: number): unknown {
  return {
    array,
    itemSize,
    count: array.length / itemSize,
    getX: (at: number) => array[at * itemSize],
    getY: (at: number) => array[at * itemSize + 1],
    getZ: (at: number) => array[at * itemSize + 2],
  };
}

/** The loader's scene, made from the committed file's own nodes. @see delivery-car.test.ts */
function sceneOf(nodes: readonly CarNodeFacts[]): never {
  const meshes = nodes.map((each) => {
    const [x, y, z, w] = each.rotation;
    const [tx, ty, tz] = each.translation;
    const elements = [
      1 - 2 * (y * y + z * z),
      2 * (x * y + z * w),
      2 * (x * z - y * w),
      0,
      2 * (x * y - z * w),
      1 - 2 * (x * x + z * z),
      2 * (y * z + x * w),
      0,
      2 * (x * z + y * w),
      2 * (y * z - x * w),
      1 - 2 * (x * x + y * y),
      0,
      tx,
      ty,
      tz,
      1,
    ];
    const attributes: Record<string, unknown> = {
      position: attribute(each.geometry.position, 3),
      normal: attribute(each.geometry.normal, 3),
      color: attribute(each.geometry.colour, 3),
      ...(each.uv.length === 0 ? {} : { uv: attribute(each.uv, 2) }),
    };
    return {
      isMesh: true,
      name: each.name,
      matrixWorld: { elements },
      geometry: { index: null, getAttribute: (name: string) => attributes[name] },
    };
  });
  return {
    traverse: (visit: (each: unknown) => void): void => {
      visit({ isMesh: false, name: 'scene' });
      for (const mesh of meshes) visit(mesh);
    },
    updateMatrixWorld: (): void => undefined,
  } as never;
}

const GEOMETRY = deliveryCarGeometryOf(sceneOf(CAR.nodes)) as DeliveryCarGeometry;

/** A stand-in for the loaded atlas: the belt only hands it to the material. */
const ATLAS = { isTexture: true, name: 'the cars’ atlas' } as unknown as NonNullable<
  DeliveryCarGeometry['atlas']
>;
const WORN: DeliveryCarGeometry = { ...GEOMETRY, atlas: ATLAS };

/** A node's triangles in the committed file. */
function trianglesOf(name: string): number {
  const node = CAR.nodes.find((each) => each.name === name);
  if (node === undefined) throw new Error(`the cars have no ${name}`);
  return node.geometry.position.length / 9;
}

/** A body's triangles at a level, counted off the committed file: its body, and near its four wheels. */
function committed(body: number, level: ParkedCarLevel): number {
  const name = REALISTIC_DELIVERY_CAR_BODIES[body] as string;
  const wheels = ['front-left', 'front-right', 'back-left', 'back-right'].reduce(
    (sum, wheel) => sum + trianglesOf(`${name}-wheel-${wheel}`),
    0,
  );
  return trianglesOf(`${name}-body`) + (level === 'near' ? wheels : 0);
}

/** A hash whose car is drawn as `body`, and in `paint` where one is asked for. */
function lookOf(body: number, paint?: number): number {
  for (let look = 1; look < 100_000; look += 1) {
    if (
      parkedCarBody({ look }, REALISTIC_DELIVERY_CAR_BODIES.length) === body &&
      (paint === undefined || parkedCarPaint({ look }, PARKED_CAR_PAINTS.length) === paint)
    ) {
      return look;
    }
  }
  throw new Error(`no hash is body ${String(body)}`);
}

function car(more: Partial<ParkedCar> = {}): ParkedCar {
  return {
    x: 0,
    y: 0,
    z: 0,
    heading: 0,
    pitch: 0,
    spot: 'driveway',
    level: 'near',
    look: lookOf(0),
    ...more,
  };
}

/** How many corners the mesh draws: its arrays have room for the worst frame's, always. */
function drawnCorners(belt: ParkedCarBelt): number {
  expect(belt.mesh.geometry.drawRange.start).toBe(0);
  return belt.mesh.geometry.drawRange.count;
}

/** The mesh's corners, `x, y, z` each. */
function corners(belt: ParkedCarBelt): readonly (readonly [number, number, number])[] {
  const position = belt.mesh.geometry.getAttribute('position');
  return Array.from({ length: drawnCorners(belt) }, (_, at) => [
    position.getX(at),
    position.getY(at),
    position.getZ(at),
  ]);
}

/**
 * Which corners the belt has asked to have uploaded, as three will take them:
 * the ranges are off the attribute once it has (`WebGLAttributes.js` §`updateBuffer`).
 */
function uploaded(belt: ParkedCarBelt): readonly { start: number; count: number }[] {
  const ranges = ['position', 'normal', 'color', 'uv'].map((name) => {
    const attribute = belt.mesh.geometry.getAttribute(name) as unknown as {
      readonly itemSize: number;
      readonly updateRanges: readonly { start: number; count: number }[];
      clearUpdateRanges: () => void;
    };
    const taken = attribute.updateRanges.map(({ start, count }) => ({
      start: start / attribute.itemSize,
      count: count / attribute.itemSize,
    }));
    attribute.clearUpdateRanges();
    return taken;
  });
  // The four attributes of a corner go up together.
  for (const each of ranges) expect(each).toEqual(ranges[0]);
  return ranges[0] as readonly { start: number; count: number }[];
}

/** sRGB hex to the linear channels a material multiplies by. */
function linear(hex: number): readonly [number, number, number] {
  const channel = (value: number): number => {
    const share = value / 255;
    return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
  };
  return [channel((hex >> 16) & 0xff), channel((hex >> 8) & 0xff), channel(hex & 0xff)];
}

describe('the parked cars’ belt — #3278', () => {
  it('is one mesh, so one draw call, and hidden until a frame carries a car', () => {
    const belt = new ParkedCarBelt(WORN);
    const added: unknown[] = [];
    belt.addTo({ add: (mesh: unknown) => added.push(mesh) } as never);
    expect(added).toEqual([belt.mesh]);
    expect(added).toHaveLength(REALISTIC_PARKED_CAR_DRAW_CALLS);
    expect(belt.mesh.visible).toBe(false);
    belt.update(undefined);
    expect(belt.mesh.visible).toBe(false);
    belt.update({ cars: [] });
    expect(belt.mesh.visible).toBe(false);
    expect(belt.stats.triangles).toBe(0);
    belt.update({ cars: [car()] });
    expect(belt.mesh.visible).toBe(true);
    // Three bodies and both levels, still the one mesh.
    belt.update({
      cars: [0, 1, 2].flatMap((body) => [
        car({ look: lookOf(body), z: body * 10 }),
        car({ look: lookOf(body), z: body * 10 + 5, level: 'far' }),
      ]),
    });
    expect(belt.stats.cars).toBe(6);
    expect(belt.mesh.visible).toBe(true);
    // A frame with none hides it again.
    belt.update({ cars: [] });
    expect(belt.mesh.visible).toBe(false);
    belt.dispose();
  });

  it('draws each car as its own body’s triangles at its own level, and no other body’s', () => {
    const belt = new ParkedCarBelt(WORN);
    const seen = new Set<number>();
    for (const [body] of REALISTIC_DELIVERY_CAR_BODIES.entries()) {
      for (const level of ['near', 'far'] as const) {
        belt.update({ cars: [car({ look: lookOf(body), level })] });
        expect(belt.stats.triangles, `${String(body)} ${level}`).toBe(committed(body, level));
        expect(drawnCorners(belt)).toBe(committed(body, level) * 3);
        seen.add(committed(body, level));
        // Never the roster every Delivery obstacle instance submits.
        expect(belt.stats.triangles).toBeLessThan(DELIVERY_REALISTIC_OBSTACLE_TRIANGLES / 3);
      }
      // The far level is the body alone: its four wheels fewer.
      expect(committed(body, 'near') - committed(body, 'far')).toBe(4 * 28);
    }
    // The bodies differ, so a count that matched was that body's and not any body's.
    expect(seen.size).toBe(6);
    // Two cars are the sum of the two, and nothing more.
    belt.update({
      cars: [car({ look: lookOf(0) }), car({ look: lookOf(1), level: 'far', z: 8 })],
    });
    expect(belt.stats).toMatchObject({
      cars: 2,
      near: 1,
      triangles: committed(0, 'near') + committed(1, 'far'),
    });
    expect(drawnCorners(belt)).toBe(belt.stats.triangles * 3);
    belt.dispose();
  });

  it('holds its worst frame to REALISTIC_PARKED_CAR_TRIANGLES exactly, whatever it is handed', () => {
    const heaviest = (level: ParkedCarLevel): number =>
      Math.max(...REALISTIC_DELIVERY_CAR_BODIES.map((_, body) => committed(body, level)));
    const worst =
      PARKED_CARS_NEAR_MAX * heaviest('near') +
      (PARKED_CARS_MAX - PARKED_CARS_NEAR_MAX) * heaviest('far');
    expect(parkedCarWorstTriangles(GEOMETRY)).toBe(worst);
    expect(worst).toBe(REALISTIC_PARKED_CAR_TRIANGLES);
    // The belt as built, handed the worst a frame may carry: every car the heaviest body.
    const heavy = REALISTIC_DELIVERY_CAR_BODIES.map((_, body) => body).sort(
      (a, b) => committed(b, 'near') - committed(a, 'near'),
    )[0] as number;
    const belt = new ParkedCarBelt(WORN);
    const full = Array.from({ length: PARKED_CARS_MAX }, (_, index) =>
      car({
        look: lookOf(heavy),
        z: index * 6,
        level: index < PARKED_CARS_NEAR_MAX ? 'near' : 'far',
      }),
    );
    belt.update({ cars: full });
    expect(belt.stats).toMatchObject({
      cars: PARKED_CARS_MAX,
      near: PARKED_CARS_NEAR_MAX,
      triangles: REALISTIC_PARKED_CAR_TRIANGLES,
    });
    // More cars than the cap, every one asking for its wheels: still the bound.
    belt.update({
      cars: Array.from({ length: PARKED_CARS_MAX + 20 }, (_, index) =>
        car({ look: lookOf(heavy), z: index * 6 }),
      ),
    });
    expect(belt.stats).toMatchObject({
      cars: PARKED_CARS_MAX,
      near: PARKED_CARS_NEAR_MAX,
      triangles: REALISTIC_PARKED_CAR_TRIANGLES,
    });
    // What the Delivery roster would have cost for the same street.
    expect(PARKED_CARS_MAX * DELIVERY_REALISTIC_OBSTACLE_TRIANGLES).toBeGreaterThan(
      4 * REALISTIC_PARKED_CAR_TRIANGLES,
    );
    belt.dispose();
  });

  it('stands each car where the frame says, facing its heading, inside the planner’s box', () => {
    const belt = new ParkedCarBelt(WORN);
    for (const [body] of REALISTIC_DELIVERY_CAR_BODIES.entries()) {
      for (const heading of [0, Math.PI / 2, 2.3, -1.1]) {
        const placed = car({ x: 40, y: 3, z: -120, heading, look: lookOf(body) });
        belt.update({ cars: [placed] });
        const nose = [Math.sin(heading), Math.cos(heading)] as const;
        let ahead = Number.NEGATIVE_INFINITY;
        let behind = Number.POSITIVE_INFINITY;
        let aside = 0;
        let low = Number.POSITIVE_INFINITY;
        let high = Number.NEGATIVE_INFINITY;
        for (const [x, y, z] of corners(belt)) {
          const along = (x - placed.x) * nose[0] + (z - placed.z) * nose[1];
          ahead = Math.max(ahead, along);
          behind = Math.min(behind, along);
          aside = Math.max(aside, Math.abs((x - placed.x) * nose[1] - (z - placed.z) * nose[0]));
          low = Math.min(low, y);
          high = Math.max(high, y);
        }
        // Inside the box the planner keeps clear of everything, and a real car's length.
        expect(ahead).toBeLessThanOrEqual(PARKED_CAR_BOX.halfLength);
        expect(-behind).toBeLessThanOrEqual(PARKED_CAR_BOX.halfLength);
        expect(aside).toBeLessThanOrEqual(PARKED_CAR_BOX.halfWidth);
        expect(ahead - behind).toBeGreaterThan(4);
        // Its tyres on the ground it was stood on, and its roof a car's height over it.
        expect(low - placed.y).toBeGreaterThanOrEqual(-0.01);
        expect(low - placed.y).toBeLessThan(0.05);
        expect(high - placed.y).toBeGreaterThan(1.3);
        expect(high - placed.y).toBeLessThan(1.8);
      }
    }
    // Which end is the nose: the saloon's bonnet is longer than its boot is behind its back axle,
    // so read it off the wheels' own places instead — the front axle is ahead of the middle.
    const saloon = car({ heading: 0, look: lookOf(0) });
    belt.update({ cars: [saloon] });
    const front = CAR.nodes.find((each) => each.name === 'saloon-wheel-front-left');
    if (front === undefined) throw new Error('the saloon has no front wheel');
    expect(front.translation[2]).toBeGreaterThan(1);
    const turned = car({ heading: Math.PI / 2, look: lookOf(0) });
    belt.update({ cars: [turned] });
    // Turned a quarter, what was along `+z` is along `+x`: the far level drops
    // the wheels, so the wheels' corners are those the near level adds.
    const near = corners(belt);
    belt.update({ cars: [{ ...turned, level: 'far' }] });
    const far = corners(belt);
    const wheels = near.slice(far.length);
    const frontWheels = wheels.filter(([x]) => x > 0);
    const backWheels = wheels.filter(([x]) => x < 0);
    expect(frontWheels.length).toBe(backWheels.length);
    const mean = (points: typeof wheels): number =>
      points.reduce((sum, [x]) => sum + x, 0) / points.length;
    expect(mean(frontWheels)).toBeCloseTo(front.translation[2], 1);
    belt.dispose();
  });

  it('tips a car up the slope it stands on', () => {
    const belt = new ParkedCarBelt(WORN);
    const level = car({ look: lookOf(0), level: 'far' });
    belt.update({ cars: [level] });
    const flat = corners(belt);
    const pitch = 0.1;
    belt.update({ cars: [{ ...level, pitch }] });
    const tipped = corners(belt);
    // A corner ahead of the middle is higher by its distance ahead times the slope, and one behind lower.
    let raised = 0;
    let lowered = 0;
    flat.forEach(([, y, z], at) => {
      const [, tippedY] = tipped[at] as readonly [number, number, number];
      const expected = y * Math.cos(pitch) + z * Math.sin(pitch);
      expect(tippedY).toBeCloseTo(expected, 5);
      if (z > 1) raised += tippedY > y ? 1 : 0;
      if (z < -1) lowered += tippedY < y ? 1 : 0;
    });
    expect(raised).toBeGreaterThan(10);
    expect(lowered).toBeGreaterThan(10);
    belt.dispose();
  });

  it('paints each car its own paint, baked into its corners', () => {
    const belt = new ParkedCarBelt(WORN);
    const body = GEOMETRY.parts.find((part) => part.body === 0 && part.role === 'body');
    if (body === undefined) throw new Error('the saloon has no body');
    const drawn = new Set<string>();
    for (const [paint, hex] of PARKED_CAR_PAINTS.entries()) {
      belt.update({ cars: [car({ look: lookOf(0, paint), level: 'far' })] });
      const colour = belt.mesh.geometry.getAttribute('color');
      const [r, g, b] = linear(hex);
      for (const at of [0, 30, 299, drawnCorners(belt) - 1]) {
        expect(colour.getX(at)).toBeCloseTo((body.colour[at * 3] as number) * r, 5);
        expect(colour.getY(at)).toBeCloseTo((body.colour[at * 3 + 1] as number) * g, 5);
        expect(colour.getZ(at)).toBeCloseTo((body.colour[at * 3 + 2] as number) * b, 5);
      }
      drawn.add(
        `${colour.getX(0).toFixed(4)},${colour.getY(0).toFixed(4)},${colour.getZ(0).toFixed(4)}`,
      );
      // Its atlas coordinates are the body's own, untouched.
      const uv = belt.mesh.geometry.getAttribute('uv');
      expect(uv.getX(7)).toBe(body.uv[14]);
      expect(uv.getY(7)).toBe(body.uv[15]);
    }
    expect(drawn.size).toBe(PARKED_CAR_PAINTS.length);
    belt.dispose();
  });

  it('rebuilds its mesh only when the frame’s cars are not the last frame’s', () => {
    const belt = new ParkedCarBelt(WORN);
    const view = { cars: [car(), car({ z: 9, level: 'far' })] };
    belt.update(view);
    const built = belt.mesh.geometry;
    expect(belt.stats.rebuilds).toBe(1);
    for (let frame = 0; frame < 5; frame += 1) belt.update(view);
    expect(belt.stats.rebuilds).toBe(1);
    expect(belt.mesh.geometry).toBe(built);
    // Another list is written into the mesh it has.
    belt.update({ cars: [car({ z: 20 })] });
    expect(belt.stats.rebuilds).toBe(2);
    expect(belt.mesh.geometry).toBe(built);
    expect(Math.min(...corners(belt).map(([, , z]) => z))).toBeGreaterThan(17);
    belt.dispose();
  });

  /** Every corner's position, normal, colour and uv, as the mesh holds them. */
  function held(belt: ParkedCarBelt): readonly (readonly number[])[] {
    return ['position', 'normal', 'color', 'uv'].map((name) => {
      const attribute = belt.mesh.geometry.getAttribute(name);
      return Array.from(attribute.array.slice(0, drawnCorners(belt) * attribute.itemSize));
    });
  }

  /** The same cars in a belt that has held none before: every car baked. */
  function fresh(cars: readonly ParkedCar[]): readonly (readonly number[])[] {
    const belt = new ParkedCarBelt(WORN);
    belt.update({ cars });
    const corners = held(belt);
    belt.dispose();
    return corners;
  }

  it('bakes only the cars its last mesh did not hold, and holds the same corners — #4709', () => {
    const belt = new ParkedCarBelt(WORN);
    // A street of cars, each its own body, heading and slope.
    const street = Array.from({ length: PARKED_CARS_NEAR_MAX }, (_, at) =>
      car({
        x: at % 2 === 0 ? 6 : -6,
        y: at * 0.25,
        z: at * 5.4,
        heading: at * 0.3,
        pitch: at * 0.01,
        look: lookOf(at % REALISTIC_DELIVERY_CAR_BODIES.length),
        level: at < 4 ? 'near' : 'far',
      }),
    );
    belt.update({ cars: street });
    expect(belt.bakedCars).toBe(street.length);
    // The rider passes one car: it loses its wheels, and the next gains its own.
    const passed = street.map((each, at): ParkedCar => {
      if (at === 0) return { ...each, level: 'far' };
      if (at === 4) return { ...each, level: 'near' };
      return each;
    });
    belt.update({ cars: passed });
    expect(belt.stats.rebuilds).toBe(2);
    // Two cars changed level, so two were baked: not the street again.
    expect(belt.bakedCars).toBe(street.length + 2);
    expect(held(belt)).toEqual(fresh(passed));
    // The next cell's plan names the same cars as new objects, in another order.
    const replanned = [...passed].reverse().map((each) => ({ ...each }));
    belt.update({ cars: replanned });
    expect(belt.stats.rebuilds).toBe(3);
    expect(belt.bakedCars).toBe(street.length + 2);
    expect(held(belt)).toEqual(fresh(replanned));
    belt.dispose();
  });

  it('makes no array and no buffer after the first, and uploads only the cars that stand elsewhere in the mesh — #4709', () => {
    const belt = new ParkedCarBelt(WORN);
    const arrays = (): readonly unknown[] =>
      ['position', 'normal', 'color', 'uv'].map(
        (name) => belt.mesh.geometry.getAttribute(name).array,
      );
    const made = arrays();
    const geometry = belt.mesh.geometry;
    // Room for the worst frame before the first car, so no street outgrows it.
    for (const [at, size] of [3, 3, 3, 2].entries()) {
      expect((made[at] as Float32Array).length).toBe(REALISTIC_PARKED_CAR_TRIANGLES * 3 * size);
    }
    const street = [0, 1, 2, 3].map((at) => car({ x: 6, z: at * 8, level: 'far' }));
    const body = committed(0, 'far') * 3;
    belt.update({ cars: street });
    expect(uploaded(belt)).toEqual([0, 1, 2, 3].map((at) => ({ start: at * body, count: body })));
    // The third car is another: its corners alone go up.
    const swapped = street.map((each, at) => (at === 2 ? { ...each, z: 100 } : each));
    belt.update({ cars: swapped });
    expect(uploaded(belt)).toEqual([{ start: 2 * body, count: body }]);
    expect(held(belt)).toEqual(fresh(swapped));
    // The first gains its wheels, so every car after it stands further along.
    const nearer = swapped.map((each, at): ParkedCar =>
      at === 0 ? { ...each, level: 'near' } : each,
    );
    belt.update({ cars: nearer });
    expect(uploaded(belt)).toHaveLength(4);
    expect(held(belt)).toEqual(fresh(nearer));
    // Fewer cars, and a moving one over where a parked car was; then that parked car again.
    belt.update({ cars: swapped });
    belt.update({ cars: swapped.slice(0, 3) }, [moving({ z: -10 })]);
    belt.update({ cars: swapped });
    expect(held(belt)).toEqual(fresh(swapped));
    // A street of none draws none, and the next is drawn whole.
    belt.update({ cars: [] });
    expect(drawnCorners(belt)).toBe(0);
    belt.update({ cars: swapped });
    expect(held(belt)).toEqual(fresh(swapped));
    expect(belt.mesh.geometry).toBe(geometry);
    arrays().forEach((array, at) => expect(array).toBe(made[at]));
    belt.dispose();
  });

  it('asks for what a rebuild wrote to go up even where a moving car moved before it had — #4709', () => {
    const belt = new ParkedCarBelt(WORN);
    const view = { cars: [car({ z: 30 })] };
    belt.update(view, [moving({ z: -10 })]);
    belt.update(view, [moving({ z: -6 })]);
    expect(belt.stats).toMatchObject({ rebuilds: 1, moves: 1 });
    expect(uploaded(belt)[0]).toEqual({ start: 0, count: committed(0, 'near') * 3 });
    belt.dispose();
  });

  it('is sorted by where its cars stand, every corner inside its sphere — #4709', () => {
    const belt = new ParkedCarBelt(WORN);
    for (const z of [0, 400]) {
      belt.update({ cars: [car({ z }), car({ x: 9, y: 2, z: z + 30, heading: 1 })] });
      const sphere = belt.mesh.geometry.boundingSphere;
      expect(sphere?.center.z).toBeCloseTo(z + 15, 5);
      for (const [x, y, at] of corners(belt)) {
        expect(
          Math.hypot(
            x - (sphere?.center.x ?? 0),
            y - (sphere?.center.y ?? 0),
            at - (sphere?.center.z ?? 0),
          ),
        ).toBeLessThanOrEqual(sphere?.radius ?? 0);
      }
    }
    belt.dispose();
  });

  it('keeps a car’s corners by the level it is DRAWN at, which the near cap may lower — #4709', () => {
    const belt = new ParkedCarBelt(WORN);
    // One car more than the cap names itself near: the last is drawn without its wheels.
    const cars = Array.from({ length: PARKED_CARS_NEAR_MAX + 1 }, (_, at) =>
      car({ z: at * 6, level: 'near' }),
    );
    belt.update({ cars });
    expect(belt.stats.near).toBe(PARKED_CARS_NEAR_MAX);
    // The same cars, the last one first: now it has its wheels and another has not.
    const turned = [cars[cars.length - 1] as ParkedCar, ...cars.slice(0, -1)];
    belt.update({ cars: turned });
    expect(belt.stats.near).toBe(PARKED_CARS_NEAR_MAX);
    expect(held(belt)).toEqual(fresh(turned));
    // Each of the two was baked again at its new level, and no other car was.
    expect(belt.bakedCars).toBe(cars.length + 2);
    belt.dispose();
  });

  it('bakes a car again where any one thing its corners depend on has changed — #4709', () => {
    // One at a time: a car named again at a new cell may differ in its height alone.
    const changes: readonly Partial<ParkedCar>[] = [
      { x: 1.5 },
      { y: 0.4 },
      { z: 2.5 },
      { heading: 0.7 },
      { pitch: 0.05 },
      { look: lookOf(0, 1) },
      { look: lookOf(1, 0) },
    ];
    for (const change of changes) {
      const belt = new ParkedCarBelt(WORN);
      const before = [car({ look: lookOf(0, 0) })];
      const after = [car({ look: lookOf(0, 0), ...change })];
      const name = JSON.stringify(change);
      belt.update({ cars: before });
      belt.update({ cars: after });
      expect(belt.bakedCars, name).toBe(2);
      expect(held(belt), name).toEqual(fresh(after));
      expect(held(belt), name).not.toEqual(fresh(before));
      belt.dispose();
    }
  });

  /** How far the farthest-moved corner of `belt`'s mesh is from the same corner of a fresh bake of `cars`. */
  function farthestFrom(belt: ParkedCarBelt, cars: readonly ParkedCar[]): number {
    const drawn = held(belt)[0] as readonly number[];
    const planned = fresh(cars)[0] as readonly number[];
    expect(drawn.length).toBe(planned.length);
    let farthest = 0;
    for (let at = 0; at < drawn.length; at += 3) {
      farthest = Math.max(
        farthest,
        Math.hypot(
          (drawn[at] as number) - (planned[at] as number),
          (drawn[at + 1] as number) - (planned[at + 1] as number),
          (drawn[at + 2] as number) - (planned[at + 2] as number),
        ),
      );
    }
    return farthest;
  }

  /** The most a held car's corner may be from where the frame's plan stands it: 9.8 mm. */
  const HOLD_METRES = PARKED_CAR_HOLD_METRES + PARKED_CAR_HOLD_REACH_METRES * PARKED_CAR_HOLD_PITCH;

  it('keeps a car’s corners while its height and its pitch are within the hold of what they were baked at, and bakes it again past either — #4709', () => {
    const baked = car({ x: 6, y: 12, z: 40, heading: 0.7, pitch: 0.04, look: lookOf(1) });
    const within: readonly Partial<ParkedCar>[] = [
      { y: baked.y + PARKED_CAR_HOLD_METRES * 0.9 },
      { y: baked.y - PARKED_CAR_HOLD_METRES * 0.9 },
      { pitch: baked.pitch + PARKED_CAR_HOLD_PITCH * 0.9 },
      { pitch: baked.pitch - PARKED_CAR_HOLD_PITCH * 0.9 },
      {
        y: baked.y + PARKED_CAR_HOLD_METRES * 0.9,
        pitch: baked.pitch - PARKED_CAR_HOLD_PITCH * 0.9,
      },
    ];
    for (const change of within) {
      const belt = new ParkedCarBelt(WORN);
      const name = JSON.stringify(change);
      belt.update({ cars: [baked] });
      // The next cell's plan: the same car, a new object, a hair off.
      const planned = [{ ...baked, ...change }];
      belt.update({ cars: planned });
      expect(belt.stats.rebuilds, name).toBe(2);
      expect(belt.bakedCars, name).toBe(1);
      // Drawn as it was baked, which is not where the plan stands it — but within the hold of it.
      expect(held(belt), name).toEqual(fresh([baked]));
      expect(farthestFrom(belt, planned), name).toBeGreaterThan(PARKED_CAR_HOLD_METRES * 0.5);
      expect(farthestFrom(belt, planned), name).toBeLessThanOrEqual(HOLD_METRES);
      belt.dispose();
    }
    const past: readonly Partial<ParkedCar>[] = [
      { y: baked.y + PARKED_CAR_HOLD_METRES * 1.1 },
      { y: baked.y - PARKED_CAR_HOLD_METRES * 1.1 },
      { pitch: baked.pitch + PARKED_CAR_HOLD_PITCH * 1.1 },
      { pitch: baked.pitch - PARKED_CAR_HOLD_PITCH * 1.1 },
    ];
    for (const change of past) {
      const belt = new ParkedCarBelt(WORN);
      const name = JSON.stringify(change);
      belt.update({ cars: [baked] });
      const planned = [{ ...baked, ...change }];
      belt.update({ cars: planned });
      expect(belt.bakedCars, name).toBe(2);
      expect(held(belt), name).toEqual(fresh(planned));
      belt.dispose();
    }
  });

  it('holds every corner of every body within 9.8 mm of where the plan stands it, at both levels and both holds’ ends — #4709', () => {
    expect(HOLD_METRES).toBeCloseTo(0.0098, 6);
    // The farthest any committed corner is from the line a car is pitched about, its wheels' too.
    let reach = 0;
    for (const node of CAR.nodes) {
      const [, ty, tz] = node.translation;
      const position = node.geometry.position;
      for (let at = 0; at < position.length; at += 3) {
        reach = Math.max(
          reach,
          Math.hypot((position[at + 1] as number) + ty, (position[at + 2] as number) + tz),
        );
      }
    }
    expect(reach).toBeGreaterThan(2);
    expect(reach).toBeLessThanOrEqual(PARKED_CAR_HOLD_REACH_METRES);
    let worst = 0;
    for (const [body] of REALISTIC_DELIVERY_CAR_BODIES.entries()) {
      for (const level of ['near', 'far'] as const) {
        for (const pitch of [0, 0.08, -0.12]) {
          for (const [up, tip] of [
            [1, 1],
            [1, -1],
            [-1, 1],
            [-1, -1],
          ] as const) {
            const belt = new ParkedCarBelt(WORN);
            const baked = car({
              x: -30,
              y: 4,
              z: 75,
              heading: 2.1,
              pitch,
              level,
              look: lookOf(body),
            });
            belt.update({ cars: [baked] });
            const planned = [
              {
                ...baked,
                y: baked.y + up * PARKED_CAR_HOLD_METRES * 0.999,
                pitch: baked.pitch + tip * PARKED_CAR_HOLD_PITCH * 0.999,
              },
            ];
            belt.update({ cars: planned });
            expect(belt.bakedCars).toBe(1);
            worst = Math.max(worst, farthestFrom(belt, planned));
            belt.dispose();
          }
        }
      }
    }
    expect(worst).toBeLessThanOrEqual(HOLD_METRES);
    // Non-vacuity: the hold is nearly spent at a bumper, so the bound is not slack by much.
    expect(worst).toBeGreaterThan(HOLD_METRES * 0.85);
  });

  it('holds a car against the height it was baked at, not the plan before, so a creep never adds up — #4709', () => {
    const belt = new ParkedCarBelt(WORN);
    const baked = car({ y: 3, pitch: 0.02 });
    belt.update({ cars: [baked] });
    // Twenty cells, each plan 2 mm higher and 0.0007 rad steeper than the last: 4 cm and 0.014 rad in all.
    let rebakes = 0;
    for (let cell = 1; cell <= 20; cell += 1) {
      const planned = [{ ...baked, y: baked.y + cell * 0.002, pitch: baked.pitch + cell * 0.0007 }];
      const before = belt.bakedCars;
      belt.update({ cars: planned });
      rebakes += belt.bakedCars - before;
      expect(farthestFrom(belt, planned), `cell ${String(cell)}`).toBeLessThanOrEqual(HOLD_METRES);
    }
    // Held for two cells of every three: baked again each time the creep passes the hold.
    expect(rebakes).toBeGreaterThanOrEqual(6);
    expect(rebakes).toBeLessThanOrEqual(7);
    belt.dispose();
  });

  it.each([
    ['a 4 % climb', (along: number): number => 10 + along * 0.04],
    ['rolling ground', (along: number): number => 10 + 12 * Math.sin(along / 90) + along * 0.02],
  ])(
    'bakes few of the cars a new cell names again on %s, and draws each within the hold of its plan — #4709',
    (_name, elevation) => {
      // The street grid of `neighbourhoodFixture`, on a road that is not level:
      // every plan stands its cars on the frame's ground again.
      const town = neighbourhoodFixture();
      const profile = northRoute(3_000, elevation);
      const origin = corridorOrigin(profile);
      const land = landClassMask(town.corridor);
      const mapped = mappedBuildingsOf(footprintPlans(town.corridor, land, profile, origin).plans);
      const start = atStartLine(profile);
      const belt = new ParkedCarBelt(WORN);
      const place = (each: ParkedCar): string =>
        `${String(each.x)},${String(each.z)},${String(each.look)},${each.level}`;
      let last: readonly ParkedCar[] | undefined;
      let plans = 0;
      let namedAgain = 0;
      let moved = 0;
      let bakedAgain = 0;
      let worst = 0;
      // 120 m of it, a frame every 4 m: a new cell every 16 m, and a car's level between.
      for (let distance = 1_000; distance < 1_120; distance += 4) {
        const cars = sceneFrame({
          profile,
          origin,
          state: { ...start, ride: { ...start.ride, distance: metres(distance) } },
          worldCorridor: town.corridor,
          landClass: land,
          mappedBuildings: mapped,
          parkedCars: true,
        }).parkedCars?.cars;
        if (cars === undefined || cars === last) continue;
        const before = new Map((last ?? []).map((each) => [place(each), each]));
        const known = cars.filter((each) => before.has(place(each)));
        const bakes = belt.bakedCars;
        belt.update({ cars });
        if (last !== undefined) {
          plans += 1;
          namedAgain += known.length;
          moved += known.filter((each) => {
            const was = before.get(place(each)) as ParkedCar;
            return was.y !== each.y || was.pitch !== each.pitch;
          }).length;
          // Every bake is either a car this mesh's last did not hold, or one named again.
          bakedAgain += belt.bakedCars - bakes - (cars.length - known.length);
        }
        worst = Math.max(worst, farthestFrom(belt, cars));
        last = cars;
      }
      belt.dispose();
      // The fixture: a street of cars in every plan, and hundreds of them stood
      // a hair higher or lower than the plan before stood them.
      expect(plans).toBeGreaterThan(10);
      expect(namedAgain).toBeGreaterThan(400);
      expect(moved).toBeGreaterThan(namedAgain * 0.15);
      // Few of those are baked again: only the cars a plan stood somewhere else.
      expect(bakedAgain).toBeLessThan(moved * 0.2);
      // And no corner of any car in any mesh is farther than the hold from where its plan stands it.
      expect(worst).toBeLessThanOrEqual(HOLD_METRES);
    },
  );

  it('forgets a car’s corners with the mesh that held it — #4709', () => {
    const belt = new ParkedCarBelt(WORN);
    const here = [car(), car({ z: 9, level: 'far' })];
    const there = [car({ z: 40 })];
    belt.update({ cars: here });
    belt.update({ cars: there });
    expect(belt.bakedCars).toBe(3);
    // Back where it was: the mesh between held neither car, so both are baked again.
    belt.update({ cars: [...here] });
    expect(belt.bakedCars).toBe(5);
    expect(held(belt)).toEqual(fresh(here));
    belt.dispose();
  });

  it('wears the cars’ atlas, its alpha saying where the paint shows, in a program of its own', () => {
    const belt = new ParkedCarBelt(WORN);
    const material = belt.mesh.material as unknown as {
      onBeforeCompile(shader: unknown, renderer: unknown): void;
      customProgramCacheKey(): string;
      map: unknown;
      vertexColors: boolean;
    };
    expect(material.map).toBe(ATLAS);
    expect(material.vertexColors).toBe(true);
    const shader = {
      vertexShader: [
        '#include <common>',
        '#include <fog_pars_vertex>',
        'void main() {',
        '#include <uv_vertex>',
        '#include <begin_vertex>',
        '#include <color_vertex>',
        '#include <fog_vertex>',
        '}',
      ].join('\n'),
      fragmentShader: [
        '#include <common>',
        '#include <fog_pars_fragment>',
        'void main() {',
        '#include <map_fragment>',
        '#include <color_fragment>',
        '#include <opaque_fragment>',
        '#include <tonemapping_fragment>',
        '#include <fog_fragment>',
        '}',
      ].join('\n'),
      uniforms: {} as Record<string, { value: unknown }>,
      defines: {},
    };
    material.onBeforeCompile(shader, undefined);
    const text = shader.fragmentShader;
    // three's map and colour chunks replaced, in that order, by the atlas's.
    expect(text).not.toContain('#include <map_fragment>');
    expect(text).not.toContain('#include <color_fragment>');
    const read = text.indexOf(DELIVERY_CAR_ATLAS_GLSL);
    const paint = text.indexOf(PARKED_CAR_PAINT_GLSL);
    expect(read).toBeGreaterThan(-1);
    expect(paint).toBeGreaterThan(read);
    expect(PARKED_CAR_PAINT_GLSL).toContain('mix( vec3( 1.0 ), vColor.rgb, oylAtlas.a )');
    expect(material.customProgramCacheKey()).toContain('oyl-parked-car');
    // A three bump that moved either chunk throws, and does not draw unpainted cars.
    const moved = {
      ...shader,
      vertexShader: shader.vertexShader,
      fragmentShader: [
        '#include <common>',
        '#include <fog_pars_fragment>',
        'void main() {',
        '#include <opaque_fragment>',
        '#include <tonemapping_fragment>',
        '#include <fog_fragment>',
        '}',
      ].join('\n'),
    };
    const other = new ParkedCarBelt(WORN);
    expect(() => {
      (other.mesh.material as unknown as typeof material).onBeforeCompile(moved, undefined);
    }).toThrow(/#3278's parked cars' paint/);
    other.dispose();
    belt.dispose();
  });

  it('carries a car’s attributes while it holds no car, so the program built before the ride is the one a car is drawn with — #4709', () => {
    // What three keys a program on, of a geometry (`WebGLPrograms.js`): which
    // attributes it carries, and how many parts its colour has.
    const keyed = (belt: ParkedCarBelt): string[] =>
      Object.entries(belt.mesh.geometry.attributes)
        .map(([name, each]) => `${name}/${String(each.itemSize)}`)
        .sort();
    const belt = new ParkedCarBelt(WORN);
    // As the view makes it, before any frame: hidden, and nothing to draw.
    const made = keyed(belt);
    expect(drawnCorners(belt)).toBe(0);
    // A ride's first frame with no car in reach, which `prepare` builds programs from.
    belt.update({ cars: [] });
    const empty = keyed(belt);
    expect(belt.mesh.visible).toBe(false);
    // And a street of cars.
    belt.update({ cars: [car(), car({ z: 20, level: 'far' })] });
    expect(belt.stats.cars).toBe(2);
    const held = keyed(belt);
    expect(held).toEqual(['color/3', 'normal/3', 'position/3', 'uv/2']);
    expect(made).toEqual(held);
    expect(empty).toEqual(held);
    belt.dispose();
  });

  it('is built, and in the scene, before a frame carries a car or a parked cars’ view — whatever the rung — #4721', () => {
    // `ThreeGameView.prepare` compiles what is in the scene when it runs, so
    // the belt has to be there on a frame that carries no car and no parked
    // cars' view: a ride whose first car is a moving one, a rung that draws
    // none (the ladder may step up to one mid-ride), a ride prepared before
    // it has a corridor. This is the condition the view builds its belt by,
    // and it is not asked what the frame carries.
    const keyed = (belt: ParkedCarBelt): string[] =>
      Object.entries(belt.mesh.geometry.attributes)
        .map(([name, each]) => `${name}/${String(each.itemSize)}`)
        .sort();
    const added: unknown[] = [];
    const scene = { add: (mesh: unknown) => added.push(mesh) } as never;
    const belt = parkedCarBeltFor(scene, WORN, true);
    expect(belt).toBeInstanceOf(ParkedCarBelt);
    expect(added).toStrictEqual([belt?.mesh]);
    expect(belt?.mesh.visible).toBe(false);
    // The frame the view then hands it: no view and no moving car, as on a
    // ride with neither yet and on a rung that draws none.
    belt?.update(undefined, undefined);
    expect(belt?.mesh.visible).toBe(false);
    expect(belt?.stats).toMatchObject({ cars: 0, moving: 0, triangles: 0 });
    const empty = keyed(belt as ParkedCarBelt);
    // And the ride's first car, a moving one: drawn by the mesh `prepare`
    // compiled, with the attributes it was compiled with.
    belt?.update(undefined, [moving()]);
    expect(belt?.mesh.visible).toBe(true);
    expect(belt?.stats).toMatchObject({ cars: 1, moving: 1 });
    expect(empty).toEqual(['color/3', 'normal/3', 'position/3', 'uv/2']);
    expect(keyed(belt as ParkedCarBelt)).toEqual(empty);
    belt?.dispose();
    // And none where there is nothing to build it from, or no realistic world drawn.
    expect(parkedCarBeltFor(scene, undefined, true)).toBeUndefined();
    expect(parkedCarBeltFor(scene, WORN, false)).toBeUndefined();
    expect(added).toHaveLength(1);
  });

  it('writes its empty list once, whether a frame has no parked cars’ view or an empty one — #4915', () => {
    const belt = new ParkedCarBelt(WORN);
    // No view (no corridor yet, or a rung that draws none), then a view of
    // none (`NO_PARKED_CARS`, what the scene hands), and back.
    const rebuilds = [undefined, undefined, NO_PARKED_CARS, NO_PARKED_CARS, undefined].map(
      (view) => {
        belt.update(view, undefined);
        return belt.stats.rebuilds;
      },
    );
    expect(rebuilds).toEqual([1, 1, 1, 1, 1]);
    belt.dispose();
  });
});

/** A moving car as a frame carries one — #3283. */
function moving(more: Partial<MovingCar> = {}): MovingCar {
  return {
    kind: 'oncoming',
    x: 0,
    y: 0,
    z: 0,
    heading: 0,
    pitch: 0,
    look: lookOf(0),
    travelled: 0,
    speed: 0,
    curvature: 0,
    ...more,
  };
}

/** Which corners of a body drawn with its wheels are which part, in the order the belt lays them. */
function partsOf(body: number): readonly ('body' | 'front-wheel' | 'back-wheel')[] {
  const roles: ('body' | 'front-wheel' | 'back-wheel')[] = [];
  for (const part of GEOMETRY.parts) {
    if (part.body !== body) continue;
    if (part.role !== 'body' && part.role !== 'front-wheel' && part.role !== 'back-wheel') continue;
    for (let corner = 0; corner < part.position.length / 3; corner += 1) roles.push(part.role);
  }
  return roles;
}

/** Which parts' corners moved between two of the mesh's corner lists, from corner `from`. */
function movedParts(
  before: readonly (readonly [number, number, number])[],
  after: readonly (readonly [number, number, number])[],
  from: number,
  roles: readonly string[],
): ReadonlySet<string> {
  const moved = new Set<string>();
  roles.forEach((role, at) => {
    const a = before[from + at] as readonly [number, number, number];
    const b = after[from + at] as readonly [number, number, number];
    if (Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) > 1e-4) moved.add(role);
  });
  return moved;
}

describe('moving cars in the parked cars’ belt — #3283', () => {
  it('draws them in the one mesh with their wheels, each taking a parked car’s place, so the worst frame is #3278’s', () => {
    const heavy = REALISTIC_DELIVERY_CAR_BODIES.map((_, body) => body).sort(
      (a, b) => committed(b, 'near') - committed(a, 'near'),
    )[0] as number;
    const belt = new ParkedCarBelt(WORN);
    const added: unknown[] = [];
    belt.addTo({ add: (mesh: unknown) => added.push(mesh) } as never);
    // Moving cars alone show the mesh.
    belt.update(undefined, [moving()]);
    expect(belt.mesh.visible).toBe(true);
    expect(belt.stats).toMatchObject({
      cars: 1,
      near: 1,
      moving: 1,
      triangles: committed(0, 'near'),
    });
    // A full street, every car the heaviest asking for its wheels, and the most moving cars.
    const street = Array.from({ length: PARKED_CARS_MAX + 10 }, (_, index) =>
      car({ look: lookOf(heavy), z: index * 6 }),
    );
    const driving = Array.from({ length: MOVING_CARS_MAX + 2 }, (_, index) =>
      moving({ look: lookOf(heavy), z: -20 - index * 8 }),
    );
    belt.update({ cars: street }, driving);
    expect(belt.stats).toMatchObject({
      cars: PARKED_CARS_MAX,
      near: PARKED_CARS_NEAR_MAX,
      moving: MOVING_CARS_MAX,
      triangles: REALISTIC_PARKED_CAR_TRIANGLES,
    });
    expect(added).toHaveLength(REALISTIC_PARKED_CAR_DRAW_CALLS);
    // The moving cars' term, priced off the committed file: inside the parked cars'.
    expect(REALISTIC_MOVING_CAR_TRIANGLES).toBe(MOVING_CARS_MAX * committed(heavy, 'near'));
    expect(MOVING_CARS_MAX).toBeLessThanOrEqual(PARKED_CARS_NEAR_MAX);
    belt.dispose();
  });

  it('rewrites only the moving cars’ corners where only they moved, in the mesh it has', () => {
    const belt = new ParkedCarBelt(WORN);
    const view = { cars: [car({ z: 30 }), car({ z: 40, level: 'far' })] };
    belt.update(view, [moving({ z: -10 })]);
    const built = belt.mesh.geometry;
    uploaded(belt);
    const before = corners(belt);
    const parked = committed(0, 'near') + committed(0, 'far');
    expect(belt.stats).toMatchObject({ rebuilds: 1, moves: 0 });
    // The car drove on: the same body, a new place.
    belt.update(view, [moving({ z: -6, travelled: 4 })]);
    expect(belt.stats).toMatchObject({ rebuilds: 1, moves: 1, moving: 1 });
    expect(belt.mesh.geometry).toBe(built);
    const after = corners(belt);
    // The street as it was, and the moving car four metres on.
    expect(after.slice(0, parked * 3)).toEqual(before.slice(0, parked * 3));
    expect(after[parked * 3]?.[2]).toBeCloseTo((before[parked * 3]?.[2] ?? 0) + 4, 5);
    // Only its range goes up to the GPU.
    expect(uploaded(belt)).toEqual([{ start: parked * 3, count: committed(0, 'near') * 3 }]);
    // Another body is a rebuild; so are other parked cars.
    belt.update(view, [moving({ z: -6, look: lookOf(1) })]);
    expect(belt.stats.rebuilds).toBe(2);
    belt.update({ cars: [car({ z: 50 })] }, [moving({ z: -6, look: lookOf(1) })]);
    expect(belt.stats.rebuilds).toBe(3);
    belt.dispose();
  });

  it('rolls its wheels with distance and steers its front wheels into a bend, through the Delivery car’s pose', () => {
    for (const [body] of REALISTIC_DELIVERY_CAR_BODIES.entries()) {
      const belt = new ParkedCarBelt(WORN);
      const roles = partsOf(body);
      const at = (more: Partial<MovingCar>): readonly (readonly [number, number, number])[] => {
        belt.update(undefined, [moving({ look: lookOf(body), ...more })]);
        return corners(belt);
      };
      const still = at({});
      // A third of a metre on, standing where it stood: its wheels have turned and nothing else.
      expect(movedParts(still, at({ travelled: 0.3 }), 0, roles)).toEqual(
        new Set(['front-wheel', 'back-wheel']),
      );
      // On a bend, at a standstill so its body does not lean: its front wheels alone.
      expect(movedParts(still, at({ curvature: 0.05 }), 0, roles)).toEqual(
        new Set(['front-wheel']),
      );
      // And moving round it, its body leans into it as the Delivery car's does.
      expect(movedParts(still, at({ curvature: 0.05, speed: 12 }), 0, roles).has('body')).toBe(
        true,
      );
      belt.dispose();
    }
  });
});
