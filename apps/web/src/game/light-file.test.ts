// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * `light-file.ts` — #4641: a square read back is the square written, and bytes
 * that are not a file are refused before they are used.
 */

import { gzipSync } from 'node:zlib';

import { describe, expect, it } from 'vitest';

import {
  encodeStoredBlock,
  LIGHT_BLOCK_SQUARES,
  LIGHT_FILE_VERSION,
  LIGHT_FLOOR_SIDE,
  LIGHT_PLANE_NAMES,
  LIGHT_PLANES,
  lightBlockBytes,
  readStoredBlock,
  StoredBlock,
  type StoredPlaneName,
  type StoredSquare,
} from './light-file';
import { storedSquare } from './stored-light-testing';

/** A square with another number at every sample, up to each plane's top and back to none. */
function varied(ix: number, iz: number, seed: number): StoredSquare {
  const planes = {} as Record<StoredPlaneName, Uint8Array>;
  LIGHT_PLANE_NAMES.forEach((name, which) => {
    const { side, levels } = LIGHT_PLANES[name];
    planes[name] = Uint8Array.from(
      { length: side * side },
      (_, at) => (at * 7 + which * 3 + seed) % (levels + 1),
    );
  });
  const floor = Int16Array.from(
    { length: LIGHT_FLOOR_SIDE ** 2 },
    (_, at) => ((at * 977 + seed * 31) % 6000) - 3000,
  );
  // Both bytes of it, and no two squares' the same.
  return { ix, iz, buildings: 0xa0b0 + seed, planes, floor };
}

const squeezed = (bytes: Uint8Array): Uint8Array<ArrayBuffer> => new Uint8Array(gzipSync(bytes));

describe('a block’s file', () => {
  it('reads back every sample of every square it was written with, on both sides of the origin', async () => {
    const squares = [varied(-8, 15, 1), varied(-1, 8, 2), varied(-5, 11, 3)];
    const block = await readStoredBlock(squeezed(encodeStoredBlock(-1, 1, squares)));
    for (const square of squares) {
      expect(block?.at(square.ix, square.iz)).toEqual(square);
      // And the same one again, let out once.
      expect(block?.at(square.ix, square.iz)).toBe(block?.at(square.ix, square.iz));
    }
    expect(block?.at(-2, 8)).toBeUndefined();
  });

  it('is as long as its header says, whole or not', () => {
    expect(encodeStoredBlock(0, 0, [storedSquare(0, 0)])).toHaveLength(lightBlockBytes(1));
    expect(lightBlockBytes()).toBe(lightBlockBytes(LIGHT_BLOCK_SQUARES ** 2));
  });

  it('refuses to write a square that is another block’s', () => {
    expect(() => encodeStoredBlock(0, 0, [storedSquare(8, 0)])).toThrow('not one of its block');
    expect(() => encodeStoredBlock(0, 0, [storedSquare(0, -1)])).toThrow('not one of its block');
  });
});

describe('bytes that are not a block', () => {
  const good = (): Uint8Array => encodeStoredBlock(0, 0, [storedSquare(1, 2), storedSquare(3, 4)]);
  const changed = (change: (bytes: Uint8Array) => void): Uint8Array => {
    const bytes = good();
    change(bytes);
    return bytes;
  };

  it.each([
    ['nothing', new Uint8Array(0)],
    ['a header cut short', good().slice(0, 7)],
    ['another file altogether', changed((bytes) => bytes.fill(0x20, 0, 4))],
    // Which said nothing of what was built there (#4845).
    ['version 1', changed((bytes) => (bytes[4] = 1))],
    ['a version to come', changed((bytes) => (bytes[4] = LIGHT_FILE_VERSION + 1))],
    ['one byte cut off', good().slice(0, -1)],
    ['one byte too many', Uint8Array.from([...good(), 0])],
    ['more squares than it holds', changed((bytes) => (bytes[6] = 3))],
    ['a square past the block’s edge', changed((bytes) => (bytes[8] = 8))],
    ['one square twice', changed((bytes) => bytes.set([1, 2], 12))],
  ])('answers undefined for %s', async (_, bytes) => {
    expect(StoredBlock.of(bytes)).toBeUndefined();
    expect(await readStoredBlock(squeezed(bytes))).toBeUndefined();
  });

  it('answers undefined, and never throws, for bytes that are not squeezed and for a file cut short', async () => {
    expect(await readStoredBlock(new Uint8Array([1, 2, 3, 4]))).toBeUndefined();
    const whole = squeezed(good());
    expect(await readStoredBlock(whole.slice(0, whole.length - 12))).toBeUndefined();
  });

  it('stops letting a file out at the most a block can be, however small it came', async () => {
    // Two hundred megabytes of nothing in some two hundred kilobytes.
    const bomb = squeezed(new Uint8Array(200 * 2 ** 20));
    expect(bomb.length).toBeLessThan(2 ** 20);
    let out = 0;
    const whole = globalThis.DecompressionStream;
    class Counted extends whole {
      override readonly readable: ReadableStream<Uint8Array<ArrayBuffer>>;
      constructor(format: CompressionFormat) {
        super(format);
        this.readable = super.readable.pipeThrough(
          new TransformStream({
            transform(chunk: Uint8Array<ArrayBuffer>, controller) {
              out += chunk.byteLength;
              controller.enqueue(chunk);
            },
          }),
        );
      }
    }
    globalThis.DecompressionStream = Counted;
    try {
      expect(await readStoredBlock(bomb)).toBeUndefined();
    } finally {
      globalThis.DecompressionStream = whole;
    }
    expect(out).toBeGreaterThan(lightBlockBytes());
    expect(out).toBeLessThan(2 * lightBlockBytes());
  });

  it('holds a sample past its plane’s top at the top: no file is brighter than light', () => {
    const bytes = encodeStoredBlock(0, 0, [storedSquare(0, 0)]);
    // The sun's first sample is the first byte after the one square's place and mark.
    bytes[12] = 200;
    expect(StoredBlock.of(bytes)?.at(0, 0)?.planes.sun[0]).toBe(LIGHT_PLANES.sun.levels);
  });
});
