// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Triangles put in the order their chunks are drawn in — #5034, on a sheet of
 * cloth and on a model of two parts. What it makes of the twelve people is held
 * on the committed file (`people-body.test.ts`).
 */

import { describe, expect, it } from 'vitest';

import { chunkPlaces, drawnCorners } from '../../src/game/people-chunks';
import { arrangedModel } from './arrange-model';
import { arrangedTriangles } from './arrange-triangles';
import { readGlbBytes, writeGlbBytes } from './encode-ktx2';

/** A sheet `across` squares by 8, two triangles a square, written square by square from the far end. */
function sheet(across: number): number[] {
  const corners: number[] = [];
  for (let square = across * 8 - 1; square >= 0; square -= 1) {
    const at = square + Math.floor(square / across);
    corners.push(at, at + 1, at + across + 2, at, at + across + 2, at + across + 1);
  }
  return corners;
}

/** Each triangle from its lowest corner on: the same however it is turned, and not if it is turned over. */
const triangles = (corners: ArrayLike<number>): string[] =>
  Array.from({ length: corners.length / 3 }, (_, at) => {
    const three = [0, 1, 2].map((each) => corners[at * 3 + each] as number);
    const low = three.indexOf(Math.min(...three));
    return [0, 1, 2].map((each) => three[(low + each) % 3]).join();
  }).sort();

describe('triangles in the order they are drawn in — #5034', () => {
  it('fits a sheet into the chunks it fills, each triangle once and wound as it was', () => {
    const corners = sheet(12);
    // THE CONTROL: as they are written, they do not go in.
    expect(() => chunkPlaces(corners)).toThrow(/order/);
    const arranged = arrangedTriangles(corners);
    expect(triangles(arranged)).toEqual(triangles(corners));
    expect(triangles(drawnCorners(chunkPlaces(arranged)))).toEqual(triangles(corners));
    // And the same order every time: the file is compared byte for byte.
    expect(arrangedTriangles(corners)).toEqual(arranged);
  });

  it('knows a doubled cloth, whose every edge has two triangles over it', () => {
    const one = sheet(4);
    const back = Array.from({ length: one.length / 3 }, (_, at) => [
      one[at * 3 + 1] as number,
      one[at * 3] as number,
      one[at * 3 + 2] as number,
    ]).flat();
    const corners = [...one, ...back];
    expect(triangles(drawnCorners(chunkPlaces(arrangedTriangles(corners))))).toEqual(
      triangles(corners),
    );
  });

  it('gives up on triangles that share nothing, rather than leave one out', () => {
    expect(() => arrangedTriangles(Array.from({ length: 96 }, (_, at) => at))).toThrow(
      /do not go into/,
    );
  });

  it('orders a model’s parts together, each keeping its own triangles and every other byte', () => {
    const parts = [sheet(5), sheet(7)];
    const vertices = parts.map((part) => Math.max(...part) + 1);
    const indices = Uint16Array.from(parts.flat());
    const model = writeGlbBytes(
      {
        buffers: [{ byteLength: indices.byteLength }],
        bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: indices.byteLength }],
        accessors: parts.flatMap((part, at) => [
          { componentType: 5126, count: vertices[at] },
          {
            bufferView: 0,
            byteOffset: at * (parts[0] as number[]).length * 2,
            componentType: 5123,
            count: part.length,
          },
        ]),
        meshes: parts.map((_, at) => ({
          primitives: [{ attributes: { POSITION: at * 2 }, indices: at * 2 + 1 }],
        })),
      },
      new Uint8Array(indices.buffer),
    );
    const before = Uint8Array.from(model);
    const made = readGlbBytes(arrangedModel(model));
    expect(model).toEqual(before);
    expect(made.json).toEqual(readGlbBytes(model).json);
    const now = new Uint16Array(Uint8Array.from(made.binary).buffer);
    const cut = (parts[0] as number[]).length;
    const own = [now.subarray(0, cut), now.subarray(cut)];
    own.forEach((part, at) => {
      expect(triangles(part)).toEqual(triangles(parts[at] as number[]));
    });
    // One list of both, as the renderer reads them, goes into chunks as it is.
    const all = [...(own[0] ?? []), ...[...(own[1] ?? [])].map((at) => at + (vertices[0] ?? 0))];
    expect(drawnCorners(chunkPlaces(all)).length).toBe(all.length);
  });
});
