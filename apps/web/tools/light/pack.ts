// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **A route's worked-out light, as the files a ride reads** — #4641:
 * `bake.ts`' planes cut into `src/game/light-file.ts`' squares and blocks.
 */

import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';

import {
  encodeStoredBlock,
  LIGHT_AIR_HEIGHTS_METRES,
  LIGHT_BLOCK_SQUARES,
  LIGHT_BOUNCE_FULL,
  LIGHT_FLOOR_SIDE,
  LIGHT_FLOOR_STEP_METRES,
  LIGHT_PLANES,
  LIGHT_SQUARE_METRES,
  type StoredPlaneName,
  type StoredSquare,
} from '../../src/game/light-file';
import { buildingsMark, PLANT_MARK } from '../../src/game/light-witness';

import { FLOOR_LIGHT_OPEN, LIGHT_REACH_METRES, squaresOf, type Baked, type Raster } from './bake';
import type { LightScene } from './scene';

/** Light is faded to none over the last of its reach, from this far off the road, metres. */
const FADE_FROM_METRES = 120;

/** A block's file. */
export interface LightBlockFile {
  readonly bx: number;
  readonly bz: number;
  readonly squares: number;
  readonly bytes: Uint8Array;
  readonly sha256: string;
}

/** How much of the light at `lateral` metres from the road is kept, 1 down to 0. */
export function lightFade(lateral: number): number {
  const out = (lateral - FADE_FROM_METRES) / (LIGHT_REACH_METRES - FADE_FROM_METRES);
  const past = Math.min(1, Math.max(0, out));
  return 1 - past * past * (3 - 2 * past);
}

/** The mean of the texels of `raster` within half `span` metres of `(x, z)`, those with no light left out. */
export function meanOver(raster: Raster, x: number, z: number, span: number): number {
  const { texelMetres: texel, left, near, wide, deep, values } = raster;
  const from = (at: number, origin: number): number =>
    Math.max(0, Math.round((at - span / 2 - origin) / texel));
  const to = (at: number, origin: number, limit: number): number =>
    Math.min(limit, Math.round((at + span / 2 - origin) / texel));
  let sum = 0;
  let count = 0;
  for (let row = from(z, near); row < to(z, near, deep); row += 1) {
    for (let column = from(x, left); column < to(x, left, wide); column += 1) {
      const value = values[row * wide + column] as number;
      if (Number.isNaN(value)) continue;
      sum += value;
      count += 1;
    }
  }
  return count === 0 ? Number.NaN : sum / count;
}

/** The squares of a scene's light. */
export function lightSquares(scene: LightScene, baked: Baked): readonly StoredSquare[] {
  const raster = (name: string): Raster => {
    const held = baked.get(name);
    if (held === undefined) throw new Error(`light: no plane called ${name}`);
    return held;
  };
  const marks = marksOf(scene);
  return squaresOf(scene).map(([ix, iz]) => {
    const [cornerX, cornerZ] = [ix * LIGHT_SQUARE_METRES, iz * LIGHT_SQUARE_METRES];
    /** A plane of `value` at each sample, 0 to 1; an edge plane's samples stand on the square's edges. */
    const plane = (name: StoredPlaneName, value: (x: number, z: number) => number): Uint8Array => {
      const { side, levels } = LIGHT_PLANES[name];
      const edge = side % 2 === 1;
      const step = LIGHT_SQUARE_METRES / (edge ? side - 1 : side);
      const out = new Uint8Array(side * side);
      for (let i = 0; i < out.length; i += 1) {
        const x = cornerX + ((i % side) + (edge ? 0 : 0.5)) * step;
        const z = cornerZ + (Math.floor(i / side) + (edge ? 0 : 0.5)) * step;
        const kept = lightFade(scene.land.at(x, z)?.lateral ?? Number.POSITIVE_INFINITY);
        const share = kept === 0 ? 0 : value(x, z) * kept;
        out[i] = Math.round(Math.min(1, Math.max(0, share)) * levels);
      }
      return out;
    };
    const shaded = (from: string, span: number) => (x: number, z: number) =>
      1 - meanOver(raster(from), x, z, span);
    const air = (at: number) => shaded(`air-sun-${String(LIGHT_AIR_HEIGHTS_METRES[at])}`, 4);
    const floor = new Int16Array(LIGHT_FLOOR_SIDE ** 2);
    const step = LIGHT_SQUARE_METRES / LIGHT_FLOOR_SIDE;
    for (let i = 0; i < floor.length; i += 1) {
      const place = scene.land.at(
        cornerX + ((i % LIGHT_FLOOR_SIDE) + 0.5) * step,
        cornerZ + (Math.floor(i / LIGHT_FLOOR_SIDE) + 0.5) * step,
      );
      floor[i] = Math.round((place?.height ?? 0) / LIGHT_FLOOR_STEP_METRES);
    }
    const { buildings, witness } = marks(ix, iz);
    return {
      ix,
      iz,
      buildings,
      floor,
      planes: {
        sun: plane('sun', shaded('ground-sun', 1)),
        canopy: plane('canopy', shaded('canopy', 4)),
        walls: plane('walls', shaded('walls', 4)),
        bounce: plane('bounce', (x, z) => meanOver(raster('bounce'), x, z, 4) / LIGHT_BOUNCE_FULL),
        air0: plane('air0', air(0)),
        air1: plane('air1', air(1)),
        air2: plane('air2', air(2)),
        air3: plane('air3', air(3)),
        coverLow: plane('coverLow', shaded('air-cover-low', 4)),
        coverHigh: plane('coverHigh', shaded('air-cover-high', 4)),
        // Stored as what is MISSING of an open field's light, so that none said is an open field.
        floorLight: plane(
          'floorLight',
          (x, z) => 1 - meanOver(raster('air-floor'), x, z, 4) / FLOOR_LIGHT_OPEN,
        ),
        witness,
      },
    };
  });
}

