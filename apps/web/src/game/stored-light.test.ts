// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * `stored-light.ts` — #4641: which files a ride asks for and when, what is
 * written where, how much of the stored light is drawn, and that the shaders'
 * arithmetic is the arithmetic stated here.
 */

import { describe, expect, it } from 'vitest';

import { GlslProgram } from './glsl-program-testing';
import { glslFunction } from './glsl-testing';
import { blobCasters, type BlobCasters } from './ground-blob';
import {
  LIGHT_AIR_HEIGHTS_METRES,
  LIGHT_BLOCK_SQUARES,
  LIGHT_BOUNCE_FULL,
  LIGHT_COVER_HEIGHTS_METRES,
  LIGHT_FLOOR_STEP_METRES,
  LIGHT_PLANES,
  LIGHT_SQUARE_METRES,
  type StoredSquare,
} from './light-file';
import type { StoredIndex } from './light-index';
import {
  agreement,
  airTexels,
  coverTexels,
  groundTexels,
  indirectLight,
  LIGHT_AGREE_METRES,
  LIGHT_AIR_TEXELS,
  LIGHT_AIR_TOP_METRES,
  LIGHT_DROP_METRES,
  LIGHT_GROUND_GLSL,
  LIGHT_GROUND_TEXELS,
  LIGHT_LEAF_BOUNCE,
  LIGHT_LOAD_METRES,
  LIGHT_NEAR_METRES,
  LIGHT_TURN_SECONDS,
  LIGHT_UP_GLSL,
  LIGHT_WALL_BOUNCE,
  LIGHT_WINDOW_METRES,
  LIGHT_WINDOW_SQUARES,
  lightBounce,
  shadeUp,
  StoredPlan,
  storedLightBytes,
} from './stored-light';
import { STORED_SUN, storedBlock, storedIndex, storedSquare } from './stored-light-testing';

const BLOCK = LIGHT_BLOCK_SQUARES * LIGHT_SQUARE_METRES;
const DUSK = { x: 0.99, y: 0.14, z: 0 };

/** Every square of a block, each its own sun level so that it can be told apart. */
const full = (bx: number, bz: number): readonly StoredSquare[] =>
  Array.from({ length: LIGHT_BLOCK_SQUARES ** 2 }, (_, at) =>
    storedSquare(
      bx * LIGHT_BLOCK_SQUARES + (at % LIGHT_BLOCK_SQUARES),
      bz * LIGHT_BLOCK_SQUARES + Math.floor(at / LIGHT_BLOCK_SQUARES),
      { sun: at % 16 },
    ),
  );

/** Hands `plan` every file it asks for at `rider`, and writes every square it has. */
function settle(plan: StoredPlan, rider: { x: number; z: number }, arrive = true): number {
  for (const entry of plan.toRead(rider)) {
    plan.read(
      entry,
      arrive ? storedBlock(entry.bx, entry.bz, full(entry.bx, entry.bz)) : undefined,
    );
  }
  let written = 0;
  while (plan.toWrite(rider) !== undefined) written += 1;
  return written;
}

/** All nine blocks about the origin's. */
const ABOUT: StoredIndex = storedIndex(
  ...[-1, 0, 1].flatMap((bz) => [-1, 0, 1].map((bx) => [bx, bz] as const)),
);
const MIDDLE = { x: BLOCK / 2, z: BLOCK / 2 };

const plantsAt = (...places: readonly (readonly [number, number])[]): BlobCasters => {
  const plants = blobCasters(Math.max(1, places.length));
  places.forEach(([x, z], at) => Object.assign(plants.casters[at] as object, { x, z }));
  plants.count = places.length;
  return plants;
};

