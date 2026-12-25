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
import type { StoredIndex } from './light-file';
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
  type Agreement,
} from './stored-light';
import { buildingsMark, PLANT_MARK, standingMark } from './light-witness';
import { mappedBuildingsOf, type MappedBuildings } from './mapped-buildings';
import type { ScatterItem } from './scatter';
import {
  standingPlan,
  STORED_SUN,
  storedBlock,
  storedIndex,
  storedSquare,
} from './stored-light-testing';

const BLOCK = LIGHT_BLOCK_SQUARES * LIGHT_SQUARE_METRES;
const DUSK = { x: 0.99, y: 0.14, z: 0 };

/** Four plants about {@link MIDDLE}: as few as can be told by. */
const PLANTS = [
  [260, 250],
  [250, 262],
  [270, 240],
  [240, 270],
] as const;

/** Writes `mark` into the cell of `squares` that `(x, z)` is in, where one of them holds it. */
function stood(squares: readonly StoredSquare[], x: number, z: number, mark = PLANT_MARK): void {
  const { side } = LIGHT_PLANES.witness;
  const [ix, iz] = [Math.floor(x / 64), Math.floor(z / 64)];
  const square = squares.find((each) => each.ix === ix && each.iz === iz);
  if (square === undefined) return;
  square.planes.witness[Math.floor((z - iz * 64) / 2) * side + Math.floor((x - ix * 64) / 2)] =
    mark;
}

/**
 * Every square of a block, each its own sun level so that it can be told
 * apart, with {@link PLANTS} where they stand and the mark of `buildings`.
 */
const full = (
  bx: number,
  bz: number,
  buildings: MappedBuildings = NO_BUILDINGS,
): readonly StoredSquare[] => {
  const squares = Array.from({ length: LIGHT_BLOCK_SQUARES ** 2 }, (_, at) => {
    const ix = bx * LIGHT_BLOCK_SQUARES + (at % LIGHT_BLOCK_SQUARES);
    const iz = bz * LIGHT_BLOCK_SQUARES + Math.floor(at / LIGHT_BLOCK_SQUARES);
    return storedSquare(ix, iz, { sun: at % 16 }, 0, buildingsMark(buildings, STORED_SUN, ix, iz));
  });
  for (const [x, z] of PLANTS) stood(squares, x, z);
  return squares;
};
const NO_BUILDINGS = mappedBuildingsOf([]);

