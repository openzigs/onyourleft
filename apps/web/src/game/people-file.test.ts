// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The file the people ship in — #5034. The pipeline writes it and the renderer
 * reads it, so what is written is read back here through the reader a ride
 * uses, and a file cut short is refused rather than drawn.
 */

import { describe, expect, it } from 'vitest';

import { readPeopleFile, writePeopleFile, type PeopleFile } from './people-file';

const range = (first: number) => ({ first, triangles: 1 });
const level = (first: number) => ({
  always: range(first),
  bare: range(first + 1),
  hat: range(first + 2),
});

const FILE: PeopleFile = {
  joints: { f: [0, 1, 0], m: [0, 1.1, 0] },
  bodies: [
    {
      name: 'Somebody_01',
      build: 'f',
      height: 1.7,
      soles: [15, 0.1, 0, 0.2],
      groups: { near: level(0), middle: level(3), far: level(6) },
    },
  ],
  clips: [
    {
      name: 'f_walk',
      build: 'f',
      fps: 30,
      samples: 2,
      travel: 1.4,
      // An odd count of 16-bit numbers, so that what follows has to be padded.
      turns: Int16Array.from([1, -2, 32_767]),
      pelvis: Float32Array.from([0.5, 1, -0.25]),
    },
    {
      name: 'f_idle',
      build: 'f',
      fps: 10,
      samples: 2,
      travel: 0,
      turns: Int16Array.from([-32_767]),
      pelvis: Float32Array.from([0, 0, 0]),
    },
  ],
  vertices: Uint32Array.from([0xffffffff, 1, 2, 3, 4, 5, 6, 7]),
  corners: Uint16Array.from([0, 1, 0xffff]),
};

describe('the people’s file', () => {
  it('gives back every table and every number that was written', () => {
    const bytes = writePeopleFile(FILE);
    expect(readPeopleFile(Uint8Array.from(bytes).buffer)).toEqual(FILE);
    // And the same bytes again: the pipeline compares them.
    expect(writePeopleFile(FILE)).toEqual(bytes);
  });

  it('hands over views of the bytes it was given, and copies no table', () => {
    const { buffer } = Uint8Array.from(writePeopleFile(FILE));
    const file = readPeopleFile(buffer);
    for (const table of [
      file.vertices,
      file.corners,
      file.clips[1]?.turns,
      file.clips[1]?.pelvis,
    ]) {
      expect(table?.buffer).toBe(buffer);
    }
  });

  it('refuses a file that ends before its tables do', () => {
    const bytes = writePeopleFile(FILE);
    for (const cut of [1, 9, bytes.length - 40, bytes.length - 3]) {
      expect(
        () => readPeopleFile(Uint8Array.from(bytes.slice(0, cut)).buffer),
        String(cut),
      ).toThrow();
    }
  });
});