describe('the files a ride asks for', () => {
  it('asks for each block once, nearest first, before the rider is drawn anything of it', () => {
    const plan = new StoredPlan(storedIndex([2, 0], [1, 0], [0, 0]));
    const rider = { x: BLOCK - 1, z: 10 };
    expect(plan.toRead(rider).map(({ bx }) => bx)).toEqual([0, 1]);
    expect(plan.toRead(rider)).toEqual([]);
    const near = { x: 2 * BLOCK - LIGHT_LOAD_METRES, z: 10 };
    expect(plan.toRead({ ...near, x: near.x - 1 })).toEqual([]);
    expect(plan.toRead(near).map(({ bx }) => bx)).toEqual([2]);
    // At a hundred kilometres an hour, that is this long before its first metre is drawn.
    expect((LIGHT_LOAD_METRES - LIGHT_NEAR_METRES[1]) / (100 / 3.6)).toBeGreaterThan(7);
  });

  it('lets a block go once it is well behind, and asks again if the rider comes back', () => {
    const plan = new StoredPlan(storedIndex([0, 0]));
    expect(plan.toRead({ x: 0, z: 0 })).toHaveLength(1);
    plan.toRead({ x: -LIGHT_DROP_METRES + 1, z: 0 });
    expect(plan.toRead({ x: 0, z: 0 })).toHaveLength(0);
    plan.toRead({ x: -LIGHT_DROP_METRES - 1, z: 0 });
    expect(plan.toRead({ x: 0, z: 0 })).toHaveLength(1);
  });

  it('does not take in a file that comes after its block was left behind', () => {
    const plan = new StoredPlan(storedIndex([0, 0]));
    const [entry] = plan.toRead(MIDDLE);
    if (entry === undefined) throw new Error('nothing asked for');
    plan.toRead({ x: -BLOCK * 3, z: 0 });
    plan.read(entry, storedBlock(0, 0, full(0, 0)));
    // Asked for again on the way back: it is not held.
    expect(plan.toRead(MIDDLE)).toHaveLength(1);
  });
});

describe('the window of squares', () => {
  it('writes the nearest square first, each to the place its own corner gives it', () => {
    const plan = new StoredPlan(storedIndex([0, 0], [-1, 0], [0, -1], [-1, -1]));
    for (const entry of plan.toRead({ x: 10, z: 10 })) {
      plan.read(entry, storedBlock(entry.bx, entry.bz, full(entry.bx, entry.bz)));
    }
    const first = plan.toWrite({ x: 10, z: 10 });
    expect(first).toMatchObject({ column: 0, row: 0, square: { ix: 0, iz: 0 } });
    const rest = new Set([`${String(first?.column)},${String(first?.row)}`]);
    let write = plan.toWrite({ x: 10, z: 10 });
    while (write !== undefined) {
      const { column, row, square } = write;
      const { ix, iz } = square as StoredSquare;
      expect([column, row]).toEqual([(ix + 8) % 8, (iz + 8) % 8]);
      rest.add(`${String(column)},${String(row)}`);
      write = plan.toWrite({ x: 10, z: 10 });
    }
    // Every place once: no two squares of a window share one.
    expect(rest.size).toBe(LIGHT_WINDOW_SQUARES ** 2);
  });

  it('writes only the squares that came into reach when the rider moves on', () => {
    const plan = new StoredPlan(ABOUT);
    expect(settle(plan, MIDDLE)).toBe(LIGHT_WINDOW_SQUARES ** 2);
    expect(settle(plan, { ...MIDDLE, x: MIDDLE.x + 20 })).toBe(0);
    expect(settle(plan, { ...MIDDLE, x: MIDDLE.x + LIGHT_SQUARE_METRES })).toBe(
      LIGHT_WINDOW_SQUARES,
    );
  });

  it('reaches further each way than what is drawn, from any place in a square', () => {
    const empty = new Map(
      ABOUT.blocks.map((entry) => [entry, storedBlock(entry.bx, entry.bz, [])] as const),
    );
    for (let at = 0; at < LIGHT_SQUARE_METRES; at += 3) {
      const plan = new StoredPlan(ABOUT);
      const rider = { x: MIDDLE.x + at, z: MIDDLE.z + ((at * 7) % LIGHT_SQUARE_METRES) };
      for (const entry of plan.toRead(rider)) plan.read(entry, empty.get(entry));
      while (plan.toWrite(rider) !== undefined);
      expect(plan.covers(rider), String(at)).toBe(true);
    }
    expect(LIGHT_NEAR_METRES[1] * 2 + LIGHT_SQUARE_METRES).toBeLessThanOrEqual(LIGHT_WINDOW_METRES);
  });

  it('writes a late file over the open ground that stood in for it', () => {
    const plan = new StoredPlan(storedIndex([0, 0]));
    const [entry] = plan.toRead(MIDDLE);
    if (entry === undefined) throw new Error('nothing asked for');
    for (let write = plan.toWrite(MIDDLE); write !== undefined; write = plan.toWrite(MIDDLE)) {
      expect(write.square).toBeUndefined();
    }
    expect(plan.covers(MIDDLE)).toBe(false);
    plan.read(entry, storedBlock(0, 0, full(0, 0)));
    let written = 0;
    for (let write = plan.toWrite(MIDDLE); write !== undefined; write = plan.toWrite(MIDDLE)) {
      expect(write.square).toBeDefined();
      written += 1;
    }
    expect(written).toBe(LIGHT_WINDOW_SQUARES ** 2);
    expect(plan.covers(MIDDLE)).toBe(true);
  });

  it('is one square, read once, where a loop’s finish comes back to its start', () => {
    const plan = new StoredPlan(ABOUT);
    settle(plan, MIDDLE);
    // The far side of the loop, near enough that the block is still held, and back.
    settle(plan, { x: MIDDLE.x + BLOCK / 2, z: MIDDLE.z });
    settle(plan, MIDDLE);
    expect(plan.toRead(MIDDLE)).toEqual([]);
    expect(plan.covers(MIDDLE)).toBe(true);
  });
});