/** Hands `plan` every file it asks for at `rider`, and writes every square it has. */
function settle(
  plan: StoredPlan,
  rider: { x: number; z: number },
  arrive = true,
  buildings?: MappedBuildings,
): number {
  for (const entry of plan.toRead(rider)) {
    plan.read(
      entry,
      arrive ? storedBlock(entry.bx, entry.bz, full(entry.bx, entry.bz, buildings)) : undefined,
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
    plan.compare(MIDDLE, plantsAt(...PLANTS), []);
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
    const plan = new StoredPlan(storedIndex([0, 0], [2, 0]));
    settle(plan, MIDDLE);
    plan.compare(MIDDLE, plantsAt(...PLANTS), []);
    // On to where the next file is asked for, and does not come.
    const on = { x: 2 * BLOCK - 100, z: MIDDLE.z };
    settle(plan, on, false);
    expect(plan.step(on, STORED_SUN, true, 10)).toEqual({ sky: 0, sun: 0 });
    expect(plan.needsDevice(on, STORED_SUN)).toBe(true);
    // Where every file is, it is drawn: the one that is late is all that held it.
    settle(plan, MIDDLE);
    expect(plan.step(MIDDLE, STORED_SUN, true, 10)).toEqual({ sky: 1, sun: 1 });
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
  const ready = (houses: readonly ScatterItem[] = []): StoredPlan => {
    const plan = new StoredPlan(storedIndex([0, 0]));
    const [entry] = plan.toRead(MIDDLE);
    if (entry === undefined) throw new Error('nothing asked for');
    const squares = full(0, 0);
    for (const house of houses) stood(squares, house.x, house.z, standingMark(house));
    plan.read(entry, storedBlock(0, 0, squares));
    while (plan.toWrite(MIDDLE) !== undefined);
    return plan;
  };
  const drawn = (plan: StoredPlan): number => plan.step(MIDDLE, STORED_SUN, true, 10).sky;

  it('is drawn where the ride’s plants are its own, one of four aside', () => {
    const plan = ready();
    plan.compare(MIDDLE, plantsAt(...PLANTS), []);
    expect(drawn(plan)).toBe(1);
    plan.compare(MIDDLE, plantsAt(...PLANTS.slice(1)), []);
    expect(drawn(plan)).toBe(1);
  });

  it('turns to the device’s where the planting is another, and back where it is not', () => {
    const plan = ready();
    plan.compare(MIDDLE, plantsAt(...PLANTS), []);
    plan.step(MIDDLE, STORED_SUN, true, 10);
    plan.compare(MIDDLE, plantsAt(...PLANTS.map(([x, z]) => [x + 5, z + 5] as const)), []);
    expect(plan.needsDevice(MIDDLE, STORED_SUN)).toBe(true);
    expect(plan.step(MIDDLE, STORED_SUN, true, 1).sky).toBe(0.5);
    expect(plan.step(MIDDLE, STORED_SUN, true, 1).sky).toBe(0);
    plan.compare(MIDDLE, plantsAt(...PLANTS), []);
    expect(plan.step(MIDDLE, STORED_SUN, true, 1).sky).toBe(0.5);
  });

  it('is not drawn before there were plants enough to tell by — #4845', () => {
    const plan = ready();
    expect(drawn(plan)).toBe(0);
    expect(plan.needsDevice(MIDDLE, STORED_SUN)).toBe(true);
    // Nothing near this rider, in the ride or in the light.
    const bare = { x: MIDDLE.x + 100, z: MIDDLE.z + 100 };
    for (let look = 0; look < 5; look += 1) plan.compare(bare, plantsAt(), []);
    expect(drawn(plan)).toBe(0);
    plan.compare(MIDDLE, plantsAt(...PLANTS), []);
    expect(drawn(plan)).toBe(1);
    // And what the ride has shown holds over a stretch with nothing to tell by.
    plan.compare(bare, plantsAt(), []);
    expect(drawn(plan)).toBe(1);
  });

  it('counts the few plants of one look with those of the next, either way — #4845', () => {
    const own = ready();
    // Two of the four are out of this rider's reach, and the other two of the next look's.
    const aside = { x: MIDDLE.x + 34, z: MIDDLE.z - 30 };
    const across = { x: MIDDLE.x - 34, z: MIDDLE.z + 30 };
    expect(seen(aside, PLANTS)).toEqual({ both: 2, either: 2, houses: true });
    expect(seen(across, PLANTS)).toEqual({ both: 2, either: 2, houses: true });
    own.compare(aside, plantsAt(...PLANTS), []);
    expect(drawn(own)).toBe(0);
    own.compare(across, plantsAt(...PLANTS), []);
    expect(drawn(own)).toBe(1);
    // Two plants the light has none of, and two more further on: another planting.
    const bare = { x: MIDDLE.x + 100, z: MIDDLE.z + 100 };
    const on = { x: bare.x, z: bare.z + 90 };
    const strange = [bare, on].flatMap(({ x, z }) => [[x, z] as const, [x + 9, z] as const]);
    own.compare(bare, plantsAt(...strange), []);
    expect(drawn(own)).toBe(1);
    own.compare(on, plantsAt(...strange), []);
    expect(drawn(own)).toBe(0);
  });

  it('counts a plant once however many looks it is in reach of: two agree in none of them — #4846', () => {
    const own = ready();
    const aside = { x: MIDDLE.x + 34, z: MIDDLE.z - 30 };
    for (const step of [0, 1, 2, 3]) {
      own.compare({ ...aside, x: aside.x + step }, plantsAt(...PLANTS), []);
      expect(drawn(own), String(step)).toBe(0);
    }
    // The other two, with the first still in reach, make four.
    own.compare(MIDDLE, plantsAt(...PLANTS), []);
    expect(drawn(own)).toBe(1);
    // And once told by, all of them tell again.
    own.compare(MIDDLE, plantsAt(), []);
    expect(drawn(own)).toBe(0);
    own.compare(MIDDLE, plantsAt(...PLANTS), []);
    expect(drawn(own)).toBe(1);
  });

  it('is not told by three plants, all of them its own — #4846', () => {
    // Out of reach of the fourth, 14 metres north-west of the middle.
    const three = { x: MIDDLE.x + 18, z: MIDDLE.z - 18 };
    expect(seen(three, PLANTS)).toEqual({ both: 3, either: 3, houses: true });
    const plan = ready();
    plan.compare(three, plantsAt(...PLANTS), []);
    expect(drawn(plan)).toBe(0);
  });

  /** What {@link agreement} sees of `places` round `rider`, against the squares {@link full} makes. */
  const seen = (
    rider: { x: number; z: number },
    places: readonly (readonly [number, number])[],
    items: readonly ScatterItem[] = [],
  ): Agreement => {
    const block = storedBlock(0, 0, full(0, 0));
    return agreement(rider, plantsAt(...places), items, (ix, iz) => block.at(ix, iz));
  };

  it('counts what is within reach of the rider and nothing further off', () => {
    expect(seen(MIDDLE, PLANTS)).toEqual({ both: 4, either: 4, houses: true });
    expect(seen(MIDDLE, PLANTS.slice(1))).toEqual({ both: 3, either: 4, houses: true });
    const more = [...PLANTS, [MIDDLE.x, MIDDLE.z]] as const;
    expect(seen(MIDDLE, more)).toEqual({ both: 4, either: 5, houses: true });
    const far = PLANTS.map(([x, z]) => [x + LIGHT_AGREE_METRES + 20, z] as const);
    expect(seen(MIDDLE, [...PLANTS, ...far])).toEqual({ both: 4, either: 4, houses: true });
  });

  const HOUSE: ScatterItem = {
    kind: 'building',
    x: 275,
    y: 0,
    z: 262,
    rotation: 1,
    scale: 1,
    variant: 0,
  };

  it('is another where one house among all its plants is gone, new, or another — #4845', () => {
    const own = plantsAt(...PLANTS);
    const plan = ready([HOUSE]);
    plan.compare(MIDDLE, own, [HOUSE]);
    expect(drawn(plan)).toBe(1);
    for (const items of [
      [],
      [{ ...HOUSE, house: 3 }],
      [{ ...HOUSE, scale: 1.2 }],
      [{ ...HOUSE, x: HOUSE.x - 3 }],
      [HOUSE, { ...HOUSE, z: HOUSE.z - 12 }],
    ]) {
      plan.compare(MIDDLE, own, items);
      expect(drawn(plan), JSON.stringify(items)).toBe(0);
      plan.compare(MIDDLE, own, [HOUSE]);
      expect(drawn(plan)).toBe(1);
    }
    // With no plant to tell by, a house is enough to say it is another scene.
    const bare = { x: HOUSE.x + 38, z: HOUSE.z };
    plan.compare(bare, plantsAt(), []);
    expect(drawn(plan)).toBe(0);
  });

  it('takes no notice of a fence, or of a house too far off to have been compared', () => {
    const plan = ready([HOUSE]);
    const fence: ScatterItem = { ...HOUSE, kind: 'fence', x: 262 };
    const far = { ...HOUSE, x: MIDDLE.x + LIGHT_AGREE_METRES + 5 };
    plan.compare(MIDDLE, plantsAt(...PLANTS), [HOUSE, fence, far]);
    expect(drawn(plan)).toBe(1);
  });

  it('is compared once its squares are here, and again after as far as the device goes between bakes', () => {
    const plan = new StoredPlan(storedIndex([0, 0]));
    expect(plan.compareDue(MIDDLE)).toBe(false);
    settle(plan, MIDDLE);
    expect(plan.compareDue(MIDDLE)).toBe(true);
    plan.compare(MIDDLE, plantsAt(), []);
    expect(plan.compareDue({ x: MIDDLE.x + 23, z: MIDDLE.z })).toBe(false);
    expect(plan.compareDue({ x: MIDDLE.x + 24, z: MIDDLE.z })).toBe(true);
  });
});

describe('the buildings the light was worked out for — #4845', () => {
  /** Two buildings, one of them in a square of its own well ahead of the rider. */
  const NEAR = standingPlan(330, 300, 12);
  const AHEAD = standingPlan(MIDDLE.x, 480, 12);
  const OWN = mappedBuildingsOf([NEAR, AHEAD]);

  /** A ride among `buildings`, all of whose plants are its own, with the light worked out for {@link OWN}. */
  const riding = (buildings: MappedBuildings | undefined, rider = MIDDLE): StoredPlan => {
    const plan = new StoredPlan(ABOUT);
    plan.drawnWith(buildings);
    settle(plan, rider, true, OWN);
    plan.compare(MIDDLE, plantsAt(...PLANTS), []);
    return plan;
  };
  const drawn = (plan: StoredPlan, rider = MIDDLE): number =>
    plan.step(rider, STORED_SUN, true, 10).sky;

  it('is drawn among the same ones, planned again as they are on every ride', () => {
    const plan = riding(mappedBuildingsOf([NEAR, AHEAD]));
    expect(drawn(plan)).toBe(1);
    expect(plan.needsDevice(MIDDLE, STORED_SUN)).toBe(false);
  });

  it.each([
    ['one gone', mappedBuildingsOf([AHEAD])],
    ['one new', mappedBuildingsOf([NEAR, AHEAD, standingPlan(200, 200)])],
    ['one a storey taller', mappedBuildingsOf([standingPlan(330, 300, 15), AHEAD])],
    ['none, on a map with none', mappedBuildingsOf([])],
    ['no map at all', undefined],
  ])('draws the device’s light with %s, however well the plants agree', (_, buildings) => {
    const plan = riding(buildings);
    expect(drawn(plan)).toBe(0);
    expect(plan.needsDevice(MIDDLE, STORED_SUN)).toBe(true);
  });

  it('turns back only while ground the building shaded is drawn', () => {
    const plan = riding(mappedBuildingsOf([AHEAD]));
    expect(drawn(plan)).toBe(0);
    const on = { x: MIDDLE.x, z: MIDDLE.z + 3 * LIGHT_NEAR_METRES[1] };
    settle(plan, on, true, OWN);
    expect(drawn(plan, on)).toBe(1);
  });

  it('notices one ahead before any ground it shaded is drawn', () => {
    const short = { x: MIDDLE.x, z: MIDDLE.z - 200 };
    const plan = riding(mappedBuildingsOf([NEAR]), short);
    // Its square is held, and past what is drawn.
    expect(drawn(plan, short)).toBe(1);
    settle(plan, MIDDLE, true, OWN);
    expect(drawn(plan)).toBe(0);
  });

  it('is drawn over a square nothing is stored for, whatever has been built there — #4846', () => {
    // Its light is open ground's, which no building can have made wrong.
    const plan = new StoredPlan(ABOUT);
    const [ix, iz] = [Math.floor(NEAR.centroid.x / 64), Math.floor(NEAR.centroid.z / 64)];
    const without = (each: StoredSquare): boolean =>
      Math.abs(each.ix - ix) > 1 || Math.abs(each.iz - iz) > 1;
    plan.drawnWith(mappedBuildingsOf([NEAR]));
    for (const { bx, bz, ...entry } of plan.toRead(MIDDLE)) {
      const block = storedBlock(bx, bz, full(bx, bz).filter(without));
      plan.read({ bx, bz, ...entry }, block);
    }
    while (plan.toWrite(MIDDLE) !== undefined);
    expect(plan.covers(MIDDLE)).toBe(true);
    // Where the square IS stored, and says nothing stood there, it is not.
    const stored = riding(mappedBuildingsOf([NEAR]));
    expect(stored.covers(MIDDLE)).toBe(false);
  });

  it('compares every square again among other buildings, and none among the same', () => {
    const plan = riding(OWN);
    plan.drawnWith(OWN);
    expect(plan.toWrite(MIDDLE)).toBeUndefined();
    plan.drawnWith(mappedBuildingsOf([AHEAD]));
    expect(plan.covers(MIDDLE)).toBe(false);
    expect(settle(plan, MIDDLE)).toBe(LIGHT_WINDOW_SQUARES ** 2);
    expect(plan.covers(MIDDLE)).toBe(false);
    plan.drawnWith(OWN);
    settle(plan, MIDDLE);
    expect(plan.covers(MIDDLE)).toBe(true);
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