/** What a square says stood there: `light-witness.ts`' two marks. */
export interface Marks {
  readonly buildings: number;
  readonly witness: Uint8Array;
}

/**
 * Every crown of `scene` in one number: where each stands, how high, how far
 * across and how tall, and what it stops of the light bare — #4907. The marks
 * of {@link marksOf} say THAT a plant stands in a cell, so a tree grown to
 * twice its size, or stood three metres lower, is the same mark and throws
 * another shade. To the centimetre and the hundredth, which no arithmetic of
 * another machine moves.
 */
export function crownsDigest({ crowns }: Pick<LightScene, 'crowns'>): string {
  const said = crowns.map(({ x, y, z, across, height, bare }) =>
    [x, y, z, across, height, bare].map((value) => Math.round(value * 100)),
  );
  return createHash('sha256').update(JSON.stringify(said)).digest('hex');
}

/** What stands in each square of `scene`, as a file of its light says it: the same whatever its trees wear. */
export function marksOf(scene: LightScene): (ix: number, iz: number) => Marks {
  const witness = witnessOf(scene);
  return (ix, iz) => ({
    buildings: buildingsMark(scene.buildings, scene.sun, ix, iz),
    witness: witness(ix, iz),
  });
}

/** The mark of what stands in each two metres of a square: the plants', and over them the houses'. */
function witnessOf(scene: LightScene): (ix: number, iz: number) => Uint8Array {
  const { side } = LIGHT_PLANES.witness;
  const cell = LIGHT_SQUARE_METRES / side;
  const held = new Map<string, Uint8Array>();
  const plants = scene.crowns.map(({ x, z }) => ({ x, z, mark: PLANT_MARK }));
  for (const { x, z, mark } of [...plants, ...scene.houses]) {
    const ix = Math.floor(x / LIGHT_SQUARE_METRES);
    const iz = Math.floor(z / LIGHT_SQUARE_METRES);
    const key = `${String(ix)},${String(iz)}`;
    const marks = held.get(key) ?? new Uint8Array(side * side);
    const column = Math.floor((x - ix * LIGHT_SQUARE_METRES) / cell);
    const row = Math.floor((z - iz * LIGHT_SQUARE_METRES) / cell);
    marks[row * side + column] = mark;
    held.set(key, marks);
  }
  return (ix, iz) => held.get(`${String(ix)},${String(iz)}`) ?? new Uint8Array(side * side);
}

/** The squares as their blocks' files, in a fixed order. */
export function lightBlocks(squares: readonly StoredSquare[]): readonly LightBlockFile[] {
  const blocks = new Map<string, StoredSquare[]>();
  for (const square of squares) {
    const key = `${String(Math.floor(square.ix / LIGHT_BLOCK_SQUARES))},${String(Math.floor(square.iz / LIGHT_BLOCK_SQUARES))}`;
    const list = blocks.get(key);
    if (list === undefined) blocks.set(key, [square]);
    else list.push(square);
  }
  return [...blocks].map(([key, held]) => {
    const [bx, bz] = key.split(',').map(Number) as [number, number];
    // The operating system is the tenth byte of a gzip header: 255, unknown, on every machine.
    const bytes = new Uint8Array(gzipSync(encodeStoredBlock(bx, bz, held), { level: 9 }));
    bytes[9] = 255;
    return {
      bx,
      bz,
      squares: held.length,
      bytes,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    };
  });
}