describe('how much of the stored light is drawn', () => {
  const ready = (): StoredPlan => {
    const plan = new StoredPlan(ABOUT);
    settle(plan, MIDDLE);
    return plan;
  };

  it('turns to it over two seconds and not on a frame', () => {
    const plan = ready();
    expect(plan.share).toEqual({ sky: 0, sun: 0 });
    let last = 0;
    for (let frame = 0; frame < LIGHT_TURN_SECONDS * 60; frame += 1) {
      const { sky, sun } = plan.step(MIDDLE, STORED_SUN, true, 1 / 60);
      expect(sun).toBe(sky);
      expect(sky - last).toBeLessThan(0.0084);
      last = sky;
    }
    expect(last).toBeCloseTo(1, 6);
  });

  it('is none while a file is late or missing, and needs the device all the while', () => {
    const plan = new StoredPlan(ABOUT);
    settle(plan, MIDDLE, false);
    expect(plan.step(MIDDLE, STORED_SUN, true, 10)).toEqual({ sky: 0, sun: 0 });
    expect(plan.needsDevice(MIDDLE, STORED_SUN)).toBe(true);
  });

  it('needs the device no more once all of it is drawn, and again as soon as it is not', () => {
    const plan = ready();
    plan.step(MIDDLE, STORED_SUN, true, 1);
    expect(plan.needsDevice(MIDDLE, STORED_SUN)).toBe(true);
    plan.step(MIDDLE, STORED_SUN, true, 1);
    expect(plan.needsDevice(MIDDLE, STORED_SUN)).toBe(false);
    expect(plan.needsDevice(MIDDLE, DUSK)).toBe(true);
    expect(plan.needsDevice({ x: MIDDLE.x + 400, z: MIDDLE.z }, STORED_SUN)).toBe(true);
  });

  it('under another sun keeps the sky’s shade and the bounce, and turns the sun’s to the device', () => {
    const plan = ready();
    plan.step(MIDDLE, STORED_SUN, true, 10);
    expect(plan.step(MIDDLE, DUSK, true, 1)).toEqual({ sky: 1, sun: 0.5 });
    expect(plan.step(MIDDLE, DUSK, true, 1)).toEqual({ sky: 1, sun: 0 });
    expect(plan.step(MIDDLE, STORED_SUN, true, 1)).toEqual({ sky: 1, sun: 0.5 });
  });

  it('never turns to a window the device has not baked: it holds what it draws', () => {
    const plan = ready();
    plan.step(MIDDLE, STORED_SUN, true, 10);
    expect(plan.step(MIDDLE, DUSK, false, 1)).toEqual({ sky: 1, sun: 1 });
    expect(plan.step(MIDDLE, DUSK, true, 1).sun).toBe(0.5);
  });
});

describe('the planting the light was worked out for', () => {
  const PLANTS = [
    [260, 250],
    [250, 262],
    [270, 240],
    [240, 270],
  ] as const;
  const planted = (places: readonly (readonly [number, number])[]): StoredPlan => {
    const plan = new StoredPlan(storedIndex([0, 0]));
    const [entry] = plan.toRead(MIDDLE);
    if (entry === undefined) throw new Error('nothing asked for');
    const squares = full(0, 0);
    const { side } = LIGHT_PLANES.witness;
    for (const [x, z] of places) {
      const [ix, iz] = [Math.floor(x / 64), Math.floor(z / 64)];
      const square = squares.find((each) => each.ix === ix && each.iz === iz) as StoredSquare;
      square.planes.witness[Math.floor((z - iz * 64) / 2) * side + Math.floor((x - ix * 64) / 2)] =
        1;
    }
    plan.read(entry, storedBlock(0, 0, squares));
    while (plan.toWrite(MIDDLE) !== undefined);
    return plan;
  };

  it('draws it where the ride’s plants are its own, one of four aside', () => {
    const plan = planted(PLANTS);
    plan.compare(MIDDLE, plantsAt(...PLANTS));
    expect(plan.step(MIDDLE, STORED_SUN, true, 10).sky).toBe(1);
    plan.compare(MIDDLE, plantsAt(...PLANTS.slice(1)));
    expect(plan.step(MIDDLE, STORED_SUN, true, 10).sky).toBe(1);
  });

  it('turns to the device’s where the planting is another, and back where it is not', () => {
    const plan = planted(PLANTS);
    plan.step(MIDDLE, STORED_SUN, true, 10);
    plan.compare(MIDDLE, plantsAt(...PLANTS.map(([x, z]) => [x + 5, z + 5] as const)));
    expect(plan.needsDevice(MIDDLE, STORED_SUN)).toBe(true);
    expect(plan.step(MIDDLE, STORED_SUN, true, 1).sky).toBe(0.5);
    expect(plan.step(MIDDLE, STORED_SUN, true, 1).sky).toBe(0);
    plan.compare(MIDDLE, plantsAt(...PLANTS));
    expect(plan.step(MIDDLE, STORED_SUN, true, 1).sky).toBe(0.5);
  });

  it('says nothing where too little stands to tell by, and counts nothing further off', () => {
    const square = (): undefined => undefined;
    expect(agreement(MIDDLE, plantsAt(...PLANTS.slice(1)), square)).toBeUndefined();
    expect(agreement(MIDDLE, plantsAt(...PLANTS), square)).toBe(0);
    const far = PLANTS.map(([x, z]) => [x + LIGHT_AGREE_METRES + 20, z] as const);
    expect(agreement(MIDDLE, plantsAt(...far), square)).toBeUndefined();
  });

  it('is compared once its squares are here, and again after as far as the device goes between bakes', () => {
    const plan = new StoredPlan(storedIndex([0, 0]));
    expect(plan.compareDue(MIDDLE)).toBe(false);
    settle(plan, MIDDLE);
    expect(plan.compareDue(MIDDLE)).toBe(true);
    plan.compare(MIDDLE, plantsAt());
    expect(plan.compareDue({ x: MIDDLE.x + 23, z: MIDDLE.z })).toBe(false);
    expect(plan.compareDue({ x: MIDDLE.x + 24, z: MIDDLE.z })).toBe(true);
  });
});

describe('the textures', () => {
  it('gives the ground each plane as a share, in its own channel', () => {
    const into = new Uint8Array(LIGHT_GROUND_TEXELS ** 2 * 4).fill(9);
    groundTexels(storedSquare(0, 0, { sun: 15, canopy: 31, walls: 0, bounce: 31 }), into);
    expect([...into.slice(0, 4)]).toEqual([255, 255, 0, 255]);
    expect([...into.slice(-4)]).toEqual([255, 255, 0, 255]);
    groundTexels(undefined, into);
    expect(into.every((each) => each === 0)).toBe(true);
  });

  it('draws an edge plane out so that two squares that agree on their edge agree beside it', () => {
    const ramp = storedSquare(0, 0);
    const { side } = LIGHT_PLANES.canopy;
    ramp.planes.canopy.forEach((_, at, plane) => {
      plane[at] = Math.floor((at % side) / 2);
    });
    const into = new Uint8Array(LIGHT_GROUND_TEXELS ** 2 * 4);
    groundTexels(ramp, into);
    const row = Array.from({ length: LIGHT_GROUND_TEXELS }, (_, at) => into[at * 4 + 1] as number);
    // It only ever rises, from within half a texel of none to within half a texel of the edge's own.
    expect(row).toEqual([...row].sort((a, b) => a - b));
    expect(row[0]).toBeLessThan(5);
    expect(row.at(-1)).toBeGreaterThan(Math.round((16 / 31) * 255) - 5);
  });

  it('gives the air each height its own channel, and the ground’s height in metres', () => {
    const square = storedSquare(
      0,
      0,
      { air0: 15, air1: 0, air2: 15, coverLow: 31, floorLight: 31 },
      -123,
    );
    const air = new Uint8Array(LIGHT_AIR_TEXELS ** 2 * 4);
    airTexels(square, air);
    expect([...air.slice(0, 4)]).toEqual([255, 0, 255, 0]);
    const cover = new Float32Array(LIGHT_AIR_TEXELS ** 2 * 4);
    coverTexels(square, cover);
    expect(cover[0]).toBeCloseTo(-123 * LIGHT_FLOOR_STEP_METRES, 4);
    expect([...cover.slice(1, 4)]).toEqual([1, 0, 1]);
  });

  it('comes to a megabyte and a fifth', () => {
    expect(storedLightBytes()).toBe(512 * 512 * 4 + 128 * 128 * 4 + 128 * 128 * 8);
  });
});

describe('the shaders’ arithmetic', () => {
  const number = (value: unknown): number => value as number;

  it('lights a thing that stands up as `indirectLight` says', () => {
    const run = glslFunction(LIGHT_UP_GLSL, 'oylStoredIndirect');
    for (const cover of [0, 0.4, 1]) {
      for (const lost of [0, 0.7, 1]) {
        for (const upward of [-1, 0, 0.5, 1]) {
          expect(number(run(cover, lost, upward))).toBeCloseTo(
            indirectLight(cover, lost, upward),
            9,
          );
        }
      }
    }
    // Open ground is as it always was, whichever way a surface faces.
    for (const upward of [-1, 0, 1]) expect(indirectLight(0, 0, upward)).toBeCloseTo(1, 12);
    // Cover darkens what faces up most, and shaded ground what faces down.
    expect(indirectLight(1, 0, 1)).toBeLessThan(indirectLight(1, 0, -1));
    expect(indirectLight(0, 1, -1)).toBeLessThan(indirectLight(0, 1, 1));
  });

  it('shades a thing at each height as was stored there, and not at all above the top', () => {
    const shade = [0.1, 0.9, 0.3, 0.7];
    LIGHT_AIR_HEIGHTS_METRES.forEach((height, at) => {
      expect(shadeUp(shade, height)).toBeCloseTo(shade[at] as number, 12);
    });
    expect(shadeUp(shade, 0)).toBeCloseTo(0.1, 12);
    expect(shadeUp(shade, LIGHT_AIR_TOP_METRES)).toBe(0);
    expect(shadeUp(shade, 300)).toBe(0);
    // The shader's own text, its four numbers named apart: the reader knows no `vec4`.
    const program = new GlslProgram(
      LIGHT_UP_GLSL.replace('vec4 shade', 'float sx, float sy, float sz, float sw').replace(
        /shade\.([xyzw])/g,
        's$1',
      ),
    );
    for (const up of [-1, 0, 1, 3, 5, 8, 11, 16, 22, 30, 44, 60]) {
      expect(number(program.call('oylStoredShadeUp', ...shade, up)), String(up)).toBeCloseTo(
        shadeUp(shade, up),
        9,
      );
    }
    // The sky's shade: the low one, the high one, half way between them, and gone at the top.
    const cover = (up: number): number => number(program.call('oylStoredCoverUp', 0.8, 0.2, up));
    const [low, high] = LIGHT_COVER_HEIGHTS_METRES;
    expect([cover(0), cover(low), cover((low + high) / 2), cover(high)]).toEqual([
      0.8,
      0.8,
      expect.closeTo(0.5, 9),
      expect.closeTo(0.2, 9),
    ]);
    expect(cover(LIGHT_AIR_TOP_METRES)).toBe(0);
  });

  it('gives a bounce the colour of what it came off', () => {
    const run = glslFunction(LIGHT_GROUND_GLSL, 'oylStoredBounce');
    for (const [bounce, canopy, walls] of [
      [1, 1, 0],
      [0.5, 0, 1],
      [0.8, 0.3, 0.6],
      [0, 1, 1],
    ] as const) {
      const [r, g, b] = lightBounce(bounce, canopy, walls);
      const drawn = run(bounce, canopy, walls) as readonly [number, number, number];
      [r, g, b].forEach((each, at) => {
        expect(drawn[at]).toBeCloseTo(each as number, 9);
      });
    }
    expect(lightBounce(1, 1, 0)).toEqual(LIGHT_LEAF_BOUNCE.map((each) => each * LIGHT_BOUNCE_FULL));
    // A colour, and no more light: each has a luminance of one.
    for (const [r, g, b] of [LIGHT_LEAF_BOUNCE, LIGHT_WALL_BOUNCE]) {
      expect(0.2126 * r + 0.7152 * g + 0.0722 * b).toBeCloseTo(1, 1);
    }
  });
});
